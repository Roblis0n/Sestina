import { randomUUID } from "node:crypto";
import {
  agentFail,
  kernelHash,
  type KernelRuns,
  type AgentRun,
  type AgentFence,
} from "@sestina/core";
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
    {
      runtime: AgentRuntimeAdapter | TeamExecution;
      done: Promise<void>;
      stopEpoch?: number;
    }
  >();
  private closed = false;
  private isClosed() {
    return this.closed;
  }
  private readonly cleanupPromises = new WeakMap<
    AgentRuntimeAdapter | TeamExecution,
    Promise<void>
  >();
  private readonly closeFailures = new Map<string, string>();
  private cleanup(runtime: AgentRuntimeAdapter | TeamExecution): Promise<void> {
    let pending = this.cleanupPromises.get(runtime);
    if (!pending) {
      pending = Promise.resolve().then(() => runtime.dispose());
      this.cleanupPromises.set(runtime, pending);
    }
    return pending;
  }
  private cleanupCode(
    error: unknown,
  ):
    | "host_cleanup_unconfirmed"
    | "host_cleanup_failed"
    | "runtime_cleanup_failed" {
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "";
    return code === "host_cleanup_unconfirmed" || code === "host_cleanup_failed"
      ? code
      : "runtime_cleanup_failed";
  }
  private completeAfterCleanup(
    runId: string,
    fence: AgentFence,
    runtime: AgentRuntimeAdapter | TeamExecution,
    work: Promise<void>,
    timer?: ReturnType<typeof setInterval>,
  ): Promise<void> {
    let executionError: string | null = null;
    return work
      .catch((error: unknown) => {
        executionError =
          error && typeof error === "object" && "code" in error
            ? String(error.code)
            : "runtime_failed";
      })
      .then(async () => {
        let cleanupFailure: ReturnType<AgentRunService["cleanupCode"]> | null =
          null;
        try {
          await this.cleanup(runtime);
        } catch (error) {
          cleanupFailure = this.cleanupCode(error);
        }
        if (this.closed) {
          if (cleanupFailure) this.closeFailures.set(runId, cleanupFailure);
          return;
        }
        const current = this.runs.read(runId);
        const stopEpoch = this.active.get(runId)?.stopEpoch;
        if (cleanupFailure) {
          if (
            (current.runEpoch === fence.runEpoch &&
              current.activeCoordinatorId === fence.coordinatorId) ||
            (current.runEpoch === stopEpoch &&
              ["pause_requested", "cancel_requested"].includes(current.status))
          )
            this.runs.runtimeCleanupFailure(
              runId,
              current.runEpoch,
              cleanupFailure,
            );
          return;
        }
        if (["pause_requested", "cancel_requested"].includes(current.status)) {
          if (current.runEpoch === stopEpoch) this.runs.finishStop(runId);
          return;
        }
        if (current.runEpoch === fence.runEpoch && current.status === "running")
          this.runs.finish(fence, executionError);
      })
      .finally(() => {
        if (timer) clearInterval(timer);
        this.active.delete(runId);
      });
  }
  constructor(
    readonly runs: KernelRuns,
    readonly transport: ManagedAgentTransport,
    private readonly runtimeFactory: (
      run: AgentRun,
    ) => AgentRuntimeAdapter = () => new PiRuntimeAdapter(),
  ) {}
  private runtimeFor(run: AgentRun) {
    const runtime = this.runtimeFactory(run);
    if (run.scope.host && runtime.describeCapabilities().hostLifecycle.support !== "supported") agentFail("host_capability_missing");
    return runtime;
  }
  start(runId: string) {
    if (this.closed) agentFail("illegal_transition");
    if (this.active.has(runId)) return this.runs.read(runId);
    const draft = this.runs.read(runId);
    if (
      draft.scope.collaboration &&
      draft.scope.collaboration.mode !== "single"
    ) {
      const fence = this.runs.claim(runId, `coordinator:${randomUUID()}`);
      const runtime = new TeamExecution(this.runs, fence, this.transport, () =>
        this.runtimeFor(draft),
      );
      const work = Promise.resolve().then(async () => {
        if (this.isClosed()) return;
        await prepareScreeningReuse(this.runs, fence);
        if (this.isClosed()) return;
        return runtime.execute();
      });
      const done = this.completeAfterCleanup(runId, fence, runtime, work);
      this.active.set(runId, { runtime, done });
      return this.runs.read(runId);
    }
    // External capability checks must precede claiming authority; embedded
    // runtimes are allocated only after the Kernel accepts the transition.
    const preparedRuntime = draft.scope.host ? this.runtimeFor(draft) : undefined;
    const fence = this.runs.claim(runId, `coordinator:${randomUUID()}`),
      runtime = preparedRuntime ?? this.runtimeFor(draft),
      run = this.runs.read(runId),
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
      if (this.isClosed()) return;
      try {
        this.runs.heartbeat(fence);
      } catch {
        runtime.cancel();
      }
    }, 10000);
    timer.unref();
    const work = Promise.resolve().then(async () => {
      if (this.isClosed()) return;
      await prepareScreeningReuse(this.runs, fence);
      if (this.isClosed()) return;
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
              (r.payload.input as { purpose?: string } | null)?.purpose !==
                "context_compaction" &&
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
            const result = await tools.call(call.id, call.name, call.arguments);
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
      // A managed independent Pi can checkpoint a received assistant before its
      // tool finishes. Reconcile that exact pending tool ID from the ledger.
      if (run.scope.managedPi) {
        if (latest?.payload.state === "response_received") this.runs.settle(runId, latest.id);
        const assistant = messages.findLast(m => m.role === "assistant");
        if (assistant?.role === "assistant") for (const call of assistant.content) {
          if (call.type !== "toolCall" || messages.some(m => m.role === "toolResult" && m.toolCallId === call.id)) continue;
          const result = await tools.call(call.id, call.name, call.arguments);
          messages.push({ role: "toolResult", toolCallId: call.id, toolName: call.name, content: [{ type: "text", text: result.text }], isError: false, timestamp: Date.now() });
          this.runs.checkpoint(fence, messages, tools.provenance(), latest?.id ?? null);
        }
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
          if (tools.awaitingAnalysis) return "pause";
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
              signal.action === "pause" ? "stalled" : "repeated_action_warning",
            );
          return signal.action === "pause" ? "pause" : "continue";
        },
      });
    });
    const done = this.completeAfterCleanup(runId, fence, runtime, work, timer);
    this.active.set(runId, { runtime, done });
    return run;
  }
  async wait(runId: string) {
    await this.active.get(runId)?.done;
    return this.runs.details(runId);
  }
  async quiesce() {
    const active = [...this.active];
    for (const [runId] of active) this.stop(runId, "pause");
    await Promise.all(active.map(([, execution]) => execution.done));
  }
  stop(runId: string, kind: "pause" | "cancel" | "revoke") {
    const current = this.runs.read(runId);
    const pending =
      current.status === "cancel_requested" ||
      (current.status === "pause_requested" && kind === "pause");
    const result = pending ? current : this.runs.stop(runId, kind),
      active = this.active.get(runId);
    if (
      active &&
      ["pause_requested", "cancel_requested"].includes(result.status)
    )
      active.stopEpoch = result.runEpoch;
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
    if (this.isClosed()) return;
    this.closed = true;
    for (const [runId, active] of this.active) {
      const current = this.runs.read(runId);
      const stopped = ["pause_requested", "cancel_requested"].includes(
        current.status,
      )
        ? current
        : this.runs.stop(runId, "pause");
      active.stopEpoch = stopped.runEpoch;
      // Synchronous close cannot prove asynchronous cleanup before DB closure.
      // Persist that uncertainty now; asynchronous handlers never touch the DB.
      this.runs.runtimeCleanupFailure(
        runId,
        stopped.runEpoch,
        "host_cleanup_unconfirmed",
      );
      if (active.runtime instanceof TeamExecution) active.runtime.close();
      void this.cleanup(active.runtime).catch((error: unknown) => {
        this.closeFailures.set(runId, this.cleanupCode(error));
      });
    }
  }
}
