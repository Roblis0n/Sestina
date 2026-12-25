import { decodeLocalJson } from "./kernel-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";
import type { ReproductionRule } from "./reproduction-dto.js";
import { decodeFigureAnalysisRef, decodeManuscriptDocument, decodeManuscriptStatementReview, type ManuscriptDocumentDto, type ManuscriptCitationDto, type ManuscriptReferenceDto, type ManuscriptStatementReviewDto } from "./manuscript-dto.js";
import { decodeExternalComments, decodeExternalLocator, type ExternalCommentDto, type ExternalLocatorDto } from "./manuscript-external-dto.js";
import { decodeManuscriptMappingBasis, type ManuscriptMappingBasisDto } from "./manuscript-mapping-basis-dto.js";
import { decodeAnalysisUnitsEvidence, type AnalysisUnitsEvidenceDto } from "./analysis-units-dto.js";

const DOCX_COMMENT_TEXT_LIMIT = 2_097_152;
const DOCX_COMMENT_ROUND_TEXT_BYTES_LIMIT = 8_388_608;
const STRUCTURED_CONFLICT_TEXT_LIMIT = 2_097_152;
export const wordFollowUpIndexBytes = 2 * 1024 * 1024;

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
  | "not_applicable"
  | "defer"
  | "clarify";

export interface OpinionCommentDto {
  id: string;
  text: string;
  author: string | null;
  date: string | null;
  sourceStatus: "current" | "superseded";
  supersededBy: string | null;
  sourceRef: MaterialSourceRefDto | null;
  origin?: OpinionDocxCommentOriginDto;
  followUp?: { originalCommentId: string; originalItemId: string };
  start: number;
  end: number;
}
export interface OpinionDocxCommentOriginDto {
  kind: "docx_comment";
  snapshotCandidateId: string;
  snapshotId: string;
  commentId: string;
  fileDigest: string;
  parserVersion: string;
  externalQuote: string;
  locator: ExternalLocatorDto;
  sourceRange: { start: number | null; end: number | null; coordinateSpace: "document_visible_text" | "anchored_node"; bookmark?: string };
  mapping: {
    status: "confirmed_candidate" | "requires_confirmation" | "unsupported" | "orphaned";
    sectionId?: string;
    blockId?: string;
    nodeId?: string;
    field?: OpinionStructuredTargetDto["field"] | null;
    cell?: { row: number; column: number };
    start?: number;
    end?: number;
    quote?: string;
    reasonCodes: string[];
  };
  reportedAuthor?: { author?: string | null; initials?: string | null };
  reportedDate?: string;
  externalState: {
    resolved: boolean | null;
    threaded: boolean;
    parentCommentId?: string;
    replies: { commentId: string; parentCommentId?: string; text: string; reportedAuthor?: { author?: string | null; initials?: string | null }; reportedDate?: string }[];
    unsupportedParts: string[];
  };
}
export interface OpinionManuscriptBindingDto {
  manuscriptId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  receiptId: string;
}
export function sameOpinionManuscriptBinding(left: OpinionManuscriptBindingDto, right: OpinionManuscriptBindingDto): boolean {
  return left.manuscriptId === right.manuscriptId && left.draftId === right.draftId &&
    left.artifactId === right.artifactId && left.revisionId === right.revisionId && left.receiptId === right.receiptId;
}
export interface OpinionStructuredTargetDto {
  manuscriptId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  receiptId: string;
  sectionId: string;
  blockId: string;
  field: "text" | "figureCaption" | "figureAuthorExplanation" | "tableCell";
  cell?: { row: number; column: number };
  blockDigest?: string;
}
export interface OpinionStructuredManuscriptChoiceDto extends OpinionManuscriptBindingDto {
  title: string;
  version: number;
  current: boolean;
}
export interface OpinionDocxImportPreviewDto {
  candidateId: string;
  previewHash: string;
  snapshotId: string;
  fileDigest: string;
  parserVersion: string;
  manuscript: OpinionManuscriptBindingDto;
  comments: ExternalCommentDto[];
}
type WordReportedState = "resolved" | "open" | "unknown";
const wordReportedStates = ["resolved", "open", "unknown"] as const;
const knownWordStates = ["resolved", "open"] as const;
interface WordFollowUpSentReply { responseId: string; revisionId: string; text: string; author: string }
interface WordFollowUpFile { candidateId: string; name: string; digest: string }
export interface OpinionWordThreadStateDto {
  id: string; itemId: string; originalCommentId: string;
  sent: WordFollowUpFile; returned: WordFollowUpFile;
  externalState: { sent: typeof knownWordStates[number]; returned: typeof knownWordStates[number] };
  reply: WordFollowUpSentReply & { artifactId: string; receiptId: string };
  manuscript: OpinionManuscriptBindingDto;
  indexCandidateId: string; indexDigest: string;
}
export interface OpinionFollowUpReplyRefDto {
  artifactId: string;
  revisionId: string;
  receiptId: string;
  responseId: string;
}
export interface OpinionFollowUpReplyDto extends OpinionFollowUpReplyRefDto {
  adoptedAt?: string;
  draftCandidateId?: string;
  text: string;
  authorClaimBindings?: OpinionClaimBindingDto[];
  authorAssociations?: OpinionAuthorAssociationDto[];
  authorBasisIssues?: { associationId: string; reason: string }[];
}
export function opinionReplyKey(ref: OpinionFollowUpReplyRefDto) {
  return JSON.stringify([ref.artifactId, ref.revisionId, ref.receiptId, ref.responseId]);
}
/** Keep the complete adopted text, including unbound text and overlapping author selections. */
export function replySegments(reply: Pick<OpinionFollowUpReplyDto, "text" | "authorClaimBindings">) {
  const bindings = reply.authorClaimBindings ?? [];
  const offsets = [...new Set([0, reply.text.length, ...bindings.flatMap(row => [row.start, row.end])])].sort((a, b) => a - b);
  return offsets.slice(1).map((end, i) => {
    const start = offsets[i] ?? 0;
    return { start, text: reply.text.slice(start, end), bindings: bindings.filter(row => row.start <= start && row.end >= end) };
  });
}
export interface OpinionFollowUpDecisionDto {
  itemId: string;
  action: "end" | "resume";
  decidedAt: string;
  actorId: string;
  reason?: string;
  availableReplies?: OpinionFollowUpReplyRefDto[];
}
interface WordFollowUpFirstReply {
  responseId: string;
  revisionId: string;
  text: string;
  claimBindings: OpinionClaimBindingDto[];
  authorAssociations: OpinionAuthorAssociationDto[];
}
interface WordHistoryMessageDto {
  text: string; author: string; paragraphId: string; durableId: string;
  reply?: WordFollowUpFirstReply & { itemId: string; roundCandidateId: string; matrixRevisionId: string; receiptId: string };
}
interface WordFollowUpConversation {
  messages?: WordHistoryMessageDto[];
  original: { commentId: string; text: string; quote: string };
  firstReply: WordFollowUpFirstReply;
  historyManuscript?: OpinionManuscriptBindingDto;
  priorRound?: {
    followUp: { text: string; author: string };
    secondReply: { text: string; revisionId: string; responseId: string };
  };
  latestRound?: { followUp: { text: string; author: string }; thirdReply: WordFollowUpSentReply };
}
export interface OpinionWordFollowUpPreviewDto extends WordFollowUpConversation {
  candidateId: string;
  draftId: string;
  itemId: string;
  sentCandidateId: string;
  returnCandidateId: string;
  sentDigest: string;
  returnedDigest: string;
  manuscript: OpinionManuscriptBindingDto;
  externalState: { sent: WordReportedState; returned: WordReportedState };
  differences: { code: string; sent: unknown; returned: unknown }[];
  followUps: { id: string; text: string; author: string; date: string; alreadyImported: boolean; supported: boolean }[];
  stateRecord?: { id: string; alreadyRecorded: boolean; sentReply: WordFollowUpSentReply };
  previewHash: string;
}
export interface OpinionTargetDto {
  status: "unlocated" | "needs_confirmation" | "confirmed";
  artifactId?: string;
  revisionId?: string;
  fragmentId?: string;
  start?: number;
  end?: number;
  quote?: string;
  structured?: OpinionStructuredTargetDto;
}
export interface OpinionTargetReviewDto {
  id: string;
  itemId: string;
  previousTarget: OpinionTargetDto;
  newTarget: OpinionTargetDto & { status: "confirmed"; artifactId: string; revisionId: string; start: number; end: number; quote: string };
  reviewedChangeIds: string[];
  reason: string;
}
export interface OpinionTargetReanchorPositionDto {
  artifactId: string;
  revisionId: string;
  fragmentId?: string;
  start: number;
  end: number;
  quote: string;
  structured?: Omit<OpinionStructuredTargetDto, "blockDigest">;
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
  structuredTargets?: OpinionStructuredChangeTargetDto[];
}
export interface OpinionStructuredChangeTargetDto {
  editId: string;
  itemIds: string[];
  manuscriptId: string;
  sectionId: string;
  blockId: string;
  field: OpinionStructuredTargetDto["field"];
  cell?: { row: number; column: number };
  start: number;
  end: number;
  afterStart: number;
  afterEnd: number;
  before: string;
  after: string;
  baseBlockDigest: string;
  afterBlockDigest: string;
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
  reproductionRefs?: OpinionReproductionRefDto[];
}
export interface OpinionReproductionRefDto {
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
  sourceRef: ResultsSourceRefDto | null;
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
  judgment: "within_tolerance" | "outside_tolerance" | "rule_unconfirmed" | "mapping_uncertain" | "unit_uncertain" | "scope_uncertain" | "missing_material" | "missing_result" | "not_estimable" | "unsupported" | "partial" | "failed_or_unknown";
  comparisonReason: string | null;
  undefinedReason: string | null;
  missing: string[];
  rule: ReproductionRule;
  mappingSummary: string;
  scope: string | null;
  ols?: { termId: string | null; metric: string | null; modelId: string | null;
    numericJudgment: OpinionReproductionRefDto["judgment"];
    conditions: { identity: "matched" | "mismatch" | "unproven"; model: "matched" | "mismatch" | "unproven"; variables: "matched" | "mismatch" | "unproven"; units: "matched" | "mismatch" | "unproven"; sample: "unproven"; inference: "matched" | "mismatch" | "unproven" | "not_required" };
    valueStatus: "available" | "not_in_model" | "not_estimable" | "probability_underflow" | "representation_unavailable" | "missing_result" | "not_executed"; log10Probability: number | null };
}
export interface OpinionReproductionStatusDto {
  itemId: string;
  reportId: string;
  targetId: string;
  status: "current" | "historical" | "needs_review" | "unverifiable";
  reasons: string[];
}
export interface OpinionResponseDto {
  id: string;
  itemIds: string[];
  selected: boolean;
  text: string;
  status: "draft" | "needs_calibration" | "verified";
  staleReasons: string[];
  basisReview?: { id: string; itemIds: string[]; basisDigest: string; reason: string };
  claimBindings: OpinionClaimBindingDto[];
  bindingHistory?: OpinionClaimBindingDto[];
  unverifiedClaims: string[];
}
export interface OpinionAuthorBasisSuggestionDto { associationId: string; start: number; end: number; text: string }

export interface OpinionClaimBindingDto {
  id: string;
  kind: "revision" | "result" | "evidence" | "author_basis";
  referenceId: string;
  start: number;
  end: number;
  text: string;
  author?: { reason: string; historical: boolean; basisDigest: string; itemIds: string[] };
}
export type OpinionAuthorVersionDto = OpinionManuscriptBindingDto;
export type OpinionAuthorFactDto = {
  sectionId: string;
  blockId: string;
} & ({
  kind: "text_change";
  base: OpinionAuthorVersionDto;
  after: OpinionAuthorVersionDto;
  before: { start: number; end: number; text: string } | null;
  afterText: { start: number; end: number; text: string } | null;
} | {
  kind: "manuscript_statement_review";
  base: OpinionAuthorVersionDto;
  after: OpinionAuthorVersionDto;
  review: ManuscriptStatementReviewDto;
} | {
  kind: "manuscript_mapping_observation";
  version: OpinionAuthorVersionDto;
  basis: ManuscriptMappingBasisDto;
} | {
  kind: "supplementary_group_comparison";
  version: OpinionAuthorVersionDto;
  originalItemId: string;
  oldSourceRef: ResultsSourceRefDto;
  newSourceRef: ResultsSourceRefDto;
  group: { kind: "group"; group: string } | { kind: "missing"; group: null };
  before: { effectiveRows: number; mean: number | null };
  after: { effectiveRows: number; mean: number | null };
} | {
  kind: "word_follow_up_overall_statistics";
  version: OpinionAuthorVersionDto;
  originalItemId: string;
  oldSourceRef: ResultsSourceRefDto;
  newSourceRef: ResultsSourceRefDto;
} | {
  kind: "analysis_units";
  version: OpinionAuthorVersionDto;
  via?: ResultsSourceRefDto;
  referenceVersion?: number;
} & AnalysisUnitsEvidenceDto | {
  kind: "citation_added" | "citation_removed";
  base: OpinionAuthorVersionDto;
  after: OpinionAuthorVersionDto;
  citation: ManuscriptCitationDto;
  reference: ManuscriptReferenceDto;
  occurrence: number;
} | {
  kind: "current_excerpt";
  version: OpinionAuthorVersionDto;
  citation: ManuscriptCitationDto;
  reference: ManuscriptReferenceDto;
  occurrence: number;
});
export interface OpinionAuthorAssociationDto { id: string; itemId: string; reason: string; fact: OpinionAuthorFactDto }
export interface OpinionAuthorChoiceDto { id: string; fact: OpinionAuthorFactDto }
export interface OpinionAuthorChoicesDto { choices: OpinionAuthorChoiceDto[]; previewHash: string }
export interface OpinionAuthorLinkPreviewDto extends OpinionAuthorChoicesDto { associations: OpinionAuthorAssociationDto[]; reason: string }
export type OpinionAuthorBasisStateDto = "current" | "historical" | "needs_review" | "unavailable";
export interface OpinionAuthorBasisStatusDto { associationId: string; status: OpinionAuthorBasisStateDto; reasons: string[]; sourceNewer: boolean }
export interface OpinionAuthorClaimStatusDto { responseId: string; bindingId: string; status: OpinionAuthorBasisStateDto; reasons: string[] }
interface OpinionTaskReferenceDto { title: string | null; authors: string[]; year: number | null; doi: string | null }
type OpinionTaskBasisDto = { id: string; itemId: string; reason: string } & (
  | Pick<Extract<OpinionAuthorFactDto, { kind: "text_change" }>, "kind" | "before" | "afterText">
  | { kind: "citation_added" | "citation_removed"; reference: OpinionTaskReferenceDto }
  | { kind: "current_excerpt"; reference: OpinionTaskReferenceDto; excerpt: { sourceRef: MaterialSourceRefDto; start: number; end: number } }
);
export interface OpinionAuthorTaskPreviewDto {
  previewHash: string;
  context: {
    items: { id: string; text: string; disposition: string; reason: string }[];
    authorBasis: OpinionTaskBasisDto[];
    excerpts: Record<string, string>;
  };
}
export interface OpinionAuthorClaimPreviewDto {
  previewHash: string;
  responseId: string;
  start: number;
  end: number;
  text: string;
  associations: OpinionAuthorAssociationDto[];
  reason: string;
  sourceStatus: OpinionAuthorBasisStatusDto[];
  scientificValidity: "not_established";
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
    structured?: OpinionManuscriptBindingDto & { documentDigest: string };
  };
  comments: OpinionCommentDto[];
  sourceUpdates: OpinionSourceUpdateDto[];
  targetReviews: OpinionTargetReviewDto[];
  authorAssociations?: OpinionAuthorAssociationDto[];
  authorAssociationHistory?: OpinionAuthorAssociationDto[];
  wordThreadStates?: OpinionWordThreadStateDto[];
  followUpHistory?: OpinionFollowUpDecisionDto[];
  items: OpinionItemDto[];
  unprocessed: { commentId: string; start: number; end: number; text: string; reason: string }[];
  responses: OpinionResponseDto[];
}
export function opinionFollowUpEnded(round: OpinionRoundDto, itemId: string): boolean {
  return round.followUpHistory?.filter((decision) => decision.itemId === itemId).at(-1)?.action === "end";
}
export interface OpinionMatrixRefDto {
  draftVersion?: number;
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
export interface OpinionReplySubmissionDto {
  canReviewBasis?: boolean;
  responseId: string;
  itemIds: string[];
  selectedResponseIds: string[];
  conflictingResponseIds: string[];
  staleReasons: string[];
  applicableMatrices: OpinionMatrixRefDto[];
}
export interface OpinionPendingReplyReviewDto {
  reviewId: string;
  candidateId: string;
  draftId: string;
  draftVersion: number;
  roundId: string;
  responseIds: string[];
  itemIds: string[];
  matrix: OpinionMatrixRefDto;
  frozenResponses: OpinionResponseDto[];
  frozenAuthorAssociations: OpinionAuthorAssociationDto[];
  matchesCurrentDraft: boolean;
  canContinue: boolean;
  conflictReasons: string[];
}
export interface OpinionWorkspaceDto {
  pendingReplyReviewConflicts?: { reviewId: string; itemIds: string[]; reason: string }[];
  replySubmissions?: OpinionReplySubmissionDto[];
  pendingReplyReviews?: OpinionPendingReplyReviewDto[];
  candidateId: string;
  roundCandidateId: string;
  round: OpinionRoundDto;
  draftId: string | null;
  previewHash: string | null;
  invalidations: Record<string, unknown>[];
  availableMatrices: OpinionMatrixRefDto[];
  availableAdoptions: OpinionAdoptionDto[];
  availableReproductions?: OpinionReproductionRefDto[];
  reproductionStatuses?: OpinionReproductionStatusDto[];
  authorBasisStatuses?: OpinionAuthorBasisStatusDto[];
  replySuggestions?: Record<string, { runId: string; candidateId: string; suggestions: OpinionAuthorBasisSuggestionDto[] }>;
  claimStatuses?: OpinionAuthorClaimStatusDto[];
  pendingRevisionLinks: OpinionPendingRevisionLinkDto[];
}
export interface OpinionFollowUpSummaryDto {
  itemId: string;
  text: string;
  ended: boolean;
  latestDecision?: Pick<OpinionFollowUpDecisionDto, "action" | "reason" | "decidedAt">;
}
export interface OpinionRoundListRowDto {
  candidateId: string;
  roundCandidateId?: string;
  manuscriptTitle?: string;
  roundCreatedAt?: string;
  followUpItems?: OpinionFollowUpSummaryDto[];
  title: string;
  manuscript: { artifactId: string; revisionId: string };
  version: number;
  draftId: string | null;
  previewHash?: string | null;
  status?: "available" | "unavailable";
  unavailableReason?: "bound_source_forgotten" | "material_unavailable" | "receipt_missing" | "source_missing" |
    "receipt_mismatch" | "source_changed" | "material_blob_missing" | "material_blob_changed";
}

export function decodeOpinionRoundList(input: unknown): OpinionRoundListRowDto[] {
  const values = array(decodeLocalJson(input, 0, DOCX_COMMENT_TEXT_LIMIT));
  const roots = new Set<string>();
  return values.map((raw) => {
    const row = record(raw), manuscript = record(row.manuscript);
    const status = row.status ?? "available";
    if (
      !identity(row.candidateId) || !(row.roundCandidateId === undefined || identity(row.roundCandidateId)) ||
      !text(row.title, 1024) || !identity(manuscript.artifactId) || !identity(manuscript.revisionId) ||
      !int(row.version) || !(row.draftId === null || identity(row.draftId)) ||
      (row.previewHash !== undefined && row.previewHash !== null && !digest(row.previewHash)) ||
      !oneOf(status, ["available", "unavailable"] as const) ||
      (row.roundCreatedAt !== undefined && (!text(row.roundCreatedAt, 64) || !Number.isFinite(Date.parse(row.roundCreatedAt)))) ||
      (status === "unavailable" && (row.draftId !== null || !oneOf(row.unavailableReason, ["bound_source_forgotten", "material_unavailable",
        "receipt_missing", "source_missing", "receipt_mismatch", "source_changed", "material_blob_missing", "material_blob_changed"] as const))) ||
      (status === "available" && row.unavailableReason !== undefined)
    ) throw Error("invalid_opinions_projection");
    const root = row.roundCandidateId ?? row.candidateId;
    if (roots.has(root) || (row.manuscriptTitle !== undefined && !text(row.manuscriptTitle, 4096))) throw Error("invalid_opinions_projection");
    roots.add(root);
    const ids = new Set<string>();
    const followUpItems = row.followUpItems === undefined ? undefined : array(row.followUpItems).map((raw): OpinionFollowUpSummaryDto => {
      const item = record(raw);
      if (status === "unavailable" || !identity(item.itemId) || ids.has(item.itemId) ||
          !text(item.text, DOCX_COMMENT_TEXT_LIMIT) || typeof item.ended !== "boolean") throw Error("invalid_opinions_projection");
      ids.add(item.itemId);
      const latestDecision = item.latestDecision === undefined ? undefined : parseDecisionSummary(record(item.latestDecision));
      if (item.ended !== (latestDecision?.action === "end")) throw Error("invalid_opinions_projection");
      return { itemId: item.itemId, text: item.text, ended: item.ended, ...(latestDecision ? { latestDecision } : {}) };
    });
    return { ...row, status, ...(followUpItems ? { followUpItems } : {}) } as unknown as OpinionRoundListRowDto;
  });
}

export function decodeOpinionDocxImportPreview(input: unknown): OpinionDocxImportPreviewDto {
  decodeLocalJson(input, 0, DOCX_COMMENT_TEXT_LIMIT);
  const value = record(input), manuscript = parseManuscriptBinding(value.manuscript), comments = decodeExternalComments(array(value.comments, 10000));
  if (!identity(value.candidateId) || !digest(value.previewHash) || !identity(value.snapshotId) || !digest(value.fileDigest) || !identity(value.parserVersion) || manuscript.manuscriptId.length === 0) throw Error("invalid_opinion_docx_preview");
  return { candidateId: value.candidateId, previewHash: value.previewHash, snapshotId: value.snapshotId, fileDigest: value.fileDigest, parserVersion: value.parserVersion, manuscript, comments };
}

export function buildOpinionDocxImportInput(candidateId: string, previewHash: string, commentIds: string[]) {
  if (!identity(candidateId) || !digest(previewHash) || !commentIds.length || commentIds.some((id) => !identity(id)) || new Set(commentIds).size !== commentIds.length) throw Error("invalid_opinion_docx_selection");
  return { candidateId, previewHash, commentIds: [...commentIds] };
}
export function buildOpinionRevisionRecoveryInput(input: {
  candidateId: string;
  opinionDraftId: string;
  link: Pick<OpinionPendingRevisionLinkDto, "artifactId" | "revisionId" | "receiptId">;
}) {
  const { candidateId, opinionDraftId, link } = input;
  if (![candidateId, opinionDraftId, link.artifactId, link.revisionId, link.receiptId].every(identity)) throw Error("invalid_opinion_revision_recovery");
  return { candidateId, opinionDraftId, artifactId: link.artifactId, revisionId: link.revisionId, receiptId: link.receiptId };
}
export function buildOpinionResponseBasisReviewInput(input: {
  candidateId: string;
  draftId: string;
  responseId: string;
  reason: string;
  requestId: string;
}) {
  const { candidateId, draftId, responseId, requestId } = input;
  const reason = input.reason.trim();
  if (![candidateId, draftId, responseId, requestId].every(identity) || !reason || !text(reason, 4096)) throw Error("invalid_opinion_response_basis_review");
  return { candidateId, draftId, responseId, requestId, reason };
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
  availableReproductions?: OpinionReproductionRefDto[];
  reproductionStatuses?: OpinionReproductionStatusDto[];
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
  structured?: OpinionStructuredTargetDto;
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
  structuredPreview?: {
    manuscriptId: string; baseDraftId: string; currentDraftId: string; baseReceiptId: string; currentReceiptId: string;
    document: ManuscriptDocumentDto;
    conflicts: { editId: string; base: string; current: string; proposed: string; status: "unchanged" | "converged" | "conflict" | "ambiguous"; sectionId?: string; blockId?: string; field?: OpinionStructuredTargetDto["field"]; cell?: { row: number; column: number }; baseBlockDigest?: string; currentBlockDigest?: string }[];
  };
  manuscriptDraft?: { manuscriptId: string; draftId: string; previewHash: string };
  edits: OpinionRevisionEditDto[];
  selectedCount: number;
}
export function buildOpinionRevisionSaveInput(
  candidateId: string,
  opinionDraftId: string,
  expectedRevisionDraftId: string | null,
  sourceEdits: OpinionRevisionPreviewDto["edits"],
  replacements: Record<string, string>,
  additionalEdits: OpinionRevisionEditDto[] = [],
) {
  if (!candidateId || !opinionDraftId) throw Error("revision_preview_missing");
  const edits = [...sourceEdits, ...additionalEdits].map((edit) => ({
    id: edit.id,
    itemIds: edit.itemIds,
    start: edit.start,
    end: edit.end,
    original: edit.original,
    replacement: replacements[edit.id] ?? edit.replacement,
    selected: edit.selected,
    reason: edit.reason,
    ...(edit.structured ? { structured: edit.structured } : {}),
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
      start: target.start,
      end: target.end,
      quote: target.quote,
      ...(target.fragmentId ? { fragmentId: target.fragmentId } : {}),
      ...(target.structured ? { structured: target.structured } : {}),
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
function parseFollowUpReplyRef(input: unknown): OpinionFollowUpReplyRefDto {
  const value = record(input);
  if (!identity(value.artifactId) || !identity(value.revisionId) || !identity(value.receiptId) || !identity(value.responseId))
    throw Error("invalid_opinions_projection");
  return { artifactId: value.artifactId, revisionId: value.revisionId, receiptId: value.receiptId, responseId: value.responseId };
}
export function decodeOpinionFollowUpEvidence(input: unknown, itemId?: string, projectId?: string) {
  decodeLocalJson(input, 0, DOCX_COMMENT_TEXT_LIMIT);
  const payload = record(input), keys = new Set<string>();
  const readRef = (raw: unknown) => {
    const ref = parseFollowUpReplyRef(raw), key = opinionReplyKey(ref);
    if (keys.has(key)) throw Error("invalid_opinions_projection");
    keys.add(key);
    return ref;
  };
  const replies = array(payload.replies).map((raw): OpinionFollowUpReplyDto => {
    const value = record(raw), ref = readRef(value), body = value.text;
    if (!text(body, DOCX_COMMENT_TEXT_LIMIT) || value.draftCandidateId !== undefined && !identity(value.draftCandidateId)) throw Error("invalid_opinions_projection");
    const authorClaimBindings = array(value.authorClaimBindings ?? []).map(parseOpinionClaimBinding);
    const authorAssociations = array(value.authorAssociations ?? []).map(parseAuthorAssociation);
    const authorBasisIssues = array(value.authorBasisIssues ?? []).map(raw => {
      const issue = record(raw);
      if (!identity(issue.associationId) || !identity(issue.reason)) throw Error("invalid_opinions_projection");
      return { associationId: issue.associationId, reason: issue.reason };
    });
    if (new Set(authorAssociations.map(row => row.id)).size !== authorAssociations.length ||
        new Set(authorClaimBindings.map(row => row.id)).size !== authorClaimBindings.length ||
        authorAssociations.some(row => (itemId !== undefined && row.itemId !== itemId) ||
          (projectId !== undefined && (row.fact.kind === "word_follow_up_overall_statistics" || row.fact.kind === "supplementary_group_comparison") && row.fact.oldSourceRef.projectId !== projectId) ||
          (projectId !== undefined && row.fact.kind === "analysis_units" && row.fact.sourceRef.projectId !== projectId)) ||
        authorClaimBindings.some(binding => binding.kind !== "author_basis" || !binding.text || body.slice(binding.start, binding.end) !== binding.text ||
          (itemId !== undefined && !binding.author?.itemIds.includes(itemId)) ||
          !(authorAssociations.some(row => row.id === binding.referenceId && binding.author?.itemIds.includes(row.itemId)) ||
            authorBasisIssues.some(issue => issue.associationId === binding.referenceId)))) throw Error("invalid_opinions_projection");
    if (value.adoptedAt !== undefined && (!text(value.adoptedAt, 64) || !Number.isFinite(Date.parse(value.adoptedAt))))
      throw Error("invalid_opinions_projection");
    return { ...ref, text: body,
      ...(value.adoptedAt === undefined ? {} : { adoptedAt: value.adoptedAt }),
      ...(value.draftCandidateId === undefined ? {} : { draftCandidateId: value.draftCandidateId }),
      ...(value.authorClaimBindings === undefined ? {} : { authorClaimBindings }),
      ...(value.authorAssociations === undefined ? {} : { authorAssociations }),
      ...(value.authorBasisIssues === undefined ? {} : { authorBasisIssues }) };
  });
  const unavailableReplies = array(payload.unavailableReplies ?? []).map(raw => {
    const { reason } = record(raw);
    if (!identity(reason)) throw Error("invalid_opinions_projection");
    return { ...readRef(raw), reason };
  });
  const unavailableReasons = array(payload.unavailableReasons ?? []).map(reason => {
    if (!identity(reason)) throw Error("invalid_opinions_projection");
    return reason;
  });
  return { replies, unavailableReplies, unavailableReasons };
}
export function decodeOpinionFollowUpReplies(input: unknown) {
  return decodeOpinionFollowUpEvidence(input).replies;
}
function parseDecisionSummary(value: Record<string, unknown>) {
  if (!oneOf(value.action, ["end", "resume"] as const) ||
      !text(value.decidedAt, 64) || !Number.isFinite(Date.parse(value.decidedAt)) ||
      !(value.reason === undefined || text(value.reason, 4096))) throw Error("invalid_opinions_projection");
  return { action: value.action, decidedAt: value.decidedAt, ...(value.reason === undefined ? {} : { reason: value.reason }) };
}
function parseFollowUpDecision(input: unknown): OpinionFollowUpDecisionDto {
  const value = record(input);
  if (!identity(value.itemId) || !identity(value.actorId)) throw Error("invalid_opinions_projection");
  const availableReplies = value.availableReplies === undefined ? undefined : array(value.availableReplies, 10000).map(parseFollowUpReplyRef);
  return { itemId: value.itemId, ...parseDecisionSummary(value), actorId: value.actorId, ...(availableReplies === undefined ? {} : { availableReplies }) };
}
function parseReproductionEvidence(input: unknown): OpinionReproductionRefDto {
  const value = record(input);
  const allowed = ["schemaVersion", "reportId", "contractId", "contractDigest", "targetId", "targetDigest", "comparisonDigest", "artifactId", "revisionId", "receiptId", "candidateId", "reportDigest", "runId", "timing", "sourceRef", "executionStatus", "metric", "reportedText", "value", "actual", "rawActual", "absoluteDifference", "relativeDifference", "unit", "precision", "judgment", "comparisonReason", "undefinedReason", "missing", "rule", "mappingSummary", "scope", "ols"];
  if (Object.keys(value).some((key) => !allowed.includes(key)) || value.schemaVersion !== "1.0.0" ||
      !["reportId", "contractId", "targetId", "artifactId", "revisionId", "receiptId", "candidateId"].every((key) => identity(value[key])) ||
      !["contractDigest", "targetDigest", "comparisonDigest", "reportDigest"].every((key) => digest(value[key])) ||
      !(value.runId === null || identity(value.runId)) || !oneOf(value.timing, ["prospective", "post_hoc"] as const) ||
      !text(value.executionStatus, 512) || !text(value.metric, 512) || !text(value.reportedText, 2048) || !text(value.mappingSummary, 65536) ||
      !["unit", "precision", "scope", "comparisonReason", "undefinedReason"].every((key) => value[key] === null || text(value[key], 4096)) ||
      !Array.isArray(value.missing) || value.missing.some((reason) => !text(reason, 4096)) ||
      !["value", "actual", "rawActual", "absoluteDifference", "relativeDifference"].every((key) => value[key] === null || typeof value[key] === "number" && Number.isFinite(value[key])) ||
      !oneOf(value.judgment, ["within_tolerance", "outside_tolerance", "rule_unconfirmed", "mapping_uncertain", "unit_uncertain", "scope_uncertain", "missing_material", "missing_result", "not_estimable", "unsupported", "partial", "failed_or_unknown"] as const))
    throw Error("invalid_opinions_projection");
  if (value.ols !== undefined) {
    const ols = record(value.ols), conditions = record(ols.conditions);
    if (Object.keys(ols).some(key => !["termId", "metric", "modelId", "numericJudgment", "conditions", "valueStatus", "log10Probability"].includes(key)) ||
      Object.keys(conditions).some(key => !["identity", "model", "variables", "units", "sample", "inference"].includes(key)) ||
      !(ols.termId === null || text(ols.termId, 518) && (ols.termId === "intercept" || ols.termId.startsWith("field:") && ols.termId.slice(6).trim())) ||
      !(ols.metric === null || oneOf(ols.metric, ["effectiveRows", "rSquared", "adjustedRSquared", "coefficient", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"] as const)) ||
      !(ols.modelId === null || identity(ols.modelId)) ||
      !oneOf(ols.numericJudgment, ["within_tolerance", "outside_tolerance", "rule_unconfirmed", "mapping_uncertain", "unit_uncertain", "scope_uncertain", "missing_material", "missing_result", "not_estimable", "unsupported", "partial", "failed_or_unknown"] as const) ||
      !oneOf(ols.valueStatus, ["available", "not_in_model", "not_estimable", "probability_underflow", "representation_unavailable", "missing_result", "not_executed"] as const) ||
      !(ols.log10Probability === null || typeof ols.log10Probability === "number" && Number.isFinite(ols.log10Probability) && ols.log10Probability <= 0) ||
      !["identity", "model", "variables", "units"].every(key => oneOf(conditions[key], ["matched", "mismatch", "unproven"] as const)) ||
      conditions.sample !== "unproven" || !oneOf(conditions.inference, ["matched", "mismatch", "unproven", "not_required"] as const)) throw Error("invalid_opinions_projection");
    if (ols.valueStatus === "probability_underflow" && (ols.metric !== "pTwoSided" || ols.termId === null || ols.modelId === null || value.sourceRef === null ||
      typeof ols.log10Probability !== "number" || ols.log10Probability >= -323 || value.actual !== null || value.rawActual !== null)) throw Error("invalid_opinions_projection");
  }
  if (value.sourceRef !== null) {
    const ref = record(value.sourceRef), output = record(ref.output);
    if (!oneOf(ref.sourceKind, ["analysis-job", "pi-analysis-job"] as const) || ref.runId !== value.runId ||
        !identity(ref.jobAttemptId) || !digest(ref.executionIdentity) || !identity(output.candidateId) || !digest(output.digest) || !identity(output.name) || !int(output.bytes))
      throw Error("invalid_opinions_projection");
  }
  const rule = record(value.rule);
  const nonnegative = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
  if (!oneOf(rule.kind, ["unconfirmed", "absolute", "relative", "combined", "interval"] as const) ||
      rule.kind !== "unconfirmed" && (!text(rule.reason, 4096) || !rule.reason.trim()) ||
      (rule.kind === "absolute" || rule.kind === "combined") && !nonnegative(rule.absolute) ||
      (rule.kind === "relative" || rule.kind === "combined") && (!nonnegative(rule.relative) || !nonnegative(rule.nearZero) || !oneOf(rule.zeroPolicy, rule.kind === "relative" ? ["uncomparable"] as const : ["uncomparable", "absolute"] as const)) ||
      rule.kind === "combined" && !oneOf(rule.combine, ["all", "any"] as const) ||
      rule.kind === "interval" && (typeof rule.lower !== "number" || !Number.isFinite(rule.lower) || typeof rule.upper !== "number" || !Number.isFinite(rule.upper) || rule.lower > rule.upper || typeof rule.lowerInclusive !== "boolean" || typeof rule.upperInclusive !== "boolean" || rule.lower === rule.upper && (!rule.lowerInclusive || !rule.upperInclusive)))
    throw Error("invalid_opinions_projection");
  return value as unknown as OpinionReproductionRefDto;
}
function parseReproductionRefs(input: unknown): OpinionReproductionRefDto[] {
  const refs = array(input, 10000).map(parseReproductionEvidence);
  if (new Set(refs.map((ref) => JSON.stringify([ref.reportId, ref.targetId]))).size !== refs.length) throw Error("invalid_opinions_projection");
  return refs;
}
function parseReproductionStatuses(input: unknown, round: OpinionRoundDto): OpinionReproductionStatusDto[] {
  const statuses = array(input).map((raw) => {
    const row = record(raw);
    if (!identity(row.itemId) || !identity(row.reportId) || !identity(row.targetId) ||
        !oneOf(row.status, ["current", "historical", "needs_review", "unverifiable"] as const) ||
        !Array.isArray(row.reasons) || row.reasons.some((reason) => !text(reason, 2048)) ||
        !round.items.some((item) => item.id === row.itemId && item.reproductionRefs?.some((ref) => ref.reportId === row.reportId && ref.targetId === row.targetId))) throw Error("invalid_opinions_projection");
    return row as unknown as OpinionReproductionStatusDto;
  });
  if (new Set(statuses.map((row) => JSON.stringify([row.itemId, row.reportId, row.targetId]))).size !== statuses.length) throw Error("invalid_opinions_projection");
  return statuses;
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
function parseReportedAuthor(input: unknown) {
  const author = record(input);
  if (author.author !== undefined && !(author.author === null || text(author.author, 256)) || author.initials !== undefined && !(author.initials === null || text(author.initials, 64))) throw Error("invalid_opinions_projection");
  return author as { author?: string | null; initials?: string | null };
}
function parseDocxCommentOrigin(input: unknown): OpinionDocxCommentOriginDto {
  const origin = record(input), sourceRange = record(origin.sourceRange), mapping = record(origin.mapping), externalState = record(origin.externalState);
  const locator = decodeExternalLocator(origin.locator);
  if (origin.kind !== "docx_comment" || !identity(origin.snapshotCandidateId) || !identity(origin.snapshotId) || !identity(origin.commentId) || !digest(origin.fileDigest) || !identity(origin.parserVersion) || !text(origin.externalQuote, DOCX_COMMENT_TEXT_LIMIT) || !(sourceRange.start === null || int(sourceRange.start)) || !(sourceRange.end === null || int(sourceRange.end)) || int(sourceRange.start) && int(sourceRange.end) && sourceRange.end < sourceRange.start || !oneOf(sourceRange.coordinateSpace, ["document_visible_text", "anchored_node"] as const) || sourceRange.bookmark !== undefined && !text(sourceRange.bookmark, 256) || !oneOf(mapping.status, ["confirmed_candidate", "requires_confirmation", "unsupported", "orphaned"] as const) || !Array.isArray(mapping.reasonCodes) || mapping.reasonCodes.some((code) => !identity(code)) || !(externalState.resolved === null || typeof externalState.resolved === "boolean") || typeof externalState.threaded !== "boolean" || externalState.parentCommentId !== undefined && !identity(externalState.parentCommentId) || !Array.isArray(externalState.replies) || !Array.isArray(externalState.unsupportedParts) || externalState.unsupportedParts.some((part) => !text(part, 2048))) throw Error("invalid_opinions_projection");
  for (const key of ["sectionId", "blockId", "nodeId"]) if (mapping[key] !== undefined && !text(mapping[key], 16384)) throw Error("invalid_opinions_projection");
  if (mapping.quote !== undefined && !text(mapping.quote, DOCX_COMMENT_TEXT_LIMIT)) throw Error("invalid_opinions_projection");
  if (mapping.field !== undefined && mapping.field !== null && !oneOf(mapping.field, ["text", "figureCaption", "figureAuthorExplanation", "tableCell"] as const)) throw Error("invalid_opinions_projection");
  if (mapping.start !== undefined && !int(mapping.start) || mapping.end !== undefined && !int(mapping.end) || int(mapping.start) && int(mapping.end) && mapping.end < mapping.start) throw Error("invalid_opinions_projection");
  if (mapping.cell !== undefined) {
    const cell = record(mapping.cell);
    if (!int(cell.row) || !int(cell.column) || mapping.field !== "tableCell") throw Error("invalid_opinions_projection");
  }
  if (mapping.field === "tableCell" && mapping.cell === undefined) throw Error("invalid_opinions_projection");
  const replies = array(externalState.replies, 10000).map((raw) => {
    const reply = record(raw);
    if (!identity(reply.commentId) || reply.parentCommentId !== undefined && !identity(reply.parentCommentId) || !text(reply.text, DOCX_COMMENT_TEXT_LIMIT) || reply.reportedDate !== undefined && !text(reply.reportedDate, 64)) throw Error("invalid_opinions_projection");
    return { ...reply, ...(reply.reportedAuthor !== undefined ? { reportedAuthor: parseReportedAuthor(reply.reportedAuthor) } : {}) } as OpinionDocxCommentOriginDto["externalState"]["replies"][number];
  });
  if (origin.reportedDate !== undefined && !text(origin.reportedDate, 64)) throw Error("invalid_opinions_projection");
  const reasonCodes = mapping.reasonCodes as string[];
  return { ...origin, locator, sourceRange, mapping: { ...mapping, reasonCodes: [...reasonCodes] }, replies, ...(origin.reportedAuthor !== undefined ? { reportedAuthor: parseReportedAuthor(origin.reportedAuthor) } : {}) } as unknown as OpinionDocxCommentOriginDto;
}
function parseComment(input: unknown): OpinionCommentDto {
  const value = record(input);
  const sourceRef = value.sourceRef === null ? null : parseSourceRef(value.sourceRef);
  if (value.docxOrigin !== undefined && value.origin !== undefined) throw Error("invalid_opinions_projection");
  const { docxOrigin, ...commentFields } = value;
  const originInput = docxOrigin ?? value.origin;
  const origin = originInput === undefined ? undefined : parseDocxCommentOrigin(originInput);
  const followUp = value.followUp === undefined ? undefined : record(value.followUp);
  const sourceStatus = value.sourceStatus ?? "current", supersededBy = value.supersededBy ?? null;
  if (
    !identity(value.id) || !text(value.text, origin ? DOCX_COMMENT_TEXT_LIMIT : undefined) || (sourceRef === null) !== (origin?.kind === "docx_comment") ||
    (sourceRef === null && (value.start !== 0 || value.end !== value.text.length)) ||
    !(value.author === null || text(value.author, 256)) ||
    !(value.date === null || text(value.date, 64)) ||
    !oneOf(sourceStatus, ["current", "superseded"] as const) ||
    !(supersededBy === null || identity(supersededBy)) ||
    (sourceStatus === "current" && supersededBy !== null) ||
    (followUp !== undefined && (!origin || !identity(followUp.originalCommentId) || !identity(followUp.originalItemId))) ||
    !int(value.start) || !int(value.end) || value.end < value.start ||
    value.end - value.start !== value.text.length ||
    (sourceRef !== null && sourceRef.fragmentId.length === 0)
  ) throw Error("invalid_opinions_projection");
  return { ...commentFields, sourceRef, ...(origin ? { origin } : {}), sourceStatus, supersededBy } as unknown as OpinionCommentDto;
}
function parseTarget(input: unknown): OpinionTargetDto {
  const target = record(input);
  if (!oneOf(target.status, ["unlocated", "needs_confirmation", "confirmed"] as const)) throw Error("invalid_opinions_projection");
  if (target.status === "confirmed") {
    if (!identity(target.artifactId) || !identity(target.revisionId) || !int(target.start) || !int(target.end) || target.end < target.start || !text(target.quote, 16384)) throw Error("invalid_opinions_projection");
    if (target.structured !== undefined) {
      const structured = parseStructuredTarget(target.structured);
      if (structured.artifactId !== target.artifactId || structured.revisionId !== target.revisionId) throw Error("invalid_opinions_projection");
    }
    if (target.structured === undefined && !identity(target.fragmentId) || target.fragmentId !== undefined && !identity(target.fragmentId)) throw Error("invalid_opinions_projection");
    return target as unknown as OpinionTargetDto;
  }
  if (target.structured !== undefined) parseStructuredTarget(target.structured);
  for (const key of ["artifactId", "revisionId", "fragmentId", "quote"]) if (target[key] !== undefined && !text(target[key], 16384)) throw Error("invalid_opinions_projection");
  for (const key of ["start", "end"]) if (target[key] !== undefined && !int(target[key])) throw Error("invalid_opinions_projection");
  const start = target.start, end = target.end;
  if (int(start) && int(end) && end < start) throw Error("invalid_opinions_projection");
  return target as unknown as OpinionTargetDto;
}
function parseStructuredTarget(input: unknown): OpinionStructuredTargetDto {
  const target = record(input);
  if (!identity(target.manuscriptId) || !identity(target.draftId) || !identity(target.artifactId) || !identity(target.revisionId) || !identity(target.receiptId) || !identity(target.sectionId) || !identity(target.blockId) || !oneOf(target.field, ["text", "figureCaption", "figureAuthorExplanation", "tableCell"] as const) || target.blockDigest !== undefined && !digest(target.blockDigest)) throw Error("invalid_opinions_projection");
  if (target.cell !== undefined) {
    const cell = record(target.cell);
    if (!int(cell.row) || !int(cell.column) || target.field !== "tableCell") throw Error("invalid_opinions_projection");
  }
  if (target.field === "tableCell" && target.cell === undefined) throw Error("invalid_opinions_projection");
  return target as unknown as OpinionStructuredTargetDto;
}
function parseManuscriptBinding(input: unknown, hasDigest = false): OpinionManuscriptBindingDto & { documentDigest?: string } {
  const binding = record(input);
  if (!identity(binding.manuscriptId) || !identity(binding.draftId) || !identity(binding.artifactId) || !identity(binding.revisionId) || !identity(binding.receiptId) || (hasDigest && !digest(binding.documentDigest))) throw Error("invalid_opinions_projection");
  return binding as unknown as OpinionManuscriptBindingDto & { documentDigest?: string };
}
export function decodeOpinionManuscriptChoices(input: unknown): { versions: OpinionStructuredManuscriptChoiceDto[] } {
  const draftKeys = new Set<string>(), heads = new Set<string>();
  const versions = array(record(decodeLocalJson(input)).versions).map((raw): OpinionStructuredManuscriptChoiceDto => {
    const value = record(raw), identity = parseManuscriptBinding(value), { title, version, current } = value;
    const key = JSON.stringify([identity.manuscriptId, identity.draftId]);
    if (!text(title, 4096) || !int(version) || version < 1 || typeof current !== "boolean" ||
        draftKeys.has(key) || current && heads.has(identity.manuscriptId)) throw Error("invalid_opinions_projection");
    draftKeys.add(key);
    if (current) heads.add(identity.manuscriptId);
    return { manuscriptId: identity.manuscriptId, draftId: identity.draftId, artifactId: identity.artifactId, revisionId: identity.revisionId,
      receiptId: identity.receiptId, title, version, current };
  });
  return { versions };
}
export function decodeOpinionStatementReviewFact(input: unknown): Extract<OpinionAuthorFactDto, { kind: "manuscript_statement_review" }> {
  const fact = record(input);
  const base = parseManuscriptBinding(fact.base), after = parseManuscriptBinding(fact.after);
  const review = decodeManuscriptStatementReview(fact.review);
  if (fact.kind !== "manuscript_statement_review" || !identity(fact.sectionId) || !identity(fact.blockId) ||
    base.artifactId !== after.artifactId || base.manuscriptId !== after.manuscriptId || base.revisionId === after.revisionId ||
    base.draftId === after.draftId || review.target.artifactId !== base.artifactId ||
    review.target.revisionId !== base.revisionId || review.target.draftId !== base.draftId || review.target.blockId !== fact.blockId)
    throw Error("invalid_opinions_projection");
  return { kind: fact.kind, sectionId: fact.sectionId, blockId: fact.blockId, base, after, review };
}
export function decodeOpinionMappingObservationFact(input: unknown): Extract<OpinionAuthorFactDto, { kind: "manuscript_mapping_observation" }> {
  const fact = record(input), version = parseManuscriptBinding(fact.version), basis = decodeManuscriptMappingBasis(fact.basis);
  if (fact.kind !== "manuscript_mapping_observation" || !identity(fact.sectionId) || !identity(fact.blockId) ||
      fact.sectionId !== basis.sectionId || fact.blockId !== basis.blockId ||
      version.manuscriptId !== basis.version.manuscriptId || version.draftId !== basis.version.draftId ||
      version.artifactId !== basis.version.artifactId || version.revisionId !== basis.version.revisionId ||
      version.receiptId !== basis.version.receiptId || basis.observation.status !== "included" ||
      basis.observation.value === null || basis.observation.group !== basis.mapping.after || basis.mapping.newReference.record === null)
    throw Error("invalid_opinions_projection");
  return { kind: fact.kind, sectionId: fact.sectionId, blockId: fact.blockId, version, basis };
}
export function decodeOpinionOverallStatisticsFact(input: unknown): Extract<OpinionAuthorFactDto, { kind: "word_follow_up_overall_statistics" }> {
  const fact = record(input), version = parseManuscriptBinding(fact.version);
  const oldSourceRef = decodeFigureAnalysisRef(fact.oldSourceRef), newSourceRef = decodeFigureAnalysisRef(fact.newSourceRef);
  if (fact.kind !== "word_follow_up_overall_statistics" || !identity(fact.sectionId) || !identity(fact.blockId) || !identity(fact.originalItemId) ||
      oldSourceRef.projectId !== newSourceRef.projectId || oldSourceRef.runId === newSourceRef.runId ||
      oldSourceRef.sourceKind !== "analysis-job" || newSourceRef.sourceKind !== "analysis-job" ||
      oldSourceRef.output.name !== "statistics.json" || newSourceRef.output.name !== "statistics.json") throw Error("invalid_opinions_projection");
  return { kind: fact.kind, version, sectionId: fact.sectionId, blockId: fact.blockId, originalItemId: fact.originalItemId, oldSourceRef, newSourceRef };
}
export function decodeOpinionSupplementaryGroupFact(input: unknown): Extract<OpinionAuthorFactDto, { kind: "supplementary_group_comparison" }> {
  const fact = record(input), version = parseManuscriptBinding(fact.version), selected = record(fact.group);
  const oldSourceRef = decodeFigureAnalysisRef(fact.oldSourceRef), newSourceRef = decodeFigureAnalysisRef(fact.newSourceRef);
  if (fact.kind !== "supplementary_group_comparison" || !identity(fact.sectionId) || !identity(fact.blockId) || !identity(fact.originalItemId) ||
      oldSourceRef.projectId !== newSourceRef.projectId || oldSourceRef.runId === newSourceRef.runId ||
      [oldSourceRef, newSourceRef].some(ref => !ref.input || ref.sourceKind !== "analysis-job" || ref.output.name !== "statistics.json"))
    throw Error("invalid_opinions_projection");
  const group = selected.kind === "missing" && selected.group === null ? { kind: "missing", group: null } as const :
    selected.kind === "group" && typeof selected.group === "string" && selected.group.length > 0 && selected.group.length <= 512
      ? { kind: "group", group: selected.group } as const : undefined;
  if (!group) throw Error("invalid_opinions_projection");
  function sample(value: unknown) {
    const { effectiveRows, mean } = record(value);
    if (typeof effectiveRows !== "number" || !Number.isSafeInteger(effectiveRows) || effectiveRows < 0 ||
        !(mean === null || typeof mean === "number" && Number.isFinite(mean)) ||
        (effectiveRows === 0) !== (mean === null)) throw Error("invalid_opinions_projection");
    return { effectiveRows, mean };
  }
  return { kind: fact.kind, version, sectionId: fact.sectionId, blockId: fact.blockId, originalItemId: fact.originalItemId,
    oldSourceRef, newSourceRef, group, before: sample(fact.before), after: sample(fact.after) };
}
export function decodeOpinionAnalysisUnitsFact(input: unknown): Extract<OpinionAuthorFactDto, { kind: "analysis_units" }> {
  const fact = record(input), version = parseManuscriptBinding(fact.version);
  const units = decodeAnalysisUnitsEvidence(fact), sourceRef = decodeFigureAnalysisRef(fact.sourceRef);
  const via = fact.via === undefined ? undefined : decodeFigureAnalysisRef(fact.via);
  if (fact.kind !== "analysis_units" || !identity(fact.sectionId) || !identity(fact.blockId) ||
      via && (via.projectId !== sourceRef.projectId || via.runId === sourceRef.runId) ||
      fact.referenceVersion !== undefined && (!int(fact.referenceVersion) || fact.referenceVersion < 1))
    throw Error("invalid_opinions_projection");
  return { ...units, kind: fact.kind, version, sectionId: fact.sectionId, blockId: fact.blockId, sourceRef,
    ...(via ? { via } : {}), ...(typeof fact.referenceVersion === "number" ? { referenceVersion: fact.referenceVersion } : {}) };
}
function parseAuthorFact(input: unknown): OpinionAuthorFactDto {
  const fact = record(input);
  if (fact.kind === "manuscript_statement_review") return decodeOpinionStatementReviewFact(fact);
  if (fact.kind === "manuscript_mapping_observation") return decodeOpinionMappingObservationFact(fact);
  if (fact.kind === "word_follow_up_overall_statistics") return decodeOpinionOverallStatisticsFact(fact);
  if (fact.kind === "supplementary_group_comparison") return decodeOpinionSupplementaryGroupFact(fact);
  if (fact.kind === "analysis_units") return decodeOpinionAnalysisUnitsFact(fact);
  if (!identity(fact.sectionId) || !identity(fact.blockId) || !oneOf(fact.kind, ["text_change", "citation_added", "citation_removed", "current_excerpt"] as const)) throw Error("invalid_opinions_projection");
  if (fact.kind === "current_excerpt") parseManuscriptBinding(fact.version);
  else { parseManuscriptBinding(fact.base); parseManuscriptBinding(fact.after); }
  if (fact.kind === "text_change") {
    for (const part of [fact.before, fact.afterText]) {
      if (part === null) continue;
      const range = record(part);
      if (!int(range.start) || !int(range.end) || range.end < range.start || !text(range.text, 2_097_152) || range.text.length !== range.end - range.start) throw Error("invalid_opinions_projection");
    }
  } else {
    const citation = record(fact.citation), reference = record(fact.reference), evidence = record(citation.authorEvidence), matrix = record(evidence.matrixRef), location = record(citation.manuscriptLocation);
    parseSourceRef(citation.sourceRef); parseSourceRef(reference.sourceRef);
    if (!int(fact.occurrence) || !identity(citation.referenceId) || citation.referenceId !== reference.id ||
      !identity(citation.sourceKey) || !int(citation.start) || !int(citation.end) || citation.end <= citation.start ||
      !text(citation.quote, 16384) || citation.quote.length !== citation.end - citation.start ||
      !identity(location.sectionId) || !identity(location.blockId) || !int(location.offset) ||
      evidence.schemaVersion !== "1.0.0" || evidence.sourceType !== "local_author" ||
      !identity(matrix.artifactId) || !identity(matrix.revisionId) || !identity(evidence.adoptionReceiptId) ||
      !identity(evidence.rowId) || !digest(evidence.rowDigest) || !digest(evidence.excerptKey) || !identity(evidence.linkId) ||
      !text(evidence.providedScope, 2048) || !text(evidence.materialPart, 2048) || !text(evidence.providedCoverage, 2048) ||
      !text(evidence.relationReason, 16384) || !text(evidence.confirmationReason, 16384) ||
      !Array.isArray(evidence.gaps) || evidence.gaps.some((gap) => !text(gap, 2048)) ||
      !text(reference.sourceName, 16384)) throw Error("invalid_opinions_projection");
    record(citation.locator);
  }
  return fact as unknown as OpinionAuthorFactDto;
}
function parseAuthorAssociation(input: unknown): OpinionAuthorAssociationDto {
  const association = record(input);
  if (!identity(association.id) || !identity(association.itemId) || !text(association.reason, 16384) || !association.reason.trim()) throw Error("invalid_opinions_projection");
  return { id: association.id, itemId: association.itemId, reason: association.reason, fact: parseAuthorFact(association.fact) };
}
function parseOpinionClaimBinding(input: unknown): OpinionClaimBindingDto {
  const binding = record(input);
  if (!identity(binding.id) || !oneOf(binding.kind, ["revision", "result", "evidence", "author_basis"] as const) || !identity(binding.referenceId) || !int(binding.start) || !int(binding.end) || binding.end < binding.start || !text(binding.text, 16384) || binding.text.length !== binding.end - binding.start) throw Error("invalid_opinions_projection");
  if (binding.kind === "author_basis") {
    const author = record(binding.author);
    if (!text(author.reason, 16384) || !author.reason.trim() || typeof author.historical !== "boolean" || !digest(author.basisDigest) ||
      !Array.isArray(author.itemIds) || !author.itemIds.length || author.itemIds.some((id) => !identity(id))) throw Error("invalid_opinions_projection");
  } else if (binding.author !== undefined) throw Error("invalid_opinions_projection");
  return binding as unknown as OpinionClaimBindingDto;
}
function wordHistoryMessages(raw: unknown): WordHistoryMessageDto[] {
  const seen = new Set<string>();
  return array(raw).map(input => {
    const message = record(input);
    const { text: body, author, durableId, paragraphId } = message;
    if (!text(body, DOCX_COMMENT_TEXT_LIMIT) || typeof author !== "string" || author.length > 256 ||
        !identity(durableId) || !identity(paragraphId) || seen.has(durableId)) throw Error("invalid_opinions_projection");
    seen.add(durableId);
    const row = { text: body, author, durableId, paragraphId };
    if (message.formalReply === undefined) {
      if (message.replyRevisionId !== undefined) throw Error("invalid_opinions_projection");
      return row;
    }
    const formal = record(message.formalReply), replies = record(formal.replies), matrix = record(formal.matrix);
    const { itemId, roundCandidateId } = formal;
    if (!identity(itemId) || !identity(roundCandidateId) || !identity(matrix.revisionId) || !identity(replies.revisionId) ||
        !identity(replies.receiptId) || replies.revisionId !== message.replyRevisionId || !identity(message.responseId))
      throw Error("invalid_opinions_projection");
    const claimBindings = array(formal.claimBindings).map(parseOpinionClaimBinding);
    const authorAssociations = array(formal.authorAssociations).map(parseAuthorAssociation);
    if (claimBindings.some(binding => body.slice(binding.start, binding.end) !== binding.text) ||
        authorAssociations.some(association => association.itemId !== itemId)) throw Error("invalid_opinions_projection");
    return { ...row, reply: { itemId, roundCandidateId, matrixRevisionId: matrix.revisionId, receiptId: replies.receiptId,
      revisionId: replies.revisionId, responseId: message.responseId, text: body, claimBindings, authorAssociations } };
  });
}
function parseWordFollowUpConversation(value: Record<string, unknown>): WordFollowUpConversation {
  const original = record(value.original), reply = record(value.firstReply);
  if (!identity(original.commentId) || !text(original.text, DOCX_COMMENT_TEXT_LIMIT) || !text(original.quote, DOCX_COMMENT_TEXT_LIMIT) ||
    !identity(reply.responseId) || !identity(reply.revisionId) || !text(reply.text, DOCX_COMMENT_TEXT_LIMIT))
    throw Error("invalid_opinions_projection");
  const claimBindings = array(reply.claimBindings).map(parseOpinionClaimBinding);
  const replyText = reply.text;
  if (claimBindings.some(binding => replyText.slice(binding.start, binding.end) !== binding.text))
    throw Error("invalid_opinions_projection");
  let priorRound: WordFollowUpConversation["priorRound"];
  if (value.priorRound !== undefined) {
    const prior = record(value.priorRound), followUp = record(prior.followUp), secondReply = record(prior.secondReply);
    if (!text(followUp.text, DOCX_COMMENT_TEXT_LIMIT) || !text(followUp.author, 256) ||
        !text(secondReply.text, DOCX_COMMENT_TEXT_LIMIT) || !identity(secondReply.revisionId) || !identity(secondReply.responseId))
      throw Error("invalid_opinions_projection");
    priorRound = { followUp: { text: followUp.text, author: followUp.author },
      secondReply: { text: secondReply.text, revisionId: secondReply.revisionId, responseId: secondReply.responseId } };
  }
  let latestRound: WordFollowUpConversation["latestRound"];
  if (value.latestRound !== undefined) {
    const latest = record(value.latestRound), followUp = record(latest.followUp);
    if (!text(followUp.text, DOCX_COMMENT_TEXT_LIMIT) || !text(followUp.author, 256))
      throw Error("invalid_opinions_projection");
    latestRound = { followUp: { text: followUp.text, author: followUp.author }, thirdReply: parseWordFollowUpSentReply(latest.thirdReply) };
  }
  return {
    original: { commentId: original.commentId, text: original.text, quote: original.quote },
    ...(value.messages === undefined ? {} : { messages: wordHistoryMessages(value.messages) }),
    firstReply: { responseId: reply.responseId, revisionId: reply.revisionId, text: replyText, claimBindings,
      authorAssociations: array(reply.authorAssociations).map(parseAuthorAssociation) },
    ...(value.historyManuscript === undefined ? {} : { historyManuscript: parseManuscriptBinding(value.historyManuscript) }),
    ...(priorRound ? { priorRound } : {}),
    ...(latestRound ? { latestRound } : {}),
  };
}
function parseWordFollowUpSentReply(input: unknown): WordFollowUpSentReply {
  const { responseId, revisionId, text: replyText, author } = record(input);
  if (!identity(responseId) || !identity(revisionId) || !text(replyText, DOCX_COMMENT_TEXT_LIMIT) || !text(author, 256))
    throw Error("invalid_opinions_projection");
  return { responseId, revisionId, text: replyText, author };
}
export function decodeOpinionWordFollowUpIndex(input: unknown, history: OpinionManuscriptBindingDto) {
  const value = decodeLocalJson(input, 0, wordFollowUpIndexBytes), index = record(value), target = parseManuscriptBinding(index.manuscript);
  const multiThread = index.schemaVersion === "2.1.0";
  const modern = multiThread || index.schemaVersion === "2.0.0";
  const word = index.wordReplies ?? index.wordThreadTransfer;
  const source = modern && word ? record(word).manuscript : undefined;
  const manuscript = source ? parseManuscriptBinding(source) : target;
  if (index.format !== "sestina-revision-delivery" || (!modern && index.schemaVersion !== "1.0.0") ||
      new TextEncoder().encode(JSON.stringify(value)).byteLength > wordFollowUpIndexBytes ||
      target.manuscriptId !== history.manuscriptId || target.artifactId !== history.artifactId ||
      manuscript.manuscriptId !== history.manuscriptId || manuscript.artifactId !== history.artifactId ||
      multiThread && !source ||
      index.wordThreadTransfer !== undefined && (record(index.wordThreadTransfer).targetRevisionId !== manuscript.revisionId ||
        modern && !sameOpinionManuscriptBinding(manuscript, target)))
    throw Error("invalid_opinions_projection");
  return { value, manuscript };
}
function parseFollowUpFile(input: unknown): WordFollowUpFile {
  const value = record(input);
  if (!identity(value.candidateId) || !text(value.name, 1024) || !digest(value.digest)) throw Error("invalid_opinions_projection");
  return { candidateId: value.candidateId, name: value.name, digest: value.digest };
}
function parseWordThreadState(input: unknown): OpinionWordThreadStateDto {
  const value = record(input), state = record(value.externalState), reply = record(value.reply);
  const { id, itemId, originalCommentId, indexCandidateId, indexDigest } = value;
  if (!identity(id) || !identity(itemId) || !identity(originalCommentId) || !identity(indexCandidateId) || !digest(indexDigest) ||
      !oneOf(state.sent, knownWordStates) || !oneOf(state.returned, knownWordStates) || state.sent === state.returned ||
      !identity(reply.artifactId) || !identity(reply.receiptId)) throw Error("invalid_opinions_projection");
  return { id, itemId, originalCommentId, indexCandidateId, indexDigest, externalState: { sent: state.sent, returned: state.returned },
    sent: parseFollowUpFile(value.sent), returned: parseFollowUpFile(value.returned), manuscript: parseManuscriptBinding(value.manuscript),
    reply: { ...parseWordFollowUpSentReply(reply), artifactId: reply.artifactId, receiptId: reply.receiptId } };
}
export function decodeOpinionWordFollowUpRead(input: unknown): WordFollowUpConversation & {
  roundCandidateId?: string;
  deliveries: { historyId: string; name: string; createdAt: string }[];
  manuscript?: OpinionManuscriptBindingDto; sent: { candidateId: string; name: string; digest: string };
  returned: { candidateId: string; name: string; digest: string }; returnedState: WordReportedState;
} {
  const value = record(input);
  const message = record(record(value.root).root);
  if (!oneOf(message.externalState, wordReportedStates)) throw Error("invalid_opinions_projection");
  const origins = value.deliveries ?? [];
  if (!Array.isArray(origins) || (value.roundCandidateId !== undefined && !identity(value.roundCandidateId))) throw Error("invalid_opinions_projection");
  const deliveries = origins.map(input => {
    const { historyId, name, createdAt } = record(input);
    if (!identity(historyId) || !text(name, 1024) || !text(createdAt, 64) || !Number.isFinite(Date.parse(createdAt))) throw Error("invalid_opinions_projection");
    return { historyId, name, createdAt };
  });
  return { ...parseWordFollowUpConversation(value), deliveries,
    ...(value.roundCandidateId ? { roundCandidateId: value.roundCandidateId } : {}),
    ...(value.manuscript === undefined ? {} : { manuscript: parseManuscriptBinding(value.manuscript) }),
    sent: parseFollowUpFile(value.sent), returned: parseFollowUpFile(value.returned), returnedState: message.externalState };
}
export function decodeOpinionWordFollowUpPreview(input: unknown): OpinionWordFollowUpPreviewDto {
  const value = record(input), state = record(value.externalState);
  const { candidateId, draftId, itemId, sentCandidateId, returnCandidateId, sentDigest, returnedDigest, previewHash } = value;
  if (!identity(candidateId) || !identity(draftId) || !identity(itemId) || !identity(sentCandidateId) || !identity(returnCandidateId) ||
    !digest(sentDigest) || !digest(returnedDigest) || !digest(previewHash) || !oneOf(state.sent, wordReportedStates) || !oneOf(state.returned, wordReportedStates))
    throw Error("invalid_opinions_projection");
  const conversation = parseWordFollowUpConversation(value);
  const differences = array(value.differences).map(raw => {
    const row = record(raw);
    if (!identity(row.code)) throw Error("invalid_opinions_projection");
    return { code: row.code, sent: decodeLocalJson(row.sent ?? null, 0, DOCX_COMMENT_TEXT_LIMIT),
      returned: decodeLocalJson(row.returned ?? null, 0, DOCX_COMMENT_TEXT_LIMIT) };
  });
  let stateRecord: OpinionWordFollowUpPreviewDto["stateRecord"];
  if (value.stateRecord !== undefined) {
    const { id, alreadyRecorded, sentReply } = record(value.stateRecord);
    const reply = parseWordFollowUpSentReply(sentReply);
    if (!identity(id) || typeof alreadyRecorded !== "boolean" || differences.length > 0 ||
      !oneOf(state.sent, knownWordStates) || !oneOf(state.returned, knownWordStates) || state.sent === state.returned ||
      conversation.latestRound && JSON.stringify(reply) !== JSON.stringify(conversation.latestRound.thirdReply))
      throw Error("invalid_opinions_projection");
    stateRecord = { id, alreadyRecorded, sentReply: reply };
  }
  return { ...conversation, candidateId, draftId, itemId, sentCandidateId, returnCandidateId, sentDigest, returnedDigest,
    previewHash, manuscript: parseManuscriptBinding(value.manuscript), externalState: { sent: state.sent, returned: state.returned },
    differences, ...(stateRecord ? { stateRecord } : {}),
    followUps: array(value.followUps).map(raw => {
      const row = record(raw);
      if (!identity(row.id) || !text(row.text, DOCX_COMMENT_TEXT_LIMIT) || !text(row.author, 256) || !text(row.date, 64) ||
        typeof row.alreadyImported !== "boolean" || typeof row.supported !== "boolean") throw Error("invalid_opinions_projection");
      return { id: row.id, text: row.text, author: row.author, date: row.date, alreadyImported: row.alreadyImported, supported: row.supported };
    }),
  };
}
const AUTHOR_BASIS_STATES = ["current", "historical", "needs_review", "unavailable"] as const;
function parseAuthorStatus(input: unknown): OpinionAuthorBasisStatusDto {
  const value = record(input);
  if (!identity(value.associationId) || !oneOf(value.status, AUTHOR_BASIS_STATES) || !Array.isArray(value.reasons) || value.reasons.some((reason) => !text(reason, 2048)) || typeof value.sourceNewer !== "boolean") throw Error("invalid_opinions_projection");
  return { associationId: value.associationId, status: value.status, reasons: value.reasons as string[], sourceNewer: value.sourceNewer };
}
export function decodeOpinionAuthorChoices(input: unknown): OpinionAuthorChoicesDto {
  decodeLocalJson(input, 0, 2_097_152);
  const value = record(input);
  if (!digest(value.previewHash)) throw Error("invalid_opinions_projection");
  const choices = array(value.choices, 10000).map((raw) => {
    const choice = record(raw);
    if (!identity(choice.id)) throw Error("invalid_opinions_projection");
    return { id: choice.id, fact: parseAuthorFact(choice.fact) };
  });
  if (new Set(choices.map((choice) => choice.id)).size !== choices.length) throw Error("invalid_opinions_projection");
  return { choices, previewHash: value.previewHash };
}
export function decodeOpinionAuthorLinkPreview(input: unknown): OpinionAuthorLinkPreviewDto {
  const choices = decodeOpinionAuthorChoices(input), value = record(input);
  if (!text(value.reason, 16384) || !value.reason.trim()) throw Error("invalid_opinions_projection");
  const associations = array(value.associations, 10000).map(parseAuthorAssociation);
  if (!associations.length || new Set(associations.map((entry) => entry.id)).size !== associations.length) throw Error("invalid_opinions_projection");
  return { ...choices, associations, reason: value.reason };
}
export function decodeOpinionAuthorClaimPreview(input: unknown): OpinionAuthorClaimPreviewDto {
  decodeLocalJson(input, 0, 2_097_152);
  const value = record(input);
  if (!digest(value.previewHash) || !identity(value.responseId) || !int(value.start) || !int(value.end) || value.end <= value.start ||
    !text(value.text, 16384) || value.text.length !== value.end - value.start || !text(value.reason, 16384) || !value.reason.trim() || value.scientificValidity !== "not_established") throw Error("invalid_opinions_projection");
  const associations = array(value.associations, 128).map(parseAuthorAssociation), sourceStatus = array(value.sourceStatus, 128).map(parseAuthorStatus);
  if (!associations.length || new Set(associations.map((entry) => entry.id)).size !== associations.length || sourceStatus.some((status) => !associations.some((entry) => entry.id === status.associationId))) throw Error("invalid_opinions_projection");
  return { previewHash: value.previewHash, responseId: value.responseId, start: value.start, end: value.end, text: value.text, associations, reason: value.reason, sourceStatus, scientificValidity: "not_established" };
}
export function decodeOpinionAuthorTaskPreview(input: unknown): OpinionAuthorTaskPreviewDto {
  decodeLocalJson(input, 0, 2_097_152);
  const value = record(input), context = record(value.context), excerpts = record(context.excerpts);
  if (!digest(value.previewHash)) throw Error("invalid_opinions_projection");
  const items = array(context.items, 128).map(raw => {
    const item = record(raw);
    if (!identity(item.id) || !text(item.text, 16384) || !text(item.disposition, 32) || !text(item.reason, 4096)) throw Error("invalid_opinions_projection");
    return { id: item.id, text: item.text, disposition: item.disposition, reason: item.reason };
  });
  const authorBasis = array(context.authorBasis, 128).map(raw => {
    const basis = record(raw);
    if (!identity(basis.id) || !items.some(item => item.id === basis.itemId) || !text(basis.reason, 4096)) throw Error("invalid_opinions_projection");
    if (basis.kind === "text_change") {
      for (const part of [basis.before, basis.afterText]) {
        if (part === null) continue;
        const range = record(part);
        if (!int(range.start) || !int(range.end) || !text(range.text, 2_097_152) || range.end - range.start !== range.text.length) throw Error("invalid_opinions_projection");
      }
    } else {
      const reference = record(basis.reference);
      if (!oneOf(basis.kind, ["citation_added", "citation_removed", "current_excerpt"] as const) ||
        (reference.title !== null && !text(reference.title, 4096)) || (reference.doi !== null && !text(reference.doi, 4096)) ||
        (reference.year !== null && !int(reference.year)) || !Array.isArray(reference.authors) || reference.authors.some(author => !text(author, 512)))
        throw Error("invalid_opinions_projection");
      if (basis.kind === "current_excerpt") {
        const excerpt = record(basis.excerpt), quote = excerpts[basis.id];
        parseSourceRef(excerpt.sourceRef);
        if (!int(excerpt.start) || !int(excerpt.end) || !text(quote, 16384) || excerpt.end - excerpt.start !== quote.length) throw Error("invalid_opinions_projection");
      }
    }
    return basis as unknown as OpinionTaskBasisDto;
  });
  return { previewHash: value.previewHash, context: { items, authorBasis, excerpts: excerpts as Record<string, string> } };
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
    !oneOf(disposition.kind, ["pending", "adopt", "partial", "explain", "disagree", "not_applicable", "defer", "clarify"] as const) ||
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
  if (value.reproductionRefs !== undefined) value.reproductionRefs = parseReproductionRefs(value.reproductionRefs);
  for (const raw of value.changes) {
    const change = record(raw);
    const changeItemIds = array(change.itemIds, 128).map((id) => { if (!identity(id)) throw Error("invalid_opinions_projection"); return id; });
    const changeEditIds = array(change.editIds, 128).map((id) => { if (!identity(id)) throw Error("invalid_opinions_projection"); return id; });
    if (!identity(change.id) || !changeItemIds.includes(value.id) || !identity(change.artifactId) || !identity(change.baseRevisionId) || !(change.newRevisionId === null || identity(change.newRevisionId)) || !(change.receiptId === null || identity(change.receiptId))) throw Error("invalid_opinions_projection");
    if (change.afterRefs !== undefined) {
      if (!Array.isArray(change.afterRefs)) throw Error("invalid_opinions_projection");
      for (const ref of change.afterRefs) {
        const parsed = parseSourceRef(ref);
        if (change.newRevisionId !== null && (parsed.artifactId !== change.artifactId || parsed.revisionId !== change.newRevisionId)) throw Error("invalid_opinions_projection");
      }
    }
    if (change.structuredTargets !== undefined) {
      const targets = array(change.structuredTargets, 128).map((rawTarget) => {
        const target = record(rawTarget);
        const itemIds = array(target.itemIds, 128).map((id) => { if (!identity(id) || !changeItemIds.includes(id)) throw Error("invalid_opinions_projection"); return id; });
        if (!identity(target.editId) || !changeEditIds.includes(target.editId) || !itemIds.length || new Set(itemIds).size !== itemIds.length || !identity(target.manuscriptId) || !identity(target.sectionId) || !identity(target.blockId) || !oneOf(target.field, ["text", "figureCaption", "figureAuthorExplanation", "tableCell"] as const) || !int(target.start) || !int(target.end) || target.end <= target.start || !int(target.afterStart) || !int(target.afterEnd) || target.afterEnd < target.afterStart || !text(target.before, DOCX_COMMENT_TEXT_LIMIT) || !text(target.after, DOCX_COMMENT_TEXT_LIMIT) || !digest(target.baseBlockDigest) || !digest(target.afterBlockDigest)) throw Error("invalid_opinions_projection");
        let cell: { row: number; column: number } | undefined;
        if (target.cell !== undefined) { const value = record(target.cell); if (!int(value.row) || !int(value.column) || target.field !== "tableCell") throw Error("invalid_opinions_projection"); cell = { row: value.row, column: value.column }; }
        if ((target.field === "tableCell") !== Boolean(cell)) throw Error("invalid_opinions_projection");
        return { editId: target.editId, itemIds, manuscriptId: target.manuscriptId, sectionId: target.sectionId, blockId: target.blockId, field: target.field, ...(cell ? { cell } : {}), start: target.start, end: target.end, afterStart: target.afterStart, afterEnd: target.afterEnd, before: target.before, after: target.after, baseBlockDigest: target.baseBlockDigest, afterBlockDigest: target.afterBlockDigest };
      });
      if (new Set(targets.map((target) => target.editId)).size !== targets.length || change.newRevisionId === null || change.receiptId === null) throw Error("invalid_opinions_projection");
      change.structuredTargets = targets;
    }
  }
  return value as unknown as OpinionItemDto;
}
function parseResponses(input: unknown, itemIds: ReadonlySet<string>): OpinionResponseDto[] {
  const responses = array(input).map((raw) => {
    const response = record(raw);
    const responseItemIds = array(response.itemIds, 128).map((id) => {
      if (!identity(id) || !itemIds.has(id)) throw Error("invalid_opinions_projection");
      return id;
    });
    if (!identity(response.id) || typeof response.selected !== "boolean" || !text(response.text, 65536) || !oneOf(response.status, ["draft", "needs_calibration", "verified"] as const) || !Array.isArray(response.staleReasons) || response.staleReasons.some((reason) => !text(reason, 2048)) || !Array.isArray(response.claimBindings) || !Array.isArray(response.unverifiedClaims)) throw Error("invalid_opinions_projection");
    let basisReview: OpinionResponseDto["basisReview"];
    if (response.basisReview !== undefined) {
      const review = record(response.basisReview), reviewItemIds = array(review.itemIds, 128).map((id) => {
        if (!identity(id) || !itemIds.has(id)) throw Error("invalid_opinions_projection");
        return id;
      });
      if (!identity(review.id) || !digest(review.basisDigest) || !text(review.reason, 16384) || !review.reason.trim() ||
        new Set(reviewItemIds).size !== reviewItemIds.length || !reviewItemIds.length) throw Error("invalid_opinions_projection");
      basisReview = { id: review.id, itemIds: reviewItemIds, basisDigest: review.basisDigest, reason: review.reason };
    }
    const claimBindings = response.claimBindings.map((input) => parseOpinionClaimBinding(input));
    const bindingHistory = array(response.bindingHistory ?? [], 512).map((input) => parseOpinionClaimBinding(input));
    const unverifiedClaims = response.unverifiedClaims.map((claim) => { if (!text(claim, 4096)) throw Error("invalid_opinions_projection"); return claim; });
    if (response.status === "verified" && (response.staleReasons.length > 0 || unverifiedClaims.length > 0)) throw Error("invalid_opinions_projection");
    return { ...response, itemIds: responseItemIds, ...(basisReview ? { basisReview } : {}), claimBindings, ...(response.bindingHistory === undefined ? {} : { bindingHistory }), unverifiedClaims } as unknown as OpinionResponseDto;
  });
  if (new Set(responses.map((item) => item.id)).size !== responses.length) throw Error("invalid_opinions_projection");
  return responses;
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
  let structuredManuscript: (OpinionManuscriptBindingDto & { documentDigest: string }) | undefined;
  if (manuscript.structured !== undefined) {
    const structured = record(manuscript.structured);
    if (
      (structured.artifactId !== undefined && structured.artifactId !== manuscript.artifactId) ||
      (structured.revisionId !== undefined && structured.revisionId !== manuscript.revisionId)
    ) throw Error("invalid_opinions_projection");
    structuredManuscript = parseManuscriptBinding({
      ...structured,
      artifactId: manuscript.artifactId,
      revisionId: manuscript.revisionId,
    }, true) as OpinionManuscriptBindingDto & { documentDigest: string };
  }
  const comments = array(value.comments).map(parseComment), commentMap = new Map(comments.map((item) => [item.id, item]));
  if (commentMap.size !== comments.length) throw Error("invalid_opinions_projection");
  let docxCommentTextBytes = 0;
  const addDocxCommentText = (value: string) => {
    docxCommentTextBytes += new TextEncoder().encode(value).byteLength;
    if (docxCommentTextBytes > DOCX_COMMENT_ROUND_TEXT_BYTES_LIMIT) throw Error("invalid_opinions_projection");
  };
  for (const comment of comments) if (comment.origin?.kind === "docx_comment") {
    addDocxCommentText(comment.text);
    addDocxCommentText(comment.origin.externalQuote);
    for (const reply of comment.origin.externalState.replies) addDocxCommentText(reply.text);
  }
  const items = array(value.items).map((item) => parseItem(item, commentMap)), itemIds = new Set(items.map((item) => item.id));
  if (itemIds.size !== items.length) throw Error("invalid_opinions_projection");
  const responses = parseResponses(value.responses, itemIds);
  const targetReviews = array(value.targetReviews ?? []).map((raw) => {
    const review = record(raw), previousTarget = parseTarget(review.previousTarget), newTarget = parseTarget(review.newTarget);
    if (!identity(review.id) || !identity(review.itemId) || !itemIds.has(review.itemId) || newTarget.status !== "confirmed" || !Array.isArray(review.reviewedChangeIds) || review.reviewedChangeIds.some((id) => !identity(id)) || !text(review.reason, 16384) || !review.reason.trim()) throw Error("invalid_opinions_projection");
    const item = items.find((candidate) => candidate.id === review.itemId);
    if (!item || review.reviewedChangeIds.some((changeId) => !item.changes.some((change) => change.id === changeId))) throw Error("invalid_opinions_projection");
    return { ...review, previousTarget, newTarget } as unknown as OpinionTargetReviewDto;
  });
  if (new Set(targetReviews.map((review) => review.id)).size !== targetReviews.length) throw Error("invalid_opinions_projection");
  for (const item of items) {
    const target = item.target;
    if (!target.structured) continue;
    const matchesRound = structuredManuscript?.manuscriptId === target.structured.manuscriptId && target.structured.draftId === structuredManuscript.draftId && target.structured.receiptId === structuredManuscript.receiptId && target.artifactId === manuscript.artifactId && target.revisionId === manuscript.revisionId;
    const hasConfirmedReanchor = targetReviews.some((review) => review.itemId === item.id && sameTargetLocation(review.newTarget, target));
    if (!matchesRound && !hasConfirmedReanchor) throw Error("invalid_opinions_projection");
  }
  const unprocessed = array(value.unprocessed).map((raw) => {
    const row = record(raw), comment = identity(row.commentId) ? commentMap.get(row.commentId) : undefined;
    if (!comment || !int(row.start) || !int(row.end) || row.end < row.start || row.end > comment.text.length || !text(row.text, 16384) || row.text !== comment.text.slice(row.start, row.end) || !text(row.reason, 2048)) throw Error("invalid_opinions_projection");
    return row as unknown as OpinionRoundDto["unprocessed"][number];
  });
  if (items.some((item) => item.parentItemId && !items.some((parent) => parent.id === item.parentItemId && parent.commentId === item.commentId))) throw Error("invalid_opinions_projection");
  const sourceUpdates = parseSourceUpdates(value.sourceUpdates ?? []);
  for (const update of sourceUpdates) for (const entry of update.entries) {
    const oldComments = entry.oldCommentIds.map((id) => commentMap.get(id)), newComments = entry.newCommentIds.map((id) => commentMap.get(id));
    const matchesSourceRevision = (comment: OpinionCommentDto | undefined, revisionId: string) => comment !== undefined && comment.sourceRef !== null && comment.sourceRef.artifactId === update.artifactId && comment.sourceRef.revisionId === revisionId;
    if (oldComments.some((comment) => !matchesSourceRevision(comment, update.fromRevisionId)) || newComments.some((comment) => !matchesSourceRevision(comment, update.toRevisionId))) throw Error("invalid_opinions_projection");
    if (entry.status === "exact_preserved" && (entry.oldCommentIds.length !== 1 || entry.newCommentIds.length !== 1 || entry.oldCommentIds[0] === entry.newCommentIds[0])) throw Error("invalid_opinions_projection");
    if (["exact_unconfirmed_pending", "changed_pending", "ambiguous_pending"].includes(entry.status) && (!entry.oldCommentIds.length || !entry.newCommentIds.length)) throw Error("invalid_opinions_projection");
  }
  const authorAssociations = array(value.authorAssociations ?? [], 10000).map(parseAuthorAssociation);
  if (new Set(authorAssociations.map((entry) => entry.id)).size !== authorAssociations.length || authorAssociations.some((entry) => !itemIds.has(entry.itemId))) throw Error("invalid_opinions_projection");
  const authorAssociationHistory = array(value.authorAssociationHistory ?? [], 10000).map(parseAuthorAssociation);
  const wordThreadStates = array(value.wordThreadStates ?? [], 10000).map(parseWordThreadState);
  const followUpHistory = array(value.followUpHistory ?? [], 10000).map(parseFollowUpDecision);
  if (new Set(wordThreadStates.map(state => state.id)).size !== wordThreadStates.length ||
      wordThreadStates.some(state => !items.some(item => item.id === state.itemId && item.commentId === state.originalCommentId) ||
        state.manuscript.manuscriptId !== structuredManuscript?.manuscriptId ||
        state.manuscript.artifactId !== structuredManuscript.artifactId)) throw Error("invalid_opinions_projection");
  return {
    ...value,
    manuscript: { ...manuscript, ...(structuredManuscript ? { structured: structuredManuscript } : {}) },
    comments,
    sourceUpdates,
    targetReviews,
    ...(value.authorAssociations === undefined ? {} : { authorAssociations }),
    ...(value.authorAssociationHistory === undefined ? {} : { authorAssociationHistory }),
    ...(value.wordThreadStates === undefined ? {} : { wordThreadStates }),
    ...(value.followUpHistory === undefined ? {} : { followUpHistory }),
    items,
    unprocessed,
    responses,
  } as unknown as OpinionRoundDto;
}
function sameTargetLocation(left: OpinionTargetDto, right: OpinionTargetDto): boolean {
  const a = left.structured, b = right.structured;
  const structuredMatches = a && b
    ? a.manuscriptId === b.manuscriptId && a.draftId === b.draftId && a.artifactId === b.artifactId && a.revisionId === b.revisionId && a.receiptId === b.receiptId && a.sectionId === b.sectionId && a.blockId === b.blockId && a.field === b.field && (a.cell?.row ?? null) === (b.cell?.row ?? null) && (a.cell?.column ?? null) === (b.cell?.column ?? null)
    : a === undefined && b === undefined;
  return left.status === right.status && left.artifactId === right.artifactId && left.revisionId === right.revisionId && left.fragmentId === right.fragmentId && left.start === right.start && left.end === right.end && left.quote === right.quote && structuredMatches;
}
function parseMatrices(input: unknown): OpinionMatrixRefDto[] {
  return array(input).map((raw) => {
    const matrix = record(raw);
    if ((matrix.draftVersion !== undefined && !int(matrix.draftVersion)) ||
        (matrix.adoptedAt !== undefined && (!text(matrix.adoptedAt, 64) || !Number.isFinite(Date.parse(matrix.adoptedAt)))))
      throw Error("invalid_opinions_projection");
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
function projectionIds(input: unknown) {
  const ids = array(input);
  if (!ids.every(identity) || ids.length !== new Set(ids).size) throw Error("invalid_opinions_projection");
  return ids;
}
function projectionReasons(input: unknown) {
  const reasons = array(input);
  if (!reasons.every((reason): reason is string => text(reason, 2048))) throw Error("invalid_opinions_projection");
  return reasons;
}
function parseReplyReviews(value: Record<string, unknown>, round: OpinionRoundDto) {
  const forRound = (matrix: OpinionMatrixRefDto) =>
    matrix.roundCandidateId === value.roundCandidateId && matrix.roundId === round.roundId;
  const responses = new Map(round.responses.map(row => [row.id, row]));
  const replySubmissions = array(value.replySubmissions ?? []).map((raw): OpinionReplySubmissionDto => {
    const row = record(raw), response = identity(row.responseId) && responses.get(row.responseId);
    const itemIds = projectionIds(row.itemIds), selectedResponseIds = projectionIds(row.selectedResponseIds);
    const conflictingResponseIds = projectionIds(row.conflictingResponseIds), applicableMatrices = parseMatrices(row.applicableMatrices);
    if (!response || itemIds.length !== response.itemIds.length || itemIds.some(id => !response.itemIds.includes(id)) ||
        selectedResponseIds.some(id => !responses.get(id)?.selected) || conflictingResponseIds.some(id => !responses.get(id)?.selected) ||
        !applicableMatrices.every(forRound)) throw Error("invalid_opinions_projection");
    if (row.canReviewBasis !== undefined && typeof row.canReviewBasis !== "boolean") throw Error("invalid_opinions_projection");
    return { responseId: response.id, itemIds, selectedResponseIds, conflictingResponseIds, applicableMatrices,
      ...(row.canReviewBasis !== undefined ? { canReviewBasis: row.canReviewBasis } : {}),
      staleReasons: projectionReasons(row.staleReasons) };
  });
  const pendingReplyReviews = array(value.pendingReplyReviews ?? []).map((raw): OpinionPendingReplyReviewDto => {
    const row = record(raw), [matrix] = parseMatrices([row.matrix]);
    const responseIds = projectionIds(row.responseIds), itemIds = projectionIds(row.itemIds);
    const frozenResponses = parseResponses(row.frozenResponses, new Set(itemIds));
    const frozenAuthorAssociations = array(row.frozenAuthorAssociations).map(parseAuthorAssociation);
    if (!identity(row.reviewId) || !identity(row.candidateId) || !identity(row.draftId) || !int(row.draftVersion) ||
        row.roundId !== round.roundId || !matrix || !forRound(matrix) || typeof row.canContinue !== "boolean" ||
        typeof row.matchesCurrentDraft !== "boolean" || row.matchesCurrentDraft !== (row.draftId === value.draftId) ||
        !responseIds.length || !itemIds.length || frozenResponses.length !== responseIds.length ||
        frozenResponses.some(response => !response.selected || !responseIds.includes(response.id)) ||
        itemIds.some(id => !frozenResponses.some(reply => reply.itemIds.includes(id)))) throw Error("invalid_opinions_projection");
    return { reviewId: row.reviewId, candidateId: row.candidateId, draftId: row.draftId, draftVersion: row.draftVersion,
      roundId: row.roundId, responseIds, itemIds, matrix, frozenResponses, frozenAuthorAssociations,
      matchesCurrentDraft: row.matchesCurrentDraft, canContinue: row.canContinue, conflictReasons: projectionReasons(row.conflictReasons) };
  });
  const pendingReplyReviewConflicts = array(value.pendingReplyReviewConflicts ?? []).map(raw => {
    const row = record(raw), itemIds = projectionIds(row.itemIds);
    if (!identity(row.reviewId) || !itemIds.length || !identity(row.reason)) throw Error("invalid_opinions_projection");
    return { reviewId: row.reviewId, itemIds, reason: row.reason };
  });
  const reviewIds = [...pendingReplyReviews, ...pendingReplyReviewConflicts].map(row => row.reviewId);
  if (new Set(replySubmissions.map(row => row.responseId)).size !== replySubmissions.length ||
      new Set(reviewIds).size !== reviewIds.length) throw Error("invalid_opinions_projection");
  return { replySubmissions, pendingReplyReviews, pendingReplyReviewConflicts };
}
export function decodeOpinionWorkspace(input: unknown): OpinionWorkspaceDto {
  decodeLocalJson(input, 0, DOCX_COMMENT_TEXT_LIMIT);
  const value = record(input);
  if (!identity(value.candidateId) || !identity(value.roundCandidateId) || !(value.draftId === null || identity(value.draftId)) || !(value.previewHash === null || digest(value.previewHash))) throw Error("invalid_opinions_projection");
  const pendingRevisionLinks = parsePendingRevisionLinks(value.pendingRevisionLinks ?? []), round = parseRound(value.round);
  const authorBasisStatuses = array(value.authorBasisStatuses ?? [], 10000).map((raw) => {
    const status = parseAuthorStatus(raw);
    if (!round.authorAssociations?.some((entry) => entry.id === status.associationId)) throw Error("invalid_opinions_projection");
    return status;
  });
  const claimStatuses = array(value.claimStatuses ?? [], 10000).map((raw) => {
    const status = record(raw);
    if (!identity(status.responseId) || !identity(status.bindingId) || !oneOf(status.status, AUTHOR_BASIS_STATES) ||
      !Array.isArray(status.reasons) || status.reasons.some((reason) => !text(reason, 2048)) ||
      !round.responses.some((response) => response.id === status.responseId && response.claimBindings.some((binding) => binding.id === status.bindingId))) throw Error("invalid_opinions_projection");
    return status as unknown as OpinionAuthorClaimStatusDto;
  });
  const replySuggestions = Object.fromEntries(Object.entries(record(value.replySuggestions ?? {})).map(([responseId, raw]) => {
    const candidate = record(raw);
    if (!round.responses.some(response => response.id === responseId) || !identity(candidate.runId) || !identity(candidate.candidateId))
      throw Error("invalid_opinions_projection");
    const suggestions = array(candidate.suggestions, 128).map(input => {
      const suggestion = record(input);
      if (!identity(suggestion.associationId) || !int(suggestion.start) || !int(suggestion.end) || !text(suggestion.text, 4096) ||
        suggestion.end <= suggestion.start || suggestion.end - suggestion.start !== suggestion.text.length) throw Error("invalid_opinions_projection");
      return { associationId: suggestion.associationId, start: suggestion.start, end: suggestion.end, text: suggestion.text };
    });
    return [responseId, { runId: candidate.runId, candidateId: candidate.candidateId, suggestions }] as const;
  }));
  return {
    ...parseReplyReviews(value, round),
    candidateId: value.candidateId,
    roundCandidateId: value.roundCandidateId,
    round,
    draftId: value.draftId,
    previewHash: value.previewHash ?? null,
    invalidations: parseInvalidations(value.invalidations),
    availableMatrices: parseMatrices(value.availableMatrices),
    availableAdoptions: parseAdoptions(value.availableAdoptions ?? []),
    availableReproductions: parseReproductionRefs(value.availableReproductions ?? []),
    reproductionStatuses: parseReproductionStatuses(value.reproductionStatuses ?? [], round),
    authorBasisStatuses,
    claimStatuses,
    replySuggestions,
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
  decodeLocalJson(input, 0, DOCX_COMMENT_TEXT_LIMIT);
  const value = record(input), diff = record(value.diff);
  if (!identity(value.candidateId) || !identity(value.roundCandidateId) || !identity(value.draftId) || !digest(value.previewHash) || !text(value.matrixMarkdown) || !text(value.repliesMarkdown) || !text(diff.before) || !text(diff.after)) throw Error("invalid_opinions_projection");
  const round = parseRound(value.round);
  return { ...value, round, invalidations: parseInvalidations(value.invalidations), availableMatrices: parseMatrices(value.availableMatrices), availableAdoptions: parseAdoptions(value.availableAdoptions ?? []), availableReproductions: parseReproductionRefs(value.availableReproductions ?? []), reproductionStatuses: parseReproductionStatuses(value.reproductionStatuses ?? [], round), pendingRevisionLinks: parsePendingRevisionLinks(value.pendingRevisionLinks ?? []) } as unknown as OpinionPreviewDto;
}
export function decodeOpinionRevisionPreview(input: unknown): OpinionRevisionPreviewDto {
  decodeLocalJson(input, 0, STRUCTURED_CONFLICT_TEXT_LIMIT);
  const value = record(input);
  const editRows = array(value.edits, 1000);
  if (!identity(value.candidateId) || !(value.draftId === null || identity(value.draftId)) || !(value.previewHash === null || digest(value.previewHash)) || !text(value.before, STRUCTURED_CONFLICT_TEXT_LIMIT) || !text(value.after, STRUCTURED_CONFLICT_TEXT_LIMIT) || typeof value.conflict !== "boolean" || !identity(value.artifactId) || !identity(value.revisionId) || !identity(value.currentRevisionId) || !int(value.selectedCount)) throw Error("invalid_opinion_revision_projection");
  for (const raw of editRows) {
    const edit = record(raw);
    if (!identity(edit.id) || !Array.isArray(edit.itemIds) || !edit.itemIds.length || edit.itemIds.some((id) => !identity(id)) || typeof edit.selected !== "boolean" || !text(edit.replacement, 16384) || !text(edit.original, 16384) || !int(edit.start) || !int(edit.end) || edit.end < edit.start || !text(edit.reason, 16384)) throw Error("invalid_opinion_revision_projection");
    if (edit.structured !== undefined) parseStructuredTarget(edit.structured);
  }
  let structuredPreview: OpinionRevisionPreviewDto["structuredPreview"];
  if (value.structuredPreview !== undefined) {
    const structured = record(value.structuredPreview);
    if (!identity(structured.manuscriptId) || !identity(structured.baseDraftId) || !identity(structured.currentDraftId) || !identity(structured.baseReceiptId) || !identity(structured.currentReceiptId) || !Array.isArray(structured.conflicts)) throw Error("invalid_opinion_revision_projection");
    const document = decodeManuscriptDocument(structured.document);
    const conflicts = array(structured.conflicts, 1000).map((raw) => {
      const conflict = record(raw);
      if (!identity(conflict.editId) || !editRows.some((edit) => record(edit).id === conflict.editId) || !text(conflict.base, STRUCTURED_CONFLICT_TEXT_LIMIT) || !text(conflict.current, STRUCTURED_CONFLICT_TEXT_LIMIT) || !text(conflict.proposed, STRUCTURED_CONFLICT_TEXT_LIMIT) || !oneOf(conflict.status, ["unchanged", "converged", "conflict", "ambiguous"] as const)) throw Error("invalid_opinion_revision_projection");
      for (const key of ["sectionId", "blockId"]) if (conflict[key] !== undefined && !identity(conflict[key])) throw Error("invalid_opinion_revision_projection");
      if (conflict.field !== undefined && !oneOf(conflict.field, ["text", "figureCaption", "figureAuthorExplanation", "tableCell"] as const)) throw Error("invalid_opinion_revision_projection");
      if (conflict.cell !== undefined) { const cell = record(conflict.cell); if (!int(cell.row) || !int(cell.column) || conflict.field !== "tableCell") throw Error("invalid_opinion_revision_projection"); }
      for (const key of ["baseBlockDigest", "currentBlockDigest"]) if (conflict[key] !== undefined && !digest(conflict[key])) throw Error("invalid_opinion_revision_projection");
      return conflict as unknown as NonNullable<OpinionRevisionPreviewDto["structuredPreview"]>["conflicts"][number];
    });
    if (document.manuscriptId !== structured.manuscriptId || document.draftId !== structured.currentDraftId || new Set(conflicts.map((conflict) => conflict.editId)).size !== conflicts.length) throw Error("invalid_opinion_revision_projection");
    structuredPreview = { manuscriptId: structured.manuscriptId, baseDraftId: structured.baseDraftId, currentDraftId: structured.currentDraftId, baseReceiptId: structured.baseReceiptId, currentReceiptId: structured.currentReceiptId, document, conflicts };
  }
  let manuscriptDraft: OpinionRevisionPreviewDto["manuscriptDraft"];
  if (value.manuscriptDraft !== undefined) {
    const draft = record(value.manuscriptDraft);
    if (!identity(draft.manuscriptId) || !identity(draft.draftId) || !digest(draft.previewHash)) throw Error("invalid_opinion_revision_projection");
    if (structuredPreview?.manuscriptId !== draft.manuscriptId) throw Error("invalid_opinion_revision_projection");
    manuscriptDraft = { manuscriptId: draft.manuscriptId, draftId: draft.draftId, previewHash: draft.previewHash };
  }
  return { ...value, ...(structuredPreview ? { structuredPreview } : {}), ...(manuscriptDraft ? { manuscriptDraft } : {}) } as unknown as OpinionRevisionPreviewDto;
}
