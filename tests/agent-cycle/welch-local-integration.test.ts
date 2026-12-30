import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { AnalysisJobService, configureWindowsAnalysisRuntime, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { KernelManuscripts, KernelRuns, WORKFLOW_TOOL_LIMITS, kernelHash, parseManuscriptMarkdown } from "@sestina/core";
import type { FigureDocument, FigurePreviewResult } from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

const method = {
  schemaVersion: "1.0.0", id: "welch-two-sample", version: "1.0.0",
  variables: { subject: "id", group: "group", value: "score" }, missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { score: ["NA"] },
    dictionary: { valueMeaning: "Synthetic score", unit: "points", observationUnit: "person", sampleUnit: "person" } },
  comparison: { referenceGroup: "A", comparisonGroup: "B" }, independence: { design: "independent", rationale: "Researcher explicitly judges these independent synthetic persons." }, algorithm: "sestina-welch/1.0.0",
} as const;
const firstRows = [
  { id: "a1", group: "A", score: 1 }, { id: "a2", group: "A", score: 2 }, { id: "a3", group: "A", score: 3 },
  { id: "b1", group: "B", score: 2 }, { id: "b2", group: "B", score: 4 }, { id: "b3", group: "B", score: 6 }, { id: "b4", group: "B", score: 8 },
  { id: "c1", group: "C", score: 9 }, { id: "a4", group: "A", score: "NA" },
];
let oldTemp: string | undefined, oldTmp: string | undefined;
beforeAll(() => {
  oldTemp = process.env.TEMP; oldTmp = process.env.TMP;
  process.env.TEMP = resolve(".tmp/windows-execution/tmp"); process.env.TMP = process.env.TEMP;
  configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution"));
});
afterAll(() => {
  configureWindowsAnalysisRuntime(undefined);
  if (oldTemp === undefined) delete process.env.TEMP; else process.env.TEMP = oldTemp;
  if (oldTmp === undefined) delete process.env.TMP; else process.env.TMP = oldTmp;
});

it.runIf(process.platform === "win32" || process.platform === "linux")("runs actual isolated Welch, adopts a local Results draft and selectively updates it only after another real analysis", async () => {
  const f = await agentFixture(false, JSON.stringify(firstRows), "data.json"), service = new AnalysisJobService(f.runs);
  let blobPath: string | undefined, savedBlob: Buffer | undefined;
  try {
    const original = f.scope.materials[0];
    if (!original) throw Error("synthetic_material_missing");
    const execute = async (requestId: string, reverse = false) => {
      const artifact = f.k.materials(f.cap).artifacts.find(item => item.id === original.artifactId);
      const revisionId = artifact?.activeRevisionId;
      if (!revisionId) throw Error("synthetic_revision_missing");
      const source = f.k.readMaterialSource({ artifactId: artifact.id, revisionId }, f.cap);
      const fragmentId = source.fragments[0]?.id;
      if (!fragmentId) throw Error("synthetic_fragment_missing");
      const selectedMethod = reverse ? { ...method, comparison: { referenceGroup: "B", comparisonGroup: "A" } } : method;
      const preview = f.k.previewAnalysisPreparation({ artifactId: artifact.id, revisionId, format: "json", method: selectedMethod }, f.cap);
      if (!preview.confirmationDigest || !preview.preparedSnapshotDigest) throw Error(`preparation_not_ready: ${JSON.stringify(preview.prepared)}`);
      const runInput = { requestId, projectSessionId: "welch-local-test", goal: "Compute the explicitly selected independent synthetic samples.", scope: {
        ...f.scope, materials: [{ artifactId: artifact.id, revisionId, fragmentIds: source.fragments.map(item => item.id), contentHash: source.material.parsed.digest, permissionVersion: source.material.privacyVersion, outbound: false }],
        provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS, workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: {
          sourceKey: `${artifact.id}:${revisionId}:${fragmentId}`, format: "json", method: selectedMethod, backend: "isolated_python", dataDictionary: {},
          preparation: { version: "1.0.0", confirmationDigest: preview.confirmationDigest, sourceDigest: preview.source.digest, snapshotDigest: preview.preparedSnapshotDigest },
        } },
      } };
      expect(() => f.runs.create({ ...runInput, requestId: `missing-group-meaning-${requestId}` })).toThrow("invalid_record");
      runInput.scope.workflow.config.dataDictionary = { group: "A and B label mutually exclusive independent synthetic participant samples." };
      const run = f.runs.create(runInput);
      f.runs.approve(run.id, run.revision, "synthetic-user");
      service.start(run.id);
      const done = await service.wait(run.id);
      expect(done.run.status, JSON.stringify(done)).toBe("completed");
      const projection = f.k.resultsSources({}, f.cap).sources.find(item => item.ref.runId === run.id);
      if (!projection) throw Error("actual_welch_output_not_selectable");
      return projection;
    };
    const first = await execute("welch-first"), beforeCount = f.runs.list().length;
    if ("ols" in first.statistics) throw Error("expected_welch_statistics");
    expect(first.statistics.welch).toMatchObject({ status: "estimable", estimate: 3, sampleFlow: { selectedRows: 8, unselectedRows: 1, missingValueRows: 1, unitCheck: "checked" } });
    await expect(f.k.createLocalResults({ requestId: "forged", sourceRef: { ...first.ref, methodDigest: "0".repeat(64) }, writingGoal: "Describe the sample." }, f.cap)).rejects.toThrow();
    const interruptedArgs = { requestId: "interrupted-local", sourceRef: first.ref, writingGoal: "Recover an interrupted local draft." };
    const actualSave = f.runs.saveTextRevisionDraft.bind(f.runs);
    const interruption = vi.spyOn(KernelRuns.prototype, "saveTextRevisionDraft").mockImplementation((...args) => {
      if (args[7] === "results") throw Error("synthetic_interruption");
      return actualSave(...args);
    });
    try { await expect(f.k.createLocalResults(interruptedArgs, f.cap)).rejects.toThrow("synthetic_interruption"); }
    finally { interruption.mockRestore(); }
    const pending = f.k.resultsSources({}, f.cap).localDrafts.find(item => item.writingGoal === interruptedArgs.writingGoal);
    expect(pending).toMatchObject({ draftId: null, version: 1 });
    const recovered = await f.k.createLocalResults(interruptedArgs, f.cap);
    expect(recovered.draftId).toMatch(/^mat_/);
    expect((await f.k.createLocalResults(interruptedArgs, f.cap)).draftId).toBe(recovered.draftId);
    const base = f.k.materialCandidateByRequest(`results-local:${kernelHash({ runId: recovered.runId, requestId: interruptedArgs.requestId })}`, f.cap);
    if (!base) throw Error("recovered_base_missing");
    const baseBody = JSON.parse((await readFile(join(f.root, ".sestina", "materials", "blobs", base.material.parsed.digest))).toString("utf8")) as Record<string, unknown>;
    const falseBase = await f.k.intakeMaterial({ requestId: "falsified-base", name: "Welch base.json", mode: "text", text: JSON.stringify({ ...baseBody, resultDigest: "0".repeat(64) }) }, f.cap);
    f.runs.saveTextRevisionDraft(recovered.runId, recovered.candidateId, falseBase.id, base.id, "falsify-base", "synthetic-user", [], "results-local-base");
    expect(() => f.k.resultsRead({ runId: recovered.runId, candidateId: recovered.candidateId }, f.cap)).toThrow();
    expect(f.k.resultsSources({}, f.cap).unavailableLocalDrafts.some(item => item.candidateId === recovered.candidateId)).toBe(true);
    const args = { requestId: "local-welch", sourceRef: first.ref, writingGoal: "Describe the observations without causal claims." };
    const initial = await f.k.createLocalResults(args, f.cap);
    expect((await f.k.createLocalResults(args, f.cap)).draftId).toBe(initial.draftId);
    expect(f.runs.list()).toHaveLength(beforeCount);
    expect(initial.markdown).toContain("B − A");
    expect(initial.markdown).toContain("Sample flow");
    const review = await f.k.prepareResults({ runId: initial.runId, candidateId: initial.candidateId, requestId: "adopt-first", expectedDraftId: initial.draftId,
      target: null, reason: "Adopt the reviewed synthetic Results.", updateBlockIds: [] }, f.cap);
    if (!review.effectDraft?.authorityCommandId) throw Error("results_review_missing");
    f.k.commitEffect(review.id, review.version, review.effectDraft.previewHash, review.effectDraft.authorityCommandId, f.cap);
    const adopted = f.k.materials(f.cap).artifacts.flatMap(artifact => artifact.revisions.filter(revision => revision.managedMaterial?.results?.draftCandidateId === initial.draftId).map(revision => ({ artifact, revision })))[0];
    if (!adopted) throw Error("results_adoption_missing");
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const manuscript = await manuscripts.create({ requestId: "local-results-manuscript", title: "Synthetic Welch draft", language: "en",
      selected: { briefVersionId: null, design: null, literature: null, results: { artifactId: adopted.artifact.id, revisionId: adopted.revision.id }, reproductionReportId: null } });
    const resultBlocks = manuscript.manuscript.sections.find(section => section.kind === "results")?.blocks ?? [];
    expect(resultBlocks.find(block => block.sourceBlockId === "results-table")?.basis).toBe("executed_fact");
    expect(resultBlocks.find(block => block.sourceBlockId === "welch-observation")?.basis).toBe("executed_fact");
    expect(resultBlocks.find(block => block.sourceBlockId === "welch-limitations")?.basis).toBe("author_claim");
    for (const block of manuscript.manuscript.sections.filter(section => section.kind === "methods" || section.kind === "results").flatMap(section => section.blocks)) {
      expect(parseManuscriptMarkdown(block.text).warnings.some(warning => warning.code === "unsupported_markdown"), block.id).toBe(false);
    }
    const figureSettings = { sourceId: first.sourceId, metric: "meanDifference", groups: [{ identity: { kind: "overall" }, label: "Comparison" }],
      showSampleStandardDeviation: false, precision: 3, title: "Synthetic mean difference", caption: "Two-sided Welch interval.", altText: "B minus A with a 95 percent confidence interval.", authorExplanation: "" };
    const figurePreview = await f.k.figures("preview", { sourceId: first.sourceId, settings: figureSettings }, f.cap) as FigurePreviewResult;
    expect(figurePreview.status).toBe("ready");
    if (figurePreview.plotData?.kind !== "welch-mean-difference-ci") throw Error("expected_welch_contrast_figure");
    expect(figurePreview.plotData.points[0]).toMatchObject({ rawValue: 3, label: "B − A", effectiveN: 7,
      contrastInterval: { confidenceLevel: 0.95 } });
    expect(typeof figurePreview.plotData.points[0]?.contrastInterval?.lower).toBe("number");
    expect(typeof figurePreview.plotData.points[0]?.contrastInterval?.upper).toBe("number");
    const figure = await f.k.figures("save", { requestId: "welch-figure-save", previewHash: figurePreview.previewHash, settings: figureSettings }, f.cap) as { document: FigureDocument };
    expect(figure.document.spec.kind).toBe("welch-mean-difference-ci");
    const figureReview = await f.k.figures("prepare", { figureId: figure.document.figureId, draftId: figure.document.draftId,
      previewHash: figure.document.previewHash, requestId: "welch-figure-review", reason: "Adopt the reviewed synthetic contrast figure." }, f.cap) as { review: { id: string; version: number; effectDraft: { previewHash: string; authorityCommandId: string } } };
    const figureReceipt = f.k.commitEffect(figureReview.review.id, figureReview.review.version, figureReview.review.effectDraft.previewHash, figureReview.review.effectDraft.authorityCommandId, f.cap);
    expect(figureReceipt.resultingObjects.some(item => item.kind === "artifact")).toBe(true);
    blobPath = join(f.root, ".sestina", "materials", "blobs", first.ref.output.digest);
    savedBlob = await readFile(blobPath);
    await writeFile(blobPath, Buffer.from("tampered output"));
    await expect(f.k.createLocalResults({ ...args, requestId: "tampered" }, f.cap)).rejects.toThrow();
    await expect(f.k.figures("read", { figureId: figure.document.figureId, draftId: figure.document.draftId }, f.cap)).rejects.toThrow();
    const unavailable = f.k.resultsSources({}, f.cap);
    expect(unavailable.sources.some(item => item.sourceId === first.sourceId)).toBe(false);
    expect(unavailable.unavailableLocalDrafts.some(item => item.runId === initial.runId && item.candidateId === initial.candidateId)).toBe(true);
    await writeFile(blobPath, savedBlob); blobPath = undefined; savedBlob = undefined;
    const changed = await f.k.intakeMaterial({ requestId: "changed-data", name: "data.json", mode: "text", text: JSON.stringify([...firstRows, { id: "b5", group: "B", score: 10 }]) }, f.cap);
    const materialReview = f.k.createReview("Review changed synthetic data", f.cap), ready = await f.k.skipAssessment(materialReview.id, materialReview.version, f.cap);
    const effectReview = f.k.prepareEffect(ready.id, ready.version, { kind: "append_revision", candidateId: changed.id, artifactId: original.artifactId,
      expectedCurrentRevision: original.revisionId, reason: "Update synthetic input before an explicitly initiated new run." }, f.cap);
    if (!effectReview.effectDraft?.authorityCommandId) throw Error("data_review_missing");
    f.k.commitEffect(effectReview.id, effectReview.version, effectReview.effectDraft.previewHash, effectReview.effectDraft.authorityCommandId, f.cap);
    expect(f.k.resultsRead({ runId: initial.runId, candidateId: initial.candidateId }, f.cap).sourceStates.find(item => item.sourceId === first.sourceId)?.status).toBe("needs_new_result");
    const second = await execute("welch-second");
    const reversed = await execute("welch-reversed", true);
    const reversedCompare = f.k.compareResults({ artifactId: adopted.artifact.id, revisionId: adopted.revision.id, newSourceRef: reversed.ref }, f.cap);
    expect(reversedCompare.comparison.conditionDiffs.find(item => item.field === "comparison")?.status).toBe("changed");
    expect(reversedCompare.comparison.metricDiffs.find(item => item.metric === "meanDifference")?.status).toBe("mapping_uncertain");
    const beforeUpdate = f.k.resultsRead({ runId: initial.runId, candidateId: initial.candidateId }, f.cap);
    await expect(f.k.saveResults({ runId: initial.runId, candidateId: initial.candidateId, requestId: "reject-reversed", expectedDraftId: beforeUpdate.draftId,
      comparisonId: reversedCompare.comparison.comparisonId, updateBlockIds: ["results-table"], edits: beforeUpdate.blocks.map(block => ({ blockId: block.id, text: block.text })) }, f.cap)).rejects.toThrow("mapping_uncertain");
    const compare = f.k.compareResults({ artifactId: adopted.artifact.id, revisionId: adopted.revision.id, newSourceRef: second.ref }, f.cap);
    expect(compare.comparison.conditionDiffs.find(item => item.field === "comparison")?.status).toBe("same");
    expect(compare.comparison.metricDiffs.find(item => item.metric === "meanDifference")?.status).toBe("changed");
    const current = f.k.resultsRead({ runId: initial.runId, candidateId: initial.candidateId }, f.cap);
    const saved = await f.k.saveResults({ runId: initial.runId, candidateId: initial.candidateId, requestId: "update-table-only", expectedDraftId: current.draftId,
      comparisonId: compare.comparison.comparisonId, updateBlockIds: ["results-table"], edits: current.blocks.map(block => ({ blockId: block.id, text: block.text })) }, f.cap);
    expect(saved.blocks.find(block => block.id === "results-table")?.sourceIds).toEqual([second.sourceId]);
    expect(saved.blocks.find(block => block.id === "welch-observation")?.sourceIds).toEqual([first.sourceId]);
    expect(saved.blocks.find(block => block.id === "welch-observation")?.text).toBe(initial.blocks.find(block => block.id === "welch-observation")?.text);
  } finally {
    if (blobPath && savedBlob) await writeFile(blobPath, savedBlob);
    await service.quiesce();
    await f.close();
  }
}, 120000);
