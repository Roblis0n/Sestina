import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, delimiter, isAbsolute } from "node:path";
import { agentFail, agentId } from "@sestina/core";
import { resolveHostCommandTarget } from "./installation-target.js";
import { createHostLaunchPlan } from "./launch-plan.js";
import { captureWindowsHost, probeWindowsPiProtocol } from "./windows-isolation.js";
import {
  hostExecutionIsolationIdentity,
  hostRuntimeAssetsIdentity,
  prepareHostExecutionCommand,
} from "./execution-isolation.js";
import {
  HostJsonLines,
  CodexProtocol,
  PiRpcProtocol,
  hostProfile,
  type HostProduct,
  type Wire,
  type HostObservation,
} from "./protocol.js";

export interface HostInstallation {
  product: HostProduct;
  executable: string;
  args: string[];
  runtimeReadPaths?: string[];
  version: string | null;
}
const probeRoots = new Set<string>();
export async function releaseHostProbe(root: string) {
  if (!probeRoots.has(root)) return;
  await rm(root, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 100,
  });
  probeRoots.delete(root);
}
export function isolatedHostEnvironment(root: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "SystemRoot",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "PROCESSOR_ARCHITECTURE",
  ])
    if (process.env[key]) env[key] = process.env[key];
  return {
    ...env,
    PATH: "/usr/bin:/bin",
    LANG: "C.UTF-8",
    HOME: root,
    USERPROFILE: root,
    APPDATA: join(root, "appdata"),
    LOCALAPPDATA: join(root, "local"),
    TEMP: root,
    TMP: root,
    CODEX_HOME: join(root, "codex"),
    PI_CODING_AGENT_DIR: join(root, "pi"),
    CLAUDE_CONFIG_DIR: join(root, "claude"),
    XDG_CONFIG_HOME: join(root, "xdg"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_CACHE_HOME: join(root, "cache"),
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    PI_TELEMETRY_DISABLED: "1",
    PI_TELEMETRY: "0",
    AGY_CLI_DISABLE_AUTO_UPDATE: "true",
    DO_NOT_TRACK: "1",
    NO_PROXY: "*",
  };
}
async function capture(
  executable: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  runtimeReadPaths: string[] = [],
): Promise<string> {
  const root = await mkdtemp(join(cwd, "capture-"));
  const installation: HostInstallation = {
    product: "pi-cli",
    executable,
    args: args.filter((a) => isAbsolute(a)),
    version: null,
    runtimeReadPaths,
  };
  const isolation = await hostExecutionIsolationIdentity();
  if (isolation.kind === "windows_lpac_brokered_v1") {
    try { return await captureWindowsHost(installation, args.filter(a => !isAbsolute(a)), root); }
    finally { await rm(root, { recursive: true, force: true }); }
  }
  if (isolation.kind !== "linux_brokered_v1")
    agentFail("host_execution_boundary_unavailable");
  const command = await prepareHostExecutionCommand({
    installation,
    args: args.filter((a) => !isAbsolute(a)),
    root,
    env,
    runtimeReadPaths: [],
    runtimeAssetsDigest: await hostRuntimeAssetsIdentity(installation, []),
    proxy: false,
    runtimeDigest: isolation.runtimeDigest,
    timeoutMs: 15000,
  });
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command.executable, command.args, {
      cwd,
      env,
      windowsHide: true,
      stdio: "pipe",
    });
    let text = "";
    let failure: Error | undefined;
    const timer = setTimeout(() => {
      failure = Error("host_probe_timeout");
      child.kill("SIGKILL");
    }, 15000);
    child.stdout.on("data", (b: Buffer) => {
      text += b.toString("utf8");
      if (Buffer.byteLength(text) > 1048576) {
        failure = Error("frame_too_large");
        child.kill("SIGKILL");
      }
    });
    child.stderr.resume();
    child.once("error", () => {
      failure = Error("host_probe_failed");
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (failure) reject(failure);
      else if (code === 0) resolve(text);
      else reject(Error("host_probe_failed"));
    });
    child.stdin.end();
  }).finally(() => rm(root, { recursive: true, force: true }));
}
export async function discoverHostPaths(): Promise<
  Partial<Record<HostProduct, string>>
> {
  const found: Partial<Record<HostProduct, string>> = {};
  const names: Partial<Record<HostProduct, string[]>> =
    process.platform === "win32"
      ? {
          "codex-cli": ["codex.exe"],
          "pi-cli": ["pi.ps1", "pi.cmd"],
          antigravity: ["agy.exe"],
          "claude-code-cli": ["claude.exe"],
          "grok-build": ["grok.exe"],
        }
      : {
          "codex-cli": ["codex"],
          "pi-cli": ["pi"],
          antigravity: ["agy"],
          "claude-code-cli": ["claude"],
          "grok-build": ["grok"],
        };
  for (const [product, commands] of Object.entries(names))
    for (const directory of (process.env.PATH ?? "").split(delimiter)) {
      if (!directory || found[product as HostProduct]) continue;
      for (const name of commands) {
        const path = join(directory, name);
        try {
          await access(path);
          found[product as HostProduct] = path;
          break;
        } catch {
          /* Only the PATH entry was checked. */
        }
      }
    }
  return found;
}
export async function probeHost(product: HostProduct, executable: string) {
  if (
    ![
      "codex-cli",
      "pi-cli",
      "antigravity",
      "claude-code-cli",
      "grok-build",
    ].includes(product)
  )
    agentFail("host_capability_missing");
  const target = await resolveHostCommandTarget(product, executable),
    root = await mkdtemp(join(tmpdir(), "sestina-host-probe-")),
    env = isolatedHostEnvironment("/work");
  probeRoots.add(root);
  try {
    const versionText = await capture(
      target.executable,
      [...target.args, "--version"],
      root,
      env,
      target.runtimeReadPaths,
    );
    const version =
      /\b\d+\.\d+\.\d+(?:-[\w.]+)?\b/.exec(versionText)?.[0] ?? null;
    const help = await capture(
      target.executable,
      [...target.args, "--help"],
      root,
      env,
      target.runtimeReadPaths,
    );
    const identity =
      product === "pi-cli"
        ? /--mode[\s\S]*rpc/.test(help)
        : product === "codex-cli"
          ? /Codex|codex/.test(help) && help.includes("app-server")
          : product === "antigravity"
            ? /Antigravity|antigravity|agy/.test(help) &&
              help.includes("--output-format")
            : product === "claude-code-cli"
              ? /Claude|claude/.test(help) && help.includes("--input-format")
              : /Grok|grok/.test(help) && /agent|--single/.test(help);
    if (!identity) agentFail("host_version_unsupported");
    const installation: HostInstallation = { product, ...target, version };
    const profile = hostProfile(product, version);
    if ((await hostExecutionIsolationIdentity()).kind === "windows_lpac_brokered_v1")
      await probeWindowsPiProtocol(installation, root);
    return { installation, profile, root, helpVerified: true };
  } catch (error) {
    await releaseHostProbe(root);
    throw error;
  }
}
/** Owns exactly its child handle. Losing the handle never authorizes PID/name takeover. */
export class OwnedHostConnection {
  private child: ChildProcessWithoutNullStreams | undefined;
  private protocol: CodexProtocol | PiRpcProtocol;
  private frames = new HostJsonLines();
  private pending = new Map<
    string,
    {
      resolve: (v: Wire) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private observations: HostObservation[] = [];
  private ownedSession: string | null = null;
  get connected() {
    return Boolean(
      this.child && !this.child.killed && this.child.exitCode === null,
    );
  }
  constructor(
    readonly installation: HostInstallation,
    readonly root: string,
  ) {
    this.protocol =
      installation.product === "codex-cli"
        ? new CodexProtocol(installation.version ?? "")
        : new PiRpcProtocol(installation.version ?? "");
  }
  async connect() {
    if (this.child) agentFail("illegal_transition");
    const args = createHostLaunchPlan(
      this.installation.product,
      this.installation.version ?? "",
      "/work",
    ).args;
    const isolation = await hostExecutionIsolationIdentity();
    if (isolation.kind !== "linux_brokered_v1")
      agentFail("host_execution_boundary_unavailable");
    const command = await prepareHostExecutionCommand({
      installation: this.installation,
      args,
      root: this.root,
      env: isolatedHostEnvironment("/work"),
      runtimeReadPaths: [],
      runtimeAssetsDigest: await hostRuntimeAssetsIdentity(
        this.installation,
        [],
      ),
      proxy: false,
      runtimeDigest: isolation.runtimeDigest,
      timeoutMs: 300000,
    });
    this.child = spawn(command.executable, command.args, {
      cwd: this.root,
      env: isolatedHostEnvironment("/work"),
      windowsHide: true,
      stdio: "pipe",
    });
    this.child.stdout.on("data", (bytes: Buffer) => {
      try {
        for (const wire of this.frames.read(bytes)) {
          const observations = this.protocol.receive(wire);
          for (const o of observations) {
            if (o.reply) this.write(o.reply);
            if (this.observations.length === 128) this.observations.shift();
            this.observations.push(o);
          }
          if (
            (typeof wire.id === "string" || typeof wire.id === "number") &&
            !wire.method
          ) {
            const p = this.pending.get(String(wire.id));
            if (p) {
              clearTimeout(p.timer);
              this.pending.delete(String(wire.id));
              if (wire.error || wire.success === false)
                p.reject(Error("host_command_rejected"));
              else p.resolve(wire);
            }
          }
        }
      } catch {
        this.child?.kill();
        this.fail("adapter_protocol_error");
      }
    });
    this.child.stderr.resume();
    this.child.once("error", () => {
      this.fail("host_process_failed");
    });
    this.child.once("close", () => {
      this.child = undefined;
      try {
        this.frames.end();
      } catch {
        /* Truncation remains an unknown result. */
      }
      this.observations.push(this.protocol.disconnected());
      this.fail("host_disconnected");
      void releaseHostProbe(this.root).catch(() => {
        this.observations.push({ type: "error", code: "host_cleanup_failed" });
      });
    });
    try {
      if (this.protocol instanceof CodexProtocol) {
        await this.request(this.protocol.initialize());
        this.write({ method: "initialized", params: {} });
      } else {
        await this.request(this.protocol.command("get_state"));
        this.ownedSession = this.protocol.sessionId;
      }
      return {
        status: "connected",
        identity: this.installation.product,
        version: this.installation.version,
        modelValidation: "not_run",
        sessionId: this.ownedSession,
        scope: "isolated_no_credentials_no_model",
      };
    } catch (error) {
      this.disconnect();
      throw error;
    }
  }
  private write(wire: Wire) {
    if (!this.child || this.child.killed) agentFail("host_disconnected");
    this.child.stdin.write(JSON.stringify(wire) + "\n");
  }
  private request(wire: Wire): Promise<Wire> {
    const id = String(wire.id);
    agentId(id);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error("host_probe_timeout"));
      }, 10000);
      this.pending.set(id, { resolve, reject, timer });
      this.write(wire);
    });
  }
  private fail(code: string) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(Error(code));
    }
    this.pending.clear();
  }
  events() {
    return [...this.observations];
  }
  disconnect() {
    this.child?.stdin.end();
    this.child?.kill();
    this.fail("host_disconnected");
    return this.protocol.disconnected();
  }
}

export * from "./lifecycle.js";

export * from "./launch-plan.js";
export * from "./runtime-adapter.js";

export {
  hostExecutableDigest,
  installationIdentity,
  ProcessHostRunConnection,
} from "./process-run.js";

export * from "./execution-config.js";
export {
  hostExecutionIsolationIdentity,
  hostExecutionSeccompFilter,
} from "./execution-isolation.js";
export { HostConnectBroker, hostTlsServerName } from "./connect-broker.js";
export { hostAuthenticationRecipe } from "./authentication.js";

export { resolveHostCommandTarget } from "./installation-target.js";

export { assertHostPublicOutput } from "./public-output.js";
export { configureWindowsHostRuntime, WINDOWS_HOST_PROFILE } from "./windows-isolation.js";
