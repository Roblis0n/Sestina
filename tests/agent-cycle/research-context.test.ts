import { describe, expect, it } from "vitest";
import { parseAgentScope, isAgentScopeSubset, TEAM_TOOLS } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";
import {
  AgentRunService,
  RequestBroker,
  ToolBroker,
  AGENT_SYSTEM,
  AGENT_TOOL_DEFINITIONS,
} from "@sestina/application";
import { syntheticTransport } from "./agent-fixture.js";

describe("W17 explicit research context permissions", () => {
  it("old grants never acquire memory, retention or model compression permissions", async () => {
    const f = await agentFixture();
    try {
      const context = {
        schemaVersion: "1.0.0",
        memories: [],
        constraints: [],
        retention: "memory_proposals",
        compression: "model_summary",
        maxBytes: 32768,
      };
      const child = parseAgentScope({ ...f.scope, context });
      expect(isAgentScopeSubset(child, f.scope)).toBe(false);
      expect(parseAgentScope(f.scope)).not.toHaveProperty("context");
      expect(
        isAgentScopeSubset(
          parseAgentScope({
            ...f.scope,
            context: {
              ...context,
              retention: "candidates_only",
              compression: "deterministic",
            },
          }),
          child,
        ),
      ).toBe(true);
    } finally {
      await f.close();
    }
  });
  it("a memory rejected from context does not prevent the approved source task", async () => {
    const f = await agentFixture();
    try {
      const scope = parseAgentScope({
        ...f.scope,
        context: {
          schemaVersion: "1.0.0",
          memories: [],
          constraints: [],
          retention: "candidates_only",
          compression: "deterministic",
          maxBytes: 32768,
        },
      });
      const run = f.runs.create({
        requestId: "without-memory",
        projectSessionId: "session-1",
        goal: f.run.goal,
        scope,
      });
      expect(run.status).toBe("draft");
      expect(() =>
        parseAgentScope({
          ...scope,
          context: { ...scope.context, globalHistory: true },
        }),
      ).toThrow();
    } finally {
      await f.close();
    }
  });
  it("retains real producer and sources, sends only approved current memory, and excludes a changed goal", async () => {
    const f = await agentFixture();
    try {
      const context = {
        schemaVersion: "1.0.0" as const,
        memories: [],
        constraints: [],
        retention: "memory_proposals" as const,
        compression: "deterministic" as const,
        maxBytes: 32768,
      };
      const origin = f.runs.create({
        requestId: "origin",
        projectSessionId: "session-1",
        goal: f.run.goal,
        scope: { ...f.scope, context },
      });
      f.runs.approve(origin.id, origin.revision, "synthetic-user");
      const fence = f.runs.claim(origin.id, "synthetic-producer");
      const c = f.runs.candidate(
        fence,
        "memory-result",
        {
          name: "research-memory.md",
          text: "SYNTHETIC_MEMORY: the candidate says causal proof, but source says association; this is an unresolved conflict.",
          rootHandle: f.scope.candidateRootHandle,
          opinion: null,
        },
        [f.source.sourceRef],
      );
      f.runs.finish(fence);
      const proposal = f.runs.memoryProposal(origin.id, c.id);
      expect(proposal.input.origin.producerId).toBe("synthetic-producer");
      f.k.governMemory(
        "create-source-memory",
        proposal.projectStateRevision,
        { ...proposal.input, outboundPolicy: "explicit_manifest_only" },
        f.cap,
      );
      let m = f.k.memory(f.cap).items[0]!.item;
      f.k.governMemory(
        "confirm-source-memory",
        f.k.memory(f.cap).projectStateRevision,
        {
          action: "confirm",
          itemId: m.id,
          expectedVersion: m.version,
          publicReason: "Keep as working context, not evidence",
        },
        f.cap,
      );
      m = f.k.memory(f.cap).items[0]!.item;
      if (m.state === "forgotten") throw Error("unexpected forgotten memory");
      const scope = {
        ...f.scope,
        context: {
          ...context,
          memories: [
            {
              id: m.id,
              version: m.version,
              contentHash: m.contentHash,
              outbound: true,
            },
          ],
        },
      };
      const isolated = f.runs.create({
        requestId: "independent-memory",
        projectSessionId: "session-1",
        goal: f.run.goal,
        scope: {
          ...scope,
          tools: [...scope.tools, ...TEAM_TOOLS],
          collaboration: {
            schemaVersion: "1.0.0",
            mode: "independent",
            participants: 3,
            depth: 1,
          },
        },
      });
      expect(f.runs.context(isolated.id).excluded[0]?.reason).toBe(
        "independent_first_round",
      );
      const next = f.runs.create({
        requestId: "next-run",
        projectSessionId: "session-1",
        goal: f.run.goal,
        scope,
      });
      f.runs.approve(next.id, next.revision, "synthetic-user");
      const requests: string[] = [];
      const service = new AgentRunService(
        f.runs,
        syntheticTransport(scope, requests),
      );
      service.start(next.id);
      await service.wait(next.id);
      expect(requests.length).toBeGreaterThan(0);
      expect(requests[0]).toContain("SYNTHETIC_MEMORY");
      expect(requests[0]).toContain("working_memory_non_authoritative");
      const attempt = f.runs
        .details(next.id)
        .records.find(
          (r) => r.kind === "attempt" && r.payload.type === "provider",
        )!;
      expect(attempt.payload.input).toHaveProperty("contextBundle");
      expect(f.runs.inspect(next.id).contextUsed).toHaveProperty("attemptId");
      const other = f.runs.create({
        requestId: "different-goal",
        projectSessionId: "session-1",
        goal: "A different research target",
        scope,
      });
      expect(f.runs.context(other.id).included).toHaveLength(0);
      expect(f.runs.context(other.id).excluded[0]?.reason).toBe("goal_changed");
      const legacyFence = f.runs.claim(f.run.id, "legacy-producer");
      f.runs.candidate(
        legacyFence,
        "legacy-result",
        {
          name: "old.md",
          text: "Old grant",
          rootHandle: f.scope.candidateRootHandle,
          opinion: null,
        },
        [f.source.sourceRef],
      );
      expect(() => f.runs.memoryProposal(f.run.id, "legacy-result")).toThrow(
        "memory_retention_not_authorized",
      );
      service.close();
    } finally {
      await f.close();
    }
  });
  it("W17-T02 same-topic runs in another project cannot retrieve or send private memory", async () => {
    const a = await agentFixture(),
      b = await agentFixture();
    try {
      a.k.governMemory(
        "private-note",
        a.k.memory(a.cap).projectStateRevision,
        {
          action: "create",
          kind: "working_hint",
          content: { text: "PROJECT_A_PRIVATE_SYNTHETIC_MEMORY" },
          retention: { policy: "until_unpinned" },
          sensitivity: "project_private",
          outboundPolicy: "explicit_manifest_only",
          publicReason: "User supplied synthetic note",
        },
        a.cap,
      );
      let memory = a.k.memory(a.cap).items[0]!.item;
      a.k.governMemory(
        "confirm-private-note",
        a.k.memory(a.cap).projectStateRevision,
        {
          action: "confirm",
          itemId: memory.id,
          expectedVersion: memory.version,
          publicReason: "Synthetic confirmation",
        },
        a.cap,
      );
      memory = a.k.memory(a.cap).items[0]!.item;
      if (memory.state === "forgotten") throw Error("unexpected");
      const scope = {
        ...b.scope,
        context: {
          schemaVersion: "1.0.0" as const,
          memories: [
            {
              id: memory.id,
              version: memory.version,
              contentHash: memory.contentHash,
              outbound: true,
            },
          ],
          constraints: [],
          retention: "candidates_only" as const,
          compression: "deterministic" as const,
          maxBytes: 32768,
        },
      };
      const run = b.runs.create({
        requestId: "foreign-note",
        projectSessionId: "same-user",
        goal: a.run.goal,
        scope,
      });
      b.runs.approve(run.id, run.revision, "synthetic-user");
      expect(b.runs.context(run.id).included).toEqual([]);
      expect(b.runs.context(run.id).excluded[0]?.reason).toBe(
        "source_unavailable",
      );
      const requests: string[] = [],
        service = new AgentRunService(
          b.runs,
          syntheticTransport(scope, requests),
        );
      service.start(run.id);
      await service.wait(run.id);
      service.close();
      expect(requests.length).toBeGreaterThan(0);
      expect(requests.join()).not.toContain(
        "PROJECT_A_PRIVATE_SYNTHETIC_MEMORY",
      );
    } finally {
      await a.close();
      await b.close();
    }
  });
  it("W17-T04 model compression and retries consume the parent budget and preserve a paused run", async () => {
    const f = await agentFixture();
    try {
      const scope = {
        ...f.scope,
        budget: { ...f.scope.budget, requests: 1 },
        context: {
          schemaVersion: "1.0.0" as const,
          memories: [],
          constraints: [],
          retention: "candidates_only" as const,
          compression: "model_summary" as const,
          maxBytes: 16384,
        },
      };
      const run = f.runs.create({
        requestId: "compression",
        projectSessionId: "session-1",
        goal: f.run.goal,
        scope,
      });
      f.runs.approve(run.id, run.revision, "synthetic-user");
      const fence = f.runs.claim(run.id, "compressor"),
        tools = new ToolBroker(f.runs, fence);
      let calls = 0;
      const broker = new RequestBroker(tools, {
        identity: async () => scope.provider,
        send: async (_body, _identity, _signal, before, onSent) => {
          before();
          onSent();
          calls++;
          return {
            text: "Summary truncated",
            calls: [],
            finish: "length",
            tokens: 10,
          };
        },
      });
      const messages: Parameters<RequestBroker["request"]>[0]["messages"] = [
        {
          role: "system",
          content: AGENT_SYSTEM,
          toolsAdded: AGENT_TOOL_DEFINITIONS.filter((t) =>
            scope.tools.includes(t.name as never),
          ),
          timestamp: 1,
        },
        { role: "user", content: "Approved goal", timestamp: 2 },
      ];
      for (let i = 0; i < 9; i++)
        messages.push(
          { role: "user", content: "Continue", timestamp: 3 + i },
          {
            role: "assistant",
            content: [
              {
                type: "text",
                text: "Non-authoritative commentary ".repeat(190),
              },
            ],
            api: "openai-completions",
            provider: "sestina-managed",
            model: "synthetic",
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                total: 0,
              },
            },
            stopReason: "stop",
            timestamp: 20 + i,
          },
        );
      await expect(
        broker.request({ messages }, new AbortController().signal),
      ).rejects.toHaveProperty("code", "budget_exhausted");
      f.runs.finish(fence, "budget_exhausted");
      expect(calls).toBe(1);
      expect(f.runs.budget(run.id).requests).toBe(1);
      expect(f.runs.read(run.id).status).toBe("paused");
      expect(
        f.runs
          .details(run.id)
          .records.filter((r) => r.kind === "attempt")
          .map((r) => (r.payload.input as { purpose: string }).purpose),
      ).toEqual(["context_compaction"]);
    } finally {
      await f.close();
    }
  });
});
