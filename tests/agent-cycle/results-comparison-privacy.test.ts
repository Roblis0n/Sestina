import { expect, it } from "vitest";
import {
  AnalysisJobService,
  LOCAL_ANALYSIS_PROVIDER,
  ToolBroker,
} from "@sestina/application";
import {
  AGENT_DEFAULT_BUDGET,
  WORKFLOW_TOOL_LIMITS,
} from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
} as const;

it("forgets a Results writer when a persisted comparison depends on another input", async () => {
  const records = [
    { subject: "a1", group: "A", value: 2 },
    { subject: "a2", group: "A", value: null },
    { subject: "b1", group: "B", value: 10 },
    { subject: "b1", group: "B", value: 10 },
  ];
  const f = await agentFixture(false, JSON.stringify(records), "dataset-a.json");
  const analysis = new AnalysisJobService(f.runs);
  try {
    const firstInput = f.scope.materials[0];
    if (!firstInput) throw Error("results_privacy_first_input_missing");

    const secondCandidate = await f.k.intakeMaterial(
      {
        requestId: "results-privacy-input-b",
        name: "dataset-b.json",
        mode: "text",
        text: JSON.stringify([
          ...records,
          { subject: "a3", group: "A", value: 8 },
        ]),
      },
      f.cap,
    );
    const secondReview = f.k.createReview("Register second synthetic input", f.cap);
    const secondAssessed = await f.k.skipAssessment(
      secondReview.id,
      secondReview.version,
      f.cap,
    );
    const secondPrepared = f.k.prepareEffect(
      secondAssessed.id,
      secondAssessed.version,
      {
        kind: "register_material",
        candidateId: secondCandidate.id,
        reason: "Register a separate synthetic dataset for comparison.",
      },
      f.cap,
    );
    const secondEffect = secondPrepared.effectDraft;
    if (!secondEffect?.authorityCommandId)
      throw Error("results_privacy_second_input_review_missing");
    f.k.commitEffect(
      secondPrepared.id,
      secondPrepared.version,
      secondEffect.previewHash,
      secondEffect.authorityCommandId,
      f.cap,
    );
    const secondArtifact = f.k.materials(f.cap).artifacts.find((artifact) =>
      artifact.revisions.some(
        (revision) => revision.managedMaterial?.candidateId === secondCandidate.id,
      ),
    );
    if (!secondArtifact) throw Error("results_privacy_second_input_registration_missing");

    const execute = async (
      artifactId: string,
      requestId: string,
    ) => {
      const artifact = f.k.materials(f.cap).artifacts.find((item) => item.id === artifactId);
      const revisionId = artifact?.activeRevisionId;
      if (!revisionId) throw Error("results_privacy_active_input_missing");
      const selected = f.k.readMaterialSource({ artifactId, revisionId }, f.cap);
      const fragmentId = selected.fragments[0]?.id;
      if (!fragmentId) throw Error("results_privacy_input_fragment_missing");
      const run = f.runs.create({
        requestId,
        projectSessionId: "results-comparison-privacy",
        goal: "Compute actual descriptive statistics for a synthetic dataset.",
        scope: {
          ...f.scope,
          materials: [{
            artifactId,
            revisionId,
            fragmentIds: selected.fragments.map((fragment) => fragment.id),
            contentHash: selected.material.parsed.digest,
            permissionVersion: selected.material.privacyVersion,
            outbound: true,
          }],
          provider: LOCAL_ANALYSIS_PROVIDER,
          toolLimits: WORKFLOW_TOOL_LIMITS,
          workflow: {
            schemaVersion: "1.0.0",
            kind: "analysis",
            revision: 1,
            config: {
              sourceKey: `${artifactId}:${revisionId}:${fragmentId}`,
              format: "json",
              method,
              backend: "trusted_statistics",
              dataDictionary: {
                subject: "Synthetic participant identifier",
                group: "Synthetic study group",
                value: "Observed score; unit not specified",
              },
            },
          },
        },
      });
      f.runs.approve(run.id, run.revision, "synthetic-user");
      analysis.start(run.id);
      expect((await analysis.wait(run.id)).run.status).toBe("completed");
      const source = f.k.resultsSources({}, f.cap).sources.find(
        (item) => item.ref.runId === run.id,
      );
      if (!source) throw Error("results_privacy_actual_output_missing");
      return source;
    };

    const first = await execute(firstInput.artifactId, "results-privacy-analysis-a");
    const second = await execute(
      secondArtifact.id,
      "results-privacy-analysis-b",
    );
    expect(second.ref.input.artifactId).not.toBe(first.ref.input.artifactId);

    const selected = f.k.resultsInput(
      {
        selectedSources: [first.ref],
        metrics: ["uniqueRows", "mean"],
        groups: ["A", "B"],
        writingGoal: "Describe the observed scores without causal claims.",
        confirmed: true,
      },
      f.cap,
    );
    const config = selected.workflow.config as {
      selectedSources: { sourceId: string }[];
      bindingCatalog: { id: string; metric: string; group: string | null }[];
    };
    const sourceId = config.selectedSources[0]?.sourceId;
    const mean = config.bindingCatalog.find(
      (binding) => binding.metric === "mean" && binding.group === null,
    );
    if (!sourceId || !mean) throw Error("results_privacy_binding_missing");

    const writer = f.runs.create({
      requestId: "results-comparison-privacy-writer",
      projectSessionId: "results-comparison-privacy",
      goal: "Write an editable Results section from the selected actual output.",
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
    f.runs.approve(writer.id, writer.revision, "synthetic-user");
    const broker = new ToolBroker(f.runs, f.runs.claim(writer.id, "coordinator"));
    let offset: number | null = 0;
    let pageNumber = 0;
    let projectionText = "";
    while (offset !== null) {
      const pageResult = await broker.call(
        `results-privacy-read-${pageNumber}`,
        "read_result",
        { sourceId, offset, limit: 256 },
      );
      const page = JSON.parse(pageResult.text) as {
        sourceId: string;
        offset: number;
        text: string;
        nextOffset: number | null;
      };
      expect(page.sourceId).toBe(sourceId);
      expect(page.offset).toBe(offset);
      projectionText += page.text;
      offset = page.nextOffset;
      pageNumber++;
      if (pageNumber > 20) throw Error("results_privacy_projection_page_limit");
    }
    expect(JSON.parse(projectionText)).toMatchObject({ sourceId, ref: first.ref });
    const draftOutput = {
      schemaVersion: "1.0.0",
      kind: "results_draft",
      workflowRevision: 1,
      blocks: [
        {
          id: "observe",
          kind: "observation",
          text: `The overall mean was {{result:${mean.id}}}.`,
          sourceIds: [sourceId],
        },
        {
          id: "interpret",
          kind: "interpretation",
          text: "This is a description of records in the selected execution.",
          sourceIds: [sourceId],
        },
        {
          id: "limit",
          kind: "limitations",
          text: "Descriptive statistics do not establish causation.",
          sourceIds: [sourceId],
        },
      ],
    };
    const saved = await broker.call("results-privacy-save", "save_candidate", {
      name: "results-draft.json",
      text: JSON.stringify(draftOutput),
      rootHandle: writer.scope.candidateRootHandle,
      sources: [],
    });
    const candidateId = (JSON.parse(saved.text) as { candidateId: string }).candidateId;
    const initial = f.k.resultsRead({ runId: writer.id, candidateId }, f.cap);
    const draft = await f.k.saveResults(
      {
        runId: writer.id,
        candidateId,
        requestId: "results-comparison-privacy-save",
        expectedDraftId: null,
        edits: initial.blocks.map((block) => ({ blockId: block.id, text: block.text })),
        updateBlockIds: [],
      },
      f.cap,
    );
    const review = await f.k.prepareResults(
      {
        runId: writer.id,
        candidateId,
        requestId: "results-comparison-privacy-adopt",
        expectedDraftId: draft.draftId,
        target: null,
        reason: "Adopt the reviewed Results draft from the first actual execution.",
        updateBlockIds: [],
      },
      f.cap,
    );
    const effect = review.effectDraft;
    if (!effect?.authorityCommandId)
      throw Error("results_privacy_adoption_review_missing");
    f.k.commitEffect(
      review.id,
      review.version,
      effect.previewHash,
      effect.authorityCommandId,
      f.cap,
    );
    const managed = f.k.materials(f.cap).artifacts.flatMap((artifact) =>
      artifact.revisions
        .filter((revision) => revision.managedMaterial?.results?.draftCandidateId === draft.draftId)
        .map((revision) => ({ artifact, revision })),
    )[0];
    if (!managed) throw Error("results_privacy_adopted_material_missing");

    const comparison = f.k.compareResults(
      {
        artifactId: managed.artifact.id,
        revisionId: managed.revision.id,
        newSourceRef: second.ref,
      },
      f.cap,
    );
    expect(comparison.comparison.tableStatus).toBe("mapping_uncertain");
    expect(comparison.comparison.impacts.every((impact) => impact.status === "mapping_uncertain")).toBe(true);
    const comparisonRecord = f.runs.repository.record(
      writer.id,
      "message",
      `results-comparison:${comparison.comparison.comparisonId}`,
    );
    if (comparisonRecord?.kind !== "message")
      throw Error("results_privacy_comparison_record_missing");
    expect(comparisonRecord.payload.sourceRefs).toEqual([]);
    const comparisonBody = comparisonRecord.payload.body;
    if (typeof comparisonBody !== "string")
      throw Error("results_privacy_comparison_body_missing");
    expect(JSON.parse(comparisonBody)).toMatchObject({
      newSourceRef: { input: { artifactId: second.ref.input.artifactId } },
    });

    const forgottenArtifact = f.k.materials(f.cap).artifacts.find(
      (artifact) => artifact.id === second.ref.input.artifactId,
    );
    if (!forgottenArtifact) throw Error("results_privacy_second_artifact_missing");
    const forget = (artifactId: string, commandId: string, reason: string) => {
      const preview = f.k.previewForgetMaterial(artifactId, f.cap);
      f.k.forgetMaterial(
        commandId,
        preview.projectRevision,
        { artifactId, expectedVersion: preview.artifact.version, reason },
        f.cap,
      );
    };
    forget(
      forgottenArtifact.id,
      "forget-results-comparison-only-input",
      "Forget the input retained by a Results comparison.",
    );

    expect(f.runs.read(writer.id)).toMatchObject({ forgotten: true, status: "cancelled" });
    expect(f.runs.read(writer.id).scope.workflow).toBeUndefined();
    const redactedComparison = f.runs.repository.record(
      writer.id,
      "message",
      `results-comparison:${comparison.comparison.comparisonId}`,
    );
    expect(redactedComparison).toMatchObject({
      kind: "message",
      payload: { body: "[forgotten research context]", sourceRefs: [] },
    });
    expect(() => f.k.resultsRead({ runId: writer.id, candidateId }, f.cap)).toThrow();

    expect(f.runs.read(writer.id).forgotten).toBe(true);
    forget(
      first.ref.input.artifactId,
      "forget-results-original-input-after-comparison",
      "Forget the original input after the comparison input was already forgotten.",
    );
  } finally {
    await analysis.quiesce();
    await f.close();
  }
});
