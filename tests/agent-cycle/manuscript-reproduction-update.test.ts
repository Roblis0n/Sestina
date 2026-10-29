import { expect, it, vi } from "vitest";
import { KernelManuscripts, KernelReproduction, openResearchDeliberationKernel } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

it("previews an explicitly selected cross-contract reproduction and preserves author edits until explicitly resolved", async () => {
  const f = await agentFixture(false);
  try {
    const reproduction = new KernelReproduction(f.k.database, f.k.projectId), manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const contract = {
      schemaVersion: "1.0.0", title: "Synthetic paper", dataOrigin: "synthetic_demo", dataOriginNote: "Synthetic only", conditions: "No execution", confirmed: true,
      targets: [{ id: "mean", kind: "numeric", source: { ref: f.source.sourceRef, start: 0, end: f.source.text.length, quote: f.source.text }, manualLocator: "Table 1", metric: "Mean", definition: "Mean score", sample: "Synthetic sample", reportedText: "9.0", value: 9, unit: "points", precision: "one decimal", requiredData: ["data"], requiredCode: [], missing: ["input missing"], mapping: null, rule: { kind: "absolute", absolute: 1, reason: "synthetic rule" } }], workflow: null, patch: null,
    };
    const oldContract = await reproduction.save({ requestId: "manuscript-report-contract-1", parentId: null, contract });
    const newContract = await reproduction.save({ requestId: "manuscript-report-contract-2", parentId: oldContract.id, contract: { ...contract, targets: [{ ...contract.targets[0], rule: { kind: "absolute", absolute: 0, reason: "revised rule" } }] } });
    const author = { summary: "No data", explanations: [], limitations: "No execution", rerunConditions: "Data required" };
    const oldReport = await reproduction.saveReport({ requestId: "manuscript-report-1", parentId: null, contractId: oldContract.id, runId: null, timing: "prospective", sourceRef: null, author });
    const newReport = await reproduction.saveReport({ requestId: "manuscript-report-2", parentId: null, contractId: newContract.id, runId: null, timing: "prospective", sourceRef: null, author: { ...author, summary: "Rule revised" } });
    const unadopted = await reproduction.saveReport({ requestId: "manuscript-report-pending", parentId: newReport.id, contractId: newContract.id, runId: null, timing: "prospective", sourceRef: null, author });
    const unrelatedContract = await reproduction.save({ requestId: "unrelated-contract", parentId: null, contract });
    const unrelatedReport = await reproduction.saveReport({ requestId: "unrelated-report", parentId: null, contractId: unrelatedContract.id, runId: null, timing: "prospective", sourceRef: null, author });
    const adoptReport = async (reportId: string) => {
      await f.k.paperReproduction("prepare", { reportId, reason: "Adopt synthetic report" }, f.cap);
      const reviewId = f.k.hostDraftStatus("reproduction", `reproduction:${reportId}`)?.reviewId;
      if (!reviewId) throw Error("missing_review");
      const review = f.k.readReview(reviewId, f.cap).review, effect = review.effectDraft;
      if (!effect?.authorityCommandId) throw Error("missing_effect");
      f.k.commitEffect(review.id, review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    };
    await adoptReport(oldReport.id);
    const created = await manuscripts.create({ requestId: "manuscript-with-report", title: "Manuscript", language: "en", selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: oldReport.id } });
    const initialStatus = created.sourceStates.find((item) => item.kind === "reproduction");
    expect(initialStatus?.state).toBe("changed");
    expect(initialStatus?.candidates).toEqual([]);
    expect(initialStatus?.candidateIssues?.some((issue) => issue.reportId === newReport.id && issue.status === "not_adopted")).toBe(true);
    expect(initialStatus?.candidateIssues?.some((issue) => issue.reportId === unrelatedReport.id)).toBe(false);
    expect(initialStatus?.unresolvedReportCount).toBe(1);
    await adoptReport(newReport.id);
    const realReportView = reproduction.reportView.bind(reproduction);
    const unavailableReport = vi.spyOn(KernelReproduction.prototype, "reportView").mockImplementation((input) => {
      const report = realReportView(input);
      return report.id === newReport.id ? { ...report, verified: false } : report;
    });
    const unavailableState = manuscripts.read({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId }).sourceStates.find((item) => item.kind === "reproduction");
    expect(unavailableState?.candidateIssues?.some((issue) => issue.reportId === newReport.id && issue.status === "unverifiable")).toBe(true);
    expect(unavailableState?.candidates?.some((candidate) => candidate.reportId === newReport.id)).toBe(false);
    unavailableReport.mockRestore();
    const unavailableSelected = vi.spyOn(KernelReproduction.prototype, "reportView").mockImplementation((input) => {
      const report = realReportView(input);
      return report.id === oldReport.id ? { ...report, verified: false } : report;
    });
    expect(manuscripts.read({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId }).sourceStates.find((item) => item.kind === "reproduction")?.state).toBe("unavailable");
    unavailableSelected.mockRestore();
    const newReviewId = f.k.hostDraftStatus("reproduction", `reproduction:${newReport.id}`)?.reviewId;
    if (!newReviewId) throw Error("missing_new_report_review");
    const realGet = f.k.database.get.bind(f.k.database);
    const missingReview = vi.spyOn(f.k.database, "get").mockImplementation((sql, ...params) =>
      sql.includes("FROM research_reviews") && params.includes(newReviewId) ? undefined : realGet(sql, ...params));
    try {
      const noReceiptProof = manuscripts.read({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId }).sourceStates.find((item) => item.kind === "reproduction");
      expect(noReceiptProof?.candidateIssues?.some((issue) => issue.reportId === newReport.id && issue.status === "unverifiable")).toBe(true);
      expect(noReceiptProof?.candidates?.some((candidate) => candidate.reportId === newReport.id)).toBe(false);
    } finally { missingReview.mockRestore(); }
    const forgedRedaction = vi.spyOn(f.k.database, "get").mockImplementation((sql, ...params) => {
      const row = realGet(sql, ...params);
      if (!row || !sql.includes("FROM research_reviews") || !params.includes(newReviewId)) return row;
      const data = JSON.parse(String(row.data)) as Record<string, unknown>;
      delete data.intake;
      data.effectDraft = null;
      data.bodyRedaction = { redactionId: `rapc_${"0".repeat(26)}`, originalRecordHash: "0".repeat(64) };
      return { ...row, data: JSON.stringify(data) };
    });
    try {
      const forged = manuscripts.read({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId }).sourceStates.find((item) => item.kind === "reproduction");
      expect(forged?.candidateIssues?.some((issue) => issue.reportId === newReport.id && issue.status === "unverifiable")).toBe(true);
      expect(forged?.candidates?.some((candidate) => candidate.reportId === newReport.id)).toBe(false);
    } finally { forgedRedaction.mockRestore(); }
    const adoptManuscript = async (draft: typeof created, requestId: string) => {
      const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: draft.manuscript.manuscriptId, draftId: draft.manuscript.draftId, previewHash: draft.previewHash, requestId, reason: "Adopt synthetic manuscript", target: null }, f.cap), effect = prepared.review.effectDraft;
      if (!effect?.authorityCommandId) throw Error("missing_manuscript_effect");
      return f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    };
    const oldReceipt = await adoptManuscript(manuscripts.read({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId }), "adopt-original-manuscript");
    const reportBlock = created.manuscript.sections.find((section) => section.kind === "reproduction")?.blocks[0];
    const introduction = created.manuscript.sections.find((section) => section.kind === "introduction")?.blocks[0];
    if (!reportBlock || !introduction) throw Error("missing_blocks");
    const edited = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "edit-report-and-body", edits: [{ blockId: reportBlock.id, text: "Author's own interpretation of the old report." }, { blockId: introduction.id, text: "Author's independent introduction." }] });
    const changedBlock = edited.manuscript.sections.flatMap((section) => section.blocks).find((block) => block.id === reportBlock.id);
    expect(changedBlock).toMatchObject({ basis: "author_claim", updateStatus: "needs_calibration" });
    const status = edited.sourceStates.find((item) => item.kind === "reproduction");
    expect(status).toMatchObject({ selectedRevisionId: oldReport.id, currentRevisionId: null, state: "changed" });
    expect(status?.candidateIssues?.some((issue) => issue.reportId === unadopted.id && issue.status === "not_adopted")).toBe(true);
    expect(() => manuscripts.checkUpdates({ manuscriptId: edited.manuscript.manuscriptId, draftId: edited.manuscript.draftId, reproductionReportId: unadopted.id })).toThrow();
    const preview = manuscripts.checkUpdates({ manuscriptId: edited.manuscript.manuscriptId, draftId: edited.manuscript.draftId, reproductionReportId: newReport.id });
    const change = preview.sourceChanges.find((item) => item.kind === "reproduction");
    expect(change).toMatchObject({ oldRevisionId: oldReport.id, newRevisionId: newReport.id, state: "newer_available", reproductionComparison: { relation: "related", old: { reportId: oldReport.id, contractId: oldContract.id }, new: { reportId: newReport.id, contractId: newContract.id }, targets: [{ targetId: "mean" }] } });
    expect(change?.reproductionComparison?.targets[0]?.changedFields).toContain("rule");
    expect(change?.blocks[0]).toMatchObject({ reproductionConflict: { authorEdited: true, originalText: oldReport.markdown, currentText: "Author's own interpretation of the old report.", proposedText: newReport.markdown } });
    const request = { manuscriptId: edited.manuscript.manuscriptId, draftId: edited.manuscript.draftId, requestId: "preserve-report-edits", previewHash: preview.previewHash, blockIds: [reportBlock.id], sourceChoices: [{ kind: "reproduction", reportId: newReport.id }] };
    await expect(manuscripts.update(request)).rejects.toThrow();
    await adoptReport(unrelatedReport.id);
    await expect(manuscripts.update({ ...request, sourceChoices: [{ kind: "reproduction", reportId: newReport.id, conflictResolution: "keep" }] })).rejects.toThrow();
    const refreshed = manuscripts.checkUpdates({ manuscriptId: edited.manuscript.manuscriptId, draftId: edited.manuscript.draftId, reproductionReportId: newReport.id });
    const finalRequest = { ...request, previewHash: refreshed.previewHash, sourceChoices: [{ kind: "reproduction", reportId: newReport.id, conflictResolution: "keep" }] };
    const realIntake = manuscripts.materials.intake.bind(manuscripts.materials);
    const interrupted = vi.spyOn(manuscripts.materials, "intake").mockImplementation(async (...args) => {
      const input = args[0] as { requestId?: string };
      if (input.requestId?.startsWith("manuscript:draft:")) throw Error("synthetic_interruption");
      return realIntake(...args);
    });
    await expect(manuscripts.update(finalRequest)).rejects.toThrow("synthetic_interruption");
    interrupted.mockRestore();
    expect(manuscripts.read({ manuscriptId: edited.manuscript.manuscriptId }).manuscript.draftId).toBe(edited.manuscript.draftId);
    const updated = await manuscripts.update(finalRequest);
    expect(updated.manuscript.manuscriptId).toBe(created.manuscript.manuscriptId);
    expect(updated.manuscript.selection.reproductionReportId).toBe(newReport.id);
    expect(updated.manuscript.sections.flatMap((section) => section.blocks).find((block) => block.id === reportBlock.id)).toMatchObject({ text: "Author's own interpretation of the old report.", basis: "author_claim", reproductionReportId: newReport.id, updateStatus: "needs_calibration" });
    expect(updated.manuscript.sections.flatMap((section) => section.blocks).find((block) => block.id === introduction.id)?.text).toBe("Author's independent introduction.");
    expect(updated.manuscript.sections.map((section) => ({ ...section, blocks: section.blocks.filter((block) => block.id !== reportBlock.id) })))
      .toEqual(edited.manuscript.sections.map((section) => ({ ...section, blocks: section.blocks.filter((block) => block.id !== reportBlock.id) })));
    expect(updated.manuscript.references).toEqual(edited.manuscript.references);
    expect({ ...updated.manuscript.selection, reproductionReportId: null }).toEqual({ ...edited.manuscript.selection, reproductionReportId: null });
    expect((await manuscripts.update(finalRequest)).manuscript.draftId).toBe(updated.manuscript.draftId);
    await expect(manuscripts.update({ ...finalRequest, sourceChoices: [{ kind: "reproduction", reportId: newReport.id, conflictResolution: "replace" }] })).rejects.toThrow();
    await expect(manuscripts.update({ ...request, requestId: "stale-update", sourceChoices: [{ kind: "reproduction", reportId: newReport.id, conflictResolution: "replace" }] })).rejects.toThrow();
    expect(manuscripts.read({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId }).manuscript.selection.reproductionReportId).toBe(oldReport.id);
    const newReceipt = await adoptManuscript(updated, "adopt-updated-manuscript");
    expect(newReceipt.effectKind).toBe("append_revision");
    expect(newReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id).toBe(oldReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id);
    expect(manuscripts.read({ manuscriptId: created.manuscript.manuscriptId, draftId: updated.manuscript.draftId }).adoption?.receiptId).toBe(newReceipt.id);

    const second = await manuscripts.create({ requestId: "unmodified-report-manuscript", title: "Second manuscript", language: "en", selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: oldReport.id } });
    const secondBlock = second.manuscript.sections.find((section) => section.kind === "reproduction")?.blocks[0];
    if (!secondBlock) throw Error("missing_second_block");
    const uncertain = manuscripts.checkUpdates({ manuscriptId: second.manuscript.manuscriptId, draftId: second.manuscript.draftId, reproductionReportId: unrelatedReport.id });
    expect(uncertain.sourceChanges.find((change) => change.kind === "reproduction")?.reproductionComparison?.relation).toBe("uncertain");
    const uncertainRequest = { manuscriptId: second.manuscript.manuscriptId, draftId: second.manuscript.draftId, previewHash: uncertain.previewHash, requestId: "explicit-unrelated-selection", blockIds: [secondBlock.id], sourceChoices: [{ kind: "reproduction", reportId: unrelatedReport.id }] };
    await expect(manuscripts.update(uncertainRequest)).rejects.toThrow();
    const replaced = await manuscripts.update({ ...uncertainRequest, sourceChoices: [{ kind: "reproduction", reportId: unrelatedReport.id, confirmUncertainRelation: true }] });
    expect(replaced.manuscript.sections.flatMap((section) => section.blocks).find((block) => block.id === secondBlock.id)).toMatchObject({ reproductionReportId: unrelatedReport.id, text: unrelatedReport.markdown, basis: "reproduction_report" });

    const third = await manuscripts.create({ requestId: "race-report-manuscript", title: "Race manuscript", language: "en", selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: oldReport.id } });
    const thirdBlock = third.manuscript.sections.find((section) => section.kind === "reproduction")?.blocks[0];
    if (!thirdBlock) throw Error("missing_third_block");
    await f.k.paperReproduction("prepare", { reportId: unadopted.id, reason: "Adopt during another writer's intake" }, f.cap);
    const raceReviewId = f.k.hostDraftStatus("reproduction", `reproduction:${unadopted.id}`)?.reviewId;
    if (!raceReviewId) throw Error("missing_race_review");
    const other = await openResearchDeliberationKernel(f.root, f.options), raceReview = other.readReview(raceReviewId, f.cap).review, raceEffect = raceReview.effectDraft;
    if (!raceEffect?.authorityCommandId) throw Error("missing_race_effect");
    const racePreview = manuscripts.checkUpdates({ manuscriptId: third.manuscript.manuscriptId, draftId: third.manuscript.draftId, reproductionReportId: newReport.id });
    let secondWriterCommitted = false;
    const race = vi.spyOn(manuscripts.materials, "intake").mockImplementation(async (...args) => {
      const input = args[0] as { requestId?: string };
      if (input.requestId?.startsWith("manuscript:draft:")) Object.defineProperty(manuscripts.materials, "faultInjection", { configurable: true, value: (point: string) => {
        if (point === "blob_published" && !secondWriterCommitted) {
          other.commitEffect(raceReview.id, raceReview.version, raceEffect.previewHash, raceEffect.authorityCommandId ?? "", f.cap);
          secondWriterCommitted = true;
        }
      } });
      return realIntake(...args);
    });
    try {
      await expect(manuscripts.update({ manuscriptId: third.manuscript.manuscriptId, draftId: third.manuscript.draftId, previewHash: racePreview.previewHash,
        requestId: "report-changed-during-update", blockIds: [thirdBlock.id], sourceChoices: [{ kind: "reproduction", reportId: newReport.id }] })).rejects.toThrow();
      expect(secondWriterCommitted).toBe(true);
    } finally { race.mockRestore(); Object.defineProperty(manuscripts.materials, "faultInjection", { configurable: true, value: undefined }); other.close(); }
    expect(manuscripts.read({ manuscriptId: third.manuscript.manuscriptId }).manuscript.draftId).toBe(third.manuscript.draftId);
  } finally { await f.close(); }
});
