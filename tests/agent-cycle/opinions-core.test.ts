import { strict as assert } from "node:assert";
import { expect, it } from "vitest";
import { openResearchDeliberationKernel, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { ToolBroker } from "@sestina/application";
import { KernelMaterials } from "../../packages/core/src/kernel-materials.js";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { applyExactUtf8Patches, assertExpressionOnly } from "../../packages/core/src/kernel-material-revisions.js";
import { agentFixture } from "./agent-fixture.js";

it("keeps an opinion round, adopted matrix and scoped replies across reopen and retries", async () => {
  const f = await agentFixture(true, "A survey observed a correlation in 120 participants; no causal inference is available.", "Opinion source.md");
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const source = f.source, sourceRef=source.sourceRef, revisionQuote = "observed a correlation",
      targetStart = source.text.indexOf(revisionQuote);
    assert(targetStart >= 0 && sourceRef);
    const comment = "Please clarify the wording.";
    const commentCandidate = await f.k.intakeMaterial({ requestId: "opinion-reviewer-comment-source", name: "Reviewer comment.txt", mode: "text", text: comment }, f.cap);
    let commentReview = f.k.createReview("Register synthetic reviewer comment", f.cap);
    commentReview = await f.k.skipAssessment(commentReview.id, commentReview.version, f.cap);
    commentReview = f.k.prepareEffect(commentReview.id, commentReview.version,
      { kind: "register_material", candidateId: commentCandidate.id, reason: "Synthetic reviewer comment" }, f.cap);
    const commentEffect = commentReview.effectDraft;
    assert(commentEffect?.authorityCommandId);
    const commentReceipt = f.k.commitEffect(commentReview.id, commentReview.version, commentEffect.previewHash, commentEffect.authorityCommandId, f.cap);
    const commentArtifactId = commentReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    assert(commentArtifactId);
    const registeredCommentArtifact = f.k.materials(f.cap).artifacts.find((artifact) => artifact.id === commentArtifactId);
    assert(registeredCommentArtifact?.activeRevisionId);
    const commentMaterial = f.k.readMaterialSource({ artifactId: registeredCommentArtifact.id, revisionId: registeredCommentArtifact.activeRevisionId }, f.cap);
    const commentFragment = commentMaterial.fragments[0];
    assert(commentFragment);
    const commentSource = f.k.readMaterialSource({ artifactId: registeredCommentArtifact.id, revisionId: registeredCommentArtifact.activeRevisionId, fragmentId: commentFragment.id }, f.cap);
    assert(commentSource.sourceRef);
    const opened = await f.k.opinionOpen({
      requestId: "opinion-round-core-open",
      manuscript: { artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId },
      comments: [{ sourceRef: commentSource.sourceRef, start: 0, end: comment.length, author: "Synthetic reviewer" }],
    }, f.cap);
    const openedComment=opened.round.comments[0];
    assert(openedComment);
    const item = {
      id: "opinion_item_core_1", commentId: openedComment.id, parentItemId: null,
      sourceSpan: { start: 0, end: comment.length, text: comment }, summary: "Clarify wording",
      category: "clarification", target: { status: "confirmed", artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId,
        fragmentId: sourceRef.fragmentId, start: targetStart, end: targetStart + revisionQuote.length, quote: revisionQuote },
      disposition: { kind: "adopt", reason: "Clarify the wording while retaining the observational scope." },
      workStatus: "not_started", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [],
    };
    const saved = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId,
      requestId: "opinion-round-core-item-save", items: [item], unprocessed: [], responses: [] }, f.cap);
    expect(saved.round.comments[0]?.text).toBe(comment);
    expect(saved.round.items[0]?.disposition.kind).toBe("adopt");

    const revisionBase = f.k.opinionRevision({ candidateId: opened.roundCandidateId, opinionDraftId: saved.draftId, itemIds: [item.id] }, f.cap);
    expect(revisionBase.edits).toHaveLength(1);
    expect(revisionBase.edits[0]?.original).toBe(revisionQuote);
    assertExpressionOnly(revisionBase.before, revisionBase.before.replace(revisionQuote, "recorded a correlation"));
    const previewPatch = applyExactUtf8Patches(revisionBase.before, Buffer.from(revisionBase.before), revisionBase.edits.map((edit) => ({ ...edit, replacement: "recorded a correlation" })));
    expect(previewPatch.after).toBe(revisionBase.before.replace(revisionQuote, "recorded a correlation"));
    const revisionDraft = await f.k.saveOpinionRevision({ candidateId: opened.roundCandidateId, opinionDraftId: saved.draftId,
      expectedRevisionDraftId: null, requestId: "opinion-round-core-revision-draft", itemIds: [item.id],
      edits: revisionBase.edits.map((edit) => ({ ...edit, selected: true, replacement: "reported a correlation", reason: "Clarify wording only." })) }, f.cap);
    expect(revisionDraft.after).toBe(source.text.replace(revisionQuote, "reported a correlation"));
    const revisionReview = await f.k.prepareOpinionRevision({ candidateId: opened.roundCandidateId, opinionDraftId: saved.draftId,
      revisionDraftId: revisionDraft.draftId, itemIds: [item.id], previewHash: revisionDraft.previewHash,
      requestId: "opinion-round-core-revision-review", reason: "Adopt the author-edited exact expression change." }, f.cap);
    const revisionEffect = revisionReview.effectDraft;
    assert(revisionEffect?.authorityCommandId);
    expect((revisionEffect.payload as { kind?: unknown }).kind).toBe("append_revision");
    const revisionReceipt = f.k.commitEffect(revisionReview.id, revisionReview.version, revisionEffect.previewHash,
      revisionEffect.authorityCommandId, f.cap);
    const adoptedRevisionId = revisionReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(adoptedRevisionId);
    const opinions = new KernelOpinions(f.k.database, f.k.projectId);
    const adopted = await opinions.recordAdoptedRevisionFromReceipt({ artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId, receiptId: revisionReceipt.id });
    assert(adopted);
    const adoptedChange = adopted.round.items[0]?.changes[0];
    assert(adoptedChange);
    expect(adoptedChange).toMatchObject({ baseRevisionId: sourceRef.revisionId, newRevisionId: adoptedRevisionId, receiptId: revisionReceipt.id });
    expect(adoptedChange.afterRefs).toHaveLength(1);
    const repeatedAdoption = await opinions.recordAdoptedRevisionFromReceipt({ artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId, receiptId: revisionReceipt.id });
    expect(repeatedAdoption?.draftId).toBe(adopted.draftId);

    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: adopted.draftId,
      requestId: "opinion-round-core-matrix", reason: "Preserve the author's disposition." }, f.cap);
    const matrixEffect = matrixReview.effectDraft;
    assert(matrixEffect?.authorityCommandId);
    expect(matrixEffect.payload).toMatchObject({ kind: "register_material" });
    const matrixReceipt = f.k.commitEffect(matrixReview.id, matrixReview.version, matrixEffect.previewHash,
      matrixEffect.authorityCommandId, f.cap);
    const matrixArtifactId = matrixReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    const matrixRevisionId = matrixReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(matrixArtifactId && matrixRevisionId);

    const response = { id: "opinion_response_core_1", itemIds: [item.id], selected: true,
      text: "The author accepts a wording clarification while keeping the observational scope.",
      status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] };
    const withResponse = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: adopted.draftId,
      requestId: "opinion-round-core-response-save", items: adopted.round.items, unprocessed: [], responses: [response] }, f.cap);
    const originalResponse = withResponse.round.responses[0];
    assert(originalResponse && adoptedChange);
    const boundText = "The author accepts a wording clarification while keeping the observational scope.";
    const boundResponse = { ...originalResponse, text: boundText, status: "verified" as const, claimBindings: [
      { id: "synthetic_adopted_revision_binding", kind: "revision" as const, referenceId: adoptedChange.id,
        start: 0, end: 18, text: boundText.slice(0, 18) },
    ], unverifiedClaims: [] };
    const seededRound = { ...withResponse.round, version: withResponse.round.version + 1, previousDraftId: withResponse.draftId, responses: [boundResponse] };
    const seededSnapshot = await new KernelMaterials(f.k.database, f.k.projectId).intake({ requestId: "opinions:test-seed-bound-response",
      name: "Bound response test snapshot.json", mode: "text", text: JSON.stringify({ format: "sestina-opinion-round-snapshot", schemaVersion: "1.0.0",
        projectId: f.k.projectId, roundCandidateId: opened.roundCandidateId, round: seededRound }), derivedFromCandidateIds: [withResponse.draftId] });
    const authorEdited = { ...boundResponse, text: "The author revised the wording and retained the observational scope." };
    const editedResponseRound = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: seededSnapshot.id,
      requestId: "opinion-round-core-edit-bound-response", items: seededRound.items, unprocessed: seededRound.unprocessed, responses: [authorEdited] }, f.cap);
    expect(editedResponseRound.round.responses[0]?.text).toBe(authorEdited.text);
    expect(editedResponseRound.round.responses[0]?.claimBindings).toEqual([]);
    expect(editedResponseRound.round.responses[0]?.status).toBe("needs_calibration");
    expect(editedResponseRound.round.responses[0]?.unverifiedClaims).toContain("Author-edited text requires claim calibration; completion statements must be checked again.");
    const editedAfterApply = editedResponseRound;
    const matrix = { artifactId: matrixArtifactId, revisionId: matrixRevisionId, receiptId: matrixReceipt.id };
    const replyReview = await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: editedAfterApply.draftId,
      matrix, scope: [item.id], requestId: "opinion-round-core-replies", reason: "Save the author's point-by-point response." }, f.cap);
    const replyEffect = replyReview.effectDraft;
    assert(replyEffect?.authorityCommandId);
    const replyReceipt = f.k.commitEffect(replyReview.id, replyReview.version, replyEffect.previewHash,
      replyEffect.authorityCommandId, f.cap);
    expect(replyReceipt.effectKind).toBe("register_material");
    expect((await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: editedAfterApply.draftId,
      matrix, scope: [item.id], requestId: "opinion-round-core-replies", reason: "Save the author's point-by-point response." }, f.cap)).id).toBe(replyReview.id);

    const currentManuscript = f.k.readMaterialSource({ artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId }, f.cap);
    const currentFragment = currentManuscript.fragments.find((fragment) => fragment.id === sourceRef.fragmentId);
    assert(currentFragment);
    const currentSource = f.k.readMaterialSource({ artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId, fragmentId: currentFragment.id }, f.cap);
    const currentQuote = "reported a correlation", currentStart = currentSource.text.indexOf(currentQuote);
    assert(currentStart >= 0);
    const confirmedTarget = { status: "confirmed" as const, artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId,
      fragmentId: currentFragment.id, start: currentStart, end: currentStart + currentQuote.length, quote: currentQuote };
    const forgedItems = editedAfterApply.round.items.map((row) => row.id === item.id ? { ...row, target: confirmedTarget } : row);
    await expect(f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: editedAfterApply.draftId,
      requestId: "opinion-round-core-forged-target", items: forgedItems, unprocessed: editedAfterApply.round.unprocessed,
      responses: editedAfterApply.round.responses }, f.cap)).rejects.toThrow("opinion_binding_changed");
    const reanchorInput = { candidateId: opened.roundCandidateId, draftId: editedAfterApply.draftId, requestId: "opinion-round-core-reanchor",
      itemId: item.id, target: { artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId, fragmentId: currentFragment.id,
        start: currentStart, end: currentStart + currentQuote.length, quote: currentQuote }, reason: "I reviewed the newly adopted manuscript paragraph." };
    const reanchored = await opinions.reanchorTarget(reanchorInput);
    expect(reanchored.round.items[0]?.target).toEqual(confirmedTarget);
    expect(reanchored.round.targetReviews).toHaveLength(1);
    expect(reanchored.round.targetReviews[0]).toMatchObject({ itemId: item.id, previousTarget: item.target, newTarget: confirmedTarget,
      reviewedChangeIds: [adoptedChange.id], reason: reanchorInput.reason });
    expect(reanchored.round.responses[0]?.staleReasons).toContain("author_disposition_or_selected_basis_changed");
    const repeatedReanchor = await opinions.reanchorTarget(reanchorInput);
    expect(repeatedReanchor.draftId).toBe(reanchored.draftId);
    const savedAfterReanchor = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: reanchored.draftId,
      requestId: "opinion-round-core-save-after-reanchor", items: reanchored.round.items, unprocessed: reanchored.round.unprocessed,
      responses: reanchored.round.responses }, f.cap);
    expect(savedAfterReanchor.round.targetReviews).toEqual(reanchored.round.targetReviews);

    const laterText = currentManuscript.text.replace("reported a correlation", "described a correlation");
    const laterCandidate = await f.k.intakeMaterial({ requestId: "opinion-round-core-later-manuscript", name: "Synthetic manuscript.md", mode: "text", text: laterText }, f.cap);
    let laterReview = f.k.createReview("Append a later synthetic manuscript version", f.cap);
    laterReview = await f.k.skipAssessment(laterReview.id, laterReview.version, f.cap);
    laterReview = f.k.prepareEffect(laterReview.id, laterReview.version, { kind: "append_revision", candidateId: laterCandidate.id,
      artifactId: sourceRef.artifactId, expectedCurrentRevision: adoptedRevisionId, reason: "Test changed manuscript target handling." }, f.cap);
    const laterEffect = laterReview.effectDraft;
    assert(laterEffect?.authorityCommandId);
    const laterReceipt = f.k.commitEffect(laterReview.id, laterReview.version, laterEffect.previewHash, laterEffect.authorityCommandId, f.cap);
    const laterRevisionId = laterReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(laterRevisionId);
    const staleTip = f.k.opinionRead({ candidateId: opened.roundCandidateId }, f.cap);
    expect(staleTip.invalidations.flatMap((entry) => entry.itemIds)).toContain(item.id);
    const laterManuscript = f.k.readMaterialSource({ artifactId: sourceRef.artifactId, revisionId: laterRevisionId }, f.cap);
    const laterQuote = "described a correlation";
    const laterFragment = laterManuscript.fragments.map((fragment) => ({ fragment, text: laterManuscript.text.slice(fragment.locator.start, fragment.locator.end) }))
      .find(({ text }) => text.includes(laterQuote))?.fragment;
    assert(laterFragment);
    const laterFragmentSource = f.k.readMaterialSource({ artifactId: sourceRef.artifactId, revisionId: laterRevisionId, fragmentId: laterFragment.id }, f.cap);
    const laterStart = laterFragmentSource.text.indexOf(laterQuote);
    assert(laterStart >= 0);
    const finalReanchor = await opinions.reanchorTarget({ candidateId: opened.roundCandidateId, draftId: savedAfterReanchor.draftId,
      requestId: "opinion-round-core-reanchor-latest", itemId: item.id, target: { artifactId: sourceRef.artifactId, revisionId: laterRevisionId,
        fragmentId: laterFragment.id, start: laterStart, end: laterStart + laterQuote.length, quote: laterQuote },
      reason: "I reviewed the newly adopted manuscript version and confirmed the revised location." });
    expect(finalReanchor.invalidations.flatMap((entry) => entry.itemIds)).not.toContain(item.id);
    expect(finalReanchor.round.targetReviews).toHaveLength(2);
    const latestMatrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: finalReanchor.draftId,
      requestId: "opinion-round-core-latest-matrix", reason: "Refresh the disposition matrix after target review." }, f.cap);
    const latestMatrixEffect = latestMatrixReview.effectDraft;
    assert(latestMatrixEffect?.authorityCommandId);
    const latestMatrixReceipt = f.k.commitEffect(latestMatrixReview.id, latestMatrixReview.version, latestMatrixEffect.previewHash,
      latestMatrixEffect.authorityCommandId, f.cap);
    const latestMatrixArtifactId = latestMatrixReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    const latestMatrixRevisionId = latestMatrixReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(latestMatrixArtifactId && latestMatrixRevisionId);
    const currentMatrix = { artifactId: latestMatrixArtifactId, revisionId: latestMatrixRevisionId, receiptId: latestMatrixReceipt.id };
    const replyPackage = opinions.replyInput({ candidateId: opened.roundCandidateId, draftId: finalReanchor.draftId,
      matrix: currentMatrix, scope: [item.id], evidenceRefs: [], selectedResults: [], confirmed: true });
    const scopedMaterials = new Map<string, { artifactId: string; revisionId: string; fragmentIds: string[]; contentHash: string; permissionVersion: number; outbound: boolean }>();
    for (const ref of replyPackage.materials) {
      const actual = f.k.readMaterialSource({ artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId }, f.cap);
      const key = `${ref.artifactId}:${ref.revisionId}`;
      const prior = scopedMaterials.get(key);
      if (prior) prior.fragmentIds.push(ref.fragmentId);
      else scopedMaterials.set(key, { artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentIds: [ref.fragmentId],
        contentHash: actual.material.parsed.digest, permissionVersion: actual.material.privacyVersion, outbound: true });
    }
    const replyScope = { ...f.scope, materials: [...scopedMaterials.values()], tools: ["read_source", "save_candidate"],
      toolLimits: WORKFLOW_TOOL_LIMITS, workflow: replyPackage.workflow };
    const replyRun = f.runs.create({ requestId: "opinion-late-candidate-apply", projectSessionId: "opinion-cycle", goal: "Prepare an unconfirmed synthetic reply candidate.", scope: replyScope });
    f.runs.approve(replyRun.id, replyRun.revision, "synthetic-user");
    const replyFence = f.runs.claim(replyRun.id, "coordinator"), replyBroker = new ToolBroker(f.runs, replyFence);
    for (const [index, ref] of replyPackage.materials.entries()) await replyBroker.call(`opinion-late-read-${index}`, "read_source", {
      artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId, offset: 0, limit: 6000,
    });
    await replyBroker.call("opinion-late-save", "save_candidate", { name: "opinion-reply.json", rootHandle: replyScope.candidateRootHandle,
      sources: replyPackage.materials.map((ref) => `${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`), text: JSON.stringify({ revision: 1, responses: [{ id: "candidate-response", itemIds: [item.id],
        text: "Candidate reply generated from approved reads.", claimBindings: [], unverifiedClaims: [] }] }) });
    expect(f.runs.finish(replyFence).status).toBe("completed");
    const indexedReply = f.runs.details(replyRun.id).records.find((record) => record.kind === "candidate" && record.payload.status === "indexed");
    assert(indexedReply);
    const authorTextAfterRun = "Author edits made after the successful reply run.";
    const responseOnlyDraft = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: finalReanchor.draftId,
      requestId: "opinion-round-core-reply-edit-after-run", items: finalReanchor.round.items, unprocessed: finalReanchor.round.unprocessed,
      responses: finalReanchor.round.responses.map((response) => ({ ...response, text: authorTextAfterRun, selected: false })) }, f.cap);
    const lateApplyInput = { candidateId: opened.roundCandidateId, draftId: responseOnlyDraft.draftId, runId: replyRun.id, agentCandidateId: indexedReply.id };
    const lateApplied = await opinions.applyReplyCandidate(lateApplyInput);
    expect(lateApplied.round.responses).toContainEqual(expect.objectContaining({ text: authorTextAfterRun, selected: false }));
    expect(lateApplied.round.responses).toContainEqual(expect.objectContaining({ text: "Candidate reply generated from approved reads.", selected: true }));
    const postApplyAuthorText = "Author's further reply edit is retained on retry.";
    const postApplyEdit = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: lateApplied.draftId,
      requestId: "opinion-round-core-reply-edit-after-apply", items: lateApplied.round.items, unprocessed: lateApplied.round.unprocessed,
      responses: lateApplied.round.responses.map((response) => ({ ...response, text: postApplyAuthorText, selected: false })) }, f.cap);
    const idempotentLatestApply = await opinions.applyReplyCandidate(lateApplyInput);
    expect(idempotentLatestApply.draftId).toBe(postApplyEdit.draftId);
    expect(idempotentLatestApply.round.responses).toContainEqual(expect.objectContaining({ text: postApplyAuthorText, selected: false }));
    const currentReply = (opinions).replyInput({ candidateId: opened.roundCandidateId, draftId: idempotentLatestApply.draftId,
      matrix: currentMatrix, scope: [item.id],
      evidenceRefs: [], selectedResults: [], confirmed: true }) as unknown as { workflow: { config: { items: { target: { revisionId: string } }[] } } };
    expect(currentReply.workflow.config.items[0]?.target.revisionId).toBe(laterRevisionId);
    const basisChangedItems = idempotentLatestApply.round.items.map((row) => row.id === item.id
      ? { ...row, evidenceRefs: [...row.evidenceRefs, commentSource.sourceRef] } : row);
    const basisChanged = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: idempotentLatestApply.draftId,
      requestId: "opinion-round-core-reply-basis-change", items: basisChangedItems, unprocessed: idempotentLatestApply.round.unprocessed,
      responses: idempotentLatestApply.round.responses }, f.cap);
    await expect(opinions.applyReplyCandidate({ ...lateApplyInput, draftId: basisChanged.draftId })).rejects.toThrow();

    f.k.close();
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    const restored = reopened.opinionRead({ candidateId: opened.roundCandidateId }, f.cap);
    expect(restored.draftId).toBe(basisChanged.draftId);
    expect(restored.round.comments[0]?.text).toBe(comment);
    expect(restored.round.responses[0]?.text).toBe(postApplyAuthorText);
    expect(restored.round.targetReviews).toEqual(finalReanchor.round.targetReviews);
    expect(restored.availableMatrices).toContainEqual(expect.objectContaining({ artifactId: matrixArtifactId, revisionId: matrixRevisionId, receiptId: matrixReceipt.id }));
  } finally {
    reopened?.close();
    await f.close();
  }
});

it("refreshes a comment source with exact-only disposition carryover and scoped invalidation", async () => {
  const f = await agentFixture(true, "A synthetic manuscript for comment-source refresh.", "Refresh manuscript.md");
  try {
    const manuscript = f.source.sourceRef;
    assert(manuscript);
    const originalText = "Please clarify wording.\n\nPlease expand analysis rationale.\n\nPlease discuss limitations.";
    const commentCandidate = await f.k.intakeMaterial({ requestId: "opinion-refresh-source-initial", name: "Comments.txt", mode: "text", text: originalText }, f.cap);
    let register = f.k.createReview("Register refresh source", f.cap);
    register = await f.k.skipAssessment(register.id, register.version, f.cap);
    register = f.k.prepareEffect(register.id, register.version, { kind: "register_material", candidateId: commentCandidate.id, reason: "Synthetic reviewer comments" }, f.cap);
    const registerEffect = register.effectDraft;
    assert(registerEffect?.authorityCommandId);
    const registerReceipt = f.k.commitEffect(register.id, register.version, registerEffect.previewHash, registerEffect.authorityCommandId, f.cap);
    const commentArtifactId = registerReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    const commentRevisionId = registerReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(commentArtifactId && commentRevisionId);

    const comments = ["Please clarify wording.", "Please expand analysis rationale.", "Please discuss limitations."];
    const rangesFor = (artifactId: string, revisionId: string, texts: string[]) => {
      const material = f.k.readMaterialSource({ artifactId, revisionId }, f.cap);
      return texts.map((text) => {
        const fragment = material.fragments.map((row) => ({ row, text: material.text.slice(row.locator.start, row.locator.end) }))
          .find((row) => row.text.includes(text));
        assert(fragment);
        const source = f.k.readMaterialSource({ artifactId, revisionId, fragmentId: fragment.row.id }, f.cap);
        assert(source.sourceRef);
        const start = fragment.text.indexOf(text);
        return { sourceRef: source.sourceRef, start, end: start + text.length };
      });
    };
    const ranges = rangesFor(commentArtifactId, commentRevisionId, comments);
    const opinions = new KernelOpinions(f.k.database, f.k.projectId) as unknown as {
      open(input: unknown): Promise<{ roundCandidateId: string; draftId: string; round: { comments: { id: string }[] } }>;
      saveDraft(input: unknown, actorId: string): Promise<{ draftId: string; round: { comments: { id: string }[]; items: { id: string }[] } }>;
      previewSourceRefresh(input: unknown): { draftId: string; previewHash: string; groups: { status: string; oldComments: { id: string; text: string }[]; newComments: { id: string; text: string }[] }[] };
      refreshSource(input: unknown): Promise<{
        draftId: string;
        round: {
          comments: { id: string; text: string; sourceStatus: string; supersededBy: string | null }[];
          items: { id: string; commentId: string; disposition: { kind: string } }[];
          unprocessed: { commentId: string; text: string }[];
          responses: { itemIds: string[]; staleReasons: string[] }[];
          sourceUpdates: { entries: { status: string }[] }[];
        };
      }>;
    };
    const opened = await opinions.open({ requestId: "opinion-source-refresh-round", manuscript: { artifactId: manuscript.artifactId, revisionId: manuscript.revisionId }, comments: ranges });
    const originalItemIds = opened.round.comments.map((comment, index) => `refresh_item_${index + 1}`);
    const items = opened.round.comments.map((comment, index) => {
      const commentText = comments[index];
      if (commentText === undefined) throw new Error("Missing synthetic comment text.");
      return { id: originalItemIds[index], commentId: comment.id, parentItemId: null,
        sourceSpan: { start: 0, end: commentText.length, text: commentText }, summary: `Resolve ${commentText}`, category: "clarification",
        target: { status: "unlocated" }, disposition: { kind: "adopt", reason: "Author chose to address this point." }, workStatus: "not_started",
        taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] };
    });
    const responses = originalItemIds.map((id, index) => ({ id: `refresh_response_${index + 1}`, itemIds: [id], selected: true,
      text: `We addressed ${comments[index]}`, status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }));
    const saved = await opinions.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId, requestId: "opinion-source-refresh-items",
      items, unprocessed: [], responses }, "synthetic_author");
    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: saved.draftId,
      requestId: "opinion-source-refresh-matrix", reason: "Adopt the synthetic author matrix." }, f.cap);
    const matrixEffect = matrixReview.effectDraft;
    assert(matrixEffect?.authorityCommandId);
    const matrixReceipt = f.k.commitEffect(matrixReview.id, matrixReview.version, matrixEffect.previewHash, matrixEffect.authorityCommandId, f.cap);
    const matrixArtifactId = matrixReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    const matrixRevisionId = matrixReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(matrixArtifactId && matrixRevisionId);

    const changedText = "Please clarify wording.\n\nPlease detail the analysis rationale.\n\nPlease report missing data.";
    const nextCandidate = await f.k.intakeMaterial({ requestId: "opinion-refresh-source-next", name: "Comments.txt", mode: "text", text: changedText }, f.cap);
    let append = f.k.createReview("Append refreshed comment source", f.cap);
    append = await f.k.skipAssessment(append.id, append.version, f.cap);
    append = f.k.prepareEffect(append.id, append.version, { kind: "append_revision", candidateId: nextCandidate.id, artifactId: commentArtifactId,
      expectedCurrentRevision: commentRevisionId, reason: "Refresh synthetic reviewer comments" }, f.cap);
    const appendEffect = append.effectDraft;
    assert(appendEffect?.authorityCommandId);
    const appendReceipt = f.k.commitEffect(append.id, append.version, appendEffect.previewHash, appendEffect.authorityCommandId, f.cap);
    const nextRevisionId = appendReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(nextRevisionId);
    const nextComments = ["Please clarify wording.", "Please detail the analysis rationale.", "Please report missing data."];
    const nextRanges = rangesFor(commentArtifactId, nextRevisionId, nextComments);
    const previewInput = { candidateId: opened.roundCandidateId, draftId: saved.draftId, source: { artifactId: commentArtifactId, revisionId: nextRevisionId }, comments: nextRanges };
    const preview = opinions.previewSourceRefresh(previewInput);
    expect(preview.groups.map((group) => group.status).sort()).toEqual(["added", "added", "exact_unique", "removed", "removed"]);
    const exact = preview.groups.find((group) => group.status === "exact_unique");
    const removed = preview.groups.find((group) => group.status === "removed" && group.oldComments[0]?.text === "Please expand analysis rationale.");
    const added = preview.groups.find((group) => group.status === "added" && group.newComments[0]?.text === "Please detail the analysis rationale.");
    const exactOld = exact?.oldComments[0], exactNew = exact?.newComments[0], removedOld = removed?.oldComments[0], addedNew = added?.newComments[0];
    assert(exactOld && exactNew && removedOld && addedNew);
    const mappings = [
      { oldCommentId: exactOld.id, newCommentId: exactNew.id, mode: "preserve_exact" },
      { oldCommentId: removedOld.id, newCommentId: addedNew.id, mode: "relate_changed" },
    ];
    const refreshed = await opinions.refreshSource({ ...previewInput, requestId: "opinion-source-refresh-commit", previewHash: preview.previewHash, mappings });
    expect(refreshed.round.items.map((item) => item.id)).toEqual(originalItemIds);
    expect(refreshed.round.items.map((item) => item.disposition.kind)).toEqual(["adopt", "pending", "pending"]);
    expect(refreshed.round.sourceUpdates.at(-1)?.entries.map((entry) => entry.status).sort()).toEqual(["added_pending", "changed_pending", "exact_preserved", "removed_pending"]);
    expect(refreshed.round.unprocessed).toContainEqual(expect.objectContaining({ text: "Please report missing data." }));
    const preservedOld = refreshed.round.comments.find((comment) => comment.id === exactOld.id);
    expect(preservedOld).toMatchObject({ sourceStatus: "superseded", supersededBy: exactNew.id });
    expect(refreshed.round.responses[0]?.staleReasons).toEqual([]);
    expect(refreshed.round.responses[1]?.staleReasons.length).toBeGreaterThan(0);
    expect(refreshed.round.responses[2]?.staleReasons.length).toBeGreaterThan(0);
    const replyPackage = (opinions as unknown as KernelOpinions).replyInput({ candidateId: opened.roundCandidateId, draftId: refreshed.draftId,
      matrix: { artifactId: matrixArtifactId, revisionId: matrixRevisionId, receiptId: matrixReceipt.id }, scope: [originalItemIds[0]],
      evidenceRefs: [], selectedResults: [], confirmed: true }) as unknown as {
        materials: unknown[]; workflow: { config: { items: { comment: { id: string; sourceRef: { revisionId: string } } }[] } };
      };
    expect(replyPackage.workflow.config.items[0]?.comment.id).toBe(exactNew.id);
    expect(replyPackage.workflow.config.items[0]?.comment.sourceRef.revisionId).toBe(nextRevisionId);
    expect(replyPackage.materials).toContainEqual(nextRanges[0]?.sourceRef);
    const repeated = await opinions.refreshSource({ ...previewInput, requestId: "opinion-source-refresh-commit", previewHash: preview.previewHash, mappings });
    expect(repeated.draftId).toBe(refreshed.draftId);
  } finally {
    await f.close();
  }
});

it("rejects an ordinary uploaded JSON candidate that imitates a server opinion snapshot", async () => {
  const f = await agentFixture(true, "A synthetic manuscript.", "Imitation manuscript.md");
  try {
    const ref = f.source.sourceRef;
    assert(ref);
    const opinions = new KernelOpinions(f.k.database, f.k.projectId);
    const opened = await opinions.open({ requestId: "snapshot-authenticity-open", manuscript: { artifactId: ref.artifactId, revisionId: ref.revisionId },
      comments: [{ sourceRef: ref, start: 0, end: f.source.text.length }] });
    const forged = await opinions.materials.intake({ requestId: "ordinary-user-json", name: "Opinion-like.json", mode: "text",
      text: JSON.stringify({ format: "sestina-opinion-round-snapshot", schemaVersion: "1.0.0", projectId: f.k.projectId,
        roundCandidateId: opened.roundCandidateId, round: opened.round }) });
    expect(() => opinions.read({ candidateId: forged.id })).toThrow();
  } finally {
    await f.close();
  }
});
