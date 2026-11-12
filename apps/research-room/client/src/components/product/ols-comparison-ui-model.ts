import type { AgentRunDto } from "../../api/agent-dto.js";
import type { ResultsSourceDto, ResultsSourceRefDto } from "../../api/results-dto.js";
import type { OlsCommonSamplePreviewDto } from "../../api/workflow-dto.js";

/** New selections may use only drafts; a stored origin remains selectable
 * solely to restore its already frozen pair even if that Run later advanced. */
export function olsConfigurationChoiceState(run:Pick<AgentRunDto,"status">,frozenOrigin:boolean):"unexecuted"|"unavailable"|"frozen_origin" {
  if (frozenOrigin) return "frozen_origin";
  return run.status === "draft" ? "unexecuted" : "unavailable";
}

/** A settled Run without an actual verified result is not a successful model. */
export function commonSampleExecutionState(run: Pick<AgentRunDto,"id"|"status"|"lastError">, sources: readonly ResultsSourceDto[]): "verified_result" | "pending" | "no_verified_result" | "verification_required" {
  if (sources.some(source => source.ref.runId === run.id)) return "verified_result";
  if (["draft","ready","running","awaiting_user","uncertain","pause_requested","cancel_requested"].includes(run.status) || run.status === "paused" && run.lastError === null) return "pending";
  if (["cancelled","failed"].includes(run.status) || run.status === "paused" && run.lastError !== null) return "no_verified_result";
  return "verification_required";
}

function sortedJson(value:unknown):unknown {
  if (Array.isArray(value)) return value.map(sortedJson);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([,item])=>item!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,sortedJson(item)]));
  return value;
}
function equalJson(left:unknown,right:unknown) {return JSON.stringify(sortedJson(left))===JSON.stringify(sortedJson(right));}

/** Never infer an absent column's original scope from the other column. */
export function commonSampleCreationSource(
  common:OlsCommonSamplePreviewDto,side:0|1,runs:readonly AgentRunDto[],sources:readonly ResultsSourceDto[],original:AgentRunDto|undefined,retryRunId:string,originalRef?:ResultsSourceRefDto,
):{status:"ready"|"blocked"|"select_retry_run"|"select_original_configuration"|"configuration_mismatch"|"legacy_origin_unavailable";run?:AgentRunDto} {
  const origin=common.commitments[side]?.commonSample?.agreement.origins?.[side];
  if (!origin) return {status:"legacy_origin_unavailable"};
  const prior=runs.filter(run=>{
    const workflow=run.scope.workflow;
    return !run.forgotten && workflow?.kind==="analysis" && workflow.config.preparation?.commonSample?.agreementDigest===common.agreementDigest && workflow.config.preparation.commonSample.side===side;
  });
  if (prior.some(run=>commonSampleExecutionState(run,sources)!=="no_verified_result")) return {status:"blocked"};
  let selected:AgentRunDto|undefined;
  if (prior.length>1) {
    selected=prior.find(run=>run.id===retryRunId);
    if (!selected) return {status:"select_retry_run"};
  } else if (prior.length===1) selected=prior[0];
  else {
    if (!original) return {status:"select_original_configuration"};
    if (original.id!==origin.runId || (origin.kind==="configuration" && originalRef!==undefined) || (origin.kind==="result" && (!originalRef || !equalJson(originalRef,origin.sourceRef)))) return {status:"configuration_mismatch"};
    selected=original;
  }
  const workflow=selected?.scope.workflow;
  if (!selected || selected.forgotten || workflow?.kind!=="analysis") return {status:"configuration_mismatch"};
  const config=workflow.config,[artifactId,revisionId]=config.sourceKey.split(":");
  const material=selected.scope.materials.find(item=>item.artifactId===artifactId && item.revisionId===revisionId);
  if (artifactId!==common.source.artifactId || revisionId!==common.source.revisionId || config.format!==common.source.format || material?.contentHash!==common.source.digest || !equalJson(config.method,common.methods[side]) || (prior.length ? !equalJson(config.preparation,common.commitments[side]) : config.preparation?.version!=="1.0.0")) return {status:"configuration_mismatch"};
  return {status:"ready",run:selected};
}
