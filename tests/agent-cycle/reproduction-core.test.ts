import { expect, it, vi } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { KernelReproduction, WORKFLOW_TOOL_LIMITS, kernelBytesHash } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";
import { decodeWorkflowResults } from "../../apps/research-room/client/src/api/workflow-dto.js";
import * as analysisWorkflow from "../../packages/research/src/kernel/analysis-workflow.js";

export function contractFixture(f: Awaited<ReturnType<typeof agentFixture>>) {
  const m = f.scope.materials[0];
  if (!m || !f.source.sourceRef) throw Error("fixture_source_missing");
  return {
    schemaVersion: "1.0.0",
    title: "Synthetic reproduction fixture",
    dataOrigin: "synthetic_demo",
    dataOriginNote: "Synthetic engineering test only",
    conditions: "Existing isolated Python; no network",
    confirmed: true,
    targets: [
      {
        id: "mean",
        kind: "numeric",
        source: {
          ref: f.source.sourceRef,
          start: 0,
          end: f.source.text.length,
          quote: f.source.text,
        },
        manualLocator: "Table 1 (author annotation)",
        metric: "Mean",
        definition: "Mean of observed values",
        sample: "All retained synthetic rows",
        reportedText: "9.0",
        value: 9,
        unit: "points",
        precision: "One reported decimal; original precision unknown",
        requiredData: ["synthetic input"],
        requiredCode: ["standard script"],
        missing: [],
        mapping: {
          metric: "mean",
          group: null,
          outputUnit: "points",
          scopeBasis: "Same synthetic rows and variable",
          conversion: null,
        },
        rule: {
          kind: "absolute",
          absolute: 0,
          reason: "Hand-calculated synthetic fixture",
        },
      },
    ],
    workflow: {
      schemaVersion: "1.0.0",
      kind: "analysis",
      revision: 1,
      config: {
        sourceKey: `${m.artifactId}:${m.revisionId}:${m.fragmentIds[0]}`,
        format: "json",
        backend: "isolated_python",
        method: {
          schemaVersion: "1.0.0",
          id: "descriptive-statistics",
          version: "1.0.0",
          variables: { subject: "subject", group: "group", value: "value" },
          missing: "exclude_value_keep_record",
          duplicates: "keep_all",
          seed: 0,
        },
        dataDictionary: {
          subject: "synthetic id",
          group: "synthetic group",
          value: "synthetic points",
        },
      },
    },
    patch: null,
  };
}
it("freezes versions and request identity, rejects forged origin and stale creation without replacing approved history", async () => {
  const f = await agentFixture(false);
  try {
    const service = new KernelReproduction(f.k.database, f.run.projectId),
      c = contractFixture(f);
    const saved = await service.save({
      requestId: "save-1",
      parentId: null,
      contract: c,
    });
    const prepared = service.prefill({ contractId: saved.id, generation: 1 });
    const input = {
      requestId: prepared.requestId,
      projectSessionId: "session",
      goal: prepared.goal,
      scope: {
        ...f.scope,
        materials: prepared.materials,
        workflow: prepared.workflow,
        reproductionOrigin: prepared.reproductionOrigin,
        toolLimits: WORKFLOW_TOOL_LIMITS,
      },
    };
    const run = f.runs.create(input);
    expect(() =>
      decodeWorkflowResults(f.runs.workflowRead(run.id)),
    ).not.toThrow();
    expect(f.runs.create(input).id).toBe(run.id);
    expect(
      f.runs.create({ ...input, projectSessionId: "reopened-session" }).id,
    ).toBe(run.id);
    expect(() => f.runs.create({ ...input, requestId: "forged" })).toThrow();
    expect(() =>
      service.compare({
        contractId: saved.id,
        runId: f.run.id,
        timing: "prospective",
        sourceRef: null,
      }),
    ).toThrow();
    const changed = await service.save({
      requestId: "save-2",
      parentId: saved.id,
      contract: {
        ...c,
        title: "Changed",
        targets: [{ ...c.targets[0], value: 10 }],
      },
    });
    expect(service.contract(saved.id).contract.targets[0]?.value).toBe(9);
    expect(changed.parentId).toBe(saved.id);
    expect(() =>
      service.prefill({ contractId: saved.id, generation: 2 }),
    ).toThrow();
    expect(() =>
      f.runs.approve(run.id, run.revision, "synthetic-user"),
    ).toThrow();
    expect(f.runs.create(input).id).toBe(run.id);
    await expect(
      f.k.intakeMaterial(
        {
          requestId: "reproduction:contract:fake",
          name: "fake.json",
          mode: "text",
          text: "{}",
        },
        f.cap,
      ),
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
});

it("preserves waiting targets and author text separately from deterministic comparison facts", async () => {
  const f = await agentFixture(false);
  try {
    const service = new KernelReproduction(f.k.database, f.run.projectId),
      c = contractFixture(f);
    const saved = await service.save({
      requestId: "waiting",
      parentId: null,
      contract: {
        ...c,
        workflow: null,
        targets: [{ ...c.targets[0], missing: ["Original data unavailable"] }],
      },
    });
    expect(saved.readiness.status).toBe("waiting");
    expect(saved.sourceChecks).toEqual([
      { targetId: "mean", status: "current" },
    ]);
    expect(() =>
      service.prefill({ contractId: saved.id, generation: 1 }),
    ).toThrow();
    const report = await service.saveReport({
      requestId: "report",
      parentId: null,
      contractId: saved.id,
      runId: null,
      timing: "prospective",
      sourceRef: null,
      author: {
        summary: "Waiting for original data",
        explanations: [],
        limitations: "No execution",
        rerunConditions: "Obtain authorized original data",
      },
    });
    expect(report.value.comparison.counts).toMatchObject({
      compared: 0,
      notCompared: 1,
    });
    expect(report.value.comparison.rows[0]?.judgment).toBe("missing_material");
    expect(report.verified).toBe(true);
    expect(report.markdown).toContain("Waiting for original data");
    expect(() =>
      service.export({ reportId: report.id, includeReproduction: false }),
    ).toThrow();
    const interrupted = vi
      .spyOn(f.k, "skipAssessment")
      .mockRejectedValueOnce(Error("synthetic_interruption"));
    await expect(
      f.k.paperReproduction(
        "prepare",
        { reportId: report.id, reason: "Synthetic report adoption" },
        f.cap,
      ),
    ).rejects.toThrow("synthetic_interruption");
    interrupted.mockRestore();
    await f.k.paperReproduction(
      "prepare",
      { reportId: report.id, reason: "Synthetic report adoption" },
      f.cap,
    );
    const reviewId = f.k.hostDraftStatus(
      "reproduction",
      `reproduction:${report.id}`,
    )?.reviewId;
    if (!reviewId) throw Error("fixture_review_missing");
    const review = f.k.readReview(reviewId, f.cap).review;
    const effect = review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("fixture_review_missing");
    f.k.commitEffect(
      review.id,
      review.version,
      effect.previewHash,
      effect.authorityCommandId,
      f.cap,
    );
    const exported = service.export({
      reportId: report.id,
      includeReproduction: false,
    });
    expect(exported.files[0]?.text).toBe(report.markdown);
    expect(() =>
      service.export({ reportId: report.id, includeReproduction: true }),
    ).toThrow();
    const revised = await service.saveReport({
      requestId: "author-revision",
      parentId: report.id,
      contractId: saved.id,
      runId: null,
      timing: "prospective",
      sourceRef: null,
      author: {
        ...report.value.author,
        summary: "Author explanation revised; still no execution",
      },
    });
    expect(revised.value.comparison).toEqual(report.value.comparison);
    expect(revised.adoption).toBeNull();
    expect(
      service.reportView({ reportId: report.id }).value.author.summary,
    ).toBe("Waiting for original data");
    const source = c.targets[0]?.source.ref;
    if (!source) throw Error("fixture_source_missing");
    const next = await f.k.intakeMaterial(
      {
        requestId: "source-version-2",
        name: "Source-A.md",
        mode: "text",
        text: "Changed synthetic paper version",
      },
      f.cap,
    );
    let update = f.k.createReview("Append synthetic source", f.cap);
    update = await f.k.skipAssessment(update.id, update.version, f.cap);
    update = f.k.prepareEffect(
      update.id,
      update.version,
      {
        kind: "append_revision",
        candidateId: next.id,
        artifactId: source.artifactId,
        expectedCurrentRevision: source.revisionId,
        reason: "Explicit source update",
      },
      f.cap,
    );
    const updatedEffect = update.effectDraft;
    if (!updatedEffect?.authorityCommandId)
      throw Error("fixture_review_missing");
    f.k.commitEffect(
      update.id,
      update.version,
      updatedEffect.previewHash,
      updatedEffect.authorityCommandId,
      f.cap,
    );
    expect(service.read({ contractId: saved.id }).sourceChecks).toEqual([
      { targetId: "mean", status: "changed" },
    ]);
    expect(service.reportView({ reportId: report.id }).verified).toBe(true);
  } finally {
    await f.close();
  }
});

it("keeps an interrupted reproduction uncertain and never invents or replays a numerical result", async () => {
  const f = await agentFixture(false);
  try {
    const service = new KernelReproduction(f.k.database, f.run.projectId);
    const contract = await service.save({
      requestId: "uncertain-contract",
      parentId: null,
      contract: contractFixture(f),
    });
    const prepared = service.prefill({
      contractId: contract.id,
      generation: 1,
    });
    const run = f.runs.create({
      requestId: prepared.requestId,
      projectSessionId: "session",
      goal: prepared.goal,
      scope: {
        ...f.scope,
        materials: prepared.materials,
        workflow: prepared.workflow,
        reproductionOrigin: prepared.reproductionOrigin,
        toolLimits: WORKFLOW_TOOL_LIMITS,
      },
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const fence = f.runs.claim(run.id, "synthetic-worker");
    const attempt = f.runs.reserve(
      fence,
      "synthetic-incomplete-job",
      "tool",
      { name: "analysis_job", arguments: {} },
      [],
    );
    f.runs.dispatch(fence, attempt.id);
    f.runs.sent(fence, attempt.id);
    f.runs.recover(true);
    expect(f.runs.read(run.id).status).toBe("uncertain");
    expect(() => f.runs.claim(run.id, "second-worker")).toThrow(
      "operation_unknown",
    );
    const compared = service.compare({
      contractId: contract.id,
      runId: run.id,
      timing: "prospective",
      sourceRef: null,
    });
    expect(compared.executionStatus).toBe("uncertain");
    expect(compared.counts.compared).toBe(0);
    expect(compared.rows[0]).toMatchObject({
      rawActual: null,
      judgment: "failed_or_unknown",
    });
    expect(
      service.sources({
        contractId: contract.id,
        runId: run.id,
        timing: "prospective",
      }).sources,
    ).toEqual([]);
  } finally {
    await f.close();
  }
});

it("uses the verified source execution code digest when the current generator has drifted", async () => {
  const records = [
    { subject: "a1", group: "A", value: 2 },
    { subject: "a2", group: "A", value: 4 },
  ];
  const f = await agentFixture(false, JSON.stringify(records), "dataset.json");
  const jobs = new AnalysisJobService(f.runs);
  try {
    const service = new KernelReproduction(f.k.database, f.run.projectId),
      baseline = contractFixture(f);
    const contract = {
      ...baseline,
      patch: {
        originalCode: "# frozen original code",
        reason: "Synthetic compatibility review",
        semanticImpact: "No statistical meaning is asserted",
      },
      workflow: {
        ...baseline.workflow,
        config: { ...baseline.workflow.config, backend: "trusted_statistics" as const },
      },
    };
    const saved = await service.save({
      requestId: "generator-drift-contract",
      parentId: null,
      contract,
    });
    const workflow = saved.contract.workflow;
    if (!workflow) throw Error("generator_drift_workflow_missing");
    const run = f.runs.create({
      requestId: "generator-drift-source-run",
      projectSessionId: "generator-drift-session",
      goal: "Compute synthetic descriptive statistics for a verified reproduction source.",
      scope: {
        ...f.scope,
        materials: f.scope.materials,
        provider: LOCAL_ANALYSIS_PROVIDER,
        workflow,
        toolLimits: WORKFLOW_TOOL_LIMITS,
      },
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    jobs.start(run.id);
    expect((await jobs.wait(run.id)).run.status).toBe("completed");
    const source = f.k.resultsSources({}, f.cap).sources.find((item) => item.ref.runId === run.id);
    if (!source) throw Error("generator_drift_source_missing");
    const job = f.runs.repository.record(run.id, "attempt", source.ref.jobAttemptId);
    const observed = job?.payload.result;
    if (!observed || typeof observed !== "object" || !("manifest" in observed))
      throw Error("generator_drift_manifest_missing");
    const executionManifest = observed.manifest;
    if (!executionManifest || typeof executionManifest !== "object" || !("identity" in executionManifest))
      throw Error("generator_drift_identity_missing");
    const identity = executionManifest.identity;
    if (!identity || typeof identity !== "object" || !("codeDigest" in identity) || typeof identity.codeDigest !== "string")
      throw Error("generator_drift_code_digest_missing");
    const actualCodeDigest = identity.codeDigest;
    const generator = vi.spyOn(analysisWorkflow, "approvedAnalysisCode");
    const currentCandidate = "# changed generator output";
    generator.mockReturnValue(currentCandidate);
    try {
      const comparison = service.compare({
        contractId: saved.id,
        runId: run.id,
        timing: "post_hoc",
        sourceRef: source.ref,
      });
      expect(comparison.codeDigest).toBe(actualCodeDigest);
      expect(comparison.compatibility).toMatchObject({
        candidateCode: currentCandidate,
        executedCode: null,
      });
      const preview = service.compare({
        contractId: saved.id,
        runId: run.id,
        timing: "post_hoc",
        sourceRef: null,
      });
      expect(preview.codeDigest).toBe(kernelBytesHash(currentCandidate));
    } finally {
      generator.mockRestore();
    }
  } finally {
    jobs.close();
    await f.close();
  }
});
