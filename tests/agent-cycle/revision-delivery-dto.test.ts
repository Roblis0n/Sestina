import { expect, it } from "vitest";
import { decodeRevisionDeliveryChoices } from "../../apps/research-room/client/src/api/revision-delivery-dto.js";

it("requires exact adopted reply and matrix identities in the delivery choices", () => {
  const matrix = { artifactId: "artifact_matrix", revisionId: "revision_matrix", receiptId: "receipt_matrix", roundCandidateId: "candidate_round", draftCandidateId: "candidate_draft", roundId: "round_one", itemIds: ["item_one"], active: false, invalidationReasons: [] };
  const reply = { ...matrix, matrix: { artifactId: matrix.artifactId, revisionId: matrix.revisionId, receiptId: matrix.receiptId }, contentDigest: "a".repeat(64) };
  expect(decodeRevisionDeliveryChoices({ replies: [reply], matrices: [matrix] }).replies[0]?.active).toBe(false);
  expect(() => decodeRevisionDeliveryChoices({ replies: [{ ...reply, receiptId: "" }], matrices: [matrix] })).toThrow();
  expect(() => decodeRevisionDeliveryChoices({ replies: [reply], matrices: [{ ...matrix, itemIds: ["item_one", "item_one"] }] })).toThrow();
});
