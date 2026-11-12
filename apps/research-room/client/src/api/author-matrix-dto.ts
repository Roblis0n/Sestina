import { decodeLocalJson } from "./kernel-dto.js";
import { evidenceFields } from "./literature-dto.js";
import type { LiteratureEntryDto } from "./literature-dto.js";
import type { RegisterPreparationDto } from "./literature-register-dto.js";

export function authorMatrixErrorCode(error: unknown): string {
  const value = error && typeof error === "object" ? error as Record<string, unknown> : {};
  if (Array.isArray(value.reasons) && value.reasons.some((reason: unknown) => ["material_unavailable", "material_blob_missing", "material_blob_changed"].includes(String(reason)))) return "material_unavailable";
  const candidate = typeof value.code === "string" ? value.code : error instanceof Error ? error.message : "";
  return /^[a-z][a-z0-9_]{0,95}$/u.test(candidate) ? candidate : "operation_failed";
}
export function authorMatrixScopeLabel(value: string, en: boolean): string {
  const labels: Record<string, [string, string]> = {
    abstract: ["摘要", "Abstract"], full_text: ["正文", "Full text"], excerpt: ["节选或多个部分", "Excerpt or multiple parts"], appendix: ["附录", "Appendix"], other: ["其他部分", "Other part"],
    unknown: ["范围未知", "Scope unknown"], parsed: ["已解析", "Parsed"], partial: ["部分", "Partial"], complete: ["完整提供该部分", "This part supplied in full"],
    current: ["当前有效", "Current"], stale: ["需要复核", "Needs review"], needs_review: ["需要复核", "Needs review"], unavailable: ["不可用", "Unavailable"],
    no_material_provided: ["尚未提供材料", "No material supplied"], full_text_not_provided: ["未提供正文", "Full text not supplied"], full_text_partially_provided: ["正文仅提供节选", "Only an excerpt of the full text was supplied"], full_text_coverage_unknown: ["正文提供完整性未知", "Full-text completeness is unknown"],
  };
  return labels[value]?.[en ? 1 : 0] ?? value;
}

export type AuthorField = (typeof evidenceFields)[number];
export type AuthorFieldState = "reported" | "not_reported" | "not_applicable" | "pending";
export interface AuthorPreparationRefDto { id: string; revision: number; digest: string }
export type AuthorCitationDto = LiteratureEntryDto["citations"][number] & { linkId: string; field: AuthorField | "note" | "interpretation" | "excerpt" };
export interface AuthorMatrixRowDto {
  id: string; entryId: string; linkId: string; materialId: string; selected: boolean;
  sourcePreparation: AuthorPreparationRefDto;
  fields: Record<AuthorField, string>; fieldStates: Record<AuthorField, AuthorFieldState>;
  note: string; interpretation: string; citations: AuthorCitationDto[]; unverified: string[];
}
export interface AuthorMatrixDocumentDto {
  format: "sestina-author-evidence-matrix"; schemaVersion: "1.0.0"; sourceType: "local_author";
  matrixId: string; draftId: string | null; preparation: AuthorPreparationRefDto;
  question: string; extractionGoal: string; version: number; rows: AuthorMatrixRowDto[];
  preparations: { reference: AuthorPreparationRefDto; preparation: RegisterPreparationDto & { entryIds: string[] }; rules: { revision: number; question: string; rules: string }; entries: { entryId: string; projection: { title?: string | null; authors?: string[]; year?: number | null } | null }[] }[];
  coverage: { entryCount: number; evidenceCount: number; missing: { entryId: string; reason: string }[]; relations: RegisterPreparationDto["relations"]; materials: { artifactId: string; revisionId: string; name: string; providedScope: string; availability: string; gaps: string[]; suppliedCharacters: number; suppliedFragments: number; authorConfirmedRanges: { sourceKey: string; start: number; end: number }[]; modelReadRanges: { sourceKey: string; start: number; end: number }[] }[] };
}
export interface AuthorMatrixViewDto {
  document: AuthorMatrixDocumentDto; draftId: string | null; previewHash: string; markdown: string;
  dependencyStates: { artifactId?: string; revisionId?: string; rowId?: string; state: string; reason?: string }[];
  adopted: { artifactId: string; revisionId: string; current: boolean; receiptId?: string }[];
  materials: { artifactId: string; revisionId: string; name?: string | null; state?: string }[];
  relations: RegisterPreparationDto["relations"]; missing: { entryId: string; reason: string }[];
}
export interface AuthorMaterialDto {
  link: { id: string; entryId: string; artifactId: string; revisionId: string; part: string; providedCoverage: string };
  material: { artifactId: string; revisionId: string; name: string; availability: string; gaps: string[]; providedScope: string };
  relations: RegisterPreparationDto["relations"];
  fragments: { id: string; locator: Record<string, unknown> }[];
  fragment: null | { id: string; sourceRef: Record<string, unknown>; text: string };
}
function obj(v: unknown): Record<string, unknown> { if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("invalid_author_matrix_projection"); return v as Record<string, unknown>; }
function array(v: unknown): unknown[] { if (!Array.isArray(v)) throw Error("invalid_author_matrix_projection"); return v; }
function ref(v: unknown) { const r = obj(v); if (typeof r.id !== "string" || !Number.isSafeInteger(r.revision) || typeof r.digest !== "string" || !/^[a-f0-9]{64}$/u.test(r.digest)) throw Error("invalid_author_matrix_projection"); }
export function decodeAuthorMatrix(input: unknown): AuthorMatrixViewDto {
  decodeLocalJson(input); const v = obj(input), d = obj(v.document), c = obj(d.coverage);
  if (d.format !== "sestina-author-evidence-matrix" || d.schemaVersion !== "1.0.0" || d.sourceType !== "local_author" || "runId" in d || "candidateId" in d || typeof d.matrixId !== "string" || typeof d.question !== "string" || typeof d.extractionGoal !== "string" || !Number.isSafeInteger(d.version) || (v.draftId !== null && typeof v.draftId !== "string") || typeof v.previewHash !== "string" || typeof v.markdown !== "string") throw Error("invalid_author_matrix_projection");
  ref(d.preparation); array(d.preparations); array(v.adopted); array(v.dependencyStates); array(v.materials); array(v.relations); array(v.missing); array(c.materials); array(c.relations); array(c.missing);
  for (const raw of array(d.rows)) {
    const r = obj(raw), fields = obj(r.fields), states = obj(r.fieldStates); ref(r.sourcePreparation);
    if (typeof r.id !== "string" || typeof r.entryId !== "string" || typeof r.linkId !== "string" || typeof r.selected !== "boolean" || typeof r.note !== "string" || typeof r.interpretation !== "string") throw Error("invalid_author_matrix_projection");
    for (const field of evidenceFields) if (typeof fields[field] !== "string" || !["reported", "not_reported", "not_applicable", "pending"].includes(String(states[field]))) throw Error("invalid_author_matrix_projection");
    for (const raw of array(r.citations)) {
      const citation = obj(raw), source = obj(citation.sourceRef);
      if (typeof citation.quote !== "string" || !Number.isSafeInteger(citation.start) || !Number.isSafeInteger(citation.end) || Number(citation.start) < 0 || Number(citation.end) <= Number(citation.start) || typeof source.artifactId !== "string" || typeof source.revisionId !== "string" || typeof source.fragmentId !== "string" || typeof citation.linkId !== "string" || ![...evidenceFields, "note", "interpretation", "excerpt"].includes(String(citation.field))) throw Error("invalid_author_matrix_projection");
    }
  }
  return v as unknown as AuthorMatrixViewDto;
}
export function decodeAuthorMaterial(input: unknown): AuthorMaterialDto {
  decodeLocalJson(input); const v = obj(input), m = obj(v.material); obj(v.link); array(v.relations);
  if (typeof m.name !== "string" || typeof m.artifactId !== "string" || typeof m.revisionId !== "string" || typeof m.availability !== "string") throw Error("invalid_author_matrix_projection");
  for (const raw of array(v.fragments)) { const f = obj(raw); if (typeof f.id !== "string") throw Error("invalid_author_matrix_projection"); obj(f.locator); }
  if (v.fragment !== null) { const f = obj(v.fragment); if (typeof f.id !== "string" || typeof f.text !== "string") throw Error("invalid_author_matrix_projection"); obj(f.sourceRef); }
  return v as unknown as AuthorMaterialDto;
}
export function authorRowInput(row: AuthorMatrixRowDto) {
  return { id: row.id, entryId: row.entryId, linkId: row.linkId, sourcePreparation: row.sourcePreparation, selected: row.selected, fields: row.fields, fieldStates: row.fieldStates, note: row.note, interpretation: row.interpretation, citations: row.citations.map((c) => ({ linkId: c.linkId, fragmentId: c.sourceRef.fragmentId, start: c.start, end: c.end, quote: c.quote, field: c.field })), unverified: row.unverified };
}
