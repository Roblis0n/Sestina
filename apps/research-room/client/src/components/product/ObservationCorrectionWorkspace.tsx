import { useCallback, useEffect, useRef, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { decodeAgentRun } from "../../api/agent-dto.js";
import { decodeReview, type KernelReviewDto } from "../../api/kernel-dto.js";
import type { RevisionDeliveryEntryPointDto, RevisionDeliveryNavigationDto } from "../../api/revision-delivery-dto.js";
import { sameAnalysisRun } from "../../api/analysis-units-dto.js";
import {
  correctionVersionKey, decodeCorrectionList, decodeCorrectionPage, decodeCorrectionPlan, decodeObservationCorrection, sameCorrectionVersion,
  type CorrectionListDto, type CorrectionPageDto, type CorrectionPlanDto, type CorrectionVersionKey, type ObservationCorrectionDto,
} from "../../api/observation-correction-dto.js";
import {
  decodeCorrectionImpact, decodeCorrectionPaperWorkspace, decodeCorrectionReplyWorkspace, type CorrectionImpactDto,
  type CorrectionPaperWorkspaceDto, type CorrectionReplyWorkspaceDto,
} from "../../api/correction-publication-dto.js";
import { Button } from "../primitives/Button.js";
import { correctionMaterialHref, correctionNumberText, correctionPairKey, ObservationCorrectionAnalysis } from "./ObservationCorrectionAnalysis.js";
import { correctionPageLimit, correctionPreviewMatches, correctionSelection, emptyObservationEdit, ObservationCorrectionDifference, ObservationCorrectionEditor } from "./ObservationCorrectionEditor.js";
import { ObservationCorrectionPaper } from "./ObservationCorrectionPaper.js";
import { ObservationCorrectionReplies } from "./ObservationCorrectionReplies.js";
import { correctionProgress } from "./ObservationCorrectionProgress.js";
import "../../styles/observation-correction.css";

type Step = "material" | "analysis" | "paper" | "reply";
interface ManuscriptDraft { manuscriptId: string; draftId: string }

export function correctionWorkspaceHref(version?: CorrectionVersionKey) {
  return `/project/research-correction${version ? `?${new URLSearchParams({ artifact: version.artifactId, revision: version.revisionId }).toString()}` : ""}`;
}

function displayError(error: unknown, en: boolean) {
  const codes = error instanceof ResearchRoomApiError ? [...error.reasons, error.code] : error instanceof Error ? [error.message] : [];
  const messages: Record<string, [string, string]> = {
    invalid_observation_correction_projection: ["返回结果与所选版本或运行不一致。请重新读取工作区。", "The returned data does not match the selected version or run. Reload the workspace."],
    source_changed: ["记录中的来源已经变化。请重新读取前后版本。", "The recorded source changed. Reload the two versions."],
    stale_revision: ["所选版本已经变化。请重新读取审议和进度。", "The selected version changed. Reload the Review and progress."],
    stale_object: ["有新的材料版本已采纳。请重新核对当前版本。", "A new material version was adopted. Verify the current version."],
    review_preview_changed: ["预览已经失效，请使用当前证据重新预览。", "The preview is out of date. Preview again with the current evidence."],
    result_unproven: ["缺少能够核验这一结果的运行或来源。", "The run or source needed to verify this result is unavailable."],
    relation_mismatch: ["所选来源与稿件、图表或原交付中的版本关系无法核实。", "The selected source could not be matched to the manuscript, figure, or previous delivery."],
    revision_baseline_changed: ["稿件或既有交付的正式版本已经变化。请重新核对底稿。", "The adopted manuscript or previous delivery has changed. Verify the base revision."],
    table_join_csv_required: ["所选材料缺少可读的 UTF-8 CSV 原始记录。", "The selected material lacks readable original UTF-8 CSV records."],
    invalid_payload: ["该操作的来源或输入无法核验。请检查当前步骤及已采纳版本。", "The source or input could not be verified. Check this step and its adopted versions."],
    confirmation_declined: ["本次确认已取消。", "Confirmation was cancelled."],
  };
  const code = codes.find(value => Object.hasOwn(messages, value));
  return (code ? messages[code]?.[en ? 1 : 0] : undefined) ?? (en ? "This action could not be completed. Reload the workspace to check the saved progress." : "本次操作未完成。请重新读取工作区，核对已保存的进度。");
}

function Impact({ impact, en, onRun, onHistory, onManuscript }: {
  impact: CorrectionImpactDto; en: boolean; onRun: (id: string) => void; onHistory: (entry: RevisionDeliveryEntryPointDto) => void; onManuscript: (value: ManuscriptDraft) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const preferred = impact.papers.filter(paper => paper.active || paper.history.length > 0);
  const archived = impact.papers.filter(paper => !paper.active && !paper.history.length);
  const titles = [...new Map(impact.papers.map(paper => [paper.manuscriptId, paper.title])).values()];
  return <details className="correction-inset">
    <summary>{say("关联范围", "Affected work")} · {say("运行", "Runs")} {impact.runs.length} · {say("稿件", "Manuscripts")} {titles.length} · {say("稿件版本", "Manuscript versions")} {impact.papers.length}
      {impact.unavailable.length > 0 && <> · {say("待核实", "Unverified")} {impact.unavailable.length}</>}
      {titles.length > 0 && <small className="correction-impact-titles">{titles.slice(0, 3).join(" · ")}{titles.length > 3 && " …"}</small>}
    </summary>
    <p>{say("以下稿件引用了原运行。统计值是否改变，需分别比较。交付附件保留原版本，更新范围由你选择。", "These manuscripts cite the original runs. Compare individual results to see what changed. Previous attachments are preserved. You choose which work to update.")}</p>
    {impact.runs.some(run => run.record) && <div className="correction-table" tabIndex={0}>
      <table><caption>{say("这条观测在更正前的实际用途", "How the original analyses used this record")}</caption>
        <thead><tr>{(en ? ["Mapping", "Record", "Match", "Group", "Value", "Overall mean"] :
          ["对照表", "原记录", "匹配", "分组", "数值", "总体均值"]).map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{impact.runs.map(({ sourceRef, referenceVersion, record }) => record && <tr key={sourceRef.runId}>
          <th scope="row">{referenceVersion === null ? say("直接分析", "Direct") : "v" + String(referenceVersion)}</th>
          <td>#{record.sourceRecord} {record.subject}</td>
          <td>{referenceVersion === null ? "—" : record.referenceRecord === null ? say("未匹配", "Unmatched") : "#" + String(record.referenceRecord)}</td>
          <td>{record.group ?? say("缺失或未分组", "Missing or ungrouped")}</td>
          <td>{record.value === null ? say("缺失", "Missing") : correctionNumberText(record.value, en)}</td>
          <td>{record.status === "included" ? say("计入", "Included") : record.status === "missing_value" ? say("缺失，未计入", "Missing, excluded") : say("重复，未计入", "Duplicate, excluded")}
            {!record.valueField && <> · {say("更正字段另需复核", "Check the edited field separately")}</>}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {preferred.map(paper => <article key={paper.baseDraftId}>
      <h3>{paper.title} · v{paper.version}{paper.active ? say(" · 当前", " · Current") : ""}</h3>
      <Button type="button" variant="quiet" onClick={() => { onManuscript({ manuscriptId: paper.manuscriptId, draftId: paper.baseDraftId }); }}>{say("查看稿件版本", "Open manuscript version")}</Button>
      {paper.history.map((history, index) => <details key={history.historyId}>
        <summary>{say("原返修交付", "Previous revision delivery")} {index + 1} · {history.replyCount} {say("项正式答复", "formal replies")}</summary>
        <Button type="button" variant="quiet" onClick={() => { onHistory({ manuscriptId: paper.manuscriptId, draftId: paper.baseDraftId, historyId: history.historyId, focus: "history" }); }}>{say("打开原交付与附件", "Open previous delivery and attachments")}</Button>
        {history.attachments.map((attachment, attachmentIndex) => <Button key={`${attachment.itemId}:${attachment.revisionId}`} type="button" variant="quiet" onClick={() => { onHistory({
          manuscriptId: paper.manuscriptId, draftId: paper.baseDraftId, historyId: history.historyId, focus: "opinions", itemId: attachment.itemId, replyRevisionId: attachment.revisionId,
        }); }}>{say("查看旧观测明细所依据的答复", "Open the reply linked to the previous observation attachment")} {attachmentIndex + 1}</Button>)}
        {history.files.length > 0 && <ul>{history.files.map(file => <li key={file}>{file}</li>)}</ul>}
      </details>)}
    </article>)}
    {impact.runs.length > 0 && <details><summary>{say("原运行、统计依据与成果", "Original runs, statistical evidence and outputs")} · {impact.runs.length}</summary>
      {impact.runs.map((run, index) => <article key={run.sourceRef.jobAttemptId}>
        <h3>{run.derivedName}{run.referenceVersion !== null && ` · ${say("对照表", "Mapping")} v${run.referenceVersion}`}</h3>
        <p>{say("有效观测／主体／均值", "Valid records / subjects / mean")} · {run.summary.effectiveRows} / {correctionNumberText(run.summary.distinctSubjects, en)} / {correctionNumberText(run.summary.recordMean, en)}
          {run.summary.supplement && <> · {say("主体等权", "Equal-subject")} {correctionNumberText(run.summary.supplement.subjectMean, en)}</>}</p>
        <Button type="button" variant="quiet" onClick={() => { onRun(run.sourceRef.runId); }}>{say("查看原运行", "Open original run")} {index + 1}</Button>
        {(run.results.length > 0 || run.figures.length > 0) && <details><summary>{say("关联的 Results 与图形", "Linked Results and figures")} · {run.results.length + run.figures.length}</summary><ul>
          {run.resultMaterials.map(material => <li key={material.revisionId}><a href={correctionMaterialHref(material)}>Results · {material.name}</a></li>)}
          {run.figureMaterials.map(material => <li key={material.revisionId}><a href={correctionMaterialHref(material)}>{say("图形", "Figure")} · {material.name}</a></li>)}
        </ul></details>}
        {run.uses.length > 0 && <details><summary>{say("稿件与正式答复的引用", "Citations in manuscripts and formal replies")} · {run.uses.length}</summary><ul>
          {run.uses.map((use, useIndex) => <li key={useIndex}>{use.title} · v{use.version} · {use.excerpt}</li>)}
        </ul></details>}
      </article>)}
    </details>}
    {archived.length > 0 && <details><summary>{say("其他历史稿件版本", "Other historical manuscript versions")} · {archived.length}</summary>
      <ul>{archived.map(paper => <li key={paper.baseDraftId}><Button type="button" variant="quiet" onClick={() => { onManuscript({ manuscriptId: paper.manuscriptId, draftId: paper.baseDraftId }); }}>
        {paper.title} · v{paper.version}</Button></li>)}</ul>
    </details>}
    {impact.unavailable.length > 0 && <details><summary>{say("待核实的来源", "Sources requiring verification")} · {impact.unavailable.length}</summary>
      <ul>{impact.unavailable.map((entry, index) => <li key={index}>{entry}</li>)}</ul>
    </details>}
  </details>;
}

function preferredPaper(papers: CorrectionImpactDto["papers"]) {
  const active = papers.filter(paper => paper.active);
  if (active.length === 1) return active[0];
  if (papers.length === 1) return papers[0];
  const previous = papers.filter(paper => paper.history.length > 0);
  if (previous.length === 1) return previous[0];
  // An adopted correction can make the original manuscript historical. Keep
  // recovering the most recent linked delivery on that same manuscript line.
  if (previous.length && new Set(previous.map(paper => paper.manuscriptId)).size === 1) {
    return previous.reduce((latest, paper) => paper.version > latest.version ? paper : latest);
  }
  return undefined;
}

export function ObservationCorrectionWorkspace({ projectId, en, readOnly, search, navigate, onReview, onReviewId, onRun, onManuscript, onOpinion, onDelivery }: {
  projectId: string; en: boolean; readOnly: boolean; search: string; navigate: (href: string) => void;
  onReview: (review: KernelReviewDto, draft?: ManuscriptDraft) => void; onReviewId: (id: string, draft?: ManuscriptDraft) => void;
  onRun: (id: string, resumeAnalysis?: boolean) => void; onManuscript: (value: ManuscriptDraft) => void;
  onOpinion: (target: RevisionDeliveryNavigationDto, entry: RevisionDeliveryEntryPointDto) => void; onDelivery: (entry: RevisionDeliveryEntryPointDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [list, setList] = useState<CorrectionListDto>();
  const [page, setPage] = useState<CorrectionPageDto>();
  const [preview, setPreview] = useState<ObservationCorrectionDto>();
  const [edit, setEdit] = useState(emptyObservationEdit);
  const [impact, setImpact] = useState<CorrectionImpactDto>();
  const [planValue, setPlan] = useState<{ key: string; value: CorrectionPlanDto }>();
  const [paperValue, setPaperView] = useState<{ key: string; value: CorrectionPaperWorkspaceDto }>();
  const [replyValue, setReplyView] = useState<{ key: string; value: CorrectionReplyWorkspaceDto }>();
  const [refresh, setRefresh] = useState(0);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadErrors, setLoadErrors] = useState<Record<string, string>>({});
  const live = useRef(true), writing = useRef(false), dirty = useRef(false);
  const markDirty = useCallback((value: boolean) => { dirty.current = value; }, []);
  const selected = new URLSearchParams(search);
  const artifactId = selected.get("artifact");
  const revisionId = selected.get("revision");
  const candidateId = selected.get("candidate");
  const correction = candidateId ? list?.corrections.find(value => value.candidateId === candidateId) : undefined;
  const sourceReviewId = correction?.reviewId;
  const canWrite = !readOnly && correction?.current !== false;
  const source = correction?.observation ?? list?.observations.find(value => value.artifactId === artifactId && value.revisionId === revisionId);
  const sourceKey = source ? JSON.stringify([source.artifactId, source.revisionId]) : "";
  const pairs = source ? list?.pairs.filter(pair => sameCorrectionVersion(pair.observation, source)) ?? [] : [];
  const explicitPair = selected.get("pair");
  const matchingPairs = pairs.filter(pair => impact?.resumeRunIds.length === 2 &&
    pair.beforeRefs.every((ref, index) => ref.runId === impact.resumeRunIds[index]));
  const pair = explicitPair ? pairs.find(value => correctionPairKey(value) === explicitPair) :
    matchingPairs.length === 1 ? matchingPairs[0] : pairs.length === 1 ? pairs[0] : undefined;
  const pairKey = pair ? correctionPairKey(pair) : "";
  const planKey = `${candidateId ?? ""}/${pairKey}`;
  const plan = planValue?.key === planKey ? planValue.value : undefined;
  const availablePapers = pair ? impact?.papers.filter(paper => pair.beforeRefs.every(ref => paper.runIds.includes(ref.runId))) ?? [] : [];
  const explicitPaper = selected.get("paper");
  const paper = explicitPaper ? availablePapers.find(item => item.baseDraftId === explicitPaper) : preferredPaper(availablePapers);
  const explicitHistory = selected.get("history");
  const historyId = explicitHistory ? paper?.history.find(item => item.historyId === explicitHistory)?.historyId : paper?.history.length === 1 ? paper.history[0]?.historyId : undefined;
  const paperKey = `${planKey}/${paper?.baseDraftId ?? ""}`;
  const paperView = paperValue?.key === paperKey ? paperValue.value : undefined;
  const replyKey = `${paperKey}/${paperView?.manuscript?.revisionId ?? ""}/${historyId ?? ""}`;
  const replyView = replyValue?.key === replyKey ? replyValue.value : undefined;
  const givenStep = selected.get("step");
  const step: Step = givenStep === "material" || givenStep === "analysis" || givenStep === "paper" || givenStep === "reply" ? givenStep
    : !correction?.corrected ? "material" : !plan?.complete ? "analysis" : !paperView?.manuscript ? "paper" : "reply";
  function patchRoute(fields: Record<string, string | null>) {
    const next = new URLSearchParams(search);
    for (const [key, value] of Object.entries(fields)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    navigate(`/project/research-correction${next.size ? `?${next.toString()}` : ""}`);
  }
  function reload() { setRefresh(current => current + 1); }
  function perform(work: () => Promise<void>) {
    if (writing.current || !canWrite) return;
    writing.current = true; setBusy(true); setError("");
    void work().catch((failure: unknown) => { if (live.current) setError(displayError(failure, en)); }).finally(() => {
      writing.current = false;
      if (live.current) setBusy(false);
    });
  }
  const read = useCallback(<T,>(input: Record<string, unknown>, decode: (value: unknown) => T, signal?: AbortSignal) =>
    researchRoomApi.kernel(projectId, "workflow_observation_correction", { input }, decode, signal), [projectId]);
  const load = useCallback(<T,>(key: string, work: (signal: AbortSignal) => Promise<T>, onValue: (value: T) => void) => {
    const controller = new AbortController();
    setLoadErrors(current => ({ ...current, [key]: "" }));
    void work(controller.signal).then(value => { if (!controller.signal.aborted) onValue(value); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setLoadErrors(current => ({ ...current, [key]: displayError(failure, en) })); });
    return () => { controller.abort(); };
  }, [en]);
  useEffect(() => {
    live.current = true;
    const unload = (event: Event) => {
      if (!dirty.current) return;
      event.preventDefault();
      if (event instanceof CustomEvent && event.type === "sestina-before-navigate") {
        const detail = event.detail as { discard?: () => void };
        const discard = detail.discard;
        detail.discard = () => { markDirty(false); discard?.(); };
      }
    };
    window.addEventListener("sestina-before-navigate", unload);
    window.addEventListener("beforeunload", unload);
    return () => {
      live.current = false;
      window.removeEventListener("sestina-before-navigate", unload);
      window.removeEventListener("beforeunload", unload);
    };
  }, [markDirty]);
  useEffect(() => load("list", signal => read({ action: "list" }, decodeCorrectionList, signal), setList), [read, load, refresh]);
  useEffect(() => {
    setOffset(0); setPage(undefined); setPreview(undefined); setEdit(emptyObservationEdit); setImpact(undefined);
    markDirty(false);
  }, [sourceKey, candidateId, markDirty]);
  useEffect(() => {
    if (!source || candidateId || step !== "material") return;
    const version = correctionVersionKey(source);
    return load("page", async signal => {
      const result = await read({ action: "read", observation: version, offset, limit: correctionPageLimit }, decodeCorrectionPage, signal);
      if (!sameCorrectionVersion(result.observation, version) || result.observation.digest !== source.digest || result.offset !== offset) throw Error("invalid_observation_correction_projection");
      return result;
    }, setPage);
  }, [read, load, sourceKey, source?.digest, candidateId, offset, step, refresh]);
  useEffect(() => {
    if (!source) return;
    return load("impact", signal => read({ action: "impact", observation: correctionVersionKey(source),
      ...(candidateId ? { candidateId } : {}) }, decodeCorrectionImpact, signal), setImpact);
  }, [read, load, sourceKey, candidateId, refresh]);
  useEffect(() => {
    if (!correction?.corrected || !correction.candidateId || !pair) return;
    const candidateId = correction.candidateId, beforeRefs = pair.beforeRefs;
    return load("plan", async signal => {
      const next = await read({ action: "plan", candidateId, beforeRefs }, decodeCorrectionPlan, signal);
      if (next.correction.candidateId !== candidateId || !sameAnalysisRun(next.beforeRefs[0], beforeRefs[0]) || !sameAnalysisRun(next.beforeRefs[1], beforeRefs[1])) throw Error("invalid_observation_correction_projection");
      return { key: planKey, value: next };
    }, setPlan);
  }, [read, load, correction?.corrected?.revisionId, correction?.candidateId, planKey, refresh]);
  const paperId = paper?.manuscriptId;
  const paperDraftId = paper?.baseDraftId;
  const afterRefs = plan?.afterRefs;
  const afterKey = afterRefs?.map(ref => ref.executionIdentity).join("/");
  useEffect(() => {
    if (!paperId || !paperDraftId || !afterRefs) return;
    return load("paper", async signal => ({ key: paperKey, value: await read({ action: "paper_workspace", manuscriptId: paperId, baseDraftId: paperDraftId, afterRefs }, decodeCorrectionPaperWorkspace, signal) }), setPaperView);
  }, [read, load, paperId, paperDraftId, afterKey, paperKey, refresh]);
  useEffect(() => {
    if (!paperId || !historyId || !afterRefs || !paperView?.manuscript) return;
    return load("reply", async signal => ({ key: replyKey, value: await read({ action: "reply_workspace", manuscriptId: paperId, historyId, afterRefs }, decodeCorrectionReplyWorkspace, signal) }), setReplyView);
  }, [read, load, paperId, historyId, afterKey, replyKey, refresh]);
  const names = { material: say("材料更正", "Source correction"), analysis: say("成对复算", "Paired recalculation"), paper: say("图表与稿件", "Figure, Results and manuscript"), reply: say("答复与返修", "Replies and delivery") };
  const steps: Step[] = ["material", "analysis", "paper", "reply"];
  const progress = { material: correction?.corrected ? say("材料已采纳", "Source adopted") : say("更正候选", "Candidate"),
    ...correctionProgress(en, plan, paperView, replyView) };
  const enabled = { material: true, analysis: Boolean(correction?.corrected), paper: Boolean(afterRefs), reply: Boolean(paperView?.manuscript) };
  const selectCase = (caseId: string) => { patchRoute({ candidate: caseId || null, artifact: null, revision: null, pair: null, paper: null, history: null, step: null }); };
  const selectSource = (version: CorrectionVersionKey | undefined) => { patchRoute({ candidate: null, artifact: version?.artifactId ?? null,
    revision: version?.revisionId ?? null, pair: null, paper: null, history: null, step: "material" }); };
  const saved = list?.corrections.flatMap(item => item.candidateId ? [{ ...item, candidateId: item.candidateId }] : []) ?? [];
  function saveCandidate() {
    perform(async () => {
      if (!page || !preview || !correctionPreviewMatches(page, edit, preview)) return;
      const input = correctionSelection(page, edit);
      const value = await read({ action: "save", ...input, confirmationDigest: preview.confirmationDigest }, decodeObservationCorrection);
      if (!value.candidateId || value.confirmationDigest !== preview.confirmationDigest || value.outputDigest !== preview.outputDigest) throw Error("invalid_observation_correction_projection");
      setList(current => current && { ...current, corrections: [...current.corrections.filter(item => item.candidateId !== value.candidateId), value] });
      markDirty(false);
      selectCase(value.candidateId);
      reload();
    });
  }
  return <section className="correction-workspace" aria-busy={busy}>
    <h1 tabIndex={-1}>{say("研究更正", "Research correction")}</h1>
    <div className="correction-actions">
      <Button type="button" variant="quiet" disabled={busy} onClick={reload}>{say("重新读取更正进度", "Reload correction progress")}</Button>
      {source && <a href={correctionMaterialHref(source)}>{say("打开原观测表版本", "Open original observations version")}</a>}
    </div>
    {error && <p role="alert" className="inline-error">{error}</p>}
    {Object.entries(loadErrors).filter(([key, message]) => message && (key === "list" || key === "impact" || key === step || key === "page" && step === "material" || key === "plan" && step !== "material"))
      .map(([key, message]) => <p role="alert" className="inline-error" key={key}>{message}</p>)}
    {!list && !loadErrors.list && <p role="status">{say("正在读取更正工作区…", "Reading the correction workspace…")}</p>}
    {list && <>
      <div className="correction-grid">
        {saved.length > 0 && <label>{say("继续已保存的更正", "Continue a saved correction")}
          <select value={candidateId ?? ""} disabled={busy} onChange={event => { selectCase(event.target.value); }}>
            <option value="">{say("选择一项更正", "Choose a correction")}</option>
            {saved.map(value => <option key={value.candidateId} value={value.candidateId}>{value.observation.name} v{value.observation.version} · {say("记录", "Record")} {value.record} · {value.column} · {value.corrected ? say("已采纳", "Adopted") : say("候选", "Candidate")}</option>)}
          </select>
        </label>}
        {!correction && <label>{say("已登记的原始观测表版本", "Registered source observations version")}
          <select value={source?.revisionId ?? ""} disabled={busy} onChange={event => { selectSource(list.observations.find(item => item.revisionId === event.target.value)); }}>
            <option value="">{say("选择原始观测表版本", "Choose the original observations version")}</option>
            {list.observations.map(item => <option key={item.revisionId} value={item.revisionId}>{item.name} · v{item.version}</option>)}
          </select>
        </label>}
      </div>
      {!source && (artifactId ?? candidateId) && <p role="alert">{say("无法读取所选的版本或更正。请从工作区重新选择。", "The selected version or correction is unavailable. Choose one from this workspace.")}</p>}
      {!list.observations.length && !saved.length && <p role="status">{say("当前没有可更正的观测表。", "There are no observations available for correction.")}</p>}
      {source && <>
        <p className="correction-source-line">{source.name} · v{source.version}{correction && <> · {say("记录", "Record")} {correction.record} · {correction.column} <strong>{correction.original || say("空值", "Empty")} → {correction.replacement || say("空值", "Empty")}</strong></>}</p>
        {impact && <Impact impact={impact} en={en} onRun={onRun} onHistory={onDelivery} onManuscript={onManuscript} />}
        {correction && !correction.current && <p role="status">{say("此更正的正式来源已有更新。可查看历史进度。", "The adopted source for this correction has changed. You can inspect its history.")}</p>}
        {correction && <div className="correction-progress" role="group" aria-label={say("更正进度", "Correction progress")}>
          {steps.map(item => <div key={item}>
            <Button type="button" aria-pressed={item === step} aria-describedby={"progress-" + item} disabled={busy || !enabled[item]} onClick={() => { patchRoute({ step: item,
              ...(pairKey ? { pair: pairKey } : {}), ...(paperDraftId ? { paper: paperDraftId } : {}), ...(historyId ? { history: historyId } : {}) }); }}>{names[item]}</Button>
            <small id={"progress-" + item}>{progress[item]}</small>
          </div>)}
        </div>}
        {step === "material" && <section>
          <h2>{names.material}</h2>
          {correction ? <>
            <ObservationCorrectionDifference correction={correction} en={en} />
            {correction.corrected ? <p role="status"><a href={correctionMaterialHref(correction.corrected)}>{say("已采纳的更正表", "Adopted corrected table")} · v{correction.corrected.version}</a></p>
              : sourceReviewId ? <Button type="button" disabled={busy} onClick={() => { onReviewId(sourceReviewId); }}>{say("打开材料更正审议", "Open source correction Review")}</Button>
                : canWrite && <Button type="button" disabled={busy} onClick={() => { perform(async () => {
                  const review = await read({ action: "review", candidateId: correction.candidateId }, decodeReview);
                  onReview(review);
                }); }}>{say("将材料候选送审", "Send source candidate to Review")}</Button>}
          </> : page && sameCorrectionVersion(source, page.observation) && <ObservationCorrectionEditor en={en} readOnly={readOnly} busy={busy} page={page}
            edit={edit} preview={preview} onEdit={value => {
              const original = page.rows.find(row => row.record === value.record)?.values[page.columns.indexOf(value.column)];
              setEdit(value); setPreview(undefined); markDirty(Boolean(value.reason.trim()) || original !== undefined && original !== value.replacement);
            }}
            onPage={value => { setOffset(value); setPage(undefined); setEdit(emptyObservationEdit); setPreview(undefined); markDirty(false); }} onSave={saveCandidate}
            onPreview={() => { perform(async () => {
              const input = correctionSelection(page, edit);
              if (!input) return;
              const value = await read({ action: "preview", ...input }, decodeObservationCorrection);
              if (!correctionPreviewMatches(page, edit, value)) throw Error("invalid_observation_correction_projection");
              setPreview(value);
            }); }} />}
        </section>}
        {step === "analysis" && correction?.corrected && <ObservationCorrectionAnalysis projectId={projectId} en={en} readOnly={!canWrite} busy={busy} pairs={pairs} pair={pair} plan={plan}
          onSelect={key => { patchRoute({ pair: key || null, paper: null, history: null, step: "analysis" }); }} onOpenRun={id => { onRun(id, true); }} onReview={onReviewId} onRefresh={reload}
          onJoin={side => { perform(async () => {
            if (!plan || !candidateId) return;
            const review = await read({ action: "prepare_join", candidateId, beforeRefs: plan.beforeRefs, confirmationDigest: plan.confirmationDigest, side }, decodeReview);
            onReview(review);
          }); }}
          onRun={(side, replacement) => { perform(async () => {
            if (!plan || !candidateId) return;
            const run = await read({ action: "create_run", candidateId, beforeRefs: plan.beforeRefs, confirmationDigest: plan.confirmationDigest, side,
              ...replacement }, decodeAgentRun);
            onRun(run.id, true);
          }); }} />}
        {step === "paper" && afterRefs && <ObservationCorrectionPaper key={paperKey} projectId={projectId} en={en} readOnly={!canWrite} busy={busy} papers={availablePapers} paper={paper} view={paperView} afterRefs={afterRefs}
          perform={perform} onRefresh={reload} onReview={onReview} onReviewId={onReviewId} onDirtyChange={markDirty}
          onSelect={id => { patchRoute({ paper: id || null, history: null, step: "paper" }); }} />}
        {step === "reply" && paper && afterRefs && paperView?.manuscript && <ObservationCorrectionReplies key={replyKey} projectId={projectId} en={en} readOnly={!canWrite} busy={busy}
          paper={paper} historyId={historyId} view={replyView} afterRefs={afterRefs} perform={perform} onReview={onReview} onReviewId={onReviewId}
          onOpinion={onOpinion} onDelivery={onDelivery} onDirtyChange={markDirty} onHistory={id => { patchRoute({ history: id || null, step: "reply" }); }} />}
        {!enabled[step] && <p role="status">{say("正在核对这个步骤所需的已采纳版本和运行。", "Checking the adopted versions and runs for this step.")}</p>}
      </>}
    </>}
  </section>;
}
