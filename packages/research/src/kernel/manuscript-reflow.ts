import { KernelFault, freezeKernel, kernelId, kernelInteger, kernelRecord, kernelSha, kernelText } from "./records.js";

export const MANUSCRIPT_EXTERNAL_SNAPSHOT_FORMAT = "sestina-manuscript-external-snapshot" as const;
export const MANUSCRIPT_EXTERNAL_SNAPSHOT_SCHEMA = "1.0.0" as const;
export type ManuscriptExternalFileFormat = "markdown" | "docx";
export type ManuscriptExternalAnchorStatus = "verified" | "missing" | "duplicate" | "moved" | "invalid" | "manual" | "unmapped" | "legacy_unmapped";
export type ManuscriptExternalLocator = string | { readonly [key: string]: string | number | boolean | null | readonly ManuscriptExternalLocator[] | ManuscriptExternalLocator };
export interface ManuscriptExternalIssue { readonly code: string; readonly message: string; readonly locator?: ManuscriptExternalLocator }
export interface ManuscriptExternalAuthorMetadata {
  readonly kind: "external_editor" | "unknown";
  readonly fileAuthor?: string | null;
  readonly revisionAuthors?: readonly string[];
}
export interface ManuscriptExternalWordRevision {
  readonly id: string;
  readonly bookmark: string;
  /** UTF-16 range in the block's frozen baseText. An insertion has start === end. */
  readonly start: number;
  readonly end: number;
  readonly deletedText: string;
  readonly insertedText: string;
}
export interface ManuscriptExternalFormatBlock {
  readonly sectionId: string;
  readonly blockId: string;
  readonly kind: string;
  readonly baseText: string;
  readonly externalText: string;
  readonly locator: ManuscriptExternalLocator;
  readonly anchorStatus: ManuscriptExternalAnchorStatus;
  readonly nodeKind: string;
  readonly sourceShapeDigest?: string;
  readonly baseFigureCaption?: string;
  readonly externalFigureCaption?: string;
  readonly baseFigureAuthorExplanation?: string;
  readonly externalFigureAuthorExplanation?: string;
  readonly wordRevisions?: readonly ManuscriptExternalWordRevision[];
}
export interface ManuscriptExternalComment {
  readonly commentId: string;
  readonly text: string;
  readonly externalQuote: string;
  readonly locator: ManuscriptExternalLocator;
  readonly sourceRange: { readonly start: number | null; readonly end: number | null; readonly coordinateSpace: "document_visible_text" | "anchored_node"; readonly bookmark?: string };
  readonly mapping: {
    readonly status: "confirmed_candidate" | "requires_confirmation" | "unsupported" | "orphaned";
    readonly sectionId?: string;
    readonly blockId?: string;
    readonly nodeId?: string;
    readonly field: "text" | "figureCaption" | "figureAuthorExplanation" | "tableCell" | null;
    readonly cell?: { readonly row: number; readonly column: number };
    readonly start?: number;
    readonly end?: number;
    readonly quote?: string;
    readonly reasonCodes: readonly string[];
  };
  readonly reportedAuthor?: { readonly author: string | null; readonly initials: string | null };
  readonly reportedDate?: string;
  readonly externalState: {
    readonly resolved: boolean | null;
    readonly threaded: boolean;
    readonly parentCommentId?: string;
    readonly replies: readonly { readonly commentId: string; readonly parentCommentId: string; readonly text: string; readonly reportedAuthor?: { readonly author: string | null; readonly initials: string | null }; readonly reportedDate?: string }[];
    readonly unsupportedParts: readonly string[];
  };
}
export interface ManuscriptExternalUnmappedBlock {
  readonly id: string;
  readonly text: string;
  readonly reason: string;
  readonly locator?: ManuscriptExternalLocator;
}
export interface ManuscriptExternalFormatResult {
  readonly format: ManuscriptExternalFileFormat;
  readonly parserVersion: string;
  readonly rawDigest: string;
  readonly rawBytes: number;
  readonly authorMetadata: ManuscriptExternalAuthorMetadata;
  readonly blocks: readonly ManuscriptExternalFormatBlock[];
  readonly comments: readonly ManuscriptExternalComment[];
  readonly unmapped: readonly ManuscriptExternalUnmappedBlock[];
  readonly unsupported: readonly ManuscriptExternalIssue[];
  readonly warnings: readonly ManuscriptExternalIssue[];
}
export interface ManuscriptExternalBaseline {
  readonly projectId: string;
  readonly manuscriptId: string;
  readonly draftId: string;
  readonly artifactId: string;
  readonly revisionId: string;
  readonly receiptId: string;
  readonly revisionDigest: string;
  readonly candidateId: string;
  readonly projectionHash: string;
}
export interface ManuscriptExternalSnapshot {
  readonly format: typeof MANUSCRIPT_EXTERNAL_SNAPSHOT_FORMAT;
  readonly schemaVersion: typeof MANUSCRIPT_EXTERNAL_SNAPSHOT_SCHEMA;
  readonly projectId: string;
  readonly manuscriptId: string;
  readonly snapshotId: string;
  readonly rawCandidateId: string;
  readonly fileFormat: ManuscriptExternalFileFormat;
  readonly name: string;
  readonly createdAt: string;
  readonly rawDigest: string;
  readonly parserVersion: string;
  readonly baseline: ManuscriptExternalBaseline;
  readonly authorMetadata: ManuscriptExternalAuthorMetadata;
  readonly blocks: readonly ManuscriptExternalFormatBlock[];
  readonly comments: readonly ManuscriptExternalComment[];
  readonly unmapped: readonly ManuscriptExternalUnmappedBlock[];
  readonly unsupported: readonly ManuscriptExternalIssue[];
  readonly warnings: readonly ManuscriptExternalIssue[];
}
export interface ManuscriptExternalMapping {
  readonly unmappedId: string;
  readonly sectionId: string;
  readonly blockId: string;
}
export type ManuscriptExternalResolutionKind = "external" | "local" | "merge";
export interface ManuscriptExternalResolution {
  readonly sectionId: string;
  readonly blockId: string;
  readonly choice: ManuscriptExternalResolutionKind;
  readonly mergedText?: string;
  readonly mergedFigureCaption?: string;
  readonly mergedFigureAuthorExplanation?: string;
}

function jsonObject(value: unknown, maxBytes = 16_384): ManuscriptExternalLocator {
  let json: string;
  try { json = JSON.stringify(value); } catch { throw new KernelFault("invalid_record"); }
  if (typeof json !== "string" || Buffer.byteLength(json) > maxBytes) throw new KernelFault("invalid_record");
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { throw new KernelFault("invalid_record"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new KernelFault("invalid_record");
  return freezeKernel(parsed) as ManuscriptExternalLocator;
}
function parseLocator(value: unknown): ManuscriptExternalLocator {
  if (typeof value === "string") { kernelText(value, 8192, true); return value; }
  return jsonObject(value);
}
export function parseManuscriptExternalLocator(value: unknown): ManuscriptExternalLocator { return parseLocator(value); }
function parseIssue(value: unknown): ManuscriptExternalIssue {
  const v = kernelRecord(value, ["code", "message", "locator"]);
  kernelText(v.code, 128); kernelText(v.message, 4096, true);
  return { code: v.code, message: v.message, ...(v.locator !== undefined ? { locator: parseLocator(v.locator) } : {}) };
}
function parseAuthorMetadata(value: unknown): ManuscriptExternalAuthorMetadata {
  const v = kernelRecord(value, ["kind", "fileAuthor", "revisionAuthors"]);
  if (v.kind !== "external_editor" && v.kind !== "unknown") throw new KernelFault("invalid_record");
  if (v.fileAuthor !== undefined && v.fileAuthor !== null) kernelText(v.fileAuthor, 1024, true);
  if (v.revisionAuthors !== undefined && (!Array.isArray(v.revisionAuthors) || v.revisionAuthors.length > 128)) throw new KernelFault("invalid_record");
  v.revisionAuthors?.forEach(author => { kernelText(author, 1024, true); });
  return { kind: v.kind, ...(v.fileAuthor !== undefined ? { fileAuthor: v.fileAuthor } : {}), ...(v.revisionAuthors !== undefined ? { revisionAuthors: v.revisionAuthors } : {}) };
}
function parseWordRevisionId(value: unknown): string {
  if (typeof value !== "string" || !/^wordrev_[a-f0-9]{24}$/.test(value)) throw new KernelFault("invalid_record");
  return value;
}
export function parseManuscriptExternalWordRevisionIds(value: unknown): readonly string[] {
  const ids = boundedArray(value ?? [], 4096, parseWordRevisionId);
  if (new Set(ids).size !== ids.length) throw new KernelFault("invalid_record");
  return freezeKernel(ids.sort());
}
export function applyManuscriptExternalWordRevisions(baseText: string, revisions: readonly ManuscriptExternalWordRevision[]): string {
  let cursor = 0;
  const parts: string[] = [];
  for (const revision of [...revisions].sort((a, b) => a.start - b.start)) {
    const text = Array.from(revision.insertedText, character => "\\`*_~<>[]$#|".includes(character) ? `\\${character}` : character).join("");
    parts.push(baseText.slice(cursor, revision.start), text);
    cursor = revision.end;
  }
  return parts.join("") + baseText.slice(cursor);
}
function parseWordRevisions(value: unknown, baseText: string): ManuscriptExternalWordRevision[] {
  const revisions = boundedArray(value, 4096, raw => {
    const r = kernelRecord(raw, ["id", "bookmark", "start", "end", "deletedText", "insertedText"]);
    const id = parseWordRevisionId(r.id);
    if (typeof r.bookmark !== "string" || !/^sestina_n_[a-f0-9]{30,32}$/.test(r.bookmark)) throw new KernelFault("invalid_record");
    kernelInteger(r.start, 0); kernelInteger(r.end, 0);
    kernelText(r.deletedText, 2_097_152, true); kernelText(r.insertedText, 2_097_152, true);
    if (r.start > r.end || r.end > baseText.length || r.deletedText !== baseText.slice(r.start, r.end) ||
        r.deletedText === r.insertedText || /[\r\n\t]/.test(r.deletedText + r.insertedText) ||
        (r.start !== 0 && /[\uDC00-\uDFFF]/.test(baseText[r.start] ?? "")) || (r.end !== 0 && /[\uDC00-\uDFFF]/.test(baseText[r.end] ?? "")))
      throw new KernelFault("invalid_record");
    return { id, bookmark: r.bookmark, start: r.start, end: r.end, deletedText: r.deletedText, insertedText: r.insertedText };
  });
  if (revisions.some((revision, i) => {
    const previous = revisions[i - 1];
    return previous && (revision.start <= previous.start || revision.start < previous.end);
  }))
    throw new KernelFault("invalid_record");
  return revisions;
}
function parseExternalBlock(value: unknown): ManuscriptExternalFormatBlock {
  const b = kernelRecord(value, ["sectionId", "blockId", "kind", "baseText", "externalText", "locator", "anchorStatus", "nodeKind", "sourceShapeDigest", "baseFigureCaption", "externalFigureCaption", "baseFigureAuthorExplanation", "externalFigureAuthorExplanation", "wordRevisions"]);
  kernelText(b.sectionId, 128); kernelText(b.blockId, 128); kernelText(b.kind, 64); kernelText(b.nodeKind, 64);
  kernelText(b.baseText, 2_097_152, true); kernelText(b.externalText, 2_097_152, true);
  if (!["verified", "missing", "duplicate", "moved", "invalid", "manual", "unmapped", "legacy_unmapped"].includes(String(b.anchorStatus))) throw new KernelFault("invalid_record");
  if (b.sourceShapeDigest !== undefined) kernelSha(b.sourceShapeDigest);
  const optionalText = (key: string) => {
    const text = b[key];
    if (text === undefined) return undefined;
    kernelText(text, 16_384, true);
    return text;
  };
  const baseFigureCaption = optionalText("baseFigureCaption"), externalFigureCaption = optionalText("externalFigureCaption"),
    baseFigureAuthorExplanation = optionalText("baseFigureAuthorExplanation"), externalFigureAuthorExplanation = optionalText("externalFigureAuthorExplanation"),
    wordRevisions = b.wordRevisions === undefined ? undefined : parseWordRevisions(b.wordRevisions, b.baseText);
  if (wordRevisions && (!wordRevisions.length || b.anchorStatus !== "verified" || b.externalText !== b.baseText || b.nodeKind !== "markdown_block"))
    throw new KernelFault("invalid_record");
  return { sectionId: b.sectionId, blockId: b.blockId, kind: b.kind, baseText: b.baseText, externalText: b.externalText,
    locator: parseLocator(b.locator), anchorStatus: b.anchorStatus as ManuscriptExternalAnchorStatus, nodeKind: b.nodeKind,
    ...(b.sourceShapeDigest !== undefined ? { sourceShapeDigest: b.sourceShapeDigest } : {}),
    ...(baseFigureCaption !== undefined ? { baseFigureCaption } : {}),
    ...(externalFigureCaption !== undefined ? { externalFigureCaption } : {}),
    ...(baseFigureAuthorExplanation !== undefined ? { baseFigureAuthorExplanation } : {}),
    ...(externalFigureAuthorExplanation !== undefined ? { externalFigureAuthorExplanation } : {}),
    ...(wordRevisions ? { wordRevisions } : {}),
  };
}
function parseUnmapped(value: unknown): ManuscriptExternalUnmappedBlock {
  const u = kernelRecord(value, ["id", "text", "reason", "locator"]);
  kernelText(u.id, 128); kernelText(u.text, 2_097_152, true); kernelText(u.reason, 2048);
  return { id: u.id, text: u.text, reason: u.reason, ...(u.locator !== undefined ? { locator: parseLocator(u.locator) } : {}) };
}
function nullableOffset(value: unknown) {
  if (value === null) return null;
  kernelInteger(value, 0);
  if (value > 2_097_152) throw new KernelFault("invalid_record");
  return value;
}
function nullableReportedText(value: unknown): string | null {
  if (value === null) return null;
  kernelText(value, 1024, true);
  return value;
}
function optionalKernelText(value: unknown, max: number, empty = false): string | undefined {
  if (value === undefined) return undefined;
  kernelText(value, max, empty);
  return value;
}
function parseReportedCommentAuthor(value: unknown) {
  const author = kernelRecord(value, ["author", "initials"]);
  return { author: nullableReportedText(author.author), initials: nullableReportedText(author.initials) };
}
function parseExternalCommentMappingStatus(value: unknown): ManuscriptExternalComment["mapping"]["status"] {
  if (value === "confirmed_candidate" || value === "requires_confirmation" || value === "unsupported" || value === "orphaned") return value;
  throw new KernelFault("invalid_record");
}
function parseExternalCommentField(value: unknown): ManuscriptExternalComment["mapping"]["field"] {
  if (value === "text" || value === "figureCaption" || value === "figureAuthorExplanation" || value === "tableCell" || value === null) return value;
  throw new KernelFault("invalid_record");
}
function parseExternalComment(value: unknown): ManuscriptExternalComment {
  const c = kernelRecord(value, ["commentId", "text", "externalQuote", "locator", "sourceRange", "mapping", "reportedAuthor", "reportedDate", "externalState"]);
  kernelText(c.commentId, 128); kernelText(c.text, 2_097_152, true); kernelText(c.externalQuote, 2_097_152, true);
  const range = kernelRecord(c.sourceRange, ["start", "end", "coordinateSpace", "bookmark"]);
  const rangeStart = nullableOffset(range.start), rangeEnd = nullableOffset(range.end);
  if (!(range.coordinateSpace === "document_visible_text" || range.coordinateSpace === "anchored_node") ||
      (rangeStart !== null && rangeEnd !== null && rangeEnd < rangeStart)) throw new KernelFault("invalid_record");
  const bookmark = optionalKernelText(range.bookmark, 128);
  const rawMapping = kernelRecord(c.mapping, ["status", "sectionId", "blockId", "nodeId", "field", "cell", "start", "end", "quote", "reasonCodes"]);
  const mappingStatus = parseExternalCommentMappingStatus(rawMapping.status), field = parseExternalCommentField(rawMapping.field);
  const sectionId = optionalKernelText(rawMapping.sectionId, 128), blockId = optionalKernelText(rawMapping.blockId, 128), nodeId = optionalKernelText(rawMapping.nodeId, 128);
  let cell: { row: number; column: number } | undefined;
  if (rawMapping.cell !== undefined) {
    const position = kernelRecord(rawMapping.cell, ["row", "column"]); kernelInteger(position.row, 0); kernelInteger(position.column, 0);
    if (position.row > 100_000 || position.column > 100_000) throw new KernelFault("invalid_record");
    cell = { row: position.row, column: position.column };
  }
  const mappedStart = rawMapping.start !== undefined ? nullableOffset(rawMapping.start) : undefined,
    mappedEnd = rawMapping.end !== undefined ? nullableOffset(rawMapping.end) : undefined;
  if ((mappedStart === null || mappedEnd === null) || (mappedStart !== undefined && mappedEnd !== undefined && mappedEnd < mappedStart)) throw new KernelFault("invalid_record");
  const mappedQuote = optionalKernelText(rawMapping.quote, 2_097_152, true);
  const reasonCodes = boundedArray(rawMapping.reasonCodes, 128, reason => { kernelText(reason, 128); return reason; });
  if (new Set(reasonCodes).size !== reasonCodes.length) throw new KernelFault("invalid_record");
  if (mappingStatus === "confirmed_candidate" && (sectionId === undefined || blockId === undefined || field === null ||
      typeof mappedStart !== "number" || typeof mappedEnd !== "number" || mappedStart >= mappedEnd || mappedQuote !== c.externalQuote || range.coordinateSpace !== "anchored_node" || bookmark === undefined))
    throw new KernelFault("invalid_record");
  const state = kernelRecord(c.externalState, ["resolved", "threaded", "parentCommentId", "replies", "unsupportedParts"]);
  if (!(state.resolved === null || typeof state.resolved === "boolean") || typeof state.threaded !== "boolean") throw new KernelFault("invalid_record");
  const parentCommentId = optionalKernelText(state.parentCommentId, 128);
  const replies = boundedArray(state.replies, 4096, raw => {
    const reply = kernelRecord(raw, ["commentId", "parentCommentId", "text", "reportedAuthor", "reportedDate"]);
    kernelText(reply.commentId, 128); kernelText(reply.parentCommentId, 128); kernelText(reply.text, 2_097_152, true);
    if (reply.reportedDate !== undefined) kernelText(reply.reportedDate, 128, true);
    return { commentId: reply.commentId, parentCommentId: reply.parentCommentId, text: reply.text,
      ...(reply.reportedAuthor !== undefined ? { reportedAuthor: parseReportedCommentAuthor(reply.reportedAuthor) } : {}), ...(reply.reportedDate !== undefined ? { reportedDate: reply.reportedDate } : {}) };
  });
  const unsupportedParts = boundedArray(state.unsupportedParts, 128, raw => { kernelText(raw, 128); return raw; });
  if (!state.threaded && (parentCommentId !== undefined || replies.length)) throw new KernelFault("invalid_record");
  if (new Set(unsupportedParts).size !== unsupportedParts.length) throw new KernelFault("invalid_record");
  if (c.reportedAuthor !== undefined) parseReportedCommentAuthor(c.reportedAuthor);
  const reportedDate = optionalKernelText(c.reportedDate, 128, true);
  return {
    commentId: c.commentId, text: c.text, externalQuote: c.externalQuote, locator: parseLocator(c.locator),
    sourceRange: { start: rangeStart, end: rangeEnd, coordinateSpace: range.coordinateSpace, ...(bookmark !== undefined ? { bookmark } : {}) },
    mapping: { status: mappingStatus, ...(sectionId !== undefined ? { sectionId } : {}),
      ...(blockId !== undefined ? { blockId } : {}), ...(nodeId !== undefined ? { nodeId } : {}),
      field, ...(cell ? { cell } : {}), ...(mappedStart !== undefined ? { start: mappedStart } : {}),
      ...(mappedEnd !== undefined ? { end: mappedEnd } : {}), ...(mappedQuote !== undefined ? { quote: mappedQuote } : {}), reasonCodes },
    ...(c.reportedAuthor !== undefined ? { reportedAuthor: parseReportedCommentAuthor(c.reportedAuthor) } : {}), ...(reportedDate !== undefined ? { reportedDate } : {}),
    externalState: { resolved: state.resolved, threaded: state.threaded, ...(parentCommentId !== undefined ? { parentCommentId } : {}), replies, unsupportedParts },
  };
}
function boundedArray<T>(value: unknown, limit: number, parse: (input: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > limit) throw new KernelFault("invalid_record");
  return value.map(parse);
}
function validateWordRevisionIds(blocks: readonly ManuscriptExternalFormatBlock[], format: ManuscriptExternalFileFormat) {
  const ids = blocks.flatMap(block => block.wordRevisions?.map(revision => revision.id) ?? []);
  if ((ids.length && format !== "docx") || ids.length > 4096 || new Set(ids).size !== ids.length) throw new KernelFault("invalid_record");
}

export function parseManuscriptExternalFormatResult(input: unknown): ManuscriptExternalFormatResult {
  const v = kernelRecord(input, ["format", "parserVersion", "rawDigest", "rawBytes", "authorMetadata", "blocks", "comments", "unmapped", "unsupported", "warnings"]);
  if (v.format !== "markdown" && v.format !== "docx") throw new KernelFault("invalid_record");
  kernelText(v.parserVersion, 160); kernelSha(v.rawDigest); kernelInteger(v.rawBytes, 0);
  const blocks = boundedArray(v.blocks, 20_000, parseExternalBlock), comments = boundedArray(v.comments ?? [], 20_000, parseExternalComment), unmapped = boundedArray(v.unmapped, 20_000, parseUnmapped), unsupported = boundedArray(v.unsupported, 4096, parseIssue), warnings = boundedArray(v.warnings, 4096, parseIssue);
  validateWordRevisionIds(blocks, v.format);
  if (new Set(blocks.map(block => `${block.sectionId}\0${block.blockId}`)).size !== blocks.length || new Set(unmapped.map(block => block.id)).size !== unmapped.length) throw new KernelFault("invalid_record");
  return freezeKernel({ format: v.format, parserVersion: v.parserVersion, rawDigest: v.rawDigest, rawBytes: v.rawBytes,
    authorMetadata: parseAuthorMetadata(v.authorMetadata), blocks, comments, unmapped, unsupported, warnings });
}
export function parseManuscriptExternalSnapshot(input: unknown, projectId?: string): ManuscriptExternalSnapshot {
  const v = kernelRecord(input, ["format", "schemaVersion", "projectId", "manuscriptId", "snapshotId", "rawCandidateId", "fileFormat", "name", "createdAt", "rawDigest", "parserVersion", "baseline", "authorMetadata", "blocks", "comments", "unmapped", "unsupported", "warnings"]);
  if (v.format !== MANUSCRIPT_EXTERNAL_SNAPSHOT_FORMAT || v.schemaVersion !== MANUSCRIPT_EXTERNAL_SNAPSHOT_SCHEMA || (v.fileFormat !== "markdown" && v.fileFormat !== "docx")) throw new KernelFault("invalid_record");
  kernelId(v.projectId, "rprj_"); if (projectId && projectId !== v.projectId) throw new KernelFault("relation_mismatch");
  kernelId(v.manuscriptId, "rman_");
  kernelSha(v.snapshotId);
  if (typeof v.rawCandidateId !== "string" || !/^mat_[a-f0-9]{32}$/.test(v.rawCandidateId)) throw new KernelFault("invalid_record");
  kernelText(v.name, 200); kernelText(v.createdAt, 64); kernelText(v.parserVersion, 160); kernelSha(v.rawDigest);
  const b = kernelRecord(v.baseline, ["projectId", "manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "revisionDigest", "candidateId", "projectionHash"]);
  kernelId(b.projectId, "rprj_"); kernelId(b.manuscriptId, "rman_"); kernelId(b.artifactId, "rart_"); kernelId(b.revisionId, "rrev_"); kernelText(b.draftId, 128); kernelText(b.receiptId, 128);
  kernelSha(b.revisionDigest); kernelSha(b.projectionHash);
  if (typeof b.candidateId !== "string" || !/^mat_[a-f0-9]{32}$/.test(b.candidateId)) throw new KernelFault("invalid_record");
  if (b.projectId !== v.projectId || b.manuscriptId !== v.manuscriptId) throw new KernelFault("relation_mismatch");
  const blocks = boundedArray(v.blocks, 20_000, parseExternalBlock), comments = boundedArray(v.comments ?? [], 20_000, parseExternalComment), unmapped = boundedArray(v.unmapped, 20_000, parseUnmapped), unsupported = boundedArray(v.unsupported, 4096, parseIssue), warnings = boundedArray(v.warnings, 4096, parseIssue);
  validateWordRevisionIds(blocks, v.fileFormat);
  if (new Set(blocks.map(block => `${block.sectionId}\0${block.blockId}`)).size !== blocks.length || new Set(unmapped.map(block => block.id)).size !== unmapped.length) throw new KernelFault("invalid_record");
  return freezeKernel({ format: MANUSCRIPT_EXTERNAL_SNAPSHOT_FORMAT, schemaVersion: MANUSCRIPT_EXTERNAL_SNAPSHOT_SCHEMA, projectId: v.projectId, manuscriptId: v.manuscriptId,
    snapshotId: v.snapshotId, rawCandidateId: v.rawCandidateId, fileFormat: v.fileFormat, name: v.name, createdAt: v.createdAt, rawDigest: v.rawDigest, parserVersion: v.parserVersion,
    baseline: { projectId: b.projectId, manuscriptId: b.manuscriptId, draftId: b.draftId, artifactId: b.artifactId, revisionId: b.revisionId, receiptId: b.receiptId,
      revisionDigest: b.revisionDigest, candidateId: b.candidateId, projectionHash: b.projectionHash },
    authorMetadata: parseAuthorMetadata(v.authorMetadata), blocks, comments, unmapped, unsupported, warnings });
}
export function parseManuscriptExternalMappings(input: unknown): readonly ManuscriptExternalMapping[] {
  const mappings = boundedArray(input ?? [], 20_000, raw => {
    const m = kernelRecord(raw, ["unmappedId", "sectionId", "blockId"]);
    kernelText(m.unmappedId, 128); kernelText(m.sectionId, 128); kernelText(m.blockId, 128);
    return { unmappedId: m.unmappedId, sectionId: m.sectionId, blockId: m.blockId };
  });
  if (new Set(mappings.map(m => m.unmappedId)).size !== mappings.length || new Set(mappings.map(m => `${m.sectionId}\0${m.blockId}`)).size !== mappings.length) throw new KernelFault("invalid_record");
  return freezeKernel(mappings);
}
export function parseManuscriptExternalResolutions(input: unknown): readonly ManuscriptExternalResolution[] {
  const resolutions = boundedArray(input ?? [], 20_000, raw => {
    const r = kernelRecord(raw, ["sectionId", "blockId", "choice", "mergedText", "mergedFigureCaption", "mergedFigureAuthorExplanation"]);
    kernelText(r.sectionId, 128); kernelText(r.blockId, 128);
    if (!["external", "local", "merge"].includes(String(r.choice))) throw new KernelFault("invalid_record");
    for (const key of ["mergedText", "mergedFigureCaption", "mergedFigureAuthorExplanation"]) if (r[key] !== undefined) kernelText(r[key], 2_097_152, true);
    if (r.choice === "merge" && r.mergedText === undefined && r.mergedFigureCaption === undefined && r.mergedFigureAuthorExplanation === undefined) throw new KernelFault("invalid_record");
    return { sectionId: r.sectionId, blockId: r.blockId, choice: r.choice as ManuscriptExternalResolutionKind,
      ...(r.mergedText !== undefined ? { mergedText: r.mergedText as string } : {}),
      ...(r.mergedFigureCaption !== undefined ? { mergedFigureCaption: r.mergedFigureCaption as string } : {}),
      ...(r.mergedFigureAuthorExplanation !== undefined ? { mergedFigureAuthorExplanation: r.mergedFigureAuthorExplanation as string } : {}),
    };
  });
  if (new Set(resolutions.map(r => `${r.sectionId}\0${r.blockId}`)).size !== resolutions.length) throw new KernelFault("invalid_record");
  return freezeKernel(resolutions);
}
