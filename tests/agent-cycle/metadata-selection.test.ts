import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KernelApplicationApi, type bibliographyMetadataChoices, type importBibliographyMetadataSelection, type previewBibliographyMetadataSelection } from "@sestina/application";
import type { BibliographyEntry, BibliographyMetadataItem, BibliographyMetadataResult, MaterialCandidate, ResearchDeliberationKernel } from "@sestina/core";

type Preview = ReturnType<typeof previewBibliographyMetadataSelection>;
type Imported = Awaited<ReturnType<typeof importBibliographyMetadataSelection>>;
type Choices = ReturnType<typeof bibliographyMetadataChoices>;
type Source = ReturnType<ResearchDeliberationKernel["readMaterialSource"]>;
interface Observed { candidateId: string; result: BibliographyMetadataResult }
function required<T>(value: T | undefined): T {
  if (value === undefined) throw Error("missing_test_value");
  return value;
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  while (cleanups.length) await required(cleanups.pop())();
});

const makeResponse = () => new Response(JSON.stringify({
  status: "ok",
  message: {
    "total-results": 9,
    items: [
      { DOI: "10.5555/shared", title: ["Version one", "Alternative title"],
        author: [{ family: "Doe", given: "Jane" }], type: "journal-article", issued: { "date-parts": [[2020]] } },
      { DOI: "10.5555/shared", title: ["Version two"], type: "posted-content" },
      { DOI: "10.5555/incomplete" },
    ],
  },
}), { status: 200, headers: { "content-type": "application/json" } });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "sestina-metadata-selection-"));
  const api = new KernelApplicationApi({});
  cleanups.push(async () => { api.close(); await rm(root, { recursive: true, force: true }); });
  await api.create({ projectPath: root, title: "Synthetic saved lookup", confirmed: true });
  const call = <T>(action: string, input: unknown, confirmed = false) => api.execute({
    projectId: api.status().projectId, action, input, ...(confirmed ? { confirmed } : {}),
  }) as Promise<T>;
  const query = (requestId: string) => call<Observed>("workflow_metadata_query", {
    requestId, enabled: true, capability: "crossref", query: { kind: "title", value: "Synthetic titles" },
  }, true);
  return { root, api, call, query };
}

describe("selection from a saved Crossref observation", () => {
  it("previews the exact selected items and range, keeps same-DOI versions distinct, and never supplies missing metadata", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(makeResponse())));
    const f = await fixture(), observed = await f.query("query-a");
    const preview = await f.call<Preview>("workflow_metadata_selection_preview", {
      source: { candidateId: observed.candidateId }, selectedIndices: [2, 0, 1, 1],
    });
    expect(preview.result).toMatchObject({ capability: "crossref", query: { kind: "title", value: "Synthetic titles" },
      totalRecords: 9, returnedRecords: 3, unprocessedRecords: 6, fullTextRead: false });
    expect(preview.result.responseDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(preview.selected.map(s => s.index)).toEqual([0, 1, 2]);
    expect(preview.selected[0]).toMatchObject({ item: observed.result.items[0], conversion: { sourceType: "journal-article", typeMapping: "mapped" } });
    expect(required(preview.selected[0]).itemDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(required(preview.selected[0]).entry.fields).toMatchObject({ title: "Version one", author: [{ family: "Doe", given: "Jane" }], issued: { "date-parts": [[2020]] } });
    expect(required(preview.selected[0]).conversion.omittedAlternativeTitles).toBe(1);
    expect(required(preview.selected[2]).entry).toMatchObject({ title: null, doi: "10.5555/incomplete", version: null });
    expect(required(preview.selected[2]).entry.fields).not.toHaveProperty("author");
    expect(required(preview.selected[2]).entry.fields).not.toHaveProperty("issued");
    expect(required(preview.selected[2]).conversion).toMatchObject({ typeMapping: "generic_missing", syntheticCitationKey: true });
    expect(preview.imported.entries).toHaveLength(3);
    expect(preview.imported.conflicts).toContainEqual(expect.objectContaining({ kind: "same_doi_distinct_record", key: "10.5555/shared" }));
  });

  it("persists the conversion provenance and reuses the same candidate across repeated selection and reopen without querying", async () => {
    const fetch = vi.fn(() => Promise.resolve(makeResponse())); vi.stubGlobal("fetch", fetch);
    const f = await fixture(), observed = await f.query("query-b"), source = { candidateId: observed.candidateId };
    const preview = await f.call<Preview>("workflow_metadata_selection_preview", { source, selectedIndices: [1, 0] });
    const first = await f.call<Imported>("workflow_metadata_selection_import", { source, selectedIndices: [1, 0], requestId: "select-b-1", previewHash: preview.previewHash });
    const same = await f.call<Imported>("workflow_metadata_selection_import", { source, selectedIndices: [0, 1, 0], requestId: "select-b-2", previewHash: preview.previewHash });
    expect(same.candidateId).toBe(first.candidateId);
    expect(same.provenanceCandidateId).toBe(first.provenanceCandidateId);
    const bibliography = await f.call<Source>("material_source", { candidateId: first.candidateId });
    expect((JSON.parse(bibliography.text) as { entries: BibliographyEntry[] }).entries.map(entry => entry.id)).toEqual(first.entries.map(entry => entry.id));
    expect(bibliography.material.derivedFromCandidateIds).toContain(first.provenanceCandidateId);
    const provenance = await f.call<Source>("material_source", { candidateId: first.provenanceCandidateId });
    const data = JSON.parse(provenance.text) as { selected: { item: BibliographyMetadataItem }[] };
    expect(data).toMatchObject({ kind: "crossref_bibliography_selection", source, result: {
      query: observed.result.query, retrievedAt: observed.result.retrievedAt, responseDigest: observed.result.responseDigest,
      totalRecords: 9, returnedRecords: 3, unprocessedRecords: 6,
    } });
    expect(data.selected.map(s => s.item)).toEqual(observed.result.items.slice(0, 2));
    const anotherPreview = await f.call<Preview>("workflow_metadata_selection_preview", { source, selectedIndices: [2] });
    await expect(f.call("workflow_metadata_selection_import", { source, selectedIndices: [2], requestId: "select-b-1", previewHash: preview.previewHash })).rejects.toThrow("stale_revision");
    await expect(f.call("workflow_metadata_selection_import", { source, selectedIndices: [2], requestId: "select-b-1", previewHash: anotherPreview.previewHash })).rejects.toThrow("idempotency_conflict");
    f.api.close(); await f.api.open({ projectPath: f.root });
    const reopened = await f.call<Imported>("workflow_metadata_selection_import", { source, selectedIndices: [0, 1], requestId: "select-b-3", previewHash: preview.previewHash });
    expect(reopened.candidateId).toBe(first.candidateId);
    expect(fetch).toHaveBeenCalledTimes(1);
    const choices = await f.call<Choices>("workflow_metadata_choices", {});
    expect(choices.queries).toContainEqual(expect.objectContaining({ candidateId: observed.candidateId, state: "available" }));
  });

  it("does not turn a failed query, malformed selection, or user-provided imitation into observed evidence", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("synthetic offline"))));
    const f = await fixture(), failed = await f.query("query-c");
    expect(failed.result.status).toBe("query_failed");
    const choices = await f.call<Choices>("workflow_metadata_choices", {});
    expect(choices.queries.find(choice => choice.candidateId === failed.candidateId)?.result?.status).toBe("query_failed");
    await expect(f.call("workflow_metadata_selection_preview", { source: { candidateId: failed.candidateId }, selectedIndices: [0] })).rejects.toThrow();
    const imitation = await f.call<MaterialCandidate>("intake_material", { requestId: "fake-result", name: "文献元数据查询.json", mode: "text", text: JSON.stringify(failed.result) });
    await expect(f.call("workflow_metadata_selection_preview", { source: { candidateId: imitation.id }, selectedIndices: [0] })).rejects.toThrow();
    await expect(f.call("workflow_metadata_selection_preview", { source: { candidateId: failed.candidateId }, selectedIndices: [] })).rejects.toThrow();
  });
});
