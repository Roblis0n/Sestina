import { expect, it } from "vitest";
import { kernelHash } from "@sestina/research";
import { KernelManuscripts, openResearchDeliberationKernel } from "@sestina/core";
import { manuscriptAuthorEvidenceFixture } from "./manuscript-author-evidence-fixture.js";

it("atomically saves exact author evidence, rejects forged ordinary saves and stale previews, and keeps unproven interpretation", async () => {
  const f = await manuscriptAuthorEvidenceFixture();
  try {
    const initial = await f.manuscripts.create({ requestId: "create", title: "Author argument", language: "en", selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null } });
    const section = initial.manuscript.sections.find(section => section.kind === "discussion")!;
    const author = (id: string, text: string) => ({ id, kind: "prose", basis: "author_claim", text, sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" });
    const written = await f.manuscripts.save({ manuscriptId: initial.manuscript.manuscriptId, draftId: initial.manuscript.draftId, requestId: "write", document: { ...initial.manuscript, sections: initial.manuscript.sections.map(item => item.id === section.id ? { ...item, blocks: [...item.blocks, author("argument-one", "All populations benefit, although the quoted abstract does not establish this."), author("argument-two", "A second interpretation considers the appendix.")] } : item) } });
    const choices = f.evidence.choices({ matrix: f.matrix });
    const select = (blockId: string, rowId: string) => ({ blockId, matrix: f.matrix, rowId, excerptKeys: choices.rows.find(row => row.rowId === rowId)!.excerpts.map(excerpt => excerpt.excerptKey), reason: `Confirm ${blockId}/${rowId}` });
    const input = { manuscriptId: written.manuscript.manuscriptId, draftId: written.manuscript.draftId, selections: [select("argument-one", "first-row"), select("argument-one", "second-row"), select("argument-two", "appendix-row")], textKind: "synthesis", relationReason: "These materials have distinct limits and do not establish a universal causal effect." };
    const preview = f.manuscripts.authorEvidencePreview(input);
    expect(preview.changes).toHaveLength(2);
    await expect(f.manuscripts.save({ manuscriptId: input.manuscriptId, draftId: input.draftId, requestId: "forged", document: preview.document })).rejects.toThrow("manuscript_binding_changed");
    const saved = await f.manuscripts.authorEvidenceSave({ ...input, previewHash: preview.previewHash, requestId: "bind" });
    const blocks = saved.manuscript.sections.flatMap(section => section.blocks), first = blocks.find(block => block.id === "argument-one")!, second = blocks.find(block => block.id === "argument-two")!;
    expect(first.citations).toHaveLength(3);
    expect(saved.manuscript.references).toHaveLength(2);
    expect(first.citations[0]!.referenceId).toBe(second.citations[0]!.referenceId);
    expect(first.citations[0]!.referenceId).not.toBe(first.citations[2]!.referenceId);
    expect(first.authorEvidence).toMatchObject({ supportStatus: "unverified", boundDraftId: saved.manuscript.draftId });
    expect(first.bindingStatus).toBe("unverified"); expect(first.basis).toBe("author_claim"); expect(first.modelText).toBeUndefined();
    expect(f.kernel.database.all("SELECT * FROM research_agent_runs")).toHaveLength(0);
    const repeated = await f.manuscripts.authorEvidenceSave({ ...input, previewHash: preview.previewHash, requestId: "bind" });
    expect(repeated.manuscript.draftId).toBe(saved.manuscript.draftId);
    await expect(f.manuscripts.authorEvidenceSave({ ...input, relationReason: "Changed meaning", previewHash: preview.previewHash, requestId: "bind" })).rejects.toThrow("idempotency_conflict");
    const rebindInput = { ...input, draftId: saved.manuscript.draftId, selections: [select("argument-two", "abstract-row")] };
    const obsolete = f.manuscripts.authorEvidencePreview(rebindInput);
    const edited = await f.manuscripts.save({ manuscriptId: input.manuscriptId, draftId: saved.manuscript.draftId, requestId: "edit", edits: [{ blockId: "argument-one", text: "Changed author interpretation." }] });
    const editedFirst = edited.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === "argument-one")!;
    expect(editedFirst.citations).toEqual(first.citations.map(citation => ({ ...citation, manuscriptLocation: { ...citation.manuscriptLocation, offset: Math.min(30, citation.manuscriptLocation.offset) } })));
    expect(editedFirst.authorEvidence?.supportStatus).toBe("needs_review");
    expect(editedFirst.bindingStatus).toBe("unverified");
    await expect(f.manuscripts.authorEvidenceSave({ ...rebindInput, previewHash: obsolete.previewHash, requestId: "obsolete" })).rejects.toThrow("stale_revision");
    const partialInput = { ...input, draftId: edited.manuscript.draftId, selections: [select("argument-one", "first-row")] };
    const partialPreview = f.manuscripts.authorEvidencePreview(partialInput);
    const partiallyReviewed = await f.manuscripts.authorEvidenceSave({ ...partialInput, previewHash: partialPreview.previewHash, requestId: "partial-review" });
    const partialBlock = partiallyReviewed.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === "argument-one")!;
    expect(partialBlock.citations).toHaveLength(3);
    expect(partialBlock.authorEvidence?.supportStatus).toBe("needs_review");
    expect(partialBlock.updateStatus).toBe("review_required");
    f.kernel.close();
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try {
      const read = new KernelManuscripts(reopened.database, reopened.projectId).read({ manuscriptId: input.manuscriptId });
      expect(kernelHash(read.manuscript)).toBe(kernelHash(partiallyReviewed.manuscript));
    } finally { reopened.close(); }
  } finally { await f.close(); }
});

it("rebinds only explicitly selected old relations after a matrix revision without changing either author's paragraph", async () => {
  const f = await manuscriptAuthorEvidenceFixture();
  try {
    const created = await f.manuscripts.create({ requestId: "new", title: "Selective update", language: "en", selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null } });
    const section = created.manuscript.sections.find(item => item.kind === "discussion")!;
    const blocks = ["one", "two"].map(id => ({ id, kind: "prose", basis: "author_claim", text: `Author ${id} independently interprets the source.`, sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" }));
    const written = await f.manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "write", document: { ...created.manuscript, sections: created.manuscript.sections.map(item => item.id === section.id ? { ...item, blocks } : item) } });
    const choices = f.evidence.choices({ matrix: f.matrix }), row = choices.rows.find(item => item.rowId === "first-row")!;
    const request = { manuscriptId: created.manuscript.manuscriptId, draftId: written.manuscript.draftId, selections: ["one", "two"].map(blockId => ({ blockId, matrix: f.matrix, rowId: row.rowId, excerptKeys: row.excerpts.map(excerpt => excerpt.excerptKey), reason: `Explicit ${blockId}` })), textKind: "synthesis", relationReason: "The shared evidence does not verify the interpretation." };
    const preview = f.manuscripts.authorEvidencePreview(request);
    const [bound, repeated] = await Promise.all([f.manuscripts.authorEvidenceSave({ ...request, previewHash: preview.previewHash, requestId: "bind" }), f.manuscripts.authorEvidenceSave({ ...request, previewHash: preview.previewHash, requestId: "bind" })]);
    expect(bound.manuscript.draftId).toBe(repeated.manuscript.draftId);
    const before = bound.manuscript.sections.flatMap(section => section.blocks), oldOne = before.find(block => block.id === "one")!, oldTwo = before.find(block => block.id === "two")!;
    const revised = await f.authorMatrix.save({ matrixId: f.matrixId, preparation: f.preparation.workflow.config.registerPreparation, requestId: "matrix-v2", expectedDraftId: f.draft.draftId, rows: f.rows.map(item => item.id === "first-row" ? { ...item, note: "The author's summary has changed; the quotation has not." } : item) }, "author");
    const candidate = await f.authorMatrix.prepareCandidate(f.authorMatrix.selection({ matrixId: f.matrixId, draftId: revised.draftId, previewHash: revised.previewHash, reason: "Adopt v2", target: f.matrix }));
    const nextMatrix = await f.appendCandidate(f.matrix, candidate.id);
    const current = f.manuscripts.read({ manuscriptId: request.manuscriptId });
    expect(current.sourceStates.find(state => state.key.startsWith("author_matrix:"))?.state).toBe("newer_available");
    expect(current.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === "one")).toEqual(oldOne);
    const selected = oldOne.citations[0]!, proof = selected.authorEvidence!;
    const next = { ...request, draftId: bound.manuscript.draftId, selections: [{ blockId: "one", matrix: nextMatrix, rowId: row.rowId, excerptKeys: [proof.excerptKey], reason: "Reconfirm just this exact quotation" }], replaceCitations: [{ blockId: "one", matrix: proof.matrixRef, rowId: proof.rowId, excerptKey: proof.excerptKey }] };
    const updatePreview = f.manuscripts.authorEvidencePreview(next);
    const updated = await f.manuscripts.authorEvidenceSave({ ...next, previewHash: updatePreview.previewHash, requestId: "rebind-one" });
    const after = updated.manuscript.sections.flatMap(section => section.blocks), one = after.find(block => block.id === "one")!;
    expect(one.text).toBe(oldOne.text);
    expect(one.citations).toHaveLength(oldOne.citations.length);
    expect(one.citations.find(citation => citation.authorEvidence?.excerptKey === proof.excerptKey)?.authorEvidence?.matrixRef).toEqual(nextMatrix);
    expect(one.citations[0]?.authorEvidence?.matrixRef).toEqual(f.matrix);
    expect(after.find(block => block.id === "two")).toEqual(oldTwo);
    expect(one.bindingStatus).toBe("unverified");
    const historic = f.manuscripts.read({ manuscriptId: request.manuscriptId, draftId: bound.manuscript.draftId });
    expect(kernelHash(historic.manuscript)).toBe(kernelHash(bound.manuscript));
    const forget = f.kernel.previewForgetMaterial(f.abstract.artifactId, f.cap);
    f.kernel.forgetMaterial("forget-abstract", forget.projectRevision, { artifactId: f.abstract.artifactId, expectedVersion: forget.artifact.version, reason: "Withdraw abstract access" }, f.cap);
    let inaccessible: unknown;
    try { f.manuscripts.read({ manuscriptId: request.manuscriptId, draftId: updated.manuscript.draftId }); } catch (error) { inaccessible = error; }
    expect(inaccessible).toMatchObject({ reasons: ["material_unavailable"] });
    expect(() => f.manuscripts.authorEvidencePreview({ ...next, draftId: updated.manuscript.draftId })).toThrow();
  } finally { await f.close(); }
});
