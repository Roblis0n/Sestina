import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { createKernelProject, createProjectStateBackup, importBibliography, openResearchDeliberationKernel, previewProjectStateRestore, restoreProjectState, KernelLiteratureRegister } from "@sestina/core";
import { KernelAuthorMatrix } from "@sestina/core";

function required<T>(value: T | null | undefined): T { if (value == null) throw Error("fixture_missing"); return value; }

it("restores identical author history, rejects older drafts and never resurrects forgotten sources", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-author-recovery-")), cap = Object.freeze({});
  const options = { resolveUser: (value: unknown) => value === cap ? { kind: "user" as const, actorId: "synthetic-author" } : undefined };
  await createKernelProject({ projectPath: root, title: "Synthetic author recovery", confirmed: true });
  let kernel = await openResearchDeliberationKernel(root, options);
  try {
    const adopt = async (requestId: string, name: string, text: string) => {
      const candidate = await kernel.intakeMaterial({ requestId, name, mode: "text", text }, cap);
      let review = kernel.createReview(`Synthetic ${name}`, cap);
      review = await kernel.skipAssessment(review.id, review.version, cap);
      review = kernel.prepareEffect(review.id, review.version, { kind: "register_material", candidateId: candidate.id, reason: "Fixture" }, cap);
      const effect = required(review.effectDraft);
      kernel.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
      const artifact = required(kernel.materials(cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidate.id)));
      return { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) };
    };
    const source = await adopt("source", "source.txt", "Synthetic excerpt only."),
      bibData = importBibliography("bibtex", "@article{a,title={Synthetic reference}}"), bib = await adopt("bib", "references.json", JSON.stringify(bibData));
    const register = new KernelLiteratureRegister(kernel.database, kernel.projectId), entryId = required(bibData.entries[0]).id;
    register.sync({ requestId: "sync", expectedRevision: 0, sources: [bib] });
    register.rules({ requestId: "rules", expectedRevision: register.read({}).revision, question: "Synthetic question", rules: "Relevant" });
    register.decide({ requestId: "decide", expectedRevision: register.read({}).revision, entryId, decision: "include", scope: "metadata", reason: "Synthetic" });
    register.link({ requestId: "link", expectedRevision: register.read({}).revision, entryId, ...source, part: "abstract", providedCoverage: "partial", reason: "Synthetic excerpt" });
    register.prepare({ requestId: "prepare", expectedRevision: register.read({}).revision, entryIds: [entryId], extractionGoal: "Collect excerpt" });
    const prep = required(register.read({}).preparations[0]), reference = prep.workflow.config.registerPreparation;
    let service = new KernelAuthorMatrix(kernel.database, kernel.projectId);
    const matrixId = service.open({ preparation: reference }).document.matrixId, linkId = required(prep.relations[0]).linkId;
    const fragmentId = required(service.material({ matrixId, linkId }).fragments[0]).id;
    const row = { id: "row", entryId, linkId, selected: true, fields: { concept: "", context: "", method: "", finding: "", limitations: "" },
      fieldStates: { concept: "pending", context: "pending", method: "not_applicable", finding: "pending", limitations: "pending" },
      note: "first draft", interpretation: "", unverified: [], citations: [{ linkId, fragmentId, start: 0, end: 9, quote: "Synthetic", field: "excerpt" }] };
    const first = await service.save({ matrixId, preparation: reference, requestId: "first", expectedDraftId: null, rows: [row] }, "synthetic-author");
    kernel.close();
    const oldBackup = await createProjectStateBackup({ projectRoot: root, kernelRecovery: true });
    if (!oldBackup.ok) throw Error(JSON.stringify(oldBackup.error));
    kernel = await openResearchDeliberationKernel(root, options);
    service = new KernelAuthorMatrix(kernel.database, kernel.projectId);
    const second = await service.save({ matrixId, preparation: reference, requestId: "second", expectedDraftId: first.draftId, rows: [{ ...row, note: "second draft" }] }, "synthetic-author");
    kernel.close();
    const currentBackup = await createProjectStateBackup({ projectRoot: root, kernelRecovery: true });
    if (!currentBackup.ok) throw Error(JSON.stringify(currentBackup.error));
    expect(await previewProjectStateRestore({ projectRoot: root, backupId: oldBackup.value.backupId, kernelRecovery: true }))
      .toMatchObject({ ok: false, error: { recoveryReason: "execution_history_mismatch" } });
    const restore = { projectRoot: root, backupId: currentBackup.value.backupId, kernelRecovery: true }, preview = await previewProjectStateRestore(restore);
    if (!preview.ok) throw Error(JSON.stringify(preview.error));
    expect(await restoreProjectState({ ...restore, confirmed: true, expectedStateHash: preview.value.currentStateHash, expectedManifestHash: preview.value.manifestHash })).toMatchObject({ ok: true });
    kernel = await openResearchDeliberationKernel(root, options);
    service = new KernelAuthorMatrix(kernel.database, kernel.projectId);
    expect(service.read({ matrixId }).draftId).toBe(second.draftId);
    expect(service.read({ matrixId }).document.rows[0]?.note).toBe("second draft");
    const forgotten = kernel.previewForgetMaterial(source.artifactId, cap);
    kernel.forgetMaterial("forget-source", forgotten.projectRevision, { artifactId: source.artifactId, expectedVersion: forgotten.artifact.version, reason: "Forget synthetic material" }, cap);
    kernel.close();
    expect(await previewProjectStateRestore(restore)).toMatchObject({ ok: false, error: { recoveryReason: "privacy_history_mismatch" } });
  } finally { kernel.close(); await rm(root, { recursive: true, force: true }); }
});
