import { expect, it } from "vitest";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { executeWindows } from "../../packages/application/src/execution/windows-execution.js";
import { parseAgentHostExecution } from "@sestina/core";
import { createServer } from "node:http";
import { once } from "node:events";
import { configureWindowsHostRuntime, probeHost, releaseHostProbe, installationIdentity, ProcessHostRunConnection,
  type HostExecutionConfigurationProvider } from "@sestina/application";
import { agentFixture } from "./agent-fixture.js";

it("Windows Pi cannot receive a grant without the exact outbound preview hash", async () => {
  const f = await agentFixture();
  try {
    const run = f.runs.create({ requestId: "windows-preview", projectSessionId: "session-1", goal: "Synthetic preview binding",
      scope: { ...f.scope, provider: { ...f.scope.provider, locality: "external" }, host: { schemaVersion: "1.0.0", product: "pi-cli", version: "1.12.0", mode: "supervised_host",
        executableDigest: "a".repeat(64), configDigest: "b".repeat(64), credentialScope: "sestina_parent_lease", retention: "host_managed_unknown",
        execution: { schemaVersion: "2.0.0", boundary: "windows_lpac_brokered_v1", runtimeDigest: "c".repeat(64),
          configurationId: "synthetic", requestedModel: "synthetic-model", network: { origin: "http://127.0.0.1:18181", maxConnections: 1, maxBytes: 1048576, maxDurationMs: 1000 },
          authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic", generation: 1 } } } } });
    expect(() => f.runs.approve(run.id, run.revision, "synthetic-user")).toThrow("host_outbound_preview_required");
  } finally { await f.close(); }
});

it("Windows Host has its own versioned authority identity and broker credential ownership", () => {
  const identity = {
    schemaVersion: "2.0.0", boundary: "windows_lpac_brokered_v1",
    configurationId: "synthetic-config", requestedModel: "synthetic-model", runtimeDigest: "a".repeat(64),
    network: { origin: "http://127.0.0.1:18181", maxConnections: 1, maxBytes: 65536, maxDurationMs: 1000 },
    authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic-lease", generation: 1 },
  };
  expect(parseAgentHostExecution(identity)).toEqual(identity);
  expect(() => parseAgentHostExecution({ ...identity, schemaVersion: "1.0.0" })).toThrow();
  expect(() => parseAgentHostExecution({ ...identity, boundary: "linux_brokered_v1" })).toThrow();
  expect(() => parseAgentHostExecution({ ...identity, network: { ...identity.network, origin: "http://192.168.1.1" } })).toThrow();
});

it("real pinned Pi RPC and provider SSE produce a public result through the LPAC pipe broker", async () => {
  if (process.platform !== "win32") return;
  const requests: unknown[] = [];
  const server = createServer(async (request, response) => {
    let text = ""; for await (const bytes of request) text += bytes;
    requests.push(JSON.parse(text));
    expect(request.headers.authorization).toBe("Bearer synthetic-engineering-key");
    response.writeHead(200, { "content-type": "text/event-stream" });
    for (const chunk of [
      { choices: [{ index: 0, delta: { role: "assistant", content: "Synthetic Pi public result" }, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 21, completion_tokens: 5, total_tokens: 26 } },
    ]) response.write(`data: ${JSON.stringify({ id: "synthetic-response", object: "chat.completion.chunk", created: 1, model: "synthetic-model", ...chunk })}\n\n`);
    response.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  configureWindowsHostRuntime(resolve(".tmp/windows-execution"));
  let connection: ProcessHostRunConnection | undefined;
  try {
    const probe = await probeHost("pi-cli", resolve("runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
    await releaseHostProbe(probe.root);
    expect(probe.installation.version).toBe("1.12.0");
    const auth = { kind: "broker" as const, variable: "OPENAI_API_KEY" as const, credentialId: "synthetic-lease", generation: 1 };
    const provider: HostExecutionConfigurationProvider = {
      describe: async () => ({ configurationId: "synthetic-config", requestedModel: "synthetic-model", runtimeReadPaths: [],
        network: { origin: `http://127.0.0.1:${port}`, maxConnections: 1, maxBytes: 1048576, maxDurationMs: 30000 }, authentication: auth }),
      assertCurrent() {},
      acquire: async () => ({ value: "synthetic-engineering-key", signal: new AbortController().signal, release() {} }),
    };
    const identity = await installationIdentity(probe.installation, provider);
    expect(identity.credentialScope).toBe("sestina_parent_lease");
    expect(identity.execution?.boundary).toBe("windows_lpac_brokered_v1");
    connection = new ProcessHostRunConnection(probe.installation, identity, provider);
    let dispatched = 0, sent = 0;
    const prompt = "Approved synthetic task: " + "public synthetic context ".repeat(4096);
    const result = await connection.start(prompt, () => dispatched++, () => sent++);
    expect(result).toMatchObject({ status: "completed", text: "Synthetic Pi public result" });
    expect({ dispatched, sent, requests }).toEqual({ dispatched: 1, sent: 1, requests: [{
      model: "synthetic-model", messages: [{ role: "user", content: prompt }],
      stream: true, max_tokens: 4096, stream_options: { include_usage: true },
    }] });
  } finally {
    await connection?.dispose(); configureWindowsHostRuntime(undefined);
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it("LPAC Node exchanges bounded bidirectional bytes without granting network or disk writes", async () => {
  if (process.platform !== "win32") return;
  await mkdir(resolve(".tmp/windows-pi"), { recursive: true });
  const root = await mkdtemp(resolve(".tmp/windows-pi/pipe-"));
  try {
    await cp(process.execPath, join(root, "node.exe"));
    const result = await executeWindows({
      launcherDirectory: resolve(".tmp/windows-execution"), root,
      executable: join(root, "node.exe"),
      args: ["-e", "process.stdin.once('data',b=>{process.stdout.write('echo:'+b);process.exit(0)})"],
      timeoutMs: 5000, memoryBytes: 536870912, cpuSeconds: 4, maxOutputBytes: 65536,
      interactive: { onStarted: control => control.write(Buffer.from("approved")) },
    });
    expect({ ...result, stdout: result.stdout.toString(), stderr: result.stderr.toString() })
      .toMatchObject({ started: true, exitCode: 0, reason: null, stdout: "echo:approved" });
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
});
