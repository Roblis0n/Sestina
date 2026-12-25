import { Fragment, useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import { decodeManuscriptPrepareAdoption, decodeManuscriptRead, decodeManuscripts, type ManuscriptAdoptionDto, type ManuscriptReadDto } from "../../api/manuscript-dto.js";
import { decodeExternalCandidates, decodeExternalComparison, decodeExternalSave, decodeExternalSnapshot, type ExternalBlockDto, type ExternalCandidateSummaryDto, type ExternalComparisonDto, type ExternalIssueDto, type ExternalMappingDto, type ExternalResolutionDto, type ExternalSnapshotDto, type ExternalWordRevisionDto } from "../../api/manuscript-external-dto.js";
import { buildOpinionDocxImportInput, decodeOpinionDocxImportPreview, decodeOpinionWorkspace, type OpinionDocxImportPreviewDto } from "../../api/opinions-dto.js";
import type { KernelReviewDto } from "../../api/kernel-dto.js";
import { Button } from "../primitives/Button.js";
import { externalDetailLabel } from "./manuscript-external-labels.js";
import { opinionDocxCellLocation, opinionDocxFieldLabel, opinionDocxMappingStatusLabel } from "./opinion-docx-labels.js";

function pipeTableCells(markdown: string): string[][] {
  const rows: string[][] = [];
  let width: number | undefined;
  for (const line of markdown.split(/\r?\n/u).filter((value) => value.includes("|"))) {
    if (line.includes("\\|")) return [];
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return [];
    const cells = trimmed.slice(1, -1).split("|").map((cell) => cell.trim());
    if (cells.length < 2) return [];
    if (cells.every((cell) => /^:?-{3,}:?$/u.test(cell))) continue;
    if (width !== undefined && cells.length !== width) return [];
    width = cells.length;
    rows.push(cells);
  }
  return rows;
}
function commentFieldValue(read: ManuscriptReadDto | undefined, comment: ExternalSnapshotDto["comments"][number]): { value: string; exists: boolean } {
  const section = comment.mapping.sectionId && read?.manuscript.sections.find((item) => item.id === comment.mapping.sectionId);
  const block = section && comment.mapping.blockId && section.blocks.find((item) => item.id === comment.mapping.blockId);
  if (!block) return { value: "", exists: false };
  if (comment.mapping.field === "text") return { value: block.text, exists: block.kind !== "references" };
  if (comment.mapping.field === "figureCaption") return { value: block.figureCaption ?? "", exists: block.kind === "figure" };
  if (comment.mapping.field === "figureAuthorExplanation") return { value: block.figureAuthorExplanation ?? "", exists: block.kind === "figure" };
  if (comment.mapping.field === "tableCell" && comment.mapping.cell) {
    const value = block.kind === "table" ? pipeTableCells(block.text)[comment.mapping.cell.row]?.[comment.mapping.cell.column] : undefined;
    return { value: value ?? "", exists: typeof value === "string" };
  }
  return { value: "", exists: false };
}

interface Baseline { draftId: string; revisionId: string; receiptId: string; title: string }
const keyOf = (block: { sectionId: string; blockId: string }) => `${block.sectionId}:${block.blockId}`;
export function externalStatusLabel(status: ExternalBlockDto["status"], en: boolean) {
  const labels = { unchanged: ["无变化", "Unchanged"], external_only: ["仅外部修改", "External edit"], local_only: ["仅本地修改，保留当前稿", "Local edit; keep current"], conflict: ["双方修改：需要选择", "Both changed: choose a resolution"], converged: ["双方修改结果相同", "Same result on both sides"], word_merged: ["可在当前正式稿上应用所选修订", "Selected revisions can be applied to the current adopted manuscript"] };
  return labels[status][en ? 1 : 0];
}
function WordMergePreview({ merge }: { merge: Extract<ExternalBlockDto["wordMerge"], { kind: "merged" }> }) {
  return <>{merge.edits.map(({ revisionId, start, end }, index) => <Fragment key={revisionId}>
    {merge.text.slice(merge.edits[index - 1]?.end ?? 0, start)}{start < end && <ins>{merge.text.slice(start, end)}</ins>}
  </Fragment>)}{merge.text.slice(merge.edits.at(-1)?.end ?? 0)}</>;
}
function Issues({ values, en }: { values: ExternalIssueDto[]; en: boolean }) {
  return values.length ? <ul>{values.map((issue, index) => <li key={`${issue.code}:${index}`}>{externalDetailLabel(issue.code, en, issue.message)}{issue.locator && <small> · {en ? "Location" : "位置"}: {typeof issue.locator === "string" ? issue.locator : JSON.stringify(issue.locator)}</small>}</li>)}</ul> : null;
}
export function ManuscriptExternalPanel({ projectId, manuscriptId, en, readOnly, editorDirty, onOpen, onReview, onPendingAdoption, onOpenOpinionRound }: {
  projectId: string; manuscriptId: string; en: boolean; readOnly: boolean; editorDirty: boolean;
  onOpen: (read: ManuscriptReadDto) => void; onReview: (review: KernelReviewDto) => void;
  onPendingAdoption: (value: { manuscriptId: string; draftId: string; reviewId: string }) => void;
  onOpenOpinionRound: (candidateId: string) => void;
}) {
  const [opened, setOpened] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [notice, setNotice] = useState<"" | "cancelled" | "no_change" | "saved">("");
  const [baselines, setBaselines] = useState<Baseline[]>([]), [baselineId, setBaselineId] = useState("");
  const [candidates, setCandidates] = useState<ExternalCandidateSummaryDto[]>([]), [snapshot, setSnapshot] = useState<ExternalSnapshotDto>();
  const [comparison, setComparison] = useState<ExternalComparisonDto>(), [saved, setSaved] = useState<ManuscriptReadDto>();
  const [baselineRead, setBaselineRead] = useState<ManuscriptReadDto>(), [currentRead, setCurrentRead] = useState<ManuscriptReadDto>();
  const [docxCommentPreview, setDocxCommentPreview] = useState<OpinionDocxImportPreviewDto>(), [selectedDocxCommentIds, setSelectedDocxCommentIds] = useState<string[]>([]);
  const [resolutions, setResolutions] = useState<Record<string, ExternalResolutionDto>>({}), [mappings, setMappings] = useState<ExternalMappingDto[]>([]);
  const [wordRevisionIds, setWordRevisionIds] = useState<string[]>([]), [knownWordRevisions, setKnownWordRevisions] = useState<ExternalWordRevisionDto[]>([]);
  const [savedWordRevisions, setSavedWordRevisions] = useState<{ id: string; revision?: ExternalWordRevisionDto }[]>([]);
  const [mappingTargets, setMappingTargets] = useState<{ sectionId: string; blockId: string; label: string; text: string }[]>([]);
  const [reason, setReason] = useState("");
  const operation = useRef<{ key: string; requestId: string } | undefined>(undefined), commentImportOperation = useRef<{ key: string; requestId: string } | undefined>(undefined), alive = useRef(true), taskBusy = useRef(false);
  const say = (zh: string, english: string) => en ? english : zh;
  const isAlive = () => alive.current;
  const selectedWordRevisionIds = new Set(wordRevisionIds);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const perform = async (work: () => Promise<void>) => {
    if (taskBusy.current) return; taskBusy.current = true; setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (failure) { if (alive.current) setError(failure instanceof Error ? failure.message : "operation_failed"); }
    finally { taskBusy.current = false; if (alive.current) setBusy(false); }
  };
  const list = async () => {
    const result = await researchRoomApi.kernel(projectId, "manuscript_external_list", { input: { manuscriptId } }, decodeExternalCandidates);
    if (alive.current) setCandidates(result.candidates);
  };
  const load = () => perform(async () => {
    const catalog = await researchRoomApi.kernel(projectId, "manuscripts", {}, decodeManuscripts), summary = catalog.manuscripts.find(item => item.manuscriptId === manuscriptId);
    const choices: Baseline[] = [];
    for (const draftId of summary?.draftIds ?? []) {
      const read = await researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId, draftId } }, decodeManuscriptRead);
      if (read.adoption) choices.push({ draftId, ...read.adoption, title: read.manuscript.title });
    }
    if (alive.current) { setOpened(true); setBaselines(choices); }
    await list();
  });
  const compare = async (candidate: ExternalSnapshotDto, selectedMappings: ExternalMappingDto[] = [], selectedWordRevisionIds?: string[], changedBlock?: string) => {
    const result = await researchRoomApi.kernel(projectId, "manuscript_external_compare", { input: { candidateId: candidate.candidateId, mappings: selectedMappings,
      ...(selectedWordRevisionIds !== undefined ? { wordRevisionIds: selectedWordRevisionIds } : {}) } }, decodeExternalComparison);
    if (!alive.current) return;
    const [baseline, current] = await Promise.all([
      researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId, draftId: candidate.baseline.draftId } }, decodeManuscriptRead),
      researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId, draftId: result.head.draftId } }, decodeManuscriptRead),
    ]);
    if (baseline.manuscript.manuscriptId !== candidate.baseline.manuscriptId || baseline.manuscript.draftId !== candidate.baseline.draftId || baseline.adoption?.receiptId !== candidate.baseline.receiptId || baseline.adoption.revisionId !== candidate.baseline.revisionId || current.manuscript.manuscriptId !== manuscriptId || current.manuscript.draftId !== result.head.draftId || current.adoption?.receiptId !== result.head.adoption.receiptId || current.adoption.revisionId !== result.head.adoption.revisionId) throw Error("manuscript_external_baseline_changed");
    if (!isAlive()) return;
    const preserveChoices = Boolean(changedBlock && comparison?.snapshot.candidateId === candidate.candidateId && comparison.head.draftId === result.head.draftId);
    setSnapshot(result.snapshot); setComparison(result); setWordRevisionIds(selectedWordRevisionIds ?? []);
    setKnownWordRevisions(result.blocks.flatMap(block => block.wordRevisions ?? []));
    setResolutions(existing => preserveChoices ? Object.fromEntries(Object.entries(existing).filter(([key]) => key !== changedBlock)) : {});
    setSaved(undefined); setSavedWordRevisions([]);
    if (!preserveChoices) { setDocxCommentPreview(undefined); setSelectedDocxCommentIds([]); commentImportOperation.current = undefined; operation.current = undefined; }
    setBaselineRead(baseline); setCurrentRead(current); setMappingTargets(baseline.manuscript.sections.flatMap(section => section.blocks.map(block => ({ sectionId: section.id, blockId: block.id, label: `${section.title} · ${block.id}`, text: block.text }))));
    if (!preserveChoices && candidate.format === "docx") await loadDocxCommentPreview(candidate);
    else if (candidate.format !== "docx") { setDocxCommentPreview(undefined); setSelectedDocxCommentIds([]); }
  };
  const pick = () => perform(async () => {
    const selected = baselines.find(item => item.draftId === baselineId), bridge = desktop();
    if (!selected || !bridge) throw Error("adopted_baseline_required");
    const session = await researchRoomApi.kernelSession();
    const result = await bridge.methods.importManuscriptExternal({ projectId, sessionGeneration: session.sessionGeneration, manuscriptId, baselineDraftId: selected.draftId, baselineReceiptId: selected.receiptId, requestId: crypto.randomUUID() });
    if (!result.ok) throw Error(result.error?.code ?? "operation_failed");
    if (!result.value || typeof result.value !== "object") throw Error("invalid_manuscript_external_projection");
    const value = result.value as { cancelled?: unknown; candidate?: unknown };
    if (value.cancelled === true) { setNotice("cancelled"); return; }
    const candidate = decodeExternalSnapshot(value.candidate);
    if (candidate.baseline.manuscriptId !== manuscriptId || candidate.baseline.draftId !== selected.draftId) throw Error("relation_mismatch");
    setMappings([]); await compare(candidate); await list();
  });
  const restore = (candidateId: string) => perform(async () => {
    const candidate = await researchRoomApi.kernel(projectId, "manuscript_external_read", { input: { candidateId } }, decodeExternalSnapshot);
    if (candidate.baseline.manuscriptId !== manuscriptId) throw Error("relation_mismatch");
    setMappings([]); await compare(candidate);
  });
  const cancel = () => {
    setSnapshot(undefined); setComparison(undefined); setSaved(undefined); setSavedWordRevisions([]); setResolutions({}); setMappings([]);
    setWordRevisionIds([]); setKnownWordRevisions([]); setDocxCommentPreview(undefined); setSelectedDocxCommentIds([]);
    setError(""); setNotice(""); setReason(""); operation.current = undefined; commentImportOperation.current = undefined;
  };
  const loadDocxCommentPreview = async (candidate: ExternalSnapshotDto) => {
    if (candidate.format !== "docx") throw Error("docx_snapshot_required");
    const preview = await researchRoomApi.kernel(projectId, "workflow_opinions_docx_preview", { input: { candidateId: candidate.candidateId } }, decodeOpinionDocxImportPreview);
    if (preview.candidateId !== candidate.candidateId || preview.fileDigest !== candidate.rawDigest || preview.parserVersion !== candidate.parserVersion || preview.manuscript.manuscriptId !== candidate.baseline.manuscriptId || preview.manuscript.draftId !== candidate.baseline.draftId || preview.manuscript.artifactId !== candidate.baseline.artifactId || preview.manuscript.revisionId !== candidate.baseline.revisionId || preview.manuscript.receiptId !== candidate.baseline.receiptId || preview.comments.length !== candidate.comments.length || preview.comments.some((comment, index) => {
      const original = candidate.comments.at(index);
      return original?.commentId !== comment.commentId || original.text !== comment.text || original.externalQuote !== comment.externalQuote;
    })) throw Error("opinion_docx_preview_changed");
    if (!isAlive()) return;
    setDocxCommentPreview(preview); setSelectedDocxCommentIds([]);
  };
  const previewDocxComments = () => perform(async () => { if (!snapshot) throw Error("docx_snapshot_required"); await loadDocxCommentPreview(snapshot); });
  const importDocxComments = () => perform(async () => {
    const preview = docxCommentPreview, candidate = snapshot;
    if (!preview || candidate?.format !== "docx" || editorDirty) throw Error("opinion_docx_preview_required");
    const commentCounts = new Map<string, number>();
    for (const comment of preview.comments) commentCounts.set(comment.commentId, (commentCounts.get(comment.commentId) ?? 0) + 1);
    const selectedIds = selectedDocxCommentIds.filter((id) => commentCounts.get(id) === 1);
    if (!selectedIds.length || selectedIds.length !== selectedDocxCommentIds.length) throw Error("opinion_docx_selection_invalid");
    const input = buildOpinionDocxImportInput(preview.candidateId, preview.previewHash, selectedIds);
    const key = JSON.stringify(input);
    if (commentImportOperation.current?.key !== key) commentImportOperation.current = { key, requestId: crypto.randomUUID() };
    const opened = await researchRoomApi.kernel(projectId, "workflow_opinions_docx_import", { input: { ...input, requestId: commentImportOperation.current.requestId } }, decodeOpinionWorkspace);
    commentImportOperation.current = undefined;
    onOpenOpinionRound(opened.candidateId);
  });
  const selectResolution = (block: ExternalBlockDto, choice: ExternalResolutionDto["choice"]) => {
    setSaved(undefined); setNotice("");
    setResolutions(current => ({ ...current, [keyOf(block)]: { sectionId: block.sectionId, blockId: block.blockId, choice,
      ...(choice === "merge" ? { mergedText: block.currentText, ...(block.currentFigureCaption !== undefined ? { mergedFigureCaption: block.currentFigureCaption } : {}), ...(block.currentFigureAuthorExplanation !== undefined ? { mergedFigureAuthorExplanation: block.currentFigureAuthorExplanation } : {}) } : {}) } }));
  };
  const selectWordRevision = (block: ExternalBlockDto, id: string, selected: boolean) => {
    if (!snapshot) return;
    const next = (selected ? [...new Set([...wordRevisionIds, id])] : wordRevisionIds.filter(item => item !== id)).sort();
    void perform(() => compare(snapshot, mappings, next, keyOf(block)));
  };
  const keepCurrentWordBlock = (block: ExternalBlockDto) => {
    if (!snapshot) return;
    const blockIds = new Set((block.wordRevisions ?? []).map(item => item.id));
    void perform(() => compare(snapshot, mappings, wordRevisionIds.filter(id => !blockIds.has(id)), keyOf(block)));
  };
  const selectedRevisionsFor = (ids: string[]) => {
    const revisionsById = new Map(knownWordRevisions.map(revision => [revision.id, revision]));
    return ids.map(id => ({ id, revision: revisionsById.get(id) }));
  };
  const save = () => perform(async () => {
    if (!comparison) throw Error("review_preview_changed");
    const selectedResolutions = comparison.blocks.flatMap(block => {
      const resolution = resolutions[keyOf(block)];
      if (resolution) return resolution.choice === "local" ? [] : [resolution];
      const hasSelectedRevision = block.wordRevisions?.some(revision => selectedWordRevisionIds.has(revision.id));
      return hasSelectedRevision && block.wordMerge?.kind === "merged" ? [{ sectionId: block.sectionId, blockId: block.blockId, choice: "external" as const }] : [];
    });
    const input = { candidateId: comparison.snapshot.candidateId, expectedHeadDraftId: comparison.head.draftId, previewHash: comparison.previewHash, mappings,
      resolutions: selectedResolutions, ...(comparison.blocks.some(block => block.wordRevisions?.length) ? { wordRevisionIds } : {}) };
    const key = JSON.stringify(input);
    if (operation.current?.key !== key) operation.current = { key, requestId: crypto.randomUUID() };
    const result = await researchRoomApi.kernel(projectId, "manuscript_external_save", { input: { ...input, requestId: operation.current.requestId } }, decodeExternalSave);
    if (alive.current) { setSaved(result.read ?? undefined); setSavedWordRevisions(selectedRevisionsFor(wordRevisionIds)); setNotice(result.changed ? "saved" : "no_change"); }
    const refreshed = await researchRoomApi.kernel(projectId, "manuscript_external_read", { input: { candidateId: comparison.snapshot.candidateId } }, decodeExternalSnapshot);
    const previousBaseline = comparison.snapshot.baseline, refreshedBaseline = refreshed.baseline;
    if (refreshed.candidateId !== comparison.snapshot.candidateId || refreshed.rawDigest !== comparison.snapshot.rawDigest || refreshed.format !== comparison.snapshot.format || refreshed.parserVersion !== comparison.snapshot.parserVersion ||
      refreshedBaseline.manuscriptId !== previousBaseline.manuscriptId || refreshedBaseline.draftId !== previousBaseline.draftId || refreshedBaseline.artifactId !== previousBaseline.artifactId ||
      refreshedBaseline.revisionId !== previousBaseline.revisionId || refreshedBaseline.receiptId !== previousBaseline.receiptId || refreshedBaseline.revisionDigest !== previousBaseline.revisionDigest) throw Error("manuscript_binding_changed");
    if (alive.current) setSnapshot(refreshed);
    await list();
  });
  const prepare = () => perform(async () => {
    if (!saved || editorDirty) throw Error("save_or_discard_edits_first");
    const prepared = await researchRoomApi.kernel(projectId, "manuscript_prepare_adoption", { input: { manuscriptId, draftId: saved.manuscript.draftId, previewHash: saved.previewHash, requestId: `external-review-${saved.manuscript.draftId}`, reason } }, decodeManuscriptPrepareAdoption);
    setSaved(prepared); onPendingAdoption({ manuscriptId, draftId: prepared.manuscript.draftId, reviewId: prepared.review.id }); onReview(prepared.review);
  });
  const recoverDraft = (draftId: string) => perform(async () => {
    const recovered = await researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId, draftId } }, decodeManuscriptRead);
    if (!alive.current) return;
    const selected = snapshot?.savedWordSelections?.find(item => item.draftId === draftId);
    setSavedWordRevisions(selectedRevisionsFor(selected?.wordRevisionIds ?? []));
    setComparison(undefined); setResolutions({}); setMappings([]); operation.current = undefined;
    setSaved(recovered);
  });
  const openAdoption = (draftId: string, adoption: ManuscriptAdoptionDto) => perform(async () => {
    if (editorDirty) return;
    const read = await researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId, draftId } }, decodeManuscriptRead);
    if (read.manuscript.manuscriptId !== manuscriptId || read.manuscript.draftId !== draftId || read.adoption?.artifactId !== adoption.artifactId ||
      read.adoption.revisionId !== adoption.revisionId || read.adoption.receiptId !== adoption.receiptId || read.adoption.revisionDigest !== adoption.revisionDigest) throw Error("manuscript_binding_changed");
    if (alive.current) onOpen(read);
  });
  const selectedWordBlocks = comparison?.blocks.filter(block => block.wordRevisions?.some(revision => selectedWordRevisionIds.has(revision.id))) ?? [];
  const savedWordIds = new Set(savedWordRevisions.map(({ id }) => id));
  const savedWordBlocks = saved ? (comparison?.blocks ?? []).flatMap(block => {
    if (!block.wordRevisions?.some(revision => savedWordIds.has(revision.id))) return [];
    const savedBlock = saved.manuscript.sections.find(section => section.id === block.sectionId)?.blocks.find(item => item.id === block.blockId);
    return savedBlock ? [savedBlock] : [];
  }) : [];
  const unresolvedWordConflict = selectedWordBlocks.some(block => block.wordMerge?.kind === "conflict" && !resolutions[keyOf(block)]);
  const automaticallySelected = selectedWordBlocks.filter(block => block.wordMerge?.kind === "merged" && !resolutions[keyOf(block)]).length;
  const chosen = Object.values(resolutions).filter(item => item.choice !== "local").length + automaticallySelected;
  const docxCommentCounts = new Map<string, number>();
  for (const comment of docxCommentPreview?.comments ?? []) docxCommentCounts.set(comment.commentId, (docxCommentCounts.get(comment.commentId) ?? 0) + 1);
  const toggleDocxComment = (commentId: string, selected: boolean) => { setSelectedDocxCommentIds(current => selected ? [...new Set([...current, commentId])] : current.filter(id => id !== commentId)); };
  return <section className="manuscript-external-panel" data-testid="manuscript-external-panel" aria-label={say("外部改稿回流", "External manuscript edits")} aria-busy={busy}>
    <h3>{say("导入外部修改", "Import external edits")}</h3>
    <p>{say("先选择文件导出时的本地已采纳版本，再选择 Markdown 或 Sestina DOCX。外部内容只形成候选；选择修改后仍需在 Review 明确采纳。", "Choose the local adopted revision used for export, then select Markdown or a Sestina DOCX. External content remains a candidate; selected edits require explicit adoption in Review.")}</p>
    <Button disabled={busy} onClick={() => void load()}>{say("读取基线与已存候选", "Load baselines and saved candidates")}</Button>
    {error && <p role="alert">{say("操作未完成，原文件和正式稿保留。", "The operation did not complete. The original file and adopted manuscript are retained.")} {externalDetailLabel(error, en)}</p>}
    {notice && <p role="status">{notice === "cancelled" ? say("已取消选择文件。", "File selection cancelled.") : notice === "no_change" ? say("所选内容没有实际变化，未追加稿件版本。", "The selection has no content changes; no manuscript version was appended.") : say("所选修改已保存为独立候选稿，正式稿尚未改变。", "Selected edits are saved as a separate draft. The adopted manuscript has not changed.")}</p>}
    {opened && <>
      <label>{say("导出时的确切本地基线", "Exact local export baseline")}<select aria-label={say("导出时的确切本地基线", "Exact local export baseline")} value={baselineId} disabled={busy || readOnly} onChange={event => { setBaselineId(event.target.value); }}><option value="">{say("请选择已采纳版本", "Select an adopted revision")}</option>{baselines.map(base => <option value={base.draftId} key={base.draftId}>{base.title} · {base.revisionId} · {base.receiptId}</option>)}</select></label>
      <Button disabled={busy || readOnly || !baselineId} onClick={() => void pick()}>{say("选择外部 Markdown／DOCX", "Choose external Markdown / DOCX")}</Button>
      {candidates.length > 0 && <label>{say("恢复已存外部候选", "Resume saved external candidate")}<select aria-label={say("恢复已存外部候选", "Resume saved external candidate")} value={snapshot?.candidateId ?? ""} disabled={busy} onChange={event => { if (event.target.value) void restore(event.target.value); }}><option value="">{say("选择候选快照", "Choose candidate snapshot")}</option>{candidates.map(item => <option value={item.candidateId} key={item.candidateId} disabled={item.available === false}>{item.available === false ? `${say("不可用", "Unavailable")} · ${item.candidateId} · ${externalDetailLabel(item.reason, en)}` : `${item.name} · ${item.createdAt} · ${item.rawDigest}`}</option>)}</select></label>}
    </>}
    {snapshot && <div className="manuscript-external-provenance"><p>{say("冻结文件", "Frozen file")}: {snapshot.name} · {snapshot.format} · {snapshot.rawDigest}</p><p>{say("本地基线回执", "Local baseline receipt")}: {snapshot.baseline.receiptId} · {say("解析版本", "Parser version")}: {snapshot.parserVersion}</p><p>{say("作者身份：外部编辑者／未知。文件属性不授予研究权限。", "Author: external editor / unknown. File properties grant no research authority.")}</p>
      {snapshot.unmapped.length > 0 && <details><summary>{say("手工映射：核对本地基线全文与块身份", "Manual mapping: inspect local baseline text and block identities")}</summary>{mappingTargets.map(target => <details key={target.blockId}><summary>{target.label}</summary><pre tabIndex={0}>{target.text}</pre></details>)}</details>}
      <Button disabled={busy} onClick={() => void perform(() => compare(snapshot, mappings))}>{say("按当前正式稿重新比较", "Compare against current adopted revision")}</Button>
      <Button disabled={busy} onClick={cancel}>{say("取消本次处理", "Cancel this review of external edits")}</Button>
      {(snapshot.savedDraftIds?.length ?? 0) > 0 && <label>{say("恢复已保存的回流草稿", "Resume a saved imported draft")}<select aria-label={say("恢复已保存的回流草稿", "Resume a saved imported draft")} value={saved?.manuscript.draftId ?? ""} disabled={busy} onChange={event => { if (event.target.value) void recoverDraft(event.target.value); }}><option value="">{say("选择候选稿", "Choose a candidate draft")}</option>{snapshot.savedDraftIds?.map(draftId => <option key={draftId} value={draftId}>{draftId}</option>)}</select></label>}
    </div>}
    {snapshot?.format === "docx" && <section className="manuscript-external-comments" data-testid="manuscript-external-comments" aria-label={say("DOCX 批注导入", "DOCX comment import")}>
      <h4>{say("导入普通 DOCX 批注", "Import ordinary DOCX comments")}</h4>
      <p>{say("批注与正文外改分开处理。选择批注只会创建意见来源，不采纳正文修改，也不把 Word 的解决状态变成本地处置。", "Comments and body edits are handled separately. Selecting comments creates opinion sources only; it does not adopt body edits or turn Word's resolved state into a local decision.")}</p>
      {editorDirty && <p role="status">{say("稿件编辑器有未保存内容。先保存或放弃这些编辑，再导入批注；当前编辑保持不变。", "The manuscript editor has unsaved changes. Save or discard them before importing comments; those edits remain untouched.")}</p>}
      {!docxCommentPreview ? <Button disabled={busy || editorDirty} onClick={() => void previewDocxComments()}>{say("读取此冻结 DOCX 的批注", "Read comments from this frozen DOCX")}</Button> : <>
        <p>{say("冻结批注来源", "Frozen comment source")}: {docxCommentPreview.fileDigest} · {say("解析版本", "Parser version")}: {docxCommentPreview.parserVersion} · {say("快照", "Snapshot")}: {docxCommentPreview.snapshotId}</p>
        {docxCommentPreview.comments.length === 0 ? <p role="status">{say("此 DOCX 快照没有可导入批注。", "This DOCX snapshot has no importable comments.")}</p> : <ul className="manuscript-external-comment-list">
          {docxCommentPreview.comments.map((comment, index) => {
            const duplicateId = docxCommentCounts.get(comment.commentId) !== 1;
            const selected = selectedDocxCommentIds.includes(comment.commentId);
            const baselineTarget = commentFieldValue(baselineRead, comment), currentTarget = commentFieldValue(currentRead, comment);
            const path = comment.mapping.sectionId && comment.mapping.blockId ? `${comment.mapping.sectionId} · ${comment.mapping.blockId} · ${opinionDocxFieldLabel(comment.mapping.field, en)}${comment.mapping.cell ? ` · ${opinionDocxCellLocation(comment.mapping.cell, en)}` : ""}` : "";
            const hasInspectablePath = Boolean(path) && baselineTarget.exists;
            return <li key={`${comment.commentId}:${index}`} className="manuscript-external-comment">
              <label className="manuscript-external-comment-select"><input type="checkbox" checked={selected} disabled={busy || readOnly || editorDirty || duplicateId || !comment.text.trim()} onChange={event => { toggleDocxComment(comment.commentId, event.target.checked); }} />
                <span>{say("加入意见轮次", "Include in opinion round")} · {say("批注 ID", "Comment ID")} {comment.commentId}</span>
              </label>
              {duplicateId && <p role="status">{say("此快照中的批注 ID 重复，不能安全导入。", "This snapshot repeats the comment ID; it cannot be imported safely.")}</p>}
              <p>{say("定位状态", "Mapping status")}: {opinionDocxMappingStatusLabel(comment.mapping.status, en)}{comment.mapping.reasonCodes.length ? ` · ${comment.mapping.reasonCodes.map(code => externalDetailLabel(code, en)).join(" · ")}` : ""}</p>
              {comment.reportedAuthor && <p>{say("文件自报作者", "File-reported author")}: {comment.reportedAuthor.author ?? ""}{comment.reportedAuthor.initials ? ` (${comment.reportedAuthor.initials})` : ""} · {say("未经身份认证", "identity unverified")}{comment.reportedDate ? ` · ${comment.reportedDate}` : ""}</p>}
              <h5>{say("批注全文", "Full comment")}</h5><pre tabIndex={0}>{comment.text}</pre>
              <h5>{say("被批注的外部原文", "External text under comment")}</h5><pre tabIndex={0}>{comment.externalQuote || say("没有可可靠提取的范围原文", "No reliable range text was extracted")}</pre>
              {comment.externalState.resolved === null && <p>{say("外部解决状态：未知", "External resolved state: unknown")}</p>}
              {comment.externalState.resolved !== null && <p>{say("文件自报已解决", "File-reported resolved")}: {comment.externalState.resolved ? say("是", "yes") : say("否", "no")} · {say("不代表本地意见已处置", "does not mark the local opinion handled")}</p>}
              {comment.externalState.threaded && <p>{say("此批注属于外部线程", "This comment is part of an external thread")}{comment.externalState.parentCommentId ? ` · ${say("父批注", "parent comment")} ${comment.externalState.parentCommentId}` : ""}</p>}
              {comment.externalState.replies.length > 0 && <details><summary>{say("外部批注回复", "External comment replies")} ({comment.externalState.replies.length})</summary><ul>{comment.externalState.replies.map((reply, replyIndex) => <li key={`${reply.commentId}:${replyIndex}`}><p>{say("回复", "Reply")} {reply.commentId}{reply.reportedDate ? ` · ${reply.reportedDate}` : ""}{reply.reportedAuthor?.author ? ` · ${reply.reportedAuthor.author}` : ""}</p><pre tabIndex={0}>{reply.text}</pre></li>)}</ul></details>}
              {comment.externalState.unsupportedParts.length > 0 && <p>{say("待处理的批注来源信息", "Comment source details needing review")}: {comment.externalState.unsupportedParts.map(code => externalDetailLabel(code, en)).join(" · ")}</p>}
              {path && <p>{say("建议目标（需在意见处理中确认）", "Suggested target (confirm in opinion handling)")}: {path}</p>}
              <details className="manuscript-external-comment-location-details"><summary>{say("查看定位与解析依据", "Show location and parsing details")}</summary>
                <p>{say("来源范围", "Source range")}: {comment.sourceRange.coordinateSpace} · {comment.sourceRange.start ?? "?"}–{comment.sourceRange.end ?? "?"}{comment.sourceRange.bookmark ? ` · ${say("书签", "bookmark")} ${comment.sourceRange.bookmark}` : ""}</p>
                <p>{say("结构映射状态代码", "Structural mapping status code")}: {comment.mapping.status}{comment.mapping.reasonCodes.length ? ` · ${say("定位原因代码", "mapping reason codes")}: ${comment.mapping.reasonCodes.join(", ")}` : ""}</p>
                {comment.externalState.unsupportedParts.length > 0 && <p>{say("来源待处理代码", "Source detail codes")}: {comment.externalState.unsupportedParts.join(", ")}</p>}
                <p>{say("定位线索", "Locator evidence")}: {typeof comment.locator === "string" ? comment.locator : JSON.stringify(comment.locator)}</p>
              </details>
              {hasInspectablePath ? <><p>{comment.mapping.status === "confirmed_candidate" ? say("这是唯一、原文匹配的结构候选；仍需作者在意见处理中确认。", "This is a unique structural candidate with matching text; the author must still confirm it in opinion handling.") : say("以下结构位置只是映射线索，尚未确认；请核对基线与当前稿内容，或在意见处理中另选位置。", "The structural path below is only a mapping hint and is not confirmed; compare the baseline and current text or choose another location in opinion handling.")}</p><div className="manuscript-external-comment-targets"><section><h5>{say("本地基线此位置的内容", "Baseline content at this path")}</h5><pre tabIndex={0}>{baselineTarget.value}</pre></section><section><h5>{say("当前正式稿同一结构位置", "Current adopted manuscript at the same structural path")}</h5><pre tabIndex={0}>{currentTarget.exists ? currentTarget.value : say("此结构目标在当前正式稿中不存在；不会自动改猜其他位置。", "This structural target no longer exists in the current adopted manuscript; no replacement location is guessed.")}</pre></section></div></> : <p>{say("没有唯一且可核对的本地稿件目标。导入后可保留为全稿意见，或在意见处理中明确选择并确认目标。", "There is no unique, verifiable local manuscript target. After import, keep this as a whole-manuscript opinion or explicitly select and confirm a target in opinion handling.")}</p>}
            </li>;
          })}
        </ul>}
        <p>{say(`已选择 ${selectedDocxCommentIds.length} 条批注；未选批注仍保留在此冻结快照中。`, `${selectedDocxCommentIds.length} comment(s) selected; unselected comments remain in this frozen snapshot.`)}</p>
        <Button disabled={busy || readOnly || editorDirty || selectedDocxCommentIds.length === 0} onClick={() => void importDocxComments()}>{say("把所选批注加入意见处理", "Add selected comments to opinion handling")}</Button>
      </>}
    </section>}
    {comparison && <div data-testid="manuscript-external-comparison">
      <p>{say("当前正式版本", "Current adopted revision")}: {comparison.head.adoption.revisionId} · {comparison.head.adoption.receiptId}</p>
      <p>{say("数字、单位、样本口径、引文位置及解释修改须复核；采纳文字不等于核验科学解释。原分析、Run 与冻结图形不会被改写。", "Changes to numbers, units, sample scope, citation positions and interpretation require review. Accepting wording does not verify its scientific meaning. Original analysis, Runs and frozen figures remain intact.")}</p>
      <Issues values={comparison.warnings} en={en} />
      {comparison.unsupported.length > 0 && <section><h4>{say("未支持／待处理内容", "Unsupported / pending content")}</h4><p>{say("这些内容保留在冻结原文件中，未转换为可采纳正文。不能据此声称完整导入。", "These items remain in the frozen original file and are not converted to adoptable text. This is not a complete import.")}</p><Issues values={comparison.unsupported} en={en} /></section>}
      {comparison.unmapped.length > 0 && <section><h4>{say("未映射内容", "Unmapped content")}</h4><p>{say("缺失定位不代表删除。仅对允许手工映射的候选，明确选择一个现有目标块后重新比较；同一目标不得重复映射。", "Missing anchors do not mean deletion. For candidates eligible for manual mapping, explicitly choose an existing target and compare again. Each target may be mapped only once.")}</p>{comparison.unmapped.map(item => <details key={item.id}><summary>{externalDetailLabel(item.reason, en)} · {item.locator ? JSON.stringify(item.locator) : item.id}</summary><pre tabIndex={0}>{item.text}</pre><label>{say("明确指定目标块", "Explicit target block")}<select aria-label={say("明确指定目标块", "Explicit target block")} disabled={busy || readOnly} value={mappings.find(mapping => mapping.unmappedId === item.id)?.blockId ?? ""} onChange={event => { const target = mappingTargets.find(entry => entry.blockId === event.target.value); setMappings(current => [...current.filter(mapping => mapping.unmappedId !== item.id), ...(target ? [{ unmappedId: item.id, sectionId: target.sectionId, blockId: target.blockId }] : [])]); setComparison(undefined); setSaved(undefined); }}><option value="">{say("保持未映射", "Leave unmapped")}</option>{mappingTargets.map(target => <option key={target.blockId} value={target.blockId}>{target.label}</option>)}</select></label></details>)}</section>}
      {comparison.blocks.map(block => {
        const resolution = resolutions[keyOf(block)], hasWordRevisions = Boolean(block.wordRevisions?.length), selectedWordRevision = block.wordRevisions?.some(revision => selectedWordRevisionIds.has(revision.id)) ?? false;
        const wordConflict = block.wordMerge?.kind === "conflict" ? block.wordMerge : undefined,
          wordMerge = block.wordMerge?.kind === "merged" ? block.wordMerge : undefined;
        const choice = resolution?.choice ?? (wordConflict ? "" : selectedWordRevision ? "external" : "local"), editable = ["external_only", "conflict", "word_merged"].includes(block.status);
        const field = (property: "mergedText" | "mergedFigureCaption" | "mergedFigureAuthorExplanation", value: string) => { setSaved(undefined); setNotice(""); setResolutions(current => ({ ...current, [keyOf(block)]: { ...(current[keyOf(block)] ?? { sectionId: block.sectionId, blockId: block.blockId, choice: "merge" }), [property]: value } })); };
        return <details key={keyOf(block)} className="manuscript-external-block" data-testid={`external-block-${block.blockId}`} open={editable || hasWordRevisions}>
          <summary>{externalStatusLabel(block.status, en)}{hasWordRevisions && !selectedWordRevision ? ` · ${say("有 Word 修订待选择", "Word revisions available")}` : ""} · {block.blockId}</summary>
          {hasWordRevisions && <section data-testid={`word-revisions-${block.blockId}`}><h5>{say("逐处选择 Word 修订", "Choose Word revisions individually")}</h5>
            <ul className="manuscript-external-comment-list">{block.wordRevisions?.map((revision, index) => {
              const history = snapshot?.wordRevisionHistory?.filter(record => record.wordRevisionIds.includes(revision.id)) ?? [];
              return <li key={revision.id} data-testid={`word-revision-${revision.id}`}>
              <label className="manuscript-external-comment-select"><input type="checkbox" checked={selectedWordRevisionIds.has(revision.id)} disabled={busy || readOnly || block.impacts.includes("local_block_removed")} onChange={event => { selectWordRevision(block, revision.id, event.target.checked); }} />
                <span>{say(`选择修订 ${index + 1}`, `Select revision ${index + 1}`)} · {say("删除", "Delete")} {revision.deletedText ? <del>{revision.deletedText}</del> : say("无", "none")} · {say("加入", "Insert")} {revision.insertedText ? <ins>{revision.insertedText}</ins> : say("无", "none")}</span>
              </label><small>{say("原文书签与范围", "Baseline bookmark and range")} {revision.bookmark} · UTF-16 {revision.start}–{revision.end}</small>
              {history.length > 0 && <ul>{history.map(entry => <li key={entry.draftId}>
                {entry.kind === "adopted" ? <>{say("曾正式采纳于", "Adopted in")} {entry.adoption.revisionId} <Button disabled={busy || editorDirty} onClick={() => void openAdoption(entry.draftId, entry.adoption)}>{say("打开采纳版本", "Open adopted version")}</Button></>
                  : <>{entry.kind === "draft" ? say("草稿选择", "Draft selection") : say("曾在草稿中选择，无法确认该项是否采纳", "Selected in a draft. Adoption of this revision is unconfirmed.")} · {entry.draftId}</>}
              </li>)}</ul>}
              {snapshot?.wordRevisionHistoryIncomplete ? <p>{say("部分处理记录无法确认", "Some handling records could not be confirmed")}</p>
                : history.length === 0 && <p>{say("待处理", "Pending")}</p>}
              {wordConflict?.revisionIds.includes(revision.id) && <p role="status">{wordConflict.reason === "source_changed" ? say("此处的稿件块或来源关系已变，需人工处理。", "The manuscript block or its source relationships changed here. Resolve this edit manually.")
                : wordConflict.reason === "alignment_limit" ? say("此段过长，无法自动核对修订位置。", "This paragraph is too long to verify revision positions automatically.")
                  : say("此处与当前稿重叠或无法唯一定位，需人工合并。", "This edit overlaps a current change or has no unique location. Merge it manually.")}</p>}
            </li>;
            })}</ul>
          </section>}
          <div className="manuscript-external-columns">{(["base", "current", "external"] as const).map(side => <section key={side}><h5>{side === "base" ? say("导出基线", "Export baseline") : side === "current" ? say("当前正式稿", "Current adopted manuscript") : wordMerge ? say("基于当前正式稿的整段预览", "Full paragraph preview on the current adopted manuscript") : hasWordRevisions ? say("所选外部建议的整段预览", "Selected external edits, full paragraph") : say("外部候选", "External candidate")}</h5><pre tabIndex={0} data-testid={side === "external" && hasWordRevisions ? `word-selected-preview-${block.blockId}` : undefined}>{side === "external" && wordMerge ? <WordMergePreview merge={wordMerge} /> : block[`${side}Text`]}</pre>{block[`${side}FigureCaption`] !== undefined && <><h6>{say("图注", "Figure caption")}</h6><pre tabIndex={0}>{block[`${side}FigureCaption`]}</pre></>}{block[`${side}FigureAuthorExplanation`] !== undefined && <><h6>{say("作者解释", "Author explanation")}</h6><pre tabIndex={0}>{block[`${side}FigureAuthorExplanation`]}</pre></>}</section>)}</div>
          {block.impacts.length > 0 && <p>{hasWordRevisions ? say("来源影响", "Source impact") : say("来源影响／待校准", "Source impact / calibration required")}: {block.impacts.map(impact => externalDetailLabel(impact, en)).join(" · ")}</p>}
          {editable && <label>{say("修改选择", "Edit choice")} · {block.blockId}<select aria-label={`${block.blockId} ${en ? "Edit choice" : "修改选择"}`} value={choice} disabled={busy || readOnly} onChange={event => { const next = event.target.value as ExternalResolutionDto["choice"]; if (next === "local" && selectedWordRevision) keepCurrentWordBlock(block); else selectResolution(block, next); }}>
            {wordConflict && <option value="" disabled>{say("请选择如何处理本地与外部修改", "Choose how to resolve the local and external edits")}</option>}
            <option value="local">{say("保留当前稿（不采纳此项）", "Keep current (do not select)")}</option>{!wordConflict && <option value="external">{wordMerge ? say("采用所选修订", "Use selected revisions") : say("采用外部修改", "Use external edit")}</option>}<option value="merge">{say("编辑合并文字", "Edit merged text")}</option></select></label>}
          {choice === "merge" && <><label>{say("完整合并正文", "Complete merged text")}<textarea aria-label={say("完整合并正文", "Complete merged text")} rows={8} disabled={busy || readOnly} value={resolution?.mergedText ?? ""} onChange={event => { field("mergedText", event.target.value); }} /></label>{block.kind === "figure" && <><label>{say("合并图注", "Merged caption")}<textarea aria-label={say("合并图注", "Merged caption")} disabled={busy || readOnly} value={resolution?.mergedFigureCaption ?? ""} onChange={event => { field("mergedFigureCaption", event.target.value); }} /></label><label>{say("合并作者解释", "Merged author explanation")}<textarea aria-label={say("合并作者解释", "Merged author explanation")} disabled={busy || readOnly} value={resolution?.mergedFigureAuthorExplanation ?? ""} onChange={event => { field("mergedFigureAuthorExplanation", event.target.value); }} /></label></>}</>}
        </details>;
      })}
      {!comparison.blocks.some(block => ["external_only", "conflict"].includes(block.status) || block.wordRevisions?.length) && <p role="status">{say("没有可选的正文修改。未映射和未支持项目需单独处理，不会自动删除或覆盖。", "No selectable text changes. Unmapped and unsupported items need separate handling; nothing is automatically deleted or overwritten.")}</p>}
      <p>{say(`已选择 ${chosen} 个块；其余当前内容保留。`, `${chosen} block(s) selected; other current content is retained.`)}</p>
      {unresolvedWordConflict && <p role="status">{say("所选 Word 修订与当前稿均有改动，请先为该段选择处理方式。", "The selected Word revisions and the current manuscript both change this paragraph. Choose how to resolve it first.")}</p>}
      <Button disabled={busy || readOnly || chosen === 0 || unresolvedWordConflict} onClick={() => void save()}>{say("保存所选修改为候选稿", "Save selected edits as candidate draft")}</Button>
    </div>}
    {saved && <section data-testid="manuscript-external-saved"><h4>{say("回流候选稿已保存", "Imported candidate draft saved")}</h4><p>{saved.manuscript.draftId} · {saved.adoption ? say("已正式采纳", "Adopted") : say("尚未正式采纳", "Not yet adopted")}</p>
      {savedWordRevisions.length > 0 && <section data-testid={`word-saved-selection-${saved.manuscript.draftId}`}><h5>{say("本次选择的 Word 修订", "Word revisions selected for this draft")}</h5><ul>{savedWordRevisions.map(({ id, revision }) => <li key={id}>{revision ? <>{say("删除", "Delete")} {revision.deletedText ? <del>{revision.deletedText}</del> : say("无", "none")} · {say("加入", "Insert")} {revision.insertedText ? <ins>{revision.insertedText}</ins> : say("无", "none")}</> : id}</li>)}</ul></section>}
      {savedWordBlocks.map(block => {
        const status = saved.authorStatements.find(statement => statement.blockId === block.id)?.judgmentStatus ?? block.updateStatus;
        if (status !== "review_required" && status !== "needs_calibration") return null;
        return <p key={block.id} data-testid={`word-saved-impact-${block.id}`}>
          {externalDetailLabel(status === "needs_calibration" ? "result_text_needs_calibration" : "wording_requires_author_review", en)}
        </p>;
      })}
      {editorDirty && <p>{say("当前编辑器仍有未保存文字，已保持不变。保存或放弃这些编辑后，再打开候选或进入 Review。", "The editor still has unsaved text, preserved unchanged. Save or discard those edits before opening the candidate or entering Review.")}</p>}
      <Button disabled={busy || editorDirty} onClick={() => { onOpen(saved); }}>{say("打开候选稿查看", "Open candidate draft")}</Button>
      <label>{say("采纳理由", "Adoption reason")}<textarea aria-label={say("采纳理由", "Adoption reason")} value={reason} disabled={busy || readOnly} onChange={event => { setReason(event.target.value); }} /></label>
      <Button disabled={busy || readOnly || editorDirty || !reason.trim() || Boolean(saved.adoption)} onClick={() => void prepare()}>{say("将候选稿送入 Review", "Send candidate draft to Review")}</Button>
    </section>}
  </section>;
}
