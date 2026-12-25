import { expect, it, vi } from "vitest";
import { openResearchDeliberationKernel } from "@sestina/core";
import { AgentFault, kernelHash } from "@sestina/research";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { agentFixture } from "./agent-fixture.js";

it("recovers an exact scoped reply Review and keeps unrelated replies and Reviews untouched", async () => {
  const f = await agentFixture();
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const ref = f.source.sourceRef;
    if (!ref) throw Error("missing_source");
    const opened = await f.k.opinionOpen({ requestId: "scoped-review-open",
      manuscript: { artifactId: ref.artifactId, revisionId: ref.revisionId },
      comments: [{ sourceRef: ref, start: 0, end: 8 }, { sourceRef: ref, start: 9, end: 17 }] }, f.cap);
    const [first, second] = opened.round.comments;
    if (!first || !second) throw Error("missing_comment");
    const makeItem = (id: string, comment: typeof first) => ({ id, commentId: comment.id, parentItemId: null,
      sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: id, category: "clarification",
      target: { status: "unlocated" }, disposition: { kind: "adopt", reason: "Author disposition" }, workStatus: "not_started",
      taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] });
    const items = [makeItem("item-one", first), makeItem("item-two", second)];
    const makeResponse = (id: string, itemIds: string[], selected: boolean) => ({ id, itemIds, selected,
      text: `Response ${id}`, status: "needs_calibration", staleReasons: [], claimBindings: [], unverifiedClaims: [] });
    const saved = await f.k.opinionSave({ candidateId: opened.candidateId, expectedDraftId: opened.draftId,
      requestId: "scoped-review-save", items, unprocessed: [], responses: [makeResponse("reply-one", ["item-one"], true),
        makeResponse("reply-unselected", ["item-one"], false), makeResponse("reply-two", ["item-two"], true)] }, f.cap);
    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.candidateId, draftId: saved.draftId,
      requestId: "scoped-review-matrix", reason: "Adopt the dispositions" }, f.cap);
    const effect = matrixReview.effectDraft;
    if (!effect?.authorityCommandId) throw Error("missing_matrix_effect");
    const receipt = f.k.commitEffect(matrixReview.id, matrixReview.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const artifactId = receipt.resultingObjects.find(row => row.kind === "artifact")?.id;
    const revisionId = receipt.resultingObjects.find(row => row.kind === "revision")?.id;
    if (!artifactId || !revisionId) throw Error("missing_matrix");
    const matrix = { artifactId, revisionId, receiptId: receipt.id };
    const otherOpened = await f.k.opinionOpen({ requestId: "scoped-other-open", manuscript: { artifactId: ref.artifactId, revisionId: ref.revisionId },
      comments: [{ sourceRef: ref, start: 0, end: 8 }] }, f.cap);
    const otherComment = otherOpened.round.comments[0];
    if (!otherComment) throw Error("missing_other_comment");
    const otherSaved = await f.k.opinionSave({ candidateId: otherOpened.candidateId, expectedDraftId: otherOpened.draftId,
      requestId: "scoped-other-save", items: [makeItem("other-item", otherComment)], unprocessed: [], responses: [] }, f.cap);
    const unrelated = await f.k.prepareOpinionMatrix({ candidateId: otherOpened.candidateId, draftId: otherSaved.draftId,
      requestId: "scoped-unrelated-matrix-review", reason: "A separate pending matrix Review" }, f.cap);
    const input = { candidateId: opened.candidateId, draftId: saved.draftId, responseId: "reply-one",
      matrix, scope: ["item-one"], reason: "Adopt this reply", requestId: "scoped-reply-first" };
    const projection = f.k.opinionRead({ candidateId: opened.candidateId }, f.cap);
    expect(projection.replySubmissions.find(row => row.responseId === "reply-one")).toMatchObject({
      itemIds: ["item-one"], selectedResponseIds: ["reply-one"], conflictingResponseIds: [], staleReasons: [], canReviewBasis: false,
      applicableMatrices: [expect.objectContaining(matrix)],
    });
    const { responseId: _responseId, ...legacyInput } = input;
    const legacy = await f.k.prepareOpinionReplies({ ...legacyInput, requestId: "legacy-reply-first" }, f.cap);
    const [review, concurrent] = await Promise.all([f.k.prepareOpinionReplies(input, f.cap),
      f.k.prepareOpinionReplies({ ...input, requestId: "scoped-reply-concurrent" }, f.cap)]);
    expect(review.id).toBe(legacy.id);
    expect(concurrent.id).toBe(review.id);
    expect((await f.k.prepareOpinionReplies({ ...input, requestId: "scoped-reply-second" }, f.cap)).id).toBe(review.id);
    f.k.close();
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    const restored = reopened.opinionRead({ candidateId: opened.candidateId }, f.cap);
    expect(restored.pendingReplyReviews).toContainEqual(expect.objectContaining({ reviewId: review.id,
      draftId: saved.draftId, draftVersion: saved.round.version, itemIds: ["item-one"], responseIds: ["reply-one"],
      matrix: expect.objectContaining(matrix), frozenResponses: [expect.objectContaining({ id: "reply-one", text: "Response reply-one" })],
      matchesCurrentDraft: true, canContinue: true }));
    expect(restored.pendingReplyReviews.some(row => row.reviewId === unrelated.id)).toBe(false);
    const unrelatedBefore = reopened.readReview(unrelated.id, f.cap).review;
    expect(unrelatedBefore.terminalOutcome).toBeNull();
    const pending = restored.pendingReplyReviews.find(row => row.reviewId === review.id);
    if (!pending) throw Error("missing_pending");
    const resume = { candidateId: opened.candidateId, resumeReviewId: pending.reviewId, draftId: pending.draftId,
      preparedMaterialId: pending.candidateId, matrixRevisionId: matrix.revisionId, responseId: "reply-one", itemId: "item-one" };
    await expect(reopened.prepareOpinionReplies({ ...resume, itemId: "item-two" }, f.cap)).rejects.toThrow("relation_mismatch");
    await expect(reopened.prepareOpinionReplies({ ...resume, candidateId: otherOpened.candidateId }, f.cap)).rejects.toThrow("relation_mismatch");
    await expect(reopened.prepareOpinionReplies({ ...resume, draftId: otherSaved.draftId }, f.cap)).rejects.toThrow("relation_mismatch");
    await expect(reopened.prepareOpinionReplies({ ...resume, responseId: "reply-two" }, f.cap)).rejects.toThrow("relation_mismatch");
    await expect(reopened.prepareOpinionReplies({ ...resume, reason: "unexpected mixed mode" }, f.cap)).rejects.toThrow("invalid_record");
    expect((await reopened.prepareOpinionReplies(resume, f.cap)).id).toBe(review.id);
    const reviewEffect = review.effectDraft;
    if (!reviewEffect?.authorityCommandId) throw Error("missing_reply_effect");
    const adopted = reopened.commitEffect(review.id, review.version, reviewEffect.previewHash, reviewEffect.authorityCommandId, f.cap);
    expect(reopened.readReview(unrelated.id, f.cap).review).toEqual(unrelatedBefore);
    const replies = reopened.opinionFollowUpReplies({ candidateId: opened.candidateId, itemId: "item-one" }, f.cap);
    expect(replies.replies).toEqual([expect.objectContaining({ responseId: "reply-one", receiptId: adopted.id, adoptedAt: adopted.createdAt })]);
    expect(reopened.opinionFollowUpReplies({ candidateId: opened.candidateId, itemId: "item-two" }, f.cap).replies).toEqual([]);
  } finally { reopened?.close(); await f.close(); }
}, 60_000);

it("fails closed for incomplete reply scope or another selected response sharing an item", async () => {
  const f = await agentFixture();
  try {
    const ref = f.source.sourceRef;
    if (!ref) throw Error("missing_source");
    const opened = await f.k.opinionOpen({ requestId: "scope-conflict-open",
      manuscript: { artifactId: ref.artifactId, revisionId: ref.revisionId },
      comments: [{ sourceRef: ref, start: 0, end: 8 }, { sourceRef: ref, start: 9, end: 17 }] }, f.cap);
    const items = opened.round.comments.map((comment, index) => ({ id: `item-${index}`, commentId: comment.id, parentItemId: null,
      sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: `item-${index}`, category: "clarification",
      target: { status: "unlocated" }, disposition: { kind: "adopt", reason: "Author disposition" }, workStatus: "not_started",
      taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] }));
    const response = (id: string, itemIds: string[]) => ({ id, itemIds, selected: true, text: id,
      status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] });
    const saved = await f.k.opinionSave({ candidateId: opened.candidateId, expectedDraftId: opened.draftId,
      requestId: "scope-conflict-save", items, unprocessed: [], responses: [response("reply-wide", ["item-0", "item-1"]), response("reply-other", ["item-0"])] }, f.cap);
    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.candidateId, draftId: saved.draftId,
      requestId: "scope-conflict-matrix", reason: "Adopt dispositions" }, f.cap);
    const effect = matrixReview.effectDraft;
    if (!effect?.authorityCommandId) throw Error("missing_matrix_effect");
    const receipt = f.k.commitEffect(matrixReview.id, matrixReview.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const artifactId = receipt.resultingObjects.find(row => row.kind === "artifact")?.id;
    const revisionId = receipt.resultingObjects.find(row => row.kind === "revision")?.id;
    if (!artifactId || !revisionId) throw Error("missing_matrix");
    const matrix = { artifactId, revisionId, receiptId: receipt.id };
    const input = { candidateId: opened.candidateId, draftId: saved.draftId, matrix, reason: "Attempt scoped submission",
      responseId: "reply-wide", requestId: "scope-conflict-reply" };
    expect(f.k.opinionRead({ candidateId: opened.candidateId }, f.cap).replySubmissions.find(row => row.responseId === "reply-wide"))
      .toMatchObject({ itemIds: ["item-0", "item-1"], conflictingResponseIds: ["reply-other"] });
    await expect(f.k.prepareOpinionReplies({ ...input, scope: ["item-0"] }, f.cap)).rejects.toThrow("opinion_response_scope");
    await expect(f.k.prepareOpinionReplies({ ...input, scope: ["item-0", "item-1"] }, f.cap)).rejects.toThrow("opinion_response_scope");
    expect(f.k.opinionRead({ candidateId: opened.candidateId }, f.cap).round.responses.filter(row => row.selected).map(row => row.id))
      .toEqual(["reply-wide", "reply-other"]);
    const resolved = await f.k.opinionSave({ candidateId: opened.candidateId, expectedDraftId: saved.draftId,
      requestId: "scope-conflict-resolved", items: saved.round.items, unprocessed: saved.round.unprocessed,
      responses: saved.round.responses.map(row => row.id === "reply-other" ? { ...row, selected: false } : row) }, f.cap);
    const opinions = new KernelOpinions(f.k.database, f.k.projectId);
    const reason = "Adopt the complete response";
    const candidate = await opinions.prepareReplies({ candidateId: opened.candidateId, draftId: resolved.draftId, matrix,
      scope: ["item-0", "item-1"], responseId: "reply-wide", reason });
    const provenance = candidate.material.opinions;
    if (!provenance) throw Error("missing_provenance");
    const invocationId = "replies:scoped:interrupted-before-effect";
    const envelope = { schemaVersion: "1.0.0", projectId: f.k.projectId, suggestion: JSON.stringify({ kind: "opinion_replies",
      roundCandidateId: provenance.roundCandidateId, draftCandidateId: provenance.draftCandidateId, preparedMaterialId: candidate.id,
      itemIds: provenance.itemIds, reason, scientificValidity: "not_established", responseId: "reply-wide" }),
      source: { kind: "host", hostId: "sestina-opinions", invocationId }, createdAt: candidate.createdAt };
    const interrupted = f.k.importReviewEnvelope({ ...envelope, envelopeHash: kernelHash(envelope) }, "opinions");
    expect(interrupted.effectDraft).toBeNull();
    const recoverInput = { candidateId: opened.candidateId, draftId: resolved.draftId, preparedMaterialId: candidate.id,
      resumeReviewId: interrupted.id, matrixRevisionId: matrix.revisionId, responseId: "reply-wide", itemId: "item-0" };
    const resumed = await f.k.prepareOpinionReplies(recoverInput, f.cap);
    expect(resumed.id).toBe(interrupted.id);
    expect(resumed.effectDraft?.payload).toMatchObject({ kind: "register_material", candidateId: candidate.id });
    expect((await f.k.prepareOpinionReplies({ candidateId: opened.candidateId, draftId: resolved.draftId,
      matrix, scope: ["item-0", "item-1"], reason, requestId: "scope-legacy-retry" }, f.cap)).id).toBe(interrupted.id);
    const unrelatedMaterial = await f.k.intakeMaterial({ requestId: "scope-other-material", name: "Other.txt", mode: "text", text: "Other material" }, f.cap);
    let unrelated = f.k.createReview("Adopt unrelated material", f.cap);
    unrelated = await f.k.skipAssessment(unrelated.id, unrelated.version, f.cap);
    unrelated = f.k.prepareEffect(unrelated.id, unrelated.version, { kind: "register_material", candidateId: unrelatedMaterial.id, reason: "Other material" }, f.cap);
    const otherEffect = unrelated.effectDraft;
    if (!otherEffect?.authorityCommandId) throw Error("missing_other_effect");
    f.k.commitEffect(unrelated.id, unrelated.version, otherEffect.previewHash, otherEffect.authorityCommandId, f.cap);
    const stalePending = f.k.opinionRead({ candidateId: opened.candidateId }, f.cap).pendingReplyReviews.find(row => row.reviewId === interrupted.id);
    expect(stalePending).toMatchObject({ canContinue: false, conflictReasons: expect.arrayContaining(["project_revision_changed"]) });
    expect(f.k.readReview(interrupted.id, f.cap).review.status).toBe(resumed.status);
    const replacement = await f.k.prepareOpinionReplies({ candidateId: opened.candidateId, draftId: resolved.draftId,
      matrix, scope: ["item-0", "item-1"], responseId: "reply-wide", reason, requestId: "scope-reprepare" }, f.cap);
    expect(replacement.id).not.toBe(interrupted.id);
    const changed = await f.k.opinionSave({ candidateId: opened.candidateId, expectedDraftId: resolved.draftId,
      requestId: "scope-conflict-later-edit", items: resolved.round.items, unprocessed: resolved.round.unprocessed,
      responses: resolved.round.responses.map(row => row.id === "reply-wide" ? { ...row, text: "A later author draft" } : row) }, f.cap);
    const pending = f.k.opinionRead({ candidateId: opened.candidateId }, f.cap).pendingReplyReviews.find(row => row.reviewId === replacement.id);
    expect(pending).toMatchObject({ draftId: resolved.draftId, matchesCurrentDraft: false, canContinue: true,
      frozenResponses: [expect.objectContaining({ id: "reply-wide", text: "reply-wide" })] });
    expect(changed.round.responses.find(row => row.id === "reply-wide")?.text).toBe("A later author draft");
    await expect(f.k.prepareOpinionReplies(recoverInput, f.cap)).rejects.toThrow("stale_revision");
    const deselected = await f.k.opinionSave({ candidateId: opened.candidateId, expectedDraftId: changed.draftId,
      requestId: "scope-deselected", items: changed.round.items, unprocessed: changed.round.unprocessed,
      responses: changed.round.responses.map(row => row.id === "reply-wide" ? { ...row, selected: false } : row) }, f.cap);
    expect(f.k.opinionRead({ candidateId: opened.candidateId }, f.cap).pendingReplyReviews.find(row => row.reviewId === replacement.id))
      .toMatchObject({ canContinue: false, conflictReasons: expect.arrayContaining(["opinion_binding_changed"]) });
    const deselectedEffect = replacement.effectDraft;
    if (!deselectedEffect?.authorityCommandId) throw Error("missing_deselected_effect");
    expect(() => f.k.commitEffect(replacement.id, replacement.version, deselectedEffect.previewHash, deselectedEffect.authorityCommandId!, f.cap))
      .toThrow("opinion_binding_changed");
    const reselected = await f.k.opinionSave({ candidateId: opened.candidateId, expectedDraftId: deselected.draftId,
      requestId: "scope-reselected", items: deselected.round.items, unprocessed: deselected.round.unprocessed,
      responses: deselected.round.responses.map(row => row.id === "reply-wide" ? { ...row, selected: true } : row) }, f.cap);
    const oldRequest = { candidateId: opened.candidateId, draftId: resolved.draftId, matrix, scope: ["item-0", "item-1"],
      responseId: "reply-wide", reason, requestId: "scope-reprepare" };
    expect((await f.k.prepareOpinionReplies(oldRequest, f.cap)).id).toBe(replacement.id);
    await expect(f.k.prepareOpinionReplies({ ...oldRequest, requestId: "scope-obsolete-draft" }, f.cap)).rejects.toThrow("stale_revision");
    const frozenReview = await f.k.prepareOpinionReplies({ ...recoverInput, resumeReviewId: replacement.id }, f.cap);
    const frozenEffect = frozenReview.effectDraft;
    if (!frozenEffect?.authorityCommandId) throw Error("missing_frozen_effect");
    const frozenReceipt = f.k.commitEffect(frozenReview.id, frozenReview.version, frozenEffect.previewHash, frozenEffect.authorityCommandId, f.cap);
    expect(f.k.opinionRead({ candidateId: opened.candidateId }, f.cap).round.responses.find(row => row.id === "reply-wide")?.text).toBe("A later author draft");
    const current = await f.k.prepareOpinionReplies({ ...oldRequest, draftId: reselected.draftId, requestId: "scope-current-draft" }, f.cap);
    const currentEffect = current.effectDraft;
    if (!currentEffect?.authorityCommandId) throw Error("missing_current_effect");
    const adopted = f.k.commitEffect(current.id, current.version, currentEffect.previewHash, currentEffect.authorityCommandId, f.cap);
    for (const itemId of ["item-0", "item-1"]) {
      expect(f.k.opinionFollowUpReplies({ candidateId: opened.candidateId, itemId }, f.cap).replies).toEqual(expect.arrayContaining([
        expect.objectContaining({ responseId: "reply-wide", text: "reply-wide", receiptId: frozenReceipt.id }),
        expect.objectContaining({ responseId: "reply-wide", text: "A later author draft", receiptId: adopted.id }),
      ]));
    }
    const legacyReview = await f.k.prepareOpinionReplies({ candidateId: opened.candidateId, draftId: reselected.draftId,
      matrix, scope: ["item-0", "item-1"], reason: "Legacy range review", requestId: "scope-legacy-check" }, f.cap);
    const later = await f.k.opinionSave({ candidateId: opened.candidateId, expectedDraftId: reselected.draftId,
      requestId: "scope-legacy-later-edit", items: reselected.round.items, unprocessed: reselected.round.unprocessed,
      responses: reselected.round.responses.map(row => row.id === "reply-wide" ? { ...row, text: "A subsequent draft" } : row) }, f.cap);
    const legacyEffect = legacyReview.effectDraft;
    if (!legacyEffect?.authorityCommandId) throw Error("missing_legacy_effect");
    expect(() => f.k.commitEffect(legacyReview.id, legacyReview.version, legacyEffect.previewHash, legacyEffect.authorityCommandId!, f.cap))
      .toThrow("opinion_binding_changed");
    const relationReview = await f.k.prepareOpinionReplies({ ...oldRequest, draftId: later.draftId, reason: "A new scoped review",
      requestId: "scope-relation-check" }, f.cap);
    const relationView = opinions.read({ candidateId: opened.candidateId });
    const internals = opinions as unknown as { matrixReceipt: (...args: string[]) => unknown };
    const missingMatrix = vi.spyOn(internals, "matrixReceipt").mockImplementation(() => { throw new AgentFault("matrix_not_adopted"); });
    expect(opinions.pendingReplyReviewConflicts(relationView)).toContainEqual({ reviewId: relationReview.id,
      itemIds: ["item-0", "item-1"], reason: "matrix_not_adopted" });
    missingMatrix.mockRestore();
    await f.k.opinionSave({ candidateId: opened.candidateId, expectedDraftId: later.draftId,
      requestId: "scope-relation-changed", items: later.round.items.map(item => item.id === "item-0"
        ? { ...item, disposition: { ...item.disposition, reason: "Changed disposition" } } : item),
      unprocessed: later.round.unprocessed, responses: later.round.responses }, f.cap);
    const relationChanged = f.k.opinionRead({ candidateId: opened.candidateId }, f.cap);
    expect(relationChanged.pendingReplyReviews.find(row => row.reviewId === relationReview.id)).toMatchObject({ canContinue: false });
    expect(relationChanged.replySubmissions.find(row => row.responseId === "reply-wide")).toMatchObject({ canReviewBasis: true });
    const relationEffect = relationReview.effectDraft;
    if (!relationEffect?.authorityCommandId) throw Error("missing_relation_effect");
    expect(() => f.k.commitEffect(relationReview.id, relationReview.version, relationEffect.previewHash, relationEffect.authorityCommandId!, f.cap)).toThrow();
  } finally { await f.close(); }
}, 60_000);
