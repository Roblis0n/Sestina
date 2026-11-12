import { describe, expect, it } from "vitest";
import { withTransaction } from "@sestina/storage";
import { KernelLiteratureRegister, KernelMaterials, kernelHash, verifyBibliographyProvenance } from "@sestina/core";
import { importBibliographyMetadataSelection, prepareBibliographyMetadataQuery, previewBibliographyMetadataSelection, queryBibliographyMetadata } from "@sestina/application";
import { agentFixture } from "./agent-fixture.js";

async function savedObservation(f: Awaited<ReturnType<typeof agentFixture>>, requestId: string) {
  const query = { kind: "title", value: "Synthetic source" } as const,
    prepared = prepareBibliographyMetadataQuery("crossref", query), key = `metadata:${kernelHash(requestId)}`,
    intent = await f.k.intakeMaterial({ requestId: `${key}:intent`, name: "文献元数据查询意图.json", mode: "text", text: JSON.stringify({
      schemaVersion: "1.0.0", kind: "bibliography_metadata_query", state: "prepared", requestId, queryDigest: prepared.queryDigest, prepared,
    }) }, f.cap),
    result = await queryBibliographyMetadata({ enabled: true, capability: "crossref", query, authorization: {
      confirmed: true, recipient: prepared.recipient, purpose: "bibliography_metadata", queryDigest: prepared.queryDigest,
    } }, { now: () => "2026-10-30T00:00:00.000Z", fetch: () => Promise.resolve(new Response(JSON.stringify({ status: "ok", message: {
      "total-results": 2, items: [{ DOI: "10.5555/synthetic", title: ["Synthetic source"], type: "journal-article" }],
    } }))) }),
    candidate = await f.k.intakeMaterial({ requestId: `${key}:result`, name: "文献元数据查询.json", mode: "text", text: JSON.stringify(result), derivedFromCandidateIds: [intent.id] }, f.cap);
  return { candidate, result };
}
async function adopt(f: Awaited<ReturnType<typeof agentFixture>>, candidateId: string) {
  const review = f.k.createReview("Adopt synthetic bibliography", f.cap), ready = await f.k.skipAssessment(review.id, review.version, f.cap),
    prepared = f.k.prepareEffect(ready.id, ready.version, { kind: "register_material", candidateId, reason: "Reviewed synthetic bibliography" }, f.cap),
    effect = prepared.effectDraft;
  if (!effect?.authorityCommandId) throw Error("missing_effect");
  f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, effect.authorityCommandId, f.cap);
  const artifact = f.k.materials(f.cap).artifacts.find(a => a.revisions.some(r => r.managedMaterial?.candidateId === candidateId)),
    revision = artifact?.revisions.find(r => r.managedMaterial?.candidateId === candidateId);
  if (!artifact || !revision) throw Error("missing_artifact");
  return { artifactId: artifact.id, revisionId: revision.id };
}

describe("saved bibliography query provenance", () => {
  it("retains two independent query relationships for an identical entry and fails closed after a source is forgotten", async () => {
    const f = await agentFixture();
    try {
      const one = await savedObservation(f, "proof-query-one"), requestOne = { source: { candidateId: one.candidate.id }, selectedIndices: [0] },
        p1 = previewBibliographyMetadataSelection(f.k, f.cap, requestOne), first = await importBibliographyMetadataSelection(f.k, f.cap, { ...requestOne, requestId: "proof-one", previewHash: p1.previewHash }),
        firstRef = await adopt(f, first.candidateId), queryRef = await adopt(f, one.candidate.id),
        adoptedQueryRequest = { source: queryRef, selectedIndices: [0] },
        adoptedPreview = previewBibliographyMetadataSelection(f.k, f.cap, adoptedQueryRequest),
        repeated = await importBibliographyMetadataSelection(f.k, f.cap, { ...adoptedQueryRequest, requestId: "proof-again", previewHash: adoptedPreview.previewHash }),
        two = await savedObservation(f, "proof-query-two"),
        requestTwo = { source: { candidateId: two.candidate.id }, selectedIndices: [0], previousMaterial: firstRef },
        p2 = previewBibliographyMetadataSelection(f.k, f.cap, requestTwo), second = await importBibliographyMetadataSelection(f.k, f.cap, { ...requestTwo, requestId: "proof-two", previewHash: p2.previewHash }),
        secondRef = await adopt(f, second.candidateId), entry = p2.selected[0]?.entry;
      if (!entry) throw Error("missing_entry");
      expect(adoptedPreview.previewHash).toBe(p1.previewHash);
      expect(repeated.candidateId).toBe(first.candidateId);
      expect(p2.imported.addedIds).toEqual([]);
      const materials = new KernelMaterials(f.k.database, f.k.projectId),
        sources = verifyBibliographyProvenance(materials, secondRef, entry);
      expect(sources).toHaveLength(2);
      expect(f.k.materials(f.cap).candidates.some(candidate => candidate.id === first.provenanceCandidateId || candidate.id === second.provenanceCandidateId)).toBe(false);
      const unrelated = await f.k.intakeMaterial({ requestId: "unrelated-material", name: "独立材料.txt", mode: "text", text: "Unaffected synthetic source" }, f.cap);
      await expect(f.k.intakeMaterial({ requestId: `metadata-selection:provenance:${"1".repeat(64)}`, name: "user-input.txt", mode: "text", text: "Not an internal record" }, f.cap)).rejects.toThrow();
      const internalReview = f.k.createReview("Synthetic internal record cannot be adopted", f.cap), internalReady = await f.k.skipAssessment(internalReview.id, internalReview.version, f.cap);
      expect(() => f.k.prepareEffect(internalReady.id, internalReady.version, { kind: "register_material", candidateId: first.provenanceCandidateId, reason: "Internal proof is not an author material" }, f.cap)).toThrow();
      const register = new KernelLiteratureRegister(f.k.database, f.k.projectId);
      register.sync({ requestId: "source-before-forgetting", expectedRevision: 0, sources: [firstRef, secondRef] });
      expect(sources).toEqual(expect.arrayContaining([
        expect.objectContaining({ queryCandidateId: one.candidate.id, itemDigest: p1.selected[0]?.itemDigest, resultIndex: 0 }),
        expect.objectContaining({ queryCandidateId: two.candidate.id, itemDigest: p2.selected[0]?.itemDigest, resultIndex: 0 }),
      ]));
      withTransaction(f.k.database, () => f.k.database.withKernelWrite("workflow", () =>
        f.k.database.run("UPDATE research_material_candidates SET status='forgotten' WHERE project_id=? AND candidate_id=?", f.k.projectId, one.candidate.id)));
      expect(() => verifyBibliographyProvenance(materials, secondRef, entry)).toThrow();
      // Losing one lineage must remain visible without preventing unrelated materials from being listed.
      const remaining = f.k.materials(f.cap);
      expect(remaining.candidates.some(candidate => candidate.id === unrelated.id)).toBe(true);
      expect(remaining.unavailableCandidates.some(candidate => candidate.id === first.provenanceCandidateId && candidate.reason === "material_unavailable")).toBe(true);
      const view = register.read({ offset: 0, limit: 20 }), lost = view.entries.find(item => item.id === entry.id);
      expect(lost?.sources.map(item => item.state)).toEqual(["unavailable", "unavailable"]);
      expect(register.sources({}).materials.some(item => item.name === "Source-A.md")).toBe(true);
    } finally { await f.close(); }
  });

  it("rejects a forged conversion record even when the bibliography entry and candidate chain exist", async () => {
    const f = await agentFixture();
    try {
      const observation = await savedObservation(f, "proof-forgery"), request = { source: { candidateId: observation.candidate.id }, selectedIndices: [0] },
        preview = previewBibliographyMetadataSelection(f.k, f.cap, request), saved = await importBibliographyMetadataSelection(f.k, f.cap, { ...request, requestId: "proof-forgery-selection", previewHash: preview.previewHash }),
        provenance = f.k.readMaterialSource({ candidateId: saved.provenanceCandidateId }, f.cap), record = JSON.parse(provenance.text) as { selected: { itemDigest: string }[] },
        entry = preview.selected[0]?.entry;
      if (!entry || !record.selected[0]) throw Error("missing_entry");
      record.selected[0].itemDigest = "0".repeat(64);
      const stableKey = kernelHash(record), fake = await new KernelMaterials(f.k.database, f.k.projectId).intake({ requestId: `metadata-selection:provenance:${stableKey}`, name: "文献元数据转换记录.json", mode: "text", text: JSON.stringify(record), derivedFromCandidateIds: [observation.candidate.id] }),
        original = f.k.readMaterialSource({ candidateId: saved.candidateId }, f.cap), fakeBibliography = await f.k.intakeMaterial({ requestId: `metadata-selection:bibliography:${stableKey}`, name: "书目记录.json", mode: "text", text: original.text, derivedFromCandidateIds: [observation.candidate.id, fake.id] }, f.cap),
        ref = await adopt(f, fakeBibliography.id);
      expect(() => verifyBibliographyProvenance(new KernelMaterials(f.k.database, f.k.projectId), ref, entry)).toThrow();
    } finally { await f.close(); }
  });
});
