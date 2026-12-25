import { createHash } from "node:crypto";
import { kernelHash, type OpinionComment, type OpinionDocxCommentOrigin, type OpinionResponse, type OpinionWordFollowUp } from "@sestina/research";
import type { KernelManuscripts } from "./kernel-manuscripts.js";
import { inspectWordCommentThreads, validXmlText } from "./word-comment-threads.js";

export interface WordReplyDeliverySelection {
  manuscriptId: string;
  replyRevisionId: string;
  items: {
    itemId: string;
    summary: string;
    comment?: OpinionComment;
    response?: OpinionResponse;
    responses?: OpinionResponse[];
    responseCount: number;
    calibrationStatus: OpinionResponse["status"] | "unavailable";
    opinionStatus: "unchanged" | "needs_review";
  }[];
}

export type WordReplySkipReason = "no_word_comment" | "reply_missing" | "ambiguous_reply" | "reply_text_unsupported" | "multiple_word_sources" |
  "shared_parent" | "source_unavailable" | "source_identity_mismatch" | "comment_not_found" |
  "comment_identity_mismatch" | "unsupported_comment" | "word_comment_mismatch" | "follow_up_unverifiable" | "follow_up_already_answered" |
  "already_delivered" | "history_mismatch";

/** Revalidated provenance of a follow-up in a frozen collaborator return. */
export interface WordFollowUpDeliverySource {
  source: { snapshotCandidateId: string; name: string; digest: string };
  bytes: Uint8Array;
  parentCommentId: string;
  quote: string;
  commentText: string;
  firstReply: { text: string; author: string; responseId?: string; revisionId?: string;
    claimBindings?: readonly unknown[]; authorClaimBindings?: readonly unknown[]; authorAssociations?: readonly unknown[] };
  priorRound?: { followUp: { text: string; author: string };
    secondReply: { text: string; revisionId: string; responseId: string } };
  followUp: { commentId: string; text: string; author: string };
  reference: OpinionWordFollowUp;
  laterReplies?: readonly { text: string; author: string }[];
}
type FollowUpContext = Pick<WordFollowUpDeliverySource, "firstReply" | "priorRound" | "followUp" | "reference">;

interface WordReplyItemBase {
  itemId: string;
  summary: string;
  replyRevisionId: string;
  calibrationStatus: OpinionResponse["status"] | "unavailable";
  opinionStatus: "unchanged" | "needs_review";
}
export type WordReplyDeliveryItem = WordReplyItemBase & (
  | { status: "ready"; parentCommentId: string; quote: string; commentText: string; replyText: string; responseId: string; followUp?: FollowUpContext;
      messages?: readonly { text: string; author: string; paragraphId: string; durableId: string; replyRevisionId?: string; responseId?: string }[] }
  | { status: "skipped"; reason: WordReplySkipReason; detailReasons?: string[]; parentCommentId?: string;
      quote?: string; commentText?: string; replyText?: string; responseId?: string }
);
export interface WordReplyDeliveryResult {
  source?: { snapshotCandidateId: string; name: string; digest: string };
  items: WordReplyDeliveryItem[];
  bytes?: Uint8Array;
}

export function indexWordFollowUpReply<
  Claim extends { responseId: string; binding: { referenceId: string } },
  Association extends { id: string; itemId: string },
>(followUp: FollowUpContext, reply: { itemId: string; responseId: string; replyRevisionId: string; replyText: string },
  claims: readonly Claim[], associations: readonly Association[],
  wordMessage?: { commentId: string; paragraphId: string; durableId: string; author: string }) {
  const authorClaimBindings = claims.filter(claim => claim.responseId === reply.responseId);
  const authorAssociations = associations.filter(association => association.itemId === reply.itemId &&
    authorClaimBindings.some(claim => claim.binding.referenceId === association.id));
  const secondReply = followUp.priorRound?.secondReply;
  return { ...followUp,
    secondReply: secondReply ? { responseId: secondReply.responseId, replyRevisionId: secondReply.revisionId }
      : { responseId: reply.responseId, replyRevisionId: reply.replyRevisionId },
    currentReply: { responseId: reply.responseId, replyRevisionId: reply.replyRevisionId, text: reply.replyText,
      ...(wordMessage ? { wordMessage } : {}), authorClaimBindings, authorAssociations } };
}

export function selectWordReplyDelivery(manuscripts: Pick<KernelManuscripts, "externalWordReplySource">, selection: WordReplyDeliverySelection,
  resolveFollowUp?: (comment: OpinionComment) => WordFollowUpDeliverySource, author?: string,
  inspectSource?: (source: ReturnType<KernelManuscripts["externalWordReplySource"]>) => ReturnType<typeof inspectWordCommentThreads>): WordReplyDeliveryResult {
  const sourceIdentities = new Set(selection.items.flatMap(item => item.comment?.docxOrigin
    ? [`${item.comment.docxOrigin.snapshotCandidateId}\0${item.comment.docxOrigin.fileDigest}`] : []));
  const origin = selection.items.find(item => item.comment?.docxOrigin)?.comment?.docxOrigin;
  let stored: ReturnType<KernelManuscripts["externalWordReplySource"]> | undefined;
  let inspection: ReturnType<typeof inspectWordCommentThreads> = [];
  let inspectionFailed = false;
  const followUpSources = new Map<string, WordFollowUpDeliverySource>();
  if (sourceIdentities.size === 1 && origin) {
    try {
      stored = manuscripts.externalWordReplySource(origin.snapshotCandidateId);
    } catch { stored = undefined; }
    if (stored) try { inspection = inspectSource ? inspectSource(stored) : inspectWordCommentThreads(stored.rawBytes); }
    catch { inspectionFailed = true; }
  }
  const items: WordReplyDeliveryItem[] = selection.items.map(item => {
    const comment = item.comment, word = comment?.docxOrigin, response = item.response;
    const base: WordReplyItemBase = { itemId: item.itemId, summary: item.summary, replyRevisionId: selection.replyRevisionId,
      calibrationStatus: item.calibrationStatus, opinionStatus: item.opinionStatus };
    const context = { ...(word ? { parentCommentId: word.commentId, quote: word.externalQuote } : {}),
      ...(comment ? { commentText: comment.text } : {}), ...(response ? { replyText: response.text, responseId: response.id } : {}) };
    const skip = (reason: WordReplySkipReason, detailReasons?: string[]): WordReplyDeliveryItem =>
      ({ ...base, ...context, status: "skipped", reason, ...(detailReasons?.length ? { detailReasons } : {}) });
    if (!word) return skip("no_word_comment");
    if (!item.responseCount || !response) return skip(item.responseCount > 1 ? "ambiguous_reply" : "reply_missing");
    if (item.responseCount !== 1 || response.itemIds.length !== 1 || response.itemIds[0] !== item.itemId || !response.text.trim()) return skip("ambiguous_reply");
    if (!validXmlText(response.text)) return skip("reply_text_unsupported");
    if (sourceIdentities.size !== 1) return skip("multiple_word_sources");
    const followUp = comment.followUp;
    if (followUp) {
      let resolved: WordFollowUpDeliverySource;
      try {
        if (!resolveFollowUp) return skip("follow_up_unverifiable");
        resolved = resolveFollowUp(comment);
      } catch { return skip("follow_up_unverifiable"); }
      if (kernelHash(resolved.reference) !== kernelHash(followUp) || resolved.source.snapshotCandidateId !== word.snapshotCandidateId ||
        resolved.source.digest !== word.fileDigest || resolved.source.snapshotCandidateId !== followUp.returnCandidateId ||
        resolved.source.digest !== followUp.returnedDigest || resolved.followUp.commentId !== word.commentId ||
        resolved.followUp.text !== comment.text || resolved.quote !== word.externalQuote || !resolved.parentCommentId ||
        !resolved.firstReply.text || !resolved.commentText ||
        createHash("sha256").update(resolved.bytes).digest("hex") !== resolved.source.digest) return skip("follow_up_unverifiable");
      if (author && resolved.laterReplies?.some(reply => reply.text === response.text && reply.author === author))
        return skip("follow_up_already_answered");
      followUpSources.set(item.itemId, resolved);
      return { ...base, status: "ready", parentCommentId: resolved.parentCommentId, quote: resolved.quote,
        commentText: resolved.commentText, replyText: response.text, responseId: response.id,
        followUp: { firstReply: resolved.firstReply, ...(resolved.priorRound ? { priorRound: resolved.priorRound } : {}),
          followUp: resolved.followUp, reference: resolved.reference } };
    }
    if (selection.items.filter(row => row.comment?.docxOrigin?.snapshotCandidateId === word.snapshotCandidateId &&
      row.comment.docxOrigin.commentId === word.commentId).length !== 1) return skip("shared_parent");
    if (!stored) return skip("source_unavailable");
    const snapshot = stored.snapshot;
    if (snapshot.fileFormat !== "docx" || snapshot.manuscriptId !== selection.manuscriptId || snapshot.snapshotId !== word.snapshotId ||
      snapshot.rawDigest !== word.fileDigest || snapshot.parserVersion !== word.parserVersion) return skip("source_identity_mismatch");
    const sourceComments = snapshot.comments.filter(row => row.commentId === word.commentId);
    const source = sourceComments[0];
    if (sourceComments.length !== 1 || !source) return skip("comment_not_found");
    const expected: OpinionDocxCommentOrigin = { kind: "docx_comment", snapshotCandidateId: word.snapshotCandidateId,
      snapshotId: snapshot.snapshotId, commentId: source.commentId, fileDigest: snapshot.rawDigest, parserVersion: snapshot.parserVersion,
      externalQuote: source.externalQuote, locator: source.locator, sourceRange: source.sourceRange, mapping: source.mapping,
      ...(source.reportedAuthor !== undefined ? { reportedAuthor: source.reportedAuthor } : {}),
      ...(source.reportedDate !== undefined ? { reportedDate: source.reportedDate } : {}), externalState: source.externalState };
    if (source.text !== comment.text || kernelHash(expected) !== kernelHash(word)) return skip("comment_identity_mismatch");
    if (inspectionFailed) return skip("unsupported_comment", ["thread_inspection_failed"]);
    const matches = inspection.filter(row => row.parentCommentId === word.commentId);
    const actual = matches[0];
    if (matches.length !== 1 || !actual) return skip("comment_not_found");
    if (!actual.supported) return skip("unsupported_comment", [...actual.reasons]);
    if (actual.quote !== word.externalQuote || actual.commentText !== comment.text) return skip("word_comment_mismatch");
    return { ...base, status: "ready", parentCommentId: word.commentId, quote: actual.quote, commentText: actual.commentText,
      replyText: response.text, responseId: response.id };
  });
  const parents = items.filter((item): item is Extract<WordReplyDeliveryItem, { status: "ready" }> => item.status === "ready");
  const duplicates = new Set(parents.filter(item => parents.some(other => other !== item && other.parentCommentId === item.parentCommentId)).map(item => item.parentCommentId));
  const uniqueItems: WordReplyDeliveryItem[] = items.map(item => item.status === "ready" && duplicates.has(item.parentCommentId)
    ? { ...item, status: "skipped", reason: "shared_parent" } : item);
  const firstReady = uniqueItems.find(item => item.status === "ready");
  if (!firstReady) return { items: uniqueItems };
  const followUpSource = followUpSources.get(firstReady.itemId);
  if (followUpSource) return { items: uniqueItems, source: followUpSource.source, bytes: followUpSource.bytes };
  if (!stored || !origin) return { items: uniqueItems };
  return { items: uniqueItems, source: { snapshotCandidateId: origin.snapshotCandidateId, name: stored.snapshot.name, digest: stored.snapshot.rawDigest }, bytes: stored.rawBytes };
}
