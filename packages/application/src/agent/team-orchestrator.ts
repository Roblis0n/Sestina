import {
  kernelHash,
  agentFail,
  type KernelRuns,
  type AgentFence,
  type AgentRecord,
} from "@sestina/core";
import type { Message, AssistantMessage } from "@earendil-works/pi-ai";
import { ToolBroker } from "./tool-broker.js";
import { RequestBroker, type ManagedAgentTransport } from "./request-broker.js";
import type { AgentRuntimeAdapter } from "./runtime-port.js";
import { ProgressGuard } from "./progress-guard.js";

/** One fenced scheduler, durable tasks, separate Pi loops/context/checkpoints. */
export class TeamExecution {
  private instances = new Map<
    string,
    { runtime: AgentRuntimeAdapter; done: Promise<void> }
  >();
  private stopped = false;
  private closed = false;
  private cleanupFailure:
    | "host_cleanup_unconfirmed"
    | "host_cleanup_failed"
    | "runtime_cleanup_failed"
    | null = null;
  private readonly cleanupPromises = new WeakMap<
    AgentRuntimeAdapter,
    Promise<void>
  >();
  private cleanup(runtime: AgentRuntimeAdapter): Promise<void> {
    let pending = this.cleanupPromises.get(runtime);
    if (!pending) {
      pending = Promise.resolve().then(() => runtime.dispose());
      this.cleanupPromises.set(runtime, pending);
    }
    return pending;
  }
  private recordCleanupFailure(error: unknown) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "";
    this.cleanupFailure =
      code === "host_cleanup_unconfirmed" || code === "host_cleanup_failed"
        ? code
        : "runtime_cleanup_failed";
  }
  /** Synchronous shutdown fences all later database access; dispose is awaited by quiesce otherwise. */
  close() {
    this.closed = true;
    this.cancel();
  }
  private wake: (() => void) | undefined;
  private failures = new Map<string, string>();
  private guards = new Map<string, ProgressGuard>();
  private teamProgress = new Set<string>();
  private idleActions = 0;
  constructor(
    private readonly runs: KernelRuns,
    private readonly fence: AgentFence,
    private readonly transport: ManagedAgentTransport,
    private readonly factory: () => AgentRuntimeAdapter,
  ) {}
  cancel() {
    this.stopped = true;
    for (const item of this.instances.values()) item.runtime.cancel();
    this.wake?.();
    return { status: "requested" as const };
  }
  async dispose() {
    this.cancel();
    const results = await Promise.allSettled(
      [...this.instances.values()].map((item) => this.cleanup(item.runtime)),
    );
    for (const result of results)
      if (result.status === "rejected")
        this.recordCleanupFailure(result.reason);
    if (this.cleanupFailure) agentFail(this.cleanupFailure);
  }
  controlTask(taskId: string, pause: boolean) {
    if (pause) this.instances.get(taskId)?.runtime.cancel();
    this.wake?.();
  }
  async execute() {
    const timer = setInterval(() => {
      if (this.closed) return;
      try {
        this.runs.heartbeat(this.fence);
      } catch {
        this.cancel();
      }
    }, 10000);
    timer.unref();
    try {
      while (!this.stopped) {
        this.runs.assertFence(this.fence);
        const tasks = this.runs.teamTasks(this.fence.runId);
        const hidden = this.runs.independentHidden(this.fence.runId);
        for (const task of tasks.sort(
          (a, b) => Number(b.payload.priority) - Number(a.payload.priority),
        )) {
          if (
            this.instances.has(task.id) ||
            this.failures.has(task.id) ||
            task.payload.waiting === "paused" ||
            task.payload.state === "awaiting_user"
          )
            continue;
          const f = this.runs.taskFence(this.fence, task.id);
          const incoming =
            !hidden &&
            this.runs.repository
              .records(f.runId, "message")
              .some(
                (m) =>
                  m.schemaVersion === "2.0.0" &&
                  m.goalRevision === f.goalRevision &&
                  m.payload.recipientId === f.agentId &&
                  m.payload.status === "persisted",
              );
          if (incoming && task.payload.state === "completed" && this.instances.size < this.runs.read(f.runId).scope.budget.concurrency) {
            const ready = this.runs.wakeTask(this.fence, task.id);
            this.launch(ready, f);
            continue;
          }
          const workersDone =
            tasks.some((t) => t.agentId !== "coordinator") &&
            tasks
              .filter((t) => t.agentId !== "coordinator")
              .every((t) => t.payload.state === "completed");
          const dependenciesReady = (task.payload.dependsOn as string[]).every(
            (d) =>
              tasks.some((t) => t.id === d && t.payload.state === "completed"),
          );
          const ready =
            (task.payload.state === "queued" && dependenciesReady) ||
            (task.payload.state === "blocked_dependency" &&
              dependenciesReady &&
              (incoming ||
                (task.agentId === "coordinator" && workersDone) ||
                (task.payload.waiting === "dependencies" &&
                  (task.payload.dependsOn as string[]).length > 0)));
          if (ready && this.instances.size < this.runs.read(f.runId).scope.budget.concurrency) this.launch(task, f);
        }
        if (this.failures.size) this.cancel();
        if (this.instances.size === 0) break;
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
        this.wake = undefined;
      }
      await Promise.all([...this.instances.values()].map((i) => i.done));
      if (this.closed) return;
      if (this.cleanupFailure) agentFail(this.cleanupFailure);
      if (this.failures.size)
        agentFail([...this.failures.values()][0] ?? "worker_failed");
      // The parent settles the Run only after every owned runtime is disposed.
    } finally {
      clearInterval(timer);
    }
  }
  private launch(task: AgentRecord, f: AgentFence) {
    this.runs.beginTask(f);
    const runtime = this.factory(),
      tools = new ToolBroker(this.runs, f),
      requests = new RequestBroker(tools, this.transport),
      guard = this.guards.get(task.id) ?? new ProgressGuard();
    this.guards.set(task.id, guard);
    const done = Promise.resolve()
      .then(async () => {
        const checkpoint =
          typeof task.payload.checkpointRef === "string"
            ? this.runs.repository.record(
                f.runId,
                "checkpoint",
                task.payload.checkpointRef,
              )
            : undefined;
        let messages = (checkpoint?.payload.messages ?? []) as Message[];
        if (checkpoint)
          tools.restoreSources(checkpoint.payload.sources as unknown[]);
        const latest = this.runs.repository
          .records(f.runId, "attempt")
          .filter(
            (a) =>
              a.taskId === task.id &&
              a.goalRevision === f.goalRevision &&
              a.payload.type === "provider" &&
              (a.payload.input as { purpose?: string } | null)?.purpose !==
                "context_compaction" &&
              a.payload.stale === false &&
              ["settled", "response_received"].includes(
                String(a.payload.state),
              ),
          )
          .at(-1);
        if (latest && latest.id !== checkpoint?.payload.lastAttemptId) {
          messages = [
            ...(latest.payload.input as { transcript: Message[] }).transcript,
            latest.payload.result as AssistantMessage,
          ];
          tools.restoreSources(latest.payload.sources as unknown[]);
          for (const call of (latest.payload.result as AssistantMessage)
            .content)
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
          if (tools.yielded) return;
          this.runs.checkpoint(f, messages, tools.provenance(), latest.id);
        }
        // Reconcile exact pending managed tool IDs before any new request.
        if (tools.scope().managedPi) {
          if (latest?.payload.state === "response_received") this.runs.settle(f.runId, latest.id);
          const assistant = messages.findLast(m => m.role === "assistant");
          if (assistant?.role === "assistant") for (const call of assistant.content) {
            if (call.type !== "toolCall" || messages.some(m => m.role === "toolResult" && m.toolCallId === call.id)) continue;
            const result = await tools.call(call.id, call.name, call.arguments);
            messages.push({ role: "toolResult", toolCallId: call.id, toolName: call.name, content: [{ type: "text", text: result.text }], isError: false, timestamp: Date.now() });
            this.runs.checkpoint(f, messages, tools.provenance(), latest?.id ?? null);
            if (tools.yielded) return;
          }
        }
        const run = this.runs.read(f.runId),
          scope = tools.scope();
        const taskRecords = this.runs.teamTasks(f.runId);
        const analysisOwner = taskRecords.find((member) => member.payload.analysisOwner === true);
        const instruction = {
          execution: {
            taskId: task.id,
            agentId: f.agentId,
            role: f.agentId === "coordinator" ? "coordinator" : "worker",
            mode: scope.collaboration?.mode,
            analysisOwnerTaskId: analysisOwner?.id ?? null,
          },
          purpose: task.payload.purpose,
          approvedTools: scope.tools,
          participants: scope.collaboration?.participants,
          pendingMessageIds: this.runs.inbox(f).map((m) => m.id),
          tasks: taskRecords.map((t) => ({
            taskId: t.id,
            agentId: t.agentId,
            state: t.payload.state,
            waiting: t.payload.waiting ?? null,
            round: t.payload.round,
            expectedOutput: t.payload.expectedOutput,
            analysisOwner: t.payload.analysisOwner === true,
            outputs: this.runs.independentHidden(f.runId)
              ? []
              : t.payload.outputIds,
          })),
          workflow:
            f.agentId === "coordinator"
              ? "Assign source-check workers as needed within the approved participant limit (which includes you). Independent-first-round mode requires two independent workers; other team modes permit one worker. When team analysis is enabled, assign exactly one analysisOwner task with propose_analysis, execute_analysis and read_analysis; other participating tasks may receive read_analysis only when they depend on that owner. Retain the main manuscript. Yield for dependencies or user approval instead of polling. Read directed replies and candidate evidence. In open mode pursue concrete questions and counterexamples until output contracts or limits; no fixed round count. Preserve unresolved disagreements. Cite the actual analysis artifact references in the summary opinion only after reading them through read_analysis. The user decides in Review."
              : task.payload.analysisOwner === true
                ? "Read your assigned sources and save a source-linked initial opinion before proposing analysis. In independent mode, finish that initial opinion with complete_task, then wait for the coordinator's directed analysis message so the blind first-round barrier stays intact. After coordinator authorization, submit one explicit plan through propose_analysis and stop for user approval. A repeated proposal of the same bound plan is not a new authorization. Execute only the exact approved plan once, read its actual code, bound input snapshot, execution manifest and result, report observed facts separately from interpretation, then notify the dependent checker and coordinator. Do not repair the method, rerun, or claim the output is valid without review. Yield for messages or user approval instead of polling."
                : "Read your assigned sources. Save a source-linked initial opinion. For independent mode complete_task before reading peers. Otherwise direct specific questions and critiques using send_message. Read inbox on resumption; answer concrete questions, supplement source reading and revise candidates. If granted read_analysis, wait for the completed dependent owner's artifact and inspect its actual code, input snapshot, manifest and output; never execute the shared plan. Report processing or interpretation problems as a separate candidate and preserve disagreement for user Review. Send result and candidate IDs to coordinator. Use yield_task to wait, complete_task when your output is ready.",
        };
        if (messages.length)
          messages = [
            ...messages,
            {
              role: "user",
              content: JSON.stringify({ goal: run.goal, ...instruction }),
              timestamp: Date.now(),
            },
          ];
        await runtime.start({
          goal: JSON.stringify({ goal: run.goal, ...instruction }),
          materials: scope.materials,
          candidateRootHandle: scope.candidateRootHandle,
          messages,
          tools,
          requests,
          emit: async () => {
            /* Brokers persist public execution facts. */
          },
          checkpoint: (msgs) => {
            this.runs.checkpoint(
              f,
              JSON.parse(JSON.stringify(msgs)) as unknown[],
              tools.provenance(),
              requests.lastAttemptId,
            );
          },
          afterTool: (callId, name, error) => {
            if (tools.awaitingAnalysis) return "pause";
            this.wake?.();
            const result = tools.results.get(callId),
              signal = guard.observe(
                name + ":" + (result?.sourceKey ?? ""),
                result?.progressKey ?? kernelHash(result?.text ?? ""),
                error ? "tool_failed" : null,
                name === "yield_task" ? null : (result?.progressKey ?? null),
              );
            let meaningful = result?.progressKey ?? null;
            if (["read_messages", "yield_task"].includes(name))
              meaningful = null;
            if (name === "send_message") {
              const message = result
                ? (JSON.parse(result.text) as {
                    payload: {
                      replyTo?: string | null;
                      kind?: string;
                      sourceRefs?: unknown[];
                    };
                  })
                : undefined;
              meaningful =
                message?.payload.replyTo &&
                ["critique", "evidence", "result"].includes(
                  message.payload.kind ?? "",
                )
                  ? kernelHash({
                      reply: message.payload.replyTo,
                      sources: message.payload.sourceRefs,
                    })
                  : null;
            }
            if (meaningful && !error && !this.teamProgress.has(meaningful)) {
              this.teamProgress.add(meaningful);
              this.idleActions = 0;
            } else this.idleActions++;
            if (this.idleActions >= 12) {
              this.runs.progress(this.fence, "team_stalled");
              this.failures.set(task.id, "team_stalled");
              this.cancel();
              return "pause";
            }
            if (signal.action !== "continue")
              this.runs.progress(
                f,
                signal.action === "pause"
                  ? "stalled"
                  : "repeated_action_warning",
              );
            return signal.action === "pause" ? "pause" : "continue";
          },
        });
        if (this.closed) return;
        const current = this.runs.repository.record(f.runId, "task", task.id);
        if (current?.payload.state === "running")
          this.runs.updateTask(f, { state: "awaiting_user", waiting: "user" });
      })
      .catch((error: unknown) => {
        if (this.closed) return;
        const run = this.runs.read(f.runId),
          current = this.runs.repository.record(f.runId, "task", task.id);
        if (
          run.runEpoch !== f.runEpoch ||
          current?.payload.waiting === "paused"
        )
          return;
        const code =
          error && typeof error === "object" && "code" in error
            ? String(error.code)
            : "worker_failed";
        if (code === "analysis_approval_required") {
          try {
            this.runs.updateTask(f, { state: "awaiting_user", waiting: "user" });
          } catch {
            /* The current fence may already be superseded by a user intervention. */
          }
          return;
        }
        this.failures.set(task.id, code);
        try {
          this.runs.updateTask(f, { state: "failed", waiting: "user" });
        } catch {
          /* Original fenced outcome remains authoritative. */
        }
      })
      .finally(async () => {
        try {
          await this.cleanup(runtime);
        } catch (error) {
          this.recordCleanupFailure(error);
          this.failures.set(
            task.id,
            this.cleanupFailure ?? "runtime_cleanup_failed",
          );
          this.cancel();
        } finally {
          this.instances.delete(task.id);
          this.wake?.();
        }
      });
    this.instances.set(task.id, { runtime, done });
  }
}
