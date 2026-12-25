import { parseWordDiscussionThreads } from "../src/kernel-word-thread-transfer.js";
import { expect, it } from "vitest";
import { carryMessages, wordEnvelope, wordIndexCandidate } from "../src/kernel-word-history.js";

const manuscript = { manuscriptId: "rman_test", draftId: "md_test", artifactId: "rart_test", revisionId: "rrev_manuscript", receiptId: "rrcp_test" };
const entry = { roundCandidateId: "mat_round", replies: { revisionId: "rrev_answer" } };
const row = { itemId: "opn_item_test", originalItemId: "opn_item_test", responseId: "opn_response_test", replyRevisionId: "rrev_answer" };
const path = "带批注答复的研究稿件.docx";
const index = { format: "sestina-revision-delivery", schemaVersion: "2.0.0", projectId: "project_test",
  manuscript, entries: [entry], wordReplies: { path, manuscript, items: [row] },
  files: [{ path, digest: "1".repeat(64), bytes: 4000 }] };

it("keeps legacy indexes readable but requires an explicit project and unique parent in a new index", () => {
  expect(wordEnvelope(index, index.projectId).rows[0]?.originalItemId).toBe(row.originalItemId);
  expect(wordEnvelope({ ...index, ...entry, schemaVersion: "1.0.0", projectId: undefined }, index.projectId).v2).toBe(false);
  for (const difference of [{ projectId: undefined }, { projectId: "foreign" }, { entries: [entry, entry] },
    { wordReplies: { ...index.wordReplies, items: [row, row] } }, { wordThreadTransfer: index.wordReplies },
    { wordReplies: { ...index.wordReplies, manuscript: { ...manuscript, artifactId: "wrong" } } },
    { files: [...index.files, ...index.files] }]) {
    expect(() => wordEnvelope({ ...index, ...difference }, index.projectId)).toThrow();
  }
});

it("ties a registered index to its own sent-file candidate", () => {
  const manuscripts = { materials: { candidate: () => ({ material: { derivedFromCandidateIds: ["mat_original"],
    parsed: { digest: "2".repeat(64), bytes: 100 } } }) } };
  expect(() => wordIndexCandidate(manuscripts as never, "mat_index", "2".repeat(64), "mat_different")).toThrow("relation_mismatch");
});

it("recognizes only the selected per-item discussion branches in 2.1.0", () => {
  const thread = { itemId: row.itemId, replyRevisionId: row.replyRevisionId };
  const request = { mode: "selected_manuscript", author: "Writer", threads: [thread] };
  const source = { snapshotCandidateId: "mat_question", name: "Question.docx", digest: "d".repeat(64), revisionId: manuscript.revisionId };
  const word = { ...request, targetRevisionId: manuscript.revisionId, manuscript, path,
    items: [{ ...row, source, appendReply: true, parentCommentId: "4", messages: [
      { paragraphId: "A0000001", durableId: "B0000001" }, { paragraphId: "A0000002", durableId: "B0000002" }] }] };
  const modern = { ...index, schemaVersion: "2.1.0", wordReplies: undefined, wordThreadTransfer: word, selection: { wordReplies: request } };
  expect(wordEnvelope(modern, index.projectId).rows[0]?.originalItemId).toBe(thread.itemId);
  for (const changed of [{ schemaVersion: "2.0.0" }, { schemaVersion: "2.2.0" }, { selection: { wordReplies: { ...request, threads: [] } } },
    { wordThreadTransfer: { ...word, threads: [{ ...thread, itemId: "another" }] } },
    { wordThreadTransfer: { ...word, items: [{ ...word.items[0], appendReply: false }] } },
    { wordThreadTransfer: { ...word, source } }])
    expect(() => wordEnvelope({ ...modern, ...changed }, index.projectId)).toThrow();
});

it("keeps each formal association across Word renumbering and rejects missing or reordered ancestors", () => {
  const message = (n: number) => ({ paragraphId: `F000000${n}`, durableId: `C000000${n}`, text: `message ${n}`, author: "Writer",
    commentId: String(n), supported: true, externalState: "open" as const, date: "" });
  const root = message(1);
  const before = [root, { ...message(2), replyRevisionId: "rrev_old" }, { ...message(3), replyRevisionId: "rrev_new" }];
  const thread = { parentCommentId: "1", root, replies: [{ ...message(2), commentId: "52" }, message(3), message(4)],
    quote: "text", commentText: root.text, reasons: [], supported: true };
  const messages = carryMessages(thread, before);
  expect(messages.map(row => row.replyRevisionId)).toEqual([undefined, "rrev_old", "rrev_new", undefined]);
  expect(messages[1]?.commentId).toBe("52");
  for (const replies of [[message(2)], [message(3), message(2)], [message(2), { ...message(3), author: "Changed" }]])
    expect(() => carryMessages({ ...thread, replies }, before)).toThrow();
});

it("binds every transferred discussion to one adopted answer and one exact source", () => {
  const relocation = { itemId: "item", sourceRevisionId: "source", targetRevisionId: "target", blockId: "block", start: 0, end: 1, quote: "x", confirmed: true };
  const root = { itemId: "item", replyRevisionId: "reply", relocations: [{ ...relocation, sourceDigest: "c".repeat(64) }] };
  const prior = { itemId: "other", replyRevisionId: "other_reply", sourceCandidateId: "sent", indexCandidateId: "index",
    indexDigest: "a".repeat(64), historyId: "dispatch" };
  expect(parseWordDiscussionThreads([root, prior])).toEqual([root, prior]);
  for (const bad of [[root, root], [], [{ ...root, itemId: "foreign" }], [{ ...root, relocations: [relocation] }],
    [{ ...root, historyId: "foreign" }], [{ ...prior, indexDigest: "short" }], [{ ...root, indexCandidateId: "index" }]])
    expect(() => parseWordDiscussionThreads(bad)).toThrow();
});
