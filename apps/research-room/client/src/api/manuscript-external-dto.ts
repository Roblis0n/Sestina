import { decodeManuscriptRead, type ManuscriptAdoptionDto, type ManuscriptReadDto } from "./manuscript-dto.js";

export interface ExternalIssueDto { code: string; message: string; locator?: string | Record<string, unknown> }
export interface ExternalUnmappedDto { id: string; text: string; reason: string; locator?: string | Record<string, unknown> }
export interface ExternalMappingDto { unmappedId: string; sectionId: string; blockId: string }
export interface ExternalBaselineDto { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId: string; revisionDigest: string }
export interface ExternalSnapshotDto {
  candidateId: string; format: "markdown" | "docx"; name: string; createdAt: string; rawDigest: string; parserVersion: string;
  baseline: ExternalBaselineDto; authorMetadata: Record<string, unknown>;
  unmapped: ExternalUnmappedDto[]; unsupported: ExternalIssueDto[]; warnings: ExternalIssueDto[];
  savedDraftIds?: string[];
}
export type ExternalCandidateSummaryDto = { candidateId: string; name: string; format: "markdown" | "docx"; createdAt: string; rawDigest: string; baselineDraftId: string; available?: true } | { candidateId: string; available: false; reason: string };
export interface ExternalBlockDto {
  sectionId: string; blockId: string; kind: string; baseText: string; currentText: string; externalText: string;
  status: "unchanged" | "external_only" | "local_only" | "conflict" | "converged"; impacts: string[];
  baseFigureCaption?: string; currentFigureCaption?: string; externalFigureCaption?: string;
  baseFigureAuthorExplanation?: string; currentFigureAuthorExplanation?: string; externalFigureAuthorExplanation?: string;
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
function strings(value: Record<string, unknown>, fields: string[]) {
  if (fields.some(field => typeof value[field] !== "string")) fail();
}
function array(value: unknown, limit = 20000): unknown[] { if (!Array.isArray(value) || value.length > limit) return fail(); return value; }
function issues(value: unknown) { for (const raw of array(value)) { const item = record(raw); strings(item, ["code", "message"]); if (item.locator !== undefined && typeof item.locator !== "string") record(item.locator); } }
function unmapped(value: unknown) { const ids = new Set<string>(); for (const raw of array(value)) { const item = record(raw); strings(item, ["id", "text", "reason"]); if (ids.has(String(item.id))) fail(); ids.add(String(item.id)); } }
function digest(value: unknown) { if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail(); }
export function decodeExternalSnapshot(value: unknown): ExternalSnapshotDto {
  const v = record(value); strings(v, ["candidateId", "format", "name", "createdAt", "rawDigest", "parserVersion"]);
  if (!["markdown", "docx"].includes(String(v.format))) fail();
  digest(v.rawDigest); const baseline = record(v.baseline);
  strings(baseline, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId", "revisionDigest"]); digest(baseline.revisionDigest);
  record(v.authorMetadata); unmapped(v.unmapped); issues(v.unsupported); issues(v.warnings);
  if (v.savedDraftIds !== undefined && array(v.savedDraftIds).some(item => typeof item !== "string")) fail();
  return v as unknown as ExternalSnapshotDto;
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
  const v = record(value); decodeExternalSnapshot(v.snapshot); digest(v.previewHash);
  const head = record(v.head), adoption = record(head.adoption); strings(head, ["draftId"]); strings(adoption, ["artifactId", "revisionId", "receiptId", "reviewId", "revisionDigest"]); digest(adoption.revisionDigest);
  const ids = new Set<string>();
  for (const raw of array(v.blocks)) {
    const block = record(raw); strings(block, ["sectionId", "blockId", "kind", "baseText", "currentText", "externalText", "status"]);
    if (!["unchanged", "external_only", "local_only", "conflict", "converged"].includes(String(block.status)) || array(block.impacts).some(item => typeof item !== "string")) fail();
    for (const field of ["baseFigureCaption", "currentFigureCaption", "externalFigureCaption", "baseFigureAuthorExplanation", "currentFigureAuthorExplanation", "externalFigureAuthorExplanation"]) if (block[field] !== undefined && typeof block[field] !== "string") fail();
    const key = `${String(block.sectionId)}:${String(block.blockId)}`; if (ids.has(key)) fail(); ids.add(key);
  }
  unmapped(v.unmapped); issues(v.unsupported); issues(v.warnings);
  return v as unknown as ExternalComparisonDto;
}
export function decodeExternalSave(value: unknown): { changed: boolean; read: ManuscriptReadDto | null } {
  const v = record(value); if (typeof v.changed !== "boolean") fail();
  if (v.read !== null) decodeManuscriptRead(v.read);
  if (v.changed && v.read === null) fail();
  return v as unknown as { changed: boolean; read: ManuscriptReadDto | null };
}
