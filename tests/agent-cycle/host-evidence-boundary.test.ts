import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GrokBuildProtocol,
  HostRegistry,
  KernelApplicationApi,
  hostProfile,
  type ManagedAgentTransport,
} from "@sestina/application";
import type { AgentProviderIdentity, AgentRun } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("W25 Provider, Host, and platform evidence boundaries", () => {
  it("W25-T03 keeps a Grok API Provider distinct from an absent Grok Build process and protocol", async () => {
    const f = await agentFixture();
    f.k.close();
    const emptyPath = join(f.root, "empty-synthetic-bin");
    await mkdir(emptyPath);
    vi.stubEnv("PATH", emptyPath);
    const fetch = vi.fn(() => {
      throw new Error("unexpected_network_call");
    });
    vi.stubGlobal("fetch", fetch);
    const provider: AgentProviderIdentity = {
      ...f.scope.provider,
      endpoint: "https://api.x.ai/v1/chat/completions",
      // Deliberate name collision: a model label cannot establish Host identity.
      model: "grok-build",
      locality: "external",
      credentialBinding: "none",
    };
    const send = vi.fn<ManagedAgentTransport["send"]>(async () => {
      throw new Error("unexpected_model_call");
    });
    const api = new KernelApplicationApi({
      agentTransport: { identity: async () => provider, send },
    });
    const execute = <T = unknown>(
      action: string,
      input?: Record<string, unknown>,
    ) =>
      api.execute({
        projectId: api.status().projectId,
        sessionGeneration: api.status().sessionGeneration,
        action,
        ...(input ? { input } : {}),
      }) as Promise<T>;
    try {
      await api.open({ projectPath: f.root });
      const options = await execute<{ provider: AgentProviderIdentity }>(
        "agent_options",
      );
      expect(options.provider).toEqual(provider);
      const before =
        await execute<ReturnType<HostRegistry["list"]>>("agent_hosts");
      expect(
        before.find((host) => host.product === "grok-build"),
      ).toMatchObject({
        product: "grok-build",
        version: null,
        installation: "unknown",
        executable: null,
        connected: false,
        connectionState: "unknown",
        modelValidation: "not_run",
        executionEvidence: "not_run",
      });
      const input = {
        requestId: "grok-api-provider-only",
        goal: "Synthetic Grok Provider configuration boundary",
        materials: f.scope.materials,
        budget: f.scope.budget,
        validUntil: f.scope.validUntil,
      };
      const run = await execute<AgentRun>("agent_create", input);
      expect(run.scope.provider).toEqual(provider);
      expect(run.scope.host).toBeUndefined();
      expect(run.status).toBe("draft");

      // Actual registry selection must reject absent lifecycle identity even
      // when the configured Provider's model name matches the Host product.
      await expect(
        execute("agent_create", {
          ...input,
          requestId: "grok-api-is-not-build",
          hostProduct: "grok-build",
        }),
      ).rejects.toThrow("host_not_connected");
      const after =
        await execute<ReturnType<HostRegistry["list"]>>("agent_hosts");
      expect(after).toEqual(before);
      expect(send).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      await api.quiesce();
      api.close();
      await f.close();
    }
  });

  it("W25-T05 does not promote documented Windows support or a synthetic ACP result into native or model evidence", async () => {
    // Consume the repository's actual public capability card, not a fabricated
    // acceptance record. Its documented platforms and observations are distinct.
    const cards = JSON.parse(
      await readFile(
        new URL(
          "../../docs/agent-cycle/one-shot/host-capability-cards.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as {
      cards: {
        product: string;
        adapterVersionPin: string;
        documentedPlatforms: string[] | null;
        localTestPlatform: string;
        windowsAcceptance: string;
        macosAcceptance: string;
        modelValidation: string;
        protocolEvidence: string;
      }[];
    };
    const documented = cards.cards.find(
      (card) => card.product === "grok-build",
    );
    expect(documented).toBeDefined();
    expect(documented!.documentedPlatforms).toContain("Windows");
    expect(documented!.localTestPlatform).toBe("linux-x64");
    expect(documented!.windowsAcceptance).toBe("not_run");
    expect(documented!.macosAcceptance).toBe("not_run");
    expect(documented!.modelValidation).toBe("not_run");
    expect(documented!.protocolEvidence).toBe("probed_synthetic");

    const version = documented!.adapterVersionPin;
    const before = hostProfile("grok-build", version);
    const protocol = new GrokBuildProtocol(version);
    const initialize = protocol.initialize();
    expect(
      protocol.receive({
        jsonrpc: "2.0",
        id: initialize.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { loadSession: false },
          agentInfo: { name: "grok-build", version },
          // Documentary metadata remains untrusted descriptive content even when
          // bundled with a successful protocol response.
          _meta: { documentedPlatforms: documented!.documentedPlatforms },
        },
      }),
    ).toEqual([{ type: "accepted", sessionId: undefined }]);
    const start = protocol.start(join(process.cwd(), "synthetic-no-process"));
    const sessionId = "synthetic-evidence-session";
    protocol.receive({ jsonrpc: "2.0", id: start.id, result: { sessionId } });
    const prompt = protocol.prompt(
      "Synthetic protocol text; no model is invoked",
    );
    expect(
      protocol.receive({
        jsonrpc: "2.0",
        id: prompt.id,
        result: { stopReason: "end_turn" },
      }),
    ).toEqual([{ type: "settled", code: "completed", sessionId }]);
    expect(protocol.state).toBe("settled");

    // A real protocol-parser success never promotes the production report to
    // verified_local, Windows execution, or actual model validation.
    const after = hostProfile("grok-build", version);
    expect(after).toEqual(before);
    expect(after.platform).toBe(process.platform);
    expect(after.capabilities.start).toMatchObject({
      support: "supported",
      evidence: "probed_synthetic",
      version,
    });
    expect(
      Object.values(after.capabilities).every(
        (capability) => capability.evidence !== "verified_local",
      ),
    ).toBe(true);
    expect(after.modelValidation).toBe("not_run");
    expect(after.executionEvidence).toBe("not_run");
    expect(after.controlledExecution).toBe(false);
    const registry = new HostRegistry();
    try {
      expect(
        registry.list().find((host) => host.product === "grok-build"),
      ).toMatchObject({
        connected: false,
        connectionState: "unknown",
        executionEvidence: "not_run",
        modelValidation: "not_run",
      });
    } finally {
      registry.close();
    }
  });
});
