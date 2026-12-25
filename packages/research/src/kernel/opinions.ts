import {
  agentFail,
  agentId,
  agentInt,
} from "./agent.js";
import { parseMaterialSourceRef, type MaterialSourceRef } from "../artifact/managed-material.js";
import { kernelHash, kernelRecord, kernelText, kernelSha, kernelTime, KernelFault } from "./records.js";
import { parseResultsSourceRef, type ResultsSourceRef } from "./results.js";
import { parseReproductionRule, type OlsReproductionComparison, type OlsReproductionMetric, type ReproductionJudgment, type ReproductionRule } from "./reproduction.js";
import { parseManuscriptExternalLocator, type ManuscriptExternalLocator } from "./manuscript-reflow.js";
import { parseOpinionAuthorAssociation, type OpinionAuthorAssociation } from "./opinion-author-links.js";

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
  "not_applicable",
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
export type OpinionStructuredField = "text" | "figureCaption" | "figureAuthorExplanation" | "tableCell";
export interface OpinionStructuredLocation {
  manuscriptId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  receiptId: string;
  sectionId: string;
  blockId: string;
  field: OpinionStructuredField;
  cell?: { row: number; column: number };
  blockDigest?: string;
}
export interface OpinionStructuredManuscriptBinding {
  manuscriptId: string;
  draftId: string;
  receiptId: string;
  documentDigest: string;
}
export type OpinionTarget =
  | { status: "unlocated" }
  | { status: "needs_confirmation"; artifactId?: string; revisionId?: string; fragmentId?: string; start?: number; end?: number; quote?: string; structured?: OpinionStructuredLocation }
  | { status: "confirmed"; artifactId: string; revisionId: string; fragmentId?: string; start: number; end: number; quote: string; structured?: OpinionStructuredLocation };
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
  /** Exact KernelManuscripts document and adoption receipt when the round targets a structured manuscript. */
  structured?: OpinionStructuredManuscriptBinding;
}
export interface OpinionDocxCommentReply {
  commentId: string;
  parentCommentId?: string;
  text: string;
  reportedAuthor?: { author?: string | null; initials?: string | null };
  reportedDate?: string;
}
export interface OpinionDocxCommentOrigin {
  kind: "docx_comment";
  snapshotCandidateId: string;
  snapshotId: string;
  commentId: string;
  fileDigest: string;
  parserVersion: string;
  externalQuote: string;
  locator: ManuscriptExternalLocator;
  sourceRange: { start: number | null; end: number | null; coordinateSpace: "document_visible_text" | "anchored_node"; bookmark?: string };
  mapping: {
    status: "confirmed_candidate" | "requires_confirmation" | "unsupported" | "orphaned";
    sectionId?: string;
    blockId?: string;
    nodeId?: string;
    field?: "text" | "figureCaption" | "figureAuthorExplanation" | "tableCell" | null;
    cell?: { row: number; column: number };
    start?: number;
    end?: number;
    quote?: string;
    reasonCodes: readonly string[];
  };
  reportedAuthor?: { author?: string | null; initials?: string | null };
  reportedDate?: string;
  externalState: {
    resolved: boolean | null;
    threaded: boolean;
    parentCommentId?: string;
    replies: readonly OpinionDocxCommentReply[];
    unsupportedParts: readonly string[];
  };
}
/** Relationship confirmed while comparing a returned Word thread with a sent delivery. */
export interface OpinionWordFollowUp {
  sentCandidateId: string;
  returnCandidateId: string;
  sentDigest: string;
  returnedDigest: string;
  sentParentCommentId: string;
  rootParagraphId: string;
  rootDurableId: string;
  firstReplyParagraphId: string;
  firstReplyDurableId: string;
  firstReplyAuthor: string;
  followUpParagraphId: string;
  followUpDurableId: string;
  originalCommentId: string;
  originalItemId: string;
  replyArtifactId: string;
  replyRevisionId: string;
  replyReceiptId: string;
  replyResponseId: string;
  /** Frozen delivery index used when the sent Word carries a migrated thread. */
  transferIndexCandidateId?: string;
  transferIndexDigest?: string;
}
export interface OpinionWordThreadState {
  id: string;
  itemId: string;
  originalCommentId: string;
  sent: { candidateId: string; digest: string; name: string };
  returned: { candidateId: string; digest: string; name: string };
  externalState: { sent: "open" | "resolved"; returned: "open" | "resolved" };
  reply: { artifactId: string; revisionId: string; receiptId: string; responseId: string; text: string; author: string };
  manuscript: { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId: string };
  indexCandidateId: string;
  indexDigest: string;
}
export interface OpinionComment {
  id: string;
  text: string;
  author: string | null;
  date: string | null;
  sourceRef: MaterialSourceRef | null;
  /** UTF-16 offsets relative to sourceRef.fragmentId, or comment body when docxOrigin is present. End is exclusive. */
  start: number;
  end: number;
  sourceStatus: "current" | "superseded";
  supersededBy: string | null;
  /** Snapshot scoped, untrusted file provenance for an imported Word comment. */
  docxOrigin?: OpinionDocxCommentOrigin;
  followUp?: OpinionWordFollowUp;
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
  /** Exact structured block or cell changes proven in the adopted manuscript document. */
  structuredTargets?: {
    editId: string;
    itemIds: readonly string[];
    manuscriptId: string;
    sectionId: string;
    blockId: string;
    field: OpinionStructuredField;
    cell?: { row: number; column: number };
    start: number;
    end: number;
    afterStart: number;
    afterEnd: number;
    before: string;
    after: string;
    baseBlockDigest: string;
    afterBlockDigest: string;
  }[];
}
/** Server-produced identity and frozen, inspectable comparison projection. */
export interface OpinionReproductionRef {
  schemaVersion: "1.0.0";
  reportId: string;
  contractId: string;
  contractDigest: string;
  targetId: string;
  targetDigest: string;
  comparisonDigest: string;
  artifactId: string;
  revisionId: string;
  receiptId: string;
  candidateId: string;
  reportDigest: string;
  runId: string | null;
  timing: "prospective" | "post_hoc";
  sourceRef: ResultsSourceRef | null;
  executionStatus: string;
  metric: string;
  reportedText: string;
  value: number | null;
  actual: number | null;
  rawActual: number | null;
  absoluteDifference: number | null;
  relativeDifference: number | null;
  unit: string | null;
  precision: string | null;
  judgment: ReproductionJudgment;
  comparisonReason: string | null;
  undefinedReason: string | null;
  missing: string[];
  rule: ReproductionRule;
  mappingSummary: string;
  scope: string | null;
  /** OLS-only target identity and separate numeric and condition states. */
  ols?: { termId: string | null; metric: OlsReproductionMetric | null; modelId: string | null;
    numericJudgment: ReproductionJudgment; conditions: OlsReproductionComparison["conditions"];
    valueStatus: OlsReproductionComparison["valueStatus"]; log10Probability: number | null };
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
  /** Absent on legacy snapshots; selection never implies a successful comparison. */
  reproductionRefs?: OpinionReproductionRef[];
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
  kind: "revision" | "result" | "evidence" | "author_basis";
  referenceId: string;
  start: number;
  end: number;
  text: string;
  author?: { reason: string; historical: boolean; basisDigest: string; itemIds: string[] };
}
export interface OpinionResponseBasisReview {
  id: string;
  itemIds: string[];
  basisDigest: string;
  reason: string;
}
export interface OpinionAuthorBasisSuggestion {
  associationId: string;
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
  basisReview?: OpinionResponseBasisReview;
  claimBindings: OpinionClaimBinding[];
  bindingHistory?: OpinionClaimBinding[];
  unverifiedClaims: string[];
}
export interface OpinionFollowUpReplyRef {
  artifactId: string;
  revisionId: string;
  receiptId: string;
  responseId: string;
}
export interface OpinionFollowUpDecision {
  itemId: string;
  action: "end" | "resume";
  decidedAt: string;
  actorId: string;
  reason?: string;
  availableReplies?: OpinionFollowUpReplyRef[];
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
  /** Kernel-verified associations to independently adopted author work. */
  authorAssociations?: OpinionAuthorAssociation[];
  authorAssociationHistory?: OpinionAuthorAssociation[];
  wordThreadStates?: OpinionWordThreadState[];
  followUpHistory?: OpinionFollowUpDecision[];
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
    authorBasisSuggestions?: OpinionAuthorBasisSuggestion[];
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
  const v = kernelRecord(input, ["artifactId", "revisionId", "originalDigest", "parsedDigest", "structured"]);
  agentId(v.artifactId); agentId(v.revisionId); kernelSha(v.originalDigest); kernelSha(v.parsedDigest);
  let structured: OpinionStructuredManuscriptBinding | undefined;
  if (v.structured !== undefined) {
    const value = kernelRecord(v.structured, ["manuscriptId", "draftId", "receiptId", "documentDigest"]);
    agentId(value.manuscriptId); agentId(value.draftId); agentId(value.receiptId); kernelSha(value.documentDigest);
    structured = value as unknown as OpinionStructuredManuscriptBinding;
  }
  return { artifactId: v.artifactId, revisionId: v.revisionId, originalDigest: v.originalDigest,
    parsedDigest: v.parsedDigest, ...(structured ? { structured } : {}) };
}
function parseCell(input: unknown) {
  const value = kernelRecord(input, ["row", "column"]); agentInt(value.row); agentInt(value.column);
  return { row: value.row, column: value.column };
}
function parseStructuredLocation(input: unknown): OpinionStructuredLocation {
  const value = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "sectionId", "blockId", "field", "cell", "blockDigest"]);
  for (const key of ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "sectionId", "blockId"]) agentId(value[key]);
  if (value.blockDigest !== undefined) kernelSha(value.blockDigest);
  if (!( ["text", "figureCaption", "figureAuthorExplanation", "tableCell"] as unknown[]).includes(value.field)) throw new KernelFault("invalid_record");
  const cell = value.cell === undefined ? undefined : parseCell(value.cell);
  if ((value.field === "tableCell") !== Boolean(cell)) throw new KernelFault("invalid_record");
  return { manuscriptId: value.manuscriptId as string, draftId: value.draftId as string, artifactId: value.artifactId as string,
    revisionId: value.revisionId as string, receiptId: value.receiptId as string, sectionId: value.sectionId as string,
    blockId: value.blockId as string, field: value.field as OpinionStructuredField, ...(cell ? { cell } : {}), ...(value.blockDigest !== undefined ? { blockDigest: value.blockDigest } : {}) };
}
function parseReportedAuthor(input: unknown) {
  const value = kernelRecord(input, ["author", "initials"]);
  if (value.author !== undefined && value.author !== null) kernelText(value.author, 512);
  if (value.initials !== undefined && value.initials !== null) kernelText(value.initials, 64);
  return { ...(value.author !== undefined ? { author: value.author } : {}), ...(value.initials !== undefined ? { initials: value.initials } : {}) };
}
function parseDocxReply(input: unknown): OpinionDocxCommentReply {
  const value = kernelRecord(input, ["commentId", "parentCommentId", "text", "reportedAuthor", "reportedDate"]);
  stringId(value.commentId); if (value.parentCommentId !== undefined) stringId(value.parentCommentId);
  kernelText(value.text, 2_097_152, true);
  if (value.reportedDate !== undefined) kernelText(value.reportedDate, 256);
  const reportedAuthor = value.reportedAuthor === undefined ? undefined : parseReportedAuthor(value.reportedAuthor);
  return { commentId: value.commentId as string, ...(value.parentCommentId !== undefined ? { parentCommentId: value.parentCommentId as string } : {}),
    text: value.text, ...(reportedAuthor ? { reportedAuthor } : {}), ...(value.reportedDate !== undefined ? { reportedDate: value.reportedDate } : {}) };
}
export function parseOpinionDocxCommentOrigin(input: unknown): OpinionDocxCommentOrigin {
  const value = kernelRecord(input, ["kind", "snapshotCandidateId", "snapshotId", "commentId", "fileDigest", "parserVersion", "externalQuote", "locator", "sourceRange", "mapping", "reportedAuthor", "reportedDate", "externalState"]);
  if (value.kind !== "docx_comment") throw new KernelFault("invalid_record");
  for (const key of ["snapshotCandidateId", "snapshotId", "commentId"]) stringId(value[key]);
  kernelSha(value.fileDigest); kernelText(value.parserVersion, 64); kernelText(value.externalQuote, 2_097_152, true);
  const locator = parseManuscriptExternalLocator(value.locator);
  const sourceRange = kernelRecord(value.sourceRange, ["start", "end", "coordinateSpace", "bookmark"]);
  if ((sourceRange.start === null) !== (sourceRange.end === null) || (sourceRange.start !== null && sourceRange.end !== null && (typeof sourceRange.start !== "number" || typeof sourceRange.end !== "number" || sourceRange.end <= sourceRange.start))) throw new KernelFault("invalid_record");
  if (sourceRange.start !== null) { agentInt(sourceRange.start); agentInt(sourceRange.end); }
  if (sourceRange.coordinateSpace !== "document_visible_text" && sourceRange.coordinateSpace !== "anchored_node") throw new KernelFault("invalid_record");
  if (sourceRange.bookmark !== undefined) kernelText(sourceRange.bookmark, 80);
  const rawMapping = kernelRecord(value.mapping, ["status", "sectionId", "blockId", "nodeId", "field", "cell", "start", "end", "quote", "reasonCodes"]);
  if (!( ["confirmed_candidate", "requires_confirmation", "unsupported", "orphaned"] as unknown[]).includes(rawMapping.status)) throw new KernelFault("invalid_record");
  for (const key of ["sectionId", "blockId", "nodeId"]) if (rawMapping[key] !== undefined) stringId(rawMapping[key]);
   if (rawMapping.field !== undefined && rawMapping.field !== null && (typeof rawMapping.field !== "string" || !["text", "figureCaption", "figureAuthorExplanation", "tableCell"].includes(rawMapping.field))) throw new KernelFault("invalid_record");
  const cell = rawMapping.cell === undefined ? undefined : parseCell(rawMapping.cell);
  if ((rawMapping.field === "tableCell") !== Boolean(cell)) throw new KernelFault("invalid_record");
  if (rawMapping.start !== undefined) agentInt(rawMapping.start); if (rawMapping.end !== undefined) agentInt(rawMapping.end);
  if ((rawMapping.start === undefined) !== (rawMapping.end === undefined)) throw new KernelFault("invalid_record");
  if (rawMapping.quote !== undefined) kernelText(rawMapping.quote, 2_097_152, true);
  const reasonCodes = list(rawMapping.reasonCodes, 64); reasonCodes.forEach((code) => { kernelText(code, 128); });
  const mappedRange = rawMapping.start === undefined ? undefined : { start: rawMapping.start, end: rawMapping.end ?? opinionRecordFault() };
  const mapping = { status: rawMapping.status as OpinionDocxCommentOrigin["mapping"]["status"],
    ...(rawMapping.sectionId !== undefined ? { sectionId: rawMapping.sectionId as string } : {}), ...(rawMapping.blockId !== undefined ? { blockId: rawMapping.blockId as string } : {}),
    ...(rawMapping.nodeId !== undefined ? { nodeId: rawMapping.nodeId as string } : {}), ...(rawMapping.field !== undefined ? { field: rawMapping.field as OpinionDocxCommentOrigin["mapping"]["field"] } : {}),
    ...(cell ? { cell } : {}), ...(mappedRange ?? {}),
    ...(rawMapping.quote !== undefined ? { quote: rawMapping.quote } : {}), reasonCodes: reasonCodes as string[] };
  const reportedAuthor = value.reportedAuthor === undefined ? undefined : parseReportedAuthor(value.reportedAuthor);
  if (value.reportedDate !== undefined) kernelText(value.reportedDate, 256);
  const state = kernelRecord(value.externalState, ["resolved", "threaded", "parentCommentId", "replies", "unsupportedParts"]);
  if ((state.resolved !== null && typeof state.resolved !== "boolean") || typeof state.threaded !== "boolean") throw new KernelFault("invalid_record");
  if (state.parentCommentId !== undefined) stringId(state.parentCommentId);
  const replies = list(state.replies, 256).map(parseDocxReply), unsupportedParts = list(state.unsupportedParts, 256); unsupportedParts.forEach((part) => { kernelText(part, 1024); });
  return { kind: "docx_comment", snapshotCandidateId: value.snapshotCandidateId as string, snapshotId: value.snapshotId as string, commentId: value.commentId as string,
    fileDigest: value.fileDigest, parserVersion: value.parserVersion, externalQuote: value.externalQuote, locator,
    sourceRange: { start: sourceRange.start, end: sourceRange.end as number | null, coordinateSpace: sourceRange.coordinateSpace, ...(sourceRange.bookmark !== undefined ? { bookmark: sourceRange.bookmark } : {}) },
    mapping, ...(reportedAuthor ? { reportedAuthor } : {}), ...(value.reportedDate !== undefined ? { reportedDate: value.reportedDate } : {}),
    externalState: { resolved: state.resolved, threaded: state.threaded, ...(state.parentCommentId !== undefined ? { parentCommentId: state.parentCommentId as string } : {}), replies: replies, unsupportedParts: unsupportedParts as string[] } };
}
function parseTarget(input: unknown): OpinionTarget {
  const v = kernelRecord(input, ["status", "artifactId", "revisionId", "fragmentId", "start", "end", "quote", "structured"]);
  if (v.status === "unlocated") return { status: "unlocated" };
  if (v.status !== "confirmed" && v.status !== "needs_confirmation") throw new KernelFault("invalid_record");
  for (const key of ["artifactId", "revisionId", "fragmentId"])
    if (v[key] !== undefined) agentId(v[key]);
  for (const key of ["start", "end"])
    if (v[key] !== undefined) agentInt(v[key]);
  if (v.quote !== undefined) kernelText(v.quote, 8192);
  const structured = v.structured === undefined ? undefined : parseStructuredLocation(v.structured);
  if (v.status === "confirmed" && (
    typeof v.artifactId !== "string" || typeof v.revisionId !== "string" ||
    (!structured && typeof v.fragmentId !== "string") || !Number.isSafeInteger(v.start) ||
    !Number.isSafeInteger(v.end) || Number(v.end) <= Number(v.start) || typeof v.quote !== "string" ||
    v.quote.length !== Number(v.end) - Number(v.start) || (structured && (structured.artifactId !== v.artifactId || structured.revisionId !== v.revisionId))
  )) throw new KernelFault("invalid_record");
  return { ...(v as unknown as OpinionTarget), ...(structured ? { structured } : {}) };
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
  const v = kernelRecord(input, ["id", "text", "author", "date", "sourceRef", "start", "end", "sourceStatus", "supersededBy", "docxOrigin", "followUp"]);
  stringId(v.id); const docxOrigin = v.docxOrigin === undefined ? undefined : parseOpinionDocxCommentOrigin(v.docxOrigin);
  kernelText(v.text, docxOrigin ? 2_097_152 : 16384); kernelIntSpan(v.start, v.end);
  if (v.text.length !== Number(v.end) - Number(v.start)) throw new KernelFault("invalid_record");
  if (v.author !== null) kernelText(v.author, 512);
  if (v.date !== null) kernelText(v.date, 256);
  const sourceStatus = v.sourceStatus ?? "current", supersededBy = v.supersededBy ?? null;
  if (sourceStatus !== "current" && sourceStatus !== "superseded") throw new KernelFault("invalid_record");
  if (supersededBy !== null) stringId(supersededBy);
  if (sourceStatus === "current" && supersededBy !== null) throw new KernelFault("invalid_record");
  const sourceRef = v.sourceRef === null && docxOrigin ? null : parseMaterialSourceRef(v.sourceRef);
  if (!sourceRef && (!docxOrigin || v.start !== 0 || v.end !== v.text.length)) throw new KernelFault("invalid_record");
  let followUp: OpinionWordFollowUp | undefined;
  if (v.followUp !== undefined) {
    const row = kernelRecord(v.followUp, ["sentCandidateId", "returnCandidateId", "sentDigest", "returnedDigest", "sentParentCommentId",
      "rootParagraphId", "rootDurableId", "firstReplyParagraphId", "firstReplyDurableId", "firstReplyAuthor", "followUpParagraphId", "followUpDurableId",
      "originalCommentId", "originalItemId", "replyArtifactId", "replyRevisionId", "replyReceiptId", "replyResponseId",
      "transferIndexCandidateId", "transferIndexDigest"]);
    for (const key of ["sentCandidateId", "returnCandidateId", "originalCommentId", "originalItemId", "replyArtifactId", "replyRevisionId", "replyReceiptId", "replyResponseId"]) agentId(row[key]);
    kernelSha(row.sentDigest); kernelSha(row.returnedDigest); kernelText(row.sentParentCommentId, 128); kernelText(row.firstReplyAuthor, 512, true);
    if ((row.transferIndexCandidateId === undefined) !== (row.transferIndexDigest === undefined)) throw new KernelFault("invalid_record");
    if (row.transferIndexCandidateId !== undefined) { agentId(row.transferIndexCandidateId); kernelSha(row.transferIndexDigest); }
    for (const key of ["rootParagraphId", "rootDurableId", "firstReplyParagraphId", "firstReplyDurableId", "followUpParagraphId", "followUpDurableId"])
      if (typeof row[key] !== "string" || !/^[0-9A-F]{8}$/.test(row[key])) throw new KernelFault("invalid_record");
    if (!docxOrigin || docxOrigin.snapshotCandidateId !== row.returnCandidateId || docxOrigin.fileDigest !== row.returnedDigest || !docxOrigin.externalState.parentCommentId)
      throw new KernelFault("invalid_record");
    followUp = row as unknown as OpinionWordFollowUp;
  }
  return { ...v, sourceRef, sourceStatus, supersededBy, ...(docxOrigin ? { docxOrigin } : {}), ...(followUp ? { followUp } : {}) } as unknown as OpinionComment;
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
  const v = kernelRecord(input, ["id", "itemIds", "artifactId", "baseRevisionId", "newRevisionId", "receiptId", "editIds", "afterRefs", "structuredTargets"]);
  stringId(v.id);
  const itemIds = list(v.itemIds, 128, true).map((id) => { stringId(id); return id as string; });
  agentId(v.artifactId); agentId(v.baseRevisionId);
  if ((v.newRevisionId === null) !== (v.receiptId === null)) throw new KernelFault("invalid_record");
  if (v.newRevisionId !== null) agentId(v.newRevisionId);
  if (v.receiptId !== null) agentId(v.receiptId);
  const editIds = list(v.editIds, 128).map((id) => { stringId(id); return id as string; });
  const afterRefs = list(v.afterRefs ?? [], 128).map(parseMaterialSourceRef);
  const structuredTargets = v.structuredTargets === undefined ? undefined : list(v.structuredTargets, 128).map((raw) => {
    const row = kernelRecord(raw, ["editId", "itemIds", "manuscriptId", "sectionId", "blockId", "field", "cell", "start", "end", "afterStart", "afterEnd", "before", "after", "baseBlockDigest", "afterBlockDigest"]);
    stringId(row.editId);
    const targetItemIds = list(row.itemIds, 128, true).map((id) => { stringId(id); return id as string; });
    if (new Set(targetItemIds).size !== targetItemIds.length || targetItemIds.some((id) => !itemIds.includes(id))) throw new KernelFault("invalid_record");
    agentId(row.manuscriptId); agentId(row.sectionId); agentId(row.blockId);
    if (!( ["text", "figureCaption", "figureAuthorExplanation", "tableCell"] as unknown[]).includes(row.field)) throw new KernelFault("invalid_record");
    const cell = row.cell === undefined ? undefined : parseCell(row.cell);
    if ((row.field === "tableCell") !== Boolean(cell)) throw new KernelFault("invalid_record");
    for (const key of ["start", "end", "afterStart", "afterEnd"]) agentInt(row[key]);
    if ((row.end as number) <= (row.start as number) || (row.afterEnd as number) < (row.afterStart as number)) throw new KernelFault("invalid_record");
    kernelText(row.before, 2_097_152, true); kernelText(row.after, 2_097_152, true); kernelSha(row.baseBlockDigest); kernelSha(row.afterBlockDigest);
    return { editId: row.editId as string, itemIds: targetItemIds, manuscriptId: row.manuscriptId, sectionId: row.sectionId, blockId: row.blockId, field: row.field as OpinionStructuredField,
      ...(cell ? { cell } : {}), start: row.start as number, end: row.end as number, afterStart: row.afterStart as number, afterEnd: row.afterEnd as number,
      before: row.before, after: row.after, baseBlockDigest: row.baseBlockDigest, afterBlockDigest: row.afterBlockDigest };
  });
  const invalidStructuredTargets = structuredTargets && (v.newRevisionId === null || new Set(structuredTargets.map((target) => target.editId)).size !== structuredTargets.length ||
    new Set(structuredTargets.flatMap((target) => target.itemIds)).size !== itemIds.length || itemIds.some((id) => !structuredTargets.some((target) => target.itemIds.includes(id))));
  if (invalidStructuredTargets) throw new KernelFault("invalid_record");
  return { ...v, itemIds, editIds, afterRefs,
    ...(structuredTargets ? { structuredTargets } : {}) } as unknown as OpinionRevisionBinding;
}
function parseReproductionEvidence(input: unknown): OpinionReproductionRef {
  const v = kernelRecord(input, ["schemaVersion", "reportId", "contractId", "contractDigest", "targetId", "targetDigest", "comparisonDigest", "artifactId", "revisionId", "receiptId", "candidateId", "reportDigest", "runId", "timing", "sourceRef", "executionStatus", "metric", "reportedText", "value", "actual", "rawActual", "absoluteDifference", "relativeDifference", "unit", "precision", "judgment", "comparisonReason", "undefinedReason", "missing", "rule", "mappingSummary", "scope", "ols"]);
  if (v.schemaVersion !== "1.0.0") throw new KernelFault("invalid_record");
  for (const name of ["reportId", "contractId", "targetId", "artifactId", "revisionId", "receiptId", "candidateId"]) agentId(v[name]);
  for (const name of ["contractDigest", "targetDigest", "comparisonDigest", "reportDigest"]) kernelSha(v[name]);
  if (v.runId !== null) agentId(v.runId);
  if (!["prospective", "post_hoc"].includes(String(v.timing))) throw new KernelFault("invalid_record");
  const sourceRef = v.sourceRef === null ? null : parseResultsSourceRef(v.sourceRef);
  if (sourceRef && sourceRef.runId !== v.runId) throw new KernelFault("invalid_record");
  for (const name of ["executionStatus", "metric"]) kernelText(v[name], 512);
  kernelText(v.reportedText, 2048, true); kernelText(v.mappingSummary, 65536, true);
  for (const name of ["unit", "precision", "scope", "comparisonReason", "undefinedReason"]) if (v[name] !== null) kernelText(v[name], 4096, true);
  const missing = list(v.missing, 64); missing.forEach((entry) => { kernelText(entry, 4096); });
  for (const name of ["value", "actual", "rawActual", "absoluteDifference", "relativeDifference"]) {
    if (v[name] !== null && (typeof v[name] !== "number" || !Number.isFinite(v[name]))) throw new KernelFault("invalid_record");
  }
  const judgments = ["within_tolerance", "outside_tolerance", "rule_unconfirmed", "mapping_uncertain", "unit_uncertain", "scope_uncertain", "missing_material", "missing_result", "not_estimable", "unsupported", "partial", "failed_or_unknown"];
  if (!judgments.includes(String(v.judgment))) throw new KernelFault("invalid_record");
  if (v.ols !== undefined) {
    const o = kernelRecord(v.ols, ["termId", "metric", "modelId", "numericJudgment", "conditions", "valueStatus", "log10Probability"]);
    if (o.termId !== null) { kernelText(o.termId, 518); if (o.termId !== "intercept" && !(o.termId.startsWith("field:") && o.termId.slice(6).trim())) throw new KernelFault("invalid_record"); }
    if (o.metric !== null && (typeof o.metric !== "string" || !["effectiveRows", "rSquared", "adjustedRSquared", "coefficient", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"].includes(o.metric))) throw new KernelFault("invalid_record");
    if (o.modelId !== null) agentId(o.modelId);
    if (!judgments.includes(String(o.numericJudgment)) || !["available", "not_in_model", "not_estimable", "probability_underflow", "representation_unavailable", "missing_result", "not_executed"].includes(String(o.valueStatus)) ||
      !(o.log10Probability === null || typeof o.log10Probability === "number" && Number.isFinite(o.log10Probability) && o.log10Probability <= 0)) throw new KernelFault("invalid_record");
    if (o.valueStatus === "probability_underflow" && (o.metric !== "pTwoSided" || o.termId === null || o.modelId === null || sourceRef === null ||
      typeof o.log10Probability !== "number" || o.log10Probability >= -323 || v.actual !== null || v.rawActual !== null)) throw new KernelFault("invalid_record");
    const c = kernelRecord(o.conditions, ["identity", "model", "variables", "units", "sample", "inference"]);
    for (const key of ["identity", "model", "variables", "units"]) if (!["matched", "mismatch", "unproven"].includes(String(c[key]))) throw new KernelFault("invalid_record");
    if (c.sample !== "unproven" || !["matched", "mismatch", "unproven", "not_required"].includes(String(c.inference))) throw new KernelFault("invalid_record");
  }
  return { ...v, sourceRef, missing, rule: parseReproductionRule(v.rule) } as unknown as OpinionReproductionRef;
}
function parseItem(input: unknown): OpinionItem {
  const v = kernelRecord(input, ["id", "commentId", "parentItemId", "sourceSpan", "summary", "category", "target", "disposition", "workStatus", "taskLinks", "changes", "evidenceRefs", "resultRefs", "reproductionRefs"]);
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
  const reproductionRefs = v.reproductionRefs === undefined ? undefined : list(v.reproductionRefs, 64).map(parseReproductionEvidence);
  if (reproductionRefs && new Set(reproductionRefs.map((ref) => `${ref.reportId}:${ref.targetId}`)).size !== reproductionRefs.length) throw new KernelFault("invalid_record");
  return { ...v, sourceSpan: span, target: parseTarget(v.target), disposition, taskLinks, changes, evidenceRefs, resultRefs,
    ...(reproductionRefs === undefined ? {} : { reproductionRefs }) } as unknown as OpinionItem;
}
function parseUnprocessed(input: unknown): OpinionUnprocessedRange {
  const v = kernelRecord(input, ["id", "commentId", "start", "end", "text", "reason"]);
  stringId(v.id); stringId(v.commentId); kernelIntSpan(v.start, v.end); kernelText(v.text, 2_097_152); kernelText(v.reason, 2048);
  if (v.text.length !== Number(v.end) - Number(v.start)) throw new KernelFault("invalid_record");
  return v as unknown as OpinionUnprocessedRange;
}
function parseClaimBinding(input: unknown): OpinionClaimBinding {
  const v = kernelRecord(input, ["id", "kind", "referenceId", "start", "end", "text", "author"]);
  stringId(v.id); if (!["revision", "result", "evidence", "author_basis"].includes(String(v.kind))) throw new KernelFault("invalid_record");
  stringId(v.referenceId); kernelIntSpan(v.start, v.end); kernelText(v.text, 4096);
  if (v.text.length !== Number(v.end) - Number(v.start)) throw new KernelFault("invalid_record");
  if (v.kind === "author_basis") {
    const author = kernelRecord(v.author, ["reason", "historical", "basisDigest", "itemIds"]);
    kernelText(author.reason, 4096); kernelSha(author.basisDigest);
    if (!author.reason.trim() || typeof author.historical !== "boolean") throw new KernelFault("invalid_record");
    const itemIds = list(author.itemIds, 128, true); itemIds.forEach(stringId);
    if (new Set(itemIds).size !== itemIds.length) throw new KernelFault("invalid_record");
  } else if (v.author !== undefined) throw new KernelFault("invalid_record");
  return v as unknown as OpinionClaimBinding;
}
export function parseOpinionAuthorBasisSuggestion(input: unknown): OpinionAuthorBasisSuggestion {
  const value = kernelRecord(input, ["associationId", "start", "end", "text"]);
  stringId(value.associationId);
  kernelIntSpan(value.start, value.end);
  kernelText(value.text, 4096);
  if (value.text.length !== Number(value.end) - Number(value.start) || !value.text.isWellFormed()) agentFail("invalid_record");
  return value as unknown as OpinionAuthorBasisSuggestion;
}
function parseOpinionAuthorSuggestions(input: unknown) {
  const suggestions = list(input, 128).map(parseOpinionAuthorBasisSuggestion);
  if (new Set(suggestions.map(suggestion => kernelHash(suggestion))).size !== suggestions.length) agentFail("invalid_record");
  return suggestions;
}
function parseResponse(input: unknown): OpinionResponse {
  const v = kernelRecord(input, ["id", "itemIds", "selected", "text", "status", "staleReasons", "basisReview", "claimBindings", "bindingHistory", "unverifiedClaims"]);
  stringId(v.id); const itemIds = list(v.itemIds, 128, true); itemIds.forEach(stringId);
  if (typeof v.selected !== "boolean") throw new KernelFault("invalid_record");
  kernelText(v.text, 16384, true);
  // Verified status is a projection of server-checked bindings, never accepted from a client.
  if (!(["draft", "needs_calibration", "verified"] as unknown[]).includes(v.status)) throw new KernelFault("invalid_record");
  const staleReasons = list(v.staleReasons, 32), unverifiedClaims = list(v.unverifiedClaims, 128);
  staleReasons.forEach((reason) => { kernelText(reason, 1024); }); unverifiedClaims.forEach((claim) => { kernelText(claim, 4096); });
  let basisReview: OpinionResponseBasisReview | undefined;
  if (v.basisReview !== undefined) {
    const review = kernelRecord(v.basisReview, ["id", "itemIds", "basisDigest", "reason"]), reviewItemIds = list(review.itemIds, 128, true);
    stringId(review.id); reviewItemIds.forEach(stringId);
    if (typeof review.basisDigest !== "string" || !/^[a-f0-9]{64}$/.test(review.basisDigest) || typeof review.reason !== "string" || !review.reason.trim()) throw new KernelFault("invalid_record");
    kernelText(review.reason, 4096);
    if (new Set(reviewItemIds).size !== reviewItemIds.length) throw new KernelFault("invalid_record");
    basisReview = { id: review.id as string, itemIds: reviewItemIds as string[], basisDigest: review.basisDigest, reason: review.reason };
  }
  return { ...v, itemIds: itemIds as string[], staleReasons: staleReasons as string[], ...(basisReview ? { basisReview } : {}),
    claimBindings: list(v.claimBindings, 128).map(parseClaimBinding),
    ...(v.bindingHistory === undefined ? {} : { bindingHistory: list(v.bindingHistory, 512).map(parseClaimBinding) }),
    unverifiedClaims: unverifiedClaims as string[] } as unknown as OpinionResponse;
}

export function parseOpinionRound(input: unknown): OpinionRound {
  const v = kernelRecord(input, ["format", "schemaVersion", "projectId", "roundId", "version", "previousDraftId", "manuscript", "comments", "sourceUpdates", "targetReviews", "items", "unprocessed", "responses", "authorAssociations", "authorAssociationHistory", "wordThreadStates", "followUpHistory"]);
  if (v.format !== "sestina-opinion-round" || v.schemaVersion !== OPINION_SCHEMA) throw new KernelFault("invalid_record");
  agentId(v.projectId); stringId(v.roundId); agentInt(v.version);
  if (v.previousDraftId !== null) agentId(v.previousDraftId);
  const manuscript = parseManuscript(v.manuscript);
  const comments = list(v.comments, 128, true).map(parseComment), sourceUpdates = list(v.sourceUpdates ?? [], 128).map(parseSourceUpdate),
    targetReviews = list(v.targetReviews ?? [], 512).map(parseTargetReview),
    items = list(v.items, 512).map(parseItem), unprocessed = list(v.unprocessed, 512).map(parseUnprocessed), responses = list(v.responses, 512).map(parseResponse);
  if (new Set(comments.map((c) => c.id)).size !== comments.length || new Set(items.map((i) => i.id)).size !== items.length || new Set(responses.map((r) => r.id)).size !== responses.length) throw new KernelFault("invalid_record");
  const itemIds = new Set(items.map((item) => item.id));
  const followUpHistory = v.followUpHistory === undefined ? undefined : list(v.followUpHistory, 8192).map(raw => {
    const decision = kernelRecord(raw, ["itemId", "action", "decidedAt", "actorId", "reason", "availableReplies"]);
    agentId(decision.itemId); agentId(decision.actorId); kernelTime(decision.decidedAt);
    if (decision.action !== "end" && decision.action !== "resume") throw new KernelFault("invalid_record");
    if (decision.reason !== undefined) kernelText(decision.reason, 4096, true);
    if (decision.availableReplies !== undefined) list(decision.availableReplies, 512).forEach(rawReply => {
      const reply = kernelRecord(rawReply, ["artifactId", "revisionId", "receiptId", "responseId"]);
      for (const key of ["artifactId", "revisionId", "receiptId", "responseId"]) agentId(reply[key]);
    });
    return decision as unknown as OpinionFollowUpDecision;
  });
  const wordThreadStates = v.wordThreadStates === undefined ? undefined : list(v.wordThreadStates, 512).map(raw => {
    const state = kernelRecord(raw, ["id", "itemId", "originalCommentId", "sent", "returned", "externalState", "reply", "manuscript", "indexCandidateId", "indexDigest"]);
    for (const key of ["id", "itemId", "originalCommentId", "indexCandidateId"]) agentId(state[key]);
    kernelSha(state.indexDigest);
    for (const key of ["sent", "returned"]) {
      const file = kernelRecord(state[key], ["candidateId", "digest", "name"]);
      agentId(file.candidateId); kernelSha(file.digest); kernelText(file.name, 200);
    }
    const externalState = kernelRecord(state.externalState, ["sent", "returned"]);
    if ((externalState.sent !== "open" && externalState.sent !== "resolved") ||
        (externalState.returned !== "open" && externalState.returned !== "resolved") || externalState.sent === externalState.returned)
      throw new KernelFault("invalid_record");
    const reply = kernelRecord(state.reply, ["artifactId", "revisionId", "receiptId", "responseId", "text", "author"]);
    for (const key of ["artifactId", "revisionId", "receiptId", "responseId"]) agentId(reply[key]);
    kernelText(reply.text, 2_097_152); kernelText(reply.author, 512, true);
    const version = kernelRecord(state.manuscript, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId"]);
    for (const key of ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId"]) agentId(version[key]);
    const item = items.find(row => row.id === state.itemId);
    if (!item || item.commentId !== state.originalCommentId) throw new KernelFault("invalid_record");
    return state as unknown as OpinionWordThreadState;
  });
  if (wordThreadStates && new Set(wordThreadStates.map(state => state.id)).size !== wordThreadStates.length) throw new KernelFault("invalid_record");
  const authorAssociations = v.authorAssociations === undefined ? undefined : list(v.authorAssociations, 1024).map(parseOpinionAuthorAssociation);
  const authorAssociationHistory = v.authorAssociationHistory === undefined ? undefined : list(v.authorAssociationHistory, 4096).map(parseOpinionAuthorAssociation);
  if (authorAssociations && (new Set(authorAssociations.map(a => a.id)).size !== authorAssociations.length || authorAssociations.some(a => !itemIds.has(a.itemId)))) throw new KernelFault("invalid_record");
  for (const response of responses) for (const binding of response.claimBindings) if (binding.kind === "author_basis") {
    const association = authorAssociations?.find(a => a.id === binding.referenceId);
    if (!association || !response.itemIds.includes(association.itemId) || !binding.author?.itemIds.includes(association.itemId)) throw new KernelFault("invalid_record");
  }
  if (responses.some((response) => response.basisReview?.itemIds.some((id) => !itemIds.has(id)))) throw new KernelFault("invalid_record");
  const commentById = new Map(comments.map((comment) => [comment.id, comment]));
  for (const comment of comments) {
    if (comment.text.length !== comment.end - comment.start || comment.start < 0 ||
      (comment.sourceRef ? comment.end > comment.sourceRef.locator.end - comment.sourceRef.locator.start : !comment.docxOrigin)) throw new KernelFault("invalid_record");
  }
  const commentIds = new Set(comments.map((comment) => comment.id));
  for (const comment of comments) if (comment.followUp) {
    const source = comments.find(row => row.id === comment.followUp?.originalCommentId);
    const item = items.find(row => row.id === comment.followUp?.originalItemId);
    if (!source || source.followUp || item?.commentId !== source.id) throw new KernelFault("invalid_record");
  }
  for (const comment of comments) if (comment.supersededBy !== null && !commentIds.has(comment.supersededBy)) throw new KernelFault("invalid_record");
  if (new Set(sourceUpdates.map((update) => update.id)).size !== sourceUpdates.length) throw new KernelFault("invalid_record");
  for (const update of sourceUpdates) for (const entry of update.entries) {
    if (entry.oldCommentIds.some((id) => !commentIds.has(id)) || entry.newCommentIds.some((id) => !commentIds.has(id))) throw new KernelFault("invalid_record");
    const oldComments = entry.oldCommentIds.map((id) => comments.find((comment) => comment.id === id) ?? opinionRecordFault());
    const newComments = entry.newCommentIds.map((id) => comments.find((comment) => comment.id === id) ?? opinionRecordFault());
    if (oldComments.some((comment) => comment.sourceRef?.artifactId !== update.artifactId || comment.sourceRef.revisionId !== update.fromRevisionId || comment.sourceStatus !== "superseded") ||
      newComments.some((comment) => comment.sourceRef?.artifactId !== update.artifactId || comment.sourceRef.revisionId !== update.toRevisionId || comment.sourceStatus !== "current")) throw new KernelFault("invalid_record");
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
    const structuredTarget = "structured" in item.target ? item.target.structured : undefined;
    if (structuredTarget) {
      const target = structuredTarget;
      const baseline = manuscript.structured;
      if (baseline?.manuscriptId !== target.manuscriptId || target.artifactId !== manuscript.artifactId ||
        (item.target.status === "confirmed" && !target.blockDigest)) throw new KernelFault("invalid_record");
    }
  }
  if (new Set(targetReviews.map((review) => review.id)).size !== targetReviews.length || targetReviews.some((review) => !items.some((item) => item.id === review.itemId))) throw new KernelFault("invalid_record");
  for (const review of targetReviews) {
    const item = items.find((row) => row.id === review.itemId) ?? opinionRecordFault();
    if (review.newTarget.artifactId !== manuscript.artifactId || review.reviewedChangeIds.some((id) =>
      !item.changes.some((change) => change.id === id && change.itemIds.includes(item.id)))) throw new KernelFault("invalid_record");
    if (review.newTarget.structured && (manuscript.structured?.manuscriptId !== review.newTarget.structured.manuscriptId ||
      review.newTarget.structured.artifactId !== manuscript.artifactId || review.newTarget.structured.revisionId !== review.newTarget.revisionId)) throw new KernelFault("invalid_record");
  }
  for (const item of items) if (item.target.status === "confirmed" && "structured" in item.target && item.target.structured) {
    const target = item.target.structured, baseline = manuscript.structured;
    if (!baseline) throw new KernelFault("invalid_record");
    const isBaseline = target.draftId === baseline.draftId && target.receiptId === baseline.receiptId && target.revisionId === manuscript.revisionId;
    const reviewed = targetReviews.some((review) => review.itemId === item.id && kernelHash(review.newTarget) === kernelHash(item.target));
    if (!isBaseline && !reviewed) throw new KernelFault("invalid_record");
  }
  for (const range of unprocessed) {
    const comment = commentById.get(range.commentId); if (!comment || range.end > comment.text.length || comment.text.slice(range.start, range.end) !== range.text) throw new KernelFault("invalid_record");
  }
  for (const response of responses) if (response.itemIds.some((id) => !items.some((item) => item.id === id))) throw new KernelFault("invalid_record");
  for (const item of items) for (const response of responses) if (response.itemIds.includes(item.id) && !item.changes.every((change) => change.itemIds.includes(item.id))) throw new KernelFault("invalid_record");
  return { ...v, manuscript, comments, sourceUpdates, targetReviews, items, unprocessed, responses,
    ...(wordThreadStates === undefined ? {} : { wordThreadStates }),
    ...(followUpHistory === undefined ? {} : { followUpHistory }),
    ...(authorAssociations === undefined ? {} : { authorAssociations }),
    ...(authorAssociationHistory === undefined ? {} : { authorAssociationHistory }) } as unknown as OpinionRound;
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
    const row = kernelRecord(raw, ["id", "itemIds", "text", "claimBindings", "unverifiedClaims", "authorBasisSuggestions"]);
    stringId(row.id); const itemIds = list(row.itemIds, 128, true); itemIds.forEach(stringId); kernelText(row.text, 16384, true);
    const claimBindings = list(row.claimBindings, 128).map(parseClaimBinding), unverifiedClaims = list(row.unverifiedClaims, 128); unverifiedClaims.forEach((claim) => { kernelText(claim, 4096); });
    if (claimBindings.some(binding => binding.kind === "author_basis")) agentFail("opinion_author_basis_local_only");
    return { id: row.id, itemIds: itemIds as string[], text: row.text, claimBindings, unverifiedClaims: unverifiedClaims as string[],
      ...(row.authorBasisSuggestions === undefined ? {} : { authorBasisSuggestions: parseOpinionAuthorSuggestions(row.authorBasisSuggestions) }) };
  });
  if (new Set(responses.map((r) => r.id)).size !== responses.length) agentFail("invalid_record");
  return { revision: 1 as const, responses } as OpinionReplyOutput;
}

export function parseStoredOpinionReplyOutput(input: unknown) {
  const value = kernelRecord(input, ["revision", "responses"]);
  const responses = list(value.responses, 512).map(input => {
    const { status, ...response } = kernelRecord(input, ["id", "itemIds", "text", "claimBindings", "unverifiedClaims", "status", "authorBasisSuggestions"]);
    if (status !== "needs_calibration") agentFail("result_unproven");
    return response;
  });
  return parseOpinionReplyOutput({ revision: value.revision, responses });
}

const cell = (value: string) => value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
function authorAssociationSummary(association: OpinionAuthorAssociation) {
  const fact = association.fact, version = "version" in fact ? fact.version : fact.after;
  const change = fact.kind === "text_change" ? `文字 / Text: “${fact.before?.text ?? ""}” → “${fact.afterText?.text ?? ""}”`
    : fact.kind === "manuscript_statement_review"
      ? `稿件措辞复核 / Manuscript wording review: “${fact.review.text}” · ${fact.base.revisionId} · ${fact.review.reason}`
    : fact.kind === "manuscript_mapping_observation"
      ? `Methods 映射与观测 / Methods mapping and observation: ${fact.basis.mapping.key} → ${fact.basis.mapping.after} · 观测记录 / observation ${fact.basis.observation.record} · 值 / value ${fact.basis.observation.value} · Run ${fact.basis.newSourceRef.runId}`
    : fact.kind === "analysis_units"
      ? [fact.via ? "补充对照 / Additional comparison" : "统计口径 / Statistical units", fact.group.kind === "overall" ? "总体" : fact.group.group ?? "缺失分组",
        fact.sourceRef.runId, "有效观测数 " + String(fact.effectiveRows), "不同主体标识数 " + String(fact.distinctSubjects ?? "未知"),
        "记录均值 " + String(fact.recordMean ?? "—"), ...(fact.supplement ? ["主体等权均值 " + String(fact.supplement.subjectMean), fact.supplement.candidateId] : [])].join(" · ")
    : fact.kind === "supplementary_group_comparison"
      ? `补充分组对照 / Supplementary comparison: ${fact.group.group ?? "缺失分组"} · ${fact.oldSourceRef.runId} → ${fact.newSourceRef.runId} · n = ${fact.before.effectiveRows} → ${fact.after.effectiveRows} · mean = ${fact.before.mean ?? "—"} → ${fact.after.mean ?? "—"}`
    : fact.kind === "word_follow_up_overall_statistics"
      ? `总体统计 / Overall statistics: ${[fact.oldSourceRef, fact.newSourceRef].map(ref => `Run ${ref.runId} / ${ref.output.name} / ${ref.output.digest}`).join(" → ")}`
    : `${fact.kind === "current_excerpt" ? "既有摘录，仅作解释依据 / Existing excerpt, not a new citation" : fact.kind === "citation_added" ? "新增引用 / Citation added" : "移除引用 / Citation removed"}: “${fact.citation.quote}” · reference=${fact.reference.id} · matrix=${fact.citation.authorEvidence?.matrixRef.artifactId}@${fact.citation.authorEvidence?.matrixRef.revisionId}/${fact.citation.authorEvidence?.rowId}`;
  return `${association.id}: ${change} · ${fact.sectionId}/${fact.blockId} · ${version.artifactId}@${version.revisionId} · receipt=${version.receiptId} · 作者关联理由 / Author reason: ${association.reason}`;
}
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
      const origin = comment.docxOrigin
        ? `DOCX ${comment.docxOrigin.snapshotId} · ${JSON.stringify(comment.docxOrigin.locator)} · ${comment.docxOrigin.reportedAuthor?.author ?? comment.docxOrigin.reportedAuthor?.initials ?? "作者未知"} · ${comment.docxOrigin.reportedDate ?? "日期未知"} · external state=${comment.docxOrigin.externalState.resolved ?? "unknown"}`
        : `${comment.author ?? "作者未知"} · ${comment.date ?? "日期未知"} · ${comment.sourceRef?.artifactId ?? "source missing"}@${comment.sourceRef?.revisionId ?? ""}:${comment.start}-${comment.end}`;
      const target = item.target.status === "confirmed" ? (item.target.structured
        ? `${item.target.artifactId}@${item.target.revisionId} · ${item.target.structured.sectionId}/${item.target.structured.blockId}/${item.target.structured.field}${item.target.structured.cell ? `[${item.target.structured.cell.row},${item.target.structured.cell.column}]` : ""}:${item.target.start}-${item.target.end} “${item.target.quote}”`
        : `${item.target.artifactId}@${item.target.revisionId}:${item.target.start}-${item.target.end} “${item.target.quote}”`) : item.target.status;
      const sources = [
        ...(round.authorAssociations ?? []).filter(association => association.itemId === item.id).map(authorAssociationSummary),
        ...item.changes.map((change) => {
          const targets = change.structuredTargets?.filter((target) => target.itemIds.includes(item.id)) ?? [];
          return change.newRevisionId ? `${change.artifactId}@${change.newRevisionId} receipt=${change.receiptId}${targets.length ? ` structured=${targets.map((target) => `${target.sectionId}/${target.blockId}/${target.field}${target.cell ? `[${target.cell.row},${target.cell.column}]` : ""}: “${target.before}” → “${target.after}”`).join(", ")}` : ""}` : `${change.artifactId}@${change.baseRevisionId} candidate`;
        }),
        ...item.resultRefs.map((ref) => `result:${ref.runId}/${ref.jobAttemptId}`),
        ...item.evidenceRefs.map((ref) => `evidence:${ref.artifactId}@${ref.revisionId}`),
        ...(item.reproductionRefs ?? []).map((ref) => `reproduction:${ref.reportId}/${ref.targetId} report=${ref.artifactId}@${ref.revisionId} receipt=${ref.receiptId} execution=${ref.executionStatus} run=${ref.runId ?? "not_started"} judgment=${ref.judgment} reason=${[ref.comparisonReason, ref.undefinedReason, ...ref.missing].filter(Boolean).join(", ") || "—"}${ref.ols ? ` model=${ref.ols.modelId ?? "unknown"} term=${ref.ols.termId ?? "model_or_unmapped"} metric=${ref.ols.metric ?? "unmapped"} valueStatus=${ref.ols.valueStatus} numeric=${ref.ols.numericJudgment} conditions=${JSON.stringify(ref.ols.conditions)}${ref.ols.log10Probability === null ? "" : ` log10p=${ref.ols.log10Probability}`}` : ""}`),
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
  const round = parseOpinionRound(roundInput), items = new Map(round.items.map((item) => [item.id, item]));
  const statementReviews = new Set((round.authorAssociations ?? []).filter(association =>
    association.fact.kind === "manuscript_statement_review" || association.fact.kind === "manuscript_mapping_observation" ||
    association.fact.kind === "analysis_units" || association.fact.kind === "supplementary_group_comparison" || association.fact.kind === "word_follow_up_overall_statistics").map(association => association.id));
  const selected = round.responses.filter((response) => response.selected);
  return [
    "# 逐条回复 / Point-by-point response",
    "",
    ...selected.flatMap((response) => {
      const refs = response.claimBindings.filter(claim => claim.kind !== "author_basis").map((claim) => `${claim.kind}:${claim.referenceId} — ${claim.text}`);
      const authorBasis = (round.authorAssociations ?? []).some(association => response.itemIds.includes(association.itemId));
      const statementBindings = response.claimBindings.filter(claim => claim.kind === "author_basis" && statementReviews.has(claim.referenceId));
      const reproductions = response.itemIds.flatMap((itemId) => (items.get(itemId)?.reproductionRefs ?? []).map((ref) =>
        `${itemId}: ${ref.metric} (${ref.targetId}) · report ${ref.reportId} / ${ref.artifactId}@${ref.revisionId} · receipt ${ref.receiptId} · reported ${ref.reportedText} · actual ${ref.ols?.valueStatus === "probability_underflow" && ref.ols.log10Probability !== null ? `10^(${ref.ols.log10Probability})` : ref.actual ?? "unknown"} ${ref.unit ?? ""} · ${ref.judgment} · reason ${[ref.comparisonReason, ref.undefinedReason, ...ref.missing].filter(Boolean).join(", ") || "—"} · execution ${ref.executionStatus} / run ${ref.runId ?? "not_started"} · timing ${ref.timing} · mapping ${ref.mappingSummary} · rule ${JSON.stringify(ref.rule)}${ref.ols ? ` · model ${ref.ols.modelId ?? "unknown"} · numeric ${ref.ols.numericJudgment} · status ${ref.ols.valueStatus} · conditions ${JSON.stringify(ref.ols.conditions)}` : ""}`));
      const adoptedChanges = response.itemIds.flatMap((itemId) => {
        const item = items.get(itemId);
        return item?.changes.flatMap((change) => {
          if (!change.newRevisionId || !change.receiptId) return [];
          const targets = change.structuredTargets?.filter((target) => target.itemIds.includes(itemId)) ?? [];
          if (!targets.length) return [`${itemId}: ${change.artifactId} ${change.baseRevisionId} → ${change.newRevisionId} receipt=${change.receiptId}`];
          return targets.map((target) => `${itemId}: ${change.artifactId} ${change.baseRevisionId} → ${change.newRevisionId} receipt=${change.receiptId} · ${target.sectionId}/${target.blockId}/${target.field}${target.cell ? `[${target.cell.row},${target.cell.column}]` : ""} “${target.before}” → “${target.after}”`);
        }) ?? [];
      });
      return [
        `## ${response.itemIds.join(", ")}`,
        "",
        `意见原文 / Original comment: ${response.itemIds.map(id => items.get(id)?.sourceSpan.text ?? "来源缺失").join("\n\n")}`,
        "",
        `作者处置 / Author disposition: ${response.itemIds.map((id) => { const item = items.get(id); return `${id}: ${item?.disposition.kind ?? "unknown"}${item?.disposition.reason ? ` (${item.disposition.reason})` : ""}`; }).join("; ")}`,
        "",
        ...(adoptedChanges.length ? ["采纳的稿件修改 / Adopted manuscript changes (text adoption does not validate scientific claims):", "", ...adoptedChanges] : []),
        ...(adoptedChanges.length ? [""] : []),
        ...(reproductions.length ? ["复现比较依据 / Reproduction comparisons:", "", ...reproductions.map((entry) => `- ${entry}`), ""] : []),
        `回复 / Response (${response.status === "verified" && !response.staleReasons.length && !response.unverifiedClaims.length ? "verified" : response.status === "needs_calibration" || response.staleReasons.length ? "needs calibration" : "draft"}):`,
        "",
        response.text || "[未填写回复 / Response not written]",
        "",
        ...(statementBindings.length ? ["稿件依据对应的回复文字 / Response text linked to manuscript evidence",
          ...statementBindings.map(claim => `- “${cell(claim.text)}” · [返修来源与版本索引 / Revision source and version index](返修来源与版本索引.json) · \`${claim.id}\``), ""] : []),
        ...(!authorBasis || refs.length ? [`${response.status === "verified" && !response.staleReasons.length && !response.unverifiedClaims.length ? "Current verified action bindings / 当前已核验动作依据" : "Historical or unverified action bindings / 历史或待核验动作依据"}: ${refs.length ? refs.join("; ") : "none"}`] : []),
        ...(authorBasis ? ["所选作者修改、证据和句级对应的详细位置、版本与采纳回执见返修来源索引。关联不证明科学解释。 / The revision source index records the selected author changes, evidence, exact response ranges, versions and adoption receipts. Association does not validate scientific interpretation."] : []),
        ...(response.unverifiedClaims.length ? ["", "Unverified statements / 待核查声明:", "", ...response.unverifiedClaims.map((claim) => `- ${claim}`)] : []),
        ...(response.staleReasons.length ? ["", `Needs re-review / 需要复核: ${response.staleReasons.join("; ")}`] : []),
        "",
      ];
    }),
    "用户采纳回复不表示审稿人认可或结论已证实。 / User adoption of this response does not imply reviewer acceptance or scientific validation.",
  ].join("\n");
}
