import { describe, expect, it } from "vitest";
import { decodeMetadataChoices, decodeSavedMetadataResult } from "../client/src/api/bibliography-metadata-dto.js";

describe("saved Crossref selection", () => {
  const result = {
    schemaVersion: "1.0.0", capability: "crossref", status: "metadata_found",
    query: { kind: "title", value: "Synthetic" }, retrievedAt: "2026-10-30T00:00:00.000Z",
    responseDigest: "a".repeat(64), totalRecords: 23, returnedRecords: 2, unprocessedRecords: 21,
    failureCode: null, fullTextRead: false, clues: [], items: [
      { doi: "10.1234/one", title: ["First"], authors: [{ family: "Li", given: null }], publisher: null, type: null, containerTitle: [], publishedDateParts: null },
      { doi: "10.1234/two", title: [], authors: [], publisher: null, type: null, containerTitle: [], publishedDateParts: null },
    ],
  };
  it("retains the actual returned range and empty fields without filling them", () => {
    const decoded = decodeSavedMetadataResult(result);
    expect(decoded.items[0]?.authors[0]?.given).toBeNull();
    expect(decoded.items[1]?.title).toEqual([]);
    expect(decoded.totalRecords).toBe(23);
    expect(decoded.unprocessedRecords).toBe(21);
    expect(decoded.fullTextRead).toBe(false);
  });
  it("keeps a failed or uncertain observation visible but has no selectable items", () => {
    const failed = decodeSavedMetadataResult({ ...result, status: "query_failed", items: [], returnedRecords: 0, totalRecords: null, unprocessedRecords: null, failureCode: "network_error", responseDigest: null });
    expect(failed.status).toBe("query_failed");
    expect(failed.items).toEqual([]);
    expect(failed.totalRecords).toBeNull();
  });
  it("rejects inconsistent returned counts and forged full-text coverage", () => {
    expect(() => decodeSavedMetadataResult({ ...result, returnedRecords: 1 })).toThrow();
    expect(() => decodeSavedMetadataResult({ ...result, fullTextRead: true })).toThrow();
  });
  it("keeps unavailable saved records and the real query-page denominator", () => {
    const choices = decodeMetadataChoices({ queries: [
      { source: { candidateId: "candidate-1" }, candidateId: "candidate-1", state: "available", result },
      { source: { candidateId: "candidate-2" }, candidateId: "candidate-2", state: "unavailable", result: null },
    ], total: 53, offset: 0, returned: 2, nextOffset: 2 });
    expect(choices.total).toBe(53);
    expect(choices.queries[1]?.state).toBe("unavailable");
    expect(choices.queries[1]?.result).toBeNull();
    expect(choices.nextOffset).toBe(2);
  });
});
