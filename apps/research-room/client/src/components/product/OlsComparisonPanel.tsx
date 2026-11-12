import { useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeAgentRun, type AgentRunDto } from "../../api/agent-dto.js";
import { decodeOlsCommonSamplePreview, type AnalysisOlsMethodDto, type OlsCommonSamplePreviewDto, type WorkflowInputDto } from "../../api/workflow-dto.js";
import { decodeOlsComparisonPreview, decodeResults, type OlsComparisonPreviewDto, type ResultsSourceDto, type ResultsViewDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import { OlsComparisonTable, OlsModelConditions } from "./OlsComparisonTable.js";
import { olsReason } from "./OlsResultsTable.js";
import { commonSampleCreationSource, commonSampleExecutionState, olsConfigurationChoiceState } from "./ols-comparison-ui-model.js";

type AnalysisWorkflow = Extract<WorkflowInputDto, {kind: "analysis"}>;
interface Choice { key: string; run: AgentRunDto; method: AnalysisOlsMethodDto; workflow: AnalysisWorkflow; source?: ResultsSourceDto; configurationState?: ReturnType<typeof olsConfigurationChoiceState> }

export function OlsComparisonPanel({ projectId, en, readOnly, sources, runs, onCreated, onDraft, refresh }: {
  projectId: string; en: boolean; readOnly: boolean; sources: ResultsSourceDto[]; runs: AgentRunDto[];
  onCreated: (run: AgentRunDto) => void; onDraft: (view: ResultsViewDto) => void; refresh: () => Promise<ResultsSourceDto[]>;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [keys,setKeys] = useState<[string,string]>(["",""]), [labels,setLabels] = useState<[string,string]>(["",""]),
    [result,setResult] = useState<OlsComparisonPreviewDto>(), [common,setCommon] = useState<OlsCommonSamplePreviewDto>(),
    [confirmed,setConfirmed] = useState(false), [goal,setGoal] = useState(""), [busy,setBusy] = useState(false), [error,setError] = useState(""),
    [restoreChoice,setRestoreChoice] = useState(""), [restoredRunId,setRestoredRunId] = useState(""),
    [retryRuns,setRetryRuns] = useState<[string,string]>(["",""]), [locallyCreated,setLocallyCreated] = useState<AgentRunDto[]>([]);
  const pending = useRef(new Map<string,{requestId:string;validUntil:string}>());
  const choices: Choice[] = [];
  const frozenOrigins=restoredRunId ? common?.commitments[0]?.commonSample?.agreement.origins ?? [] : [];
  for (const source of sources) {
    const run = runs.find(item => item.id === source.ref.runId), workflow = run?.scope.workflow;
    if (source.method.id === "ols-hc3" && run && workflow?.kind === "analysis") choices.push({key:`result:${source.sourceId}`,run,method:source.method,workflow,source});
  }
  for (const run of runs) {
    const workflow=run.scope.workflow;
    const frozenOrigin=frozenOrigins.some(origin=>origin.kind==="configuration" && origin.runId===run.id);
    if (workflow?.kind === "analysis" && workflow.config.method.id === "ols-hc3" && !run.forgotten && (frozenOrigin || !sources.some(source => source.ref.runId === run.id))) choices.push({key:`config:${run.id}`,run,method:workflow.config.method,workflow,configurationState:olsConfigurationChoiceState(run,frozenOrigin)});
  }
  const selected = keys.map(key => choices.find(choice => choice.key === key));
  const savedPairs = runs.filter(run=>!run.forgotten && run.scope.workflow?.kind === "analysis" && Boolean(run.scope.workflow.config.preparation?.commonSample));
  const restrictedSelection = selected.some(choice=>choice?.workflow.config.preparation?.version === "2.0.0");
  const labelsDistinct = labels[0].trim() !== labels[1].trim();
  const ready = Boolean(selected[0] && selected[1] && selected.every(choice=>Boolean(choice?.source) || choice?.configurationState==="unexecuted") && keys[0] !== keys[1] && labelsDistinct && labels.every(label => label.trim() && new TextEncoder().encode(label).byteLength <= 256));
  const invalidate = () => { setResult(undefined); setCommon(undefined); setConfirmed(false); setRestoredRunId(""); setRetryRuns(["",""]); };
  const act = async (work:()=>Promise<void>) => { setBusy(true); setError(""); try { await work(); } catch (e) { setError(`${say("操作未完成，所选配置已保留。", "The operation did not complete; selected settings are retained.")} (${e && typeof e === "object" && "code" in e ? String(e.code) : e instanceof Error ? e.message : "operation_failed"})`); } finally { setBusy(false); } };
  const request = (key:string) => { let value=pending.current.get(key); if (!value) { value={requestId:crypto.randomUUID(),validUntil:new Date(Date.now()+7_200_000).toISOString()}; pending.current.set(key,value); } return value; };
  const commonRuns = (side:number) => common ? [...runs,...locallyCreated.filter(local=>!runs.some(run=>run.id===local.id))].filter(run => { const w=run.scope.workflow; return w?.kind === "analysis" && w.config.preparation?.commonSample?.agreementDigest === common.agreementDigest && w.config.preparation.commonSample.side === side && !run.forgotten; }) : [];
  return <details className="ols-comparison-panel" data-testid="ols-comparison-panel">
    <summary>{say("两个 OLS 模型 → 样本关系与并列表", "Two OLS models → sample relationship and table")}</summary>
    <p>{say("明确选择左右两个模型并命名。已核验结果与待执行配置分开标识；保存、预览和写作均不执行分析。常见用途是基础模型与加入控制变量的模型。", "Explicitly select and name a left and right model. Verified results and unexecuted settings are distinguished. Saving, previewing and writing do not execute analysis. A typical comparison is a base model and a model adding controls.")}</p>
    <p>{say("新配对只接受已核验结果，或尚未授权执行的草稿配置；其他运行状态不能当作未执行。", "New pairs accept verified results or unapproved draft settings only; other Run states are not treated as unexecuted.")}</p>
    {savedPairs.length > 0 && <fieldset disabled={busy || readOnly}><legend>{say("恢复已冻结的共同样本配置", "Restore frozen common-sample settings")}</legend><label>{say("已保存的双模型配置", "Saved two-model settings")}<select aria-label={say("已保存的双模型配置", "Saved two-model settings")} value={restoreChoice} onChange={event=>{setRestoreChoice(event.target.value);}}><option value="">{say("明确选择一项已保存配置", "Explicitly choose saved settings")}</option>{savedPairs.map(run=>{const w=run.scope.workflow;const saved=w?.kind === "analysis" ? w.config.preparation?.commonSample : undefined;return <option key={run.id} value={run.id}>{saved?.agreement.labels.join(" / ")} · {saved?.side===0?say("左", "Left"):say("右", "Right")} · {run.id}</option>;})}</select></label><Button disabled={!restoreChoice} onClick={()=>void act(async()=>{
      const preview=await researchRoomApi.kernel(projectId,"workflow_ols_common_preview",{input:{runId:restoreChoice}},decodeOlsCommonSamplePreview);
      setCommon(preview);setConfirmed(false);setResult(undefined);setKeys(["",""]);setRetryRuns(["",""]);setLabels(preview.labels);setRestoredRunId(restoreChoice);
    })}>{say("核验并恢复所选冻结配置", "Verify and restore selected frozen settings")}</Button>{restoredRunId && <Button onClick={()=>{invalidate();setRestoreChoice("");}}>{say("退出恢复，重新选择模型", "Exit recovery and choose models")}</Button>}<p>{say("恢复原有左右顺序、标签、条件与独立进度。恢复不会重新执行，也不会重新选择伙伴或扩展样本。", "Restore the saved order, labels, conditions and independent progress. Restoration does not execute, choose a new partner or expand the sample.")}</p></fieldset>}
    <fieldset disabled={busy || readOnly}><legend>{say("冻结两模型与左右顺序", "Freeze two models and left–right order")}</legend>
      {!labelsDistinct && labels.every(label=>label.trim()) && <p role="status">{say("请给左右模型使用不同标签，便于在论文表头中区分。", "Use distinct labels so the two model columns can be distinguished.")}</p>}
      <Button onClick={() => void act(async()=>{await refresh();if (restoredRunId) setConfirmed(false); else invalidate();})}>{say("刷新双模型来源", "Refresh two-model sources")}</Button>
      <div className="ols-model-pair">{([0,1] as const).map(side => <div key={side}>
        <label>{say(side===0?"左模型来源":"右模型来源",side===0?"Left model source":"Right model source")}<select aria-label={say(side===0?"左模型来源":"右模型来源",side===0?"Left model source":"Right model source")} value={keys[side]} onChange={event=>{const next:[string,string]=[...keys];next[side]=event.target.value;setKeys(next);if (restoredRunId) {setResult(undefined);setConfirmed(false);} else invalidate();}}><option value="">{say("明确选择一个模型", "Explicitly choose a model")}</option>{choices.map(choice=><option key={choice.key} value={choice.key} disabled={choice.key===keys[side===0?1:0] || choice.configurationState==="unavailable"}>{choice.source?say("已核验真实结果", "Verified actual result"):choice.configurationState==="frozen_origin"?say("恢复先前冻结的配置", "Restore previously frozen settings"):choice.configurationState==="unexecuted"?say("未执行配置（草稿）", "Unexecuted settings (draft)"):say("无核验结果，不可用于新配对", "No verified result; unavailable for a new pair")} · {choice.run.status} · {choice.run.goal} · {choice.run.id}</option>)}</select></label>
        <label>{say(side===0?"左模型标签":"右模型标签",side===0?"Left model label":"Right model label")}<input aria-label={say(side===0?"左模型标签":"右模型标签",side===0?"Left model label":"Right model label")} maxLength={128} disabled={Boolean(restoredRunId)} value={labels[side]} onChange={event=>{const next:[string,string]=[...labels];next[side]=event.target.value;setLabels(next);invalidate();}} /></label>
        {selected[side] && <><p>{selected[side].source?say("已执行并核验；保留原 Run 和输出。", "Executed and verified; the original Run and output are retained."):selected[side].configurationState==="frozen_origin"?say("这是当时明确冻结的原配置，可用于恢复既有组；该 Run 现在的状态另行显示。", "This is the explicitly frozen original configuration, available to restore the existing pair; its current Run status is shown separately."):selected[side].configurationState==="unexecuted"?say("这是尚未授权执行的草稿配置。", "These are draft settings that have not been authorized for execution."):say("该 Run 没有可核验结果，不能用作新的待执行配置。", "This Run has no verified result and cannot be selected as new unexecuted settings.")}</p><OlsModelConditions method={selected[side].method} label={labels[side] || say(side===0?"左模型条件":"右模型条件",side===0?"Left model conditions":"Right model conditions")} en={en} /></>}
      </div>)}</div>
      <div className="kernel-actions">
        <Button disabled={Boolean(restoredRunId) || !ready || !selected.every(item=>item?.source)} onClick={()=>void act(async()=>{
          const [left,right]=selected;if (!left?.source || !right?.source) return;
          setResult(await researchRoomApi.kernel(projectId,"workflow_ols_comparison_preview",{input:{leftRef:left.source.ref,rightRef:right.source.ref,leftLabel:labels[0],rightLabel:labels[1]}},decodeOlsComparisonPreview));
        })}>{say("核验实际样本关系与并列表", "Verify actual sample relationship and table")}</Button>
        <Button disabled={Boolean(restoredRunId) || !ready || restrictedSelection} onClick={()=>void act(async()=>{
          const [left,right]=selected;if (!left || !right) return;
          const [artifactId,revisionId]=left.workflow.config.sourceKey.split(":"), [rightArtifact,rightRevision]=right.workflow.config.sourceKey.split(":");
          if (artifactId!==rightArtifact || revisionId!==rightRevision || left.workflow.config.format!==right.workflow.config.format) throw Error("cross_source_common_sample_unsupported");
          const selection=(choice:Choice)=>choice.source ? {kind:"result",sourceRef:choice.source.ref} : {kind:"configuration",runId:choice.run.id};
          const preview=await researchRoomApi.kernel(projectId,"workflow_ols_common_preview",{input:{selections:[selection(left),selection(right)],labels}},decodeOlsCommonSamplePreview);
          setCommon(preview);setConfirmed(false);
        })}>{say("准备共同样本预览", "Prepare common-sample preview")}</Button>
      </div>
      {restrictedSelection && <p role="status">{say("所选项已应用共同样本规则。本轮支持比较它们的实际结果，或从上方恢复原冻结配置；不支持把已限制样本重新配对来准备另一交集。", "A selected model already has a common-sample restriction. Compare its actual result or restore the original frozen settings above. Re-pairing already restricted samples into another intersection is not supported.")}</p>}
    </fieldset>
    {result && <><OlsComparisonTable comparison={result.comparison} en={en} /><fieldset disabled={busy || readOnly}><legend>{say("本地结果写作", "Local results writing")}</legend><label>{say("双模型写作目的", "Two-model writing purpose")}<textarea aria-label={say("双模型写作目的", "Two-model writing purpose")} rows={2} value={goal} onChange={event=>{ setGoal(event.target.value); }} /></label><Button disabled={!goal.trim()} onClick={()=>void act(async()=>{
      const key=JSON.stringify({comparison:result.comparison,goal}), req=request(key), [left,right]=result.comparison.columns;
      const view=await researchRoomApi.kernel(projectId,"workflow_ols_comparison_local",{input:{requestId:req.requestId,leftRef:left.ref,rightRef:right.ref,leftLabel:left.label,rightLabel:right.label,writingGoal:goal}},decodeResults);
      onDraft(view);pending.current.delete(key);await refresh();
    })}>{say("生成本地双模型表与说明稿", "Generate local two-model table and text")}</Button></fieldset></>}
    {common && <section aria-label={say("共同样本准备与独立执行", "Common-sample preparation and independent execution")}>
      <h4>{say("共同样本准备", "Common-sample preparation")}</h4>
      <p>{say("两份原完整案例的交集", "Intersection of the two original complete-case sets")}: {common.relation.commonCount} · {say("左原样本／右原样本", "Original left / right sample")}: {common.relation.leftCount} / {common.relation.rightCount}</p>
      <div className="workflow-table-scroll ols-common-sample-flow" tabIndex={0} role="region" aria-label={say("共同样本流", "Common-sample flow")}><table><thead><tr><th>{say("模型", "Model")}</th><th>{say("原完整案例", "Original complete cases")}</th><th>{say("模型自身缺失排除", "Own missing exclusions")}</th><th>{say("共同规则新增排除", "Additional common exclusions")}</th><th>{say("最终 n", "Final n")}</th><th>{say("限制后状态", "Restricted status")}</th></tr></thead><tbody>{common.models.map((model,side)=><tr key={side}><th scope="row">{common.labels[side]}</th><td>{model.originalValidRows}</td><td>{model.ownMissingExcludedRows}</td><td>{model.commonExcludedRows}</td><td>{model.finalRows}</td><td>{common.estimability[side]?.status === "estimable" ? say("系数可估计，推断仍按实际结果", "Coefficients estimable; inference follows actual result") : olsReason(common.estimability[side]?.reason,en)}</td></tr>)}</tbody></table></div>
      <p>{say("各自缺失规则按原模型独立应用，再取交集；规则差异不会被合并。没有填补缺失、删除异常值或调整变量。两次新计算会先应用同一冻结记录选择，原 Run 保留。", "Each model's missing rules are applied independently before intersection; different rules are retained. No imputation, outlier deletion or variable adjustment occurs. Both new calculations apply the same frozen record selection before estimation; original Runs are retained.")}</p>
      {common.status!=="empty" && !common.commitments[0]?.commonSample?.agreement.origins && <p role="status">{say("旧版历史协议未记录原始 Run 选择，只能查看；请明确选择原模型以建立新的共同样本配置。", "This historical agreement did not record the original Run selections and is read-only. Select the original models explicitly to create new common-sample settings.")}</p>}
      {!!common.ruleDifferences.length && <section aria-label={say("必须核对的缺失规则差异", "Missing-rule differences requiring review")}><h5>{say("共同字段的规则不同，分别保留并取交集", "Shared fields have different rules; retain both and intersect")}</h5>{common.ruleDifferences.map(difference=><p key={difference.field}>{difference.field} · {common.labels[0]}: {JSON.stringify(difference.leftMarkers)} · {common.labels[1]}: {JSON.stringify(difference.rightMarkers)}</p>)}</section>}
      <details><summary>{say("核对冻结条件与各字段缺失规则", "Inspect frozen settings and field-specific missing rules")}</summary><div className="ols-model-pair">{common.methods.map((method,side)=><OlsModelConditions key={side} method={method} label={common.labels[side] ?? ""} en={en} />)}</div><p>{say("准备协议摘要", "Preparation agreement digest")}: {common.agreementDigest}</p><p>{say("确切输入版本", "Exact input revision")}: {common.source.revisionId} · {common.source.parser}</p>{common.commitments[0]?.commonSample?.agreement.origins ? common.commitments[0].commonSample.agreement.origins.map((origin,side)=><p key={origin.runId}>{common.labels[side]} · {origin.kind==="result"?say("所选已核验结果", "Selected verified result"):say("所选待执行配置", "Selected unexecuted settings")} · Run {origin.runId}{origin.modelId && <> · modelId {origin.modelId} · {say("输出摘要", "Output digest")} {origin.sourceRef?.output.digest}</>}</p>) : <p role="status">{say("旧版历史协议未记录原始 Run 选择，只能查看；请明确选择原模型以建立新的共同样本配置。", "This historical agreement did not record the original Run selections and is read-only. Select the original models explicitly to create new common-sample settings.")}</p>}</details>
      {common.status === "empty" ? <p role="status">{say("交集为空，不能创建共同样本执行。", "The intersection is empty; common-sample execution cannot be created.")}</p> : <>
        <label><input type="checkbox" data-testid="ols-common-confirm" checked={confirmed} disabled={busy || readOnly} onChange={event=>{ setConfirmed(event.target.checked); }} />{say("我已逐一核对左右模型条件、各自缺失规则及新增排除，明确确认以该冻结交集分别准备两个新 Run；执行仍需逐项授权。", "I reviewed both model conditions, each missing rule and additional exclusions, and explicitly confirm this frozen intersection for two separate new Runs. Each execution still requires its own authorization.")}</label>
        <div className="ols-model-pair">{([0,1] as const).map(side=>{
          const prior=commonRuns(side), selectedSource=commonSampleCreationSource(common,side,prior,sources,selected[side]?.run,retryRuns[side],selected[side]?.source?.ref);
          return <section key={side}><h5>{common.labels[side]}</h5>{prior.map(run=><div key={run.id}><p>{run.id} · {commonSampleExecutionState(run,sources)==="verified_result" ? say("已核验真实结果", "Verified actual result") : commonSampleExecutionState(run,sources)==="no_verified_result" ? say("该项未成功，记录保留", "This item did not succeed; records retained") : commonSampleExecutionState(run,sources)==="verification_required" ? say("结果状态待核验，禁止据此重跑", "Result verification required; rerun blocked") : run.status} {run.lastError ? `(${run.lastError})` : ""}</p><Button onClick={()=>{ onCreated(run); }}>{commonSampleExecutionState(run,sources)==="verified_result"?say("查看已完成结果", "View completed result"):say("打开此项授权／继续入口", "Open this authorization / continuation")}</Button></div>)}
          {prior.length>1 && prior.every(run=>commonSampleExecutionState(run,sources)==="no_verified_result") && <label>{say("明确选择此列要继续的原 Run", "Explicitly choose this column's Run to continue")}<select aria-label={say("明确选择此列要继续的原 Run", "Explicitly choose this column's Run to continue")} value={retryRuns[side]} onChange={event=>{const next:[string,string]=[...retryRuns];next[side]=event.target.value;setRetryRuns(next);setConfirmed(false);}}><option value="">{say("选择一项未成功的运行", "Select an unsuccessful Run")}</option>{prior.map(run=><option key={run.id} value={run.id}>{run.id} · {run.status} · {run.lastError ?? ""}</option>)}</select></label>}
          {selectedSource.status==="select_original_configuration" && <p role="status">{say("此列尚未创建。请在上方明确选择该列原配置，然后重新确认冻结条件。", "This column has not been created. Explicitly select its original settings above, then reconfirm the frozen conditions.")}</p>}
          {selectedSource.status==="configuration_mismatch" && <p role="status">{say("所选原 Run、输出、来源版本、解析格式或完整模型条件与冻结记录不一致；请另行明确选择。", "The selected original Run, output, source revision, parse format or complete model conditions do not match the frozen record; choose again.")}</p>}
          <Button disabled={!confirmed || busy || readOnly || selectedSource.status!=="ready"} onClick={()=>void act(async()=>{
            const choice=selectedSource.run, commitment=common.commitments[side],workflow=choice?.scope.workflow;
            if (!choice || !commitment || workflow?.kind!=="analysis") return;
            const key=`common:${common.agreementDigest}:${side}`, req=request(key);
            const run=await researchRoomApi.kernel(projectId,"agent_create",{input:{...req,goal:`${common.labels[side]} · ${say("共同样本 OLS＋HC3", "Common-sample OLS + HC3")}`,materials:choice.scope.materials.map(material=>({...material,outbound:false})),workflow:{...workflow,revision:1,config:{...workflow.config,method:common.methods[side],backend:"isolated_python",preparation:commitment}},budget:{...choice.scope.budget,concurrency:1}}},decodeAgentRun);
            pending.current.delete(key);setLocallyCreated(current=>[...current.filter(item=>item.id!==run.id),run]);onCreated(run);await refresh();
          })}>{say(side===0?"保存左模型共同样本配置":"保存右模型共同样本配置",side===0?"Save left common-sample settings":"Save right common-sample settings")}</Button></section>;
        })}</div>
        <p>{say("两项分别保留进度。已成功项不会自动重跑；失败或取消后可打开对应任务的继续入口。", "Progress is retained independently. A successful model is never rerun automatically; open the corresponding task to continue after failure or cancellation.")}</p>
      </>}
    </section>}
    {error && <p role="alert" className="inline-error">{error}</p>}
  </details>;
}
