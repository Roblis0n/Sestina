import { decodeLocalJson } from "./kernel-dto.js";
import { decodeManuscriptBibliographyBinding, decodeManuscriptBibliographyProjection, type ManuscriptBibliographyBindingDto, type ManuscriptBibliographyProjectionDto } from "./manuscript-bibliography-dto.js";
import { decodeManuscriptBlock, decodeManuscriptDocument, type ManuscriptBlockDto, type ManuscriptDocumentDto } from "./manuscript-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";
import { evidenceFields } from "./literature-dto.js";
import type { AuthorField, AuthorFieldState } from "./author-matrix-dto.js";

export interface ManuscriptAuthorMatrixVersionDto { artifactId: string; revisionId: string; matrixId: string; title: string; current: boolean; available: boolean }
export interface ManuscriptAuthorExcerptDto {
  excerptKey: string; field: string; linkId: string; sourceKey: string; start: number; end: number; quote: string;
  sourceRef: MaterialSourceRefDto; locator: Record<string, unknown>; sourceName: string;
  relation: { part: string; providedCoverage: string; providedScope: string; reason: string };
  availability: string; gaps: string[];
  bibliography: { binding: ManuscriptBibliographyBindingDto; projection: ManuscriptBibliographyProjectionDto };
  dependencyCandidateIds: string[];
}
export interface ManuscriptAuthorEvidenceRowDto {
  rowId: string; entryId: string; fields: Record<AuthorField, string>; fieldStates: Record<AuthorField, AuthorFieldState>;
  note: string; interpretation: string; unverified: string[]; state: "current" | "needs_review" | "unavailable";
  rowDigest: string; excerpts: ManuscriptAuthorExcerptDto[];
}
export interface ManuscriptAuthorEvidenceChoicesDto {
  matrix: { artifactId: string; revisionId: string }; matrixId: string; receiptId: string; reviewId: string;
  newerRevisionId: string | null; rows: ManuscriptAuthorEvidenceRowDto[];
}
export interface ManuscriptAuthorEvidencePreviewDto {
  previewHash: string;
  changes: { blockId: string; oldBlock: ManuscriptBlockDto; newBlock: ManuscriptBlockDto }[];
  document: ManuscriptDocumentDto;
}
export interface ManuscriptAuthorEvidenceSelectionDto {
  blockId: string; matrix: { artifactId: string; revisionId: string }; rowId: string; excerptKeys: string[]; reason: string;
}

const fail = (): never => { throw Error("invalid_manuscript_author_evidence_projection"); };
function record(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) return fail(); return value as Record<string, unknown>; }
const text = (value: unknown): value is string => typeof value === "string";
const id = (value: unknown): value is string => text(value) && value.length > 0 && value.length <= 512;
const sha = (value: unknown): value is string => text(value) && /^[a-f0-9]{64}$/u.test(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(text);
function materialRef(value: unknown): MaterialSourceRefDto {
  const item = record(value); record(item.locator);
  if (item.schemaVersion !== "1.0.0" || !id(item.projectId) || !id(item.artifactId) || !id(item.revisionId) || !sha(item.digest) || !sha(item.originalDigest) || !id(item.fragmentId) || !Number.isSafeInteger(item.permissionVersion) || !["parsed", "partial"].includes(String(item.availability))) return fail();
  return item as unknown as MaterialSourceRefDto;
}
export function decodeManuscriptAuthorMatrixVersions(value: unknown): { versions: ManuscriptAuthorMatrixVersionDto[] } {
  decodeLocalJson(value); const result = record(value);
  if (!Array.isArray(result.versions) || result.versions.length > 4096) return fail();
  const versions = result.versions.map((raw) => {
    const item = record(raw);
    if (!id(item.artifactId) || !id(item.revisionId) || !id(item.matrixId) || !text(item.title) || typeof item.current !== "boolean" || typeof item.available !== "boolean") return fail();
    return item as unknown as ManuscriptAuthorMatrixVersionDto;
  });
  if (new Set(versions.map((version) => `${version.artifactId}\u001f${version.revisionId}`)).size !== versions.length) return fail();
  return { versions };
}
export function decodeManuscriptAuthorEvidenceChoices(value: unknown): ManuscriptAuthorEvidenceChoicesDto {
  decodeLocalJson(value, 0, 2_097_152); const result = record(value), matrix = record(result.matrix);
  if (!id(matrix.artifactId) || !id(matrix.revisionId) || !id(result.matrixId) || !id(result.receiptId) || !id(result.reviewId) || !(result.newerRevisionId === null || id(result.newerRevisionId)) || !Array.isArray(result.rows) || result.rows.length > 4096) return fail();
  const rows = result.rows.map((raw) => {
    const row = record(raw), fields = record(row.fields), states = record(row.fieldStates);
    if (!id(row.rowId) || !id(row.entryId) || !sha(row.rowDigest) || !text(row.note) || !text(row.interpretation) || !strings(row.unverified) || !["current", "needs_review", "unavailable"].includes(String(row.state)) || !Array.isArray(row.excerpts) || row.excerpts.length > 256) return fail();
    for (const field of evidenceFields) if (!text(fields[field]) || !["reported", "not_reported", "not_applicable", "pending"].includes(String(states[field]))) return fail();
    const excerpts = row.excerpts.map((rawExcerpt) => {
      const excerpt = record(rawExcerpt), relation = record(excerpt.relation), bibliography = record(excerpt.bibliography);
      record(excerpt.locator); const sourceRef = materialRef(excerpt.sourceRef);
      if (!sha(excerpt.excerptKey) || !id(excerpt.field) || !id(excerpt.linkId) || !id(excerpt.sourceKey) || !Number.isSafeInteger(excerpt.start) || !Number.isSafeInteger(excerpt.end) || Number(excerpt.start) < 0 || Number(excerpt.end) <= Number(excerpt.start) || !text(excerpt.quote) || excerpt.quote.length !== Number(excerpt.end) - Number(excerpt.start) || !text(excerpt.sourceName) || !text(relation.part) || !text(relation.providedCoverage) || !text(relation.providedScope) || !text(relation.reason) || !["parsed", "partial"].includes(String(excerpt.availability)) || !strings(excerpt.gaps) || !strings(excerpt.dependencyCandidateIds) || excerpt.dependencyCandidateIds.some((candidate) => !id(candidate))) return fail();
      let binding: ManuscriptBibliographyBindingDto, projection: ManuscriptBibliographyProjectionDto;
      try { binding = decodeManuscriptBibliographyBinding(bibliography.binding); projection = decodeManuscriptBibliographyProjection(bibliography.projection); } catch { return fail(); }
      if (binding.entryId !== row.entryId) return fail();
      return { ...excerpt, sourceRef, bibliography: { binding, projection } } as unknown as ManuscriptAuthorExcerptDto;
    });
    if (new Set(excerpts.map((excerpt) => excerpt.excerptKey)).size !== excerpts.length) return fail();
    return { ...row, excerpts } as unknown as ManuscriptAuthorEvidenceRowDto;
  });
  if (new Set(rows.map((row) => row.rowId)).size !== rows.length) return fail();
  return { ...result, rows } as unknown as ManuscriptAuthorEvidenceChoicesDto;
}
export function decodeManuscriptAuthorEvidencePreview(value: unknown): ManuscriptAuthorEvidencePreviewDto {
  decodeLocalJson(value, 0, 2_097_152); const result = record(value);
  if (!sha(result.previewHash) || !Array.isArray(result.changes) || result.changes.length > 1024) return fail();
  const document = decodeManuscriptDocument(result.document);
  const changes = result.changes.map((raw) => {
    const change = record(raw); if (!id(change.blockId)) return fail();
    const oldBlock = decodeManuscriptBlock(change.oldBlock), newBlock = decodeManuscriptBlock(change.newBlock);
    if (oldBlock.id !== change.blockId || newBlock.id !== change.blockId) return fail();
    return { blockId: change.blockId, oldBlock, newBlock };
  });
  if (new Set(changes.map((change) => change.blockId)).size !== changes.length) return fail();
  return { previewHash: result.previewHash, changes, document };
}
