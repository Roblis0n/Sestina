import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, mkdir, readFile, access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, delimiter, extname, resolve } from "node:path";
import { agentFail, agentId } from "@sestina/core";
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
    "PATH",
    "Path",
    "SystemRoot",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "PROCESSOR_ARCHITECTURE",
  ])
    if (process.env[key]) env[key] = process.env[key];
  return {
    ...env,
    ELECTRON_RUN_AS_NODE: "1",
    HOME: root,
    USERPROFILE: root,
    APPDATA: join(root, "appdata"),
    LOCALAPPDATA: join(root, "local"),
    TEMP: root,
    TMP: root,
    CODEX_HOME: join(root, "codex"),
    PI_CODING_AGENT_DIR: join(root, "pi"),
    PI_TELEMETRY_DISABLED: "1",
    DO_NOT_TRACK: "1",
    NO_PROXY: "*",
  };
}
/** No shell interpolation, no auth-file copying, no discovery of private sessions. */
async function commandTarget(product: HostProduct, executable: string) {
  const path = resolve(executable);
  await access(path);
  if (product === "pi-cli" && [".cmd", ".ps1"].includes(extname(path))) {
    const root = join(
      dirname(path),
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
    );
    const meta = JSON.parse(
      await readFile(join(root, "package.json"), "utf8"),
    ) as { name: string; bin: { pi: string } };
    if (
      meta.name !== "@earendil-works/pi-coding-agent" ||
      meta.bin.pi !== "dist/bundle/cli.js"
    )
      agentFail("host_version_unsupported");
    return { executable: process.execPath, args: [join(root, meta.bin.pi)] };
  }
  if (![".exe", ""].includes(extname(path)))
    agentFail("host_version_unsupported");
  return { executable: path, args: [] };
}
async function capture(
  executable: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: "pipe",
    });
    let text = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(Error("host_probe_timeout"));
    }, 15000);
    child.stdout.on("data", (b: Buffer) => {
      text += b.toString("utf8");
      if (Buffer.byteLength(text) > 1048576) {
        child.kill();
        reject(Error("frame_too_large"));
      }
    });
    child.stderr.resume();
    child.once("error", reject);
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(text);
      else reject(Error("host_probe_failed"));
    });
    child.stdin.end();
  });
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
          antigravity: ["agy.exe", "antigravity.exe"],
        }
      : {
          "codex-cli": ["codex"],
          "pi-cli": ["pi"],
          antigravity: ["agy", "antigravity"],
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
  if (!["codex-cli", "pi-cli", "antigravity"].includes(product))
    agentFail("host_capability_missing");
  const target = await commandTarget(product, executable),
    root = await mkdtemp(join(tmpdir(), "sestina-host-probe-")),
    env = isolatedHostEnvironment(root);
  probeRoots.add(root);
  const versionText = await capture(
    target.executable,
    [...target.args, "--version"],
    root,
    env,
  );
  const version =
    /\b\d+\.\d+\.\d+(?:-[\w.]+)?\b/.exec(versionText)?.[0] ?? null;
  const help = await capture(
    target.executable,
    [...target.args, "--help"],
    root,
    env,
  );
  const identity =
    product === "pi-cli"
      ? /--mode[\s\S]*rpc/.test(help)
      : product === "codex-cli"
        ? /Codex|codex/.test(help) && help.includes("app-server")
        : /Antigravity|antigravity|agy/.test(help);
  if (!identity) agentFail("host_version_unsupported");
  const installation: HostInstallation = { product, ...target, version };
  const profile = hostProfile(product, version);
  return { installation, profile, root, helpVerified: true };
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
    for (const dir of ["sessions", "codex", "pi", "appdata", "local"])
      await mkdir(join(this.root, dir), { recursive: true });
    const args =
      this.installation.product === "codex-cli"
        ? ["app-server", "--listen", "stdio://"]
        : [
            "--mode",
            "rpc",
            "--no-session",
            "--no-tools",
            "--no-extensions",
            "--no-skills",
            "--no-prompt-templates",
            "--no-themes",
            "--session-dir",
            join(this.root, "sessions"),
          ];
    this.child = spawn(
      this.installation.executable,
      [...this.installation.args, ...args],
      {
        cwd: this.root,
        env: isolatedHostEnvironment(this.root),
        windowsHide: true,
        stdio: "pipe",
      },
    );
    this.child.stdout.on("data", (bytes: Buffer) => {
      try {
        for (const wire of this.frames.push(bytes)) {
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
