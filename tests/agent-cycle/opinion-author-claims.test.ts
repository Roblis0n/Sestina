import { expect, it } from "vitest";
import { KernelManuscripts, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { ToolBroker } from "../../packages/application/src/agent/tool-broker.js";
import { agentFixture } from "./agent-fixture.js";

it("binds the second identical author sentence to an adopted local change without certifying the whole reply", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), opinions = new KernelOpinions(f.k.database, f.k.projectId);
    const created = await manuscripts.create({ requestId: "author-claim-create", title: "Synthetic author reply", language: "en" });
    const block = created.manuscript.sections.find(s => s.kind === "abstract")?.blocks[0];
    if (!block) throw Error("missing_block");
    async function adopt(read: typeof created, requestId: string) {
      const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId,
        previewHash: read.previewHash, requestId, reason: "Synthetic adoption", target: null }, f.cap);
      const effect = prepared.review.effectDraft;
      if (!effect?.authorityCommandId) throw Error("missing_effect");
      const receipt = f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, effect.authorityCommandId, f.cap);
      return f.k.manuscriptRecordAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId, receiptId: receipt.id }, f.cap);
    }
    const base = await adopt(await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "author-claim-text", edits: [{ blockId: block.id, text: "The sample is limited." }] }), "author-claim-base");
    const adoption = base.adoption;
    if (!adoption) throw Error("missing_adoption");
    const candidate = await f.k.intakeMaterial({ requestId: "author-claim-comment", name: "Review.txt", mode: "text", text: "Clarify scope." }, f.cap);
    let review = f.k.createReview("Synthetic comment", f.cap);
    review = await f.k.skipAssessment(review.id, review.version, f.cap);
    review = f.k.prepareEffect(review.id, review.version, { kind: "register_material", candidateId: candidate.id, reason: "Synthetic" }, f.cap);
    const effect = review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("missing_effect");
    f.k.commitEffect(review.id, review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const commentArtifact = f.k.materials(f.cap).artifacts.find(a => a.revisions.some(r => r.managedMaterial?.candidateId === candidate.id));
    if (!commentArtifact?.activeRevisionId) throw Error("missing_comment");
    const source = f.k.readMaterialSource({ artifactId: commentArtifact.id, revisionId: commentArtifact.activeRevisionId }, f.cap);
    const fragment = source.fragments[0];
    if (!fragment) throw Error("missing_fragment");
    const selected = f.k.readMaterialSource({ artifactId: commentArtifact.id, revisionId: commentArtifact.activeRevisionId, fragmentId: fragment.id }, f.cap);
    const opened = await opinions.open({ requestId: "author-claim-open", manuscript: { artifactId: adoption.artifactId, revisionId: adoption.revisionId,
      receiptId: adoption.receiptId, manuscriptId: base.manuscript.manuscriptId, draftId: base.manuscript.draftId },
      comments: [{ sourceRef: selected.sourceRef, start: 0, end: 14 }] });
    const comment = opened.round.comments[0];
    if (!comment) throw Error("missing_comment");
    const sentence = "We clarified the scope.", text = `${sentence} ${sentence} These observations prove a mechanism.`;
    let view = await opinions.saveDraft({ candidateId: opened.candidateId, expectedDraftId: opened.draftId, requestId: "author-claim-items",
      items: [{ id: "item-one", commentId: comment.id, parentItemId: null, sourceSpan: { start: 0, end: 14, text: "Clarify scope." }, summary: "Clarify scope",
        category: "clarification", target: { status: "unlocated" }, disposition: { kind: "adopt", reason: "Clarify wording" }, workStatus: "not_started",
        taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] }], unprocessed: [], responses: [{ id: "reply-one", itemIds: ["item-one"], text,
        selected: true, status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }] }, "author");
    const after = await adopt(await manuscripts.save({ manuscriptId: base.manuscript.manuscriptId, draftId: base.manuscript.draftId,
      requestId: "author-claim-revision", edits: [{ blockId: block.id, text: "The sample is limited to this setting." }] }), "author-claim-after");
    const comparison = { candidateId: view.candidateId, draftId: view.draftId, manuscriptId: base.manuscript.manuscriptId,
      baseDraftId: base.manuscript.draftId, afterDraftId: after.manuscript.draftId };
    const choices = opinions.authorChoices(comparison);
    const choice = choices.choices.find(c => c.fact.kind === "text_change");
    if (!choice) throw Error("missing_change");
    const link = { ...comparison, itemIds: ["item-one"], choiceIds: [choice.id], reason: "Scope clarified in the adopted manuscript." };
    const preview = opinions.authorLinkPreview(link);
    view = await opinions.authorLinkSave({ ...link, previewHash: preview.previewHash, requestId: "author-claim-link" });
    const association = view.round.authorAssociations?.[0];
    if (!association) throw Error("missing_association");
    const input = { candidateId: view.candidateId, draftId: view.draftId, responseId: "reply-one", start: sentence.length + 1,
      end: sentence.length * 2 + 1, text: sentence, associationIds: [association.id], reason: "This exact sentence describes the selected change." };
    const claim = opinions.authorClaimPreview(input);
    expect(() => opinions.authorClaimPreview({ ...input, start: input.start + 1 })).toThrow();
    const saved = await opinions.authorClaimSave({ ...input, previewHash: claim.previewHash, requestId: "author-claim-bind" });
    expect(saved.round.responses[0]?.claimBindings).toEqual([expect.objectContaining({ kind: "author_basis", start: input.start, text: sentence })]);
    expect(saved.round.responses[0]?.status).toBe("needs_calibration");
    expect(saved.round.responses[0]?.unverifiedClaims.length).toBeGreaterThan(0);
    const repeated = await opinions.authorClaimSave({ ...input, previewHash: claim.previewHash, requestId: "author-claim-bind" });
    expect(repeated.draftId).toBe(saved.draftId);
    await expect(async () => opinions.saveDraft({ candidateId: saved.candidateId, expectedDraftId: saved.draftId, requestId: "author-claim-forged",
      items: saved.round.items, unprocessed: [], responses: saved.round.responses.map(r => ({ ...r, claimBindings: r.claimBindings.map(b => ({ ...b, referenceId: "forged" })) })) }, "author")).rejects.toThrow();
    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: saved.candidateId, draftId: saved.draftId,
      requestId: "author-claim-matrix-review", reason: "Adopt synthetic opinion matrix" }, f.cap);
    const commit = (review: typeof matrixReview) => {
      const effect = review.effectDraft;
      if (!effect?.authorityCommandId) throw Error("missing_effect");
      const receipt = f.k.commitEffect(review.id, review.version, effect.previewHash, effect.authorityCommandId, f.cap),
        artifactId = receipt.resultingObjects.find(row => row.kind === "artifact")?.id,
        revisionId = receipt.resultingObjects.find(row => row.kind === "revision")?.id;
      if (!artifactId || !revisionId) throw Error("missing_result");
      return { artifactId, revisionId, receiptId: receipt.id };
    };
    const matrix = commit(matrixReview);
    const replyTask = { candidateId: saved.candidateId, draftId: saved.draftId, matrix,
      scope: ["item-one"], evidenceRefs: [], selectedResults: [] };
    expect(() => f.k.opinionReplyInput({ ...replyTask, outbound: true }, f.cap)).toThrow("opinion_author_basis_local_only");
    const authorAssociationIds = [association.id];
    const taskPreview = f.k.opinionReplyContextPreview({ ...replyTask, authorAssociationIds }, f.cap);
    expect(taskPreview.context.items).toEqual([expect.objectContaining({ id: "item-one", text: "Clarify scope.", reason: "Clarify wording" })]);
    expect(taskPreview.context.authorBasis).toEqual([expect.objectContaining({
      id: association.id, itemId: "item-one", reason: "Scope clarified in the adopted manuscript.",
      kind: "text_change", before: expect.objectContaining({ text: "" }), afterText: expect.objectContaining({ text: " to this setting" }),
    })]);
    expect(() => f.k.opinionReplyInput({ ...replyTask, authorAssociationIds, outbound: true }, f.cap)).toThrow("opinion_author_basis_local_only");
    const prepared = f.k.opinionReplyInput({ ...replyTask, authorAssociationIds, previewHash: taskPreview.previewHash, outbound: true }, f.cap);
    expect(prepared.materials).toEqual([]);
    expect(JSON.stringify(prepared.workflow)).not.toContain("The sample is limited.");
    expect(() => f.k.opinionReplyInput({ ...replyTask, authorAssociationIds, previewHash: "f".repeat(64), outbound: true }, f.cap)).toThrow("opinion_author_basis_local_only");
    const replies = commit(await f.k.prepareOpinionReplies({ candidateId: saved.candidateId, draftId: saved.draftId, matrix,
      scope: ["item-one"], requestId: "author-claim-reply-review", reason: "Adopt the author's own response" }, f.cap));
    if (!after.adoption) throw Error("missing_after_adoption");
    const delivery = opinions.deliverySelection({ manuscriptId: after.manuscript.manuscriptId, draftId: after.manuscript.draftId,
      artifactId: after.adoption.artifactId, revisionId: after.adoption.revisionId, matrix, replies, reportIds: [] });
    expect(delivery.authorAssociations).toHaveLength(1);
    expect(delivery.authorClaimBindings).toHaveLength(1);
    expect(delivery.authorClaimBindings?.[0]?.binding.start).toBe(input.start);
    expect(delivery.authorClaimBindings?.[0]?.binding.text).toBe(sentence);
    expect(delivery.authorClaimBindings?.[0]?.scientificValidity).toBe("not_established");
    expect(delivery.authorClaimBindings?.[0]?.changeFactVerified).toBe(true);
    const exportedFact = delivery.authorAssociations?.[0]?.fact;
    expect(exportedFact?.kind).toBe("text_change");
    if (exportedFact?.kind === "text_change") expect(exportedFact.afterText?.text).toBe(" to this setting");
    expect(delivery.replyText).not.toContain(association.id);
    expect(delivery.replyText).toContain("句级关联仅核对");
    const firstInput = { ...input, draftId: saved.draftId, start: 0, end: sentence.length, reason: "This first occurrence describes the same change." },
      firstPreview = opinions.authorClaimPreview(firstInput), both = await opinions.authorClaimSave({ ...firstInput, previewHash: firstPreview.previewHash, requestId: "author-claim-first" });
    expect(opinions.deliverySelection({ manuscriptId: after.manuscript.manuscriptId, draftId: after.manuscript.draftId,
      artifactId: after.adoption.artifactId, revisionId: after.adoption.revisionId, matrix, replies, reportIds: [] }).currentOpinionStatuses)
      .toContainEqual({ itemId: "item-one", status: "needs_review" });
    const edited = await opinions.saveDraft({ candidateId: both.candidateId, expectedDraftId: both.draftId, requestId: "author-claim-edit-second",
      items: both.round.items, unprocessed: both.round.unprocessed,
      responses: both.round.responses.map(response => ({ ...response, staleReasons: [...response.staleReasons, "A linked opinion or manuscript source changed."],
        text: `${sentence} We further clarified the scope. These observations prove a mechanism.` })) }, "author");
    expect(edited.round.responses[0]?.claimBindings.map(binding => binding.start)).toEqual([0]);
    expect(edited.round.responses[0]?.bindingHistory?.map(binding => binding.start)).toEqual([input.start]);
    expect(edited.round.responses[0]?.staleReasons).not.toContain("A linked opinion or manuscript source changed.");
    const historicalDelivery = opinions.deliverySelection({ manuscriptId: after.manuscript.manuscriptId, draftId: after.manuscript.draftId,
      artifactId: after.adoption.artifactId, revisionId: after.adoption.revisionId, matrix, replies, reportIds: [] });
    expect(historicalDelivery.wordReplySelection.replyRevisionId).toBe(replies.revisionId);
    expect(historicalDelivery.wordReplySelection.items[0]?.response?.text).toBe(text);
    expect(historicalDelivery.wordReplySelection.items[0]?.opinionStatus).toBe("needs_review");
    expect(historicalDelivery.wordReplySelection.items[0]?.calibrationStatus).toBe(edited.round.responses[0]?.status);

    expect(() => f.k.opinionReplyInput({ ...replyTask, authorAssociationIds, previewHash: taskPreview.previewHash, outbound: true }, f.cap)).toThrow("stale_revision");
    const replyScope = { ...f.scope, materials: prepared.materials, tools: ["read_source", "save_candidate"], toolLimits: WORKFLOW_TOOL_LIMITS, workflow: prepared.workflow };
    expect(() => f.runs.verifyScope({ ...replyScope, tools: ["read_source", "save_candidate"], materials: f.scope.materials })).toThrow("opinion_author_basis_local_only");
    const run = f.runs.create({ requestId: "author-claim-pi-reply", projectSessionId: "synthetic", goal: "Draft a response", scope: replyScope });
    f.runs.approve(run.id, run.revision, "author");
    const fence = f.runs.claim(run.id, "coordinator"), broker = new ToolBroker(f.runs, fence);
    const revisedSentence = "We revised the scope.", unsupported = "We reanalyzed the data.";
    const proposal = { associationId: association.id, start: 0, end: revisedSentence.length, text: revisedSentence };
    const result = await broker.call("save-author-reply", "save_candidate", { name: "opinion-reply.json", rootHandle: replyScope.candidateRootHandle, sources: [],
      text: JSON.stringify({ revision: 1, responses: [{ id: "opinion-response", itemIds: ["item-one"], text: `${revisedSentence} ${unsupported}`,
        claimBindings: [], unverifiedClaims: [], authorBasisSuggestions: [proposal] }] }) });
    expect(f.runs.finish(fence).status).toBe("completed");
    const apply = { candidateId: edited.candidateId, draftId: edited.draftId, runId: run.id, agentCandidateId: JSON.parse(result.text).candidateId };
    const applied = await opinions.applyReplyCandidate(apply);
    const modelReply = applied.round.responses.find(row => row.id !== "reply-one")!;
    expect(applied.round.responses.find(row => row.id === "reply-one")?.text).toBe(edited.round.responses[0]?.text);
    expect(modelReply.claimBindings).toEqual([]);
    expect(modelReply.unverifiedClaims.join(" ")).toContain(unsupported);
    expect(applied.replySuggestions[modelReply.id]?.suggestions).toEqual([proposal]);
    const confirmer = { candidateId: applied.candidateId, draftId: applied.draftId, responseId: modelReply.id, ...proposal,
      associationIds: [association.id], suggestion: proposal, reason: "Confirm the exact reply sentence." };
    const { associationId: _associationId, ...confirmation } = confirmer;
    void _associationId;
    const confirmationPreview = opinions.authorClaimPreview(confirmation);
    const confirmed = await opinions.authorClaimSave({ ...confirmation, previewHash: confirmationPreview.previewHash, requestId: "confirm-pi-author-reply" });
    expect(confirmed.round.responses.find(row => row.id === modelReply.id)?.claimBindings).toEqual([expect.objectContaining({ text: revisedSentence, kind: "author_basis" })]);
    expect(confirmed.replySuggestions[modelReply.id]).toBeUndefined();
    const reloaded = await opinions.applyReplyCandidate(apply);
    expect(reloaded.draftId).toBe(confirmed.draftId);
    const forget = f.k.previewForgetMaterial(commentArtifact.id, f.cap);
    f.k.forgetMaterial("author-claim-forget-comment", forget.projectRevision,
      { artifactId: commentArtifact.id, expectedVersion: forget.artifact.version, reason: "Withdraw the selected synthetic comment" }, f.cap);
    expect(f.runs.read(run.id).forgotten).toBe(true);
  } finally { await f.close(); }
});
