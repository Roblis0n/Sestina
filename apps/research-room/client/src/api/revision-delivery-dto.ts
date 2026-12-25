import { decodeLocalJson, type LocalJson } from "./kernel-dto.js";
import { decodeOpinionAnalysisUnitsFact, decodeOpinionMappingObservationFact, decodeOpinionOverallStatisticsFact, decodeOpinionStatementReviewFact, decodeOpinionSupplementaryGroupFact } from "./opinions-dto.js";
import type { OpinionAuthorBasisStateDto, OpinionAuthorFactDto, OpinionClaimBindingDto } from "./opinions-dto.js";
import type { ManuscriptBibliographyBindingDto, ManuscriptBibliographyProjectionDto } from "./manuscript-bibliography-dto.js";
import { decodeAnalysisTableJoinAuthorDecision, decodeAnalysisTableJoinComparisonBasis, type AnalysisTableJoinComparisonSideDto, type AnalysisTableJoinObservationGroupDto } from "./analysis-table-join-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";
import { decodeAuthorStatement, type ManuscriptAuthorStatementDto } from "./manuscript-dto.js";
import { correctionSource, type CorrectionRefs } from "./observation-correction-dto.js";

export interface DeliveryVersionDto { artifactId: string; revisionId: string; receiptId: string }
export interface DeliveryMatrixDto extends DeliveryVersionDto { roundCandidateId: string; draftCandidateId: string; roundId: string; itemIds: string[]; active: boolean; invalidationReasons: string[] }
export interface RevisionOverallObservationSelectionDto { responseId: string; bindingId: string }
interface OverallObservationClaimDto extends RevisionOverallObservationSelectionDto { text: string }
interface UnitsObservationClaimDto extends OverallObservationClaimDto {
  groupKind: "overall" | "missing" | "group";
  subjectMean: number | null; recordMean: number | null; referenceVersion?: number; group: string | null;
}
export interface DeliveryReplyDto extends Omit<DeliveryMatrixDto, "invalidationReasons"> {
  matrix: DeliveryVersionDto; contentDigest: string; overallObservationClaims: OverallObservationClaimDto[];
  unitsObservationClaims?: UnitsObservationClaimDto[];
}
export interface RevisionDeliveryChoicesDto { replies: DeliveryReplyDto[]; matrices: DeliveryMatrixDto[] }
export interface RevisionGroupObservationSelectionDto { itemId: string; responseId: string; resultRef: ResultsSourceRefDto; newSourceRef: ResultsSourceRefDto; group: AnalysisTableJoinObservationGroupDto }
export interface RevisionFigureObservationSelectionDto { blockId: string; group: AnalysisTableJoinObservationGroupDto }
export interface RevisionDeliveryEntryPointDto {
  manuscriptId: string; draftId?: string; itemId?: string; replyRevisionId?: string; deliveryDraftId?: string; historyId?: string;
  focus?: "opinions" | "compose" | "history" | "collation"; workspaceReturnKey?: string; collationCandidateId?: string;
}
export interface RevisionDeliveryNavigationDto {
  groupObservations?: RevisionGroupObservationSelectionDto;
  roundCandidateId: string; itemId: string; replyRevisionId?: string; view: "item" | "reply" | "basis" | "follow_up"; historyId?: string;
}
export interface RevisionDeliveryEntryDto {
  replies: DeliveryVersionDto; matrix: DeliveryVersionDto; reportIds: string[];
  groupObservations?: RevisionGroupObservationSelectionDto;
  overallObservations?: RevisionOverallObservationSelectionDto;
  unitsObservations?: RevisionOverallObservationSelectionDto;
}
export interface LegacyRevisionDeliverySelectionDto extends RevisionDeliveryEntryDto {
  wordReplies?: { author: string } | { mode: "selected_manuscript"; sourceCandidateId: string; deliveryIndex: Record<string, LocalJson>; relocations?: WordThreadRelocationDto[] };
  figureGroupObservations?: RevisionFigureObservationSelectionDto;
}
export interface RevisionDeliveryDocumentDto {
  name: string; description: string; title: string; preface: string; groupBy: "none" | "round" | "source";
  includeLocation: boolean; includeEvidence: boolean; includeAttachments: boolean; docx: boolean; pdf: boolean;
  includeHistory?: boolean;
}
export interface RevisionWordSourceDto { sourceCandidateId: string; indexCandidateId: string; indexDigest: string; historyId?: string }
export type RevisionWordThreadSelectionDto = {
  replyRevisionId: string; itemId: string; relocations?: WordThreadRelocationDto[];
} & (RevisionWordSourceDto | { sourceCandidateId?: never; indexCandidateId?: never; indexDigest?: never; historyId?: never });
export interface TrackedManuscriptSelectionDto { baseRevisionId: string; author: string; includeChanges: boolean; includeEvidence: boolean }
export interface WordThreadRelocationDto {
  itemId: string; sourceRevisionId: string; targetRevisionId: string; blockId: string; start: number; end: number; quote: string; confirmed: true; sourceDigest?: string;
}
export type MultiRevisionWordSelectionDto = { author: string; replyRevisionId: string }
  | ({ mode: "append"; author: string; replyRevisionId: string } & RevisionWordSourceDto)
  | ({ mode: "selected_manuscript"; replyRevisionId: string; relocations?: WordThreadRelocationDto[] } & RevisionWordSourceDto)
  | { mode: "selected_manuscript"; author: string; threads: RevisionWordThreadSelectionDto[] };
export interface RevisionDeliveryObservationCorrectionDto { historyId: string; includeRecords: boolean; numberedReferences?: boolean; beforeRefs: CorrectionRefs; afterRefs: CorrectionRefs }
export interface MultiRevisionDeliverySelectionDto {
  entries: RevisionDeliveryEntryDto[];
  figureGroupObservations?: RevisionFigureObservationSelectionDto;
  wordReplies?: MultiRevisionWordSelectionDto;
  document: RevisionDeliveryDocumentDto;
  baseHistoryId?: string;
  tracked?: TrackedManuscriptSelectionDto;
  correction?: RevisionDeliveryObservationCorrectionDto;
}
export type RevisionDeliverySelectionDto = LegacyRevisionDeliverySelectionDto | MultiRevisionDeliverySelectionDto;
export interface DeliveryGroupObservationSideDto {
  group: string | null; value: number | null; status: "included" | "missing_value" | "duplicate";
  referenceRecord: number | null; duplicateOf: number | null; counted: boolean;
  reason: "included" | "other_group" | "unmatched_reference" | "missing_value" | "duplicate";
}
interface ObservationDetailsDto {
  old: AnalysisTableJoinComparisonSideDto; next: AnalysisTableJoinComparisonSideDto;
  beforeEffectiveRows: number; afterEffectiveRows: number;
  rows: { observationRecord: number; key: string; before: DeliveryGroupObservationSideDto; after: DeliveryGroupObservationSideDto }[];
}
export interface GroupObservationDetailsDto extends ObservationDetailsDto { group: AnalysisTableJoinObservationGroupDto }
interface GroupObservationAttachmentDto { path: string; digest: string }
export interface DeliveryGroupObservationPreviewDto extends GroupObservationDetailsDto, GroupObservationAttachmentDto {
  itemId: string; responseId: string;
}
export interface DeliveryUnitsObservationPreviewDto extends RevisionOverallObservationSelectionDto, GroupObservationAttachmentDto {
  itemId: string; associationId: string;
}
interface OverallObservationStatisticsDto extends GroupObservationAttachmentDto { bytes: number }
interface OverallObservationSummaryDto { effectiveRows: number; sum: number; mean: number | null }
export interface DeliveryOverallObservationPreviewDto extends ObservationDetailsDto, GroupObservationAttachmentDto, RevisionOverallObservationSelectionDto {
  group: { kind: "overall"; group: null };
  itemId: string; associationId: string; binding: OpinionClaimBindingDto;
  statistics: { old: OverallObservationStatisticsDto; next: OverallObservationStatisticsDto };
  beforeSummary: OverallObservationSummaryDto; afterSummary: OverallObservationSummaryDto;
}
interface FigureObservationBlockDto { blockId: string; sectionId: string; figureNumber: number }
export type FigureObservationChoiceDto = FigureObservationBlockDto & { caption: string } & (
  | { status: "ready"; groups: { label: string; group: AnalysisTableJoinObservationGroupDto }[] }
  | { status: "unavailable"; reason: string }
);
export interface FigureObservationSourceDto extends FigureObservationBlockDto {
  manuscript: { revisionId: string };
  figureRef: { artifactId: string; revisionId: string };
  plotDataDigest: string;
  oldPlot: FigureObservationPlotSideDto;
  newPlot: FigureObservationPlotSideDto;
}
interface FigureObservationPlotSideDto { rawValue: number | null; effectiveN: number; reason: "group_absent" | "no_valid_values" | null }
export interface DeliveryFigureObservationPreviewDto extends GroupObservationDetailsDto, GroupObservationAttachmentDto {
  source: FigureObservationSourceDto;
}
type WordReplyCalibration = "draft" | "needs_calibration" | "verified" | "unavailable";
interface WordReplyItemBase {
  itemId: string;
  summary: string;
  replyRevisionId: string;
  calibrationStatus: WordReplyCalibration;
  opinionStatus: "unchanged" | "needs_review";
}
interface WordReplyMessageDto { text: string; author: string; paragraphId: string; durableId: string; replyRevisionId?: string; responseId?: string }
export type WordReplyDeliveryItemDto = WordReplyItemBase & (
  | { status: "ready"; parentCommentId: string; quote: string; commentText: string; replyText: string; responseId: string;
      messages?: WordReplyMessageDto[];
      followUp?: { firstReply: { text: string; author: string };
        priorRound?: { followUp: { text: string; author: string }; secondReply: { text: string; revisionId: string; responseId: string } };
        followUp: { commentId: string; text: string; author: string } } }
  | { status: "skipped"; reason: string; detailReasons?: string[]; parentCommentId?: string; quote?: string; commentText?: string; replyText?: string; responseId?: string }
);
export interface WordReplyDeliveryPreviewDto {
  author: string;
  source?: { snapshotCandidateId: string; name: string; digest: string };
  items: WordReplyDeliveryItemDto[];
}
export interface WordThreadRelocationPreviewDto {
  sourceRevisionId: string; targetRevisionId: string; blockId: string; sectionId: string; priorText: string; targetText: string;
  start: number; end: number; quote: string; sourceDigest?: string;
}
interface WordThreadSourceDto { snapshotCandidateId: string; name: string; digest: string; revisionId: string; indexProjectionDigest?: string }
export type WordThreadTransferItemDto = (
  | { itemId: string; status: "ready"; sectionId: string; blockId: string; bookmark: string; start: number; end: number; quote: string;
      messages: { paragraphId: string; durableId: string; author: string; text: string }[] }
  | { itemId: string; status: "skipped"; reason: string; quote?: string }) & {
    relocationPreview?: WordThreadRelocationPreviewDto; replyRevisionId?: string; appendReply?: boolean; source?: WordThreadSourceDto; replyText?: string;
  };
export interface WordThreadTransferPreviewDto {
  targetRevisionId: string;
  source?: WordThreadSourceDto;
  items: WordThreadTransferItemDto[];
}
interface DeliveryAuthorReference { id: string; bibliographyBinding: ManuscriptBibliographyBindingDto; bibliography: Pick<ManuscriptBibliographyProjectionDto, "title" | "authors" | "year" | "date" | "doi" | "citekey" | "containerTitle"> | null }
type WithDeliveryReference<T> = T extends { reference: unknown } ? Omit<T, "reference"> & { reference: DeliveryAuthorReference } : T;
export type DeliveryAuthorFactDto = WithDeliveryReference<OpinionAuthorFactDto>;
export interface DeliveryAuthorAssociationDto { id: string; itemId: string; reason: string; fact: DeliveryAuthorFactDto }
export interface DeliveryAuthorAssociationStatusDto { associationId: string; itemId: string; status: OpinionAuthorBasisStateDto; reasons: string[]; sourceNewer: boolean; inSelectedManuscript: boolean; selectedRevisionId: string }
export interface DeliveryAuthorClaimDto { responseId: string; itemIds: string[]; binding: OpinionClaimBindingDto; status: OpinionAuthorBasisStateDto; reasons: string[]; sourceLocationVerified: boolean; changeFactVerified: boolean; authorRelationshipConfirmed: true; scientificValidity: "not_established" }
interface RevisionDeliverySinglePreviewDto {
  replies: DeliveryVersionDto; matrix: DeliveryVersionDto; manuscriptActive: boolean; replyActive: boolean; matrixActive: boolean;
  itemIds: string[]; selectedItems: { itemId: string; summary: string; disposition: { kind: string; reason: string }; workStatus: string; matrixWorkStatus: string }[];
  currentOpinionStatuses: { itemId: string; status: "unchanged" | "needs_review" }[];
  comparisonReviews: { responseId: string; itemIds: string[]; reviewId: string; reason: string; basisDigest: string }[];
  changeStatuses: { itemId: string; changeId: string; revisionId: string; status: "applicable" | "author_judgment_required" }[];
  roundCandidateId: string; replyDraftCandidateId: string; matrixDraftCandidateId: string; replyDigest: string; matrixDigest: string;
  reports: { reportId: string; contractId: string; artifactId: string; revisionId: string; receiptId: string; targetIds: string[]; included: boolean;
    purposes: ("manuscript" | "opinion_comparison")[];
    items: { itemId: string; targetId: string; judgment: string; executionStatus: string; rule: Record<string, unknown>; reportedText: string;
      actual: number | null; unit: string | null; runId: string | null; timing: string }[];
    statuses: { itemId: string; reportId: string; targetId: string; status: "current" | "historical" | "needs_review" | "unverifiable"; reasons: string[] }[] }[];
  issues: string[];
  authorAssociations?: DeliveryAuthorAssociationDto[];
  authorAssociationStatuses?: DeliveryAuthorAssociationStatusDto[];
  authorClaimBindings?: DeliveryAuthorClaimDto[];
  authorAssociationHistory?: DeliveryAuthorAssociationDto[];
  responseBindingHistory?: { responseId: string; binding: OpinionClaimBindingDto }[];
  authorStatements?: ManuscriptAuthorStatementDto[];
  wordReplies?: WordReplyDeliveryPreviewDto;
  wordThreadTransfer?: WordThreadTransferPreviewDto;
  unitsObservations?: DeliveryUnitsObservationPreviewDto;
  groupObservations?: DeliveryGroupObservationPreviewDto;
  overallObservations?: DeliveryOverallObservationPreviewDto;
  figureGroupObservations?: DeliveryFigureObservationPreviewDto;
}
export interface RevisionDeliveryEntryPreviewDto extends RevisionDeliverySinglePreviewDto {
  replyText: string; roundId: string; files: { path: string; digest: string; bytes: number; mimeType?: string }[];
}
export interface RevisionDeliveryPreviewDto extends RevisionDeliverySinglePreviewDto {
  entries?: RevisionDeliveryEntryPreviewDto[];
  document?: RevisionDeliveryDocumentDto;
  responseDocument?: { paragraphs: { role: "title" | "group" | "item" | "label" | "body" | "quote"; text: string }[] };
  wordReplyRevisionId?: string;
}
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid_revision_delivery");
  return value as Record<string, unknown>;
}
function identity(value: unknown): value is string { return typeof value === "string" && /^[A-Za-z0-9_.:-]{1,256}$/u.test(value); }
function content(value: unknown): value is string { return typeof value === "string" && Boolean(value.trim()); }
function digest(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value); }
function nullableNumber(value: unknown): value is number | null { return value === null || typeof value === "number" && Number.isFinite(value); }
function decodeDeliveryCorrection(value: unknown): RevisionDeliveryObservationCorrectionDto {
  const correction = row(value);
  if (correction.numberedReferences !== undefined && typeof correction.numberedReferences !== "boolean") throw Error("invalid_revision_delivery");
  if (!identity(correction.historyId) || typeof correction.includeRecords !== "boolean" ||
      !Array.isArray(correction.beforeRefs) || correction.beforeRefs.length !== 2 || !Array.isArray(correction.afterRefs) || correction.afterRefs.length !== 2)
    throw Error("invalid_revision_delivery");
  const beforeRefs: CorrectionRefs = [correctionSource(correction.beforeRefs[0]), correctionSource(correction.beforeRefs[1])];
  const afterRefs: CorrectionRefs = [correctionSource(correction.afterRefs[0]), correctionSource(correction.afterRefs[1])];
  if (new Set([...beforeRefs, ...afterRefs].map(ref => ref.runId)).size !== 4) throw Error("invalid_revision_delivery");
  return { historyId: correction.historyId, includeRecords: correction.includeRecords, beforeRefs, afterRefs,
    ...(correction.numberedReferences === undefined ? {} : { numberedReferences: correction.numberedReferences }) };
}
export function decodeTrackedManuscriptSelection(value: unknown): TrackedManuscriptSelectionDto {
  const v = row(value);
  if (!identity(v.baseRevisionId) || !content(v.author) || v.author.length > 128 || typeof v.includeChanges !== "boolean" || typeof v.includeEvidence !== "boolean")
    throw Error("invalid_revision_delivery");
  return { baseRevisionId: v.baseRevisionId, author: v.author, includeChanges: v.includeChanges, includeEvidence: v.includeEvidence };
}
function decodeRelocations(value: unknown): WordThreadRelocationDto[] {
  if (!Array.isArray(value)) throw Error("invalid_revision_delivery");
  const all = value.map(raw => {
    const v = row(raw);
    if (!identity(v.itemId) || !identity(v.sourceRevisionId) || !identity(v.targetRevisionId) || !identity(v.blockId) || !content(v.quote) ||
      v.confirmed !== true || !Number.isSafeInteger(v.start) || !Number.isSafeInteger(v.end) || Number(v.start) < 0 || Number(v.end) - Number(v.start) !== v.quote.length ||
      v.sourceDigest !== undefined && !digest(v.sourceDigest))
      throw Error("invalid_revision_delivery");
    return { itemId: v.itemId, sourceRevisionId: v.sourceRevisionId, targetRevisionId: v.targetRevisionId, blockId: v.blockId,
      start: Number(v.start), end: Number(v.end), quote: v.quote, confirmed: true as const, ...(v.sourceDigest ? { sourceDigest: v.sourceDigest } : {}) };
  });
  if (new Set(all.map(value => value.itemId)).size !== all.length) throw Error("invalid_revision_delivery");
  return all;
}
function decodeRelocationPreview(value: unknown, source: WordThreadSourceDto, targetRevisionId: string, combined: boolean): WordThreadRelocationPreviewDto {
  const p = row(value);
  if (p.sourceRevisionId !== source.revisionId || p.targetRevisionId !== targetRevisionId || !identity(p.blockId) || !identity(p.sectionId) ||
    typeof p.priorText !== "string" || typeof p.targetText !== "string" || !content(p.quote) || !Number.isSafeInteger(p.start) ||
    !Number.isSafeInteger(p.end) || Number(p.start) < 0 || p.priorText.slice(Number(p.start), Number(p.end)) !== p.quote ||
    (combined || p.sourceDigest !== undefined) && p.sourceDigest !== source.digest) throw Error("invalid_revision_delivery");
  return { sourceRevisionId: source.revisionId, targetRevisionId, blockId: p.blockId, sectionId: p.sectionId, priorText: p.priorText,
    targetText: p.targetText, start: Number(p.start), end: Number(p.end), quote: p.quote,
    ...(p.sourceDigest === source.digest ? { sourceDigest: source.digest } : {}) };
}
function decodeWordThreadSource(value: unknown): WordThreadSourceDto {
  const source = row(value);
  if (!identity(source.snapshotCandidateId) || !content(source.name) || source.name.length > 512 || !digest(source.digest) ||
    !identity(source.revisionId) || source.indexProjectionDigest !== undefined && !digest(source.indexProjectionDigest)) throw Error("invalid_revision_delivery");
  return { snapshotCandidateId: source.snapshotCandidateId, name: source.name, digest: source.digest, revisionId: source.revisionId,
    ...(source.indexProjectionDigest ? { indexProjectionDigest: source.indexProjectionDigest } : {}) };
}
function decodeWordThreadTransfer(value: unknown, itemIds: string[], combinedEntries?: RevisionDeliveryEntryPreviewDto[]): WordThreadTransferPreviewDto {
  const transfer = row(value), source = transfer.source === undefined ? undefined : decodeWordThreadSource(transfer.source);
  const combined = !source && combinedEntries !== undefined;
  if (!identity(transfer.targetRevisionId) || !source && !combined ||
      !Array.isArray(transfer.items) || transfer.items.length > itemIds.length) throw Error("invalid_revision_delivery");
  const items: WordThreadTransferItemDto[] = transfer.items.map(raw => {
    const item = row(raw);
    if (!identity(item.itemId) || !itemIds.includes(item.itemId)) throw Error("invalid_revision_delivery");
    const threadSource = item.source === undefined ? undefined : decodeWordThreadSource(item.source);
    const effectiveSource = threadSource ?? source;
    if (combined && (!identity(item.replyRevisionId) || !combinedEntries.some(entry => entry.replies.revisionId === item.replyRevisionId &&
        entry.itemIds.includes(String(item.itemId))) || typeof item.appendReply !== "boolean" || item.status === "ready" && !threadSource ||
        item.replyText !== undefined && typeof item.replyText !== "string")) throw Error("invalid_revision_delivery");
    if (item.relocationPreview !== undefined && !effectiveSource) throw Error("invalid_revision_delivery");
    const relocationPreview = item.relocationPreview === undefined || !effectiveSource ? {} :
      { relocationPreview: decodeRelocationPreview(item.relocationPreview, effectiveSource, String(transfer.targetRevisionId), combined) };
    const thread = combined ? { replyRevisionId: String(item.replyRevisionId), appendReply: Boolean(item.appendReply),
      ...(threadSource ? { source: threadSource } : {}), ...(typeof item.replyText === "string" ? { replyText: item.replyText } : {}) } : {};
    if (item.status === "skipped") {
      if (!content(item.reason) || item.quote !== undefined && typeof item.quote !== "string") throw Error("invalid_revision_delivery");
      return { itemId: item.itemId, status: "skipped", reason: item.reason, ...(typeof item.quote === "string" ? { quote: item.quote } : {}), ...relocationPreview, ...thread };
    }
    if (item.status !== "ready" || !identity(item.sectionId) || !identity(item.blockId) || !identity(item.bookmark) ||
        !Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.end) || Number(item.start) < 0 || Number(item.end) <= Number(item.start) ||
        !content(item.quote) || Number(item.end) - Number(item.start) !== item.quote.length || !Array.isArray(item.messages) ||
        !item.messages.length || item.messages.length > 10000) throw Error("invalid_revision_delivery");
    const messages = item.messages.map(rawMessage => {
      const message = row(rawMessage);
      if (!identity(message.paragraphId) || !identity(message.durableId) || typeof message.author !== "string" || typeof message.text !== "string")
        throw Error("invalid_revision_delivery");
      return { paragraphId: message.paragraphId, durableId: message.durableId, author: message.author, text: message.text };
    });
    if (new Set(messages.map(message => message.paragraphId)).size !== messages.length ||
        new Set(messages.map(message => message.durableId)).size !== messages.length) throw Error("invalid_revision_delivery");
    return { itemId: item.itemId, status: "ready", sectionId: item.sectionId, blockId: item.blockId, bookmark: item.bookmark,
      start: Number(item.start), end: Number(item.end), quote: item.quote, messages, ...relocationPreview, ...thread };
  });
  if (new Set(items.map(item => item.itemId)).size !== items.length) throw Error("invalid_revision_delivery");
  return { targetRevisionId: transfer.targetRevisionId, ...(source ? { source } : {}), items };
}
function decodeObservationGroup(value: unknown): AnalysisTableJoinObservationGroupDto {
  const decision = decodeAnalysisTableJoinAuthorDecision({ kind: "comparison", group: value });
  if (decision.kind !== "comparison") throw Error("invalid_revision_delivery");
  return decision.group;
}
function decodeObservationDetails(v: Record<string, unknown>, group: AnalysisTableJoinObservationGroupDto | null): ObservationDetailsDto {
  if (!Array.isArray(v.rows) || v.rows.length > 10000 ||
    !Number.isSafeInteger(v.beforeEffectiveRows) || !Number.isSafeInteger(v.afterEffectiveRows) || Number(v.beforeEffectiveRows) < 0 || Number(v.afterEffectiveRows) < 0)
    throw Error("invalid_revision_delivery");
  const basis = decodeAnalysisTableJoinComparisonBasis({ old: v.old, next: v.next, differences: [] });
  const side = (raw: unknown): DeliveryGroupObservationSideDto => {
    const value = row(raw);
    const record = (item: unknown) => item === null || Number.isSafeInteger(item) && Number(item) > 0;
    if (!(value.group === null || typeof value.group === "string") || !(value.value === null || typeof value.value === "number" && Number.isFinite(value.value)) ||
      !["included", "missing_value", "duplicate"].includes(String(value.status)) || !record(value.referenceRecord) || !record(value.duplicateOf) || typeof value.counted !== "boolean") throw Error("invalid_revision_delivery");
    const inGroup = group === null || value.group === group.group;
    const counted = inGroup && value.status === "included";
    const reason = inGroup ? value.status : value.referenceRecord === null ? "unmatched_reference" : "other_group";
    if (value.counted !== counted || value.reason !== reason || (value.status === "missing_value") !== (value.value === null && value.status !== "duplicate"))
      throw Error("invalid_revision_delivery");
    return value as unknown as DeliveryGroupObservationSideDto;
  };
  let previous = 0;
  const rows = v.rows.map(raw => {
    const entry = row(raw);
    if (!Number.isSafeInteger(entry.observationRecord) || Number(entry.observationRecord) <= previous || typeof entry.key !== "string") throw Error("invalid_revision_delivery");
    previous = Number(entry.observationRecord);
    return { observationRecord: previous, key: entry.key, before: side(entry.before), after: side(entry.after) };
  });
  if (rows.filter(entry => entry.before.counted).length !== v.beforeEffectiveRows || rows.filter(entry => entry.after.counted).length !== v.afterEffectiveRows)
    throw Error("invalid_revision_delivery");
  return { old: basis.old, next: basis.next, beforeEffectiveRows: v.beforeEffectiveRows, afterEffectiveRows: v.afterEffectiveRows, rows };
}
function decodeGroupObservationDetails(value: unknown): GroupObservationDetailsDto {
  const v = row(value), group = decodeObservationGroup(v.group);
  return { group, ...decodeObservationDetails(v, group) };
}
function safeFilePath(value: unknown): value is string {
  return typeof value === "string" && !value.includes("\\") && !value.includes(":") &&
    !Array.from(value).some(character => character.charCodeAt(0) < 32) && !value.split("/").some(part => !part || part === "." || part === "..");
}
function decodeObservationAttachment(v: Record<string, unknown>, nested: boolean): GroupObservationAttachmentDto {
  if (!safeFilePath(v.path) || !v.path.endsWith(".csv") || !nested && v.path.includes("/") ||
    typeof v.digest !== "string" || !/^[a-f0-9]{64}$/u.test(v.digest)) throw Error("invalid_revision_delivery");
  return { path: v.path, digest: v.digest };
}
function decodeGroupObservations(value: unknown, itemIds: string[], nested: boolean): DeliveryGroupObservationPreviewDto {
  const v = row(value);
  if (!identity(v.itemId) || !itemIds.includes(v.itemId) || !identity(v.responseId)) throw Error("invalid_revision_delivery");
  return { ...decodeGroupObservationDetails(v), ...decodeObservationAttachment(v, nested), itemId: v.itemId, responseId: v.responseId };
}
function decodeOverallObservations(value: unknown, claims: DeliveryAuthorClaimDto[], associations: DeliveryAuthorAssociationDto[], nested: boolean): DeliveryOverallObservationPreviewDto {
  const v = row(value), group = row(v.group);
  const claim = claims.find(entry => entry.responseId === v.responseId && entry.binding.id === v.bindingId);
  const association = associations.find(entry => entry.id === v.associationId);
  const binding = claimBinding(v.binding);
  if (!claim || association?.fact.kind !== "word_follow_up_overall_statistics" ||
    !identity(v.itemId) || v.itemId !== association.itemId || !claim.itemIds.includes(v.itemId) ||
    binding.id !== claim.binding.id || binding.referenceId !== association.id || binding.start !== claim.binding.start || binding.end !== claim.binding.end ||
    binding.text !== claim.binding.text || group.kind !== "overall" || group.group !== null) throw Error("invalid_revision_delivery");
  const details = decodeObservationDetails(v, null), statistics = row(v.statistics);
  if (details.old.runId !== association.fact.oldSourceRef.runId || details.next.runId !== association.fact.newSourceRef.runId)
    throw Error("invalid_revision_delivery");
  const output = (raw: unknown, ref: ResultsSourceRefDto): OverallObservationStatisticsDto => {
    const file = row(raw);
    if (!safeFilePath(file.path) || !file.path.endsWith("/statistics.json") ||
      file.digest !== ref.output.digest || file.bytes !== ref.output.bytes) throw Error("invalid_revision_delivery");
    return { path: file.path, digest: ref.output.digest, bytes: ref.output.bytes };
  };
  const summary = (raw: unknown, effectiveRows: number): OverallObservationSummaryDto => {
    const { sum, mean, effectiveRows: rows } = row(raw);
    if (rows !== effectiveRows || typeof sum !== "number" || !Number.isFinite(sum) ||
      (effectiveRows === 0 ? mean !== null : typeof mean !== "number" || !Number.isFinite(mean))) throw Error("invalid_revision_delivery");
    return { effectiveRows, sum, mean: typeof mean === "number" ? mean : null };
  };
  const old = output(statistics.old, association.fact.oldSourceRef), next = output(statistics.next, association.fact.newSourceRef);
  if (old.path === next.path) throw Error("invalid_revision_delivery");
  return { ...details, ...decodeObservationAttachment(v, nested), group: { kind: "overall", group: null }, itemId: v.itemId,
    responseId: claim.responseId, bindingId: binding.id, associationId: association.id, binding, statistics: { old, next },
    beforeSummary: summary(v.beforeSummary, details.beforeEffectiveRows), afterSummary: summary(v.afterSummary, details.afterEffectiveRows) };
}
function decodeFigureObservationBlock(v: Record<string, unknown>): FigureObservationBlockDto {
  if (!identity(v.blockId) || !identity(v.sectionId) || !Number.isSafeInteger(v.figureNumber) || Number(v.figureNumber) < 1)
    throw Error("invalid_revision_delivery");
  return { blockId: v.blockId, sectionId: v.sectionId, figureNumber: Number(v.figureNumber) };
}
function decodeFigureObservationSource(value: unknown): FigureObservationSourceDto {
  const v = row(value), manuscript = row(v.manuscript), figure = row(v.figureRef);
  if (!identity(manuscript.revisionId) || !identity(figure.artifactId) || !identity(figure.revisionId) ||
      typeof v.plotDataDigest !== "string" || !/^[a-f0-9]{64}$/u.test(v.plotDataDigest)) throw Error("invalid_revision_delivery");
  const plotSide = (input: unknown): FigureObservationPlotSideDto => {
    const { rawValue, effectiveN, reason } = row(input);
    if (typeof effectiveN !== "number" || !Number.isSafeInteger(effectiveN) || effectiveN < 0 ||
      (effectiveN === 0 ? rawValue !== null || (reason !== "group_absent" && reason !== "no_valid_values") :
        typeof rawValue !== "number" || !Number.isFinite(rawValue) || reason !== null)) throw Error("invalid_revision_delivery");
    return { rawValue, effectiveN, reason } as FigureObservationPlotSideDto;
  };
  return { ...decodeFigureObservationBlock(v), manuscript: { revisionId: manuscript.revisionId },
    figureRef: { artifactId: figure.artifactId, revisionId: figure.revisionId }, plotDataDigest: v.plotDataDigest,
    oldPlot: plotSide(v.oldPlot), newPlot: plotSide(v.newPlot) };
}
export function decodeFigureObservationChoices(value: unknown): { figures: FigureObservationChoiceDto[] } {
  const v = row(value);
  if (!Array.isArray(v.figures) || v.figures.length > 10000) throw Error("invalid_revision_delivery");
  const figures = v.figures.map((entry): FigureObservationChoiceDto => {
    const figure = row(entry), block = decodeFigureObservationBlock(figure);
    if (typeof figure.caption !== "string") throw Error("invalid_revision_delivery");
    const base = { ...block, caption: figure.caption };
    if (figure.status === "unavailable" && identity(figure.reason)) return { ...base, status: "unavailable", reason: figure.reason };
    if (figure.status !== "ready" || !Array.isArray(figure.groups) || !figure.groups.length || figure.groups.length > 10000)
      throw Error("invalid_revision_delivery");
    const groups = figure.groups.map(entry => {
      const option = row(entry);
      if (!content(option.label)) throw Error("invalid_revision_delivery");
      return { label: option.label, group: decodeObservationGroup(option.group) };
    });
    if (new Set(groups.map(option => JSON.stringify(option.group))).size !== groups.length) throw Error("invalid_revision_delivery");
    return { ...base, status: "ready", groups };
  });
  if (new Set(figures.map(figure => figure.blockId)).size !== figures.length) throw Error("invalid_revision_delivery");
  return { figures };
}
export function decodeFigureObservationPreview(value: unknown): { source: FigureObservationSourceDto; details: GroupObservationDetailsDto } {
  const v = row(value);
  const source = decodeFigureObservationSource(v.source), details = decodeGroupObservationDetails(v.details);
  if (source.oldPlot.effectiveN !== details.beforeEffectiveRows || source.newPlot.effectiveN !== details.afterEffectiveRows)
    throw Error("invalid_revision_delivery");
  return { source, details };
}
function decodeWordReplyDelivery(value: unknown, itemIds: string[], revisionId: string): WordReplyDeliveryPreviewDto {
  const v = row(value);
  if (!content(v.author) || v.author.length > 128 || !Array.isArray(v.items) || v.items.length !== itemIds.length) throw Error("invalid_revision_delivery");
  const source = v.source === undefined ? undefined : row(v.source);
  if (source && (!identity(source.snapshotCandidateId) || !content(source.name) || typeof source.digest !== "string" ||
    !/^[a-f0-9]{64}$/u.test(source.digest))) throw Error("invalid_revision_delivery");
  const items: WordReplyDeliveryItemDto[] = v.items.map(raw => {
    const item = row(raw), { calibrationStatus, opinionStatus } = item;
    if (!identity(item.itemId) || !itemIds.includes(item.itemId) || typeof item.summary !== "string" || item.replyRevisionId !== revisionId ||
      (calibrationStatus !== "draft" && calibrationStatus !== "needs_calibration" && calibrationStatus !== "verified" && calibrationStatus !== "unavailable") ||
      (opinionStatus !== "unchanged" && opinionStatus !== "needs_review")) throw Error("invalid_revision_delivery");
    const base: WordReplyItemBase = { itemId: item.itemId, summary: item.summary, replyRevisionId: revisionId, calibrationStatus, opinionStatus };
    const { parentCommentId, quote, commentText, replyText, responseId } = item;
    if (item.status === "ready" && source && content(parentCommentId) && /^-?\d+$/u.test(parentCommentId) &&
      content(quote) && content(commentText) && content(replyText) && identity(responseId)) {
      let followUp: Extract<WordReplyDeliveryItemDto, { status: "ready" }>["followUp"];
      if (item.followUp !== undefined) {
        const context = row(item.followUp), firstReply = row(context.firstReply), question = row(context.followUp);
        if (!content(firstReply.text) || typeof firstReply.author !== "string" || !content(question.commentId) ||
          !content(question.text) || typeof question.author !== "string") throw Error("invalid_revision_delivery");
        let priorRound: NonNullable<Extract<WordReplyDeliveryItemDto, { status: "ready" }>["followUp"]>["priorRound"];
        if (context.priorRound !== undefined) {
          const prior = row(context.priorRound), previousQuestion = row(prior.followUp), secondReply = row(prior.secondReply);
          if (!content(previousQuestion.text) || typeof previousQuestion.author !== "string" || !content(secondReply.text) ||
            !identity(secondReply.revisionId) || !identity(secondReply.responseId)) throw Error("invalid_revision_delivery");
          priorRound = { followUp: { text: previousQuestion.text, author: previousQuestion.author },
            secondReply: { text: secondReply.text, revisionId: secondReply.revisionId, responseId: secondReply.responseId } };
        }
        followUp = { firstReply: { text: firstReply.text, author: firstReply.author },
          ...(priorRound ? { priorRound } : {}), followUp: { commentId: question.commentId, text: question.text, author: question.author } };
      }
      const messages = item.messages === undefined ? undefined : (() => {
        if (!Array.isArray(item.messages) || !item.messages.length || item.messages.length > 10000) throw Error("invalid_revision_delivery");
        const messages: WordReplyMessageDto[] = item.messages.map(rawMessage => {
          const message = row(rawMessage);
          if (!identity(message.paragraphId) || !identity(message.durableId) || typeof message.author !== "string" ||
            typeof message.text !== "string" || message.replyRevisionId !== undefined && !identity(message.replyRevisionId) ||
            message.responseId !== undefined && !identity(message.responseId)) throw Error("invalid_revision_delivery");
          return { paragraphId: message.paragraphId, durableId: message.durableId, author: message.author, text: message.text,
            ...(typeof message.replyRevisionId === "string" ? { replyRevisionId: message.replyRevisionId } : {}),
            ...(typeof message.responseId === "string" ? { responseId: message.responseId } : {}) };
        });
        if (new Set(messages.map(value => value.paragraphId)).size !== messages.length || new Set(messages.map(value => value.durableId)).size !== messages.length) throw Error("invalid_revision_delivery");
        return messages;
      })();
      return { ...base, status: item.status, parentCommentId, quote, commentText, replyText, responseId,
        ...(followUp ? { followUp } : {}), ...(messages ? { messages } : {}) };
    }
    if (item.status === "skipped" && identity(item.reason) &&
      [parentCommentId, quote, commentText, replyText, responseId].every(text => text === undefined || typeof text === "string"))
      return { ...base, status: item.status, reason: item.reason,
        ...(item.detailReasons === undefined ? {} : { detailReasons: strings(item.detailReasons) }),
        ...(typeof parentCommentId === "string" ? { parentCommentId } : {}),
        ...(typeof quote === "string" ? { quote } : {}), ...(typeof commentText === "string" ? { commentText } : {}),
        ...(typeof replyText === "string" ? { replyText } : {}), ...(typeof responseId === "string" ? { responseId } : {}) };
    throw Error("invalid_revision_delivery");
  });
  if (new Set(items.map(item => item.itemId)).size !== items.length) throw Error("invalid_revision_delivery");
  const parents = items.flatMap(item => item.status === "ready" ? [item.parentCommentId] : []);
  if (new Set(parents).size !== parents.length) throw Error("invalid_revision_delivery");
  return { author: v.author, items,
    ...(source ? { source: { snapshotCandidateId: String(source.snapshotCandidateId), name: String(source.name), digest: String(source.digest) } } : {}) };
}
function strings(value: unknown, unique = false): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== "string") || unique && (value.some(item => !identity(item)) || new Set(value).size !== value.length)) throw Error("invalid_revision_delivery");
  return value as string[];
}
function version(value: unknown): DeliveryVersionDto {
  const v = row(value);
  if (!identity(v.artifactId) || !identity(v.revisionId) || !identity(v.receiptId)) throw Error("invalid_revision_delivery");
  return { artifactId: v.artifactId, revisionId: v.revisionId, receiptId: v.receiptId };
}

export function decodeRevisionDeliveryDocument(value: unknown): RevisionDeliveryDocumentDto {
  const v = row(value);
  if (typeof v.name !== "string" || typeof v.description !== "string" || typeof v.title !== "string" || typeof v.preface !== "string" ||
    v.groupBy !== "none" && v.groupBy !== "round" && v.groupBy !== "source" || typeof v.includeLocation !== "boolean" ||
    typeof v.includeEvidence !== "boolean" || typeof v.includeAttachments !== "boolean" || typeof v.docx !== "boolean" || typeof v.pdf !== "boolean" ||
    v.includeHistory !== undefined && typeof v.includeHistory !== "boolean") throw Error("invalid_revision_delivery");
  return { name: v.name, description: v.description, title: v.title, preface: v.preface, groupBy: v.groupBy,
    includeLocation: v.includeLocation, includeEvidence: v.includeEvidence, includeAttachments: v.includeAttachments, docx: v.docx, pdf: v.pdf,
    ...(typeof v.includeHistory === "boolean" ? { includeHistory: v.includeHistory } : {}) };
}

export function decodeRevisionDeliverySelection(value: unknown): RevisionDeliverySelectionDto {
  const v = row(decodeLocalJson(value));
  const entry = (raw: unknown): RevisionDeliveryEntryDto => {
    const e = row(raw);
    const group = e.groupObservations === undefined ? undefined : row(e.groupObservations);
    const overall = e.overallObservations === undefined ? undefined : row(e.overallObservations);
    const units = e.unitsObservations === undefined ? undefined : row(e.unitsObservations);
    if (group && (!identity(group.itemId) || !identity(group.responseId))) throw Error("invalid_revision_delivery");
    if (overall && (!identity(overall.responseId) || !identity(overall.bindingId))) throw Error("invalid_revision_delivery");
    if (units && (!identity(units.responseId) || !identity(units.bindingId))) throw Error("invalid_revision_delivery");
    return { replies: version(e.replies), matrix: version(e.matrix), reportIds: strings(e.reportIds, true),
      ...(group ? { groupObservations: { itemId: String(group.itemId), responseId: String(group.responseId),
        resultRef: row(group.resultRef) as ResultsSourceRefDto, newSourceRef: row(group.newSourceRef) as ResultsSourceRefDto, group: decodeObservationGroup(group.group) } } : {}),
      ...(overall ? { overallObservations: { responseId: String(overall.responseId), bindingId: String(overall.bindingId) } } : {}),
      ...(units ? { unitsObservations: { responseId: String(units.responseId), bindingId: String(units.bindingId) } } : {}) };
  };
  const figure = v.figureGroupObservations === undefined ? undefined : row(v.figureGroupObservations);
  if (figure && !identity(figure.blockId)) throw Error("invalid_revision_delivery");
  const observations = figure ? { figureGroupObservations: { blockId: String(figure.blockId), group: decodeObservationGroup(figure.group) } } : {};
  const word = v.wordReplies === undefined ? undefined : row(v.wordReplies);
  const index = (value: unknown) => row(decodeLocalJson(value)) as Record<string, LocalJson>;
  if (v.entries === undefined) {
    if (v.correction !== undefined) throw Error("invalid_revision_delivery");
    let wordReplies: LegacyRevisionDeliverySelectionDto["wordReplies"];
    if (word) {
      if (word.mode === "selected_manuscript" && identity(word.sourceCandidateId)) {
        wordReplies = { mode: word.mode, sourceCandidateId: word.sourceCandidateId, deliveryIndex: index(word.deliveryIndex),
          ...(word.relocations === undefined ? {} : { relocations: decodeRelocations(word.relocations) }) };
      } else if (word.mode === undefined && content(word.author)) wordReplies = { author: word.author };
      else throw Error("invalid_revision_delivery");
    }
    return { ...entry(v), ...observations, ...(wordReplies ? { wordReplies } : {}) };
  }
  if (!Array.isArray(v.entries) || v.baseHistoryId !== undefined && !identity(v.baseHistoryId)) throw Error("invalid_revision_delivery");
  const entries = v.entries.map(entry);
  if (new Set(entries.map(e => e.replies.revisionId)).size !== entries.length) throw Error("invalid_revision_delivery");
  const correction = v.correction === undefined ? undefined : decodeDeliveryCorrection(v.correction);
  if (correction && (v.baseHistoryId !== correction.historyId || entries.length !== 1 || v.tracked === undefined || word || figure ||
      entries.some(e => e.groupObservations !== undefined || e.overallObservations !== undefined || e.unitsObservations !== undefined || e.reportIds.length !== 0))) throw Error("invalid_revision_delivery");
  let wordReplies: MultiRevisionDeliverySelectionDto["wordReplies"];
  if (word?.threads !== undefined) {
    if (word.mode !== "selected_manuscript" || !content(word.author) || word.author.length > 128 ||
      !Array.isArray(word.threads) || !word.threads.length || word.threads.length > 100 ||
      ["replyRevisionId", "sourceCandidateId", "indexCandidateId", "indexDigest", "historyId", "relocations"].some(key => word[key] !== undefined))
      throw Error("invalid_revision_delivery");
    const threads = word.threads.map((raw): RevisionWordThreadSelectionDto => {
      const v = row(raw), { itemId, replyRevisionId } = v;
      if (!identity(itemId) || !identity(replyRevisionId) || !entries.some(entry => entry.replies.revisionId === replyRevisionId))
        throw Error("invalid_revision_delivery");
      const relocations = v.relocations === undefined ? undefined : decodeRelocations(v.relocations);
      if (relocations && (relocations.length !== 1 || relocations[0]?.itemId !== itemId || !relocations[0].sourceDigest))
        throw Error("invalid_revision_delivery");
      const thread = { itemId, replyRevisionId, ...(relocations ? { relocations } : {}) };
      const { sourceCandidateId, indexCandidateId, indexDigest, historyId } = v;
      if ([sourceCandidateId, indexCandidateId, indexDigest, historyId].every(value => value === undefined)) return thread;
      if (!identity(sourceCandidateId) || !identity(indexCandidateId) || !digest(indexDigest) || historyId !== undefined && !identity(historyId))
        throw Error("invalid_revision_delivery");
      return { ...thread, sourceCandidateId, indexCandidateId, indexDigest, ...(historyId ? { historyId } : {}) };
    });
    if (new Set(threads.map(v => v.itemId)).size !== threads.length) throw Error("invalid_revision_delivery");
    wordReplies = { mode: word.mode, author: word.author, threads };
  } else if (word) {
    const selected = word.replyRevisionId;
    if (!identity(selected) || !entries.some(e => e.replies.revisionId === selected)) throw Error("invalid_revision_delivery");
    if ((word.mode === "append" || word.mode === "selected_manuscript") && identity(word.sourceCandidateId) && identity(word.indexCandidateId) &&
      typeof word.indexDigest === "string" && /^[a-f0-9]{64}$/u.test(word.indexDigest) && (word.historyId === undefined || identity(word.historyId))) {
      const source = { replyRevisionId: selected, sourceCandidateId: word.sourceCandidateId, indexCandidateId: word.indexCandidateId, indexDigest: word.indexDigest,
        ...(typeof word.historyId === "string" ? { historyId: word.historyId } : {}) };
      if (word.mode === "selected_manuscript") wordReplies = { mode: word.mode, ...source,
        ...(word.relocations === undefined ? {} : { relocations: decodeRelocations(word.relocations) }) };
      else if (content(word.author)) wordReplies = { mode: word.mode, author: word.author, ...source };
      else throw Error("invalid_revision_delivery");
    } else if (word.mode === undefined && content(word.author)) wordReplies = { author: word.author, replyRevisionId: selected };
    else throw Error("invalid_revision_delivery");
  }
  return { entries, document: decodeRevisionDeliveryDocument(v.document), ...observations,
    ...(v.tracked === undefined ? {} : { tracked: decodeTrackedManuscriptSelection(v.tracked) }),
    ...(correction ? { correction } : {}),
    ...(wordReplies ? { wordReplies } : {}), ...(typeof v.baseHistoryId === "string" ? { baseHistoryId: v.baseHistoryId } : {}) };
}
function authorVersion(value: unknown) {
  const v = row(value);
  version(v);
  if (!identity(v.manuscriptId) || !identity(v.draftId)) throw Error("invalid_revision_delivery");
}
function authorFact(value: unknown): DeliveryAuthorFactDto {
  const fact = row(value);
  if (fact.kind === "manuscript_statement_review") return decodeOpinionStatementReviewFact(fact);
  if (fact.kind === "manuscript_mapping_observation") return decodeOpinionMappingObservationFact(fact);
  if (fact.kind === "word_follow_up_overall_statistics") return decodeOpinionOverallStatisticsFact(fact);
  if (fact.kind === "supplementary_group_comparison") return decodeOpinionSupplementaryGroupFact(fact);
  if (fact.kind === "analysis_units") return decodeOpinionAnalysisUnitsFact(fact);
  if (!identity(fact.sectionId) || !identity(fact.blockId) || !["text_change", "citation_added", "citation_removed", "current_excerpt"].includes(String(fact.kind))) throw Error("invalid_revision_delivery");
  if (fact.kind === "current_excerpt") authorVersion(fact.version);
  else { authorVersion(fact.base); authorVersion(fact.after); }
  if (fact.kind === "text_change") {
    for (const part of [fact.before, fact.afterText]) {
      if (part === null) continue;
      const range = row(part);
      if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || Number(range.start) < 0 || Number(range.end) < Number(range.start) || typeof range.text !== "string" || range.text.length !== Number(range.end) - Number(range.start)) throw Error("invalid_revision_delivery");
    }
  } else {
    const citation = row(fact.citation), reference = row(fact.reference), source = row(citation.sourceRef), locator = row(citation.manuscriptLocation), evidence = row(citation.authorEvidence), matrix = row(evidence.matrixRef), binding = row(reference.bibliographyBinding);
    row(citation.locator); row(source.locator);
    if (!identity(reference.id) || citation.referenceId !== reference.id || !identity(citation.sourceKey) || !Number.isSafeInteger(fact.occurrence) || Number(fact.occurrence) < 0 ||
      !Number.isSafeInteger(citation.start) || !Number.isSafeInteger(citation.end) || Number(citation.start) < 0 || Number(citation.end) <= Number(citation.start) ||
      typeof citation.quote !== "string" || citation.quote.length !== Number(citation.end) - Number(citation.start) ||
      source.schemaVersion !== "1.0.0" || !identity(source.projectId) || !identity(source.artifactId) || !identity(source.revisionId) || !identity(source.fragmentId) ||
      !identity(locator.sectionId) || !identity(locator.blockId) || !Number.isSafeInteger(locator.offset) ||
      evidence.sourceType !== "local_author" || !identity(matrix.artifactId) || !identity(matrix.revisionId) || !identity(evidence.adoptionReceiptId) || !identity(evidence.rowId) ||
      typeof evidence.rowDigest !== "string" || !/^[a-f0-9]{64}$/u.test(evidence.rowDigest) || typeof evidence.excerptKey !== "string" || !/^[a-f0-9]{64}$/u.test(evidence.excerptKey) ||
      binding.schemaVersion !== "1.0.0" || !identity(binding.artifactId) || !identity(binding.revisionId) || !identity(binding.adoptionReceiptId) || !identity(binding.entryId)) throw Error("invalid_revision_delivery");
    if (reference.bibliography !== null) {
      const bibliography = row(reference.bibliography);
      if (!Array.isArray(bibliography.authors) || bibliography.authors.some((entry) => typeof entry !== "string") ||
        !(bibliography.year === null || Number.isSafeInteger(bibliography.year)) || ["title", "date", "doi", "citekey", "containerTitle"].some((key) => bibliography[key] !== null && typeof bibliography[key] !== "string")) throw Error("invalid_revision_delivery");
    }
  }
  return fact as unknown as DeliveryAuthorFactDto;
}
function authorAssociation(value: unknown, itemIds: string[]): DeliveryAuthorAssociationDto {
  const association = row(value);
  if (!identity(association.id) || !identity(association.itemId) || !itemIds.includes(association.itemId) || typeof association.reason !== "string" || !association.reason.trim()) throw Error("invalid_revision_delivery");
  return { id: association.id, itemId: association.itemId, reason: association.reason, fact: authorFact(association.fact) };
}
function claimBinding(value: unknown): OpinionClaimBindingDto {
  const binding = row(value);
  if (!identity(binding.id) || !["revision", "result", "evidence", "author_basis"].includes(String(binding.kind)) || !identity(binding.referenceId) ||
    !Number.isSafeInteger(binding.start) || !Number.isSafeInteger(binding.end) || Number(binding.start) < 0 || Number(binding.end) < Number(binding.start) ||
    typeof binding.text !== "string" || binding.text.length !== Number(binding.end) - Number(binding.start)) throw Error("invalid_revision_delivery");
  if (binding.kind === "author_basis") {
    const author = row(binding.author);
    if (typeof author.reason !== "string" || !author.reason.trim() || typeof author.historical !== "boolean" || typeof author.basisDigest !== "string" || !/^[a-f0-9]{64}$/u.test(author.basisDigest) || !strings(author.itemIds, true).length) throw Error("invalid_revision_delivery");
  } else if (binding.author !== undefined) throw Error("invalid_revision_delivery");
  return binding as unknown as OpinionClaimBindingDto;
}
export function decodeRevisionDeliveryChoices(value: unknown): RevisionDeliveryChoicesDto {
  decodeLocalJson(value);
  const v = row(value);
  if (!Array.isArray(v.replies) || !Array.isArray(v.matrices)) throw Error("invalid_revision_delivery");
  const common = (value: unknown) => {
    const v = row(value), exact = version(v);
    if (!identity(v.roundCandidateId) || !identity(v.draftCandidateId) || !identity(v.roundId) || typeof v.active !== "boolean") throw Error("invalid_revision_delivery");
    return { ...exact, roundCandidateId: v.roundCandidateId, draftCandidateId: v.draftCandidateId, roundId: v.roundId, itemIds: strings(v.itemIds, true), active: v.active };
  };
  return {
    replies: v.replies.map(value => {
      const v = row(value), rawClaims = v.overallObservationClaims ?? [];
      if (typeof v.contentDigest !== "string" || !/^[a-f0-9]{64}$/u.test(v.contentDigest) || !Array.isArray(rawClaims)) throw Error("invalid_revision_delivery");
      const overallObservationClaims = rawClaims.map(raw => {
        const { responseId, bindingId, text } = row(raw);
        if (!identity(responseId) || !identity(bindingId) || !content(text)) throw Error("invalid_revision_delivery");
        return { responseId, bindingId, text };
      });
      if (new Set(overallObservationClaims.map(claim => claim.bindingId)).size !== overallObservationClaims.length) throw Error("invalid_revision_delivery");
      if (v.unitsObservationClaims !== undefined && !Array.isArray(v.unitsObservationClaims)) throw Error("invalid_revision_delivery");
      const unitsObservationClaims = (v.unitsObservationClaims as unknown[] | undefined)?.map((raw): UnitsObservationClaimDto => {
        const { responseId, bindingId, text, subjectMean, recordMean, referenceVersion, groupKind, group } = row(raw);
        if (!identity(responseId) || !identity(bindingId) || !content(text) || !nullableNumber(subjectMean) || !nullableNumber(recordMean) ||
            !((groupKind === "group" && content(group)) || ((groupKind === "overall" || groupKind === "missing") && group === null)) ||
            referenceVersion !== undefined && (!Number.isSafeInteger(referenceVersion) || Number(referenceVersion) < 1))
          throw Error("invalid_revision_delivery");
        return { responseId, bindingId, text, subjectMean, recordMean, groupKind, group, ...(typeof referenceVersion === "number" ? { referenceVersion } : {}) };
      });
      if (unitsObservationClaims && new Set(unitsObservationClaims.map(claim => claim.bindingId)).size !== unitsObservationClaims.length)
        throw Error("invalid_revision_delivery");
      return { ...common(v), matrix: version(v.matrix), contentDigest: v.contentDigest, overallObservationClaims,
        ...(unitsObservationClaims ? { unitsObservationClaims } : {}) };
    }),
    matrices: v.matrices.map(value => ({ ...common(value), invalidationReasons: strings(row(value).invalidationReasons) })),
  };
}

function decodeSingleRevisionDeliveryPreview(v: Record<string, unknown>, nested = false, wordScope?: { itemIds: string[]; revisionId?: string; entries?: RevisionDeliveryEntryPreviewDto[] }): RevisionDeliverySinglePreviewDto {
  const replies = version(v.replies), matrix = version(v.matrix), itemIds = strings(v.itemIds, true);
  if (!itemIds.length || typeof v.manuscriptActive !== "boolean" || typeof v.replyActive !== "boolean" || typeof v.matrixActive !== "boolean" ||
    !identity(v.roundCandidateId) || !identity(v.replyDraftCandidateId) || !identity(v.matrixDraftCandidateId) ||
    typeof v.replyDigest !== "string" || !/^[a-f0-9]{64}$/u.test(v.replyDigest) ||
    typeof v.matrixDigest !== "string" || !/^[a-f0-9]{64}$/u.test(v.matrixDigest) ||
    !Array.isArray(v.selectedItems) || !Array.isArray(v.currentOpinionStatuses) || !Array.isArray(v.comparisonReviews) || !Array.isArray(v.changeStatuses) || !Array.isArray(v.reports)) throw Error("invalid_revision_delivery");
  const selectedItems = v.selectedItems.map(raw => {
    const item = row(raw), disposition = row(item.disposition);
    if (!identity(item.itemId) || !itemIds.includes(item.itemId) || typeof item.summary !== "string" || typeof disposition.kind !== "string" ||
      typeof disposition.reason !== "string" || typeof item.workStatus !== "string" || typeof item.matrixWorkStatus !== "string") throw Error("invalid_revision_delivery");
    return { itemId: item.itemId, summary: item.summary, disposition: { kind: disposition.kind, reason: disposition.reason }, workStatus: item.workStatus, matrixWorkStatus: item.matrixWorkStatus };
  });
  if (selectedItems.length !== itemIds.length || new Set(selectedItems.map(item => item.itemId)).size !== itemIds.length) throw Error("invalid_revision_delivery");
  const currentOpinionStatuses = v.currentOpinionStatuses.map(raw => {
    const status = row(raw);
    if (!identity(status.itemId) || !itemIds.includes(status.itemId) || !["unchanged", "needs_review"].includes(String(status.status))) throw Error("invalid_revision_delivery");
    return { itemId: status.itemId, status: status.status as "unchanged" | "needs_review" };
  });
  if (currentOpinionStatuses.length !== itemIds.length || new Set(currentOpinionStatuses.map(status => status.itemId)).size !== itemIds.length) throw Error("invalid_revision_delivery");
  const comparisonReviews = v.comparisonReviews.map(raw => {
    const review = row(raw), selected = strings(review.itemIds, true);
    if (!identity(review.responseId) || !identity(review.reviewId) || !selected.length || selected.some(id => !itemIds.includes(id)) ||
      typeof review.reason !== "string" || !review.reason.trim() || typeof review.basisDigest !== "string" || !/^[a-f0-9]{64}$/u.test(review.basisDigest)) throw Error("invalid_revision_delivery");
    return { responseId: review.responseId, itemIds: selected, reviewId: review.reviewId, reason: review.reason, basisDigest: review.basisDigest };
  });
  const changeStatuses = v.changeStatuses.map(raw => {
    const status = row(raw);
    if (!identity(status.itemId) || !itemIds.includes(status.itemId) || !identity(status.changeId) || !identity(status.revisionId) ||
      !["applicable", "author_judgment_required"].includes(String(status.status))) throw Error("invalid_revision_delivery");
    return { itemId: status.itemId, changeId: status.changeId, revisionId: status.revisionId, status: status.status as "applicable" | "author_judgment_required" };
  });
  const reports: RevisionDeliveryPreviewDto["reports"] = v.reports.map(raw => {
    const report = row(raw), exact = version(report), targetIds = strings(report.targetIds, true), purposes = strings(report.purposes, true);
    if (!identity(report.reportId) || !identity(report.contractId) || typeof report.included !== "boolean" ||
      purposes.some(purpose => !["manuscript", "opinion_comparison"].includes(purpose)) || !Array.isArray(report.items) || !Array.isArray(report.statuses)) throw Error("invalid_revision_delivery");
    const reportId = report.reportId;
    const items = report.items.map(rawItem => {
      const item = row(rawItem);
      if (!identity(item.itemId) || !itemIds.includes(item.itemId) || !identity(item.targetId) || !targetIds.includes(item.targetId) ||
        typeof item.judgment !== "string" || typeof item.executionStatus !== "string" || typeof item.reportedText !== "string" ||
        item.actual !== null && (typeof item.actual !== "number" || !Number.isFinite(item.actual)) || item.unit !== null && typeof item.unit !== "string" ||
        item.runId !== null && !identity(item.runId) || typeof item.timing !== "string") throw Error("invalid_revision_delivery");
      return { itemId: item.itemId, targetId: item.targetId, judgment: item.judgment, executionStatus: item.executionStatus,
        rule: row(item.rule), reportedText: item.reportedText, actual: item.actual, unit: item.unit,
        runId: item.runId, timing: item.timing };
    });
    const statuses = report.statuses.map(rawStatus => {
      const status = row(rawStatus);
      if (!identity(status.itemId) || !itemIds.includes(status.itemId) || status.reportId !== reportId || !identity(status.targetId) ||
        !targetIds.includes(status.targetId) || !["current", "historical", "needs_review", "unverifiable"].includes(String(status.status))) throw Error("invalid_revision_delivery");
      return { itemId: status.itemId, reportId, targetId: status.targetId,
        status: status.status as "current" | "historical" | "needs_review" | "unverifiable", reasons: strings(status.reasons) };
    });
    return { ...exact, reportId: report.reportId, contractId: report.contractId, targetIds, included: report.included,
      purposes: purposes as ("manuscript" | "opinion_comparison")[], items, statuses };
  });
  if (new Set(reports.map(report => report.reportId)).size !== reports.length) throw Error("invalid_revision_delivery");
  const authorFields = ["authorAssociations", "authorAssociationStatuses", "authorClaimBindings", "authorAssociationHistory", "responseBindingHistory"] as const;
  const hasAuthorFields = authorFields.some((field) => v[field] !== undefined);
  if (hasAuthorFields && authorFields.some((field) => !Array.isArray(v[field]))) throw Error("invalid_revision_delivery");
  const authorAssociations = ((v.authorAssociations ?? []) as unknown[]).map((entry) => authorAssociation(entry, itemIds));
  if (new Set(authorAssociations.map((entry) => entry.id)).size !== authorAssociations.length) throw Error("invalid_revision_delivery");
  const authorAssociationStatuses: DeliveryAuthorAssociationStatusDto[] = ((v.authorAssociationStatuses ?? []) as unknown[]).map((raw) => {
    const status = row(raw);
    if (!identity(status.associationId) || !identity(status.itemId) || !authorAssociations.some((entry) => entry.id === status.associationId && entry.itemId === status.itemId) ||
      !["current", "historical", "needs_review", "unavailable"].includes(String(status.status)) || typeof status.sourceNewer !== "boolean" || typeof status.inSelectedManuscript !== "boolean" || !identity(status.selectedRevisionId)) throw Error("invalid_revision_delivery");
    return { associationId: status.associationId, itemId: status.itemId, status: status.status as OpinionAuthorBasisStateDto,
      reasons: strings(status.reasons), sourceNewer: status.sourceNewer, inSelectedManuscript: status.inSelectedManuscript, selectedRevisionId: status.selectedRevisionId };
  });
  if (authorAssociationStatuses.length !== authorAssociations.length || new Set(authorAssociationStatuses.map((entry) => entry.associationId)).size !== authorAssociationStatuses.length) throw Error("invalid_revision_delivery");
  const authorClaimBindings: DeliveryAuthorClaimDto[] = ((v.authorClaimBindings ?? []) as unknown[]).map((raw) => {
    const claim = row(raw), binding = claimBinding(claim.binding), selected = strings(claim.itemIds, true), association = authorAssociations.find((entry) => entry.id === binding.referenceId);
    const kind = association?.fact.kind, available = claim.status !== "unavailable";
    if (!identity(claim.responseId) || !selected.length || selected.some((id) => !itemIds.includes(id)) || binding.kind !== "author_basis" || !association || !selected.includes(association.itemId) ||
      !["current", "historical", "needs_review", "unavailable"].includes(String(claim.status)) || typeof claim.sourceLocationVerified !== "boolean" ||
      claim.sourceLocationVerified !== ("citation" in association.fact && available) || typeof claim.changeFactVerified !== "boolean" ||
      claim.changeFactVerified !== ((kind === "text_change" || kind === "citation_added" || kind === "citation_removed") && available) ||
      claim.authorRelationshipConfirmed !== true || claim.scientificValidity !== "not_established") throw Error("invalid_revision_delivery");
    return { responseId: claim.responseId, itemIds: selected, binding, status: claim.status as OpinionAuthorBasisStateDto,
      reasons: strings(claim.reasons), sourceLocationVerified: claim.sourceLocationVerified, changeFactVerified: claim.changeFactVerified, authorRelationshipConfirmed: true, scientificValidity: "not_established" };
  });
  const authorAssociationHistory = ((v.authorAssociationHistory ?? []) as unknown[]).map((entry) => authorAssociation(entry, itemIds));
  const responseBindingHistory = ((v.responseBindingHistory ?? []) as unknown[]).map((raw) => {
    const history = row(raw);
    if (!identity(history.responseId)) throw Error("invalid_revision_delivery");
    return { responseId: history.responseId, binding: claimBinding(history.binding) };
  });
  const wordReplies = v.wordReplies === undefined ? undefined : decodeWordReplyDelivery(v.wordReplies, wordScope?.itemIds ?? itemIds, wordScope?.revisionId ?? replies.revisionId);
  if (v.authorStatements !== undefined && (!Array.isArray(v.authorStatements) || v.authorStatements.length > 4096)) throw Error("invalid_revision_delivery");
  const authorStatements = Array.isArray(v.authorStatements) ? v.authorStatements.map(decodeAuthorStatement) : undefined;
  if (authorStatements && new Set(authorStatements.map(statement => statement.blockId)).size !== authorStatements.length) throw Error("invalid_revision_delivery");
  const wordThreadTransfer = v.wordThreadTransfer === undefined ? undefined : decodeWordThreadTransfer(v.wordThreadTransfer, wordScope?.itemIds ?? itemIds, wordScope?.entries);
  const groupObservations = v.groupObservations === undefined ? undefined : decodeGroupObservations(v.groupObservations, itemIds, nested);
  const overallObservations = v.overallObservations === undefined ? undefined : decodeOverallObservations(v.overallObservations, authorClaimBindings, authorAssociations, nested);
  const unitsObservations = v.unitsObservations === undefined ? undefined : (() => {
    const raw = row(v.unitsObservations);
    const { responseId, bindingId, itemId, associationId } = raw;
    const claim = authorClaimBindings.find(value => value.responseId === responseId && value.binding.id === bindingId && value.binding.referenceId === associationId);
    const association = authorAssociations.find(value => value.id === associationId && value.itemId === itemId);
    if (!identity(responseId) || !identity(bindingId) || !identity(itemId) || !identity(associationId) || !claim ||
        claim.status === "unavailable" || !claim.itemIds.includes(itemId) || association?.fact.kind !== "analysis_units")
      throw Error("invalid_revision_delivery");
    return { ...decodeObservationAttachment(raw, nested), responseId, bindingId, itemId, associationId };
  })();
  const figureGroupObservations = v.figureGroupObservations === undefined ? undefined : (() => {
    const figure = row(v.figureGroupObservations);
    const { source, details } = decodeFigureObservationPreview({ source: figure.source, details: figure });
    return { ...details, ...decodeObservationAttachment(figure, nested), source };
  })();
  return { replies, matrix, manuscriptActive: v.manuscriptActive, replyActive: v.replyActive, matrixActive: v.matrixActive,
    itemIds, selectedItems, currentOpinionStatuses, comparisonReviews, changeStatuses, roundCandidateId: v.roundCandidateId,
    replyDraftCandidateId: v.replyDraftCandidateId, matrixDraftCandidateId: v.matrixDraftCandidateId,
    replyDigest: v.replyDigest, matrixDigest: v.matrixDigest, reports, issues: strings(v.issues),
    ...(hasAuthorFields ? { authorAssociations, authorAssociationStatuses, authorClaimBindings, authorAssociationHistory, responseBindingHistory } : {}),
    ...(authorStatements ? { authorStatements } : {}),
    ...(wordReplies ? { wordReplies } : {}), ...(wordThreadTransfer ? { wordThreadTransfer } : {}), ...(groupObservations ? { groupObservations } : {}),
    ...(overallObservations ? { overallObservations } : {}), ...(unitsObservations ? { unitsObservations } : {}), ...(figureGroupObservations ? { figureGroupObservations } : {}) };
}

export function decodeRevisionDeliveryPreview(value: unknown): RevisionDeliveryPreviewDto {
  decodeLocalJson(value, 0, 2_097_152);
  const v = row(value);
  if (v.entries === undefined) return decodeSingleRevisionDeliveryPreview(v);
  if (!Array.isArray(v.entries) || !v.entries.length || v.entries.length > 10000) throw Error("invalid_revision_delivery");
  const entries: RevisionDeliveryEntryPreviewDto[] = v.entries.map(raw => {
    const e = row(raw);
    if (!identity(e.roundId) || typeof e.replyText !== "string" || !Array.isArray(e.files)) throw Error("invalid_revision_delivery");
    const files = e.files.map(rawFile => {
      const file = row(rawFile);
      if (!safeFilePath(file.path) ||
        typeof file.digest !== "string" || !/^[a-f0-9]{64}$/u.test(file.digest) || !Number.isSafeInteger(file.bytes) || Number(file.bytes) < 0 ||
        file.mimeType !== undefined && typeof file.mimeType !== "string") throw Error("invalid_revision_delivery");
      return { path: file.path, digest: file.digest, bytes: Number(file.bytes), ...(typeof file.mimeType === "string" ? { mimeType: file.mimeType } : {}) };
    });
    if (new Set(files.map(f => f.path)).size !== files.length) throw Error("invalid_revision_delivery");
    const single = decodeSingleRevisionDeliveryPreview(e, true);
    const overall = single.overallObservations;
    const references = [single.groupObservations, single.unitsObservations, overall, overall?.statistics.old, overall?.statistics.next];
    for (const attachment of references) if (attachment && !files.some(file => file.path === attachment.path && file.digest === attachment.digest &&
      (!("bytes" in attachment) || file.bytes === attachment.bytes))) throw Error("invalid_revision_delivery");
    return { ...single, replyText: e.replyText, roundId: e.roundId, files };
  });
  const first = entries[0], wordEntry = entries.find(e => e.replies.revisionId === v.wordReplyRevisionId);
  const combinedWord = v.wordThreadTransfer !== undefined && row(v.wordThreadTransfer).source === undefined && v.wordReplyRevisionId === undefined;
  if (!first || new Set(entries.map(e => e.replies.revisionId)).size !== entries.length ||
    JSON.stringify(first.replies) !== JSON.stringify(version(v.replies)) || JSON.stringify(first.matrix) !== JSON.stringify(version(v.matrix)) ||
    (v.wordReplies !== undefined || v.wordThreadTransfer !== undefined && !combinedWord || v.wordReplyRevisionId !== undefined) && !wordEntry) throw Error("invalid_revision_delivery");
  const document = decodeRevisionDeliveryDocument(v.document);
  const response = row(v.responseDocument), paragraphs = response.paragraphs;
  if (!Array.isArray(paragraphs)) throw Error("invalid_revision_delivery");
  const roles = ["title", "group", "item", "label", "body", "quote"] as const;
  const responseDocument = { paragraphs: paragraphs.map(raw => {
    const p = row(raw), role = roles.find(role => role === p.role);
    if (!role || !content(p.text)) throw Error("invalid_revision_delivery");
    return { role, text: p.text };
  }) };
  const wordScope = wordEntry ? { itemIds: wordEntry.itemIds, revisionId: wordEntry.replies.revisionId } :
    combinedWord ? { itemIds: [...new Set(entries.flatMap(entry => entry.itemIds))], entries } : undefined;
  return { ...decodeSingleRevisionDeliveryPreview(v, true, wordScope),
    entries, document, responseDocument, ...(wordEntry ? { wordReplyRevisionId: wordEntry.replies.revisionId } : {}) };
}
