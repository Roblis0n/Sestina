import { expect, it } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER, ToolBroker } from "@sestina/application";
import { AGENT_DEFAULT_BUDGET, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { decodeWorkflowResults } from "../../apps/research-room/client/src/api/workflow-dto.js";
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

it("reads only a selected historical projection and requires complete Kernel-verified pages before saving", async () => {
  const records = [
    { subject: "a1", group: "A", value: 2 },
    { subject: "a2", group: "A", value: null },
    { subject: "b1", group: "B", value: 10 },
    { subject: "b1", group: "B", value: 10 },
  ];
  const f = await agentFixture(false, JSON.stringify(records), "dataset.json");
  const analysis = new AnalysisJobService(f.runs);
  try {
    const material = f.scope.materials[0];
    const fragment = material?.fragmentIds[0];
    if (!material || !fragment) throw Error("analysis_fixture_material_missing");
    const analysisScope = {
      ...f.scope,
      provider: LOCAL_ANALYSIS_PROVIDER,
      toolLimits: WORKFLOW_TOOL_LIMITS,
      workflow: {
        schemaVersion: "1.0.0",
        kind: "analysis",
        revision: 1,
        config: {
          sourceKey: `${material.artifactId}:${material.revisionId}:${fragment}`,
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
    } as const;
    const analysisRun = f.runs.create({
      requestId: "results-source-analysis",
      projectSessionId: "results-session",
      goal: "Compute descriptive statistics from the selected synthetic dataset",
      scope: analysisScope,
    });
    f.runs.approve(analysisRun.id, analysisRun.revision, "synthetic-user");
    const normalFinish = f.runs.finish.bind(f.runs);
    f.runs.finish = (fence, errorCode) =>
      normalFinish(fence, errorCode ?? "synthetic_parent_failure");
    analysis.start(analysisRun.id);
    expect((await analysis.wait(analysisRun.id)).run.status).toBe("paused");
    f.runs.finish = normalFinish;
    const execution = f.runs.details(analysisRun.id).records.find(
      (record) =>
        record.kind === "attempt" &&
        (record.payload.input as { name?: string } | null)?.name === "analysis_job",
    );
    if (!execution) throw Error("results_settled_execution_missing");
    expect(execution.payload.state).toBe("settled");
    const observation = execution.payload.result as {
      manifest?: { status?: string };
      outcome?: { status?: string };
    } | null;
    expect(observation?.manifest?.status).toBe("completed");
    expect(observation?.outcome?.status).toBe("completed");

    const available = f.k.resultsSources({}, f.cap).sources;
    const source = available.find((candidate) => candidate.ref.runId === analysisRun.id);
    if (!source) {
      const details = f.runs.details(analysisRun.id);
      throw Error(JSON.stringify({
        executed_statistics_source_missing: true,
        status: details.run.status,
        records: details.records
          .filter((record) => record.kind === "attempt" || record.kind === "candidate")
          .map((record) => {
            if (record.kind === "candidate") return { kind: record.kind, name: record.payload.name, status: record.payload.status };
            const result = record.payload.result as { manifest?: { status?: unknown; exitCode?: unknown; identity?: { backend?: unknown } }; outcome?: { status?: unknown } } | null;
            return { kind: record.kind, state: record.payload.state, errorCode: record.payload.errorCode, tool: (record.payload.input as { name?: unknown } | null)?.name, manifestStatus: result?.manifest?.status, exitCode: result?.manifest?.exitCode, backend: result?.manifest?.identity?.backend, outcomeStatus: result?.outcome?.status };
          }),
        available: available.map((entry) => entry.ref.runId),
      }));
    }
    expect(source.status).toBe("completed");
    expect(source.coverage).toEqual({ inputRows: records.length, processedRows: records.length, unprocessedRows: 0 });
    expect(source.notes.join("\n")).toContain("status=paused");
    expect(source.notes.join("\n")).toContain("lastError=synthetic_parent_failure");
    expect(source.notes.join("\n")).toContain("Other parent Run work is not proven complete");
    expect(() => f.k.resultsInput({
      selectedSources: [{ ...source.ref, jobAttemptId: "unsettled-attempt" }],
      metrics: ["mean"],
      groups: [],
      writingGoal: "Use only a settled verified execution.",
      confirmed: true,
    }, f.cap)).toThrow();
    const selected = f.k.resultsInput(
      {
        selectedSources: [source.ref],
        metrics: ["uniqueRows", "mean"],
        groups: ["A", "B"],
        writingGoal: "Describe the observed scores in these records.",
        confirmed: true,
      },
      f.cap,
    );
    const config = selected.workflow.config as {
      selectedSources: { sourceId: string }[];
      bindingCatalog: { id: string; metric: string; group: string | null }[];
    };
    const sourceId = config.selectedSources[0]?.sourceId;
    const mean = config.bindingCatalog.find((binding) => binding.metric === "mean" && binding.group === null);
    if (!sourceId || !mean) throw Error("results_binding_missing");

    const run = f.runs.create({
      requestId: "results-draft-run",
      projectSessionId: "results-session",
      goal: "Write an editable results section from the selected analysis output.",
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
    await expect(
      broker.call("unselected-result", "read_result", {
        sourceId: "0".repeat(64),
        offset: 0,
        limit: 64,
      }),
    ).rejects.toThrow("permission_denied");

    const draft = {
      schemaVersion: "1.0.0",
      kind: "results_draft",
      workflowRevision: 1,
      blocks: [
        { id: "observe", kind: "observation", text: `The mean was {{result:${mean.id}}}.`, sourceIds: [sourceId] },
        { id: "interpret", kind: "interpretation", text: "This describes the records included in this execution.", sourceIds: [sourceId] },
        { id: "limit", kind: "limitations", text: "The descriptive output does not establish causation or population representativeness.", sourceIds: [sourceId] },
      ],
    };
    const save = {
      name: "results-draft.json",
      text: JSON.stringify(draft),
      rootHandle: run.scope.candidateRootHandle,
      opinion: null,
    };
    expect(() => f.runs.candidate(fence, "candidate-before-result-read", save, [])).toThrow("source_not_fully_read");
    expect(() => f.runs.candidate(fence, "candidate-result-source-misuse", save, [source.ref])).toThrow("permission_denied");

    let nextOffset: number | null = 0, pageNumber = 0, assembled = "";
    while (nextOffset !== null) {
      const offset = nextOffset;
      const result = await broker.call(`result-page-${pageNumber}`, "read_result", { sourceId, offset, limit: 256 });
      const page = JSON.parse(result.text) as { sourceId: string; offset: number; text: string; nextOffset: number | null };
      expect(page.sourceId).toBe(sourceId);
      expect(page.offset).toBe(offset);
      assembled += page.text;
      pageNumber++;
      nextOffset = page.nextOffset;
      if (pageNumber > 20) throw Error("result_projection_page_limit_exceeded");
    }
    expect(JSON.parse(assembled)).toMatchObject({ sourceId, ref: source.ref, status: "completed" });
    const saved = await broker.call("save-results-draft", "save_candidate", {
      name: save.name,
      text: save.text,
      rootHandle: save.rootHandle,
      sources: [],
    });
    const candidateId = (JSON.parse(saved.text) as { candidateId: string }).candidateId;
    expect(f.k.resultsRead({ runId: run.id, candidateId }, f.cap).sources[0]?.sourceId).toBe(sourceId);
    expect(f.k.resultsRead({ runId: run.id, candidateId }, f.cap).blocks.find((block) => block.id === "observe")?.text).toContain("The mean was ");
    const workflow = decodeWorkflowResults(f.runs.workflowRead(run.id));
    expect(workflow.results).toContainEqual(expect.objectContaining({
      candidateId,
      kind: "results_draft",
      blockCount: 4,
    }));
    expect(workflow.counts).toMatchObject({ total: 1, processed: 1, unprocessed: 0 });
    expect(f.runs.finish(fence)).toMatchObject({ status: "completed", lastError: null });

    const sourceArtifact = f.k.materials(f.cap).artifacts.find((artifact) => artifact.id === material.artifactId);
    if (!sourceArtifact) throw Error("results_source_artifact_missing");
    const forgetPreview = f.k.previewForgetMaterial(sourceArtifact.id, f.cap);
    f.k.forgetMaterial(
      "forget-results-source",
      forgetPreview.projectRevision,
      {
        artifactId: sourceArtifact.id,
        expectedVersion: sourceArtifact.version,
        reason: "Forget the source used by the results draft",
      },
      f.cap,
    );
    expect(f.runs.read(analysisRun.id).forgotten).toBe(true);
    const forgottenDraftRun = f.runs.read(run.id);
    expect(forgottenDraftRun).toMatchObject({ forgotten: true, status: "cancelled" });
    expect(forgottenDraftRun.scope.workflow).toBeUndefined();
    expect(forgottenDraftRun.scope.tools).not.toContain("read_result");
    expect(() => f.k.resultsRead({ runId: run.id, candidateId }, f.cap)).toThrow();
    expect(() => f.runs.candidateText(run.id, candidateId)).toThrow();
  } finally {
    await analysis.quiesce();
    await f.close();
  }
});
