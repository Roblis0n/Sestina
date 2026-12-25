import { expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { KernelManuscripts, KernelReproduction } from "@sestina/core";
import { KernelManuscriptHandoff } from "../../packages/core/src/kernel-manuscript-handoff.js";
import { KernelRevisionDeliveries } from "../../packages/core/src/kernel-revision-deliveries.js";
import { assertOpinionReceiptReview, KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { createManuscriptArchive, verifyManuscriptArchive } from "../../packages/core/src/manuscript-archive.js";
import { agentFixture } from "./agent-fixture.js";
import { decodeManuscriptHandoffPreview } from "../../apps/research-room/client/src/api/manuscript-dto.js";
import { analysisTableJoinObservationDetails, analysisTableJoinOverallObservationDetails } from "../../packages/core/src/kernel-analysis-table-join-comparison.js";
import { manuscriptFigureObservationDetails } from "../../packages/core/src/kernel-manuscript-figure-observations.js";

vi.mock("../../packages/core/src/kernel-analysis-table-join-comparison.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../packages/core/src/kernel-analysis-table-join-comparison.js")>(),
  analysisTableJoinObservationDetails: vi.fn(),
  analysisTableJoinOverallObservationDetails: vi.fn(),
}));
vi.mock("../../packages/core/src/kernel-manuscript-figure-observations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../packages/core/src/kernel-manuscript-figure-observations.js")>(),
  manuscriptFigureObservationDetails: vi.fn(),
}));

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
    const secondReview = await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: saved.draftId,
      matrix: otherMatrix, scope: [required(items[1]).id], requestId: "delivery-second-reply", reason: "Adopt independent second reply" }, f.cap);
    const secondEffect = required(secondReview.effectDraft), secondReceipt = f.k.commitEffect(secondReview.id, secondReview.version,
      secondEffect.previewHash, required(secondEffect.authorityCommandId), f.cap);
    const secondReply = { artifactId: required(secondReceipt.resultingObjects.find(value => value.kind === "artifact")?.id),
      revisionId: required(secondReceipt.resultingObjects.find(value => value.kind === "revision")?.id), receiptId: secondReceipt.id };
    const document = { name: "Two replies", description: "Independent decisions", title: "Response to reviewers", preface: "Thank you.",
      groupBy: "none" as const, includeLocation: true, includeEvidence: true, includeAttachments: true, docx: false, pdf: false };
    const entries = [{ replies: secondReply, matrix: otherMatrix, reportIds: [] }, { replies, matrix, reportIds: [oldReport.id] }];
    const combined = { ...input, revisionDelivery: { entries, document } };
    const combinedPreview = handoff.preview(combined);
    const combinedIndex = JSON.parse(required(combinedPreview.files.find(row => row.name === "返修来源与版本索引.json")?.text)) as {
      entries: Record<string, unknown>[];
    };
    expect(combinedIndex).toMatchObject({ schemaVersion: "2.0.0", document, entries: [{ replies: secondReply, matrix: otherMatrix },
      { replies, matrix }] });
    expect(combinedPreview.revisionDelivery?.entries?.map(entry => entry.itemIds)).toEqual([["delivery-item-1"], ["delivery-item-0"]]);
    expect(combinedPreview.files.filter(row => row.name.endsWith("/意见处置矩阵.json"))).toHaveLength(2);
    expect(combinedPreview.files.find(row => row.name === "逐条回复.md")?.text).toContain(second);
    expect(combinedPreview.files.find(row => row.name === "逐条回复.md")?.text).toContain("Author reply for delivery-item-0.");
    expect(() => handoff.preview({ ...input, revisionDelivery: { entries: [...entries, required(entries[0])], document } })).toThrow();
    expect(() => handoff.preview({ ...input, revisionDelivery: { entries: [{ replies, matrix: otherMatrix, reportIds: [] }], document } }))
      .toThrow("revision_delivery_matrix_mismatch");
    expect(() => handoff.prepare({ ...input, revisionDelivery: { entries: entries.slice().reverse(), document } }, combinedPreview.previewHash))
      .toThrow("source_changed");
    const deliveries = new KernelRevisionDeliveries(f.k.database, f.k.projectId);
    const draft = await deliveries.saveDraft({ selection: combined });
    const draft2 = await deliveries.saveDraft({ draftId: draft.draftId, expectedVersion: 1,
      selection: { ...combined, revisionDelivery: { entries, document: { ...document, name: "New draft title" } } } });
    expect(draft2).toMatchObject({ draftId: draft.draftId, version: 2 });
    await expect(deliveries.saveDraft({ draftId: draft.draftId, expectedVersion: 1, selection: combined })).rejects.toThrow("stale_revision");
    const metadata = (files: typeof combinedPreview.files) => {
      const archive = createManuscriptArchive(files);
      return { archiveDigest: createHash("sha256").update(archive).digest("hex"), archivePath: "synthetic.zip", archiveBytes: archive.length,
        files: files.map(({ name, digest, bytes }) => ({ path: name, digest, bytes })),
        manuscriptIndex: JSON.parse(required(files.find(row => row.name === "来源与运行索引.json")?.text)) as unknown,
        index: JSON.parse(required(files.find(row => row.name === "返修来源与版本索引.json")?.text)) as unknown };
    };
    const exported = { ...metadata(combinedPreview.files), source: "export" as const, selection: combined };
    const history = await deliveries.recordHistory(exported);
    expect(history.wordReadyItemIds).toEqual([]);
    const sent = { manuscript: { ...identity, artifactId: adoption.artifactId, revisionId: adoption.revisionId },
      sent: { digest: "f".repeat(64) }, deliveryIndexDigest: "a".repeat(64) };
    expect(deliveries.wordOrigins(sent)).toEqual([]);
    expect(deliveries.wordOrigins({ ...sent, deliveryIndexDigest: undefined })).toEqual([]);
    expect((await deliveries.recordHistory(exported)).historyId).toBe(history.historyId);
    const reopened = new KernelRevisionDeliveries(f.k.database, f.k.projectId).workspace({ manuscriptId: identity.manuscriptId });
    expect(reopened.drafts).toMatchObject([{ version: 2, draftId: draft.draftId }]);
    expect(reopened.history).toMatchObject([{ selection: combined, files: exported.files, archiveDigest: exported.archiveDigest }]);
    expect(reopened.items.map(item => item.replies[0]?.revisionId)).toEqual([replies.revisionId, secondReply.revisionId]);
    const relocation = { manuscriptId: identity.manuscriptId, historyId: history.historyId, archivePath: "relocated.zip",
      archiveDigest: history.archiveDigest, archiveBytes: history.archiveBytes };
    await expect(deliveries.relocateHistory({ ...relocation, archiveDigest: "0".repeat(64) })).rejects.toThrow();
    await deliveries.relocateHistory(relocation);
    await deliveries.relocateHistory({ ...relocation, archivePath: exported.archivePath });
    await deliveries.relocateHistory(relocation);
    expect(deliveries.history({ manuscriptId: identity.manuscriptId, historyId: history.historyId }).archivePath).toBe("relocated.zip");
    const discussion = { ...combined, revisionDelivery: { entries, document: { ...document, includeHistory: true } } };
    expect(handoff.preview(discussion).revisionDelivery?.responseDocument?.options.includeHistory).toBe(true);
    expect(combinedPreview.revisionDelivery?.responseDocument?.manuscriptTitle).toBeTruthy();
    expect(() => handoff.preview({ ...combined, revisionDelivery: { entries, document: { ...document, includeHistory: 1 } } })).toThrow();
    const forged = { ...exported, source: "import", index: { ...combinedIndex, entries: [{ ...combinedIndex.entries[0], replies }, combinedIndex.entries[1]] } };
    expect(() => deliveries.previewHistory(forged)).toThrow();
    const preview = handoff.preview(input);
    const legacy = deliveries.previewHistory({ ...metadata(preview.files), source: "import" });
    expect(legacy.selection.revisionDelivery.entries).toEqual([input.revisionDelivery]);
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
    {
      const oldStatistics = '{"overall":{"n":5,"mean":34.8},"side":"old"}';
      const newStatistics = '{"overall":{"n":5,"mean":34.8},"side":"new"}';
      const oldFile = { name: "statistics.json", digest: createHash("sha256").update(oldStatistics).digest("hex"), bytes: Buffer.byteLength(oldStatistics), candidateId: "old-candidate" };
      const newFile = { name: "statistics.json", digest: createHash("sha256").update(newStatistics).digest("hex"), bytes: Buffer.byteLength(newStatistics), candidateId: "new-candidate" };
      const oldRef = { runId: "old-run", output: oldFile }, newRef = { runId: "new-run", output: newFile };
      const row = (group: string | null, value: number, referenceRecord: number | null) =>
        ({ group, value, status: "included", referenceRecord, duplicateOf: null, counted: true, reason: "included" } as const);
      const details = { group: { kind: "overall", group: null }, old: { runId: oldRef.runId, sourceRef: oldRef, reference: { version: 2 } },
        next: { runId: newRef.runId, sourceRef: newRef, reference: { version: 3 } }, beforeEffectiveRows: 5, afterEffectiveRows: 5,
        rows: [10, 24, 30, 40, 70].map((value, i) => ({ observationRecord: i + 1, key: ["A", "C", "B", "D", "E"][i],
          before: row(i === 2 ? null : "甲", value, i === 2 ? null : i + 1), after: row("甲", value, i + 1) })) };
      vi.mocked(analysisTableJoinOverallObservationDetails).mockReturnValue(details as never);
      const realSelection = new KernelOpinions(f.k.database, f.k.projectId).deliverySelection({ ...identity, artifactId: adoption.artifactId,
        revisionId: adoption.revisionId, replies, matrix, reportIds: [] });
      const claim = { responseId: "response-delivery-item-0", itemIds: ["delivery-item-0"], binding: { id: "binding-1",
        kind: "author_basis", referenceId: "association-1", start: 0, end: 7, text: "总体分母相同。" }, status: "current", reasons: [] };
      const association = { id: "association-1", itemId: "delivery-item-0", reason: "Comparison", fact: {
        kind: "word_follow_up_overall_statistics", oldSourceRef: oldRef, newSourceRef: newRef } };
      const mockSelection = vi.spyOn(KernelOpinions.prototype, "deliverySelection").mockReturnValue({ ...realSelection,
        authorClaimBindings: [claim], authorAssociations: [association] } as never);
      const mockText = vi.spyOn(handoff.runs, "candidateText").mockImplementation((runId) => runId === "old-run" ? oldStatistics : newStatistics);
      const selectedOverall = { responseId: claim.responseId, bindingId: claim.binding.id };
      mockSelection.mockReturnValueOnce({ ...realSelection, authorClaimBindings: [{
        ...claim, binding: { ...claim.binding, start: 9, end: 16 },
      }], authorAssociations: [association] } as never);
      expect(handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, overallObservations: selectedOverall } })
        .revisionDelivery?.overallObservations?.binding.start).toBe(9);
      const withOverall = handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, overallObservations: selectedOverall } });
      expect(analysisTableJoinOverallObservationDetails).toHaveBeenCalledWith(handoff.materials, { resultRef: oldRef, newSourceRef: newRef });
      const overall = required(withOverall.revisionDelivery?.overallObservations);
      expect(overall).toMatchObject({ ...selectedOverall, itemId: "delivery-item-0", associationId: "association-1",
        beforeSummary: { effectiveRows: 5, sum: 174, mean: 34.8 }, afterSummary: { effectiveRows: 5, sum: 174, mean: 34.8 } });
      const csvText = required(withOverall.files.find(entry => entry.name === overall.path)?.text);
      expect(csvText).toContain("B,缺失分组,30,是,计入,甲,30,是,计入,未匹配对照记录,实际组名");
      expect(withOverall.files.find(entry => entry.name === overall.statistics.old.path)?.text).toBe(oldStatistics);
      expect(withOverall.files.find(entry => entry.name === overall.statistics.next.path)?.text).toBe(newStatistics);
      const index = JSON.parse(required(withOverall.files.find(entry => entry.name === "返修来源与版本索引.json")?.text)) as { overallObservations: unknown };
      expect(index.overallObservations).toMatchObject({ ...selectedOverall, associationId: "association-1", binding: claim.binding,
        statistics: { old: { digest: oldFile.digest }, next: { digest: newFile.digest } } });
      expect(() => handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery,
        overallObservations: { ...selectedOverall, bindingId: "wrong" } } })).toThrow();
      mockText.mockImplementation((runId) => runId === "old-run" ? `${oldStatistics} ` : newStatistics);
      expect(() => handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery,
        overallObservations: selectedOverall } })).toThrow("source_changed");
      expect(handoff.preview(input).revisionDelivery?.overallObservations).toBeUndefined();
      mockText.mockRestore();
      mockSelection.mockRestore();
    }
    const included = { group: "甲", value: 50, status: "included", referenceRecord: 1, duplicateOf: null, counted: true, reason: "included" } as const;
    const outside = { group: null, value: 30, status: "included", referenceRecord: null, duplicateOf: null, counted: false, reason: "unmatched_reference" } as const;
    const missing = { ...included, value: null, status: "missing_value", counted: false, reason: "missing_value" } as const;
    const detailRows = [
      { observationRecord: 3, key: "B", before: outside, after: { ...included, value: 30 } },
      { observationRecord: 4, key: "C", before: included, after: included },
      ...Array.from({ length: 60 }, (_, i) => ({ observationRecord: i + 5, key: `X${i}`, before: included, after: included })),
      { observationRecord: 65, key: "empty", before: missing, after: missing },
      { observationRecord: 66, key: "=2+2", before: { ...outside, group: "缺失分组", referenceRecord: 1, reason: "other_group" }, after: included },
      { observationRecord: 67, key: "'=2+2", before: outside, after: included },
    ];
    const pair = { resultRef: { runId: "first-run" }, newSourceRef: { runId: "second-run" }, group: { kind: "group", group: "甲" }, itemId: "delivery-item-0", responseId: "response-delivery-item-0" } as const;
    vi.mocked(analysisTableJoinObservationDetails).mockReturnValue({ group: pair.group,
      old: { runId: "first-run", sourceRef: pair.resultRef, reference: { version: 2 } },
      next: { runId: "second-run", sourceRef: pair.newSourceRef, reference: { version: 3 } },
      beforeEffectiveRows: 61, afterEffectiveRows: 64, rows: detailRows } as unknown as ReturnType<typeof analysisTableJoinObservationDetails>);
    const withObservations = handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, groupObservations: pair } });
    const csv = required(withObservations.files.find(value => value.name === "正式答复-甲组第2版与第3版观测明细.csv"));
    expect(Buffer.from(required(csv.text), "utf8").subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const rows = required(csv.text).split(/\r?\n/u);
    expect(rows[0]).toContain("第2版观测值,第2版计入甲组均值,第2版纳入说明");
    expect(rows[1]).toContain("B,缺失分组,30,否,未匹配对照记录,甲,30,是,计入");
    expect(rows[2]).toContain("C,甲,50,是,计入,甲,50,是,计入");
    expect(rows.filter(line => line.includes("X")).length).toBe(60);
    expect(rows.find(line => line.includes("empty"))).toContain("甲,,否,数值缺失");
    expect(rows.find(line => line.startsWith("66,"))).toContain(",'=2+2,缺失分组,30,否,属于其他组,甲,50,是,计入,实际组名,实际组名");
    expect(rows.find(line => line.startsWith("67,"))).toContain(",''=2+2,缺失分组,30,否,未匹配对照记录,甲,50,是,计入,缺失,实际组名");
    const detailIndex = JSON.parse(required(withObservations.files.find(value => value.name === "返修来源与版本索引.json")?.text)) as {
      groupObservations: { csvReadingGuide: { encoding: string; recordNumber: string; observedValue: string; spreadsheetTextEscaping: string } };
    };
    expect(detailIndex.groupObservations).toMatchObject({ path: csv.name, digest: csv.digest, itemId: pair.itemId,
      responseId: pair.responseId, beforeEffectiveRows: 61, afterEffectiveRows: 64 });
    const readingGuide = detailIndex.groupObservations.csvReadingGuide;
    expect(readingGuide.encoding).toBe("UTF-8 BOM");
    expect(readingGuide.recordNumber).toContain("不含表头");
    expect(readingGuide.observedValue).toContain("数值缺失");
    expect(readingGuide.spreadsheetTextEscaping).toContain("单引号");
    const withoutDetailIndex = JSON.parse(required(preview.files.find(value => value.name === "返修来源与版本索引.json")?.text)) as { groupObservations?: unknown };
    expect(withoutDetailIndex.groupObservations).toBeUndefined();
    expect(preview.files.some(value => value.name === csv.name)).toBe(false);
    const figureSource = { manuscript: { ...identity, artifactId: adoption.artifactId, revisionId: adoption.revisionId, receiptId: adoption.receiptId },
      sectionId: "section-1", blockId: "figure-block-1", figureNumber: 1,
      figureRef: { artifactId: "figure-artifact", revisionId: "figure-revision" }, figureId: "figure-1",
      plotDataDigest: "a".repeat(64), oldSourceRef: { runId: "figure-run-1" }, newSourceRef: { runId: "figure-run-3" }, group: pair.group,
      oldPlot: { rawValue: 12, effectiveN: 2, reason: null }, newPlot: { rawValue: 40, effectiveN: 2, reason: null } };
    const figureDetails = { group: pair.group,
      old: { runId: "figure-run-1", sourceRef: figureSource.oldSourceRef, reference: { version: 1 } },
      next: { runId: "figure-run-3", sourceRef: figureSource.newSourceRef, reference: { version: 3 } },
      beforeEffectiveRows: 2, afterEffectiveRows: 2, rows: [
        { observationRecord: 1, key: "A", before: { ...included, value: 10 }, after: { ...included, group: "丙", value: 10, counted: false, reason: "other_group" } },
        { observationRecord: 2, key: "A", before: { ...included, value: 14 }, after: { ...included, group: "丙", value: 14, counted: false, reason: "other_group" } },
        { observationRecord: 3, key: "B", before: { ...outside, value: 30 }, after: { ...included, value: 30 } },
        { observationRecord: 4, key: "C", before: { ...outside, value: 50 }, after: { ...included, value: 50 } },
      ] };
    vi.mocked(manuscriptFigureObservationDetails).mockReturnValue(
      { source: figureSource, details: figureDetails } as unknown as ReturnType<typeof manuscriptFigureObservationDetails>);
    const figureSelection = { blockId: figureSource.blockId, group: pair.group };
    const both = handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery,
      groupObservations: pair, figureGroupObservations: figureSelection } });
    const figureCsv = required(both.files.find(value => value.name === "图1-甲组第1版与第3版观测明细.csv"));
    expect(both.files.find(value => value.name === csv.name)?.text).toBe(csv.text);
    const figureRows = required(figureCsv.text).split(/\r?\n/u);
    expect(figureRows[1]).toContain("A,甲,10,是,计入,丙,10,否,属于其他组");
    expect(figureRows[2]).toContain("A,甲,14,是,计入,丙,14,否,属于其他组");
    expect(figureRows[3]).toContain("B,缺失分组,30,否,未匹配对照记录,甲,30,是,计入");
    expect(figureRows[4]).toContain("C,缺失分组,50,否,未匹配对照记录,甲,50,是,计入");
    const bothIndex = JSON.parse(required(both.files.find(value => value.name === "返修来源与版本索引.json")?.text)) as {
      figureGroupObservations: unknown; groupObservations: unknown;
    };
    expect(bothIndex.figureGroupObservations).toMatchObject({ path: figureCsv.name, source: figureSource,
      beforeEffectiveRows: 2, afterEffectiveRows: 2 });
    expect(bothIndex.groupObservations).toMatchObject({ path: csv.name, itemId: pair.itemId, responseId: pair.responseId });
    expect(both.revisionDelivery?.figureGroupObservations).toMatchObject({ path: figureCsv.name, source: figureSource });
    const figureOnly = handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, figureGroupObservations: figureSelection } });
    expect(figureOnly.files.find(value => value.name === figureCsv.name)?.text).toBe(figureCsv.text);
    expect(figureOnly.files.some(value => value.name === csv.name)).toBe(false);
    expect(handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, groupObservations: pair } })
      .files.find(value => value.name === csv.name)?.text).toBe(csv.text);
    expect(() => handoff.prepare({ ...input, revisionDelivery: { ...input.revisionDelivery, groupObservations: pair } }, both.previewHash))
      .toThrow("source_changed");
    expect(() => handoff.prepare(input, withObservations.previewHash)).toThrow("source_changed");
    expect(() => handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery,
      groupObservations: { ...pair, itemId: "delivery-item-1" } } })).toThrow();
    expect(() => handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery,
      groupObservations: { ...pair, responseId: "response-delivery-item-1" } } })).toThrow();
    const withReports = handoff.preview({ ...input, revisionDelivery: { ...input.revisionDelivery, reportIds: [oldReport.id, newReport.id] } });
    expect(withReports.files.filter(value => value.name.startsWith("复现依据/"))).toHaveLength(4);
    expect(withReports.previewHash).not.toBe(preview.previewHash);
    const nextScope = await api.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: saved.draftId,
      requestId: "delivery-select-next-item", items: saved.round.items, unprocessed: saved.round.unprocessed,
      responses: saved.round.responses.map(response => ({ ...response, selected: response.id !== "response-delivery-item-0" })) }, "user");
    expect(handoff.preview(input).revisionDelivery?.currentOpinionStatuses)
      .toContainEqual({ itemId: "delivery-item-0", status: "unchanged" });
    const otherItemEdited = await api.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: nextScope.draftId,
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
