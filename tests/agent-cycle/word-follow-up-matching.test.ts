import { expect, it } from "vitest";
import { compareFollowUpThreads, compareTransferredFollowUpThreads } from "../../packages/core/src/word-follow-up-matching.js";

it("identifies a new reply when Word renumbers an existing reply", () => {
  const message = (commentId: string, paragraphId: string, durableId: string, text: string, author: string) => ({
    commentId, paragraphId, durableId, text, author, date: "", externalState: "open" as const, supported: true,
  });
  const root = message("20", "ROOT", "DROOT", "Original?", "Reviewer");
  const first = message("116", "FIRST", "DFIRST", "Answer.", "Author");
  const follow = message("22", "FOLLOW", "DFOLLOW", "Another?", "Reviewer");
  const sent = { parentCommentId: "20", quote: "Selected", commentText: root.text, supported: true, reasons: [],
    root, replies: [first], anchor: { paragraphId: "PARA", paragraph: 3, start: 4, end: 12 } };
  const returned = { ...sent, replies: [{ ...first, commentId: "21" }, follow] };
  const expected = { sentParentCommentId: "20", quote: sent.quote, question: root.text, firstReplyText: first.text, firstReplyAuthor: first.author };
  const result = compareFollowUpThreads([sent], [returned], expected);
  expect(result.differences).toEqual([]);
  expect(result.followUps.map(row => row.text)).toEqual([follow.text]);
  const resolved = compareFollowUpThreads([sent], [{ ...returned, root: { ...root, externalState: "resolved" } }], expected);
  expect(resolved.followUps.map(row => row.text)).toEqual([follow.text]);
  expect(resolved.returnedRoot?.root.externalState).toBe("resolved");
  expect(compareFollowUpThreads([sent], [sent], expected).followUps).toHaveLength(0);
  expect(compareFollowUpThreads([sent], [{ ...returned, anchor: { ...returned.anchor, paragraphId: "" } }], expected).followUps).toHaveLength(1);
  expect(compareFollowUpThreads([sent], [returned, returned], expected).followUps).toHaveLength(0);
  expect(compareFollowUpThreads([sent], [{ ...returned, replies: [follow, { ...first, commentId: "21" }] }], expected).followUps).toHaveLength(0);
  expect(compareFollowUpThreads([sent], [{ ...returned, replies: [{ ...first, text: "changed" }, follow] }], expected).followUps).toHaveLength(0);
});

it("compares every message in the migrated thread before identifying a fifth message", () => {
  const message = (commentId: string, paragraphId: string, durableId: string, text: string, author: string) => ({
    commentId, paragraphId, durableId, text, author, date: "", externalState: "open" as const, supported: true,
  });
  const root = message("0", "ROOT", "DROOT", "Original?", "Reviewer");
  const first = message("1", "FIRST", "DFIRST", "First answer.", "Author");
  const previous = message("2", "PREVIOUS", "DPREVIOUS", "Previous question?", "Reviewer");
  const second = message("3", "SECOND", "DSECOND", "Second answer.", "Author");
  const next = message("4", "NEXT", "DNEXT", "New question?", "Reviewer");
  const sent = { parentCommentId: "0", quote: "Selected", commentText: root.text, supported: true, reasons: [],
    root, replies: [first, previous, second], anchor: { paragraphId: "PARA", paragraph: 3, start: 4, end: 12 } };
  const returned = { ...sent, replies: [{ ...first, commentId: "11" }, previous, second, next] };
  const expected = { quote: sent.quote, question: root.text, messages: [root, first, previous, second] };
  expect(compareTransferredFollowUpThreads([sent], [returned], expected).followUps.map(row => row.text)).toEqual([next.text]);
  expect(compareTransferredFollowUpThreads([sent], [sent], expected).followUps).toHaveLength(0);
  const changedPrior = { ...returned, replies: [first, previous, { ...second, text: "Changed answer." }, next] };
  expect(compareTransferredFollowUpThreads([sent], [changedPrior], expected).differences).toMatchObject([
    { code: "existing_reply_changed_or_ambiguous", sent: { text: "Second answer." }, returned: [{ text: "Changed answer." }] },
  ]);
  const wrongSent = { ...sent, replies: [first, previous, { ...second, text: "Different answer." }] };
  expect(compareTransferredFollowUpThreads([wrongSent], [returned], expected).differences).toMatchObject([
    { code: "sent_conversation_mismatch" },
  ]);
});

it("recognizes a six-message status-only return and reports an edited existing reply", () => {
  const message = (index: number, text: string, author: string) => ({
    commentId: String(index), paragraphId: `P${index}`, durableId: `D${index}`, text, author, date: "", externalState: "open" as const, supported: true,
  });
  const messages = [message(0, "Original?", "Reviewer"), message(1, "First answer", "Author"),
    message(2, "Follow-up one?", "Reviewer"), message(3, "Second answer", "Author"),
    message(4, "Follow-up two?", "Reviewer"), message(5, "Third answer", "Author")];
  const root = messages[0];
  if (!root) throw Error("missing synthetic root");
  const sent = { parentCommentId: "0", quote: "Selected", commentText: root.text, supported: true, reasons: [],
    root, replies: messages.slice(1), anchor: { paragraphId: "PARA", paragraph: 3, start: 4, end: 12 } };
  const returned = { ...sent, root: { ...root, externalState: "resolved" as const } };
  const expected = { quote: sent.quote, question: root.text, messages };
  const comparison = compareTransferredFollowUpThreads([sent], [returned], expected);
  expect(comparison.differences).toEqual([]);
  expect(comparison.followUps).toEqual([]);
  expect(comparison.returnedRoot?.root.externalState).toBe("resolved");
  const changed = { ...returned, replies: returned.replies.map((reply, index) => index === 4 ? { ...reply, text: "Rewritten" } : reply) };
  expect(compareTransferredFollowUpThreads([sent], [changed], expected).differences).toMatchObject([
    { code: "existing_reply_changed_or_ambiguous", sent: { text: "Third answer" }, returned: [{ text: "Rewritten" }] },
  ]);
});
