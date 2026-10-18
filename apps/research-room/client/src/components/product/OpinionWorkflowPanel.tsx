import { useEffect, useMemo, useRef, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import {
  decodeLocalJson,
  decodeReview,
  requireLocalValue,
  type KernelReviewDto,
} from "../../api/kernel-dto.js";
import {
  decodeMaterialSource,
  type MaterialListDto,
  type MaterialSourceDto,
} from "../../api/material-dto.js";
import {
  buildOpinionRevisionSaveInput,
  buildOpinionTargetReanchorInput,
  decodeOpinionPreview,
  decodeOpinionRevisionPreview,
  decodeOpinionSourceRefreshPreview,
  decodeOpinionWorkspace,
  type OpinionCommentDto,
  type OpinionDispositionDto,
  type OpinionItemDto,
  type OpinionAdoptionDto,
  type OpinionPreviewDto,
  type OpinionResponseDto,
  type OpinionRevisionPreviewDto,
  type OpinionSourceRefreshPreviewDto,
  type OpinionWorkspaceDto,
} from "../../api/opinions-dto.js";
import type { AgentDetailDto, AgentRunDto, AgentScopeDto } from "../../api/agent-dto.js";
import { decodeResultsSources, type ResultsSourceDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import "../../styles/workflows.css";

interface PendingComment { source: { artifactId: string; revisionId: string; fragmentId: string }; start: number; end: number; author?: string; date?: string; text: string }
interface SourceMapping { oldCommentId: string; newCommentId: string; mode: "preserve_exact" | "relate_changed" }
interface OpinionRunInput { workflow: Record<string, unknown>; materials: AgentScopeDto["materials"]; goal?: string }
interface OpinionRoundListRow { candidateId: string; title: string; manuscript: { artifactId: string; revisionId: string }; version: number; draftId: string | null }

const itemId = () => `opn_item_${crypto.randomUUID().replaceAll("-", "")}`;
const sourceKey = (artifactId: string, revisionId: string) => `${artifactId}\u001f${revisionId}`;
const parseSourceKey = (value: string) => {
  const [artifactId, revisionId] = value.split("\u001f");
  return artifactId && revisionId ? { artifactId, revisionId } : undefined;
};
const isPlainRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const defaultItem = (comment: OpinionCommentDto, span: { start: number; end: number; text: string }, id = itemId()): OpinionItemDto => ({
  id,
  commentId: comment.id,
  parentItemId: null,
  sourceSpan: span,
  summary: "",
  category: null,
  target: { status: "needs_confirmation" },
  disposition: { kind: "pending", reason: "" },
  workStatus: "not_started",
  taskLinks: [],
  changes: [],
  evidenceRefs: [],
  resultRefs: [],
});

export function OpinionWorkflowPanel({
  projectId,
  en,
  readOnly,
  materials,
  executionHost,
  managedPi,
  runs,
  activeTask,
  onCreated,
  onReview,
}: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
  materials: MaterialListDto;
  executionHost: string;
  managedPi?: AgentScopeDto["managedPi"];
  runs: AgentRunDto[];
  activeTask?: AgentDetailDto;
  onCreated: (run: AgentRunDto) => void;
  onReview: (review: KernelReviewDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [manuscriptKey, setManuscriptKey] = useState(""),
    [commentKey, setCommentKey] = useState(""),
    [source, setSource] = useState<MaterialSourceDto>(),
    [fragmentId, setFragmentId] = useState(""),
    [selectedRange, setSelectedRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 }),
    [author, setAuthor] = useState(""),
    [date, setDate] = useState(""),
    [pendingComments, setPendingComments] = useState<PendingComment[]>([]),
    [workspace, setWorkspace] = useState<OpinionWorkspaceDto>(),
    [items, setItems] = useState<OpinionItemDto[]>([]),
    [unprocessed, setUnprocessed] = useState<OpinionWorkspaceDto["round"]["unprocessed"]>([]),
    [responses, setResponses] = useState<OpinionResponseDto[]>([]),
    [selectedCommentIds, setSelectedCommentIds] = useState<string[]>([]),
    [resultSources, setResultSources] = useState<ResultsSourceDto[]>([]),
    [rounds, setRounds] = useState<OpinionRoundListRow[]>([]),
    [roundChoice, setRoundChoice] = useState(""),
    [preview, setPreview] = useState<OpinionPreviewDto>(),
    [selectedItems, setSelectedItems] = useState<string[]>([]),
    [matrixChoice, setMatrixChoice] = useState(""),
    [adoptionChoices, setAdoptionChoices] = useState<Record<string, string>>({}),
    [matrixReason, setMatrixReason] = useState(""),
    [replyReason, setReplyReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [targetSource, setTargetSource] = useState<MaterialSourceDto>(),
    [targetFragmentId, setTargetFragmentId] = useState(""),
    [targetSelections, setTargetSelections] = useState<Record<string, { start: number; end: number; quote: string }>>({}),
    [targetReanchorItemId, setTargetReanchorItemId] = useState<string>(),
    [targetReanchorReasons, setTargetReanchorReasons] = useState<Record<string, string>>({}),
    [revisionPreview, setRevisionPreview] = useState<OpinionRevisionPreviewDto>(),
    [revisionText, setRevisionText] = useState<Record<string, string>>({}),
    [revisionReason, setRevisionReason] = useState(""),
    [revisionDirty, setRevisionDirty] = useState(false),
    [splitPoint, setSplitPoint] = useState<Record<string, number>>({}),
    [evidenceKey, setEvidenceKey] = useState(""),
    [evidenceSource, setEvidenceSource] = useState<MaterialSourceDto>(),
    [evidenceTargetItemId, setEvidenceTargetItemId] = useState(""),
    [evidenceFragmentId, setEvidenceFragmentId] = useState(""),
    [taskChoices, setTaskChoices] = useState<Record<string, string>>({}),
    [replyContextConfirmed, setReplyContextConfirmed] = useState(false);
  const [replyExportChoice, setReplyExportChoice] = useState("");
  const [refreshSourceKey, setRefreshSourceKey] = useState("");
  const [refreshSource, setRefreshSource] = useState<MaterialSourceDto>();
  const [refreshFragmentId, setRefreshFragmentId] = useState("");
  const [refreshSelectedRange, setRefreshSelectedRange] = useState({ start: 0, end: 0 });
  const [refreshAuthor, setRefreshAuthor] = useState("");
  const [refreshDate, setRefreshDate] = useState("");
  const [refreshComments, setRefreshComments] = useState<PendingComment[]>([]);
  const [refreshPreview, setRefreshPreview] = useState<OpinionSourceRefreshPreviewDto>();
  const [refreshMappings, setRefreshMappings] = useState<SourceMapping[]>([]);
  const [manualRefreshPairs, setManualRefreshPairs] = useState<Partial<Record<number, { oldCommentId: string; newCommentId: string }>>>({});
  const [refreshUnmappedConfirmed, setRefreshUnmappedConfirmed] = useState(false);
  const queuedRange = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const saveRequest = useRef<{ key: string; id: string } | null>(null);
  const openRequest = useRef<{ key: string; id: string } | null>(null);
  const actionRequests = useRef<Record<string, { key: string; id: string }>>({});
  const taskCreateRequest = useRef<{ key: string; id: string; validUntil: string } | null>(null);
  const busyRef = useRef(false);
  const pendingAssociationItemIds = useRef<string[]>([]);
  const dirty = useRef(false);
  const [editorDirty, setEditorDirty] = useState(false);
  dirty.current = editorDirty || revisionDirty || pendingComments.length > 0 || refreshComments.length > 0 || Boolean(refreshPreview) || Boolean(targetReanchorItemId && (hasSelection(targetSelections[targetReanchorItemId]) || targetReanchorReasons[targetReanchorItemId]?.trim())) || [author, date, matrixReason, replyReason, evidenceKey, manuscriptKey, commentKey, refreshSourceKey].some(Boolean) || evidenceSource !== undefined;
  const choices = useMemo(() => materials.artifacts
    .filter((artifact) => !artifact.tombstone)
    .flatMap((artifact) => artifact.revisions.flatMap((revision) => {
      const material = revision.managedMaterial;
      if (!material) return [];
      return { key: sourceKey(artifact.id, revision.id), artifactId: artifact.id, revisionId: revision.id, title: artifact.title, name: material.name, current: revision.id === artifact.activeRevisionId, format: material.name.split(".").at(-1)?.toLowerCase() ?? "", availability: material.availability };
    })), [materials]);
  const textChoices = choices.filter((choice) => ["txt", "md", "markdown"].includes(choice.format) && choice.availability === "parsed");
  const analysisChoices = choices.filter((choice) => ["json", "csv"].includes(choice.format) && choice.availability === "parsed");
  const adoptedReplyChoices = materials.artifacts.filter((artifact) => !artifact.tombstone).flatMap((artifact) => artifact.revisions.filter((revision) => revision.managedMaterial?.opinions?.kind === "replies").map((revision) => ({ artifactId: artifact.id, revisionId: revision.id, title: artifact.title, current: revision.id === artifact.activeRevisionId })));
  const manuscriptChoices = textChoices;
  const commentsChoices = textChoices;
  const commentFragment = source?.fragments.find((fragment) => fragment.id === fragmentId);
  const commentText = commentFragment && source
    ? source.text.slice(Number(commentFragment.locator.start ?? 0), Number(commentFragment.locator.end ?? source.text.length))
    : "";
  const refreshFragment = refreshSource?.fragments.find((fragment) => fragment.id === refreshFragmentId);
  const refreshText = refreshFragment && refreshSource
    ? refreshSource.text.slice(Number(refreshFragment.locator.start ?? 0), Number(refreshFragment.locator.end ?? refreshSource.text.length))
    : "";
  const targetFragment = targetSource?.fragments.find((fragment) => fragment.id === targetFragmentId);
  const targetText = targetFragment && targetSource
    ? targetSource.text.slice(Number(targetFragment.locator.start ?? 0), Number(targetFragment.locator.end ?? targetSource.text.length))
    : "";
  const activeWorkflowKind = activeTask?.run.scope.workflow?.kind ?? "";
  const opinionTask = ["opinion_decompose", "opinion_reply"].includes(activeWorkflowKind);
  const activeCandidateRecords = (activeTask?.records ?? []).filter((record) => record.kind === "candidate" && record.payload.status === "indexed");
  const activeCandidateIds = activeCandidateRecords.flatMap((record) => typeof record.payload.candidateId === "string" ? [record.payload.candidateId] : [record.id]);
  const matrices = workspace?.availableMatrices ?? [];
  const chosenMatrix = matrices.find((matrix) => `${matrix.artifactId}:${matrix.revisionId}:${matrix.receiptId}` === matrixChoice)
    ?? matrices.find((matrix) => matrix.active);
  const selectedResponseItemIds = responses.filter((response) => response.selected).flatMap((response) => response.itemIds);

  const run = async (work: () => Promise<void> | void) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError("");
    try { await work(); }
    catch (failure) {
      const code = failure && typeof failure === "object" && "code" in failure ? String(failure.code) : failure instanceof Error ? failure.message : "operation_failed";
      setError(`${say("操作未完成，意见原文与当前编辑已保留。", "The operation did not finish. Original opinions and current edits are retained.")} (${code})`);
    } finally { busyRef.current = false; setBusy(false); }
  };
  const clearActionRequest = (key: string) => {
    actionRequests.current = Object.fromEntries(Object.entries(actionRequests.current).filter(([entry]) => entry !== key));
  };
  const loadRounds = async () => {
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_list", {}, decodeLocalJson) as unknown as OpinionRoundListRow[];
    if (!Array.isArray(value) || value.some((row) => !isPlainRecord(row) || typeof row.candidateId !== "string" || typeof row.title !== "string" || !isPlainRecord(row.manuscript) || typeof row.manuscript.artifactId !== "string" || typeof row.manuscript.revisionId !== "string" || !Number.isSafeInteger(row.version))) throw Error("invalid_opinions_projection");
    setRounds(value);
    return value;
  };
  const loadResultsSources = async () => {
    const value = await researchRoomApi.kernel(projectId, "workflow_results_sources", { input: {} }, decodeResultsSources);
    setResultSources(value.sources);
    return value.sources;
  };
  const loadRound = async (candidateId: string) => {
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_read", { input: { candidateId } }, decodeOpinionWorkspace);
    setWorkspace(value); setItems(value.round.items); setUnprocessed(value.round.unprocessed); setResponses(value.round.responses); setSelectedCommentIds(value.round.comments.filter((comment) => comment.sourceStatus === "current").map((comment) => comment.id)); setPreview(undefined); setSelectedItems([]); setRevisionPreview(undefined); setRevisionText({}); setRevisionDirty(false);
    setEditorDirty(false); saveRequest.current = null; openRequest.current = null; setRefreshComments([]); setRefreshPreview(undefined); setRefreshMappings([]); setManualRefreshPairs({}); setRefreshSource(undefined); setRefreshSourceKey(""); setRefreshUnmappedConfirmed(false); setTargetReanchorItemId(undefined); setTargetReanchorReasons({}); setTargetSelections({});
    const [onlyMatrix] = value.availableMatrices;
    if (value.availableMatrices.length === 1 && onlyMatrix) setMatrixChoice(`${onlyMatrix.artifactId}:${onlyMatrix.revisionId}:${onlyMatrix.receiptId}`);
    await loadResultsSources();
    await loadRounds();
  };
  const loadSource = async (key: string, purpose: "comment" | "target" | "evidence", ownerItemId?: string) => {
    const selected = parseSourceKey(key);
    if (!selected) throw Error("source_missing");
    const value = await researchRoomApi.kernel(projectId, "material_source", { input: selected }, decodeMaterialSource);
    if (purpose === "comment") {
      setCommentKey(key); setSource(value); setFragmentId(value.fragments[0]?.id ?? ""); setSelectedRange({ start: 0, end: 0 }); queuedRange.current = { start: 0, end: 0 };
    } else if (purpose === "target") {
      setTargetSource(value); setTargetFragmentId(value.fragments[0]?.id ?? "");
    } else {
      setEvidenceSource(value); setEvidenceFragmentId(value.fragments[0]?.id ?? ""); setEvidenceTargetItemId(ownerItemId ?? "");
    }
  };
  const loadRefreshSource = async (key: string) => {
    const selected = parseSourceKey(key);
    if (!selected) throw Error("source_missing");
    const value = await researchRoomApi.kernel(projectId, "material_source", { input: selected }, decodeMaterialSource);
    setRefreshSourceKey(key); setRefreshSource(value); setRefreshFragmentId(value.fragments[0]?.id ?? ""); setRefreshSelectedRange({ start: 0, end: 0 });
  };
  useEffect(() => {
    void run(async () => { await Promise.all([loadRounds(), loadResultsSources()]); });
    const leave = (event: Event) => {
      if (!dirty.current) return;
      event.preventDefault();
      const detail = (event as CustomEvent<{ discard?: () => void }>).detail;
      detail.discard = () => { dirty.current = false; setEditorDirty(false); setPendingComments([]); setRefreshComments([]); setRefreshPreview(undefined); setRefreshMappings([]); setTargetReanchorItemId(undefined); setTargetReanchorReasons({}); setTargetSelections({}); };
    };
    window.addEventListener("sestina-before-navigate", leave);
    const createdTask = (event: Event) => {
      const run = (event as CustomEvent<AgentRunDto>).detail;
      if (!run.id || !pendingAssociationItemIds.current.length) return;
      const kind = opinionTaskKind(run);
      if (!kind) { pendingAssociationItemIds.current = []; return; }
      const ids = pendingAssociationItemIds.current; pendingAssociationItemIds.current = [];
      setItems((current) => current.map((item) => ids.includes(item.id)
        ? { ...item, workStatus: item.workStatus === "not_started" ? "requested" : item.workStatus,
            taskLinks: [...item.taskLinks.filter((link) => link.runId !== run.id), { kind, runId: run.id, candidateId: null, itemId: item.id }] }
        : item));
      setEditorDirty(true); setPreview(undefined);
    };
    window.addEventListener("sestina-opinion-task-created", createdTask);
    const unload = (event: BeforeUnloadEvent) => { if (dirty.current) event.preventDefault(); };
    window.addEventListener("beforeunload", unload);
    return () => { window.removeEventListener("sestina-before-navigate", leave); window.removeEventListener("sestina-opinion-task-created", createdTask); window.removeEventListener("beforeunload", unload); };
  }, [projectId]);
  const selectedIdsInRange = (start: number, end: number) => ({ start: Math.max(0, Math.min(start, end)), end: Math.min(commentText.length, Math.max(start, end)) });
  const addSelectedComment = () => {
    if (!source || !commentFragment) { setError(say("请先读取意见材料并选择原文片段。", "Read an opinion source and choose its exact fragment first.")); return; }
    const range = queuedRange.current.end > queuedRange.current.start ? selectedIdsInRange(queuedRange.current.start, queuedRange.current.end) : { start: 0, end: commentText.length };
    if (range.end <= range.start) { setError(say("所选原文为空，未加入意见。", "The selected source range is empty; no opinion was added.")); return; }
    setPendingComments((current) => [...current, {
      source: { artifactId: sourceRefIdentity(source, "artifactId", commentKey), revisionId: sourceRefIdentity(source, "revisionId", commentKey), fragmentId },
      start: range.start,
      end: range.end,
      ...(author.trim() ? { author: author.trim() } : {}),
      ...(date.trim() ? { date: date.trim() } : {}),
      text: commentText.slice(range.start, range.end),
    }]);
    queuedRange.current = { start: 0, end: 0 }; setSelectedRange({ start: 0, end: 0 }); setAuthor(""); setDate("");
  };
  const addRefreshComment = () => {
    if (!refreshSource || !refreshFragment) throw Error("opinion_source_required");
    const range = refreshSelectedRange.end > refreshSelectedRange.start
      ? { start: Math.max(0, Math.min(refreshSelectedRange.start, refreshSelectedRange.end)), end: Math.min(refreshText.length, Math.max(refreshSelectedRange.start, refreshSelectedRange.end)) }
      : { start: 0, end: refreshText.length };
    if (range.end <= range.start) throw Error("opinion_source_empty");
    setRefreshComments((current) => [...current, {
      source: { artifactId: sourceRefIdentity(refreshSource, "artifactId", refreshSourceKey), revisionId: sourceRefIdentity(refreshSource, "revisionId", refreshSourceKey), fragmentId: refreshFragmentId },
      start: range.start,
      end: range.end,
      ...(refreshAuthor.trim() ? { author: refreshAuthor.trim() } : {}),
      ...(refreshDate.trim() ? { date: refreshDate.trim() } : {}),
      text: refreshText.slice(range.start, range.end),
    }]);
    setRefreshSelectedRange({ start: 0, end: 0 }); setRefreshAuthor(""); setRefreshDate(""); setRefreshPreview(undefined); setRefreshMappings([]);
  };
  const previewSourceRefresh = async () => {
    if (!workspace?.draftId || editorDirty || targetReanchorItemId) throw Error("save_opinion_draft_before_source_refresh");
    const sourceRef = parseSourceKey(refreshSourceKey);
    if (!sourceRef || !refreshComments.length) throw Error("opinion_source_required");
    const comments = refreshComments.map((comment) => ({ source: comment.source, start: comment.start, end: comment.end, ...(comment.author ? { author: comment.author } : {}), ...(comment.date ? { date: comment.date } : {}) }));
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_source_preview", { input: {
      candidateId: workspace.candidateId, draftId: workspace.draftId, source: sourceRef, comments,
    } }, decodeOpinionSourceRefreshPreview);
    if (value.roundCandidateId !== workspace.roundCandidateId || value.draftId !== workspace.draftId) throw Error("opinion_source_refresh_stale");
    setRefreshPreview(value); setRefreshMappings([]); setManualRefreshPairs({}); setRefreshUnmappedConfirmed(false);
  };
  const confirmSourceRefresh = async () => {
    if (!workspace?.draftId || !refreshPreview || editorDirty || targetReanchorItemId) throw Error("opinion_source_refresh_preview_required");
    const sourceRef = parseSourceKey(refreshSourceKey);
    if (!sourceRef || !refreshComments.length) throw Error("opinion_source_required");
    const comments = refreshComments.map((comment) => ({ source: comment.source, start: comment.start, end: comment.end, ...(comment.author ? { author: comment.author } : {}), ...(comment.date ? { date: comment.date } : {}) }));
    const body = { candidateId: workspace.candidateId, draftId: workspace.draftId, source: sourceRef, comments, previewHash: refreshPreview.previewHash, mappings: refreshMappings };
    const key = JSON.stringify(body);
    if (actionRequests.current.sourceRefresh?.key !== key) actionRequests.current.sourceRefresh = { key, id: crypto.randomUUID() };
    const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_source_refresh", { input: { ...body, requestId: actionRequests.current.sourceRefresh.id } }, decodeOpinionWorkspace);
    clearActionRequest("sourceRefresh");
    setWorkspace(updated); setItems(updated.round.items); setUnprocessed(updated.round.unprocessed); setResponses(updated.round.responses); setSelectedCommentIds(updated.round.comments.filter((comment) => comment.sourceStatus === "current").map((comment) => comment.id));
    setEditorDirty(false); setPreview(undefined); setRefreshComments([]); setRefreshPreview(undefined); setRefreshMappings([]); setManualRefreshPairs({}); setRefreshSource(undefined); setRefreshSourceKey(""); setRefreshFragmentId(""); setRefreshUnmappedConfirmed(false);
  };
  const createRound = async () => {
    const manuscript = parseSourceKey(manuscriptKey);
    if (!manuscript || pendingComments.length === 0) throw Error("opinion_source_required");
    const comments = pendingComments.map((comment) => ({ source: comment.source, start: comment.start, end: comment.end, ...(comment.author ? { author: comment.author } : {}), ...(comment.date ? { date: comment.date } : {}) }));
    const body = { manuscript, comments }, key = JSON.stringify(body);
    if (openRequest.current?.key !== key) openRequest.current = { key, id: crypto.randomUUID() };
    const opened = await researchRoomApi.kernel(projectId, "workflow_opinions_open", {
      input: { ...body, requestId: openRequest.current.id },
    }, decodeOpinionWorkspace);
    openRequest.current = null;
    setPendingComments([]); setManuscriptKey(""); setCommentKey(""); setSource(undefined); setFragmentId("");
    setRoundChoice(opened.candidateId); setWorkspace(opened); setItems(opened.round.items); setUnprocessed(opened.round.unprocessed); setResponses(opened.round.responses); setSelectedCommentIds(opened.round.comments.filter((comment) => comment.sourceStatus === "current").map((comment) => comment.id)); setPreview(undefined); setEditorDirty(false); saveRequest.current = null;
    setTargetReanchorItemId(undefined); setTargetReanchorReasons({}); setTargetSelections({});
    await loadRounds();
  };
  const updateItem = (id: string, patch: Partial<OpinionItemDto>) => {
    setItems((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item)); setEditorDirty(true); setPreview(undefined);
  };
  const updateResponse = (id: string, patch: Partial<OpinionResponseDto>) => {
    setResponses((current) => current.map((response) => response.id === id ? { ...response, ...patch, ...(patch.text !== undefined ? { status: response.status === "verified" ? "needs_calibration" : response.status } : {}) } : response)); setEditorDirty(true); setPreview(undefined);
  };
  const splitItem = (item: OpinionItemDto) => {
    const comment = workspace?.round.comments.find((entry) => entry.id === item.commentId);
    if (!comment) return;
    const point = splitPoint[item.id];
    if (typeof point !== "number" || !Number.isSafeInteger(point) || point <= item.sourceSpan.start || point >= item.sourceSpan.end) {
      setError(say("拆分位置必须在子意见原文中间。", "Choose a split point inside the opinion span.")); return;
    }
    const childId = itemId(), original = item.sourceSpan;
    const left = { ...item, sourceSpan: { start: original.start, end: point, text: comment.text.slice(original.start, point) }, target: { status: "needs_confirmation" as const }, changes: [], workStatus: "not_started" as const };
    const right = { ...item, id: childId, parentItemId: item.id, sourceSpan: { start: point, end: original.end, text: comment.text.slice(point, original.end) }, summary: "", target: { status: "needs_confirmation" as const }, disposition: { kind: "pending" as const, reason: "" }, workStatus: "not_started" as const, taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] };
    setItems((current) => current.flatMap((entry) => entry.id === item.id ? [left, right] : [entry]));
    setResponses((current) => current.map((response) => response.itemIds.includes(item.id) ? { ...response, itemIds: [...new Set([...response.itemIds, childId])] } : response));
    setSelectedItems((current) => current.includes(item.id) ? [...current, childId] : current);
    setEditorDirty(true); setPreview(undefined);
  };
  const mergeSelectedItems = () => {
    if (!workspace || selectedItems.length < 2) return;
    const selected = items.filter((item) => selectedItems.includes(item.id));
    if (selected.length < 2 || selected.some((item) => item.commentId !== selected[0]?.commentId)) { setError(say("只能合并同一条原意见下的子项。", "Only items from the same original comment can be merged.")); return; }
    const comment = workspace.round.comments.find((entry) => entry.id === selected[0]?.commentId);
    if (!comment) return;
    const ordered = [...selected].sort((left, right) => left.sourceSpan.start - right.sourceSpan.start || left.sourceSpan.end - right.sourceSpan.end);
    if (ordered.some((item, index) => { const previous = ordered[index - 1]; return index > 0 && previous !== undefined && item.sourceSpan.start > previous.sourceSpan.end; })) { setError(say("只能合并原文中相邻或重叠的子项，避免吞入未处理文字。", "Merge only adjacent or overlapping source spans so untouched opinion text is not absorbed.")); return; }
    const keep = ordered[0];
    if (!keep) return;
    const removedIds = new Set(ordered.slice(1).map((item) => item.id)), start = Math.min(...ordered.map((item) => item.sourceSpan.start)), end = Math.max(...ordered.map((item) => item.sourceSpan.end));
    const allLinks = selected.flatMap((item) => item.taskLinks), allChanges = selected.flatMap((item) => item.changes), allEvidence = selected.flatMap((item) => item.evidenceRefs), allResults = selected.flatMap((item) => item.resultRefs);
    const merged = { ...keep, parentItemId: null, sourceSpan: { start, end, text: comment.text.slice(start, end) }, summary: selected.map((item) => item.summary).filter(Boolean).join("; "), target: { status: "needs_confirmation" as const }, disposition: selected.every((item) => item.disposition.kind === keep.disposition.kind) ? keep.disposition : { kind: "pending" as const, reason: "" }, workStatus: "not_started" as const, taskLinks: [...new Map(allLinks.map((link) => [link.runId, { ...link, itemId: keep.id }])).values()], changes: [...new Map(allChanges.map((change) => [change.id, { ...change, itemIds: [...new Set(change.itemIds.map((id) => removedIds.has(id) ? keep.id : id))] }])).values()], evidenceRefs: [...new Map(allEvidence.map((ref) => [`${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`, ref])).values()], resultRefs: [...new Map(allResults.map((ref) => [`${ref.runId}:${ref.jobAttemptId}:${ref.output.candidateId}`, ref])).values()] };
    setItems((current) => current.filter((item) => !removedIds.has(item.id)).map((item) => item.id === keep.id ? merged : { ...item, parentItemId: removedIds.has(item.parentItemId ?? "") ? keep.id : item.parentItemId, changes: item.changes.map((change) => ({ ...change, itemIds: [...new Set(change.itemIds.map((id) => removedIds.has(id) ? keep.id : id))] })) }));
    setResponses((current) => current.map((response) => ({ ...response, itemIds: [...new Set(response.itemIds.map((id) => removedIds.has(id) ? keep.id : id))] })));
    setSelectedItems([keep.id]); setEditorDirty(true); setPreview(undefined);
  };
  const addEvidence = (item: OpinionItemDto) => {
    if (evidenceTargetItemId !== item.id) throw Error("evidence_target_item_changed");
    const fragment = evidenceSource?.fragments.find((entry) => entry.id === evidenceFragmentId);
    if (!evidenceSource?.sourceRef || !fragment) throw Error("evidence_source_missing");
    const ref = { ...evidenceSource.sourceRef, fragmentId: evidenceFragmentId, locator: fragment.locator };
    updateItem(item.id, { evidenceRefs: [...item.evidenceRefs.filter((existing) => !(existing.artifactId === ref.artifactId && existing.revisionId === ref.revisionId && existing.fragmentId === ref.fragmentId)), ref] });
    setEvidenceSource(undefined); setEvidenceKey(""); setEvidenceFragmentId(""); setEvidenceTargetItemId("");
  };
  const addResult = (item: OpinionItemDto, sourceId: string) => {
    const selected = resultSources.find((entry) => entry.sourceId === sourceId);
    if (!selected) throw Error("result_source_missing");
    const key = `${selected.ref.runId}:${selected.ref.jobAttemptId}:${selected.ref.output.candidateId}`;
    updateItem(item.id, { resultRefs: [...item.resultRefs.filter((ref) => `${ref.runId}:${ref.jobAttemptId}:${ref.output.candidateId}` !== key), selected.ref] });
  };
  const addManualItem = (comment: OpinionCommentDto) => {
    const item = defaultItem(comment, { start: 0, end: comment.text.length, text: comment.text });
    setItems((current) => [...current, item]);
    setUnprocessed((current) => current.filter((range) => !(range.commentId === comment.id && range.start === 0 && range.end === comment.text.length)));
    setResponses((current) => [...current, { id: `opn_response_${crypto.randomUUID().replaceAll("-", "")}`, itemIds: [item.id], selected: false, text: "", status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }]);
    setSelectedItems((current) => [...new Set([...current, item.id])]); setEditorDirty(true); setPreview(undefined);
  };
  const linkExistingTask = (item: OpinionItemDto) => {
    const runId = taskChoices[item.id], run = runs.find((entry) => entry.id === runId), kind = opinionTaskKind(run);
    if (!run || !kind) throw Error("opinion_task_link_unavailable");
    updateItem(item.id, { workStatus: item.workStatus === "not_started" ? "requested" : item.workStatus, taskLinks: [...item.taskLinks.filter((link) => link.runId !== run.id), { kind, runId: run.id, candidateId: null, itemId: item.id }] });
  };
  const linkAdoptedWork = async (item: OpinionItemDto) => {
    if (!workspace?.draftId || editorDirty) throw Error("save_opinion_draft_before_linking");
    const choice = adoptionChoices[item.id], adoption = workspace.availableAdoptions.find((entry) => adoptionKey(entry) === choice);
    if (!adoption) throw Error("adopted_work_required");
    const body = { candidateId: workspace.candidateId, opinionDraftId: workspace.draftId, itemIds: [item.id], adoption: { artifactId: adoption.artifactId, revisionId: adoption.revisionId, receiptId: adoption.receiptId } };
    const key = JSON.stringify(body), requestKey = `adoption:${item.id}`;
    if (actionRequests.current[requestKey]?.key !== key) actionRequests.current[requestKey] = { key, id: crypto.randomUUID() };
    const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_link_adoption", { input: { ...body, requestId: actionRequests.current[requestKey].id } }, decodeOpinionWorkspace);
    clearActionRequest(requestKey);
    setWorkspace(updated); setItems(updated.round.items); setUnprocessed(updated.round.unprocessed); setResponses(updated.round.responses); setEditorDirty(false); setPreview(undefined);
  };
  const recoverRevisionLink = async (link: OpinionWorkspaceDto["pendingRevisionLinks"][number]) => {
    if (!workspace?.draftId) throw Error("opinion_draft_required");
    const body = { candidateId: workspace.candidateId, opinionDraftId: workspace.draftId, artifactId: link.artifactId, revisionId: link.revisionId, receiptId: link.receiptId };
    const requestKey = `revision-recovery:${link.receiptId}`, key = JSON.stringify(body);
    if (actionRequests.current[requestKey]?.key !== key) actionRequests.current[requestKey] = { key, id: crypto.randomUUID() };
    const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_revision_recover", { input: { ...body, requestId: actionRequests.current[requestKey].id } }, decodeOpinionWorkspace);
    clearActionRequest(requestKey);
    setWorkspace(updated); setItems(updated.round.items); setUnprocessed(updated.round.unprocessed); setResponses(updated.round.responses); setEditorDirty(false); setPreview(undefined);
  };
  const requestPrefill = (item: OpinionItemDto, eventName: string, detail: Record<string, unknown>) => {
    pendingAssociationItemIds.current = [item.id];
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  };
  const prefillClaimCheck = async (item: OpinionItemDto) => {
    if (!workspace) throw Error("opinion_round_missing");
    const manuscript = workspace.round.manuscript;
    const prepared = await researchRoomApi.kernel(projectId, "workflow_literature_claims", { input: { artifactId: manuscript.artifactId, revisionId: manuscript.revisionId } }, decodeLocalJson);
    requestPrefill(item, "sestina-workflow-prefill", prepared as unknown as Record<string, unknown>);
  };
  const prefillAnalysis = (item: OpinionItemDto) => {
    const selected = parseSourceKey(taskChoices[`analysis:${item.id}`] ?? "");
    if (!selected) throw Error("analysis_data_required");
    const choice = analysisChoices.find((entry) => entry.key === taskChoices[`analysis:${item.id}`]);
    if (!choice || !(choice.format === "json" || choice.format === "csv")) throw Error("analysis_data_format_unsupported");
    const comment = workspace?.round.comments.find((entry) => entry.id === item.commentId);
    requestPrefill(item, "sestina-opinion-analysis-prefill", { ...selected, format: choice.format, goal: item.summary.length > 0 ? item.summary : comment?.text ?? "" });
  };
  const prefillResults = (item: OpinionItemDto) => {
    const sourceId = taskChoices[`result:${item.id}`], source = resultSources.find((entry) => entry.sourceId === sourceId);
    if (!source) throw Error("result_source_missing");
    requestPrefill(item, "sestina-results-select", { runId: source.ref.runId, candidateId: source.ref.output.candidateId });
  };
  const saveDraft = async () => {
    if (!workspace) throw Error("opinion_round_missing");
    const body = { candidateId: workspace.candidateId, expectedDraftId: workspace.draftId, items, unprocessed, responses };
    const key = JSON.stringify(body);
    if (saveRequest.current?.key !== key) saveRequest.current = { key, id: crypto.randomUUID() };
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_save", { input: { ...body, requestId: saveRequest.current.id } }, decodeOpinionWorkspace);
    setWorkspace(value); setItems(value.round.items); setUnprocessed(value.round.unprocessed); setResponses(value.round.responses); setEditorDirty(false); setPreview(undefined); saveRequest.current = null;
    return value;
  };
  const loadPreview = async (base: OpinionWorkspaceDto | undefined = workspace) => {
    if (!base?.draftId) throw Error("opinion_draft_required");
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_preview", { input: { candidateId: base.candidateId, draftId: base.draftId } }, decodeOpinionPreview);
    setPreview(value); setWorkspace((old) => old ? { ...old, round: value.round, draftId: value.draftId, previewHash: value.previewHash, availableMatrices: value.availableMatrices, availableAdoptions: value.availableAdoptions, pendingRevisionLinks: value.pendingRevisionLinks, invalidations: value.invalidations } : old);
  };
  const prepareMatrix = async () => {
    if (!workspace?.draftId) throw Error("opinion_draft_required");
    const body = { candidateId: workspace.candidateId, draftId: workspace.draftId, reason: matrixReason }, key = JSON.stringify(body);
    if (actionRequests.current.matrix?.key !== key) actionRequests.current.matrix = { key, id: crypto.randomUUID() };
    const review = await researchRoomApi.kernel(projectId, "workflow_opinions_prepare_matrix", { input: { ...body, requestId: actionRequests.current.matrix.id } }, decodeReview);
    clearActionRequest("matrix");
    onReview(review);
  };
  const prepareReplies = async () => {
    if (!workspace?.draftId || !chosenMatrix) throw Error("opinion_matrix_required");
    const scope = responses.filter((response) => response.selected).flatMap((response) => response.itemIds);
    const body = {
      candidateId: workspace.candidateId,
      draftId: workspace.draftId,
      matrix: { artifactId: chosenMatrix.artifactId, revisionId: chosenMatrix.revisionId, receiptId: chosenMatrix.receiptId },
      scope,
      reason: replyReason,
    }, key = JSON.stringify(body);
    if (actionRequests.current.replies?.key !== key) actionRequests.current.replies = { key, id: crypto.randomUUID() };
    const review = await researchRoomApi.kernel(projectId, "workflow_opinions_prepare_replies", { input: { ...body, requestId: actionRequests.current.replies.id } }, decodeReview);
    clearActionRequest("replies");
    onReview(review);
  };
  const exportText = (filename: string, text: string, mime: string) => {
    const blob = new Blob([text], { type: `${mime};charset=utf-8` }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url; anchor.download = filename; anchor.click(); window.setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
  };
  const exportAdoptedReply = async () => {
    const selected = adoptedReplyChoices.find((reply) => `${reply.artifactId}\u001f${reply.revisionId}` === replyExportChoice);
    if (!selected) throw Error("adopted_reply_required");
    const session = await researchRoomApi.kernelSession();
    const result = await requireLocalValue(desktop()).methods.exportMaterial({ projectId, sessionGeneration: session.sessionGeneration, artifactId: selected.artifactId, revisionId: selected.revisionId, part: "original" });
    if (!result.ok) throw new ResearchRoomApiError(result.error?.code ?? "operation_failed", "", true, result.error?.reasons ?? []);
  };
  const openRevision = async () => {
    if (!workspace) throw Error("opinion_round_missing");
    const itemIds = items.filter((item) => selectedItems.includes(item.id) && item.target.status === "confirmed" && ["adopt", "partial"].includes(item.disposition.kind)).map((item) => item.id);
    if (!itemIds.length) throw Error("confirmed_revision_item_required");
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_revision", { input: { candidateId: workspace.candidateId, opinionDraftId: workspace.draftId, itemIds } }, decodeOpinionRevisionPreview);
    setRevisionPreview(value);
    setRevisionText(Object.fromEntries(value.edits.map((edit) => [edit.id, edit.replacement])));
    setRevisionDirty(false); setRevisionReason("");
  };
  const saveRevision = async () => {
    if (!workspace?.draftId || !revisionPreview) throw Error("revision_preview_missing");
    const body = buildOpinionRevisionSaveInput(workspace.candidateId, workspace.draftId, revisionPreview.draftId, revisionPreview.edits, revisionText), key = JSON.stringify(body);
    if (actionRequests.current.revision?.key !== key) actionRequests.current.revision = { key, id: crypto.randomUUID() };
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_revision_save", { input: { ...body, requestId: actionRequests.current.revision.id } }, decodeOpinionRevisionPreview);
    clearActionRequest("revision");
    setRevisionPreview(value);
    setRevisionText(Object.fromEntries(value.edits.map((edit) => [edit.id, edit.replacement])));
    setRevisionDirty(false);
  };
  const reanchorTarget = async (item: OpinionItemDto) => {
    if (!workspace?.draftId || editorDirty || revisionDirty) throw Error("save_opinion_draft_before_target_review");
    if (item.target.status !== "confirmed" || targetReanchorItemId !== item.id) throw Error("opinion_target_review_not_selected");
    const choice = textChoices.find((entry) => entry.artifactId === item.target.artifactId && entry.current && entry.revisionId !== item.target.revisionId);
    if (!choice) throw Error("current_manuscript_revision_missing");
    const selected = targetSelections[item.id], reason = targetReanchorReasons[item.id]?.trim();
    if (!selected || !reason || !targetFragmentId) throw Error("opinion_target_review_fields_required");
    const read = await researchRoomApi.kernel(projectId, "material_source", { input: { artifactId: choice.artifactId, revisionId: choice.revisionId, fragmentId: targetFragmentId } }, decodeMaterialSource);
    const sourceRef = read.sourceRef;
    if (sourceRef?.artifactId !== choice.artifactId || sourceRef.revisionId !== choice.revisionId || sourceRef.fragmentId !== targetFragmentId || read.text.slice(selected.start, selected.end) !== selected.quote || selected.end > read.text.length) throw Error("opinion_target_review_source_changed");
    const body = buildOpinionTargetReanchorInput(workspace.candidateId, workspace.draftId, item.id, {
      artifactId: sourceRef.artifactId,
      revisionId: sourceRef.revisionId,
      fragmentId: sourceRef.fragmentId,
      start: selected.start,
      end: selected.end,
      quote: selected.quote,
    }, reason), requestKey = `targetReanchor:${item.id}`;
    if (actionRequests.current[requestKey]?.key !== JSON.stringify(body)) actionRequests.current[requestKey] = { key: JSON.stringify(body), id: crypto.randomUUID() };
    const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_target_reanchor", { input: { ...body, requestId: actionRequests.current[requestKey].id } }, decodeOpinionWorkspace);
    clearActionRequest(requestKey);
    setWorkspace(updated); setItems(updated.round.items); setUnprocessed(updated.round.unprocessed); setResponses(updated.round.responses); setEditorDirty(false); setPreview(undefined); saveRequest.current = null;
    setTargetReanchorItemId(undefined); setTargetReanchorReasons((current) => { const next = { ...current }; Reflect.deleteProperty(next, item.id); return next; });
    setTargetSelections((current) => { const next = { ...current }; Reflect.deleteProperty(next, item.id); return next; }); setTargetSource(undefined); setTargetFragmentId("");
  };
  const prepareRevision = async () => {
    const revision = revisionPreview;
    if (!workspace || !revision?.draftId || !revision.previewHash) throw Error("revision_preview_missing");
    const body = {
      candidateId: workspace.candidateId,
      opinionDraftId: workspace.draftId,
      revisionDraftId: revision.draftId,
      itemIds: [...new Set(revision.edits.filter((edit) => edit.selected).flatMap((edit) => edit.itemIds))],
      previewHash: revision.previewHash,
      reason: revisionReason,
    }, key = JSON.stringify(body);
    if (actionRequests.current.revisionPrepare?.key !== key) actionRequests.current.revisionPrepare = { key, id: crypto.randomUUID() };
    const review = await researchRoomApi.kernel(projectId, "workflow_opinions_revision_prepare", { input: { ...body, requestId: actionRequests.current.revisionPrepare.id } }, decodeReview);
    clearActionRequest("revisionPrepare");
    onReview(review);
  };
  const createOpinionTask = async (kind: "opinion_decompose" | "opinion_reply") => {
    if (!workspace || executionHost !== "pi-cli" || !managedPi) throw Error("managed_pi_required");
    const selectedItemIds = kind === "opinion_decompose"
      ? [...new Set(items.filter((item) => selectedCommentIds.includes(item.commentId)).map((item) => item.id))]
      : [...new Set(responses.filter((response) => response.selected).flatMap((response) => response.itemIds))];
    if (kind === "opinion_decompose" ? !selectedCommentIds.length : !selectedItemIds.length) throw Error("opinion_scope_required");
    if (!replyContextConfirmed) throw Error("opinion_context_confirmation_required");
    const inputAction = kind === "opinion_decompose" ? "workflow_opinions_decompose_input" : "workflow_opinions_reply_input";
    const selectedResults = kind === "opinion_reply" ? [...new Map(selectedItemIds.flatMap((id) => items.find((item) => item.id === id)?.resultRefs ?? []).map((ref) => [`${ref.runId}:${ref.jobAttemptId}:${ref.output.candidateId}`, ref])).values()] : [];
    const evidenceRefs = kind === "opinion_reply" ? [...new Map(selectedItemIds.flatMap((id) => items.find((item) => item.id === id)?.evidenceRefs ?? []).map((ref) => [`${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`, ref])).values()] : [];
    const input = kind === "opinion_decompose"
      ? { candidateId: workspace.candidateId, draftId: workspace.draftId, commentIds: selectedCommentIds, outbound: true }
      : { candidateId: workspace.candidateId, draftId: workspace.draftId, matrix: chosenMatrix ? { artifactId: chosenMatrix.artifactId, revisionId: chosenMatrix.revisionId, receiptId: chosenMatrix.receiptId } : undefined, scope: selectedItemIds, evidenceRefs, selectedResults, outbound: true };
    const prepared = await researchRoomApi.kernel(projectId, inputAction, { input }, decodeLocalJson) as unknown as OpinionRunInput;
    if (!isPlainRecord(prepared) || !isPlainRecord(prepared.workflow) || !Array.isArray(prepared.materials) || (prepared.goal !== undefined && typeof prepared.goal !== "string")) throw Error("invalid_opinions_projection");
    const materials = prepared.materials;
    const createBody = {
      goal: prepared.goal ?? (kind === "opinion_decompose" ? "Propose a source-linked breakdown of the selected author opinion comments." : "Draft source-grounded, point-by-point author responses to the selected opinions."),
      hostProduct: "pi-cli",
      managedPi,
      materials: materials.map((material) => ({ ...material, outbound: true })),
      workflow: prepared.workflow,
      budget: { requests: 24, tools: 60, outputTokens: 4096, candidateBytes: 2_097_152, concurrency: 1 },
    };
    const key = JSON.stringify(createBody);
    if (taskCreateRequest.current?.key !== key) taskCreateRequest.current = { key, id: crypto.randomUUID(), validUntil: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() };
    const run = await researchRoomApi.kernel(projectId, "agent_create", { input: {
      ...createBody,
      requestId: taskCreateRequest.current.id,
      validUntil: taskCreateRequest.current.validUntil,
    } }, (value) => value as AgentRunDto);
    taskCreateRequest.current = null;
    onCreated(run);
  };
  const loadCandidate = async (candidateId: string) => {
    if (!activeTask || !workspace) throw Error("opinion_task_missing");
    if (activeWorkflowKind === "opinion_reply") {
      if (!workspace.draftId || editorDirty) throw Error("save_opinion_draft_before_applying_reply");
      const body = { candidateId: workspace.roundCandidateId, draftId: workspace.draftId, runId: activeTask.run.id, agentCandidateId: candidateId };
      const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_apply_reply_candidate", { input: body }, decodeOpinionWorkspace);
      if (updated.roundCandidateId !== workspace.roundCandidateId) throw Error("opinion_reply_round_changed");
      setWorkspace(updated); setItems(updated.round.items); setUnprocessed(updated.round.unprocessed); setResponses(updated.round.responses); setEditorDirty(false); setPreview(undefined); setSelectedItems([]);
      return;
    }
    let offset = 0, text = "";
    for (let page = 0; page < 256; page++) {
      const result = await researchRoomApi.kernel(projectId, "agent_candidate", { input: { runId: activeTask.run.id, candidateId, offset, limit: 6000 } }, decodeLocalJson) as unknown as { text: string; nextOffset: number | null; offset: number; totalCharacters: number };
      if (typeof result.text !== "string" || result.offset !== offset || !Number.isSafeInteger(result.totalCharacters) || result.totalCharacters > 1_048_576) throw Error("opinion_candidate_too_large_or_invalid");
      text += result.text;
      if (result.nextOffset === null) break;
      if (!Number.isSafeInteger(result.nextOffset) || result.nextOffset <= offset || page === 255) throw Error("invalid_opinion_candidate_page");
      offset = result.nextOffset;
    }
    const value: unknown = JSON.parse(text);
    if (!isPlainRecord(value) || value.revision !== 1) throw Error("invalid_opinion_candidate");
    if (activeWorkflowKind === "opinion_decompose") {
      if (!Array.isArray(value.items) || !Array.isArray(value.unprocessed)) throw Error("invalid_opinion_candidate");
      const workflow = activeTask.run.scope.workflow;
      if (workflow?.kind !== "opinion_decompose") throw Error("opinion_breakdown_basis_changed");
      const workflowConfig = workflow.config;
      const configuredCommentIds = workflowConfig.commentIds;
      const configuredRoundCandidateId = workflowConfig.roundCandidateId;
      const configuredDraftCandidateId = workflowConfig.draftCandidateId;
      if (!Array.isArray(configuredCommentIds) || configuredCommentIds.length === 0 || (typeof configuredRoundCandidateId === "string" && workspace.roundCandidateId !== configuredRoundCandidateId) || (typeof configuredDraftCandidateId === "string" && workspace.draftId !== configuredDraftCandidateId)) throw Error("opinion_breakdown_basis_changed");
      const commentIds: string[] = [];
      for (const id of configuredCommentIds) {
        if (typeof id !== "string") throw Error("opinion_breakdown_basis_changed");
        commentIds.push(id);
      }
      const selectedCommentIdSet = new Set(commentIds);
      if ([...selectedCommentIdSet].some((id) => !workspace.round.comments.some((comment) => comment.id === id))) throw Error("opinion_breakdown_scope_changed");
      const comments = new Map(workspace.round.comments.map((comment) => [comment.id, comment]));
      const proposals: OpinionItemDto[] = value.items.map((raw) => {
        if (!isPlainRecord(raw) || typeof raw.commentId !== "string" || !selectedCommentIdSet.has(raw.commentId) || !Number.isSafeInteger(raw.start) || !Number.isSafeInteger(raw.end) || typeof raw.quote !== "string" || typeof raw.summary !== "string" || !["clarification", "evidence", "reanalyze", "method_scope", "format", "unclear"].includes(String(raw.category))) throw Error("invalid_opinion_candidate");
        const comment = comments.get(raw.commentId), start = Number(raw.start), end = Number(raw.end);
        if (!comment || start < 0 || end <= start || end > comment.text.length || comment.text.slice(start, end) !== raw.quote) throw Error("invalid_opinion_candidate");
        const existing = items.find((item) => item.commentId === raw.commentId && start >= item.sourceSpan.start && end <= item.sourceSpan.end);
        return { id: itemId(), commentId: raw.commentId, parentItemId: existing?.id ?? null, sourceSpan: { start, end, text: raw.quote }, summary: raw.summary.slice(0, 4096), category: raw.category as OpinionItemDto["category"], target: { status: "needs_confirmation" }, disposition: { kind: "pending", reason: "" }, workStatus: "not_started", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] };
      });
      const nextUnprocessed = value.unprocessed.map((raw) => {
        if (!isPlainRecord(raw) || typeof raw.commentId !== "string" || !selectedCommentIdSet.has(raw.commentId) || !Number.isSafeInteger(raw.start) || !Number.isSafeInteger(raw.end) || typeof raw.quote !== "string" || typeof raw.reason !== "string") throw Error("invalid_opinion_candidate");
        const comment = comments.get(raw.commentId), start = Number(raw.start), end = Number(raw.end);
        if (!comment || start < 0 || end < start || end > comment.text.length || comment.text.slice(start, end) !== raw.quote) throw Error("invalid_opinion_candidate");
        return { commentId: raw.commentId, start, end, text: raw.quote, reason: raw.reason.slice(0, 2048) };
      });
      for (const commentId of selectedCommentIdSet) {
        const comment = comments.get(commentId);
        if (!comment) continue;
        const spans = [
          ...proposals.filter((item) => item.commentId === commentId).map((item) => item.sourceSpan),
          ...nextUnprocessed.filter((range) => range.commentId === commentId),
        ].filter((span) => span.end > span.start).sort((left, right) => left.start - right.start || left.end - right.end);
        let cursor = 0;
        for (const span of spans) {
          if (span.start > cursor) nextUnprocessed.push({ commentId, start: cursor, end: span.start, text: comment.text.slice(cursor, span.start), reason: "Coverage omitted by breakdown proposal; author review required." });
          cursor = Math.max(cursor, span.end);
        }
        if (cursor < comment.text.length) nextUnprocessed.push({ commentId, start: cursor, end: comment.text.length, text: comment.text.slice(cursor), reason: "Coverage omitted by breakdown proposal; author review required." });
      }
      const commentsWithBreakdown = new Set(proposals.map((item) => item.commentId));
      const removedIds = new Set(items.filter((item) => selectedCommentIdSet.has(item.commentId) && commentsWithBreakdown.has(item.commentId)).map((item) => item.id));
      const nextItems = [...items.filter((item) => !removedIds.has(item.id)), ...proposals];
      const replacements = new Map<string, string[]>(items.filter((item) => removedIds.has(item.id)).map((item) => [item.id, proposals.filter((candidate) => candidate.commentId === item.commentId).map((candidate) => candidate.id)]));
      const nextResponses = responses.map((response) => {
        const mapped = response.itemIds.flatMap((id) => replacements.get(id) ?? [id]);
        return { ...response, itemIds: [...new Set(mapped)], ...(response.itemIds.some((id) => replacements.has(id)) ? { status: "needs_calibration" as const, staleReasons: [...new Set([...response.staleReasons, "opinion breakdown changed"])] } : {}) };
      }).filter((response) => response.itemIds.length > 0);
      for (const proposal of proposals) if (!nextResponses.some((response) => response.itemIds.includes(proposal.id))) nextResponses.push({ id: `opn_response_${crypto.randomUUID().replaceAll("-", "")}`, itemIds: [proposal.id], selected: false, text: "", status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] });
      setItems(nextItems); setResponses(nextResponses); setUnprocessed([...unprocessed.filter((row) => !selectedCommentIdSet.has(row.commentId)), ...nextUnprocessed]); setSelectedItems(proposals.map((item) => item.id)); setEditorDirty(true); setPreview(undefined);
    }
  };
  const renderItem = (item: OpinionItemDto, index: number) => {
    const comment = workspace?.round.comments.find((entry) => entry.id === item.commentId);
    const currentTargetChoice = item.target.status === "confirmed"
      ? textChoices.find((choice) => choice.artifactId === item.target.artifactId && choice.current && choice.revisionId !== item.target.revisionId)
      : undefined;
    const targetHistory = workspace?.round.targetReviews.filter((review) => review.itemId === item.id) ?? [];
    return <article className="opinion-item" key={item.id}>
      <fieldset disabled={busy || readOnly}>
        <legend>
          <label><input type="checkbox" checked={selectedItems.includes(item.id)} onChange={(event) => { setSelectedItems((old) => event.target.checked ? [...old, item.id] : old.filter((id) => id !== item.id)); }} />
            {say("选择此处理项", "Select this issue")} {index + 1} · {item.id}</label>
        </legend>
        {comment && <div className="opinion-original"><strong>{say("原意见（原文保留）", "Original comment (preserved)")}{comment.sourceStatus === "superseded" ? ` · ${say("历史版本", "historical version")}` : ""}</strong><blockquote>{comment.text}</blockquote><p>{say("作者", "Author")}: {comment.author ?? say("未知", "Unknown")} · {say("日期", "Date")}: {comment.date ?? say("未知", "Unknown")}</p><p>{comment.sourceRef.artifactId} / {comment.sourceRef.revisionId} / {comment.sourceRef.fragmentId} · UTF-16 {comment.start}–{comment.end}{comment.supersededBy ? ` · ${say("后继意见", "superseded by")}: ${comment.supersededBy}` : ""}</p></div>}
        <p><strong>{say("原意见子范围", "Original opinion span")}</strong></p><blockquote>{item.sourceSpan.text}</blockquote>
        <label>{say("作者摘要（可编辑）", "Author summary (editable)")}<textarea rows={2} value={item.summary} onChange={(event) => { updateItem(item.id, { summary: event.target.value }); }} /></label>
        <label>{say("意见类型", "Opinion category")}<select value={item.category ?? ""} onChange={(event) => { updateItem(item.id, { category: (event.target.value || null) as OpinionItemDto["category"] }); }}>
          <option value="">{say("待分类", "Not classified")}</option>
          {([["clarification", "表达澄清", "Clarification"], ["evidence", "补充证据", "Additional evidence"], ["reanalyze", "重新分析", "Reanalysis"], ["method_scope", "方法／范围选择", "Method or scope choice"], ["format", "格式", "Formatting"], ["unclear", "待澄清事项", "Needs clarification"]] as const).map(([value, zh, english]) => <option key={value} value={value}>{say(zh, english)}</option>)}
        </select></label>
        <label>{say("稿件定位状态", "Manuscript location status")}<select value={item.target.status} onChange={(event) => { updateItem(item.id, { target: event.target.value === "confirmed" ? item.target : { status: event.target.value as OpinionItemDto["target"]["status"] } }); }}>
          <option value="unlocated">{say("尚未定位", "Unlocated")}</option><option value="needs_confirmation">{say("待作者确认", "Needs author confirmation")}</option><option value="confirmed">{say("已确认", "Confirmed")}</option>
        </select></label>
        {item.target.status === "confirmed" && <p>{item.target.artifactId} / {item.target.revisionId} / {item.target.fragmentId} · UTF-16 {item.target.start}–{item.target.end} · “{item.target.quote}”</p>}
        {targetHistory.length > 0 && <details className="opinion-location-history"><summary>{say("此项稿件定位复核历史", "Targeted manuscript-location review history")} · {targetHistory.length}</summary><ol>{targetHistory.map((review) => { const active = item.target.status === "confirmed" && sameOpinionTarget(item.target, review.newTarget) && choices.some((choice) => choice.artifactId === review.newTarget.artifactId && choice.revisionId === review.newTarget.revisionId && choice.current); return <li key={review.id}><p>{say(active ? "当前定位复核" : "历史定位复核", active ? "Current location review" : "Historical location review")} · {review.previousTarget.artifactId ?? say("未知材料", "Unknown artifact")} / {review.previousTarget.revisionId ?? say("未知版本", "Unknown revision")} → {review.newTarget.artifactId} / {review.newTarget.revisionId} / {review.newTarget.fragmentId} · UTF-16 {review.newTarget.start}–{review.newTarget.end}</p><blockquote>{review.newTarget.quote}</blockquote><p>{say("复核理由", "Review reason")}: {review.reason} · {say("涉及已采纳修订", "Reviewed adopted changes")}: {review.reviewedChangeIds.join(", ") || say("无", "none")}</p></li>; })}</ol></details>}
        {currentTargetChoice && <section className="opinion-location-history" aria-label={say("稿件版本变化后的定向复核", "Targeted review after manuscript version change")}><h5>{say("稿件版本已变化", "The manuscript revision has changed")}</h5><p>{say(`此意见仍定位于旧稿 ${item.target.revisionId}。读取 ${currentTargetChoice.revisionId} 的当前稿件、拖选新位置并说明原因，只会复核此意见及其所选回复。其他意见与历史回执保持不变。`, `This issue still points to ${item.target.revisionId}. Read current revision ${currentTargetChoice.revisionId}, select its new location and explain why; only this issue and its selected response are reviewed. Other issues and historical receipts remain unchanged.`)}</p><Button disabled={busy || readOnly || editorDirty || revisionDirty || !workspace?.draftId} onClick={() => void run(async () => { setTargetReanchorItemId(item.id); setTargetSelections((current) => { const next = { ...current }; Reflect.deleteProperty(next, item.id); return next; }); await loadSource(currentTargetChoice.key, "target"); })}>{say("读取当前稿件以定向复核", "Read current manuscript for targeted review")}</Button></section>}
        <Button disabled={busy || readOnly} onClick={() => void run(async () => {
          const manuscript = workspace?.round.manuscript;
          if (!manuscript) throw Error("opinion_round_missing");
          setTargetReanchorItemId(undefined);
          await loadSource(sourceKey(manuscript.artifactId, manuscript.revisionId), "target");
        })}>{say("读取所选稿件以确认位置", "Read selected manuscript to confirm location")}</Button>
        {targetSource && targetFragmentId && (!targetReanchorItemId || targetReanchorItemId === item.id) && <div className="opinion-location">
          <label>{say(targetReanchorItemId === item.id ? "当前稿件原文片段" : "稿件原文片段", targetReanchorItemId === item.id ? "Current manuscript source fragment" : "Manuscript source fragment")}<select aria-label={say(targetReanchorItemId === item.id ? "选择定向复核稿件片段" : "选择稿件定位片段", targetReanchorItemId === item.id ? "Choose targeted-review manuscript fragment" : "Choose manuscript location fragment")} value={targetFragmentId} onChange={(event) => { setTargetFragmentId(event.target.value); setTargetSelections((current) => { const next = { ...current }; Reflect.deleteProperty(next, item.id); return next; }); }}>{targetSource.fragments.map((fragment) => <option key={fragment.id} value={fragment.id}>{fragment.id} · {fragment.locator.start}–{fragment.locator.end}</option>)}</select></label>
          <textarea rows={5} aria-label={say(targetReanchorItemId === item.id ? "当前稿件原文（拖选新定位）" : "稿件原文（拖选准确定位）", targetReanchorItemId === item.id ? "Current manuscript text (select a new location)" : "Manuscript text (select the exact location)")} value={targetText} readOnly onSelect={(event) => { const start = event.currentTarget.selectionStart, end = event.currentTarget.selectionEnd; if (end > start) setTargetSelections((old) => ({ ...old, [item.id]: { start, end, quote: targetText.slice(start, end) } })); }} />
          {targetReanchorItemId === item.id ? <>
            <p>{say("所选位置按当前受管稿件片段校验；此操作记录作者复核，不替审稿人确认，也不清除其他回复的待复核状态。", "The selected location is checked against the current managed manuscript fragment. This records the author's review; it does not represent reviewer approval or clear other stale replies.")}</p>
            <label>{say("重新定位理由（必填）", "Reason for re-anchoring (required)")}<textarea rows={2} value={targetReanchorReasons[item.id] ?? ""} onChange={(event) => { setTargetReanchorReasons((current) => ({ ...current, [item.id]: event.target.value })); }} /></label>
            <Button disabled={busy || readOnly || editorDirty || revisionDirty || !workspace?.draftId || !hasSelection(targetSelections[item.id]) || !targetReanchorReasons[item.id]?.trim()} onClick={() => void run(() => reanchorTarget(item))}>{say("确认新稿位置并仅复核此项", "Confirm new location and review this item only")}</Button>
          </> : <Button disabled={busy || readOnly || !hasSelection(targetSelections[item.id])} onClick={() => {
             const selected = targetSelections[item.id]; if (!selected) return;
             updateItem(item.id, { target: { status: "confirmed", artifactId: targetSource.sourceRef?.artifactId ?? workspace?.round.manuscript.artifactId ?? "", revisionId: targetSource.sourceRef?.revisionId ?? workspace?.round.manuscript.revisionId ?? "", fragmentId: targetFragmentId, start: selected.start, end: selected.end, quote: selected.quote } });
          }}>{say("确认这段稿件位置", "Confirm this manuscript location")}</Button>}
        </div>}
        <label>{say("作者处置", "Author disposition")}<select value={item.disposition.kind} onChange={(event) => { updateItem(item.id, { disposition: { ...item.disposition, kind: event.target.value as OpinionDispositionDto } }); }}>
          {([["pending", "待决定", "Pending"], ["adopt", "采纳", "Adopt"], ["partial", "部分采纳", "Partially adopt"], ["explain", "解释而不修改", "Explain without changing text"], ["disagree", "不同意／不适用", "Disagree / not applicable"], ["defer", "暂缓", "Defer"], ["clarify", "待澄清", "Needs clarification"]] as const).map(([value, zh, english]) => <option key={value} value={value}>{say(zh, english)}</option>)}
        </select></label>
        <label>{say("必要理由", "Reason, when needed")}<textarea rows={2} value={item.disposition.reason} onChange={(event) => { updateItem(item.id, { disposition: { ...item.disposition, reason: event.target.value } }); }} /></label>
        <p role="status">{say("实际工作状态", "Actual work status")}: {item.workStatus} · {say("处置本身不会把候选或任务标成已完成。", "A disposition alone does not mark a candidate or task as complete.")}</p>
        {item.changes.map((change) => <div key={change.id}><p>{say("修订关系", "Revision link")}: {change.artifactId} · {change.baseRevisionId} → {change.newRevisionId ?? say("尚无正式修订", "No adopted revision")} · {change.receiptId ?? say("无提交回执", "No commit receipt")}</p>{change.afterRefs?.length ? <details><summary>{say("采纳后稿件位置", "Post-adoption manuscript locations")}</summary><ul>{change.afterRefs.map((ref) => <li key={`${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`}>{ref.artifactId} / {ref.revisionId} / {ref.fragmentId} · {ref.locator.start}–{ref.locator.end}</li>)}</ul></details> : null}</div>)}
        {item.evidenceRefs.length > 0 && <details><summary>{say("关联的原始证据", "Linked source evidence")}</summary><ul>{item.evidenceRefs.map((ref) => <li key={`${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`}>{ref.artifactId} / {ref.revisionId} / {ref.fragmentId}</li>)}</ul></details>}
        {item.resultRefs.length > 0 && <details><summary>{say("关联的实际分析结果", "Linked analysis results")}</summary><ul>{item.resultRefs.map((ref, i) => <li key={`${ref.runId}:${ref.jobAttemptId}:${i}`}>{ref.sourceKind} · {ref.runId} · {ref.jobAttemptId} · {ref.output.name} · {ref.output.digest}</li>)}</ul></details>}
        <details className="opinion-links"><summary>{say("关联真实证据、分析与研究任务", "Link actual evidence, analyses and research tasks")}</summary>
          <label>{say("选择已保存证据材料版本", "Choose a saved evidence material revision")}<select aria-label={say("选择证据材料版本", "Choose evidence material revision")} value={evidenceKey} onChange={(event) => { setEvidenceKey(event.target.value); setEvidenceSource(undefined); setEvidenceTargetItemId(item.id); }}><option value="">{say("选择材料版本", "Choose material revision")}</option>{choices.filter((choice) => choice.availability === "parsed").map((choice) => <option key={choice.key} value={choice.key}>{choice.title} · {choice.revisionId}</option>)}</select></label>
          {evidenceKey && <Button disabled={busy} onClick={() => void run(() => loadSource(evidenceKey, "evidence", item.id))}>{say("读取所选证据材料", "Read selected evidence material")}</Button>}
          {evidenceSource && <><label>{say("选择准确证据片段", "Choose exact evidence fragment")}<select value={evidenceFragmentId} onChange={(event) => { setEvidenceFragmentId(event.target.value); }}>{evidenceSource.fragments.map((fragment) => <option key={fragment.id} value={fragment.id}>{fragment.id} · {fragment.locator.start}–{fragment.locator.end}</option>)}</select></label><Button disabled={!evidenceFragmentId || evidenceTargetItemId !== item.id} onClick={() => void run(() => { addEvidence(item); })}>{say(`关联此原始证据到 ${item.id}`, `Link this source evidence to ${item.id}`)}</Button></>}
          <label>{say("选择已完成分析结果", "Choose an actual analysis result")}<select aria-label={say("选择实际分析结果", "Choose actual analysis result")} value={taskChoices[`result:${item.id}`] ?? ""} onChange={(event) => { setTaskChoices((old) => ({ ...old, [`result:${item.id}`]: event.target.value })); }}><option value="">{say("选择结果来源", "Choose result source")}</option>{resultSources.map((result) => <option key={result.sourceId} value={result.sourceId}>{result.ref.sourceKind} · {result.ref.runId} · {result.ref.output.name} · {result.status === "completed" ? say("已完成", "completed") : say("部分", "partial")}</option>)}</select></label><Button disabled={!taskChoices[`result:${item.id}`]} onClick={() => void run(() => { const sourceId = taskChoices[`result:${item.id}`]; if (sourceId) addResult(item, sourceId); })}>{say("关联此实际结果", "Link this actual result")}</Button>
          <label>{say("关联已正式采纳的 Results／文献产物", "Link a formally adopted Results / literature artifact")}<select aria-label={say("关联已正式采纳的 Results／文献产物", "Choose formally adopted Results / literature artifact")} value={adoptionChoices[item.id] ?? ""} onChange={(event) => { setAdoptionChoices((old) => ({ ...old, [item.id]: event.target.value })); }}><option value="">{say("选择服务端验证过 receipt 的产物", "Choose an artifact with a server-verified receipt")}</option>{workspace?.availableAdoptions.map((adoption) => <option key={adoptionKey(adoption)} value={adoptionKey(adoption)}>{adoption.kind} · {adoption.artifactTitle ?? choices.find((choice) => choice.artifactId === adoption.artifactId)?.title ?? adoption.artifactId} · {adoption.revisionId} · {adoption.receiptId}{adoption.active ? ` · ${say("当前", "active")}` : ` · ${say("历史", "historical")}`}</option>)}</select></label><Button disabled={busy || readOnly || editorDirty || !workspace?.draftId || !adoptionChoices[item.id]} onClick={() => { void run(() => linkAdoptedWork(item)); }}>{say("保存已采纳产物关联", "Save adopted artifact link")}</Button>
          <label>{say("关联已有研究任务", "Link an existing research task")}<select aria-label={say("关联已有研究任务", "Link existing research task")} value={taskChoices[item.id] ?? ""} onChange={(event) => { setTaskChoices((old) => ({ ...old, [item.id]: event.target.value })); }}><option value="">{say("选择已有文献、核查、分析或 Results 任务", "Choose an existing literature, checking, analysis or Results task")}</option>{runs.filter((task) => opinionTaskKind(task)).map((task) => <option key={task.id} value={task.id}>{opinionTaskKind(task)} · {task.id} · {task.status}</option>)}</select></label><Button disabled={!taskChoices[item.id]} onClick={() => { void run(() => { linkExistingTask(item); }); }}>{say("保存任务关联", "Save task link")}</Button>
          {(item.disposition.kind === "adopt" || item.disposition.kind === "partial") && <div className="opinion-prefill-actions"><strong>{say("准备已确认的研究工作（不会自动启动）", "Prepare confirmed research work (does not start automatically)")}</strong>
            {item.category === "evidence" && <Button onClick={() => { pendingAssociationItemIds.current = [item.id]; window.dispatchEvent(new CustomEvent("sestina-opinion-literature-prefill", { detail: { itemId: item.id, question: item.summary.length > 0 ? item.summary : comment?.text ?? "", evidence: item.evidenceRefs.map((ref) => ({ artifactId: ref.artifactId, revisionId: ref.revisionId })) } })); }}>{say("预填文献证据矩阵入口", "Prefill literature evidence matrix")}</Button>}
            <Button onClick={() => void run(() => prefillClaimCheck(item))}>{say("预填论断核查入口", "Prefill claim checking")}</Button>
            {item.category === "reanalyze" && <><label>{say("选择现有分析数据版本", "Choose an existing analysis data revision")}<select aria-label={say("选择再分析数据版本", "Choose reanalysis data revision")} value={taskChoices[`analysis:${item.id}`] ?? ""} onChange={(event) => { setTaskChoices((old) => ({ ...old, [`analysis:${item.id}`]: event.target.value })); }}><option value="">{say("选择受管 JSON／CSV 材料", "Choose managed JSON / CSV material")}</option>{analysisChoices.map((choice) => <option key={choice.key} value={choice.key}>{choice.title} · {choice.revisionId}</option>)}</select></label><Button disabled={!taskChoices[`analysis:${item.id}`]} onClick={() => { prefillAnalysis(item); }}>{say("预填分析计划入口", "Prefill analysis plan")}</Button></>}
            {(item.category === "reanalyze" || item.category === "evidence") && item.resultRefs.length > 0 && <Button onClick={() => { prefillResults(item); }}>{say("用所选真实结果预填 Results 入口", "Prefill Results from selected actual result")}</Button>}
          </div>}
        </details>
        <div className="opinion-split-controls"><label>{say("拆分位置（子项内 UTF-16 偏移）", "Split point (UTF-16 offset within this item)")}<input type="number" min={item.sourceSpan.start + 1} max={item.sourceSpan.end - 1} value={splitPoint[item.id] ?? Math.floor((item.sourceSpan.start + item.sourceSpan.end) / 2)} onChange={(event) => { setSplitPoint((old) => ({ ...old, [item.id]: Number(event.target.value) })); }} /></label><Button disabled={item.sourceSpan.end - item.sourceSpan.start < 2} onClick={() => { splitItem(item); }}>{say("拆分此处理项", "Split this issue")}</Button></div>
      </fieldset>
    </article>;
  };
  const toggleExactSourceMapping = (oldCommentId: string, newCommentId: string, checked: boolean) => {
    setRefreshMappings((current) => checked
      ? [...current.filter((mapping) => mapping.oldCommentId !== oldCommentId && mapping.newCommentId !== newCommentId), { oldCommentId, newCommentId, mode: "preserve_exact" }]
      : current.filter((mapping) => mapping.oldCommentId !== oldCommentId || mapping.newCommentId !== newCommentId));
    setRefreshUnmappedConfirmed(false);
  };
  const addChangedSourceMapping = (groupIndex: number) => {
    const pair = manualRefreshPairs[groupIndex];
    if (!pair?.oldCommentId || !pair.newCommentId || refreshMappings.some((mapping) => mapping.oldCommentId === pair.oldCommentId || mapping.newCommentId === pair.newCommentId)) return;
    setRefreshMappings((current) => [...current, { ...pair, mode: "relate_changed" }]);
    setManualRefreshPairs((current) => ({ ...current, [groupIndex]: { oldCommentId: "", newCommentId: "" } }));
    setRefreshUnmappedConfirmed(false);
  };
  const manualPairAt = (groupIndex: number) => manualRefreshPairs[groupIndex] ?? { oldCommentId: "", newCommentId: "" };
  const renderSourceRefresh = workspace && <section className="opinion-source-refresh" aria-label={say("导入新意见版本", "Import a new opinion version")}>
    <h4>{say("导入新意见版本并核对对应关系", "Import a new opinion version and review correspondence")}</h4>
    <p>{say("从已保存的 TXT／Markdown 新版本中逐条选取意见。系统只提出唯一且逐字相同的候选关系；未确认的新增、改写、删除或歧义意见会保留为待处理历史。", "Select each opinion from a saved TXT / Markdown version. Only unique exact-text matches are proposed. Unconfirmed additions, rewrites, deletions and ambiguous comments remain pending in history.")}</p>
    <label>{say("选择新意见材料版本", "Select new opinion material revision")}<select aria-label={say("选择新意见材料版本", "Select new opinion material revision")} value={refreshSourceKey} onChange={(event) => { setRefreshSourceKey(event.target.value); setRefreshSource(undefined); setRefreshComments([]); setRefreshPreview(undefined); setRefreshMappings([]); }}><option value="">{say("选择新版本", "Choose a new version")}</option>{commentsChoices.map((choice) => <option key={choice.key} value={choice.key}>{choice.title} · {choice.revisionId} · {choice.current ? say("当前", "current") : say("历史", "historical")}</option>)}</select></label>
    <Button disabled={busy || readOnly || !refreshSourceKey || editorDirty} onClick={() => void run(() => loadRefreshSource(refreshSourceKey))}>{say("读取新意见版本", "Read new opinion version")}</Button>
    {refreshSource && <>
      <label>{say("选择新意见原文片段", "Choose new opinion source fragment")}<select aria-label={say("选择新意见原文片段", "Choose new opinion source fragment")} value={refreshFragmentId} onChange={(event) => { setRefreshFragmentId(event.target.value); setRefreshSelectedRange({ start: 0, end: 0 }); }}>{refreshSource.fragments.map((fragment) => <option key={fragment.id} value={fragment.id}>{fragment.id} · {fragment.locator.start}–{fragment.locator.end}</option>)}</select></label>
      <label>{say("新意见材料原文（按住拖选一条意见）", "New opinion source text (select one exact comment)")}<textarea rows={7} aria-label={say("新意见材料原文（按住拖选一条意见）", "New opinion source text (select one exact comment)")} value={refreshText} readOnly onSelect={(event) => { setRefreshSelectedRange({ start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd }); }} /></label>
      <p>{say("所选区间按此新版本保存，作者和日期可留空。", "The selection is stored against this exact new version. Author and date may remain unknown.")}</p>
      <p>{say("当前选择", "Current selection")}: {refreshSelectedRange.start}–{refreshSelectedRange.end}{refreshSelectedRange.end > refreshSelectedRange.start ? ` · ${refreshText.slice(refreshSelectedRange.start, refreshSelectedRange.end)}` : say("（未选择时使用整段）", " (the full fragment is used when no text is selected)")}</p>
      <div className="opinion-meta-grid"><label>{say("新意见提出者（可留空）", "New opinion author (optional)")}<input value={refreshAuthor} onChange={(event) => { setRefreshAuthor(event.target.value); }} /></label><label>{say("新意见日期（可留空）", "New opinion date (optional)")}<input value={refreshDate} onChange={(event) => { setRefreshDate(event.target.value); }} placeholder={say("原文未提供则留空", "Leave blank if not supplied")} /></label></div>
      <Button disabled={!refreshFragmentId || !refreshText.length} onClick={addRefreshComment}>{say("添加所选新版本意见", "Add selected opinion from new version")}</Button>
    </>}
    {refreshComments.length > 0 && <section aria-label={say("新版本待核对意见", "Opinions queued from new version")}><h5>{say("新版本待核对意见", "Opinions queued from new version")} · {refreshComments.length}</h5><ol>{refreshComments.map((comment, index) => <li key={`${comment.source.artifactId}:${comment.source.revisionId}:${comment.source.fragmentId}:${comment.start}:${comment.end}`}><blockquote>{comment.text}</blockquote><p>{comment.source.revisionId} · {comment.source.fragmentId} · {comment.start}–{comment.end} · {comment.author ?? say("作者未知", "Author unknown")} · {comment.date ?? say("日期未知", "Date unknown")}</p><Button variant="quiet" onClick={() => { setRefreshComments((old) => old.filter((_, current) => current !== index)); setRefreshPreview(undefined); setRefreshMappings([]); }}>{say("移除此条", "Remove this opinion")}</Button></li>)}</ol></section>}
    <Button disabled={busy || readOnly || editorDirty || Boolean(targetReanchorItemId) || !workspace.draftId || !refreshSourceKey || !refreshComments.length} onClick={() => void run(previewSourceRefresh)}>{say("预览新意见版本对应关系", "Preview new opinion version correspondence")}</Button>
    {refreshPreview && <section aria-label={say("新旧意见版本对照", "Compare old and new opinion versions")}>
      <h5>{say("新旧意见版本对照", "Old and new opinion comparison")}</h5>
      <p>{say("只勾选确实不变的唯一逐字匹配，才会保留原处置。改写关系只记录历史关联，不继承原处置。", "Only explicitly selected unique exact-text matches retain the old disposition. A rewrite relation records history without inheriting the old decision.")}</p>
      <ol>{refreshPreview.groups.map((group, groupIndex) => <li key={`${group.status}:${group.oldCommentIds.join(",")}:${group.newCommentIds.join(",")}`}>
        <strong>{say(group.status === "exact_unique" ? "唯一逐字匹配候选" : group.status === "ambiguous" ? "改写或对应不明" : group.status === "added" ? "新增意见" : "删除意见", group.status === "exact_unique" ? "Unique exact-text match candidate" : group.status === "ambiguous" ? "Rewritten or correspondence unclear" : group.status === "added" ? "Added opinion" : "Removed opinion")}</strong>
        <div className="opinion-diff-panes"><section><h6>{say("旧版本", "Old version")}</h6>{group.oldComments.length ? group.oldComments.map((comment) => <article key={comment.id}><p>{comment.id} · {comment.author ?? say("作者未知", "Author unknown")} · {comment.date ?? say("日期未知", "Date unknown")}</p><blockquote>{comment.text}</blockquote></article>) : <p>{say("无旧意见", "No old opinion")}</p>}</section><section><h6>{say("新版本", "New version")}</h6>{group.newComments.length ? group.newComments.map((comment) => <article key={comment.id}><p>{comment.id} · {comment.author ?? say("作者未知", "Author unknown")} · {comment.date ?? say("日期未知", "Date unknown")}</p><blockquote>{comment.text}</blockquote></article>) : <p>{say("无新意见", "No new opinion")}</p>}</section></div>
        {group.status === "exact_unique" && group.oldComments[0] && group.newComments[0] && <label><input type="checkbox" checked={refreshMappings.some((mapping) => mapping.oldCommentId === group.oldCommentIds[0] && mapping.newCommentId === group.newCommentIds[0] && mapping.mode === "preserve_exact")} onChange={(event) => { const oldCommentId = group.oldCommentIds[0]; const newCommentId = group.newCommentIds[0]; if (oldCommentId && newCommentId) toggleExactSourceMapping(oldCommentId, newCommentId, event.target.checked); }} />{say("我确认此项原文完全相同，保留原作者处置", "I confirm this text is unchanged and retain its author disposition")}</label>}
        {group.status === "ambiguous" && group.oldCommentIds.length > 0 && group.newCommentIds.length > 0 && <div><label>{say("选择旧意见", "Choose old opinion")}<select aria-label={`${say("选择旧意见", "Choose old opinion")} ${groupIndex}`} value={manualPairAt(groupIndex).oldCommentId} onChange={(event) => { setManualRefreshPairs((current) => ({ ...current, [groupIndex]: { oldCommentId: event.target.value, newCommentId: current[groupIndex]?.newCommentId ?? "" } })); }}><option value="">{say("选择旧意见", "Choose old opinion")}</option>{group.oldComments.map((comment) => <option key={comment.id} value={comment.id}>{comment.id} · {comment.text.slice(0, 80)}</option>)}</select></label><label>{say("选择新意见", "Choose new opinion")}<select aria-label={`${say("选择新意见", "Choose new opinion")} ${groupIndex}`} value={manualPairAt(groupIndex).newCommentId} onChange={(event) => { setManualRefreshPairs((current) => ({ ...current, [groupIndex]: { oldCommentId: current[groupIndex]?.oldCommentId ?? "", newCommentId: event.target.value } })); }}><option value="">{say("选择新意见", "Choose new opinion")}</option>{group.newComments.map((comment) => <option key={comment.id} value={comment.id}>{comment.id} · {comment.text.slice(0, 80)}</option>)}</select></label><Button disabled={!manualPairAt(groupIndex).oldCommentId || !manualPairAt(groupIndex).newCommentId || refreshMappings.some((mapping) => mapping.oldCommentId === manualPairAt(groupIndex).oldCommentId || mapping.newCommentId === manualPairAt(groupIndex).newCommentId)} onClick={() => { addChangedSourceMapping(groupIndex); }}>{say("仅关联为改写历史，不继承处置", "Link as rewritten history only; do not inherit disposition")}</Button></div>}
      </li>)}</ol>
      {refreshMappings.length > 0 && <section><h6>{say("作者确认的对应关系", "Author-confirmed mappings")}</h6><ul>{refreshMappings.map((mapping) => <li key={`${mapping.oldCommentId}:${mapping.newCommentId}`}>{mapping.mode} · {mapping.oldCommentId} → {mapping.newCommentId}<Button variant="quiet" onClick={() => { setRefreshMappings((current) => current.filter((entry) => entry !== mapping)); setRefreshUnmappedConfirmed(false); }}>{say("撤销此对应", "Remove this mapping")}</Button></li>)}</ul></section>}
      <label><input type="checkbox" checked={refreshUnmappedConfirmed} onChange={(event) => { setRefreshUnmappedConfirmed(event.target.checked); }} />{say("我确认未映射的新增、改写、删除或对应不明意见将继续待确认；它们不会继承旧处置。", "I confirm unmapped additions, rewrites, deletions and unclear matches will remain pending and will not inherit old decisions.")}</label>
      <Button disabled={busy || readOnly || editorDirty || Boolean(targetReanchorItemId) || !refreshUnmappedConfirmed} onClick={() => void run(confirmSourceRefresh)}>{say("确认对应关系并保存新意见版本", "Confirm mappings and save new opinion version")}</Button>
    </section>}
  </section>;
  const sourceUpdateStatus = (status: string) => {
    const labels: Record<string, [string, string]> = {
      exact_preserved: ["已确认唯一逐字相同，保留原处置", "Confirmed unique exact match; disposition retained"],
      exact_unconfirmed_pending: ["唯一匹配未确认，待处理", "Exact match not confirmed; pending"],
      changed_pending: ["已关联改写，仅保留历史关系", "Rewrite linked for history only"],
      added_pending: ["新增意见，待处理", "Added opinion; pending"],
      removed_pending: ["旧意见已移除，保留历史", "Old opinion removed; history retained"],
      ambiguous_pending: ["对应关系不明，待确认", "Correspondence unclear; pending confirmation"],
    };
    const [zh, enText] = labels[status] ?? [status, status];
    return say(zh, enText);
  };
  const roundTitle = workspace?.round.roundId ?? "";
  return <section className="opinion-workflow" aria-label={say("意见处理与逐条回复", "Opinion handling and point-by-point replies")}>
    <details open>
      <summary>{say("意见处理与逐条回复", "Opinion handling and point-by-point replies")}</summary>
      <p>{say("选择一份已采纳的稿件版本和已保存的意见材料，逐项由作者决定。原意见、作者处置、实际修订和已完成分析分别记录；意见材料本身不会启动任务。", "Choose an adopted manuscript revision and saved opinion material. The author decides item by item. Original comments, author decisions, actual revisions and completed analyses remain distinct; opinion text does not start a task by itself.")}</p>
      {error && <p role="alert" className="error-message">{error}</p>}
      <fieldset disabled={busy || readOnly}>
        <legend>{say("开始本轮意见处理", "Start this opinion round")}</legend>
        <label>{say("选择已采纳稿件版本", "Select adopted manuscript revision")}<select aria-label={say("选择已采纳稿件版本", "Select adopted manuscript revision")} value={manuscriptKey} onChange={(event) => { setManuscriptKey(event.target.value); }}><option value="">{say("选择一份准确版本", "Choose one exact revision")}</option>{manuscriptChoices.map((choice) => <option key={choice.key} value={choice.key}>{choice.title} · {choice.revisionId} · {choice.current ? say("当前", "current") : say("历史", "historical")}</option>)}</select></label>
        <label>{say("选择意见材料版本", "Select comment material revision")}<select aria-label={say("选择意见材料版本", "Select comment material revision")} value={commentKey} onChange={(event) => { setCommentKey(event.target.value); setSource(undefined); }}><option value="">{say("先在“材料与来源”中保存 TXT 或 Markdown", "Save TXT or Markdown in Materials and sources first")}</option>{commentsChoices.map((choice) => <option key={choice.key} value={choice.key}>{choice.title} · {choice.revisionId} · {choice.current ? say("当前", "current") : say("历史", "historical")}</option>)}</select></label>
        <Button disabled={!manuscriptKey || !commentKey} onClick={() => void run(() => loadSource(commentKey, "comment"))}>{say("读取意见材料", "Read comment material")}</Button>
        {source && <>
          <label>{say("选择意见原文片段", "Choose exact comment fragment")}<select aria-label={say("选择意见原文片段", "Choose exact comment fragment")} value={fragmentId} onChange={(event) => { setFragmentId(event.target.value); queuedRange.current = { start: 0, end: 0 }; setSelectedRange({ start: 0, end: 0 }); }}>{source.fragments.map((fragment) => <option key={fragment.id} value={fragment.id}>{fragment.id} · {fragment.locator.start}–{fragment.locator.end}</option>)}</select></label>
          <label>{say("意见材料原文（按住拖选一条意见）", "Comment source text (select one exact comment)")}<textarea rows={8} aria-label={say("意见材料原文（按住拖选一条意见）", "Comment source text (select one exact comment)")} value={commentText} readOnly onSelect={(event) => { const start = event.currentTarget.selectionStart, end = event.currentTarget.selectionEnd; queuedRange.current = { start, end }; setSelectedRange({ start, end }); }} /></label>
          <p>{say("将保留整个片段或所选 UTF-16 区间及其材料版本。未提供的作者与日期保持未知。", "The exact selected UTF-16 span and source revision are retained. Missing author and date remain unknown.")}</p>
          <p>{say("当前选择", "Current selection")}: {selectedRange.start}–{selectedRange.end}{selectedRange.end > selectedRange.start ? ` · ${commentText.slice(selectedRange.start, selectedRange.end)}` : say("（未选择时使用整段）", " (the full fragment is used when no text is selected)")}</p>
          <div className="opinion-meta-grid"><label>{say("意见提出者（可留空）", "Opinion author (optional)")}<input value={author} onChange={(event) => { setAuthor(event.target.value); }} /></label><label>{say("意见日期（可留空）", "Opinion date (optional)")}<input value={date} onChange={(event) => { setDate(event.target.value); }} placeholder={say("原文未提供则留空", "Leave blank if not supplied")} /></label></div>
          <Button disabled={!fragmentId || !commentText.length} onClick={addSelectedComment}>{say("添加所选原文意见", "Add selected original opinion")}</Button>
        </>}
        {pendingComments.length > 0 && <section aria-label={say("待创建意见", "Opinions ready to add")}><h4>{say("待创建意见", "Opinions ready to add")} · {pendingComments.length}</h4><ol>{pendingComments.map((comment, index) => <li key={`${comment.source.artifactId}:${comment.source.revisionId}:${comment.source.fragmentId}:${comment.start}:${comment.end}`}>{comment.text} · {comment.author ?? say("作者未知", "Author unknown")} · {comment.date ?? say("日期未知", "Date unknown")} <Button variant="quiet" onClick={() => { setPendingComments((old) => old.filter((_, i) => i !== index)); }}>{say("移除", "Remove")}</Button></li>)}</ol></section>}
        <Button disabled={!manuscriptKey || !pendingComments.length} onClick={() => void run(createRound)}>{say("创建意见处理轮次", "Create opinion round")}</Button>
      </fieldset>
      <section className="opinion-round-open" aria-label={say("已保存意见轮次", "Saved opinion rounds")}>
        <h3>{say("已保存意见轮次", "Saved opinion rounds")}</h3>
        <label>{say("重新打开已保存轮次", "Reopen saved round")}<select value={roundChoice} onChange={(event) => { setRoundChoice(event.target.value); }}><option value="">{say("选择轮次", "Choose a round")}</option>{rounds.map((row) => <option key={row.candidateId} value={row.candidateId}>{row.title} · v{row.version} · {row.manuscript.revisionId}</option>)}</select></label>
        <div className="kernel-actions"><Button disabled={!roundChoice} onClick={() => void run(() => loadRound(roundChoice))}>{say("打开意见处置矩阵", "Open opinion disposition matrix")}</Button><Button onClick={() => void run(async () => { await loadRounds(); })}>{say("刷新已保存轮次", "Refresh saved rounds")}</Button></div>
      </section>
      {workspace && <>
        <header className="opinion-round-heading"><h3>{say("当前意见处理轮次", "Current opinion round")} · {roundTitle}</h3><p>{say("意见轮次版本", "Round version")}: {workspace.round.version} · {say("编辑草稿", "Draft")}: {workspace.draftId ?? say("未保存", "not saved")} · {say("稿件基线", "Manuscript baseline")}: {workspace.round.manuscript.artifactId} / {workspace.round.manuscript.revisionId}</p></header>
        {workspace.round.sourceUpdates.length > 0 && <section className="opinion-invalidations" aria-label={say("意见来源版本历史", "Opinion source version history")}><h4>{say("意见来源版本历史", "Opinion source version history")}</h4><p>{say("旧原文与已发生的作者决定仍保留。只有被作者确认唯一且逐字相同的意见才继承处置；其他范围保持待确认。", "Earlier text and author decisions remain in history. Only uniquely matched, exact text explicitly confirmed by the author retains its disposition; other ranges remain pending.")}</p><ol>{workspace.round.sourceUpdates.map((update) => <li key={update.id}>{update.artifactId} · {update.fromRevisionId} → {update.toRevisionId}<ul>{update.entries.map((entry) => <li key={entry.id}>{sourceUpdateStatus(entry.status)} · {entry.reason} · {say("旧意见", "old opinions")}: {entry.oldCommentIds.join(", ") || say("无", "none")} · {say("新意见", "new opinions")}: {entry.newCommentIds.join(", ") || say("无", "none")}</li>)}</ul></li>)}</ol></section>}
        {renderSourceRefresh}
        {workspace.invalidations.length > 0 && <section role="status" className="opinion-invalidations"><h4>{say("相关依据待复核", "Related evidence needs review")}</h4><ul>{workspace.invalidations.map((row, index) => <li key={index}>{typeof row.reason === "string" ? row.reason : JSON.stringify(row)}</li>)}</ul><p>{say("历史修订与分析仍保留；只准备受影响的回复，不自动重跑分析。", "Historical revisions and analyses remain in the record. Prepare only affected replies; analyses are never rerun automatically.")}</p></section>}
        {workspace.pendingRevisionLinks.length > 0 && <section className="opinion-invalidations" aria-label={say("恢复已提交修订关联", "Recover committed revision links")}><h4>{say("已提交修订待恢复关联", "Committed revisions with a link to recover")}</h4><p>{say("稿件修订与 receipt 已存在。恢复操作只补回本意见轮次的来源关系，不会再次创建 revision 或 receipt。", "The manuscript revision and receipt already exist. Recovery restores their relation to this opinion round without creating another revision or receipt.")}</p><ul>{workspace.pendingRevisionLinks.map((link) => <li key={`${link.artifactId}:${link.revisionId}:${link.receiptId}`}>{link.title} · {link.artifactId} / {link.revisionId} · {link.receiptId} · {link.itemIds.join(", ")} <Button disabled={busy || readOnly || !workspace.draftId || editorDirty} onClick={() => void run(() => recoverRevisionLink(link))}>{say("恢复此已提交修订关联", "Recover this committed revision link")}</Button></li>)}</ul></section>}
        <section aria-label={say("意见原文与作者处置", "Original opinions and author decisions")}><h4>{say("意见原文与作者处置", "Original opinions and author decisions")}</h4><p>{say("模型可以提出建议。每项由作者确认处置；保留的未处理范围单独显示。", "A model may suggest a breakdown. The author confirms each disposition; unprocessed coverage is shown separately.")}</p>
          <section className="opinion-source-comments" aria-label={say("本轮意见原文", "Original comments in this round")}><h4>{say("本轮意见原文", "Original comments in this round")}</h4><p>{say("原文不可被摘要替换。选择要由 Pi 提出拆分建议的意见；也可以直接从一条原意见创建处理项。", "Original text remains intact. Select comments for Pi breakdown proposals, or create an issue directly from a comment.")}</p>{workspace.round.comments.map((comment) => <article key={comment.id} className="opinion-original"><label><input type="checkbox" disabled={comment.sourceStatus === "superseded"} checked={selectedCommentIds.includes(comment.id)} onChange={(event) => { setSelectedCommentIds((current) => event.target.checked ? [...new Set([...current, comment.id])] : current.filter((id) => id !== comment.id)); }} />{say("选择供拆分建议使用", "Select for breakdown proposal")} · {comment.id} · {comment.sourceStatus === "superseded" ? say("历史", "historical") : say("当前", "current")}</label><blockquote>{comment.text}</blockquote><p>{comment.sourceRef.artifactId} / {comment.sourceRef.revisionId} / {comment.sourceRef.fragmentId} · UTF-16 {comment.start}–{comment.end} · {comment.author ?? say("作者未知", "Author unknown")} · {comment.date ?? say("日期未知", "Date unknown")}</p><Button disabled={busy || readOnly || comment.sourceStatus === "superseded" || items.some((item) => item.commentId === comment.id)} onClick={() => { addManualItem(comment); }}>{say("从整条原意见创建处理项", "Create an issue from the full comment")}</Button></article>)}</section>
          {items.map(renderItem)}
          <div className="kernel-actions opinion-matrix-actions"><Button disabled={selectedItems.length < 2} onClick={mergeSelectedItems}>{say("合并所选同一原意见子项", "Merge selected items from the same original comment")}</Button><Button disabled={busy || readOnly || !items.some((item) => selectedItems.includes(item.id) && item.target.status === "confirmed" && ["adopt", "partial"].includes(item.disposition.kind))} onClick={() => void run(openRevision)}>{say("为所选已确认意见打开定点修订", "Open exact revision for selected, located opinions")}</Button></div>
          {revisionPreview && <section className="opinion-revision" aria-label={say("定点修订与完整差异", "Exact revision and complete diff")}>
            <h4>{say("定点修订草稿", "Exact revision draft")}</h4><p>{revisionPreview.artifactId} · {revisionPreview.revisionId} · {say("当前稿件版本", "Current manuscript revision")}: {revisionPreview.currentRevisionId}</p>
            {revisionPreview.conflict && <p role="alert">{say("稿件基线已变化或定位冲突；请重新读取意见与稿件位置。", "The manuscript baseline changed or locations conflict. Reload the opinion and manuscript location.")}</p>}
            {revisionPreview.edits.map((edit) => <fieldset key={edit.id}>
              <legend><label><input type="checkbox" checked={edit.selected} onChange={(event) => { setRevisionPreview((old) => old ? { ...old, edits: old.edits.map((row) => row.id === edit.id ? { ...row, selected: event.target.checked } : row) } : old); setRevisionDirty(true); }} />{say("纳入此替换", "Include this replacement")} · {edit.id}</label></legend>
              <p>{say("冻结原文与准确位置", "Frozen original text and exact location")}: {edit.start}–{edit.end}</p><blockquote>{edit.original}</blockquote>
              <fieldset><legend>{say("此处修改关联的意见", "Opinions linked to this edit")}</legend>{items.filter((item) => item.target.status === "confirmed" && ["adopt", "partial"].includes(item.disposition.kind)).map((item) => <label key={item.id}><input type="checkbox" checked={edit.itemIds.includes(item.id)} onChange={(event) => { setRevisionPreview((old) => old ? { ...old, edits: old.edits.map((row) => row.id === edit.id ? { ...row, itemIds: event.target.checked ? [...new Set([...row.itemIds, item.id])] : row.itemIds.filter((id) => id !== item.id) } : row) } : old); setRevisionDirty(true); }} />{item.id} · {item.sourceSpan.text}</label>)}</fieldset>
              <label>{say("作者编辑的替换文字", "Author-edited replacement")}<textarea rows={4} value={revisionText[edit.id] ?? edit.replacement} onChange={(event) => { setRevisionText((old) => ({ ...old, [edit.id]: event.target.value })); setRevisionDirty(true); }} /></label>
            </fieldset>)}
            <h5>{say("完整差异预览", "Complete diff preview")}</h5><div className="opinion-diff-panes"><section><h6>{say("冻结基线", "Frozen baseline")}</h6><pre className="kernel-json opinion-diff">{revisionPreview.before}</pre></section><section><h6>{say("当前替换结果", "Current replacement")}</h6><pre className="kernel-json opinion-diff">{draftRevisionAfter(revisionPreview, revisionText)}</pre></section></div>
            <div className="kernel-actions"><Button disabled={busy || readOnly || !revisionDirty} onClick={() => void run(saveRevision)}>{say("保存修订候选与差异", "Save revision candidate and diff")}</Button><Button disabled={busy || readOnly || !revisionPreview.draftId || revisionPreview.conflict || !revisionPreview.edits.some((edit) => edit.selected) || !revisionReason.trim() || revisionDirty} onClick={() => void run(prepareRevision)}>{say("将定点修订送入正式审议", "Send exact revision to formal Review")}</Button></div>
            <label>{say("修订采纳理由", "Revision adoption reason")}<textarea rows={2} value={revisionReason} onChange={(event) => { setRevisionReason(event.target.value); }} /></label>
            <p>{say("只有正式 Review 采纳并保存 receipt 后才会登记为实际修改。", "A revision is recorded as completed only after formal Review adoption and receipt save.")}</p>
          </section>}
          {unprocessed.length > 0 && <details open><summary>{say("尚未处理的原文范围", "Unprocessed source ranges")} · {unprocessed.length}</summary><ul>{unprocessed.map((row, index) => <li key={index}>{typeof row.text === "string" ? row.text : JSON.stringify(row)}{typeof row.reason === "string" ? ` · ${row.reason}` : ""}</li>)}</ul></details>}
          <div className="kernel-actions"><Button disabled={busy || readOnly} onClick={() => void run(async () => { await saveDraft(); })}>{say("保存处置矩阵草稿", "Save disposition matrix draft")}</Button><Button disabled={busy || !workspace.draftId || editorDirty} onClick={() => void run(() => loadPreview())}>{say("查看完整矩阵与回复预览", "Preview complete matrix and replies")}</Button><Button disabled={busy || editorDirty || revisionDirty} onClick={() => void run(() => loadRound(workspace.candidateId))}>{say("重新读取已保存状态", "Reload saved state")}</Button></div>
          {editorDirty && <p role="status">{say("编辑尚未保存；错误不会清除当前输入。", "Edits are unsaved. Errors will not clear your input.")}</p>}
        </section>
        {preview && <section className="opinion-preview" aria-label={say("完整回复与矩阵预览", "Complete reply and matrix preview")}>
          <h4>{say("完整处置矩阵预览", "Complete disposition matrix preview")}</h4><details open><summary>{say("人可读矩阵", "Human-readable matrix")}</summary><pre className="kernel-json">{preview.matrixMarkdown}</pre></details>
          <details><summary>{say("逐条回复草稿", "Point-by-point reply draft")}</summary><pre className="kernel-json">{preview.repliesMarkdown}</pre></details>
          <div className="kernel-actions"><Button onClick={() => { exportText("意见处置矩阵.md", preview.matrixMarkdown, "text/markdown"); }}>{say("导出矩阵 Markdown", "Export matrix Markdown")}</Button><Button onClick={() => { exportText("意见处置矩阵.json", JSON.stringify(preview.round, null, 2), "application/json"); }}>{say("导出矩阵 JSON", "Export matrix JSON")}</Button><Button onClick={() => { exportText("实际修改索引.md", revisionIndexMarkdown(preview.round), "text/markdown"); }}>{say("导出真实修改索引", "Export actual revision index")}</Button></div>
          <label>{say("矩阵采纳理由", "Matrix adoption reason")}<textarea rows={2} value={matrixReason} onChange={(event) => { setMatrixReason(event.target.value); }} /></label><Button disabled={busy || readOnly || !matrixReason.trim() || editorDirty} onClick={() => void run(prepareMatrix)}>{say("将矩阵送入正式审议", "Send matrix to formal Review")}</Button>
        </section>}
        <section className="opinion-agent-work" aria-label={say("受管 Pi 意见工作", "Managed Pi opinion work")}>
          <h4>{say("意见拆分与逐条回复工作流", "Opinion breakdown and point-by-point reply workflows")}</h4>
          <p>{say("模型任务会读取本轮已选意见、确切稿件版本和你选定的依据；通过既有任务授权与可信确认启动。模型候选只供作者修改和确认。", "The model task reads the selected comments, exact manuscript revision and evidence you choose. It starts through the existing task grant and trusted confirmation. Model output remains a proposal for author editing and confirmation.")}</p>
          {(!managedPi || executionHost !== "pi-cli") && <p role="status">{say("请先在上方任务设置中选择 Windows 独立 Pi 和受管多步模式。", "Choose Windows standalone Pi and managed multi-step mode in the task settings above.")}</p>}
          <label><input type="checkbox" checked={replyContextConfirmed} onChange={(event) => { setReplyContextConfirmed(event.target.checked); }} />{say("我已核对并同意把本次所选意见、稿件与依据放入任务授权范围；模型任务仍需既有授权后才运行。", "I have reviewed and approve the selected opinions, manuscript and evidence for the task grant; the task still requires the existing approval before it runs.")}</label><div className="kernel-actions"><Button disabled={busy || readOnly || editorDirty || !replyContextConfirmed || !workspace.draftId || !managedPi || executionHost !== "pi-cli" || !selectedCommentIds.length} onClick={() => void run(() => createOpinionTask("opinion_decompose"))}>{say("创建受管 Pi 拆分任务", "Create managed Pi breakdown task")}</Button><Button disabled={busy || readOnly || editorDirty || !replyContextConfirmed || !workspace.draftId || !managedPi || executionHost !== "pi-cli" || !chosenMatrix || !responses.some((response) => response.selected)} onClick={() => void run(() => createOpinionTask("opinion_reply"))}>{say("创建受管 Pi 回复草稿任务", "Create managed Pi reply-draft task")}</Button></div>
          {opinionTask && activeTask && <section className="opinion-task-candidates"><h5>{say("所选任务的实际模型候选", "Actual model candidates from the selected task")}</h5><p>{activeTask.run.id} · {activeWorkflowKind} · {activeTask.run.status}</p>{activeCandidateIds.length === 0 && <p>{say("当前任务没有可读的已索引候选。", "The selected task has no indexed candidate to read.")}</p>}{activeCandidateIds.map((candidateId) => <Button key={candidateId} disabled={busy || readOnly || editorDirty} onClick={() => void run(() => loadCandidate(candidateId))}>{say(activeWorkflowKind === "opinion_reply" ? "服务端核验并载入未确认回复草稿" : "读取并作为未确认建议载入", activeWorkflowKind === "opinion_reply" ? "Verify on the server and load unconfirmed reply drafts" : "Read and load as unconfirmed proposal")} · {candidateId}</Button>)}</section>}
        </section>
        <section className="opinion-responses" aria-label={say("逐条回复编辑", "Point-by-point response editor")}>
          <h4>{say("逐条回复：实际工作与未完成事项", "Point-by-point responses: actual work and open items")}</h4>
          <p>{say("作者可以手写或编辑模型草稿。未经服务端验证的完成断言与引用位置保留为待校准；采纳回复不表示审稿人认可。", "Write or edit each response. Completion claims and locations without server-verified evidence remain uncalibrated; adopting a reply does not mean a reviewer agrees.")}</p>
          {responses.map((response, index) => <fieldset key={response.id} disabled={busy || readOnly}>
            <legend><label><input type="checkbox" checked={response.selected} onChange={(event) => { updateResponse(response.id, { selected: event.target.checked }); }} />{say("纳入本次回复", "Include in this reply set")} {index + 1}</label></legend>
            <p>{say("关联意见", "Linked issues")}: {response.itemIds.join(", ")}</p>
            {response.staleReasons.length > 0 && <p role="alert">{say("此回复因相关版本变化待复核", "This reply needs review after related version changes")}: {response.staleReasons.join("; ")}</p>}
            <p>{say("核验状态", "Verification status")}: {response.status === "verified" ? say("服务端绑定事实已核验", "Server-bound facts verified") : response.status === "needs_calibration" ? say("待校准／复核", "Needs calibration / review") : say("作者草稿", "Author draft")}</p>
            <label>{say("作者逐条回复", "Author response")}<textarea rows={6} value={response.text} onChange={(event) => { updateResponse(response.id, { text: event.target.value }); }} /></label>
          </fieldset>)}
          <label>{say("本次回复依据的正式采纳矩阵", "Formally adopted matrix used for these replies")}<select value={matrixChoice} onChange={(event) => { setMatrixChoice(event.target.value); }}><option value="">{say("选择正式采纳矩阵版本", "Choose an adopted matrix revision")}</option>{matrices.map((matrix) => <option key={`${matrix.artifactId}:${matrix.revisionId}:${matrix.receiptId}`} value={`${matrix.artifactId}:${matrix.revisionId}:${matrix.receiptId}`}>{matrix.artifactId} · {matrix.revisionId} · {matrix.receiptId} · {matrix.active ? say("有效", "active") : say("历史／待复核", "historical / review needed")}</option>)}</select></label>
          <label>{say("回复采纳理由", "Reply adoption reason")}<textarea rows={2} value={replyReason} onChange={(event) => { setReplyReason(event.target.value); }} /></label>
          <div className="kernel-actions"><Button disabled={busy || readOnly || !workspace.draftId || !responses.some((response) => response.selected)} onClick={() => void run(async () => { const saved = editorDirty ? await saveDraft() : workspace; await loadPreview(saved); })}>{say("保存回复草稿并预览", "Save reply draft and preview")}</Button><Button disabled={busy || readOnly || !workspace.draftId || editorDirty || !chosenMatrix || !replyReason.trim() || !selectedResponseItemIds.length} onClick={() => void run(prepareReplies)}>{say("将所选逐条回复送入正式审议", "Send selected point-by-point replies to formal Review")}</Button></div>
          <h4>{say("已正式采纳回复的本地导出", "Export formally adopted replies")}</h4>
          {adoptedReplyChoices.length ? <div className="kernel-actions"><label>{say("选择已采纳回复版本", "Choose adopted reply revision")}<select aria-label={say("选择已采纳回复版本", "Choose adopted reply revision")} value={replyExportChoice} onChange={(event) => { setReplyExportChoice(event.target.value); }}><option value="">{say("选择正式采纳并注册的 Markdown", "Choose a formally adopted and registered Markdown revision")}</option>{adoptedReplyChoices.map((reply) => <option key={`${reply.artifactId}:${reply.revisionId}`} value={`${reply.artifactId}\u001f${reply.revisionId}`}>{reply.title} · {reply.revisionId}{reply.current ? ` · ${say("当前", "active")}` : ` · ${say("历史", "historical")}`}</option>)}</select></label><Button disabled={busy || !replyExportChoice} onClick={() => void run(exportAdoptedReply)}>{say("用桌面保存对话框导出已采纳回复", "Export adopted reply with the desktop save dialog")}</Button></div> : <p role="status">{say("正式采纳逐条回复后，这里会列出可由桌面保存对话框导出的注册版本。", "After a point-by-point reply is formally adopted, its registered revision appears here for desktop export.")}</p>}
          {chosenMatrix && <p>{say("本次正式采纳矩阵", "Formally adopted matrix for this round")}: {chosenMatrix.artifactId} / {chosenMatrix.revisionId} · {chosenMatrix.receiptId}</p>}
          {!chosenMatrix && <p role="status">{say("逐条回复需要先有服务端可验证的正式采纳矩阵。", "Point-by-point replies require a server-verifiable, formally adopted matrix.")}</p>}
        </section>
      </>}
    </details>
  </section>;
}

function sourceRefIdentity(source: MaterialSourceDto, key: "artifactId" | "revisionId", fallback: string) {
  if (source.sourceRef) return source.sourceRef[key];
  return parseSourceKey(fallback)?.[key] ?? "";
}

function sameOpinionTarget(left: OpinionItemDto["target"], right: OpinionItemDto["target"]): boolean {
  return left.status === right.status && left.artifactId === right.artifactId && left.revisionId === right.revisionId && left.fragmentId === right.fragmentId && left.start === right.start && left.end === right.end && left.quote === right.quote;
}

function adoptionKey(adoption: OpinionAdoptionDto) {
  return `${adoption.artifactId}\u001f${adoption.revisionId}\u001f${adoption.receiptId}`;
}

function opinionTaskKind(run: AgentRunDto | undefined): "literature" | "claim_check" | "analysis" | "results" | undefined {
  const kind = run?.scope.workflow?.kind;
  if (kind === "evidence_matrix" || kind === "literature_draft") return "literature";
  if (kind === "claim_check") return "claim_check";
  if (kind === "analysis" || run?.scope.tools.includes("execute_analysis")) return "analysis";
  if (kind === "results_draft") return "results";
  return undefined;
}

function draftRevisionAfter(revision: OpinionRevisionPreviewDto, replacements: Record<string, string>) {
  const edits = [...revision.edits].sort((left, right) => left.start - right.start || left.end - right.end);
  let cursor = 0, output = "";
  for (const edit of edits) {
    if (edit.start < cursor || edit.end > revision.before.length) return revision.after;
    output += revision.before.slice(cursor, edit.start);
    output += edit.selected ? (replacements[edit.id] ?? edit.replacement) : revision.before.slice(edit.start, edit.end);
    cursor = edit.end;
  }
  return output + revision.before.slice(cursor);
}

function revisionIndexMarkdown(round: OpinionWorkspaceDto["round"]) {
  const byChange = new Map<string, { change: OpinionItemDto["changes"][number]; items: OpinionItemDto[] }>();
  for (const item of round.items) for (const change of item.changes) {
    if (!change.newRevisionId || !change.receiptId) continue;
    const linked = byChange.get(change.id) ?? { change, items: [] };
    if (!linked.items.some((entry) => entry.id === item.id)) linked.items.push(item);
    byChange.set(change.id, linked);
  }
  const rows = [...byChange.values()];
  if (!rows.length) return "# Actual revision index\n\nNo adopted manuscript revision with a saved receipt is linked to this round yet. Candidate diffs and pending reviews are not counted as completed changes.\n";
  return ["# Actual revision index", "", ...rows.map(({ change, items }) => `- Opinions ${items.map((item) => `${item.id} (${item.commentId})`).join(", ")} → artifact ${change.artifactId}, revision ${change.baseRevisionId} → ${change.newRevisionId}, receipt ${change.receiptId}; edits: ${change.editIds.join(", ")}.`) , ""].join("\n");
}

function hasSelection(value: { start: number; end: number; quote: string } | undefined) {
  return Boolean(value && value.end > value.start && value.quote.length === value.end - value.start);
}
