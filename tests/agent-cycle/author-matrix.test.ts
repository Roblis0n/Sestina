import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { createKernelProject, importBibliography, openResearchDeliberationKernel, KernelLiteratureRegister } from "@sestina/core";
import { KernelAuthorMatrix, KernelLiterature } from "@sestina/core";
import { KernelManuscripts } from "../../packages/core/src/kernel-manuscripts.js";

function requireValue<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("missing_fixture_value");
  return value;
}

it("keeps local-author evidence distinct from runs and checks exact repeated quotation positions", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-author-matrix-")), cap = Object.freeze({});
  const options = { resolveUser: (value: unknown) => value === cap ? { kind: "user" as const, actorId: "synthetic-author" } : undefined };
  await createKernelProject({ projectPath: root, title: "Synthetic author matrix", confirmed: true });
  let kernel = await openResearchDeliberationKernel(root, options);
  try {
    async function adopt(requestId: string, name: string, text: string) {
      const candidate = await kernel.intakeMaterial({ requestId, name, mode: "text", text }, cap);
      let review = kernel.createReview(`Synthetic ${name}`, cap);
      review = await kernel.skipAssessment(review.id, review.version, cap);
      review = kernel.prepareEffect(review.id, review.version, { kind: "register_material", candidateId: candidate.id, reason: "Fixture" }, cap);
      const effect = requireValue(review.effectDraft);
      kernel.commitEffect(review.id, review.version, effect.previewHash, requireValue(effect.authorityCommandId), cap);
      const artifact = requireValue(kernel.materials(cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidate.id)));
      return { artifactId: artifact.id, revisionId: requireValue(artifact.activeRevisionId) };
    }
    const original = "First repeated claim. Later repeated claim. Neither proves causation.";
    const text = await adopt("text", "正文.txt", original);
    const abstract = await adopt("abstract", "摘要.txt", "Synthetic abstract that is supplied but not quoted in a row.");
    const bibliography = importBibliography("bibtex", "@article{a,title={A}}\n@article{b,title={Only metadata}}\n@article{c,title={Different item}}"),
      bib = await adopt("bibliography", "bibliography.json", JSON.stringify(bibliography));
    const register = new KernelLiteratureRegister(kernel.database, kernel.projectId);
    register.sync({ requestId: "sync", expectedRevision: 0, sources: [bib] });
    let state = register.read({});
    register.rules({ requestId: "rules", expectedRevision: state.revision, question: "What is known?", rules: "Include relevant sources" });
    const entries = bibliography.entries.map(entry => entry.id);
    for (const entryId of entries) {
      state = register.read({});
      register.decide({ requestId: `decision-${entryId}`, expectedRevision: state.revision, entryId, decision: "include", scope: "metadata", reason: "Relevant" });
    }
    for (const entryId of [entries[0], entries[2]]) {
      state = register.read({});
      register.link({ requestId: `link-${entryId}`, expectedRevision: state.revision, entryId, ...text, part: "full_text", providedCoverage: "partial", reason: "Explicit shared association" });
    }
    state = register.read({});
    register.link({ requestId: "link-unquoted-abstract", expectedRevision: state.revision, entryId: entries[0], ...abstract, part: "abstract", providedCoverage: "complete", reason: "Explicit abstract association" });
    state = register.read({});
    register.prepare({ requestId: "prepare", expectedRevision: state.revision, entryIds: entries, extractionGoal: "Organize supplied evidence" });
    const prep = requireValue(register.read({}).preparations[0]);
    let service = new KernelAuthorMatrix(kernel.database, kernel.projectId);
    const initial = service.open({ preparation: prep.workflow.config.registerPreparation });
    const matrixId = initial.document.matrixId, linkId = requireValue(prep.relations.find(item => item.entryId === entries[0])).linkId;
    const available = service.material({ matrixId, linkId });
    expect(available.relations).toHaveLength(2);
    const fragmentId = requireValue(available.fragments[0]).id;
    const fragment = requireValue(service.material({ matrixId, linkId, fragmentId }).fragment);
    const quote = "repeated claim", start = fragment.text.lastIndexOf(quote);
    expect(start).toBeGreaterThan(fragment.text.indexOf(quote));
    const row = { id: "row-1", entryId: entries[0], linkId, selected: true,
      fields: { concept: "", context: "", method: "", finding: "", limitations: "" },
      fieldStates: { concept: "pending", context: "not_reported", method: "not_applicable", finding: "pending", limitations: "pending" },
      note: "author note", interpretation: "My interpretation: this proves causation", unverified: [],
      citations: [{ linkId, fragmentId, start, end: start + quote.length, quote, field: "excerpt" }] };
    const otherQuote = "Neither proves causation", otherStart = fragment.text.indexOf(otherQuote);
    const row2 = { ...row, id: "row-2", note: "a second author note", interpretation: "", citations: [{ ...row.citations[0], start: otherStart, end: otherStart + otherQuote.length, quote: otherQuote }] };
    const input = { matrixId, preparation: prep.workflow.config.registerPreparation, requestId: "save-1", expectedDraftId: null, rows: [row, row2] };
    const interrupted = new KernelAuthorMatrix(kernel.database, kernel.projectId, point => { if (point === "candidate_saved") throw new Error("synthetic_interruption"); });
    await expect(interrupted.save(input, "synthetic-author")).rejects.toThrow("synthetic_interruption");
    expect(kernel.database.get<{ count: number }>("SELECT COUNT(*) AS count FROM research_author_matrix_events WHERE project_id=?", kernel.projectId)?.count).toBe(0);
    expect(kernel.database.get<{ count: number }>("SELECT COUNT(*) AS count FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'author-matrix:draft:%'", kernel.projectId)?.count).toBe(0);
    const [saved, repeated] = await Promise.all([service.save(input, "synthetic-author"), service.save(input, "synthetic-author")]);
    expect(repeated.draftId).toBe(saved.draftId);
    const abstractCandidateId = kernel.readMaterialSource(abstract, cap).material.candidateId,
      savedCandidate = requireValue(kernel.database.get<{ candidate_id: string }>("SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'author-matrix:draft:%'", kernel.projectId));
    expect(service.materials.candidate(savedCandidate.candidate_id).material.derivedFromCandidateIds).toContain(abstractCandidateId);
    expect(saved.document.rows[0]?.citations[0]).toMatchObject({ start, end: start + quote.length, quote, field: "excerpt", sourceRef: { ...text, fragmentId } });
    expect(saved.document.rows[0]?.interpretation).toContain("proves causation");
    expect(saved.document.rows[0]?.unverified).toContain("author_interpretation_not_verified");
    expect(saved.document.coverage.entryCount).toBe(3);
    expect(saved.document.coverage.missing).toEqual(expect.arrayContaining([expect.objectContaining({ entryId: entries[1], reason: "no_material_provided" })]));
    expect(saved.document.coverage.materials[0]?.modelReadRanges).toEqual([]);
    expect(saved.document.coverage.materials[0]?.authorConfirmedRanges).toEqual(expect.arrayContaining([expect.objectContaining({ start, end: start + quote.length })]));
    await expect(service.save({ ...input, rows: [{ ...row, note: "different request body" }] }, "synthetic-author")).rejects.toThrow("idempotency_conflict");
    await expect(service.save({ ...input, requestId: "stale-save" }, "synthetic-author")).rejects.toThrow("stale_revision");
    await expect(service.save({ ...input, requestId: "bad-quote", expectedDraftId: saved.draftId, rows: [{ ...row, citations: [{ ...row.citations[0], start: start - 1 }] }] }, "synthetic-author")).rejects.toThrow("quote_mismatch");
    await expect(service.save({ ...input, requestId: "bad-relation", expectedDraftId: saved.draftId, rows: [{ ...row, entryId: entries[1] }] }, "synthetic-author")).rejects.toThrow("relation_mismatch");
    const selection = service.selection({ matrixId, draftId: saved.draftId, previewHash: saved.previewHash, reason: "Adopt author matrix", target: null });
    const candidate = await service.prepareCandidate(selection);
    expect(candidate.material.authorMatrix).toMatchObject({ sourceType: "local_author", matrixId });
    expect(candidate.material.literature).toBeUndefined();
    let review = kernel.createReview("Adopt author matrix", cap);
    review = await kernel.skipAssessment(review.id, review.version, cap);
    review = kernel.prepareEffect(review.id, review.version, { kind: "register_material", candidateId: candidate.id, reason: "Author Review" }, cap);
    let effect = requireValue(review.effectDraft);
    kernel.commitEffect(review.id, review.version, effect.previewHash, requireValue(effect.authorityCommandId), cap);
    const artifact = requireValue(kernel.materials(cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidate.id)));
    const firstRevision = requireValue(artifact.activeRevisionId), first = service.matrix({ artifactId: artifact.id, revisionId: firstRevision });
    expect(first.doc.rows).toHaveLength(2);
    expect(first.receiptId).toMatch(/^rrcp_/);
    expect(new KernelManuscripts(kernel.database, kernel.projectId).list().sources.some(choice => choice.artifactId === artifact.id && choice.revisionId === firstRevision)).toBe(false);
    await expect(new KernelManuscripts(kernel.database, kernel.projectId).create({ requestId: "author-not-prose", title: "Synthetic manuscript", language: "en", selected: { briefVersionId: null, design: null, literature: { artifactId: artifact.id, revisionId: firstRevision }, results: null, reproductionReportId: null } })).rejects.toThrow("literature_prose_required");
    const literature = new KernelLiterature(kernel.database, kernel.projectId);
    const downstream = literature.input({ matrix: { artifactId: artifact.id, revisionId: firstRevision }, entryIds: ["row-1"], question: "What is known?", section: "Related work", outbound: true });
    expect(downstream.workflow.config.entries).toEqual([expect.objectContaining({ id: "row-1", sourceType: "local_author", entryId: entries[0], fieldStates: row.fieldStates, interpretation: row.interpretation, citations: [expect.objectContaining({ start, quote, field: "excerpt" })] })]);
    expect(downstream.materials.find(item => item.artifactId === text.artifactId)?.selectedRanges).toEqual([{ fragmentId, start, end: start + quote.length }]);
    expect(JSON.stringify(downstream.workflow.config)).not.toContain(otherQuote);
    const exported = literature.exportAuthorMatrix({ artifactId: artifact.id, revisionId: firstRevision, entryIds: ["row-1"] });
    const readable = Buffer.from(exported.readable.bytes).toString("utf8"), structured = JSON.parse(Buffer.from(exported.structured.bytes).toString("utf8")) as { rows: { id: string }[] };
    expect(structured.rows.map(item => item.id)).toEqual(["row-1"]);
    expect(readable).toContain(row.interpretation);
    expect(readable).not.toContain(otherQuote);
    expect(readable).not.toContain(row2.note);
    const exportRequest = { artifactId: artifact.id, revisionId: firstRevision, entryIds: ["row-1"] };
    const preparedExport = await kernel.exportAuthorMatrix(exportRequest, cap), replayedExport = await kernel.exportAuthorMatrix(exportRequest, cap);
    expect(replayedExport).toEqual(preparedExport);
    const exportedText = kernel.readMaterialSource({ candidateId: preparedExport.readable.candidateId }, cap).text,
      exportedRecord = JSON.parse(kernel.readMaterialSource({ candidateId: preparedExport.structured.candidateId }, cap).text) as { rows: { id: string }[] };
    expect(exportedText).toContain(row.interpretation);
    expect(exportedText).not.toContain(otherQuote);
    expect(exportedRecord.rows.map(item => item.id)).toEqual(["row-1"]);
    const pendingBase = service.read({ matrixId }), pendingSelection = service.selection({ matrixId, draftId: saved.draftId, previewHash: pendingBase.previewHash, reason: "Prepare stale preview", target: { artifactId: artifact.id, revisionId: firstRevision } });
    const pendingCandidate = await service.prepareCandidate(pendingSelection);
    let pendingReview = kernel.createReview("Stale matrix Review", cap);
    pendingReview = await kernel.skipAssessment(pendingReview.id, pendingReview.version, cap);
    pendingReview = kernel.prepareEffect(pendingReview.id, pendingReview.version, { kind: "append_revision", artifactId: artifact.id, expectedCurrentRevision: firstRevision, candidateId: pendingCandidate.id, reason: "Review preview" }, cap);
    const pendingEffect = requireValue(pendingReview.effectDraft);
    const changed = await service.save({ ...input, requestId: "save-2", expectedDraftId: saved.draftId, rows: [row, { ...row2, note: "revised second author note" }] }, "synthetic-author");
    expect(() => kernel.commitEffect(pendingReview.id, pendingReview.version, pendingEffect.previewHash, requireValue(pendingEffect.authorityCommandId), cap)).toThrow("stale_revision");
    expect(changed.document.rows[0]).toEqual(saved.document.rows[0]);
    expect(changed.document.rows[1]?.note).toBe("revised second author note");
    expect(() => service.selection({ matrixId, draftId: saved.draftId, previewHash: saved.previewHash, reason: "Stale preview", target: { artifactId: artifact.id, revisionId: firstRevision } })).toThrow();
    const secondSelection = service.selection({ matrixId, draftId: changed.draftId, previewHash: changed.previewHash, reason: "Adopt revision", target: { artifactId: artifact.id, revisionId: firstRevision } });
    const secondCandidate = await service.prepareCandidate(secondSelection);
    review = kernel.createReview("Revise author matrix", cap);
    review = await kernel.skipAssessment(review.id, review.version, cap);
    review = kernel.prepareEffect(review.id, review.version, { kind: "append_revision", artifactId: artifact.id, expectedCurrentRevision: firstRevision, candidateId: secondCandidate.id, reason: "Author revision" }, cap);
    effect = requireValue(review.effectDraft);
    kernel.commitEffect(review.id, review.version, effect.previewHash, requireValue(effect.authorityCommandId), cap);
    const secondRevision = requireValue(kernel.materials(cap).artifacts.find(item => item.id === artifact.id)?.activeRevisionId);
    expect(secondRevision).not.toBe(firstRevision);
    expect(service.matrix({ artifactId: artifact.id, revisionId: firstRevision }).doc.rows[1]?.note).toBe("a second author note");
    expect(service.matrix({ artifactId: artifact.id, revisionId: secondRevision }).doc.rows[1]?.note).toBe("revised second author note");
    const runCount = kernel.database.get<{ total: number }>("SELECT COUNT(*) AS total FROM research_agent_runs WHERE project_id=?", kernel.projectId);
    expect(runCount?.total).toBe(0);
    kernel.close();
    kernel = await openResearchDeliberationKernel(root, options);
    service = new KernelAuthorMatrix(kernel.database, kernel.projectId);
    expect(service.open({ preparation: prep.workflow.config.registerPreparation }).draftId).toBe(changed.draftId);
    expect(service.read({ matrixId }).document.rows[0]?.citations[0]?.start).toBe(start);
    const updatedSource = await kernel.intakeMaterial({ requestId: "new-source-version", name: "正文-v2.txt", mode: "text", text: `Revised source. ${original}` }, cap);
    review = kernel.createReview("Revise original material", cap);
    review = await kernel.skipAssessment(review.id, review.version, cap);
    review = kernel.prepareEffect(review.id, review.version, { kind: "append_revision", artifactId: text.artifactId, expectedCurrentRevision: text.revisionId, candidateId: updatedSource.id, reason: "Synthetic revision" }, cap);
    effect = requireValue(review.effectDraft);
    kernel.commitEffect(review.id, review.version, effect.previewHash, requireValue(effect.authorityCommandId), cap);
    const nextSourceRevision = requireValue(kernel.materials(cap).artifacts.find(item => item.id === text.artifactId)?.activeRevisionId);
    expect(service.material({ matrixId, preparation: prep.workflow.config.registerPreparation, linkId, fragmentId }).fragment?.text).toBe(fragment.text);
    expect(service.read({ matrixId }).dependencyStates).toEqual(expect.arrayContaining([expect.objectContaining({ rowId: "row-1", state: "needs_review" })]));
    const oldFormal = service.matrix({ artifactId: artifact.id, revisionId: secondRevision });
    expect(oldFormal.dependencyStates[0]?.state).toBe("needs_review");
    expect(() => { service.assertCurrent(oldFormal.doc); }).toThrow("literature_dependency_stale");
    const nextRegister = new KernelLiteratureRegister(kernel.database, kernel.projectId);
    state = nextRegister.read({});
    nextRegister.link({ requestId: "link-new-version", expectedRevision: state.revision, entryId: entries[0], artifactId: text.artifactId, revisionId: nextSourceRevision, part: "full_text", providedCoverage: "partial", reason: "Author chose new version" });
    state = nextRegister.read({});
    nextRegister.prepare({ requestId: "prepare-new-version", expectedRevision: state.revision, entryIds: entries, extractionGoal: "Organize supplied evidence" });
    const newerPrep = requireValue(nextRegister.read({}).preparations.at(-1)), newRef = newerPrep.workflow.config.registerPreparation,
      newLink = requireValue(newerPrep.relations.find(item => item.entryId === entries[0] && item.revisionId === nextSourceRevision)),
      newSource = service.material({ matrixId, preparation: newRef, linkId: newLink.linkId }),
      newFragmentId = requireValue(newSource.fragments[0]).id,
      newFragment = requireValue(service.material({ matrixId, preparation: newRef, linkId: newLink.linkId, fragmentId: newFragmentId }).fragment),
      newStart = newFragment.text.lastIndexOf(quote),
      row2Reanchored = { ...row2, linkId: newLink.linkId, note: "revised second author note", sourcePreparation: newRef,
        citations: [{ linkId: newLink.linkId, fragmentId: newFragmentId, start: newStart, end: newStart + quote.length, quote, field: "excerpt" }] };
    await expect(service.save({ matrixId, preparation: newRef, requestId: "implicit-rebind", expectedDraftId: changed.draftId, rows: [row, { ...row2, note: "silently rebind" }] }, "synthetic-author")).rejects.toThrow("source_selection_required");
    const rebased = await service.save({ matrixId, preparation: newRef, requestId: "reanchor-one", expectedDraftId: changed.draftId, rows: [row, row2Reanchored] }, "synthetic-author");
    expect(rebased.document.rows[0]).toEqual(saved.document.rows[0]);
    expect(rebased.document.rows[1]?.citations[0]?.sourceRef.revisionId).toBe(nextSourceRevision);
    expect(rebased.dependencyStates).toEqual(expect.arrayContaining([expect.objectContaining({ rowId: "row-1", state: "needs_review" }), expect.objectContaining({ rowId: "row-2", state: "current" })]));
    expect(() => { service.assertCurrent(rebased.document); }).toThrow("literature_dependency_stale");
    const resolved = await service.save({ matrixId, preparation: newRef, requestId: "select-new-row-only", expectedDraftId: rebased.draftId, rows: [{ ...row, selected: false }, row2Reanchored] }, "synthetic-author");
    expect(() => { service.assertCurrent(resolved.document); }).not.toThrow();
    const selectionAfterReanchor = service.selection({ matrixId, draftId: resolved.draftId, previewHash: resolved.previewHash, reason: "Review reanchored evidence", target: { artifactId: artifact.id, revisionId: secondRevision } });
    const finalCandidate = await service.prepareCandidate(selectionAfterReanchor);
    review = kernel.createReview("Adopt reanchored row", cap);
    review = await kernel.skipAssessment(review.id, review.version, cap);
    review = kernel.prepareEffect(review.id, review.version, { kind: "append_revision", artifactId: artifact.id, expectedCurrentRevision: secondRevision, candidateId: finalCandidate.id, reason: "Confirmed new source" }, cap);
    effect = requireValue(review.effectDraft);
    kernel.commitEffect(review.id, review.version, effect.previewHash, requireValue(effect.authorityCommandId), cap);
    const finalRevision = requireValue(kernel.materials(cap).artifacts.find(item => item.id === artifact.id)?.activeRevisionId);
    expect(service.matrix({ artifactId: artifact.id, revisionId: finalRevision }).doc.rows.map(item => item.id)).toEqual(["row-2"]);
    expect(service.matrix({ artifactId: artifact.id, revisionId: firstRevision }).doc.rows[0]?.citations[0]?.sourceRef.revisionId).toBe(text.revisionId);
    state = nextRegister.read({});
    nextRegister.prepare({ requestId: "prepare-new-goal", expectedRevision: state.revision, entryIds: entries, extractionGoal: "A different extraction goal" });
    const changedGoal = requireValue(nextRegister.read({}).preparations.at(-1)).workflow.config.registerPreparation,
      goalDraft = await service.save({ matrixId, preparation: changedGoal, requestId: "retain-before-goal-review", expectedDraftId: resolved.draftId, rows: [{ ...row, selected: false }, row2Reanchored] }, "synthetic-author");
    expect(goalDraft.document.rows[1]).toEqual(resolved.document.rows[1]);
    expect(goalDraft.dependencyStates).toEqual(expect.arrayContaining([expect.objectContaining({ rowId: "row-2", state: "needs_review" })]));
    expect(() => { service.assertCurrent(goalDraft.document); }).toThrow("literature_dependency_stale");
    const oldAbstractLink = requireValue(prep.relations.find(item => item.artifactId === abstract.artifactId && item.entryId === entries[0]));
    state = nextRegister.read({});
    nextRegister.unlink({ requestId: "unlink-unquoted-abstract", expectedRevision: state.revision, entryId: entries[0], linkId: oldAbstractLink.linkId, reason: "Exclude this material from the new preparation" });
    state = nextRegister.read({});
    nextRegister.prepare({ requestId: "prepare-without-abstract", expectedRevision: state.revision, entryIds: entries, extractionGoal: "A different extraction goal" });
    const withoutAbstract = requireValue(nextRegister.read({}).preparations.at(-1)).workflow.config.registerPreparation,
      independent = await service.save({ matrixId, preparation: withoutAbstract, requestId: "explicitly-rebind-without-abstract", expectedDraftId: goalDraft.draftId, rows: [{ ...row2Reanchored, sourcePreparation: withoutAbstract }] }, "synthetic-author"),
      independentSelection = service.selection({ matrixId, draftId: independent.draftId, previewHash: independent.previewHash, reason: "Review the selected source", target: { artifactId: artifact.id, revisionId: finalRevision } }),
      independentCandidate = await service.prepareCandidate(independentSelection);
    review = kernel.createReview("Adopt matrix without abstract", cap);
    review = await kernel.skipAssessment(review.id, review.version, cap);
    review = kernel.prepareEffect(review.id, review.version, { kind: "append_revision", artifactId: artifact.id, expectedCurrentRevision: finalRevision, candidateId: independentCandidate.id, reason: "Explicitly changed scope" }, cap);
    effect = requireValue(review.effectDraft);
    kernel.commitEffect(review.id, review.version, effect.previewHash, requireValue(effect.authorityCommandId), cap);
    const independentRevision = requireValue(kernel.materials(cap).artifacts.find(item => item.id === artifact.id)?.activeRevisionId);
    const forgetAbstract = kernel.previewForgetMaterial(abstract.artifactId, cap);
    kernel.forgetMaterial("forget-unquoted-abstract", forgetAbstract.projectRevision, { artifactId: abstract.artifactId, expectedVersion: forgetAbstract.artifact.version, reason: "Forget synthetic abstract" }, cap);
    expect(() => service.materials.read({ candidateId: savedCandidate.candidate_id })).toThrow();
    expect(service.read({ matrixId }).draftId).toBe(independent.draftId);
    expect(service.matrix({ artifactId: artifact.id, revisionId: independentRevision }).doc.rows.map(item => item.id)).toEqual(["row-2"]);
    expect(() => service.matrix({ artifactId: artifact.id, revisionId: firstRevision })).toThrow();
    const forgetting = kernel.previewForgetMaterial(text.artifactId, cap);
    kernel.forgetMaterial("forget-source", forgetting.projectRevision, { artifactId: text.artifactId, expectedVersion: forgetting.artifact.version, reason: "Forget synthetic source" }, cap);
    expect(() => service.read({ matrixId })).toThrow();
    expect(() => service.matrix({ artifactId: artifact.id, revisionId: independentRevision })).toThrow();
  } finally {
    kernel.close();
    await rm(root, { recursive: true, force: true });
  }
});
