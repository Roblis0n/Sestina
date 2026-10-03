import { describe, expect, it } from "vitest";
import {
  HostRuntimeAdapter,
  ToolBroker,
  RequestBroker,
  type HostRunIdentity,
  type HostRunPort,
} from "@sestina/application";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";

const products = [
  ["codex-cli", "0.159.0-alpha.7"],
  ["antigravity", "1.2.11"],
  ["pi-cli", "0.99.1"],
  ["claude-code-cli", "2.1.285"],
  ["grok-build", "1.0.44"],
] as const;
function identity(
  product: HostRunIdentity["product"],
  version: string,
): HostRunIdentity {
  return {
    schemaVersion: "1.0.0",
    product,
    version,
    mode: "supervised_host",
    executableDigest: "a".repeat(64),
    configDigest: "b".repeat(64),
    credentialScope: "isolated_host_owned",
    retention: "host_managed_unknown",
  };
}
describe("host lifecycle through real Kernel grant, accounting, and candidate boundary", () => {
  for (const [product, version] of products)
    it(`${product} has its own host attempt and candidates without invoking embedded transport`, async () => {
      const f = await agentFixture();
      const selected = identity(product, version);
      const scope = {
        ...f.scope,
        provider: { ...f.scope.provider, locality: "external" as const },
        host: selected,
      };
      const run = f.runs.create({
        requestId: `host-${product}`,
        projectSessionId: "host-session",
        goal: "Check the approved survey",
        scope,
      });
      f.runs.approve(run.id, run.revision, "synthetic-user");
      const tools = new ToolBroker(
        f.runs,
        f.runs.claim(run.id, `test-${product}`),
      );
      let prompts = 0;
      let providerCalls = 0;
      const managed = syntheticTransport(scope);
      const port: HostRunPort = {
        identity: selected,
        async start(prompt, beforeWrite, onSent) {
          prompts++;
          beforeWrite();
          onSent();
          const payload = JSON.parse(prompt) as {
            fragments: { sourceKey: string; text: string }[];
          };
          expect(payload.fragments[0]?.text).toContain(
            "cannot establish causation",
          );
          return {
            sessionId: `session-${product}`,
            status: "completed",
            text: JSON.stringify({
              schemaVersion: "1.0.0",
              candidates: [
                {
                  name: "host-findings.md",
                  text: "The observational survey cannot prove causation.",
                  sources: [payload.fragments[0]!.sourceKey],
                  opinion: {
                    verdict: "not_supported",
                    publicReason: "No random assignment.",
                  },
                },
              ],
            }),
            usage: [
              { type: "usage", mode: "cumulative", tokens: 100, sequence: 1 },
              { type: "usage", mode: "cumulative", tokens: 160, sequence: 2 },
              { type: "usage", mode: "cumulative", tokens: 160, sequence: 3 },
            ],
          };
        },
        cancel: () => ({ status: "requested" }),
        dispose: () => {},
      };
      const runtime = new HostRuntimeAdapter(async () => port, selected);
      const events: string[] = [];
      try {
        await runtime.start({
          goal: run.goal,
          materials: scope.materials,
          candidateRootHandle: scope.candidateRootHandle,
          messages: [],
          tools,
          requests: new RequestBroker(tools, {
            ...managed,
            send: async (...args) => {
              providerCalls++;
              return managed.send(...args);
            },
          }),
          emit: async (e) => {
            events.push(e.type);
          },
          checkpoint: () => {},
        });
        expect(prompts).toBe(1);
        expect(providerCalls).toBe(0);
        const records = f.runs.repository.records(run.id);
        expect(
          records.filter(
            (r) => r.kind === "attempt" && r.payload.type === "host",
          ),
        ).toHaveLength(1);
        expect(records.filter((r) => r.kind === "candidate")).toHaveLength(1);
        expect(
          records.filter(
            (r) => r.kind === "attempt" && r.payload.type === "provider",
          ),
        ).toHaveLength(0);
        expect(f.runs.budget(run.id)).toMatchObject({
          requests: 1,
          knownTokens: 160,
          cost: "unknown",
        });
        expect(events.at(-1)).toBe("end");
      } finally {
        runtime.dispose();
        await f.close();
      }
    });
  it("does not create a connection for a source lacking outbound approval", async () => {
    const f = await agentFixture(false),
      selected = identity("pi-cli", "0.99.1"),
      scope = {
        ...f.scope,
        provider: { ...f.scope.provider, locality: "external" as const },
        host: selected,
      };
    const run = f.runs.create({
      requestId: "private-host",
      projectSessionId: "host-session",
      goal: "Private study",
      scope,
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const tools = new ToolBroker(f.runs, f.runs.claim(run.id, "private-host"));
    let connects = 0;
    const runtime = new HostRuntimeAdapter(async () => {
      connects++;
      throw Error("must not connect");
    }, selected);
    try {
      await expect(
        runtime.start({
          goal: run.goal,
          materials: scope.materials,
          candidateRootHandle: scope.candidateRootHandle,
          messages: [],
          tools,
          requests: new RequestBroker(tools, syntheticTransport(scope)),
          emit: async () => {},
          checkpoint: () => {},
        }),
      ).rejects.toThrow("outbound_permission_denied");
      expect(connects).toBe(0);
    } finally {
      runtime.dispose();
      await f.close();
    }
  });
});

it("reuses a settled host response after candidate publication fails, without sending again", async () => {
  const f = await agentFixture(),
    selected = identity("pi-cli", "0.99.1"),
    scope = {
      ...f.scope,
      provider: { ...f.scope.provider, locality: "external" as const },
      host: selected,
    };
  const run = f.runs.create({
    requestId: "host-recovery",
    projectSessionId: "host-session",
    goal: "Check survey",
    scope,
  });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  const fence = f.runs.claim(run.id, "host-recovery");
  const tools = new ToolBroker(f.runs, fence);
  let connects = 0,
    prompts = 0;
  const factory = async (): Promise<HostRunPort> => {
    connects++;
    return {
      identity: selected,
      async start(prompt, before, onSent) {
        prompts++;
        before();
        onSent();
        const p = JSON.parse(prompt);
        return {
          text: JSON.stringify({
            schemaVersion: "1.0.0",
            candidates: [
              {
                name: "result.md",
                text: "Candidate only",
                sources: [p.fragments[0].sourceKey],
                opinion: {
                  verdict: "not_supported",
                  publicReason: "Observational source",
                },
              },
            ],
          }),
          sessionId: "owned",
          status: "completed",
          usage: [],
        };
      },
      cancel: () => ({ status: "requested" }),
      dispose: () => {},
    };
  };
  const context = {
    goal: run.goal,
    materials: scope.materials,
    candidateRootHandle: scope.candidateRootHandle,
    messages: [],
    tools,
    requests: new RequestBroker(tools, syntheticTransport(scope)),
    emit: async () => {},
    checkpoint: () => {},
  };
  const realCall = tools.call.bind(tools);
  tools.call = async (id, name, input) => {
    if (name === "submit_opinion")
      throw Error("synthetic publication interruption");
    return realCall(id, name, input);
  };
  const first = new HostRuntimeAdapter(factory, selected),
    second = new HostRuntimeAdapter(factory, selected);
  try {
    await expect(first.start(context)).rejects.toThrow(
      "synthetic publication interruption",
    );
    tools.call = realCall;
    await second.start(context);
    expect(connects).toBe(1);
    expect(prompts).toBe(1);
    expect(
      f.runs.repository.records(run.id).filter((r) => r.kind === "candidate"),
    ).toHaveLength(1);
    expect(f.runs.budget(run.id).requests).toBe(1);
  } finally {
    await first.dispose();
    await second.dispose();
    await f.close();
  }
});

it("rejects nested hidden-reasoning fields before any host response is persisted", async () => {
  const f = await agentFixture(),
    selected = identity("pi-cli", "0.99.1"),
    scope = {
      ...f.scope,
      provider: { ...f.scope.provider, locality: "external" as const },
      host: selected,
    };
  const run = f.runs.create({
    requestId: "host-malformed",
    projectSessionId: "host-session",
    goal: "Check survey",
    scope,
  });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  const tools = new ToolBroker(f.runs, f.runs.claim(run.id, "host-malformed"));
  const runtime = new HostRuntimeAdapter(
    async () => ({
      identity: selected,
      async start(prompt, before, onSent) {
        before();
        onSent();
        const p = JSON.parse(prompt);
        return {
          text: JSON.stringify({
            schemaVersion: "1.0.0",
            candidates: [
              {
                name: "result.md",
                text: "Candidate",
                sources: [p.fragments[0].sourceKey],
                opinion: null,
                thinking: "forbidden hidden transcript",
              },
            ],
          }),
          sessionId: "owned",
          status: "completed",
          usage: [],
        };
      },
      cancel: () => ({ status: "requested" }),
      dispose: () => {},
    }),
    selected,
  );
  try {
    await expect(
      runtime.start({
        goal: run.goal,
        materials: scope.materials,
        candidateRootHandle: scope.candidateRootHandle,
        messages: [],
        tools,
        requests: new RequestBroker(tools, syntheticTransport(scope)),
        emit: async () => {},
        checkpoint: () => {},
      }),
    ).rejects.toThrow();
    const attempts = f.runs.repository
      .records(run.id)
      .filter((r) => r.kind === "attempt" && r.payload.type === "host");
    expect(JSON.stringify(attempts)).not.toContain(
      "forbidden hidden transcript",
    );
  } finally {
    await runtime.dispose();
    await f.close();
  }
});

it("does not replay a dispatched unknown host attempt even in a new runtime instance", async () => {
  const f = await agentFixture(),
    selected = identity("pi-cli", "0.99.1"),
    scope = {
      ...f.scope,
      provider: { ...f.scope.provider, locality: "external" as const },
      host: selected,
    };
  const run = f.runs.create({
    requestId: "host-unknown",
    projectSessionId: "host-session",
    goal: "Check survey",
    scope,
  });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  const tools = new ToolBroker(f.runs, f.runs.claim(run.id, "host-unknown"));
  let connects = 0;
  const factory = async (): Promise<HostRunPort> => {
    connects++;
    return {
      identity: selected,
      async start(_prompt, before, onSent) {
        before();
        onSent();
        return {
          text: "partial",
          sessionId: "owned",
          status: "unknown",
          usage: [],
        };
      },
      cancel: () => ({ status: "requested" }),
      dispose: () => {},
    };
  };
  const context = {
    goal: run.goal,
    materials: scope.materials,
    candidateRootHandle: scope.candidateRootHandle,
    messages: [],
    tools,
    requests: new RequestBroker(tools, syntheticTransport(scope)),
    emit: async () => {},
    checkpoint: () => {},
  };
  const first = new HostRuntimeAdapter(factory, selected),
    second = new HostRuntimeAdapter(factory, selected);
  try {
    await expect(first.start(context)).rejects.toThrow("operation_unknown");
    await expect(second.start(context)).rejects.toThrow("operation_unknown");
    expect(connects).toBe(1);
    expect(f.runs.budget(run.id)).toMatchObject({
      requests: 1,
      unknownRequests: 1,
      usageUnknown: true,
    });
  } finally {
    await first.dispose();
    await second.dispose();
    await f.close();
  }
});

it("refuses a host selection carrying a local-provider privacy classification", async () => {
  const f = await agentFixture();
  try {
    expect(() =>
      f.runs.create({
        requestId: "host-local-privacy",
        projectSessionId: "host-session",
        goal: "Check survey",
        scope: { ...f.scope, host: identity("pi-cli", "0.99.1") },
      }),
    ).toThrow("permission_denied");
  } finally {
    await f.close();
  }
});

for (const terminal of [
  "cancelled",
  "failed",
  "unknown",
  "malformed",
  "revoked",
] as const)
  it(`retains measured usage before ${terminal} blocks candidate publication`, async () => {
    const f = await agentFixture(),
      selected = identity("pi-cli", "0.99.1"),
      scope = {
        ...f.scope,
        provider: { ...f.scope.provider, locality: "external" as const },
        host: selected,
      };
    const run = f.runs.create({
      requestId: `usage-${terminal}`,
      projectSessionId: "host-session",
      goal: "Check survey",
      scope,
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const tools = new ToolBroker(
      f.runs,
      f.runs.claim(run.id, `usage-${terminal}`),
    );
    const runtime = new HostRuntimeAdapter(
      async () => ({
        identity: selected,
        async start(_prompt, before, onSent) {
          before();
          onSent();
          if (terminal === "revoked") f.runs.stop(run.id, "revoke");
          return {
            text: "not candidate JSON",
            sessionId: "owned-usage",
            status:
              terminal === "malformed" || terminal === "revoked"
                ? "completed"
                : terminal,
            usage: [
              { type: "usage", mode: "cumulative", tokens: 320, sequence: 1 },
            ],
          };
        },
        cancel: () => ({ status: "requested" }),
        dispose: () => {},
      }),
      selected,
    );
    try {
      await expect(
        runtime.start({
          goal: run.goal,
          materials: scope.materials,
          candidateRootHandle: scope.candidateRootHandle,
          messages: [],
          tools,
          requests: new RequestBroker(tools, syntheticTransport(scope)),
          emit: async () => {},
          checkpoint: () => {},
        }),
      ).rejects.toThrow();
      expect(f.runs.budget(run.id)).toMatchObject({
        knownTokens: 320,
        unknownRequests: 1,
        cost: "unknown",
      });
      expect(
        f.runs.repository.records(run.id).filter((r) => r.kind === "candidate"),
      ).toHaveLength(0);
    } finally {
      await runtime.dispose();
      await f.close();
    }
  });
