import { createHash, randomUUID } from "node:crypto";
import {
  AgentFault, KernelFault, agentFail, agentId, agentInt, kernelHash, kernelId, kernelRecord, kernelSha,
  kernelText, parseKernelReceipt, parseKernelReview, parseMaterialSourceRef,
  parseResultsSourceRef, resultsSourceId,
  parseManuscriptDocument, parseManuscriptSelection, parseManuscriptDraftConfig,
  parseManuscriptDraftPayload, manuscriptBlockDigest, manuscriptDraftDigest,
  manuscriptReferenceId, manuscriptCitationReferenceId, manuscriptBibliographyReferenceId, renderManuscriptMarkdown, buildResultsBindings, figureBindings, figureResultsSources, olsComparisonPresentation, calibrateOlsComparisonAuthorBlock,
  parseBibliographyEntry, projectBibliographyEntry, type BibliographyEntry, type BibliographyConflict, type BibliographyBinding, type BibliographyManuscriptProjection,
  type ManuscriptDocument, type ManuscriptSection, type ManuscriptBlock,
  type ManuscriptEditRecord, type ManuscriptEditInput,
  parseManuscriptStatementReview, manuscriptStatementReviewTextMatches, type ManuscriptStatementReview,
  type ManuscriptSelection, type ManuscriptDraftConfig, type ManuscriptDraftBlockInput,
  type ManuscriptReference, type ResultsNumericBinding, type ManuscriptDesignConstraints,
  type ResultsAuthorStatementDecision, type ResultsSourceRef,
  type ManuscriptCitation, type ManuscriptCitationSource, type ManuscriptCitationRemap,
  parseManuscriptExternalSnapshot, parseManuscriptExternalMappings, parseManuscriptExternalResolutions,
  parseManuscriptExternalWordRevisionIds, applyManuscriptExternalWordRevisions,
  type ManuscriptExternalSnapshot, type ManuscriptExternalFormatBlock, type ManuscriptExternalMapping, type ManuscriptExternalWordRevision,
} from "@sestina/research";
import { withReadSnapshot, type StorageDatabase } from "@sestina/storage";
import { createKernelRepositories, readKernelSnapshot } from "@sestina/research-store";
import { KernelMaterials, MaterialFault, withMaterialVerificationMemo, withMaterialVerificationScope, type MaterialCandidate } from "./kernel-materials.js";
import { KernelDesigns } from "./kernel-designs.js";
import { KernelManuscriptAuthorEvidence } from "./kernel-manuscript-author-evidence.js";
import { KernelLiterature } from "./kernel-literature.js";
import { descriptiveInterpretationId, KernelResults, resolveResultsSource } from "./kernel-results.js";
import { compareAnalysisTableJoinResults } from "./kernel-analysis-table-join-comparison.js";
import { KernelFigures } from "./kernel-figures.js";
import { KernelReproduction } from "./kernel-reproduction.js";
import { buildExecutedMethodText } from "./kernel-manuscript-method-text.js";
import { readManuscriptExecutedMethodEvidence } from "./kernel-manuscript-executed-method-evidence.js";
import { projectManuscriptMappingBasis } from "./kernel-manuscript-mapping-basis.js";
import { changedManuscriptSentence, matchHistoricalResultsReview } from "./kernel-manuscript-results-review.js";
import { projectBrief } from "./kernel-brief.js";
import { createManuscriptExportProjection, type ManuscriptExportFigureInput, type ManuscriptExportProjection } from "./manuscript-document-export.js";
import { ManuscriptExternalFormatError, parseExternalManuscriptSnapshot, renderManuscriptHandoffMarkdown } from "./manuscript-external-format.js";
import { mergeManuscriptWordRevisions, type ManuscriptWordMerge } from "./manuscript-word-merge.js";
import { manuscriptEditAllowed, manuscriptEditSourceDigest, sameManuscriptFields } from "./manuscript-collation.js";
import { parseManuscriptExternalFormatResult } from "@sestina/research";
import { correctionFigure, historicalMethodText, validatePaperEdits, type PaperInput } from "./kernel-paper-revision.js";
import { paperEvidence } from "./kernel-paper-evidence.js";
import { verifyObservationCorrectionPairs } from "./kernel-observation-correction.js";

const id = (prefix: string, seed: unknown) => `${prefix}${kernelHash(seed).slice(0, 32)}`;
const researchId = (prefix: string, seed: unknown) => {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let value = BigInt(`0x${kernelHash(seed).slice(0, 32)}`), suffix = "";
  for (let index = 0; index < 26; index += 1) { suffix = alphabet.charAt(Number(value % 32n)) + suffix; value /= 32n; }
  return `${prefix}${suffix}`;
};
const uniq = <T>(items: readonly T[], key: (item: T) => string) => [...new Map(items.map((item) => [key(item), item])).values()];
const flatten = (doc: ManuscriptDocument) => doc.sections.flatMap((section) => section.blocks.map((block) => ({ section, block })));
const citationReferenceIds = (block: ManuscriptBlock) => [...block.citations.map(manuscriptCitationReferenceId), ...(block.citationRemaps ?? []).flatMap((remap) => [remap.from.sourceRef, remap.to.sourceRef]).map(manuscriptReferenceId)];
const requestPrefix = "manuscript:";
const externalSnapshotPrefix = `${requestPrefix}external:snapshot:`;
const externalSavePrefix = `${requestPrefix}external:save:`;
const externalSaveQueues = new WeakMap<StorageDatabase, Promise<unknown>>();
const externalSnapshotRequest = (snapshotId: string) => `${externalSnapshotPrefix}${snapshotId}`;
const externalRawRequest = (snapshotId: string) => `${requestPrefix}external:raw:${snapshotId}`;
const externalSaveRequest = (snapshotId: string, requestId: string) => `${externalSavePrefix}${snapshotId}:${kernelHash(requestId).slice(0, 32)}`;
const byteDigest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const externalLocator = (locator: ManuscriptExternalFormatBlock["locator"] | undefined) => locator ? typeof locator === "string" ? locator : JSON.stringify(locator) : undefined;
const legacyNumericTokens = (text: string) => text.match(/[+-]?(?:\d+(?:[.,]\d+)*|\.\d+)(?:\s*(?:%|％|[\p{L}μµ°][\p{L}\p{N}μµ°/%·^.-]*))?/gu) ?? [];
const symbolicNumericUnit = /^(?:%|％|‰|℃|℉|°[CF])/u;
const scientificNumericUnit = /^(?:[munpµμcdkMGT]?(?:g|L|l|m|s|A|K|mol|Hz|Pa|N|J|W|V|Ω|ohm)|min|hr|days?|years?)(?:[/·*](?:[munpµμcdkMGT]?(?:g|L|l|m|s|A|K|mol|Hz|Pa|N|J|W|V|Ω)|min)(?:\^?-?\d+)?)?(?![A-Za-z])/u;
const chineseNumericUnit = /^(?:毫克|微克|千克|公斤|克|毫升|升|毫米|厘米|千米|公里|米|毫秒|小时|秒|分钟|天|年|分)(?=$|[^\p{Script=Han}]|[的时为与和])/u;
function numericTokens(text: string, block: ManuscriptBlock) {
  const knownUnits = block.bindings.flatMap(binding => binding.unit?.trim() ? [binding.unit.trim()] : []).sort((a, b) => b.length - a.length);
  return [...text.matchAll(/[+-]?(?:\d+(?:[.,]\d+)*|\.\d+)/gu)].map(match => {
    const suffix = text.slice(match.index + match[0].length).trimStart();
    const knownUnit = knownUnits.find(unit => suffix.startsWith(unit) && !/[\p{L}]/u.test(suffix.charAt(unit.length)));
    return { value: match[0], unit: knownUnit ?? symbolicNumericUnit.exec(suffix)?.[0] ?? scientificNumericUnit.exec(suffix)?.[0] ?? chineseNumericUnit.exec(suffix)?.[0] ?? "" };
  });
}
export const numericOrUnitChanged = (before: string, after: string, block: ManuscriptBlock) => kernelHash(numericTokens(before, block)) !== kernelHash(numericTokens(after, block));
const blockContent = (text: string, caption?: string, explanation?: string) => ({ text, caption: caption ?? null, explanation: explanation ?? null });
const isDescriptiveAuthorStatement = (block: ManuscriptBlock) => block.sourceBlockId === descriptiveInterpretationId && block.basis === "author_claim" && Boolean(block.resultMaterialRef);
interface BibliographyBundle { entries: BibliographyEntry[]; conflicts: BibliographyConflict[] }
function parseBibliographyBundle(input: unknown): BibliographyBundle {
  const bundle = kernelRecord(input, ["schemaVersion", "entries", "addedIds", "conflicts", "inputDigest", "totalImported"]);
  // Input record count precedes deduplication and has its own import limit.
  if (bundle.schemaVersion !== "1.0.0" || !Array.isArray(bundle.entries) || bundle.entries.length > 5000 || !Array.isArray(bundle.addedIds) || !Array.isArray(bundle.conflicts) || !/^[a-f0-9]{64}$/u.test(String(bundle.inputDigest)) || !Number.isSafeInteger(bundle.totalImported) || Number(bundle.totalImported) < 0 || Number(bundle.totalImported) > 5000) agentFail("invalid_record");
  const entries = bundle.entries.map(parseBibliographyEntry);
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length) agentFail("invalid_record");
  const ids = new Set(entries.map((entry) => entry.id));
  if (bundle.addedIds.some((entryId) => typeof entryId !== "string" || !ids.has(entryId)) || new Set(bundle.addedIds).size !== bundle.addedIds.length) agentFail("invalid_record");
  const expected: BibliographyConflict[] = [];
  for (const [kind, field] of [["citekey_conflict", "citekey"], ["same_doi_distinct_record", "doi"]] as const) {
    const groups = new Map<string, string[]>();
    for (const entry of entries) { const key = entry[field]; if (!key) continue; const group = groups.get(key) ?? []; group.push(entry.id); groups.set(key, group); }
    for (const [key, entryIds] of groups) if (entryIds.length > 1) expected.push({ kind, key, entryIds });
  }
  const conflicts = bundle.conflicts.map((item) => { const value = kernelRecord(item, ["kind", "key", "entryIds"]); if (!["citekey_conflict", "same_doi_distinct_record"].includes(String(value.kind)) || typeof value.key !== "string" || !Array.isArray(value.entryIds)) agentFail("invalid_record"); return { kind: value.kind as BibliographyConflict["kind"], key: value.key, entryIds: value.entryIds as string[] }; });
  if (kernelHash(conflicts) !== kernelHash(expected)) agentFail("relation_mismatch");
  return { entries, conflicts };
}

export function readManuscriptMappingBasis(db: StorageDatabase, projectId: string, input: unknown) {
  return new KernelManuscripts(db, projectId).mappingBasis(input);
}

const blockAuthority = (sectionId: string, block: ManuscriptBlock, wordSource = false) => kernelHash({
  sectionId, kind: block.kind, basis: block.basis, sourceRefs: block.sourceRefs,
  citations: block.citations.map(({ sourceKey, start, end, quote, sourceRef, locator, manuscriptLocation }) => ({ sourceKey, start, end, quote, sourceRef, locator, manuscriptLocation })),
  authorEvidence: wordSource && block.authorEvidence ? { ...block.authorEvidence, supportStatus: null } : block.authorEvidence ?? null,
  citationIdentity: block.citations.map(c => ({ referenceId: c.referenceId ?? null, authorEvidence: c.authorEvidence ?? null })),
  citationRemaps: block.citationRemaps ?? [], resultRefs: block.resultRefs, resultSources: block.resultSources,
  ...(block.resultsPresentation ? { resultsPresentation: block.resultsPresentation } : {}),
  ...(!wordSource && block.statementReview ? { statementReview: block.statementReview } : {}),
  bindings: block.bindings, figureRef: block.figureRef ?? null, planRef: block.planRef ?? null,
  literatureMaterialRef: block.literatureMaterialRef ?? null, resultMaterialRef: block.resultMaterialRef ?? null,
  derivedFromBlocks: block.derivedFromBlocks ?? [], reproductionReportId: block.reproductionReportId ?? null,
  ...(wordSource ? { sourceBlockId: block.sourceBlockId ?? null } : { bindingStatus: block.bindingStatus, updateStatus: block.updateStatus }),
});
const citationSource = (citation: ManuscriptCitation): ManuscriptCitationSource => ({ sourceKey: citation.sourceKey, start: citation.start, end: citation.end, quote: citation.quote, sourceRef: citation.sourceRef, locator: citation.locator });
const citationSourceKey = (citation: ManuscriptCitationSource) => kernelHash(citation);

type OpinionStructuredField = "text" | "figureCaption" | "figureAuthorExplanation" | "tableCell";
interface OpinionCellRange { start: number; end: number; text: string }
function opinionTableCell(text: string, cell: { row: number; column: number }): OpinionCellRange {
  if (!Number.isSafeInteger(cell.row) || cell.row < 0 || !Number.isSafeInteger(cell.column) || cell.column < 0) agentFail("invalid_record");
  const lines: { text: string; start: number; end: number }[] = [];
  let offset = 0;
  for (const line of text.split(/\r\n|\n|\r/)) { lines.push({ text: line, start: offset, end: offset + line.length }); offset += line.length + (text.slice(offset + line.length, offset + line.length + 2) === "\r\n" ? 2 : 1); }
  const rows = lines.flatMap((line) => {
    const separators: number[] = [];
    for (let index = 0; index < line.text.length; index += 1) if (line.text[index] === "|") {
      let slashes = 0; for (let cursor = index - 1; cursor >= 0 && line.text[cursor] === "\\"; cursor -= 1) slashes += 1;
      if (slashes % 2 === 0) separators.push(index);
    }
    const firstSeparator = separators[0], lastSeparator = separators.at(-1);
    if (firstSeparator === undefined || lastSeparator === undefined) return [];
    const outerStart = firstSeparator === 0, outerEnd = lastSeparator === line.text.length - 1,
      inner = separators.slice(outerStart ? 1 : 0, outerEnd ? -1 : undefined);
    const cells: OpinionCellRange[] = [];
    let rawStart = outerStart ? 1 : 0;
    for (const boundary of inner) {
      const rawEnd = boundary;
      let start = rawStart; while (start < rawEnd && /\s/u.test(line.text.charAt(start))) start += 1;
      let end = rawEnd; while (end > start && /\s/u.test(line.text.charAt(end - 1))) end -= 1;
      cells.push({ start: line.start + start, end: line.start + end, text: line.text.slice(start, end) });
      rawStart = boundary + 1;
    }
    const rawEnd = outerEnd ? lastSeparator : line.text.length;
    let start = rawStart; while (start < rawEnd && /\s/u.test(line.text.charAt(start))) start += 1;
    let end = rawEnd; while (end > start && /\s/u.test(line.text.charAt(end - 1))) end -= 1;
    cells.push({ start: line.start + start, end: line.start + end, text: line.text.slice(start, end) });
    return [{ cells, separator: cells.every((value) => /^:?-{3,}:?$/u.test(value.text)) }];
  });
  const firstRow = rows[0];
  if (!firstRow || rows.some((row) => row.cells.length !== firstRow.cells.length) || firstRow.cells.length < 2) agentFail("revision_location_ambiguous");
  const separatorRows = rows.flatMap((row, index) => row.separator ? [index] : []);
  if (separatorRows.length !== 1 || separatorRows[0] !== 1) agentFail("revision_location_ambiguous");
  const logical = rows.filter((_, index) => index !== separatorRows[0]);
  const selected = logical[cell.row]?.cells[cell.column];
  if (!selected) agentFail("revision_location_ambiguous");
  return selected;
}
function opinionFieldText(block: ManuscriptBlock, field: OpinionStructuredField, cell?: { row: number; column: number }): { text: string; cellRange?: OpinionCellRange } {
  if (field === "text") {
    if (block.kind === "figure" || block.kind === "table" || block.kind === "references" || block.basis === "reproduction_report" || block.basis === "missing") agentFail("manuscript_scope_violation");
    return { text: block.text };
  }
  if (field === "tableCell") {
    if (block.kind !== "table" || !cell) agentFail("relation_mismatch");
    const cellRange = opinionTableCell(block.text, cell);
    return { text: cellRange.text, cellRange };
  }
  if (block.kind !== "figure") agentFail("relation_mismatch");
  if (field === "figureCaption") return { text: block.figureCaption ?? "" };
  return { text: block.figureAuthorExplanation ?? "" };
}
function opinionApplyText(text: string, edits: readonly { start: number; end: number; original: string; replacement: string }[]) {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let index = 0; index < sorted.length; index += 1) {
    const edit = sorted[index];
    if (!edit) agentFail("revision_original_mismatch");
    const prior = index === 0 ? undefined : sorted[index - 1];
    if (edit.start < 0 || edit.end < edit.start || edit.end > text.length || text.slice(edit.start, edit.end) !== edit.original ||
      (prior !== undefined && prior.end > edit.start)) agentFail("revision_original_mismatch");
  }
  let value = text;
  for (const edit of [...sorted].reverse()) value = value.slice(0, edit.start) + edit.replacement + value.slice(edit.end);
  return value;
}
function opinionMapOffset(offset: number, edits: readonly { start: number; end: number; replacement: string }[]) {
  let delta = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    if (offset < edit.start) break;
    if (offset <= edit.end) return edit.start + delta + edit.replacement.length;
    delta += edit.replacement.length - (edit.end - edit.start);
  }
  return offset + delta;
}
function opinionMapStart(offset: number, edits: readonly { start: number; end: number; replacement: string }[]) {
  let delta = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    if (edit.end <= offset) delta += edit.replacement.length - (edit.end - edit.start);
    else break;
  }
  return offset + delta;
}

export interface ManuscriptAdoption {
  artifactKind: "manuscript";
  manuscriptId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  receiptId: string;
  reviewId: string;
  revisionDigest: string;
}
export interface ManuscriptSourceChoice {
  id: string; kind: "brief" | "design" | "figure" | "literature" | "results" | "reproduction" | "revision_evidence" | "source"; title: string;
  artifactId: string | null; revisionId: string | null; candidateId: string | null; draftId: string | null;
  sourceRef: unknown; current: boolean; adopted: boolean; available: boolean; receiptId: string | null; runId: string | null;
  figureSources?: { role: "old" | "new"; sourceId: string; ref: ResultsSourceRef; projectionDigest: string }[];
}
export interface ManuscriptSummary {
  manuscriptId: string; title: string; language: string; draftId: string; version: number; draftIds: string[];
  adoption: ManuscriptAdoption | null; pendingReview: { reviewId: string; draftId: string } | null; updatedAt: string;
}
export interface ManuscriptSourceState {
  key: string; kind: ManuscriptSourceChoice["kind"]; blockIds: string[]; selectedRevisionId: string;
  currentRevisionId: string | null; state: "current" | "newer_available" | "changed" | "unavailable"; reason: string;
  candidates?: ManuscriptReproductionCandidate[];
  candidateIssues?: ManuscriptReproductionCandidateIssue[];
  unresolvedReportCount?: number;
}
export interface ManuscriptReproductionCandidate {
  reportId: string; contractId: string; groupId: string; relation: "related" | "uncertain"; targetIds: string[]; reason: string;
}
export interface ManuscriptReproductionCandidateIssue {
  reportId: string; status: "not_adopted" | "unverifiable"; reason: string;
}
type ResultsMaterialVersion = NonNullable<ManuscriptBlock["resultMaterialRef"]> & { version: number | null };
export interface ManuscriptAuthorStatement {
  blockId: string;
  resultMaterialRef: ResultsMaterialVersion;
  status: ManuscriptBlock["updateStatus"];
  review?: { target: ResultsMaterialVersion; decision: ResultsAuthorStatementDecision; reason: string };
  source?: { text: string; reason: string | null };
  manuscriptReview?: ManuscriptStatementReview;
  historicalReview?:
    | { status: "matched"; text: string; review: { target: ResultsMaterialVersion; decision: ResultsAuthorStatementDecision; reason: string } }
    | { status: "unmatched"; reason: "text_changed_or_ambiguous" | "output_mismatch" | "source_unavailable" };
  wordingChange?: { before: string; after: string };
  judgmentStatus?: "review_required";
  outputs: { role: "old" | "new" | null; ref: ResultsSourceRef }[];
}
export interface ManuscriptUpdateBlockChange {
  blockId: string; oldBlock: ManuscriptBlock; newBlock: ManuscriptBlock; changedFields: string[];
  oldFigure?: ReturnType<KernelManuscripts["figureSummary"]>; newFigure?: ReturnType<KernelManuscripts["figureSummary"]>; figureChangedFields?: string[];
  reproductionConflict?: { authorEdited: boolean; originalText: string; currentText: string; proposedText: string };
  resultConflict?: { authorEdited: boolean; originalText: string; currentText: string; proposedText: string };
  oldAuthorStatement?: ManuscriptAuthorStatement;
  newAuthorStatement?: ManuscriptAuthorStatement;
}
export interface ManuscriptUpdateChange {
  sourceKey: string; kind: ManuscriptSourceChoice["kind"]; blockIds: string[]; oldRevisionId: string; newRevisionId: string;
  state: ManuscriptSourceState["state"]; reason: string; blocks: ManuscriptUpdateBlockChange[]; candidates?: ManuscriptReproductionCandidate[];
  candidateIssues?: ManuscriptReproductionCandidateIssue[]; unresolvedReportCount?: number;
  reproductionComparison?: ReturnType<KernelManuscripts["reproductionComparison"]>;
}
export interface ManuscriptReadResult {
  citationReferenceIds: { blockId: string; citationIndex: number; referenceId: string }[];
  manuscript: ManuscriptDocument; markdown: string; previewHash: string;
  adoption: ManuscriptAdoption | null; pendingReview: { reviewId: string; draftId: string } | null;
  sourceStates: ManuscriptSourceState[];
  authorStatements: ManuscriptAuthorStatement[];
}

export interface ManuscriptBibliographyBindingChoice {
  referenceId: string;
  sourceRef: ManuscriptReference["sourceRef"];
  sourceName: string;
  current: { binding: BibliographyBinding; projection: BibliographyManuscriptProjection } | null;
}
export interface ManuscriptBibliographyChoice {
  artifactId: string;
  revisionId: string;
  title: string;
  receiptId: string;
  current: boolean;
  entries: { entry: BibliographyEntry; conflicts: BibliographyConflict[] }[];
}
export interface ManuscriptBibliographyChoices {
  references: ManuscriptBibliographyBindingChoice[];
  bibliographies: ManuscriptBibliographyChoice[];
}
export interface ManuscriptBibliographySelection {
  referenceId: string;
  bibliographyArtifactId: string;
  bibliographyRevisionId: string;
  entryId: string;
  reason: string;
}
export interface ManuscriptBibliographyDiff {
  referenceId: string;
  sourceRef: ManuscriptReference["sourceRef"];
  before: { binding: BibliographyBinding; projection: BibliographyManuscriptProjection } | null;
  after: { binding: BibliographyBinding; projection: BibliographyManuscriptProjection };
  reason: string;
}

export interface ManuscriptExternalSnapshotView {
  candidateId: string;
  snapshotId: string;
  format: "markdown" | "docx";
  name: string;
  createdAt: string;
  rawDigest: string;
  parserVersion: string;
  baseline: Pick<ManuscriptExternalSnapshot["baseline"], "manuscriptId" | "draftId" | "artifactId" | "revisionId" | "receiptId" | "revisionDigest">;
  authorMetadata: ManuscriptExternalSnapshot["authorMetadata"];
  comments: ManuscriptExternalSnapshot["comments"];
  unmapped: { id: string; text: string; reason: string; locator?: string }[];
  unsupported: { code: string; message: string; locator?: string }[];
  warnings: { code: string; message: string; locator?: string }[];
  savedDraftIds: string[];
  savedWordSelections?: { draftId: string; wordRevisionIds: string[] }[];
  wordRevisionHistory?: ManuscriptWordHistoryRecord[];
  wordRevisionHistoryIncomplete?: true;
}
type ManuscriptWordHistoryRecord = { draftId: string; wordRevisionIds: string[] } & (
  { kind: "adopted"; adoption: ManuscriptAdoption } | { kind: "draft" | "unconfirmed" }
);
export interface ManuscriptExternalCandidateSummary {
  candidateId: string; available: boolean; name?: string; format?: "markdown" | "docx"; createdAt?: string; rawDigest?: string; baselineDraftId?: string; reason?: string;
}
export interface ManuscriptExternalComparisonBlock {
  sectionId: string; blockId: string; kind: string; baseText: string; currentText: string; externalText: string;
  status: "unchanged" | "external_only" | "local_only" | "conflict" | "converged" | "word_merged"; impacts: string[];
  baseFigureCaption?: string; currentFigureCaption?: string; externalFigureCaption?: string;
  baseFigureAuthorExplanation?: string; currentFigureAuthorExplanation?: string; externalFigureAuthorExplanation?: string;
  wordRevisions?: readonly ManuscriptExternalWordRevision[];
  wordMerge?: ManuscriptWordMerge;
}
export interface ManuscriptExternalComparison {
  snapshot: ManuscriptExternalSnapshotView;
  head: { draftId: string; adoption: ManuscriptAdoption };
  previewHash: string;
  blocks: ManuscriptExternalComparisonBlock[];
  unmapped: { id: string; text: string; reason: string; locator?: string }[];
  unsupported: { code: string; message: string; locator?: string }[];
  warnings: { code: string; message: string; locator?: string }[];
}

/** Manuscripts are immutable, versioned managed-material candidates. Adoption remains a Review effect. */
export class KernelManuscripts {
  readonly materials: KernelMaterials;
  readonly figures: KernelFigures;
  constructor(readonly db: StorageDatabase, readonly projectId: string) { this.materials = new KernelMaterials(db, projectId); this.figures = new KernelFigures(db, projectId); }

  /** Verify the immutable report, its adopted bytes and the user's actual receipt. */
  private adoptedReproduction(reportId: string) {
    const report = new KernelReproduction(this.db, this.projectId).reportView({ reportId });
    if (!report.verified || !report.adoption) agentFail("authority_required");
    const adoption = report.adoption, adopted = this.materials.read({ artifactId: adoption.artifactId, revisionId: adoption.revisionId });
    if (adopted.material.candidateId !== adoption.candidateId || adopted.material.parsed.digest !== adoption.digest || adopted.text !== report.markdown) agentFail("result_unproven");
    const repositories = createKernelRepositories(this.db), receipts = this.db.all<{ receipt_id: string; data: string }>("SELECT receipt_id,data FROM research_transition_receipts WHERE project_id=?", this.projectId).flatMap((row) => {
      try {
        const candidateReceipt = parseKernelReceipt(JSON.parse(row.data));
        if (!candidateReceipt.resultingObjects.some((item) => item.kind === "artifact" && item.id === adoption.artifactId) || !candidateReceipt.resultingObjects.some((item) => item.kind === "revision" && item.id === adoption.revisionId)) return [];
        const receipt = repositories.receipts.getById(this.projectId, row.receipt_id);
        if (receipt?.id !== row.receipt_id || receipt.projectId !== this.projectId || !receipt.reviewId || !["register_material", "append_revision"].includes(receipt.effectKind) || !receipt.resultingObjects.some((item) => item.kind === "artifact" && item.id === adoption.artifactId) || !receipt.resultingObjects.some((item) => item.kind === "revision" && item.id === adoption.revisionId)) return [];
        const review = repositories.reviews.getById(this.projectId, receipt.reviewId);
        if (review?.id !== receipt.reviewId || review.projectId !== this.projectId || review.status !== "committed" || review.terminalOutcome?.receiptId !== receipt.id || review.terminalOutcome.kind !== receipt.effectKind || kernelHash(review.terminalOutcome.resultingObjects) !== kernelHash(receipt.resultingObjects)) return [];
        const effect = review.effectDraft;
        if (!effect && !review.bodyRedaction) return [];
        if (effect && (effect.effectId !== receipt.effectId || effect.effectKind !== receipt.effectKind || effect.authorityCommandId !== receipt.authorityCommandId || effect.previewHash !== receipt.previewHash || effect.actorId !== undefined && effect.actorId !== receipt.actorId)) return [];
        return [receipt.id];
      } catch { return []; }
    });
    if (receipts.length !== 1) agentFail("receipt_mismatch");
    return { report, receiptId: receipts[0] ?? agentFail("receipt_mismatch") };
  }

  private reproductionRelation(old: ReturnType<KernelManuscripts["adoptedReproduction"]>["report"], next: ReturnType<KernelManuscripts["adoptedReproduction"]>["report"]) {
    const prior = old.contract.contract.targets, later = next.contract.contract.targets;
    const shared = prior.flatMap((target) => { const match = later.find((item) => item.id === target.id); return match ? [{ target, match }] : []; });
    const related = old.contract.groupId === next.contract.groupId && shared.length > 0 && shared.every(({ target, match }) => target.source && match.source && kernelHash(target.source) === kernelHash(match.source));
    return { relation: related ? "related" as const : "uncertain" as const, reason: related
      ? "Same contract group and matching target identities with exact paper sources; changes still require author review."
      : "The contract group, target identities or exact paper sources do not establish a complete relationship. The author must explicitly confirm this selection." };
  }
  private reproductionCandidates(old: ReturnType<KernelManuscripts["adoptedReproduction"]>["report"]) {
    const rows = this.db.all<{ candidate_id: string; status: string }>("SELECT candidate_id,status FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'reproduction:report:%' ORDER BY rowid", this.projectId),
      candidates: ManuscriptReproductionCandidate[] = [], issues: ManuscriptReproductionCandidateIssue[] = [];
    let unresolvedReportCount = 0;
    for (const row of rows) {
      if (row.candidate_id === old.id) continue;
      try {
        if (row.status === "forgotten") { unresolvedReportCount += 1; continue; }
        const next = new KernelReproduction(this.db, this.projectId).reportView({ reportId: row.candidate_id }), relationship = this.reproductionRelation(old, next);
        const markIssue = (status: ManuscriptReproductionCandidateIssue["status"], reason: string) => {
          if (relationship.relation === "related") issues.push({ reportId: next.id, status, reason });
          else unresolvedReportCount += 1;
        };
        if (!next.verified) { markIssue("unverifiable", "A related report's frozen comparison or execution cannot be verified."); continue; }
        if (!next.adoption) { markIssue("not_adopted", "A related report exists but has not been adopted by the author."); continue; }
        try { this.adoptedReproduction(next.id); }
        catch { markIssue("unverifiable", "A related report's adopted material or receipt cannot be verified."); continue; }
        candidates.push({ reportId: next.id, contractId: next.contract.id, groupId: next.contract.groupId, ...relationship, targetIds: next.contract.contract.targets.map((target) => target.id) });
      } catch { unresolvedReportCount += 1; }
    }
    return { candidates, issues, unresolvedReportCount };
  }
  /** @internal */
  reproductionComparison(oldId: string, newId: string) {
    const previous = this.adoptedReproduction(oldId), next = this.adoptedReproduction(newId), relationship = this.reproductionRelation(previous.report, next.report);
    const snapshot = ({ report, receiptId }: typeof previous) => ({ reportId: report.id, contractId: report.contract.id, groupId: report.contract.groupId, contractDigest: report.contract.digest,
      artifactId: report.adoption?.artifactId ?? agentFail("authority_required"), revisionId: report.adoption?.revisionId ?? agentFail("authority_required"), reportDigest: report.adoption?.digest ?? agentFail("authority_required"),
      receiptId, runId: report.value.runId, timing: report.value.timing, sourceRef: report.value.sourceRef, executionStatus: report.value.comparison.executionStatus, markdown: report.markdown });
    const oldTargets = previous.report.contract.contract.targets, newTargets = next.report.contract.contract.targets;
    const targetIds = uniq([...oldTargets.map((target) => target.id), ...newTargets.map((target) => target.id)], (item) => item);
    const targets = targetIds.map((targetId) => {
      const oldTarget = oldTargets.find((target) => target.id === targetId), newTarget = newTargets.find((target) => target.id === targetId), oldRow = previous.report.value.comparison.rows.find((row) => row.targetId === targetId), newRow = next.report.value.comparison.rows.find((row) => row.targetId === targetId);
      const fields: string[] = [];
      if (kernelHash(oldTarget?.rule ?? null) !== kernelHash(newTarget?.rule ?? null)) fields.push("rule");
      if (kernelHash(oldTarget?.mapping ?? null) !== kernelHash(newTarget?.mapping ?? null) ||
          kernelHash(oldTarget?.olsMapping ?? null) !== kernelHash(newTarget?.olsMapping ?? null)) fields.push("direction_or_mapping");
      if (kernelHash(previous.report.contract.contract.ols ?? null) !== kernelHash(next.report.contract.contract.ols ?? null)) fields.push("model_conditions_or_selection");
      if (kernelHash(oldTarget?.source ?? null) !== kernelHash(newTarget?.source ?? null)) fields.push("source");
      if (kernelHash(oldTarget ?? null) !== kernelHash(newTarget ?? null)) fields.push("target");
      if (kernelHash(oldRow ?? null) !== kernelHash(newRow ?? null)) fields.push("comparison");
      return { targetId, relation: oldTarget && newTarget ? "matched" as const : oldTarget ? "removed" as const : "added" as const,
        old: oldTarget ? { target: oldTarget, comparison: oldRow ?? null } : null, new: newTarget ? { target: newTarget, comparison: newRow ?? null } : null, changedFields: fields };
    });
    return { ...relationship, old: snapshot(previous), new: snapshot(next), targets };
  }

  /** Build manuscript evidence only from a verified, exact adopted figure revision. */
  private adoptedFigure(ref: { artifactId: string; revisionId: string }) {
    return withMaterialVerificationMemo(this.db, this.projectId, "manuscript-figure:" + JSON.stringify([ref.artifactId, ref.revisionId]),
      () => this.verifyAdoptedFigure(ref));
  }
  private verifyAdoptedFigure(ref: { artifactId: string; revisionId: string }) {
    const read = this.figures.readAdopted(ref), figure = read.document;
    if (!read.adoption || figure.projectId !== this.projectId || read.adoption.artifactId !== ref.artifactId || read.adoption.revisionId !== ref.revisionId)
      agentFail("result_unproven");
    const sources = figureResultsSources(figure.spec), runs = new KernelResults(this.db, this.projectId).runs;
    const resultSources = sources.map(source => {
      const ref = parseResultsSourceRef(source.ref), projection = resolveResultsSource(runs, ref);
      if (kernelHash(projection) !== kernelHash(source.projection) || source.projectionDigest !== kernelHash(source.projection)) agentFail("result_unproven");
      const plotSource = figure.plotData.kind === "group-mean-comparison"
        ? source.role === "old" ? figure.plotData.sources.old : source.role === "new" ? figure.plotData.sources.new : agentFail("result_unproven")
        : { sourceId: figure.plotData.sourceId, ref: figure.plotData.sourceRef, projectionDigest: figure.plotData.projectionDigest };
      if (plotSource.sourceId !== source.sourceId || kernelHash(plotSource.ref) !== kernelHash(ref) || plotSource.projectionDigest !== source.projectionDigest) agentFail("result_unproven");
      return projection;
    });
    const resultRefs = sources.map(source => parseResultsSourceRef(source.ref));
    const bindings = uniq([...figureBindings(figure.plotData)], binding => binding.id);
    for (const binding of bindings) {
      const projection = resultSources.find(source => source.sourceId === binding.sourceId) ?? agentFail("result_unproven");
      const canonical = buildResultsBindings(projection, [binding.metric], binding.group === null ? [] : [binding.group], binding.groupKind === "missing").find(candidate => candidate.id === binding.id);
      if (!canonical || kernelHash(canonical) !== kernelHash(binding)) agentFail("result_unproven");
    }
    return { read, figure, resultRefs, resultSources, bindings };
  }

  /** @internal */
  figureSummary(ref: { artifactId: string; revisionId: string }) {
    const { figure } = this.adoptedFigure(ref);
    const sources = figureResultsSources(figure.spec).map(({ role, sourceId, ref: sourceRef, projection, projectionDigest }) => {
      const method = projection.method, preparation = "preparation" in method ? method.preparation : null;
      return { role, sourceRef, source: { sourceId, method: { id: method.id, version: method.version, variables: method.variables, missing: method.missing, duplicates: method.duplicates,
        ...(method.id === "welch-two-sample" ? { comparison: method.comparison, independence: method.independence, algorithm: method.algorithm } : method.id === "ols-hc3" ? { independence: method.independence, algorithm: method.algorithm } : {}) },
        preparation: preparation ? { numericConversion: preparation.numericConversion, missingMarkers: preparation.missingMarkers, dictionary: preparation.dictionary } : null,
        preparationCommitment: projection.preparationCommitment ?? null, projectionDigest } };
    });
    const first = sources[0] ?? agentFail("result_unproven"), plotData = figure.plotData;
    const values = plotData.kind === "group-mean-comparison"
      ? plotData.rows.flatMap(row => [row.old, row.new].map(side => ({ identity: row.identity, role: side.role, label: `${row.label} (${side.role === "old" ? plotData.oldLabel : plotData.newLabel})`,
        rawValue: side.rawValue, valueDisplay: side.valueDisplay, effectiveN: side.effectiveN, unit: side.binding?.unit ?? null, undefinedReason: side.reason })))
      : plotData.points.map(point => ({ label: point.label, rawValue: point.rawValue, valueDisplay: point.valueDisplay, effectiveN: point.effectiveN, unit: point.unit, undefinedReason: point.undefinedReason, ...(point.binding.termId ? { termId: point.binding.termId } : {}), ...(point.binding.modelId ? { modelId: point.binding.modelId } : {}), ...(point.contrastInterval ? { confidenceLevel: point.contrastInterval.confidenceLevel, lower: point.contrastInterval.lower, upper: point.contrastInterval.upper } : {}) }));
    return {
      figureRef: { artifactId: ref.artifactId, revisionId: ref.revisionId }, title: figure.spec.title, caption: figure.spec.caption,
      altText: figure.spec.altText, authorExplanation: figure.spec.authorExplanation, metric: figure.plotData.metric,
      ...(figure.spec.kind === "group-mean-comparison" || figure.spec.termId === undefined ? {} : { termId: figure.spec.termId }),
      groups: figure.spec.groups, sourceRef: first.sourceRef, source: first.source,
      ...(figure.spec.kind === "group-mean-comparison" ? { sources } : {}), values,
      plotDataDigest: figure.plotData.plotDataDigest, specDigest: kernelHash(figure.spec), svgDigest: figure.assets.svg.digest, svgBytes: figure.assets.svg.bytes,
      pngDigest: figure.assets.png.digest, pngBytes: figure.assets.png.bytes, pngWidth: figure.assets.png.width, pngHeight: figure.assets.png.height,
    };
  }

  private rows() {
    const exists = this.db.get("SELECT name FROM sqlite_schema WHERE name='research_material_candidates'");
    if (!exists) return [] as { candidate_id: string; request_id: string; status: string }[];
    return this.db.all<{ candidate_id: string; request_id: string; status: string }>(
      "SELECT candidate_id,request_id,status FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'manuscript:%' ORDER BY rowid", this.projectId,
    );
  }
  private docs(manuscriptId?: string) {
    return withMaterialVerificationMemo(this.db, this.projectId, "manuscript-documents:" + (manuscriptId ?? ""), () => this.readDocuments(manuscriptId));
  }
  private readDocuments(manuscriptId?: string) {
    const found: { candidate: MaterialCandidate; document: ManuscriptDocument; requestId: string; status: string }[] = [];
    const draftPrefix = manuscriptId ? `${requestPrefix}draft:${manuscriptId}:` : `${requestPrefix}draft:`;
    const rows = this.rows().filter(row => row.request_id.startsWith(draftPrefix)), candidates = this.materials.candidates(rows.map(row => row.candidate_id));
    for (const [index, row] of rows.entries()) {
      try {
        const candidate = candidates[index]; if (!candidate) agentFail("corrupt_state");
        const raw = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")) as unknown;
        if (!raw || typeof raw !== "object" || (raw as Record<string, unknown>).format !== "sestina-manuscript-draft") continue;
        const document = parseManuscriptDocument(raw, this.projectId);
        if (manuscriptId && document.manuscriptId !== manuscriptId) continue;
        if (row.request_id !== `${requestPrefix}draft:${document.manuscriptId}:${document.draftId}`) continue;
        found.push({ candidate, document, requestId: row.request_id, status: row.status });
      } catch (error) {
        if (row.request_id.startsWith(`${requestPrefix}draft:`)) throw error;
      }
    }
    return found;
  }
  private doc(manuscriptId: string, draftId?: string) {
    kernelId(manuscriptId, "rman_"); if (draftId !== undefined) agentId(draftId);
    return withMaterialVerificationMemo(this.db, this.projectId, "manuscript-record:" + JSON.stringify([manuscriptId, draftId]),
      () => this.readDocument(manuscriptId, draftId));
  }
  private readDocument(manuscriptId: string, draftId?: string) {
    let record: ReturnType<KernelManuscripts["docs"]>[number] | undefined;
    if (draftId) {
      const requestId = `${requestPrefix}draft:${manuscriptId}:${draftId}`,
        exists = this.db.get("SELECT name FROM sqlite_schema WHERE name='research_material_candidates'"),
        row = exists ? this.db.get<{ candidate_id: string; request_id: string; status: string }>(
          "SELECT candidate_id,request_id,status FROM research_material_candidates WHERE project_id=? AND request_id=?", this.projectId, requestId,
        ) : null;
      if (row?.request_id !== requestId) agentFail("relation_mismatch");
      const candidate = this.materials.candidate(row.candidate_id), raw = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")) as unknown;
      if (candidate.projectId !== this.projectId || !raw || typeof raw !== "object" || (raw as Record<string, unknown>).format !== "sestina-manuscript-draft") agentFail("relation_mismatch");
      const document = parseManuscriptDocument(raw, this.projectId);
      if (document.manuscriptId !== manuscriptId || document.draftId !== draftId) agentFail("relation_mismatch");
      record = { candidate, document, requestId, status: row.status };
    } else record = this.docs(manuscriptId).at(-1);
    if (!record) agentFail("relation_mismatch");
    return record;
  }
  private externalSnapshotRecord(candidateId: unknown, storedPresentation = false) {
    if (typeof candidateId !== "string" || !/^mat_[a-f0-9]{32}$/.test(candidateId)) agentFail("invalid_record");
    const row = this.rows().find((item) => item.candidate_id === candidateId);
    if (!row?.request_id.startsWith(externalSnapshotPrefix)) agentFail("relation_mismatch");
    return withMaterialVerificationMemo(this.db, this.projectId, `manuscript-external-snapshot:${candidateId}:${storedPresentation}`, () => {
      const candidate = this.materials.candidate(candidateId), json = this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8");
      let snapshot: ManuscriptExternalSnapshot;
      try { snapshot = parseManuscriptExternalSnapshot(JSON.parse(json), this.projectId); } catch { return agentFail("corrupt_state"); }
      if (row.request_id !== externalSnapshotRequest(snapshot.snapshotId) || candidate.projectId !== this.projectId ||
        kernelHash(candidate.material.derivedFromCandidateIds ?? []) !== kernelHash([snapshot.rawCandidateId, snapshot.baseline.candidateId])) agentFail("corrupt_state");
      const raw = this.materials.candidate(snapshot.rawCandidateId), rawBytes = this.materials.blob(raw.material.original.digest, raw.material.original.bytes);
      const baseline = this.doc(snapshot.manuscriptId, snapshot.baseline.draftId);
      if (baseline.candidate.id !== snapshot.baseline.candidateId) agentFail("corrupt_state");
      const expectedRawSources = [snapshot.baseline.candidateId, ...this.externalSourceCandidateIds(baseline.document)].sort();
      if (raw.material.original.digest !== snapshot.rawDigest || byteDigest(rawBytes) !== snapshot.rawDigest ||
        kernelHash(raw.material.derivedFromCandidateIds ?? []) !== kernelHash(expectedRawSources)) agentFail("source_changed");
      const adoption = this.adoptionFor(snapshot.manuscriptId, snapshot.baseline.draftId);
      if (adoption?.artifactId !== snapshot.baseline.artifactId || adoption.revisionId !== snapshot.baseline.revisionId ||
        adoption.receiptId !== snapshot.baseline.receiptId || adoption.revisionDigest !== snapshot.baseline.revisionDigest) agentFail("authority_required");
      const identity = { manuscriptId: snapshot.manuscriptId, draftId: snapshot.baseline.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId };
      let projection = this.exportProjectionInVerificationScope(identity, storedPresentation ? "stored" : "current");
      if (!storedPresentation && projection.projectionHash !== snapshot.baseline.projectionHash)
        projection = this.exportProjectionInVerificationScope(identity, "stored");
      if (projection.projectionHash !== snapshot.baseline.projectionHash && this.hasExportedAuthorStatements(projection))
        projection = this.exportProjectionInVerificationScope(identity, "legacy");
      if (projection.projectionHash !== snapshot.baseline.projectionHash) agentFail("manuscript_binding_changed");
      return { candidate, snapshot, raw, rawBytes, baseline, projection };
    });
  }
  private externalSavedDrafts(snapshotCandidateId: string, snapshot: ManuscriptExternalSnapshot) {
    const rows = this.rows(), saved = new Set<string>(), savedCandidates = new Set<string>();
    const history: ManuscriptWordHistoryRecord[] = [], wordSelections = new Map<string, string[]>(),
      wordBlocks = snapshot.blocks.filter(block => block.wordRevisions?.length),
      knownRevisionIds = new Set(wordBlocks.flatMap(block => (block.wordRevisions ?? []).map(revision => revision.id)));
    let incomplete = false;
    for (const row of rows) {
      if (!row.request_id.startsWith(`${externalSavePrefix}${snapshot.snapshotId}:`)) continue;
      try {
        const candidate = this.materials.candidate(row.candidate_id), raw = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")) as Record<string, unknown>;
        if (raw.format !== "sestina-manuscript-external-save" || raw.schemaVersion !== "1.0.0" || raw.snapshotCandidateId !== snapshotCandidateId || raw.snapshotId !== snapshot.snapshotId ||
          raw.manuscriptId !== snapshot.manuscriptId || raw.rawCandidateId !== snapshot.rawCandidateId || !candidate.material.derivedFromCandidateIds?.includes(snapshotCandidateId)) agentFail("corrupt_state");
        if (raw.changed === false) continue;
        if (raw.changed !== true || typeof raw.draftId !== "string" || typeof raw.headDraftId !== "string") agentFail("corrupt_state");
        const draft = this.doc(snapshot.manuscriptId, raw.draftId), wordRevisionIds = [...parseManuscriptExternalWordRevisionIds(raw.wordRevisionIds)],
          resolutions = parseManuscriptExternalResolutions(raw.resolutions), mappings = parseManuscriptExternalMappings(raw.mappings);
        if (draft.document.parentDraftId !== raw.headDraftId || draft.document.previousDraftId !== raw.headDraftId ||
          !draft.candidate.material.derivedFromCandidateIds?.includes(snapshotCandidateId) || !candidate.material.derivedFromCandidateIds.includes(draft.candidate.id) ||
          wordRevisionIds.some(revisionId => !knownRevisionIds.has(revisionId)) ||
          kernelHash({ candidateId: snapshotCandidateId, expectedHeadDraftId: raw.headDraftId, previewHash: raw.previewHash, mappings, resolutions,
            ...(wordRevisionIds.length ? { wordRevisionIds } : {}) }) !== raw.inputHash) agentFail("corrupt_state");
        saved.add(raw.draftId);
        savedCandidates.add(draft.candidate.id);
        if (!wordRevisionIds.length) {
          if (wordBlocks.some(block => resolutions.some(choice => choice.sectionId === block.sectionId && choice.blockId === block.blockId && choice.choice !== "local"))) incomplete = true;
          continue;
        }
        if (wordSelections.has(raw.draftId)) continue;
        wordSelections.set(raw.draftId, wordRevisionIds);
        const draftId = raw.draftId;
        try {
          const artifact = this.materials.list().artifacts.find(item => item.id === snapshot.baseline.artifactId),
            marker = artifact?.revisions.find(item => item.managedMaterial?.manuscript?.draftId === draftId),
            adoption = this.adoptionFor(snapshot.manuscriptId, draftId);
          if (!adoption || adoption.artifactId !== artifact?.id || adoption.revisionId !== marker?.id || artifact.tombstone) {
            history.push({ draftId, wordRevisionIds, kind: marker || adoption || !artifact || artifact.tombstone ? "unconfirmed" : "draft" });
            continue;
          }
          const parentAdoption = this.adoptionFor(snapshot.manuscriptId, raw.headDraftId);
          if (!parentAdoption || marker.parentRevisionId !== parentAdoption.revisionId || parentAdoption.artifactId !== artifact.id) agentFail("corrupt_state");
          const parent = this.doc(snapshot.manuscriptId, raw.headDraftId).document, baseline = this.doc(snapshot.manuscriptId, snapshot.baseline.draftId).document,
            applied = new Set<string>();
          for (const block of wordBlocks) {
            const selected = (block.wordRevisions ?? []).filter(revision => wordRevisionIds.includes(revision.id));
            if (!selected.length || !resolutions.some(choice => choice.sectionId === block.sectionId && choice.blockId === block.blockId && choice.choice === "external")) continue;
            const baseBlock = flatten(baseline).find(entry => entry.section.id === block.sectionId && entry.block.id === block.blockId),
              parentBlock = flatten(parent).find(entry => entry.block.id === block.blockId),
              savedBlock = flatten(draft.document).find(entry => entry.block.id === block.blockId);
            if (!baseBlock || !parentBlock || !savedBlock || block.baseText !== baseBlock.block.text) continue;
            const sourceMatches = blockAuthority(baseBlock.section.id, baseBlock.block, true) === blockAuthority(parentBlock.section.id, parentBlock.block, true) &&
              blockAuthority(parentBlock.section.id, parentBlock.block, true) === blockAuthority(savedBlock.section.id, savedBlock.block, true),
              merge = mergeManuscriptWordRevisions(block.baseText, parentBlock.block.text, selected, sourceMatches);
            if (merge.kind === "merged" && merge.text !== parentBlock.block.text && merge.text === savedBlock.block.text) for (const revision of selected) applied.add(revision.id);
          }
          const adopted = wordRevisionIds.filter(revisionId => applied.has(revisionId)), unknown = wordRevisionIds.filter(revisionId => !applied.has(revisionId));
          if (adopted.length) history.push({ draftId, wordRevisionIds: adopted, kind: "adopted", adoption });
          if (unknown.length) history.push({ draftId, wordRevisionIds: unknown, kind: "unconfirmed" });
        } catch { history.push({ draftId, wordRevisionIds, kind: "unconfirmed" }); }
      } catch { incomplete = true; }
    }
    if (knownRevisionIds.size && !incomplete) {
      incomplete = rows.some(row => {
        if (!row.request_id.startsWith(`${requestPrefix}draft:${snapshot.manuscriptId}:`) || savedCandidates.has(row.candidate_id)) return false;
        try { return this.materials.candidate(row.candidate_id).material.derivedFromCandidateIds?.includes(snapshotCandidateId) ?? false; }
        catch { return true; }
      });
    }
    return { savedDraftIds: [...saved], ...(wordSelections.size ? { savedWordSelections: [...wordSelections].map(([draftId, wordRevisionIds]) => ({ draftId, wordRevisionIds })) } : {}),
      ...(history.length ? { wordRevisionHistory: history } : {}), ...(knownRevisionIds.size && incomplete ? { wordRevisionHistoryIncomplete: true as const } : {}) };
  }
  private externalSnapshotView(candidateId: string, snapshot: ManuscriptExternalSnapshot): ManuscriptExternalSnapshotView {
    const issue = (value: ManuscriptExternalSnapshot["unsupported"][number]) => ({ code: value.code, message: value.message, ...(externalLocator(value.locator) ? { locator: externalLocator(value.locator) } : {}) }),
      unmapped = snapshot.unmapped.map(value => ({ id: value.id, text: value.text, reason: value.reason, ...(externalLocator(value.locator) ? { locator: externalLocator(value.locator) } : {}) }));
    const saved = this.externalSavedDrafts(candidateId, snapshot);
    return { candidateId, snapshotId: snapshot.snapshotId, format: snapshot.fileFormat, name: snapshot.name, createdAt: snapshot.createdAt, rawDigest: snapshot.rawDigest,
      parserVersion: snapshot.parserVersion, baseline: { manuscriptId: snapshot.manuscriptId, draftId: snapshot.baseline.draftId, artifactId: snapshot.baseline.artifactId,
        revisionId: snapshot.baseline.revisionId, receiptId: snapshot.baseline.receiptId, revisionDigest: snapshot.baseline.revisionDigest },
      authorMetadata: snapshot.authorMetadata, comments: snapshot.comments, unmapped, unsupported: snapshot.unsupported.map(issue), warnings: snapshot.warnings.map(issue),
      ...saved };
  }
  private externalFormalHead(snapshot: ManuscriptExternalSnapshot) {
    const artifact = this.materials.list().artifacts.find(item => item.id === snapshot.baseline.artifactId && item.kind === "manuscript");
    if (!artifact?.activeRevisionId) agentFail("authority_required");
    const revision = artifact.revisions.find(item => item.id === artifact.activeRevisionId), marker = revision?.managedMaterial?.manuscript;
    if (!revision || marker?.manuscriptId !== snapshot.manuscriptId) agentFail("authority_required");
    const record = this.doc(snapshot.manuscriptId, marker.draftId), adoption = this.adoptionFor(snapshot.manuscriptId, marker.draftId);
    if (adoption?.artifactId !== artifact.id || adoption.revisionId !== revision.id || adoption.revisionId !== artifact.activeRevisionId) agentFail("authority_required");
    this.validateDocumentEvidence(record.document);
    return { record, adoption };
  }
  private validateExternalReflowDraft(record: { candidate: MaterialCandidate; document: ManuscriptDocument }) {
    const rows = this.rows(), directSources = new Set(record.candidate.material.derivedFromCandidateIds ?? []),
      externalSnapshotParent = rows.some(row => directSources.has(row.candidate_id) && row.request_id.startsWith(externalSnapshotPrefix));
    if (!externalSnapshotParent) return false;
    for (const row of rows) {
      if (!row.request_id.startsWith(externalSavePrefix)) continue;
      let candidate: MaterialCandidate;
      try { candidate = this.materials.candidate(row.candidate_id); } catch { continue; }
      if (!candidate.material.derivedFromCandidateIds?.includes(record.candidate.id)) continue;
      let receipt: Record<string, unknown>;
      try { receipt = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")) as Record<string, unknown>; }
      catch { return agentFail("corrupt_state"); }
      if (candidate.projectId !== this.projectId || receipt.format !== "sestina-manuscript-external-save" || receipt.schemaVersion !== "1.0.0" || receipt.changed !== true ||
        receipt.manuscriptId !== record.document.manuscriptId || receipt.draftId !== record.document.draftId || typeof receipt.snapshotCandidateId !== "string" ||
        !/^mat_[a-f0-9]{32}$/.test(receipt.snapshotCandidateId) || typeof receipt.snapshotId !== "string" || !/^[a-f0-9]{64}$/.test(receipt.snapshotId) ||
        typeof receipt.headDraftId !== "string" || typeof receipt.previewHash !== "string" || !/^[a-f0-9]{64}$/.test(receipt.previewHash) ||
        typeof receipt.inputHash !== "string" || !/^[a-f0-9]{64}$/.test(receipt.inputHash) || receipt.rawCandidateId === undefined ||
        !new RegExp(`^${externalSavePrefix}${receipt.snapshotId}:[a-f0-9]{32}$`).test(row.request_id)) agentFail("corrupt_state");
      agentId(receipt.headDraftId);
      const stored = this.externalSnapshotRecord(receipt.snapshotCandidateId), expectedSources = [stored.candidate.id, record.candidate.id].sort();
      if (stored.snapshot.snapshotId !== receipt.snapshotId || stored.snapshot.manuscriptId !== record.document.manuscriptId || stored.snapshot.rawCandidateId !== receipt.rawCandidateId ||
        kernelHash([...(candidate.material.derivedFromCandidateIds ?? [])].sort()) !== kernelHash(expectedSources) ||
        record.document.parentDraftId !== receipt.headDraftId || record.document.previousDraftId !== receipt.headDraftId) agentFail("corrupt_state");
      const mappings = parseManuscriptExternalMappings(receipt.mappings), resolutions = parseManuscriptExternalResolutions(receipt.resolutions),
        wordRevisionIds = parseManuscriptExternalWordRevisionIds(receipt.wordRevisionIds),
        input = { candidateId: stored.candidate.id, mappings, ...(wordRevisionIds.length ? { wordRevisionIds } : {}) };
      if (kernelHash({ candidateId: stored.candidate.id, expectedHeadDraftId: receipt.headDraftId, previewHash: receipt.previewHash, mappings, resolutions,
        ...(wordRevisionIds.length ? { wordRevisionIds } : {}) }) !== receipt.inputHash)
        agentFail("corrupt_state");
      let comparison = this.externalCompare(input);
      if (comparison.head.draftId !== receipt.headDraftId) agentFail("manuscript_binding_changed");
      if (comparison.previewHash !== receipt.previewHash) {
        comparison = withMaterialVerificationScope(this.db, this.projectId, () => this.externalCompareInVerificationScope(input, false, true));
      }
      if (wordRevisionIds.length && comparison.previewHash !== receipt.previewHash) {
        comparison = withMaterialVerificationScope(this.db, this.projectId, () => this.externalCompareInVerificationScope(input, true, true));
      }
      if (comparison.previewHash !== receipt.previewHash) agentFail("manuscript_binding_changed");
      this.validateExternalWordChoices(comparison.blocks, resolutions, wordRevisionIds);
      return true;
    }
    return agentFail("authority_required");
  }
  private externalSourceCandidateIds(document: ManuscriptDocument) {
    const refs = new Map<string, { artifactId: string; revisionId: string }>(), remember = (ref: { artifactId: string; revisionId: string } | undefined) => {
      if (ref) refs.set(`${ref.artifactId}:${ref.revisionId}`, ref);
    };
    for (const { block } of flatten(document)) {
      for (const ref of [...block.sourceRefs, ...block.citations.map(citation => citation.sourceRef), ...(block.citationRemaps ?? []).flatMap(remap => [remap.from.sourceRef, remap.to.sourceRef])]) remember(ref);
      remember(block.figureRef); remember(block.literatureMaterialRef); remember(block.resultMaterialRef);
    }
    remember(document.selection.literature ?? undefined); remember(document.selection.results ?? undefined);
    for (const ref of document.selection.revisionEvidence) remember(ref);
    const artifacts = new Map(this.materials.list().artifacts.map(artifact => [artifact.id, artifact])), candidates = new Set<string>();
    for (const ref of refs.values()) {
      const artifact = artifacts.get(ref.artifactId), revision = artifact?.revisions.find(item => item.id === ref.revisionId), candidateId = revision?.managedMaterial?.candidateId;
      if (!artifact || artifact.tombstone || !candidateId) agentFail("authority_required");
      candidates.add(candidateId);
    }
    if (candidates.size > 127) agentFail("manuscript_scope_violation");
    return [...candidates].sort();
  }
  private externalMappedBlocks(snapshot: ManuscriptExternalSnapshot, baseline: ManuscriptDocument, mappings: readonly ManuscriptExternalMapping[]) {
    const baselineBlocks = new Map(flatten(baseline).map(({ section, block }) => [`${section.id}\0${block.id}`, { section, block }])), mappedIds = new Set<string>(), mappedTargets = new Set<string>(), blocks: ManuscriptExternalFormatBlock[] = [], unmapped = snapshot.unmapped.map(item => ({ ...item }));
    const seenCandidateBlocks = new Set(snapshot.blocks.map(block => `${block.sectionId}\0${block.blockId}`));
    for (const external of snapshot.blocks) {
      const key = `${external.sectionId}\0${external.blockId}`, original = baselineBlocks.get(key);
      const mismatch = !original ? "block_identity_not_in_selected_baseline" : original.block.kind !== external.kind ? "block_kind_changed" : original.block.text !== external.baseText ? "baseline_text_mismatch" :
        original.block.kind === "figure" && ((external.baseFigureCaption !== undefined && external.baseFigureCaption !== (original.block.figureCaption ?? "")) || (external.baseFigureAuthorExplanation !== undefined && external.baseFigureAuthorExplanation !== (original.block.figureAuthorExplanation ?? ""))) ? "baseline_figure_text_mismatch" : undefined;
      if (external.anchorStatus !== "verified" || mismatch) {
        const reason = external.anchorStatus !== "verified" ? `anchor_${external.anchorStatus}` : mismatch ?? "unverified_mapping";
        const idValue = `unmapped_${kernelHash({ snapshotId: snapshot.snapshotId, key, reason, locator: external.locator }).slice(0, 32)}`;
        if (!unmapped.some(item => item.id === idValue)) unmapped.push({ id: idValue, text: external.externalText, reason, locator: external.locator });
        continue;
      }
      blocks.push(external); mappedIds.add(key);
    }
    for (const { section, block } of flatten(baseline)) if (!mappedIds.has(`${section.id}\0${block.id}`) && !seenCandidateBlocks.has(`${section.id}\0${block.id}`)) {
      const idValue = `unmapped_${kernelHash({ snapshotId: snapshot.snapshotId, sectionId: section.id, blockId: block.id, reason: "baseline_block_not_present" }).slice(0, 32)}`;
      if (!unmapped.some(item => item.id === idValue)) unmapped.push({ id: idValue, text: "", reason: "baseline_block_not_present; absence does not establish deletion", locator: { sectionId: section.id, blockId: block.id } });
    }
    const byUnmapped = new Map(unmapped.map(item => [item.id, item]));
    for (const mapping of mappings) {
      const source = byUnmapped.get(mapping.unmappedId), targetKey = `${mapping.sectionId}\0${mapping.blockId}`, target = baselineBlocks.get(targetKey);
      if (!source || !target || target.block.kind === "figure" || mappedTargets.has(targetKey) || blocks.some(block => block.sectionId === mapping.sectionId && block.blockId === mapping.blockId)) agentFail("relation_mismatch");
      const locatorRecord = (() => {
        if (typeof source.locator !== "string") return source.locator;
        try { const parsed: unknown = JSON.parse(source.locator); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined; }
        catch { return undefined; }
      })();
      const locatorNodeKind = typeof locatorRecord?.nodeKind === "string" ? locatorRecord.nodeKind : (typeof source.locator === "string"
        ? /^docx:(paragraph|table-cell):\d+$/.exec(source.locator)?.[1]?.replace("table-cell", "table_cell")
        : undefined);
      let sourceBlock: ManuscriptExternalFormatBlock | undefined;
      if (source.reason.startsWith("anchor_")) sourceBlock = snapshot.blocks.find(block => externalLocator(block.locator) === externalLocator(source.locator));
      const safeDocxIssues = new Set(["missing_anchor", "duplicate_anchor", "moved_anchor", "unanchored_docx_text"]);
      const docxUnsafe = snapshot.fileFormat === "docx" && snapshot.unsupported.some(issue => !safeDocxIssues.has(issue.code));
      const legacyMarkdown = source.reason === "legacy_markdown_requires_explicit_block_mapping" && snapshot.fileFormat === "markdown" && snapshot.blocks.length === 0;
      const legacyDocx = source.reason === "legacy_docx_candidate_requires_manual_mapping" && snapshot.fileFormat === "docx" && snapshot.blocks.length === 0 &&
        (locatorNodeKind === "paragraph" || locatorNodeKind === "table_cell") && source.text.trim().length > 0;
      const repairedAnchor = Boolean(sourceBlock && sourceBlock.kind !== "figure" && sourceBlock.kind === target.block.kind &&
        ["missing", "moved"].includes(sourceBlock.anchorStatus) && source.reason === `anchor_${sourceBlock.anchorStatus}` && source.text.length > 0 &&
        (sourceBlock.anchorStatus !== "missing" || source.text !== sourceBlock.baseText));
      if (docxUnsafe || (!legacyMarkdown && !legacyDocx && !repairedAnchor)) agentFail("manuscript_scope_violation");
      const manual: ManuscriptExternalFormatBlock = { sectionId: target.section.id, blockId: target.block.id, kind: target.block.kind, baseText: target.block.text, externalText: source.text,
        locator: source.locator ?? { mapping: "user_selected", unmappedId: mapping.unmappedId }, anchorStatus: "legacy_unmapped", nodeKind: "manual_mapping" };
      blocks.push(manual); mappedTargets.add(targetKey); mappedIds.add(targetKey);
    }
    return { blocks, unmapped: unmapped.filter(item => !mappings.some(mapping => mapping.unmappedId === item.id)) };
  }
  /** Read only formally adopted identities for opinion selection. Opening an
   * actual passage or its evidence still requires the exact manuscript read. */
  opinionVersions() {
    const versions = [];
    const active = new Map<string, string | null>();
    for (const artifact of this.materials.registeredArtifacts()) {
      if (artifact.kind !== "manuscript" || artifact.tombstone) continue;
      for (const revision of artifact.revisions) {
        const marker = revision.managedMaterial?.manuscript;
        if (!marker) continue;
        const { manuscriptId, draftId } = marker;
        if (artifact.activeRevisionId === revision.id) {
          active.set(manuscriptId, active.has(manuscriptId) ? null : revision.id);
        }
        const { adoption, title, version } = this.deliveryVersion(manuscriptId, draftId);
        if (adoption?.artifactId !== artifact.id || adoption.revisionId !== revision.id) agentFail("receipt_mismatch");
        versions.push({ manuscriptId, draftId, title, version, artifactId: artifact.id,
          revisionId: revision.id, receiptId: adoption.receiptId });
      }
    }
    return { versions: versions.map(item => ({ ...item, current: active.get(item.manuscriptId) === item.revisionId })) };
  }
  deliveryVersion(manuscriptId: string, draftId: string) {
    const { document } = this.doc(manuscriptId, draftId);
    return { title: document.title, version: document.version, adoption: this.adoptionFor(manuscriptId, draftId) };
  }
  editChain(manuscriptId: string) {
    kernelId(manuscriptId, "rman_");
    const docs = this.docs(manuscriptId);
    const records = new Map(docs.map(record => [record.document.draftId, record]));
    const chain = [];
    let record = docs.at(-1) ?? agentFail("relation_mismatch");
    for (;;) {
      const { document } = record;
      if (!records.delete(document.draftId)) agentFail("corrupt_state");
      const adoption = this.adoptionFor(manuscriptId, document.draftId);
      chain.push({ document, adoption, candidateId: record.candidate.id });
      if (!document.parentDraftId) break;
      record = records.get(document.parentDraftId) ?? agentFail("corrupt_state");
    }
    return chain.reverse();
  }

  /** Return a verified draft and its exact parent candidates. The public
   * save(document) path cannot create, edit or carry an author operation. */
  prepareAuthorEdit(manuscriptId: string, draftId: string, authorEdit: ManuscriptEditRecord, edits: readonly ManuscriptEditInput[]) {
    const latest = this.doc(manuscriptId).document;
    if (latest.draftId !== (authorEdit.retainedDraftId ?? authorEdit.baseDraftId) || this.pendingFor(manuscriptId, latest.draftId))
      agentFail("stale_revision");
    const base = this.doc(manuscriptId, authorEdit.baseDraftId);
    const previous = base.document;
    const byBlock = new Map(edits.map(edit => [edit.blockId, edit]));
    const sections = previous.sections.map(section => ({ ...section, blocks: section.blocks.map((block): ManuscriptBlock => {
      const edit = byBlock.get(block.id);
      if (!edit) return block;
      if (!manuscriptEditAllowed(block) || !sameManuscriptFields(block.text, edit.text)) agentFail("manuscript_scope_violation");
      const source = this.projectBlock(previous, block.id) ?? agentFail("manuscript_binding_changed");
      const retained = block.statementReview && manuscriptStatementReviewTextMatches(edit.text, block.statementReview.text);
      // Keep the frozen computation and its references. A rewritten account
      // of an executed procedure is the author's prose, never an execution.
      return { ...block, text: edit.text,
        basis: block.basis === "missing" || block.kind === "methods" ? "author_claim" : block.basis,
        bindingStatus: "unverified", updateStatus: "current", editKind: "interpretation",
        ...(!retained && block.statementReview ? { statementReview: undefined } : {}),
        editOrigin: { kind: "author", runId: null, candidateId: null, baseDraftId: previous.draftId, baseBlockDigest: source.blockDigest } };
    }) }));
    const version = this.docs(manuscriptId).reduce((value, row) => Math.max(value, row.document.version), latest.version) + 1;
    const document = parseManuscriptDocument({ ...previous, draftId, version,
      parentDraftId: previous.draftId, previousDraftId: previous.draftId, sections, authorEdit }, this.projectId);
    this.validateDocumentEvidence(document);
    const origins = authorEdit.reply ? [authorEdit.reply.roundCandidateId, authorEdit.reply.draftCandidateId] : [];
    if (authorEdit.collation) origins.push(authorEdit.collation.candidateId);
    return { document, derivedFromCandidateIds: [...new Set([...this.documentCandidateDependencies(document, base.candidate.id), ...origins])] };
  }
  preparePaperCorrection(manuscriptId: string, draftId: string, operation: ManuscriptEditRecord, input: PaperInput) {
    const base = this.doc(manuscriptId);
    if (base.document.draftId !== operation.baseDraftId || this.pendingFor(manuscriptId, operation.baseDraftId))
      agentFail("stale_revision");
    const document = this.paperDocument(base.document, draftId, operation, input);
    this.validateDocumentEvidence(document);
    const parents = this.documentCandidateDependencies(document, base.candidate.id);
    for (const ref of [input.figure, input.results]) parents.push(this.materials.read(ref).material.candidateId);
    return { document, derivedFromCandidateIds: [...new Set(parents)] };
  }

  /** Rebuild on Review from the exact formal parent and the two new formal
   * objects. No section, author association or copy of a table is trusted. */
  private paperDocument(parent: ManuscriptDocument, draftId: string, operation: ManuscriptEditRecord, input: PaperInput) {
    const correction = operation.correction ?? agentFail("relation_mismatch");
    const prior = parent.selection.results ?? agentFail("relation_mismatch");
    if (operation.baseDraftId !== parent.draftId ||
        this.adoptionFor(parent.manuscriptId, parent.draftId)?.revisionId !== operation.baseRevisionId)
      agentFail("manuscript_binding_changed");
    const base = this.readResultsMaterial(prior), target = this.readResultsMaterial(input.results);
    const previousPair = base.results.document.comparison, nextPair = target.results.document.comparison;
    if (!previousPair?.tableJoin || !nextPair?.tableJoin || kernelHash(target.provenance.target ?? null) !== kernelHash(prior) ||
        input.results.artifactId !== prior.artifactId || target.provenance.candidateId !== base.provenance.candidateId ||
        target.results.document.previousDraftId !== base.provenance.draftCandidateId) agentFail("results_binding_changed");
    const before = [previousPair.oldSource.ref, previousPair.newSource.ref];
    const after = [nextPair.oldSource.ref, nextPair.newSource.ref];
    const { correction: verified } = verifyObservationCorrectionPairs(this.materials, before, after);
    if (!this.adoptionFor(parent.manuscriptId, draftId) && (!verified.current ||
        [input.figure, input.results].some(ref => this.materials.registeredArtifact(ref.artifactId).activeRevisionId !== ref.revisionId)))
      agentFail("stale_revision");
    const adopted = this.adoptedFigure(input.figure);
    if (kernelHash(adopted.resultRefs) !== kernelHash(after)) agentFail("figure_binding_changed");
    const choices = new Map(correction.choices.map(item => [item.blockId, item.action]));
    const supplied = new Map(input.edits.map(edit => [edit.blockId, edit.text]));
    const sections = parent.sections.map(section => ({ ...section, blocks: section.blocks.flatMap((previous): ManuscriptBlock[] => {
      const action = choices.get(previous.id) ?? agentFail("manuscript_scope_violation");
      if (action === "retain") return [previous];
      if (action === "historical") {
        if (previous.kind !== "methods" || previous.resultRefs.length !== 1 ||
            before.some(ref => kernelHash(ref) === kernelHash(previous.resultRefs[0]))) agentFail("manuscript_scope_violation");
        // Only label the exact inherited text. Its earlier run and material references must remain unchanged.
        return [{ ...previous, text: historicalMethodText(parent.language, previous.text) }];
      }
      if (action === "remove") return [];
      if (action === "replace") {
        if (previous.kind === "table") return [{ ...this.resultReplacement(previous, input.results, "replace").block,
          tableTitle: input.tableTitle }];
        if (previous.kind !== "figure" || !previous.figureRef ||
            this.adoptedFigure(previous.figureRef).figure.draftId !== adopted.figure.parentDraftId) agentFail("figure_binding_changed");
        const spec = adopted.figure.spec;
        return [{ ...this.figureReplacement(previous, input.figure), updateStatus: "current",
          figureCaption: spec.caption, figureAltText: spec.altText, figureAuthorExplanation: spec.authorExplanation }];
      }
      let block: ManuscriptBlock;
      if (previous.kind === "methods") {
        const index = before.findIndex(ref => kernelHash(previous.resultRefs[0] ?? null) === kernelHash(ref));
        const selected = index === 0 ? nextPair.oldSource : index === 1 ? nextPair.newSource : agentFail("relation_mismatch");
        const proof = readManuscriptExecutedMethodEvidence(this.db, this.projectId, selected, index === 1 ? nextPair.oldSource.ref : undefined);
        block = { ...previous, sourceRefs: proof.sourceRefs, resultSources: [proof.source], resultRefs: [proof.source.ref] };
      } else block = this.resultReplacement(previous, input.results, "replace").block;
      const text = supplied.get(previous.id) ?? agentFail("manuscript_scope_violation");
      const origin = this.projectBlock(parent, previous.id) ?? agentFail("manuscript_binding_changed");
      return [{ ...block, text, basis: "author_claim", bindingStatus: "unverified", updateStatus: "current", editKind: "interpretation",
        editOrigin: { kind: "author", runId: null, candidateId: null, baseDraftId: parent.draftId, baseBlockDigest: origin.blockDigest } }];
    }) }));
    const document = parseManuscriptDocument({ ...parent, draftId, selection: { ...parent.selection, results: input.results },
      sections, parentDraftId: parent.draftId, previousDraftId: parent.draftId, version: parent.version + 1, authorEdit: operation }, this.projectId);
    validatePaperEdits(parent, operation, input, correctionFigure(document), before, base.provenance.sourceRefs, paperEvidence(this.materials, after));
    return document;
  }

  private adoptionFor(manuscriptId: string, draftId: string): ManuscriptAdoption | null {
    return withMaterialVerificationMemo(this.db, this.projectId, "manuscript-adoption:" + JSON.stringify([manuscriptId, draftId]),
      () => this.readAdoption(manuscriptId, draftId));
  }
  private readAdoption(manuscriptId: string, draftId: string): ManuscriptAdoption | null {
    for (const artifact of this.materials.registeredArtifacts()) for (const revision of artifact.revisions) {
      const marker = revision.managedMaterial?.manuscript;
      if (artifact.kind !== "manuscript" || marker?.manuscriptId !== manuscriptId || marker.draftId !== draftId) continue;
      const receipts = this.db.all<{ data: string }>("SELECT data FROM research_transition_receipts WHERE project_id=?", this.projectId), record = this.doc(manuscriptId, draftId), markdown = renderManuscriptMarkdown(record.document), material = revision.managedMaterial;
      if (!material || kernelHash(record.document) !== marker.documentDigest || kernelHash(markdown) !== marker.markdownDigest || material.parsed.digest === "" || this.materials.blob(material.parsed.digest, material.parsed.bytes).toString("utf8") !== markdown || !this.sameDependencies(record.document, marker.sourceRefs, marker.resultRefs) || kernelHash(record.document.selection.revisionEvidence) !== kernelHash(marker.revisionEvidence ?? [])) agentFail("manuscript_binding_changed");
      for (const row of receipts) {
        let receipt;
        try { receipt = parseKernelReceipt(JSON.parse(row.data)); } catch { continue; }
        if (receipt.projectId !== this.projectId || !receipt.reviewId || !(receipt.effectKind === "register_material" || receipt.effectKind === "append_revision")) continue;
        if (!receipt.resultingObjects.some((object) => object.kind === "artifact" && object.id === artifact.id) || !receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === revision.id)) continue;
        const reviewRow = this.db.get<{ data: string }>("SELECT data FROM research_reviews WHERE project_id=? AND review_id=?", this.projectId, receipt.reviewId);
        if (!reviewRow) continue;
        let review;
        try { review = parseKernelReview(JSON.parse(reviewRow.data)); } catch { continue; }
        if (review.status !== "committed" || review.terminalOutcome?.receiptId !== receipt.id) continue;
        if (receipt.effectKind === "register_material" && marker.target || receipt.effectKind === "append_revision" && (!marker.target || revision.parentRevisionId !== marker.target.revisionId || artifact.id !== marker.target.artifactId)) continue;
        return { artifactKind: "manuscript", manuscriptId, draftId, artifactId: artifact.id, revisionId: revision.id, receiptId: receipt.id, reviewId: receipt.reviewId, revisionDigest: material.parsed.digest };
      }
    }
    return null;
  }
  private pendingFor(manuscriptId: string, draftId: string) {
    for (const row of this.db.all<{ data: string }>("SELECT data FROM research_reviews WHERE project_id=? AND status NOT IN ('committed','disposed')", this.projectId)) try {
      const review = parseKernelReview(JSON.parse(row.data)), suggestion = JSON.parse(review.suggestion) as Record<string, unknown>;
      if (suggestion.kind === "manuscript_adoption" && suggestion.manuscriptId === manuscriptId && suggestion.draftId === draftId && review.status !== "committed" && review.status !== "disposed") return { reviewId: review.id, draftId };
    } catch { /* ignore unrelated review */ }
    return null;
  }
  private sourceRelations(doc: ManuscriptDocument, block: ManuscriptBlock, history = this.docs(doc.manuscriptId)) {
    const drafts = new Map(history.map((record) => [record.document.draftId, record.document])); drafts.set(doc.draftId, doc);
    const literature = new Map<string, { artifactId: string; revisionId: string }>(), results = new Map<string, { artifactId: string; revisionId: string }>(), sources = new Map<string, ReturnType<typeof parseMaterialSourceRef>>(), plans = new Map<string, NonNullable<ManuscriptBlock["planRef"]>>(), seen = new Set<string>();
    const visit = (draftId: string, blockId: string) => {
      const key = `${draftId}:${blockId}`; if (seen.has(key)) return; seen.add(key);
      const owner = drafts.get(draftId), current = owner && flatten(owner).find((entry) => entry.block.id === blockId)?.block; if (!current) return;
      if (current.literatureMaterialRef) literature.set(`${current.literatureMaterialRef.artifactId}:${current.literatureMaterialRef.revisionId}`, current.literatureMaterialRef);
      if (current.resultMaterialRef) results.set(`${current.resultMaterialRef.artifactId}:${current.resultMaterialRef.revisionId}`, current.resultMaterialRef);
      for (const ref of [...current.sourceRefs, ...current.citations.map((citation) => citation.sourceRef)]) sources.set(`${ref.artifactId}:${ref.revisionId}`, ref);
      if (current.planRef) plans.set(current.planRef.kind === "brief" ? `brief:${current.planRef.versionId}` : `design:${current.planRef.candidateId}:${current.planRef.draftId}`, current.planRef);
      for (const dependency of current.derivedFromBlocks ?? []) visit(dependency.draftId, dependency.blockId);
    };
    visit(doc.draftId, block.id);
    return { literature: [...literature.values()], results: [...results.values()], sources: [...sources.values()], plans: [...plans.values()] };
  }
  private sourceStates(doc: ManuscriptDocument): ManuscriptSourceState[] {
    const states: ManuscriptSourceState[] = [], artifacts = this.materials.list().artifacts;
    const flattened = flatten(doc), history = this.docs(doc.manuscriptId), literatureSources = new Map<string, { artifactId: string; revisionId: string }>();
    if (doc.selection.literature) literatureSources.set(`${doc.selection.literature.artifactId}:${doc.selection.literature.revisionId}`, doc.selection.literature);
    const relations = new Map(flattened.map(({ block }) => [block.id, this.sourceRelations(doc, block, history)]));
    for (const { block } of flattened) for (const ref of relations.get(block.id)?.literature ?? []) literatureSources.set(`${ref.artifactId}:${ref.revisionId}`, ref);
    for (const selected of literatureSources.values()) {
      const matches = flattened.filter(({ block }) => relations.get(block.id)?.literature.some((ref) => ref.artifactId === selected.artifactId && ref.revisionId === selected.revisionId)), artifact = artifacts.find((item) => item.id === selected.artifactId), revision = artifact?.revisions.find((item) => item.id === selected.revisionId), currentRevisionId = artifact?.activeRevisionId ?? null;
      states.push({ key: `literature:${selected.artifactId}:${selected.revisionId}`, kind: "literature", blockIds: matches.map(({ block }) => block.id), selectedRevisionId: selected.revisionId, currentRevisionId, state: !revision ? "unavailable" : currentRevisionId !== selected.revisionId ? "newer_available" : "current", reason: !revision ? "The exact selected source revision is unavailable." : currentRevisionId !== selected.revisionId ? "A newer revision is available; blocks retain their exact cited revision." : "" });
    }
    const authorSources = new Map<string, { artifactId: string; revisionId: string; blockIds: Set<string>; rowIds: Set<string> }>();
    for (const { block } of flattened) for (const citation of block.citations) if (citation.authorEvidence) {
      const ref = citation.authorEvidence.matrixRef, key = `${ref.artifactId}:${ref.revisionId}`;
      const item = authorSources.get(key) ?? { ...ref, blockIds: new Set<string>(), rowIds: new Set<string>() };
      item.blockIds.add(block.id); item.rowIds.add(citation.authorEvidence.rowId); authorSources.set(key, item);
    }
    for (const selected of authorSources.values()) {
      let state: ManuscriptSourceState["state"] = "unavailable", currentRevisionId: string | null = null, reason = "The exact author matrix or its evidence is unavailable.";
      try {
        const choices = this.authorEvidenceService().choices({ matrix: { artifactId: selected.artifactId, revisionId: selected.revisionId } });
        currentRevisionId = choices.newerRevisionId ?? selected.revisionId;
        state = choices.rows.some(row => selected.rowIds.has(row.rowId) && row.state !== "current") ? "changed" : choices.newerRevisionId ? "newer_available" : "current";
        reason = state === "changed" ? "Selected evidence or bibliography relations need author review; quotations and author text remain unchanged." : state === "newer_available" ? "A newer accepted author matrix exists. Explicitly select rows and excerpts to rebind individual paragraphs." : "";
      } catch { /* No inaccessible content is projected. */ }
      states.push({ key: `author_matrix:${selected.artifactId}:${selected.revisionId}`, kind: "literature", blockIds: [...selected.blockIds], selectedRevisionId: selected.revisionId, currentRevisionId, state, reason });
    }
    const resultMaterials = new Map<string, { artifactId: string; revisionId: string }>();
    for (const { block } of flattened) for (const ref of relations.get(block.id)?.results ?? []) resultMaterials.set(`${ref.artifactId}:${ref.revisionId}`, ref);
    if (doc.selection.results) resultMaterials.set(`${doc.selection.results.artifactId}:${doc.selection.results.revisionId}`, doc.selection.results);
    for (const selected of resultMaterials.values()) {
      const artifact = artifacts.find((item) => item.id === selected.artifactId), revision = artifact?.revisions.find((item) => item.id === selected.revisionId), currentRevisionId = artifact?.activeRevisionId ?? null,
        matches = flattened.filter(({ block }) => relations.get(block.id)?.results.some((ref) => ref.artifactId === selected.artifactId && ref.revisionId === selected.revisionId));
      states.push({ key: `results:${selected.artifactId}:${selected.revisionId}`, kind: "results", blockIds: matches.map(({ block }) => block.id), selectedRevisionId: selected.revisionId, currentRevisionId, state: !revision ? "unavailable" : currentRevisionId !== selected.revisionId ? "newer_available" : "current", reason: !revision ? "The exact selected Results revision is unavailable." : currentRevisionId !== selected.revisionId ? "A newer Results revision is available; existing numeric bindings remain frozen." : "" });
    }
    const figureRefs = new Map<string, { artifactId: string; revisionId: string }>();
    for (const { block } of flattened) if (block.figureRef) figureRefs.set(`${block.figureRef.artifactId}:${block.figureRef.revisionId}`, block.figureRef);
    const adoptedFigures = figureRefs.size
      ? withMaterialVerificationMemo(this.db, this.projectId, "manuscript-adopted-figures", () => this.figures.listAdopted().versions) : [];
    for (const selected of figureRefs.values()) {
      const matches = flattened.filter(({ block }) => block.figureRef?.artifactId === selected.artifactId && block.figureRef.revisionId === selected.revisionId),
        selectedVersion = adoptedFigures.find((figure) => figure.artifactId === selected.artifactId && figure.revisionId === selected.revisionId),
        currentFigure = adoptedFigures.find((figure) => figure.artifactId === selected.artifactId && figure.isCurrent && figure.available);
      let readable = Boolean(selectedVersion?.available), sourceState: "current" | "newer_available" | "unavailable" = "unavailable";
      if (readable) try { sourceState = this.adoptedFigure(selected).read.sourceState.status; } catch { readable = false; }
      const currentRevisionId = readable ? currentFigure?.revisionId ?? null : null,
        state: ManuscriptSourceState["state"] = !readable ? "unavailable" : currentRevisionId !== selected.revisionId ? currentRevisionId ? "newer_available" : "changed" : sourceState === "newer_available" ? "changed" : "current",
        reason = !readable ? selectedVersion?.reason ?? "The exact adopted figure revision or its source is unavailable." : currentRevisionId && currentRevisionId !== selected.revisionId ? "A newer adopted figure revision is available; this block keeps its exact historical image until selected for refresh." : sourceState === "newer_available" ? "A newer Results source exists for this figure; a replacement figure must be generated and adopted before this block can be refreshed." : currentRevisionId === selected.revisionId ? "" : "The active figure revision has not been adopted and cannot replace this frozen figure.";
      states.push({ key: `figure:${selected.artifactId}:${selected.revisionId}`, kind: "figure", blockIds: matches.map(({ block }) => block.id), selectedRevisionId: selected.revisionId, currentRevisionId, state, reason });
    }
    const briefRefs = new Set(flattened.flatMap(({ block }) => relations.get(block.id)?.plans.flatMap((plan) => plan.kind === "brief" ? [plan.versionId] : []) ?? []));
    if (doc.selection.briefVersionId) briefRefs.add(doc.selection.briefVersionId);
    const brief = briefRefs.size
      ? withMaterialVerificationMemo(this.db, this.projectId, "manuscript-brief", () => projectBrief(readKernelSnapshot(this.db, this.projectId)).brief) : null;
    for (const versionId of briefRefs) {
      const current = brief?.versions.at(-1)?.id ?? null;
      states.push({ key: `brief:${versionId}`, kind: "brief", blockIds: flattened.filter(({ block }) => relations.get(block.id)?.plans.some((plan) => plan.kind === "brief" && plan.versionId === versionId)).map(({ block }) => block.id), selectedRevisionId: versionId, currentRevisionId: current, state: current === versionId ? "current" : current ? "newer_available" : "unavailable", reason: current === versionId ? "" : "The manuscript cites a historical Brief version; it has not been silently replaced." });
    }
    const designKernel = new KernelDesigns(this.db, this.projectId), designRefs = new Map<string, { candidateId: string; draftId: string }>();
    for (const { block } of flattened) for (const plan of relations.get(block.id)?.plans ?? []) if (plan.kind === "design") designRefs.set(`${plan.candidateId}:${plan.draftId}`, { candidateId: plan.candidateId, draftId: plan.draftId });
    if (doc.selection.design) designRefs.set(`${doc.selection.design.candidateId}:${doc.selection.design.draftId}`, doc.selection.design);
    for (const selected of designRefs.values()) {
      const current = designKernel.read({ candidateId: selected.candidateId }), currentRevisionId = current.adoption ? current.draftId : null;
      states.push({ key: `design:${selected.candidateId}:${selected.draftId}`, kind: "design", blockIds: flattened.filter(({ block }) => relations.get(block.id)?.plans.some((plan) => plan.kind === "design" && plan.candidateId === selected.candidateId && plan.draftId === selected.draftId)).map(({ block }) => block.id), selectedRevisionId: selected.draftId, currentRevisionId, state: currentRevisionId === selected.draftId ? "current" : currentRevisionId ? "newer_available" : "unavailable", reason: currentRevisionId === selected.draftId ? "" : currentRevisionId ? "A newer adopted design draft is available; the historical plan remains attached to its original blocks." : "No current adopted design draft is available for this candidate." });
    }
    const rawSources = new Map<string, ReturnType<typeof parseMaterialSourceRef>>();
    for (const { block } of flattened) for (const ref of relations.get(block.id)?.sources ?? []) {
      const sourceMaterial = this.readSourceRef(ref).material;
      if (!sourceMaterial.literature && !sourceMaterial.authorMatrix && !sourceMaterial.results && !sourceMaterial.manuscript && !sourceMaterial.opinions && !sourceMaterial.figure) rawSources.set(`${ref.artifactId}:${ref.revisionId}`, ref);
    }
    for (const selected of rawSources.values()) {
      const artifact = artifacts.find((item) => item.id === selected.artifactId), revision = artifact?.revisions.find((item) => item.id === selected.revisionId), currentRevisionId = artifact?.activeRevisionId ?? null,
        matches = flattened.filter(({ block }) => relations.get(block.id)?.sources.some((ref) => ref.artifactId === selected.artifactId && ref.revisionId === selected.revisionId));
      states.push({ key: `source:${selected.artifactId}:${selected.revisionId}`, kind: "source", blockIds: matches.map(({ block }) => block.id), selectedRevisionId: selected.revisionId, currentRevisionId, state: !revision ? "unavailable" : currentRevisionId !== selected.revisionId ? "newer_available" : "current", reason: !revision ? "The exact cited source revision is unavailable." : currentRevisionId !== selected.revisionId ? "A newer raw source revision exists; the exact historical citation remains attached until a safe relocation is reviewed." : "" });
    }
    if (doc.selection.reproductionReportId) {
      const selected = doc.selection.reproductionReportId, blockIds = flattened.filter(({ block }) => block.reproductionReportId === selected).map(({ block }) => block.id);
      try {
        const report = this.adoptedReproduction(selected).report, { candidates, issues, unresolvedReportCount } = this.reproductionCandidates(report);
        const reason = [candidates.length ? "Adopted reports are available for explicit comparison; none has been automatically chosen as a replacement." : "",
          issues.length ? "Related reports include unadopted or unverifiable candidates; they cannot replace this report." : "",
          unresolvedReportCount ? "Other report relationships cannot be established because the reports are unreadable or lack sufficient matching evidence." : ""].filter(Boolean).join(" ");
        states.push({ key: `reproduction:${selected}`, kind: "reproduction", blockIds, selectedRevisionId: selected, currentRevisionId: null,
          state: candidates.length || issues.length ? "changed" : "current", reason, candidates, candidateIssues: issues, unresolvedReportCount });
      } catch {
        states.push({ key: `reproduction:${selected}`, kind: "reproduction", blockIds, selectedRevisionId: selected, currentRevisionId: null, state: "unavailable", reason: "The exact adopted report, its evidence or receipt is unavailable.", candidates: [], candidateIssues: [], unresolvedReportCount: 0 });
      }
    }
    for (const selected of doc.selection.revisionEvidence) {
      const artifact = artifacts.find((item) => item.id === selected.artifactId), revision = artifact?.revisions.find((item) => item.id === selected.revisionId), currentRevisionId = artifact?.activeRevisionId ?? null;
      states.push({ key: `revision_evidence:${selected.artifactId}:${selected.revisionId}`, kind: "revision_evidence", blockIds: [], selectedRevisionId: selected.revisionId, currentRevisionId, state: !revision ? "unavailable" : currentRevisionId !== selected.revisionId ? "newer_available" : "current", reason: !revision ? "The exact selected revision evidence is unavailable." : currentRevisionId !== selected.revisionId ? "A newer revision exists; the selected response evidence remains frozen." : "" });
    }
    return states;
  }
  read(input: unknown): ManuscriptReadResult {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.readInVerificationScope(input));
  }
  private readInVerificationScope(input: unknown): ManuscriptReadResult {
    const v = kernelRecord(input, ["manuscriptId", "draftId"]), manuscriptId = v.manuscriptId; kernelId(manuscriptId, "rman_");
    const draftId = v.draftId;
    if (draftId !== undefined) agentId(draftId);
    const record = this.doc(manuscriptId, draftId), { document } = record;
    return withMaterialVerificationMemo(this.db, this.projectId, `manuscript-read:${manuscriptId}:${document.draftId}`, () => {
      if (document.references.some((reference) => reference.bibliographyBinding)) this.validateDocumentEvidence(document);
      const markdown = renderManuscriptMarkdown(document), adoption = this.adoptionFor(document.manuscriptId, document.draftId),
        pendingReview = this.pendingFor(document.manuscriptId, document.draftId), sourceStates = this.sourceStates(document);
      const citationReferenceIds = flatten(document).flatMap(({ block }) => block.citations.map((citation, citationIndex) => ({ blockId: block.id, citationIndex, referenceId: manuscriptCitationReferenceId(citation) })));
      let previousDocument: ManuscriptDocument | undefined;
      let previousBlocks = new Map<string, ManuscriptBlock>();
      if (document.previousDraftId) {
        try {
          previousDocument = this.doc(manuscriptId, document.previousDraftId).document;
          previousBlocks = new Map(flatten(previousDocument).map(({ block }) => [block.id, block]));
        }
        catch (error) { if (!(error instanceof KernelFault || error instanceof AgentFault || error instanceof SyntaxError)) throw error; }
      }
      const authorStatements = flatten(document).flatMap(({ block }) => {
        const previous = previousBlocks.get(block.id), statement = this.projectAuthorStatement(block, previous?.text);
        if (!statement) return [];
        if (block.updateStatus === "needs_calibration" && block.bindingStatus === "unverified" && !block.bindings.length &&
            statement.historicalReview?.status === "matched" && statement.wordingChange && previous?.updateStatus === "current" &&
            previousDocument && block.editOrigin?.baseDraftId === previousDocument.draftId &&
            block.editOrigin.baseBlockDigest === this.projectBlock(previousDocument, block.id)?.blockDigest &&
            !numericOrUnitChanged(previous.text, block.text, block)) {
          const parents = new Set(record.candidate.material.derivedFromCandidateIds ?? []);
          for (const row of this.rows().filter(item => parents.has(item.candidate_id) && item.request_id.startsWith(externalSnapshotPrefix))) {
            try {
              const stored = this.externalSnapshotRecord(row.candidate_id, true);
              const history = this.externalSavedDrafts(row.candidate_id, stored.snapshot).wordRevisionHistory ?? [];
              const revisions = new Set(stored.snapshot.blocks.filter(item => item.blockId === block.id)
                .flatMap(item => item.wordRevisions?.map(revision => revision.id) ?? []));
              if (history.some(item => item.kind === "adopted" && item.draftId === document.draftId &&
                  item.wordRevisionIds.some(revisionId => revisions.has(revisionId)))) {
                statement.judgmentStatus = "review_required";
                break;
              }
            } catch (error) { if (!(error instanceof KernelFault || error instanceof AgentFault || error instanceof SyntaxError)) throw error; }
          }
        }
        return [statement];
      });
      return { manuscript: document, citationReferenceIds, markdown, previewHash: kernelHash({ document, markdown, adoption, sourceStates }), adoption, pendingReview, sourceStates, authorStatements };
    });
  }
  private authorEvidenceService() {
    return new KernelManuscriptAuthorEvidence(this.db, this.projectId, input => this.readBibliographyBinding(input));
  }
  authorEvidenceChoices(input: unknown) {
    const value = kernelRecord(input, ["manuscriptId", "draftId", "matrix"]);
    this.doc(String(value.manuscriptId), String(value.draftId));
    return value.matrix === undefined ? this.authorEvidenceService().list() : this.authorEvidenceService().choices({ matrix: value.matrix });
  }
  private authorEvidencePlan(input: unknown, historical = false) {
    const value = kernelRecord(input, ["manuscriptId", "draftId", "selections", "textKind", "relationReason", "replaceCitations"]);
    kernelId(value.manuscriptId, "rman_"); agentId(value.draftId);
    if (!["paraphrase", "synthesis", "hypothesis", "evidence_gap"].includes(String(value.textKind))) agentFail("invalid_record");
    kernelText(value.relationReason, 8192);
    if (!Array.isArray(value.selections) || value.selections.length < 1 || value.selections.length > 128) agentFail("invalid_record");
    const base = this.doc(value.manuscriptId, value.draftId), document = base.document;
    this.validateDocumentEvidence(document);
    if (!historical && this.doc(document.manuscriptId).document.draftId !== document.draftId) agentFail("stale_revision");
    this.bibliographyHead(document, historical);
    const service = this.authorEvidenceService(), entries = new Map(flatten(document).map(entry => [entry.block.id, entry]));
    const selections = value.selections.map(raw => {
      const item = kernelRecord(raw, ["blockId", "matrix", "rowId", "excerptKeys", "reason"]); agentId(item.blockId);
      const entry = entries.get(item.blockId) ?? agentFail("manuscript_scope_violation"), block = entry.block;
      if (!["prose", "literature", "custom"].includes(block.kind) || !["author_claim", "hypothesis"].includes(block.basis) || block.editOrigin?.kind !== "author" || block.modelText !== undefined || block.literatureMaterialRef || block.resultMaterialRef || block.derivedFromBlocks?.length || block.resultRefs.length || block.figureRef || block.planRef || block.reproductionReportId) agentFail("manuscript_scope_violation");
      const resolved = service.resolve({ matrix: item.matrix, rowId: item.rowId, excerptKeys: item.excerptKeys, reason: item.reason });
      if (resolved.state !== "current") agentFail("source_changed");
      return { blockId: item.blockId, resolved };
    });
    const removal = new Map<string, Set<string>>();
    const citationTarget = (proof: NonNullable<ManuscriptCitation["authorEvidence"]>) => kernelHash({ matrix: proof.matrixRef, rowId: proof.rowId, excerptKey: proof.excerptKey });
    if (value.replaceCitations !== undefined) {
      if (!Array.isArray(value.replaceCitations) || value.replaceCitations.length > 512) agentFail("invalid_record");
      for (const raw of value.replaceCitations) {
        const item = kernelRecord(raw, ["blockId", "matrix", "rowId", "excerptKey"]); agentId(item.blockId); agentId(item.rowId); kernelSha(item.excerptKey);
        const matrix = kernelRecord(item.matrix, ["artifactId", "revisionId"]); kernelId(matrix.artifactId, "rart_"); kernelId(matrix.revisionId, "rrev_");
        if (!selections.some(selection => selection.blockId === item.blockId)) agentFail("manuscript_scope_violation");
        const block = entries.get(item.blockId)?.block ?? agentFail("manuscript_scope_violation"), key = kernelHash({ matrix, rowId: item.rowId, excerptKey: item.excerptKey });
        if (!block.citations.some(citation => citation.authorEvidence && citationTarget(citation.authorEvidence) === key)) agentFail("manuscript_binding_changed");
        const keys = removal.get(item.blockId) ?? new Set<string>(); if (keys.has(key)) agentFail("invalid_record"); keys.add(key); removal.set(item.blockId, keys);
      }
    }
    const references = new Map(document.references.map(reference => [reference.id, reference])), changes: { blockId: string; oldBlock: ManuscriptBlock; newBlock: ManuscriptBlock }[] = [];
    for (const { section, block } of entries.values()) {
      const selected = selections.filter(selection => selection.blockId === block.id); if (!selected.length) continue;
      const citations: ManuscriptCitation[] = block.citations.filter(citation => !citation.authorEvidence || !removal.get(block.id)?.has(citationTarget(citation.authorEvidence)));
      for (const { resolved } of selected) for (const excerpt of resolved.excerpts) {
        const binding = excerpt.bibliography.binding, projection = excerpt.bibliography.projection, referenceId = manuscriptBibliographyReferenceId(binding);
        if (!references.has(referenceId)) references.set(referenceId, { id: referenceId, sourceRef: excerpt.sourceRef, sourceName: excerpt.sourceName, title: projection.title, authors: projection.authors, year: projection.year, doi: projection.doi,
          missingFields: [projection.authors.length ? null : "author", projection.year === null ? "year" : null, projection.doi === null ? "doi" : null, projection.title === null ? "title" : null].filter((field): field is "author" | "year" | "doi" | "title" => field !== null), bibliographyBinding: binding, bibliographyProjection: projection });
        const citation: ManuscriptCitation = { sourceKey: excerpt.sourceKey, start: excerpt.start, end: excerpt.end, quote: excerpt.quote, sourceRef: excerpt.sourceRef, locator: excerpt.locator, referenceId,
          manuscriptLocation: { sectionId: section.id, blockId: block.id, offset: block.text.length },
          authorEvidence: { schemaVersion: "1.0.0", sourceType: "local_author", matrixRef: resolved.matrix, adoptionReceiptId: resolved.matrixReceiptId, rowId: resolved.rowId, rowDigest: resolved.rowDigest,
            excerptKey: excerpt.excerptKey, linkId: excerpt.linkId, providedScope: excerpt.relation.providedScope, materialPart: excerpt.relation.part, providedCoverage: excerpt.relation.providedCoverage,
            relationReason: excerpt.relation.reason, confirmationReason: resolved.reason, gaps: excerpt.gaps } };
        const previous = citations.findIndex(item => item.authorEvidence && kernelHash({ matrix: item.authorEvidence.matrixRef, rowId: item.authorEvidence.rowId, key: item.authorEvidence.excerptKey }) === kernelHash({ matrix: resolved.matrix, rowId: resolved.rowId, key: excerpt.excerptKey }));
        if (previous < 0) citations.push(citation); else citations[previous] = citation;
      }
      const sourceRefs = uniq([...block.sourceRefs.filter(ref => !block.citations.some(citation => citation.authorEvidence && kernelHash(citation.sourceRef) === kernelHash(ref))), ...citations.map(citation => citation.sourceRef)], ref => kernelHash(ref));
      const reconfirmed = new Set(selected.flatMap(({ resolved }) => resolved.excerpts.map(excerpt => kernelHash({ matrix: resolved.matrix, rowId: resolved.rowId, excerptKey: excerpt.excerptKey }))));
      const pendingCorrespondence = block.authorEvidence?.supportStatus === "needs_review" && citations.some(citation => citation.authorEvidence && !reconfirmed.has(citationTarget(citation.authorEvidence)));
      const { statementReview, ...previousBlock } = block;
      const newBlock: ManuscriptBlock = { ...previousBlock, citations, sourceRefs, bindingStatus: "unverified", updateStatus: pendingCorrespondence ? "review_required" : "current", basis: value.textKind === "hypothesis" ? "hypothesis" : "author_claim",
        ...(statementReview && !pendingCorrespondence && value.textKind !== "hypothesis" ? { statementReview } : {}),
        authorEvidence: { schemaVersion: "1.0.0", textKind: value.textKind as NonNullable<ManuscriptBlock["authorEvidence"]>["textKind"], relationReason: value.relationReason,
          boundTextDigest: kernelHash(block.text), boundDraftId: document.draftId, supportStatus: pendingCorrespondence ? "needs_review" : "unverified" } };
      changes.push({ blockId: block.id, oldBlock: block, newBlock });
    }
    const used = new Set(flatten(document).flatMap(({ block }) => citationReferenceIds(changes.find(change => change.blockId === block.id)?.newBlock ?? block)));
    // Preserve unrelated and historical reference records. Remove only now-unused explicit author references.
    const updatedReferences = [...references.values()].filter(reference => used.has(reference.id) || !reference.bibliographyBinding || reference.id !== manuscriptBibliographyReferenceId(reference.bibliographyBinding));
    const updated = parseManuscriptDocument({ ...document, authorEdit: undefined, references: updatedReferences, sections: document.sections.map(section => ({ ...section, blocks: section.blocks.map(block => changes.find(change => change.blockId === block.id)?.newBlock ?? block) })) }, this.projectId);
    const dependencies = uniq(selections.flatMap(selection => selection.resolved.dependencyCandidateIds), key => key);
    const previewHash = kernelHash({ document, changes, references: updatedReferences, sourceStates: this.sourceStates(document), selections: value.selections, replaceCitations: value.replaceCitations ?? [] });
    return { base, document: updated, changes, dependencies, previewHash };
  }
  authorEvidencePreview(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const plan = this.authorEvidencePlan(input);
      return { previewHash: plan.previewHash, changes: plan.changes, document: plan.document };
    });
  }
  async authorEvidenceSave(input: unknown): Promise<ManuscriptReadResult> {
    const value = kernelRecord(input, ["manuscriptId", "draftId", "selections", "textKind", "relationReason", "replaceCitations", "previewHash", "requestId"]);
    kernelId(value.manuscriptId, "rman_"); agentId(value.draftId); kernelText(value.requestId, 128); kernelSha(value.previewHash);
    const request = { manuscriptId: value.manuscriptId, draftId: value.draftId, selections: value.selections, textKind: value.textKind, relationReason: value.relationReason, ...(value.replaceCitations !== undefined ? { replaceCitations: value.replaceCitations } : {}) },
      draftId = id("md_", { manuscriptId: value.manuscriptId, requestId: value.requestId }), requestId = `${requestPrefix}draft:${value.manuscriptId}:${draftId}`,
      prior = this.rows().find(row => row.request_id === requestId), plan = withMaterialVerificationScope(this.db, this.projectId, () => this.authorEvidencePlan(request, Boolean(prior)));
    if (plan.previewHash !== value.previewHash) agentFail(prior ? "idempotency_conflict" : "review_preview_changed");
    const changedIds = new Set(plan.changes.map(change => change.blockId)), document = parseManuscriptDocument({ ...plan.document, authorEdit: undefined, draftId, parentDraftId: plan.document.draftId, previousDraftId: plan.document.draftId, version: plan.document.version + 1,
      sections: plan.document.sections.map(section => ({ ...section, blocks: section.blocks.map(block => changedIds.has(block.id) && block.authorEvidence ? { ...block, authorEvidence: { ...block.authorEvidence, boundDraftId: draftId } } : block) })) }, this.projectId);
    if (prior) {
      if (kernelHash(this.doc(document.manuscriptId, draftId).document) !== kernelHash(document)) agentFail("idempotency_conflict");
      return this.read({ manuscriptId: document.manuscriptId, draftId });
    }
    this.validateDocumentEvidence(document);
    await this.materials.intake({ requestId, name: "研究稿件.json", mode: "text", text: JSON.stringify(document), derivedFromCandidateIds: uniq([...this.documentCandidateDependencies(document, plan.base.candidate.id), ...plan.dependencies], key => key) }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, () => {
      const existing = this.rows().find(row => row.request_id === requestId);
      if (existing) return;
      const current = withMaterialVerificationScope(this.db, this.projectId, () => this.authorEvidencePlan(request));
      if (current.previewHash !== value.previewHash) agentFail("review_preview_changed");
    });
    return this.read({ manuscriptId: document.manuscriptId, draftId });
  }
  private statementReviewBase(manuscriptId: string, review: ManuscriptStatementReview) {
    const { target, text, sources, group } = review;
    const base = this.doc(manuscriptId);
    if (base.document.draftId !== target.draftId) agentFail("stale_revision");
    const adoption = this.adoptionFor(manuscriptId, target.draftId);
    if (adoption?.artifactId !== target.artifactId || adoption.revisionId !== target.revisionId ||
        this.materials.registeredArtifact(adoption.artifactId).activeRevisionId !== adoption.revisionId)
      agentFail("stale_revision");
    const block = flatten(base.document).find(entry => entry.block.id === target.blockId)?.block;
    if (block?.text !== text) agentFail("stale_revision");
    const statement = this.projectAuthorStatement(block);
    if (!statement?.source || block.bindings.length || statement.outputs.length !== 2 ||
        kernelHash(statement.outputs.find(output => output.role === "old")?.ref ?? null) !== kernelHash(sources.old) ||
        kernelHash(statement.outputs.find(output => output.role === "new")?.ref ?? null) !== kernelHash(sources.new))
      agentFail("source_changed");
    const comparison = compareAnalysisTableJoinResults(this.materials, { resultRef: sources.old, newSourceRef: sources.new });
    if (comparison.differences.length || !comparison.rows.some(row => row.kind === group.kind && row.group === group.group))
      agentFail("relation_mismatch");
    return base;
  }
  authorStatementPreview(input: unknown) {
    const { manuscriptId, review: supplied } = kernelRecord(input, ["manuscriptId", "review"]);
    kernelId(manuscriptId, "rman_");
    const review = parseManuscriptStatementReview(supplied);
    return withReadSnapshot(this.db, () => withMaterialVerificationScope(this.db, this.projectId, () => {
      this.statementReviewBase(manuscriptId, review);
      return { review, previewHash: kernelHash({ projectId: this.projectId, manuscriptId, review }) };
    }));
  }
  async authorStatementSave(input: unknown): Promise<ManuscriptReadResult> {
    const value = kernelRecord(input, ["manuscriptId", "review", "previewHash", "requestId"]);
    const { manuscriptId } = value;
    kernelId(manuscriptId, "rman_");
    agentId(value.requestId);
    kernelSha(value.previewHash);
    const review = parseManuscriptStatementReview(value.review);
    const draftId = id("md_", { kind: "manuscript-wording-review", manuscriptId, requestId: value.requestId });
    const requestId = `${requestPrefix}draft:${manuscriptId}:${draftId}`;
    const prior = this.materials.byRequest(requestId);
    const previewHash = kernelHash({ projectId: this.projectId, manuscriptId, review });
    if (previewHash !== value.previewHash) agentFail(prior ? "idempotency_conflict" : "review_preview_changed");
    if (prior) {
      const saved = this.read({ manuscriptId, draftId });
      const savedReview = flatten(saved.manuscript).find(entry => entry.block.id === review.target.blockId)?.block.statementReview;
      if (kernelHash(savedReview ?? null) !== kernelHash(review)) agentFail("idempotency_conflict");
      return saved;
    }
    const { document, candidate } = withReadSnapshot(this.db, () => withMaterialVerificationScope(this.db, this.projectId, () => {
      const base = this.statementReviewBase(manuscriptId, review);
      const { document: previous } = base;
      const sections = previous.sections.map(section => ({ ...section, blocks: section.blocks.map(block => block.id === review.target.blockId
        ? { ...block, updateStatus: "current" as const, statementReview: review } : block) }));
      const document = parseManuscriptDocument({ ...previous, authorEdit: undefined, sections, draftId, version: previous.version + 1,
        parentDraftId: previous.draftId, previousDraftId: previous.draftId }, this.projectId);
      this.validateDocumentEvidence(document);
      return { document, candidate: base.candidate };
    }));
    await this.materials.intake({ requestId, name: "研究稿件.json", mode: "text", text: JSON.stringify(document),
      derivedFromCandidateIds: this.documentCandidateDependencies(document, candidate.id) },
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, () => {
        if (!this.materials.byRequest(requestId))
          withMaterialVerificationScope(this.db, this.projectId, () => this.statementReviewBase(manuscriptId, review));
      });
    return this.read({ manuscriptId, draftId });
  }
  private executedMethodPlan(input: unknown) {
    const value = kernelRecord(input, ["manuscriptId", "revisionId", "blockId", "sourceId"]);
    kernelId(value.manuscriptId, "rman_");
    kernelId(value.revisionId, "rrev_");
    agentId(value.blockId);
    kernelSha(value.sourceId);
    const base = this.doc(value.manuscriptId);
    const document = base.document;
    const adoption = this.adoptionFor(value.manuscriptId, document.draftId) ?? agentFail("stale_revision");
    if (adoption.revisionId !== value.revisionId ||
        this.materials.registeredArtifact(adoption.artifactId).activeRevisionId !== adoption.revisionId)
      agentFail("stale_revision");
    const entry = flatten(document).find(item => item.block.id === value.blockId) ?? agentFail("result_unproven");
    if (entry.section.kind !== "results" || entry.block.kind !== "table" ||
        !entry.block.resultMaterialRef || !entry.block.sourceBlockId ||
        !this.canonicalResultsBlock(entry.block, entry.block.text)) agentFail("result_unproven");
    const { results } = this.readResultsMaterial(entry.block.resultMaterialRef);
    const resultBlock = results.document.blocks.find(block => block.id === entry.block.sourceBlockId);
    const selected = results.document.sources.find(source => source.sourceId === value.sourceId && resultBlock?.sourceIds.includes(source.sourceId));
    if (!selected || !entry.block.resultRefs.some(ref => kernelHash(ref) === kernelHash(selected.ref))) agentFail("result_unproven");
    const comparison = results.document.comparison;
    const oldRef = comparison?.tableJoin && kernelHash(comparison.newSource.ref) === kernelHash(selected.ref)
      ? comparison.oldSource.ref : undefined;
    const proof = readManuscriptExecutedMethodEvidence(this.db, this.projectId, selected, oldRef);
    const existingMethodBlocks = document.sections.filter(section => section.kind === "methods").flatMap(section =>
      section.blocks.filter(block => block.kind === "methods" && block.resultRefs.some(ref => kernelHash(ref) === kernelHash(proof.source.ref)))
        .map(block => ({ sectionId: section.id, blockId: block.id, text: block.text })));
    const methodsSections = document.sections.filter(section => section.kind === "methods");
    if (methodsSections.length !== 1) agentFail("manuscript_scope_violation");
    const preview = { ...proof, existingMethodBlocks };
    return { base, methodsSectionId: methodsSections[0]?.id ?? agentFail("manuscript_scope_violation"), ...preview,
      previewHash: kernelHash({ projectId: this.projectId, manuscriptId: value.manuscriptId, revisionId: value.revisionId,
        blockId: value.blockId, sourceId: value.sourceId, document, adoption, preview }) };
  }
  previewExecutedMethod(input: unknown) {
    return withReadSnapshot(this.db, () => withMaterialVerificationScope(this.db, this.projectId, () => {
      const plan = this.executedMethodPlan(input);
      return { source: plan.source, sourceRefs: plan.sourceRefs, evidence: plan.evidence, suggestedText: plan.suggestedText,
        existingMethodBlocks: plan.existingMethodBlocks, previewHash: plan.previewHash };
    }));
  }
  mappingBasis(input: unknown) {
    const value = kernelRecord(input, ["manuscriptId", "revisionId", "blockId", "key", "observationRecord"]);
    kernelId(value.manuscriptId, "rman_"); kernelId(value.revisionId, "rrev_"); agentId(value.blockId);
    if (value.key !== undefined) kernelText(value.key, 4096);
    if (value.observationRecord !== undefined) { agentInt(value.observationRecord); if (value.observationRecord < 1) agentFail("invalid_record"); }
    const manuscriptId = value.manuscriptId;
    const selectedKey = value.key;
    const selectedRecord = value.observationRecord;
    return withReadSnapshot(this.db, () => withMaterialVerificationScope(this.db, this.projectId, () => {
      const matches = this.materials.list().artifacts.flatMap(artifact => artifact.kind === "manuscript" && !artifact.tombstone
        ? artifact.revisions.flatMap(revision => {
          const marker = revision.managedMaterial?.manuscript;
          return revision.id === value.revisionId && marker?.manuscriptId === manuscriptId ? [{ artifact, revision, marker }] : [];
        }) : []);
      if (matches.length !== 1) agentFail("relation_mismatch");
      const match = matches[0] ?? agentFail("relation_mismatch");
      const document = this.doc(manuscriptId, match.marker.draftId).document;
      const adoption = this.adoptionFor(manuscriptId, document.draftId);
      if (adoption?.artifactId !== match.artifact.id || adoption.revisionId !== match.revision.id) agentFail("authority_required");
      const entry = flatten(document).find(item => item.block.id === value.blockId);
      if (entry?.section.kind !== "methods" || entry.block.kind !== "methods" || entry.block.resultSources.length !== 1 || entry.block.resultRefs.length !== 1 ||
          kernelHash(entry.block.resultSources[0]?.ref) !== kernelHash(entry.block.resultRefs[0])) agentFail("result_unproven");
      const source = entry.block.resultSources[0] ?? agentFail("result_unproven");
      const candidates = new Map<string, ResultsSourceRef>();
      for (const { block } of flatten(document)) {
        if (block.kind !== "table" || !block.resultMaterialRef || !block.sourceBlockId ||
            !block.resultRefs.some(ref => kernelHash(ref) === kernelHash(source.ref))) continue;
        const { results } = this.readResultsMaterial(block.resultMaterialRef);
        const resultBlock = results.document.blocks.find(item => item.id === block.sourceBlockId);
        const comparison = results.document.comparison;
        if (!comparison?.tableJoin || !resultBlock?.sourceIds.includes(source.sourceId) ||
            kernelHash(comparison.newSource) !== kernelHash(source)) continue;
        const proof = readManuscriptExecutedMethodEvidence(this.db, this.projectId, source, comparison.oldSource.ref);
        if (kernelHash(proof.sourceRefs) !== kernelHash(entry.block.sourceRefs) || !proof.evidence.rulesMatch || !proof.evidence.sameObservations) continue;
        candidates.set(kernelHash(comparison.oldSource.ref), comparison.oldSource.ref);
      }
      if (candidates.size !== 1) agentFail("result_unproven");
      const oldSourceRef = [...candidates.values()][0] ?? agentFail("result_unproven");
      const version = { manuscriptId: document.manuscriptId, draftId: document.draftId, artifactId: adoption.artifactId,
        revisionId: adoption.revisionId, receiptId: adoption.receiptId };
      return projectManuscriptMappingBasis({ materials: this.materials, version, sectionId: entry.section.id,
        blockId: entry.block.id, oldSourceRef, newSource: source,
        ...(selectedKey !== undefined ? { key: selectedKey } : {}),
        ...(selectedRecord !== undefined ? { observationRecord: selectedRecord } : {}) });
    }));
  }
  async appendExecutedMethod(input: unknown): Promise<ManuscriptReadResult> {
    const value = kernelRecord(input, ["manuscriptId", "revisionId", "blockId", "sourceId", "previewHash", "requestId", "text"]);
    kernelId(value.manuscriptId, "rman_");
    kernelId(value.revisionId, "rrev_");
    agentId(value.blockId);
    kernelSha(value.sourceId);
    kernelSha(value.previewHash);
    agentId(value.requestId);
    kernelText(value.text, 8192);
    const selection = { manuscriptId: value.manuscriptId, revisionId: value.revisionId, blockId: value.blockId, sourceId: value.sourceId };
    const draftId = id("md_", { kind: "executed-method", manuscriptId: value.manuscriptId, requestId: value.requestId });
    const methodId = id("mb_", { ...selection, previewHash: value.previewHash, text: value.text });
    const requestId = `${requestPrefix}draft:${value.manuscriptId}:${draftId}`;
    if (this.materials.byRequest(requestId)) {
      const saved = this.read({ manuscriptId: value.manuscriptId, draftId });
      const block = flatten(saved.manuscript).find(entry => entry.block.id === methodId)?.block ?? agentFail("idempotency_conflict");
      const parent = saved.manuscript.parentDraftId ? this.adoptionFor(value.manuscriptId, saved.manuscript.parentDraftId) : null;
      if (block.text !== value.text || block.resultRefs.length !== 1 || resultsSourceId(block.resultRefs[0]) !== value.sourceId ||
          parent?.revisionId !== value.revisionId) agentFail("idempotency_conflict");
      return saved;
    }
    const plan = withReadSnapshot(this.db, () => withMaterialVerificationScope(this.db, this.projectId, () => this.executedMethodPlan(selection)));
    if (plan.previewHash !== value.previewHash) agentFail("review_preview_changed");
    if (plan.existingMethodBlocks.length) agentFail("relation_mismatch");
    const suggested = value.text === plan.suggestedText;
    const methodBlock: ManuscriptBlock = { id: methodId, kind: "methods", text: value.text,
      basis: suggested ? "executed_fact" : "author_claim", sourceRefs: plan.sourceRefs, citations: [],
      resultRefs: [plan.source.ref], resultSources: [plan.source], bindings: [],
      bindingStatus: suggested ? "verified" : "unverified", updateStatus: "current" };
    const previous = plan.base.document;
    const document = parseManuscriptDocument({ ...previous, authorEdit: undefined, draftId, parentDraftId: previous.draftId,
      previousDraftId: previous.draftId, version: previous.version + 1,
      sections: previous.sections.map(section => section.id === plan.methodsSectionId
        ? { ...section, blocks: [...section.blocks, methodBlock] } : section) }, this.projectId);
    withMaterialVerificationScope(this.db, this.projectId, () => { this.validateDocumentEvidence(document); });
    await this.materials.intake({ requestId, name: "研究稿件.json", mode: "text", text: JSON.stringify(document),
      derivedFromCandidateIds: this.documentCandidateDependencies(document, plan.base.candidate.id) },
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, () => {
        if (!this.materials.byRequest(requestId)) {
          const current = withMaterialVerificationScope(this.db, this.projectId, () => this.executedMethodPlan(selection));
          if (current.previewHash !== value.previewHash) agentFail("review_preview_changed");
          if (current.existingMethodBlocks.length) agentFail("relation_mismatch");
        }
      });
    return this.read({ manuscriptId: value.manuscriptId, draftId });
  }
  private adoptedBibliographyChoices(document: ManuscriptDocument): ManuscriptBibliographyChoice[] {
    const choices: ManuscriptBibliographyChoice[] = [];
    const requested = new Set(document.references.flatMap((reference) => reference.bibliographyBinding ? [`${reference.bibliographyBinding.artifactId}:${reference.bibliographyBinding.revisionId}`] : []));
    for (const artifact of this.materials.list().artifacts) {
      if (artifact.tombstone) continue;
      for (const revision of artifact.revisions) {
        if (revision.id !== artifact.activeRevisionId && !requested.has(`${artifact.id}:${revision.id}`)) continue;
        if (!revision.managedMaterial) continue;
        try {
          const source = this.materials.read({ artifactId: artifact.id, revisionId: revision.id });
          const bundle = parseBibliographyBundle(JSON.parse(source.text)), receipt = this.bibliographyAdoption(artifact.id, revision.id);
          choices.push({ artifactId: artifact.id, revisionId: revision.id, title: artifact.title, receiptId: receipt.id, current: artifact.activeRevisionId === revision.id,
            entries: bundle.entries.map((entry) => ({ entry, conflicts: bundle.conflicts.filter((conflict) => conflict.entryIds.includes(entry.id)) })) });
        } catch { /* Ordinary materials, pending candidates and invalid/unadopted bibliography bundles are not choices. */ }
      }
    }
    if (Buffer.byteLength(JSON.stringify(choices)) > 8_388_608 || choices.reduce((count, item) => count + item.entries.length, 0) > 5000) agentFail("invalid_record");
    return choices;
  }
  bibliographyChoices(input: unknown): ManuscriptBibliographyChoices {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.bibliographyChoicesInVerificationScope(input));
  }
  private bibliographyChoicesInVerificationScope(input: unknown): ManuscriptBibliographyChoices {
    const value = kernelRecord(input, ["manuscriptId", "draftId"]), manuscriptId = value.manuscriptId; kernelId(manuscriptId, "rman_"); if (value.draftId !== undefined) agentId(value.draftId);
    const document = this.doc(manuscriptId, value.draftId).document;
    this.validateDocumentEvidence(document);
    return {
      references: document.references.map((reference) => ({ referenceId: reference.id, sourceRef: reference.sourceRef, sourceName: reference.sourceName,
        current: reference.bibliographyBinding && reference.bibliographyProjection ? { binding: reference.bibliographyBinding, projection: reference.bibliographyProjection } : null })),
      bibliographies: this.adoptedBibliographyChoices(document),
    };
  }
  private bibliographyHead(document: ManuscriptDocument, allowHistoricalReplay = false) {
    const active = this.materials.list().artifacts.flatMap((artifact) => {
      if (artifact.tombstone || artifact.kind !== "manuscript" || !artifact.activeRevisionId) return [];
      const revision = artifact.revisions.find((item) => item.id === artifact.activeRevisionId);
      if (revision?.managedMaterial?.manuscript?.manuscriptId !== document.manuscriptId) return [];
      const marker = revision.managedMaterial.manuscript;
      const adoption = this.adoptionFor(document.manuscriptId, marker.draftId);
      return adoption?.artifactId === artifact.id && adoption.revisionId === revision.id ? [adoption] : [];
    });
    if (active.length > 1) agentFail("relation_mismatch");
    const head = active[0] ?? null;
    if (head) {
      const known = new Map(this.docs(document.manuscriptId).map((record) => [record.document.draftId, record.document]));
      known.set(document.draftId, document);
      const visited = new Set<string>(); let draftId: string | null = document.draftId, descends = false;
      while (draftId && !visited.has(draftId)) {
        if (draftId === head.draftId) { descends = true; break; }
        visited.add(draftId); draftId = known.get(draftId)?.parentDraftId ?? null;
      }
      if (!descends && !allowHistoricalReplay) agentFail("stale_revision");
    }
    return head;
  }
  private bibliographyPlan(input: unknown, allowHistoricalReplay = false) {
    const value = kernelRecord(input, ["manuscriptId", "draftId", "selections"]), manuscriptId = value.manuscriptId; kernelId(manuscriptId, "rman_"); agentId(value.draftId);
    if (!Array.isArray(value.selections) || value.selections.length < 1 || value.selections.length > 4096) agentFail("invalid_record");
    const base = this.doc(manuscriptId, value.draftId), document = base.document;
    this.validateDocumentEvidence(document);
    const adoptionHead = this.bibliographyHead(document, allowHistoricalReplay);
    const requested = value.selections.map((raw) => {
      const item = kernelRecord(raw, ["referenceId", "bibliographyArtifactId", "bibliographyRevisionId", "entryId", "reason"]);
      agentId(item.referenceId); kernelId(item.bibliographyArtifactId, "rart_"); kernelId(item.bibliographyRevisionId, "rrev_"); kernelText(item.entryId, 160); kernelText(item.reason, 2048);
      return { referenceId: item.referenceId, bibliographyArtifactId: item.bibliographyArtifactId, bibliographyRevisionId: item.bibliographyRevisionId, entryId: item.entryId, reason: item.reason } satisfies ManuscriptBibliographySelection;
    });
    if (new Set(requested.map((item) => item.referenceId)).size !== requested.length) agentFail("invalid_record");
    const references = new Map(document.references.map((reference) => [reference.id, reference]));
    const diff: ManuscriptBibliographyDiff[] = requested.map((selection) => {
      const reference = references.get(selection.referenceId) ?? agentFail("relation_mismatch"), resolved = this.readBibliographyBinding({
        schemaVersion: "1.0.0", artifactId: selection.bibliographyArtifactId, revisionId: selection.bibliographyRevisionId,
        adoptionReceiptId: this.bibliographyAdoption(selection.bibliographyArtifactId, selection.bibliographyRevisionId).id,
        entryId: selection.entryId,
        entryDigest: (() => {
          const exact = this.materials.read({ artifactId: selection.bibliographyArtifactId, revisionId: selection.bibliographyRevisionId }), bundle = parseBibliographyBundle(JSON.parse(exact.text));
          return bundle.entries.find((item) => item.id === selection.entryId)?.contentDigest ?? agentFail("relation_mismatch");
        })(),
        projectionVersion: "1.0.0", confirmationReason: selection.reason,
      });
      return { referenceId: reference.id, sourceRef: reference.sourceRef,
        before: reference.bibliographyBinding && reference.bibliographyProjection ? { binding: reference.bibliographyBinding, projection: reference.bibliographyProjection } : null,
        after: { binding: resolved.binding, projection: resolved.projection }, reason: selection.reason };
    });
    const previewHash = kernelHash({ document, adoptionHead, selections: requested, diff });
    return { base, document, adoptionHead, selections: requested, diff, previewHash };
  }
  bibliographyPreview(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const plan = this.bibliographyPlan(input);
      return { manuscript: plan.document, diff: plan.diff, previewHash: plan.previewHash };
    });
  }
  async bibliographySave(input: unknown): Promise<ManuscriptReadResult> {
    const value = kernelRecord(input, ["manuscriptId", "draftId", "requestId", "previewHash", "selections"]); kernelId(value.manuscriptId, "rman_"); agentId(value.draftId); kernelText(value.requestId, 128); kernelText(value.previewHash, 64);
    const draftId = id("md_", { manuscriptId: value.manuscriptId, requestId: value.requestId }), requestId = `${requestPrefix}draft:${value.manuscriptId}:${draftId}`,
      prior = this.rows().find((row) => row.request_id === requestId),
      plan = withMaterialVerificationScope(this.db, this.projectId, () => this.bibliographyPlan({ manuscriptId: value.manuscriptId, draftId: value.draftId, selections: value.selections }, Boolean(prior)));
    if (!prior && plan.previewHash !== value.previewHash) agentFail("review_preview_changed");
    const references = plan.document.references.map((reference) => {
      const change = plan.diff.find((item) => item.referenceId === reference.id);
      if (!change) return reference;
      return { ...reference, title: change.after.projection.title, authors: change.after.projection.authors, year: change.after.projection.year,
        doi: change.after.projection.doi, missingFields: [change.after.projection.authors.length ? null : "author", change.after.projection.year === null ? "year" : null,
          change.after.projection.doi === null ? "doi" : null, change.after.projection.title === null ? "title" : null].filter((field): field is "author" | "year" | "doi" | "title" => field !== null),
        bibliographyBinding: change.after.binding, bibliographyProjection: change.after.projection };
    });
    const changed = references.some((reference, index) => kernelHash(reference) !== kernelHash(plan.document.references[index]));
    if (!changed) return this.read({ manuscriptId: plan.document.manuscriptId, draftId: plan.document.draftId });
    const document = parseManuscriptDocument({ ...plan.document, authorEdit: undefined, references, draftId, parentDraftId: plan.document.draftId, previousDraftId: plan.document.draftId, version: plan.document.version + 1 }, this.projectId);
    if (prior) {
      const existing = this.doc(document.manuscriptId, document.draftId).document;
      if (kernelHash(existing) !== kernelHash(document)) agentFail("idempotency_conflict");
      return this.read({ manuscriptId: document.manuscriptId, draftId: document.draftId });
    }
    withMaterialVerificationScope(this.db, this.projectId, () => { this.validateDocumentEvidence(document); });
    const parentCandidates = uniq([plan.base.candidate.id, ...this.bibliographyCandidateIds(document)], (candidateId) => candidateId);
    await this.materials.intake({ requestId, name: "研究稿件.json", mode: "text", text: JSON.stringify(document), derivedFromCandidateIds: parentCandidates });
    return this.read({ manuscriptId: document.manuscriptId, draftId: document.draftId });
  }
  /**
   * Create an export only from the exact manuscript draft/revision whose Kernel
   * adoption receipt and managed bytes still validate. Draft previews never
   * enter this path.
   */
  exportProjection(input: unknown): ManuscriptExportProjection {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.exportProjectionInVerificationScope(input));
  }
  private hasExportedAuthorStatements(projection: ManuscriptExportProjection) {
    return projection.sections.some(section => section.blocks.some(block => block.authorStatement));
  }
  private exportProjectionInVerificationScope(input: unknown, presentation: "current" | "stored" | "legacy" = "current"): ManuscriptExportProjection {
    const value = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId"]);
    if (typeof value.manuscriptId !== "string" || typeof value.draftId !== "string" ||
      typeof value.artifactId !== "string" || typeof value.revisionId !== "string") agentFail("invalid_record");
    kernelId(value.manuscriptId, "rman_");
    agentId(value.draftId); agentId(value.artifactId); agentId(value.revisionId);
    const record = this.doc(value.manuscriptId, value.draftId), document = record.document;
    const adoption = this.adoptionFor(document.manuscriptId, document.draftId);
    if (!adoption) agentFail("authority_required");
    if (adoption.manuscriptId !== value.manuscriptId || adoption.draftId !== value.draftId ||
      adoption.artifactId !== value.artifactId || adoption.revisionId !== value.revisionId) agentFail("relation_mismatch");
    this.validateDocumentEvidence(document);

    const figures = new Map<string, ManuscriptExportFigureInput>();
    for (const section of document.sections) for (const block of section.blocks) {
      if (block.kind !== "figure") continue;
      const ref = block.figureRef ?? agentFail("relation_mismatch"), exact = this.adoptedFigure(ref), png = exact.figure.assets.png;
      figures.set(block.id, {
        figureId: exact.figure.figureId,
        figureRef: { artifactId: ref.artifactId, revisionId: ref.revisionId },
        caption: block.figureCaption ?? exact.figure.spec.caption,
        altText: block.figureAltText ?? exact.figure.spec.altText,
        authorExplanation: block.figureAuthorExplanation ?? exact.figure.spec.authorExplanation,
        png: { base64: png.data, digest: png.digest, bytes: png.bytes, width: png.width, height: png.height },
        specDigest: kernelHash(exact.figure.spec),
        plotDataDigest: exact.figure.plotData.plotDataDigest,
        ...(exact.figure.spec.kind === "group-mean-comparison" ? { sources: figureResultsSources(exact.figure.spec).map(source => {
          if (source.role !== "old" && source.role !== "new") agentFail("result_unproven");
          return { role: source.role, sourceId: source.sourceId, ref: source.ref, projectionDigest: source.projectionDigest };
        }) } : {}),
      });
    }
    const correctedWording = new Set(presentation === "current" && flatten(document).some(({ block }) =>
      block.updateStatus === "needs_calibration" && isDescriptiveAuthorStatement(block) && !block.bindings.length)
      ? this.readInVerificationScope({ manuscriptId: document.manuscriptId, draftId: document.draftId }).authorStatements
        .filter(statement => statement.judgmentStatus === "review_required").map(statement => statement.blockId)
      : []);
    const authorStatements = new Map<string, ManuscriptAuthorStatement>();
    if (presentation !== "legacy") for (const { block } of flatten(document)) {
      const statement = this.projectAuthorStatement(block);
      if (statement) {
        const { source, historicalReview, wordingChange, ...exported } = statement;
        void source; void historicalReview; void wordingChange;
        authorStatements.set(block.id, correctedWording.has(block.id) ? { ...exported, status: "review_required" } : exported);
      }
    }
    const displayedDocument = correctedWording.size ? { ...document, sections: document.sections.map(section => ({ ...section,
      blocks: section.blocks.map(block => correctedWording.has(block.id) ? { ...block, updateStatus: "review_required" as const } : block),
    })) } : document;
    return createManuscriptExportProjection(displayedDocument, {
      projectId: this.projectId,
      manuscriptId: document.manuscriptId,
      draftId: document.draftId,
      artifactId: adoption.artifactId,
      revisionId: adoption.revisionId,
      receiptId: adoption.receiptId,
      revisionDigest: adoption.revisionDigest,
      title: document.title,
      language: document.language,
      version: document.version,
    }, figures, authorStatements);
  }
  async externalImport(input: unknown, snapshotBytes: Uint8Array): Promise<{ snapshot: ManuscriptExternalSnapshotView }> {
    const v = kernelRecord(input, ["manuscriptId", "baselineDraftId", "baselineReceiptId", "format", "name", "requestId", "handoffManifest"]);
    kernelId(v.manuscriptId, "rman_"); agentId(v.baselineDraftId); agentId(v.baselineReceiptId);
    if (v.format !== "markdown" && v.format !== "docx") agentFail("invalid_record");
    kernelText(v.name, 200); kernelText(v.requestId, 128);
    if (/[\\/]/.test(v.name) || Array.from(v.name).some(character => character.charCodeAt(0) < 32) || !v.name.trim()) agentFail("invalid_record");
    const expectedExtension = v.format === "markdown" ? /\.(?:md|markdown)$/i : /\.docx$/i;
    if (!expectedExtension.test(v.name)) agentFail("invalid_record");
    if (!(snapshotBytes instanceof Uint8Array) || snapshotBytes.byteLength === 0 || snapshotBytes.byteLength > 32 * 1024 * 1024) agentFail("material_too_large");
    const immutableBytes = new Uint8Array(snapshotBytes), rawDigest = byteDigest(immutableBytes), format = v.format;
    const { manuscriptId, baselineDraftId, baselineReceiptId } = v;
    const { baseline, baselineIdentity, formatResult, rawSources } = withMaterialVerificationScope(this.db, this.projectId, () => {
      const baseline = this.doc(manuscriptId, baselineDraftId), adoption = this.adoptionFor(manuscriptId, baselineDraftId);
      if (adoption?.receiptId !== baselineReceiptId) agentFail("authority_required");
      const identity = { manuscriptId, draftId: baselineDraftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId };
      let projection = this.exportProjection(identity);
      const parseFormat = (source: ManuscriptExportProjection) => parseExternalManuscriptSnapshot({ bytes: immutableBytes, format,
        projection: source, baseMarkdown: renderManuscriptHandoffMarkdown(baseline.document, source), ...(v.handoffManifest !== undefined ? { handoffManifest: v.handoffManifest } : {}) });
      let formatResult = parseFormat(projection);
      const baselineMismatch = (result: typeof formatResult) => result.unsupported.some(issue => issue.code === "handoff_baseline_mismatch");
      if (this.hasExportedAuthorStatements(projection) && baselineMismatch(formatResult)) {
        for (const presentation of ["stored", "legacy"] as const) {
          const prior = this.exportProjectionInVerificationScope(identity, presentation);
          if (prior.projectionHash === projection.projectionHash) continue;
          const priorResult = parseFormat(prior);
          if (!baselineMismatch(priorResult)) { projection = prior; formatResult = priorResult; break; }
        }
      }
      const baselineIdentity: ManuscriptExternalSnapshot["baseline"] = { projectId: this.projectId, ...identity,
        receiptId: adoption.receiptId, revisionDigest: adoption.revisionDigest, candidateId: baseline.candidate.id, projectionHash: projection.projectionHash };
      const rawSources = [baseline.candidate.id, ...this.externalSourceCandidateIds(baseline.document)].sort();
      return { baseline, baselineIdentity, formatResult, rawSources };
    });
    const parsed = parseManuscriptExternalFormatResult({ format: formatResult.format, parserVersion: formatResult.parserVersion, rawDigest: formatResult.rawDigest,
      rawBytes: formatResult.rawBytes, authorMetadata: formatResult.authorMetadata, blocks: formatResult.blocks, comments: formatResult.comments, unmapped: formatResult.unmapped,
      unsupported: formatResult.unsupported, warnings: formatResult.warnings });
    if (parsed.format !== v.format || parsed.rawDigest !== rawDigest || parsed.rawBytes !== immutableBytes.byteLength) agentFail("source_changed");
    const snapshotId = kernelHash({ projectId: this.projectId, manuscriptId: v.manuscriptId, format: v.format, name: v.name, rawDigest,
      parserVersion: parsed.parserVersion, baseline: baselineIdentity });
    const previewSnapshot = {
      format: "sestina-manuscript-external-snapshot", schemaVersion: "1.0.0", projectId: this.projectId, manuscriptId: v.manuscriptId,
      snapshotId, rawCandidateId: `mat_${"0".repeat(32)}`, fileFormat: v.format, name: v.name, createdAt: new Date().toISOString(), rawDigest,
      parserVersion: parsed.parserVersion, baseline: baselineIdentity, authorMetadata: parsed.authorMetadata, blocks: parsed.blocks, comments: parsed.comments,
      unmapped: parsed.unmapped, unsupported: parsed.unsupported, warnings: parsed.warnings,
    };
    if (Buffer.byteLength(JSON.stringify(previewSnapshot), "utf8") > 2 * 1024 * 1024)
      throw new ManuscriptExternalFormatError("external_manuscript_limit", "external manuscript snapshot exceeds the managed output limit");
    const externalIntake = async (materialInput: unknown, bytes?: Uint8Array) => {
      try { return await this.materials.intake(materialInput, bytes); }
      catch (error) {
        if (error instanceof MaterialFault && error.reasons.includes("material_output_limit"))
          throw new ManuscriptExternalFormatError("external_manuscript_limit", "external manuscript exceeds the managed output limit");
        throw error;
      }
    };
    const rawCandidate = await externalIntake({ requestId: externalRawRequest(snapshotId), name: v.name, mode: "copy", derivedFromCandidateIds: rawSources }, immutableBytes);
    if (rawCandidate.material.original.digest !== rawDigest || rawCandidate.material.original.bytes !== immutableBytes.byteLength) agentFail("source_changed");
    const snapshot: ManuscriptExternalSnapshot = {
      format: "sestina-manuscript-external-snapshot", schemaVersion: "1.0.0", projectId: this.projectId, manuscriptId: v.manuscriptId,
      snapshotId, rawCandidateId: rawCandidate.id, fileFormat: v.format, name: v.name, createdAt: rawCandidate.createdAt, rawDigest,
      parserVersion: parsed.parserVersion, baseline: baselineIdentity, authorMetadata: parsed.authorMetadata, blocks: parsed.blocks, comments: parsed.comments,
      unmapped: parsed.unmapped, unsupported: parsed.unsupported, warnings: parsed.warnings,
    };
    const snapshotCandidate = await externalIntake({ requestId: externalSnapshotRequest(snapshotId), name: "外部稿件候选快照.json", mode: "text",
      text: JSON.stringify(snapshot), derivedFromCandidateIds: [rawCandidate.id, baseline.candidate.id] });
    return { snapshot: this.externalRead({ candidateId: snapshotCandidate.id }) };
  }
  externalList(input: unknown): { candidates: ManuscriptExternalCandidateSummary[] } {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.externalListInVerificationScope(input));
  }
  private externalListInVerificationScope(input: unknown): { candidates: ManuscriptExternalCandidateSummary[] } {
    const v = kernelRecord(input, ["manuscriptId"]); kernelId(v.manuscriptId, "rman_");
    const candidates: ManuscriptExternalCandidateSummary[] = [];
    for (const row of this.rows()) {
      if (!row.request_id.startsWith(externalSnapshotPrefix)) continue;
      try {
        const stored = this.externalSnapshotRecord(row.candidate_id), snapshot = stored.snapshot;
        if (snapshot.manuscriptId !== v.manuscriptId) continue;
        candidates.push({ candidateId: stored.candidate.id, available: true, name: snapshot.name, format: snapshot.fileFormat, createdAt: snapshot.createdAt,
          rawDigest: snapshot.rawDigest, baselineDraftId: snapshot.baseline.draftId });
      } catch {
        candidates.push({ candidateId: row.candidate_id, available: false, reason: "candidate_or_baseline_unavailable" });
      }
    }
    return { candidates };
  }
  externalRead(input: unknown): ManuscriptExternalSnapshotView {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.externalReadInVerificationScope(input));
  }
  /** Internal delivery access to the verified frozen source, never a path supplied by a client. */
  externalWordReplySource(candidateId: string) {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const stored = this.externalSnapshotRecord(candidateId);
      if (stored.snapshot.fileFormat !== "docx") agentFail("relation_mismatch");
      return { snapshot: stored.snapshot, rawBytes: Uint8Array.from(stored.rawBytes) };
    });
  }
  private externalReadInVerificationScope(input: unknown): ManuscriptExternalSnapshotView {
    const v = kernelRecord(input, ["candidateId"]), stored = this.externalSnapshotRecord(v.candidateId);
    return this.externalSnapshotView(stored.candidate.id, stored.snapshot);
  }
  private validateExternalWordChoices(blocks: readonly ManuscriptExternalComparisonBlock[], resolutions: ReturnType<typeof parseManuscriptExternalResolutions>, wordRevisionIds: readonly string[]) {
    const selected = new Set(wordRevisionIds), byBlock = new Map(resolutions.map(resolution => [`${resolution.sectionId}\0${resolution.blockId}`, resolution]));
    for (const block of blocks) {
      if (!block.wordRevisions?.length) continue;
      const hasSelected = block.wordRevisions.some(revision => selected.has(revision.id)), resolution = byBlock.get(`${block.sectionId}\0${block.blockId}`);
      if (hasSelected && (!resolution || resolution.choice === "local")) agentFail("manuscript_scope_violation");
      if (!hasSelected && resolution && resolution.choice !== "local") agentFail("manuscript_scope_violation");
      if (block.wordMerge?.kind === "conflict" && resolution?.choice === "external") agentFail("manuscript_scope_violation");
    }
  }
  externalCompare(input: unknown): ManuscriptExternalComparison {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.externalCompareInVerificationScope(input));
  }
  private externalCompareInVerificationScope(input: unknown, legacyWordComparison = false, legacyImpacts = false): ManuscriptExternalComparison {
    const v = kernelRecord(input, ["candidateId", "mappings", "wordRevisionIds"]), stored = this.externalSnapshotRecord(v.candidateId), snapshot = stored.snapshot,
      mappings = parseManuscriptExternalMappings(v.mappings), wordRevisionIds = parseManuscriptExternalWordRevisionIds(v.wordRevisionIds), selectedRevisions = new Set(wordRevisionIds),
      baseline = stored.baseline.document, head = this.externalFormalHead(snapshot), current = head.record.document,
      projection = this.externalMappedBlocks(snapshot, baseline, mappings), baselineByKey = new Map(flatten(baseline).map(({ section, block }) => [`${section.id}\0${block.id}`, { section, block }])), currentById = new Map(flatten(current).map(({ section, block }) => [block.id, { section, block }])),
      unsupported = snapshot.unsupported.map(issue => ({ code: issue.code, message: issue.message, ...(externalLocator(issue.locator) ? { locator: externalLocator(issue.locator) } : {}) })),
      warnings = snapshot.warnings.map(issue => ({ code: issue.code, message: issue.message, ...(externalLocator(issue.locator) ? { locator: externalLocator(issue.locator) } : {}) })), blocks: ManuscriptExternalComparisonBlock[] = [];
    const knownRevisionIds = new Set(projection.blocks.flatMap(block => (block.wordRevisions ?? []).map(revision => revision.id)));
    if (wordRevisionIds.some(revisionId => !knownRevisionIds.has(revisionId))) agentFail("manuscript_scope_violation");
    for (const external of projection.blocks) {
      const key = `${external.sectionId}\0${external.blockId}`, original = baselineByKey.get(key), local = currentById.get(external.blockId);
      if (!original) continue;
      const selectedWordRevisions = external.wordRevisions?.filter(revision => selectedRevisions.has(revision.id)),
        externalText = selectedWordRevisions ? applyManuscriptExternalWordRevisions(external.baseText, selectedWordRevisions) : external.externalText,
        baseFigureCaption = original.block.figureCaption ?? "", baseFigureAuthorExplanation = original.block.figureAuthorExplanation ?? "",
        externalFigureCaption = external.externalFigureCaption ?? baseFigureCaption, externalFigureAuthorExplanation = external.externalFigureAuthorExplanation ?? baseFigureAuthorExplanation,
        currentText = local?.block.text ?? "", currentFigureCaption = local?.block.figureCaption ?? "", currentFigureAuthorExplanation = local?.block.figureAuthorExplanation ?? "",
        baseContent = blockContent(original.block.text, baseFigureCaption, baseFigureAuthorExplanation), externalContent = blockContent(externalText, externalFigureCaption, externalFigureAuthorExplanation),
        currentContent = blockContent(currentText, currentFigureCaption, currentFigureAuthorExplanation), externalChanged = kernelHash(baseContent) !== kernelHash(externalContent),
        localContentChanged = !local || kernelHash(baseContent) !== kernelHash(currentContent), localAuthorityChanged = Boolean(local && blockAuthority(local.section.id, local.block) !== blockAuthority(original.section.id, original.block)),
        localChanged = localContentChanged || localAuthorityChanged, converged = Boolean(local && !localAuthorityChanged && kernelHash(externalContent) === kernelHash(currentContent)),
        wordMerge = !legacyWordComparison && selectedWordRevisions?.length ? mergeManuscriptWordRevisions(external.baseText, currentText, selectedWordRevisions,
          Boolean(local && blockAuthority(local.section.id, local.block, true) === blockAuthority(original.section.id, original.block, true))) : undefined,
        status: ManuscriptExternalComparisonBlock["status"] = wordMerge?.kind === "conflict" ? "conflict" : wordMerge?.kind === "merged" && localChanged ? "word_merged" :
          !externalChanged && !localChanged ? "unchanged" : externalChanged && !localChanged ? "external_only" : !externalChanged ? "local_only" : converged ? "converged" : "conflict",
        impacts = new Set<string>();
      if (external.nodeKind === "manual_mapping") impacts.add("manual_mapping_requires_user_review");
      if (externalChanged) impacts.add("external_text_changed");
      if (!local) { impacts.add("local_block_removed"); unsupported.push({ code: "local_block_removed", message: "The current adopted manuscript no longer contains this baseline block; an external edit cannot restore or replace it automatically.", locator: JSON.stringify({ sectionId: original.section.id, blockId: original.block.id }) }); }
      else {
        if (local.section.id !== original.section.id) impacts.add("local_block_moved");
        if (localAuthorityChanged) impacts.add("local_source_or_binding_changed");
        if (kernelHash(local.block.figureRef ?? null) !== kernelHash(original.block.figureRef ?? null)) impacts.add("local_figure_revision_changed");
      }
      if (externalChanged && original.block.kind === "figure") { impacts.add("figure_caption_or_explanation_requires_review"); impacts.add("frozen_figure_data_unchanged"); }
      else if (externalChanged) {
        const reviewedStatement = (Boolean(external.wordRevisions?.length) || Boolean(original.block.statementReview)) &&
          isDescriptiveAuthorStatement(original.block) && !original.block.bindings.length;
        const before = wordMerge?.kind === "merged" ? currentText : original.block.text, after = wordMerge?.kind === "merged" ? wordMerge.text : externalText;
        const numericChanged = legacyImpacts ? kernelHash(legacyNumericTokens(before)) !== kernelHash(legacyNumericTokens(after)) : numericOrUnitChanged(before, after, local?.block ?? original.block);
        if (original.block.bindings.length || original.block.resultRefs.length && !reviewedStatement || !legacyImpacts && numericChanged) impacts.add("result_text_needs_calibration");
        if (numericChanged) impacts.add("numeric_or_unit_values_changed");
        if (!legacyImpacts && external.wordRevisions?.length && before !== after) impacts.add("wording_requires_author_review");
        if (original.block.citations.length || original.block.sourceRefs.length || reviewedStatement) impacts.add("citation_or_source_context_requires_review");
        if (original.block.citations.some(citation => citation.manuscriptLocation.offset > externalText.length)) impacts.add("citation_position_may_be_clamped_for_review");
      }
      const row: ManuscriptExternalComparisonBlock = { sectionId: original.section.id, blockId: original.block.id, kind: original.block.kind,
        baseText: original.block.text, currentText, externalText, status, impacts: [...impacts],
        ...(external.wordRevisions?.length ? { wordRevisions: external.wordRevisions } : {}), ...(wordMerge ? { wordMerge } : {}),
        ...(original.block.kind === "figure" ? { baseFigureCaption, currentFigureCaption, externalFigureCaption, baseFigureAuthorExplanation, currentFigureAuthorExplanation, externalFigureAuthorExplanation } : {}) };
      blocks.push(row);
    }
    const baselineBlockIds = new Set(flatten(baseline).map(({ block }) => block.id));
    for (const { section, block } of flatten(current)) if (!baselineBlockIds.has(block.id)) {
      const figure = block.kind === "figure", impacts = ["local_block_added"];
      if (figure) impacts.push("frozen_figure_data_unchanged");
      blocks.push({ sectionId: section.id, blockId: block.id, kind: block.kind, baseText: "", currentText: block.text, externalText: "", status: "local_only", impacts,
        ...(figure ? { baseFigureCaption: "", currentFigureCaption: block.figureCaption ?? "", externalFigureCaption: "", baseFigureAuthorExplanation: "", currentFigureAuthorExplanation: block.figureAuthorExplanation ?? "", externalFigureAuthorExplanation: "" } : {}) });
    }
    const unmapped = projection.unmapped.map(item => ({ id: item.id, text: item.text, reason: item.reason, ...(externalLocator(item.locator) ? { locator: externalLocator(item.locator) } : {}) })),
      snapshotView = this.externalSnapshotView(stored.candidate.id, snapshot), previewHash = kernelHash({ candidateId: stored.candidate.id, snapshotId: snapshot.snapshotId,
        rawDigest: snapshot.rawDigest, baseline: snapshot.baseline, head: { document: current, adoption: head.adoption }, mappings, blocks, unmapped, unsupported, warnings,
        ...(wordRevisionIds.length ? { wordRevisionIds } : {}) });
    return { snapshot: snapshotView, head: { draftId: current.draftId, adoption: head.adoption }, previewHash, blocks, unmapped, unsupported, warnings };
  }
  async externalSave(input: unknown): Promise<{ changed: boolean; read: ManuscriptReadResult | null }> {
    const previous = externalSaveQueues.get(this.db) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(() => this.externalSaveOnce(input));
    externalSaveQueues.set(this.db, next);
    try { return await next; }
    finally { if (externalSaveQueues.get(this.db) === next) externalSaveQueues.delete(this.db); }
  }
  private async externalSaveOnce(input: unknown): Promise<{ changed: boolean; read: ManuscriptReadResult | null }> {
    const v = kernelRecord(input, ["candidateId", "expectedHeadDraftId", "previewHash", "requestId", "resolutions", "mappings", "wordRevisionIds"]);
    agentId(v.expectedHeadDraftId); kernelText(v.previewHash, 64); kernelText(v.requestId, 128);
    const stored = this.externalSnapshotRecord(v.candidateId), snapshot = stored.snapshot,
      mappings = parseManuscriptExternalMappings(v.mappings), resolutions = parseManuscriptExternalResolutions(v.resolutions), wordRevisionIds = parseManuscriptExternalWordRevisionIds(v.wordRevisionIds),
      saveRequestId = externalSaveRequest(snapshot.snapshotId, v.requestId), inputHash = kernelHash({ candidateId: stored.candidate.id,
        expectedHeadDraftId: v.expectedHeadDraftId, previewHash: v.previewHash, mappings, resolutions, ...(wordRevisionIds.length ? { wordRevisionIds } : {}) }),
      savedReceiptCandidate = this.materials.byRequest(saveRequestId);
    if (savedReceiptCandidate) {
      let savedReceipt: Record<string, unknown>;
      try { savedReceipt = JSON.parse(this.materials.blob(savedReceiptCandidate.material.parsed.digest, savedReceiptCandidate.material.parsed.bytes).toString("utf8")) as Record<string, unknown>; }
      catch { return agentFail("corrupt_state"); }
      if (savedReceipt.format !== "sestina-manuscript-external-save" || savedReceipt.schemaVersion !== "1.0.0" || savedReceipt.snapshotCandidateId !== stored.candidate.id || savedReceipt.inputHash !== inputHash)
        agentFail("idempotency_conflict");
      if (savedReceipt.changed !== true) return { changed: false, read: null };
      if (typeof savedReceipt.manuscriptId !== "string" || typeof savedReceipt.draftId !== "string" || !savedReceiptCandidate.material.derivedFromCandidateIds?.includes(stored.candidate.id)) agentFail("corrupt_state");
      const previous = this.doc(savedReceipt.manuscriptId, savedReceipt.draftId);
      if (previous.document.manuscriptId !== snapshot.manuscriptId) agentFail("corrupt_state");
      return { changed: true, read: this.read({ manuscriptId: previous.document.manuscriptId, draftId: previous.document.draftId }) };
    }
    const preview = this.externalCompare({ candidateId: v.candidateId, mappings: v.mappings, ...(wordRevisionIds.length ? { wordRevisionIds } : {}) });
    if (preview.head.draftId !== v.expectedHeadDraftId || preview.previewHash !== v.previewHash) agentFail("manuscript_binding_changed");
    this.validateExternalWordChoices(preview.blocks, resolutions, wordRevisionIds);
    const assertHead = () => {
      const head = this.externalFormalHead(snapshot);
      if (head.record.document.draftId !== preview.head.draftId || kernelHash(head.adoption) !== kernelHash(preview.head.adoption)) agentFail("manuscript_binding_changed");
      return head.record;
    };
    const
      currentRecord = assertHead(), current = currentRecord.document, currentById = new Map(flatten(current).map(({ section, block }) => [block.id, { section, block }])),
      previewByKey = new Map(preview.blocks.map(block => [`${block.sectionId}\0${block.blockId}`, block])), mapped = this.externalMappedBlocks(snapshot, stored.baseline.document, mappings),
      externalByKey = new Map(mapped.blocks.map(block => [`${block.sectionId}\0${block.blockId}`, block])), resolutionsByKey = new Map(resolutions.map(resolution => [`${resolution.sectionId}\0${resolution.blockId}`, resolution]));
    if (resolutions.some(resolution => !previewByKey.has(`${resolution.sectionId}\0${resolution.blockId}`))) agentFail("manuscript_scope_violation");
    const usesCurrentWordText = preview.blocks.some(block => block.wordMerge?.kind === "merged" && block.wordMerge.text !== block.externalText &&
      resolutionsByKey.get(`${block.sectionId}\0${block.blockId}`)?.choice === "external");
    const resolutionSeed = { snapshotId: snapshot.snapshotId, candidateId: stored.candidate.id, headDraftId: current.draftId,
      mappings, resolutions, ...(wordRevisionIds.length ? { wordRevisionIds } : {}), ...(usesCurrentWordText ? { previewHash: preview.previewHash } : {}) };
    const nextDraftId = id("md_", { kind: "external_manuscript_reflow", ...resolutionSeed }), draftRequest = `${requestPrefix}draft:${current.manuscriptId}:${nextDraftId}`;
    const citationPositionAdjustments: string[] = [];
    const persistReceipt = async (changed: boolean, draftId: string | null, draftCandidateId: string | null) => {
      const receipt = { format: "sestina-manuscript-external-save", schemaVersion: "1.0.0", snapshotCandidateId: stored.candidate.id,
        snapshotId: snapshot.snapshotId, manuscriptId: current.manuscriptId, headDraftId: current.draftId, previewHash: preview.previewHash,
        inputHash, mappings, resolutions, ...(wordRevisionIds.length ? { wordRevisionIds } : {}), draftId, changed, rawCandidateId: stored.raw.id, citationPositionAdjustments };
      await this.materials.intake({ requestId: saveRequestId, name: "外部稿件采纳选择.json", mode: "text", text: JSON.stringify(receipt),
        derivedFromCandidateIds: uniq([stored.candidate.id, ...(draftCandidateId ? [draftCandidateId] : [])], candidateId => candidateId) });
    };
    const nextById = new Map<string, Partial<ManuscriptBlock>>();
    for (const [key, resolution] of resolutionsByKey) {
      if (resolution.choice === "local") continue;
      const previewBlock = previewByKey.get(key) ?? agentFail("manuscript_scope_violation"), external = externalByKey.get(key) ?? agentFail("manuscript_scope_violation"),
        local = currentById.get(resolution.blockId), baselineEntry = flatten(stored.baseline.document).find(entry => entry.section.id === resolution.sectionId && entry.block.id === resolution.blockId);
      if (!local || !baselineEntry) agentFail("manuscript_scope_violation");
      let text = local.block.text, figureCaption = local.block.figureCaption, figureAuthorExplanation = local.block.figureAuthorExplanation;
      if (resolution.choice === "external") {
        text = previewBlock.wordMerge?.kind === "merged" ? previewBlock.wordMerge.text : previewBlock.externalText;
        if (external.externalFigureCaption !== undefined) figureCaption = external.externalFigureCaption;
        if (external.externalFigureAuthorExplanation !== undefined) figureAuthorExplanation = external.externalFigureAuthorExplanation;
      } else {
        if (resolution.mergedText !== undefined) text = resolution.mergedText;
        if (resolution.mergedFigureCaption !== undefined) figureCaption = resolution.mergedFigureCaption;
        if (resolution.mergedFigureAuthorExplanation !== undefined) figureAuthorExplanation = resolution.mergedFigureAuthorExplanation;
      }
      if (previewBlock.status === "unchanged" && kernelHash(blockContent(text, figureCaption, figureAuthorExplanation)) !== kernelHash(blockContent(local.block.text, local.block.figureCaption, local.block.figureAuthorExplanation))) agentFail("manuscript_scope_violation");
      const textChanged = text !== local.block.text, figureTextChanged = figureCaption !== local.block.figureCaption || figureAuthorExplanation !== local.block.figureAuthorExplanation;
      if (!textChanged && !figureTextChanged) continue;
      const priorProjection = this.projectBlock(current, local.block.id) ?? agentFail("manuscript_binding_changed"), citationOffsetClamped = local.block.citations.some(citation => citation.manuscriptLocation.offset > text.length),
        citations = local.block.citations.map(citation => citation.manuscriptLocation.offset > text.length ? { ...citation, manuscriptLocation: { ...citation.manuscriptLocation, offset: text.length } } : citation),
        numericChanged = textChanged && numericOrUnitChanged(local.block.text, text, local.block),
        reviewedStatement = (Boolean(external.wordRevisions?.length) || Boolean(local.block.statementReview)) &&
          isDescriptiveAuthorStatement(local.block) && !local.block.bindings.length,
        hasBoundResults = local.block.kind !== "figure" && (local.block.bindings.length > 0 || local.block.resultRefs.length > 0 && !reviewedStatement),
        needsCalibration = local.block.kind !== "figure" && (hasBoundResults && textChanged || numericChanged), basis = local.block.basis === "missing" && textChanged ? "author_claim" as const : local.block.basis,
        retainCalibration = local.block.updateStatus === "needs_calibration" && !(reviewedStatement && !needsCalibration &&
          this.read({ manuscriptId: current.manuscriptId, draftId: current.draftId }).authorStatements.some(statement =>
            statement.blockId === local.block.id && statement.judgmentStatus === "review_required")),
        updateStatus: ManuscriptBlock["updateStatus"] = needsCalibration || retainCalibration ? "needs_calibration" : textChanged || figureTextChanged ? "review_required" : local.block.updateStatus,
        bindingStatus: ManuscriptBlock["bindingStatus"] = needsCalibration && local.block.bindings.length > 0 ? "needs_calibration" : local.block.bindingStatus;
      if (citationOffsetClamped) citationPositionAdjustments.push(local.block.id);
      nextById.set(local.block.id, { text, citations, basis, ...(local.block.kind === "figure" ? { figureCaption, figureAuthorExplanation } : {}),
        ...(textChanged && local.block.statementReview ? { statementReview: undefined } : {}),
        ...(textChanged || figureTextChanged ? { editKind: "restructure" as const, editOrigin: { kind: "author" as const, runId: null, candidateId: null, baseDraftId: current.draftId, baseBlockDigest: priorProjection.blockDigest } } : {}),
        updateStatus, bindingStatus, ...(textChanged && local.block.authorEvidence ? { authorEvidence: { ...local.block.authorEvidence, supportStatus: "needs_review" as const }, bindingStatus: "unverified" as const } : {}) });
    }
    if (!nextById.size) { await persistReceipt(false, null, null); return { changed: false, read: null }; }
    const sections = current.sections.map(section => ({ ...section, blocks: section.blocks.map(block => {
      const update = nextById.get(block.id); return update ? { ...block, ...update } : block;
    }) })), document = parseManuscriptDocument({ ...current, authorEdit: undefined, sections, draftId: nextDraftId, parentDraftId: current.draftId,
      previousDraftId: current.draftId, version: current.version + 1 }, this.projectId);
    this.validateDocumentEvidence(document);
    const existing = this.materials.byRequest(draftRequest);
    if (existing) {
      const prior = this.doc(current.manuscriptId, nextDraftId);
      if (prior.candidate.id !== existing.id || kernelHash(prior.document) !== kernelHash(document)) agentFail("manuscript_binding_changed");
      await persistReceipt(true, nextDraftId, existing.id);
      return { changed: true, read: this.read({ manuscriptId: current.manuscriptId, draftId: nextDraftId }) };
    }
    const draftCandidate = await this.materials.intake({ requestId: draftRequest, name: "研究稿件.json", mode: "text", text: JSON.stringify(document),
      derivedFromCandidateIds: uniq([...this.documentCandidateDependencies(document, currentRecord.candidate.id), stored.candidate.id, stored.raw.id, stored.baseline.candidate.id], candidateId => candidateId) },
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, assertHead);
    await persistReceipt(true, document.draftId, draftCandidate.id);
    return { changed: true, read: this.read({ manuscriptId: document.manuscriptId, draftId: document.draftId }) };
  }
  list() {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.listInVerificationScope());
  }
  private listInVerificationScope() {
    const groups = new Map<string, ReturnType<KernelManuscripts["docs"]>>();
    for (const row of this.docs()) { const list = groups.get(row.document.manuscriptId) ?? []; list.push(row); groups.set(row.document.manuscriptId, list); }
    const manuscripts = [...groups.values()].map((items) => { const current = items.at(-1) ?? agentFail("relation_mismatch"); return { manuscriptId: current.document.manuscriptId, title: current.document.title, language: current.document.language, draftId: current.document.draftId, version: current.document.version, draftIds: items.map((item) => item.document.draftId), adoption: this.adoptionFor(current.document.manuscriptId, current.document.draftId), pendingReview: this.pendingFor(current.document.manuscriptId, current.document.draftId), updatedAt: current.candidate.createdAt }; });
    return { manuscripts, sources: this.sourceChoices() };
  }
  private sourceChoices(): ManuscriptSourceChoice[] {
    const choices: ManuscriptSourceChoice[] = [], brief = projectBrief(readKernelSnapshot(this.db, this.projectId)).brief;
    if (brief) for (const version of brief.versions) choices.push({ id: `brief:${version.id}`, kind: "brief", title: version.projectQuestion || version.currentTask || "Research Brief", artifactId: null, revisionId: version.id, candidateId: null, draftId: null, sourceRef: null, current: version.id === brief.currentVersionId, adopted: true, available: true, receiptId: null, runId: null });
    for (const view of new KernelDesigns(this.db, this.projectId).list().designs) if (view.adoption) choices.push({ id: `design:${view.candidateId}:${view.draftId}`, kind: "design", title: view.design.researchQuestion, artifactId: null, revisionId: null, candidateId: view.candidateId, draftId: view.draftId, sourceRef: null, current: true, adopted: true, available: true, receiptId: view.adoption.receiptId, runId: null });
    for (const version of this.figures.listAdopted().versions) if (version.available) try {
      const { figure, read } = this.adoptedFigure({ artifactId: version.artifactId, revisionId: version.revisionId });
      const sources = figureResultsSources(figure.spec), single = sources.length === 1 ? sources[0] : undefined;
      const figureSources = figure.spec.kind === "group-mean-comparison" ? sources.map(source => {
        if (source.role !== "old" && source.role !== "new") agentFail("result_unproven");
        return { role: source.role, sourceId: source.sourceId, ref: source.ref, projectionDigest: source.projectionDigest };
      }) : undefined;
      choices.push({ id: `figure:${version.artifactId}:${version.revisionId}`, kind: "figure", title: version.title, artifactId: version.artifactId, revisionId: version.revisionId, candidateId: null, draftId: version.draftId, sourceRef: single?.ref ?? null, current: version.isCurrent, adopted: true, available: true, receiptId: read.adoption?.receiptId ?? agentFail("authority_required"), runId: single?.ref.runId ?? null, ...(figureSources ? { figureSources } : {}) });
    } catch { /* Corrupt, forgotten or cross-project figures are not selectable. */ }
    for (const artifact of this.materials.list().artifacts) for (const revision of artifact.revisions) {
      const m = revision.managedMaterial, isCurrent = artifact.activeRevisionId === revision.id;
      if (m?.literature?.kind === "literature_draft") choices.push({ id: `literature:${artifact.id}:${revision.id}`, kind: "literature", title: artifact.title, artifactId: artifact.id, revisionId: revision.id, candidateId: null, draftId: m.literature.draftCandidateId, sourceRef: null, current: isCurrent, adopted: true, available: true, receiptId: null, runId: m.literature.runId });
      if (m?.results) choices.push({ id: `results:${artifact.id}:${revision.id}`, kind: "results", title: artifact.title, artifactId: artifact.id, revisionId: revision.id, candidateId: null, draftId: m.results.draftCandidateId, sourceRef: null, current: isCurrent, adopted: true, available: true, receiptId: null, runId: m.results.runId });
      if (m?.opinions) choices.push({ id: `revision_evidence:${artifact.id}:${revision.id}`, kind: "revision_evidence", title: artifact.title, artifactId: artifact.id, revisionId: revision.id, candidateId: null, draftId: null, sourceRef: null, current: isCurrent, adopted: true, available: true, receiptId: null, runId: null });
      if (m && !m.literature && !m.authorMatrix && !m.results && !m.manuscript && !m.opinions && !m.figure) choices.push({ id: `source:${artifact.id}:${revision.id}`, kind: "source", title: artifact.title, artifactId: artifact.id, revisionId: revision.id, candidateId: null, draftId: null, sourceRef: null, current: isCurrent, adopted: true, available: m.availability === "parsed" || m.availability === "partial", receiptId: null, runId: null });
    }
    for (const row of this.db.all<{ candidate_id: string }>("SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'reproduction:report:%' ORDER BY rowid", this.projectId)) try { const report = new KernelReproduction(this.db, this.projectId).reportView({ reportId: row.candidate_id }); choices.push({ id: `reproduction:${row.candidate_id}`, kind: "reproduction", title: report.contract.contract.title, artifactId: null, revisionId: null, candidateId: row.candidate_id, draftId: row.candidate_id, sourceRef: null, current: true, adopted: Boolean(report.adoption), available: report.verified, receiptId: null, runId: report.value.runId }); } catch { /* corrupt or unavailable reports are not selectable */ }
    return choices;
  }
  private sourceRefs(doc: ManuscriptDocument) { return uniq(flatten(doc).flatMap(({ block }) => [...block.sourceRefs, ...block.citations.map((citation) => citation.sourceRef)]), (ref) => kernelHash(ref)); }
  private resultRefs(doc: ManuscriptDocument) { return uniq(flatten(doc).flatMap(({ block }) => block.resultRefs), (ref) => kernelHash(ref)); }
  private sameDependencies(doc: ManuscriptDocument, sourceRefs: unknown, resultRefs: unknown) { return kernelHash(this.sourceRefs(doc)) === kernelHash(sourceRefs) && kernelHash(this.resultRefs(doc)) === kernelHash(resultRefs); }
  private readSourceRef(ref: { artifactId: string; revisionId: string; fragmentId?: string }) { return this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId, ...(ref.fragmentId ? { fragmentId: ref.fragmentId } : {}) }); }
  private bibliographyAdoption(artifactId: string, revisionId: string) {
    const receipts = this.db.all<{ data: string }>("SELECT data FROM research_transition_receipts WHERE project_id=?", this.projectId), artifact = this.materials.list().artifacts.find((item) => item.id === artifactId && !item.tombstone), revision = artifact?.revisions.find((item) => item.id === revisionId);
    if (!artifact || !revision?.managedMaterial) agentFail("relation_mismatch");
    for (const row of receipts) try {
      const receipt = parseKernelReceipt(JSON.parse(row.data));
      if (receipt.projectId !== this.projectId || !receipt.reviewId || !(receipt.effectKind === "register_material" || receipt.effectKind === "append_revision") ||
        !receipt.resultingObjects.some((object) => object.kind === "artifact" && object.id === artifactId) || !receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === revisionId)) continue;
      const reviewRow = this.db.get<{ data: string }>("SELECT data FROM research_reviews WHERE project_id=? AND review_id=?", this.projectId, receipt.reviewId);
      if (!reviewRow) continue;
      const review = parseKernelReview(JSON.parse(reviewRow.data));
      if (review.status === "committed" && review.terminalOutcome?.receiptId === receipt.id) return receipt;
    } catch { /* unrelated receipt */ }
    agentFail("authority_required");
  }
  /** Resolve an exact entry through its adopted immutable revision and Review receipt. */
  readBibliographyBinding(input: unknown): { binding: BibliographyBinding; projection: BibliographyManuscriptProjection; entry: BibliographyEntry } {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.readBibliographyBindingInVerificationScope(input));
  }
  private readBibliographyBindingInVerificationScope(input: unknown): { binding: BibliographyBinding; projection: BibliographyManuscriptProjection; entry: BibliographyEntry } {
    const value = kernelRecord(input, ["schemaVersion", "artifactId", "revisionId", "adoptionReceiptId", "entryId", "entryDigest", "projectionVersion", "confirmationReason"]);
    if (value.schemaVersion !== "1.0.0" || value.projectionVersion !== "1.0.0") agentFail("invalid_record");
    kernelId(value.artifactId, "rart_"); kernelId(value.revisionId, "rrev_"); kernelId(value.adoptionReceiptId, "rrcp_"); kernelText(value.entryId, 160); kernelText(value.entryDigest, 64); kernelText(value.confirmationReason, 2048);
    if (!/^[a-f0-9]{64}$/u.test(value.entryDigest)) agentFail("invalid_record");
    const receipt = this.bibliographyAdoption(value.artifactId, value.revisionId);
    if (receipt.id !== value.adoptionReceiptId) agentFail("authority_required");
    const source = this.materials.read({ artifactId: value.artifactId, revisionId: value.revisionId }), bundle = parseBibliographyBundle(JSON.parse(source.text)), entry = bundle.entries.find((item) => item.id === value.entryId) ?? agentFail("relation_mismatch");
    if (entry.contentDigest !== value.entryDigest) agentFail("relation_mismatch");
    const projection = projectBibliographyEntry(entry);
    return { binding: { schemaVersion: "1.0.0", artifactId: value.artifactId, revisionId: value.revisionId, adoptionReceiptId: receipt.id, entryId: entry.id, entryDigest: entry.contentDigest, projectionVersion: "1.0.0", confirmationReason: value.confirmationReason }, projection, entry };
  }
  private bibliographyCandidateIds(document: ManuscriptDocument) {
    return uniq(document.references.flatMap((reference) => reference.bibliographyBinding ? [this.materials.read({ artifactId: reference.bibliographyBinding.artifactId, revisionId: reference.bibliographyBinding.revisionId }).material.candidateId] : []), (candidateId) => candidateId);
  }
  private documentCandidateDependencies(document: ManuscriptDocument, previousCandidateId?: string) {
    return uniq([...(previousCandidateId ? [previousCandidateId] : []), ...this.bibliographyCandidateIds(document)], (candidateId) => candidateId);
  }
  private readResultsMaterial(ref: { artifactId: string; revisionId: string }) {
    const exact = this.materials.read(ref), provenance = exact.material.results;
    if (!provenance) agentFail("relation_mismatch");
    const results = new KernelResults(this.db, this.projectId).readDraft({ runId: provenance.runId, candidateId: provenance.candidateId, draftId: provenance.draftCandidateId });
    if (results.document.projectId !== this.projectId || results.document.runId !== provenance.runId || results.document.candidateId !== provenance.candidateId) agentFail("result_unproven");
    return { exact, provenance, results };
  }
  private projectAuthorStatement(block: ManuscriptBlock, previousText?: string): ManuscriptAuthorStatement | undefined {
    const ref = block.resultMaterialRef;
    if (!ref || block.sourceBlockId !== descriptiveInterpretationId || block.basis !== "author_claim") return undefined;
    const manuscriptReview = block.updateStatus === "current" && block.statementReview && manuscriptStatementReviewTextMatches(block.text, block.statementReview.text) ? block.statementReview : undefined;
    const statement: ManuscriptAuthorStatement = {
      blockId: block.id,
      resultMaterialRef: { ...ref, version: null },
      status: block.updateStatus,
      outputs: block.resultRefs.map(source => ({
        role: manuscriptReview ? kernelHash(source) === kernelHash(manuscriptReview.sources.old) ? "old" : "new" : null,
        ref: source,
      })),
      ...(manuscriptReview ? { manuscriptReview } : {}),
    };
    try {
      const artifact = this.materials.registeredArtifact(ref.artifactId);
      const versionOf = (revisionId: string) => artifact.revisions.findIndex(revision => revision.id === revisionId) + 1 || null;
      statement.resultMaterialRef.version = versionOf(ref.revisionId);
      const { provenance, results: { document } } = this.readResultsMaterial(ref);
      const sourceBlock = document.blocks.find(candidate => candidate.id === block.sourceBlockId);
      if (!document.localDescriptive || sourceBlock?.kind !== "interpretation" || !sourceBlock.selected) return undefined;
      statement.source = { text: sourceBlock.text, reason: null };
      const comparison = document.comparison;
      if (comparison?.tableJoin && !manuscriptReview) {
        const oldRef = kernelHash(comparison.oldSource.ref), newRef = kernelHash(comparison.newSource.ref);
        for (const output of statement.outputs) {
          const digest = kernelHash(output.ref);
          output.role = digest === oldRef ? "old" : digest === newRef ? "new" : null;
        }
      }
      const review = document.authorStatementReview;
      if (review?.decision.kind === "comparison" && (block.text !== sourceBlock.text || block.updateStatus !== "current")) {
        const sources = document.sources.filter(source => sourceBlock.sourceIds.includes(source.sourceId));
        const comparisonRefs = comparison?.tableJoin ? [comparison.oldSource.ref, comparison.newSource.ref] : [];
        const match = matchHistoricalResultsReview({ currentText: block.text, sourceText: sourceBlock.text,
          blockRefs: block.resultRefs, sourceRefs: sources.map(source => source.ref), comparisonRefs });
        if (review.target.artifactId !== ref.artifactId || kernelHash(provenance.target ?? null) !== kernelHash(review.target)) {
          statement.historicalReview = { status: "unmatched", reason: "source_unavailable" };
        } else if (match.status === "unmatched") {
          statement.historicalReview = match;
        } else {
          const checked = compareAnalysisTableJoinResults(this.materials, { resultRef: block.resultRefs[0], newSourceRef: block.resultRefs[1] });
          const group = review.decision.group;
          if (checked.differences.length || !checked.rows.some(row => row.kind === group.kind && row.group === group.group))
            statement.historicalReview = { status: "unmatched", reason: "output_mismatch" };
          else statement.historicalReview = { ...match, review: { ...review, target: { ...review.target, version: versionOf(review.target.revisionId) } } };
        }
      }
      if (review?.target.artifactId === ref.artifactId && kernelHash(provenance.target ?? null) === kernelHash(review.target)) {
        const sources = document.sources.filter(source => sourceBlock.sourceIds.includes(source.sourceId));
        if (kernelHash(block.resultRefs) === kernelHash(sources.map(source => source.ref))) {
          statement.source.reason = review.reason;
          if (!manuscriptReview && manuscriptStatementReviewTextMatches(block.text, sourceBlock.text) && block.updateStatus === "current") {
            statement.review = { ...review, target: { ...review.target, version: versionOf(review.target.revisionId) } };
            if (review.decision.kind === "old_only" && sourceBlock.sourceIds.length === 2) {
              const originalOldSourceId = sourceBlock.sourceIds[0];
              for (const output of statement.outputs)
                output.role = resultsSourceId(output.ref) === originalOldSourceId ? "old" : "new";
            }
          }
        }
      }
    } catch (error) {
      if (!(error instanceof KernelFault || error instanceof AgentFault || error instanceof MaterialFault || error instanceof SyntaxError)) throw error;
      statement.historicalReview = { status: "unmatched", reason: "source_unavailable" };
      // A historical manuscript can still display its saved references when the underlying Results cannot be read.
    }
    const wordingChange = statement.historicalReview && previousText !== undefined ? changedManuscriptSentence(previousText, block.text) : undefined;
    if (wordingChange) statement.wordingChange = wordingChange;
    return statement;
  }
  private validateCitationRemap(remap: ManuscriptCitationRemap) {
    const { from, to } = remap;
    if (!from.quote || from.quote !== to.quote || from.sourceRef.artifactId !== to.sourceRef.artifactId || from.sourceRef.revisionId === to.sourceRef.revisionId) agentFail("quote_mismatch");
    const previous = this.readSourceRef(from.sourceRef);
    if (!previous.sourceRef || previous.material.literature || previous.material.authorMatrix || previous.material.results || previous.material.manuscript || previous.material.opinions || previous.material.figure || kernelHash(previous.sourceRef) !== kernelHash(from.sourceRef) || previous.text.slice(from.start, from.end) !== from.quote) agentFail("quote_mismatch");
    const source = this.materials.read({ artifactId: to.sourceRef.artifactId, revisionId: to.sourceRef.revisionId });
    if (source.material.literature || source.material.authorMatrix || source.material.results || source.material.manuscript || source.material.opinions || source.material.figure) agentFail("quote_mismatch");
    let absoluteStart = source.text.indexOf(to.quote), occurrenceCount = absoluteStart < 0 ? 0 : 1;
    while (absoluteStart >= 0) { const next = source.text.indexOf(to.quote, absoluteStart + 1); if (next < 0) break; occurrenceCount += 1; absoluteStart = next; }
    if (occurrenceCount !== 1 || absoluteStart < 0) agentFail("quote_mismatch");
    const absoluteEnd = absoluteStart + to.quote.length, fragments = source.fragments.filter((fragment) => fragment.locator.start <= absoluteStart && fragment.locator.end >= absoluteEnd);
    if (fragments.length !== 1) agentFail("quote_mismatch");
    const fragment = fragments[0] ?? agentFail("quote_mismatch"), exact = this.materials.read({ artifactId: to.sourceRef.artifactId, revisionId: to.sourceRef.revisionId, fragmentId: fragment.id }), exactSourceRef = exact.sourceRef ? parseMaterialSourceRef(exact.sourceRef) : undefined;
    if (!exactSourceRef) agentFail("quote_mismatch");
    const expected: ManuscriptCitationSource = {
      sourceKey: `${to.sourceRef.artifactId}:${to.sourceRef.revisionId}:${fragment.id}`,
      start: absoluteStart - fragment.locator.start,
      end: absoluteEnd - fragment.locator.start,
      quote: to.quote,
      sourceRef: exactSourceRef,
      locator: { ...exactSourceRef.locator, start: absoluteStart, end: absoluteEnd },
    };
    if (kernelHash(expected) !== kernelHash(to) || exact.text.slice(expected.start, expected.end) !== to.quote) agentFail("quote_mismatch");
  }
  private canonicalResultsBlock(block: ManuscriptBlock, text: string) {
    if (!block.resultMaterialRef || !block.sourceBlockId) return null;
    try {
      const { results } = this.readResultsMaterial(block.resultMaterialRef), sourceBlock = results.document.blocks.find((candidate) => candidate.id === block.sourceBlockId);
      if (!sourceBlock?.selected || sourceBlock.text !== text) return null;
      const sources = results.document.sources.filter((source) => sourceBlock.sourceIds.includes(source.sourceId)), refs = uniq(sources.map((source) => source.ref), (ref) => kernelHash(ref)), bindings = results.document.bindings.filter((binding) => sourceBlock.bindingIds.includes(binding.id));
      if (kernelHash(block.resultRefs) !== kernelHash(refs) || kernelHash(block.resultSources) !== kernelHash(sources) || kernelHash(block.bindings) !== kernelHash(bindings)) return null;
      return { bindingStatus: sourceBlock.bindingStatus, updateStatus: sourceBlock.updateStatus };
    } catch { return null; }
  }
  private canonicalizeFigureBlocks(input: unknown, previous: ManuscriptDocument) {
    const document = kernelRecord(input, ["format", "schemaVersion", "projectId", "manuscriptId", "draftId", "parentDraftId", "previousDraftId", "version", "title", "language", "selection", "sections", "references", "terminology", "authorEdit"]);
    if (document.authorEdit !== undefined && kernelHash(document.authorEdit) !== kernelHash(previous.authorEdit ?? null)) agentFail("manuscript_binding_changed");
    if (!Array.isArray(document.sections)) agentFail("invalid_record");
    const oldBlocks = new Map(flatten(previous).map(({ block }) => [block.id, block]));
    const sections = document.sections.map((rawSection) => {
      const section = kernelRecord(rawSection, ["id", "kind", "title", "blocks"]);
      if (!Array.isArray(section.blocks)) agentFail("invalid_record");
      const blocks = section.blocks.map((rawBlock) => {
        const block = kernelRecord(rawBlock, ["id", "kind", "text", "basis", "sourceRefs", "citations", "resultRefs", "resultSources", "resultsPresentation", "bindings", "bindingStatus", "updateStatus", "editKind", "editOrigin", "sourceBlockId", "planRef", "literatureMaterialRef", "citationRemaps", "derivedFromBlocks", "resultMaterialRef", "statementReview", "reproductionReportId", "figureRef", "figureCaption", "figureAltText", "figureAuthorExplanation", "tableTitle", "modelText", "authorEvidence"]);
        if (block.kind !== "figure") return block;
        const ref = kernelRecord(block.figureRef, ["artifactId", "revisionId"]); kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_");
        const exactRef = { artifactId: ref.artifactId, revisionId: ref.revisionId },
          { figure, resultRefs, resultSources, bindings } = this.adoptedFigure(exactRef), prior = typeof block.id === "string" ? oldBlocks.get(block.id) : undefined,
          samePriorFigure = prior?.kind === "figure" && kernelHash(prior.figureRef) === kernelHash(exactRef);
        return { ...block, text: typeof block.text === "string" ? block.text : "", basis: "executed_fact", sourceRefs: [], citations: [], resultRefs, resultSources, bindings, bindingStatus: "verified",
          updateStatus: samePriorFigure ? prior.updateStatus : "current", figureRef: exactRef,
          figureCaption: typeof block.figureCaption === "string" ? block.figureCaption : samePriorFigure ? prior.figureCaption : figure.spec.caption,
          figureAltText: typeof block.figureAltText === "string" ? block.figureAltText : samePriorFigure ? prior.figureAltText : figure.spec.altText,
          figureAuthorExplanation: typeof block.figureAuthorExplanation === "string" ? block.figureAuthorExplanation : samePriorFigure ? prior.figureAuthorExplanation : figure.spec.authorExplanation };
      });
      return { ...section, blocks };
    });
    return { ...document, authorEdit: undefined, sections };
  }
  private validateDocumentEvidence(doc: ManuscriptDocument) {
    const bySource = new Map<string, ReturnType<typeof resolveResultsSource>>(), runs = new KernelResults(this.db, this.projectId).runs, knownDrafts = new Map(this.docs(doc.manuscriptId).map((record) => [record.document.draftId, record.document]));
    knownDrafts.set(doc.draftId, doc);
    const ancestors = new Set<string>(); let parentDraftId = doc.parentDraftId;
    while (parentDraftId && !ancestors.has(parentDraftId)) { ancestors.add(parentDraftId); parentDraftId = knownDrafts.get(parentDraftId)?.parentDraftId ?? null; }
    if (doc.authorEdit?.correction) {
      const operation = doc.authorEdit;
      const parent = knownDrafts.get(operation.baseDraftId) ?? agentFail("relation_mismatch");
      const blocks = flatten(doc).map(row => row.block);
      const results = doc.selection.results ?? agentFail("results_binding_changed");
      const figure = correctionFigure(doc).figureRef ?? agentFail("figure_binding_changed");
      const table = blocks.find(block => block.kind === "table" && block.resultMaterialRef?.revisionId === results.revisionId);
      const tableTitle = table?.tableTitle ?? agentFail("results_binding_changed");
      const edits = operation.edits.map(({ blockId }) => ({ blockId,
        text: blocks.find(block => block.id === blockId)?.text ?? agentFail("manuscript_binding_changed") }));
      const rebuilt = this.paperDocument(parent, doc.draftId, operation, { results, figure, tableTitle, edits });
      if (kernelHash(rebuilt) !== kernelHash(doc)) agentFail("manuscript_binding_changed");
    } else if (doc.authorEdit) {
      const operation = doc.authorEdit;
      const parent = knownDrafts.get(operation.baseDraftId) ?? agentFail("relation_mismatch");
      if (operation.retainedDraftId) {
        const retained = knownDrafts.get(operation.retainedDraftId);
        if (!retained || retained.version >= doc.version || ancestors.has(retained.draftId) ||
            this.adoptionFor(doc.manuscriptId, parent.draftId)?.revisionId !== operation.baseRevisionId)
          agentFail("manuscript_binding_changed");
      }
      const previous = new Map(flatten(parent).map(({ block }) => [block.id, block]));
      const edits = new Map(operation.edits.map(edit => [edit.blockId, edit]));
      for (const { block } of flatten(doc)) {
        const prior = previous.get(block.id) ?? agentFail("manuscript_binding_changed");
        const edit = edits.get(block.id);
        if (!edit) {
          if (kernelHash(prior) !== kernelHash(block)) agentFail("manuscript_binding_changed");
        } else if (!manuscriptEditAllowed(prior) || edit.beforeDigest !== kernelHash(prior.text) ||
          manuscriptEditSourceDigest(prior) !== manuscriptEditSourceDigest(block) || !sameManuscriptFields(prior.text, block.text) ||
          block.editOrigin?.kind !== "author" || block.editOrigin.baseDraftId !== parent.draftId ||
          block.editOrigin.baseBlockDigest !== this.projectBlock(parent, block.id)?.blockDigest ||
          (prior.resultRefs.length && !edit.reviews.length)) agentFail("manuscript_binding_changed");
        previous.delete(block.id);
      }
      if (previous.size || ![...ancestors].some(parentId => this.adoptionFor(doc.manuscriptId, parentId)?.revisionId === operation.baseRevisionId))
        agentFail("manuscript_binding_changed");
    }
    const brief = projectBrief(readKernelSnapshot(this.db, this.projectId)).brief;
    if (doc.selection.briefVersionId && !brief?.versions.some((version) => version.id === doc.selection.briefVersionId)) agentFail("relation_mismatch");
    if (doc.selection.design) {
      const selectedDesign = new KernelDesigns(this.db, this.projectId).read(doc.selection.design);
      if (!selectedDesign.adoption) agentFail("authority_required");
    }
    if (doc.selection.literature && !this.readSourceRef(doc.selection.literature).material.literature) agentFail("relation_mismatch");
    if (doc.selection.results) this.readResultsMaterial(doc.selection.results);
    if (doc.selection.reproductionReportId && !new KernelReproduction(this.db, this.projectId).reportView({ reportId: doc.selection.reproductionReportId }).adoption) agentFail("authority_required");
    for (const reference of doc.references) {
      if (reference.id !== manuscriptReferenceId(reference.sourceRef) && (!reference.bibliographyBinding || reference.id !== manuscriptBibliographyReferenceId(reference.bibliographyBinding))) agentFail("relation_mismatch");
      const source = this.readSourceRef(reference.sourceRef);
      if (source.material.figure || reference.sourceName !== source.material.name) agentFail("relation_mismatch");
      if (reference.bibliographyBinding) {
        const verified = this.readBibliographyBinding(reference.bibliographyBinding);
        if (!reference.bibliographyProjection || kernelHash(verified.projection) !== kernelHash(reference.bibliographyProjection) || reference.title !== verified.projection.title ||
          kernelHash(reference.authors) !== kernelHash(verified.projection.authors) || reference.year !== verified.projection.year || reference.doi !== verified.projection.doi) agentFail("relation_mismatch");
      } else if (reference.bibliographyProjection || reference.title !== null || reference.authors.length || reference.year !== null || reference.doi !== null) agentFail("relation_mismatch");
      if (reference.reviewMaterialRef) {
        const reviewMaterial = this.readSourceRef(reference.reviewMaterialRef), provenance = reviewMaterial.material.literature;
        if (!provenance) agentFail("relation_mismatch");
        const literature = new KernelLiterature(this.db, this.projectId).readDraft(new KernelLiterature(this.db, this.projectId).base(provenance.runId, provenance.candidateId), provenance.draftCandidateId), scope = literature.coverage.materials.find((item) => item.artifactId === reference.sourceRef.artifactId && item.revisionId === reference.sourceRef.revisionId);
        const expectedScope = scope ? { providedScope: scope.providedScope, readState: scope.readState, readCharacters: scope.readCharacters, suppliedCharacters: scope.suppliedCharacters, gaps: [...scope.gaps] } : { providedScope: null, readState: "unknown" as const, readCharacters: null, suppliedCharacters: null, gaps: ["No exact literature access-scope record was available."] };
        if (kernelHash(reference.accessScope) !== kernelHash(expectedScope)) agentFail("source_changed");
      } else if (reference.accessScope) agentFail("source_changed");
    }
    for (const { block } of flatten(doc)) {
      if (block.authorEvidence && block.authorEvidence.boundTextDigest !== kernelHash(block.text) && block.authorEvidence.supportStatus !== "needs_review") agentFail("manuscript_binding_changed");
      for (const citation of block.citations) if (citation.authorEvidence) this.authorEvidenceService().validatePersisted(citation, doc.references.find(reference => reference.id === manuscriptCitationReferenceId(citation)) ?? agentFail("relation_mismatch"));
      if (block.kind === "figure") {
        const figureRef = block.figureRef ?? agentFail("relation_mismatch"), exact = this.adoptedFigure(figureRef);
        if (block.basis !== "executed_fact" || block.sourceRefs.length || block.citations.length ||
          kernelHash(block.resultRefs) !== kernelHash(exact.resultRefs) || kernelHash(block.resultSources) !== kernelHash(exact.resultSources) ||
          kernelHash(block.bindings) !== kernelHash(exact.bindings) || block.bindingStatus !== "verified" || block.sourceBlockId ||
          block.resultMaterialRef || block.literatureMaterialRef || block.planRef || block.derivedFromBlocks?.length || block.reproductionReportId || block.modelText)
          agentFail("result_unproven");
      }
      const planRef = block.planRef;
      if (planRef?.kind === "brief" && !brief?.versions.some((version) => version.id === planRef.versionId)) agentFail("relation_mismatch");
      if (planRef?.kind === "design") {
        const plan = new KernelDesigns(this.db, this.projectId).read({ candidateId: planRef.candidateId, draftId: planRef.draftId });
        if (!plan.adoption || kernelHash(block.sourceRefs) !== kernelHash(plan.design.sourceRefs)) agentFail("authority_required");
      }
      if (block.derivedFromBlocks?.length) {
        if (block.sourceBlockId || block.resultMaterialRef || block.literatureMaterialRef) agentFail("relation_mismatch");
        const originBlocks = block.derivedFromBlocks.map((dependency) => {
          if (!ancestors.has(dependency.draftId)) agentFail("relation_mismatch");
          const parent = knownDrafts.get(dependency.draftId), origin = parent && flatten(parent).find((entry) => entry.block.id === dependency.blockId)?.block;
          if (!parent || !origin || this.projectBlock(parent, origin.id)?.blockDigest !== dependency.blockDigest) agentFail("manuscript_binding_changed");
          return origin;
        });
        const target = originBlocks.find((origin) => origin.id === block.id);
        if (!target) agentFail("manuscript_scope_violation");
        const originBindings = new Map<string, ResultsNumericBinding>();
        for (const origin of originBlocks) for (const binding of origin.bindings) { const prior = originBindings.get(binding.id); if (prior && kernelHash(prior) !== kernelHash(binding)) agentFail("result_unproven"); originBindings.set(binding.id, binding); }
        const tokenIds = block.modelText ? [...block.modelText.matchAll(/\{\{result:([A-Za-z0-9_-]+)\}\}/g)].map((match) => match[1] ?? "") : [], tokenBindings = uniq(tokenIds.map((id) => originBindings.get(id) ?? agentFail("result_unproven")), (binding) => binding.id), tokenSourceIds = new Set(tokenBindings.map((binding) => binding.sourceId)),
          tokenSources = uniq(originBlocks.flatMap((origin) => origin.resultSources).filter((source) => tokenSourceIds.has(source.sourceId)), (source) => source.sourceId);
        if (tokenBindings.some((binding) => !tokenSources.some((source) => source.sourceId === binding.sourceId))) agentFail("result_unproven");
        const bindings = uniq([...target.bindings, ...tokenBindings], (binding) => binding.id), resultSources = uniq([...target.resultSources, ...tokenSources], (source) => source.sourceId), resultRefs = uniq([...target.resultRefs, ...tokenSources.map((source) => source.ref)], (ref) => kernelHash(ref));
        const citationKey = (citation: ManuscriptCitation) => kernelHash({ sourceKey: citation.sourceKey, start: citation.start, end: citation.end, quote: citation.quote, sourceRef: citation.sourceRef, locator: citation.locator }), citations = uniq(target.citations, citationKey).map((citation) => citationKey(citation)), actualCitations = uniq(block.citations, citationKey).map((citation) => citationKey(citation));
        if (kernelHash(block.sourceRefs) !== kernelHash(target.sourceRefs) || kernelHash(block.resultRefs) !== kernelHash(resultRefs) || kernelHash(block.resultSources) !== kernelHash(resultSources) || kernelHash(block.bindings) !== kernelHash(bindings) || kernelHash(actualCitations) !== kernelHash(citations)) agentFail("manuscript_binding_changed");
        if (block.editOrigin?.kind === "model_candidate") {
          if (block.modelText === undefined) agentFail("result_unproven");
          const rendered = block.modelText.replace(/\{\{result:([A-Za-z0-9_-]+)\}\}/g, (_token, bindingId: string) => { const binding = originBindings.get(bindingId); if (!binding) agentFail("result_unproven"); return binding.displayValue ?? (binding.rawValue === null ? agentFail("result_unproven") : String(binding.rawValue)); });
          if (rendered !== block.text) agentFail("result_unproven");
        }
      }
      const materialRefs = uniq([...block.sourceRefs, ...block.citations.map((citation) => citation.sourceRef)], (ref) => kernelHash(ref));
      for (const ref of materialRefs) {
        const exact = this.readSourceRef(ref);
        if (!exact.sourceRef || exact.material.figure || exact.material.authorMatrix || kernelHash(exact.sourceRef) !== kernelHash(ref)) agentFail("source_changed");
      }
      for (const citation of block.citations) {
        const exact = this.readSourceRef(citation.sourceRef);
        if (!exact.sourceRef || exact.material.figure || exact.material.authorMatrix || kernelHash(exact.sourceRef) !== kernelHash(citation.sourceRef) || exact.text.slice(citation.start, citation.end) !== citation.quote) agentFail("quote_mismatch");
      }
      if (block.basis === "source_fact") {
        const evidenceRefs = uniq([...block.sourceRefs, ...block.citations.map((citation) => citation.sourceRef)], (ref) => kernelHash(ref));
        if (evidenceRefs.length && evidenceRefs.every((ref) => { const material = this.readSourceRef(ref).material; return Boolean(material.literature ?? material.authorMatrix ?? material.results ?? material.manuscript ?? material.opinions ?? material.figure); })) agentFail("source_missing");
      }
      const resolved = block.resultRefs.map((ref) => resolveResultsSource(runs, ref));
      if (resolved.length !== block.resultSources.length || resolved.some((source) => !block.resultSources.some((saved) => saved.sourceId === source.sourceId && kernelHash(saved) === kernelHash(source)))) agentFail("result_unproven");
      for (const source of resolved) bySource.set(source.sourceId, source);
      if (block.bindings.length) {
        if (!block.derivedFromBlocks?.length && block.kind !== "figure" && (!block.sourceBlockId || !block.resultMaterialRef)) agentFail("result_unproven");
        const grouped = new Map<string, ResultsNumericBinding[]>();
        for (const binding of block.bindings) { const list = grouped.get(binding.sourceId) ?? []; list.push(binding); grouped.set(binding.sourceId, list); }
        for (const [sourceId, bindings] of grouped) {
          const source = bySource.get(sourceId) ?? block.resultSources.find((item) => item.sourceId === sourceId) ?? agentFail("result_unproven");
          for (const binding of bindings) {
            const expected = buildResultsBindings(source, [binding.metric], binding.group === null ? [] : [binding.group], binding.groupKind === "missing").find((candidate) => candidate.id === binding.id);
            if (!expected || kernelHash(expected) !== kernelHash(binding)) agentFail("result_unproven");
          }
        }
      }
      if (block.resultMaterialRef && !block.derivedFromBlocks?.length) {
        const { results } = this.readResultsMaterial(block.resultMaterialRef);
        const sourceBlock = results.document.blocks.find((candidate) => candidate.id === block.sourceBlockId);
        if (!sourceBlock?.selected) agentFail("result_unproven");
        const expectedSources = results.document.sources.filter((source) => sourceBlock.sourceIds.includes(source.sourceId)), expectedRefs = uniq(expectedSources.map((source) => source.ref), (ref) => kernelHash(ref)), expectedBindings = results.document.bindings.filter((binding) => sourceBlock.bindingIds.includes(binding.id));
        if (kernelHash(block.resultRefs) !== kernelHash(expectedRefs) || kernelHash(block.resultSources) !== kernelHash(expectedSources) || kernelHash(block.bindings) !== kernelHash(expectedBindings)) agentFail("result_unproven");
        const expectedPresentation = results.document.olsComparison && sourceBlock.id === "results-table" ? olsComparisonPresentation(results.document.olsComparison) : null;
        if (kernelHash(block.resultsPresentation ?? null) !== kernelHash(expectedPresentation)) agentFail("result_unproven");
        if (block.text !== sourceBlock.text && block.bindings.length && block.bindingStatus !== "needs_calibration" && block.updateStatus !== "needs_calibration") agentFail("result_unproven");
        const review = block.statementReview;
        if (review) {
          const { target, sources } = review;
          const base = knownDrafts.get(target.draftId);
          const prior = base && flatten(base).find(entry => entry.block.id === block.id)?.block;
          const adoption = ancestors.has(target.draftId) ? this.adoptionFor(doc.manuscriptId, target.draftId) : null;
          const comparison = results.document.comparison;
          if (prior?.text !== review.text || !manuscriptStatementReviewTextMatches(block.text, review.text) || block.updateStatus !== "current" ||
              adoption?.artifactId !== target.artifactId || adoption.revisionId !== target.revisionId ||
              kernelHash(prior.resultMaterialRef ?? null) !== kernelHash(block.resultMaterialRef) ||
              !isDescriptiveAuthorStatement(block) || !comparison?.tableJoin ||
              kernelHash(comparison.oldSource.ref) !== kernelHash(sources.old) || kernelHash(comparison.newSource.ref) !== kernelHash(sources.new))
            agentFail("manuscript_binding_changed");
        }
      } else if (!block.derivedFromBlocks?.length && block.kind !== "figure" && (block.bindings.length || (block.sourceBlockId && !block.literatureMaterialRef && !block.reproductionReportId))) agentFail("result_unproven");
      if (block.reproductionReportId) {
        if (block.reproductionReportId !== doc.selection.reproductionReportId) agentFail("relation_mismatch");
        const report = new KernelReproduction(this.db, this.projectId).reportView({ reportId: block.reproductionReportId });
        if (!report.adoption) agentFail("authority_required");
      }
      if (block.literatureMaterialRef && !block.derivedFromBlocks?.length) {
        const reviewMaterial = this.readSourceRef(block.literatureMaterialRef), provenance = reviewMaterial.material.literature;
        if (!provenance || !block.sourceBlockId) agentFail("relation_mismatch");
        const literatureKernel = new KernelLiterature(this.db, this.projectId), literature = literatureKernel.readDraft(literatureKernel.base(provenance.runId, provenance.candidateId), provenance.draftCandidateId), row = literature.rows.find((item) => item.id === block.sourceBlockId);
        if (!row?.selected) agentFail("relation_mismatch");
        const expectedCitations = row.citations.map((citation) => { const { sourceKey, start, end, quote, sourceRef, locator } = citation; return { sourceKey, start, end, quote, sourceRef, locator }; }), remaps = block.citationRemaps ?? [], remapByFrom = new Map<string, ManuscriptCitationSource>();
        for (const remap of remaps) {
          const fromKey = citationSourceKey(remap.from);
          if (remapByFrom.has(fromKey) || !expectedCitations.some((citation) => citationSourceKey(citation) === fromKey)) agentFail("quote_mismatch");
          this.validateCitationRemap(remap);
          remapByFrom.set(fromKey, remap.to);
        }
        const expectedCurrentCitations = expectedCitations.map((citation) => remapByFrom.get(citationSourceKey(citation)) ?? citation), actualCitations = block.citations.map(citationSource), counts = (items: readonly ManuscriptCitationSource[]) => {
          const result = new Map<string, number>();
          for (const item of items) { const key = citationSourceKey(item); result.set(key, (result.get(key) ?? 0) + 1); }
          return [...result.entries()].sort(([left], [right]) => left.localeCompare(right));
        };
        if (kernelHash(counts(expectedCurrentCitations)) !== kernelHash(counts(actualCitations)) || kernelHash(block.sourceRefs) !== kernelHash(uniq(block.citations.map((citation) => citation.sourceRef), (ref) => kernelHash(ref)))) agentFail("quote_mismatch");
      }
    }
    for (const evidence of doc.selection.revisionEvidence) if (!this.readSourceRef(evidence).material.opinions) agentFail("relation_mismatch");
  }
  async create(input: unknown): Promise<ManuscriptReadResult> {
    const v = kernelRecord(input, ["requestId", "title", "language", "selected", "selection", "terminology"]); kernelText(v.requestId, 128); kernelText(v.title, 1024); kernelText(v.language, 32);
    const selection: ManuscriptSelection = parseManuscriptSelection(v.selected ?? v.selection ?? { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null });
    if (selection.literature) {
      const material = this.materials.read(selection.literature).material;
      if (material.authorMatrix || material.literature?.kind === "evidence_matrix") agentFail("literature_prose_required");
    }
    for (const evidence of selection.revisionEvidence) {
      const material = this.materials.read(evidence);
      if (!material.material.opinions) agentFail("relation_mismatch");
    }
    const manuscriptId = researchId("rman_", { projectId: this.projectId, requestId: v.requestId }), draftId = id("md_", { manuscriptId, requestId: v.requestId });
    const prior = this.rows().find((row) => row.request_id === `${requestPrefix}draft:${manuscriptId}:${draftId}`);
    if (prior) return this.read({ manuscriptId, draftId });
    const references: ManuscriptReference[] = [], sections: ManuscriptSection[] = [
      ["title", "Title"], ["abstract", "Abstract"], ["introduction", "Introduction"], ["related_work", "Related research"], ["methods", "Methods / argument path"], ["results", "Results / analysis"], ["discussion", "Discussion"], ["limitations", "Limitations"], ["references", "References"], ["reproduction", "Reproduction notes"],
    ].map(([kind, title]) => ({ id: id("ms_", { manuscriptId, kind }), kind: kind as ManuscriptSection["kind"], title: String(title), blocks: [] }));
    const sectionFor = (kind: ManuscriptSection["kind"]) => sections.find((item) => item.kind === kind) ?? agentFail("invalid_record");
    const missing = (kind: ManuscriptSection["kind"], text: string) => { const section = sectionFor(kind); const block: ManuscriptBlock = { id: id("mb_", { manuscriptId, kind, missing: true }), kind: "prose", text, basis: "missing", sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "missing" }; (section.blocks as ManuscriptBlock[]).push(block); };
    const brief = projectBrief(readKernelSnapshot(this.db, this.projectId)).brief, briefVersion = selection.briefVersionId ? brief?.versions.find((item) => item.id === selection.briefVersionId) : null;
    if (selection.briefVersionId && !briefVersion) agentFail("relation_mismatch");
    if (selection.design) {
      const design = new KernelDesigns(this.db, this.projectId).read(selection.design);
      if (!design.adoption) agentFail("authority_required");
      const section = sectionFor("methods");
      const text = [`研究问题：${design.design.researchQuestion}`, `研究对象：${design.design.researchObject}`, `分析单位：${design.design.analysisUnit}`, `拟议主张：${design.design.proposedClaim}`, `计划方法：${design.design.method.name}。${design.design.method.rationale}`, `条件：${design.design.method.conditions.join("；")}`, `计划步骤：${design.design.steps.map((step) => step.purpose).join("；")}`].join("\n\n");
      (section.blocks as ManuscriptBlock[]).push({ id: id("mb_", { manuscriptId, design: selection.design }), kind: "design", text, basis: "adopted_plan", sourceRefs: design.design.sourceRefs, citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current", planRef: { kind: "design", candidateId: selection.design.candidateId, draftId: selection.design.draftId } });
    } else if (briefVersion) {
      const section = sectionFor("methods");
      (section.blocks as ManuscriptBlock[]).push({ id: id("mb_", { manuscriptId, briefVersionId: briefVersion.id }), kind: "design", text: [`研究问题：${briefVersion.projectQuestion}`, `当前任务：${briefVersion.currentTask}`, `研究阶段：${briefVersion.currentStage || "未提供"}`, `固定决策：${briefVersion.fixedDecisions.map((item) => item.statement).join("；")}`, `明确非目标：${briefVersion.explicitNonGoals.join("；")}`].filter((x) => !x.endsWith("：")).join("\n\n"), basis: "adopted_plan", sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current", planRef: { kind: "brief", versionId: briefVersion.id } });
    } else missing("methods", "待补：未选择已采纳的研究设计或 Brief 版本；研究计划不能在此推定为已执行。 / Pending: no adopted design or Brief was selected; planned methods cannot be inferred as executed.");
    if (selection.literature) {
      const chosen = this.materials.read({ artifactId: selection.literature.artifactId, revisionId: selection.literature.revisionId }), provenance = chosen.material.literature;
      if (!provenance) agentFail("relation_mismatch");
      const base = new KernelLiterature(this.db, this.projectId).base(provenance.runId, provenance.candidateId), literature = new KernelLiterature(this.db, this.projectId).readDraft(base, provenance.draftCandidateId);
      for (const row of literature.rows.filter((item) => item.selected)) {
        const section = sectionFor("related_work"), citations: ManuscriptCitation[] = row.citations.map((citation) => ({ ...citation, manuscriptLocation: { sectionId: section.id, blockId: id("mb_", { manuscriptId, literature: selection.literature, row: row.id }), offset: row.text.length } })), refs = uniq(citations.map((item) => item.sourceRef), (ref) => kernelHash(ref));
        for (const ref of refs) if (!references.some((item) => item.id === manuscriptReferenceId(ref))) {
          const material = this.readSourceRef(ref), scope = literature.coverage.materials.find((item) => item.artifactId === ref.artifactId && item.revisionId === ref.revisionId);
          references.push({ id: manuscriptReferenceId(ref), sourceRef: ref, sourceName: material.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"], reviewMaterialRef: selection.literature, accessScope: scope ? { providedScope: scope.providedScope, readState: scope.readState, readCharacters: scope.readCharacters, suppliedCharacters: scope.suppliedCharacters, gaps: [...scope.gaps] } : { providedScope: null, readState: "unknown", readCharacters: null, suppliedCharacters: null, gaps: ["No exact literature access-scope record was available."] } });
        }
        const basis = row.basis === "hypothesis" ? "hypothesis" : row.basis === "evidence" && citations.length ? "source_fact" : "author_claim";
        const text = `${row.text}${row.note ? `\n\nAuthor note: ${row.note}` : ""}${row.unverified.length ? `\n\nLimitations / not independently verified: ${row.unverified.join("; ")}` : ""}`;
        const blockId = id("mb_", { manuscriptId, literature: selection.literature, row: row.id });
        (section.blocks as ManuscriptBlock[]).push({ id: blockId, kind: "literature", text, basis, sourceRefs: refs, citations: citations.map((citation) => ({ ...citation, manuscriptLocation: { ...citation.manuscriptLocation, blockId } })), resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current", sourceBlockId: row.id, literatureMaterialRef: selection.literature });
      }
    } else missing("related_work", "待补：未选择可追溯的综述版本。 / Pending: no traceable literature review revision was selected.");
    if (selection.results) {
      const { results: { document: doc } } = this.readResultsMaterial(selection.results);
      const executedMethods = sectionFor("methods");
      for (const source of doc.sources) {
        if (source.method.id !== "welch-two-sample" && source.method.version !== "2.0.0") continue;
        const text = buildExecutedMethodText(source);
        (executedMethods.blocks as ManuscriptBlock[]).push({
          id: id("mb_", { manuscriptId, executedAnalysisMethod: source.sourceId }),
          kind: "methods",
          text,
          basis: "executed_fact",
          sourceRefs: [],
          citations: [],
          resultRefs: [source.ref],
          resultSources: [source],
          bindings: [],
          bindingStatus: "verified",
          updateStatus: "current",
        });
      }
      for (const resultBlock of doc.blocks.filter((block) => block.selected)) {
        const isOlsMethod = (resultBlock.id === "ols-method" || /^ols-method-(left|right)$/.test(resultBlock.id)) && doc.sources.some(source => source.method.id === "ols-hc3" && resultBlock.sourceIds.includes(source.sourceId));
        const section = sectionFor(isOlsMethod ? "methods" : "results");
        const sources = doc.sources.filter((source) => resultBlock.sourceIds.includes(source.sourceId)), bindings = doc.bindings.filter((binding) => resultBlock.bindingIds.includes(binding.id)), resultRefs = uniq(sources.map((source) => source.ref), (ref) => kernelHash(ref));
        const hasBindings = bindings.length > 0, interpretive = resultBlock.kind === "interpretation" || resultBlock.kind === "limitations" || resultBlock.bindingStatus === "unverified";
        (section.blocks as ManuscriptBlock[]).push({ id: id("mb_", { manuscriptId, results: selection.results, block: resultBlock.id }), kind: isOlsMethod ? "methods" : resultBlock.kind === "table" ? "table" : hasBindings ? "results" : "prose", text: resultBlock.text, basis: interpretive ? (doc.candidateId.startsWith("local-results_") ? "author_claim" : "model_candidate") : "executed_fact", sourceRefs: [], citations: [], resultRefs, resultSources: sources, ...(doc.olsComparison && resultBlock.id === "results-table" ? { resultsPresentation: olsComparisonPresentation(doc.olsComparison) } : {}), bindings, bindingStatus: resultBlock.bindingStatus, updateStatus: resultBlock.bindingStatus === "needs_calibration" ? "needs_calibration" : resultBlock.updateStatus === "current" ? "current" : "review_required", sourceBlockId: resultBlock.id, resultMaterialRef: selection.results, modelText: resultBlock.modelText });
      }
    } else missing("results", "待补：本稿没有选择已采纳的 Results 版本；未生成或推测研究发现。 / Pending: no adopted Results revision was selected; no findings were generated or inferred.");
    if (selection.reproductionReportId) {
      const report = new KernelReproduction(this.db, this.projectId).reportView({ reportId: selection.reproductionReportId });
      if (!report.adoption) agentFail("authority_required");
      const section = sectionFor("reproduction");
      let resultRefs: ReturnType<typeof parseResultsSourceRef>[] = [], resultSources: ReturnType<typeof resolveResultsSource>[] = [];
      if (report.verified && report.value.runId && report.value.sourceRef) {
        const source = resolveResultsSource(new KernelResults(this.db, this.projectId).runs, report.value.sourceRef);
        resultRefs = [source.ref]; resultSources = [source];
      }
      const reportId = selection.reproductionReportId;
      (section.blocks as ManuscriptBlock[]).push({ id: id("mb_", { manuscriptId, reproduction: reportId }), kind: "reproduction", text: report.markdown, basis: "reproduction_report", sourceRefs: [], citations: [], resultRefs, resultSources, bindings: [], bindingStatus: "unverified", updateStatus: report.verified ? "current" : "review_required", reproductionReportId: reportId });
    }
    if (!sections.find((item) => item.kind === "abstract")?.blocks.length) missing("abstract", "待补：摘要应依据本稿实际正文撰写；不会由未执行计划推定发现。 / Pending: write the abstract from the selected current body; findings are not inferred from unexecuted plans.");
    if (!sections.find((item) => item.kind === "introduction")?.blocks.length) missing("introduction", "待补：引言尚未撰写。 / Pending: introduction not drafted.");
    if (!sections.find((item) => item.kind === "discussion")?.blocks.length) missing("discussion", "待补：讨论尚未撰写。作者解释应标明依据与缺口。 / Pending: discussion not drafted; author interpretations must identify support and gaps.");
    if (!sections.find((item) => item.kind === "limitations")?.blocks.length) missing("limitations", "待补：局限尚未整理。 / Pending: limitations not yet organized.");
    if (!sections.find((item) => item.kind === "references")?.blocks.length) missing("references", "参考文献列表由本稿确切引文自动汇总；缺失元数据保持缺失。 / References are assembled from exact citations; missing metadata stays missing.");
    const document: ManuscriptDocument = parseManuscriptDocument({ format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: this.projectId, manuscriptId, draftId, parentDraftId: null, previousDraftId: null, version: 1, title: v.title, language: v.language, selection, sections, references, terminology: v.terminology ?? [] }, this.projectId);
    const request = `${requestPrefix}draft:${manuscriptId}:${draftId}`;
    await this.materials.intake({ requestId: request, name: "研究稿件.json", mode: "text", text: JSON.stringify(document) });
    return this.read({ manuscriptId, draftId });
  }
  async save(input: unknown): Promise<ManuscriptReadResult> {
    const v = kernelRecord(input, ["manuscriptId", "draftId", "requestId", "document", "edits", "sectionOrder"]), current = this.doc(String(v.manuscriptId), String(v.draftId)), old = current.document;
    kernelText(v.requestId, 128);
    let updated: ManuscriptDocument;
    if (v.document !== undefined) updated = parseManuscriptDocument(this.canonicalizeFigureBlocks(v.document, old), this.projectId);
    else {
      if (!Array.isArray(v.edits) || v.edits.length > 1024) agentFail("invalid_record");
      const edits = new Map<string, string>(); for (const raw of v.edits) { const edit = kernelRecord(raw, ["blockId", "text"]); agentId(edit.blockId); kernelText(edit.text, 2_097_152, true); edits.set(edit.blockId, edit.text); }
      const sections = old.sections.map((section) => ({ ...section, blocks: section.blocks.map((block) => {
        const text = edits.get(block.id); if (text === undefined) return block;
        const changed = text !== block.text, boundChange = changed && (block.bindings.length > 0 || Boolean(block.reproductionReportId));
        const priorProjection = this.projectBlock(old, block.id) ?? agentFail("manuscript_binding_changed");
        const citations = block.citations.map((citation) => ({ ...citation, manuscriptLocation: { ...citation.manuscriptLocation, offset: Math.min(text.length, citation.manuscriptLocation.offset) } }));
        return { ...block, text, citations, ...(changed && block.reproductionReportId ? { basis: "author_claim" as const } : {}), ...(changed ? { editKind: "restructure" as const, editOrigin: { kind: "author" as const, runId: null, candidateId: null, baseDraftId: old.draftId, baseBlockDigest: manuscriptBlockDigest(priorProjection) } } : {}), ...(boundChange ? { bindingStatus: "needs_calibration" as const, updateStatus: "needs_calibration" as const } : changed ? { updateStatus: block.citations.length || block.sourceRefs.length ? "review_required" as const : block.updateStatus } : {}) };
      }) }));
      if (v.sectionOrder !== undefined) {
        if (!Array.isArray(v.sectionOrder) || new Set(v.sectionOrder).size !== old.sections.length || v.sectionOrder.length !== old.sections.length) agentFail("invalid_record");
        const map = new Map(sections.map((section) => [section.id, section])), order = v.sectionOrder.map((sectionId: unknown) => { agentId(sectionId); return sectionId; });
        if (order.some((sectionId) => !map.has(sectionId))) agentFail("relation_mismatch");
        sections.splice(0, sections.length, ...order.map((sectionId) => map.get(sectionId) ?? agentFail("relation_mismatch")));
      }
      updated = { ...old, sections };
    }
    if (updated.manuscriptId !== old.manuscriptId || updated.draftId !== old.draftId || updated.projectId !== old.projectId) agentFail("relation_mismatch");
    if (kernelHash(updated.selection) !== kernelHash(old.selection)) agentFail("manuscript_binding_changed");
    if (kernelHash(updated.references) !== kernelHash(old.references)) agentFail("manuscript_binding_changed");
    const oldBlocks = new Map(flatten(old).map(({ block }) => [block.id, block])), normalizedSections = updated.sections.map((section) => ({ ...section, blocks: section.blocks.map((block) => {
      const previous = oldBlocks.get(block.id), textChanged = previous ? previous.text !== block.text : false;
      if (kernelHash(block.statementReview ?? null) !== kernelHash(previous?.statementReview ?? null)) agentFail("manuscript_binding_changed");
      if (!previous) {
        if (block.kind === "figure") return { ...block, bindingStatus: "verified" as const, updateStatus: "current" as const,
          editOrigin: { kind: "author" as const, runId: null, candidateId: null, baseDraftId: old.draftId, baseBlockDigest: kernelHash({ manuscriptId: old.manuscriptId, newBlockId: block.id, figureRef: block.figureRef }) } };
        if (!["author_claim", "hypothesis"].includes(block.basis) || block.sourceRefs.length || block.citations.length || block.resultRefs.length || block.resultSources.length || block.bindings.length || block.resultMaterialRef || block.literatureMaterialRef || block.derivedFromBlocks?.length || block.reproductionReportId || block.modelText || block.authorEvidence) agentFail("manuscript_scope_violation");
        return { ...block, bindingStatus: "unverified" as const, updateStatus: "current" as const, editOrigin: { kind: "author" as const, runId: null, candidateId: null, baseDraftId: old.draftId, baseBlockDigest: kernelHash({ manuscriptId: old.manuscriptId, newBlockId: block.id }) } };
      }
      const figureCopyEdited = block.kind === "figure" && (block.figureCaption !== previous.figureCaption || block.figureAltText !== previous.figureAltText || block.figureAuthorExplanation !== previous.figureAuthorExplanation);
      const citationIdentity = (citations: readonly ManuscriptCitation[]) => citations.map((citation) => ({ referenceId: citation.referenceId ?? null, authorEvidence: citation.authorEvidence ?? null, sourceKey: citation.sourceKey, start: citation.start, end: citation.end, quote: citation.quote, sourceRef: citation.sourceRef, locator: citation.locator }));
      if (kernelHash(block.authorEvidence ?? null) !== kernelHash(previous.authorEvidence ?? null) || block.kind !== previous.kind || kernelHash(block.figureRef ?? null) !== kernelHash(previous.figureRef ?? null) || kernelHash(block.sourceRefs) !== kernelHash(previous.sourceRefs) || kernelHash(citationIdentity(block.citations)) !== kernelHash(citationIdentity(previous.citations)) || kernelHash(block.resultRefs) !== kernelHash(previous.resultRefs) || kernelHash(block.resultSources) !== kernelHash(previous.resultSources) || kernelHash(block.resultsPresentation ?? null) !== kernelHash(previous.resultsPresentation ?? null) || kernelHash(block.bindings) !== kernelHash(previous.bindings) || kernelHash(block.resultMaterialRef ?? null) !== kernelHash(previous.resultMaterialRef ?? null) || kernelHash(block.literatureMaterialRef ?? null) !== kernelHash(previous.literatureMaterialRef ?? null) || kernelHash(block.citationRemaps ?? null) !== kernelHash(previous.citationRemaps ?? null) || kernelHash(block.derivedFromBlocks ?? []) !== kernelHash(previous.derivedFromBlocks ?? []) || block.reproductionReportId !== previous.reproductionReportId || block.sourceBlockId !== previous.sourceBlockId || kernelHash(block.planRef ?? null) !== kernelHash(previous.planRef ?? null) || kernelHash(block.modelText ?? null) !== kernelHash(previous.modelText ?? null)) agentFail("manuscript_binding_changed");
      const basis = textChanged && (previous.basis === "missing" || previous.reproductionReportId) ? "author_claim" : previous.basis;
      const citations = previous.citations.map((citation, index) => {
        const location = block.citations[index]?.manuscriptLocation;
        if (location?.sectionId !== section.id || location.blockId !== block.id || location.offset > block.text.length) agentFail("manuscript_binding_changed");
        return { ...citation, manuscriptLocation: { sectionId: section.id, blockId: block.id, offset: location.offset } };
      });
      const canonical = previous.statementReview ? null : this.canonicalResultsBlock(previous, block.text);
      const needsCalibration = textChanged && (previous.bindings.length > 0 || Boolean(previous.reproductionReportId)) && !canonical;
      const retainedStatementReview = previous.statementReview && manuscriptStatementReviewTextMatches(block.text, previous.statementReview.text);
      const previousStatement = textChanged ? this.projectAuthorStatement(previous) : undefined;
      const retainedResultsReview = previousStatement?.review && previousStatement.source && manuscriptStatementReviewTextMatches(block.text, previousStatement.source.text);
      const needsReview = textChanged && !retainedStatementReview && !retainedResultsReview && (previous.sourceRefs.length > 0 || previous.citations.length > 0 || previous.resultRefs.length > 0);
      const previousProjection = this.projectBlock(old, previous.id) ?? agentFail("manuscript_binding_changed");
      return { ...previous, text: block.text, basis, citations,
        ...(textChanged && previous.statementReview && !retainedStatementReview ? { statementReview: undefined } : {}),
        ...(textChanged && previous.authorEvidence ? { authorEvidence: { ...previous.authorEvidence, supportStatus: "needs_review" as const }, bindingStatus: "unverified" as const, updateStatus: "review_required" as const } : {}),
        ...(block.kind === "figure" ? { figureCaption: block.figureCaption, figureAltText: block.figureAltText, figureAuthorExplanation: block.figureAuthorExplanation } : {}),
        ...(block.kind === "table" ? { tableTitle: block.tableTitle } : {}),
        ...(textChanged || figureCopyEdited ? { editKind: "restructure" as const, editOrigin: { kind: "author" as const, runId: null, candidateId: null, baseDraftId: old.draftId, baseBlockDigest: previousProjection.blockDigest } } : {}),
        ...(canonical ? { bindingStatus: canonical.bindingStatus, updateStatus: canonical.updateStatus } : needsCalibration ? { bindingStatus: "needs_calibration" as const, updateStatus: "needs_calibration" as const } : needsReview ? { updateStatus: "review_required" as const } : textChanged && previous.basis === "missing" ? { updateStatus: "current" as const } : {}) };
    }) }));
    const newDraftId = id("md_", { manuscriptId: old.manuscriptId, requestId: v.requestId }), doc = parseManuscriptDocument({ ...updated, authorEdit: undefined, selection: old.selection, references: old.references, sections: normalizedSections, draftId: newDraftId, parentDraftId: old.draftId, previousDraftId: old.draftId, version: old.version + 1 }, this.projectId);
    this.validateDocumentEvidence(doc);
    const requestId = `${requestPrefix}draft:${doc.manuscriptId}:${doc.draftId}`;
    const prior = this.rows().find((row) => row.request_id === requestId); if (prior) return this.read({ manuscriptId: doc.manuscriptId, draftId: doc.draftId });
    await this.materials.intake({ requestId, name: "研究稿件.json", mode: "text", text: JSON.stringify(doc), derivedFromCandidateIds: this.documentCandidateDependencies(doc, current.candidate.id) });
    return this.read({ manuscriptId: doc.manuscriptId, draftId: doc.draftId });
  }
  inspectOpinionTarget(input: unknown) {
    const v = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "sectionId", "blockId", "field", "cell", "start", "end", "quote", "blockDigest"]);
    kernelId(v.manuscriptId, "rman_"); agentId(v.draftId); agentId(v.artifactId); agentId(v.revisionId); agentId(v.receiptId);
    agentId(v.sectionId); agentId(v.blockId); agentInt(v.start); agentInt(v.end); kernelText(v.quote, 8192);
    const field = v.field as OpinionStructuredField;
    if (!["text", "figureCaption", "figureAuthorExplanation", "tableCell"].includes(field)) agentFail("invalid_record");
    const cell = v.cell === undefined ? undefined : (() => { const row = kernelRecord(v.cell, ["row", "column"]); agentInt(row.row); agentInt(row.column); return { row: row.row, column: row.column }; })();
    if ((field === "tableCell") !== Boolean(cell)) agentFail("invalid_record");
    const read = this.read({ manuscriptId: v.manuscriptId, draftId: v.draftId }), adoption = read.adoption;
    if (adoption?.manuscriptId !== v.manuscriptId || adoption.draftId !== v.draftId || adoption.artifactId !== v.artifactId ||
      adoption.revisionId !== v.revisionId || adoption.receiptId !== v.receiptId) agentFail("receipt_mismatch");
    const located = this.opinionBlockField(read.manuscript, { sectionId: v.sectionId, blockId: v.blockId, field, cell });
    if (v.blockDigest !== undefined && v.blockDigest !== located.blockDigest) agentFail("revision_baseline_changed");
    const start = v.start, end = v.end, quote = v.quote;
    if (end <= start || end > located.value.length || located.value.slice(start, end) !== quote) agentFail("revision_original_mismatch");
    return { adoption, target: { manuscriptId: adoption.manuscriptId, draftId: adoption.draftId, artifactId: adoption.artifactId,
      revisionId: adoption.revisionId, receiptId: adoption.receiptId, sectionId: v.sectionId, blockId: v.blockId, field,
      ...(cell ? { cell } : {}), blockDigest: located.blockDigest }, current: { draftId: read.manuscript.draftId,
      documentDigest: kernelHash(read.manuscript), blockDigest: located.blockDigest, value: located.value, quote } };
  }
  readOpinionField(input: unknown) {
    const v = kernelRecord(input, ["manuscriptId", "draftId", "sectionId", "blockId", "field", "cell"]);
    kernelId(v.manuscriptId, "rman_"); agentId(v.draftId); agentId(v.sectionId); agentId(v.blockId);
    const field = v.field as OpinionStructuredField;
    if (!["text", "figureCaption", "figureAuthorExplanation", "tableCell"].includes(field)) agentFail("invalid_record");
    const cell = v.cell === undefined ? undefined : (() => { const position = kernelRecord(v.cell, ["row", "column"]); agentInt(position.row); agentInt(position.column); return { row: position.row, column: position.column }; })();
    if ((field === "tableCell") !== Boolean(cell)) agentFail("invalid_record");
    const read = this.read({ manuscriptId: v.manuscriptId, draftId: v.draftId }), located = this.opinionBlockField(read.manuscript,
      { sectionId: v.sectionId, blockId: v.blockId, field, cell });
    return { manuscriptId: v.manuscriptId, draftId: v.draftId, documentDigest: kernelHash(read.manuscript), adoption: read.adoption,
      sectionId: v.sectionId, blockId: v.blockId, field, ...(cell ? { cell } : {}), value: located.value, blockDigest: located.blockDigest };
  }
  private composeOpinionEdits(input: unknown, allowConflicts: boolean) {
    const v = kernelRecord(input, ["manuscriptId", "baseDraftId", "expectedDraftId", "requestId", "edits"]);
    kernelId(v.manuscriptId, "rman_"); agentId(v.baseDraftId); agentId(v.expectedDraftId); kernelText(v.requestId, 128);
    if (!Array.isArray(v.edits) || !v.edits.length || v.edits.length > 256) agentFail("invalid_record");
    const baseRead = this.read({ manuscriptId: v.manuscriptId, draftId: v.baseDraftId }), adoption = baseRead.adoption;
    if (adoption?.draftId !== v.baseDraftId) agentFail("receipt_mismatch");
    const currentRead = this.read({ manuscriptId: v.manuscriptId, draftId: v.expectedDraftId }), activeArtifact = this.materials.list().artifacts.find((artifact) =>
      artifact.id === adoption.artifactId && artifact.kind === "manuscript" && !artifact.tombstone), activeRevision = activeArtifact?.revisions.find((revision) =>
        revision.id === activeArtifact.activeRevisionId), activeMarker = activeRevision?.managedMaterial?.manuscript;
    if (!activeArtifact?.activeRevisionId || activeMarker?.manuscriptId !== v.manuscriptId || activeMarker.draftId !== currentRead.manuscript.draftId ||
     currentRead.adoption?.artifactId !== activeArtifact.id || currentRead.adoption.revisionId !== activeArtifact.activeRevisionId) agentFail("revision_baseline_changed");
    const conflicts: { editId: string; itemIds: string[]; sectionId: string; blockId: string; field: OpinionStructuredField; cell?: { row: number; column: number }; base: string; current: string; proposed: string; baseBlockDigest: string; currentBlockDigest: string }[] = [];
    const parsed = (v.edits as unknown[]).map((raw) => {
      const row = kernelRecord(raw, ["editId", "itemIds", "manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "sectionId", "blockId", "field", "cell", "blockDigest", "start", "end", "quote", "original", "replacement"]);
      agentId(row.editId); agentId(row.manuscriptId); agentId(row.draftId); agentId(row.artifactId); agentId(row.revisionId); agentId(row.receiptId);
      agentId(row.sectionId); agentId(row.blockId); kernelSha(row.blockDigest); agentInt(row.start); agentInt(row.end);
      kernelText(row.original, 2_097_152, true); kernelText(row.replacement, 2_097_152, true);
      if (row.original === row.replacement || !Array.isArray(row.itemIds) || !row.itemIds.length || row.itemIds.length > 128) agentFail("selection_empty");
      const itemIds = row.itemIds.map((idValue: unknown) => { agentId(idValue); return idValue; });
      const field = row.field as OpinionStructuredField;
      if (!["text", "figureCaption", "figureAuthorExplanation", "tableCell"].includes(field)) agentFail("invalid_record");
      const cell = row.cell === undefined ? undefined : (() => { const position = kernelRecord(row.cell, ["row", "column"]); agentInt(position.row); agentInt(position.column); return { row: position.row, column: position.column }; })();
      if ((field === "tableCell") !== Boolean(cell) || row.manuscriptId !== adoption.manuscriptId || row.draftId !== adoption.draftId ||
        row.artifactId !== adoption.artifactId || row.revisionId !== adoption.revisionId || row.receiptId !== adoption.receiptId) agentFail("relation_mismatch");
      const target = { sectionId: row.sectionId, blockId: row.blockId, field, ...(cell ? { cell } : {}) };
      const baseline = this.opinionBlockField(baseRead.manuscript, target), currentBlock = this.opinionBlock(currentRead.manuscript, target);
      if (field === "tableCell" && /[|\r\n]/u.test(row.replacement)) agentFail("revision_location_ambiguous");
      if (baseline.blockDigest !== row.blockDigest) agentFail("revision_baseline_changed");
      if (row.end <= row.start || row.end > baseline.value.length || baseline.value.slice(row.start, row.end) !== row.original ||
        (row.quote !== undefined && row.quote !== row.original)) agentFail("revision_original_mismatch");
      const conflicted = currentBlock.blockDigest !== row.blockDigest;
      if (conflicted) {
        const currentValue = field === "tableCell" || currentBlock.block.kind !== baseline.block.kind ? currentBlock.block.text
          : opinionFieldText(currentBlock.block, field, cell).text;
        conflicts.push({ editId: row.editId, itemIds, sectionId: target.sectionId, blockId: target.blockId, field,
          ...(cell ? { cell } : {}), base: row.original, current: currentValue,
          proposed: row.replacement, baseBlockDigest: row.blockDigest, currentBlockDigest: currentBlock.blockDigest });
      } else {
        const current = opinionFieldText(currentBlock.block, field, cell);
        if (current.text.slice(row.start, row.end) !== row.original) agentFail("revision_original_mismatch");
      }
      return { editId: row.editId, itemIds, target, start: row.start, end: row.end,
        original: row.original, replacement: row.replacement, blockDigest: row.blockDigest, conflicted };
    });
    if (new Set(parsed.map((edit) => edit.editId)).size !== parsed.length) agentFail("invalid_record");
    if (!allowConflicts && conflicts.length) agentFail("revision_baseline_changed");
    const groups = new Map<string, typeof parsed>();
    for (const edit of parsed.filter((row) => !row.conflicted)) {
      const key = kernelHash({ ...edit.target, blockDigest: edit.blockDigest });
      groups.set(key, [...(groups.get(key) ?? []), edit]);
    }
    const sectionMap = new Map(currentRead.manuscript.sections.map((section) => [section.id, { ...section, blocks: [...section.blocks] }]));
    for (const group of groups.values()) {
      const first = group.at(0) ?? agentFail("revision_location_ambiguous"), target = first.target, section = sectionMap.get(target.sectionId) ?? agentFail("relation_mismatch"),
        blockIndex = section.blocks.findIndex((block) => block.id === target.blockId);
      if (blockIndex < 0) agentFail("relation_mismatch");
      const block = section.blocks.at(blockIndex) ?? agentFail("relation_mismatch"), field = target.field, originalField = opinionFieldText(block, field, target.cell),
        patches = group.map((edit) => ({ ...edit, absoluteStart: (originalField.cellRange?.start ?? 0) + edit.start, absoluteEnd: (originalField.cellRange?.start ?? 0) + edit.end }));
      const ordered = [...patches].sort((a, b) => a.start - b.start || a.end - b.end);
      for (let index = 1; index < ordered.length; index += 1) {
        const prior = ordered[index - 1], current = ordered[index];
        if (prior && current && prior.end > current.start) agentFail("revision_location_ambiguous");
      }
      const blockTextPatches = patches.map((patch) => ({ start: patch.absoluteStart, end: patch.absoluteEnd, original: patch.original, replacement: patch.replacement }));
      const nextText = field === "text" || field === "tableCell" ? opinionApplyText(block.text, blockTextPatches) : block.text;
      const nextFieldValue = field !== "text" && field !== "tableCell" ? opinionApplyText(originalField.text, group) : undefined;
      const citationEdits = field === "tableCell" ? patches.map(({ absoluteStart, absoluteEnd, replacement }) => ({ start: absoluteStart, end: absoluteEnd, replacement })) : group,
        citations = field === "text" || field === "tableCell" ? block.citations.map((citation) => ({ ...citation,
          manuscriptLocation: { ...citation.manuscriptLocation, offset: opinionMapOffset(citation.manuscriptLocation.offset, citationEdits) } })) : block.citations;
      let nextBlock: ManuscriptBlock = { ...block, text: nextText, citations };
      if (field === "figureCaption") nextBlock = { ...nextBlock, figureCaption: nextFieldValue };
      if (field === "figureAuthorExplanation") nextBlock = { ...nextBlock, figureAuthorExplanation: nextFieldValue };
      section.blocks[blockIndex] = nextBlock;
    }
    const document = { ...currentRead.manuscript, sections: currentRead.manuscript.sections.map((section) => sectionMap.get(section.id) ?? section) };
    const editBindings = parsed.filter((edit) => !edit.conflicted).map((edit) => {
      const beforeBlock = flatten(baseRead.manuscript).find(({ block }) => block.id === edit.target.blockId)?.block ?? agentFail("relation_mismatch"),
        afterBlock = flatten(document).find(({ block }) => block.id === edit.target.blockId)?.block ?? agentFail("relation_mismatch"),
        group = groups.get(kernelHash({ ...edit.target, blockDigest: edit.blockDigest })) ?? agentFail("revision_binding_mismatch"),
        afterStart = opinionMapStart(edit.start, group);
      return { editId: edit.editId, itemIds: edit.itemIds, manuscriptId: adoption.manuscriptId, sectionId: edit.target.sectionId, blockId: edit.target.blockId,
        field: edit.target.field, ...(edit.target.cell ? { cell: edit.target.cell } : {}), start: edit.start, end: edit.end, afterStart, afterEnd: afterStart + edit.replacement.length,
        before: edit.original, after: edit.replacement,
        baseBlockDigest: this.projectBlock(baseRead.manuscript, beforeBlock.id)?.blockDigest ?? agentFail("manuscript_binding_changed"),
        afterBlockDigest: this.projectBlock(document, afterBlock.id)?.blockDigest ?? agentFail("manuscript_binding_changed") };
    });
    return { baseRead, currentRead, document, editBindings, conflicts, requestId: v.requestId, parsed, adoption };
  }
  previewOpinionEdits(input: unknown) {
    const value = this.composeOpinionEdits(input, true);
    return { current: value.currentRead, document: value.document, markdown: renderManuscriptMarkdown(value.document),
      editBindings: value.editBindings, conflicts: value.conflicts };
  }
  compareOpinionDraftTargets(input: unknown) {
    const v = kernelRecord(input, ["manuscriptId", "baselineDraftId", "currentDraftId", "edits"]);
    kernelId(v.manuscriptId, "rman_"); agentId(v.baselineDraftId); agentId(v.currentDraftId);
    if (!Array.isArray(v.edits) || !v.edits.length || v.edits.length > 256) agentFail("invalid_record");
    const baseline = this.read({ manuscriptId: v.manuscriptId, draftId: v.baselineDraftId }), current = this.read({ manuscriptId: v.manuscriptId, draftId: v.currentDraftId });
    const conflicts = (v.edits as unknown[]).map((raw) => {
      const edit = kernelRecord(raw, ["editId", "itemIds", "sectionId", "blockId", "field", "cell", "start", "end", "original", "replacement"]);
      agentId(edit.editId); agentId(edit.sectionId); agentId(edit.blockId); agentInt(edit.start); agentInt(edit.end);
      const field = edit.field as OpinionStructuredField;
      if (!["text", "figureCaption", "figureAuthorExplanation", "tableCell"].includes(field)) agentFail("invalid_record");
      const cell = edit.cell === undefined ? undefined : (() => { const position = kernelRecord(edit.cell, ["row", "column"]); agentInt(position.row); agentInt(position.column); return { row: position.row, column: position.column }; })();
      if ((field === "tableCell") !== Boolean(cell)) agentFail("invalid_record");
      const location = { sectionId: edit.sectionId, blockId: edit.blockId, field, ...(cell ? { cell } : {}) },
      before = this.opinionBlockField(baseline.manuscript, location), now = this.opinionBlock(current.manuscript, location);
      if (before.blockDigest === now.blockDigest) return null;
      const currentValue = field === "tableCell" || now.block.kind !== before.block.kind ? now.block.text : opinionFieldText(now.block, field, cell).text;
      return { editId: edit.editId, itemIds: edit.itemIds as string[], ...location,
        base: before.value.slice(edit.start, edit.end), current: currentValue,
        proposed: edit.replacement as string, baseBlockDigest: before.blockDigest, currentBlockDigest: now.blockDigest };
    }).filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    return { baseline, current, conflicts };
  }
  async saveOpinionEdits(input: unknown) {
    const v = kernelRecord(input, ["manuscriptId", "baseDraftId", "expectedDraftId", "requestId", "edits"]);
    kernelId(v.manuscriptId, "rman_"); agentId(v.baseDraftId); agentId(v.expectedDraftId); kernelText(v.requestId, 128);
    const requestId = `opinion-${kernelHash({ requestId: v.requestId, edits: v.edits }).slice(0, 40)}`,
      expectedDraftId = id("md_", { manuscriptId: v.manuscriptId, requestId }), prior = this.docs(v.manuscriptId).find((row) => row.document.draftId === expectedDraftId);
    if (prior && prior.document.parentDraftId !== v.expectedDraftId) agentFail("idempotency_conflict");
    const value = this.composeOpinionEdits(input, false), read = await this.save({ manuscriptId: value.currentRead.manuscript.manuscriptId,
      draftId: value.currentRead.manuscript.draftId, requestId, document: value.document });
    const editBindings = value.editBindings.map((binding) => {
      const afterBlock = flatten(read.manuscript).find(({ block }) => block.id === binding.blockId)?.block ?? agentFail("relation_mismatch");
      return { ...binding, afterBlockDigest: this.projectBlock(read.manuscript, afterBlock.id)?.blockDigest ?? agentFail("manuscript_binding_changed") };
    });
    return { read, editBindings };
  }
  private opinionBlockField(document: ManuscriptDocument, input: { sectionId: string; blockId: string; field: OpinionStructuredField; cell?: { row: number; column: number } }) {
    const { section, block, blockDigest } = this.opinionBlock(document, input), value = opinionFieldText(block, input.field, input.cell);
    return { section, block, value: value.text, cellRange: value.cellRange, blockDigest };
  }
  private opinionBlock(document: ManuscriptDocument, input: { sectionId: string; blockId: string }) {
    const section = document.sections.find((row) => row.id === input.sectionId) ?? agentFail("relation_mismatch"),
      block = section.blocks.find((row) => row.id === input.blockId) ?? agentFail("relation_mismatch"),
      projection = this.projectBlock(document, block.id) ?? agentFail("manuscript_binding_changed");
    return { section, block, blockDigest: projection.blockDigest };
  }
  private projectBlock(doc: ManuscriptDocument, blockId: string): ManuscriptDraftBlockInput | null {
    const found = flatten(doc).find(({ block }) => block.id === blockId); if (!found) return null;
    const sourceRefs = uniq([...found.block.sourceRefs, ...found.block.citations.map((citation) => citation.sourceRef)], (ref) => kernelHash(ref)),
      bindingRefs = found.block.bindings.map(({ id, sourceId }) => ({ id, sourceId })),
      figureFields = found.block.kind === "figure" ? { figureRef: found.block.figureRef, figureCaption: found.block.figureCaption, figureAltText: found.block.figureAltText, figureAuthorExplanation: found.block.figureAuthorExplanation } : {},
      projection = { id: found.block.id, sectionId: found.section.id, heading: found.section.title, kind: found.block.kind, basis: found.block.basis, text: found.block.text, sourceRefs, resultRefs: found.block.resultRefs, bindingRefs, ...figureFields };
    return { ...projection, blockDigest: manuscriptBlockDigest(projection) };
  }
  verifyDraftWritingScope(input: unknown): { config: ManuscriptDraftConfig; document: ManuscriptDocument } {
    const config = parseManuscriptDraftConfig(input), record = this.doc(config.manuscriptId, config.draftId), document = record.document;
    if (config.draftVersion !== document.version) agentFail("manuscript_binding_changed");
    const byId = new Map(flatten(document).map(({ block }) => [block.id, this.projectBlock(document, block.id) ?? agentFail("manuscript_binding_changed")]));
    const exact = (ids: readonly string[], blocks: readonly ManuscriptDraftBlockInput[]) => ids.every((blockId, index) => kernelHash(byId.get(blockId)) === kernelHash(blocks[index]));
    if (!exact(config.blockIds, config.blocks) || !exact(config.contextBlockIds, config.contextBlocks)) agentFail("manuscript_binding_changed");
    const selectedBlockIds = new Set([...config.blockIds, ...config.contextBlockIds]), selectedResultIds = new Set(config.selectedResults.map((source) => source.sourceId)), expectedBindings = uniq(flatten(document).filter(({ block }) => selectedBlockIds.has(block.id)).flatMap(({ block }) => block.bindings.filter((binding) => selectedResultIds.has(binding.sourceId))), (binding) => binding.id);
    if (kernelHash(config.selectedBindings) !== kernelHash(expectedBindings)) agentFail("result_unproven");
    return { config, document };
  }
  draftInput(input: unknown) {
    const v = kernelRecord(input, ["manuscriptId", "draftId", "blockIds", "contextBlockIds", "editKind", "instruction", "selectedSources", "selectedResults", "confirmed"]);
    if (v.confirmed !== true) agentFail("outbound_permission_denied");
    const record = this.doc(String(v.manuscriptId), String(v.draftId)), document = record.document;
    if (!Array.isArray(v.blockIds) || !Array.isArray(v.contextBlockIds) || !Array.isArray(v.selectedSources) || !Array.isArray(v.selectedResults)) agentFail("invalid_record");
    const blockMap = new Map(flatten(document).map(({ block }) => [block.id, this.projectBlock(document, block.id) ?? agentFail("manuscript_binding_changed")]));
    const blocks = (v.blockIds as string[]).map((blockId) => blockMap.get(blockId) ?? agentFail("relation_mismatch")), contextBlocks = (v.contextBlockIds as string[]).map((blockId) => blockMap.get(blockId) ?? agentFail("relation_mismatch"));
    const selectedBlockIds = new Set([...blocks, ...contextBlocks].map((block) => block.id));
    const writesAbstract = document.sections.some((section) => section.kind === "abstract" && section.blocks.some((block) => blocks.some((selected) => selected.id === block.id)));
    const hasCurrentBody = document.sections.some((section) => !["abstract", "title", "references"].includes(section.kind) && section.blocks.some((block) => selectedBlockIds.has(block.id) && !["missing", "adopted_plan"].includes(block.basis) && block.text.trim().length > 0));
    if (writesAbstract && !hasCurrentBody) agentFail("abstract_body_context_required");
    const selectedSources = v.selectedSources.map(parseMaterialSourceRef);
    for (const ref of selectedSources) if (this.readSourceRef(ref).material.figure) agentFail("relation_mismatch");
    const allResults = new KernelResults(this.db, this.projectId).sources({}).sources, selectedResults = v.selectedResults.map((raw) => {
      const ref = parseResultsSourceRef(raw), source = allResults.find((candidate) => kernelHash(candidate.ref) === kernelHash(ref));
      if (!source) agentFail("result_unproven");
      return { sourceId: source.sourceId, ref: source.ref, projection: source, projectionDigest: kernelHash(source) };
    });
    let designConstraints: ManuscriptDesignConstraints | null = null;
    if (document.selection.design) {
      const design = new KernelDesigns(this.db, this.projectId).read(document.selection.design);
      if (!design.adoption) agentFail("authority_required");
      designConstraints = { researchQuestion: design.design.researchQuestion, researchObject: design.design.researchObject, analysisUnit: design.design.analysisUnit, proposedClaim: design.design.proposedClaim, method: { name: design.design.method.name, rationale: design.design.method.rationale, conditions: design.design.method.conditions }, nonGoals: design.design.nonGoals };
    }
    const selectedResultsIds = new Set(selectedResults.map((result) => result.sourceId)), chosenIds = new Set([...blocks, ...contextBlocks].map((block) => block.id)), selectedBindings = uniq(flatten(document).filter(({ block }) => chosenIds.has(block.id)).flatMap(({ block }) => block.bindings.filter((binding) => selectedResultsIds.has(binding.sourceId))), (binding) => binding.id);
    const baseConfig = { manuscriptId: document.manuscriptId, draftId: document.draftId, draftVersion: document.version, blockIds: blocks.map((block) => block.id), contextBlockIds: contextBlocks.map((block) => block.id), editKind: v.editKind, instruction: v.instruction, selectedSources, selectedResults, selectedBindings, blocks, contextBlocks, designConstraints, confirmed: true as const };
    const config = parseManuscriptDraftConfig({ ...baseConfig, draftDigest: manuscriptDraftDigest(baseConfig as Omit<ManuscriptDraftConfig, "draftDigest" | "confirmed">) });
    this.verifyDraftWritingScope(config);
    const requestId = `manuscript-draft:${randomUUID().replaceAll("-", "")}`, workflow = { schemaVersion: "1.0.0", kind: "manuscript_draft", revision: 1, config }, materials = this.materialScopes(selectedSources, true);
    return { requestId, goal: `Edit only the selected manuscript blocks using the explicitly approved sources and current-body context. Use {{result:<bindingId>}} only for a value you actually read in read_result. Scope: ${config.instruction}`, workflow, blocks: config.blocks, materials, sources: selectedSources, selectedResults: config.selectedResults, contextBlocks: config.contextBlocks, selectedBindings: config.selectedBindings.map(({ id, sourceId, fieldPath, metric, group, groupKind, displayRule, sampleDefinition, variable, meaning, unit, observationUnit, sampleUnit, undefinedReason, methodConditions }) => ({ id, sourceId, fieldPath, metric, group, ...(groupKind ? { groupKind } : {}), displayRule, sampleDefinition, variable, meaning, unit, ...(observationUnit !== undefined ? { observationUnit } : {}), ...(sampleUnit !== undefined ? { sampleUnit } : {}), ...(undefinedReason !== undefined ? { undefinedReason } : {}), methodConditions })), outboundContext: { purpose: "manuscript_draft", manuscriptId: config.manuscriptId, draftId: config.draftId, draftDigest: config.draftDigest, blockIds: config.blockIds, contextBlockIds: config.contextBlockIds, instruction: config.instruction, selectedSources, selectedResults: config.selectedResults, designConstraints: config.designConstraints } };
  }
  private materialScopes(refs: readonly ReturnType<typeof parseMaterialSourceRef>[], outbound: boolean) {
    const groups = new Map<string, { artifactId: string; revisionId: string; contentHash: string; permissionVersion: number; fragmentIds: string[]; outbound: boolean }>();
    for (const ref of refs) { const key = `${ref.artifactId}:${ref.revisionId}`, prior = groups.get(key); if (prior) { if (prior.contentHash !== ref.digest || prior.permissionVersion !== ref.permissionVersion) agentFail("relation_mismatch"); if (!prior.fragmentIds.includes(ref.fragmentId)) prior.fragmentIds.push(ref.fragmentId); } else groups.set(key, { artifactId: ref.artifactId, revisionId: ref.revisionId, contentHash: ref.digest, permissionVersion: ref.permissionVersion, fragmentIds: [ref.fragmentId], outbound }); }
    return [...groups.values()];
  }
  async saveCandidate(input: unknown): Promise<ManuscriptReadResult> {
    const v = kernelRecord(input, ["runId", "agentCandidateId", "requestId", "manuscriptId", "draftId", "blockIds"]); agentId(v.runId); agentId(v.agentCandidateId); kernelText(v.requestId, 160);
    if (!Array.isArray(v.blockIds) || v.blockIds.length < 1 || v.blockIds.length > 128 || new Set(v.blockIds).size !== v.blockIds.length) agentFail("invalid_record");
    const record = this.doc(String(v.manuscriptId), String(v.draftId)), config = this.readRunConfig(v.runId), frozen = this.verifyDraftWritingScope(config);
    if (config.manuscriptId !== record.document.manuscriptId || config.draftId !== record.document.draftId || frozen.document.draftId !== record.document.draftId) agentFail("manuscript_binding_changed");
    const requestedIds = (v.blockIds as unknown[]).map((value) => { agentId(value); return value; });
    if (requestedIds.some((blockId) => !config.blockIds.includes(blockId))) agentFail("manuscript_scope_violation");
    const runs = new KernelResults(this.db, this.projectId).runs,
      candidate = runs.repository.record(v.runId, "candidate", v.agentCandidateId) ?? agentFail("source_missing"),
      run = runs.read(v.runId);
    if (candidate.payload.name !== "manuscript-draft.json" || candidate.payload.status !== "indexed" || run.forgotten || run.status !== "completed" || run.projectId !== this.projectId) agentFail("source_missing");
    const wrapper = kernelRecord(JSON.parse(runs.candidateText(v.runId, v.agentCandidateId)), ["format", "schemaVersion", "identity", "executionStatus", "adoptionStatus", "result", "resultDigest"]);
    if (wrapper.format !== "sestina-workflow-result" || wrapper.schemaVersion !== "1.0.0" || wrapper.executionStatus !== "completed" || wrapper.adoptionStatus !== "not_adopted") agentFail("result_unproven");
    const identity = kernelRecord(wrapper.identity, ["projectId", "runId", "goalRevision", "grantRevision", "workflowRevision", "manuscriptId", "draftId", "draftVersion", "draftDigest", "configDigest", "blockIds", "contextBlockIds", "editKind", "sourceRefs", "resultRefs", "resultSourceIds"]),
      workflow = run.scope.workflow;
    if (workflow?.kind !== "manuscript_draft" || identity.projectId !== this.projectId || identity.runId !== run.id || identity.goalRevision !== run.goalRevision || identity.grantRevision !== run.grantRevision || identity.workflowRevision !== workflow.revision || identity.manuscriptId !== config.manuscriptId || identity.draftId !== config.draftId || identity.draftVersion !== config.draftVersion || identity.draftDigest !== config.draftDigest || identity.configDigest !== kernelHash(config) || kernelHash(identity.blockIds) !== kernelHash(config.blockIds) || kernelHash(identity.contextBlockIds) !== kernelHash(config.contextBlockIds) || identity.editKind !== config.editKind || kernelHash(identity.sourceRefs) !== kernelHash(config.selectedSources) || kernelHash(identity.resultRefs) !== kernelHash(config.selectedResults.map((source) => source.ref)) || kernelHash(identity.resultSourceIds) !== kernelHash(config.selectedResults.map((source) => source.sourceId))) agentFail("source_changed");
    const normalized = wrapper.result;
    if (typeof wrapper.resultDigest !== "string" || wrapper.resultDigest !== kernelHash({ identity, document: normalized })) agentFail("result_unproven");
    const payload = parseManuscriptDraftPayload(normalized, config);
    if (requestedIds.some((blockId) => !payload.blocks.some((block) => block.id === blockId))) agentFail("manuscript_scope_violation");
    const histories = this.docs(record.document.manuscriptId), tip = histories.at(-1) ?? agentFail("relation_mismatch"), baseBlocks = new Map(config.blocks.map((block) => [block.id, block]));
    const alreadyApplied = new Set(histories.flatMap((item) => flatten(item.document).filter(({ block }) => block.editOrigin?.kind === "model_candidate" && block.editOrigin.runId === v.runId && block.editOrigin.candidateId === v.agentCandidateId).map(({ block }) => block.id)));
    const pendingIds = requestedIds.filter((blockId) => !alreadyApplied.has(blockId));
    if (!pendingIds.length) return this.read({ manuscriptId: record.document.manuscriptId });
    const currentBlocks = new Map(flatten(tip.document).map(({ block }) => [block.id, block]));
    for (const frozenBlock of [...config.blocks, ...config.contextBlocks]) {
      const currentBlock = currentBlocks.get(frozenBlock.id);
      if (!currentBlock || this.projectBlock(tip.document, frozenBlock.id)?.blockDigest !== frozenBlock.blockDigest) agentFail("manuscript_binding_changed");
    }
    for (const blockId of pendingIds) {
      const frozenBlock = baseBlocks.get(blockId), currentBlock = currentBlocks.get(blockId);
      if (!frozenBlock || !currentBlock || this.projectBlock(tip.document, blockId)?.blockDigest !== frozenBlock.blockDigest) agentFail("manuscript_binding_changed");
    }
    const proposedById = new Map(payload.blocks.filter((block) => pendingIds.includes(block.id)).map((block) => [block.id, block])), tipProjection = tip.document,
      originIds = uniq([...config.blocks, ...config.contextBlocks], (block) => block.id), dependencies = originIds.map((origin) => ({ draftId: tipProjection.draftId, blockId: origin.id, blockDigest: origin.blockDigest })),
      bindingCatalog = new Map<string, ResultsNumericBinding>(config.selectedBindings.map((binding) => [binding.id, binding]));
    const sections = tipProjection.sections.map((section) => ({ ...section, blocks: section.blocks.map((block) => {
      const proposed = proposedById.get(block.id); if (!proposed) return block;
      const sentinels = new Map<string, string>();
      const masked = proposed.text.replace(/\{\{result:([A-Za-z0-9_-]+)\}\}/g, (_token, bindingId: string) => {
        const binding = bindingCatalog.get(bindingId); if (!binding) agentFail("result_unproven");
        const value = binding.displayValue ?? (binding.rawValue === null ? null : String(binding.rawValue)); if (value === null) agentFail("result_unproven");
        const sentinel = String.fromCharCode(0xE100 + sentinels.size); sentinels.set(sentinel, value); return sentinel;
      });
      const text = [...sentinels].reduce((current, [sentinel, value]) => current.replaceAll(sentinel, () => value), masked), changed = text !== block.text,
        usedBindings = uniq([...proposed.text.matchAll(/\{\{result:([A-Za-z0-9_-]+)\}\}/g)].map((match) => bindingCatalog.get(match[1] ?? "") ?? agentFail("result_unproven")), (binding) => binding.id),
        containsUnboundNumeric = changed && /[+-]?(?:\d+\.?\d*|\.\d+)(?:%|％)?/u.test(masked), tokenSourceIds = new Set(usedBindings.map((binding) => binding.sourceId)),
        tokenSources = config.selectedResults.filter((source) => tokenSourceIds.has(source.sourceId)), targetBindings = block.bindings, bindingMap = new Map<string, ResultsNumericBinding>();
      for (const binding of [...targetBindings, ...usedBindings]) { const prior = bindingMap.get(binding.id); if (prior && kernelHash(prior) !== kernelHash(binding)) agentFail("result_unproven"); bindingMap.set(binding.id, binding); }
      const bindings = [...bindingMap.values()], resultSources = uniq([...block.resultSources, ...tokenSources.map((source) => source.projection)], (source) => source.sourceId), resultRefs = uniq([...block.resultRefs, ...tokenSources.map((source) => source.ref)], (ref) => kernelHash(ref)),
        citations = block.citations.map((citation) => ({ ...citation, manuscriptLocation: { sectionId: section.id, blockId: block.id, offset: text.length } })),
        needsCalibration = containsUnboundNumeric, basis = block.basis === "missing" ? "model_candidate" as const : proposed.editKind === "interpretation" || proposed.editKind === "analysis_suggestion" ? "model_candidate" as const : block.basis,
        bindingStatus = needsCalibration ? "needs_calibration" as const : !changed ? block.bindingStatus : usedBindings.length ? "verified" as const : "unverified" as const;
      return { ...block, text, basis, sourceRefs: block.sourceRefs, citations, resultRefs, resultSources, bindings, bindingStatus, updateStatus: needsCalibration ? "needs_calibration" as const : changed ? "review_required" as const : block.updateStatus, editKind: proposed.editKind, sourceBlockId: undefined, resultMaterialRef: undefined, literatureMaterialRef: undefined, statementReview: undefined, derivedFromBlocks: dependencies, modelText: proposed.text, editOrigin: { kind: "model_candidate" as const, runId: String(v.runId), candidateId: String(v.agentCandidateId), baseDraftId: config.draftId, baseBlockDigest: baseBlocks.get(block.id)?.blockDigest ?? kernelHash({ manuscriptId: tipProjection.manuscriptId, blockId: block.id }) } };
    }) }));
    const nextDraftId = id("md_", { manuscriptId: tipProjection.manuscriptId, requestId: v.requestId }), document = parseManuscriptDocument({ ...tipProjection, authorEdit: undefined, sections, draftId: nextDraftId, parentDraftId: tipProjection.draftId, previousDraftId: tipProjection.draftId, version: tipProjection.version + 1 }, this.projectId), requestId = `${requestPrefix}draft:${document.manuscriptId}:${document.draftId}`;
    const existingByRequest = this.rows().find((row) => row.request_id === requestId);
    if (existingByRequest) return this.read({ manuscriptId: document.manuscriptId, draftId: document.draftId });
    this.validateDocumentEvidence(document);
    await this.materials.intake({ requestId, name: "研究稿件.json", mode: "text", text: JSON.stringify(document), derivedFromCandidateIds: this.documentCandidateDependencies(document, tip.candidate.id) });
    return this.read({ manuscriptId: document.manuscriptId, draftId: document.draftId });
  }
  private readRunConfig(runId: string) { const runs = new KernelResults(this.db, this.projectId).runs, run = runs.read(runId); if (run.forgotten || run.status !== "completed" || run.scope.workflow?.kind !== "manuscript_draft") agentFail("illegal_transition"); return parseManuscriptDraftConfig(run.scope.workflow.config); }
  prepare(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.prepareInScope(input));
  }
  private prepareInScope(input: unknown) {
    const v = kernelRecord(input, ["manuscriptId", "draftId"]), record = this.doc(String(v.manuscriptId), String(v.draftId)), doc = record.document;
    const externalReflow = this.validateExternalReflowDraft(record);
    if (!externalReflow) {
      const tip = this.docs(doc.manuscriptId).at(-1);
      if (tip?.document.draftId !== doc.draftId) agentFail("manuscript_binding_changed");
    }
    this.validateDocumentEvidence(doc);
    const markdown = renderManuscriptMarkdown(doc);
    return { document: doc, markdown, previewHash: kernelHash({ document: doc, markdown }), candidate: record.candidate, adoption: this.adoptionFor(doc.manuscriptId, doc.draftId) };
  }
  validateMaterial(material: import("@sestina/research").ManagedMaterial) {
    const marker = material.manuscript; if (!marker) return;
    const record = this.doc(marker.manuscriptId, marker.draftId), markdown = renderManuscriptMarkdown(record.document), candidateText = this.materials.blob(material.parsed.digest, material.parsed.bytes).toString("utf8");
    if (kernelHash(record.document) !== marker.documentDigest || kernelHash(markdown) !== marker.markdownDigest || candidateText !== markdown || record.document.version !== marker.draftVersion || !this.sameDependencies(record.document, marker.sourceRefs, marker.resultRefs) || kernelHash(record.document.selection.revisionEvidence) !== kernelHash(marker.revisionEvidence ?? [])) agentFail("manuscript_binding_changed");
    this.validateDocumentEvidence(record.document);
    if (marker.target) {
      const target = this.materials.list().artifacts.find((artifact) => artifact.id === marker.target?.artifactId), revision = target?.revisions.find((item) => item.id === marker.target?.revisionId);
      if (target?.kind !== "manuscript" || !revision) agentFail("relation_mismatch");
    }
  }
  recordAdoption(input: unknown): ManuscriptReadResult {
    const v = kernelRecord(input, ["manuscriptId", "draftId", "receiptId"]); agentId(v.receiptId); const doc = this.doc(String(v.manuscriptId), String(v.draftId)).document, existing = this.adoptionFor(doc.manuscriptId, doc.draftId);
    if (existing?.receiptId !== v.receiptId) agentFail("relation_mismatch");
    return this.read({ manuscriptId: doc.manuscriptId, draftId: doc.draftId });
  }
  private briefPlanText(version: NonNullable<ReturnType<typeof projectBrief>["brief"]>["versions"][number]) {
    return [`研究问题：${version.projectQuestion}`, `当前任务：${version.currentTask}`, `研究阶段：${version.currentStage || "未提供"}`, `固定决策：${version.fixedDecisions.map((item) => item.statement).join("；")}`, `明确非目标：${version.explicitNonGoals.join("；")}`].filter((text) => !text.endsWith("：")).join("\n\n");
  }
  private designPlanText(design: ReturnType<KernelDesigns["read"]>["design"]) {
    return [`研究问题：${design.researchQuestion}`, `研究对象：${design.researchObject}`, `分析单位：${design.analysisUnit}`, `拟议主张：${design.proposedClaim}`, `计划方法：${design.method.name}。${design.method.rationale}`, `条件：${design.method.conditions.join("；")}`, `计划步骤：${design.steps.map((step) => step.purpose).join("；")}`].join("\n\n");
  }
  private sourceReplacement(doc: ManuscriptDocument, sectionId: string, previous: ManuscriptBlock, materialRef: { artifactId: string; oldRevisionId: string; revisionId: string }) {
    const source = this.materials.read({ artifactId: materialRef.artifactId, revisionId: materialRef.revisionId }), matchingCitations = previous.citations.filter((citation) => citation.sourceRef.artifactId === materialRef.artifactId && citation.sourceRef.revisionId === materialRef.oldRevisionId);
    if (!matchingCitations.length || !source.text) agentFail("quote_mismatch");
    const replacements = new Map<string, ManuscriptCitation>(), newReferences: ManuscriptReference[] = [];
    for (const citation of matchingCitations) {
      let offset = source.text.indexOf(citation.quote), count = offset < 0 ? 0 : 1;
      while (offset >= 0) { const next = source.text.indexOf(citation.quote, offset + 1); if (next < 0) break; count += 1; offset = next; }
      if (count !== 1 || offset < 0) agentFail("quote_mismatch");
      const end = offset + citation.quote.length, fragments = source.fragments.filter((fragment) => fragment.locator.start <= offset && fragment.locator.end >= end);
      if (fragments.length !== 1) agentFail("quote_mismatch");
      const fragment = fragments[0] ?? agentFail("quote_mismatch"), exact = this.materials.read({ artifactId: materialRef.artifactId, revisionId: materialRef.revisionId, fragmentId: fragment.id });
      const exactSourceRef = exact.sourceRef ? parseMaterialSourceRef(exact.sourceRef) : undefined;
      if (!exactSourceRef || exact.text.slice(offset - fragment.locator.start, end - fragment.locator.start) !== citation.quote) agentFail("quote_mismatch");
      const next: ManuscriptCitation = { ...citation, sourceKey: `${materialRef.artifactId}:${materialRef.revisionId}:${fragment.id}`, start: offset - fragment.locator.start, end: end - fragment.locator.start, sourceRef: exactSourceRef, locator: { ...exactSourceRef.locator, start: offset, end } };
      replacements.set(kernelHash(citation), next);
      const oldReference = doc.references.find((item) => item.id === manuscriptReferenceId(citation.sourceRef));
      if (!oldReference) agentFail("relation_mismatch");
      let accessScope: ManuscriptReference["accessScope"];
      if (oldReference.reviewMaterialRef) {
        accessScope = { providedScope: null, readState: "unknown", readCharacters: null, suppliedCharacters: null, gaps: ["No exact literature access-scope record was available."] };
        const reviewMaterial = this.readSourceRef(oldReference.reviewMaterialRef), provenance = reviewMaterial.material.literature;
        if (provenance) {
          const literature = new KernelLiterature(this.db, this.projectId).readDraft(new KernelLiterature(this.db, this.projectId).base(provenance.runId, provenance.candidateId), provenance.draftCandidateId), coverage = literature.coverage.materials.find((item) => item.artifactId === exactSourceRef.artifactId && item.revisionId === exactSourceRef.revisionId);
          if (coverage) accessScope = { providedScope: coverage.providedScope, readState: coverage.readState, readCharacters: coverage.readCharacters, suppliedCharacters: coverage.suppliedCharacters, gaps: [...coverage.gaps] };
        }
      }
      if (!newReferences.some((item) => item.id === manuscriptReferenceId(exactSourceRef))) newReferences.push({ ...oldReference, id: manuscriptReferenceId(exactSourceRef), sourceRef: exactSourceRef, sourceName: source.material.name, ...(accessScope ? { accessScope } : {}) });
    }
    const citations = previous.citations.map((citation) => replacements.get(kernelHash(citation)) ?? citation), replacementRefs = new Map<string, ReturnType<typeof parseMaterialSourceRef>>();
    for (const citation of matchingCitations) { const next = replacements.get(kernelHash(citation)) ?? agentFail("quote_mismatch"); replacementRefs.set(`${citation.sourceRef.artifactId}:${citation.sourceRef.revisionId}`, next.sourceRef); }
    const sourceRefs = uniq([...previous.sourceRefs.map((ref) => replacementRefs.get(`${ref.artifactId}:${ref.revisionId}`) ?? ref), ...citations.map((citation) => citation.sourceRef)], (ref) => kernelHash(ref));
    const citationRemaps = [...(previous.citationRemaps ?? [])];
    if (previous.literatureMaterialRef) for (const citation of matchingCitations) {
      const next = replacements.get(kernelHash(citation)) ?? agentFail("quote_mismatch"), currentKey = citationSourceKey(citationSource(citation)), priorIndex = citationRemaps.findIndex((remap) => citationSourceKey(remap.to) === currentKey), from = priorIndex >= 0 ? citationRemaps[priorIndex]?.from ?? citationSource(citation) : citationSource(citation), remap = { from, to: citationSource(next) };
      if (priorIndex >= 0) citationRemaps[priorIndex] = remap;
      else if (!citationRemaps.some((item) => citationSourceKey(item.from) === citationSourceKey(from))) citationRemaps.push(remap);
    }
    return { block: { ...previous, sourceRefs, citations, ...(citationRemaps.length ? { citationRemaps } : {}), updateStatus: previous.editOrigin?.kind === "author" ? "review_required" as const : previous.updateStatus }, references: newReferences };
  }
  private resultReplacement(previous: ManuscriptBlock, materialRef: { artifactId: string; revisionId: string }, resolution?: "replace") {
    const { results } = this.readResultsMaterial(materialRef), nextSourceBlock = results.document.blocks.find((block) => block.id === previous.sourceBlockId);
    if (!nextSourceBlock?.selected) agentFail("result_unproven");
    const nextSources = results.document.sources.filter((source) => nextSourceBlock.sourceIds.includes(source.sourceId)), nextRefs = uniq(nextSources.map((source) => source.ref), (ref) => kernelHash(ref)), nextBindings = results.document.bindings.filter((binding) => nextSourceBlock.bindingIds.includes(binding.id));
    if (!nextRefs.length || nextSources.length !== nextRefs.length) agentFail("result_unproven");
    const oldSourceBlock = previous.resultMaterialRef ? this.readResultsMaterial(previous.resultMaterialRef).results.document.blocks.find((block) => block.id === previous.sourceBlockId) : undefined;
    const reviewedStatement = nextSourceBlock.id === descriptiveInterpretationId && Boolean(results.document.authorStatementReview);
    const authorEdited = !oldSourceBlock || previous.editOrigin?.kind === "author" || previous.text !== oldSourceBlock.text;
    const preserveText = !reviewedStatement && resolution !== "replace" && authorEdited;
    const semantic = (bindings: readonly ResultsNumericBinding[]) => bindings.map(({ id: omittedId, sourceId: omittedSourceId, ...binding }) => { void omittedId; void omittedSourceId; return binding; }).sort((left, right) => `${left.metric}:${left.groupKind ?? (left.group ?? "overall")}:${left.fieldPath}`.localeCompare(`${right.metric}:${right.groupKind ?? (right.group ?? "overall")}:${right.fieldPath}`));
    const numericContextChanged = kernelHash(semantic(previous.bindings)) !== kernelHash(semantic(nextBindings));
    const nextText = preserveText ? previous.text : nextSourceBlock.text;
    const needsCalibration = preserveText && numericContextChanged && (previous.bindings.length > 0 || nextBindings.length > 0);
    const interpretive = nextSourceBlock.kind === "interpretation" || nextSourceBlock.kind === "limitations" || nextSourceBlock.bindingStatus === "unverified";
    const basis = reviewedStatement ? "author_claim" : previous.basis === "hypothesis" || previous.basis === "author_claim" || previous.basis === "model_candidate" ? previous.basis : interpretive ? "model_candidate" : "executed_fact";
    const { resultsPresentation: previousPresentation, statementReview: previousReview, editKind, editOrigin, ...previousBlock } = previous;
    void previousPresentation; void previousReview;
    const retainEdit = !reviewedStatement && resolution !== "replace";
    const block: ManuscriptBlock = {
      ...previousBlock,
      ...(retainEdit && editKind ? { editKind } : {}),
      ...(retainEdit && editOrigin ? { editOrigin } : {}),
      kind: (previous.sourceBlockId === "ols-method" || /^ols-method-(left|right)$/.test(previous.sourceBlockId ?? "")) && nextSources.some(source => source.method.id === "ols-hc3") ? "methods" : nextSourceBlock.kind === "table" ? "table" : nextBindings.length ? "results" : "prose",
      text: nextText,
      basis,
      resultRefs: nextRefs,
      resultSources: nextSources,
      ...(results.document.olsComparison && nextSourceBlock.id === "results-table" ? { resultsPresentation: olsComparisonPresentation(results.document.olsComparison) } : {}),
      bindings: nextBindings,
      bindingStatus: needsCalibration ? "needs_calibration" : nextSourceBlock.bindingStatus,
      updateStatus: needsCalibration ? "needs_calibration" : preserveText || nextText !== nextSourceBlock.text ? "review_required" : nextSourceBlock.updateStatus === "current" ? "current" : "review_required",
      sourceBlockId: nextSourceBlock.id,
      resultMaterialRef: materialRef,
      modelText: nextSourceBlock.modelText,
    };
    const resultConflict = reviewedStatement || previous.resultSources.some(source => source.method.id === "ols-hc3")
      ? { authorEdited, originalText: oldSourceBlock?.text ?? "", currentText: previous.text, proposedText: nextSourceBlock.text }
      : undefined;
    return { block, resultConflict };
  }
  private figureReplacement(previous: ManuscriptBlock, ref: { artifactId: string; revisionId: string }): ManuscriptBlock {
    if (previous.kind !== "figure") agentFail("relation_mismatch");
    const exact = this.adoptedFigure(ref);
    return { ...previous, figureRef: ref, ...(exact.figure.spec.kind === "group-mean-comparison" ? { figureAltText: exact.figure.spec.altText } : {}), basis: "executed_fact", sourceRefs: [], citations: [], resultRefs: exact.resultRefs,
      resultSources: exact.resultSources, bindings: exact.bindings, bindingStatus: "verified", updateStatus: "review_required" };
  }
  private literatureReplacement(doc: ManuscriptDocument, sectionId: string, previous: ManuscriptBlock, materialRef: { artifactId: string; revisionId: string }) {
    const chosen = this.readSourceRef(materialRef), provenance = chosen.material.literature;
    if (chosen.material.authorMatrix || provenance?.kind === "evidence_matrix") agentFail("literature_prose_required");
    if (!provenance) agentFail("relation_mismatch");
    const literatureKernel = new KernelLiterature(this.db, this.projectId), literature = literatureKernel.readDraft(literatureKernel.base(provenance.runId, provenance.candidateId), provenance.draftCandidateId), row = literature.rows.find((item) => item.id === previous.sourceBlockId);
    if (!row?.selected) agentFail("relation_mismatch");
    const blockId = previous.id, references: ManuscriptReference[] = [], citations: ManuscriptCitation[] = row.citations.map((citation) => ({ ...citation, manuscriptLocation: { sectionId, blockId, offset: row.text.length } })), refs = uniq(citations.map((citation) => citation.sourceRef), (ref) => kernelHash(ref));
    for (const ref of refs) if (!doc.references.some((item) => item.id === manuscriptReferenceId(ref)) && !references.some((item) => item.id === manuscriptReferenceId(ref))) {
      const material = this.readSourceRef(ref), scope = literature.coverage.materials.find((item) => item.artifactId === ref.artifactId && item.revisionId === ref.revisionId);
      references.push({ id: manuscriptReferenceId(ref), sourceRef: ref, sourceName: material.material.name, title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"], reviewMaterialRef: materialRef, accessScope: scope ? { providedScope: scope.providedScope, readState: scope.readState, readCharacters: scope.readCharacters, suppliedCharacters: scope.suppliedCharacters, gaps: [...scope.gaps] } : { providedScope: null, readState: "unknown", readCharacters: null, suppliedCharacters: null, gaps: ["No exact literature access-scope record was available."] } });
    }
    const oldLiteratureRef = previous.literatureMaterialRef ?? doc.selection.literature;
    let oldText: string | undefined;
    if (oldLiteratureRef) {
      try {
        const oldMaterial = this.readSourceRef(oldLiteratureRef), oldProvenance = oldMaterial.material.literature;
        if (oldProvenance) { const oldKernel = new KernelLiterature(this.db, this.projectId), oldDoc = oldKernel.readDraft(oldKernel.base(oldProvenance.runId, oldProvenance.candidateId), oldProvenance.draftCandidateId), oldRow = oldDoc.rows.find((item) => item.id === previous.sourceBlockId); if (oldRow) oldText = `${oldRow.text}${oldRow.note ? `\n\nAuthor note: ${oldRow.note}` : ""}${oldRow.unverified.length ? `\n\nLimitations / not independently verified: ${oldRow.unverified.join("; ")}` : ""}`; }
      } catch { /* an unavailable historical row is retained as author text and shown as review-required */ }
    }
    const sourceText = `${row.text}${row.note ? `\n\nAuthor note: ${row.note}` : ""}${row.unverified.length ? `\n\nLimitations / not independently verified: ${row.unverified.join("; ")}` : ""}`, authorEdited = previous.editOrigin?.kind === "author" || (oldText !== undefined && previous.text !== oldText), text = authorEdited || oldText === undefined ? previous.text : sourceText;
    const basis = row.basis === "hypothesis" ? "hypothesis" as const : row.basis === "evidence" && citations.length ? "source_fact" as const : "author_claim" as const;
    return { block: { ...previous, text, basis: authorEdited ? previous.basis : basis, sourceRefs: refs, citations, literatureMaterialRef: materialRef, citationRemaps: undefined, updateStatus: authorEdited || text !== sourceText ? "review_required" as const : "current" as const }, references };
  }
  private choiceMatchesChange(choice: Record<string, unknown> & { kind: string }, change: { kind: string; sourceKey: string; newRevisionId: string }) {
    if (choice.kind !== change.kind) return false;
    if (choice.kind === "brief") return choice.briefVersionId === change.newRevisionId;
    if (choice.kind === "design") return typeof choice.candidateId === "string" && typeof choice.draftId === "string" && change.sourceKey === `design:${choice.candidateId}:${choice.draftId}` && choice.draftId === change.newRevisionId;
    if (choice.kind === "reproduction") return choice.reportId === change.newRevisionId;
    if (["figure", "literature", "results", "source"].includes(choice.kind)) return choice.artifactId === change.sourceKey.split(":")[1] && choice.revisionId === change.newRevisionId;
    return false;
  }
  checkUpdates(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.checkUpdatesInVerificationScope(input));
  }
  private checkUpdatesInVerificationScope(input: unknown) {
    const figureSummary = this.figureSummary.bind(this), reproductionComparison = this.reproductionComparison.bind(this);
    const v = kernelRecord(input, ["manuscriptId", "draftId", "reproductionReportId"]), base = this.read({ manuscriptId: v.manuscriptId, draftId: v.draftId }), doc = base.manuscript, entries = new Map(flatten(doc).map(({ block, section }) => [block.id, { block, section }])), proposals = new Map<string, ManuscriptBlock>(), newReferences: ManuscriptReference[] = [];
    if (v.reproductionReportId !== undefined) {
      agentId(v.reproductionReportId);
      const state = base.sourceStates.find((item) => item.kind === "reproduction");
      if (!state?.candidates?.some((candidate) => candidate.reportId === v.reproductionReportId)) agentFail("authority_required");
    }
    const sourceChanges = base.sourceStates.filter((state) => state.state !== "current").map((state): ManuscriptUpdateChange => {
      if (state.kind === "reproduction") {
        const candidate = state.candidates?.find((item) => item.reportId === v.reproductionReportId);
        if (!candidate) return { sourceKey: state.key, kind: state.kind, blockIds: state.blockIds, oldRevisionId: state.selectedRevisionId, newRevisionId: state.selectedRevisionId, state: state.state, reason: state.reason, candidates: state.candidates ?? [], candidateIssues: state.candidateIssues ?? [], unresolvedReportCount: state.unresolvedReportCount ?? 0, blocks: [] };
        const comparison = reproductionComparison(state.selectedRevisionId, candidate.reportId), next = this.adoptedReproduction(candidate.reportId).report;
        const source = next.value.sourceRef ? resolveResultsSource(new KernelResults(this.db, this.projectId).runs, next.value.sourceRef) : null;
        const blocks = state.blockIds.flatMap((blockId) => {
          const previous = entries.get(blockId)?.block;
          if (previous?.reproductionReportId !== state.selectedRevisionId) return [];
          const { editKind: _editKind, editOrigin: _editOrigin, ...unmodified } = previous;
          void _editKind; void _editOrigin;
          const proposed: ManuscriptBlock = { ...unmodified, text: next.markdown, basis: "reproduction_report", reproductionReportId: candidate.reportId,
            resultRefs: source ? [source.ref] : [], resultSources: source ? [source] : [], bindingStatus: "unverified", updateStatus: "review_required" };
          proposals.set(blockId, proposed);
          return [{ blockId, oldBlock: previous, newBlock: proposed, changedFields: ["text", "report", "contract", "resultSources"],
            reproductionConflict: { authorEdited: previous.text !== comparison.old.markdown || previous.basis !== "reproduction_report", originalText: comparison.old.markdown, currentText: previous.text, proposedText: comparison.new.markdown } }];
        });
        return { sourceKey: state.key, kind: state.kind, blockIds: state.blockIds, oldRevisionId: state.selectedRevisionId, newRevisionId: candidate.reportId, state: "newer_available" as const, reason: comparison.reason, candidates: state.candidates ?? [], candidateIssues: state.candidateIssues ?? [], unresolvedReportCount: state.unresolvedReportCount ?? 0, reproductionComparison: comparison, blocks };
      }
      const blocks = state.blockIds.flatMap((blockId) => {
        const entry = entries.get(blockId); if (!entry) return [];
        const previous = entry.block;
        try {
          let proposed = previous, resultConflict: ManuscriptUpdateBlockChange["resultConflict"];
          if (previous.authorEvidence) proposed = { ...previous, updateStatus: "review_required" };
          else if (previous.derivedFromBlocks?.length) proposed = { ...previous, updateStatus: previous.updateStatus === "needs_calibration" ? "needs_calibration" : "review_required" };
          else if (state.kind === "figure" && state.currentRevisionId && previous.figureRef) proposed = this.figureReplacement(previous, { artifactId: previous.figureRef.artifactId, revisionId: state.currentRevisionId });
          else if (state.kind === "results" && state.currentRevisionId && previous.resultMaterialRef) {
            const replacement = this.resultReplacement(previous, { artifactId: previous.resultMaterialRef.artifactId, revisionId: state.currentRevisionId });
            proposed = replacement.block;
            resultConflict = replacement.resultConflict;
          }
          else if (state.kind === "literature" && state.currentRevisionId && previous.literatureMaterialRef) {
            const replacement = this.literatureReplacement(doc, entry.section.id, previous, { artifactId: previous.literatureMaterialRef.artifactId, revisionId: state.currentRevisionId });
            proposed = replacement.block; newReferences.push(...replacement.references);
          } else if (state.kind === "source" && state.currentRevisionId) {
            const artifactId = state.key.split(":")[1]; if (!artifactId) agentFail("relation_mismatch");
            const replacement = this.sourceReplacement(doc, entry.section.id, previous, { artifactId, oldRevisionId: state.selectedRevisionId, revisionId: state.currentRevisionId });
            proposed = replacement.block; newReferences.push(...replacement.references);
          } else if (state.kind === "brief" && state.currentRevisionId && previous.planRef?.kind === "brief") {
            const brief = projectBrief(readKernelSnapshot(this.db, this.projectId)).brief, version = brief?.versions.find((item) => item.id === state.currentRevisionId);
            if (!version) agentFail("source_missing");
            const authored = previous.editOrigin?.kind === "author";
            proposed = { ...previous, text: authored ? previous.text : this.briefPlanText(version), planRef: { kind: "brief", versionId: version.id }, updateStatus: authored ? "review_required" : "current" };
          } else if (state.kind === "design" && state.currentRevisionId && previous.planRef?.kind === "design") {
            const designKernel = new KernelDesigns(this.db, this.projectId), current = designKernel.read({ candidateId: previous.planRef.candidateId, draftId: state.currentRevisionId });
            if (!current.adoption) agentFail("authority_required");
            const prior = designKernel.read({ candidateId: previous.planRef.candidateId, draftId: previous.planRef.draftId }), authored = previous.editOrigin?.kind === "author" || previous.text !== this.designPlanText(prior.design);
            proposed = { ...previous, text: authored ? previous.text : this.designPlanText(current.design), sourceRefs: current.design.sourceRefs, planRef: { kind: "design", candidateId: current.candidateId, draftId: current.draftId }, updateStatus: authored ? "review_required" : "current" };
          }
          proposals.set(blockId, proposed);
          const oldFigure = previous.kind === "figure" && previous.figureRef ? figureSummary(previous.figureRef) : null,
            newFigure = proposed.kind === "figure" && proposed.figureRef ? figureSummary(proposed.figureRef) : null,
            oldAuthorStatement = state.kind === "results" ? base.authorStatements.find(statement => statement.blockId === blockId) : undefined,
            newAuthorStatement = oldAuthorStatement ? this.projectAuthorStatement(proposed) : undefined,
            comparableValuesChanged = oldFigure && newFigure && oldFigure.sources && newFigure.sources
              ? oldFigure.values.some(oldValue => {
                if (!("identity" in oldValue) || !("role" in oldValue)) return false;
                const nextValue = newFigure.values.find(value => "identity" in value && "role" in value && value.role === oldValue.role && kernelHash(value.identity) === kernelHash(oldValue.identity));
                return nextValue !== undefined && (oldValue.rawValue !== nextValue.rawValue || oldValue.effectiveN !== nextValue.effectiveN);
              })
              : oldFigure && newFigure ? kernelHash(oldFigure.values) !== kernelHash(newFigure.values) : false,
            figureChangedFields = oldFigure && newFigure ? [
              ...(kernelHash(oldFigure.sourceRef) !== kernelHash(newFigure.sourceRef) || kernelHash(oldFigure.source) !== kernelHash(newFigure.source) || kernelHash(oldFigure.sources ?? null) !== kernelHash(newFigure.sources ?? null) ? ["source"] : []),
              ...(oldFigure.metric !== newFigure.metric ? ["metric"] : []),
              ...(oldFigure.termId !== newFigure.termId ? ["term"] : []),
              ...(kernelHash(oldFigure.groups) !== kernelHash(newFigure.groups) ? ["groups"] : []),
              ...(comparableValuesChanged ? ["values"] : []),
              ...(oldFigure.title !== newFigure.title ? ["title"] : []),
              ...(oldFigure.caption !== newFigure.caption ? ["caption"] : []),
              ...(oldFigure.altText !== newFigure.altText ? ["altText"] : []),
              ...(oldFigure.authorExplanation !== newFigure.authorExplanation ? ["authorExplanation"] : []),
              ...(oldFigure.specDigest !== newFigure.specDigest ? ["spec"] : []),
              ...(oldFigure.svgDigest !== newFigure.svgDigest || oldFigure.pngDigest !== newFigure.pngDigest || oldFigure.pngWidth !== newFigure.pngWidth || oldFigure.pngHeight !== newFigure.pngHeight ? ["image"] : []),
            ] : [],
            changedFields = [
            ...(previous.text !== proposed.text ? ["text"] : []),
            ...(kernelHash(previous.resultRefs) !== kernelHash(proposed.resultRefs) ? ["resultRefs"] : []),
            ...(kernelHash(previous.resultSources) !== kernelHash(proposed.resultSources) ? ["resultSources"] : []),
            ...(kernelHash(previous.bindings) !== kernelHash(proposed.bindings) ? ["bindings"] : []),
            ...(kernelHash(previous.citations) !== kernelHash(proposed.citations) ? ["citations"] : []),
            ...(kernelHash(previous.sourceRefs) !== kernelHash(proposed.sourceRefs) ? ["sourceRefs"] : []),
            ...(kernelHash(previous.planRef ?? null) !== kernelHash(proposed.planRef ?? null) ? ["planRef"] : []),
            ...(previous.updateStatus !== proposed.updateStatus ? ["updateStatus"] : []),
            ...figureChangedFields.map((field) => `figure:${field}`),
            "source revision",
          ];
          return [{ blockId, oldBlock: previous, newBlock: proposed, changedFields,
            ...(oldFigure ? { oldFigure } : {}), ...(newFigure ? { newFigure } : {}), ...(figureChangedFields.length ? { figureChangedFields } : {}), ...(resultConflict ? { resultConflict } : {}),
            ...(oldAuthorStatement ? { oldAuthorStatement } : {}), ...(newAuthorStatement ? { newAuthorStatement } : {}) }];
        } catch (error) {
          const reason = error instanceof Error ? error.message : "selected source unavailable";
          return [{ blockId, oldBlock: previous, newBlock: previous, changedFields: [`Unavailable for safe refresh: ${reason}`] }];
        }
      });
      return { sourceKey: state.key, kind: state.kind, blockIds: state.blockIds, oldRevisionId: state.selectedRevisionId, newRevisionId: state.currentRevisionId ?? state.selectedRevisionId, state: state.state, reason: state.reason, blocks };
    });
    const affectedBlockIds = uniq(sourceChanges.flatMap((change) => change.blocks.filter((entry) => !entry.changedFields.some((field) => field.startsWith("Unavailable"))).map((entry) => entry.blockId)), (item) => item), sections = doc.sections.map((section) => ({ ...section, blocks: section.blocks.map((block) => proposals.get(block.id) ?? block) })), summaryAffected = doc.sections.filter((section) => section.kind === "abstract").some((section) => section.blocks.some((block) => sourceChanges.some((change) => ["figure", "literature", "results", "source", "brief", "design"].includes(change.kind) && change.blockIds.includes(block.id))));
    const proposedDocument = parseManuscriptDocument({ ...doc, authorEdit: undefined, sections, references: uniq([...doc.references.filter((reference) => flatten({ ...doc, sections }).some(({ block }) => citationReferenceIds(block).includes(reference.id))), ...newReferences], (reference) => reference.id) }, this.projectId), hashInput = { base: base.previewHash, sourceChangesDigest: byteDigest(Buffer.from(JSON.stringify(sourceChanges), "utf8")), affectedBlockIds, summaryAffected, proposedDocumentDigest: kernelHash(proposedDocument) };
    return { manuscriptId: doc.manuscriptId, draftId: doc.draftId, previewHash: kernelHash(hashInput), sourceChanges, affectedBlockIds, summaryAffected, proposedDocument };
  }
  async update(input: unknown): Promise<ManuscriptReadResult> {
    const v = kernelRecord(input, ["manuscriptId", "draftId", "requestId", "previewHash", "blockIds", "sourceChoices", "figureCaptionChoices"]); kernelText(v.requestId, 128); kernelId(v.manuscriptId, "rman_"); agentId(v.draftId);
    if (!Array.isArray(v.blockIds) || v.blockIds.length > 512 || new Set(v.blockIds).size !== v.blockIds.length || !Array.isArray(v.sourceChoices) || v.sourceChoices.length > 64) agentFail("invalid_record");
    const requestId = `${requestPrefix}draft:${v.manuscriptId}:${id("md_", { manuscriptId: v.manuscriptId, requestId: v.requestId })}`, existing = this.rows().find((row) => row.request_id === requestId);
    const choices: (Record<string, unknown> & { kind: string })[] = (v.sourceChoices as unknown[]).map((raw) => {
      const choice = kernelRecord(raw, ["kind", "briefVersionId", "candidateId", "draftId", "artifactId", "revisionId", "reportId", "conflictResolution", "confirmUncertainRelation"]), kind = String(choice.kind);
      if (!["brief", "design", "figure", "literature", "results", "source", "reproduction", "revision_evidence"].includes(kind)) agentFail("invalid_record");
      if (["figure", "literature", "results", "source", "revision_evidence"].includes(kind)) { kernelId(choice.artifactId, "rart_"); kernelId(choice.revisionId, "rrev_"); }
      if (kind === "brief") agentId(choice.briefVersionId);
      if (kind === "design") { agentId(choice.candidateId); agentId(choice.draftId); }
      if (kind === "reproduction" || kind === "results") {
        if (kind === "reproduction") agentId(choice.reportId);
        if (choice.conflictResolution !== undefined && choice.conflictResolution !== "keep" && choice.conflictResolution !== "replace") agentFail("invalid_record");
        if (kind === "reproduction" && choice.confirmUncertainRelation !== undefined && typeof choice.confirmUncertainRelation !== "boolean") agentFail("invalid_record");
        if (kind === "results" && (choice.reportId !== undefined || choice.confirmUncertainRelation !== undefined)) agentFail("invalid_record");
      } else if (choice.conflictResolution !== undefined || choice.confirmUncertainRelation !== undefined) agentFail("invalid_record");
      return { ...choice, kind };
    });
    if (v.figureCaptionChoices !== undefined && (!Array.isArray(v.figureCaptionChoices) || v.figureCaptionChoices.length > 512)) agentFail("invalid_record");
    const captionChoices = (v.figureCaptionChoices as unknown[] | undefined ?? []).map(raw => {
      const choice = kernelRecord(raw, ["blockId", "resolution", "altText"]); agentId(choice.blockId);
      if (choice.resolution !== "keep" && choice.resolution !== "replace") agentFail("invalid_record");
      if (choice.altText !== undefined) kernelText(choice.altText, 4096);
      return { blockId: choice.blockId, resolution: choice.resolution, ...(choice.altText !== undefined ? { altText: choice.altText } : {}) };
    });
    if (new Set(captionChoices.map(choice => choice.blockId)).size !== captionChoices.length) agentFail("invalid_record");
    const reproductionChoice = choices.find((choice) => choice.kind === "reproduction"), resultConflictChoice = choices.find(choice => choice.kind === "results" && choice.conflictResolution !== undefined), figureChoice = choices.find(choice => choice.kind === "figure"), guardedChoice = reproductionChoice ?? resultConflictChoice ?? (captionChoices.length ? figureChoice : undefined),
      intentRequestId = `${requestPrefix}update-intent:${v.manuscriptId}:${requestId.split(":").at(-1)}`,
      intentText = JSON.stringify({ format: reproductionChoice ? "sestina-manuscript-reproduction-update-intent" : resultConflictChoice ? "sestina-manuscript-results-update-intent" : "sestina-manuscript-figure-update-intent", schemaVersion: "1.0.0", projectId: this.projectId, manuscriptId: v.manuscriptId, draftId: v.draftId, previewHash: v.previewHash, blockIds: v.blockIds, sourceChoices: v.sourceChoices, ...(v.figureCaptionChoices !== undefined ? { figureCaptionChoices: v.figureCaptionChoices } : {}) }), intent = this.materials.byRequest(intentRequestId);
    if (intent && this.materials.blob(intent.material.parsed.digest, intent.material.parsed.bytes).toString("utf8") !== intentText) agentFail("idempotency_conflict");
    if (existing) {
      if (guardedChoice && !intent) agentFail("idempotency_conflict");
      return this.read({ manuscriptId: v.manuscriptId, draftId: requestId.split(":").at(-1) });
    }
    const baseRecord = this.doc(v.manuscriptId, v.draftId), base = baseRecord.document, tip = this.docs(base.manuscriptId).at(-1);
    if (tip?.document.draftId !== base.draftId) agentFail("manuscript_binding_changed");
    const preview = this.checkUpdates({ manuscriptId: v.manuscriptId, draftId: v.draftId, ...(reproductionChoice ? { reproductionReportId: reproductionChoice.reportId } : {}) });
    if (preview.previewHash !== v.previewHash) agentFail("source_changed");
    const directChoices = choices.filter((choice) => choice.kind !== "revision_evidence"), sourceIds = new Set<string>();
    for (const choice of directChoices) {
      let identity = choice.kind;
      if (choice.kind === "source" || choice.kind === "figure") {
        const sourceArtifactId = choice.artifactId;
        if (typeof sourceArtifactId !== "string") agentFail("invalid_record");
        identity = `${choice.kind}:${sourceArtifactId}`;
      }
      if (sourceIds.has(identity)) agentFail("invalid_record"); sourceIds.add(identity);
      const matching = preview.sourceChanges.find((change) => this.choiceMatchesChange(choice, change));
      if (matching?.state !== "newer_available") agentFail("source_changed");
      if (choice.kind === "reproduction") {
        if (!matching.reproductionComparison) agentFail("source_changed");
        if (matching.reproductionComparison.relation === "uncertain" && choice.confirmUncertainRelation !== true) agentFail("relation_mismatch");
        if (matching.blocks.some((entry) => entry.reproductionConflict?.authorEdited) && !["keep", "replace"].includes(String(choice.conflictResolution))) agentFail("manuscript_binding_changed");
      }
      if (choice.kind === "results" && !["keep", "replace"].includes(String(choice.conflictResolution)) &&
          preview.sourceChanges.some(change => this.choiceMatchesChange(choice, change) &&
            change.blocks.some(entry => (v.blockIds as unknown[]).includes(entry.blockId) && entry.resultConflict?.authorEdited))) agentFail("manuscript_binding_changed");
      if (choice.kind === "figure") {
        const current = this.figures.listAdopted().versions.find((figure) => figure.artifactId === choice.artifactId && figure.revisionId === choice.revisionId);
        if (!current?.available || !current.isCurrent) agentFail("source_changed");
        this.adoptedFigure({ artifactId: String(choice.artifactId), revisionId: String(choice.revisionId) });
      }
      if (["results", "literature", "source"].includes(choice.kind)) {
        const exact = this.readSourceRef({ artifactId: String(choice.artifactId), revisionId: String(choice.revisionId) });
        if (choice.kind === "results" ? !exact.material.results : choice.kind === "literature" ? !exact.material.literature : exact.material.literature || exact.material.results || exact.material.manuscript || exact.material.opinions || exact.material.figure) agentFail("relation_mismatch");
      }
      if (choice.kind === "brief") { const current = projectBrief(readKernelSnapshot(this.db, this.projectId)).brief; if (current?.currentVersionId !== choice.briefVersionId) agentFail("source_changed"); }
      if (choice.kind === "design") { const current = new KernelDesigns(this.db, this.projectId).read({ candidateId: choice.candidateId }); if (!current.adoption || current.draftId !== choice.draftId) agentFail("source_changed"); }
    }
    const selectedEvidence = choices.filter((choice) => choice.kind === "revision_evidence").map((choice) => {
      const evidence = { artifactId: String(choice.artifactId), revisionId: String(choice.revisionId) };
      if (!this.readSourceRef(evidence).material.opinions) agentFail("relation_mismatch");
      return evidence;
    });
    const selectedBlockIds = (v.blockIds as unknown[]).map((value) => { agentId(value); return value; });
    const allowed = new Set(preview.sourceChanges.flatMap((change) => directChoices.some((choice) => this.choiceMatchesChange(choice, change)) ? change.blocks.filter((entry) => !entry.changedFields.some((field) => field.startsWith("Unavailable"))).map((entry) => entry.blockId) : []));
    if (selectedBlockIds.some((blockId) => !allowed.has(blockId))) agentFail("manuscript_scope_violation");
    if (selectedBlockIds.length === 0 && selectedEvidence.length === 0) agentFail("invalid_record");
    if (directChoices.length === 0 && selectedBlockIds.length) agentFail("manuscript_scope_violation");
    const selectedComparisonBlocks = preview.sourceChanges.filter(change => change.kind === "figure" && directChoices.some(choice => this.choiceMatchesChange(choice, change)))
      .flatMap(change => change.blocks.filter(entry => selectedBlockIds.includes(entry.blockId) && entry.newFigure?.sources).map(entry => entry.blockId));
    if (selectedComparisonBlocks.some(blockId => !captionChoices.some(choice => choice.blockId === blockId)) ||
        captionChoices.some(choice => !selectedComparisonBlocks.includes(choice.blockId))) agentFail("manuscript_scope_violation");
    if (reproductionChoice) {
      const change = preview.sourceChanges.find((entry) => this.choiceMatchesChange(reproductionChoice, entry));
      if (!change?.blockIds.length || change.blockIds.some((blockId) => !selectedBlockIds.includes(blockId))) agentFail("manuscript_scope_violation");
    }
    const proposalById = new Map(preview.proposedDocument.sections.flatMap((section) => section.blocks.map((block) => [block.id, { block, section }] as const))), selectedSet = new Set(selectedBlockIds), refs = [...base.references, ...preview.proposedDocument.references];
    const authorImpacts = directChoices.flatMap(choice => {
      if (choice.kind !== "results") return [];
      const state = preview.sourceChanges.find(change => this.choiceMatchesChange(choice, change));
      if (!state?.blocks.some(entry => selectedSet.has(entry.blockId) && entry.oldBlock.sourceBlockId === "results-table")) return [];
      const next = this.readResultsMaterial({ artifactId: String(choice.artifactId), revisionId: String(choice.revisionId) }).results.document.comparison;
      return next?.olsColumnChange ? [{ artifactId: String(choice.artifactId), revisionId: state.oldRevisionId, sourceId: next.oldSource.sourceId }] : [];
    });
    const updatedSections = base.sections.map((section) => ({ ...section, blocks: section.blocks.map((block) => {
      if (!selectedSet.has(block.id)) return calibrateOlsComparisonAuthorBlock(block, authorImpacts);
      const proposal = proposalById.get(block.id); if (!proposal) agentFail("relation_mismatch");
      const change = preview.sourceChanges.find((entry) => entry.blockIds.includes(block.id) && directChoices.some((choice) => this.choiceMatchesChange(choice, entry)));
      if (!change) agentFail("manuscript_scope_violation");
      if (change.kind === "figure" && proposal.block.kind === "figure") {
        const decision = captionChoices.find(choice => choice.blockId === block.id);
        const figureBlock = decision?.altText !== undefined ? { ...proposal.block, figureAltText: decision.altText } : proposal.block;
        if (decision?.resolution === "replace") {
          const suggestedCaption = change.blocks.find(item => item.blockId === block.id)?.newFigure?.caption;
          if (suggestedCaption === undefined) agentFail("relation_mismatch");
          const confirmedText = suggestedCaption.trim() && decision.altText !== undefined && !figureBlock.figureAuthorExplanation?.trim();
          return { ...figureBlock, figureCaption: suggestedCaption, updateStatus: confirmedText ? "current" as const : figureBlock.updateStatus };
        }
        return figureBlock;
      }
      if (change.kind === "reproduction") {
        const selected = directChoices.find((choice) => this.choiceMatchesChange(choice, change)) ?? agentFail("manuscript_scope_violation"), conflict = change.blocks.find((item) => item.blockId === block.id)?.reproductionConflict;
        if (!conflict) agentFail("relation_mismatch");
        return conflict.authorEdited && selected.conflictResolution === "keep" ? { ...proposal.block, text: block.text, basis: "author_claim" as const, bindingStatus: "needs_calibration" as const, updateStatus: "needs_calibration" as const, ...(block.editKind ? { editKind: block.editKind } : {}), ...(block.editOrigin ? { editOrigin: block.editOrigin } : {}) } : proposal.block;
      }
      if (change.kind === "results") {
        const selected = directChoices.find(choice => this.choiceMatchesChange(choice, change)) ?? agentFail("manuscript_scope_violation"), conflict = change.blocks.find(item => item.blockId === block.id)?.resultConflict;
        if (conflict?.authorEdited && block.sourceBlockId === descriptiveInterpretationId) {
          if (selected.conflictResolution === "keep") return { ...block, statementReview: undefined, updateStatus: "review_required" as const };
          return proposal.block;
        }
        if (conflict?.authorEdited && selected.conflictResolution === "replace") return this.resultReplacement(block, { artifactId: String(selected.artifactId), revisionId: String(selected.revisionId) }, "replace").block;
        if (conflict?.authorEdited && selected.conflictResolution === "keep") return { ...proposal.block, text: block.text, basis: "author_claim" as const, bindingStatus: "needs_calibration" as const, updateStatus: "needs_calibration" as const, ...(block.editKind ? { editKind: block.editKind } : {}), ...(block.editOrigin ? { editOrigin: block.editOrigin } : {}) };
      }
      if (change.kind === "literature" && block.kind === "literature" && block.sourceBlockId) {
        const selected = directChoices.find((choice) => this.choiceMatchesChange(choice, change)) ?? agentFail("manuscript_scope_violation");
        const replacement = this.literatureReplacement(base, section.id, block, { artifactId: String(selected.artifactId), revisionId: String(selected.revisionId) });
        refs.push(...replacement.references);
        return replacement.block;
      }
      return proposal.block;
    }) }));
    const updatedBlocks = new Map(updatedSections.flatMap(section => section.blocks.map(block => [block.id, block] as const)));
    const directChoiceAppliedToBlock = (choice: Record<string, unknown> & { kind: string }, change: { kind: string; sourceKey: string; oldRevisionId: string; newRevisionId: string }, blockId: string) => {
      const block = flatten(base).find((entry) => entry.block.id === blockId)?.block; if (!block) return false;
      if (choice.kind === "brief") return block.planRef?.kind === "brief" && block.planRef.versionId === change.oldRevisionId;
      if (choice.kind === "design") return block.planRef?.kind === "design" && block.planRef.candidateId === choice.candidateId && block.planRef.draftId === change.oldRevisionId;
      if (choice.kind === "literature") { const ref = block.literatureMaterialRef; return Boolean(ref && ref.artifactId === choice.artifactId && ref.revisionId === change.oldRevisionId); }
      if (choice.kind === "results") { const ref = block.resultMaterialRef; return Boolean(ref && ref.artifactId === choice.artifactId && ref.revisionId === change.oldRevisionId && updatedBlocks.get(blockId)?.resultMaterialRef?.revisionId === choice.revisionId); }
      if (choice.kind === "figure") return Boolean(block.figureRef && block.figureRef.artifactId === choice.artifactId && block.figureRef.revisionId === change.oldRevisionId);
      if (choice.kind === "reproduction") return block.reproductionReportId === change.oldRevisionId;
      if (choice.kind === "source") return [...block.sourceRefs, ...block.citations.map((citation) => citation.sourceRef)].some((ref) => ref.artifactId === choice.artifactId && ref.revisionId === change.oldRevisionId);
      return false;
    };
    const choiceForSelectedBlocks = (kind: string) => directChoices.find((choice) => choice.kind === kind && preview.sourceChanges.some((change) => this.choiceMatchesChange(choice, change) && selectedBlockIds.some((blockId) => directChoiceAppliedToBlock(choice, change, blockId)))),
      updatesBrief = choiceForSelectedBlocks("brief"), updatesDesign = choiceForSelectedBlocks("design"), updatesLiterature = choiceForSelectedBlocks("literature"), updatesResults = choiceForSelectedBlocks("results"), updatesReproduction = choiceForSelectedBlocks("reproduction"), updatedEvidence = uniq([...base.selection.revisionEvidence, ...selectedEvidence], (item) => `${item.artifactId}:${item.revisionId}`), selection: ManuscriptSelection = {
      ...base.selection,
      ...(updatesBrief ? { briefVersionId: String(updatesBrief.briefVersionId) } : {}),
      ...(updatesDesign ? { design: { candidateId: String(updatesDesign.candidateId), draftId: String(updatesDesign.draftId) } } : {}),
      ...(updatesLiterature ? { literature: { artifactId: String(updatesLiterature.artifactId), revisionId: String(updatesLiterature.revisionId) } } : {}),
      ...(updatesResults ? { results: { artifactId: String(updatesResults.artifactId), revisionId: String(updatesResults.revisionId) } } : {}),
      ...(updatesReproduction ? { reproductionReportId: String(updatesReproduction.reportId) } : {}),
      revisionEvidence: updatedEvidence,
    };
    const refsInBody = new Set(updatedSections.flatMap((section) => section.blocks.flatMap(citationReferenceIds))), references = uniq(refs.filter((reference) => refsInBody.has(reference.id)), (reference) => reference.id), affectedAbstractIds = new Set(preview.sourceChanges.filter((change) => ["figure", "results", "literature", "source", "brief", "design"].includes(change.kind)).flatMap((change) => change.blockIds)),
      sectionsWithSummaryReview = updatedSections.map((section) => section.kind === "abstract" ? { ...section, blocks: section.blocks.map((block) => affectedAbstractIds.has(block.id) && block.updateStatus !== "missing" ? { ...block, updateStatus: "review_required" as const } : block) } : section);
    const draftId = id("md_", { manuscriptId: base.manuscriptId, requestId: v.requestId }), document = parseManuscriptDocument({ ...base, authorEdit: undefined, selection, sections: sectionsWithSummaryReview, references, draftId, parentDraftId: base.draftId, previousDraftId: base.draftId, version: base.version + 1 }, this.projectId);
    this.validateDocumentEvidence(document);
    const intentSources = [baseRecord.candidate.id, ...(reproductionChoice ? [String(reproductionChoice.reportId)] : []), ...(resultConflictChoice ? [this.materials.read({ artifactId: String(resultConflictChoice.artifactId), revisionId: String(resultConflictChoice.revisionId) }).material.candidateId] : [])];
    const savedIntent = guardedChoice ? await this.materials.intake({ requestId: intentRequestId, name: reproductionChoice ? "稿件复现更新选择.json" : resultConflictChoice ? "稿件结果更新选择.json" : "稿件图注更新选择.json", mode: "text", text: intentText, derivedFromCandidateIds: uniq(intentSources, item => item) }) : null;
    const assertPreviewFresh = () => {
      if (!guardedChoice) agentFail("invalid_record");
      if (this.docs(base.manuscriptId).at(-1)?.document.draftId !== base.draftId) agentFail("manuscript_binding_changed");
      if (this.checkUpdates({ manuscriptId: v.manuscriptId, draftId: v.draftId, ...(reproductionChoice ? { reproductionReportId: reproductionChoice.reportId } : {}) }).previewHash !== v.previewHash) agentFail("source_changed");
    };
    if (savedIntent) assertPreviewFresh();
    await this.materials.intake({ requestId: `${requestPrefix}draft:${document.manuscriptId}:${document.draftId}`, name: "研究稿件.json", mode: "text", text: JSON.stringify(document), derivedFromCandidateIds: uniq([...this.documentCandidateDependencies(document, baseRecord.candidate.id), ...(savedIntent ? [savedIntent.id] : [])], (item) => item) }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, savedIntent ? assertPreviewFresh : undefined);
    return this.read({ manuscriptId: document.manuscriptId, draftId: document.draftId });
  }
}
