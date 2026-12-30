import { afterAll, beforeAll, expect, it } from "vitest";
import { resolve } from "node:path";
import { decodeManuscriptUpdatePreview } from "../../apps/research-room/client/src/api/manuscript-dto.js";
import { AnalysisJobService, configureWindowsAnalysisRuntime, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { KernelManuscripts, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

const baseMethod = {
  schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0", variables: { subject: null, outcome: "y", predictors: ["x"] }, missing: "complete_cases", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { y: ["NA"], x: ["NA"] }, dictionary: { y: { meaning: "Synthetic outcome", unit: "points" }, x: { meaning: "Exposure", unit: "hours" } }, observationUnit: "person", sampleUnit: "person" },
  independence: { design: "independent", rationale: "The synthetic records are separate observations." }, algorithm: "sestina-ols-hc3/1.0.0",
} as const;
const extendedMethod = { ...baseMethod, variables: { ...baseMethod.variables, predictors: ["x", "z"] }, preparation: { ...baseMethod.preparation, missingMarkers: { ...baseMethod.preparation.missingMarkers, z: ["NA"] }, dictionary: { ...baseMethod.preparation.dictionary, z: { meaning: "Control", unit: "years" } } } };
const rows = Array.from({ length: 18 }, (_, i) => ({ y: 4 + 1.7 * i + .6 * (i % 4) + (i % 3 === 0 ? 1.2 : -.5), x: i === 0 ? "NA" : i + 1, z: i === 1 ? "NA" : i % 4 }));
function undefinedPaths(value: unknown, path = "root"): string[] {
  if (value === undefined) return [path];
  if (Array.isArray(value)) return value.flatMap((item, index) => undefinedPaths(item, `${path}[${index}]`));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) => undefinedPaths(item, `${path}.${key}`));
}
let oldTemp: string | undefined, oldTmp: string | undefined;
beforeAll(() => { oldTemp = process.env.TEMP; oldTmp = process.env.TMP; process.env.TEMP = resolve(".tmp/windows-execution/tmp"); process.env.TMP = process.env.TEMP; configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution")); });
afterAll(() => { configureWindowsAnalysisRuntime(undefined); if (oldTemp === undefined) delete process.env.TEMP; else process.env.TEMP = oldTemp; if (oldTmp === undefined) delete process.env.TMP; else process.env.TMP = oldTmp; });

it.runIf(process.platform === "win32" || process.platform === "linux")("adopts an actual two-run table and rechecks sample relation when replacing only one column", async () => {
  const f = await agentFixture(false, JSON.stringify(rows), "comparison-synthetic.json"), service = new AnalysisJobService(f.runs);
  try {
    const material = f.scope.materials[0];
    if (!material) throw Error("material_missing");
    const source = f.k.readMaterialSource({ artifactId: material.artifactId, revisionId: material.revisionId }, f.cap);
    const firstFragment = source.fragments[0];
    if (!firstFragment) throw Error("fragment_missing");
    const createRun = (name: string, method: unknown, preparation: unknown) => f.runs.create({ requestId: name, projectSessionId: "comparison-test", goal: "Execute selected synthetic OLS model", scope: { ...f.scope, provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS, workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: { sourceKey: `${material.artifactId}:${material.revisionId}:${firstFragment.id}`, format: "json", method, backend: "isolated_python", dataDictionary: {}, preparation } } } });
    const execute = async (run: ReturnType<typeof createRun>) => {
      f.runs.approve(run.id, run.revision, "synthetic-user"); service.start(run.id);
      const result = await service.wait(run.id); expect(result.run.status, JSON.stringify(result)).toBe("completed");
      const output = f.k.resultsSources({}, f.cap).sources.find(item => item.ref.runId === run.id);
      if (!output) {
        const job = f.runs.repository.records(run.id, "attempt").find(item => (item.payload.input as { name?: string } | undefined)?.name === "analysis_job");
        const outcome = (job?.payload.result as { outcome?: { status?: string; reason?: string; safeLog?: string[] } } | undefined)?.outcome;
        throw Error(`missing_verified_output:${run.requestId}:${JSON.stringify(outcome)}`);
      }
      return output;
    };
    const regularCommitment = (method: unknown) => {
      const preview = f.k.previewAnalysisPreparation({ artifactId: material.artifactId, revisionId: material.revisionId, format: "json", method }, f.cap);
      return { version: "1.0.0", confirmationDigest: preview.confirmationDigest, sourceDigest: preview.source.digest, snapshotDigest: preview.preparedSnapshotDigest };
    };
    const originalLeft = createRun("comparison-original-left", baseMethod, regularCommitment(baseMethod));
    const originalRight = createRun("comparison-original-right", extendedMethod, regularCommitment(extendedMethod));
    const shared = f.k.previewOlsCommonSample({ selections: [{ kind: "configuration", runId: originalLeft.id }, { kind: "configuration", runId: originalRight.id }], labels: ["基础模型", "控制模型"] }, f.cap);
    expect(shared).toMatchObject({ status: "ready", relation: { leftCount: 17, rightCount: 16, commonCount: 16, leftOnlyCount: 1, rightOnlyCount: 0 } });
    const left = await execute(createRun("comparison-common-left", baseMethod, shared.commitments[0])), right = await execute(createRun("comparison-common-right", extendedMethod, shared.commitments[1]));
    expect(left.statistics).toMatchObject({ ols: { n: 16 } }); expect(right.statistics).toMatchObject({ ols: { n: 16 } });
    const count = f.runs.list().length;
    const preview = f.k.previewOlsComparison({ leftRef: left.ref, rightRef: right.ref, leftLabel: "基础模型", rightLabel: "控制模型" }, f.cap);
    expect(preview.comparison.sampleRelation).toMatchObject({ status: "same", commonN: 16 });
    expect(f.runs.list()).toHaveLength(count);
    const draft = await f.k.createLocalOlsComparison({ requestId: "comparison-create", leftRef: left.ref, rightRef: right.ref, leftLabel: "基础模型", rightLabel: "控制模型", writingGoal: "Report the selected models cautiously." }, f.cap);
    expect(draft.olsComparison?.columns.map(item => item.sourceId)).toEqual([left.sourceId, right.sourceId]);
    expect(draft.blocks.find(item => item.id === "results-table")?.sourceIds).toEqual([left.sourceId, right.sourceId]);
    expect(f.runs.list()).toHaveLength(count);
    const adopt = await f.k.prepareResults({ runId: draft.runId, candidateId: draft.candidateId, requestId: "comparison-adopt", expectedDraftId: draft.draftId, target: null, reason: "Adopt the reviewed synthetic comparison.", updateBlockIds: [] }, f.cap);
    if (!adopt.effectDraft?.authorityCommandId) throw Error("review_missing");
    f.k.commitEffect(adopt.id, adopt.version, adopt.effectDraft.previewHash, adopt.effectDraft.authorityCommandId, f.cap);
    const chosen = f.k.materials(f.cap).artifacts.flatMap(artifact => artifact.revisions.filter(revision => revision.managedMaterial?.results?.draftCandidateId === draft.draftId).map(revision => ({ artifact, revision })))[0];
    if (!chosen) throw Error("adopted_results_missing");
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const initial = await manuscripts.create({ requestId: "comparison-manuscript", title: "Synthetic two-model table", language: "en", selected: { briefVersionId: null, design: null, literature: null, results: { artifactId: chosen.artifact.id, revisionId: chosen.revision.id }, reproductionReportId: null } });
    const table = initial.manuscript.sections.flatMap(section => section.blocks).find(block => block.sourceBlockId === "results-table");
    const methodLeft = initial.manuscript.sections.flatMap(section => section.blocks).find(block => block.sourceBlockId === "ols-method-left");
    const author = initial.manuscript.sections.flatMap(section => section.blocks).find(block => block.sourceBlockId === "ols-comparison-limitations");
    if (!table || !methodLeft || !author) throw Error("manuscript_blocks_missing");
    expect(table.resultsPresentation?.columns.map(item => item.sourceId)).toEqual([left.sourceId, right.sourceId]);
    expect(table.resultRefs).toHaveLength(2);
    const authoredText = `${author.text} Author's wording remains intact.`;
    const authored = await manuscripts.save({ manuscriptId: initial.manuscript.manuscriptId, draftId: initial.manuscript.draftId, requestId: "comparison-author", edits: [{ blockId: author.id, text: authoredText }] });
    const replacement = await execute(originalLeft);
    const update = f.k.compareResults({ artifactId: chosen.artifact.id, revisionId: chosen.revision.id, column: "left", newSourceRef: replacement.ref }, f.cap);
    expect(update.comparison.olsColumnChange?.after.sampleRelation).toMatchObject({ status: "different", leftN: 17, rightN: 16, commonN: 16, leftOnlyN: 1 });
    expect(update.comparison.olsColumnChange?.after.columns[1].sourceId).toBe(right.sourceId);
    const edited = await f.k.saveResults({ runId: draft.runId, candidateId: draft.candidateId, requestId: "comparison-replace-left", expectedDraftId: draft.draftId, comparisonId: update.comparison.comparisonId, updateBlockIds: ["results-table", "ols-method-left"], modelChangeConfirmed: true, edits: draft.blocks.map(block => ({ blockId: block.id, text: block.text })) }, f.cap);
    expect(edited.olsComparison?.sampleRelation.status).toBe("different");
    expect(edited.olsComparison?.columns.map(item => item.sourceId)).toEqual([replacement.sourceId, right.sourceId]);
    const nextReview = await f.k.prepareResults({ runId: draft.runId, candidateId: draft.candidateId, requestId: "comparison-adopt-update", expectedDraftId: edited.draftId, target: { artifactId: chosen.artifact.id, revisionId: chosen.revision.id }, reason: "Adopt the reviewed left column replacement.", comparisonId: update.comparison.comparisonId, updateBlockIds: ["results-table", "ols-method-left"] }, f.cap);
    if (!nextReview.effectDraft?.authorityCommandId) throw Error("second_review_missing");
    const receipt = f.k.commitEffect(nextReview.id, nextReview.version, nextReview.effectDraft.previewHash, nextReview.effectDraft.authorityCommandId, f.cap), revisionId = receipt.resultingObjects.find(item => item.kind === "revision")?.id;
    if (!revisionId) throw Error("updated_results_missing");
    const manuscriptPreview = manuscripts.checkUpdates({ manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId });
    // Electron preserves undefined properties; JSON round-tripping would hide
    // a malformed optional field before the renderer can reject it.
    expect(undefinedPaths(manuscriptPreview)).toEqual([]);
    expect(() => decodeManuscriptUpdatePreview(manuscriptPreview)).not.toThrow();
    const updated = await manuscripts.update({ manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId, requestId: "comparison-manuscript-update", previewHash: manuscriptPreview.previewHash, blockIds: [table.id, methodLeft.id], sourceChoices: [{ kind: "results", artifactId: chosen.artifact.id, revisionId, conflictResolution: "replace" }] });
    const changedTable = updated.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === table.id);
    expect(changedTable?.resultsPresentation?.columns.map(item => item.sourceId)).toEqual([replacement.sourceId, right.sourceId]);
    expect(changedTable?.text).toContain("Different records");
    expect(updated.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === author.id)).toMatchObject({ text: authoredText, bindingStatus: "needs_calibration", updateStatus: "needs_calibration" });

    // The local handoff retains the explicitly ordered identities but does not
    // include either model's managed sample records or the original dataset.
    const manuscriptIdentity = { manuscriptId: updated.manuscript.manuscriptId, draftId: updated.manuscript.draftId };
    const { review: manuscriptReview } = await f.k.manuscriptPrepareAdoption({ ...manuscriptIdentity, previewHash: updated.previewHash, requestId: "comparison-manuscript-adopt", reason: "Adopt the reviewed synthetic manuscript.", target: null }, f.cap);
    if (!manuscriptReview.effectDraft?.authorityCommandId) throw Error("manuscript_review_missing");
    const manuscriptReceipt = f.k.commitEffect(manuscriptReview.id, manuscriptReview.version, manuscriptReview.effectDraft.previewHash, manuscriptReview.effectDraft.authorityCommandId, f.cap);
    const adoptedManuscript = await f.k.manuscriptRecordAdoption({ ...manuscriptIdentity, receiptId: manuscriptReceipt.id }, f.cap);
    if (!adoptedManuscript.adoption) throw Error("manuscript_adoption_missing");
    const handoff = f.k.manuscriptHandoffPreview({ ...manuscriptIdentity, artifactId: adoptedManuscript.adoption.artifactId, revisionId: adoptedManuscript.adoption.revisionId, attachments: [] }, f.cap);
    expect(handoff.files.map(item => item.name)).toEqual(["研究稿件.md", "来源与运行索引.json", "交接说明.md"]);
    const indexText = handoff.files.find(item => item.name === "来源与运行索引.json")?.text;
    if (!indexText || !changedTable?.resultsPresentation) throw Error("comparison_handoff_index_missing");
    const index = JSON.parse(indexText) as { blocks: { blockId: string; resultsPresentation?: unknown }[]; executions: { runId: string }[] };
    expect(index.blocks.find(block => block.blockId === table.id)?.resultsPresentation).toEqual(changedTable.resultsPresentation);
    expect(index.executions.map(item => item.runId)).toEqual(expect.arrayContaining([replacement.ref.runId, right.ref.runId]));
    const privateKeys = new Set(["sourceRecords", "originalRecords", "commonRecords", "completeRows", "originalCompleteRecords", "commonExcludedRecords", "snapshotText"]);
    const containsPrivateRecords = (value: unknown): boolean => Array.isArray(value) ? value.some(containsPrivateRecords) : Boolean(value && typeof value === "object" && Object.entries(value).some(([key, item]) => privateKeys.has(key) || containsPrivateRecords(item)));
    expect(containsPrivateRecords(index)).toBe(false);
    expect(indexText).not.toContain(JSON.stringify(rows));
    const { createManuscriptArchive, verifyManuscriptArchive } = await import("@sestina/core");
    const zip = createManuscriptArchive(handoff.files);
    expect(verifyManuscriptArchive(zip, handoff.files).files).toBe(handoff.files.length);
  } finally { await service.quiesce(); await f.close(); }
}, 300000);
