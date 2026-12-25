import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  decodeManuscriptRead,
  type ManuscriptReadDto,
} from "../../api/manuscript-dto.js";
import {
  buildOpinionRevisionRecoveryInput,
  buildOpinionResponseBasisReviewInput,
  buildOpinionRevisionSaveInput,
  buildOpinionTargetReanchorInput,
  decodeOpinionPreview,
  decodeOpinionAuthorTaskPreview,
  decodeOpinionManuscriptChoices,
  decodeOpinionRevisionPreview,
  decodeOpinionRoundList,
  decodeOpinionSourceRefreshPreview,
  decodeOpinionWorkspace,
  sameOpinionManuscriptBinding,
  type OpinionCommentDto,
  type OpinionDispositionDto,
  type OpinionItemDto,
  type OpinionRevisionEditDto,
  type OpinionAdoptionDto,
  type OpinionAuthorTaskPreviewDto,
  type OpinionReproductionRefDto,
  type OpinionPreviewDto,
  type OpinionResponseDto,
  type OpinionRevisionPreviewDto,
  type OpinionRoundListRowDto,
  type OpinionSourceRefreshPreviewDto,
  type OpinionWorkspaceDto,
  type OpinionManuscriptBindingDto,
  type OpinionPendingReplyReviewDto,
  type OpinionStructuredManuscriptChoiceDto,
} from "../../api/opinions-dto.js";
import type { AgentDetailDto, AgentRunDto, AgentScopeDto } from "../../api/agent-dto.js";
import type { ResearchDesignStepPrefillDto } from "../../api/research-design-dto.js";
import type { LiteratureInputDto } from "../../api/literature-dto.js";
import type { OpinionCreatedTask, OpinionTaskPrefill } from "./opinion-task-handoff.js";
import { decodeResultsSources, type ResultsSourceDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import { opinionDocxCellLocation, opinionDocxFieldLabel, opinionDocxMappingStatusLabel, opinionStructuredFieldForBlock } from "./opinion-docx-labels.js";
import { opinionTargetSelectionFromOffsets } from "./opinion-target-selection.js";
import { OpinionAuthorChanges, OpinionAuthorClaim, OpinionSuggestedBasis, OpinionWordOverallEvidence, OpinionSupplementaryGroupEvidence, type OpinionReplySelection } from "./OpinionAuthorBasisPanel.js";
import { useContext } from "react";
import { OpinionDeliveryNavigation } from "./opinion-delivery-navigation.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";
import { OpinionWordFollowUp, OpinionWordFollowUpHistory, OpinionWordThreadStateHistory } from "./OpinionWordFollowUp.js";
import { OpinionFollowUpPanel } from "./OpinionFollowUpPanel.js";
import { OpinionFollowUpEditor } from "./OpinionFollowUpEditor.js";
import { blankOpinionResponse, followUpReplyContext, replyTextSelection, resolveDraftResponse, type AutoPrepareReply, type FollowUpReplyTarget } from "./opinion-follow-up-editor.js";
import type { FollowUpTarget } from "./ProjectOpinionFollowUps.js";
import { prepareOpinionMatrixExport } from "./opinion-matrix-export.js";
import { externalDetailLabel } from "./manuscript-external-labels.js";
import { opinionReviewCandidate, type OpinionReviewOrigin } from "./opinion-review-origin.js";
import "../../styles/workflows.css";
import "../../styles/opinion-reply-comparison.css";

interface PendingComment { source: { artifactId: string; revisionId: string; fragmentId: string }; start: number; end: number; author?: string; date?: string; text: string }
interface SourceMapping { oldCommentId: string; newCommentId: string; mode: "preserve_exact" | "relate_changed" }
interface OpinionRunInput { workflow: Record<string, unknown>; materials: AgentScopeDto["materials"]; goal?: string }
type OpinionContextTaskKind = "opinion_decompose" | "opinion_reply";
interface OpinionReplyContextPreview {
  kind: OpinionContextTaskKind;
  fingerprint: string;
  reads: Record<string, ManuscriptReadDto>;
  currentChoices: Record<string, OpinionStructuredManuscriptChoiceDto>;
  adoptedTargets: Record<string, { choice: OpinionStructuredManuscriptChoiceDto; read: ManuscriptReadDto; targets: NonNullable<OpinionItemDto["changes"][number]["structuredTargets"]> }>;
  author?: OpinionAuthorTaskPreviewDto;
}
type StructuredTargetField = "text" | "figureCaption" | "figureAuthorExplanation" | "tableCell";
const structuredManuscriptKey = (value: Pick<OpinionManuscriptBindingDto, "manuscriptId" | "draftId">) => `structured:${value.manuscriptId}:${value.draftId}`;
function markdownTableRows(markdown: string): string[][] {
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
function structuredTargetValue(read: ManuscriptReadDto, sectionId: string, blockId: string, field: StructuredTargetField, cell: { row: number; column: number }) {
  const block = read.manuscript.sections.find((section) => section.id === sectionId)?.blocks.find((entry) => entry.id === blockId);
  if (!block) return "";
  if (field === "text") return block.kind === "references" ? "" : block.text;
  if (field === "figureCaption") return block.kind === "figure" ? block.figureCaption ?? "" : "";
  if (field === "figureAuthorExplanation") return block.kind === "figure" ? block.figureAuthorExplanation ?? "" : "";
  return block.kind === "table" ? markdownTableRows(block.text)[cell.row]?.[cell.column] ?? "" : "";
}

const itemId = () => `opn_item_${crypto.randomUUID().replaceAll("-", "")}`;
const sourceKey = (artifactId: string, revisionId: string) => `${artifactId}\u001f${revisionId}`;
const parseSourceKey = (value: string) => {
  const [artifactId, revisionId] = value.split("\u001f");
  return artifactId && revisionId ? { artifactId, revisionId } : undefined;
};
const isPlainRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const reproductionRefKey = (ref: Pick<OpinionReproductionRefDto, "reportId" | "targetId">) => JSON.stringify([ref.reportId, ref.targetId]);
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
  initialManuscript,
  initialCandidateId,
  followUpTarget,
  guardNavigation,
  onBackToFollowUps,
  onResumeReplyReview,
  onOpenOpinionScope,
  returnToReply,
  designStepPrefill,
  onRoundOpened,
  onTaskPrefill,
  createdTask,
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
  onReview: (review: KernelReviewDto, origin?: OpinionReviewOrigin) => void;
  initialManuscript?: OpinionManuscriptBindingDto;
  initialCandidateId?: string;
  followUpTarget?: FollowUpTarget;
  guardNavigation?: (proceed: () => void) => void;
  onBackToFollowUps?: () => void;
  onResumeReplyReview?: (origin: OpinionReviewOrigin) => Promise<void>;
  onOpenOpinionScope?: (roundCandidateId: string) => void;
  returnToReply?: OpinionReviewOrigin;
  designStepPrefill?: ResearchDesignStepPrefillDto;
  onRoundOpened?: () => void;
  onTaskPrefill: (prefill: OpinionTaskPrefill) => void;
  createdTask?: OpinionCreatedTask;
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
    [rounds, setRounds] = useState<OpinionRoundListRowDto[]>([]),
    [structuredChoices, setStructuredChoices] = useState<OpinionStructuredManuscriptChoiceDto[]>([]),
    [selectedStructuredManuscript, setSelectedStructuredManuscript] = useState<OpinionStructuredManuscriptChoiceDto>(),
    [roundChoice, setRoundChoice] = useState(""),
    [manuscriptSelectionDirty, setManuscriptSelectionDirty] = useState(false),
    [preview, setPreview] = useState<OpinionPreviewDto>(),
    [selectedItems, setSelectedItems] = useState<string[]>([]),
    [matrixChoice, setMatrixChoice] = useState(""),
    [adoptionChoices, setAdoptionChoices] = useState<Record<string, string>>({}),
    [reproductionChoices, setReproductionChoices] = useState<Record<string, string>>({}),
    [matrixReason, setMatrixReason] = useState(""),
    [replyReason, setReplyReason] = useState(""),
    [replyBasisReviewReasons, setReplyBasisReviewReasons] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [targetSource, setTargetSource] = useState<MaterialSourceDto>(),
    [targetStructuredRead, setTargetStructuredRead] = useState<ManuscriptReadDto>(),
    [targetStructuredSectionId, setTargetStructuredSectionId] = useState(""),
    [targetStructuredBlockId, setTargetStructuredBlockId] = useState(""),
    [targetStructuredField, setTargetStructuredField] = useState<StructuredTargetField>("text"),
    [targetStructuredCell, setTargetStructuredCell] = useState({ row: 0, column: 0 }),
    [targetEditItemId, setTargetEditItemId] = useState<string>(),
    [targetFragmentId, setTargetFragmentId] = useState(""),
    [targetSelections, setTargetSelections] = useState<Record<string, { start: number; end: number; quote: string }>>({}),
    [targetRangeDrafts, setTargetRangeDrafts] = useState<Record<string, { start: string; end: string }>>({}),
    [targetReanchorItemId, setTargetReanchorItemId] = useState<string>(),
    [targetReanchorReasons, setTargetReanchorReasons] = useState<Record<string, string>>({}),
    [revisionPreview, setRevisionPreview] = useState<OpinionRevisionPreviewDto>(),
    [revisionText, setRevisionText] = useState<Record<string, string>>({}),
    [additionalRevisionEdits, setAdditionalRevisionEdits] = useState<OpinionRevisionEditDto[]>([]),
    [additionalRevisionItemIds, setAdditionalRevisionItemIds] = useState<string[]>([]),
    [additionalRevisionReason, setAdditionalRevisionReason] = useState(""),
    [additionalRevisionOwnerItemId, setAdditionalRevisionOwnerItemId] = useState<string>(),
    [revisionReason, setRevisionReason] = useState(""),
    [revisionDirty, setRevisionDirty] = useState(false),
    [splitPoint, setSplitPoint] = useState<Record<string, number>>({}),
    [evidenceKey, setEvidenceKey] = useState(""),
    [evidenceSource, setEvidenceSource] = useState<MaterialSourceDto>(),
    [evidenceTargetItemId, setEvidenceTargetItemId] = useState(""),
    [evidenceFragmentId, setEvidenceFragmentId] = useState(""),
    [taskChoices, setTaskChoices] = useState<Record<string, string>>({}),
    [selectedAuthorBasisIds, setSelectedAuthorBasisIds] = useState<string[]>([]),
    [replyContextConfirmed, setReplyContextConfirmed] = useState(false),
    [replyContextPreview, setReplyContextPreview] = useState<OpinionReplyContextPreview>(),
    [replyContextLoading, setReplyContextLoading] = useState(false);
  const [replyExportChoice, setReplyExportChoice] = useState("");
  const [replySelections, setReplySelections] = useState<Record<string, OpinionReplySelection>>({});
  const [editingReply, setEditingReply] = useState<FollowUpReplyTarget>();
  const [autoPrepare, setAutoPrepare] = useState<AutoPrepareReply>();
  const prepareRequest = useRef(0);
  const [replyNotice, setReplyNotice] = useState("");
  const issueView = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (editingReply || !returning.current) return;
    const view = issueView.current;
    if (!view) return;
    const restore = () => {
      const trigger = returnTo.current;
      const destination = trigger?.isConnected && trigger.getClientRects().length && !trigger.matches(":disabled")
        ? trigger : view.querySelector<HTMLElement>(".opinion-follow-up-detail section[tabindex]") ?? view;
      destination.focus({ preventScroll: true });
      destination.scrollIntoView({ block: "center" });
      returning.current = false;
      returnTo.current = null;
    };
    const frame = requestAnimationFrame(restore);
    return () => { cancelAnimationFrame(frame); };
  }, [editingReply]);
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
  const handledCreatedTask = useRef<OpinionCreatedTask | undefined>(undefined);
  const dirty = useRef(false);
  const authorPending = useRef(new Set<string>());
  const markAuthorPending = useCallback((key: string, pending: boolean) => {
    if (pending) authorPending.current.add(key); else authorPending.current.delete(key);
  }, []);
  const [editorDirty, setEditorDirty] = useState(false);
  dirty.current = editorDirty || revisionDirty || manuscriptSelectionDirty || pendingComments.length > 0 || refreshComments.length > 0 || Boolean(refreshPreview) || Object.values(targetRangeDrafts).some((range) => range.start !== "" || range.end !== "") || Boolean(targetEditItemId && hasSelection(targetSelections[targetEditItemId])) || Boolean(targetReanchorItemId && (hasSelection(targetSelections[targetReanchorItemId]) || targetReanchorReasons[targetReanchorItemId]?.trim())) || Object.values(replyBasisReviewReasons).some((reason) => reason.trim()) || [author, date, matrixReason, replyReason, evidenceKey, commentKey, refreshSourceKey].some(Boolean) || evidenceSource !== undefined;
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
  const targetStructuredSection = targetStructuredRead?.manuscript.sections.find((section) => section.id === targetStructuredSectionId);
  const targetStructuredBlock = targetStructuredSection?.blocks.find((block) => block.id === targetStructuredBlockId);
  const targetStructuredCells = targetStructuredBlock?.kind === "table" ? markdownTableRows(targetStructuredBlock.text) : [];
  const targetStructuredText = targetStructuredBlock
    ? targetStructuredField === "text" ? targetStructuredBlock.text
      : targetStructuredField === "figureCaption" ? targetStructuredBlock.figureCaption ?? ""
        : targetStructuredField === "figureAuthorExplanation" ? targetStructuredBlock.figureAuthorExplanation ?? ""
          : targetStructuredCells[targetStructuredCell.row]?.[targetStructuredCell.column] ?? ""
    : "";
  const activeWorkflowKind = activeTask?.run.scope.workflow?.kind ?? "";
  const opinionTask = ["opinion_decompose", "opinion_reply"].includes(activeWorkflowKind);
  const activeCandidateRecords = (activeTask?.records ?? []).filter((record) => record.kind === "candidate" && record.payload.status === "indexed");
  const activeCandidateIds = activeCandidateRecords.flatMap((record) => typeof record.payload.candidateId === "string" ? [record.payload.candidateId] : [record.id]);
  const matrices = workspace?.availableMatrices ?? [];
  const chosenMatrix = matrices.find((matrix) => `${matrix.artifactId}:${matrix.revisionId}:${matrix.receiptId}` === matrixChoice)
    ?? matrices.find((matrix) => matrix.active);
  const selectedResponseItemIds = [...new Set(responses.filter((response) => response.selected).flatMap((response) => response.itemIds))];
  const selectedPendingItem = items.some(item => selectedResponseItemIds.includes(item.id) && item.disposition.kind === "pending");
  const scopedAuthorBasis = workspace?.round.authorAssociations?.flatMap(association => {
    const { fact } = association;
    return fact.kind !== "manuscript_statement_review" && fact.kind !== "manuscript_mapping_observation" &&
      fact.kind !== "supplementary_group_comparison" && fact.kind !== "word_follow_up_overall_statistics" && fact.kind !== "analysis_units" &&
      selectedResponseItemIds.includes(association.itemId) ? [{ ...association, fact }] : [];
  }) ?? [];
  const selectedAuthorBasis = scopedAuthorBasis.filter(association => selectedAuthorBasisIds.includes(association.id));
  const authorFactLabel = (kind: OpinionAuthorTaskPreviewDto["context"]["authorBasis"][number]["kind"]) => {
    if (kind === "text_change") return say("正文修改", "Text change");
    if (kind === "citation_added") return say("新增引用", "Added citation");
    if (kind === "citation_removed") return say("移除引用", "Removed citation");
    return say("已有原文摘录", "Existing source excerpt");
  };
  const authorReplySelection = () => {
    if (!workspace || !chosenMatrix) throw Error("opinion_matrix_required");
    return { candidateId: workspace.candidateId, draftId: workspace.draftId,
      matrix: { artifactId: chosenMatrix.artifactId, revisionId: chosenMatrix.revisionId, receiptId: chosenMatrix.receiptId },
      scope: [...new Set(selectedResponseItemIds)], authorAssociationIds: selectedAuthorBasis.map(association => association.id) };
  };
  const selectedStaleResponses = responses.filter((response) => response.selected && response.staleReasons.length > 0);
  const contextItemsFor = (kind: OpinionContextTaskKind) => {
    const ids = kind === "opinion_reply" ? selectedResponseItemIds : items.filter((item) => selectedCommentIds.includes(item.commentId)).map((item) => item.id);
    return items.filter((item) => ids.includes(item.id));
  };
  const contextCommentsFor = (kind: OpinionContextTaskKind) => {
    const itemsForContext = contextItemsFor(kind);
    const ids = kind === "opinion_reply" ? itemsForContext.map((item) => item.commentId) : [...selectedCommentIds, ...itemsForContext.map((item) => item.commentId)];
    return workspace?.round.comments.filter((comment) => ids.includes(comment.id)) ?? [];
  };
  const contextFingerprintFor = (kind: OpinionContextTaskKind) => {
    const itemsForContext = contextItemsFor(kind), commentsForContext = contextCommentsFor(kind);
    return JSON.stringify({
      projectId,
      kind,
      candidateId: workspace?.candidateId,
      draftId: workspace?.draftId,
      commentIds: commentsForContext.map((comment) => comment.id).sort(),
      selectedResponses: kind === "opinion_reply" ? responses.filter((response) => response.selected).map((response) => ({ id: response.id, itemIds: response.itemIds, text: response.text })) : [],
      authorBasis: kind === "opinion_reply" ? selectedAuthorBasis : [],
      matrix: kind === "opinion_reply" && chosenMatrix ? { artifactId: chosenMatrix.artifactId, revisionId: chosenMatrix.revisionId, receiptId: chosenMatrix.receiptId } : null,
      items: itemsForContext.map((item) => ({
        id: item.id,
        target: item.target,
        disposition: item.disposition,
        changes: item.changes.map((change) => ({
          id: change.id, itemIds: change.itemIds, artifactId: change.artifactId, baseRevisionId: change.baseRevisionId,
          newRevisionId: change.newRevisionId, receiptId: change.receiptId, editIds: change.editIds, afterRefs: change.afterRefs,
          structuredTargets: change.structuredTargets?.map((target) => ({
            editId: target.editId, itemIds: target.itemIds, manuscriptId: target.manuscriptId, sectionId: target.sectionId,
            blockId: target.blockId, field: target.field, cell: target.cell, start: target.start, end: target.end,
            afterStart: target.afterStart, afterEnd: target.afterEnd, baseBlockDigest: target.baseBlockDigest, afterBlockDigest: target.afterBlockDigest,
          })),
        })),
        evidenceRefs: item.evidenceRefs,
        resultRefs: item.resultRefs,
      })),
    });
  };
  const replyContextReady = replyContextPreview?.fingerprint === contextFingerprintFor(replyContextPreview?.kind ?? "opinion_reply");

  const run = async (work: () => unknown) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError("");
    try { await work(); }
    catch (failure) {
      const code = failure && typeof failure === "object" && "code" in failure ? String(failure.code) : failure instanceof Error ? failure.message : "operation_failed";
      if (replyContextPreview?.author && ["stale_revision", "source_changed", "matrix_not_adopted", "opinion_author_basis_local_only"].includes(code)) {
        setReplyContextPreview(undefined);
        setReplyContextConfirmed(false);
      }
      const explanation = code === "reproduction_source_unverifiable"
        ? say("复现依据来源无法核验，矩阵导出已阻止。", "A reproduction evidence source cannot be verified; matrix export was blocked.")
        : editingReply && ["stale_revision", "revision_original_mismatch", "revision_baseline_changed", "source_changed", "material_unavailable", "relation_mismatch"].includes(code)
          ? say("草稿或依据已变化，无法沿用原预览。请保留需要的文字，重新读取最新草稿后再选择并核对来源。", "The draft or source changed. Keep any text you need, reload the latest draft and reselect the passage and source.")
        : code === "opinion_author_pending"
          ? say("请先完成或清除正在编辑的作者依据，再重新读取或切换意见轮次。", "Finish or clear the author-basis input before reloading or switching opinion rounds.")
        : code === "opinion_author_basis_local_only"
          ? say("所选作者依据未经确认或已无法核实，仍留在本地。请重新读取并预览当前选择。", "The selected author evidence remains local because its confirmation or source check is missing. Refresh and preview the current selection.")
        : code === "opinion_export_revision_changed"
          ? say("导出版本与预览不一致，请重新读取矩阵。", "The export revision differs from the preview; reload the matrix.")
        : ["design_opinion_scope_changed", "design_opinion_draft_changed"].includes(code)
          ? say("当前意见轮次、所选原文或来源与设计步骤不一致。请返回设计重新核对。", "The current opinion round, selected comments or sources do not match the design step. Return to the design and check them.")
          : say("操作未完成，意见原文与当前编辑已保留。", "The operation did not finish. Original opinions and current edits are retained.");
      setError(`${explanation} (${code})`);
    } finally { busyRef.current = false; setBusy(false); }
  };
  const clearActionRequest = (key: string) => {
    actionRequests.current = Object.fromEntries(Object.entries(actionRequests.current).filter(([entry]) => entry !== key));
  };
  const loadRounds = async () => {
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_list", {}, decodeOpinionRoundList);
    setRounds(value);
    return value;
  };
  const readAdoptedStructuredManuscripts = async () => {
    const { versions } = await researchRoomApi.kernel(projectId, "workflow_opinions_manuscripts", {}, decodeOpinionManuscriptChoices);
    setStructuredChoices(versions);
    return versions;
  };
  const loadResultsSources = async () => {
    const value = await researchRoomApi.kernel(projectId, "workflow_results_sources", { input: {} }, decodeResultsSources);
    setResultSources(value.sources);
    return value.sources;
  };
  const loadRound = async (candidateId: string, availableStructuredChoices = structuredChoices) => {
    if (authorPending.current.size) throw Error("opinion_author_pending");
    const unavailable = rounds.find(row => row.candidateId === candidateId)?.unavailableReason;
    if (unavailable) throw Error(unavailable);
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_read", { input: { candidateId } }, decodeOpinionWorkspace);
    if (followUpTarget && (value.round.projectId !== projectId || value.roundCandidateId !== followUpTarget.roundCandidateId ||
      !value.round.items.some(item => item.id === followUpTarget.itemId))) throw Error("opinion_follow_up_item_missing");
    setRoundChoice(candidateId);
    const roundBinding = value.round.manuscript.structured;
    const selectedStructured = roundBinding ? availableStructuredChoices.find((choice) => choice.manuscriptId === roundBinding.manuscriptId && choice.draftId === roundBinding.draftId && choice.artifactId === roundBinding.artifactId && choice.revisionId === roundBinding.revisionId && choice.receiptId === roundBinding.receiptId) : undefined;
    setSelectedStructuredManuscript(selectedStructured);
    setManuscriptKey(roundBinding ? structuredManuscriptKey(roundBinding) : sourceKey(value.round.manuscript.artifactId, value.round.manuscript.revisionId)); setManuscriptSelectionDirty(false);
    setWorkspace(value); setItems(value.round.items); setUnprocessed(value.round.unprocessed); setResponses(value.round.responses); setSelectedCommentIds(value.round.comments.filter((comment) => comment.sourceStatus === "current").map((comment) => comment.id)); setPreview(undefined); setSelectedItems([]); setRevisionPreview(undefined); setRevisionText({}); setAdditionalRevisionEdits([]); setAdditionalRevisionItemIds([]); setAdditionalRevisionReason(""); setAdditionalRevisionOwnerItemId(undefined); setRevisionDirty(false); setReplyContextPreview(undefined); setReplyContextConfirmed(false); setReplyContextLoading(false); setReplyBasisReviewReasons({}); setReplySelections({});
    setSelectedAuthorBasisIds([]);
    setEditorDirty(false); saveRequest.current = null; openRequest.current = null; setRefreshComments([]); setRefreshPreview(undefined); setRefreshMappings([]); setManualRefreshPairs({}); setRefreshSource(undefined); setRefreshSourceKey(""); setRefreshUnmappedConfirmed(false); setTargetReanchorItemId(undefined); setTargetEditItemId(undefined); setTargetStructuredRead(undefined); setTargetSource(undefined); setTargetReanchorReasons({}); setTargetSelections({}); setTargetRangeDrafts({});
    const [onlyMatrix] = value.availableMatrices;
    if (value.availableMatrices.length === 1 && onlyMatrix) setMatrixChoice(`${onlyMatrix.artifactId}:${onlyMatrix.revisionId}:${onlyMatrix.receiptId}`);
    if (followUpTarget) return value;
    await loadResultsSources();
    await loadRounds();
    onRoundOpened?.();
    return value;
  };
  const loadSource = async (key: string, purpose: "comment" | "target" | "evidence", ownerItemId?: string) => {
    const selected = parseSourceKey(key);
    if (!selected) throw Error("source_missing");
    const value = await researchRoomApi.kernel(projectId, "material_source", { input: selected }, decodeMaterialSource);
    if (purpose === "comment") {
      setCommentKey(key); setSource(value); setFragmentId(value.fragments[0]?.id ?? ""); setSelectedRange({ start: 0, end: 0 }); queuedRange.current = { start: 0, end: 0 };
    } else if (purpose === "target") {
      setTargetStructuredRead(undefined); setTargetSource(value); setTargetFragmentId(value.fragments[0]?.id ?? "");
      const targetOwner = ownerItemId ?? targetEditItemId;
      if (targetOwner) {
        setTargetSelections((current) => { const next = { ...current }; Reflect.deleteProperty(next, targetOwner); return next; });
        setTargetRangeDrafts((current) => { const next = { ...current }; Reflect.deleteProperty(next, targetOwner); return next; });
      }
    } else {
      setEvidenceSource(value); setEvidenceFragmentId(value.fragments[0]?.id ?? ""); setEvidenceTargetItemId(ownerItemId ?? "");
    }
  };
  const loadStructuredTarget = async (reanchoring = Boolean(targetReanchorItemId), itemId = targetEditItemId, exactBinding?: OpinionManuscriptBindingDto) => {
    const binding = exactBinding ?? workspace?.round.manuscript.structured;
    if (!binding) throw Error("structured_manuscript_required");
    const choice = reanchoring
      ? structuredChoices.find((entry) => entry.manuscriptId === binding.manuscriptId && entry.current)
      : structuredChoices.find((entry) => sameOpinionManuscriptBinding(entry, binding));
    if (!choice) throw Error(reanchoring ? "current_adopted_manuscript_missing" : "structured_manuscript_choice_missing");
    const read = await researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId: choice.manuscriptId, draftId: choice.draftId } }, decodeManuscriptRead);
    if (read.manuscript.manuscriptId !== choice.manuscriptId || read.manuscript.draftId !== choice.draftId || read.adoption?.artifactId !== choice.artifactId || read.adoption.revisionId !== choice.revisionId || read.adoption.receiptId !== choice.receiptId) throw Error("opinion_manuscript_changed");
    const item = items.find((entry) => entry.id === itemId), path = item?.target.structured;
    const section = path && read.manuscript.sections.some((entry) => entry.id === path.sectionId && entry.kind !== "references") ? read.manuscript.sections.find((entry) => entry.id === path.sectionId) : undefined;
    const block = section?.blocks.find((entry) => entry.id === path?.blockId && entry.kind !== "references");
    const field = path && block && (path.field === "text" && block.kind !== "figure" && block.kind !== "table" || path.field === "tableCell" && block.kind === "table" || (path.field === "figureCaption" || path.field === "figureAuthorExplanation") && block.kind === "figure") ? path.field : opinionStructuredFieldForBlock(block?.kind ?? "", path?.field);
    const cell = path?.cell ?? { row: 0, column: 0 }, candidateText = section && block && path ? structuredTargetValue(read, section.id, block.id, field, cell) : "";
    const exactCandidateRange = Boolean(!reanchoring && path && item.target.status === "needs_confirmation" && item.target.start !== undefined && item.target.end !== undefined && item.target.quote && item.target.end <= candidateText.length && candidateText.slice(item.target.start, item.target.end) === item.target.quote);
    setTargetSource(undefined); setTargetStructuredRead(read); setTargetStructuredSectionId(section?.id ?? ""); setTargetStructuredBlockId(block?.id ?? "");
    const initialSelection = exactCandidateRange && item ? { start: item.target.start ?? 0, end: item.target.end ?? 0, quote: item.target.quote ?? "" } : undefined;
    setTargetStructuredField(field); setTargetStructuredCell(cell); setTargetSelections(initialSelection && item ? { [item.id]: initialSelection } : {});
    setTargetRangeDrafts(initialSelection && item ? { [item.id]: { start: String(initialSelection.start), end: String(initialSelection.end) } } : {});
  };
  const loadRefreshSource = async (key: string) => {
    const selected = parseSourceKey(key);
    if (!selected) throw Error("source_missing");
    const value = await researchRoomApi.kernel(projectId, "material_source", { input: selected }, decodeMaterialSource);
    setRefreshSourceKey(key); setRefreshSource(value); setRefreshFragmentId(value.fragments[0]?.id ?? ""); setRefreshSelectedRange({ start: 0, end: 0 });
  };
  useEffect(() => {
    void run(async () => {
      if (followUpTarget) { await Promise.all([loadRound(followUpTarget.roundCandidateId), readAdoptedStructuredManuscripts()]); return; }
      const [, , choices] = await Promise.all([loadRounds(), loadResultsSources(), readAdoptedStructuredManuscripts()]);
      if (initialManuscript) {
        const exact = choices.find((choice) => choice.manuscriptId === initialManuscript.manuscriptId && choice.draftId === initialManuscript.draftId && choice.artifactId === initialManuscript.artifactId && choice.revisionId === initialManuscript.revisionId && choice.receiptId === initialManuscript.receiptId);
        if (!exact) throw Error("opinion_manuscript_changed");
        setSelectedStructuredManuscript(exact);
        setManuscriptKey(structuredManuscriptKey(exact)); setManuscriptSelectionDirty(false);
      }
      if (initialCandidateId && !designStepPrefill) await loadRound(initialCandidateId, choices);
      if (designStepPrefill?.prefill.workflow.kind === "opinion_decompose") {
        const config = designStepPrefill.prefill.workflow.config as { roundCandidateId?: unknown; draftCandidateId?: unknown; commentIds?: unknown };
        if (typeof config.roundCandidateId !== "string" || typeof config.draftCandidateId !== "string" || !Array.isArray(config.commentIds) || !config.commentIds.every((id) => typeof id === "string"))
          throw Error("design_opinion_scope_changed");
        const round = await loadRound(config.roundCandidateId, choices);
        if (round.draftId !== config.draftCandidateId || !config.commentIds.every((id) => round.round.comments.some((comment) => comment.id === id && comment.sourceStatus !== "superseded")))
          throw Error("design_opinion_draft_changed");
        setSelectedCommentIds(config.commentIds);
      }
    });
    const leave = (event: Event) => {
      if (!dirty.current && !authorPending.current.size) return;
      event.preventDefault();
      const detail = (event as CustomEvent<{ discard?: () => void }>).detail;
      detail.discard = () => { dirty.current = false; authorPending.current.clear(); setEditorDirty(false); setPendingComments([]); setRefreshComments([]); setRefreshPreview(undefined); setRefreshMappings([]); setTargetReanchorItemId(undefined); setTargetEditItemId(undefined); setTargetStructuredRead(undefined); setTargetReanchorReasons({}); setTargetSelections({}); setTargetRangeDrafts({}); setAdditionalRevisionOwnerItemId(undefined); };
    };
    window.addEventListener("sestina-before-navigate", leave);
    const unload = (event: BeforeUnloadEvent) => { if (dirty.current || authorPending.current.size) event.preventDefault(); };
    window.addEventListener("beforeunload", unload);
    return () => { window.removeEventListener("sestina-before-navigate", leave); window.removeEventListener("beforeunload", unload); };
  }, [projectId, initialManuscript, initialCandidateId, designStepPrefill, followUpTarget]);
  useEffect(() => {
    if (followUpTarget || !createdTask || handledCreatedTask.current === createdTask) return;
    handledCreatedTask.current = createdTask;
    const kind = opinionTaskKind(createdTask.run);
    if (workspace?.roundCandidateId !== createdTask.roundCandidateId || !items.some((item) => item.id === createdTask.itemId) || !kind) {
      setError(say("任务已创建，但原意见或任务类型已变化，未自动关联。请返回原意见核对任务。", "The task was created, but the original opinion or task type changed, so it was not linked. Return to the original opinion and check the task."));
      return;
    }
    const { run, itemId } = createdTask;
    setItems((current) => current.map((item) => item.id === itemId
      ? { ...item, workStatus: item.workStatus === "not_started" ? "requested" : item.workStatus,
          taskLinks: [...item.taskLinks.filter((link) => link.runId !== run.id), { kind, runId: run.id, candidateId: null, itemId: item.id }] }
      : item));
    setEditorDirty(true); setPreview(undefined);
  }, [createdTask, items, workspace, followUpTarget]);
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
    const manuscript = selectedStructuredManuscript
      ? { manuscriptId: selectedStructuredManuscript.manuscriptId, draftId: selectedStructuredManuscript.draftId, artifactId: selectedStructuredManuscript.artifactId, revisionId: selectedStructuredManuscript.revisionId, receiptId: selectedStructuredManuscript.receiptId }
      : parseSourceKey(manuscriptKey);
    if (!manuscript || pendingComments.length === 0) throw Error("opinion_source_required");
    const comments = pendingComments.map((comment) => ({ source: comment.source, start: comment.start, end: comment.end, ...(comment.author ? { author: comment.author } : {}), ...(comment.date ? { date: comment.date } : {}) }));
    const body = { manuscript, comments }, key = JSON.stringify(body);
    if (openRequest.current?.key !== key) openRequest.current = { key, id: crypto.randomUUID() };
    const opened = await researchRoomApi.kernel(projectId, "workflow_opinions_open", {
      input: { ...body, requestId: openRequest.current.id },
    }, decodeOpinionWorkspace);
    openRequest.current = null;
    setPendingComments([]); setManuscriptKey(""); setSelectedStructuredManuscript(undefined); setManuscriptSelectionDirty(false); setCommentKey(""); setSource(undefined); setFragmentId("");
    setRoundChoice(opened.candidateId); setWorkspace(opened); setItems(opened.round.items); setUnprocessed(opened.round.unprocessed); setResponses(opened.round.responses); setSelectedCommentIds(opened.round.comments.filter((comment) => comment.sourceStatus === "current").map((comment) => comment.id)); setPreview(undefined); setEditorDirty(false); saveRequest.current = null; setReplyContextPreview(undefined); setReplyContextConfirmed(false); setReplyContextLoading(false); setReplyBasisReviewReasons({});
    setTargetReanchorItemId(undefined); setTargetEditItemId(undefined); setTargetReanchorReasons({}); setTargetSelections({}); setTargetRangeDrafts({}); setAdditionalRevisionOwnerItemId(undefined);
    await loadRounds();
    onRoundOpened?.();
  };
  const updateItem = (id: string, patch: Partial<OpinionItemDto>) => {
    setItems((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item)); setEditorDirty(true); setPreview(undefined);
  };
  const storeTargetSelection = (itemId: string, value: string, startText: string, endText: string) => {
    const selection = opinionTargetSelectionFromOffsets(value, startText, endText);
    setTargetSelections((current) => {
      const next = { ...current };
      if (selection) next[itemId] = selection;
      else Reflect.deleteProperty(next, itemId);
      return next;
    });
    if (selection) setTargetRangeDrafts((current) => ({ ...current, [itemId]: { start: startText, end: endText } }));
  };
  const clearTargetSelection = (itemId: string) => {
    setTargetSelections((current) => { const next = { ...current }; Reflect.deleteProperty(next, itemId); return next; });
    setTargetRangeDrafts((current) => { const next = { ...current }; Reflect.deleteProperty(next, itemId); return next; });
  };
  const updateTargetRangeDraft = (itemId: string, value: string, edge: "start" | "end", raw: string) => {
    const previous = targetRangeDrafts[itemId] ?? { start: "", end: "" };
    const next = { ...previous, [edge]: raw };
    setTargetRangeDrafts((current) => ({ ...current, [itemId]: next }));
    storeTargetSelection(itemId, value, next.start, next.end);
  };
  const captureTargetSelection = (itemId: string, value: string, textarea: HTMLTextAreaElement) => {
    const start = String(textarea.selectionStart), end = String(textarea.selectionEnd);
    setTargetRangeDrafts((current) => ({ ...current, [itemId]: { start, end } }));
    storeTargetSelection(itemId, value, start, end);
  };
  const targetRangeControls = (itemId: string, value: string) => {
    const draft = targetRangeDrafts[itemId] ?? { start: "", end: "" };
    const selection = targetSelections[itemId];
    const validSelection = selectionMatchesValue(value, selection) ? selection : undefined;
    return <div className="opinion-range-controls" data-testid="opinion-target-range-inputs" role="group" aria-label={say("精确范围输入", "Exact range inputs")}>
      <div className="opinion-meta-grid">
        <label>{say("起点（UTF-16偏移）", "Selection start (UTF-16 offset)")}<input aria-label={say("起点（UTF-16偏移）", "Selection start (UTF-16 offset)")} type="number" min={0} max={value.length} step={1} inputMode="numeric" value={draft.start} onChange={(event) => { updateTargetRangeDraft(itemId, value, "start", event.target.value); }} /></label>
        <label>{say("终点（UTF-16偏移）", "Selection end (UTF-16 offset)")}<input aria-label={say("终点（UTF-16偏移）", "Selection end (UTF-16 offset)")} type="number" min={0} max={value.length} step={1} inputMode="numeric" value={draft.end} onChange={(event) => { updateTargetRangeDraft(itemId, value, "end", event.target.value); }} /></label>
      </div>
      {validSelection ? <><p role="status">{say("精确引用预览", "Exact quote preview")}: UTF-16 {validSelection.start}–{validSelection.end}</p><blockquote className="opinion-selected-quote">{validSelection.quote}</blockquote></> : <p role="status">{say(`输入非空范围：0–${value.length}。偏移按 UTF-16 计，不得切开一个代理对。`, `Enter a nonempty range from 0 to ${value.length}. Offsets use UTF-16 and must not split a surrogate pair.`)}</p>}
    </div>;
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
    const binding = workspace?.round.manuscript.structured, mapping = comment.origin?.mapping;
    if (binding && comment.origin?.snapshotCandidateId && mapping?.status === "confirmed_candidate" && mapping.sectionId && mapping.blockId && mapping.field && mapping.start !== undefined && mapping.end !== undefined && mapping.end > mapping.start && mapping.quote?.length === mapping.end - mapping.start) {
      item.target = {
        status: "needs_confirmation",
        artifactId: binding.artifactId,
        revisionId: binding.revisionId,
        start: mapping.start,
        end: mapping.end,
        quote: mapping.quote,
        structured: {
          manuscriptId: binding.manuscriptId,
          draftId: binding.draftId,
          artifactId: binding.artifactId,
          revisionId: binding.revisionId,
          receiptId: binding.receiptId,
          sectionId: mapping.sectionId,
          blockId: mapping.blockId,
          field: mapping.field,
          ...(mapping.field === "tableCell" && mapping.cell ? { cell: mapping.cell } : {}),
        },
      };
    }
    setItems((current) => [...current, item]);
    setUnprocessed((current) => current.filter((range) => !(range.commentId === comment.id && range.start === 0 && range.end === comment.text.length)));
    const response = blankOpinionResponse(item.id);
    setResponses((current) => [...current, response]);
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
    const input = buildOpinionRevisionRecoveryInput({ candidateId: workspace.candidateId, opinionDraftId: workspace.draftId, link });
    const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_revision_recover", { input }, decodeOpinionWorkspace);
    setWorkspace(updated); setItems(updated.round.items); setUnprocessed(updated.round.unprocessed); setResponses(updated.round.responses); setEditorDirty(false); setPreview(undefined);
  };
  const prefillClaimCheck = async (item: OpinionItemDto) => {
    if (!workspace) throw Error("opinion_round_missing");
    const manuscript = workspace.round.manuscript;
    const prepared = await researchRoomApi.kernel(projectId, "workflow_literature_claims", { input: { artifactId: manuscript.artifactId, revisionId: manuscript.revisionId } }, decodeLocalJson);
    onTaskPrefill({ kind: "claim_check", itemId: item.id, roundCandidateId: workspace.roundCandidateId, input: prepared as unknown as LiteratureInputDto });
  };
  const prefillAnalysis = (item: OpinionItemDto) => {
    const selected = parseSourceKey(taskChoices[`analysis:${item.id}`] ?? "");
    if (!selected) throw Error("analysis_data_required");
    if (!workspace) throw Error("opinion_round_missing");
    const choice = analysisChoices.find((entry) => entry.key === taskChoices[`analysis:${item.id}`]);
    if (!choice || !(choice.format === "json" || choice.format === "csv")) throw Error("analysis_data_format_unsupported");
    const comment = workspace.round.comments.find((entry) => entry.id === item.commentId);
    onTaskPrefill({ kind: "analysis", itemId: item.id, roundCandidateId: workspace.roundCandidateId, material: { ...selected, format: choice.format }, goal: item.summary.length > 0 ? item.summary : comment?.text ?? "" });
  };
  const prefillResults = (item: OpinionItemDto) => {
    const sourceId = taskChoices[`result:${item.id}`], source = resultSources.find((entry) => entry.sourceId === sourceId);
    if (!source) throw Error("result_source_missing");
    if (!workspace) throw Error("opinion_round_missing");
    onTaskPrefill({ kind: "results", itemId: item.id, roundCandidateId: workspace.roundCandidateId, source: { runId: source.ref.runId, candidateId: source.ref.output.candidateId } });
  };
  const saveDraft = async () => {
    if (!workspace) throw Error("opinion_round_missing");
    const body = { candidateId: workspace.candidateId, expectedDraftId: workspace.draftId, items, unprocessed, responses };
    const key = JSON.stringify(body);
    if (saveRequest.current?.key !== key) saveRequest.current = { key, id: crypto.randomUUID() };
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_save", { input: { ...body, requestId: saveRequest.current.id } }, decodeOpinionWorkspace);
    setWorkspace(value); setItems(value.round.items); setUnprocessed(value.round.unprocessed); setResponses(value.round.responses); setEditorDirty(false); setPreview(undefined); saveRequest.current = null;
    setReplySelections({});
    return value;
  };
  const loadPreview = async (base: OpinionWorkspaceDto | undefined = workspace) => {
    if (!base?.draftId) throw Error("opinion_draft_required");
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_preview", { input: { candidateId: base.candidateId, draftId: base.draftId } }, decodeOpinionPreview);
    setPreview(value); setWorkspace((old) => old ? { ...old, round: value.round, draftId: value.draftId, previewHash: value.previewHash, availableMatrices: value.availableMatrices, availableAdoptions: value.availableAdoptions, availableReproductions: value.availableReproductions, reproductionStatuses: value.reproductionStatuses, pendingRevisionLinks: value.pendingRevisionLinks, invalidations: value.invalidations } : old);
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
    const scope = [...new Set(responses.filter((response) => response.selected).flatMap((response) => response.itemIds))];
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
  const reviewReplyBasis = async (response: OpinionResponseDto, requestedReason?: string) => {
    if (!workspace?.draftId || !response.selected || editorDirty) throw Error("save_selected_reply_before_basis_review");
    const reason = requestedReason?.trim() ?? replyBasisReviewReasons[response.id]?.trim() ?? "";
    if (!reason) throw Error("opinion_response_basis_review_reason_required");
    const body = { candidateId: workspace.candidateId, draftId: workspace.draftId, responseId: response.id, reason };
    const requestKey = `reply-basis-review:${response.id}`, key = JSON.stringify(body);
    if (actionRequests.current[requestKey]?.key !== key) actionRequests.current[requestKey] = { key, id: crypto.randomUUID() };
    const input = buildOpinionResponseBasisReviewInput({ ...body, requestId: actionRequests.current[requestKey].id });
    const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_review_response_basis", { input }, decodeOpinionWorkspace);
    clearActionRequest(requestKey);
    setWorkspace(updated); setItems(updated.round.items); setUnprocessed(updated.round.unprocessed); setResponses(updated.round.responses);
    setEditorDirty(false); setPreview(undefined); setReplyBasisReviewReasons((current) => { const next = { ...current }; Reflect.deleteProperty(next, response.id); return next; });
    return updated;
  };
  const reviewFocusedReplyBasis = async (response: OpinionResponseDto, reason: string, itemId: string) => {
    const updated = await reviewReplyBasis(response, reason);
    if (!updated.draftId || !updated.round.responses.some(row => row.id === response.id && row.itemIds.includes(itemId))) throw Error("opinion_follow_up_item_missing");
    setAutoPrepare({ itemId, responseId: response.id, draftId: updated.draftId, request: ++prepareRequest.current });
  };
  const prepareFocusedReply = async (draftId: string, responseId: string, itemId: string,
    matrix: { artifactId: string; revisionId: string; receiptId: string }, reason: string) => {
    if (workspace?.draftId !== draftId || editorDirty || authorPending.current.size) throw Error("stale_revision");
    const response = workspace.round.responses.find(row => row.id === responseId && row.itemIds.includes(itemId));
    if (!response) throw Error("opinion_follow_up_item_missing");
    const body = { candidateId: workspace.candidateId, draftId, responseId,
      matrix: { artifactId: matrix.artifactId, revisionId: matrix.revisionId, receiptId: matrix.receiptId },
      scope: [...response.itemIds], reason }, key = JSON.stringify(body), action = `replies:${responseId}`;
    if (actionRequests.current[action]?.key !== key) actionRequests.current[action] = { key, id: crypto.randomUUID() };
    const review = await researchRoomApi.kernel(projectId, "workflow_opinions_prepare_replies", { input: { ...body, requestId: actionRequests.current[action].id } }, decodeReview);
    const candidateId = opinionReviewCandidate(review);
    if (!candidateId) throw Error("opinion_review_candidate_missing");
    clearActionRequest(action);
    onReview(review, { roundCandidateId: workspace.roundCandidateId, itemId, responseId, draftId,
      reviewId: review.id, candidateId, matrixRevisionId: matrix.revisionId });
  };
  const resumeFocusedReply = async (pending: OpinionPendingReplyReviewDto, responseId: string, itemId: string) => {
    if (!workspace || !pending.itemIds.includes(itemId) || !pending.responseIds.includes(responseId) ||
      pending.roundId !== workspace.round.roundId || !pending.canContinue || !onResumeReplyReview) throw Error("opinion_review_conflict");
    await onResumeReplyReview({ roundCandidateId: workspace.roundCandidateId, itemId, responseId, draftId: pending.draftId,
      reviewId: pending.reviewId, candidateId: pending.candidateId, matrixRevisionId: pending.matrix.revisionId });
  };
  const exportText = (filename: string, text: string, mime: string) => {
    const blob = new Blob([text], { type: `${mime};charset=utf-8` }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url; anchor.download = filename; anchor.click(); window.setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
  };
  const exportMatrix = async (format: "markdown" | "json") => {
    if (!preview) throw Error("opinion_draft_required");
    const text = await prepareOpinionMatrixExport(preview, format, async () => {
      const fresh = await researchRoomApi.kernel(projectId, "workflow_opinions_preview", { input: { candidateId: preview.candidateId, draftId: preview.draftId } }, decodeOpinionPreview);
      setPreview(fresh);
      setWorkspace((old) => old?.candidateId === fresh.candidateId && old.draftId === fresh.draftId
        ? { ...old, round: fresh.round, previewHash: fresh.previewHash, availableMatrices: fresh.availableMatrices, availableAdoptions: fresh.availableAdoptions, availableReproductions: fresh.availableReproductions, reproductionStatuses: fresh.reproductionStatuses, pendingRevisionLinks: fresh.pendingRevisionLinks, invalidations: fresh.invalidations }
        : old);
      return fresh;
    });
    exportText(format === "markdown" ? "意见处置矩阵.md" : "意见处置矩阵.json", text, format === "markdown" ? "text/markdown" : "application/json");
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
    setAdditionalRevisionEdits([]); setAdditionalRevisionItemIds([]); setAdditionalRevisionReason(""); setAdditionalRevisionOwnerItemId(undefined);
    setRevisionDirty(false); setRevisionReason("");
  };
  const startAdditionalRevisionEdit = async (item: OpinionItemDto) => {
    if (!revisionPreview || !workspace?.round.manuscript.structured || item.target.status !== "confirmed" || !item.target.structured || !["adopt", "partial"].includes(item.disposition.kind)) throw Error("additional_opinion_revision_target_required");
    setAdditionalRevisionItemIds([item.id]); setAdditionalRevisionReason(""); setTargetReanchorItemId(undefined);
    setTargetEditItemId(item.id);
    setAdditionalRevisionOwnerItemId(item.id);
    try {
      await loadStructuredTarget(false, item.id, item.target.structured);
      clearTargetSelection(item.id);
    } catch (error) {
      setTargetEditItemId(undefined); setTargetStructuredRead(undefined); setAdditionalRevisionOwnerItemId(undefined);
      setAdditionalRevisionItemIds([]); setAdditionalRevisionReason(""); clearTargetSelection(item.id);
      throw error;
    }
  };
  const saveRevision = async () => {
    if (!workspace?.draftId || !revisionPreview) throw Error("revision_preview_missing");
    const body = buildOpinionRevisionSaveInput(workspace.candidateId, workspace.draftId, revisionPreview.draftId, revisionPreview.edits, revisionText, additionalRevisionEdits), key = JSON.stringify(body);
    if (actionRequests.current.revision?.key !== key) actionRequests.current.revision = { key, id: crypto.randomUUID() };
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_revision_save", { input: { ...body, requestId: actionRequests.current.revision.id } }, decodeOpinionRevisionPreview);
    clearActionRequest("revision");
    setRevisionPreview(value);
    setRevisionText(Object.fromEntries(value.edits.map((edit) => [edit.id, edit.replacement])));
    setAdditionalRevisionEdits([]); setAdditionalRevisionItemIds([]); setAdditionalRevisionReason(""); setAdditionalRevisionOwnerItemId(undefined);
    setRevisionDirty(false);
  };
  const addAdditionalRevisionEdit = (ownerItem: OpinionItemDto) => {
    const read = targetStructuredRead, selection = targetSelections[ownerItem.id], adoption = read?.adoption;
    const ownerBinding = ownerItem.target.structured;
    const readBinding = read && adoption ? { manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, receiptId: adoption.receiptId } : undefined;
    const itemIds = [...new Set(additionalRevisionItemIds.filter((id) => items.some((item) => item.id === id && item.target.status === "confirmed" && item.target.structured && readBinding && sameOpinionManuscriptBinding(item.target.structured, readBinding) && ["adopt", "partial"].includes(item.disposition.kind))))];
    if (!workspace?.round.manuscript.structured || !ownerBinding || !read || !adoption || !readBinding || !sameOpinionManuscriptBinding(ownerBinding, readBinding) || !selection || selection.end > targetStructuredText.length || selection.quote !== targetStructuredText.slice(selection.start, selection.end) || !itemIds.length || !additionalRevisionReason.trim()) throw Error("additional_opinion_revision_target_required");
    const id = `opn_edit_${crypto.randomUUID().replaceAll("-", "")}`;
    const structured = {
      manuscriptId: read.manuscript.manuscriptId,
      draftId: read.manuscript.draftId,
      artifactId: adoption.artifactId,
      revisionId: adoption.revisionId,
      receiptId: adoption.receiptId,
      sectionId: targetStructuredSectionId,
      blockId: targetStructuredBlockId,
      field: targetStructuredField,
      ...(targetStructuredField === "tableCell" ? { cell: targetStructuredCell } : {}),
    } as NonNullable<OpinionRevisionEditDto["structured"]>;
    const edit: OpinionRevisionEditDto = { id, itemIds, selected: true, replacement: selection.quote, original: selection.quote, start: selection.start, end: selection.end, reason: additionalRevisionReason.trim(), structured };
    setAdditionalRevisionEdits((current) => [...current, edit]);
    setRevisionText((current) => ({ ...current, [id]: selection.quote }));
    setRevisionDirty(true);
    clearTargetSelection(ownerItem.id); setTargetEditItemId(undefined); setTargetStructuredRead(undefined); setAdditionalRevisionItemIds([]); setAdditionalRevisionReason(""); setAdditionalRevisionOwnerItemId(undefined);
  };
  const updateRevisionEdit = (editId: string, patch: Partial<OpinionRevisionEditDto>) => {
    setRevisionPreview((current) => current ? { ...current, edits: current.edits.map((edit) => edit.id === editId ? { ...edit, ...patch } : edit) } : current);
    setAdditionalRevisionEdits((current) => current.map((edit) => edit.id === editId ? { ...edit, ...patch } : edit));
    setRevisionDirty(true);
  };
  const reanchorTarget = async (item: OpinionItemDto) => {
    if (!workspace?.draftId || editorDirty || revisionDirty) throw Error("save_opinion_draft_before_target_review");
    if (item.target.status !== "confirmed" || targetReanchorItemId !== item.id) throw Error("opinion_target_review_not_selected");
    if (item.target.structured) {
      const read = targetStructuredRead, selected = targetSelections[item.id], reason = targetReanchorReasons[item.id]?.trim();
      const choice = structuredChoices.find((entry) => entry.manuscriptId === item.target.structured?.manuscriptId && entry.current);
      if (!read?.adoption || choice?.manuscriptId !== read.manuscript.manuscriptId || choice.draftId !== read.manuscript.draftId || choice.artifactId !== read.adoption.artifactId || choice.revisionId !== read.adoption.revisionId || choice.receiptId !== read.adoption.receiptId || !selected || !reason || selected.quote !== targetStructuredText.slice(selected.start, selected.end) || selected.end > targetStructuredText.length) throw Error("opinion_target_review_fields_required");
      const body = buildOpinionTargetReanchorInput(workspace.candidateId, workspace.draftId, item.id, {
        artifactId: read.adoption.artifactId,
        revisionId: read.adoption.revisionId,
        start: selected.start,
        end: selected.end,
        quote: selected.quote,
        structured: {
          manuscriptId: read.manuscript.manuscriptId,
          draftId: read.manuscript.draftId,
          artifactId: read.adoption.artifactId,
          revisionId: read.adoption.revisionId,
          receiptId: read.adoption.receiptId,
          sectionId: targetStructuredSectionId,
          blockId: targetStructuredBlockId,
          field: targetStructuredField,
          ...(targetStructuredField === "tableCell" ? { cell: targetStructuredCell } : {}),
        },
      }, reason), requestKey = `targetReanchor:${item.id}`;
      if (actionRequests.current[requestKey]?.key !== JSON.stringify(body)) actionRequests.current[requestKey] = { key: JSON.stringify(body), id: crypto.randomUUID() };
      const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_target_reanchor", { input: { ...body, requestId: actionRequests.current[requestKey].id } }, decodeOpinionWorkspace);
      clearActionRequest(requestKey);
      setWorkspace(updated); setItems(updated.round.items); setUnprocessed(updated.round.unprocessed); setResponses(updated.round.responses); setEditorDirty(false); setPreview(undefined); saveRequest.current = null;
      setTargetReanchorItemId(undefined); setTargetEditItemId(undefined); setTargetReanchorReasons((current) => { const next = { ...current }; Reflect.deleteProperty(next, item.id); return next; });
      clearTargetSelection(item.id); setTargetStructuredRead(undefined);
      return;
    }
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
    setTargetReanchorItemId(undefined); setTargetEditItemId(undefined); setTargetReanchorReasons((current) => { const next = { ...current }; Reflect.deleteProperty(next, item.id); return next; });
    clearTargetSelection(item.id); setTargetSource(undefined); setTargetFragmentId("");
  };
  const prepareRevision = async () => {
    const revision = revisionPreview;
    if (!workspace || !revision?.draftId || !revision.previewHash) throw Error("revision_preview_missing");
    const body = {
      candidateId: workspace.candidateId,
      opinionDraftId: workspace.draftId,
      revisionDraftId: revision.draftId,
      itemIds: [...new Set(revision.edits.flatMap((edit) => edit.itemIds))],
      previewHash: revision.previewHash,
      reason: revisionReason,
    }, key = JSON.stringify(body);
    if (actionRequests.current.revisionPrepare?.key !== key) actionRequests.current.revisionPrepare = { key, id: crypto.randomUUID() };
    const review = await researchRoomApi.kernel(projectId, "workflow_opinions_revision_prepare", { input: { ...body, requestId: actionRequests.current.revisionPrepare.id } }, decodeReview);
    clearActionRequest("revisionPrepare");
    onReview(review);
  };
  const loadReplyContextPreview = async (kind: OpinionContextTaskKind) => {
    if (!workspace) throw Error("opinion_round_missing");
    setReplyContextLoading(true);
    setReplyContextPreview(undefined);
    setReplyContextConfirmed(false);
    try {
      const reads: Record<string, ManuscriptReadDto> = {};
      const adoptedTargets: OpinionReplyContextPreview["adoptedTargets"] = {};
      const currentChoices: OpinionReplyContextPreview["currentChoices"] = {};
      if (kind === "opinion_reply" && scopedAuthorBasis.length) {
        const author = await researchRoomApi.kernel(projectId, "workflow_opinions_reply_context_preview", { input: authorReplySelection() }, decodeOpinionAuthorTaskPreview);
        setReplyContextPreview({ kind, fingerprint: contextFingerprintFor(kind), reads, currentChoices, adoptedTargets, author });
        return;
      }
      const targetItems = contextItemsFor(kind);
      const needsStructuredChoices = targetItems.some((item) => Boolean(item.target.structured) || item.changes.some((change) => (change.structuredTargets?.length ?? 0) > 0));
      const choices = needsStructuredChoices ? await readAdoptedStructuredManuscripts() : structuredChoices;
      const readManuscriptChoice = async (choice: OpinionStructuredManuscriptChoiceDto) => {
        const key = structuredManuscriptKey(choice);
        const existing = reads[key];
        if (existing) return existing;
        const read = await researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId: choice.manuscriptId, draftId: choice.draftId } }, decodeManuscriptRead);
        if (!read.adoption || read.manuscript.manuscriptId !== choice.manuscriptId || read.manuscript.draftId !== choice.draftId || read.adoption.artifactId !== choice.artifactId || read.adoption.revisionId !== choice.revisionId || read.adoption.receiptId !== choice.receiptId) throw Error("opinion_reply_context_manuscript_binding_changed");
        reads[key] = read;
        return read;
      };
      for (const item of targetItems) {
        const target = item.target;
        if (target.status === "confirmed" && target.structured) {
          const path = target.structured;
          const key = structuredManuscriptKey(path);
          const read = await researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId: path.manuscriptId, draftId: path.draftId } }, decodeManuscriptRead);
          const adoption = read.adoption;
          if (!adoption || read.manuscript.manuscriptId !== path.manuscriptId || read.manuscript.draftId !== path.draftId || adoption.artifactId !== path.artifactId || adoption.revisionId !== path.revisionId || adoption.receiptId !== path.receiptId) throw Error("opinion_reply_context_manuscript_binding_changed");
          if (target.start === undefined || target.end === undefined || target.quote === undefined) throw Error("opinion_reply_context_target_incomplete");
          const fieldValue = structuredTargetValue(read, path.sectionId, path.blockId, path.field, path.cell ?? { row: 0, column: 0 });
          if (target.end > fieldValue.length || fieldValue.slice(target.start, target.end) !== target.quote) throw Error("opinion_reply_context_target_changed");
          reads[key] = read;
          const currentChoice = choices.find((choice) => choice.manuscriptId === path.manuscriptId && choice.current);
          if (currentChoice) {
            currentChoices[path.manuscriptId] = currentChoice;
            await readManuscriptChoice(currentChoice);
          }
        }
        if (kind !== "opinion_reply") continue;
        for (const change of item.changes) {
          const targets = change.structuredTargets?.filter((entry) => entry.itemIds.includes(item.id)) ?? [];
          if (!targets.length) continue;
          if (!change.newRevisionId || !change.receiptId || new Set(targets.map((entry) => entry.manuscriptId)).size !== 1) throw Error("opinion_reply_context_change_binding_missing");
          const manuscriptId = targets[0]?.manuscriptId;
          if (!manuscriptId) throw Error("opinion_reply_context_change_binding_missing");
          const choice = choices.find((entry) => entry.manuscriptId === manuscriptId && entry.artifactId === change.artifactId && entry.revisionId === change.newRevisionId && entry.receiptId === change.receiptId);
          if (!choice) throw Error("opinion_reply_context_adopted_change_unavailable");
          const read = await readManuscriptChoice(choice);
          for (const changedTarget of targets) {
            const afterValue = structuredTargetValue(read, changedTarget.sectionId, changedTarget.blockId, changedTarget.field, changedTarget.cell ?? { row: 0, column: 0 });
            if (changedTarget.afterEnd > afterValue.length || afterValue.slice(changedTarget.afterStart, changedTarget.afterEnd) !== changedTarget.after) throw Error("opinion_reply_context_adopted_target_changed");
          }
          const previous = adoptedTargets[change.id];
          adoptedTargets[change.id] = { choice, read, targets: [...new Map([...(previous?.targets ?? []), ...targets].map((target) => [target.editId, target])).values()] };
        }
      }
      setReplyContextPreview({ kind, fingerprint: contextFingerprintFor(kind), reads, currentChoices, adoptedTargets });
    } finally {
      setReplyContextLoading(false);
    }
  };
  const createOpinionTask = async (kind: "opinion_decompose" | "opinion_reply") => {
    if (!workspace || executionHost !== "pi-cli" || !managedPi) throw Error("managed_pi_required");
    if (designStepPrefill && kind !== "opinion_decompose") throw Error("design_opinion_scope_changed");
    if (!replyContextConfirmed || !replyContextReady || replyContextPreview.kind !== kind) throw Error("opinion_context_preview_required");
    const selectedItemIds = kind === "opinion_decompose"
      ? [...new Set(items.filter((item) => selectedCommentIds.includes(item.commentId)).map((item) => item.id))]
      : [...new Set(responses.filter((response) => response.selected).flatMap((response) => response.itemIds))];
    if (kind === "opinion_decompose" ? !selectedCommentIds.length : !selectedItemIds.length) throw Error("opinion_scope_required");
    const inputAction = kind === "opinion_decompose" ? "workflow_opinions_decompose_input" : "workflow_opinions_reply_input";
    const selectedResults = kind === "opinion_reply" ? [...new Map(selectedItemIds.flatMap((id) => items.find((item) => item.id === id)?.resultRefs ?? []).map((ref) => [`${ref.runId}:${ref.jobAttemptId}:${ref.output.candidateId}`, ref])).values()] : [];
    const evidenceRefs = kind === "opinion_reply" ? [...new Map(selectedItemIds.flatMap((id) => items.find((item) => item.id === id)?.evidenceRefs ?? []).map((ref) => [`${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`, ref])).values()] : [];
    const input = kind === "opinion_decompose"
      ? { candidateId: workspace.candidateId, draftId: workspace.draftId, commentIds: selectedCommentIds, outbound: true }
      : replyContextPreview.author
        ? { ...authorReplySelection(), previewHash: replyContextPreview.author.previewHash, outbound: true }
        : { candidateId: workspace.candidateId, draftId: workspace.draftId, matrix: chosenMatrix ? { artifactId: chosenMatrix.artifactId, revisionId: chosenMatrix.revisionId, receiptId: chosenMatrix.receiptId } : undefined, scope: selectedItemIds, evidenceRefs, selectedResults, outbound: true };
    if (replyContextPreview.author) setReplyContextConfirmed(false);
    const prepared = await researchRoomApi.kernel(projectId, inputAction, { input }, decodeLocalJson) as unknown as OpinionRunInput;
    if (!isPlainRecord(prepared) || !isPlainRecord(prepared.workflow) || !Array.isArray(prepared.materials) || (prepared.goal !== undefined && typeof prepared.goal !== "string")) throw Error("invalid_opinions_projection");
    const createBody = {
      goal: designStepPrefill?.prefill.goal ?? prepared.goal ?? (kind === "opinion_decompose" ? "Propose a source-linked breakdown of the selected author opinion comments." : "Draft source-grounded, point-by-point author responses to the selected opinions."),
      hostProduct: "pi-cli",
      managedPi,
      materials: prepared.materials,
      workflow: prepared.workflow,
      ...(designStepPrefill ? { context: designStepPrefill.prefill.context, designOrigin: designStepPrefill.origin } : {}),
      budget: { requests: 24, tools: 60, outputTokens: 4096, candidateBytes: 2_097_152, concurrency: 1 },
    };
    const key = JSON.stringify(createBody);
    if (taskCreateRequest.current?.key !== key) taskCreateRequest.current = { key, id: crypto.randomUUID(), validUntil: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() };
    const run = await researchRoomApi.kernel(projectId, "agent_create", { input: {
      ...createBody,
      requestId: designStepPrefill?.requestId ?? taskCreateRequest.current.id,
      validUntil: taskCreateRequest.current.validUntil,
    } }, (value) => value as AgentRunDto);
    taskCreateRequest.current = null;
    if (replyContextPreview.author) {
      setSelectedAuthorBasisIds([]);
      setReplyContextPreview(undefined);
    }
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
  const renderReproductionEvidence = (item: OpinionItemDto, ref: OpinionReproductionRefDto) => {
    const state = workspace?.reproductionStatuses?.find((row) => row.itemId === item.id && row.reportId === ref.reportId && row.targetId === ref.targetId);
    const reasonText = (reason: string) => ({
      reproduction_target_or_conditions_changed: say("目标定义、比较规则或分析条件已变化", "Target definition, comparison rule or analysis conditions changed"),
      reproduction_comparison_or_execution_changed: say("相关比较结果或执行来源已变化", "The relevant comparison or execution source changed"),
      reproduction_source_changed: say("论文或分析输入材料已变化", "The paper or analysis input material changed"),
      reproduction_target_source_changed: say("论文目标的来源材料已变化", "The target's paper source changed"),
      reproduction_model_source_changed: say("论文模型条件的来源原文已变化", "The paper passage describing model conditions changed"),
      reproduction_analysis_input_changed: say("分析输入材料已变化", "The analysis input material changed"),
      reproduction_source_unverifiable: say("原报告、回执、合同或运行来源无法核验", "The original report, receipt, contract or execution source cannot be verified"),
      target_material_missing: say("缺少目标来源或所需资料", "Target source or required material is missing"),
      verified_result_unavailable: say("没有可核验的实际结果", "No verified actual result is available"),
      result_not_available: say("实际数值缺失或不可估计", "Actual value is missing or not estimable"),
      insufficient_sample: say("有效样本不足", "Insufficient valid sample"),
      both_zero_variance: say("两组样本方差均为零", "Both sample variances are zero"),
      numerical_failure: say("数值无法可靠估计", "Numerical estimation failed"),
      contrast_direction_or_groups_unconfirmed: say("对比方向或组别不一致，待确认", "Contrast direction or groups do not match; confirmation required"),
      reported_method_mismatch_or_unknown: say("论文方法不同或未知", "Paper method differs or is unknown"),
      reported_test_tail_mismatch_or_unknown: say("论文检验方向不同或未知", "Paper test tails differ or are unknown"),
      reported_confidence_mismatch_or_unknown: say("论文置信水平不同或未知", "Paper confidence level differs or is unknown"),
    } as Record<string, string>)[reason] ?? reason;
    const stateText = state?.status === "current" ? say("当前依据可核验", "Current basis verified") :
      state?.status === "historical" ? say("历史快照仍可核验", "Historical snapshot remains verifiable") :
      state?.status === "needs_review" ? say("相关新版本需复核", "Relevant newer version needs review") :
      state?.status === "unverifiable" ? say("来源无法核验", "Source cannot be verified") : say("等待保存与服务端核验", "Awaiting save and server verification");
    const resultText = ref.judgment === "within_tolerance" ? say("已比较且符合容差", "Compared and within tolerance") :
      ref.judgment === "outside_tolerance" ? say("已比较但存在差异", "Compared with a difference") :
      say("未形成符合判断", "No agreement judgment");
    const executionText = ({
      not_started: say("尚未开始", "Not started"),
      not_executed: say("尚未执行分析", "Analysis not executed"),
      executed_result_unselected: say("已执行，但未选择核验结果", "Executed, but no verified result selected"),
      completed: ref.sourceRef ? say("已执行，结果来源已核验", "Executed with a verified result source") : say("完成状态，未选择核验结果", "Completed status, no verified result selected"),
      partial: say("结果仅部分覆盖", "Result coverage is partial"),
      failed: say("执行失败", "Execution failed"),
      uncertain: say("执行状态不确定", "Execution uncertain"),
      failed_or_unknown: say("执行失败或状态未知", "Execution failed or unknown"),
    } as Record<string, string>)[ref.executionStatus] ?? ref.executionStatus;
    const conditionText = (state: string) => ({ matched: say("已核对", "Matched"), mismatch: say("不一致", "Mismatch"), unproven: say("未证明", "Unproven"), not_required: say("本指标不要求", "Not required for this metric") } as Record<string, string>)[state] ?? state;
    const valueStatus = ref.ols && ({ available: say("可用", "Available"), not_in_model: say("未纳入模型", "Not in model"), not_estimable: say("不可估计", "Not estimable"), probability_underflow: say("概率下溢", "Probability underflow"), representation_unavailable: say("数值表示不可用", "Numeric representation unavailable"), missing_result: say("缺少结果", "Result missing"), not_executed: say("尚未执行", "Not executed") } as Record<string, string>)[ref.ols.valueStatus];
    const actualValue = ref.ols?.valueStatus === "probability_underflow" && ref.ols.log10Probability !== null
      ? `10^(${ref.ols.log10Probability})` : ref.actual ?? say("未知", "Unknown");
    return <article key={reproductionRefKey(ref)} className="opinion-response-basis-item" data-testid="opinion-reproduction-evidence">
      <strong>{ref.metric} · {ref.targetId}</strong>
      <p>{say("报告", "Report")}: {ref.reportId} · {ref.artifactId} / {ref.revisionId} · {say("采纳回执", "Adoption receipt")}: {ref.receiptId}</p>
      <p>{say("合同", "Contract")}: {ref.contractId} · {ref.timing === "post_hoc" ? say("事后对照", "Post-hoc comparison") : say("事前设定", "Prospective setup")}</p>
      <p>{say("执行与结果状态", "Execution and result status")}: {executionText} · Run {ref.runId ?? say("未创建", "not created")}</p>
      <p>{ref.sourceRef ? `${say("已核验实际分析来源", "Verified actual analysis source")}: ${ref.sourceRef.sourceKind} · ${ref.sourceRef.jobAttemptId} · ${ref.sourceRef.output.name} · ${ref.sourceRef.output.digest}` : say("尚无可核验的实际分析结果来源", "No verified actual analysis source is available")}</p>
      <p>{say("论文原文", "Reported text")}: {ref.reportedText || say("未提供", "Not provided")} · {say("实际值", "Actual value")}: {actualValue} · {say("单位", "Unit")}: {ref.unit ?? say("未知", "Unknown")}</p>
      {ref.ols && <>
        <p>{say("模型与变量项", "Model and term")}: {ref.ols.modelId ?? say("尚无实际模型", "No executed model")} · {ref.ols.termId ?? say("模型级指标或未映射", "Model-level or unmapped")} · {ref.ols.metric ?? say("未映射", "Unmapped")} · {valueStatus}</p>
        <p>{say("数值比较", "Numeric comparison")}: {ref.ols.numericJudgment} · {say("方法和样本条件", "Method and sample conditions")}: {say("模型身份", "Identity")} {conditionText(ref.ols.conditions.identity)}; {say("模型", "Model")} {conditionText(ref.ols.conditions.model)}; {say("变量", "Variables")} {conditionText(ref.ols.conditions.variables)}; {say("单位", "Units")} {conditionText(ref.ols.conditions.units)}; {say("样本", "Sample")} {conditionText(ref.ols.conditions.sample)}; {say("推断", "Inference")} {conditionText(ref.ols.conditions.inference)}</p>
      </>}
      <p>{say("比较结果", "Comparison")}: {resultText} · {ref.judgment}</p>
      {(ref.comparisonReason !== null || ref.undefinedReason !== null || ref.missing.length > 0) && <p>{say("原因与缺失资料", "Reasons and missing materials")}: {[ref.comparisonReason, ref.undefinedReason, ...ref.missing].filter((reason): reason is string => Boolean(reason)).map(reasonText).join("; ")}</p>}
      <p role={state?.status === "needs_review" || state?.status === "unverifiable" ? "alert" : undefined}>{stateText}{state?.reasons.length ? ` · ${state.reasons.map(reasonText).join("; ")}` : ""}</p>
      <details><summary>{say("查看比较规则、方向与实际来源", "Inspect comparison rule, direction and execution source")}</summary><pre tabIndex={0}>{JSON.stringify({ rule: ref.rule, mapping: ref.mappingSummary, scope: ref.scope, precision: ref.precision, rawActual: ref.rawActual, absoluteDifference: ref.absoluteDifference, relativeDifference: ref.relativeDifference, sourceRef: ref.sourceRef }, null, 2)}</pre></details>
    </article>;
  };
  const acceptAuthorWorkspace = (value: OpinionWorkspaceDto) => {
    setWorkspace(value); setItems(value.round.items); setUnprocessed(value.round.unprocessed); setResponses(value.round.responses);
    setEditorDirty(false); setPreview(undefined); saveRequest.current = null; setReplyContextPreview(undefined); setReplyContextConfirmed(false);
    setReplySelections({});
  };
  const captureReplySelection = (response: OpinionResponseDto, element: HTMLTextAreaElement) => {
    const selection = replyTextSelection(response.text, element);
    setReplySelections(old => {
      const next = { ...old };
      if (selection) next[response.id] = selection;
      else Reflect.deleteProperty(next, response.id);
      return next;
    });
  };
  const renderItem = (item: OpinionItemDto, index: number) => {
    const comment = workspace?.round.comments.find((entry) => entry.id === item.commentId);
    const followUpManuscript = workspace?.round.manuscript.structured;
    const currentMaterialTargetChoice = item.target.status === "confirmed" && !item.target.structured
      ? textChoices.find((choice) => choice.artifactId === item.target.artifactId && choice.current && choice.revisionId !== item.target.revisionId)
      : undefined;
    const currentStructuredTargetChoice = item.target.status === "confirmed" && item.target.structured
      ? structuredChoices.find((choice) => choice.manuscriptId === item.target.structured?.manuscriptId && choice.current)
      : undefined;
    const currentTargetRevision = currentStructuredTargetChoice?.revisionId ?? currentMaterialTargetChoice?.revisionId;
    const targetRevisionChanged = item.target.status === "confirmed" && Boolean(currentTargetRevision && currentTargetRevision !== item.target.revisionId);
    const targetHistory = workspace?.round.targetReviews.filter((review) => review.itemId === item.id) ?? [];
    return <article className="opinion-item" key={item.id}>
      <fieldset disabled={busy || readOnly}>
        <legend>
          <label><input type="checkbox" checked={selectedItems.includes(item.id)} onChange={(event) => { setSelectedItems((old) => event.target.checked ? [...old, item.id] : old.filter((id) => id !== item.id)); }} />
            {say("选择此处理项", "Select this issue")} {index + 1} · {item.id}</label>
        </legend>
        {comment && <div className="opinion-original"><strong>{say("原意见（原文保留）", "Original comment (preserved)")}{comment.sourceStatus === "superseded" ? ` · ${say("历史版本", "historical version")}` : ""}</strong><blockquote>{comment.text}</blockquote><p>{say("作者", "Author")}: {comment.author ?? say("未知", "Unknown")} · {say("日期", "Date")}: {comment.date ?? say("未知", "Unknown")}</p><p>{comment.sourceRef ? `${comment.sourceRef.artifactId} / ${comment.sourceRef.revisionId} / ${comment.sourceRef.fragmentId} · UTF-16 ${comment.start}–${comment.end}` : comment.origin ? `${say("Word 文件自报批注", "Word file-reported comment")} ${comment.origin.commentId} · ${comment.origin.fileDigest} · ${comment.origin.snapshotId} · ${say("映射", "mapping")}: ${comment.origin.mapping.status}` : say("来源未定位", "Source not located")}{comment.supersededBy ? ` · ${say("后继意见", "superseded by")}: ${comment.supersededBy}` : ""}</p>{comment.origin && <details><summary>{say("Word 批注来源、外部原文与线程状态", "Word comment source, external quote and thread status")}</summary><p>{say("被批注的外部原文", "Quoted external text")}: {comment.origin.externalQuote}</p><p>{say("映射候选", "Mapping candidate")}: {comment.origin.mapping.sectionId ?? "—"} / {comment.origin.mapping.blockId ?? "—"} / {comment.origin.mapping.field ?? "—"}{comment.origin.mapping.cell ? ` · ${comment.origin.mapping.cell.row + 1}, ${comment.origin.mapping.cell.column + 1}` : ""}{comment.origin.mapping.start !== undefined && comment.origin.mapping.end !== undefined ? ` · UTF-16 ${comment.origin.mapping.start}–${comment.origin.mapping.end}` : ""}{comment.origin.mapping.quote ? ` · “${comment.origin.mapping.quote}”` : ""}</p><p>{say("文件自报作者／日期；身份未认证。外部解决状态不表示本地已处理。", "File-reported author/date; identity is unverified. External resolved state does not mean locally processed.")}: {comment.origin.reportedAuthor?.author ?? comment.origin.reportedAuthor?.initials ?? say("未知", "unknown")} · {comment.origin.reportedDate ?? say("未知", "unknown")} · {comment.origin.externalState.resolved === null ? say("外部状态未知", "External state unknown") : comment.origin.externalState.resolved ? say("Word 标为已解决", "Word marks resolved") : say("Word 未标为已解决", "Word does not mark resolved")}</p>{comment.origin.externalState.replies.length > 0 && <ol>{comment.origin.externalState.replies.map((reply) => <li key={reply.commentId}><blockquote>{reply.text}</blockquote><small>{reply.commentId} · {reply.parentCommentId ?? say("父批注未知", "parent unknown")} · {reply.reportedAuthor?.author ?? reply.reportedAuthor?.initials ?? say("作者未知", "author unknown")} · {reply.reportedDate ?? say("日期未知", "date unknown")}</small></li>)}</ol>}{comment.origin.externalState.unsupportedParts.length > 0 && <ul>{comment.origin.externalState.unsupportedParts.map((part) => <li key={part}>{part}</li>)}</ul>}</details>}</div>}
        {!readOnly && !responses.some(response => response.itemIds.includes(item.id)) && <Button type="button" onClick={() => {
          const response = blankOpinionResponse(item.id);
          setResponses(current => current.some(row => row.itemIds.includes(item.id)) ? current : [...current, response]);
          setEditorDirty(true); setPreview(undefined);
          requestAnimationFrame(() => { document.getElementById(`opinion-reply-${response.id}`)?.focus(); });
        }}>{say("为此项撰写回复", "Write a reply to this issue")}</Button>}
        {workspace && comment?.followUp && <>
          <OpinionWordFollowUpHistory projectId={projectId} candidateId={workspace.candidateId} itemId={item.id} en={en} busy={busy} run={run} />
          <OpinionSupplementaryGroupEvidence projectId={projectId} itemId={item.id} en={en} workspace={workspace}
            busy={busy} readOnly={readOnly} editorDirty={editorDirty || revisionDirty} run={run} onSaved={acceptAuthorWorkspace} onDirtyChange={markAuthorPending} />
          {items.some(original => original.id === comment.followUp?.originalItemId && original.target.status === "confirmed" && original.target.structured?.field === "text") &&
            <OpinionWordOverallEvidence projectId={projectId} itemId={item.id} en={en} workspace={workspace}
              busy={busy} readOnly={readOnly} editorDirty={editorDirty || revisionDirty} run={run} onSaved={acceptAuthorWorkspace} onDirtyChange={markAuthorPending} />}
          {responses.some(response => response.itemIds.length === 1 && response.itemIds[0] === item.id) && <Button type="button" variant="quiet" onClick={() => {
            const response = responses.find(row => row.itemIds.length === 1 && row.itemIds[0] === item.id);
            if (response) document.getElementById(`opinion-reply-${response.id}`)?.focus();
          }}>{say("编辑此追问的回复", "Edit the reply to this follow-up")}</Button>}
        </>}
        <OpinionWordThreadStateHistory en={en} records={workspace?.round.wordThreadStates?.filter(record => record.itemId === item.id) ?? []} />
        {workspace?.draftId && followUpManuscript && comment?.origin && !comment.followUp &&
          !comment.origin.externalState.parentCommentId && comment.sourceStatus === "current" &&
          <OpinionWordFollowUp key={workspace.candidateId} projectId={projectId} candidateId={workspace.candidateId}
            draftId={workspace.draftId} itemId={item.id} manuscript={followUpManuscript} en={en} busy={busy}
            disabled={readOnly || editorDirty || revisionDirty} run={run} onImported={value => {
              const known = new Set(items.map(row => row.id));
              const added = value.round.items.filter(row => !known.has(row.id));
              acceptAuthorWorkspace(value);
              if (added.length) setSelectedItems(added.map(row => row.id));
            }} />}
        <p><strong>{say("原意见子范围", "Original opinion span")}</strong></p><blockquote>{item.sourceSpan.text}</blockquote>
        <label>{say("作者摘要（可编辑）", "Author summary (editable)")}<textarea rows={2} value={item.summary} onChange={(event) => { updateItem(item.id, { summary: event.target.value }); }} /></label>
        <label>{say("意见类型", "Opinion category")}<select value={item.category ?? ""} onChange={(event) => { updateItem(item.id, { category: (event.target.value || null) as OpinionItemDto["category"] }); }}>
          <option value="">{say("待分类", "Not classified")}</option>
          {([["clarification", "表达澄清", "Clarification"], ["evidence", "补充证据", "Additional evidence"], ["reanalyze", "重新分析", "Reanalysis"], ["method_scope", "方法／范围选择", "Method or scope choice"], ["format", "格式", "Formatting"], ["unclear", "待澄清事项", "Needs clarification"]] as const).map(([value, zh, english]) => <option key={value} value={value}>{say(zh, english)}</option>)}
        </select></label>
        <label>{say("稿件定位状态", "Manuscript location status")}<select value={item.target.status} onChange={(event) => { updateItem(item.id, { target: event.target.value === "confirmed" ? item.target : { status: event.target.value as OpinionItemDto["target"]["status"] } }); }}>
          <option value="unlocated">{say("尚未定位", "Unlocated")}</option><option value="needs_confirmation">{say("待作者确认", "Needs author confirmation")}</option><option value="confirmed">{say("已确认", "Confirmed")}</option>
        </select></label>
        {item.target.status === "needs_confirmation" && item.target.structured && <p role="status">{say("Word 映射候选；尚未由作者确认", "Word mapping candidate; not yet confirmed by the author")}: {item.target.artifactId} / {item.target.revisionId} / {targetPathLabel(item.target, en)} · UTF-16 {item.target.start}–{item.target.end} · “{item.target.quote}”</p>}
        {item.target.status === "confirmed" && <p>{item.target.artifactId} / {item.target.revisionId} / {targetPathLabel(item.target, en)} · UTF-16 {item.target.start}–{item.target.end} · “{item.target.quote}”</p>}
        {targetHistory.length > 0 && <details className="opinion-location-history"><summary>{say("此项稿件定位复核历史", "Targeted manuscript-location review history")} · {targetHistory.length}</summary><ol>{targetHistory.map((review) => { const active = item.target.status === "confirmed" && sameOpinionTarget(item.target, review.newTarget) && (choices.some((choice) => choice.artifactId === review.newTarget.artifactId && choice.revisionId === review.newTarget.revisionId && choice.current) || structuredChoices.some((choice) => choice.manuscriptId === (review.newTarget.structured?.manuscriptId ?? "") && choice.draftId === (review.newTarget.structured?.draftId ?? "") && choice.current)); return <li key={review.id}><p>{say(active ? "当前定位复核" : "历史定位复核", active ? "Current location review" : "Historical location review")} · {review.previousTarget.artifactId ?? say("未知材料", "Unknown artifact")} / {review.previousTarget.revisionId ?? say("未知版本", "Unknown revision")} / {targetPathLabel(review.previousTarget, en)} → {review.newTarget.artifactId} / {review.newTarget.revisionId} / {targetPathLabel(review.newTarget, en)} · UTF-16 {review.newTarget.start}–{review.newTarget.end}</p><blockquote>{review.newTarget.quote}</blockquote><p>{say("复核理由", "Review reason")}: {review.reason} · {say("涉及已采纳修订", "Reviewed adopted changes")}: {review.reviewedChangeIds.join(", ") || say("无", "none")}</p></li>; })}</ol></details>}
        {targetRevisionChanged && <section className="opinion-location-history" aria-label={say("稿件版本变化后的定向复核", "Targeted review after manuscript version change")}><h5>{say("稿件版本已变化", "The manuscript revision has changed")}</h5><p>{say(`此意见仍定位于旧稿 ${item.target.revisionId}。读取当前已采纳版本 ${currentTargetRevision}，检查相同结构块的新内容并说明理由；只复核此意见，其他意见与历史回执保持不变。`, `This issue still points to ${item.target.revisionId}. Read current adopted revision ${currentTargetRevision}, inspect the corresponding structure and explain the review; only this issue is reviewed, while other opinions and historical receipts remain unchanged.`)}</p><Button disabled={busy || readOnly || editorDirty || revisionDirty || !workspace?.draftId} onClick={() => void run(async () => { setTargetReanchorItemId(item.id); setTargetEditItemId(item.id); clearTargetSelection(item.id); if (item.target.structured) await loadStructuredTarget(true, item.id); else if (currentMaterialTargetChoice) await loadSource(sourceKey(currentMaterialTargetChoice.artifactId, currentMaterialTargetChoice.revisionId), "target"); })}>{say("读取当前稿件以定向复核", "Read current manuscript for targeted review")}</Button></section>}
        <Button disabled={busy || readOnly || !workspace} onClick={() => void run(async () => {
          const manuscript = workspace?.round.manuscript;
          if (!manuscript) throw Error("opinion_round_missing");
          setTargetReanchorItemId(undefined); setTargetEditItemId(item.id);
          if (manuscript.structured) await loadStructuredTarget(false, item.id);
          else await loadSource(sourceKey(manuscript.artifactId, manuscript.revisionId), "target");
        })}>{say("读取所选稿件以确认位置", "Read selected manuscript to confirm location")}</Button>
        {revisionPreview && workspace?.round.manuscript.structured && item.target.status === "confirmed" && ["adopt", "partial"].includes(item.disposition.kind) && <Button variant="quiet" disabled={busy || readOnly || Boolean(additionalRevisionOwnerItemId)} onClick={() => void run(() => startAdditionalRevisionEdit(item))}>{say("为此意见添加另一处稿件修改", "Add another manuscript edit for this issue")}</Button>}
        {targetSource && targetFragmentId && targetEditItemId === item.id && (!targetReanchorItemId || targetReanchorItemId === item.id) && <div className="opinion-location">
          <label>{say(targetReanchorItemId === item.id ? "当前稿件原文片段" : "稿件原文片段", targetReanchorItemId === item.id ? "Current manuscript source fragment" : "Manuscript source fragment")}<select aria-label={say("选择稿件片段", "Choose manuscript fragment")} value={targetFragmentId} onChange={(event) => { setTargetFragmentId(event.target.value); clearTargetSelection(item.id); }}>{targetSource.fragments.map((fragment) => <option key={fragment.id} value={fragment.id}>{fragment.id} · {fragment.locator.start}–{fragment.locator.end}</option>)}</select></label>
          <textarea rows={5} aria-label={say(targetReanchorItemId === item.id ? "当前稿件原文（拖选新定位）" : "稿件原文（拖选准确定位）", targetReanchorItemId === item.id ? "Current manuscript text (select a new location)" : "Manuscript text (select the exact location)")} value={targetText} readOnly onSelect={(event) => { captureTargetSelection(item.id, targetText, event.currentTarget); }} onMouseUp={(event) => { captureTargetSelection(item.id, targetText, event.currentTarget); }} onKeyUp={(event) => { if (event.key === "Shift") captureTargetSelection(item.id, targetText, event.currentTarget); }} />
          {targetRangeControls(item.id, targetText)}
          {targetReanchorItemId === item.id ? <><p>{say("所选位置按当前受管稿件片段校验；此操作记录作者复核，不替审稿人确认，也不清除其他回复的待复核状态。", "The selected location is checked against the current managed manuscript fragment. This records the author's review; it does not represent reviewer approval or clear other stale replies.")}</p><label>{say("重新定位理由（必填）", "Reason for re-anchoring (required)")}<textarea rows={2} value={targetReanchorReasons[item.id] ?? ""} onChange={(event) => { setTargetReanchorReasons((current) => ({ ...current, [item.id]: event.target.value })); }} /></label><Button disabled={busy || readOnly || editorDirty || revisionDirty || !workspace?.draftId || !selectionMatchesValue(targetText, targetSelections[item.id]) || !targetReanchorReasons[item.id]?.trim()} onClick={() => void run(() => reanchorTarget(item))}>{say("确认新稿位置并仅复核此项", "Confirm new location and review this item only")}</Button></> : <Button disabled={busy || readOnly || !selectionMatchesValue(targetText, targetSelections[item.id])} onClick={() => { const selected = targetSelections[item.id]; if (!selected || !selectionMatchesValue(targetText, selected)) return; updateItem(item.id, { target: { status: "confirmed", artifactId: targetSource.sourceRef?.artifactId ?? workspace?.round.manuscript.artifactId ?? "", revisionId: targetSource.sourceRef?.revisionId ?? workspace?.round.manuscript.revisionId ?? "", fragmentId: targetFragmentId, start: selected.start, end: selected.end, quote: selected.quote } }); clearTargetSelection(item.id); }}>{say("确认这段稿件位置", "Confirm this manuscript location")}</Button>}
        </div>}
        {targetStructuredRead && targetEditItemId === item.id && (!targetReanchorItemId || targetReanchorItemId === item.id) && <div className="opinion-location">
          <p>{say("内建稿件结构定位", "Built-in manuscript structure location")}: {targetStructuredRead.manuscript.title} · {targetStructuredRead.manuscript.draftId} · {targetStructuredRead.adoption?.receiptId}</p>
          <label>{say("稿件章节", "Manuscript section")}<select aria-label={say("稿件章节", "Manuscript section")} value={targetStructuredSectionId} onChange={(event) => { setTargetStructuredSectionId(event.target.value); setTargetStructuredBlockId(""); setTargetStructuredField("text"); setTargetStructuredCell({ row: 0, column: 0 }); clearTargetSelection(item.id); }}><option value="">{say("选择确切章节", "Choose an exact section")}</option>{targetStructuredRead.manuscript.sections.filter((section) => section.kind !== "references" && section.blocks.some((block) => block.kind !== "references")).map((section) => <option key={section.id} value={section.id}>{section.title} · {section.kind}</option>)}</select></label>
          <label>{say("结构块", "Structure block")}<select aria-label={say("结构块", "Structure block")} value={targetStructuredBlockId} disabled={!targetStructuredSection} onChange={(event) => { const block = targetStructuredSection?.blocks.find((entry) => entry.id === event.target.value); setTargetStructuredBlockId(block?.id ?? ""); setTargetStructuredField(block?.kind === "table" ? "tableCell" : block?.kind === "figure" ? "figureCaption" : "text"); setTargetStructuredCell({ row: 0, column: 0 }); clearTargetSelection(item.id); }}><option value="">{say("选择确切结构块", "Choose an exact structure block")}</option>{targetStructuredSection?.blocks.filter((block) => block.kind !== "references").map((block) => <option key={block.id} value={block.id}>{block.kind} · {block.id}</option>)}</select></label>
          {targetStructuredBlock && <label>{say("可编辑结构字段", "Editable structure field")}<select value={targetStructuredField} onChange={(event) => { setTargetStructuredField(event.target.value as StructuredTargetField); clearTargetSelection(item.id); }}>{targetStructuredBlock.kind === "table" ? <option value="tableCell">{say("规则表格单元格", "Rule table cell")}</option> : targetStructuredBlock.kind === "figure" ? <><option value="figureCaption">{say("图注", "Figure caption")}</option><option value="figureAuthorExplanation">{say("作者说明", "Author explanation")}</option></> : <option value="text">{say("作者正文", "Author text")}</option>}</select></label>}
          {targetStructuredBlock?.kind === "table" && targetStructuredCells.length === 0 && <p role="status">{say("此表格语法不在定点单元格支持范围内，无法确认单元格目标。", "This table syntax is outside supported exact cell targeting and cannot be confirmed.")}</p>}
          {targetStructuredField === "tableCell" && targetStructuredCells.length > 0 && <div className="opinion-meta-grid"><label>{say("表格行（含表头）", "Table row (including header)")}<select value={targetStructuredCell.row} onChange={(event) => { setTargetStructuredCell((old) => ({ ...old, row: Number(event.target.value) })); clearTargetSelection(item.id); }}>{targetStructuredCells.map((row, rowIndex) => <option key={rowIndex} value={rowIndex}>{rowIndex + 1} · {row[0] ?? ""}</option>)}</select></label><label>{say("表格列", "Table column")}<select value={targetStructuredCell.column} onChange={(event) => { setTargetStructuredCell((old) => ({ ...old, column: Number(event.target.value) })); clearTargetSelection(item.id); }}>{(targetStructuredCells[0] ?? []).map((heading, column) => <option key={column} value={column}>{column + 1} · {heading}</option>)}</select></label></div>}
          {targetStructuredBlock && <label>{say("当前结构字段原文（可拖选范围）", "Current structure field text (select an exact range)")}<textarea aria-label={say("当前结构字段原文（可拖选范围）", "Current structure field text (select an exact range)")} rows={5} value={targetStructuredText} readOnly onSelect={(event) => { captureTargetSelection(item.id, targetStructuredText, event.currentTarget); }} onMouseUp={(event) => { captureTargetSelection(item.id, targetStructuredText, event.currentTarget); }} onKeyUp={(event) => { if (event.key === "Shift") captureTargetSelection(item.id, targetStructuredText, event.currentTarget); }} /></label>}
          {targetStructuredBlock && targetRangeControls(item.id, targetStructuredText)}
          <p>{say(`定位范围（字段内 UTF-16）: ${targetSelections[item.id]?.start ?? "—"}–${targetSelections[item.id]?.end ?? "—"}`, `Location range (UTF-16 within field): ${targetSelections[item.id]?.start ?? "—"}–${targetSelections[item.id]?.end ?? "—"}`)}{targetStructuredField === "tableCell" ? ` · ${targetStructuredCell.row + 1}, ${targetStructuredCell.column + 1}` : ""}</p>
          {targetStructuredBlock && <Button variant="quiet" disabled={!targetStructuredText.length} onClick={() => { storeTargetSelection(item.id, targetStructuredText, "0", String(targetStructuredText.length)); }}>{say("使用整个字段", "Use the whole field")}</Button>}
          {targetReanchorItemId === item.id ? <>
            <p>{say("当前正式版本中的目标；此复核只更新此意见定位，不替代科学核验。", "Target in the current adopted version; this review updates only this issue's location and does not verify scientific claims.")}</p>
            <label>{say("重新定位理由（必填）", "Reason for re-anchoring (required)")}<textarea aria-label={say("重新定位理由（必填）", "Reason for re-anchoring (required)")} rows={2} value={targetReanchorReasons[item.id] ?? ""} onChange={(event) => { setTargetReanchorReasons((current) => ({ ...current, [item.id]: event.target.value })); }} /></label>
            <Button disabled={busy || readOnly || editorDirty || revisionDirty || !targetStructuredBlock || !selectionMatchesValue(targetStructuredText, targetSelections[item.id]) || !targetReanchorReasons[item.id]?.trim()} onClick={() => void run(() => reanchorTarget(item))}>{say("确认新稿位置并仅复核此项", "Confirm new location and review this item only")}</Button>
          </> : additionalRevisionOwnerItemId === item.id ? <>
            <fieldset>
              <legend>{say("明确关联到哪些意见", "Explicitly link this edit to which opinions")}</legend>
              <p>{say("共享一处修改不会自动完成其他意见；请逐项选择真实关联。", "Sharing an edit does not automatically resolve another opinion. Select each actual relationship explicitly.")}</p>
              {items.filter((candidate) => candidate.target.status === "confirmed" && candidate.target.structured && targetStructuredRead.adoption && sameOpinionManuscriptBinding(candidate.target.structured, { manuscriptId: targetStructuredRead.manuscript.manuscriptId, draftId: targetStructuredRead.manuscript.draftId, artifactId: targetStructuredRead.adoption.artifactId, revisionId: targetStructuredRead.adoption.revisionId, receiptId: targetStructuredRead.adoption.receiptId }) && ["adopt", "partial"].includes(candidate.disposition.kind)).map((candidate) => <label key={candidate.id}><input type="checkbox" checked={additionalRevisionItemIds.includes(candidate.id)} onChange={(event) => { setAdditionalRevisionItemIds((current) => event.target.checked ? [...new Set([...current, candidate.id])] : current.filter((id) => id !== candidate.id)); }} />{candidate.id} · {candidate.sourceSpan.text}</label>)}
            </fieldset>
            <label>{say("此处拟议修改理由（必填）", "Reason for this proposed edit (required)")}<textarea aria-label={say("此处拟议修改理由（必填）", "Reason for this proposed edit (required)")} rows={2} value={additionalRevisionReason} onChange={(event) => { setAdditionalRevisionReason(event.target.value); }} /></label>
            <Button disabled={busy || readOnly || !targetStructuredBlock || !selectionMatchesValue(targetStructuredText, targetSelections[item.id]) || !targetStructuredRead.adoption || additionalRevisionItemIds.length === 0 || !additionalRevisionReason.trim()} onClick={() => { void run(() => { addAdditionalRevisionEdit(item); }); }}>{say("添加此处定点修改候选", "Add this exact edit candidate")}</Button>
          </> : <Button disabled={busy || readOnly || !targetStructuredBlock || !selectionMatchesValue(targetStructuredText, targetSelections[item.id]) || !targetStructuredRead.adoption} onClick={() => { const selected = targetSelections[item.id], adoption = targetStructuredRead.adoption; if (!selected || !adoption || !selectionMatchesValue(targetStructuredText, selected)) return; updateItem(item.id, { target: { status: "confirmed", artifactId: adoption.artifactId, revisionId: adoption.revisionId, start: selected.start, end: selected.end, quote: selected.quote, structured: { manuscriptId: targetStructuredRead.manuscript.manuscriptId, draftId: targetStructuredRead.manuscript.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, receiptId: adoption.receiptId, sectionId: targetStructuredSectionId, blockId: targetStructuredBlockId, field: targetStructuredField, ...(targetStructuredField === "tableCell" ? { cell: targetStructuredCell } : {}) } } }); clearTargetSelection(item.id); setTargetEditItemId(undefined); setTargetStructuredRead(undefined); }}>{say("确认此稿件结构定位", "Confirm this manuscript structure location")}</Button>}
        </div>}
        <label>{say("作者处置", "Author disposition")}<select aria-label={say("作者处置", "Author disposition")} value={item.disposition.kind} onChange={(event) => { updateItem(item.id, { disposition: { ...item.disposition, kind: event.target.value as OpinionDispositionDto } }); }}>
          {([["pending", "待决定", "Pending"], ["adopt", "采纳", "Adopt"], ["partial", "部分采纳", "Partially adopt"], ["explain", "解释而不修改", "Explain without changing text"], ["disagree", "不同意", "Disagree"], ["not_applicable", "不适用", "Not applicable"], ["defer", "暂缓", "Defer"], ["clarify", "待澄清", "Needs clarification"]] as const).map(([value, zh, english]) => <option key={value} value={value}>{say(zh, english)}</option>)}
        </select></label>
        <label>{say("必要理由", "Reason, when needed")}<textarea rows={2} value={item.disposition.reason} onChange={(event) => { updateItem(item.id, { disposition: { ...item.disposition, reason: event.target.value } }); }} /></label>
        <p role="status">{say("实际工作状态", "Actual work status")}: {item.workStatus} · {say("处置本身不会把候选或任务标成已完成。", "A disposition alone does not mark a candidate or task as complete.")}</p>
        {item.changes.map((change) => <div key={change.id}><p>{say("修订关系", "Revision link")}: {change.artifactId} · {change.baseRevisionId} → {change.newRevisionId ?? say("尚无正式修订", "No adopted revision")} · {change.receiptId ?? say("无提交回执", "No commit receipt")}</p>{change.afterRefs?.length ? <details><summary>{say("采纳后稿件位置", "Post-adoption manuscript locations")}</summary><ul>{change.afterRefs.map((ref) => <li key={`${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`}>{ref.artifactId} / {ref.revisionId} / {ref.fragmentId} · {ref.locator.start}–{ref.locator.end}</li>)}</ul></details> : null}</div>)}
        {item.evidenceRefs.length > 0 && <details><summary>{say("关联的原始证据", "Linked source evidence")}</summary><ul>{item.evidenceRefs.map((ref) => <li key={`${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`}>{ref.artifactId} / {ref.revisionId} / {ref.fragmentId}</li>)}</ul></details>}
        {item.resultRefs.length > 0 && <details><summary>{say("关联的实际分析结果", "Linked analysis results")}</summary><ul>{item.resultRefs.map((ref, i) => <li key={`${ref.runId}:${ref.jobAttemptId}:${i}`}>{ref.sourceKind} · {ref.runId} · {ref.jobAttemptId} · {ref.output.name} · {ref.output.digest}</li>)}</ul></details>}
        <section className="opinion-reproduction-evidence" aria-label={say("复现比较项依据", "Reproduction comparison evidence")}>
          <h5>{say("复现比较项依据", "Reproduction comparison evidence")}</h5>
          <p>{say("仅可选择已正式采纳报告中的具体目标。未比较项目可以说明尚未完成，不能作为成功复现的证明。更换依据后请保存草稿并逐条复核受影响回复。", "Choose specific targets from formally adopted reports. An un-compared target can document unfinished work, but cannot prove successful reproduction. After changing a basis, save the draft and review each affected response.")}</p>
          <label>{say("选择已采纳复现报告的比较项", "Choose a comparison item from an adopted reproduction report")}
            <select aria-label={say("选择已采纳复现报告的比较项", "Choose a comparison item from an adopted reproduction report")} value={reproductionChoices[item.id] ?? ""} onChange={(event) => { setReproductionChoices((old) => ({ ...old, [item.id]: event.target.value })); }}>
              <option value="">{say("选择报告和目标", "Choose report and target")}</option>
              {(workspace?.availableReproductions ?? []).map((ref) => <option key={reproductionRefKey(ref)} value={reproductionRefKey(ref)}>{ref.metric} · {ref.targetId} · {ref.reportId} · {ref.revisionId} · {ref.judgment}</option>)}
            </select>
          </label>
          <Button disabled={!(workspace?.availableReproductions ?? []).some((ref) => reproductionRefKey(ref) === reproductionChoices[item.id] && !(item.reproductionRefs ?? []).some((selected) => reproductionRefKey(selected) === reproductionRefKey(ref)))} onClick={() => {
            const selected = workspace?.availableReproductions?.find((ref) => reproductionRefKey(ref) === reproductionChoices[item.id]);
            if (selected && !(item.reproductionRefs ?? []).some((ref) => reproductionRefKey(ref) === reproductionRefKey(selected))) updateItem(item.id, { reproductionRefs: [...(item.reproductionRefs ?? []), selected] });
          }}>{say("添加此复现比较项", "Add this reproduction comparison item")}</Button>
          {(item.reproductionRefs ?? []).map((ref) => <div key={reproductionRefKey(ref)}>{renderReproductionEvidence(item, ref)}<Button variant="quiet" onClick={() => { updateItem(item.id, { reproductionRefs: (item.reproductionRefs ?? []).filter((selected) => reproductionRefKey(selected) !== reproductionRefKey(ref)) }); }}>{say("取消关联此比较项", "Remove this comparison item")}</Button></div>)}
        </section>
        <details className="opinion-links"><summary>{say("关联真实证据、分析与研究任务", "Link actual evidence, analyses and research tasks")}</summary>
          <label>{say("选择已保存证据材料版本", "Choose a saved evidence material revision")}<select aria-label={say("选择证据材料版本", "Choose evidence material revision")} value={evidenceKey} onChange={(event) => { setEvidenceKey(event.target.value); setEvidenceSource(undefined); setEvidenceTargetItemId(item.id); }}><option value="">{say("选择材料版本", "Choose material revision")}</option>{choices.filter((choice) => choice.availability === "parsed").map((choice) => <option key={choice.key} value={choice.key}>{choice.title} · {choice.revisionId}</option>)}</select></label>
          {evidenceKey && <Button disabled={busy} onClick={() => void run(() => loadSource(evidenceKey, "evidence", item.id))}>{say("读取所选证据材料", "Read selected evidence material")}</Button>}
          {evidenceSource && <><label>{say("选择准确证据片段", "Choose exact evidence fragment")}<select value={evidenceFragmentId} onChange={(event) => { setEvidenceFragmentId(event.target.value); }}>{evidenceSource.fragments.map((fragment) => <option key={fragment.id} value={fragment.id}>{fragment.id} · {fragment.locator.start}–{fragment.locator.end}</option>)}</select></label><Button disabled={!evidenceFragmentId || evidenceTargetItemId !== item.id} onClick={() => void run(() => { addEvidence(item); })}>{say(`关联此原始证据到 ${item.id}`, `Link this source evidence to ${item.id}`)}</Button></>}
          <label>{say("选择已完成分析结果", "Choose an actual analysis result")}<select aria-label={say("选择实际分析结果", "Choose actual analysis result")} value={taskChoices[`result:${item.id}`] ?? ""} onChange={(event) => { setTaskChoices((old) => ({ ...old, [`result:${item.id}`]: event.target.value })); }}><option value="">{say("选择结果来源", "Choose result source")}</option>{resultSources.map((result) => <option key={result.sourceId} value={result.sourceId}>{result.ref.sourceKind} · {result.ref.runId} · {result.ref.output.name} · {result.status === "completed" ? say("已完成", "completed") : say("部分", "partial")}</option>)}</select></label><Button disabled={!taskChoices[`result:${item.id}`]} onClick={() => void run(() => { const sourceId = taskChoices[`result:${item.id}`]; if (sourceId) addResult(item, sourceId); })}>{say("关联此实际结果", "Link this actual result")}</Button>
          <label>{say("关联已正式采纳的 Results／文献产物", "Link a formally adopted Results / literature artifact")}<select aria-label={say("关联已正式采纳的 Results／文献产物", "Choose formally adopted Results / literature artifact")} value={adoptionChoices[item.id] ?? ""} onChange={(event) => { setAdoptionChoices((old) => ({ ...old, [item.id]: event.target.value })); }}><option value="">{say("选择服务端验证过 receipt 的产物", "Choose an artifact with a server-verified receipt")}</option>{workspace?.availableAdoptions.map((adoption) => <option key={adoptionKey(adoption)} value={adoptionKey(adoption)}>{adoption.kind} · {adoption.artifactTitle ?? choices.find((choice) => choice.artifactId === adoption.artifactId)?.title ?? adoption.artifactId} · {adoption.revisionId} · {adoption.receiptId}{adoption.active ? ` · ${say("当前", "active")}` : ` · ${say("历史", "historical")}`}</option>)}</select></label><Button disabled={busy || readOnly || editorDirty || !workspace?.draftId || !adoptionChoices[item.id]} onClick={() => { void run(() => linkAdoptedWork(item)); }}>{say("保存已采纳产物关联", "Save adopted artifact link")}</Button>
          <label>{say("关联已有研究任务", "Link an existing research task")}<select aria-label={say("关联已有研究任务", "Link existing research task")} value={taskChoices[item.id] ?? ""} onChange={(event) => { setTaskChoices((old) => ({ ...old, [item.id]: event.target.value })); }}><option value="">{say("选择已有文献、核查、分析或 Results 任务", "Choose an existing literature, checking, analysis or Results task")}</option>{runs.filter((task) => opinionTaskKind(task)).map((task) => <option key={task.id} value={task.id}>{opinionTaskKind(task)} · {task.id} · {task.status}</option>)}</select></label><Button disabled={!taskChoices[item.id]} onClick={() => { void run(() => { linkExistingTask(item); }); }}>{say("保存任务关联", "Save task link")}</Button>
          {(item.disposition.kind === "adopt" || item.disposition.kind === "partial") && <div className="opinion-prefill-actions"><strong>{say("准备已确认的研究工作（不会自动启动）", "Prepare confirmed research work (does not start automatically)")}</strong>
            {item.category === "evidence" && <Button onClick={() => { if (workspace) onTaskPrefill({ kind: "literature", itemId: item.id, roundCandidateId: workspace.roundCandidateId, question: item.summary.length > 0 ? item.summary : comment?.text ?? "", evidence: item.evidenceRefs.map((ref) => ({ artifactId: ref.artifactId, revisionId: ref.revisionId })) }); }}>{say("预填文献证据矩阵入口", "Prefill literature evidence matrix")}</Button>}
            <Button onClick={() => void run(() => prefillClaimCheck(item))}>{say("预填论断核查入口", "Prefill claim checking")}</Button>
            {item.category === "reanalyze" && <><label>{say("选择现有分析数据版本", "Choose an existing analysis data revision")}<select aria-label={say("选择再分析数据版本", "Choose reanalysis data revision")} value={taskChoices[`analysis:${item.id}`] ?? ""} onChange={(event) => { setTaskChoices((old) => ({ ...old, [`analysis:${item.id}`]: event.target.value })); }}><option value="">{say("选择受管 JSON／CSV 材料", "Choose managed JSON / CSV material")}</option>{analysisChoices.map((choice) => <option key={choice.key} value={choice.key}>{choice.title} · {choice.revisionId}</option>)}</select></label><Button disabled={!taskChoices[`analysis:${item.id}`]} onClick={() => { prefillAnalysis(item); }}>{say("预填分析计划入口", "Prefill analysis plan")}</Button></>}
            {(item.category === "reanalyze" || item.category === "evidence") && item.resultRefs.length > 0 && <Button onClick={() => { prefillResults(item); }}>{say("用所选真实结果预填 Results 入口", "Prefill Results from selected actual result")}</Button>}
          </div>}
        </details>
        {workspace && <details><summary>{say("关联已采纳的作者修改或现有证据", "Link adopted author changes or existing evidence")}</summary><OpinionAuthorChanges key={`${workspace.roundCandidateId}:${item.id}`} projectId={projectId} en={en} workspace={workspace} itemId={item.id} manuscripts={structuredChoices} onRefreshVersions={async () => { await readAdoptedStructuredManuscripts(); }} busy={busy} readOnly={readOnly} editorDirty={editorDirty || revisionDirty} run={run} onSaved={acceptAuthorWorkspace} onDirtyChange={markAuthorPending} /></details>}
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
  const selectedRoundSummary = rounds.find((row) => row.candidateId === roundChoice);
  const unresolvedStructuredConflicts = revisionPreview?.structuredPreview?.conflicts.some((conflict) => ["conflict", "ambiguous"].includes(conflict.status)) ?? false;
  const revisionEditRows = revisionPreview ? [...revisionPreview.edits, ...additionalRevisionEdits] : [];
  const invalidSelectedRevisionEdit = revisionEditRows.some((edit) => edit.selected && (
    edit.itemIds.length === 0 ||
    !edit.reason.trim() ||
    !(revisionText[edit.id] ?? edit.replacement).trim() ||
    (revisionText[edit.id] ?? edit.replacement) === edit.original
  ));
  const replyContextView = replyContextPreview && replyContextReady ? (() => {
    if (replyContextPreview.author) {
      const { items, authorBasis, excerpts } = replyContextPreview.author.context;
      return <section className="opinion-context-preview" aria-label={say("任务上下文预览", "Task context preview")}>
        <h5>{say("将提交给受管任务的已选上下文", "Selected context for the managed task")}</h5>
        {items.map(item => <article key={item.id} className="opinion-context-item">
          <blockquote>{item.text}</blockquote>
          <p>{say("作者处置与理由", "Author decision and reason")} · {item.disposition} · {item.reason || say("无", "None")}</p>
          {authorBasis.filter(basis => basis.itemId === item.id).map(basis => <section key={basis.id}>
            <h6>{authorFactLabel(basis.kind)}</h6>
            {basis.kind === "text_change" ? <>
              <p>{say("改前文字", "Before")}</p><pre tabIndex={0}>{basis.before?.text.length ? basis.before.text : say("无", "None")}</pre>
              <p>{say("改后文字", "After")}</p><pre tabIndex={0}>{basis.afterText?.text.length ? basis.afterText.text : say("无", "None")}</pre>
            </> : <>
              <p>{[basis.reference.title, basis.reference.authors.join(", "), basis.reference.year, basis.reference.doi].filter(Boolean).join(" · ") || say("书目信息缺失", "Bibliographic details unavailable")}</p>
              {basis.kind === "current_excerpt" && <>
                <p>{say("Pi 可通过工具读取的原文范围", "Source range available through the tool")} · [{basis.excerpt.start}, {basis.excerpt.end})</p>
                <pre tabIndex={0}>{excerpts[basis.id]}</pre>
              </>}
            </>}
            <p>{say("作者关联理由", "Author’s reason for linking this fact")} · {basis.reason}</p>
          </section>)}
        </article>)}
      </section>;
    }
    const kind = replyContextPreview.kind, previewItems = contextItemsFor(kind), previewComments = contextCommentsFor(kind);
    return <section className="opinion-context-preview" aria-label={say("任务上下文预览", "Task context preview")}>
      <h5>{say("将提交给受管任务的已选上下文", "Selected context for the managed task")}</h5>
      <p>{kind === "opinion_reply" ? say("此范围用于逐条回复草稿。所选意见全文、Word 外部原文、作者确认的稿件定位与正式回执如下；创建任务仍需单独授权。", "This scope is for point-by-point reply drafting. The selected opinion text, Word external quote, author-confirmed manuscript location and formal receipts are listed below. Task creation still requires a separate approval.") : say("此范围用于意见拆分建议。只包含当前选中的原意见全文及其 Word 外部原文；不启动模型任务或研究工作。", "This scope is for opinion breakdown suggestions. It contains only the selected original comments and Word external quotes. No model task or research work has started.")}</p>
      <h6>{say("所选原意见", "Selected original opinions")}</h6>
      {previewComments.map((comment) => <article key={comment.id} className="opinion-context-comment">
        <p>{comment.id} · {comment.origin ? `${say("DOCX 批注", "DOCX comment")} ${comment.origin.commentId}` : say("文本意见", "Text opinion")}</p>
        <h6>{say("完整意见原文", "Full original comment")}</h6><pre tabIndex={0}>{comment.text}</pre>
        {comment.origin && <>
          <h6>{say("被批注的外部原文", "External text under comment")}</h6><pre tabIndex={0}>{comment.origin.externalQuote || say("没有可可靠提取的范围原文", "No reliable range text was extracted")}</pre>
          <p>{say("Word 定位状态", "Word mapping status")}: {opinionDocxMappingStatusLabel(comment.origin.mapping.status, en)}{comment.origin.mapping.reasonCodes.length ? ` · ${comment.origin.mapping.reasonCodes.map((code) => externalDetailLabel(code, en)).join(" · ")}` : ""}</p>
          {comment.origin.mapping.sectionId && comment.origin.mapping.blockId && <p>{say("Word 建议目标", "Word suggested target")}: {comment.origin.mapping.sectionId} / {comment.origin.mapping.blockId} / {opinionDocxFieldLabel(comment.origin.mapping.field ?? null, en)}{comment.origin.mapping.cell ? ` · ${opinionDocxCellLocation(comment.origin.mapping.cell, en)}` : ""}{comment.origin.mapping.quote ? ` · “${comment.origin.mapping.quote}”` : ""}</p>}
          {comment.origin.reportedAuthor && <p>{say("文件自报作者（未经认证）", "File-reported author (unverified)")}: {comment.origin.reportedAuthor.author ?? comment.origin.reportedAuthor.initials ?? say("未知", "unknown")}{comment.origin.reportedDate ? ` · ${comment.origin.reportedDate}` : ""}</p>}
          {comment.origin.externalState.replies.length > 0 && <details><summary>{say("外部批注回复", "External comment replies")} · {comment.origin.externalState.replies.length}</summary><ol>{comment.origin.externalState.replies.map((reply) => <li key={reply.commentId}><p>{reply.commentId} · {reply.parentCommentId ?? say("父批注未知", "parent unknown")}</p><pre tabIndex={0}>{reply.text}</pre></li>)}</ol></details>}
          {comment.origin.externalState.unsupportedParts.length > 0 && <p>{say("仍待处理的来源信息", "Source details still needing review")}: {comment.origin.externalState.unsupportedParts.map((code) => externalDetailLabel(code, en)).join(" · ")}</p>}
        </>}
      </article>)}
      <h6>{say("所选处理项与稿件依据", "Selected issues and manuscript evidence")}</h6>
      {previewItems.map((item) => {
        const target = item.target, path = target.structured, read = path ? replyContextPreview.reads[structuredManuscriptKey(path)] : undefined;
        const fieldValue = read && path ? structuredTargetValue(read, path.sectionId, path.blockId, path.field, path.cell ?? { row: 0, column: 0 }) : "";
        const currentChoice = path ? replyContextPreview.currentChoices[path.manuscriptId] : undefined;
        const currentRead = currentChoice && path && currentChoice.draftId !== path.draftId ? replyContextPreview.reads[structuredManuscriptKey(currentChoice)] : undefined;
        const currentBlock = currentRead && path ? currentRead.manuscript.sections.find((section) => section.id === path.sectionId)?.blocks.find((block) => block.id === path.blockId) : undefined;
        const currentFieldValue = currentRead && path && currentBlock ? structuredTargetValue(currentRead, path.sectionId, path.blockId, path.field, path.cell ?? { row: 0, column: 0 }) : undefined;
        return <article key={item.id} className="opinion-context-item">
          <p>{item.id} · {say("作者处置", "Author disposition")}: {item.disposition.kind} · {item.disposition.reason || say("未填写理由", "no reason entered")}</p>
          {path && <>
            <p>{say("确切稿件版本与采纳回执", "Exact manuscript version and adoption receipt")}: {path.manuscriptId} / {path.draftId} · {path.artifactId} / {path.revisionId} · {path.receiptId}</p>
            <p>{say("作者确认的结构目标", "Author-confirmed structural target")}: {path.sectionId} / {path.blockId} / {opinionDocxFieldLabel(path.field, en)}{path.cell ? ` · ${opinionDocxCellLocation(path.cell, en)}` : ""} · UTF-16 {target.start ?? 0}–{target.end ?? 0}</p>
            <p>{say("精确目标原文", "Exact target text")}: “{target.quote ?? ""}”</p>
            {read ? <><p>{say("服务器读取的对应稿件字段全文", "Server-read text for this exact manuscript field")}</p><pre tabIndex={0}>{fieldValue}</pre></> : <p role="status">{say("此项稿件定位尚未由作者确认，任务上下文不会把候选定位当作事实。", "The manuscript location has not been confirmed by the author; task context will not treat a suggested location as fact.")}</p>}
            {currentRead && currentChoice && currentFieldValue !== undefined && <><p>{say("当前已采纳稿件的同一结构标识（旧意见范围未自动搬移）", "Same structural identity in the current adopted manuscript (the old opinion range was not moved automatically)")}: {currentChoice.title} · {currentChoice.draftId} · {currentChoice.artifactId} / {currentChoice.revisionId} · {currentChoice.receiptId}</p><pre tabIndex={0}>{currentFieldValue}</pre></>}
            {currentRead && currentChoice && !currentBlock && <p role="status">{say("当前正式稿中已找不到此结构块；旧意见仍保留原版本定位，未作猜测映射。", "This block ID is absent from the current formal manuscript. The opinion retains its original version location; no replacement was guessed.")}</p>}
          </>}
          {!path && <p>{say("此项暂为全稿意见或材料定位；没有确认的结构化稿件位置。", "This remains a whole-manuscript opinion or material target; no confirmed structured manuscript location is attached.")}</p>}
          {item.changes.length > 0 ? <ul>{item.changes.map((change) => {
            const adopted = replyContextPreview.adoptedTargets[change.id];
            const targets = change.structuredTargets?.filter((changedTarget) => changedTarget.itemIds.includes(item.id)) ?? [];
            return <li key={change.id}>
              <p>{say("真实稿件修订与回执", "Adopted manuscript revision and receipt")}: {change.baseRevisionId} → {change.newRevisionId ?? say("尚未采纳", "not adopted")} · {change.receiptId ?? say("无正式回执", "no formal receipt")} · {say("修改项", "edits")}: {change.editIds.join(", ")}</p>
              {targets.length > 0 && (adopted ? <ul>{targets.map((changedTarget) => {
                const afterValue = structuredTargetValue(adopted.read, changedTarget.sectionId, changedTarget.blockId, changedTarget.field, changedTarget.cell ?? { row: 0, column: 0 });
                return <li key={changedTarget.editId}>
                  <p>{changedTarget.editId} · {changedTarget.sectionId} / {changedTarget.blockId} / {opinionDocxFieldLabel(changedTarget.field, en)}{changedTarget.cell ? ` · ${opinionDocxCellLocation(changedTarget.cell, en)}` : ""}</p>
                  <p>{say("采纳后稿件版本与回执", "Adopted version and receipt")}: {adopted.choice.draftId} · {adopted.choice.artifactId} / {adopted.choice.revisionId} · {change.receiptId}</p>
                  <p>{say("被替换原文", "Replaced original")}: “{changedTarget.before}” · {say("采纳后定位原文", "Adopted target text")}: “{changedTarget.after}” · UTF-16 {changedTarget.afterStart}–{changedTarget.afterEnd}</p>
                  <p>{say("服务端读取的采纳后对应字段", "Server-read adopted field")}</p><pre tabIndex={0}>{afterValue}</pre>
                </li>;
              })}</ul> : <p role="status">{say("存在结构化修订关系，但确切采纳稿件版本无法通过真实回执重新读取。", "A structured revision link exists, but its exact adopted version could not be re-read from the real receipt.")}</p>)}
            </li>;
          })}</ul> : <p role="status">{say("没有与此意见关联的已采纳稿件修改回执。", "No adopted manuscript revision receipt is linked to this opinion.")}</p>}
          {item.resultRefs.length > 0 && <p>{say("已关联实际结果", "Linked actual results")}: {item.resultRefs.map((result) => `${result.runId} · ${result.jobAttemptId} · ${result.output.name}`).join("; ")}</p>}
          {item.evidenceRefs.length > 0 && <p>{say("已关联证据来源", "Linked evidence sources")}: {item.evidenceRefs.map((ref) => `${ref.artifactId} / ${ref.revisionId} / ${ref.fragmentId}`).join("; ")}</p>}
          {(item.disposition.kind === "defer" || item.disposition.kind === "disagree" || item.disposition.kind === "clarify") && <p>{say("此项未作为已完成修改呈现。", "This issue is not presented as a completed change.")}</p>}
        </article>;
      })}
    </section>;
  })() : null;
  const refreshIssue = async (itemId: string) => {
    if (!workspace || authorPending.current.size || dirty.current) throw Error("opinion_author_pending");
    const current = await researchRoomApi.kernel(projectId, "workflow_opinions_read",
      { input: { candidateId: workspace.roundCandidateId } }, decodeOpinionWorkspace);
    if (current.round.projectId !== projectId || current.roundCandidateId !== workspace.roundCandidateId ||
      !current.round.items.some(item => item.id === itemId)) throw Error("opinion_follow_up_item_missing");
    acceptAuthorWorkspace(current);
    return current;
  };
  const continueReply = (target: FollowUpReplyTarget) => {
    const launch = document.activeElement;
    void run(async () => {
      const fresh = await refreshIssue(target.itemId);
      if (!followUpReplyContext(fresh, target)) {
        setReplyNotice(say("草稿已更新。请核对最新文字，再选择要处理的回复。", "The draft changed. Check the latest text and choose the response again."));
        return;
      }
      returnTo.current = launch instanceof HTMLElement ? launch : null;
      setReplyNotice("");
      setEditingReply(target);
    });
  };
  const startReply = (itemId: string) => {
    const launch = document.activeElement;
    void run(async () => {
      const fresh = await refreshIssue(itemId);
      if (!fresh.draftId || fresh.round.responses.some(row => row.itemIds.includes(itemId))) return;
      const response = blankOpinionResponse(itemId);
      returnTo.current = launch instanceof HTMLElement ? launch : null;
      setResponses(current => [...current, response]);
      setEditorDirty(true);
      setReplyNotice("");
      setEditingReply({ projectId, roundCandidateId: fresh.roundCandidateId, draftId: fresh.draftId, itemId, responseId: response.id });
    });
  };
  const returnToIssue = (notice = "", focusIssue = true) => {
    setReplySelections({});
    setReplyNotice(notice);
    setError("");
    returning.current = focusIssue;
    setEditingReply(undefined);
  };
  const leaveReply = (refresh: boolean) => {
    const back = () => {
      if (workspace) setResponses(workspace.round.responses);
      setEditorDirty(false);
      returnToIssue();
      if (refresh && editingReply) void run(async () => { await refreshIssue(editingReply.itemId); });
    };
    if (guardNavigation) guardNavigation(back);
    else if (!dirty.current && !authorPending.current.size) back();
    else setError(say("请先保存修改或清除未保存的选择。", "Save changes or clear pending selections first."));
  };
  const context = workspace && editingReply && followUpReplyContext({ ...workspace, round: { ...workspace.round, responses } }, editingReply);
  const edited = editingReply && resolveDraftResponse(responses, editingReply.itemId, editingReply.responseId);
  const replyEditor = editingReply && (workspace && context && edited
    ? <OpinionFollowUpEditor key={JSON.stringify([editingReply, workspace.draftId])}
        {...{ projectId, en, workspace, busy, readOnly, editorDirty, run, error }}
        question={context.item.sourceSpan.text} response={edited} focusedItemId={editingReply.itemId}
        newDraft={!workspace.round.responses.some(response => response.id === edited.id)}
        suggestedAssociationId={editingReply.suggestedAssociationId}
        onDirtyChange={markAuthorPending} onEdit={text => { updateResponse(edited.id, { text }); }}
        onReturn={() => { leaveReply(false); }} onReload={() => { leaveReply(true); }}
        onPrepare={() => { void run(async () => {
          if (editorDirty || authorPending.current.size) throw Error("opinion_author_pending");
          const fresh = await refreshIssue(editingReply.itemId);
          if (!fresh.draftId || !followUpReplyContext(fresh, { ...editingReply, draftId: fresh.draftId })) throw Error("opinion_follow_up_item_missing");
          setAutoPrepare({ itemId: editingReply.itemId, responseId: editingReply.responseId, draftId: fresh.draftId, request: ++prepareRequest.current });
          returnToIssue("", false);
        }); }}
        onSaveText={async () => {
          if (authorPending.current.size) throw Error("opinion_author_pending");
          const saved = await saveDraft();
          if (!saved.draftId) throw Error("opinion_draft_required");
          setEditingReply({ ...editingReply, draftId: saved.draftId });
        }}
        onSaved={updated => {
          if (!updated.draftId || !followUpReplyContext(updated, { ...editingReply, draftId: updated.draftId }))
            throw Error("opinion_follow_up_item_missing");
          acceptAuthorWorkspace(updated);
          returnToIssue(say("句级依据已保存到草稿。正式答复和跟进状态保持不变。", "Sentence evidence saved to the draft. The adopted reply and follow-up status are unchanged."));
        }} />
    : <div role="alert">{say("回复已变化，请重新读取。", "This reply changed. Reload the draft.")}
        <Button onClick={() => { leaveReply(true); }}>{say("返回原事项", "Back to issue")}</Button></div>);
  const deliveryTarget = useContext(OpinionDeliveryNavigation)?.target;
  const receiving = deliveryTarget?.view === "follow_up" && deliveryTarget.roundCandidateId === workspace?.roundCandidateId &&
    deliveryTarget.itemId === followUpTarget?.itemId ? deliveryTarget : undefined;
  const followUpPanel = workspace && <div ref={issueView} tabIndex={-1}>
    {replyNotice && <p role="status" className="reply-notice">{replyNotice}</p>}
    <OpinionFollowUpPanel key={workspace.roundCandidateId} projectId={projectId} workspace={workspace} en={en} busy={busy} readOnly={readOnly}
    focusedItemId={followUpTarget?.itemId} editsPending={dirty.current} run={run}
    supplementary={followUpTarget && <>
      <OpinionSupplementaryGroupEvidence key={followUpTarget.itemId} projectId={projectId} itemId={followUpTarget.itemId}
        en={en} workspace={workspace} busy={busy} readOnly={readOnly} editorDirty={editorDirty || revisionDirty}
        run={run} onSaved={acceptAuthorWorkspace} onDirtyChange={markAuthorPending} />
      <details><summary>{say("关联已采纳的作者修改或现有证据", "Link adopted author changes or existing evidence")}</summary>
        <OpinionAuthorChanges key={`${workspace.roundCandidateId}:${followUpTarget.itemId}`} projectId={projectId} en={en} workspace={workspace}
          itemId={followUpTarget.itemId} manuscripts={structuredChoices} onRefreshVersions={async () => { await readAdoptedStructuredManuscripts(); }}
          busy={busy} readOnly={readOnly} editorDirty={editorDirty || revisionDirty} run={run} onSaved={acceptAuthorWorkspace} onDirtyChange={markAuthorPending} />
      </details>
    </>}
    onContinue={continueReply} onStart={startReply} onRefresh={async itemId => { await refreshIssue(itemId); }}
    returnToReply={returnToReply} autoPrepare={autoPrepare} onPrepare={prepareFocusedReply} onReviewBasis={reviewFocusedReplyBasis}
    onResume={onResumeReplyReview ? (pending, responseId, itemId) => { void run(() => resumeFocusedReply(pending, responseId, itemId)); } : undefined}
    onOpenScope={onOpenOpinionScope ? () => { onOpenOpinionScope(workspace.roundCandidateId); } : undefined}
    onDirtyChange={(pending) => { markAuthorPending("follow-up-decision", pending); }} onSave={async (input) => {
      if (editorDirty || revisionDirty || [...authorPending.current].some((key) => key !== "follow-up-decision")) throw Error("opinion_author_pending");
      const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_follow_up_save", { input }, decodeOpinionWorkspace);
      if (updated.roundCandidateId !== workspace.roundCandidateId || !updated.round.items.some(item => item.id === input.itemId))
        throw Error("opinion_follow_up_item_missing");
      acceptAuthorWorkspace(updated);
    }} />
  </div>;
  if (followUpTarget) return <section className="opinion-workflow focused-follow-up" aria-label={followUpTarget.label}>
    {replyEditor}
    <div hidden={Boolean(editingReply)}>
    <div className="kernel-actions issue-heading">
      <Button disabled={busy} onClick={onBackToFollowUps}>{say("返回待跟进事项", "Back to opinion follow-up")}</Button>
      <strong>{followUpTarget.label}</strong>
    </div>
    {error && <p role="alert" className="error-message">{say("无法读取或更新此事项，请核对轮次和来源。", "Could not read or update the issue. Check its round and sources.")} {error}</p>}
    {!workspace && busy && <p role="status">{say("正在打开意见轮…", "Opening opinion round…")}</p>}
    {receiving?.historyId && workspace?.draftId && workspace.round.manuscript.structured && <OpinionWordFollowUp
      key={receiving.historyId} projectId={projectId} candidateId={workspace.candidateId} draftId={workspace.draftId}
      itemId={receiving.itemId} manuscript={workspace.round.manuscript.structured} historyId={receiving.historyId}
      en={en} busy={busy} disabled={readOnly || dirty.current} run={run} onImported={acceptAuthorWorkspace} />}
    {followUpPanel}
    </div>
  </section>;
  return <section className="opinion-workflow" aria-label={say("意见处理与逐条回复", "Opinion handling and point-by-point replies")}>
    {replyEditor}
    <details open hidden={Boolean(editingReply)}>
      <summary>{say("意见处理与逐条回复", "Opinion handling and point-by-point replies")}</summary>
      <p>{say("选择一份已采纳的稿件版本和已保存的意见材料，逐项由作者决定。原意见、作者处置、实际修订和已完成分析分别记录；意见材料本身不会启动任务。", "Choose an adopted manuscript revision and saved opinion material. The author decides item by item. Original comments, author decisions, actual revisions and completed analyses remain distinct; opinion text does not start a task by itself.")}</p>
      {error && <p role="alert" className="error-message">{error}</p>}
      <fieldset disabled={busy || readOnly}>
        <legend>{say("开始本轮意见处理", "Start this opinion round")}</legend>
        <label>{say("选择已采纳稿件版本", "Select adopted manuscript revision")}<select aria-label={say("选择已采纳稿件版本", "Select adopted manuscript revision")} value={selectedStructuredManuscript ? structuredManuscriptKey(selectedStructuredManuscript) : manuscriptKey} onChange={(event) => { const structured = structuredChoices.find((choice) => structuredManuscriptKey(choice) === event.target.value); setSelectedStructuredManuscript(structured); setManuscriptKey(structured ? structuredManuscriptKey(structured) : event.target.value); setManuscriptSelectionDirty(Boolean(event.target.value)); }}><option value="">{say("选择一份准确版本", "Choose one exact revision")}</option>{manuscriptChoices.map((choice) => <option key={choice.key} value={choice.key}>{choice.title} · {choice.revisionId} · {choice.current ? say("当前", "current") : say("历史", "historical")}</option>)}{structuredChoices.map((choice) => <option key={structuredManuscriptKey(choice)} value={structuredManuscriptKey(choice)}>{choice.title} · {choice.revisionId} · {say("内建结构化稿件", "Built-in structured manuscript")} · {choice.receiptId}</option>)}</select></label>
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
        <label>{say("重新打开已保存轮次", "Reopen saved round")}<select aria-label={say("重新打开已保存轮次", "Reopen saved round")} value={roundChoice} onChange={(event) => { setRoundChoice(event.target.value); }}><option value="">{say("选择轮次", "Choose a round")}</option>{rounds.map((row) => <option key={row.candidateId} value={row.candidateId} disabled={row.status === "unavailable"}>{row.title} · v{row.version} · {row.manuscript.revisionId}{row.unavailableReason ? ` · ${opinionAuthorReasonLabel(row.unavailableReason, en)}` : ""}</option>)}</select></label>
        {selectedRoundSummary?.unavailableReason && <p role="status">{opinionAuthorReasonLabel(selectedRoundSummary.unavailableReason, en)}</p>}
        <div className="kernel-actions"><Button disabled={!roundChoice || selectedRoundSummary?.status === "unavailable"} onClick={() => void run(() => loadRound(roundChoice))}>{say("打开意见处置矩阵", "Open opinion disposition matrix")}</Button><Button onClick={() => void run(async () => { await loadRounds(); })}>{say("刷新已保存轮次", "Refresh saved rounds")}</Button></div>
      </section>
      {workspace && <>
        <header className="opinion-round-heading"><h3>{say("当前意见处理轮次", "Current opinion round")} · {roundTitle}</h3><p>{say("意见轮次版本", "Round version")}: {workspace.round.version} · {say("编辑草稿", "Draft")}: {workspace.draftId ?? say("未保存", "not saved")} · {say("稿件基线", "Manuscript baseline")}: {workspace.round.manuscript.artifactId} / {workspace.round.manuscript.revisionId}</p></header>
        {followUpPanel}
        {workspace.round.sourceUpdates.length > 0 && <section className="opinion-invalidations" aria-label={say("意见来源版本历史", "Opinion source version history")}><h4>{say("意见来源版本历史", "Opinion source version history")}</h4><p>{say("旧原文与已发生的作者决定仍保留。只有被作者确认唯一且逐字相同的意见才继承处置；其他范围保持待确认。", "Earlier text and author decisions remain in history. Only uniquely matched, exact text explicitly confirmed by the author retains its disposition; other ranges remain pending.")}</p><ol>{workspace.round.sourceUpdates.map((update) => <li key={update.id}>{update.artifactId} · {update.fromRevisionId} → {update.toRevisionId}<ul>{update.entries.map((entry) => <li key={entry.id}>{sourceUpdateStatus(entry.status)} · {entry.reason} · {say("旧意见", "old opinions")}: {entry.oldCommentIds.join(", ") || say("无", "none")} · {say("新意见", "new opinions")}: {entry.newCommentIds.join(", ") || say("无", "none")}</li>)}</ul></li>)}</ol></section>}
        {renderSourceRefresh}
        {workspace.invalidations.length > 0 && <section role="status" className="opinion-invalidations"><h4>{say("相关依据待复核", "Related evidence needs review")}</h4><ul>{workspace.invalidations.map((row, index) => <li key={index}>{typeof row.reason === "string" ? row.reason : JSON.stringify(row)}</li>)}</ul><p>{say("历史修订与分析仍保留；只准备受影响的回复，不自动重跑分析。", "Historical revisions and analyses remain in the record. Prepare only affected replies; analyses are never rerun automatically.")}</p></section>}
        {workspace.pendingRevisionLinks.length > 0 && <section className="opinion-invalidations" aria-label={say("恢复已提交修订关联", "Recover committed revision links")}><h4>{say("已提交修订待恢复关联", "Committed revisions with a link to recover")}</h4><p>{say("稿件修订与 receipt 已存在。恢复操作只补回本意见轮次的来源关系，不会再次创建 revision 或 receipt。", "The manuscript revision and receipt already exist. Recovery restores their relation to this opinion round without creating another revision or receipt.")}</p><ul>{workspace.pendingRevisionLinks.map((link) => <li key={`${link.artifactId}:${link.revisionId}:${link.receiptId}`}>{link.title} · {link.artifactId} / {link.revisionId} · {link.receiptId} · {link.itemIds.join(", ")} <Button disabled={busy || readOnly || !workspace.draftId || editorDirty} onClick={() => void run(() => recoverRevisionLink(link))}>{say("恢复此已提交修订关联", "Recover this committed revision link")}</Button></li>)}</ul></section>}
        <section aria-label={say("意见原文与作者处置", "Original opinions and author decisions")}><h4>{say("意见原文与作者处置", "Original opinions and author decisions")}</h4><p>{say("模型可以提出建议。每项由作者确认处置；保留的未处理范围单独显示。", "A model may suggest a breakdown. The author confirms each disposition; unprocessed coverage is shown separately.")}</p>
          <section className="opinion-source-comments" aria-label={say("本轮意见原文", "Original comments in this round")}><h4>{say("本轮意见原文", "Original comments in this round")}</h4><p>{say("原文不可被摘要替换。选择要由 Pi 提出拆分建议的意见；也可以直接从一条原意见创建处理项。", "Original text remains intact. Select comments for Pi breakdown proposals, or create an issue directly from a comment.")}</p>{workspace.round.comments.map((comment) => <article key={comment.id} className="opinion-original"><label><input type="checkbox" disabled={comment.sourceStatus === "superseded"} checked={selectedCommentIds.includes(comment.id)} onChange={(event) => { setSelectedCommentIds((current) => event.target.checked ? [...new Set([...current, comment.id])] : current.filter((id) => id !== comment.id)); }} />{say("选择供拆分建议使用", "Select for breakdown proposal")} · {comment.id} · {comment.sourceStatus === "superseded" ? say("历史", "historical") : say("当前", "current")}</label><blockquote>{comment.text}</blockquote><p>{comment.sourceRef ? `${comment.sourceRef.artifactId} / ${comment.sourceRef.revisionId} / ${comment.sourceRef.fragmentId}` : comment.origin ? `${say("DOCX 批注", "DOCX comment")} ${comment.origin.commentId} · ${comment.origin.fileDigest} · ${say("定位", "mapping")}: ${comment.origin.mapping.status}` : say("来源未定位", "Source not located")} · {say("相对位置", "body-relative range")} {comment.start}–{comment.end} · {comment.author ?? say("作者未知", "Author unknown")} · {comment.date ?? say("日期未知", "Date unknown")}</p>{comment.origin && <details><summary>{say("查看被批注的外部原文和完整线程", "Show quoted external text and full thread")}</summary><p>{comment.origin.externalQuote}</p>{comment.origin.externalState.replies.map((reply) => <blockquote key={reply.commentId}>{reply.text}</blockquote>)}{comment.origin.externalState.unsupportedParts.map((part) => <p key={part}>{part}</p>)}</details>}<Button disabled={busy || readOnly || comment.sourceStatus === "superseded" || items.some((item) => item.commentId === comment.id)} onClick={() => { addManualItem(comment); }}>{say("从整条原意见创建处理项", "Create an issue from the full comment")}</Button></article>)}</section>
          {items.map(renderItem)}
          <div className="kernel-actions opinion-matrix-actions"><Button disabled={selectedItems.length < 2} onClick={mergeSelectedItems}>{say("合并所选同一原意见子项", "Merge selected items from the same original comment")}</Button><Button disabled={busy || readOnly || !items.some((item) => selectedItems.includes(item.id) && item.target.status === "confirmed" && ["adopt", "partial"].includes(item.disposition.kind))} onClick={() => void run(openRevision)}>{say("为所选已确认意见打开定点修订", "Open exact revision for selected, located opinions")}</Button></div>
          {revisionPreview && <section className="opinion-revision" aria-label={say("定点修订与完整差异", "Exact revision and complete diff")}>
            <h4>{say("定点修订草稿", "Exact revision draft")}</h4><p>{revisionPreview.artifactId} · {revisionPreview.revisionId} · {say("当前稿件版本", "Current manuscript revision")}: {revisionPreview.currentRevisionId}</p>
            {revisionPreview.conflict && <p role="alert">{say("稿件基线已变化或定位冲突；系统未把旧位置套到新稿件。请复核受影响意见的当前目标。", "The manuscript baseline changed or a location conflicts. The old location was not applied to new text. Review the affected issue's current target.")}</p>}
            {revisionPreview.structuredPreview && <section className="opinion-location-history" aria-label={say("结构化稿件服务器投影", "Server-checked structured manuscript projection")}><h5>{say("结构化稿件对照", "Structured manuscript comparison")}</h5><p>{revisionPreview.structuredPreview.manuscriptId} · {say("基线草稿／回执", "Base draft / receipt")}: {revisionPreview.structuredPreview.baseDraftId} / {revisionPreview.structuredPreview.baseReceiptId} · {say("比较草稿／回执", "Compared draft / receipt")}: {revisionPreview.structuredPreview.currentDraftId} / {revisionPreview.structuredPreview.currentReceiptId}</p><p>{say("下方是 Kernel 返回的当前正式稿件结构；页面不会自行把替换文字写进稿件。拟议修改见下方差异，正式稿仍须通过 Review。", "Below is the current formal manuscript structure returned by the Kernel. The page does not write replacement text into the manuscript. Proposed edits are shown in the diff below; formal adoption still goes through Review.")}</p><details><summary>{say("查看服务器核验的当前稿件结构", "View the server-checked current manuscript structure")}</summary><pre className="kernel-json opinion-diff">{JSON.stringify(revisionPreview.structuredPreview.document, null, 2)}</pre></details>{revisionPreview.structuredPreview.conflicts.length > 0 && <section role={unresolvedStructuredConflicts ? "alert" : "status"}><h6>{say("定点修改比较结果", "Exact edit comparison")}</h6><ul>{revisionPreview.structuredPreview.conflicts.map((conflict) => <li key={conflict.editId}><strong>{conflict.status}</strong> · {conflict.sectionId ?? "—"} / {conflict.blockId ?? "—"} / {conflict.field ?? "—"}{conflict.cell ? ` · ${say("单元格", "cell")} ${conflict.cell.row + 1}, ${conflict.cell.column + 1}` : ""}<p>{say("基线字段", "Baseline field")}: {conflict.base}</p><p>{say("当前字段", "Current field")}: {conflict.current}</p><p>{say("拟议替换", "Proposed replacement")}: {conflict.proposed}</p></li>)}</ul>{unresolvedStructuredConflicts && <p>{say("存在冲突／不唯一定位，不能保存或送审。先在对应意见项重新确认当前已采纳稿的位置，再重新打开定点修订。", "A conflict or ambiguous location prevents saving or Review. Reconfirm the current adopted location on the corresponding issue, then reopen the exact revision.")}</p>}</section>}</section>}
            {revisionEditRows.map((edit) => <fieldset key={edit.id}>
              <legend><label><input type="checkbox" checked={edit.selected} onChange={(event) => { updateRevisionEdit(edit.id, { selected: event.target.checked }); }} />{say("纳入此替换", "Include this replacement")} · {edit.id}</label></legend>
              <p>{say("冻结原文与准确位置", "Frozen original text and exact location")}: {edit.structured ? revisionEditPathLabel(edit.structured, edit.start, edit.end, en) : [edit.start, edit.end].join("–")}</p><blockquote>{edit.original}</blockquote>
              <fieldset><legend>{say("此处修改关联的意见", "Opinions linked to this edit")}</legend>{items.filter((item) => item.target.status === "confirmed" && ["adopt", "partial"].includes(item.disposition.kind)).map((item) => <label key={item.id}><input type="checkbox" checked={edit.itemIds.includes(item.id)} onChange={(event) => { updateRevisionEdit(edit.id, { itemIds: event.target.checked ? [...new Set([...edit.itemIds, item.id])] : edit.itemIds.filter((id) => id !== item.id) }); }} />{item.id} · {item.sourceSpan.text}</label>)}</fieldset>
              <label>{say("作者编辑的替换文字", "Author-edited replacement")}<textarea aria-label={say("作者编辑的替换文字", "Author-edited replacement")} rows={4} value={revisionText[edit.id] ?? edit.replacement} onChange={(event) => { setRevisionText((old) => ({ ...old, [edit.id]: event.target.value })); setRevisionDirty(true); }} /></label>
              <label>{say("此处修改理由", "Reason for this edit")}<textarea aria-label={say("此处修改理由", "Reason for this edit")} rows={2} value={edit.reason} onChange={(event) => { updateRevisionEdit(edit.id, { reason: event.target.value }); }} /></label>
              {additionalRevisionEdits.some((row) => row.id === edit.id) && <Button variant="quiet" onClick={() => { setAdditionalRevisionEdits((current) => current.filter((row) => row.id !== edit.id)); setRevisionText((current) => { const next = { ...current }; Reflect.deleteProperty(next, edit.id); return next; }); setRevisionDirty(true); }}>{say("移除此额外修改候选", "Remove this additional edit candidate")}</Button>}
            </fieldset>)}
            <h5>{say("完整差异预览", "Complete diff preview")}</h5><div className="opinion-diff-panes"><section><h6>{say("冻结基线", "Frozen baseline")}</h6><pre className="kernel-json opinion-diff">{revisionPreview.before}</pre></section><section><h6>{revisionPreview.structuredPreview ? say("服务器投影与当前替换建议", "Server projection and current replacement proposals") : say("当前替换结果", "Current replacement")}</h6><pre className="kernel-json opinion-diff">{draftRevisionAfter(revisionPreview, revisionText, additionalRevisionEdits)}</pre></section></div>
            {revisionPreview.manuscriptDraft && <p role="status">{say("结构化稿件候选已保存", "Structured manuscript candidate saved")}: {revisionPreview.manuscriptDraft.manuscriptId} / {revisionPreview.manuscriptDraft.draftId} · {revisionPreview.manuscriptDraft.previewHash}</p>}
            <div className="kernel-actions"><Button disabled={busy || readOnly || !revisionDirty || unresolvedStructuredConflicts || invalidSelectedRevisionEdit || !revisionEditRows.some((edit) => edit.selected)} onClick={() => void run(saveRevision)}>{say("保存修订候选与差异", "Save revision candidate and diff")}</Button><Button disabled={busy || readOnly || !revisionPreview.draftId || revisionPreview.conflict || unresolvedStructuredConflicts || !revisionPreview.edits.some((edit) => edit.selected) || invalidSelectedRevisionEdit || !revisionReason.trim() || revisionDirty} onClick={() => void run(prepareRevision)}>{say("将定点修订送入正式审议", "Send exact revision to formal Review")}</Button></div>
            <label>{say("修订采纳理由", "Revision adoption reason")}<textarea aria-label={say("修订采纳理由", "Revision adoption reason")} rows={2} value={revisionReason} onChange={(event) => { setRevisionReason(event.target.value); }} /></label>
            <p>{say("只有正式 Review 采纳并保存 receipt 后才会登记为实际修改。", "A revision is recorded as completed only after formal Review adoption and receipt save.")}</p>
          </section>}
          {unprocessed.length > 0 && <details open><summary>{say("尚未处理的原文范围", "Unprocessed source ranges")} · {unprocessed.length}</summary><ul>{unprocessed.map((row, index) => <li key={index}>{typeof row.text === "string" ? row.text : JSON.stringify(row)}{typeof row.reason === "string" ? ` · ${row.reason}` : ""}</li>)}</ul></details>}
          <div className="kernel-actions"><Button disabled={busy || readOnly} onClick={() => void run(async () => { await saveDraft(); })}>{say("保存处置矩阵草稿", "Save disposition matrix draft")}</Button><Button disabled={busy || !workspace.draftId || editorDirty} onClick={() => void run(() => loadPreview())}>{say("查看完整矩阵与回复预览", "Preview complete matrix and replies")}</Button><Button disabled={busy || editorDirty || revisionDirty} onClick={() => void run(() => loadRound(workspace.candidateId))}>{say("重新读取已保存状态", "Reload saved state")}</Button></div>
          {editorDirty && <p role="status">{say("编辑尚未保存；错误不会清除当前输入。", "Edits are unsaved. Errors will not clear your input.")}</p>}
        </section>
        {preview && <section className="opinion-preview" aria-label={say("完整回复与矩阵预览", "Complete reply and matrix preview")}>
          <h4>{say("完整处置矩阵预览", "Complete disposition matrix preview")}</h4><details open><summary>{say("人可读矩阵", "Human-readable matrix")}</summary><pre className="kernel-json">{preview.matrixMarkdown}</pre></details>
          <p>{say("完整返修交付请进入「研究稿件」的本地交接区，明确选择稿件采纳版本、正式回复及其实际引用的矩阵。此处单独导出的矩阵不代表这些版本已经组成统一交付。", "For a complete revision delivery, open the local handoff section in Research manuscripts and choose an adopted manuscript, an adopted reply and its referenced matrix. Exporting a matrix here does not assemble those versions into one delivery.")}</p>
          <details><summary>{say("逐条回复草稿", "Point-by-point reply draft")}</summary><pre className="kernel-json">{preview.repliesMarkdown}</pre></details>
          <div className="kernel-actions"><Button disabled={busy} onClick={() => void run(() => exportMatrix("markdown"))}>{say("导出矩阵 Markdown", "Export matrix Markdown")}</Button><Button disabled={busy} onClick={() => void run(() => exportMatrix("json"))}>{say("导出矩阵 JSON", "Export matrix JSON")}</Button><Button onClick={() => { exportText("实际修改索引.md", revisionIndexMarkdown(preview.round), "text/markdown"); }}>{say("导出真实修改索引", "Export actual revision index")}</Button></div>
          <label>{say("矩阵采纳理由", "Matrix adoption reason")}<textarea aria-label={say("矩阵采纳理由", "Matrix adoption reason")} rows={2} value={matrixReason} onChange={(event) => { setMatrixReason(event.target.value); }} /></label><Button disabled={busy || readOnly || !matrixReason.trim() || editorDirty} onClick={() => void run(prepareMatrix)}>{say("将矩阵送入正式审议", "Send matrix to formal Review")}</Button>
        </section>}
        <section className="opinion-agent-work" aria-label={say("受管 Pi 意见工作", "Managed Pi opinion work")}>
          <h4>{say("意见拆分与逐条回复工作流", "Opinion breakdown and point-by-point reply workflows")}</h4>
          <p>{say("先分别预览拆分或回复任务的确切上下文；只有核对范围并明确勾选后，才可通过既有任务授权创建任务。模型候选仍只供作者修改和确认。", "Preview the exact context for a breakdown or reply task first. Create a task only after reviewing that scope and explicitly approving it through the existing task grant. Model output remains an author-reviewed proposal.")}</p>
          {(!managedPi || executionHost !== "pi-cli") && <p role="status">{say("请先在上方任务设置中选择 Windows 独立 Pi 和受管多步模式。", "Choose Windows standalone Pi and managed multi-step mode in the task settings above.")}</p>}
          {scopedAuthorBasis.length > 0 && <fieldset disabled={busy || editorDirty}>
            <legend>{say("选择允许 Pi 使用的作者依据", "Choose author evidence Pi can use")}</legend>
            <p>{say("作者依据默认留在本地。可分别选择引用变化与原文摘录。", "Author evidence stays local by default. You can select citation changes and source excerpts separately.")}</p>
            {contextItemsFor("opinion_reply").map(item => {
              const associations = scopedAuthorBasis.filter(association => association.itemId === item.id);
              if (!associations.length) return null;
              return <section key={item.id} className="opinion-context-item">
                <p>{item.sourceSpan.text}</p>
                {associations.map(({ id, fact, reason }) => {
                  const current = workspace.authorBasisStatuses?.some(status => status.associationId === id && status.status === "current") === true;
                  const label = fact.kind === "text_change" ? (fact.afterText?.text.length ? fact.afterText.text : fact.before?.text)
                    : fact.kind === "current_excerpt" ? fact.citation.quote : (fact.reference.title ?? fact.reference.sourceName);
                  return <div key={id}><label>
                    <input type="checkbox" disabled={!current} checked={current && selectedAuthorBasisIds.includes(id)} onChange={event => {
                      const checked = event.target.checked;
                      setSelectedAuthorBasisIds(ids => checked ? [...ids, id] : ids.filter(value => value !== id));
                      setReplyContextConfirmed(false);
                    }} />
                    {authorFactLabel(fact.kind)} · {label && label.length > 160 ? `${label.slice(0, 160)}…` : label} · {reason}
                  </label>{!current && <p>{say("此依据需在本地复核。", "Review this evidence locally.")}</p>}</div>;
                })}
              </section>;
            })}
          </fieldset>}
          <div className="kernel-actions"><Button disabled={busy || editorDirty || !selectedCommentIds.length} onClick={() => void run(() => loadReplyContextPreview("opinion_decompose"))}>{say("预览意见拆分任务上下文", "Preview breakdown task context")}</Button><Button disabled={busy || editorDirty || !selectedResponseItemIds.length || !chosenMatrix || (scopedAuthorBasis.length > 0 && selectedAuthorBasis.length === 0)} onClick={() => void run(() => loadReplyContextPreview("opinion_reply"))}>{say("预览逐条回复任务上下文", "Preview point-by-point reply context")}</Button></div>
          {replyContextLoading && <p role="status">{say("正在读取所选本地稿件版本并核对定位……", "Reading the selected local manuscript versions and checking their targets…")}</p>}
          {replyContextPreview && !replyContextReady && <p role="status">{say("所选意见、回复或证据已变化。旧预览不能继续授权；请重新读取当前任务范围。", "The selected opinions, replies or evidence changed. The old preview cannot authorize a task; read the current scope again.")}</p>}
          {replyContextView}
          {replyContextPreview && replyContextReady && <label><input type="checkbox" checked={replyContextConfirmed} disabled={busy || readOnly || editorDirty} onChange={(event) => { setReplyContextConfirmed(event.target.checked); }} />{replyContextPreview.kind === "opinion_reply" ? say("我已核对上方逐条回复范围与依据，并同意仅将其用于回复草稿任务。", "I reviewed the point-by-point reply scope and evidence above and approve only this reply-drafting task.") : say("我已核对上方意见原文，并同意仅将其用于拆分建议任务。", "I reviewed the original opinions above and approve only this breakdown-suggestion task.")}</label>}
          <div className="kernel-actions"><Button disabled={busy || readOnly || editorDirty || !replyContextConfirmed || replyContextPreview?.kind !== "opinion_decompose" || !replyContextReady || !workspace.draftId || !managedPi || executionHost !== "pi-cli" || !selectedCommentIds.length} onClick={() => void run(() => createOpinionTask("opinion_decompose"))}>{say("创建受管 Pi 拆分任务", "Create managed Pi breakdown task")}</Button><Button disabled={busy || readOnly || editorDirty || !replyContextConfirmed || replyContextPreview?.kind !== "opinion_reply" || !replyContextReady || !workspace.draftId || !managedPi || executionHost !== "pi-cli" || !chosenMatrix || !responses.some((response) => response.selected)} onClick={() => void run(() => createOpinionTask("opinion_reply"))}>{say("创建受管 Pi 回复草稿任务", "Create managed Pi reply-draft task")}</Button></div>
          {opinionTask && activeTask && <section className="opinion-task-candidates"><h5>{say("所选任务的实际模型候选", "Actual model candidates from the selected task")}</h5><p>{activeTask.run.id} · {activeWorkflowKind} · {activeTask.run.status}</p>{activeCandidateIds.length === 0 && <p>{say("当前任务没有可读的已索引候选。", "The selected task has no indexed candidate to read.")}</p>}{activeCandidateIds.map((candidateId) => <Button key={candidateId} disabled={busy || readOnly || editorDirty} onClick={() => void run(() => loadCandidate(candidateId))}>{say(activeWorkflowKind === "opinion_reply" ? "服务端核验并载入未确认回复草稿" : "读取并作为未确认建议载入", activeWorkflowKind === "opinion_reply" ? "Verify on the server and load unconfirmed reply drafts" : "Read and load as unconfirmed proposal")} · {candidateId}</Button>)}</section>}
        </section>
        <section className="opinion-responses" aria-label={say("逐条回复编辑", "Point-by-point response editor")}>
          <h4>{say("逐条回复：实际工作与未完成事项", "Point-by-point responses: actual work and open items")}</h4>
          <p>{say("作者可以手写或编辑模型草稿。未经服务端验证的完成断言与引用位置保留为待校准；采纳回复不表示审稿人认可。", "Write or edit each response. Completion claims and locations without server-verified evidence remain uncalibrated; adopting a reply does not mean a reviewer agrees.")}</p>
          {responses.map((response, index) => <fieldset key={response.id} disabled={busy || readOnly}>
            <legend><label><input type="checkbox" checked={response.selected} onChange={(event) => { updateResponse(response.id, { selected: event.target.checked }); }} />{say("纳入本次回复", "Include in this reply set")} {index + 1}</label></legend>
            <p>{say("关联意见", "Linked issues")}: {response.itemIds.join(", ")}</p>
            {response.itemIds.map((id) => {
              const item = items.find((entry) => entry.id === id);
              return item?.reproductionRefs?.length ? <details key={id}><summary>{say("此意见关联的复现比较项", "Reproduction comparisons linked to this issue")} · {id}</summary>{item.reproductionRefs.map((ref) => renderReproductionEvidence(item, ref))}</details> : null;
            })}
            {response.staleReasons.length > 0 && <p role="alert">{say("此回复因相关版本变化待复核", "This reply needs review after related version changes")}: {response.staleReasons.map((reason) => opinionAuthorReasonLabel(reason, en)).join("; ")}</p>}
            <p>{say("核验状态", "Verification status")}: {response.status === "verified" ? say("服务端绑定事实已核验", "Server-bound facts verified") : response.status === "needs_calibration" ? say("待校准／复核", "Needs calibration / review") : say("作者草稿", "Author draft")}</p>
            <label>{say("作者逐条回复", "Author response")}<textarea id={`opinion-reply-${response.id}`} aria-label={say("作者逐条回复", "Author response")} rows={6} value={response.text} onSelect={(event) => { captureReplySelection(response, event.currentTarget); }} onChange={(event) => { setReplySelections((old) => { const next = { ...old }; Reflect.deleteProperty(next, response.id); return next; }); updateResponse(response.id, { text: event.target.value }); }} /></label>
            {!!workspace.replySuggestions?.[response.id]?.suggestions.length && <section aria-label={say("Pi 的句级依据建议", "Pi’s sentence-level suggestions")}>
              <h5>{say("Pi 的句级依据建议", "Pi’s sentence-level suggestions")}</h5>
              {workspace.replySuggestions[response.id]?.suggestions.map(suggestion => <OpinionSuggestedBasis key={`${suggestion.associationId}:${suggestion.start}:${suggestion.end}`}
                projectId={projectId} en={en} workspace={workspace} response={response} suggestion={suggestion} selection={replySelections[response.id]}
                busy={busy} readOnly={readOnly} editorDirty={editorDirty || revisionDirty} run={run} onSaved={acceptAuthorWorkspace} />)}
            </section>}
            <details><summary>{say("为选中的回复文字关联作者依据", "Link author evidence to selected response text")}</summary><OpinionAuthorClaim key={`${workspace.roundCandidateId}:${response.id}`} projectId={projectId} en={en} workspace={workspace} response={response} selection={replySelections[response.id]} busy={busy} readOnly={readOnly} editorDirty={editorDirty || revisionDirty} run={run} onSaved={acceptAuthorWorkspace} onDirtyChange={markAuthorPending} /></details>
            {response.basisReview && <details className="opinion-response-basis-review-record"><summary>{say("查看作者回复依据复核记录", "View author reply-basis review record")}</summary><p>{response.basisReview.id} · {response.basisReview.basisDigest}</p><p>{say("复核时关联的意见", "Issues linked at review time")}: {response.basisReview.itemIds.join(", ")}</p><p>{say("作者复核理由", "Author review reason")}: {response.basisReview.reason}</p><p>{say("这只记录作者重新核对当前意见处置和稿件依据；回复仍为待校准状态。", "This records only the author's review of the current disposition and manuscript basis; the response remains uncalibrated.")}</p></details>}
            {response.staleReasons.length > 0 && response.staleReasons.every(reason => reason === "author_disposition_or_selected_basis_changed" || reason.startsWith("reproduction_")) && !response.staleReasons.includes("reproduction_source_unverifiable") && <section className="opinion-response-basis-review" aria-label={say("回复依据待复核", "Reply basis needs review")}>
              <h5>{say("回复依据已变化，需要作者逐条复核", "Reply basis changed and needs author review")}</h5>
              <p>{say("先核对下方关联意见、当前定位、正式修改回执和本次采纳矩阵，再单独确认此回复。复核只更新依据快照，不核验科学解释或数字，也不表示回复已获认可。", "Review the linked opinion, current target, formal change receipts, and adopted matrix below, then confirm this response individually. This updates only the basis snapshot; it does not validate scientific interpretation or numbers, and does not mean the reply has been accepted by reviewers.")}</p>
              <p>{say("如需在回复中比较不同规则下的新旧报告，请明确关联同一目标的两份已采纳报告并说明比较用途。无法核验的报告或其他来源变化仍需先解决。", "To compare reports using different rules, explicitly link both adopted reports for the same target and explain the comparison. Unverifiable reports or other source changes must be resolved first.")}</p>
              {response.itemIds.map((linkedItemId) => {
                const linkedItem = items.find((candidate) => candidate.id === linkedItemId);
                if (!linkedItem) return <p key={linkedItemId} role="alert">{linkedItemId} · {say("关联意见不可用", "linked issue unavailable")}</p>;
                const target = linkedItem.target;
                return <article key={linkedItemId} className="opinion-response-basis-item">
                  <h6>{say("当前关联意见", "Current linked issue")}: {linkedItem.id}</h6>
                  <p>{say("作者处置", "Author disposition")}: {linkedItem.disposition.kind} · {linkedItem.disposition.reason}</p>
                  {target.status === "confirmed" && <>
                    <p>{say("该意见已确认的稿件定位", "Manuscript target confirmed for this issue")}: {target.artifactId} · {target.revisionId}{target.structured ? ` · ${target.structured.sectionId}/${target.structured.blockId}/${target.structured.field}${target.structured.cell ? ` · ${say("单元格", "cell")} ${target.structured.cell.row + 1}, ${target.structured.cell.column + 1}` : ""}` : ""}</p>
                    {target.structured?.receiptId && <p>{say("定位确认回执", "Target confirmation receipt")}: {target.structured.receiptId}</p>}
                    {target.quote && <details><summary>{say("查看该定位原文", "View target text")}</summary><pre tabIndex={0}>{target.quote}</pre></details>}
                  </>}
                  {linkedItem.changes.filter((change) => change.newRevisionId && change.receiptId).map((change) => <p key={change.id}>{say("已采纳修改回执", "Adopted change receipt")}: {change.artifactId} · {change.newRevisionId} · {change.receiptId}</p>)}
                </article>;
              })}
              {chosenMatrix && <p>{say("本次正式采纳矩阵依据", "Current adopted matrix basis")}: {chosenMatrix.artifactId} · {chosenMatrix.revisionId} · {chosenMatrix.receiptId}</p>}
              <label>{say("本条回复依据复核理由（必填）", "Reason for reviewing this reply basis (required)")}<textarea aria-label={say("本条回复依据复核理由（必填）", "Reason for reviewing this reply basis (required)")} rows={2} value={replyBasisReviewReasons[response.id] ?? ""} onChange={(event) => { setReplyBasisReviewReasons((current) => ({ ...current, [response.id]: event.target.value })); }} /></label>
              <Button disabled={busy || readOnly || editorDirty || !workspace.draftId || !response.selected || !replyBasisReviewReasons[response.id]?.trim()} onClick={() => void run(() => reviewReplyBasis(response))}>{say("仅复核此条回复的当前依据", "Review the current basis for this response only")}</Button>
            </section>}
          </fieldset>)}
          <label>{say("本次回复依据的正式采纳矩阵", "Formally adopted matrix used for these replies")}<select aria-label={say("本次回复依据的正式采纳矩阵", "Formally adopted matrix used for these replies")} value={matrixChoice} onChange={(event) => { setMatrixChoice(event.target.value); }}><option value="">{say("选择正式采纳矩阵版本", "Choose an adopted matrix revision")}</option>{matrices.map((matrix) => <option key={`${matrix.artifactId}:${matrix.revisionId}:${matrix.receiptId}`} value={`${matrix.artifactId}:${matrix.revisionId}:${matrix.receiptId}`}>{matrix.artifactId} · {matrix.revisionId} · {matrix.receiptId} · {matrix.active ? say("有效", "active") : say("历史／待复核", "historical / review needed")}</option>)}</select></label>
          <label>{say("回复采纳理由", "Reply adoption reason")}<textarea aria-label={say("回复采纳理由", "Reply adoption reason")} rows={2} value={replyReason} onChange={(event) => { setReplyReason(event.target.value); }} /></label>
          {selectedStaleResponses.length > 0 && <p role="status">{say("所选回复仍有待复核依据。请逐条核对并使用对应复核操作；系统不会自动清除过期依据。", "Selected replies still have stale bases. Review each affected response explicitly; stale bases are never cleared automatically.")}</p>}
          {selectedPendingItem && <p role="status">{say("送审前，请先为所选回复对应的意见填写作者处置，并将该意见纳入正式矩阵。", "Before submitting, decide the disposition of each issue linked to a selected reply and include it in the adopted matrix.")}</p>}
          <div className="kernel-actions"><Button disabled={busy || readOnly || !workspace.draftId || !responses.some((response) => response.selected)} onClick={() => void run(async () => { const saved = editorDirty ? await saveDraft() : workspace; await loadPreview(saved); })}>{say("保存回复草稿并预览", "Save reply draft and preview")}</Button><Button disabled={busy || readOnly || !workspace.draftId || editorDirty || !chosenMatrix || !replyReason.trim() || !selectedResponseItemIds.length || selectedPendingItem || selectedStaleResponses.length > 0} onClick={() => void run(prepareReplies)}>{say("将所选逐条回复送入正式审议", "Send selected point-by-point replies to formal Review")}</Button></div>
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
  const a = left.structured, b = right.structured;
    const structuredMatches = a?.manuscriptId === b?.manuscriptId && a?.draftId === b?.draftId && a?.artifactId === b?.artifactId && a?.revisionId === b?.revisionId && a?.receiptId === b?.receiptId && a?.sectionId === b?.sectionId && a?.blockId === b?.blockId && a?.field === b?.field && a?.cell?.row === b?.cell?.row && a?.cell?.column === b?.cell?.column;
  return left.status === right.status && left.artifactId === right.artifactId && left.revisionId === right.revisionId && left.fragmentId === right.fragmentId && left.start === right.start && left.end === right.end && left.quote === right.quote && structuredMatches;
}

function targetPathLabel(target: OpinionItemDto["target"], en: boolean): string {
  const path = target.structured;
  if (!path) return [target.fragmentId ?? (en ? "no fragment" : "无片段"), "UTF-16", target.start ?? 0, target.end ?? 0].join(" · ");
  const field = path.field === "text" ? (en ? "body text" : "正文") : path.field === "figureCaption" ? (en ? "figure caption" : "图注") : path.field === "figureAuthorExplanation" ? (en ? "author explanation" : "作者说明") : (en ? "table cell" : "表格单元格");
  const cell = path.cell ? `${en ? "row " : "行"}${path.cell.row + 1}, ${en ? "column " : "列"}${path.cell.column + 1}` : "";
  return [path.manuscriptId, path.draftId, path.sectionId, path.blockId, field, cell].filter(Boolean).join(" / ");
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

function draftRevisionAfter(revision: OpinionRevisionPreviewDto, replacements: Record<string, string>, additionalEdits: OpinionRevisionEditDto[] = []) {
  const edits = [...revision.edits, ...additionalEdits];
  if (revision.structuredPreview) {
    return JSON.stringify({
      serverDocumentProjection: revision.structuredPreview.document,
      currentSelectedProposals: edits.filter((edit) => edit.selected).map((edit) => ({
        editId: edit.id,
        path: edit.structured ? revisionEditPathLabel(edit.structured, edit.start, edit.end, false) : [edit.start, edit.end].join("–"),
        before: edit.original,
        replacement: replacements[edit.id] ?? edit.replacement,
        opinionItemIds: edit.itemIds,
      })),
    }, null, 2);
  }
  const orderedEdits = edits.sort((left, right) => left.start - right.start || left.end - right.end);
  let cursor = 0, output = "";
  for (const edit of orderedEdits) {
    if (edit.start < cursor || edit.end > revision.before.length) return revision.after;
    output += revision.before.slice(cursor, edit.start);
    output += edit.selected ? (replacements[edit.id] ?? edit.replacement) : revision.before.slice(edit.start, edit.end);
    cursor = edit.end;
  }
  return output + revision.before.slice(cursor);
}

function revisionEditPathLabel(path: NonNullable<OpinionItemDto["target"]["structured"]>, start: number, end: number, en: boolean): string {
  const field = path.field === "text" ? (en ? "body text" : "正文") : path.field === "figureCaption" ? (en ? "figure caption" : "图注") : path.field === "figureAuthorExplanation" ? (en ? "author explanation" : "作者说明") : (en ? "table cell" : "表格单元格");
  const cell = path.cell ? ` · ${en ? "row " : "行"}${path.cell.row + 1}, ${en ? "column " : "列"}${path.cell.column + 1}` : "";
  return [path.manuscriptId, path.draftId, path.artifactId, path.revisionId, path.sectionId, path.blockId, field, `${start}–${end}`, cell].filter(Boolean).join(" / ");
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
  return Boolean(value?.quote && value.end > value.start && value.quote.length === value.end - value.start);
}
function selectionMatchesValue(value: string, selection: { start: number; end: number; quote: string } | undefined) {
  if (!selection) return false;
  if (!hasSelection(selection)) return false;
  const exact = opinionTargetSelectionFromOffsets(value, String(selection.start), String(selection.end));
  return exact?.quote === selection.quote;
}
