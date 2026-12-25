import {
  agentFail,
  AgentFault,
  agentId,
  agentInt,
  kernelBytesHash,
  kernelHash,
  kernelRecord,
  kernelSha,
  kernelText,
  parseAnalysisMethod,
  parseAnalysisPreparationCommitment,
  olsCommonSampleRule,
  parseAnalysisDataset,
  computeAnalysisStatistics,
  computeOlsAnalysisResult,
  analysisStatisticsMatch,
  approvedAnalysisCode,
  analysisGeneratedCodeDigestMatches,
  createAnalysisExecutionManifest,
  parseResultsDraftConfig,
  RESULTS_METRICS,
  parseResultsDraftOutput,
  parseResultsSourceRef,
  parseResultsSourceProjection,
  parseManuscriptDraftConfig,
  resultsSourceId,
  resultsBindingTargetKey,
  resultsOlsModelChange,
  buildResultsBindings,
  resultMetricSupported,
  resultsTableMarkdown,
  buildOlsComparison,
  compareOlsSampleRecords,
  resultsOlsComparisonMarkdown,
  renderResultsText,
  type AgentFence,
  type AnalysisOlsResult,
  type AnalysisExecutionIdentityInput,
  type AnalysisStatistics,
  type AgentRecord,
  type AgentRun,
  type ManagedMaterial,
  type ResultsAuthorStatementDecision,
  type ResultMetricId,
  type ResultsComparison,
  type ResultsDocument,
  type ResultsNumericBinding,
  type ResultsSourceProjection,
  type ResultsSourceState,
  type ResultsSourceRef,
  type ResultsSelectedSource,
  type ResultsTextBlock,
  type OlsComparisonTable,
  type PiAnalysisPlan,
} from "@sestina/research";
import { withReadSnapshot, type StorageDatabase } from "@sestina/storage";
import { KernelMaterials, MaterialFault, withMaterialVerificationMemo, withMaterialVerificationScope, type MaterialCandidate } from "./kernel-materials.js";
import { KernelRuns } from "./kernel-runs.js";
import { executionSnapshot, previewAnalysisPreparationSource, previewAnalysisPreparationForCommitment } from "./kernel-analysis-preparation.js";
import { verifyOlsSourceSnapshot } from "./kernel-analysis-source-proof.js";
import { compareAnalysisTableJoinResults, parseTableJoinObservationGroup } from "./kernel-analysis-table-join-comparison.js";
import { verifyObservationCorrectionPairs } from "./kernel-observation-correction.js";

const sourceLimit = 1_048_576;
const pageLimit = 6000;
const outputNames = ["statistics.json", "result.json"] as const;
const descriptiveMetrics = ["nonmissingRows", "mean"] as const;
export const descriptiveInterpretationId = "descriptive-interpretation";
const localDescriptiveProducer = "sestina-local-w03-descriptive-results/1.0.0";
const usableResultRunStatuses = [
  "completed",
  "failed",
  "paused",
  "awaiting_user",
] as const;

export function piAnalysisJobOwnerMatches(
  run: { scope: { collaboration?: { mode: string } } },
  job: Pick<AgentRecord, "schemaVersion" | "taskId" | "agentId">,
  binding: Pick<PiAnalysisPlan["binding"], "taskId" | "agentId">,
) {
  if (job.schemaVersion === "2.0.0")
    return job.taskId === binding.taskId && job.agentId === binding.agentId;
  return (
    (!run.scope.collaboration || run.scope.collaboration.mode === "single") &&
    job.taskId === undefined &&
    job.agentId === undefined &&
    binding.taskId === "task" &&
    binding.agentId === "coordinator"
  );
}

function json(value: unknown) {
  try {
    return JSON.parse(String(value)) as unknown;
  } catch {
    return agentFail("result_unproven");
  }
}
function comparisonRecordMatches(body: Record<string, unknown>, comparison: ResultsComparison) {
  if (body.comparison !== undefined) return kernelHash(body.comparison) === kernelHash(comparison);
  if (body.comparisonDigest !== kernelHash(comparison)) return false;
  return comparison.tableJoin === true ? body.column === undefined
    : !!comparison.olsColumnChange && body.column === comparison.olsColumnChange.column;
}
function descriptiveTable(source: ResultsSourceProjection, layout?: ResultsDocument["descriptiveLayout"]) {
  if (source.method.id !== "descriptive-statistics" || source.method.version !== "2.0.0")
    agentFail("unsupported_schema");
  const statistics = source.statistics as AnalysisStatistics;
  const groups = statistics.groups.flatMap(group => group.group === null ? [] : [group.group]);
  const bindings = buildResultsBindings(source, descriptiveMetrics, groups, statistics.groups.some(group => group.group === null));
  return { bindings, text: resultsTableMarkdown(bindings, groups, layout ?? "descriptive-local/1") };
}
function authorStatementDecision(input: unknown): ResultsAuthorStatementDecision {
  const { kind, group } = kernelRecord(input, ["kind", "group"]);
  if (kind === "comparison") return { kind, group: parseTableJoinObservationGroup(group) };
  if ((kind === "old_only" || kind === "new") && group === undefined) return { kind };
  return agentFail("invalid_record");
}
function statementSources(decision: ResultsAuthorStatementDecision, comparison: ResultsComparison, previousSources: ResultsSourceProjection[]) {
  if (decision.kind === "old_only") return previousSources;
  if (decision.kind === "new") return [comparison.newSource];
  return [comparison.oldSource, comparison.newSource];
}
function sameResultSourceIds(block: ResultsTextBlock, sourceIds: string[]) {
  return block.sourceIds.length === sourceIds.length && block.sourceIds.every((id, index) => id === sourceIds[index]);
}
function pendingTableJoinStatement(doc: ResultsDocument) {
  const comparison = doc.comparison;
  const block = doc.blocks.find(item => item.id === descriptiveInterpretationId);
  const table = doc.blocks.find(item => item.id === "results-table");
  return doc.localDescriptive && comparison?.tableJoin === true && block?.kind === "interpretation" &&
    block.updateStatus === "review_required" && block.text.trim() &&
    table && sameResultSourceIds(table, [comparison.newSource.sourceId]) ? { comparison, block } : null;
}
function authorStatementInput(input: unknown, save = false) {
  const v = kernelRecord(input, ["target", "expectedDraftId", "originalText", "decision", "text", "reason", "comparisonSourceIds",
    ...(save ? ["previewHash", "requestId"] : [])]);
  agentId(v.expectedDraftId);
  kernelText(v.originalText, 32768);
  kernelText(v.text, 32768);
  kernelText(v.reason, 4096);
  const decision = authorStatementDecision(v.decision);
  let comparisonSourceIds: { old: string; next: string } | undefined;
  if (v.comparisonSourceIds !== undefined) {
    const sources = kernelRecord(v.comparisonSourceIds, ["old", "next"]);
    kernelSha(sources.old);
    kernelSha(sources.next);
    comparisonSourceIds = { old: sources.old, next: sources.next };
  }
  if (decision.kind === "old_only" ? v.text !== v.originalText : v.text === v.originalText)
    agentFail("invalid_record");
  return { value: { target: resultsVersion(v.target), expectedDraftId: v.expectedDraftId,
    originalText: v.originalText, decision, text: v.text, reason: v.reason,
    ...(comparisonSourceIds ? { comparisonSourceIds } : {}) }, previewHash: v.previewHash, requestId: v.requestId };
}
function storedResultsDocument(doc: ResultsDocument) {
  if (!doc.localDescriptive) return doc;
  // Tables and bindings can be reconstructed from the exact output refs. Keep
  // the saved draft within the normal material size limit even with many groups.
  return {
    ...doc, sources: doc.sources.map(source => source.ref), bindings: undefined, conditions: undefined,
    blocks: doc.blocks.map(block => block.kind === "table" ? { ...block, text: undefined, modelText: undefined, bindingIds: undefined } : block),
    ...(doc.comparison && { comparison: { ...doc.comparison, oldSource: doc.comparison.oldSource.sourceId, newSource: doc.comparison.newSource.sourceId } }),
  };
}
function resultConditions(sources: readonly ResultsSourceProjection[]): ResultsDocument["conditions"] {
  return sources.map(source => ({
    inputDigest: source.ref.input.digest, inputSnapshotDigest: source.ref.inputSnapshotDigest,
    methodDigest: source.ref.methodDigest, method: source.method,
    dataDictionary: source.dataDictionary, coverage: source.coverage,
  }));
}
function resultsVersion(value: unknown) {
  const target = kernelRecord(value, ["artifactId", "revisionId"]);
  agentId(target.artifactId);
  agentId(target.revisionId);
  return { artifactId: target.artifactId, revisionId: target.revisionId };
}
function merged(ranges: { start: number; end: number }[]) {
  const out: { start: number; end: number }[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const prior = out.at(-1);
    if (prior && prior.end >= range.start)
      prior.end = Math.max(prior.end, range.end);
    else out.push({ ...range });
  }
  return out;
}
function sourceRunUsable(run: AgentRun, runs: KernelRuns) {
  if (
    run.forgotten ||
    !(usableResultRunStatuses as readonly string[]).includes(run.status) ||
    run.grantRevision < 1
  )
    agentFail("source_missing");
  const grant = runs.repository.grant(run.id, run.grantRevision);
  if (
    grant.revocationEpoch !== run.revocationEpoch ||
    grant.goalRevision !== run.goalRevision ||
    kernelHash(grant.scope) !== kernelHash(run.scope)
  )
    agentFail("grant_revoked");
}
function checkedJob(
  runs: KernelRuns,
  run: AgentRun,
  attemptId: string,
  expectedPlan?: {
    planId: string;
    plan: PiAnalysisPlan;
    digest: string;
    request: Record<string, unknown>;
    binding: Record<string, unknown>;
  },
) {
  sourceRunUsable(run, runs);
  const job =
    runs.repository.record(run.id, "attempt", attemptId) ??
    agentFail("source_missing");
  if (
    job.actorKind !== "runtime" ||
    job.projectId !== run.projectId ||
    job.runId !== run.id ||
    job.runEpoch !== run.runEpoch ||
    job.payload.type !== "tool" ||
    job.payload.state !== "settled" ||
    job.goalRevision !== run.goalRevision ||
    !job.grantRevision
  )
    agentFail("result_unproven");
  const executionGrant = runs.repository.grant(run.id, job.grantRevision);
  if (executionGrant.revocationEpoch !== run.revocationEpoch)
    agentFail("grant_revoked");
  const storedInput = kernelRecord(job.payload.input, ["name", "arguments"]);
  if (storedInput.name !== "analysis_job") agentFail("result_unproven");
  const args = kernelRecord(storedInput.arguments, ["manifest"]),
    preparedRaw = kernelRecord(args.manifest, [
      "schemaVersion",
      "executionIdentity",
      "identity",
      "status",
      "exitCode",
      "artifacts",
      "safeLog",
      "unfinishedSteps",
    ]);
  const prepared = createAnalysisExecutionManifest({
    identity: preparedRaw.identity as Parameters<
      typeof createAnalysisExecutionManifest
    >[0]["identity"],
    status: preparedRaw.status as Parameters<
      typeof createAnalysisExecutionManifest
    >[0]["status"],
    exitCode: preparedRaw.exitCode as number | null,
    artifacts: preparedRaw.artifacts as Parameters<
      typeof createAnalysisExecutionManifest
    >[0]["artifacts"],
    safeLog: preparedRaw.safeLog as string[],
    unfinishedSteps: preparedRaw.unfinishedSteps as string[],
  });
  if (
    preparedRaw.schemaVersion !== "1.0.0" ||
    prepared.status !== "prepared" ||
    prepared.executionIdentity !== preparedRaw.executionIdentity
  )
    agentFail("result_unproven");
  const observation = kernelRecord(job.payload.result, [
      "outcome",
      "manifest",
      "elapsedMs",
    ]),
    manifestRaw = kernelRecord(observation.manifest, [
      "schemaVersion",
      "executionIdentity",
      "identity",
      "status",
      "exitCode",
      "artifacts",
      "safeLog",
      "unfinishedSteps",
    ]),
    manifest = createAnalysisExecutionManifest({
      identity: manifestRaw.identity as Parameters<
        typeof createAnalysisExecutionManifest
      >[0]["identity"],
      status: manifestRaw.status as Parameters<
        typeof createAnalysisExecutionManifest
      >[0]["status"],
      exitCode: manifestRaw.exitCode as number | null,
      artifacts: manifestRaw.artifacts as Parameters<
        typeof createAnalysisExecutionManifest
      >[0]["artifacts"],
      safeLog: manifestRaw.safeLog as string[],
      unfinishedSteps: manifestRaw.unfinishedSteps as string[],
    });
  if (
    manifestRaw.schemaVersion !== "1.0.0" ||
    manifest.executionIdentity !== manifestRaw.executionIdentity ||
    manifest.executionIdentity !== prepared.executionIdentity ||
    kernelHash(manifest.identity) !== kernelHash(prepared.identity)
  )
    agentFail("result_unproven");
  const outcome = kernelRecord(observation.outcome, [
    "status",
    "reason",
    "statistics",
    "outputText",
    "outputDigest",
    "exitCode",
    "backend",
    "environment",
    "artifacts",
    "isolationEvidence",
    "executionEvidence",
    "processedRows",
    "inputRows",
    "unprocessedRows",
    "safeLog",
  ]);
  if (
    outcome.status !== manifest.status ||
    outcome.backend !== manifest.identity.backend ||
    outcome.exitCode !== manifest.exitCode ||
    !["completed", "failed"].includes(manifest.status)
  )
    agentFail("result_unproven");
  if (expectedPlan) {
    const b = expectedPlan.binding,
      request = expectedPlan.request;
    const plan = expectedPlan.plan;
    if (
      kernelHash(plan) !== expectedPlan.digest ||
      b.runId !== run.id ||
      b.projectId !== run.projectId ||
      b.goalRevision !== job.goalRevision ||
      b.grantRevision !== job.grantRevision ||
      b.revocationEpoch !== run.revocationEpoch ||
      b.scopeHash !== kernelHash(run.scope) ||
      b.taskId !== plan.binding.taskId ||
      b.agentId !== plan.binding.agentId ||
      !piAnalysisJobOwnerMatches(run, job, plan.binding) ||
      request.artifactId !== manifest.identity.inputs[0]?.materialId ||
      request.revisionId !== manifest.identity.inputs[0]?.revision ||
      kernelHash(request.method) !== kernelHash(manifest.identity.method) ||
      kernelHash(request.dataDictionary) !==
        kernelHash(manifest.identity.dataDictionary) ||
      kernelHash({
        artifactId: request.artifactId,
        revisionId: request.revisionId,
        digest: plan.input.digest,
        originalDigest: plan.input.originalDigest,
        parser: plan.input.parser,
      }) !== kernelHash(inputRefOf(manifest.identity)) ||
      plan.input.permissionVersion !==
        executionGrant.scope.materials.find(
          (material) =>
            material.artifactId === request.artifactId &&
            material.revisionId === request.revisionId,
        )?.permissionVersion ||
      manifest.identity.codeDigest !== plan.codeDigest ||
      manifest.identity.inputSnapshotDigest !== plan.input.snapshotDigest ||
      manifest.identity.backend !== plan.backend ||
      manifest.identity.environment.planId !== plan.planId ||
      manifest.identity.environment.profileDigest !== plan.profileDigest ||
      manifest.identity.environment.runtimeExecutableDigest !==
        plan.environment.runtimeExecutableDigest ||
      manifest.identity.environment.runtimeIdentityDigest !==
        plan.environment.runtimeIdentityDigest
    )
      agentFail("result_unproven");
    const approval = runs.repository.record(
      run.id,
      "message",
      `approval_${expectedPlan.planId}`,
    );
    if (
      approval?.actorKind !== "user" ||
      approval.payload.body !==
        JSON.stringify({
          planId: expectedPlan.planId,
          planDigest: expectedPlan.digest,
        })
    ) {
      // Canonical JSON may contain stable key order. Compare parsed content as a fallback.
      const body = approval ? json(approval.payload.body) : null;
      if (
        approval?.actorKind !== "user" ||
        kernelHash(body) !==
          kernelHash({
            planId: expectedPlan.planId,
            planDigest: expectedPlan.digest,
          })
      )
        agentFail("authority_required");
    }
    if (
      manifest.identity.environment.planId !== expectedPlan.planId ||
      manifest.identity.codeDigest !== expectedPlan.plan.codeDigest ||
      manifest.identity.inputSnapshotDigest !==
        expectedPlan.plan.input.snapshotDigest
    )
      agentFail("result_unproven");
  }
  return { job, prepared, manifest, outcome };
}
function inputRefOf(identity: unknown) {
  if (!identity || typeof identity !== "object" || Array.isArray(identity))
    agentFail("result_unproven");
  const inputs = (identity as Record<string, unknown>).inputs;
  if (!Array.isArray(inputs) || inputs.length !== 1)
    agentFail("result_unproven");
  const input = kernelRecord(inputs[0], [
    "materialId",
    "revision",
    "digest",
    "originalDigest",
    "parser",
  ]);
  return {
    artifactId: String(input.materialId),
    revisionId: String(input.revision),
    digest: String(input.digest),
    originalDigest: String(input.originalDigest),
    parser: String(input.parser),
  };
}
function verifyInputAndReads(
  runs: KernelRuns,
  run: AgentRun,
  job: AgentRecord,
  identity: AnalysisExecutionIdentityInput,
  input: ResultsSourceRef["input"],
) {
  if (parseAnalysisMethod(identity.method).id === "ols-hc3") {
    verifyOlsSourceSnapshot(runs,run,job,identity,run.scope);
    return;
  }
  const granted =
    runs.repository
      .grant(run.id, job.grantRevision)
      .scope.materials.find(
        (m) =>
          m.artifactId === input.artifactId &&
          m.revisionId === input.revisionId,
      ) ?? agentFail("permission_denied");
  const material =
    run.scope.materials.find(
      (m) =>
        m.artifactId === input.artifactId && m.revisionId === input.revisionId,
    ) ?? agentFail("permission_denied");
  if (
    material.contentHash !== input.digest ||
    granted.contentHash !== input.digest ||
    granted.permissionVersion !== material.permissionVersion
  )
    agentFail("source_changed");
  const refs = job.payload.sources;
  if (!Array.isArray(refs) || !refs.length) agentFail("source_not_read");
  const current = refs.map((raw) => {
    const r = kernelRecord(raw, [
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
    if (
      r.projectId !== run.projectId ||
      r.artifactId !== input.artifactId ||
      r.revisionId !== input.revisionId ||
      r.digest !== input.digest ||
      r.originalDigest !== input.originalDigest ||
      r.permissionVersion !== material.permissionVersion ||
      !material.fragmentIds.includes(String(r.fragmentId))
    )
      agentFail("source_changed");
    const actual = runs.workflowMaterial(
      run.id,
      input.artifactId,
      String(r.fragmentId),
    );
    if (
      !actual.sourceRef ||
      kernelHash(actual.sourceRef) !== kernelHash(raw) ||
      actual.material.parser !== input.parser ||
      actual.material.original.digest !== input.originalDigest ||
      actual.material.parsed.digest !== input.digest ||
      actual.material.privacyVersion !== material.permissionVersion
    )
      agentFail("source_changed");
    return actual.sourceRef;
  });
  if (
    new Set(current.map((r) => r.fragmentId)).size !== current.length ||
    current.length !== material.fragmentIds.length
  )
    agentFail("source_not_fully_read");
  if (
    kernelHash(identity.inputs) !==
      kernelHash([
        {
          materialId: input.artifactId,
          revision: input.revisionId,
          digest: input.digest,
          originalDigest: input.originalDigest,
          parser: input.parser,
        },
      ])
  )
    agentFail("result_unproven");
}
function outputTextAndCandidate(
  runs: KernelRuns,
  run: AgentRun,
  job: AgentRecord,
  manifest: ReturnType<typeof createAnalysisExecutionManifest>,
  outcome: Record<string, unknown>,
  name: string,
  candidateId?: string,
) {
  const files = manifest.artifacts.filter((a) => a.name === name);
  if (files.length !== 1) agentFail("source_missing");
  const artifact = files[0] ?? agentFail("result_unproven");
  const candidates = runs.repository
    .records(run.id, "candidate")
    .filter(
      (c) =>
        c.payload.name === name &&
        c.payload.status === "indexed" &&
        (candidateId === undefined || c.id === candidateId),
    );
  if (candidates.length !== 1)
    agentFail(candidates.length ? "source_changed" : "source_missing");
  const candidate = candidates[0] ?? agentFail("result_unproven"),
    text = runs.candidateText(run.id, candidate.id),
    digest = kernelBytesHash(text),
    bytes = Buffer.byteLength(text);
  if (
    candidate.actorKind !== "runtime" ||
    candidate.projectId !== run.projectId ||
    candidate.runId !== run.id ||
    candidate.goalRevision !== job.goalRevision ||
    candidate.grantRevision !== job.grantRevision ||
    candidate.taskId !== job.taskId ||
    candidate.agentId !== job.agentId ||
    candidate.payload.digest !== digest ||
    candidate.payload.bytes !== bytes ||
    artifact.digest !== digest ||
    artifact.bytes !== bytes ||
    kernelHash(candidate.payload.sources) !== kernelHash(job.payload.sources)
  )
    agentFail("source_changed");
  const outputFiles = outcome.artifacts;
  if (Array.isArray(outputFiles)) {
    const file = outputFiles
      .map((raw) => kernelRecord(raw, ["name", "text", "digest", "bytes"]))
      .find((f) => f.name === name);
    if (file?.text !== text || file.digest !== digest || file.bytes !== bytes)
      agentFail("source_changed");
  } else if (name === "statistics.json" && outcome.outputText !== null) {
    if (outcome.outputText !== text || outcome.outputDigest !== digest)
      agentFail("source_changed");
  } else agentFail("result_unproven");
  if (bytes > sourceLimit) agentFail("result_unproven");
  return { candidate, text, digest, bytes };
}
function planFor(runs: KernelRuns, runId: string, planId: string) {
  const item =
    runs.analysisPlans(runId).find((p) => p.plan.planId === planId) ??
    agentFail("source_missing");
  if (!item.approved || !item.approval || item.approval.actorId.length === 0)
    agentFail("authority_required");
  return {
    planId: item.plan.planId,
    plan: item.plan,
    digest: item.planDigest,
    request: item.plan.request as unknown as Record<string, unknown>,
    binding: item.plan.binding as unknown as Record<string, unknown>,
    approvalMessageId: item.approval.messageId,
  };
}
function verifySource(
  runs: KernelRuns,
  refInput: unknown,
): ResultsSourceProjection {
  const ref = parseResultsSourceRef(refInput);
  return runs.sourceVerification(`result:${kernelHash(ref)}`,()=>verifySourceExact(runs,ref));
}
function verifySourceExact(runs:KernelRuns,ref:ResultsSourceRef):ResultsSourceProjection {
  if (ref.projectId !== runs.projectId) agentFail("relation_mismatch");
  const run = runs.read(ref.runId);
  sourceRunUsable(run, runs);
  if (ref.goalRevision !== run.goalRevision) agentFail("direction_stale");
  const expectedPlan =
    ref.sourceKind === "pi-analysis-job"
      ? planFor(runs, run.id, String(ref.planId))
      : undefined;
  if (
    ref.sourceKind === "analysis-job" &&
    run.scope.workflow?.kind !== "analysis"
  )
    agentFail("relation_mismatch");
  const { job, manifest, outcome } = checkedJob(
    runs,
    run,
    ref.jobAttemptId,
    expectedPlan,
  );
  if (
    job.id !== ref.jobAttemptId ||
    job.grantRevision !== ref.grantRevision ||
    job.goalRevision !== ref.goalRevision
  )
    agentFail("source_changed");
  const identity = manifest.identity;
  if (
    identity.projectId !== run.projectId ||
    identity.runId !== run.id ||
    identity.goalRevision !== run.goalRevision ||
    identity.taskId !== ref.ownerTaskId ||
    identity.agentId !== ref.ownerAgentId ||
    manifest.executionIdentity !== ref.executionIdentity ||
    kernelHash(manifest) !== ref.manifestDigest ||
    identity.inputSnapshotDigest !== ref.inputSnapshotDigest ||
    kernelHash(identity.method) !== ref.methodDigest
  )
    agentFail("source_changed");
  if (
    expectedPlan &&
    (identity.taskId !== expectedPlan.plan.binding.taskId ||
      identity.agentId !== expectedPlan.plan.binding.agentId ||
      !piAnalysisJobOwnerMatches(run, job, expectedPlan.plan.binding))
  )
    agentFail("source_changed");
  const method = parseAnalysisMethod(identity.method),
    input = inputRefOf(identity);
  if ((method.version === "2.0.0" || method.id === "welch-two-sample" || method.id === "ols-hc3") !== (identity.preparation !== undefined))
    agentFail("source_changed");
  if (kernelHash(input) !== kernelHash(ref.input)) agentFail("source_changed");
  verifyInputAndReads(runs, run, job, identity, input);
  if (expectedPlan) {
    if (
      expectedPlan.plan.planId !== ref.planId ||
      expectedPlan.digest !== ref.planDigest ||
      expectedPlan.approvalMessageId !== ref.approvalMessageId ||
      expectedPlan.request.artifactId !== input.artifactId ||
      expectedPlan.request.revisionId !== input.revisionId ||
      kernelHash(expectedPlan.request.method) !== kernelHash(method) ||
      kernelHash(expectedPlan.request.dataDictionary) !==
        kernelHash(identity.dataDictionary)
    )
      agentFail("source_changed");
    if (
      (method.version === "2.0.0" || method.id === "welch-two-sample" || method.id === "ols-hc3") &&
      kernelHash(expectedPlan.request.preparation) !==
        kernelHash(identity.preparation)
    )
      agentFail("source_changed");
  } else {
    const workflow = run.scope.workflow ?? agentFail("result_unproven");
    if (
      workflow.kind !== "analysis" ||
      workflow.config.backend === "export_only" ||
      kernelHash(parseAnalysisMethod(workflow.config.method)) !==
        kernelHash(method)
    )
      agentFail("result_unproven");
    const configuredPreparation = workflow.config.preparation;
    if (method.version === "2.0.0" || method.id === "welch-two-sample" || method.id === "ols-hc3") {
      const configured = parseAnalysisPreparationCommitment(configuredPreparation, method);
      const executed = parseAnalysisPreparationCommitment(identity.preparation, method);
      if (
        kernelHash(configured) !== kernelHash(executed) ||
        configured.sourceDigest !== input.digest
      )
        agentFail("source_changed");
    } else if (
      configuredPreparation !== undefined ||
      identity.preparation !== undefined
    ) {
      agentFail("source_changed");
    }
    const isolated = workflow.config.backend === "isolated_python";
    const commonSample = method.id === "ols-hc3" && identity.preparation ? olsCommonSampleRule(parseAnalysisPreparationCommitment(identity.preparation, method)) : undefined;
    const codeMatches = isolated && workflow.config.execution !== undefined
        ? kernelBytesHash(approvedAnalysisCode(
            method,
            workflow.config.execution as
              | { kind: "python" | "notebook"; source: string; digest: string }
              | undefined,
            commonSample,
          )) === identity.codeDigest
        : analysisGeneratedCodeDigestMatches(method, identity.codeDigest, isolated, commonSample);
    if (
      !codeMatches ||
      kernelHash(workflow.config.dataDictionary) !==
        kernelHash(identity.dataDictionary)
    )
      agentFail("result_unproven");
  }
  if (
    ref.sourceKind === "pi-analysis-job" &&
    ref.output.candidateId !== `analysis-file:${ref.planId}:${ref.output.name}`
  )
    agentFail("source_changed");
  const out = outputTextAndCandidate(
    runs,
    run,
    job,
    manifest,
    outcome,
    ref.output.name,
    ref.output.candidateId,
  );
  if (ref.output.digest !== out.digest || ref.output.bytes !== out.bytes)
    agentFail("source_changed");
  const stats = parseResultsStatisticsFromText(out.text, method.id === "ols-hc3");
  let olsSampleFlowNote: string | undefined;
  if (method.id === "welch-two-sample") {
    const workflow = run.scope.workflow;
    if (workflow?.kind !== "analysis" || workflow.config.backend !== "isolated_python" || workflow.config.execution !== undefined || ref.sourceKind !== "analysis-job" || !["sestina-windows-lpac/1.0.0", "sestina-linux-single-process/1.0.0"].includes(identity.backend) || identity.environment.runtime !== "python" || identity.environment.dependencies !== "standard_library_only") agentFail("result_unproven");
    const source = runs.workflowMaterial(run.id, input.artifactId), format = String(workflow.config.format);
    const snapshot = executionSnapshot(source, format);
    if (kernelBytesHash(snapshot) !== identity.inputSnapshotDigest) agentFail("source_changed");
    const preparation = previewAnalysisPreparationSource(source, { artifactId: input.artifactId, revisionId: input.revisionId, format, method });
    if (preparation.prepared?.status !== "ready" || preparation.confirmationDigest !== (identity.preparation as { confirmationDigest?: string } | undefined)?.confirmationDigest || preparation.preparedSnapshotDigest !== (identity.preparation as { snapshotDigest?: string } | undefined)?.snapshotDigest) agentFail("source_changed");
    let expected: ReturnType<typeof computeAnalysisStatistics>;
    try { expected = computeAnalysisStatistics(parseAnalysisDataset(snapshot, format, method), method); }
    catch { return agentFail("result_unproven"); }
    if (!analysisStatisticsMatch(stats, expected, method)) agentFail("result_unproven");
  }
  if (method.id === "ols-hc3") {
    const workflow = run.scope.workflow;
    if (workflow?.kind !== "analysis" || workflow.config.backend !== "isolated_python" || workflow.config.execution !== undefined || ref.sourceKind !== "analysis-job" || !["sestina-windows-lpac/1.0.0", "sestina-linux-single-process/1.0.0"].includes(identity.backend) || identity.environment.runtime !== "python" || identity.environment.dependencies !== "standard_library_only") agentFail("result_unproven");
    const source = runs.workflowMaterial(run.id, input.artifactId), format = String(workflow.config.format), snapshot = executionSnapshot(source, format);
    if (kernelBytesHash(snapshot) !== identity.inputSnapshotDigest) agentFail("source_changed");
    const preparation = previewAnalysisPreparationForCommitment(source, { artifactId: input.artifactId, revisionId: input.revisionId, format, method }, identity.preparation);
    if (preparation.prepared?.status !== "ready" || preparation.confirmationDigest !== (identity.preparation as { confirmationDigest?: string } | undefined)?.confirmationDigest || preparation.preparedSnapshotDigest !== (identity.preparation as { snapshotDigest?: string } | undefined)?.snapshotDigest) agentFail("source_changed");
    if (identity.preparation?.version === "2.0.0") {
      const flow = preparation.prepared.ols ?? agentFail("result_unproven");
      if (!Number.isSafeInteger(flow.originalValidRows) || !Number.isSafeInteger(flow.commonExcludedRows)) agentFail("result_unproven");
      olsSampleFlowNote = `共同样本准备 / Common sample: 原始记录 / input=${flow.originalRecords}；模型自身缺失排除 / own missing excluded=${flow.jointExcludedRows}；模型原完整案例 / original complete=${flow.originalValidRows}；共同样本新增排除 / additional common-sample excluded=${flow.commonExcludedRows}；最终使用 / used=${flow.validRows}。`;
    }
    let expected: ReturnType<typeof computeOlsAnalysisResult>;
    try { expected = computeOlsAnalysisResult(snapshot, format, method, olsCommonSampleRule(parseAnalysisPreparationCommitment(identity.preparation, method))); }
    catch { return agentFail("result_unproven"); }
    if (!analysisStatisticsMatch(stats, expected, method)) agentFail("result_unproven");
  }
  const fixedStatistics = identity.backend === "sestina-fixed-statistics/1.0.0";
  const completed =
    outcome.status === "completed" &&
    manifest.status === "completed" &&
    (fixedStatistics ? manifest.exitCode === null : manifest.exitCode === 0) &&
    stats.unprocessedRows === 0;
  const partial =
    outcome.status === "failed" &&
    manifest.status === "failed" &&
    stats.processedRows > 0 &&
    stats.unprocessedRows > 0;
  if (!completed && !partial) agentFail("result_unproven");
  if (
    outcome.statistics !== null &&
    outcome.statistics !== undefined &&
    kernelHash(outcome.statistics) !== kernelHash(stats)
  )
    agentFail("source_changed");
  if (
    outcome.outputText !== null &&
    outcome.outputText !== undefined &&
    ref.output.name === "statistics.json" &&
    outcome.outputText !== out.text
  )
    agentFail("source_changed");
  const dictionaryRaw = identity.dataDictionary;
  const dictionary = kernelRecord(
    dictionaryRaw,
    dictionaryRaw &&
      typeof dictionaryRaw === "object" &&
      !Array.isArray(dictionaryRaw)
      ? Object.keys(dictionaryRaw)
      : [],
  );
  for (const [key, value] of Object.entries(dictionary)) {
    kernelText(key, 128);
    kernelText(value, 2048);
  }
  const unfinishedTaskStates = runs.repository
    .records(run.id, "task")
    .filter((task) => task.payload.state !== "completed")
    .map((task) => {
      const state = task.payload.state;
      return `${task.id}:${typeof state === "string" ? state : "unknown"}`;
    });
  const parentRunNotes =
    run.status === "completed"
      ? []
      : [
          `父运行尚未完成；仅本项输出已独立核验。Parent Run is not complete: status=${run.status}; lastError=${run.lastError ?? "unknown"}. 本输出覆盖 / This independently verified output covers ${stats.processedRows}/${stats.inputRows} input rows; ${stats.unprocessedRows} rows remain unprocessed in this output.`,
          `父运行其余工作尚未证明完成。Other parent Run work is not proven complete. 已记录的未完成任务状态 / Recorded non-completed task states: ${unfinishedTaskStates.length ? unfinishedTaskStates.join(", ") : "未记录；其余范围未知 / none recorded; remaining scope unknown"}.`,
        ];
  const notes = partial
    ? [
        ...manifest.unfinishedSteps,
        ...(typeof outcome.reason === "string" ? [outcome.reason] : []),
        ...parentRunNotes,
      ]
    : [
        ...(olsSampleFlowNote ? [olsSampleFlowNote] : []),
        method.id === "ols-hc3"
          ? "本项 OLS＋HC3 执行已完成；Student-t 残差自由度推断是近似。独立性是研究者判断，HC3 不能解决相关观测或因果识别。OLS with HC3 completed; Student-t inference with residual degrees of freedom is approximate. Independence is a researcher judgment; HC3 does not correct dependent observations or identify causal effects."
        : method.id === "welch-two-sample"
          ? "本项执行已完成；独立性是研究者判断。计算结果不证明代表性、实际意义或因果关系。Execution completed; independence is a researcher judgment. The calculation does not establish representativeness, practical importance, or causation."
          : "本项执行已完成；描述统计不证明科学解释或总体代表性。Execution completed; descriptive statistics do not establish scientific validity or representativeness.",
        ...parentRunNotes,
      ];
  return parseResultsSourceProjection({
    sourceId: resultsSourceId(ref),
    ref,
    status: completed ? "completed" : "partial",
    method,
    ...(method.version === "2.0.0" || method.id === "welch-two-sample" || method.id === "ols-hc3" ? { preparationCommitment: identity.preparation } : {}),
    dataDictionary: dictionary,
    statistics: stats,
    coverage: {
      inputRows: stats.inputRows,
      processedRows: stats.processedRows,
      unprocessedRows: stats.unprocessedRows,
    },
    notes,
  });
}
function parseResultsStatisticsFromText(text: string, isOls: boolean) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return agentFail("result_unproven");
  }
  // Import kept at the module boundary to ensure only this fixed schema is accepted.
  return isOls ? parseResultsOlsStatistics(value) : parseResultsStatistics(value);
}
import { parseResultsStatistics, parseResultsOlsStatistics } from "@sestina/research";

/** Every relation is re-derived from the managed, authorized source positions;
 * no record list is included in the returned comparison object. */
function verifiedOlsComparison(
  runs: KernelRuns,
  sources: [ResultsSourceProjection, ResultsSourceProjection],
  labels: [string, string],
) {
  const samples = sources.map((source) => {
    if (source.method.id !== "ols-hc3") agentFail("unsupported_schema");
    const run = runs.read(source.ref.runId);
    const { job, manifest } = checkedJob(runs, run, source.ref.jobAttemptId,
      source.ref.sourceKind === "pi-analysis-job" ? planFor(runs, run.id, String(source.ref.planId)) : undefined);
    const proof = verifyOlsSourceSnapshot(runs, run, job, manifest.identity, run.scope) as unknown as {
      prepared?: { status: string; ols?: { completeRows: { sourceRecord: number }[] } } | null;
    };
    if (proof.prepared?.status !== "ready" || !proof.prepared.ols || !Array.isArray(proof.prepared.ols.completeRows)) agentFail("result_unproven");
    if (run.scope.workflow?.kind !== "analysis") agentFail("result_unproven");
    return { identity: { ...source.ref.input, inputSnapshotDigest: source.ref.inputSnapshotDigest, format: String(run.scope.workflow.config.format) },
      records: proof.prepared.ols.completeRows.map(row => row.sourceRecord), n: (source.statistics as AnalysisOlsResult).ols.n };
  });
  const first = samples[0] ?? agentFail("result_unproven"), second = samples[1] ?? agentFail("result_unproven");
  const relation = compareOlsSampleRecords(first.identity, second.identity, first.records, second.records, first.n, second.n);
  return buildOlsComparison(sources, labels, relation);
}

function projectionForOutput(
  runs: KernelRuns,
  run: AgentRun,
  job: AgentRecord,
  sourceKind: ResultsSourceRef["sourceKind"],
  name: "statistics.json" | "result.json",
  candidateId: string,
  plan?: ReturnType<typeof planFor>,
) {
  const checked = checkedJob(runs, run, job.id, plan),
    identity = checked.manifest.identity;
  const input = inputRefOf(identity);
  const reference: ResultsSourceRef = parseResultsSourceRef({
    schemaVersion: "1.0.0",
    sourceKind,
    projectId: run.projectId,
    runId: run.id,
    jobAttemptId: job.id,
    ownerTaskId: identity.taskId,
    ownerAgentId: identity.agentId,
    goalRevision: job.goalRevision,
    grantRevision: job.grantRevision,
    executionIdentity: checked.manifest.executionIdentity,
    manifestDigest: kernelHash(checked.manifest),
    inputSnapshotDigest: identity.inputSnapshotDigest,
    methodDigest: kernelHash(identity.method),
    input,
    output: { candidateId, name, digest: "0".repeat(64), bytes: 0 },
    ...(plan
      ? {
          planId: plan.plan.planId,
          planDigest: plan.digest,
          approvalMessageId: plan.approvalMessageId,
        }
      : {}),
  });
  const out = outputTextAndCandidate(
    runs,
    run,
    job,
    checked.manifest,
    checked.outcome,
    name,
    candidateId,
  );
  const ref = parseResultsSourceRef({
    ...reference,
    output: { candidateId, name, digest: out.digest, bytes: out.bytes },
  });
  return verifySource(runs, ref);
}
function sourceProjections(runs: KernelRuns): ResultsSourceProjection[] {
  const result: ResultsSourceProjection[] = [];
  for (const run of runs.list()) {
    if (
      run.forgotten ||
      !(usableResultRunStatuses as readonly string[]).includes(run.status)
    )
      continue;
    const jobs = runs.repository
      .records(run.id, "attempt")
      .filter(
        (a) =>
          a.kind === "attempt" &&
          a.payload.type === "tool" &&
          a.payload.state === "settled" &&
          (a.payload.input as { name?: string } | null)?.name ===
            "analysis_job",
      );
    if (run.scope.workflow?.kind === "analysis") {
      for (const job of jobs)
        for (const c of runs.repository.records(run.id, "candidate")) {
          if (
            !(outputNames as readonly string[]).includes(String(c.payload.name))
          )
            continue;
          try {
            result.push(
              projectionForOutput(
                runs,
                run,
                job,
                "analysis-job",
                c.payload.name as "statistics.json" | "result.json",
                c.id,
              ),
            );
          } catch {
            /* unavailable outputs stay out of the selectable list */
          }
        }
    }
    if (run.scope.host?.product === "pi-cli" || run.scope.managedPi) {
      for (const item of runs.analysisPlans(run.id)) {
        if (!item.approved || !item.approval) continue;
        const plan = planFor(runs, run.id, item.plan.planId),
          job = jobs.find((a) => a.id === item.execution.attemptId);
        if (!job) continue;
        for (const c of runs.repository.records(run.id, "candidate")) {
          if (
            !(outputNames as readonly string[]).includes(String(c.payload.name))
          )
            continue;
          try {
            result.push(
              projectionForOutput(
                runs,
                run,
                job,
                "pi-analysis-job",
                c.payload.name as "statistics.json" | "result.json",
                c.id,
                plan,
              ),
            );
          } catch {
            /* failed, stale, or unsupported artifacts are not results */
          }
        }
      }
    }
  }
  const unique = new Map(result.map((s) => [s.sourceId, s]));
  return [...unique.values()];
}
export function resolveResultsSource(runs: KernelRuns, ref: unknown) {
  return verifySource(runs, ref);
}
export function verifyResultsScope(runs: KernelRuns, workflow: unknown) {
  const w = kernelRecord(workflow, [
    "schemaVersion",
    "kind",
    "revision",
    "config",
  ]);
  if (w.kind === "results_draft") {
    const config = parseResultsDraftConfig(w.config);
    const actual = verifySource(
      runs,
      (config.selectedSources[0] ?? agentFail("result_unproven")).ref,
    );
    const selected = config.selectedSources[0] ?? agentFail("result_unproven");
    if (
      kernelHash(actual) !== selected.projectionDigest ||
      kernelHash(actual) !== kernelHash(selected.projection)
    )
      agentFail("source_changed");
  } else if (w.kind === "opinion_reply") {
    // `opinion_reply` is a complete workflow config here. `kernelRecord`
    // rejects unknown properties, so accepting only `selectedResults` would
    // reject every real reply workflow before its selected results can be
    // verified. parseWorkflowInput has already validated the full shape.
    const config = kernelRecord(w.config, [
      "roundCandidateId",
      "draftCandidateId",
      "matrix",
      "scope",
      "authorReasons",
      "evidenceRefs",
      "materialRefs",
      "items",
      "selectedResults",
      "confirmed",
    ]);
    if (Array.isArray(config.selectedResults) && config.selectedResults.length)
      verifySelectedResultSources(runs, config.selectedResults);
  } else if (w.kind === "manuscript_draft") {
    const config = parseManuscriptDraftConfig(w.config);
    for (const selected of config.selectedResults) {
      const actual = verifySource(runs, selected.ref);
      if (selected.sourceId !== resultsSourceId(selected.ref) ||
          kernelHash(actual) !== selected.projectionDigest ||
          kernelHash(actual) !== kernelHash(selected.projection)) agentFail("source_changed");
    }
  }
}
export function readResultSource(
  runs: KernelRuns,
  fence: AgentFence,
  sourceId: string,
  offset: number,
  limit: number,
) {
  const run = runs.assertFence(fence),
    scope = runs.scopeFor(fence),
    workflow = run.scope.workflow;
  if (
    !workflow || !["results_draft", "opinion_reply", "manuscript_draft"].includes(workflow.kind) ||
    !scope.tools.includes("read_result")
  )
    agentFail("permission_denied");
  kernelSha(sourceId);
  agentInt(offset);
  agentInt(limit, pageLimit);
  if (limit < 1) agentFail("invalid_record");
  const selectedSources = workflow.kind === "results_draft"
      ? parseResultsDraftConfig(workflow.config).selectedSources
      : workflow.kind === "opinion_reply"
        ? workflow.config.selectedResults as ResultsSelectedSource[]
        : parseManuscriptDraftConfig(workflow.config).selectedResults,
    selected = selectedSources.find((s) => s.sourceId === sourceId) ?? agentFail("permission_denied"),
    projection = verifySource(runs, selected.ref);
  if (kernelHash(projection) !== selected.projectionDigest || kernelHash(projection) !== kernelHash(selected.projection)) agentFail("source_changed");
  const text = JSON.stringify(projection);
  if (offset > text.length) agentFail("invalid_record");
  const end = Math.min(text.length, offset + limit);
  return {
    sourceId,
    offset,
    text: text.slice(offset, end),
    nextOffset: end < text.length ? end : null,
    identity: selected.ref,
  };
}
function sourceReadRanges(
  runs: KernelRuns,
  fence: AgentFence,
  projections: ResultsSourceProjection[],
) {
  const configSources = new Map(
      projections.map((source) => [source.sourceId, JSON.stringify(source)]),
    ),
    ranges = new Map<string, { start: number; end: number }[]>();
  for (const attempt of runs.repository.records(fence.runId, "attempt")) {
    if (
      attempt.actorKind !== "runtime" ||
      attempt.projectId !== runs.projectId ||
      attempt.runId !== fence.runId ||
      attempt.runEpoch !== fence.runEpoch ||
      attempt.goalRevision !== fence.goalRevision ||
      attempt.grantRevision !== fence.grantRevision ||
      attempt.taskId !== fence.taskId ||
      attempt.agentId !== fence.agentId ||
      attempt.payload.type !== "tool" ||
      !["settled", "response_received"].includes(String(attempt.payload.state))
    )
      continue;
    try {
      const input = kernelRecord(attempt.payload.input, ["name", "arguments"]);
      if (input.name !== "read_result") continue;
      const args = kernelRecord(input.arguments, [
          "sourceId",
          "offset",
          "limit",
        ]),
        id = String(args.sourceId),
        expected = configSources.get(id);
      if (!expected) continue;
      const reserved = attempt.payload.sources;
      if (
        !Array.isArray(reserved) ||
        reserved.length !== 1 ||
        kernelHash(reserved[0]) !==
          kernelHash(
            (
              projections.find((s) => s.sourceId === id) ??
              agentFail("result_unproven")
            ).ref,
          )
      )
        continue;
      const observation = kernelRecord(attempt.payload.result, [
          "text",
          "sources",
          "sourceKey",
          "progressKey",
        ]),
        page = kernelRecord(JSON.parse(String(observation.text)), [
          "sourceId",
          "offset",
          "text",
          "nextOffset",
          "identity",
        ]),
        projection =
          projections.find((s) => s.sourceId === id) ??
          agentFail("result_unproven");
      const offset = Number(args.offset),
        limit = Number(args.limit),
        pageText = String(page.text),
        end = Math.min(expected.length, offset + limit);
      if (
        Number.isSafeInteger(offset) &&
        offset >= 0 &&
        Number.isSafeInteger(limit) &&
        limit > 0 &&
        limit <= pageLimit &&
        page.sourceId === id &&
        observation.sourceKey === id &&
        page.offset === offset &&
        pageText === expected.slice(offset, end) &&
        page.nextOffset === (end < expected.length ? end : null) &&
        kernelHash(page.identity) === kernelHash(projection.ref) &&
        Array.isArray(observation.sources) &&
        observation.sources.length === 1 &&
        kernelHash(observation.sources[0]) === kernelHash(projection.ref)
      )
        ranges.set(id, [...(ranges.get(id) ?? []), { start: offset, end }]);
    } catch {
      /* invalid reads are not evidence of reading */
    }
  }
  return { configSources, ranges };
}

/**
 * Rebuild selected result projections from their exact execution references.
 * Callers must never treat a client supplied projection as evidence by itself.
 */
export function verifySelectedResultSources(
  runs: KernelRuns,
  input: unknown,
) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 16)
    agentFail("invalid_record");
  const selectedSources = input.map((raw) => {
    const selected = kernelRecord(raw, [
      "sourceId",
      "ref",
      "projection",
      "projectionDigest",
    ]);
    const ref = parseResultsSourceRef(selected.ref),
      projection = parseResultsSourceProjection(selected.projection);
    kernelSha(selected.projectionDigest);
    if (
      selected.sourceId !== resultsSourceId(ref) ||
      projection.sourceId !== selected.sourceId ||
      kernelHash(projection.ref) !== kernelHash(ref)
    )
      agentFail("result_unproven");
    const actual = verifySource(runs, ref);
    if (
      kernelHash(actual) !== selected.projectionDigest ||
      kernelHash(actual) !== kernelHash(projection)
    )
      agentFail("source_changed");
    return {
      sourceId: selected.sourceId,
      ref,
      projection: actual,
      projectionDigest: kernelHash(actual),
    };
  });
  if (new Set(selectedSources.map((source) => source.sourceId)).size !== selectedSources.length)
    agentFail("invalid_record");
  return selectedSources;
}

/**
 * Opinion replies can cite actual analysis outputs only after their complete
 * selected projections have been read through this Run's read_result records.
 */
export function verifyOpinionReplyResultReads(
  runs: KernelRuns,
  fence: AgentFence,
  selectedInput: unknown,
) {
  const run = runs.assertFence(fence),
    workflow = run.scope.workflow;
  if (
    workflow?.kind !== "opinion_reply" ||
    !runs.scopeFor(fence).tools.includes("read_result")
  )
    agentFail("permission_denied");
  const selectedSources = verifySelectedResultSources(runs, selectedInput),
    projections = selectedSources.map((source) => source.projection),
    read = sourceReadRanges(runs, fence, projections);
  for (const projection of projections) {
    const total = read.configSources.get(projection.sourceId)?.length ??
        agentFail("result_unproven"),
      cover = merged(read.ranges.get(projection.sourceId) ?? []);
    if (
      cover.length !== 1 ||
      (cover[0] ?? agentFail("result_unproven")).start !== 0 ||
      (cover[0] ?? agentFail("result_unproven")).end !== total
    )
      agentFail("source_not_fully_read");
  }
  return selectedSources;
}

/** A manuscript candidate may use only the exact selected, frozen result
 * projections, and only after this Run read every selected projection. */
export function verifyManuscriptDraftResultReads(runs: KernelRuns, fence: AgentFence) {
  const run = runs.assertFence(fence), workflow = run.scope.workflow;
  if (workflow?.kind !== "manuscript_draft") agentFail("permission_denied");
  const config = parseManuscriptDraftConfig(workflow.config),
    scope = runs.scopeFor(fence);
  if (config.selectedResults.length > 0 && !scope.tools.includes("read_result")) agentFail("permission_denied");
  const selectedSources = config.selectedResults.map((selected) => {
      const projection = verifySource(runs, selected.ref);
      if (selected.sourceId !== resultsSourceId(selected.ref) || kernelHash(projection) !== selected.projectionDigest || kernelHash(projection) !== kernelHash(selected.projection)) agentFail("source_changed");
      return { sourceId: selected.sourceId, ref: selected.ref, projection, projectionDigest: kernelHash(projection) };
    });
  if (!selectedSources.length) return selectedSources;
  const read = sourceReadRanges(runs, fence, selectedSources.map((source) => source.projection));
  for (const source of selectedSources) {
    const total = read.configSources.get(source.sourceId)?.length ?? agentFail("result_unproven"),
      cover = merged(read.ranges.get(source.sourceId) ?? []);
    if (cover.length !== 1 || (cover[0] ?? agentFail("result_unproven")).start !== 0 || (cover[0] ?? agentFail("result_unproven")).end !== total) agentFail("source_not_fully_read");
  }
  return selectedSources;
}

export function normalizeResultsDraftResult(
  runs: KernelRuns,
  fence: AgentFence,
  text: string,
  _sources: unknown[],
) {
  void _sources;
  const run = runs.assertFence(fence),
    workflow = run.scope.workflow;
  if (workflow?.kind !== "results_draft") agentFail("permission_denied");
  const config = parseResultsDraftConfig(workflow.config),
    projections = config.selectedSources.map((s) => verifySource(runs, s.ref));
  projections.forEach((projection, i) => {
    const selected = config.selectedSources[i] ?? agentFail("result_unproven");
    if (
      kernelHash(projection) !== selected.projectionDigest ||
      kernelHash(projection) !== kernelHash(selected.projection)
    )
      agentFail("source_changed");
  });
  const read = sourceReadRanges(runs, fence, projections);
  for (const source of projections) {
    const total = (
        read.configSources.get(source.sourceId) ?? agentFail("result_unproven")
      ).length,
      cover = merged(read.ranges.get(source.sourceId) ?? []);
    if (
      cover.length !== 1 ||
      (cover[0] ?? agentFail("result_unproven")).start !== 0 ||
      (cover[0] ?? agentFail("result_unproven")).end !== total
    )
      agentFail("source_not_fully_read");
  }
  const parsed = parseResultsDraftOutput(
    JSON.parse(text),
    workflow.revision,
    projections.map((s) => s.sourceId),
    config.bindingCatalog.map((b) => b.id),
  );
  const source = projections[0] ?? agentFail("result_unproven"),
    bindings = config.bindingCatalog,
    tableBindings = bindings;
  const tableText = resultsTableMarkdown(tableBindings, config.groups),
    tableBlock: ResultsTextBlock = {
      id: "results-table",
      kind: "table",
      text: tableText,
      modelText: tableText,
      selected: true,
      bindingIds: tableBindings.map((b) => b.id),
      sourceIds: [source.sourceId],
      bindingStatus: "verified",
      updateStatus: "current",
    };
  const blocks: ResultsTextBlock[] = [
    tableBlock,
    ...parsed.blocks.map((b) => {
      const textValue = renderResultsText(b.text, bindings),
        bindingStatus = b.unverifiedNumericClaims
          ? ("unverified" as const)
          : b.bindingIds.length
            ? ("verified" as const)
            : ("unverified" as const);
      return {
        id: b.id,
        kind: b.kind,
        text: textValue,
        modelText: b.text,
        selected: true,
        bindingIds: b.bindingIds,
        sourceIds: b.sourceIds,
        bindingStatus,
        updateStatus: "current" as const,
      };
    }),
  ];
  const identity = {
    projectId: run.projectId,
    runId: run.id,
    goalRevision: run.goalRevision,
    grantRevision: run.grantRevision,
    workflowRevision: workflow.revision,
    sourceIds: projections.map((s) => s.sourceId),
    configDigest: kernelHash(config),
  };
  const document: ResultsDocument = {
    format: "sestina-results-draft",
    schemaVersion: "1.0.0",
    projectId: run.projectId,
    runId: run.id,
    candidateId: "",
    resultDigest: kernelHash({ identity, blocks, sources: projections }),
    writingGoal: config.writingGoal,
    metrics: config.metrics,
    groups: config.groups,
    sources: projections,
    bindings,
    conditions: projections.map((s) => ({
      inputDigest: s.ref.input.digest,
      inputSnapshotDigest: s.ref.inputSnapshotDigest,
      methodDigest: s.ref.methodDigest,
      method: s.method,
      dataDictionary: s.dataDictionary,
      coverage: s.coverage,
    })),
    blocks,
    version: 1,
    previousDraftId: null,
  };
  return JSON.stringify({
    format: "sestina-workflow-result",
    schemaVersion: "1.0.0",
    identity,
    executionStatus: "completed",
    adoptionStatus: "not_adopted",
    result: document,
    resultDigest: kernelHash({ identity, document }),
  });
}

function parseDocument(input: unknown, runs: KernelRuns): ResultsDocument {
  const v = kernelRecord(input, [
    "format",
    "schemaVersion",
    "projectId",
    "runId",
    "candidateId",
    "resultDigest",
    "writingGoal",
    "metrics",
    "groups",
    "sources",
    "bindings",
    "conditions",
    "blocks",
    "version",
    "previousDraftId",
    "comparison",
    "authorStatementReview",
    "localDescriptive",
    "descriptiveLayout",
    "olsComparison",
    "comparisonBaseDraftId",
    "updateBlockIds",
    "saveInputHash",
  ]);
  if (
    v.format !== "sestina-results-draft" ||
    v.schemaVersion !== "1.0.0" ||
    v.projectId !== runs.projectId ||
    !Array.isArray(v.sources) ||
    v.sources.length < 1 ||
    v.sources.length > 16 ||
    !Array.isArray(v.metrics) ||
    !Array.isArray(v.groups) ||
    !Array.isArray(v.blocks)
  )
    agentFail("result_unproven");
  agentId(v.runId);
  kernelText(v.candidateId, 160);
  kernelText(v.writingGoal, 8192);
  agentInt(v.version, 10000);
  if (v.version < 1) agentFail("invalid_record");
  const storedDescriptive = v.localDescriptive === true && v.bindings === undefined && v.conditions === undefined;
  const sources = v.sources.map(raw => verifySource(runs, storedDescriptive ? raw : parseResultsSourceProjection(raw).ref));
  if (kernelHash(storedDescriptive ? sources.map(source => source.ref) : sources) !== kernelHash(v.sources))
    agentFail("source_changed");
  const metrics = v.metrics.map((m) => {
    if (!(RESULTS_METRICS as readonly unknown[]).includes(m))
      agentFail("invalid_record");
    return m as ResultMetricId;
  });
  if (metrics.some((metric) => sources.some((source) => !resultMetricSupported(source.method, metric)))) agentFail("unsupported_schema");
  const groups = v.groups.map((g) => {
    kernelText(g, 512);
    return g;
  });
  const localDescriptive = v.localDescriptive === true;
  if (v.localDescriptive !== undefined && (!localDescriptive || groups.length ||
      kernelHash(metrics) !== kernelHash(descriptiveMetrics) || v.olsComparison !== undefined))
    agentFail("result_unproven");
  const descriptiveLayout = v.descriptiveLayout;
  if (descriptiveLayout !== undefined && (!localDescriptive || descriptiveLayout !== "descriptive-records/1"))
    agentFail("unsupported_schema");
  const descriptiveTables = new Map(localDescriptive ? sources.map(source => [source.sourceId, descriptiveTable(source, descriptiveLayout)]) : []);
  const includeMissingGroup = Array.isArray(v.bindings) && v.bindings.some((raw) => Boolean(raw && typeof raw === "object" && !Array.isArray(raw) && (raw as Record<string, unknown>).groupKind === "missing"));
  const bindings = sources.flatMap((source) =>
    descriptiveTables.get(source.sourceId)?.bindings ?? buildResultsBindings(source, metrics, groups, includeMissingGroup),
  );
  if (!storedDescriptive && kernelHash(bindings) !== kernelHash(v.bindings))
    agentFail("result_unproven");
  const conditions = resultConditions(sources);
  if (!storedDescriptive && kernelHash(conditions) !== kernelHash(v.conditions))
    agentFail("result_unproven");
  let olsComparison: OlsComparisonTable | undefined;
  if (v.olsComparison !== undefined) {
    const raw = kernelRecord(v.olsComparison, ["type", "version", "columns", "sampleRelation", "rows"]);
    if (raw.type !== "ols-model-comparison" || raw.version !== "1.0.0" || !Array.isArray(raw.columns) || raw.columns.length !== 2) agentFail("result_unproven");
    const columns = raw.columns.map(value => kernelRecord(value, ["label", "sourceId", "modelId", "ref", "method"]));
    const selected = columns.map(column => sources.find(source => source.sourceId === column.sourceId) ?? agentFail("result_unproven")) as [ResultsSourceProjection, ResultsSourceProjection];
    const labels = columns.map(column => { kernelText(column.label, 256); return column.label; }) as [string, string];
    olsComparison = verifiedOlsComparison(runs, selected, labels);
    if (kernelHash(olsComparison) !== kernelHash(v.olsComparison)) agentFail("results_binding_changed");
  }
  const bindingIds = new Set(bindings.map((b) => b.id)),
    sourceIds = new Set(sources.map((s) => s.sourceId));
  const blocks = v.blocks.map((raw) => {
    let b = kernelRecord(raw, [
      "id",
      "kind",
      "text",
      "modelText",
      "selected",
      "bindingIds",
      "sourceIds",
      "bindingStatus",
      "updateStatus",
    ]);
    if (storedDescriptive && b.kind === "table") {
      if (b.text !== undefined || b.modelText !== undefined || b.bindingIds !== undefined || !Array.isArray(b.sourceIds) || b.sourceIds.length !== 1)
        agentFail("result_unproven");
      const sourceId: unknown = b.sourceIds[0];
      if (typeof sourceId !== "string") agentFail("result_unproven");
      const table = descriptiveTables.get(sourceId) ?? agentFail("result_unproven");
      b = { ...b, text: table.text, modelText: table.text, bindingIds: table.bindings.map(binding => binding.id) };
    }
    agentId(b.id);
    if (
      !["table", "observation", "interpretation", "limitations"].includes(
        String(b.kind),
      ) ||
      typeof b.selected !== "boolean" ||
      !["verified", "needs_calibration", "unverified"].includes(
        String(b.bindingStatus),
      ) ||
      ![
        "current",
        "replaceable",
        "review_required",
        "mapping_uncertain",
        "needs_new_result",
      ].includes(String(b.updateStatus))
    )
      agentFail("invalid_record");
    const emptyInterpretation = localDescriptive && b.id === descriptiveInterpretationId && b.kind === "interpretation";
    const limit = localDescriptive && b.kind === "table" ? sourceLimit : olsComparison ? 65536 : 32768;
    kernelText(b.text, limit, emptyInterpretation);
    kernelText(b.modelText, limit, emptyInterpretation);
    if (
      !Array.isArray(b.bindingIds) ||
      b.bindingIds.some((id) => !bindingIds.has(String(id))) ||
      !Array.isArray(b.sourceIds) ||
      !b.sourceIds.length ||
      b.sourceIds.some((id) => !sourceIds.has(String(id)))
    )
      agentFail("relation_mismatch");
    const blockBindings = bindings.filter((binding) =>
      (b.bindingIds as unknown[]).includes(binding.id),
    );
    if (
      blockBindings.some(
        (binding) => !(b.sourceIds as unknown[]).includes(binding.sourceId),
      )
    )
      agentFail("relation_mismatch");
    if (localDescriptive && b.kind === "table" && (b.bindingStatus !== "verified" || !b.selected))
      agentFail("results_binding_changed");
    if (b.bindingStatus === "verified") {
      if (b.kind === "table") {
        if (olsComparison) {
          const expectedIds = olsComparison.columns.map(column => column.sourceId);
          const expectedBindings = expectedIds.flatMap(id => bindings.filter(binding => binding.sourceId === id));
          if (kernelHash(b.sourceIds) !== kernelHash(expectedIds) || kernelHash(b.bindingIds) !== kernelHash(expectedBindings.map(binding => binding.id)) || b.text !== resultsOlsComparisonMarkdown(olsComparison) || b.modelText !== b.text) agentFail("results_binding_changed");
        } else {
          if ((b.sourceIds as unknown[]).length !== 1) agentFail("results_binding_changed");
          const tableSource = sources.find((source) => source.sourceId === (b.sourceIds as unknown[])[0]) ?? agentFail("relation_mismatch");
          const descriptive = descriptiveTables.get(tableSource.sourceId);
          if (descriptive && kernelHash(b.bindingIds) !== kernelHash(descriptive.bindings.map(binding => binding.id))) agentFail("results_binding_changed");
          const expected = descriptive?.text ?? resultsTableMarkdown(blockBindings, groups);
          const legacy = tableSource.method.id === "ols-hc3" ? resultsTableMarkdown(blockBindings, groups, "ols-legacy/1") : expected;
          const priorCompact = tableSource.method.id === "ols-hc3" ? resultsTableMarkdown(blockBindings, groups, "ols-compact/1") : expected;
          if (!blockBindings.length || blockBindings.some((binding) => binding.sourceId !== tableSource.sourceId) || (b.text !== expected && b.text !== legacy && b.text !== priorCompact) || b.modelText !== b.text) agentFail("results_binding_changed");
        }
      } else if (b.modelText.includes("{{result:")) {
        if (renderResultsText(b.modelText, blockBindings) !== b.text)
          agentFail("results_binding_changed");
      } else if (blockBindings.length) agentFail("results_binding_changed");
    }
    return b as unknown as ResultsTextBlock;
  });
  if (
    !blocks.some((b) => b.id === "results-table" && b.kind === "table") ||
    new Set(blocks.map((b) => b.id)).size !== blocks.length
  )
    agentFail("result_unproven");
  const updateBlockIds =
    v.updateBlockIds === undefined ? undefined : v.updateBlockIds;
  if (
    updateBlockIds !== undefined &&
    (!Array.isArray(updateBlockIds) ||
      updateBlockIds.length > 64 ||
      new Set(updateBlockIds).size !== updateBlockIds.length ||
      updateBlockIds.some((id) => !blocks.some((b) => b.id === id)))
  )
    agentFail("invalid_record");
  if (v.saveInputHash !== undefined) kernelSha(v.saveInputHash);
  if (v.comparisonBaseDraftId !== undefined && v.comparisonBaseDraftId !== null)
    kernelText(v.comparisonBaseDraftId, 160);
  if (
    (v.comparison === undefined) !== (v.comparisonBaseDraftId === undefined) ||
    (v.comparison === undefined) !== (updateBlockIds === undefined)
  )
    agentFail("result_unproven");
  let comparison = v.comparison as ResultsComparison | undefined;
  if (storedDescriptive && v.comparison !== undefined) {
    const raw = kernelRecord(v.comparison, ["comparisonId", "oldSource", "newSource", "tableJoin", "conditionDiffs", "metricDiffs", "tableStatus", "impacts", "updateChoices", "coherentBlockIds"]);
    if (raw.tableJoin !== true) agentFail("result_unproven");
    const oldSource = sources.find(source => source.sourceId === raw.oldSource) ?? agentFail("result_unproven");
    const newSource = sources.find(source => source.sourceId === raw.newSource) ?? agentFail("result_unproven");
    comparison = { ...raw, oldSource, newSource } as unknown as ResultsComparison;
  }
  let authorStatementReview: ResultsDocument["authorStatementReview"];
  if (v.authorStatementReview !== undefined) {
    const raw = kernelRecord(v.authorStatementReview, ["target", "decision", "reason"]);
    const decision = authorStatementDecision(raw.decision);
    kernelText(raw.reason, 4096);
    if (!localDescriptive || comparison?.tableJoin !== true || typeof v.previousDraftId !== "string")
      agentFail("result_unproven");
    const statement = blocks.find(block => block.id === descriptiveInterpretationId);
    const table = blocks.find(block => block.id === "results-table");
    const target = resultsVersion(raw.target);
    if (statement?.kind !== "interpretation" || !statement.selected || !statement.text.trim() ||
        statement.bindingStatus !== "unverified" || statement.updateStatus !== "current" || statement.bindingIds.length ||
        statement.modelText !== statement.text ||
        !table || !sameResultSourceIds(table, [comparison.newSource.sourceId]))
      agentFail("result_unproven");
    if (decision.kind === "old_only") {
      const baseline = new KernelMaterialsForRuns(runs).statementBaseline(target, v.previousDraftId);
      const pending = pendingTableJoinStatement(baseline);
      if (!pending || baseline.runId !== v.runId || baseline.candidateId !== v.candidateId ||
          pending.comparison.comparisonId !== comparison.comparisonId || pending.block.text !== statement.text ||
          !sameResultSourceIds(statement, pending.block.sourceIds)) agentFail("result_unproven");
    } else if (!sameResultSourceIds(statement, statementSources(decision, comparison, []).map(source => source.sourceId))) {
      agentFail("result_unproven");
    }
    authorStatementReview = { target, decision, reason: raw.reason };
  }
  const doc = {
    format: "sestina-results-draft" as const,
    schemaVersion: "1.0.0" as const,
    projectId: runs.projectId,
    runId: v.runId,
    candidateId: v.candidateId,
    resultDigest: String(v.resultDigest),
    writingGoal: v.writingGoal,
    metrics,
    groups,
    sources,
    bindings,
    conditions,
    blocks,
    version: v.version,
    previousDraftId: v.previousDraftId as string | null,
    ...(comparison !== undefined
      ? { comparison }
      : {}),
    ...(localDescriptive ? { localDescriptive: true as const } : {}),
    ...(descriptiveLayout ? { descriptiveLayout: "descriptive-records/1" as const } : {}),
    ...(authorStatementReview ? { authorStatementReview } : {}),
    ...(olsComparison ? { olsComparison } : {}),
    ...(v.comparisonBaseDraftId !== undefined
      ? { comparisonBaseDraftId: v.comparisonBaseDraftId }
      : {}),
    ...(updateBlockIds !== undefined
      ? { updateBlockIds: updateBlockIds as string[] }
      : {}),
    ...(v.saveInputHash !== undefined
      ? { saveInputHash: v.saveInputHash }
      : {}),
  };
  if (doc.previousDraftId !== null) kernelText(doc.previousDraftId, 160);
  return doc;
}
function renderMarkdown(doc: ResultsDocument) {
  const headings = {
    table: "## 结果表 / Results table",
    observation: "## 观察结果 / Observations",
    interpretation: "## 解释候选 / Proposed interpretation",
    limitations: "## 局限 / Limitations",
  };
  const bindingLabels = {
    verified: "受管数值与绑定输出一致 / Managed values match the bound output",
    needs_calibration:
      "用户文字保留，数值与语境待校准 / Author text retained; numerical context requires calibration",
    unverified:
      "自由量化主张或解释未核验 / Free quantitative claims or interpretations are unverified",
  };
  const updateLabels = {
    current: "所列绑定版本 / Listed bound version",
    replaceable: "可替换但尚未更新 / Replacement available; not updated",
    review_required:
      "需要作者复核；未选择内容保留原文 / Author review required; unselected text retained",
    mapping_uncertain: "对应关系待校准 / Mapping requires calibration",
    needs_new_result: "尚缺新分析结果 / New analysis result required",
  };
  const blocks = doc.blocks
    .filter((block) => block.selected && !(doc.localDescriptive && block.id === descriptiveInterpretationId && !block.text.trim()))
    .map((block) => {
      const sources = block.sourceIds.map(
        (id) =>
          doc.sources.find((source) => source.sourceId === id) ??
          agentFail("result_unproven"),
      );
      const basis = sources
        .map(
          (source) =>
            `Run ${source.ref.runId}; ${source.ref.output.name}; ${source.ref.output.digest}`,
        )
        .join(" | ");
      const state = `${bindingLabels[block.bindingStatus]}; ${updateLabels[block.updateStatus]}`;
      const heading = doc.localDescriptive && block.id === descriptiveInterpretationId
        ? "## 作者说明 / Author interpretation" : headings[block.kind];
      const review = block.id === descriptiveInterpretationId ? doc.authorStatementReview : undefined;
      const scope = review?.decision.kind === "comparison"
        ? `两版比较 / Comparison · ${review.decision.group.group ?? "缺失分组 / Missing group"}`
        : review?.decision.kind === "old_only"
          ? block.sourceIds.length > 1 ? "保留原句原范围 / Retains the original scope" : "仅描述旧版 / Describes the old result only"
          : "描述新版 / Describes the new result";
      const authorBasis = review ? `\n> 作者判断 / Author judgment · ${scope}\n> 作者依据 / Author rationale\n> ${review.reason.replaceAll(/\r\n|\r|\n/g, "\n> ")}` : "";
      return `${heading}\n\n> ${state}\n> 依据 / Basis: ${basis}${authorBasis}\n\n${block.text}`;
    })
    .join("\n\n");
  const refs = doc.sources
    .map((source) => {
      const ref = source.ref;
      const preparation = source.method.version === "2.0.0" || source.method.id === "welch-two-sample" || source.method.id === "ols-hc3" ? source.method.preparation : null;
      const simplePreparation = source.method.id !== "ols-hc3" && (source.method.version === "2.0.0" || source.method.id === "welch-two-sample") ? source.method.preparation : null;
      const commitment = source.preparationCommitment;
      const snapshotRef = preparation && commitment ? `; original file ${ref.input.originalDigest}; managed source ${ref.input.digest}; execution input snapshot ${ref.inputSnapshotDigest}; prepared snapshot ${commitment.snapshotDigest}; preparation confirmation ${commitment.confirmationDigest}` : "";
      const semantics = source.method.id === "ols-hc3"
        ? ` 准备 / Preparation: ${source.method.preparation.numericConversion}; 缺失标记 / Missing markers: ${JSON.stringify(source.method.preparation.missingMarkers)}; 逐字段含义与单位 / Field meanings and units: ${JSON.stringify(source.method.preparation.dictionary)}; 观察单位 / Observation unit: ${source.method.preparation.observationUnit ?? "未知 / unknown"}; 样本单位 / Sample unit: ${source.method.preparation.sampleUnit ?? "未知 / unknown"}.`
        : simplePreparation
        ? ` 准备版本 / Preparation: ${simplePreparation.version}; 数值转换 / Numeric conversion: ${simplePreparation.numericConversion}; 缺失标记 / Missing markers: ${JSON.stringify(simplePreparation.missingMarkers)}; 数值变量含义 / Value meaning: ${simplePreparation.dictionary.valueMeaning ?? "未知 / unknown"}; 单位 / Unit: ${simplePreparation.dictionary.unit ?? "未知 / unknown"}; 观察单位 / Observation unit: ${simplePreparation.dictionary.observationUnit ?? "未知 / unknown"}; 样本单位 / Sample unit: ${simplePreparation.dictionary.sampleUnit ?? "未知 / unknown"}.`
        : ` Dictionary: ${JSON.stringify(source.dataDictionary)}; Unit: unknown.`;
      const legacyDetails = preparation ? "" : ` 字典 / Dictionary: ${JSON.stringify(source.dataDictionary)}; 单位 / Unit: 未提供 / unknown.`;
      const preparationDetails = preparation ? semantics : legacyDetails;
      const welch = (source.statistics as AnalysisStatistics).welch;
      const welchDetails = source.method.id === "welch-two-sample" && welch
        ? `\n  比较方向 / Direction: ${source.method.comparison.comparisonGroup} − ${source.method.comparison.referenceGroup}; 双侧 / Two-sided; 95% confidence interval; null difference 0; algorithm ${source.method.algorithm}. 样本流 / Sample flow: ${JSON.stringify(welch.sampleFlow)}. 独立性为研究者判断 / Independence judgment: ${source.method.independence.rationale}` : "";
      const ols = source.method.id === "ols-hc3" ? (source.statistics as AnalysisOlsResult) : null;
      const olsDetails = ols && source.method.id === "ols-hc3" ? `\n  OLS with intercept; no weights; HC3 covariance; two-sided Student-t approximation with residual df n−k; 95% CI. ${commitment?.version === "2.0.0" ? `Used records: ${ols.ols.n}; total excluded: ${ols.excludedRows}` : `Complete cases: ${ols.ols.n}; jointly excluded: ${ols.excludedRows}`}; independence judgment: ${source.method.independence.rationale}. HC3 does not resolve dependent observations or causal identification.` : "";
      return `- ${ref.sourceKind}; Run ${ref.runId}; 作业 / Job ${ref.jobAttemptId}; 输出 / Output ${ref.output.name} (${ref.output.digest}); 输入 / Input ${ref.input.artifactId}/${ref.input.revisionId} (${ref.input.digest})${snapshotRef}; execution ${ref.executionIdentity}; method ${source.method.id}/${source.method.version} (${ref.methodDigest}); ${source.status}; coverage ${source.coverage.processedRows}/${source.coverage.inputRows} processed, ${source.coverage.unprocessedRows} unprocessed.\n  去重 / Duplicates: ${source.method.duplicates}; 缺失 / Missing: ${source.method.missing}; 变量 / Variables: ${JSON.stringify(source.method.variables)};${preparationDetails}${welchDetails}${olsDetails}\n  ${source.notes.join("; ")}`;
    })
    .join("\n");
  const v2 = doc.sources.some((source) => source.method.version === "2.0.0");
  const hasWelch = doc.sources.some((source) => source.method.id === "welch-two-sample");
  const hasOls = doc.sources.some((source) => source.method.id === "ols-hc3");
  const displayNotes = hasOls
    ? "系数以各自原始量纲显示；未知单位和不可估计原因保留。极小 p 可用对数刻度表示而非记为零；原始精度保存在受管绑定。 / Coefficients use their original units; unknown units and unavailable inference remain explicit. Extremely small p values may be represented on a log scale rather than as exact zero."
    : hasWelch
    ? "显示规则：计数保留整数；数值通常显示两位小数，极小的有序差值统计采用科学计数法，原始精度保存在受管绑定；未定义的统计量保留未知值和原因。 Display: counts remain integers; numeric statistics usually show two decimal places, with scientific notation for small contrast statistics; original precision remains in managed bindings and undefined metrics retain their reason."
    : v2
    ? "显示规则：计数保留整数；数值统计最多显示两位小数，原始精度保存在受管绑定；未定义的统计量保留未知值和原因。 Display: counts remain integers; numeric statistics are shown to at most two decimal places with original precision retained in managed bindings; undefined metrics remain unknown with their reason."
    : "显示规则：计数保留整数；总和与均值最多显示两位小数，原始精度保存在受管绑定。缺失为未知，不替换为零。 Display: integer counts; sums and means rounded to two decimal places, with original precision retained in managed bindings. Missing values remain unknown.";
  return `# Results / 结果\n\n${blocks}\n\n## 来源与运行依据 / Sources and execution provenance\n\n${refs}\n\n${displayNotes}\n\n数值及引用关系核验不证明科学解释、因果、显著性或总体代表性成立。 Numerical and reference checks do not establish scientific interpretation, causality, significance or population representativeness.\n`;
}
function projection(
  doc: ResultsDocument,
  draftId: string | null,
  runs: KernelRuns,
) {
  const materials = new KernelMaterialsForRuns(runs),
    { adopted, authorStatementReviewTarget } = materials.adopted(doc, draftId),
    comparisonState = materials.comparisonState(doc);
  const markdown = renderMarkdown(doc),
    previewHash = kernelHash({ doc, draftId, markdown });
  return {
    format: "sestina-results-draft" as const,
    schemaVersion: "1.0.0" as const,
    runId: doc.runId,
    candidateId: doc.candidateId,
    draftId,
    version: doc.version,
    previewHash,
    sources: doc.sources,
    sourceStates: materials.sourceStates(doc),
    conditions: doc.conditions,
    ...(doc.localDescriptive ? { localDescriptive: true as const } : {}),
    ...(doc.authorStatementReview ? { authorStatementReview: doc.authorStatementReview } : {}),
    ...(comparisonState?.priorAuthorStatementReview ? { priorAuthorStatementReview: comparisonState.priorAuthorStatementReview } : {}),
    ...(authorStatementReviewTarget ? { authorStatementReviewTarget } : {}),
    ...(doc.olsComparison ? { olsComparison: doc.olsComparison } : {}),
    ...(doc.comparison && comparisonState
      ? {
          comparison: doc.comparison,
          updateBlockIds: doc.updateBlockIds ?? [],
          comparisonTarget: comparisonState.target,
          baselineMarkdown: comparisonState.baselineMarkdown,
        }
      : {}),
    bindings: doc.bindings,
    blocks: doc.blocks,
    markdown,
    adopted,
  };
}
class KernelMaterialsForRuns {
  private readonly materials: KernelMaterials;
  constructor(private readonly runs: KernelRuns) {
    this.materials = new KernelMaterials(
      (runs as unknown as { db: StorageDatabase }).db,
      runs.projectId,
    );
  }
  candidateJson(candidateId: string) {
    const parsed = this.materials.candidate(candidateId).material.parsed;
    return json(this.materials.blob(parsed.digest, parsed.bytes).toString("utf8"));
  }
  statementBaseline(target: ReturnType<typeof resultsVersion>, draftId: string) {
    const material = this.materials.read(target).material;
    if (material.results?.draftCandidateId !== draftId) agentFail("result_unproven");
    const raw = this.candidateJson(draftId);
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || "authorStatementReview" in raw)
      agentFail("result_unproven");
    return parseDocument(raw, this.runs);
  }
  adopted(doc: ResultsDocument, draftId: string | null) {
    const list = this.materials.list();
    let authorStatementReviewTarget: { artifactId: string; revisionId: string } | undefined;
    const canReview = draftId !== null && pendingTableJoinStatement(doc) !== null;
    const adopted = list.artifacts.flatMap((artifact) =>
      artifact.revisions
        .filter(
          (revision) =>
            revision.managedMaterial?.results?.runId === doc.runId &&
            revision.managedMaterial.results.candidateId === doc.candidateId,
        )
        .map((revision) => {
          const target = { artifactId: artifact.id, revisionId: revision.id };
          const current = artifact.activeRevisionId === revision.id;
          if (canReview && current && !artifact.tombstone && revision.managedMaterial?.results?.draftCandidateId === draftId)
            authorStatementReviewTarget = target;
          return { ...target, current };
        }),
    );
    return { adopted, authorStatementReviewTarget };
  }
  comparisonState(doc: ResultsDocument) {
    if (!doc.comparison) return null;
    const record =
        this.runs.repository.record(
          doc.runId,
          "message",
          `results-comparison:${doc.comparison.comparisonId}`,
        ) ?? agentFail("stale_revision"),
      body = kernelRecord(json(record.payload.body), [
        "comparison",
        "comparisonDigest",
        "column",
        "newSourceRef",
        "target",
        "baseDraftId",
      ]),
      target = kernelRecord(body.target, ["artifactId", "revisionId"]) as {
        artifactId: string;
        revisionId: string;
      };
    agentId(target.artifactId);
    agentId(target.revisionId);
    if (
      record.actorKind !== "user" ||
      !comparisonRecordMatches(body, doc.comparison) ||
      body.baseDraftId !== doc.comparisonBaseDraftId
    )
      agentFail("stale_revision");
    const baselineTarget = doc.authorStatementReview?.target ?? target;
    const baseDraftId = doc.authorStatementReview ? doc.previousDraftId : body.baseDraftId;
    if (baselineTarget.artifactId !== target.artifactId) agentFail("stale_revision");
    const adopted = this.materials.read(baselineTarget).material,
      provenance = adopted.results;
    if (
      adopted.mode !== "text" ||
      provenance?.runId !== doc.runId ||
      provenance.candidateId !== doc.candidateId ||
      provenance.draftCandidateId !== baseDraftId
    )
      agentFail("stale_revision");
    const parsed = this.materials.candidate(provenance.draftCandidateId)
        .material.parsed,
      baselineDoc = parseDocument(
        json(this.materials.blob(parsed.digest, parsed.bytes).toString("utf8")),
        this.runs,
      ),
      baselineMarkdown = this.materials
        .blob(adopted.original.digest, adopted.original.bytes)
        .toString("utf8");
    if (
      baselineDoc.runId !== doc.runId ||
      baselineDoc.candidateId !== doc.candidateId ||
      adopted.original.digest !==
        kernelBytesHash(renderMarkdown(baselineDoc)) ||
      baselineMarkdown !== renderMarkdown(baselineDoc) ||
      kernelHash(provenance.sourceRefs) !==
        kernelHash(baselineDoc.sources.map((source) => source.ref))
    )
      agentFail("results_binding_changed");
    if (doc.authorStatementReview &&
        (baselineDoc.version + 1 !== doc.version || baselineDoc.comparison?.comparisonId !== doc.comparison.comparisonId))
      agentFail("stale_revision");
    const pending = pendingTableJoinStatement(doc);
    const priorStatement = baselineDoc.blocks.find(block => block.id === descriptiveInterpretationId);
    let priorAuthorStatementReview;
    if (pending && baselineDoc.authorStatementReview && priorStatement?.text === pending.block.text &&
        sameResultSourceIds(priorStatement, pending.block.sourceIds)) {
      const artifact = this.materials.registeredArtifact(baselineTarget.artifactId);
      const version = artifact.revisions.findIndex(revision => revision.id === baselineTarget.revisionId) + 1;
      if (!version) agentFail("result_unproven");
      priorAuthorStatementReview = { version: { ...baselineTarget, version }, review: baselineDoc.authorStatementReview };
    }
    return { target: baselineTarget, baselineMarkdown, ...(priorAuthorStatementReview ? { priorAuthorStatementReview } : {}) };
  }
  sourceStates(doc: ResultsDocument): ResultsSourceState[] {
    const artifacts = this.materials.list().artifacts,
      actual = sourceProjections(this.runs);
    return doc.sources.map((source) => {
      const artifact = artifacts.find(
          (item) => item.id === source.ref.input.artifactId,
        ),
        currentRevisionId = artifact?.activeRevisionId ?? null;
      const activeMaterial = artifact?.revisions.find(
        (revision) => revision.id === currentRevisionId,
      )?.managedMaterial;
      const inputContentMatches =
        activeMaterial?.parser === source.ref.input.parser &&
        activeMaterial.original.digest === source.ref.input.originalDigest &&
        activeMaterial.parsed.digest === source.ref.input.digest;
      const available =
        currentRevisionId === null
          ? []
          : actual.filter(
              (candidate) =>
                candidate.ref.input.artifactId ===
                  source.ref.input.artifactId &&
                candidate.ref.input.revisionId === currentRevisionId &&
                candidate.sourceId !== source.sourceId,
            );
      const pendingPlans =
        currentRevisionId === null
          ? []
          : this.runs.list().flatMap((run) => {
              if (run.forgotten) return [];
              return this.runs
                .analysisPlans(run.id)
                .filter(
                  (item) =>
                    item.current &&
                    item.plan.request.artifactId ===
                      source.ref.input.artifactId &&
                    item.plan.request.revisionId === currentRevisionId &&
                    kernelHash(item.plan.request.method) !==
                      source.ref.methodDigest &&
                    !actual.some(
                      (candidate) =>
                        candidate.ref.runId === run.id &&
                        candidate.ref.planId === item.plan.planId,
                    ),
                )
                .map((item) => ({
                  runId: run.id,
                  planId: item.plan.planId,
                  methodDigest: kernelHash(item.plan.request.method),
                  approved: item.approved,
                  executionState: item.execution.state,
                }));
            });
      const revisionChanged = currentRevisionId !== source.ref.input.revisionId;
      const inputChanged = !inputContentMatches;
      const status: ResultsSourceState["status"] = available.length
        ? "new_result_available"
        : inputChanged || pendingPlans.length
          ? "needs_new_result"
          : "current";
      const reason =
        status === "new_result_available"
          ? "已有该输入版本的真实执行结果；请明确选择并比较，不会自动替换。 / A validated execution exists for the current input revision; select and compare it explicitly."
          : status === "needs_new_result"
            ? inputChanged
              ? "输入材料当前版本已变化，尚无对应的已验证执行结果。 / The input material has a newer active revision without a validated execution result."
              : "已有不同方法的分析计划，但尚无对应的已验证执行结果。 / A different analysis method is planned, but no validated execution result exists yet."
            : revisionChanged
              ? "材料版本号已变化，但当前原始内容、解析内容及解析器与所绑定输入完全一致。 / The revision changed, but its original bytes, parsed content and parser exactly match the bound input."
              : "当前输入版本仍与所绑定结果一致。 / The bound result still matches the active input revision.";
      return {
        sourceId: source.sourceId,
        status,
        inputArtifactId: source.ref.input.artifactId,
        boundRevisionId: source.ref.input.revisionId,
        currentRevisionId,
        availableSourceIds: available.map((candidate) => candidate.sourceId),
        pendingPlans,
        reason,
      };
    });
  }
}
function olsMethodTemplate(source: ResultsSourceProjection, bindings: readonly ResultsNumericBinding[], escapeAdditionalMarkdown = false) {
  if (source.method.id !== "ols-hc3") return agentFail("invalid_record");
  const method = source.method;
  const clean = (text: string) => text.replace(escapeAdditionalMarkdown ? /[\\`*_{}[\]<>!$~#|+-]/g : /[\\`*_{}[\]<>]/g, "\\$&").replace(/\r?\n/g, " ");
  const field = (name: string) => { const dictionary = method.preparation.dictionary[name]; return `${clean(name)} (${clean(dictionary?.meaning ?? "未知 / unknown")}; ${clean(dictionary?.unit ?? "未知 / unknown")})`; };
  const sample = bindings.find(binding => binding.metric === "effectiveRows" && binding.termId === undefined) ?? agentFail("result_unproven");
  return `实际执行普通最小二乘回归 / Executed OLS: Y = ${field(method.variables.outcome)}；X = ${method.variables.predictors.map(field).join("、")}。固定截距、无权重；严格数值解析及所有所选变量的完整案例规则；重复记录保留。有效 n / complete cases = {{result:${sample.id}}}。HC3 稳健协方差，双侧检验与 95% 区间使用残差自由度 n−k 的 Student-t 近似。独立性由研究者判断：${clean(method.independence.rationale)}。HC3 不能解决相关观测或因果识别。`;
}
function olsComparisonMethodTemplate(source: ResultsSourceProjection, bindings: readonly ResultsNumericBinding[], label: string) {
  if (source.method.id !== "ols-hc3") agentFail("invalid_record");
  const clean = (text: string) => text.replace(/[\\`*_{}[\]<>!$~#|+-]/g, "\\$&").replace(/\r?\n/g, " ");
  const method = source.method;
  const markers = Object.entries(method.preparation.missingMarkers).map(([field, values]) => `${clean(field)}: ${values.map(clean).join(", ") || "无 / none"}`).join("；");
  const flow = source.notes.find(note => note.startsWith("共同样本准备 / Common sample:"));
  return `${clean(label)}：${olsMethodTemplate(source, bindings, true)} 观察单位 / observation unit: ${clean(method.preparation.observationUnit ?? "未知 / unknown")}；样本单位 / sample unit: ${clean(method.preparation.sampleUnit ?? "未知 / unknown")}；缺失标记 / missing markers: ${markers}。${flow ? ` ${clean(flow)}` : ""}`;
}

function getDoc(runs: KernelRuns, runId: string, candidateId: string) {
  const run = runs.read(runId);
  if (!run.forgotten && run.scope.workflow?.kind === "analysis" && candidateId.startsWith("local-results_")) {
    const pointer = runs.textRevisionDraft(runId, candidateId, "results-local-base") ?? agentFail("source_missing");
    const body = kernelRecord(json(pointer.payload.body), ["candidateId", "draftId"]);
    if (body.candidateId !== candidateId) agentFail("result_unproven");
    const doc = parseDocument(new KernelMaterialsForRuns(runs).candidateJson(String(body.draftId)), runs);
    const source = doc.sources.at(0) ?? agentFail("result_unproven");
    const producer = doc.localDescriptive ? localDescriptiveProducer
      : source.method.id === "welch-two-sample" ? "sestina-local-welch-results/1.0.0" : source.method.id === "ols-hc3" ? "sestina-local-ols-results/1.0.0" : null;
    const expectedDigest = doc.olsComparison
      ? kernelHash({ producer: "sestina-local-ols-comparison/1.0.0", sources: doc.sources, olsComparison: doc.olsComparison, blocks: doc.blocks })
      : kernelHash({ producer, source, blocks: doc.blocks });
    if (doc.runId !== runId || doc.candidateId !== candidateId || doc.sources.length !== (doc.olsComparison ? 2 : 1) || source.ref.runId !== runId || producer === null || doc.version !== 1 || doc.previousDraftId !== null || doc.comparison !== undefined || doc.saveInputHash !== undefined || doc.resultDigest !== expectedDigest) agentFail("result_unproven");
    return doc;
  }
  if (run.forgotten || run.scope.workflow?.kind !== "results_draft")
    agentFail("source_missing");
  const candidate =
    runs.repository.record(runId, "candidate", candidateId) ??
    agentFail("source_missing");
  if (
    candidate.payload.status !== "indexed" ||
    candidate.actorKind !== "runtime" ||
    !String(candidate.payload.name).toLowerCase().endsWith(".json")
  )
    agentFail("source_missing");
  const raw = kernelRecord(json(runs.candidateText(runId, candidateId)), [
    "format",
    "schemaVersion",
    "identity",
    "executionStatus",
    "adoptionStatus",
    "result",
    "resultDigest",
  ]);
  if (
    raw.format !== "sestina-workflow-result" ||
    raw.schemaVersion !== "1.0.0" ||
    raw.executionStatus !== "completed"
  )
    agentFail("result_unproven");
  const identity =
    raw.identity &&
    typeof raw.identity === "object" &&
    !Array.isArray(raw.identity)
      ? (raw.identity as Record<string, unknown>)
      : agentFail("result_unproven");
  if (identity.runId !== runId || identity.projectId !== runs.projectId)
    agentFail("source_changed");
  const result =
    raw.result && typeof raw.result === "object" && !Array.isArray(raw.result)
      ? { ...(raw.result as Record<string, unknown>), candidateId }
      : agentFail("result_unproven");
  const doc = parseDocument(result, runs);
  if (doc.runId !== runId || doc.candidateId !== candidateId)
    agentFail("source_changed");
  return doc;
}
export class KernelResults {
  readonly runs: KernelRuns;
  readonly materials: KernelMaterials;
  constructor(
    private readonly db: StorageDatabase,
    readonly projectId: string,
    runs?: KernelRuns,
  ) {
    this.runs = runs ?? new KernelRuns(db, projectId);
    this.materials = new KernelMaterials(db, projectId);
  }
  verifiedSource(ref: unknown) {
    return verifySource(this.runs, ref);
  }
  executionBackend(source: ResultsSourceProjection) {
    const actual = verifySource(this.runs, source.ref);
    const run = this.runs.read(actual.ref.runId);
    const plan = actual.ref.sourceKind === "pi-analysis-job"
      ? planFor(this.runs, run.id, String(actual.ref.planId))
      : undefined;
    return checkedJob(this.runs, run, actual.ref.jobAttemptId, plan).manifest.identity.backend;
  }
  private isLocalDescriptiveSource(source: ResultsSourceProjection) {
    if (source.method.id !== "descriptive-statistics" || source.method.version !== "2.0.0" ||
        source.status !== "completed" || source.coverage.unprocessedRows !== 0 ||
        source.ref.sourceKind !== "analysis-job" || source.ref.output.name !== "statistics.json") return false;
    const run = this.runs.read(source.ref.runId), workflow = run.scope.workflow;
    return run.status === "completed" && workflow?.kind === "analysis" && workflow.config.format === "csv" &&
      workflow.config.backend === "trusted_statistics" &&
      this.executionBackend(source) === "sestina-fixed-statistics/1.0.0" &&
      !!this.materials.read({ artifactId: source.ref.input.artifactId, revisionId: source.ref.input.revisionId }).material.tableJoin;
  }
  sources(input: unknown = {}) {
    kernelRecord(input, []);
    return withMaterialVerificationScope(this.db, this.projectId, () =>
      withMaterialVerificationMemo(this.db, this.projectId, "results-sources", () => this.sourcesInScope()));
  }
  private sourcesInScope() {
    const sources = sourceProjections(this.runs);
    const localDrafts: { runId: string; candidateId: string; draftId: string | null; sourceId: string; writingGoal: string; version: number }[] = [];
    const unavailableLocalDrafts: { runId: string; candidateId: string | null; reason: string }[] = [];
    for (const run of this.runs.list().filter(item => !item.forgotten && item.scope.workflow?.kind === "analysis")) {
      for (const record of this.runs.repository.records(run.id, "message").filter(item => item.actorKind === "user" && String(item.payload.messageId).startsWith("results-local-base:"))) {
        let candidateId: string | null = null;
        try {
          const body = kernelRecord(json(record.payload.body), ["candidateId", "draftId"]);
          agentId(body.candidateId);
          candidateId = body.candidateId;
          const doc = getDoc(this.runs, run.id, candidateId), saved = this.runs.textRevisionDraft(run.id, candidateId, "results");
          const draftId = saved ? (json(saved.payload.body) as { draftId: string }).draftId : null;
          const current = draftId ? parseDocument(new KernelMaterialsForRuns(this.runs).candidateJson(draftId), this.runs) : doc;
          localDrafts.push({ runId: run.id, candidateId, draftId, sourceId: doc.sources[0]?.sourceId ?? agentFail("result_unproven"), writingGoal: doc.writingGoal, version: current.version });
        } catch (error) {
          const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(error.code) ? error.code : "source_unavailable";
          unavailableLocalDrafts.push({ runId: run.id, candidateId, reason: code });
        }
      }
    }
    const localDescriptiveSourceIds = sources.filter(source => this.isLocalDescriptiveSource(source)).map(source => source.sourceId);
    return { sources, localDrafts, unavailableLocalDrafts, localDescriptiveSourceIds };
  }
  /** Explicit left/right source choices; this inspection never runs analysis. */
  previewOlsComparison(input: unknown) {
    const v = kernelRecord(input, ["leftRef", "rightRef", "leftLabel", "rightLabel"]);
    kernelText(v.leftLabel, 256); kernelText(v.rightLabel, 256);
    const sources: [ResultsSourceProjection, ResultsSourceProjection] = [verifySource(this.runs, v.leftRef), verifySource(this.runs, v.rightRef)];
    const comparison = verifiedOlsComparison(this.runs, sources, [v.leftLabel, v.rightLabel]);
    return { comparison, sources };
  }
  /** Local deterministic Results draft; both analyses already exist and are
   * reverified. This neither approves nor executes either analysis. */
  async createLocalOlsComparison(input: unknown) {
    const v = kernelRecord(input, ["requestId", "leftRef", "rightRef", "leftLabel", "rightLabel", "writingGoal"]);
    agentId(v.requestId); kernelText(v.writingGoal, 8192);
    const { comparison, sources } = this.previewOlsComparison({ leftRef: v.leftRef, rightRef: v.rightRef, leftLabel: v.leftLabel, rightLabel: v.rightLabel });
    const [left, right] = sources, runId = left.ref.runId;
    const candidateId = `local-results_${kernelHash({ runId, requestId: v.requestId }).slice(0, 32)}`;
    const existing = this.runs.textRevisionDraft(runId, candidateId, "results-local-base");
    if (existing) {
      const old = getDoc(this.runs, runId, candidateId);
      if (old.writingGoal !== v.writingGoal || kernelHash(old.olsComparison) !== kernelHash(comparison)) agentFail("idempotency_conflict");
      if (!this.runs.textRevisionDraft(runId, candidateId, "results")) return this.save({ runId, candidateId, requestId: `initial-${v.requestId}`, expectedDraftId: null, edits: old.blocks.map(block => ({ blockId: block.id, text: block.text })) });
      return this.read({ runId, candidateId });
    }
    const metrics: ResultMetricId[] = ["coefficient", "standardError", "ci95Lower", "ci95Upper", "pTwoSided", "effectiveRows", "rSquared", "adjustedRSquared"];
    const groups: string[] = [], bindings = sources.flatMap(source => buildResultsBindings(source, metrics, groups));
    const table = resultsOlsComparisonMarkdown(comparison);
    const methodBlock = (source: ResultsSourceProjection, label: string, side: "left" | "right"): ResultsTextBlock => {
      const own = bindings.filter(binding => binding.sourceId === source.sourceId), modelText = olsComparisonMethodTemplate(source, own, label);
      const modelBindings = own.filter(binding => binding.metric === "effectiveRows" && binding.termId === undefined);
      return { id: `ols-method-${side}`, kind: "observation", text: renderResultsText(modelText, modelBindings), modelText, selected: true, bindingIds: modelBindings.map(binding => binding.id), sourceIds: [source.sourceId], bindingStatus: "verified", updateStatus: "current" };
    };
    const cautious = "两列分别报告所选模型的条件关联；系数变化本身不证明因果、机制、稳健性或两系数显著不同。 / The two columns report conditional associations in the selected models; changes do not establish causation, mechanism, robustness or a significant difference between coefficients.";
    const blocks: ResultsTextBlock[] = [
      { id: "results-table", kind: "table", text: table, modelText: table, selected: true, bindingIds: bindings.map(binding => binding.id), sourceIds: sources.map(source => source.sourceId), bindingStatus: "verified", updateStatus: "current" },
      methodBlock(left, comparison.columns[0].label, "left"),
      methodBlock(right, comparison.columns[1].label, "right"),
      { id: "ols-comparison-limitations", kind: "limitations", text: cautious, modelText: cautious, selected: true, bindingIds: [], sourceIds: sources.map(source => source.sourceId), bindingStatus: "unverified", updateStatus: "current" },
    ];
    const conditions = sources.map(source => ({ inputDigest: source.ref.input.digest, inputSnapshotDigest: source.ref.inputSnapshotDigest, methodDigest: source.ref.methodDigest, method: source.method, dataDictionary: source.dataDictionary, coverage: source.coverage }));
    const doc: ResultsDocument = { format: "sestina-results-draft", schemaVersion: "1.0.0", projectId: this.projectId, runId, candidateId,
      resultDigest: kernelHash({ producer: "sestina-local-ols-comparison/1.0.0", sources, olsComparison: comparison, blocks }), writingGoal: v.writingGoal, metrics, groups, sources, bindings, conditions, blocks, version: 1, previousDraftId: null, olsComparison: comparison };
    parseDocument(doc, this.runs);
    const derived = [...new Set(sources.map(source => this.materials.read({ artifactId: source.ref.input.artifactId, revisionId: source.ref.input.revisionId }).material.candidateId))];
    const base = await this.materials.intake({ requestId: `results-local:${kernelHash({ runId, requestId: v.requestId })}`, name: "OLS 双模型本地结果候选.json", mode: "text", text: JSON.stringify(doc), derivedFromCandidateIds: derived });
    this.runs.saveTextRevisionDraft(runId, candidateId, base.id, null, v.requestId, "research-owner", [], "results-local-base");
    return this.save({ runId, candidateId, requestId: `initial-${v.requestId}`, expectedDraftId: null, edits: blocks.map(block => ({ blockId: block.id, text: block.text })) });
  }
  /** Fixed local templates over a verified supported output. No model,
   * execution, grant or canonical adoption is performed by this operation. */
  async createLocal(input: unknown) {
    const v = kernelRecord(input, ["requestId", "sourceRef", "writingGoal"]);
    agentId(v.requestId); kernelText(v.writingGoal, 8192);
    const source = verifySource(this.runs, parseResultsSourceRef(v.sourceRef));
    if (source.ref.sourceKind !== "analysis-job" || (source.method.id === "descriptive-statistics" && !this.isLocalDescriptiveSource(source))) agentFail("unsupported_schema");
    const runId = source.ref.runId, candidateId = `local-results_${kernelHash({ runId, requestId: v.requestId }).slice(0, 32)}`;
    const existing = this.runs.textRevisionDraft(runId, candidateId, "results-local-base");
    if (existing) {
      const old = getDoc(this.runs, runId, candidateId);
      if (old.writingGoal !== v.writingGoal || kernelHash(old.sources[0]?.ref) !== kernelHash(source.ref)) agentFail("idempotency_conflict");
      // A crash can happen after the immutable base pointer is committed but
      // before the first editable draft is recorded. Resume the same request
      // using the frozen base, never invent a new source or repeat analysis.
      if (!this.runs.textRevisionDraft(runId, candidateId, "results"))
        return this.save({ runId, candidateId, requestId: `initial-${v.requestId}`, expectedDraftId: null, edits: old.blocks.map(block => ({ blockId: block.id, text: block.text })) });
      return this.read({ runId, candidateId });
    }
    if (source.method.id === "descriptive-statistics") {
      const { bindings, text } = descriptiveTable(source);
      const blocks: ResultsTextBlock[] = [
        { id: "results-table", kind: "table", text, modelText: text, selected: true, bindingIds: bindings.map(binding => binding.id), sourceIds: [source.sourceId], bindingStatus: "verified", updateStatus: "current" },
        { id: descriptiveInterpretationId, kind: "interpretation", text: "", modelText: "", selected: true, bindingIds: [], sourceIds: [source.sourceId], bindingStatus: "unverified", updateStatus: "current" },
      ];
      const doc: ResultsDocument = {
        format: "sestina-results-draft", schemaVersion: "1.0.0", projectId: this.projectId, runId, candidateId,
        resultDigest: kernelHash({ producer: localDescriptiveProducer, source, blocks }), writingGoal: v.writingGoal,
        metrics: [...descriptiveMetrics], groups: [], sources: [source], bindings, conditions: resultConditions([source]),
        blocks, version: 1, previousDraftId: null, localDescriptive: true,
      };
      parseDocument(doc, this.runs);
      const derived = this.materials.read({ artifactId: source.ref.input.artifactId, revisionId: source.ref.input.revisionId });
      const base = await this.materials.intake({ requestId: `results-local:${kernelHash({ runId, requestId: v.requestId })}`,
        name: "描述统计本地结果候选.json", mode: "text", text: JSON.stringify(storedResultsDocument(doc)), derivedFromCandidateIds: [derived.material.candidateId] });
      this.runs.saveTextRevisionDraft(runId, candidateId, base.id, null, v.requestId, "research-owner", [], "results-local-base");
      return this.save({ runId, candidateId, requestId: `initial-${v.requestId}`, expectedDraftId: null, edits: blocks.map(block => ({ blockId: block.id, text: block.text })) });
    }
    if (source.method.id === "ols-hc3") {
      const method = source.method;
      const metrics: ResultMetricId[] = ["inputRows", "effectiveRows", "rSquared", "adjustedRSquared", "coefficient", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"];
      const groups: string[] = [], bindings = buildResultsBindings(source, metrics, groups), table = resultsTableMarkdown(bindings, groups);
      const slot = (metric: ResultMetricId, termId?: string) => `{{result:${bindings.find(binding => binding.metric === metric && binding.termId === termId)?.id ?? agentFail("result_unproven")}}}`;
      const clean = (text: string) => text.replace(/[\\`*_{}[\]<>]/g, "\\$&").replace(/\r?\n/g, " ");
      const methodText = olsMethodTemplate(source, bindings);
      const modelBindings = bindings.filter(binding => binding.metric === "effectiveRows");
      const terms = ["intercept", ...method.variables.predictors.map(name => `field:${name}`)];
      const observations: ResultsTextBlock[] = terms.map(termId => {
        const label = termId === "intercept" ? "截距 / Intercept" : clean(termId.slice("field:".length));
        const unit = bindings.find(binding => binding.metric === "coefficient" && binding.termId === termId)?.unit ?? "未知 / unknown";
        const text = `${label} 的 OLS 系数 / coefficient = ${slot("coefficient", termId)}；HC3 SE = ${slot("standardError", termId)}；t = ${slot("tStatistic", termId)}，残差 df = ${slot("degreesOfFreedom", termId)}，双侧 p = ${slot("pTwoSided", termId)}；95% CI \\[${slot("ci95Lower", termId)}, ${slot("ci95Upper", termId)}\\]；单位 / unit：${clean(unit)}。`;
        return { id: `ols-term_${kernelHash(termId).slice(0, 20)}`, kind: "observation", text: renderResultsText(text, bindings), modelText: text, selected: true, bindingIds: bindings.filter(binding => binding.termId === termId).map(binding => binding.id), sourceIds: [source.sourceId], bindingStatus: "verified", updateStatus: "current" };
      });
      const blocks: ResultsTextBlock[] = [
        { id: "results-table", kind: "table", text: table, modelText: table, selected: true, bindingIds: bindings.map(binding => binding.id), sourceIds: [source.sourceId], bindingStatus: "verified", updateStatus: "current" },
        { id: "ols-method", kind: "observation", text: renderResultsText(methodText, modelBindings), modelText: methodText, selected: true, bindingIds: modelBindings.map(binding => binding.id), sourceIds: [source.sourceId], bindingStatus: "verified", updateStatus: "current" },
        ...observations,
        { id: "ols-limitations", kind: "limitations", text: "系数描述所选数据和模型中的条件关联；不自动作显著性、因果或假设得到证明的判断。 / Coefficients describe conditional associations in the chosen data and model; no automatic significance, causal or hypothesis-proving conclusion is made.", modelText: "系数描述所选数据和模型中的条件关联；不自动作显著性、因果或假设得到证明的判断。 / Coefficients describe conditional associations in the chosen data and model; no automatic significance, causal or hypothesis-proving conclusion is made.", selected: true, bindingIds: [], sourceIds: [source.sourceId], bindingStatus: "unverified", updateStatus: "current" },
      ];
      const doc: ResultsDocument = { format: "sestina-results-draft", schemaVersion: "1.0.0", projectId: this.projectId, runId, candidateId,
        resultDigest: kernelHash({ producer: "sestina-local-ols-results/1.0.0", source, blocks }), writingGoal: v.writingGoal, metrics, groups,
        sources: [source], bindings, conditions: [{ inputDigest: source.ref.input.digest, inputSnapshotDigest: source.ref.inputSnapshotDigest, methodDigest: source.ref.methodDigest, method, dataDictionary: source.dataDictionary, coverage: source.coverage }], blocks, version: 1, previousDraftId: null };
      parseDocument(doc, this.runs);
      const base = await this.materials.intake({ requestId: `results-local:${kernelHash({ runId, requestId: v.requestId })}`, name: "OLS 本地结果候选.json", mode: "text", text: JSON.stringify(doc), derivedFromCandidateIds: [this.materials.read({ artifactId: source.ref.input.artifactId, revisionId: source.ref.input.revisionId }).material.candidateId] });
      this.runs.saveTextRevisionDraft(runId, candidateId, base.id, null, v.requestId, "research-owner", [], "results-local-base");
      return this.save({ runId, candidateId, requestId: `initial-${v.requestId}`, expectedDraftId: null, edits: blocks.map(block => ({ blockId: block.id, text: block.text })) });
    }
    const metrics: ResultMetricId[] = ["inputRows", "uniqueRows", "missingValueRows", "nonmissingRows", "mean", "sampleStandardDeviation", "meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"];
    const groups = [source.method.comparison.referenceGroup, source.method.comparison.comparisonGroup], bindings = buildResultsBindings(source, metrics, groups);
    const slot = (metric: ResultMetricId) => `{{result:${bindings.find(binding => binding.metric === metric && binding.contrast)?.id ?? agentFail("result_unproven")}}}`;
    const direction = `${source.method.comparison.comparisonGroup} − ${source.method.comparison.referenceGroup}`;
    const observation = `均值差 / Mean difference（${direction}）为 ${slot("meanDifference")}；95% CI \\[${slot("ci95Lower")}, ${slot("ci95Upper")}\\], SE = ${slot("standardError")}, t = ${slot("tStatistic")}, df = ${slot("degreesOfFreedom")}, 双侧 p / two-sided p = ${slot("pTwoSided")}。单位 / Unit: ${source.method.preparation.dictionary.unit}。`;
    const table = resultsTableMarkdown(bindings, groups);
    const limitations = "研究者独立样本判断 / Researcher independence judgment: " + source.method.independence.rationale + "。数值核验不证明独立性、代表性、分布条件、实际意义或因果效应；未自动作显著性结论。 / Numerical verification does not establish independence, representativeness, distributional conditions, practical importance or causality; no significance conclusion is generated.";
    const blocks: ResultsTextBlock[] = [
      { id: "results-table", kind: "table", text: table, modelText: table, selected: true, bindingIds: bindings.map(binding => binding.id), sourceIds: [source.sourceId], bindingStatus: "verified", updateStatus: "current" },
      { id: "welch-observation", kind: "observation", text: renderResultsText(observation, bindings), modelText: observation, selected: true, bindingIds: bindings.filter(binding => binding.contrast).map(binding => binding.id), sourceIds: [source.sourceId], bindingStatus: "verified", updateStatus: "current" },
      { id: "welch-limitations", kind: "limitations", text: limitations, modelText: limitations, selected: true, bindingIds: [], sourceIds: [source.sourceId], bindingStatus: "unverified", updateStatus: "current" },
    ];
    const doc: ResultsDocument = {
      format: "sestina-results-draft", schemaVersion: "1.0.0", projectId: this.projectId, runId, candidateId,
      resultDigest: kernelHash({ producer: "sestina-local-welch-results/1.0.0", source, blocks }), writingGoal: v.writingGoal,
      metrics, groups, sources: [source], bindings, conditions: [{ inputDigest: source.ref.input.digest, inputSnapshotDigest: source.ref.inputSnapshotDigest, methodDigest: source.ref.methodDigest, method: source.method, dataDictionary: source.dataDictionary, coverage: source.coverage }],
      blocks, version: 1, previousDraftId: null,
    };
    parseDocument(doc, this.runs);
    const base = await this.materials.intake({ requestId: `results-local:${kernelHash({ runId, requestId: v.requestId })}`, name: "Welch 本地结果候选.json", mode: "text", text: JSON.stringify(doc), derivedFromCandidateIds: [this.materials.read({ artifactId: source.ref.input.artifactId, revisionId: source.ref.input.revisionId }).material.candidateId] });
    this.runs.saveTextRevisionDraft(runId, candidateId, base.id, null, v.requestId, "research-owner", [], "results-local-base");
    return this.save({ runId, candidateId, requestId: `initial-${v.requestId}`, expectedDraftId: null, edits: blocks.map(block => ({ blockId: block.id, text: block.text })) });
  }
  input(input: unknown) {
    const v = kernelRecord(input, [
      "selectedSources",
      "metrics",
      "groups",
      "includeMissingGroup",
      "writingGoal",
      "confirmed",
    ]);
    if (!Array.isArray(v.selectedSources) || v.selectedSources.length !== 1)
      agentFail("invalid_record");
    const projection = verifySource(this.runs, v.selectedSources[0]);
    if (v.confirmed !== true) agentFail("outbound_permission_denied");
    const interim = {
        selectedSources: [
          {
            sourceId: projection.sourceId,
            ref: projection.ref,
            projection,
            projectionDigest: kernelHash(projection),
          },
        ],
        metrics: v.metrics,
        groups: v.groups,
        includeMissingGroup: v.includeMissingGroup,
        bindingCatalog: buildResultsBindings(
          projection,
          v.metrics as ResultMetricId[],
          v.groups as string[],
          v.includeMissingGroup === true,
        ),
        writingGoal: v.writingGoal,
        confirmed: true,
      },
      config = parseResultsDraftConfig(interim),
      workflow = {
        schemaVersion: "1.0.0",
        kind: "results_draft",
        revision: 1,
        config,
      };
    return {
      workflow,
      materials: [],
      sources: [projection],
      outboundContext: {
        purpose: "results_draft",
        sourceIds: [projection.sourceId],
        statistics: projection.statistics,
        method: projection.method,
        dataDictionary: projection.dataDictionary,
        coverage: projection.coverage,
        provenance: projection.ref,
        rawInput: "not_included",
        code: "not_included",
        reproduction: "not_included",
      },
    };
  }
  read(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.readInScope(input));
  }
  private readInScope(input: unknown) {
    const v = kernelRecord(input, ["runId", "candidateId", "target"]);
    agentId(v.runId);
    agentId(v.candidateId);
    if (v.target !== undefined) {
      const { source, doc } = this.adopted(resultsVersion(v.target));
      const provenance = source.material.results ?? agentFail("results_not_adopted");
      if (!doc.localDescriptive || provenance.runId !== v.runId || provenance.candidateId !== v.candidateId)
        agentFail("relation_mismatch");
      const saved = this.readDraft({ runId: v.runId, candidateId: v.candidateId, draftId: provenance.draftCandidateId });
      return projection(saved.document, saved.draftId, this.runs);
    }
    const doc = getDoc(this.runs, v.runId, v.candidateId),
      saved = this.runs.textRevisionDraft(
        doc.runId,
        doc.candidateId,
        "results",
      );
    if (!saved) return projection(doc, null, this.runs);
    const draftId = (json(saved.payload.body) as { draftId: string }).draftId,
      parsed = this.materials.candidate(draftId).material.parsed;
    const content = json(
        this.materials.blob(parsed.digest, parsed.bytes).toString("utf8"),
      ),
      draft = parseDocument(content, this.runs);
    if (draft.runId !== doc.runId || draft.candidateId !== doc.candidateId || draft.resultDigest !== doc.resultDigest)
      agentFail("source_changed");
    return projection(
      draft,
      (json(saved.payload.body) as { draftId: string }).draftId,
      this.runs,
    );
  }
  /** Read an exact saved Results draft named by an adopted artifact revision. */
  readDraft(input: unknown) {
    const v = kernelRecord(input, ["runId", "candidateId", "draftId"]);
    agentId(v.runId); agentId(v.candidateId); agentId(v.draftId);
    return withMaterialVerificationMemo(this.db,this.projectId,`results-exact-draft:${kernelHash(v)}`,()=>this.readExactDraft(v));
  }
  private readExactDraft(v:Record<string,unknown>) {
    agentId(v.runId); agentId(v.candidateId); agentId(v.draftId);
    const base = getDoc(this.runs, v.runId, v.candidateId),
      candidate = this.materials.candidate(v.draftId),
      parsed = candidate.material.parsed,
      doc = parseDocument(json(this.materials.blob(parsed.digest, parsed.bytes).toString("utf8")), this.runs);
    const saved = this.runs.repository.records(v.runId, "message").some(record => {
      if (record.actorKind !== "user" || !String(record.payload.messageId).startsWith(`results:${kernelHash(v.candidateId)}:`)) return false;
      const body = kernelRecord(json(record.payload.body), ["candidateId", "draftId"]);
      return body.candidateId === v.candidateId && body.draftId === v.draftId;
    });
    if (doc.runId !== v.runId || doc.candidateId !== v.candidateId || doc.previousDraftId !== null && doc.previousDraftId === v.draftId ||
        !saved || base.projectId !== doc.projectId || base.resultDigest !== doc.resultDigest) agentFail("result_unproven");
    return { document: doc, draftId: v.draftId, markdown: renderMarkdown(doc), previewHash: kernelHash({ doc, draftId: v.draftId, markdown: renderMarkdown(doc) }) };
  }
  private async draft(input: unknown) {
    const v = kernelRecord(input, [
      "runId",
      "candidateId",
      "requestId",
      "expectedDraftId",
      "edits",
      "comparisonId",
      "updateBlockIds",
      "modelChangeConfirmed",
    ]);
    for (const k of ["runId", "candidateId", "requestId"]) agentId(v[k]);
    if (v.expectedDraftId !== null) kernelText(v.expectedDraftId, 160);
    if (!Array.isArray(v.edits) || v.edits.length > 64)
      agentFail("invalid_record");
    const edits = v.edits.map((raw) => {
      const e = kernelRecord(raw, ["blockId", "text"]);
      agentId(e.blockId);
      kernelText(e.text, e.blockId === "results-table" ? sourceLimit : 65536, e.blockId === descriptiveInterpretationId);
      return { blockId: e.blockId, text: e.text };
    });
    const rawSelection = v.updateBlockIds === undefined ? [] : v.updateBlockIds;
    if (
      !Array.isArray(rawSelection) ||
      rawSelection.length > 64 ||
      new Set(rawSelection).size !== rawSelection.length
    )
      agentFail("invalid_record");
    const selectedIds = rawSelection.map((id) => {
      agentId(id);
      return id;
    });
    if (v.modelChangeConfirmed !== undefined && typeof v.modelChangeConfirmed !== "boolean") agentFail("invalid_record");
    const saveInputHash = kernelHash({
      expectedDraftId: v.expectedDraftId,
      edits,
      comparisonId: v.comparisonId ?? null,
      updateBlockIds: selectedIds,
      ...(v.modelChangeConfirmed === true ? { modelChangeConfirmed: true } : {}),
    });
    const base = getDoc(this.runs, String(v.runId), String(v.candidateId)),
      prior = this.runs.textRevisionDraft(
        base.runId,
        base.candidateId,
        "results",
      ),
      priorId = prior
        ? (json(prior.payload.body) as { draftId: string }).draftId
        : null;
    const requestMessageId = `results:${kernelHash(String(v.candidateId))}:${kernelHash(String(v.requestId))}`;
    const priorRequest = this.runs.repository.record(
      base.runId,
      "message",
      requestMessageId,
    );
    if (priorRequest) {
      const saved = json(priorRequest.payload.body) as { draftId: string },
        parsed = this.materials.candidate(saved.draftId).material.parsed;
      const savedDoc = parseDocument(
        json(this.materials.blob(parsed.digest, parsed.bytes).toString("utf8")),
        this.runs,
      );
      if (
        savedDoc.saveInputHash !== saveInputHash ||
        savedDoc.previousDraftId !== v.expectedDraftId
      )
        agentFail("idempotency_conflict");
      return projection(savedDoc, saved.draftId, this.runs);
    }
    if (priorId !== v.expectedDraftId) agentFail("stale_revision");
    let current = base;
    if (priorId) {
      const parsed = this.materials.candidate(priorId).material.parsed;
      current = parseDocument(
        json(this.materials.blob(parsed.digest, parsed.bytes).toString("utf8")),
        this.runs,
      );
    }
    const tableEdit = edits.find(edit => edit.blockId === "results-table");
    if (tableEdit && current.localDescriptive && tableEdit.text !== current.blocks.find(block => block.id === "results-table")?.text)
      agentFail("results_binding_changed");
    if (tableEdit && !current.localDescriptive) kernelText(tableEdit.text, 65536);
    if (current.authorStatementReview) agentFail("relation_mismatch");
    if (
      new Set(edits.map((e) => e.blockId)).size !== current.blocks.length ||
      current.blocks.some((b) => !edits.some((e) => e.blockId === b.id))
    )
      agentFail("invalid_record");
    if (
      selectedIds.some((id) => !current.blocks.some((block) => block.id === id))
    )
      agentFail("invalid_record");
    let comparisonRecord: Record<string, unknown> | undefined,
      comparison: ResultsComparison | undefined,
      newSource: ResultsSourceProjection | undefined;
    let comparisonAlreadyApplied = false;
    if (v.comparisonId !== undefined) {
      kernelText(v.comparisonId, 64);
      comparisonRecord = this.runs.repository.record(
        base.runId,
        "message",
        `results-comparison:${v.comparisonId}`,
      )?.payload;
      if (!comparisonRecord) agentFail("stale_revision");
      const body = kernelRecord(json(comparisonRecord.body), [
        "comparison",
        "comparisonDigest",
        "column",
        "newSourceRef",
        "target",
        "baseDraftId",
      ]);
      newSource = verifySource(this.runs, body.newSourceRef);
      if (body.comparison !== undefined) comparison = body.comparison as ResultsComparison;
      else if (current.comparison?.comparisonId === v.comparisonId) comparison = current.comparison;
      else {
        if (body.column !== "left" && body.column !== "right") agentFail("stale_revision");
        const target = kernelRecord(body.target, ["artifactId", "revisionId"]);
        agentId(target.artifactId); agentId(target.revisionId);
        comparison = this.compareOlsColumn(current, { artifactId: target.artifactId, revisionId: target.revisionId }, body.column, newSource, false).comparison;
      }
      if (!comparisonRecordMatches(body, comparison)) agentFail("source_changed");
      if (kernelHash(newSource) !== kernelHash(comparison.newSource))
        agentFail("source_changed");
      if (current.comparison?.comparisonId === v.comparisonId) {
        const savedIds = [...(current.updateBlockIds ?? [])].sort(),
          requestedIds = [...selectedIds].sort();
        if (
          body.baseDraftId !== current.comparisonBaseDraftId ||
          kernelHash(current.comparison) !== kernelHash(comparison) ||
          !current.sources.some(
            (source) =>
              source.sourceId ===
              (newSource ?? agentFail("result_unproven")).sourceId,
          ) ||
          kernelHash(savedIds) !== kernelHash(requestedIds)
        )
          agentFail("stale_revision");
        comparisonAlreadyApplied = true;
      } else if (body.baseDraftId !== priorId) agentFail("stale_revision");
    } else if (selectedIds.length || v.modelChangeConfirmed === true) agentFail("invalid_record");
    if (comparison?.modelChange && selectedIds.length) {
      const allowedMethod = comparison.olsColumnChange ? `ols-method-${comparison.olsColumnChange.column}` : "ols-method";
      if (v.modelChangeConfirmed !== true || selectedIds.some(id => { const block = current.blocks.find(item => item.id === id); return block?.kind !== "table" && block?.id !== allowedMethod; })) agentFail("mapping_uncertain");
    } else if (v.modelChangeConfirmed === true) agentFail("invalid_record");
    let blocks = current.blocks.map((block) => {
      const text = (
        edits.find((e) => e.blockId === block.id) ??
        agentFail("result_unproven")
      ).text;
      return {
        ...block,
        text,
        ...(text !== block.text
          ? {
              bindingStatus: block.bindingIds.length
                ? ("needs_calibration" as const)
                : block.bindingStatus,
              ...(comparison
                ? { updateStatus: "review_required" as const }
                : {}),
            }
          : {}),
      };
    });
    if (comparison && newSource && !comparisonAlreadyApplied && comparison.olsColumnChange) {
      const change = comparison.olsColumnChange, before = current.olsComparison ?? agentFail("result_unproven"), replacement = newSource, currentComparison = comparison;
      if (kernelHash(before) !== kernelHash(change.before)) agentFail("stale_revision");
      const index = change.column === "left" ? 0 : 1;
      const chosen = before.columns.map((column, position) => position === index ? replacement : current.sources.find(source => source.sourceId === column.sourceId) ?? agentFail("result_unproven")) as [ResultsSourceProjection, ResultsSourceProjection];
      const actual = verifiedOlsComparison(this.runs, chosen, [before.columns[0].label, before.columns[1].label]);
      if (kernelHash(actual) !== kernelHash(change.after)) agentFail("source_changed");
      const selected = new Set(selectedIds), required = ["results-table", `ols-method-${change.column}`];
      if (selected.size !== required.length || required.some(id => !selected.has(id))) agentFail("incoherent_result_selection");
      const sourceBinding = buildResultsBindings(newSource, current.metrics, current.groups);
      const sources = current.sources.some(source => source.sourceId === replacement.sourceId) ? current.sources : [...current.sources, replacement];
      if (sources.length > 16) agentFail("result_unproven");
      const unionBindings = [...current.bindings.filter(binding => !sourceBinding.some(next => next.id === binding.id)), ...sourceBinding];
      const selectedSourceIds = actual.columns.map(column => column.sourceId);
      const tableBindings = selectedSourceIds.flatMap(id => unionBindings.filter(binding => binding.sourceId === id));
      blocks = blocks.map(block => {
        if (block.id === "results-table") {
          const original = current.blocks.find(item => item.id === block.id) ?? agentFail("result_unproven");
          if (block.text !== original.text || block.bindingStatus !== "verified") agentFail("results_binding_changed");
          const text = resultsOlsComparisonMarkdown(actual);
          return { ...block, text, modelText: text, bindingIds: tableBindings.map(binding => binding.id), sourceIds: selectedSourceIds, bindingStatus: "verified" as const, updateStatus: "review_required" as const };
        }
        if (block.id === `ols-method-${change.column}`) {
          const original = current.blocks.find(item => item.id === block.id) ?? agentFail("result_unproven");
          if (block.text !== original.text || block.bindingStatus !== "verified") return { ...block, bindingStatus: "needs_calibration" as const, updateStatus: "review_required" as const };
          const modelText = olsComparisonMethodTemplate(replacement, sourceBinding, actual.columns[index].label), sampleBindings = sourceBinding.filter(binding => binding.metric === "effectiveRows" && binding.termId === undefined);
          return { ...block, text: renderResultsText(modelText, sampleBindings), modelText, bindingIds: sampleBindings.map(binding => binding.id), sourceIds: [replacement.sourceId], bindingStatus: "verified" as const, updateStatus: "review_required" as const };
        }
        return block.sourceIds.includes(currentComparison.oldSource.sourceId) ? { ...block, updateStatus: "review_required" as const, ...(block.bindingStatus === "verified" && block.bindingIds.length ? { bindingStatus: "needs_calibration" as const } : {}) } : block;
      });
      const conditions = sources.map(source => ({ inputDigest: source.ref.input.digest, inputSnapshotDigest: source.ref.inputSnapshotDigest, methodDigest: source.ref.methodDigest, method: source.method, dataDictionary: source.dataDictionary, coverage: source.coverage }));
      current = { ...current, sources, bindings: unionBindings, conditions, blocks, olsComparison: actual, comparison, comparisonBaseDraftId: priorId, updateBlockIds: selectedIds };
    } else if (comparison && newSource && !comparisonAlreadyApplied) {
      const selected = new Set(selectedIds.map(String)),
        coherent = new Set(comparison.coherentBlockIds),
        intersection = [...selected].filter((id) => coherent.has(id));
      if (intersection.length && intersection.length !== coherent.size)
        agentFail("incoherent_result_selection");
      const includeMissingGroup = current.bindings.some((binding) => binding.groupKind === "missing");
      const sourceBinding = buildResultsBindings(
          newSource,
          current.metrics,
          current.groups,
          includeMissingGroup,
        ),
        oldBindings = new Map(current.bindings.map((b) => [b.id, b])),
        newByMetric = new Map(
          sourceBinding.map((b) => [resultsBindingTargetKey(b), b]),
        );
      const byId = new Map<string, ResultsNumericBinding>();
      const oldSourceId = comparison.oldSource.sourceId;
      for (const old of current.bindings) {
        if (old.sourceId !== oldSourceId) continue;
        const replacement = newByMetric.get(
          resultsBindingTargetKey(old),
        );
        if (replacement) byId.set(old.id, replacement);
      }
      blocks = blocks.map((block) => {
        if (selected.has(block.id)) {
          const impact = comparison.impacts.find((i) => i.blockId === block.id);
          if (
            !impact ||
            ["mapping_uncertain", "needs_new_result"].includes(impact.status)
          )
            agentFail("mapping_uncertain");
          if (block.kind === "table") {
            const unchanged =
              (
                edits.find((e) => e.blockId === block.id) ??
                agentFail("result_unproven")
              ).text ===
              (
                current.blocks.find((b) => b.id === block.id) ??
                agentFail("result_unproven")
              ).text;
            if (!unchanged || block.bindingStatus !== "verified")
              return {
                ...block,
                bindingStatus: "needs_calibration" as const,
                updateStatus: "review_required" as const,
              };
            const text = resultsTableMarkdown(sourceBinding, current.groups);
            return {
              ...block,
              text,
              modelText: text,
              bindingIds: sourceBinding.map((b) => b.id),
              sourceIds: [newSource.sourceId],
              bindingStatus: "verified" as const,
              updateStatus:
                impact.status === "replaceable"
                  ? ("current" as const)
                  : ("review_required" as const),
            };
          }
          if (comparison.modelChange && block.id === "ols-method") {
            const unchanged = (edits.find(e => e.blockId === block.id) ?? agentFail("result_unproven")).text === (current.blocks.find(b => b.id === block.id) ?? agentFail("result_unproven")).text;
            if (!unchanged || block.bindingStatus !== "verified") return { ...block, bindingStatus: "needs_calibration" as const, updateStatus: "review_required" as const };
            const modelText = olsMethodTemplate(newSource, sourceBinding), newBindings = sourceBinding.filter(binding => binding.metric === "effectiveRows" && binding.termId === undefined);
            return { ...block, modelText, text: renderResultsText(modelText, newBindings), bindingIds: newBindings.map(binding => binding.id), sourceIds: [newSource.sourceId], bindingStatus: "verified" as const, updateStatus: "review_required" as const };
          }
          if (
            block.bindingIds.length &&
            impact.status !== "mapping_uncertain" &&
            impact.status !== "needs_new_result"
          ) {
            const unchanged =
              (
                edits.find((e) => e.blockId === block.id) ??
                agentFail("result_unproven")
              ).text ===
              (
                current.blocks.find((b) => b.id === block.id) ??
                agentFail("result_unproven")
              ).text;
            if (!unchanged || block.bindingStatus !== "verified")
              return {
                ...block,
                bindingStatus: "needs_calibration" as const,
                updateStatus: "review_required" as const,
              };
            let modelText = block.modelText;
            for (const oldId of block.bindingIds) {
              if (oldBindings.get(oldId)?.sourceId !== oldSourceId)
                return {
                  ...block,
                  bindingStatus: "needs_calibration" as const,
                  updateStatus: "review_required" as const,
                };
              const replacement =
                byId.get(oldId) ?? agentFail("mapping_uncertain");
              modelText = modelText.replaceAll(
                `{{result:${oldId}}}`,
                `{{result:${replacement.id}}}`,
              );
            }
            return {
              ...block,
              modelText,
              text: renderResultsText(modelText, sourceBinding),
              bindingIds: block.bindingIds.map((id) => byId.get(id)?.id ?? id),
              sourceIds: [newSource.sourceId],
              bindingStatus: "verified" as const,
              updateStatus:
                impact.status === "replaceable"
                  ? ("current" as const)
                  : ("review_required" as const),
            };
          }
          return {
            ...block,
            bindingStatus: block.bindingIds.length
              ? ("needs_calibration" as const)
              : ("unverified" as const),
            updateStatus: "review_required" as const,
          };
        }
        const impact = comparison.impacts.find((i) => i.blockId === block.id);
        return impact && impact.status !== "current"
          ? { ...block, updateStatus: impact.status }
          : block;
      });
      const sources = current.sources.some(
        (source) => source.sourceId === newSource.sourceId,
      )
        ? current.sources
        : [...current.sources, newSource];
      if (sources.length > 16) agentFail("result_unproven");
      const unionBindings = [
        ...current.bindings.filter(
          (b) => !sourceBinding.some((n) => n.id === b.id),
        ),
        ...sourceBinding,
      ];
      const conditions = sources.map((s) => ({
        inputDigest: s.ref.input.digest,
        inputSnapshotDigest: s.ref.inputSnapshotDigest,
        methodDigest: s.ref.methodDigest,
        method: s.method,
        dataDictionary: s.dataDictionary,
        coverage: s.coverage,
      }));
      current = {
        ...current,
        sources,
        bindings: unionBindings,
        conditions,
        blocks,
        comparison,
        comparisonBaseDraftId: priorId,
        updateBlockIds: selectedIds,
      };
    } else current = { ...current, blocks };
    const next: ResultsDocument = {
      ...current,
      version: current.version + 1,
      previousDraftId: priorId,
      saveInputHash,
      ...(comparison && !comparisonAlreadyApplied
        ? { comparisonBaseDraftId: priorId, updateBlockIds: selectedIds }
        : {}),
    };
    const requestId = String(v.requestId);
    const candidate = await this.intakeDraft(next, requestId);
    this.runs.saveTextRevisionDraft(base.runId, base.candidateId, candidate.id, priorId, requestId, "research-owner", [], "results");
    return projection(next, candidate.id, this.runs);
  }
  private intakeDraft(next: ResultsDocument, requestId: string, commitGuard?: (candidate: MaterialCandidate) => void) {
    const sourceCandidates = new Set<string>();
    for (const source of next.sources)
      sourceCandidates.add(
        this.materials.read({
          artifactId: source.ref.input.artifactId,
          revisionId: source.ref.input.revisionId,
        }).material.candidateId,
      );
    if (next.previousDraftId) sourceCandidates.add(next.previousDraftId);
    return this.materials.intake({
      requestId: `results:${kernelHash({ runId: next.runId, candidateId: next.candidateId, requestId })}`,
      name: "Results 编辑版本.json",
      mode: "text",
      text: JSON.stringify(storedResultsDocument(next)),
      derivedFromCandidateIds: [...sourceCandidates],
    }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, commitGuard);
  }
  save(input: unknown) {
    return this.draft(input);
  }
  private currentAdoptedResults(target: ReturnType<typeof resultsVersion>) {
    const artifact = this.materials.registeredArtifact(target.artifactId);
    if (artifact.activeRevisionId !== target.revisionId) agentFail("revision_baseline_changed");
    const { source, doc } = this.adopted(target);
    const provenance = source.material.results ?? agentFail("results_not_adopted");
    const table = doc.blocks.find(block => block.id === "results-table") ?? agentFail("result_unproven");
    if (!doc.localDescriptive ||
        doc.runId !== provenance.runId || doc.candidateId !== provenance.candidateId)
      agentFail("relation_mismatch");
    const current = this.runs.textRevisionDraft(doc.runId, doc.candidateId, "results");
    const draftId = provenance.draftCandidateId;
    if (!current || (json(current.payload.body) as { draftId: string }).draftId !== draftId)
      agentFail("stale_revision");
    const version = artifact.revisions.findIndex(revision => revision.id === target.revisionId) + 1;
    if (!version) agentFail("result_unproven");
    const choice = { target, runId: doc.runId, candidateId: doc.candidateId, draftId, writingGoal: doc.writingGoal, version };
    return { choice, doc, table };
  }
  private tableJoinTarget(target: ReturnType<typeof resultsVersion>, oldRef: ResultsSourceRef) {
    const { choice, doc, table } = this.currentAdoptedResults(target);
    const oldSource = doc.sources.find(item => kernelHash(item.ref) === kernelHash(oldRef));
    if (!oldSource || !sameResultSourceIds(table, [oldSource.sourceId])) agentFail("relation_mismatch");
    return { choice, doc, table, oldSource };
  }
  /** Bind a successor to the same local Results identity. Its original run
   * remains the draft owner, never a substitute for either recomputation. */
  correctionPreview(target: ReturnType<typeof resultsVersion>, before: readonly ResultsSourceRef[], after: readonly ResultsSourceRef[]) {
    const { source, doc } = this.adopted(target);
    const marker = source.material.results ?? agentFail("results_not_adopted");
    const table = doc.blocks.find(block => block.id === "results-table");
    const statement = doc.blocks.find(block => block.id === descriptiveInterpretationId);
    const prior = doc.comparison;
    if (!doc.localDescriptive || !prior?.tableJoin || !table || !statement?.selected ||
        !sameResultSourceIds(table, [prior.newSource.sourceId]) ||
        !sameResultSourceIds(statement, [prior.oldSource.sourceId, prior.newSource.sourceId]) ||
        kernelHash([prior.oldSource.ref, prior.newSource.ref]) !== kernelHash(before)) agentFail("relation_mismatch");
    const verified = verifyObservationCorrectionPairs(this.materials, before, after);
    const oldSource = verifySource(this.runs, verified.after.old.sourceRef);
    const newSource = verifySource(this.runs, verified.after.next.sourceRef);
    const nextTable = descriptiveTable(newSource, "descriptive-records/1");
    const preview = { target, beforeTable: table.text, afterTable: nextTable.text, beforeText: statement.text };
    return { doc, marker, oldSource, newSource, nextTable, preview, verified };
  }
  async saveCorrection(target: ReturnType<typeof resultsVersion>, before: readonly ResultsSourceRef[], after: readonly ResultsSourceRef[],
    text: string, requestId: string, previewHash: string, guard: () => void) {
    agentId(requestId);
    kernelText(text, 32768);
    kernelSha(previewHash);
    const plan = withMaterialVerificationScope(this.db, this.projectId, () => this.correctionPreview(target, before, after));
    const { doc, marker, oldSource, newSource, nextTable } = plan;
    const { runId, candidateId, draftCandidateId: baseDraftId } = marker;
    const saveInputHash = kernelHash({ target, before, after, text, previewHash });
    const replay = () => {
      const saved = this.runs.repository.record(runId, "message", "results:" + kernelHash(candidateId) + ":" + kernelHash(requestId));
      if (!saved) return null;
      const { draftId } = kernelRecord(json(saved.payload.body), ["candidateId", "draftId"]);
      agentId(draftId);
      const savedDoc = this.currentDoc(runId, candidateId, draftId);
      if (savedDoc.saveInputHash !== saveInputHash || savedDoc.previousDraftId !== baseDraftId) agentFail("idempotency_conflict");
      return projection(savedDoc, draftId, this.runs);
    };
    const previous = replay();
    if (previous) return previous;
    const verify = () => {
      withMaterialVerificationScope(this.db, this.projectId, () => {
        guard();
        if (this.currentAdoptedResults(target).choice.draftId !== baseDraftId) agentFail("stale_revision");
      });
    };
    verify();
    const updateBlockIds = ["results-table", descriptiveInterpretationId];
    const comparison: ResultsComparison = {
      comparisonId: previewHash, oldSource, newSource, tableJoin: true,
      conditionDiffs: [], metricDiffs: [], tableStatus: "replaceable", updateChoices: ["table"], coherentBlockIds: updateBlockIds,
      impacts: doc.blocks.map(block => ({
        blockId: block.id, defaultSelected: false, status: updateBlockIds.includes(block.id) ? "replaceable" : "current",
        reason: updateBlockIds.includes(block.id) ? "按更正后的两次复算更新。 / Based on both recomputations." : "保留。 / Retained.",
      })),
    };
    const blocks: ResultsTextBlock[] = doc.blocks.map(block => {
      if (block.id === "results-table") return { ...block, text: nextTable.text, modelText: nextTable.text,
        sourceIds: [newSource.sourceId], bindingIds: nextTable.bindings.map(binding => binding.id), updateStatus: "current" };
      if (block.id === descriptiveInterpretationId) return { ...block, text, modelText: text, bindingIds: [],
        sourceIds: [oldSource.sourceId, newSource.sourceId], bindingStatus: "unverified", updateStatus: "current" };
      return block;
    });
    const retained = doc.sources.filter(source => blocks.some(block => block.sourceIds.includes(source.sourceId)));
    const sources = [...retained, oldSource, newSource];
    const next: ResultsDocument = { ...doc, version: doc.version + 1, previousDraftId: baseDraftId, saveInputHash,
      blocks, sources, bindings: sources.flatMap(source => descriptiveTable(source).bindings), conditions: resultConditions(sources),
      comparison, comparisonBaseDraftId: baseDraftId, updateBlockIds, descriptiveLayout: "descriptive-records/1" };
    delete next.authorStatementReview;
    parseDocument(next, this.runs);
    const candidate = await this.intakeDraft(next, requestId, ({ id: draftId }) => {
      this.runs.repository.transaction(() => {
        if (replay()) return;
        verify();
        const run = this.runs.read(runId);
        const id = "results-comparison:" + comparison.comparisonId;
        const body = JSON.stringify({ comparisonDigest: kernelHash(comparison), newSourceRef: newSource.ref, target, baseDraftId });
        this.runs.repository.add({ schemaVersion: "1.0.0", id, projectId: this.projectId, runId, runEpoch: run.runEpoch,
          goalRevision: run.goalRevision, grantRevision: run.grantRevision, createdAt: new Date().toISOString(), actorKind: "user", kind: "message",
          payload: { messageId: id, senderId: "research-owner", recipientId: "research-owner", kind: "result", body, sourceRefs: [], status: "persisted", executed: true, inputHash: kernelHash(body) } });
        this.runs.saveTextRevisionDraft(runId, candidateId, draftId, baseDraftId, requestId, "research-owner", [], "results");
      });
    });
    return withMaterialVerificationScope(this.db, this.projectId, () => projection(next, candidate.id, this.runs));
  }
  tableJoinDraftChoices(input: unknown) {
    const pair = kernelRecord(input, ["resultRef", "newSourceRef"]);
    return withReadSnapshot(this.db, () => withMaterialVerificationScope(this.db, this.projectId, () => {
      const result = compareAnalysisTableJoinResults(this.materials, pair);
      if (result.differences.length) agentFail("relation_mismatch");
      const choices = this.materials.list().artifacts.flatMap(artifact => {
        const revision = artifact.revisions.find(revision => revision.id === artifact.activeRevisionId);
        if (artifact.tombstone || !revision?.managedMaterial?.results?.sourceRefs.some(ref => kernelHash(ref) === kernelHash(result.old.sourceRef))) return [];
        try {
          return [this.tableJoinTarget({ artifactId: artifact.id, revisionId: revision.id }, result.old.sourceRef).choice];
        } catch (error) {
          if (error instanceof MaterialFault || (error instanceof AgentFault && ["stale_revision", "relation_mismatch", "source_forgotten", "source_missing", "source_changed"].includes(error.code))) return [];
          throw error;
        }
      });
      return { choices };
    }));
  }
  private tableJoinUpdatePlan(pair: { resultRef: unknown; newSourceRef: unknown }, target: ReturnType<typeof resultsVersion>) {
    return withReadSnapshot(this.db, () => withMaterialVerificationScope(this.db, this.projectId, () => {
      const result = compareAnalysisTableJoinResults(this.materials, pair);
      if (result.differences.length) agentFail("relation_mismatch");
      const { choice, doc, table, oldSource } = this.tableJoinTarget(target, result.old.sourceRef);
      const newSource = verifySource(this.runs, result.next.sourceRef);
      const nextTable = descriptiveTable(newSource, doc.descriptiveLayout);
      const previewHash = kernelHash({ target, draftId: choice.draftId, doc, result });
      const preview = { previewHash, rows: result.rows, beforeTable: table.text, afterTable: nextTable.text };
      return { preview, choice, doc, oldSource, newSource, nextTable };
    }));
  }
  previewTableJoinDraftUpdate(input: unknown) {
    const v = kernelRecord(input, ["resultRef", "newSourceRef", "target"]);
    return this.tableJoinUpdatePlan({ resultRef: v.resultRef, newSourceRef: v.newSourceRef }, resultsVersion(v.target)).preview;
  }
  async saveTableJoinDraftUpdate(input: unknown) {
    const v = kernelRecord(input, ["resultRef", "newSourceRef", "target", "previewHash", "requestId"]);
    agentId(v.requestId);
    kernelSha(v.previewHash);
    const requestId = v.requestId, target = resultsVersion(v.target);
    const pair = { resultRef: parseResultsSourceRef(v.resultRef), newSourceRef: parseResultsSourceRef(v.newSourceRef) };
    const saveInputHash = kernelHash({ pair, target, previewHash: v.previewHash });
    const provenance = this.materials.read(target).material.results ?? agentFail("results_not_adopted");
    const { runId, candidateId } = provenance;
    const previousRequest = () => {
      const saved = this.runs.repository.record(runId, "message", `results:${kernelHash(candidateId)}:${kernelHash(requestId)}`);
      if (!saved) return null;
      const { draftId } = kernelRecord(json(saved.payload.body), ["candidateId", "draftId"]);
      agentId(draftId);
      const doc = this.currentDoc(runId, candidateId, draftId);
      if (doc.saveInputHash !== saveInputHash || doc.previousDraftId !== provenance.draftCandidateId)
        agentFail("idempotency_conflict");
      return { doc, draftId };
    };
    const replay = previousRequest();
    if (replay) return projection(replay.doc, replay.draftId, this.runs);
    const checkPreview = () => {
      const plan = this.tableJoinUpdatePlan(pair, target);
      if (plan.preview.previewHash !== v.previewHash) agentFail("stale_revision");
      return plan;
    };
    const { preview, choice, doc, oldSource, newSource, nextTable } = checkPreview();
    const oldSourceId = oldSource.sourceId;
    const comparison: ResultsComparison = {
      comparisonId: preview.previewHash, oldSource, newSource, tableJoin: true,
      conditionDiffs: [], metricDiffs: [], tableStatus: "replaceable", updateChoices: ["table"], coherentBlockIds: ["results-table"],
      impacts: doc.blocks.map(block => ({
        blockId: block.id, defaultSelected: false,
        ...(block.id === "results-table" ? { status: "replaceable" as const, reason: "替换整张结果表。 / Replace the complete Results table." }
          : block.text.trim() && (block.id === descriptiveInterpretationId || block.sourceIds.includes(oldSourceId)) ? { status: "review_required" as const, reason: "表格来源已改变，说明待作者复核。 / Review the interpretation after the table source changes." }
            : { status: "current" as const, reason: "保留原来源。 / Retain the original source." }),
      })),
    };
    const hasSource = doc.sources.some(source => source.sourceId === newSource.sourceId);
    const sources = hasSource ? doc.sources : [...doc.sources, newSource];
    const blocks: ResultsTextBlock[] = doc.blocks.map(block => {
      if (block.id === "results-table") return { ...block, text: nextTable.text, modelText: nextTable.text,
        sourceIds: [newSource.sourceId], bindingIds: nextTable.bindings.map(binding => binding.id), updateStatus: "current" };
      if (block.id === descriptiveInterpretationId && block.text === "") return { ...block, sourceIds: [newSource.sourceId] };
      if (block.id === descriptiveInterpretationId && block.text.trim()) return { ...block, updateStatus: "review_required" };
      return block.text.trim() && block.sourceIds.includes(oldSourceId) ? { ...block, updateStatus: "review_required" } : block;
    });
    const next: ResultsDocument = { ...doc, sources, bindings: hasSource ? doc.bindings : [...doc.bindings, ...nextTable.bindings], conditions: resultConditions(sources), blocks,
      version: doc.version + 1, previousDraftId: choice.draftId, saveInputHash, comparison, comparisonBaseDraftId: choice.draftId, updateBlockIds: ["results-table"] };
    delete next.authorStatementReview;
    parseDocument(next, this.runs);
    const candidate = await this.intakeDraft(next, requestId, checkPreview);
    const saved = this.runs.repository.transaction(() => {
      const stored = previousRequest();
      if (stored) return stored;
      checkPreview();
      const run = this.runs.read(runId);
      const id = `results-comparison:${comparison.comparisonId}`;
      const body = JSON.stringify({ comparisonDigest: kernelHash(comparison), newSourceRef: newSource.ref, target, baseDraftId: choice.draftId });
      this.runs.repository.add({ schemaVersion: "1.0.0", id, projectId: this.projectId, runId, runEpoch: run.runEpoch,
        goalRevision: run.goalRevision, grantRevision: run.grantRevision, createdAt: new Date().toISOString(), actorKind: "user", kind: "message",
        payload: { messageId: id, senderId: "research-owner", recipientId: "research-owner", kind: "result", body, sourceRefs: [], status: "persisted", executed: true, inputHash: kernelHash(body) } });
      this.runs.saveTextRevisionDraft(runId, candidateId, candidate.id, choice.draftId, requestId, "research-owner", [], "results");
      return { doc: next, draftId: candidate.id };
    });
    return projection(saved.doc, saved.draftId, this.runs);
  }
  private authorStatementPlan(value: ReturnType<typeof authorStatementInput>["value"]) {
    return withReadSnapshot(this.db, () => withMaterialVerificationScope(this.db, this.projectId, () => {
      const { choice, doc } = this.currentAdoptedResults(value.target);
      if (choice.draftId !== value.expectedDraftId) agentFail("stale_revision");
      const { comparison, block } = pendingTableJoinStatement(doc) ?? agentFail("relation_mismatch");
      if (block.text !== value.originalText) agentFail("stale_revision");
      if (value.comparisonSourceIds && (value.comparisonSourceIds.old !== comparison.oldSource.sourceId ||
          value.comparisonSourceIds.next !== comparison.newSource.sourceId)) agentFail("relation_mismatch");
      const actual = compareAnalysisTableJoinResults(this.materials, {
        resultRef: comparison.oldSource.ref, newSourceRef: comparison.newSource.ref,
      });
      const group = value.decision.kind === "comparison" ? value.decision.group : null;
      if (actual.differences.length || (group && !actual.rows.some(row => row.kind === group.kind && row.group === group.group)))
        agentFail("relation_mismatch");
      const previousSources = block.sourceIds.map(id => doc.sources.find(source => source.sourceId === id) ?? agentFail("result_unproven"));
      const selected = statementSources(value.decision, comparison, previousSources);
      const beforeSourceRefs = previousSources.map(source => source.ref), afterSourceRefs = selected.map(source => source.ref);
      const { originalText, text, reason, decision } = value;
      const preview = {
        originalText, text, reason, decision, beforeSourceRefs, afterSourceRefs,
        previewHash: kernelBytesHash(JSON.stringify({ value, version: doc.version, beforeSourceRefs, afterSourceRefs })),
      };
      return { doc, block, selected, preview };
    }));
  }
  previewTableJoinAuthorReview(input: unknown) {
    return this.authorStatementPlan(authorStatementInput(input).value).preview;
  }
  async saveTableJoinAuthorReview(input: unknown) {
    const { value, previewHash, requestId } = authorStatementInput(input, true);
    agentId(requestId);
    kernelSha(previewHash);
    const saveInputHash = kernelBytesHash(JSON.stringify({ value, previewHash }));
    const { runId, candidateId } = this.materials.read(value.target).material.results ?? agentFail("results_not_adopted");
    const prior = this.runs.repository.record(runId, "message", `results:${kernelHash(candidateId)}:${kernelHash(requestId)}`);
    if (prior) {
      const { draftId } = kernelRecord(json(prior.payload.body), ["candidateId", "draftId"]);
      agentId(draftId);
      const doc = this.currentDoc(runId, candidateId, draftId);
      if (doc.saveInputHash !== saveInputHash || doc.previousDraftId !== value.expectedDraftId) agentFail("idempotency_conflict");
      return projection(doc, draftId, this.runs);
    }
    const checked = () => {
      const plan = this.authorStatementPlan(value);
      if (plan.preview.previewHash !== previewHash) agentFail("stale_revision");
      return plan;
    };
    const { doc, block, selected } = checked();
    const revised: ResultsTextBlock = { ...block, text: value.text, modelText: value.text,
      bindingIds: [], sourceIds: selected.map(source => source.sourceId), bindingStatus: "unverified", updateStatus: "current" };
    const next: ResultsDocument = { ...doc, version: doc.version + 1, previousDraftId: value.expectedDraftId, saveInputHash,
      authorStatementReview: { target: value.target, decision: value.decision, reason: value.reason },
      blocks: doc.blocks.map(item => item.id === block.id ? revised : item),
    };
    parseDocument(next, this.runs);
    const candidate = await this.intakeDraft(next, requestId, ({ id }) => {
      checked();
      this.runs.saveTextRevisionDraft(runId, candidateId, id, value.expectedDraftId, requestId, "research-owner", [], "results");
    });
    return projection(next, candidate.id, this.runs);
  }
  compare(input: unknown) {
    const v = kernelRecord(input, ["artifactId", "revisionId", "newSourceRef", "column"]);
    agentId(v.artifactId);
    agentId(v.revisionId);
    const adopted = this.adopted({
      artifactId: v.artifactId,
      revisionId: v.revisionId,
    });
    const doc = adopted.doc;
    if (doc.localDescriptive) agentFail("relation_mismatch");
    const newSource = verifySource(this.runs, v.newSourceRef);
    if (doc.olsComparison) {
      if (v.column !== "left" && v.column !== "right") agentFail("invalid_record");
      return this.compareOlsColumn(doc, { artifactId: v.artifactId, revisionId: v.revisionId }, v.column, newSource);
    }
    if (v.column !== undefined) agentFail("invalid_record");
    const savedDraft = this.runs.textRevisionDraft(
      doc.runId,
      doc.candidateId,
      "results",
    );
    const baseDraftId = savedDraft
      ? (json(savedDraft.payload.body) as { draftId: string }).draftId
      : null;
    if (baseDraftId !== adopted.source.material.results?.draftCandidateId)
      agentFail("stale_revision");
    const tableSourceId = doc.blocks.find((block) => block.kind === "table")
      ?.sourceIds[0];
    const old =
      doc.sources.find((source) => source.sourceId === tableSourceId) ??
      agentFail("result_unproven");
    if (old.sourceId === newSource.sourceId) agentFail("relation_mismatch");
    const conditionDiffs: ResultsComparison["conditionDiffs"] = [];
    const add = (field: string, before: unknown, after: unknown) => {
      conditionDiffs.push({
        field,
        before,
        after,
        status:
          before === null || after === null
            ? "unknown"
            : kernelHash(before) === kernelHash(after)
              ? "same"
              : "changed",
      });
    };
    add(
      "inputArtifact",
      old.ref.input.artifactId,
      newSource.ref.input.artifactId,
    );
    add(
      "inputRevision",
      old.ref.input.revisionId,
      newSource.ref.input.revisionId,
    );
    add("inputDigest", old.ref.input.digest, newSource.ref.input.digest);
    add(
      "inputSnapshotDigest",
      old.ref.inputSnapshotDigest,
      newSource.ref.inputSnapshotDigest,
    );
    add("methodId", old.method.id, newSource.method.id);
    add("methodVersion", old.method.version, newSource.method.version);
    add("methodDigest", old.ref.methodDigest, newSource.ref.methodDigest);
    const executionOf = (source: ResultsSourceProjection) =>
      checkedJob(
        this.runs,
        this.runs.read(source.ref.runId),
        source.ref.jobAttemptId,
        source.ref.sourceKind === "pi-analysis-job"
          ? planFor(this.runs, source.ref.runId, String(source.ref.planId))
          : undefined,
      ).manifest.identity;
    const oldExecution = executionOf(old),
      newExecution = executionOf(newSource);
    const environmentOf = (identity: typeof oldExecution) =>
      Object.fromEntries(
        Object.entries(identity.environment).filter(
          ([key]) => key !== "planId",
        ),
      );
    add("codeDigest", oldExecution.codeDigest, newExecution.codeDigest);
    add("executionBackend", oldExecution.backend, newExecution.backend);
    add(
      "executionEnvironment",
      environmentOf(oldExecution),
      environmentOf(newExecution),
    );
    add("variables", old.method.variables, newSource.method.variables);
    add("duplicateRule", old.method.duplicates, newSource.method.duplicates);
    add("missingRule", old.method.missing, newSource.method.missing);
    if (old.method.version === "2.0.0" || old.method.id === "welch-two-sample" || old.method.id === "ols-hc3" || newSource.method.version === "2.0.0" || newSource.method.id === "welch-two-sample" || newSource.method.id === "ols-hc3")
      add("preparation", old.method.version === "2.0.0" || old.method.id === "welch-two-sample" || old.method.id === "ols-hc3" ? old.method.preparation : null, newSource.method.version === "2.0.0" || newSource.method.id === "welch-two-sample" || newSource.method.id === "ols-hc3" ? newSource.method.preparation : null);
    if (old.method.version === "2.0.0" || old.method.id === "welch-two-sample" || old.method.id === "ols-hc3" || newSource.method.version === "2.0.0" || newSource.method.id === "welch-two-sample" || newSource.method.id === "ols-hc3")
      add("preparationCommitment", old.preparationCommitment ?? null, newSource.preparationCommitment ?? null);
    if (old.method.id === "welch-two-sample" || newSource.method.id === "welch-two-sample") {
      add("comparison", old.method.id === "welch-two-sample" ? old.method.comparison : null, newSource.method.id === "welch-two-sample" ? newSource.method.comparison : null);
      add("independence", old.method.id === "welch-two-sample" ? old.method.independence : null, newSource.method.id === "welch-two-sample" ? newSource.method.independence : null);
      add("algorithm", old.method.id === "welch-two-sample" ? old.method.algorithm : null, newSource.method.id === "welch-two-sample" ? newSource.method.algorithm : null);
    }
    if (old.method.id === "ols-hc3" || newSource.method.id === "ols-hc3") {
      add("independence", old.method.id === "ols-hc3" ? old.method.independence : null, newSource.method.id === "ols-hc3" ? newSource.method.independence : null);
      add("algorithm", old.method.id === "ols-hc3" ? old.method.algorithm : null, newSource.method.id === "ols-hc3" ? newSource.method.algorithm : null);
    }
    add("seed", old.method.seed, newSource.method.seed);
    add("dataDictionary", old.dataDictionary, newSource.dataDictionary);
    const groupsOf = (source: ResultsSourceProjection) => source.method.id === "ols-hc3" ? [] : (source.statistics as AnalysisStatistics).groups.map(g => g.group);
    add("groups", groupsOf(old), groupsOf(newSource));
    add("unit", old.method.version === "2.0.0" || old.method.id === "welch-two-sample" ? old.method.preparation.dictionary.unit : null, newSource.method.version === "2.0.0" || newSource.method.id === "welch-two-sample" ? newSource.method.preparation.dictionary.unit : null);
    const modelChange = resultsOlsModelChange(old, newSource);
    const mappingCertain =
      modelChange === null &&
      old.ref.input.artifactId === newSource.ref.input.artifactId &&
      old.method.id === newSource.method.id && old.method.version === newSource.method.version &&
      kernelHash(old.method.id === "welch-two-sample" ? old.method.comparison : null) === kernelHash(newSource.method.id === "welch-two-sample" ? newSource.method.comparison : null) &&
      kernelHash(old.method.variables) ===
        kernelHash(newSource.method.variables) &&
      kernelHash(old.dataDictionary) === kernelHash(newSource.dataDictionary) &&
      kernelHash(old.method.version === "2.0.0" || old.method.id === "welch-two-sample" ? old.method.preparation.dictionary : null) === kernelHash(newSource.method.version === "2.0.0" || newSource.method.id === "welch-two-sample" ? newSource.method.preparation.dictionary : null) &&
      kernelHash(groupsOf(old)) === kernelHash(groupsOf(newSource));
    const conditionsChanged = conditionDiffs.some(
      (difference) => difference.status === "changed",
    );
    const applicableGroups = doc.groups.filter((group) => groupsOf(newSource).includes(group));
    const includeMissingGroup = doc.bindings.some((binding) => binding.sourceId === old.sourceId && binding.groupKind === "missing");
    const newBindings = buildResultsBindings(
      newSource,
      doc.metrics,
      applicableGroups,
      includeMissingGroup,
    );
    const metricDiffs: ResultsComparison["metricDiffs"] = doc.bindings
      .filter((binding) => binding.sourceId === old.sourceId)
      .map((binding) => {
        const next = newBindings.find((candidate) => resultsBindingTargetKey(candidate) === resultsBindingTargetKey(binding));
        return !mappingCertain || !next
          ? {
              metric: binding.metric,
              group: binding.group,
              ...(binding.groupKind ? { groupKind: binding.groupKind } : {}),
              ...(binding.termId ? { termId: binding.termId } : {}),
              before: binding.rawValue,
              after: next?.rawValue ?? null,
              status: "mapping_uncertain",
            }
          : {
              metric: binding.metric,
              group: binding.group,
              ...(binding.groupKind ? { groupKind: binding.groupKind } : {}),
              ...(binding.termId ? { termId: binding.termId } : {}),
              before: binding.rawValue,
              after: next.rawValue,
              status: Object.is(binding.rawValue, next.rawValue)
                ? "same"
                : "changed",
            };
      });
    const comparisonId = kernelHash({
      runId: doc.runId,
      candidateId: doc.candidateId,
      baseDraftId,
      baseDigest: kernelHash(doc),
      old: old.sourceId,
      next: newSource.sourceId,
      artifactId: v.artifactId,
      revisionId: v.revisionId,
    });
    const impacts: ResultsComparison["impacts"] = doc.blocks.map((block) => {
      if (modelChange && block.kind === "table")
        return { blockId: block.id, status: "review_required", reason: "模型条件已改变。仅在明确确认后用完整新模型表替换；不自动对应同名项。 / The model changed. Replace the whole table only after explicit confirmation; same-named terms are not automatically mapped.", defaultSelected: false };
      if (modelChange && block.id === "ols-method")
        return { blockId: block.id, status: "review_required", reason: "模型条件已改变。明确确认后可用新执行的方法说明整体更新。 / After explicit confirmation, the complete new method description can be substituted.", defaultSelected: false };
      if (!mappingCertain)
        return {
          blockId: block.id,
          status: "mapping_uncertain",
          reason:
            "输入对象、方法合同、变量含义或分组无法证明对应；保留原文并校准。 / Input identity, method contract, variable meaning or groups cannot be mapped with certainty.",
          defaultSelected: false,
        };
      if (block.kind === "table")
        return {
          blockId: block.id,
          status: "review_required",
          reason: old.method.id === "ols-hc3"
            ? "完整表格可由所选新运行确定填值；模型、样本、单位和 Student-t 近似推断须作者复核。 / The complete table can use the selected new run; review the model, sample, units, and approximate Student-t inference."
            : "完整表格可由同一新运行确定填值；单位未提供，处理条件和适用范围须作者复核。 / The complete table can be populated from one new run. Units are unknown; author review of conditions and scope is required.",
          defaultSelected: false,
        };
      if (
        block.kind === "observation" &&
        !conditionsChanged &&
        block.bindingIds.length &&
        block.bindingStatus === "verified" &&
        block.modelText.includes("{{result:")
      )
        return {
          blockId: block.id,
          status: "replaceable",
          reason: old.method.id === "ols-hc3"
            ? "模型与变量项可以对应；样本、单位和科学解释仍须作者复核。 / The model and term can be mapped; review the sample, units, and scientific interpretation."
            : "字段与分组精确对应，可确定填充数值；单位未知与科学解释仍待作者复核。 / Exact fields and groups map. Values can be populated; unknown units and scientific interpretation still require review.",
          defaultSelected: false,
        };
      return {
        blockId: block.id,
        status: "review_required",
        reason:
          "研究条件或结果已改变；保留作者文字，需复核数值语境及解释。 / Conditions or results changed; preserve the author's wording and review its numerical context and interpretation.",
        defaultSelected: false,
      };
    });
    const coherentBlockIds = doc.blocks
      .filter((block) => block.kind === "table")
      .map((block) => block.id);
    const comparison: ResultsComparison = {
      comparisonId,
      oldSource: old,
      newSource,
      conditionDiffs,
      metricDiffs,
      tableStatus: mappingCertain || modelChange ? "review_required" : "mapping_uncertain",
      impacts,
      updateChoices: ["table", "observation", "interpretation", "limitations"],
      coherentBlockIds,
      ...(modelChange ? { modelChange } : {}),
    };
    this.runs.repository.transaction(() => {
      const id = `results-comparison:${comparisonId}`;
      const prior = this.runs.repository.record(doc.runId, "message", id);
      const body = JSON.stringify({
        comparison,
        newSourceRef: newSource.ref,
        target: { artifactId: v.artifactId, revisionId: v.revisionId },
        baseDraftId,
      });
      const inputHash = kernelHash(body);
      if (prior) {
        if (prior.payload.inputHash !== inputHash)
          agentFail("idempotency_conflict");
        return;
      }
      const run = this.runs.read(doc.runId);
      this.runs.repository.add({
        schemaVersion: "1.0.0",
        id,
        projectId: this.projectId,
        runId: doc.runId,
        runEpoch: run.runEpoch,
        goalRevision: run.goalRevision,
        grantRevision: run.grantRevision,
        createdAt: new Date().toISOString(),
        actorKind: "user",
        kind: "message",
        payload: {
          messageId: id,
          senderId: "research-owner",
          recipientId: "research-owner",
          kind: "result",
          body,
          sourceRefs: [],
          status: "persisted",
          executed: true,
          inputHash,
        },
      });
    });
    return { base: projection(doc, baseDraftId, this.runs), comparison };
  }
  private compareOlsColumn(doc: ResultsDocument, target: { artifactId: string; revisionId: string }, column: "left" | "right", newSource: ResultsSourceProjection, persist = true) {
    const before = doc.olsComparison ?? agentFail("result_unproven"), index = column === "left" ? 0 : 1;
    const oldSource = doc.sources.find(source => source.sourceId === before.columns[index].sourceId) ?? agentFail("result_unproven");
    if (oldSource.sourceId === newSource.sourceId) agentFail("relation_mismatch");
    const savedDraft = this.runs.textRevisionDraft(doc.runId, doc.candidateId, "results");
    const baseDraftId = savedDraft ? (json(savedDraft.payload.body) as { draftId: string }).draftId : null;
    const adopted = this.materials.read(target);
    if (baseDraftId !== adopted.material.results?.draftCandidateId) agentFail("stale_revision");
    const chosen = before.columns.map((item, position) => position === index ? newSource : doc.sources.find(source => source.sourceId === item.sourceId) ?? agentFail("result_unproven")) as [ResultsSourceProjection, ResultsSourceProjection];
    const after = verifiedOlsComparison(this.runs, chosen, [before.columns[0].label, before.columns[1].label]);
    const conditionDiffs: ResultsComparison["conditionDiffs"] = [];
    const add = (field: string, previous: unknown, next: unknown) => conditionDiffs.push({ field, before: previous, after: next, status: previous === null || next === null ? "unknown" : kernelHash(previous) === kernelHash(next) ? "same" : "changed" });
    add("source", oldSource.ref, newSource.ref);
    add("method", oldSource.method, newSource.method);
    add("preparationCommitment", oldSource.preparationCommitment ?? null, newSource.preparationCommitment ?? null);
    add("sampleRelation", before.sampleRelation, after.sampleRelation);
    const newBindings = buildResultsBindings(newSource, doc.metrics, []);
    const matchingInput = kernelHash(oldSource.ref.input) === kernelHash(newSource.ref.input) && oldSource.ref.inputSnapshotDigest === newSource.ref.inputSnapshotDigest;
    const metricDiffs: ResultsComparison["metricDiffs"] = doc.bindings.filter(binding => binding.sourceId === oldSource.sourceId).map(binding => {
      const next = newBindings.find(candidate => resultsBindingTargetKey(candidate) === resultsBindingTargetKey(binding));
      const maps = next && matchingInput && binding.meaning === next.meaning && binding.unit !== null && binding.unit === next.unit;
      return { metric: binding.metric, group: binding.group, ...(binding.termId ? { termId: binding.termId } : {}), before: binding.rawValue, after: maps ? next.rawValue : null, status: !maps ? "mapping_uncertain" : Object.is(binding.rawValue, next.rawValue) ? "same" : "changed" };
    });
    const comparisonId = kernelHash({ runId: doc.runId, candidateId: doc.candidateId, baseDraftId, baseDigest: kernelHash(doc), target, column, after });
    const methodId = `ols-method-${column}`;
    const impacts: ResultsComparison["impacts"] = doc.blocks.map(block => {
      if (block.id === "results-table" || block.id === methodId) return { blockId: block.id, status: "review_required", reason: "仅替换所选列；重验整表、变量单位与样本关系。 / Replace only the selected column; reverify the complete table, variable units and sample relationship.", defaultSelected: false };
      if (block.sourceIds.includes(oldSource.sourceId)) return { blockId: block.id, status: "review_required", reason: "保留作者文字；模型变化后需要重新校准解释。 / Preserve author text and review its interpretation after the model changes.", defaultSelected: false };
      return { blockId: block.id, status: "current", reason: "未选列及文字保持原来源。 / The unselected column and text retain their original source.", defaultSelected: false };
    });
    const comparison: ResultsComparison = { comparisonId, oldSource, newSource, conditionDiffs, metricDiffs, tableStatus: "review_required", impacts, updateChoices: ["table", "observation", "interpretation", "limitations"], coherentBlockIds: ["results-table", methodId], modelChange: { requiresConfirmation: true, oldModelId: before.columns[index].modelId, newModelId: after.columns[index].modelId }, olsColumnChange: { column, before, after } };
    if (persist) this.runs.repository.transaction(() => {
      const id = `results-comparison:${comparisonId}`, prior = this.runs.repository.record(doc.runId, "message", id);
      const body = JSON.stringify({ comparisonDigest: kernelHash(comparison), column, newSourceRef: newSource.ref, target, baseDraftId }), inputHash = kernelHash(body);
      if (prior) { if (prior.payload.inputHash !== inputHash) agentFail("idempotency_conflict"); return; }
      const run = this.runs.read(doc.runId);
      this.runs.repository.add({ schemaVersion: "1.0.0", id, projectId: this.projectId, runId: doc.runId, runEpoch: run.runEpoch, goalRevision: run.goalRevision, grantRevision: run.grantRevision, createdAt: new Date().toISOString(), actorKind: "user", kind: "message", payload: { messageId: id, senderId: "research-owner", recipientId: "research-owner", kind: "result", body, sourceRefs: [], status: "persisted", executed: true, inputHash } });
    });
    return { base: projection(doc, baseDraftId, this.runs), comparison };
  }
  private adopted(ref: { artifactId: string; revisionId: string }) {
    const source = this.materials.read(ref),
      p = source.material.results;
    if (!p) agentFail("results_not_adopted");
    this.validateMaterial(source.material);
    const parsed = this.materials.candidate(p.draftCandidateId).material.parsed;
    const draft = parseDocument(
      json(this.materials.blob(parsed.digest, parsed.bytes).toString("utf8")),
      this.runs,
    );
    return { source, doc: draft };
  }
  selection(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.selectionInScope(input));
  }
  private verifyCorrectionForReview(doc: ResultsDocument, target?: { artifactId: string; revisionId: string } | null) {
    if (!doc.localDescriptive || !doc.comparison?.tableJoin || !doc.updateBlockIds?.includes(descriptiveInterpretationId)) return;
    if (!target) agentFail("results_binding_changed");
    const { doc: previous, source } = this.adopted(target);
    if (!previous.comparison?.tableJoin || source.material.results?.draftCandidateId !== doc.previousDraftId ||
        previous.candidateId !== doc.candidateId || previous.runId !== doc.runId || doc.version !== previous.version + 1 ||
        doc.comparisonBaseDraftId !== doc.previousDraftId) agentFail("results_binding_changed");
    const { correction } = verifyObservationCorrectionPairs(this.materials,
      [previous.comparison.oldSource.ref, previous.comparison.newSource.ref],
      [doc.comparison.oldSource.ref, doc.comparison.newSource.ref]);
    if (!correction.current) agentFail("stale_revision");
  }
  private selectionInScope(input: unknown) {
    const v = kernelRecord(input, [
      "runId",
      "candidateId",
      "requestId",
      "expectedDraftId",
      "target",
      "reason",
      "comparisonId",
      "updateBlockIds",
    ]);
    for (const key of ["runId", "candidateId", "requestId"]) agentId(v[key]);
    kernelText(v.reason, 4096);
    const view = this.read({ runId: v.runId, candidateId: v.candidateId });
    if (view.draftId !== v.expectedDraftId) agentFail("stale_revision");
    const doc = this.currentDoc(
        String(v.runId),
        String(v.candidateId),
        view.draftId,
      ),
      preview = projection(doc, view.draftId, this.runs);
    const target =
      v.target === null || v.target === undefined
        ? null
        : (kernelRecord(v.target, ["artifactId", "revisionId"]) as unknown as {
            artifactId: string;
            revisionId: string;
          });
    if (target) {
      agentId(target.artifactId);
      agentId(target.revisionId);
      const material = this.materials.read(target).material,
        artifact = this.materials
          .list()
          .artifacts.find((a) => a.id === target.artifactId);
      if (!material.results) agentFail("relation_mismatch");
      if (doc.localDescriptive && !doc.comparison?.tableJoin) agentFail("relation_mismatch");
      if (artifact?.activeRevisionId !== target.revisionId)
        agentFail("revision_baseline_changed");
    }
    this.verifyCorrectionForReview(doc, target);
    const updateBlockIds =
      v.updateBlockIds === undefined ? [] : v.updateBlockIds;
    if (
      !Array.isArray(updateBlockIds) ||
      updateBlockIds.length > 64 ||
      new Set(updateBlockIds).size !== updateBlockIds.length ||
      updateBlockIds.some((id) => !doc.blocks.some((block) => block.id === id))
    )
      agentFail("invalid_record");
    if (v.comparisonId !== undefined) {
      kernelText(v.comparisonId, 64);
      const record =
          this.runs.repository.record(
            doc.runId,
            "message",
            `results-comparison:${v.comparisonId}`,
          ) ?? agentFail("stale_revision"),
        body = kernelRecord(json(record.payload.body), [
          "comparison",
          "comparisonDigest",
          "column",
          "newSourceRef",
          "target",
          "baseDraftId",
        ]);
      const comparison = (body.comparison ?? doc.comparison) as ResultsComparison,
        newSource = verifySource(this.runs, body.newSourceRef);
      if (
        !target ||
        doc.comparison?.comparisonId !== v.comparisonId ||
        !comparisonRecordMatches(body, comparison) ||
        kernelHash(doc.comparison) !== kernelHash(comparison) ||
        comparison.comparisonId !== v.comparisonId ||
        body.baseDraftId !== doc.comparisonBaseDraftId ||
        kernelHash(doc.authorStatementReview?.target ?? body.target) !== kernelHash(target) ||
        newSource.sourceId !== comparison.newSource.sourceId ||
        doc.comparison.newSource.sourceId !== newSource.sourceId ||
        !doc.sources.some((source) => source.sourceId === newSource.sourceId)
      )
        agentFail("stale_revision");
      const savedIds = [...(doc.updateBlockIds ?? [])].sort(),
        requestedIds = (updateBlockIds as unknown[]).map(String).sort();
      if (kernelHash(savedIds) !== kernelHash(requestedIds))
        agentFail("stale_revision");
    } else if (
      doc.comparison ||
      doc.updateBlockIds?.length ||
      updateBlockIds.length
    ) {
      agentFail("stale_revision");
    }
    return {
      doc,
      preview,
      target,
      reason: v.reason,
      key: `results-review:${kernelHash(v)}`,
    };
  }
  private currentDoc(
    runId: string,
    candidateId: string,
    draftId: string | null,
  ) {
    if (!draftId) return getDoc(this.runs, runId, candidateId);
    const parsed = this.materials.candidate(draftId).material.parsed;
    const body = json(
      this.materials.blob(parsed.digest, parsed.bytes).toString("utf8"),
    );
    return parseDocument(body, this.runs);
  }
  async prepareCandidate(selection: ReturnType<KernelResults["selection"]>) {
    const { doc, preview, target, key } = selection;
    const current = this.read({
      runId: doc.runId,
      candidateId: doc.candidateId,
    });
    if (
      current.draftId !== preview.draftId ||
      current.previewHash !== preview.previewHash
    )
      agentFail("stale_revision");
    const draftId = preview.draftId ?? agentFail("invalid_record"),
      draft = this.materials.candidate(draftId);
    const derived = new Set<string>([
      draftId,
      ...(draft.material.derivedFromCandidateIds ?? []),
    ]);
    for (const source of doc.sources)
      derived.add(
        this.materials.read({
          artifactId: source.ref.input.artifactId,
          revisionId: source.ref.input.revisionId,
        }).material.candidateId,
      );
    const sourceRefs = doc.sources.map((s) => s.ref),
      resultProvenance: NonNullable<ManagedMaterial["results"]> = {
        kind: "results_draft",
        draftCandidateId: draftId,
        runId: doc.runId,
        candidateId: doc.candidateId,
        sourceRefs,
        ...(doc.comparison
          ? {
              comparisonId: doc.comparison.comparisonId,
              updateBlockIds: doc.updateBlockIds ?? [],
            }
          : {}),
        ...(target ? { target } : {}),
      };
    const text = renderMarkdown(doc),
      candidate = await this.materials.intake(
        {
          requestId: key,
          name: "Results.md",
          mode: "text",
          text,
          derivedFromCandidateIds: [...derived],
        },
        undefined,
        undefined,
        undefined,
        resultProvenance,
      );
    if (
      this.read({ runId: doc.runId, candidateId: doc.candidateId })
        .previewHash !== preview.previewHash
    )
      agentFail("stale_revision");
    if (
      target &&
      this.materials.list().artifacts.find((a) => a.id === target.artifactId)
        ?.activeRevisionId !== target.revisionId
    )
      agentFail("revision_baseline_changed");
    return candidate;
  }
  validateMaterial(material: ManagedMaterial) {
    const p = material.results;
    if (!p) return;
    const parsed = this.materials.candidate(p.draftCandidateId).material.parsed;
    const doc = parseDocument(
      json(this.materials.blob(parsed.digest, parsed.bytes).toString("utf8")),
      this.runs,
    );
    const expected = renderMarkdown(doc);
    if (material.original.digest !== kernelBytesHash(expected))
      agentFail("results_binding_changed");
    for (const ref of p.sourceRefs) verifySource(this.runs, ref);
    if (kernelHash(p.sourceRefs) !== kernelHash(doc.sources.map((s) => s.ref)))
      agentFail("results_binding_changed");
  }
  validatePreparedMaterial(material: ManagedMaterial) {
    const p = material.results;
    if (!p) return;
    this.validateMaterial(material);
    const saved = this.runs.textRevisionDraft(
      p.runId,
      p.candidateId,
      "results",
    );
    if (!saved) agentFail("stale_revision");
    const current = kernelRecord(json(saved.payload.body), [
      "candidateId",
      "draftId",
    ]);
    if (
      current.candidateId !== p.candidateId ||
      current.draftId !== p.draftCandidateId
    )
      agentFail("stale_revision");
    const parsed = this.materials.candidate(p.draftCandidateId).material.parsed;
    const doc = parseDocument(
      json(this.materials.blob(parsed.digest, parsed.bytes).toString("utf8")),
      this.runs,
    );
    this.verifyCorrectionForReview(doc, p.target);
    if (
      doc.runId !== p.runId ||
      doc.candidateId !== p.candidateId ||
      kernelHash(doc.sources.map((source) => source.ref)) !==
        kernelHash(p.sourceRefs) ||
      (doc.comparison?.comparisonId ?? undefined) !== p.comparisonId ||
      (doc.authorStatementReview && kernelHash(doc.authorStatementReview.target) !== kernelHash(p.target ?? null)) ||
      kernelHash(doc.comparison ? (doc.updateBlockIds ?? []) : []) !==
        kernelHash(p.updateBlockIds ?? [])
    )
      agentFail("stale_revision");
  }
}
