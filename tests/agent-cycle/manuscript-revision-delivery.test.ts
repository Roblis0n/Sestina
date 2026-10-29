import { expect, it } from "vitest";
import { KernelManuscripts, KernelReproduction } from "@sestina/core";
import { KernelManuscriptHandoff } from "../../packages/core/src/kernel-manuscript-handoff.js";
import { assertOpinionReceiptReview, KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { createManuscriptArchive, verifyManuscriptArchive } from "../../packages/core/src/manuscript-archive.js";
import { agentFixture } from "./agent-fixture.js";
import { decodeManuscriptHandoffPreview } from "../../apps/research-room/client/src/api/manuscript-dto.js";

function required<T>(value: T | null | undefined): T { if (value == null) throw Error("fixture_value_missing"); return value; }

it("freezes an exact adopted manuscript, reply, matrix, and the selected scope without copying other opinions", async () => {
  const f = await agentFixture(false, "Selected reviewer opinion. Unselected private opinion.");
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const created = await manuscripts.create({ requestId: "delivery-manuscript", title: "Synthetic manuscript", language: "en" });
    const identity = { manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId };
    const preparation = await f.k.manuscriptPrepareAdoption({ ...identity, previewHash: created.previewHash,
      requestId: "delivery-manuscript-review", reason: "Adopt synthetic manuscript", target: null }, f.cap);
    const effect = required(preparation.review.effectDraft);
    const manuscriptReceipt = f.k.commitEffect(preparation.review.id, preparation.review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
    const adopted = await f.k.manuscriptRecordAdoption({ ...identity, receiptId: manuscriptReceipt.id }, f.cap);
    const adoption = required(adopted.adoption), sourceRef = required(f.source.sourceRef);
    const reproduction = new KernelReproduction(f.k.database, f.k.projectId), quote = "Selected";
    const target = { id: "delivery-target", kind: "numeric", source: { ref: sourceRef, start: 0, end: quote.length, quote }, manualLocator: "Table 1", metric: "Mean",
      definition: "Synthetic target", sample: "Unknown", reportedText: "9", value: 9, unit: "points", precision: "integer",
      requiredData: ["data"], requiredCode: [], missing: ["data unavailable"], mapping: null, rule: { kind: "unconfirmed" } };
    const contractDefinition = { schemaVersion: "1.0.0", title: "Synthetic comparison", dataOrigin: "synthetic_demo", dataOriginNote: "Synthetic",
      conditions: "Data unavailable", confirmed: true, targets: [target], workflow: null, patch: null };
    const contract = await reproduction.save({ requestId: "delivery-contract", parentId: null, contract: contractDefinition });
    const adoptReport = async (requestId: string, parentId: string | null, contractId = contract.id) => {
      const report = await reproduction.saveReport({ requestId, parentId, contractId, runId: null, timing: "post_hoc", sourceRef: null,
        author: { summary: "Not run", explanations: [], limitations: "No input", rerunConditions: "Data required" } });
      await f.k.paperReproduction("prepare", { reportId: report.id, reason: "Adopt synthetic comparison" }, f.cap);
      const reviewId = required(f.k.hostDraftStatus("reproduction", `reproduction:${report.id}`)?.reviewId);
      const review = f.k.readReview(reviewId, f.cap).review, reportEffect = required(review.effectDraft);
      f.k.commitEffect(review.id, review.version, reportEffect.previewHash, required(reportEffect.authorityCommandId), f.cap);
      return report;
    };
    const oldReport = await adoptReport("delivery-report-old", null), newReport = await adoptReport("delivery-report-new", oldReport.id);
    const api = new KernelOpinions(f.k.database, f.k.projectId);
    const first = "Selected reviewer opinion.", second = "Unselected private opinion.";
    const opened = await api.open({ requestId: "delivery-opinions", manuscript: { ...identity, artifactId: adoption.artifactId,
      revisionId: adoption.revisionId, receiptId: adoption.receiptId }, comments: [
      { sourceRef, start: 0, end: first.length },
      { sourceRef, start: f.source.text.indexOf(second), end: f.source.text.indexOf(second) + second.length },
    ] });
    const items = opened.round.comments.map((comment, index) => ({ id: `delivery-item-${index}`, commentId: comment.id, parentItemId: null,
      sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: comment.text, category: "clarification",
      target: { status: "unlocated" }, disposition: { kind: "explain", reason: "Author decision" }, workStatus: "blocked",
      taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [], reproductionRefs: index === 0
        ? opened.availableReproductions.filter(ref => ref.reportId === oldReport.id || ref.reportId === newReport.id) : [] }));
    const responses = items.map(item => ({ id: `response-${item.id}`, itemIds: [item.id], selected: true,
      text: `Author reply for ${item.id}.`, status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }));
    const saved = await api.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId,
      requestId: "delivery-items", items, unprocessed: [], responses }, "user");
    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: saved.draftId,
      requestId: "delivery-matrix-review", reason: "Adopt disposition matrix" }, f.cap);
    const matrixEffect = required(matrixReview.effectDraft), matrixReceipt = f.k.commitEffect(matrixReview.id, matrixReview.version,
      matrixEffect.previewHash, required(matrixEffect.authorityCommandId), f.cap);
    const matrix = { artifactId: required(matrixReceipt.resultingObjects.find(value => value.kind === "artifact")?.id),
      revisionId: required(matrixReceipt.resultingObjects.find(value => value.kind === "revision")?.id), receiptId: matrixReceipt.id };
    const repliesReview = await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: saved.draftId,
      matrix, scope: [required(items[0]).id], requestId: "delivery-replies-review", reason: "Adopt selected reply" }, f.cap);
    const repliesEffect = required(repliesReview.effectDraft), repliesReceipt = f.k.commitEffect(repliesReview.id, repliesReview.version,
      repliesEffect.previewHash, required(repliesEffect.authorityCommandId), f.cap);
    const replies = { artifactId: required(repliesReceipt.resultingObjects.find(value => value.kind === "artifact")?.id),
      revisionId: required(repliesReceipt.resultingObjects.find(value => value.kind === "revision")?.id), receiptId: repliesReceipt.id };
    const otherMatrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: saved.draftId,
      requestId: "delivery-other-matrix-review", reason: "A separate adopted matrix for mismatch checking" }, f.cap);
    const otherMatrixEffect = required(otherMatrixReview.effectDraft), otherMatrixReceipt = f.k.commitEffect(otherMatrixReview.id,
      otherMatrixReview.version, otherMatrixEffect.previewHash, required(otherMatrixEffect.authorityCommandId), f.cap);
    const otherMatrix = { artifactId: required(otherMatrixReceipt.resultingObjects.find(value => value.kind === "artifact")?.id),
      revisionId: required(otherMatrixReceipt.resultingObjects.find(value => value.kind === "revision")?.id), receiptId: otherMatrixReceipt.id };
    const handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), input = { ...identity, artifactId: adoption.artifactId,
      revisionId: adoption.revisionId, attachments: [], revisionDelivery: { replies, matrix, reportIds: [] } };
    const preview = handoff.preview(input);
    expect(decodeManuscriptHandoffPreview(preview).revisionDelivery?.itemIds).toEqual(["delivery-item-0"]);
    expect(preview.revisionDelivery).toMatchObject({ replies, matrix, itemIds: ["delivery-item-0"] });
    expect(preview.files.map(value => value.name)).toEqual(expect.arrayContaining(["逐条回复.md", "意见处置矩阵.md", "意见处置矩阵.json", "返修来源与版本索引.json"]));
    expect(preview.files.find(value => value.name === "逐条回复.md")?.text).toContain("Author reply for delivery-item-0");
    expect(preview.files.find(value => value.name === "意见处置矩阵.md")?.text).not.toContain(second);
    expect(preview.files.find(value => value.name === "意见处置矩阵.json")?.text).not.toContain(second);
    expect(verifyManuscriptArchive(createManuscriptArchive(preview.files), preview.files).files).toBe(preview.files.length);
    expect(handoff.preview(input).previewHash).toBe(preview.previewHash);
    expect(preview.revisionDelivery?.reports).toEqual(expect.arrayContaining([
      expect.objectContaining({ reportId: oldReport.id, included: false, purposes: ["opinion_comparison"], statuses: [expect.objectContaining({ status: "historical" })] }),
      expect.objectContaining({ reportId: newReport.id, included: false, purposes: ["opinion_comparison"] }),
    ]));
    expect(preview.files.some(value => value.name.startsWith("复现依据/"))).toBe(false);
    const withReports = handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, reportIds: [oldReport.id, newReport.id] } });
    expect(withReports.files.filter(value => value.name.startsWith("复现依据/"))).toHaveLength(4);
    expect(withReports.previewHash).not.toBe(preview.previewHash);
    const otherItemEdited = await api.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: saved.draftId,
      requestId: "delivery-unselected-edit", items: saved.round.items.map(row => row.id === "delivery-item-1" ? { ...row, summary: "Other item changed" } : row),
      unprocessed: saved.round.unprocessed, responses: saved.round.responses }, "user");
    expect(handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, reportIds: [oldReport.id, newReport.id] } }).previewHash).toBe(withReports.previewHash);
    await api.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: otherItemEdited.draftId,
      requestId: "delivery-selected-edit", items: otherItemEdited.round.items, unprocessed: otherItemEdited.round.unprocessed,
      responses: otherItemEdited.round.responses.map(response => response.id === "response-delivery-item-0" ? { ...response, text: "The author revised this reply." } : response) }, "user");
    const afterReplyEdit = handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, reportIds: [oldReport.id, newReport.id] } });
    expect(afterReplyEdit.previewHash).not.toBe(withReports.previewHash);
    expect(afterReplyEdit.revisionDelivery?.currentOpinionStatuses).toContainEqual({ itemId: "delivery-item-0", status: "needs_review" });
    const beforeNewer = afterReplyEdit.previewHash;
    await adoptReport("delivery-report-third", newReport.id);
    expect(handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, reportIds: [oldReport.id, newReport.id] } }).previewHash).not.toBe(beforeNewer);
    expect(() => handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, matrix: { ...matrix, receiptId: replies.receiptId } } })).toThrow();
    expect(() => handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, matrix: otherMatrix } })).toThrow("revision_delivery_matrix_mismatch");
    expect(() => handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, reportIds: ["not-referenced"] } })).toThrow();
    expect(api.deliveryChoices({ candidateId: opened.roundCandidateId }).replies).toContainEqual(expect.objectContaining({ ...replies, matrix, itemIds: ["delivery-item-0"] }));
    const siblingContract = await reproduction.save({ requestId: "delivery-contract-earlier-rule", parentId: contract.id,
      contract: { ...contractDefinition, targets: [{ ...target, rule: { kind: "absolute", absolute: 0.1, reason: "Earlier author-selected tolerance" } }] } });
    const siblingReport = await adoptReport("delivery-report-earlier-rule", null, siblingContract.id);
    // A pre-existing sibling is a valid historical relationship even though
    // the current writer correctly rejects creating a stale branch directly.
    const siblingCandidate = await reproduction.materials.intake({ requestId: "reproduction:contract:delivery-contract-sibling-fixture",
      name: "reproduction-targets.json", mode: "text", derivedFromCandidateIds: [contract.id, f.source.material.candidateId],
      text: JSON.stringify({ format: "sestina-reproduction-contract", schemaVersion: "1.0.0", projectId: f.k.projectId,
        groupId: contract.id, parentId: contract.id, contract: { ...contractDefinition,
          targets: [{ ...target, rule: { kind: "absolute", absolute: 0.01, reason: "Author-selected tolerance" } }] } }) });
    const changedContract = reproduction.read({ contractId: siblingCandidate.id });
    const changedReport = await adoptReport("delivery-report-new-rule", null, changedContract.id);
    // A later report can merely restate the same comparison; the explicitly
    // selected prior report must remain usable without forcing that replacement.
    await adoptReport("delivery-report-same-comparison-new-presentation", changedReport.id, changedContract.id);
    const current = api.read({ candidateId: opened.roundCandidateId });
    const oldEvidence = required(current.availableReproductions.find(ref => ref.reportId === siblingReport.id)),
      changedEvidence = required(current.availableReproductions.find(ref => ref.reportId === changedReport.id));
    expect(() => api.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: current.draftId,
      requestId: "delivery-forged-historical-review", items: current.round.items, unprocessed: current.round.unprocessed,
      responses: current.round.responses.map(response => response.id === "response-delivery-item-0" ? { ...response,
        basisReview: { id: "forged", itemIds: ["delivery-item-0"], basisDigest: "a".repeat(64), reason: "Forged" } } : response) }, "user")).toThrow("opinion_binding_changed");
    const comparisonDraft = await api.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: current.draftId,
      requestId: "delivery-select-historical-comparison", items: current.round.items.map(item => item.id === "delivery-item-0"
        ? { ...item, reproductionRefs: [oldEvidence, changedEvidence] } : item), unprocessed: current.round.unprocessed,
      responses: current.round.responses.map(response => response.id === "response-delivery-item-0"
        ? { ...response, text: "The earlier comparison used an absolute tolerance of 0.1; the later report uses 0.01. Neither was run." } : response) }, "user");
    const reviewedComparison = await api.reviewResponseBasis({ candidateId: opened.roundCandidateId, draftId: comparisonDraft.draftId,
      requestId: "delivery-review-historical-comparison", responseId: "response-delivery-item-0",
      reason: "I explicitly compared the two adopted reports and their different rules." });
    expect(reviewedComparison.invalidations.some(value => value.itemIds.includes("delivery-item-0"))).toBe(false);
    const comparedMatrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: reviewedComparison.draftId,
      requestId: "delivery-compared-matrix-review", reason: "Adopt the comparison matrix" }, f.cap);
    const comparedMatrixEffect = required(comparedMatrixReview.effectDraft), comparedMatrixReceipt = f.k.commitEffect(comparedMatrixReview.id,
      comparedMatrixReview.version, comparedMatrixEffect.previewHash, required(comparedMatrixEffect.authorityCommandId), f.cap);
    const comparedMatrix = { artifactId: required(comparedMatrixReceipt.resultingObjects.find(value => value.kind === "artifact")?.id),
      revisionId: required(comparedMatrixReceipt.resultingObjects.find(value => value.kind === "revision")?.id), receiptId: comparedMatrixReceipt.id };
    const comparedReplyReview = await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: reviewedComparison.draftId,
      matrix: comparedMatrix, scope: ["delivery-item-0"], requestId: "delivery-compared-reply-review", reason: "Adopt the author's before and after explanation" }, f.cap);
    const comparedReplyEffect = required(comparedReplyReview.effectDraft), comparedReplyReceipt = f.k.commitEffect(comparedReplyReview.id,
      comparedReplyReview.version, comparedReplyEffect.previewHash, required(comparedReplyEffect.authorityCommandId), f.cap);
    const comparedReplies = { artifactId: required(comparedReplyReceipt.resultingObjects.find(value => value.kind === "artifact")?.id),
      revisionId: required(comparedReplyReceipt.resultingObjects.find(value => value.kind === "revision")?.id), receiptId: comparedReplyReceipt.id };
    const compared = handoff.preview({ ...input, revisionDelivery: { replies: comparedReplies, matrix: comparedMatrix,
      reportIds: [siblingReport.id, changedReport.id] } });
    expect(compared.revisionDelivery?.reports.map(value => value.reportId)).toEqual(expect.arrayContaining([siblingReport.id, changedReport.id]));
    expect(compared.revisionDelivery?.comparisonReviews).toContainEqual(expect.objectContaining({ itemIds: ["delivery-item-0"], reason: "I explicitly compared the two adopted reports and their different rules." }));
    expect(compared.files.filter(value => value.name.startsWith("复现依据/"))).toHaveLength(4);
    const newerContract = await reproduction.save({ requestId: "delivery-contract-after-review", parentId: changedContract.id,
      contract: { ...contractDefinition, targets: [{ ...target, rule: { kind: "absolute", absolute: 0.005, reason: "Changed after author review" } }] } });
    await adoptReport("delivery-report-after-review", null, newerContract.id);
    expect(api.read({ candidateId: opened.roundCandidateId }).invalidations.some(value => value.itemIds.includes("delivery-item-0"))).toBe(true);
    const afterComparisonChanged = handoff.preview({ ...input, revisionDelivery: { replies: comparedReplies, matrix: comparedMatrix,
      reportIds: [siblingReport.id, changedReport.id] } });
    expect(afterComparisonChanged.previewHash).not.toBe(compared.previewHash);
    expect(afterComparisonChanged.revisionDelivery?.comparisonReviews).toEqual([]);
    const otherProject = await agentFixture(false);
    try {
      const foreign = required(otherProject.source.sourceRef);
      const foreignReceipt = required(otherProject.k.database.get<{ receipt_id: string }>(
        "SELECT receipt_id FROM research_transition_receipts WHERE project_id=? LIMIT 1", otherProject.k.projectId));
      expect(() => handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery,
        replies: { artifactId: foreign.artifactId, revisionId: foreign.revisionId, receiptId: foreignReceipt.receipt_id } } })).toThrow("receipt_missing");
    } finally { await otherProject.close(); }
    const committedReview = f.k.readReview(repliesReview.id, f.cap).review, committedEffect = required(committedReview.effectDraft);
    expect(() => { assertOpinionReceiptReview(repliesReceipt, { ...committedReview,
      effectDraft: { ...committedEffect, effectId: "forged-effect-identity" } }); }).toThrow("receipt_mismatch");
    expect(() => { assertOpinionReceiptReview(repliesReceipt, committedReview); }).not.toThrow();
  } finally { await f.close(); }
}, 120_000);
