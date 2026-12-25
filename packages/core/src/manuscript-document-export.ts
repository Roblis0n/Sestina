import { createHash } from "node:crypto";
import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  ImageRun,
  InternalHyperlink,
  type IParagraphOptions,
  type INumberingOptions,
  LevelFormat,
  PageNumber,
  Packer,
  type ParagraphChild,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { unzipSync, zipSync } from "fflate";
import {
  agentFail,
  agentId,
  kernelCanonicalJson,
  kernelHash,
  kernelRecord,
  kernelSha,
  kernelText,
  manuscriptCitationReferenceId,
  manuscriptObjectNumbering,
  manuscriptObjectReferenceLabel,
  manuscriptObjectReferencePattern,
  manuscriptStatementReviewTextMatches,
  manuscriptOlsSourceStatus,
  OLS_AUTHOR_CALIBRATION_NOTE,
  OLS_HISTORICAL_RESULT_NOTE,
  parseMaterialSourceRef,
  parseManuscriptStatementReview,
  parseResultsSourceRef,
  resultsSourceId,
  type ManuscriptBasis,
  type ManuscriptBindingStatus,
  type ManuscriptBlock,
  type ManuscriptBlockKind,
  type ManuscriptCitation,
  type ManuscriptDocument,
  type ManuscriptReference,
  type ManuscriptObjectKind,
  type BibliographyBinding,
  type BibliographyManuscriptProjection,
  type ManuscriptSectionKind,
  type ManuscriptUpdateStatus,
  type MaterialSourceRef,
  type ResultsNumericBinding,
  type ResultsSourceRef,
} from "@sestina/research";
import type { ManuscriptAuthorStatement } from "./kernel-manuscripts.js";

export const MANUSCRIPT_EXPORT_SCHEMA = "1.0.0" as const;
export const MANUSCRIPT_DOCX_GENERATOR_VERSION = "1.0.2" as const;
export type ManuscriptDocxGeneratorVersion = "1.0.0" | "1.0.1" | typeof MANUSCRIPT_DOCX_GENERATOR_VERSION;
const SUPPORTED_MANUSCRIPT_DOCX_GENERATOR_VERSIONS: readonly ManuscriptDocxGeneratorVersion[] = Object.freeze(["1.0.0", "1.0.1", MANUSCRIPT_DOCX_GENERATOR_VERSION]);
export const MANUSCRIPT_EXPORT_LIMITS = Object.freeze({
  projectionBytes: 32 * 1024 * 1024,
  blockTextBytes: 2 * 1024 * 1024,
  inlineTextBytes: 16 * 1024,
  figureBytes: 1024 * 1024,
  warnings: 4096,
  warningTextBytes: 4096,
  nodesPerBlock: 20_000,
  markdownLines: 20_000,
  markdownDepth: 4,
  tableColumns: 8,
  tableRows: 20_000,
});

export interface ManuscriptExportTextNode { readonly type: "text"; readonly text: string }
export interface ManuscriptExportEmphasisNode { readonly type: "emphasis"; readonly children: readonly ManuscriptExportInlineNode[] }
export interface ManuscriptExportStrongNode { readonly type: "strong"; readonly children: readonly ManuscriptExportInlineNode[] }
export interface ManuscriptExportCodeNode { readonly type: "code"; readonly text: string }
export interface ManuscriptExportLinkNode { readonly type: "link"; readonly children: readonly ManuscriptExportInlineNode[]; readonly href: string; readonly displayText: string }
export interface ManuscriptExportUnsupportedInlineNode { readonly type: "unsupported"; readonly raw: string }
export interface ManuscriptExportCitationNode { readonly type: "citation_marker"; readonly referenceId: string; readonly number: number | null; readonly label: string }
export interface ManuscriptExportBreakNode { readonly type: "break" }
export type ManuscriptExportInlineNode = ManuscriptExportTextNode | ManuscriptExportEmphasisNode | ManuscriptExportStrongNode | ManuscriptExportCodeNode | ManuscriptExportLinkNode | ManuscriptExportUnsupportedInlineNode | ManuscriptExportCitationNode | ManuscriptExportBreakNode;

export interface ManuscriptExportParagraphNode { readonly type: "paragraph"; readonly children: readonly ManuscriptExportInlineNode[] }
export interface ManuscriptExportHeadingNode { readonly type: "heading"; readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly children: readonly ManuscriptExportInlineNode[] }
export interface ManuscriptExportListItem { readonly nodes: readonly ManuscriptExportMarkdownNode[] }
export interface ManuscriptExportListNode { readonly type: "list"; readonly ordered: boolean; readonly start: number; readonly items: readonly ManuscriptExportListItem[] }
export interface ManuscriptExportBlockquoteNode { readonly type: "blockquote"; readonly nodes: readonly ManuscriptExportMarkdownNode[] }
export interface ManuscriptExportCodeBlockNode { readonly type: "code_block"; readonly language: string | null; readonly text: string }
export interface ManuscriptExportTableNode { readonly type: "table"; readonly header: readonly (readonly ManuscriptExportInlineNode[])[]; readonly rows: readonly (readonly (readonly ManuscriptExportInlineNode[])[])[] }
export interface ManuscriptExportUnsupportedNode { readonly type: "unsupported"; readonly raw: string }
export type ManuscriptExportMarkdownNode = ManuscriptExportParagraphNode | ManuscriptExportHeadingNode | ManuscriptExportListNode | ManuscriptExportBlockquoteNode | ManuscriptExportCodeBlockNode | ManuscriptExportTableNode | ManuscriptExportUnsupportedNode;

export interface ManuscriptExportFigure {
  readonly figureId: string;
  readonly number: number;
  readonly label: string;
  readonly figureRef: { readonly artifactId: string; readonly revisionId: string };
  readonly caption: string;
  readonly captionText: string;
  readonly altText: string;
  readonly authorExplanation: string;
  readonly explanationText: string;
  readonly png: { readonly base64: string; readonly digest: string; readonly bytes: number; readonly width: number; readonly height: number };
  readonly specDigest: string;
  readonly plotDataDigest: string;
  readonly sources?: readonly { readonly role: "old" | "new"; readonly sourceId: string; readonly ref: ResultsSourceRef; readonly projectionDigest: string }[];
}
export type ManuscriptExportFigureInput = Omit<ManuscriptExportFigure, "number" | "label" | "captionText" | "explanationText">;
export interface ManuscriptExportBlock {
  readonly blockId: string;
  readonly kind: ManuscriptBlockKind;
  readonly basis: ManuscriptBasis;
  readonly bindingStatus: ManuscriptBindingStatus;
  readonly updateStatus: ManuscriptUpdateStatus;
  readonly originalText: string;
  readonly nodes: readonly ManuscriptExportMarkdownNode[];
  readonly citations: readonly ManuscriptCitation[];
  readonly sourceRefs: readonly MaterialSourceRef[];
  readonly resultRefs: readonly ResultsSourceRef[];
  readonly bindings: readonly ResultsNumericBinding[];
  readonly authorStatement?: ManuscriptAuthorStatement;
  /** Author-owned relationship, never a verification of the paragraph's interpretation. */
  readonly authorEvidence?: ManuscriptBlock["authorEvidence"];
  readonly olsSourceStatus?: { readonly historical: boolean; readonly authorCalibration: boolean };
  /** Present only for the versioned, source-bound two-model table. */
  readonly tableLayout?: "ols-comparison/1";
  readonly tableCaption?: string;
  readonly figure?: ManuscriptExportFigure;
}
export interface ManuscriptExportSection {
  readonly sectionId: string;
  readonly kind: ManuscriptSectionKind;
  readonly title: string;
  readonly blocks: readonly ManuscriptExportBlock[];
}
export interface ManuscriptExportIdentity {
  readonly projectId: string;
  readonly manuscriptId: string;
  readonly draftId: string;
  readonly artifactId: string;
  readonly revisionId: string;
  readonly receiptId: string;
  readonly revisionDigest: string;
  readonly title: string;
  readonly language: string;
  readonly version: number;
}
export interface ManuscriptExportWarning {
  readonly code: string;
  readonly message: string;
  readonly sectionId?: string;
  readonly blockId?: string;
}
export interface ManuscriptExportSourceAppendixEntry {
  readonly id: string;
  readonly kind: "document" | "block" | "figure" | "reference";
  readonly sectionId?: string;
  readonly blockId?: string;
  readonly referenceId?: string;
  readonly figureRef?: { readonly artifactId: string; readonly revisionId: string };
  readonly title: string;
  readonly lines: readonly string[];
}
export type ManuscriptExportContentNode =
  | { readonly type: "document_title"; readonly text: string }
  | { readonly type: "section_heading"; readonly sectionId: string; readonly kind: ManuscriptSectionKind | "generated_references"; readonly text: string }
  | { readonly type: "markdown_block"; readonly sectionId: string; readonly blockId: string; readonly kind: ManuscriptBlockKind; readonly basis: ManuscriptBasis; readonly bindingStatus: ManuscriptBindingStatus; readonly updateStatus: ManuscriptUpdateStatus; readonly nodes: readonly ManuscriptExportMarkdownNode[] }
  | { readonly type: "status_note"; readonly sectionId: string; readonly blockId: string; readonly code: string; readonly label: string; readonly message: string }
  | { readonly type: "figure"; readonly sectionId: string; readonly blockId: string; readonly figure: ManuscriptExportFigure }
  | { readonly type: "bibliography_heading"; readonly text: string }
  | { readonly type: "reference"; readonly referenceId: string; readonly number: number; readonly label: string; readonly lines: readonly string[]; readonly record: ManuscriptReference }
  | { readonly type: "source_appendix_heading"; readonly text: string }
  | { readonly type: "source_appendix_entry"; readonly id: string; readonly kind: ManuscriptExportSourceAppendixEntry["kind"]; readonly title: string; readonly lines: readonly string[] }
  | { readonly type: "export_warning"; readonly code: string; readonly message: string; readonly sectionId?: string; readonly blockId?: string };
export interface ManuscriptExportProjection {
  readonly kind: "sestina-manuscript-export";
  readonly schemaVersion: typeof MANUSCRIPT_EXPORT_SCHEMA;
  readonly projectionHash: string;
  readonly identity: ManuscriptExportIdentity;
  readonly sections: readonly ManuscriptExportSection[];
  readonly references: readonly ManuscriptReference[];
  readonly sourceAppendix: readonly ManuscriptExportSourceAppendixEntry[];
  readonly warnings: readonly ManuscriptExportWarning[];
  readonly content: readonly ManuscriptExportContentNode[];
}

export type ManuscriptReflowAnchorRole = "author" | "figure_caption" | "figure_author_explanation" | "figure_image" | "generated";
export interface ManuscriptDocxReflowAnchor {
  readonly sectionId: string | null;
  readonly blockId: string | null;
  readonly nodeId: string;
  readonly nodeKind: "paragraph" | "heading" | "list_item" | "table_cell" | "code" | "unsupported" | "figure_caption" | "figure_author_explanation" | "figure_image" | "generated";
  readonly role: ManuscriptReflowAnchorRole;
  readonly bookmark: string;
  readonly textDigest: string;
}
export interface ManuscriptDocxReflowManifest {
  readonly format: "sestina-manuscript-docx-reflow";
  readonly schemaVersion: "1.0.0";
  readonly generatorVersion: ManuscriptDocxGeneratorVersion;
  readonly projectionHash: string;
  readonly identity: ManuscriptExportIdentity;
  readonly blocks: readonly { readonly sectionId: string; readonly blockId: string; readonly kind: ManuscriptBlockKind; readonly baseTextDigest: string; readonly anchors: readonly string[] }[];
  readonly anchors: readonly ManuscriptDocxReflowAnchor[];
}

export interface ParsedManuscriptMarkdown {
  readonly nodes: readonly ManuscriptExportMarkdownNode[];
  readonly warnings: readonly ManuscriptExportWarning[];
}

const encoder = new TextEncoder();
const utf8Bytes = (value: string) => encoder.encode(value).byteLength;
const hashBytes = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");
const isWhitespace = (value: string | undefined) => value === undefined || value === " " || value === "\t";

function warning(code: string, message: string, sectionId?: string, blockId?: string): ManuscriptExportWarning {
  return { code, message, ...(sectionId ? { sectionId } : {}), ...(blockId ? { blockId } : {}) };
}

function parseInline(source: string, depth = 0): ManuscriptExportInlineNode[] {
  if (depth > 16) return [{ type: "unsupported", raw: source }];
  if (utf8Bytes(source) > MANUSCRIPT_EXPORT_LIMITS.inlineTextBytes) return [{ type: "unsupported", raw: source }];
  const nodes: ManuscriptExportInlineNode[] = [];
  let text = "";
  const pushText = () => { if (text) { nodes.push({ type: "text", text }); text = ""; } };
  const closeIndex = (delimiter: string, start: number) => source.indexOf(delimiter, start);
  const isWord = (character: string | undefined) => Boolean(character && /[\p{L}\p{N}]/u.test(character));
  const escapablePunctuation = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
  for (let index = 0; index < source.length;) {
    const character = source[index] ?? "";
    if (character === "\\" && index + 1 < source.length) {
      const escaped = source[index + 1] ?? "";
      if (escaped === "\n") { pushText(); nodes.push({ type: "break" }); index += 2; continue; }
      if (escapablePunctuation.includes(escaped)) { text += escaped; index += 2; continue; }
      text += "\\"; index += 1; continue;
    }
    if (character === "\n") { pushText(); nodes.push({ type: "break" }); index += 1; continue; }
    if (character === "$") return [{ type: "unsupported", raw: source }];
    if (source.slice(index, index + 4).toLocaleLowerCase("en-US") === "<br>" || source.slice(index, index + 5).toLocaleLowerCase("en-US") === "<br/>") { pushText(); nodes.push({ type: "break" }); index += source.slice(index, index + 5).toLocaleLowerCase("en-US") === "<br/>" ? 5 : 4; continue; }
    if (character === "<" && /[A-Za-z/!?]/.test(source[index + 1] ?? "")) return [{ type: "unsupported", raw: source }];
    if (character === "!" && source[index + 1] === "[") return [{ type: "unsupported", raw: source }];
    if (character === "~") return [{ type: "unsupported", raw: source }];
    if (character === "`" ) {
      let length = 1; while (source[index + length] === "`") length += 1;
      const delimiter = "`".repeat(length), end = closeIndex(delimiter, index + length);
      if (end >= 0) { pushText(); nodes.push({ type: "code", text: source.slice(index + length, end).replaceAll("\n", " ") }); index = end + length; continue; }
      return [{ type: "unsupported", raw: source }];
    }
    if (character === "_" && isWord(source[index - 1]) && isWord(source[index + (source[index + 1] === "_" ? 2 : 1)])) {
      const length = source[index + 1] === "_" ? 2 : 1;
      text += "_".repeat(length); index += length; continue;
    }
    const strong = source.slice(index, index + 2);
    if (strong === "**" || strong === "__") {
      const end = closeIndex(strong, index + 2);
      const closingRunAfterWord = strong === "__" && end >= 0 && isWord(source[end - 1]) && isWord(source[end + 2]);
      if (end > index + 2 && !closingRunAfterWord) { pushText(); nodes.push({ type: "strong", children: parseInline(source.slice(index + 2, end), depth + 1) }); index = end + 2; continue; }
      if (strong === "__") { text += "__"; index += 2; continue; }
    }
    if (character === "*" || character === "_") {
      const end = closeIndex(character, index + 1);
      const intrawordUnderscores = character === "_" && isWord(source[end - 1]) && isWord(source[end + 1]);
      if (!intrawordUnderscores && end > index + 1 && !isWhitespace(source[index + 1])) { pushText(); nodes.push({ type: "emphasis", children: parseInline(source.slice(index + 1, end), depth + 1) }); index = end + 1; continue; }
    }
    if (character === "[") {
      const reference = manuscriptObjectReferencePattern().exec(source.slice(index));
      if (reference?.index === 0) {
        const token = reference[0], href = `sestina-object:${reference[1]}:${reference[2]}`;
        pushText();
        nodes.push({ type: "link", children: [{ type: "text", text: token }], href, displayText: token });
        index += token.length;
        continue;
      }
      const labelEnd = closeIndex("]", index + 1);
      if (labelEnd < 0 || source[labelEnd + 1] !== "(") return [{ type: "unsupported", raw: source }];
      if (labelEnd >= 0 && source[labelEnd + 1] === "(") {
        let destinationEnd = labelEnd + 2, depth = 1;
        for (; destinationEnd < source.length; destinationEnd += 1) {
          if (source[destinationEnd] === "\\") { destinationEnd += 1; continue; }
          if (source[destinationEnd] === "(") depth += 1;
          else if (source[destinationEnd] === ")" && --depth === 0) break;
        }
        if (depth === 0) {
          const href = source.slice(labelEnd + 2, destinationEnd).trim(), children = parseInline(source.slice(index + 1, labelEnd), depth + 1), label = inlineText(children);
          if (href && href.length <= 8192) { pushText(); nodes.push({ type: "link", children, href, displayText: href.startsWith("sestina-object:") ? label : label === href ? href : `${label} (${href})` }); index = destinationEnd + 1; continue; }
          return [{ type: "unsupported", raw: source }];
        }
        return [{ type: "unsupported", raw: source }];
      }
    }
    text += character; index += 1;
  }
  pushText();
  return nodes;
}

function inlineText(nodes: readonly ManuscriptExportInlineNode[]): string {
  return nodes.map(node => node.type === "text" || node.type === "code" ? node.text : node.type === "break" ? "\n" : node.type === "link" ? node.displayText : node.type === "unsupported" ? node.raw : node.type === "citation_marker" ? node.label : inlineText(node.children)).join("");
}
function containsUnsupportedInline(nodes: readonly ManuscriptExportInlineNode[]): boolean {
  return nodes.some(node => node.type === "unsupported" || ((node.type === "emphasis" || node.type === "strong" || node.type === "link") && containsUnsupportedInline(node.children)));
}

function isTableSeparator(line: string, columns: number) {
  const cells = splitTableCells(line);
  return cells.length === columns && cells.every(cell => /^:?-{3,}:?$/.test(cell.trim()));
}
function splitTableCells(line: string) {
  const cells: string[] = [];
  let cell = "", escaped = false, codeTicks = 0;
  const started = line.startsWith("|");
  for (let index = started ? 1 : 0; index < line.length; index += 1) {
    const character = line[index] ?? "";
    if (escaped) { cell += character; escaped = false; continue; }
    if (character === "\\") { cell += character; escaped = true; continue; }
    if (character === "`") { let count = 1; while (line[index + count] === "`") count += 1; codeTicks = codeTicks === count ? 0 : codeTicks === 0 ? count : codeTicks; cell += "`".repeat(count); index += count - 1; continue; }
    if (character === "|" && codeTicks === 0) { cells.push(cell.trim()); cell = ""; continue; }
    cell += character;
  }
  if (!line.endsWith("|") || escaped) cells.push(cell.trim());
  if (started && cells[0] === "") cells.shift();
  return cells;
}
function listMarker(line: string): { ordered: boolean; start: number; text: string; indent: number } | null {
  let indent = 0; while (line[indent] === " ") indent += 1;
  const rest = line.slice(indent), bullet = rest[0];
  if ((bullet === "-" || bullet === "*" || bullet === "+") && isWhitespace(rest[1])) return { ordered: false, start: 1, text: rest.slice(2), indent };
  let digits = 0; while (/[0-9]/.test(rest[digits] ?? "")) digits += 1;
  if (digits > 0 && digits <= 6 && (rest[digits] === "." || rest[digits] === ")") && isWhitespace(rest[digits + 1])) {
    const start = Number(rest.slice(0, digits));
    if (Number.isSafeInteger(start) && start >= 0 && start <= 999_999) return { ordered: true, start, text: rest.slice(digits + 2), indent };
  }
  return null;
}
function isFence(line: string): { char: "`" | "~"; length: number; language: string | null } | null {
  const trimmed = line.trimStart(), marker = trimmed[0];
  if (marker !== "`" && marker !== "~") return null;
  let length = 1; while (trimmed[length] === marker) length += 1;
  if (length < 3) return null;
  const language = trimmed.slice(length).trim();
  return { char: marker, length, language: language && /^[A-Za-z0-9_+.-]{1,64}$/.test(language) ? language : language ? "unsupported" : null };
}

function parseMarkdownLines(lines: readonly string[], context: { sectionId?: string; blockId?: string }, depth: number): ParsedManuscriptMarkdown {
  const nodes: ManuscriptExportMarkdownNode[] = [], warnings: ManuscriptExportWarning[] = [];
  let index = 0;
  const addUnsupported = (raw: string, code = "unsupported_markdown") => {
    nodes.push({ type: "unsupported", raw });
    warnings.push(warning(code, "Unsupported Markdown is preserved as literal source text.", context.sectionId, context.blockId));
  };
  const blank = (line: string | undefined) => line === undefined || line.trim() === "";
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (blank(line)) { index += 1; continue; }
    if (depth > MANUSCRIPT_EXPORT_LIMITS.markdownDepth) { addUnsupported(lines.slice(index).join("\n")); break; }
    const fence = isFence(line);
    if (fence) {
      const start = index++, body: string[] = []; let closed = false;
      for (; index < lines.length; index += 1) {
        const candidate = lines[index] ?? "";
        const trimmed = candidate.trimStart(); let run = 0; while (trimmed[run] === fence.char) run += 1;
        if (run >= fence.length && trimmed.slice(run).trim() === "") { closed = true; index += 1; break; }
        body.push(candidate);
      }
      if (!closed || fence.language === "unsupported") addUnsupported(lines.slice(start, index).join("\n"), "unsupported_markdown_fence");
      else nodes.push({ type: "code_block", language: fence.language, text: body.join("\n") });
      continue;
    }
    if (line.startsWith("###### ") || line.startsWith("##### ") || line.startsWith("#### ") || line.startsWith("### ") || line.startsWith("## ") || line.startsWith("# ")) {
      let level = 0; while (line[level] === "#") level += 1;
      const content = line.slice(level + 1);
      const heading: ManuscriptExportHeadingNode = { type: "heading", level: level as 1 | 2 | 3 | 4 | 5 | 6, children: parseInline(content) };
      nodes.push(heading);
      if (containsUnsupportedInline(heading.children)) warnings.push(warning("unsupported_markdown", "Unsupported inline Markdown is preserved as literal source text.", context.sectionId, context.blockId));
      index += 1; continue;
    }
    if (/^#{1,6}[^\s#]/.test(line)) { addUnsupported(line); index += 1; continue; }
    if (line.trimStart().startsWith(">")) {
      const quoteLines: string[] = [];
      while (index < lines.length && (lines[index] ?? "").trimStart().startsWith(">")) quoteLines.push((lines[index++] ?? "").trimStart().slice(1).replace(/^ /, ""));
      const parsed = parseMarkdownLines(quoteLines, context, depth + 1);
      nodes.push({ type: "blockquote", nodes: parsed.nodes }); warnings.push(...parsed.warnings); continue;
    }
    const marker = listMarker(line);
    if (marker) {
      const start = index, ordered = marker.ordered, items: ManuscriptExportListItem[] = [];
      while (index < lines.length) {
        const candidate = lines[index] ?? "", item = listMarker(candidate);
        if (item?.ordered !== ordered) break;
        if (item.indent !== 0) break;
        const itemLines = [item.text]; index += 1;
        while (index < lines.length) {
          const continuation = lines[index] ?? "";
          if (blank(continuation)) break;
          const nextMarker = listMarker(continuation);
          if (nextMarker?.indent === 0) break;
          let indent = 0; while (continuation[indent] === " ") indent += 1;
          if (indent < 2) break;
          itemLines.push(continuation.slice(Math.min(indent, 2))); index += 1;
        }
        const parsed = parseMarkdownLines(itemLines, context, depth + 1);
        items.push({ nodes: parsed.nodes }); warnings.push(...parsed.warnings);
      }
      if (items.length === 0 || (index < lines.length && listMarker(lines[index] ?? "")?.indent !== 0 && !blank(lines[index]))) {
        index = Math.max(index, start + 1); addUnsupported(lines.slice(start, index).join("\n")); continue;
      }
      nodes.push({ type: "list", ordered, start: marker.start, items }); continue;
    }
    const next = lines[index + 1];
    if (line.includes("|") && next !== undefined) {
      const header = splitTableCells(line);
      if (header.length > 1 && isTableSeparator(next, header.length)) {
        const start = index;
        if (header.length > MANUSCRIPT_EXPORT_LIMITS.tableColumns) {
          index += 2;
          while (index < lines.length && !blank(lines[index])) index += 1;
          const raw = lines.slice(start, index).join("\n");
          nodes.push({ type: "unsupported", raw });
          warnings.push(warning("markdown_table_column_limit", `This ${header.length}-column Markdown table exceeds the ${MANUSCRIPT_EXPORT_LIMITS.tableColumns}-column editable-table limit; its complete source text is retained.`, context.sectionId, context.blockId));
          continue;
        }
        const rows: ManuscriptExportInlineNode[][][] = []; index += 2; let malformed = false;
        while (index < lines.length && !blank(lines[index])) {
          const cells = splitTableCells(lines[index] ?? "");
          if (cells.length !== header.length) { malformed = true; index += 1; while (index < lines.length && !blank(lines[index])) index += 1; break; }
          rows.push(cells.map(parseInline)); index += 1;
          if (rows.length > MANUSCRIPT_EXPORT_LIMITS.tableRows) { malformed = true; break; }
        }
        if (malformed) addUnsupported(lines.slice(start, index).join("\n"), "unsupported_markdown_table");
        else {
          const headerNodes = header.map(parseInline);
      if (headerNodes.some(containsUnsupportedInline) || rows.some(row => row.some(containsUnsupportedInline))) warnings.push(warning("unsupported_markdown", "Unsupported inline Markdown inside this table is preserved as literal source text.", context.sectionId, context.blockId));
          nodes.push({ type: "table", header: headerNodes, rows });
        }
        continue;
      }
    }
    const start = index, paragraph: string[] = [];
    while (index < lines.length && !blank(lines[index]) && (index === start || (!isFence(lines[index] ?? "") && !listMarker(lines[index] ?? "") && !(lines[index] ?? "").trimStart().startsWith(">") && !/^#{1,6}\s/.test(lines[index] ?? "")))) paragraph.push(lines[index++] ?? "");
    const content = paragraph.join("\n"), children = parseInline(content);
    if (children.length === 1 && children[0]?.type === "unsupported") addUnsupported(content);
    else {
      nodes.push({ type: "paragraph", children });
      if (containsUnsupportedInline(children)) warnings.push(warning("unsupported_markdown", "Unsupported inline Markdown is preserved as literal source text.", context.sectionId, context.blockId));
    }
  }
  return { nodes, warnings };
}

/** Parse the intentionally bounded Markdown subset stored in manuscript blocks. */
export function parseManuscriptMarkdown(input: unknown, context: { sectionId?: string; blockId?: string } = {}): ParsedManuscriptMarkdown {
  if (typeof input !== "string" || utf8Bytes(input) > MANUSCRIPT_EXPORT_LIMITS.blockTextBytes) agentFail("invalid_record");
  const lines = input.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
  if (lines.length > MANUSCRIPT_EXPORT_LIMITS.markdownLines) agentFail("invalid_record");
  return parseMarkdownLines(lines, context, 0);
}

export function manuscriptExportProjectionHash(input: Omit<ManuscriptExportProjection, "projectionHash"> | ManuscriptExportProjection) {
  const projection = { ...input } as Record<string, unknown>;
  delete projection.projectionHash;
  return kernelHash(projection);
}

function sourceIdentity(ref: MaterialSourceRef) {
  const location = ref.locator.kind === "text" ? `text ${ref.locator.start}-${ref.locator.end}` : `${ref.locator.kind} ${JSON.stringify(ref.locator)}`;
  return `${ref.artifactId}@${ref.revisionId} · fragment ${ref.fragmentId} · ${location} · digest ${ref.digest}`;
}
function resultIdentity(ref: ResultsSourceRef) {
  return `${ref.sourceKind}/${ref.runId}/${ref.jobAttemptId} · ${ref.output.name} · digest ${ref.output.digest} (${ref.output.bytes} bytes) · manifest ${ref.manifestDigest}`;
}
function comparisonResultIdentity(ref: ResultsSourceRef) {
  return `Comparison source ${resultsSourceId(ref)}: ${resultIdentity(ref)} · output candidate ${ref.output.candidateId} · execution ${ref.executionIdentity} · method ${ref.methodDigest} · input ${ref.input.artifactId}@${ref.input.revisionId} · parsed ${ref.input.digest} · original ${ref.input.originalDigest} · parser ${ref.input.parser} · input snapshot ${ref.inputSnapshotDigest}`;
}
function authorStatementLines(statement: ManuscriptAuthorStatement): string[] {
  const version = (ref: ManuscriptAuthorStatement["resultMaterialRef"]) =>
    `${ref.artifactId}@${ref.revisionId}${ref.version === null ? "" : ` (v${ref.version})`}`;
  const review = statement.review, manuscriptReview = statement.manuscriptReview;
  const choices = {
    old_only: statement.outputs.length === 2 ? "保留原句的原适用范围 / Keep the original statement and its scope" : "仅旧版 / Old version only",
    new: "仅新版 / New version only",
    comparison: "两版比较 / Compare both versions",
  } as const;
  const statuses = { current: "当前 / Current", review_required: "待复核 / Needs review", needs_calibration: "待校准 / Needs calibration", missing: "待补 / Missing" } as const;
  const lines = [
    `说明所用 Results 版本 / Results version used by the statement: ${version(statement.resultMaterialRef)}`,
    `说明状态 / Statement status: ${statuses[statement.status]} (${statement.status})`,
    ...(statement.source ? ["复核对应的作者原句 / Reviewed author wording", statement.source.text] : []),
    ...(review ? [
      `复核针对版本 / Results version reviewed: ${version(review.target)}`,
      `作者选择 / Author choice: ${choices[review.decision.kind]}`,
      ...(review.decision.kind === "comparison" ? [`所选组 / Selected group: ${review.decision.group.kind === "missing" ? "缺失组 / Missing group" : review.decision.group.group}`] : []),
      `作者选择理由 / Reason for the author's choice: ${review.reason}`,
    ] : []),
    ...(manuscriptReview ? [
      "作者对稿件措辞的判断 / Author judgment on manuscript wording",
      `被复核的正式稿 / Manuscript revision reviewed: ${manuscriptReview.target.artifactId}@${manuscriptReview.target.revisionId}`,
      "稿件现句 / Reviewed manuscript wording",
      manuscriptReview.text,
      `作者理由 / Author's reason: ${manuscriptReview.reason}`,
      `所选组 / Selected group: ${manuscriptReview.group.kind === "missing" ? "缺失分组 / Missing group" : manuscriptReview.group.group}`,
    ] : []),
  ];
  for (const output of statement.outputs) {
    const label = output.role === "old" ? "旧版 / Old" : output.role === "new" ? "新版 / New" : "来源 / Source";
    const digest = manuscriptReview ? ` · SHA-256 ${output.ref.output.digest}` : "";
    lines.push(`实际引用运行 / Cited Run (${label}): ${output.ref.runId} · ${output.ref.jobAttemptId} · ${output.ref.output.name} · ${output.ref.output.candidateId}${digest}`);
  }
  return lines;
}
function comparisonBindingLines(bindings: readonly ResultsNumericBinding[]) {
  const groups = new Map<string, ResultsNumericBinding[]>();
  for (const binding of bindings) {
    const key = JSON.stringify([binding.sourceId, binding.modelId ?? null]);
    const group = groups.get(key) ?? [];
    group.push(binding);
    groups.set(key, group);
  }
  return [...groups.values()].map(group => {
    const first = group[0];
    return `Comparison model ${first?.modelId ?? "unknown"} · source ${first?.sourceId ?? "unknown"}; bindings: ${group.map(binding => `${binding.id} (${binding.termId ?? "model"}, ${binding.metric}, ${binding.fieldPath}, ${binding.displayValue ?? binding.undefinedReason ?? "unknown"}${binding.unit ? ` ${binding.unit}` : ""})`).join("; ")}`;
  });
}
function referenceLines(reference: ManuscriptReference, number: number, hasExplicitLocations = false): string[] {
  if (!reference.bibliographyBinding) {
    const authors = reference.authors.length ? reference.authors.join(", ") : "作者缺失 / Author metadata missing";
    const year = reference.year ?? "年份缺失 / Year metadata missing";
    const title = reference.title ?? "题名缺失 / Title metadata missing";
    const doi = reference.doi ?? "DOI 缺失 / DOI metadata missing";
    const scope = reference.accessScope
      ? `访问范围 / Access scope: ${reference.accessScope.providedScope ?? "未说明 / not specified"}; read ${reference.accessScope.readState} (${reference.accessScope.readCharacters ?? "unknown"}/${reference.accessScope.suppliedCharacters ?? "unknown"} UTF-16 characters)${reference.accessScope.gaps.length ? `; gaps: ${reference.accessScope.gaps.join("; ")}` : ""}.`
      : "访问范围 / Access scope: unknown; this reference does not establish full-text access.";
    return [
      `[${number}] ${authors} (${year}). ${title}. ${doi}.`,
      `来源文件 / Source record: ${reference.sourceName}.`,
      `确切版本 / Exact version: ${reference.sourceRef.artifactId}@${reference.sourceRef.revisionId}.`,
      scope,
      ...(reference.missingFields.length ? [`缺失字段 / Missing fields: ${reference.missingFields.join(", ")}.`] : []),
    ];
  }
  const projection: BibliographyManuscriptProjection | undefined = reference.bibliographyProjection;
  const authors = (projection?.authors ?? reference.authors).length ? (projection?.authors ?? reference.authors).join(", ") : "作者缺失 / Author metadata missing";
  const year = projection?.date ?? (projection?.year ?? reference.year)?.toString() ?? "年份缺失 / Year metadata missing";
  const title = projection?.title ?? reference.title ?? "题名缺失 / Title metadata missing";
  const publication = projection ? [
    projection.containerTitle,
    projection.volume ? `卷 ${projection.volume}` : null,
    projection.issue ? `期 ${projection.issue}` : null,
    projection.page ? `页 ${projection.page}` : null,
  ].filter((value): value is string => Boolean(value)).join(", ") : "";
  const identifiers = [
    projection?.doi ?? reference.doi,
    projection?.url,
  ].flatMap((value, index) => value ? [`${index === 0 ? "DOI" : "URL"}: ${value}`] : []).join(" · ");
  const publisher = projection?.publisher ? `出版者 / Publisher: ${projection.publisher}.` : "";
  const scope = reference.accessScope
    ? `访问范围 / Access scope: ${reference.accessScope.providedScope ?? "未说明 / not specified"}; read ${reference.accessScope.readState} (${reference.accessScope.readCharacters ?? "unknown"}/${reference.accessScope.suppliedCharacters ?? "unknown"} UTF-16 characters)${reference.accessScope.gaps.length ? `; gaps: ${reference.accessScope.gaps.join("; ")}` : ""}.`
    : "访问范围 / Access scope: unknown; this reference does not establish full-text access.";
  const binding: BibliographyBinding = reference.bibliographyBinding;
  const relationship = `书目对应 / Bibliography binding: ${binding.artifactId}@${binding.revisionId} · ${binding.entryId} · ${binding.entryDigest.slice(0, 16)} · adoption receipt ${binding.adoptionReceiptId}. Researcher confirmed: ${binding.confirmationReason}.`;
  const missing = reference.missingFields.length
    ? `缺失字段 / Missing fields: ${reference.missingFields.join(", ")}.`
    : "";
  const unsupported = projection?.unsupportedFields.length
    ? `原始字段中未纳入引用行的字段仍保留 / Raw fields retained but not projected: ${projection.unsupportedFields.join(", ")}.`
    : "";
  return [
    `[${number}] ${authors} (${year}). ${title}.${publication ? ` ${publication}.` : ""}${identifiers ? ` ${identifiers}.` : ""} ${publisher}`.trim(),
    `来源文件 / Source record: ${reference.sourceName}.`,
    `确切材料 / Exact material: ${reference.sourceRef.artifactId}@${reference.sourceRef.revisionId}#${reference.sourceRef.fragmentId}.`,
    relationship,
    "书目对应只标识来源文献，不证明全文访问、撤回状态或原文支持某项主张。 / The bibliographic link identifies a work; it does not verify full-text access, retraction status or claim support.",
    scope,
    ...(hasExplicitLocations ? ["以上范围只适用于所列材料；每条引文的确切材料与范围见来源索引。 / The scope above applies only to the listed material; the exact material and scope of each quotation appear in the source index."] : []),
    ...(missing ? [missing] : []),
    ...(unsupported ? [unsupported] : []),
  ];
}
function blockStatusNotes(block: ManuscriptExportBlock): ManuscriptExportWarning[] {
  const notes: ManuscriptExportWarning[] = [];
  if (block.updateStatus === "needs_calibration" || block.bindingStatus === "needs_calibration") notes.push(warning("needs_calibration", block.olsSourceStatus?.authorCalibration ? OLS_AUTHOR_CALIBRATION_NOTE : "数值或来源语境待校准；作者文字已保留。 / Numerical values or source context need calibration; authored text is retained."));
  if (block.olsSourceStatus?.historical) notes.push(warning("ols_historical_result", OLS_HISTORICAL_RESULT_NOTE));
  if (block.updateStatus === "review_required") notes.push(warning("review_required", "此内容依赖有更新或需要人工复核；当前历史版本仍保持不变。 / A dependency has changed or this content needs human review; the exact historical version remains attached."));
  if (block.updateStatus === "missing" || block.basis === "missing") notes.push(warning("missing_content", "待补：此处没有可用的已选来源或已执行结果。 / Missing content: no selected source or executed result is available here."));
  if (block.basis === "adopted_plan") notes.push(warning("adopted_plan", "研究计划（已采纳设计；不代表已执行）。 / Research plan (adopted design; this does not indicate execution)."));
  if (block.basis === "reproduction_report") notes.push(warning("reproduction_report", "复现报告原文；请区分真实运行、事后对照、技术演示、未比较项与作者解释。 / Reproduction report text; distinguish actual runs, retrospective comparisons, technical demonstrations, untested items and author interpretation."));
  if (block.basis === "hypothesis") notes.push(warning("hypothesis", "待检验假设。 / Hypothesis awaiting testing."));
  if (block.basis === "model_candidate") notes.push(warning("model_candidate", "模型候选，待作者采纳。 / Model candidate awaiting author adoption."));
  if (block.basis === "author_claim") notes.push(warning("author_claim", "作者主张。 / Author claim."));
  if (block.authorEvidence) notes.push(warning("author_evidence", block.authorEvidence.supportStatus === "needs_review"
    ? "作者文字已修改，原证据关系保留，需由作者复核对应性；摘录和书目身份不证明解释成立。 / Author text changed; the existing evidence relations are retained and require author review. Quotations and bibliographic identity do not establish the interpretation."
    : "作者解释尚未独立验证；摘录真实及书目关系已确认并不证明解释成立。 / The author's interpretation is not independently verified; exact quotations and confirmed bibliographic links do not establish it."));
  if (block.bindingStatus === "unverified" && !block.authorEvidence) notes.push(warning("unverified_binding", "数值或来源绑定未经核验。 / Numerical or source binding is unverified."));
  return notes;
}

function projectedManuscriptText(
  text: string,
  numbering: ReturnType<typeof manuscriptObjectNumbering>,
  language: string,
  objectHref: (kind: ManuscriptObjectKind, blockId: string) => string = (kind, blockId) => `sestina-object:${kind}:${blockId}`,
): string {
  return text.replace(manuscriptObjectReferencePattern(), (_match, kind: ManuscriptObjectKind, blockId: string) => {
    const label = manuscriptObjectReferenceLabel(numbering, { kind, blockId }, language);
    return numbering.get(blockId)?.kind === kind ? `[${label}](${objectHref(kind, blockId)})` : label.replaceAll("\\", "\\\\").replaceAll("[", "\\[").replaceAll("]", "\\]");
  });
}

function appendManuscriptCitations(
  nodes: readonly ManuscriptExportMarkdownNode[],
  citations: readonly ManuscriptCitation[],
  referenceNumbers: ReadonlyMap<string, number>,
): ManuscriptExportMarkdownNode[] {
  const result = [...nodes];
  const markers: ManuscriptExportCitationNode[] = citations.map(citation => {
    const referenceId = manuscriptReferenceIdForExport(citation), number = referenceNumbers.get(referenceId) ?? null;
    return { type: "citation_marker", referenceId, number, label: `[${number ?? "?"}]` };
  });
  if (markers.length) {
    const final = result.at(-1);
    if (final?.type === "paragraph") result[result.length - 1] = { ...final, children: [...final.children, ...markers] };
    else result.push({ type: "paragraph", children: markers });
  }
  return result;
}

/** Construct the frozen export projection from a document already revalidated by the Kernel. */
export function createManuscriptExportProjection(
  document: ManuscriptDocument,
  identity: ManuscriptExportIdentity,
  figures: ReadonlyMap<string, ManuscriptExportFigureInput>,
  authorStatements: ReadonlyMap<string, ManuscriptAuthorStatement> = new Map(),
): ManuscriptExportProjection {
  const warnings: ManuscriptExportWarning[] = [], sourceAppendix: ManuscriptExportSourceAppendixEntry[] = [];
  const references = [...document.references];
  const referenceIds = new Map(references.map((reference, index) => [reference.id, index + 1]));
  const explicitLocationReferences = new Set(document.sections.flatMap(section => section.blocks.flatMap(block => block.citations.flatMap(citation => citation.referenceId ? [citation.referenceId] : []))));
  sourceAppendix.push({
    id: `document:${identity.artifactId}:${identity.revisionId}`,
    kind: "document",
    title: "确切采纳稿件版本 / Exact adopted manuscript revision",
    lines: [
      `Project: ${identity.projectId}`,
      `Manuscript: ${identity.manuscriptId}; draft: ${identity.draftId}; version: ${identity.version}`,
      `Adopted artifact revision: ${identity.artifactId}@${identity.revisionId}`,
      `Adoption receipt: ${identity.receiptId}`,
      `Revision digest (SHA-256): ${identity.revisionDigest}`,
    ],
  });
  const objectNumbers = manuscriptObjectNumbering(document);
  const showObjects = document.sections.some(section => section.blocks.some(block =>
    Boolean(block.tableTitle) || manuscriptObjectReferencePattern().test(block.text)));
  const sections = document.sections.map(section => ({
    sectionId: section.id,
    kind: section.kind,
    title: section.title,
    blocks: section.blocks.map(block => {
      const olsSourceStatus = manuscriptOlsSourceStatus(document, block);
      const projectedText = projectedManuscriptText(block.text, objectNumbers, document.language);
      const parsed = block.kind === "figure" ? { nodes: [] as ManuscriptExportMarkdownNode[], warnings: [] as ManuscriptExportWarning[] }
        : parseManuscriptMarkdown(projectedText, { sectionId: section.id, blockId: block.id });
      warnings.push(...parsed.warnings);
      const rawFigure = block.kind === "figure" ? figures.get(block.id) ?? agentFail("result_unproven") : undefined;
      const figure = rawFigure ? (() => {
        const { number, label } = objectNumbers.get(block.id) ?? agentFail("invalid_record");
        const captionText = `${label}. ${rawFigure.caption}`;
        const explanationText = rawFigure.authorExplanation
          ? `作者解释 / Author explanation (not independently verified): ${rawFigure.authorExplanation}`
          : "";
        return { ...rawFigure, number, label, captionText, explanationText };
      })() : undefined;
      const comparisonPresentation = block.resultsPresentation;
      const isOlsComparison = comparisonPresentation?.type === "ols-model-comparison";
      const currentStatement = authorStatements.get(block.id);
      const authorStatement = currentStatement ? (() => {
        const { source, ...statement } = currentStatement;
        return source && statement.review && source.text !== block.text && manuscriptStatementReviewTextMatches(block.text, source.text)
          ? { ...statement, source } : statement;
      })() : undefined;
      const exported: ManuscriptExportBlock = {
        blockId: block.id, kind: block.kind, basis: block.basis, bindingStatus: block.bindingStatus, updateStatus: block.updateStatus,
        originalText: block.text, nodes: parsed.nodes, citations: block.citations, sourceRefs: block.sourceRefs, resultRefs: block.resultRefs,
        bindings: block.bindings, ...(block.authorEvidence ? { authorEvidence: block.authorEvidence } : {}),
        ...(authorStatement ? { authorStatement } : {}),
        ...(block.kind === "table" && showObjects ? { tableCaption: `${objectNumbers.get(block.id)?.label ?? ""}${block.tableTitle ? `. ${block.tableTitle}` : ""}` } : {}),
        ...(olsSourceStatus.historical || olsSourceStatus.authorCalibration ? { olsSourceStatus } : {}),
        ...(isOlsComparison ? { tableLayout: "ols-comparison/1" as const } : {}), ...(figure ? { figure } : {}),
      };
      for (const status of blockStatusNotes(exported)) warnings.push({ ...status, sectionId: section.id, blockId: block.id });
      // Only the new explicit comparison format adds source detail. The old
      // projection bytes stay unchanged for previously frozen Office returns.
      const comparisonSources = isOlsComparison ? comparisonPresentation.columns.map(column => {
        const ref = block.resultRefs.find(item => resultsSourceId(item) === column.sourceId) ?? agentFail("result_unproven");
        if (!block.bindings.some(binding => binding.sourceId === column.sourceId && binding.modelId === column.modelId)) agentFail("result_unproven");
        return `Comparison column ${column.label}: model ${column.modelId} · ${comparisonResultIdentity(ref)}`;
      }) : [];
      const lines = [
        `Section: ${section.id} (${section.title})`,
        `Block: ${block.id}`,
        `Content kind: ${block.kind}; evidence basis: ${block.basis}`,
        `Binding status: ${block.bindingStatus}; update status: ${block.updateStatus}`,
        ...(block.sourceRefs.length ? [`Exact source revisions: ${block.sourceRefs.map(sourceIdentity).join("; ")}`] : []),
        ...(block.citations.length ? [`Citations: ${block.citations.map(citation => `${citation.sourceRef.artifactId}@${citation.sourceRef.revisionId} · ${citation.quote}`).join("; ")}`] : []),
        ...block.citations.flatMap(citation => {
          const explicitReferenceId = citation.referenceId;
          if (!explicitReferenceId) return [];
          const source = citation.sourceRef, evidence = citation.authorEvidence;
          return [
            `Selected quotation / 已选摘录: reference [${referenceIds.get(explicitReferenceId) ?? "?"}] (${explicitReferenceId}); ${source.artifactId}@${source.revisionId}#${source.fragmentId}; fragment UTF-16 [${citation.start}, ${citation.end}); material UTF-16 [${citation.locator.start}, ${citation.locator.end}); ${citation.quote}`,
            ...(evidence ? [
              `Author matrix / 作者矩阵: ${evidence.matrixRef.artifactId}@${evidence.matrixRef.revisionId}; adoption receipt ${evidence.adoptionReceiptId}; row ${evidence.rowId} (${evidence.rowDigest}); selected excerpt ${evidence.excerptKey}; bibliography link ${evidence.linkId}.`,
              `Material scope / 材料范围: ${evidence.providedScope}; part ${evidence.materialPart}; provided coverage ${evidence.providedCoverage}${evidence.gaps.length ? `; gaps: ${evidence.gaps.join("; ")}` : ""}. Selecting this quotation does not establish full-text access or model reading.`,
              `Matrix link reason / 矩阵材料对应理由: ${evidence.relationReason}; paragraph selection reason / 本段选择理由: ${evidence.confirmationReason}.`,
            ] : []),
          ];
        }),
        ...(block.authorEvidence ? [`Author relation / 作者说明: ${block.authorEvidence.textKind}; ${block.authorEvidence.relationReason}; support ${block.authorEvidence.supportStatus}; text digest ${block.authorEvidence.boundTextDigest}; bound draft ${block.authorEvidence.boundDraftId}.`] : []),
        ...(block.resultRefs.length ? [`Exact result executions: ${block.resultRefs.map(resultIdentity).join("; ")}`] : []),
        ...(authorStatement ? authorStatementLines(authorStatement) : []),
        ...(block.bindings.length ? [`Numeric bindings: ${block.bindings.map(binding => `${binding.id} (${binding.metric}, ${binding.displayValue ?? "unknown"}${binding.unit ? ` ${binding.unit}` : ""})`).join("; ")}`] : []),
        ...comparisonSources,
        ...(isOlsComparison ? comparisonBindingLines(block.bindings) : []),
      ];
      sourceAppendix.push({ id: `block:${section.id}:${block.id}`, kind: "block", sectionId: section.id, blockId: block.id, title: `${section.title} · ${block.id}`, lines });
      if (figure) sourceAppendix.push({ id: `figure:${figure.figureRef.artifactId}:${figure.figureRef.revisionId}:${section.id}:${block.id}`, kind: "figure", sectionId: section.id, blockId: block.id, figureRef: figure.figureRef, title: figure.caption, lines: [
        `Exact adopted figure revision: ${figure.figureRef.artifactId}@${figure.figureRef.revisionId} (${figure.figureId})`,
        ...(figure.sources ?? []).map(source => `${source.role === "old" ? "Previous output / 旧版输出" : "New output / 新版输出"}: ${comparisonResultIdentity(source.ref)} · projection ${source.projectionDigest}`),
        `PNG: SHA-256 ${figure.png.digest}; ${figure.png.bytes} bytes; ${figure.png.width} × ${figure.png.height} pixels.`,
        `Specification digest: ${figure.specDigest}.`,
        `Plot data digest: ${figure.plotDataDigest}.`,
      ] });
      return exported;
    }),
  }));
  for (const reference of references) {
    if (reference.bibliographyBinding) warnings.push(warning("bibliography_identity_only", "书目对应只标识来源文献，不证明全文访问、撤回状态或原文支持某项主张。 / The bibliographic link identifies a work; it does not verify full-text access, retraction status or claim support."));
    const projection = reference.bibliographyProjection;
    sourceAppendix.push({
      id: `reference:${reference.id}`, kind: "reference", referenceId: reference.id, title: `Reference ${referenceIds.get(reference.id)}`,
      lines: [
        ...referenceLines(reference, referenceIds.get(reference.id) ?? 0, explicitLocationReferences.has(reference.id)),
        ...(projection ? [
          `Bibliography projection: ${projection.schemaVersion}; original format ${projection.format}; entry type ${projection.entryType}; citekey ${projection.citekey}.`,
          `Original bibliographic fields (JSON): ${kernelCanonicalJson(projection.rawFields)}`,
        ] : []),
      ],
    });
  }
  if (warnings.length > MANUSCRIPT_EXPORT_LIMITS.warnings) agentFail("invalid_record");
  const content: ManuscriptExportContentNode[] = [{ type: "document_title", text: document.title }];
  const appendBibliography = () => {
    if (!references.length) return;
    content.push({ type: "bibliography_heading", text: "引用记录 / Citation records" });
    for (const reference of references) {
      const number = referenceIds.get(reference.id) ?? 0;
      content.push({ type: "reference", referenceId: reference.id, number, label: `[${number}]`, lines: referenceLines(reference, number, explicitLocationReferences.has(reference.id)), record: reference });
    }
  };
  let bibliographyAdded = false;
  for (const section of sections) {
    content.push({ type: "section_heading", sectionId: section.sectionId, kind: section.kind, text: section.title });
    for (const block of section.blocks) {
      if (block.figure) content.push({ type: "figure", sectionId: section.sectionId, blockId: block.blockId, figure: block.figure });
      else {
        const nodes = appendManuscriptCitations(block.nodes, block.citations, referenceIds);
        content.push({ type: "markdown_block", sectionId: section.sectionId, blockId: block.blockId, kind: block.kind, basis: block.basis,
          bindingStatus: block.bindingStatus, updateStatus: block.updateStatus, nodes });
      }
      for (const note of blockStatusNotes(block)) content.push({ type: "status_note", sectionId: section.sectionId, blockId: block.blockId, code: note.code, label: statusLabel(note.code), message: note.message });
      if (block.nodes.some(node => node.type === "unsupported")) content.push({ type: "status_note", sectionId: section.sectionId, blockId: block.blockId, code: "unsupported_markdown", label: "格式限制 / Format limitation", message: "不支持的 Markdown 语法以原文保留。 / Unsupported Markdown syntax is retained as source text." });
    }
    if (section.kind === "references" && !bibliographyAdded) { appendBibliography(); bibliographyAdded = true; }
  }
  if (!bibliographyAdded && references.length) {
    const generatedId = `generated-references:${document.draftId}`;
    content.push({ type: "section_heading", sectionId: generatedId, kind: "generated_references", text: "必要引用记录 / Required citation records" });
    appendBibliography();
  }
  content.push({ type: "source_appendix_heading", text: "来源与版本索引 / Source and version index" });
  for (const entry of sourceAppendix) content.push({ type: "source_appendix_entry", id: entry.id, kind: entry.kind, title: entry.title, lines: entry.lines });
  for (const item of warnings) content.push({ type: "export_warning", ...item });
  const unsigned = { kind: "sestina-manuscript-export" as const, schemaVersion: MANUSCRIPT_EXPORT_SCHEMA, identity, sections, references, sourceAppendix, warnings, content };
  const projection: ManuscriptExportProjection = { ...unsigned, projectionHash: manuscriptExportProjectionHash(unsigned) };
  assertManuscriptExportProjection(projection);
  return projection;
}

function manuscriptReferenceIdForExport(citation: ManuscriptCitation) {
  return manuscriptCitationReferenceId(citation);
}
function statusLabel(code: string) {
  const labels: Record<string, string> = {
    needs_calibration: "待校准 / Needs calibration", review_required: "待复核 / Review required", missing_content: "待补 / Missing",
    adopted_plan: "研究计划 / Research plan", reproduction_report: "复现报告 / Reproduction report", hypothesis: "待检验假设 / Hypothesis",
    model_candidate: "模型候选 / Model candidate", author_claim: "作者主张 / Author claim", unverified_binding: "未经核验 / Unverified",
    author_evidence: "作者证据关系 / Author evidence relation",
    bibliography_identity_only: "书目身份 / Bibliographic identity",
    ols_historical_result: "Results 修订 / Results revision",
  };
  return labels[code] ?? "提示 / Note";
}

function assertAuthorStatement(input: unknown, block: ManuscriptExportBlock, identity: ManuscriptExportIdentity): void {
  const statement = kernelRecord(input, ["blockId", "resultMaterialRef", "status", "review", "source", "manuscriptReview", "outputs"]);
  if (statement.blockId !== block.blockId || statement.status !== block.updateStatus || block.basis !== "author_claim") agentFail("relation_mismatch");
  const checkVersion = (value: unknown) => {
    const ref = kernelRecord(value, ["artifactId", "revisionId", "version"]);
    agentId(ref.artifactId); agentId(ref.revisionId);
    if (ref.version !== null && (typeof ref.version !== "number" || !Number.isSafeInteger(ref.version) || ref.version < 1)) agentFail("invalid_record");
  };
  checkVersion(statement.resultMaterialRef);
  if (!Array.isArray(statement.outputs) || statement.outputs.length > 128) agentFail("invalid_record");
  const outputs = statement.outputs.map(item => {
    const output = kernelRecord(item, ["role", "ref"]);
    if (output.role !== null && output.role !== "old" && output.role !== "new") agentFail("invalid_record");
    return { role: output.role, ref: parseResultsSourceRef(output.ref) };
  });
  if (kernelHash(outputs.map(output => kernelHash(output.ref)).sort()) !== kernelHash(block.resultRefs.map(ref => kernelHash(ref)).sort())) agentFail("relation_mismatch");
  if (statement.review !== undefined) {
    const review = kernelRecord(statement.review, ["target", "decision", "reason"]);
    checkVersion(review.target); kernelText(review.reason, 4096);
    const decision = kernelRecord(review.decision, ["kind", "group"]);
    if (decision.kind === "comparison") {
      const group = kernelRecord(decision.group, ["kind", "group"]);
      if (group.kind === "group") {
        if (typeof group.group !== "string" || group.group.length < 1 || group.group.length > 512) agentFail("invalid_record");
      } else if (group.kind !== "missing" || group.group !== null) agentFail("invalid_record");
    } else if ((decision.kind !== "old_only" && decision.kind !== "new") || decision.group !== undefined) agentFail("invalid_record");
    const usesBothOutputs = decision.kind === "comparison" || (decision.kind === "old_only" && outputs.length === 2);
    const expectedRoles = usesBothOutputs ? ["new", "old"] : [decision.kind === "old_only" ? "old" : "new"];
    if (kernelHash(outputs.map(output => output.role).sort()) !== kernelHash(expectedRoles)) agentFail("relation_mismatch");
  }
  if (statement.source !== undefined) {
    const source = kernelRecord(statement.source, ["text", "reason"]);
    kernelText(source.text, MANUSCRIPT_EXPORT_LIMITS.blockTextBytes);
    if (source.reason !== null) kernelText(source.reason, 8192);
    if (statement.review === undefined || !manuscriptStatementReviewTextMatches(block.originalText, source.text) ||
        source.reason !== (statement.review as { reason?: unknown }).reason) agentFail("relation_mismatch");
  }
  if (statement.manuscriptReview !== undefined) {
    const review = parseManuscriptStatementReview(statement.manuscriptReview);
    if (statement.review !== undefined || statement.status !== "current" || review.target.blockId !== block.blockId ||
        !manuscriptStatementReviewTextMatches(block.originalText, review.text) || review.target.artifactId !== identity.artifactId ||
        review.target.draftId === identity.draftId || review.target.revisionId === identity.revisionId || outputs.length !== 2 ||
        (["old", "new"] as const).some(role => kernelHash(outputs.find(output => output.role === role)?.ref ?? null) !== kernelHash(review.sources[role])))
      agentFail("relation_mismatch");
  }
}

function assertManuscriptExportProjection(input: unknown): ManuscriptExportProjection {
  const rawProjection = kernelRecord(input, ["kind", "schemaVersion", "projectionHash", "identity", "sections", "references", "sourceAppendix", "warnings", "content"]);
  if (rawProjection.kind !== "sestina-manuscript-export" || rawProjection.schemaVersion !== MANUSCRIPT_EXPORT_SCHEMA) agentFail("invalid_record");
  const projection = rawProjection as unknown as ManuscriptExportProjection;
  kernelSha(projection.projectionHash);
  let serialized: string;
  try { serialized = JSON.stringify(projection); } catch { agentFail("invalid_record"); }
  if (utf8Bytes(serialized) > MANUSCRIPT_EXPORT_LIMITS.projectionBytes) agentFail("invalid_record");
  const rawIdentity = kernelRecord(projection.identity, ["projectId", "manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "revisionDigest", "title", "language", "version"]);
  for (const key of ["projectId", "manuscriptId", "draftId", "artifactId", "revisionId", "receiptId"]) kernelText(rawIdentity[key], 128);
  kernelSha(rawIdentity.revisionDigest); kernelText(rawIdentity.title, 1024); kernelText(rawIdentity.language, 32);
  if (typeof rawIdentity.version !== "number" || !Number.isSafeInteger(rawIdentity.version) || rawIdentity.version < 0) agentFail("invalid_record");
  const identity = rawIdentity as unknown as ManuscriptExportIdentity;
  boundedArray(projection.sections, 128);
  boundedArray(projection.references, 4096);
  boundedArray(projection.sourceAppendix, 20_000);
  boundedArray(projection.warnings, MANUSCRIPT_EXPORT_LIMITS.warnings);
  boundedArray(projection.content, 100_000);
  const nodeBudget = { value: 0 };
  for (const section of projection.sections) {
    kernelRecord(section, ["sectionId", "kind", "title", "blocks"]); kernelText(section.sectionId, 128); kernelText(section.title, 1024);
    boundedArray(section.blocks, 4096);
    for (const block of section.blocks) {
      kernelRecord(block, ["blockId", "kind", "basis", "bindingStatus", "updateStatus", "originalText", "nodes", "citations", "sourceRefs", "resultRefs", "bindings", "figure", "olsSourceStatus", "tableLayout", "tableCaption", "authorEvidence", "authorStatement"]);
      if (block.authorStatement !== undefined) assertAuthorStatement(block.authorStatement, block, identity);
      if (block.authorEvidence !== undefined) {
        const evidence = kernelRecord(block.authorEvidence, ["schemaVersion", "textKind", "relationReason", "boundTextDigest", "boundDraftId", "supportStatus"]);
        if (evidence.schemaVersion !== "1.0.0" || !["paraphrase", "synthesis", "hypothesis", "evidence_gap"].includes(String(evidence.textKind)) || !["unverified", "needs_review"].includes(String(evidence.supportStatus))) agentFail("invalid_record");
        kernelText(evidence.relationReason, 8192, true); kernelSha(evidence.boundTextDigest); agentId(evidence.boundDraftId);
      }
      if (block.olsSourceStatus) { const status = kernelRecord(block.olsSourceStatus, ["historical", "authorCalibration"]); if (typeof status.historical !== "boolean" || typeof status.authorCalibration !== "boolean" || (!status.historical && !status.authorCalibration)) agentFail("invalid_record"); }
      const tableLayout: unknown = (block as { tableLayout?: unknown }).tableLayout;
      if (tableLayout !== undefined && (tableLayout !== "ols-comparison/1" || block.kind !== "table")) agentFail("invalid_record");
      if (block.tableCaption !== undefined) { if (block.kind !== "table") agentFail("invalid_record"); kernelText(block.tableCaption, 8192); }
      kernelText(block.blockId, 128); kernelText(block.originalText, MANUSCRIPT_EXPORT_LIMITS.blockTextBytes, true);
      boundedArray(block.nodes, MANUSCRIPT_EXPORT_LIMITS.nodesPerBlock);
      boundedArray(block.citations, 512);
      boundedArray(block.sourceRefs, 128);
      boundedArray(block.resultRefs, 128);
      boundedArray(block.bindings, 2048);
      assertMarkdownNodes(block.nodes, 0, nodeBudget);
      if (block.figure) {
        assertExportFigure(block.figure);
        if (block.figure.sources && kernelHash(block.figure.sources.map(source => source.ref)) !== kernelHash(block.resultRefs)) agentFail("relation_mismatch");
      }
      for (const ref of block.sourceRefs) parseMaterialSourceRef(ref);
      for (const ref of block.resultRefs) parseResultsSourceRef(ref);
      for (const citation of block.citations) {
        const row = kernelRecord(citation, ["sourceKey", "start", "end", "quote", "sourceRef", "locator", "manuscriptLocation", "referenceId", "authorEvidence"]);
        kernelText(row.sourceKey, 512);
        const sourceRef = parseMaterialSourceRef(row.sourceRef);
        if (row.sourceKey !== `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`) agentFail("relation_mismatch");
        if (row.referenceId !== undefined) {
          agentId(row.referenceId);
          if (!projection.references.some(reference => reference.id === row.referenceId)) agentFail("relation_mismatch");
        }
        if (row.authorEvidence !== undefined) {
          const evidence = kernelRecord(row.authorEvidence, ["schemaVersion", "sourceType", "matrixRef", "adoptionReceiptId", "rowId", "rowDigest", "excerptKey", "linkId", "providedScope", "materialPart", "providedCoverage", "gaps", "relationReason", "confirmationReason"]);
          if (evidence.schemaVersion !== "1.0.0" || evidence.sourceType !== "local_author" || row.referenceId === undefined) agentFail("invalid_record");
          const matrix = kernelRecord(evidence.matrixRef, ["artifactId", "revisionId"]);
          agentId(matrix.artifactId); agentId(matrix.revisionId); agentId(evidence.adoptionReceiptId); agentId(evidence.rowId); agentId(evidence.linkId);
          kernelSha(evidence.rowDigest); kernelSha(evidence.excerptKey); kernelText(evidence.providedScope, 1024, true); kernelText(evidence.materialPart, 256); kernelText(evidence.providedCoverage, 256);
          kernelText(evidence.relationReason, 8192); kernelText(evidence.confirmationReason, 2048);
          if (!Array.isArray(evidence.gaps) || evidence.gaps.length > 128) agentFail("invalid_record");
          evidence.gaps.forEach(gap => { kernelText(gap, 2048, true); });
        }
        boundedString(row.quote, MANUSCRIPT_EXPORT_LIMITS.blockTextBytes);
      }
    }
  }
  for (const reference of projection.references) assertReference(reference);
  for (const entry of projection.sourceAppendix) assertAppendixEntry(entry);
  for (const item of projection.warnings) {
    kernelRecord(item, ["code", "message", "sectionId", "blockId"]); kernelText(item.code, 128); kernelText(item.message, MANUSCRIPT_EXPORT_LIMITS.warningTextBytes);
  }
  for (const node of projection.content) assertContentNode(node, nodeBudget);
  if (!projection.content.length || projection.content[0]?.type !== "document_title" || projection.content[0].text !== identity.title ||
    projection.sourceAppendix[0]?.kind !== "document" || projection.sourceAppendix[0].lines[2] !== `Adopted artifact revision: ${identity.artifactId}@${identity.revisionId}`)
    agentFail("manuscript_binding_changed");
  if (projection.projectionHash !== manuscriptExportProjectionHash(projection)) agentFail("manuscript_binding_changed");
  return projection;
}

function boundedArray(value: unknown, limit: number): asserts value is readonly unknown[] {
  if (!Array.isArray(value) || value.length > limit) agentFail("invalid_record");
}

function boundedString(value: unknown, maxBytes: number): asserts value is string {
  if (typeof value !== "string" || utf8Bytes(value) > maxBytes) agentFail("invalid_record");
}
function countProjectionNode(budget: { value: number }) {
  budget.value += 1;
  if (budget.value > 100_000) agentFail("invalid_record");
}
function assertInlineNodes(nodes: unknown, depth: number, budget: { value: number }): asserts nodes is readonly ManuscriptExportInlineNode[] {
  if (!Array.isArray(nodes) || depth > 16) agentFail("invalid_record");
  for (const raw of nodes) {
    countProjectionNode(budget);
    const node = kernelRecord(raw, ["type", "text", "children", "href", "displayText", "raw", "referenceId", "number", "label"]);
    if (node.type === "text" || node.type === "code") boundedString(node.text, MANUSCRIPT_EXPORT_LIMITS.blockTextBytes);
    else if (node.type === "unsupported") boundedString(node.raw, MANUSCRIPT_EXPORT_LIMITS.blockTextBytes);
    else if (node.type === "break") continue;
    else if (node.type === "emphasis" || node.type === "strong") assertInlineNodes(node.children, depth + 1, budget);
    else if (node.type === "link") {
      boundedString(node.href, 8192); boundedString(node.displayText, 32768);
      if (!Array.isArray(node.children)) agentFail("invalid_record");
      assertInlineNodes(node.children, depth + 1, budget);
    } else if (node.type === "citation_marker") {
      boundedString(node.referenceId, 128); boundedString(node.label, 128);
      if (node.number !== null && (typeof node.number !== "number" || !Number.isSafeInteger(node.number) || node.number < 1)) agentFail("invalid_record");
    } else agentFail("invalid_record");
  }
}
function assertMarkdownNodes(nodes: unknown, depth: number, budget: { value: number }): asserts nodes is readonly ManuscriptExportMarkdownNode[] {
  if (!Array.isArray(nodes) || depth > 16) agentFail("invalid_record");
  for (const raw of nodes) {
    countProjectionNode(budget);
    const node = kernelRecord(raw, ["type", "children", "level", "ordered", "start", "items", "nodes", "language", "text", "header", "rows", "raw"]);
    if (node.type === "paragraph") assertInlineNodes(node.children, depth + 1, budget);
    else if (node.type === "heading") {
      if (typeof node.level !== "number" || !Number.isInteger(node.level) || node.level < 1 || node.level > 6) agentFail("invalid_record");
      assertInlineNodes(node.children, depth + 1, budget);
    } else if (node.type === "code_block") {
      if (node.language !== null) boundedString(node.language, 64);
      boundedString(node.text, MANUSCRIPT_EXPORT_LIMITS.blockTextBytes);
    } else if (node.type === "unsupported") boundedString(node.raw, MANUSCRIPT_EXPORT_LIMITS.blockTextBytes);
    else if (node.type === "blockquote") assertMarkdownNodes(node.nodes, depth + 1, budget);
    else if (node.type === "list") {
      if (typeof node.ordered !== "boolean" || typeof node.start !== "number" || !Number.isSafeInteger(node.start) || node.start < 0 || node.start > 999_999 || !Array.isArray(node.items) || node.items.length > MANUSCRIPT_EXPORT_LIMITS.markdownLines) agentFail("invalid_record");
      for (const rawItem of node.items) {
        const item = kernelRecord(rawItem, ["nodes"]);
        assertMarkdownNodes(item.nodes, depth + 1, budget);
      }
    } else if (node.type === "table") {
      if (!Array.isArray(node.header) || node.header.length < 1 || node.header.length > MANUSCRIPT_EXPORT_LIMITS.tableColumns || !Array.isArray(node.rows) || node.rows.length > MANUSCRIPT_EXPORT_LIMITS.tableRows) agentFail("invalid_record");
      for (const cell of node.header) assertInlineNodes(cell, depth + 1, budget);
      for (const row of node.rows) {
        if (!Array.isArray(row) || row.length !== node.header.length) agentFail("invalid_record");
        for (const cell of row) assertInlineNodes(cell, depth + 1, budget);
      }
    } else agentFail("invalid_record");
  }
}
function assertReference(input: unknown) {
  const reference = kernelRecord(input, ["id", "sourceRef", "sourceName", "title", "authors", "year", "doi", "missingFields", "bibliographyBinding", "bibliographyProjection", "reviewMaterialRef", "accessScope"]);
  boundedString(reference.id, 128); parseMaterialSourceRef(reference.sourceRef); boundedString(reference.sourceName, 4096);
  if (reference.title !== null) boundedString(reference.title, 4096);
  if (!Array.isArray(reference.authors) || reference.authors.length > 128 || !Array.isArray(reference.missingFields) || reference.missingFields.length > 4) agentFail("invalid_record");
  for (const author of reference.authors) boundedString(author, 1024);
  if (reference.year !== null && (typeof reference.year !== "number" || !Number.isSafeInteger(reference.year))) agentFail("invalid_record");
  if (reference.doi !== null) boundedString(reference.doi, 512);
  const missingFields = reference.missingFields as unknown[];
  if (missingFields.some(field => !["author", "year", "doi", "title"].includes(String(field))) || new Set(missingFields).size !== missingFields.length) agentFail("invalid_record");
  const binding: BibliographyBinding | undefined = reference.bibliographyBinding === undefined ? undefined : (() => {
    const raw = kernelRecord(reference.bibliographyBinding, ["schemaVersion", "artifactId", "revisionId", "adoptionReceiptId", "entryId", "entryDigest", "projectionVersion", "confirmationReason"]);
    if (raw.schemaVersion !== "1.0.0" || raw.projectionVersion !== "1.0.0") agentFail("invalid_record");
    agentId(raw.artifactId); agentId(raw.revisionId); agentId(raw.adoptionReceiptId); boundedString(raw.entryId, 160); kernelSha(raw.entryDigest); boundedString(raw.confirmationReason, 2048);
    if (!raw.confirmationReason.trim()) agentFail("invalid_record");
    return raw as unknown as BibliographyBinding;
  })();
  const projection: BibliographyManuscriptProjection | undefined = reference.bibliographyProjection === undefined ? undefined : (() => {
    const raw = kernelRecord(reference.bibliographyProjection, ["schemaVersion", "citekey", "entryType", "format", "authors", "date", "year", "title", "doi", "containerTitle", "publisher", "volume", "issue", "page", "url", "rawFields", "unsupportedFields"]);
    if (raw.schemaVersion !== "1.0.0" || !["bibtex", "ris", "csl-json"].includes(String(raw.format))) agentFail("invalid_record");
    for (const field of ["citekey", "entryType"]) boundedString(raw[field], field === "citekey" ? 256 : 64);
    if (!Array.isArray(raw.authors) || raw.authors.length > 128 || !Array.isArray(raw.unsupportedFields) || raw.unsupportedFields.length > 256) agentFail("invalid_record");
    for (const author of raw.authors) boundedString(author, 512);
    for (const field of ["date", "title", "doi", "containerTitle", "publisher", "volume", "issue", "page", "url"]) {
      if (raw[field] !== null) boundedString(raw[field], field === "title" ? 4096 : 8192);
    }
    if (raw.year !== null && (typeof raw.year !== "number" || !Number.isSafeInteger(raw.year) || raw.year < 1000 || raw.year > 9999)) agentFail("invalid_record");
    for (const field of raw.unsupportedFields) boundedString(field, 256);
    if (new Set(raw.unsupportedFields).size !== raw.unsupportedFields.length || !raw.rawFields || typeof raw.rawFields !== "object" || Array.isArray(raw.rawFields)) agentFail("invalid_record");
    try { if (Buffer.byteLength(kernelCanonicalJson(raw.rawFields)) > 2_097_152) agentFail("invalid_record"); } catch { agentFail("invalid_record"); }
    return raw as unknown as BibliographyManuscriptProjection;
  })();
  if (Boolean(binding) !== Boolean(projection)) agentFail("invalid_record");
  if (projection && kernelHash({ authors: reference.authors, year: reference.year, title: reference.title, doi: reference.doi }) !== kernelHash({
    authors: projection.authors, year: projection.year, title: projection.title, doi: projection.doi,
  })) agentFail("relation_mismatch");
  if (!binding && (reference.title !== null || (reference.authors as unknown[]).length || reference.year !== null || reference.doi !== null)) agentFail("relation_mismatch");
  const expectedMissing = [
    (reference.authors as unknown[]).length ? null : "author",
    reference.year === null ? "year" : null,
    reference.doi === null ? "doi" : null,
    reference.title === null ? "title" : null,
  ].filter(Boolean);
  if (kernelHash(expectedMissing) !== kernelHash(missingFields)) agentFail("invalid_record");
}
function assertAppendixEntry(input: unknown) {
  const entry = kernelRecord(input, ["id", "kind", "sectionId", "blockId", "referenceId", "figureRef", "title", "lines"]);
  boundedString(entry.id, 512); boundedString(entry.title, 4096);
  if (!["document", "block", "figure", "reference"].includes(String(entry.kind)) || !Array.isArray(entry.lines) || entry.lines.length > 4096) agentFail("invalid_record");
  for (const line of entry.lines) boundedString(line, MANUSCRIPT_EXPORT_LIMITS.blockTextBytes);
}
function assertContentNode(input: unknown, budget: { value: number }) {
  countProjectionNode(budget);
  if (!input || typeof input !== "object" || Array.isArray(input)) agentFail("invalid_record");
  const type = (input as Record<string, unknown>).type;
  if (type === "document_title" || type === "bibliography_heading" || type === "source_appendix_heading") {
    const node = kernelRecord(input, ["type", "text"]); boundedString(node.text, 4096);
  } else if (type === "section_heading") {
    const node = kernelRecord(input, ["type", "sectionId", "kind", "text"]); boundedString(node.sectionId, 128); boundedString(node.text, 4096);
  } else if (type === "markdown_block") {
    const node = kernelRecord(input, ["type", "sectionId", "blockId", "kind", "basis", "bindingStatus", "updateStatus", "nodes"]);
    boundedString(node.sectionId, 128); boundedString(node.blockId, 128); assertMarkdownNodes(node.nodes, 0, budget);
  } else if (type === "status_note") {
    const node = kernelRecord(input, ["type", "sectionId", "blockId", "code", "label", "message"]);
    for (const key of ["sectionId", "blockId", "code", "label", "message"]) boundedString(node[key], MANUSCRIPT_EXPORT_LIMITS.warningTextBytes);
  } else if (type === "figure") {
    const node = kernelRecord(input, ["type", "sectionId", "blockId", "figure"]); boundedString(node.sectionId, 128); boundedString(node.blockId, 128); assertExportFigure(node.figure as ManuscriptExportFigure);
  } else if (type === "reference") {
    const node = kernelRecord(input, ["type", "referenceId", "number", "label", "lines", "record"]);
    boundedString(node.referenceId, 128); boundedString(node.label, 128); assertReference(node.record);
    if (typeof node.number !== "number" || !Number.isSafeInteger(node.number) || node.number < 1 || !Array.isArray(node.lines)) agentFail("invalid_record");
    for (const line of node.lines) boundedString(line, 8192);
  } else if (type === "source_appendix_entry") {
    const node = kernelRecord(input, ["type", "id", "kind", "title", "lines"]);
    assertAppendixEntry({ id: node.id, kind: node.kind, title: node.title, lines: node.lines });
  } else if (type === "export_warning") {
    const node = kernelRecord(input, ["type", "code", "message", "sectionId", "blockId"]);
    boundedString(node.code, 128); boundedString(node.message, MANUSCRIPT_EXPORT_LIMITS.warningTextBytes);
    if (node.sectionId !== undefined) boundedString(node.sectionId, 128);
    if (node.blockId !== undefined) boundedString(node.blockId, 128);
  } else agentFail("invalid_record");
}

function assertExportFigure(figure: ManuscriptExportFigure) {
  kernelRecord(figure, ["figureId", "number", "label", "figureRef", "caption", "captionText", "altText", "authorExplanation", "explanationText", "png", "specDigest", "plotDataDigest", "sources"]);
  if (!Number.isSafeInteger(figure.number) || figure.number <= 0) agentFail("invalid_record");
  kernelText(figure.figureId, 128); kernelText(figure.caption, 4096); kernelText(figure.altText, 4096); kernelText(figure.authorExplanation, 8192, true);
  kernelText(figure.label, 128); kernelText(figure.captionText, 8192); kernelText(figure.explanationText, 8192, true);
  if (figure.captionText !== `${figure.label}. ${figure.caption}` ||
    figure.explanationText !== (figure.authorExplanation ? `作者解释 / Author explanation (not independently verified): ${figure.authorExplanation}` : "")) agentFail("manuscript_binding_changed");
  kernelRecord(figure.figureRef, ["artifactId", "revisionId"]);
  kernelSha(figure.specDigest); kernelSha(figure.plotDataDigest);
  if (figure.sources !== undefined) {
    if (!Array.isArray(figure.sources) || figure.sources.length !== 2) agentFail("invalid_record");
    const sources = figure.sources.map(value => kernelRecord(value, ["role", "sourceId", "ref", "projectionDigest"]));
    if (sources[0]?.role !== "old" || sources[1]?.role !== "new") agentFail("invalid_record");
    for (const source of sources) {
      const ref = parseResultsSourceRef(source.ref);
      if (source.sourceId !== resultsSourceId(ref)) agentFail("relation_mismatch");
      kernelSha(source.projectionDigest);
    }
  }
  const png = kernelRecord(figure.png, ["base64", "digest", "bytes", "width", "height"]);
  if (typeof png.base64 !== "string" || png.base64.length > Math.ceil(MANUSCRIPT_EXPORT_LIMITS.figureBytes / 3) * 4 ||
    typeof png.bytes !== "number" || !Number.isSafeInteger(png.bytes) || png.bytes <= 0 || png.bytes > MANUSCRIPT_EXPORT_LIMITS.figureBytes ||
    typeof png.width !== "number" || !Number.isSafeInteger(png.width) || png.width <= 0 || typeof png.height !== "number" || !Number.isSafeInteger(png.height) || png.height <= 0 ||
    typeof png.digest !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(png.base64)) agentFail("invalid_record");
  kernelSha(png.digest);
  const bytes = Buffer.from(png.base64, "base64");
  if (bytes.toString("base64") !== png.base64 || bytes.length !== png.bytes || hashBytes(bytes) !== png.digest ||
    bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47 ||
    bytes.toString("ascii", 12, 16) !== "IHDR" || bytes.readUInt32BE(16) !== png.width || bytes.readUInt32BE(20) !== png.height) agentFail("source_changed");
}

/** Return the one ordered, identity-preserving content sequence used by DOCX and PDF renderers. */
export function manuscriptExportContent(projection: ManuscriptExportProjection): readonly ManuscriptExportContentNode[] {
  return projection.content;
}

export interface ManuscriptPrintObjectReference {
  readonly href: string;
  readonly kind: ManuscriptObjectKind;
  readonly blockId: string;
}

export type ManuscriptPrintContentNode =
  | Exclude<ManuscriptExportContentNode, { type: "markdown_block" }>
  | (Extract<ManuscriptExportContentNode, { type: "markdown_block" }> & {
    readonly tableCaption?: string;
    readonly objectReferences?: readonly ManuscriptPrintObjectReference[];
  });

/** Build a print-only view without changing the frozen projection or its hash. */
export function manuscriptPrintContent(projection: ManuscriptExportProjection): readonly ManuscriptPrintContentNode[] {
  const blocks = new Map(projection.sections.flatMap(section => section.blocks.map(block => [`${section.sectionId}\0${block.blockId}`, block] as const)));
  const numbering = manuscriptObjectNumbering({
    language: projection.identity.language,
    sections: projection.sections.map(section => ({ blocks: section.blocks.map(block => ({ id: block.blockId, kind: block.kind })) })),
  });
  const printableTargets = new Set<string>();
  for (const node of projection.content) {
    if (node.type !== "markdown_block" && node.type !== "figure") continue;
    const block = blocks.get(`${node.sectionId}\0${node.blockId}`);
    if (node.type === "figure" && block?.kind === "figure" && block.figure) printableTargets.add(`figure\0${node.blockId}`);
    if (node.type === "markdown_block" && node.kind === "table" && block?.kind === "table" && node.nodes.some(item => item.type === "table")) printableTargets.add(`table\0${node.blockId}`);
  }
  const referenceNumbers = new Map(projection.references.map((reference, index) => [reference.id, index + 1]));
  return projection.content.map(node => {
    if (node.type !== "markdown_block") return node;
    const block = blocks.get(`${node.sectionId}\0${node.blockId}`);
    if (!block) return { ...node, objectReferences: [] };
    const tableCaption = block.kind === "table" && node.kind === "table" ? block.tableCaption : undefined;
    const fallback = { ...node, ...(tableCaption ? { tableCaption } : {}), objectReferences: [] };
    if (!manuscriptObjectReferencePattern().test(block.originalText)) return fallback;

    let prefix = "sestina-object:print:";
    while (block.originalText.includes(prefix)) prefix += "_";
    const references = new Map<string, ManuscriptPrintObjectReference>();
    const printText = projectedManuscriptText(block.originalText, numbering, projection.identity.language, (kind, blockId) => {
      if (!printableTargets.has(`${kind}\0${blockId}`)) return `sestina-object:${kind}:${blockId}`;
      const href = `${prefix}${references.size}`;
      references.set(href, { href, kind, blockId });
      return href;
    });
    if (utf8Bytes(printText) > MANUSCRIPT_EXPORT_LIMITS.blockTextBytes) return fallback;
    const taggedNodes = [...parseManuscriptMarkdown(printText, { sectionId: node.sectionId, blockId: node.blockId }).nodes];
    const markerPattern = new RegExp(`${prefix}[0-9]+`, "g");
    const normalized = JSON.parse(JSON.stringify(taggedNodes, (_key, value: unknown) => typeof value === "string"
      ? value.replace(markerPattern, marker => {
        const reference = references.get(marker);
        return reference ? `sestina-object:${reference.kind}:${reference.blockId}` : marker;
      }) : value)) as readonly ManuscriptExportMarkdownNode[];
    if (kernelHash(normalized) !== kernelHash(block.nodes)) return fallback;

    if (kernelHash(appendManuscriptCitations(block.nodes, block.citations, referenceNumbers)) !== kernelHash(node.nodes)) return fallback;
    return { ...fallback, nodes: appendManuscriptCitations(taggedNodes, block.citations, referenceNumbers), objectReferences: [...references.values()] };
  });
}

const PAGE_WIDTH_TWIPS = 11_906;
const PAGE_HEIGHT_TWIPS = 16_838;
const PAGE_MARGIN_TWIPS = 1_440;
const TABLE_WIDTH_TWIPS = PAGE_WIDTH_TWIPS - PAGE_MARGIN_TWIPS * 2;
const STABLE_PACKAGE_DATE = new Date("2000-01-01T00:00:00.000Z");
const FONT = { ascii: "Arial", hAnsi: "Arial", eastAsia: "Microsoft YaHei", cs: "Arial" } as const;
const CODE_FONT = { ascii: "Consolas", hAnsi: "Consolas", eastAsia: "Microsoft YaHei", cs: "Consolas" } as const;
const headingLevels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6] as const;

function inlineRuns(nodes: readonly ManuscriptExportInlineNode[], style: { bold?: boolean; italics?: boolean; code?: boolean; size?: number } = {}, objectAnchors: ReadonlyMap<string, string> = new Map()): ParagraphChild[] {
  const result: ParagraphChild[] = [];
  for (const node of nodes) {
    if (node.type === "text") result.push(new TextRun({ text: node.text, font: style.code ? CODE_FONT : FONT, bold: style.bold, italics: style.italics, size: style.size, color: "000000" }));
    else if (node.type === "code") result.push(new TextRun({ text: node.text, font: CODE_FONT, size: 20, bold: style.bold, italics: style.italics, color: "000000" }));
    else if (node.type === "unsupported") result.push(new TextRun({ text: node.raw, font: CODE_FONT, size: 20, color: "000000" }));
    else if (node.type === "break") result.push(new TextRun({ break: 1, font: style.code ? CODE_FONT : FONT, color: "000000" }));
    else if (node.type === "citation_marker") result.push(new TextRun({ text: node.label, font: FONT, size: 19, color: "000000" }));
    else if (node.type === "link") {
      const run = new TextRun({ text: node.displayText, font: FONT, underline: { type: "single" }, color: "000000" });
      const anchor = objectAnchors.get(node.href);
      result.push(anchor ? new InternalHyperlink({ anchor, children: [run] }) : run);
    }
    else if (node.type === "emphasis") result.push(...inlineRuns(node.children, { bold: style.bold ?? false, italics: true, code: style.code }, objectAnchors));
    else result.push(...inlineRuns(node.children, { bold: true, italics: style.italics ?? false, code: style.code }, objectAnchors));
  }
  return result;
}

function inlineVisibleText(nodes: readonly ManuscriptExportInlineNode[]): string {
  return nodes.map(node => {
    if (node.type === "text" || node.type === "code") return node.text;
    if (node.type === "emphasis" || node.type === "strong") return inlineVisibleText(node.children);
    if (node.type === "link") return node.displayText;
    if (node.type === "unsupported") return node.raw;
    if (node.type === "break") return "\n";
    return "";
  }).join("");
}

function markdownNodeAnchors(
  sectionId: string,
  blockId: string,
  nodes: readonly ManuscriptExportMarkdownNode[],
  generatorVersion: ManuscriptDocxGeneratorVersion,
): ManuscriptDocxReflowAnchor[] {
  const anchors: ManuscriptDocxReflowAnchor[] = [];
  const add = (nodeId: string, nodeKind: ManuscriptDocxReflowAnchor["nodeKind"], text: string) => anchors.push({
    sectionId, blockId, nodeId, nodeKind, role: "author",
    bookmark: docxReflowBookmarkName(sectionId, blockId, nodeId, generatorVersion), textDigest: hashBytes(encoder.encode(text)),
  });
  const visit = (node: ManuscriptExportMarkdownNode, nodeId: string, listItem = false) => {
    if (node.type === "paragraph" || node.type === "heading") {
      add(nodeId, listItem ? "list_item" : node.type, inlineVisibleText(node.children));
    } else if (node.type === "code_block") add(nodeId, "code", node.text);
    else if (node.type === "unsupported") add(nodeId, "unsupported", node.raw);
    else if (node.type === "blockquote") {
      node.nodes.forEach((child, index) => { visit(child, `${nodeId}.q${index}`); });
    } else if (node.type === "list") {
      node.items.forEach((item, itemIndex) => {
        item.nodes.forEach((child, childIndex) => { visit(child, `${nodeId}.i${itemIndex}.n${childIndex}`, childIndex === 0 && child.type === "paragraph"); });
      });
    } else {
      node.header.forEach((cell, column) => { add(`${nodeId}.h${column}`, "table_cell", inlineVisibleText(cell)); });
      node.rows.forEach((row, rowIndex) => { row.forEach((cell, column) => { add(`${nodeId}.r${rowIndex}.c${column}`, "table_cell", inlineVisibleText(cell)); }); });
    }
  };
  nodes.forEach((node, index) => { visit(node, `n${index}`); });
  return anchors;
}

function docxReflowBookmarkName(sectionId: string | null, blockId: string | null, nodeId: string, generatorVersion: ManuscriptDocxGeneratorVersion) {
  const hashLength = generatorVersion === "1.0.0" ? 32 : 30;
  return `sestina_n_${hashBytes(encoder.encode(`${sectionId ?? ""}\0${blockId ?? ""}\0${nodeId}`)).slice(0, hashLength)}`;
}

/** Exact, non-authoritative locator manifest embedded as a standard Word custom property. */
export function createManuscriptDocxReflowManifest(input: unknown, generatorVersion: ManuscriptDocxGeneratorVersion = MANUSCRIPT_DOCX_GENERATOR_VERSION): ManuscriptDocxReflowManifest {
  if (!SUPPORTED_MANUSCRIPT_DOCX_GENERATOR_VERSIONS.includes(generatorVersion)) agentFail("invalid_record");
  const projection = assertManuscriptExportProjection(input), blockAnchors = new Map<string, ManuscriptDocxReflowAnchor[]>();
  const make = (sectionId: string | null, blockId: string | null, nodeId: string, nodeKind: ManuscriptDocxReflowAnchor["nodeKind"], role: ManuscriptReflowAnchorRole, text: string): ManuscriptDocxReflowAnchor => ({
    sectionId, blockId, nodeId, nodeKind, role, bookmark: docxReflowBookmarkName(sectionId, blockId, nodeId, generatorVersion), textDigest: hashBytes(encoder.encode(text)),
  });
  const blocks = projection.sections.flatMap(section => section.blocks.map(block => {
    const entries = block.figure ? [
      make(section.sectionId, block.blockId, "figure-image", "figure_image", "figure_image", block.figure.png.digest),
      make(section.sectionId, block.blockId, "figure-caption", "figure_caption", "figure_caption", block.figure.captionText),
      ...(block.figure.explanationText ? [make(section.sectionId, block.blockId, "figure-explanation", "figure_author_explanation", "figure_author_explanation", block.figure.explanationText)] : []),
    ] : [
      ...(block.tableCaption ? [make(section.sectionId, block.blockId, "table-caption", "generated", "generated", block.tableCaption)] : []),
      ...markdownNodeAnchors(section.sectionId, block.blockId, block.nodes, generatorVersion),
    ];
    blockAnchors.set(`${section.sectionId}\0${block.blockId}`, entries);
    return { sectionId: section.sectionId, blockId: block.blockId, kind: block.kind, baseTextDigest: hashBytes(encoder.encode(block.originalText)), anchors: entries.map(anchor => anchor.bookmark) };
  }));
  const ordered: ManuscriptDocxReflowAnchor[] = [];
  for (const [contentIndex, node] of projection.content.entries()) {
    if (node.type === "document_title") ordered.push(make(null, null, "document-title", "generated", "generated", node.text));
    else if (node.type === "section_heading") ordered.push(make(node.sectionId, null, "section-heading", "generated", "generated", node.text));
    else if (node.type === "markdown_block") ordered.push(...(blockAnchors.get(`${node.sectionId}\0${node.blockId}`) ?? agentFail("manuscript_binding_changed")));
    else if (node.type === "status_note") { const text = `${node.label}：${node.message}`; ordered.push(make(node.sectionId, node.blockId, `status:${node.code}`, "generated", "generated", text)); }
    else if (node.type === "figure") ordered.push(...(blockAnchors.get(`${node.sectionId}\0${node.blockId}`) ?? agentFail("manuscript_binding_changed")));
    else if (node.type === "bibliography_heading") ordered.push(make(null, null, "bibliography-heading", "generated", "generated", node.text));
    else if (node.type === "reference") node.lines.forEach((line, index) => ordered.push(make(null, null, `reference:${node.referenceId}:${index}`, "generated", "generated", line)));
    else if (node.type === "source_appendix_heading") ordered.push(make(null, null, "source-appendix-heading", "generated", "generated", node.text));
    else if (node.type === "source_appendix_entry") {
      ordered.push(make(null, null, `appendix:${node.id}:title`, "generated", "generated", node.title));
      node.lines.forEach((line, index) => ordered.push(make(null, null, `appendix:${node.id}:${index}`, "generated", "generated", line)));
    } else ordered.push(make(node.sectionId ?? null, node.blockId ?? null, `export-warning:${contentIndex}`, "generated", "generated", node.message));
  }
  if (new Set(ordered.map(anchor => anchor.bookmark)).size !== ordered.length) agentFail("invalid_record");
  const manifest = { format: "sestina-manuscript-docx-reflow" as const, schemaVersion: "1.0.0" as const,
    generatorVersion, projectionHash: projection.projectionHash, identity: projection.identity, blocks, anchors: ordered };
  if (utf8Bytes(JSON.stringify(manifest)) > MANUSCRIPT_EXPORT_LIMITS.projectionBytes) agentFail("invalid_record");
  return manifest;
}

function paragraph(children: readonly ParagraphChild[], options: IParagraphOptions = {}) {
  return new Paragraph({
    ...options,
    children,
    run: { font: FONT, size: 22, color: "000000", ...(options.run ?? {}) },
    spacing: { after: 140, line: 300, ...(options.spacing ?? {}) },
    // docx's true emits w:wordWrap=0 and disables Word's normal word wrapping.
    // Leave that override absent so numeric tokens and Latin words stay whole.
    wordWrap: false,
    widowControl: true,
  });
}
function literalRuns(text: string, font: typeof CODE_FONT, size: number): TextRun[] {
  const lines = text.split("\n"), runs: TextRun[] = [];
  lines.forEach((line, index) => {
    if (line) runs.push(new TextRun({ text: line, font, size, color: "000000" }));
    if (index < lines.length - 1) runs.push(new TextRun({ break: 1, font, size, color: "000000" }));
  });
  return runs;
}

function mapInline(
  node: ManuscriptExportMarkdownNode,
  inherited: { blockquote?: boolean } = {},
  numbering: { counter: number; config: INumberingOptions["config"][number][] },
  anchor: { sectionId: string; blockId: string; nodeId: string; nodeKind?: ManuscriptDocxReflowAnchor["nodeKind"] } | null = null,
  register: (sectionId: string | null, blockId: string | null, nodeId: string, nodeKind: ManuscriptDocxReflowAnchor["nodeKind"], role: ManuscriptReflowAnchorRole, text: string) => string = () => "",
  keepComparisonSummary = false,
  objectAnchors: ReadonlyMap<string, string> = new Map(),
): (Paragraph | Table)[] {
  const bookmarkFor = (target: typeof anchor, kind: ManuscriptDocxReflowAnchor["nodeKind"], text: string, children: readonly ParagraphChild[]) => {
    if (!target) return [...children];
    return [new Bookmark({ id: register(target.sectionId, target.blockId, target.nodeId, target.nodeKind ?? kind, "author", text), children })];
  };
  const bookmark = (kind: ManuscriptDocxReflowAnchor["nodeKind"], text: string, children: readonly ParagraphChild[]) => bookmarkFor(anchor, kind, text, children);
  if (node.type === "paragraph") {
    const authored = node.children.filter(child => child.type !== "citation_marker"), citations = node.children.filter(child => child.type === "citation_marker");
    return [paragraph([...bookmark(anchor?.nodeKind ?? (inherited.blockquote ? "paragraph" : "paragraph"), inlineVisibleText(authored), inlineRuns(authored, {}, objectAnchors)), ...inlineRuns(citations)], inherited.blockquote ? { indent: { left: 360 }, border: { left: { style: BorderStyle.SINGLE, size: 8, color: "000000", space: 8 } } } : {})];
  }
  if (node.type === "heading") return [paragraph(bookmark("heading", inlineVisibleText(node.children), inlineRuns(node.children, { bold: true, size: Math.max(22, 32 - node.level * 2) }, objectAnchors)), { heading: headingLevels[node.level - 1], keepNext: true, keepLines: true })];
  if (node.type === "code_block") return [paragraph(bookmark("code", node.text, literalRuns(node.text, CODE_FONT, 20)), { indent: { left: 360 }, spacing: { before: 80, after: 180, line: 280 } })];
  if (node.type === "unsupported") return [paragraph(bookmark("unsupported", node.raw, literalRuns(node.raw, CODE_FONT, 20)), { indent: { left: 240 } })];
  if (node.type === "blockquote") return node.nodes.flatMap((child, index) => mapInline(child, { blockquote: true }, numbering,
    anchor ? { ...anchor, nodeId: `${anchor.nodeId}.q${index}`, nodeKind: undefined } : null, register, false, objectAnchors));
  if (node.type === "list") {
    const reference = `sestinaList${++numbering.counter}`;
    numbering.config.push({
      reference,
      levels: [{
        level: 0,
        format: node.ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
        text: node.ordered ? "%1." : "•",
        start: node.ordered ? node.start : 1,
        alignment: AlignmentType.LEFT,
        ...(node.ordered ? {} : { style: { run: { font: "Symbol" } } }),
      }],
    });
    const result: (Paragraph | Table)[] = [];
    for (const [itemIndex, item] of node.items.entries()) {
      const itemNodes = item.nodes.length ? item.nodes : [{ type: "paragraph", children: [] } as const];
      let numbered = false;
      for (const [childIndex, itemNode] of itemNodes.entries()) {
        const childAnchor = anchor ? { ...anchor, nodeId: `${anchor.nodeId}.i${itemIndex}.n${childIndex}`, nodeKind: itemNode.type === "paragraph" && !numbered ? "list_item" as const : undefined } : null;
        if (itemNode.type === "paragraph" && !numbered) {
          const authored = itemNode.children.filter(child => child.type !== "citation_marker"), citations = itemNode.children.filter(child => child.type === "citation_marker");
          result.push(paragraph([...bookmarkFor(childAnchor, "list_item", inlineVisibleText(authored), inlineRuns(authored, {}, objectAnchors)), ...inlineRuns(citations)], { numbering: { reference, level: 0 }, indent: { left: 720, hanging: 360 } })); numbered = true;
        } else result.push(...mapInline(itemNode, {}, numbering, childAnchor, register, false, objectAnchors));
      }
    }
    return result;
  }
  return [toWordTable(node, anchor, register, keepComparisonSummary, objectAnchors)];
}

function textCell(children: readonly ManuscriptExportInlineNode[], width: number, header = false, bookmark?: { id: string; text: string }, keepNext = false, objectAnchors: ReadonlyMap<string, string> = new Map()) {
  const runs = inlineRuns(children, { bold: header }, objectAnchors);
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    children: [paragraph([...(bookmark ? [new Bookmark({ id: bookmark.id, children: runs })] : runs)], { spacing: { after: 0, line: 260 }, ...(keepNext ? { keepNext: true } : {}) })],
  });
}
function toWordTable(
  node: ManuscriptExportTableNode,
  anchor: { sectionId: string; blockId: string; nodeId: string } | null = null,
  register: (sectionId: string | null, blockId: string | null, nodeId: string, nodeKind: ManuscriptDocxReflowAnchor["nodeKind"], role: ManuscriptReflowAnchorRole, text: string) => string = () => "",
  keepComparisonSummary = false,
  objectAnchors: ReadonlyMap<string, string> = new Map(),
): Table {
  const columns = node.header.length, width = Math.floor(TABLE_WIDTH_TWIPS / columns), widths = node.header.map((_cell, index) => index === columns - 1 ? TABLE_WIDTH_TWIPS - width * (columns - 1) : width);
  const rows = [
    new TableRow({ tableHeader: true, ...(keepComparisonSummary ? { cantSplit: true } : {}), children: node.header.map((cell, index) => textCell(cell, widths[index] ?? width, true, anchor ? { id: register(anchor.sectionId, anchor.blockId, `${anchor.nodeId}.h${index}`, "table_cell", "author", inlineVisibleText(cell)), text: inlineVisibleText(cell) } : undefined, false, objectAnchors)) }),
    ...node.rows.map((row, rowIndex) => new TableRow({ ...(keepComparisonSummary ? { cantSplit: true } : {}), children: row.map((cell, index) => textCell(cell, widths[index] ?? width, false, anchor ? { id: register(anchor.sectionId, anchor.blockId, `${anchor.nodeId}.r${rowIndex}.c${index}`, "table_cell", "author", inlineVisibleText(cell)), text: inlineVisibleText(cell) } : undefined,
      keepComparisonSummary && node.rows.length >= 3 && rowIndex >= node.rows.length - 3 && rowIndex < node.rows.length - 1, objectAnchors)) })),
  ];
  const border = { style: BorderStyle.SINGLE, size: 4, color: "000000" } as const;
  return new Table({ rows, columnWidths: widths, width: { size: 100, type: WidthType.PERCENTAGE }, layout: "fixed", alignment: AlignmentType.CENTER,
    margins: { top: 60, bottom: 60, left: 80, right: 80 }, borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border } });
}

function figureChildren(
  node: Extract<ManuscriptExportContentNode, { type: "figure" }>,
  register: (sectionId: string | null, blockId: string | null, nodeId: string, nodeKind: ManuscriptDocxReflowAnchor["nodeKind"], role: ManuscriptReflowAnchorRole, text: string) => string,
): (Paragraph | Table)[] {
  const { figure } = node, bytes = Buffer.from(figure.png.base64, "base64");
  const maxWidth = 600, maxHeight = 600, ratio = figure.png.width / figure.png.height;
  const width = Math.max(1, Math.min(maxWidth, maxHeight * ratio));
  const height = width / ratio;
  const image = new ImageRun({
    type: "png", data: bytes, transformation: { width, height },
    altText: { name: figure.figureId, title: figure.captionText, description: figure.altText },
  });
  const result: (Paragraph | Table)[] = [paragraph([new Bookmark({ id: register(node.sectionId, node.blockId, "figure-image", "figure_image", "figure_image", figure.png.digest), children: [image] })], { alignment: AlignmentType.CENTER, keepNext: true, keepLines: true, spacing: { before: 160, after: 60 } })];
  result.push(paragraph([new Bookmark({ id: register(node.sectionId, node.blockId, "figure-caption", "figure_caption", "figure_caption", figure.captionText), children: [new TextRun({ text: figure.captionText, font: FONT, bold: true, color: "000000" })] })], { alignment: AlignmentType.CENTER, keepLines: true, spacing: { after: 100 } }));
  if (figure.explanationText) result.push(paragraph([new Bookmark({ id: register(node.sectionId, node.blockId, "figure-explanation", "figure_author_explanation", "figure_author_explanation", figure.explanationText), children: [new TextRun({ text: figure.explanationText, font: FONT, italics: true, size: 20, color: "000000" })] })], { indent: { left: 360, right: 360 }, spacing: { after: 180 } }));
  return result;
}

function addDocxReflowManifest(bytes: Uint8Array, manifest: ManuscriptDocxReflowManifest): Uint8Array {
  const unpacked = unzipSync(bytes), files: Record<string, Uint8Array> = {};
  for (const [name, content] of Object.entries(unpacked)) files[name] = content;
  const documentXml = Buffer.from(files["word/document.xml"] ?? []).toString("utf8"), bookmarkIds: number[] = [];
  let nextBookmarkId = 0;
  files["word/document.xml"] = Buffer.from(documentXml.replace(/<w:bookmark(?:Start|End)\b[^>]*\/>/g, tag => {
    if (tag.startsWith("<w:bookmarkStart")) {
      const id = ++nextBookmarkId; bookmarkIds.push(id);
      return tag.replace(/w:id="[^"]*"/, `w:id="${id}"`);
    }
    const id = bookmarkIds.pop();
    if (id === undefined) agentFail("source_changed");
    return tag.replace(/w:id="[^"]*"/, `w:id="${id}"`);
  }), "utf8");
  const xmlEscape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const relationshipPath = "_rels/.rels", typesPath = "[Content_Types].xml", customPath = "docProps/custom.xml";
  let relationships = Buffer.from(files[relationshipPath] ?? []).toString("utf8");
  let contentTypes = Buffer.from(files[typesPath] ?? []).toString("utf8");
  if (!relationships.includes("officeDocument/2006/relationships/custom-properties") || !relationships.includes("docProps/custom.xml")) {
    if (!relationships.includes("</Relationships>")) agentFail("source_changed");
    relationships = relationships.replace("</Relationships>", '<Relationship Id="rIdSestinaCustom" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>');
  }
  if (!contentTypes.includes('PartName="/docProps/custom.xml"')) {
    if (!contentTypes.includes("</Types>")) agentFail("source_changed");
    contentTypes = contentTypes.replace("</Types>", '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>');
  }
  const manifestText = xmlEscape(JSON.stringify(manifest));
  const custom = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="SestinaReflowManifest"><vt:lpwstr>${manifestText}</vt:lpwstr></property></Properties>`;
  files[relationshipPath] = Buffer.from(relationships, "utf8");
  files[typesPath] = Buffer.from(contentTypes, "utf8");
  files[customPath] = Buffer.from(custom, "utf8");
  return normalizeDocx(zipSync(files, { level: 6 }));
}

function coreTimestamp(xml: string, name: "created" | "modified") {
  const open = `<dcterms:${name}`, close = `</dcterms:${name}>`, start = xml.indexOf(open);
  if (start < 0) return xml;
  const contentStart = xml.indexOf(">", start) + 1, end = xml.indexOf(close, contentStart);
  if (contentStart <= 0 || end < 0) return xml;
  return `${xml.slice(0, contentStart)}2000-01-01T00:00:00Z${xml.slice(end)}`;
}
function normalizeDocx(bytes: Uint8Array): Uint8Array {
  const unpacked = unzipSync(bytes), normalized: Record<string, [Uint8Array, { mtime: Date; level: 6 }]> = {};
  for (const name of Object.keys(unpacked).sort()) {
    let content = unpacked[name] ?? new Uint8Array();
    if (name === "docProps/core.xml") {
      let xml = Buffer.from(content).toString("utf8");
      xml = coreTimestamp(coreTimestamp(xml, "created"), "modified");
      content = Buffer.from(xml, "utf8");
    }
    normalized[name] = [content, { mtime: STABLE_PACKAGE_DATE, level: 6 }];
  }
  return zipSync(normalized, { level: 6 });
}

/** Create a native, editable DOCX using only the frozen export projection. */
export function manuscriptDocxObjectAnchors(projection: ManuscriptExportProjection, manifest: ManuscriptDocxReflowManifest): ReadonlyMap<string, string> {
  const objectAnchors = new Map<string, string>();
  for (const section of projection.sections) for (const block of section.blocks) {
    const nodeKind = block.kind === "table" ? "table_cell" : block.kind === "figure" ? "figure_image" : null;
    if (!nodeKind) continue;
    const anchor = manifest.anchors.find(item => item.sectionId === section.sectionId && item.blockId === block.blockId && item.nodeKind === nodeKind);
    if (anchor) objectAnchors.set(`sestina-object:${block.kind}:${block.blockId}`, anchor.bookmark);
  }
  return objectAnchors;
}

export async function createManuscriptDocx(input: unknown): Promise<Uint8Array> {
  const projection = assertManuscriptExportProjection(input), content = manuscriptExportContent(projection), manifest = createManuscriptDocxReflowManifest(projection),
    children: (Paragraph | Table)[] = [], numbering: { counter: number; config: INumberingOptions["config"][number][] } = { counter: 0, config: [] },
    anchors = new Map(manifest.anchors.map(anchor => [`${anchor.sectionId ?? ""}\0${anchor.blockId ?? ""}\0${anchor.nodeId}`, anchor])),
    objectAnchors = manuscriptDocxObjectAnchors(projection, manifest);
  const register = (sectionId: string | null, blockId: string | null, nodeId: string, nodeKind: ManuscriptDocxReflowAnchor["nodeKind"], role: ManuscriptReflowAnchorRole, text: string) => {
    const anchor = anchors.get(`${sectionId ?? ""}\0${blockId ?? ""}\0${nodeId}`), digest = hashBytes(encoder.encode(text));
    if (anchor?.nodeKind !== nodeKind || anchor.role !== role || anchor.textDigest !== digest) agentFail("manuscript_binding_changed");
    return anchor.bookmark;
  };
  const generated = (text: string, nodeId: string, sectionId: string | null = null, blockId: string | null = null, options: IParagraphOptions = {}, runs: readonly ParagraphChild[] = [new TextRun({ text, font: FONT, color: "000000" })]) => {
    const bookmark = register(sectionId, blockId, nodeId, "generated", "generated", text);
    return paragraph([new Bookmark({ id: bookmark, children: runs })], options);
  };
  for (const [contentIndex, node] of content.entries()) {
    if (node.type === "document_title") children.push(generated(node.text, "document-title", null, null, { heading: HeadingLevel.TITLE, keepNext: true, spacing: { after: 300 } }, [new TextRun({ text: node.text, font: FONT, bold: true, size: 36, color: "000000" })]));
    else if (node.type === "section_heading") children.push(generated(node.text, "section-heading", node.sectionId, null, { heading: HeadingLevel.HEADING_1, keepNext: true, keepLines: true, spacing: { before: 300, after: 180 } }, [new TextRun({ text: node.text, font: FONT, bold: true, size: 30, color: "000000" })]));
    else if (node.type === "markdown_block") {
      const sourceBlock = projection.sections.find(section => section.sectionId === node.sectionId)?.blocks.find(block => block.blockId === node.blockId) ?? agentFail("manuscript_binding_changed");
      if (sourceBlock.tableCaption) children.push(generated(sourceBlock.tableCaption, "table-caption", node.sectionId, node.blockId,
        { keepNext: true, keepLines: true, spacing: { before: 100, after: 60 } },
        [new TextRun({ text: sourceBlock.tableCaption, font: FONT, bold: true, color: "000000" })]));
      for (const [nodeIndex, markdownNode] of node.nodes.entries()) children.push(...mapInline(markdownNode, {}, numbering,
        nodeIndex < sourceBlock.nodes.length ? { sectionId: node.sectionId, blockId: node.blockId, nodeId: `n${nodeIndex}` } : null, register,
        sourceBlock.tableLayout === "ols-comparison/1" && nodeIndex === 0, objectAnchors));
    }
    else if (node.type === "status_note") {
      const text = `${node.label}：${node.message}`;
      children.push(generated(text, `status:${node.code}`, node.sectionId, node.blockId, { indent: { left: 240 }, spacing: { before: 40, after: 140 } }, [new TextRun({ text, font: FONT, size: 20, color: "000000" })]));
    }
    else if (node.type === "figure") children.push(...figureChildren(node, register));
    else if (node.type === "bibliography_heading") children.push(generated(node.text, "bibliography-heading", null, null, { heading: HeadingLevel.HEADING_2, keepNext: true }, [new TextRun({ text: node.text, font: FONT, bold: true, color: "000000" })]));
    else if (node.type === "reference") {
      node.lines.forEach((line, index) => children.push(generated(line, `reference:${node.referenceId}:${index}`, null, null,
        index === 0 ? { indent: { left: 360, hanging: 360 }, keepNext: node.lines.length > 1, spacing: { after: 50 } } : { indent: { left: 360 }, spacing: { after: 50 } },
        [new TextRun({ text: line, font: FONT, ...(index === 0 ? { bold: true } : { size: 20 }), color: "000000" })])));
    } else if (node.type === "source_appendix_heading") children.push(generated(node.text, "source-appendix-heading", null, null, { heading: HeadingLevel.HEADING_1, keepNext: true, spacing: { before: 300, after: 180 } }, [new TextRun({ text: node.text, font: FONT, bold: true, color: "000000" })]));
    else if (node.type === "source_appendix_entry") {
      children.push(generated(node.title, `appendix:${node.id}:title`, null, null, { heading: HeadingLevel.HEADING_3, keepNext: node.lines.length > 0, spacing: { before: 120, after: 60 } }, [new TextRun({ text: node.title, font: FONT, bold: true, color: "000000" })]));
      node.lines.forEach((line, index) => children.push(generated(line, `appendix:${node.id}:${index}`, null, null, { spacing: { after: 50, line: 260 } }, [new TextRun({ text: line, font: FONT, size: 19, color: "000000" })])));
    } else {
      const text = `导出提示 / Export note: ${node.message}`;
      children.push(generated(node.message, `export-warning:${contentIndex}`, node.sectionId ?? null, node.blockId ?? null, { indent: { left: 240 }, spacing: { after: 100 } }, [new TextRun({ text, font: FONT, size: 20, color: "000000" })]));
    }
  }
  // Word merges adjacent native tables into a single table, including when the
  // original Markdown tables have different column counts. A small empty
  // paragraph keeps the independently anchored tables editable as two tables.
  const wordChildren: (Paragraph | Table)[] = [];
  for (const child of children) {
    if (child instanceof Table && wordChildren.at(-1) instanceof Table)
      wordChildren.push(paragraph([], { spacing: { before: 0, after: 0, line: 60 }, run: { size: 2 } }));
    wordChildren.push(child);
  }
  const footer = new Footer({ children: [paragraph([new TextRun({ children: ["— ", PageNumber.CURRENT, " —"], font: FONT, size: 18, color: "000000" })], { alignment: AlignmentType.CENTER, spacing: { before: 80, after: 0 } })] });
  const document = new Document({
    creator: "",
    title: projection.identity.title,
    subject: `Adopted manuscript revision ${projection.identity.revisionId}`,
    description: `Frozen manuscript export ${projection.projectionHash}`,
    revision: 1,
    lastModifiedBy: "",
    features: { updateFields: true, trackRevisions: false },
    numbering: { config: numbering.config },
    sections: [{
      properties: {
        page: {
          size: { width: PAGE_WIDTH_TWIPS, height: PAGE_HEIGHT_TWIPS },
          margin: { top: PAGE_MARGIN_TWIPS, right: PAGE_MARGIN_TWIPS, bottom: PAGE_MARGIN_TWIPS, left: PAGE_MARGIN_TWIPS, header: 720, footer: 720 },
        },
      },
      footers: { default: footer },
      children: wordChildren,
    }],
  });
  return addDocxReflowManifest(await Packer.toBuffer(document), manifest);
}
