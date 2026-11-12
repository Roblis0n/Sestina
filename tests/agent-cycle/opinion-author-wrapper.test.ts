import { expect, it } from "vitest";
import { KernelManuscripts } from "@sestina/core";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { agentFixture } from "./agent-fixture.js";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("synthetic_fixture_missing");
  return value;
}

it("validates adopted versions, concurrent author associations and exact repeated reply ranges", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), opinions = new KernelOpinions(f.k.database, f.k.projectId);
    const created = await manuscripts.create({ requestId: "author-wrapper-create", title: "Synthetic author reply", language: "en" });
    const block = required(created.manuscript.sections.find(section => section.kind === "abstract")?.blocks[0]);
    async function adopt(read: typeof created, requestId: string) {
      const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId,
        previewHash: read.previewHash, requestId, reason: "Adopt this synthetic manuscript", target: null }, f.cap);
      const effect = required(prepared.review.effectDraft);
      const receipt = f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
      return f.k.manuscriptRecordAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId, receiptId: receipt.id }, f.cap);
    }
    const base = await adopt(await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "author-wrapper-base-text", edits: [{ blockId: block.id, text: "The sample is limited." }] }), "author-wrapper-adopt-base");
    const adoption = required(base.adoption), commentText = "Clarify scope. Explain limits.";
    const candidate = await f.k.intakeMaterial({ requestId: "author-wrapper-comment", name: "Review.txt", mode: "text", text: commentText }, f.cap);
    let review = f.k.createReview("Synthetic comment", f.cap);
    review = await f.k.skipAssessment(review.id, review.version, f.cap);
    review = f.k.prepareEffect(review.id, review.version, { kind: "register_material", candidateId: candidate.id, reason: "Synthetic" }, f.cap);
    const effect = required(review.effectDraft);
    f.k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
    const commentArtifact = required(f.k.materials(f.cap).artifacts.find(artifact => artifact.revisions.some(revision => revision.managedMaterial?.candidateId === candidate.id)));
    const revisionId = required(commentArtifact.activeRevisionId), source = f.k.readMaterialSource({ artifactId: commentArtifact.id, revisionId }, f.cap),
      fragment = required(source.fragments[0]), selected = f.k.readMaterialSource({ artifactId: commentArtifact.id, revisionId, fragmentId: fragment.id }, f.cap);
    const opened = await opinions.open({ requestId: "author-wrapper-open", manuscript: { artifactId: adoption.artifactId, revisionId: adoption.revisionId,
      receiptId: adoption.receiptId, manuscriptId: base.manuscript.manuscriptId, draftId: base.manuscript.draftId },
      comments: [{ sourceRef: selected.sourceRef, start: 0, end: commentText.length }] });
    const comment = required(opened.round.comments[0]), sentence = "We clarified 😀.", reply = `${sentence} ${sentence}`;
    const item = (id: string, start: number, text: string) => ({ id, commentId: comment.id, parentItemId: null,
      sourceSpan: { start, end: start + text.length, text }, summary: text, category: "clarification", target: { status: "unlocated" },
      disposition: { kind: "adopt", reason: "Clarify wording" }, workStatus: "not_started", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] });
    let view = await opinions.saveDraft({ candidateId: opened.candidateId, expectedDraftId: opened.draftId, requestId: "author-wrapper-items",
      items: [item("item-one", 0, "Clarify scope."), item("item-two", 15, "Explain limits.")], unprocessed: [], responses: [
        { id: "reply-one", itemIds: ["item-one"], text: reply, selected: true, status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] },
        { id: "reply-two", itemIds: ["item-two"], text: "The scope is limited.", selected: true, status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] },
      ] }, "author");
    const unadopted = await manuscripts.save({ manuscriptId: base.manuscript.manuscriptId, draftId: base.manuscript.draftId,
      requestId: "author-wrapper-edit", edits: [{ blockId: block.id, text: "The sample is limited to this setting." }] });
    const comparison = { candidateId: view.candidateId, draftId: view.draftId, manuscriptId: base.manuscript.manuscriptId,
      baseDraftId: base.manuscript.draftId, afterDraftId: unadopted.manuscript.draftId };
    expect(() => opinions.authorChoices(comparison)).toThrow("authority_required");
    const after = await adopt(unadopted, "author-wrapper-adopt-after");
    const choice = required(opinions.authorChoices(comparison).choices.find(entry => entry.fact.kind === "text_change"));
    const link = { ...comparison, itemIds: ["item-one"], choiceIds: [choice.id], reason: "The author relates this exact wording change." };
    expect(() => opinions.authorLinkPreview({ ...link, choiceIds: ["forged"] })).toThrow();
    expect(() => opinions.authorLinkPreview({ ...link, itemIds: ["wrong-item"] })).toThrow();
    const stalePreview = opinions.authorLinkPreview(link);
    view = await opinions.saveDraft({ candidateId: view.candidateId, expectedDraftId: view.draftId, requestId: "author-wrapper-intervening",
      items: view.round.items, unprocessed: view.round.unprocessed, responses: view.round.responses }, "author");
    await expect(opinions.authorLinkSave({ ...link, previewHash: stalePreview.previewHash, requestId: "author-wrapper-stale" })).rejects.toThrow("stale_revision");
    const currentLink = { ...link, draftId: view.draftId }, linkPreview = opinions.authorLinkPreview(currentLink);
    const [linked, duplicate] = await Promise.all([
      opinions.authorLinkSave({ ...currentLink, previewHash: linkPreview.previewHash, requestId: "author-wrapper-link" }),
      opinions.authorLinkSave({ ...currentLink, previewHash: linkPreview.previewHash, requestId: "author-wrapper-link" }),
    ]);
    expect(linked.draftId).toBe(duplicate.draftId);
    expect(linked.round.authorAssociations).toHaveLength(1);
    await expect(opinions.authorLinkSave({ ...currentLink, reason: "Different request", previewHash: linkPreview.previewHash, requestId: "author-wrapper-link" })).rejects.toThrow("idempotency_conflict");

    const sameLink = { ...currentLink, draftId: linked.draftId }, samePreview = opinions.authorLinkPreview(sameLink),
      noop = await opinions.authorLinkSave({ ...sameLink, previewHash: samePreview.previewHash, requestId: "author-wrapper-noop" });
    expect(noop.round.authorAssociations).toHaveLength(1);
    await expect(opinions.authorLinkSave({ ...sameLink, reason: "Changed replay", previewHash: samePreview.previewHash, requestId: "author-wrapper-noop" })).rejects.toThrow("idempotency_conflict");
    const revisedLink = { ...sameLink, draftId: noop.draftId, reason: "Updated explanation of the author's choice." }, revisedPreview = opinions.authorLinkPreview(revisedLink);
    view = await opinions.authorLinkSave({ ...revisedLink, previewHash: revisedPreview.previewHash, requestId: "author-wrapper-reason-update" });
    expect(view.round.authorAssociations).toHaveLength(1);
    expect(view.round.authorAssociations?.[0]?.reason).toBe(revisedLink.reason);
    expect(view.round.authorAssociationHistory).toEqual([expect.objectContaining({ reason: link.reason })]);
    const association = required(view.round.authorAssociations?.[0]);
    let claimInput = { candidateId: view.candidateId, draftId: view.draftId, responseId: "reply-one", start: 0, end: sentence.length,
      text: sentence, associationIds: [association.id], reason: "This sentence describes this particular change." };
    expect(() => opinions.authorClaimPreview({ ...claimInput, responseId: "reply-two", text: "The scope is limited.", end: "The scope is limited.".length })).toThrow("relation_mismatch");
    expect(() => opinions.authorClaimPreview({ ...claimInput, associationIds: ["forged"] })).toThrow();
    const split = sentence.indexOf("😀") + 1;
    expect(() => opinions.authorClaimPreview({ ...claimInput, start: split, end: split + 1, text: reply.slice(split, split + 1) })).toThrow();
    const secondLink = { ...revisedLink, draftId: view.draftId, itemIds: ["item-two"], reason: "This change also addresses the second opinion." },
      secondLinkPreview = opinions.authorLinkPreview(secondLink);
    view = await opinions.authorLinkSave({ ...secondLink, previewHash: secondLinkPreview.previewHash, requestId: "author-wrapper-link-second-item" });
    expect(view.round.authorAssociations).toHaveLength(2);
    const secondAssociation = required(view.round.authorAssociations?.find(entry => entry.itemId === "item-two"));
    expect(secondAssociation.fact).toEqual(association.fact);
    expect(secondAssociation.id).not.toBe(association.id);
    const secondText = "The scope is limited.", secondClaim = { candidateId: view.candidateId, draftId: view.draftId, responseId: "reply-two",
      start: 0, end: secondText.length, text: secondText, associationIds: [secondAssociation.id], reason: "Describe the same change for this opinion." },
      secondPreview = opinions.authorClaimPreview(secondClaim);
    view = await opinions.authorClaimSave({ ...secondClaim, previewHash: secondPreview.previewHash, requestId: "author-wrapper-claim-second" });
    claimInput = { ...claimInput, draftId: view.draftId };
    const claimPreview = opinions.authorClaimPreview(claimInput);
    view = await opinions.authorClaimSave({ ...claimInput, previewHash: claimPreview.previewHash, requestId: "author-wrapper-claim" });
    const beforeDeletion = required(view.round.responses.find(response => response.id === "reply-one")), originalBinding = required(beforeDeletion.claimBindings[0]);
    expect(originalBinding.start).toBe(0);
    expect(() => opinions.saveDraft({ candidateId: view.candidateId, expectedDraftId: view.draftId, requestId: "author-wrapper-forgery",
      items: view.round.items, unprocessed: view.round.unprocessed, responses: view.round.responses.map(response => response.id === "reply-one"
        ? { ...response, claimBindings: response.claimBindings.map(binding => ({ ...binding, referenceId: "forged" })) } : response) }, "author")).toThrow();
    const edited = await opinions.saveDraft({ candidateId: view.candidateId, expectedDraftId: view.draftId, requestId: "author-wrapper-delete-first-repeated",
      items: view.round.items, unprocessed: view.round.unprocessed, responses: view.round.responses.map(response => response.id === "reply-one"
        ? { ...response, text: sentence } : response) }, "author");
    const first = required(edited.round.responses.find(response => response.id === "reply-one"));
    expect(first.claimBindings).toHaveLength(0);
    expect(first.bindingHistory).toEqual([expect.objectContaining({ id: originalBinding.id })]);
    const unaffected = required(edited.round.responses.find(response => response.id === "reply-two"));
    expect(unaffected.text).toBe(secondText);
    expect(unaffected.claimBindings).toHaveLength(1);
    const reassigned = await opinions.saveDraft({ candidateId: edited.candidateId, expectedDraftId: edited.draftId, requestId: "author-wrapper-reassign-item",
      items: edited.round.items, unprocessed: edited.round.unprocessed, responses: edited.round.responses.map(response => response.id === "reply-two"
        ? { ...response, itemIds: ["item-one"] } : response) }, "author");
    const reassignedResponse = required(reassigned.round.responses.find(response => response.id === "reply-two"));
    expect(reassignedResponse.text).toBe(secondText);
    expect(reassignedResponse.claimBindings).toHaveLength(0);
    expect(reassignedResponse.bindingHistory).toEqual([expect.objectContaining({ id: unaffected.claimBindings[0]?.id })]);
    expect(after.manuscript.draftId).toBe(unadopted.manuscript.draftId);
  } finally { await f.close(); }
});
