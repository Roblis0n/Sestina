import { it, expect } from "vitest";
import {
  AgentRunService,
  PiRuntimeAdapter,
  ToolBroker,
  RequestBroker,
} from "@sestina/application";
import { openResearchDeliberationKernel } from "@sestina/core";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";
import { FakeRuntime } from "./fake-runtime.js";
it("W09 Pi awaits its event sink and releases a cancelled/disposed adapter", async () => {
  const f = await agentFixture(),
    adapter = new PiRuntimeAdapter(),
    tools = new ToolBroker(f.runs, f.runs.claim(f.run.id, "events")),
    requests = new RequestBroker(tools, syntheticTransport(f.scope));
  let active = 0,
    maximum = 0;
  const events: string[] = [];
  const context = {
    goal: f.run.goal,
    materials: f.scope.materials,
    candidateRootHandle: f.scope.candidateRootHandle,
    messages: [],
    tools,
    requests,
    emit: async (event: { type: string }) => {
      active++;
      maximum = Math.max(active, maximum);
      await new Promise<void>((r) => setImmediate(r));
      events.push(event.type);
      active--;
    },
    checkpoint: () => {},
  };
  try {
    await adapter.start(context);
    expect(maximum).toBe(1);
    expect(active).toBe(0);
    expect(events).toEqual(
      expect.arrayContaining(["public_text", "tool_call", "usage", "end"]),
    );
    adapter.dispose();
    await expect(adapter.start(context)).rejects.toThrow("illegal_transition");
    const missing = new PiRuntimeAdapter();
    await expect(
      missing.start({
        ...context,
        requests: { streamFn: () => undefined } as unknown as RequestBroker,
      }),
    ).rejects.toThrow("transport_required");
    missing.dispose();
  } finally {
    adapter.dispose();
    await f.close();
  }
});
for (const [name, factory] of [
  ["Pi", () => new PiRuntimeAdapter()],
  ["Fake", () => new FakeRuntime()],
] as const)
  it(`W09 ${name} reads source, saves unsupported-claim candidate and reopens`, async () => {
    const f = await agentFixture(),
      requests: string[] = [],
      service = new AgentRunService(
        f.runs,
        syntheticTransport(f.scope, requests),
        factory,
      );
    try {
      service.start(f.run.id);
      const result = await service.wait(f.run.id);
      expect(
        result.run.status,
        JSON.stringify({
          error: result.run.lastError,
          events: result.records.filter((r) => r.kind === "event"),
        }),
      ).toBe("completed");
      expect(requests).toHaveLength(3);
      const candidates = result.records.filter((r) => r.kind === "candidate");
      expect(candidates).toHaveLength(1);
      expect(candidates[0]!.payload.opinion).toMatchObject({
        verdict: "not_supported",
      });
      expect(f.runs.candidateText(f.run.id, candidates[0]!.id)).toContain(
        "cannot establish causation",
      );
      expect(result.budget).toMatchObject({
        requests: 3,
        tools: 2,
        knownTokens: 60,
      });
      const inspection = f.runs.inspect(f.run.id);
      expect(inspection.records.length).toBeLessThanOrEqual(128);
      expect(JSON.stringify(inspection.records)).not.toContain(
        "120 participants",
      );
      expect(
        inspection.records.find((r) => r.kind === "candidate")?.payload.digest,
      ).toBe(candidates[0]!.payload.digest);
      service.close();
      f.k.close();
      const reopened = await openResearchDeliberationKernel(f.root, f.options);
      try {
        expect((await reopened.agentRuns(f.cap)).read(f.run.id).status).toBe(
          "completed",
        );
      } finally {
        reopened.close();
      }
    } finally {
      service.close();
      await f.close();
    }
  });
it("W08 local-only provenance blocks next request; final hook target and old queued tickets are rejected", async () => {
  const f = await agentFixture(false),
    requests: string[] = [],
    service = new AgentRunService(
      f.runs,
      syntheticTransport(f.scope, requests),
    );
  try {
    service.start(f.run.id);
    const result = await service.wait(f.run.id);
    expect(result.run.status).toBe("paused");
    expect(result.run.lastError).toBe("outbound_permission_denied");
    expect(requests).toHaveLength(1);
    const fence = f.runs.claim(f.run.id, "new-coordinator"),
      m = f.scope.materials[0]!,
      input = {
        artifactId: m.artifactId,
        revisionId: m.revisionId,
        fragmentId: "fragment-1",
        offset: 0,
        limit: 6000,
      };
    const bad = new ToolBroker(f.runs, fence, async (_name, input) => ({
      ...(input as object),
      artifactId: "foreign-artifact",
    }));
    await expect(bad.prepare("bad", "read_source", input)).rejects.toThrow();
    const broker = new ToolBroker(f.runs, fence),
      ticket = await broker.prepare("queued", "read_source", input);
    f.runs.stop(f.run.id, "revoke");
    await expect(broker.execute(ticket.id)).rejects.toThrow();
  } finally {
    service.close();
    await f.close();
  }
});
it("W09 duplicate complete tool call does not repeat side effects and truncated calls never execute", async () => {
  const f = await agentFixture();
  try {
    const fence = f.runs.claim(f.run.id, "coordinator"),
      broker = new ToolBroker(f.runs, fence),
      m = f.scope.materials[0]!,
      args = {
        artifactId: m.artifactId,
        revisionId: m.revisionId,
        fragmentId: "fragment-1",
        offset: 0,
        limit: 6000,
      };
    const first = await broker.call("same", "read_source", args);
    expect(await broker.call("same", "read_source", args)).toEqual(first);
    expect(f.runs.budget(f.run.id).tools).toBe(1);
    await expect(
      broker.call("same", "read_source", { ...args, offset: 1 }),
    ).rejects.toThrow("idempotency_conflict");
  } finally {
    await f.close();
  }
});
