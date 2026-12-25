import { expect, it } from "vitest";
import { compareTransferredFollowUpThreads } from "../src/word-follow-up-matching.js";

const message = (id: number, text: string, author: string) => ({
  commentId: String(id), paragraphId: String(id).padStart(8, "0"), durableId: String(id + 10).padStart(8, "0"),
  text, author, supported: true, externalState: "open" as const, date: "",
});
const root = message(1, "问题？", "审读人"), answer = message(2, "同文答复。", "作者");
const second = message(3, answer.text, answer.author), follow = message(4, "追问？", "协作者");
const thread = { parentCommentId: "1", quote: "原文", commentText: root.text, root, supported: true,
  reasons: [], anchor: { paragraphId: "ABCD1234", paragraph: 1, start: 0, end: 2 }, replies: [answer, second] };
const expected = { quote: thread.quote, question: root.text, messages: [root, answer, second] };

it("matches successive formal revisions by their durable identity even when their wording is identical", () => {
  const returned = { ...thread, replies: [{ ...answer, commentId: "21" }, second, follow] };
  const result = compareTransferredFollowUpThreads([thread], [returned], expected);
  expect(result.differences).toEqual([]);
  expect(result.firstSentReply).toEqual(answer);
  expect(result.followUps).toEqual([follow]);
});

it("blocks a new message sharing an existing paragraph identity", () => {
  const sent = { ...thread, replies: [answer] };
  const result = compareTransferredFollowUpThreads([sent], [{ ...sent, replies: [answer, { ...follow, paragraphId: answer.paragraphId }] }],
    { ...expected, messages: [root, answer] });
  expect(result.followUps).toEqual([]);
  expect(result.differences[0]?.code).toBe("returned_reply_identity_ambiguous");
});
