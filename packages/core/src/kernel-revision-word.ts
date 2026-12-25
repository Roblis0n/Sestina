import { agentFail, agentId, kernelBytesHash, kernelHash, kernelRecord } from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import type { WordReplyPreview } from "./kernel-manuscript-handoff.js";
import type { KernelManuscripts } from "./kernel-manuscripts.js";
import { KernelOpinionDocx } from "./kernel-opinion-docx.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { KernelRevisionDeliveries } from "./kernel-revision-deliveries.js";
import { selectWordReplyDelivery, type WordReplyDeliveryItem } from "./kernel-word-reply-selection.js";
import { locateVerifiedThread, parseWordDiscussionThreads, parseWordThreadRelocations,
  type WordDiscussionThread, type WordThreadTransferItem, type WordThreadTransferPreview } from "./kernel-word-thread-transfer.js";
import { addWordCommentReplies, inspectWordCommentConversations, transferWordCommentThreads, type WordCommentConversation } from "./word-comment-threads.js";
import { carryMessages, deliveredMessages, record, same, sameWordHistory, visibleDiscussionSource, wordEntry, wordEnvelope, wordHash, wordIndexCandidate, wordManuscript, wordMessage,
  type StoredWord, type WordEntry, type WordEnvelope, type WordHistoryMessage, type VerifiedSentThread } from "./kernel-word-history.js";

const wordFilename = "带批注答复的研究稿件.docx", transferFilename = "所选稿件（含原批注）.docx";
type Target = ReturnType<KernelManuscripts["exportProjection"]>;
type Ready = Extract<WordReplyDeliveryItem, { status: "ready" }>;
type Transfer = Extract<WordThreadTransferItem, { status: "ready" }>;
interface Prepared { wordReplies?: WordReplyPreview; wordThreadTransfer?: WordThreadTransferPreview;
  complete?: (ordinaryDocx?: Uint8Array) => { name: string; bytes: Uint8Array; details: Record<string, unknown> } }

function sourceOfThread(threads: WordCommentConversation[], item: Ready) {
  const matches = threads.filter(row => row.parentCommentId === item.parentCommentId);
  const thread = matches[0];
  if (matches.length !== 1 || !thread?.supported || !thread.anchor || thread.quote !== item.quote ||
      thread.commentText !== item.commentText) agentFail("relation_mismatch");
  return thread;
}
function indexRequest(requested: Record<string, unknown>): {
  mode?: "selected_manuscript" | "append";
  sourceCandidateId?: string;
  indexCandidateId?: string;
  indexDigest?: unknown;
  relocations?: ReturnType<typeof parseWordThreadRelocations>;
} {
  const { mode, indexCandidateId, indexDigest, sourceCandidateId, relocations } = requested;
  if (relocations !== undefined && mode !== "selected_manuscript") agentFail("invalid_record");
  if (mode === undefined) {
    if (indexCandidateId !== undefined || indexDigest !== undefined || sourceCandidateId !== undefined) agentFail("invalid_record");
    return {};
  }
  if (mode !== "append" && mode !== "selected_manuscript") agentFail("invalid_record");
  agentId(sourceCandidateId); agentId(indexCandidateId);
  return { mode, sourceCandidateId, indexCandidateId, indexDigest,
    ...(relocations === undefined ? {} : { relocations: parseWordThreadRelocations(relocations) }) };
}

function plan(docx: KernelOpinionDocx, manuscripts: KernelManuscripts, target: Target, requested: Record<string, unknown>,
  entry: WordEntry, discussion?: WordDiscussionThread) {
  const { projection } = entry;
  const wordReplySelection = discussion ? { ...entry.wordReplySelection,
    items: entry.wordReplySelection.items.filter(row => row.itemId === discussion.itemId) } : entry.wordReplySelection;
  if (discussion && (discussion.replyRevisionId !== projection.replies.revisionId || wordReplySelection.items.length !== 1))
    agentFail("relation_mismatch");
  const request = !discussion ? indexRequest(requested) : discussion.sourceCandidateId
    ? indexRequest({ ...discussion, mode: "selected_manuscript" }) : { ...indexRequest({}), relocations: discussion.relocations };
  const transfer = request.mode === "selected_manuscript";
  const index = request.mode ? wordIndexCandidate(manuscripts, request.indexCandidateId, request.indexDigest, request.sourceCandidateId) : undefined;
  const envelope = index && wordEnvelope(index, docx.projectId);
  if (discussion?.historyId && envelope) {
    const history = new KernelRevisionDeliveries(docx.db, docx.projectId).history({
      manuscriptId: target.identity.manuscriptId, historyId: discussion.historyId,
    });
    if (history.selection.revisionId !== envelope.manuscript.revisionId ||
        history.files.find(file => file.path === envelope.name)?.digest !== envelope.digest ||
        history.files.find(file => file.path === "返修来源与版本索引.json")?.digest !== request.indexDigest)
      agentFail("relation_mismatch");
  }
  const value = transfer && !discussion ? envelope?.word.author : requested.author;
  if (typeof value !== "string" || !value.trim() || value.length > 128 || /[^\u0020-\u007e\u0080-\ufffd\u{10000}-\u{10ffff}]/u.test(value) || !value.isWellFormed())
    agentFail("word_reply_author_required");
  const author = value.trim();
  const previous = new Map<string, WordHistoryMessage[]>();
  const originalQuotes = new Map<string, string>();
  let visible: ReturnType<typeof visibleDiscussionSource>["rows"] | undefined;
  const inspectVisible = discussion && (!transfer || !wordReplySelection.items[0]?.comment?.followUp);
  const resolved = selectWordReplyDelivery(manuscripts, wordReplySelection, comment => {
    const link = comment.followUp ?? agentFail("relation_mismatch");
    const itemId = wordReplySelection.items.find(row => row.comment?.id === comment.id)?.itemId ?? agentFail("relation_mismatch");
    const history = docx.readFollowUp({ candidateId: projection.roundCandidateId, draftId: projection.replyDraftCandidateId, itemId });
    const returned = manuscripts.externalWordReplySource(history.returned.candidateId);
    const first = history.root.replies.filter(row => row.paragraphId === link.firstReplyParagraphId && row.durableId === link.firstReplyDurableId);
    const position = history.root.replies.findIndex(row => row.paragraphId === link.followUpParagraphId && row.durableId === link.followUpDurableId);
    if (first.length !== 1 || !first[0] || position < 0) agentFail("relation_mismatch");
    previous.set(comment.id, history.messages);
    originalQuotes.set(comment.id, history.original.quote);
    return { source: { snapshotCandidateId: history.returned.candidateId, name: history.returned.name, digest: history.returned.digest },
      bytes: returned.rawBytes, parentCommentId: history.root.parentCommentId, quote: history.root.quote, commentText: history.root.commentText,
      firstReply: { ...history.firstReply, author: first[0].author }, ...(history.priorRound ? { priorRound: history.priorRound } : {}),
      followUp: { commentId: history.followUp.commentId, text: history.followUp.text, author: history.followUp.author },
      reference: link, laterReplies: history.root.replies.slice(position + 1) };
  }, author, inspectVisible ? source => {
    visible = visibleDiscussionSource(manuscripts, source).rows;
    return visible.map(row => row.thread);
  } : undefined);
  const candidate = request.sourceCandidateId ?? resolved.source?.snapshotCandidateId;
  const stored = candidate && typeof candidate === "string" ? manuscripts.externalWordReplySource(candidate) : undefined;
  const source = stored && candidate ? { snapshotCandidateId: candidate, name: stored.snapshot.name, digest: stored.snapshot.rawDigest } : undefined;
  if (stored && (stored.snapshot.manuscriptId !== target.identity.manuscriptId || stored.snapshot.baseline.artifactId !== target.identity.artifactId))
    agentFail("relation_mismatch");
  const originalThreads = visible?.map(row => row.thread) ?? (resolved.bytes ? inspectWordCommentConversations(resolved.bytes) : []);
  const records = new Map<string, { originalItemId: string; messages: WordHistoryMessage[]; thread: WordCommentConversation; originalQuote: string }>();
  const transfers: WordThreadTransferItem[] = [];
  const items = resolved.items.map((item): WordReplyDeliveryItem => {
    const skip = (reason: "history_mismatch" | "already_delivered"): WordReplyDeliveryItem => {
      if (transfer || discussion) transfers.push({ itemId: item.itemId, status: "skipped", reason: "source_delivery_mismatch",
        ...(item.quote ? { quote: item.quote } : {}) });
      return { ...item, status: "skipped", reason };
    };
    if (item.status !== "ready") {
      if (transfer || discussion) skip("history_mismatch");
      return item;
    }
    const comment = wordReplySelection.items.find(row => row.itemId === item.itemId)?.comment;
    if (!stored || !source || !comment) return skip("history_mismatch");
    const originalItemId = comment.followUp?.originalItemId ?? item.itemId;
    let thread = sourceOfThread(originalThreads, item);
    let originalQuote = originalQuotes.get(comment.id) ?? thread.quote;
    let messages = carryMessages(thread, previous.get(comment.id));
    if (envelope) {
      const row = envelope.rows.find(row => row.originalItemId === originalItemId && row.candidateId === projection.roundCandidateId);
      if (row?.row.itemId !== item.itemId || transfer && row.row.replyRevisionId !== item.replyRevisionId)
        return skip("history_mismatch");
      const verified = docx.verifySentThread(envelope, row, source.snapshotCandidateId);
      const origin = verified.originalQuote ?? verified.root.quote;
      if ((verified.root.quote !== item.quote && origin !== item.quote && origin !== originalQuote) ||
          verified.root.commentText !== item.commentText ||
          verified.root.root.durableId !== thread.root.durableId || verified.root.root.paragraphId !== thread.root.paragraphId)
        return skip("history_mismatch");
      originalQuote = origin;
      carryMessages(verified.root, messages);
      thread = verified.root;
      messages = verified.messages;
    }
    if (!transfer && messages.some(message => message.formalReply?.itemId === item.itemId &&
        message.replyRevisionId === item.replyRevisionId)) return skip("already_delivered");
    if (transfer || discussion) {
      const anchor = !transfer && visible?.find(row => row.thread === thread)?.anchor;
      if (!transfer && discussion && !anchor)
        transfers.push({ itemId: item.itemId, status: "skipped", reason: "source_anchor_unverified", quote: thread.quote });
      else transfers.push(locateVerifiedThread(manuscripts, target, item.itemId, stored, thread,
        request.relocations?.find(row => row.itemId === item.itemId), discussion ? anchor ? { visible: anchor } : {} : undefined));
    }
    records.set(item.itemId, { originalItemId, messages, thread, originalQuote });
    return { ...item, parentCommentId: thread.parentCommentId, quote: thread.quote, messages };
  });
  if (request.relocations?.some(row => !records.has(row.itemId))) agentFail("relation_mismatch");
  rejectConflicts(transfers);
  const transferSource = (transfer || discussion) && source && stored ? { ...source, revisionId: stored.snapshot.baseline.revisionId,
    ...(index ? { indexProjectionDigest: kernelHash(index) } : {}) } : undefined;
  return { request, author, source, stored, items, records, transfers, transferSource, discussion, appendReply: !transfer };
}
type Plan = ReturnType<typeof plan>;

function rejectConflicts(items: WordThreadTransferItem[]) {
  const ready = items.filter(item => item.status === "ready");
  const owners = new Map<string, Transfer>(), collisions = new Set<Transfer>();
  for (const item of ready) for (const message of item.messages) {
    for (const id of ["p:" + message.paragraphId, "d:" + message.durableId]) {
      const previous = owners.get(id);
      if (previous) { collisions.add(previous); collisions.add(item); }
      owners.set(id, item);
    }
  }
  for (const [index, item] of items.entries()) {
    if (item.status !== "ready") continue;
    const overlaps = ready.some(other => other !== item && other.bookmark === item.bookmark &&
      other.start < item.end && item.start < other.end);
    if (!overlaps && !collisions.has(item)) continue;
    const { itemId, quote, relocationPreview, source, replyRevisionId, appendReply, replyText } = item;
    items[index] = { itemId, quote, status: "skipped", reason: overlaps ? "target_anchor_overlap" : "thread_identity_mismatch",
      ...(relocationPreview ? { relocationPreview } : {}), ...(source ? { source } : {}),
      ...(replyRevisionId ? { replyRevisionId, appendReply, replyText } : {}) };
  }
}

function transferredThread(conversations: WordCommentConversation[], result: Plan, item: Ready) {
  const prior = result.records.get(item.itemId)?.thread ?? agentFail("relation_mismatch");
  const matches = conversations.filter(row => row.root.paragraphId === prior.root.paragraphId && row.root.durableId === prior.root.durableId);
  if (matches.length !== 1 || !matches[0]) agentFail("word_reply_delivery_unavailable");
  return matches[0];
}

function indexedItem(result: Plan, item: Ready, entry: WordEntry, sent: WordCommentConversation, located?: Transfer) {
  const base = result.records.get(item.itemId) ?? agentFail("relation_mismatch");
  if (!sent.supported || !sent.anchor || sent.quote !== (located?.quote ?? base.thread.quote) || sent.commentText !== base.thread.commentText ||
      !located && !same(sent.anchor, base.thread.anchor) || located && (located.start !== sent.anchor.start || located.end !== sent.anchor.end) ||
      base.messages.length + Number(result.appendReply) !== sent.replies.length + 1) agentFail("relation_mismatch");
  const messages = result.appendReply ? deliveredMessages(sent, entry, item.itemId, base.messages) : carryMessages(sent, base.messages);
  const last = sent.replies.at(-1), newest = messages.at(-1);
  const expectedAuthor = result.appendReply ? result.author : base.messages.at(-1)?.author;
  if (!last || last.author !== expectedAuthor || newest?.replyRevisionId !== item.replyRevisionId || newest.responseId !== item.responseId)
    agentFail("relation_mismatch");
  const location = located ? { sectionId: located.sectionId, blockId: located.blockId, bookmark: located.bookmark,
    textDigest: located.textDigest, start: located.start, end: located.end } : {};
  const confirmation = result.request.relocations?.find(row => row.itemId === item.itemId);
  const prior = located?.relocationPreview;
  const relocation = confirmation && prior ? { confirmation, previous: { sectionId: prior.sectionId, blockId: prior.blockId,
    revisionId: prior.sourceRevisionId, start: prior.start, end: prior.end, quote: prior.quote,
    parentCommentId: base.thread.parentCommentId, paragraphId: base.thread.root.paragraphId, durableId: base.thread.root.durableId } } : undefined;
  return { itemId: item.itemId, originalItemId: base.originalItemId, parentCommentId: sent.parentCommentId,
    responseId: item.responseId, replyRevisionId: item.replyRevisionId, wordMessage: wordMessage(last),
    quote: sent.quote, anchor: sent.anchor, ...location, ...(relocation ? { relocation } : {}), messages,
    ...(result.discussion ? { source: result.transferSource, appendReply: result.appendReply } : {}) };
}

function prepareDiscussions(docx: KernelOpinionDocx, manuscripts: KernelManuscripts, target: Target,
  input: unknown, entries: WordEntry[]): Prepared {
  const request = kernelRecord(input, ["mode", "author", "threads"]);
  if (request.mode !== "selected_manuscript") agentFail("invalid_record");
  const threads = parseWordDiscussionThreads(request.threads);
  const ready: { entry: WordEntry; result: Plan; item: Ready; location: Transfer }[] = [];
  const items = threads.map((discussion): WordThreadTransferItem => {
    const { replyRevisionId } = discussion;
    const matches = entries.filter(row => row.projection.replies.revisionId === replyRevisionId);
    const entry = matches[0];
    if (matches.length !== 1 || !entry) agentFail("relation_mismatch");
    const result = plan(docx, manuscripts, target, request, entry, discussion);
    const item = result.items[0], location = result.transfers[0];
    if (!item || !location) agentFail("relation_mismatch");
    if (item.status === "ready" && location.status === "ready") ready.push({ entry, result, item, location });
    return { ...location, replyRevisionId, appendReply: result.appendReply,
      ...(result.transferSource ? { source: result.transferSource } : {}), ...(item.replyText ? { replyText: item.replyText } : {}) };
  });
  rejectConflicts(items);
  const targetRevisionId = target.identity.revisionId;
  const prepared: Prepared = { wordThreadTransfer: { targetRevisionId, items } };
  if (ready.length !== items.length || items.some(row => row.status !== "ready")) return prepared;
  const author = ready[0]?.result.author ?? agentFail("word_reply_author_required");
  prepared.complete = ordinaryDocx => {
    const ordinary = ordinaryDocx ?? agentFail("revision_delivery_documents_required");
    const carried = transferWordCommentThreads(ordinary, ready.map(row => row.location));
    const prior = inspectWordCommentConversations(carried);
    // A transfer reassigns numeric comment ids in *document* order. Resolve
    // parents from their stable identity before appending any new answer.
    const additions = ready.flatMap(({ result, item, location }) => {
      if (!result.appendReply) return [];
      const { parentCommentId } = transferredThread(prior, result, item);
      return [{ parentCommentId, quote: location.quote, commentText: item.commentText, replyText: item.replyText, author }];
    });
    const bytes = additions.length ? addWordCommentReplies(carried, additions) : carried;
    const actual = additions.length ? inspectWordCommentConversations(bytes) : prior;
    if (actual.length !== ready.length) agentFail("relation_mismatch");
    const rows = ready.map(({ result, item, entry, location }) =>
      indexedItem(result, item, entry, transferredThread(actual, result, item), location));
    return { name: transferFilename, bytes, details: { wordThreadTransfer: {
      mode: request.mode, author, threads, path: transferFilename, manuscript: wordManuscript(target.identity),
      targetRevisionId, ordinaryDocxDigest: wordHash(ordinary), items: rows,
    } } };
  };
  return prepared;
}

export function prepareRevisionWord(db: StorageDatabase, projectId: string, manuscripts: KernelManuscripts,
  target: Target, input: unknown, entries: WordEntry[]): Prepared {
  if (input === undefined) return {};
  if (input && typeof input === "object" && "threads" in input)
    return prepareDiscussions(new KernelOpinionDocx(db, projectId), manuscripts, target, input, entries);
  const request = kernelRecord(input, ["author", "mode", "sourceCandidateId", "indexCandidateId", "indexDigest", "replyRevisionId", "historyId", "relocations"]);
  const selected = entries.filter(row => request.replyRevisionId === undefined || row.projection.replies.revisionId === request.replyRevisionId);
  const entry = selected[0];
  if (!entry || selected.length !== 1) agentFail("relation_mismatch");
  const result = plan(new KernelOpinionDocx(db, projectId), manuscripts, target, request, entry);
  const { author, items, source, stored, transferSource, transfers } = result;
  const transfer = result.request.mode === "selected_manuscript";
  const prepared: Prepared = transfer && transferSource ? {
    wordThreadTransfer: { targetRevisionId: target.identity.revisionId, source: transferSource, items: transfers },
  } : { wordReplies: { author, items, ...(source ? { source } : {}) } };
  const targets = items.filter(item => item.status === "ready");
  if (!stored || !targets.length || !source || result.request.mode && targets.length !== items.length) return prepared;
  const locations = transfers.filter(row => row.status === "ready");
  if (transfer && locations.length !== items.length) return prepared;
  prepared.complete = ordinaryDocx => {
    const ordinary = transfer ? ordinaryDocx ?? agentFail("revision_delivery_documents_required") : undefined;
    const bytes = ordinary ? transferWordCommentThreads(ordinary, locations)
      : addWordCommentReplies(stored.rawBytes, targets.map(({ parentCommentId, quote, commentText, replyText }) =>
        ({ parentCommentId, quote, commentText, replyText, author })));
    const conversations = inspectWordCommentConversations(bytes);
    const rows = targets.map(item => indexedItem(result, item, entry, transferredThread(conversations, result, item),
      locations.find(row => row.itemId === item.itemId)));
    const name = transfer ? transferFilename : wordFilename;
    const details = { author, path: name, source: transferSource ?? source, manuscript: wordManuscript(transfer ? target.identity : stored.snapshot.baseline),
      ...result.request, items: rows };
    return { name, bytes, details: ordinary ? { wordThreadTransfer: { ...details, targetRevisionId: target.identity.revisionId,
      ordinaryDocxDigest: wordHash(ordinary) } } : { wordReplies: details } };
  };
  return prepared;
}

/** Rebuild the exact parent branch and the adopted response from the local project, never from the display strings in the index. */
export function verifyRevisionSent(docx: KernelOpinionDocx, manuscripts: KernelManuscripts, envelope: WordEnvelope,
  row: WordEnvelope["rows"][number], sent: StoredWord): VerifiedSentThread {
  const { word, manuscript, transferred } = envelope;
  const { manuscriptId, draftId, artifactId, revisionId } = manuscript;
  const target = manuscripts.exportProjection({ manuscriptId, draftId, artifactId, revisionId });
  if (!same(wordManuscript(target.identity), manuscript) || transferred !== (word.mode === "selected_manuscript")) agentFail("relation_mismatch");
  const entry = wordEntry(new KernelOpinions(docx.db, docx.projectId), envelope, row);
  const discussion = envelope.threads?.find(thread => thread.itemId === row.row.itemId);
  if (envelope.threads && !discussion) agentFail("relation_mismatch");
  const result = plan(docx, manuscripts, target, word, entry, discussion);
  const item = result.items.find(item => item.itemId === row.row.itemId);
  if (!result.stored || result.author !== word.author || !same(discussion ? row.row.source : word.source, result.transferSource ?? result.source) ||
      !same(envelope.baseline, wordManuscript(transferred ? target.identity : result.stored.snapshot.baseline)) ||
      item?.status !== "ready") agentFail("relation_mismatch");
  const location = result.transfers.find(item => item.itemId === row.row.itemId);
  const visible = discussion ? visibleDiscussionSource(manuscripts, sent) : undefined;
  const conversations = visible?.rows.map(item => item.thread) ?? inspectWordCommentConversations(sent.rawBytes);
  if (visible && (visible.edition !== undefined || conversations.length !== envelope.rows.length)) agentFail("relation_mismatch");
  const root = sourceOfThread(conversations, { ...item, parentCommentId: String(row.row.parentCommentId),
    quote: location?.status === "ready" ? location.quote : item.quote });
  if (transferred) {
    if (location?.status !== "ready") agentFail("relation_mismatch");
    if (visible) {
      const actual = visible.rows.find(item => item.thread === root)?.anchor;
      if (!actual || actual.hasRevisions || actual.bookmark !== location.bookmark ||
          kernelBytesHash(actual.visibleText) !== location.textDigest) agentFail("relation_mismatch");
    }
    const range = sent.snapshot.comments.filter(comment => comment.commentId === root.parentCommentId);
    const anchor = range[0]?.sourceRange;
    if (range.length !== 1 || anchor?.coordinateSpace !== "anchored_node" || anchor.bookmark !== location.bookmark ||
        anchor.start !== location.start || anchor.end !== location.end) agentFail("relation_mismatch");
    const ordinary = (envelope.index.files as unknown[]).map(record).filter(file => file.path === "研究稿件.docx");
    if (ordinary.length !== 1 || ordinary[0]?.digest !== word.ordinaryDocxDigest) agentFail("relation_mismatch");
  }
  const canonical = indexedItem(result, item, entry, root, location?.status === "ready" ? location : undefined);
  if (!sameWordHistory(canonical, row.row)) agentFail("relation_mismatch");
  const originalQuote = result.records.get(item.itemId)?.originalQuote;
  return { source: sent, root, messages: canonical.messages, ...(originalQuote && originalQuote !== root.quote ? { originalQuote } : {}) };
}
