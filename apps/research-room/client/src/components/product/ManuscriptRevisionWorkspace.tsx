import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeManuscriptPrepareAdoption, decodeManuscriptRead, type ManuscriptReadDto } from "../../api/manuscript-dto.js";
import { decodeManuscriptEditPreview, decodeManuscriptEditWorkspace, type ManuscriptEditEntryDto, type ManuscriptEditInputDto,
  type ManuscriptEditPreviewDto, type ManuscriptEditWorkspaceDto } from "../../api/manuscript-edit-dto.js";
import type { RevisionDeliveryNavigationDto } from "../../api/revision-delivery-dto.js";
import { Button } from "../primitives/Button.js";
import { ManuscriptRecordedEdit, manuscriptReplyTarget, manuscriptText, manuscriptVersionLabel } from "./ManuscriptEditEvidence.js";
import { ManuscriptTextEditor, type ManuscriptEditorValue } from "./ManuscriptTextEditor.js";
import { ManuscriptVersionComparison } from "./ManuscriptVersionComparison.js";
import "../../styles/manuscript-edit.css";

type Mode = "edit" | "compare" | "history";
export interface ManuscriptRevisionEntry extends ManuscriptEditEntryDto { focus?: Mode; historyId?: string; revisionDraftId?: string }
export interface ManuscriptCollationEdit { historyId: string; version: number; localDraftId: string; edits: { blockId: string; text: string }[] }
interface WorkspaceProps {
  projectId: string; entry: ManuscriptRevisionEntry; en: boolean; readOnly: boolean; collation?: ManuscriptCollationEdit | undefined;
  onClose: (manuscriptId?: string) => void; onOpenDraft: (manuscriptId: string, draftId: string) => void; onCandidate: (read: ManuscriptReadDto) => void;
  onReview: (manuscriptId: string, draftId: string, reviewId: string) => void;
  onReply: (target: RevisionDeliveryNavigationDto, entry: ManuscriptRevisionEntry) => void;
  onDelivery: (manuscriptId: string, historyId?: string, candidateId?: string) => void;
}
interface PendingReview { reviewId: string; draftId: string; version: number; status: string }

function decodePending(value: unknown): PendingReview[] {
  const v = value as { items?: unknown } | null;
  if (!Array.isArray(v?.items)) throw Error("invalid_manuscript_edit_projection");
  return v.items.map((item: unknown) => {
    const p = item as Partial<PendingReview> | null;
    if (!p || typeof p.reviewId !== "string" || typeof p.draftId !== "string" || typeof p.status !== "string" || typeof p.version !== "number" ||
      !Number.isSafeInteger(p.version)) throw Error("invalid_manuscript_edit_projection");
    return { reviewId: p.reviewId, draftId: p.draftId, version: p.version, status: p.status };
  });
}

function editError(failure: unknown, en: boolean) {
  const code = failure && typeof failure === "object" && "code" in failure ? String(failure.code) : failure instanceof Error ? failure.message : "";
  const errors: Record<string, [string, string]> = {
    stale_revision: ["稿件草稿或依据已有变化。请重新读取，再核对你准备的改文。", "The draft or evidence changed. Reload it and check your proposed edits again."],
    manuscript_edit_preview_changed: ["当前选择与上次预览不同，请重新预览。", "The current selections differ from the preview. Preview them again."],
    manuscript_edit_source_unavailable: ["无法读取对应的稿件或正式答复。", "The associated manuscript or adopted reply could not be read."],
    manuscript_edit_reference_changed: ["正文中的图表引用发生变化，请核对原有引用标记。", "A figure or table reference changed. Check the original reference markers."],
    manuscript_scope_violation: ["所选改文与确切正文位置或原有引用不一致，请重新核对。", "The proposed wording differs from the selected manuscript location or its protected references."],
    manuscript_binding_changed: ["所选文字或研究依据已变化。请预览并重新复核相应句子。", "The wording or its evidence changed. Preview and review the affected sentences again."],
    review_preview_changed: ["预览之后稿件或依据已有变化，请重新预览。", "The manuscript or evidence changed after preview. Preview again."],
    invalid_manuscript_edit_projection: ["读取到的版本和所选稿件或答复不一致。", "The returned version does not match the selected manuscript or reply."],
  };
  return errors[code]?.[en ? 1 : 0] ?? (en ? `The manuscript action could not complete${code ? ` (${code})` : ""}.` : `稿件操作未完成${code ? `（${code}）` : ""}。`);
}

export function ManuscriptRevisionWorkspace({ projectId, entry, en, readOnly, collation, onClose, onOpenDraft, onCandidate, onReview, onReply, onDelivery }: WorkspaceProps) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [mode, setMode] = useState<Mode>(entry.focus ?? "edit");
  const [workspace, setWorkspace] = useState<ManuscriptEditWorkspaceDto>();
  const [pending, setPending] = useState<PendingReview[]>([]);
  const [pendingError, setPendingError] = useState(false);
  const [selectedBlock, setSelectedBlock] = useState("");
  const [edits, setEdits] = useState<ManuscriptEditorValue[]>([]);
  const [preview, setPreview] = useState<{ key: string; result: ManuscriptEditPreviewDto }>();
  const [saved, setSaved] = useState<ManuscriptReadDto>();
  const [recoveredFrom, setRecoveredFrom] = useState("");
  const [adoptionReason, setAdoptionReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);
  const [discard, setDiscard] = useState<(() => void)>();
  const [reload, setReload] = useState(0);
  const active = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef<{ key: string; id: string }>(undefined);
  const submitId = useRef<{ key: string; id: string }>(undefined);
  const busyRef = useRef(false);
  const reply = workspace?.reply ?? null;
  const changed = edits.filter(value => value.text !== workspace?.blocks.find(block => block.blockId === value.blockId)?.text);
  const dirty = changed.length > 0 && !saved;

  useEffect(() => {
    const controller = new AbortController();
    const input: ManuscriptEditEntryDto = { ...(entry.manuscriptId ? { manuscriptId: entry.manuscriptId } : {}),
      ...(entry.replyRevisionId ? { replyRevisionId: entry.replyRevisionId } : {}), ...(entry.itemId ? { itemId: entry.itemId } : {}) };
    active.current = true; setBusy(true); setError(""); setPendingError(false); heading.current?.focus();
    void researchRoomApi.kernel(projectId, "manuscript_edit_workspace", { input }, raw => decodeManuscriptEditWorkspace(raw, input), controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setWorkspace(value);
      const eligible = value.blocks.filter(block => block.editable && (!value.reply || block.located));
      setSelectedBlock(eligible.length === 1 ? eligible[0]?.blockId ?? "" : "");
      if (collation) setEdits(collation.edits.map(edit => ({ ...edit, reason: "", replySentenceIds: [], reviews: [] })));
      setBusy(false);
      return researchRoomApi.kernel(projectId, "manuscript_edit_pending", { input: { manuscriptId: value.manuscriptId } }, decodePending, controller.signal)
        .then(rows => { if (!controller.signal.aborted) setPending(rows); })
        .catch(() => { if (!controller.signal.aborted) setPendingError(true); });
    }).catch((failure: unknown) => { if (!controller.signal.aborted) { setError(editError(failure, en)); setBusy(false); } });
    return () => { active.current = false; controller.abort(); };
  }, [projectId, entry.manuscriptId, entry.itemId, entry.replyRevisionId, collation, reload, en]);

  useEffect(() => {
    const protect = (event: Event) => { if (dirty) event.preventDefault(); };
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    window.addEventListener("sestina-before-navigate", protect);
    window.addEventListener("beforeunload", beforeUnload);
    return () => { window.removeEventListener("sestina-before-navigate", protect); window.removeEventListener("beforeunload", beforeUnload); };
  }, [dirty]);

  const protect = (next: () => void) => { if (dirty) setDiscard(() => next); else next(); };
  const close = () => { protect(() => { onClose(workspace?.manuscriptId); }); };
  const run = async (work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(""); setNotice("");
    try { await work(); }
    catch (failure) { if (active.current) setError(editError(failure, en)); }
    finally { busyRef.current = false; if (active.current) setBusy(false); }
  };
  const validCollationBase = !collation || collation.localDraftId === workspace?.baseDraftId;
  const eligible = workspace?.blocks.filter(block => block.editable && (!reply || block.located)) ?? [];
  const visible = collation ? eligible.filter(block => edits.some(edit => edit.blockId === block.blockId)) : eligible.filter(block => block.blockId === selectedBlock);
  const picked = workspace && changed.length > 0 && validCollationBase && changed.every(edit => eligible.some(block => block.blockId === edit.blockId))
    ? { manuscriptId: workspace.manuscriptId, baseDraftId: workspace.baseDraftId, ...(reply ? { itemId: reply.itemId, replyRevisionId: reply.replyRevisionId } : {}),
      ...(collation ? { collation: { historyId: collation.historyId, version: collation.version } } : {}),
      edits: changed.map(edit => ({ ...edit, reviews: edit.reviews.filter(item => item.confirmed && item.reason.trim() && item.evidenceIds.length > 0) })) } satisfies ManuscriptEditInputDto : undefined;
  const editKey = picked ? JSON.stringify(picked) : "";
  const approvedPreview = preview?.key === editKey && preview.result.ready ? preview.result : undefined;
  const hasRemovedReferences = changed.some(edit => workspace?.blocks.find(block => block.blockId === edit.blockId)?.references.some(ref => {
    const original = workspace.blocks.find(block => block.blockId === edit.blockId)?.text ?? "";
    return original.split(ref.token).length !== edit.text.split(ref.token).length;
  }));
  const previewChanges = () => run(async () => {
    if (!picked) return;
    const result = await researchRoomApi.kernel(projectId, "manuscript_edit_preview", { input: picked }, decodeManuscriptEditPreview);
    if (!active.current) return;
    if (result.edits.length !== picked.edits.length || result.edits.some(row => !picked.edits.some(edit => edit.blockId === row.blockId && edit.text === row.after)))
      throw Error("invalid_manuscript_edit_projection");
    setPreview({ key: editKey, result });
    setNotice(result.ready ? say("改文和作者复核已核对，可以保存候选稿。", "The edits and author review are ready to save as a candidate.")
      : say("已预览改文。请完成对应的作者理由、原句选择和依据复核。", "The edits are previewed. Complete the applicable reasons, reply sentence selections, and evidence reviews."));
  });
  const save = () => run(async () => {
    if (!picked || !approvedPreview) return;
    const { previewHash } = approvedPreview;
    if (request.current?.key !== previewHash) request.current = { key: previewHash, id: crypto.randomUUID() };
    const result = await researchRoomApi.kernel(projectId, "manuscript_edit_save", { input: { ...picked, requestId: request.current.id, previewHash } }, decodeManuscriptRead);
    if (!active.current) return;
    if (result.manuscript.manuscriptId !== picked.manuscriptId) throw Error("invalid_manuscript_edit_projection");
    setSaved(result); onCandidate(result);
    setNotice(say("已保存为稿件候选，可以通过正式审议采纳。", "Saved as a manuscript candidate. Submit it for formal adoption."));
  });
  const submit = (draftId: string) => run(async () => {
    if (!workspace) return;
    const manuscriptId = workspace.manuscriptId;
    const current = saved?.manuscript.draftId === draftId ? saved : await researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId, draftId } }, decodeManuscriptRead);
    if (current.manuscript.manuscriptId !== manuscriptId || current.manuscript.draftId !== draftId) throw Error("invalid_manuscript_edit_projection");
    if (current.pendingReview?.draftId === draftId) { onReview(manuscriptId, draftId, current.pendingReview.reviewId); return; }
    const input = { manuscriptId, draftId, previewHash: current.previewHash, reason: adoptionReason.trim() || say("确认正式采纳本次稿件修改。", "Formally adopt these manuscript revisions."),
      target: current.adoption ? { artifactId: current.adoption.artifactId, revisionId: current.adoption.revisionId } : null };
    const key = JSON.stringify(input);
    if (submitId.current?.key !== key) submitId.current = { key, id: crypto.randomUUID() };
    const result = await researchRoomApi.kernel(projectId, "manuscript_prepare_adoption", { input: { ...input, requestId: submitId.current.id } }, decodeManuscriptPrepareAdoption);
    if (!active.current) return;
    onCandidate(result); onReview(manuscriptId, result.manuscript.draftId, result.review.id);
  });
  const openReply = (target: RevisionDeliveryNavigationDto) => { onReply(target, { ...entry, ...(workspace ? { manuscriptId: workspace.manuscriptId } : {}), focus: mode }); };
  const openDraft = (draftId: string) => { if (workspace) protect(() => { onOpenDraft(workspace.manuscriptId, draftId); }); };
  const openDelivery = (historyId?: string, candidateId?: string) => { if (workspace) protect(() => { onDelivery(workspace.manuscriptId, historyId, candidateId); }); };
  const recorded = workspace?.history.filter(item => (!entry.revisionDraftId || item.version.draftId === entry.revisionDraftId) &&
    (!reply || (item.reply?.replyRevisionId === reply.replyRevisionId && item.reply.itemId === reply.itemId))) ?? [];
  const historicalVersion = workspace?.versions.find(version => version.draftId === entry.revisionDraftId);
  const currentCandidate = workspace?.versions.find(version => version.draftId === workspace.baseDraftId && !version.revisionId && recorded.some(item => item.version.draftId === version.draftId));
  const pendingRows = pending.length ? pending : workspace?.pendingReview ? [{ ...workspace.pendingReview,
    version: workspace.versions.find(row => row.draftId === workspace.pendingReview?.draftId)?.version ?? 0, status: "" }] : [];
  const savedId = saved?.manuscript.draftId ?? currentCandidate?.draftId;
  return <div className="manuscript-edit manuscript-edit-stack" aria-busy={busy}>
    <header className="task-heading"><div><h1 ref={heading} tabIndex={-1}>{say("稿件修订", "Manuscript revisions")}</h1>{workspace && <p>{workspace.title}</p>}</div>
      <div className="action-row">
        <Button type="button" variant="quiet" disabled={busy} onClick={close}>{say("返回稿件", "Back to manuscript")}</Button>
        {reply && <Button type="button" variant="quiet" disabled={busy} onClick={() => { openReply(manuscriptReplyTarget(reply)); }}>{say("返回来源答复", "Back to source reply")}</Button>}
        {workspace && <Button type="button" variant="quiet" disabled={busy} onClick={() => { openDelivery(entry.historyId); }}>{say("打开返修交付", "Open revision delivery")}</Button>}
      </div>
    </header>
    {discard && <section className="manuscript-edit-card" role="alert"><p>{say("有未保存的改文。离开当前页面？", "Manuscript edits are unsaved. Leave this page?")}</p><div className="action-row">
      <Button type="button" onClick={() => { setDiscard(undefined); }}>{say("继续编辑", "Keep editing")}</Button>
      <Button type="button" onClick={() => { setDiscard(undefined); discard(); }}>{say("离开", "Leave")}</Button>
    </div></section>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status" aria-live="polite">{notice}</p>}
    {!workspace && busy && <p role="status">{say("正在读取稿件改文和研究依据…", "Loading manuscript revisions and evidence…")}</p>}
    {!workspace && !busy && <Button type="button" onClick={() => { setReload(count => count + 1); }}>{say("重新读取", "Reload")}</Button>}
    {workspace && <>
      {reply && <details open className="manuscript-edit-card"><summary>{say("意见与正式答复", "Opinion and adopted reply")}</summary>
        <h3>{say("本次意见", "This opinion")}{reply.author && ` · ${reply.author}`}</h3><blockquote className="manuscript-edit-text">{reply.question}</blockquote>
        {reply.originalQuestion && reply.originalQuestion !== reply.question && <><h4>{say("原批注意见", "Original comment")}</h4><blockquote className="manuscript-edit-text">{reply.originalQuestion}</blockquote></>}
        {reply.wordSelection && <><h4>{say("Word 原圈选", "Original Word selection")}</h4><blockquote className="manuscript-edit-text">{reply.wordSelection}</blockquote></>}
        <h4>{say("正式答复", "Adopted reply")}</h4><blockquote className="manuscript-edit-text">{reply.sentences.map(value => value.text).join(en ? " " : "")}</blockquote>
        {(reply.dispositionReason || reply.disposition) && <p>{say("此前的作者处置", "Previous author disposition")} · {reply.dispositionReason || reply.disposition}</p>}
        <p>{say("意见关联的稿件", "Manuscript tied to the opinion")} · {manuscriptVersionLabel(reply.version, en)}{workspace.current && <> · {say("当前正式稿件", "Current adopted manuscript")} · {manuscriptVersionLabel(workspace.current, en)}</>}</p>
        <details><summary>{say("确切答复版本及回执", "Exact reply revision and receipt")}</summary><p><code>{reply.replyRevisionId}</code> · <code>{reply.replyReceiptId}</code></p></details>
      </details>}
      {!!pendingRows.length && <section className="manuscript-edit-card" aria-label={say("未完成的稿件审议", "Unfinished manuscript reviews")}>
        <h3>{say("继续稿件审议", "Continue manuscript review")}</h3>
        {pendingRows.map(review => <div className="action-row" key={review.reviewId}><span>{workspace.title}{review.version ? ` · v${review.version}` : ""}</span><Button type="button" variant="quiet" disabled={busy}
          onClick={() => { onReview(workspace.manuscriptId, review.draftId, review.reviewId); }}>{say("重开正式审议", "Reopen formal review")}</Button></div>)}
      </section>}
      {pendingError && <p role="status">{say("部分审议状态未能读取。可以从项目审议列表打开已保存的审议。", "Some review statuses are unavailable. Saved reviews are also available in project reviews.")}</p>}
      <nav className="action-row" aria-label={say("稿件修订工作区", "Manuscript revision workspace")}>
        {([ ["edit", say("修改正文", "Revise text")], ["compare", say("版本比较", "Compare versions")], ["history", say("改文记录", "Revision history")] ] as const).map(([key, label]) =>
          <Button key={key} type="button" variant="quiet" aria-pressed={mode === key} disabled={busy} onClick={() => { setMode(key); }}>{label}</Button>)}
      </nav>
      {mode === "edit" && <>
        {!validCollationBase && <p role="alert">{say("保存合稿选择后稿件已有变化。请回到交付历史重新核对合稿。", "The manuscript changed after the merge selections were saved. Reopen the delivery and check the merge.")}</p>}
        {workspace.retainedDraft && workspace.current && <p role="status">{say(
          `本次从正式稿 v${workspace.current.version} 建立修订。本地未采纳草稿 v${workspace.retainedDraft.version} 单独保留，其改动仍可在版本比较中查看。`,
          `This revision starts from adopted v${workspace.current.version}. Local draft v${workspace.retainedDraft.version} remains available separately in version comparison.`)}</p>}
        {!collation && !selectedBlock && !eligible.length && <p role="status">{say("找不到可确认的正文位置。请从对应稿件重新核对来源。", "No exact editable manuscript location could be identified. Check the linked manuscript and sources.")}</p>}
        {!collation && eligible.length > 1 && <label>{say("选择要修改的正文位置", "Choose the manuscript passage to revise")}<select value={selectedBlock} disabled={busy || Boolean(saved)} onChange={event => { setSelectedBlock(event.currentTarget.value); }}>
          <option value="">{say("请选择确切位置", "Choose an exact passage")}</option>{eligible.map(block => <option key={block.blockId} value={block.blockId}>{block.sectionTitle} · {manuscriptText(block.text, block).slice(0, 80)}</option>)}
        </select></label>}
        {recoveredFrom && <p>{say("已将所选历史文字放入本次候选，需复核其在当前稿件中的依据。", "The historical wording is staged. Review the evidence for its use in the current manuscript.")}</p>}
        {visible.map(block => <ManuscriptTextEditor key={block.blockId} block={block} value={edits.find(item => item.blockId === block.blockId) ??
          { blockId: block.blockId, text: block.text, reason: "", replySentenceIds: [], reviews: [] }} reply={reply} en={en} projectId={projectId}
          preview={preview?.result.edits.find(item => item.blockId === block.blockId)} readOnly={readOnly || busy || Boolean(saved) || !validCollationBase} locked={Boolean(collation)}
          onChange={value => { setEdits(current => [...current.filter(item => item.blockId !== value.blockId), value]); setNotice(""); }} />)}
        {changed.length > 0 && !saved && <div className="action-row">
          <Button type="button" disabled={busy || !picked || hasRemovedReferences} onClick={() => void previewChanges()}>{say("预览正文修订", "Preview manuscript edits")}</Button>
          <Button type="button" variant="primary" disabled={busy || readOnly || !approvedPreview} onClick={() => void save()}>{say("保存稿件修订候选", "Save manuscript revision candidate")}</Button>
        </div>}
        {savedId && !pendingRows.some(item => item.draftId === savedId) && <section className="manuscript-edit-card manuscript-edit-stack"><h3>{say("已保存的改文候选", "Saved manuscript candidate")}</h3>
          <label>{say("送审说明", "Reason for Review")}<textarea value={adoptionReason} rows={2} maxLength={4096} disabled={busy || readOnly} onChange={event => { setAdoptionReason(event.currentTarget.value); }} /></label>
          <div className="action-row"><Button type="button" variant="quiet" disabled={busy} onClick={() => { openDraft(savedId); }}>{say("打开已保存候选全文", "Open the saved candidate manuscript")}</Button>
            <Button type="button" variant="primary" disabled={busy || readOnly || (dirty && !saved)} onClick={() => void submit(savedId)}>{say("准备正式稿件审议", "Prepare formal manuscript review")}</Button></div>
        </section>}
      </>}
      {mode === "compare" && <ManuscriptVersionComparison key={workspace.baseDraftId} workspace={workspace} {...{ projectId, en, readOnly }} onOpenDraft={openDraft} onOpenReply={openReply} onOpenDelivery={openDelivery}
        onRecover={value => { protect(() => { setEdits([{ blockId: value.blockId, text: value.text, reason: "", replySentenceIds: [], reviews: [] }]);
          setSaved(undefined); setSelectedBlock(value.blockId); setRecoveredFrom(value.draftId); setMode("edit"); }); }} />}
      {mode === "history" && <section className="manuscript-edit-stack"><h3>{say("正式稿件中的正文修改", "Adopted manuscript edits")}</h3>
        {historicalVersion && <div className="action-row"><span>{manuscriptVersionLabel(historicalVersion, en)}</span>
          <Button type="button" variant="quiet" onClick={() => { openDraft(historicalVersion.draftId); }}>{say("打开这份稿件的完整正文", "Open the complete manuscript version")}</Button>
        </div>}
        {!recorded.some(item => item.version.revisionId) && <p>{say("这一范围还没有正式采纳的改文。", "No manuscript edits in this scope have been formally adopted.")}</p>}
        {recorded.filter(item => item.version.revisionId).map((item, index) => <ManuscriptRecordedEdit key={`${item.version.draftId}:${index}`} {...{ item, projectId, en, onOpenDelivery: openDelivery, onOpenDraft: openDraft, onOpenReply: openReply }} />)}
        {recorded.some(item => !item.version.revisionId) && <><h3>{say("改文候选历史", "Manuscript candidate history")}</h3>
          {recorded.filter(item => !item.version.revisionId).map((item, index) => <ManuscriptRecordedEdit key={`${item.version.draftId}:${index}`} {...{ item, projectId, en, onOpenDelivery: openDelivery, onOpenDraft: openDraft, onOpenReply: openReply }} />)}</>}
      </section>}
    </>}
  </div>;
}
