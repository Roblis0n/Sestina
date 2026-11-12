import { agentFail } from "./agent.js";
import { KernelFault, kernelBytesHash, kernelHash, kernelRecord } from "./records.js";
import { importBibliography, normalizeBibliographyDoi } from "./bibliography.js";

const ORIGIN = "https://api.crossref.org" as const;
export type BibliographyMetadataCapability = "crossref" | "crossmark";
export interface BibliographyMetadataQuery {
  kind: "doi" | "title";
  value: string;
}
export interface BibliographyMetadataPrepared {
  schemaVersion: "1.0.0";
  capability: BibliographyMetadataCapability;
  recipient: "https://api.crossref.org";
  query: BibliographyMetadataQuery;
  url: string;
  queryDigest: string;
  maximumRecords: number;
}
export interface BibliographyMetadataRequest {
  enabled?: boolean;
  capability: BibliographyMetadataCapability;
  query: BibliographyMetadataQuery;
  authorization?: {
    confirmed: boolean;
    recipient: string;
    purpose: string;
    queryDigest: string;
  };
  timeoutMs?: number;
}
export interface BibliographyMetadataItem {
  doi: string;
  title: string[];
  authors: { family: string | null; given: string | null }[];
  publisher: string | null;
  type: string | null;
  containerTitle: string[];
  publishedDateParts: number[][] | null;
}
export interface BibliographyUpdateClue {
  noticeDoi: string;
  updatedDoi: string;
  type: string;
  label: string | null;
  relation: "update-to";
}
export interface BibliographyMetadataResult {
  schemaVersion: "1.0.0";
  capability: BibliographyMetadataCapability;
  status: "metadata_found" | "clue_found" | "no_record" | "query_failed";
  retrievedAt: string;
  query: BibliographyMetadataQuery;
  queryDigest: string;
  recipient: "https://api.crossref.org";
  items: BibliographyMetadataItem[];
  clues: BibliographyUpdateClue[];
  totalRecords: number | null;
  returnedRecords: number;
  unprocessedRecords: number | null;
  absenceDoesNotProveNoCorrection: true;
  fullTextRead: false;
  failureCode:
    | "timeout"
    | "network_error"
    | "http_error"
    | "invalid_response"
    | "response_too_large"
    | null;
  responseDigest: string | null;
}
/** Fixed-route metadata requests only; callers must obtain trusted user confirmation of this exact digest. */
export function prepareBibliographyMetadataQuery(
  capability: BibliographyMetadataCapability,
  input: BibliographyMetadataQuery,
): BibliographyMetadataPrepared {
  if (!["crossref", "crossmark"].includes(capability))
    agentFail("invalid_record");
  const value = kernelRecord(input, ["kind", "value"]);
  if (
    (value.kind !== "doi" && value.kind !== "title") ||
    typeof value.value !== "string" ||
    !value.value.trim() ||
    value.value.length > 512 ||
    Array.from(value.value).some(
      (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
    )
  )
    agentFail("invalid_record");
  if (capability === "crossmark" && value.kind !== "doi")
    agentFail("permission_denied");
  const query: BibliographyMetadataQuery = {
    kind: value.kind,
    value:
      value.kind === "doi"
        ? (normalizeBibliographyDoi(value.value) ?? "")
        : value.value.trim(),
  };
  // Filter grammar uses commas and colons. Do not reinterpret percent escapes or accept an additional filter.
  if (query.kind === "doi" && /[%?,]/u.test(query.value))
    agentFail("invalid_record");
  let url: string;
  const maximumRecords =
    query.kind === "doi" && capability === "crossref"
      ? 1
      : capability === "crossmark"
        ? 20
        : 5;
  if (capability === "crossmark")
    url = `${ORIGIN}/works?${new URLSearchParams({ filter: `updates:${query.value}`, rows: "20" }).toString()}`;
  else if (query.kind === "doi")
    url = `${ORIGIN}/works/${encodeURIComponent(query.value)}`;
  else
    url = `${ORIGIN}/works?${new URLSearchParams({ "query.title": query.value, rows: "5" }).toString()}`;
  return {
    schemaVersion: "1.0.0",
    capability,
    recipient: ORIGIN,
    query,
    url,
    maximumRecords,
    queryDigest: kernelHash({
      capability,
      recipient: ORIGIN,
      query,
      url,
      method: "GET",
      maximumRecords,
    }),
  };
}

function invalid(): never { throw new KernelFault("invalid_record"); }
function metadataText(value: unknown, maximum = 4096): value is string | null {
  return value === null || (typeof value === "string" && value.length <= maximum &&
    !Array.from(value).some(c => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0))));
}
function metadataItem(input: unknown): BibliographyMetadataItem {
  const v = kernelRecord(input, ["doi", "title", "authors", "publisher", "type", "containerTitle", "publishedDateParts"]);
  if (typeof v.doi !== "string" || normalizeBibliographyDoi(v.doi) !== v.doi ||
      !Array.isArray(v.title) || v.title.length > 32 || v.title.some(value => !metadataText(value) || value === null) ||
      !Array.isArray(v.containerTitle) || v.containerTitle.length > 32 || v.containerTitle.some(value => !metadataText(value) || value === null) ||
      !Array.isArray(v.authors) || v.authors.length > 1000 || !metadataText(v.publisher) || !metadataText(v.type)) invalid();
  for (const value of v.authors) {
    const author = kernelRecord(value, ["family", "given"]);
    if (!metadataText(author.family) || !metadataText(author.given)) invalid();
  }
  if (v.publishedDateParts !== null && (!Array.isArray(v.publishedDateParts) || v.publishedDateParts.length > 2 ||
      v.publishedDateParts.some(row => !Array.isArray(row) || row.length < 1 || row.length > 3 ||
        row.some(value => !Number.isSafeInteger(value))))) invalid();
  return v as unknown as BibliographyMetadataItem;
}
export function parseSavedBibliographyMetadataResult(input: unknown): BibliographyMetadataResult {
  const v = kernelRecord(input, ["schemaVersion", "capability", "status", "retrievedAt", "query", "queryDigest", "recipient", "items", "clues", "totalRecords", "returnedRecords", "unprocessedRecords", "absenceDoesNotProveNoCorrection", "fullTextRead", "failureCode", "responseDigest"]);
  if (v.schemaVersion !== "1.0.0" || (v.capability !== "crossref" && v.capability !== "crossmark")) invalid();
  const prepared = prepareBibliographyMetadataQuery(v.capability, v.query as never);
  if (v.recipient !== prepared.recipient || v.queryDigest !== prepared.queryDigest || kernelHash(v.query) !== kernelHash(prepared.query) ||
      typeof v.retrievedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(v.retrievedAt) ||
      !Number.isFinite(Date.parse(v.retrievedAt)) || v.absenceDoesNotProveNoCorrection !== true || v.fullTextRead !== false ||
      !Array.isArray(v.items) || v.items.length > prepared.maximumRecords || !Array.isArray(v.clues) || v.clues.length > prepared.maximumRecords * 256 ||
      !Number.isSafeInteger(v.returnedRecords) || v.returnedRecords !== v.items.length) invalid();
  const items = v.items.map(metadataItem);
  for (const value of v.clues) {
    const clue = kernelRecord(value, ["noticeDoi", "updatedDoi", "type", "label", "relation"]);
    if (typeof clue.noticeDoi !== "string" || normalizeBibliographyDoi(clue.noticeDoi) !== clue.noticeDoi ||
        typeof clue.updatedDoi !== "string" || normalizeBibliographyDoi(clue.updatedDoi) !== clue.updatedDoi ||
        !metadataText(clue.type, 128) || clue.type === null || !metadataText(clue.label, 512) || clue.relation !== "update-to" ||
        !items.some(item => item.doi === clue.noticeDoi) || (v.capability === "crossmark" && clue.updatedDoi !== prepared.query.value)) invalid();
  }
  const validDigest = typeof v.responseDigest === "string" && /^[a-f0-9]{64}$/u.test(v.responseDigest);
  if (v.status === "query_failed") {
    if (v.totalRecords !== null || v.unprocessedRecords !== null || items.length !== 0 || v.clues.length !== 0 ||
        v.responseDigest !== null || !["timeout", "network_error", "http_error", "invalid_response", "response_too_large"].includes(String(v.failureCode))) invalid();
  } else {
    if (!["metadata_found", "clue_found", "no_record"].includes(String(v.status)) || v.failureCode !== null ||
        !Number.isSafeInteger(v.totalRecords) || Number(v.totalRecords) < items.length ||
        v.unprocessedRecords !== Number(v.totalRecords) - items.length ||
        (v.status === "no_record" && (items.length !== 0 || v.clues.length !== 0)) ||
        (v.status === "metadata_found" && (items.length === 0 || v.clues.length !== 0)) ||
        (v.status === "clue_found" && (items.length === 0 || v.clues.length === 0)) ||
        (!validDigest && !(v.status === "no_record" && v.responseDigest === null && prepared.query.kind === "doi" && v.capability === "crossref"))) invalid();
    if (prepared.query.kind === "doi" && v.capability === "crossref" && items.length &&
        (items.length !== 1 || items[0]?.doi !== prepared.query.value || v.totalRecords !== 1)) invalid();
  }
  return v as unknown as BibliographyMetadataResult;
}


const CSL_TYPES: Readonly<Record<string, string>> = Object.freeze({
  "journal-article": "article-journal", "book-chapter": "chapter", book: "book",
  "proceedings-article": "paper-conference", dissertation: "thesis", report: "report", dataset: "dataset",
});
export function convertBibliographyMetadataItem(item: BibliographyMetadataItem, index: number) {
  // Hash the JSON bytes of the saved normalized item; unlike DOI, this changes when any saved field changes.
  const itemDigest = kernelBytesHash(JSON.stringify(item)),
    sourceType = item.type?.trim() ? item.type.trim() : null,
    mappedType = sourceType && Object.hasOwn(CSL_TYPES, sourceType) ? CSL_TYPES[sourceType] : undefined,
    typeMapping = mappedType ? "mapped" : sourceType ? "generic_unmapped" : "generic_missing",
    csl: Record<string, unknown> = { id: `crossref_${itemDigest}`, type: mappedType ?? "document", DOI: item.doi };
  const titleIndex = item.title.findIndex(value => value.trim().length > 0),
    containerIndex = item.containerTitle.findIndex(value => value.trim().length > 0);
  if (titleIndex >= 0) csl.title = item.title[titleIndex];
  if (containerIndex >= 0) csl["container-title"] = item.containerTitle[containerIndex];
  if (item.publisher?.trim()) csl.publisher = item.publisher;
  const authors = item.authors.flatMap(name => {
    const result: Record<string, string> = {};
    if (name.family?.trim()) result.family = name.family;
    if (name.given?.trim()) result.given = name.given;
    return Object.keys(result).length ? [result] : [];
  });
  if (authors.length) csl.author = authors;
  if (item.publishedDateParts?.length) csl.issued = { "date-parts": item.publishedDateParts };
  const entry = importBibliography("csl-json", JSON.stringify([csl])).entries[0];
  if (!entry) invalid();
  return {
    index, item, itemDigest, entryId: entry.id, entryDigest: entry.contentDigest, entry,
    conversion: { sourceType, typeMapping, syntheticCitationKey: true, titleIndex: titleIndex < 0 ? null : titleIndex,
      containerTitleIndex: containerIndex < 0 ? null : containerIndex,
      omittedAlternativeTitles: Math.max(0, item.title.length - (titleIndex < 0 ? 0 : 1)),
      omittedAlternativeContainerTitles: Math.max(0, item.containerTitle.length - (containerIndex < 0 ? 0 : 1)),
      omittedNamelessAuthors: item.authors.length - authors.length,
      emptyIssuedOmitted: Array.isArray(item.publishedDateParts) && item.publishedDateParts.length === 0 },
  };
}
