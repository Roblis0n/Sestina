import { decodeManuscriptRead, type ManuscriptAdoptionDto, type ManuscriptReadDto } from "./manuscript-dto.js";
import { decodeLocalJson } from "./kernel-dto.js";

const DOCX_COMMENT_TEXT_LIMIT = 2_097_152;
const DOCX_COMMENT_ROUND_TEXT_BYTES_LIMIT = 8_388_608;

export interface ExternalJsonObject { [key: string]: ExternalJsonValue }
export type ExternalJsonValue = string | number | boolean | null | readonly ExternalJsonValue[] | ExternalJsonObject;
export type ExternalLocatorDto = string | ExternalJsonObject;
export interface ExternalIssueDto { code: string; message: string; locator?: ExternalLocatorDto }
export interface ExternalUnmappedDto { id: string; text: string; reason: string; locator?: ExternalLocatorDto }
export interface ExternalCommentDto {
  commentId: string; text: string; externalQuote: string; locator: ExternalLocatorDto;
  sourceRange: { start: number | null; end: number | null; coordinateSpace: "document_visible_text" | "anchored_node"; bookmark?: string };
  mapping: {
    status: "confirmed_candidate" | "requires_confirmation" | "unsupported" | "orphaned";
    sectionId?: string; blockId?: string; nodeId?: string; field: "text" | "figureCaption" | "figureAuthorExplanation" | "tableCell" | null;
    cell?: { row: number; column: number }; start?: number; end?: number; quote?: string; reasonCodes: string[];
  };
  reportedAuthor?: { author: string | null; initials: string | null }; reportedDate?: string;
  externalState: {
    resolved: boolean | null; threaded: boolean; parentCommentId?: string;
    replies: { commentId: string; parentCommentId?: string; text: string; reportedAuthor?: { author: string | null; initials: string | null }; reportedDate?: string }[];
    unsupportedParts: string[];
  };
}
export interface ExternalMappingDto { unmappedId: string; sectionId: string; blockId: string }
export interface ExternalBaselineDto { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId: string; revisionDigest: string }
export interface ExternalWordRevisionDto {
  id: string; bookmark: string; start: number; end: number; deletedText: string; insertedText: string;
}
export interface ExternalSavedWordSelectionDto { draftId: string; wordRevisionIds: string[] }
export type ExternalWordHistoryDto = ExternalSavedWordSelectionDto & (
  { kind: "adopted"; adoption: ManuscriptAdoptionDto } | { kind: "draft" | "unconfirmed" }
);
export interface ExternalSnapshotDto {
  candidateId: string; format: "markdown" | "docx"; name: string; createdAt: string; rawDigest: string; parserVersion: string;
  baseline: ExternalBaselineDto; authorMetadata: Record<string, unknown>;
  comments: ExternalCommentDto[];
  unmapped: ExternalUnmappedDto[]; unsupported: ExternalIssueDto[]; warnings: ExternalIssueDto[];
  savedDraftIds?: string[];
  savedWordSelections?: ExternalSavedWordSelectionDto[];
  wordRevisionHistory?: ExternalWordHistoryDto[];
  wordRevisionHistoryIncomplete?: true;
}
export type ExternalCandidateSummaryDto = { candidateId: string; name: string; format: "markdown" | "docx"; createdAt: string; rawDigest: string; baselineDraftId: string; available?: true } | { candidateId: string; available: false; reason: string };
export interface ExternalBlockDto {
  sectionId: string; blockId: string; kind: string; baseText: string; currentText: string; externalText: string;
  status: "unchanged" | "external_only" | "local_only" | "conflict" | "converged" | "word_merged"; impacts: string[];
  baseFigureCaption?: string; currentFigureCaption?: string; externalFigureCaption?: string;
  baseFigureAuthorExplanation?: string; currentFigureAuthorExplanation?: string; externalFigureAuthorExplanation?: string;
  wordRevisions?: ExternalWordRevisionDto[];
  wordMerge?: { kind: "merged"; text: string; edits: { revisionId: string; start: number; end: number }[] } |
    { kind: "conflict"; revisionIds: string[]; reason: "overlap_or_ambiguous" | "source_changed" | "alignment_limit" };
}
export interface ExternalComparisonDto {
  snapshot: ExternalSnapshotDto; head: { draftId: string; adoption: ManuscriptAdoptionDto }; previewHash: string;
  blocks: ExternalBlockDto[]; unmapped: ExternalUnmappedDto[]; unsupported: ExternalIssueDto[]; warnings: ExternalIssueDto[];
}
export interface ExternalResolutionDto {
  sectionId: string; blockId: string; choice: "external" | "local" | "merge";
  mergedText?: string; mergedFigureCaption?: string; mergedFigureAuthorExplanation?: string;
}
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("invalid_manuscript_external_projection");
  return v as Record<string, unknown>;
};
const fail = () => { throw Error("invalid_manuscript_external_projection"); };
export function decodeExternalLocator(value: unknown): ExternalLocatorDto {
  if (typeof value === "string") {
    if (value.length > 8192) fail();
    return value;
  }
  let parsed: ReturnType<typeof decodeLocalJson>;
  try { parsed = decodeLocalJson(value); } catch { return fail(); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || JSON.stringify(parsed).length > 16_384) fail();
  return parsed as ExternalLocatorDto;
}
function strings(value: Record<string, unknown>, fields: string[]) {
  if (fields.some(field => typeof value[field] !== "string")) fail();
}
function array(value: unknown, limit = 20000): unknown[] { if (!Array.isArray(value) || value.length > limit) return fail(); return value; }
function issues(value: unknown) { for (const raw of array(value)) { const item = record(raw); strings(item, ["code", "message"]); if (item.locator !== undefined) decodeExternalLocator(item.locator); } }
function unmapped(value: unknown) { const ids = new Set<string>(); for (const raw of array(value)) { const item = record(raw); strings(item, ["id", "text", "reason"]); if (item.locator !== undefined) decodeExternalLocator(item.locator); if (ids.has(String(item.id))) fail(); ids.add(String(item.id)); } }
function digest(value: unknown) { if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail(); }
function wordRevisionIds(value: unknown): string[] {
  const ids = array(value);
  if (ids.some(id => typeof id !== "string" || !/^wordrev_[a-f0-9]{24}$/.test(id)) || new Set(ids).size !== ids.length) fail();
  return ids as string[];
}
function commentAuthor(value: unknown): ExternalCommentDto["reportedAuthor"] {
  const author = record(value);
  if (!(author.author === null || typeof author.author === "string") || !(author.initials === null || typeof author.initials === "string")) fail();
  return author as ExternalCommentDto["reportedAuthor"];
}
function comments(value: unknown): ExternalCommentDto[] {
  const parsed = array(value).map(raw => {
    const row = record(raw), range = record(row.sourceRange), mapping = record(row.mapping), state = record(row.externalState);
    strings(row, ["commentId", "text", "externalQuote"]);
    if ((row.text as string).length > DOCX_COMMENT_TEXT_LIMIT || (row.externalQuote as string).length > DOCX_COMMENT_TEXT_LIMIT) fail();
    const locator = decodeExternalLocator(row.locator);
    if (!(range.start === null || Number.isSafeInteger(range.start) && Number(range.start) >= 0) || !(range.end === null || Number.isSafeInteger(range.end) && Number(range.end) >= 0) || range.start !== null && range.end !== null && Number(range.end) < Number(range.start) || !["document_visible_text", "anchored_node"].includes(String(range.coordinateSpace)) || range.bookmark !== undefined && typeof range.bookmark !== "string") fail();
    if (!["confirmed_candidate", "requires_confirmation", "unsupported", "orphaned"].includes(String(mapping.status)) || !["text", "figureCaption", "figureAuthorExplanation", "tableCell", null].includes(mapping.field as string | null) || !Array.isArray(mapping.reasonCodes) || mapping.reasonCodes.some(code => typeof code !== "string")) fail();
    for (const field of ["sectionId", "blockId", "nodeId", "quote"]) if (mapping[field] !== undefined && typeof mapping[field] !== "string") fail();
    if (typeof mapping.quote === "string" && mapping.quote.length > DOCX_COMMENT_TEXT_LIMIT) fail();
    for (const field of ["start", "end"]) if (mapping[field] !== undefined && (!Number.isSafeInteger(mapping[field]) || Number(mapping[field]) < 0)) fail();
    if (mapping.start !== undefined && mapping.end !== undefined && Number(mapping.end) < Number(mapping.start)) fail();
    let cell: ExternalCommentDto["mapping"]["cell"];
    if (mapping.cell !== undefined) { const value = record(mapping.cell); if (!Number.isSafeInteger(value.row) || Number(value.row) < 0 || !Number.isSafeInteger(value.column) || Number(value.column) < 0 || mapping.field !== "tableCell") fail(); cell = value as ExternalCommentDto["mapping"]["cell"]; }
    if (mapping.field === "tableCell" && !cell) fail();
    if (!(state.resolved === null || typeof state.resolved === "boolean") || typeof state.threaded !== "boolean" || !Array.isArray(state.replies) || !Array.isArray(state.unsupportedParts) || state.unsupportedParts.some(part => typeof part !== "string") || state.parentCommentId !== undefined && typeof state.parentCommentId !== "string") fail();
    const reasonCodes = mapping.reasonCodes as string[], unsupportedParts = state.unsupportedParts as string[];
    const replies = array(state.replies).map(replyRaw => {
      const reply = record(replyRaw); strings(reply, ["commentId", "text"]);
      if ((reply.text as string).length > DOCX_COMMENT_TEXT_LIMIT) fail();
      if (reply.parentCommentId !== undefined && typeof reply.parentCommentId !== "string") fail();
      if (reply.reportedDate !== undefined && typeof reply.reportedDate !== "string") fail();
      return { ...reply, ...(reply.reportedAuthor !== undefined ? { reportedAuthor: commentAuthor(reply.reportedAuthor) } : {}) } as ExternalCommentDto["externalState"]["replies"][number];
    });
    if (row.reportedDate !== undefined && typeof row.reportedDate !== "string") fail();
    return { ...row, locator, sourceRange: range, mapping: { ...mapping, ...(cell ? { cell } : {}), reasonCodes: [...reasonCodes] }, externalState: { ...state, replies, unsupportedParts: [...unsupportedParts] }, ...(row.reportedAuthor !== undefined ? { reportedAuthor: commentAuthor(row.reportedAuthor) } : {}) } as ExternalCommentDto;
  });
  let textBytes = 0;
  const addTextBytes = (value: string) => {
    textBytes += new TextEncoder().encode(value).byteLength;
    if (textBytes > DOCX_COMMENT_ROUND_TEXT_BYTES_LIMIT) fail();
  };
  for (const comment of parsed) {
    addTextBytes(comment.text);
    addTextBytes(comment.externalQuote);
    for (const reply of comment.externalState.replies) addTextBytes(reply.text);
  }
  return parsed;
}
export function decodeExternalComments(value: unknown): ExternalCommentDto[] {
  return comments(value);
}
export function decodeExternalComment(value: unknown): ExternalCommentDto {
  const row = decodeExternalComments([value])[0];
  if (!row) return fail();
  return row;
}
export function decodeExternalSnapshot(value: unknown): ExternalSnapshotDto {
  const v = record(value); strings(v, ["candidateId", "format", "name", "createdAt", "rawDigest", "parserVersion"]);
  if (!["markdown", "docx"].includes(String(v.format))) fail();
  digest(v.rawDigest); const baseline = record(v.baseline);
  strings(baseline, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "revisionDigest"]); digest(baseline.revisionDigest);
  record(v.authorMetadata); unmapped(v.unmapped); issues(v.unsupported); issues(v.warnings);
  const parsedComments = comments(v.comments ?? []);
  if (v.savedDraftIds !== undefined && array(v.savedDraftIds).some(item => typeof item !== "string")) fail();
  if (v.savedWordSelections !== undefined) {
    const draftIds = new Set<string>();
    for (const raw of array(v.savedWordSelections)) {
      const selection = record(raw); strings(selection, ["draftId"]); wordRevisionIds(selection.wordRevisionIds);
      if (draftIds.has(String(selection.draftId))) fail();
      draftIds.add(String(selection.draftId));
    }
  }
  if (v.wordRevisionHistoryIncomplete !== undefined && v.wordRevisionHistoryIncomplete !== true) fail();
  if (v.wordRevisionHistory !== undefined) {
    const selections = new Map((v.savedWordSelections as ExternalSavedWordSelectionDto[] | undefined)?.map(item => [item.draftId, new Set(item.wordRevisionIds)]));
    const seen = new Set<string>();
    for (const raw of array(v.wordRevisionHistory)) {
      const entry = record(raw); strings(entry, ["draftId"]);
      const draftId = String(entry.draftId), ids = wordRevisionIds(entry.wordRevisionIds);
      if (!["draft", "adopted", "unconfirmed"].includes(String(entry.kind)) || !ids.length || ids.some(id => !selections.get(draftId)?.has(id) || seen.has(`${draftId}:${id}`))) fail();
      for (const id of ids) seen.add(`${draftId}:${id}`);
      if (entry.kind === "adopted") {
        const adoption = record(entry.adoption);
        strings(adoption, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "reviewId", "revisionDigest"]); digest(adoption.revisionDigest);
        if (adoption.artifactKind !== "manuscript" || adoption.draftId !== draftId || adoption.manuscriptId !== baseline.manuscriptId || adoption.artifactId !== baseline.artifactId) fail();
      } else if (entry.adoption !== undefined) fail();
    }
  }
  return { ...v, comments: parsedComments } as unknown as ExternalSnapshotDto;
}
export function decodeExternalCandidates(value: unknown): { candidates: ExternalCandidateSummaryDto[] } {
  const v = record(value);
  for (const raw of array(v.candidates)) {
    const row = record(raw);
    if (row.available === false) { strings(row, ["candidateId", "reason"]); continue; }
    if (row.available !== undefined && row.available !== true) fail();
    strings(row, ["candidateId", "format", "name", "createdAt", "rawDigest", "baselineDraftId"]); digest(row.rawDigest); if (!["markdown", "docx"].includes(String(row.format))) fail();
  }
  return v as unknown as { candidates: ExternalCandidateSummaryDto[] };
}
export function decodeExternalComparison(value: unknown): ExternalComparisonDto {
  const v = record(value), snapshot = decodeExternalSnapshot(v.snapshot); digest(v.previewHash);
  const head = record(v.head), adoption = record(head.adoption); strings(head, ["draftId"]); strings(adoption, ["artifactId", "revisionId", "receiptId", "reviewId", "revisionDigest"]); digest(adoption.revisionDigest);
  const ids = new Set<string>(), revisionIds = new Set<string>();
  for (const raw of array(v.blocks)) {
    const block = record(raw); strings(block, ["sectionId", "blockId", "kind", "baseText", "currentText", "externalText", "status"]);
    if (!["unchanged", "external_only", "local_only", "conflict", "converged", "word_merged"].includes(String(block.status)) || array(block.impacts).some(item => typeof item !== "string")) fail();
    for (const field of ["baseFigureCaption", "currentFigureCaption", "externalFigureCaption", "baseFigureAuthorExplanation", "currentFigureAuthorExplanation", "externalFigureAuthorExplanation"]) if (block[field] !== undefined && typeof block[field] !== "string") fail();
    const blockRevisionIds = new Set<string>();
    if (block.wordRevisions !== undefined) for (const rawRevision of array(block.wordRevisions)) {
      const revision = record(rawRevision);
      strings(revision, ["id", "bookmark", "deletedText", "insertedText"]);
      wordRevisionIds([revision.id]);
      if (!(revision.bookmark as string).length || (revision.bookmark as string).length > 256 ||
        !Number.isSafeInteger(revision.start) || !Number.isSafeInteger(revision.end) || Number(revision.start) < 0 ||
        Number(revision.end) < Number(revision.start) || Number(revision.end) > (block.baseText as string).length ||
        (block.baseText as string).slice(Number(revision.start), Number(revision.end)) !== revision.deletedText ||
        revisionIds.has(String(revision.id))) fail();
      revisionIds.add(String(revision.id));
      blockRevisionIds.add(String(revision.id));
    }
    const merge = block.wordMerge === undefined ? undefined : record(block.wordMerge);
    if (block.status === "word_merged" && merge?.kind !== "merged") fail();
    if (merge?.kind === "merged") {
      const text = merge.text;
      if (typeof text !== "string" || !["word_merged", "external_only", "unchanged"].includes(String(block.status))) return fail();
      const edits = array(merge.edits), editedIds = new Set<string>();
      let end = 0;
      for (const rawEdit of edits) {
        const edit = record(rawEdit), revisionId = String(edit.revisionId);
        if (!blockRevisionIds.has(revisionId) || editedIds.has(revisionId) || !Number.isSafeInteger(edit.start) || !Number.isSafeInteger(edit.end) ||
          Number(edit.start) < end || Number(edit.end) < Number(edit.start) || Number(edit.end) > text.length) fail();
        editedIds.add(revisionId); end = Number(edit.end);
      }
      if (!edits.length) fail();
    } else if (merge?.kind === "conflict") {
      wordRevisionIds(merge.revisionIds);
      const ids = array(merge.revisionIds);
      if (!ids.length || ids.some(id => !blockRevisionIds.has(String(id))) || block.status !== "conflict" || !["overlap_or_ambiguous", "source_changed", "alignment_limit"].includes(String(merge.reason))) fail();
    } else if (merge) fail();
    const key = `${String(block.sectionId)}:${String(block.blockId)}`; if (ids.has(key)) fail(); ids.add(key);
  }
  unmapped(v.unmapped); issues(v.unsupported); issues(v.warnings);
  return { ...v, snapshot } as unknown as ExternalComparisonDto;
}
export function decodeExternalSave(value: unknown): { changed: boolean; read: ManuscriptReadDto | null } {
  const v = record(value); if (typeof v.changed !== "boolean") fail();
  if (v.read !== null) decodeManuscriptRead(v.read);
  if (v.changed && v.read === null) fail();
  return v as unknown as { changed: boolean; read: ManuscriptReadDto | null };
}
