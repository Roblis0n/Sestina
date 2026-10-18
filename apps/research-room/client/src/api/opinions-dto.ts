import { decodeLocalJson } from "./kernel-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";

export type OpinionCategoryDto =
  | "clarification"
  | "evidence"
  | "reanalyze"
  | "method_scope"
  | "format"
  | "unclear";
export type OpinionDispositionDto =
  | "pending"
  | "adopt"
  | "partial"
  | "explain"
  | "disagree"
  | "defer"
  | "clarify";

export interface OpinionCommentDto {
  id: string;
  text: string;
  author: string | null;
  date: string | null;
  sourceStatus: "current" | "superseded";
  supersededBy: string | null;
  sourceRef: MaterialSourceRefDto;
  start: number;
  end: number;
}
export interface OpinionTargetDto {
  status: "unlocated" | "needs_confirmation" | "confirmed";
  artifactId?: string;
  revisionId?: string;
  fragmentId?: string;
  start?: number;
  end?: number;
  quote?: string;
}
export interface OpinionTargetReviewDto {
  id: string;
  itemId: string;
  previousTarget: OpinionTargetDto;
  newTarget: OpinionTargetDto & { status: "confirmed"; artifactId: string; revisionId: string; fragmentId: string; start: number; end: number; quote: string };
  reviewedChangeIds: string[];
  reason: string;
}
export interface OpinionTargetReanchorPositionDto {
  artifactId: string;
  revisionId: string;
  fragmentId: string;
  start: number;
  end: number;
  quote: string;
}
export type OpinionSourceUpdateStatusDto =
  | "exact_preserved"
  | "exact_unconfirmed_pending"
  | "changed_pending"
  | "added_pending"
  | "removed_pending"
  | "ambiguous_pending";
export interface OpinionSourceUpdateDto {
  id: string;
  artifactId: string;
  fromRevisionId: string;
  toRevisionId: string;
  previousDraftId: string;
  entries: {
    id: string;
    status: OpinionSourceUpdateStatusDto;
    oldCommentIds: string[];
    newCommentIds: string[];
    reason: string;
  }[];
}
export interface OpinionChangeDto {
  id: string;
  itemIds: string[];
  artifactId: string;
  baseRevisionId: string;
  newRevisionId: string | null;
  receiptId: string | null;
  editIds: string[];
  afterRefs?: MaterialSourceRefDto[];
}
export interface OpinionItemDto {
  id: string;
  commentId: string;
  parentItemId: string | null;
  sourceSpan: { start: number; end: number; text: string };
  summary: string;
  category: OpinionCategoryDto | null;
  target: OpinionTargetDto;
  disposition: { kind: OpinionDispositionDto; reason: string };
  workStatus:
    | "not_started"
    | "requested"
    | "in_progress"
    | "blocked"
    | "candidate_ready";
  taskLinks: { kind: "literature" | "claim_check" | "analysis" | "results"; runId: string; candidateId: string | null; itemId: string | null }[];
  changes: OpinionChangeDto[];
  evidenceRefs: MaterialSourceRefDto[];
  resultRefs: ResultsSourceRefDto[];
}
export interface OpinionResponseDto {
  id: string;
  itemIds: string[];
  selected: boolean;
  text: string;
  status: "draft" | "needs_calibration" | "verified";
  staleReasons: string[];
  claimBindings: { id: string; kind: "revision" | "result" | "evidence"; referenceId: string; start: number; end: number; text: string }[];
  unverifiedClaims: string[];
}

export interface OpinionRoundDto {
  format: "sestina-opinion-round";
  schemaVersion: "1.0.0";
  projectId: string;
  roundId: string;
  version: number;
  previousDraftId: string | null;
  manuscript: {
    artifactId: string;
    revisionId: string;
    originalDigest: string;
    parsedDigest: string;
  };
  comments: OpinionCommentDto[];
  sourceUpdates: OpinionSourceUpdateDto[];
  targetReviews: OpinionTargetReviewDto[];
  items: OpinionItemDto[];
  unprocessed: { commentId: string; start: number; end: number; text: string; reason: string }[];
  responses: OpinionResponseDto[];
}
export interface OpinionMatrixRefDto {
  artifactId: string;
  revisionId: string;
  receiptId: string;
  roundCandidateId: string;
  draftCandidateId: string;
  roundId: string;
  itemIds: string[];
  active: boolean;
  invalidationReasons: string[];
  adoptedAt?: string;
}
export interface OpinionAdoptionDto {
  artifactId: string;
  artifactTitle?: string;
  revisionId: string;
  baseRevisionId?: string;
  receiptId: string;
  kind: "results" | "literature";
  active: boolean;
  fragments?: { sourceRef: MaterialSourceRefDto; excerpt: string; truncated: boolean }[];
  afterRefs?: MaterialSourceRefDto[];
  sourceRefs: MaterialSourceRefDto[];
  resultRefs: ResultsSourceRefDto[];
  runId?: string | null;
  candidateId?: string | null;
}
export interface OpinionPendingRevisionLinkDto {
  artifactId: string;
  revisionId: string;
  receiptId: string;
  itemIds: string[];
  title: string;
  reason: "revision_committed_link_repair_required";
}
export interface OpinionSourceRefreshGroupDto {
  status: "exact_unique" | "ambiguous" | "added" | "removed";
  oldCommentIds: string[];
  newCommentIds: string[];
  oldComments: OpinionCommentDto[];
  newComments: OpinionCommentDto[];
}
export interface OpinionSourceRefreshPreviewDto {
  candidateId: string;
  roundCandidateId: string;
  draftId: string;
  previewHash: string;
  groups: OpinionSourceRefreshGroupDto[];
  exactMappings: { oldCommentId: string; newCommentId: string }[];
}
export interface OpinionWorkspaceDto {
  candidateId: string;
  roundCandidateId: string;
  round: OpinionRoundDto;
  draftId: string | null;
  previewHash: string | null;
  invalidations: Record<string, unknown>[];
  availableMatrices: OpinionMatrixRefDto[];
  availableAdoptions: OpinionAdoptionDto[];
  pendingRevisionLinks: OpinionPendingRevisionLinkDto[];
}
export interface OpinionPreviewDto {
  candidateId: string;
  roundCandidateId: string;
  round: OpinionRoundDto;
  draftId: string;
  previewHash: string;
  matrixMarkdown: string;
  repliesMarkdown: string;
  diff: { before: string; after: string };
  invalidations: Record<string, unknown>[];
  availableMatrices: OpinionMatrixRefDto[];
  availableAdoptions: OpinionAdoptionDto[];
  pendingRevisionLinks: OpinionPendingRevisionLinkDto[];
}
export interface OpinionRevisionEditDto {
  id: string;
  itemIds: string[];
  selected: boolean;
  replacement: string;
  original: string;
  start: number;
  end: number;
  reason: string;
}
export interface OpinionRevisionPreviewDto {
  candidateId: string;
  draftId: string | null;
  previewHash: string | null;
  before: string;
  after: string;
  conflict: boolean;
  artifactId: string;
  revisionId: string;
  currentRevisionId: string;
  edits: OpinionRevisionEditDto[];
  selectedCount: number;
}
export function buildOpinionRevisionSaveInput(
  candidateId: string,
  opinionDraftId: string,
  expectedRevisionDraftId: string | null,
  sourceEdits: OpinionRevisionPreviewDto["edits"],
  replacements: Record<string, string>,
) {
  if (!candidateId || !opinionDraftId) throw Error("revision_preview_missing");
  const edits = sourceEdits.map((edit) => ({
    id: edit.id,
    itemIds: edit.itemIds,
    start: edit.start,
    end: edit.end,
    original: edit.original,
    replacement: replacements[edit.id] ?? edit.replacement,
    selected: edit.selected,
    reason: edit.reason,
  }));
  return {
    candidateId,
    opinionDraftId,
    expectedRevisionDraftId,
    itemIds: [...new Set(edits.flatMap((edit) => edit.itemIds))],
    edits,
  };
}

export function buildOpinionTargetReanchorInput(
  candidateId: string,
  draftId: string,
  itemId: string,
  target: OpinionTargetReanchorPositionDto,
  reason: string,
) {
  return {
    candidateId,
    draftId,
    itemId,
    target: {
      artifactId: target.artifactId,
      revisionId: target.revisionId,
      fragmentId: target.fragmentId,
      start: target.start,
      end: target.end,
      quote: target.quote,
    },
    reason,
  };
}

function record(value: unknown, code = "invalid_opinions_projection") {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error(code);
  return value as Record<string, unknown>;
}
function identity(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}
function text(value: unknown, max = 1_048_576): value is string {
  return typeof value === "string" && value.length <= max;
}
function int(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function oneOf<const T extends readonly string[]>(value: unknown, options: T): value is T[number] {
  return typeof value === "string" && options.includes(value);
}
function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
}
function array(value: unknown, max = 10000): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw Error("invalid_opinions_projection");
  return value;
}
function parseSourceRef(input: unknown): MaterialSourceRefDto {
  const value = record(input);
  const locator = record(value.locator);
  if (
    value.schemaVersion !== "1.0.0" ||
    !identity(value.projectId) ||
    !identity(value.artifactId) ||
    !identity(value.revisionId) ||
    !identity(value.fragmentId) ||
    !digest(value.digest) ||
    !digest(value.originalDigest) ||
    !oneOf(value.availability, ["parsed", "partial"] as const) ||
    !int(value.permissionVersion) ||
    !int(locator.start) || !int(locator.end) || locator.end < locator.start
  )
    throw Error("invalid_opinions_projection");
  return value as unknown as MaterialSourceRefDto;
}
function parseComment(input: unknown): OpinionCommentDto {
  const value = record(input);
  const sourceRef = parseSourceRef(value.sourceRef);
  const sourceStatus = value.sourceStatus ?? "current", supersededBy = value.supersededBy ?? null;
  if (
    !identity(value.id) || !text(value.text) ||
    !(value.author === null || text(value.author, 256)) ||
    !(value.date === null || text(value.date, 64)) ||
    !oneOf(sourceStatus, ["current", "superseded"] as const) ||
    !(supersededBy === null || identity(supersededBy)) ||
    (sourceStatus === "current" && supersededBy !== null) ||
    !int(value.start) || !int(value.end) || value.end < value.start ||
    value.end - value.start !== value.text.length ||
    sourceRef.fragmentId.length === 0
  ) throw Error("invalid_opinions_projection");
  return { ...value, sourceStatus, supersededBy } as unknown as OpinionCommentDto;
}
function parseTarget(input: unknown): OpinionTargetDto {
  const target = record(input);
  if (!oneOf(target.status, ["unlocated", "needs_confirmation", "confirmed"] as const)) throw Error("invalid_opinions_projection");
  if (target.status === "confirmed") {
    if (!identity(target.artifactId) || !identity(target.revisionId) || !identity(target.fragmentId) || !int(target.start) || !int(target.end) || target.end < target.start || !text(target.quote, 16384)) throw Error("invalid_opinions_projection");
    return target as unknown as OpinionTargetDto;
  }
  for (const key of ["artifactId", "revisionId", "fragmentId", "quote"]) if (target[key] !== undefined && !text(target[key], 16384)) throw Error("invalid_opinions_projection");
  for (const key of ["start", "end"]) if (target[key] !== undefined && !int(target[key])) throw Error("invalid_opinions_projection");
  const start = target.start, end = target.end;
  if (int(start) && int(end) && end < start) throw Error("invalid_opinions_projection");
  return target as unknown as OpinionTargetDto;
}
const SOURCE_UPDATE_STATUSES = ["exact_preserved", "exact_unconfirmed_pending", "changed_pending", "added_pending", "removed_pending", "ambiguous_pending"] as const;
function parseSourceUpdates(input: unknown): OpinionSourceUpdateDto[] {
  return array(input, 1000).map((raw) => {
    const update = record(raw);
    if (!identity(update.id) || !identity(update.artifactId) || !identity(update.fromRevisionId) || !identity(update.toRevisionId) || !identity(update.previousDraftId) || !Array.isArray(update.entries)) throw Error("invalid_opinions_projection");
    const entries = array(update.entries, 10000).map((entryRaw) => {
      const entry = record(entryRaw);
      if (!identity(entry.id) || !oneOf(entry.status, SOURCE_UPDATE_STATUSES) || !Array.isArray(entry.oldCommentIds) || !Array.isArray(entry.newCommentIds) || entry.oldCommentIds.some((id) => !identity(id)) || entry.newCommentIds.some((id) => !identity(id)) || !text(entry.reason, 2048)) throw Error("invalid_opinions_projection");
      if ((entry.status === "added_pending" && (entry.oldCommentIds.length || !entry.newCommentIds.length)) || (entry.status === "removed_pending" && (!entry.oldCommentIds.length || entry.newCommentIds.length)) || (["exact_preserved", "exact_unconfirmed_pending", "changed_pending"].includes(entry.status) && (!entry.oldCommentIds.length || !entry.newCommentIds.length))) throw Error("invalid_opinions_projection");
      return entry as unknown as OpinionSourceUpdateDto["entries"][number];
    });
    return { ...update, entries } as unknown as OpinionSourceUpdateDto;
  });
}
function parseItem(input: unknown, comments: Map<string, OpinionCommentDto>): OpinionItemDto {
  const value = record(input), sourceSpan = record(value.sourceSpan), disposition = record(value.disposition);
  parseTarget(value.target);
  const comment = comments.get(String(value.commentId));
  if (
    !identity(value.id) || !(value.parentItemId === null || identity(value.parentItemId)) || !comment || !int(sourceSpan.start) || !int(sourceSpan.end) ||
    sourceSpan.end < sourceSpan.start ||
    sourceSpan.end > comment.text.length ||
    !text(sourceSpan.text, 16384) ||
    sourceSpan.text !== comment.text.slice(sourceSpan.start, sourceSpan.end) ||
    !text(value.summary, 16384) ||
    !(value.category === null || oneOf(value.category, ["clarification", "evidence", "reanalyze", "method_scope", "format", "unclear"] as const)) ||
    !oneOf(disposition.kind, ["pending", "adopt", "partial", "explain", "disagree", "defer", "clarify"] as const) ||
    !text(disposition.reason, 16384) ||
    !oneOf(value.workStatus, ["not_started", "requested", "in_progress", "blocked", "candidate_ready"] as const)
  ) throw Error("invalid_opinions_projection");
  if (!Array.isArray(value.taskLinks) || !Array.isArray(value.changes) || !Array.isArray(value.evidenceRefs) || !Array.isArray(value.resultRefs)) throw Error("invalid_opinions_projection");
  for (const raw of value.taskLinks) {
    const task = record(raw);
    if (!oneOf(task.kind, ["literature", "claim_check", "analysis", "results"] as const) || !identity(task.runId) || !(task.candidateId === null || identity(task.candidateId)) || !(task.itemId === null || identity(task.itemId))) throw Error("invalid_opinions_projection");
  }
  for (const ref of value.evidenceRefs) parseSourceRef(ref);
  for (const ref of value.resultRefs) {
    const v = record(ref), output = record(v.output);
    if (!identity(v.runId) || !identity(v.jobAttemptId) || !identity(v.executionIdentity) || !identity(output.candidateId) || !identity(output.digest)) throw Error("invalid_opinions_projection");
  }
  for (const raw of value.changes) {
    const change = record(raw);
    if (!identity(change.id) || !Array.isArray(change.itemIds) || change.itemIds.some((id) => !identity(id)) || !change.itemIds.includes(value.id) || !identity(change.artifactId) || !identity(change.baseRevisionId) || !(change.newRevisionId === null || identity(change.newRevisionId)) || !(change.receiptId === null || identity(change.receiptId)) || !Array.isArray(change.editIds) || change.editIds.some((id) => !identity(id))) throw Error("invalid_opinions_projection");
    if (change.afterRefs !== undefined) {
      if (!Array.isArray(change.afterRefs)) throw Error("invalid_opinions_projection");
      for (const ref of change.afterRefs) {
        const parsed = parseSourceRef(ref);
        if (change.newRevisionId !== null && (parsed.artifactId !== change.artifactId || parsed.revisionId !== change.newRevisionId)) throw Error("invalid_opinions_projection");
      }
    }
  }
  return value as unknown as OpinionItemDto;
}
function parseRound(input: unknown): OpinionRoundDto {
  const value = record(input), manuscript = record(value.manuscript);
  if (
    value.format !== "sestina-opinion-round" || value.schemaVersion !== "1.0.0" ||
    !identity(value.projectId) || !identity(value.roundId) || !int(value.version) ||
    !(value.previousDraftId === null || identity(value.previousDraftId)) ||
    !identity(manuscript.artifactId) || !identity(manuscript.revisionId) ||
    !digest(manuscript.originalDigest) || !digest(manuscript.parsedDigest)
  ) throw Error("invalid_opinions_projection");
  const comments = array(value.comments).map(parseComment), commentMap = new Map(comments.map((item) => [item.id, item]));
  if (commentMap.size !== comments.length) throw Error("invalid_opinions_projection");
  const items = array(value.items).map((item) => parseItem(item, commentMap)), itemIds = new Set(items.map((item) => item.id));
  if (itemIds.size !== items.length) throw Error("invalid_opinions_projection");
  const responses = array(value.responses).map((raw) => {
    const response = record(raw);
    if (!identity(response.id) || !Array.isArray(response.itemIds) || response.itemIds.some((id) => !identity(id) || !itemIds.has(id)) || typeof response.selected !== "boolean" || !text(response.text, 65536) || !oneOf(response.status, ["draft", "needs_calibration", "verified"] as const) || !Array.isArray(response.staleReasons) || response.staleReasons.some((reason) => !text(reason, 2048)) || !Array.isArray(response.claimBindings) || !Array.isArray(response.unverifiedClaims)) throw Error("invalid_opinions_projection");
    const claimBindings = response.claimBindings.map((input) => {
      const binding = record(input);
      if (!identity(binding.id) || !oneOf(binding.kind, ["revision", "result", "evidence"] as const) || !identity(binding.referenceId) || !int(binding.start) || !int(binding.end) || binding.end < binding.start || !text(binding.text, 16384) || binding.text.length !== binding.end - binding.start) throw Error("invalid_opinions_projection");
      return binding as unknown as OpinionResponseDto["claimBindings"][number];
    });
    const unverifiedClaims = response.unverifiedClaims.map((claim) => { if (!text(claim, 4096)) throw Error("invalid_opinions_projection"); return claim; });
    if (response.status === "verified" && (response.staleReasons.length > 0 || unverifiedClaims.length > 0)) throw Error("invalid_opinions_projection");
    return { ...response, claimBindings, unverifiedClaims } as unknown as OpinionResponseDto;
  });
  if (new Set(responses.map((item) => item.id)).size !== responses.length) throw Error("invalid_opinions_projection");
  const targetReviews = array(value.targetReviews ?? []).map((raw) => {
    const review = record(raw), previousTarget = parseTarget(review.previousTarget), newTarget = parseTarget(review.newTarget);
    if (!identity(review.id) || !identity(review.itemId) || !itemIds.has(review.itemId) || newTarget.status !== "confirmed" || !Array.isArray(review.reviewedChangeIds) || review.reviewedChangeIds.some((id) => !identity(id)) || !text(review.reason, 16384) || !review.reason.trim()) throw Error("invalid_opinions_projection");
    const item = items.find((candidate) => candidate.id === review.itemId);
    if (!item || review.reviewedChangeIds.some((changeId) => !item.changes.some((change) => change.id === changeId))) throw Error("invalid_opinions_projection");
    return { ...review, previousTarget, newTarget } as unknown as OpinionTargetReviewDto;
  });
  if (new Set(targetReviews.map((review) => review.id)).size !== targetReviews.length) throw Error("invalid_opinions_projection");
  const unprocessed = array(value.unprocessed).map((raw) => {
    const row = record(raw), comment = identity(row.commentId) ? commentMap.get(row.commentId) : undefined;
    if (!comment || !int(row.start) || !int(row.end) || row.end < row.start || row.end > comment.text.length || !text(row.text, 16384) || row.text !== comment.text.slice(row.start, row.end) || !text(row.reason, 2048)) throw Error("invalid_opinions_projection");
    return row as unknown as OpinionRoundDto["unprocessed"][number];
  });
  if (items.some((item) => item.parentItemId && !items.some((parent) => parent.id === item.parentItemId && parent.commentId === item.commentId))) throw Error("invalid_opinions_projection");
  const sourceUpdates = parseSourceUpdates(value.sourceUpdates ?? []);
  for (const update of sourceUpdates) for (const entry of update.entries) {
    const oldComments = entry.oldCommentIds.map((id) => commentMap.get(id)), newComments = entry.newCommentIds.map((id) => commentMap.get(id));
    if (oldComments.some((comment) => comment?.sourceRef.artifactId !== update.artifactId || comment.sourceRef.revisionId !== update.fromRevisionId) || newComments.some((comment) => comment?.sourceRef.artifactId !== update.artifactId || comment.sourceRef.revisionId !== update.toRevisionId)) throw Error("invalid_opinions_projection");
    if (entry.status === "exact_preserved" && (entry.oldCommentIds.length !== 1 || entry.newCommentIds.length !== 1 || entry.oldCommentIds[0] === entry.newCommentIds[0])) throw Error("invalid_opinions_projection");
    if (["exact_unconfirmed_pending", "changed_pending", "ambiguous_pending"].includes(entry.status) && (!entry.oldCommentIds.length || !entry.newCommentIds.length)) throw Error("invalid_opinions_projection");
  }
  return { ...value, comments, sourceUpdates, targetReviews, items, unprocessed, responses } as unknown as OpinionRoundDto;
}
function parseMatrices(input: unknown): OpinionMatrixRefDto[] {
  return array(input).map((raw) => {
    const matrix = record(raw);
    if (!identity(matrix.artifactId) || !identity(matrix.revisionId) || !identity(matrix.receiptId) || !identity(matrix.roundCandidateId) || !identity(matrix.draftCandidateId) || !identity(matrix.roundId) || !Array.isArray(matrix.itemIds) || matrix.itemIds.some((id) => !identity(id)) || typeof matrix.active !== "boolean" || !Array.isArray(matrix.invalidationReasons) || matrix.invalidationReasons.some((reason) => !text(reason, 2048))) throw Error("invalid_opinions_projection");
    return matrix as unknown as OpinionMatrixRefDto;
  });
}
function parseAdoptions(input: unknown): OpinionAdoptionDto[] {
  return array(input).map((raw) => {
    const adoption = record(raw);
    if (!identity(adoption.artifactId) || !(adoption.artifactTitle === undefined || text(adoption.artifactTitle, 1024)) || !identity(adoption.revisionId) || !(adoption.baseRevisionId === undefined || identity(adoption.baseRevisionId)) || !identity(adoption.receiptId) || !["results", "literature"].includes(String(adoption.kind)) || typeof adoption.active !== "boolean" || !(adoption.runId === undefined || adoption.runId === null || identity(adoption.runId)) || !(adoption.candidateId === undefined || adoption.candidateId === null || identity(adoption.candidateId))) throw Error("invalid_opinions_projection");
    const fragments = adoption.fragments === undefined ? undefined : array(adoption.fragments).map((input) => {
      const fragment = record(input);
      if (!text(fragment.excerpt, 16384) || typeof fragment.truncated !== "boolean") throw Error("invalid_opinions_projection");
      const sourceRef = parseSourceRef(fragment.sourceRef);
      if (sourceRef.artifactId !== adoption.artifactId || sourceRef.revisionId !== adoption.revisionId) throw Error("invalid_opinions_projection");
      return { sourceRef, excerpt: fragment.excerpt, truncated: fragment.truncated };
    });
    const afterRefs = adoption.afterRefs === undefined ? undefined : array(adoption.afterRefs).map(parseSourceRef);
    if (afterRefs?.some((ref) => ref.artifactId !== adoption.artifactId || ref.revisionId !== adoption.revisionId)) throw Error("invalid_opinions_projection");
    if (adoption.sourceRefs !== undefined && !Array.isArray(adoption.sourceRefs) || adoption.resultRefs !== undefined && !Array.isArray(adoption.resultRefs)) throw Error("invalid_opinions_projection");
    const sourceRefs = adoption.sourceRefs === undefined ? fragments?.map((fragment) => fragment.sourceRef) ?? [] : array(adoption.sourceRefs).map(parseSourceRef), resultRefs = (adoption.resultRefs === undefined ? [] : array(adoption.resultRefs)).map((input) => {
      const ref = record(input), output = record(ref.output);
      if (!["analysis-job", "pi-analysis-job"].includes(String(ref.sourceKind)) || !identity(ref.runId) || !identity(ref.jobAttemptId) || !identity(ref.executionIdentity) || !identity(output.candidateId) || !identity(output.name) || !identity(output.digest) || !int(output.bytes)) throw Error("invalid_opinions_projection");
      return input as ResultsSourceRefDto;
    });
    return { ...adoption, ...(fragments ? { fragments } : {}), ...(afterRefs ? { afterRefs } : {}), runId: adoption.runId ?? null, candidateId: adoption.candidateId ?? null, sourceRefs, resultRefs } as unknown as OpinionAdoptionDto;
  });
}
function parsePendingRevisionLinks(input: unknown): OpinionPendingRevisionLinkDto[] {
  return array(input).map((raw) => {
    const link = record(raw);
    if (!identity(link.artifactId) || !identity(link.revisionId) || !identity(link.receiptId) || !text(link.title, 1024) || link.reason !== "revision_committed_link_repair_required" || !Array.isArray(link.itemIds) || !link.itemIds.length || link.itemIds.some((id) => !identity(id))) throw Error("invalid_opinions_projection");
    return link as unknown as OpinionPendingRevisionLinkDto;
  });
}
function parseInvalidations(input: unknown): Record<string, unknown>[] {
  return array(input).map((row) => record(row));
}
export function decodeOpinionWorkspace(input: unknown): OpinionWorkspaceDto {
  decodeLocalJson(input);
  const value = record(input);
  if (!identity(value.candidateId) || !identity(value.roundCandidateId) || !(value.draftId === null || identity(value.draftId)) || !(value.previewHash === null || digest(value.previewHash))) throw Error("invalid_opinions_projection");
  const pendingRevisionLinks = parsePendingRevisionLinks(value.pendingRevisionLinks ?? []);
  return {
    candidateId: value.candidateId,
    roundCandidateId: value.roundCandidateId,
    round: parseRound(value.round),
    draftId: value.draftId,
    previewHash: value.previewHash ?? null,
    invalidations: parseInvalidations(value.invalidations),
    availableMatrices: parseMatrices(value.availableMatrices),
    availableAdoptions: parseAdoptions(value.availableAdoptions ?? []),
    pendingRevisionLinks,
  };
}
export function decodeOpinionSourceRefreshPreview(input: unknown): OpinionSourceRefreshPreviewDto {
  decodeLocalJson(input);
  const value = record(input);
  if (!identity(value.candidateId) || !identity(value.roundCandidateId) || !identity(value.draftId) || !digest(value.previewHash) || !Array.isArray(value.groups) || !Array.isArray(value.exactMappings)) throw Error("invalid_opinion_source_refresh_projection");
  const groups = array(value.groups).map((raw) => {
    const group = record(raw);
    if (!oneOf(group.status, ["exact_unique", "ambiguous", "added", "removed"] as const) || !Array.isArray(group.oldCommentIds) || !Array.isArray(group.newCommentIds)) throw Error("invalid_opinion_source_refresh_projection");
    const oldComments = array(group.oldComments).map(parseComment), newComments = array(group.newComments).map(parseComment);
    const oldCommentIds = array(group.oldCommentIds).map((id) => { if (!identity(id)) throw Error("invalid_opinion_source_refresh_projection"); return id; });
    const newCommentIds = array(group.newCommentIds).map((id) => { if (!identity(id)) throw Error("invalid_opinion_source_refresh_projection"); return id; });
    if (oldComments.length !== oldCommentIds.length || newComments.length !== newCommentIds.length || oldComments.some((comment, index) => comment.id !== oldCommentIds[index]) || newComments.some((comment, index) => comment.id !== newCommentIds[index])) throw Error("invalid_opinion_source_refresh_projection");
    if ((group.status === "added" && (oldCommentIds.length || !newCommentIds.length)) || (group.status === "removed" && (!oldCommentIds.length || newCommentIds.length)) || (group.status === "exact_unique" && (oldCommentIds.length !== 1 || newCommentIds.length !== 1))) throw Error("invalid_opinion_source_refresh_projection");
    return { status: group.status, oldCommentIds, newCommentIds, oldComments, newComments };
  });
  const exactMappings = array(value.exactMappings).map((raw) => {
    const mapping = record(raw);
    if (!identity(mapping.oldCommentId) || !identity(mapping.newCommentId) || !groups.some((group) => group.status === "exact_unique" && group.oldCommentIds[0] === mapping.oldCommentId && group.newCommentIds[0] === mapping.newCommentId)) throw Error("invalid_opinion_source_refresh_projection");
    return { oldCommentId: mapping.oldCommentId, newCommentId: mapping.newCommentId };
  });
  if (new Set(exactMappings.map((mapping) => mapping.oldCommentId)).size !== exactMappings.length || new Set(exactMappings.map((mapping) => mapping.newCommentId)).size !== exactMappings.length) throw Error("invalid_opinion_source_refresh_projection");
  return { candidateId: value.candidateId, roundCandidateId: value.roundCandidateId, draftId: value.draftId, previewHash: value.previewHash, groups, exactMappings };
}
export function decodeOpinionPreview(input: unknown): OpinionPreviewDto {
  decodeLocalJson(input);
  const value = record(input), diff = record(value.diff);
  if (!identity(value.candidateId) || !identity(value.roundCandidateId) || !identity(value.draftId) || !digest(value.previewHash) || !text(value.matrixMarkdown) || !text(value.repliesMarkdown) || !text(diff.before) || !text(diff.after)) throw Error("invalid_opinions_projection");
  return { ...value, round: parseRound(value.round), invalidations: parseInvalidations(value.invalidations), availableMatrices: parseMatrices(value.availableMatrices), availableAdoptions: parseAdoptions(value.availableAdoptions ?? []), pendingRevisionLinks: parsePendingRevisionLinks(value.pendingRevisionLinks ?? []) } as unknown as OpinionPreviewDto;
}
export function decodeOpinionRevisionPreview(input: unknown): OpinionRevisionPreviewDto {
  decodeLocalJson(input);
  const value = record(input);
  if (!identity(value.candidateId) || !(value.draftId === null || identity(value.draftId)) || !(value.previewHash === null || digest(value.previewHash)) || !text(value.before) || !text(value.after) || typeof value.conflict !== "boolean" || !identity(value.artifactId) || !identity(value.revisionId) || !identity(value.currentRevisionId) || !Array.isArray(value.edits) || !int(value.selectedCount)) throw Error("invalid_opinion_revision_projection");
  for (const raw of value.edits) {
    const edit = record(raw);
    if (!identity(edit.id) || !Array.isArray(edit.itemIds) || !edit.itemIds.length || edit.itemIds.some((id) => !identity(id)) || typeof edit.selected !== "boolean" || !text(edit.replacement, 16384) || !text(edit.original, 16384) || !int(edit.start) || !int(edit.end) || edit.end < edit.start || !text(edit.reason, 16384)) throw Error("invalid_opinion_revision_projection");
  }
  return value as unknown as OpinionRevisionPreviewDto;
}
