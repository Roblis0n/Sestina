import { agentFail, agentId, agentInt, agentStrings } from "./agent.js";
import { kernelHash, kernelId, kernelRecord, kernelSha, kernelText } from "./records.js";

/** Frozen author judgments concern exact spans in a proposal. They are not
 * an independent verification of its findings or a manuscript adoption. */
export interface ManuscriptEditReview {
  start: number;
  end: number;
  text: string;
  reason: string;
  evidenceIds: string[];
  confirmed: boolean;
}
export interface ManuscriptEditInput {
  blockId: string;
  text: string;
  reason: string;
  replySentenceIds: string[];
  reviews: ManuscriptEditReview[];
}

export interface ManuscriptEditRecord {
  schemaVersion: "1.0.0";
  baseDraftId: string;
  baseRevisionId: string;
  retainedDraftId?: string;
  previewHash: string;
  inputHash: string;
  correction?: {
    choices: { blockId: string; action: "retain" | "remove" | "replace" | "edit" | "historical" }[];
    sourceDigest: string;
  };
  reply?: {
    replyRevisionId: string;
    itemId: string;
    draftCandidateId: string;
    roundCandidateId: string;
    replyReceiptId: string;
    replyArtifactId: string;
    sourceDigest: string;
  };
  collation?: {
    historyId: string;
    candidateId: string;
    baseRevisionId: string;
    targetRevisionId: string;
    returnIds: string[];
    choicesDigest: string;
  };
  edits: {
    blockId: string;
    beforeDigest: string;
    afterDigest: string;
    reason: string;
    replySentenceIds: string[];
    reviews: ManuscriptEditReview[];
    evidenceDigest: string;
  }[];
}

function parseReviews(input: unknown, text: string, saved: boolean) {
  if (!Array.isArray(input) || input.length > 2048) agentFail("invalid_record");
  const reviews = input.map((raw): ManuscriptEditReview => {
    const review = kernelRecord(raw, ["start", "end", "text", "reason", "evidenceIds", "confirmed"]);
    agentInt(review.start, text.length);
    agentInt(review.end, text.length);
    kernelText(review.text, 2_097_152);
    kernelText(review.reason, 4096, !saved);
    const evidenceIds = agentStrings(review.evidenceIds, 128);
    if (text.slice(review.start, review.end) !== review.text || /[\ud800-\udfff]/u.test(review.text) ||
        typeof review.confirmed !== "boolean" || (saved && (!review.confirmed || !evidenceIds.length))) agentFail("manuscript_binding_changed");
    return { start: review.start, end: review.end, text: review.text, reason: review.reason, evidenceIds, confirmed: review.confirmed };
  }).sort((a, b) => a.start - b.start);
  if (reviews.some((review, index) => (reviews[index - 1]?.end ?? 0) > review.start)) agentFail("invalid_record");
  return reviews;
}

export function parseManuscriptEdits(input: unknown): ManuscriptEditInput[] {
  if (!Array.isArray(input) || !input.length || input.length > 512) agentFail("invalid_record");
  const edits = input.map(raw => {
    const { blockId, text, reason, replySentenceIds, reviews } = kernelRecord(raw, ["blockId", "text", "reason", "replySentenceIds", "reviews"]);
    agentId(blockId);
    kernelText(text, 2_097_152, true);
    if (/[\ud800-\udfff]/u.test(text)) agentFail("invalid_record");
    kernelText(reason, 4096, true);
    return { blockId, text, reason, replySentenceIds: agentStrings(replySentenceIds === undefined ? [] : replySentenceIds, 1024),
      reviews: parseReviews(reviews === undefined ? [] : reviews, text, false) };
  });
  if (new Set(edits.map(edit => edit.blockId)).size !== edits.length) agentFail("invalid_record");
  return edits;
}

export function parseManuscriptEditRecord(input: unknown, parent: unknown, blocks: ReadonlyMap<string, string>): ManuscriptEditRecord {
  const { schemaVersion, baseDraftId, baseRevisionId, retainedDraftId, inputHash, previewHash, reply, collation, edits, correction } =
    kernelRecord(input, ["schemaVersion", "baseDraftId", "baseRevisionId", "retainedDraftId", "inputHash", "previewHash", "reply", "collation", "edits", "correction"]);
  if (schemaVersion !== "1.0.0" || parent !== baseDraftId || !Array.isArray(edits) || !edits.length || edits.length > 512 ||
      (reply !== undefined && collation !== undefined)) agentFail("invalid_record");
  agentId(baseDraftId);
  kernelId(baseRevisionId, "rrev_");
  kernelSha(previewHash);
  kernelSha(inputHash);
  const record: ManuscriptEditRecord = { schemaVersion, baseDraftId, baseRevisionId, inputHash, previewHash,
    edits: edits.map(raw => {
      const { blockId, beforeDigest, afterDigest, reason, replySentenceIds, reviews, evidenceDigest } = kernelRecord(raw,
        ["blockId", "beforeDigest", "afterDigest", "reason", "replySentenceIds", "reviews", "evidenceDigest"]);
      agentId(blockId);
      kernelSha(beforeDigest);
      kernelSha(afterDigest);
      kernelSha(evidenceDigest);
      kernelText(reason, 4096);
      const text = blocks.get(blockId) ?? agentFail("relation_mismatch");
      const sentences = agentStrings(replySentenceIds, 1024);
      if (kernelHash(text) !== afterDigest || (correction === undefined && beforeDigest === afterDigest) || (reply !== undefined) !== Boolean(sentences.length))
        agentFail("manuscript_binding_changed");
      return { blockId, beforeDigest, afterDigest, reason, replySentenceIds: sentences, reviews: parseReviews(reviews, text, true), evidenceDigest };
    }) };
  if (new Set(record.edits.map(edit => edit.blockId)).size !== edits.length) agentFail("invalid_record");
  if (correction !== undefined) {
    if (reply !== undefined || collation !== undefined || retainedDraftId !== undefined) agentFail("relation_mismatch");
    const row = kernelRecord(correction, ["choices", "sourceDigest"]);
    kernelSha(row.sourceDigest);
    if (!Array.isArray(row.choices) || !row.choices.length || row.choices.length > 4096) agentFail("invalid_record");
    const choices = row.choices.map((raw): NonNullable<ManuscriptEditRecord["correction"]>["choices"][number] => {
      const { blockId, action } = kernelRecord(raw, ["blockId", "action"]);
      agentId(blockId);
      if (action !== "retain" && action !== "remove" && action !== "replace" && action !== "edit" && action !== "historical") agentFail("invalid_record");
      if ((action === "remove") === blocks.has(blockId)) agentFail("relation_mismatch");
      return { blockId, action };
    });
    if (new Set(choices.map(item => item.blockId)).size !== choices.length ||
        kernelHash(choices.filter(item => item.action === "edit").map(item => item.blockId)) !== kernelHash(record.edits.map(item => item.blockId)))
      agentFail("relation_mismatch");
    record.correction = { choices, sourceDigest: row.sourceDigest };
  }
  if (retainedDraftId !== undefined) {
    agentId(retainedDraftId);
    if (reply === undefined || retainedDraftId === baseDraftId) agentFail("relation_mismatch");
    record.retainedDraftId = retainedDraftId;
  }
  if (reply !== undefined) {
    const { replyRevisionId, itemId, draftCandidateId, roundCandidateId, replyReceiptId, replyArtifactId, sourceDigest } =
      kernelRecord(reply, ["replyRevisionId", "itemId", "draftCandidateId", "roundCandidateId", "replyReceiptId", "replyArtifactId", "sourceDigest"]);
    kernelId(replyRevisionId, "rrev_");
    kernelId(replyReceiptId, "rrcp_");
    kernelId(replyArtifactId, "rart_");
    agentId(itemId);
    agentId(draftCandidateId);
    agentId(roundCandidateId);
    kernelSha(sourceDigest);
    record.reply = { replyRevisionId, itemId, draftCandidateId, roundCandidateId, replyReceiptId, replyArtifactId, sourceDigest };
  }
  if (collation !== undefined) {
    const row = kernelRecord(collation, ["historyId", "candidateId", "baseRevisionId", "targetRevisionId", "returnIds", "choicesDigest"]);
    agentId(row.historyId);
    agentId(row.candidateId);
    kernelId(row.baseRevisionId, "rrev_");
    kernelId(row.targetRevisionId, "rrev_");
    kernelSha(row.choicesDigest);
    const returnIds = agentStrings(row.returnIds, 64);
    if (!returnIds.length) agentFail("invalid_record");
    record.collation = { historyId: row.historyId, candidateId: row.candidateId, baseRevisionId: row.baseRevisionId,
      targetRevisionId: row.targetRevisionId, returnIds, choicesDigest: row.choicesDigest };
  }
  return record;
}
