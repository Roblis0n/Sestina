import { decodeLocalJson } from "./kernel-dto.js";
import { decodeFigureAnalysisRef } from "./manuscript-dto.js";
import type { ResultsSourceRefDto } from "./results-dto.js";

export interface MappingVersionDto { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId: string }
export interface MappingReferenceDto { artifactId: string; revisionId: string; version: number; record: number | null }
export interface ManuscriptMappingBasisDto {
  version: MappingVersionDto;
  sectionId: string;
  blockId: string;
  mapping: { key: string; before: string | null; after: string | null; oldReference: MappingReferenceDto; newReference: MappingReferenceDto };
  observation: { artifactId: string; revisionId: string; record: number; csvLine: number | null; value: number | null;
    group: string | null; status: "included" | "missing_value" | "duplicate"; referenceRecord: number | null };
  oldSourceRef: ResultsSourceRefDto;
  newSourceRef: ResultsSourceRefDto;
}
export interface ManuscriptMappingBasisReadDto {
  version: MappingVersionDto;
  sectionId: string;
  blockId: string;
  oldSourceRef: ResultsSourceRefDto;
  newSourceRef: ResultsSourceRefDto;
  changes: (ManuscriptMappingBasisDto["mapping"] & { observations: ManuscriptMappingBasisDto[] })[];
}

function invalid(): never { throw Error("invalid_manuscript_mapping_basis"); }
function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid();
  return input as Record<string, unknown>;
}
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 4096;
const nullableText = (value: unknown) => value === null || typeof value === "string" && value.length <= 4096;
const positive = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
const nullablePositive = (value: unknown) => value === null || positive(value);
function version(input: unknown) {
  const v = record(input);
  if (![v.manuscriptId, v.draftId, v.artifactId, v.revisionId, v.receiptId].every(text)) invalid();
}
function reference(input: unknown) {
  const v = record(input);
  if (![v.artifactId, v.revisionId].every(text) || !positive(v.version) || !nullablePositive(v.record)) invalid();
}
function mapping(input: unknown) {
  const v = record(input);
  if (!text(v.key) || !nullableText(v.before) || !nullableText(v.after) || v.before === v.after) invalid();
  reference(v.oldReference); reference(v.newReference);
}
export function decodeManuscriptMappingBasis(input: unknown): ManuscriptMappingBasisDto {
  const v = record(decodeLocalJson(input));
  version(v.version);
  if (![v.sectionId, v.blockId].every(text)) invalid();
  mapping(v.mapping);
  const observation = record(v.observation), newReference = record(record(v.mapping).newReference);
  if (![observation.artifactId, observation.revisionId].every(text) || !positive(observation.record) ||
      !nullablePositive(observation.csvLine) || !nullablePositive(observation.referenceRecord) ||
      !(observation.value === null || typeof observation.value === "number" && Number.isFinite(observation.value)) ||
      !nullableText(observation.group) || !["included", "missing_value", "duplicate"].includes(String(observation.status)) ||
      observation.referenceRecord !== newReference.record ||
      (observation.status === "included") !== (observation.value !== null && observation.status !== "duplicate")) invalid();
  decodeFigureAnalysisRef(v.oldSourceRef); decodeFigureAnalysisRef(v.newSourceRef);
  return v as unknown as ManuscriptMappingBasisDto;
}
export function decodeManuscriptMappingBasisRead(input: unknown): ManuscriptMappingBasisReadDto {
  const v = record(decodeLocalJson(input));
  version(v.version);
  if (![v.sectionId, v.blockId].every(text) || !Array.isArray(v.changes)) invalid();
  decodeFigureAnalysisRef(v.oldSourceRef); decodeFigureAnalysisRef(v.newSourceRef);
  for (const raw of v.changes) {
    const change = record(raw);
    mapping(change);
    if (!Array.isArray(change.observations)) invalid();
    for (const entry of change.observations) {
      const basis = decodeManuscriptMappingBasis(entry);
      if (JSON.stringify(basis.version) !== JSON.stringify(v.version) || basis.sectionId !== v.sectionId || basis.blockId !== v.blockId ||
          JSON.stringify(basis.oldSourceRef) !== JSON.stringify(v.oldSourceRef) || JSON.stringify(basis.newSourceRef) !== JSON.stringify(v.newSourceRef) ||
          JSON.stringify(basis.mapping) !== JSON.stringify({ key: change.key, before: change.before, after: change.after, oldReference: change.oldReference, newReference: change.newReference })) invalid();
    }
  }
  return v as unknown as ManuscriptMappingBasisReadDto;
}
