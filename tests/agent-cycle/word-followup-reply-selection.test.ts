import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { indexWordFollowUpReply, selectWordReplyDelivery, type WordReplyDeliverySelection, type WordFollowUpDeliverySource } from "../../packages/core/src/kernel-word-reply-selection.js";

const returnedDigest = createHash("sha256").update(Uint8Array.of(1)).digest("hex");
const followUp = {
  sentCandidateId: "mat_sent", returnCandidateId: "mat_returned", sentDigest: "a".repeat(64), returnedDigest, sentParentCommentId: "20",
  rootParagraphId: "12345678", rootDurableId: "ABCDEF01", firstReplyParagraphId: "11111111", firstReplyDurableId: "22222222", firstReplyAuthor: "Researcher",
  followUpParagraphId: "33333333", followUpDurableId: "44444444", originalCommentId: "original-comment", originalItemId: "original-item",
  replyArtifactId: "reply-artifact", replyRevisionId: "reply-revision", replyReceiptId: "reply-receipt", replyResponseId: "first-response",
};
const source: WordFollowUpDeliverySource = {
  source: { snapshotCandidateId: "mat_returned", name: "return.docx", digest: returnedDigest },
  bytes: Uint8Array.of(1),
  parentCommentId: "20", quote: "selected passage", commentText: "original question",
  firstReply: { text: "first answer", author: "Researcher" },
  followUp: { commentId: "22", text: "follow-up question", author: "Reviewer" },
  reference: followUp,
};
const selection = {
  manuscriptId: "manuscript", replyRevisionId: "second-revision",
  items: [{ itemId: "follow-up-item", summary: "", comment: { id: "follow-up-comment", text: "follow-up question", followUp,
    docxOrigin: { snapshotCandidateId: "mat_returned", fileDigest: returnedDigest, commentId: "22", externalQuote: "selected passage" } },
  response: { id: "second-response", itemIds: ["follow-up-item"], text: "second answer", status: "draft" },
  responseCount: 1, calibrationStatus: "draft", opinionStatus: "unchanged" }],
} as unknown as WordReplyDeliverySelection;

describe("follow-up Word delivery", () => {
  it("uses the verified returned file and preserves the first-answer and follow-up links", () => {
    const resolve = vi.fn(() => source);
    const delivery = selectWordReplyDelivery({} as never, selection, resolve);
    expect(resolve).toHaveBeenCalledOnce();
    expect(delivery.source).toEqual(source.source);
    expect(delivery.bytes).toEqual(source.bytes);
    expect(delivery.items).toMatchObject([{ status: "ready", parentCommentId: "20", quote: "selected passage", commentText: "original question",
      replyText: "second answer", responseId: "second-response", followUp: { firstReply: source.firstReply, followUp: source.followUp, reference: followUp } }]);
  });

  it("never exports when the saved follow-up cannot be reverified", () => {
    const delivery = selectWordReplyDelivery({} as never, selection, () => { throw Error("source changed"); });
    expect(delivery.items[0]).toMatchObject({ status: "skipped", reason: "follow_up_unverifiable" });
    expect(delivery.bytes).toBeUndefined();
  });

  it("rejects changed frozen bytes and refuses to duplicate a reply already in the return", () => {
    const changed = selectWordReplyDelivery({} as never, selection, () => ({ ...source, bytes: Uint8Array.of(2) }));
    expect(changed.items[0]).toMatchObject({ status: "skipped", reason: "follow_up_unverifiable" });
    const alreadyAnswered = selectWordReplyDelivery({} as never, selection,
      () => ({ ...source, laterReplies: [{ author: "Researcher", text: "second answer" }] }), "Researcher");
    expect(alreadyAnswered.items[0]).toMatchObject({ status: "skipped", reason: "follow_up_already_answered" });
    expect(alreadyAnswered.bytes).toBeUndefined();
  });

  it("refuses two selected replies targeting the same native parent", () => {
    const first = selection.items[0]!;
    const second = { ...first, itemId: "second-item", response: { ...first.response!, id: "another-reply", itemIds: ["second-item"] } };
    const delivery = selectWordReplyDelivery({} as never, { ...selection, items: [first, second] }, () => source);
    expect(delivery.items.map(item => item.status === "skipped" && item.reason)).toEqual(["shared_parent", "shared_parent"]);
    expect(delivery.bytes).toBeUndefined();
  });

  it("keeps the earlier second reply distinct from the current reply and links only its evidence", () => {
    const priorRound = { followUp: { text: "earlier question", author: "Reviewer" },
      secondReply: { text: "second answer", revisionId: "second-revision", responseId: "second-response" } };
    const resolved = { ...source, priorRound };
    const selected = selection.items[0];
    if (!selected?.response) throw Error("response_missing");
    const thirdSelection = { ...selection, replyRevisionId: "third-revision", items: [{ ...selected,
      response: { ...selected.response, id: "third-response", text: "third answer" } }] };
    const delivery = selectWordReplyDelivery({} as never, thirdSelection, () => resolved);
    const item = delivery.items[0];
    expect(item).toMatchObject({ status: "ready", followUp: { priorRound, followUp: source.followUp } });
    if (item?.status !== "ready" || !item.followUp) throw Error("follow_up_missing");
    const claims = [
      { responseId: "third-response", binding: { referenceId: "statistics-basis", text: "third answer" } },
      { responseId: "another-response", binding: { referenceId: "other-basis", text: "unrelated" } },
    ];
    const associations = [
      { id: "statistics-basis", itemId: item.itemId, fact: { kind: "word_follow_up_overall_statistics" } },
      { id: "other-basis", itemId: "other-item", fact: { kind: "current_excerpt" } },
    ];
    const wordMessage = { commentId: "23", paragraphId: "55555555", durableId: "66666666", author: "Researcher" };
    const index = indexWordFollowUpReply(item.followUp, item, claims, associations, wordMessage);
    expect(index.secondReply).toEqual({ responseId: "second-response", replyRevisionId: "second-revision" });
    expect(index.currentReply).toEqual({ responseId: "third-response", replyRevisionId: "third-revision", text: "third answer", wordMessage,
      authorClaimBindings: [claims[0]], authorAssociations: [associations[0]] });
    expect(index.priorRound).toEqual(priorRound);
  });
});
