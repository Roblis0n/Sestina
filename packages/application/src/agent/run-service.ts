import { randomUUID } from "node:crypto";
import { agentFail, kernelHash, type KernelRuns } from "@sestina/core";
import type { Message, AssistantMessage } from "@earendil-works/pi-ai";
import { ToolBroker } from "./tool-broker.js";
import { RequestBroker, type ManagedAgentTransport } from "./request-broker.js";
import { PiRuntimeAdapter } from "./pi-runtime-adapter.js";
import type { AgentRuntimeAdapter } from "./runtime-port.js";
import { ProgressGuard } from "./progress-guard.js";
import { TeamExecution } from "./team-orchestrator.js";
import { prepareScreeningReuse } from "../research-workflows/screening-reuse.js";

export class AgentRunService {
  private readonly active = new Map<
    string,
    { runtime: AgentRuntimeAdapter | TeamExecution; done: Promise<void> }
  >();
  private closed = false;
  constructor(
    readonly runs: KernelRuns,
    readonly transport: ManagedAgentTransport,
    private readonly runtimeFactory: () => AgentRuntimeAdapter = () =>
      new PiRuntimeAdapter(),
  ) {}
  start(runId: string) {
    if (this.closed) agentFail("illegal_transition");
    if (this.active.has(runId)) return this.runs.read(runId);
    const draft = this.runs.read(runId);
    if (
      draft.scope.collaboration &&
      draft.scope.collaboration.mode !== "single"
    ) {
      const fence = this.runs.claim(runId, `coordinator:${randomUUID()}`);
      const runtime = new TeamExecution(
        this.runs,
        fence,
        this.transport,
        this.runtimeFactory,
      );
      const done = Promise.resolve()
        .then(async () => {
          await prepareScreeningReuse(this.runs, fence);
          return runtime.execute();
        })
        .catch((error: unknown) => {
          if (this.closed) return;
          const current = this.runs.read(runId);
          if (
            ["pause_requested", "cancel_requested"].includes(current.status)
          ) {
            this.runs.finishStop(runId);
            return;
          }
          if (current.runEpoch !== fence.runEpoch) return;
          this.runs.finish(
            fence,
            error && typeof error === "object" && "code" in error
              ? String(error.code)
              : "runtime_failed",
          );
        })
        .finally(() => {
          runtime.dispose();
          this.active.delete(runId);
        });
      this.active.set(runId, { runtime, done });
      return this.runs.read(runId);
    }
    const fence = this.runs.claim(runId, `coordinator:${randomUUID()}`),
      run = this.runs.read(runId),
      runtime = this.runtimeFactory(),
      tools = new ToolBroker(this.runs, fence),
      requests = new RequestBroker(tools, this.transport),
      guard = new ProgressGuard();
    const checkpoint = run.checkpointRef
      ? this.runs.repository.record(runId, "checkpoint", run.checkpointRef)
      : undefined;
    let messages = (checkpoint?.payload.messages ?? []) as Message[];
    if (checkpoint)
      tools.restoreSources(checkpoint.payload.sources as unknown[]);
    const timer = setInterval(() => {
      try {
        this.runs.heartbeat(fence);
      } catch {
        runtime.cancel();
      }
    }, 10000);
    timer.unref();
    const done = Promise.resolve()
      .then(async () => {
        await prepareScreeningReuse(this.runs, fence);
        if (
          run.scope.workflow &&
          this.runs.workflowRead(runId).counts.unprocessed === 0
        )
          return;
        const records = this.runs.repository.records(runId),
          latest = records
            .filter(
              (r) =>
                r.kind === "attempt" &&
                r.goalRevision === run.goalRevision &&
                r.payload.type === "provider" &&
                (r.payload.input as {purpose?:string}|null)?.purpose !== "context_compaction" &&
                r.payload.stale === false &&
                ["settled", "response_received"].includes(
                  String(r.payload.state),
                ),
            )
            .at(-1);
        // A received response is a durable fact even if the process died before
        // the next checkpoint. Reuse its tool IDs; never resend that request.
        if (latest && latest.id !== checkpoint?.payload.lastAttemptId) {
          const input = latest.payload.input as { transcript: Message[] };
          messages = [
            ...input.transcript,
            latest.payload.result as AssistantMessage,
          ];
          tools.restoreSources(latest.payload.sources as unknown[]);
          const assistant = messages.at(-1) as AssistantMessage;
          for (const call of assistant.content)
            if (call.type === "toolCall") {
              const result = await tools.call(
                call.id,
                call.name,
                call.arguments,
              );
              messages.push({
                role: "toolResult",
                toolCallId: call.id,
                toolName: call.name,
                content: [{ type: "text", text: result.text }],
                isError: false,
                timestamp: Date.now(),
              });
            }
          this.runs.checkpoint(fence, messages, tools.provenance(), latest.id);
        }
        if (messages.at(-1)?.role === "assistant") {
          const candidates = records.filter(
            (r) =>
              r.kind === "candidate" &&
              r.goalRevision === run.goalRevision &&
              r.payload.status === "indexed",
          );
          if (
            candidates.some(
              (c) =>
                c.payload.opinion !== null &&
                String(c.payload.name).endsWith(".md"),
            )
          )
            return;
          messages = [
            ...messages,
            {
              role: "user",
              content:
                "Continue the approved task from the saved results. Do not repeat completed candidate writes.",
              timestamp: Date.now(),
            },
          ];
        }
        await runtime.start({
          goal: run.goal,
          materials: run.scope.materials,
          candidateRootHandle: run.scope.candidateRootHandle,
          messages,
          tools,
          requests,
          emit: async () => {
            /* Public operation events are committed by the brokers; no raw stream logging. */
          },
          checkpoint: (messages) => {
            this.runs.checkpoint(
              fence,
              JSON.parse(JSON.stringify(messages)) as unknown[],
              tools.provenance(),
              requests.lastAttemptId,
            );
          },
          afterTool: (callId, name, error) => {
            const result = tools.results.get(callId);
            const signal = guard.observe(
              name + ":" + (result?.sourceKey ?? ""),
              kernelHash(result?.text ?? ""),
              error ? "tool_failed" : null,
              result?.progressKey ?? null,
            );
            if (signal.action !== "continue")
              this.runs.progress(
                fence,
                signal.action === "pause"
                  ? "stalled"
                  : "repeated_action_warning",
              );
            return signal.action === "pause" ? "pause" : "continue";
          },
        });
      })
      .then(() => {
        if (!this.closed) this.runs.finish(fence);
      })
      .catch((error: unknown) => {
        if (this.closed) return;
        const current = this.runs.read(runId);
        if (["pause_requested", "cancel_requested"].includes(current.status)) {
          this.runs.finishStop(runId);
          return;
        }
        if (current.runEpoch !== fence.runEpoch) return;
        const code =
          error && typeof error === "object" && "code" in error
            ? String(error.code)
            : "runtime_failed";
        this.runs.finish(fence, code);
      })
      .finally(() => {
        clearInterval(timer);
        runtime.dispose();
        this.active.delete(runId);
      });
    this.active.set(runId, { runtime, done });
    return run;
  }
  async wait(runId: string) {
    await this.active.get(runId)?.done;
    return this.runs.details(runId);
  }
  async quiesce() {
    const active=[...this.active];
    for(const [runId] of active)this.stop(runId,"pause");
    await Promise.all(active.map(([,execution])=>execution.done));
  }
  stop(runId: string, kind: "pause" | "cancel" | "revoke") {
    const result = this.runs.stop(runId, kind),
      active = this.active.get(runId);
    active?.runtime.cancel();
    if (!active) this.runs.finishStop(runId);
    return result;
  }
  interruptForDirection(runId: string) {
    this.active.get(runId)?.runtime.cancel();
  }
  controlTask(
    runId: string,
    taskId: string,
    operation: "pause" | "resume" | "priority",
    priority = 0,
  ) {
    const result = this.runs.controlTask(runId, taskId, operation, priority);
    const active = this.active.get(runId)?.runtime;
    if (active instanceof TeamExecution)
      active.controlTask(taskId, operation === "pause");
    else if (!active && operation === "resume") this.start(runId);
    return result;
  }
  close() {
    this.closed = true;
    for (const [runId, active] of this.active) {
      this.runs.stop(runId, "pause");
      active.runtime.dispose();
      this.runs.finishStop(runId);
    }
    this.active.clear();
  }
}
