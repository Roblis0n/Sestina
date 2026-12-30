import { it, expect, vi } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AGENT_SYSTEM, AGENT_TOOL_DEFINITIONS, ToolBroker, RequestBroker, AgentRunService, type AgentCapabilities, type AgentResponse, type AgentRuntimeAdapter, type RuntimeContext } from "@sestina/application";
import {
  AGENT_TOOLS,
  TEAM_TOOLS,
  createIsolatedAnalysisCode,
  kernelBytesHash,
  kernelHash,
  openResearchDeliberationKernel,
  parseAgentScope,
  parseAnalysisMethod,
  WORKFLOW_TOOL_LIMITS,
  type AgentScope,
} from "@sestina/core";
import { syntheticTeamTransport } from "./synthetic-team.js";
import { agentFixture } from "./agent-fixture.js";

it("W15 an explicitly approved two-participant team completes with one worker and one shared budget", async () => {
  const f = await agentFixture();
  let service: AgentRunService | undefined;
  try {
    const scope: AgentScope = {
      ...f.scope,
      collaboration: { schemaVersion: "1.0.0", mode: "parallel", participants: 2, depth: 1 },
      tools: [...f.scope.tools, ...TEAM_TOOLS],
    };
    const run = f.runs.create({ requestId: "two-participants", projectSessionId: "s", goal: "Check one source", scope });
    f.runs.approve(run.id, run.revision, "user");
    service = new AgentRunService(f.runs, {
      identity: () => Promise.resolve(scope.provider),
      send: (body, _identity, _signal, before, sent) => {
        before(); sent();
        const request = JSON.parse(body) as unknown as {
          messages: {
            role: string;
            content?: string;
            tool_calls?: { function: { name: string } }[];
          }[];
        };
        const userMessage = request.messages.find((message) => message.role === "user");
        if (typeof userMessage?.content !== "string") {
          throw new Error("Synthetic runtime expected the agent user message.");
        }
        const initial = JSON.parse(userMessage.content) as unknown as { goal: string },
          goal = JSON.parse(initial.goal) as unknown as { execution: { agentId: string } },
          agent = goal.execution.agentId,
          calls = request.messages.flatMap((message) => message.tool_calls ?? []).map((call) => call.function.name),
          material = scope.materials[0];
        if (!material) throw new Error("Synthetic runtime expected an approved source material.");
        const next = (name: string, args: AgentResponse["calls"][number]["arguments"]): AgentResponse => ({
          text: "Synthetic two-participant verification", calls: [{ id: `step-${calls.length}`, name, arguments: args }],
          finish: "toolUse" as const, tokens: 10,
        });
        if (agent === "coordinator" && !calls.includes("assign_task")) return Promise.resolve(next("assign_task", {
          taskId: "one", purpose: "Verify assigned source", expectedOutput: "opinion", dependsOn: [],
          materials: scope.materials.map((material) => ({
            artifactId: material.artifactId,
            revisionId: material.revisionId,
            fragmentIds: material.fragmentIds,
            contentHash: material.contentHash,
            permissionVersion: material.permissionVersion,
            outbound: material.outbound,
          })),
          tools: [...f.scope.tools, "complete_task"], requestLimit: 4, priority: 0,
        }));
        if (agent === "coordinator" && !calls.includes("yield_task")) return Promise.resolve(next("yield_task", { waiting: "dependencies" }));
        if (!calls.includes("read_source")) return Promise.resolve(next("read_source", {
          artifactId: material.artifactId, revisionId: material.revisionId, fragmentId: "fragment-1", offset: 0, limit: 6000,
        }));
        if (!calls.includes("submit_opinion")) return Promise.resolve(next("submit_opinion", {
          name: `${agent.replace(":", "-")}.md`, text: "Synthetic association only; causation is not established.", rootHandle: scope.candidateRootHandle,
          sources: [`${material.artifactId}:${material.revisionId}:fragment-1`], verdict: "insufficient", publicReason: "Observational evidence",
        }));
        return Promise.resolve(next("complete_task", {}));
      },
    });
    service.start(run.id);
    await service.wait(run.id);
    expect(f.runs.read(run.id).status, f.runs.read(run.id).lastError ?? "output status").toBe("completed");
    expect(f.runs.teamTasks(run.id)).toHaveLength(2);
    expect(f.runs.budget(run.id).requests).toBe(8);
  } finally { service?.close(); await f.close(); }
});

it("does not wake a completed coordinator for a persisted analysis approval", async () => {
  const f = await agentFixture();
  let service: AgentRunService | undefined;
  try {
    const analysisTools = ["propose_analysis", "execute_analysis", "read_analysis"] as const;
    const scope: AgentScope = {
      ...f.scope,
      provider: { ...f.scope.provider, locality: "external" },
      host: {
        schemaVersion: "1.0.0",
        product: "pi-cli",
        version: "1.12.0",
        mode: "supervised_host",
        executableDigest: "a".repeat(64),
        configDigest: "b".repeat(64),
        credentialScope: "sestina_parent_lease",
        retention: "host_managed_unknown",
        execution: {
          schemaVersion: "2.0.0",
          boundary: "windows_lpac_brokered_v1",
          configurationId: "synthetic-team-analysis",
          requestedModel: "synthetic-model",
          runtimeDigest: "c".repeat(64),
          network: { origin: "http://127.0.0.1:8123", maxConnections: 1, maxBytes: 8_388_608, maxDurationMs: 300_000 },
          authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic-team-analysis", generation: 1 },
        },
      },
      collaboration: { schemaVersion: "1.0.0", mode: "parallel", participants: 2, depth: 1 },
      managedPi: { schemaVersion: "1.0.0", maxTokens: 100_000, maxDurationMs: 300_000 },
      toolLimits: WORKFLOW_TOOL_LIMITS,
      tools: [...AGENT_TOOLS, ...TEAM_TOOLS, ...analysisTools],
      budget: { ...f.scope.budget, requests: 20, tools: 60, concurrency: 2 },
    };
    const run = f.runs.create({ requestId: "approval-does-not-wake-team", projectSessionId: "s", goal: "Verify coordinator completion with a persisted approval record", scope });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    let approvalRecordId = "";

    const supported = {
      support: "supported" as const,
      evidence: "probed_synthetic" as const,
      version: "test",
      testEvidence: "tests/agent-cycle/team-runtime.test.ts",
    };
    const unsupported = { ...supported, support: "unsupported" as const };
    const capabilities: AgentCapabilities = {
      start: supported,
      events: supported,
      steer: unsupported,
      cancel: supported,
      resume: supported,
      usage: supported,
      permissions: supported,
      arbitraryCode: unsupported,
      hostLifecycle: supported,
    };
    let coordinatorStarts = 0;
    let callSequence = 0;
    class ScriptedRuntime implements AgentRuntimeAdapter {
      private disposed = false;

      describeCapabilities() { return capabilities; }
      steer() { return { status: "unsupported" as const }; }
      pause() { return { status: "requested" as const }; }
      cancel() { return { status: "requested" as const }; }
      dispose() { this.disposed = true; }
      async resume(context: RuntimeContext) { await this.start(context); }
      async start(context: RuntimeContext) {
        if (this.disposed) return;
        const execution = (JSON.parse(context.goal) as unknown as { execution: { agentId: string } }).execution,
          agentId = execution.agentId;
        if (agentId === "coordinator" && ++coordinatorStarts > 2) return;
        const invoke = async (name: string, arguments_: Record<string, unknown>) => {
          const id = `approval-wake-${++callSequence}`,
            result = await context.tools.call(id, name, arguments_);
          const action = context.afterTool?.(id, name, false);
          if (action === "pause") return undefined;
          return result;
        };
        const material = scope.materials[0];
        if (!material) throw new Error("Synthetic runtime expected an approved source material.");
        if (agentId === "coordinator") {
          const owner = f.runs.teamTasks(run.id).find((task) => task.agentId === "worker:analysis-owner");
          if (!owner) {
            await invoke("assign_task", {
              taskId: "analysis-owner",
              purpose: "Save an opinion and create an approved analysis plan.",
              expectedOutput: "opinion",
              dependsOn: [],
              materials: scope.materials,
              tools: scope.tools.filter((tool) => tool !== "assign_task"),
              requestLimit: 12,
              priority: 0,
              analysisOwner: true,
            });
            await invoke("yield_task", { waiting: "dependencies" });
            return;
          }
          const read = await invoke("read_source", {
            artifactId: material.artifactId,
            revisionId: material.revisionId,
            fragmentId: "fragment-1",
            offset: 0,
            limit: 6000,
          });
          if (!read) throw new Error("Coordinator source read paused unexpectedly.");
          const sourceKey = (JSON.parse(read.text) as unknown as { sourceKey: string }).sourceKey;
          await invoke("submit_opinion", {
            name: "协调者汇总.md",
            text: "Synthetic summary; the user retains formal decision authority.",
            rootHandle: scope.candidateRootHandle,
            sources: [sourceKey],
            verdict: "insufficient",
            publicReason: "Synthetic scheduler regression evidence only.",
          });
          await invoke("complete_task", {});
          return;
        }

        const read = await invoke("read_source", {
          artifactId: material.artifactId,
          revisionId: material.revisionId,
          fragmentId: "fragment-1",
          offset: 0,
          limit: 6000,
        });
        if (!read) throw new Error("Analysis owner source read paused unexpectedly.");
        const sourceKey = (JSON.parse(read.text) as unknown as { sourceKey: string }).sourceKey;
        await invoke("submit_opinion", {
          name: "负责人意见.md",
          text: "Synthetic owner opinion before analysis authorization.",
          rootHandle: scope.candidateRootHandle,
          sources: [sourceKey],
          verdict: "insufficient",
          publicReason: "The analysis plan has not been executed.",
        });

        const ownerFence = context.tools.fence;
        if (!ownerFence.taskId || !ownerFence.agentId) {
          throw new Error("Analysis owner is missing its assigned task fence.");
        }
        const currentRun = f.runs.read(run.id),
          method = parseAnalysisMethod({
            schemaVersion: "1.0.0",
            id: "descriptive-statistics",
            version: "1.0.0",
            variables: { subject: "subject", group: "group", value: "value" },
            missing: "exclude_value_keep_record",
            duplicates: "subject_group_value_keep_first",
            seed: 0,
          }),
          code = createIsolatedAnalysisCode(method),
          identity = {
            schemaVersion: "1.0.0" as const,
            binding: {
              projectId: currentRun.projectId,
              runId: currentRun.id,
              taskId: ownerFence.taskId,
              agentId: ownerFence.agentId,
              goalRevision: currentRun.goalRevision,
              grantRevision: currentRun.grantRevision,
              revocationEpoch: currentRun.revocationEpoch,
              scopeHash: kernelHash(currentRun.scope),
            },
            request: {
              artifactId: material.artifactId,
              revisionId: material.revisionId,
              format: "json" as const,
              method,
              dataDictionary: { value: "Synthetic value" },
              code,
              expectedArtifacts: ["statistics.json"],
            },
            input: {
              digest: material.contentHash,
              originalDigest: f.source.material.original.digest,
              snapshotDigest: kernelBytesHash("synthetic execution input"),
              parser: f.source.material.parser,
              permissionVersion: material.permissionVersion,
              outbound: material.outbound,
            },
            code,
            codeDigest: kernelBytesHash(code),
            backend: "sestina-windows-lpac/1.0.0",
            environment: { runtimeExecutableDigest: "d".repeat(64), runtimeIdentityDigest: "e".repeat(64) },
            resources: { maxInputBytes: 2_097_152, maxOutputBytes: 1_048_576, timeoutMs: 5_000, memoryBytes: 268_435_456, cpuSeconds: 4 },
            profileDigest: "f".repeat(64),
            permissions: { read: "approved_input_snapshot" as const, write: "fixed_output_slots" as const, network: false as const, subprocesses: false as const },
          },
          plan = { ...identity, planId: `analysis_${kernelHash(identity)}` };
        f.runs.saveAnalysisPlan(ownerFence, plan, [f.source.sourceRef]);
        approvalRecordId = `approval_${plan.planId}`;
        f.runs.approveAnalysis(run.id, plan.planId, kernelHash(plan), "synthetic-user");
        await invoke("complete_task", {});
      }
    }

    service = new AgentRunService(
      f.runs,
      { identity: async () => scope.provider, send: async () => { throw new Error("scripted_runtime_does_not_use_provider_transport"); } },
      () => new ScriptedRuntime(),
    );
    service.start(run.id);
    const result = await service.wait(run.id),
      approval = f.runs.repository.record(run.id, "message", approvalRecordId);
    expect(coordinatorStarts).toBe(2);
    expect(result.run.status).toBe("completed");
    expect(approval).toMatchObject({ schemaVersion: "1.0.0", payload: { kind: "analysis_approval", recipientId: "coordinator", status: "persisted" } });
  } finally { await service?.quiesce(); await f.close(); }
});

it("W15 independent task scopes, duplicate call IDs and parent budget", async () => {
  const f = await agentFixture();
  try {
    const scope = {
      ...f.scope,
      collaboration: {
        schemaVersion: "1.0.0",
        mode: "parallel",
        participants: 3,
        depth: 1,
      },
      budget: { ...f.scope.budget, concurrency: 2 },
      tools: [
        ...f.scope.tools,
        "assign_task",
        "send_message",
        "read_messages",
        "read_candidate",
        "yield_task",
        "complete_task",
      ],
    };
    const run = f.runs.create({
      requestId: "team",
      projectSessionId: "s",
      goal: "Check sources",
      scope,
    });
    f.runs.approve(run.id, run.revision, "user");
    const leader = f.runs.claim(run.id, "leader");
    const coordinator = f.runs.taskFence(leader, "task");
    const assign = (taskId: string, dependsOn: string[] = []) =>
      f.runs.assignTask(coordinator, {
        taskId,
        purpose: taskId,
        expectedOutput: "opinion",
        dependsOn,
        materials: f.scope.materials,
        tools: f.scope.tools,
        requestLimit: 4,
        priority: 0,
      });
    assign("a");
    assign("b");
    const fa = f.runs.taskFence(leader, "a"),
      fb = f.runs.taskFence(leader, "b");
    f.runs.beginTask(fa);
    f.runs.beginTask(fb);
    const a = new ToolBroker(f.runs, fa),
      b = new ToolBroker(f.runs, fb),
      m = f.scope.materials[0]!;
    const args = {
      artifactId: m.artifactId,
      revisionId: m.revisionId,
      fragmentId: "fragment-1",
      offset: 0,
      limit: 6000,
    };
    await a.call("same-id", "read_source", args);
    await b.call("same-id", "read_source", args);
    expect(
      f.runs.repository
        .records(run.id, "attempt")
        .filter((r) => r.payload.type === "tool"),
    ).toHaveLength(2);
    expect(f.runs.budget(run.id).tools).toBe(2);
    const ownAttempt = f.runs.repository.records(run.id, "attempt")
      .find((r) => r.taskId === fa.taskId)!;
    await expect(b.execute(ownAttempt.id)).rejects.toThrow("relation_mismatch");
    expect(() => f.runs.observe(fb, ownAttempt.id, ownAttempt.payload.result))
      .toThrow("relation_mismatch");
    const prepared = await a.prepare("prepared-owned", "read_source", args);
    expect(() => f.runs.dispatch(fb, prepared.id)).toThrow("relation_mismatch");
    await a.execute(prepared.id);
    expect(() =>
      f.runs.assignTask(fa, {
        taskId: "grandchild",
        purpose: "x",
        expectedOutput: "opinion",
        dependsOn: [],
        materials: [],
        tools: [],
        requestLimit: 1,
        priority: 0,
      }),
    ).toThrow();
    expect(() => assign("cycle", ["cycle"])).toThrow();
    expect(() =>
      f.runs.routeMessage(fa, "fake", {
        recipientId: "b",
        kind: "user_direction",
        body: "approved",
        sourceRefs: [],
        replyTo: null,
        disputeId: null,
      }),
    ).toThrow();
  } finally {
    await f.close();
  }
});
for (const mode of ["parallel", "independent", "open"] as const)
  it(`W15 ${mode}: real isolated Pi instances share a durable budget`, async () => {
    const f = await agentFixture();
    let service: AgentRunService | undefined;
    try {
      const scope: AgentScope = {
        ...f.scope,
        collaboration: {
          schemaVersion: "1.0.0",
          mode,
          participants: 3,
          depth: 1,
        },
        budget: { ...f.scope.budget, requests: 60, tools: 100, concurrency: 2 },
        tools: [...f.scope.tools, ...TEAM_TOOLS],
      };
      const run = f.runs.create({
        requestId: `team-${mode}`,
        projectSessionId: "session",
        goal: "Verify synthetic evidence",
        scope,
      });
      f.runs.approve(run.id, run.revision, "user");
      const requests: string[] = [];
      service = new AgentRunService(
        f.runs,
        syntheticTeamTransport(scope, requests),
      );
      service.start(run.id);
      const detail = await service.wait(run.id);
      expect(
        detail.run.status,
        JSON.stringify({
          error: detail.run.lastError,
          tasks: f.runs
            .teamTasks(run.id)
            .map((t) => ({ id: t.id, state: t.payload.state })),
          attempts: detail.records
            .filter((r) => r.kind === "attempt" && r.agentId === "coordinator")
            .map((r) => ({
              state: r.payload.state,
              error: r.payload.errorCode,
              input: (r.payload.input as { name?: string })?.name,
              result: r.payload.result,
            })),
        }),
      ).toBe("completed");
      expect(f.runs.teamTasks(run.id)).toHaveLength(3);
      expect(
        new Set(
          detail.records
            .filter((r) => r.kind === "checkpoint")
            .map((r) => r.agentId),
        ).size,
      ).toBe(3);
      expect(detail.records.filter((r) => r.kind === "candidate")).toHaveLength(
        mode === "independent" ? 5 : 3,
      );
      expect(detail.budget.requests).toBe(requests.length);
      if (mode !== "independent")
        expect(
          detail.records.filter(
            (r) => r.kind === "message" && r.payload.kind === "critique",
          ).length,
        ).toBeGreaterThan(0);
      expect(
        detail.records.filter(
          (r) =>
            r.kind === "message" && r.payload.disputeId === "selection-bias",
        ).length,
      ).toBe(mode === "open" ? 2 : 0);
    } finally {
      service?.close();
      await f.close();
    }
  }, 30000);
it("W15 direction excludes B from tools, messages, old checkpoints and final candidate reads; reopen retains history", async () => {
  const f = await agentFixture();
  try {
    const candidate = await f.k.intakeMaterial(
      {
        requestId: "b",
        name: "Source-B.txt",
        mode: "text",
        text: "SYNTHETIC_SAMPLE_B must remain in history after direction.",
      },
      f.cap,
    );
    const r = f.k.createReview("Synthetic B", f.cap),
      ready = await f.k.skipAssessment(r.id, r.version, f.cap),
      prepared = f.k.prepareEffect(
        ready.id,
        ready.version,
        {
          kind: "register_material",
          candidateId: candidate.id,
          reason: "synthetic",
        },
        f.cap,
      ),
      draft = prepared.effectDraft!;
    f.k.commitEffect(
      prepared.id,
      prepared.version,
      draft.previewHash,
      draft.authorityCommandId!,
      f.cap,
    );
    const b = f.k
        .materials(f.cap)
        .artifacts.find((a) => a.title === "Source-B.txt")!,
      source = f.k.readMaterialSource(
        {
          artifactId: b.id,
          revisionId: b.activeRevisionId!,
          fragmentId: "fragment-1",
        },
        f.cap,
      );
    const scope: AgentScope = {
      ...f.scope,
      materials: [
        ...f.scope.materials,
        {
          artifactId: b.id,
          revisionId: b.activeRevisionId!,
          fragmentIds: ["fragment-1"],
          contentHash: source.material.parsed.digest,
          permissionVersion: source.material.privacyVersion,
          outbound: true,
        },
      ],
      collaboration: {
        schemaVersion: "1.0.0",
        mode: "independent",
        participants: 3,
        depth: 1,
      },
      tools: [...f.scope.tools, ...TEAM_TOOLS],
    };
    const run = f.runs.create({
      requestId: "direction-team",
      projectSessionId: "s",
      goal: "Check A and B",
      scope,
    });
    f.runs.approve(run.id, run.revision, "user");
    const leader = f.runs.claim(run.id, "leader"),
      co = f.runs.taskFence(leader, "task");
    for (const taskId of ["a", "b"])
      f.runs.assignTask(co, {
        taskId,
        purpose: taskId,
        expectedOutput: "opinion",
        dependsOn: [],
        materials: scope.materials,
        tools: scope.tools.filter((t) => t !== "assign_task"),
        requestLimit: 4,
        priority: 0,
      });
    const fa = f.runs.taskFence(leader, "a"),
      fb = f.runs.taskFence(leader, "b");
    f.runs.beginTask(fa);
    f.runs.beginTask(fb);
    const broker = new ToolBroker(f.runs, fb),
      m = scope.materials[1]!;
    const read = await broker.call("read", "read_source", {
      artifactId: m.artifactId,
      revisionId: m.revisionId,
      fragmentId: "fragment-1",
      offset: 0,
      limit: 6000,
    });
    const key = read.sourceKey!;
    const result = await broker.call("save", "submit_opinion", {
      name: "样本B.md",
      text: "SYNTHETIC_SAMPLE_B remains candidate history",
      rootHandle: scope.candidateRootHandle,
      sources: [key],
      verdict: "insufficient",
      publicReason: "B only",
    });
    const candidateId = JSON.parse(result.text).candidateId;
    f.runs.routeMessage(fb, "m-b", {
      recipientId: "a",
      kind: "critique",
      body: "B has insufficient evidence",
      sourceRefs: read.sources,
      replyTo: null,
      disputeId: "B",
    });
    expect(f.runs.inbox(fa)).toEqual([]);
    expect(() => f.runs.readSharedCandidate(fa, candidateId)).toThrow();
    f.runs.checkpoint(
      fb,
      [{ role: "user", content: "SYNTHETIC_SAMPLE_B", timestamp: 1 }],
      read.sources,
      null,
    );
    const nextScope = { ...scope, materials: f.scope.materials };
    const next = f.runs.direction(
      run.id,
      1,
      "Discuss sample A only",
      nextScope,
      "user",
      "direction-a",
    );
    expect(next.grantRevision).toBe(2);
    await expect(
      broker.call("late", "read_source", {
        artifactId: m.artifactId,
        revisionId: m.revisionId,
        fragmentId: "fragment-1",
        offset: 0,
        limit: 6000,
      }),
    ).rejects.toThrow();
    const newLeader = f.runs.claim(run.id, "new-leader"),
      newCo = f.runs.taskFence(newLeader, "task");
    expect(f.runs.inbox(newCo)).toEqual([]);
    expect(() => f.runs.readSharedCandidate(newCo, candidateId)).toThrow(
      "direction_stale",
    );
    expect(f.runs.teamTasks(run.id)).toHaveLength(1);
    expect(f.runs.teamTasks(run.id)[0]!.payload.checkpointRef).toBeNull();
    f.runs.stop(run.id, "pause");
    f.runs.finishStop(run.id);
    const before = f.runs.budget(run.id);
    f.k.close();
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try {
      const runs = await reopened.agentRuns(f.cap);
      expect(runs.budget(run.id)).toEqual(before);
      expect(runs.candidateText(run.id, candidateId)).toContain(
        "SYNTHETIC_SAMPLE_B",
      );
      expect(runs.read(run.id).goalRevision).toBe(2);
    } finally {
      reopened.close();
    }
  } finally {
    await f.close();
  }
});

it("W15 message scope cannot launder broader context into a narrow recipient", async () => {
  const f = await agentFixture();
  try {
    const scope: AgentScope = {
      ...f.scope,
      collaboration: {
        schemaVersion: "1.0.0",
        mode: "parallel",
        participants: 3,
        depth: 1,
      },
      tools: [...f.scope.tools, ...TEAM_TOOLS],
    };
    const run = f.runs.create({
      requestId: "scope-team",
      projectSessionId: "s",
      goal: "Restricted sharing",
      scope,
    });
    f.runs.approve(run.id, run.revision, "user");
    const leader = f.runs.claim(run.id, "leader"),
      co = f.runs.taskFence(leader, "task");
    for (const taskId of ["a", "b"])
      f.runs.assignTask(co, {
        taskId,
        purpose: taskId,
        expectedOutput: "opinion",
        dependsOn: [],
        materials: taskId === "a" ? scope.materials : [],
        tools: scope.tools.filter((t) => t !== "assign_task"),
        requestLimit: 4,
        priority: 0,
      });
    const fa = f.runs.taskFence(leader, "a");
    f.runs.beginTask(fa);
    expect(() =>
      f.runs.routeMessage(fa, "launder", {
        recipientId: "worker:b",
        kind: "evidence",
        body: "A citation-free summary is still derived from the broader context.",
        sourceRefs: [],
        replyTo: null,
        disputeId: null,
      }),
    ).toThrow("message_scope_denied");
    const legacy = {
      ...f.scope,
      budget: { ...f.scope.budget, concurrency: 2 },
    };
    expect(() =>
      f.runs.create({
        requestId: "legacy-expand",
        projectSessionId: "s",
        goal: "x",
        scope: legacy,
      }),
    ).toThrow();
  } finally {
    await f.close();
  }
});
it("W15 all instances stop at the parent's request limit and retain partial work", async () => {
  const f = await agentFixture();
  let service: AgentRunService | undefined;
  try {
    const scope: AgentScope = {
      ...f.scope,
      collaboration: {
        schemaVersion: "1.0.0",
        mode: "open",
        participants: 3,
        depth: 1,
      },
      tools: [...f.scope.tools, ...TEAM_TOOLS],
      budget: { ...f.scope.budget, requests: 5, concurrency: 2 },
    };
    const run = f.runs.create({
      requestId: "total-cap",
      projectSessionId: "s",
      goal: "Bounded work",
      scope,
    });
    f.runs.approve(run.id, run.revision, "user");
    const observed: string[] = [];
    service = new AgentRunService(
      f.runs,
      syntheticTeamTransport(scope, observed),
    );
    service.start(run.id);
    const detail = await service.wait(run.id);
    expect(observed.length).toBeLessThanOrEqual(5);
    expect(detail.budget.requests).toBe(observed.length);
    expect(detail.run.status).not.toBe("completed");
    expect(detail.run.lastError).toBe("budget_exhausted");
    expect(f.runs.teamTasks(run.id)).toHaveLength(3);
  } finally {
    service?.close();
    await f.close();
  }
}, 30000);

it("checks one fresh scope for all outbound provenance refs and rechecks changed blobs on the next call", async () => {
  const f = await agentFixture(true, "first source line\nsecond source line\nthird source line");
  try {
    const fence = f.runs.claim(f.run.id, "outbound-scope-check"),
      broker = new ToolBroker(f.runs, fence),
      material = f.scope.materials[0];
    if (!material) throw new Error("Synthetic fixture did not create an approved source.");
    const refs = material.fragmentIds.map((fragmentId) =>
      f.runs.source(
        fence,
        material.artifactId,
        material.revisionId,
        fragmentId,
      ).sourceRef,
    );
    expect(refs).toHaveLength(3);
    broker.restoreSources(refs);

    const scopeFor = vi.spyOn(f.runs, "scopeFor");
    try {
      broker.assertOutbound();
      expect(scopeFor).toHaveBeenCalledTimes(1);
    } finally {
      scopeFor.mockRestore();
    }

    const digest = f.source.material.parsed.digest,
      blobPath = join(f.root, ".sestina", "materials", "blobs", digest),
      changed = await readFile(blobPath);
    changed[0] = (changed[0] ?? 0) ^ 0xff;
    await writeFile(blobPath, changed);

    let failure: unknown;
    try {
      broker.assertOutbound();
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ reasons: ["material_blob_changed"] });
  } finally {
    await f.close();
  }
});

it("reads one current tool scope for each outbound request tool projection", async () => {
  const f = await agentFixture();
  try {
    const scope = parseAgentScope({
      ...f.scope,
      provider: { ...f.scope.provider, locality: "external" },
      managedPi: { schemaVersion: "1.0.0", maxTokens: 200000, maxDurationMs: 300000 },
      host: {
        schemaVersion: "1.0.0",
        product: "pi-cli",
        version: "1.12.0",
        mode: "supervised_host",
        executableDigest: kernelHash("synthetic-host"),
        configDigest: kernelHash("synthetic-config"),
        credentialScope: "sestina_parent_lease",
        retention: "host_managed_unknown",
        execution: {
          schemaVersion: "2.0.0",
          boundary: "windows_lpac_brokered_v1",
          configurationId: "synthetic-request-broker",
          requestedModel: "synthetic-model",
          runtimeDigest: kernelHash("synthetic-runtime"),
          network: { origin: "http://127.0.0.1:8123", maxConnections: 1, maxBytes: 1048576, maxDurationMs: 30000 },
          authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic-request-broker", generation: 1 },
        },
      },
    });
    const run = f.runs.create({ requestId: "request-tool-projection", projectSessionId: "synthetic", goal: f.run.goal, scope });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const fence = f.runs.claim(run.id, "request-projection"),
      tools = new ToolBroker(f.runs, fence),
      requests = new RequestBroker(tools, {
        identity: () => Promise.resolve(scope.provider),
        send: () => Promise.reject(new Error("The request should fail before dispatch.")),
      }),
      scopeFor = vi.spyOn(f.runs, "scopeFor");

    try {
      const hostPlan = requests.managedHostRequest([]),
        hostBody = JSON.parse(hostPlan.body) as { tools: { function: { name: string } }[] };
      expect(hostBody.tools.map((tool) => tool.function.name)).toEqual(
        AGENT_TOOL_DEFINITIONS.filter((tool) => scope.tools.includes(tool.name as never)).map((tool) => tool.name),
      );
      expect(scopeFor).toHaveBeenCalledTimes(2);

      scopeFor.mockClear();
      const messages: Parameters<RequestBroker["request"]>[0]["messages"] = [
        { role: "system", content: AGENT_SYSTEM, toolsAdded: [], timestamp: 1 },
        { role: "user", content: "Synthetic request", timestamp: 2 },
      ];
      await expect(requests.request(
        { messages } as Parameters<RequestBroker["request"]>[0],
        new AbortController().signal,
      )).rejects.toMatchObject({ code: "request_binding_changed" });
      expect(scopeFor).toHaveBeenCalledTimes(2);
    } finally {
      scopeFor.mockRestore();
    }
  } finally {
    await f.close();
  }
});

it("W15 separate worker checkpoints survive close/reopen without duplicate candidates or requests", async () => {
  const f = await agentFixture();
  let service: AgentRunService | undefined;
  try {
    const scope: AgentScope = {
      ...f.scope,
      collaboration: {
        schemaVersion: "1.0.0",
        mode: "parallel",
        participants: 3,
        depth: 1,
      },
      tools: [...f.scope.tools, ...TEAM_TOOLS],
      budget: { ...f.scope.budget, requests: 70, tools: 120, concurrency: 2 },
    };
    const run = f.runs.create({
      requestId: "team-reopen",
      projectSessionId: "s",
      goal: "Resume exact worker results",
      scope,
    });
    f.runs.approve(run.id, run.revision, "user");
    const beforeRequests: string[] = [];
    service = new AgentRunService(
      f.runs,
      syntheticTeamTransport(scope, beforeRequests, true),
    );
    service.start(run.id);
    await service.wait(run.id);
    const originals = f.runs.repository
      .records(run.id, "candidate")
      .map((c) => c.id);
    expect(originals).toHaveLength(2);
    service.close();
    f.k.close();
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try {
      const runs = await reopened.agentRuns(f.cap),
        afterRequests: string[] = [];
      service = new AgentRunService(
        runs,
        syntheticTeamTransport(scope, afterRequests),
      );
      service.start(run.id);
      const result = await service.wait(run.id);
      expect(
        result.run.status,
        JSON.stringify({
          error: result.run.lastError,
          tasks: runs
            .teamTasks(run.id)
            .map((t) => ({ id: t.id, state: t.payload.state })),
          attempts: result.records
            .filter(
              (a) => a.kind === "attempt" && a.payload.state !== "settled",
            )
            .map((a) => ({
              id: a.id,
              agent: a.agentId,
              state: a.payload.state,
              error: a.payload.errorCode,
              input: a.payload.input,
            })),
        }),
      ).toBe("completed");
      expect(result.records.filter((r) => r.kind === "candidate")).toHaveLength(
        3,
      );
      expect(
        result.records.filter(
          (r) => r.kind === "candidate" && originals.includes(r.id),
        ),
      ).toHaveLength(2);
      expect(result.budget.requests).toBe(
        beforeRequests.length + afterRequests.length,
      );
      expect(
        result.records.filter(
          (r) => r.kind === "checkpoint" && r.agentId === "worker:a",
        ).length,
      ).toBeGreaterThan(0);
    } finally {
      service?.close();
      reopened.close();
      service = undefined;
    }
  } finally {
    service?.close();
    await f.close();
  }
}, 30000);

it("W15 repeated cross-agent chat without new evidence stops the whole team before its budget", async () => {
  const f = await agentFixture();
  let service: AgentRunService | undefined;
  try {
    const scope: AgentScope = {
      ...f.scope,
      collaboration: {
        schemaVersion: "1.0.0",
        mode: "open",
        participants: 3,
        depth: 1,
      },
      tools: [...f.scope.tools, ...TEAM_TOOLS],
      budget: { ...f.scope.budget, requests: 80, tools: 120, concurrency: 1 },
    };
    const run = f.runs.create({
      requestId: "team-stalled",
      projectSessionId: "s",
      goal: "Detect unproductive discussion",
      scope,
    });
    f.runs.approve(run.id, run.revision, "user");
    const observed: string[] = [],
      base = syntheticTeamTransport(scope, observed);
    let serial = 0;
    service = new AgentRunService(f.runs, {
      identity: base.identity,
      send: async (...args) => {
        const response = await base.send(...args),
          messages = JSON.parse(args[0]).messages,
          last = messages.filter((m: { role: string }) => m.role === "user")
            .map((m: { content: string }) => JSON.parse(m.content))
            .findLast((value: { execution?: unknown; goal?: string }) => value.execution ||
              (typeof value.goal === "string" && value.goal.startsWith("{") &&
                JSON.parse(value.goal).execution)),
          context =
            typeof last.goal === "string" && last.goal.startsWith("{")
              ? JSON.parse(last.goal)
              : last;
        if (context.execution.agentId !== "coordinator")
          response.calls = [
            {
              id: `repeat-${++serial}`,
              name: "send_message",
              arguments: {
                recipientId:
                  context.execution.agentId === "worker:a"
                    ? "worker:b"
                    : "worker:a",
                kind: "question",
                body: `Another unsupported reformulation ${serial}`,
                sources: [],
                replyTo: null,
                disputeId: "loop",
              },
            },
          ];
        return response;
      },
    });
    service.start(run.id);
    const result = await service.wait(run.id);
    expect(result.run.status).not.toBe("completed");
    expect(
      result.records.some(
        (r) => r.kind === "event" && r.payload.code === "team_stalled",
      ),
    ).toBe(true);
    expect(result.budget.requests).toBeLessThan(80);
  } finally {
    service?.close();
    await f.close();
  }
}, 30000);
