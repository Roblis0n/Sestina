import { expect, it, vi } from "vitest";
import { AgentFault } from "@sestina/research";
import { KernelManuscripts } from "@sestina/core";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { agentFixture } from "./agent-fixture.js";

it("recovers the adopted reply and its sentence-level author basis from the historical draft", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), opinions = new KernelOpinions(f.k.database, f.k.projectId);
    const created = await manuscripts.create({ requestId: "follow-up-manuscript", title: "Synthetic", language: "en" });
    const block = created.manuscript.sections.find(section => section.kind === "abstract")?.blocks[0];
    if (!block) throw Error("missing_block");
    const adopt = async (read: typeof created, requestId: string) => {
      const review = await f.k.manuscriptPrepareAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId,
        previewHash: read.previewHash, requestId, reason: "Synthetic adoption", target: null }, f.cap);
      const effect = review.review.effectDraft;
      if (!effect?.authorityCommandId) throw Error("missing_effect");
      const receipt = f.k.commitEffect(review.review.id, review.review.version, effect.previewHash, effect.authorityCommandId, f.cap);
      return f.k.manuscriptRecordAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId, receiptId: receipt.id }, f.cap);
    };
    const base = await adopt(await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "follow-up-base-edit", edits: [{ blockId: block.id, text: "The sample is limited." }] }), "follow-up-base");
    if (!base.adoption) throw Error("missing_adoption");
    const candidate = await f.k.intakeMaterial({ requestId: "follow-up-comment", name: "Review.txt", mode: "text", text: "Clarify scope." }, f.cap);
    let review = f.k.createReview("Synthetic comment", f.cap);
    review = await f.k.skipAssessment(review.id, review.version, f.cap);
    review = f.k.prepareEffect(review.id, review.version, { kind: "register_material", candidateId: candidate.id, reason: "Synthetic" }, f.cap);
    if (!review.effectDraft?.authorityCommandId) throw Error("missing_effect");
    f.k.commitEffect(review.id, review.version, review.effectDraft.previewHash, review.effectDraft.authorityCommandId, f.cap);
    const sourceArtifact = f.k.materials(f.cap).artifacts.find(artifact => artifact.revisions.some(revision => revision.managedMaterial?.candidateId === candidate.id));
    if (!sourceArtifact?.activeRevisionId) throw Error("missing_source");
    const source = f.k.readMaterialSource({ artifactId: sourceArtifact.id, revisionId: sourceArtifact.activeRevisionId }, f.cap);
    const fragment = source.fragments[0];
    if (!fragment) throw Error("missing_fragment");
    const selected = f.k.readMaterialSource({ artifactId: sourceArtifact.id, revisionId: sourceArtifact.activeRevisionId, fragmentId: fragment.id }, f.cap);
    const opened = await opinions.open({ requestId: "follow-up-open", manuscript: { artifactId: base.adoption.artifactId, revisionId: base.adoption.revisionId,
      receiptId: base.adoption.receiptId, manuscriptId: base.manuscript.manuscriptId, draftId: base.manuscript.draftId },
      comments: [{ sourceRef: selected.sourceRef, start: 0, end: 14 }] });
    const comment = opened.round.comments[0];
    expect(f.k.opinionList(f.cap).find(row => row.roundCandidateId === opened.roundCandidateId)?.manuscriptTitle)
      .toBe(base.manuscript.title);
    if (!comment) throw Error("missing_comment");
    const sentence = "We clarified the scope.", originalText = `${sentence} Additional context.`;
    let view = await opinions.saveDraft({ candidateId: opened.candidateId, expectedDraftId: opened.draftId, requestId: "follow-up-items",
      items: [{ id: "item-one", commentId: comment.id, parentItemId: null, sourceSpan: { start: 0, end: 14, text: "Clarify scope." }, summary: "Clarify scope",
        category: "clarification", target: { status: "unlocated" }, disposition: { kind: "adopt", reason: "Clarify wording" }, workStatus: "not_started",
        taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] }], unprocessed: [], responses: [{ id: "reply-one", itemIds: ["item-one"], text: originalText,
        selected: true, status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }] }, "author");
    const after = await adopt(await manuscripts.save({ manuscriptId: base.manuscript.manuscriptId, draftId: base.manuscript.draftId,
      requestId: "follow-up-after-edit", edits: [{ blockId: block.id, text: "The sample is limited to this setting." }] }), "follow-up-after");
    const comparison = { candidateId: view.candidateId, draftId: view.draftId, manuscriptId: base.manuscript.manuscriptId,
      baseDraftId: base.manuscript.draftId, afterDraftId: after.manuscript.draftId };
    const choice = opinions.authorChoices(comparison).choices.find(entry => entry.fact.kind === "text_change");
    if (!choice) throw Error("missing_choice");
    const link = { ...comparison, itemIds: ["item-one"], choiceIds: [choice.id], reason: "Scope clarified." };
    view = await opinions.authorLinkSave({ ...link, previewHash: opinions.authorLinkPreview(link).previewHash, requestId: "follow-up-link" });
    const association = view.round.authorAssociations?.[0];
    if (!association) throw Error("missing_association");
    const claim = { candidateId: view.candidateId, draftId: view.draftId, responseId: "reply-one", start: 0, end: sentence.length,
      text: sentence, associationIds: [association.id], reason: "This sentence describes the adopted change." };
    view = await opinions.authorClaimSave({ ...claim, previewHash: opinions.authorClaimPreview(claim).previewHash, requestId: "follow-up-claim" });
    const commit = (prepared: Awaited<ReturnType<typeof f.k.prepareOpinionMatrix>>) => {
      const effect = prepared.effectDraft;
      if (!effect?.authorityCommandId) throw Error("missing_effect");
      const receipt = f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, effect.authorityCommandId, f.cap);
      const artifactId = receipt.resultingObjects.find(object => object.kind === "artifact")?.id;
      const revisionId = receipt.resultingObjects.find(object => object.kind === "revision")?.id;
      if (!artifactId || !revisionId) throw Error("missing_result");
      return { artifactId, revisionId, receiptId: receipt.id };
    };
    const matrix = commit(await f.k.prepareOpinionMatrix({ candidateId: view.candidateId, draftId: view.draftId,
      requestId: "follow-up-matrix", reason: "Adopt matrix" }, f.cap));
    const adoptedDraftId = view.draftId;
    const adoptedReply = commit(await f.k.prepareOpinionReplies({ candidateId: view.candidateId, draftId: view.draftId, matrix,
      scope: ["item-one"], requestId: "follow-up-reply", reason: "Adopt reply" }, f.cap));
    view = await opinions.saveFollowUp({ candidateId: view.candidateId, expectedDraftId: view.draftId, itemId: "item-one", action: "end", requestId: "follow-up-end" }, "author");
    view = await opinions.saveDraft({ candidateId: view.candidateId, expectedDraftId: view.draftId, requestId: "follow-up-change-current",
      items: view.round.items, unprocessed: view.round.unprocessed,
      responses: view.round.responses.map(response => ({ ...response, text: "The current draft has changed." })) }, "author");
    const laterReply = commit(await f.k.prepareOpinionReplies({ candidateId: view.candidateId, draftId: view.draftId, matrix,
      scope: ["item-one"], requestId: "follow-up-later-reply", reason: "Adopt later reply" }, f.cap));
    const result = opinions.followUpReplies({ candidateId: view.candidateId, itemId: "item-one" });
    const historical = result.replies.find(reply => reply.revisionId === adoptedReply.revisionId);
    expect(historical).toMatchObject({ ...adoptedReply, draftCandidateId: adoptedDraftId, responseId: "reply-one", text: originalText,
      authorClaimBindings: [expect.objectContaining({ kind: "author_basis", text: sentence, referenceId: association.id })],
      authorAssociations: [association], authorBasisIssues: [] });
    expect(result.unavailableReplies).toEqual([]);
    expect(result.replies.find(reply => reply.revisionId === laterReply.revisionId)).toMatchObject({
      draftCandidateId: view.draftId, responseId: "reply-one", text: "The current draft has changed.", authorClaimBindings: [],
    });
    expect(view.round.responses[0]?.bindingHistory).toEqual(historical?.authorClaimBindings);
    const newText = "The current draft";
    const reconfirm = { ...claim, draftId: view.draftId, text: newText, end: newText.length, reason: "The new passage refers to the same source." };
    const previewHash = opinions.authorClaimPreview(reconfirm).previewHash;
    const confirmed = await opinions.authorClaimSave({ ...reconfirm, previewHash, requestId: "follow-up-confirm-new" });
    expect(confirmed.round.responses[0]).toMatchObject({ text: "The current draft has changed.", status: "needs_calibration",
      claimBindings: [expect.objectContaining({ start: 0, end: newText.length, text: newText, referenceId: association.id })],
      bindingHistory: historical?.authorClaimBindings });
    expect(confirmed.round.followUpHistory).toEqual(view.round.followUpHistory);
    expect(opinions.followUpReplies({ candidateId: view.candidateId, itemId: "item-one" })).toEqual(result);
    await expect(opinions.authorClaimSave({ ...reconfirm, previewHash, requestId: "stale-follow-up-confirm" })).rejects.toThrow();

    const internal = opinions as unknown as { verifyAuthorFact: () => void; matrixReceipt: (...args: string[]) => unknown };
    const verify = vi.spyOn(internal, "verifyAuthorFact").mockImplementation(() => { throw new AgentFault("material_unavailable"); });
    const missingBasis = opinions.followUpReplies({ candidateId: view.candidateId, itemId: "item-one" });
    expect(missingBasis.unavailableReasons).toContain("material_unavailable");
    expect(missingBasis.replies.find(reply => reply.revisionId === adoptedReply.revisionId)).toMatchObject({ text: originalText,
      authorBasisIssues: [{ associationId: association.id, reason: "material_unavailable" }] });
    verify.mockRestore();
    const receipt = vi.spyOn(internal, "matrixReceipt").mockImplementation(() => { throw new AgentFault("receipt_missing"); });
    const missingReply = opinions.followUpReplies({ candidateId: view.candidateId, itemId: "item-one" });
    expect(missingReply.unavailableReplies).toContainEqual({ ...adoptedReply, responseId: "reply-one", reason: "receipt_missing" });
    receipt.mockRestore();
  } finally {
    await f.close();
  }
}, 60_000);
