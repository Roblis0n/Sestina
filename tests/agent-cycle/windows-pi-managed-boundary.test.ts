import { expect, it } from "vitest";
import { KernelRuns, kernelHash, parseAgentScope } from "@sestina/core";
import { ToolBroker, RequestBroker, AgentRunService } from "@sestina/application";
import { ManagedPiBridge } from "../../packages/application/src/agent/hosts/managed-pi.js";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";

async function managedFixture(maxTokens = 200000) {
  const f = await agentFixture();
  const scope = parseAgentScope({ ...f.scope, provider: { ...f.scope.provider, locality: "external" },
    managedPi: { schemaVersion: "1.0.0", maxTokens, maxDurationMs: 300000 },
    host: { schemaVersion: "1.0.0", product: "pi-cli", version: "0.99.1", mode: "supervised_host", executableDigest: kernelHash("synthetic"), configDigest: kernelHash("synthetic"),
      credentialScope: "sestina_parent_lease", retention: "host_managed_unknown", execution: { schemaVersion: "2.0.0", boundary: "windows_lpac_brokered_v1", configurationId: "synthetic",
        requestedModel: "synthetic", runtimeDigest: kernelHash("synthetic"), network: { origin: "http://127.0.0.1:8123", maxConnections: 1, maxBytes: 1048576, maxDurationMs: 30000 },
        authentication: { kind: "broker", variable: "OPENAI_API_KEY", credentialId: "synthetic", generation: 1 } } } });
  const run = f.runs.create({ requestId: "managed", projectSessionId: "synthetic", goal: "Read then check", scope });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  return { ...f, run, scope };
}

it("duplicate managed tool events reuse a single result and reject changed final arguments", async () => {
  const f = await managedFixture();
  try {
    const fence = f.runs.claim(f.run.id, "owner"), tools = new ToolBroker(f.runs, fence), requests = new RequestBroker(tools, syntheticTransport(f.scope));
    let rejectPending: (error: Error) => void = () => { /* Assigned before delivery. */ };
    const bridge = new ManagedPiBridge({ goal: f.run.goal, materials: f.scope.materials, candidateRootHandle: f.scope.candidateRootHandle,
      messages: [], tools, requests, emit: () => Promise.resolve(),
      checkpoint: messages => { f.runs.checkpoint(fence, messages, tools.provenance(), requests.lastAttemptId); },
    }, () => { f.runs.assertFence(fence); }, () => { /* Synthetic public frames only. */ }, () => { rejectPending(Error(bridge.failure)); });
    let serial = 0;
    const deliver = (operation: string, input: unknown = null) => new Promise<unknown>((resolve, reject) => {
      rejectPending = reject;
      bridge.receive({ sestinaTransport: "managed-v1", id: ++serial, operation, input }, frame => { resolve(frame.result); });
    });
    await deliver("context"); const body = await deliver("payload");
    bridge.prepare(JSON.stringify(body)); bridge.beforeSend(); bridge.sent(); bridge.responseComplete = true; bridge.usageKnown = true;
    const material = f.scope.materials[0]; if (!material) throw Error("fixture_material_missing");
    const call = { id: "read-once", name: "read_source", arguments: { artifactId: material.artifactId, revisionId: material.revisionId, fragmentId: "fragment-1", offset: 0, limit: 6000 } };
    await deliver("assistant", { text: "", calls: [call], finish: "toolUse", tokens: 20 });
    const first = await deliver("tool", call);
    expect(await deliver("tool", call)).toBe(first);
    expect(f.runs.budget(f.run.id)).toMatchObject({ requests: 1, tools: 1 });
    const ref = f.runs.read(f.run.id).checkpointRef; if (!ref) throw Error("checkpoint_missing");
    const checkpoint = f.runs.repository.record(f.run.id, "checkpoint", ref); if (!checkpoint) throw Error("checkpoint_missing");
    expect((checkpoint.payload.messages as { role: string }[]).filter(m => m.role === "toolResult")).toHaveLength(1);
    await expect(deliver("tool", { ...call, arguments: { ...call.arguments, fragmentId: "forbidden" } })).rejects.toThrow("request_binding_changed");
    expect(f.runs.budget(f.run.id).tools).toBe(1);
  } finally { await f.close(); }
});

it("token reservation and the original elapsed-time limit survive pause, direction and new grants", async () => {
  const f = await managedFixture(20000);
  try {
    let time = Date.now();
    const runs = new KernelRuns(f.k.database, f.k.projectId, () => time);
    const fence = runs.claim(f.run.id, "owner");
    const attempt = runs.reserve(fence, "request-a", "provider", { body: "x".repeat(10000), authorization: "grant_authorized" }, []);
    runs.dispatch(fence, attempt.id); runs.sent(fence, attempt.id);
    runs.observe(fence, attempt.id, { role: "assistant", content: [{ type: "text", text: "known" }], timestamp: time }); runs.settle(f.run.id, attempt.id);
    runs.stop(f.run.id, "pause"); runs.finishStop(f.run.id);
    const resumed = runs.claim(f.run.id, "owner-2");
    expect(() => runs.reserve(resumed, "request-b", "provider", { body: "x".repeat(10000) }, [])).toThrow("budget_exhausted");
    runs.stop(f.run.id, "pause"); runs.finishStop(f.run.id);
    const directed = runs.direction(f.run.id, 1, "Refine the same bounded task", f.scope, "synthetic-user", "direction-1");
    expect(directed.status).toBe("paused");
    const continued = runs.claim(f.run.id, "owner-3");
    expect(() => runs.reserve(continued, "request-c", "provider", { body: "x".repeat(10000) }, [])).toThrow("budget_exhausted");
    time += 300001;
    expect(() => runs.assertFence(continued)).toThrow("budget_exhausted");
    expect(runs.budget(f.run.id).requests).toBe(1);
  } finally { await f.close(); }
});

it("managed network bytes accumulate in existing attempts across pause and reject a fresh per-turn allowance", async () => {
  const f = await managedFixture();
  try {
    const firstFence = f.runs.claim(f.run.id, "owner");
    const first = f.runs.reserve(firstFence, "first", "provider", { body: "synthetic", authorization: "grant_authorized" }, []);
    f.runs.accountManagedNetwork(firstFence, first.id, 700000);
    f.runs.accountManagedNetwork(firstFence, first.id, 700000); // duplicate observation
    f.runs.dispatch(firstFence, first.id); f.runs.sent(firstFence, first.id);
    f.runs.observe(firstFence, first.id, { role: "assistant", content: [], timestamp: Date.now() }); f.runs.settle(f.run.id, first.id);
    f.runs.stop(f.run.id, "pause"); f.runs.finishStop(f.run.id);
    const nextFence = f.runs.claim(f.run.id, "continued");
    const next = f.runs.reserve(nextFence, "second", "provider", { body: "synthetic", authorization: "grant_authorized" }, []);
    expect(() => f.runs.accountManagedNetwork(nextFence, next.id, 400000)).toThrow("budget_exhausted");
    expect(f.runs.budget(f.run.id).networkBytes).toBe(700000);
  } finally { await f.close(); }
});


it("only the fixed managed Windows Pi may join teams; an embedded fallback never claims an external run", async () => {
  const f = await managedFixture();
  try {
    const collaboration = { schemaVersion: "1.0.0", mode: "parallel", participants: 3, depth: 1 };
    const host = f.scope.host;
    if (!host) throw Error("fixture_host_missing");
    expect(parseAgentScope({ ...f.scope, collaboration }).host?.product).toBe("pi-cli");
    expect(() => parseAgentScope({ ...f.scope, collaboration, managedPi: undefined })).toThrow("host_capability_missing");
    expect(() => parseAgentScope({ ...f.scope, collaboration, host: { ...host, product: "codex-cli" } })).toThrow();
    expect(() => parseAgentScope({ ...f.scope, collaboration, host: { ...host, version: "0.99.2" } })).toThrow();
    const service = new AgentRunService(f.runs, syntheticTransport(f.scope));
    expect(() => service.start(f.run.id)).toThrow("host_capability_missing");
    expect(f.runs.read(f.run.id).status).toBe("ready");
    expect(f.runs.budget(f.run.id).requests).toBe(0);
    service.close();
  } finally { await f.close(); }
});


import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve } from "node:path";

it("pipe fetch waits for HTTP completion before the next Pi tool turn", async () => {
  const child = spawn(process.execPath, ["--require", resolve("packages/application/native/windows-execution/pi-fetch.cjs"), "--input-type=module", "--eval", `
    process.stdin.on('data', () => setImmediate(() => console.log(JSON.stringify({type:'barrier'}))));
    const response = await fetch('http://127.0.0.1:9/v1/chat/completions',{method:'POST',body:'{}'});
    await response.body.getReader().read();
    console.log(JSON.stringify({type:'first-read'}));
    try { await fetch('http://127.0.0.1:9/v1/chat/completions',{method:'POST',body:'{}'}); }
    catch { console.log(JSON.stringify({type:'next-error'})); }
  `], { stdio: "pipe", windowsHide: true });
  const frames: {type?:string;sestinaTransport?:string;id?:number}[] = [];
  const lines = createInterface({ input: child.stdout });
  lines.on("line", line => { frames.push(JSON.parse(line) as typeof frames[number]); });
  child.stderr.resume();
  const send = (frame: Record<string, unknown>) => { child.stdin.write(JSON.stringify(frame)+"\n"); };
  try {
    await expect.poll(() => frames.filter(f => f.sestinaTransport === "request-v1").length).toBe(1);
    send({sestinaTransport:"response-v1",id:1,phase:"headers",status:200,headers:{"content-type":"text/event-stream"}});
    send({sestinaTransport:"response-v1",id:1,phase:"data",base64:Buffer.from("data: [DONE]\n\n").toString("base64")});
    send({type:"fixture_barrier"});
    await expect.poll(() => frames.some(f => f.type === "barrier")).toBe(true);
    expect(frames.filter(f => ["first-read","next-error"].includes(f.type ?? ""))).toEqual([]);
    send({sestinaTransport:"response-v1",id:1,phase:"end"});
    await expect.poll(() => frames.filter(f => f.sestinaTransport === "request-v1").length).toBe(2);
    expect(frames.some(f => f.type === "next-error")).toBe(false);
  } finally { lines.close(); child.kill(); await new Promise<void>(done => child.once("close", () => { done(); })); }
});
