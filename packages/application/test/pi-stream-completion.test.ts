import { createServer } from "node:http";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  AGENT_DEFAULT_BUDGET, AGENT_TOOL_LIMITS, createKernelProject, kernelHash,
  openResearchDeliberationKernel, parseAgentScope, type AgentScope,
} from "@sestina/core";
import { ToolBroker } from "../src/agent/tool-broker.js";
import { RequestBroker, type ManagedAgentTransport } from "../src/agent/request-broker.js";
import { WindowsFetchBroker } from "../src/agent/hosts/windows-fetch-broker.js";
import { WINDOWS_PI_SYSTEM_PROMPT } from "../src/agent/hosts/windows-isolation.js";
import { ManagedPiBridge } from "../src/agent/hosts/managed-pi.js";

async function runStream(chunks: string[], managed = false) {
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      for (const chunk of chunks) response.write(chunk);
      response.end();
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("fixture_address");
  const origin = `http://127.0.0.1:${address.port}`;
  const root = "C:\\synthetic";
  const prompt = "synthetic task";
  const execution = {
    schemaVersion: "2.0.0" as const,
    boundary: "windows_lpac_brokered_v1" as const,
    runtimeDigest: "a".repeat(64),
    configurationId: "synthetic",
    requestedModel: "synthetic",
    network: { origin, maxConnections: 1, maxBytes: 65536, maxDurationMs: 3000 },
    authentication: { kind: "broker" as const, variable: "OPENAI_API_KEY" as const, credentialId: "synthetic", generation: 1 },
  };
  const frames: { phase?: unknown }[] = [];
  let sent = 0;
  let failedActive = 0;
  const bridge = {
    prepare: (body: string) => body,
    beforeSend: vi.fn(), sent: vi.fn(), accountNetwork: vi.fn(),
    failActive: () => { failedActive++; },
    responseComplete: false, usageKnown: false,
  };
  let finish: ((value: string) => void) | undefined;
  const finished = new Promise<string>(resolve => { finish = resolve; });
  const broker = new WindowsFetchBroker({
    execution, prompt, root, credential: () => "synthetic-key",
    ...(managed ? { managed: bridge as unknown as ManagedPiBridge } : {}),
    assertCurrent: vi.fn(), beforeSend: vi.fn(() => Promise.resolve()), onSent: () => { sent++; },
    reply: frame => {
      frames.push(frame);
      if (frame.phase === "end" || frame.phase === "error") finish?.(frame.phase);
    },
  });
  const body = {
    model: "synthetic", stream: true, max_tokens: 4096,
    messages: [
      { role: "system", content: `${WINDOWS_PI_SYSTEM_PROMPT}\n\n<cwd>\nC:/synthetic\n</cwd>` },
      { role: "user", content: prompt },
    ],
  };
  try {
    broker.receive({ sestinaTransport: "request-v1", id: 1, method: "POST", url: `${origin}/v1/chat/completions`, body: JSON.stringify(body) });
    const phase = await finished;
    return { phase, sent, unknown: broker.unknown, frames, usageKnown: broker.usageKnown, bridge, failedActive };
  } finally {
    await broker.dispose();
    server.closeAllConnections();
    await new Promise<void>(resolve => { server.close(() => { resolve(); }); });
  }
}

const partial = `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`;
const usage = `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 } })}\n\n`;

it("keeps a sent response unknown when the SSE stream ends without the completion event", async () => {
  const result = await runStream([partial, usage]);
  expect(result.sent).toBe(1);
  expect(result.phase).toBe("error");
  expect(result.unknown).toBe(true);
});

it("accepts a complete SSE response when its terminator is split across chunks", async () => {
  const result = await runStream([partial, usage, "data: [DO", "NE]\n\n"]);
  expect(result.phase).toBe("end");
  expect(result.unknown).toBe(false);
  expect(result.usageKnown).toBe(true);
});

it("recognizes valid CRLF events and a terminator without an optional space", async () => {
  const result = await runStream([partial.replaceAll("\n", "\r\n"), "data:[DONE]\r\n\r\n"]);
  expect(result.phase).toBe("end");
  expect(result.unknown).toBe(false);
  expect(result.usageKnown).toBe(false);
});

it("does not mistake model text or an unframed marker for a completed stream", async () => {
  const text = `data: ${JSON.stringify({ choices: [{ delta: { content: "[DONE]" } }] })}\n\n`;
  for (const suffix of ["", "data: [DONE]", "data: [DONE]\n"]) {
    const result = await runStream([text, suffix]);
    expect(result.phase).toBe("error");
    expect(result.unknown).toBe(true);
  }
});

it("rejects another data event after the completion event", async () => {
  for (const trailing of [usage, "data: {\"choices\": []}"]) {
    const result = await runStream([partial, "data: [DONE]\n\n", trailing]);
    expect(result.phase).toBe("error");
    expect(result.unknown).toBe(true);
  }
});

it("does not let the managed bridge settle an incomplete provider response", async () => {
  const incomplete = await runStream([partial, usage], true);
  expect(incomplete.phase).toBe("error");
  expect(incomplete.unknown).toBe(true);
  expect(incomplete.bridge.responseComplete).toBe(false);
  expect(incomplete.bridge.usageKnown).toBe(false);
  expect(incomplete.failedActive).toBe(1);
  const complete = await runStream([partial, usage, "data: [DONE]\n\n"], true);
  expect(complete.phase).toBe("end");
  expect(complete.bridge.responseComplete).toBe(true);
  expect(complete.bridge.usageKnown).toBe(true);
  expect(complete.failedActive).toBe(0);
});

it("records an interrupted managed response as unknown after a single dispatch", async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), "sestina-pi-stream-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const cap = Object.freeze({});
  await createKernelProject({projectPath: directory, title: "Synthetic interrupted request", confirmed: true});
  const kernel = await openResearchDeliberationKernel(directory, {
    resolveUser: value => value === cap ? {kind: "user", actorId: "synthetic-user"} : undefined,
  });
  onTestFinished(() => { kernel.close(); });
  const candidate = await kernel.intakeMaterial({
    requestId: "source-a", name: "test.md", mode: "text",
    text: "A synthetic survey observed a correlation without random assignment.",
  }, cap);
  const review = kernel.createReview("Register synthetic source", cap);
  const ready = await kernel.skipAssessment(review.id, review.version, cap);
  const prepared = kernel.prepareEffect(ready.id, ready.version, {
    kind: "register_material", candidateId: candidate.id, reason: "Synthetic test source",
  }, cap);
  const draft = prepared.effectDraft;
  if (!draft?.authorityCommandId) throw Error("missing_test_review");
  kernel.commitEffect(prepared.id, prepared.version, draft.previewHash, draft.authorityCommandId, cap);
  const artifact = kernel.materials(cap).artifacts[0];
  if (!artifact?.activeRevisionId) throw Error("missing_test_revision");
  const ref = {artifactId: artifact.id, revisionId: artifact.activeRevisionId};
  const source = kernel.readMaterialSource(ref, cap);
  expect(source.fragments.length).toBeGreaterThan(0);
  const scopeInput: AgentScope = {
    materials: [{...ref, fragmentIds: source.fragments.map(fragment => fragment.id),
      contentHash: source.material.parsed.digest, permissionVersion: source.material.privacyVersion, outbound: true}],
    tools: ["read_source", "source_statistics", "save_candidate", "submit_opinion"],
    provider: { endpoint: "http://127.0.0.1:8123/v1/chat/completions", model: "synthetic",
      configGeneration: 1, credentialBinding: "none", locality: "external", maxOutputTokens: 4096, timeoutMs: 30000 },
    toolLimits: AGENT_TOOL_LIMITS, candidateRootHandle: "candidates",
    budget: {...AGENT_DEFAULT_BUDGET}, validUntil: new Date(Date.now()+3600000).toISOString(),
  };
  const runs = await kernel.agentRuns(cap);
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(partial + usage);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("fixture_address");
  const origin = `http://127.0.0.1:${address.port}`;
  let broker: WindowsFetchBroker | undefined;
  try {
    const execution = {
      schemaVersion: "2.0.0" as const, boundary: "windows_lpac_brokered_v1" as const,
      configurationId: "synthetic", requestedModel: "synthetic", runtimeDigest: kernelHash("synthetic"),
      network: { origin, maxConnections: 1, maxBytes: 1048576, maxDurationMs: 3000 },
      authentication: { kind: "broker" as const, variable: "OPENAI_API_KEY" as const, credentialId: "synthetic", generation: 1 },
    };
    const scope = parseAgentScope({ ...scopeInput, provider: { ...scopeInput.provider, endpoint: origin + "/v1/chat/completions" },
      managedPi: { schemaVersion: "1.0.0", maxTokens: 200000, maxDurationMs: 300000 },
      host: { schemaVersion: "1.0.0", product: "pi-cli", version: "0.99.1", mode: "supervised_host",
        executableDigest: kernelHash("synthetic"), configDigest: kernelHash("synthetic"),
        credentialScope: "sestina_parent_lease", retention: "host_managed_unknown", execution },
    });
    const run = runs.create({ requestId: "synthetic-pi-stream", projectSessionId: "synthetic", goal: "Check the source", scope });
    runs.approve(run.id, run.revision, "synthetic-user");
    const fence = runs.claim(run.id, "synthetic-coordinator");
    const tools = new ToolBroker(runs, fence);
    const transport: ManagedAgentTransport = {
      identity: () => Promise.resolve(scope.provider),
      send: () => Promise.reject(Error("unexpected_embedded_transport")),
    };
    const requests = new RequestBroker(tools, transport);
    const bridge = new ManagedPiBridge({ goal: run.goal, materials: scope.materials, candidateRootHandle: scope.candidateRootHandle,
      messages: [], tools, requests, emit: () => Promise.resolve(), checkpoint: vi.fn(),
    }, () => { runs.assertFence(fence); }, vi.fn(), vi.fn());
    let serial = 0;
    const deliver = (operation: string) => new Promise<unknown>(resolve => {
      bridge.receive({ sestinaTransport: "managed-v1", id: ++serial, operation, input: null }, frame => { resolve(frame.result); });
    });
    await deliver("context");
    const body = await deliver("payload");
    let done: ((phase: string) => void) | undefined;
    const completed = new Promise<string>(resolve => { done = resolve; });
    let sent = 0;
    broker = new WindowsFetchBroker({ execution, prompt: run.goal, root: "C:\\synthetic", credential: () => "synthetic-key", managed: bridge,
      assertCurrent: () => { runs.assertFence(fence); }, beforeSend: () => Promise.resolve(), onSent: () => { sent++; },
      reply: frame => { if (frame.phase === "end" || frame.phase === "error") done?.(frame.phase); },
    });
    broker.receive({ sestinaTransport: "request-v1", id: 1, method: "POST", url: `${origin}/v1/chat/completions`, body: JSON.stringify(body) });
    expect(await completed).toBe("error");
    expect(sent).toBe(1);
    expect(broker.unknown).toBe(true);
    expect(bridge.responseComplete).toBe(false);
    const attempts = runs.repository.records(run.id, "attempt");
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.payload).toMatchObject({ state: "unknown_after_dispatch", sideEffectObservation: "unknown" });
    expect(runs.budget(run.id).requests).toBe(1);
    runs.stop(run.id, "pause");
    expect(runs.finishStop(run.id).status).toBe("uncertain");
    expect(() => runs.claim(run.id, "synthetic-resume")).toThrow("operation_unknown");
    expect(runs.budget(run.id).requests).toBe(1);
  } finally {
    await broker?.dispose();
    server.closeAllConnections();
    await new Promise<void>(resolve => { server.close(() => { resolve(); }); });
  }
});

it.each([
  'data: {"error":{"message":"synthetic provider error"}}\n\n',
  'data: {"choices":[], "error":{"code":"synthetic"}}\n\n',
  'data: {"broken":\n\n',
])("does not settle a failed stream followed by a terminator: %s", async failure => {
  const result = await runStream([partial, failure, "data: [DONE]\n\n"], true);
  expect(result.phase).toBe("error");
  expect(result.unknown).toBe(true);
  expect(result.sent).toBe(1);
  expect(result.bridge.responseComplete).toBe(false);
  expect(result.failedActive).toBe(1);
  expect(result.frames.filter(frame => frame.phase === "end" || frame.phase === "error")).toHaveLength(1);
});
