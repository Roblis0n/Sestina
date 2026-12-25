import type { WordCommentConversation, WordCommentMessage } from "./word-comment-threads.js";

export interface FollowUpDifference {
  code: string;
  sent: unknown;
  returned: unknown;
}

export function compareTransferredFollowUpThreads(
  sent: readonly WordCommentConversation[],
  returned: readonly WordCommentConversation[],
  expected: { quote: string; question: string; messages: readonly Pick<WordCommentMessage, "paragraphId" | "durableId" | "author" | "text">[];
    firstIdentity?: Pick<WordCommentMessage, "paragraphId" | "durableId" | "author" | "text"> },
): ReturnType<typeof compareFollowUpThreads> {
  const root = expected.messages[0], first = expected.firstIdentity ?? expected.messages[1];
  const matches = root ? sent.filter(row => row.root.paragraphId === root.paragraphId && row.root.durableId === root.durableId) : [];
  const thread = matches.length === 1 ? matches[0] : undefined;
  const actual = thread ? [thread.root, ...thread.replies] : [];
  if (!thread || !thread.supported || !first || actual.length !== expected.messages.length ||
      actual.some((message, index) => {
        const prior = expected.messages[index];
        return !message.supported || message.paragraphId !== prior?.paragraphId || message.durableId !== prior.durableId ||
          message.author !== prior.author || message.text !== prior.text;
      })) {
    return { differences: [{ code: "sent_conversation_mismatch", sent: expected.messages, returned: actual }], followUps: [] as WordCommentMessage[] };
  }
  return compareFollowUpThreads(sent, returned, { sentParentCommentId: thread.parentCommentId, quote: expected.quote,
    question: expected.question, firstReplyText: first.text, firstReplyAuthor: first.author, firstIdentity: first });
}

export function compareFollowUpThreads(
  sent: readonly WordCommentConversation[],
  returned: readonly WordCommentConversation[],
  expected: { sentParentCommentId: string; quote: string; question: string; firstReplyText: string; firstReplyAuthor: string;
    firstIdentity?: Pick<WordCommentMessage, "paragraphId" | "durableId"> },
) {
  const differences: FollowUpDifference[] = [];
  const sentMatches = sent.filter(row => row.parentCommentId === expected.sentParentCommentId);
  const sentRoot = sentMatches.length === 1 ? sentMatches[0] : undefined;
  if (!sentRoot || !sentRoot.supported || sentRoot.quote !== expected.quote || sentRoot.commentText !== expected.question ||
      !sentRoot.root.paragraphId || !sentRoot.root.durableId || !sentRoot.anchor) {
    differences.push({ code: "sent_thread_mismatch", sent: sentMatches, returned: null });
    return { differences, followUps: [] as WordCommentMessage[] };
  }
  const replies = sentRoot.replies.filter(row => row.text === expected.firstReplyText && row.author === expected.firstReplyAuthor &&
    (!expected.firstIdentity || row.paragraphId === expected.firstIdentity.paragraphId && row.durableId === expected.firstIdentity.durableId));
  if (replies.length !== 1 || !replies[0]?.supported || !replies[0].paragraphId || !replies[0].durableId) {
    differences.push({ code: "sent_formal_reply_ambiguous", sent: replies, returned: null });
    return { differences, sentRoot, followUps: [] as WordCommentMessage[] };
  }
  const firstSentReply = replies[0];
  const candidates = returned.filter(row => row.root.paragraphId === sentRoot.root.paragraphId && row.root.durableId === sentRoot.root.durableId);
  if (candidates.length !== 1 || !candidates[0]) {
    differences.push({ code: "returned_thread_ambiguous", sent: sentRoot, returned: candidates.length ? candidates : returned });
    return { differences, sentRoot, firstSentReply, followUps: [] as WordCommentMessage[] };
  }
  const returnedRoot = candidates[0];
  const before = sentRoot.anchor, after = returnedRoot.anchor;
  const sameAnchor = before.start === after?.start && before.end === after.end &&
    (before.paragraphId && after.paragraphId ? before.paragraphId === after.paragraphId : before.paragraph === after.paragraph);
  if (!returnedRoot.supported || returnedRoot.quote !== sentRoot.quote || returnedRoot.commentText !== sentRoot.commentText ||
      returnedRoot.root.author !== sentRoot.root.author || !sameAnchor) {
    differences.push({ code: "returned_thread_changed", sent: sentRoot, returned: returnedRoot });
  }
  let previousPosition = -1;
  let firstReply: WordCommentMessage | undefined;
  const known = new Set<string>();
  for (const prior of sentRoot.replies) {
    const matches = returnedRoot.replies.filter(row => prior.paragraphId && prior.durableId &&
      row.paragraphId === prior.paragraphId && row.durableId === prior.durableId);
    const current = matches.length === 1 ? matches[0] : undefined;
    const position = current ? returnedRoot.replies.indexOf(current) : -1;
    if (!prior.supported || !current?.supported || current.text !== prior.text || current.author !== prior.author || position <= previousPosition) {
      differences.push({ code: "existing_reply_changed_or_ambiguous", sent: prior, returned: matches });
    } else {
      previousPosition = position;
      known.add(current.durableId);
      if (prior === firstSentReply) firstReply = current;
    }
  }
  const additions = returnedRoot.replies.filter(row => !known.has(row.durableId));
  // Word can renumber comment ids. A durable message already sent on a
  // different branch cannot become a new question by changing its parent.
  const elsewhere = sent.filter(thread => thread !== sentRoot).flatMap(thread => [thread.root, ...thread.replies]);
  const oldParagraphs = new Set(elsewhere.map(message => message.paragraphId));
  const oldDurables = new Set(elsewhere.map(message => message.durableId));
  for (const message of additions) {
    if (oldParagraphs.has(message.paragraphId) || oldDurables.has(message.durableId))
      differences.push({ code: "returned_reply_identity_ambiguous", sent: "different_thread", returned: message });
  }
  if (additions.some(row => returnedRoot.replies.indexOf(row) <= previousPosition)) {
    differences.push({ code: "reply_inserted_before_existing_conversation", sent: sentRoot.replies, returned: returnedRoot.replies });
  }
  const messages = [returnedRoot.root, ...returnedRoot.replies];
  if (new Set(messages.map(row => row.durableId)).size !== messages.length ||
      new Set(messages.map(row => row.paragraphId)).size !== messages.length ||
      returnedRoot.replies.some(row => !row.paragraphId || !row.durableId || !row.supported)) {
    differences.push({ code: "returned_reply_identity_ambiguous", sent: sentRoot.replies, returned: returnedRoot.replies });
  }
  return { differences, sentRoot, returnedRoot, firstSentReply, firstReply,
    followUps: differences.length ? [] : additions };
}
