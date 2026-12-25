import { expect, it } from "vitest";
import { decodeRevisionDeliveryChoices } from "../../apps/research-room/client/src/api/revision-delivery-dto.js";
import { decodeRevisionDeliveryWorkspace } from "../../apps/research-room/client/src/api/revision-delivery-workspace-dto.js";

it("requires exact adopted reply and matrix identities in the delivery choices", () => {
  const matrix = { artifactId: "artifact_matrix", revisionId: "revision_matrix", receiptId: "receipt_matrix", roundCandidateId: "candidate_round", draftCandidateId: "candidate_draft", roundId: "round_one", itemIds: ["item_one"], active: false, invalidationReasons: [] };
  const reply = { ...matrix, matrix: { artifactId: matrix.artifactId, revisionId: matrix.revisionId, receiptId: matrix.receiptId }, contentDigest: "a".repeat(64) };
  expect(decodeRevisionDeliveryChoices({ replies: [reply], matrices: [matrix] }).replies[0]?.active).toBe(false);
  const claim = { responseId: "response_one", bindingId: "claim_one", text: "Mean", group: null, subjectMean: 40.5, recordMean: 34.8, referenceVersion: 2 };
  const choices = (groupKind: string, group: string | null = null) => decodeRevisionDeliveryChoices({
    replies: [{ ...reply, unitsObservationClaims: [{ ...claim, groupKind, group }] }], matrices: [matrix],
  }).replies[0]?.unitsObservationClaims;
  expect(choices("overall")).toEqual([{ ...claim, groupKind: "overall" }]);
  expect(choices("missing")).toEqual([{ ...claim, groupKind: "missing" }]);
  expect(choices("group", "A")).toEqual([{ ...claim, groupKind: "group", group: "A" }]);
  expect(() => choices("overall", "A")).toThrow();
  expect(() => choices("group")).toThrow();
  expect(() => choices("other")).toThrow();
  expect(() => decodeRevisionDeliveryChoices({ replies: [{ ...reply, receiptId: "" }], matrices: [matrix] })).toThrow();
  expect(() => decodeRevisionDeliveryChoices({ replies: [reply], matrices: [{ ...matrix, itemIds: ["item_one", "item_one"] }] })).toThrow();
});

it("keeps the exact formal reply scopes and a closed item in the manuscript workspace", () => {
  const manuscriptId = "manuscript_one";
  const itemIds = ["item_one", "item_two", "item_three"];
  const items = itemIds.map((itemId, index) => {
    const matrix = { artifactId: `matrix_${index}`, revisionId: `matrix_version_${index}`, receiptId: `matrix_receipt_${index}` };
    const disposition = { kind: "accepted", reason: "Author disposition" };
    const replies = [{ artifactId: `reply_${index}`, revisionId: `reply_version_${index}`, receiptId: `reply_receipt_${index}`,
      roundCandidateId: "candidate_round", roundId: "round_one", draftCandidateId: `candidate_${index}`,
      itemIds: index === 0 ? itemIds : [itemId], active: true, matrix, contentDigest: "b".repeat(64), adoptedAt: "2026-12-13T08:00:00Z",
      replyText: `Adopted text ${index}`, original: `Original ${index}`, disposition,
      responses: [{ responseId: `response_${index}`, text: `Adopted text ${index}`, calibrationStatus: "verified", evidence: ["source_one"] }] }];
    return { roundCandidateId: "candidate_round", roundId: "round_one", draftId: "draft_one", roundTitle: "Round one",
      source: "word", manuscriptRevisionId: "manuscript_version", itemId, original: `Original ${index}`, summary: `Item ${index}`,
      disposition, workStatus: "accepted", followUpStatus: index === 2 ? "closed" : "open", word: true, parentItemId: null,
      pendingReviewIds: [], draftResponses: [], replies, unavailable: [] };
  });
  const workspace = { manuscriptId, versions: [], items, drafts: [], history: [], issues: [] };
  const decoded = decodeRevisionDeliveryWorkspace(workspace);
  expect(decoded.items.map(item => [item.followUpStatus, item.replies[0]?.matrix.revisionId])).toEqual([
    ["open", "matrix_version_0"], ["open", "matrix_version_1"], ["closed", "matrix_version_2"],
  ]);
  expect(decoded.items[0]?.replies[0]?.itemIds).toEqual(itemIds);
  const first = items.at(0);
  if (!first) throw Error("Missing opinion fixture");
  expect(() => decodeRevisionDeliveryWorkspace({ ...workspace, items: [{ ...first, replies: [{ ...first.replies[0], itemIds: ["item_other"] }] }] })).toThrow();
});
