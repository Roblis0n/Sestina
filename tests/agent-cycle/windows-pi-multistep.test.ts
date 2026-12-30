import { beforeAll, afterAll, expect, it } from "vitest";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
import { parseAgentScope, kernelHash, openResearchDeliberationKernel, createProjectStateBackup, previewProjectStateRestore, restoreProjectState } from "@sestina/core";
import { AgentRunService, HostRuntimeAdapter, ProcessHostRunConnection, configureWindowsHostRuntime,
  probeHost, releaseHostProbe, installationIdentity, type HostInstallation, type HostExecutionConfigurationProvider } from "@sestina/application";
import { AGENT_SCHEMA_VERSION } from "@sestina/storage";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";

let installation: HostInstallation;
beforeAll(async () => {
  if (process.platform !== "win32") return;
  configureWindowsHostRuntime(resolve(".tmp/windows-execution"));
  const probe = await probeHost("pi-cli", resolve("runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  installation = probe.installation; await releaseHostProbe(probe.root);
}, 60000);
afterAll(() => { configureWindowsHostRuntime(undefined); });

function respond(response: ServerResponse, calls: unknown[] = []) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write(`data: ${JSON.stringify({ id: "synthetic", object: "chat.completion.chunk", model: "synthetic-model", created: 1,
    choices: [{ index: 0, delta: calls.length ? { tool_calls: calls } : { content: "Synthetic candidates saved for Review." }, finish_reason: null }] })}\n\n`);
  response.end(`data: ${JSON.stringify({ id: "synthetic", object: "chat.completion.chunk", model: "synthetic-model", created: 1,
    choices: [{ index: 0, delta: {}, finish_reason: calls.length ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 } })}\n\ndata: [DONE]\n\n`);
}

it.each(["completed", "resume", "budget", "unauthorized_tool", "unauthorized_source", "disconnect", "cancel", "revoke", "grant_revoke", "direction", "deadline"] as const)("real independent Pi managed task: %s", async mode => {
  if (process.platform !== "win32") return;
  const f = await agentFixture(), controller = new AbortController();
  let resumeKernel: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  let service: AgentRunService | undefined, runId = "", fixtureError: unknown;
  const requests: Record<string, unknown>[] = [];
  const server = createServer((req, res) => { void (async () => {
    try {
      let text = ""; for await (const b of req) text += String(b);
      const body = JSON.parse(text) as { messages: { role: string; content: string; tool_call_id?: string }[]; tools: { function: { name: string } }[] };
      requests.push(body);
      expect(req.headers.authorization).toBe("Bearer synthetic-key");
      expect(body.tools.map(t => t.function.name)).toEqual(f.scope.tools);
      const results = body.messages.filter(m => m.role === "tool");
      const material = f.scope.materials[0]; if (!material) throw Error("fixture_material_missing");
      const call = (id: string, name: string, args: unknown) => ({ index: 0, id, type: "function", function: { name, arguments: JSON.stringify(args) } });
      if (!results.length) {
        respond(res, [call("read-1", mode === "unauthorized_tool" ? "bash" : "read_source", {
          artifactId: mode === "unauthorized_source" ? "forbidden-material" : material.artifactId,
          revisionId: material.revisionId, fragmentId: "fragment-1", offset: 0, limit: 6000 })]); return;
      }
      const read = JSON.parse(results[0]?.content ?? "null") as { text: string; sourceKey: string; sourceRef: unknown };
      expect(read.text).toContain("cannot establish causation"); expect(read.sourceRef).toBeTruthy();
      if (mode === "deadline") return; // Real second request stalls without a response.
      if (mode === "disconnect") { res.destroy(); return; }
      if (["cancel", "revoke", "grant_revoke", "direction"].includes(mode)) {
        if (!service) throw Error("fixture_service_missing");
        if (mode === "cancel") service.stop(runId, "cancel");
        else if (mode === "grant_revoke") service.stop(runId, "revoke");
        else if (mode === "direction") {
          f.runs.direction(runId, 1, "Changed synthetic direction", f.runs.read(runId).scope, "synthetic-user", "direction-1");
          service.interruptForDirection(runId);
        } else controller.abort();
        respond(res); return;
      }
      if (results.length === 1) { respond(res, [call("statistics-1", "source_statistics", { artifactId: material.artifactId, revisionId: material.revisionId, fragmentId: "fragment-1" })]); return; }
      const task = JSON.parse(body.messages[1]?.content ?? "null") as { candidateRootHandle: string };
      const candidate = { name: "合成多步核查.md", text: `Synthetic engineering only. ${read.text}`, rootHandle: task.candidateRootHandle, sources: [read.sourceKey] };
      if (results.length === 2) { expect(JSON.parse(results[1]?.content ?? "null")).toHaveProperty("words"); respond(res, [call("candidate-1", "save_candidate", candidate)]); return; }
      if (results.length === 3) { respond(res, [call("opinion-1", "submit_opinion", { ...candidate, name: "合成多步意见.md", verdict: "not_supported", publicReason: "Observational synthetic source does not establish causation." })]); return; }
      respond(res);
    } catch (error) { fixtureError = error; res.destroy(); }
  })(); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const provider: HostExecutionConfigurationProvider = {
    describe: () => Promise.resolve({ configurationId: "synthetic", requestedModel: "synthetic-model", runtimeReadPaths: [],
      network: { origin, maxConnections: 1, maxBytes: 1048576, maxDurationMs: 40000 },
      authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic", generation: 1 } }),
    assertCurrent() { controller.signal.throwIfAborted(); },
    acquire: () => Promise.resolve({ value: "synthetic-key", signal: controller.signal, release() { /* No external secret in this fixture. */ } }),
  };
  try {
    const identity = await installationIdentity(installation, provider);
    const scope = { ...f.scope, host: identity, provider: { ...f.scope.provider, locality: "external" as const },
      budget: { ...f.scope.budget, requests: mode === "budget" ? 1 : 6 },
      managedPi: { schemaVersion: "1.0.0" as const, maxTokens: 200000, maxDurationMs: mode === "deadline" ? 15000 : 300000 } };
    const run = f.runs.create({ requestId: `managed-${mode}`, projectSessionId: "synthetic", goal: "Read, check and save source-linked synthetic candidates.", scope }); runId = run.id;
    f.runs.approve(run.id, run.revision, "synthetic-user");
    let pauseOnce = mode === "resume";
    class PausableHost extends HostRuntimeAdapter {
      override start(context: Parameters<HostRuntimeAdapter["start"]>[0]) {
        return super.start({ ...context, afterTool: (id, name, error) => {
          if (pauseOnce) { pauseOnce = false; return "pause"; }
          return context.afterTool?.(id, name, error) ?? "continue";
        } });
      }
    }
    const runtime = () => new PausableHost(() => Promise.resolve(new ProcessHostRunConnection(installation, identity, provider)), identity);
    service = new AgentRunService(f.runs, syntheticTransport(scope), runtime);
    const startedAt = Date.now(); service.start(run.id); let result = await service.wait(run.id);
    if (mode === "deadline") expect(Date.now() - startedAt).toBeLessThan(20000);
    if (mode === "resume") {
      expect(result.run).toMatchObject({ status: "paused", lastError: "stalled" });
      expect(requests).toHaveLength(1); expect(result.budget.tools).toBe(1);
      f.k.close(); resumeKernel = await openResearchDeliberationKernel(f.root, f.options);
      f.k = resumeKernel; f.runs = await resumeKernel.agentRuns(f.cap); f.runs.recover(true);
      expect(requests).toHaveLength(1);
      service = new AgentRunService(f.runs, syntheticTransport(scope), runtime);
      service.start(run.id); result = await service.wait(run.id); // explicit user continuation
    }
    expect(fixtureError).toBeUndefined();
    if (mode === "completed" || mode === "resume") {
      expect(result.run, JSON.stringify({run: result.run, attempts: f.runs.repository.records(run.id, "attempt").map(a=>({type:a.payload.type,state:a.payload.state,error:a.payload.errorCode}))})).toMatchObject({ status: "completed", lastError: null });
      expect(requests).toHaveLength(5); expect(result.budget).toMatchObject({ requests: 5, tools: 4, knownTokens: 200, usageUnknown: false });
      expect(f.runs.repository.records(run.id, "candidate")).toHaveLength(2);
      const candidate = f.runs.repository.records(run.id, "candidate")[1]; if (!candidate) throw Error("fixture_candidate_missing");
      const envelope = { schemaVersion: "1.0.0", projectId: f.k.projectId, suggestion: f.runs.candidateText(run.id, candidate.id),
        source: { kind: "host", hostId: f.runs.candidateHostId(run.id, candidate.id), invocationId: candidate.id }, createdAt: candidate.createdAt };
      const review = f.k.importReviewEnvelope({ ...envelope, envelopeHash: kernelHash(envelope) }, `agent:${run.id}`);
      f.runs.linkReview(run.id, candidate.id, review.id);
    } else {
      expect(result.run.status).not.toBe("completed");
      expect(f.runs.repository.records(run.id, "candidate")).toHaveLength(0);
      if (mode === "budget") { expect(requests).toHaveLength(1); expect(result.run.lastError).toBe("budget_exhausted"); }
      if (["disconnect", "cancel", "revoke", "grant_revoke", "direction", "deadline"].includes(mode)) { expect(requests).toHaveLength(2); expect(result.budget.usageUnknown).toBe(true); }
    }
    const count = requests.length, before = f.runs.details(run.id), projectSchemaVersion = f.k.schemaVersion;
    f.k.close();
    if (mode === "completed") {
      const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
      if (!backup.ok) throw Error("backup_failed");
      expect(projectSchemaVersion).toBe(AGENT_SCHEMA_VERSION);
      expect(backup.value.databaseSchemaVersion).toBe(projectSchemaVersion);
      const restore = { projectRoot: f.root, kernelRecovery: true, backupId: backup.value.backupId };
      const preview = await previewProjectStateRestore(restore); if (!preview.ok) throw Error("restore_preview_failed");
      expect(await restoreProjectState({ ...restore, confirmed: true, expectedStateHash: preview.value.currentStateHash, expectedManifestHash: preview.value.manifestHash })).toMatchObject({ ok: true });
    }
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try {
      expect(reopened.schemaVersion).toBe(projectSchemaVersion);
      const runs = await reopened.agentRuns(f.cap); runs.recover(true);
      expect(runs.budget(run.id).requests).toBe(before.budget.requests);
      expect(runs.budget(run.id).networkBytes).toBe(before.budget.networkBytes);
      expect(runs.read(run.id).scope.managedPi).toEqual(scope.managedPi);
      expect(runs.repository.records(run.id, "candidate")).toHaveLength(mode === "completed" || mode === "resume" ? 2 : 0);
      expect(requests).toHaveLength(count);
      expect(JSON.stringify(runs.details(run.id))).not.toContain("synthetic-key");
    } finally { reopened.close(); }
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => { server.close(() => { resolve(); }); }); resumeKernel?.close(); await f.close(); }
});

it("requires explicit managed Pi task scope and retains strict preview requirements", async () => {
  const f = await agentFixture();
  try {
    const host = { schemaVersion: "1.0.0", product: "pi-cli", version: "1.12.0", mode: "supervised_host",
      executableDigest: kernelHash("synthetic"), configDigest: kernelHash("synthetic"),
      credentialScope: "sestina_parent_lease", retention: "host_managed_unknown",
      execution: { schemaVersion: "2.0.0", boundary: "windows_lpac_brokered_v1", configurationId: "synthetic",
        requestedModel: "synthetic", runtimeDigest: kernelHash("synthetic"),
        network: { origin: "http://127.0.0.1:8123", maxConnections: 1, maxBytes: 1048576, maxDurationMs: 30000 },
        authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic", generation: 1 } } };
    const base = { ...f.scope, host, provider: { ...f.scope.provider, locality: "external" } };
    const managedPi = { schemaVersion: "1.0.0", maxTokens: 100000, maxDurationMs: 300000 };
    const scope = parseAgentScope({ ...base, managedPi });
    expect(scope.managedPi).toEqual(managedPi);
    const run = f.runs.create({ requestId: "managed", projectSessionId: "synthetic", goal: "Read then check", scope });
    expect(f.runs.approve(run.id, run.revision, "synthetic-user").authorizationMode).toBe("delegated_task");
    const strict = f.runs.create({ requestId: "strict", projectSessionId: "synthetic", goal: "One request", scope: base });
    expect(() => f.runs.approve(strict.id, strict.revision, "synthetic-user")).toThrow("host_outbound_preview_required");
    expect(() => parseAgentScope({ ...f.scope, managedPi })).toThrow();
    expect(() => parseAgentScope({ ...base, managedPi: { ...managedPi, maxTokens: 0 } })).toThrow();
  } finally { await f.close(); }
});
