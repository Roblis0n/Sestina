import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { ToolBroker, configureWindowsAnalysisRuntime } from "@sestina/application";
import { agentFail, WORKFLOW_TOOL_LIMITS, createIsolatedAnalysisCode, parseAnalysisMethod, kernelHash, openResearchDeliberationKernel, type AgentRecord, type AgentScope } from "@sestina/core";
import * as backend from "../../packages/application/src/research-workflows/analysis-backend.js";
import { agentFixture } from "./agent-fixture.js";

const method = { schemaVersion: "1.0.0", id: "descriptive-statistics", version: "1.0.0", variables: { subject: "subject", group: "group", value: "value" }, missing: "exclude_value_keep_record", duplicates: "subject_group_value_keep_first", seed: 0 };
const result = (text: string) => JSON.parse(text) as { status: string; text: string; executionIdentity: string; jobAttemptId: string; planId: string };
const sample = [{ subject: "s1", group: "A", value: 2 }, { subject: "s2", group: "A", value: 4 }, { subject: "s3", group: "A", value: null }, { subject: "s4", group: "B", value: 10 }, { subject: "s4", group: "B", value: 10 }, { subject: "s5", group: "B", value: 20 }];
async function setup(outbound = true, format: "json" | "csv" = "json") {
  const text = format === "json" ? JSON.stringify(sample) : "subject,group,value\n" + sample.map(row => [row.subject, row.group, row.value ?? ""].join(",")).join("\n") + "\n";
  const f = await agentFixture(outbound, text, `synthetic.${format}`);
  const scope = { ...f.scope, tools: [...f.scope.tools, "propose_analysis", "execute_analysis", "read_analysis"], toolLimits: WORKFLOW_TOOL_LIMITS } as AgentScope;
  const run = f.runs.create({ requestId: "analysis-parent", projectSessionId: "session", goal: "Analyze synthetic data", scope });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  const fence = f.runs.claim(run.id, "single-owner"), broker = new ToolBroker(f.runs, fence), material = (scope.materials[0] ?? agentFail("fixture_missing"));
  const input = { artifactId: material.artifactId, revisionId: material.revisionId, format, method, dataDictionary: { value: "Synthetic value" }, code: createIsolatedAnalysisCode(parseAnalysisMethod(method)), expectedArtifacts: ["statistics.json"] };
  const proposed = await broker.call("proposal", "propose_analysis", input);
  const planId = (JSON.parse(proposed.text) as { planId: string }).planId;
  const plan = f.runs.readAnalysisPlan(run.id, planId);
  return { f, run, broker, input, plan, planId };
}
beforeAll(() => { configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution")); });
afterAll(() => { configureWindowsAnalysisRuntime(undefined); });
describe("Pi task analysis authorization", () => {
  it("persists a product plan and refuses execution before user method approval", async () => {
    const f = await agentFixture();
    try {
      const scope = { ...f.scope, tools: [...f.scope.tools, "propose_analysis", "execute_analysis", "read_analysis"], toolLimits: WORKFLOW_TOOL_LIMITS } as AgentScope;
      const run = f.runs.create({ requestId: "analysis-parent", projectSessionId: "session", goal: "Analyze synthetic data", scope });
      f.runs.approve(run.id, run.revision, "synthetic-user");
      const broker = new ToolBroker(f.runs, f.runs.claim(run.id, "single-owner"));
      const material = (scope.materials[0] ?? agentFail("fixture_missing"));
      const proposed = await broker.call("proposal", "propose_analysis", { artifactId: material.artifactId, revisionId: material.revisionId, format: "json", method, dataDictionary: { value: "Synthetic value" }, code: "print('candidate only')", expectedArtifacts: ["result.json"] });
      const plan = JSON.parse(proposed.text) as { planId: string };
      expect(plan.planId).toMatch(/^analysis_/);
      await expect(broker.call("execute", "execute_analysis", { planId: plan.planId })).rejects.toMatchObject({ code: "authority_required" });
      expect(f.runs.repository.records(run.id, "attempt").filter(a => (a.payload.input as { name?: string }).name === "analysis_job")).toHaveLength(0);
    } finally { await f.close(); }
  });
  it("runs real confined Python, validates output identities, reuses duplicate calls and reopens", async () => {
    const { f, run, broker, plan, planId } = await setup();
    const execution = vi.spyOn(backend, "runIsolatedAnalysis");
    try {
      f.runs.approveAnalysis(run.id, planId, kernelHash(plan), "synthetic-user");
      const first = await broker.call("execute", "execute_analysis", { planId });
      expect(result(first.text).status).toBe("completed");
      const read = await broker.call("read", "read_analysis", { planId, artifactName: "statistics.json", offset: 0, limit: 6000 });
      expect(JSON.parse(result(read.text).text)).toMatchObject({ inputRows: 6, uniqueRows: 5, duplicateRows: 1, missingValueRows: 1, sum: 36, mean: 9, groups: [{ group: "A", mean: 3 }, { group: "B", mean: 15 }] });
      const published = JSON.parse(read.text) as { artifact: { candidateId: string } };
      const job = f.runs.repository.records(run.id, "attempt").find(record => record.payload.requestId === `analysis:${planId}`) ?? agentFail("fixture_missing"),
        originalRecords = f.runs.repository.records.bind(f.runs.repository),
        invalidOwners: AgentRecord[] = [
          { ...job, taskId: "foreign-task" },
          { ...job, agentId: "foreign-agent" },
          { ...job, schemaVersion: "2.0.0", taskId: undefined, agentId: undefined },
        ];
      for (const [index, invalidOwner] of invalidOwners.entries()) {
        const mocked = vi.spyOn(f.runs.repository, "records").mockImplementation((runId, kind) => {
          const found = originalRecords(runId, kind);
          return runId === run.id && kind === "attempt"
            ? found.map(record => record.id === job.id ? invalidOwner : record)
            : found;
        });
        try {
          await expect(broker.call(`read-analysis-invalid-owner-${index}`, "read_analysis", { planId, artifactName: "statistics.json", offset: 0, limit: 6000 }))
            .rejects.toMatchObject({ code: "source_changed" });
        } finally { mocked.mockRestore(); }
      }
      const candidate = f.runs.repository.record(run.id, "candidate", published.artifact.candidateId) ?? agentFail("fixture_missing"),
        record = f.runs.repository.record.bind(f.runs.repository),
        foreignCandidate = { ...candidate, taskId: "foreign-task" };
      const candidateMock = vi.spyOn(f.runs.repository, "record").mockImplementation((runId, kind, recordId) =>
        runId === run.id && kind === "candidate" && recordId === candidate.id ? foreignCandidate : record(runId, kind, recordId));
      try {
        await expect(broker.call("read-analysis-foreign-candidate", "read_analysis", { planId, artifactName: "statistics.json", offset: 0, limit: 6000 }))
          .rejects.toMatchObject({ code: "source_changed" });
      } finally { candidateMock.mockRestore(); }
      const decoy = f.runs.candidate(broker.fence, "unrelated-identical-output", { name: "statistics.json", text: result(read.text).text, rootHandle: f.scope.candidateRootHandle, opinion: null }, broker.provenance());
      const records = f.runs.repository.records.bind(f.runs.repository);
      const shuffled = vi.spyOn(f.runs.repository, "records").mockImplementation((runId, kind) => {
        const found = records(runId, kind);
        return kind === "candidate" ? [decoy, ...found.filter(candidate => candidate.id !== decoy.id)] : found;
      });
      try {
        const checked = JSON.parse((await broker.call("read-specific-job", "read_analysis", { planId, artifactName: "statistics.json", offset: 0, limit: 6000 })).text) as { artifact: { candidateId: string } };
        expect(checked.artifact.candidateId).toBe(published.artifact.candidateId);
        expect(checked.artifact.candidateId).not.toBe(decoy.id);
      } finally { shuffled.mockRestore(); }
      const repeat = await broker.call("execute-repeat", "execute_analysis", { planId });
      expect(result(repeat.text).executionIdentity).toBe(result(first.text).executionIdentity);
      expect(execution).toHaveBeenCalledTimes(1);
      f.runs.stop(run.id, "pause"); f.runs.finishStop(run.id); f.k.close();
      f.k = await openResearchDeliberationKernel(f.root, f.options); f.runs = await f.k.agentRuns(f.cap);
      const resumed = new ToolBroker(f.runs, f.runs.claim(run.id, "resumed-owner"));
      const restored = await resumed.call("execute", "execute_analysis", { planId });
      expect(result(restored.text).jobAttemptId).toBe(result(first.text).jobAttemptId);
      expect(execution).toHaveBeenCalledTimes(1);
    } finally { execution.mockRestore(); f.k.close(); await f.close(); }
  });
  it("binds changed code to a new unapproved plan and rejects arbitrary execution fields", async () => {
    const { f, run, broker, input, plan, planId } = await setup();
    try {
      f.runs.approveAnalysis(run.id, planId, kernelHash(plan), "synthetic-user");
      const changed = JSON.parse((await broker.call("changed", "propose_analysis", { ...input, code: `${input.code}\n# changed` })).text) as { planId: string };
      expect(changed.planId).not.toBe(planId);
      await expect(broker.call("execute-changed", "execute_analysis", { planId: changed.planId })).rejects.toMatchObject({ code: "authority_required" });
      await expect(broker.call("forged", "execute_analysis", { planId, approved: true, command: "python", path: "C:/private" })).rejects.toMatchObject({ code: "invalid_record" });
      expect(() => f.runs.approveAnalysis(run.id, planId, "0".repeat(64), "synthetic-user")).toThrow();
    } finally { await f.close(); }
  });
  it("refuses completed output with missing native code/input execution evidence", async () => {
    const { f, run, broker, plan, planId } = await setup();
    f.runs.approveAnalysis(run.id, planId, kernelHash(plan), "synthetic-user");
    const original = backend.runIsolatedAnalysis;
    const execution = vi.spyOn(backend, "runIsolatedAnalysis").mockImplementation(async input => {
      const outcome = await original(input);
      expect(outcome.status).toBe("completed");
      delete outcome.executionEvidence;
      return outcome;
    });
    try {
      await expect(broker.call("execute", "execute_analysis", { planId })).rejects.toMatchObject({ code: "source_changed" });
      expect(f.runs.repository.records(run.id, "candidate")).toHaveLength(0);
    } finally { execution.mockRestore(); await f.close(); }
  });
  it("rejects cross-run result reads and old direction/input authorization", async () => {
    const { f, run, broker, plan, planId } = await setup();
    try {
      f.runs.approveAnalysis(run.id, planId, kernelHash(plan), "synthetic-user");
      const otherRun = f.runs.create({ requestId: "other-analysis-task", projectSessionId: "session", goal: "Separate analysis task", scope: f.runs.read(run.id).scope });
      f.runs.approve(otherRun.id, otherRun.revision, "synthetic-user");
      const other = new ToolBroker(f.runs, f.runs.claim(otherRun.id, "other-owner"));
      await expect(other.call("foreign", "read_analysis", { planId, artifactName: "statistics.json", offset: 0, limit: 6000 })).rejects.toMatchObject({ code: "permission_denied" });
      f.runs.direction(run.id, 1, "Changed analysis goal", { ...f.runs.read(run.id).scope, materials: [] }, "synthetic-user", "direction-new");
      expect(() => f.runs.readAnalysisPlan(run.id, planId)).toThrow();
      await expect(broker.call("stale", "execute_analysis", { planId })).rejects.toThrow();
    } finally { await f.close(); }
  });
  it("inherits local-only source permission into all analysis tool results", async () => {
    const { f, run, broker, plan, planId } = await setup(false);
    try {
      f.runs.approveAnalysis(run.id, planId, kernelHash(plan), "synthetic-user");
      expect(result((await broker.call("execute-local", "execute_analysis", { planId })).text).status).toBe("completed");
      expect(() => { broker.assertOutbound(); }).toThrow();
      expect(broker.provenance()).toHaveLength(1);
    } finally { await f.close(); }
  });
  it("repairs interrupted candidate publication without running Python again", async () => {
    const { f, run, broker, plan, planId } = await setup(true, "csv");
    f.runs.approveAnalysis(run.id, planId, kernelHash(plan), "synthetic-user");
    const execution = vi.spyOn(backend, "runIsolatedAnalysis"), original = f.runs.candidate.bind(f.runs);
    const reverse = [...broker.sourceRefs.values()].reverse(); broker.sourceRefs.clear(); broker.restoreSources(reverse);
    let fail = true;
    const publication = vi.spyOn(f.runs, "candidate").mockImplementation((fence, id, input, refs) => {
      if (fail && (input as { name: string }).name === "execution-manifest.json") { fail = false; throw Error("synthetic-publication-interruption"); }
      return original(fence, id, input, refs);
    });
    try {
      await expect(broker.call("execute", "execute_analysis", { planId })).rejects.toThrow();
      publication.mockRestore(); f.runs.stop(run.id, "pause"); f.runs.finishStop(run.id); f.k.close();
      f.k = await openResearchDeliberationKernel(f.root, f.options); f.runs = await f.k.agentRuns(f.cap);
      const resumed = new ToolBroker(f.runs, f.runs.claim(run.id, "publication-owner"));
      const executionResult = await resumed.call("execute", "execute_analysis", { planId });
      expect(result(executionResult.text).status).toBe("completed");
      expect(execution).toHaveBeenCalledTimes(1);
      expect(f.runs.repository.records(run.id, "candidate").filter(c => c.payload.name === "reproduction.json")).toHaveLength(1);
    } finally { publication.mockRestore(); execution.mockRestore(); f.k.close(); await f.close(); }
  });
  it("keeps a dispatched result loss unknown and refuses a second execution", async () => {
    const { f, run, broker, plan, planId } = await setup();
    f.runs.approveAnalysis(run.id, planId, kernelHash(plan), "synthetic-user");
    const execution = vi.spyOn(backend, "runIsolatedAnalysis").mockRejectedValue(Error("synthetic-result-lost"));
    try {
      await expect(broker.call("execute", "execute_analysis", { planId })).rejects.toThrow();
      await expect(broker.call("execute-new", "execute_analysis", { planId })).rejects.toMatchObject({ code: "operation_unknown" });
      expect(execution).toHaveBeenCalledTimes(1);
      expect(f.runs.repository.records(run.id, "attempt").some(a => a.payload.requestId === `analysis:${planId}` && a.payload.state === "unknown_after_dispatch")).toBe(true);
    } finally { execution.mockRestore(); await f.close(); }
  });
  it.each(["pause", "cancel", "revoke"] as const)("cancels owned analysis on parent %s and keeps observed cancellation", async operation => {
    const { f, run, broker, input } = await setup();
    try {
      const planId = result((await broker.call("slow-plan", "propose_analysis", { ...input, code: "while True: pass" })).text).planId;
      const plan = f.runs.readAnalysisPlan(run.id, planId); f.runs.approveAnalysis(run.id, planId, kernelHash(plan), "synthetic-user");
      const pending = broker.call("slow-execute", "execute_analysis", { planId });
      const timer = setTimeout(() => f.runs.stop(run.id, operation), 400);
      await expect(pending).rejects.toThrow(); clearTimeout(timer);
      const job = f.runs.repository.records(run.id, "attempt").find(a => a.payload.requestId === `analysis:${planId}`) ?? agentFail("fixture_missing");
      expect(job.payload.state).toBe("settled");
      expect((job.payload.result as { outcome: { status: string } }).outcome.status).toBe("cancelled");
    } finally { await f.close(); }
  });
});
