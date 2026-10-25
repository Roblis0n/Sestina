import { expect, it } from "vitest";
import { KernelManuscripts, manuscriptReferenceId } from "@sestina/core";
import { parseMaterialSourceRef, type ManuscriptBlock } from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

it("limits opinion table edits to exact cells and preserves unselected cells without promoting author numbers", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const created = await manuscripts.create({ requestId: "opinion-table-create", title: "Synthetic table opinions", language: "en" });
    const section = created.manuscript.sections.find(row => row.kind === "results");
    if (!section) throw Error("missing_results_section");
    const sourceRef = parseMaterialSourceRef(f.source.sourceRef), quote = f.source.text.slice(0, 8);
    const tableText = "| Label | Value |\n| --- | --- |\n| A | 3.5 |\n| B | 4.5 |", tableId = `mb_${"b".repeat(32)}`;
    const citation = { sourceKey: `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`, start: 0, end: quote.length,
      quote, sourceRef, locator: { ...sourceRef.locator, start: sourceRef.locator.start, end: sourceRef.locator.start + quote.length },
      manuscriptLocation: { sectionId: section.id, blockId: tableId, offset: tableText.length } };
    const table: ManuscriptBlock = { id: tableId, kind: "table", basis: "author_claim",
      text: tableText, sourceRefs: [sourceRef], citations: [citation],
      resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" };
    // Seed a governed synthetic citation fixture, as manuscript provenance tests do;
    // the opinion mutation itself still uses the public manuscript writer and Review.
    const seedDraftId = `md_${"c".repeat(32)}`, document = { ...created.manuscript, draftId: seedDraftId,
      parentDraftId: created.manuscript.draftId, previousDraftId: created.manuscript.draftId, version: created.manuscript.version + 1,
      references: [{ id: manuscriptReferenceId(sourceRef), sourceRef, sourceName: f.source.material.name,
        title: null, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi", "title"] }],
      sections: created.manuscript.sections.map(row => row.id === section.id ? { ...row, blocks: [...row.blocks, table] } : row) };
    await manuscripts.materials.intake({ requestId: `manuscript:draft:${document.manuscriptId}:${seedDraftId}`,
      name: "Synthetic cited table.json", mode: "text", text: JSON.stringify(document) });
    const saved = manuscripts.read({ manuscriptId: document.manuscriptId, draftId: seedDraftId });
    const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId,
      previewHash: saved.previewHash, requestId: "opinion-table-baseline", reason: "Adopt a synthetic author table for a location test." }, f.cap);
    const effect = prepared.review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("missing_effect");
    const receipt = f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const baseline = manuscripts.recordAdoption({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId, receiptId: receipt.id });
    if (!baseline.adoption) throw Error("missing_adoption");
    const identity = { manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
      artifactId: baseline.adoption.artifactId, revisionId: baseline.adoption.revisionId, receiptId: receipt.id,
      sectionId: section.id, blockId: table.id };
    expect(() => manuscripts.inspectOpinionTarget({ ...identity, field: "text", start: 0, end: table.text.length, quote: table.text })).toThrow();
    const location = { ...identity, field: "tableCell", cell: { row: 1, column: 1 }, start: 0, end: 3, quote: "3.5" };
    const inspected = manuscripts.inspectOpinionTarget(location);
    const edit = { ...location, blockDigest: inspected.target.blockDigest, original: "3.5", replacement: "3.75",
      itemIds: ["table-opinion"], editId: "table-edit" };
    const input = { manuscriptId: identity.manuscriptId, baseDraftId: identity.draftId, expectedDraftId: identity.draftId,
      requestId: "opinion-table-edit", edits: [edit] };
    for (const replacement of ["3|5", "3\n5", "3\r5"]) {
      await expect(manuscripts.saveOpinionEdits({ ...input, requestId: "opinion-table-invalid", edits: [{ ...edit, replacement }] })).rejects.toThrow();
    }
    const changed = await manuscripts.saveOpinionEdits(input);
    const changedTable = changed.read.manuscript.sections.flatMap(row => row.blocks).find(block => block.id === table.id);
    expect(changedTable?.text).toBe("| Label | Value |\n| --- | --- |\n| A | 3.75 |\n| B | 4.5 |");
    expect(changedTable?.bindingStatus).toBe("unverified");
    expect(changedTable?.citations).toEqual([{ ...citation, manuscriptLocation: { ...citation.manuscriptLocation, offset: tableText.length + 1 } }]);
    expect(changedTable?.sourceRefs).toEqual([sourceRef]);
    expect(changed.read.manuscript.references).toEqual(saved.manuscript.references);
    expect(changed.editBindings).toEqual([expect.objectContaining({ sectionId: section.id, blockId: table.id,
      cell: { row: 1, column: 1 }, before: "3.5", after: "3.75", itemIds: ["table-opinion"] })]);
    expect(manuscripts.read({ manuscriptId: identity.manuscriptId, draftId: identity.draftId }).manuscript.sections
      .flatMap(row => row.blocks).find(block => block.id === table.id)?.text).toBe(table.text);
  } finally { await f.close(); }
});
