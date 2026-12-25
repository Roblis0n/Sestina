import { expect, it } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER, ToolBroker } from "@sestina/application";
import { AGENT_DEFAULT_BUDGET, WORKFLOW_TOOL_LIMITS, openResearchDeliberationKernel, KernelManuscripts } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

const baseMethod = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
} as const;

it("rejects persisted Results comparison in a read-only project before reading input", async () => {
  const f = await agentFixture();
  const readOnly = await openResearchDeliberationKernel(f.root, { ...f.options, readOnly: true });
  try {
    expect(() => readOnly.compareResults({}, f.cap)).toThrow("authority_required");
  } finally {
    readOnly.close();
    await f.close();
  }
});

it("adopts a Results draft, compares a second real execution and updates only a coherent table block", async () => {
  const records = [
    { subject: "a1", group: "A", value: 2 },
    { subject: "a2", group: "A", value: null },
    { subject: "b1", group: "B", value: 10 },
    { subject: "b1", group: "B", value: 10 },
  ];
  const f = await agentFixture(false, JSON.stringify(records), "dataset.json");
  const service = new AnalysisJobService(f.runs);
  try {
    const input = f.scope.materials[0];
    const fragment = input?.fragmentIds[0];
    if (!input || !fragment) throw Error("results_fixture_input_missing");
    const execute = async (requestId: string, duplicates: "subject_group_value_keep_first" | "keep_all") => {
      const artifact = f.k.materials(f.cap).artifacts.find((item) => item.id === input.artifactId);
      const revisionId = artifact?.activeRevisionId;
      if (!revisionId) throw Error("results_fixture_active_input_missing");
      const selectedInput = f.k.readMaterialSource({ artifactId: input.artifactId, revisionId }, f.cap);
      const fragmentId = selectedInput.fragments[0]?.id;
      if (!fragmentId) throw Error("results_fixture_active_fragment_missing");
      const method = { ...baseMethod, duplicates };
      const scope = {
        ...f.scope,
        materials: [{
          artifactId: input.artifactId,
          revisionId,
          fragmentIds: selectedInput.fragments.map((item) => item.id),
          contentHash: selectedInput.material.parsed.digest,
          permissionVersion: selectedInput.material.privacyVersion,
          outbound: true,
        }],
        provider: LOCAL_ANALYSIS_PROVIDER,
        toolLimits: WORKFLOW_TOOL_LIMITS,
        workflow: {
          schemaVersion: "1.0.0",
          kind: "analysis",
          revision: 1,
          config: {
            sourceKey: `${input.artifactId}:${revisionId}:${fragmentId}`,
            format: "json",
            method,
            backend: "trusted_statistics",
            dataDictionary: { subject: "Synthetic identifier", group: "Synthetic group", value: "Observed score; unit unknown" },
          },
        },
      } as const;
      const run = f.runs.create({ requestId, projectSessionId: "results-cycle", goal: "Compute approved descriptive statistics for a synthetic dataset.", scope });
      f.runs.approve(run.id, run.revision, "synthetic-user");
      service.start(run.id);
      expect((await service.wait(run.id)).run.status).toBe("completed");
      const source = f.k.resultsSources({}, f.cap).sources.find((item) => item.ref.runId === run.id);
      if (!source) throw Error("results_actual_execution_not_selectable");
      return source;
    };
    const first = await execute("results-cycle-first", "subject_group_value_keep_first");
    const firstAvailable = f.k.resultsSources({}, f.cap).sources;
    expect(firstAvailable.some((source) => source.ref.runId === f.run.id)).toBe(false);
    const forgedRef = { ...first.ref, runId: f.run.id };
    expect(() => f.k.resultsInput({
      selectedSources: [forgedRef],
      metrics: ["mean"],
      groups: ["A", "B"],
      writingGoal: "Describe only a verified execution.",
      confirmed: true,
    }, f.cap)).toThrow();
    const selected = f.k.resultsInput({
      selectedSources: [first.ref],
      metrics: ["inputRows", "uniqueRows", "duplicateRows", "missingValueRows", "nonmissingRows", "sum", "mean"],
      groups: ["A", "B"],
      writingGoal: "Describe the observed scores without causal or population claims.",
      confirmed: true,
    }, f.cap);
    const config = selected.workflow.config as { selectedSources: { sourceId: string }[]; bindingCatalog: { id: string; metric: string; group: string | null }[] };
    const sourceId = config.selectedSources[0]?.sourceId;
    const mean = config.bindingCatalog.find((binding) => binding.metric === "mean" && binding.group === null);
    if (!sourceId || !mean) throw Error("results_selected_binding_missing");
    const run = f.runs.create({
      requestId: "results-cycle-writing-run",
      projectSessionId: "results-cycle",
      goal: "Write a structured, editable Results section from one selected actual output.",
      scope: {
        ...f.scope,
        materials: [],
        tools: ["read_result", "save_candidate"],
        toolLimits: WORKFLOW_TOOL_LIMITS,
        provider: LOCAL_ANALYSIS_PROVIDER,
        budget: { ...AGENT_DEFAULT_BUDGET },
        workflow: selected.workflow,
      },
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const fence = f.runs.claim(run.id, "coordinator"), broker = new ToolBroker(f.runs, fence);
    let offset: number | null = 0;
    let index = 0;
    while (offset !== null) {
      const page = await broker.call(`read-result-${index}`, "read_result", { sourceId, offset, limit: 512 });
      const parsed: unknown = JSON.parse(page.text);
      if (!parsed || typeof parsed !== "object" || !("nextOffset" in parsed))
        throw Error("results_projection_page_invalid");
      const nextOffset = parsed.nextOffset;
      index++;
      if (nextOffset !== null && typeof nextOffset !== "number")
        throw Error("results_projection_page_invalid");
      offset = nextOffset;
      if (index > 20) throw Error("results_projection_page_limit");
    }
    const candidateOutput = {
      schemaVersion: "1.0.0",
      kind: "results_draft",
      workflowRevision: 1,
      blocks: [
        { id: "observe", kind: "observation", text: `The overall mean was {{result:${mean.id}}}.`, sourceIds: [sourceId] },
        { id: "interpret", kind: "interpretation", text: "This pattern describes only the records included in this execution.", sourceIds: [sourceId] },
        { id: "limit", kind: "limitations", text: "Descriptive statistics do not establish causation or population representativeness.", sourceIds: [sourceId] },
      ],
    };
    const saveTool = await broker.call("save-results-candidate", "save_candidate", {
      name: "results-draft.json",
      text: JSON.stringify(candidateOutput),
      rootHandle: run.scope.candidateRootHandle,
      sources: [],
    });
    const candidateId = (JSON.parse(saveTool.text) as { candidateId: string }).candidateId;
    const initial = f.k.resultsRead({ runId: run.id, candidateId }, f.cap);
    const firstSaveInput = {
      runId: run.id,
      candidateId,
      requestId: "results-cycle-save-initial",
      expectedDraftId: null,
      edits: initial.blocks.map((block) => ({ blockId: block.id, text: block.text })),
      updateBlockIds: [],
    };
    const firstDraft = await f.k.saveResults(firstSaveInput, f.cap);
    expect((await f.k.saveResults(firstSaveInput, f.cap)).draftId).toBe(firstDraft.draftId);
    const firstReviewInput = {
      runId: run.id,
      candidateId,
      requestId: "results-cycle-adopt-first",
      expectedDraftId: firstDraft.draftId,
      target: null,
      reason: "Adopt the reviewed Results draft from the first actual analysis.",
      updateBlockIds: [],
    };
    const firstReview = await f.k.prepareResults(firstReviewInput, f.cap);
    expect((await f.k.prepareResults(firstReviewInput, f.cap)).id).toBe(firstReview.id);
    const initialEffect = firstReview.effectDraft;
    if (!initialEffect?.authorityCommandId) throw Error("results_initial_review_effect_missing");
    const firstReceipt = f.k.commitEffect(firstReview.id, firstReview.version, initialEffect.previewHash, initialEffect.authorityCommandId, f.cap);
    expect(firstReceipt).toBeTruthy();
    expect((await f.k.prepareResults(firstReviewInput, f.cap)).id).toBe(firstReview.id);
    const managed = f.k.materials(f.cap).artifacts.flatMap((artifact) => artifact.revisions
      .filter((revision) => revision.managedMaterial?.results?.draftCandidateId === firstDraft.draftId)
      .map((revision) => ({ artifact, revision })))[0];
    if (!managed) throw Error("results_first_adoption_missing");
    expect(managed.revision.managedMaterial?.results?.sourceRefs).toContainEqual(first.ref);
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const readHistoricalResults = (requestId: string) => manuscripts.create({ requestId, title: "Frozen Results reader", language: "en",
      selected: { briefVersionId: null, design: null, literature: null,
        results: { artifactId: managed.artifact.id, revisionId: managed.revision.id }, reproductionReportId: null } });
    const frozenFirst = await readHistoricalResults("historical-results-first");
    expect(frozenFirst.manuscript.sections.find(section => section.kind === "results")?.blocks.map(block => block.text)).toEqual(firstDraft.blocks.map(block => block.text));
    const manuscriptReview = await f.k.manuscriptPrepareAdoption({ manuscriptId: frozenFirst.manuscript.manuscriptId, draftId: frozenFirst.manuscript.draftId,
      previewHash: frozenFirst.previewHash, requestId: "historical-results-manuscript-review", target: null, reason: "Review the manuscript's exact executed Results lineage" }, f.cap);
    expect(manuscriptReview.review.effectDraft?.payload).toMatchObject({ kind: "register_material", artifactKind: "manuscript" });

    const revisedInput = await f.k.intakeMaterial({
      requestId: "results-cycle-input-revision",
      name: "dataset.json",
      mode: "text",
      text: JSON.stringify([
        ...records,
        { subject: "a3", group: "A", value: 8 },
      ]),
    }, f.cap);
    const inputReview = f.k.createReview("Approve synthetic input revision", f.cap);
    const assessedInputReview = await f.k.skipAssessment(inputReview.id, inputReview.version, f.cap);
    const preparedInputReview = f.k.prepareEffect(assessedInputReview.id, assessedInputReview.version, {
      kind: "append_revision",
      candidateId: revisedInput.id,
      artifactId: input.artifactId,
      expectedCurrentRevision: input.revisionId,
      reason: "Change the synthetic dataset before the second actual analysis.",
    }, f.cap);
    const inputEffect = preparedInputReview.effectDraft;
    if (!inputEffect?.authorityCommandId) throw Error("results_input_revision_review_missing");
    f.k.commitEffect(preparedInputReview.id, preparedInputReview.version, inputEffect.previewHash, inputEffect.authorityCommandId, f.cap);
    const needsResult = f.k.resultsRead({ runId: run.id, candidateId }, f.cap).sourceStates.find((item) => item.sourceId === first.sourceId);
    expect(needsResult?.status).toBe("needs_new_result");
    expect(needsResult?.availableSourceIds).toEqual([]);
    const second = await execute("results-cycle-second", "keep_all");

    const compare = f.k.compareResults({ artifactId: managed.artifact.id, revisionId: managed.revision.id, newSourceRef: second.ref }, f.cap);
    expect(compare.comparison.oldSource.sourceId).toBe(first.sourceId);
    expect(compare.comparison.newSource.sourceId).toBe(second.sourceId);
    expect(compare.comparison.conditionDiffs.find((item) => item.field === "duplicateRule")?.status).toBe("changed");
    expect(compare.comparison.coherentBlockIds).toEqual(["results-table"]);
    const sourceState = f.k.resultsRead({ runId: run.id, candidateId }, f.cap).sourceStates.find((item) => item.sourceId === first.sourceId);
    expect(sourceState?.status).toBe("new_result_available");
    expect(sourceState?.availableSourceIds).toContain(second.sourceId);

    const latest = f.k.resultsRead({ runId: run.id, candidateId }, f.cap);
    await expect(f.k.saveResults({
      runId: run.id,
      candidateId,
      requestId: "results-cycle-invalid-metric-scope",
      expectedDraftId: latest.draftId,
      comparisonId: compare.comparison.comparisonId,
      updateBlockIds: ["results-table:mean"],
      edits: latest.blocks.map((block) => ({ blockId: block.id, text: block.text })),
    }, f.cap)).rejects.toThrow();
    expect(f.k.resultsRead({ runId: run.id, candidateId }, f.cap).draftId).toBe(latest.draftId);
    const editedInterpretation = "I reviewed this explanation and retained it as a limited description of these records.";
    const updateInput = {
      runId: run.id,
      candidateId,
      requestId: "results-cycle-update-table",
      expectedDraftId: latest.draftId,
      comparisonId: compare.comparison.comparisonId,
      updateBlockIds: ["results-table"],
      edits: latest.blocks.map((block) => ({ blockId: block.id, text: block.id === "interpret" ? editedInterpretation : block.text })),
    };
    const updated = await f.k.saveResults(updateInput, f.cap);
    const historicalAgain = await readHistoricalResults("historical-results-after-update");
    expect(historicalAgain.manuscript.sections.find(section => section.kind === "results")?.blocks.map(block => block.text)).toEqual(frozenFirst.manuscript.sections.find(section => section.kind === "results")?.blocks.map(block => block.text));
    expect((await f.k.saveResults(updateInput, f.cap)).draftId).toBe(updated.draftId);
    const updatedView = f.k.resultsRead({ runId: run.id, candidateId }, f.cap);
    expect(updatedView.blocks.find((block) => block.kind === "table")?.sourceIds).toEqual([second.sourceId]);
    expect(updatedView.blocks.find((block) => block.id === "interpret")).toMatchObject({ text: editedInterpretation, updateStatus: "review_required" });
    expect(updatedView.blocks.find((block) => block.id === "observe")?.sourceIds).toEqual([first.sourceId]);
    expect(updatedView.markdown).toContain("Run " + first.ref.runId);
    expect(updatedView.markdown).toContain("Run " + second.ref.runId);
    const generatedTable = updatedView.blocks.find((block) => block.id === "results-table");
    if (!generatedTable) throw Error("results_updated_table_missing");
    const manualTable = generatedTable.text.replace(
      /(\| Overall \/ 总体 \| )([^|]+)/,
      "$1 99",
    );
    expect(manualTable).not.toBe(generatedTable.text);
    const manualSave = await f.k.saveResults({
      runId: run.id,
      candidateId,
      requestId: "results-cycle-manual-table-edit",
      expectedDraftId: updated.draftId,
      comparisonId: compare.comparison.comparisonId,
      updateBlockIds: ["results-table"],
      edits: updatedView.blocks.map((block) => ({
        blockId: block.id,
        text: block.id === "results-table" ? manualTable : block.text,
      })),
    }, f.cap);
    const manualView = f.k.resultsRead({ runId: run.id, candidateId }, f.cap);
    expect(manualView.draftId).toBe(manualSave.draftId);
    expect(manualView.comparison?.comparisonId).toBe(compare.comparison.comparisonId);
    expect(manualView.updateBlockIds).toEqual(["results-table"]);
    expect(manualView.comparisonTarget).toEqual({ artifactId: managed.artifact.id, revisionId: managed.revision.id });
    expect(manualView.baselineMarkdown).toBe(
      f.k.exportMaterial({ artifactId: managed.artifact.id, revisionId: managed.revision.id, part: "original" }, f.cap).bytes.toString("utf8"),
    );
    expect(manualView.blocks.find((block) => block.id === "results-table")).toMatchObject({
      text: manualTable,
      bindingStatus: "needs_calibration",
      updateStatus: "review_required",
    });
    expect(manualView.markdown).toContain("99");
    await expect(f.k.prepareResults({
      runId: run.id,
      candidateId,
      requestId: "results-cycle-reopen-reject-unbound-review",
      expectedDraftId: manualSave.draftId,
      target: null,
      reason: "A reopened comparison must retain its exact adopted target and selection.",
    }, f.cap)).rejects.toThrow();
    await expect(f.k.prepareResults({
      runId: run.id,
      candidateId,
      requestId: "results-cycle-stale-review",
      expectedDraftId: latest.draftId,
      target: { artifactId: managed.artifact.id, revisionId: managed.revision.id },
      reason: "Must reject an outdated draft preview.",
      comparisonId: compare.comparison.comparisonId,
      updateBlockIds: ["results-table"],
    }, f.cap)).rejects.toThrow();

    const staleReview = await f.k.prepareResults({
      runId: run.id,
      candidateId,
      requestId: "results-cycle-stale-after-prepare",
      expectedDraftId: manualSave.draftId,
      target: { artifactId: managed.artifact.id, revisionId: managed.revision.id },
      reason: "Update the complete Results table using the explicitly selected second execution.",
      comparisonId: compare.comparison.comparisonId,
      updateBlockIds: ["results-table"],
    }, f.cap);
    const staleEffect = staleReview.effectDraft;
    if (!staleEffect?.authorityCommandId) throw Error("results_stale_review_effect_missing");
    const staleAuthorityCommandId = staleEffect.authorityCommandId,
      stalePreviewHash = staleEffect.previewHash;
    const changedAfterPrepare = await f.k.saveResults({
      runId: run.id,
      candidateId,
      requestId: "results-cycle-edit-after-prepare",
      expectedDraftId: manualSave.draftId,
      comparisonId: compare.comparison.comparisonId,
      updateBlockIds: ["results-table"],
      edits: manualView.blocks.map((block) => ({ blockId: block.id, text: block.id === "interpret" ? `${editedInterpretation} This wording was revised after the preview.` : block.text })),
    }, f.cap);
    expect(() => f.k.commitEffect(staleReview.id, staleReview.version, stalePreviewHash, staleAuthorityCommandId, f.cap)).toThrow();
    expect(f.k.materials(f.cap).artifacts.find((artifact) => artifact.id === managed.artifact.id)?.activeRevisionId).toBe(managed.revision.id);

    const current = f.k.resultsRead({ runId: run.id, candidateId }, f.cap);
    expect(current.draftId).toBe(changedAfterPrepare.draftId);
    const updateReview = await f.k.prepareResults({
      runId: run.id,
      candidateId,
      requestId: "results-cycle-adopt-update",
      expectedDraftId: changedAfterPrepare.draftId,
      target: { artifactId: managed.artifact.id, revisionId: managed.revision.id },
      reason: "Update the complete Results table using the explicitly selected second execution.",
      comparisonId: compare.comparison.comparisonId,
      updateBlockIds: ["results-table"],
    }, f.cap);
    const updateEffect = updateReview.effectDraft;
    if (!updateEffect?.authorityCommandId) throw Error("results_update_review_effect_missing");
    f.k.commitEffect(updateReview.id, updateReview.version, updateEffect.previewHash, updateEffect.authorityCommandId, f.cap);
    const reopened = f.k.materials(f.cap).artifacts.find((artifact) => artifact.id === managed.artifact.id);
    if (!reopened?.activeRevisionId) throw Error("results_updated_revision_missing");
    const currentRevision = reopened.revisions.find((revision) => revision.id === reopened.activeRevisionId);
    if (!currentRevision) throw Error("results_active_revision_missing");
    const finalText = f.k.exportMaterial({ artifactId: reopened.id, revisionId: currentRevision.id, part: "original" }, f.cap).bytes.toString("utf8");
    expect(finalText).toContain(`${editedInterpretation} This wording was revised after the preview.`);
    expect(finalText).toContain(`Run ${second.ref.runId}`);
    expect(finalText).toContain(`Run ${first.ref.runId}`);
    expect(reopened.revisions).toHaveLength(2);
    expect(f.k.materials(f.cap).artifacts.find((artifact) => artifact.id === managed.artifact.id)?.activeRevisionId).toBe(currentRevision.id);
    const manuscriptChanges = manuscripts.checkUpdates({ manuscriptId: frozenFirst.manuscript.manuscriptId, draftId: frozenFirst.manuscript.draftId });
    const manuscriptTable = frozenFirst.manuscript.sections.flatMap(section => section.blocks).find(block => block.kind === "table");
    if (!manuscriptTable) throw Error("manuscript_frozen_table_missing");
    const updatedManuscript = await manuscripts.update({ manuscriptId: frozenFirst.manuscript.manuscriptId, draftId: frozenFirst.manuscript.draftId,
      requestId: "manuscript-only-table-update", previewHash: manuscriptChanges.previewHash, blockIds: [manuscriptTable.id],
      sourceChoices: [{ kind: "results", artifactId: managed.artifact.id, revisionId: currentRevision.id }] });
    const updatedManuscriptTable = updatedManuscript.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === manuscriptTable.id);
    if (!updatedManuscriptTable) throw Error("manuscript_updated_table_missing");
    // This adopted upstream revision still contains the deliberate manual 99.
    // It may enter Review with the user's unresolved edit, but the warning and
    // original numeric provenance must remain visible before and after adoption.
    expect(updatedManuscriptTable.bindingStatus).toBe("needs_calibration");
    expect(updatedManuscriptTable.resultRefs).toEqual([second.ref]);
    const updatedPreparation = manuscripts.prepare({ manuscriptId: updatedManuscript.manuscript.manuscriptId, draftId: updatedManuscript.manuscript.draftId });
    expect(updatedPreparation.markdown).toContain("数值或来源语境待校准");
    expect(updatedPreparation.markdown).toContain("99");
    const manuscriptCalibrationReview = await f.k.manuscriptPrepareAdoption({ manuscriptId: updatedManuscript.manuscript.manuscriptId,
      draftId: updatedManuscript.manuscript.draftId, previewHash: updatedManuscript.previewHash, requestId: "manuscript-calibration-review",
      target: null, reason: "Review the retained author edit and its unresolved calibration status." }, f.cap);
    expect(manuscriptCalibrationReview.markdown).toContain("数值或来源语境待校准");
    const manuscriptCalibrationEffect = manuscriptCalibrationReview.review.effectDraft;
    if (!manuscriptCalibrationEffect?.authorityCommandId || !manuscriptCalibrationEffect.payload || typeof manuscriptCalibrationEffect.payload !== "object" || !("candidateId" in manuscriptCalibrationEffect.payload)) throw Error("manuscript_calibration_review_missing");
    const materialId = manuscriptCalibrationEffect.payload.candidateId;
    if (typeof materialId !== "string") throw Error("manuscript_calibration_material_missing");
    const reviewMaterial = manuscripts.materials.candidate(materialId);
    expect(manuscripts.materials.blob(reviewMaterial.material.parsed.digest, reviewMaterial.material.parsed.bytes).toString("utf8")).toContain("数值或来源语境待校准");
    expect(manuscripts.read({ manuscriptId: updatedManuscript.manuscript.manuscriptId, draftId: updatedManuscript.manuscript.draftId }).adoption).toBeNull();
    const manuscriptReceipt = f.k.commitEffect(manuscriptCalibrationReview.review.id, manuscriptCalibrationReview.review.version,
      manuscriptCalibrationEffect.previewHash, manuscriptCalibrationEffect.authorityCommandId, f.cap);
    const adoptedManuscript = manuscripts.read({ manuscriptId: updatedManuscript.manuscript.manuscriptId, draftId: updatedManuscript.manuscript.draftId });
    expect(adoptedManuscript.adoption?.receiptId).toBe(manuscriptReceipt.id);
    expect(adoptedManuscript.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === manuscriptTable.id)).toMatchObject({ bindingStatus: "needs_calibration", resultRefs: [second.ref] });
    expect(updatedManuscript.manuscript.sections.flatMap(section => section.blocks).find(block => block.sourceBlockId === "observe")?.resultRefs).toEqual([first.ref]);
    const canonicalManuscript = await readHistoricalResults("manuscript-calibration-canonical-source");
    const canonicalTable = canonicalManuscript.manuscript.sections.flatMap(section => section.blocks).find(block => block.kind === "table");
    if (!canonicalTable) throw Error("manuscript_canonical_table_missing");
    const manualManuscript = await manuscripts.save({ manuscriptId: canonicalManuscript.manuscript.manuscriptId, draftId: canonicalManuscript.manuscript.draftId,
      requestId: "manuscript-manual-bound-number", edits: [{ blockId: canonicalTable.id, text: `${canonicalTable.text}\nAuthor numeric replacement: 99` }] });
    expect(manualManuscript.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === canonicalTable.id)?.bindingStatus).toBe("needs_calibration");
    const manualPreparation = manuscripts.prepare({ manuscriptId: manualManuscript.manuscript.manuscriptId, draftId: manualManuscript.manuscript.draftId });
    expect(manualPreparation.markdown).toContain("数值或来源语境待校准");
    expect(manualPreparation.document.sections.flatMap(section => section.blocks).find(block => block.id === canonicalTable.id)).toMatchObject({ bindingStatus: "needs_calibration", resultRefs: [first.ref] });
    const calibrated = await manuscripts.save({ manuscriptId: manualManuscript.manuscript.manuscriptId, draftId: manualManuscript.manuscript.draftId,
      requestId: "manuscript-restore-canonical-binding", edits: [{ blockId: canonicalTable.id, text: canonicalTable.text }] });
    expect(calibrated.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === canonicalTable.id)?.bindingStatus).toBe("verified");
    expect(() => manuscripts.prepare({ manuscriptId: calibrated.manuscript.manuscriptId, draftId: calibrated.manuscript.draftId })).not.toThrow();
  } finally {
    await service.quiesce();
    await f.close();
  }
});
