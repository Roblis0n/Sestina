import { resolve } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { AnalysisJobService, configureWindowsAnalysisRuntime, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { KernelManuscripts, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import type { FigureDocument, FigurePreviewResult } from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

const method = { schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0", variables: { subject: null, outcome: "score", predictors: ["hours", "age"] }, missing: "complete_cases", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { score: ["NA"], hours: ["NA"], age: ["NA"] },
    dictionary: { score: { meaning: "Synthetic score", unit: "points" }, hours: { meaning: "Time", unit: "hours" }, age: { meaning: "Age", unit: "years" } }, observationUnit: "person", sampleUnit: "person" },
  independence: { design: "independent", rationale: "Synthetic observations judged independent by the researcher." }, algorithm: "sestina-ols-hc3/1.0.0" } as const;
const rows = [
  { score: 4.3, hours: 1, age: 20 }, { score: 5.8, hours: 2, age: 24 }, { score: 6.4, hours: 3, age: 19 },
  { score: 7.9, hours: 4, age: 34 }, { score: 10.2, hours: 5, age: 26 }, { score: 10.3, hours: 6, age: 31 },
  { score: 12.4, hours: 7, age: 39 }, { score: 13.2, hours: 8, age: 22 }, { score: "NA", hours: 4, age: 21 },
];
let oldTemp: string | undefined, oldTmp: string | undefined;
beforeAll(() => { oldTemp = process.env.TEMP; oldTmp = process.env.TMP; process.env.TEMP = resolve(".tmp/windows-execution/tmp"); process.env.TMP = process.env.TEMP; configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution")); });
afterAll(() => { configureWindowsAnalysisRuntime(undefined); if (oldTemp === undefined) delete process.env.TEMP; else process.env.TEMP = oldTemp; if (oldTmp === undefined) delete process.env.TMP; else process.env.TMP = oldTmp; });

it.runIf(process.platform === "win32" || process.platform === "linux")("executes real isolated OLS and binds results, figure, reviewed manuscript and selected updates", async () => {
  const f = await agentFixture(false, JSON.stringify(rows), "ols-synthetic.json"), service = new AnalysisJobService(f.runs);
  try {
    const original = f.scope.materials[0]; if (!original) throw Error("source_missing");
    const execute = async (requestId: string, selectedMethod: unknown) => {
      const artifact = f.k.materials(f.cap).artifacts.find(item => item.id === original.artifactId); if (!artifact?.activeRevisionId) throw Error("revision_missing");
      const revisionId = artifact.activeRevisionId, source = f.k.readMaterialSource({ artifactId: artifact.id, revisionId }, f.cap), fragmentId = source.fragments[0]?.id; if (!fragmentId) throw Error("fragment_missing");
      const preview = f.k.previewAnalysisPreparation({ artifactId: artifact.id, revisionId, format: "json", method: selectedMethod }, f.cap);
      if (!preview.confirmationDigest || !preview.preparedSnapshotDigest) throw Error(`preparation_not_ready:${JSON.stringify(preview.prepared)}`);
      const run = f.runs.create({ requestId, projectSessionId: "ols-local-test", goal: "Explicitly execute the synthetic regression.", scope: {
        ...f.scope, materials: [{ artifactId: artifact.id, revisionId, fragmentIds: source.fragments.map(item => item.id), contentHash: source.material.parsed.digest, permissionVersion: source.material.privacyVersion, outbound: false }],
        provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS, workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: {
          sourceKey: `${artifact.id}:${revisionId}:${fragmentId}`, format: "json", method: selectedMethod, backend: "isolated_python", dataDictionary: {},
          preparation: { version: "1.0.0", confirmationDigest: preview.confirmationDigest, sourceDigest: preview.source.digest, snapshotDigest: preview.preparedSnapshotDigest },
        } },
      } });
      f.runs.approve(run.id, run.revision, "synthetic-user"); service.start(run.id);
      const outcome = await service.wait(run.id); expect(outcome.run.status, JSON.stringify(outcome)).toBe("completed");
      const job = f.runs.repository.records(run.id, "attempt").find(item => (item.payload.input as { name?: string } | undefined)?.name === "analysis_job");
      const actual = (job?.payload.result as { outcome?: { status?: string; reason?: string } } | undefined)?.outcome;
      expect(actual?.status, `isolated analysis failed: ${actual?.reason ?? "no outcome"}`).toBe("completed");
      const projection = f.k.resultsSources({}, f.cap).sources.find(item => item.ref.runId === run.id); if (!projection) throw Error("ols_output_not_selectable");
      return projection;
    };
    const first = await execute("ols-first", method), runCount = f.runs.list().length;
    expect(first.method.id).toBe("ols-hc3");
    expect(first.statistics).toMatchObject({ inputRows: 9, excludedRows: 1, ols: { status: "estimable", n: 8, k: 3, degreesOfFreedom: 5 } });
    const draft = await f.k.createLocalResults({ requestId: "ols-local", sourceRef: first.ref, writingGoal: "Report conditional associations cautiously." }, f.cap);
    expect(f.runs.list()).toHaveLength(runCount);
    expect(draft.markdown).toContain("HC3"); expect(draft.markdown).toContain("hours");
    const initialReview = await f.k.prepareResults({ runId: draft.runId, candidateId: draft.candidateId, requestId: "ols-adopt-first", expectedDraftId: draft.draftId, target: null, reason: "Adopt reviewed synthetic results.", updateBlockIds: [] }, f.cap);
    if (!initialReview.effectDraft?.authorityCommandId) throw Error("results_review_missing");
    f.k.commitEffect(initialReview.id, initialReview.version, initialReview.effectDraft.previewHash, initialReview.effectDraft.authorityCommandId, f.cap);
    const adopted = f.k.materials(f.cap).artifacts.flatMap(artifact => artifact.revisions.filter(revision => revision.managedMaterial?.results?.draftCandidateId === draft.draftId).map(revision => ({ artifact, revision })))[0]; if (!adopted) throw Error("result_adoption_missing");
    const settings = { sourceId: first.sourceId, metric: "coefficient", termId: "field:hours", groups: [{ identity: { kind: "overall" }, label: "Hours" }], showSampleStandardDeviation: false, precision: 3, title: "Hours coefficient", caption: "OLS coefficient and 95% HC3 interval.", altText: "The hours coefficient and its 95 percent HC3 interval.", authorExplanation: "" };
    const preview = await f.k.figures("preview", { sourceId: first.sourceId, settings }, f.cap) as FigurePreviewResult;
    expect(preview.status).toBe("ready");
    if (preview.plotData?.kind !== "ols-coefficient-ci") throw Error("expected_ols_coefficient_figure");
    expect(preview.plotData.points[0]).toMatchObject({ label: "hours", unit: "points / hours" });
    const figure = await f.k.figures("save", { requestId: "ols-figure", previewHash: preview.previewHash, settings }, f.cap) as { document: FigureDocument };
    expect(figure.document.spec.kind).toBe("ols-coefficient-ci");
    const figureReview = await f.k.figures("prepare", { figureId: figure.document.figureId, draftId: figure.document.draftId, previewHash: figure.document.previewHash, requestId: "ols-figure-review", reason: "Adopt reviewed synthetic figure." }, f.cap) as { review: { id: string; version: number; effectDraft: { previewHash: string; authorityCommandId: string } } };
    f.k.commitEffect(figureReview.review.id, figureReview.review.version, figureReview.review.effectDraft.previewHash, figureReview.review.effectDraft.authorityCommandId, f.cap);
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), manuscript = await manuscripts.create({ requestId: "ols-manuscript", title: "Synthetic OLS", language: "en", selected: { briefVersionId: null, design: null, literature: null, results: { artifactId: adopted.artifact.id, revisionId: adopted.revision.id }, reproductionReportId: null } });
    expect(manuscript.manuscript.sections.find(section => section.kind === "methods")?.blocks.some(block => block.sourceBlockId === "ols-method")).toBe(true);
    const table = manuscript.manuscript.sections.flatMap(section => section.blocks).find(block => block.sourceBlockId === "results-table");
    const term = manuscript.manuscript.sections.flatMap(section => section.blocks).find(block => block.sourceBlockId?.startsWith("ols-term_") && block.text.includes("hours"));
    if (!table || !term) throw Error("manuscript_blocks_missing");
    const authored = await manuscripts.save({ manuscriptId: manuscript.manuscript.manuscriptId, draftId: manuscript.manuscript.draftId, requestId: "ols-author-edit", edits: [{ blockId: term.id, text: `${term.text} The author adds a cautious interpretation.` }] });
    const changed = await f.k.intakeMaterial({ requestId: "ols-data-change", name: "ols-synthetic.json", mode: "text", text: JSON.stringify([...rows, { score: 15.8, hours: 9, age: 27 }]) }, f.cap);
    const sourceReview = f.k.createReview("Update synthetic input", f.cap), ready = await f.k.skipAssessment(sourceReview.id, sourceReview.version, f.cap), effect = f.k.prepareEffect(ready.id, ready.version, { kind: "append_revision", candidateId: changed.id, artifactId: original.artifactId, expectedCurrentRevision: original.revisionId, reason: "Choose a new synthetic data revision." }, f.cap);
    if (!effect.effectDraft?.authorityCommandId) throw Error("source_review_missing"); f.k.commitEffect(effect.id, effect.version, effect.effectDraft.previewHash, effect.effectDraft.authorityCommandId, f.cap);
    const second = await execute("ols-second", method), comparison = f.k.compareResults({ artifactId: adopted.artifact.id, revisionId: adopted.revision.id, newSourceRef: second.ref }, f.cap);
    const current = f.k.resultsRead({ runId: draft.runId, candidateId: draft.candidateId }, f.cap);
    const termId = draft.blocks.find(block => block.id.startsWith("ols-term_") && block.text.includes("hours"))?.id; if (!termId) throw Error("result_term_missing");
    const updated = await f.k.saveResults({ runId: draft.runId, candidateId: draft.candidateId, requestId: "ols-selected-update", expectedDraftId: current.draftId, comparisonId: comparison.comparison.comparisonId, updateBlockIds: ["results-table", termId], edits: current.blocks.map(block => ({ blockId: block.id, text: block.text })) }, f.cap);
    expect(updated.blocks.find(block => block.id === termId)?.sourceIds).toEqual([second.sourceId]);
    const secondReview = await f.k.prepareResults({ runId: draft.runId, candidateId: draft.candidateId, requestId: "ols-adopt-second", expectedDraftId: updated.draftId, target: { artifactId: adopted.artifact.id, revisionId: adopted.revision.id }, reason: "Adopt the explicitly selected new results.", comparisonId: comparison.comparison.comparisonId, updateBlockIds: ["results-table", termId] }, f.cap);
    if (!secondReview.effectDraft?.authorityCommandId) throw Error("second_results_review_missing");
    const secondReceipt = f.k.commitEffect(secondReview.id, secondReview.version, secondReview.effectDraft.previewHash, secondReview.effectDraft.authorityCommandId, f.cap), newRevisionId = secondReceipt.resultingObjects.find(item => item.kind === "revision")?.id; if (!newRevisionId) throw Error("second_result_revision_missing");
    const updatePreview = manuscripts.checkUpdates({ manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId });
    const conflict = updatePreview.sourceChanges.find(change => change.kind === "results")?.blocks.find(block => block.blockId === term.id)?.resultConflict;
    expect(conflict?.authorEdited).toBe(true);
    const args = { manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId, requestId: "ols-manuscript-update", previewHash: updatePreview.previewHash, blockIds: [term.id], sourceChoices: [{ kind: "results", artifactId: adopted.artifact.id, revisionId: newRevisionId }] };
    await expect(manuscripts.update(args)).rejects.toThrow("manuscript_binding_changed");
    const kept = await manuscripts.update({ ...args, sourceChoices: [{ ...args.sourceChoices[0], conflictResolution: "keep" }] });
    expect(kept.manuscript.manuscriptId).toBe(manuscript.manuscript.manuscriptId);
    expect(kept.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === term.id)).toMatchObject({ bindingStatus: "needs_calibration", updateStatus: "needs_calibration" });
    expect(kept.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === table.id)?.text).toBe(table.text);
  } finally { await service.quiesce(); await f.close(); }
}, 180000);
