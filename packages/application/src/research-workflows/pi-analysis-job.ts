import {
  agentFail, kernelHash, kernelBytesHash, parsePiAnalysisRequest, piAnalysisCode,
  parsePiAnalysisPlan, createAnalysisExecutionManifest, createAnalysisNotebook,
  PI_ANALYSIS_LIMITS, type PiAnalysisPlan, type AnalysisExecutionIdentityInput,
  TEAM_ANALYSIS_ARTIFACT_NAMES, type KernelRuns,
} from "@sestina/core";
import type { ToolBroker, BrokerToolResult } from "../agent/tool-broker.js";
import { executionSnapshot, filesFor } from "./analysis-job.js";
import { probeAnalysisIsolation, runIsolatedAnalysis, isolatedAnalysisBackendId, ANALYSIS_ISOLATION_PROFILE, type AnalysisBackendResult } from "./analysis-backend.js";

export const PI_ANALYSIS_TOOL_DEFINITIONS = [
  { name: "propose_analysis", description: "Propose a local analysis plan. Supply complete visible Python code or a notebook with explicitly selected visible cells. Wait for user approval. Do not execute or invent results.", parameters: {
    type: "object", additionalProperties: false, required: ["artifactId", "revisionId", "format", "method", "dataDictionary", "expectedArtifacts"], properties: {
      artifactId: { type: "string" }, revisionId: { type: "string" }, format: { type: "string", enum: ["json", "csv"] },
      method: { type: "object", description: "schemaVersion/id/version/variables/missing/duplicates/seed. descriptive-statistics/1.0.0; exclude_value_keep_record; subject_group_value_keep_first or keep_all." },
      dataDictionary: { type: "object", additionalProperties: { type: "string" } }, code: { type: "string" }, notebook: { type: "string" },
      expectedArtifacts: { type: "array", minItems: 1, maxItems: 4, items: { type: "string", enum: ["statistics.json", "result.json", "result.csv", "result.txt"] } },
    },
  } },
  { name: "execute_analysis", description: "Execute an unchanged, user-approved product plan ID. Reads only its bound input; no paths, commands, environment overrides or approval fields.", parameters: { type: "object", additionalProperties: false, required: ["planId"], properties: { planId: { type: "string" } } } },
  { name: "read_analysis", description: "Read a same-run, user-approved analysis input snapshot or verified published code, execution manifest, reproduction record, or JSON/CSV/TXT output. Team reviewers use the owner's completed plan and may not execute it. Imported Notebook outputs and model-generated numbers are not execution results.", parameters: { type: "object", additionalProperties: false, required: ["planId", "artifactName", "offset", "limit"], properties: { planId: { type: "string" }, artifactName: { type: "string", enum: [...TEAM_ANALYSIS_ARTIFACT_NAMES, "input.json", "input.csv"] }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 6000 } } } },
];
const reproductionNotebook = (code: string) => createAnalysisNotebook(code, "Reproduction only. Execution evidence belongs to the bound Python Job; no inherited outputs or counts.");

interface ActivePiAnalysis { runId: string; planId: string; attemptId: string; taskId: string; agentId: string }
const activePiAnalyses = new WeakMap<KernelRuns, Map<string, ActivePiAnalysis>>();
function markPiAnalysisActive(runs: KernelRuns, plan: PiAnalysisPlan, attemptId: string) {
  let jobs = activePiAnalyses.get(runs);
  if (!jobs) { jobs = new Map(); activePiAnalyses.set(runs, jobs); }
  const key = `${plan.binding.runId}:${attemptId}`,
    active: ActivePiAnalysis = { runId: plan.binding.runId, planId: plan.planId, attemptId, taskId: plan.binding.taskId, agentId: plan.binding.agentId };
  jobs.set(key, active);
  return () => {
    if (jobs.get(key) === active) jobs.delete(key);
    if (jobs.size === 0) activePiAnalyses.delete(runs);
  };
}

/** Adds only this process's live owner/job fact to the durable Kernel projection. */
export function analysisPlansForApplication(runs: KernelRuns, runId: string) {
  return runs.analysisPlans(runId).map(item => {
    if (!item.team || !item.current || !item.approved || item.team.execution.status !== "unknown") return item;
    const attemptId = item.execution.attemptId,
      live = attemptId ? activePiAnalyses.get(runs)?.get(`${runId}:${attemptId}`) : undefined;
    if (live?.runId !== runId || live.planId !== item.plan.planId || live.attemptId !== attemptId ||
      live.taskId !== item.team.ownerTaskId || live.agentId !== item.team.ownerAgentId) return item;
    return { ...item, team: { ...item.team, execution: { ...item.team.execution, status: "running" as const } } };
  });
}

function inputFor(broker: ToolBroker, artifactId: string, revisionId: string, format: string) {
  const material = broker.scope().materials.find(m => m.artifactId === artifactId && m.revisionId === revisionId) ?? agentFail("permission_denied");
  const source = broker.runs.workflowMaterial(broker.fence.runId, artifactId);
  if (!source.fragments.length || source.fragments.length !== material.fragmentIds.length || source.fragments.some(f => !material.fragmentIds.includes(f.id)) || source.fragments.length > 128) agentFail("source_parse_incomplete");
  // Every derived result inherits every input source, even before the first read.
  const refs: unknown[] = [];
  for (const fragment of source.fragments) {
    const actual = broker.runs.source(broker.fence, artifactId, revisionId, fragment.id);
    broker.restoreSources([actual.sourceRef]);
    refs.push(actual.sourceRef);
  }
  return { material, source, refs, snapshot: executionSnapshot(source, format) };
}
export function analysisToolSources(broker: ToolBroker, name: string, input: Record<string, unknown>) {
  const request = name === "propose_analysis"
    ? parsePiAnalysisRequest(input)
    : name === "execute_analysis"
      ? broker.runs.authorizedAnalysis(broker.fence, String(input.planId)).request
      : broker.runs.analysisForRead(broker.fence, String(input.planId)).request;
  return inputFor(broker, request.artifactId, request.revisionId, request.format).refs;
}
export async function proposePiAnalysis(broker: ToolBroker, input: unknown): Promise<BrokerToolResult> {
  const request = parsePiAnalysisRequest(input), run = broker.runs.assertFence(broker.fence);
  const { material, source, snapshot, refs } = inputFor(broker, request.artifactId, request.revisionId, request.format);
  const isolation = await probeAnalysisIsolation();
  broker.runs.assertFence(broker.fence);
  const code = piAnalysisCode(request);
  const identity = {
    schemaVersion: "1.0.0" as const,
    binding: { projectId: run.projectId, runId: run.id, taskId: broker.fence.taskId ?? "task", agentId: broker.fence.agentId ?? "coordinator", goalRevision: run.goalRevision, grantRevision: run.grantRevision, revocationEpoch: run.revocationEpoch, scopeHash: kernelHash(run.scope) },
    request, input: { digest: material.contentHash, originalDigest: source.material.original.digest, snapshotDigest: kernelBytesHash(snapshot), parser: source.material.parser, permissionVersion: material.permissionVersion, outbound: material.outbound },
    code, codeDigest: kernelBytesHash(code), backend: isolatedAnalysisBackendId(), environment: isolation.environment,
    resources: { ...ANALYSIS_ISOLATION_PROFILE, taskJobs: 8, taskArtifacts: 64, taskAnalysisMs: 40000 }, profileDigest: isolation.profileDigest,
    permissions: { read: "approved_input_snapshot" as const, write: "fixed_output_slots" as const, network: false as const, subprocesses: false as const },
  };
  const plan = parsePiAnalysisPlan({ ...identity, planId: `analysis_${kernelHash(identity)}` });
  broker.runs.saveAnalysisPlan(broker.fence, plan, refs);
  const approved = broker.runs.analysisPlans(run.id).find(p => p.plan.planId === plan.planId)?.approved === true;
  broker.awaitingAnalysis = !approved;
  return { text: JSON.stringify({ planId: plan.planId, planDigest: kernelHash(plan), status: approved ? "approved" : "approval_required", plan, isolation: { support: isolation.support, reason: isolation.reason }, instruction: "Only statistics.json/result.json/result.csv/result.txt output slots; read input.json or input.csv. No inherited notebook outputs. User approval is local execution permission, not outbound permission." }), sources: broker.provenance(), progressKey: plan.planId };
}
function observedJob(broker: ToolBroker, plan: PiAnalysisPlan) {
  const job = broker.runs.repository.records(broker.fence.runId, "attempt").find(a => a.payload.requestId === `analysis:${plan.planId}`) ?? agentFail("permission_denied");
  if (!["response_received", "settled"].includes(String(job.payload.state))) agentFail("operation_unknown");
  const result = job.payload.result as { outcome: AnalysisBackendResult; manifest: ReturnType<typeof createAnalysisExecutionManifest>; elapsedMs: number };
  const prepared = (job.payload.input as { arguments: { manifest: ReturnType<typeof createAnalysisExecutionManifest> } }).arguments.manifest;
  const checked = createAnalysisExecutionManifest(result.manifest);
  if (job.goalRevision !== plan.binding.goalRevision || checked.executionIdentity !== result.manifest.executionIdentity || result.manifest.executionIdentity !== prepared.executionIdentity || kernelHash(result.manifest.identity) !== kernelHash(prepared.identity) || result.manifest.identity.codeDigest !== plan.codeDigest || result.manifest.identity.inputSnapshotDigest !== plan.input.snapshotDigest || result.manifest.status !== result.outcome.status || result.outcome.backend !== plan.backend) agentFail("source_changed");
  const evidence = result.outcome.executionEvidence;
  if (result.outcome.status === "completed" && (evidence?.codeDigest !== plan.codeDigest || evidence.inputDigest !== plan.input.snapshotDigest || evidence.profileDigest !== plan.profileDigest || evidence.runtimeExecutableDigest !== plan.environment.runtimeExecutableDigest)) agentFail("source_changed");
  for (const file of result.outcome.artifacts ?? []) {
    if (kernelBytesHash(file.text) !== file.digest || Buffer.byteLength(file.text) !== file.bytes || !result.manifest.artifacts.some(a => a.name === file.name && a.digest === file.digest && a.bytes === file.bytes)) agentFail("source_changed");
  }
  return { job, result };
}
function publish(broker: ToolBroker, plan: PiAnalysisPlan) {
  const { job, result } = observedJob(broker, plan);
  // Publication belongs to this persisted Job, independent of transcript order
  // or other materials the model happened to read before an interruption.
  const refs = job.payload.sources as unknown[];
  const notebook = reproductionNotebook(plan.code);
  const files = filesFor(plan.code, notebook, result.outcome);
  const references = files.map(file => {
    const c = broker.runs.candidate(broker.fence, `analysis-file:${plan.planId}:${file.name}`, { ...file, rootHandle: broker.scope().candidateRootHandle, opinion: null }, refs);
    return { name: file.name, candidateId: c.id, digest: c.payload.digest, bytes: c.payload.bytes };
  });
  const manifest = broker.runs.candidate(broker.fence, `analysis-manifest:${plan.planId}`, { name: "execution-manifest.json", text: JSON.stringify(result.manifest), rootHandle: broker.scope().candidateRootHandle, opinion: null }, refs);
  const { snapshot } = inputFor(broker, plan.request.artifactId, plan.request.revisionId, plan.request.format);
  broker.runs.candidate(broker.fence, `analysis-reproduction:${plan.planId}`, { name: "reproduction.json", text: JSON.stringify({ format: "sestina-reproduction", schemaVersion: "1.0.0", plan, jobAttemptId: job.id, manifest: result.manifest, files: [{ name: `input.${plan.request.format}`, text: snapshot }, ...files], inputReferences: refs, notebookExecution: "not_executed" }), rootHandle: broker.scope().candidateRootHandle, opinion: null }, refs);
  return { text: JSON.stringify({ planId: plan.planId, jobAttemptId: job.id, executionIdentity: result.manifest.executionIdentity, status: result.outcome.status, reason: result.outcome.reason, artifacts: references, manifestCandidateId: manifest.id, elapsedMs: result.elapsedMs }), sources: broker.provenance(), progressKey: result.manifest.executionIdentity };
}
export async function executePiAnalysis(broker: ToolBroker, planId: string): Promise<BrokerToolResult> {
  const plan = broker.runs.authorizedAnalysis(broker.fence, planId);
  const { snapshot, source, refs } = inputFor(broker, plan.request.artifactId, plan.request.revisionId, plan.request.format);
  if (kernelBytesHash(snapshot) !== plan.input.snapshotDigest) agentFail("source_changed");
  const identity: AnalysisExecutionIdentityInput = {
    schemaVersion: "1.0.0", projectId: plan.binding.projectId, runId: plan.binding.runId, taskId: plan.binding.taskId, agentId: plan.binding.agentId, goalRevision: plan.binding.goalRevision,
    inputs: [{ materialId: plan.request.artifactId, revision: plan.request.revisionId, digest: plan.input.digest, originalDigest: plan.input.originalDigest, parser: source.material.parser }],
    method: plan.request.method, codeDigest: plan.codeDigest, backend: plan.backend,
    environment: { ...plan.environment, planId, profileDigest: plan.profileDigest, runtime: "python", dependencies: "standard_library_only" },
    limits: { maxInputBytes: Number(plan.resources.maxInputBytes), maxOutputBytes: Number(plan.resources.maxOutputBytes), timeoutMs: Number(plan.resources.timeoutMs), memoryBytes: Number(plan.resources.memoryBytes), cpuSeconds: Number(plan.resources.cpuSeconds), maxFiles: 4, maxProcesses: 1 },
    dataDictionary: plan.request.dataDictionary, permissions: { read: "approved_input_snapshot", write: "managed_candidates", network: false, subprocesses: false }, expectedArtifacts: ["analysis.py", "analysis.ipynb", ...plan.request.expectedArtifacts], inputSnapshotDigest: plan.input.snapshotDigest,
  };
  const prepared = createAnalysisExecutionManifest({ identity, status: "prepared", exitCode: null, artifacts: [], safeLog: [], unfinishedSteps: ["execution", "publication"] });
  const job = broker.runs.reserveAnalysis(broker.fence, planId, { name: "analysis_job", arguments: { manifest: prepared } }, refs);
  if (["response_received", "settled"].includes(String(job.payload.state))) return publish(broker, plan);
  const abort = new AbortController();
  const timer = setInterval(() => { try { broker.runs.assertFence(broker.fence); } catch { abort.abort(); } }, 50);
  // Include native probing/startup time in the cumulative analysis wall budget.
  const remainingMs = PI_ANALYSIS_LIMITS.executionMs - (broker.runs.budget(broker.fence.runId).analysis?.elapsedMsKnown ?? 0);
  const budgetTimer = setTimeout(() => { abort.abort(); }, Math.max(1, remainingMs));
  const started = performance.now();
  let clearActive: (() => void) | undefined;
  try {
    broker.runs.dispatch(broker.fence, job.id);
    clearActive = markPiAnalysisActive(broker.runs, plan, job.id);
    let outcome = await runIsolatedAnalysis({ text: snapshot, format: plan.request.format, method: plan.request.method, code: plan.code, signal: abort.signal, expectedRuntimeIdentityDigest: plan.environment.runtimeIdentityDigest,
      beforeExecute: () => { abort.signal.throwIfAborted(); broker.runs.authorizedAnalysis(broker.fence, planId); } });
    if (outcome.status === "completed" && plan.request.expectedArtifacts.some(name => !outcome.artifacts?.some(a => a.name === name))) outcome = { ...outcome, status: "failed", reason: "expected_output_missing" };
    const files = filesFor(plan.code, reproductionNotebook(plan.code), outcome);
    const manifest = createAnalysisExecutionManifest({ identity, status: outcome.status, exitCode: outcome.exitCode, artifacts: files.map(a => ({ name: a.name, digest: kernelBytesHash(a.text), bytes: Buffer.byteLength(a.text) })), safeLog: outcome.safeLog, unfinishedSteps: ["user_method_and_result_review"] });
    broker.runs.observe(broker.fence, job.id, { outcome, manifest, elapsedMs: Math.ceil(performance.now() - started) });
    broker.runs.settle(broker.fence.runId, job.id);
    broker.runs.assertFence(broker.fence);
    return publish(broker, plan);
  } catch (error) {
    const current = broker.runs.repository.record(broker.fence.runId, "attempt", job.id);
    if (!["response_received", "settled"].includes(String(current?.payload.state))) broker.runs.observe(broker.fence, job.id, null, "analysis_result_unknown");
    throw error;
  } finally { clearActive?.(); clearInterval(timer); clearTimeout(budgetTimer); }
}
export function readPiAnalysis(broker: ToolBroker, input: { planId: string; artifactName: string; offset: number; limit: number }): BrokerToolResult {
  const grant = broker.runs.analysisReadGrant(broker.fence, input.planId),
    plan = grant.plan,
    bound = inputFor(broker, plan.request.artifactId, plan.request.revisionId, plan.request.format);
  let candidateId: string | null = null, digest: string, bytes: number, text: string,
    analysisReference: { planId: string; artifactName: string } | null = null;
  if (input.artifactName === `input.${plan.request.format}`) {
    text = bound.snapshot;
    digest = kernelBytesHash(text);
    bytes = Buffer.byteLength(text);
    if (digest !== plan.input.snapshotDigest) agentFail("source_changed");
  } else {
    const artifact = grant.artifacts.find((item) => item.name === input.artifactName) ?? agentFail("source_missing"),
      candidate = broker.runs.repository.record(broker.fence.runId, "candidate", artifact.candidateId) ?? agentFail("source_missing");
    // analysisReadGrant has already checked this candidate's schema-aware owner binding in the Kernel.
    if (candidate.actorKind !== "runtime" || candidate.goalRevision !== grant.directionRevision || candidate.payload.name !== artifact.name || candidate.payload.digest !== artifact.digest || candidate.payload.bytes !== artifact.bytes)
      agentFail("source_changed");
    text = broker.runs.candidateText(broker.fence.runId, candidate.id);
    digest = kernelBytesHash(text);
    bytes = Buffer.byteLength(text);
    if (digest !== artifact.digest || bytes !== artifact.bytes) agentFail("source_changed");
    candidateId = candidate.id;
    analysisReference = artifact.analysisReference;
  }
  const nextOffset = input.offset + input.limit < text.length ? input.offset + input.limit : null;
  return {
    text: JSON.stringify({
      planId: plan.planId,
      planDigest: grant.planDigest,
      ownerTaskId: grant.ownerTaskId,
      ownerAgentId: grant.ownerAgentId,
      directionRevision: grant.directionRevision,
      approvalMessageId: grant.approvalMessageId,
      attemptId: grant.attemptId,
      jobAttemptId: grant.attemptId,
      executionIdentity: grant.executionIdentity,
      codeDigest: plan.codeDigest,
      input: plan.input,
      status: "completed",
      artifact: { name: input.artifactName, candidateId, digest, bytes },
      analysisReference,
      text: text.slice(input.offset, input.offset + input.limit),
      nextOffset,
    }),
    sources: broker.provenance(),
    progressKey: `${grant.attemptId}:${input.artifactName}:${input.offset}`,
  };
}
