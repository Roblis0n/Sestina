import { expect, it } from "vitest";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { openResearchDeliberationKernel, KernelReproduction } from "@sestina/core";
import type { OpinionReproductionRef } from "@sestina/research";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { agentFixture } from "./agent-fixture.js";

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw Error("missing_fixture_value");
  return value;
}

it("binds only an adopted exact comparison and isolates later target changes from other replies", async () => {
  const f = await agentFixture(false);
  try {
    const sourceRef = required(f.source.sourceRef);
    const reproduction = new KernelReproduction(f.k.database, f.k.projectId);
    const location = (quote: string) => { const start = f.source.text.indexOf(quote); if (start < 0) throw Error("missing_quote");
      return { ref: sourceRef, start, end: start + quote.length, quote }; };
    const target = { id: "target-1", kind: "numeric", source: location("correlation"), manualLocator: "Table 1", metric: "Mean",
      definition: "Synthetic target", sample: "Sample unavailable", reportedText: "9.0", value: 9, unit: "points", precision: "one decimal",
      requiredData: ["data"], requiredCode: [], missing: ["data unavailable"], mapping: null, rule: { kind: "unconfirmed" } };
    const contract = { schemaVersion: "1.0.0", title: "Synthetic comparison", dataOrigin: "synthetic_demo", dataOriginNote: "Synthetic",
      conditions: "Data unavailable", confirmed: true, targets: [target, { ...target, id: "target-2", metric: "SD", source: location("causation") }], workflow: null, patch: null };
    const saved = await reproduction.save({ requestId: "evidence-contract", parentId: null, contract });
    const report = await reproduction.saveReport({ requestId: "evidence-report", parentId: null, contractId: saved.id,
      runId: null, timing: "post_hoc", sourceRef: null,
      author: { summary: "Not run", explanations: [], limitations: "No input", rerunConditions: "Data required" } });
    const api = new KernelOpinions(f.k.database, f.k.projectId);
    const opened = await api.open({ requestId: "evidence-opinions", manuscript: { artifactId: sourceRef.artifactId,
      revisionId: sourceRef.revisionId }, comments: [{ sourceRef, start: 0, end: 20 }] });
    expect(opened.availableReproductions).toEqual([]);
    await f.k.paperReproduction("prepare", { reportId: report.id, reason: "Adopt unavailable comparison" }, f.cap);
    const reviewId = f.k.hostDraftStatus("reproduction", `reproduction:${report.id}`)?.reviewId;
    if (!reviewId) throw Error("missing_review");
    const review = f.k.readReview(reviewId, f.cap).review, effect = review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("missing_effect");
    const receipt = f.k.commitEffect(review.id, review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const view = api.read({ candidateId: opened.roundCandidateId });
    const choices = view.availableReproductions;
    expect(choices).toHaveLength(2);
    const chosen = required(choices.find((row) => row.targetId === target.id));
    const chosen2 = required(choices.find((row) => row.targetId === "target-2"));
    expect(chosen).toMatchObject({ reportId: report.id, contractId: saved.id, targetId: target.id, receiptId: receipt.id,
      runId: null, timing: "post_hoc", executionStatus: "not_started", judgment: "missing_material" });
    const comment = required(view.round.comments[0]);
    const makeItem = (id: string, reproductionRefs: OpinionReproductionRef[]) => ({ id, commentId: comment.id, parentItemId: null,
      sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: id, category: "clarification",
      target: { status: "unlocated" }, disposition: { kind: "explain", reason: "Synthetic" }, workStatus: "blocked",
      taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [], reproductionRefs });
    const makeResponse = (id: string, itemId: string) => ({ id, itemIds: [itemId], selected: true,
      text: "Data unavailable; no analysis has been executed.", status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] });
    const input = { candidateId: opened.roundCandidateId, expectedDraftId: view.draftId, requestId: "evidence-save",
      items: [makeItem("item-1", [chosen, chosen2]), makeItem("item-2", [chosen2])], unprocessed: [],
      responses: [makeResponse("reply-1", "item-1"), makeResponse("reply-2", "item-2")] };
    expect(() => api.saveDraft({ ...input, items: [makeItem("item-1", [{ ...chosen, judgment: "within_tolerance" }]), makeItem("item-2", [])] }, "user")).toThrow();
    expect(() => api.saveDraft({ ...input, items: [makeItem("item-1", [{ ...chosen, targetId: "target-2" }]), makeItem("item-2", [])] }, "user")).toThrow();
    expect(() => api.saveDraft({ ...input, items: [makeItem("item-1", [{ ...chosen, receiptId: "receipt-fake" }]), makeItem("item-2", [])] }, "user")).toThrow();
    expect(() => api.saveDraft({ ...input, items: [makeItem("item-1", [chosen, chosen]), makeItem("item-2", [])] }, "user")).toThrow();
    const bound = await api.saveDraft(input, "user");
    expect(bound.round.items[0]?.reproductionRefs?.[0]).toEqual(chosen);
    expect((await api.saveDraft(input, "user")).draftId).toBe(bound.draftId);
    expect(api.preview({ candidateId: opened.roundCandidateId }).repliesMarkdown).toContain("missing_material");
    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: bound.draftId,
      requestId: "evidence-matrix-review", reason: "Review the synthetic disposition matrix." }, f.cap);
    const matrixEffect = matrixReview.effectDraft;
    if (!matrixEffect?.authorityCommandId) throw Error("missing_matrix_effect");
    const matrixReceipt = f.k.commitEffect(matrixReview.id, matrixReview.version, matrixEffect.previewHash, matrixEffect.authorityCommandId, f.cap);
    const matrixArtifact = matrixReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    const matrixRevision = matrixReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    if (!matrixArtifact || !matrixRevision) throw Error("missing_matrix_revision");
    const matrixText = f.k.readMaterialSource({ artifactId: matrixArtifact, revisionId: matrixRevision }, f.cap).text;
    expect(matrixText).toContain("missing_material");
    expect(matrixText).toContain("not_started");
    const repliesReview = await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: bound.draftId,
      matrix: { artifactId: matrixArtifact, revisionId: matrixRevision, receiptId: matrixReceipt.id }, scope: ["item-1", "item-2"],
      requestId: "evidence-replies-review", reason: "Review author-written replies." }, f.cap);
    const repliesEffect = repliesReview.effectDraft;
    if (!repliesEffect?.authorityCommandId) throw Error("missing_replies_effect");
    const repliesReceipt = f.k.commitEffect(repliesReview.id, repliesReview.version, repliesEffect.previewHash, repliesEffect.authorityCommandId, f.cap);
    const repliesArtifact = repliesReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    const repliesRevision = repliesReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    if (!repliesArtifact || !repliesRevision) throw Error("missing_replies_revision");
    const repliesText = f.k.readMaterialSource({ artifactId: repliesArtifact, revisionId: repliesRevision }, f.cap).text;
    expect(repliesText).toContain("missing_material");
    expect(repliesText).toContain("not_started");
    expect(repliesText).toContain(receipt.id);
    expect(repliesText).toContain("data unavailable");
    const nextContract = await reproduction.save({ requestId: "evidence-next", parentId: saved.id,
      contract: { ...contract, targets: [{ ...target, reportedText: "10.0", value: 10 }, contract.targets[1]] } });
    const changed = api.read({ candidateId: opened.roundCandidateId });
    expect(changed.reproductionStatuses).toEqual(expect.arrayContaining([expect.objectContaining({ itemId: "item-1", status: "needs_review" })]));
    expect(changed.reproductionStatuses).toEqual(expect.arrayContaining([expect.objectContaining({ itemId: "item-2", status: "historical" })]));
    expect(changed.invalidations.map((row) => row.responseId)).toContain("reply-1");
    expect(changed.invalidations.map((row) => row.responseId)).not.toContain("reply-2");
    expect(api.read({ candidateId: opened.roundCandidateId, draftId: bound.draftId }).round.items[0]?.reproductionRefs?.[0]).toEqual(chosen);
    const newReport = await reproduction.saveReport({ requestId: "evidence-new-report", parentId: null, contractId: nextContract.id,
      runId: null, timing: "post_hoc", sourceRef: null,
      author: { summary: "Not run", explanations: [], limitations: "No input", rerunConditions: "Data required" } });
    await f.k.paperReproduction("prepare", { reportId: newReport.id, reason: "Adopt revised unavailable comparison" }, f.cap);
    const reviewId2 = f.k.hostDraftStatus("reproduction", `reproduction:${newReport.id}`)?.reviewId;
    if (!reviewId2) throw Error("missing_review");
    const review2 = f.k.readReview(reviewId2, f.cap).review, effect2 = review2.effectDraft;
    if (!effect2?.authorityCommandId) throw Error("missing_effect");
    f.k.commitEffect(review2.id, review2.version, effect2.previewHash, effect2.authorityCommandId, f.cap);
    const beforeUpdate = api.read({ candidateId: opened.roundCandidateId });
    const newChoice = required(beforeUpdate.availableReproductions.find((row) => row.reportId === newReport.id && row.targetId === "target-1"));
    const updated = await api.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: beforeUpdate.draftId, requestId: "evidence-update",
      items: beforeUpdate.round.items.map((item) => item.id === "item-1" ? { ...item, reproductionRefs: [newChoice, chosen2] } : item),
      unprocessed: beforeUpdate.round.unprocessed, responses: beforeUpdate.round.responses }, "user");
    expect(updated.round.responses[0]?.text).toBe(bound.round.responses[0]?.text);
    expect(updated.round.items[1]?.reproductionRefs).toEqual([chosen2]);
    expect(updated.round.responses[0]?.staleReasons).toContain("author_disposition_or_selected_basis_changed");
    expect(updated.round.responses[1]?.staleReasons).toEqual([]);
    const reviewed = await api.reviewResponseBasis({ candidateId: opened.roundCandidateId, draftId: updated.draftId, requestId: "evidence-review",
      responseId: "reply-1", reason: "Checked the explicitly selected revised target." });
    expect(reviewed.round.responses[0]?.staleReasons).toEqual([]);
    expect(reviewed.round.responses[1]?.text).toBe(bound.round.responses[1]?.text);
    expect(api.read({ candidateId: opened.roundCandidateId, draftId: bound.draftId }).round.items[0]?.reproductionRefs?.[0]).toEqual(chosen);
    const selectedMatrix = { artifactId: matrixArtifact, revisionId: matrixRevision, receiptId: matrixReceipt.id };
    await expect(api.prepareReplies({ candidateId: opened.roundCandidateId, draftId: reviewed.draftId, matrix: selectedMatrix,
      scope: ["item-1"], reason: "The revised evidence needs an updated matrix." })).rejects.toThrow("matrix_not_adopted");
    await expect(api.prepareReplies({ candidateId: opened.roundCandidateId, draftId: reviewed.draftId, matrix: selectedMatrix,
      scope: ["item-2"], reason: "The second item's evidence remains unchanged." })).resolves.toBeDefined();
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try {
      const recovered = reopened.opinionRead({ candidateId: opened.roundCandidateId }, f.cap);
      expect(recovered.draftId).toBe(reviewed.draftId);
      expect(recovered.round.items[0]?.reproductionRefs).toEqual([newChoice, chosen2]);
      expect(recovered.round.items[1]?.reproductionRefs).toEqual([chosen2]);
    } finally { reopened.close(); }

    const other = await agentFixture(false);
    try {
      if (!other.source.sourceRef) throw Error("missing_other_source");
      const otherApi = new KernelOpinions(other.k.database, other.k.projectId);
      const otherRound = await otherApi.open({ requestId: "other-project", manuscript: { artifactId: other.source.sourceRef.artifactId,
        revisionId: other.source.sourceRef.revisionId }, comments: [{ sourceRef: other.source.sourceRef, start: 0, end: 20 }] });
      const otherComment = required(otherRound.round.comments[0]);
      expect(() => otherApi.saveDraft({ candidateId: otherRound.roundCandidateId, expectedDraftId: otherRound.draftId,
        requestId: "cross-project-reference", items: [{ ...makeItem("other-item", [chosen2]), commentId: otherComment.id,
          sourceSpan: { start: 0, end: otherComment.text.length, text: otherComment.text } }], unprocessed: [], responses: [] }, "user")).toThrow();
    } finally { await other.close(); }

    const changedPaper = await f.k.intakeMaterial({ requestId: "evidence-paper-change", name: "Source-A.md", mode: "text",
      text: f.source.text.replace("correlation", "relationship") }, f.cap);
    let paperReview = f.k.createReview("Change one synthetic quote", f.cap);
    paperReview = await f.k.skipAssessment(paperReview.id, paperReview.version, f.cap);
    paperReview = f.k.prepareEffect(paperReview.id, paperReview.version, { kind: "append_revision", candidateId: changedPaper.id,
      artifactId: sourceRef.artifactId, expectedCurrentRevision: sourceRef.revisionId, reason: "One selected quote changed." }, f.cap);
    const paperEffect = paperReview.effectDraft;
    if (!paperEffect?.authorityCommandId) throw Error("missing_paper_effect");
    f.k.commitEffect(paperReview.id, paperReview.version, paperEffect.previewHash, paperEffect.authorityCommandId, f.cap);
    const sourceChanged = api.read({ candidateId: opened.roundCandidateId });
    const firstSourceStatus = required(sourceChanged.reproductionStatuses.find((entry) => entry.itemId === "item-1" && entry.targetId === "target-1"));
    expect(firstSourceStatus.status).toBe("needs_review");
    expect(firstSourceStatus.reasons).toContain("reproduction_target_source_changed");
    expect(sourceChanged.reproductionStatuses.find((entry) => entry.itemId === "item-2")?.status).toBe("historical");
    expect(sourceChanged.invalidations.map((entry) => entry.responseId)).toContain("reply-1");
    expect(sourceChanged.invalidations.map((entry) => entry.responseId)).not.toContain("reply-2");

    const reportBlob = api.materials.candidate(newReport.id).material.parsed;
    await writeFile(join(dirname(f.k.database.path), "materials", "blobs", reportBlob.digest), "tampered");
    expect(() => api.read({ candidateId: opened.roundCandidateId })).toThrow();
    await expect(api.prepareMatrix({ candidateId: opened.roundCandidateId, draftId: reviewed.draftId, reason: "Blocked by a damaged source." })).rejects.toThrow();
  } finally { await f.close(); }
});
