import { expect, it } from "vitest";
import { createProjectStateBackup, openResearchDeliberationKernel, previewProjectStateRestore } from "@sestina/core";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { manuscriptAuthorEvidenceFixture } from "./manuscript-author-evidence-fixture.js";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("synthetic_fixture_missing");
  return value;
}

it("preserves an explicitly selected author excerpt on reopen but cannot recover its access after forget", async () => {
  const f = await manuscriptAuthorEvidenceFixture();
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const created = await f.manuscripts.create({ requestId: "author-privacy-create", title: "Synthetic evidence reply", language: "en" });
    const section = required(created.manuscript.sections.find(row => row.kind === "discussion")), blockId = "author-privacy-block";
    const block = { id: blockId, kind: "prose", basis: "author_claim", text: "The selected observation is bounded to this study.",
      sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" };
    const written = await f.manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "author-privacy-write",
      document: { ...created.manuscript, sections: created.manuscript.sections.map(row => row.id === section.id ? { ...row, blocks: [...row.blocks, block] } : row) } });
    const row = required(f.evidence.choices({ matrix: f.matrix }).rows.find(item => item.rowId === "first-row")), excerpt = required(row.excerpts[0]);
    const evidenceInput = { manuscriptId: written.manuscript.manuscriptId, draftId: written.manuscript.draftId,
      selections: [{ blockId, matrix: f.matrix, rowId: row.rowId, excerptKeys: [excerpt.excerptKey], reason: "Select this exact passage" }],
      textKind: "synthesis", relationReason: "The author states the observation's limited scope." };
    const evidencePreview = f.manuscripts.authorEvidencePreview(evidenceInput), bound = await f.manuscripts.authorEvidenceSave({ ...evidenceInput,
      previewHash: evidencePreview.previewHash, requestId: "author-privacy-bind-evidence" });
    const prepared = await f.kernel.manuscriptPrepareAdoption({ manuscriptId: written.manuscript.manuscriptId, draftId: bound.manuscript.draftId,
      previewHash: bound.previewHash, requestId: "author-privacy-adoption", reason: "Accept the synthetic manuscript", target: null }, f.cap);
    const effect = required(prepared.review.effectDraft), receipt = f.kernel.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
    const adopted = await f.kernel.manuscriptRecordAdoption({ manuscriptId: written.manuscript.manuscriptId, draftId: bound.manuscript.draftId, receiptId: receipt.id }, f.cap),
      adoption = required(adopted.adoption), source = f.kernel.readMaterialSource(f.abstract, f.cap), fragment = required(source.fragments[0]),
      selected = f.kernel.readMaterialSource({ ...f.abstract, fragmentId: fragment.id }, f.cap), commentText = "The abstract alone";
    const opinions = new KernelOpinions(f.kernel.database, f.kernel.projectId);
    const opened = await opinions.open({ requestId: "author-privacy-opinion", manuscript: { artifactId: adoption.artifactId, revisionId: adoption.revisionId,
      receiptId: adoption.receiptId, manuscriptId: adopted.manuscript.manuscriptId, draftId: adopted.manuscript.draftId },
      comments: [{ sourceRef: selected.sourceRef, start: 0, end: commentText.length }] });
    const comment = required(opened.round.comments[0]), responseText = "We explain the limited observation.";
    let view = await opinions.saveDraft({ candidateId: opened.candidateId, expectedDraftId: opened.draftId, requestId: "author-privacy-item",
      items: [{ id: "author-privacy-item", commentId: comment.id, parentItemId: null, sourceSpan: { start: 0, end: commentText.length, text: commentText },
        summary: "Explain this observation", category: "clarification", target: { status: "unlocated" }, disposition: { kind: "explain", reason: "No change needed" },
        workStatus: "not_started", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] }], unprocessed: [], responses: [
        { id: "author-privacy-reply", itemIds: ["author-privacy-item"], selected: true, text: responseText,
          status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] },
      ] }, "author");
    const comparison = { candidateId: view.candidateId, draftId: view.draftId, manuscriptId: adopted.manuscript.manuscriptId,
      baseDraftId: adopted.manuscript.draftId, afterDraftId: adopted.manuscript.draftId, mode: "current_excerpt" },
      choice = required(opinions.authorChoices(comparison).choices.find(item => item.fact.kind === "current_excerpt" && item.fact.blockId === blockId)),
      link = { ...comparison, itemIds: ["author-privacy-item"], choiceIds: [choice.id], reason: "Use the already cited observation as context." },
      linkPreview = opinions.authorLinkPreview(link);
    view = await opinions.authorLinkSave({ ...link, previewHash: linkPreview.previewHash, requestId: "author-privacy-link" });
    const association = required(view.round.authorAssociations?.[0]);
    expect(association.fact.kind).toBe("current_excerpt");
    const claimInput = { candidateId: view.candidateId, draftId: view.draftId, responseId: "author-privacy-reply", start: 0, end: responseText.length,
      text: responseText, associationIds: [association.id], reason: "The author selects this existing excerpt as context." },
      claimPreview = opinions.authorClaimPreview(claimInput);
    view = await opinions.authorClaimSave({ ...claimInput, previewHash: claimPreview.previewHash, requestId: "author-privacy-claim" });
    const roundId = view.candidateId, draftId = view.draftId;
    f.kernel.close();
    const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    const loaded = new KernelOpinions(reopened.database, reopened.projectId).read({ candidateId: roundId, draftId });
    expect(loaded.round.responses[0]?.claimBindings).toHaveLength(1);
    expect(loaded.round.authorAssociations?.[0]?.fact.kind).toBe("current_excerpt");
    const forgotten = reopened.previewForgetMaterial(f.material.artifactId, f.cap);
    reopened.forgetMaterial("author-privacy-forget", forgotten.projectRevision, { artifactId: f.material.artifactId,
      expectedVersion: forgotten.artifact.version, reason: "Withdraw access to the selected synthetic evidence" }, f.cap);
    reopened.close(); reopened = undefined;
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    expect(() => new KernelOpinions(required(reopened).database, required(reopened).projectId).read({ candidateId: roundId, draftId })).toThrow();
    reopened.close(); reopened = undefined;
    expect(await previewProjectStateRestore({ projectRoot: f.root, backupId: backup.value.backupId, kernelRecovery: true }))
      .toMatchObject({ ok: false, error: { recoveryReason: "privacy_history_mismatch" } });
  } finally { reopened?.close(); await f.close(); }
});
