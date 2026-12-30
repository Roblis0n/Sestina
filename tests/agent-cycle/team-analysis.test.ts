import { expect, it, vi } from "vitest";
import {
  AGENT_TOOLS,
  AGENT_DEFAULT_BUDGET,
  TEAM_TOOLS,
  createAnalysisExecutionManifest,
  WORKFLOW_TOOL_LIMITS,
  agentFail,
  createIsolatedAnalysisCode,
  createAnalysisNotebook,
  kernelBytesHash,
  kernelHash,
  parseAnalysisMethod,
  parseAgentScope,
  openResearchDeliberationKernel,
  AGENT_SCHEMA,
  type AgentFence,
  type AgentRecord,
  type AgentScope,
} from "@sestina/core";
import { ToolBroker } from "@sestina/application";
import * as analysisBackend from "../../packages/application/src/research-workflows/analysis-backend.js";
import { executionSnapshot } from "../../packages/application/src/research-workflows/analysis-job.js";
import { analysisPlansForApplication } from "../../packages/application/src/research-workflows/pi-analysis-job.js";
import { agentFixture } from "./agent-fixture.js";

const analysisTools = ["propose_analysis", "execute_analysis", "read_analysis"] as const;
const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
} as const;
const output = (scope: AgentScope, opinion: boolean) => ({
  name: opinion ? "意见.md" : "结果.json",
  text: opinion ? "# Initial opinion\n\nSynthetic first-round view." : "{\"mean\":9}",
  rootHandle: scope.candidateRootHandle,
  opinion: opinion ? { verdict: "insufficient", publicReason: "Initial review only." } : null,
});
const requiredAgentId = (value: string | undefined) => value ?? agentFail("fixture_missing");
const requiredValue = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("fixture_missing");
  return value;
};

function windowsHost() {
  return {
    schemaVersion: "1.0.0" as const,
    product: "pi-cli" as const,
    version: "1.12.0",
    mode: "supervised_host" as const,
    executableDigest: "a".repeat(64),
    configDigest: "b".repeat(64),
    credentialScope: "sestina_parent_lease" as const,
    retention: "host_managed_unknown" as const,
    execution: {
      schemaVersion: "2.0.0" as const,
      boundary: "windows_lpac_brokered_v1" as const,
      configurationId: "synthetic-pi-team",
      requestedModel: "synthetic-model",
      runtimeDigest: "c".repeat(64),
      network: {
        origin: "http://127.0.0.1:8123",
        maxConnections: 1,
        maxBytes: 8_388_608,
        maxDurationMs: 300_000,
      },
      authentication: {
        kind: "broker" as const,
        variable: "OPENAI_API_KEY" as const,
        credentialId: "synthetic-pi-team",
        generation: 1,
      },
    },
  };
}

async function teamSetup(mode: "parallel" | "independent" = "parallel") {
  const f = await agentFixture(true, JSON.stringify([
    { subject: "s1", group: "A", value: 2 },
    { subject: "s2", group: "A", value: 4 },
    { subject: "s3", group: "B", value: 12 },
  ]), "synthetic.json");
  const base = f.scope;
  const scope = parseAgentScope({
    ...base,
    host: windowsHost(),
    provider: { ...base.provider, locality: "external" },
    managedPi: { schemaVersion: "1.0.0", maxTokens: 100_000, maxDurationMs: 300_000 },
    collaboration: { schemaVersion: "1.0.0", mode, participants: mode === "independent" ? 3 : 5, depth: 1 },
    toolLimits: WORKFLOW_TOOL_LIMITS,
    tools: [...AGENT_TOOLS, ...TEAM_TOOLS, ...analysisTools],
    budget: { ...AGENT_DEFAULT_BUDGET, requests: 80, tools: 200, concurrency: 2 },
  });
  const run = f.runs.create({ requestId: `team-analysis-${mode}`, projectSessionId: "synthetic", goal: "Review an approved synthetic analysis with the team.", scope });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  const parent = f.runs.claim(run.id, "team-coordinator"), coordinator = f.runs.taskFence(parent, "task");
  expect(run.scope.managedPi).toBeDefined();
  const owner = f.runs.assignTask(coordinator, {
    taskId: "analysis-owner",
    purpose: "Complete the initial opinion, then run the approved analysis.",
    expectedOutput: "opinion",
    dependsOn: [],
    materials: scope.materials,
    tools: [...AGENT_TOOLS, ...analysisTools],
    requestLimit: 20,
    priority: 2,
    analysisOwner: true,
  });
  const checker = f.runs.assignTask(coordinator, {
    taskId: "analysis-checker",
    purpose: "Independently review the completed analysis and preserve methodological limits.",
    expectedOutput: "opinion",
    dependsOn: [owner.id],
    materials: scope.materials,
    tools: [...AGENT_TOOLS, "read_analysis"],
    requestLimit: 20,
    priority: 1,
  });
  const unrelated = mode === "parallel" ? f.runs.assignTask(coordinator, {
    taskId: "unrelated-checker",
    purpose: "Independent source check without an analysis dependency.",
    expectedOutput: "opinion",
    dependsOn: [],
    materials: scope.materials,
    tools: [...AGENT_TOOLS, "read_analysis"],
    requestLimit: 20,
    priority: 0,
  }) : undefined;
  const noRead = mode === "parallel" ? f.runs.assignTask(coordinator, {
    taskId: "same-run-no-read-checker",
    purpose: "A same-run dependent without the analysis read capability.",
    expectedOutput: "opinion",
    dependsOn: [owner.id],
    materials: scope.materials,
    tools: [...AGENT_TOOLS],
    requestLimit: 20,
    priority: 0,
  }) : undefined;
  return { f, scope, run, parent, coordinator, owner, checker, unrelated, noRead };
}

function addOpinion(f: Awaited<ReturnType<typeof teamSetup>>["f"], fence: AgentFence, scope: AgentScope, id: string) {
  return f.runs.candidate(fence, id, output(scope, true), [f.source.sourceRef]);
}

function buildPlan(
  f: Awaited<ReturnType<typeof teamSetup>>["f"],
  scope: AgentScope,
  run: Awaited<ReturnType<typeof teamSetup>>["run"],
  owner: Awaited<ReturnType<typeof teamSetup>>["owner"],
) {
  const material = scope.materials[0] ?? agentFail("fixture_missing"),
    code = createIsolatedAnalysisCode(parseAnalysisMethod(method)),
    identity = {
      schemaVersion: "1.0.0" as const,
      binding: {
        projectId: run.projectId, runId: run.id, taskId: owner.id, agentId: requiredAgentId(owner.agentId),
        goalRevision: run.goalRevision, grantRevision: f.runs.read(run.id).grantRevision,
        revocationEpoch: run.revocationEpoch, scopeHash: kernelHash(run.scope),
      },
      request: {
        artifactId: material.artifactId, revisionId: material.revisionId, format: "json" as const,
        method, dataDictionary: { value: "Synthetic value" }, code, expectedArtifacts: ["statistics.json"],
      },
      input: {
        digest: material.contentHash, originalDigest: f.source.material.original.digest,
        snapshotDigest: kernelBytesHash("synthetic execution input"), parser: f.source.material.parser,
        permissionVersion: material.permissionVersion, outbound: material.outbound,
      },
      code, codeDigest: kernelBytesHash(code), backend: "sestina-windows-lpac/1.0.0",
      environment: { runtimeExecutableDigest: "d".repeat(64), runtimeIdentityDigest: "e".repeat(64) },
      resources: { maxInputBytes: 2_097_152, maxOutputBytes: 1_048_576, timeoutMs: 5_000, memoryBytes: 268_435_456, cpuSeconds: 4 },
      profileDigest: "f".repeat(64),
      permissions: { read: "approved_input_snapshot" as const, write: "fixed_output_slots" as const, network: false as const, subprocesses: false as const },
    };
  return { ...identity, planId: `analysis_${kernelHash(identity)}` };
}

function prepareSyntheticAnalysis(
  f: Awaited<ReturnType<typeof teamSetup>>["f"],
  fence: AgentFence,
  plan: ReturnType<typeof buildPlan>,
) {
  const refs = [f.source.sourceRef],
    environment = {
      ...plan.environment,
      planId: plan.planId,
      profileDigest: plan.profileDigest,
      runtime: "python",
      dependencies: "standard_library_only",
    },
    identity = {
      schemaVersion: "1.0.0" as const,
      projectId: plan.binding.projectId, runId: plan.binding.runId, taskId: plan.binding.taskId,
      agentId: requiredAgentId(plan.binding.agentId), goalRevision: plan.binding.goalRevision,
      inputs: [{ materialId: plan.request.artifactId, revision: plan.request.revisionId,
        digest: plan.input.digest, originalDigest: plan.input.originalDigest, parser: plan.input.parser }],
      method: plan.request.method, codeDigest: plan.codeDigest, backend: plan.backend,
      environment,
      limits: { ...plan.resources, maxFiles: 4, maxProcesses: 1 },
      dataDictionary: plan.request.dataDictionary,
      permissions: { read: "approved_input_snapshot" as const, write: "managed_candidates" as const, network: false as const, subprocesses: false as const },
      expectedArtifacts: ["analysis.py", "analysis.ipynb", ...plan.request.expectedArtifacts],
      inputSnapshotDigest: plan.input.snapshotDigest,
    },
    prepared = createAnalysisExecutionManifest({ identity, status: "prepared", exitCode: null, artifacts: [], safeLog: [], unfinishedSteps: ["execution", "publication"] }),
    input = { name: "analysis_job", arguments: { manifest: prepared } },
    job = f.runs.reserveAnalysis(fence, plan.planId, input, refs);
  f.runs.dispatch(fence, job.id);
  return { refs, environment, identity, prepared, input, job };
}

function completeSyntheticAnalysis(
  f: Awaited<ReturnType<typeof teamSetup>>["f"],
  fence: AgentFence,
  scope: AgentScope,
  plan: ReturnType<typeof buildPlan>,
  publishNames?: string[],
) {
  const { refs, environment, identity, input, job } = prepareSyntheticAnalysis(f, fence, plan);
  const files = [
      { name: "analysis.py", text: plan.code },
      { name: "analysis.ipynb", text: createAnalysisNotebook(plan.code, "Synthetic reproduction only.") },
      { name: "statistics.json", text: JSON.stringify({ rows: 3, mean: 6 }) },
    ].map((file) => ({ ...file, digest: kernelBytesHash(file.text), bytes: Buffer.byteLength(file.text) })),
    manifest = createAnalysisExecutionManifest({ identity, status: "completed", exitCode: 0,
      artifacts: files.map(({ name, digest, bytes }) => ({ name, digest, bytes })), safeLog: [], unfinishedSteps: ["user_method_and_result_review"] }),
    outcome = {
      status: "completed", reason: null, statistics: { rows: 3, mean: 6 }, outputText: "Synthetic output.",
      outputDigest: kernelBytesHash("Synthetic output."), exitCode: 0, backend: plan.backend,
      environment, artifacts: files,
      isolationEvidence: { profileDigest: plan.profileDigest },
      executionEvidence: { codeDigest: plan.codeDigest, inputDigest: plan.input.snapshotDigest,
        profileDigest: plan.profileDigest, runtimeExecutableDigest: plan.environment.runtimeExecutableDigest,
        startedAt: "2026-10-11T00:00:00.000Z", endedAt: "2026-10-11T00:00:01.000Z",
        stdoutDigest: "1".repeat(64), stderrDigest: "2".repeat(64) },
      processedRows: 3, inputRows: 3, unprocessedRows: 0, safeLog: [],
    };
  f.runs.observe(fence, job.id, { outcome, manifest, elapsedMs: 30 });
  f.runs.settle(fence.runId, job.id);
  const completed = { job, manifest, files, refs, input },
    names = publishNames ?? [...files.map(file => file.name), "execution-manifest.json", "reproduction.json"];
  publishSyntheticAnalysisArtifacts(f, fence, scope, plan, completed, names);
  return completed;
}

function publishSyntheticAnalysisArtifacts(
  f: Awaited<ReturnType<typeof teamSetup>>["f"],
  fence: AgentFence,
  scope: AgentScope,
  plan: ReturnType<typeof buildPlan>,
  completed: ReturnType<typeof completeSyntheticAnalysis>,
  names: string[],
) {
  for (const name of names) {
    if (name === "execution-manifest.json") {
      f.runs.candidate(fence, `analysis-manifest:${plan.planId}`,
        { name, text: JSON.stringify(completed.manifest), rootHandle: scope.candidateRootHandle, opinion: null }, completed.refs);
      continue;
    }
    if (name === "reproduction.json") {
      f.runs.candidate(fence, `analysis-reproduction:${plan.planId}`,
        { name, text: JSON.stringify({ format: "sestina-reproduction", schemaVersion: "1.0.0",
          plan, jobAttemptId: completed.job.id, manifest: completed.manifest, files: [], inputReferences: completed.refs, notebookExecution: "not_executed" }),
          rootHandle: scope.candidateRootHandle, opinion: null }, completed.refs);
      continue;
    }
    const file = completed.files.find(item => item.name === name) ?? agentFail("fixture_missing");
    f.runs.candidate(fence, `analysis-file:${plan.planId}:${file.name}`,
      { name: file.name, text: file.text, rootHandle: scope.candidateRootHandle, opinion: null }, completed.refs);
  }
}

function recordAnalysisRead(
  f: Awaited<ReturnType<typeof teamSetup>>["f"],
  fence: AgentFence,
  plan: ReturnType<typeof buildPlan>,
  artifactName: string,
  completed: ReturnType<typeof completeSyntheticAnalysis>,
  options: { offset?: number; limit?: number } = {},
) {
  const file = completed.files.find((item) => item.name === artifactName) ?? agentFail("fixture_missing"),
    candidateId = `analysis-file:${plan.planId}:${artifactName}`,
    artifact = { name: artifactName, candidateId, digest: file.digest, bytes: file.bytes },
    analysisReference = { planId: plan.planId, artifactName },
    offset = options.offset ?? 0, limit = options.limit ?? 6000,
    read = f.runs.reserve(fence, `read-analysis-${fence.taskId}-${offset}-${limit}`, "tool", {
      name: "read_analysis", arguments: { planId: plan.planId, artifactName, offset, limit },
    }, completed.refs);
  f.runs.dispatch(fence, read.id);
  const result = {
    text: JSON.stringify({ planId: plan.planId, planDigest: kernelHash(plan), ownerTaskId: plan.binding.taskId,
      ownerAgentId: plan.binding.agentId, directionRevision: plan.binding.goalRevision,
      approvalMessageId: `approval_${plan.planId}`, attemptId: completed.job.id, jobAttemptId: completed.job.id,
      executionIdentity: completed.manifest.executionIdentity, codeDigest: plan.codeDigest, input: plan.input,
      status: "completed", artifact, analysisReference, text: file.text.slice(offset, offset + limit),
      nextOffset: offset + limit < file.text.length ? offset + limit : null }),
    sources: completed.refs, progressKey: `${completed.job.id}:${artifactName}:${offset}`,
  };
  f.runs.observe(fence, read.id, result);
  f.runs.settle(fence.runId, read.id);
  return artifact;
}

it("keeps team analysis behind managed Windows Pi while preserving single-run analysis scopes", async () => {
  const f = await agentFixture();
  try {
    const collaborative = {
      ...f.scope,
      host: windowsHost(),
      provider: { ...f.scope.provider, locality: "external" },
      managedPi: { schemaVersion: "1.0.0", maxTokens: 100_000, maxDurationMs: 300_000 },
      collaboration: { schemaVersion: "1.0.0", mode: "parallel", participants: 2, depth: 1 },
      toolLimits: WORKFLOW_TOOL_LIMITS,
      tools: [...AGENT_TOOLS, ...TEAM_TOOLS, ...analysisTools],
    };
    expect(parseAgentScope(collaborative).tools).toEqual(expect.arrayContaining([...analysisTools]));
    expect(() => parseAgentScope({ ...collaborative, managedPi: undefined })).toThrow();
    expect(() => parseAgentScope({ ...f.scope, tools: [...f.scope.tools, "read_analysis"] })).not.toThrow();
  } finally { await f.close(); }
});

it("binds one owner to the user-approved team plan and keeps execution owner-fenced", async () => {
  const { f, scope, run, parent, owner, coordinator } = await teamSetup();
  try {
    expect(owner.payload).toMatchObject({ analysisOwner: true, expectedOutput: "opinion" });
    expect(() => f.runs.assignTask(coordinator, {
      taskId: "second-analysis-owner", purpose: "Cannot execute a second owner plan.", expectedOutput: "opinion", dependsOn: [],
      materials: scope.materials, tools: [...AGENT_TOOLS, ...analysisTools], requestLimit: 10, priority: 0, analysisOwner: true,
    })).toThrow();

    const ownerFence = f.runs.taskFence(parent, owner.id);
    f.runs.beginTask(ownerFence);
    addOpinion(f, ownerFence, f.runs.scopeFor(ownerFence), "owner-initial-opinion");
    f.runs.completeTask(ownerFence);
    const reopenedOwner = f.runs.wakeTask(parent, owner.id);
    expect(reopenedOwner.payload.round).toBe(1);
    f.runs.beginTask(ownerFence);

    const material = scope.materials[0] ?? agentFail("fixture_missing");
    const code = createIsolatedAnalysisCode(parseAnalysisMethod(method));
    const identity = {
      schemaVersion: "1.0.0" as const,
      binding: {
        projectId: run.projectId, runId: run.id, taskId: owner.id, agentId: requiredAgentId(owner.agentId),
        goalRevision: run.goalRevision, grantRevision: f.runs.read(run.id).grantRevision, revocationEpoch: run.revocationEpoch, scopeHash: kernelHash(run.scope),
      },
      request: {
        artifactId: material.artifactId, revisionId: material.revisionId, format: "json" as const,
        method, dataDictionary: { value: "Synthetic value" }, code, expectedArtifacts: ["statistics.json"],
      },
      input: {
        digest: material.contentHash, originalDigest: f.source.material.original.digest, snapshotDigest: kernelBytesHash("synthetic execution input"),
        parser: f.source.material.parser, permissionVersion: material.permissionVersion, outbound: material.outbound,
      },
      code, codeDigest: kernelBytesHash(code), backend: "sestina-windows-lpac/1.0.0",
      environment: { runtimeExecutableDigest: "d".repeat(64), runtimeIdentityDigest: "e".repeat(64) },
      resources: { maxInputBytes: 2_097_152, maxOutputBytes: 1_048_576, timeoutMs: 5_000, memoryBytes: 268_435_456, cpuSeconds: 4 },
      profileDigest: "f".repeat(64),
      permissions: { read: "approved_input_snapshot" as const, write: "fixed_output_slots" as const, network: false as const, subprocesses: false as const },
    };
    const plan = { ...identity, planId: `analysis_${kernelHash(identity)}` };
    f.runs.saveAnalysisPlan(ownerFence, plan, [f.source.sourceRef]);
    f.runs.approveAnalysis(run.id, plan.planId, kernelHash(plan), "synthetic-user");
    expect(() => f.runs.authorizedAnalysis(f.runs.taskFence(parent, owner.id), plan.planId)).not.toThrow();
    expect(() => f.runs.authorizedAnalysis(f.runs.taskFence(parent, owner.id), plan.planId)).not.toThrow();
    expect(f.runs.analysisPlans(run.id).filter(x => x.plan.planId === plan.planId && x.approved)).toHaveLength(1);
    expect(() => f.runs.authorizedAnalysis(coordinator, plan.planId)).toThrow();
  } finally { await f.close(); }
});

it("treats a current unapproved owner plan as a legitimate user wait", async () => {
  const { f, scope, run, parent, owner } = await teamSetup();
  try {
    const ownerFence = f.runs.taskFence(parent, owner.id);
    f.runs.beginTask(ownerFence);
    const plan = buildPlan(f, scope, run, owner);
    f.runs.saveAnalysisPlan(ownerFence, plan, [f.source.sourceRef]);
    f.runs.updateTask(ownerFence, { state: "awaiting_user", waiting: "user" });

    const finished = f.runs.finish(parent);
    expect(finished).toMatchObject({ status: "awaiting_user", lastError: null });
    expect(f.runs.analysisPlans(run.id).find(item => item.plan.planId === plan.planId)).toMatchObject({
      current: true, approved: false, ownerTaskId: owner.id, directionRevision: run.goalRevision,
    });
  } finally { await f.close(); }
});

it("shows an actually executing approved owner analysis as running", async () => {
  const { f, scope, run, parent, owner } = await teamSetup();
  const ownerFence = f.runs.taskFence(parent, owner.id), broker = new ToolBroker(f.runs, ownerFence);
  let reopenedKernel: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  let enteredExecution!: () => void, rejectExecution!: (reason: Error) => void;
  let pending: Promise<unknown> | undefined;
  const entered = new Promise<void>(resolve => { enteredExecution = resolve; }),
    blocked = new Promise<never>((_resolve, reject) => { rejectExecution = reject; }),
    execution = vi.spyOn(analysisBackend, "runIsolatedAnalysis").mockImplementation(async () => {
      enteredExecution();
      return blocked;
    });
  try {
    f.runs.beginTask(ownerFence);
    const { planId: initialPlanId, ...planBase } = buildPlan(f, scope, run, owner), material = scope.materials[0] ?? agentFail("fixture_missing");
    void initialPlanId;
    const
      source = f.runs.workflowMaterial(run.id, material.artifactId),
      identity = { ...planBase, input: { ...planBase.input, snapshotDigest: kernelBytesHash(executionSnapshot(source, "json")) } },
      plan = { ...identity, planId: `analysis_${kernelHash(identity)}` };
    f.runs.saveAnalysisPlan(ownerFence, plan, [f.source.sourceRef]);
    f.runs.approveAnalysis(run.id, plan.planId, kernelHash(plan), "synthetic-user");

    pending = broker.call("live-analysis", "execute_analysis", { planId: plan.planId });
    await entered;
    const rawLive = f.runs.analysisPlans(run.id).find(item => item.plan.planId === plan.planId),
      live = analysisPlansForApplication(f.runs, run.id).find(item => item.plan.planId === plan.planId);
    expect(rawLive?.team?.execution.status).toBe("unknown");
    expect(live?.execution.state).toBe("dispatch_intent_saved");
    expect(live?.team?.execution.status).toBe("running");

    rejectExecution(new Error("synthetic-result-lost"));
    await expect(pending).rejects.toThrow();
    const unknown = analysisPlansForApplication(f.runs, run.id).find(item => item.plan.planId === plan.planId);
    expect(unknown?.team?.execution.status).toBe("unknown");
    expect(f.runs.budget(run.id).analysis).toMatchObject({ jobs: 1, unknownJobs: 1 });
    expect(execution).toHaveBeenCalledTimes(1);

    f.k.close();
    reopenedKernel = await openResearchDeliberationKernel(f.root, f.options);
    f.k = reopenedKernel;
    f.runs = await f.k.agentRuns(f.cap);
    const reopened = analysisPlansForApplication(f.runs, run.id).find(item => item.plan.planId === plan.planId);
    expect(reopened?.team?.execution.status).toBe("unknown");
    expect(f.runs.repository.records(run.id, "attempt").filter(item => item.payload.requestId === `analysis:${plan.planId}`)).toHaveLength(1);
  } finally {
    rejectExecution(new Error("synthetic-test-cleanup"));
    await pending?.catch(() => undefined);
    execution.mockRestore();
    reopenedKernel?.close();
    await f.close();
  }
});

it("shares only completed, approved owner artifacts with same-run dependents after the blind first round", async () => {
  const { f, scope, run, parent, owner, checker, unrelated } = await teamSetup("independent");
  try {
    const ownerFence = f.runs.taskFence(parent, owner.id), checkerFence = f.runs.taskFence(parent, checker.id);
    f.runs.beginTask(ownerFence);
    addOpinion(f, ownerFence, f.runs.scopeFor(ownerFence), "owner-initial-opinion");
    f.runs.completeTask(ownerFence);
    const plan = buildPlan(f, scope, run, owner);
    expect(() => f.runs.saveAnalysisPlan(ownerFence, plan, [f.source.sourceRef])).toThrow();
    expect(() => f.runs.readSharedCandidate(checkerFence, "owner-initial-opinion")).toThrow();
    f.runs.beginTask(checkerFence);
    addOpinion(f, checkerFence, f.runs.scopeFor(checkerFence), "checker-initial-opinion");
    f.runs.completeTask(checkerFence);
    expect(f.runs.independentHidden(run.id)).toBe(false);

    const parentCoordinator = f.runs.taskFence(parent, "task");
    f.runs.routeMessage(parentCoordinator, "wake-analysis-owner", {
      recipientId: owner.agentId, kind: "question", body: "Initial opinions are complete. Propose the analysis plan.",
      sourceRefs: [], replyTo: null, disputeId: null,
    });
    f.runs.beginTask(ownerFence);
    f.runs.saveAnalysisPlan(ownerFence, plan, [f.source.sourceRef]);
    f.runs.approveAnalysis(run.id, plan.planId, kernelHash(plan), "synthetic-user");
    expect(() => f.runs.analysisForRead(checkerFence, plan.planId)).toThrow();
    if (unrelated) expect(() => f.runs.analysisForRead(f.runs.taskFence(parent, unrelated.id), plan.planId)).toThrow();
    expect(() => f.runs.analysisForRead(ownerFence, plan.planId)).toThrow();

    const checkerAfterOwner = f.runs.taskFence(parent, checker.id);
    expect(() => f.runs.analysisReadGrant(checkerAfterOwner, plan.planId)).toThrow();
  } finally { await f.close(); }
});

it("publishes one completed owner execution as read-scoped artifacts and verified summary references", async () => {
  const { f, scope, run, parent, owner, checker, unrelated, noRead } = await teamSetup();
  try {
    const ownerFence = f.runs.taskFence(parent, owner.id),
      checkerFence = f.runs.taskFence(parent, checker.id),
      unrelatedFence = unrelated && f.runs.taskFence(parent, unrelated.id);
    f.runs.beginTask(ownerFence);
    addOpinion(f, ownerFence, f.runs.scopeFor(ownerFence), "owner-initial-opinion");
    f.runs.completeTask(ownerFence);
    f.runs.wakeTask(parent, owner.id);
    f.runs.beginTask(ownerFence);

    const plan = buildPlan(f, scope, run, owner);
    f.runs.saveAnalysisPlan(ownerFence, plan, [f.source.sourceRef]);
    f.runs.approveAnalysis(run.id, plan.planId, kernelHash(plan), "synthetic-user");
    const completed = completeSyntheticAnalysis(f, ownerFence, f.runs.scopeFor(ownerFence), plan);
    const budgetAfterExecution = f.runs.budget(run.id).analysis as { jobs: number; artifacts: number; unknownJobs: number };
    expect(budgetAfterExecution).toMatchObject({ jobs: 1, unknownJobs: 0 });
    expect(budgetAfterExecution.artifacts).toBeGreaterThanOrEqual(5);
    const duplicateJob = f.runs.reserveAnalysis(ownerFence, plan.planId, completed.input, completed.refs);
    expect(duplicateJob.id).toBe(completed.job.id);
    expect((f.runs.budget(run.id).analysis as { jobs: number }).jobs).toBe(1);
    expect(f.runs.analysisReadGrant(ownerFence, plan.planId)).toMatchObject({
      planDigest: kernelHash(plan), ownerTaskId: owner.id, ownerAgentId: owner.agentId,
      attemptId: completed.job.id, executionIdentity: completed.manifest.executionIdentity,
    });
    const executionRecord = f.runs.repository.record(run.id, "attempt", completed.job.id) ?? agentFail("fixture_missing"),
      legacyTeamRecord: AgentRecord = { ...executionRecord, schemaVersion: AGENT_SCHEMA },
      originalRecords = f.runs.repository.records.bind(f.runs.repository);
    delete legacyTeamRecord.taskId;
    delete legacyTeamRecord.agentId;
    const expectRejectedOwner = (invalidOwner: AgentRecord) => {
      const mocked = vi.spyOn(f.runs.repository, "records").mockImplementation((runId, kind) => {
        const records = originalRecords(runId, kind);
        return runId === run.id && kind === "attempt"
          ? records.map(record => record.id === executionRecord.id ? invalidOwner : record)
          : records;
      });
      try { expect(() => f.runs.analysisReadGrant(ownerFence, plan.planId)).toThrow(/source_changed/); }
      finally { mocked.mockRestore(); }
    };
    expectRejectedOwner(legacyTeamRecord);
    expectRejectedOwner({ ...executionRecord, agentId: "foreign-agent" });

    recordAnalysisRead(f, ownerFence, plan, "statistics.json", completed, { offset: 1, limit: 1 });
    const statisticsRecord = f.runs.repository.record(run.id, "candidate", `analysis-file:${plan.planId}:statistics.json`) ?? agentFail("fixture_missing");
    const originalRecord = f.runs.repository.record.bind(f.runs.repository), foreignStatisticsRecord = { ...statisticsRecord, agentId: "foreign-reviewer" },
      candidateMock = vi.spyOn(f.runs.repository, "record").mockImplementation((runId, kind, recordId) =>
        runId === run.id && kind === "candidate" && recordId === statisticsRecord.id
          ? foreignStatisticsRecord
          : originalRecord(runId, kind, recordId));
    try { expect(() => f.runs.analysisReadGrant(ownerFence, plan.planId)).toThrow(/source_changed/); }
    finally { candidateMock.mockRestore(); }
    const summaryInput = {
      ...output(f.runs.scopeFor(ownerFence), true),
      text: "# Analysis summary\n\nThe approved synthetic run returned a mean of 6; interpretation remains subject to review.",
      analysisRefs: [{ planId: plan.planId, artifactName: "statistics.json" }],
    };
    expect(() => f.runs.candidate(ownerFence, "owner-analysis-summary", summaryInput, completed.refs)).toThrow();
    recordAnalysisRead(f, ownerFence, plan, "statistics.json", completed);
    const summary = f.runs.candidate(ownerFence, "owner-analysis-summary", summaryInput, completed.refs);
    expect(summary.payload.analysisRefs).toEqual([expect.objectContaining({
      runId: run.id, planId: plan.planId, ownerTaskId: owner.id, ownerAgentId: owner.agentId,
      attemptId: completed.job.id, candidateId: `analysis-file:${plan.planId}:statistics.json`,
      digest: completed.files.find(file => file.name === "statistics.json")?.digest,
    })]);

    f.runs.completeTask(ownerFence);
    f.runs.beginTask(checkerFence);
    recordAnalysisRead(f, checkerFence, plan, "statistics.json", completed, { offset: 1, limit: 1 });
    expect(() => f.runs.readSharedCandidate(checkerFence, summary.id, 0, 6000)).toThrow();
    const artifact = recordAnalysisRead(f, checkerFence, plan, "statistics.json", completed),
      raw = f.runs.readSharedCandidate(checkerFence, artifact.candidateId, 0, 6000),
      linked = f.runs.readSharedCandidate(checkerFence, summary.id, 0, 6000);
    expect(raw.text).toBe(completed.files.find(file => file.name === "statistics.json")?.text);
    expect(linked.analysisRefs).toEqual(summary.payload.analysisRefs);
    expect(() => f.runs.readSharedCandidate(checkerFence, artifact.candidateId, 0, 0)).toThrow();
    expect(() => f.runs.analysisReadGrant(checkerFence, plan.planId)).not.toThrow();
    expect(() => f.runs.readSharedCandidate(requiredValue(unrelatedFence), artifact.candidateId)).toThrow();
    const noReadFence = noRead && f.runs.taskFence(parent, noRead.id);
    expect(() => f.runs.analysisReadGrant(requiredValue(noReadFence), plan.planId)).toThrow();
    expect(() => f.runs.readSharedCandidate(requiredValue(noReadFence), artifact.candidateId)).toThrow();
    const foreign = f.runs.create({ requestId: "foreign-analysis-reader", projectSessionId: "synthetic", goal: "A different parent run", scope });
    f.runs.approve(foreign.id, foreign.revision, "synthetic-user");
    const foreignFence = f.runs.claim(foreign.id, "foreign-coordinator");
    expect(() => f.runs.readSharedCandidate(foreignFence, artifact.candidateId)).toThrow();

    f.runs.updateTask(checkerFence, { state: "failed" });
    const afterCheckerFailure = f.runs.analysisPlans(run.id).find(item => item.plan.planId === plan.planId);
    expect(afterCheckerFailure).toMatchObject({ current: true, approved: true, execution: { artifactsIntegrity: "verified" } });
    expect(afterCheckerFailure?.execution.artifacts.map(item => item.name)).toContain("statistics.json");
    expect(afterCheckerFailure?.team).toMatchObject({
      ownerTaskId: owner.id,
      ownerAgentId: owner.agentId,
      directionRevision: plan.binding.goalRevision,
      approvalMessageId: `approval_${plan.planId}`,
      execution: { status: "completed", jobAttemptId: completed.job.id, executionIdentity: completed.manifest.executionIdentity },
    });
    expect(afterCheckerFailure?.team?.artifacts.find(item => item.name === "statistics.json")).toMatchObject({
      candidateId: `analysis-file:${plan.planId}:statistics.json`, referencedByCandidateIds: [summary.id],
    });

    const currentRun = f.runs.read(run.id);
    f.runs.direction(run.id, currentRun.goalRevision, "Revise the team's interpretation boundary.", currentRun.scope, "synthetic-user", "direction-after-analysis");
    const historical = f.runs.analysisPlans(run.id).find(item => item.plan.planId === plan.planId);
    expect(historical).toMatchObject({ current: false, approved: true, ownerTaskId: owner.id,
      ownerAgentId: owner.agentId, directionRevision: plan.binding.goalRevision,
      approval: { messageId: `approval_${plan.planId}`, planDigest: kernelHash(plan) },
      execution: { attemptId: completed.job.id, state: "settled", artifactsIntegrity: "verified" } });
    expect(historical?.execution.artifacts.map(item => item.name)).toContain("statistics.json");
    expect(historical?.team?.execution).toMatchObject({ status: "completed", jobAttemptId: completed.job.id, executionIdentity: completed.manifest.executionIdentity });
    expect(historical?.team?.artifacts.find(item => item.name === "statistics.json")?.referencedByCandidateIds).toContain(summary.id);
    expect(() => f.runs.readAnalysisPlan(run.id, plan.planId)).toThrow();
    expect(() => f.runs.analysisForRead(ownerFence, plan.planId)).toThrow();
  } finally { await f.close(); }
});

it("keeps an unknown team analysis job fenced, idempotent, and charged to the parent budget", async () => {
  const { f, scope, run, parent, owner } = await teamSetup();
  try {
    const ownerFence = f.runs.taskFence(parent, owner.id);
    f.runs.beginTask(ownerFence);
    addOpinion(f, ownerFence, f.runs.scopeFor(ownerFence), "owner-initial-opinion");
    f.runs.completeTask(ownerFence);
    f.runs.wakeTask(parent, owner.id);
    f.runs.beginTask(ownerFence);
    const plan = buildPlan(f, scope, run, owner);
    f.runs.saveAnalysisPlan(ownerFence, plan, [f.source.sourceRef]);
    f.runs.approveAnalysis(run.id, plan.planId, kernelHash(plan), "synthetic-user");
    const pending = prepareSyntheticAnalysis(f, ownerFence, plan);
    f.runs.observe(ownerFence, pending.job.id, null, "analysis_result_unknown");
    expect(() => f.runs.analysisReadGrant(ownerFence, plan.planId)).toThrow(/operation_unknown/);
    let reserveError: unknown;
    try { f.runs.reserveAnalysis(ownerFence, plan.planId, pending.input, pending.refs); }
    catch (error) { reserveError = error; }
    expect(reserveError).toMatchObject({ code: "operation_unknown" });
    expect(() => f.runs.dispatch(ownerFence, pending.job.id)).toThrow();
    expect(f.runs.repository.records(run.id, "attempt").filter(record => record.payload.requestId === `analysis:${plan.planId}`)).toHaveLength(1);
    expect(f.runs.budget(run.id).analysis).toMatchObject({ jobs: 1, unknownJobs: 1 });
  } finally { await f.close(); }
});

it("resumes partial publication of the same settled analysis job after reopening", async () => {
  const { f, scope, run, parent, owner } = await teamSetup();
  let reopenedKernel: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const ownerFence = f.runs.taskFence(parent, owner.id);
    f.runs.beginTask(ownerFence);
    addOpinion(f, ownerFence, f.runs.scopeFor(ownerFence), "owner-initial-opinion");
    f.runs.completeTask(ownerFence);
    f.runs.wakeTask(parent, owner.id);
    f.runs.beginTask(ownerFence);
    const plan = buildPlan(f, scope, run, owner);
    f.runs.saveAnalysisPlan(ownerFence, plan, [f.source.sourceRef]);
    f.runs.approveAnalysis(run.id, plan.planId, kernelHash(plan), "synthetic-user");

    const completed = completeSyntheticAnalysis(f, ownerFence, f.runs.scopeFor(ownerFence), plan, ["analysis.py"]),
      budgetBefore = f.runs.budget(run.id).analysis,
      jobAttempts = () => f.runs.repository.records(run.id, "attempt").filter(record => record.payload.requestId === `analysis:${plan.planId}`);
    expect(() => f.runs.analysisReadGrant(ownerFence, plan.planId)).toThrow(/source_missing/);
    expect(jobAttempts()).toHaveLength(1);

    f.runs.stop(run.id, "pause");
    expect(f.runs.finishStop(run.id).status).toBe("paused");
    f.k.close();
    reopenedKernel = await openResearchDeliberationKernel(f.root, f.options);
    f.runs = await reopenedKernel.agentRuns(f.cap);
    const resumedParent = f.runs.claim(run.id, "team-coordinator"),
      resumedOwner = f.runs.taskFence(resumedParent, owner.id);
    f.runs.beginTask(resumedOwner);
    publishSyntheticAnalysisArtifacts(f, resumedOwner, f.runs.scopeFor(resumedOwner), plan, completed,
      [...completed.files.map(file => file.name).filter(name => name !== "analysis.py"), "execution-manifest.json", "reproduction.json"]);

    const grant = f.runs.analysisReadGrant(resumedOwner, plan.planId),
      jobsAfter = jobAttempts();
    expect(grant.attemptId).toBe(completed.job.id);
    expect(grant.executionIdentity).toBe(completed.manifest.executionIdentity);
    expect(grant.artifacts.map(artifact => artifact.name)).toEqual(expect.arrayContaining(["analysis.py", "statistics.json"]));
    expect(jobsAfter).toHaveLength(1);
    expect(jobsAfter[0]?.id).toBe(completed.job.id);
    expect(jobsAfter[0]?.payload.state).toBe("settled");
    expect(f.runs.budget(run.id).analysis).toMatchObject({
      jobs: budgetBefore?.jobs,
      elapsedMsKnown: budgetBefore?.elapsedMsKnown,
      unknownJobs: budgetBefore?.unknownJobs,
      reservedExecutionMs: budgetBefore?.reservedExecutionMs,
    });
  } finally {
    reopenedKernel?.close();
    await f.close();
  }
});

it("rejects forged analysis references and preserves verified references on an opinion candidate", async () => {
  const { f, parent, owner, checker } = await teamSetup();
  try {
    const ownerFence = f.runs.taskFence(parent, owner.id), checkerFence = f.runs.taskFence(parent, checker.id);
    f.runs.beginTask(ownerFence);
    addOpinion(f, ownerFence, f.runs.scopeFor(ownerFence), "owner-initial-opinion");
    f.runs.completeTask(ownerFence);
    const refs = [{ planId: "analysis_forged", artifactName: "statistics.json" }];
    f.runs.beginTask(checkerFence);
    expect(() => f.runs.candidate(checkerFence, "forged-summary", {
      ...output(f.runs.scopeFor(checkerFence), true), analysisRefs: refs,
    }, [f.source.sourceRef])).toThrow();
  } finally { await f.close(); }
});

it.each(["cancelled-during-stop", "cancelled-before-stop", "lost-result"] as const)(
  "recovers an interrupted team job without queuing its cancelled assignments: %s",
  async scenario => {
    const { f, scope, run, parent, owner, checker, unrelated } = await teamSetup();
    try {
      const fence = f.runs.taskFence(parent, owner.id);
      f.runs.beginTask(fence);
      addOpinion(f, fence, f.runs.scopeFor(fence), "owner-initial-opinion");
      f.runs.completeTask(fence);
      f.runs.wakeTask(parent, owner.id);
      f.runs.beginTask(fence);
      const plan = buildPlan(f, scope, run, owner);
      f.runs.saveAnalysisPlan(fence, plan, [f.source.sourceRef]);
      f.runs.approveAnalysis(run.id, plan.planId, kernelHash(plan), "synthetic-user");
      const { identity, job } = prepareSyntheticAnalysis(f, fence, plan);
      if (scenario !== "cancelled-before-stop") f.runs.stop(run.id, "pause");
      if (scenario !== "lost-result") {
        const manifest = createAnalysisExecutionManifest({
          identity, status: "cancelled", exitCode: 122, artifacts: [], safeLog: [], unfinishedSteps: ["execution"],
        });
        f.runs.observe(fence, job.id, {
          outcome: { status: "cancelled", reason: "cancelled", exitCode: 122, artifacts: [] },
          manifest, elapsedMs: 53,
        });
        f.runs.settle(run.id, job.id);
      }
      if (scenario === "cancelled-before-stop") f.runs.stop(run.id, "pause");
      const result = f.runs.finishStop(run.id);
      const state = (id: string) => f.runs.teamTasks(run.id).find(t => t.id === id)?.payload.state;
      expect(result.status).toBe(scenario === "lost-result" ? "uncertain" : "paused");
      expect(f.runs.budget(run.id).analysis).toMatchObject({ jobs: 1, unknownJobs: scenario === "lost-result" ? 1 : 0 });
      expect(state(unrelated!.id)).toBe("queued");
      if (scenario === "lost-result") {
        expect(state(owner.id)).toBe("awaiting_user");
        expect(() => f.runs.claim(run.id, "must-not-replay")).toThrow("operation_unknown");
      } else if (scenario === "cancelled-before-stop") {
        expect(state(owner.id)).toBe("queued");
      } else {
        expect(state(owner.id)).toBe("cancelled");
        expect(state(checker.id)).toBe("cancelled");
        expect(f.runs.teamTasks(run.id).find(t => t.agentId === "coordinator")?.payload.state).toBe("cancelled");
        const resumed = f.runs.claim(run.id, "explicit-resume");
        expect(state(owner.id)).toBe("queued");
        f.runs.stop(resumed.runId, "pause");
        expect(f.runs.finishStop(run.id).status).toBe("paused");
        expect(state(owner.id)).toBe("queued");
        expect(f.runs.budget(run.id).analysis).toMatchObject({ jobs: 1, unknownJobs: 0 });
      }
    } finally { await f.close(); }
  },
);
