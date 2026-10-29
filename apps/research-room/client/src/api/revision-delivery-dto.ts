import { decodeLocalJson } from "./kernel-dto.js";

export interface DeliveryVersionDto { artifactId: string; revisionId: string; receiptId: string }
export interface DeliveryMatrixDto extends DeliveryVersionDto { roundCandidateId: string; draftCandidateId: string; roundId: string; itemIds: string[]; active: boolean; invalidationReasons: string[] }
export interface DeliveryReplyDto extends Omit<DeliveryMatrixDto, "invalidationReasons"> { matrix: DeliveryVersionDto; contentDigest: string }
export interface RevisionDeliveryChoicesDto { replies: DeliveryReplyDto[]; matrices: DeliveryMatrixDto[] }
export interface RevisionDeliverySelectionDto { replies: DeliveryVersionDto; matrix: DeliveryVersionDto; reportIds: string[] }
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
  decodeLocalJson(value);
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
  return { replies, matrix, manuscriptActive: v.manuscriptActive, replyActive: v.replyActive, matrixActive: v.matrixActive,
    itemIds, selectedItems, currentOpinionStatuses, comparisonReviews, changeStatuses, roundCandidateId: v.roundCandidateId,
    replyDraftCandidateId: v.replyDraftCandidateId, matrixDraftCandidateId: v.matrixDraftCandidateId,
    replyDigest: v.replyDigest, matrixDigest: v.matrixDigest, reports, issues: strings(v.issues) };
}
