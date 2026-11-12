import { decodeLocalJson } from "./kernel-dto.js";
import type { AgentScopeDto } from "./agent-dto.js";
import type { WorkflowInputDto } from "./workflow-dto.js";

export interface RegisterDecisionDto {
  revision: number;
  decision: "include" | "exclude" | "pending" | "withdraw";
  reason: string;
  scope: "metadata" | "abstract" | "full_text" | "other";
  rulesRevision: number;
}
export interface RegisterEntryDto {
  id: string;
  entry: null | { id: string; contentDigest: string; citekey: string; title: string | null; doi: string | null; version: string | null };
  projection: null | { title: string | null; authors: string[]; year: number | null };
  sources: { artifactId: string; revisionId: string; receiptId: string; candidateId?: string; batchDigest?: string; entryId: string; entryDigest: string; state: string; queryProvenance?: { query: { kind: string; value: string }; retrievedAt: string; responseDigest: string | null; totalRecords: number | null; returnedRecords: number; unprocessedRecords: number | null; resultIndex: number; itemDigest: string; item: unknown; conversion: unknown; clues: unknown[]; state: string }[] }[];
  conflicts: { kind: string; entryId: string }[];
  decision: RegisterDecisionDto | null;
  history: RegisterDecisionDto[];
  needsReview: boolean;
  links: { id: string; artifactId: string; revisionId: string; part: string; providedCoverage: "complete" | "partial" | "unknown"; reason: string; originalDigest: string; parsedDigest: string; availability: string; gaps: string[]; readState: string; state: string }[];
  linkHistory?: { revision: number; action: "link" | "unlink"; linkId: string; reason: string }[];
  materialStatus: string;
}
export interface RegisterPreparationDto {
  id: string;
  revision: number;
  question: string;
  extractionGoal: string;
  workflow: WorkflowInputDto;
  materials: AgentScopeDto["materials"];
  relations: { entryId: string; linkId: string; artifactId: string; revisionId: string; part: string; providedCoverage: "complete" | "partial" | "unknown" }[];
  missing: { entryId: string; reason: string }[];
  entrySummaries?: { entryId: string; title: string | null; materialStatus: string }[];
  materialSummaries?: { artifactId: string; revisionId: string; name: string | null; availability: string | null; gaps: string[]; state: string }[];
  state: "current" | "stale";
}
export interface LiteratureRegisterDto {
  revision: number;
  total: number;
  unprocessed: number;
  offset: number;
  limit: number;
  rules: null | { revision: number; question: string; rules: string };
  rulesHistory?: { revision: number; question: string; rules: string }[];
  entries: RegisterEntryDto[];
  preparations: RegisterPreparationDto[];
}
export interface RegisterSourcesDto {
  bibliographies: { artifactId: string; revisionId: string; title: string; entryCount: number }[];
  materials: { artifactId: string; revisionId: string; name: string; availability: string; gaps: string[] }[];
}
function obj(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid_register_projection");
  return value as Record<string, unknown>;
}
function str(value: unknown): value is string { return typeof value === "string" && Boolean(value); }
function number(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
function list(value: unknown): unknown[] { if (!Array.isArray(value)) throw Error("invalid_register_projection"); return value; }

export function decodeRegisterExportReply(input: unknown): "cancelled" | "exported" {
  const value = obj(input);
  if (value.cancelled === true) return "cancelled";
  if (value.cancelled === false && value.exported === true) return "exported";
  throw Error("invalid_register_export");
}

export function decodeLiteratureRegister(input: unknown): LiteratureRegisterDto {
  decodeLocalJson(input);
  const v = obj(input), rows = list(v.entries), preparations = list(v.preparations);
  if (!number(v.revision) || !number(v.total) || !number(v.unprocessed) || !number(v.offset) || !number(v.limit) || v.limit < 1 || rows.length > v.limit || v.unprocessed > v.total || v.offset + rows.length > v.total) throw Error("invalid_register_projection");
  if (v.rules !== null) {
    const r = obj(v.rules);
    if (!number(r.revision) || typeof r.question !== "string" || typeof r.rules !== "string") throw Error("invalid_register_projection");
  }
  for (const value of rows) {
    const row = obj(value);
    if (!str(row.id) || (row.entry === null) !== (row.projection === null)) throw Error("invalid_register_projection");
    if (row.entry !== null) {
      const entry = obj(row.entry), projection = obj(row.projection);
      if (!str(entry.id) || !str(entry.contentDigest) || !str(entry.citekey) || !Array.isArray(projection.authors) || projection.authors.some((name) => typeof name !== "string")) throw Error("invalid_register_projection");
    }
    for (const value of list(row.sources)) {
      const source = obj(value);
      if (!str(source.artifactId) || !str(source.revisionId) || !str(source.entryId) || !str(source.entryDigest) || !str(source.state)) throw Error("invalid_register_projection");
    }
    for (const value of list(row.links)) {
      const link = obj(value);
      if (!str(link.id) || !str(link.artifactId) || !str(link.revisionId) || !str(link.part) || !["complete", "partial", "unknown"].includes(String(link.providedCoverage)) || !str(link.state) || !Array.isArray(link.gaps)) throw Error("invalid_register_projection");
    }
    list(row.history); list(row.conflicts);
    if (typeof row.needsReview !== "boolean" || !str(row.materialStatus)) throw Error("invalid_register_projection");
  }
  for (const value of preparations) {
    const preparation = obj(value);
    if (!str(preparation.id) || !["current", "stale"].includes(String(preparation.state)) || !Array.isArray(preparation.materials) || !Array.isArray(preparation.relations) || !Array.isArray(preparation.missing)) throw Error("invalid_register_projection");
    obj(preparation.workflow);
  }
  return v as unknown as LiteratureRegisterDto;
}
export function decodeRegisterSources(input: unknown): RegisterSourcesDto {
  decodeLocalJson(input);
  const v = obj(input);
  for (const value of list(v.bibliographies)) {
    const source = obj(value);
    if (!str(source.artifactId) || !str(source.revisionId) || typeof source.title !== "string" || !number(source.entryCount)) throw Error("invalid_register_projection");
  }
  for (const value of list(v.materials)) {
    const source = obj(value);
    if (!str(source.artifactId) || !str(source.revisionId) || typeof source.name !== "string" || typeof source.availability !== "string" || !Array.isArray(source.gaps)) throw Error("invalid_register_projection");
  }
  return v as unknown as RegisterSourcesDto;
}
