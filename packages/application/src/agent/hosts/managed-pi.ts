import type { Message, ToolCall } from "@earendil-works/pi-ai";
import { agentFail, kernelHash, kernelRecord } from "@sestina/core";
import { AGENT_SYSTEM, type RequestBroker } from "../request-broker.js";
import { AGENT_TOOL_DEFINITIONS } from "../tool-broker.js";
import { workflowRequestContext } from "../../research-workflows/screening-reuse.js";
import type { RuntimeContext } from "../runtime-port.js";
import type { Wire } from "./protocol.js";

/** RPC is lifecycle only. The pinned extension's pipe calls delegate execution
 * to the existing brokers; Pi remains the sole model/tool loop in its LPAC Job. */
export class ManagedPiBridge {
  private messages: Message[];
  private plan: ReturnType<RequestBroker["managedHostRequest"]> | undefined;
  private attempt: string | undefined;
  private dispatched = false;
  private serial = 0;
  private queue = Promise.resolve();
  private queued = 0;
  failure: string | undefined;
  responseComplete = false;
  usageKnown = false;
  constructor(private readonly context: RuntimeContext, private readonly assertCurrent: () => void,
    private readonly safe: (value: unknown) => void, private readonly stop: () => void) {
    const workflowContext = workflowRequestContext(
      context.tools.runs,
      context.tools.fence,
    );
    this.messages = structuredClone(context.messages.length ? context.messages : [{ role: "user", timestamp: Date.now(), content: JSON.stringify({
      goal: context.goal, materials: context.materials, candidateRootHandle: context.candidateRootHandle,
      ...(workflowContext ?? {}),
    }) }]);
  }
  receive(frame: Wire, reply: (frame: Wire) => void) {
    kernelRecord(frame, ["sestinaTransport", "id", "operation", "input"]);
    if (++this.queued > 32) agentFail("queue_limit_exceeded");
    if (frame.sestinaTransport !== "managed-v1" || frame.id !== ++this.serial || this.serial > 20000) agentFail("adapter_protocol_error");
    this.queue = this.queue.then(async () => {
      if (this.failure) agentFail(this.failure);
      this.assertCurrent(); this.safe(frame.input);
      const result = await this.handle(String(frame.operation), frame.input);
      if (!this.context.tools.yielded) this.assertCurrent();
      reply({ sestinaTransport: "managed-response-v1", id: frame.id, result });
      if (this.context.tools.yielded) this.stop();
    }).catch((error: unknown) => {
      this.failure ??= error && typeof error === "object" && "code" in error ? String(error.code) : "adapter_protocol_error";
      this.failActive(); this.stop();
    }).finally(() => { this.queued--; });
  }
  private async handle(operation: string, input: unknown): Promise<unknown> {
    const { tools, requests } = this.context;
    const definitions = AGENT_TOOL_DEFINITIONS.filter(t => tools.scope().tools.includes(t.name as ReturnType<typeof tools.scope>["tools"][number]));
    if (operation === "configure") return definitions;
    if (operation === "context") {
      if (this.attempt) agentFail("operation_unknown");
      const assistant = this.messages.findLast(m => m.role === "assistant");
      if (assistant?.role === "assistant" && assistant.content.some(c => c.type === "toolCall" && !this.messages.some(m => m.role === "toolResult" && m.toolCallId === c.id))) agentFail("output_incomplete");
      this.plan = requests.managedHostRequest(this.messages);
      return [{ role: "system", content: AGENT_SYSTEM, toolsAdded: definitions, timestamp: Date.now() }, ...this.messages.filter(m => m.role !== "system")];
    }
    if (operation === "payload") {
      if (!this.plan || this.attempt) agentFail("request_binding_changed");
      return JSON.parse(this.plan.body) as unknown;
    }
    if (operation === "assistant") {
      if (!this.attempt || !this.responseComplete) agentFail("operation_unknown");
      const raw = kernelRecord(input, ["text", "calls", "finish", "tokens"]);
      if (!this.usageKnown) raw.tokens = null;
      const result = requests.observeManagedHost(this.attempt, raw);
      this.attempt = undefined;
      this.messages.push(result);
      this.context.checkpoint(this.messages);
      if (result.content.some(c => c.type === "toolCall" && !definitions.some(t => t.name === c.name))) agentFail("permission_denied");
      if (result.stopReason === "length") agentFail("output_incomplete");
      await this.context.emit({ type: "public_text", text: raw.text as string });
      await this.context.emit({ type: "usage" });
      return null;
    }
    if (operation === "tool") {
      const call = kernelRecord(input, ["id", "name", "arguments"]);
      const assistant = this.messages.findLast(m => m.role === "assistant");
      const expected = assistant?.role === "assistant" ? assistant.content.find((c): c is ToolCall => c.type === "toolCall" && c.id === call.id) : undefined;
      if (!expected || kernelHash({ id: expected.id, name: expected.name, arguments: expected.arguments }) !== kernelHash(call)) agentFail("request_binding_changed");
      let result;
      try { result = await tools.call(expected.id, expected.name, expected.arguments); }
      catch (error) { this.context.afterTool?.(expected.id, expected.name, true); throw error; }
      // Replayed tool notifications reuse the durable result and do not append
      // another transcript result, checkpoint or progress observation.
      if (!this.messages.some(m => m.role === "toolResult" && m.toolCallId === expected.id)) {
        this.messages.push({ role: "toolResult", toolCallId: expected.id, toolName: expected.name,
          content: [{ type: "text", text: result.text }], isError: false, timestamp: Date.now() });
        this.context.checkpoint(this.messages);
        await this.context.emit({ type: "tool_call" });
        if (this.context.afterTool?.(expected.id, expected.name, false) === "pause") agentFail(tools.awaitingAnalysis ? "analysis_approval_required" : "stalled");
      }
      return result.text;
    }
    return agentFail("permission_denied");
  }
  prepare(body: string) {
    this.assertCurrent();
    if (!this.plan || this.attempt || kernelHash(JSON.parse(body)) !== kernelHash(JSON.parse(this.plan.body))) agentFail("request_binding_changed");
    this.attempt = this.context.requests.reserveManagedHost(this.plan);
    this.responseComplete = false; this.usageKnown = false; this.dispatched = false;
    this.accountNetwork(Buffer.byteLength(this.plan.body));
    return this.plan.body;
  }
  accountNetwork(totalBytes: number) {
    if (!this.attempt) agentFail("request_binding_changed");
    this.context.tools.runs.accountManagedNetwork(this.context.tools.fence, this.attempt, totalBytes);
  }
  beforeSend() {
    this.assertCurrent();
    if (!this.attempt || !this.plan || kernelHash(this.context.requests.managedHostRequest(this.messages, this.plan.teamProjection)) !== kernelHash(this.plan)) agentFail("request_binding_changed");
    this.context.tools.runs.dispatch(this.context.tools.fence, this.attempt); this.dispatched = true;
  }
  sent() {
    if (!this.attempt) agentFail("request_binding_changed");
    const { tools } = this.context; tools.runs.sent(tools.fence, this.attempt);
    if (tools.fence.taskId && this.plan) for (const message of tools.runs.inbox(tools.fence))
      if (message.payload.status === "delivered" && this.plan.body.includes(message.id)) tools.runs.acknowledge(tools.fence, message.id);
  }
  failActive() {
    if (!this.attempt) return;
    this.context.tools.runs.observe(this.context.tools.fence, this.attempt, null, "host_request_failed", !this.dispatched);
    this.attempt = undefined;
  }
  async finish(failureCode?: string) { await this.queue; this.failActive(); const code = failureCode ?? this.failure; if (code) agentFail(code); }
}
