import { agentFail, agentId, kernelHash, kernelRecord, kernelSha, kernelText } from "@sestina/research";
import type { ManuscriptTextChange } from "./manuscript-collation-diff.js";
import type { ManuscriptExportIdentity } from "./manuscript-document-export.js";

export interface TrackedManuscriptSource {
  blockId: string;
  itemIds?: readonly string[];
  replyRevisionIds?: readonly string[];
  evidenceIds?: readonly string[];
  decisionIds?: readonly string[];
}

/** UTF-16 ranges in the displayed paragraph, with the end excluded. Bookmarks identify
 * each paragraph separately, including multiple paragraphs in one manuscript block. */
export interface TrackedManuscriptChange extends ManuscriptTextChange {
  changeId: string;
  sectionId: string;
  blockId: string;
  bookmark: string;
  kind: "text" | "paragraph_added" | "paragraph_removed";
  wordIds: number[];
  source?: TrackedManuscriptSource;
}
export interface TrackedManuscriptIndex {
  format: "sestina-manuscript-tracked";
  schemaVersion: "1.0.0";
  baseline: ManuscriptExportIdentity;
  target: ManuscriptExportIdentity;
  author: string;
  datedAt?: string;
  cleanDigest: string;
  trackedDigest: string;
  trackedDiscussionDigest?: string;
  changes: TrackedManuscriptChange[];
  unsupported: { sectionId?: string; blockId?: string; reason: string }[];
}
type Edition = Pick<TrackedManuscriptIndex, "baseline" | "target" | "author" | "datedAt" | "cleanDigest" | "changes" | "unsupported">;

export function trackedEditionKey(input: Edition) {
  const { baseline, target, author, datedAt, cleanDigest, changes, unsupported } = input;
  return kernelHash({ baseline, target, author, datedAt: datedAt ?? null, cleanDigest, changes, unsupported });
}

export function trackedChangeId(baseline: ManuscriptExportIdentity, target: ManuscriptExportIdentity,
  change: Omit<TrackedManuscriptChange, "wordIds" | "changeId">) {
  const { sectionId, blockId, bookmark, kind, start, end, afterStart, afterEnd, before, after } = change;
  return "trev_" + kernelHash({ baseline: baseline.revisionId, target: target.revisionId, sectionId, blockId,
    bookmark, kind, start, end, afterStart, afterEnd, before, after }).slice(0, 32);
}

function number(value: unknown, max = 2_097_152): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) agentFail("invalid_record");
}

function identity(value: unknown): asserts value is ManuscriptExportIdentity {
  const row = kernelRecord(value, ["projectId", "manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "revisionDigest", "title", "language", "version"]);
  for (const name of ["projectId", "manuscriptId", "draftId", "artifactId", "revisionId", "receiptId"]) agentId(row[name]);
  kernelSha(row.revisionDigest);
  kernelText(row.title, 1024);
  kernelText(row.language, 32);
  number(row.version, Number.MAX_SAFE_INTEGER);
}

export function checkTrackedPair(baseline: ManuscriptExportIdentity, target: ManuscriptExportIdentity) {
  identity(baseline); identity(target);
  if (baseline.projectId !== target.projectId || baseline.manuscriptId !== target.manuscriptId ||
      baseline.artifactId !== target.artifactId || baseline.revisionId === target.revisionId || baseline.receiptId === target.receiptId)
    agentFail("relation_mismatch");
}

export function checkRevisionAuthor(author: unknown, datedAt?: unknown): asserts author is string {
  if (typeof author !== "string" || !author.trim() || author.trim() !== author || author.length > 128 || !author.isWellFormed() ||
      /[^\u0020-\u007e\u0080-\ufffd\u{10000}-\u{10ffff}]/u.test(author)) agentFail("word_reply_author_required");
  if (datedAt !== undefined && (typeof datedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/u.test(datedAt) ||
      !Number.isFinite(Date.parse(datedAt)))) agentFail("invalid_record");
}

export function checkTrackedSource(value: unknown, blockId: string) {
  const row = kernelRecord(value, ["blockId", "itemIds", "replyRevisionIds", "evidenceIds", "decisionIds"]);
  if (row.blockId !== blockId) agentFail("relation_mismatch");
  for (const list of [row.itemIds, row.replyRevisionIds, row.evidenceIds, row.decisionIds]) {
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.length > 512 || new Set(list).size !== list.length) agentFail("invalid_record");
    for (const item of list) agentId(item);
  }
}

/** Syntax and internal consistency only. A caller must also verify both local receipts,
 * the delivered bytes and the file table, never infer adoption from a supplied index. */
export function parseTrackedManuscriptIndex(input: unknown): TrackedManuscriptIndex {
  const row = kernelRecord(input, ["format", "schemaVersion", "baseline", "target", "author", "datedAt", "cleanDigest",
    "trackedDigest", "trackedDiscussionDigest", "changes", "unsupported"]);
  if (row.format !== "sestina-manuscript-tracked" || row.schemaVersion !== "1.0.0" ||
      !Array.isArray(row.changes) || row.changes.length > 4096 || !Array.isArray(row.unsupported) || row.unsupported.length > 4096)
    agentFail("invalid_record");
  identity(row.baseline); identity(row.target); checkTrackedPair(row.baseline, row.target);
  checkRevisionAuthor(row.author, row.datedAt);
  kernelSha(row.cleanDigest); kernelSha(row.trackedDigest);
  if (row.trackedDiscussionDigest !== undefined) kernelSha(row.trackedDiscussionDigest);
  if (row.cleanDigest === row.trackedDigest || row.trackedDiscussionDigest === row.trackedDigest || row.trackedDiscussionDigest === row.cleanDigest)
    agentFail("relation_mismatch");
  const seen = new Set<number>(), ids = new Set<string>(), previous = new Map<string, TrackedManuscriptChange>();
  for (const value of row.changes) {
    const item = kernelRecord(value, ["changeId", "sectionId", "blockId", "bookmark", "kind", "wordIds", "source",
      "before", "after", "start", "end", "afterStart", "afterEnd"]);
    agentId(item.changeId); agentId(item.blockId); agentId(item.sectionId); agentId(item.bookmark);
    number(item.start); number(item.end); number(item.afterStart); number(item.afterEnd);
    kernelText(item.before, 2_097_152, true); kernelText(item.after, 2_097_152, true);
    if (!["text", "paragraph_added", "paragraph_removed"].includes(String(item.kind)) ||
        !/^sestina_n_[a-f0-9]{30}$/u.test(item.bookmark) || !item.before.isWellFormed() || !item.after.isWellFormed() ||
        item.end - item.start !== item.before.length || item.afterEnd - item.afterStart !== item.after.length ||
        item.before === item.after || !Array.isArray(item.wordIds) || !item.wordIds.length || item.wordIds.length > 4096 ||
        item.kind === "paragraph_added" && (item.before || item.start || item.afterStart) ||
        item.kind === "paragraph_removed" && (item.after || item.start || item.afterStart)) agentFail("invalid_record");
    if (item.source !== undefined) checkTrackedSource(item.source, item.blockId);
    for (const id of item.wordIds) {
      number(id, 2_147_483_647);
      if (seen.has(id)) agentFail("relation_mismatch");
      seen.add(id);
    }
    const prior = previous.get(item.bookmark), checked = item as unknown as TrackedManuscriptChange;
    if (ids.has(item.changeId) || trackedChangeId(row.baseline, row.target, checked) !== item.changeId ||
        !prior && item.start !== item.afterStart || prior && (prior.blockId !== item.blockId || prior.sectionId !== item.sectionId ||
          prior.end > item.start || prior.afterEnd > item.afterStart || item.start - prior.end !== item.afterStart - prior.afterEnd))
      agentFail("relation_mismatch");
    ids.add(item.changeId); previous.set(item.bookmark, checked);
  }
  for (const value of row.unsupported) {
    const item = kernelRecord(value, ["blockId", "sectionId", "reason"]);
    if (item.blockId !== undefined) agentId(item.blockId);
    if (item.sectionId !== undefined) agentId(item.sectionId);
    kernelText(item.reason, 4096);
  }
  if (Buffer.byteLength(JSON.stringify(row)) > 2 * 1024 * 1024) agentFail("invalid_record");
  return structuredClone(row) as unknown as TrackedManuscriptIndex;
}
