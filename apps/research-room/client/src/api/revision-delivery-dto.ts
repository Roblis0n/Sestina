import { decodeLocalJson } from "./kernel-dto.js";
import type { OpinionAuthorBasisStateDto, OpinionAuthorFactDto, OpinionClaimBindingDto } from "./opinions-dto.js";
import type { ManuscriptBibliographyBindingDto, ManuscriptBibliographyProjectionDto } from "./manuscript-bibliography-dto.js";

export interface DeliveryVersionDto { artifactId: string; revisionId: string; receiptId: string }
export interface DeliveryMatrixDto extends DeliveryVersionDto { roundCandidateId: string; draftCandidateId: string; roundId: string; itemIds: string[]; active: boolean; invalidationReasons: string[] }
export interface DeliveryReplyDto extends Omit<DeliveryMatrixDto, "invalidationReasons"> { matrix: DeliveryVersionDto; contentDigest: string }
export interface RevisionDeliveryChoicesDto { replies: DeliveryReplyDto[]; matrices: DeliveryMatrixDto[] }
export interface RevisionDeliverySelectionDto { replies: DeliveryVersionDto; matrix: DeliveryVersionDto; reportIds: string[] }
interface DeliveryAuthorReference { id: string; bibliographyBinding: ManuscriptBibliographyBindingDto; bibliography: Pick<ManuscriptBibliographyProjectionDto, "title" | "authors" | "year" | "date" | "doi" | "citekey" | "containerTitle"> | null }
type WithDeliveryReference<T> = T extends { reference: unknown } ? Omit<T, "reference"> & { reference: DeliveryAuthorReference } : T;
export type DeliveryAuthorFactDto = WithDeliveryReference<OpinionAuthorFactDto>;
export interface DeliveryAuthorAssociationDto { id: string; itemId: string; reason: string; fact: DeliveryAuthorFactDto }
export interface DeliveryAuthorAssociationStatusDto { associationId: string; itemId: string; status: OpinionAuthorBasisStateDto; reasons: string[]; sourceNewer: boolean; inSelectedManuscript: boolean; selectedRevisionId: string }
export interface DeliveryAuthorClaimDto { responseId: string; itemIds: string[]; binding: OpinionClaimBindingDto; status: OpinionAuthorBasisStateDto; reasons: string[]; sourceLocationVerified: boolean; changeFactVerified: boolean; authorRelationshipConfirmed: true; scientificValidity: "not_established" }
export interface RevisionDeliveryPreviewDto {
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
}
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid_revision_delivery");
  return value as Record<string, unknown>;
}
function identity(value: unknown): value is string { return typeof value === "string" && /^[A-Za-z0-9_.:-]{1,256}$/u.test(value); }
function strings(value: unknown, unique = false): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== "string") || unique && (value.some(item => !identity(item)) || new Set(value).size !== value.length)) throw Error("invalid_revision_delivery");
  return value as string[];
}
function version(value: unknown): DeliveryVersionDto {
  const v = row(value);
  if (!identity(v.artifactId) || !identity(v.revisionId) || !identity(v.receiptId)) throw Error("invalid_revision_delivery");
  return { artifactId: v.artifactId, revisionId: v.revisionId, receiptId: v.receiptId };
}
function authorVersion(value: unknown) {
  const v = row(value);
  version(v);
  if (!identity(v.manuscriptId) || !identity(v.draftId)) throw Error("invalid_revision_delivery");
}
function authorFact(value: unknown): DeliveryAuthorFactDto {
  const fact = row(value);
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
    replies: v.replies.map(value => { const v = row(value); if (typeof v.contentDigest !== "string" || !/^[a-f0-9]{64}$/u.test(v.contentDigest)) throw Error("invalid_revision_delivery"); return { ...common(v), matrix: version(v.matrix), contentDigest: v.contentDigest }; }),
    matrices: v.matrices.map(value => ({ ...common(value), invalidationReasons: strings(row(value).invalidationReasons) })),
  };
}

export function decodeRevisionDeliveryPreview(value: unknown): RevisionDeliveryPreviewDto {
  decodeLocalJson(value, 0, 2_097_152);
  const v = row(value), replies = version(v.replies), matrix = version(v.matrix), itemIds = strings(v.itemIds, true);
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
    if (!identity(claim.responseId) || !selected.length || selected.some((id) => !itemIds.includes(id)) || binding.kind !== "author_basis" || !association || !selected.includes(association.itemId) ||
      !["current", "historical", "needs_review", "unavailable"].includes(String(claim.status)) || typeof claim.sourceLocationVerified !== "boolean" ||
      claim.sourceLocationVerified !== (association.fact.kind !== "text_change" && claim.status !== "unavailable") || typeof claim.changeFactVerified !== "boolean" ||
      claim.changeFactVerified !== (association.fact.kind !== "current_excerpt") || claim.authorRelationshipConfirmed !== true || claim.scientificValidity !== "not_established") throw Error("invalid_revision_delivery");
    return { responseId: claim.responseId, itemIds: selected, binding, status: claim.status as OpinionAuthorBasisStateDto,
      reasons: strings(claim.reasons), sourceLocationVerified: claim.sourceLocationVerified, changeFactVerified: claim.changeFactVerified, authorRelationshipConfirmed: true, scientificValidity: "not_established" };
  });
  const authorAssociationHistory = ((v.authorAssociationHistory ?? []) as unknown[]).map((entry) => authorAssociation(entry, itemIds));
  const responseBindingHistory = ((v.responseBindingHistory ?? []) as unknown[]).map((raw) => {
    const history = row(raw);
    if (!identity(history.responseId)) throw Error("invalid_revision_delivery");
    return { responseId: history.responseId, binding: claimBinding(history.binding) };
  });
  return { replies, matrix, manuscriptActive: v.manuscriptActive, replyActive: v.replyActive, matrixActive: v.matrixActive,
    itemIds, selectedItems, currentOpinionStatuses, comparisonReviews, changeStatuses, roundCandidateId: v.roundCandidateId,
    replyDraftCandidateId: v.replyDraftCandidateId, matrixDraftCandidateId: v.matrixDraftCandidateId,
    replyDigest: v.replyDigest, matrixDigest: v.matrixDigest, reports, issues: strings(v.issues),
    ...(hasAuthorFields ? { authorAssociations, authorAssociationStatuses, authorClaimBindings, authorAssociationHistory, responseBindingHistory } : {}) };
}
