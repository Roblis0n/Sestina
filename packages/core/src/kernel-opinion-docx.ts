import { agentFail, agentId, kernelBytesHash, kernelHash, kernelRecord, kernelSha, type OpinionComment, type OpinionDocxCommentOrigin, type OpinionResponse, type OpinionWordThreadState } from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelManuscripts } from "./kernel-manuscripts.js";
import { KernelManuscriptCollaboration } from "./kernel-manuscript-collaboration.js";
import { withMaterialVerificationMemo, withMaterialVerificationScope } from "./kernel-materials.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { createManuscriptDocxReflowManifest } from "./manuscript-document-export.js";
import { anchorBaseText } from "./manuscript-external-format.js";
import { locateWordThreadSelection } from "./kernel-word-thread-transfer.js";
import { inspectWordCommentConversations, type WordCommentConversation, type WordCommentMessage } from "./word-comment-threads.js";
import { compareFollowUpThreads, compareTransferredFollowUpThreads } from "./word-follow-up-matching.js";
import { carryMessages, deliveredMessages, same, visibleDiscussionSource, wordEntry, wordEnvelope, wordHash, wordIndexLimit, wordManuscript, wordMessage,
  type VerifiedSentThread, type WordEnvelope, type WordHistoryMessage } from "./kernel-word-history.js";
import { verifyRevisionSent } from "./kernel-revision-word.js";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return agentFail("invalid_record");
  return value as Record<string, unknown>;
}

function identity(value: unknown) {
  const row = object(value);
  agentId(row.artifactId); agentId(row.revisionId); agentId(row.receiptId);
  return { artifactId: row.artifactId, revisionId: row.revisionId, receiptId: row.receiptId };
}

function followUpId(candidateId: string, itemId: string, rootId: string, messageId: string) {
  return `opn_comment_${kernelHash({ candidateId, itemId, rootId, messageId }).slice(0, 24)}`;
}

type Delivery = ReturnType<KernelOpinions["deliverySelection"]>;
export interface FollowUpHistory {
  roundCandidateId: string;
  deliveryIndexDigest?: string;
  messages: WordHistoryMessage[];
  original: { commentId: string; text: string; quote: string };
  firstReply: { responseId: string; revisionId: string; text: string; claimBindings: OpinionResponse["claimBindings"];
    authorClaimBindings: NonNullable<Delivery["authorClaimBindings"]>; authorAssociations: NonNullable<Delivery["authorAssociations"]> };
  manuscript: { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId: string };
  historyManuscript?: FollowUpHistory["manuscript"];
  priorRound?: { followUp: { text: string; author: string }; secondReply: { text: string; revisionId: string; responseId: string } };
  root: WordCommentConversation;
  followUp: WordCommentMessage;
  sent: { candidateId: string; digest: string; name: string };
  returned: { candidateId: string; digest: string; name: string };
}

/** A frozen file is an opinion source, never authority to adopt its body or resolve its comments. */
export class KernelOpinionDocx {
  constructor(readonly db: StorageDatabase, readonly projectId: string) {}
  private readonly verifying = new Set<string>();

  private opinionView(candidateId: string, draftId?: string) {
    const key = "opinion-word-view:" + kernelHash({ candidateId, draftId: draftId ?? null });
    return withMaterialVerificationMemo(this.db, this.projectId, key, () =>
      new KernelOpinions(this.db, this.projectId).read({ candidateId, ...(draftId ? { draftId } : {}) }));
  }

  async registerWordSource(deliveryIndex: unknown, bytes: Uint8Array) {
    const envelope = wordEnvelope(structuredClone(deliveryIndex), this.projectId);
    const text = JSON.stringify(envelope.index, null, 2), indexDigest = kernelBytesHash(text);
    if (Buffer.byteLength(text) > wordIndexLimit) agentFail("invalid_record");
    if (!(bytes instanceof Uint8Array) || bytes.byteLength !== envelope.bytes || wordHash(bytes) !== envelope.digest) agentFail("source_changed");
    const manuscripts = new KernelManuscripts(this.db, this.projectId);
    const { manuscriptId, draftId, receiptId } = envelope.baseline;
    const opinions = new KernelOpinions(this.db, this.projectId);
    withMaterialVerificationScope(this.db, this.projectId, () => {
      for (const row of envelope.rows) wordEntry(opinions, envelope, row);
    });
    const { snapshot } = await manuscripts.externalImport({ manuscriptId, baselineDraftId: draftId, baselineReceiptId: receiptId,
      format: "docx", name: envelope.name, requestId: "revision-sent:" + envelope.digest }, bytes);
    withMaterialVerificationScope(this.db, this.projectId, () => {
      for (const row of envelope.rows) this.verifySentThread(envelope, row, snapshot.candidateId);
    });
    const saved = await manuscripts.materials.intake({ requestId: "revision-word:" + indexDigest,
      mode: "text", name: "Word 返修来源与版本索引.json", text, derivedFromCandidateIds: [snapshot.candidateId] });
    return { sourceCandidateId: snapshot.candidateId, indexCandidateId: saved.id, indexDigest, deliveryIndex: envelope.index };
  }

  verifySentThread(envelope: WordEnvelope, row: WordEnvelope["rows"][number], sentCandidateId: string): VerifiedSentThread {
    const key = sentCandidateId + "\0" + row.originalItemId;
    if (this.verifying.has(key)) agentFail("relation_mismatch");
    this.verifying.add(key);
    try {
      const manuscripts = new KernelManuscripts(this.db, this.projectId);
      const source = manuscripts.externalWordReplySource(sentCandidateId);
      if (envelope.digest !== source.snapshot.rawDigest || envelope.bytes !== source.rawBytes.byteLength) agentFail("source_changed");
      if (!same(wordManuscript(source.snapshot.baseline), envelope.baseline)) agentFail("relation_mismatch");
      if (envelope.v2) return verifyRevisionSent(this, manuscripts, envelope, row, source);
      const draftId = row.entry.replyDraftCandidateId ?? this.opinionView(row.candidateId).draftId;
      agentId(draftId);
      const checked = this.compareWithinScope({ candidateId: row.candidateId, draftId, itemId: row.originalItemId,
        sentCandidateId, returnCandidateId: sentCandidateId, deliveryIndex: envelope.index });
      const root = checked.comparison.sentRoot;
      if (checked.comparison.differences.length || !root || !checked.projection.messages.length) agentFail("relation_mismatch");
      return { source, root, messages: checked.projection.messages };
    } finally { this.verifying.delete(key); }
  }

  preview(input: unknown) {
    const v = kernelRecord(input, ["candidateId"]); agentId(v.candidateId);
    const manuscripts = new KernelManuscripts(this.db, this.projectId), snapshot = manuscripts.externalRead({ candidateId: v.candidateId });
    if (snapshot.format !== "docx") agentFail("relation_mismatch");
    const { manuscriptId, draftId, artifactId, revisionId, receiptId } = snapshot.baseline;
    // The frozen bytes do not revive a baseline the researcher has forgotten.
    manuscripts.materials.read({ artifactId, revisionId });
    const manuscript = { manuscriptId, draftId, artifactId, revisionId, receiptId };
    const value = { candidateId: snapshot.candidateId, snapshotId: snapshot.snapshotId, fileDigest: snapshot.rawDigest,
      parserVersion: snapshot.parserVersion, manuscript, comments: snapshot.comments };
    // Import preserves this historical baseline. Current target confirmation is a separate author action.
    return { ...value, previewHash: kernelHash(value) };
  }

  async import(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "previewHash", "commentIds", "requestId"]);
    agentId(v.candidateId); agentId(v.requestId); kernelSha(v.previewHash);
    if (!Array.isArray(v.commentIds) || !v.commentIds.length || v.commentIds.length > 128 ||
      new Set(v.commentIds).size !== v.commentIds.length) agentFail("invalid_record");
    const preview = this.preview({ candidateId: v.candidateId });
    if (v.previewHash !== preview.previewHash) agentFail("revision_preview_changed");
    const selected = preview.comments.filter(comment => (v.commentIds as unknown[]).includes(comment.commentId));
    if (selected.length !== v.commentIds.length) agentFail("relation_mismatch");
    const opinions = new KernelOpinions(this.db, this.projectId);
    // Selection is a set scoped to this immutable snapshot and parser; a new UI request cannot duplicate it.
    const requestId = `docx-import:${kernelHash({ candidateId: preview.candidateId, snapshotId: preview.snapshotId,
      fileDigest: preview.fileDigest, parserVersion: preview.parserVersion, commentIds: selected.map(comment => comment.commentId).sort() })}`;
    const comments = selected.map(comment => {
      const { text, ...source } = comment;
      const docxOrigin: OpinionDocxCommentOrigin = { kind: "docx_comment", snapshotCandidateId: preview.candidateId,
        snapshotId: preview.snapshotId, fileDigest: preview.fileDigest, parserVersion: preview.parserVersion, ...source };
      return { sourceRef: null, text, start: 0, end: text.length, author: comment.reportedAuthor?.author ?? null,
        date: comment.reportedDate ?? null, docxOrigin };
    });
    const opened = await opinions.open({ requestId, manuscript: preview.manuscript, comments });
    // Opening the immutable root is idempotent; returning it must not reset later author work.
    return opinions.read({ candidateId: opened.roundCandidateId });
  }

  private compare(input: { candidateId: string; draftId: string; itemId: string; sentCandidateId: string; returnCandidateId: string; deliveryIndex: unknown }) {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.compareWithinScope(input));
  }

  private compareWithinScope(input: { candidateId: string; draftId: string; itemId: string; sentCandidateId: string; returnCandidateId: string; deliveryIndex: unknown }) {
    const { candidateId, draftId, itemId, sentCandidateId, returnCandidateId } = input;
    [candidateId, draftId, itemId, sentCandidateId, returnCandidateId].forEach(agentId);
    const index = object(input.deliveryIndex);
    if (index.schemaVersion === "2.0.0" || index.schemaVersion === "2.1.0") return this.compareRevision(input);
    if (index.wordThreadTransfer !== undefined) return this.compareTransferred(input);
    const indexManuscript = object(index.manuscript), word = object(index.wordReplies);
    if (Array.isArray(word.items) && word.items.some(raw => {
      const row = object(raw);
      const followUp = row.followUp && typeof row.followUp === "object" ? object(row.followUp) : {};
      const reference = followUp.reference && typeof followUp.reference === "object" ? object(followUp.reference) : {};
      return reference.originalItemId === itemId;
    })) return this.compareAnsweredFollowUp(input);
    if (index.format !== "sestina-revision-delivery" || index.schemaVersion !== "1.0.0" || typeof word.path !== "string" ||
        typeof word.author !== "string" || !Array.isArray(word.items) || !Array.isArray(index.files)) agentFail("invalid_record");
    const files = index.files.map(object).filter(file => file.path === word.path);
    if (files.length !== 1 || !files[0]) agentFail("relation_mismatch");
    const sentDigest = files[0].digest; kernelSha(sentDigest);
    const replies = identity(index.replies), matrix = identity(index.matrix);
    for (const key of ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId"]) agentId(indexManuscript[key]);
    const manuscripts = new KernelManuscripts(this.db, this.projectId), opinions = new KernelOpinions(this.db, this.projectId);
    const view = this.opinionView(candidateId, draftId);
    const originalItem = view.round.items.find(row => row.id === itemId);
    const original = view.round.comments.find(row => row.id === originalItem?.commentId);
    if (!originalItem || !original?.docxOrigin || original.followUp || !view.round.manuscript.structured) agentFail("relation_mismatch");
    const manuscript = { manuscriptId: String(indexManuscript.manuscriptId), draftId: String(indexManuscript.draftId),
      artifactId: String(indexManuscript.artifactId), revisionId: String(indexManuscript.revisionId), receiptId: String(indexManuscript.receiptId) };
    const binding = view.round.manuscript.structured;
    if (manuscript.manuscriptId !== binding.manuscriptId || manuscript.draftId !== binding.draftId ||
      manuscript.artifactId !== view.round.manuscript.artifactId || manuscript.revisionId !== view.round.manuscript.revisionId ||
      manuscript.receiptId !== binding.receiptId) agentFail("relation_mismatch");
    const sent = manuscripts.externalWordReplySource(sentCandidateId), returned = manuscripts.externalWordReplySource(returnCandidateId);
    for (const source of [sent, returned]) {
      const base = source.snapshot.baseline;
      if (base.manuscriptId !== manuscript.manuscriptId || base.draftId !== manuscript.draftId || base.artifactId !== manuscript.artifactId ||
          base.revisionId !== manuscript.revisionId || base.receiptId !== manuscript.receiptId) agentFail("relation_mismatch");
    }
    if (sent.snapshot.rawDigest !== sentDigest) agentFail("source_changed");
    const rows = word.items.map(object).filter(row => row.itemId === itemId);
    const source = object(word.source), indexed = rows[0];
    if (rows.length !== 1 || indexed?.parentCommentId !== original.docxOrigin.commentId ||
        indexed.replyRevisionId !== replies.revisionId || source.snapshotCandidateId !== original.docxOrigin.snapshotCandidateId ||
        source.digest !== original.docxOrigin.fileDigest) agentFail("relation_mismatch");
    const delivery = opinions.deliverySelection({ manuscriptId: manuscript.manuscriptId, draftId: manuscript.draftId,
      artifactId: manuscript.artifactId, revisionId: manuscript.revisionId, replies, matrix, reportIds: [] });
    if (delivery.roundCandidateId !== candidateId || index.roundCandidateId !== candidateId ||
        delivery.replyDigest !== index.replyDigest || delivery.matrixDigest !== index.matrixDigest) agentFail("relation_mismatch");
    const delivered = delivery.wordReplySelection.items.filter(row => row.itemId === itemId);
    const selected = delivered[0];
    if (delivered.length !== 1 || selected?.responseCount !== 1 || !selected.response ||
        selected.response.id !== indexed.responseId || selected.comment?.id !== original.id ||
        selected.comment.text !== original.text || kernelHash(selected.comment.docxOrigin) !== kernelHash(original.docxOrigin)) agentFail("relation_mismatch");
    const response = selected.response, parentCommentId = original.docxOrigin.commentId;
    const base = manuscripts.externalWordReplySource(original.docxOrigin.snapshotCandidateId);
    const originalRoot = inspectWordCommentConversations(base.rawBytes).find(row => row.parentCommentId === parentCommentId);
    const threads = inspectWordCommentConversations(sent.rawBytes);
    const sentRoot = threads.find(row => row.parentCommentId === parentCommentId);
    const latest = sentRoot?.replies.at(-1);
    if (!originalRoot?.supported || !sentRoot || !latest || !same(originalRoot.anchor, sentRoot.anchor) ||
        originalRoot.quote !== sentRoot.quote || originalRoot.commentText !== sentRoot.commentText ||
        originalRoot.replies.length + 1 !== sentRoot.replies.length || latest.text !== response.text || latest.author !== word.author ||
        indexed.wordMessage !== undefined && !same(indexed.wordMessage, wordMessage(latest))) agentFail("relation_mismatch");
    const history = deliveredMessages(sentRoot, { projection: delivery, wordReplySelection: delivery.wordReplySelection }, itemId,
      carryMessages(originalRoot), latest);
    const comparison = compareFollowUpThreads(threads, inspectWordCommentConversations(returned.rawBytes), {
      sentParentCommentId: original.docxOrigin.commentId, quote: original.docxOrigin.externalQuote, question: original.text,
      firstReplyText: response.text, firstReplyAuthor: word.author, firstIdentity: latest,
    });
    const messages = comparison.followUps.map(message => {
      const id = followUpId(candidateId, itemId, sentRoot.root.durableId, message.durableId);
      return { id, text: message.text, author: message.author, date: message.date,
        alreadyImported: view.round.comments.some(comment => comment.id === id), supported: message.supported };
    });
    const firstReply = { responseId: response.id, revisionId: replies.revisionId, text: response.text,
      claimBindings: response.claimBindings,
      authorClaimBindings: (delivery.authorClaimBindings ?? []).filter(row => row.responseId === response.id),
      authorAssociations: (delivery.authorAssociations ?? []).filter(row => row.itemId === itemId) };
    const projection = { candidateId, draftId, itemId, sentCandidateId, returnCandidateId, sentDigest,
      returnedDigest: returned.snapshot.rawDigest, manuscript, original: { commentId: original.id, text: original.text, quote: original.docxOrigin.externalQuote },
      firstReply, messages: history, externalState: { sent: comparison.sentRoot?.root.externalState ?? "unknown", returned: comparison.returnedRoot?.root.externalState ?? "unknown" },
      differences: comparison.differences, followUps: messages };
    return { projection: { ...projection, previewHash: kernelHash(projection) }, comparison, sent, returned, response, original, replies, delivery };
  }

  private compareAnsweredFollowUp(input: { candidateId: string; draftId: string; itemId: string; sentCandidateId: string; returnCandidateId: string; deliveryIndex: unknown }) {
    const { candidateId, draftId, itemId, sentCandidateId, returnCandidateId } = input;
    const index = object(input.deliveryIndex), word = object(index.wordReplies), indexedManuscript = object(index.manuscript);
    if (Buffer.byteLength(JSON.stringify(index), "utf8") > 512 * 1024 || index.format !== "sestina-revision-delivery" ||
        index.schemaVersion !== "1.0.0" || typeof word.path !== "string" || typeof word.author !== "string" ||
        !Array.isArray(word.items) || !Array.isArray(index.files)) agentFail("invalid_record");
    const indexedFiles = index.files.map(object).filter(row => row.path === word.path), indexedFile = indexedFiles[0];
    if (indexedFiles.length !== 1 || !indexedFile) agentFail("relation_mismatch");
    const sentDigest = indexedFile.digest; kernelSha(sentDigest);
    const replies = identity(index.replies), matrix = identity(index.matrix);
    for (const key of ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId"]) agentId(indexedManuscript[key]);
    const manuscript = { manuscriptId: String(indexedManuscript.manuscriptId), draftId: String(indexedManuscript.draftId),
      artifactId: String(indexedManuscript.artifactId), revisionId: String(indexedManuscript.revisionId), receiptId: String(indexedManuscript.receiptId) };
    const manuscripts = new KernelManuscripts(this.db, this.projectId), opinions = new KernelOpinions(this.db, this.projectId);
    const view = this.opinionView(candidateId, draftId), item = view.round.items.find(row => row.id === itemId);
    const original = view.round.comments.find(row => row.id === item?.commentId), structured = view.round.manuscript.structured;
    if (!original?.docxOrigin || original.followUp || manuscript.manuscriptId !== structured?.manuscriptId ||
        manuscript.artifactId !== view.round.manuscript.artifactId) agentFail("relation_mismatch");
    const entries = word.items.map(object).filter(row => {
      const followUp = row.followUp && typeof row.followUp === "object" ? object(row.followUp) : {};
      const reference = followUp.reference && typeof followUp.reference === "object" ? object(followUp.reference) : {};
      return reference.originalItemId === itemId && reference.originalCommentId === original.id;
    });
    const entry = entries[0];
    if (entries.length !== 1 || !entry) agentFail("relation_mismatch");
    const indexedFollowUp = object(entry.followUp), reference = object(indexedFollowUp.reference), indexedReply = object(indexedFollowUp.currentReply);
    const indexedMessage = object(indexedReply.wordMessage), indexedSource = object(word.source);
    const followUpItem = view.round.items.find(row => row.id === entry.itemId);
    const followUpComment = view.round.comments.find(row => row.id === followUpItem?.commentId);
    if (!followUpComment?.followUp || kernelHash(followUpComment.followUp) !== kernelHash(reference)) agentFail("relation_mismatch");
    const prior = this.readFollowUp({ candidateId, draftId, commentId: followUpComment.id });
    if (prior.returned.candidateId !== indexedSource.snapshotCandidateId || prior.returned.digest !== indexedSource.digest ||
        entry.parentCommentId !== prior.root.parentCommentId || entry.replyRevisionId !== replies.revisionId ||
        indexedReply.replyRevisionId !== replies.revisionId || indexedReply.responseId !== entry.responseId ||
        indexedMessage.author !== word.author || index.roundCandidateId !== candidateId) agentFail("relation_mismatch");
    const delivery = opinions.deliverySelection({ manuscriptId: manuscript.manuscriptId, draftId: manuscript.draftId,
      artifactId: manuscript.artifactId, revisionId: manuscript.revisionId, replies, matrix, reportIds: [] });
    if (delivery.roundCandidateId !== candidateId || delivery.replyDigest !== index.replyDigest || delivery.matrixDigest !== index.matrixDigest)
      agentFail("relation_mismatch");
    const selected = delivery.wordReplySelection.items.filter(row => row.itemId === followUpItem?.id), current = selected[0];
    if (selected.length !== 1 || current?.responseCount !== 1 || !current.response || current.response.id !== entry.responseId ||
        current.response.text !== indexedReply.text || current.comment?.id !== followUpComment.id ||
        kernelHash(current.comment.followUp) !== kernelHash(followUpComment.followUp)) agentFail("relation_mismatch");
    if (typeof indexedMessage.paragraphId !== "string" || !/^[0-9A-F]{8}$/.test(indexedMessage.paragraphId) ||
        typeof indexedMessage.durableId !== "string" || !/^[0-9A-F]{8}$/.test(indexedMessage.durableId)) agentFail("invalid_record");
    const previousMessages = [prior.root.root, ...prior.root.replies];
    if (previousMessages.at(-1)?.paragraphId !== prior.followUp.paragraphId ||
        previousMessages.at(-1)?.durableId !== prior.followUp.durableId) agentFail("relation_mismatch");
    const expected = { quote: original.docxOrigin.externalQuote, question: original.text,
      messages: [...previousMessages, { paragraphId: indexedMessage.paragraphId, durableId: indexedMessage.durableId,
        author: word.author, text: current.response.text }] };
    const sent = manuscripts.externalWordReplySource(sentCandidateId), returned = manuscripts.externalWordReplySource(returnCandidateId);
    for (const file of [sent, returned]) {
      const base = file.snapshot.baseline;
      if (base.manuscriptId !== manuscript.manuscriptId || base.draftId !== manuscript.draftId || base.artifactId !== manuscript.artifactId ||
          base.revisionId !== manuscript.revisionId || base.receiptId !== manuscript.receiptId) agentFail("relation_mismatch");
    }
    let comparison: ReturnType<typeof compareFollowUpThreads>;
    if (sent.snapshot.rawDigest !== sentDigest) {
      comparison = { differences: [{ code: "sent_file_digest_mismatch", sent: sentDigest, returned: sent.snapshot.rawDigest }], followUps: [] };
    } else {
      if (indexedFile.bytes !== sent.rawBytes.length) agentFail("relation_mismatch");
      comparison = compareTransferredFollowUpThreads(inspectWordCommentConversations(sent.rawBytes), inspectWordCommentConversations(returned.rawBytes), expected);
    }
    const sentRoot = comparison.sentRoot;
    const followUps = comparison.followUps.map(message => {
      if (!sentRoot) return agentFail("relation_mismatch");
      const id = followUpId(candidateId, itemId, sentRoot.root.durableId, message.durableId);
      return { id, text: message.text, author: message.author, date: message.date,
        alreadyImported: view.round.comments.some(comment => comment.id === id), supported: message.supported };
    });
    const externalState = { sent: comparison.sentRoot?.root.externalState ?? "unknown", returned: comparison.returnedRoot?.root.externalState ?? "unknown" };
    const stateId = sentRoot ? `opn_word_state_${kernelHash({ candidateId, itemId, root: sentRoot.root.durableId,
      sentDigest, returnedDigest: returned.snapshot.rawDigest }).slice(0, 32)}` : undefined;
    const stateRecord = stateId && externalState.sent !== "unknown" && externalState.returned !== "unknown" &&
      externalState.sent !== externalState.returned && !comparison.differences.length
      ? { id: stateId, alreadyRecorded: (view.round.wordThreadStates ?? []).some(row => row.id === stateId),
        sentReply: { responseId: current.response.id, revisionId: replies.revisionId, text: current.response.text, author: word.author } }
      : undefined;
    const projection = { candidateId, draftId, itemId, sentCandidateId, returnCandidateId, sentDigest,
      returnedDigest: returned.snapshot.rawDigest, manuscript,
      original: { commentId: original.id, text: original.text, quote: original.docxOrigin.externalQuote }, firstReply: prior.firstReply,
      messages: sentRoot ? deliveredMessages(sentRoot, { projection: delivery, wordReplySelection: delivery.wordReplySelection }, String(entry.itemId), prior.messages) : [],
      ...(prior.priorRound ? { priorRound: prior.priorRound } : {}),
      latestRound: { followUp: { text: prior.followUp.text, author: prior.followUp.author },
        thirdReply: { responseId: current.response.id, revisionId: replies.revisionId, text: current.response.text, author: word.author } },
      externalState, differences: comparison.differences, followUps,
      ...(stateRecord ? { stateRecord } : {}) };
    const firstReplies = { artifactId: followUpComment.followUp.replyArtifactId, revisionId: followUpComment.followUp.replyRevisionId,
      receiptId: followUpComment.followUp.replyReceiptId };
    return { projection: { ...projection, previewHash: kernelHash(projection) }, comparison, sent, returned,
      response: { id: followUpComment.followUp.replyResponseId }, original, replies: firstReplies, delivery,
      transferIndex: input.deliveryIndex, stateReply: { ...replies, responseId: current.response.id, text: current.response.text, author: word.author } };
  }

  private compareTransferred(input: { candidateId: string; draftId: string; itemId: string; sentCandidateId: string; returnCandidateId: string; deliveryIndex: unknown }) {
    const { candidateId, draftId, itemId, sentCandidateId, returnCandidateId } = input;
    const index = object(input.deliveryIndex), transfer = object(index.wordThreadTransfer), indexedManuscript = object(index.manuscript);
    if (Buffer.byteLength(JSON.stringify(index), "utf8") > 512 * 1024) agentFail("invalid_record");
    if (index.format !== "sestina-revision-delivery" || index.schemaVersion !== "1.0.0" || typeof transfer.path !== "string" ||
        !Array.isArray(index.files) || !Array.isArray(transfer.items)) agentFail("invalid_record");
    const files = index.files.map(object).filter(row => row.path === transfer.path);
    const indexedFile = files[0];
    if (files.length !== 1 || !indexedFile) agentFail("relation_mismatch");
    const sentDigest = indexedFile.digest;
    kernelSha(sentDigest);
    const replies = identity(index.replies), matrix = identity(index.matrix);
    for (const key of ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId"]) agentId(indexedManuscript[key]);
    const manuscript = { manuscriptId: String(indexedManuscript.manuscriptId), draftId: String(indexedManuscript.draftId),
      artifactId: String(indexedManuscript.artifactId), revisionId: String(indexedManuscript.revisionId), receiptId: String(indexedManuscript.receiptId) };
    if (transfer.targetRevisionId !== manuscript.revisionId) agentFail("relation_mismatch");
    const manuscripts = new KernelManuscripts(this.db, this.projectId), opinions = new KernelOpinions(this.db, this.projectId);
    const view = this.opinionView(candidateId, draftId);
    const originalItem = view.round.items.find(row => row.id === itemId);
    const original = view.round.comments.find(row => row.id === originalItem?.commentId);
    const structured = view.round.manuscript.structured;
    if (!original?.docxOrigin || original.followUp || !structured) agentFail("relation_mismatch");
    const historyManuscript = { manuscriptId: structured.manuscriptId, draftId: structured.draftId,
      artifactId: view.round.manuscript.artifactId, revisionId: view.round.manuscript.revisionId, receiptId: structured.receiptId };
    if (historyManuscript.manuscriptId !== manuscript.manuscriptId || historyManuscript.artifactId !== manuscript.artifactId)
      agentFail("relation_mismatch");
    const indexedItems = transfer.items.map(object).filter(row => {
      const followUp = row.followUp && typeof row.followUp === "object" ? object(row.followUp) : {};
      const reference = followUp.reference && typeof followUp.reference === "object" ? object(followUp.reference) : {};
      return reference.originalItemId === itemId && reference.originalCommentId === original.id;
    });
    const entry = indexedItems[0];
    if (indexedItems.length !== 1 || !entry) agentFail("relation_mismatch");
    const followUpIndex = object(entry.followUp), priorReference = object(followUpIndex.reference);
    const priorItem = view.round.items.find(row => row.id === entry.itemId);
    const prior = view.round.comments.find(row => row.id === priorItem?.commentId);
    if (!prior?.followUp || kernelHash(prior.followUp) !== kernelHash(priorReference)) agentFail("relation_mismatch");
    const priorHistory = this.readFollowUp({ candidateId, draftId, commentId: prior.id });
    const indexedFirst = object(followUpIndex.firstReply), indexedPrevious = object(followUpIndex.followUp), indexedSecond = object(followUpIndex.secondReply);
    if (indexedFirst.responseId !== priorHistory.firstReply.responseId || indexedFirst.revisionId !== priorHistory.firstReply.revisionId ||
        indexedFirst.text !== priorHistory.firstReply.text || indexedFirst.author !== prior.followUp.firstReplyAuthor ||
        indexedPrevious.text !== prior.text || indexedPrevious.text !== priorHistory.followUp.text ||
        indexedPrevious.author !== priorHistory.followUp.author || entry.status !== "ready" ||
        entry.replyRevisionId !== replies.revisionId || entry.responseId !== indexedSecond.responseId ||
        indexedSecond.replyRevisionId !== replies.revisionId || index.roundCandidateId !== candidateId)
      agentFail("relation_mismatch");
    const target = manuscripts.exportProjection({ manuscriptId: manuscript.manuscriptId, draftId: manuscript.draftId,
      artifactId: manuscript.artifactId, revisionId: manuscript.revisionId });
    if (target.identity.receiptId !== manuscript.receiptId) agentFail("relation_mismatch");
    const delivery = opinions.deliverySelection({ manuscriptId: manuscript.manuscriptId, draftId: manuscript.draftId,
      artifactId: manuscript.artifactId, revisionId: manuscript.revisionId, replies, matrix, reportIds: [] });
    if (delivery.roundCandidateId !== candidateId || delivery.replyDigest !== index.replyDigest || delivery.matrixDigest !== index.matrixDigest)
      agentFail("relation_mismatch");
    const secondItems = delivery.wordReplySelection.items.filter(row => row.itemId === priorItem?.id);
    const second = secondItems[0];
    if (secondItems.length !== 1 || second?.responseCount !== 1 || !second.response || second.response.id !== entry.responseId ||
        second.comment?.id !== prior.id || kernelHash(second.comment.followUp) !== kernelHash(prior.followUp)) agentFail("relation_mismatch");
    const secondResponse = second.response;
    const indexedSource = object(transfer.source);
    agentId(indexedSource.snapshotCandidateId); agentId(indexedSource.revisionId);
    kernelSha(indexedSource.digest); kernelSha(indexedSource.indexProjectionDigest);
    const source = manuscripts.externalWordReplySource(indexedSource.snapshotCandidateId);
    const sourceBase = source.snapshot.baseline;
    if (source.snapshot.rawDigest !== indexedSource.digest || indexedSource.revisionId !== historyManuscript.revisionId ||
        sourceBase.manuscriptId !== historyManuscript.manuscriptId || sourceBase.draftId !== historyManuscript.draftId ||
        sourceBase.artifactId !== historyManuscript.artifactId || sourceBase.revisionId !== historyManuscript.revisionId ||
        sourceBase.receiptId !== historyManuscript.receiptId) agentFail("relation_mismatch");
    if (!Array.isArray(entry.messages)) agentFail("invalid_record");
    const indexedMessages = entry.messages.map(object), previousMessages = [priorHistory.root.root, ...priorHistory.root.replies];
    if (indexedMessages.length !== previousMessages.length + 1 || previousMessages.length < 3 ||
        previousMessages.at(-1)?.paragraphId !== priorHistory.followUp.paragraphId ||
        previousMessages.at(-1)?.durableId !== priorHistory.followUp.durableId) agentFail("relation_mismatch");
    const expectedMessages = indexedMessages.map((row, position) => {
      if (typeof row.paragraphId !== "string" || !/^[0-9A-F]{8}$/.test(row.paragraphId) ||
          typeof row.durableId !== "string" || !/^[0-9A-F]{8}$/.test(row.durableId) || typeof row.author !== "string") agentFail("invalid_record");
      const previous = previousMessages[position];
      if (previous && (previous.paragraphId !== row.paragraphId || previous.durableId !== row.durableId || previous.author !== row.author))
        agentFail("relation_mismatch");
      return { paragraphId: row.paragraphId, durableId: row.durableId, author: row.author,
        text: previous ? previous.text : secondResponse.text };
    });
    const expected = { quote: original.docxOrigin.externalQuote, question: original.text, messages: expectedMessages };
    const sourceThreads = inspectWordCommentConversations(source.rawBytes);
    const sourceComparison = compareTransferredFollowUpThreads(sourceThreads, sourceThreads, expected);
    const sourceRoot = sourceComparison.sentRoot;
    if (sourceComparison.differences.length || !sourceRoot) agentFail("relation_mismatch");
    const sourceComments = source.snapshot.comments.filter(row => row.commentId === sourceRoot.parentCommentId);
    const range = sourceComments[0]?.sourceRange;
    if (sourceComments.length !== 1 || range?.coordinateSpace !== "anchored_node" || !range.bookmark || range.start === null || range.end === null)
      agentFail("relation_mismatch");
    const sourceProjection = manuscripts.exportProjection({ manuscriptId: historyManuscript.manuscriptId, draftId: historyManuscript.draftId,
      artifactId: historyManuscript.artifactId, revisionId: historyManuscript.revisionId });
    const sourceAnchor = createManuscriptDocxReflowManifest(sourceProjection).anchors.find(anchor => anchor.bookmark === range.bookmark);
    if (!sourceAnchor?.sectionId || !sourceAnchor.blockId || sourceAnchor.nodeKind !== "paragraph" || sourceAnchor.role !== "author")
      agentFail("relation_mismatch");
    const sourceBlocks = source.snapshot.blocks.filter(block => block.sectionId === sourceAnchor.sectionId && block.blockId === sourceAnchor.blockId);
    if (sourceBlocks.length !== 1 || sourceBlocks[0]?.anchorStatus !== "verified" || sourceBlocks[0].baseText !== sourceBlocks[0].externalText)
      agentFail("relation_mismatch");
    const sourceBlock = sourceProjection.sections.find(section => section.sectionId === sourceAnchor.sectionId)?.blocks.find(row => row.blockId === sourceAnchor.blockId);
    const priorText = sourceBlock && anchorBaseText(sourceBlock, sourceAnchor.nodeId);
    if (priorText?.slice(range.start, range.end) !== expected.quote) agentFail("relation_mismatch");
    const located = locateWordThreadSelection(target, { sectionId: sourceAnchor.sectionId, blockId: sourceAnchor.blockId,
      nodeId: sourceAnchor.nodeId, start: range.start, end: range.end, priorText, quote: expected.quote });
    if (typeof located === "string" || entry.sectionId !== sourceAnchor.sectionId || entry.blockId !== sourceAnchor.blockId ||
        entry.bookmark !== located.bookmark || entry.textDigest !== located.textDigest || entry.start !== located.start ||
        entry.end !== located.end || entry.quote !== located.quote) agentFail("relation_mismatch");
    const sent = manuscripts.externalWordReplySource(sentCandidateId), returned = manuscripts.externalWordReplySource(returnCandidateId);
    for (const file of [sent, returned]) {
      const base = file.snapshot.baseline;
      if (base.manuscriptId !== manuscript.manuscriptId || base.draftId !== manuscript.draftId || base.artifactId !== manuscript.artifactId ||
          base.revisionId !== manuscript.revisionId || base.receiptId !== manuscript.receiptId) agentFail("relation_mismatch");
    }
    let comparison: ReturnType<typeof compareFollowUpThreads>;
    if (sent.snapshot.rawDigest !== sentDigest) {
      comparison = { differences: [{ code: "sent_file_digest_mismatch", sent: sentDigest, returned: sent.snapshot.rawDigest }], followUps: [] };
    } else {
      if (indexedFile.bytes !== sent.rawBytes.length) agentFail("relation_mismatch");
      comparison = compareTransferredFollowUpThreads(inspectWordCommentConversations(sent.rawBytes),
        inspectWordCommentConversations(returned.rawBytes), expected);
      const sentRoot = comparison.sentRoot;
      if (sentRoot) {
        const matches = sent.snapshot.comments.filter(row => row.commentId === sentRoot.parentCommentId);
        const sentRange = matches[0]?.sourceRange;
        if (matches.length !== 1 || sentRange?.coordinateSpace !== "anchored_node" || sentRange.bookmark !== located.bookmark ||
            sentRange.start !== located.start || sentRange.end !== located.end) agentFail("relation_mismatch");
        const blocks = sent.snapshot.blocks.filter(block => block.sectionId === sourceAnchor.sectionId && block.blockId === sourceAnchor.blockId);
        if (blocks.length !== 1 || blocks[0]?.anchorStatus !== "verified" || blocks[0].baseText !== blocks[0].externalText)
          agentFail("relation_mismatch");
      }
    }
    const sentRoot = comparison.sentRoot;
    const messages = comparison.followUps.map(message => {
      if (!sentRoot) return agentFail("relation_mismatch");
      const id = followUpId(candidateId, itemId, sentRoot.root.durableId, message.durableId);
      return { id, text: message.text, author: message.author, date: message.date,
        alreadyImported: view.round.comments.some(comment => comment.id === id), supported: message.supported };
    });
    const firstReply = priorHistory.firstReply;
    const priorRound = { followUp: { text: prior.text, author: priorHistory.followUp.author },
      secondReply: { text: secondResponse.text, revisionId: replies.revisionId, responseId: secondResponse.id } };
    const projection = { candidateId, draftId, itemId, sentCandidateId, returnCandidateId, sentDigest,
      returnedDigest: returned.snapshot.rawDigest, manuscript, historyManuscript,
      messages: sentRoot ? deliveredMessages(sentRoot, { projection: delivery, wordReplySelection: delivery.wordReplySelection }, String(entry.itemId), priorHistory.messages) : [],
      original: { commentId: original.id, text: original.text, quote: original.docxOrigin.externalQuote }, firstReply, priorRound,
      externalState: { sent: comparison.sentRoot?.root.externalState ?? "unknown", returned: comparison.returnedRoot?.root.externalState ?? "unknown" },
      differences: comparison.differences, followUps: messages };
    const firstReplies = { artifactId: prior.followUp.replyArtifactId, revisionId: prior.followUp.replyRevisionId, receiptId: prior.followUp.replyReceiptId };
    return { projection: { ...projection, previewHash: kernelHash(projection) }, comparison, sent, returned,
      response: { id: prior.followUp.replyResponseId }, original, replies: firstReplies, delivery, transferIndex: input.deliveryIndex };
  }

  private compareRevision(input: { candidateId: string; draftId: string; itemId: string; sentCandidateId: string; returnCandidateId: string; deliveryIndex: unknown }) {
    const { candidateId, draftId, itemId, sentCandidateId, returnCandidateId } = input;
    const envelope = wordEnvelope(input.deliveryIndex, this.projectId);
    const row = envelope.rows.find(entry => entry.candidateId === candidateId && entry.originalItemId === itemId);
    if (!row) agentFail("relation_mismatch");
    const manuscripts = new KernelManuscripts(this.db, this.projectId);
    const view = this.opinionView(candidateId, draftId);
    const originalItem = view.round.items.find(item => item.id === itemId);
    const original = view.round.comments.find(comment => comment.id === originalItem?.commentId);
    if (!original?.docxOrigin || original.followUp || !view.round.manuscript.structured) agentFail("relation_mismatch");
    const verified = this.verifySentThread(envelope, row, sentCandidateId);
    const { root, messages, source: sent } = verified;
    const first = messages.find(message => message.formalReply), last = messages.at(-1);
    if (!first?.formalReply || !first.responseId || !last?.formalReply || !last.responseId ||
        first.formalReply.itemId !== itemId || first.formalReply.roundCandidateId !== candidateId ||
        (verified.originalQuote ?? root.quote) !== original.docxOrigin.externalQuote || root.commentText !== original.text) agentFail("relation_mismatch");
    const returned = manuscripts.externalWordReplySource(returnCandidateId);
    const manuscript = envelope.baseline, sentDigest = envelope.digest;
    if (!same(wordManuscript(returned.snapshot.baseline), manuscript)) agentFail("relation_mismatch");
    const sentThreads = envelope.threads ? visibleDiscussionSource(manuscripts, sent).rows.map(row => row.thread)
      : inspectWordCommentConversations(sent.rawBytes);
    const visible = envelope.threads ? visibleDiscussionSource(manuscripts, returned) : undefined;
    const registered = visible?.edition !== undefined && envelope.index.tracked !== undefined ?
      new KernelManuscriptCollaboration(this.db, this.projectId).trackedDiscussionSource(envelope.index.tracked,
        kernelBytesHash(JSON.stringify(envelope.index, null, 2)), returned.snapshot.rawDigest) : undefined;
    const returnedThreads = visible ? visible.rows.map(({ thread, anchor }) => {
      if (anchor && visible.edition === undefined) return thread;
      const checked = registered?.comments.filter(comment => comment.rootCommentId === thread.parentCommentId);
      if (anchor && checked?.length === thread.replies.length + 1 && checked.every(comment =>
        comment.anchor?.sentText === anchor.visibleText && (comment.status === "historical" ||
          comment.status === "new" && comment.kind === "reply"))) return thread;
      return { ...thread, supported: false };
    }) : inspectWordCommentConversations(returned.rawBytes);
    const comparison = compareTransferredFollowUpThreads(sentThreads, returnedThreads,
      { quote: root.quote, question: root.commentText, messages, firstIdentity: first });
    const originalAnchor = sent.snapshot.comments.find(comment => comment.commentId === root.parentCommentId)?.sourceRange;
    const returnedAnchor = returned.snapshot.comments.find(comment => comment.commentId === comparison.returnedRoot?.parentCommentId)?.sourceRange;
    if (comparison.returnedRoot && originalAnchor?.coordinateSpace === "anchored_node" &&
        (returnedAnchor?.coordinateSpace !== "anchored_node" || returnedAnchor.bookmark !== originalAnchor.bookmark ||
          returnedAnchor.start !== originalAnchor.start || returnedAnchor.end !== originalAnchor.end))
      comparison.differences.push({ code: "returned_thread_changed", sent: originalAnchor, returned: returnedAnchor });
    for (const added of comparison.followUps) {
      const repeated = messages.find(message => message.formalReply && message.text === added.text && message.author === added.author);
      if (repeated) comparison.differences.push({ code: "returned_reply_identity_ambiguous", sent: repeated, returned: added });
      const existing = view.round.comments.find(comment => comment.followUp?.rootDurableId === root.root.durableId &&
        (comment.followUp.followUpDurableId === added.durableId || comment.followUp.followUpParagraphId === added.paragraphId));
      if (existing && (existing.text !== added.text || (existing.author ?? "") !== added.author ||
          existing.followUp?.followUpDurableId !== added.durableId || existing.followUp.followUpParagraphId !== added.paragraphId ||
          existing.followUp.originalItemId !== itemId)) {
        comparison.differences.push({ code: "returned_reply_identity_ambiguous", sent: existing.text, returned: added });
      }
    }
    const followUps = comparison.differences.length ? [] : comparison.followUps.map(message => {
      const id = followUpId(candidateId, itemId, root.root.durableId, message.durableId);
      return { id, text: message.text, author: message.author, date: message.date,
        alreadyImported: view.round.comments.some(comment => comment.id === id), supported: message.supported };
    });
    const externalState = { sent: root.root.externalState, returned: comparison.returnedRoot?.root.externalState ?? "unknown" };
    const stateId = "opn_word_state_" + kernelHash({ candidateId, itemId, root: root.root.durableId,
      sentDigest, returnedDigest: returned.snapshot.rawDigest }).slice(0, 32);
    const sentReply = { responseId: last.responseId, revisionId: last.formalReply.replies.revisionId, text: last.text, author: last.author };
    const stateRecord = externalState.sent !== "unknown" && externalState.returned !== "unknown" &&
      externalState.sent !== externalState.returned && !comparison.differences.length
      ? { id: stateId, alreadyRecorded: (view.round.wordThreadStates ?? []).some(row => row.id === stateId), sentReply } : undefined;
    const replies = first.formalReply.replies;
    const firstReply = { responseId: first.responseId, revisionId: replies.revisionId, text: first.text, claimBindings: first.formalReply.claimBindings,
      authorClaimBindings: first.formalReply.authorClaimBindings, authorAssociations: first.formalReply.authorAssociations };
    const projection = { candidateId, draftId, itemId, sentCandidateId, returnCandidateId, sentDigest,
      returnedDigest: returned.snapshot.rawDigest, manuscript, messages,
      original: { commentId: original.id, text: original.text, quote: original.docxOrigin.externalQuote }, firstReply,
      externalState, differences: comparison.differences, followUps, ...(stateRecord ? { stateRecord } : {}) };
    return { projection: { ...projection, previewHash: kernelHash(projection) }, comparison, sent, returned, registeredSent: registered?.sent,
      response: { id: first.responseId }, original, replies, transferIndex: input.deliveryIndex, stateReply: { ...last.formalReply.replies, ...sentReply } };
  }

  followUpPreview(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "itemId", "sentCandidateId", "returnCandidateId", "deliveryIndex"]);
    for (const key of ["candidateId", "draftId", "itemId", "sentCandidateId", "returnCandidateId"]) agentId(v[key]);
    return this.compare(v as unknown as Parameters<KernelOpinionDocx["compare"]>[0]).projection;
  }

  async followUpImport(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "itemId", "sentCandidateId", "returnCandidateId", "deliveryIndex", "previewHash", "followUpIds", "requestId", "recordState"]);
    for (const key of ["candidateId", "draftId", "itemId", "sentCandidateId", "returnCandidateId", "requestId"]) agentId(v[key]);
    kernelSha(v.previewHash);
    if ((v.recordState !== undefined && typeof v.recordState !== "boolean") || !Array.isArray(v.followUpIds) ||
        (!v.followUpIds.length && v.recordState !== true) || v.followUpIds.length > 128 || new Set(v.followUpIds).size !== v.followUpIds.length) agentFail("invalid_record");
    const comparison = this.compare(v as unknown as Parameters<KernelOpinionDocx["compare"]>[0]);
    if (comparison.projection.previewHash !== v.previewHash) agentFail("revision_preview_changed");
    const selected = comparison.projection.followUps.filter(row => (v.followUpIds as unknown[]).includes(row.id));
    if (selected.length !== v.followUpIds.length || selected.some(row => !row.supported) || comparison.comparison.differences.length) agentFail("relation_mismatch");
    const root = comparison.comparison.returnedRoot, sentRoot = comparison.comparison.sentRoot, firstSent = comparison.comparison.firstSentReply;
    if (!root || !sentRoot || !firstSent) agentFail("relation_mismatch");
    const comments: OpinionComment[] = selected.map(selectedRow => {
      const message = comparison.comparison.followUps.find(row => followUpId(String(v.candidateId), String(v.itemId), sentRoot.root.durableId, row.durableId) === selectedRow.id);
      const source = comparison.returned.snapshot.comments.find(row => row.commentId === message?.commentId);
      if (!message || source?.text !== message.text || source.externalState.parentCommentId !== root.parentCommentId) return agentFail("source_changed");
      const { text, ...sourceFields } = source;
      const docxOrigin: OpinionDocxCommentOrigin = { kind: "docx_comment", snapshotCandidateId: String(v.returnCandidateId),
        snapshotId: comparison.returned.snapshot.snapshotId, fileDigest: comparison.returned.snapshot.rawDigest,
        parserVersion: comparison.returned.snapshot.parserVersion, ...sourceFields };
      return { id: selectedRow.id, text, author: message.author || null, date: message.date || null, sourceRef: null, start: 0, end: text.length,
        sourceStatus: "current", supersededBy: null, docxOrigin,
        followUp: { sentCandidateId: String(v.sentCandidateId), returnCandidateId: String(v.returnCandidateId),
          sentDigest: comparison.sent.snapshot.rawDigest, returnedDigest: comparison.returned.snapshot.rawDigest,
          sentParentCommentId: sentRoot.parentCommentId, rootParagraphId: sentRoot.root.paragraphId, rootDurableId: sentRoot.root.durableId,
          firstReplyParagraphId: firstSent.paragraphId, firstReplyDurableId: firstSent.durableId, firstReplyAuthor: firstSent.author,
          followUpParagraphId: message.paragraphId, followUpDurableId: message.durableId,
          originalCommentId: comparison.original.id, originalItemId: String(v.itemId),
          replyArtifactId: comparison.replies.artifactId, replyRevisionId: comparison.replies.revisionId,
          replyReceiptId: comparison.replies.receiptId, replyResponseId: comparison.response.id } };
    });
    const statePreview = "stateRecord" in comparison.projection ? comparison.projection.stateRecord : undefined;
    if (v.recordState === true && (!statePreview || !("stateReply" in comparison))) agentFail("relation_mismatch");
    let indexCandidateId: string | undefined, indexDigest: string | undefined;
    if ("transferIndex" in comparison && (comments.length || v.recordState === true && !statePreview?.alreadyRecorded)) {
      const transferIndexDigest = kernelHash(comparison.transferIndex), text = JSON.stringify(comparison.transferIndex);
      if (Buffer.byteLength(text, "utf8") > wordIndexLimit) agentFail("invalid_record");
      const saved = await new KernelManuscripts(this.db, this.projectId).materials.intake({
        requestId: `word-thread-index:${transferIndexDigest}`, name: "Word 返修来源与版本索引.json", mode: "text", text,
      });
      indexCandidateId = saved.id; indexDigest = transferIndexDigest;
      for (const comment of comments) {
        if (!comment.followUp) agentFail("relation_mismatch");
        comment.followUp.transferIndexCandidateId = saved.id;
        comment.followUp.transferIndexDigest = transferIndexDigest;
      }
    }
    let state: OpinionWordThreadState | undefined;
    if (v.recordState === true && statePreview && !statePreview.alreadyRecorded && "stateReply" in comparison) {
      const sentState = comparison.projection.externalState.sent, returnedState = comparison.projection.externalState.returned;
      if (!indexCandidateId || !indexDigest || sentState === "unknown" || returnedState === "unknown" || sentState === returnedState)
        agentFail("relation_mismatch");
      state = { id: statePreview.id, itemId: String(v.itemId), originalCommentId: comparison.original.id,
        sent: { candidateId: String(v.sentCandidateId), digest: comparison.sent.snapshot.rawDigest, name: comparison.sent.snapshot.name },
        returned: { candidateId: String(v.returnCandidateId), digest: comparison.returned.snapshot.rawDigest, name: comparison.returned.snapshot.name },
        externalState: { sent: sentState, returned: returnedState }, reply: comparison.stateReply, manuscript: comparison.projection.manuscript,
        indexCandidateId, indexDigest };
    }
    return new KernelOpinions(this.db, this.projectId).appendWordFollowUps({ candidateId: String(v.candidateId), draftId: String(v.draftId), comments, ...(state ? { state } : {}) });
  }

  readFollowUp(input: unknown): FollowUpHistory {
    return withMaterialVerificationScope(this.db, this.projectId, () =>
      withMaterialVerificationMemo(this.db, this.projectId, "opinion-word-history:" + kernelHash(input), () => this.readFollowUpWithinScope(input)));
  }

  private readFollowUpWithinScope(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "itemId", "commentId"]);
    agentId(v.candidateId); if (v.draftId !== undefined) agentId(v.draftId);
    if (v.itemId !== undefined) agentId(v.itemId); if (v.commentId !== undefined) agentId(v.commentId);
    const view = this.opinionView(v.candidateId, v.draftId);
    const commentId = v.commentId ?? view.round.items.find(item => item.id === v.itemId)?.commentId;
    const comment = view.round.comments.find(row => row.id === commentId), link = comment?.followUp;
    const original = view.round.comments.find(row => row.id === link?.originalCommentId);
    if (!comment || !link || !original?.docxOrigin || !view.round.manuscript.structured) agentFail("relation_mismatch");
    const manuscripts = new KernelManuscripts(this.db, this.projectId);
    let index: unknown;
    if (link.transferIndexCandidateId) {
      const candidate = manuscripts.materials.candidate(link.transferIndexCandidateId);
      const bytes = manuscripts.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes);
      try { index = JSON.parse(bytes.toString("utf8")); } catch { agentFail("source_changed"); }
      if (kernelHash(index) !== link.transferIndexDigest) agentFail("source_changed");
    } else {
      // The first-generation link predates saved indexes. Resolve only the exact adopted
      // revision and its matrix. compare() rechecks both receipts and the frozen scope.
      const chosen = manuscripts.materials.read({ artifactId: link.replyArtifactId, revisionId: link.replyRevisionId }).material.opinions;
      if (chosen?.kind !== "replies" || !chosen.matrix || chosen.roundCandidateId !== view.roundCandidateId) agentFail("receipt_mismatch");
      const matrix = manuscripts.materials.read({ artifactId: chosen.matrix.artifactId, revisionId: chosen.matrix.revisionId }).material.opinions;
      if (matrix?.kind !== "matrix" || matrix.roundCandidateId !== view.roundCandidateId) agentFail("receipt_mismatch");
      const structured = view.round.manuscript.structured;
      const manuscript = { manuscriptId: structured.manuscriptId, draftId: structured.draftId, artifactId: view.round.manuscript.artifactId,
        revisionId: view.round.manuscript.revisionId, receiptId: structured.receiptId };
      const sent = manuscripts.externalWordReplySource(link.sentCandidateId);
      index = { format: "sestina-revision-delivery", schemaVersion: "1.0.0", manuscript,
        replies: { artifactId: link.replyArtifactId, revisionId: link.replyRevisionId, receiptId: link.replyReceiptId }, matrix: chosen.matrix,
        roundCandidateId: view.roundCandidateId, replyDigest: chosen.contentDigest, matrixDigest: matrix.contentDigest,
        files: [{ path: sent.snapshot.name, digest: link.sentDigest }], wordReplies: { path: sent.snapshot.name, author: link.firstReplyAuthor,
          source: { snapshotCandidateId: original.docxOrigin.snapshotCandidateId, digest: original.docxOrigin.fileDigest },
          items: [{ itemId: link.originalItemId, parentCommentId: link.sentParentCommentId, responseId: link.replyResponseId, replyRevisionId: link.replyRevisionId }] } };
    }
    const result = this.compare({ candidateId: view.roundCandidateId, draftId: view.draftId, itemId: link.originalItemId,
      sentCandidateId: link.sentCandidateId, returnCandidateId: link.returnCandidateId, deliveryIndex: index });
    const root = result.comparison.returnedRoot, first = result.comparison.firstSentReply;
    const followUp = result.comparison.followUps.find(row => row.paragraphId === link.followUpParagraphId && row.durableId === link.followUpDurableId);
    if (result.comparison.differences.length || !root || !first || followUp?.text !== comment.text ||
        first.author !== link.firstReplyAuthor || result.comparison.sentRoot.parentCommentId !== link.sentParentCommentId ||
        result.replies.artifactId !== link.replyArtifactId || result.replies.revisionId !== link.replyRevisionId ||
        result.replies.receiptId !== link.replyReceiptId || result.response.id !== link.replyResponseId ||
        result.sent.snapshot.rawDigest !== link.sentDigest ||
        result.returned.snapshot.rawDigest !== link.returnedDigest ||
        root.root.paragraphId !== link.rootParagraphId || root.root.durableId !== link.rootDurableId ||
        first.paragraphId !== link.firstReplyParagraphId || first.durableId !== link.firstReplyDurableId) agentFail("source_changed");
    return { original: result.projection.original, firstReply: result.projection.firstReply, manuscript: result.projection.manuscript,
      ...("priorRound" in result.projection ? { priorRound: result.projection.priorRound } : {}),
      ...("historyManuscript" in result.projection ? { historyManuscript: result.projection.historyManuscript } : {}),
      root, followUp, messages: carryMessages(root, result.projection.messages),
      roundCandidateId: view.roundCandidateId,
      ...(index === undefined ? {} : { deliveryIndexDigest: kernelBytesHash(JSON.stringify(index, null, 2)) }),
      sent: "registeredSent" in result && result.registeredSent ? result.registeredSent :
        { candidateId: link.sentCandidateId, digest: link.sentDigest, name: result.sent.snapshot.name },
      returned: { candidateId: link.returnCandidateId, digest: link.returnedDigest, name: result.returned.snapshot.name } };
  }
}
