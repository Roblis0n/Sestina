/* eslint-disable @typescript-eslint/no-non-null-assertion */
import { describe, expect, it, vi } from "vitest";
import {
  DesktopHostExecutionSettings,
  hostExecutionConfirmationText,
} from "../../apps/desktop/src/host-execution-settings.js";
import { decodeDesktopHostExecutionStatus } from "../../packages/application-ports/src/index.js";
import {
  describeHostExecution,
  type HostInstallation,
} from "../../packages/application/src/index.js";

const installation: HostInstallation = {
  product: "pi-cli",
  executable: "/synthetic/pi",
  args: [],
  version: "0.99.1",
};
const hostIdentity = {
  schemaVersion: "1.0.0" as const,
  product: "pi-cli" as const,
  version: "0.99.1",
  mode: "supervised_host" as const,
  executableDigest: "a".repeat(64),
  configDigest: "b".repeat(64),
  credentialScope: "isolated_host_owned" as const,
  retention: "host_managed_unknown" as const,
};
const network = {
  origin: "https://api.openai.com",
  maxConnections: 2,
  maxBytes: 1048576,
  maxDurationMs: 30000,
};
const input = {
  action: "configure",
  projectId: "rprj_00000000000000000000000000",
  sessionGeneration: 2,
  product: "pi-cli",
  network,
  useCredential: true,
  requestedModel: "synthetic-model-1",
};
// These tests exercise settings/credential state, not Linux OS isolation.
// null selects the real runtime, as used by the production main process.
function setup(
  runtime: Pick<NodeJS.Process, "platform" | "arch"> | null = {
    platform: "linux",
    arch: "x64",
  },
) {
  const current = {
    projectId: input.projectId,
    sessionGeneration: 2,
    readOnly: false,
    navigation: 0,
  };
  const confirm = vi.fn<
      (
        detail: Parameters<typeof hostExecutionConfirmationText>[0],
        signal: AbortSignal,
      ) => Promise<boolean>
    >(() => Promise.resolve(true)),
    credential = vi.fn(() => Promise.resolve("synthetic-session-key")),
    beforeChange = vi.fn(() => Promise.resolve());
  const settings = new DesktopHostExecutionSettings({
    ...(runtime ? { runtime } : {}),
    session: () => ({ ...current }),
    target: () => Promise.resolve({ installation, hostIdentity }),
    confirm,
    credential,
    beforeChange,
  });
  return { settings, current, confirm, credential, beforeChange };
}
describe("trusted desktop Host execution configuration", () => {
  it.each([
    { platform: "win32" as const, arch: "x64" as const },
    { platform: "darwin" as const, arch: "arm64" as const },
    { platform: "linux" as const, arch: "arm64" as const },
  ])(
    "rejects unsupported $platform/$arch before native prompts or configuration changes",
    async (runtime) => {
      const { settings, confirm, credential, beforeChange } = setup(runtime);
      for (const request of [
        input,
        {
          action: "clear",
          projectId: input.projectId,
          sessionGeneration: 2,
          product: input.product,
        },
      ])
        await expect(settings.execute(request)).rejects.toThrow(
          "host_execution_boundary_unverified",
        );
      expect(confirm).not.toHaveBeenCalled();
      expect(credential).not.toHaveBeenCalled();
      expect(beforeChange).not.toHaveBeenCalled();
      expect(
        await settings.execute({
          action: "status",
          projectId: input.projectId,
          sessionGeneration: 2,
          product: input.product,
        }),
      ).toMatchObject({ configured: false, credentialConfigured: false });
    },
  );
  it("uses the actual production platform when no runtime is injected", async () => {
    const { settings, confirm, credential } = setup(null);
    if (process.platform === "linux" && process.arch === "x64") {
      await expect(settings.execute(input)).resolves.toMatchObject({
        configured: true,
      });
      settings.clear();
    } else {
      await expect(settings.execute(input)).rejects.toThrow(
        "host_execution_boundary_unverified",
      );
      expect(confirm).not.toHaveBeenCalled();
      expect(credential).not.toHaveBeenCalled();
    }
  });
  it("discloses experimental Antigravity proxy compatibility without relaxing the boundary", () => {
    const detail = {
      action: "configure" as const,
      product: "antigravity" as const,
      version: "1.2.11",
      executableDigest: "a".repeat(64),
      network: {
        ...network,
        origin: "https://generativelanguage.googleapis.com",
      },
      requestedModel: "synthetic-gemini-model",
      credentialVariable: "GEMINI_API_KEY",
    };
    expect(hostExecutionConfirmationText(detail, true).detail).toContain(
      "proxy compatibility is unverified",
    );
    expect(hostExecutionConfirmationText(detail, false).detail).toContain(
      "代理兼容性尚未验证",
    );
  });
  it("never-configured offline Grants do not revive after configure then clear", async () => {
    const { settings } = setup();
    const old = await describeHostExecution(installation, settings);
    const signal = settings.signalFor(installation, old);
    expect(await describeHostExecution(installation, settings)).toEqual(old);
    await settings.execute(input);
    await settings.execute({
      action: "clear",
      product: input.product,
      projectId: input.projectId,
      sessionGeneration: 2,
    });
    const current = await describeHostExecution(installation, settings);
    expect(current.configurationId).not.toBe(old.configurationId);
    expect(signal.aborted).toBe(true);
    expect(() => {
      settings.assertCurrent(installation, old);
    }).toThrow("configuration_changed");
    expect(current.network).toBeNull();
    expect(current.authentication).toBeNull();
  });
  it("offline identities rotate on lifecycle clear and differ across application sessions", async () => {
    const { settings } = setup();
    const old = await describeHostExecution(installation, settings);
    const signal = settings.signalFor(installation, old);
    settings.clear();
    const next = await describeHostExecution(installation, settings);
    expect(next.configurationId).not.toBe(old.configurationId);
    expect(signal.aborted).toBe(true);
    expect(() => {
      settings.assertCurrent(installation, old);
    }).toThrow("configuration_changed");
    const fresh = setup().settings;
    expect(
      (await describeHostExecution(installation, fresh)).configurationId,
    ).not.toBe(next.configurationId);
    expect(() => {
      fresh.assertCurrent(installation, next);
    }).toThrow("configuration_changed");
  });
  it("requires native confirmation before secret entry and returns nonsecret session metadata", async () => {
    const { settings, confirm, credential } = setup();
    const status = await settings.execute(input);
    expect(confirm).toHaveBeenCalledOnce();
    expect(credential).toHaveBeenCalledOnce();
    expect(confirm.mock.invocationCallOrder[0]).toBeLessThan(
      credential.mock.invocationCallOrder[0]!,
    );
    expect(decodeDesktopHostExecutionStatus(status)).toEqual(status);
    expect(status).toMatchObject({
      configured: true,
      credentialConfigured: true,
      lifetime: "project_session",
    });
    expect(JSON.stringify(status)).not.toContain("synthetic-session-key");
    const config = (await settings.describe(installation))!;
    expect(config.network).toEqual(network);
    expect(config.runtimeReadPaths).toEqual([]);
    expect(JSON.stringify(config)).not.toContain("synthetic-session-key");
    const expected = {
      ...hostIdentity,
      execution: {
        schemaVersion: "1.0.0" as const,
        boundary: "linux_brokered_v1" as const,
        runtimeDigest: "c".repeat(64),
        configurationId: config.configurationId,
        requestedModel: config.requestedModel,
        network,
        authentication: config.authentication,
      },
    };
    const lease = await settings.acquire(config.authentication!, expected);
    expect(lease.value).toBe("synthetic-session-key");
    expect(lease.signal.aborted).toBe(false);
    await lease.release();
    expect(lease.value).toBe("");
  });
  it("rejects forged fields, malformed origins and out-of-bound budgets before trusted prompts", async () => {
    const { settings, confirm, credential } = setup();
    for (const patch of [
      { apiKey: "renderer-secret" },
      { confirmed: true },
      { requestedModel: "auto" },
      { requestedModel: "default" },
      { requestedModel: null },
      { requestedModel: "synthetic model" },
      { network: { ...network, origin: "https://api.synthetic.invalid" } },
      { network: { ...network, origin: "https://api.openai.com:8443" } },
      { useCredential: false },
      { runtimeReadPaths: ["/home/user"] },
      { network: { ...network, origin: "https://api.synthetic.invalid/path" } },
      { network: { ...network, origin: "http://api.synthetic.invalid" } },
      { network: { ...network, maxConnections: 9 } },
      { network: { ...network, maxBytes: 16777217 } },
      { network: { ...network, maxDurationMs: 300001 } },
    ])
      await expect(settings.execute({ ...input, ...patch })).rejects.toThrow();
    expect(confirm).not.toHaveBeenCalled();
    expect(credential).not.toHaveBeenCalled();
  });
  it("cancellation and stale project or navigation never publish a credential", async () => {
    const first = setup();
    first.confirm.mockResolvedValue(false);
    await expect(first.settings.execute(input)).rejects.toThrow(
      "confirmation_declined",
    );
    expect(first.credential).not.toHaveBeenCalled();
    const second = setup();
    second.credential.mockImplementation(() => {
      second.current.navigation++;
      return Promise.resolve("discard-me");
    });
    await expect(second.settings.execute(input)).rejects.toThrow(
      "session_changed",
    );
    expect(await second.settings.describe(installation)).toMatchObject({
      network: null,
      authentication: null,
      requestedModel: null,
    });
    const third = setup();
    third.current.projectId = "rprj_10000000000000000000000000";
    await expect(third.settings.execute(input)).rejects.toThrow(
      "session_changed",
    );
    expect(third.confirm).not.toHaveBeenCalled();
  });
  it("replacement and clear invalidate old configuration and abort acquired leases", async () => {
    const { settings } = setup();
    await settings.execute(input);
    const old = (await settings.describe(installation))!;
    const expected = {
      ...hostIdentity,
      execution: {
        schemaVersion: "1.0.0" as const,
        boundary: "linux_brokered_v1" as const,
        runtimeDigest: "c".repeat(64),
        configurationId: old.configurationId,
        requestedModel: old.requestedModel,
        network,
        authentication: old.authentication,
      },
    };
    const lease = await settings.acquire(old.authentication!, expected);
    await settings.execute(input);
    expect(lease.signal.aborted).toBe(true);
    expect(lease.value).toBe("");
    expect(() => {
      settings.assertCurrent(installation, old);
    }).toThrow("configuration_changed");
    await expect(
      settings.acquire(old.authentication!, expected),
    ).rejects.toThrow();
    const latest = (await settings.describe(installation))!;
    expect(latest.authentication!.generation).toBeGreaterThan(
      old.authentication!.generation,
    );
    await settings.execute({
      action: "clear",
      product: input.product,
      projectId: input.projectId,
      sessionGeneration: 2,
    });
    expect(() => {
      settings.assertCurrent(installation, latest);
    }).toThrow("configuration_changed");
    expect(await settings.describe(installation)).toMatchObject({
      network: null,
      authentication: null,
      requestedModel: null,
    });
  });
  it("auth-free clear and identical reconfigure never revive the old configuration", async () => {
    const { settings } = setup();
    await settings.execute({
      ...input,
      useCredential: false,
      network: null,
      requestedModel: null,
    });
    const old = (await settings.describe(installation))!;
    const signal = settings.signalFor(installation, old);
    await settings.execute({
      action: "clear",
      product: input.product,
      projectId: input.projectId,
      sessionGeneration: 2,
    });
    expect(signal.aborted).toBe(true);
    await settings.execute({
      ...input,
      useCredential: false,
      network: null,
      requestedModel: null,
    });
    const next = (await settings.describe(installation))!;
    expect(next.configurationId).not.toBe(old.configurationId);
    expect(() => {
      settings.assertCurrent(installation, old);
    }).toThrow("configuration_changed");
    const restarted = setup().settings;
    await restarted.execute({
      ...input,
      useCredential: false,
      network: null,
      requestedModel: null,
    });
    expect((await restarted.describe(installation))!.configurationId).not.toBe(
      old.configurationId,
    );
    expect(() => {
      restarted.assertCurrent(installation, old);
    }).toThrow("configuration_changed");
  });
  it("native disclosure accurately distinguishes a disabled network and clearing a stored key", async () => {
    const { settings, confirm } = setup();
    await settings.execute(input);
    await settings.execute({
      action: "clear",
      product: input.product,
      projectId: input.projectId,
      sessionGeneration: 2,
    });
    const cleared = confirm.mock.calls.at(-1)![0];
    expect(cleared.credentialVariable).toBe("OPENAI_API_KEY");
    expect(hostExecutionConfirmationText(cleared, true).detail).toContain(
      "will be cleared",
    );
    await settings.execute(input);
    await settings.execute({
      ...input,
      network: null,
      requestedModel: null,
      useCredential: false,
    });
    const detail = confirm.mock.calls.at(-1)![0];
    expect(detail.network).toBeNull();
    expect(detail.requestedModel).toBeNull();
    for (const en of [true, false]) {
      const copy = hostExecutionConfirmationText(detail, en);
      expect(copy.detail).toContain(en ? "Network disabled" : "网络已禁用");
      expect(copy.detail).not.toContain(network.origin);
    }
  });
  it("rejects concurrent edits and mismatched Host credential acquisition", async () => {
    const { settings, confirm } = setup();
    let resolve!: (value: boolean) => void;
    confirm.mockImplementation(
      () =>
        new Promise<boolean>((done) => {
          resolve = done;
        }),
    );
    const pending = settings.execute(input).then(
      (value) => ({ value, error: null }),
      (error: unknown) => ({ value: null, error }),
    );
    await vi.waitFor(() => {
      expect(confirm).toHaveBeenCalledOnce();
    });
    await expect(settings.execute(input)).rejects.toThrow(
      "confirmation_in_progress",
    );
    resolve(true);
    const completed = await pending;
    expect(completed.error).toBeNull();
    expect(completed.value).toMatchObject({ configured: true });
    const config = (await settings.describe(installation))!;
    const expected = {
      ...hostIdentity,
      execution: {
        schemaVersion: "1.0.0" as const,
        boundary: "linux_brokered_v1" as const,
        runtimeDigest: "c".repeat(64),
        configurationId: config.configurationId,
        requestedModel: config.requestedModel,
        network,
        authentication: config.authentication,
      },
    };
    for (const wrong of [
      { ...expected, product: "codex-cli" as const },
      { ...expected, executableDigest: "f".repeat(64) },
      {
        ...expected,
        execution: { ...expected.execution, requestedModel: "other-model" },
      },
      {
        ...expected,
        execution: { ...expected.execution, configurationId: "another-config" },
      },
      {
        ...expected,
        execution: {
          ...expected.execution,
          network: { ...network, origin: "https://other.invalid" },
        },
      },
    ])
      await expect(
        settings.acquire(config.authentication!, wrong),
      ).rejects.toThrow("credential_binding_mismatch");
  });
  it("binds status and mutation requests to an open, writable project", async () => {
    for (const readOnly of [false, true]) {
      const { settings, current, confirm } = setup();
      if (readOnly) current.readOnly = true;
      else current.sessionGeneration++;
      await expect(settings.execute(input)).rejects.toThrow("session_changed");
      await expect(
        settings.execute({
          action: "status",
          projectId: input.projectId,
          sessionGeneration: 2,
          product: input.product,
        }),
      ).rejects.toThrow("session_changed");
      expect(confirm).not.toHaveBeenCalled();
    }
  });
  it("project close interrupts pending native entry and rejects late credentials", async () => {
    const { settings, credential } = setup();
    let resolve!: (value: string) => void;
    credential.mockImplementation(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    );
    const pending = settings.execute(input).then(
      (value) => ({ value, error: null }),
      (error: unknown) => ({ value: null, error }),
    );
    await vi.waitFor(() => {
      expect(credential).toHaveBeenCalledOnce();
    });
    settings.clear();
    resolve("late-secret");
    const rejected = await pending;
    expect(rejected.value).toBeNull();
    expect(rejected.error).toEqual(new Error("session_changed"));
    expect(await settings.describe(installation)).toMatchObject({
      network: null,
      authentication: null,
      requestedModel: null,
    });
  });
});
