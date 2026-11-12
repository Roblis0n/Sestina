import {
  agentFail, agentId, kernelHash, kernelRecord, parseAnalysisMethod, parseAnalysisPreparationCommitment,
  parseResultsSourceRef, resultsOlsModelId,
  type OlsCommonSampleOrigin,
} from "@sestina/research";
import type { KernelRuns } from "./kernel-runs.js";
import { previewAnalysisPreparationSource } from "./kernel-analysis-preparation.js";
import { resolveResultsSource } from "./kernel-results.js";

/** A selected configuration must remain the same saved Run and input, even if
 * an otherwise identical model was created by another Run. */
function checkedOriginal(runs:KernelRuns,runId:string) {
  const run=runs.read(runId), workflow=run.scope.workflow;
  if (run.forgotten || workflow?.kind!=="analysis") agentFail("source_missing");
  if (run.goalRevision===1) {
    if (kernelHash({requestId:run.requestId,projectSessionId:run.projectSessionId,goal:run.goal,scope:run.scope})!==run.inputHash) agentFail("source_changed");
  } else if (!run.grantRevision) agentFail("result_unproven");
  if (run.grantRevision) {
    const grant=runs.repository.grant(run.id,run.grantRevision);
    if (grant.goalRevision!==run.goalRevision || kernelHash(grant.scope)!==kernelHash(run.scope)) agentFail("source_changed");
  }
  const method=parseAnalysisMethod(workflow.config.method), preparation=parseAnalysisPreparationCommitment(workflow.config.preparation,method);
  if (method.id!=="ols-hc3" || preparation.version!=="1.0.0") agentFail("invalid_record");
  const [artifactId="",revisionId=""]=String(workflow.config.sourceKey).split(":"), scoped=run.scope.materials.find(item=>item.artifactId===artifactId && item.revisionId===revisionId) ?? agentFail("permission_denied");
  const source=runs.workflowMaterial(runId,artifactId);
  if (scoped.contentHash!==source.material.parsed.digest || scoped.permissionVersion!==source.material.privacyVersion) agentFail("source_changed");
  const ids=new Set(scoped.fragmentIds);
  if (ids.size!==scoped.fragmentIds.length || ids.size!==source.fragments.length || source.fragments.some(fragment=>!ids.has(fragment.id))) agentFail("source_parse_incomplete");
  const actual=previewAnalysisPreparationSource(source,{artifactId,revisionId,format:String(workflow.config.format),method});
  if (actual.prepared?.status!=="ready" || actual.confirmationDigest!==preparation.confirmationDigest || actual.preparedSnapshotDigest!==preparation.snapshotDigest || actual.source.digest!==preparation.sourceDigest) agentFail("source_changed");
  return {run,workflow,method,source,artifactId,revisionId};
}

export function captureOlsCommonOrigin(runs:KernelRuns,input:unknown,mode:"new"|"frozen"="new") {
  const value=kernelRecord(input,["kind","runId","sourceRef"]);
  let runId:string,sourceRef:unknown=null,modelId:string|null=null;
  if (value.kind==="result") {
    if (value.runId!==undefined) agentFail("invalid_record");
    const ref=parseResultsSourceRef(value.sourceRef);
    const result=resolveResultsSource(runs,ref);
    if (result.method.id!=="ols-hc3" || result.status!=="completed") agentFail("result_unproven");
    runId=ref.runId;sourceRef=result.ref;modelId=resultsOlsModelId(result);
  } else if (value.kind==="configuration") {
    if (value.sourceRef!==undefined) agentFail("invalid_record");
    agentId(value.runId);runId=value.runId;
  } else return agentFail("invalid_record");
  const checked=checkedOriginal(runs,runId);
  if (value.kind==="configuration" && mode==="new" && (checked.run.status!=="draft" || checked.run.runEpoch!==0 || checked.run.grantRevision!==0 || runs.repository.records(runId,"attempt").length!==0)) agentFail("configuration_not_unexecuted");
  const origin:OlsCommonSampleOrigin={kind:value.kind,runId,inputHash:checked.run.inputHash,goalRevision:checked.run.goalRevision,scopeDigest:kernelHash(checked.run.scope),workflow:{...checked.workflow,kind:"analysis"},sourceRef,modelId};
  return {...checked,origin};
}

/** Re-resolve a frozen origin rather than trusting a renderer-supplied name,
 * source ref, Run snapshot or matching method title. */
export function verifyOlsCommonOrigins(runs:KernelRuns,origins:readonly OlsCommonSampleOrigin[]) {
  runs.sourceVerification(`ols-common-origins:${kernelHash(origins)}`,()=>{verifyOlsCommonOriginsExact(runs,origins);});
}
function verifyOlsCommonOriginsExact(runs:KernelRuns,origins:readonly OlsCommonSampleOrigin[]) {
  if (origins.length!==2) agentFail("invalid_record");
  for (const origin of origins) {
    const selection=origin.kind==="result" ? {kind:"result",sourceRef:origin.sourceRef} : {kind:"configuration",runId:origin.runId};
    const actual=captureOlsCommonOrigin(runs,selection,"frozen");
    if (kernelHash(actual.origin)!==kernelHash(origin)) agentFail("source_changed");
  }
}
