import {
  agentFail,
  kernelBytesHash,
  kernelHash,
  kernelRecord,
  parseAnalysisMethod,
  type AgentRecord,
  type AgentRun,
  type AgentScope,
  type AnalysisExecutionIdentityInput,
} from "@sestina/research";
import { executionSnapshot, previewAnalysisPreparationForCommitment } from "./kernel-analysis-preparation.js";
import { verifyOlsCommonOrigins } from "./kernel-analysis-comparison-origins.js";
import type { KernelRuns } from "./kernel-runs.js";

/**
 * A fixed OLS Job reads a complete, authorized material snapshot directly.
 * Its recorded source anchor is a real located broker read; the proof of all
 * cells is the immutable input snapshot and preparation, re-derived here from
 * the complete granted fragment index. No Provider receives these raw bytes.
 */
export function verifyOlsSourceSnapshot(
  runs:KernelRuns, run:AgentRun, job:AgentRecord, identity:AnalysisExecutionIdentityInput, scope:AgentScope,
) {
  const key=kernelHash({run,job,identity,scope});
  return runs.sourceVerification(`ols-snapshot:${key}`,()=>verifyOlsSourceSnapshotExact(runs,run,job,identity,scope));
}
function verifyOlsSourceSnapshotExact(runs:KernelRuns,run:AgentRun,job:AgentRecord,identity:AnalysisExecutionIdentityInput,scope:AgentScope) {
  const workflow=run.scope.workflow;
  if (workflow?.kind!=="analysis" || workflow.config.backend!=="isolated_python" || workflow.config.execution!==undefined || parseAnalysisMethod(identity.method).id!=="ols-hc3" || identity.inputs.length!==1) agentFail("result_unproven");
  const jobInput=job.payload.input as {name?:unknown}|null;
  if (jobInput?.name!=="analysis_job") agentFail("result_unproven");
  const input=identity.inputs[0]; if (!input || typeof input.revision!=="string" || !input.originalDigest || !input.parser || !identity.inputSnapshotDigest || !identity.preparation) agentFail("result_unproven");
  if (identity.preparation.version==="2.0.0" && identity.preparation.commonSample.agreement.origins) verifyOlsCommonOrigins(runs,identity.preparation.commonSample.agreement.origins);
  const lookup=(materials:AgentScope["materials"])=>materials.find(item=>item.artifactId===input.materialId && item.revisionId===input.revision) ?? agentFail("permission_denied");
  const current=lookup(run.scope.materials), scoped=lookup(scope.materials), granted=lookup(runs.repository.grant(run.id,job.grantRevision).scope.materials);
  const actual=runs.workflowMaterial(run.id,input.materialId);
  if (current.contentHash!==input.digest || granted.contentHash!==input.digest || scoped.contentHash!==input.digest || current.permissionVersion!==granted.permissionVersion || scoped.permissionVersion!==current.permissionVersion || actual.material.parsed.digest!==input.digest || actual.material.original.digest!==input.originalDigest || actual.material.parser!==input.parser || actual.material.privacyVersion!==current.permissionVersion) agentFail("source_changed");
  const ids=actual.fragments.map(fragment=>fragment.id);
  const complete=(candidate:readonly string[])=>{
    const selected=new Set(candidate);
    return candidate.length===ids.length && selected.size===candidate.length && ids.every(id=>selected.has(id));
  };
  if (!ids.length || new Set(ids).size!==ids.length || !complete(current.fragmentIds) || !complete(granted.fragmentIds) || !complete(scoped.fragmentIds)) agentFail("source_not_fully_read");
  const refs=job.payload.sources;
  if (!Array.isArray(refs) || refs.length!==1) agentFail("source_not_read");
  const ref=kernelRecord(refs[0],["schemaVersion","projectId","artifactId","revisionId","digest","originalDigest","fragmentId","locator","availability","permissionVersion"]);
  if (ref.projectId!==run.projectId || ref.artifactId!==input.materialId || ref.revisionId!==input.revision || !scoped.fragmentIds.includes(String(ref.fragmentId))) agentFail("source_changed");
  const anchor=runs.workflowMaterial(run.id,input.materialId,String(ref.fragmentId));
  if (!anchor.sourceRef || kernelHash(anchor.sourceRef)!==kernelHash(ref)) agentFail("source_changed");
  const format=String(workflow.config.format), snapshot=executionSnapshot(actual,format);
  const prepared=previewAnalysisPreparationForCommitment(actual,{artifactId:input.materialId,revisionId:input.revision,format,method:identity.method},identity.preparation);
  if (kernelBytesHash(snapshot)!==identity.inputSnapshotDigest || prepared.prepared?.status!=="ready" || prepared.source.digest!==identity.preparation.sourceDigest || prepared.confirmationDigest!==identity.preparation.confirmationDigest || prepared.preparedSnapshotDigest!==identity.preparation.snapshotDigest || kernelHash(identity.preparation)!==kernelHash(workflow.config.preparation)) agentFail("source_changed");
  // Verify the actual managed preparation artifact as well as re-deriving it.
  // Only its checked final record locations can establish a sample relation.
  const observation=kernelRecord(job.payload.result,["outcome","manifest","elapsedMs"]);
  const manifest=kernelRecord(observation.manifest,["schemaVersion","executionIdentity","identity","status","exitCode","artifacts","safeLog","unfinishedSteps"]);
  if (!Array.isArray(manifest.artifacts)) agentFail("result_unproven");
  const listed=manifest.artifacts.filter((entry:unknown)=>entry && typeof entry==="object" && (entry as {name?:unknown}).name==="preparation.json");
  const candidates=runs.repository.records(run.id,"candidate").filter(item=>item.payload.name==="preparation.json" && item.payload.status==="indexed");
  if (listed.length!==1 || candidates.length!==1 || !prepared.prepared.snapshotText) agentFail("source_missing");
  const artifact=kernelRecord(listed[0],["name","digest","bytes"]),candidate=candidates[0] ?? agentFail("source_missing");
  const text=runs.candidateText(run.id,candidate.id),bytes=Buffer.byteLength(text);
  if (candidate.actorKind!=="runtime" || candidate.projectId!==run.projectId || candidate.runId!==run.id || candidate.goalRevision!==job.goalRevision || candidate.grantRevision!==job.grantRevision || candidate.taskId!==job.taskId || candidate.agentId!==job.agentId || kernelHash(candidate.payload.sources)!==kernelHash(job.payload.sources) || text!==prepared.prepared.snapshotText || artifact.digest!==identity.preparation.snapshotDigest || artifact.bytes!==bytes || candidate.payload.digest!==artifact.digest || candidate.payload.bytes!==bytes || kernelBytesHash(text)!==artifact.digest) agentFail("source_changed");
  return prepared;
}
