import { agentFail, agentId, kernelRecord, kernelText, parseResultsSourceRef, type ResultsSourceRef } from "@sestina/research";
import { parseTableJoinObservationGroup, type TableJoinObservationGroup } from "./kernel-analysis-table-join-comparison.js";
import type { ManuscriptHandoffAttachment } from "./kernel-manuscript-handoff.js";
import type { OpinionDeliveryIdentity } from "./kernel-opinions.js";
import { parseWordDiscussionThreads, parseWordThreadRelocations, type WordDiscussionThread, type WordThreadRelocation } from "./kernel-word-thread-transfer.js";
import { checkRevisionAuthor } from "./manuscript-tracked-index.js";

export interface RevisionDeliveryDocument {
  name: string;
  description: string;
  title: string;
  preface: string;
  groupBy: "none" | "round" | "source";
  includeLocation: boolean;
  includeEvidence: boolean;
  includeAttachments: boolean;
  includeHistory?: boolean;
  docx: boolean;
  pdf: boolean;
}
export interface RevisionDeliveryEntry {
  replies: OpinionDeliveryIdentity;
  matrix: OpinionDeliveryIdentity;
  reportIds: string[];
  groupObservations?: { itemId: string; responseId?: string; resultRef: ResultsSourceRef; newSourceRef: ResultsSourceRef; group: TableJoinObservationGroup };
  overallObservations?: { responseId: string; bindingId: string };
  unitsObservations?: { responseId: string; bindingId: string };
}
export interface RevisionDeliveryOptions {
  correction?: { historyId: string; includeRecords: boolean; numberedReferences?: boolean; beforeRefs: ResultsSourceRef[]; afterRefs: ResultsSourceRef[] };
  tracked?: { baseRevisionId: string; author: string; includeChanges: boolean; includeEvidence: boolean };
  entries: RevisionDeliveryEntry[];
  document: RevisionDeliveryDocument;
  figureGroupObservations?: { blockId: string; group: TableJoinObservationGroup };
  wordReplies?: { mode?: "append" | "selected_manuscript"; author?: string; replyRevisionId?: string; sourceCandidateId?: string;
    indexCandidateId?: string; indexDigest?: string; historyId?: string; relocations?: WordThreadRelocation[]; threads?: WordDiscussionThread[] };
  baseHistoryId?: string;
}
export interface RevisionDeliverySelection {
  manuscriptId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  attachments: ManuscriptHandoffAttachment[];
  revisionDelivery: RevisionDeliveryOptions;
}

function identity(input: unknown) {
  const row = kernelRecord(input, ["artifactId", "revisionId", "receiptId"]);
  agentId(row.artifactId); agentId(row.revisionId); agentId(row.receiptId);
  return { artifactId: row.artifactId, revisionId: row.revisionId, receiptId: row.receiptId };
}
function entry(input: unknown): RevisionDeliveryEntry {
  const row = kernelRecord(input, ["replies", "matrix", "reportIds", "groupObservations", "overallObservations", "unitsObservations"]);
  if (!Array.isArray(row.reportIds) || row.reportIds.length > 128 || new Set(row.reportIds).size !== row.reportIds.length) agentFail("invalid_record");
  const result: RevisionDeliveryEntry = { replies: identity(row.replies), matrix: identity(row.matrix),
    reportIds: row.reportIds.map(id => { agentId(id); return id; }) };
  for (const key of ["overallObservations", "unitsObservations"] as const) {
    if (row[key] === undefined) continue;
    const overall = kernelRecord(row[key], ["responseId", "bindingId"]);
    agentId(overall.responseId); agentId(overall.bindingId);
    result[key] = { responseId: overall.responseId, bindingId: overall.bindingId };
  }
  if (row.groupObservations !== undefined) {
    const detail = kernelRecord(row.groupObservations, ["itemId", "responseId", "resultRef", "newSourceRef", "group"]);
    agentId(detail.itemId);
    if (detail.responseId !== undefined) agentId(detail.responseId);
    result.groupObservations = { itemId: detail.itemId, ...(detail.responseId ? { responseId: detail.responseId } : {}),
      resultRef: parseResultsSourceRef(detail.resultRef), newSourceRef: parseResultsSourceRef(detail.newSourceRef),
      group: parseTableJoinObservationGroup(detail.group) };
  }
  return result;
}
function validDocumentText(value: string) {
  if (!value.isWellFormed()) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13 || code === 127 || code === 0xfffe || code === 0xffff) return false;
  }
  return true;
}
export function trackedOptions(input: unknown) {
  const { baseRevisionId, author, includeChanges, includeEvidence } = kernelRecord(input,
    ["baseRevisionId", "author", "includeChanges", "includeEvidence"]);
  agentId(baseRevisionId);
  checkRevisionAuthor(author);
  if (!validDocumentText(author) || typeof includeChanges !== "boolean" || typeof includeEvidence !== "boolean") agentFail("invalid_record");
  return { baseRevisionId, author, includeChanges, includeEvidence };
}
export function revisionOptions(input: unknown, draft = false): RevisionDeliveryOptions {
  const row = kernelRecord(input, ["entries", "document", "figureGroupObservations", "wordReplies", "baseHistoryId", "tracked", "correction"]);
  if (!Array.isArray(row.entries) || (!draft && !row.entries.length) || row.entries.length > 128) agentFail("invalid_record");
  const entries = row.entries.map(entry);
  const options = kernelRecord(row.document, ["name", "description", "title", "preface", "groupBy", "includeLocation", "includeEvidence", "includeAttachments", "includeHistory", "docx", "pdf"]);
  kernelText(options.name, 1024); kernelText(options.title, 2048); kernelText(options.description, 16_384, true); kernelText(options.preface, 65_536, true);
  if (![options.name, options.title, options.description, options.preface].every(validDocumentText) ||
      (options.groupBy !== "none" && options.groupBy !== "round" && options.groupBy !== "source") ||
      typeof options.includeLocation !== "boolean" || typeof options.includeEvidence !== "boolean" ||
      (options.includeHistory !== undefined && typeof options.includeHistory !== "boolean") ||
      typeof options.includeAttachments !== "boolean" || typeof options.docx !== "boolean" || typeof options.pdf !== "boolean") agentFail("invalid_record");
  const result: RevisionDeliveryOptions = { entries, document: { name: options.name, title: options.title, description: options.description,
    preface: options.preface, groupBy: options.groupBy, includeLocation: options.includeLocation, includeEvidence: options.includeEvidence,
    includeAttachments: options.includeAttachments, ...(options.includeHistory === undefined ? {} : { includeHistory: options.includeHistory }),
    docx: options.docx, pdf: options.pdf } };
  if (row.baseHistoryId !== undefined) { agentId(row.baseHistoryId); result.baseHistoryId = row.baseHistoryId; }
  if (row.tracked !== undefined) result.tracked = trackedOptions(row.tracked);
  if (row.correction !== undefined) {
    const {historyId, includeRecords, numberedReferences, beforeRefs, afterRefs} = kernelRecord(row.correction,
      ["historyId","includeRecords","numberedReferences","beforeRefs","afterRefs"]);
    if (numberedReferences !== undefined && typeof numberedReferences !== "boolean") agentFail("invalid_record");
    agentId(historyId);
    const pair = (value:unknown) => {
      if (!Array.isArray(value) || value.length !== 2) agentFail("invalid_record");
      return value.map(ref => parseResultsSourceRef(ref));
    };
    if (typeof includeRecords !== "boolean" || result.baseHistoryId !== historyId ||
        entries.length !== 1 || !result.tracked || row.wordReplies || row.figureGroupObservations ||
        entries.some(e => e.unitsObservations ?? e.groupObservations ?? e.overallObservations ?? e.reportIds.length))
      agentFail("relation_mismatch");
    const before = pair(beforeRefs), after = pair(afterRefs);
    if (new Set([...before, ...after].map(ref => ref.runId)).size !== 4) agentFail("relation_mismatch");
    result.correction = {historyId, includeRecords, beforeRefs:before, afterRefs:after,
      ...(numberedReferences === undefined ? {} : { numberedReferences })};
  }
  if (row.figureGroupObservations !== undefined) {
    const figure = kernelRecord(row.figureGroupObservations, ["blockId", "group"]);
    agentId(figure.blockId);
    result.figureGroupObservations = { blockId: figure.blockId, group: parseTableJoinObservationGroup(figure.group) };
  }
  if (row.wordReplies && typeof row.wordReplies === "object" && "threads" in row.wordReplies) {
    const { mode, author, threads } = kernelRecord(row.wordReplies, ["mode", "author", "threads"]);
    if (mode !== "selected_manuscript") agentFail("invalid_record");
    checkRevisionAuthor(author);
    const selected = parseWordDiscussionThreads(threads);
    for (const discussion of selected) {
      if (entries.filter(e => e.replies.revisionId === discussion.replyRevisionId).length !== 1) agentFail("relation_mismatch");
    }
    result.wordReplies = { mode, author, threads: selected };
  } else if (row.wordReplies !== undefined) {
    const word = kernelRecord(row.wordReplies, ["mode", "author", "sourceCandidateId", "indexCandidateId", "indexDigest", "historyId", "replyRevisionId", "relocations"]);
    if (word.relocations !== undefined) {
      if (word.mode !== "selected_manuscript") agentFail("invalid_record");
      parseWordThreadRelocations(word.relocations);
    }
    if (word.mode !== undefined && word.mode !== "append" && word.mode !== "selected_manuscript") agentFail("invalid_record");
    if (word.mode !== "selected_manuscript") kernelText(word.author, 512);
    else if (word.author !== undefined) agentFail("invalid_record");
    if (word.mode) {
      agentId(word.sourceCandidateId); agentId(word.indexCandidateId);
      if (typeof word.indexDigest !== "string" || !/^[a-f0-9]{64}$/.test(word.indexDigest)) agentFail("invalid_record");
    } else if (word.sourceCandidateId !== undefined || word.indexCandidateId !== undefined || word.indexDigest !== undefined) agentFail("invalid_record");
    if (word.historyId !== undefined) agentId(word.historyId);
    if (word.replyRevisionId !== undefined || entries.length > 1) {
      agentId(word.replyRevisionId);
      if (!entries.some(row => row.replies.revisionId === word.replyRevisionId)) agentFail("relation_mismatch");
    }
    result.wordReplies = { ...structuredClone(word), replyRevisionId: word.replyRevisionId ?? entries[0]?.replies.revisionId ?? agentFail("relation_mismatch") };
  }
  return result;
}
