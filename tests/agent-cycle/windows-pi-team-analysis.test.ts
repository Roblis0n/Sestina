import { afterAll, beforeAll, expect, it } from "vitest";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
import {
  AGENT_TOOLS,
  ANALYSIS_AGENT_TOOLS,
  TEAM_TOOLS,
  WORKFLOW_TOOL_LIMITS,
  kernelHash,
  openResearchDeliberationKernel,
  type AgentScope,
} from "@sestina/core";
import {
  AgentRunService,
  HostRuntimeAdapter,
  ProcessHostRunConnection,
  configureWindowsHostRuntime,
  configureWindowsAnalysisRuntime,
  installationIdentity,
  probeHost,
  releaseHostProbe,
  type HostExecutionConfigurationProvider,
  type HostInstallation,
} from "@sestina/application";
import { agentFixture } from "./agent-fixture.js";
import { syntheticTransport } from "./agent-fixture.js";
import { createSyntheticTeamAnalysisService, type SyntheticTeamAnalysisMode, type SyntheticTeamAnalysisScenario } from "./synthetic-team-analysis.js";

let installation: HostInstallation;
const priorTemp = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
beforeAll(async () => {
  if (process.platform !== "win32") return;
  configureWindowsHostRuntime(resolve(".tmp/windows-execution"));
  configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution"));
  const localTemp = resolve(".tmp/windows-execution/tmp");
  await mkdir(localTemp, { recursive: true });
  process.env.TEMP = localTemp;
  process.env.TMP = localTemp;
  process.env.TMPDIR = localTemp;
  const probe = await probeHost("pi-cli", resolve("runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  installation = probe.installation;
  await releaseHostProbe(probe.root);
}, 60000);
afterAll(() => {
  configureWindowsHostRuntime(undefined);
  configureWindowsAnalysisRuntime(undefined);
  for (const name of ["TEMP", "TMP", "TMPDIR"] as const) {
    const value = priorTemp[name];
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
});

const required = <T>(value: T | undefined | null): T => {
  if (value === undefined || value === null) throw Error("fixture_value_missing");
  return value;
};

for (const mode of ["parallel", "independent", "open"] as const satisfies readonly SyntheticTeamAnalysisMode[]) {
  for (const scenario of ["correct", "method_error"] as const satisfies readonly SyntheticTeamAnalysisScenario[]) {
    it(`real Windows Pi team analysis: ${mode}/${scenario}`, async () => {
      if (process.platform !== "win32") return;
      const rows = [
        { subject: "s1", group: "A", value: 2 },
        { subject: "s2", group: "A", value: 4 },
        { subject: "s3", group: "A", value: null },
        { subject: "s4", group: "B", value: 10 },
        { subject: "s4", group: "B", value: 10 },
        { subject: "s5", group: "B", value: 20 },
      ];
      const f = await agentFixture(true, JSON.stringify(rows), "synthetic-team-analysis.json");
      const controller = new AbortController();
      let scope!: AgentScope;
      let fixtureError: unknown;
      let serverRequests = 0;
      const transport = createSyntheticTeamAnalysisService;
      let service = transport(f.scope, { mode, scenario });
      const server = createServer((req, res) => {
        void (async () => {
          let body = "";
          for await (const part of req) body += String(part);
          serverRequests++;
          expect(req.headers.authorization).toBe("Bearer synthetic-team-analysis-key");
          const answer = await service.respond(body);
          res.writeHead(200, { "content-type": "text/event-stream" });
          const chunk = (delta: unknown, finish: string | null) => `data: ${JSON.stringify({
            id: "synthetic-team-analysis",
            object: "chat.completion.chunk",
            model: "synthetic-model",
            created: 1,
            choices: [{ index: 0, delta, finish_reason: finish }],
          })}\n\n`;
          const calls = answer.calls.map((call, index) => ({
            index,
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.arguments) },
          }));
          res.write(chunk(calls.length ? { tool_calls: calls } : { content: answer.text }, null));
          res.end(chunk({}, calls.length ? "tool_calls" : "stop") + "data: [DONE]\n\n");
        })().catch((error: unknown) => {
          fixtureError = error;
          res.destroy();
        });
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const provider: HostExecutionConfigurationProvider = {
        describe: () => Promise.resolve({
          configurationId: "synthetic-team-analysis",
          requestedModel: "synthetic-model",
          runtimeReadPaths: [],
          network: { origin, maxConnections: 1, maxBytes: 8_388_608, maxDurationMs: 300_000 },
          authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic-team-analysis", generation: 1 },
        }),
        assertCurrent() { controller.signal.throwIfAborted(); },
        acquire: () => Promise.resolve({
          value: "synthetic-team-analysis-key",
          signal: controller.signal,
          release() { /* Synthetic in-memory lease. */ },
        }),
      };
      let runner: AgentRunService | undefined;
      try {
        const host = await installationIdentity(installation, provider);
        scope = {
          ...f.scope,
          host,
          provider: { ...f.scope.provider, locality: "external" },
          tools: [...AGENT_TOOLS, ...TEAM_TOOLS, ...ANALYSIS_AGENT_TOOLS],
          toolLimits: WORKFLOW_TOOL_LIMITS,
          collaboration: { schemaVersion: "1.0.0", mode, participants: 3, depth: 1 },
          budget: { ...f.scope.budget, requests: 100, tools: 240, concurrency: 2 },
          managedPi: { schemaVersion: "1.0.0", maxTokens: 10_000_000, maxDurationMs: 300_000 },
        };
        service = transport(scope, { mode, scenario });
        const run = f.runs.create({ requestId: `team-analysis-${mode}-${scenario}`, projectSessionId: "synthetic", goal: "Compute only the user-approved descriptive statistics, then have the team inspect the actual input, code, manifest and output. Preserve any method disagreement for user Review.", scope });
        f.runs.approve(run.id, run.revision, "synthetic-user");
        const factory = () => new HostRuntimeAdapter(
          () => Promise.resolve(new ProcessHostRunConnection(installation, host, provider)),
          host,
        );
        runner = new AgentRunService(f.runs, syntheticTransport(scope), factory);
        runner.start(run.id);
        const proposal = await runner.wait(run.id);
        expect(fixtureError, String(fixtureError)).toBeUndefined();
        expect(proposal.run.status).not.toBe("completed");
        expect(f.runs.teamTasks(run.id).some((task) => task.payload.state === "failed")).toBe(false);
        expect(f.runs.repository.records(run.id, "attempt").filter((attempt) => (attempt.payload.input as { name?: string }).name === "analysis_job")).toHaveLength(0);
        const plan = required(f.runs.analysisPlans(run.id).find((item) => !item.approved));
        const owner = required(f.runs.teamTasks(run.id).find((task) => task.payload.analysisOwner === true));
        expect(owner.payload).toMatchObject({ analysisOwner: true, expectedOutput: "opinion" });
        expect(plan.plan.binding).toMatchObject({ taskId: owner.id, agentId: owner.agentId, goalRevision: run.goalRevision });
        f.runs.approveAnalysis(run.id, plan.plan.planId, plan.planDigest, "synthetic-user");

        runner.start(run.id);
        const done = await runner.wait(run.id);
        expect(fixtureError, String(fixtureError)).toBeUndefined();
        const failureDetails = {
          run: { status: done.run.status, lastError: done.run.lastError },
          tasks: f.runs.teamTasks(run.id).map((task) => ({ id: task.id, state: task.payload.state })),
          calls: service.events
            .filter((event) => event.kind === "tool_call")
            .map((event) => event.toolName === "read_analysis"
              ? `${event.agentId}:${event.toolName}:${String(event.arguments.artifactName)}@${String(event.arguments.offset)}`
              : `${event.agentId}:${event.toolName}`),
          attempts: f.runs.repository.records(run.id, "attempt").map((attempt) => {
            const input = attempt.payload.input as { name?: string; purpose?: string } | null;
            const result = attempt.payload.result as { content?: { type: string; name?: string }[] } | null;
            return {
              taskId: attempt.taskId,
              type: attempt.payload.type,
              state: attempt.payload.state,
              name: input?.name ?? input?.purpose,
              calls: result?.content?.filter((item) => item.type === "toolCall").map((item) => item.name) ?? [],
              errorCode: attempt.payload.errorCode,
            };
          }),
        };
        expect(done.run, JSON.stringify(failureDetails)).toMatchObject({ status: "completed", lastError: null });
        expect(done.budget.analysis).toMatchObject({ jobs: 1, unknownJobs: 0 });
        expect(f.runs.repository.records(run.id, "attempt").filter((attempt) => (attempt.payload.input as { name?: string }).name === "analysis_job")).toHaveLength(1);
        expect(service.events.filter((event) => event.kind === "plan_proposed")).toHaveLength(1);
        const executed = service.events.filter((event) => event.kind === "tool_result" && event.toolName === "execute_analysis");
        const executionCalls = service.events.filter((event) => event.kind === "tool_call" && event.toolName === "execute_analysis");
        expect(executed).toHaveLength(1);
        expect(executionCalls).toHaveLength(1);
        const reads = service.events.filter((event) => event.kind === "analysis_read");
        expect(reads.some((event) => event.agentId === owner.agentId && event.artifactName === "analysis.py")).toBe(true);
        const reviewer = required(f.runs.teamTasks(run.id).find((task) => (task.payload.dependsOn as string[]).includes(owner.id)));
        expect(reads.some((event) => event.agentId === reviewer.agentId && event.artifactName === "analysis.py")).toBe(true);
        expect(reads.some((event) => event.agentId === reviewer.agentId && event.artifactName === "statistics.json")).toBe(true);
        const summary = required(service.events.findLast((event) => event.kind === "summary"));
        expect(summary.analysisRefs).toEqual(expect.arrayContaining([
          { planId: plan.plan.planId, artifactName: "analysis.py" },
          { planId: plan.plan.planId, artifactName: "execution-manifest.json" },
          { planId: plan.plan.planId, artifactName: "statistics.json" },
        ]));
        expect(summary.text).toContain(scenario === "method_error" ? "不自动删行" : "正式采纳交由用户");
        const summaryCandidate = required(f.runs.repository.record(run.id, "candidate", summary.candidateId));
        expect(summaryCandidate.payload.analysisRefs).toEqual(expect.arrayContaining([
          expect.objectContaining({ planId: plan.plan.planId, artifactName: "analysis.py" }),
          expect.objectContaining({ planId: plan.plan.planId, artifactName: "statistics.json" }),
        ]));
        const text = f.runs.candidateText(run.id, summary.candidateId);
        const envelope = { schemaVersion: "1.0.0", projectId: f.k.projectId, suggestion: text, source: { kind: "host", hostId: f.runs.candidateHostId(run.id, summary.candidateId), invocationId: summary.candidateId }, createdAt: summaryCandidate.createdAt };
        const review = f.k.importReviewEnvelope({ ...envelope, envelopeHash: kernelHash(envelope) }, `agent:${run.id}`);
        f.runs.linkReview(run.id, summary.candidateId, review.id);
        expect(review.status).toBe("draft");
        const requestCount = serverRequests;
        const analysisCount = done.budget.analysis?.jobs;
        await runner.quiesce();
        f.k.close();
        f.k = await openResearchDeliberationKernel(f.root, f.options);
        f.runs = await f.k.agentRuns(f.cap);
        f.runs.recover(true);
        expect(f.runs.read(run.id).status).toBe("completed");
        expect(f.runs.analysisPlans(run.id)).toHaveLength(1);
        expect(f.runs.budget(run.id).analysis?.jobs).toBe(analysisCount);
        expect(f.runs.candidateText(run.id, summary.candidateId)).toBe(text);
        expect(f.runs.repository.record(run.id, "candidate", summary.candidateId)?.payload.reviewId).toBe(review.id);
        expect(serverRequests).toBe(requestCount);
      } finally {
        await runner?.quiesce();
        f.k.close();
        server.closeAllConnections();
        await new Promise<void>((resolveClose) => server.close(() => { resolveClose(); }));
        await f.close();
      }
    }, 300_000);
  }
}
