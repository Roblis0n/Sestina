import { strict as assert } from "node:assert";
import { expect, it } from "vitest";
import { openResearchDeliberationKernel } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

it("persists separate author follow-up decisions per item through a project reopen", async () => {
  const f = await agentFixture();
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const sourceRef = f.source.sourceRef;
    assert(sourceRef);
    const opened = await f.k.opinionOpen({ requestId: "followup-open",
      manuscript: { artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId },
      comments: [{ sourceRef, start: 0, end: f.source.text.length }] }, f.cap);
    const comment = opened.round.comments[0];
    assert(comment);
    const items = ["first", "second", "fifth"].map((id) => ({ id: `followup-${id}`, commentId: comment.id,
      parentItemId: null, sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: id,
      category: "clarification", target: { status: "unlocated" },
      disposition: { kind: "explain", reason: "Explained" }, workStatus: "blocked",
      taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] }));
    const response = { id: "followup-response", itemIds: ["followup-fifth"], selected: true,
      text: "The overall denominator remains unchanged.", status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] };
    const saved = await f.k.opinionSave({ candidateId: opened.candidateId, expectedDraftId: opened.draftId,
      requestId: "followup-items", items, unprocessed: [], responses: [response] }, f.cap);
    expect(saved.round.followUpHistory ?? []).toEqual([]);
    const commit = (review: Awaited<ReturnType<typeof f.k.prepareOpinionMatrix>>) => {
      const effect = review.effectDraft;
      assert(effect?.authorityCommandId);
      return f.k.commitEffect(review.id, review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    };
    const matrixReceipt = commit(await f.k.prepareOpinionMatrix({ candidateId: opened.candidateId, draftId: saved.draftId,
      requestId: "followup-matrix", reason: "Adopt the opinion matrix." }, f.cap));
    const matrixArtifactId = matrixReceipt.resultingObjects.find(object => object.kind === "artifact")?.id;
    const matrixRevisionId = matrixReceipt.resultingObjects.find(object => object.kind === "revision")?.id;
    assert(matrixArtifactId && matrixRevisionId);
    const replyReceipt = commit(await f.k.prepareOpinionReplies({ candidateId: opened.candidateId, draftId: saved.draftId,
      requestId: "followup-replies", reason: "Adopt the response.", scope: ["followup-fifth"],
      matrix: { artifactId: matrixArtifactId, revisionId: matrixRevisionId, receiptId: matrixReceipt.id } }, f.cap));
    const replyArtifactId = replyReceipt.resultingObjects.find(object => object.kind === "artifact")?.id;
    const replyRevisionId = replyReceipt.resultingObjects.find(object => object.kind === "revision")?.id;
    assert(replyArtifactId && replyRevisionId);
    const expectedReply = { artifactId: replyArtifactId, revisionId: replyRevisionId, receiptId: replyReceipt.id, draftCandidateId: saved.draftId, adoptedAt: replyReceipt.createdAt,
      responseId: response.id, text: response.text, authorClaimBindings: [], authorAssociations: [], authorBasisIssues: [] };
    expect(f.k.opinionFollowUpReplies({ candidateId: opened.candidateId, itemId: "followup-fifth" }, f.cap).replies).toEqual([expectedReply]);
    expect(f.k.opinionFollowUpReplies({ candidateId: opened.candidateId, itemId: "followup-first" }, f.cap).replies).toEqual([]);
    const request = { candidateId: opened.candidateId, expectedDraftId: saved.draftId, itemId: "followup-fifth",
      action: "end", reason: "The response addresses this question.", requestId: "followup-end" };
    const [ended, duplicate] = await Promise.all([
      f.k.opinionFollowUpSave(request, f.cap), f.k.opinionFollowUpSave(request, f.cap),
    ]);
    expect(duplicate.draftId).toBe(ended.draftId);
    expect(ended.round.items).toEqual(saved.round.items);
    expect(ended.round.followUpHistory).toEqual([expect.objectContaining({ itemId: "followup-fifth", action: "end",
      actorId: "synthetic-user", reason: request.reason, decidedAt: expect.any(String),
      availableReplies: [{ artifactId: replyArtifactId, revisionId: replyRevisionId, receiptId: replyReceipt.id, responseId: response.id }] })]);
    expect((await f.k.opinionFollowUpSave(request, f.cap)).draftId).toBe(ended.draftId);
    await expect(f.k.opinionFollowUpSave({ ...request, reason: "different" }, f.cap)).rejects.toThrow("idempotency_conflict");
    await expect(f.k.opinionFollowUpSave({ ...request, requestId: "followup-stale", itemId: "followup-first" }, f.cap)).rejects.toThrow("stale_revision");
    f.k.close();
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    const loaded = reopened.opinionRead({ candidateId: opened.candidateId }, f.cap);
    expect(loaded.round.followUpHistory).toEqual(ended.round.followUpHistory);
    expect(reopened.opinionFollowUpReplies({ candidateId: opened.candidateId, itemId: "followup-fifth" }, f.cap).replies).toEqual([expectedReply]);
    const resumed = await reopened.opinionFollowUpSave({ candidateId: opened.candidateId, expectedDraftId: loaded.draftId,
      itemId: "followup-fifth", action: "resume", reason: "Further checking is needed.", requestId: "followup-resume" }, f.cap);
    expect(resumed.round.items).toEqual(saved.round.items);
    expect(resumed.round.followUpHistory?.map(row => [row.itemId, row.action, row.reason])).toEqual([
      ["followup-fifth", "end", request.reason], ["followup-fifth", "resume", "Further checking is needed."]]);
    const updated = await reopened.opinionSave({ candidateId: opened.candidateId, expectedDraftId: resumed.draftId,
      requestId: "followup-unrelated-edit", items: resumed.round.items, unprocessed: resumed.round.unprocessed,
      responses: resumed.round.responses }, f.cap);
    expect(updated.round.followUpHistory).toEqual(resumed.round.followUpHistory);
    expect(reopened.opinionRead({ candidateId: opened.candidateId, draftId: saved.draftId }, f.cap).round.followUpHistory ?? []).toEqual([]);
  } finally {
    reopened?.close();
    await f.close();
  }
});
