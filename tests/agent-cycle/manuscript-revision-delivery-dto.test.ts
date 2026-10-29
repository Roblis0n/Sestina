import { expect, it } from "vitest";
import { decodeRevisionDeliveryPreview } from "../../apps/research-room/client/src/api/revision-delivery-dto.js";

it("validates the revision preview identities, scope, report facts and status before rendering", () => {
  const v = { replies: { artifactId: "artifact-reply", revisionId: "revision-reply", receiptId: "receipt-reply" },
    matrix: { artifactId: "artifact-matrix", revisionId: "revision-matrix", receiptId: "receipt-matrix" },
    manuscriptActive: true, replyActive: false, matrixActive: true, itemIds: ["item-1"],
    selectedItems: [{ itemId: "item-1", summary: "Clarify direction", disposition: { kind: "explain", reason: "No data" }, workStatus: "blocked", matrixWorkStatus: "blocked" }],
    currentOpinionStatuses: [{ itemId: "item-1", status: "needs_review" }],
    comparisonReviews: [],
    changeStatuses: [{ itemId: "item-1", changeId: "change-1", revisionId: "revision-after", status: "applicable" }],
    roundCandidateId: "round", replyDraftCandidateId: "reply-draft", matrixDraftCandidateId: "matrix-draft", replyDigest: "a".repeat(64), matrixDigest: "b".repeat(64),
    reports: [{ reportId: "report", contractId: "contract", artifactId: "report-artifact", revisionId: "report-revision", receiptId: "report-receipt", targetIds: ["target"],
      included: true, purposes: ["opinion_comparison"], items: [{ itemId: "item-1", targetId: "target", judgment: "missing_material", executionStatus: "not_started", rule: { kind: "unconfirmed" }, reportedText: "9", actual: null, unit: "points", runId: null, timing: "post_hoc" }],
      statuses: [{ itemId: "item-1", reportId: "report", targetId: "target", status: "historical", reasons: [] }] }], issues: ["Author judgment required"] };
  expect(decodeRevisionDeliveryPreview(v)).toMatchObject({ itemIds: ["item-1"], reports: [{ included: true, targetIds: ["target"] }] });
  expect(() => decodeRevisionDeliveryPreview({ ...v, replyActive: "true" })).toThrow();
  expect(() => decodeRevisionDeliveryPreview({ ...v, selectedItems: [{ ...v.selectedItems[0], itemId: "other" }] })).toThrow();
  expect(() => decodeRevisionDeliveryPreview({ ...v, reports: [{ ...v.reports[0], included: "yes" }] })).toThrow();
});
