import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeManuscriptExportProjection, type ManuscriptExportPreparationDto, type ManuscriptExportProjectionDto } from "../../api/manuscript-export-dto.js";
import { decodeManuscriptHandoffPreview, type ManuscriptHandoffAttachmentDto, type ManuscriptHandoffPreviewDto } from "../../api/manuscript-dto.js";
import { prepareManuscriptExport, releaseManuscriptExport, saveManuscriptExport } from "../../api/manuscript-export-api.js";
import { revisionArchive } from "../../api/revision-archive-api.js";
import type { MultiRevisionDeliverySelectionDto, MultiRevisionWordSelectionDto, RevisionDeliveryEntryPointDto, RevisionDeliveryNavigationDto, RevisionWordThreadSelectionDto } from "../../api/revision-delivery-dto.js";
import { decodeRevisionDeliveryDraft, decodeRevisionDeliveryHistory, decodeRevisionDeliveryWorkspace,
  type RevisionDeliveryDraftDto, type RevisionDeliveryHistoryDto, type RevisionDeliveryWorkspaceDto,
  type RevisionHandoffSelectionDto, type RevisionWorkspaceReplyDto } from "../../api/revision-delivery-workspace-dto.js";
import { manuscriptExportErrorMessage } from "../../api/safe-errors.js";
import { Button } from "../primitives/Button.js";
import { ManuscriptExportContentPreview } from "./ManuscriptExportContentPreview.js";
import { ManuscriptPdfPreview } from "./ManuscriptPdfPreview.js";
import { ManuscriptMarkdownPreview } from "./ManuscriptMarkdownPreview.js";
import { RevisionDeliveryPreview } from "./RevisionDeliveryPreview.js";
import { RevisionDeliveryCompose, type RevisionWordSettings } from "./RevisionDeliveryCompose.js";
import { RevisionDeliveryHistory, revisionDeliveryEntries } from "./RevisionDeliveryHistory.js";
import { ManuscriptCollation } from "./ManuscriptCollation.js";
import type { ManuscriptCollationEdit } from "./ManuscriptRevisionWorkspace.js";
import { WordThreadRelocation } from "./WordThreadRelocation.js";
import { historyHasDiscussion } from "./RevisionDeliveryWordThreads.js";
import { exactRevisionEntry, initialRevisionOpinionList, RevisionDeliveryOpinions, revisionItemKey, type RevisionOpinionListState } from "./RevisionDeliveryOpinions.js";
import "../../styles/revision-delivery.css";

type Say = (zh: string, english: string) => string;
type View = "opinions" | "compose" | "history" | "collation";
interface Draft {
  targetDraftId: string; delivery: Omit<MultiRevisionDeliverySelectionDto, "wordReplies">; word: RevisionWordSettings; attachments: ManuscriptHandoffAttachmentDto[];
  saved?: RevisionDeliveryDraftDto; issues: string[]; dirty: boolean;
}
interface ReturnPoint { view: View; draft: Draft; opinions: RevisionOpinionListState; selectedHistory: string; focusId?: string }
interface ExportLease { projectId: string; sessionGeneration: number; requestId: string; exportId?: string }
let pendingReturn: { key: string; projectId: string; manuscriptId: string; position: ReturnPoint } | undefined;

const noWord: RevisionWordSettings = { mode: "none", author: "", replyRevisionId: "" };

function sentKindsFor(history: RevisionDeliveryHistoryDto) {
  const files = new Set(history.files.map(file => file.path));
  const kinds = [
    ["tracked", ["研究稿件（显示修订）.docx"]], ["ordinary", ["研究稿件.docx"]], ["clean", ["研究稿件（清洁稿）.docx"]],
    ["discussion", ["所选稿件（含原批注）.docx", "带批注答复的研究稿件.docx"]], ["trackedDiscussion", ["研究稿件（显示修订与讨论）.docx"]],
  ] as const;
  return kinds.filter(([, names]) => names.some(name => files.has(name))).map(([kind]) => kind);
}

function emptyDraft(targetDraftId: string, say: Say, title?: string): Draft {
  return { targetDraftId, attachments: [], word: noWord, issues: [], dirty: false,
    delivery: { entries: [], document: { name: title ? say(`${title} · 返修交付`, `${title} · Revision delivery`) : say("返修交付", "Revision delivery"), description: "",
      title: say("逐条回复", "Response to comments"), preface: "", groupBy: "none", includeLocation: true, includeEvidence: true, includeAttachments: true,
      docx: true, pdf: true } } };
}

export function restoreSelection(selection: RevisionHandoffSelectionDto, say: Say): Draft {
  const next = emptyDraft(selection.draftId, say), saved = selection.revisionDelivery;
  const entries = revisionDeliveryEntries(saved);
  const delivery: Draft["delivery"] = { entries, document: "entries" in saved ? saved.document : next.delivery.document,
    ...(saved.figureGroupObservations ? { figureGroupObservations: saved.figureGroupObservations } : {}),
    ...("entries" in saved && saved.baseHistoryId ? { baseHistoryId: saved.baseHistoryId } : {}),
    ...("entries" in saved && saved.tracked ? { tracked: saved.tracked } : {}),
    ...("entries" in saved && saved.correction ? { correction: saved.correction } : {}) };
  let word: RevisionWordSettings = noWord;
  if (saved.wordReplies && "threads" in saved.wordReplies) {
    word = { mode: "combined", author: saved.wordReplies.author, replyRevisionId: "", threads: saved.wordReplies.threads };
  } else if (saved.wordReplies && "mode" in saved.wordReplies && saved.wordReplies.mode === "selected_manuscript" && "indexCandidateId" in saved.wordReplies) {
    const value = saved.wordReplies;
    word = { mode: "selected_manuscript", author: "", replyRevisionId: value.replyRevisionId,
      source: { sourceCandidateId: value.sourceCandidateId, indexCandidateId: value.indexCandidateId, indexDigest: value.indexDigest,
        ...(value.historyId ? { historyId: value.historyId } : {}) }, ...(value.relocations ? { relocations: value.relocations } : {}) };
  } else if (saved.wordReplies && "author" in saved.wordReplies) {
    const value = saved.wordReplies;
    const replyRevisionId = "replyRevisionId" in value ? value.replyRevisionId : entries[0]?.replies.revisionId ?? "";
    word = "mode" in value ? { mode: "append", author: value.author, replyRevisionId,
      source: { sourceCandidateId: value.sourceCandidateId, indexCandidateId: value.indexCandidateId, indexDigest: value.indexDigest,
        ...(value.historyId ? { historyId: value.historyId } : {}) } }
      : { mode: "original", author: value.author, replyRevisionId };
  }
  return { ...next, delivery, word, attachments: selection.attachments };
}

function selectionWord(settings: RevisionWordSettings): MultiRevisionWordSelectionDto | undefined {
  const { mode, source, replyRevisionId, author } = settings;
  if (mode === "none") return undefined;
  if (mode === "combined" && settings.threads?.length) return { mode: "selected_manuscript", author: author.trim(), threads: settings.threads };
  if (mode === "append" && source) return { mode: "append", author: author.trim(), replyRevisionId, ...source };
  if (mode === "selected_manuscript" && source) return { mode, replyRevisionId, ...source,
    ...(settings.relocations?.length ? { relocations: settings.relocations } : {}) };
  if (mode === "original") return { author: author.trim(), replyRevisionId };
  throw Error("word_thread_index_invalid");
}

function errorText(failure: unknown, en: boolean) {
  const code = failure && typeof failure === "object" && "code" in failure ? String(failure.code) : failure instanceof Error ? failure.message : "";
  const errors: Record<string, [string, string]> = {
    invalid_revision_delivery_workspace: ["返修交付数据与所选稿件不一致，请重新读取。", "The delivery data does not match this manuscript. Reload the workspace."],
    desktop_export_unavailable: ["请在桌面 Research Room 中处理本地交付文件。", "Open the desktop Research Room to work with local delivery files."],
    source_changed: ["交付来源已变化，请重新预览。草稿保留了所选正式版本。", "A delivery source changed. Preview again. The draft retains its selected revisions."],
    revision_delivery_draft_conflict: ["此交付草稿已被其他操作更新。请重新读取并打开已保存的版本。", "This delivery draft was updated elsewhere. Reload and open the saved version."],
    stale_revision: ["保存时所选来源发生变化。请重新读取并核对交付草稿。", "A selected source changed during save. Reload and review the delivery draft."],
    revision_delivery_archive_mismatch: ["交付文件与已登记的摘要或清单不一致。", "The archive differs from the recorded digest or manifest."],
    revision_delivery_archive_missing: ["此位置找不到交付文件。可重新定位原包。", "The archive is missing at this location. Locate the original package again."],
    revision_archive_missing: ["此位置找不到交付文件。可重新定位原包。", "The archive is missing at this location. Locate the original package again."],
    revision_archive_changed: ["文件已变化，或摘要不符合已登记记录。", "The file changed or its digest differs from the recorded archive."],
    revision_archive_invalid: ["无法读取所选返修交付 ZIP。请检查文件和索引。", "The selected delivery ZIP could not be read. Check the file and delivery index."],
    revision_index_invalid: ["所选交付包里的返修索引无法核对。", "The revision index inside this delivery archive could not be verified."],
    revision_archive_expired: ["导入预览已失效，请重新选择 ZIP 后确认。", "The import preview expired. Select the ZIP again and confirm."],
    word_thread_index_invalid: ["无法读取对应的 Word 源文件与返修索引。", "Could not read the matching Word file and delivery index."],
    word_reply_delivery_unavailable: ["预览没有可写入 Word 的新答复。请选择可追加的版本，或只交付本次逐条答复。", "The preview has no new reply to write to Word. Choose another revision or deliver the response letter only."],
  };
  return errors[code]?.[en ? 1 : 0] ?? manuscriptExportErrorMessage(failure, en);
}

export function RevisionDeliveryWorkspace({ projectId, entry, manuscriptTitle, en, readOnly, onClose, onNavigate, onReturn, onPrepareCollation, onManuscriptHistory }: {
  projectId: string; entry: RevisionDeliveryEntryPointDto; manuscriptTitle: string; en: boolean; readOnly: boolean;
  onClose: () => void; onNavigate?: (target: RevisionDeliveryNavigationDto, returnEntry: RevisionDeliveryEntryPointDto) => void;
  onReturn?: (returnEntry: RevisionDeliveryEntryPointDto) => void;
  onPrepareCollation?: (value: ManuscriptCollationEdit) => void;
  onManuscriptHistory?: (draftId: string, historyId: string) => void;
}) {
  const say: Say = (zh, english) => en ? english : zh;
  const manuscriptId = entry.manuscriptId;
  const [workspace, setWorkspace] = useState<RevisionDeliveryWorkspaceDto>();
  const [view, setView] = useState<View>(entry.focus ?? "opinions");
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(entry.draftId ?? "", say, manuscriptTitle));
  const [opinions, setOpinions] = useState(initialRevisionOpinionList);
  const [selectedHistory, setSelectedHistory] = useState(entry.historyId ?? "");
  const [collationCandidateId, setCollationCandidateId] = useState(entry.collationCandidateId);
  const [collationDirty, setCollationDirty] = useState(false);
  const [leaveCollation, setLeaveCollation] = useState<() => void>();
  const [pendingImport, setPendingImport] = useState<{ history: RevisionDeliveryHistoryDto; token: string }>();
  const [preview, setPreview] = useState<ManuscriptHandoffPreviewDto>();
  const [choices, setChoices] = useState<ManuscriptHandoffPreviewDto["choices"]>([]);
  const [reports, setReports] = useState(() => new Map<string, NonNullable<ManuscriptHandoffPreviewDto["revisionDelivery"]>["reports"]>());
  const [prepared, setPrepared] = useState<ManuscriptExportPreparationDto>();
  const [manuscriptPreview, setManuscriptPreview] = useState<ManuscriptExportProjectionDto>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef<ExportLease | undefined>(undefined);
  const alive = useRef(true);
  const operating = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const returnedFocus = useRef<string | undefined>(undefined);
  const selectedRevision = workspace?.versions.find(value => value.draftId === draft.targetDraftId);
  const historyForCollation = workspace?.history.find(value => value.historyId === selectedHistory);

  const release = () => {
    const lease = request.current;
    request.current = undefined;
    if (!lease) return;
    const { projectId, sessionGeneration, requestId, exportId } = lease;
    void releaseManuscriptExport({ projectId, sessionGeneration, ...(exportId ? { exportId } : { requestId }) }).catch(() => undefined);
  };
  const clearPreview = () => { release(); setPreview(undefined); setPrepared(undefined); };
  const revise = (transform: (value: Draft) => Draft) => {
    clearPreview(); setNotice(""); setDraft(current => ({ ...transform(current), dirty: true }));
  };
  const readWorkspace = (signal?: AbortSignal) => researchRoomApi.kernel(projectId, "revision_delivery_workspace", { input: { manuscriptId } },
    value => decodeRevisionDeliveryWorkspace(value, manuscriptId), signal);
  const refresh = async () => {
    const value = await readWorkspace();
    if (alive.current) setWorkspace(value);
    return value;
  };
  const perform = async (work: () => Promise<void>) => {
    if (operating.current) return;
    operating.current = true; setBusy(true); setError(""); setNotice("");
    try { await work(); }
    catch (failure) { if (alive.current) setError(errorText(failure, en)); }
    finally { operating.current = false; if (alive.current) setBusy(false); }
  };

  useEffect(() => {
    const controller = new AbortController();
    alive.current = true; heading.current?.focus(); setBusy(true);
    void readWorkspace(controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setWorkspace(value);
      if (entry.workspaceReturnKey && pendingReturn?.key === entry.workspaceReturnKey && pendingReturn.projectId === projectId && pendingReturn.manuscriptId === manuscriptId) {
        const saved = pendingReturn.position;
        pendingReturn = undefined;
        setDraft(saved.draft); setView(saved.view); setOpinions(saved.opinions); setSelectedHistory(saved.selectedHistory);
        returnedFocus.current = saved.focusId;
        return;
      }
      const target = entry.draftId ?? value.versions.find(v => v.active)?.draftId ?? value.versions[0]?.draftId ?? "";
      const next = emptyDraft(target, say, manuscriptTitle || value.versions.find(v => v.draftId === target)?.title);
      const persisted = value.drafts.find(value => value.draftId === entry.deliveryDraftId);
      const item = value.items.find(value => value.itemId === entry.itemId && (!entry.replyRevisionId || value.replies.some(reply => reply.revisionId === entry.replyRevisionId)))
        ?? value.items.find(value => value.itemId === entry.itemId);
      const exact = item?.replies.find(reply => reply.revisionId === entry.replyRevisionId);
      if (persisted) setDraft({ ...restoreSelection(persisted.selection, say), saved: persisted, issues: persisted.issues });
      else {
        if (exact) {
          next.delivery.entries = [exactRevisionEntry(exact)];
          next.word = { ...noWord, replyRevisionId: exact.revisionId };
          next.dirty = true;
        } else if (entry.replyRevisionId) next.issues = [say("此确切正式答复当前无法读取，请核对意见及采纳版本。", "This exact formal reply is unavailable. Check the opinion and its adoption.")];
        setDraft(next);
      }
      if (item) setOpinions({ ...initialRevisionOpinionList, expanded: [revisionItemKey(item)] });
    }).catch((failure: unknown) => { if (!controller.signal.aborted) setError(errorText(failure, en)); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => { controller.abort(); alive.current = false; release(); };
  }, [projectId, manuscriptId]);

  useEffect(() => {
    const focusId = returnedFocus.current;
    if (!focusId || busy) return;
    returnedFocus.current = undefined;
    const element = document.getElementById(focusId);
    let details = element?.closest("details");
    while (details) { details.open = true; details = details.parentElement?.closest("details") ?? null; }
    element?.focus();
  }, [busy]);

  const chooseReply = (reply: RevisionWorkspaceReplyDto, replaceRevisionId?: string) => {
    const exact = exactRevisionEntry(reply);
    revise(current => {
      const entries = current.delivery.entries;
      if (entries.some(value => value.replies.revisionId === reply.revisionId)) return current;
      const word = current.word.mode === "combined" && replaceRevisionId ? {
        ...current.word, threads: current.word.threads?.filter(thread => thread.replyRevisionId !== replaceRevisionId) ?? [],
      } : !current.word.replyRevisionId || current.word.replyRevisionId === replaceRevisionId
        ? { ...current.word, replyRevisionId: reply.revisionId } : current.word;
      return { ...current, delivery: { ...current.delivery, entries: replaceRevisionId
        ? entries.map(value => value.replies.revisionId === replaceRevisionId ? exact : value) : [...entries, exact] },
        word };
    });
    setNotice(say("已选入整份答复及其实际关联的矩阵。", "The full reply and its linked matrix were selected."));
  };
  const guardCollation = (next: () => void) => { if (view === "collation" && collationDirty) setLeaveCollation(() => next); else next(); };
  const changeView = (next: View) => { guardCollation(() => { setView(next); setError(""); }); };
  const signedSelection = (): RevisionHandoffSelectionDto => {
    if (!selectedRevision) throw Error("adopted_manuscript_revision_required");
    const { artifactId, revisionId, draftId } = selectedRevision;
    const wordReplies = selectionWord(draft.word);
    const tracked = draft.delivery.tracked;
    return { manuscriptId, draftId, artifactId, revisionId, attachments: draft.attachments,
      revisionDelivery: { ...draft.delivery, ...(tracked ? { tracked: { ...tracked, author: tracked.author.trim() } } : {}), ...(wordReplies ? { wordReplies } : {}) } };
  };
  const openDraft = (value: RevisionDeliveryDraftDto) => {
    clearPreview(); setChoices([]); setReports(new Map());
    setDraft({ ...restoreSelection(value.selection, say), saved: value, issues: value.issues }); setView("compose");
  };
  const saveDraft = () => perform(async () => {
    const selection = signedSelection();
    const result = await researchRoomApi.kernel(projectId, "revision_delivery_save_draft", { input: { selection,
      ...(draft.saved ? { draftId: draft.saved.draftId, expectedVersion: draft.saved.version } : {}) } }, value => decodeRevisionDeliveryDraft(value, manuscriptId));
    setDraft(current => ({ ...current, saved: result, issues: result.issues, dirty: false }));
    setWorkspace(current => current && { ...current, drafts: [result, ...current.drafts.filter(value => value.draftId !== result.draftId)] });
    setNotice(say("已保存交付草稿。", "Delivery draft saved."));
  });
  const readTargetManuscript = async () => {
    if (!selectedRevision) throw Error("adopted_manuscript_revision_required");
    const { manuscriptId, draftId, artifactId, revisionId } = selectedRevision;
    const projection = await researchRoomApi.kernel(projectId, "manuscript_export_projection", { input: { manuscriptId, draftId, artifactId, revisionId } }, decodeManuscriptExportProjection);
    const identity = projection.identity;
    if (identity.projectId !== projectId || identity.manuscriptId !== manuscriptId || identity.draftId !== draftId || identity.artifactId !== artifactId ||
      identity.revisionId !== revisionId || identity.receiptId !== selectedRevision.receiptId || identity.revisionDigest !== selectedRevision.revisionDigest) throw Error("export_content_changed");
    return projection;
  };
  const previewDelivery = () => perform(async () => {
    clearPreview();
    const selection = signedSelection();
    const result = await researchRoomApi.kernel(projectId, "manuscript_handoff_preview", { input: selection }, decodeManuscriptHandoffPreview);
    const resultEntries = result.revisionDelivery?.entries ?? [];
    if (result.manuscriptId !== manuscriptId || result.draftId !== selection.draftId || result.revisionId !== selection.revisionId ||
      result.artifactId !== selection.artifactId || resultEntries.length !== draft.delivery.entries.length ||
      resultEntries.some((entry, index) => {
        const selected = draft.delivery.entries[index];
        return !selected || JSON.stringify(selected.replies) !== JSON.stringify(entry.replies) || JSON.stringify(selected.matrix) !== JSON.stringify(entry.matrix) ||
          selected.unitsObservations?.bindingId !== entry.unitsObservations?.bindingId || selected.unitsObservations?.responseId !== entry.unitsObservations?.responseId;
      })) throw Error("export_content_changed");
    if (draft.word.mode === "combined" && (result.revisionDelivery?.wordThreadTransfer?.targetRevisionId !== selection.revisionId ||
        draft.word.threads?.length !== result.revisionDelivery.wordThreadTransfer.items.length ||
        draft.word.threads.some(thread => !result.revisionDelivery?.wordThreadTransfer?.items.some(item =>
          item.itemId === thread.itemId && item.replyRevisionId === thread.replyRevisionId)))) throw Error("word_thread_index_invalid");
    setChoices(result.choices); setReports(new Map(resultEntries.map(value => [value.replies.revisionId, value.reports]))); setPreview(result);
    setTimeout(() => reviewHeading.current?.focus(), 0);
  });
  const isExportActive = (requestId: string) => alive.current && request.current?.requestId === requestId;
  const prepare = () => perform(async () => {
    if (!preview || !selectedRevision || !preview.revisionDelivery) throw Error("export_preview_required");
    const selection = signedSelection();
    const delivery = preview.revisionDelivery;
    if ((draft.word.mode === "selected_manuscript" || draft.word.mode === "combined") && (!delivery.wordThreadTransfer?.items.length ||
        delivery.wordThreadTransfer.items.some(item => item.status !== "ready"))) throw Error("word_thread_index_invalid");
    if ((draft.word.mode === "append" || draft.word.mode === "original") && !delivery.wordReplies?.items.some(item => item.status === "ready")) throw Error("word_reply_delivery_unavailable");
    const projection = await readTargetManuscript();
    const session = await researchRoomApi.kernelSession();
    if (!alive.current) return;
    release(); setPrepared(undefined);
    const requestId = crypto.randomUUID(), lease = { projectId, sessionGeneration: session.sessionGeneration, requestId };
    request.current = lease;
    try {
      const prepared = await prepareManuscriptExport({ ...selection, ...lease, projectionHash: projection.projectionHash,
        handoffHash: preview.previewHash, formats: ["docx", "pdf"] });
      if (!isExportActive(requestId)) {
        await releaseManuscriptExport({ projectId, sessionGeneration: session.sessionGeneration, exportId: prepared.exportId });
        return;
      }
      request.current = { ...lease, exportId: prepared.exportId }; setPrepared(prepared);
    } catch (failure) { release(); throw failure; }
  });
  const saveArchive = (format: Parameters<typeof saveManuscriptExport>[0]["format"] = "zip") => perform(async () => {
    const lease = request.current;
    if (!lease?.exportId || !prepared) throw Error("export_preview_expired");
    const result = await saveManuscriptExport({ projectId, sessionGeneration: lease.sessionGeneration, exportId: lease.exportId, previewHash: prepared.previewHash, format });
    if (result.cancelled) { setNotice(say("已取消保存。", "Save cancelled.")); return; }
    if (format !== "zip") { setNotice(`${say("已保存 Word 文件", "Word file saved")} · SHA-256 ${result.digest}`); return; }
    setNotice(`${say("交付包已保存并核对", "Delivery archive saved and verified")} · SHA-256 ${result.digest}`);
    try { const value = await refresh(); setSelectedHistory(value.history.find(item => item.archiveDigest === result.digest)?.historyId ?? selectedHistory); }
    catch { setNotice(`${say("交付包已保存并核对。重新读取可更新交付历史。", "The archive was saved and verified. Reload to refresh delivery history.")} · SHA-256 ${result.digest}`); }
  });
  const handleArchive = (operation: "preview" | "register" | "verify" | "relocate", historyId?: string) => perform(async () => {
    if (operation === "register" && !pendingImport) return;
    const result = await revisionArchive(projectId, { manuscriptId, operation, ...(historyId ? { historyId } : {}),
      ...(operation === "register" && pendingImport ? { token: pendingImport.token } : {}) });
    if (result.cancelled) return;
    const history = result.history === undefined ? undefined : decodeRevisionDeliveryHistory(result.history, manuscriptId);
    if (operation === "preview") {
      if (!history || !result.token) throw Error("revision_delivery_archive_mismatch");
      setPendingImport({ token: result.token, history }); return;
    }
    if (operation === "register") { setPendingImport(undefined); setNotice(say("已加入交付历史。", "Delivery added to history.")); }
    if (operation === "verify") setNotice(result.verified ? say("文件与已登记交付一致。", "The file matches the recorded delivery.") : say("文件未能通过核对。", "The file could not be verified."));
    if (operation === "relocate") setNotice(say("已更新交付文件位置。", "The archive location was updated."));
    if (history) setSelectedHistory(history.historyId);
    if (operation !== "verify") await refresh();
  });
  const restoreHistory = (history: RevisionDeliveryHistoryDto, mode: false | true | "selected_manuscript") => perform(async () => {
    const next = restoreSelection(history.selection, say);
    const baseHistoryId = history.historyId;
    const delivery = next.delivery;
    let draftToOpen: Draft = { ...next, delivery: { ...delivery, baseHistoryId }, issues: history.issues, dirty: true };
    if (mode) {
      const result = await revisionArchive(projectId, { manuscriptId, operation: "word", historyId: baseHistoryId });
      if (result.cancelled) return;
      const { sourceCandidateId, indexCandidateId, indexDigest } = result;
      if (!sourceCandidateId || !indexCandidateId || !indexDigest) throw Error("word_thread_index_invalid");
      const previouslyDelivered = new Set(delivery.entries.map(value => value.replies.revisionId));
      const current = draft.delivery.entries.length ? draft : next;
      const currentSelection = current.delivery;
      const allNew = currentSelection.entries.filter(value => !previouslyDelivered.has(value.replies.revisionId));
      const chosen = currentSelection.entries.find(value => value.replies.revisionId === draft.word.replyRevisionId);
      const historyWord = history.selection.revisionDelivery.wordReplies;
      if (mode === "selected_manuscript" && historyWord && "threads" in historyWord) {
        const missing = delivery.entries.filter(value => !currentSelection.entries.some(entry => entry.replies.revisionId === value.replies.revisionId));
        const source = { sourceCandidateId, indexCandidateId, indexDigest, historyId: baseHistoryId };
        const threads = historyWord.threads.map(({ itemId, replyRevisionId }) => ({ itemId, replyRevisionId, ...source }));
        clearPreview(); setChoices([]); setReports(new Map());
        setDraft({ ...current, targetDraftId: draft.targetDraftId || current.targetDraftId, dirty: true,
          delivery: { ...currentSelection, entries: [...currentSelection.entries, ...missing], baseHistoryId },
          word: { mode: "combined", author: historyWord.author, replyRevisionId: "", threads } });
        setView("compose"); return;
      }
      const sourceReplyRevisionId = historyWord && "replyRevisionId" in historyWord ? historyWord.replyRevisionId : delivery.entries[0]?.replies.revisionId;
      const sourceEntry = delivery.entries.find(value => value.replies.revisionId === sourceReplyRevisionId);
      const transfer = mode === "selected_manuscript";
      const planned = transfer ? sourceEntry ?? chosen : allNew.find(value => value.replies.revisionId === draft.word.replyRevisionId) ?? (allNew.length === 1 ? allNew[0] : undefined);
      const entries = transfer && planned && !currentSelection.entries.some(entry => entry.replies.revisionId === planned.replies.revisionId)
        ? [...currentSelection.entries, planned] : currentSelection.entries;
      draftToOpen = { ...current, targetDraftId: draft.targetDraftId || current.targetDraftId, issues: [...new Set([...history.issues, ...current.issues])], dirty: true,
        delivery: { ...currentSelection, entries, baseHistoryId },
        word: { mode: transfer ? "selected_manuscript" : "append", author: draft.word.author || next.word.author,
          replyRevisionId: planned?.replies.revisionId ?? "", source: { sourceCandidateId, indexCandidateId, indexDigest, historyId: baseHistoryId } } };
    }
    clearPreview(); setChoices([]); setReports(new Map()); setDraft(draftToOpen); setView("compose");
  });
  const loadWordThreadSource = (thread: RevisionWordThreadSelectionDto, historyId: string) => perform(async () => {
    const result = await revisionArchive(projectId, { manuscriptId, operation: "word", historyId });
    if (result.cancelled) return;
    const { sourceCandidateId, indexCandidateId, indexDigest } = result;
    if (!sourceCandidateId || !indexCandidateId || !indexDigest) throw Error("word_thread_index_invalid");
    const updated = { itemId: thread.itemId, replyRevisionId: thread.replyRevisionId, sourceCandidateId, indexCandidateId, indexDigest, historyId };
    revise(current => ({ ...current, word: { ...current.word, threads: (current.word.threads ?? []).map(value => value === thread ? updated : value) } }));
  });
  const returnState = (target?: RevisionDeliveryNavigationDto): RevisionDeliveryEntryPointDto => {
    const key = crypto.randomUUID();
    const focusId = document.activeElement instanceof HTMLElement && document.activeElement.id ? document.activeElement.id : `revision-delivery-view-${view}`;
    pendingReturn = { key, projectId, manuscriptId, position: { view, draft, opinions, selectedHistory, focusId } };
    const itemId = target?.itemId ?? entry.itemId, replyRevisionId = target?.replyRevisionId ?? entry.replyRevisionId;
    return { manuscriptId, ...(draft.targetDraftId ? { draftId: draft.targetDraftId } : {}), ...(itemId ? { itemId } : {}), focus: view, workspaceReturnKey: key,
      ...(replyRevisionId ? { replyRevisionId } : {}), ...(draft.saved ? { deliveryDraftId: draft.saved.draftId } : {}),
      ...(view === "collation" && collationCandidateId ? { collationCandidateId } : {}),
      ...(selectedHistory ? { historyId: selectedHistory } : {}) };
  };
  const navigate = (target: RevisionDeliveryNavigationDto) => onNavigate?.(target, returnState(target));

  const revisions = [...(workspace?.versions ?? [])].sort((a, b) => b.version - a.version);
  const items = workspace?.items ?? [];
  const historicalRevisions = new Set(workspace?.history.flatMap(record => revisionDeliveryEntries(record.selection.revisionDelivery).map(value => value.replies.revisionId)));
  const changedDraft = workspace?.drafts.find(value => value.draftId === draft.saved?.draftId);
  const issues = [...new Set([...draft.issues, ...(changedDraft?.issues ?? []), ...(workspace?.issues ?? [])])];
  const transfer = preview?.revisionDelivery?.wordThreadTransfer;
  const canTransfer = draft.word.mode === "combined" ? Boolean(transfer?.items.length && draft.word.threads?.length === transfer.items.length &&
    draft.word.threads.every(thread => transfer.items.some(item => item.itemId === thread.itemId && item.replyRevisionId === thread.replyRevisionId && item.status === "ready")))
    : draft.word.mode !== "selected_manuscript" || Boolean(transfer?.items.length && transfer.items.every(item => item.status === "ready"));
  const historyContainsWord = Boolean(workspace?.history.some(historyHasDiscussion));
  return <div className="revision-delivery revision-delivery-stack" aria-busy={busy}>
    <header className="task-heading"><div><h1 ref={heading} tabIndex={-1}>{say("返修交付", "Revision delivery")}</h1><p>{manuscriptTitle || selectedRevision?.title}</p></div>
      <div className="action-row">{onReturn && <Button type="button" variant="quiet" disabled={busy} onClick={() => { onReturn(returnState()); }}>{say("返回来源事项", "Back to the source item")}</Button>}
        <Button type="button" variant="quiet" disabled={busy} onClick={() => { guardCollation(onClose); }}>{say("返回稿件", "Back to manuscript")}</Button></div>
    </header>
    {leaveCollation && <section className="revision-delivery-card revision-delivery-card-body" role="alert">
      <p>{say("合稿选择尚未保存。离开当前页面？", "Merge selections are unsaved. Leave this page?")}</p>
      <div className="action-row"><Button type="button" onClick={() => { setLeaveCollation(undefined); }}>{say("继续合稿", "Continue merging")}</Button>
        <Button type="button" onClick={() => { setLeaveCollation(undefined); leaveCollation(); }}>{say("离开", "Leave")}</Button></div>
    </section>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {!workspace && busy && <p role="status">{say("正在读取稿件、意见和交付…", "Loading manuscript revisions, opinions and deliveries…")}</p>}
    {!workspace && !busy && <Button type="button" onClick={() => void perform(async () => { const value = await refresh();
      const target = entry.draftId ?? value.versions.find(v => v.active)?.draftId ?? value.versions[0]?.draftId ?? "";
      setDraft(emptyDraft(target, say, manuscriptTitle)); })}>{say("重新读取", "Reload")}</Button>}
    {workspace && <>
      {view !== "collation" && <section className="revision-delivery-controls revision-delivery-target" aria-label={say("目标稿件", "Target manuscript")}>
        <label>{say("目标正式稿件版", "Target adopted manuscript version")}<select value={draft.targetDraftId} disabled={busy || Boolean(draft.delivery.correction)} onChange={event => {
          const targetDraftId = event.currentTarget.value; setChoices([]); setReports(new Map()); setManuscriptPreview(undefined); revise(current => {
            const word = { ...current.word }; delete word.relocations;
            if (word.threads) word.threads = word.threads.map(thread => { const value = { ...thread }; delete value.relocations; return value; });
            return { ...current, targetDraftId, word };
          });
        }}><option value="">{say("请选择确切稿件版", "Choose an exact manuscript version")}</option>
          {revisions.map(value => <option key={value.draftId} value={value.draftId}>{value.title} · v{value.version} · {value.active ? say("当前正式版", "Current formal version") : say("历史正式版", "Historical formal version")} · {value.revisionId}</option>)}
          {draft.targetDraftId && !selectedRevision && <option value={draft.targetDraftId}>{say("所选稿件版当前不可用", "Selected version unavailable")} · {draft.targetDraftId}</option>}
        </select></label>
        <Button type="button" variant="quiet" disabled={busy} onClick={() => void perform(async () => { await refresh(); setNotice(say("已重新读取来源与交付历史。", "Sources and delivery history reloaded.")); })}>{say("重新读取来源", "Reload sources")}</Button>
        {selectedRevision && <details><summary>{say("检查确切稿件版", "Inspect exact manuscript version")}</summary>
          <p>{say("采纳回执", "Adoption receipt")} <code>{selectedRevision.receiptId}</code> · SHA-256 <code>{selectedRevision.revisionDigest}</code></p>
          {manuscriptPreview?.identity.revisionId === selectedRevision.revisionId ? <ManuscriptExportContentPreview projection={manuscriptPreview} en={en} />
            : <Button type="button" variant="quiet" disabled={busy} onClick={() => void perform(async () => { setManuscriptPreview(await readTargetManuscript()); })}>{say("读取正式正文", "Read adopted manuscript text")}</Button>}
        </details>}
      </section>}
      {issues.length > 0 && view !== "compose" && <details><summary>{say("来源状态", "Source status")} ({issues.length})</summary><ul>{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></details>}
      <nav className="action-row revision-delivery-nav" aria-label={say("返修交付工作区", "Revision delivery workspace")}>
        <Button id="revision-delivery-view-opinions" type="button" disabled={busy} aria-pressed={view === "opinions"} onClick={() => { changeView("opinions"); }}>{say("整稿意见", "Manuscript opinions")}</Button>
        <Button id="revision-delivery-view-compose" type="button" disabled={busy} aria-pressed={view === "compose"} onClick={() => { changeView("compose"); }}>{say(`交付草稿 (${draft.delivery.entries.length})`, `Delivery draft (${draft.delivery.entries.length})`)}</Button>
        <Button id="revision-delivery-view-history" type="button" disabled={busy} aria-pressed={view === "history"} onClick={() => { changeView("history"); }}>{say("交付历史", "Delivery history")}</Button>
      </nav>
      {view === "opinions" && <RevisionDeliveryOpinions items={items} entries={draft.delivery.entries} state={opinions} setState={setOpinions} en={en} busy={busy} readOnly={readOnly}
        {...(entry.replyRevisionId ? { highlightedReplyId: entry.replyRevisionId } : {})} historicalRevisions={historicalRevisions} onPick={chooseReply} {...(onNavigate ? { onNavigate: navigate } : {})} />}
      {view === "compose" && <>
        <RevisionDeliveryCompose selection={{ revision: selectedRevision, delivery: draft.delivery, word: draft.word }} items={items} drafts={workspace.drafts}
          draftId={draft.saved?.draftId ?? ""} {...(draft.saved ? { draftVersion: draft.saved.version } : {})} hasChanges={draft.dirty} status={issues}
          projectId={projectId} reports={reports} choices={choices} attachments={draft.attachments} en={en} busy={busy} readOnly={readOnly} versions={revisions} hasHistoryWord={historyContainsWord}
          history={workspace.history} onWordThreadSource={(thread, historyId) => void loadWordThreadSource(thread, historyId)}
          onSelectHistoryWord={() => { changeView("history"); }}
          onDraft={openDraft} onAdd={() => { changeView("opinions"); }} onNew={() => {
            clearPreview(); setChoices([]); setReports(new Map()); setDraft(emptyDraft(draft.targetDraftId, say, manuscriptTitle));
          }} onDocument={document => { revise(current => ({ ...current, delivery: { ...current.delivery, document } })); }}
          onDelivery={delivery => { revise(current => ({ ...current, delivery })); }} onWord={word => { revise(current => ({ ...current, word })); }}
          onAttachments={attachments => { revise(current => ({ ...current, attachments })); }} onSave={() => void saveDraft()} onPreview={() => void previewDelivery()}
          {...(onNavigate ? { onNavigate: navigate } : {})} />
        {preview?.revisionDelivery && selectedRevision && <section className="revision-delivery-stack" aria-label={say("交付内容预览", "Delivery contents preview")}>
          <h3 tabIndex={-1} ref={reviewHeading}>{say("交付内容预览", "Delivery contents preview")}</h3>
          <RevisionDeliveryPreview delivery={preview.revisionDelivery} manuscript={{ ...selectedRevision }} en={en} />
          {draft.delivery.correction && <section aria-label={say("更正交付文件预览", "Correction delivery file preview")}>
            <h4>{say("更正交付文件", "Correction delivery files")}</h4>
            {preview.files.flatMap(file => file.encoding === "utf8" && (file.name === "更正说明.md" || file.name === "表1与图1对照.md") ? [
              <details key={file.name}><summary>{file.name === "更正说明.md" ? say("阅读更正说明", "Read correction notes") : say("阅读更正前后的统计表与图形文字", "Read original and corrected table and figure text")}</summary>
                <div className="manuscript-export-content-preview"><ManuscriptMarkdownPreview markdown={file.text} en={en} /></div>
              </details>,
            ] : [])}
            <ul>{preview.files.filter(file => file.name === "表图更正前后对照.csv" || file.name.startsWith("更正依据/")).map(file => <li key={file.name}>{file.name} · {file.bytes} B</li>)}</ul>
          </section>}
          {transfer?.items.filter(item => item.relocationPreview).map(item => <WordThreadRelocation key={`${item.itemId}:${item.source?.digest ?? transfer.source?.digest ?? ""}`} {...{ item, en }} disabled={busy || readOnly}
            onConfirm={value => {
              revise(current => ({ ...current, word: current.word.mode === "combined" ? { ...current.word,
                threads: (current.word.threads ?? []).map(thread => thread.itemId === value.itemId ? { ...thread, relocations: [value] } : thread) } :
                { ...current.word, relocations: [...(current.word.relocations ?? []).filter(item => item.itemId !== value.itemId), value] } }));
              setNotice(say("已选定新圈选。重新预览以核对迁移后的讨论。", "New selection recorded. Preview again to check the relocated discussion."));
            }} />)}
          <details><summary>{say("冻结文件清单", "Frozen file manifest")} ({preview.files.length})</summary><ul>{preview.files.map(value => <li key={value.name}>{value.name} · {value.bytes} B · <code>{value.digest}</code></li>)}</ul></details>
          <div className="action-row"><Button type="button" variant="primary" disabled={busy || readOnly || !canTransfer} onClick={() => void prepare()}>{say("确认预览并生成交付包", "Confirm preview and generate archive")}</Button></div>
          {prepared && <section className="revision-delivery-card revision-delivery-card-body" aria-label={say("已生成的交付文件", "Generated delivery files")}>
            <h4>{say("已生成的交付文件", "Generated delivery files")}</h4>
            <ul>{prepared.files.map(value => <li key={value.name}>{value.name} · {value.bytes} B · <code>{value.digest}</code></li>)}</ul>
            {!!prepared.issues.length && <section aria-label={say("生成文件需核对的事项", "Generated file issues to check")}><ul>{prepared.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></section>}
            {prepared.pdf && <details><summary>{say("查看稿件 PDF", "View manuscript PDF")}</summary><ManuscriptPdfPreview en={en} base64={prepared.pdf.base64} digest={prepared.pdf.digest} /></details>}
            <Button type="button" disabled={busy || readOnly} onClick={() => void saveArchive()}>{say("保存返修交付 ZIP", "Save revision delivery ZIP")}</Button>
            {prepared.files.some(value => value.name === "研究稿件（清洁稿）.docx") && <Button type="button" disabled={busy || readOnly} onClick={() => void saveArchive("clean_docx")}>{say("另存 Word 清洁稿", "Save clean Word copy")}</Button>}
            {prepared.files.some(value => value.name === "研究稿件（显示修订）.docx") && <Button type="button" disabled={busy || readOnly} onClick={() => void saveArchive("tracked_docx")}>{say("另存 Word 修订稿", "Save tracked Word copy")}</Button>}
            {prepared.files.some(value => value.name === "研究稿件（显示修订与讨论）.docx") && <Button type="button" disabled={busy || readOnly} onClick={() => void saveArchive("tracked_discussion_docx")}>{say("另存 Word 修订与讨论稿", "Save Word with tracked changes and discussion")}</Button>}
          </section>}
        </section>}
      </>}
      {view === "history" && <RevisionDeliveryHistory history={workspace.history} versions={workspace.versions} items={items} current={selectedHistory} onSelect={setSelectedHistory}
        {...(entry.focus === "history" && entry.itemId ? { initialFollowUpItemId: entry.itemId } : {})}
        {...(pendingImport ? { pending: pendingImport } : {})} onArchive={(operation, historyId) => void handleArchive(operation, historyId)} onClear={() => { setPendingImport(undefined); }}
        onRestore={(value, mode) => void restoreHistory(value, mode)} onCollation={id => { setSelectedHistory(id); setCollationCandidateId(undefined); changeView("collation"); }}
        {...(onManuscriptHistory ? { onManuscriptHistory } : {})} {...(onNavigate ? { onNavigate: navigate } : {})} busy={busy} readOnly={readOnly} en={en} />}
      {view === "collation" && historyForCollation && <ManuscriptCollation key={`${historyForCollation.historyId}:${collationCandidateId ?? "current"}`} {...{ projectId, manuscriptId, en }}
        historyId={historyForCollation.historyId} sentKinds={sentKindsFor(historyForCollation)} candidateId={collationCandidateId} readOnly={readOnly || Boolean(collationCandidateId)} onDirtyChange={setCollationDirty}
        {...(entry.workspaceReturnKey && entry.itemId ? { initialOpinionItemId: entry.itemId } : {})}
        {...(onNavigate ? { onOpinion: (roundCandidateId, itemId) => { navigate({ roundCandidateId, itemId, view: "item", historyId: historyForCollation.historyId }); } } : {})}
        onPrepare={value => { onPrepareCollation?.(value); }} />}
    </>}
  </div>;
}
