import { dirname, join, resolve } from "node:path";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { KernelManuscripts, KernelReproduction, WORKFLOW_TOOL_LIMITS, openResearchDeliberationKernel } from "@sestina/core";
import { kernelHash, parseMaterialSourceRef, resultsOlsModelId } from "@sestina/research";
import { AnalysisJobService, configureWindowsAnalysisRuntime, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { KernelManuscriptHandoff } from "../../packages/core/src/kernel-manuscript-handoff.js";
import { createManuscriptArchive, verifyManuscriptArchive } from "../../packages/core/src/manuscript-archive.js";
import { withMaterialVerificationScope } from "../../packages/core/src/kernel-materials.js";
import { resolveResultsSource } from "../../packages/core/src/kernel-results.js";
import { reproductionOlsFixture } from "./ols-reproduction-fixture.js";

function required<T>(value: T | null | undefined): T { if (value == null) throw Error("fixture_value_missing"); return value; }
function rawSnapshotPaths(value: unknown, path = "root"): string[] {
  if (Array.isArray(value)) return value.flatMap((entry, index) => rawSnapshotPaths(entry, `${path}[${index}]`));
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  return Object.entries(record).flatMap(([key, entry]) => {
    const forbidden = ["inputSnapshot", "preparedSnapshot", "snapshotText", "preparedRows", "completeRows", "commonRecords", "sourceRecords", "recordPositions", "outputText"].includes(key);
    const snapshotArtifact = key === "text" && typeof entry === "string" && typeof record.name === "string" && /\.(?:json|csv|txt|py|ipynb)$/i.test(record.name);
    return [...(forbidden || snapshotArtifact ? [`${path}.${key}`] : []), ...rawSnapshotPaths(entry, `${path}.${key}`)];
  });
}
let oldTemp: string | undefined, oldTmp: string | undefined;
beforeAll(() => { oldTemp = process.env.TEMP; oldTmp = process.env.TMP; process.env.TEMP = resolve(".tmp/windows-execution/tmp"); process.env.TMP = process.env.TEMP; configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution")); });
afterAll(() => { configureWindowsAnalysisRuntime(undefined); if (oldTemp === undefined) delete process.env.TEMP; else process.env.TEMP = oldTemp; if (oldTmp === undefined) delete process.env.TMP; else process.env.TMP = oldTmp; });

/** Optional checkpoint reuses the exact actual Run during local delivery iteration. */
async function createExecutionCheckpoint(checkpoint: string) {
  const f = await reproductionOlsFixture(), jobs = new AnalysisJobService(f.runs);
  try {
    const reproduction = new KernelReproduction(f.k.database, f.k.projectId), sourceRef = required(f.paper.sourceRef);
    const se = f.target("time_se", "field:x", "standardError", .1, "points / hours");
    const missing = { ...f.target("missing", "field:x", "coefficient", 1.7, "points / hours"), reportedText: "unavailable", value: null, missing: ["Paper value unavailable"] };
    const contract = { ...f.contract, targets: [...f.contract.targets, se, missing] };
    const frozen = await reproduction.save({ requestId: "ols-delivery-contract", parentId: null, contract });
    const prepared = reproduction.prefill({ contractId: frozen.id, generation: 1 });
    const run = f.runs.create({ requestId: prepared.requestId, projectSessionId: "ols-delivery", goal: prepared.goal, scope: { ...f.scope, materials: prepared.materials, workflow: prepared.workflow,
      reproductionOrigin: prepared.reproductionOrigin, provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS } });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    jobs.start(run.id);
    const outcome = await jobs.wait(run.id);
    expect(outcome.run.status, JSON.stringify(outcome)).toBe("completed");
    const actual = f.k.resultsSources({}, f.cap).sources.find(row => row.ref.runId === run.id);
    if (!actual) {
      const attempt = f.runs.repository.records(run.id, "attempt").find(item => (item.payload.input as { name?: string } | undefined)?.name === "analysis_job");
      throw Error(`actual_ols_source_unavailable:${JSON.stringify(attempt?.payload.result ?? null)}`);
    }
    await jobs.quiesce();
    f.k.close();
    await mkdir(checkpoint, { recursive: true });
    await cp(f.root, join(checkpoint, "project"), { recursive: true, errorOnExist: true, force: false });
    await writeFile(join(checkpoint, "identity.json"), JSON.stringify({ contractId: frozen.id, runId: run.id, paperRef: sourceRef }, null, 2));
  } finally { await jobs.quiesce(); await f.close(); }
}

it.runIf(process.platform === "win32" || process.platform === "linux")("carries one actual prospective OLS run through adopted target evidence, selected manuscript update and revision ZIP", async () => {
  const configuredCheckpoint = process.env.SESTINA_OLS_DELIVERY_CHECKPOINT;
  const checkpoint = configuredCheckpoint ? resolve(configuredCheckpoint) : await mkdtemp(join(tmpdir(), "sestina-ols-delivery-checkpoint-"));
  let root: string | undefined;
  try {
    const exists = await readFile(join(checkpoint, "identity.json"), "utf8").then(() => true, () => false);
    if (!exists) await createExecutionCheckpoint(checkpoint);
    const saved = JSON.parse(await readFile(join(checkpoint, "identity.json"), "utf8")) as { contractId: string; runId: string; paperRef: unknown };
    root = await mkdtemp(join(tmpdir(), "sestina-ols-delivery-replay-"));
    await cp(join(checkpoint, "project"), root, { recursive: true });
    const cap = Object.freeze({}), options = { resolveUser: (value: unknown) => value === cap ? { kind: "user" as const, actorId: "synthetic-user" } : undefined };
    const k = await openResearchDeliberationKernel(root, options), runs = await k.agentRuns(cap);
    const f = { root, cap, options, k, runs };
    try {
    const reproduction = new KernelReproduction(f.k.database, f.k.projectId), sourceRef = parseMaterialSourceRef(saved.paperRef);
    const frozen = reproduction.contract(saved.contractId), contract = frozen.contract;
    if (contract.schemaVersion !== "ols-reproduction/1.0.0") throw Error("checkpoint_contract_mismatch");
    const run = f.runs.read(saved.runId);
    const actual = required(f.k.resultsSources({}, f.cap).sources.find(row => row.ref.runId === run.id));
    const reads = vi.spyOn(f.runs, "candidateText");
    try {
      let firstReadCount = 0;
      withMaterialVerificationScope(f.k.database, f.k.projectId, () => {
        const first = resolveResultsSource(f.runs, actual.ref);
        firstReadCount = reads.mock.calls.length;
        expect(firstReadCount).toBeGreaterThan(0);
        expect(resolveResultsSource(f.runs, actual.ref)).toEqual(first);
        expect(reads).toHaveBeenCalledTimes(firstReadCount);
      });
      expect(withMaterialVerificationScope(f.k.database, f.k.projectId, () => resolveResultsSource(f.runs, actual.ref))).toEqual(actual);
      expect(reads.mock.calls.length).toBeGreaterThan(firstReadCount);
      const resultPath = join(dirname(f.k.database.path), "materials", "blobs", actual.ref.output.digest), original = await readFile(resultPath);
      try {
        await writeFile(resultPath, "synthetically damaged output");
        expect(() => withMaterialVerificationScope(f.k.database, f.k.projectId, () => resolveResultsSource(f.runs, actual.ref))).toThrow();
      } finally { await writeFile(resultPath, original); }
      expect(withMaterialVerificationScope(f.k.database, f.k.projectId, () => resolveResultsSource(f.runs, actual.ref))).toEqual(actual);
    } finally { reads.mockRestore(); }
    const modelId = resultsOlsModelId(actual), runCount = f.runs.list().length;
    const initial = reproduction.compare({ contractId: frozen.id, runId: run.id, timing: "prospective", sourceRef: actual.ref });
    expect(initial).toMatchObject({ runId: run.id, modelId, timing: "prospective", executionStatus: "completed", scientificValidity: "not_established" });
    expect(initial.rows.find(row => row.targetId === "time")?.binding).toMatchObject({ modelId, termId: "field:x", metric: "coefficient" });
    expect(initial.rows.find(row => row.targetId === "control")?.binding).toMatchObject({ modelId, termId: "field:z", metric: "coefficient" });
    expect(initial.rows.find(row => row.targetId === "sample")).toMatchObject({ actual: 18, numericJudgment: "within_tolerance", conditions: { sample: "unproven" } });
    expect(initial.rows.find(row => row.targetId === "missing")).toMatchObject({ judgment: "missing_material" });
    const author = { summary: "Synthetic technical acceptance only", explanations: [], limitations: "Paper sample identity is unproven", rerunConditions: "Explicit authorization required" };
    const adoptReport = async (id: string, contractId: string, timing: "prospective" | "post_hoc") => {
      const report = await reproduction.saveReport({ requestId: id, parentId: null, contractId, runId: run.id, timing, sourceRef: actual.ref, author });
      await f.k.paperReproduction("prepare", { reportId: report.id, reason: "Adopt exact synthetic report" }, f.cap);
      const reviewId = required(f.k.hostDraftStatus("reproduction", `reproduction:${report.id}`)?.reviewId);
      const review = f.k.readReview(reviewId, f.cap).review, effect = required(review.effectDraft);
      f.k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
      return reproduction.reportView({ reportId: report.id });
    };
    const firstReport = await adoptReport("ols-delivery-report", frozen.id, "prospective");
    const filesWithoutRawInput = reproduction.export({ reportId: firstReport.id, includeReproduction: false }).files;
    const comparisonFile = required(filesWithoutRawInput.find(file => file.name === "目标与比较清单.json"));
    const comparisonContent = JSON.parse(comparisonFile.text) as { exportProjectionVersion: string; originalComparisonDigest: string; report: { comparison: { manifest: { projectionVersion: string; manifest: { executionIdentity: string } } } } };
    expect(rawSnapshotPaths(comparisonContent)).toEqual([]);
    expect(comparisonContent.exportProjectionVersion).toBe("ols-report-export/1");
    expect(comparisonContent.originalComparisonDigest).toBe(kernelHash(firstReport.value.comparison));
    expect(comparisonContent.report.comparison.manifest).toMatchObject({ projectionVersion: "ols-execution-index/1", manifest: { executionIdentity: actual.ref.executionIdentity } });
    expect(comparisonFile.text).not.toContain('"x":1,"z":0');
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const created = await manuscripts.create({ requestId: "ols-delivery-manuscript", title: "Synthetic manuscript", language: "en", selected: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: firstReport.id } });
    const reportBlock = required(created.manuscript.sections.find(section => section.kind === "reproduction")?.blocks[0]);
    const introduction = required(created.manuscript.sections.find(section => section.kind === "introduction")?.blocks[0]);
    const authored = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "ols-delivery-author", edits: [{ blockId: reportBlock.id, text: "Author's cautious interpretation remains." }, { blockId: introduction.id, text: "Unselected author introduction remains." }] });
    const adoptManuscript = async (draft: typeof created, requestId: string) => {
      const identity = { manuscriptId: draft.manuscript.manuscriptId, draftId: draft.manuscript.draftId };
      const review = await f.k.manuscriptPrepareAdoption({ ...identity, previewHash: draft.previewHash, requestId, reason: "Adopt synthetic manuscript", target: null }, f.cap);
      const effect = required(review.review.effectDraft), receipt = f.k.commitEffect(review.review.id, review.review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
      return required((await f.k.manuscriptRecordAdoption({ ...identity, receiptId: receipt.id }, f.cap)).adoption);
    };
    const originalAdoption = await adoptManuscript(authored, "ols-delivery-manuscript-review");
    const opinions = new KernelOpinions(f.k.database, f.k.projectId);
    const opened = await opinions.open({ requestId: "ols-delivery-opinions", manuscript: { manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId, artifactId: originalAdoption.artifactId, revisionId: originalAdoption.revisionId, receiptId: originalAdoption.receiptId }, comments: [{ sourceRef, start: 0, end: 25 }, { sourceRef, start: 26, end: 45 }] });
    const chosen = required(opened.availableReproductions.find(ref => ref.reportId === firstReport.id && ref.targetId === "time"));
    expect(chosen).toMatchObject({ reportId: firstReport.id, contractId: frozen.id, targetId: "time", runId: run.id, sourceRef: actual.ref, ols: { modelId, termId: "field:x", metric: "coefficient", valueStatus: "available" } });
    const items = opened.round.comments.map((comment, index) => ({ id: `ols-item-${index}`, commentId: comment.id, parentItemId: null, sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: comment.text,
      category: "clarification", target: { status: "unlocated" }, disposition: { kind: "explain", reason: "Author decision" }, workStatus: "blocked", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [], reproductionRefs: index === 0 ? [chosen] : [] }));
    const responses = items.map(item => ({ id: `reply-${item.id}`, itemIds: [item.id], selected: true, text: "The author will check this synthetic comparison.", status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }));
    const bound = await opinions.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId, requestId: "ols-delivery-evidence", items, unprocessed: [], responses }, "user");
    const revised = await reproduction.save({ requestId: "ols-delivery-rule-change", parentId: frozen.id, contract: { ...contract,
      targets: contract.targets.map(target => target.id === "time" ? { ...target, rule: { kind: "absolute", absolute: .05, reason: "Author revised the tolerance" } } : target),
      ols: { ...contract.ols, paper: { ...contract.ols.paper, covariance: "classical" }, selection: { kind: "result", sourceRef: actual.ref, modelId } } } });
    const status = opinions.read({ candidateId: opened.roundCandidateId });
    expect(status.reproductionStatuses).toContainEqual(expect.objectContaining({ itemId: "ols-item-0", reportId: firstReport.id, targetId: "time", status: "needs_review" }));
    expect(status.round.items.find(item => item.id === "ols-item-1")?.reproductionRefs).toEqual([]);
    expect(reproduction.reportView({ reportId: firstReport.id }).value.sourceRef).toEqual(actual.ref);
    const secondReport = await adoptReport("ols-delivery-revised-report", revised.id, "post_hoc");
    expect(secondReport.value.comparison.rows.find(row => row.targetId === "time_se")).toMatchObject({ conditions: { inference: "mismatch" } });
    const current = opinions.read({ candidateId: opened.roundCandidateId }), next = required(current.availableReproductions.find(ref => ref.reportId === secondReport.id && ref.targetId === "time"));
    const rebound = await opinions.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: bound.draftId, requestId: "ols-delivery-rebind", items: current.round.items.map(item => item.id === "ols-item-0" ? { ...item, reproductionRefs: [next] } : item), unprocessed: current.round.unprocessed, responses: current.round.responses }, "user");
    const reviewed = await opinions.reviewResponseBasis({ candidateId: opened.roundCandidateId, draftId: rebound.draftId, requestId: "ols-delivery-basis-review", responseId: "reply-ols-item-0", reason: "The author reviewed the changed rule and model conditions." });
    expect(reviewed.round.items.find(item => item.id === "ols-item-0")?.workStatus).toBe("blocked");
    const preview = manuscripts.checkUpdates({ manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId, reproductionReportId: secondReport.id });
    const reportChange = required(preview.sourceChanges.find(change => change.kind === "reproduction"));
    expect(reportChange).toMatchObject({ reproductionComparison: { old: { reportId: firstReport.id, runId: run.id }, new: { reportId: secondReport.id, runId: run.id } } });
    const updated = await manuscripts.update({ manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId, requestId: "ols-delivery-selected-update", previewHash: preview.previewHash, blockIds: [reportBlock.id], sourceChoices: [{ kind: "reproduction", reportId: secondReport.id, conflictResolution: "keep" }] });
    expect(updated.manuscript.manuscriptId).toBe(authored.manuscript.manuscriptId);
    expect(updated.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === reportBlock.id)).toMatchObject({ text: "Author's cautious interpretation remains.", updateStatus: "needs_calibration", reproductionReportId: secondReport.id });
    expect(updated.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === introduction.id)?.text).toBe("Unselected author introduction remains.");
    const finalAdoption = await adoptManuscript(updated, "ols-delivery-final-manuscript-review");
    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: reviewed.draftId, requestId: "ols-delivery-matrix", reason: "Adopt selected evidence matrix" }, f.cap);
    const matrixEffect = required(matrixReview.effectDraft), matrixReceipt = f.k.commitEffect(matrixReview.id, matrixReview.version, matrixEffect.previewHash, required(matrixEffect.authorityCommandId), f.cap);
    const matrix = { artifactId: required(matrixReceipt.resultingObjects.find(row => row.kind === "artifact")?.id), revisionId: required(matrixReceipt.resultingObjects.find(row => row.kind === "revision")?.id), receiptId: matrixReceipt.id };
    const replyReview = await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: reviewed.draftId, matrix, scope: ["ols-item-0"], requestId: "ols-delivery-replies", reason: "Adopt selected response" }, f.cap);
    const replyEffect = required(replyReview.effectDraft), replyReceipt = f.k.commitEffect(replyReview.id, replyReview.version, replyEffect.previewHash, required(replyEffect.authorityCommandId), f.cap);
    const replies = { artifactId: required(replyReceipt.resultingObjects.find(row => row.kind === "artifact")?.id), revisionId: required(replyReceipt.resultingObjects.find(row => row.kind === "revision")?.id), receiptId: replyReceipt.id };
    const handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId).preview({ manuscriptId: updated.manuscript.manuscriptId, draftId: updated.manuscript.draftId, artifactId: finalAdoption.artifactId, revisionId: finalAdoption.revisionId, attachments: [], revisionDelivery: { replies, matrix, reportIds: [secondReport.id] } });
    const archive = createManuscriptArchive(handoff.files), files = handoff.files.map(file => file.name);
    expect(verifyManuscriptArchive(archive, handoff.files).files).toBe(handoff.files.length);
    expect(files).toEqual(expect.arrayContaining(["逐条回复.md", "意见处置矩阵.md", "返修来源与版本索引.json"]));
    expect(files.some(name => name.endsWith("reproduction.json") || name.includes("synthetic-ols.json"))).toBe(false);
    const includedReport = required(handoff.revisionDelivery?.reports.find(row => row.reportId === secondReport.id));
    expect(includedReport.included).toBe(true);
    expect(includedReport.targetIds).toContain("time");
    expect(f.runs.list()).toHaveLength(runCount);
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try { expect(new KernelReproduction(reopened.database, reopened.projectId).reportView({ reportId: firstReport.id })).toMatchObject({ verified: true, value: { runId: run.id, sourceRef: actual.ref } }); }
    finally { reopened.close(); }
    } finally { k.close(); }
  } finally {
    if (root) await rm(root, { recursive: true, force: true });
    if (!configuredCheckpoint) await rm(checkpoint, { recursive: true, force: true });
  }
}, 180000);
