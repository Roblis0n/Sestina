import { decodeLocalJson } from "./kernel-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";

export interface BibliographyEntryDto {
  schemaVersion: "1.0.0";
  id: string;
  contentDigest: string;
  format: "bibtex" | "ris" | "csl-json";
  original: string;
  originalContext: string;
  citekey: string;
  entryType: string;
  fields: Record<string, unknown>;
  title: string | null;
  doi: string | null;
  version: string | null;
}

export interface BibliographyConflictDto {
  kind: "citekey_conflict" | "same_doi_distinct_record";
  key: string;
  entryIds: string[];
}

export interface ManuscriptBibliographyProjectionDto {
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

export interface ManuscriptBibliographyBindingDto {
  schemaVersion: "1.0.0";
  artifactId: string;
  revisionId: string;
  adoptionReceiptId: string;
  entryId: string;
  entryDigest: string;
  projectionVersion: "1.0.0";
  confirmationReason: string;
}

export interface ManuscriptBibliographyChoiceDto {
  artifactId: string;
  revisionId: string;
  title: string;
  receiptId: string;
  current: boolean;
  entries: { entry: BibliographyEntryDto; conflicts: BibliographyConflictDto[] }[];
}

export interface ManuscriptBibliographyChoicesDto {
  references: {
    referenceId: string;
    sourceRef: MaterialSourceRefDto;
    sourceName: string;
    current: { binding: ManuscriptBibliographyBindingDto; projection: ManuscriptBibliographyProjectionDto } | null;
  }[];
  bibliographies: ManuscriptBibliographyChoiceDto[];
}

export interface ManuscriptBibliographySelectionDto {
  referenceId: string;
  bibliographyArtifactId: string;
  bibliographyRevisionId: string;
  entryId: string;
  reason: string;
}

export interface ManuscriptBibliographyPreviewDto {
  manuscript: { manuscriptId: string; draftId: string };
  diff: {
    referenceId: string;
    sourceRef: MaterialSourceRefDto;
    before: { binding: ManuscriptBibliographyBindingDto; projection: ManuscriptBibliographyProjectionDto } | null;
    after: { binding: ManuscriptBibliographyBindingDto; projection: ManuscriptBibliographyProjectionDto };
    reason: string;
  }[];
  previewHash: string;
}

export interface ManuscriptBibliographyPreviewInputDto {
  manuscriptId: string;
  draftId: string;
  selections: ManuscriptBibliographySelectionDto[];
}

export interface ManuscriptBibliographySaveInputDto extends ManuscriptBibliographyPreviewInputDto {
  requestId: string;
  previewHash: string;
}

type RecordValue = Record<string, unknown>;
const fail = () => { throw Error("invalid_manuscript_bibliography_projection"); };
function record(value: unknown): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  return value as RecordValue;
}
const string = (value: unknown, maximum = 65_536): value is string => typeof value === "string" && value.length <= maximum;
const id = (value: unknown) => string(value, 512) && value.length > 0;
const digest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const format = (value: unknown): value is BibliographyEntryDto["format"] => value === "bibtex" || value === "ris" || value === "csl-json";
function jsonFields(value: unknown): Record<string, unknown> {
  const fields = record(value);
  if (Object.keys(fields).length > 256 || Object.keys(fields).some((key) => !string(key, 256))) fail();
  return fields;
}
function materialRef(value: unknown): MaterialSourceRefDto {
  const ref = record(value), locator = record(ref.locator);
  if (ref.schemaVersion !== "1.0.0" || !id(ref.projectId) || !id(ref.artifactId) || !id(ref.revisionId) || !digest(ref.digest) || !digest(ref.originalDigest) || !id(ref.fragmentId) || !Number.isSafeInteger(ref.permissionVersion) || !["parsed", "partial"].includes(String(ref.availability)) || Object.values(locator).some((part) => !(string(part, 8192) || typeof part === "number" && Number.isSafeInteger(part)))) fail();
  return ref as unknown as MaterialSourceRefDto;
}
function projection(value: unknown): ManuscriptBibliographyProjectionDto {
  const item = record(value), nullableStrings = ["date", "title", "doi", "containerTitle", "publisher", "volume", "issue", "page", "url"] as const;
  if (item.schemaVersion !== "1.0.0" || !format(item.format) || !string(item.citekey, 256) || !item.citekey.trim() || !string(item.entryType, 64) || !item.entryType.trim() || nullableStrings.some((key) => !(item[key] === null || string(item[key], key === "title" ? 2048 : 4096))) || !(item.year === null || Number.isSafeInteger(item.year) && Number(item.year) >= 1000 && Number(item.year) <= 9999) || !Array.isArray(item.authors) || item.authors.length > 128 || item.authors.some((author) => !string(author, 512)) || !Array.isArray(item.unsupportedFields) || item.unsupportedFields.length > 256 || item.unsupportedFields.some((field) => !string(field, 256) || !field.trim()) || new Set(item.unsupportedFields).size !== item.unsupportedFields.length) fail();
  return { ...item, rawFields: jsonFields(item.rawFields) } as unknown as ManuscriptBibliographyProjectionDto;
}
function binding(value: unknown): ManuscriptBibliographyBindingDto {
  const item = record(value);
  if (item.schemaVersion !== "1.0.0" || !id(item.artifactId) || !id(item.revisionId) || !id(item.adoptionReceiptId) || !string(item.entryId, 160) || !digest(item.entryDigest) || item.projectionVersion !== "1.0.0" || !string(item.confirmationReason, 2048) || !item.confirmationReason.trim()) fail();
  return item as unknown as ManuscriptBibliographyBindingDto;
}
export function decodeManuscriptBibliographyBinding(value: unknown): ManuscriptBibliographyBindingDto { return binding(value); }
export function decodeManuscriptBibliographyProjection(value: unknown): ManuscriptBibliographyProjectionDto { return projection(value); }
function boundProjection(value: unknown) {
  const item = record(value);
  return { binding: binding(item.binding), projection: projection(item.projection) };
}
function entry(value: unknown): BibliographyEntryDto {
  const item = record(value);
  if (item.schemaVersion !== "1.0.0" || !id(item.id) || !digest(item.contentDigest) || !format(item.format) || !string(item.original, 2_097_152) || !string(item.originalContext, 2_097_152) || !string(item.citekey, 256) || !item.citekey.trim() || !string(item.entryType, 64) || !item.entryType.trim() || !(item.title === null || string(item.title, 65_536)) || !(item.doi === null || string(item.doi, 512)) || !(item.version === null || string(item.version, 512))) fail();
  return { ...item, fields: jsonFields(item.fields) } as unknown as BibliographyEntryDto;
}
function conflict(value: unknown): BibliographyConflictDto {
  const item = record(value);
  if (!(item.kind === "citekey_conflict" || item.kind === "same_doi_distinct_record") || !id(item.key) || !Array.isArray(item.entryIds) || item.entryIds.length < 2 || item.entryIds.length > 5000 || item.entryIds.some((entryId) => !id(entryId)) || new Set(item.entryIds).size !== item.entryIds.length) fail();
  return item as unknown as BibliographyConflictDto;
}
export function decodeManuscriptBibliographyChoices(value: unknown): ManuscriptBibliographyChoicesDto {
  decodeLocalJson(value, 0, 2_097_152);
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 16_777_216) fail();
  const result = record(value);
  if (!Array.isArray(result.references) || result.references.length > 4096 || !Array.isArray(result.bibliographies) || result.bibliographies.length > 5000) fail();
  const rawReferences = result.references as unknown[], rawBibliographies = result.bibliographies as unknown[];
  const references = rawReferences.map((raw) => {
    const ref = record(raw);
    if (!id(ref.referenceId) || !string(ref.sourceName, 512) || !(ref.current === null || typeof ref.current === "object")) fail();
    return { referenceId: ref.referenceId as string, sourceRef: materialRef(ref.sourceRef), sourceName: ref.sourceName as string, current: ref.current === null ? null : boundProjection(ref.current) };
  });
  if (new Set(references.map((ref) => ref.referenceId)).size !== references.length) fail();
  const bibliographies = rawBibliographies.map((raw) => {
    const item = record(raw);
    if (!id(item.artifactId) || !id(item.revisionId) || !string(item.title, 8192) || !id(item.receiptId) || typeof item.current !== "boolean" || !Array.isArray(item.entries) || item.entries.length > 5000) fail();
    const rawEntries = item.entries as unknown[];
    const entries = rawEntries.map((row) => { const choice = record(row); if (!Array.isArray(choice.conflicts)) fail(); return { entry: entry(choice.entry), conflicts: (choice.conflicts as unknown[]).map(conflict) }; });
    if (new Set(entries.map((row) => row.entry.id)).size !== entries.length) fail();
    return { artifactId: item.artifactId as string, revisionId: item.revisionId as string, title: item.title as string, receiptId: item.receiptId as string, current: item.current as boolean, entries };
  });
  if (new Set(bibliographies.map(({ artifactId, revisionId }) => `${artifactId}\u001f${revisionId}`)).size !== bibliographies.length) fail();
  return { references, bibliographies };
}
export function decodeManuscriptBibliographyPreview(value: unknown): ManuscriptBibliographyPreviewDto {
  decodeLocalJson(value, 0, 2_097_152);
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 16_777_216) fail();
  const item = record(value), manuscript = record(item.manuscript);
  if (!id(manuscript.manuscriptId) || !id(manuscript.draftId) || !digest(item.previewHash) || !Array.isArray(item.diff) || item.diff.length > 4096) fail();
  const diff = (item.diff as unknown[]).map((raw) => {
    const row = record(raw);
    if (!id(row.referenceId) || !string(row.reason, 4096) || !(row.before === null || typeof row.before === "object")) fail();
    return { referenceId: row.referenceId as string, sourceRef: materialRef(row.sourceRef), before: row.before === null ? null : boundProjection(row.before), after: boundProjection(row.after), reason: row.reason as string };
  });
  if (new Set(diff.map(({ referenceId }) => referenceId)).size !== diff.length) fail();
  return { manuscript: { manuscriptId: manuscript.manuscriptId as string, draftId: manuscript.draftId as string }, diff, previewHash: item.previewHash as string };
}
export function decodeManuscriptBibliographySelection(value: unknown): ManuscriptBibliographySelectionDto {
  const item = record(value);
  if (!id(item.referenceId) || !id(item.bibliographyArtifactId) || !id(item.bibliographyRevisionId) || !string(item.entryId, 160) || !string(item.reason, 2048) || !item.reason.trim()) fail();
  return item as unknown as ManuscriptBibliographySelectionDto;
}
