import { it, expect } from "vitest";
import { createServer } from "node:http";
import { join } from "node:path";
import { once } from "node:events";
import {
  AgentRunService,
  ProviderConfigurationService,
  createFileProviderConfigStore,
  createManagedAgentTransport,
} from "@sestina/application";
import { openResearchDeliberationKernel } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";
it("W09 late response after user direction retains its original attribution and settles consumption", async () => {
  const f = await agentFixture();
  let release!: () => void, dispatched!: () => void;
  const pending = new Promise<void>((r) => {
      release = r;
    }),
    sent = new Promise<void>((r) => {
      dispatched = r;
    });
  const service = new AgentRunService(f.runs, {
    identity: async () => f.scope.provider,
    send: async (_body, _identity, _signal, beforeWrite, onSent) => {
      await beforeWrite();
      onSent();
      dispatched();
      await pending;
      return {
        text: "Late public response",
        calls: [],
        finish: "stop",
        tokens: 37,
      };
    },
  });
  try {
    service.start(f.run.id);
    await sent;
    const original = f.runs.read(f.run.id);
    f.runs.direction(
      f.run.id,
      1,
      "A narrower user question",
      f.scope,
      "synthetic-user",
      "late-direction",
    );
    service.interruptForDirection(f.run.id);
    release();
    const d = await service.wait(f.run.id),
      event = d.records.find(
        (r) => r.kind === "event" && r.payload.type === "stale_result",
      )!,
      usage = d.records.find((r) => r.kind === "usage")!;
    expect(d.run.goalRevision).toBe(2);
    expect(d.run.status).toBe("paused");
    expect(d.budget.knownTokens).toBe(37);
    for (const record of [event, usage])
      expect(record).toMatchObject({
        goalRevision: 1,
        runEpoch: original.runEpoch,
        grantRevision: 1,
      });
    expect(d.records.filter((r) => r.kind === "attempt")).toHaveLength(1);
  } finally {
    release();
    service.close();
    await f.close();
  }
});
it.each(["lost_response", "truncated_arguments", "hidden_reasoning"])(
  "W09/W10 managed transport: %s",
  async (mode) => {
    const f = await agentFixture();
    let executions = 0;
    const server = createServer(async (req, res) => {
      for await (const _ of req) {
        void _;
      }
      executions++;
      if (mode === "lost_response") {
        req.socket.destroy();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: mode === "truncated_arguments" ? "length" : "stop",
              message: {
                content: "Public synthetic result",
                reasoning_content: "PRIVATE_THINKING_MUST_NOT_PERSIST",
                tool_calls:
                  mode === "truncated_arguments"
                    ? [
                        {
                          id: "half",
                          type: "function",
                          function: {
                            name: "read_source",
                            arguments: '{"artifactId":',
                          },
                        },
                      ]
                    : [],
              },
            },
          ],
          usage: { total_tokens: 8 },
        }),
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw Error("server unavailable");
    const secrets = {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
      describe: async () => ({ configured: false }),
      health: async () => ({ available: false, backend: "none" as const }),
    };
    const settings = new ProviderConfigurationService(
      createFileProviderConfigStore({
        filePath: join(f.root, "synthetic-provider.json"),
      }),
      secrets,
    );
    await settings.save({
      providerId: "synthetic",
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      model: "fake",
      timeoutMs: 3000,
      maxOutputTokens: 4096,
    });
    const transport = createManagedAgentTransport(settings),
      scope = { ...f.scope, provider: await transport.identity() },
      run = f.runs.create({
        requestId: "network-task",
        projectSessionId: "test",
        goal: "Synthetic claim check",
        scope,
      });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const service = new AgentRunService(f.runs, transport);
    try {
      service.start(run.id);
      const d = await service.wait(run.id);
      expect(executions).toBe(1);
      expect(
        d.records.filter(
          (r) => r.kind === "attempt" && r.payload.type === "tool",
        ),
      ).toHaveLength(0);
      expect(JSON.stringify(d)).not.toContain(
        "PRIVATE_THINKING_MUST_NOT_PERSIST",
      );
      expect(d.run.status).toBe(
        mode === "lost_response" ? "uncertain" : "awaiting_user",
      );
      if (mode === "lost_response") {
        expect(d.budget.unknownRequests).toBe(1);
        service.close();
        f.k.close();
        const reopened = await openResearchDeliberationKernel(f.root, {
          ...f.options,
          exclusiveLease: true,
        });
        try {
          const runs = await reopened.agentRuns(f.cap);
          runs.recover(true);
          expect(runs.read(run.id).status).toBe("uncertain");
          expect(() =>
            new AgentRunService(runs, transport).start(run.id),
          ).toThrow("operation_unknown");
          expect(executions).toBe(1);
        } finally {
          reopened.close();
        }
      }
    } finally {
      service.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await f.close();
    }
  },
);
