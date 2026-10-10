import { beforeAll, afterAll, expect, it } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
import { agentFail, kernelHash, createIsolatedAnalysisCode, parseAnalysisMethod, WORKFLOW_TOOL_LIMITS, openResearchDeliberationKernel, type AgentScope } from "@sestina/core";
import { AgentRunService, HostRuntimeAdapter, ProcessHostRunConnection, configureWindowsHostRuntime, configureWindowsAnalysisRuntime, probeHost, releaseHostProbe, installationIdentity, type HostInstallation, type HostExecutionConfigurationProvider } from "@sestina/application";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";

let installation: HostInstallation;
beforeAll(async () => {
  if (process.platform !== "win32") return;
  configureWindowsHostRuntime(resolve(".tmp/windows-execution")); configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution"));
  const probe = await probeHost("pi-cli", resolve("runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  installation = probe.installation; await releaseHostProbe(probe.root);
}, 60000);
afterAll(() => { configureWindowsHostRuntime(undefined); configureWindowsAnalysisRuntime(undefined); });
const method = parseAnalysisMethod({ schemaVersion: "1.0.0", id: "descriptive-statistics", version: "1.0.0", variables: { subject: "subject", group: "group", value: "value" }, missing: "exclude_value_keep_record", duplicates: "subject_group_value_keep_first", seed: 0 });
const json = JSON.stringify([{ subject: "s1", group: "A", value: 2 }, { subject: "s2", group: "A", value: 4 }, { subject: "s3", group: "A", value: null }, { subject: "s4", group: "B", value: 10 }, { subject: "s4", group: "B", value: 10 }, { subject: "s5", group: "B", value: 20 }]);
const csv = "subject,group,value\ns1,A,2\ns2,A,4\ns3,A,\ns4,B,10\ns4,B,10\ns5,B,20\n";
it.each(["json", "csv"] as const)("real independent Pi analysis loop over synthetic %s", async format => {
  if (process.platform !== "win32") return;
  const f = await agentFixture(true, format === "json" ? json : csv, `synthetic.${format}`);
  const controller = new AbortController(), requests: unknown[] = [];
  let fixtureError: unknown, actualResultsSeen = 0;
  const server = createServer((req, res) => { void (async () => {
    try {
      let text = ""; for await (const b of req) text += String(b);
      const body = JSON.parse(text) as { messages: { role: string; content: string }[] };
      requests.push(body);
      expect(req.headers.authorization).toBe("Bearer synthetic-key");
      const task = JSON.parse((body.messages.find(m => m.role === "user") ?? agentFail("fixture_missing")).content) as { materials: AgentScope["materials"]; candidateRootHandle: string };
      const results = body.messages.filter(m => m.role === "tool"), material = (task.materials[0] ?? agentFail("fixture_missing"));
      let name = "", args: unknown;
      if (!results.length) {
        name = "propose_analysis";
        args = { artifactId: material.artifactId, revisionId: material.revisionId, format, method, dataDictionary: { subject: "Identifier", group: "Group", value: "Synthetic observation" }, code: createIsolatedAnalysisCode(method), expectedArtifacts: ["statistics.json"] };
      } else {
        const planId = (JSON.parse((results[0] ?? agentFail("fixture_missing")).content) as { planId: string }).planId;
        if (results.length === 1) { name = "execute_analysis"; args = { planId }; }
        else if (results.length === 2) {
          expect(JSON.parse((results[1] ?? agentFail("fixture_missing")).content)).toMatchObject({ status: "completed", planId });
          name = "read_analysis"; args = { planId, artifactName: "statistics.json", offset: 0, limit: 6000 };
        } else {
          // The synthetic service derives its explanation from real tool output.
          // It never presets the final numbers in the first response or code.
          const output = JSON.parse((results[2] ?? agentFail("fixture_missing")).content) as { text: string; jobAttemptId: string; executionIdentity: string; input: { digest: string } };
          const statistics = JSON.parse(output.text) as { mean: number; sum: number; inputRows: number; duplicateRows: number; missingValueRows: number };
          expect(statistics).toMatchObject({ mean: 9, sum: 36, inputRows: 6, duplicateRows: 1, missingValueRows: 1 }); actualResultsSeen++;
          const planResult = JSON.parse((results[0] ?? agentFail("fixture_missing")).content) as { plan: { input: { digest: string } } };
          expect(output.input.digest).toBe(planResult.plan.input.digest);
          const sources = material.fragmentIds.map(id => `${material.artifactId}:${material.revisionId}:${id}`);
          const candidate = { name: "合成分析解释.md", text: `Synthetic engineering result: mean ${statistics.mean}, sum ${statistics.sum}; ${statistics.duplicateRows} duplicate and ${statistics.missingValueRows} missing value. Job ${output.jobAttemptId}, execution ${output.executionIdentity}. Method suitability remains for user review.`, rootHandle: task.candidateRootHandle, sources };
          if (results.length === 3) { name = "save_candidate"; args = candidate; }
          else if (results.length === 4) { name = "submit_opinion"; args = { ...candidate, name: "合成分析核查.md", verdict: "supported", publicReason: "Hand-calculable synthetic output matches the explicit processing rules; this proves engineering only." }; }
        }
      }
      const calls = name ? [{ index: 0, id: `analysis-call-${results.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] : [];
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (delta: unknown, finish: string | null) => `data: ${JSON.stringify({ id: "synthetic-analysis", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      res.write(chunk(calls.length ? { tool_calls: calls } : { content: "Explanation candidates are ready for pending Review." }, null));
      res.end(chunk({}, calls.length ? "tool_calls" : "stop") + "data: [DONE]\n\n");
    } catch (error) { fixtureError = error; res.destroy(); }
  })(); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const provider: HostExecutionConfigurationProvider = {
    describe: () => Promise.resolve({ configurationId: "synthetic", requestedModel: "synthetic-model", runtimeReadPaths: [], network: { origin, maxConnections: 1, maxBytes: 2097152, maxDurationMs: 300000 }, authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic", generation: 1 } }),
    assertCurrent() { controller.signal.throwIfAborted(); }, acquire: () => Promise.resolve({ value: "synthetic-key", signal: controller.signal, release() { /* Synthetic in-memory lease only. */ } }),
  };
  let service: AgentRunService | undefined;
  try {
    const identity = await installationIdentity(installation, provider);
    const scope: AgentScope = { ...f.scope, tools: [...f.scope.tools, "propose_analysis", "execute_analysis", "read_analysis"], toolLimits: WORKFLOW_TOOL_LIMITS,
      host: identity, provider: { ...f.scope.provider, locality: "external" }, budget: { ...f.scope.budget, requests: 8 }, managedPi: { schemaVersion: "1.0.0", maxTokens: 800000, maxDurationMs: 300000 } };
    const run = f.runs.create({ requestId: "pi-analysis", projectSessionId: "synthetic", goal: "Compute descriptive statistics: exclude missing values from means and keep the first subject/group/value duplicate. Explain the actual observed result.", scope });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const factory = () => new HostRuntimeAdapter(() => Promise.resolve(new ProcessHostRunConnection(installation, identity, provider)), identity);
    service = new AgentRunService(f.runs, syntheticTransport(scope), factory);
    service.start(run.id); const waiting = await service.wait(run.id);
    expect(waiting.run.status, JSON.stringify({ run: waiting.run.status, error: waiting.run.lastError, fixtureError: String(fixtureError), attempts: waiting.records.filter(r => r.kind === "attempt").map(r => ({ state: r.payload.state, error: r.payload.errorCode, name: (r.payload.input as {name?: string}).name })) })).toBe("paused"); expect(requests).toHaveLength(1);
    expect(f.runs.repository.records(run.id, "attempt").filter(a => (a.payload.input as { name?: string }).name === "analysis_job")).toHaveLength(0);
    const row = (f.runs.analysisPlans(run.id)[0] ?? agentFail("fixture_missing"));
    f.runs.approveAnalysis(run.id, row.plan.planId, row.planDigest, "synthetic-user");
    service.start(run.id); const done = await service.wait(run.id);
    expect(fixtureError).toBeUndefined();
    expect(done.run, JSON.stringify(done.run)).toMatchObject({ status: "completed", lastError: null });
    expect(requests).toHaveLength(6); expect(actualResultsSeen).toBe(3);
    expect(done.budget.analysis).toMatchObject({ jobs: 1, unknownJobs: 0 });
    const candidate = f.runs.repository.records(run.id, "candidate").find(c => c.payload.name === "合成分析解释.md") ?? agentFail("fixture_missing");
    const text = f.runs.candidateText(run.id, candidate.id); expect(text).toContain("codeDigest"); expect(text).toContain("executionIdentity");
    const envelope = { schemaVersion: "1.0.0", projectId: f.k.projectId, suggestion: text, source: { kind: "host", hostId: f.runs.candidateHostId(run.id, candidate.id), invocationId: candidate.id }, createdAt: candidate.createdAt };
    const review = f.k.importReviewEnvelope({ ...envelope, envelopeHash: kernelHash(envelope) }, `agent:${run.id}`); f.runs.linkReview(run.id, candidate.id, review.id);
    expect(review.status).toBe("draft");
    f.k.close(); f.k = await openResearchDeliberationKernel(f.root, f.options); f.runs = await f.k.agentRuns(f.cap);
    expect(f.runs.read(run.id).status).toBe("completed"); expect(f.runs.candidateText(run.id, candidate.id)).toBe(text);
    expect(f.runs.repository.record(run.id, "candidate", candidate.id)?.payload.reviewId).toBe(review.id); expect(requests).toHaveLength(6);
  } finally { await service?.quiesce(); f.k.close(); await f.close(); server.closeAllConnections(); await new Promise<void>(resolve => { server.close(() => { resolve(); }); }); }
}, 120000);
