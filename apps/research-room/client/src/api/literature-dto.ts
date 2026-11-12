import { decodeLocalJson } from "./kernel-dto.js";
import type { AgentScopeDto } from "./agent-dto.js";
import type { WorkflowInputDto, ClaimMappingDto } from "./workflow-dto.js";

export const evidenceFields = [
  "concept",
  "context",
  "method",
  "finding",
  "limitations",
] as const;
export interface LiteratureEntryDto {
  id: string;
  materialId: string;
  selected: boolean;
  note: string;
  fields: Record<(typeof evidenceFields)[number], string>;
  modelFields: Record<(typeof evidenceFields)[number], string>;
  text: string;
  modelText: string;
  basis: string;
  entryIds: string[];
  citations: {
    sourceKey: string;
    start: number;
    end: number;
    quote: string;
    locator: Record<string, unknown>;
    sourceRef: { artifactId: string; revisionId: string; fragmentId: string };
  }[];
  unverified: string[];
}
export interface LiteratureViewDto {
  kind: "evidence_matrix" | "literature_draft";
  runId: string;
  candidateId: string;
  draftId: string | null;
  previewHash: string;
  version: number;
  question: string;
  section: string;
  rows: LiteratureEntryDto[];
  markdown: string;
  mappings: ClaimMappingDto[];
  coverage: {
    materialCount: number;
    evidenceCount: number;
    unread: number;
    partial: number;
    materials: {
      artifactId: string;
      revisionId: string;
      name: string;
      providedScope: string;
      readState: string;
      readCharacters: number;
      suppliedCharacters: number;
      gaps: string[];
    }[];
  };
  dependencyStates: {
    artifactId: string;
    revisionId: string;
    state: string;
    currentRevisionId: string | null;
  }[];
  adopted: { artifactId: string; revisionId: string; current: boolean }[];
}
export interface LiteratureInputDto {
  workflow: WorkflowInputDto;
  materials: AgentScopeDto["materials"];
  question?: string;
}
export type MatrixSelectionRowDto = Pick<LiteratureEntryDto, "id" | "materialId" | "fields" | "note" | "citations" | "unverified"> & { entryId?: string; interpretation?: string; fieldStates?: Record<string, string> };
export function decodeMatrixSelection(input: unknown): { sourceType: "model_run" | "local_author"; document: { rows: MatrixSelectionRowDto[]; question: string } } {
  decodeLocalJson(input);
  const record = (value: unknown): Record<string, unknown> => { if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid_matrix_selection"); return value as Record<string, unknown>; };
  const value = record(input), document = record(value.document);
  if (!["model_run", "local_author"].includes(String(value.sourceType)) || !Array.isArray(document.rows) || typeof document.question !== "string") throw Error("invalid_matrix_selection");
  for (const raw of document.rows) {
    const row = record(raw), fields = record(row.fields);
    if (typeof row.id !== "string" || evidenceFields.some((field) => typeof fields[field] !== "string") || !Array.isArray(row.citations) || typeof row.note !== "string" || (value.sourceType === "local_author" && (typeof row.entryId !== "string" || typeof row.interpretation !== "string" || !row.fieldStates))) throw Error("invalid_matrix_selection");
  }
  return value as { sourceType: "model_run" | "local_author"; document: { rows: MatrixSelectionRowDto[]; question: string } };
}
export function decodeLiterature(input: unknown): LiteratureViewDto {
  decodeLocalJson(input);
  const record = (v: unknown): Record<string, unknown> => {
    if (!v || typeof v !== "object" || Array.isArray(v))
      throw Error("invalid_literature_projection");
    return v as Record<string, unknown>;
  };
  const v = record(input),
    coverage = record(v.coverage);
  if (
    !["evidence_matrix", "literature_draft"].includes(String(v.kind)) ||
    !Array.isArray(v.rows) ||
    !Array.isArray(coverage.materials) ||
    !Array.isArray(v.dependencyStates) ||
    typeof v.previewHash !== "string" ||
    typeof v.markdown !== "string"
  )
    throw Error("invalid_literature_projection");
  for (const raw of v.rows) {
    const r = record(raw);
    record(r.fields);
    if (
      typeof r.id !== "string" ||
      !Array.isArray(r.citations) ||
      typeof r.selected !== "boolean" ||
      typeof r.text !== "string"
    )
      throw Error("invalid_literature_projection");
  }
  return v as unknown as LiteratureViewDto;
}
