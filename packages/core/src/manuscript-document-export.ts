import { createHash } from "node:crypto";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  ImageRun,
  type IParagraphOptions,
  type INumberingOptions,
  LevelFormat,
  PageNumber,
  Packer,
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
  kernelHash,
  kernelRecord,
  kernelSha,
  kernelText,
  manuscriptReferenceId,
  parseMaterialSourceRef,
  parseResultsSourceRef,
  type ManuscriptBasis,
  type ManuscriptBindingStatus,
  type ManuscriptBlockKind,
  type ManuscriptCitation,
  type ManuscriptDocument,
  type ManuscriptReference,
  type ManuscriptSectionKind,
  type ManuscriptUpdateStatus,
  type MaterialSourceRef,
  type ResultsNumericBinding,
  type ResultsSourceRef,
} from "@sestina/research";

export const MANUSCRIPT_EXPORT_SCHEMA = "1.0.0" as const;
export const MANUSCRIPT_DOCX_GENERATOR_VERSION = "1.0.0" as const;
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
          if (href && href.length <= 8192) { pushText(); nodes.push({ type: "link", children, href, displayText: label === href ? href : `${label} (${href})` }); index = destinationEnd + 1; continue; }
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
function referenceLines(reference: ManuscriptReference, number: number): string[] {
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
function blockStatusNotes(block: ManuscriptExportBlock): ManuscriptExportWarning[] {
  const notes: ManuscriptExportWarning[] = [];
  if (block.updateStatus === "needs_calibration" || block.bindingStatus === "needs_calibration") notes.push(warning("needs_calibration", "数值或来源语境待校准；作者文字已保留。 / Numerical values or source context need calibration; authored text is retained."));
  if (block.updateStatus === "review_required") notes.push(warning("review_required", "此内容依赖有更新或需要人工复核；当前历史版本仍保持不变。 / A dependency has changed or this content needs human review; the exact historical version remains attached."));
  if (block.updateStatus === "missing" || block.basis === "missing") notes.push(warning("missing_content", "待补：此处没有可用的已选来源或已执行结果。 / Missing content: no selected source or executed result is available here."));
  if (block.basis === "adopted_plan") notes.push(warning("adopted_plan", "研究计划（已采纳设计；不代表已执行）。 / Research plan (adopted design; this does not indicate execution)."));
  if (block.basis === "reproduction_report") notes.push(warning("reproduction_report", "复现报告原文；请区分真实运行、事后对照、技术演示、未比较项与作者解释。 / Reproduction report text; distinguish actual runs, retrospective comparisons, technical demonstrations, untested items and author interpretation."));
  if (block.basis === "hypothesis") notes.push(warning("hypothesis", "待检验假设。 / Hypothesis awaiting testing."));
  if (block.basis === "model_candidate") notes.push(warning("model_candidate", "模型候选，待作者采纳。 / Model candidate awaiting author adoption."));
  if (block.basis === "author_claim") notes.push(warning("author_claim", "作者主张。 / Author claim."));
  if (block.bindingStatus === "unverified") notes.push(warning("unverified_binding", "数值或来源绑定未经核验。 / Numerical or source binding is unverified."));
  return notes;
}

/** Construct the frozen export projection from a document already revalidated by the Kernel. */
export function createManuscriptExportProjection(
  document: ManuscriptDocument,
  identity: ManuscriptExportIdentity,
  figures: ReadonlyMap<string, ManuscriptExportFigureInput>,
): ManuscriptExportProjection {
  const warnings: ManuscriptExportWarning[] = [], sourceAppendix: ManuscriptExportSourceAppendixEntry[] = [];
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
  let figureNumber = 0;
  const sections = document.sections.map(section => ({
    sectionId: section.id,
    kind: section.kind,
    title: section.title,
    blocks: section.blocks.map(block => {
      const parsed = block.kind === "figure" ? { nodes: [] as ManuscriptExportMarkdownNode[], warnings: [] as ManuscriptExportWarning[] }
        : parseManuscriptMarkdown(block.text, { sectionId: section.id, blockId: block.id });
      warnings.push(...parsed.warnings);
      const rawFigure = block.kind === "figure" ? figures.get(block.id) ?? agentFail("result_unproven") : undefined;
      const figure = rawFigure ? (() => {
        const number = ++figureNumber, label = document.language.toLocaleLowerCase("en-US").startsWith("zh") ? `图 ${number}` : `Figure ${number}`;
        const captionText = `${label}. ${rawFigure.caption}`;
        const explanationText = rawFigure.authorExplanation
          ? `作者解释 / Author explanation (not independently verified): ${rawFigure.authorExplanation}`
          : "";
        return { ...rawFigure, number, label, captionText, explanationText };
      })() : undefined;
      const exported: ManuscriptExportBlock = {
        blockId: block.id, kind: block.kind, basis: block.basis, bindingStatus: block.bindingStatus, updateStatus: block.updateStatus,
        originalText: block.text, nodes: parsed.nodes, citations: block.citations, sourceRefs: block.sourceRefs, resultRefs: block.resultRefs,
        bindings: block.bindings, ...(figure ? { figure } : {}),
      };
      for (const status of blockStatusNotes(exported)) warnings.push({ ...status, sectionId: section.id, blockId: block.id });
      const lines = [
        `Section: ${section.id} (${section.title})`,
        `Block: ${block.id}`,
        `Content kind: ${block.kind}; evidence basis: ${block.basis}`,
        `Binding status: ${block.bindingStatus}; update status: ${block.updateStatus}`,
        ...(block.sourceRefs.length ? [`Exact source revisions: ${block.sourceRefs.map(sourceIdentity).join("; ")}`] : []),
        ...(block.citations.length ? [`Citations: ${block.citations.map(citation => `${citation.sourceRef.artifactId}@${citation.sourceRef.revisionId} · ${citation.quote}`).join("; ")}`] : []),
        ...(block.resultRefs.length ? [`Exact result executions: ${block.resultRefs.map(resultIdentity).join("; ")}`] : []),
        ...(block.bindings.length ? [`Numeric bindings: ${block.bindings.map(binding => `${binding.id} (${binding.metric}, ${binding.displayValue ?? "unknown"}${binding.unit ? ` ${binding.unit}` : ""})`).join("; ")}`] : []),
      ];
      sourceAppendix.push({ id: `block:${section.id}:${block.id}`, kind: "block", sectionId: section.id, blockId: block.id, title: `${section.title} · ${block.id}`, lines });
      if (figure) sourceAppendix.push({ id: `figure:${figure.figureRef.artifactId}:${figure.figureRef.revisionId}:${section.id}:${block.id}`, kind: "figure", sectionId: section.id, blockId: block.id, figureRef: figure.figureRef, title: figure.caption, lines: [
        `Exact adopted figure revision: ${figure.figureRef.artifactId}@${figure.figureRef.revisionId} (${figure.figureId})`,
        `PNG: SHA-256 ${figure.png.digest}; ${figure.png.bytes} bytes; ${figure.png.width} × ${figure.png.height} pixels.`,
        `Specification digest: ${figure.specDigest}.`,
        `Plot data digest: ${figure.plotDataDigest}.`,
      ] });
      return exported;
    }),
  }));
  const references = [...document.references];
  const referenceIds = new Map(references.map((reference, index) => [reference.id, index + 1]));
  for (const reference of references) sourceAppendix.push({
    id: `reference:${reference.id}`, kind: "reference", referenceId: reference.id, title: `Reference ${referenceIds.get(reference.id)}`,
    lines: referenceLines(reference, referenceIds.get(reference.id) ?? 0),
  });
  if (warnings.length > MANUSCRIPT_EXPORT_LIMITS.warnings) agentFail("invalid_record");
  const content: ManuscriptExportContentNode[] = [{ type: "document_title", text: document.title }];
  const appendBibliography = () => {
    if (!references.length) return;
    content.push({ type: "bibliography_heading", text: "引用记录 / Citation records" });
    for (const reference of references) {
      const number = referenceIds.get(reference.id) ?? 0;
      content.push({ type: "reference", referenceId: reference.id, number, label: `[${number}]`, lines: referenceLines(reference, number), record: reference });
    }
  };
  let bibliographyAdded = false;
  for (const section of sections) {
    content.push({ type: "section_heading", sectionId: section.sectionId, kind: section.kind, text: section.title });
    for (const block of section.blocks) {
      if (block.figure) content.push({ type: "figure", sectionId: section.sectionId, blockId: block.blockId, figure: block.figure });
      else {
        const nodes = [...block.nodes];
        const citationNodes: ManuscriptExportCitationNode[] = block.citations.map(citation => {
          const referenceId = manuscriptReferenceIdForExport(citation), number = referenceIds.get(referenceId) ?? null;
          return { type: "citation_marker", referenceId, number, label: `[${number ?? "?"}]` };
        });
        if (citationNodes.length) {
          const final = nodes.at(-1);
          const markers: ManuscriptExportInlineNode[] = citationNodes;
          if (final?.type === "paragraph") nodes[nodes.length - 1] = { ...final, children: [...final.children, ...markers] };
          else nodes.push({ type: "paragraph", children: markers });
        }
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
  return manuscriptReferenceId(citation.sourceRef);
}
function statusLabel(code: string) {
  const labels: Record<string, string> = {
    needs_calibration: "待校准 / Needs calibration", review_required: "待复核 / Review required", missing_content: "待补 / Missing",
    adopted_plan: "研究计划 / Research plan", reproduction_report: "复现报告 / Reproduction report", hypothesis: "待检验假设 / Hypothesis",
    model_candidate: "模型候选 / Model candidate", author_claim: "作者主张 / Author claim", unverified_binding: "未经核验 / Unverified",
  };
  return labels[code] ?? "提示 / Note";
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
      kernelRecord(block, ["blockId", "kind", "basis", "bindingStatus", "updateStatus", "originalText", "nodes", "citations", "sourceRefs", "resultRefs", "bindings", "figure"]);
      kernelText(block.blockId, 128); kernelText(block.originalText, MANUSCRIPT_EXPORT_LIMITS.blockTextBytes, true);
      boundedArray(block.nodes, MANUSCRIPT_EXPORT_LIMITS.nodesPerBlock);
      boundedArray(block.citations, 512);
      boundedArray(block.sourceRefs, 128);
      boundedArray(block.resultRefs, 128);
      boundedArray(block.bindings, 2048);
      assertMarkdownNodes(block.nodes, 0, nodeBudget);
      if (block.figure) assertExportFigure(block.figure);
      for (const ref of block.sourceRefs) parseMaterialSourceRef(ref);
      for (const ref of block.resultRefs) parseResultsSourceRef(ref);
      for (const citation of block.citations) {
        const row = kernelRecord(citation, ["sourceKey", "start", "end", "quote", "sourceRef", "locator", "manuscriptLocation"]);
        kernelSha(row.sourceKey); parseMaterialSourceRef(row.sourceRef); boundedString(row.quote, MANUSCRIPT_EXPORT_LIMITS.blockTextBytes);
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
  const reference = kernelRecord(input, ["id", "sourceRef", "sourceName", "title", "authors", "year", "doi", "missingFields", "reviewMaterialRef", "accessScope"]);
  boundedString(reference.id, 128); parseMaterialSourceRef(reference.sourceRef); boundedString(reference.sourceName, 4096);
  if (reference.title !== null) boundedString(reference.title, 4096);
  if (!Array.isArray(reference.authors) || reference.authors.length > 128 || !Array.isArray(reference.missingFields) || reference.missingFields.length > 4) agentFail("invalid_record");
  for (const author of reference.authors) boundedString(author, 1024);
  if (reference.year !== null && (typeof reference.year !== "number" || !Number.isSafeInteger(reference.year))) agentFail("invalid_record");
  if (reference.doi !== null) boundedString(reference.doi, 512);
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
  kernelRecord(figure, ["figureId", "number", "label", "figureRef", "caption", "captionText", "altText", "authorExplanation", "explanationText", "png", "specDigest", "plotDataDigest"]);
  if (!Number.isSafeInteger(figure.number) || figure.number <= 0) agentFail("invalid_record");
  kernelText(figure.figureId, 128); kernelText(figure.caption, 4096); kernelText(figure.altText, 4096); kernelText(figure.authorExplanation, 8192, true);
  kernelText(figure.label, 128); kernelText(figure.captionText, 8192); kernelText(figure.explanationText, 8192, true);
  if (figure.captionText !== `${figure.label}. ${figure.caption}` ||
    figure.explanationText !== (figure.authorExplanation ? `作者解释 / Author explanation (not independently verified): ${figure.authorExplanation}` : "")) agentFail("manuscript_binding_changed");
  kernelRecord(figure.figureRef, ["artifactId", "revisionId"]);
  kernelSha(figure.specDigest); kernelSha(figure.plotDataDigest);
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

const PAGE_WIDTH_TWIPS = 11_906;
const PAGE_HEIGHT_TWIPS = 16_838;
const PAGE_MARGIN_TWIPS = 1_440;
const TABLE_WIDTH_TWIPS = PAGE_WIDTH_TWIPS - PAGE_MARGIN_TWIPS * 2;
const STABLE_PACKAGE_DATE = new Date("2000-01-01T00:00:00.000Z");
const FONT = { ascii: "Arial", hAnsi: "Arial", eastAsia: "Microsoft YaHei", cs: "Arial" } as const;
const CODE_FONT = { ascii: "Consolas", hAnsi: "Consolas", eastAsia: "Microsoft YaHei", cs: "Consolas" } as const;
const headingLevels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6] as const;

function inlineRuns(nodes: readonly ManuscriptExportInlineNode[], style: { bold?: boolean; italics?: boolean; code?: boolean; size?: number } = {}): TextRun[] {
  const result: TextRun[] = [];
  for (const node of nodes) {
    if (node.type === "text") result.push(new TextRun({ text: node.text, font: style.code ? CODE_FONT : FONT, bold: style.bold, italics: style.italics, size: style.size, color: "000000" }));
    else if (node.type === "code") result.push(new TextRun({ text: node.text, font: CODE_FONT, size: 20, bold: style.bold, italics: style.italics, color: "000000" }));
    else if (node.type === "unsupported") result.push(new TextRun({ text: node.raw, font: CODE_FONT, size: 20, color: "000000" }));
    else if (node.type === "break") result.push(new TextRun({ break: 1, font: style.code ? CODE_FONT : FONT, color: "000000" }));
    else if (node.type === "citation_marker") result.push(new TextRun({ text: node.label, font: FONT, size: 19, color: "000000" }));
    else if (node.type === "link") result.push(new TextRun({ text: node.displayText, font: FONT, underline: { type: "single" }, color: "000000" }));
    else if (node.type === "emphasis") result.push(...inlineRuns(node.children, { bold: style.bold ?? false, italics: true, code: style.code }));
    else result.push(...inlineRuns(node.children, { bold: true, italics: style.italics ?? false, code: style.code }));
  }
  return result;
}

function paragraph(children: readonly (TextRun | ImageRun | ExternalHyperlink)[], options: IParagraphOptions = {}) {
  return new Paragraph({
    ...options,
    children,
    run: { font: FONT, size: 22, color: "000000", ...(options.run ?? {}) },
    spacing: { after: 140, line: 300, ...(options.spacing ?? {}) },
    wordWrap: true,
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
): (Paragraph | Table)[] {
  if (node.type === "paragraph") return [paragraph(inlineRuns(node.children), inherited.blockquote ? { indent: { left: 360 }, border: { left: { style: BorderStyle.SINGLE, size: 8, color: "000000", space: 8 } } } : {})];
  if (node.type === "heading") return [paragraph(inlineRuns(node.children, { bold: true, size: Math.max(22, 32 - node.level * 2) }), { heading: headingLevels[node.level - 1], keepNext: true, keepLines: true })];
  if (node.type === "code_block") return [paragraph(literalRuns(node.text, CODE_FONT, 20), { indent: { left: 360 }, spacing: { before: 80, after: 180, line: 280 } })];
  if (node.type === "unsupported") return [paragraph(literalRuns(node.raw, CODE_FONT, 20), { indent: { left: 240 } })];
  if (node.type === "blockquote") return node.nodes.flatMap(child => mapInline(child, { blockquote: true }, numbering));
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
    for (const item of node.items) {
      const itemNodes = item.nodes.length ? item.nodes : [{ type: "paragraph", children: [] } as const];
      let numbered = false;
      for (const itemNode of itemNodes) {
        if (itemNode.type === "paragraph" && !numbered) {
          result.push(paragraph(inlineRuns(itemNode.children), { numbering: { reference, level: 0 }, indent: { left: 720, hanging: 360 } })); numbered = true;
        } else result.push(...mapInline(itemNode, {}, numbering));
      }
    }
    return result;
  }
  return [toWordTable(node)];
}

function textCell(children: readonly ManuscriptExportInlineNode[], width: number, header = false) {
  const runs = inlineRuns(children, { bold: header });
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    children: [paragraph(runs, { spacing: { after: 0, line: 260 } })],
  });
}
function toWordTable(node: ManuscriptExportTableNode): Table {
  const columns = node.header.length, width = Math.floor(TABLE_WIDTH_TWIPS / columns), widths = node.header.map((_cell, index) => index === columns - 1 ? TABLE_WIDTH_TWIPS - width * (columns - 1) : width);
  const rows = [
    new TableRow({ tableHeader: true, children: node.header.map((cell, index) => textCell(cell, widths[index] ?? width, true)) }),
    ...node.rows.map(row => new TableRow({ children: row.map((cell, index) => textCell(cell, widths[index] ?? width)) })),
  ];
  const border = { style: BorderStyle.SINGLE, size: 4, color: "000000" } as const;
  return new Table({ rows, columnWidths: widths, width: { size: 100, type: WidthType.PERCENTAGE }, layout: "fixed", alignment: AlignmentType.CENTER,
    margins: { top: 60, bottom: 60, left: 80, right: 80 }, borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border } });
}

function figureChildren(node: Extract<ManuscriptExportContentNode, { type: "figure" }>): (Paragraph | Table)[] {
  const { figure } = node, bytes = Buffer.from(figure.png.base64, "base64");
  const maxWidth = 600, maxHeight = 600, ratio = figure.png.width / figure.png.height;
  const width = Math.max(1, Math.min(maxWidth, maxHeight * ratio));
  const height = width / ratio;
  const image = new ImageRun({
    type: "png", data: bytes, transformation: { width, height },
    altText: { name: figure.figureId, title: figure.captionText, description: figure.altText },
  });
  const result: (Paragraph | Table)[] = [paragraph([image], { alignment: AlignmentType.CENTER, keepNext: true, keepLines: true, spacing: { before: 160, after: 60 } })];
  result.push(paragraph([new TextRun({ text: figure.captionText, font: FONT, bold: true, color: "000000" })], { alignment: AlignmentType.CENTER, keepLines: true, spacing: { after: 100 } }));
  if (figure.explanationText) result.push(paragraph([new TextRun({ text: figure.explanationText, font: FONT, italics: true, size: 20, color: "000000" })], { indent: { left: 360, right: 360 }, spacing: { after: 180 } }));
  return result;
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
export async function createManuscriptDocx(input: unknown): Promise<Uint8Array> {
  const projection = assertManuscriptExportProjection(input), content = manuscriptExportContent(projection), children: (Paragraph | Table)[] = [], numbering: { counter: number; config: INumberingOptions["config"][number][] } = { counter: 0, config: [] };
  for (const node of content) {
    if (node.type === "document_title") children.push(paragraph([new TextRun({ text: node.text, font: FONT, bold: true, size: 36, color: "000000" })], { heading: HeadingLevel.TITLE, keepNext: true, spacing: { after: 300 } }));
    else if (node.type === "section_heading") children.push(paragraph([new TextRun({ text: node.text, font: FONT, bold: true, size: 30, color: "000000" })], { heading: HeadingLevel.HEADING_1, keepNext: true, keepLines: true, spacing: { before: 300, after: 180 } }));
    else if (node.type === "markdown_block") for (const markdownNode of node.nodes) children.push(...mapInline(markdownNode, {}, numbering));
    else if (node.type === "status_note") children.push(paragraph([new TextRun({ text: `${node.label}：${node.message}`, font: FONT, size: 20, color: "000000" })], { indent: { left: 240 }, spacing: { before: 40, after: 140 } }));
    else if (node.type === "figure") children.push(...figureChildren(node));
    else if (node.type === "bibliography_heading") children.push(paragraph([new TextRun({ text: node.text, font: FONT, bold: true, color: "000000" })], { heading: HeadingLevel.HEADING_2, keepNext: true }));
    else if (node.type === "reference") {
      children.push(paragraph([new TextRun({ text: node.lines[0] ?? node.label, font: FONT, bold: true, color: "000000" })], { indent: { left: 360, hanging: 360 }, keepNext: node.lines.length > 1, spacing: { after: 50 } }));
      for (const line of node.lines.slice(1)) children.push(paragraph([new TextRun({ text: line, font: FONT, size: 20, color: "000000" })], { indent: { left: 360 }, spacing: { after: 50 } }));
    } else if (node.type === "source_appendix_heading") children.push(paragraph([new TextRun({ text: node.text, font: FONT, bold: true, color: "000000" })], { heading: HeadingLevel.HEADING_1, keepNext: true, spacing: { before: 300, after: 180 } }));
    else if (node.type === "source_appendix_entry") {
      children.push(paragraph([new TextRun({ text: node.title, font: FONT, bold: true, color: "000000" })], { heading: HeadingLevel.HEADING_3, keepNext: node.lines.length > 0, spacing: { before: 120, after: 60 } }));
      for (const line of node.lines) children.push(paragraph([new TextRun({ text: line, font: FONT, size: 19, color: "000000" })], { spacing: { after: 50, line: 260 } }));
    } else children.push(paragraph([new TextRun({ text: `导出提示 / Export note: ${node.message}`, font: FONT, size: 20, color: "000000" })], { indent: { left: 240 }, spacing: { after: 100 } }));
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
      children,
    }],
  });
  return normalizeDocx(await Packer.toBuffer(document));
}
