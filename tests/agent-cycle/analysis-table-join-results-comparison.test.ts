import { expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { KernelManuscripts, KernelRuns, openResearchDeliberationKernel, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { KernelFault, type AnalysisMethodV2 } from "@sestina/research";
import { KernelMaterials } from "../../packages/core/src/kernel-materials.js";
import { KernelResults } from "../../packages/core/src/kernel-results.js";
import { analysisTableJoinObservationDetails, analysisTableJoinOverallObservationDetails, analysisTableJoinResultChoices, compareAnalysisTableJoinResults } from "../../packages/core/src/kernel-analysis-table-join-comparison.js";
import { readManuscriptExecutedMethodEvidence } from "../../packages/core/src/kernel-manuscript-executed-method-evidence.js";
import { KernelManuscriptHandoff } from "../../packages/core/src/kernel-manuscript-handoff.js";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { createManuscriptArchive } from "../../packages/core/src/manuscript-archive.js";
import { agentFixture } from "./agent-fixture.js";

const { unzipSync } = createRequire(resolve("packages/core/package.json"))("fflate") as {
  unzipSync(archive: Uint8Array): Record<string, Uint8Array>;
};

interface Version { artifactId: string; revisionId: string }

function required<T>(value: T | null | undefined): T {
  if (value == null) throw Error("comparison_fixture_value_missing");
  return value;
}

it("compares actual W03 results and replaces only the chosen adopted Results table", async () => {
  const fixture = await agentFixture(false, "key,value\nA,10\nA,14\nB,30\nC,50\nD,70\n", "observations.csv");
  const { k, cap, runs } = fixture;
  const service = new AnalysisJobService(runs);
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  const materials = () => new KernelMaterials(k.database, k.projectId);
  const adopt = async (candidateId: string, target?: Version): Promise<Version> => {
    const review = k.createReview("Register synthetic CSV", cap);
    const ready = await k.skipAssessment(review.id, review.version, cap);
    const reason = "Synthetic CSV adoption";
    const prepared = k.prepareEffect(ready.id, ready.version, target
      ? { kind: "append_revision", candidateId, artifactId: target.artifactId, expectedCurrentRevision: target.revisionId, reason }
      : { kind: "register_material", candidateId, reason }, cap);
    const draft = required(prepared.effectDraft);
    k.commitEffect(prepared.id, prepared.version, draft.previewHash, required(draft.authorityCommandId), cap);
    const artifact = required(k.materials(cap).artifacts.find(item =>
      item.revisions.some(revision => revision.managedMaterial?.candidateId === candidateId)));
    return { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) };
  };
  const intake = async (requestId: string, text: string) =>
    k.intakeMaterial({ requestId, name: requestId + ".csv", mode: "text", text }, cap);
  const method = {
    schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
    variables: { subject: null, group: "label", value: "value" },
    missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
    preparation: {
      version: "1.0.0", missingMarkers: {}, numericConversion: "strict_decimal",
      dictionary: { valueMeaning: null, unit: null, observationUnit: null, sampleUnit: null },
    },
  } as const;
  const execute = async (input: Version, goal: string, selectedMethod: AnalysisMethodV2 = method) => {
    const source = k.readMaterialSource(input, cap);
    const preparation = k.previewAnalysisPreparation({ ...input, method: selectedMethod, format: "csv" }, cap);
    const run = runs.create({
      requestId: goal, projectSessionId: "comparison-session", goal,
      scope: {
        ...fixture.scope, provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS,
        materials: [{ ...input, fragmentIds: source.fragments.map(fragment => fragment.id),
          contentHash: source.material.parsed.digest, permissionVersion: source.material.privacyVersion, outbound: false }],
        workflow: {
          schemaVersion: "1.0.0", kind: "analysis", revision: 1,
          config: {
            sourceKey: [input.artifactId, input.revisionId, required(source.fragments[0]).id].join(":"),
            format: "csv", method: selectedMethod, backend: "trusted_statistics", dataDictionary: {},
            preparation: { version: "1.0.0", confirmationDigest: required(preparation.confirmationDigest),
              sourceDigest: preparation.source.digest, snapshotDigest: required(preparation.preparedSnapshotDigest) },
          },
        },
      },
    });
    runs.approve(run.id, run.revision, "synthetic-user");
    service.start(run.id);
    expect((await service.wait(run.id)).run.status).toBe("completed");
    return run;
  };

  try {
    const original = required(fixture.source.sourceRef);
    const observation = { artifactId: original.artifactId, revisionId: original.revisionId };
    const reference = await adopt((await intake("reference-v1", "code,group\nA,甲\nB,乙\nD,丁\n")).id);
    const rule = { observationKey: "key", referenceKey: "code", columns: [{ referenceColumn: "group", outputColumn: "label" }] };
    const recipe = { observation, reference, rule };
    const initial = k.previewAnalysisTableJoin(recipe, cap);
    const oldDerived = await adopt((await k.saveAnalysisTableJoin({ ...recipe, confirmationDigest: required(initial.confirmationDigest) }, cap)).candidateId);
    const oldRun = await execute(oldDerived, "old-analysis");
    const oldResult = required(k.resultsSources({}, cap).sources.find(item => item.ref.runId === oldRun.id));
    const newer = await adopt((await intake("reference-v2", "code,group\nD,丁\nA,丙\nC,甲\n")).id, reference);
    const impactInput = { resultRef: oldResult.ref, referenceRevisionId: newer.revisionId };
    const impact = k.previewAnalysisTableJoinReferenceImpact(impactInput, cap);
    const saved = await k.saveAnalysisTableJoinReferenceImpact({ ...impactInput, confirmationDigest: required(impact.confirmationDigest) }, cap);
    const newDerived = await adopt(saved.candidateId);
    const newRun = await execute(newDerived, "new-analysis");
    const anotherRun = await execute(newDerived, "another-analysis");
    const differentMethod = { ...method, preparation: { ...method.preparation, dictionary: { ...method.preparation.dictionary, unit: "points" } } };
    const differentRun = await execute(newDerived, "different-unit", differentMethod as typeof method);
    const missingMethod = { ...method, variables: { ...method.variables, subject: "key" },
      duplicates: "subject_group_value_keep_first" as const, preparation: { ...method.preparation, missingMarkers: { value: ["10", "14", "30", "70"] } } };
    const oldMissingRun = await execute(oldDerived, "old-missing-values", missingMethod);
    const newMissingRun = await execute(newDerived, "new-missing-values", missingMethod);
    const sources = k.resultsSources({}, cap).sources;
    const resultOf = (runId: string) => required(sources.find(source => source.ref.runId === runId));
    const newResult = resultOf(newRun.id), anotherResult = resultOf(anotherRun.id), differentResult = resultOf(differentRun.id);
    const oldMissingResult = resultOf(oldMissingRun.id), newMissingResult = resultOf(newMissingRun.id);
    const unfinished = runs.create({ requestId: "pending-analysis", projectSessionId: "comparison-session",
      goal: "pending-analysis", scope: runs.read(newResult.ref.runId).scope });

    const runsBefore = runs.list();
    const before = k.materials(cap);
    const choices = analysisTableJoinResultChoices(materials(), { resultRef: oldResult.ref });
    expect(choices.candidates).toEqual(expect.arrayContaining([
      expect.objectContaining({ runId: newResult.ref.runId, sourceRef: newResult.ref, differences: [], reference: expect.objectContaining({ ...newer, version: 2 }) }),
      expect.objectContaining({ runId: anotherResult.ref.runId, sourceRef: anotherResult.ref, differences: [] }),
      expect.objectContaining({ runId: differentResult.ref.runId, differences: expect.arrayContaining(["unit"]) }),
    ]));
    expect(choices.candidates.some(candidate => candidate.runId === unfinished.id)).toBe(false);
    const guardedMaterials = materials();
    const originalRead = guardedMaterials.read.bind(guardedMaterials);
    let rejected = false;
    vi.spyOn(guardedMaterials, "read").mockImplementation(input => {
      if (!rejected && input && typeof input === "object" && "artifactId" in input && input.artifactId === newDerived.artifactId) {
        rejected = true;
        throw new KernelFault("corrupt_state");
      }
      return originalRead(input);
    });
    const isolated = analysisTableJoinResultChoices(guardedMaterials, { resultRef: oldResult.ref });
    expect(isolated.unavailable).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "corrupt_state" })]));
    expect(isolated.candidates.some(candidate => candidate.status === "ready")).toBe(true);
    expect(isolated.candidates.some(candidate => candidate.runId === isolated.unavailable[0]?.runId)).toBe(false);
    const comparison = compareAnalysisTableJoinResults(materials(), { resultRef: oldResult.ref, newSourceRef: newResult.ref });
    expect(comparison.differences).toEqual([]);
    const pair = { resultRef: oldResult.ref, newSourceRef: newResult.ref };
    // agentFixture already created the first project run before the two analyses.
    expect(k.compareAnalysisTableJoinResults(pair, cap)).toMatchObject({ old: { runNumber: 2 }, next: { runNumber: 3 } });
    const observations = (group: string | null, offset = 0, limit = 20) =>
      k.analysisTableJoinObservations({ ...pair, group: { kind: group === null ? "missing" : "group", group }, offset, limit }, cap);
    expect(observations("甲", 1, 2)).toMatchObject({
      offset: 1, total: 3, beforeEffectiveRows: 2, afterEffectiveRows: 1,
      rows: [
        { observationRecord: 2, key: { value: "A" }, before: { group: "甲", value: 14, status: "included" }, after: { group: "丙", value: 14, status: "included" } },
        { observationRecord: 4, key: { value: "C" }, before: { group: null, value: 50, status: "included", referenceRecord: null }, after: { group: "甲", value: 50, status: "included" } },
      ],
    });
    expect(observations("丁").rows).toMatchObject([{ observationRecord: 5, before: { referenceRecord: 3 }, after: { referenceRecord: 1 } }]);
    expect(observations(null).rows.map(row => row.observationRecord)).toEqual([3, 4]);
    const overall = { kind: "overall", group: null } as const;
    const overallPage = k.analysisTableJoinObservations({ ...pair, group: overall }, cap);
    expect(k.analysisTableJoinObservations({ ...pair, group: overall, limit: 1 }, cap))
      .toMatchObject({ beforeSum: 174, afterSum: 174 });
    expect(overallPage).toMatchObject({ total: 5, beforeEffectiveRows: 5, afterEffectiveRows: 5,
      rows: [
        { observationRecord: 1, key: { value: "A" }, before: { value: 10, counted: true }, after: { value: 10, counted: true } },
        { observationRecord: 2, key: { value: "A" }, before: { value: 14, counted: true }, after: { value: 14, counted: true } },
        { observationRecord: 3, key: { value: "B" }, before: { group: "乙", value: 30, counted: true, reason: "included" },
          after: { group: null, value: 30, counted: true, reason: "included" } },
        { observationRecord: 4, before: { group: null, value: 50, counted: true, reason: "included" },
          after: { group: "甲", value: 50, counted: true, reason: "included" } },
        { observationRecord: 5, before: { value: 70, counted: true }, after: { value: 70, counted: true } },
      ] });
    expect(analysisTableJoinOverallObservationDetails(materials(), pair)).toMatchObject({
      group: overall, old: { sourceRef: oldResult.ref }, next: { sourceRef: newResult.ref },
      beforeEffectiveRows: 5, afterEffectiveRows: 5,
    });
    const missingOverall = k.analysisTableJoinObservations({ resultRef: oldMissingResult.ref, newSourceRef: newMissingResult.ref, group: overall }, cap);
    expect(missingOverall).toMatchObject({ total: 5, beforeEffectiveRows: 1, afterEffectiveRows: 1,
      rows: [
        { observationRecord: 1, before: { value: null, counted: false, reason: "missing_value" } },
        { observationRecord: 2, before: { value: null, counted: false, reason: "duplicate", duplicateOf: 1 } },
        { observationRecord: 3, before: { value: null, counted: false, reason: "missing_value" } },
        { observationRecord: 4, before: { group: null, value: 50, counted: true, reason: "included" },
          after: { group: "甲", value: 50, counted: true, reason: "included" } },
        { observationRecord: 5, before: { value: null, counted: false, reason: "missing_value" } },
      ] });
    expect(analysisTableJoinObservationDetails(materials(), { ...pair, group: { kind: "group", group: "甲" } })).toMatchObject({
      group: { kind: "group", group: "甲" }, old: { sourceRef: oldResult.ref }, next: { sourceRef: newResult.ref },
      beforeEffectiveRows: 2, afterEffectiveRows: 1,
      rows: [
        { observationRecord: 1, key: "A", before: { group: "甲", value: 10, counted: true, reason: "included" },
          after: { group: "丙", value: 10, counted: false, reason: "other_group" } },
        { observationRecord: 2, key: "A", before: { group: "甲", value: 14, counted: true, reason: "included" },
          after: { group: "丙", value: 14, counted: false, reason: "other_group" } },
        { observationRecord: 4, key: "C", before: { group: null, value: 50, counted: false, reason: "unmatched_reference" },
          after: { group: "甲", value: 50, counted: true, reason: "included" } },
      ],
    });
    expect(analysisTableJoinObservationDetails(materials(), { resultRef: oldMissingResult.ref, newSourceRef: newMissingResult.ref,
      group: { kind: "group", group: "甲" } }).rows).toMatchObject([
      { observationRecord: 1, before: { value: null, counted: false, reason: "missing_value" } },
      { observationRecord: 2, before: { value: null, counted: false, reason: "duplicate", duplicateOf: 1 } },
      { observationRecord: 4, before: { value: 50, counted: false, reason: "unmatched_reference" },
        after: { value: 50, counted: true, reason: "included" } },
    ]);
    expect(k.analysisTableJoinObservations({ resultRef: oldMissingResult.ref, newSourceRef: newMissingResult.ref,
      group: { kind: "group", group: "丁" } }, cap)).toMatchObject({ beforeEffectiveRows: 0, afterEffectiveRows: 0,
      rows: [{ observationRecord: 5, before: { value: null, status: "missing_value" }, after: { value: null, status: "missing_value" } }] });
    expect(k.analysisTableJoinObservations({ resultRef: oldMissingResult.ref, newSourceRef: newMissingResult.ref,
      group: { kind: "group", group: "甲" } }, cap)).toMatchObject({ beforeEffectiveRows: 0, afterEffectiveRows: 1,
      rows: [
        { observationRecord: 1, before: { status: "missing_value", duplicateOf: null } },
        { observationRecord: 2, before: { group: "甲", value: null, status: "duplicate", duplicateOf: 1 },
          after: { group: "丙", value: null, status: "duplicate", duplicateOf: 1 } },
        { observationRecord: 4, after: { status: "included", value: 50 } },
      ] });
    expect(comparison.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "overall", before: expect.objectContaining({ effectiveRows: 5, mean: 34.8 }), after: expect.objectContaining({ effectiveRows: 5, mean: 34.8 }), delta: { effectiveRows: 0, mean: 0, meanReason: null } }),
      expect.objectContaining({ kind: "group", group: "甲", before: expect.objectContaining({ effectiveRows: 2, mean: 12 }), after: expect.objectContaining({ effectiveRows: 1, mean: 50 }), delta: { effectiveRows: -1, mean: 38, meanReason: null } }),
      expect.objectContaining({ kind: "missing", before: expect.objectContaining({ effectiveRows: 1, mean: 50 }), after: expect.objectContaining({ effectiveRows: 1, mean: 30 }), delta: { effectiveRows: 0, mean: -20, meanReason: null } }),
      expect.objectContaining({ kind: "group", group: "乙", presence: "old_only", after: expect.objectContaining({ effectiveRows: 0, mean: null, reason: "group_absent" }), delta: { effectiveRows: -1, mean: null, meanReason: "group_absent" } }),
      expect.objectContaining({ kind: "group", group: "丙", presence: "new_only", before: expect.objectContaining({ effectiveRows: 0, mean: null, reason: "group_absent" }), delta: { effectiveRows: 2, mean: null, meanReason: "group_absent" } }),
    ]));
    expect(compareAnalysisTableJoinResults(materials(), { resultRef: oldResult.ref, newSourceRef: differentResult.ref }))
      .toMatchObject({ differences: expect.arrayContaining(["unit"]), rows: [] });
    const missingComparison = compareAnalysisTableJoinResults(materials(), { resultRef: oldMissingResult.ref, newSourceRef: newMissingResult.ref });
    expect(missingComparison.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "group", group: "丁", presence: "both", before: { effectiveRows: 0, mean: null, reason: "no_valid_values" }, after: { effectiveRows: 0, mean: null, reason: "no_valid_values" }, delta: { effectiveRows: 0, mean: null, meanReason: "no_valid_values" } }),
      expect.objectContaining({ kind: "group", group: "乙", presence: "old_only", before: { effectiveRows: 0, mean: null, reason: "no_valid_values" }, after: { effectiveRows: 0, mean: null, reason: "group_absent" }, delta: { effectiveRows: 0, mean: null, meanReason: "group_absent" } }),
    ]));
    expect(() => compareAnalysisTableJoinResults(materials(), { resultRef: oldResult.ref, newSourceRef: { ...newResult.ref, output: { ...newResult.ref.output, digest: "0".repeat(64) } } })).toThrow("source_changed");
    expect(runs.list()).toEqual(runsBefore);
    expect(k.materials(cap)).toEqual(before);

    const results = new KernelResults(k.database, k.projectId);
    const missingDraft = await results.createLocal({ requestId: "local-missing", sourceRef: oldMissingResult.ref, writingGoal: "Missing values" });
    expect(missingDraft.blocks[0]?.text).toContain("| 乙 | 0 | 不可计算（无有效值） / Not calculable (no valid values) |");
    const local = await results.createLocal({ requestId: "local-descriptive", sourceRef: oldResult.ref, writingGoal: "合成站点结果" });
    const authorText = "这句由作者写下，保留组别构成的原始解释。";
    const edited = await results.save({ runId: local.runId, candidateId: local.candidateId, requestId: "edit-descriptive", expectedDraftId: local.draftId,
      edits: local.blocks.map(block => ({ blockId: block.id, text: block.kind === "interpretation" ? authorText : block.text })) });
    const adoptResults = async (view: typeof edited, requestId: string) => {
      const review = await k.prepareResults({ runId: view.runId, candidateId: view.candidateId, requestId,
        expectedDraftId: view.draftId, target: view.comparisonTarget ?? null, reason: "Adopt checked values",
        ...(view.comparison ? { comparisonId: view.comparison.comparisonId, updateBlockIds: view.updateBlockIds } : {}) }, cap);
      const effect = required(review.effectDraft);
      k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
      return required(results.read({ runId: view.runId, candidateId: view.candidateId }).adopted.find(entry => entry.current));
    };
    const target = await adoptResults(edited, "adopt-descriptive");
    const secondDraft = await results.createLocal({ requestId: "local-second", sourceRef: oldResult.ref, writingGoal: "Second draft" });
    const second = await adoptResults(secondDraft, "adopt-second");
    expect(results.tableJoinDraftChoices(pair).choices).toEqual(expect.arrayContaining([
      expect.objectContaining({ target: { artifactId: target.artifactId, revisionId: target.revisionId }, draftId: edited.draftId }),
      expect.objectContaining({ target: { artifactId: second.artifactId, revisionId: second.revisionId }, draftId: secondDraft.draftId }),
    ]));
    const selection = { ...pair, target: { artifactId: target.artifactId, revisionId: target.revisionId } };
    const secondSelection = { ...pair, target: { artifactId: second.artifactId, revisionId: second.revisionId } };
    const secondPreview = results.previewTableJoinDraftUpdate(secondSelection);
    await results.save({ runId: secondDraft.runId, candidateId: secondDraft.candidateId, requestId: "newer-author-edit", expectedDraftId: secondDraft.draftId,
      edits: secondDraft.blocks.map(block => ({ blockId: block.id, text: block.kind === "interpretation" ? "Edit after preview" : block.text })) });
    await expect(results.saveTableJoinDraftUpdate({ ...secondSelection, previewHash: secondPreview.previewHash, requestId: "stale-descriptive" })).rejects.toThrow("stale_revision");
    const beforePreview = k.materials(cap);
    const preview = results.previewTableJoinDraftUpdate(selection);
    expect(preview.beforeTable).toContain("| 乙 | 1 | 30 |");
    expect(preview.afterTable).toContain("| 丙 | 2 | 12 |");
    expect(k.materials(cap)).toEqual(beforePreview);
    const updateRequest = { ...selection, previewHash: preview.previewHash, requestId: "replace-descriptive" };
    const [updated, retry] = await Promise.all([results.saveTableJoinDraftUpdate(updateRequest), results.saveTableJoinDraftUpdate(updateRequest)]);
    expect(retry.draftId).toBe(updated.draftId);
    expect(updated.blocks.find(block => block.kind === "interpretation")).toMatchObject({ text: authorText, sourceIds: [oldResult.sourceId], updateStatus: "review_required" });
    expect(updated.blocks.find(block => block.kind === "table")).toMatchObject({ sourceIds: [newResult.sourceId], bindingStatus: "verified" });
    const latest = await adoptResults(updated, "adopt-descriptive-update");
    expect(latest).toMatchObject({ artifactId: target.artifactId });
    expect(latest.revisionId).not.toBe(target.revisionId);
    expect(results.tableJoinDraftChoices(pair).choices).toEqual([]);
    const statementTarget = { artifactId: latest.artifactId, revisionId: latest.revisionId };
    const statement = { target: statementTarget, expectedDraftId: updated.draftId, originalText: authorText,
      decision: { kind: "comparison", group: { kind: "group", group: "甲" } },
      text: "两版甲组由不同观测构成。", reason: "核对两版甲组的逻辑记录号。" };
    const statementBefore = k.materials(cap);
    expect(() => results.previewTableJoinAuthorReview({ ...statement, originalText: "不同原句" })).toThrow("stale_revision");
    expect(() => results.previewTableJoinAuthorReview({ ...statement, decision: { kind: "comparison", group: { kind: "group", group: "不存在" } } })).toThrow("relation_mismatch");
    expect(results.previewTableJoinAuthorReview({ ...statement, decision: { kind: "old_only" }, text: authorText }))
      .toMatchObject({ text: authorText, afterSourceRefs: [oldResult.ref] });
    expect(results.previewTableJoinAuthorReview({ ...statement, decision: { kind: "new" } }))
      .toMatchObject({ afterSourceRefs: [newResult.ref] });
    const statementPreview = results.previewTableJoinAuthorReview(statement);
    expect(statementPreview).toMatchObject({ originalText: authorText, beforeSourceRefs: [oldResult.ref], afterSourceRefs: [oldResult.ref, newResult.ref] });
    expect(k.materials(cap)).toEqual(statementBefore);
    const statementRequest = { ...statement, previewHash: statementPreview.previewHash, requestId: "review-statement" };
    const [revised, replay] = await Promise.all([results.saveTableJoinAuthorReview(statementRequest), results.saveTableJoinAuthorReview(statementRequest)]);
    expect(replay.draftId).toBe(revised.draftId);
    expect(revised.blocks.find(block => block.kind === "table")).toEqual(updated.blocks.find(block => block.kind === "table"));
    expect(revised.blocks.find(block => block.kind === "interpretation")).toMatchObject({ text: statement.text,
      sourceIds: [oldResult.sourceId, newResult.sourceId], bindingStatus: "unverified", updateStatus: "current" });
    const v3 = await adoptResults(revised, "adopt-statement-review");
    expect(v3.artifactId).toBe(latest.artifactId);
    await expect(results.saveTableJoinAuthorReview(statementRequest)).resolves.toMatchObject({ draftId: revised.draftId });
    await expect(results.saveTableJoinAuthorReview({ ...statementRequest, reason: "换一条依据" })).rejects.toThrow("idempotency_conflict");
    expect(runs.list()).toEqual(runsBefore);

    const manuscripts = new KernelManuscripts(k.database, k.projectId);
    const reviewedVersion = { artifactId: v3.artifactId, revisionId: v3.revisionId };
    const makeManuscript = (requestId: string, results: Version) => manuscripts.create({ requestId, title: requestId, language: "zh-CN",
      selected: { briefVersionId: null, design: null, literature: null, results, reproductionReportId: null } });
    const reviewed = await makeManuscript("reviewed-results", reviewedVersion);
    const reviewedBlock = required(reviewed.manuscript.sections.flatMap(section => section.blocks).find(block => block.sourceBlockId === "descriptive-interpretation"));
    expect(reviewedBlock).toMatchObject({ basis: "author_claim", text: statement.text, resultRefs: [oldResult.ref, newResult.ref] });
    expect(reviewed.authorStatements).toEqual([{ blockId: reviewedBlock.id, resultMaterialRef: { ...reviewedVersion, version: 3 }, status: "current",
      review: { target: { ...statementTarget, version: 2 }, decision: statement.decision, reason: statement.reason },
      source: { text: statement.text, reason: statement.reason },
      outputs: [{ role: "old", ref: oldResult.ref }, { role: "new", ref: newResult.ref }] }]);

    const introduction = "表 1 列出分组均值。";
    const withIntroduction = await manuscripts.save({ manuscriptId: reviewed.manuscript.manuscriptId, draftId: reviewed.manuscript.draftId,
      requestId: "history-introduction", edits: [{ blockId: reviewedBlock.id, text: `${introduction}\n\n${statement.text}` }] });
    const changedIntroduction = await manuscripts.save({ manuscriptId: reviewed.manuscript.manuscriptId, draftId: withIntroduction.manuscript.draftId,
      requestId: "history-introduction-change", edits: [{ blockId: reviewedBlock.id, text: `表 1 列出各组均值。\n\n${statement.text}` }] });
    expect(changedIntroduction.authorStatements[0]).toMatchObject({
      wordingChange: { before: introduction, after: "表 1 列出各组均值。" },
      historicalReview: { status: "matched", text: statement.text,
        review: { target: { ...statementTarget, version: 2 }, decision: statement.decision, reason: statement.reason } },
      outputs: [{ role: "old", ref: oldResult.ref }, { role: "new", ref: newResult.ref }],
    });
    const duplicate = await manuscripts.save({ manuscriptId: reviewed.manuscript.manuscriptId, draftId: withIntroduction.manuscript.draftId,
      requestId: "history-duplicate", edits: [{ blockId: reviewedBlock.id, text: `${introduction}\n\n${statement.text}\n\n${statement.text}` }] });
    expect(duplicate.authorStatements[0]?.historicalReview).toEqual({ status: "unmatched", reason: "text_changed_or_ambiguous" });
    const editedOriginal = await manuscripts.save({ manuscriptId: reviewed.manuscript.manuscriptId, draftId: withIntroduction.manuscript.draftId,
      requestId: "history-original-change", edits: [{ blockId: reviewedBlock.id, text: `${introduction}\n\n${statement.text}改变。` }] });
    expect(editedOriginal.authorStatements[0]?.historicalReview).toEqual({ status: "unmatched", reason: "text_changed_or_ambiguous" });

    const olderManuscript = await makeManuscript("older-results", statementTarget);
    const oldBlock = required(olderManuscript.manuscript.sections.flatMap(section => section.blocks).find(block => block.sourceBlockId === "descriptive-interpretation"));
    const rewrite = "整稿改写，保留原来的观察范围。";
    const editedManuscript = await manuscripts.save({ manuscriptId: olderManuscript.manuscript.manuscriptId, draftId: olderManuscript.manuscript.draftId,
      requestId: "rewrite-statement", edits: [{ blockId: oldBlock.id, text: rewrite }] });
    const manuscriptPreview = manuscripts.checkUpdates({ manuscriptId: editedManuscript.manuscript.manuscriptId, draftId: editedManuscript.manuscript.draftId });
    const change = required(manuscriptPreview.sourceChanges.find(source => source.kind === "results")?.blocks.find(block => block.blockId === oldBlock.id));
    expect(change.resultConflict).toEqual({ authorEdited: true, originalText: authorText, currentText: rewrite, proposedText: statement.text });
    const updateStatement = (from: typeof manuscriptPreview, requestId: string, conflictResolution?: "keep" | "replace") => manuscripts.update({
      manuscriptId: from.manuscriptId, draftId: from.draftId, previewHash: from.previewHash, requestId, blockIds: [oldBlock.id],
      sourceChoices: [{ kind: "results", ...reviewedVersion, ...(conflictResolution ? { conflictResolution } : {}) }],
    });
    await expect(updateStatement(manuscriptPreview, "statement-without-choice")).rejects.toThrow("manuscript_binding_changed");
    const kept = await updateStatement(manuscriptPreview, "keep-statement", "keep");
    expect(kept.manuscript.selection.results).toEqual(statementTarget);
    expect(kept.authorStatements).toEqual([{ blockId: oldBlock.id, resultMaterialRef: { ...statementTarget, version: 2 }, status: "review_required",
      source: { text: authorText, reason: null },
      outputs: [{ role: "old", ref: oldResult.ref }] }]);
    expect(kept.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === oldBlock.id)).toMatchObject({ text: rewrite, resultRefs: [oldResult.ref] });
    const nextPreview = manuscripts.checkUpdates({ manuscriptId: kept.manuscript.manuscriptId, draftId: kept.manuscript.draftId });
    const substituted = await updateStatement(nextPreview, "replace-statement", "replace");
    expect(substituted.authorStatements).toEqual(reviewed.authorStatements.map(entry => ({ ...entry, blockId: oldBlock.id })));
    const otherBlocks = (read: typeof kept) => read.manuscript.sections.flatMap(section => section.blocks).filter(block => block.id !== oldBlock.id);
    expect(otherBlocks(kept)).toEqual(otherBlocks(editedManuscript));
    expect(otherBlocks(substituted)).toEqual(otherBlocks(editedManuscript));
    expect(otherBlocks(substituted).find(block => block.kind === "table")).toMatchObject({ resultMaterialRef: statementTarget, resultRefs: [newResult.ref] });

    const manuscriptId = reviewed.manuscript.manuscriptId;
    const wording = "两版甲组由不同记录构成。新版甲组仅包含第 4 条观测。";
    const changedWording = await manuscripts.save({ manuscriptId, draftId: reviewed.manuscript.draftId,
      requestId: "change-manuscript-wording", edits: [{ blockId: reviewedBlock.id, text: wording }] });
    const adoptManuscript = async (draft: typeof reviewed, requestId: string, target: Version | null) => {
      const draftId = draft.manuscript.draftId;
      const { review } = await k.manuscriptPrepareAdoption({ manuscriptId, draftId, previewHash: draft.previewHash,
        requestId, reason: "Adopt the synthetic manuscript", target }, cap);
      const effect = required(review.effectDraft);
      k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
      return required(manuscripts.read({ manuscriptId, draftId }).adoption);
    };
    const baseAdoption = await adoptManuscript(changedWording, "adopt-changed-wording", null);
    const beforeReview = manuscripts.read({ manuscriptId, draftId: baseAdoption.draftId });
    expect(beforeReview.authorStatements[0]).toMatchObject({ status: "review_required", source: { text: statement.text, reason: statement.reason } });
    expect(beforeReview.authorStatements[0]?.review).toBeUndefined();
    const authorReview = {
      scope: "manuscript_wording",
      target: { draftId: baseAdoption.draftId, artifactId: baseAdoption.artifactId, revisionId: baseAdoption.revisionId, blockId: reviewedBlock.id },
      text: wording,
      reason: "旧版第 1、2 条转入丙组。新版甲组由第 4 条构成，所以保留「仅」。",
      group: statement.decision.group,
      sources: { old: oldResult.ref, new: newResult.ref },
    };
    const reviewInput = { manuscriptId, review: authorReview };
    const stateBefore = k.materials(cap);
    const wordingPreview = manuscripts.authorStatementPreview(reviewInput);
    expect(wordingPreview.review).toEqual(authorReview);
    expect(k.materials(cap)).toEqual(stateBefore);
    const wordingRequest = { ...reviewInput, previewHash: wordingPreview.previewHash, requestId: "review-manuscript-wording" };
    await expect(manuscripts.authorStatementSave({ ...wordingRequest,
      review: { ...authorReview, text: wording + "另有一条。" } })).rejects.toThrow("review_preview_changed");
    await expect(manuscripts.authorStatementSave({ ...wordingRequest,
      review: { ...authorReview, sources: { ...authorReview.sources, new: anotherResult.ref } } })).rejects.toThrow("review_preview_changed");
    await expect(manuscripts.authorStatementSave({ ...wordingRequest,
      review: { ...authorReview, group: { kind: "group", group: "丁" } } })).rejects.toThrow("review_preview_changed");
    const [wordingDraft, wordingReplay] = await Promise.all([
      manuscripts.authorStatementSave(wordingRequest), manuscripts.authorStatementSave(wordingRequest),
    ]);
    expect(wordingReplay.manuscript.draftId).toBe(wordingDraft.manuscript.draftId);
    expect(wordingDraft.adoption).toBeNull();
    expect(wordingDraft.authorStatements[0]).toMatchObject({ status: "current", manuscriptReview: authorReview });
    expect(wordingDraft.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === reviewedBlock.id)?.text).toBe(wording);
    expect(wordingDraft.manuscript.sections.flatMap(section => section.blocks).filter(block => block.id !== reviewedBlock.id))
      .toEqual(beforeReview.manuscript.sections.flatMap(section => section.blocks).filter(block => block.id !== reviewedBlock.id));
    const wordingAdoption = await adoptManuscript(wordingDraft, "adopt-checked-wording",
      { artifactId: baseAdoption.artifactId, revisionId: baseAdoption.revisionId });
    expect(wordingAdoption.artifactId).toBe(baseAdoption.artifactId);
    expect(wordingAdoption.revisionId).not.toBe(baseAdoption.revisionId);
    expect((await manuscripts.authorStatementSave(wordingRequest)).adoption).toEqual(wordingAdoption);
    const referenceTable = required(wordingDraft.manuscript.sections.flatMap(section => section.blocks).find(block => block.kind === "table"));
    const referenceText = `[[sestina:table:${referenceTable.id}]]列出第 3 次运行的分组均值。`;
    const referenceDocument = { ...wordingDraft.manuscript, sections: wordingDraft.manuscript.sections.map(section => ({
      ...section, blocks: section.blocks.map(block => block.id === reviewedBlock.id
        ? { ...block, text: `${referenceText}\n\n${wording}` }
        : block.id === referenceTable.id ? { ...block, tableTitle: "第 3 次运行的分组均值" } : block),
    })) };
    const withReferences = await manuscripts.save({ manuscriptId, draftId: wordingAdoption.draftId,
      requestId: "add-reference-and-table-title", document: referenceDocument });
    const savedBlocks = withReferences.manuscript.sections.flatMap(section => section.blocks);
    expect(savedBlocks.find(block => block.id === referenceTable.id)).toMatchObject({ tableTitle: "第 3 次运行的分组均值" });
    expect(savedBlocks.find(block => block.id === reviewedBlock.id)).toMatchObject({
      text: `${referenceText}\n\n${wording}`, statementReview: authorReview,
    });
    expect(withReferences.authorStatements[0]).toMatchObject({ manuscriptReview: authorReview });
    const reviewedDocument = wordingDraft.manuscript;
    const nextDocument = { ...reviewedDocument, sections: reviewedDocument.sections.map(section => ({
      ...section, blocks: section.blocks.map(block => block.id === reviewedBlock.id ? { ...block, text: statement.text } : block),
    })) };
    const changedAgain = await manuscripts.save({ manuscriptId, draftId: wordingAdoption.draftId,
      requestId: "edit-checked-wording", document: nextDocument });
    expect(changedAgain.authorStatements[0]).toMatchObject({ status: "review_required", source: { text: statement.text, reason: statement.reason } });
    expect(changedAgain.authorStatements[0]?.manuscriptReview).toBeUndefined();
    expect(runs.list()).toEqual(runsBefore);

    const thirdReference = await adopt((await intake("reference-v3", "code,group\nD,丁\nA,丙\nC,甲\nB,甲\n")).id, newer);
    const thirdImpactInput = { resultRef: newResult.ref, referenceRevisionId: thirdReference.revisionId };
    const thirdImpact = k.previewAnalysisTableJoinReferenceImpact(thirdImpactInput, cap);
    const thirdSaved = await k.saveAnalysisTableJoinReferenceImpact({ ...thirdImpactInput,
      confirmationDigest: required(thirdImpact.confirmationDigest) }, cap);
    const thirdDerived = await adopt(thirdSaved.candidateId);
    const thirdRun = await execute(thirdDerived, "third-analysis");
    const thirdResult = required(k.resultsSources({}, cap).sources.find(source => source.ref.runId === thirdRun.id));
    const methodEvidence = readManuscriptExecutedMethodEvidence(k.database, k.projectId, thirdResult, newResult.ref);
    expect(methodEvidence.source.ref).toEqual(thirdResult.ref);
    expect(methodEvidence.evidence).toMatchObject({ rulesMatch: true, sameObservations: true,
      observationCount: 5, groupField: "label", valueField: "value", missingRule: "exclude_value_keep_record",
      duplicatesRule: "keep_all", changes: [{ key: "B", before: null, after: "甲" }],
      comparison: { old: { reference: { ...newer, version: 2 } }, next: { reference: { ...thirdReference, version: 3 } } } });
    expect(methodEvidence.sourceRefs.map(ref => [ref.artifactId, ref.revisionId])).toEqual([
      [newer.artifactId, newer.revisionId], [thirdReference.artifactId, thirdReference.revisionId],
    ]);
    expect(methodEvidence.suggestedText).toContain("B 归入甲组");
    expect(() => readManuscriptExecutedMethodEvidence(k.database, k.projectId,
      { ...thirdResult, status: "partial" }, newResult.ref)).toThrow("source_changed");
    const separateEvidence = readManuscriptExecutedMethodEvidence(k.database, k.projectId, thirdResult);
    expect(separateEvidence.evidence).toMatchObject({ rulesMatch: null, sameObservations: null, comparison: null });
    expect(separateEvidence.suggestedText).not.toContain("沿用");
    const thirdPair = { resultRef: newResult.ref, newSourceRef: thirdResult.ref };
    const thirdSelection = { ...thirdPair, target: reviewedVersion };
    expect(results.tableJoinDraftChoices(thirdPair).choices).toEqual(expect.arrayContaining([
      expect.objectContaining({ target: reviewedVersion, draftId: revised.draftId }),
    ]));
    const thirdPreview = results.previewTableJoinDraftUpdate(thirdSelection);
    expect(thirdPreview.beforeTable).toContain("| 甲 | 1 | 50 |");
    expect(thirdPreview.afterTable).toContain("| 甲 | 2 | 40 |");
    const thirdDraft = await results.saveTableJoinDraftUpdate({ ...thirdSelection,
      previewHash: thirdPreview.previewHash, requestId: "replace-reviewed-descriptive" });
    expect(thirdDraft.blocks.find(block => block.kind === "table")?.sourceIds).toEqual([thirdResult.sourceId]);
    expect(thirdDraft.blocks.find(block => block.kind === "interpretation")).toMatchObject({
      text: statement.text, sourceIds: [oldResult.sourceId, newResult.sourceId], updateStatus: "review_required",
    });
    expect(thirdDraft.authorStatementReview).toBeUndefined();
    expect(thirdDraft.priorAuthorStatementReview).toEqual({
      version: { ...reviewedVersion, version: 3 },
      review: { target: statementTarget, decision: statement.decision, reason: statement.reason },
    });
    const v4 = await adoptResults(thirdDraft, "adopt-third-table");
    const v4Target = { artifactId: v4.artifactId, revisionId: v4.revisionId };
    const pending = results.read({ runId: revised.runId, candidateId: revised.candidateId, target: v4Target });
    expect(pending.authorStatementReviewTarget).toEqual(v4Target);
    expect(pending.priorAuthorStatementReview).toEqual(thirdDraft.priorAuthorStatementReview);
    const thirdStatement = { target: v4Target, expectedDraftId: thirdDraft.draftId, originalText: statement.text,
      comparisonSourceIds: { old: newResult.sourceId, next: thirdResult.sourceId },
      decision: { kind: "comparison" as const, group: { kind: "group" as const, group: "甲" } },
      text: "第2版甲组为50（n=1），第3版为40（n=2）。", reason: "第2版含第4条，第3版增加第3条。" };
    const keepOriginal = results.previewTableJoinAuthorReview({ ...thirdStatement,
      decision: { kind: "old_only" }, text: statement.text });
    expect(keepOriginal.beforeSourceRefs).toEqual([oldResult.ref, newResult.ref]);
    expect(keepOriginal.afterSourceRefs).toEqual([oldResult.ref, newResult.ref]);
    expect(() => results.previewTableJoinAuthorReview({ ...thirdStatement,
      comparisonSourceIds: { old: oldResult.sourceId, next: thirdResult.sourceId } })).toThrow("relation_mismatch");
    const thirdStatementPreview = results.previewTableJoinAuthorReview(thirdStatement);
    expect(thirdStatementPreview.beforeSourceRefs).toEqual([oldResult.ref, newResult.ref]);
    expect(thirdStatementPreview.afterSourceRefs).toEqual([newResult.ref, thirdResult.ref]);
    const retainedStatement = { ...thirdStatement, decision: { kind: "old_only" as const }, text: statement.text,
      reason: "保留原句比较第1版和第2版的范围。" };
    const retainedPreview = results.previewTableJoinAuthorReview(retainedStatement);
    const retainedDraft = await results.saveTableJoinAuthorReview({ ...retainedStatement,
      previewHash: retainedPreview.previewHash, requestId: "keep-comparison-scope" });
    const v5 = await adoptResults(retainedDraft, "adopt-kept-scope");
    expect(v5.artifactId).toBe(v4.artifactId);
    expect(retainedDraft.blocks.find(block => block.kind === "interpretation")).toMatchObject({
      text: statement.text, sourceIds: [oldResult.sourceId, newResult.sourceId], updateStatus: "current",
    });

    const methodManuscript = await makeManuscript("executed-method", { artifactId: v5.artifactId, revisionId: v5.revisionId });
    const thirdMethod = required(methodManuscript.manuscript.sections.find(section => section.kind === "methods")?.blocks
      .find(block => block.kind === "methods" && block.resultRefs.some(ref => ref.runId === thirdRun.id)));
    const withoutThird = await manuscripts.save({ manuscriptId: methodManuscript.manuscript.manuscriptId,
      draftId: methodManuscript.manuscript.draftId, requestId: "remove-third-method-from-baseline", document: {
        ...methodManuscript.manuscript, sections: methodManuscript.manuscript.sections.map(section => ({ ...section,
          blocks: section.blocks.filter(block => block.id !== thirdMethod.id) })),
      } });
    const methodManuscriptId = withoutThird.manuscript.manuscriptId;
    const adoptMethodManuscript = async (draft: typeof withoutThird, requestId: string, target: Version | null) => {
      const prepared = await k.manuscriptPrepareAdoption({ manuscriptId: methodManuscriptId, draftId: draft.manuscript.draftId,
        previewHash: draft.previewHash, requestId, reason: "Adopt the synthetic manuscript", target }, cap);
      const effect = required(prepared.review.effectDraft);
      k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, required(effect.authorityCommandId), cap);
      return required(manuscripts.read({ manuscriptId: methodManuscriptId, draftId: draft.manuscript.draftId }).adoption);
    };
    const methodBaseAdoption = await adoptMethodManuscript(withoutThird, "adopt-method-baseline", null);
    const table = required(withoutThird.manuscript.sections.flatMap(section => section.blocks)
      .find(block => block.kind === "table" && block.resultRefs.some(ref => ref.runId === thirdRun.id)));
    const methodInput = { manuscriptId: methodManuscriptId, revisionId: methodBaseAdoption.revisionId, blockId: table.id,
      sourceId: thirdResult.sourceId };
    const beforeMethodsPreview = k.materials(cap);
    const methodPreview = manuscripts.previewExecutedMethod(methodInput);
    expect(methodPreview.source.ref).toEqual(thirdResult.ref);
    expect(methodPreview.existingMethodBlocks).toEqual([]);
    expect(methodPreview.evidence).toMatchObject({ rulesMatch: true, sameObservations: true,
      changes: expect.arrayContaining([expect.objectContaining({ key: "B", before: null, after: "甲" })]) });
    expect(k.materials(cap)).toEqual(beforeMethodsPreview);
    const methodText = "继续使用相同五条观测和分组字段，按原规则处理缺失值与重复记录。第3版对照表新增站点 B 归入甲组。";
    const methodRequest = { ...methodInput, previewHash: methodPreview.previewHash, requestId: "append-third-method", text: methodText };
    const methodSaved = await manuscripts.appendExecutedMethod(methodRequest);
    expect((await manuscripts.appendExecutedMethod(methodRequest)).manuscript.draftId).toBe(methodSaved.manuscript.draftId);
    const allPrevious = withoutThird.manuscript.sections.flatMap(section => section.blocks);
    const allSaved = methodSaved.manuscript.sections.flatMap(section => section.blocks);
    const newMethod = required(allSaved.find(block => block.text === methodText));
    expect(newMethod).toMatchObject({ kind: "methods", resultRefs: [thirdResult.ref], sourceRefs: methodPreview.sourceRefs });
    expect(allSaved.filter(block => block.id !== newMethod.id)).toEqual(allPrevious);
    const methodAdoption = await adoptMethodManuscript(methodSaved, "adopt-third-method", {
      artifactId: methodBaseAdoption.artifactId, revisionId: methodBaseAdoption.revisionId });
    const reopenedMethod = manuscripts.previewExecutedMethod({ ...methodInput, revisionId: methodAdoption.revisionId });
    expect(reopenedMethod.existingMethodBlocks).toEqual([expect.objectContaining({ blockId: newMethod.id })]);
    await expect(manuscripts.appendExecutedMethod({ ...methodInput, revisionId: methodAdoption.revisionId,
      previewHash: reopenedMethod.previewHash, requestId: "duplicate-method", text: methodText })).rejects.toThrow();

    k.close();
    reopened = await openResearchDeliberationKernel(fixture.root, fixture.options);
    const reopenedMaterials = new KernelMaterials(reopened.database, reopened.projectId);
    const reopenedResults = new KernelResults(reopened.database, reopened.projectId);
    const oldDraft = reopenedResults.readDraft({ runId: edited.runId, candidateId: edited.candidateId, draftId: edited.draftId });
    const newDraft = reopenedResults.readDraft({ runId: updated.runId, candidateId: updated.candidateId, draftId: updated.draftId });
    expect(oldDraft.markdown).toContain("| 乙 | 1 | 30 |");
    expect(oldDraft.markdown).not.toContain("| 丙 |");
    expect(newDraft.markdown).toContain("| 丙 | 2 | 12 |");
    expect(newDraft.markdown).not.toContain("| 乙 |");
    expect(newDraft.markdown).toContain(authorText);
    const oldView = reopenedResults.read({ runId: edited.runId, candidateId: edited.candidateId, target: { artifactId: target.artifactId, revisionId: target.revisionId } });
    const newView = reopenedResults.read({ runId: updated.runId, candidateId: updated.candidateId, target: { artifactId: latest.artifactId, revisionId: latest.revisionId } });
    expect(oldView.blocks.find(block => block.kind === "table")?.sourceIds).toEqual([oldResult.sourceId]);
    expect(newView.blocks.find(block => block.kind === "table")?.sourceIds).toEqual([newResult.sourceId]);
    expect(newView.blocks.find(block => block.kind === "interpretation")).toMatchObject({ text: authorText,
      sourceIds: [oldResult.sourceId], updateStatus: "review_required" });
    const v3View = reopenedResults.read({ runId: revised.runId, candidateId: revised.candidateId,
      target: { artifactId: v3.artifactId, revisionId: v3.revisionId } });
    expect(v3View.authorStatementReview).toEqual({ target: statementTarget, decision: statement.decision, reason: statement.reason });
    const v4View = reopenedResults.read({ runId: revised.runId, candidateId: revised.candidateId, target: v4Target });
    expect(v4View.priorAuthorStatementReview).toEqual(thirdDraft.priorAuthorStatementReview);
    expect(v4View.blocks.find(block => block.kind === "interpretation")).toMatchObject({
      text: statement.text, sourceIds: [oldResult.sourceId, newResult.sourceId], updateStatus: "review_required",
    });
    const v5View = reopenedResults.read({ runId: revised.runId, candidateId: revised.candidateId,
      target: { artifactId: v5.artifactId, revisionId: v5.revisionId } });
    expect(v5View.blocks.find(block => block.kind === "table")?.sourceIds).toEqual([thirdResult.sourceId]);
    expect(v5View.blocks.find(block => block.kind === "interpretation")?.sourceIds).toEqual([oldResult.sourceId, newResult.sourceId]);
    expect(v5View.authorStatementReview).toEqual({ target: v4Target, decision: retainedStatement.decision, reason: retainedStatement.reason });
    const reopenedManuscripts = new KernelManuscripts(reopened.database, reopened.projectId);
    expect(reopenedManuscripts.read({ manuscriptId, draftId: wordingAdoption.draftId }).authorStatements[0]?.manuscriptReview).toEqual(authorReview);
    expect(reopenedManuscripts.read({ manuscriptId, draftId: baseAdoption.draftId }).authorStatements).toEqual(beforeReview.authorStatements);
    expect(reopenedManuscripts.read({ manuscriptId: substituted.manuscript.manuscriptId }).authorStatements).toEqual(substituted.authorStatements);
    expect(reopenedManuscripts.read({ manuscriptId: kept.manuscript.manuscriptId, draftId: kept.manuscript.draftId }).authorStatements).toEqual(kept.authorStatements);
    expect(compareAnalysisTableJoinResults(reopenedMaterials, { resultRef: oldResult.ref, newSourceRef: newResult.ref }))
      .toMatchObject({ old: { output: oldDerived, reference }, next: { output: newDerived, reference: newer }, differences: [] });
  } finally {
    service.close();
    reopened?.close();
    await fixture.close();
  }
}, 480_000);


it("exports all observations beyond the page limit from frozen runs", async () => {
  const fixture = await agentFixture(false, "key,value\nA,10\n", "observations.csv");
  const { k, cap } = fixture;
  // Keep the synthetic lease stable while this fixture executes the real statistics jobs.
  const fixtureTime = Date.now();
  const runs = new KernelRuns(k.database, k.projectId, () => fixtureTime);
  const service = new AnalysisJobService(runs);
  const materials = () => new KernelMaterials(k.database, k.projectId);
  const adopt = async (candidateId: string, target?: Version): Promise<Version> => {
    const review = k.createReview("Register synthetic CSV", cap);
    const ready = await k.skipAssessment(review.id, review.version, cap);
    const reason = "Synthetic CSV adoption";
    const prepared = k.prepareEffect(ready.id, ready.version, target
      ? { kind: "append_revision", candidateId, artifactId: target.artifactId, expectedCurrentRevision: target.revisionId, reason }
      : { kind: "register_material", candidateId, reason }, cap);
    const effect = required(prepared.effectDraft);
    k.commitEffect(prepared.id, prepared.version, effect.previewHash, required(effect.authorityCommandId), cap);
    const artifact = required(k.materials(cap).artifacts.find(item =>
      item.revisions.some(revision => revision.managedMaterial?.candidateId === candidateId)));
    return { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) };
  };
  const intake = async (requestId: string, text: string) =>
    k.intakeMaterial({ requestId, name: requestId + ".csv", mode: "text", text }, cap);
  const method = {
    schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
    variables: { subject: null, group: "label", value: "value" },
    missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
    preparation: { version: "1.0.0", missingMarkers: {}, numericConversion: "strict_decimal",
      dictionary: { valueMeaning: null, unit: null, observationUnit: null, sampleUnit: null } },
  } as const;
  const execute = async (input: Version, goal: string) => {
    const source = k.readMaterialSource(input, cap);
    const preparation = k.previewAnalysisPreparation({ ...input, method, format: "csv" }, cap);
    const run = runs.create({ requestId: goal, projectSessionId: "bulk-delivery-session", goal,
      scope: { ...fixture.scope, provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS,
        budget: { ...fixture.scope.budget, tools: 1000 },
        materials: [{ ...input, fragmentIds: source.fragments.map(fragment => fragment.id),
          contentHash: source.material.parsed.digest, permissionVersion: source.material.privacyVersion, outbound: false }],
        workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: {
          sourceKey: [input.artifactId, input.revisionId, required(source.fragments[0]).id].join(":"),
          format: "csv", method, backend: "trusted_statistics", dataDictionary: {},
          preparation: { version: "1.0.0", confirmationDigest: required(preparation.confirmationDigest),
            sourceDigest: preparation.source.digest, snapshotDigest: required(preparation.preparedSnapshotDigest) },
        } },
      } });
    runs.approve(run.id, run.revision, "synthetic-user");
    service.start(run.id);
    const completion = await service.wait(run.id);
    expect(completion.run.status, `analysis failed: ${completion.run.lastError}; tools used: ${completion.budget.tools}`).toBe("completed");
    return run;
  };
  try {
    const original = required(fixture.source.sourceRef);
    const referenceText = (group: string) => `value,group\n55,${group}\n`;
    const reference = await adopt((await intake("bulk-reference-v1", referenceText("甲"))).id);
    const newer = await adopt((await intake("bulk-reference-v2", referenceText("丙"))).id, reference);
    const rule = { observationKey: "value", referenceKey: "value", columns: [{ referenceColumn: "group", outputColumn: "label" }] };
    const manuscripts = new KernelManuscripts(k.database, k.projectId);
    const created = await manuscripts.create({ requestId: "bulk-delivery-manuscript", title: "Synthetic manuscript", language: "en" });
    const methodManuscriptId = created.manuscript.manuscriptId, methodDraftId = created.manuscript.draftId;
    const manuscriptReview = await k.manuscriptPrepareAdoption({ manuscriptId: methodManuscriptId, draftId: methodDraftId,
      previewHash: created.previewHash, requestId: "bulk-delivery-manuscript-review", reason: "Adopt synthetic manuscript", target: null }, cap);
    const manuscriptEffect = required(manuscriptReview.review.effectDraft);
    k.commitEffect(manuscriptReview.review.id, manuscriptReview.review.version, manuscriptEffect.previewHash,
      required(manuscriptEffect.authorityCommandId), cap);
    const methodAdoption = required(manuscripts.read({ manuscriptId: methodManuscriptId, draftId: methodDraftId }).adoption);
    const bulkManuscript = { manuscriptId: methodManuscriptId, draftId: methodAdoption.draftId,
      artifactId: methodAdoption.artifactId, revisionId: methodAdoption.revisionId, receiptId: methodAdoption.receiptId };
    const opinions = new KernelOpinions(k.database, k.projectId);
    const opened = await opinions.open({ requestId: "bulk-delivery-opinions", manuscript: bulkManuscript,
      comments: [{ sourceRef: original, start: 0, end: fixture.source.text.length }] });
    const comment = required(opened.round.comments[0]);
    const bulkItem = { id: "bulk-delivery-item", commentId: comment.id, parentItemId: null,
      sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: comment.text,
      category: "clarification", target: { status: "unlocated" }, disposition: { kind: "explain", reason: "Review the observation detail" },
      workStatus: "blocked", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [], reproductionRefs: [] };
    const bulkResponse = { id: "bulk-delivery-response", itemIds: [bulkItem.id], selected: true,
      text: "The attached observations document the two group means.", status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] };
    const opinionDraft = await opinions.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId,
      requestId: "bulk-delivery-draft", items: [bulkItem], unprocessed: [], responses: [bulkResponse] }, "user");
    const matrixReview = await k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: opinionDraft.draftId,
      requestId: "bulk-delivery-matrix", reason: "Adopt the synthetic matrix" }, cap);
    const matrixEffect = required(matrixReview.effectDraft);
    const matrixReceipt = k.commitEffect(matrixReview.id, matrixReview.version, matrixEffect.previewHash, required(matrixEffect.authorityCommandId), cap);
    const matrix = { artifactId: required(matrixReceipt.resultingObjects.find(value => value.kind === "artifact")?.id),
      revisionId: required(matrixReceipt.resultingObjects.find(value => value.kind === "revision")?.id), receiptId: matrixReceipt.id };
    const replyReview = await k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: opinionDraft.draftId,
      matrix, scope: [bulkItem.id], requestId: "bulk-delivery-reply", reason: "Adopt the synthetic reply" }, cap);
    const replyEffect = required(replyReview.effectDraft);
    const replyReceipt = k.commitEffect(replyReview.id, replyReview.version, replyEffect.previewHash, required(replyEffect.authorityCommandId), cap);
    const replies = { artifactId: required(replyReceipt.resultingObjects.find(value => value.kind === "artifact")?.id),
      revisionId: required(replyReceipt.resultingObjects.find(value => value.kind === "revision")?.id), receiptId: replyReceipt.id };
    const bulkText = `value\n${Array.from({ length: 55 }, () => "55").join("\n")}\n`;
    const bulkObservation = await adopt((await intake("bulk-observations", bulkText)).id);
    const bulkRecipe = { observation: bulkObservation, reference, rule };
    const bulkJoinPreview = k.previewAnalysisTableJoin(bulkRecipe, cap);
    const bulkOldDerived = await adopt((await k.saveAnalysisTableJoin({ ...bulkRecipe,
      confirmationDigest: required(bulkJoinPreview.confirmationDigest) }, cap)).candidateId);
    const bulkOldRun = await execute(bulkOldDerived, "bulk-old-analysis");
    const bulkOldSource = required(k.resultsSources({}, cap).sources.find(source => source.ref.runId === bulkOldRun.id));
    const bulkImpactInput = { resultRef: bulkOldSource.ref, referenceRevisionId: newer.revisionId };
    const bulkImpact = k.previewAnalysisTableJoinReferenceImpact(bulkImpactInput, cap);
    const bulkNewDerived = await adopt((await k.saveAnalysisTableJoinReferenceImpact({ ...bulkImpactInput,
      confirmationDigest: required(bulkImpact.confirmationDigest) }, cap)).candidateId);
    const bulkNewRun = await execute(bulkNewDerived, "bulk-new-analysis");
    const bulkNewSource = required(k.resultsSources({}, cap).sources.find(source => source.ref.runId === bulkNewRun.id));
    const bulkPair = { resultRef: bulkOldSource.ref, newSourceRef: bulkNewSource.ref, group: { kind: "group", group: "甲" } };
    const bulkPage = k.analysisTableJoinObservations({ ...bulkPair, limit: 50 }, cap);
    const bulkDetails = analysisTableJoinObservationDetails(materials(), bulkPair);
    expect(bulkPage).toMatchObject({ total: 55, beforeEffectiveRows: 55, afterEffectiveRows: 0 });
    expect(bulkPage.rows).toHaveLength(50);
    expect(bulkDetails.rows).toHaveLength(55);
    expect(bulkDetails.rows[54]).toMatchObject({ observationRecord: 55, key: "55",
      before: { value: 55, group: "甲", counted: true }, after: { value: 55, group: "丙", counted: false } });

    const handoff = new KernelManuscriptHandoff(k.database, k.projectId);
    const handoffInput = { manuscriptId: bulkManuscript.manuscriptId, draftId: bulkManuscript.draftId,
      artifactId: bulkManuscript.artifactId, revisionId: bulkManuscript.revisionId, attachments: [], revisionDelivery: { replies, matrix, reportIds: [],
      groupObservations: { ...bulkPair, itemId: bulkItem.id, responseId: bulkResponse.id } } };
    const handoffPreview = handoff.preview(handoffInput);
    const preparedDelivery = handoff.prepare(handoffInput, handoffPreview.previewHash);
    const archive = unzipSync(createManuscriptArchive(preparedDelivery.files));
    const csvPath = required(preparedDelivery.revisionDelivery?.groupObservations?.path);
    const csvText = Buffer.from(required(archive[csvPath])).toString("utf8");
    const csvRows = csvText.trimEnd().split(/\r?\n/u);
    expect(csvRows).toHaveLength(56);
    expect(csvRows[55]).toBe("55,55,甲,55,是,计入,丙,55,否,属于其他组,实际组名,实际组名");
    const index = JSON.parse(Buffer.from(required(archive["返修来源与版本索引.json"])).toString("utf8"));
    expect(index.groupObservations).toMatchObject({ path: csvPath, itemId: bulkItem.id, responseId: bulkResponse.id,
      beforeEffectiveRows: 55, afterEffectiveRows: 0 });

  } finally {
    service.close();
    await fixture.close();
  }
}, 240_000);
