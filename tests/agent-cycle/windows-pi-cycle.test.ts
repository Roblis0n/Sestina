import { beforeAll, afterAll, expect, it } from "vitest";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
import { kernelHash, openResearchDeliberationKernel, createProjectStateBackup, previewProjectStateRestore, restoreProjectState } from "@sestina/core";
import { HostRuntimeAdapter, ToolBroker, RequestBroker, ProcessHostRunConnection,
  configureWindowsHostRuntime, probeHost, releaseHostProbe, installationIdentity,
  type HostInstallation, type HostExecutionConfigurationProvider } from "@sestina/application";
import { AGENT_SCHEMA_VERSION } from "@sestina/storage";
import { windowsPiOutboundPreview } from "../../packages/application/src/agent/hosts/task-prompt.js";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";

let installation: HostInstallation;
beforeAll(async () => {
  if (process.platform !== "win32") return;
  configureWindowsHostRuntime(resolve(".tmp/windows-execution"));
  const probe = await probeHost("pi-cli", resolve("runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  installation = probe.installation;
  await releaseHostProbe(probe.root);
}, 45000); // Version/help/RPC each have their own bounded native probe.
afterAll(() => configureWindowsHostRuntime(undefined));

function complete(response: ServerResponse, text: string, usage = false) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  // Real OpenAI-compatible provider chunks, never simulated Pi protocol events.
  for (const content of [text.slice(0, 25), text.slice(25)]) response.write(`data: ${JSON.stringify({
    id: "synthetic", object: "chat.completion.chunk", model: "synthetic-model", created: 1,
    choices: [{ index: 0, delta: { content }, finish_reason: null }],
  })}\n\n`);
  response.end(`data: ${JSON.stringify({ id: "synthetic", object: "chat.completion.chunk", model: "synthetic-model", created: 1,
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    ...(usage ? { usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } } : {}),
  })}\n\ndata: [DONE]\n\n`);
}

it.each(["completed", "disconnect", "cancel", "revoke", "process_exit", "authentication_rejected"] as const)("actual Pi / Kernel / Review / reopen: %s", async mode => {
  if (process.platform !== "win32") return;
  const f = await agentFixture(), controller = new AbortController();
  const requests: unknown[] = [];
  let connection: ProcessHostRunConnection | undefined;
  let delayed: ServerResponse | undefined;
  const server = createServer(async (request, response) => {
    let text = ""; for await (const bytes of request) text += bytes;
    const body = JSON.parse(text); requests.push(body);
    expect(request.headers.authorization).toBe("Bearer synthetic-key");
    if (mode === "authentication_rejected") {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "private-provider-detail-must-not-be-persisted" }));
      return;
    }
    const task = JSON.parse(body.messages[0].content);
    const candidate = JSON.stringify({ schemaVersion: "1.0.0", candidates: [{ name: "合成核查.md",
      text: "Synthetic engineering candidate: observational evidence cannot establish causation.",
      sources: [task.fragments[0].sourceKey], opinion: { verdict: "not_supported", publicReason: "Synthetic observational evidence." } }] });
    if (mode === "disconnect") { response.destroy(); return; }
    if (mode === "cancel" || mode === "revoke" || mode === "process_exit") {
      delayed = response;
      if (mode === "cancel") connection?.cancel();
      else if (mode === "revoke") controller.abort();
      // Fault injection terminates the actual owned Job without an RPC cancel or
      // lifecycle notification. Only observed process/pipe closure settles it.
      else Reflect.get(connection!, "windowsWire").terminate();
      // A response arriving after cancellation must not produce a candidate.
      setTimeout(() => { if (!response.destroyed) complete(response, candidate); }, 100);
      return;
    }
    complete(response, candidate); // Intentionally no usage: unknown must remain unknown.
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const provider: HostExecutionConfigurationProvider = {
    describe: async () => ({ configurationId: "synthetic", requestedModel: "synthetic-model", runtimeReadPaths: [],
      network: { origin, maxConnections: 1, maxBytes: 1048576, maxDurationMs: 20000 },
      authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic", generation: 1 } }),
    assertCurrent() { controller.signal.throwIfAborted(); },
    acquire: async () => ({ value: "synthetic-key", signal: controller.signal, release() {} }),
  };
  let runtime: HostRuntimeAdapter | undefined;
  try {
    const identity = await installationIdentity(installation, provider);
    const scope = { ...f.scope, budget: { ...f.scope.budget, outputTokens: 64 }, provider: { ...f.scope.provider, locality: "external" as const }, host: identity };
    const run = f.runs.create({ requestId: `actual-${mode}`, projectSessionId: "synthetic-session", goal: "Check this synthetic source.", scope });
    const preview = windowsPiOutboundPreview(f.runs, run.id)!;
    expect(preview.body.max_tokens).toBe(64);
    f.runs.approve(run.id, run.revision, "synthetic-user", kernelHash(preview.body));
    const fence = f.runs.claim(run.id, "synthetic-owner"), tools = new ToolBroker(f.runs, fence);
    runtime = new HostRuntimeAdapter(async () => connection = new ProcessHostRunConnection(installation, identity, provider), identity);
    let errorCode: string | null = null;
    try {
      await runtime.start({ goal: run.goal, materials: scope.materials, candidateRootHandle: scope.candidateRootHandle,
        messages: [], tools, requests: new RequestBroker(tools, syntheticTransport(scope)), emit: async () => {}, checkpoint() {} });
    } catch (error) { errorCode = error instanceof Error ? error.message : "unknown"; }
    const finished = f.runs.finish(fence, errorCode);
    await runtime.dispose();
    expect(requests).toEqual([preview.body]);
    const candidates = f.runs.repository.records(run.id, "candidate");
    let reviewId: string | undefined;
    if (mode === "completed") {
      expect(errorCode).toBeNull();
      expect(candidates).toHaveLength(1);
      expect(f.runs.budget(run.id)).toMatchObject({ requests: 1, usageUnknown: true, cost: "unknown" });
      const candidate = candidates[0]!;
      const before = f.runs.context(run.id).projectRevision;
      const envelope = { schemaVersion: "1.0.0", projectId: f.k.projectId, suggestion: f.runs.candidateText(run.id, candidate.id),
        source: { kind: "host", hostId: f.runs.candidateHostId(run.id, candidate.id), invocationId: candidate.id }, createdAt: candidate.createdAt };
      const review = f.k.importReviewEnvelope({ ...envelope, envelopeHash: kernelHash(envelope) }, `agent:${run.id}`);
      f.runs.linkReview(run.id, candidate.id, review.id); reviewId = review.id;
      expect(f.runs.context(run.id).projectRevision).toBe(before);
    } else {
      expect(errorCode).not.toBeNull(); expect(candidates).toHaveLength(0);
      expect(finished.status).toBe("uncertain");
      expect(f.runs.budget(run.id)).toMatchObject({ requests: 1, usageUnknown: true });
      if (mode === "authentication_rejected") {
        expect(errorCode).toBe("host_authentication_rejected");
        expect(finished.lastError).toBe("host_authentication_rejected");
      } else expect(finished.lastError).toBe("operation_unknown");
    }
    const projectSchemaVersion = f.k.schemaVersion;
    f.k.close();
    if (mode === "completed") {
      const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
      expect(backup.ok).toBe(true); if (!backup.ok) throw Error("backup_failed");
      expect(projectSchemaVersion).toBe(AGENT_SCHEMA_VERSION);
      expect(backup.value.databaseSchemaVersion).toBe(projectSchemaVersion);
      const restore = { projectRoot: f.root, kernelRecovery: true, backupId: backup.value.backupId };
      const preview = await previewProjectStateRestore(restore);
      expect(preview.ok).toBe(true); if (!preview.ok) throw Error("restore_preview_failed");
      expect(await restoreProjectState({ ...restore, confirmed: true, expectedStateHash: preview.value.currentStateHash, expectedManifestHash: preview.value.manifestHash })).toMatchObject({ ok: true });
    }
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try {
      expect(reopened.schemaVersion).toBe(projectSchemaVersion);
      const runs = await reopened.agentRuns(f.cap); runs.recover(true);
      expect(runs.repository.records(run.id, "candidate")).toHaveLength(mode === "completed" ? 1 : 0);
      expect(runs.read(run.id).scope.host).toEqual(identity);
      if (mode !== "completed")
        expect(runs.budget(run.id)).toMatchObject({ requests: 1, usageUnknown: true });
      if (mode === "authentication_rejected")
        expect(runs.read(run.id).lastError).toBe("host_authentication_rejected");
      else if (mode !== "completed")
        expect(runs.read(run.id).lastError).toBe("operation_unknown");
      if (reviewId) expect(runs.repository.records(run.id, "candidate")[0]!.payload.reviewId).toBe(reviewId);
      else expect(() => runs.claim(run.id, "new-owner")).toThrow("operation_unknown");
      expect(requests).toHaveLength(1);
      expect(JSON.stringify(runs.details(run.id))).not.toContain("synthetic-key");
      expect(JSON.stringify(runs.details(run.id))).not.toContain("private-provider-detail-must-not-be-persisted");
    } finally { reopened.close(); }
  } finally {
    await runtime?.dispose(); delayed?.destroy();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await f.close();
  }
});
