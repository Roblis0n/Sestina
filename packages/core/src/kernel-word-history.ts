import { createHash } from "node:crypto";
import { agentFail, agentId, kernelBytesHash, kernelHash, kernelRecord, kernelSha } from "@sestina/research";
import type { KernelManuscripts } from "./kernel-manuscripts.js";
import type { KernelOpinions } from "./kernel-opinions.js";
import type { RevisionDeliveryProjection } from "./kernel-manuscript-handoff.js";
import type { WordReplyDeliverySelection } from "./kernel-word-reply-selection.js";
import { parseWordDiscussionThreads, type WordDiscussionThread } from "./kernel-word-thread-transfer.js";
import type { WordCommentMessage, WordCommentConversation } from "./word-comment-threads.js";
import { withMaterialVerificationMemo } from "./kernel-materials.js";
import { visibleWordDiscussions } from "./manuscript-tracked-return.js";
import { readWordBody } from "./word-manuscript-xml.js";

export interface WordEntry { projection: RevisionDeliveryProjection; wordReplySelection: WordReplyDeliverySelection }
export type StoredWord = ReturnType<KernelManuscripts["externalWordReplySource"]>;
export type WordManuscript = Pick<StoredWord["snapshot"]["baseline"], "manuscriptId" | "draftId" | "artifactId" | "revisionId" | "receiptId">;
type Dictionary = Record<string, unknown>;
export const wordHash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
export const wordIndexLimit = 2 * 1024 * 1024;
export const record = (value: unknown): Dictionary => {
  if (!value || typeof value !== "object" || Array.isArray(value)) agentFail("invalid_record");
  return value as Dictionary;
};
export const same = (a: unknown, b: unknown) => a !== undefined && b !== undefined && kernelHash(a) === kernelHash(b);

/** Recompute the displayed text and discussion tree from the original bytes
 * once per synchronous verification, including when several branches share
 * one source. Do not persist or hand off the temporary final-text view. */
export function visibleDiscussionSource(manuscripts: KernelManuscripts, stored: StoredWord) {
  return withMaterialVerificationMemo(manuscripts.db, manuscripts.projectId, "word-visible:" + stored.snapshot.snapshotId, () => {
    const { manuscriptId, draftId, artifactId, revisionId } = stored.snapshot.baseline;
    const source = manuscripts.exportProjection({ manuscriptId, draftId, artifactId, revisionId });
    const body = readWordBody(stored.rawBytes, source);
    if (body.snapshot.rawDigest !== stored.snapshot.rawDigest) agentFail("source_changed");
    return { edition: body.properties.edition, rows: visibleWordDiscussions(body) };
  });
}

// The active manuscript can change after a reply is sent. Its live review indicators
// are not part of the frozen claim. Keep every binding, association and receipt exact.
function frozenWordHistory(item: Dictionary) {
  if (!Array.isArray(item.messages)) return item;
  const messages = item.messages.map(record).map(message => {
    if (message.formalReply === undefined) return message;
    const reply = record(message.formalReply);
    if (!Array.isArray(reply.authorClaimBindings)) return message;
    const authorClaimBindings = reply.authorClaimBindings.map(record).map(claim => {
      const { status, reasons, sourceNewer, ...frozen } = claim;
      if ((status !== "current" && status !== "needs_review" && status !== "historical") ||
          typeof sourceNewer !== "boolean" || !Array.isArray(reasons) || reasons.length > 64 ||
          !reasons.every(reason => typeof reason === "string" && /^[a-z_]{1,128}$/.test(reason))) return claim;
      return { ...frozen, status: "current", reasons: [], sourceNewer: false };
    });
    return { ...message, formalReply: { ...reply, authorClaimBindings } };
  });
  return { ...item, messages };
}
export function sameWordHistory(verified: Dictionary, saved: Dictionary) {
  return same(verified, saved) || same(frozenWordHistory(verified), frozenWordHistory(saved));
}

export function wordManuscript(value: unknown): WordManuscript {
  const row = record(value);
  const { manuscriptId, draftId, artifactId, revisionId, receiptId } = row;
  agentId(manuscriptId); agentId(draftId); agentId(artifactId); agentId(revisionId); agentId(receiptId);
  return { manuscriptId, draftId, artifactId, revisionId, receiptId };
}

/** A joint delivery has no single source or selected reply. Its ordered
 * branches must reproduce the user's selection, including confirmations. */
function discussionSelection(index: Dictionary, word: Dictionary, rows: Dictionary[]) {
  const request = kernelRecord(record(index.selection).wordReplies, ["mode", "author", "threads"]);
  const selected = parseWordDiscussionThreads(request.threads);
  if (index.schemaVersion !== "2.1.0" || index.wordThreadTransfer !== word || request.mode !== "selected_manuscript" ||
      word.mode !== request.mode || typeof request.author !== "string" || request.author.trim() !== word.author ||
      !same(selected, word.threads) || rows.length !== selected.length || word.source !== undefined ||
      ["sourceCandidateId", "indexCandidateId", "indexDigest", "historyId", "replyRevisionId", "relocations"].some(key => word[key] !== undefined))
    agentFail("relation_mismatch");
  const paragraphs = new Set<string>(), ids = new Set<string>(), parents = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const branch = selected[i] ?? agentFail("relation_mismatch"), source = record(row.source);
    agentId(source.snapshotCandidateId); agentId(source.revisionId); kernelSha(source.digest);
    if (row.itemId !== branch.itemId || row.replyRevisionId !== branch.replyRevisionId ||
        row.appendReply !== !branch.sourceCandidateId || branch.sourceCandidateId && branch.sourceCandidateId !== source.snapshotCandidateId ||
        typeof row.parentCommentId !== "string" || parents.has(row.parentCommentId) || !Array.isArray(row.messages) ||
        row.messages.length < 2) agentFail("relation_mismatch");
    parents.add(row.parentCommentId);
    for (const { paragraphId, durableId } of row.messages.map(record)) {
      if (typeof paragraphId !== "string" || typeof durableId !== "string" || !/^[0-9A-F]{8}$/u.test(paragraphId) ||
          !/^[0-9A-F]{8}$/u.test(durableId) || paragraphs.has(paragraphId) || ids.has(durableId)) agentFail("relation_mismatch");
      paragraphs.add(paragraphId); ids.add(durableId);
    }
  }
  return selected;
}

/** The annotated file can have a different baseline from the ordinary manuscript. */
export function wordEnvelope(value: unknown, projectId: string) {
  const index = record(value), v2 = index.schemaVersion === "2.0.0" || index.schemaVersion === "2.1.0";
  if (index.format !== "sestina-revision-delivery" || (!v2 && index.schemaVersion !== "1.0.0") ||
      Buffer.byteLength(JSON.stringify(index)) > wordIndexLimit || (index.wordReplies === undefined) === (index.wordThreadTransfer === undefined) ||
      (v2 || index.projectId !== undefined) && index.projectId !== projectId) agentFail("invalid_record");
  const transferred = index.wordThreadTransfer !== undefined;
  const word = record(transferred ? index.wordThreadTransfer : index.wordReplies);
  if (typeof word.path !== "string" || !word.path.endsWith(".docx") || /[\\/]/.test(word.path) || Array.from(word.path).some(char => char.charCodeAt(0) < 32) ||
      !Array.isArray(word.items) || !word.items.length || word.items.length > 128 ||
      !Array.isArray(index.files) || !index.files.length || index.files.length > 2048) agentFail("invalid_record");
  const files = index.files.map(record).filter(file => file.path === word.path);
  const file = files[0];
  if (files.length !== 1 || !file || typeof file.bytes !== "number" || !Number.isSafeInteger(file.bytes) || file.bytes <= 0) agentFail("relation_mismatch");
  const digest = file.digest; kernelSha(digest);
  const entries = v2 ? Array.isArray(index.entries) && index.entries.length && index.entries.length <= 128
    ? index.entries.map(record) : agentFail("invalid_record") : [index];
  const manuscript = wordManuscript(index.manuscript);
  const baseline = v2 ? wordManuscript(word.manuscript) : manuscript;
  if (baseline.manuscriptId !== manuscript.manuscriptId || baseline.artifactId !== manuscript.artifactId ||
      transferred && (!same(baseline, manuscript) || word.targetRevisionId !== manuscript.revisionId)) agentFail("relation_mismatch");
  const items = word.items.map(record);
  let threads: WordDiscussionThread[] | undefined;
  if (word.threads !== undefined || v2 && index.selection !== undefined && record(record(index.selection).wordReplies).threads !== undefined)
    threads = discussionSelection(index, word, items);
  const rows = items.map(row => {
    agentId(row.itemId); agentId(row.responseId); agentId(row.replyRevisionId);
    const matches = entries.filter(entry => record(entry.replies).revisionId === row.replyRevisionId);
    const entry = matches[0];
    if (matches.length !== 1 || !entry) agentFail("relation_mismatch");
    const candidateId = entry.roundCandidateId;
    agentId(candidateId);
    const originalItemId = v2 ? row.originalItemId : row.followUp ? record(record(row.followUp).reference).originalItemId : row.itemId;
    agentId(originalItemId);
    return { row, entry, candidateId, originalItemId };
  });
  if (new Set(rows.map(row => row.originalItemId)).size !== rows.length) agentFail("relation_mismatch");
  return { index, v2, word, transferred, rows, manuscript, baseline, digest, bytes: file.bytes, name: word.path, threads };
}
export type WordEnvelope = ReturnType<typeof wordEnvelope>;

export function wordIndexCandidate(manuscripts: KernelManuscripts, indexCandidateId: unknown, indexDigest: unknown, sentCandidateId: unknown) {
  agentId(indexCandidateId); kernelSha(indexDigest); agentId(sentCandidateId);
  const material = manuscripts.materials.candidate(indexCandidateId).material;
  if (material.derivedFromCandidateIds?.length !== 1 || material.derivedFromCandidateIds[0] !== sentCandidateId) agentFail("relation_mismatch");
  if (material.parsed.bytes > wordIndexLimit || material.parsed.digest !== indexDigest) agentFail("source_changed");
  const text = manuscripts.materials.blob(material.parsed.digest, material.parsed.bytes).toString("utf8");
  if (kernelBytesHash(text) !== indexDigest) agentFail("source_changed");
  try { return record(JSON.parse(text)); } catch { return agentFail("invalid_record"); }
}

export function wordEntry(opinions: KernelOpinions, envelope: WordEnvelope, row: WordEnvelope["rows"][number]): WordEntry {
  const { entry, candidateId } = row;
  const { manuscriptId, draftId, artifactId, revisionId } = envelope.manuscript;
  const delivery = opinions.deliverySelection({ manuscriptId, draftId, artifactId, revisionId, replies: entry.replies, matrix: entry.matrix, reportIds: [] });
  if (delivery.roundCandidateId !== candidateId || delivery.replyDigest !== entry.replyDigest || delivery.matrixDigest !== entry.matrixDigest ||
      entry.replyDraftCandidateId !== undefined && entry.replyDraftCandidateId !== delivery.replyDraftCandidateId ||
      entry.matrixDraftCandidateId !== undefined && entry.matrixDraftCandidateId !== delivery.matrixDraftCandidateId) agentFail("relation_mismatch");
  if (envelope.v2) {
    const selection = record(envelope.index.selection), request = record(selection.wordReplies);
    const claims = (rows: unknown) => Array.isArray(rows) ? rows.map(record).map(({ responseId, itemIds, binding }) =>
      ({ responseId, itemIds, binding })) : agentFail("invalid_record");
    if (request.mode !== envelope.word.mode || request.author !== undefined &&
        (typeof request.author !== "string" || request.author.trim() !== envelope.word.author) ||
        request.replyRevisionId !== undefined && request.replyRevisionId !== delivery.replies.revisionId ||
        request.sourceCandidateId !== envelope.word.sourceCandidateId || request.indexCandidateId !== envelope.word.indexCandidateId ||
        request.indexDigest !== envelope.word.indexDigest || !same(request.relocations ?? [], envelope.word.relocations ?? []) ||
        !same(entry.itemIds, delivery.itemIds) ||
        entry.replyText !== delivery.replyText || !same(entry.selectedItems, delivery.selectedItems) ||
        !same(entry.authorAssociations ?? [], delivery.authorAssociations ?? []) ||
        !same(claims(entry.authorClaimBindings ?? []), claims(delivery.authorClaimBindings ?? []))) agentFail("relation_mismatch");
  }
  return { projection: delivery, wordReplySelection: delivery.wordReplySelection };
}

export function wordMessage(message: WordCommentMessage) {
  return { commentId: message.commentId, paragraphId: message.paragraphId, durableId: message.durableId, author: message.author };
}
export function unboundMessage(message: WordCommentMessage) {
  if (!message.supported || !message.paragraphId || !message.durableId) agentFail("relation_mismatch");
  return { ...wordMessage(message), text: message.text };
}
export function formalMessage(message: WordCommentMessage, entry: WordEntry, itemId: string) {
  const { projection, wordReplySelection } = entry;
  const selected = wordReplySelection.items.filter(row => row.itemId === itemId);
  const response = selected[0]?.response;
  if (selected.length !== 1 || selected[0]?.responseCount !== 1 || response?.itemIds.length !== 1 ||
      response.itemIds[0] !== itemId || message.text !== response.text) agentFail("relation_mismatch");
  const claims = (projection.authorClaimBindings ?? []).filter(row => row.responseId === response.id);
  const formalReply = { itemId, roundCandidateId: projection.roundCandidateId, replies: projection.replies, matrix: projection.matrix,
    replyDigest: projection.replyDigest, matrixDigest: projection.matrixDigest, claimBindings: response.claimBindings, authorClaimBindings: claims,
    authorAssociations: (projection.authorAssociations ?? []).filter(row => row.itemId === itemId) };
  return { ...unboundMessage(message), replyRevisionId: projection.replies.revisionId, responseId: response.id, formalReply };
}

export type WordHistoryMessage = ReturnType<typeof unboundMessage> & Partial<ReturnType<typeof formalMessage>>;
export interface VerifiedSentThread {
  source: StoredWord;
  root: WordCommentConversation;
  messages: WordHistoryMessage[];
  originalQuote?: string;
}
export function carryMessages(thread: WordCommentConversation, prior: readonly WordHistoryMessage[] = []): WordHistoryMessage[] {
  const messages: WordHistoryMessage[] = [thread.root, ...thread.replies].map(unboundMessage);
  if (prior.length > messages.length) agentFail("relation_mismatch");
  for (const [position, old] of prior.entries()) {
    const current = messages[position] ?? agentFail("relation_mismatch");
    if (old.paragraphId !== current.paragraphId || old.durableId !== current.durableId ||
        old.text !== current.text || old.author !== current.author) agentFail("relation_mismatch");
    messages[position] = { ...old, commentId: current.commentId };
  }
  return messages;
}

export function deliveredMessages(thread: WordCommentConversation, entry: WordEntry, itemId: string,
  prior: readonly WordHistoryMessage[] = [], exact?: WordCommentMessage): WordHistoryMessage[] {
  const last = exact ?? thread.replies.at(-1);
  if (!last) agentFail("relation_mismatch");
  const messages = carryMessages(thread, prior);
  const position = messages.findIndex(row => row.durableId === last.durableId && row.paragraphId === last.paragraphId);
  if (position < 1 || position < prior.length || messages.some(row => row.formalReply?.itemId === itemId &&
      row.replyRevisionId === entry.projection.replies.revisionId)) agentFail("relation_mismatch");
  messages[position] = formalMessage(last, entry, itemId);
  return messages;
}
