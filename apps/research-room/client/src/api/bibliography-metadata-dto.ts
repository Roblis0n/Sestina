import { decodeLocalJson } from "./kernel-dto.js";

export interface SavedMetadataResult {
  schemaVersion: "1.0.0";
  capability: "crossref" | "crossmark";
  status: "metadata_found" | "clue_found" | "no_record" | "query_failed";
  query: { kind: string; value: string };
  retrievedAt: string;
  responseDigest: string | null;
  totalRecords: number | null;
  returnedRecords: number;
  unprocessedRecords: number | null;
  failureCode: string | null;
  fullTextRead: false;
  clues: { noticeDoi: string; updatedDoi: string; type: string; label: string | null; relation: string }[];
  items: { doi: string; title: string[]; authors: { family: string | null; given: string | null }[]; publisher: string | null; type: string | null; containerTitle: string[]; publishedDateParts: number[][] | null }[];
}
export type MetadataSourceDto = { candidateId: string } | { artifactId: string; revisionId: string };
export type MetadataChoiceDto = { source: MetadataSourceDto; candidateId: string } & ({ state: "available"; result: SavedMetadataResult } | { state: "unavailable"; result: null });
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid_metadata_projection"); return value as Record<string, unknown>; }
function count(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
export function decodeSavedMetadataResult(input: unknown): SavedMetadataResult {
  decodeLocalJson(input);
  const v = object(input), query = object(v.query);
  if (v.schemaVersion !== "1.0.0" || !["crossref", "crossmark"].includes(String(v.capability)) || !["metadata_found", "clue_found", "no_record", "query_failed"].includes(String(v.status)) || typeof query.kind !== "string" || typeof query.value !== "string" || typeof v.retrievedAt !== "string" || v.fullTextRead !== false || !Array.isArray(v.items) || !Array.isArray(v.clues) || !count(v.returnedRecords) || v.returnedRecords !== v.items.length || !(v.totalRecords === null || count(v.totalRecords)) || !(v.unprocessedRecords === null || count(v.unprocessedRecords))) throw Error("invalid_metadata_projection");
  if (typeof v.totalRecords === "number" && (v.totalRecords < v.returnedRecords || v.unprocessedRecords !== v.totalRecords - v.returnedRecords)) throw Error("invalid_metadata_projection");
  for (const raw of v.items) {
    const item = object(raw);
    if (typeof item.doi !== "string" || !Array.isArray(item.title) || item.title.some((s) => typeof s !== "string") || !Array.isArray(item.authors) || !Array.isArray(item.containerTitle)) throw Error("invalid_metadata_projection");
    for (const rawName of item.authors) { const name = object(rawName); if (!(name.family === null || typeof name.family === "string") || !(name.given === null || typeof name.given === "string")) throw Error("invalid_metadata_projection"); }
  }
  return v as unknown as SavedMetadataResult;
}
export function decodeMetadataChoices(input: unknown): { queries: MetadataChoiceDto[]; total: number; offset: number; returned: number; nextOffset: number | null } {
  decodeLocalJson(input);
  const v = object(input);
  if (!Array.isArray(v.queries) || !count(v.total) || !count(v.offset) || !count(v.returned) || v.returned !== v.queries.length || v.offset + v.returned > v.total || !(v.nextOffset === null || count(v.nextOffset))) throw Error("invalid_metadata_projection");
  for (const raw of v.queries) {
    const value = object(raw), source = object(value.source);
    if (typeof value.candidateId !== "string" || !(typeof source.candidateId === "string" || (typeof source.artifactId === "string" && typeof source.revisionId === "string"))) throw Error("invalid_metadata_projection");
    if (value.state === "available") decodeSavedMetadataResult(value.result);
    else if (value.state !== "unavailable" || value.result !== null) throw Error("invalid_metadata_projection");
  }
  return v as unknown as { queries: MetadataChoiceDto[]; total: number; offset: number; returned: number; nextOffset: number | null };
}
