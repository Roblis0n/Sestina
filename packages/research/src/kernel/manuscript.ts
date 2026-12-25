import {
  KernelFault,
  freezeKernel,
  kernelHash,
  kernelId,
  kernelInteger,
  kernelRecord,
  kernelSha,
  kernelText,
  kernelCanonicalJson,
} from "./records.js";
import { type BibliographyFormat, type BibliographyManuscriptProjection } from "./bibliography.js";
import { agentFail, agentId, agentInt } from "./agent.js";
import { parseManuscriptEditRecord, type ManuscriptEditRecord } from "./manuscript-edit.js";
import {
  parseMaterialLocator,
  parseMaterialSourceRef,
  type MaterialLocator,
  type MaterialSourceRef,
} from "../artifact/managed-material.js";
import {
  RESULTS_METRICS,
  parseResultsSourceProjection,
  parseResultsSourceRef,
  resultsSourceId,
  resultsOlsModelId,
  type ResultsNumericBinding,
  type ResultsAuthorStatementDecision,
  type ResultsSourceProjection,
  type ResultsSourceRef,
  type OlsComparisonPresentation,
} from "./results.js";
import type { LiteratureCitation } from "./literature.js";
import { manuscriptObjectNumbering, manuscriptObjectReferenceAnchor, manuscriptObjectReferencePattern, renderManuscriptObjectReferences } from "./manuscript-object-references.js";
import { ANALYSIS_LIMITS } from "./analysis-workflow.js";
export { manuscriptStatementReviewTextMatches } from "./manuscript-object-references.js";

export const MANUSCRIPT_SCHEMA = "1.0.0" as const;
export const MANUSCRIPT_FORMAT = "sestina-manuscript-draft" as const;
export const MANUSCRIPT_SECTION_KINDS = [
  "title", "abstract", "introduction", "related_work", "methods", "results",
  "discussion", "limitations", "references", "reproduction", "custom",
] as const;
export type ManuscriptSectionKind = (typeof MANUSCRIPT_SECTION_KINDS)[number];
export const MANUSCRIPT_BLOCK_KINDS = [
  "prose", "literature", "design", "methods", "results", "reproduction",
  "references", "table", "figure", "custom",
] as const;
export type ManuscriptBlockKind = (typeof MANUSCRIPT_BLOCK_KINDS)[number];
export interface ManuscriptFigureRef {
  readonly artifactId: string;
  readonly revisionId: string;
}
export type ManuscriptBasis =
  | "adopted_plan"
  | "executed_fact"
  | "source_fact"
  | "author_claim"
  | "model_candidate"
  | "hypothesis"
  | "reproduction_report"
  | "missing";
export type ManuscriptEditKind =
  | "expression"
  | "restructure"
  | "interpretation"
  | "analysis_suggestion";
export type ManuscriptUpdateStatus =
  | "current"
  | "review_required"
  | "needs_calibration"
  | "missing";
export type ManuscriptBindingStatus = "verified" | "needs_calibration" | "unverified";

export interface ManuscriptAuthorEvidenceCitation {
  readonly schemaVersion: "1.0.0";
  readonly sourceType: "local_author";
  readonly matrixRef: { readonly artifactId: string; readonly revisionId: string };
  readonly adoptionReceiptId: string;
  readonly rowId: string;
  readonly rowDigest: string;
  readonly excerptKey: string;
  readonly linkId: string;
  readonly providedScope: string;
  readonly materialPart: string;
  readonly providedCoverage: string;
  readonly relationReason: string;
  readonly confirmationReason: string;
  readonly gaps: readonly string[];
}
export interface ManuscriptAuthorEvidence {
  readonly schemaVersion: "1.0.0";
  readonly textKind: "paraphrase" | "synthesis" | "hypothesis" | "evidence_gap";
  readonly relationReason: string;
  readonly boundTextDigest: string;
  readonly boundDraftId: string;
  readonly supportStatus: "unverified" | "needs_review";
}
export interface ManuscriptCitation extends LiteratureCitation {
  /** Explicit bibliography identity, independent of the original material location. */
  readonly referenceId?: string;
  readonly authorEvidence?: ManuscriptAuthorEvidenceCitation;
  readonly sourceRef: MaterialSourceRef;
  readonly locator: MaterialLocator;
  readonly manuscriptLocation: { readonly sectionId: string; readonly blockId: string; readonly offset: number };
}
export type ManuscriptCitationSource = Pick<ManuscriptCitation, "sourceKey" | "start" | "end" | "quote" | "sourceRef" | "locator">;
export interface ManuscriptCitationRemap {
  /** Citation recorded by the exact LiteratureDocument row before relocating an unchanged quotation. */
  readonly from: ManuscriptCitationSource;
  /** Same quotation at its uniquely verified location in the selected source revision. */
  readonly to: ManuscriptCitationSource;
}
export interface ManuscriptReference {
  readonly id: string;
  readonly sourceRef: MaterialSourceRef;
  readonly sourceName: string;
  readonly title: string | null;
  readonly authors: readonly string[];
  readonly year: number | null;
  readonly doi: string | null;
  readonly missingFields: readonly ("author" | "year" | "doi" | "title")[];
  /** Set only by the Kernel after a researcher confirms one exact adopted entry. */
  readonly bibliographyBinding?: BibliographyBinding;
  /** Kernel-generated citation fields; raw fields remain available from this exact binding. */
  readonly bibliographyProjection?: BibliographyManuscriptProjection;
  /** Exact adopted literature revision supplying the access-scope statement, if available. */
  readonly reviewMaterialRef?: { readonly artifactId: string; readonly revisionId: string };
  readonly accessScope?: {
    readonly providedScope: string | null;
    readonly readState: "unread" | "partial" | "complete" | "unknown";
    readonly readCharacters: number | null;
    readonly suppliedCharacters: number | null;
    readonly gaps: readonly string[];
  };
}
export interface BibliographyBinding {
  readonly schemaVersion: "1.0.0";
  readonly artifactId: string;
  readonly revisionId: string;
  readonly adoptionReceiptId: string;
  readonly entryId: string;
  readonly entryDigest: string;
  readonly projectionVersion: "1.0.0";
  readonly confirmationReason: string;
}
export interface ManuscriptTerminology {
  readonly term: string;
  readonly preferred: string;
  readonly notes: string;
}
export interface ManuscriptEditOrigin {
  readonly kind: "author" | "model_candidate";
  readonly runId: string | null;
  readonly candidateId: string | null;
  readonly baseDraftId: string;
  readonly baseBlockDigest: string;
}
export interface ManuscriptBlockDependency {
  readonly draftId: string;
  readonly blockId: string;
  readonly blockDigest: string;
}
export type ManuscriptPlanRef =
  | { readonly kind: "brief"; readonly versionId: string }
  | { readonly kind: "design"; readonly candidateId: string; readonly draftId: string };
export interface ManuscriptStatementReview {
  readonly scope: "manuscript_wording";
  readonly target: { readonly artifactId: string; readonly revisionId: string; readonly draftId: string; readonly blockId: string };
  readonly text: string;
  readonly reason: string;
  readonly group: Extract<ResultsAuthorStatementDecision, { kind: "comparison" }>["group"];
  readonly sources: { readonly old: ResultsSourceRef; readonly new: ResultsSourceRef };
}
export interface ManuscriptBlock {
  readonly id: string;
  readonly kind: ManuscriptBlockKind;
  readonly text: string;
  readonly basis: ManuscriptBasis;
  readonly sourceRefs: readonly MaterialSourceRef[];
  readonly citations: readonly ManuscriptCitation[];
  readonly resultRefs: readonly ResultsSourceRef[];
  /** Exact completed/partial execution projections referenced by bindings. */
  readonly resultSources: readonly ResultsSourceProjection[];
  /** Presentation identity for a verified Results comparison table. */
  readonly resultsPresentation?: OlsComparisonPresentation;
  readonly bindings: readonly ResultsNumericBinding[];
  readonly bindingStatus: ManuscriptBindingStatus;
  readonly updateStatus: ManuscriptUpdateStatus;
  readonly editKind?: ManuscriptEditKind;
  readonly editOrigin?: ManuscriptEditOrigin;
  readonly sourceBlockId?: string;
  /** Exact literature-draft revision from which this row was assembled. */
  readonly literatureMaterialRef?: { readonly artifactId: string; readonly revisionId: string };
  /** Kernel-verified exact citation relocations; absent on blocks without a relocation. */
  readonly citationRemaps?: readonly ManuscriptCitationRemap[];
  /** Frozen manuscript blocks explicitly selected as context for this candidate. */
  readonly derivedFromBlocks?: readonly ManuscriptBlockDependency[];
  /** Exact adopted Brief/design identity; these are plans, never execution facts. */
  readonly planRef?: ManuscriptPlanRef;
  /** Exact adopted Results material revision used to project this block. */
  readonly resultMaterialRef?: { readonly artifactId: string; readonly revisionId: string };
  readonly statementReview?: ManuscriptStatementReview;
  /** Stable identity of an adopted reproduction report; its body remains author/report text. */
  readonly reproductionReportId?: string;
  /** Exact immutable, adopted graph revision represented by this manuscript block. */
  readonly figureRef?: ManuscriptFigureRef;
  /** Manuscript-level caption, alternative text, and author interpretation remain separate from graph data. */
  readonly figureCaption?: string;
  readonly figureAltText?: string;
  readonly figureAuthorExplanation?: string;
  readonly tableTitle?: string;
  readonly modelText?: string;
  readonly authorEvidence?: ManuscriptAuthorEvidence;
}

/** Keep historical author wording and its original references, while making
 * a changed numerical context visible to the author for recalibration. */
export function calibrateOlsComparisonAuthorBlock(block: ManuscriptBlock, affected: readonly { artifactId: string; revisionId: string; sourceId: string }[]): ManuscriptBlock {
  if (block.basis !== "author_claim" && block.editOrigin?.kind !== "author") return block;
  const ref = block.resultMaterialRef;
  if (!ref || !affected.some(item => item.artifactId === ref.artifactId && item.revisionId === ref.revisionId && block.resultSources.some(source => source.sourceId === item.sourceId))) return block;
  return { ...block, bindingStatus: "needs_calibration", updateStatus: "needs_calibration" };
}
export interface ManuscriptSection {
  readonly id: string;
  readonly kind: ManuscriptSectionKind;
  readonly title: string;
  readonly blocks: readonly ManuscriptBlock[];
}
export interface ManuscriptSelection {
  readonly briefVersionId: string | null;
  readonly design: { readonly candidateId: string; readonly draftId: string } | null;
  readonly literature: { readonly artifactId: string; readonly revisionId: string } | null;
  readonly results: { readonly artifactId: string; readonly revisionId: string } | null;
  readonly reproductionReportId: string | null;
  /** Optional W06 evidence; never inserted into the manuscript body automatically. */
  readonly revisionEvidence: readonly { readonly artifactId: string; readonly revisionId: string }[];
}
export interface ManuscriptDocument {
  readonly format: typeof MANUSCRIPT_FORMAT;
  readonly schemaVersion: typeof MANUSCRIPT_SCHEMA;
  readonly projectId: string;
  readonly manuscriptId: string;
  readonly draftId: string;
  readonly parentDraftId: string | null;
  readonly previousDraftId: string | null;
  readonly version: number;
  readonly title: string;
  readonly language: string;
  readonly selection: ManuscriptSelection;
  readonly sections: readonly ManuscriptSection[];
  readonly references: readonly ManuscriptReference[];
  readonly terminology: readonly ManuscriptTerminology[];
  /** Author operation that produced this exact candidate, never inherited by a later draft. */
  readonly authorEdit?: ManuscriptEditRecord;
}

export interface ManuscriptDraftBlockInput {
  readonly id: string;
  readonly sectionId: string;
  readonly heading: string;
  readonly kind: ManuscriptBlockKind;
  readonly basis: ManuscriptBasis;
  readonly text: string;
  readonly blockDigest: string;
  readonly sourceRefs: readonly MaterialSourceRef[];
  readonly resultRefs: readonly ResultsSourceRef[];
  /** Binding identities are frozen for provenance, while numeric values stay out of the agent projection. */
  readonly bindingRefs: readonly { readonly id: string; readonly sourceId: string }[];
  readonly figureRef?: ManuscriptFigureRef;
  readonly figureCaption?: string;
  readonly figureAltText?: string;
  readonly figureAuthorExplanation?: string;
}
export interface ManuscriptDraftConfig {
  readonly manuscriptId: string;
  readonly draftId: string;
  readonly draftVersion: number;
  readonly draftDigest: string;
  readonly blockIds: readonly string[];
  readonly contextBlockIds: readonly string[];
  readonly editKind: ManuscriptEditKind;
  readonly instruction: string;
  readonly selectedSources: readonly MaterialSourceRef[];
  readonly selectedResults: readonly {
    readonly sourceId: string;
    readonly ref: ResultsSourceRef;
    readonly projection: ResultsSourceProjection;
    readonly projectionDigest: string;
  }[];
  /** Exact binding catalog derived by Kernel from selected blocks and selected Results refs. */
  readonly selectedBindings: readonly ResultsNumericBinding[];
  readonly blocks: readonly ManuscriptDraftBlockInput[];
  readonly contextBlocks: readonly ManuscriptDraftBlockInput[];
  readonly designConstraints: ManuscriptDesignConstraints | null;
  readonly confirmed: true;
}
export interface ManuscriptDesignConstraints {
  readonly researchQuestion: string;
  readonly researchObject: string;
  readonly analysisUnit: string;
  readonly proposedClaim: string;
  readonly method: { readonly name: string; readonly rationale: string; readonly conditions: readonly string[] };
  readonly nonGoals: readonly string[];
}
export interface ManuscriptDraftPayload {
  readonly schemaVersion: typeof MANUSCRIPT_SCHEMA;
  readonly kind: "manuscript_draft";
  readonly workflowRevision: number;
  readonly manuscriptId: string;
  readonly draftId: string;
  readonly draftDigest: string;
  readonly blocks: readonly {
    readonly id: string;
    readonly text: string;
    readonly editKind: ManuscriptEditKind;
  }[];
}

function parseEditKind(value: unknown): ManuscriptEditKind {
  if (["expression", "restructure", "interpretation", "analysis_suggestion"].includes(String(value)))
    return value as ManuscriptEditKind;
  return agentFail("invalid_record");
}
function parseBasis(value: unknown): ManuscriptBasis {
  if (["adopted_plan", "executed_fact", "source_fact", "author_claim", "model_candidate", "hypothesis", "reproduction_report", "missing"].includes(String(value)))
    return value as ManuscriptBasis;
  return agentFail("invalid_record");
}
function parseCitationSource(input: unknown): ManuscriptCitationSource {
  const c = kernelRecord(input, ["sourceKey", "start", "end", "quote", "sourceRef", "locator"]);
  kernelText(c.sourceKey, 512); agentInt(c.start); agentInt(c.end); kernelText(c.quote, 16384);
  const sourceRef = parseMaterialSourceRef(c.sourceRef), locator = parseMaterialLocator(c.locator);
  const expected = { ...sourceRef.locator, start: sourceRef.locator.start + c.start, end: sourceRef.locator.start + c.end };
  if (c.end <= c.start || c.end - c.start !== c.quote.length || !c.quote.isWellFormed() || c.end > sourceRef.locator.end - sourceRef.locator.start ||
      kernelHash(locator) !== kernelHash(expected)) agentFail("quote_mismatch");
  return { sourceKey: c.sourceKey, start: c.start, end: c.end, quote: c.quote, sourceRef, locator };
}
export function parseManuscriptCitation(input: unknown): ManuscriptCitation {
  const c = kernelRecord(input, ["sourceKey", "start", "end", "quote", "sourceRef", "locator", "manuscriptLocation", "referenceId", "authorEvidence"]), source = parseCitationSource({ sourceKey: c.sourceKey, start: c.start, end: c.end, quote: c.quote, sourceRef: c.sourceRef, locator: c.locator });
  const ml = kernelRecord(c.manuscriptLocation, ["sectionId", "blockId", "offset"]); agentId(ml.sectionId); agentId(ml.blockId); agentInt(ml.offset);
  if (c.referenceId !== undefined) agentId(c.referenceId);
  const authorEvidence = c.authorEvidence === undefined ? undefined : parseAuthorEvidenceCitation(c.authorEvidence);
  if (authorEvidence && c.referenceId === undefined) agentFail("relation_mismatch");
  return { ...source, ...(c.referenceId !== undefined ? { referenceId: c.referenceId } : {}), ...(authorEvidence ? { authorEvidence } : {}), manuscriptLocation: { sectionId: ml.sectionId, blockId: ml.blockId, offset: ml.offset } };
}
function parseAuthorEvidenceCitation(input: unknown): ManuscriptAuthorEvidenceCitation {
  const v = kernelRecord(input, ["schemaVersion", "sourceType", "matrixRef", "adoptionReceiptId", "rowId", "rowDigest", "excerptKey", "linkId", "providedScope", "materialPart", "providedCoverage", "relationReason", "confirmationReason", "gaps"]);
  if (v.schemaVersion !== "1.0.0" || v.sourceType !== "local_author") agentFail("invalid_record");
  const ref = kernelRecord(v.matrixRef, ["artifactId", "revisionId"]);
  kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_"); kernelId(v.adoptionReceiptId, "rrcp_");
  agentId(v.rowId); agentId(v.linkId); kernelSha(v.rowDigest); kernelSha(v.excerptKey);
  kernelText(v.providedScope, 1024, true); kernelText(v.materialPart, 256); kernelText(v.providedCoverage, 256);
  kernelText(v.relationReason, 8192); kernelText(v.confirmationReason, 2048);
  if (!Array.isArray(v.gaps) || v.gaps.length > 128) agentFail("invalid_record");
  v.gaps.forEach(gap => { kernelText(gap, 2048, true); });
  return { ...v, matrixRef: { artifactId: ref.artifactId, revisionId: ref.revisionId } } as unknown as ManuscriptAuthorEvidenceCitation;
}
function parseAuthorEvidence(input: unknown): ManuscriptAuthorEvidence {
  const v = kernelRecord(input, ["schemaVersion", "textKind", "relationReason", "boundTextDigest", "boundDraftId", "supportStatus"]);
  if (v.schemaVersion !== "1.0.0" || !["paraphrase", "synthesis", "hypothesis", "evidence_gap"].includes(String(v.textKind)) || !["unverified", "needs_review"].includes(String(v.supportStatus))) agentFail("invalid_record");
  kernelText(v.relationReason, 8192); kernelSha(v.boundTextDigest); agentId(v.boundDraftId);
  return v as unknown as ManuscriptAuthorEvidence;
}
export function parseManuscriptReference(input: unknown): ManuscriptReference {
  const r = kernelRecord(input, ["id", "sourceRef", "sourceName", "title", "authors", "year", "doi", "missingFields", "bibliographyBinding", "bibliographyProjection", "reviewMaterialRef", "accessScope"]);
  agentId(r.id); const sourceRef = parseMaterialSourceRef(r.sourceRef); kernelText(r.sourceName, 512);
  if (r.title !== null) kernelText(r.title, 2048);
  if (!Array.isArray(r.authors) || r.authors.length > 128 || !Array.isArray(r.missingFields) || r.missingFields.length > 4) agentFail("invalid_record");
  r.authors.forEach((author) => { kernelText(author, 512); });
  if (r.year !== null && (!Number.isSafeInteger(r.year) || Number(r.year) < 1000 || Number(r.year) > 9999)) agentFail("invalid_record");
  if (r.doi !== null) kernelText(r.doi, 512);
  if (r.missingFields.some((field) => !["author", "year", "doi", "title"].includes(String(field))) || new Set(r.missingFields).size !== r.missingFields.length) agentFail("invalid_record");
  let bibliographyBinding: BibliographyBinding | undefined, bibliographyProjection: BibliographyManuscriptProjection | undefined;
  if (r.bibliographyBinding !== undefined || r.bibliographyProjection !== undefined) {
    if (r.bibliographyBinding === undefined || r.bibliographyProjection === undefined) agentFail("invalid_record");
    const b = kernelRecord(r.bibliographyBinding, ["schemaVersion", "artifactId", "revisionId", "adoptionReceiptId", "entryId", "entryDigest", "projectionVersion", "confirmationReason"]);
    if (b.schemaVersion !== "1.0.0" || b.projectionVersion !== "1.0.0") agentFail("invalid_record");
    kernelId(b.artifactId, "rart_"); kernelId(b.revisionId, "rrev_"); kernelId(b.adoptionReceiptId, "rrcp_");
    kernelText(b.entryId, 160); kernelText(b.entryDigest, 64); kernelText(b.confirmationReason, 2048);
    if (!/^[a-f0-9]{64}$/u.test(b.entryDigest) || !b.confirmationReason.trim()) agentFail("invalid_record");
    const p = kernelRecord(r.bibliographyProjection, ["schemaVersion", "citekey", "entryType", "format", "authors", "date", "year", "title", "doi", "containerTitle", "publisher", "volume", "issue", "page", "url", "rawFields", "unsupportedFields"]);
    if (p.schemaVersion !== "1.0.0" || !["bibtex", "ris", "csl-json"].includes(String(p.format)) || !Array.isArray(p.authors) || p.authors.length > 128 || !Array.isArray(p.unsupportedFields) || p.unsupportedFields.length > 256) agentFail("invalid_record");
    kernelText(p.citekey, 256); kernelText(p.entryType, 64);
    for (const author of p.authors) kernelText(author, 512);
    for (const key of ["date", "title", "doi", "containerTitle", "publisher", "volume", "issue", "page", "url"]) if (p[key] !== null) kernelText(p[key], key === "title" ? 2048 : 4096);
    if (p.year !== null && (!Number.isSafeInteger(p.year) || Number(p.year) < 1000 || Number(p.year) > 9999)) agentFail("invalid_record");
    p.unsupportedFields.forEach((field) => { kernelText(field, 256); });
    if (new Set(p.unsupportedFields).size !== p.unsupportedFields.length || !p.rawFields || typeof p.rawFields !== "object" || Array.isArray(p.rawFields) || Buffer.byteLength(kernelCanonicalJson(p.rawFields)) > 2_097_152) agentFail("invalid_record");
    const projected = { schemaVersion: "1.0.0" as const, citekey: p.citekey, entryType: p.entryType, format: p.format as BibliographyFormat,
      authors: p.authors as string[], date: p.date as string | null, year: p.year as number | null, title: p.title as string | null,
      doi: p.doi as string | null, containerTitle: p.containerTitle as string | null, publisher: p.publisher as string | null,
      volume: p.volume as string | null, issue: p.issue as string | null, page: p.page as string | null, url: p.url as string | null,
      rawFields: p.rawFields as Record<string, import("./records.js").KernelJson>, unsupportedFields: p.unsupportedFields as string[] };
    bibliographyBinding = { schemaVersion: "1.0.0", artifactId: b.artifactId, revisionId: b.revisionId, adoptionReceiptId: b.adoptionReceiptId,
      entryId: b.entryId, entryDigest: b.entryDigest, projectionVersion: "1.0.0", confirmationReason: b.confirmationReason };
    bibliographyProjection = projected;
    if (kernelHash({ authors: r.authors, year: r.year, title: r.title, doi: r.doi }) !== kernelHash({ authors: projected.authors, year: projected.year, title: projected.title, doi: projected.doi })) agentFail("relation_mismatch");
  }
  const missing = [r.authors.length ? null : "author", r.year === null ? "year" : null, r.doi === null ? "doi" : null, r.title === null ? "title" : null].filter(Boolean);
  if (kernelHash(missing) !== kernelHash(r.missingFields)) agentFail("invalid_record");
  let accessScope: ManuscriptReference["accessScope"];
  let reviewMaterialRef: ManuscriptReference["reviewMaterialRef"];
  if (r.reviewMaterialRef !== undefined) { const ref = kernelRecord(r.reviewMaterialRef, ["artifactId", "revisionId"]); kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_"); reviewMaterialRef = { artifactId: ref.artifactId, revisionId: ref.revisionId }; }
  if (r.accessScope !== undefined) {
    const scope = kernelRecord(r.accessScope, ["providedScope", "readState", "readCharacters", "suppliedCharacters", "gaps"]);
    if (!(scope.providedScope === null || typeof scope.providedScope === "string") || !["unread", "partial", "complete", "unknown"].includes(String(scope.readState)) || !Array.isArray(scope.gaps) || scope.gaps.length > 128) agentFail("invalid_record");
    if (scope.providedScope !== null) kernelText(scope.providedScope, 1024, true);
    for (const key of ["readCharacters", "suppliedCharacters"]) if (scope[key] !== null && (!Number.isSafeInteger(scope[key]) || Number(scope[key]) < 0)) agentFail("invalid_record");
    scope.gaps.forEach((gap) => { kernelText(gap, 2048, true); });
    accessScope = { providedScope: scope.providedScope, readState: scope.readState as NonNullable<ManuscriptReference["accessScope"]>["readState"], readCharacters: scope.readCharacters as number | null, suppliedCharacters: scope.suppliedCharacters as number | null, gaps: scope.gaps as string[] };
  }
  if (!bibliographyBinding && (r.title !== null || r.authors.length || r.year !== null || r.doi !== null)) agentFail("relation_mismatch");
  return { id: r.id, sourceRef, sourceName: r.sourceName, title: r.title, authors: r.authors as string[], year: r.year as number | null, doi: r.doi, missingFields: r.missingFields as ManuscriptReference["missingFields"], ...(bibliographyBinding ? { bibliographyBinding, bibliographyProjection } : {}), ...(reviewMaterialRef ? { reviewMaterialRef } : {}), ...(accessScope ? { accessScope } : {}) };
}
function parseTerminology(input: unknown): ManuscriptTerminology {
  const t = kernelRecord(input, ["term", "preferred", "notes"]); kernelText(t.term, 256); kernelText(t.preferred, 256); kernelText(t.notes, 1024, true); return t as unknown as ManuscriptTerminology;
}
export function manuscriptReferenceId(refInput: MaterialSourceRef) {
  const ref = parseMaterialSourceRef(refInput);
  return `mref_${kernelHash({ artifactId: ref.artifactId, revisionId: ref.revisionId }).slice(0, 24)}`;
}
/** Historical references intentionally retain their original material identity. */
export function manuscriptCitationReferenceId(citation: Pick<ManuscriptCitation, "referenceId" | "sourceRef">) {
  return citation.referenceId ?? manuscriptReferenceId(citation.sourceRef);
}
export function manuscriptBibliographyReferenceId(binding: BibliographyBinding) {
  return `mref_${kernelHash({ artifactId: binding.artifactId, revisionId: binding.revisionId, entryId: binding.entryId, entryDigest: binding.entryDigest }).slice(0, 24)}`;
}
function parseBinding(input: unknown): ResultsNumericBinding {
  const b = kernelRecord(input, ["id", "sourceId", "fieldPath", "metric", "group", "groupKind", "contrast", "modelId", "termId", "rawValue", "displayValue", "displayRule", "denominator", "sampleDefinition", "variable", "meaning", "unit", "methodConditions", "observationUnit", "sampleUnit", "undefinedReason"]);
  agentId(b.id); agentId(b.sourceId); kernelText(b.fieldPath, 512);
  if (!(RESULTS_METRICS as readonly unknown[]).includes(b.metric) ||
      (b.group !== null && typeof b.group !== "string") ||
      (b.rawValue !== null && (typeof b.rawValue !== "number" || !Number.isFinite(b.rawValue))) ||
      (b.displayValue !== null && typeof b.displayValue !== "string") ||
      !["integer", "decimal-2", "scientific", "log10", "unknown"].includes(String(b.displayRule)) ||
      (b.unit !== null && typeof b.unit !== "string"))
    agentFail("invalid_record");
  if (b.group !== null) kernelText(b.group, 1024);
  if (b.groupKind !== undefined && (b.groupKind !== "missing" || b.group !== null)) agentFail("invalid_record");
  if (b.displayValue !== null) kernelText(b.displayValue, 128, true);
  if (b.variable !== null) kernelText(b.variable, 512);
  if (b.meaning !== null) kernelText(b.meaning, 2048);
  if (b.unit !== null) kernelText(b.unit, 512);
  for (const key of ["observationUnit", "sampleUnit"]) if (b[key] !== undefined && b[key] !== null) kernelText(b[key], 128);
  if (b.undefinedReason !== undefined && b.undefinedReason !== null && (typeof b.undefinedReason !== "string" || !["no_valid_values", "requires_at_least_two_values", "insufficient_sample", "both_zero_variance", "numerical_failure", "constant_predictor", "rank_deficient", "ill_conditioned", "non_finite_input", "insufficient_residual_degrees_of_freedom", "perfect_fit", "near_unit_leverage", "zero_standard_error", "t_out_of_range", "interval_unrepresentable", "constant_outcome", "not_estimable", "probability_underflow", "representation_unavailable"].includes(b.undefinedReason))) agentFail("invalid_record");
  kernelText(b.sampleDefinition, 4096);
  if (b.denominator !== null) {
    const d = kernelRecord(b.denominator, ["metric", "value"]);
    if (!(RESULTS_METRICS as readonly unknown[]).includes(d.metric)) agentFail("invalid_record");
    agentInt(d.value, ANALYSIS_LIMITS.maxRows);
  }
  const conditions = kernelRecord(b.methodConditions, ["methodId", "methodVersion", "missing", "duplicates"]);
  kernelText(conditions.methodId, 256); kernelText(conditions.methodVersion, 32);
  if (!["exclude_value_keep_record", "complete_cases"].includes(String(conditions.missing)) || !["subject_group_value_keep_first", "keep_all"].includes(String(conditions.duplicates))) agentFail("invalid_record");
  const welch = conditions.methodId === "welch-two-sample";
  const ols = conditions.methodId === "ols-hc3";
  if (welch && (conditions.methodVersion !== "1.0.0" || conditions.duplicates !== "keep_all")) agentFail("invalid_record");
  if (ols) {
    if (conditions.methodVersion !== "1.0.0" || conditions.duplicates !== "keep_all" || conditions.missing !== "complete_cases" || typeof b.modelId !== "string" || !/^olsmodel_[a-f0-9]{32}$/.test(b.modelId) || b.group !== null || b.groupKind !== undefined || b.contrast !== undefined) agentFail("invalid_record");
    const termMetric = ["coefficient", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"].includes(String(b.metric));
    if (termMetric) { kernelText(b.termId, 512); if (b.termId !== "intercept" && !b.termId.startsWith("field:")) agentFail("invalid_record"); }
    else if (b.termId !== undefined) agentFail("invalid_record");
    if (b.displayRule === "log10" && (b.metric !== "pTwoSided" || b.rawValue !== null || b.undefinedReason !== "probability_underflow")) agentFail("invalid_record");
  } else if (b.modelId !== undefined || b.termId !== undefined || b.displayRule === "log10" || conditions.missing !== "exclude_value_keep_record") agentFail("invalid_record");
  if (!welch && !ols && conditions.methodVersion === "1.0.0" && ["observationUnit", "sampleUnit", "undefinedReason", "groupKind", "contrast"].some((key) => b[key] !== undefined)) agentFail("invalid_record");
  if ((welch || ols || conditions.methodVersion === "2.0.0") && (b.observationUnit === undefined || b.sampleUnit === undefined || b.undefinedReason === undefined)) agentFail("invalid_record");
  const contrastMetric = ["meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"].includes(String(b.metric));
  if (!ols && (contrastMetric !== (b.contrast !== undefined) || contrastMetric && !welch)) agentFail("invalid_record");
  if (b.contrast !== undefined) {
    const contrast = kernelRecord(b.contrast, ["referenceGroup", "comparisonGroup"]);
    kernelText(contrast.referenceGroup, 512); kernelText(contrast.comparisonGroup, 512);
    if (contrast.referenceGroup === contrast.comparisonGroup || b.group !== null || b.groupKind !== undefined) agentFail("invalid_record");
  }
  return b as unknown as ResultsNumericBinding;
}
function parseEditOrigin(input: unknown): ManuscriptEditOrigin {
  const e = kernelRecord(input, ["kind", "runId", "candidateId", "baseDraftId", "baseBlockDigest"]);
  if (e.kind !== "author" && e.kind !== "model_candidate") agentFail("invalid_record");
  if (e.runId !== null) agentId(e.runId); if (e.candidateId !== null) agentId(e.candidateId);
  if ((e.kind === "author" && (e.runId !== null || e.candidateId !== null)) || (e.kind === "model_candidate" && (e.runId === null || e.candidateId === null))) agentFail("invalid_record");
  agentId(e.baseDraftId); kernelSha(e.baseBlockDigest);
  return e as unknown as ManuscriptEditOrigin;
}
function parsePlanRef(input: unknown): ManuscriptPlanRef {
  const r = kernelRecord(input, ["kind", "versionId", "candidateId", "draftId"]);
  if (r.kind === "brief") { agentId(r.versionId); if (r.candidateId !== undefined || r.draftId !== undefined) agentFail("invalid_record"); return { kind: "brief", versionId: r.versionId }; }
  if (r.kind === "design") { agentId(r.candidateId); agentId(r.draftId); if (r.versionId !== undefined) agentFail("invalid_record"); return { kind: "design", candidateId: r.candidateId, draftId: r.draftId }; }
  return agentFail("invalid_record");
}
export function parseManuscriptStatementReview(input: unknown): ManuscriptStatementReview {
  const value = kernelRecord(input, ["scope", "target", "text", "reason", "group", "sources"]);
  if (value.scope !== "manuscript_wording") agentFail("invalid_record");
  kernelText(value.text, 2_097_152);
  kernelText(value.reason, 4096);
  const target = kernelRecord(value.target, ["artifactId", "revisionId", "draftId", "blockId"]);
  kernelId(target.artifactId, "rart_");
  kernelId(target.revisionId, "rrev_");
  agentId(target.draftId);
  agentId(target.blockId);
  const group = kernelRecord(value.group, ["kind", "group"]);
  const identity = group.kind === "missing" && group.group === null ? { kind: "missing" as const, group: null }
    : group.kind === "group" && typeof group.group === "string" && group.group.length > 0 && group.group.length <= 512
      ? { kind: "group" as const, group: group.group } : agentFail("invalid_record");
  const sources = kernelRecord(value.sources, ["old", "new"]);
  return {
    scope: value.scope,
    target: { artifactId: target.artifactId, revisionId: target.revisionId, draftId: target.draftId, blockId: target.blockId },
    text: value.text, reason: value.reason, group: identity,
    sources: { old: parseResultsSourceRef(sources.old), new: parseResultsSourceRef(sources.new) },
  };
}
function parseBlock(input: unknown): ManuscriptBlock {
  const b = kernelRecord(input, ["id", "kind", "text", "basis", "sourceRefs", "citations", "resultRefs", "resultSources", "resultsPresentation", "bindings", "bindingStatus", "updateStatus", "editKind", "editOrigin", "sourceBlockId", "planRef", "literatureMaterialRef", "citationRemaps", "derivedFromBlocks", "resultMaterialRef", "statementReview", "reproductionReportId", "figureRef", "figureCaption", "figureAltText", "figureAuthorExplanation", "tableTitle", "modelText", "authorEvidence"]);
  agentId(b.id); kernelText(b.kind, 64);
  if (!(MANUSCRIPT_BLOCK_KINDS as readonly string[]).includes(b.kind)) agentFail("invalid_record");
  kernelText(b.text, 2_097_152, true); const basis = parseBasis(b.basis);
  if (!Array.isArray(b.sourceRefs) || b.sourceRefs.length > 128 || !Array.isArray(b.citations) || b.citations.length > 512 || !Array.isArray(b.resultRefs) || b.resultRefs.length > 128 || !Array.isArray(b.resultSources) || b.resultSources.length > 128 || !Array.isArray(b.bindings) || b.bindings.length > 2048) agentFail("invalid_record");
  const sourceRefs = b.sourceRefs.map(parseMaterialSourceRef), citations = b.citations.map(parseManuscriptCitation), resultRefs = b.resultRefs.map(parseResultsSourceRef), resultSources = b.resultSources.map(parseResultsSourceProjection), bindings = b.bindings.map(parseBinding);
  if (basis === "source_fact" && !sourceRefs.length && !citations.length && !resultRefs.length && !resultSources.length) agentFail("source_missing");
  if (!["verified", "needs_calibration", "unverified"].includes(String(b.bindingStatus)) || !["current", "review_required", "needs_calibration", "missing"].includes(String(b.updateStatus))) agentFail("invalid_record");
  if (resultSources.some((source) => !resultRefs.some((ref) => kernelHash(ref) === kernelHash(source.ref))) ||
      bindings.some((binding) => !resultSources.some((source) => source.sourceId === binding.sourceId))) agentFail("relation_mismatch");
  if (b.editKind !== undefined) parseEditKind(b.editKind);
  if (b.editOrigin !== undefined) parseEditOrigin(b.editOrigin);
  if (b.sourceBlockId !== undefined) agentId(b.sourceBlockId);
  const planRef = b.planRef !== undefined ? parsePlanRef(b.planRef) : undefined;
  let literatureMaterialRef: ManuscriptBlock["literatureMaterialRef"];
  if (b.literatureMaterialRef !== undefined) { const ref = kernelRecord(b.literatureMaterialRef, ["artifactId", "revisionId"]); kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_"); literatureMaterialRef = { artifactId: ref.artifactId, revisionId: ref.revisionId }; }
  let citationRemaps: ManuscriptBlock["citationRemaps"];
  if (b.citationRemaps !== undefined) {
    if (!Array.isArray(b.citationRemaps) || b.citationRemaps.length === 0 || b.citationRemaps.length > 512) agentFail("invalid_record");
    citationRemaps = b.citationRemaps.map((raw) => { const remap = kernelRecord(raw, ["from", "to"]); return { from: parseCitationSource(remap.from), to: parseCitationSource(remap.to) }; });
    if (new Set(citationRemaps.map((remap) => kernelHash(remap.from))).size !== citationRemaps.length) agentFail("invalid_record");
  }
  let derivedFromBlocks: ManuscriptBlock["derivedFromBlocks"];
  if (b.derivedFromBlocks !== undefined) {
    if (!Array.isArray(b.derivedFromBlocks) || b.derivedFromBlocks.length > 256) agentFail("invalid_record");
    derivedFromBlocks = b.derivedFromBlocks.map((raw) => { const dependency = kernelRecord(raw, ["draftId", "blockId", "blockDigest"]); agentId(dependency.draftId); agentId(dependency.blockId); kernelSha(dependency.blockDigest); return { draftId: dependency.draftId, blockId: dependency.blockId, blockDigest: dependency.blockDigest }; });
    if (new Set(derivedFromBlocks.map((dependency) => `${dependency.draftId}:${dependency.blockId}`)).size !== derivedFromBlocks.length) agentFail("invalid_record");
  }
  let resultMaterialRef: ManuscriptBlock["resultMaterialRef"];
  if (b.resultMaterialRef !== undefined) { const ref = kernelRecord(b.resultMaterialRef, ["artifactId", "revisionId"]); kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_"); resultMaterialRef = { artifactId: ref.artifactId, revisionId: ref.revisionId }; }
  const statementReview = b.statementReview === undefined ? undefined : parseManuscriptStatementReview(b.statementReview);
  if (statementReview && (basis !== "author_claim" || b.kind !== "prose" || bindings.length || !resultMaterialRef ||
    statementReview.target.blockId !== b.id || resultRefs.length !== 2 ||
    kernelHash(statementReview.sources.old) === kernelHash(statementReview.sources.new) ||
    [statementReview.sources.old, statementReview.sources.new].some(source => !resultRefs.some(ref => kernelHash(ref) === kernelHash(source))))) agentFail("relation_mismatch");
  let resultsPresentation: ManuscriptBlock["resultsPresentation"];
  if (b.resultsPresentation !== undefined) {
    const presentation = kernelRecord(b.resultsPresentation, ["type", "version", "columns"]);
    if (presentation.type !== "ols-model-comparison" || presentation.version !== "1.0.0" || b.kind !== "table" || b.sourceBlockId !== "results-table" || !resultMaterialRef || resultRefs.length !== 2 || resultSources.length !== 2 || resultSources.some(source => source.method.id !== "ols-hc3") || !Array.isArray(presentation.columns) || presentation.columns.length !== 2) agentFail("result_unproven");
    const columns = presentation.columns.map(raw => {
      const column = kernelRecord(raw, ["label", "sourceId", "modelId"]);
      kernelText(column.label, 256); if (!column.label.trim()) agentFail("invalid_record");
      const source = resultSources.find(item => item.sourceId === column.sourceId) ?? agentFail("result_unproven");
      if (column.modelId !== resultsOlsModelId(source)) agentFail("result_unproven");
      return { label: column.label, sourceId: source.sourceId, modelId: column.modelId };
    }) as OlsComparisonPresentation["columns"];
    if (columns[0].sourceId === columns[1].sourceId) agentFail("result_unproven");
    resultsPresentation = { type: "ols-model-comparison", version: "1.0.0", columns };
  }
  let figureRef: ManuscriptFigureRef | undefined;
  if (b.figureRef !== undefined) { const ref = kernelRecord(b.figureRef, ["artifactId", "revisionId"]); kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_"); figureRef = { artifactId: ref.artifactId, revisionId: ref.revisionId }; }
  let figureFields: Pick<ManuscriptBlock, "figureRef" | "figureCaption" | "figureAltText" | "figureAuthorExplanation"> | undefined;
  if (b.kind === "figure") {
    if (!figureRef || typeof b.figureCaption !== "string" || typeof b.figureAltText !== "string" || typeof b.figureAuthorExplanation !== "string") agentFail("invalid_record");
    kernelText(b.figureCaption, 4096, true); kernelText(b.figureAltText, 4096); kernelText(b.figureAuthorExplanation, 8192, true);
    if (basis !== "executed_fact" || !resultRefs.length || !resultSources.length || !bindings.length || sourceRefs.length || citations.length || b.sourceBlockId !== undefined || b.resultMaterialRef !== undefined || b.literatureMaterialRef !== undefined || planRef !== undefined || citationRemaps !== undefined || derivedFromBlocks !== undefined || b.modelText !== undefined || b.reproductionReportId !== undefined) agentFail("result_unproven");
    figureFields = { figureRef, figureCaption: b.figureCaption, figureAltText: b.figureAltText, figureAuthorExplanation: b.figureAuthorExplanation };
  } else if (figureRef || b.figureCaption !== undefined || b.figureAltText !== undefined || b.figureAuthorExplanation !== undefined) agentFail("relation_mismatch");
  if (b.tableTitle !== undefined) {
    if (b.kind !== "table") agentFail("relation_mismatch");
    kernelText(b.tableTitle, 4096, true);
  }
  if (b.reproductionReportId !== undefined) agentId(b.reproductionReportId);
  if (b.modelText !== undefined) kernelText(b.modelText, 2_097_152, true);
  const authorEvidence = b.authorEvidence === undefined ? undefined : parseAuthorEvidence(b.authorEvidence);
  if (authorEvidence && (!["author_claim", "hypothesis"].includes(basis) || b.modelText !== undefined || b.editOrigin && parseEditOrigin(b.editOrigin).kind !== "author" || !citations.some(citation => citation.authorEvidence) || b.bindingStatus === "verified")) agentFail("relation_mismatch");
  if (citations.some(citation => citation.authorEvidence) && !authorEvidence) agentFail("relation_mismatch");
  if (b.kind === "results" && (!resultRefs.length || !resultSources.length || !bindings.length)) agentFail("result_unproven");
  if (basis === "reproduction_report" && (b.kind !== "reproduction" || b.reproductionReportId === undefined)) agentFail("relation_mismatch");
  if (b.basis === "missing" && (sourceRefs.length || citations.length || resultRefs.length || resultSources.length || bindings.length)) agentFail("invalid_record");
  return { id: b.id, kind: b.kind as ManuscriptBlockKind, text: b.text, basis, sourceRefs, citations, resultRefs, resultSources, bindings, bindingStatus: b.bindingStatus as ManuscriptBindingStatus, updateStatus: b.updateStatus as ManuscriptUpdateStatus,
    ...(authorEvidence ? { authorEvidence } : {}), ...(b.tableTitle !== undefined ? { tableTitle: b.tableTitle } : {}),
    ...(statementReview ? { statementReview } : {}),
    ...(b.editKind !== undefined ? { editKind: b.editKind as ManuscriptEditKind } : {}), ...(b.editOrigin !== undefined ? { editOrigin: parseEditOrigin(b.editOrigin) } : {}), ...(b.sourceBlockId !== undefined ? { sourceBlockId: b.sourceBlockId } : {}), ...(planRef ? { planRef } : {}), ...(literatureMaterialRef ? { literatureMaterialRef } : {}), ...(citationRemaps ? { citationRemaps } : {}), ...(derivedFromBlocks ? { derivedFromBlocks } : {}), ...(resultMaterialRef ? { resultMaterialRef } : {}), ...(resultsPresentation ? { resultsPresentation } : {}), ...(b.reproductionReportId !== undefined ? { reproductionReportId: b.reproductionReportId } : {}), ...figureFields, ...(b.modelText !== undefined ? { modelText: b.modelText } : {}) };
}
function parseSection(input: unknown): ManuscriptSection {
  const s = kernelRecord(input, ["id", "kind", "title", "blocks"]);
  agentId(s.id); kernelText(s.kind, 64);
  if (!(MANUSCRIPT_SECTION_KINDS as readonly string[]).includes(s.kind)) agentFail("invalid_record");
  kernelText(s.title, 512); if (!Array.isArray(s.blocks) || s.blocks.length > 512) agentFail("invalid_record");
  const blocks = s.blocks.map(parseBlock); if (new Set(blocks.map((block) => block.id)).size !== blocks.length) agentFail("invalid_record");
  return { id: s.id, kind: s.kind as ManuscriptSectionKind, title: s.title, blocks };
}
export function parseManuscriptSelection(input: unknown): ManuscriptSelection {
  const s = kernelRecord(input, ["briefVersionId", "design", "literature", "results", "reproductionReportId", "revisionEvidence"]);
  if (s.briefVersionId !== null) agentId(s.briefVersionId);
  const design = s.design === null ? null : (() => { const d = kernelRecord(s.design, ["candidateId", "draftId"]); agentId(d.candidateId); agentId(d.draftId); return { candidateId: d.candidateId, draftId: d.draftId }; })();
  const literature = s.literature === null ? null : (() => { const l = kernelRecord(s.literature, ["artifactId", "revisionId"]); kernelId(l.artifactId, "rart_"); kernelId(l.revisionId, "rrev_"); return { artifactId: l.artifactId, revisionId: l.revisionId }; })();
  const results = s.results === null ? null : (() => { const r = kernelRecord(s.results, ["artifactId", "revisionId"]); kernelId(r.artifactId, "rart_"); kernelId(r.revisionId, "rrev_"); return { artifactId: r.artifactId, revisionId: r.revisionId }; })();
  if (s.reproductionReportId !== null) agentId(s.reproductionReportId);
  const revisionEvidence = s.revisionEvidence === undefined ? [] : s.revisionEvidence;
  if (!Array.isArray(revisionEvidence) || revisionEvidence.length > 128) agentFail("invalid_record");
  const parsedRevisionEvidence = revisionEvidence.map((raw) => { const ref = kernelRecord(raw, ["artifactId", "revisionId"]); kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_"); return { artifactId: ref.artifactId, revisionId: ref.revisionId }; });
  if (new Set(parsedRevisionEvidence.map((ref) => `${ref.artifactId}:${ref.revisionId}`)).size !== parsedRevisionEvidence.length) agentFail("invalid_record");
  return { briefVersionId: s.briefVersionId, design, literature, results, reproductionReportId: s.reproductionReportId, revisionEvidence: parsedRevisionEvidence };
}
export function parseManuscriptDocument(input: unknown, projectId?: string): ManuscriptDocument {
  const d = kernelRecord(input, ["format", "schemaVersion", "projectId", "manuscriptId", "draftId", "parentDraftId", "previousDraftId", "version", "title", "language", "selection", "sections", "references", "terminology", "authorEdit"]);
  if (d.format !== MANUSCRIPT_FORMAT || d.schemaVersion !== MANUSCRIPT_SCHEMA) throw new KernelFault("invalid_record");
  kernelId(d.projectId, "rprj_"); if (projectId !== undefined && d.projectId !== projectId) throw new KernelFault("relation_mismatch");
  kernelId(d.manuscriptId, "rman_"); agentId(d.draftId);
  if (d.parentDraftId !== null) agentId(d.parentDraftId); if (d.previousDraftId !== null) agentId(d.previousDraftId);
  kernelInteger(d.version, 0); kernelText(d.title, 1024); kernelText(d.language, 32);
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(d.language)) throw new KernelFault("invalid_record");
  if (!Array.isArray(d.sections) || d.sections.length > 128 || !Array.isArray(d.references) || d.references.length > 4096 || !Array.isArray(d.terminology) || d.terminology.length > 128) throw new KernelFault("invalid_record");
  const selection = parseManuscriptSelection(d.selection), sections = d.sections.map(parseSection);
  if (new Set(sections.map((section) => section.id)).size !== sections.length || new Set(sections.flatMap((section) => section.blocks.map((block) => block.id))).size !== sections.reduce((n, section) => n + section.blocks.length, 0)) throw new KernelFault("invalid_record");
  const references = d.references.map(parseManuscriptReference), terminology = d.terminology.map(parseTerminology);
  if (new Set(references.map((reference) => reference.id)).size !== references.length || new Set(terminology.map((item) => item.term)).size !== terminology.length) throw new KernelFault("invalid_record");
  const refById = new Map(references.map((reference) => [reference.id, reference]));
  for (const section of sections) for (const block of section.blocks) {
    // A document may intentionally retain blocks from an older adopted plan
    // while another selected block has been refreshed. Each block's exact
    // planRef is authoritative; selection is only the current source choice.
    if (block.basis === "adopted_plan" && !block.planRef) throw new KernelFault("relation_mismatch");
    if (block.basis === "executed_fact" && !block.resultRefs.length) agentFail("result_unproven");
    for (const citation of block.citations) {
      if (citation.manuscriptLocation.sectionId !== section.id || citation.manuscriptLocation.blockId !== block.id || citation.manuscriptLocation.offset > block.text.length) throw new KernelFault("relation_mismatch");
      const reference = refById.get(manuscriptCitationReferenceId(citation));
      if (!reference || (citation.referenceId ? !reference.bibliographyBinding || reference.id !== manuscriptBibliographyReferenceId(reference.bibliographyBinding) : reference.sourceRef.artifactId !== citation.sourceRef.artifactId || reference.sourceRef.revisionId !== citation.sourceRef.revisionId)) throw new KernelFault("relation_mismatch");
    }
  }
  const authorEdit = d.authorEdit === undefined ? undefined : parseManuscriptEditRecord(d.authorEdit, d.parentDraftId,
    new Map(sections.flatMap(section => section.blocks.map(block => [block.id, block.text] as const))));
  if (authorEdit && d.previousDraftId !== d.parentDraftId) agentFail("relation_mismatch");
  return freezeKernel({ format: MANUSCRIPT_FORMAT, schemaVersion: MANUSCRIPT_SCHEMA, projectId: d.projectId, manuscriptId: d.manuscriptId, draftId: d.draftId, parentDraftId: d.parentDraftId, previousDraftId: d.previousDraftId, version: d.version, title: d.title, language: d.language, selection, sections, references, terminology, ...(authorEdit ? { authorEdit } : {}) });
}

function sourceProjectionRef(value: unknown): ResultsSourceRef { return parseResultsSourceRef(value); }
function uniqBindings<T extends { readonly id: string }>(values: readonly T[]): T[] {
  const found = new Map<string, T>();
  for (const value of values) {
    const prior = found.get(value.id);
    if (prior && kernelHash(prior) !== kernelHash(value)) agentFail("result_unproven");
    found.set(value.id, value);
  }
  return [...found.values()];
}
export function manuscriptDraftDigest(input: Omit<ManuscriptDraftConfig, "draftDigest" | "confirmed"> | ManuscriptDraftConfig) {
  const { manuscriptId, draftId, draftVersion, blockIds, contextBlockIds, editKind, instruction, selectedSources, selectedResults, selectedBindings, blocks, contextBlocks, designConstraints } = input;
  return kernelHash({ manuscriptId, draftId, draftVersion, blockIds, contextBlockIds, editKind, instruction, selectedSources, selectedResults, selectedBindings, blocks, contextBlocks, designConstraints });
}
export function manuscriptBlockDigest(input: Pick<ManuscriptDraftBlockInput, "id" | "sectionId" | "heading" | "kind" | "basis" | "text" | "sourceRefs" | "resultRefs" | "bindingRefs" | "figureRef" | "figureCaption" | "figureAltText" | "figureAuthorExplanation">) { return kernelHash(input); }
export function parseManuscriptDraftConfig(input: unknown): ManuscriptDraftConfig {
  const c = kernelRecord(input, ["manuscriptId", "draftId", "draftVersion", "draftDigest", "blockIds", "contextBlockIds", "editKind", "instruction", "selectedSources", "selectedResults", "selectedBindings", "blocks", "contextBlocks", "designConstraints", "confirmed"]);
  kernelId(c.manuscriptId, "rman_"); agentId(c.draftId); agentInt(c.draftVersion); kernelSha(c.draftDigest);
  const editKind = parseEditKind(c.editKind); kernelText(c.instruction, 8192); if (c.confirmed !== true) agentFail("authority_required");
  if (!Array.isArray(c.blockIds) || !c.blockIds.length || c.blockIds.length > 128 || !Array.isArray(c.contextBlockIds) || c.contextBlockIds.length > 256 || !Array.isArray(c.blocks) || c.blocks.length !== c.blockIds.length || !Array.isArray(c.contextBlocks) || c.contextBlocks.length !== c.contextBlockIds.length || !Array.isArray(c.selectedSources) || c.selectedSources.length > 128 || !Array.isArray(c.selectedResults) || c.selectedResults.length > 128) agentFail("invalid_record");
  const blockIds = c.blockIds.map((id) => { agentId(id); return id; });
  const contextBlockIds = c.contextBlockIds.map((id) => { agentId(id); return id; });
  const parseInputBlock = (raw: unknown) => {
    const b = kernelRecord(raw, ["id", "sectionId", "heading", "kind", "basis", "text", "blockDigest", "sourceRefs", "resultRefs", "bindingRefs", "figureRef", "figureCaption", "figureAltText", "figureAuthorExplanation"]);
    agentId(b.id); agentId(b.sectionId); kernelText(b.heading, 512); kernelText(b.text, 2_097_152, true); kernelSha(b.blockDigest);
    if (!(MANUSCRIPT_BLOCK_KINDS as readonly string[]).includes(String(b.kind))) agentFail("invalid_record");
    const basis = parseBasis(b.basis);
    if (!Array.isArray(b.sourceRefs) || b.sourceRefs.length > 128 || !Array.isArray(b.resultRefs) || b.resultRefs.length > 128 || !Array.isArray(b.bindingRefs) || b.bindingRefs.length > 2048) agentFail("invalid_record");
    const sourceRefs = b.sourceRefs.map(parseMaterialSourceRef), resultRefs = b.resultRefs.map(parseResultsSourceRef), bindingRefs = b.bindingRefs.map((rawBinding) => { const binding = kernelRecord(rawBinding, ["id", "sourceId"]); agentId(binding.id); agentId(binding.sourceId); return { id: binding.id, sourceId: binding.sourceId }; });
    let figureRef: ManuscriptFigureRef | undefined;
    if (b.figureRef !== undefined) { const ref = kernelRecord(b.figureRef, ["artifactId", "revisionId"]); kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_"); figureRef = { artifactId: ref.artifactId, revisionId: ref.revisionId }; }
    let figureFields: Pick<ManuscriptDraftBlockInput, "figureRef" | "figureCaption" | "figureAltText" | "figureAuthorExplanation"> | undefined;
    if (b.kind === "figure") {
      if (!figureRef || typeof b.figureCaption !== "string" || typeof b.figureAltText !== "string" || typeof b.figureAuthorExplanation !== "string") agentFail("invalid_record");
      kernelText(b.figureCaption, 4096); kernelText(b.figureAltText, 4096); kernelText(b.figureAuthorExplanation, 8192, true);
      figureFields = { figureRef, figureCaption: b.figureCaption, figureAltText: b.figureAltText, figureAuthorExplanation: b.figureAuthorExplanation };
    } else if (figureRef || b.figureCaption !== undefined || b.figureAltText !== undefined || b.figureAuthorExplanation !== undefined) agentFail("relation_mismatch");
    const exact = { id: b.id, sectionId: b.sectionId, heading: b.heading, kind: b.kind as ManuscriptBlockKind, basis, text: b.text, sourceRefs, resultRefs, bindingRefs,
      ...figureFields };
    if (new Set(bindingRefs.map((binding) => binding.id)).size !== bindingRefs.length || b.blockDigest !== manuscriptBlockDigest(exact)) agentFail("manuscript_binding_changed");
    return { ...exact, blockDigest: b.blockDigest };
  };
  const blocks = c.blocks.map(parseInputBlock), contextBlocks = c.contextBlocks.map(parseInputBlock);
  if (new Set(blockIds).size !== blockIds.length || blockIds.some((id, i) => id !== blocks[i]?.id) || new Set(contextBlockIds).size !== contextBlockIds.length || contextBlockIds.some((id, i) => id !== contextBlocks[i]?.id) || contextBlockIds.some((id) => blockIds.includes(id))) agentFail("invalid_record");
  const selectedSources = c.selectedSources.map(parseMaterialSourceRef), selectedResults = c.selectedResults.map((raw) => { const s = kernelRecord(raw, ["sourceId", "ref", "projection", "projectionDigest"]), ref = sourceProjectionRef(s.ref), projection = parseResultsSourceProjection(s.projection); kernelSha(s.projectionDigest); if (s.sourceId !== resultsSourceId(ref) || kernelHash(ref) !== kernelHash(projection.ref) || s.projectionDigest !== kernelHash(projection) || projection.sourceId !== s.sourceId) agentFail("result_unproven"); return { sourceId: s.sourceId, ref, projection, projectionDigest: s.projectionDigest }; });
  const rawSelectedBindings: unknown = c.selectedBindings ?? [];
  if (!Array.isArray(rawSelectedBindings) || rawSelectedBindings.length > 2048) agentFail("invalid_record");
  const selectedBindings: ResultsNumericBinding[] = (rawSelectedBindings as unknown[]).map((raw: unknown) => parseBinding(raw));
  if (new Set(selectedSources.map((ref) => kernelHash(ref))).size !== selectedSources.length || new Set(selectedResults.map((s) => s.sourceId)).size !== selectedResults.length) agentFail("invalid_record");
  const permittedSources = new Set([...blocks, ...contextBlocks].flatMap((block) => block.sourceRefs.map((ref) => kernelHash(ref)))), permittedResults = new Set([...blocks, ...contextBlocks].flatMap((block) => block.resultRefs.map((ref) => kernelHash(ref))));
  if (selectedSources.some((ref) => !permittedSources.has(kernelHash(ref))) || selectedResults.some((source) => !permittedResults.has(kernelHash(source.ref)))) agentFail("manuscript_scope_violation");
  const bindingRefs = uniqBindings([...blocks, ...contextBlocks].flatMap((block) => block.bindingRefs)), permittedResultIds = new Set(selectedResults.map((source) => source.sourceId)), expectedBindingIds = bindingRefs.filter((binding) => permittedResultIds.has(binding.sourceId)).map((binding) => binding.id).sort(), actualBindingIds = selectedBindings.map((binding: ResultsNumericBinding) => binding.id).sort();
  if (new Set(actualBindingIds).size !== actualBindingIds.length || kernelHash(actualBindingIds) !== kernelHash(expectedBindingIds) || selectedBindings.some((binding) => !bindingRefs.some((ref) => ref.id === binding.id && ref.sourceId === binding.sourceId))) agentFail("result_unproven");
  const designConstraints = c.designConstraints === null ? null : (() => { const d = kernelRecord(c.designConstraints, ["researchQuestion", "researchObject", "analysisUnit", "proposedClaim", "method", "nonGoals"]), method = kernelRecord(d.method, ["name", "rationale", "conditions"]); for (const key of ["researchQuestion", "researchObject", "analysisUnit", "proposedClaim"]) kernelText(d[key], 8192, true); kernelText(method.name, 256); kernelText(method.rationale, 8192); if (!Array.isArray(method.conditions) || method.conditions.length > 64 || !Array.isArray(d.nonGoals) || d.nonGoals.length > 64) agentFail("invalid_record"); method.conditions.forEach((value) => { kernelText(value, 4096); }); d.nonGoals.forEach((value) => { kernelText(value, 4096); }); return { researchQuestion: String(d.researchQuestion), researchObject: String(d.researchObject), analysisUnit: String(d.analysisUnit), proposedClaim: String(d.proposedClaim), method: { name: method.name, rationale: method.rationale, conditions: method.conditions as string[] }, nonGoals: d.nonGoals as string[] }; })();
  const parsed = { manuscriptId: c.manuscriptId, draftId: c.draftId, draftVersion: c.draftVersion, draftDigest: c.draftDigest, blockIds, contextBlockIds, editKind, instruction: c.instruction, selectedSources, selectedResults, selectedBindings, blocks, contextBlocks, designConstraints, confirmed: true as const };
  if (parsed.draftDigest !== manuscriptDraftDigest(parsed)) agentFail("manuscript_binding_changed");
  return freezeKernel(parsed);
}
export function parseManuscriptDraftPayload(input: unknown, configInput: unknown): ManuscriptDraftPayload {
  const config = parseManuscriptDraftConfig(configInput), p = kernelRecord(input, ["schemaVersion", "kind", "workflowRevision", "manuscriptId", "draftId", "draftDigest", "blocks"]);
  if (p.schemaVersion !== MANUSCRIPT_SCHEMA || p.kind !== "manuscript_draft") agentFail("invalid_record");
  agentInt(p.workflowRevision); kernelId(p.manuscriptId, "rman_"); agentId(p.draftId); kernelSha(p.draftDigest);
  if (!Array.isArray(p.blocks) || p.blocks.length > config.blocks.length) agentFail("invalid_record");
  if (p.manuscriptId !== config.manuscriptId || p.draftId !== config.draftId || p.draftDigest !== config.draftDigest) agentFail("manuscript_binding_changed");
  const blocks = p.blocks.map((raw) => { const b = kernelRecord(raw, ["id", "text", "editKind"]); agentId(b.id); kernelText(b.text, 2_097_152, true); const kind = parseEditKind(b.editKind); if (kind !== config.editKind || !config.blockIds.includes(b.id)) agentFail("manuscript_scope_violation"); return { id: b.id, text: b.text, editKind: kind }; });
  if (new Set(blocks.map((b) => b.id)).size !== blocks.length) agentFail("invalid_record");
  return freezeKernel({ schemaVersion: MANUSCRIPT_SCHEMA, kind: "manuscript_draft", workflowRevision: p.workflowRevision, manuscriptId: p.manuscriptId, draftId: p.draftId, draftDigest: p.draftDigest, blocks });
}

export function manuscriptFigureAssetPaths(input: ManuscriptFigureRef) {
  const ref = kernelRecord(input, ["artifactId", "revisionId"]);
  kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_");
  const root = `figures/${ref.artifactId}/${ref.revisionId}`;
  return { svg: `${root}/figure.svg`, png: `${root}/figure.png`, spec: `${root}/spec.json`, plotData: `${root}/plot-data.json` };
}

function escapeMarkdownInline(value: string) {
  let escaped = value.replaceAll("\\", "\\\\");
  for (const character of ["`", "*", "_", "{", "}", "[", "]", "(", ")", "#", "+", "-", ".", "!", "|", "~"])
    escaped = escaped.replaceAll(character, `\\${character}`);
  return escaped.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export interface ManuscriptMarkdownRenderOptions {
  /** Wrap a user-authored field at its stable source identity, leaving generated notes outside. */
  wrapBlock?: (input: { sectionId: string; blockId: string; kind: ManuscriptBlock["kind"]; part: "text" | "figure_caption" | "figure_author_explanation"; body: string }) => string;
  /** Wrap the complete rendered body of one structured manuscript block. */
  wrapStructuredBlock?: (input: { sectionId: string; blockId: string; kind: ManuscriptBlock["kind"]; body: string }) => string;
  /** Export-only annotation; the canonical adopted Markdown remains byte-stable. */
  includeOlsSourceStatus?: boolean;
}

export const OLS_HISTORICAL_RESULT_NOTE = "本段保留先前绑定的 Results 修订；修订不同不表示分析 Run 不同，确切 Run 见来源索引。 / This passage retains an earlier bound Results revision. A different revision does not imply a different analysis Run; see the source index for the exact Run.";
export const OLS_AUTHOR_CALIBRATION_NOTE = "作者保留文字，数值绑定待校准。 / The author's text is retained; its numerical bindings need calibration.";
export function manuscriptOlsSourceStatus(document: ManuscriptDocument, block: ManuscriptBlock) {
  if (!block.resultSources.some(source => source.method.id === "ols-hc3")) return { historical: false, authorCalibration: false };
  const selected = document.selection.results, bound = block.resultMaterialRef;
  return {
    historical: bound !== undefined && selected?.artifactId === bound.artifactId && selected.revisionId !== bound.revisionId,
    authorCalibration: (block.bindingStatus === "needs_calibration" || block.updateStatus === "needs_calibration") && (block.editOrigin?.kind === "author" || block.basis === "author_claim"),
  };
}

export function renderManuscriptMarkdown(documentInput: unknown, options: ManuscriptMarkdownRenderOptions = {}): string {
  const document = parseManuscriptDocument(documentInput);
  const bibliographyNumber = new Map(document.references.map((reference, index) => [reference.id, index + 1]));
  const objectNumbers = manuscriptObjectNumbering(document);
  const showObjects = document.sections.some(section => section.blocks.some(block =>
    Boolean(block.tableTitle) || manuscriptObjectReferencePattern().test(block.text)));
  const references = document.references.map((reference, index) => {
    const projection = reference.bibliographyProjection;
    const authors = reference.authors.length ? reference.authors.join(", ") : "作者缺失 / Author metadata missing";
    const year = projection?.date ?? (projection?.year ?? reference.year)?.toString() ?? "年份缺失 / Year metadata missing";
    const title = reference.title ?? "题名缺失 / Title metadata missing";
    if (!projection) {
      const legacyYear = reference.year ?? "年份缺失 / Year metadata missing";
      const doi = reference.doi ?? "DOI 缺失 / DOI metadata missing";
      const legacyAccess = reference.accessScope;
      const legacyScope = legacyAccess ? `访问范围 / Access scope: ${legacyAccess.providedScope ?? "未说明 / not specified"}; read ${legacyAccess.readState} (${legacyAccess.readCharacters ?? "unknown"}/${legacyAccess.suppliedCharacters ?? "unknown"} UTF-16 characters)${legacyAccess.gaps.length ? `; gaps: ${legacyAccess.gaps.join("; ")}` : ""}.` : "访问范围 / Access scope: unknown; this reference does not establish full-text access.";
      return `[${index + 1}] ${authors} (${legacyYear}). ${title}. ${doi}. 来源文件 / Source record: ${reference.sourceName}. 版本 / Exact version: ${reference.sourceRef.artifactId}@${reference.sourceRef.revisionId}. ${legacyScope}`;
    }
    const publication = [projection.containerTitle, projection.volume ? `卷 ${projection.volume}` : null, projection.issue ? `期 ${projection.issue}` : null, projection.page ? `页 ${projection.page}` : null].filter(Boolean).join(", ");
    const publisher = projection.publisher ? `出版者 / Publisher: ${projection.publisher}.` : "";
    const identifiers = [projection.doi ? `DOI: ${projection.doi}` : "", projection.url ? `URL: ${projection.url}` : ""].filter(Boolean).join(" · ");
    const access = reference.accessScope;
    const scope = access ? `访问范围 / Access scope: ${access.providedScope ?? "未说明 / not specified"}; read ${access.readState} (${access.readCharacters ?? "unknown"}/${access.suppliedCharacters ?? "unknown"} UTF-16 characters)${access.gaps.length ? `; gaps: ${access.gaps.join("; ")}` : ""}.` : "访问范围 / Access scope: unknown; this reference does not establish full-text access.";
    const source = `来源文件 / Source record: ${reference.sourceName}. 确切材料 / Exact material: ${reference.sourceRef.artifactId}@${reference.sourceRef.revisionId}#${reference.sourceRef.fragmentId}.`;
    const binding = reference.bibliographyBinding;
    const bibliography = binding ? `书目对应 / Bibliography binding: ${binding.artifactId}@${binding.revisionId} · ${binding.entryId} · ${binding.entryDigest.slice(0, 16)} · adoption receipt ${binding.adoptionReceiptId}. Researcher confirmed: ${binding.confirmationReason}.` : "书目元数据缺失 / No adopted bibliography entry is bound.";
    const limits = projection.unsupportedFields.length ? `原始字段中未纳入引用行的字段仍保留在绑定条目中 / Raw fields retained but not projected: ${projection.unsupportedFields.join(", ")}.` : "";
    const missingMetadata = reference.missingFields.length ? `书目字段缺失 / Missing bibliography fields: ${reference.missingFields.join(", ")}.` : "";
    const identityNote = "书目对应只标识来源文献，不证明全文访问、撤回状态或原文支持某项主张。 / The bibliographic link identifies a work; it does not verify full-text access, retraction status or claim support.";
    return `[${index + 1}] ${authors} (${year}). ${title}.${publication ? ` ${publication}.` : ""}${identifiers ? ` ${identifiers}.` : ""} ${publisher} ${source} ${bibliography} ${identityNote} ${scope} ${missingMetadata} ${limits}`.trim();
  }).join("\n\n");
  const hasReferencesSection = document.sections.some((section) => section.kind === "references");
  const sections = document.sections.map((section) => {
    const heading = `## ${section.title}`;
    const body = section.blocks.map((block) => {
      let rendered: string;
      if (block.kind === "figure") {
        const ref = block.figureRef ?? agentFail("relation_mismatch"), paths = manuscriptFigureAssetPaths(ref), label = objectNumbers.get(block.id)?.label ?? agentFail("invalid_record"),
          alt = (block.figureAltText ?? "").replaceAll("\\", "\\\\").replaceAll("\n", " ").replaceAll("]", "\\]"),
          captionBody = escapeMarkdownInline(block.figureCaption ?? ""), caption = options.wrapBlock ? options.wrapBlock({ sectionId: section.id, blockId: block.id, kind: block.kind, part: "figure_caption", body: captionBody }) : captionBody,
          explanationBody = block.figureAuthorExplanation?.split("\n").map(escapeMarkdownInline).join("\n") ?? "",
          wrappedExplanation = block.figureAuthorExplanation && options.wrapBlock ? options.wrapBlock({ sectionId: section.id, blockId: block.id, kind: block.kind, part: "figure_author_explanation", body: explanationBody }) : explanationBody,
          authorNote = block.figureAuthorExplanation ? `\n\n> 作者解释 / Author explanation (not independently verified): ${wrappedExplanation.split("\n").map((line) => line).join("\n> ")}` : "",
          statusNote = block.updateStatus === "review_required" ? "\n\n> 此图形依赖有新版本或需要人工复核；当前图形仍保持原历史版本。 / This figure has a newer dependency or requires review; the historical figure remains attached." : "",
          resultEntry = block.resultRefs.map((result) => `${result.sourceKind}/${result.runId}/${result.jobAttemptId} · ${result.output.name} (${result.output.digest.slice(0, 12)})`).join("；");
        const objectAnchor = showObjects ? `<a id="${manuscriptObjectReferenceAnchor({ kind: "figure", blockId: block.id })}"></a>\n\n` : "";
        rendered = `${objectAnchor}![${alt}](${paths.svg})\n\n**${label}. ${caption}**\n\n> 图形版本 / Exact figure revision: ${ref.artifactId}@${ref.revisionId}\n>\n> 已核验数值来源 / Verified result source: ${resultEntry}${authorNote}${statusNote}`;
      } else {
        const olsStatus = options.includeOlsSourceStatus ? manuscriptOlsSourceStatus(document, block) : null;
        const status = olsStatus?.authorCalibration ? `\n\n> ${OLS_AUTHOR_CALIBRATION_NOTE}` : block.updateStatus === "needs_calibration" || block.bindingStatus === "needs_calibration" ? "\n\n> [!CAUTION] 数值或来源语境待校准；作者文字已保留。" : block.updateStatus === "missing" || block.basis === "missing" ? "\n\n> [!NOTE] 待补：此处没有可用的已选来源或已执行结果。" : block.basis === "adopted_plan" ? "\n\n> 研究计划（已采纳设计；不代表已执行）。" : block.basis === "reproduction_report" ? "\n\n> 复现报告原文；请区分真实运行、事后对照、技术演示、未比较项与作者解释。" : block.basis === "hypothesis" || block.basis === "model_candidate" || block.basis === "author_claim" ? `\n\n> ${block.basis === "hypothesis" ? "待检验假设" : block.basis === "model_candidate" ? "模型候选，待作者采纳" : "作者主张"}。` : "";
        const historical = olsStatus?.historical ? `\n\n> ${OLS_HISTORICAL_RESULT_NOTE}` : "";
        const citationMarks = block.citations.map((citation) => `[${bibliographyNumber.get(manuscriptCitationReferenceId(citation)) ?? "?"}]`).join("");
        const sourceMarks = block.resultRefs.length ? `\n\n> 结果来源：${block.resultRefs.map((ref) => `${ref.sourceKind}/${ref.runId}/${ref.jobAttemptId} · ${ref.output.name} (${ref.output.digest.slice(0, 12)})`).join("；")}` : "";
        const authored = options.wrapBlock ? options.wrapBlock({ sectionId: section.id, blockId: block.id, kind: block.kind, part: "text", body: block.text }) : block.text;
        const value = renderManuscriptObjectReferences(authored, objectNumbers, document.language);
        const authorNote = block.authorEvidence ? `\n\n> 作者${block.authorEvidence.textKind === "hypothesis" ? "假设" : block.authorEvidence.textKind === "evidence_gap" ? "证据缺口" : block.authorEvidence.textKind === "paraphrase" ? "转述" : "综合解释"} / Author ${block.authorEvidence.textKind}: ${block.authorEvidence.supportStatus === "needs_review" ? "正文已改，证据对应待复核 / correspondence needs review" : "解释未被独立证实 / interpretation unverified"}. ${block.authorEvidence.relationReason}\n> ${block.citations.filter(citation => citation.authorEvidence).map(citation => { const evidence = citation.authorEvidence ?? agentFail("relation_mismatch"); return `[${bibliographyNumber.get(manuscriptCitationReferenceId(citation)) ?? "?"}] ${citation.sourceRef.artifactId}@${citation.sourceRef.revisionId}#${citation.sourceRef.fragmentId} UTF-16 [${citation.start},${citation.end}) «${citation.quote}» · ${evidence.materialPart}/${evidence.providedCoverage} · ${evidence.providedScope} · matrix ${evidence.matrixRef.artifactId}@${evidence.matrixRef.revisionId}/${evidence.rowId}${evidence.gaps.length ? ` · gaps: ${evidence.gaps.join("; ")}` : ""}`; }).join("\n> ")}` : "";
        const tableNumber = block.kind === "table" && showObjects ? objectNumbers.get(block.id) : undefined;
        const tableTitle = tableNumber ? `<a id="${manuscriptObjectReferenceAnchor({ kind: "table", blockId: block.id })}"></a>\n\n**${tableNumber.label}${block.tableTitle ? `. ${escapeMarkdownInline(block.tableTitle)}` : ""}**\n\n` : "";
        rendered = `${tableTitle}${value}${citationMarks}${status}${historical}${sourceMarks}${authorNote}`;
      }
      return options.wrapStructuredBlock ? options.wrapStructuredBlock({ sectionId: section.id, blockId: block.id, kind: block.kind, body: rendered }) : rendered;
    }).filter(Boolean);
    if (section.kind === "references" && document.references.length > 0) body.push(references);
    return `${heading}${body.length ? `\n\n${body.join("\n\n")}` : ""}`;
  }).join("\n\n");
  const autoReferences = document.references.length > 0 && !hasReferencesSection ? `\n\n## Required citation records (generated from cited sources)\n\n${references}` : "";
  return `# ${document.title}\n\n${sections}${autoReferences}\n`;
}
