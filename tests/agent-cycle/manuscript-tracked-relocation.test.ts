import { describe, expect, it } from "vitest";
import type { ManuscriptDocument } from "@sestina/research";
import { createManuscriptDocx, createManuscriptDocxReflowManifest, createManuscriptExportProjection } from "@sestina/core";
import { locateVerifiedThread, parseWordThreadRelocations } from "../../packages/core/src/kernel-word-thread-transfer.js";
import { sameWordHistory } from "../../packages/core/src/kernel-word-history.js";
import { inspectWordCommentConversations, transferWordCommentThreads } from "../../packages/core/src/word-comment-threads.js";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw Error("missing_relocation_fixture");
  return value;
}
const priorText = "原稿中仅有四条。";
const targetText = "按第一版计算，甲组有四条。按第二版计算，甲组有四条。";
const oldQuote = "仅有四条", quote = "甲组有四条";
const messages = ["为什么？", "第一版", "第二版", "第几版？", "补充说明"].map((text, index) => ({
  commentId: String(index), paragraphId: String(11223340 + index), durableId: String(22334450 + index),
  author: index % 3 ? "作者" : "合作者", text, externalState: "open" as const, date: "2026-07-01T00:00:00Z", supported: true,
}));
const relocation = { itemId: "item", sourceRevisionId: "source", targetRevisionId: "target", blockId: "block",
  start: targetText.lastIndexOf(quote), end: targetText.lastIndexOf(quote) + quote.length, quote, confirmed: true as const };

function projection(text: string, revisionId: string) {
  const identity = { manuscriptId: "manuscript", draftId: "draft", revisionId, projectId: "project", artifactId: "artifact",
    receiptId: "receipt", revisionDigest: "a".repeat(64), title: "Study", language: "zh-CN", version: 1 };
  const document = { format: "sestina-manuscript-draft", schemaVersion: "1.0.0", ...identity,
    selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
    sections: [{ id: "results", kind: "results", title: "Results", blocks: [
      { id: "block", text, kind: "prose", basis: "author_claim", sourceRefs: [], citations: [], resultRefs: [], resultSources: [],
        bindings: [], bindingStatus: "unverified", updateStatus: "current" },
    ] }], references: [], terminology: [], parentDraftId: null, previousDraftId: null } as ManuscriptDocument;
  return createManuscriptExportProjection(document, identity, new Map());
}

async function fixture() {
  const source = projection(priorText, "source"), target = projection(targetText, "target");
  const sourceAnchor = required(createManuscriptDocxReflowManifest(source).anchors.find(anchor => anchor.blockId === "block" && anchor.role === "author"));
  const start = priorText.indexOf(oldQuote), end = start + oldQuote.length;
  const bytes = transferWordCommentThreads(await createManuscriptDocx(source), [{ ...sourceAnchor, start, end, quote: oldQuote, messages }]);
  const thread = required(inspectWordCommentConversations(bytes)[0]);
  type Inputs = Parameters<typeof locateVerifiedThread>;
  const manuscripts = { exportProjection: () => source } as unknown as Inputs[0];
  const frozen = { snapshot: { baseline: source.identity,
    comments: [{ commentId: thread.parentCommentId, sourceRange: { coordinateSpace: "anchored_node", bookmark: sourceAnchor.bookmark, start, end } }],
    blocks: [{ sectionId: "results", blockId: "block", baseText: priorText, externalText: priorText, anchorStatus: "verified" }] } } as unknown as Inputs[3];
  return { target, locate: (input?: typeof relocation) => locateVerifiedThread(manuscripts, target, "item", frozen, thread, input) };
}

describe("confirmed discussion relocation", () => {
  it("rechecks the frozen reply after a newer manuscript triggers live basis review", () => {
    const sent = { itemId: "item", messages: [{ text: "Question" }, {
      durableId: "11223344", replyRevisionId: "reply", text: "Answer", formalReply: {
        replies: { revisionId: "reply", receiptId: "receipt" }, authorClaimBindings: [{
          responseId: "response", associationId: "association", itemIds: ["item"],
          binding: { text: "Answer", start: 0, end: 6, referenceId: "association" },
          status: "current", reasons: [] as string[], sourceNewer: false, scientificValidity: "not_established",
        }],
      },
    }] };
    const current = structuredClone(sent);
    const formal = (value: typeof sent) => required(value.messages[1]?.formalReply);
    const firstBinding = (value: typeof sent) => required(formal(value).authorClaimBindings[0]);
    const live = firstBinding(current);
    Object.assign(live, { status: "needs_review", reasons: ["author_relation_changed"], sourceNewer: true });
    expect(sameWordHistory(current, sent)).toBe(true);
    expect(live.status).toBe("needs_review");
    expect(firstBinding(sent).status).toBe("current");
    for (const change of [{ associationId: "wrong" }, { responseId: "other" }, { status: "invalid" }, { sourceNewer: "false" },
      { reasons: 1 }, { binding: { ...live.binding, start: 2 } }, { scientificValidity: "established" }]) {
      const bad = structuredClone(sent);
      Object.assign(firstBinding(bad), change);
      expect(sameWordHistory(current, bad)).toBe(false);
    }
    for (const change of [{ durableId: "wrong" }, { text: "Changed" }, { replyRevisionId: "other" }]) {
      const bad = structuredClone(sent);
      Object.assign(required(bad.messages[1]), change);
      expect(sameWordHistory(current, bad)).toBe(false);
    }
    const altered = structuredClone(sent);
    formal(altered).replies.receiptId = "unrelated";
    expect(sameWordHistory(current, altered)).toBe(false);
    const incomplete = structuredClone(sent);
    const fields = firstBinding(incomplete);
    for (const key of ["status", "reasons", "sourceNewer"]) Reflect.deleteProperty(fields, key);
    expect(sameWordHistory(current, incomplete)).toBe(false);
  });

  it("keeps a rewritten quote pending until a precise choice and carries all five historical messages to the second occurrence", async () => {
    const { locate, target } = await fixture();
    expect(locate()).toMatchObject({ status: "skipped", reason: "target_quote_missing",
      relocationPreview: { priorText, targetText, quote: oldQuote, blockId: "block", sourceRevisionId: "source", targetRevisionId: "target" } });
    const confirmed = locate(relocation);
    expect(confirmed).toMatchObject({ status: "ready", quote, start: relocation.start, end: relocation.end });
    if (confirmed.status !== "ready") throw Error("confirmation not applied");
    const output = transferWordCommentThreads(await createManuscriptDocx(target), [confirmed]);
    const [thread] = inspectWordCommentConversations(output);
    expect(thread).toMatchObject({ supported: true, quote, anchor: { start: relocation.start, end: relocation.end } });
    if (!thread) throw Error("missing_thread");
    expect([thread.root, ...thread.replies].map(({ text, author, durableId }) => ({ text, author, durableId })))
      .toEqual(messages.map(({ text, author, durableId }) => ({ text, author, durableId })));
  });

  it("refuses stale, cross-block and duplicate author selections", async () => {
    const { locate } = await fixture();
    for (const update of [{ sourceRevisionId: "wrong" }, { targetRevisionId: "wrong" }, { itemId: "other" }, { blockId: "other" },
      { start: 1 }, { quote: "other" }]) expect(() => locate({ ...relocation, ...update })).toThrow();
    for (const value of [[relocation, relocation], [{ ...relocation, confirmed: false }], [{ ...relocation, end: -1 }], []])
      expect(() => parseWordThreadRelocations(value)).toThrow();
    expect(parseWordThreadRelocations([relocation])).toEqual([relocation]);
  });
});
