import type {
  ManuscriptExportFormat,
  PrepareManuscriptExportInput,
  ReleaseManuscriptExportInput,
  SaveManuscriptExportInput,
} from "@sestina/application-ports";

const SECTION_KINDS = ["title", "abstract", "introduction", "related_work", "methods", "results", "discussion", "limitations", "references", "reproduction", "custom"] as const;
const BLOCK_KINDS = ["prose", "literature", "design", "methods", "results", "reproduction", "references", "table", "figure", "custom"] as const;
const BASIS_VALUES = ["adopted_plan", "executed_fact", "source_fact", "author_claim", "model_candidate", "hypothesis", "reproduction_report", "missing"] as const;
const BINDING_STATUSES = ["verified", "needs_calibration", "unverified"] as const;
const UPDATE_STATUSES = ["current", "review_required", "needs_calibration", "missing"] as const;
export type ManuscriptExportSectionKindDto = typeof SECTION_KINDS[number];
export type ManuscriptExportBlockKindDto = typeof BLOCK_KINDS[number];
export type ManuscriptExportBasisDto = typeof BASIS_VALUES[number];
export type ManuscriptExportBindingStatusDto = typeof BINDING_STATUSES[number];
export type ManuscriptExportUpdateStatusDto = typeof UPDATE_STATUSES[number];

export type ManuscriptExportFormatDto = ManuscriptExportFormat;

export interface ManuscriptExportBibliographyBindingDto {
  schemaVersion: "1.0.0";
  artifactId: string;
  revisionId: string;
  adoptionReceiptId: string;
  entryId: string;
  entryDigest: string;
  projectionVersion: "1.0.0";
  confirmationReason: string;
}
export interface ManuscriptExportBibliographyProjectionDto {
  schemaVersion: "1.0.0";
  citekey: string;
  entryType: string;
  format: "bibtex" | "ris" | "csl-json";
  authors: string[];
  date: string | null;
  year: number | null;
  title: string | null;
  doi: string | null;
  containerTitle: string | null;
  publisher: string | null;
  volume: string | null;
  issue: string | null;
  page: string | null;
  url: string | null;
  rawFields: Record<string, unknown>;
  unsupportedFields: string[];
}

export interface ManuscriptExportIdentityDto {
  projectId: string;
  manuscriptId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  receiptId: string;
  revisionDigest: string;
  title: string;
  language: string;
  version: number;
}

export type ManuscriptExportInlineNodeDto =
  | { type: "text"; text: string }
  | { type: "emphasis" | "strong"; children: ManuscriptExportInlineNodeDto[] }
  | { type: "code"; text: string }
  | { type: "link"; children: ManuscriptExportInlineNodeDto[]; href: string; displayText: string }
  | { type: "break" }
  | { type: "citation_marker"; referenceId: string; number: number | null; label: string }
  | { type: "unsupported"; raw: string };

export type ManuscriptExportBlockNodeDto =
  | { type: "paragraph"; children: ManuscriptExportInlineNodeDto[] }
  | { type: "heading"; level: number; children: ManuscriptExportInlineNodeDto[] }
  | { type: "blockquote"; nodes: ManuscriptExportBlockNodeDto[] }
  | { type: "list"; ordered: boolean; start: number; items: { nodes: ManuscriptExportBlockNodeDto[] }[] }
  | { type: "code_block"; language: string | null; text: string }
  | { type: "table"; header: ManuscriptExportInlineNodeDto[][]; rows: ManuscriptExportInlineNodeDto[][][] }
  | { type: "unsupported"; raw: string };

export interface ManuscriptExportLocatorDto {
  kind: "text" | "pdf" | "docx" | "csv" | "jsonl";
  start: number;
  end: number;
  filePage?: number;
  printedPage?: string;
  paragraph?: number;
  table?: number;
  row?: number;
  record?: number;
  field?: string;
}
export interface ManuscriptExportSourceRefDto {
  schemaVersion: "1.0.0";
  projectId: string;
  artifactId: string;
  revisionId: string;
  digest: string;
  originalDigest: string;
  fragmentId: string;
  locator: ManuscriptExportLocatorDto;
  availability: "parsed" | "partial";
  permissionVersion: number;
}
export interface ManuscriptExportCitationDto {
  sourceKey: string;
  start: number;
  end: number;
  quote: string;
  sourceRef: ManuscriptExportSourceRefDto;
  locator: ManuscriptExportLocatorDto;
  manuscriptLocation: { sectionId: string; blockId: string; offset: number };
}
export interface ManuscriptExportResultsSourceRefDto {
  schemaVersion: "1.0.0";
  sourceKind: "analysis-job" | "pi-analysis-job";
  projectId: string;
  runId: string;
  jobAttemptId: string;
  ownerTaskId: string;
  ownerAgentId: string;
  goalRevision: number;
  grantRevision: number;
  executionIdentity: string;
  manifestDigest: string;
  inputSnapshotDigest: string;
  methodDigest: string;
  input: { artifactId: string; revisionId: string; digest: string; originalDigest: string; parser: string };
  output: { candidateId: string; name: "statistics.json" | "result.json"; digest: string; bytes: number };
  planId?: string;
  planDigest?: string;
  approvalMessageId?: string;
}
export interface ManuscriptExportNumericBindingDto {
  id: string;
  sourceId: string;
  fieldPath: string;
  metric: string;
  group: string | null;
  groupKind?: "missing";
  rawValue: number | null;
  displayValue: string | null;
  displayRule: "integer" | "decimal-2" | "unknown";
  denominator: { metric: string; value: number } | null;
  sampleDefinition: string;
  variable: string | null;
  meaning: string | null;
  unit: string | null;
  observationUnit?: string | null;
  sampleUnit?: string | null;
  undefinedReason?: string | null;
  methodConditions: { methodId: string; methodVersion: string; missing: unknown; duplicates: unknown };
}

export interface ManuscriptExportFigureDto {
  figureId: string;
  number: number;
  label: string;
  figureRef: { artifactId: string; revisionId: string };
  caption: string;
  captionText: string;
  altText: string;
  authorExplanation: string;
  explanationText: string;
  png: { base64: string; digest: string; bytes: number; width: number; height: number };
  specDigest: string;
  plotDataDigest: string;
}

export interface ManuscriptExportBlockDto {
  blockId: string;
  kind: ManuscriptExportBlockKindDto;
  basis: ManuscriptExportBasisDto;
  bindingStatus: ManuscriptExportBindingStatusDto;
  updateStatus: ManuscriptExportUpdateStatusDto;
  originalText: string;
  nodes: ManuscriptExportBlockNodeDto[];
  citations: ManuscriptExportCitationDto[];
  sourceRefs: ManuscriptExportSourceRefDto[];
  resultRefs: ManuscriptExportResultsSourceRefDto[];
  bindings: ManuscriptExportNumericBindingDto[];
  figure?: ManuscriptExportFigureDto;
  tableCaption?: string;
}

export interface ManuscriptExportSectionDto {
  sectionId: string;
  kind: ManuscriptExportSectionKindDto;
  title: string;
  blocks: ManuscriptExportBlockDto[];
}

export interface ManuscriptExportReferenceDto {
  id: string;
  sourceRef: Record<string, unknown>;
  sourceName: string;
  title: string | null;
  authors: string[];
  year: number | null;
  doi: string | null;
  missingFields: ("author" | "year" | "doi" | "title")[];
  bibliographyBinding?: ManuscriptExportBibliographyBindingDto;
  bibliographyProjection?: ManuscriptExportBibliographyProjectionDto;
  reviewMaterialRef?: { artifactId: string; revisionId: string };
  accessScope?: {
    providedScope: string | null;
    readState: "unread" | "partial" | "complete" | "unknown";
    readCharacters: number | null;
    suppliedCharacters: number | null;
    gaps: string[];
  };
}

export interface ManuscriptExportSourceAppendixDto {
  id: string;
  kind: "document" | "block" | "figure" | "reference";
  sectionId?: string;
  blockId?: string;
  referenceId?: string;
  figureRef?: { artifactId: string; revisionId: string };
  title: string;
  lines: string[];
}

export interface ManuscriptExportWarningDto {
  code: string;
  message: string;
  sectionId?: string;
  blockId?: string;
}

export type ManuscriptExportContentNodeDto =
  | { type: "document_title"; text: string }
  | { type: "section_heading"; sectionId: string; kind: ManuscriptExportSectionKindDto | "generated_references"; text: string }
  | { type: "markdown_block"; sectionId: string; blockId: string; kind: ManuscriptExportBlockKindDto; basis: ManuscriptExportBasisDto; bindingStatus: ManuscriptExportBindingStatusDto; updateStatus: ManuscriptExportUpdateStatusDto; nodes: ManuscriptExportBlockNodeDto[] }
  | { type: "status_note"; sectionId: string; blockId: string; code: string; label: string; message: string }
  | { type: "figure"; sectionId: string; blockId: string; figure: ManuscriptExportFigureDto }
  | { type: "bibliography_heading"; text: string }
  | { type: "reference"; referenceId: string; number: number; label: string; lines: string[]; record: ManuscriptExportReferenceDto }
  | { type: "source_appendix_heading"; text: string }
  | { type: "source_appendix_entry"; id: string; kind: "document" | "block" | "figure" | "reference"; title: string; lines: string[] }
  | { type: "export_warning"; code: string; message: string; sectionId?: string; blockId?: string };

export interface ManuscriptExportProjectionDto {
  kind: "sestina-manuscript-export";
  schemaVersion: "1.0.0";
  projectionHash: string;
  identity: ManuscriptExportIdentityDto;
  sections: ManuscriptExportSectionDto[];
  references: ManuscriptExportReferenceDto[];
  sourceAppendix: ManuscriptExportSourceAppendixDto[];
  warnings: ManuscriptExportWarningDto[];
  content: ManuscriptExportContentNodeDto[];
}

export type PrepareManuscriptExportRequestDto = PrepareManuscriptExportInput;

export interface ManuscriptExportFileDto {
  name: string;
  mimeType: string;
  bytes: number;
  digest: string;
}

export interface ManuscriptExportPreparationDto {
  exportId: string;
  requestId: string;
  previewHash: string;
  projectionHash: string;
  artifactId: string;
  revisionId: string;
  layoutVersion: string;
  generatorVersion: string;
  files: ManuscriptExportFileDto[];
  issues: string[];
  excluded: string[];
  pdf?: { base64: string; bytes: number; digest: string };
}

export type SaveManuscriptExportRequestDto = SaveManuscriptExportInput;

export type ManuscriptExportSaveResultDto =
  | { cancelled: true }
  | { cancelled?: false; exported: true; verified: true; externalCopy: true; bytes: number; digest: string; files?: number };

export type ReleaseManuscriptExportRequestDto = ReleaseManuscriptExportInput;

const own = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid_manuscript_export_projection");
  return value as Record<string, unknown>;
};
const hasOnlyKeys = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every((key) => keys.includes(key));
const str = (value: unknown): value is string => typeof value === "string";
const sha = (value: unknown): value is string => str(value) && /^[a-f0-9]{64}$/.test(value);
const integer = (value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number => Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;
function stringValue(value: unknown, maxBytes = 262144): asserts value is string {
  if (!str(value) || new TextEncoder().encode(value).byteLength > maxBytes) throw Error("invalid_manuscript_export_projection");
}
function stringChars(value: unknown, maxChars: number): asserts value is string {
  if (!str(value) || value.length > maxChars) throw Error("invalid_manuscript_export_projection");
}
function validateLocator(raw: unknown): Record<string, unknown> {
  const locator = own(raw);
  if (!["text", "pdf", "docx", "csv", "jsonl"].includes(String(locator.kind)) || !integer(locator.start, 0) || !integer(locator.end, 0) || locator.end < locator.start) throw Error("invalid_manuscript_export_projection");
  for (const key of ["filePage", "paragraph", "table", "row", "record"] as const) if (locator[key] !== undefined && !integer(locator[key], 1)) throw Error("invalid_manuscript_export_projection");
  for (const key of ["printedPage", "field"] as const) if (locator[key] !== undefined) stringValue(locator[key], 8192);
  return locator;
}
function validateSourceRef(raw: unknown): Record<string, unknown> {
  const source = own(raw);
  if (source.schemaVersion !== "1.0.0") throw Error("invalid_manuscript_export_projection");
  for (const key of ["projectId", "artifactId", "revisionId", "digest", "originalDigest", "fragmentId"] as const) stringValue(source[key], 8192);
  if (!sha(source.digest) || !sha(source.originalDigest) || !integer(source.permissionVersion, 0) || !["parsed", "partial"].includes(String(source.availability))) throw Error("invalid_manuscript_export_projection");
  validateLocator(source.locator);
  return source;
}
function strings(value: unknown, maxItems = 10000, maxBytes = 262144): asserts value is string[] {
  if (!Array.isArray(value) || value.length > maxItems) throw Error("invalid_manuscript_export_projection");
  for (const item of value) stringValue(item, maxBytes);
}
function boundedWire(value: unknown, state = { bytes: 0, nodes: 0 }, depth = 0): void {
  if (depth > 64 || ++state.nodes > 100000) throw Error("invalid_manuscript_export_projection");
  if (typeof value === "string") {
    const bytes = new TextEncoder().encode(value).byteLength;
    if (bytes > 2_097_152) throw Error("invalid_manuscript_export_projection");
    state.bytes += bytes + 2;
  } else if (value === null || typeof value === "boolean" || typeof value === "number") {
    if (typeof value === "number" && !Number.isFinite(value)) throw Error("invalid_manuscript_export_projection");
    state.bytes += 8;
  } else if (Array.isArray(value)) {
    if (value.length > 50000) throw Error("invalid_manuscript_export_projection");
    state.bytes += 2 + value.length;
    for (const child of value) boundedWire(child, state, depth + 1);
  } else if (value && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length > 256) throw Error("invalid_manuscript_export_projection");
    state.bytes += 2 + entries.length;
    for (const [key, child] of entries) {
      state.bytes += new TextEncoder().encode(key).byteLength + 4;
      boundedWire(child, state, depth + 1);
    }
  } else throw Error("invalid_manuscript_export_projection");
  if (state.bytes > 33_554_432) throw Error("invalid_manuscript_export_projection");
}
function validateReference(raw: unknown): ManuscriptExportReferenceDto {
  const ref = own(raw);
  if (!hasOnlyKeys(ref, ["id", "sourceRef", "sourceName", "title", "authors", "year", "doi", "missingFields", "bibliographyBinding", "bibliographyProjection", "reviewMaterialRef", "accessScope"])) throw Error("invalid_manuscript_export_projection");
  stringValue(ref.id, 256); stringValue(ref.sourceName, 262144);
  if (!(ref.title === null || str(ref.title)) || !Array.isArray(ref.authors) || ref.authors.length > 256 || !(ref.year === null || integer(ref.year, 0, 9999)) ||
      !(ref.doi === null || str(ref.doi)) || !Array.isArray(ref.missingFields) || ref.missingFields.some((field) => !["author", "year", "doi", "title"].includes(String(field)))) throw Error("invalid_manuscript_export_projection");
  ref.authors.forEach((author) => { stringValue(author, 8192); });
  if (ref.title !== null) stringValue(ref.title, 262144);
  if (ref.doi !== null) stringValue(ref.doi, 8192);
  validateSourceRef(ref.sourceRef);
  if (ref.reviewMaterialRef !== undefined) { const reviewRef = own(ref.reviewMaterialRef); stringValue(reviewRef.artifactId, 256); stringValue(reviewRef.revisionId, 256); }
  if (ref.accessScope !== undefined) {
    const access = own(ref.accessScope);
    if (!(access.providedScope === null || str(access.providedScope)) || !["unread", "partial", "complete", "unknown"].includes(String(access.readState)) ||
        !(access.readCharacters === null || integer(access.readCharacters, 0)) || !(access.suppliedCharacters === null || integer(access.suppliedCharacters, 0)) || !Array.isArray(access.gaps)) throw Error("invalid_manuscript_export_projection");
    if (access.providedScope !== null) stringValue(access.providedScope, 8192);
    strings(access.gaps, 1024, 8192);
  }
  if (ref.bibliographyBinding !== undefined || ref.bibliographyProjection !== undefined) {
    if (ref.bibliographyBinding === undefined || ref.bibliographyProjection === undefined) throw Error("invalid_manuscript_export_projection");
    const binding = own(ref.bibliographyBinding), projection = own(ref.bibliographyProjection);
    if (!hasOnlyKeys(binding, ["schemaVersion", "artifactId", "revisionId", "adoptionReceiptId", "entryId", "entryDigest", "projectionVersion", "confirmationReason"]) ||
        binding.schemaVersion !== "1.0.0" || binding.projectionVersion !== "1.0.0" || !sha(binding.entryDigest)) throw Error("invalid_manuscript_export_projection");
    for (const key of ["artifactId", "revisionId", "adoptionReceiptId", "entryId"] as const) stringValue(binding[key], 512);
    stringValue(binding.confirmationReason, 8192);
    if (!binding.confirmationReason.trim()) throw Error("invalid_manuscript_export_projection");
    const projectionKeys = ["schemaVersion", "citekey", "entryType", "format", "authors", "date", "year", "title", "doi", "containerTitle", "publisher", "volume", "issue", "page", "url", "rawFields", "unsupportedFields"] as const;
    if (!hasOnlyKeys(projection, projectionKeys) || projection.schemaVersion !== "1.0.0" || !["bibtex", "ris", "csl-json"].includes(String(projection.format)) ||
        !Array.isArray(projection.authors) || projection.authors.length > 128 || !Array.isArray(projection.unsupportedFields) || projection.unsupportedFields.length > 256) throw Error("invalid_manuscript_export_projection");
    stringValue(projection.citekey, 512); stringValue(projection.entryType, 128);
    strings(projection.authors, 128, 8192); strings(projection.unsupportedFields, 256, 1024);
    for (const key of ["date", "title", "doi", "containerTitle", "publisher", "volume", "issue", "page", "url"] as const) {
      if (!(projection[key] === null || str(projection[key]))) throw Error("invalid_manuscript_export_projection");
      if (projection[key] !== null) stringValue(projection[key], 262144);
    }
    if (!(projection.year === null || integer(projection.year, 1000, 9999))) throw Error("invalid_manuscript_export_projection");
    const rawFields = own(projection.rawFields);
    if (Object.keys(rawFields).length > 256 || new Set(projection.unsupportedFields).size !== projection.unsupportedFields.length ||
        ref.year !== projection.year || ref.title !== projection.title || ref.doi !== projection.doi || JSON.stringify(ref.authors) !== JSON.stringify(projection.authors)) throw Error("invalid_manuscript_export_projection");
  } else if (ref.title !== null || ref.authors.length || ref.year !== null || ref.doi !== null) throw Error("invalid_manuscript_export_projection");
  return ref as unknown as ManuscriptExportReferenceDto;
}
function validateInline(raw: unknown, depth = 0): ManuscriptExportInlineNodeDto {
  if (depth > 16) throw Error("invalid_manuscript_export_projection");
  const value = own(raw);
  if (value.type === "text") { stringValue(value.text, 2_097_152); return value as unknown as ManuscriptExportInlineNodeDto; }
  if (value.type === "break") return value as unknown as ManuscriptExportInlineNodeDto;
  if (value.type === "citation_marker") {
    stringValue(value.referenceId, 256); stringValue(value.label, 8192);
    if (!(value.number === null || integer(value.number, 1))) throw Error("invalid_manuscript_export_projection");
    return value as unknown as ManuscriptExportInlineNodeDto;
  }
  if (value.type === "code") { stringValue(value.text, 2_097_152); return value as unknown as ManuscriptExportInlineNodeDto; }
  if (["emphasis", "strong", "link"].includes(String(value.type))) {
    if (!Array.isArray(value.children) || value.children.length > 10000) throw Error("invalid_manuscript_export_projection");
    if (value.type === "link") {
      stringValue(value.href, 8192);
      stringValue(value.displayText, 8192);
      if (!/^sestina-object:(?:table|figure):[a-zA-Z0-9_.:-]{1,160}$/u.test(value.href)) {
        let url: URL;
        try { url = new URL(value.href); } catch { throw Error("invalid_manuscript_export_projection"); }
        if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw Error("invalid_manuscript_export_projection");
      }
    }
    value.children.forEach((node) => validateInline(node, depth + 1));
    return value as unknown as ManuscriptExportInlineNodeDto;
  }
  if (value.type === "unsupported") { stringValue(value.raw, 2_097_152); return value as unknown as ManuscriptExportInlineNodeDto; }
  throw Error("invalid_manuscript_export_projection");
}
function validateBlocks(value: unknown, depth = 0): ManuscriptExportBlockNodeDto[] {
  if (depth > 16 || !Array.isArray(value) || value.length > 10000) throw Error("invalid_manuscript_export_projection");
  return value.map((raw) => {
    const node = own(raw);
    if (node.type === "paragraph" || node.type === "heading") {
      if (!Array.isArray(node.children) || node.children.length > 10000 || node.type === "heading" && !integer(node.level, 1, 6)) throw Error("invalid_manuscript_export_projection");
      node.children.forEach((child) => validateInline(child));
    } else if (node.type === "blockquote") {
      validateBlocks(node.nodes, depth + 1);
    } else if (node.type === "list") {
      if (typeof node.ordered !== "boolean" || !integer(node.start, 1, 999999) || !Array.isArray(node.items) || node.items.length > 10000) throw Error("invalid_manuscript_export_projection");
      for (const item of node.items) validateBlocks(own(item).nodes, depth + 1);
    } else if (node.type === "code_block") {
      if (!(node.language === null || str(node.language))) throw Error("invalid_manuscript_export_projection");
      stringValue(node.text, 2_097_152);
    } else if (node.type === "table") {
      if (!Array.isArray(node.header) || !Array.isArray(node.rows) || node.header.length > 256 || node.rows.length > 10000) throw Error("invalid_manuscript_export_projection");
      for (const cell of node.header) { if (!Array.isArray(cell)) throw Error("invalid_manuscript_export_projection"); cell.forEach((part) => validateInline(part)); }
      for (const row of node.rows) { if (!Array.isArray(row) || row.length > 256) throw Error("invalid_manuscript_export_projection"); for (const cell of row) { if (!Array.isArray(cell)) throw Error("invalid_manuscript_export_projection"); cell.forEach((part) => validateInline(part)); } }
    } else if (node.type === "unsupported") {
      stringValue(node.raw, 2_097_152);
    } else throw Error("invalid_manuscript_export_projection");
    return node as unknown as ManuscriptExportBlockNodeDto;
  });
}
function validateFigure(raw: unknown): ManuscriptExportFigureDto {
  const figure = own(raw), ref = own(figure.figureRef), png = own(figure.png);
  stringValue(figure.figureId, 256); stringValue(figure.label, 8192); stringValue(ref.artifactId, 256); stringValue(ref.revisionId, 256);
  if (!integer(figure.number, 1)) throw Error("invalid_manuscript_export_projection");
  stringValue(figure.caption, 262144); stringValue(figure.captionText, 262144); stringValue(figure.altText, 262144); stringValue(figure.authorExplanation, 262144); stringValue(figure.explanationText, 262144);
  if (!str(png.base64) || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(png.base64) || !sha(png.digest) ||
      !integer(png.bytes, 1, 1_048_576) || Math.floor(png.base64.length * 3 / 4) - (png.base64.endsWith("==") ? 2 : png.base64.endsWith("=") ? 1 : 0) !== png.bytes ||
      !integer(png.width, 1, 4096) || !integer(png.height, 1, 4096) || !sha(figure.specDigest) || !sha(figure.plotDataDigest)) throw Error("invalid_manuscript_export_projection");
  return figure as unknown as ManuscriptExportFigureDto;
}

export function decodeManuscriptExportProjection(raw: unknown): ManuscriptExportProjectionDto {
  boundedWire(raw);
  const value = own(raw), identity = own(value.identity);
  if (!hasOnlyKeys(value, ["kind", "schemaVersion", "projectionHash", "identity", "sections", "references", "sourceAppendix", "warnings", "content"]) ||
      value.kind !== "sestina-manuscript-export" || value.schemaVersion !== "1.0.0" || !sha(value.projectionHash) || !Array.isArray(value.sections) || value.sections.length > 1000 ||
      !Array.isArray(value.references) || value.references.length > 10000 || !Array.isArray(value.sourceAppendix) || value.sourceAppendix.length > 10000 ||
      !Array.isArray(value.warnings) || value.warnings.length > 4096 || !Array.isArray(value.content) || value.content.length > 50000) throw Error("invalid_manuscript_export_projection");
  for (const key of ["projectId", "manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "title", "language"] as const) stringValue(identity[key], 8192);
  if (!sha(identity.revisionDigest) || !integer(identity.version, 1)) throw Error("invalid_manuscript_export_projection");
  const sectionIds = new Set<string>(), blockIds = new Set<string>();
  let totalTextBytes = 0;
  for (const rawSection of value.sections) {
    const section = own(rawSection);
    stringValue(section.sectionId, 256); if (!SECTION_KINDS.includes(String(section.kind) as typeof SECTION_KINDS[number])) throw Error("invalid_manuscript_export_projection"); stringValue(section.title, 262144);
    if (sectionIds.has(section.sectionId) || !Array.isArray(section.blocks) || section.blocks.length > 10000) throw Error("invalid_manuscript_export_projection");
    sectionIds.add(section.sectionId);
    for (const rawBlock of section.blocks) {
      const block = own(rawBlock);
      stringValue(block.blockId, 256);
      if (!BLOCK_KINDS.includes(String(block.kind) as typeof BLOCK_KINDS[number]) || !BASIS_VALUES.includes(String(block.basis) as typeof BASIS_VALUES[number]) ||
          !BINDING_STATUSES.includes(String(block.bindingStatus) as typeof BINDING_STATUSES[number]) || !UPDATE_STATUSES.includes(String(block.updateStatus) as typeof UPDATE_STATUSES[number])) throw Error("invalid_manuscript_export_projection");
      stringValue(block.originalText, 2_097_152); totalTextBytes += new TextEncoder().encode(block.originalText).byteLength;
      if (totalTextBytes > 33_554_432 || blockIds.has(block.blockId) || !Array.isArray(block.citations) || !Array.isArray(block.sourceRefs) || !Array.isArray(block.resultRefs) || !Array.isArray(block.bindings)) throw Error("invalid_manuscript_export_projection");
      blockIds.add(block.blockId); validateBlocks(block.nodes);
      for (const field of ["citations", "sourceRefs", "resultRefs", "bindings"] as const) {
        const entries = block[field];
        if (!Array.isArray(entries) || entries.length > 10000) throw Error("invalid_manuscript_export_projection");
      }
      for (const item of block.sourceRefs) validateSourceRef(item);
      for (const item of block.citations) {
        const citation = own(item); stringValue(citation.sourceKey, 512); stringValue(citation.quote, 262144);
        if (!integer(citation.start, 0) || !integer(citation.end, citation.start) || !citation.locator || !citation.sourceRef) throw Error("invalid_manuscript_export_projection");
        validateLocator(citation.locator); const sourceRef = validateSourceRef(citation.sourceRef);
        const expectedSourceKey = `${String(sourceRef.artifactId)}:${String(sourceRef.revisionId)}:${String(sourceRef.fragmentId)}`;
        if (citation.sourceKey !== expectedSourceKey) throw Error("invalid_manuscript_export_projection");
        const location = own(citation.manuscriptLocation);
        stringValue(location.sectionId, 256); stringValue(location.blockId, 256); if (!integer(location.offset, 0)) throw Error("invalid_manuscript_export_projection");
      }
      for (const item of block.resultRefs) own(item);
      for (const item of block.bindings) own(item);
      if (block.figure !== undefined) validateFigure(block.figure);
      if (block.tableCaption !== undefined) {
        if (block.kind !== "table") throw Error("invalid_manuscript_export_projection");
        stringValue(block.tableCaption, 32768);
      }
    }
  }
  value.references = value.references.map(validateReference);
  for (const rawEntry of value.sourceAppendix) {
    const entry = own(rawEntry);
    stringValue(entry.id, 256); stringValue(entry.title, 262144); strings(entry.lines, 1024, 262144);
    if (!["document", "block", "figure", "reference"].includes(String(entry.kind))) throw Error("invalid_manuscript_export_projection");
    if (entry.sectionId !== undefined) stringValue(entry.sectionId, 256);
    if (entry.blockId !== undefined) stringValue(entry.blockId, 256);
    if (entry.referenceId !== undefined) stringValue(entry.referenceId, 256);
    if (entry.figureRef !== undefined) { const ref = own(entry.figureRef); stringValue(ref.artifactId, 256); stringValue(ref.revisionId, 256); }
  }
  for (const rawWarning of value.warnings) {
    const warning = own(rawWarning); stringValue(warning.code, 256); stringChars(warning.message, 4096);
    if (warning.sectionId !== undefined) stringValue(warning.sectionId, 256);
    if (warning.blockId !== undefined) stringValue(warning.blockId, 256);
  }
  for (const rawNode of value.content) {
    const node = own(rawNode);
    if (node.type === "document_title" || node.type === "bibliography_heading" || node.type === "source_appendix_heading") stringValue(node.text, 262144);
    else if (node.type === "section_heading") { stringValue(node.sectionId, 256); stringValue(node.kind, 128); stringValue(node.text, 262144); }
    else if (node.type === "markdown_block") {
      stringValue(node.sectionId, 256); stringValue(node.blockId, 256); stringValue(node.kind, 128); stringValue(node.basis, 256); stringValue(node.bindingStatus, 256); stringValue(node.updateStatus, 256); validateBlocks(node.nodes);
    } else if (node.type === "status_note") {
      stringValue(node.sectionId, 256); stringValue(node.blockId, 256); stringValue(node.code, 256); stringValue(node.label, 8192); stringValue(node.message, 4096);
    } else if (node.type === "figure") { stringValue(node.sectionId, 256); stringValue(node.blockId, 256); validateFigure(node.figure); }
    else if (node.type === "reference") {
      stringValue(node.referenceId, 256); stringValue(node.label, 8192); strings(node.lines, 128, 262144); if (!integer(node.number, 1)) throw Error("invalid_manuscript_export_projection");
      validateReference(node.record);
    } else if (node.type === "source_appendix_entry") {
      stringValue(node.id, 256); if (!["document", "block", "figure", "reference"].includes(String(node.kind))) throw Error("invalid_manuscript_export_projection"); stringValue(node.title, 262144); strings(node.lines, 1024, 262144);
    } else if (node.type === "export_warning") {
      stringValue(node.code, 256); stringChars(node.message, 4096);
      if (node.sectionId !== undefined) stringValue(node.sectionId, 256);
      if (node.blockId !== undefined) stringValue(node.blockId, 256);
    } else throw Error("invalid_manuscript_export_projection");
  }
  return value as unknown as ManuscriptExportProjectionDto;
}

export function decodeManuscriptExportPreparation(raw: unknown, request: Pick<PrepareManuscriptExportRequestDto, "requestId" | "projectionHash" | "artifactId" | "revisionId" | "formats">): ManuscriptExportPreparationDto {
  const value = own(raw);
  if (!hasOnlyKeys(value, ["exportId", "requestId", "previewHash", "projectionHash", "artifactId", "revisionId", "layoutVersion", "generatorVersion", "files", "issues", "excluded", "pdf"]) ||
      !str(value.exportId) || value.requestId !== request.requestId || !sha(value.previewHash) || value.projectionHash !== request.projectionHash ||
      value.artifactId !== request.artifactId || value.revisionId !== request.revisionId || !str(value.layoutVersion) || !str(value.generatorVersion) ||
      !Array.isArray(value.files) || value.files.length > 2048 || !Array.isArray(value.issues) || !Array.isArray(value.excluded)) throw Error("invalid_manuscript_export_preparation");
  const names = new Set<string>();
  let totalBytes = 0;
  for (const rawFile of value.files) {
    const file = own(rawFile);
    if (!hasOnlyKeys(file, ["name", "mimeType", "bytes", "digest"]) || !str(file.name) || !file.name || file.name.length > 240 || /[\\<>:"|?*]/.test(file.name) || file.name.startsWith("/") || file.name.split("/").some((part) => !part || part === "." || part === ".." || /[. ]$/.test(part)) ||
        names.has(file.name) || !str(file.mimeType) || !integer(file.bytes) || !sha(file.digest)) throw Error("invalid_manuscript_export_preparation");
    names.add(file.name); totalBytes += file.bytes;
    if (totalBytes > 33_554_432) throw Error("invalid_manuscript_export_preparation");
  }
  for (const [format, name, mimeType] of [["docx", "研究稿件.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], ["pdf", "研究稿件.pdf", "application/pdf"]] as const) {
    const file = value.files.map(own).find((entry) => entry.name === name);
    if (request.formats.includes(format) ? file?.mimeType !== mimeType : Boolean(file)) throw Error("invalid_manuscript_export_preparation");
  }
  strings(value.issues, 4096, 16384); strings(value.excluded, 4096, 16384);
  for (const item of [...value.issues, ...value.excluded]) stringChars(item, 4096);
  if (request.formats.includes("pdf")) {
    const pdf = own(value.pdf);
    const file = value.files.map(own).find((entry) => entry.name === "研究稿件.pdf");
    if (!hasOnlyKeys(pdf, ["base64", "bytes", "digest"]) || !str(pdf.base64) || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(pdf.base64) || !integer(pdf.bytes, 1, 33_554_432) ||
        Math.floor(pdf.base64.length * 3 / 4) - (pdf.base64.endsWith("==") ? 2 : pdf.base64.endsWith("=") ? 1 : 0) !== pdf.bytes || !sha(pdf.digest)) throw Error("invalid_manuscript_export_preparation");
    if (file?.bytes !== pdf.bytes) throw Error("invalid_manuscript_export_preparation");
    if (file.digest !== pdf.digest) throw Error("invalid_manuscript_export_preparation");
  } else if (value.pdf !== undefined) throw Error("invalid_manuscript_export_preparation");
  return value as unknown as ManuscriptExportPreparationDto;
}

export function decodeManuscriptExportSaveResult(raw: unknown): ManuscriptExportSaveResultDto {
  const value = own(raw);
  if (value.cancelled === true && Object.keys(value).every((key) => key === "cancelled")) return { cancelled: true };
  if (!hasOnlyKeys(value, ["cancelled", "exported", "verified", "externalCopy", "bytes", "digest", "files"]) ||
      value.cancelled === true || value.cancelled !== undefined && value.cancelled !== false || value.exported !== true || value.verified !== true || value.externalCopy !== true || !integer(value.bytes, 0) || !sha(value.digest) ||
      value.files !== undefined && !integer(value.files, 1, 10000)) throw Error("invalid_manuscript_export_save_result");
  return value as unknown as ManuscriptExportSaveResultDto;
}

export function decodeManuscriptExportReleaseResult(raw: unknown): { released: boolean } {
  const value = own(raw);
  if (typeof value.released !== "boolean") throw Error("invalid_manuscript_export_release_result");
  return { released: value.released };
}
