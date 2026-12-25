import { createHash } from "node:crypto";
import { posix as path } from "node:path";
import { unzipSync } from "fflate";
import { SaxesParser } from "saxes";
import { applyManuscriptExternalWordRevisions, manuscriptObjectNumbering, manuscriptObjectReferencePattern, renderManuscriptMarkdown, renderManuscriptObjectReferences, type ManuscriptDocument, type ManuscriptExternalWordRevision } from "@sestina/research";
import {
  createManuscriptDocxReflowManifest,
  type ManuscriptDocxReflowAnchor,
  type ManuscriptDocxReflowManifest,
  type ManuscriptExportBlock,
  type ManuscriptExportInlineNode,
  type ManuscriptExportMarkdownNode,
  type ManuscriptExportProjection,
  manuscriptDocxObjectAnchors,
  parseManuscriptMarkdown,
} from "./manuscript-document-export.js";

export const MANUSCRIPT_EXTERNAL_PARSER_VERSION = "1.0.11" as const;
export const MANUSCRIPT_EXTERNAL_LIMITS = Object.freeze({
  sourceBytes: 32 * 1024 * 1024,
  zipEntries: 4096,
  expandedBytes: 64 * 1024 * 1024,
  zipEntryBytes: 32 * 1024 * 1024,
  compressionRatio: 2000,
  xmlPartBytes: 16 * 1024 * 1024,
  xmlTotalBytes: 64 * 1024 * 1024,
  xmlNodes: 500_000,
  textBytes: 32 * 1024 * 1024,
  blockTextBytes: 2 * 1024 * 1024,
  unmappedItems: 20_000,
});

export type ManuscriptExternalFormatErrorCode = "external_manuscript_encoding_invalid" | "external_manuscript_limit" | "external_manuscript_invalid";
export class ManuscriptExternalFormatError extends Error {
  constructor(readonly code: ManuscriptExternalFormatErrorCode, message: string) { super(message); this.name = "ManuscriptExternalFormatError"; }
}

export interface ManuscriptExternalFormatBlock {
  readonly sectionId: string;
  readonly blockId: string;
  readonly kind: string;
  readonly baseText: string;
  readonly externalText: string;
  readonly locator: ManuscriptExternalLocator;
  readonly anchorStatus: "verified" | "missing" | "duplicate" | "moved" | "invalid" | "manual" | "unmapped" | "legacy_unmapped";
  readonly nodeKind: string;
  readonly sourceShapeDigest?: string;
  readonly baseFigureCaption?: string;
  readonly externalFigureCaption?: string;
  readonly baseFigureAuthorExplanation?: string;
  readonly externalFigureAuthorExplanation?: string;
  readonly wordRevisions?: readonly ManuscriptExternalWordRevision[];
}
export type ManuscriptExternalLocator = string | Readonly<Record<string, string | number | boolean | null>>;
export interface ManuscriptExternalUnmapped { readonly id: string; readonly text: string; readonly reason: string; readonly locator?: ManuscriptExternalLocator }
export interface ManuscriptExternalIssue { readonly code: string; readonly message: string; readonly locator?: string }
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
export interface ManuscriptExternalFormatResult {
  readonly format: "markdown" | "docx";
  readonly parserVersion: typeof MANUSCRIPT_EXTERNAL_PARSER_VERSION;
  readonly rawDigest: string;
  readonly rawBytes: number;
  readonly blocks: readonly ManuscriptExternalFormatBlock[];
  readonly comments: readonly ManuscriptExternalComment[];
  readonly unmapped: readonly ManuscriptExternalUnmapped[];
  readonly unsupported: readonly ManuscriptExternalIssue[];
  readonly warnings: readonly ManuscriptExternalIssue[];
  readonly authorMetadata: { readonly kind: "external_editor" | "unknown"; readonly fileAuthor?: string | null; readonly revisionAuthors?: readonly string[] };
}

export interface ParseExternalManuscriptSnapshotInput {
  readonly bytes: Uint8Array;
  readonly format: "markdown" | "docx";
  readonly projection: ManuscriptExportProjection;
  readonly handoffManifest?: unknown;
  /** Exact, locally retrieved Markdown for the selected adopted baseline; never supplied by the external file. */
  readonly baseMarkdown?: string;
}

const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const utf8 = new TextDecoder("utf-8", { fatal: true });
const enc = new TextEncoder();
const b64u = (text: string) => Buffer.from(text, "utf8").toString("base64url");
const fromB64u = (text: string, limit = 2048) => {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length > limit) throw new Error("invalid locator encoding");
  const value = Buffer.from(text, "base64url");
  if (value.toString("base64url") !== text) throw new Error("non-canonical locator encoding");
  return utf8.decode(value);
};
const bookmarkId = (sectionId: string, blockId: string) => `mb_${sha(`${sectionId}\0${blockId}`).slice(0, 24)}`;

export interface ManuscriptMarkdownReflowManifest {
  readonly format: "sestina-manuscript-markdown-reflow";
  readonly schemaVersion: "1.0.0";
  readonly generatorVersion: string;
  readonly projectionHash: string;
  readonly identity: ManuscriptExportProjection["identity"];
  readonly blocks: readonly { readonly sectionId: string; readonly blockId: string; readonly kind: string; readonly baseTextDigest: string; readonly baseFigureCaptionDigest?: string; readonly baseFigureAuthorExplanationDigest?: string }[];
}

function requireProjection(input: unknown): ManuscriptExportProjection {
  if (typeof input !== "object" || input === null) throw new Error("invalid manuscript projection");
  const candidate = input as { kind?: unknown; sections?: unknown };
  if (candidate.kind !== "sestina-manuscript-export" || !Array.isArray(candidate.sections)) throw new Error("invalid manuscript projection");
  return input as ManuscriptExportProjection;
}

export function createManuscriptMarkdownReflowManifest(input: unknown): ManuscriptMarkdownReflowManifest {
  const projection = requireProjection(input);
  return {
    format: "sestina-manuscript-markdown-reflow", schemaVersion: "1.0.0", generatorVersion: "markdown-export/1",
    projectionHash: projection.projectionHash, identity: projection.identity,
    blocks: projection.sections.flatMap((section: ManuscriptExportProjection["sections"][number]) => section.blocks.map((block: ManuscriptExportBlock) => ({ sectionId: section.sectionId, blockId: block.blockId,
      kind: block.kind, baseTextDigest: sha(enc.encode(block.originalText)), ...(block.figure ? { baseFigureCaptionDigest: sha(enc.encode(block.figure.caption)), ...(block.figure.authorExplanation ? { baseFigureAuthorExplanationDigest: sha(enc.encode(block.figure.authorExplanation)) } : {}) } : {}) }))),
  };
}

/** Embed readable, non-authoritative locators around the exact stored block text. */
export function decorateManuscriptHandoffMarkdown(markdown: string, input: unknown): string {
  const projection = requireProjection(input);
  const manifest = createManuscriptMarkdownReflowManifest(projection);
  for (const section of projection.sections) for (const block of section.blocks) {
    const expected = block.figure
      ? [["figure-caption", markdownFigureAnchorId(section.sectionId, block.blockId, "figure-caption")], ...(block.figure.authorExplanation ? [["figure-explanation", markdownFigureAnchorId(section.sectionId, block.blockId, "figure-explanation")]] : [])] as const
      : [["block", bookmarkId(section.sectionId, block.blockId)]] as const;
    for (const [part, anchor] of expected) {
      const escaped = anchor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), count = [...markdown.matchAll(new RegExp(`<!-- sestina:${part}:start:${escaped}:`, "g"))].length;
      if (count !== 1) throw new Error(`the local Markdown renderer did not emit exactly one ${part} locator for ${section.sectionId}/${block.blockId}`);
    }
  }
  const manifestMarker = `<!-- sestina:manuscript-reflow/1:${b64u(JSON.stringify(manifest))} -->`;
  return `${manifestMarker}\n\n${markdown}`;
}

export function wrapManuscriptHandoffBlock(input: { sectionId: string; blockId: string; kind: string; part: "text" | "figure_caption" | "figure_author_explanation"; body: string }, projectionInput: unknown): string {
  const projection = requireProjection(projectionInput), block = projection.sections.find(section => section.sectionId === input.sectionId)?.blocks.find(item => item.blockId === input.blockId);
  if (block?.kind !== input.kind) throw new Error("the Markdown renderer block does not match the exact export projection");
  if (input.part === "text") {
    if (block.figure || block.originalText !== input.body) throw new Error("the Markdown renderer author text does not match the exact export projection");
    const anchor = bookmarkId(input.sectionId, input.blockId), digest = sha(enc.encode(block.originalText));
    return `<!-- sestina:block:start:${anchor}:${b64u(input.sectionId)}:${b64u(input.blockId)}:${digest} -->\n${input.body}\n<!-- sestina:block:end:${anchor} -->`;
  }
  if (!block.figure) throw new Error("a non-figure manuscript block cannot have figure text locators");
  const isCaption = input.part === "figure_caption", part = isCaption ? "figure-caption" : "figure-explanation", base = isCaption ? block.figure.caption : block.figure.authorExplanation;
  if (input.body !== escapeMarkdownInline(base)) throw new Error("the Markdown renderer figure text does not match the exact export projection");
  const anchor = markdownFigureAnchorId(input.sectionId, input.blockId, part), digest = sha(enc.encode(base));
  return `<!-- sestina:${part}:start:${anchor}:${b64u(input.sectionId)}:${b64u(input.blockId)}:${digest} -->${input.body}<!-- sestina:${part}:end:${anchor} -->`;
}

export function renderManuscriptHandoffMarkdown(document: ManuscriptDocument, projection: ManuscriptExportProjection, anchored = false): string {
  const reviewRequired = new Set(projection.sections.flatMap(section => section.blocks
    .filter(block => block.authorStatement?.status === "review_required").map(block => block.blockId)));
  const displayedDocument = { ...document, sections: document.sections.map(section => ({ ...section, blocks: section.blocks.map(block =>
    block.updateStatus === "needs_calibration" && reviewRequired.has(block.id) ? { ...block, updateStatus: "review_required" as const } : block,
  ) })) };
  const markdown = renderManuscriptMarkdown(displayedDocument, {
    includeOlsSourceStatus: true,
    ...(anchored ? { wrapBlock: block => wrapManuscriptHandoffBlock(block, projection) } : {}),
    wrapStructuredBlock: block => reviewRequired.has(block.blockId)
      ? `${block.body}\n\n> 作者说明待复核 / Author statement needs review.` : block.body,
  });
  return anchored ? decorateManuscriptHandoffMarkdown(markdown, projection) : markdown;
}

function markdownFigureAnchorId(sectionId: string, blockId: string, part: string) { return `mf_${sha(`${sectionId}\0${blockId}\0${part}`).slice(0, 24)}`; }
function escapeMarkdownInline(value: string) {
  let escaped = value.replaceAll("\\", "\\\\");
  for (const character of ["`", "*", "_", "{", "}", "[", "]", "(", ")", "#", "+", "-", ".", "!", "|", "~"])
    escaped = escaped.replaceAll(character, `\\${character}`);
  return escaped.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
function unescapeMarkdownInline(value: string) {
  const escapable = new Set(["\\", "`", "*", "_", "{", "}", "[", "]", "(", ")", "#", "+", "-", ".", "!", "|", "~", ">"]);
  return value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replace(/\\(.)/g, (match, character: string) => escapable.has(character) ? character : match);
}

function resultBase(format: "markdown" | "docx", bytes: Uint8Array) {
  return { format, parserVersion: MANUSCRIPT_EXTERNAL_PARSER_VERSION, rawDigest: sha(bytes), rawBytes: bytes.byteLength,
    authorMetadata: { kind: "external_editor" as const }, blocks: [] as ManuscriptExternalFormatBlock[], unmapped: [] as ManuscriptExternalUnmapped[],
    comments: [] as ManuscriptExternalComment[], unsupported: [] as ManuscriptExternalIssue[], warnings: [] as ManuscriptExternalIssue[] };
}
function addUnmapped(result: ReturnType<typeof resultBase>, text: string, reason: string, locator: ManuscriptExternalLocator) {
  if (!text && reason === "unmarked_empty") return;
  if (Buffer.byteLength(text, "utf8") > MANUSCRIPT_EXTERNAL_LIMITS.blockTextBytes) { addUnmappedChunks(result, text, reason, locator); return; }
  if (result.unmapped.length >= MANUSCRIPT_EXTERNAL_LIMITS.unmappedItems) throw new Error("external manuscript contains too many unmapped items");
  const locatorKey = typeof locator === "string" ? locator : JSON.stringify(locator);
  const id = `unmapped_${sha(`${result.rawDigest}\0${locatorKey}\0${sha(text)}`).slice(0, 24)}`;
  result.unmapped.push({ id, text, reason, ...(locator ? { locator } : {}) });
}
function addUnmappedChunks(result: ReturnType<typeof resultBase>, text: string, reason: string, locator: ManuscriptExternalLocator) {
  const max = 256 * 1024;
  if (text.length <= max) { addUnmapped(result, text, reason, locator); return; }
  let offset = 0, index = 0;
  while (offset < text.length) {
    let end = Math.min(text.length, offset + max);
    if (end < text.length) { const newline = text.lastIndexOf("\n", end); if (newline > offset) end = newline + 1; }
    const chunkLocator = typeof locator === "string" ? `${locator}:${index}` : { ...locator, chunk: index };
    index += 1; addUnmapped(result, text.slice(offset, end), reason, chunkLocator); offset = end;
  }
}

interface MdMarker { part: "text" | "figure_caption" | "figure_author_explanation"; anchor: string; sectionId: string; blockId: string; digest: string; start: number; end: number; text: string; markerStart: number; markerEnd: number }
const manifestPattern = /^\uFEFF?<!-- sestina:manuscript-reflow\/1:([A-Za-z0-9_-]+) -->\r?\n(?:\r?\n)?/;
const blockStartPattern = /<!-- sestina:block:start:([A-Za-z0-9_]+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):([a-f0-9]{64}) -->\r?\n/g;
const figureCaptionStartPattern = /<!-- sestina:figure-caption:start:([A-Za-z0-9_]+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):([a-f0-9]{64}) -->/g;
const figureExplanationStartPattern = /<!-- sestina:figure-explanation:start:([A-Za-z0-9_]+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):([a-f0-9]{64}) -->/g;

function parseMarkdown(bytes: Uint8Array, projection: ManuscriptExportProjection, handoffManifest: unknown, baseMarkdown?: string): ManuscriptExternalFormatResult {
  if (bytes.byteLength > MANUSCRIPT_EXTERNAL_LIMITS.sourceBytes) throw new Error("Markdown snapshot exceeds the size limit");
  let source: string;
  try { source = utf8.decode(bytes); } catch { throw new ManuscriptExternalFormatError("external_manuscript_encoding_invalid", "Markdown snapshot is not valid UTF-8"); }
  const result = resultBase("markdown", bytes), manifestMatch = manifestPattern.exec(source), localManifest = createManuscriptMarkdownReflowManifest(projection);
  const objectNumbers = manuscriptObjectNumbering({
    language: projection.identity.language,
    sections: projection.sections.map(section => ({ blocks: section.blocks.map(block => ({ id: block.blockId, kind: block.kind })) })),
  });
  const renderedText = (text: string) => renderManuscriptObjectReferences(text, objectNumbers, projection.identity.language);
  const restoreReferences = (baseline: string, candidate: string): string | null => {
    if (candidate === renderedText(baseline)) return baseline;
    const tokens = [...new Set([...baseline.matchAll(manuscriptObjectReferencePattern())].map(match => match[0]))];
    for (const token of tokens) {
      const rendered = renderedText(token);
      if (!rendered.includes("](#sestina-") || baseline.includes(rendered) ||
          candidate.split(rendered).length !== baseline.split(token).length) return null;
      candidate = candidate.replaceAll(rendered, token);
    }
    return candidate;
  };
  if (!manifestMatch) {
    for (const chunk of splitMarkdownCandidates(source)) addUnmapped(result, chunk.text, "legacy_markdown_requires_explicit_block_mapping", `markdown:line:${chunk.startLine}-${chunk.endLine}`);
    return result;
  }
  let manifest: unknown;
  try { manifest = JSON.parse(fromB64u(manifestMatch[1] ?? "", 4 * 1024 * 1024)) as unknown; }
  catch { throw new Error("Markdown handoff manifest is malformed"); }
  if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest) || JSON.stringify(manifest) !== JSON.stringify(localManifest)) {
    result.unsupported.push({ code: "handoff_baseline_mismatch", message: "The handoff locator does not match the selected local manuscript revision." });
    addUnmappedChunks(result, source.slice(manifestMatch[0].length), "handoff_manifest_does_not_match_selected_local_baseline", "markdown:document");
    return result;
  }
  if (handoffManifest !== undefined && JSON.stringify(handoffManifest) !== JSON.stringify(localManifest))
    result.warnings.push({ code: "external_manifest_ignored", message: "A separately supplied external manifest did not replace the local projection used for identity and baseline verification." });

  const starts: { part: MdMarker["part"]; anchor: string; sectionId: string; blockId: string; digest: string; markerStart: number; bodyStart: number; markerText: string }[] = [];
  const collectStarts = (pattern: RegExp, part: MdMarker["part"]) => {
    pattern.lastIndex = manifestMatch[0].length; let match: RegExpExecArray | null;
    while ((match = pattern.exec(source))) {
      let sectionId: string, blockId: string;
      try { sectionId = fromB64u(match[2] ?? ""); blockId = fromB64u(match[3] ?? ""); }
      catch { result.unsupported.push({ code: "malformed_anchor", message: "A Markdown block locator is malformed.", locator: `markdown:${match.index}` }); continue; }
      if (sectionId.length > 128 || blockId.length > 128 || !sectionId || !blockId) { result.unsupported.push({ code: "malformed_anchor", message: "A Markdown block locator contains an invalid identity.", locator: `markdown:${match.index}` }); continue; }
      starts.push({ part, anchor: match[1] ?? "", sectionId, blockId, digest: match[4] ?? "", markerStart: match.index, bodyStart: match.index + match[0].length, markerText: match[0] });
    }
  };
  collectStarts(blockStartPattern, "text"); collectStarts(figureCaptionStartPattern, "figure_caption"); collectStarts(figureExplanationStartPattern, "figure_author_explanation");
  // The collectors use part-specific regular expressions. Reorder their results by
  // the source offsets before pairing so rendered body/figure/body order is retained.
  // RegExp indices are UTF-16 offsets, matching String.slice below.
  starts.sort((left, right) => left.markerStart - right.markerStart);
  const rows: MdMarker[] = [];
  const pairEnd = (marker: (typeof starts)[number]) => {
    const partName = marker.part === "text" ? "block" : marker.part === "figure_caption" ? "figure-caption" : "figure-explanation", escaped = marker.anchor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const endPattern = marker.part === "text" ? new RegExp(`\\r?\\n<!-- sestina:${partName}:end:${escaped} -->`, "g") : new RegExp(`<!-- sestina:${partName}:end:${escaped} -->`, "g");
    endPattern.lastIndex = marker.bodyStart; const end = endPattern.exec(source); if (!end) return null;
    const bodyEnd = marker.part === "text" ? end.index : end.index;
    return { bodyEnd, markerEnd: end.index + end[0].length };
  };
  const keyFor = (marker: { part: string; anchor: string }) => `${marker.part}\0${marker.anchor}`;
  const startCounts = new Map<string, number>(), endCounts = new Map<string, number>();
  for (const marker of starts) startCounts.set(keyFor(marker), (startCounts.get(keyFor(marker)) ?? 0) + 1);
  for (const marker of starts) {
    const partName = marker.part === "text" ? "block" : marker.part === "figure_caption" ? "figure-caption" : "figure-explanation", escaped = marker.anchor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      endPattern = marker.part === "text" ? new RegExp(`\\r?\\n<!-- sestina:${partName}:end:${escaped} -->`, "g") : new RegExp(`<!-- sestina:${partName}:end:${escaped} -->`, "g");
    endCounts.set(keyFor(marker), [...source.matchAll(endPattern)].length);
  }
  for (const marker of starts) {
    const end = pairEnd(marker);
    const section = projection.sections.find(item => item.sectionId === marker.sectionId), block = section?.blocks.find(item => item.blockId === marker.blockId);
    if (!block) {
      if (end) addUnmappedChunks(result, source.slice(marker.bodyStart, end.bodyEnd), "locator_does_not_match_local_block", `markdown:${marker.markerStart}`);
      result.unsupported.push({ code: "unknown_anchor", message: "A Markdown locator does not identify a block in the selected local baseline.", locator: `markdown:${marker.markerStart}` }); continue;
    }
    const expectedAnchor = marker.part === "text" ? bookmarkId(marker.sectionId, marker.blockId) : markdownFigureAnchorId(marker.sectionId, marker.blockId, marker.part === "figure_caption" ? "figure-caption" : "figure-explanation"),
      base = marker.part === "text" ? block.originalText : marker.part === "figure_caption" ? block.figure?.caption : block.figure?.authorExplanation,
      expectedDigest = sha(enc.encode(base ?? ""));
    if (marker.anchor !== expectedAnchor || marker.digest !== expectedDigest || (marker.part !== "text" && !block.figure)) {
      result.unsupported.push({ code: "anchor_baseline_mismatch", message: "A Markdown locator or its base-text digest does not match the selected local block.", locator: `markdown:${marker.markerStart}` }); continue;
    }
    if (!end || end.markerEnd < marker.bodyStart) { result.unsupported.push({ code: "missing_anchor_end", message: "A Markdown block locator has no matching end marker.", locator: `markdown:${marker.markerStart}` }); continue; }
    const sameKeyStarts = starts.filter(other => keyFor(other) === keyFor(marker));
    if (sameKeyStarts.length > 1 || (startCounts.get(keyFor(marker)) ?? 0) !== 1) {
      result.unsupported.push({ code: "duplicate_anchor", message: "A Markdown locator is duplicated; neither copy is selected automatically.", locator: `markdown:${marker.markerStart}` });
    }
    const markerEndText = marker.part === "text" ? end.markerEnd : end.markerEnd;
    const captured = source.slice(marker.bodyStart, end.bodyEnd), baseForEol = marker.part === "text" ? block.originalText : marker.part === "figure_caption" ? block.figure?.caption ?? "" : block.figure?.authorExplanation ?? "";
    rows.push({ ...marker, start: marker.bodyStart, end: end.bodyEnd, text: normalizeCandidateEol(captured, baseForEol), markerEnd: markerEndText });
  }
  for (const marker of starts) if ((endCounts.get(keyFor(marker)) ?? 0) > 1)
    result.unsupported.push({ code: "duplicate_anchor_end", message: "A Markdown locator has multiple closing markers.", locator: `markdown:${marker.markerStart}` });
  const overlappingAnchors = new Set<string>();
  let furthestMarker: MdMarker | undefined;
  for (const marker of [...rows].sort((left, right) => left.markerStart - right.markerStart)) {
    if (furthestMarker && marker.markerStart < furthestMarker.markerEnd) {
      overlappingAnchors.add(keyFor(marker));
      overlappingAnchors.add(keyFor(furthestMarker));
    }
    if (!furthestMarker || marker.markerEnd > furthestMarker.markerEnd) furthestMarker = marker;
  }
  for (const anchor of overlappingAnchors) result.unsupported.push({ code: "overlapping_anchor", message: "Markdown author locators overlap; their text remains outside selectable manuscript content.", locator: `markdown:${anchor.replace("\0", "/")}` });
  const orderedAnchors = projection.sections.flatMap(section => section.blocks.flatMap(block => block.figure
    ? [markdownFigureAnchorId(section.sectionId, block.blockId, "figure-caption"), ...(block.figure.authorExplanation ? [markdownFigureAnchorId(section.sectionId, block.blockId, "figure-explanation")] : [])]
    : [bookmarkId(section.sectionId, block.blockId)]));
  const markerOrder = rows.map(marker => orderedAnchors.indexOf(marker.anchor)).filter(index => index >= 0), moved = markerOrder.some((value, index) => index > 0 && value < (markerOrder[index - 1] ?? -1));
  const rowMap = new Map(rows.map(marker => [`${marker.sectionId}\0${marker.blockId}\0${marker.part}`, marker]));
  const replacements: { start: number; end: number; text: string }[] = [];
  for (const section of projection.sections) for (const block of section.blocks) {
    const textMarker = rowMap.get(`${section.sectionId}\0${block.blockId}\0text`), capMarker = rowMap.get(`${section.sectionId}\0${block.blockId}\0figure_caption`), expMarker = rowMap.get(`${section.sectionId}\0${block.blockId}\0figure_author_explanation`), expectedMarkers = block.figure ? [capMarker, ...(block.figure.authorExplanation ? [expMarker] : [])] : [textMarker],
      anchors = expectedMarkers.filter(Boolean) as MdMarker[], duplicate = anchors.some(marker => (startCounts.get(keyFor(marker)) ?? 0) !== 1 || (endCounts.get(keyFor(marker)) ?? 0) !== 1), missing = expectedMarkers.some(marker => !marker), overlap = anchors.some(marker => overlappingAnchors.has(keyFor(marker))), status: ManuscriptExternalFormatBlock["anchorStatus"] = duplicate ? "duplicate" : missing ? "missing" : overlap ? "invalid" : moved ? "moved" : "verified";
    if (status !== "verified") result.unsupported.push({ code: `${status}_anchor`, message: `The ${status} Markdown locator needs explicit review; missing blocks are not treated as deletions.`, locator: `markdown:${section.sectionId}/${block.blockId}` });
    let externalText = block.originalText, externalCaption: string | undefined, externalExplanation: string | undefined, finalStatus: ManuscriptExternalFormatBlock["anchorStatus"] = status;
    if (status === "verified" && !block.figure && textMarker) {
      const restored = restoreReferences(block.originalText, textMarker.text);
      if (Buffer.byteLength(textMarker.text, "utf8") > MANUSCRIPT_EXTERNAL_LIMITS.blockTextBytes) {
        finalStatus = "invalid";
        result.unsupported.push({ code: "block_text_limit", message: "The edited block exceeds the supported text size and remains a complete unmapped candidate.", locator: `markdown:${textMarker.anchor}` });
        addUnmappedChunks(result, textMarker.text, "block_text_limit_requires_manual_review", `markdown:${textMarker.anchor}`);
      } else if (restored === null || !sameMarkdownShape(block.originalText, restored)) {
        finalStatus = "invalid";
        result.unsupported.push({ code: "markdown_structure_changed", message: "Paragraph, list, table, or citation structure changed inside an author block; only supported text edits can be returned.", locator: `markdown:${textMarker.anchor}` });
        addUnmappedChunks(result, textMarker.text, "markdown_structure_changed_requires_manual_review", `markdown:${textMarker.anchor}`);
      } else externalText = restored;
    }
    if (status === "verified" && block.figure) {
      if (capMarker) {
        const text = unescapeMarkdownInline(capMarker.text);
        if (Buffer.byteLength(text, "utf8") <= MANUSCRIPT_EXTERNAL_LIMITS.blockTextBytes) externalCaption = text;
        else { finalStatus = "invalid"; result.unsupported.push({ code: "block_text_limit", message: "The edited figure caption exceeds the supported text size and remains unmapped.", locator: `markdown:${capMarker.anchor}` }); addUnmappedChunks(result, text, "block_text_limit_requires_manual_review", `markdown:${capMarker.anchor}`); }
      }
      if (expMarker) {
        const text = unescapeMarkdownInline(expMarker.text.replaceAll("\n> ", "\n"));
        if (Buffer.byteLength(text, "utf8") <= MANUSCRIPT_EXTERNAL_LIMITS.blockTextBytes) externalExplanation = text;
        else { finalStatus = "invalid"; result.unsupported.push({ code: "block_text_limit", message: "The edited figure explanation exceeds the supported text size and remains unmapped.", locator: `markdown:${expMarker.anchor}` }); addUnmappedChunks(result, text, "block_text_limit_requires_manual_review", `markdown:${expMarker.anchor}`); }
      }
    }
    for (const marker of anchors) {
      const blockBase = marker.part === "text" ? renderedText(block.originalText) : marker.part === "figure_caption" ? escapeMarkdownInline(block.figure?.caption ?? "") : escapeMarkdownInline(block.figure?.authorExplanation ?? "").replaceAll("\n", "\n> ");
      replacements.push({ start: marker.markerStart, end: marker.markerEnd, text: blockBase });
    }
    result.blocks.push({ sectionId: section.sectionId, blockId: block.blockId, kind: block.kind, baseText: block.originalText, externalText,
      locator: `markdown:${bookmarkId(section.sectionId, block.blockId)}`, anchorStatus: finalStatus, nodeKind: block.figure ? "figure" : block.kind === "table" ? "table" : "markdown_block", sourceShapeDigest: sha(JSON.stringify(block.nodes)),
      ...(block.figure ? { baseFigureCaption: block.figure.caption, ...(externalCaption !== undefined ? { externalFigureCaption: externalCaption } : {}), baseFigureAuthorExplanation: block.figure.authorExplanation, ...(externalExplanation !== undefined ? { externalFigureAuthorExplanation: externalExplanation } : {}) } : {}) });
  }
  if (baseMarkdown !== undefined) {
    if (Buffer.byteLength(baseMarkdown) > MANUSCRIPT_EXTERNAL_LIMITS.sourceBytes) throw new Error("trusted Markdown baseline exceeds the parser limit");
    let normalized = source.slice(manifestMatch[0].length);
    for (const replacement of replacements.sort((a, b) => b.start - a.start)) normalized = `${normalized.slice(0, replacement.start - manifestMatch[0].length)}${replacement.text}${normalized.slice(replacement.end - manifestMatch[0].length)}`;
    const expectedBase = normalizeMarkdownEol(baseMarkdown), actualStructure = normalizeMarkdownEol(normalized);
    if (actualStructure !== expectedBase) {
      result.unsupported.push({ code: "unmapped_unanchored_structure", message: "Text or generated material outside verified author locators changed; it remains outside research content mapping." });
      const difference = changedWindow(expectedBase, actualStructure);
      if (difference.text) addUnmappedChunks(result, difference.text, "unmapped_external_structure_or_generated_text", "markdown:unmapped");
    }
  }
  return result;
}
function normalizeMarkdownEol(text: string) { return text.replace(/\r\n?/g, "\n"); }
function normalizeCandidateEol(candidate: string, baseline: string) {
  const normalized = normalizeMarkdownEol(candidate);
  return baseline.includes("\r\n") ? normalized.replaceAll("\n", "\r\n") : normalized;
}
function splitMarkdownCandidates(markdown: string) {
  const lines = normalizeMarkdownEol(markdown).split("\n"), chunks: { text: string; startLine: number; endLine: number }[] = [];
  let index = 0;
  while (index < lines.length) {
    while (index < lines.length && !(lines[index] ?? "").trim()) index += 1;
    if (index >= lines.length) break;
    const start = index, first = lines[index] ?? "";
    if (/^\s*```/.test(first)) {
      const fence = /^\s*(`{3,}|~{3,})/.exec(first)?.[1] ?? "```"; index += 1;
      while (index < lines.length) { const line = lines[index++] ?? ""; if (line.trim().startsWith(fence)) break; }
    } else if (index + 1 < lines.length && first.includes("|") && /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1] ?? "")) {
      index += 2; while (index < lines.length && (lines[index] ?? "").trim() && (lines[index] ?? "").includes("|")) index += 1;
    } else if (/^(?:[-+*]|\d+[.)])\s/.test(first)) {
      index += 1; while (index < lines.length && ((/^(?:[-+*]|\d+[.)])\s/.test(lines[index] ?? "")) || /^\s{2,}\S/.test(lines[index] ?? ""))) index += 1;
    } else if (/^\s*>/.test(first)) {
      index += 1; while (index < lines.length && /^\s*>/.test(lines[index] ?? "")) index += 1;
    } else if (/^#{1,6}\s/.test(first)) index += 1;
    else {
      index += 1;
      while (index < lines.length && (lines[index] ?? "").trim() && !/^#{1,6}\s/.test(lines[index] ?? "") && !/^(?:[-+*]|\d+[.)])\s/.test(lines[index] ?? "") && !/^\s*>/.test(lines[index] ?? "")) index += 1;
    }
    const text = lines.slice(start, index).join("\n");
    if (text) chunks.push({ text, startLine: start + 1, endLine: index });
    if (chunks.length > MANUSCRIPT_EXTERNAL_LIMITS.unmappedItems) throw new Error("legacy Markdown contains too many candidate blocks");
  }
  return chunks;
}
function changedWindow(before: string, after: string) {
  let prefix = 0; while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0; while (suffix < before.length - prefix && suffix < after.length - prefix && before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix += 1;
  return { text: after.slice(prefix, after.length - suffix) };
}

function markdownShapeNode(node: ManuscriptExportMarkdownNode): unknown {
  const inline = (items: readonly ManuscriptExportInlineNode[]): unknown[] => items.map(item => {
    if (item.type === "text") return { type: item.type };
    if (item.type === "code") return { type: item.type };
    if (item.type === "emphasis" || item.type === "strong") return { type: item.type, children: inline(item.children) };
    if (item.type === "link") return { type: item.type, href: item.href, children: inline(item.children) };
    if (item.type === "unsupported") return { type: item.type, digest: sha(item.raw) };
    if (item.type === "citation_marker") return { type: item.type, referenceId: item.referenceId };
    return { type: item.type };
  });
  if (node.type === "paragraph" || node.type === "heading") return { type: node.type, ...(node.type === "heading" ? { level: node.level } : {}), children: inline(node.children) };
  if (node.type === "code_block" || node.type === "unsupported") return { type: node.type, digest: sha(node.type === "code_block" ? node.text : node.raw) };
  if (node.type === "blockquote") return { type: node.type, nodes: node.nodes.map(markdownShapeNode) };
  if (node.type === "list") return { type: node.type, ordered: node.ordered, start: node.start, items: node.items.map(item => item.nodes.map(markdownShapeNode)) };
  return { type: "table", columns: node.header.length, rows: node.rows.map(row => row.length), header: node.header.map(inline), cells: node.rows.map(row => row.map(inline)) };
}
function sameMarkdownShape(baseline: string, external: string) {
  try {
    // Balanced brackets without a following destination are literal Markdown text
    // (for example, [n] or [MD_EXTERNAL_*]). Escape them only for this structural
    // comparison. Reference links, footnotes, and definitions remain structural
    // and require review even though the general parser does not support them.
    const escapeLiteralBrackets = (source: string) => source.replace(/(?<![\\!])\[([^\]\r\n]*)\](?!\()/g, "\\[$1\\]");
    const preserveUnsupportedReferences = (source: string) => /(?<!\\)\[[^\]\r\n]*\]\s*\[[^\]\r\n]*\]/.test(source)
      || /(?<!\\)\[\^[^\]\r\n]+\]/.test(source)
      || /^[ \t]{0,3}\[[^\]\r\n]+\]:[ \t]*(?:<[^>\r\n]+>|[^ \t\r\n]+)/m.test(source);
    const comparisonSource = (source: string) => preserveUnsupportedReferences(source) || manuscriptObjectReferencePattern().test(source) ? source : escapeLiteralBrackets(source);
    return JSON.stringify(parseManuscriptMarkdown(comparisonSource(baseline)).nodes.map(markdownShapeNode)) === JSON.stringify(parseManuscriptMarkdown(comparisonSource(external)).nodes.map(markdownShapeNode));
  } catch { return false; }
}

interface ZipMeta { readonly name: string; readonly compressed: number; readonly expanded: number; readonly method: number; readonly crc: number }
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value >>> 0;
});
function crc32(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ (crcTable[(value ^ byte) & 255] ?? 0);
  return (value ^ 0xffffffff) >>> 0;
}
function inspectZip(bytes: Uint8Array): ZipMeta[] {
  if (bytes.byteLength < 22) throw new Error("DOCX package is truncated");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), lower = Math.max(0, bytes.byteLength - 65_557);
  let eocd = -1;
  for (let offset = bytes.byteLength - 22; offset >= lower; offset -= 1) if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break; }
  if (eocd < 0) throw new Error("DOCX zip directory is missing");
  if (eocd + 22 + view.getUint16(eocd + 20, true) !== bytes.byteLength) throw new Error("DOCX zip comment length is inconsistent");
  if (view.getUint16(eocd + 4, true) !== 0 || view.getUint16(eocd + 6, true) !== 0 || view.getUint16(eocd + 8, true) !== view.getUint16(eocd + 10, true)) throw new Error("DOCX multi-disk archives or conflicting entry counts are unsupported");
  if (eocd >= 20 && view.getUint32(eocd - 20, true) === 0x07064b50) throw new Error("DOCX ZIP64 archives are unsupported");
  const count = view.getUint16(eocd + 10, true), directorySize = view.getUint32(eocd + 12, true), directoryOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff || count > MANUSCRIPT_EXTERNAL_LIMITS.zipEntries || directoryOffset + directorySize > eocd) throw new Error("DOCX archive directory exceeds supported limits");
  const rows: ZipMeta[] = [], seen = new Set<string>(), spans: { start: number; end: number }[] = []; let cursor = directoryOffset, expandedTotal = 0, xmlTotal = 0;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > directoryOffset + directorySize || view.getUint32(cursor, true) !== 0x02014b50) throw new Error("DOCX archive directory is damaged");
    const flags = view.getUint16(cursor + 8, true), method = view.getUint16(cursor + 10, true), compressed = view.getUint32(cursor + 20, true), expanded = view.getUint32(cursor + 24, true), nameLength = view.getUint16(cursor + 28, true), extraLength = view.getUint16(cursor + 30, true), commentLength = view.getUint16(cursor + 32, true), localOffset = view.getUint32(cursor + 42, true);
    const crc = view.getUint32(cursor + 16, true);
    if (flags & 0x2041 || (method !== 0 && method !== 8) || compressed === 0xffffffff || expanded === 0xffffffff || localOffset >= directoryOffset || view.getUint16(cursor + 34, true) !== 0) throw new Error("DOCX uses an unsupported zip feature");
    if (cursor + 46 + nameLength + extraLength + commentLength > directoryOffset + directorySize) throw new Error("DOCX archive directory entry is truncated");
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    let name: string;
    try { name = utf8.decode(nameBytes); } catch { throw new ManuscriptExternalFormatError("external_manuscript_encoding_invalid", "DOCX archive path is not UTF-8"); }
    if (!name || name.includes("\\") || name.includes("\0") || name.startsWith("/") || /^[A-Za-z]:/.test(name) || name.split("/").some(part => part === "..") || path.normalize(name) !== name) throw new Error("DOCX contains an unsafe archive path");
    if (seen.has(name)) throw new Error("DOCX contains duplicate archive paths");
    seen.add(name);
    if (expanded > MANUSCRIPT_EXTERNAL_LIMITS.zipEntryBytes || (compressed === 0 ? expanded > 0 : expanded / compressed > MANUSCRIPT_EXTERNAL_LIMITS.compressionRatio)) throw new Error("DOCX archive entry exceeds expansion limits");
    expandedTotal += expanded;
    if (name.toLowerCase().endsWith(".xml")) xmlTotal += expanded;
    if (expandedTotal > MANUSCRIPT_EXTERNAL_LIMITS.expandedBytes || xmlTotal > MANUSCRIPT_EXTERNAL_LIMITS.xmlTotalBytes) throw new Error("DOCX archive exceeds expanded size limits");
    if (localOffset + 30 > directoryOffset || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("DOCX local archive entry is damaged");
    if (view.getUint16(localOffset + 6, true) !== flags || view.getUint16(localOffset + 8, true) !== method) throw new Error("DOCX local and central archive flags or methods differ");
    if (!(flags & 8) && (view.getUint32(localOffset + 14, true) !== crc || view.getUint32(localOffset + 18, true) !== compressed || view.getUint32(localOffset + 22, true) !== expanded)) throw new Error("DOCX local and central archive sizes or CRC differ");
    const localNameLength = view.getUint16(localOffset + 26, true), localExtraLength = view.getUint16(localOffset + 28, true);
    if (localOffset + 30 + localNameLength + localExtraLength + compressed > directoryOffset) throw new Error("DOCX local archive entry is truncated");
    let localName: string;
    try { localName = utf8.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength)); } catch { throw new ManuscriptExternalFormatError("external_manuscript_encoding_invalid", "DOCX local archive path is not valid UTF-8"); }
    if (localName !== name) throw new Error("DOCX local and central archive paths differ");
    spans.push({ start: localOffset, end: localOffset + 30 + localNameLength + localExtraLength + compressed });
    rows.push({ name, compressed, expanded, method, crc });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== directoryOffset + directorySize) throw new Error("DOCX archive directory size is inconsistent");
  spans.sort((a, b) => a.start - b.start);
  if (spans.some((span, index) => index > 0 && span.start < (spans[index - 1]?.end ?? 0))) throw new Error("DOCX local archive entries overlap");
  return rows;
}

interface XmlRelationship { id: string; type: string; target: string; external: boolean }
function parseXml(xmlBytes: Uint8Array, locator: string, budget: { nodes: number; bytes: number }, onOpen: (tag: { local: string; uri: string; attributes: Record<string, { value: string; local: string; uri: string }> }) => void, onClose: (tag: { local: string; uri: string }) => void, onText: (text: string) => void = () => undefined) {
  if (xmlBytes.byteLength > MANUSCRIPT_EXTERNAL_LIMITS.xmlPartBytes) throw new Error(`${locator} exceeds the XML part limit`);
  budget.bytes += xmlBytes.byteLength;
  if (budget.bytes > MANUSCRIPT_EXTERNAL_LIMITS.xmlTotalBytes) throw new Error("DOCX XML total exceeds the parser limit");
  let xml: string;
  try { xml = utf8.decode(xmlBytes); } catch { throw new ManuscriptExternalFormatError("external_manuscript_encoding_invalid", `${locator} is not valid UTF-8`); }
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml)) throw new Error(`${locator} contains a forbidden XML declaration`);
  const parser = new SaxesParser({ xmlns: true });
  parser.on("doctype", () => { throw new Error(`${locator} contains a forbidden DTD`); });
  parser.on("opentag", tag => {
    budget.nodes += 1; if (budget.nodes > MANUSCRIPT_EXTERNAL_LIMITS.xmlNodes) throw new Error("DOCX XML node count exceeds the parser limit");
    onOpen(tag);
  });
  parser.on("closetag", tag => { onClose(tag); });
  parser.on("text", onText);
  parser.on("cdata", onText);
  parser.on("error", error => { throw error; });
  parser.write(xml).close();
}
function xmlAttribute(tag: { attributes: Record<string, { value: string; local: string; uri: string }> }, name: string) {
  return Object.values(tag.attributes).find(attr => attr.local === name)?.value ?? "";
}
function xmlAttributeNS(tag: { attributes: Record<string, { value: string; local: string; uri: string }> }, uri: string, name: string) {
  return Object.values(tag.attributes).find(attr => attr.local === name && attr.uri === uri)?.value ?? "";
}

function parseRelationships(xml: Uint8Array, part: string, files: Record<string, Uint8Array>, budget: { nodes: number; bytes: number }, result: ReturnType<typeof resultBase>): XmlRelationship[] {
  const relationships: XmlRelationship[] = [], packageRelationships = "http://schemas.openxmlformats.org/package/2006/relationships";
  parseXml(xml, part, budget, tag => {
    if (tag.uri !== packageRelationships || tag.local !== "Relationship") return;
    // Relationship attributes are intentionally unqualified in OPC XML; the element namespace is verified above.
    const id = xmlAttribute(tag, "Id"), type = xmlAttribute(tag, "Type"), target = xmlAttribute(tag, "Target"), external = xmlAttribute(tag, "TargetMode").toLowerCase() === "external";
    if (!id || !type || !target) throw new Error(`${part} contains an incomplete relationship`);
    relationships.push({ id, type, target, external });
    if (external) result.unsupported.push({ code: "external_relationship", message: "An external DOCX relationship was not fetched or executed.", locator: `${part}:${id}` });
    else {
      const sourcePart = part === "_rels/.rels" ? "" : part.replace(/\/_rels\//, "/").replace(/\.rels$/, "");
      const normalized = target.startsWith("/") ? target.slice(1) : path.normalize(path.join(sourcePart ? path.dirname(sourcePart) : "", target));
      if (normalized.startsWith("../") || normalized.startsWith("/") || !files[normalized]) throw new Error(`${part} contains a damaged internal relationship`);
    }
  }, () => undefined);
  if (new Set(relationships.map(item => item.id)).size !== relationships.length) throw new Error(`${part} contains duplicate relationship ids`);
  return relationships;
}

interface ParsedDocxComment {
  readonly part: string;
  readonly id: string;
  readonly text: string;
  readonly author: string | null;
  readonly initials: string | null;
  readonly date?: string;
  readonly resolvedAttribute: boolean | null;
  readonly paraId?: string;
  readonly unsupportedParts: readonly string[];
}
interface ParsedDocxCommentExtension { readonly paraId: string; readonly parentParaId?: string; readonly resolved: boolean | null; readonly unsupportedParts: readonly string[] }
function parseCommentPart(xml: Uint8Array, part: string, budget: { nodes: number; bytes: number }): ParsedDocxComment[] {
  const comments: { id: string; author: string | null; initials: string | null; date?: string; resolvedAttribute: boolean | null; paraId?: string; paragraphs: string[]; paragraphText: string; unsupportedParts: string[] }[] = [];
  let current: (typeof comments)[number] | undefined, textDepth = 0, totalTextBytes = 0;
  const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  parseXml(xml, part, budget, tag => {
    if (tag.uri === word && tag.local === "comment") {
      if (comments.length >= MANUSCRIPT_EXTERNAL_LIMITS.unmappedItems) throw new Error("DOCX contains too many comments");
      const id = xmlAttributeNS(tag, word, "id"), author = xmlAttributeNS(tag, word, "author"), initials = xmlAttributeNS(tag, word, "initials"), date = xmlAttributeNS(tag, word, "date"), resolvedValue = xmlAttributeNS(tag, word, "resolved");
      const row = { id, author: author || null, initials: initials || null,
        ...(date ? { date } : {}), resolvedAttribute: ["1", "true"].includes(resolvedValue.toLowerCase()) ? true : ["0", "false"].includes(resolvedValue.toLowerCase()) ? false : null,
        paragraphs: [] as string[], paragraphText: "", unsupportedParts: [] as string[] };
      if (resolvedValue && !["1", "true", "0", "false"].includes(resolvedValue.toLowerCase())) row.unsupportedParts.push("comment_resolution_state_unrecognized");
      current = row;
      comments.push(row);
    } else if (current && tag.uri === word) {
      if (tag.local === "p") {
        const paraId = xmlAttributeNS(tag, "http://schemas.microsoft.com/office/word/2010/wordml", "paraId");
        if (paraId && !current.paraId) current.paraId = paraId;
        current.paragraphText = "";
      }
      if (tag.local === "t") textDepth += 1;
      if (["drawing", "pict", "object", "altChunk", "subDoc", "sym"].includes(tag.local)) current.unsupportedParts.push(tag.local);
      if (["commentRangeStart", "commentRangeEnd", "commentReference"].includes(tag.local)) current.unsupportedParts.push("nested_comment_markup");
      if (["ins", "del", "moveFrom", "moveTo"].includes(tag.local)) current.unsupportedParts.push("tracked_changes_in_comment");
      if (tag.local === "tab") current.paragraphText += "\t";
      if (tag.local === "br" || tag.local === "cr") current.paragraphText += "\n";
    }
  }, tag => {
    if (tag.uri === word && tag.local === "t" && textDepth) textDepth -= 1;
    if (tag.uri === word && tag.local === "p" && current) { current.paragraphs.push(current.paragraphText); current.paragraphText = ""; }
    if (tag.uri === word && tag.local === "comment" && current) { current = undefined; textDepth = 0; }
  }, text => {
    if (!current || !textDepth) return;
    totalTextBytes += Buffer.byteLength(text, "utf8");
    if (totalTextBytes > MANUSCRIPT_EXTERNAL_LIMITS.textBytes) throw new Error("DOCX comment text exceeds the parser limit");
    current.paragraphText += text;
  });
  return comments.map(comment => {
    const text = comment.paragraphs.join("\n");
    if (!comment.id || !/^-?\d{1,10}$/.test(comment.id)) comment.unsupportedParts.push("invalid_comment_id");
    if (comment.paraId && !/^[0-9A-Fa-f]{8}$/.test(comment.paraId)) comment.unsupportedParts.push("invalid_comment_para_id");
    return { part, id: comment.id, text, author: comment.author, initials: comment.initials,
      ...(comment.date ? { date: comment.date } : {}), resolvedAttribute: comment.resolvedAttribute,
      ...(comment.paraId ? { paraId: comment.paraId } : {}), unsupportedParts: [...new Set(comment.unsupportedParts)] };
  });
}
function parseCommentExtensions(xml: Uint8Array, part: string, budget: { nodes: number; bytes: number }, result: ReturnType<typeof resultBase>): ParsedDocxCommentExtension[] {
  const extensions: ParsedDocxCommentExtension[] = [], word15 = "http://schemas.microsoft.com/office/word/2012/wordml";
  parseXml(xml, part, budget, tag => {
    if (tag.uri !== word15 || tag.local !== "commentEx") return;
    const paraId = xmlAttributeNS(tag, word15, "paraId"), parent = xmlAttributeNS(tag, word15, "paraIdParent"), done = xmlAttributeNS(tag, word15, "done").toLowerCase();
    const invalidParaId = !/^[0-9A-Fa-f]{8}$/.test(paraId), invalidParent = Boolean(parent && !/^[0-9A-Fa-f]{8}$/.test(parent)), invalidDone = Boolean(done && !["0", "1", "false", "true", "off", "on"].includes(done)), unsupportedParts = [
      ...(invalidParent ? ["invalid_thread_parent_identity"] : []), ...(invalidDone ? ["comment_resolution_state_unrecognized"] : []),
    ];
    if (invalidParaId) {
      result.unsupported.push({ code: "comment_thread_identity_invalid", message: "A Word comment thread record has no valid paragraph identity and cannot be linked to a comment.", locator: `${part}:${paraId || "missing"}` });
      return;
    }
    if (invalidParent) result.unsupported.push({ code: "comment_thread_parent_identity_invalid", message: "A Word reply has an invalid parent identity; its thread relationship remains pending.", locator: `${part}:${paraId}` });
    if (invalidDone) result.unsupported.push({ code: "comment_resolution_state_unrecognized", message: "A Word comment has an unrecognized resolution state; it is not interpreted as resolved or open.", locator: `${part}:${paraId}` });
    extensions.push({ paraId, ...(!invalidParent && parent ? { parentParaId: parent } : {}), resolved: invalidDone ? null : done === "1" || done === "true" || done === "on", unsupportedParts });
  }, () => undefined);
  return extensions;
}

interface WordObjectLink extends SourceRange { readonly target: string | null }
type WordObjectReferences = ReadonlyMap<string, { readonly label: string; readonly target: string | null }>;

interface DocxAnchorText {
  readonly name: string; readonly id: string; text: string; rejectedText: string;
  readonly startOrder: number; endOrder: number;
  readonly tableDepth: number; paragraphDepth: number; readonly cellDepth: number;
  startParagraph: number; endParagraph: number; directParagraph: boolean;
  readonly links: WordObjectLink[];
}
type WordRevisionReason = "tracked_changes" | "word_revision_cross_paragraph" | "word_revision_ambiguous_anchor" | "word_revision_table" |
  "word_revision_generated" | "word_revision_unsupported_content" | "word_revision_baseline_mismatch" | "word_object_reference_target_mismatch";
interface DocxBookmarkPosition { readonly name: string; readonly offset: number }
interface DocxRevisionFragment {
  readonly kind: "ins" | "del" | "move";
  readonly order: number; endOrder: number;
  readonly paragraph: number;
  readonly bookmark?: DocxBookmarkPosition;
  readonly author: string; readonly date: string;
  reason?: WordRevisionReason;
  text: string;
}
type AnchoredDocxRevision = DocxRevisionFragment & { readonly bookmark: DocxBookmarkPosition };
interface DocxCommentRange {
  readonly id: string;
  readonly startOrder: number;
  endOrder: number;
  readonly startOffset: number;
  endOffset: number | null;
  readonly startBookmark?: { readonly name: string; readonly offset: number };
  endBookmark?: { readonly name: string; readonly offset: number };
  readonly startTableDepth: number;
  readonly startCellDepth: number;
  text: string;
}
interface DocxManualTextNode { readonly text: string; readonly nodeKind: "paragraph" | "table_cell"; readonly locator: ManuscriptExternalLocator }
interface DocxDocumentScan { readonly anchors: DocxAnchorText[]; readonly allText: string[]; readonly unanchoredText: string[]; readonly manualNodes: DocxManualTextNode[]; readonly duplicateAnchorNames: ReadonlySet<string>; readonly imageRelIds: string[]; readonly usedRelationshipIds: string[]; readonly commentRanges: readonly DocxCommentRange[]; readonly commentReferences: ReadonlyMap<string, number>; readonly issues: ManuscriptExternalIssue[]; readonly tableCells: number; readonly revisions: readonly DocxRevisionFragment[]; readonly revisedBookmarks: ReadonlySet<string> }
const wordMoveTags = new Set(["moveFrom", "moveTo", "moveFromRangeStart", "moveFromRangeEnd", "moveToRangeStart", "moveToRangeEnd"]);
const wordRevisionMessages: Record<WordRevisionReason, string> = {
  tracked_changes: "A tracked Word change lies outside a supported paragraph.",
  word_revision_cross_paragraph: "A tracked move or paragraph boundary change needs manual review.",
  word_revision_ambiguous_anchor: "The Word revision cannot be tied to one intact exported paragraph bookmark and original range.",
  word_revision_table: "Tracked changes in Word tables require separate review.",
  word_revision_generated: "Tracked changes to generated export content require separate review.",
  word_revision_unsupported_content: "The tracked edit contains unsupported markup or changes the paragraph's structure.",
  word_revision_baseline_mismatch: "The paragraph with tracked revisions does not match the frozen export after the pending changes are set aside.",
  word_object_reference_target_mismatch: "A Word table or figure reference cannot be matched to its original target in the frozen export.",
};
const wordRevisionIssue = (code: WordRevisionReason, order: number): ManuscriptExternalIssue => ({ code, message: wordRevisionMessages[code], locator: `word/document.xml:${order}` });
function scanDocumentXml(xml: Uint8Array, budget: { nodes: number; bytes: number }): DocxDocumentScan {
  const anchors: DocxAnchorText[] = [];
  const active = new Map<string, number[]>(), idToName = new Map<string, string>(), allText: string[] = [], unanchoredText: string[] = [], manualNodes: DocxManualTextNode[] = [], duplicateAnchorNames = new Set<string>(), imageRelIds: string[] = [], usedRelationshipIds: string[] = [], issues: ManuscriptExternalIssue[] = [],
    commentRanges: DocxCommentRange[] = [], activeCommentRanges = new Map<string, DocxCommentRange[]>(), commentReferences = new Map<string, number>();
  const stack: string[] = [], revisions: DocxRevisionFragment[] = [], revisedBookmarks = new Set<string>(), revisedParagraphs = new Set<number>();
  let order = 0, tableDepth = 0, paragraphDepth = 0, cellDepth = 0, tableCells = 0, paragraphOrdinal = 0, cellOrdinal = 0, paragraphText = "", cellText = "", tDepth = 0, deletedDepth = 0, textLength = 0, documentOffset = 0, paragraphOrder = 0;
  let activeRevision: { fragment: DocxRevisionFragment; depth: number } | undefined;
  let pendingBodyBookmark: number | undefined, relocatedBookmark: number | undefined;
  let hyperlink: { depth: number; bookmark: DocxBookmarkPosition; target: string | null } | undefined;
  let field: { paragraph: number; bookmark?: DocxBookmarkPosition; stage: "instruction" | "result"; instruction: string; inInstruction: boolean; target: string | null; start?: DocxBookmarkPosition; invalid: boolean } | undefined;
  const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const drawing = "http://schemas.openxmlformats.org/drawingml/2006/main", math = "http://schemas.openxmlformats.org/officeDocument/2006/math";
  const localBookmark = (value: string) => /^sestina_n_(?:[0-9a-f]{30}|[0-9a-f]{32})$/.test(value);
  const fieldIssue = () => issues.push({ code: "field_code", message: "Word field codes are not executed or imported.", locator: `word/document.xml:${order}` });
  const appendText = (value: string, visible = true, rejected = true) => {
    if (!value) return;
    textLength += value.length;
    if (textLength > MANUSCRIPT_EXTERNAL_LIMITS.textBytes) throw new Error("DOCX body text exceeds the parser limit");
    const destinations = [...active.values()].flat();
    if (visible) {
      allText.push(value);
      documentOffset += value.length;
      for (const rows of activeCommentRanges.values()) for (const range of rows) range.text += value;
      if (!destinations.length) unanchoredText.push(value);
      if (cellDepth) cellText += value;
      else if (paragraphDepth) paragraphText += value;
    }
    for (const index of destinations) {
      const anchor = anchors[index]; if (!anchor) throw new Error("DOCX text locator refers to a missing anchor row");
      if (visible) anchor.text += value;
      if (rejected) anchor.rejectedText += value;
    }
  };
  const activeAnchorPosition = (rejected = false): DocxBookmarkPosition | undefined => {
    const indices = [...active.values()].flat();
    if (indices.length !== 1) return undefined;
    const anchor = anchors[indices[0] ?? -1];
    return anchor ? { name: anchor.name, offset: (rejected ? anchor.rejectedText : anchor.text).length } : undefined;
  };
  parseXml(xml, "word/document.xml", budget, tag => {
    const parent = stack.at(-1), element = tag.uri === word ? tag.local : "";
    stack.push(element); order += 1;
    if (parent === "body" && pendingBodyBookmark !== undefined && element !== "p") pendingBodyBookmark = undefined;
    const moving = wordMoveTags.has(element), tracking = moving || element === "ins" || element === "del";
    if (field && tag.uri !== word) field.invalid = true;
    if (activeRevision) {
      const { fragment, depth } = activeRevision, relative = stack.length - depth;
      const textElement = fragment.kind === "del" ? "delText" : "t";
      const valid = relative === 1 ? element === "r" : relative === 2 ? parent === "r" && (element === textElement || element === "rPr")
        : stack[depth + 1] === "rPr" && !tracking && !["rPrChange", "bookmarkStart", "bookmarkEnd", "t", "delText", "drawing", "object", "pict", "fldChar", "instrText", "sym"].includes(element);
      if (moving) fragment.reason = "word_revision_cross_paragraph";
      else if (!valid) fragment.reason ??= "word_revision_unsupported_content";
    } else if (tracking) {
      if (revisions.length >= 4096) throw new Error("DOCX contains too many tracked changes");
      const bookmark = activeAnchorPosition(true);
      const reason = moving || stack.includes("pPr") ? "word_revision_cross_paragraph" : tableDepth ? "word_revision_table"
        : !paragraphDepth ? "tracked_changes" : parent !== "p" || paragraphDepth !== 1 ? "word_revision_unsupported_content" : undefined;
      const fragment: DocxRevisionFragment = { kind: moving ? "move" : element as "ins" | "del", order, endOrder: order, paragraph: paragraphOrder,
        ...(bookmark ? { bookmark } : {}), author: xmlAttributeNS(tag, word, "author"), date: xmlAttributeNS(tag, word, "date"), reason, text: "" };
      revisions.push(fragment);
      activeRevision = { fragment, depth: stack.length };
      if (paragraphOrder) revisedParagraphs.add(paragraphOrder);
      for (const name of active.keys()) revisedBookmarks.add(name);
      if (reason === "tracked_changes") issues.push(wordRevisionIssue(reason, order));
    }
    for (const key of ["id", "embed", "link"]) {
      const value = Object.values(tag.attributes).find(attr => attr.local === key && attr.uri === rel)?.value;
      if (value) usedRelationshipIds.push(value);
    }
    if (tag.uri === word) {
      if (tag.local === "tbl") { tableDepth += 1; if (tableDepth > 1) issues.push({ code: "nested_table", message: "Nested DOCX tables are outside the supported return format.", locator: `word/document.xml:${order}` }); }
      if (tag.local === "tr") { /* row structure is inspected below */ }
      if (tag.local === "tc") { cellDepth += 1; tableCells += 1; if (cellDepth === 1) { cellOrdinal += 1; cellText = ""; } }
      if (tag.local === "p") {
        if (!paragraphDepth) { paragraphOrder = order; if (!cellDepth) { paragraphOrdinal += 1; paragraphText = ""; } }
        paragraphDepth += 1;
        if (parent === "body" && pendingBodyBookmark !== undefined) {
          const anchor = anchors[pendingBodyBookmark];
          if (anchor) { anchor.paragraphDepth = 1; anchor.startParagraph = paragraphOrder; anchor.directParagraph = true; relocatedBookmark = pendingBodyBookmark; }
          pendingBodyBookmark = undefined;
        }
        if (activeRevision) revisedParagraphs.add(paragraphOrder);
      }
      if (tag.local === "commentRangeStart") {
        const id = xmlAttributeNS(tag, word, "id");
        if (!id) issues.push({ code: "comment_range_identity_missing", message: "A Word comment range start has no comment id.", locator: `word/document.xml:${order}` });
        else {
          const range: DocxCommentRange = { id, startOrder: order, endOrder: -1, startOffset: documentOffset, endOffset: null,
            ...(activeAnchorPosition() ? { startBookmark: activeAnchorPosition() } : {}), startTableDepth: tableDepth, startCellDepth: cellDepth, text: "" };
          commentRanges.push(range); activeCommentRanges.set(id, [...(activeCommentRanges.get(id) ?? []), range]);
        }
      }
      if (tag.local === "commentRangeEnd") {
        const id = xmlAttributeNS(tag, word, "id"), ranges = activeCommentRanges.get(id), range = ranges?.pop();
        if (!range) issues.push({ code: "comment_range_start_missing", message: "A Word comment range end has no matching open range.", locator: `word/document.xml:${order}` });
        else {
          range.endOrder = order;
          range.endOffset = documentOffset;
          range.endBookmark = activeAnchorPosition();
          if (!ranges?.length) activeCommentRanges.delete(id);
        }
      }
      if (tag.local === "commentReference") {
        const id = xmlAttributeNS(tag, word, "id");
        if (!id) issues.push({ code: "comment_reference_identity_missing", message: "A Word comment reference has no comment id.", locator: `word/document.xml:${order}` });
        else commentReferences.set(id, (commentReferences.get(id) ?? 0) + 1);
      }
      if (field && tag.local !== "fldChar") {
        const inProperties = stack.includes("rPr");
        const allowed = inProperties || (tag.local === "r" && parent === "p") ||
          (parent === "r" && (field.stage === "instruction" ? tag.local === "instrText" : tag.local === "t"));
        if (!allowed) field.invalid = true;
        if (tag.local === "instrText") {
          if (field.stage !== "instruction" || parent !== "r") field.invalid = true;
          field.inInstruction = true;
        }
      }
      if (tag.local === "fldSimple") fieldIssue();
      if (tag.local === "instrText" && !field) fieldIssue();
      if (tag.local === "fldChar") {
        const type = xmlAttributeNS(tag, word, "fldCharType"), direct = parent === "r" && stack.at(-3) === "p";
        if (type === "begin" && !field) {
          const bookmark = activeAnchorPosition(true);
          field = { paragraph: paragraphOrder, ...(bookmark ? { bookmark } : {}), stage: "instruction", instruction: "", inInstruction: false, target: null,
            invalid: !direct || !bookmark || Boolean(activeRevision) || Boolean(hyperlink) };
        } else if (field && type === "separate" && field.stage === "instruction") {
          const match = /^\s*HYPERLINK\s+\\l\s+"(sestina_n_(?:[0-9a-f]{30}|[0-9a-f]{32}))"\s*$/.exec(field.instruction);
          field.target = match?.[1] ?? null;
          field.start = activeAnchorPosition(true);
          field.invalid ||= !direct || !field.target || !field.start || field.start.name !== field.bookmark?.name || paragraphOrder !== field.paragraph;
          field.stage = "result";
        } else if (field && type === "end") {
          const end = activeAnchorPosition(true), start = field.start;
          field.invalid ||= !direct || field.stage !== "result" || !start || end?.name !== start.name || paragraphOrder !== field.paragraph || end.offset <= start.offset;
          if (field.invalid || !start || !end) fieldIssue();
          else {
            const rows = active.get(start.name), anchor = rows?.length === 1 ? anchors[rows[0] ?? -1] : undefined;
            if (anchor) anchor.links.push({ target: field.target, start: start.offset, end: end.offset });
            else fieldIssue();
          }
          field = undefined;
        } else { if (field) field.invalid = true; else fieldIssue(); }
      }
      if (tag.local === "hyperlink") {
        const bookmark = activeAnchorPosition(true), target = xmlAttributeNS(tag, word, "anchor"), relationship = xmlAttributeNS(tag, rel, "id");
        if (hyperlink) hyperlink.target = null;
        else if (bookmark) hyperlink = { depth: stack.length, bookmark, target: parent === "p" && !activeRevision && !field && !relationship && localBookmark(target) ? target : null };
      }
      if (["gridSpan", "vMerge", "hMerge"].includes(tag.local)) issues.push({ code: "complex_table", message: "Merged or span-based DOCX table cells are outside the supported return format.", locator: `word/document.xml:${order}` });
      if (["object", "altChunk", "subDoc"].includes(tag.local)) issues.push({ code: "unsupported_embedded_content", message: "Embedded objects, linked content, or subdocuments are not interpreted.", locator: `word/document.xml:${order}` });
      if (tag.local === "bookmarkStart") {
        const name = xmlAttributeNS(tag, word, "name"), id = xmlAttributeNS(tag, word, "id");
        if (name.startsWith("sestina_n_")) {
          const priorName = idToName.get(id);
          if (!id || active.has(name) || priorName) { duplicateAnchorNames.add(name); if (priorName) duplicateAnchorNames.add(priorName); issues.push({ code: "duplicate_anchor", message: "A DOCX bookmark is duplicated or malformed.", locator: `word/document.xml:${name || order}` }); }
          else {
            const index = anchors.push({ name, id, text: "", rejectedText: "", startOrder: order, endOrder: -1, tableDepth, paragraphDepth, cellDepth,
              startParagraph: paragraphOrder, endParagraph: 0, directParagraph: parent === "p", links: [] }) - 1;
            active.set(name, [index]); idToName.set(id, name);
            if (parent === "body" && !tableDepth && !paragraphDepth) pendingBodyBookmark = index;
            if (activeRevision) revisedBookmarks.add(name);
          }
        }
      }
      if (tag.local === "bookmarkEnd") {
        const id = xmlAttributeNS(tag, word, "id"), name = idToName.get(id), index = name ? active.get(name)?.pop() : undefined;
        if (index !== undefined && name !== undefined) {
          const anchor = anchors[index]; if (!anchor) throw new Error("DOCX bookmark end refers to a missing anchor row");
          anchor.endOrder = order;
          anchor.endParagraph = paragraphOrder;
          anchor.directParagraph &&= parent === "p";
          if (!active.get(name)?.length) active.delete(name);
          idToName.delete(id);
        }
      }
      if (tag.local === "t" && paragraphDepth) tDepth += 1;
      if (tag.local === "delText" && paragraphDepth) {
        deletedDepth += 1;
        if (!activeRevision) issues.push(wordRevisionIssue("tracked_changes", order));
      }
      if (!activeRevision && tag.local === "tab" && paragraphDepth) appendText("\t");
      if (!activeRevision && (tag.local === "cr" || tag.local === "br" && !["page", "column"].includes(xmlAttribute(tag, "type"))) && paragraphDepth) appendText("\n");
    }
    if (tag.uri === drawing && tag.local === "blip") {
      const embed = Object.values(tag.attributes).find(attr => attr.local === "embed" && attr.uri === rel)?.value;
      const link = Object.values(tag.attributes).find(attr => attr.local === "link" && attr.uri === rel)?.value;
      if (embed) imageRelIds.push(embed);
      if (link) issues.push({ code: "linked_image", message: "Linked images are not fetched or imported.", locator: `word/document.xml:${order}` });
    }
    if (tag.uri === math && ["oMath", "oMathPara"].includes(tag.local)) issues.push({ code: "unsupported_formula", message: "Word equations are not imported as manuscript text.", locator: `word/document.xml:${order}` });
  }, tag => {
    if (tag.uri === word) {
      if (tag.local === "instrText" && field) field.inInstruction = false;
      if (tag.local === "hyperlink" && hyperlink?.depth === stack.length) {
        const end = activeAnchorPosition(true), rows = active.get(hyperlink.bookmark.name), anchor = rows?.length === 1 ? anchors[rows[0] ?? -1] : undefined;
        if (anchor) anchor.links.push({ target: end?.name === hyperlink.bookmark.name && end.offset > hyperlink.bookmark.offset ? hyperlink.target : null,
          start: hyperlink.bookmark.offset, end: end?.name === hyperlink.bookmark.name ? end.offset : hyperlink.bookmark.offset });
        hyperlink = undefined;
      }
      if (tag.local === "t" && tDepth) tDepth -= 1;
      if (tag.local === "delText" && deletedDepth) deletedDepth -= 1;
      if (tag.local === "p" && paragraphDepth) {
        if (field?.paragraph === paragraphOrder) { fieldIssue(); field = undefined; }
        if (relocatedBookmark !== undefined) {
          const anchor = anchors[relocatedBookmark];
          if (anchor && anchor.endParagraph !== paragraphOrder) { anchor.paragraphDepth = 0; anchor.directParagraph = false; }
          relocatedBookmark = undefined;
        }
        if (paragraphDepth === 1 && !cellDepth && paragraphText.trim()) manualNodes.push({ text: paragraphText, nodeKind: "paragraph", locator: { nodeKind: "paragraph", location: paragraphOrdinal } });
        paragraphDepth -= 1;
        if (!paragraphDepth) paragraphOrder = 0;
      }
      if (tag.local === "tc" && cellDepth) {
        if (cellDepth === 1 && cellText.trim()) manualNodes.push({ text: cellText, nodeKind: "table_cell", locator: { nodeKind: "table_cell", location: cellOrdinal } });
        cellDepth -= 1;
      }
      if (tag.local === "tbl" && tableDepth) tableDepth -= 1;
    }
    if (activeRevision?.depth === stack.length) {
      activeRevision.fragment.endOrder = order;
      activeRevision = undefined;
    }
    stack.pop();
  }, text => {
    if (field?.inInstruction) { field.instruction += text; return; }
    if (!tDepth && !deletedDepth) return;
    const fragment = activeRevision?.fragment;
    if (!fragment) { if (tDepth) appendText(text); return; }
    fragment.text += text;
    appendText(text, !deletedDepth && fragment.kind !== "del", fragment.kind === "del");
  });
  if (field) fieldIssue();
  if (active.size || idToName.size || anchors.some(anchor => anchor.endOrder < anchor.startOrder)) issues.push({ code: "unclosed_anchor", message: "One or more DOCX bookmarks have no matching end locator." });
  for (const ranges of activeCommentRanges.values()) for (const range of ranges) issues.push({ code: "comment_range_end_missing", message: "A Word comment range has no matching end locator.", locator: `word/document.xml:${range.startOrder}` });
  if (unanchoredText.length) issues.push({ code: "unanchored_docx_text", message: "Visible DOCX text outside Sestina locators remains unmapped and is not imported." });
  for (const anchor of anchors) if (revisedParagraphs.has(anchor.startParagraph) || revisedParagraphs.has(anchor.endParagraph)) revisedBookmarks.add(anchor.name);
  return { anchors, allText, unanchoredText, manualNodes, duplicateAnchorNames, imageRelIds, usedRelationshipIds, commentRanges, commentReferences, issues, tableCells, revisions, revisedBookmarks };
}

function readCustomManifest(bytes: Uint8Array, budget: { nodes: number; bytes: number }): ManuscriptDocxReflowManifest | null {
  if (!bytes.byteLength) return null;
  const stack: string[] = []; let propertyName = "", value = "", selected = false;
  parseXml(bytes, "docProps/custom.xml", budget, tag => { stack.push(tag.local); if (tag.local === "property") propertyName = xmlAttribute(tag, "name"); if (propertyName === "SestinaReflowManifest" && tag.local === "lpwstr") selected = true; }, tag => { if (tag.local === "lpwstr") selected = false; stack.pop(); }, text => { if (selected) value += text; });
  if (!value) return null;
  try { return JSON.parse(value) as ManuscriptDocxReflowManifest; } catch { throw new Error("DOCX reflow custom property is malformed"); }
}

function addManualDocxCandidates(result: ReturnType<typeof resultBase>, scan: DocxDocumentScan, projection: ManuscriptExportProjection, reason: string) {
  const unsafe = scan.imageRelIds.length > 0 || scan.revisions.length > 0 || scan.issues.some(issue => ["tracked_changes", "field_code", "complex_table", "nested_table", "unsupported_embedded_content", "unsupported_formula"].includes(issue.code)) ||
    result.unsupported.some(issue => ["embedded_content"].includes(issue.code));
  if (unsafe) {
    for (const node of scan.manualNodes) addUnmapped(result, node.text, "unsupported_docx_structure", node.locator);
    return;
  }
  const generatedHeading = /^(?:引用记录\s*\/\s*Citation records|来源与版本索引\s*\/\s*Source and version index|References|参考文献|Bibliography|Works Cited)$/i;
  const generatedText = new Set<string>();
  for (const node of projection.content) {
    if (node.type === "document_title" || node.type === "section_heading" || node.type === "bibliography_heading" || node.type === "source_appendix_heading") generatedText.add(node.text);
    else if (node.type === "status_note") generatedText.add(`${node.label}：${node.message}`);
    else if (node.type === "figure") { generatedText.add(node.figure.captionText); if (node.figure.explanationText) generatedText.add(node.figure.explanationText); }
    else if (node.type === "reference") for (const line of node.lines) generatedText.add(line);
    else if (node.type === "source_appendix_entry") { generatedText.add(node.title); for (const line of node.lines) generatedText.add(line); }
    else if (node.type === "export_warning") generatedText.add(`导出提示 / Export note: ${node.message}`);
  }
  let generatedSection = false;
  for (const node of scan.manualNodes) {
    const normalized = node.text.trim();
    if (generatedHeading.test(normalized)) generatedSection = true;
    const generated = generatedText.has(normalized) || generatedSection || /^(?:Figure\s+\d+|图\s*\d+)\s*[.:：]|^作者解释\s*\/\s*Author explanation\b|^(?:导出提示\s*\/\s*Export note:|Export note:)/i.test(normalized);
    const tooLarge = Buffer.byteLength(node.text, "utf8") > 1024 * 1024;
    addUnmapped(result, node.text, generated ? "unsupported_docx_generated_content" : tooLarge ? "unsupported_docx_node_too_large" : reason,
      node.locator);
  }
  if (!scan.manualNodes.length && scan.allText.length) addUnmappedChunks(result, scan.allText.join(""), "unsupported_docx_unstructured_text", "docx:word/document.xml");
}

function anchoredWordRevisions(scan: DocxDocumentScan, expected: ReadonlyMap<string, ManuscriptDocxReflowAnchor>,
  rows: ReadonlyMap<string, readonly DocxAnchorText[]>, status: ReadonlyMap<string, ManuscriptExternalFormatBlock["anchorStatus"]>, result: ReturnType<typeof resultBase>) {
  const byBookmark = new Map<string, AnchoredDocxRevision[]>(), unresolvedParagraphs = new Set<number>();
  for (const fragment of scan.revisions) {
    if (fragment.reason === "tracked_changes") continue;
    const bookmark = fragment.bookmark, name = bookmark?.name, anchor = name ? expected.get(name) : undefined, row = name ? rows.get(name)?.[0] : undefined;
    const reason = fragment.reason ?? (anchor?.role === "generated" ? "word_revision_generated" : anchor?.nodeKind === "table_cell" ? "word_revision_table"
      : anchor && (anchor.role !== "author" || anchor.nodeKind !== "paragraph") ? "word_revision_unsupported_content"
      : !name || !anchor || !row || status.get(name) !== "verified" || !row.directParagraph || row.tableDepth !== 0 ||
        row.startParagraph !== fragment.paragraph || row.endParagraph !== fragment.paragraph || row.endOrder <= fragment.endOrder
        ? "word_revision_ambiguous_anchor" : undefined);
    if (reason || !bookmark || !name || !fragment.text || /[\r\n\t]/.test(fragment.text)) {
      result.unsupported.push(wordRevisionIssue(reason ?? "word_revision_unsupported_content", fragment.order));
      unresolvedParagraphs.add(fragment.paragraph);
    } else {
      const list = byBookmark.get(name) ?? [];
      list.push({ ...fragment, bookmark });
      byBookmark.set(name, list);
    }
  }
  for (const [name, [first]] of byBookmark) if (first && unresolvedParagraphs.has(first.paragraph)) {
    byBookmark.delete(name);
    result.unsupported.push(wordRevisionIssue("word_revision_ambiguous_anchor", first.order));
  }
  return byBookmark;
}

function wordParagraphRevisions(block: ManuscriptExportBlock, anchor: ManuscriptDocxReflowAnchor, row: DocxAnchorText,
  fragments: readonly AnchoredDocxRevision[], rawDigest: string, objectReferences: WordObjectReferences): readonly ManuscriptExternalWordRevision[] | WordRevisionReason {
  const baseline = anchorBaseText(block, anchor.nodeId), range = locateNodeSource(block, block.originalText, anchor.nodeId);
  if (baseline === null || !range) return "word_revision_unsupported_content";
  if (row.rejectedText !== baseline || sha(baseline) !== anchor.textDigest) return "word_revision_baseline_mismatch";
  const raw = block.originalText.slice(range.start, range.end);
  if (containsUnsupportedInlineStructure(raw)) return "word_revision_unsupported_content";
  const boundaries = raw === baseline ? undefined : markdownVisibleMap(raw, objectReferences);
  const links = boundaries?.links ?? [];
  if (links.length && (links.length !== row.links.length || links.some((link, index) => {
    const returned = row.links[index];
    return !link.target || returned?.target !== link.target || returned.start !== link.start || returned.end !== link.end;
  }))) return "word_object_reference_target_mismatch";
  if (raw !== baseline && boundaries?.text !== baseline) return "word_revision_unsupported_content";
  const offsets = new Map<number, { before: number; after: number }>();
  if (boundaries) {
    let position = 0;
    for (const [index, segment] of graphemes(baseline).entries()) {
      const previous = boundaries.spans[index - 1], next = boundaries.spans[index];
      if (next) offsets.set(position, { before: previous?.end ?? 0, after: next.start });
      position += segment.length;
    }
    offsets.set(position, { before: boundaries.spans.at(-1)?.end ?? 0, after: raw.length });
  }
  const groups: { order: number; offset: number; deletedText: string; insertedText: string }[] = [];
  let previous: DocxRevisionFragment | undefined;
  for (const fragment of fragments) {
    const offset = fragment.bookmark.offset;
    let group = groups.at(-1);
    // Word saves replacements as adjacent deletion and insertion wrappers in either order.
    if (!group || !previous || previous.endOrder + 1 !== fragment.order || group.offset + group.deletedText.length !== offset ||
        !fragment.author || fragment.author !== previous.author || fragment.date !== previous.date) {
      group = { order: fragment.order, offset, deletedText: "", insertedText: "" };
      groups.push(group);
    }
    if (fragment.kind === "del") group.deletedText += fragment.text;
    else group.insertedText += fragment.text;
    previous = fragment;
  }
  const revisions: ManuscriptExternalWordRevision[] = [];
  for (const group of groups) {
    const { offset, deletedText, insertedText } = group, endOffset = offset + deletedText.length;
    if (deletedText === insertedText) continue;
    if (links.some(link => offset < link.end && link.start < endOffset)) return "word_revision_unsupported_content";
    if (!wellFormedOffset(baseline, offset) || !wellFormedOffset(baseline, endOffset) || baseline.slice(offset, endOffset) !== deletedText)
      return "word_revision_ambiguous_anchor";
    const start = boundaries ? offsets.get(offset)?.after : offset, end = boundaries ? offsets.get(endOffset)?.before : endOffset;
    if (start === undefined || end === undefined || start > end || raw.slice(start, end) !== deletedText) return "word_revision_unsupported_content";
    const prior = revisions.at(-1);
    if (prior && (range.start + start <= prior.start || range.start + start < prior.end)) return "word_revision_ambiguous_anchor";
    revisions.push({ id: `wordrev_${sha(`${rawDigest}\0${anchor.bookmark}\0${group.order}`).slice(0, 24)}`, bookmark: anchor.bookmark,
      start: range.start + start, end: range.start + end, deletedText, insertedText });
  }
  if (revisions.length) {
    const changed = applyManuscriptExternalWordRevisions(raw, revisions.map(revision => ({ ...revision, start: revision.start - range.start, end: revision.end - range.start })));
    if (Buffer.byteLength(changed, "utf8") > MANUSCRIPT_EXTERNAL_LIMITS.blockTextBytes) return "word_revision_unsupported_content";
    if (changed.trim() || row.text.trim()) {
      const nodes = parseManuscriptMarkdown(changed).nodes, node = nodes[0];
      if (nodes.length !== 1 || node?.type !== "paragraph" || visibleInline(node.children, objectReferences) !== row.text) return "word_revision_unsupported_content";
    }
  }
  return revisions;
}

function parseDocx(bytes: Uint8Array, projection: ManuscriptExportProjection, handoffManifest: unknown): ManuscriptExternalFormatResult {
  if (bytes.byteLength > MANUSCRIPT_EXTERNAL_LIMITS.sourceBytes) throw new Error("DOCX snapshot exceeds the size limit");
  const result = resultBase("docx", bytes), metadata = inspectZip(bytes);
  let archive: Record<string, Uint8Array>;
  try { archive = unzipSync(bytes); } catch { throw new Error("DOCX archive could not be safely decoded"); }
  if (Object.keys(archive).length !== metadata.length) throw new Error("DOCX archive entry count changed during extraction");
  for (const entry of metadata) {
    const actual = archive[entry.name];
    if (actual?.byteLength !== entry.expanded) throw new Error("DOCX extracted entry size differs from its bounded directory");
    if (crc32(actual) !== entry.crc) throw new Error("DOCX extracted entry CRC does not match its directory");
  }
  const get = (name: string) => archive[name] ?? new Uint8Array();
  if (!get("[Content_Types].xml").byteLength || !get("_rels/.rels").byteLength || !get("word/document.xml").byteLength) throw new Error("DOCX package is missing required OOXML parts");
  const budget = { nodes: 0, bytes: 0 };
  const rootRelationships = parseRelationships(get("_rels/.rels"), "_rels/.rels", archive, budget, result);
  if (!rootRelationships.some(rel => !rel.external && rel.target.replace(/^\//, "") === "word/document.xml")) throw new Error("DOCX office-document relationship is missing");
  const relPath = "word/_rels/document.xml.rels", documentRels = get(relPath).byteLength ? parseRelationships(get(relPath), relPath, archive, budget, result) : [];
  const resolveDocumentPart = (target: string) => target.startsWith("/") ? target.slice(1) : path.normalize(path.join("word", target));
  const commentParts = Object.keys(archive).filter(name => /^word\/comments\d*\.xml$/i.test(name)), commentsRelationships = documentRels.filter(rel => rel.type === "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments"),
    selectedCommentsRelationship = commentsRelationships[0], selectedCommentsPart = selectedCommentsRelationship && !selectedCommentsRelationship.external
      ? resolveDocumentPart(selectedCommentsRelationship.target) : commentParts.includes("word/comments.xml") ? "word/comments.xml" : undefined,
    commentsRelationshipVerified = commentsRelationships.length === 1 && !selectedCommentsRelationship?.external && Boolean(selectedCommentsPart && archive[selectedCommentsPart]);
  let parsedComments: ParsedDocxComment[] = [];
  if (commentsRelationships.length > 1 || (commentParts.length > 0 && commentsRelationships.length !== 1))
    result.unsupported.push({ code: "comments_relationship_ambiguous", message: "The DOCX comment body part does not have one unique internal document relationship.", locator: "word/_rels/document.xml.rels" });
  if (selectedCommentsPart && archive[selectedCommentsPart]) parsedComments = parseCommentPart(get(selectedCommentsPart), selectedCommentsPart, budget);
  const extensionParts = Object.keys(archive).filter(name => /^word\/commentsExtended(?:\d*)\.xml$/i.test(name)),
    extensionRelationships = documentRels.filter(rel => rel.type === "http://schemas.microsoft.com/office/2011/relationships/commentsExtended"), selectedExtensionRelationship = extensionRelationships[0],
    selectedExtensionPart = selectedExtensionRelationship && !selectedExtensionRelationship.external ? resolveDocumentPart(selectedExtensionRelationship.target)
      : extensionParts[0], extensionsRelationshipVerified = extensionParts.length === 0 && extensionRelationships.length === 0 || extensionRelationships.length === 1 && !selectedExtensionRelationship?.external && Boolean(selectedExtensionPart && archive[selectedExtensionPart]);
  let parsedExtensions: ParsedDocxCommentExtension[] = [];
  if (selectedExtensionPart && archive[selectedExtensionPart] && extensionsRelationshipVerified)
    parsedExtensions = parseCommentExtensions(get(selectedExtensionPart), selectedExtensionPart, budget, result);
  const deferredCommentParts = Object.keys(archive).filter(name => /^word\/comments(?:Ids|Extensible)(?:\d*)\.xml$/i.test(name));
  if (deferredCommentParts.length) {
    result.unsupported.push(...deferredCommentParts.map(part => ({ code: "comments_extension_uninterpreted", message: "This Word comment identity extension is preserved in the frozen source but is not interpreted as local identity or completion evidence.", locator: part })));
    parsedComments = parsedComments.map(comment => ({ ...comment, unsupportedParts: [...new Set([...comment.unsupportedParts, "comment_identity_extension_uninterpreted"])] }));
  }
  const knownCommentParts = new Set([selectedCommentsPart, selectedExtensionPart, ...deferredCommentParts]);
  const unrecognizedCommentParts = Object.keys(archive).filter(name => /^word\/comments[^/]*\.xml$/i.test(name) && !knownCommentParts.has(name));
  if (unrecognizedCommentParts.length) {
    result.unsupported.push(...unrecognizedCommentParts.map(part => ({ code: "comments_extension_uninterpreted", message: "An additional Word comment part is retained in the frozen source but is not interpreted.", locator: part })));
    parsedComments = parsedComments.map(comment => ({ ...comment, unsupportedParts: [...new Set([...comment.unsupportedParts, "additional_comment_part_uninterpreted"])] }));
  }
  if (extensionParts.length && !extensionsRelationshipVerified) {
    result.unsupported.push({ code: "comments_extended_relationship_unverified", message: "The DOCX thread and resolution part is not linked by one verified document relationship.", locator: extensionParts[0] });
    parsedComments = parsedComments.map(comment => ({ ...comment, unsupportedParts: [...new Set([...comment.unsupportedParts, "comments_extended_relationship_unverified"])] }));
  }
  if (commentParts.some(part => part !== selectedCommentsPart))
    result.unsupported.push({ code: "comments_part_unrelated", message: "An additional DOCX comments part is preserved but not merged because it is not the uniquely related comments source.", locator: commentParts.find(part => part !== selectedCommentsPart) });
  const manifest = readCustomManifest(get("docProps/custom.xml"), budget),
    knownGenerator = manifest?.generatorVersion === "1.0.0" || manifest?.generatorVersion === "1.0.1" || manifest?.generatorVersion === "1.0.2",
    expected = createManuscriptDocxReflowManifest(projection, manifest?.generatorVersion === "1.0.0" ? "1.0.0" : manifest?.generatorVersion === "1.0.1" ? "1.0.1" : "1.0.2");
  const scan = scanDocumentXml(get("word/document.xml"), budget);
  result.unsupported.push(...scan.issues);
  for (const id of scan.usedRelationshipIds) if (!documentRels.some(relationship => relationship.id === id)) throw new Error(`word/document.xml references missing relationship ${id}`);
  for (const part of Object.keys(archive)) {
    if (/^word\/vbaProject\.bin$/i.test(part) || /^word\/embeddings\//i.test(part) || /^word\/activeX\//i.test(part) || /^word\/externalLinks\//i.test(part))
      result.unsupported.push({ code: "embedded_content", message: "Macros, embedded objects, ActiveX controls, and external linked packages are not imported.", locator: part });
    if (/^word\/comments/i.test(part)) {
      if (!knownCommentParts.has(part)) parseXml(get(part), part, budget, () => undefined, () => undefined);
      continue;
    }
    if (/\.rels$/i.test(part) && part !== "_rels/.rels" && part !== relPath)
      parseRelationships(get(part), part, archive, budget, result);
    if (/\.xml$/i.test(part) && part !== "word/document.xml" && part !== "word/_rels/document.xml.rels" && part !== "_rels/.rels" && part !== "docProps/custom.xml") {
      const xml = get(part);
      if (xml.byteLength > MANUSCRIPT_EXTERNAL_LIMITS.xmlPartBytes) throw new Error(`${part} exceeds the XML part limit`);
      // Validate all package XML for well-formedness, bounded nodes, and DTD/entity rejection.
      parseXml(xml, part, budget, () => undefined, () => undefined);
    }
  }
  const anchorRows = new Map<string, DocxAnchorText[]>();
  for (const anchor of scan.anchors) anchorRows.set(anchor.name, [...(anchorRows.get(anchor.name) ?? []), anchor]);
  const expectedByBookmark = new Map(expected.anchors.map(anchor => [anchor.bookmark, anchor]));
  const manifestMatches = Boolean(manifest && knownGenerator && JSON.stringify(manifest) === JSON.stringify(expected));
  if (manifest && !manifestMatches) result.unsupported.push({ code: "handoff_baseline_mismatch", message: "The DOCX custom property does not match the selected local manuscript revision." });
  if (manifest && handoffManifest !== undefined && JSON.stringify(handoffManifest) !== JSON.stringify(expected)) result.warnings.push({ code: "external_manifest_ignored", message: "A separately supplied external manifest did not replace the local projection used for identity and baseline verification." });
  if (!manifestMatches) {
    for (const fragment of scan.revisions) if (fragment.reason !== "tracked_changes")
      result.unsupported.push(wordRevisionIssue(fragment.reason ?? "word_revision_baseline_mismatch", fragment.order));
    addManualDocxCandidates(result, scan, projection, "legacy_docx_candidate_requires_manual_mapping");
    result.comments = parseDocxComments({ comments: parsedComments, extensions: parsedExtensions, scan, expected, projection, anchorRows,
      anchorStatus: new Map(), commentsRelationshipVerified, extensionsRelationshipVerified, mappingAllowed: false, result });
    return result;
  }
  if (scan.tableCells !== expected.anchors.filter(anchor => anchor.nodeKind === "table_cell").length)
    result.unsupported.push({ code: "table_structure_changed", message: "DOCX table cell count differs from the selected baseline; table structure is not mapped." });
  if (scan.unanchoredText.length) addUnmappedChunks(result, scan.unanchoredText.join(""), "unanchored_docx_text", "docx:unanchored");
  const expectedSequence = expected.anchors.map(anchor => anchor.bookmark), externalSequence = scan.anchors.map(anchor => anchor.name);
  const knownExternal = externalSequence.filter(name => expectedByBookmark.has(name));
  const sequenceMismatch = knownExternal.some((name, index) => name !== expectedSequence.filter(candidate => anchorRows.has(candidate))[index]);
  for (const name of anchorRows.keys()) if (!expectedByBookmark.has(name)) result.unsupported.push({ code: "unknown_anchor", message: "The DOCX contains an unrecognized Sestina bookmark.", locator: `word/document.xml:${name}` });
  const externalImages = scan.imageRelIds.map(id => documentRels.find(rel => rel.id === id)).filter((rel): rel is XmlRelationship => Boolean(rel));
  const embeddedImageParts = externalImages.filter(rel => !rel.external).map(rel => path.normalize(path.join("word", rel.target)));
  const expectedImageDigests = new Set(projection.sections.flatMap(section => section.blocks.flatMap(block => block.figure ? [block.figure.png.digest] : [])));
  for (const part of embeddedImageParts) if (!expectedImageDigests.has(sha(get(part)))) result.unsupported.push({ code: "image_changed", message: "An embedded image differs from the frozen exported figure; image pixels are not imported.", locator: part });
  if (embeddedImageParts.length !== expectedImageDigests.size) result.unsupported.push({ code: "image_changed", message: "The DOCX image set differs from the frozen exported figures; image changes are not imported." });

  const localOrder = new Map(expectedSequence.map((name, index) => [name, index]));
  const inDocument = scan.anchors.filter(anchor => expectedByBookmark.has(anchor.name));
  const movedNames = new Set<string>(); let previous = -1;
  for (const anchor of inDocument) {
    const expectedIndex = localOrder.get(anchor.name) ?? -1;
    if (expectedIndex < previous) movedNames.add(anchor.name);
    previous = Math.max(previous, expectedIndex);
  }
  const globalUnsafe = result.unsupported.some(issue => ["tracked_changes", "field_code", "complex_table", "nested_table", "unsupported_embedded_content", "unsupported_formula", "unclosed_anchor", "table_structure_changed"].includes(issue.code));
  const hasAuthorEvidence = projection.sections.some(section => section.blocks.some(block => Boolean(block.authorEvidence)));
  const externalText = new Map<string, string>();
  const status = new Map<string, ManuscriptExternalFormatBlock["anchorStatus"]>();
  for (const anchor of expected.anchors) {
    const rows = anchorRows.get(anchor.bookmark) ?? [];
    const row = rows[0];
    let state: ManuscriptExternalFormatBlock["anchorStatus"] = rows.length > 1 || scan.duplicateAnchorNames.has(anchor.bookmark) ? "duplicate" : !row ? "missing" : movedNames.has(anchor.bookmark) || sequenceMismatch ? "moved" : "verified";
    const malformed = Boolean(row && ((anchor.nodeKind === "table_cell" && row.cellDepth < 1) || (anchor.nodeKind !== "table_cell" && row.paragraphDepth < 1) || row.endOrder < row.startOrder));
    if (state === "verified" && malformed) state = "invalid";
    if (globalUnsafe && state === "verified") state = "invalid";
    status.set(anchor.bookmark, state);
    if (state === "duplicate") result.unsupported.push({ code: "duplicate_anchor", message: "A DOCX locator appears more than once; neither copy is selected automatically.", locator: `docx:${anchor.bookmark}` });
    else if (state === "missing") result.unsupported.push({ code: "missing_anchor", message: "A DOCX locator is missing; the block is not treated as deleted.", locator: `docx:${anchor.bookmark}` });
    else if (state === "moved") result.unsupported.push({ code: "moved_anchor", message: "A DOCX locator moved relative to the exported structure and requires manual review.", locator: `docx:${anchor.bookmark}` });
    else if (state === "invalid" && malformed) result.unsupported.push({ code: "anchor_structure_mismatch", message: "A DOCX locator does not match its expected paragraph or table-cell structure.", locator: `docx:${anchor.bookmark}` });
    if (row && state === "verified") {
      externalText.set(anchor.bookmark, row.text);
      // The source index, bibliography and support notes are generated, not
      // authored paragraphs. Surface changes as unmapped, never as edits to
      // author text. Older projections retain their historical behavior.
      const provenance = anchor.nodeId === "status:author_evidence" || anchor.nodeId.startsWith("reference:") || anchor.nodeId.startsWith("appendix:block:");
      if (hasAuthorEvidence && anchor.role === "generated" && provenance && sha(row.text) !== anchor.textDigest) {
        result.unsupported.push({ code: "generated_provenance_changed", message: "Generated citation or provenance text changed in the DOCX and requires manual review; it is not imported as author text.", locator: `docx:${anchor.bookmark}` });
        addUnmappedChunks(result, row.text, "generated_provenance_requires_review", `docx:${anchor.bookmark}`);
      }
    }
  }
  const objectAnchors = manuscriptDocxObjectAnchors(projection, expected);
  const numbering = manuscriptObjectNumbering({ language: projection.identity.language,
    sections: projection.sections.map(section => ({ blocks: section.blocks.map(block => ({ id: block.blockId, kind: block.kind })) })) });
  const objectReferences: WordObjectReferences = new Map([...numbering.values()].map(({ kind, blockId, label }) => {
    const key = `sestina-object:${kind}:${blockId}`, target = objectAnchors.get(key);
    return [key, { label, target: target && status.get(target) === "verified" ? target : null }];
  }));
  const trackedByBookmark = anchoredWordRevisions(scan, expectedByBookmark, anchorRows, status, result);
  result.comments = parseDocxComments({ comments: parsedComments, extensions: parsedExtensions, scan, expected, projection, anchorRows, anchorStatus: status,
    commentsRelationshipVerified, extensionsRelationshipVerified, mappingAllowed: !globalUnsafe, result });
  for (const [name, rows] of anchorRows) if (!expectedByBookmark.has(name)) for (const row of rows) addUnmapped(result, row.text, "unknown_docx_bookmark_content", `docx:${name}`);

  const blockAnchorMap = new Map<string, ManuscriptDocxReflowAnchor[]>();
  for (const anchor of expected.anchors) if (anchor.sectionId && anchor.blockId) {
    const key = `${anchor.sectionId}\0${anchor.blockId}`;
    blockAnchorMap.set(key, [...(blockAnchorMap.get(key) ?? []), anchor]);
  }
  const pendingPatches = new Map<string, MarkdownNodePatch[]>();
  for (const section of projection.sections) for (const block of section.blocks) {
    const key = `${section.sectionId}\0${block.blockId}`, anchors = blockAnchorMap.get(key) ?? [], allVerified = anchors.every(anchor => status.get(anchor.bookmark) === "verified");
    const hasTrackedContent = anchors.some(anchor => scan.revisedBookmarks.has(anchor.bookmark)), wordRevisions: ManuscriptExternalWordRevision[] = [];
    let candidateText = block.originalText, caption: string | undefined, explanation: string | undefined, changed = false, contentInvalid = false;
    if (hasTrackedContent) {
      for (const anchor of anchors) {
        const fragments = trackedByBookmark.get(anchor.bookmark), first = fragments?.[0], row = anchorRows.get(anchor.bookmark)?.[0];
        if (fragments && first && row && allVerified && !block.figure && block.kind !== "table") {
          const revisions = wordParagraphRevisions(block, anchor, row, fragments, result.rawDigest, objectReferences);
          if (typeof revisions === "string") result.unsupported.push(wordRevisionIssue(revisions, first.order));
          else wordRevisions.push(...revisions);
        } else if (first) result.unsupported.push(wordRevisionIssue(block.kind === "table" ? "word_revision_table" : "word_revision_ambiguous_anchor", first.order));
        else if (row && !scan.revisedBookmarks.has(anchor.bookmark) && anchor.role === "author" && sha(row.text) !== anchor.textDigest)
          result.unsupported.push(wordRevisionIssue("word_revision_baseline_mismatch", row.startOrder));
      }
    }
    else if (block.figure) {
      const cap = anchors.find(anchor => anchor.role === "figure_caption"), exp = anchors.find(anchor => anchor.role === "figure_author_explanation");
      if (cap && status.get(cap.bookmark) === "verified") {
        const raw = externalText.get(cap.bookmark) ?? "", expectedPrefix = `${block.figure.label}. `;
        if (raw.startsWith(expectedPrefix)) {
          const value = raw.slice(expectedPrefix.length);
          if (Buffer.byteLength(value, "utf8") <= MANUSCRIPT_EXTERNAL_LIMITS.blockTextBytes) { caption = value; changed ||= caption !== block.figure.caption; }
          else { contentInvalid = true; result.unsupported.push({ code: "block_text_limit", message: "The edited figure caption exceeds the supported text size and remains unmapped.", locator: `docx:${cap.bookmark}` }); addUnmappedChunks(result, value, "block_text_limit_requires_manual_review", `docx:${cap.bookmark}`); }
        } else { contentInvalid = true; result.unsupported.push({ code: "figure_caption_structure", message: "The figure caption locator no longer has its exported caption label; the caption remains unmapped.", locator: `docx:${cap.bookmark}` }); addUnmappedChunks(result, raw, "figure_caption_structure_requires_manual_review", `docx:${cap.bookmark}`); }
      }
      if (exp && status.get(exp.bookmark) === "verified") {
        const prefix = "作者解释 / Author explanation (not independently verified): ", raw = externalText.get(exp.bookmark) ?? "";
        if (raw.startsWith(prefix)) {
          const value = raw.slice(prefix.length);
          if (Buffer.byteLength(value, "utf8") <= MANUSCRIPT_EXTERNAL_LIMITS.blockTextBytes) { explanation = value; changed ||= explanation !== block.figure.authorExplanation; }
          else { contentInvalid = true; result.unsupported.push({ code: "block_text_limit", message: "The edited figure explanation exceeds the supported text size and remains unmapped.", locator: `docx:${exp.bookmark}` }); addUnmappedChunks(result, value, "block_text_limit_requires_manual_review", `docx:${exp.bookmark}`); }
        } else { contentInvalid = true; result.unsupported.push({ code: "figure_explanation_structure", message: "The figure explanation locator no longer has its exported explanatory label.", locator: `docx:${exp.bookmark}` }); addUnmappedChunks(result, raw, "figure_explanation_structure_requires_manual_review", `docx:${exp.bookmark}`); }
      }
    } else {
      const edits = anchors.filter(anchor => anchor.role === "author" && status.get(anchor.bookmark) === "verified").map(anchor => ({ anchor, external: externalText.get(anchor.bookmark) ?? "" }));
      for (const edit of edits) {
        if (Buffer.byteLength(edit.external, "utf8") > MANUSCRIPT_EXTERNAL_LIMITS.blockTextBytes) { contentInvalid = true; result.unsupported.push({ code: "block_text_limit", message: "The edited Word text exceeds the supported text size and remains unmapped.", locator: `docx:${edit.anchor.bookmark}` }); addUnmappedChunks(result, edit.external, "block_text_limit_requires_manual_review", `docx:${edit.anchor.bookmark}`); continue; }
        const baselineVisible = anchorBaseText(block, edit.anchor.nodeId);
        if (baselineVisible === null) { contentInvalid = true; result.unsupported.push({ code: "unmapped_docx_node", message: "The Word locator does not correspond to a supported node in the exact local block structure.", locator: `docx:${edit.anchor.bookmark}` }); addUnmappedChunks(result, edit.external, "unmapped_docx_node_requires_manual_review", `docx:${edit.anchor.bookmark}`); continue; }
        if (edit.external === baselineVisible) continue;
        const updated = patchMarkdownNode(block, block.originalText, edit.anchor.nodeId, baselineVisible, edit.external);
        if (updated === null) { contentInvalid = true; result.unsupported.push({ code: "unsupported_text_mapping", message: "The changed Word text cannot be safely mapped back to the original Markdown formatting and structure.", locator: `docx:${edit.anchor.bookmark}` }); addUnmappedChunks(result, edit.external, "unsupported_text_mapping_requires_manual_review", `docx:${edit.anchor.bookmark}`); continue; }
        const patches = pendingPatches.get(key) ?? [];
        if (patches.some(existing => updated.range.start < existing.range.end && existing.range.start < updated.range.end)) {
          contentInvalid = true;
          result.unsupported.push({ code: "overlapping_docx_edits", message: "Two Word locators overlap the same Markdown source range and cannot be applied safely.", locator: `docx:${edit.anchor.bookmark}` });
          addUnmappedChunks(result, edit.external, "overlapping_docx_edits_requires_manual_review", `docx:${edit.anchor.bookmark}`);
          continue;
        }
        // Source edits are independently anchored in the exact original Markdown block.
        patches.push(updated); pendingPatches.set(key, patches);
      }
      const patches = pendingPatches.get(key) ?? [];
      for (const patch of [...patches].sort((a, b) => b.range.start - a.range.start)) candidateText = `${candidateText.slice(0, patch.range.start)}${patch.text}${candidateText.slice(patch.range.end)}`;
      changed = candidateText !== block.originalText;
      if (changed && Buffer.byteLength(candidateText, "utf8") > MANUSCRIPT_EXTERNAL_LIMITS.blockTextBytes) { contentInvalid = true; result.unsupported.push({ code: "block_text_limit", message: "The combined edited Word block exceeds the supported text size and remains unmapped.", locator: `docx:word/document.xml#${section.sectionId}/${block.blockId}` }); addUnmappedChunks(result, candidateText, "block_text_limit_requires_manual_review", `docx:word/document.xml#${section.sectionId}/${block.blockId}`); candidateText = block.originalText; changed = false; }
    }
    const anchorState: ManuscriptExternalFormatBlock["anchorStatus"] = anchors.some(anchor => status.get(anchor.bookmark) === "duplicate") ? "duplicate"
      : anchors.some(anchor => status.get(anchor.bookmark) === "moved") ? "moved"
      : anchors.some(anchor => status.get(anchor.bookmark) === "missing") ? "missing" : allVerified ? contentInvalid ? "invalid" : "verified" : "invalid";
    result.blocks.push({ sectionId: section.sectionId, blockId: block.blockId, kind: block.kind, baseText: block.originalText,
      externalText: changed ? candidateText : block.originalText, locator: `docx:word/document.xml#${section.sectionId}/${block.blockId}`,
      anchorStatus: anchorState, nodeKind: block.figure ? "figure" : block.kind === "table" ? "table" : "markdown_block",
      sourceShapeDigest: sha(JSON.stringify(block.nodes)),
      ...(wordRevisions.length ? { wordRevisions } : {}),
      ...(block.figure ? { baseFigureCaption: block.figure.caption, ...(caption !== undefined ? { externalFigureCaption: caption } : {}),
        baseFigureAuthorExplanation: block.figure.authorExplanation, ...(explanation !== undefined ? { externalFigureAuthorExplanation: explanation } : {}) } : {}) });
  }
  return result;
}

export function anchorBaseText(block: ManuscriptExportBlock, nodeId: string): string | null {
  const parts = nodeId.split("."); const top = /^n(\d+)$/.exec(parts.shift() ?? "");
  if (!top) return null;
  let node: ManuscriptExportMarkdownNode | undefined = block.nodes[Number(top[1])];
  while (parts.length) {
    const part = parts.shift() ?? "";
    if (/^q\d+$/.test(part) && node?.type === "blockquote") node = node.nodes[Number(part.slice(1))];
    else if (/^h\d+$/.test(part) && node?.type === "table") return visibleInline(node.header[Number(part.slice(1))] ?? []);
    else if (/^r\d+$/.test(part) && node?.type === "table") {
      const row = node.rows[Number(part.slice(1))], column = parts.shift() ?? "";
      const cell = /^c\d+$/.test(column) ? row?.[Number(column.slice(1))] : undefined;
      return cell ? visibleInline(cell) : null;
    }
    else if (/^i\d+$/.test(part) && node?.type === "list") {
      const item = node.items[Number(part.slice(1))], next = parts.shift() ?? "";
      if (!/^n\d+$/.test(next)) return null;
      node = item?.nodes[Number(next.slice(1))];
    } else return null;
  }
  if (!node) return null;
  if (node.type === "paragraph" || node.type === "heading") return visibleInline(node.children);
  if (node.type === "code_block") return node.text;
  if (node.type === "unsupported") return node.raw;
  return null;
}
function wellFormedOffset(text: string, offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length) return false;
  if (offset > 0 && offset < text.length) {
    const left = text.charCodeAt(offset - 1), right = text.charCodeAt(offset);
    if (left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff) return false;
  }
  return true;
}
function tableCellFromNodeId(nodeId: string) {
  const header = /^(?:n\d+(?:\.[A-Za-z0-9]+)*)\.h(\d+)$/.exec(nodeId);
  if (header) return { row: 0, column: Number(header[1]) };
  const cell = /^(?:n\d+(?:\.[A-Za-z0-9]+)*)\.r(\d+)\.c(\d+)$/.exec(nodeId);
  return cell ? { row: Number(cell[1]) + 1, column: Number(cell[2]) } : undefined;
}
function parseDocxComments(input: {
  readonly comments: readonly ParsedDocxComment[];
  readonly extensions: readonly ParsedDocxCommentExtension[];
  readonly scan: DocxDocumentScan;
  readonly expected: ManuscriptDocxReflowManifest;
  readonly projection: ManuscriptExportProjection;
  readonly anchorRows: ReadonlyMap<string, readonly DocxAnchorText[]>;
  readonly anchorStatus: ReadonlyMap<string, ManuscriptExternalFormatBlock["anchorStatus"]>;
  readonly commentsRelationshipVerified: boolean;
  readonly extensionsRelationshipVerified: boolean;
  readonly mappingAllowed: boolean;
  readonly result: ReturnType<typeof resultBase>;
}): ManuscriptExternalComment[] {
  const byCommentId = new Map<string, ParsedDocxComment[]>(), byParaId = new Map<string, ParsedDocxComment[]>(), rangesById = new Map<string, DocxCommentRange[]>();
  for (const comment of input.comments) {
    byCommentId.set(comment.id, [...(byCommentId.get(comment.id) ?? []), comment]);
    if (comment.paraId) byParaId.set(comment.paraId.toLowerCase(), [...(byParaId.get(comment.paraId.toLowerCase()) ?? []), comment]);
  }
  for (const range of input.scan.commentRanges) rangesById.set(range.id, [...(rangesById.get(range.id) ?? []), range]);
  const crossedRangeIds = new Set<string>();
  for (let leftIndex = 0; leftIndex < input.scan.commentRanges.length; leftIndex += 1) for (let rightIndex = leftIndex + 1; rightIndex < input.scan.commentRanges.length; rightIndex += 1) {
    const left = input.scan.commentRanges[leftIndex], right = input.scan.commentRanges[rightIndex];
    if (!left || !right || left.endOrder < 0 || right.endOrder < 0) continue;
    if (left.startOrder < right.startOrder && right.startOrder < left.endOrder && left.endOrder < right.endOrder ||
        right.startOrder < left.startOrder && left.startOrder < right.endOrder && right.endOrder < left.endOrder) {
      crossedRangeIds.add(left.id); crossedRangeIds.add(right.id);
      input.result.unsupported.push({ code: "comment_range_overlap_crossed", message: "Overlapping Word comment ranges cross instead of forming separate or nested ranges; neither mapping is accepted automatically.", locator: "word/document.xml:comments" });
    }
  }
  const extensionsByPara = new Map<string, ParsedDocxCommentExtension[]>();
  for (const extension of input.extensions) extensionsByPara.set(extension.paraId.toLowerCase(), [...(extensionsByPara.get(extension.paraId.toLowerCase()) ?? []), extension]);
  const parentByCommentId = new Map<string, string>(), childrenByCommentId = new Map<string, string[]>(), threadUnsupported = new Map<string, string[]>();
  for (const [paraId, extensionRows] of extensionsByPara) {
    const comment = byParaId.get(paraId);
    if (comment?.length !== 1) {
      input.result.unsupported.push({ code: "comment_thread_orphaned", message: "A Word comment thread record cannot be tied to one comment paragraph in this frozen file.", locator: `word/commentsExtended.xml:${paraId}` });
      continue;
    }
    if (extensionRows.length !== 1) {
      const commentId = comment[0]?.id ?? "";
      threadUnsupported.set(commentId, [...(threadUnsupported.get(commentId) ?? []), "ambiguous_thread_identity"]);
      input.result.unsupported.push({ code: "comment_thread_identity_ambiguous", message: "Duplicate Word comment thread identities cannot be used to establish a unique reply or resolution state.", locator: `word/commentsExtended.xml:${paraId}` });
      continue;
    }
    const extension = extensionRows[0]; if (!extension) continue;
    const row = comment[0]; if (!row) continue;
    if (extension.unsupportedParts.length) threadUnsupported.set(row.id, [...(threadUnsupported.get(row.id) ?? []), ...extension.unsupportedParts]);
    if (extension.parentParaId) {
      const parentRows = byParaId.get(extension.parentParaId.toLowerCase());
      const parent = parentRows?.length === 1 ? parentRows[0] : undefined;
      if (parent) {
        parentByCommentId.set(row.id, parent.id);
        childrenByCommentId.set(parent.id, [...(childrenByCommentId.get(parent.id) ?? []), row.id]);
      } else {
        threadUnsupported.set(row.id, [...(threadUnsupported.get(row.id) ?? []), "unresolved_thread_parent"]);
        input.result.unsupported.push({ code: "comment_thread_parent_missing", message: "A Word comment reply points to a missing or ambiguous parent in this frozen file.", locator: `word/commentsExtended.xml:${paraId}` });
      }
    }
  }
  for (const id of input.scan.commentRanges.map(range => range.id)) if (!byCommentId.has(id))
    input.result.unsupported.push({ code: "comment_range_without_body", message: "A Word comment range points to an absent comment body in the related comments part.", locator: `word/document.xml:comment:${id}` });
  for (const id of input.scan.commentReferences.keys()) if (!byCommentId.has(id))
    input.result.unsupported.push({ code: "comment_reference_without_body", message: "A Word comment reference points to an absent comment body in the related comments part.", locator: `word/document.xml:comment:${id}` });
  const mappings: ManuscriptExternalComment[] = [];
  for (const [index, comment] of input.comments.entries()) {
    const reasons = [...comment.unsupportedParts];
    if (!input.commentsRelationshipVerified) reasons.push("comments_relationship_unverified");
    if (!input.extensionsRelationshipVerified && input.extensions.length) reasons.push("comments_extended_relationship_unverified");
    if (!input.mappingAllowed) reasons.push("selected_local_baseline_not_verified");
    reasons.push(...(threadUnsupported.get(comment.id) ?? []));
    const duplicateId = (byCommentId.get(comment.id)?.length ?? 0) !== 1;
    if (duplicateId) reasons.push("duplicate_comment_id");
    const sourceRanges = rangesById.get(comment.id) ?? [];
    const referenceCount = input.scan.commentReferences.get(comment.id) ?? 0;
    if (crossedRangeIds.has(comment.id)) reasons.push("comment_range_overlap_crossed");
    if (sourceRanges.length === 0) reasons.push("comment_range_missing");
    if (sourceRanges.length > 1) reasons.push("comment_range_duplicate");
    if (referenceCount === 0) reasons.push("comment_reference_missing");
    if (referenceCount > 1) reasons.push("comment_reference_duplicate");
    const sourceRange = sourceRanges[0];
    let mappingStatus: ManuscriptExternalComment["mapping"]["status"], sectionId: string | undefined, blockId: string | undefined, nodeId: string | undefined,
      field: ManuscriptExternalComment["mapping"]["field"] = null, cell: { row: number; column: number } | undefined, start: number | undefined, end: number | undefined, quote: string | undefined;
    if (duplicateId || sourceRanges.length > 1 || referenceCount > 1 || reasons.some(reason => reason === "comments_relationship_unverified" || reason === "comments_extended_relationship_unverified" || reason === "comment_range_overlap_crossed" || reason.startsWith("nested_comment"))) {
      mappingStatus = "unsupported";
    } else if (!input.mappingAllowed) {
      mappingStatus = "requires_confirmation";
    } else if (!sourceRange || sourceRange.endOrder < sourceRange.startOrder || sourceRange.endOffset === null || referenceCount === 0) {
      mappingStatus = "orphaned";
    } else if (sourceRange.startOffset === sourceRange.endOffset || sourceRange.text.length === 0) {
      mappingStatus = "requires_confirmation"; reasons.push("point_comment_has_no_text_range");
    } else if (!sourceRange.startBookmark || sourceRange.startBookmark.name !== sourceRange.endBookmark?.name) {
      mappingStatus = "requires_confirmation"; reasons.push("comment_range_crosses_or_lacks_one_anchor");
    } else {
      const bookmark = sourceRange.startBookmark.name, anchor = input.expected.anchors.find(item => item.bookmark === bookmark), rows = input.anchorRows.get(bookmark) ?? [], row = rows[0];
      const section = anchor?.sectionId ? input.projection.sections.find(item => item.sectionId === anchor.sectionId) : undefined,
        block = anchor?.sectionId && anchor.blockId ? section?.blocks.find(item => item.blockId === anchor.blockId) : undefined;
      if (!anchor || !section || !block || !["author", "figure_caption", "figure_author_explanation"].includes(anchor.role)) {
        mappingStatus = "unsupported"; reasons.push("comment_targets_generated_or_unrepresented_content");
      } else {
        sectionId = anchor.sectionId ?? undefined; blockId = anchor.blockId ?? undefined; nodeId = anchor.nodeId;
        const role = anchor.role,
          fieldForAnchor: ManuscriptExternalComment["mapping"]["field"] = role === "figure_caption" ? "figureCaption" : role === "figure_author_explanation" ? "figureAuthorExplanation" : anchor.nodeKind === "table_cell" ? "tableCell" : "text",
          prefix = role === "figure_caption" && block.figure ? `${block.figure.label}. `
            : role === "figure_author_explanation" && block.figure ? "作者解释 / Author explanation (not independently verified): " : "",
          baseline = role === "figure_caption" ? block.figure?.caption ?? null : role === "figure_author_explanation" ? block.figure?.authorExplanation ?? null : anchorBaseText(block, anchor.nodeId),
          renderedBaseline = baseline === null ? null : `${prefix}${baseline}`,
          offsetStart = sourceRange.startBookmark.offset, offsetEnd = sourceRange.endBookmark.offset,
          targetStart = offsetStart - prefix.length, targetEnd = offsetEnd - prefix.length, state = input.anchorStatus.get(bookmark);
        if (state !== "verified" || rows.length !== 1) {
          mappingStatus = "requires_confirmation"; reasons.push(state === "duplicate" ? "target_anchor_duplicated" : "target_anchor_not_verified");
        } else if (baseline === null || renderedBaseline === null || row?.text !== renderedBaseline || input.scan.revisedBookmarks.has(bookmark) ||
          !wellFormedOffset(renderedBaseline, offsetStart) || !wellFormedOffset(renderedBaseline, offsetEnd) || offsetEnd <= offsetStart) {
          mappingStatus = "requires_confirmation"; reasons.push("external_target_text_changed_or_range_invalid");
        } else if (offsetStart < prefix.length || offsetEnd > prefix.length + baseline.length) {
          mappingStatus = "requires_confirmation"; reasons.push("comment_range_in_export_label_or_trailing_content");
        } else {
          const exactQuote = baseline.slice(targetStart, targetEnd), structuralQuote = sourceRange.text;
          if (structuralQuote !== exactQuote || !exactQuote) {
            mappingStatus = "requires_confirmation"; reasons.push("comment_range_quote_mismatch");
          } else if (fieldForAnchor === "tableCell") {
            cell = tableCellFromNodeId(anchor.nodeId);
            if (!cell || sourceRange.startTableDepth !== 1 || sourceRange.startCellDepth !== 1 || sourceRange.startTableDepth !== input.scan.anchors.find(item => item.name === bookmark)?.tableDepth) {
              mappingStatus = "requires_confirmation"; reasons.push("table_cell_position_unverified");
            } else { mappingStatus = "confirmed_candidate"; field = fieldForAnchor; start = targetStart; end = targetEnd; quote = exactQuote; }
          } else if (sourceRange.startTableDepth !== 0 || sourceRange.startCellDepth !== 0) {
            mappingStatus = "requires_confirmation"; reasons.push("paragraph_range_in_table_or_nested_cell");
          } else {
            mappingStatus = "confirmed_candidate"; field = fieldForAnchor; start = targetStart; end = targetEnd; quote = exactQuote;
          }
        }
      }
    }
    const paraExtensionRows = comment.paraId ? extensionsByPara.get(comment.paraId.toLowerCase()) ?? [] : [],
      paraExtensions = paraExtensionRows.length === 1 ? paraExtensionRows[0] : undefined,
      childIds = childrenByCommentId.get(comment.id) ?? [], replies = childIds.flatMap(childId => (byCommentId.get(childId) ?? []).map(child => ({ commentId: child.id,
        parentCommentId: comment.id, text: child.text, ...(child.author !== null || child.initials !== null ? { reportedAuthor: { author: child.author, initials: child.initials } } : {}), ...(child.date ? { reportedDate: child.date } : {}) }))),
      parentCommentId = parentByCommentId.get(comment.id),
      resolvedByThread = paraExtensions?.resolved ?? null,
      resolutionConflict = comment.resolvedAttribute !== null && resolvedByThread !== null && comment.resolvedAttribute !== resolvedByThread,
      resolved = resolutionConflict ? null : resolvedByThread ?? comment.resolvedAttribute,
      unsupportedParts = [...new Set([...reasons, ...(paraExtensionRows.length > 1 ? ["ambiguous_thread_identity"] : []),
        ...(paraExtensions?.unsupportedParts ?? []), ...(resolutionConflict ? ["comment_resolution_state_conflict"] : []),
        ...(paraExtensions?.resolved === null ? ["comment_resolution_state_unrecognized"] : [])])];
    mappings.push({ commentId: comment.id || `invalid_${index}`, text: comment.text, externalQuote: sourceRange?.text ?? "",
      locator: { part: comment.part, documentPart: "word/document.xml", startOrder: sourceRange?.startOrder ?? null, endOrder: sourceRange?.endOrder ?? null, commentId: comment.id,
        ...(sourceRange?.startBookmark ? { bookmark: sourceRange.startBookmark.name } : {}), ...(sectionId ? { sectionId } : {}), ...(blockId ? { blockId } : {}) },
      sourceRange: { start: sourceRange?.startBookmark?.offset ?? sourceRange?.startOffset ?? null, end: sourceRange?.endBookmark?.offset ?? sourceRange?.endOffset ?? null,
        coordinateSpace: sourceRange?.startBookmark && sourceRange.endBookmark?.name === sourceRange.startBookmark.name ? "anchored_node" : "document_visible_text",
        ...(sourceRange?.startBookmark ? { bookmark: sourceRange.startBookmark.name } : {}) },
      mapping: { status: mappingStatus, ...(sectionId ? { sectionId } : {}), ...(blockId ? { blockId } : {}), ...(nodeId ? { nodeId } : {}), field,
        ...(cell ? { cell } : {}), ...(start !== undefined ? { start } : {}), ...(end !== undefined ? { end } : {}), ...(quote !== undefined ? { quote } : {}), reasonCodes: [...new Set(reasons)] },
      ...(comment.author !== null || comment.initials !== null ? { reportedAuthor: { author: comment.author, initials: comment.initials } } : {}),
      ...(comment.date ? { reportedDate: comment.date } : {}), externalState: { resolved, threaded: parentCommentId !== undefined || childIds.length > 0 || paraExtensions?.parentParaId !== undefined || reasons.includes("unresolved_thread_parent"), ...(parentCommentId ? { parentCommentId } : {}), replies,
        unsupportedParts } });
  }
  return mappings;
}
function visibleInline(nodes: readonly ManuscriptExportInlineNode[], objectReferences?: WordObjectReferences): string {
  return nodes.map(node => node.type === "text" || node.type === "code" ? node.text : node.type === "emphasis" || node.type === "strong" ? visibleInline(node.children, objectReferences)
    : node.type === "link" ? objectReferences?.get(node.href)?.label ?? node.displayText : node.type === "unsupported" ? node.raw : node.type === "break" ? "\n" : "").join("");
}

interface MarkdownNodePatch { readonly range: SourceRange; readonly text: string }
function patchMarkdownNode(block: ManuscriptExportBlock, markdown: string, nodeId: string, baseline: string, external: string): MarkdownNodePatch | null {
  const tableMatch = /^(n\d+)\.(h\d+|r\d+\.c\d+)$/.exec(nodeId);
  if (tableMatch) {
    const topIndex = Number((tableMatch[1] ?? "n0").slice(1)), node = block.nodes[topIndex]; if (node?.type !== "table") return null;
    const cellMatch = /^(?:h(\d+)|r(\d+)\.c(\d+))$/.exec(tableMatch[2] ?? ""); if (!cellMatch) return null;
    const rowIndex = cellMatch[2] === undefined ? -1 : Number(cellMatch[2]), col = Number(cellMatch[1] ?? cellMatch[3]);
    const expectedCell = rowIndex < 0 ? node.header[col] : node.rows[rowIndex]?.[col]; if (!expectedCell || visibleInline(expectedCell) !== baseline) return null;
    const range = locateNodeSource(block, markdown, nodeId); if (!range) return null;
    const lines = markdown.slice(range.start, range.end).split("\n"), actualRow = rowIndex < 0 ? 0 : rowIndex + 2, line = lines[actualRow];
    if (line === undefined) return null;
    const cellRanges = markdownCellRanges(line); if (cellRanges.length !== node.header.length) return null;
    const cellRange = cellRanges[col]; if (!cellRange) return null;
    const patchedCell = patchInlineSource(line.slice(cellRange.start, cellRange.end), baseline, external);
    if (patchedCell === null) return null;
    lines[actualRow] = `${line.slice(0, cellRange.start)}${patchedCell}${line.slice(cellRange.end)}`;
    return { range, text: lines.join("\n") };
  }
  const range = locateNodeSource(block, markdown, nodeId);
  if (!range) return null;
  const raw = markdown.slice(range.start, range.end), patched = patchInlineSource(raw, baseline, external);
  return patched === null ? null : { range, text: patched };
}

interface SourceRange { readonly start: number; readonly end: number }
function locateNodeSource(block: ManuscriptExportBlock, markdown: string, nodeId: string): SourceRange | null {
  const tableCell = /^(n\d+)\.(?:h\d+|r\d+\.c\d+)$/.exec(nodeId);
  const listItem = /^(n\d+)\.i(\d+)\.n(\d+)$/.exec(nodeId);
  const top = /^n(\d+)(.*)$/.exec(nodeId); if (!top) return null;
  const index = Number(top[1]), target = block.nodes[index]; if (!target) return null;
  if (tableCell) return findRawNode(markdown, 0, target);
  if (listItem && target.type === "list") return locateListItemNode(markdown, target, Number(listItem[2]), Number(listItem[3]));
  if (top[2]) return null;
  let cursor = 0;
  for (let i = 0; i < index; i += 1) {
    const previous = block.nodes[i]; if (!previous) return null;
    const span = findRawNode(markdown, cursor, previous, block.nodes[i + 1]); if (!span) return null;
    cursor = span.end;
  }
  return findRawNode(markdown, cursor, target, block.nodes[index + 1]);
}
function locateListItemNode(source: string, node: Extract<ManuscriptExportMarkdownNode, { type: "list" }>, itemIndex: number, childIndex: number): SourceRange | null {
  const list = findRawNode(source, 0, node); if (!list) return null;
  const lines = source.slice(list.start, list.end).split("\n"); let current = -1, offset = list.start;
  for (const line of lines) {
    const marker = /^(?:[-+*]|\d+[.)])\s/.exec(line);
    if (marker) current += 1;
    if (current === itemIndex) {
      if (childIndex !== 0 || !marker) return null;
      return { start: offset + marker[0].length, end: offset + line.length };
    }
    offset += line.length + 1;
  }
  return null;
}
function findRawNode(source: string, from: number, node: ManuscriptExportMarkdownNode, next?: ManuscriptExportMarkdownNode): SourceRange | null {
  while (/\s/.test(source[from] ?? "")) from += 1;
  let end = from;
  const lines = source.slice(from).split("\n"), line = lines[0] ?? "";
  if (node.type === "heading") {
    const m = new RegExp(`^#{${node.level}}\\s`).exec(line); if (!m) return null;
    end = from + line.length;
  } else if (node.type === "list") {
    let count = 0; for (const item of lines) { if (count >= node.items.length) break; if (/^(?:[-+*]|\d+[.)])\s/.test(item)) count += 1; end += item.length + 1; }
    if (count !== node.items.length) return null; end -= 1;
  } else if (node.type === "blockquote") {
    let count = 0; for (const item of lines) { if (!/^\s*>/.test(item)) break; count += 1; end += item.length + 1; }
    if (!count) return null; end -= 1;
  } else if (node.type === "table") {
    let count = 0; for (const item of lines) { if (!item.includes("|")) break; count += 1; end += item.length + 1; }
    if (count < 2) return null; end -= 1;
  } else if (node.type === "code_block") {
    if (!/^\s*```/.test(line)) return null;
    let count = 0; for (const item of lines) { end += item.length + 1; if (count++ > 0 && /^\s*```\s*$/.test(item)) break; }
    if (count < 3) return null; end -= 1;
  } else {
    let count = 0;
    for (const item of lines) {
      if (count > 0 && (!item.trim() || isNextNodeStart(item, next))) break;
      end += item.length + 1; count += 1;
    }
    if (!count) return null; end -= 1;
  }
  return { start: from, end };
}
function isNextNodeStart(line: string, next?: ManuscriptExportMarkdownNode) {
  if (!next) return false;
  if (next.type === "heading") return new RegExp(`^#{${next.level}}\\s`).test(line);
  if (next.type === "list") return /^(?:[-+*]|\d+[.)])\s/.test(line);
  if (next.type === "blockquote") return /^\s*>/.test(line);
  if (next.type === "table") return line.includes("|");
  if (next.type === "code_block") return /^\s*```/.test(line);
  return true;
}
function markdownCellRanges(line: string): SourceRange[] {
  const left = line.startsWith("|") ? 1 : 0, right = line.endsWith("|") ? line.length - 1 : line.length, ranges: SourceRange[] = [];
  let start = left, escaped = false, code = false;
  for (let i = left; i < right; i += 1) {
    const char = line[i] ?? "";
    if (char === "\\" && !escaped) { escaped = true; continue; }
    if (char === "`" && !escaped) code = !code;
    if (char === "|" && !escaped && !code) { ranges.push(trimRange(line, start, i)); start = i + 1; }
    escaped = false;
  }
  ranges.push(trimRange(line, start, right)); return ranges;
}
function trimRange(line: string, start: number, end: number): SourceRange { while (start < end && /\s/.test(line[start] ?? "")) start += 1; while (end > start && /\s/.test(line[end - 1] ?? "")) end -= 1; return { start, end }; }

function patchInlineSource(raw: string, baseline: string, external: string): string | null {
  const mapped = raw === baseline ? plainVisibleMap(raw) : markdownVisibleMap(raw); if (mapped?.text !== baseline) return null;
  if (baseline === external) return raw;
  if (containsUnsupportedInlineStructure(raw)) return null;
  const before = graphemes(baseline), after = graphemes(external);
  let prefix = 0; while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0; while (suffix < before.length - prefix && suffix < after.length - prefix && before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix += 1;
  const beforeEnd = before.length - suffix, afterEnd = after.length - suffix, beforeWindow = before.slice(prefix, beforeEnd), afterWindow = after.slice(prefix, afterEnd), windowSpans = mapped.spans.slice(prefix, beforeEnd);
  const insertionOffset = (index: number) => index < mapped.spans.length ? mapped.spans[index]?.start ?? raw.length : mapped.spans[index - 1]?.end ?? raw.length;
  const contiguousWindow = windowSpans.every((span, index) => index === 0 || span.start === windowSpans[index - 1]?.end);
  // A common character inside bold/italic markup is not a safe edit boundary:
  // preserving it can strand half of the delimiter around a changed word.
  if (mapped.hasFormatting) {
    if (!contiguousWindow) return null;
    const start = windowSpans[0]?.start ?? insertionOffset(prefix), end = windowSpans.at(-1)?.end ?? start;
    return `${raw.slice(0, start)}${escapeMarkdownText(afterWindow.join(""))}${raw.slice(end)}`;
  }
  if (beforeWindow.length * afterWindow.length > 1_000_000) {
    if (!contiguousWindow) return null;
    const start = windowSpans[0]?.start ?? insertionOffset(prefix), end = windowSpans.at(-1)?.end ?? start;
    return `${raw.slice(0, start)}${escapeMarkdownText(afterWindow.join(""))}${raw.slice(end)}`;
  }
  // LCS keeps Markdown delimiters and unaffected text at their exact source offsets.
  const width = afterWindow.length + 1, table = new Uint32Array((beforeWindow.length + 1) * width);
  for (let i = beforeWindow.length - 1; i >= 0; i -= 1) for (let j = afterWindow.length - 1; j >= 0; j -= 1) {
    const offset = i * width + j;
    const diagonal = table[(i + 1) * width + j + 1] ?? 0, remove = table[(i + 1) * width + j] ?? 0, insert = table[i * width + j + 1] ?? 0;
    table[offset] = beforeWindow[i] === afterWindow[j] ? 1 + diagonal : Math.max(remove, insert);
  }
  const edits: { start: number; end: number; text: string }[] = []; let i = 0, j = 0, editStart: number | null = null, deleteEnd = 0, added = "";
  const flush = () => { if (editStart !== null) edits.push({ start: editStart, end: deleteEnd, text: escapeMarkdownText(added) }); editStart = null; added = ""; };
  while (i < beforeWindow.length || j < afterWindow.length) {
    if (i < beforeWindow.length && j < afterWindow.length && beforeWindow[i] === afterWindow[j]) { flush(); i += 1; j += 1; continue; }
    if (editStart === null) { editStart = i < windowSpans.length ? windowSpans[i]?.start ?? insertionOffset(prefix + i) : insertionOffset(prefix + i); deleteEnd = editStart; }
    if (j < afterWindow.length && (i >= beforeWindow.length || (table[i * width + j + 1] ?? 0) >= (table[(i + 1) * width + j] ?? 0))) { added += afterWindow[j] ?? ""; j += 1; }
    else { const span = windowSpans[i]; if (!span || (deleteEnd !== editStart && span.start > deleteEnd)) return null; deleteEnd = span.end; i += 1; }
  }
  flush();
  for (const edit of [...edits].reverse()) raw = `${raw.slice(0, edit.start)}${edit.text}${raw.slice(edit.end)}`;
  return raw;
}
function containsUnsupportedInlineStructure(raw: string): boolean {
  return /!?\[[^\]\r\n]*\]\([^)]*\)/.test(raw)
    || /!?\[[^\]\r\n]*\]\s*\[[^\]\r\n]*\]/.test(raw)
    || /\[\^[^\]\r\n]+\]/.test(raw)
    || /<[^>]+>/.test(raw);
}
interface VisibleSourceMap { readonly text: string; readonly spans: SourceRange[]; readonly sourceEnd: number; readonly hasFormatting: boolean }
function graphemes(text: string): string[] {
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), segment => segment.segment);
}
function plainVisibleMap(raw: string): VisibleSourceMap {
  const spans: SourceRange[] = []; let offset = 0;
  for (const segment of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(raw)) {
    spans.push({ start: segment.index, end: segment.index + segment.segment.length }); offset = segment.index + segment.segment.length;
  }
  return { text: raw, spans, sourceEnd: Math.max(offset, raw.length), hasFormatting: false };
}
function mergeVisibleGraphemes(visible: readonly string[], spans: readonly SourceRange[], sourceEnd: number): VisibleSourceMap {
  const text = visible.join(""), merged: SourceRange[] = []; let index = 0;
  for (const segment of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    const count = Array.from(segment.segment).length, members = spans.slice(index, index + count), first = members[0], last = members.at(-1);
    if (first && last) merged.push({ start: first.start, end: last.end });
    index += count;
  }
  return { text, spans: merged, sourceEnd, hasFormatting: false };
}
function escapeMarkdownText(value: string) {
  const escapablePunctuation = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
  return Array.from(value, character => escapablePunctuation.includes(character) ? `\\${character}` : character).join("");
}
function markdownFormattingDelimiters(chars: readonly string[]): Map<number, number> | null {
  const ranges = new Map<number, number>(), isWord = (character: string | undefined) => Boolean(character && /[\p{L}\p{N}]/u.test(character));
  for (let index = 0; index < chars.length;) {
    const character = chars[index] ?? "";
    if (character === "\\" && index + 1 < chars.length) { index += 2; continue; }
    if (character === "`") {
      let length = 1; while (chars[index + length] === "`") length += 1;
      let close = index + length;
      while (close < chars.length) {
        if (chars[close] === "`") {
          let closeLength = 1; while (chars[close + closeLength] === "`") closeLength += 1;
          if (closeLength === length) { ranges.set(index, length); ranges.set(close, length); index = close + length; break; }
          close += closeLength;
        } else close += 1;
      }
      if (index <= close && ranges.get(index) === undefined) return null;
      continue;
    }
    if (character !== "*" && character !== "_") { index += 1; continue; }
    const length = chars[index + 1] === character ? 2 : 1;
    if (character === "_" && isWord(chars[index - 1]) && isWord(chars[index + length])) { index += length; continue; }
    if (/\s/.test(chars[index + length] ?? "")) { index += length; continue; }
    let close = index + length, matched = -1;
    while (close < chars.length) {
      if (chars[close] === "\\") { close += 2; continue; }
      if (chars[close] !== character) { close += 1; continue; }
      let closeLength = 1; while (chars[close + closeLength] === character) closeLength += 1;
      const closingWord = character === "_" && isWord(chars[close - 1]) && isWord(chars[close + closeLength]);
      if (closeLength === length && !closingWord && !/\s/.test(chars[close - 1] ?? "")) { matched = close; break; }
      close += closeLength;
    }
    if (matched >= 0) { ranges.set(index, length); ranges.set(matched, length); index = matched + length; }
    else index += length;
  }
  return ranges;
}
function markdownVisibleMap(raw: string, objectReferences?: WordObjectReferences): (VisibleSourceMap & { links: WordObjectLink[] }) | null {
  const chars: string[] = [], offsets: number[] = [], objects = new Map<number, { label: string; target: string | null }>();
  let utf16 = 0;
  const appendSource = (end: number) => {
    for (const char of raw.slice(utf16, end)) { chars.push(char); offsets.push(utf16); utf16 += char.length; }
  };
  if (objectReferences?.size) for (const match of raw.matchAll(manuscriptObjectReferencePattern())) {
    const object = objectReferences.get(`sestina-object:${match[1]}:${match[2]}`);
    if (!object) continue;
    appendSource(match.index);
    objects.set(chars.length, object);
    chars.push("x");
    offsets.push(utf16);
    utf16 += match[0].length;
  }
  appendSource(raw.length);
  offsets.push(utf16);
  const formattingDelimiters = markdownFormattingDelimiters(chars); if (!formattingDelimiters) return null;
  const visible: string[] = [], spans: SourceRange[] = [], links: WordObjectLink[] = [];
  let i = 0, visibleOffset = 0;
  const appendVisible = (value: string, sourceStart: number, sourceEnd: number) => {
    visible.push(value);
    spans.push({ start: offsets[sourceStart] ?? 0, end: offsets[sourceEnd] ?? raw.length });
    visibleOffset += value.length;
  };
  const isWord = (character: string | undefined) => Boolean(character && /[\p{L}\p{N}]/u.test(character));
  const escapablePunctuation = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
  while (i < chars.length) {
    const char = chars[i] ?? "";
    const object = objects.get(i);
    if (object) {
      links.push({ start: visibleOffset, end: visibleOffset + object.label.length, target: object.target });
      for (const labelChar of object.label) appendVisible(labelChar, i, i + 1);
      i += 1;
      continue;
    }
    if (char === "\\" && i + 1 < chars.length && escapablePunctuation.includes(chars[i + 1] ?? "")) { appendVisible(chars[i + 1] ?? "", i, i + 2); i += 2; continue; }
    const formattingLength = formattingDelimiters.get(i);
    if (formattingLength) { i += formattingLength; continue; }
    if (char === "_" && isWord(chars[i - 1]) && isWord(chars[i + (chars[i + 1] === "_" ? 2 : 1)])) {
      const count = chars[i + 1] === "_" ? 2 : 1;
      for (let offset = 0; offset < count; offset += 1) appendVisible("_", i + offset, i + offset + 1);
      i += count; continue;
    }
    if (char === "[" && !visible.length) return null;
    appendVisible(char, i, i + 1); i += 1;
  }
  return { ...mergeVisibleGraphemes(visible, spans, raw.length), hasFormatting: formattingDelimiters.size > 0, links };
}

export function parseExternalManuscriptSnapshot(input: ParseExternalManuscriptSnapshotInput): ManuscriptExternalFormatResult {
  const value: unknown = input;
  if (typeof value !== "object" || value === null)
    throw new ManuscriptExternalFormatError("external_manuscript_invalid", "invalid external manuscript snapshot request");
  const request = value as Record<string, unknown>, bytes = request.bytes;
  const baseMarkdown = request.baseMarkdown;
  if (!(bytes instanceof Uint8Array) || (request.format !== "markdown" && request.format !== "docx") || typeof request.projection !== "object" || request.projection === null ||
    (baseMarkdown !== undefined && typeof baseMarkdown !== "string"))
    throw new ManuscriptExternalFormatError("external_manuscript_invalid", "invalid external manuscript snapshot request");
  const projection = requireProjection(request.projection);
  if (bytes.byteLength > MANUSCRIPT_EXTERNAL_LIMITS.sourceBytes)
    throw new ManuscriptExternalFormatError("external_manuscript_limit", "external manuscript snapshot exceeds the size limit");
  try {
    return request.format === "markdown" ? parseMarkdown(bytes, projection, request.handoffManifest, baseMarkdown)
      : parseDocx(bytes, projection, request.handoffManifest);
  } catch (error) {
    if (error instanceof ManuscriptExternalFormatError) throw error;
    const message = error instanceof Error ? error.message : "external manuscript snapshot is invalid";
    const code = /limit|exceeds|too many|expansion|size limit/i.test(message) ? "external_manuscript_limit" : "external_manuscript_invalid";
    throw new ManuscriptExternalFormatError(code, message);
  }
}
