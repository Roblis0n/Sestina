import { verifyReproductionOrigin } from "./kernel-reproduction.js";
import { verifyObservationRun } from "./kernel-observation-reanalysis.js";
import { verifyAnalysisPreparation } from "./kernel-analysis-preparation.js";
import { randomUUID } from "node:crypto";
import { RunRepository } from "@sestina/research-store";
import {
  AGENT_SCHEMA_VERSION,
  type StorageDatabase,
} from "@sestina/storage";
import {
  AGENT_SCHEMA,
  agentFail,
  agentId,
  agentInt,
  parseAgentScope,
  parseAnalysisMethod,
  parseAnalysisPreparationCommitment,
  parseAgentCandidateInput,
  isAgentScopeSubset,
  kernelRecord,
  kernelText,
  kernelHash,
  kernelBytesHash,
  kernelCanonicalJson,
  createAnalysisExecutionManifest,
  resultsSourceId,
  parseAnalysisArtifactRef,
  parseAnalysisArtifactReference,
  TEAM_ANALYSIS_ARTIFACT_NAMES,
  type AgentRun,
  type AgentScope,
  type AgentFence,
  type AgentRecord,
  type TaskGrant,
  parsePiAnalysisPlan,
  parseDesignDraftPayload,
  parseManuscriptDraftConfig,
  parseMaterialSourceRef,
  opinionTaskAuthorContext,
  type PiAnalysisPlan,
  type AnalysisArtifactRef,
  type TeamAnalysisArtifactName,
  PI_ANALYSIS_LIMITS,
} from "@sestina/research";
import { KernelMaterials, withMaterialVerificationMemo } from "./kernel-materials.js";
import { KernelClaimImpact } from "./kernel-claim-impact.js";
import { KernelLiterature } from "./kernel-literature.js";
import { KernelLiteratureRegister } from "./kernel-literature-register.js";
import { KernelManuscripts } from "./kernel-manuscripts.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { readResultSource as readVerifiedResultSource, verifyResultsScope, verifySelectedResultSources } from "./kernel-results.js";
import { researchContext, memoryProposal } from "./kernel-context.js";
import { verifyDesignOrigin } from "./kernel-designs.js";
import {
  assertWorkflowScope,
  normalizeWorkflowResult,
  workflowRead,
  workflowSelection,
  parseWorkflowDecision,
  screeningReuse,
  opinionCandidateSaveAttemptIndex,
  opinionSourceReadCoverage,
} from "./kernel-workflows.js";

const id = (prefix: string) => `${prefix}_${randomUUID()}`;
const active = ["running", "pause_requested", "cancel_requested"];
const unknown = [
  "dispatch_intent_saved",
  "sent",
  "unknown_after_dispatch",
  "cancel_requested",
];

export interface TeamAnalysisReadArtifact {
  name: TeamAnalysisArtifactName;
  candidateId: string;
  digest: string;
  bytes: number;
  analysisReference: { planId: string; artifactName: TeamAnalysisArtifactName };
}

export interface TeamAnalysisReadGrant {
  plan: PiAnalysisPlan;
  planDigest: string;
  ownerTaskId: string;
  ownerAgentId: string;
  directionRevision: number;
  approvalMessageId: string;
  attemptId: string;
  executionIdentity: string;
  artifacts: TeamAnalysisReadArtifact[];
}

export interface TeamAnalysisPlanProjection {
  plan: PiAnalysisPlan;
  planDigest: string;
  current: boolean;
  approved: boolean;
  ownerTaskId: string;
  ownerAgentId: string;
  directionRevision: number;
  approval: { messageId: string; actorId: string; planDigest: string } | null;
  execution: {
    attemptId: string | null;
    state: string;
    outcome: string | null;
    executionIdentity: string | null;
    artifacts: TeamAnalysisReadArtifact[];
    artifactsIntegrity: "verified" | "incomplete" | "unavailable";
  };
  team?: {
    ownerTaskId: string;
    ownerAgentId: string;
    directionRevision: number;
    approvalMessageId: string | null;
    execution: {
      status: "not_started" | "running" | "completed" | "failed" | "unknown";
      jobAttemptId: string | null;
      executionIdentity: string | null;
    };
    artifacts: (TeamAnalysisReadArtifact & { referencedByCandidateIds: string[] })[];
  };
}

export class KernelRuns {
  readonly repository: RunRepository;
  constructor(
    private readonly db: StorageDatabase,
    readonly projectId: string,
    private readonly now = Date.now,
  ) {
    this.repository = new RunRepository(db, projectId);
  }
  /** Exact source proofs may be reused only within the existing synchronous
   * material-verification scope. No scope means no cache; failures are never cached. */
  sourceVerification<T>(key:string,read:()=>T):T {
    return withMaterialVerificationMemo(this.db,this.projectId,`run-source-proof:${key}`,read);
  }
  ensureSchema() {
    const version = this.db.get<{ v: number }>(
      "SELECT max(version) v FROM migrations WHERE status='completed'",
    )?.v;
    // Existing handles cannot replace their own SQLite file. The project-open
    // coordinator validates and publishes the upgrade before exposing a writer.
    if (version !== AGENT_SCHEMA_VERSION) agentFail("future_schema");
    this.db.assertWritable();
    return Promise.resolve();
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
    owner?: AgentFence,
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
      ...(owner?.taskId && owner.agentId
        ? {
            schemaVersion: "2.0.0" as const,
            taskId: owner.taskId,
            agentId: owner.agentId,
          }
        : {}),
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
  context(runId: string, fence?: AgentFence) {
    return researchContext(this.db, this.projectId, this.read(runId), this.time(), fence);
  }
  memoryProposal(runId: string, candidateId: string) {
    return memoryProposal(this.db, this.projectId, runId, candidateId, this.candidateText(runId, candidateId));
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
    const used=this.repository.records(runId,"attempt").filter(a=>a.payload.type==="provider"&&(a.payload.input as {purpose?:string}|null)?.purpose==="research"&&["sent","response_received","settled","unknown"].includes(String(a.payload.state))).at(-1);
    const usedInput=used?.payload.input as {contextBundle?:unknown;compression?:unknown}|null|undefined;
    const visible: Record<AgentRecord["kind"], readonly string[]> = {
      task: [
        "state",
        "purpose",
        "expectedOutput",
        "ownerAgentId",
        "dependsOn",
        "waiting",
        "priority",
        "round",
        "outputIds",
        "instance",
        "analysisOwner",
      ],
      attempt: ["requestId", "type", "state", "errorCode", "stale"],
      event: ["type", "operationId", "code", "stale"],
      message: [
        "messageId",
        "senderId",
        "recipientId",
        "kind",
        "status",
        "executed",
        "body",
        "sourceRefs",
        "replyTo",
        "disputeId",
      ],
      candidate: [
        "name",
        "digest",
        "bytes",
        "status",
        "reviewId",
        "sources",
        "opinion",
        "analysisRefs",
      ],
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
      host: ["hostSessionId", "expiresAt", "bundleId", "executionIdentity"],
    };
    return {
      context: this.context(runId),
      contextUsed:used&&usedInput?.contextBundle?{attemptId:used.id,state:used.payload.state,contextBundle:usedInput.contextBundle,compression:usedInput.compression??null}:null,
      run,
      grant: run.grantRevision
        ? this.repository.grant(runId, run.grantRevision)
        : null,
      budget: this.budget(runId),
      olderBefore: page.olderBefore,
      highlights: this.repository
        .page(runId, before, ["candidate", "message"])
        .records.map((r) => ({
          ...r,
          payload: Object.fromEntries(
            visible[r.kind]
              .filter((k) => r.payload[k] !== undefined)
              .map((k) => [k, r.payload[k]]),
          ),
        })),
      records: page.records.map((r) => ({
        ...r,
        payload: Object.fromEntries(
          visible[r.kind]
            .filter((k) => r.payload[k] !== undefined)
            .map((k) => [k, r.payload[k]]),
        ),
      })),
      tasks: this.teamTasks(runId).map((t) => ({
        ...t,
        payload: Object.fromEntries(
          visible.task
            .filter((k) => t.payload[k] !== undefined)
            .map((k) => [k, t.payload[k]]),
        ),
      })),
    };
  }
  verifyScope(scope: AgentScope) {
    verifyAnalysisPreparation(this.db, this.projectId, scope, this);
    new KernelLiteratureRegister(this.db, this.projectId).verifyPreparation(scope);
    if (Date.parse(scope.validUntil) <= this.now()) agentFail("grant_expired");
    const materials = new KernelMaterials(this.db, this.projectId);
    const literature = new KernelLiterature(this.db, this.projectId);
    for (const m of scope.materials) {
      const source = materials.read({
        artifactId: m.artifactId,
        revisionId: m.revisionId,
      });
      const indexedFragmentIds = new Set(source.fragments.map((fragment) => fragment.id));
      if (
        source.material.parsed.digest !== m.contentHash ||
        source.material.privacyVersion !== m.permissionVersion ||
        m.fragmentIds.some((f) => !indexedFragmentIds.has(f)) ||
        m.selectedRanges?.some((range) => {
          const fragment = source.fragments.find((item) => item.id === range.fragmentId);
          return !fragment || range.end > fragment.locator.end - fragment.locator.start;
        })
      )
        agentFail("source_changed");
      // A prefilled claim workflow must recheck its manuscript's matrix and
      // original-source dependencies at dispatch, not only at prefill time.
      if (source.material.authorMatrix) {
        const adopted = literature.author.matrix({ artifactId: m.artifactId, revisionId: m.revisionId });
        // A literature-draft scope is independently reconstructed below from
        // its selected rows. Other consumers must validate the whole matrix.
        if (scope.workflow?.kind !== "literature_draft") literature.author.assertCurrent(adopted.doc);
      } else literature.validateMaterial(source.material);
    }
    literature.verifyScope(scope);
    this.verifyOpinionAuthorScope(scope);
    if (["results_draft", "opinion_reply", "manuscript_draft"].includes(scope.workflow?.kind ?? ""))
      verifyResultsScope(this, scope.workflow);
    if (scope.workflow?.kind === "manuscript_draft")
      new KernelManuscripts(this.db, this.projectId).verifyDraftWritingScope(scope.workflow.config);
  }
  verifyOpinionAuthorScope(scope: AgentScope) {
    const workflow = scope.workflow;
    if (workflow?.kind !== "opinion_reply" || !opinionTaskAuthorContext(workflow.config)) return;
    if (scope.context?.memories.length || scope.context?.constraints.length || scope.designOrigin || scope.reproductionOrigin)
      agentFail("opinion_author_basis_local_only");
    return new KernelOpinions(this.db, this.projectId).verifyAuthorReplyScope(workflow, scope.materials);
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
    const existing=this.list().find((run)=>run.requestId===v.requestId);
    if(existing){
      const retryHash = scope.reproductionOrigin ? kernelHash({ ...v, projectSessionId: existing.projectSessionId }) : inputHash;
      if(existing.inputHash!==retryHash)agentFail("idempotency_conflict");return existing;
    }
    if (scope.workflow?.kind === "analysis") {
      const method = parseAnalysisMethod(scope.workflow.config.method);
      if (method.id === "ols-hc3") {
        const preparation=parseAnalysisPreparationCommitment(scope.workflow.config.preparation,method);
        if (preparation.version==="2.0.0" && !preparation.commonSample.agreement.origins) agentFail("unsupported_schema");
      }
      if (method.id === "welch-two-sample") {
        const dictionary = scope.workflow.config.dataDictionary as Record<string, unknown>;
        const meaning = dictionary[method.variables.group];
        if (typeof meaning !== "string" || !meaning.trim()) agentFail("invalid_record");
      }
    }
    verifyDesignOrigin(this.db, this.projectId, v.requestId, v.goal, scope);
    verifyReproductionOrigin(this.db, this.projectId, v.requestId, v.goal, scope);
    this.verifyScope(scope);
    return this.repository.transaction(() => {
      const old = this.list().find((r) => r.requestId === v.requestId);
      if (old) {
        if (old.inputHash !== inputHash) agentFail("idempotency_conflict");
        return old;
      }
      if (scope.workflow?.kind === "evidence_matrix" && scope.workflow.config.registerPreparation)
        new KernelLiteratureRegister(this.db, this.projectId).verifyPreparation(scope);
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
      assertWorkflowScope(this, run);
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
  approve(runId: string, expectedRevision: number, actorId: string, outboundRequestHash?: string): TaskGrant {
    agentId(actorId);
    return this.repository.transaction(() => {
      const run = this.read(runId);
      if (run.revision !== expectedRevision) agentFail("stale_revision");
      if (
        !["draft", "awaiting_user", "paused", "ready"].includes(run.status) ||
        run.forgotten
      )
        agentFail("illegal_transition");
      verifyReproductionOrigin(this.db, this.projectId, run.requestId, run.goal, run.scope, run.runEpoch > 0);
      verifyObservationRun(this.db, this.projectId, run);
      this.verifyScope(run.scope);
      if (run.scope.host?.execution?.boundary === "windows_lpac_brokered_v1" && !run.scope.managedPi && !outboundRequestHash)
        agentFail("host_outbound_preview_required");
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
        ...(outboundRequestHash ? { outboundRequestHash } : {}),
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
      // A new Windows task has a new exact request body and needs its own preview.
      const subset = (Boolean(parent.scope.managedPi) || parent.scope.host?.execution?.boundary !== "windows_lpac_brokered_v1") && isAgentScopeSubset(scope, parent.scope);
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
      for (const record of this.repository.records(runId)) {
        if (
          record.schemaVersion !== "2.0.0" ||
          record.goalRevision !== run.goalRevision
        )
          continue;
        if (record.kind === "task")
          this.repository.update({
            ...record,
            payload: { ...record.payload, state: "superseded" },
          });
        if (record.kind === "message")
          this.repository.update({
            ...record,
            payload: { ...record.payload, status: "superseded" },
          });
      }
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
      if (this.runtimeCleanupFailureCode(runId)) agentFail("operation_unknown");
      verifyReproductionOrigin(this.db, this.projectId, run.requestId, run.goal, run.scope, run.runEpoch > 0);
      verifyObservationRun(this.db, this.projectId, run);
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
      const resumeTeam =
        ["awaiting_user", "paused", "failed"].includes(run.status) &&
        run.scope.collaboration &&
        run.scope.collaboration.mode !== "single";
      if (!["ready", "paused", "failed"].includes(run.status) && !resumeTeam)
        agentFail("illegal_transition");
      if (resumeTeam)
        for (const task of this.teamTasks(run.id)) {
          if (
            task.payload.state !== "completed" &&
            task.payload.waiting !== "paused"
          )
            this.repository.update({
              ...task,
              payload: { ...task.payload, state: "queued", waiting: null },
            });
        }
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
      this.event(run, "run_started", coordinatorId);
      const fence = {
        runId,
        runEpoch: run.runEpoch,
        goalRevision: run.goalRevision,
        grantRevision: run.grantRevision,
        coordinatorId,
      };
      this.initializeTeam(fence);
      return fence;
    });
  }
  assertFence(f: AgentFence) {
    const run = this.read(f.runId);
    this.valid(run);
    if (run.scope.managedPi && this.now() >= Date.parse(this.repository.grant(run.id, 1).createdAt) + Math.min(run.scope.managedPi.maxDurationMs, run.scope.host?.execution?.network?.maxDurationMs ?? 300000))
      agentFail("budget_exhausted");
    if (
      run.status !== "running" ||
      run.runEpoch !== f.runEpoch ||
      run.goalRevision !== f.goalRevision ||
      run.grantRevision !== f.grantRevision ||
      run.activeCoordinatorId !== f.coordinatorId ||
      run.leaseUntil <= this.now()
    )
      agentFail("direction_stale");
    if (f.taskId) {
      const task = this.repository.record(run.id, "task", f.taskId);
      if (
        !task ||
        task.agentId !== f.agentId ||
        task.goalRevision !== run.goalRevision ||
        ["cancelled", "superseded", "completed", "failed"].includes(
          String(task.payload.state),
        ) ||
        task.payload.waiting === "paused"
      )
        agentFail("task_ineligible");
    }
    return run;
  }
  scopeFor(f: AgentFence): AgentScope {
    const run = this.assertFence(f);
    if (!f.taskId) return run.scope;
    const task =
      this.repository.record(run.id, "task", f.taskId) ??
      agentFail("relation_mismatch");
    const scope = parseAgentScope(task.payload.scope);
    if (!isAgentScopeSubset(scope, run.scope)) agentFail("permission_denied");
    return scope;
  }
  executionKey(f: Pick<AgentFence, "taskId" | "agentId">, callId: string) {
    agentId(callId);
    return f.taskId
      ? `tool:${kernelHash({ task: f.taskId, agent: f.agentId, callId })}`
      : `tool:${callId}`;
  }
  teamTasks(runId: string) {
    const run = this.read(runId);
    return this.repository
      .records(runId, "task")
      .filter(
        (t) =>
          t.schemaVersion === "2.0.0" && t.goalRevision === run.goalRevision,
      );
  }
  taskFence(f: AgentFence, taskId: string): AgentFence {
    const run = this.read(f.runId);
    const key = taskId.startsWith(`g${run.goalRevision}:`)
      ? taskId
      : `g${run.goalRevision}:${taskId}`;
    const task =
      this.repository.record(run.id, "task", key) ??
      agentFail("relation_mismatch");
    return { ...f, taskId: key, agentId: String(task.payload.ownerAgentId) };
  }
  private taskInstance(scope: AgentScope) {
    return scope.managedPi ? { adapter: "pi-windows-managed-" + (scope.host?.version ?? agentFail("invalid_record")), identity: { kind: "managed_host", host: scope.host }, contextIsolation: "per_task" } : { adapter: "pi-embedded-0.87.0", identity: { kind: "managed_provider", provider: scope.provider }, contextIsolation: "per_task" };
  }
  initializeTeam(f: AgentFence) {
    const run = this.assertFence(f);
    if (!run.scope.collaboration || run.scope.collaboration.mode === "single")
      return;
    if (this.teamTasks(run.id).length) return;
    this.repository.transaction(() =>
      this.repository.add(
        this.record(
          run,
          "task",
          {
            state: "queued",
            purpose: run.goal,
            expectedOutput: "summary",
            attemptRefs: [],
            ownerAgentId: "coordinator",
            parentTaskId: null,
            dependsOn: [],
            scope: run.scope,
            requestLimit: run.scope.budget.requests,
            priority: 0,
            checkpointRef: null,
            round: 0,
            outputIds: [],
            waiting: null,
            instance: this.taskInstance(run.scope),
            analysisOwner: false,
          },
          `g${run.goalRevision}:task`,
          "runtime",
          { ...f, taskId: `g${run.goalRevision}:task`, agentId: "coordinator" },
        ),
      ),
    );
  }
  bindHostTask(f: AgentFence, sessionId: string, product: string): AgentFence {
    agentId(sessionId);
    agentId(product);
    const run = this.assertFence(f);
    if (run.scope.collaboration && run.scope.collaboration.mode !== "single")
      agentFail("host_capability_missing");
    const taskId = `g${run.goalRevision}:host:${kernelHash(sessionId).slice(0, 24)}`,
      owner = { ...f, taskId, agentId: `host:${sessionId}` };
    this.repository.transaction(() => {
      const old = this.repository.record(run.id, "task", taskId);
      if (old) {
        const instance = old.payload.instance as {
          identity?: { product?: string };
        };
        if (instance.identity?.product !== product)
          agentFail("host_session_mismatch");
        this.repository.update({
          ...old,
          payload: { ...old.payload, state: "running", waiting: null },
        });
        return;
      }
      this.repository.add(
        this.record(
          run,
          "task",
          {
            state: "running",
            purpose: run.goal,
            expectedOutput: "opinion",
            attemptRefs: [],
            ownerAgentId: owner.agentId,
            parentTaskId: null,
            dependsOn: [],
            scope: run.scope,
            requestLimit: run.scope.budget.requests,
            priority: 0,
            checkpointRef: null,
            round: 0,
            outputIds: [],
            waiting: null,
            instance: {
              adapter: "external-handoff",
              identity: {
                kind: "external_host",
                product,
                credentialOwner: "host",
                recipient: "host_managed_unknown",
              },
              contextIsolation: "per_task",
            },
            analysisOwner: false,
          },
          taskId,
          "host",
          owner,
        ),
      );
    });
    return owner;
  }
  assignTask(f: AgentFence, input: unknown) {
    const v = kernelRecord(input, [
      "taskId",
      "purpose",
      "expectedOutput",
      "dependsOn",
      "materials",
      "tools",
      "requestLimit",
      "priority",
      "analysisOwner",
    ]);
    agentId(v.taskId);
    kernelText(v.purpose, 8192);
    agentInt(v.requestLimit, 1000);
    agentInt(v.priority, 100);
    if (
      v.expectedOutput !== "opinion" ||
      !Array.isArray(v.dependsOn) ||
      v.dependsOn.length > 8 ||
      (v.analysisOwner !== undefined && typeof v.analysisOwner !== "boolean")
    )
      agentFail("invalid_record");
    v.dependsOn.forEach(agentId);
    return this.repository.transaction(() => {
      const run = this.assertFence(f),
        tasks = this.teamTasks(run.id);
      if (f.agentId !== "coordinator" || !run.scope.collaboration)
        agentFail("derivation_limit_exceeded");
      const taskId = `g${run.goalRevision}:${String(v.taskId)}`,
        agent = `worker:${String(v.taskId)}`;
      const dependsOn = (v.dependsOn as string[]).map((d) =>
        d.startsWith(`g${run.goalRevision}:`) ? d : `g${run.goalRevision}:${d}`,
      );
      if (
        dependsOn.includes(taskId) ||
        dependsOn.includes(f.taskId ?? "") ||
        dependsOn.some((d) => !tasks.some((t) => t.id === d))
      )
        agentFail("dependency_cycle_or_missing");
      if (tasks.some((t) => t.id === taskId)) agentFail("idempotency_conflict");
      if (tasks.length >= run.scope.collaboration.participants)
        agentFail("participant_limit_exceeded");
      const scope = parseAgentScope({
        ...run.scope,
        materials: v.materials,
        tools: v.tools,
        budget: { ...run.scope.budget, requests: Number(v.requestLimit) },
      });
      if (
        !isAgentScopeSubset(scope, run.scope) ||
        scope.tools.includes("assign_task") ||
        Number(v.requestLimit) < 1 ||
        Number(v.requestLimit) > run.scope.budget.requests
      )
        agentFail("permission_denied");
      const analysisOwner = v.analysisOwner === true;
      const analysisTools = ["propose_analysis", "execute_analysis", "read_analysis"] as const;
      if (analysisOwner) {
        if (
          !run.scope.managedPi ||
          run.scope.collaboration.mode === "single" ||
          !analysisTools.every((tool) => run.scope.tools.includes(tool)) ||
          !analysisTools.every((tool) => scope.tools.includes(tool)) ||
          tasks.some((member) => member.payload.analysisOwner === true)
        )
          agentFail("permission_denied");
      } else if (scope.tools.some((tool) => tool === "propose_analysis" || tool === "execute_analysis")) {
        agentFail("permission_denied");
      }
      const task = this.repository.add(
        this.record(
          run,
          "task",
          {
            state: dependsOn.length ? "blocked_dependency" : "queued",
            purpose: v.purpose,
            expectedOutput: v.expectedOutput,
            attemptRefs: [],
            ownerAgentId: agent,
            parentTaskId: f.taskId,
            dependsOn,
            scope,
            requestLimit: v.requestLimit,
            priority: v.priority,
            checkpointRef: null,
            round: 0,
            outputIds: [],
            waiting: dependsOn.length ? "dependencies" : null,
            instance: this.taskInstance(scope),
            analysisOwner,
          },
          taskId,
          "runtime",
          { ...f, taskId, agentId: agent },
        ),
      );
      this.event(run, "task_assigned", task.id);
      return task;
    });
  }
  beginTask(f: AgentFence) {
    return this.repository.transaction(() => {
      this.assertFence(f);
      const task =
        this.repository.record(f.runId, "task", f.taskId ?? "") ??
        agentFail("relation_mismatch");
      const tasks = this.teamTasks(f.runId);
      if (
        (task.payload.dependsOn as string[]).some(
          (d) =>
            !tasks.some((t) => t.id === d && t.payload.state === "completed"),
        )
      )
        agentFail("blocked_dependency");
      return this.repository.update({
        ...task,
        payload: { ...task.payload, state: "running", waiting: null },
      });
    });
  }
  updateTask(f: AgentFence, patch: Record<string, unknown>) {
    return this.repository.transaction(() => {
      this.assertFence(f);
      const task =
        this.repository.record(f.runId, "task", f.taskId ?? "") ??
        agentFail("relation_mismatch");
      return this.repository.update({
        ...task,
        payload: { ...task.payload, ...patch },
      });
    });
  }
  independentHidden(runId: string) {
    const run = this.read(runId),
      workers = this.teamTasks(runId).filter(
        (t) => t.agentId !== "coordinator",
      );
    return (
      run.scope.collaboration?.mode === "independent" &&
      (workers.length < 2 || workers.some((t) => Number(t.payload.round) === 0))
    );
  }
  routeMessage(f: AgentFence, messageId: string, input: unknown) {
    const v = kernelRecord(input, [
      "recipientId",
      "kind",
      "body",
      "sourceRefs",
      "replyTo",
      "disputeId",
    ]);
    if (v.kind === "user_direction" || v.kind === "assignment")
      agentFail("authority_required");
    kernelText(v.body, 65536);
    agentId(messageId);
    agentId(v.recipientId);
    return this.repository.transaction(() => {
      const run = this.assertFence(f),
        sender = this.scopeFor(f),
        tasks = this.teamTasks(run.id);
      const recipient =
        tasks.find(
          (t) =>
            t.agentId === v.recipientId ||
            t.id === v.recipientId ||
            t.id === `g${run.goalRevision}:${String(v.recipientId)}`,
        ) ?? agentFail("recipient_missing");
      const destination = parseAgentScope(recipient.payload.scope);
      // Public prose can summarize any sender-visible material. Require the entire
      // sender context to fit the recipient, not merely model-declared citations.
      if (
        !isAgentScopeSubset(
          {
            ...sender,
            tools: [],
            budget: destination.budget,
            candidateRootHandle: destination.candidateRootHandle,
            collaboration: destination.collaboration,
          },
          destination,
        )
      )
        agentFail("message_scope_denied");
      if (sender.materials.some((m) => !m.outbound))
        agentFail("outbound_permission_denied");
      if (!Array.isArray(v.sourceRefs)) agentFail("invalid_record");
      for (const ref of v.sourceRefs) {
        const s = ref as {
          artifactId: string;
          revisionId: string;
          fragmentId: string;
        };
        const actual = this.source(f, s.artifactId, s.revisionId, s.fragmentId);
        if (kernelHash(actual.sourceRef) !== kernelHash(ref))
          agentFail("source_changed");
      }
      if (v.replyTo !== null) {
        agentId(v.replyTo);
        const parent = this.repository.record(run.id, "message", v.replyTo);
        if (
          parent?.goalRevision !== run.goalRevision ||
          parent.payload.recipientId !== f.agentId
        )
          agentFail("relation_mismatch");
      }
      const payload = {
        ...v,
        senderId: f.agentId,
        recipientId: recipient.agentId,
        messageId,
        status: "persisted",
        executed: false,
        inputHash: kernelHash({ ...v, senderId: f.agentId }),
      };
      const old = this.repository.record(run.id, "message", messageId);
      if (old) {
        if (old.payload.inputHash !== payload.inputHash)
          agentFail("idempotency_conflict");
        return old;
      }
      const record = this.repository.add(
        this.record(run, "message", payload, messageId, "runtime", f),
      );
      if (v.kind === "escalation")
        this.event(run, "approval_required", messageId);
      if (
        !this.independentHidden(run.id) &&
        ["completed", "blocked_dependency"].includes(
          String(recipient.payload.state),
        ) &&
        recipient.payload.waiting !== "paused"
      )
        this.repository.update({
          ...recipient,
          payload: { ...recipient.payload, state: "queued", waiting: null },
        });
      return record;
    });
  }
  inbox(f: AgentFence) {
    this.assertFence(f);
    if (this.independentHidden(f.runId)) return [];
    return this.repository
      .records(f.runId, "message")
      .filter(
        (m) =>
          m.schemaVersion === "2.0.0" &&
          m.goalRevision === f.goalRevision &&
          m.payload.recipientId === f.agentId &&
          ["persisted", "delivered"].includes(String(m.payload.status)),
      )
      .slice(0, 32);
  }
  readSharedCandidate(
    f: AgentFence,
    candidateId: string,
    offset = 0,
    limit = 6000,
  ) {
    const run = this.assertFence(f),
      c =
        this.repository.record(run.id, "candidate", candidateId) ??
        agentFail("relation_mismatch");
    if (
      c.goalRevision !== run.goalRevision ||
      (this.independentHidden(run.id) && c.agentId !== f.agentId)
    )
      agentFail("direction_stale");
    const sender =
        this.teamTasks(run.id).find((t) => t.id === c.taskId) ??
        agentFail("relation_mismatch"),
      scope = this.scopeFor(f);
    if (
      !isAgentScopeSubset(
        {
          ...parseAgentScope(sender.payload.scope),
          tools: [],
          budget: scope.budget,
        },
        scope,
      )
    )
      agentFail("message_scope_denied");
    // Analysis output blobs are not ordinary same-scope candidates. Requiring
    // a current Kernel grant here closes the alternate `read_candidate` path
    // around `read_analysis` and its task dependency / blind-round checks.
    const rawAnalysisPlanId = this.analysisCandidatePlanId(c.id);
    if (rawAnalysisPlanId !== null) {
      const grant = this.analysisReadGrant(f, rawAnalysisPlanId);
      if (!grant.artifacts.some((artifact) => artifact.candidateId === c.id))
        agentFail("permission_denied");
    }
    const analysisRefs = (c.payload.analysisRefs as AnalysisArtifactRef[] | undefined) ?? [];
    for (const rawRef of analysisRefs) this.assertAnalysisArtifactRef(f, rawRef);
    for (const ref of c.payload.sources as {
      artifactId: string;
      revisionId: string;
      fragmentId: string;
    }[])
      this.source(f, ref.artifactId, ref.revisionId, ref.fragmentId);
    return {
      ...this.candidatePage(run.id, c.id, offset, limit),
      sources: c.payload.sources,
      candidateId: c.id,
      taskId: c.taskId,
      agentId: c.agentId,
      opinion: c.payload.opinion,
      analysisRefs,
    };
  }

  private analysisCandidatePlanId(candidateId: string): string | null {
    const prefixes = ["analysis-file:", "analysis-manifest:", "analysis-reproduction:"];
    const prefix = prefixes.find((value) => candidateId.startsWith(value));
    if (!prefix) return null;
    const rest = candidateId.slice(prefix.length), delimiter = rest.indexOf(":");
    const planId = delimiter < 0 ? rest : rest.slice(0, delimiter);
    if (!planId) agentFail("relation_mismatch");
    return planId;
  }

  private analysisArtifactReference(
    f: AgentFence,
    reference: unknown,
    candidateSources?: unknown[],
  ): AnalysisArtifactRef {
    const requested = parseAnalysisArtifactReference(reference),
      grant = this.analysisReadGrant(f, requested.planId),
      artifact = grant.artifacts.find((item) => item.name === requested.artifactName) ?? agentFail("source_missing"),
      attempt = this.repository.record(f.runId, "attempt", grant.attemptId) ?? agentFail("source_missing");
    if (candidateSources && !(attempt.payload.sources as unknown[]).every((source) =>
      candidateSources.some((candidateSource) => kernelHash(candidateSource) === kernelHash(source)),
    )) agentFail("source_missing");

    // The model must have actually received this exact persisted output through
    // a settled read_analysis call in its own task transcript before citing it.
    const artifactText = this.candidateText(f.runId, artifact.candidateId),
      readChunks: { offset: number; text: string; nextOffset: number | null }[] = [];
    this.repository.records(f.runId, "attempt").forEach((read) => {
      if (
        read.kind !== "attempt" || read.taskId !== f.taskId || read.agentId !== f.agentId ||
        read.goalRevision !== f.goalRevision || read.payload.type !== "tool" || read.payload.state !== "settled"
      ) return;
      try {
        const input = kernelRecord(read.payload.input, ["name", "arguments"]);
        if (input.name !== "read_analysis") return;
        const args = kernelRecord(input.arguments, ["planId", "artifactName", "offset", "limit"]);
        if (args.planId !== requested.planId || args.artifactName !== requested.artifactName) return;
        const result = kernelRecord(read.payload.result, ["text", "sources", "progressKey"]),
          observed = kernelRecord(JSON.parse(String(result.text)), ["planId", "planDigest", "ownerTaskId", "ownerAgentId", "directionRevision", "approvalMessageId", "attemptId", "jobAttemptId", "executionIdentity", "codeDigest", "input", "status", "artifact", "analysisReference", "text", "nextOffset"]),
          observedArtifact = kernelRecord(observed.artifact, ["name", "candidateId", "digest", "bytes"]),
          observedReference = parseAnalysisArtifactReference(observed.analysisReference);
        const offset = args.offset, limit = args.limit;
        agentInt(offset);
        agentInt(limit, 6000);
        kernelText(observed.text, 6000, true);
        const end = Math.min(artifactText.length, offset + limit), chunk = observed.text;
        if (offset < artifactText.length && limit > 0 && observed.status === "completed" &&
          observed.planId === requested.planId && observed.planDigest === grant.planDigest &&
          observed.ownerTaskId === grant.ownerTaskId && observed.ownerAgentId === grant.ownerAgentId &&
          observed.directionRevision === grant.directionRevision && observed.approvalMessageId === grant.approvalMessageId &&
          observed.attemptId === grant.attemptId && observed.jobAttemptId === grant.attemptId &&
          observed.executionIdentity === grant.executionIdentity && observedArtifact.name === requested.artifactName &&
          observedArtifact.candidateId === artifact.candidateId && observedArtifact.digest === artifact.digest &&
          observedArtifact.bytes === artifact.bytes && observedReference.planId === requested.planId &&
          observedReference.artifactName === requested.artifactName &&
          kernelHash(observed.input) === kernelHash(grant.plan.input) &&
          chunk === artifactText.slice(offset, end) && observed.nextOffset === (end < artifactText.length ? end : null)
        ) readChunks.push({ offset, text: chunk, nextOffset: observed.nextOffset as number | null });
      } catch { /* malformed or unrelated attempts do not count as read evidence */ }
    });
    readChunks.sort((a, b) => a.offset - b.offset);
    let readCharacters = 0;
    for (const chunk of readChunks) {
      if (chunk.offset !== readCharacters || !chunk.text.length) continue;
      readCharacters += chunk.text.length;
      if (readCharacters >= artifactText.length) break;
    }
    if (readCharacters !== artifactText.length) agentFail("permission_denied");

    return parseAnalysisArtifactRef({
      schemaVersion: "1.0.0",
      projectId: this.projectId,
      runId: f.runId,
      goalRevision: grant.directionRevision,
      planId: grant.plan.planId,
      planDigest: grant.planDigest,
      ownerTaskId: grant.ownerTaskId,
      ownerAgentId: grant.ownerAgentId,
      approvalMessageId: grant.approvalMessageId,
      attemptId: grant.attemptId,
      executionIdentity: grant.executionIdentity,
      candidateId: artifact.candidateId,
      artifactName: artifact.name,
      digest: artifact.digest,
      bytes: artifact.bytes,
    });
  }

  private assertAnalysisArtifactRef(f: AgentFence, raw: unknown): AnalysisArtifactRef {
    const ref = parseAnalysisArtifactRef(raw),
      actual = this.analysisArtifactReference(f, { planId: ref.planId, artifactName: ref.artifactName });
    if (kernelHash(actual) !== kernelHash(ref)) agentFail("source_changed");
    return actual;
  }
  completeTask(f: AgentFence) {
    return this.repository.transaction(() => {
      const run = this.assertFence(f),
        task =
          this.repository.record(run.id, "task", f.taskId ?? "") ??
          agentFail("relation_mismatch");
      const outputs = this.repository
        .records(run.id, "candidate")
        .filter(
          (c) =>
            c.taskId === f.taskId &&
            c.goalRevision === f.goalRevision &&
            c.payload.status === "indexed",
        );
      if (
        !outputs.some((c) =>
          run.scope.workflow
            ? this.workflowRead(run.id).results.some(
                (r) => r.candidateId === c.id,
              )
            : c.payload.opinion !== null &&
              String(c.payload.name).endsWith(".md"),
        )
      )
        agentFail("output_incomplete");
      if (
        f.agentId === "coordinator" &&
        (this.teamTasks(run.id).some(
          (t) => t.id !== f.taskId && t.payload.state !== "completed",
        ) ||
          this.inbox(f).length)
      )
        agentFail("output_incomplete");
      const updated = this.repository.update({
        ...task,
        payload: {
          ...task.payload,
          state: "completed",
          waiting: null,
          round: Number(task.payload.round) + 1,
          outputIds: outputs.map((c) => c.id),
        },
      });
      this.event(run, "task_completed", task.id);
      return updated;
    });
  }
  controlTask(
    runId: string,
    taskId: string,
    operation: "pause" | "resume" | "priority",
    priority = 0,
  ) {
    agentInt(priority, 100);
    return this.repository.transaction(() => {
      const run = this.read(runId),
        task =
          this.teamTasks(runId).find((t) => t.id === taskId) ??
          agentFail("relation_mismatch");
      if (
        (task.payload.instance as { adapter: string }).adapter ===
        "external-handoff"
      )
        agentFail("host_capability_missing");
      if (["completed", "cancelled"].includes(run.status))
        agentFail("illegal_transition");
      if (
        operation === "resume" &&
        this.repository
          .records(runId, "attempt")
          .some(
            (a) =>
              a.taskId === taskId && unknown.includes(String(a.payload.state)),
          )
      )
        agentFail("operation_unknown");
      if (operation === "resume" && run.status === "awaiting_user")
        this.save(run, { status: "paused" });
      return this.repository.update({
        ...task,
        payload: {
          ...task.payload,
          ...(operation === "priority"
            ? { priority }
            : {
                state: operation === "pause" ? "awaiting_user" : "queued",
                waiting: operation === "pause" ? "paused" : null,
              }),
        },
      });
    });
  }
  wakeTask(f: AgentFence, taskId: string) {
    return this.repository.transaction(() => {
      this.assertFence(f);
      const task =
        this.teamTasks(f.runId).find((t) => t.id === taskId) ??
        agentFail("relation_mismatch");
      if (task.payload.state !== "completed") return task;
      return this.repository.update({
        ...task,
        payload: { ...task.payload, state: "queued", waiting: null },
      });
    });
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
      if(this.runtimeCleanupFailureCode(runId))return run;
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
  /** Runtime-only uncertainty. A new Run is required; restart must never imply
   * that a previously unconfirmed external process or profile was cleaned. */
  runtimeCleanupFailure(
    runId: string,
    expectedEpoch: number,
    code: "host_cleanup_unconfirmed" | "host_cleanup_failed" | "runtime_cleanup_failed",
  ) {
    agentInt(expectedEpoch);
    if (!["host_cleanup_unconfirmed", "host_cleanup_failed", "runtime_cleanup_failed"].includes(code)) agentFail("invalid_record");
    return this.repository.transaction(() => {
      const run=this.read(runId);
      if(run.runEpoch !== expectedEpoch || !active.includes(run.status)) return run;
      const next=this.save(run,{status:"uncertain",lastError:code,activeCoordinatorId:null,leaseUntil:0});
      this.event(next,"runtime_cleanup_failed",null,code);
      return next;
    });
  }
  private runtimeCleanupFailureCode(runId: string): string | null {
    const event=this.repository.records(runId,"event").findLast(item=>item.payload.type === "runtime_cleanup_failed");
    return event ? String(event.payload.code) : null;
  }
  finishStop(runId: string) {
    return this.repository.transaction(() => {
      const run = this.read(runId);
      if(this.runtimeCleanupFailureCode(runId)) return run;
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
            a.payload.requestId === this.executionKey(m, `host:${m.id}`) &&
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
    const team = this.teamTasks(run.id);
    // The parent stays paused. Only a confirmed cancellation observed after
    // the stop fence ends this round of analysis assignments. A previous
    // result, an unrelated pause or an unknown dispatch cannot prove that.
    const interrupted = new Set<string>();
    if (status === "paused" && run.status === "pause_requested" && team.length) {
      const attempts = this.repository.records(run.id, "attempt");
      for (const owner of team) {
        if (owner.payload.analysisOwner !== true) continue;
        const cancelled = attempts.some(attempt => {
          const { input, result, state, stale, type, sideEffectObservation } = attempt.payload;
          const recorded = result as { outcome?: { status?: string }; manifest?: { status?: string } } | null;
          return attempt.taskId === owner.id && attempt.goalRevision === run.goalRevision &&
            attempt.runEpoch + 1 === run.runEpoch && type === "tool" && stale === true &&
            state === "settled" && sideEffectObservation === "observed" &&
            (input as { name?: string } | null)?.name === "analysis_job" &&
            recorded?.outcome?.status === "cancelled" && recorded.manifest?.status === "cancelled";
        });
        if (cancelled) interrupted.add(owner.id);
      }
      if (interrupted.size) {
        // A supervisor and any tasks relying on this result cannot finish
        // this round. Independent work retains its existing pause semantics.
        for (const item of team) {
          if (item.agentId === "coordinator" ||
              (item.payload.dependsOn as string[]).some(id => interrupted.has(id)))
            interrupted.add(item.id);
        }
      }
    }
    for (const item of team) {
      if (
        (item.payload.waiting === "paused" && status !== "cancelled") ||
        ["completed", "cancelled", "superseded"].includes(
          String(item.payload.state),
        )
      )
        continue;
      const taskUnknown = this.repository
        .records(run.id, "attempt")
        .some(
          (a) =>
            a.taskId === item.id && unknown.includes(String(a.payload.state)),
        );
      this.repository.update({
        ...item,
        payload: {
          ...item.payload,
          state:
            status === "cancelled" || interrupted.has(item.id)
              ? "cancelled"
              : taskUnknown
                ? "awaiting_user"
                : "queued",
          waiting: taskUnknown ? "user" : null,
        },
      });
    }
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
  attemptFor(f: AgentFence, attemptId: string) {
    const attempt =
      this.repository.record(f.runId, "attempt", attemptId) ??
      agentFail("relation_mismatch");
    if (attempt.taskId !== f.taskId || attempt.agentId !== f.agentId)
      agentFail("relation_mismatch");
    return attempt;
  }
  candidateHostId(runId: string, candidateId: string) {
    if (this.read(runId).scope.workflow?.kind === "analysis")
      return "sestina-local-analysis";
    const candidate =
      this.repository.record(runId, "candidate", candidateId) ??
      agentFail("relation_mismatch");
    if (candidate.taskId) {
      const task =
        this.repository.record(runId, "task", candidate.taskId) ??
        agentFail("relation_mismatch");
      const instance = task.payload.instance as {
        identity: { kind: string; product?: string };
      };
      if (instance.identity.kind === "external_host") {
        agentId(instance.identity.product);
        return `sestina-external-${instance.identity.product}`;
      }
    }
    const host = this.read(runId).scope.host;
    return host ? `sestina-external-${host.product}` : "sestina-managed-pi";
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
          .findLast(
            (a) =>
              a.payload.requestId === requestId &&
              a.taskId === f.taskId &&
              a.agentId === f.agentId,
          );
      if (prior) {
        if (prior.payload.inputHash !== inputHash)
          agentFail("idempotency_conflict");
        if (unknown.includes(String(prior.payload.state)))
          agentFail("operation_unknown");
        if (prior.payload.state !== "failed_before_send") return prior;
      }
      const b = this.budget(run.id),
        p = run.scope.budget;
      if (run.scope.managedPi && type !== "tool") {
        const value = input as { body?: unknown };
        if (type !== "provider" || typeof value.body !== "string") agentFail("request_binding_changed");
        // UTF-8 bytes plus protocol overhead is a conservative text-token
        // reservation, not a claim about a remote tokenizer or billed cost.
        const maximum = Buffer.byteLength(value.body) + p.outputTokens + 4096;
        const spent = this.repository.records(run.id, "attempt").reduce((sum, a) => {
          if (a.payload.type === "tool" || a.payload.state === "failed_before_send") return sum;
          const priorInput = a.payload.input as { body?: unknown };
          if (typeof priorInput.body !== "string") agentFail("request_binding_changed");
          const reservation = this.repository.record(run.id, "reservation", a.id) ?? agentFail("corrupt_state");
          return sum + Buffer.byteLength(priorInput.body) + Number(reservation.payload.outputTokens) + 4096;
        }, 0);
        if (Math.max(spent, b.knownTokens) + maximum > run.scope.managedPi.maxTokens) agentFail("budget_exhausted");
      }
      if (f.taskId && type !== "tool") {
        const task =
          this.repository.record(run.id, "task", f.taskId) ??
          agentFail("relation_mismatch");
        const spent = this.repository
          .records(run.id, "attempt")
          .filter(
            (a) =>
              a.taskId === f.taskId &&
              a.payload.type !== "tool" &&
              a.payload.state !== "failed_before_send",
          ).length;
        if (spent >= Number(task.payload.requestLimit))
          agentFail("budget_exhausted");
      }
      if (
        (type !== "tool" && b.requests >= p.requests) ||
        (type === "tool" && b.tools >= p.tools) ||
        b.candidateBytes + candidateBytes > p.candidateBytes ||
        (type !== "tool" && b.inFlight >= p.concurrency)
      )
        agentFail("budget_exhausted");
      const attempt = this.repository.add(
        this.record(
          run,
          "attempt",
          {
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
          },
          id("attempt"),
          "runtime",
          f,
        ),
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
          "runtime",
          f,
        ),
      );
      const task =
        this.repository.record(run.id, "task", f.taskId ?? "task") ??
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
        a = this.attemptFor(f, attemptId);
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
  accountManagedNetwork(f: AgentFence, attemptId: string, totalBytes: number) {
    agentInt(totalBytes, 33554432);
    return this.repository.transaction(() => {
      const run = this.assertFence(f), attempt = this.attemptFor(f, attemptId);
      if (!run.scope.managedPi || attempt.payload.type !== "provider" ||
        !["prepared", "dispatch_intent_saved", "sent"].includes(String(attempt.payload.state))) agentFail("illegal_transition");
      const previous = Number(attempt.payload.networkBytes ?? 0);
      if (totalBytes < previous) agentFail("idempotency_conflict");
      const otherBytes = this.repository.records(run.id, "attempt").reduce((sum, record) =>
        sum + (record.id === attempt.id || record.payload.state === "failed_before_send" ? 0 : Number(record.payload.networkBytes ?? 0)), 0);
      if (otherBytes + totalBytes > (run.scope.host?.execution?.network?.maxBytes ?? 0)) agentFail("budget_exhausted");
      return this.repository.update({ ...attempt, payload: { ...attempt.payload, networkBytes: totalBytes } });
    });
  }
  sent(f: AgentFence, attemptId: string) {
    return this.repository.transaction(() => {
      const a = this.attemptFor(f, attemptId);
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
        a = this.attemptFor(f, attemptId);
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
    const directCandidates = this.repository.records(runId, "candidate").filter(c => !attempts.some(a => `candidate:${String(a.payload.requestId)}` === c.id));
    const analysisJobs = attempts.filter(a => (a.payload.input as { name?: string } | null)?.name === "analysis_job");
    return {
      ...(this.read(runId).scope.tools.includes("execute_analysis") ? { analysis: {
        jobs: analysisJobs.length, jobLimit: PI_ANALYSIS_LIMITS.jobs,
        artifacts: directCandidates.length, artifactLimit: PI_ANALYSIS_LIMITS.artifacts,
        elapsedMsKnown: analysisJobs.reduce((sum, job) => sum + ((job.payload.result as { elapsedMs?: number } | null)?.elapsedMs ?? 0), 0),
        unknownJobs: analysisJobs.filter(job => unknown.includes(String(job.payload.state))).length,
        reservedExecutionMs: analysisJobs.length * 5000, executionMsLimit: PI_ANALYSIS_LIMITS.executionMs,
      } } : {}),
      ...(this.read(runId).scope.managedPi ? { networkBytes: attempts.reduce((sum, a) => sum + (a.payload.state === "failed_before_send" ? 0 : Number(a.payload.networkBytes ?? 0)), 0) } : {}),
      requests: count("requests"),
      tools: count("tools"),
      candidateBytes: count("candidateBytes") + directCandidates.reduce((sum, c) => sum + Number(c.payload.bytes), 0),
      reservedOutputTokens: count("outputTokens"),
      inFlight: rs.filter(
        (r) => r.payload.state === "reserved" && Number(r.payload.requests) > 0,
      ).length,
      unknownRequests: rs.filter(
        (r) => r.payload.state === "unknown" && Number(r.payload.requests) > 0,
      ).length,
      knownTokens,
      usageUnknown:
        usageUnknown ||
        this.repository
          .records(runId, "host")
          .some((h) => h.payload.executionIdentity !== undefined) ||
        attempts.some(
          (a) =>
            a.payload.type !== "tool" &&
            a.payload.state !== "failed_before_send" &&
            (unknown.includes(String(a.payload.state)) ||
              a.payload.sideEffectObservation === "unknown" ||
              !usage.some((u) => u.payload.attemptId === a.id)),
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
          "runtime",
          {
            ...{
              runId,
              runEpoch: attempt.runEpoch,
              goalRevision: attempt.goalRevision,
              grantRevision: attempt.grantRevision,
              coordinatorId: "observation",
            },
            taskId: attempt.taskId,
            agentId: attempt.agentId,
          },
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
      const run = this.assertFence({
          ...f,
          taskId: undefined,
          agentId: undefined,
        }),
        record = this.repository.add(
          this.record(
            run,
            "checkpoint",
            { messages, sources, lastAttemptId },
            id("checkpoint"),
            "runtime",
            f,
          ),
        );
      if (f.taskId) {
        const task =
          this.repository.record(run.id, "task", f.taskId) ??
          agentFail("relation_mismatch");
        if (task.agentId !== f.agentId || task.goalRevision !== f.goalRevision)
          agentFail("relation_mismatch");
        this.repository.update({
          ...task,
          payload: { ...task.payload, checkpointRef: record.id },
        });
      } else this.save(run, { checkpointRef: record.id });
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
        (!run.scope.collaboration ||
          run.scope.collaboration.mode === "single" ||
          (this.teamTasks(run.id).length >=
            (run.scope.collaboration.mode === "independent" ? 3 : 2) &&
            this.teamTasks(run.id).every(
              (t) => t.payload.state === "completed",
            ))) &&
        !records.some(
          (r) => r.kind === "reservation" && r.payload.state === "reserved",
        ) &&
        (run.scope.workflow
          ? this.workflowRead(run.id).counts.unprocessed === 0
          : candidates.some((c) => String(c.payload.name).endsWith(".md")) &&
            candidates.some((c) => c.payload.opinion !== null));
      const waitingForAnalysisApproval = !uncertain && !errorCode && !complete && this.hasPendingTeamAnalysisApproval(run);
      const status = uncertain
        ? "uncertain"
        : errorCode
          ? "paused"
          : complete
            ? "completed"
            : "awaiting_user";
      // All owned processes have been disposed before the parent settles.
      // A live member state must not survive a parent stop or failed execution.
      if (status !== "completed") for (const member of this.teamTasks(run.id)) {
        if (member.payload.state === "running") this.repository.update({ ...member, payload: { ...member.payload, state: "awaiting_user", waiting: "user" } });
      }
      const lastError = uncertain
        ? errorCode === "host_authentication_rejected" ||
          errorCode === "host_response_rejected"
          ? errorCode
          : "operation_unknown"
        : (errorCode ?? (complete || waitingForAnalysisApproval ? null : "output_incomplete"));
      const next = this.save(run, {
        status,
        lastError,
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
  private hasPendingTeamAnalysisApproval(run: AgentRun) {
    if (!run.scope.collaboration || run.scope.collaboration.mode === "single") return false;
    const owners = this.teamTasks(run.id).filter(task => task.payload.analysisOwner === true);
    if (owners.length !== 1) return false;
    const owner = owners[0];
    if (
      owner?.schemaVersion !== "2.0.0" || owner.goalRevision !== run.goalRevision ||
      typeof owner.agentId !== "string" || owner.payload.ownerAgentId !== owner.agentId ||
      owner.payload.state !== "awaiting_user" || owner.payload.waiting !== "user"
    ) return false;
    return this.analysisPlans(run.id).some(plan => plan.current && !plan.approved &&
      plan.ownerTaskId === owner.id && plan.ownerAgentId === owner.agentId &&
      plan.directionRevision === run.goalRevision);
  }
  source(
    f: AgentFence,
    artifactId: string,
    revisionId: string,
    fragmentId: string,
    offset = 0,
    limit = 6000,
  ) {
    this.assertFence(f);
    return this.sourceInScope(this.scopeFor(f), artifactId, revisionId, fragmentId, offset, limit);
  }
  /** Reads only the selected result's Kernel-verified statistics projection. */
  readResultSource(f: AgentFence, sourceId: string, offset = 0, limit = 6000) {
    this.assertFence(f);
    return readVerifiedResultSource(this, f, sourceId, offset, limit);
  }
  assertOutboundProvenance(f: AgentFence, refs: readonly unknown[]) {
    const scope = this.scopeFor(f);
    const authorReply = this.verifyOpinionAuthorScope(scope);
    // Workflow claims or screening rules enter the first request before a read
    // tool can attach source provenance, so the confirmed material range itself
    // must already grant outbound use. An empty scope cannot authorize sending
    // screening rules or claims. Read source refs are still checked below.
    if (
      ["claim_check", "screening", "evidence_matrix", "literature_draft", "opinion_decompose", "opinion_reply"].includes(scope.workflow?.kind ?? "") &&
      ((!scope.materials.length && !authorReply) || scope.materials.some((material) => !material.outbound))
    )
      agentFail("outbound_permission_denied");
    for (const ref of refs) {
      if (
        scope.workflow?.kind === "results_draft" &&
        ref && typeof ref === "object" &&
        ["analysis-job", "pi-analysis-job"].includes(String((ref as { sourceKind?: unknown }).sourceKind))
      ) {
        const sourceId = resultsSourceId(ref),
          selected = this.readResultSource(f, sourceId, 0, 1);
        if (kernelHash(selected.identity) !== kernelHash(ref))
          agentFail("source_changed");
        continue;
      }
      if (
        scope.workflow?.kind === "opinion_reply" &&
        ref && typeof ref === "object" &&
        ["analysis-job", "pi-analysis-job"].includes(String((ref as { sourceKind?: unknown }).sourceKind))
      ) {
        const config = scope.workflow.config as { selectedResults: unknown[] };
        const selected = verifySelectedResultSources(this, config.selectedResults).find((source) => kernelHash(source.ref) === kernelHash(ref));
        if (!selected || kernelHash(this.readResultSource(f, selected.sourceId, 0, 1).identity) !== kernelHash(ref)) agentFail("outbound_permission_denied");
        continue;
      }
      if (
        scope.workflow?.kind === "manuscript_draft" &&
        ref && typeof ref === "object" &&
        ["analysis-job", "pi-analysis-job"].includes(String((ref as { sourceKind?: unknown }).sourceKind))
      ) {
        const config = parseManuscriptDraftConfig(scope.workflow.config),
          selected = config.selectedResults.find((source) => kernelHash(source.ref) === kernelHash(ref));
        if (!selected || kernelHash(this.readResultSource(f, selected.sourceId, 0, 1).identity) !== kernelHash(ref)) agentFail("outbound_permission_denied");
        continue;
      }
      const r = ref as {
        artifactId: string;
        revisionId: string;
        fragmentId: string;
      };
      if (
        !scope.materials.some(
          (material) =>
            material.artifactId === r.artifactId &&
            material.revisionId === r.revisionId &&
            material.outbound &&
            material.fragmentIds.includes(r.fragmentId),
        )
      )
        agentFail("outbound_permission_denied");
      this.sourceInScope(scope, r.artifactId, r.revisionId, r.fragmentId, 0, 6000);
    }
  }
  /** Local preview only; this method grants no dispatch or tool-write authority. */
  previewOutboundSources(runId: string) {
    const scope = this.read(runId).scope;
    this.verifyScope(scope);
    const pages = [];
    for (const material of scope.materials) {
      if (!material.outbound) agentFail("outbound_permission_denied");
      for (const fragmentId of material.fragmentIds) {
        let offset: number | null = 0;
        while (offset !== null) {
          const page = this.sourceInScope(scope, material.artifactId, material.revisionId, fragmentId, offset, 6000);
          pages.push({ ...page, sourceKey: `${material.artifactId}:${material.revisionId}:${fragmentId}` });
          if (Buffer.byteLength(JSON.stringify(pages)) > 196608) agentFail("context_limit_requires_selection");
          offset = page.nextOffset;
        }
      }
    }
    return pages;
  }
  private sourceInScope(scope: AgentScope, artifactId: string, revisionId: string, fragmentId: string, offset: number, limit: number) {
    agentInt(offset);
    agentInt(limit, 6000);
    if (limit < 1) agentFail("invalid_record");
    const material =
      scope.materials.find(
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
    const ranges = material.selectedRanges?.filter((range) => range.fragmentId === fragmentId);
    const range = ranges?.find((item) => item.end > offset);
    // Range-limited grants skip all unselected characters, even when the caller
    // starts at zero, requests a large page, or probes a gap between excerpts.
    const start = range ? Math.max(offset, range.start) : offset;
    const end = range ? Math.min(range.end, start + limit) : ranges ? start : Math.min(source.text.length, start + limit);
    const nextRange = range?.end === end ? ranges?.find((item) => item.start > end) : undefined;
    return {
      text: source.text.slice(start, end),
      sourceRef: source.sourceRef,
      offset: start,
      nextOffset: range ? (end < range.end ? end : nextRange?.start ?? null) : ranges ? null : end < source.text.length ? end : null,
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
    const v = { ...parseAgentCandidateInput(input) };
    agentId(requestId);
    const run = this.assertFence(f);
    if (!new RegExp(run.scope.toolLimits.candidateNamePattern).test(v.name))
      agentFail("permission_denied");
    if (v.rootHandle !== run.scope.candidateRootHandle)
      agentFail("permission_denied");
    if (run.scope.workflow?.kind === "results_draft" && sources.length !== 0)
      agentFail("permission_denied");
    if (!sources.length && !["screening", "results_draft", "opinion_reply", "design_draft", "manuscript_draft"].includes(run.scope.workflow?.kind ?? ""))
      agentFail("source_missing");
    if (run.scope.workflow?.kind === "results_draft" && !v.name.endsWith(".json"))
      agentFail("permission_denied");
    if (run.scope.workflow?.kind === "opinion_decompose" && v.name !== "opinion-decomposition.json") agentFail("permission_denied");
    if (run.scope.workflow?.kind === "opinion_reply" && v.name !== "opinion-reply.json") agentFail("permission_denied");
    if (run.scope.workflow?.kind === "design_draft" && v.name !== "research-design.json") agentFail("permission_denied");
    if (run.scope.workflow?.kind === "manuscript_draft" && v.name !== "manuscript-draft.json") agentFail("permission_denied");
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
    const analysisRefs = v.analysisRefs?.length ? v.analysisRefs.map((reference) => {
      if (v.opinion === null || !v.name.endsWith(".md")) agentFail("permission_denied");
      return this.analysisArtifactReference(f, reference, sources);
    }) : undefined;
    if (run.scope.workflow?.kind === "design_draft") {
      const payload = parseDesignDraftPayload(JSON.parse(v.text));
      if (payload.workflowRevision !== run.scope.workflow.revision) agentFail("direction_stale");
      v.text = JSON.stringify(payload);
    } else if (run.scope.workflow && v.name.endsWith(".json")) {
      const raw = JSON.parse(v.text) as Record<string, unknown>|null;
      if (["opinion_decompose", "opinion_reply"].includes(run.scope.workflow.kind)) {
        this.verifyOpinionAuthorScope(run.scope);
        v.text = normalizeWorkflowResult(this, f, v.text, sources, requestId);
      }
      else if (raw?.kind === run.scope.workflow.kind)
        v.text = normalizeWorkflowResult(this, f, v.text, sources);
      else if (raw?.format === "sestina-workflow-result")
        agentFail("authority_required");
    }
    if (run.scope.tools.includes("execute_analysis") && v.name.endsWith(".md")) {
      const jobs = this.repository.records(run.id, "attempt").filter(a =>
        a.goalRevision === run.goalRevision && (a.payload.input as { name?: string } | null)?.name === "analysis_job" && a.payload.state === "settled");
      const identities = jobs.map(a => {
        const result = a.payload.result as { manifest: { executionIdentity: string; identity: { codeDigest: string; inputs: unknown; environment: { planId: string } }; artifacts: unknown }; outcome: { status: string } };
        for (const ref of a.payload.sources as unknown[]) if (!sources.some(source => kernelHash(source) === kernelHash(ref))) agentFail("source_missing");
        return { jobAttemptId: a.id, executionIdentity: result.manifest.executionIdentity, planId: result.manifest.identity.environment.planId, codeDigest: result.manifest.identity.codeDigest, inputs: result.manifest.identity.inputs, artifacts: result.manifest.artifacts, status: result.outcome.status };
      });
      if (identities.length) v.text += `\n\nAnalysis execution provenance (product record; interpretation remains a candidate):\n${JSON.stringify(identities, null, 2)}`;
    }
    const digest = kernelBytesHash(v.text),
      bytes = Buffer.byteLength(v.text),
      inputHash = kernelHash({ input: { ...v, ...(analysisRefs ? { analysisRefs } : {}) }, sources });
    const old = this.repository.record(run.id, "candidate", requestId);
    if (old && old.payload.inputHash !== inputHash)
      agentFail("idempotency_conflict");
    if (old?.payload.status === "indexed") return old;
    // Reserve the real wrapped artifact size, not the model's shorter payload.
    this.repository.transaction(() => {
      this.assertFence(f);
      const attempts = this.repository.records(run.id, "attempt"),
        attempt = attempts.find(
          (a) => `candidate:${String(a.payload.requestId)}` === requestId,
        ),
        reservation = attempt
          ? this.repository
              .records(run.id, "reservation")
              .find((r) => r.payload.attemptId === attempt.id)
          : undefined;
      const budget = this.budget(run.id),
        previous = Number(reservation?.payload.candidateBytes ?? old?.payload.bytes ?? 0);
      const published = this.repository
        .records(run.id, "candidate")
        .filter((c) => c.id !== requestId && c.payload.status !== "forgotten")
        .reduce((sum, c) => sum + Number(c.payload.bytes), 0);
      if (
        bytes > 2097152 ||
        (!old && budget.analysis && budget.analysis.artifacts >= PI_ANALYSIS_LIMITS.artifacts && !attempt) ||
        published + bytes > run.scope.budget.candidateBytes ||
        budget.candidateBytes - previous + bytes >
          run.scope.budget.candidateBytes
      )
        agentFail("budget_exhausted");
      if (reservation)
        this.repository.update({
          ...reservation,
          payload: { ...reservation.payload, candidateBytes: bytes },
        });
    });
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
              ...(analysisRefs?.length ? { analysisRefs } : {}),
              inputHash,
            },
            requestId,
            "runtime",
            f,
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
        payload: {
          ...record.payload,
          ...(analysisRefs?.length ? { analysisRefs } : {}),
          status: "indexed",
        },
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
  opinionAuthorCandidateCoverage(run: AgentRun, candidate: AgentRecord) {
    const workflow = run.scope.workflow;
    if (workflow?.kind !== "opinion_reply" || !opinionTaskAuthorContext(workflow.config) || !Array.isArray(workflow.config.materialRefs) ||
      candidate.projectId !== this.projectId || candidate.runId !== run.id || candidate.actorKind !== "runtime" ||
      candidate.goalRevision !== run.goalRevision || candidate.grantRevision !== run.grantRevision || candidate.payload.name !== "opinion-reply.json")
      agentFail("result_unproven");
    const attempts = this.repository.records(run.id, "attempt"), cutoff = opinionCandidateSaveAttemptIndex(attempts, candidate.id);
    const save = attempts[cutoff] ?? agentFail("result_unproven");
    const result = save.payload.result as { text?: string } | null;
    const saved = typeof result?.text === "string" ? JSON.parse(result.text) as { candidateId?: string; digest?: string } : null;
    if (save.runEpoch !== candidate.runEpoch || save.goalRevision !== candidate.goalRevision || save.grantRevision !== candidate.grantRevision ||
      save.taskId !== candidate.taskId || save.agentId !== candidate.agentId || !["settled", "response_received"].includes(String(save.payload.state)) ||
      saved?.candidateId !== candidate.id || saved.digest !== candidate.payload.digest) agentFail("result_unproven");
    return opinionSourceReadCoverage(this.projectId, candidate, workflow.config.materialRefs.map(parseMaterialSourceRef), attempts.slice(0, cutoff),
      (ref, offset, limit) => this.sourceInScope(run.scope, ref.artifactId, ref.revisionId, ref.fragmentId, offset, limit));
  }
  candidatePage(runId: string, candidateId: string, offset = 0, limit = 6000) {
    agentInt(offset);
    agentInt(limit, 12000);
    if (limit < 1) agentFail("invalid_record");
    const text = this.candidateText(runId, candidateId);
    if (offset > text.length) agentFail("invalid_record");
    return {
      text: text.slice(offset, offset + limit),
      totalCharacters: text.length,
      offset,
      nextOffset: offset + limit < text.length ? offset + limit : null,
    };
  }
  workflowMaterial(runId: string, artifactId: string, fragmentId?: string) {
    const run = this.read(runId);
    if (run.forgotten) agentFail("source_missing");
    const material =
      run.scope.materials.find((m) => m.artifactId === artifactId) ??
      agentFail("permission_denied");
    if (fragmentId !== undefined && !material.fragmentIds.includes(fragmentId))
      agentFail("permission_denied");
    return new KernelMaterials(this.db, this.projectId).read({
      artifactId,
      revisionId: material.revisionId,
      ...(fragmentId ? { fragmentId } : {}),
    });
  }
  saveAnalysisPlan(f: AgentFence, plan: PiAnalysisPlan, sources: unknown[]) {
    return this.repository.transaction(() => {
      const run = this.assertFence(f);
      parsePiAnalysisPlan(plan);
      this.checkAnalysisBinding(run, plan, f);
      if (!this.scopeFor(f).tools.includes("propose_analysis"))
        agentFail("permission_denied");
      const prior = this.repository.record(run.id, "message", plan.planId);
      if (prior) {
        if (prior.payload.body !== kernelCanonicalJson(plan)) agentFail("idempotency_conflict");
        return plan;
      }
      const body = kernelCanonicalJson(plan);
      kernelText(body, 65536);
      this.repository.add(this.record(run, "message", {
        messageId: plan.planId, senderId: f.agentId ?? "coordinator", recipientId: "user",
        kind: "analysis_plan", body, sourceRefs: sources, status: "persisted", executed: false,
        inputHash: kernelHash(plan),
      }, plan.planId));
      this.event(run, "analysis_proposed", plan.planId);
      return plan;
    });
  }
  private checkAnalysisBinding(run: AgentRun, plan: PiAnalysisPlan, f?: AgentFence) {
    const b = plan.binding;
    if (run.forgotten || b.projectId !== this.projectId || b.runId !== run.id ||
      b.goalRevision !== run.goalRevision || b.grantRevision !== run.grantRevision ||
      b.revocationEpoch !== run.revocationEpoch || b.scopeHash !== kernelHash(run.scope) ||
      run.scope.workflow ||
      (run.scope.host && !run.scope.managedPi)) agentFail("direction_stale");
    const teamAnalysis = Boolean(run.scope.collaboration && run.scope.collaboration.mode !== "single");
    if (teamAnalysis) {
      if (run.scope.collaboration?.mode === "independent" && this.independentHidden(run.id))
        agentFail("permission_denied");
      const owner = this.repository.record(run.id, "task", b.taskId);
      const owners = this.teamTasks(run.id).filter((task) => task.payload.analysisOwner === true);
      if (
        !run.scope.managedPi ||
        owners.length !== 1 ||
        owners[0]?.id !== b.taskId ||
        owner?.schemaVersion !== "2.0.0" ||
        owner.goalRevision !== run.goalRevision ||
        owner.agentId !== b.agentId ||
        owner.payload.ownerAgentId !== b.agentId ||
        owner.payload.analysisOwner !== true ||
        owner.payload.expectedOutput !== "opinion" ||
        !["propose_analysis", "execute_analysis", "read_analysis"].every((tool) =>
          (parseAgentScope(owner.payload.scope).tools as readonly string[]).includes(tool),
        )
      )
        agentFail("direction_stale");
      if (f && (b.taskId !== f.taskId || b.agentId !== f.agentId))
        agentFail("permission_denied");
    } else if (
      b.taskId !== (f?.taskId ?? "task") ||
      b.agentId !== (f?.agentId ?? "coordinator")
    ) agentFail("direction_stale");
    this.valid(run);
    const material = run.scope.materials.find(m => m.artifactId === plan.request.artifactId && m.revisionId === plan.request.revisionId);
    if (material?.contentHash !== plan.input.digest || material.permissionVersion !== plan.input.permissionVersion || material.outbound !== plan.input.outbound) agentFail("source_changed");
    this.verifyScope(run.scope);
  }
  readAnalysisPlan(runId: string, planId: string, f?: AgentFence) {
    agentId(planId);
    const run = this.read(runId), record = this.repository.record(runId, "message", planId);
    if (record?.payload.kind !== "analysis_plan") agentFail("permission_denied");
    const plan = parsePiAnalysisPlan(JSON.parse(String(record.payload.body)));
    if (kernelHash(plan) !== record.payload.inputHash) agentFail("source_changed");
    this.checkAnalysisBinding(run, plan, f);
    return plan;
  }
  analysisPlans(runId: string) {
    const run = this.read(runId);
    if (run.forgotten) return [];
    return this.repository.records(runId, "message").filter(m => m.payload.kind === "analysis_plan").map(m => {
      const plan = parsePiAnalysisPlan(JSON.parse(String(m.payload.body))), planDigest = kernelHash(plan);
      let current = true;
      try { this.checkAnalysisBinding(run, plan); } catch { current = false; }
      const approved = this.analysisApproved(runId, plan), approvalRecord = this.repository.record(runId, "message", `approval_${plan.planId}`),
        approval = approved && approvalRecord?.actorKind === "user" ? {
          messageId: approvalRecord.id,
          actorId: String(approvalRecord.payload.senderId),
          planDigest,
        } : null,
        attempts = this.repository.records(runId, "attempt").filter(a => a.payload.requestId === `analysis:${plan.planId}`),
        job = attempts.length === 1 ? attempts[0] : undefined,
        result = job?.payload.result as { outcome?: { status?: unknown }; manifest?: { executionIdentity?: unknown } } | null,
        rawInput = job?.payload.input as { arguments?: { manifest?: { executionIdentity?: unknown } } } | null,
        rawIdentity = result?.manifest?.executionIdentity ?? rawInput?.arguments?.manifest?.executionIdentity,
        executionIdentity = typeof rawIdentity === "string" && /^[a-f0-9]{64}$/.test(rawIdentity) ? rawIdentity : null;
      let artifacts: TeamAnalysisReadArtifact[] = [], verifiedExecutionIdentity: string | null = null,
        artifactsIntegrity: TeamAnalysisPlanProjection["execution"]["artifactsIntegrity"] = "unavailable";
      if (job?.payload.state === "settled") {
        try {
          const verified = this.verifiedAnalysisExecution(run, plan);
          artifacts = this.analysisArtifacts(run, plan, verified.job, verified.manifest);
          verifiedExecutionIdentity = verified.manifest.executionIdentity;
          artifactsIntegrity = artifacts.length ? "verified" : "incomplete";
        } catch { artifactsIntegrity = "incomplete"; }
      }
      const team = run.scope.collaboration && run.scope.collaboration.mode !== "single" ? {
        ownerTaskId: plan.binding.taskId,
        ownerAgentId: plan.binding.agentId,
        directionRevision: plan.binding.goalRevision,
        approvalMessageId: approval?.messageId ?? null,
        execution: {
          status: !job ? "not_started" as const
            : unknown.includes(String(job.payload.state)) ? "unknown" as const
              : job.payload.state === "settled"
                ? typeof result?.outcome?.status === "string" && result.outcome.status === "completed" ? "completed" as const : "failed" as const
                : ["prepared", "dispatched", "response_received"].includes(String(job.payload.state)) ? "running" as const : "unknown" as const,
          jobAttemptId: job?.id ?? null,
          executionIdentity: verifiedExecutionIdentity,
        },
        artifacts: artifacts.map((artifact) => {
          const expected = parseAnalysisArtifactRef({
            schemaVersion: "1.0.0",
            projectId: this.projectId,
            runId,
            goalRevision: plan.binding.goalRevision,
            planId: plan.planId,
            planDigest,
            ownerTaskId: plan.binding.taskId,
            ownerAgentId: plan.binding.agentId,
            approvalMessageId: `approval_${plan.planId}`,
            attemptId: job?.id ?? "missing-attempt",
            executionIdentity: verifiedExecutionIdentity ?? "0".repeat(64),
            candidateId: artifact.candidateId,
            artifactName: artifact.name,
            digest: artifact.digest,
            bytes: artifact.bytes,
          });
          const referencedByCandidateIds = verifiedExecutionIdentity === null ? [] : this.repository.records(runId, "candidate")
            .filter((candidate) => Array.isArray(candidate.payload.analysisRefs) && (candidate.payload.analysisRefs as unknown[]).some((raw) => {
              try { return kernelHash(parseAnalysisArtifactRef(raw)) === kernelHash(expected); }
              catch { return false; }
            }))
            .map((candidate) => candidate.id);
          return { ...artifact, referencedByCandidateIds };
        }),
      } : undefined;
      return {
        plan, planDigest, current, approved,
        ownerTaskId: plan.binding.taskId,
        ownerAgentId: plan.binding.agentId,
        directionRevision: plan.binding.goalRevision,
        approval,
        execution: {
          attemptId: job?.id ?? null,
          state: job ? typeof job.payload.state === "string" ? job.payload.state : "unknown" : "not_started",
          outcome: typeof result?.outcome?.status === "string" ? result.outcome.status : null,
          executionIdentity,
          artifacts,
          artifactsIntegrity,
        },
        ...(team ? { team } : {}),
      } satisfies TeamAnalysisPlanProjection;
    });
  }
  private analysisApproved(runId: string, plan: PiAnalysisPlan) {
    const approval = this.repository.record(runId, "message", `approval_${plan.planId}`);
    return approval?.actorKind === "user" && approval.payload.body === kernelCanonicalJson({ planId: plan.planId, planDigest: kernelHash(plan) });
  }
  /** Returns the immutable plan only after the current task has a narrow read grant. */
  analysisForRead(f: AgentFence, planId: string): PiAnalysisPlan {
    const run = this.assertFence(f), scope = this.scopeFor(f);
    if (!scope.tools.includes("read_analysis")) agentFail("permission_denied");
    const plan = this.readAnalysisPlan(run.id, planId);
    this.assertAnalysisReader(f, plan);
    if (!this.analysisApproved(run.id, plan)) agentFail("authority_required");
    this.verifiedAnalysisExecution(run, plan);
    return plan;
  }
  /** A privacy-safe list of real, published candidates for this completed job. */
  analysisReadGrant(f: AgentFence, planId: string): TeamAnalysisReadGrant {
    const plan = this.analysisForRead(f, planId), run = this.read(f.runId),
      { job, manifest } = this.verifiedAnalysisExecution(run, plan),
      artifacts = this.analysisArtifacts(run, plan, job, manifest);
    return {
      plan,
      planDigest: kernelHash(plan),
      ownerTaskId: plan.binding.taskId,
      ownerAgentId: plan.binding.agentId,
      directionRevision: plan.binding.goalRevision,
      approvalMessageId: `approval_${plan.planId}`,
      attemptId: job.id,
      executionIdentity: manifest.executionIdentity,
      artifacts,
    };
  }
  private assertAnalysisReader(f: AgentFence, plan: PiAnalysisPlan) {
    const run = this.read(f.runId), b = plan.binding;
    if (run.scope.collaboration?.mode === undefined || run.scope.collaboration.mode === "single") {
      if (b.taskId !== (f.taskId ?? "task") || b.agentId !== (f.agentId ?? "coordinator"))
        agentFail("permission_denied");
      return;
    }
    const owner = this.repository.record(run.id, "task", b.taskId) ?? agentFail("relation_mismatch"),
      ownerScope = parseAgentScope(owner.payload.scope),
      callerScope = this.scopeFor(f),
      material = plan.request;
    if (
      owner.payload.analysisOwner !== true ||
      owner.agentId !== b.agentId ||
      !ownerScope.tools.includes("execute_analysis") ||
      !callerScope.materials.some((m) =>
        m.artifactId === material.artifactId &&
        m.revisionId === material.revisionId &&
        m.contentHash === plan.input.digest &&
        m.permissionVersion === plan.input.permissionVersion,
      )
    ) agentFail("permission_denied");

    if (f.taskId === owner.id && f.agentId === owner.agentId) return;
    if (this.independentHidden(run.id)) agentFail("permission_denied");
    if (owner.payload.state !== "completed") agentFail("blocked_dependency");
    if (f.agentId === "coordinator") return;

    const caller = this.repository.record(run.id, "task", f.taskId ?? "");
    if (
      caller?.schemaVersion !== "2.0.0" ||
      caller.agentId !== f.agentId ||
      caller.goalRevision !== run.goalRevision ||
      !(caller.payload.dependsOn as string[]).includes(owner.id) ||
      caller.payload.state === "failed" ||
      caller.payload.state === "cancelled" ||
      caller.payload.state === "superseded"
    ) agentFail("permission_denied");
  }
  private analysisOwnerMatches(
    run: AgentRun,
    binding: PiAnalysisPlan["binding"],
    record: AgentRecord,
  ) {
    if (record.schemaVersion === "2.0.0")
      return record.taskId === binding.taskId && record.agentId === binding.agentId;
    // The only remaining AgentRecord schema is AGENT_SCHEMA (1.0.0).
    return (
      (!run.scope.collaboration || run.scope.collaboration.mode === "single") &&
      record.taskId === undefined && record.agentId === undefined &&
      binding.taskId === "task" && binding.agentId === "coordinator"
    );
  }
  private verifiedAnalysisExecution(run: AgentRun, plan: PiAnalysisPlan) {
    const binding = plan.binding,
      jobs = this.repository.records(run.id, "attempt").filter((a) => a.payload.requestId === `analysis:${plan.planId}`),
      job = jobs[0];
    if (!job) agentFail("source_missing");
    if (jobs.length !== 1) agentFail("source_changed");
    if (unknown.includes(String(job.payload.state))) agentFail("operation_unknown");
    if (
      job.actorKind !== "runtime" ||
      !this.analysisOwnerMatches(run, binding, job) ||
      job.goalRevision !== binding.goalRevision ||
      job.grantRevision !== binding.grantRevision ||
      job.payload.type !== "tool"
    ) agentFail("source_changed");
    if (job.payload.state !== "settled") agentFail("operation_unknown");
    const input = kernelRecord(job.payload.input, ["name", "arguments"]);
    if (input.name !== "analysis_job") agentFail("source_changed");
    const args = kernelRecord(input.arguments, ["manifest"]);
    const checkedManifest = (raw: unknown) => {
      const value = kernelRecord(raw, ["schemaVersion", "executionIdentity", "identity", "status", "exitCode", "artifacts", "safeLog", "unfinishedSteps"]);
      const parsed = createAnalysisExecutionManifest({
        identity: value.identity as Parameters<typeof createAnalysisExecutionManifest>[0]["identity"],
        status: value.status as Parameters<typeof createAnalysisExecutionManifest>[0]["status"],
        exitCode: value.exitCode as number | null,
        artifacts: value.artifacts as Parameters<typeof createAnalysisExecutionManifest>[0]["artifacts"],
        safeLog: value.safeLog as string[],
        unfinishedSteps: value.unfinishedSteps as string[],
      });
      if (value.schemaVersion !== "1.0.0" || parsed.executionIdentity !== value.executionIdentity)
        agentFail("source_changed");
      return parsed;
    };
    const prepared = checkedManifest(args.manifest),
      result = kernelRecord(job.payload.result, ["outcome", "manifest", "elapsedMs"]),
      manifest = checkedManifest(result.manifest),
      outcome = kernelRecord(result.outcome, [
        "status", "reason", "statistics", "outputText", "outputDigest", "exitCode", "backend", "environment",
        "artifacts", "isolationEvidence", "executionEvidence", "processedRows", "inputRows", "unprocessedRows", "safeLog",
      ]),
      identity = manifest.identity,
      expectedInputs = [{
        materialId: plan.request.artifactId,
        revision: plan.request.revisionId,
        digest: plan.input.digest,
        originalDigest: plan.input.originalDigest,
        parser: plan.input.parser,
      }];
    agentInt(result.elapsedMs, PI_ANALYSIS_LIMITS.executionMs);
    if (
      prepared.status !== "prepared" ||
      manifest.executionIdentity !== prepared.executionIdentity ||
      kernelHash(identity) !== kernelHash(prepared.identity) ||
      identity.projectId !== this.projectId || identity.runId !== run.id ||
      identity.taskId !== binding.taskId || identity.agentId !== binding.agentId ||
      identity.goalRevision !== binding.goalRevision ||
      kernelHash(identity.inputs) !== kernelHash(expectedInputs) ||
      kernelHash(identity.method) !== kernelHash(plan.request.method) ||
      identity.codeDigest !== plan.codeDigest || identity.inputSnapshotDigest !== plan.input.snapshotDigest ||
      identity.backend !== plan.backend ||
      identity.environment.planId !== plan.planId ||
      identity.environment.profileDigest !== plan.profileDigest ||
      identity.environment.runtimeExecutableDigest !== plan.environment.runtimeExecutableDigest ||
      identity.environment.runtimeIdentityDigest !== plan.environment.runtimeIdentityDigest ||
      kernelHash(identity.method) !== kernelHash(plan.request.method) ||
      kernelHash(identity.dataDictionary) !== kernelHash(plan.request.dataDictionary) ||
      kernelHash(identity.expectedArtifacts) !== kernelHash(["analysis.py", "analysis.ipynb", ...plan.request.expectedArtifacts]) ||
      kernelHash(identity.limits) !== kernelHash({
        maxInputBytes: Number(plan.resources.maxInputBytes),
        maxOutputBytes: Number(plan.resources.maxOutputBytes),
        timeoutMs: Number(plan.resources.timeoutMs),
        memoryBytes: Number(plan.resources.memoryBytes),
        cpuSeconds: Number(plan.resources.cpuSeconds),
        maxFiles: 4,
        maxProcesses: 1,
      }) ||
      kernelHash(identity.permissions) !== kernelHash({
        read: "approved_input_snapshot",
        write: "managed_candidates",
        network: false,
        subprocesses: false,
      }) ||
      !Array.isArray(outcome.artifacts) ||
      outcome.status !== "completed" || manifest.status !== "completed" ||
      outcome.exitCode !== 0 || manifest.exitCode !== 0 || outcome.backend !== plan.backend
    ) agentFail("source_changed");
    const evidence = kernelRecord(outcome.executionEvidence, [
      "codeDigest", "inputDigest", "profileDigest", "runtimeExecutableDigest",
      "startedAt", "endedAt", "stdoutDigest", "stderrDigest",
    ]);
    if (
      evidence.codeDigest !== plan.codeDigest ||
      evidence.inputDigest !== plan.input.snapshotDigest ||
      evidence.profileDigest !== plan.profileDigest ||
      evidence.runtimeExecutableDigest !== plan.environment.runtimeExecutableDigest
    ) agentFail("source_changed");
    const hasStartedAt = evidence.startedAt !== undefined, hasEndedAt = evidence.endedAt !== undefined,
      hasStdoutDigest = evidence.stdoutDigest !== undefined, hasStderrDigest = evidence.stderrDigest !== undefined;
    if (
      hasStartedAt !== hasEndedAt || hasStdoutDigest !== hasStderrDigest ||
      (hasStartedAt && (
        typeof evidence.startedAt !== "string" || typeof evidence.endedAt !== "string" ||
        !Number.isFinite(Date.parse(evidence.startedAt)) || !Number.isFinite(Date.parse(evidence.endedAt)) ||
        new Date(evidence.startedAt).toISOString() !== evidence.startedAt ||
        new Date(evidence.endedAt).toISOString() !== evidence.endedAt ||
        Date.parse(evidence.endedAt) < Date.parse(evidence.startedAt)
      )) ||
      ([evidence.stdoutDigest, evidence.stderrDigest].some((digest) => digest !== undefined && (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest))))
    ) agentFail("source_changed");
    for (const raw of outcome.artifacts) {
      const file = kernelRecord(raw, ["name", "text", "digest", "bytes"]), name = String(file.name),
        text = file.text;
      kernelText(text, 1_048_576, true);
      const digest = kernelBytesHash(text), bytes = Buffer.byteLength(text);
      if (
        !TEAM_ANALYSIS_ARTIFACT_NAMES.includes(name as TeamAnalysisArtifactName) ||
        file.digest !== digest || file.bytes !== bytes ||
        !manifest.artifacts.some((a) => a.name === name && a.digest === digest && a.bytes === bytes)
      ) agentFail("source_changed");
    }
    return { job, manifest, outcome };
  }
  private analysisArtifacts(run: AgentRun, plan: PiAnalysisPlan, job: AgentRecord, manifest: ReturnType<typeof createAnalysisExecutionManifest>): TeamAnalysisReadArtifact[] {
    const names = [
      ...manifest.artifacts.map((artifact) => artifact.name),
      "execution-manifest.json",
      "reproduction.json",
    ].filter((name, index, all) => all.indexOf(name) === index);
    if (names.some((name) => !TEAM_ANALYSIS_ARTIFACT_NAMES.includes(name as TeamAnalysisArtifactName)))
      agentFail("source_changed");
    return names.map((name) => {
      const candidateId = name === "execution-manifest.json"
        ? `analysis-manifest:${plan.planId}`
        : name === "reproduction.json"
          ? `analysis-reproduction:${plan.planId}`
          : `analysis-file:${plan.planId}:${name}`;
      const candidate = this.repository.record(run.id, "candidate", candidateId) ?? agentFail("source_missing");
      const sourceText = this.candidateText(run.id, candidateId), digest = kernelBytesHash(sourceText), bytes = Buffer.byteLength(sourceText),
        manifestArtifact = manifest.artifacts.find((artifact) => artifact.name === name);
      if (
        candidate.actorKind !== "runtime" || candidate.projectId !== this.projectId || candidate.runId !== run.id ||
        candidate.goalRevision !== plan.binding.goalRevision || candidate.grantRevision !== plan.binding.grantRevision ||
        !this.analysisOwnerMatches(run, plan.binding, candidate) ||
        candidate.payload.status !== "indexed" || candidate.payload.name !== name ||
        candidate.payload.digest !== digest || candidate.payload.bytes !== bytes ||
        kernelHash(candidate.payload.sources) !== kernelHash(job.payload.sources) ||
        (manifestArtifact && (manifestArtifact.digest !== digest || manifestArtifact.bytes !== bytes))
      ) agentFail("source_changed");
      if (name === "analysis.py" && (sourceText !== plan.code || digest !== plan.codeDigest))
        agentFail("source_changed");
      if (name === "execution-manifest.json" && kernelHash(JSON.parse(sourceText)) !== kernelHash(manifest))
        agentFail("source_changed");
      if (name === "reproduction.json") {
        const reproduction = kernelRecord(JSON.parse(sourceText), ["format", "schemaVersion", "plan", "jobAttemptId", "manifest", "files", "inputReferences", "notebookExecution"]);
        if (reproduction.format !== "sestina-reproduction" || reproduction.schemaVersion !== "1.0.0" || reproduction.jobAttemptId !== job.id || kernelHash(reproduction.plan) !== kernelHash(plan) || kernelHash(reproduction.manifest) !== kernelHash(manifest) || reproduction.notebookExecution !== "not_executed")
          agentFail("source_changed");
      }
      return { name: name as TeamAnalysisArtifactName, candidateId, digest, bytes, analysisReference: { planId: plan.planId, artifactName: name as TeamAnalysisArtifactName } };
    });
  }
  approveAnalysis(runId: string, planId: string, planDigest: string, actorId: string) {
    agentId(actorId);
    return this.repository.transaction(() => {
      const run = this.read(runId), plan = this.readAnalysisPlan(runId, planId);
      if (["cancelled", "cancel_requested", "completed", "uncertain"].includes(run.status)) agentFail("illegal_transition");
      if (kernelHash(plan) !== planDigest) agentFail("source_changed");
      const id = `approval_${planId}`, prior = this.repository.record(runId, "message", id);
      if (prior) return prior;
      const body = kernelCanonicalJson({ planId, planDigest });
      const saved = this.repository.add(this.record(run, "message", {
        messageId: id, senderId: actorId, recipientId: "coordinator", kind: "analysis_approval",
        body, sourceRefs: [], status: "persisted", executed: true, inputHash: kernelHash({ planId, planDigest }),
      }, id, "user"));
      this.event(run, "analysis_approved", planId);
      return saved;
    });
  }
  authorizedAnalysis(f: AgentFence, planId: string) {
    this.assertFence(f);
    const plan = this.readAnalysisPlan(f.runId, planId, f);
    if (!this.scopeFor(f).tools.includes("execute_analysis") || !this.analysisApproved(f.runId, plan)) agentFail("authority_required");
    return plan;
  }
  reserveAnalysis(f: AgentFence, planId: string, input: unknown, sources: unknown[]) {
    return this.repository.transaction(() => {
      this.authorizedAnalysis(f, planId);
      const jobs = this.repository.records(f.runId, "attempt").filter(a => (a.payload.input as { name?: string } | null)?.name === "analysis_job");
      const existing = jobs.find(a => a.payload.requestId === `analysis:${planId}`);
      const knownMs = jobs.reduce((sum, job) => sum + ((job.payload.result as { elapsedMs?: number } | null)?.elapsedMs ?? 0), 0);
      if (!existing && (jobs.length >= PI_ANALYSIS_LIMITS.jobs || knownMs + 5000 > PI_ANALYSIS_LIMITS.executionMs || jobs.some(a => unknown.includes(String(a.payload.state)) || a.payload.state === "prepared"))) agentFail("budget_exhausted");
      return this.reserve(f, `analysis:${planId}`, "tool", input, sources);
    });
  }
  workflowRead(runId: string, offset = 0, limit = 20) {
    return workflowRead(this, runId, offset, limit);
  }
  claimReused(runId:string){return new KernelClaimImpact(this.db,this.projectId).reused(this.read(runId));}
  textRevisionDraft(runId: string, candidateId: string, namespace = "text-revision") {
    if (this.read(runId).forgotten) agentFail("source_forgotten");
    return this.repository.records(runId, "message").filter(r => r.actorKind === "user" &&
      String(r.payload.messageId).startsWith(`${namespace}:${kernelHash(candidateId)}:`)).at(-1);
  }
  saveTextRevisionDraft(runId: string, candidateId: string, draftId: string, expectedDraftId: unknown, requestId: string, actorId: string, sources: unknown[], namespace = "text-revision") {
    return this.repository.transaction(() => {
      const run = this.read(runId);
      if (run.forgotten) agentFail("source_forgotten");
      const id = `${namespace}:${kernelHash(candidateId)}:${kernelHash(requestId)}`,
        prior = this.repository.record(runId, "message", id),
        inputHash = kernelHash({candidateId,draftId,expectedDraftId});
      if (prior) { if (prior.payload.inputHash !== inputHash) agentFail("idempotency_conflict"); return prior; }
      const old = this.textRevisionDraft(runId,candidateId,namespace);
      if ((old ? (JSON.parse(String(old.payload.body)) as {draftId:string}).draftId : null) !== expectedDraftId) agentFail("stale_revision");
      return this.repository.add(this.record(run,"message",{messageId:id,senderId:actorId,recipientId:"research-owner",kind:"result",body:JSON.stringify({candidateId,draftId}),sourceRefs:sources,status:"persisted",executed:true,inputHash},id,"user"));
    });
  }
  screeningReuse(runId: string) {
    return screeningReuse(this, runId);
  }
  workflowSelection(
    runId: string,
    candidateId: string,
    rowIds: unknown,
    part: unknown,
  ) {
    return workflowSelection(this, runId, candidateId, rowIds, part);
  }
  workflowDecisionPreview(input: unknown) {
    const v = parseWorkflowDecision(input),
      selected = workflowSelection(
        this,
        v.runId,
        v.candidateId,
        v.rowIds,
        "result",
      );
    return {
      input: v,
      selected: selected.selected,
      count: selected.rows.length,
      revision: workflowRead(this, v.runId).revision,
      consequence:
        "Records a reversible human judgment; original materials remain intact.",
    };
  }
  workflowDecide(input: unknown, actorId: string) {
    agentId(actorId);
    const v = parseWorkflowDecision(input),
      selection = workflowSelection(
        this,
        v.runId,
        v.candidateId,
        v.rowIds,
        "result",
      ),
      inputHash = kernelHash(v);
    const messages = this.repository
      .records(v.runId, "message")
      .filter(
        (r) =>
          r.actorKind === "user" &&
          String(r.payload.messageId).startsWith("workflow-decision:"),
      );
    const prior = messages.filter(
      (r) =>
        (JSON.parse(String(r.payload.body)) as { requestId: string })
          .requestId === v.requestId,
    );
    if (prior.some((r) => r.payload.inputHash !== inputHash))
      agentFail("idempotency_conflict");
    if (messages.length - prior.length !== v.expectedRevision)
      agentFail("stale_revision");
    return selection.rows.map((row) => {
      const key = `workflow-decision:${kernelHash({ request: v.requestId, row: row.id })}`;
      const old = this.repository.record(v.runId, "message", key);
      if (old)
        return { id: row.id, status: "saved", recordId: old.id, reused: true };
      try {
        return this.repository.transaction(() => {
          const run = this.read(v.runId);
          if (run.forgotten || run.goalRevision !== selection.run.goalRevision)
            agentFail("direction_stale");
          const body = {
            schemaVersion: "1.0.0",
            requestId: v.requestId,
            candidateId: v.candidateId,
            rowId: row.id,
            decision: v.decision,
            reason: v.reason,
            version: messages.length + 1,
            workflowRevision: run.scope.workflow?.revision,
            actorId,
          };
          const record = this.repository.add(
            this.record(
              run,
              "message",
              {
                messageId: key,
                senderId: actorId,
                recipientId: "research-owner",
                kind: "result",
                body: JSON.stringify(body),
                sourceRefs: selection.c.payload.sources,
                status: "persisted",
                executed: true,
                inputHash,
              },
              key,
              "user",
            ),
          );
          messages.push(record);
          return {
            id: row.id,
            status: "saved",
            recordId: record.id,
            reused: false,
          };
        });
      } catch (error) {
        return {
          id: row.id,
          status: "failed",
          code:
            error && typeof error === "object" && "code" in error
              ? String(error.code)
              : "storage_failed",
        };
      }
    });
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
  linkWorkflowReview(
    runId: string,
    candidateId: string,
    key: string,
    reviewId: string,
  ) {
    return this.repository.transaction(() => {
      const c =
          this.repository.record(runId, "candidate", candidateId) ??
          agentFail("relation_mismatch"),
        selections = (c.payload.reviewSelections ?? {}) as Record<
          string,
          string
        >;
      if (selections[key] && selections[key] !== reviewId)
        agentFail("idempotency_conflict");
      return this.repository.update({
        ...c,
        payload: {
          ...c.payload,
          reviewSelections: { ...selections, [key]: reviewId },
        },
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
          {
            ...v,
            ...(f.taskId ? { replyTo: null, disputeId: null } : {}),
            messageId,
            status: "persisted",
            executed: false,
            inputHash,
          },
          messageId,
          "host",
          f,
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
      if (
        m.schemaVersion === "1.0.0"
          ? m.runEpoch !== f.runEpoch
          : m.goalRevision !== f.goalRevision ||
            (m.actorKind === "host"
              ? m.agentId !== f.agentId
              : m.payload.recipientId !== f.agentId)
      )
        agentFail("direction_stale");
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
      if (
        m.schemaVersion === "1.0.0"
          ? m.runEpoch !== f.runEpoch
          : m.goalRevision !== f.goalRevision ||
            (m.actorKind === "host"
              ? m.agentId !== f.agentId
              : m.payload.recipientId !== f.agentId)
      )
        agentFail("direction_stale");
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
