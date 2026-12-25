import { describe, expect, it, vi } from "vitest";
import { selectWordReplyDelivery, type WordReplyDeliverySelection } from "../../packages/core/src/kernel-word-reply-selection.js";

vi.mock("../../packages/core/src/word-comment-threads.js", async importOriginal => ({
  ...await importOriginal<typeof import("../../packages/core/src/word-comment-threads.js")>(),
  inspectWordCommentThreads: () => [{ parentCommentId: "52", quote: "新版甲组仅包含第 4 条观测", commentText: "为什么这里可以用‘仅’？", supported: true, reasons: [] }],
}));

const comment = {
  id: "item-comment", text: "为什么这里可以用‘仅’？", author: null, date: null, sourceRef: null,
  start: 0, end: 12, sourceStatus: "current", supersededBy: null,
  docxOrigin: {
    kind: "docx_comment", snapshotCandidateId: "mat_source", snapshotId: "snapshot", commentId: "52", fileDigest: "digest", parserVersion: "1.0.10",
    externalQuote: "新版甲组仅包含第 4 条观测", locator: { commentId: "52" },
    sourceRange: { start: 5, end: 20, coordinateSpace: "document_visible_text" },
    mapping: { status: "confirmed_candidate", field: "text", reasonCodes: [] },
    externalState: { resolved: false, threaded: false, replies: [], unsupportedParts: [] },
  },
} as const;
const sourceComment = { commentId: "52", text: comment.text, externalQuote: comment.docxOrigin.externalQuote,
  locator: comment.docxOrigin.locator, sourceRange: comment.docxOrigin.sourceRange, mapping: comment.docxOrigin.mapping,
  externalState: comment.docxOrigin.externalState };
const selection = {
  manuscriptId: "manuscript",
  replyRevisionId: "rrev_adopted",
  items: [{ itemId: "item", summary: "explain", comment, response: { id: "reply", itemIds: ["item"], selected: true,
    text: "旧版甲组的第 1、2 条观测在新版转入丙组", status: "needs_calibration", staleReasons: [], claimBindings: [], unverifiedClaims: [] },
    responseCount: 1, calibrationStatus: "needs_calibration", opinionStatus: "needs_review" }],
} as unknown as WordReplyDeliverySelection;
const manuscripts: Parameters<typeof selectWordReplyDelivery>[0] = { externalWordReplySource: () => ({ rawBytes: new Uint8Array([1]), snapshot: {
  format: "sestina-manuscript-external-snapshot", schemaVersion: "1.0.0", projectId: "project", rawCandidateId: "mat_original",
  baseline: { projectId: "project", manuscriptId: "manuscript", draftId: "draft", artifactId: "paper", revisionId: "revision",
    receiptId: "receipt", candidateId: "candidate", revisionDigest: "a".repeat(64), projectionHash: "b".repeat(64) },
  createdAt: "2026-01-01T00:00:00Z", authorMetadata: { kind: "unknown" }, blocks: [], unmapped: [], unsupported: [], warnings: [],
  fileFormat: "docx", manuscriptId: "manuscript", snapshotId: "snapshot", rawDigest: "digest", parserVersion: "1.0.10", name: "source.docx", comments: [sourceComment],
} }) };

describe("frozen Word reply selection", () => {
  it("uses the adopted reply and records current calibration for its parent", () => {
    const result = selectWordReplyDelivery(manuscripts, selection);
    expect(result.items).toMatchObject([{ status: "ready", parentCommentId: "52", quote: comment.docxOrigin.externalQuote,
      commentText: comment.text, replyText: "旧版甲组的第 1、2 条观测在新版转入丙组", replyRevisionId: "rrev_adopted",
      calibrationStatus: "needs_calibration", opinionStatus: "needs_review" }]);
  });

  it("does not infer the parent if the frozen source identity or reply is ambiguous", () => {
    const first = selection.items[0];
    if (!first?.response) throw Error("missing_frozen_reply");
    const changed = { ...selection, items: [{ ...first, responseCount: 2 }] };
    expect(selectWordReplyDelivery(manuscripts, changed).items[0]).toMatchObject({ status: "skipped", reason: "ambiguous_reply" });
    const wrongSource = { externalWordReplySource: () => ({ ...manuscripts.externalWordReplySource("mat_source"),
      snapshot: { ...manuscripts.externalWordReplySource("mat_source").snapshot, rawDigest: "other" } }) };
    expect(selectWordReplyDelivery(wrongSource, selection).items[0]).toMatchObject({ status: "skipped", reason: "source_identity_mismatch" });
    const unsupported = { ...selection, items: [{ ...first, response: { ...first.response, text: "reply\u0001" } }] };
    expect(selectWordReplyDelivery(manuscripts, unsupported).items[0]).toMatchObject({ status: "skipped", reason: "reply_text_unsupported" });
  });

  it("does not choose between different frozen files or reuse a parent for separate replies", () => {
    const first = selection.items[0];
    if (!first?.response) throw Error("missing_frozen_reply");
    const other = { ...first, itemId: "second", response: { ...first.response, id: "second-reply", itemIds: ["second"] } };
    const shared = selectWordReplyDelivery(manuscripts, { ...selection, items: [first, other] });
    expect(shared.items.map(item => item.status === "skipped" && item.reason)).toEqual(["shared_parent", "shared_parent"]);
    const differentSource = { ...other, comment: { ...comment,
      docxOrigin: { ...comment.docxOrigin, snapshotCandidateId: "mat_other" } } } as typeof other;
    const mixed = selectWordReplyDelivery(manuscripts, { ...selection, items: [first, differentSource] });
    expect(mixed.items.map(item => item.status === "skipped" && item.reason)).toEqual(["multiple_word_sources", "multiple_word_sources"]);
    expect(mixed.bytes).toBeUndefined();
  });
});
