import { expect, it, vi } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { KernelManuscripts, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { kernelHash, type ComparisonFigureSettings, type FigureDocument, type FigurePreviewResult } from "@sestina/research";
import { manuscriptFigureObservationChoices, manuscriptFigureObservationDetails } from "../../packages/core/src/kernel-manuscript-figure-observations.js";
import { KernelMaterials } from "../../packages/core/src/kernel-materials.js";
import { agentFixture } from "./agent-fixture.js";

interface Version { artifactId: string; revisionId: string }

function required<T>(value: T | null | undefined): T {
  if (value == null) throw Error("figure_source_fixture_missing");
  return value;
}

it("replaces one side of an adopted comparison figure while retaining the other", async () => {
  const fixture = await agentFixture(false, "key,value\nA,10\nA,14\nB,30\nC,50\nD,70\nX,1000000000\nX,0.000000001\nX,-1000000000\n", "observations.csv");
  const { k, cap, runs } = fixture;
  const service = new AnalysisJobService(runs);
  const method = {
    schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
    variables: { subject: null, group: "label", value: "value" },
    missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
    preparation: { version: "1.0.0", missingMarkers: {}, numericConversion: "strict_decimal",
      dictionary: { valueMeaning: null, unit: null, observationUnit: null, sampleUnit: null } },
  } as const;
  const adopt = async (candidateId: string, target?: Version): Promise<Version> => {
    const review = k.createReview("Register synthetic input", cap);
    const ready = await k.skipAssessment(review.id, review.version, cap);
    const prepared = k.prepareEffect(ready.id, ready.version, target
      ? { kind: "append_revision", candidateId, artifactId: target.artifactId, expectedCurrentRevision: target.revisionId, reason: "Synthetic input" }
      : { kind: "register_material", candidateId, reason: "Synthetic input" }, cap);
    const draft = required(prepared.effectDraft);
    k.commitEffect(prepared.id, prepared.version, draft.previewHash, required(draft.authorityCommandId), cap);
    const artifact = required(k.materials(cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidateId)));
    return { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) };
  };
  const intake = async (name: string, text: string) =>
    k.intakeMaterial({ requestId: name, name: name + ".csv", mode: "text", text }, cap);
  const execute = async (input: Version, goal: string) => {
    const source = k.readMaterialSource(input, cap);
    const preparation = k.previewAnalysisPreparation({ ...input, method, format: "csv" }, cap);
    const run = runs.create({ requestId: goal, projectSessionId: "figure-replacement", goal,
      scope: { ...fixture.scope, provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS,
        materials: [{ ...input, fragmentIds: source.fragments.map(fragment => fragment.id), contentHash: source.material.parsed.digest,
          permissionVersion: source.material.privacyVersion, outbound: false }],
        workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1,
          config: { sourceKey: [input.artifactId, input.revisionId, required(source.fragments[0]).id].join(":"),
            format: "csv", method, backend: "trusted_statistics", dataDictionary: {},
            preparation: { version: "1.0.0", confirmationDigest: required(preparation.confirmationDigest),
              sourceDigest: preparation.source.digest, snapshotDigest: required(preparation.preparedSnapshotDigest) } } } } });
    runs.approve(run.id, run.revision, "synthetic-user");
    service.start(run.id);
    expect((await service.wait(run.id)).run.status).toBe("completed");
    return required(k.resultsSources({}, cap).sources.find(item => item.ref.runId === run.id));
  };
  try {
    const origin = required(fixture.source.sourceRef);
    const observation = { artifactId: origin.artifactId, revisionId: origin.revisionId };
    const reference = await adopt((await intake("reference-v1", "code,group\nA,甲\nB,乙\nD,丁\nX,戊\n")).id);
    const rule = { observationKey: "key", referenceKey: "code", columns: [{ referenceColumn: "group", outputColumn: "label" }] };
    const recipe = { observation, reference, rule };
    const join = k.previewAnalysisTableJoin(recipe, cap);
    const firstTable = await adopt((await k.saveAnalysisTableJoin({ ...recipe, confirmationDigest: required(join.confirmationDigest) }, cap)).candidateId);
    const first = await execute(firstTable, "first-run");
    const addVersion = async (text: string, target: Version, priorResult: typeof first, goal: string) => {
      const next = await adopt((await intake(goal + "-reference", text)).id, target);
      const input = { resultRef: priorResult.ref, referenceRevisionId: next.revisionId };
      const impact = k.previewAnalysisTableJoinReferenceImpact(input, cap);
      const table = await adopt((await k.saveAnalysisTableJoinReferenceImpact({ ...input, confirmationDigest: required(impact.confirmationDigest) }, cap)).candidateId);
      return { next, result: await execute(table, goal) };
    };
    const second = await addVersion("code,group\nA,丙\nC,甲\nD,丁\nX,戊\n", reference, first, "second-run");
    const third = await addVersion("code,group\nA,丙\nB,甲\nC,甲\nD,丁\nX,戊\n", second.next, second.result, "third-run");
    const backwards = k.analysisTableJoinResultChoices({ resultRef: third.result.ref }, cap);
    expect(backwards.candidates.find(choice => choice.runId === second.result.ref.runId)).toMatchObject({
      status: "incompatible", differences: ["reference_version"],
    });
    const oldCandidates = k.analysisTableJoinResultChoices({ resultRef: third.result.ref, fixedSide: "new" }, cap);
    expect(oldCandidates.candidates.find(choice => choice.runId === second.result.ref.runId)).toMatchObject({
      status: "ready", sourceRef: second.result.ref, reference: { version: 2 }, differences: [],
    });
    const settings: ComparisonFigureSettings = {
      kind: "group-mean-comparison", language: "zh-CN", oldSourceId: first.sourceId, newSourceId: second.result.sourceId,
      oldLabel: "旧版", newLabel: "新版", precision: 2, title: "分组均值", caption: "", altText: "分组均值图", authorExplanation: "",
      groups: [{ identity: { kind: "overall" }, label: "总体" }, { identity: { kind: "value", value: "甲" }, label: "甲" },
        { identity: { kind: "value", value: "丙" }, label: "丙" }, { identity: { kind: "missing" }, label: "缺失分组" },
        { identity: { kind: "value", value: "戊" }, label: "戊" }],
    };
    const preview = await k.figures("preview", { settings }, cap) as FigurePreviewResult;
    expect(preview.status).toBe("ready");
    const firstSave = await k.figures("save", { requestId: "figure-first", settings, previewHash: preview.previewHash }, cap) as { document: FigureDocument };
    const changedOld = { ...settings, oldSourceId: second.result.sourceId, newSourceId: third.result.sourceId };
    const changedOldPreview = await k.figures("preview", { settings: changedOld }, cap) as FigurePreviewResult;
    expect(changedOldPreview.status).toBe("ready");
    await expect(k.figures("save", { requestId: "figure-change-old", figureId: firstSave.document.figureId,
      baseDraftId: firstSave.document.draftId, settings: changedOld, previewHash: changedOldPreview.previewHash }, cap)).rejects.toThrow("relation_mismatch");
    await expect(k.figures("save", { requestId: "figure-change-both", figureId: firstSave.document.figureId,
      baseDraftId: firstSave.document.draftId, settings: changedOld, previewHash: changedOldPreview.previewHash,
      replacementSide: "old" }, cap)).rejects.toThrow("relation_mismatch");
    const replacement = { ...settings, newSourceId: third.result.sourceId };
    const replacementPreview = await k.figures("preview", { settings: replacement }, cap) as FigurePreviewResult;
    expect(replacementPreview.status).toBe("ready");
    const saved = await k.figures("save", { requestId: "figure-replace-new", figureId: firstSave.document.figureId,
      baseDraftId: firstSave.document.draftId, settings: replacement, previewHash: replacementPreview.previewHash }, cap) as { document: FigureDocument };
    if (saved.document.spec.kind !== "group-mean-comparison" || saved.document.plotData.kind !== "group-mean-comparison") throw Error("comparison_figure_missing");
    expect(saved.document.version).toBe(2);
    expect(saved.document.spec.sources.old.ref).toEqual(first.ref);
    expect(saved.document.spec.sources.new.ref).toEqual(third.result.ref);
    expect(saved.document.plotData.rows.map(row => [row.label, row.old.rawValue, row.new.rawValue, row.new.reason]))
      .toEqual([["总体", 21.75, 21.75, null], ["甲", 12, 40, null], ["丙", null, 12, null],
        ["缺失分组", 50, null, "group_absent"], ["戊", 0, 0, null]]);
    expect(saved.document.plotData.rows[3]?.new.x).toBeNull();

    const figureReview = await k.figures("prepare", { figureId: saved.document.figureId, draftId: saved.document.draftId,
      previewHash: saved.document.previewHash, requestId: "adopt-figure-for-manuscript", reason: "Adopt the selected figure" }, cap) as {
        review: { id: string; version: number; effectDraft: { previewHash: string; authorityCommandId: string } };
      };
    const figureEffect = figureReview.review.effectDraft;
    const figureReceipt = k.commitEffect(figureReview.review.id, figureReview.review.version, figureEffect.previewHash, figureEffect.authorityCommandId, cap);
    const figureRef = { artifactId: required(figureReceipt.resultingObjects.find(item => item.kind === "artifact")?.id),
      revisionId: required(figureReceipt.resultingObjects.find(item => item.kind === "revision")?.id) };
    const manuscripts = new KernelManuscripts(k.database, k.projectId);
    const created = await manuscripts.create({ requestId: "observation-manuscript", title: "Figure evidence", language: "zh-CN" });
    const results = required(created.manuscript.sections.find(section => section.kind === "results"));
    const placeholder = required(results.blocks[0]);
    const block = { ...placeholder, id: "observation-figure", kind: "figure" as const, text: "", figureRef,
      figureCaption: "甲组比较", figureAltText: "分组均值", figureAuthorExplanation: "" };
    const draft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "insert-observation-figure", document: { ...created.manuscript, sections: created.manuscript.sections.map(section =>
        section.id === results.id ? { ...section, blocks: [block] } : section) } });
    const prepared = await k.manuscriptPrepareAdoption({ manuscriptId: draft.manuscript.manuscriptId, draftId: draft.manuscript.draftId,
      previewHash: draft.previewHash, requestId: "adopt-observation-manuscript", reason: "Adopt the manuscript", target: null }, cap);
    const effect = required(prepared.review.effectDraft);
    const receipt = k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, required(effect.authorityCommandId), cap);
    const adopted = await k.manuscriptRecordAdoption({ manuscriptId: draft.manuscript.manuscriptId, draftId: draft.manuscript.draftId, receiptId: receipt.id }, cap);
    const adoption = required(adopted.adoption);
    const identity = { manuscriptId: adoption.manuscriptId, draftId: adoption.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId };
    const choices = manuscriptFigureObservationChoices(manuscripts, identity);
    expect(choices.figures).toHaveLength(1);
    const choice = required(choices.figures[0]);
    expect(choice).toMatchObject({ blockId: block.id, figureNumber: 1, status: "ready", figureRef });
    if (choice.status !== "ready") throw Error("figure_source_not_ready");
    expect(choice.groups).toContainEqual({ label: "甲", group: { kind: "group", group: "甲" } });
    const selection = { ...identity, blockId: block.id, group: { kind: "group", group: "甲" } };
    const actual = manuscriptFigureObservationDetails(manuscripts, selection);
    expect(actual.source).toMatchObject({ figureRef, oldSourceRef: first.ref, newSourceRef: third.result.ref,
      oldPlot: { rawValue: 12, effectiveN: 2 }, newPlot: { rawValue: 40, effectiveN: 2 } });
    expect(actual.details.rows.filter(row => row.before.counted).map(row => [row.observationRecord, row.key, row.before.value]))
      .toEqual([[1, "A", 10], [2, "A", 14]]);
    expect(actual.details.rows.filter(row => row.after.counted).map(row => [row.observationRecord, row.key, row.after.value]))
      .toEqual([[3, "B", 30], [4, "C", 50]]);
    const cancellation = manuscriptFigureObservationDetails(manuscripts, { ...selection, group: { kind: "group", group: "戊" } });
    expect(cancellation.source.oldPlot).toMatchObject({ rawValue: 0, effectiveN: 3 });
    expect(cancellation.source.newPlot).toMatchObject({ rawValue: 0, effectiveN: 3 });
    expect(() => manuscriptFigureObservationDetails(manuscripts, { ...selection, group: { kind: "group", group: "乙" } }))
      .toThrow("figure_group_not_found");
    expect(() => manuscriptFigureObservationDetails(manuscripts, { ...selection, newSourceRef: second.result.ref }))
      .toThrow("invalid_record");

    const replacementOld = { ...replacement, oldSourceId: second.result.sourceId };
    const oldPreview = await k.figures("preview", { settings: replacementOld }, cap) as FigurePreviewResult;
    expect(oldPreview.status).toBe("ready");
    const oldSaveInput = { requestId: "figure-replace-old", figureId: saved.document.figureId,
      baseDraftId: saved.document.draftId, settings: replacementOld, previewHash: oldPreview.previewHash, replacementSide: "old" };
    const competingInput = { ...oldSaveInput, requestId: "competing-figure-baseline" };
    const materialRequest = (requestId: string) => `figure:draft:${oldSaveInput.figureId}:${kernelHash(requestId).slice(0, 24)}`;
    const originalIntake = Object.getOwnPropertyDescriptor(KernelMaterials.prototype, "intake")?.value as KernelMaterials["intake"] | undefined;
    if (!originalIntake) throw Error("material_intake_missing");
    let arrived = 0, duplicatesEnqueued = 0;
    let releaseBatch!: () => void, releaseCompetitor!: () => void;
    let barrierTimeout: ReturnType<typeof setTimeout> | undefined;
    const batch = new Promise<void>((resolve, reject) => {
      barrierTimeout = setTimeout(() => { reject(Error("concurrent_save_barrier_timeout")); }, 180_000);
      releaseBatch = () => { clearTimeout(barrierTimeout); resolve(); };
    });
    const duplicatesReady = new Promise<void>(resolve => { releaseCompetitor = resolve; });
    const intakeSpy = vi.spyOn(KernelMaterials.prototype, "intake").mockImplementation(async function (this: KernelMaterials, ...args) {
      const request = (args[0] as { requestId?: unknown }).requestId;
      if (request !== materialRequest(oldSaveInput.requestId) && request !== materialRequest(competingInput.requestId))
        return originalIntake.apply(this, args);
      if (++arrived === 3) releaseBatch();
      await batch;
      if (request === materialRequest(competingInput.requestId)) await duplicatesReady;
      const pending = originalIntake.apply(this, args);
      if (request === materialRequest(oldSaveInput.requestId) && ++duplicatesEnqueued === 2) releaseCompetitor();
      return pending;
    });
    let concurrent: PromiseSettledResult<unknown>[];
    try {
      concurrent = await Promise.allSettled([
        k.figures("save", oldSaveInput, cap), k.figures("save", oldSaveInput, cap), k.figures("save", competingInput, cap),
      ]);
    } finally {
      clearTimeout(barrierTimeout);
      intakeSpy.mockRestore();
    }
    expect(concurrent[0]?.status).toBe("fulfilled");
    expect(concurrent[1]?.status).toBe("fulfilled");
    expect(concurrent[2]).toMatchObject({ status: "rejected", reason: { code: "stale_object" } });
    if (concurrent[0]?.status !== "fulfilled" || concurrent[1]?.status !== "fulfilled") throw Error("concurrent_save_failed");
    const oldSaved = concurrent[0].value as { document: FigureDocument };
    expect((concurrent[1].value as { document: FigureDocument }).document.draftId).toBe(oldSaved.document.draftId);
    if (oldSaved.document.spec.kind !== "group-mean-comparison" || oldSaved.document.plotData.kind !== "group-mean-comparison") throw Error("comparison_figure_missing");
    expect(oldSaved.document.spec.sources.old.ref).toEqual(second.result.ref);
    expect(oldSaved.document.spec.sources.new).toEqual(saved.document.spec.sources.new);
    expect(oldSaved.document.plotData.rows.map(row => [row.label, row.old.rawValue, row.old.effectiveN, row.old.reason, row.new.rawValue, row.new.effectiveN, row.new.reason]))
      .toEqual([["总体", 21.75, 8, null, 21.75, 8, null], ["甲", 50, 1, null, 40, 2, null],
        ["丙", 12, 2, null, 12, 2, null], ["缺失分组", 30, 1, null, null, 0, "group_absent"],
        ["戊", 0, 3, null, 0, 3, null]]);
    expect((await k.figures("save", oldSaveInput, cap) as { document: FigureDocument }).document.draftId).toBe(oldSaved.document.draftId);
    await expect(k.figures("save", { ...oldSaveInput, replacementSide: "new" }, cap)).rejects.toThrow("idempotency_conflict");
    const oldReview = await k.figures("prepare", { figureId: oldSaved.document.figureId, draftId: oldSaved.document.draftId,
      previewHash: oldSaved.document.previewHash, requestId: "adopt-replaced-baseline", reason: "Select the second run as baseline" }, cap) as {
        review: { id: string; version: number; effectDraft: { previewHash: string; authorityCommandId: string } };
      };
    const oldEffect = oldReview.review.effectDraft;
    const oldReceipt = k.commitEffect(oldReview.review.id, oldReview.review.version, oldEffect.previewHash, oldEffect.authorityCommandId, cap);
    expect(oldReceipt.resultingObjects.find(item => item.kind === "artifact")?.id).toBe(figureRef.artifactId);
    expect(oldReceipt.resultingObjects.find(item => item.kind === "revision")?.id).not.toBe(figureRef.revisionId);
    const historical = await k.figures("read", figureRef, cap) as { document: FigureDocument };
    expect(historical.document).toEqual(saved.document);
  } finally {
    service.close();
    await fixture.close();
  }
}, 600_000);
