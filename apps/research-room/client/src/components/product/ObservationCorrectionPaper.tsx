import { useEffect, useRef, useState } from "react";
import {
  decodeCorrectionPaperDraft, decodeCorrectionPaperPreview, type CorrectionBlockChoice, type CorrectionPaperDraftDto,
  type CorrectionPaperDto, type CorrectionPaperPreviewDto, type CorrectionPaperStage, type CorrectionPaperWorkspaceDto, type CorrectionWordReview,
} from "../../api/correction-publication-dto.js";
import { researchRoomApi } from "../../api/client.js";
import { decodeFigurePrepareResult } from "../../api/figure-dto.js";
import { decodeReview, type KernelReviewDto } from "../../api/kernel-dto.js";
import { decodeManuscriptPrepareAdoption } from "../../api/manuscript-dto.js";
import type { CorrectionRefs } from "../../api/observation-correction-dto.js";
import { Button } from "../primitives/Button.js";
import { correctionMaterialHref, correctionNumberText } from "./ObservationCorrectionAnalysis.js";
import { GroupMeanComparisonPreview } from "./GroupMeanComparisonFigure.js";
import { ManuscriptMarkdownPreview } from "./ManuscriptMarkdownPreview.js";

type Work = (task: () => Promise<void>) => void;
type Paper = CorrectionPaperWorkspaceDto;
type Sentence = CorrectionPaperPreviewDto["sentences"][number];

function PaperFigureValues({ figure, en }: { figure: Paper["figure"]; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const point = ({ mean, effectiveRows, state }: Paper["figure"]["rows"][number]["before"]["old"]) => state === "group_absent" ? say("未出现", "Absent")
    : state === "no_valid_values" ? say("无有效值 · n=0", "No valid values · n=0") : `${correctionNumberText(mean, en)} · n=${effectiveRows}`;
  return <div className="workflow-table-scroll correction-table" role="region" tabIndex={0} aria-label={say("原图与更正图的双侧数值", "Both sides of the original and corrected figure")}>
    <table><caption>{say("原图与更正图", "Original and corrected figure")}</caption>
      <thead><tr><th scope="col">{say("组别", "Group")}</th><th scope="col">{say("原图左侧", "Original left")}</th><th scope="col">{say("原图右侧", "Original right")}</th><th scope="col">{say("更正左侧", "Corrected left")}</th><th scope="col">{say("更正右侧", "Corrected right")}</th></tr></thead>
      <tbody>{figure.rows.map((row, index) => <tr key={`${row.label}:${index}`}><th scope="row">{row.label}</th>
        <td>{point(row.before.old)}</td><td>{point(row.before.new)}</td><td>{point(row.after.old)}</td><td>{point(row.after.new)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function PaperBlockEditor({ block, choice, sentences, en, busy, evidence, onChoice }: {
  block: Paper["blocks"][number]; choice?: CorrectionBlockChoice; sentences: Sentence[]; en: boolean; busy: boolean;
  evidence: Paper["evidence"]; onChoice: (choice?: CorrectionBlockChoice) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const actions = { remove: say("删除", "Remove"), replace: say("替换来源", "Replace sources"), edit: say("编辑正文", "Edit wording"), retain: say("保留", "Retain") };
  const reviewFor = (sentence: Sentence) => choice?.reviews?.find(review => review.start === sentence.start && review.end === sentence.end && review.text === sentence.text);
  const updateReview = (sentence: Sentence, patch: Partial<CorrectionWordReview>) => {
    if (!choice) return;
    const review = reviewFor(sentence) ?? { start: sentence.start, end: sentence.end, text: sentence.text, reason: "", evidenceIds: [], confirmed: false };
    onChoice({ ...choice, reviews: [...(choice.reviews ?? []).filter(item => item.start !== sentence.start || item.end !== sentence.end), { ...review, ...patch }] });
  };
  return <article className="correction-inset">
    <h4>{block.section}{block.title && block.title !== block.section ? ` · ${block.title}` : ""}</h4>
    <details><summary>{say("原块内容", "Original block")}</summary><pre>{block.before}</pre></details>
    {block.action === "remove" && block.kind === "methods" && block.section === "methods"
      ? <label>{say("本轮未复算的早期方法", "Earlier method outside this recalculation")}
        <select value={choice?.action ?? ""} disabled={busy} onChange={e => {
          const action = e.target.value;
          onChoice(action === "historical" || action === "remove" ? { blockId: block.blockId, action } : undefined);
        }}>
          <option value="">{say("暂缓，待复核", "Defer for review")}</option>
          <option value="remove">{say("从更正稿移除", "Remove from the corrected manuscript")}</option>
          <option value="historical">{say("原文及原依据保留为历史方法，标明本轮未复算", "Keep the original text and evidence as historical, marked as not rerun")}</option>
        </select>
      </label>
      : <label className="correction-check"><input type="checkbox" checked={Boolean(choice)} disabled={busy} onChange={e => { onChoice(e.target.checked
        ? { blockId: block.blockId, action: block.action, ...(block.editable ? { text: block.proposed, reviews: [] } : {}) } : undefined); }} />{actions[block.action]}</label>}
    {choice && !block.editable && block.proposed && <pre>{block.proposed}</pre>}
    {choice && block.editable && <>
      <label>{say("更正后正文", "Corrected wording")}
        <textarea rows={4} value={choice.text ?? ""} disabled={busy} onChange={event => { onChoice({ ...choice, text: event.target.value, reviews: [] }); }} />
      </label>
      {sentences.filter(sentence => (choice.text ?? "").slice(sentence.start, sentence.end) === sentence.text).map(sentence => {
        const review = reviewFor(sentence);
        return <fieldset key={`${sentence.start}:${sentence.end}`} className="correction-inset correction-form" disabled={busy}>
          <legend>{say("核对句子与证据", "Verify sentence and evidence")}</legend>
          <blockquote>{sentence.text}</blockquote>
          <div className="correction-evidence-list">{evidence.map(fact => <label className="correction-check" key={fact.id}>
            <input type="checkbox" checked={review?.evidenceIds.includes(fact.id) ?? false} onChange={event => {
              const selected = review?.evidenceIds ?? [];
              updateReview(sentence, { confirmed: false, evidenceIds: event.target.checked ? [...selected, fact.id] : selected.filter(id => id !== fact.id) });
            }} />
            <span>{fact.label}<small>{fact.detail}</small></span>
          </label>)}</div>
          <label>{say("句子更正理由", "Reason for revising this sentence")}<textarea rows={2} value={review?.reason ?? ""} onChange={event => { updateReview(sentence, { reason: event.target.value, confirmed: false }); }} /></label>
          <label className="correction-check"><input type="checkbox" checked={review?.confirmed ?? false} disabled={!review?.reason.trim() || !review.evidenceIds.length}
            onChange={event => { updateReview(sentence, { confirmed: event.target.checked }); }} />{say("我已核对该句及所选证据", "I verified this sentence against the selected evidence")}</label>
        </fieldset>;
      })}
    </>}
  </article>;
}

export function ObservationCorrectionPaper({ projectId, en, papers, paper, view, afterRefs, busy, readOnly, onSelect, perform, onRefresh, onReview, onReviewId, onDirtyChange }: {
  projectId: string; en: boolean; papers: CorrectionPaperDto[]; paper?: CorrectionPaperDto; view?: Paper; afterRefs: CorrectionRefs;
  busy: boolean; readOnly: boolean; onSelect: (draftId: string) => void; perform: Work; onRefresh: () => void;
  onReview: (review: KernelReviewDto, manuscriptDraft?: { manuscriptId: string; draftId: string }) => void;
  onReviewId: (review: string, manuscriptDraft?: { manuscriptId: string; draftId: string }) => void; onDirtyChange: (dirty: boolean) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [section, setSection] = useState<CorrectionPaperStage>();
  const stage = section ?? (!view?.results.adopted ? "results" : !view.figure.adopted ? "figure" : "manuscript");
  const [resultText, setResultText] = useState<string>();
  const [figureText, setFigureText] = useState<Paper["figure"]["before"]>();
  const [figureChecks, setFigureChecks] = useState({ title: false, caption: false, altText: false });
  const [choices, setChoices] = useState<CorrectionBlockChoice[]>([]);
  const [tableTitle, setTableTitle] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<{ key: string; stage: CorrectionPaperStage; value: CorrectionPaperPreviewDto }>();
  const [localDraft, setLocalDraft] = useState<CorrectionPaperDraftDto>();
  const request = useRef<{ key: string; id: string } | undefined>(undefined);
  const reviewRequest = useRef<{ key: string; id: string } | undefined>(undefined);
  const dirty = useRef(false);
  const markDirty = (value: boolean) => { dirty.current = value; onDirtyChange(value); };
  useEffect(() => () => { if (dirty.current) onDirtyChange(false); }, [onDirtyChange]);
  const base = paper ? { manuscriptId: paper.manuscriptId, baseDraftId: paper.baseDraftId, afterRefs } : undefined;
  const stageInput = stage === "results" ? { text: resultText ?? view?.results.beforeText ?? "" } : stage === "figure"
    ? figureText ?? view?.figure.before ?? { title: "", caption: "", altText: "" } : { choices, tableTitle };
  const payload = { ...base, ...stageInput, stage };
  const key = JSON.stringify(payload);
  const checkedPreview = preview?.key === key ? preview.value : undefined;
  const canSave = checkedPreview?.ready && (stage !== "figure" || Object.values(figureChecks).every(Boolean));
  const currentDraft = view?.drafts.find(draft => draft.stage === stage) ?? (localDraft?.stage === stage ? localDraft : undefined);
  const adopted = stage === "results" ? view?.results.adopted : stage === "figure" ? view?.figure.adopted : view?.manuscript;
  const stageNames = { results: "Results", figure: say("图形", "Figure"), manuscript: say("逐块更正稿件", "Correct manuscript blocks") };
  const beginPreview = () => { perform(async () => {
    if (!base) return;
    const value = await researchRoomApi.kernel(projectId, "workflow_observation_correction", { input: { ...payload, action: "paper_preview" } }, decodeCorrectionPaperPreview);
    setPreview({ key, stage, value });
  }); };
  const save = () => {
    if (!base || !canSave) return;
    perform(async () => {
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      const draft = await researchRoomApi.kernel(projectId, "workflow_observation_correction", { input: { ...payload, action: "paper_save",
        previewHash: checkedPreview.previewHash, confirmed: true, requestId: request.current.id } }, decodeCorrectionPaperDraft);
      if (draft.stage !== stage) throw Error("invalid_observation_correction_projection");
      setLocalDraft(draft);
      markDirty(false);
      onRefresh();
    });
  };
  const review = (draft: CorrectionPaperDraftDto) => {
    const manuscriptDraft = draft.stage === "manuscript" && draft.manuscriptId ? { manuscriptId: draft.manuscriptId, draftId: draft.draftId } : undefined;
    if (draft.reviewId) { onReviewId(draft.reviewId, manuscriptDraft); return; }
    perform(async () => {
      const reviewReason = reason.trim();
      const reviewKey = JSON.stringify([draft.stage, draft.draftId, reviewReason]);
      if (!reviewReason) return;
      if (reviewRequest.current?.key !== reviewKey) reviewRequest.current = { key: reviewKey, id: crypto.randomUUID() };
      const common = { reason: reviewReason, requestId: reviewRequest.current.id };
      if (draft.stage === "results" && draft.runId && draft.candidateId) {
        const value = await researchRoomApi.kernel(projectId, "workflow_results_prepare", { input: { ...common, runId: draft.runId, candidateId: draft.candidateId,
          expectedDraftId: draft.draftId, target: draft.target, ...(draft.comparisonId ? { comparisonId: draft.comparisonId, updateBlockIds: draft.updateBlockIds ?? [] } : {}) } }, decodeReview);
        markDirty(false); onReview(value);
      } else if (draft.stage === "figure" && draft.figureId) {
        const value = await researchRoomApi.kernel(projectId, "figures_prepare", { input: { ...common, figureId: draft.figureId, draftId: draft.draftId, previewHash: draft.previewHash } }, decodeFigurePrepareResult);
        markDirty(false); onReview(value.review);
      } else if (draft.stage === "manuscript" && manuscriptDraft) {
        const value = await researchRoomApi.kernel(projectId, "manuscript_prepare_adoption", { input: { ...common, ...manuscriptDraft, previewHash: draft.previewHash, target: draft.target } }, decodeManuscriptPrepareAdoption);
        markDirty(false); onReview(value.review, manuscriptDraft);
      } else throw Error("invalid_observation_correction_projection");
    });
  };
  const figure = figureText ?? view?.figure.before;
  const editFigure = (field: keyof Paper["figure"]["before"], value: string) => {
    if (!figure) return;
    setFigureText({ ...figure, [field]: value });
    setFigureChecks({ title: false, caption: false, altText: false });
    markDirty(true);
  };
  const stageAvailable = stage !== "manuscript" || Boolean(view?.results.adopted && view.figure.adopted);
  const discardStage = () => {
    if (stage === "results") setResultText(undefined);
    if (stage === "figure") { setFigureText(undefined); setFigureChecks({ title: false, caption: false, altText: false }); }
    if (stage === "manuscript") { setChoices([]); setTableTitle(""); }
    setPreview(undefined);
    markDirty(false);
  };
  return <section aria-label={say("图表与稿件更正", "Correct tables, figure and manuscript")}>
    <h2>{say("图表与稿件更正", "Correct tables, figure and manuscript")}</h2>
    {!papers.length ? <p role="status">{say("这对原运行没有可核实的共同稿件引用。", "No manuscript could be verified as citing both original runs.")}</p> : <label>{say("与两侧原运行关联的稿件底稿", "Manuscript base linked to both original runs")}
      <select value={paper?.baseDraftId ?? ""} disabled={busy || dirty.current} onChange={event => { onSelect(event.target.value); }}>
        <option value="">{say("选择稿件版本", "Choose a manuscript version")}</option>
        {papers.map(item => <option value={item.baseDraftId} key={item.baseDraftId}>{item.title} · v{item.version}{item.active ? say(" · 当前", " · Current") : ""}</option>)}
      </select>
    </label>}
    {view && <>
      <div className="correction-actions" role="group" aria-label={say("稿件更正步骤", "Manuscript correction steps")}>
        {(["results", "figure", "manuscript"] as const).map(item => <Button type="button" key={item} aria-pressed={stage === item} disabled={busy || dirty.current && stage !== item} onClick={() => { setSection(item); setReason(""); }}>{stageNames[item]}</Button>)}
        {dirty.current && <Button type="button" variant="quiet" disabled={busy} onClick={discardStage}>{say("放弃此步骤的未保存编辑", "Discard unsaved edits in this step")}</Button>}
      </div>
      {adopted && <p role="status"><a href={correctionMaterialHref(adopted)}>{say("查看已采纳的更正版本", "Open the adopted corrected version")}</a></p>}
      {stage === "results" && <>
        <a href={correctionMaterialHref(view.results.target)}>{say("查看正式原 Results 版本", "Open the adopted original Results version")}</a>
        <div className="correction-grid">
          <div><h3>{say("原 Results 统计表", "Original Results table")}</h3><ManuscriptMarkdownPreview markdown={view.results.beforeTable} en={en} /></div>
          <div><h3>{say("更正后 Results 统计表", "Corrected Results table")}</h3><ManuscriptMarkdownPreview markdown={view.results.afterTable} en={en} /></div>
        </div>
        <details><summary>{say("原 Results 说明", "Previous Results explanation")}</summary><pre>{view.results.beforeText}</pre></details>
        {view.results.afterText && <details><summary>{say("已采纳的 Results 说明", "Adopted Results explanation")}</summary><pre>{view.results.afterText}</pre></details>}
        {!adopted && !currentDraft && <label>{say("更正后 Results 说明", "Corrected Results explanation")}
          <textarea rows={4} value={resultText ?? view.results.beforeText} disabled={busy || readOnly} onChange={event => { setResultText(event.target.value); markDirty(true); }} />
        </label>}
      </>}
      {stage === "figure" && figure && <>
        <a href={correctionMaterialHref(view.figure.target)}>{say("查看正式原图版本", "Open the adopted original figure version")}</a>
        <PaperFigureValues figure={view.figure} en={en} />
        {view.figure.after && <details><summary>{say("已采纳的图形文字", "Adopted figure text")}</summary><p>{view.figure.after.title}</p><p>{view.figure.after.caption}</p><p>{view.figure.after.altText}</p></details>}
        {!adopted && !currentDraft && <fieldset className="correction-form" disabled={busy || readOnly}>
          <legend>{say("更正图形文字", "Corrected figure text")}</legend>
          <label>{say("图题", "Figure title")}<input value={figure.title} onChange={event => { editFigure("title", event.target.value); }} /></label>
          <label>{say("图注", "Caption")}<textarea rows={3} value={figure.caption} onChange={event => { editFigure("caption", event.target.value); }} /></label>
          <label>{say("替代文本", "Alternative text")}<textarea rows={3} value={figure.altText} onChange={event => { editFigure("altText", event.target.value); }} /></label>
          {checkedPreview?.ready && ([
            ["title", say("我已核对图题", "I verified the figure title")],
            ["caption", say("我已核对图注", "I verified the caption")],
            ["altText", say("我已核对替代文本", "I verified the alternative text")],
          ] as const).map(([field, label]) => <label key={field} className="correction-check"><input type="checkbox" checked={figureChecks[field]}
            onChange={event => { setFigureChecks(previous => ({ ...previous, [field]: event.target.checked })); }} />{label}</label>)}
        </fieldset>}
      </>}
      {stage === "manuscript" && (!stageAvailable ? <p role="status">{say("请先正式采纳更正后的 Results 和图形。", "Adopt the corrected Results and figure first.")}</p> : !adopted && !currentDraft && <>
        <label>{say("更正后统计表表题", "Corrected statistical table title")}<input value={tableTitle} disabled={busy || readOnly} onChange={event => { setTableTitle(event.target.value); markDirty(true); }} /></label>
        {view.blocks.map(block => <PaperBlockEditor key={block.blockId} block={block} choice={choices.find(choice => choice.blockId === block.blockId)} en={en} busy={busy || readOnly}
          evidence={view.evidence} sentences={preview?.stage === stage ? preview.value.sentences.filter(sentence => sentence.blockId === block.blockId) : []} onChoice={choice => {
            setChoices(current => [...current.filter(item => item.blockId !== block.blockId), ...(choice ? [choice] : [])]); markDirty(true);
          }} />)}
      </>)}
      {!adopted && !currentDraft && stageAvailable && !readOnly && <div className="correction-actions">
        <Button type="button" disabled={busy} onClick={beginPreview}>{stage === "manuscript" ? say("预览并检查逐句举证", "Preview and check sentence evidence") : say("预览双侧换源", "Preview both source replacements")}</Button>
        {preview?.stage === stage && <Button type="button" disabled={busy || !canSave} onClick={save}>{say("保存已核对草稿", "Save verified draft")}</Button>}
      </div>}
      {checkedPreview && <>
        {!checkedPreview.ready && stage === "results" && <p role="status">{say("请填写有更正内容的 Results 说明。", "Enter a revised Results explanation.")}</p>}
        {!checkedPreview.ready && stage === "manuscript" && <p role="status">{say("保存前请确认每个稿件块、表题及所有需举证的句子，再预览一次。", "Before saving, confirm every block, the table title, and each sentence that needs evidence, then preview again.")}</p>}
        {checkedPreview.figure ? <GroupMeanComparisonPreview preview={checkedPreview.figure} en={en} /> : <pre className="correction-inset" role="status">{checkedPreview.summary}</pre>}
      </>}
      {!adopted && currentDraft && <>
        <p role="status">{say("已保存草稿，等待正式审议。", "Draft saved and ready for Review.")}</p>
        {!currentDraft.reviewId && !readOnly && <label>{say("送审理由", "Reason for Review")}<textarea value={reason} rows={2} disabled={busy} onChange={event => { setReason(event.target.value); }} /></label>}
        {(Boolean(currentDraft.reviewId) || !readOnly) && <Button type="button" disabled={busy || !currentDraft.reviewId && !reason.trim()} onClick={() => { review(currentDraft); }}>
          {currentDraft.reviewId ? say("打开正式审议", "Open formal Review") : say("送入正式审议", "Send to formal Review")}
        </Button>}
      </>}
    </>}
  </section>;
}
