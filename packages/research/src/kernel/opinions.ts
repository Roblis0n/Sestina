import {
  agentFail,
  agentId,
  agentInt,
} from "./agent.js";
import { parseMaterialSourceRef, type MaterialSourceRef } from "../artifact/managed-material.js";
import { kernelHash, kernelRecord, kernelText, kernelSha, KernelFault } from "./records.js";
import { parseResultsSourceRef, type ResultsSourceRef } from "./results.js";

export const OPINION_SCHEMA = "1.0.0" as const;
export const OPINION_CATEGORIES = [
  "clarification",
  "evidence",
  "reanalyze",
  "method_scope",
  "format",
  "unclear",
] as const;
export type OpinionCategory = (typeof OPINION_CATEGORIES)[number];
export const OPINION_DISPOSITIONS = [
  "pending",
  "adopt",
  "partial",
  "explain",
  "disagree",
  "defer",
  "clarify",
] as const;
export type OpinionDispositionKind = (typeof OPINION_DISPOSITIONS)[number];
export const OPINION_WORK_STATES = [
  "not_started",
  "requested",
  "in_progress",
  "blocked",
  "candidate_ready",
] as const;
export type OpinionWorkState = (typeof OPINION_WORK_STATES)[number];
export type OpinionTarget =
  | { status: "unlocated" }
  | { status: "needs_confirmation"; artifactId?: string; revisionId?: string; fragmentId?: string; start?: number; end?: number; quote?: string }
  | { status: "confirmed"; artifactId: string; revisionId: string; fragmentId: string; start: number; end: number; quote: string };
function opinionRecordFault(): never { throw new KernelFault("invalid_record"); }
export interface OpinionTargetReview {
  id: string;
  itemId: string;
  previousTarget: OpinionTarget;
  newTarget: Extract<OpinionTarget, { status: "confirmed" }>;
  reviewedChangeIds: string[];
  reason: string;
}

export interface OpinionManuscriptRef {
  artifactId: string;
  revisionId: string;
  originalDigest: string;
  parsedDigest: string;
}
export interface OpinionComment {
  id: string;
  text: string;
  author: string | null;
  date: string | null;
  sourceRef: MaterialSourceRef;
  /** UTF-16 offsets relative to sourceRef.fragmentId. End is exclusive. */
  start: number;
  end: number;
  sourceStatus: "current" | "superseded";
  supersededBy: string | null;
}
export interface OpinionSourceInputComment {
  sourceRef: MaterialSourceRef;
  start: number;
  end: number;
  author?: string | null;
  date?: string | null;
}
export type OpinionSourceRefreshEntryStatus = "exact_preserved" | "exact_unconfirmed_pending" | "changed_pending" | "added_pending" | "removed_pending" | "ambiguous_pending";
export interface OpinionSourceRefreshEntry {
  id: string;
  status: OpinionSourceRefreshEntryStatus;
  oldCommentIds: string[];
  newCommentIds: string[];
  reason: string;
}
export interface OpinionSourceUpdate {
  id: string;
  artifactId: string;
  fromRevisionId: string;
  toRevisionId: string;
  previousDraftId: string;
  entries: OpinionSourceRefreshEntry[];
}
export interface OpinionTaskLink {
  kind: "literature" | "claim_check" | "analysis" | "results";
  runId: string;
  candidateId: string | null;
  itemId: string | null;
}
export interface OpinionRevisionBinding {
  id: string;
  itemIds: string[];
  artifactId: string;
  baseRevisionId: string;
  newRevisionId: string | null;
  receiptId: string | null;
  editIds: string[];
  /** Exact passages from the adopted after-version used to describe the change. */
  afterRefs: MaterialSourceRef[];
}
export interface OpinionItem {
  id: string;
  commentId: string;
  parentItemId: string | null;
  sourceSpan: { start: number; end: number; text: string };
  summary: string;
  category: OpinionCategory | null;
  target: OpinionTarget;
  disposition: { kind: OpinionDispositionKind; reason: string };
  /** This is author-entered workflow state, not proof that work is complete. */
  workStatus: OpinionWorkState;
  taskLinks: OpinionTaskLink[];
  changes: OpinionRevisionBinding[];
  evidenceRefs: MaterialSourceRef[];
  resultRefs: ResultsSourceRef[];
}
export interface OpinionUnprocessedRange {
  id: string;
  commentId: string;
  start: number;
  end: number;
  text: string;
  reason: string;
}
export interface OpinionClaimBinding {
  id: string;
  kind: "revision" | "result" | "evidence";
  referenceId: string;
  start: number;
  end: number;
  text: string;
}
export interface OpinionResponse {
  id: string;
  itemIds: string[];
  selected: boolean;
  text: string;
  status: "draft" | "needs_calibration" | "verified";
  staleReasons: string[];
  claimBindings: OpinionClaimBinding[];
  unverifiedClaims: string[];
}
export interface OpinionRound {
  format: "sestina-opinion-round";
  schemaVersion: typeof OPINION_SCHEMA;
  projectId: string;
  roundId: string;
  version: number;
  previousDraftId: string | null;
  manuscript: OpinionManuscriptRef;
  comments: OpinionComment[];
  sourceUpdates: OpinionSourceUpdate[];
  /** Server-written audit of author-confirmed manuscript target reanchors. */
  targetReviews: OpinionTargetReview[];
  items: OpinionItem[];
  unprocessed: OpinionUnprocessedRange[];
  responses: OpinionResponse[];
}
export interface OpinionSourceRefreshMapping {
  oldCommentId: string;
  newCommentId: string;
  mode: "preserve_exact" | "relate_changed";
}
export interface OpinionSourceRefreshGroup {
  status: "exact_unique" | "ambiguous" | "added" | "removed";
  oldCommentIds: string[];
  newCommentIds: string[];
  oldComments: Pick<OpinionComment, "id" | "text" | "author" | "date" | "sourceRef" | "start" | "end">[];
  newComments: Pick<OpinionComment, "id" | "text" | "author" | "date" | "sourceRef" | "start" | "end">[];
}
export interface OpinionSourceRefreshPreview {
  candidateId: string;
  roundCandidateId: string;
  draftId: string;
  previewHash: string;
  source: { artifactId: string; revisionId: string };
  groups: OpinionSourceRefreshGroup[];
  exactMappings: { oldCommentId: string; newCommentId: string }[];
}
export interface OpinionAdoptedMatrixRef {
  artifactId: string;
  revisionId: string;
  receiptId: string;
  roundCandidateId: string;
  draftCandidateId: string;
  roundId: string;
  itemIds: string[];
  active: boolean;
  invalidationReasons: string[];
}
export interface OpinionInvalidation {
  responseId: string;
  itemIds: string[];
  reason: string;
}
export interface OpinionDecompositionItem {
  id: string;
  commentId: string;
  start: number;
  end: number;
  quote: string;
  summary: string;
  category: OpinionCategory;
  target: { sourceKey: string; quote: string; start?: number; end?: number };
  suggestedDisposition: OpinionDispositionKind;
  rationale: string;
}
export interface OpinionDecompositionOutput {
  revision: 1;
  items: OpinionDecompositionItem[];
  unprocessed: { commentId: string; start: number; end: number; quote: string; reason: string }[];
}
export interface OpinionReplyOutput {
  revision: 1;
  responses: {
    id: string;
    itemIds: string[];
    text: string;
    claimBindings: OpinionClaimBinding[];
    unverifiedClaims: string[];
  }[];
}

function stringId(value: unknown) {
  kernelText(value, 128);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(value)) throw new KernelFault("invalid_record");
}
function list(value: unknown, maximum: number, required = false): unknown[] {
  if (!Array.isArray(value) || value.length > maximum || (required && !value.length))
    throw new KernelFault("invalid_record");
  return value;
}
function parseManuscript(input: unknown): OpinionManuscriptRef {
  const v = kernelRecord(input, ["artifactId", "revisionId", "originalDigest", "parsedDigest"]);
  agentId(v.artifactId); agentId(v.revisionId); kernelSha(v.originalDigest); kernelSha(v.parsedDigest);
  return v as unknown as OpinionManuscriptRef;
}
function parseTarget(input: unknown): OpinionTarget {
  const v = kernelRecord(input, ["status", "artifactId", "revisionId", "fragmentId", "start", "end", "quote"]);
  if (v.status === "unlocated") return { status: "unlocated" };
  if (v.status !== "confirmed" && v.status !== "needs_confirmation") throw new KernelFault("invalid_record");
  for (const key of ["artifactId", "revisionId", "fragmentId"])
    if (v[key] !== undefined) agentId(v[key]);
  for (const key of ["start", "end"])
    if (v[key] !== undefined) agentInt(v[key]);
  if (v.quote !== undefined) kernelText(v.quote, 8192);
  if (v.status === "confirmed" && (
    typeof v.artifactId !== "string" || typeof v.revisionId !== "string" ||
    typeof v.fragmentId !== "string" || !Number.isSafeInteger(v.start) ||
    !Number.isSafeInteger(v.end) || Number(v.end) <= Number(v.start) || typeof v.quote !== "string" ||
    v.quote.length !== Number(v.end) - Number(v.start)
  )) throw new KernelFault("invalid_record");
  return v as unknown as OpinionTarget;
}
function parseTargetReview(input: unknown): OpinionTargetReview {
  const v = kernelRecord(input, ["id", "itemId", "previousTarget", "newTarget", "reviewedChangeIds", "reason"]);
  stringId(v.id); stringId(v.itemId);
  const previousTarget = parseTarget(v.previousTarget), newTarget = parseTarget(v.newTarget);
  if (newTarget.status !== "confirmed") throw new KernelFault("invalid_record");
  const reviewedChangeIds = list(v.reviewedChangeIds, 128); reviewedChangeIds.forEach(stringId);
  if (new Set(reviewedChangeIds).size !== reviewedChangeIds.length) throw new KernelFault("invalid_record");
  kernelText(v.reason, 4096, true);
  return { ...v, previousTarget, newTarget, reviewedChangeIds: reviewedChangeIds as string[] } as unknown as OpinionTargetReview;
}
function parseComment(input: unknown): OpinionComment {
  const v = kernelRecord(input, ["id", "text", "author", "date", "sourceRef", "start", "end", "sourceStatus", "supersededBy"]);
  stringId(v.id); kernelText(v.text, 16384); kernelIntSpan(v.start, v.end);
  if (v.text.length !== Number(v.end) - Number(v.start)) throw new KernelFault("invalid_record");
  if (v.author !== null) kernelText(v.author, 512);
  if (v.date !== null) kernelText(v.date, 256);
  const sourceStatus = v.sourceStatus ?? "current", supersededBy = v.supersededBy ?? null;
  if (sourceStatus !== "current" && sourceStatus !== "superseded") throw new KernelFault("invalid_record");
  if (supersededBy !== null) stringId(supersededBy);
  if (sourceStatus === "current" && supersededBy !== null) throw new KernelFault("invalid_record");
  const sourceRef = parseMaterialSourceRef(v.sourceRef);
  return { ...v, sourceRef, sourceStatus, supersededBy } as unknown as OpinionComment;
}
function kernelIntSpan(start: unknown, end: unknown) {
  agentInt(start); agentInt(end);
  if (end <= start) throw new KernelFault("invalid_record");
}
function parseTaskLink(input: unknown): OpinionTaskLink {
  const v = kernelRecord(input, ["kind", "runId", "candidateId", "itemId"]);
  if (!["literature", "claim_check", "analysis", "results"].includes(String(v.kind))) throw new KernelFault("invalid_record");
  agentId(v.runId);
  if (v.candidateId !== null) agentId(v.candidateId);
  if (v.itemId !== null) agentId(v.itemId);
  return v as unknown as OpinionTaskLink;
}
function parseRevisionBinding(input: unknown): OpinionRevisionBinding {
  const v = kernelRecord(input, ["id", "itemIds", "artifactId", "baseRevisionId", "newRevisionId", "receiptId", "editIds", "afterRefs"]);
  stringId(v.id);
  const itemIds = list(v.itemIds, 128, true); itemIds.forEach(stringId);
  agentId(v.artifactId); agentId(v.baseRevisionId);
  if ((v.newRevisionId === null) !== (v.receiptId === null)) throw new KernelFault("invalid_record");
  if (v.newRevisionId !== null) agentId(v.newRevisionId);
  if (v.receiptId !== null) agentId(v.receiptId);
  const editIds = list(v.editIds, 128); editIds.forEach(stringId);
  const afterRefs = list(v.afterRefs ?? [], 128).map(parseMaterialSourceRef);
  return { ...v, itemIds: itemIds as string[], editIds: editIds as string[], afterRefs } as unknown as OpinionRevisionBinding;
}
function parseItem(input: unknown): OpinionItem {
  const v = kernelRecord(input, ["id", "commentId", "parentItemId", "sourceSpan", "summary", "category", "target", "disposition", "workStatus", "taskLinks", "changes", "evidenceRefs", "resultRefs"]);
  stringId(v.id); stringId(v.commentId);
  if (v.parentItemId !== null) stringId(v.parentItemId);
  const span = kernelRecord(v.sourceSpan, ["start", "end", "text"]); kernelIntSpan(span.start, span.end); kernelText(span.text, 16384);
  kernelText(v.summary, 4096, true);
  if (v.category !== null && !(OPINION_CATEGORIES as readonly unknown[]).includes(v.category)) throw new KernelFault("invalid_record");
  const disposition = kernelRecord(v.disposition, ["kind", "reason"]);
  if (!(OPINION_DISPOSITIONS as readonly unknown[]).includes(disposition.kind)) throw new KernelFault("invalid_record");
  kernelText(disposition.reason, 4096, true);
  if (!(OPINION_WORK_STATES as readonly unknown[]).includes(v.workStatus)) throw new KernelFault("invalid_record");
  const taskLinks = list(v.taskLinks, 64).map(parseTaskLink), changes = list(v.changes, 128).map(parseRevisionBinding);
  const evidenceRefs = list(v.evidenceRefs, 64).map(parseMaterialSourceRef), resultRefs = list(v.resultRefs, 16).map(parseResultsSourceRef);
  return { ...v, sourceSpan: span, target: parseTarget(v.target), disposition, taskLinks, changes, evidenceRefs, resultRefs } as unknown as OpinionItem;
}
function parseUnprocessed(input: unknown): OpinionUnprocessedRange {
  const v = kernelRecord(input, ["id", "commentId", "start", "end", "text", "reason"]);
  stringId(v.id); stringId(v.commentId); kernelIntSpan(v.start, v.end); kernelText(v.text, 16384); kernelText(v.reason, 2048);
  if (v.text.length !== Number(v.end) - Number(v.start)) throw new KernelFault("invalid_record");
  return v as unknown as OpinionUnprocessedRange;
}
function parseClaimBinding(input: unknown): OpinionClaimBinding {
  const v = kernelRecord(input, ["id", "kind", "referenceId", "start", "end", "text"]);
  stringId(v.id); if (!["revision", "result", "evidence"].includes(String(v.kind))) throw new KernelFault("invalid_record");
  stringId(v.referenceId); kernelIntSpan(v.start, v.end); kernelText(v.text, 4096);
  if (v.text.length !== Number(v.end) - Number(v.start)) throw new KernelFault("invalid_record");
  return v as unknown as OpinionClaimBinding;
}
function parseResponse(input: unknown): OpinionResponse {
  const v = kernelRecord(input, ["id", "itemIds", "selected", "text", "status", "staleReasons", "claimBindings", "unverifiedClaims"]);
  stringId(v.id); const itemIds = list(v.itemIds, 128, true); itemIds.forEach(stringId);
  if (typeof v.selected !== "boolean") throw new KernelFault("invalid_record");
  kernelText(v.text, 16384, true);
  // Verified status is a projection of server-checked bindings, never accepted from a client.
  if (!(["draft", "needs_calibration", "verified"] as unknown[]).includes(v.status)) throw new KernelFault("invalid_record");
  const staleReasons = list(v.staleReasons, 32), unverifiedClaims = list(v.unverifiedClaims, 128);
  staleReasons.forEach((reason) => { kernelText(reason, 1024); }); unverifiedClaims.forEach((claim) => { kernelText(claim, 4096); });
  return { ...v, itemIds: itemIds as string[], staleReasons: staleReasons as string[], claimBindings: list(v.claimBindings, 128).map(parseClaimBinding), unverifiedClaims: unverifiedClaims as string[] } as unknown as OpinionResponse;
}

export function parseOpinionRound(input: unknown): OpinionRound {
  const v = kernelRecord(input, ["format", "schemaVersion", "projectId", "roundId", "version", "previousDraftId", "manuscript", "comments", "sourceUpdates", "targetReviews", "items", "unprocessed", "responses"]);
  if (v.format !== "sestina-opinion-round" || v.schemaVersion !== OPINION_SCHEMA) throw new KernelFault("invalid_record");
  agentId(v.projectId); stringId(v.roundId); agentInt(v.version);
  if (v.previousDraftId !== null) agentId(v.previousDraftId);
  const manuscript = parseManuscript(v.manuscript);
  const comments = list(v.comments, 128, true).map(parseComment), sourceUpdates = list(v.sourceUpdates ?? [], 128).map(parseSourceUpdate),
    targetReviews = list(v.targetReviews ?? [], 512).map(parseTargetReview),
    items = list(v.items, 512).map(parseItem), unprocessed = list(v.unprocessed, 512).map(parseUnprocessed), responses = list(v.responses, 512).map(parseResponse);
  if (new Set(comments.map((c) => c.id)).size !== comments.length || new Set(items.map((i) => i.id)).size !== items.length || new Set(responses.map((r) => r.id)).size !== responses.length) throw new KernelFault("invalid_record");
  const commentById = new Map(comments.map((comment) => [comment.id, comment]));
  for (const comment of comments) {
    if (comment.text.length !== comment.end - comment.start || comment.start < 0 || comment.end > comment.sourceRef.locator.end - comment.sourceRef.locator.start) throw new KernelFault("invalid_record");
  }
  const commentIds = new Set(comments.map((comment) => comment.id));
  for (const comment of comments) if (comment.supersededBy !== null && !commentIds.has(comment.supersededBy)) throw new KernelFault("invalid_record");
  if (new Set(sourceUpdates.map((update) => update.id)).size !== sourceUpdates.length) throw new KernelFault("invalid_record");
  for (const update of sourceUpdates) for (const entry of update.entries) {
    if (entry.oldCommentIds.some((id) => !commentIds.has(id)) || entry.newCommentIds.some((id) => !commentIds.has(id))) throw new KernelFault("invalid_record");
    const oldComments = entry.oldCommentIds.map((id) => comments.find((comment) => comment.id === id) ?? opinionRecordFault());
    const newComments = entry.newCommentIds.map((id) => comments.find((comment) => comment.id === id) ?? opinionRecordFault());
    if (oldComments.some((comment) => comment.sourceRef.artifactId !== update.artifactId || comment.sourceRef.revisionId !== update.fromRevisionId || comment.sourceStatus !== "superseded") ||
      newComments.some((comment) => comment.sourceRef.artifactId !== update.artifactId || comment.sourceRef.revisionId !== update.toRevisionId || comment.sourceStatus !== "current")) throw new KernelFault("invalid_record");
    if (entry.status === "exact_preserved" || entry.status === "exact_unconfirmed_pending" || entry.status === "changed_pending") {
      const old = oldComments[0], next = newComments[0];
      if (old?.supersededBy !== next?.id || (entry.status !== "changed_pending" && old?.text !== next?.text) || (entry.status === "changed_pending" && old?.text === next?.text)) throw new KernelFault("invalid_record");
    }
    if (entry.status === "removed_pending" && oldComments.some((comment) => comment.supersededBy !== null)) throw new KernelFault("invalid_record");
    if (entry.status === "ambiguous_pending" && oldComments.some((comment) => comment.supersededBy !== null)) throw new KernelFault("invalid_record");
  }
  for (const item of items) {
    const comment = commentById.get(item.commentId); if (!comment) throw new KernelFault("invalid_record");
    if (item.sourceSpan.end > comment.text.length || comment.text.slice(item.sourceSpan.start, item.sourceSpan.end) !== item.sourceSpan.text) throw new KernelFault("invalid_record");
    if (item.parentItemId) {
      const parent = items.find((candidate) => candidate.id === item.parentItemId);
      if (parent?.commentId !== item.commentId) throw new KernelFault("invalid_record");
    }
    for (const change of item.changes) if (!change.itemIds.includes(item.id)) throw new KernelFault("invalid_record");
  }
  if (new Set(targetReviews.map((review) => review.id)).size !== targetReviews.length || targetReviews.some((review) => !items.some((item) => item.id === review.itemId))) throw new KernelFault("invalid_record");
  for (const review of targetReviews) {
    const item = items.find((row) => row.id === review.itemId) ?? opinionRecordFault();
    if (review.newTarget.artifactId !== manuscript.artifactId || review.reviewedChangeIds.some((id) =>
      !item.changes.some((change) => change.id === id && change.itemIds.includes(item.id)))) throw new KernelFault("invalid_record");
  }
  for (const range of unprocessed) {
    const comment = commentById.get(range.commentId); if (!comment || range.end > comment.text.length || comment.text.slice(range.start, range.end) !== range.text) throw new KernelFault("invalid_record");
  }
  for (const response of responses) if (response.itemIds.some((id) => !items.some((item) => item.id === id))) throw new KernelFault("invalid_record");
  for (const item of items) for (const response of responses) if (response.itemIds.includes(item.id) && !item.changes.every((change) => change.itemIds.includes(item.id))) throw new KernelFault("invalid_record");
  return { ...v, manuscript, comments, sourceUpdates, targetReviews, items, unprocessed, responses } as unknown as OpinionRound;
}


function parseSourceRefreshEntry(input: unknown): OpinionSourceRefreshEntry {
  const v = kernelRecord(input, ["id", "status", "oldCommentIds", "newCommentIds", "reason"]);
  stringId(v.id);
  const statuses: OpinionSourceRefreshEntryStatus[] = ["exact_preserved", "exact_unconfirmed_pending", "changed_pending", "added_pending", "removed_pending", "ambiguous_pending"];
  if (!statuses.includes(v.status as OpinionSourceRefreshEntryStatus)) throw new KernelFault("invalid_record");
  const oldCommentIds = list(v.oldCommentIds, 128), newCommentIds = list(v.newCommentIds, 128);
  oldCommentIds.forEach(stringId); newCommentIds.forEach(stringId); kernelText(v.reason, 1024);
  if ((v.status === "added_pending" && (oldCommentIds.length || !newCommentIds.length)) ||
    (v.status === "removed_pending" && (!oldCommentIds.length || newCommentIds.length)) ||
    ((v.status === "exact_preserved" || v.status === "exact_unconfirmed_pending" || v.status === "changed_pending") && (oldCommentIds.length !== 1 || newCommentIds.length !== 1)) ||
    (v.status === "ambiguous_pending" && (!oldCommentIds.length || !newCommentIds.length))) throw new KernelFault("invalid_record");
  return { ...v, oldCommentIds: oldCommentIds as string[], newCommentIds: newCommentIds as string[] } as unknown as OpinionSourceRefreshEntry;
}
function parseSourceUpdate(input: unknown): OpinionSourceUpdate {
  const v = kernelRecord(input, ["id", "artifactId", "fromRevisionId", "toRevisionId", "previousDraftId", "entries"]);
  stringId(v.id); agentId(v.artifactId); agentId(v.fromRevisionId); agentId(v.toRevisionId); agentId(v.previousDraftId);
  if (!Array.isArray(v.entries) || v.entries.length > 512) throw new KernelFault("invalid_record");
  return { ...v, entries: v.entries.map(parseSourceRefreshEntry) } as unknown as OpinionSourceUpdate;
}

export function parseOpinionAdoptedMatrix(input: unknown): OpinionAdoptedMatrixRef {
  const v = kernelRecord(input, ["artifactId", "revisionId", "receiptId", "roundCandidateId", "draftCandidateId", "roundId", "itemIds", "active", "invalidationReasons"]);
  agentId(v.artifactId); agentId(v.revisionId); agentId(v.receiptId); agentId(v.roundCandidateId); agentId(v.draftCandidateId); stringId(v.roundId);
  const itemIds = list(v.itemIds, 128, true); itemIds.forEach(stringId);
  if (typeof v.active !== "boolean") throw new KernelFault("invalid_record");
  const invalidationReasons = list(v.invalidationReasons, 32); invalidationReasons.forEach((r) => { kernelText(r, 1024); });
  return { ...v, itemIds: itemIds as string[], invalidationReasons: invalidationReasons as string[] } as unknown as OpinionAdoptedMatrixRef;
}

export function opinionCommentId(sourceRef: MaterialSourceRef, start: number, end: number, text: string) {
  return `opn_comment_${kernelHash({ sourceRef, start, end, text }).slice(0, 24)}`;
}
export function opinionItemId(commentId: string, start: number, end: number, text: string) {
  return `opn_item_${kernelHash({ commentId, start, end, text }).slice(0, 24)}`;
}
export function parseOpinionDecompositionOutput(input: unknown) {
  const v = kernelRecord(input, ["revision", "items", "unprocessed"]);
  agentInt(v.revision); if (v.revision !== 1) agentFail("invalid_record");
  const items = list(v.items, 512).map((raw) => {
    const item = kernelRecord(raw, ["id", "commentId", "start", "end", "quote", "summary", "category", "target", "suggestedDisposition", "rationale"]);
    stringId(item.id); stringId(item.commentId); kernelIntSpan(item.start, item.end); kernelText(item.quote, 16384); kernelText(item.summary, 4096, true);
    if (!(OPINION_CATEGORIES as readonly unknown[]).includes(item.category)) throw new KernelFault("invalid_record");
    const target = kernelRecord(item.target, ["sourceKey", "quote", "start", "end"]); kernelText(target.sourceKey, 512); kernelText(target.quote, 8192, true);
    if (target.start !== undefined) agentInt(target.start); if (target.end !== undefined) agentInt(target.end);
    if ((target.start === undefined) !== (target.end === undefined)) throw new KernelFault("invalid_record");
    if (!OPINION_DISPOSITIONS.includes(item.suggestedDisposition as OpinionDispositionKind)) throw new KernelFault("invalid_record");
    kernelText(item.rationale, 2048, true);
    return item;
  });
  const unprocessed = list(v.unprocessed, 512).map((raw) => {
    const row = kernelRecord(raw, ["commentId", "start", "end", "quote", "reason"]); stringId(row.commentId); kernelIntSpan(row.start, row.end); kernelText(row.quote, 16384); kernelText(row.reason, 2048); return row;
  });
  return { revision: 1 as const, items: items as unknown as OpinionDecompositionItem[], unprocessed: unprocessed as unknown as OpinionDecompositionOutput["unprocessed"] };
}

export function parseOpinionReplyOutput(input: unknown) {
  const v = kernelRecord(input, ["revision", "responses"]); agentInt(v.revision); if (v.revision !== 1) agentFail("invalid_record");
  const responses = list(v.responses, 512).map((raw) => {
    const row = kernelRecord(raw, ["id", "itemIds", "text", "claimBindings", "unverifiedClaims"]);
    stringId(row.id); const itemIds = list(row.itemIds, 128, true); itemIds.forEach(stringId); kernelText(row.text, 16384, true);
    const claimBindings = list(row.claimBindings, 128).map(parseClaimBinding), unverifiedClaims = list(row.unverifiedClaims, 128); unverifiedClaims.forEach((claim) => { kernelText(claim, 4096); });
    return { id: row.id, itemIds: itemIds as string[], text: row.text, claimBindings, unverifiedClaims: unverifiedClaims as string[] };
  });
  if (new Set(responses.map((r) => r.id)).size !== responses.length) agentFail("invalid_record");
  return { revision: 1 as const, responses } as OpinionReplyOutput;
}

const cell = (value: string) => value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
export function renderOpinionMatrix(roundInput: OpinionRound) {
  const round = parseOpinionRound(roundInput), comments = new Map(round.comments.map((c) => [c.id, c]));
  const lines = [
    "# 意见处置矩阵 / Opinion disposition matrix",
    "",
    `稿件版本 / Manuscript: ${round.manuscript.artifactId}@${round.manuscript.revisionId}`,
    "",
    "| Item | Original comment | Sub-item / author summary | Category | Target | Author disposition | Work state | Linked changes / evidence |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...round.items.map((item) => {
      const comment = comments.get(item.commentId) ?? opinionRecordFault();
      const origin = `${comment.author ?? "作者未知"} · ${comment.date ?? "日期未知"} · ${comment.sourceRef.artifactId}@${comment.sourceRef.revisionId}:${comment.start}-${comment.end}`;
      const target = item.target.status === "confirmed" ? `${item.target.artifactId}@${item.target.revisionId}:${item.target.start}-${item.target.end} “${item.target.quote}”` : item.target.status;
      const sources = [
        ...item.changes.map((change) => change.newRevisionId ? `${change.artifactId}@${change.newRevisionId} receipt=${change.receiptId}` : `${change.artifactId}@${change.baseRevisionId} candidate`),
        ...item.resultRefs.map((ref) => `result:${ref.runId}/${ref.jobAttemptId}`),
        ...item.evidenceRefs.map((ref) => `evidence:${ref.artifactId}@${ref.revisionId}`),
      ];
      return `| ${cell(item.id)} | ${cell(`${comment.text}\n\n${origin}`)} | ${cell(`${item.sourceSpan.text}\n\n${item.summary}`)} | ${cell(item.category ?? "未分类 / unclassified")} | ${cell(target)} | ${cell(`${item.disposition.kind}: ${item.disposition.reason}`)} | ${cell(item.workStatus)} | ${cell(sources.join("; ") || "—")} |`;
    }),
    "",
    "## 未拆解或待处理范围 / Unprocessed or unresolved ranges",
    "",
    ...(round.unprocessed.length ? round.unprocessed.map((range) => `- ${cell(range.text)} — ${cell(range.reason)}`) : ["- None recorded; this does not establish that all source requirements were found."]),
    "",
    "候选、分析完成与已采纳修订分别记录；采纳意见不证明科学结论。 / Candidates, completed analyses and adopted revisions are tracked separately. Adoption does not establish scientific validity.",
  ];
  return lines.join("\n");
}
export function renderOpinionReplies(roundInput: OpinionRound) {
  const round = parseOpinionRound(roundInput), items = new Map(round.items.map((item) => [item.id, item])), comments = new Map(round.comments.map((c) => [c.id, c]));
  const selected = round.responses.filter((response) => response.selected);
  return [
    "# 逐条回复 / Point-by-point response",
    "",
    ...selected.flatMap((response) => {
      const first = items.get(response.itemIds[0] ?? "");
      const comment = first ? comments.get(first.commentId) : undefined;
      const refs = response.claimBindings.map((claim) => `${claim.kind}:${claim.referenceId} — ${claim.text}`);
      return [
        `## ${response.itemIds.join(", ")}`,
        "",
        `意见原文 / Original comment: ${comment?.text ?? "来源缺失"}`,
        "",
        `作者处置 / Author disposition: ${response.itemIds.map((id) => { const item = items.get(id); return `${id}: ${item?.disposition.kind ?? "unknown"}${item?.disposition.reason ? ` (${item.disposition.reason})` : ""}`; }).join("; ")}`,
        "",
        `回复 / Response (${response.status === "verified" && !response.staleReasons.length && !response.unverifiedClaims.length ? "verified" : response.status === "needs_calibration" || response.staleReasons.length ? "needs calibration" : "draft"}):`,
        "",
        response.text || "[未填写回复 / Response not written]",
        "",
        `${response.status === "verified" && !response.staleReasons.length && !response.unverifiedClaims.length ? "Current verified action bindings / 当前已核验动作依据" : "Historical or unverified action bindings / 历史或待核验动作依据"}: ${refs.length ? refs.join("; ") : "none"}`,
        ...(response.unverifiedClaims.length ? ["", "Unverified statements / 待核查声明:", "", ...response.unverifiedClaims.map((claim) => `- ${claim}`)] : []),
        ...(response.staleReasons.length ? ["", `Needs re-review / 需要复核: ${response.staleReasons.join("; ")}`] : []),
        "",
      ];
    }),
    "用户采纳回复不表示审稿人认可或结论已证实。 / User adoption of this response does not imply reviewer acceptance or scientific validation.",
  ].join("\n");
}
