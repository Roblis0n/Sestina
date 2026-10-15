import {
  runAgentLoop,
  runAgentLoopContinue,
} from "./vendor/pi-0.87.0/agent-loop.js";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Message, Model } from "@earendil-works/pi-ai";
import { agentFail } from "@sestina/core";
import { AGENT_TOOL_DEFINITIONS } from "./tool-broker.js";
import { AGENT_SYSTEM } from "./request-broker.js";
import { workflowRequestContext } from "../research-workflows/screening-reuse.js";
import type {
  AgentCapabilities,
  AgentRuntimeAdapter,
  RuntimeContext,
} from "./runtime-port.js";

/** Only Pi's public, injected loop. No Agent harness, sessions, discovery or providers. */
export class PiRuntimeAdapter implements AgentRuntimeAdapter {
  private abort = new AbortController();
  private running = false;
  private disposed = false;
  describeCapabilities(): AgentCapabilities {
    const capability = (support: "supported" | "unsupported") => ({
      support,
      evidence: "probed_synthetic" as const,
      version: "pi-0.87.0/sestina-1",
      testEvidence: "tests/agent-cycle/runtime-contract.test.ts",
    });
    return {
      start: capability("supported"),
      events: capability("supported"),
      steer: capability("unsupported"),
      cancel: capability("supported"),
      resume: capability("supported"),
      usage: capability("supported"),
      permissions: capability("supported"),
      arbitraryCode: capability("unsupported"),
      hostLifecycle: capability("unsupported"),
    };
  }
  steer() {
    return { status: "unsupported" as const };
  }
  pause() {
    this.abort.abort();
    return { status: "requested" as const };
  }
  cancel() {
    this.abort.abort();
    return { status: "requested" as const };
  }
  dispose() {
    this.disposed = true;
    this.abort.abort();
  }
  resume(context: RuntimeContext) {
    return this.start(context);
  }
  async start(context: RuntimeContext) {
    if (this.running || this.disposed) agentFail("illegal_transition");
    if (typeof context.requests.streamFn !== "function")
      agentFail("transport_required");
    const stream = context.requests.streamFn();
    if (typeof stream !== "function") agentFail("transport_required");
    this.running = true;
    this.abort = new AbortController();
    const run = context.tools.runs.assertFence(context.tools.fence),
      identity = run.scope.provider,
      workflowContext = workflowRequestContext(
        context.tools.runs,
        context.tools.fence,
      );
    const model: Model<"openai-completions"> = {
      id: identity.model,
      name: identity.model,
      api: "openai-completions",
      provider: "sestina-managed",
      baseUrl: identity.endpoint,
      reasoning: false,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 131072,
      maxTokens: run.scope.budget.outputTokens,
    };
    const tools: AgentTool[] = AGENT_TOOL_DEFINITIONS.filter((t) =>
      context.tools
        .scope()
        .tools.includes(t.name as (typeof run.scope.tools)[number]),
    ).map((t) => ({
      ...t,
      label: t.name,
      executionMode: "sequential",
      execute: async (callId, params, signal) => {
        signal?.throwIfAborted();
        if (context.tools.yielded) agentFail("task_yielded");
        const result = await context.tools.call(callId, t.name, params);
        return {
          content: [{ type: "text", text: result.text }],
          details: undefined,
        };
      },
    }));
    let failure: string | undefined;
    const emit: Parameters<typeof runAgentLoop>[3] = async (event) => {
      if (event.type === "message_end" && event.message.role === "assistant") {
        if (
          event.message.stopReason === "error" ||
          event.message.stopReason === "aborted"
        ) {
          failure = event.message.errorMessage ?? "runtime_failed";
          await context.emit({ type: "error", code: failure });
        }
        for (const c of event.message.content)
          if (c.type === "text")
            await context.emit({ type: "public_text", text: c.text });
        await context.emit({ type: "usage" });
      }
      if (event.type === "tool_execution_start")
        await context.emit({ type: "tool_call" });
      if (
        event.type === "tool_execution_end" &&
        context.afterTool?.(event.toolCallId, event.toolName, event.isError) ===
          "pause"
      ) {
        failure = "stalled";
        this.abort.abort();
      }
      if (event.type === "agent_end") await context.emit({ type: "end" });
    };
    const config: Parameters<typeof runAgentLoop>[2] = {
      model,
      toolExecution: "sequential",
      convertToLlm: (messages) => messages as Message[],
      finishTurn: (turn) => {
        if (
          !this.abort.signal.aborted &&
          !["error", "aborted"].includes(turn.message.stopReason)
        )
          context.checkpoint(turn.context.messages as Message[]);
        return this.abort.signal.aborted || context.tools.yielded
          ? { action: "end" }
          : undefined;
      },
    };
    try {
      if (context.messages.length)
        await runAgentLoopContinue(
          { messages: context.messages, tools },
          config,
          emit,
          this.abort.signal,
          stream,
        );
      else
        await runAgentLoop(
          [
            { role: "system", content: AGENT_SYSTEM, timestamp: Date.now() },
            {
              role: "user",
              content: JSON.stringify({
                goal: context.goal,
                materials: context.materials,
                candidateRootHandle: context.candidateRootHandle,
                workflow: workflowContext?.workflow ?? null,
                workflowVersion: workflowContext?.workflowVersion ?? null,
                reusedScreeningItems:
                  workflowContext?.reusedScreeningItems ?? [],
                workflowOutputContract:
                  workflowContext?.workflowOutputContract ?? null,
              }),
              timestamp: Date.now(),
            },
          ],
          { messages: [], tools },
          config,
          emit,
          this.abort.signal,
          stream,
        );
      if (failure) agentFail(failure);
    } finally {
      this.running = false;
    }
  }
}
