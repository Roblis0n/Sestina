import { expect, it } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER, PiRuntimeAdapter, RequestBroker, ToolBroker } from "@sestina/application";
import {
  kernelHash,
  previewAnalysisPreparationSource,
  WORKFLOW_TOOL_LIMITS,
} from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

const rows = [
  { score: "1", condition: null },
  { score: "3", condition: null },
  { score: "NA", condition: null },
];
const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "2.0.0",
  variables: { subject: null, group: "condition", value: "score" },
  missing: "exclude_value_keep_record",
  duplicates: "keep_all",
  seed: 0,
  preparation: {
    version: "1.0.0",
    numericConversion: "strict_decimal",
    missingMarkers: { score: ["NA"] },
    dictionary: {
      valueMeaning: "Synthetic score",
      unit: null,
      observationUnit: "one response",
      sampleUnit: null,
    },
  },
} as const;

it("binds the verified Results source to the exact confirmed preparation identity", async () => {
  const f = await agentFixture(false, JSON.stringify(rows), "measurements.json"),
    service = new AnalysisJobService(f.runs);
  try {
    const material = f.scope.materials[0];
    if (!material) throw Error("analysis_fixture_material_missing");
    const source = f.k.readMaterialSource(
        { artifactId: material.artifactId, revisionId: material.revisionId },
        f.cap,
      ),
      preview = previewAnalysisPreparationSource(source, {
        artifactId: material.artifactId,
        revisionId: material.revisionId,
        format: "json",
        method,
      });
    expect(preview.prepared?.status).toBe("ready");
    expect(preview.confirmationDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(preview.preparedSnapshotDigest).toMatch(/^[a-f0-9]{64}$/);
    const confirmationDigest = preview.confirmationDigest,
      preparedSnapshotDigest = preview.preparedSnapshotDigest;
    if (!confirmationDigest || !preparedSnapshotDigest) {
      throw Error("analysis_preparation_digest_missing");
    }
    const preparation = {
      version: "1.0.0",
      confirmationDigest,
      sourceDigest: preview.source.digest,
      snapshotDigest: preparedSnapshotDigest,
    };
    const run = f.runs.create({
      requestId: "results-preparation-identity",
      projectSessionId: "preparation-session",
      goal: "Compute reviewed descriptive statistics from the exact prepared snapshot",
      scope: {
        ...f.scope,
        provider: LOCAL_ANALYSIS_PROVIDER,
        toolLimits: WORKFLOW_TOOL_LIMITS,
        workflow: {
          schemaVersion: "1.0.0",
          kind: "analysis",
          revision: 1,
          config: {
            sourceKey: `${material.artifactId}:${material.revisionId}:${material.fragmentIds[0]}`,
            format: "json",
            method,
            backend: "trusted_statistics",
            // Old free text is retained as legacy metadata, never promoted to a unit.
            dataDictionary: { score: "Legacy description; unit not recorded" },
            preparation,
          },
        },
      },
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    service.start(run.id);
    const completed = await service.wait(run.id);
    expect(completed.run.status).toBe("completed");
    const jobs = completed.records.filter(
      (record) =>
        record.kind === "attempt" &&
        (record.payload.input as { name?: string } | null)?.name === "analysis_job",
    );
    expect(jobs).toHaveLength(1);
    const job = jobs[0];
    if (!job) throw Error("analysis_job_record_missing");
    const identity = (job.payload.result as {
      manifest: { identity: { preparation?: unknown; inputSnapshotDigest?: string; inputs?: { originalDigest?: string }[] } };
    }).manifest.identity;
    expect(identity.preparation).toEqual(preparation);
    expect(identity.inputSnapshotDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(identity.inputSnapshotDigest).not.toBe(preparation.snapshotDigest);
    const available = f.k.resultsSources({}, f.cap).sources;
    const selected = available.find((entry) => entry.ref.runId === run.id);
    expect(selected?.method.version).toBe("2.0.0");
    expect(selected?.ref.input.digest).toBe(preparation.sourceDigest);
    expect(selected?.preparationCommitment).toEqual(preparation);
    expect(selected?.ref.input.originalDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(selected?.ref.inputSnapshotDigest).toBe(identity.inputSnapshotDigest);
    if (!selected) throw Error("results_prepared_source_missing");
    const writing = f.k.resultsInput({
      selectedSources: [selected.ref], metrics: ["median"], groups: [],
      includeMissingGroup: true, writingGoal: "Describe the observed median and missing group distinctly.", confirmed: true,
    }, f.cap);
    const writer = f.runs.create({
      requestId: "results-preparation-outbound", projectSessionId: "preparation-session",
      goal: "Inspect the explicitly approved writing context.",
      scope: { ...f.scope, materials: [], tools: ["read_result", "save_candidate"],
        provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS, workflow: writing.workflow },
    });
    f.runs.approve(writer.id, writer.revision, "synthetic-user");
    const tools = new ToolBroker(f.runs, f.runs.claim(writer.id, "coordinator")),
      adapter = new PiRuntimeAdapter();
    let catalog: { groupKind?: string; observationUnit?: string | null; value?: unknown; denominator?: { value?: unknown } }[] = [];
    const requests = new RequestBroker(tools, {
      identity: () => Promise.resolve(LOCAL_ANALYSIS_PROVIDER),
      send(body, _identity, _signal, beforeWrite, onSent) {
        beforeWrite(); onSent();
        const messages = (JSON.parse(body) as { messages: { role: string; content: string }[] }).messages;
        const task = messages.filter((message) => message.role === "user")
          .map((message) => JSON.parse(message.content) as { workflow?: { config: { bindingCatalog: typeof catalog } } })
          .find((message) => message.workflow);
        catalog = task?.workflow?.config.bindingCatalog ?? [];
        return Promise.resolve({ text: "Context inspected; no research candidate adopted.", calls: [], finish: "stop" as const, tokens: 10 });
      },
    });
    try {
      await adapter.start({ goal: writer.goal, materials: [], candidateRootHandle: writer.scope.candidateRootHandle,
        messages: [], tools, requests, emit: () => Promise.resolve(),
        checkpoint: () => { /* This inspection does not resume the synthetic writer. */ } });
      expect(catalog).toHaveLength(2);
      expect(catalog.filter((binding) => binding.groupKind === "missing")).toHaveLength(1);
      expect(catalog.every((binding) => binding.observationUnit === "one response")).toBe(true);
      expect(catalog.every((binding) => binding.value === undefined && binding.denominator?.value === undefined)).toBe(true);
    } finally { adapter.dispose(); }

    // Deliberately corrupt only this synthetic fixture's persisted, user-approved
    // preparation reference. The completed Job manifest remains untouched.
    const alteredPreparation = {
        ...preparation,
        confirmationDigest: kernelHash({ ...preparation, changedAfterExecution: true }),
      },
      current = f.runs.read(run.id),
      grant = f.runs.repository.grant(run.id, current.grantRevision),
      workflow = current.scope.workflow;
    if (workflow?.kind !== "analysis") throw Error("analysis_workflow_missing");
    const alteredWorkflow = {
        ...workflow,
        config: {
          ...workflow.config,
          preparation: alteredPreparation,
        },
      },
      alteredScope = { ...current.scope, workflow: alteredWorkflow };
    f.runs.repository.transaction(() => {
      f.runs.repository.put(
        { ...current, revision: current.revision + 1, scope: alteredScope },
        current.revision,
      );
      f.k.database.run(
        "UPDATE research_agent_grants SET data=? WHERE run_id=? AND revision=?",
        JSON.stringify({ ...grant, scope: alteredScope }),
        run.id,
        grant.revision,
      );
    });
    expect(
      f.k.resultsSources({}, f.cap).sources.some((entry) => entry.ref.runId === run.id),
    ).toBe(false);
  } finally {
    service.close();
    await f.close();
  }
});
