import { agentFail, agentId, kernelHash, kernelRecord, kernelSha, kernelText } from "@sestina/research";
import type { KernelManuscripts } from "./kernel-manuscripts.js";
import type { KernelOpinions } from "./kernel-opinions.js";
import type { WordReplyDeliveryResult } from "./kernel-word-reply-selection.js";
import { createManuscriptDocxReflowManifest, type ManuscriptExportProjection,
  type ManuscriptExportBlock, type ManuscriptExportInlineNode } from "./manuscript-document-export.js";
import { anchorBaseText } from "./manuscript-external-format.js";
import type { VisibleCommentAnchor } from "./manuscript-tracked-return.js";
import { rangeUnchanged } from "./opinion-version-impact.js";
import { inspectWordCommentConversations, type WordCommentMessage, type WordCommentTransfer } from "./word-comment-threads.js";

type StoredWord = ReturnType<KernelManuscripts["externalWordReplySource"]>;
type ReplyMaterial = Pick<ReturnType<KernelOpinions["deliverySelection"]>,
  "replies" | "matrix" | "replyDigest" | "matrixDigest" | "roundCandidateId">;
type TransferReason = "source_delivery_mismatch" | "thread_identity_mismatch" | "source_anchor_unverified" |
  "target_block_missing" | "target_quote_missing" | "target_quote_ambiguous" | "target_anchor_unsupported" | "target_anchor_overlap";

export interface WordThreadRelocation {
  itemId: string; sourceRevisionId: string; targetRevisionId: string; blockId: string;
  start: number; end: number; quote: string; confirmed: true; sourceDigest?: string;
}
export interface WordThreadRelocationPreview {
  sourceRevisionId: string; targetRevisionId: string; blockId: string; sectionId: string;
  priorText: string; targetText: string; start: number; end: number; quote: string; sourceDigest?: string;
}

export function parseWordThreadRelocations(input: unknown): WordThreadRelocation[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > 128) agentFail("invalid_record");
  const seen = new Set<string>();
  return input.map(value => {
    const { itemId, sourceRevisionId, targetRevisionId, blockId, start, end, quote, confirmed, sourceDigest } = kernelRecord(value,
      ["itemId", "sourceRevisionId", "targetRevisionId", "blockId", "start", "end", "quote", "confirmed", "sourceDigest"]);
    agentId(itemId); agentId(sourceRevisionId); agentId(targetRevisionId); agentId(blockId);
    if (sourceDigest !== undefined) kernelSha(sourceDigest);
    kernelText(quote, 65_536);
    if (confirmed !== true || seen.has(itemId) || typeof start !== "number" || typeof end !== "number" ||
        !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end - start !== quote.length ||
        !quote.isWellFormed() || /[\r\n\t]/u.test(quote) || !quote.trim()) agentFail("invalid_record");
    seen.add(itemId);
    return { itemId, sourceRevisionId, targetRevisionId, blockId, start, end, quote, confirmed,
      ...(sourceDigest === undefined ? {} : { sourceDigest }) };
  });
}

export interface WordDiscussionThread {
  itemId: string;
  replyRevisionId: string;
  sourceCandidateId?: string;
  indexCandidateId?: string;
  indexDigest?: string;
  historyId?: string;
  relocations?: WordThreadRelocation[];
}

/** Each row either carries a verified dispatch intact or adds one adopted
 * answer to that item's frozen original/return. A confirmation also pins
 * the exact document, since several returns can share a baseline. */
export function parseWordDiscussionThreads(input: unknown): WordDiscussionThread[] {
  if (!Array.isArray(input) || !input.length || input.length > 128) agentFail("invalid_record");
  const seen = new Set<string>();
  return input.map(value => {
    const { itemId, replyRevisionId, sourceCandidateId, indexCandidateId, indexDigest, historyId, relocations } = kernelRecord(value,
      ["itemId", "replyRevisionId", "sourceCandidateId", "indexCandidateId", "indexDigest", "historyId", "relocations"]);
    agentId(itemId); agentId(replyRevisionId);
    if (seen.has(itemId)) agentFail("invalid_record");
    seen.add(itemId);
    const result: WordDiscussionThread = { itemId, replyRevisionId };
    if (sourceCandidateId !== undefined || indexCandidateId !== undefined || indexDigest !== undefined || historyId !== undefined) {
      agentId(sourceCandidateId); agentId(indexCandidateId); kernelSha(indexDigest);
      result.sourceCandidateId = sourceCandidateId;
      result.indexCandidateId = indexCandidateId;
      result.indexDigest = indexDigest;
      if (historyId !== undefined) { agentId(historyId); result.historyId = historyId; }
    }
    if (relocations !== undefined) {
      const selected = parseWordThreadRelocations(relocations);
      if (selected.length !== 1 || selected[0]?.itemId !== itemId || !selected[0].sourceDigest) agentFail("relation_mismatch");
      result.relocations = selected;
    }
    return result;
  });
}

export interface WordDiscussionSource {
  snapshotCandidateId: string; name: string; digest: string; revisionId: string; indexProjectionDigest?: string;
}
export type WordThreadTransferItem = { relocationPreview?: WordThreadRelocationPreview; replyRevisionId?: string;
  appendReply?: boolean; source?: WordDiscussionSource; replyText?: string } & (
  | { itemId: string; status: "skipped"; reason: TransferReason; quote?: string }
  | (WordCommentTransfer & { itemId: string; status: "ready"; sectionId: string; blockId: string }));
export interface WordThreadTransferPreview {
  targetRevisionId: string;
  source?: WordDiscussionSource;
  items: WordThreadTransferItem[];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function sameMessage(left: WordCommentMessage, right?: WordCommentMessage) {
  return left.supported && right?.supported && left.paragraphId === right.paragraphId && left.durableId === right.durableId &&
    left.author === right.author && left.initials === right.initials && left.text === right.text &&
    left.date === right.date && left.externalState === right.externalState;
}

function touchesObject(block: ManuscriptExportBlock, nodeId: string, start: number, end: number) {
  const node = block.nodes[Number(/^n(\d+)$/u.exec(nodeId)?.[1])];
  if (node?.type !== "paragraph") return false;
  let position = 0;
  const visit = (child: ManuscriptExportInlineNode): boolean => {
    if (child.type === "emphasis" || child.type === "strong") return child.children.some(visit);
    const before = position;
    if (child.type === "text" || child.type === "code") position += child.text.length;
    if (child.type === "unsupported") position += child.raw.length;
    if (child.type === "break") position++;
    if (child.type !== "link") return false;
    position += child.displayText.length;
    return child.href.startsWith("sestina-object:") && start < position && before < end;
  };
  return node.children.some(visit);
}

export function locateWordThreadSelection(
  projection: ManuscriptExportProjection,
  location: { sectionId: string; blockId: string; nodeId: string; start: number; end: number; priorText: string; quote: string },
): Omit<WordCommentTransfer, "messages"> | TransferReason {
  const { sectionId, blockId, nodeId, priorText, quote, start, end } = location;
  const block = projection.sections.find(section => section.sectionId === sectionId)?.blocks.find(row => row.blockId === blockId);
  if (!block) return "target_block_missing";
  const anchors = createManuscriptDocxReflowManifest(projection).anchors.filter(anchor =>
    anchor.sectionId === sectionId && anchor.blockId === blockId && anchor.role === "author");
  const occurrences = anchors.flatMap(anchor => {
    const text = anchorBaseText(block, anchor.nodeId);
    if (!text) return [];
    const offset = text.indexOf(quote);
    if (offset < 0) return [];
    return [{ anchor, text, offset }, ...(text.includes(quote, offset + 1) ? [{ anchor, text, offset }] : [])];
  });
  if (!occurrences.length) return "target_quote_missing";
  if (occurrences.length !== 1 || !occurrences[0]) return "target_quote_ambiguous";
  const { anchor, text, offset } = occurrences[0];
  if (anchor.nodeId !== nodeId || anchor.nodeKind !== "paragraph" || /[\r\n\t]/u.test(text) ||
      touchesObject(block, nodeId, offset, offset + quote.length) || !rangeUnchanged(priorText, text, start, end)) return "target_anchor_unsupported";
  return { bookmark: anchor.bookmark, textDigest: anchor.textDigest, start: offset, end: offset + quote.length, quote };
}

export function previewWordThreadTransfer(
  manuscripts: KernelManuscripts,
  target: ManuscriptExportProjection,
  sourceCandidateId: unknown,
  deliveryIndex: unknown,
  delivery: ReplyMaterial,
  expected: WordReplyDeliveryResult,
): WordThreadTransferPreview {
  agentId(sourceCandidateId);
  const sent = manuscripts.externalWordReplySource(sourceCandidateId);
  const { snapshot } = sent, baseline = snapshot.baseline;
  const source = { snapshotCandidateId: sourceCandidateId, name: snapshot.name, digest: snapshot.rawDigest,
    revisionId: baseline.revisionId, indexProjectionDigest: kernelHash(deliveryIndex) };
  const result = (items: WordThreadTransferItem[]) => ({ targetRevisionId: target.identity.revisionId, source, items });
  const mismatch = () => result(expected.items.map(item => ({ itemId: item.itemId, status: "skipped",
    reason: "source_delivery_mismatch", ...(item.quote ? { quote: item.quote } : {}) })));
  const { manuscriptId, draftId, artifactId, revisionId, receiptId } = baseline;
  const index = record(deliveryIndex), indexWord = record(index.wordReplies);
  const indexedFiles = Array.isArray(index.files) ? index.files.map(record).filter(row => row.path === indexWord.path) : [];
  const indexedItems = Array.isArray(indexWord.items) ? indexWord.items.map(record) : [];
  if (!expected.source || !expected.bytes || !indexedItems.length ||
      manuscriptId !== target.identity.manuscriptId || artifactId !== target.identity.artifactId ||
      index.format !== "sestina-revision-delivery" || index.schemaVersion !== "1.0.0" ||
      kernelHash(record(index.manuscript)) !== kernelHash({ manuscriptId, draftId, artifactId, revisionId, receiptId }) ||
      kernelHash(record(index.replies)) !== kernelHash(delivery.replies) || kernelHash(record(index.matrix)) !== kernelHash(delivery.matrix) ||
      index.roundCandidateId !== delivery.roundCandidateId || index.replyDigest !== delivery.replyDigest || index.matrixDigest !== delivery.matrixDigest ||
      indexedFiles.length !== 1 || indexedFiles[0]?.digest !== source.digest || indexedFiles[0].bytes !== sent.rawBytes.length ||
      typeof indexWord.author !== "string" || !indexWord.author.trim()) return mismatch();
  const original = manuscripts.externalWordReplySource(expected.source.snapshotCandidateId);
  if (original.snapshot.rawDigest !== expected.source.digest ||
      original.snapshot.baseline.revisionId !== revisionId || original.snapshot.baseline.receiptId !== receiptId ||
      record(indexWord.source).snapshotCandidateId !== expected.source.snapshotCandidateId ||
      record(indexWord.source).digest !== expected.source.digest) return mismatch();
  let sentThreads: ReturnType<typeof inspectWordCommentConversations>, originalThreads: typeof sentThreads;
  try {
    sentThreads = inspectWordCommentConversations(sent.rawBytes);
    originalThreads = inspectWordCommentConversations(original.rawBytes);
  } catch { return mismatch(); }
  const sourceProjection = manuscripts.exportProjection({ manuscriptId, draftId, artifactId, revisionId });
  const sourceManifest = createManuscriptDocxReflowManifest(sourceProjection);
  const items = expected.items.map((item): WordThreadTransferItem => {
    const skip = (reason: TransferReason): WordThreadTransferItem => ({ itemId: item.itemId, status: "skipped", reason,
      ...(item.quote ? { quote: item.quote } : {}) });
    if (item.status !== "ready") return skip("source_delivery_mismatch");
    const rows = indexedItems.filter(row => row.itemId === item.itemId);
    const indexed = rows[0];
    if (rows.length !== 1 || indexed?.parentCommentId !== item.parentCommentId ||
        indexed.replyRevisionId !== item.replyRevisionId || indexed.responseId !== item.responseId) return skip("source_delivery_mismatch");
    const priorMatches = originalThreads.filter(thread => thread.parentCommentId === item.parentCommentId);
    const prior = priorMatches[0];
    if (priorMatches.length !== 1 || !prior?.supported || !prior.root.durableId || prior.quote !== item.quote || prior.commentText !== item.commentText)
      return skip("thread_identity_mismatch");
    if (item.followUp && (prior.root.paragraphId !== item.followUp.reference.rootParagraphId || prior.root.durableId !== item.followUp.reference.rootDurableId))
      return skip("thread_identity_mismatch");
    const candidates = sentThreads.filter(thread =>
      thread.root.paragraphId === prior.root.paragraphId && thread.root.durableId === prior.root.durableId);
    const thread = candidates[0], newest = thread?.replies.at(-1);
    if (candidates.length !== 1 || !thread?.supported || !sameMessage(prior.root, thread.root) || thread.quote !== prior.quote ||
        thread.replies.length !== prior.replies.length + 1 ||
        !prior.replies.every((message, i) => sameMessage(message, thread.replies[i])) ||
        !newest?.supported || !newest.durableId || newest.text !== item.replyText || newest.author !== indexWord.author)
      return skip("thread_identity_mismatch");
    const from = original.snapshot.comments.filter(row => row.commentId === prior.parentCommentId);
    const after = sent.snapshot.comments.filter(row => row.commentId === thread.parentCommentId);
    const sourceRange = from[0]?.sourceRange, sentRange = after[0]?.sourceRange;
    if (from.length !== 1 || after.length !== 1 || sourceRange?.coordinateSpace !== "anchored_node" || !sourceRange.bookmark ||
        sourceRange.start === null || sourceRange.end === null || kernelHash(sentRange) !== kernelHash(sourceRange) ||
        !prior.anchor || !thread.anchor || prior.anchor.start !== sourceRange.start || thread.anchor.start !== sourceRange.start ||
        prior.anchor.end !== sourceRange.end || thread.anchor.end !== sourceRange.end) return skip("source_anchor_unverified");
    // The generic Word import flags overlapping ranges. The thread reader verifies
    // that only replies to this root share its exact range.
    const sourceAnchor = sourceManifest.anchors.find(anchor => anchor.bookmark === sourceRange.bookmark);
    if (!sourceAnchor?.sectionId || !sourceAnchor.blockId || sourceAnchor.nodeKind !== "paragraph" || sourceAnchor.role !== "author")
      return skip("source_anchor_unverified");
    const { sectionId, blockId, nodeId } = sourceAnchor, { start, end } = sourceRange;
    for (const sourceBlocks of [original.snapshot.blocks, snapshot.blocks]) {
      const matches = sourceBlocks.filter(block => block.sectionId === sectionId && block.blockId === blockId);
      if (matches.length !== 1 || matches[0]?.anchorStatus !== "verified" || matches[0].baseText !== matches[0].externalText)
        return skip("source_anchor_unverified");
    }
    const sourceBlock = sourceProjection.sections.find(section => section.sectionId === sectionId)?.blocks.find(block => block.blockId === blockId);
    const priorText = sourceBlock && anchorBaseText(sourceBlock, nodeId);
    if (priorText?.slice(start, end) !== thread.quote || !priorText) return skip("source_anchor_unverified");
    const located = locateWordThreadSelection(target, { sectionId, blockId, nodeId, start, end, priorText, quote: thread.quote });
    if (typeof located === "string") return skip(located);
    return { ...located, itemId: item.itemId, sectionId, blockId, status: "ready", messages: [thread.root, ...thread.replies] };
  });
  const ready = items.filter(item => item.status === "ready");
  return result(items.map(item => item.status === "ready" && ready.some(other => other !== item &&
      other.bookmark === item.bookmark && other.start < item.end && item.start < other.end)
    ? { itemId: item.itemId, status: "skipped", reason: "target_anchor_overlap", quote: item.quote } : item));
}

export function wordThreadTransferAuthor(input: unknown) {
  const author = record(record(input).wordReplies).author;
  if (typeof author !== "string" || !author.trim() || author.length > 128 || /[^\u0020-\u007e\u0080-\ufffd\u{10000}-\u{10ffff}]/u.test(author) || !author.isWellFormed())
    agentFail("word_reply_author_required");
  return author;
}

/** Source receipts and all message identities have already been checked against the sent document. */
export function locateVerifiedThread(manuscripts: KernelManuscripts, target: ManuscriptExportProjection,
  itemId: string, source: StoredWord, thread: ReturnType<typeof inspectWordCommentConversations>[number],
  relocation?: WordThreadRelocation, discussion?: { visible?: VisibleCommentAnchor }): WordThreadTransferItem {
  const skip = (reason: TransferReason): WordThreadTransferItem => ({ itemId, status: "skipped", reason, quote: thread.quote });
  const { manuscriptId, draftId, artifactId, revisionId } = source.snapshot.baseline;
  if (manuscriptId !== target.identity.manuscriptId || artifactId !== target.identity.artifactId) return skip("source_delivery_mismatch");
  const comments = source.snapshot.comments.filter(row => row.commentId === thread.parentCommentId);
  const range = comments[0]?.sourceRange;
  if (comments.length !== 1 || range?.coordinateSpace !== "anchored_node" || !range.bookmark || range.start === null || range.end === null ||
      thread.anchor?.start !== range.start || thread.anchor.end !== range.end) return skip("source_anchor_unverified");
  const projection = manuscripts.exportProjection({ manuscriptId, draftId, artifactId, revisionId });
  const anchor = createManuscriptDocxReflowManifest(projection).anchors.find(row => row.bookmark === range.bookmark);
  if (!anchor?.sectionId || !anchor.blockId || anchor.nodeKind !== "paragraph" || anchor.role !== "author")
    return skip("source_anchor_unverified");
  const { sectionId, blockId, nodeId } = anchor, { start, end } = range;
  const blocks = source.snapshot.blocks.filter(row => row.sectionId === sectionId && row.blockId === blockId);
  const visible = discussion?.visible;
  if (visible ? visible.bookmark !== anchor.bookmark || visible.sectionId !== sectionId || visible.blockId !== blockId ||
      visible.nodeId !== nodeId || visible.start !== start || visible.end !== end :
      blocks.length !== 1 || blocks[0]?.anchorStatus !== "verified" || blocks[0].baseText !== blocks[0].externalText)
    return skip("source_anchor_unverified");
  const block = projection.sections.find(row => row.sectionId === sectionId)?.blocks.find(row => row.blockId === blockId);
  const baselineText = block && anchorBaseText(block, nodeId), priorText = visible?.visibleText ?? baselineText;
  if (!thread.supported || !baselineText || priorText?.slice(start, end) !== thread.quote || !priorText)
    return skip("source_anchor_unverified");
  const newBlock = target.sections.find(row => row.sectionId === sectionId)?.blocks.find(row => row.blockId === blockId);
  const newAnchor = createManuscriptDocxReflowManifest(target).anchors.find(row => row.sectionId === sectionId &&
    row.blockId === blockId && row.nodeId === nodeId && row.role === "author" && row.nodeKind === "paragraph");
  const targetText = newBlock && newAnchor && anchorBaseText(newBlock, nodeId);
  const relocationPreview = targetText && !/[\r\n\t]/u.test(targetText) ? {
    sourceRevisionId: revisionId, targetRevisionId: target.identity.revisionId, blockId, sectionId,
    priorText, targetText, start, end, quote: thread.quote, ...(discussion ? { sourceDigest: source.snapshot.rawDigest } : {}),
  } : undefined;
  if (relocation) {
    parseWordThreadRelocations([relocation]);
    if (!relocationPreview || !newAnchor || !newBlock || relocation.itemId !== itemId || relocation.blockId !== blockId ||
        relocation.sourceRevisionId !== revisionId || relocation.targetRevisionId !== target.identity.revisionId ||
        (discussion || relocation.sourceDigest !== undefined) && relocation.sourceDigest !== source.snapshot.rawDigest ||
        touchesObject(newBlock, nodeId, relocation.start, relocation.end) ||
        relocationPreview.targetText.slice(relocation.start, relocation.end) !== relocation.quote) agentFail("relation_mismatch");
    return { status: "ready", sectionId, blockId, itemId, bookmark: newAnchor.bookmark, textDigest: newAnchor.textDigest,
      start: relocation.start, end: relocation.end, quote: relocation.quote, relocationPreview, messages: [thread.root, ...thread.replies] };
  }
  // A return with different visible text cannot silently borrow its original
  // manuscript's coordinates, even when the same words still occur there.
  const located = priorText !== baselineText ? "target_anchor_unsupported" :
    locateWordThreadSelection(target, { sectionId, blockId, nodeId, start, end, priorText, quote: thread.quote });
  if (typeof located === "string") return { ...skip(located), ...(relocationPreview ? { relocationPreview } : {}) };
  return { ...located, itemId, sectionId, blockId, status: "ready", messages: [thread.root, ...thread.replies],
    ...(discussion && relocationPreview ? { relocationPreview } : {}) };
}
