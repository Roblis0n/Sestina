import {
  agentFail,
  kernelHash,
  kernelRecord,
  normalizeBibliographyDoi,
} from "@sestina/core";
import type { ReadableStream } from "node:stream/web";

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
export interface BibliographyMetadataDependencies {
  fetch?: typeof globalThis.fetch;
  now?: () => string;
}
const ORIGIN = "https://api.crossref.org" as const;
const MAX_BYTES = 2_097_152;

// Crossref's public filter and update direction contracts:
// https://github.com/CrossRef/rest-api-doc#filter-names
// https://github.com/CrossRef/rest-api-doc/blob/master/api_format.md#update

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
class MetadataFailure extends Error {
  constructor(
    readonly code: NonNullable<BibliographyMetadataResult["failureCode"]>,
  ) {
    super(code);
  }
}
function invalid(): never {
  throw new MetadataFailure("invalid_response");
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function optionalString(value: unknown, maximum = 4096): string | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "string" ||
    value.length > maximum ||
    Array.from(value).some(
      (c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
    )
  )
    invalid();
  return value;
}
function strings(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 32) invalid();
  return value.map((item) => optionalString(item) ?? invalid());
}
function metadataItem(input: unknown): BibliographyMetadataItem {
  const v = object(input);
  const doi = normalizeBibliographyDoi(v.DOI) ?? invalid();
  let authors: BibliographyMetadataItem["authors"] = [];
  if (v.author !== undefined) {
    if (!Array.isArray(v.author) || v.author.length > 1000) invalid();
    authors = v.author.map((input) => {
      const name = object(input);
      return {
        family: optionalString(name.family),
        given: optionalString(name.given),
      };
    });
  }
  let publishedDateParts: number[][] | null = null;
  if (v.issued !== undefined) {
    const parts = object(v.issued)["date-parts"];
    if (!Array.isArray(parts) || parts.length > 2) invalid();
    publishedDateParts = parts.map((row) => {
      if (
        !Array.isArray(row) ||
        row.length < 1 ||
        row.length > 3 ||
        row.some(
          (item) => typeof item !== "number" || !Number.isSafeInteger(item),
        )
      )
        invalid();
      return row as number[];
    });
  }
  return {
    doi,
    title: strings(v.title),
    authors,
    publisher: optionalString(v.publisher),
    type: optionalString(v.type),
    containerTitle: strings(v["container-title"]),
    publishedDateParts,
  };
}
function updateClues(
  input: unknown,
  noticeDoi: string,
): BibliographyUpdateClue[] {
  const value = object(input)["update-to"];
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 256) invalid();
  return value.map((input) => {
    const update = object(input);
    const type = optionalString(update.type, 128) ?? invalid();
    return {
      noticeDoi,
      updatedDoi: normalizeBibliographyDoi(update.DOI) ?? invalid(),
      type,
      label: optionalString(update.label, 512),
      relation: "update-to",
    };
  });
}
async function boundedBody(response: Response, signal: AbortSignal) {
  const size = response.headers.get("content-length");
  if (size !== null && (!/^\d+$/u.test(size) || Number(size) > MAX_BYTES))
    throw new MetadataFailure("response_too_large");
  if (!response.body) invalid();
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let count = 0;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (!signal.aborted) {
      const result = await reader.read();
      if (result.done) break;
      count += result.value.byteLength;
      if (count > MAX_BYTES) {
        cancel();
        throw new MetadataFailure("response_too_large");
      }
      chunks.push(result.value);
    }
    if (signal.aborted) throw new MetadataFailure("timeout");
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks),
    );
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
function decodeResult(body: string, prepared: BibliographyMetadataPrepared) {
  // The byte cap is enforced while streaming; canonical validation additionally bounds depth and keys.
  const raw: unknown = JSON.parse(body);
  kernelHash(raw);
  const envelope = object(raw);
  if (envelope.status !== "ok") invalid();
  const message = object(envelope.message);
  const list =
    prepared.capability === "crossmark" || prepared.query.kind === "title";
  let records: unknown[];
  let totalRecords: number;
  if (list) {
    if (
      !Array.isArray(message.items) ||
      message.items.length > prepared.maximumRecords ||
      !Number.isSafeInteger(message["total-results"]) ||
      Number(message["total-results"]) < message.items.length
    )
      invalid();
    records = message.items;
    totalRecords = Number(message["total-results"]);
  } else {
    records = [message];
    totalRecords = 1;
  }
  const items = records.map(metadataItem);
  if (!list && items[0]?.doi !== prepared.query.value) invalid();
  const recordClues = records.map((record, i) =>
    updateClues(record, items[i]?.doi ?? invalid()),
  );
  // Crossref's update-to points FROM the notice TO the updated DOI, never in the reverse direction.
  if (
    prepared.capability === "crossmark" &&
    recordClues.some(
      (clues) =>
        !clues.some((clue) => clue.updatedDoi === prepared.query.value),
    )
  )
    invalid();
  const clues = recordClues
    .flat()
    .filter(
      (clue) =>
        prepared.capability !== "crossmark" ||
        clue.updatedDoi === prepared.query.value,
    );
  return {
    items,
    clues,
    totalRecords,
    returnedRecords: items.length,
    unprocessedRecords: totalRecords - items.length,
  };
}

/** No cache, background request, redirect, retry, arbitrary URL, credentials or full-text acquisition. */
export async function queryBibliographyMetadata(
  request: BibliographyMetadataRequest,
  dependencies: BibliographyMetadataDependencies = {},
): Promise<BibliographyMetadataResult> {
  kernelRecord(request, [
    "enabled",
    "capability",
    "query",
    "authorization",
    "timeoutMs",
  ]);
  const prepared = prepareBibliographyMetadataQuery(
    request.capability,
    request.query,
  );
  if (request.enabled !== true || !request.authorization)
    agentFail("permission_denied");
  const authorization = kernelRecord(request.authorization, [
    "confirmed",
    "recipient",
    "purpose",
    "queryDigest",
  ]);
  if (
    authorization.confirmed !== true ||
    authorization.recipient !== ORIGIN ||
    authorization.purpose !== "bibliography_metadata" ||
    authorization.queryDigest !== prepared.queryDigest
  )
    agentFail("permission_denied");
  const timeoutMs = request.timeoutMs ?? 10_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 30_000)
    agentFail("invalid_record");
  const base = (): BibliographyMetadataResult => ({
    schemaVersion: "1.0.0",
    capability: prepared.capability,
    status: "query_failed",
    retrievedAt: (dependencies.now ?? (() => new Date().toISOString()))(),
    query: prepared.query,
    queryDigest: prepared.queryDigest,
    recipient: ORIGIN,
    items: [],
    clues: [],
    totalRecords: null,
    returnedRecords: 0,
    unprocessedRecords: null,
    absenceDoesNotProveNoCorrection: true,
    fullTextRead: false,
    failureCode: null,
    responseDigest: null,
  });
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new MetadataFailure("timeout"));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      expired,
      (async (): Promise<BibliographyMetadataResult> => {
        let response: Response;
        try {
          response = await (dependencies.fetch ?? globalThis.fetch)(
            prepared.url,
            {
              method: "GET",
              redirect: "error",
              credentials: "omit",
              headers: { Accept: "application/json" },
              signal: controller.signal,
            },
          );
        } catch {
          throw new MetadataFailure(
            controller.signal.aborted ? "timeout" : "network_error",
          );
        }
        if (controller.signal.aborted) {
          void response.body?.cancel().catch(() => undefined);
          throw new MetadataFailure("timeout");
        }
        if (
          response.redirected ||
          (response.url && response.url !== prepared.url)
        ) {
          void response.body?.cancel().catch(() => undefined);
          invalid();
        }
        if (
          response.status === 404 &&
          prepared.capability === "crossref" &&
          prepared.query.kind === "doi"
        ) {
          void response.body?.cancel().catch(() => undefined);
          return {
            ...base(),
            status: "no_record",
            totalRecords: 0,
            unprocessedRecords: 0,
          };
        }
        if (response.status !== 200) {
          void response.body?.cancel().catch(() => undefined);
          throw new MetadataFailure("http_error");
        }
        const body = await boundedBody(response, controller.signal);
        const parsed = decodeResult(body, prepared);
        return {
          ...base(),
          ...parsed,
          status: parsed.clues.length
            ? "clue_found"
            : parsed.items.length
              ? "metadata_found"
              : "no_record",
          responseDigest: kernelHash(body),
        };
      })(),
    ]);
  } catch (error) {
    return {
      ...base(),
      failureCode:
        error instanceof MetadataFailure ? error.code : "invalid_response",
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
