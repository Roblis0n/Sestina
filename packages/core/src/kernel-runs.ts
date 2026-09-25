import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { RunRepository } from "@sestina/research-store";
import {
  backupDatabase,
  migration027,
  migration028,
  withTransaction,
  type StorageDatabase,
} from "@sestina/storage";
import {
  AGENT_SCHEMA,
  agentFail,
  agentId,
  agentInt,
  parseAgentScope,
  parseAgentCandidateInput,
  isAgentScopeSubset,
  kernelRecord,
  kernelText,
  kernelHash,
  kernelBytesHash,
  kernelCanonicalJson,
  type AgentRun,
  type AgentScope,
  type AgentFence,
  type AgentRecord,
  type TaskGrant,
} from "@sestina/research";
import { KernelMaterials } from "./kernel-materials.js";

const id = (prefix: string) => `${prefix}_${randomUUID()}`;
const active = ["running", "pause_requested", "cancel_requested"];
const unknown = [
  "dispatch_intent_saved",
  "sent",
  "unknown_after_dispatch",
  "cancel_requested",
];
export class KernelRuns {
  readonly repository: RunRepository;
  constructor(
    private readonly db: StorageDatabase,
    readonly projectId: string,
    private readonly now = Date.now,
  ) {
    this.repository = new RunRepository(db, projectId);
  }
  async ensureSchema() {
    await new KernelMaterials(this.db, this.projectId).ensureSchema();
    for (const migration of [migration027, migration028]) {
      const version = this.db.get<{ v: number }>(
        "SELECT max(version) v FROM migrations WHERE status='completed'",
      )?.v;
      if (version !== undefined && version >= migration.version) continue;
      if (version !== migration.version - 1) agentFail("future_schema");
      const backup = await backupDatabase(this.db, {
        backupDirectory: join(dirname(this.db.path), "backups"),
        dataRoot: dirname(this.db.path),
      });
      withTransaction(this.db, () => {
        this.db.withKernelWrite("migration", () => {
          const current = this.db.get<{ v: number }>(
            "SELECT max(version) v FROM migrations WHERE status='completed'",
          )?.v;
          if (current === migration.version) return;
          if (current !== migration.version - 1) agentFail("future_schema");
          migration.up(this.db);
          this.db.run(
            "INSERT INTO migrations(version,name,status,runtime_version,backup_path,backup_hash,started_at,finished_at) VALUES(?,?,'completed','agent-cycle-2',?,?,?,?)",
            migration.version,
            migration.name,
            backup.path,
            backup.hash,
            this.now(),
            this.now(),
          );
          this.db.run(
            "INSERT INTO research_copy_inventory(copy_id,project_id,copy_kind,location_token,source_revision,content_hash,status,created_at,data) VALUES(?,?,'managed_backup',?,0,?,'retained',?,?)",
            `agent-schema-${backup.hash}`,
            this.projectId,
            `backups/${basename(backup.path)}`,
            backup.hash,
            this.time(),
            JSON.stringify({ schema: current, purpose: "pre_agent_migration" }),
          );
        });
      });
    }
  }
  private time() {
    return new Date(this.now()).toISOString();
  }
  private save(run: AgentRun, patch: Partial<AgentRun>) {
    return this.repository.put(
      { ...run, ...patch, revision: run.revision + 1, updatedAt: this.time() },
      run.revision,
    );
  }
  private record(
    run: AgentRun,
    kind: AgentRecord["kind"],
    payload: AgentRecord["payload"],
    recordId = id(kind),
    actorKind: AgentRecord["actorKind"] = "runtime",
  ): AgentRecord {
    return {
      schemaVersion: AGENT_SCHEMA,
      id: recordId,
      projectId: this.projectId,
      runId: run.id,
      runEpoch: run.runEpoch,
      goalRevision: run.goalRevision,
      grantRevision: run.grantRevision,
      createdAt: this.time(),
      actorKind,
      kind,
      payload,
    };
  }
  private event(
    run: AgentRun,
    type: string,
    operationId: string | null = null,
    code: string | null = null,
    stale = false,
  ) {
    return this.repository.add(
      this.record(run, "event", { type, operationId, code, stale }),
    );
  }
  list() {
    return this.repository.list();
  }
  read(runId: string) {
    return this.repository.get(runId);
  }
  details(runId: string) {
    const run = this.read(runId);
    return {
      run,
      grant: run.grantRevision
        ? this.repository.grant(runId, run.grantRevision)
        : null,
      records: this.repository.records(runId),
      budget: this.budget(runId),
    };
  }
  inspect(runId: string, before?: number) {
    const run = this.read(runId),
      page = this.repository.page(runId, before);
    const visible: Record<AgentRecord["kind"], readonly string[]> = {
      task: ["state"],
      attempt: ["requestId", "type", "state", "errorCode", "stale"],
      event: ["type", "operationId", "code", "stale"],
      message: [
        "messageId",
        "senderId",
        "recipientId",
        "kind",
        "status",
        "executed",
      ],
      candidate: ["name", "digest", "bytes", "status", "reviewId"],
      reservation: [
        "attemptId",
        "requests",
        "tools",
        "outputTokens",
        "candidateBytes",
        "state",
      ],
      checkpoint: ["lastAttemptId"],
      direction: ["fromGoalRevision", "actorId", "parentGrantRevision"],
      usage: [
        "attemptId",
        "hostSessionId",
        "windowId",
        "sequence",
        "mode",
        "tokens",
      ],
      host: ["hostSessionId", "expiresAt", "bundleId"],
    };
    return {
      run,
      grant: run.grantRevision
        ? this.repository.grant(runId, run.grantRevision)
        : null,
      budget: this.budget(runId),
      olderBefore: page.olderBefore,
      records: page.records.map((r) => ({
        ...r,
        payload: Object.fromEntries(
          visible[r.kind].map((k) => [k, r.payload[k]]),
        ),
      })),
    };
  }
  verifyScope(scope: AgentScope) {
    if (Date.parse(scope.validUntil) <= this.now()) agentFail("grant_expired");
    const materials = new KernelMaterials(this.db, this.projectId);
    for (const m of scope.materials) {
      const source = materials.read({
        artifactId: m.artifactId,
        revisionId: m.revisionId,
      });
      if (
        source.material.parsed.digest !== m.contentHash ||
        source.material.privacyVersion !== m.permissionVersion ||
        m.fragmentIds.some((f) => !source.fragments.some((s) => s.id === f))
      )
        agentFail("source_changed");
    }
  }
  create(input: unknown) {
    const v = kernelRecord(input, [
      "requestId",
      "projectSessionId",
      "goal",
      "scope",
    ]);
    agentId(v.requestId);
    agentId(v.projectSessionId);
    kernelText(v.goal, 8192);
    const scope = parseAgentScope(v.scope),
      inputHash = kernelHash(v);
    this.verifyScope(scope);
    return this.repository.transaction(() => {
      const old = this.list().find((r) => r.requestId === v.requestId);
      if (old) {
        if (old.inputHash !== inputHash) agentFail("idempotency_conflict");
        return old;
      }
      const run = this.repository.put({
        schemaVersion: AGENT_SCHEMA,
        id: id("run"),
        projectId: this.projectId,
        requestId: v.requestId as string,
        inputHash,
        projectSessionId: v.projectSessionId as string,
        goal: v.goal as string,
        goalRevision: 1,
        revision: 1,
        runEpoch: 0,
        grantRevision: 0,
        revocationEpoch: 0,
        mode: "delegated_task",
        status: "draft",
        scope,
        activeCoordinatorId: null,
        leaseUntil: 0,
        createdAt: this.time(),
        updatedAt: this.time(),
        checkpointRef: null,
        lastError: null,
        forgotten: false,
      });
      this.repository.add(
        this.record(
          run,
          "task",
          {
            state: "queued",
            purpose: run.goal,
            expectedOutput: "source-linked opinion and Markdown candidate",
            attemptRefs: [],
          },
          "task",
        ),
      );
      this.event(run, "run_created");
      return run;
    });
  }
  approve(runId: string, expectedRevision: number, actorId: string): TaskGrant {
    agentId(actorId);
    return this.repository.transaction(() => {
      const run = this.read(runId);
      if (run.revision !== expectedRevision) agentFail("stale_revision");
      if (
        !["draft", "awaiting_user", "paused", "ready"].includes(run.status) ||
        run.forgotten
      )
        agentFail("illegal_transition");
      this.verifyScope(run.scope);
      const receipt = id("approval"),
        revision = run.grantRevision + 1;
      const grant = this.repository.addGrant({
        schemaVersion: AGENT_SCHEMA,
        id: id("grant"),
        projectId: this.projectId,
        runId,
        revision,
        goalRevision: run.goalRevision,
        authorizationMode: "delegated_task",
        scope: run.scope,
        revocationEpoch: run.revocationEpoch,
        approvedBy: actorId,
        approvalReceiptRef: receipt,
        rootApprovalReceipt: receipt,
        createdAt: this.time(),
        derivedFromGrantRevision: null,
        directionReceiptRef: null,
        scopeDelta: null,
      });
      const saved = this.save(run, {
        grantRevision: revision,
        status: "ready",
        lastError: null,
      });
      this.event(saved, "grant_approved", receipt);
      return grant;
    });
  }
  direction(
    runId: string,
    expectedGoalRevision: number,
    newGoal: string,
    scopeInput: unknown,
    actorId: string,
    messageId: string,
  ) {
    kernelText(newGoal, 8192);
    agentId(actorId);
    agentId(messageId);
    const scope = parseAgentScope(scopeInput);
    return this.repository.transaction(() => {
      const run = this.read(runId),
        hash = kernelHash({ expectedGoalRevision, newGoal, scope, actorId });
      const prior = this.repository.record(runId, "direction", messageId);
      if (prior) {
        if (prior.payload.inputHash !== hash) agentFail("idempotency_conflict");
        return run;
      }
      if (
        run.goalRevision !== expectedGoalRevision ||
        run.forgotten ||
        ["completed", "cancelled"].includes(run.status)
      )
        agentFail("direction_stale");
      this.verifyScope(scope);
      const parent = this.repository.grant(runId, run.grantRevision);
      const subset = isAgentScopeSubset(scope, parent.scope);
      for (const attempt of this.repository.records(runId, "attempt")) {
        if (attempt.payload.state !== "prepared") continue;
        this.repository.update({
          ...attempt,
          payload: {
            ...attempt.payload,
            state: "failed_before_send",
            sideEffectObservation: "not_sent",
            errorCode: "direction_stale",
          },
        });
        this.reservationState(runId, attempt.id, "released");
      }
      const next = this.save(run, {
        goal: newGoal,
        goalRevision: run.goalRevision + 1,
        scope,
        runEpoch: run.runEpoch + 1,
        activeCoordinatorId: null,
        leaseUntil: 0,
        checkpointRef: null,
        status: subset ? "paused" : "awaiting_user",
        lastError: null,
        grantRevision: subset ? run.grantRevision + 1 : run.grantRevision,
      });
      this.repository.add(
        this.record(
          next,
          "direction",
          {
            fromGoalRevision: run.goalRevision,
            goal: newGoal,
            scopeHash: kernelHash(scope),
            actorId,
            parentGrantRevision: parent.revision,
            inputHash: hash,
          },
          messageId,
          "user",
        ),
      );
      if (subset)
        this.repository.addGrant({
          ...parent,
          id: id("grant"),
          revision: next.grantRevision,
          goalRevision: next.goalRevision,
          scope,
          createdAt: this.time(),
          derivedFromGrantRevision: parent.revision,
          directionReceiptRef: messageId,
          scopeDelta: kernelHash({ parent: parent.scope, child: scope }),
        });
      const task =
        this.repository.record(runId, "task", "task") ??
        agentFail("corrupt_state");
      this.repository.update({
        ...task,
        payload: { ...task.payload, state: "queued", purpose: newGoal },
      });
      this.event(next, "direction_changed", messageId);
      return next;
    });
  }
  private valid(run: AgentRun) {
    if (run.forgotten) agentFail("source_missing");
    if (!run.grantRevision) agentFail("permission_denied");
    const grant = this.repository.grant(run.id, run.grantRevision);
    if (grant.revocationEpoch !== run.revocationEpoch)
      agentFail("grant_revoked");
    if (
      grant.goalRevision !== run.goalRevision ||
      kernelHash(grant.scope) !== kernelHash(run.scope)
    )
      agentFail("direction_stale");
    this.verifyScope(grant.scope);
    return grant;
  }
  claim(runId: string, coordinatorId: string): AgentFence {
    agentId(coordinatorId);
    return this.repository.transaction(() => {
      let run = this.read(runId);
      this.valid(run);
      if (run.status === "running" && run.leaseUntil > this.now())
        agentFail("project_busy");
      if (active.includes(run.status)) {
        this.recoverOne(run);
        run = this.read(runId);
      }
      if (
        run.status === "uncertain" ||
        this.repository
          .records(runId, "attempt")
          .some((a) => unknown.includes(String(a.payload.state)))
      )
        agentFail("operation_unknown");
      if (!["ready", "paused", "failed"].includes(run.status))
        agentFail("illegal_transition");
      run = this.save(run, {
        status: "running",
        runEpoch: run.runEpoch + 1,
        activeCoordinatorId: coordinatorId,
        leaseUntil: this.now() + 30000,
        lastError: null,
      });
      const task =
        this.repository.record(runId, "task", "task") ??
        agentFail("corrupt_state");
      this.repository.update({
        ...task,
        payload: { ...task.payload, state: "running" },
      });
      this.event(run, "run_started");
      return {
        runId,
        runEpoch: run.runEpoch,
        goalRevision: run.goalRevision,
        grantRevision: run.grantRevision,
        coordinatorId,
      };
    });
  }
  assertFence(f: AgentFence) {
    const run = this.read(f.runId);
    this.valid(run);
    if (
      run.status !== "running" ||
      run.runEpoch !== f.runEpoch ||
      run.goalRevision !== f.goalRevision ||
      run.grantRevision !== f.grantRevision ||
      run.activeCoordinatorId !== f.coordinatorId ||
      run.leaseUntil <= this.now()
    )
      agentFail("direction_stale");
    return run;
  }
  heartbeat(f: AgentFence) {
    return this.repository.transaction(() => {
      const r = this.assertFence(f);
      return this.save(r, { leaseUntil: this.now() + 30000 });
    });
  }
  stop(runId: string, kind: "pause" | "cancel" | "revoke") {
    return this.repository.transaction(() => {
      const run = this.read(runId);
      if (["completed", "cancelled"].includes(run.status)) return run;
      const cancel = kind !== "pause",
        next = this.save(run, {
          status: cancel ? "cancel_requested" : "pause_requested",
          runEpoch: run.runEpoch + 1,
          revocationEpoch: run.revocationEpoch + (cancel ? 1 : 0),
          leaseUntil: 0,
          activeCoordinatorId: null,
        });
      this.event(next, cancel ? "cancel_requested" : "pause_requested");
      return next;
    });
  }
  finishStop(runId: string) {
    return this.repository.transaction(() => {
      const run = this.read(runId);
      return active.includes(run.status) ? this.recoverOne(run) : run;
    });
  }
  private recoverOne(run: AgentRun) {
    let unresolved = false;
    // A local immutable publish is reconciled by its recorded digest, never by
    // rerunning a Provider operation or trusting a filename supplied by a host.
    for (const c of this.repository.records(run.id, "candidate")) {
      if (
        run.forgotten ||
        !["unavailable", "published"].includes(String(c.payload.status))
      )
        continue;
      try {
        new KernelMaterials(this.db, this.projectId).blob(
          String(c.payload.digest),
          Number(c.payload.bytes),
        );
        this.repository.update({
          ...c,
          payload: { ...c.payload, status: "indexed" },
        });
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          error.code === "material_blob_missing"
        ))
          throw error;
      }
    }
    for (const a of this.repository.records(run.id, "attempt")) {
      if (
        a.payload.type === "tool" &&
        unknown.includes(String(a.payload.state))
      ) {
        const input = kernelRecord(a.payload.input, ["name", "arguments"]),
          c = this.repository.record(
            run.id,
            "candidate",
            `candidate:${String(a.payload.requestId)}`,
          );
        if (c?.payload.status === "indexed") {
          const result = {
            text: JSON.stringify({
              candidateId: c.id,
              digest: c.payload.digest,
              status: "candidate_only",
              scriptExecution: String(c.payload.name).endsWith(".py")
                ? "unavailable_not_run"
                : null,
            }),
            sources: a.payload.sources,
            progressKey: String(c.payload.digest),
          };
          this.repository.update({
            ...a,
            payload: {
              ...a.payload,
              state: "settled",
              result,
              errorCode: null,
              sideEffectObservation: "observed",
            },
          });
          this.reservationState(run.id, a.id, "consumed");
          continue;
        }
        // Reads are deterministic and side-effect free. A missing immutable
        // candidate can be retried under a fresh fence with the same input.
        if (
          ["read_source", "source_statistics"].includes(String(input.name)) ||
          c?.payload.status === "unavailable"
        ) {
          this.repository.update({
            ...a,
            payload: {
              ...a.payload,
              state: "failed_before_send",
              sideEffectObservation: "not_sent",
              errorCode: "local_operation_interrupted",
            },
          });
          this.reservationState(run.id, a.id, "released");
          continue;
        }
      }
      if (unknown.includes(String(a.payload.state))) {
        unresolved = true;
        this.repository.update({
          ...a,
          payload: {
            ...a.payload,
            state: "unknown_after_dispatch",
            sideEffectObservation: "unknown",
          },
        });
        this.reservationState(run.id, a.id, "unknown");
      } else if (a.payload.state === "prepared") {
        this.repository.update({
          ...a,
          payload: {
            ...a.payload,
            state: "failed_before_send",
            sideEffectObservation: "not_sent",
            errorCode: "interrupted_before_send",
          },
        });
        this.reservationState(run.id, a.id, "released");
      } else if (a.payload.state === "response_received") {
        this.repository.update({
          ...a,
          payload: { ...a.payload, state: "settled" },
        });
        this.reservationState(run.id, a.id, "consumed");
      }
    }
    for (const m of this.repository.records(run.id, "message")) {
      if (m.payload.kind !== "result" || m.payload.executed === true) continue;
      const operation = this.repository
        .records(run.id, "attempt")
        .find(
          (a) =>
            a.payload.requestId === `tool:host:${m.id}` &&
            a.payload.state === "settled",
        );
      if (operation)
        this.repository.update({
          ...m,
          payload: { ...m.payload, executed: true },
        });
    }
    const status = unresolved
      ? "uncertain"
      : run.status === "cancel_requested"
        ? "cancelled"
        : "paused";
    const next = this.save(run, {
      status,
      runEpoch: run.runEpoch + 1,
      leaseUntil: 0,
      activeCoordinatorId: null,
      lastError: unresolved ? "operation_unknown" : null,
    });
    const task =
      this.repository.record(run.id, "task", "task") ??
      agentFail("corrupt_state");
    this.repository.update({
      ...task,
      payload: {
        ...task.payload,
        state: status === "cancelled" ? "cancelled" : "awaiting_user",
      },
    });
    this.event(next, `run_${status}`);
    return next;
  }
  recover(exclusiveOwnership = false) {
    return this.repository.transaction(() =>
      this.list()
        .filter(
          (r) =>
            active.includes(r.status) &&
            (exclusiveOwnership || r.leaseUntil <= this.now()),
        )
        .map((r) => this.recoverOne(r)),
    );
  }
  reserve(
    f: AgentFence,
    requestId: string,
    type: "provider" | "tool" | "host",
    input: unknown,
    sources: unknown[],
    candidateBytes = 0,
  ) {
    agentId(requestId);
    agentInt(candidateBytes, 33554432);
    if (Buffer.byteLength(kernelCanonicalJson(input)) > 1048576)
      agentFail("output_limit_exceeded");
    return this.repository.transaction(() => {
      const run = this.assertFence(f),
        inputHash = kernelHash({ type, input, sources }),
        prior = this.repository
          .records(run.id, "attempt")
          .findLast((a) => a.payload.requestId === requestId);
      if (prior) {
        if (prior.payload.inputHash !== inputHash)
          agentFail("idempotency_conflict");
        if (unknown.includes(String(prior.payload.state)))
          agentFail("operation_unknown");
        if (prior.payload.state !== "failed_before_send") return prior;
      }
      const b = this.budget(run.id),
        p = run.scope.budget;
      if (
        (type !== "tool" && b.requests >= p.requests) ||
        (type === "tool" && b.tools >= p.tools) ||
        b.candidateBytes + candidateBytes > p.candidateBytes ||
        b.inFlight >= p.concurrency
      )
        agentFail("budget_exhausted");
      const attempt = this.repository.add(
        this.record(run, "attempt", {
          requestId,
          type,
          inputHash,
          input,
          state: "prepared",
          result: null,
          sources,
          errorCode: null,
          sideEffectObservation: "none",
          adapterVersion: "sestina-1",
          stale: false,
        }),
      );
      this.repository.add(
        this.record(
          run,
          "reservation",
          {
            attemptId: attempt.id,
            requests: type === "tool" ? 0 : 1,
            tools: type === "tool" ? 1 : 0,
            outputTokens: type === "tool" ? 0 : p.outputTokens,
            candidateBytes,
            state: "reserved",
          },
          attempt.id,
        ),
      );
      const task =
        this.repository.record(run.id, "task", "task") ??
        agentFail("corrupt_state");
      this.repository.update({
        ...task,
        payload: {
          ...task.payload,
          attemptRefs: [...(task.payload.attemptRefs as string[]), attempt.id],
        },
      });
      this.event(run, "request_prepared", attempt.id);
      return attempt;
    });
  }
  dispatch(f: AgentFence, attemptId: string) {
    return this.repository.transaction(() => {
      const run = this.assertFence(f),
        a =
          this.repository.record(run.id, "attempt", attemptId) ??
          agentFail("relation_mismatch");
      if (
        a.runEpoch !== f.runEpoch ||
        a.goalRevision !== f.goalRevision ||
        a.grantRevision !== f.grantRevision ||
        a.payload.state !== "prepared"
      )
        agentFail("direction_stale");
      const next = this.repository.update({
        ...a,
        payload: { ...a.payload, state: "dispatch_intent_saved" },
      });
      this.event(
        run,
        a.payload.type === "tool" ? "tool_started" : "request_started",
        attemptId,
      );
      return next;
    });
  }
  sent(f: AgentFence, attemptId: string) {
    return this.repository.transaction(() => {
      const a =
        this.repository.record(f.runId, "attempt", attemptId) ??
        agentFail("relation_mismatch");
      if (
        a.runEpoch !== f.runEpoch ||
        a.payload.state !== "dispatch_intent_saved"
      )
        agentFail("direction_stale");
      return this.repository.update({
        ...a,
        payload: {
          ...a.payload,
          state: "sent",
          sideEffectObservation: "dispatched",
        },
      });
    });
  }
  private reservationState(runId: string, attemptId: string, state: string) {
    const r =
      this.repository.record(runId, "reservation", attemptId) ??
      agentFail("corrupt_state");
    this.repository.update({ ...r, payload: { ...r.payload, state } });
  }
  observe(
    f: AgentFence,
    attemptId: string,
    result: unknown,
    errorCode: string | null = null,
    knownNotSent = false,
  ) {
    return this.repository.transaction(() => {
      const run = this.read(f.runId),
        a =
          this.repository.record(run.id, "attempt", attemptId) ??
          agentFail("relation_mismatch");
      if (a.runEpoch !== f.runEpoch || a.goalRevision !== f.goalRevision)
        agentFail("relation_mismatch");
      if (a.payload.state === "settled") {
        if (kernelHash(a.payload.result) !== kernelHash(result))
          agentFail("idempotency_conflict");
        return a;
      }
      const stale =
        run.runEpoch !== f.runEpoch ||
        run.goalRevision !== f.goalRevision ||
        run.status !== "running";
      const state = errorCode
        ? knownNotSent
          ? "failed_before_send"
          : "unknown_after_dispatch"
        : "response_received";
      const observed = this.repository.update({
        ...a,
        payload: {
          ...a.payload,
          result: run.forgotten ? null : result,
          input: run.forgotten ? null : a.payload.input,
          sources: run.forgotten ? [] : a.payload.sources,
          state,
          errorCode,
          sideEffectObservation: errorCode
            ? knownNotSent
              ? "not_sent"
              : "unknown"
            : "observed",
          stale,
        },
      });
      this.reservationState(
        run.id,
        attemptId,
        errorCode ? (knownNotSent ? "released" : "unknown") : "consumed",
      );
      this.event(
        {
          ...run,
          runEpoch: a.runEpoch,
          goalRevision: a.goalRevision,
          grantRevision: a.grantRevision,
        },
        stale
          ? "stale_result"
          : errorCode
            ? "request_failed"
            : a.payload.type === "tool"
              ? "tool_result"
              : "response_received",
        attemptId,
        errorCode,
        stale,
      );
      return observed;
    });
  }
  settle(runId: string, attemptId: string) {
    return this.repository.transaction(() => {
      const a =
        this.repository.record(runId, "attempt", attemptId) ??
        agentFail("relation_mismatch");
      if (a.payload.state !== "response_received")
        agentFail("illegal_transition");
      return this.repository.update({
        ...a,
        payload: { ...a.payload, state: "settled" },
      });
    });
  }
  budget(runId: string) {
    const rs = this.repository.records(runId, "reservation"),
      attempts = this.repository.records(runId, "attempt"),
      usage = this.repository.records(runId, "usage");
    let knownTokens = 0,
      usageUnknown = false;
    const seen = new Map<string, { sequence: number; tokens: number }>();
    for (const u of usage) {
      const p = u.payload;
      if (p.tokens === null) {
        usageUnknown = true;
        continue;
      }
      const n = Number(p.tokens);
      if (p.mode === "delta") {
        knownTokens += n;
        continue;
      }
      const key = `${String(p.hostSessionId)}:${String(p.windowId)}`,
        old = seen.get(key);
      if (old && Number(p.sequence) <= old.sequence) continue;
      if (old && n < old.tokens) {
        usageUnknown = true;
        continue;
      }
      knownTokens += n - (old?.tokens ?? 0);
      seen.set(key, { sequence: Number(p.sequence), tokens: n });
    }
    const count = (field: string) =>
      rs.reduce(
        (sum, r) =>
          sum + (r.payload.state === "released" ? 0 : Number(r.payload[field])),
        0,
      );
    return {
      requests: count("requests"),
      tools: count("tools"),
      candidateBytes: count("candidateBytes"),
      reservedOutputTokens: count("outputTokens"),
      inFlight: rs.filter((r) => r.payload.state === "reserved").length,
      unknownRequests: rs.filter(
        (r) => r.payload.state === "unknown" && Number(r.payload.requests) > 0,
      ).length,
      knownTokens,
      usageUnknown:
        usageUnknown ||
        attempts.some(
          (a) =>
            a.payload.type !== "tool" &&
            a.payload.state !== "failed_before_send" &&
            !usage.some((u) => u.payload.attemptId === a.id),
        ),
      cost: "unknown",
    };
  }
  usage(runId: string, input: unknown) {
    const v = kernelRecord(input, [
      "id",
      "attemptId",
      "hostSessionId",
      "windowId",
      "sequence",
      "mode",
      "tokens",
    ]);
    agentId(v.id);
    const inputHash = kernelHash(v);
    return this.repository.transaction(() => {
      const run = this.read(runId),
        old = this.repository.record(runId, "usage", v.id as string);
      if (old) {
        if (old.payload.inputHash !== inputHash)
          agentFail("idempotency_conflict");
        return old;
      }
      const attempt =
        this.repository.record(runId, "attempt", String(v.attemptId)) ??
        agentFail("relation_mismatch");
      const { id: recordId, ...payload } = v;
      return this.repository.add(
        this.record(
          {
            ...run,
            runEpoch: attempt.runEpoch,
            goalRevision: attempt.goalRevision,
            grantRevision: attempt.grantRevision,
          },
          "usage",
          { ...payload, inputHash },
          recordId as string,
        ),
      );
    });
  }
  checkpoint(
    f: AgentFence,
    messages: unknown[],
    sources: unknown[],
    lastAttemptId: string | null,
  ) {
    return this.repository.transaction(() => {
      const run = this.assertFence(f),
        record = this.repository.add(
          this.record(run, "checkpoint", { messages, sources, lastAttemptId }),
        );
      this.save(run, { checkpointRef: record.id });
      return record;
    });
  }
  finish(f: AgentFence, errorCode: string | null = null) {
    return this.repository.transaction(() => {
      const run = this.read(f.runId);
      if (
        run.runEpoch !== f.runEpoch ||
        run.activeCoordinatorId !== f.coordinatorId ||
        run.status !== "running"
      )
        agentFail("direction_stale");
      try {
        this.valid(run);
      } catch {
        errorCode ??= "grant_expired";
      }
      const records = this.repository.records(run.id),
        uncertain = records.some(
          (r) =>
            r.kind === "attempt" && unknown.includes(String(r.payload.state)),
        );
      const candidates = records.filter(
        (r) =>
          r.kind === "candidate" &&
          r.goalRevision === f.goalRevision &&
          r.payload.status === "indexed",
      );
      const complete =
        candidates.some((c) => String(c.payload.name).endsWith(".md")) &&
        candidates.some((c) => c.payload.opinion !== null);
      const status = uncertain
        ? "uncertain"
        : errorCode
          ? "paused"
          : complete
            ? "completed"
            : "awaiting_user";
      const next = this.save(run, {
        status,
        lastError: uncertain
          ? "operation_unknown"
          : (errorCode ?? (complete ? null : "output_incomplete")),
        activeCoordinatorId: null,
        leaseUntil: 0,
      });
      const task =
        this.repository.record(run.id, "task", "task") ??
        agentFail("corrupt_state");
      this.repository.update({
        ...task,
        payload: {
          ...task.payload,
          state: status === "completed" ? "completed" : "awaiting_user",
        },
      });
      this.event(next, `run_${status}`, null, next.lastError);
      return next;
    });
  }
  source(
    f: AgentFence,
    artifactId: string,
    revisionId: string,
    fragmentId: string,
    offset = 0,
    limit = 6000,
  ) {
    const run = this.assertFence(f);
    agentInt(offset);
    agentInt(limit, 6000);
    if (limit < 1) agentFail("invalid_record");
    const material =
      run.scope.materials.find(
        (m) =>
          m.artifactId === artifactId &&
          m.revisionId === revisionId &&
          m.fragmentIds.includes(fragmentId),
      ) ?? agentFail("permission_denied");
    const source = new KernelMaterials(this.db, this.projectId).read({
      artifactId,
      revisionId,
      fragmentId,
    });
    if (
      source.sourceRef?.digest !== material.contentHash ||
      source.sourceRef.permissionVersion !== material.permissionVersion
    )
      agentFail("source_changed");
    if (offset > source.text.length) agentFail("invalid_record");
    const end = Math.min(source.text.length, offset + limit);
    return {
      text: source.text.slice(offset, end),
      sourceRef: source.sourceRef,
      offset,
      nextOffset: end < source.text.length ? end : null,
      totalCharacters: source.text.length,
      outbound: material.outbound,
    };
  }
  candidate(
    f: AgentFence,
    requestId: string,
    input: unknown,
    sources: unknown[],
  ) {
    const v = parseAgentCandidateInput(input);
    agentId(requestId);
    const run = this.assertFence(f);
    if (v.rootHandle !== run.scope.candidateRootHandle)
      agentFail("permission_denied");
    if (!sources.length) agentFail("source_missing");
    for (const ref of sources) {
      const s = kernelRecord(ref, [
        "schemaVersion",
        "projectId",
        "artifactId",
        "revisionId",
        "digest",
        "originalDigest",
        "fragmentId",
        "locator",
        "availability",
        "permissionVersion",
      ]);
      const actual = this.source(
        f,
        String(s.artifactId),
        String(s.revisionId),
        String(s.fragmentId),
      );
      if (kernelHash(actual.sourceRef) !== kernelHash(ref))
        agentFail("source_changed");
    }
    const digest = kernelBytesHash(v.text),
      bytes = Buffer.byteLength(v.text),
      inputHash = kernelHash({ input: v, sources });
    const old = this.repository.record(run.id, "candidate", requestId);
    if (old && old.payload.inputHash !== inputHash)
      agentFail("idempotency_conflict");
    if (old?.payload.status === "indexed") return old;
    // The durable intent precedes file publication; recovery can reconcile its digest.
    const record =
      old ??
      this.repository.transaction(() => {
        this.assertFence(f);
        return this.repository.add(
          this.record(
            run,
            "candidate",
            {
              name: v.name,
              digest,
              bytes,
              sources,
              status: "unavailable",
              reviewId: null,
              opinion: v.opinion,
              inputHash,
            },
            requestId,
          ),
        );
      });
    new KernelMaterials(this.db, this.projectId).publishCandidate(
      Buffer.from(v.text),
    );
    return this.repository.transaction(() => {
      this.assertFence(f);
      const saved = this.repository.update({
        ...record,
        payload: { ...record.payload, status: "indexed" },
      });
      this.event(run, "candidate_created", record.id);
      return saved;
    });
  }
  candidateText(runId: string, candidateId: string) {
    const run = this.read(runId);
    if (run.forgotten) agentFail("source_missing");
    const c =
      this.repository.record(runId, "candidate", candidateId) ??
      agentFail("relation_mismatch");
    if (c.payload.status !== "indexed") agentFail("source_missing");
    return new KernelMaterials(this.db, this.projectId)
      .blob(String(c.payload.digest), Number(c.payload.bytes))
      .toString("utf8");
  }
  linkReview(runId: string, candidateId: string, reviewId: string) {
    return this.repository.transaction(() => {
      const c =
        this.repository.record(runId, "candidate", candidateId) ??
        agentFail("relation_mismatch");
      if (c.payload.reviewId !== null && c.payload.reviewId !== reviewId)
        agentFail("idempotency_conflict");
      return this.repository.update({
        ...c,
        payload: { ...c.payload, reviewId },
      });
    });
  }
  message(f: AgentFence, messageId: string, input: unknown) {
    agentId(messageId);
    const v = kernelRecord(input, [
        "senderId",
        "recipientId",
        "kind",
        "body",
        "sourceRefs",
      ]),
      inputHash = kernelHash(v);
    if (v.kind === "user_direction") agentFail("authority_required");
    return this.repository.transaction(() => {
      const run = this.assertFence(f),
        old = this.repository.record(run.id, "message", messageId);
      if (old) {
        if (old.payload.inputHash !== inputHash)
          agentFail("idempotency_conflict");
        return old;
      }
      return this.repository.add(
        this.record(
          run,
          "message",
          { ...v, messageId, status: "persisted", executed: false, inputHash },
          messageId,
          "host",
        ),
      );
    });
  }
  acknowledge(f: AgentFence, messageId: string, executed = false) {
    return this.repository.transaction(() => {
      const run = this.assertFence(f),
        m =
          this.repository.record(run.id, "message", messageId) ??
          agentFail("relation_mismatch");
      if (m.runEpoch !== f.runEpoch) agentFail("direction_stale");
      return this.repository.update({
        ...m,
        payload: {
          ...m.payload,
          status: "acknowledged",
          executed: m.payload.executed === true || executed,
        },
      });
    });
  }
  delivered(f: AgentFence, messageId: string) {
    return this.repository.transaction(() => {
      const run = this.assertFence(f),
        m =
          this.repository.record(run.id, "message", messageId) ??
          agentFail("relation_mismatch");
      if (m.runEpoch !== f.runEpoch) agentFail("direction_stale");
      if (m.payload.status === "acknowledged") return m;
      return this.repository.update({
        ...m,
        payload: { ...m.payload, status: "delivered" },
      });
    });
  }
  progress(f: AgentFence, code: string) {
    return this.repository.transaction(() =>
      this.event(this.assertFence(f), "progress_warning", null, code),
    );
  }
}
