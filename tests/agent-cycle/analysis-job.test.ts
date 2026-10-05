import { describe, expect, it, vi } from "vitest";
import {
  AnalysisJobService,
  LOCAL_ANALYSIS_PROVIDER,
  probeAnalysisIsolation,
  configureWindowsAnalysisRuntime,
} from "@sestina/application";
import {
  WORKFLOW_TOOL_LIMITS,
  openResearchDeliberationKernel,
  type AgentScope,
  kernelBytesHash,
} from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";
import * as isolationRuntime from "../../packages/application/src/research-workflows/analysis-isolation-linux.js";
import * as windowsIsolation from "../../packages/application/src/research-workflows/analysis-isolation-windows.js";
import { resolve } from "node:path";

const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
} as const;
const sample = [
  { subject: "s1", group: "A", value: 2 },
  { subject: "s2", group: "A", value: 4 },
  { subject: "s3", group: "A", value: null },
  { subject: "s4", group: "B", value: 10 },
  { subject: "s4", group: "B", value: 10 },
  { subject: "s5", group: "B", value: 20 },
];
type Fixture = Awaited<ReturnType<typeof agentFixture>>;
async function dataRun(
  f: Fixture,
  id: string,
  text = JSON.stringify(sample),
  format: "json" | "csv" = "json",
  backend: "trusted_statistics" | "export_only" | "isolated_python" = "trusted_statistics",
  execution?: {kind:"python"|"notebook";source:string;digest:string;expectedArtifacts:string[]},
) {
  const candidate = await f.k.intakeMaterial(
    { requestId: `intake-${id}`, name: `${id}.${format}`, mode: "text", text },
    f.cap,
  );
  const review = f.k.createReview("Register synthetic analysis input", f.cap);
  const ready = await f.k.skipAssessment(review.id, review.version, f.cap);
  const prepared = f.k.prepareEffect(
    ready.id,
    ready.version,
    {
      kind: "register_material",
      candidateId: candidate.id,
      reason: "Synthetic analysis input",
    },
    f.cap,
  );
  const draft = prepared.effectDraft!;
  f.k.commitEffect(
    prepared.id,
    prepared.version,
    draft.previewHash,
    draft.authorityCommandId!,
    f.cap,
  );
  const artifact =
    f.k
      .materials(f.cap)
      .artifacts.find((a) =>
        a.revisions.some(
          (r) => r.managedMaterial?.candidateId === candidate.id,
        ),
      ) ??
    f.k.materials(f.cap).artifacts.find((a) => a.title === `${id}.${format}`)!;
  const source = f.k.readMaterialSource(
    { artifactId: artifact.id, revisionId: artifact.activeRevisionId! },
    f.cap,
  );
  const material = {
    artifactId: artifact.id,
    revisionId: artifact.activeRevisionId!,
    fragmentIds: source.fragments.map((v) => v.id),
    contentHash: source.material.parsed.digest,
    permissionVersion: source.material.privacyVersion,
    outbound: false,
  };
  const scope: AgentScope = {
    ...f.scope,
    materials: [material],
    provider: LOCAL_ANALYSIS_PROVIDER,
    toolLimits: WORKFLOW_TOOL_LIMITS,
    workflow: {
      schemaVersion: "1.0.0",
      kind: "analysis",
      revision: 1,
      config: {
        sourceKey: `${artifact.id}:${artifact.activeRevisionId}:fragment-1`,
        format,
        method,
        backend,
        ...(execution ? {execution} : {}),
        dataDictionary: {
          subject: "Participant identifier",
          group: "Study group",
          value: "Observed value",
        },
      },
    },
  };
  const run = f.runs.create({
    requestId: `run-${id}`,
    projectSessionId: "analysis-session",
    goal: "Compute descriptive statistics over the approved snapshot",
    scope,
  });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  return { run, artifact, material, scope };
}
function jsonCandidate(f: Fixture, runId: string, name: string) {
  const candidate = f.runs
    .details(runId)
    .records.find((r) => r.kind === "candidate" && r.payload.name === name);
  expect(candidate, name).toBeDefined();
  return {
    candidate: candidate!,
    value: JSON.parse(f.runs.candidateText(runId, candidate!.id)),
  };
}
describe("W20 production analysis Job", () => {
  it.each(["isolation_platform_unverified", "isolation_namespace_denied"])(
    "persists definite nonexecution (%s), retries only publication and reopens without rerunning",
    async (reason) => {
      const evidence: isolationRuntime.IsolationEvidence = {
        support: "unsupported",
        evidence: "documented",
        reason,
        profileDigest: isolationRuntime.ANALYSIS_ISOLATION_DIGEST,
        platform: "synthetic/unavailable",
        backend: "sestina-linux-single-process/1.0.0",
        environment: {
          runtime: "python",
          version: "unverified",
          dependencies: "standard_library_only",
        },
      };
      const probe = (process.platform === "win32" ? vi.spyOn(windowsIsolation,"probeWindowsAnalysis") : vi.spyOn(isolationRuntime,"probeAnalysisIsolation")).mockResolvedValue(evidence);
      const backend = (process.platform === "win32" ? vi.spyOn(windowsIsolation,"runWindowsIsolatedCode") : vi.spyOn(isolationRuntime,"runLinuxIsolatedCode")).mockResolvedValue({
          status: "not_executed",
          reason,
          exitCode: null,
          signal: null,
          artifacts: [],
          safeLog: [`Unavailable: ${reason}; no code launched.`],
          evidence,
        });
      const f = await agentFixture(false);
      let service = new AnalysisJobService(f.runs);
      let reopened:
        Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
      const original = f.runs.candidate.bind(f.runs);
      let interrupted = false;
      const publication = vi
        .spyOn(f.runs, "candidate")
        .mockImplementation((fence, requestId, input, sources) => {
          if (
            !interrupted &&
            (input as { name: string }).name === "analysis-result.json"
          ) {
            interrupted = true;
            throw Object.assign(
              new Error("synthetic publication interruption"),
              { code: "permission_denied" },
            );
          }
          return original(fence, requestId, input, sources);
        });
      try {
        const { run } = await dataRun(
          f,
          `unexecuted-${reason}`,
          JSON.stringify(sample),
          "json",
          "isolated_python",
        );
        service.start(run.id);
        const paused = await service.wait(run.id);
        expect(paused.run).toMatchObject({
          status: "paused",
          lastError: "permission_denied",
        });
        const job = paused.records.find(
          (r) =>
            r.kind === "attempt" &&
            (r.payload.input as { name?: string } | null)?.name ===
              "analysis_job",
        )!;
        expect(job.payload.state).toBe("settled");
        const observation = job.payload.result as {
          outcome: Record<string, unknown>;
          manifest: { status: string };
        };
        expect(observation.outcome).toMatchObject({
          status: "not_executed",
          reason,
          statistics: null,
          exitCode: null,
        });
        expect(Object.hasOwn(observation.outcome, "executionEvidence")).toBe(
          false,
        );
        expect(observation.manifest.status).toBe("not_executed");
        publication.mockRestore();
        service.close();
        f.k.close();
        reopened = await openResearchDeliberationKernel(f.root, f.options);
        const runs = await reopened.agentRuns(f.cap);
        service = new AnalysisJobService(runs);
        service.start(run.id);
        const done = await service.wait(run.id);
        expect(done.run).toMatchObject({
          status: "completed",
          lastError: null,
        });
        expect(backend).toHaveBeenCalledOnce();
        expect(
          done.records.filter(
            (r) =>
              r.kind === "attempt" &&
              (r.payload.input as { name?: string } | null)?.name ===
                "analysis_job",
          ),
        ).toHaveLength(1);
        const candidates = done.records.filter((r) => r.kind === "candidate");
        expect(candidates).toHaveLength(4);
        expect(new Set(candidates.map((r) => r.payload.name)).size).toBe(4);
        const output = jsonCandidate(
          { ...f, runs },
          run.id,
          "analysis-result.json",
        );
        expect(output.value).toMatchObject({
          executionStatus: "not_executed",
          manifest: { status: "not_executed", exitCode: null },
          result: { rows: [{ statistics: null }] },
        });
        expect(output.value.manifest.unfinishedSteps).toContain(reason);
        const reproduction = jsonCandidate(
          { ...f, runs },
          run.id,
          "reproduction.json",
        ).value;
        expect(reproduction.manifest.status).toBe("not_executed");
        expect(
          reproduction.files.some(
            (file: { name: string }) => file.name === "statistics.json",
          ),
        ).toBe(false);
        service.close();
        reopened.close();
        reopened = await openResearchDeliberationKernel(f.root, f.options);
        const finalRuns = await reopened.agentRuns(f.cap);
        expect(finalRuns.read(run.id).status).toBe("completed");
        expect(
          JSON.parse(finalRuns.candidateText(run.id, output.candidate.id))
            .executionStatus,
        ).toBe("not_executed");
        expect(backend).toHaveBeenCalledOnce();
      } finally {
        publication.mockRestore();
        service.close();
        reopened?.close();
        await f.close();
        backend.mockRestore();
        probe.mockRestore();
      }
    },
  );

  it("W22 analysis reuse binds the observed manifest and method parameters",async()=>{
    const f=await agentFixture(false),service=new AnalysisJobService(f.runs);
    try{
      const data=await dataRun(f,"impact-analysis");service.start(data.run.id);await service.wait(data.run.id);
      const output=jsonCandidate(f,data.run.id,"statistics.json").candidate;
      const target=f.runs.create({requestId:"analysis-reuse",projectSessionId:"analysis-session",goal:data.run.goal,scope:data.scope});
      expect(f.k.researchImpact({runId:target.id},f.cap).items.find(i=>i.candidateId===output.id)?.status).toBe("reusable");
      const changed=f.runs.create({requestId:"analysis-new-parameter",projectSessionId:"analysis-session",goal:data.run.goal,scope:{...data.scope,workflow:{...data.scope.workflow!,config:{...data.scope.workflow!.config,method:{...method,seed:1}}}}});
      const affected=f.k.researchImpact({runId:changed.id},f.cap).items.find(i=>i.candidateId===output.id);
      expect(affected?.status).toBe("stale");expect(affected?.reasons).toContain("method_parameters_or_mapping_changed");expect(f.runs.budget(changed.id).requests).toBe(0);
    }finally{service.close();await f.close();}
  });
  it("fails closed when only a subset of a dataset is approved", async () => {
    const f = await agentFixture(false),
      service = new AnalysisJobService(f.runs);
    try {
      const data = await dataRun(
        f,
        "partial-dataset",
        JSON.stringify(sample, null, 2),
      );
      const subset = f.runs.create({
        requestId: "partial-read",
        projectSessionId: "analysis-session",
        goal: data.run.goal,
        scope: {
          ...data.scope,
          materials: [
            { ...data.material, fragmentIds: [data.material.fragmentIds[0]!] },
          ],
        },
      });
      f.runs.approve(subset.id, subset.revision, "synthetic-user");
      service.start(subset.id);
      const done = await service.wait(subset.id);
      expect(done.run.lastError).toBe("source_parse_incomplete");
      expect(done.records.filter((r) => r.kind === "candidate")).toHaveLength(
        0,
      );
      expect(done.budget.requests).toBe(0);
    } finally {
      service.close();
      await f.close();
    }
  });
  it("resumes known computation after publication fails without rerunning or duplicating saved artifacts", async () => {
    const f = await agentFixture(false),
      service = new AnalysisJobService(f.runs);
    try {
      const { run } = await dataRun(f, "publication-retry");
      const original = f.runs.candidate.bind(f.runs);
      let interrupted = false;
      const fault = vi
        .spyOn(f.runs, "candidate")
        .mockImplementation((fence, requestId, input, sources) => {
          if (
            !interrupted &&
            (input as { name: string }).name === "analysis-result.json"
          ) {
            interrupted = true;
            throw Object.assign(new Error("synthetic denied publication"), {
              code: "permission_denied",
            });
          }
          return original(fence, requestId, input, sources);
        });
      service.start(run.id);
      const paused = await service.wait(run.id);
      fault.mockRestore();
      expect(paused.run.status).toBe("paused");
      expect(paused.run.lastError).toBe("permission_denied");
      service.start(run.id);
      const completed = await service.wait(run.id);
      expect(completed.run.status, completed.run.lastError ?? "").toBe(
        "completed",
      );
      const calculations = completed.records.filter(
        (r) =>
          r.kind === "attempt" &&
          (r.payload.input as { name?: string } | null)?.name ===
            "analysis_job",
      );
      expect(calculations).toHaveLength(1);
      const files = completed.records.filter((r) => r.kind === "candidate");
      expect(files).toHaveLength(5);
      expect(new Set(files.map((r) => r.payload.name)).size).toBe(5);
    } finally {
      service.close();
      await f.close();
    }
  });
  it("reads registered JSON through the broker, binds real execution, and retains artifacts across reopen and forget", async () => {
    const f = await agentFixture(false),
      service = new AnalysisJobService(f.runs);
    try {
      const { run, artifact } = await dataRun(f, "json-sample");
      service.start(run.id);
      const completed = await service.wait(run.id);
      expect(completed.run.status, completed.run.lastError ?? "").toBe(
        "completed",
      );
      expect(completed.budget.requests).toBe(0);
      const output = jsonCandidate(f, run.id, "analysis-result.json");
      expect(output.value.result.rows[0].statistics).toMatchObject({
        inputRows: 6,
        uniqueRows: 5,
        duplicateRows: 1,
        missingValueRows: 1,
        nonmissingRows: 4,
        sum: 36,
        mean: 9,
      });
      expect(output.value.manifest.identity).toMatchObject({
        taskId: "task",
        agentId: "coordinator",
        permissions: { network: false, subprocesses: false },
      });
      expect(output.value.manifest.identity.expectedArtifacts).toContain(
        "statistics.json",
      );
      expect(f.runs.workflowRead(run.id).counts).toMatchObject({
        total: 1,
        processed: 1,
        unprocessed: 0,
      });
      const reproduction = jsonCandidate(f, run.id, "reproduction.json");
      expect(
        reproduction.value.files.some(
          (v: { name: string }) => v.name === "input.json",
        ),
      ).toBe(true);
      service.close();
      f.k.close();
      const reopened = await openResearchDeliberationKernel(f.root, f.options);
      try {
        const runs = await reopened.agentRuns(f.cap);
        expect(runs.candidateText(run.id, reproduction.candidate.id)).toContain(
          "sestina-reproduction",
        );
        const preview = reopened.previewForgetMaterial(artifact.id, f.cap);
        reopened.forgetMaterial(
          "forget-analysis",
          preview.projectRevision,
          {
            artifactId: artifact.id,
            expectedVersion: preview.artifact.version,
            reason: "Forget synthetic analysis input",
          },
          f.cap,
        );
        expect(() =>
          runs.candidateText(run.id, reproduction.candidate.id),
        ).toThrow();
        expect(() => runs.workflowRead(run.id)).toThrow();
        expect(JSON.stringify(runs.details(run.id))).not.toContain(
          '"subject":"s1"',
        );
      } finally {
        reopened.close();
      }
    } finally {
      service.close();
      await f.close();
    }
  });
  it("reconstructs approved CSV fields and computes a changed-input counterexample", async () => {
    const f = await agentFixture(false),
      service = new AnalysisJobService(f.runs);
    try {
      const csv =
        "subject,group,value\ns1,A,2\ns2,A,4\ns3,A,\ns4,B,10\ns4,B,10\ns5,B,40\n";
      const { run } = await dataRun(f, "csv-counterexample", csv, "csv");
      service.start(run.id);
      const completed = await service.wait(run.id);
      expect(completed.run.status, completed.run.lastError ?? "").toBe(
        "completed",
      );
      const result = jsonCandidate(f, run.id, "statistics.json").value;
      expect(result).toMatchObject({ uniqueRows: 5, sum: 56, mean: 14 });
      const reproduction = jsonCandidate(f, run.id, "reproduction.json").value;
      expect(reproduction.manifest.identity.inputSnapshotDigest).toMatch(
        /^[a-f0-9]{64}$/,
      );
    } finally {
      service.close();
      await f.close();
    }
  });
  it("exports a complete unexecuted package without fabricating statistics", async () => {
    const f = await agentFixture(false),
      service = new AnalysisJobService(f.runs);
    try {
      const { run } = await dataRun(
        f,
        "export-only",
        JSON.stringify(sample),
        "json",
        "export_only",
      );
      service.start(run.id);
      const done = await service.wait(run.id);
      expect(done.run.status, done.run.lastError ?? "").toBe("completed");
      expect(
        done.records
          .filter((r) => r.kind === "candidate")
          .some((r) => r.payload.name === "statistics.json"),
      ).toBe(false);
      const output = jsonCandidate(f, run.id, "analysis-result.json").value;
      expect(output).toMatchObject({
        executionStatus: "not_executed",
        result: { rows: [{ statistics: null }] },
      });
      const notebook = jsonCandidate(f, run.id, "analysis.ipynb").value;
      expect(
        notebook.cells
          .filter((c: { cell_type: string }) => c.cell_type === "code")
          .every(
            (c: { execution_count: number | null; outputs: unknown[] }) =>
              c.execution_count === null && c.outputs.length === 0,
          ),
      ).toBe(true);
    } finally {
      service.close();
      await f.close();
    }
  });
  it("preserves a dispatched computation with unknown result and never re-executes it on restart", async () => {
    const f = await agentFixture(false),
      service = new AnalysisJobService(f.runs);
    try {
      const { run } = await dataRun(f, "interrupted");
      const original = f.runs.observe.bind(f.runs);
      const fault = vi
        .spyOn(f.runs, "observe")
        .mockImplementation((fence, attemptId, result) => {
          const attempt = f.runs.attemptFor(fence, attemptId);
          if (
            (attempt.payload.input as { name?: string }).name === "analysis_job"
          )
            throw new Error("synthetic interruption before durable result");
          return original(fence, attemptId, result);
        });
      service.start(run.id);
      const result = await service.wait(run.id);
      fault.mockRestore();
      expect(result.run.status).toBe("uncertain");
      const count = result.records.filter((r) => r.kind === "attempt").length;
      expect(() => service.start(run.id)).toThrow("operation_unknown");
      expect(
        f.runs.details(run.id).records.filter((r) => r.kind === "attempt"),
      ).toHaveLength(count);
      expect(
        f.runs.details(run.id).records.filter((r) => r.kind === "candidate"),
      ).toHaveLength(0);
      service.close();
      f.k.close();
      const reopened = await openResearchDeliberationKernel(f.root, f.options);
      const runs = await reopened.agentRuns(f.cap);
      const restarted = new AnalysisJobService(runs);
      try {
        expect(runs.read(run.id)).toMatchObject({
          status: "uncertain",
          lastError: "operation_unknown",
        });
        expect(() => restarted.start(run.id)).toThrow("operation_unknown");
        expect(
          runs.details(run.id).records.filter((r) => r.kind === "attempt"),
        ).toHaveLength(count);
        expect(
          runs.details(run.id).records.filter((r) => r.kind === "candidate"),
        ).toHaveLength(0);
      } finally {
        restarted.close();
        reopened.close();
      }
    } finally {
      service.close();
      await f.close();
    }
  });
  it("cancels only the selected Job and lets the other Job complete", async () => {
    const f = await agentFixture(false),
      service = new AnalysisJobService(f.runs);
    try {
      const a = await dataRun(f, "cancel-selected"),
        b = await dataRun(f, "keep-running");
      service.start(a.run.id);
      service.start(b.run.id);
      service.stop(a.run.id, "cancel");
      const [cancelled, completed] = await Promise.all([
        service.wait(a.run.id),
        service.wait(b.run.id),
      ]);
      expect(["cancelled", "uncertain"]).toContain(cancelled.run.status);
      expect(
        cancelled.records.filter((r) => r.kind === "candidate"),
      ).toHaveLength(0);
      expect(completed.run.status, completed.run.lastError ?? "").toBe(
        "completed",
      );
    } finally {
      service.close();
      await f.close();
    }
  });
});


describe("W20 Linux actual Job integration",()=>{
  it("runs isolated Python through the same approved job, candidate and review chain",async()=>{
    const f=await agentFixture(false),service=new AnalysisJobService(f.runs);
    try {
      const data=await dataRun(f,"isolated-job",JSON.stringify(sample),"json","isolated_python");
      service.start(data.run.id);const result=await service.wait(data.run.id);
      const capability=await probeAnalysisIsolation();
      if(capability.support!=="supported") {
        const refused=jsonCandidate(f,data.run.id,"analysis-result.json").value;
        expect(refused.executionStatus).toBe("not_executed");expect(refused.manifest.exitCode).toBeNull();expect(refused.manifest.artifacts.some((a:{name:string})=>a.name==="statistics.json")).toBe(false);return;
      }
      expect(result.run.status,result.run.lastError??"").toBe("completed");
      expect(jsonCandidate(f,data.run.id,"statistics.json").value.mean).toBe(9);
      const reproduction=jsonCandidate(f,data.run.id,"reproduction.json").value;
      expect(reproduction.manifest).toMatchObject({status:"completed",exitCode:0,identity:{backend:"sestina-linux-single-process/1.0.0",permissions:{network:false,subprocesses:false}}});
      expect(reproduction.manifest.identity.environment.isolationProfileDigest).toMatch(/^[a-f0-9]{64}$/);
      const attempts=result.records.filter(r=>r.kind==="attempt"&& (r.payload.input as {name?:string}|null)?.name==="analysis_job");
      expect(attempts).toHaveLength(1);expect(attempts[0]?.payload.state).toBe("settled");
      expect((attempts[0]?.payload.result as {outcome:{executionEvidence?:unknown}}).outcome.executionEvidence).toBeDefined();
      expect(result.budget.requests).toBe(0);
    } finally {service.close();await f.close();}
  });
});

it("Windows native execution binds the real backend through candidate and reopen", async () => {
  if(process.platform !== "win32") return;
  configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution"));
  const f=await agentFixture(false), service=new AnalysisJobService(f.runs);
  try {
    const data=await dataRun(f,"windows-native",JSON.stringify(sample),"json","isolated_python");
    service.start(data.run.id);
    const result=await service.wait(data.run.id);
    expect(result.run.status,result.run.lastError??"").toBe("completed");
    expect(jsonCandidate(f,data.run.id,"statistics.json").value.mean).toBe(9);
    const output=jsonCandidate(f,data.run.id,"analysis-result.json").value;
    expect(output.manifest).toMatchObject({status:"completed",exitCode:0,identity:{backend:"sestina-windows-lpac/1.0.0"}});
    service.close();
    f.k.close();
    const reopened=await openResearchDeliberationKernel(f.root,f.options);
    try { expect((await reopened.agentRuns(f.cap)).read(data.run.id).status).toBe("completed"); }
    finally {reopened.close();}
  } finally { service.close();await f.close();configureWindowsAnalysisRuntime(undefined); }
});

 it("F-REV-01 custom exit0 cannot complete a missing approved deliverable",async()=>{
  if(process.platform==="win32") configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution"));
  const f=await agentFixture(false),service=new AnalysisJobService(f.runs);
  try {const source="pass\n";const data=await dataRun(f,"custom-missing",JSON.stringify(sample),"json","isolated_python",{kind:"python",source,digest:kernelBytesHash(source),expectedArtifacts:["result.txt"]});service.start(data.run.id);const result=await service.wait(data.run.id);const capability=await probeAnalysisIsolation();if(process.platform==="win32") expect(capability.support,JSON.stringify(capability)).toBe("supported");if(capability.support!=="supported"){const refused=jsonCandidate(f,data.run.id,"analysis-result.json").value;expect(refused.executionStatus).toBe("not_executed");expect(refused.manifest.exitCode).toBeNull();return;}expect(result.run.status).not.toBe("completed");expect(result.run.lastError).toBe("expected_output_missing");const output=jsonCandidate(f,data.run.id,"analysis-result.json").value;expect(output.executionStatus).toBe("failed");expect(output.manifest.exitCode).toBe(0);}finally{service.close();await f.close();if(process.platform==="win32") configureWindowsAnalysisRuntime(undefined);}
 });
