import { createHash } from "node:crypto";
import { dirname, join, relative, isAbsolute } from "node:path";
import { mkdir, mkdtemp, rm, lstat, readFile, writeFile } from "node:fs/promises";
import { agentFail, kernelHash } from "@sestina/core";
import { assertWindowsPath, executeWindows, windowsLauncherIdentity, type WindowsPipeControl, type WindowsExecutionResult } from "../../execution/windows-execution.js";
import type { HostInstallation } from "./connection.js";
import { HostJsonLines, type Wire } from "./protocol.js";
import { HostLifecycleSession, type HostWireTransport } from "./lifecycle.js";
import { createHostLaunchPlan } from "./launch-plan.js";

export const WINDOWS_HOST_PROFILE = Object.freeze({
  version: "windows_lpac_brokered_v1", platform: "win32/x64", network: "no_network_capabilities_pipe_fetch_only",
  processes: 1, diskWrites: 0, memoryBytes: 536870912, maxWallMs: 300000,
  strictFetches: 1, managedFetches: "delegated_task_ledger", provider: "openai-completions", credential: "parent_lease_only", retry: false,
});
export const WINDOWS_PI_SYSTEM_PROMPT = "Use only the approved Sestina task. Return public source-linked candidates. Only the user has research authority. Do not use tools or expose hidden reasoning.";
let runtimeDirectory: string | undefined;
/** Set exclusively by the desktop main process or explicit local engineering tests. */
export function configureWindowsHostRuntime(directory: string | undefined) { runtimeDirectory = directory; }
export async function windowsHostIsolationIdentity(assetsDirectory = runtimeDirectory) {
  if (process.platform !== "win32" || process.arch !== "x64" || !runtimeDirectory)
    return { kind: "unverified" as const, runtimeDigest: null };
  try {
    const launcher = await windowsLauncherIdentity(runtimeDirectory);
    await assertWindowsPath(join(runtimeDirectory, "pi-fetch.cjs"));
    if (!assetsDirectory) agentFail("host_execution_boundary_unavailable");
    await assertWindowsPath(join(assetsDirectory, "pi-fetch.cjs"));
    await assertWindowsPath(join(assetsDirectory, "pi-managed.mjs"));
    return { kind: "windows_lpac_brokered_v1" as const, runtimeDigest: kernelHash({
      launcher: launcher.digest, profile: WINDOWS_HOST_PROFILE,
      transport: createHash("sha256").update(await readFile(join(assetsDirectory, "pi-fetch.cjs"))).digest("hex"),
      managedExtension: createHash("sha256").update(await readFile(join(assetsDirectory, "pi-managed.mjs"))).digest("hex"),
      systemPrompt: WINDOWS_PI_SYSTEM_PROMPT,
    }) };
  } catch { return { kind: "unverified" as const, runtimeDigest: null }; }
}

/** Concrete file inventory, bound before consent and checked again while copying.
 * Files outside the selected Node/package tree and reparse/hard links fail closed. */
export async function windowsHostSnapshot(installation: HostInstallation, destination?: string) {
  const base = dirname(installation.executable);
  const files = [...new Set([installation.executable, ...installation.args, ...(installation.runtimeReadPaths ?? [])])].sort();
  if (files.length > 8192 || installation.args.length > 1) agentFail("host_runtime_paths_rejected");
  let bytes = 0;
  const inventory: { path: string; digest: string }[] = [];
  for (const file of files) {
    await assertWindowsPath(file);
    const name = relative(base, file);
    if (!name || name.startsWith("..") || isAbsolute(name)) agentFail("host_runtime_paths_rejected");
    const stat = await lstat(file);
    if (!stat.isFile() || stat.nlink !== 1 || (bytes += stat.size) > 402653184) agentFail("host_runtime_paths_rejected");
    const data = await readFile(file), after = await lstat(file);
    if (stat.ino !== after.ino || stat.mtimeMs !== after.mtimeMs || data.length !== stat.size) agentFail("configuration_changed");
    inventory.push({ path: name, digest: createHash("sha256").update(data).digest("hex") });
    if (destination) {
      const target = join(destination, "runtime", name);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, data, { flag: "wx" });
    }
  }
  return { digest: kernelHash(inventory), executable: join(destination ?? base, "runtime", relative(base, installation.executable)),
    args: installation.args.map(file => join(destination ?? base, "runtime", relative(base, file))) };
}
export async function prepareWindowsPiRoot(root: string, model?: string, origin?: string) {
  await mkdir(join(root, "pi"), { recursive: true });
  await mkdir(join(root, "sessions"));
  await writeFile(join(root, "pi/auth.json"), "{}\n", { flag: "wx" });
  await writeFile(join(root, "pi/settings.json"), JSON.stringify({
    retry: { enabled: false, maxRetries: 0 }, compaction: { enabled: false }, cacheWarming: "off", defaultTools: [],
    telemetry: { enabled: false }, transport: "sse",
  }), { flag: "wx" });
  if (model && origin) await writeFile(join(root, "pi/models.json"), JSON.stringify({ providers: { sestina: {
    baseUrl: `${origin}/v1`, api: "openai-completions", apiKey: "sestina-broker-placeholder",
    models: [{ id: model, name: model, reasoning: false, input: ["text"], contextWindow: 262144, maxTokens: 4096,
      compat: { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false, maxTokensField: "max_tokens" } }],
  } } }), { flag: "wx" });
}
export async function captureWindowsHost(installation: HostInstallation, args: string[], root: string) {
  if (!runtimeDirectory) agentFail("host_execution_boundary_unavailable");
  const snapshot = await windowsHostSnapshot(installation, root);
  await prepareWindowsPiRoot(root);
  const result = await executeWindows({ launcherDirectory: runtimeDirectory, root,
    executable: snapshot.executable, args: ["--preserve-symlinks", "--preserve-symlinks-main", ...snapshot.args, ...args], timeoutMs: 15000,
    memoryBytes: WINDOWS_HOST_PROFILE.memoryBytes, cpuSeconds: 15, maxOutputBytes: 1048576,
    interactive: { onStarted: control => { control.end(); } },
  });
  if (result.exitCode !== 0 || result.reason) agentFail(result.reason ?? "host_probe_failed");
  return result.stdout.toString("utf8");
}

/** Real no-model get_state round trip; any fetch during discovery fails closed. */
export async function probeWindowsPiProtocol(installation: HostInstallation, parent: string) {
  if (installation.product !== "pi-cli" || installation.version !== "0.99.1") agentFail("host_version_unsupported");
  const root = await mkdtemp(join(parent, "rpc-")), wire = new WindowsHostWire();
  const session = new HostLifecycleSession("pi-cli", "0.99.1", wire, 15000);
  wire.onTransport(() => { throw Error("host_probe_network_forbidden"); });
  try {
    const identity = await windowsHostIsolationIdentity();
    if (!identity.runtimeDigest) agentFail("host_execution_boundary_unavailable");
    const plan = createHostLaunchPlan("pi-cli", "0.99.1", root);
    await wire.launch({ installation, root, args: [...plan.args, "--provider", "sestina", "--model", "synthetic-probe", "--thinking", "off"],
      model: "synthetic-probe", origin: "http://127.0.0.1:9", runtimeDigest: identity.runtimeDigest,
      assetsDigest: (await windowsHostSnapshot(installation)).digest, timeoutMs: 15000, beforeExecute() { /* No research task or credential in this probe. */ } });
    await session.initialize(root);
  } finally { session.dispose(); await wire.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
}

/** Only this transport owns the launcher handle, task Job and pipe endpoints. */
export class WindowsHostWire implements HostWireTransport {
  private listener: ((message: Wire) => void) | undefined;
  private closed: ((code?: number | null) => void) | undefined;
  private control: WindowsPipeControl | undefined;
  private frames = new HostJsonLines();
  private ended = false;
  private result: WindowsExecutionResult | undefined;
  private completion: Promise<void> | undefined;
  private transport: ((message: Wire) => void) | undefined;
  onMessage(listener: (message: Wire) => void) { this.listener = listener; }
  onClose(listener: (code?: number | null) => void) { this.closed = listener; }
  onTransport(listener: (message: Wire) => void) { this.transport = listener; }
  async launch(input: { installation: HostInstallation; root: string; args: string[]; model: string; origin: string;
    assetsDigest: string; runtimeDigest: string; timeoutMs: number; beforeExecute: () => void; managed?: boolean }) {
    if (!runtimeDirectory) agentFail("host_execution_boundary_unavailable");
    const snapshot = await windowsHostSnapshot(input.installation, input.root);
    if (snapshot.digest !== input.assetsDigest) agentFail("configuration_changed");
    await prepareWindowsPiRoot(input.root, input.model, input.origin);
    const identity = await windowsHostIsolationIdentity();
    if (identity.runtimeDigest !== input.runtimeDigest) agentFail("configuration_changed");
    await writeFile(join(input.root, "pi-fetch.cjs"), await readFile(join(runtimeDirectory, "pi-fetch.cjs")), { flag: "wx" });
    await writeFile(join(input.root, "pi-managed.mjs"), await readFile(join(runtimeDirectory, "pi-managed.mjs")), { flag: "wx" });
    // Bind the actual copied bytes, not only the mutable source path. Strict
    // mode still disables all extensions; only managed mode explicitly loads it.
    if ((await windowsHostIsolationIdentity(input.root)).runtimeDigest !== input.runtimeDigest) agentFail("configuration_changed");
    let started!: () => void, failed!: (error: unknown) => void;
    const ready = new Promise<void>((resolve, reject) => { started = resolve; failed = reject; });
    this.completion = executeWindows({ launcherDirectory: runtimeDirectory, root: input.root,
      executable: snapshot.executable, args: ["--preserve-symlinks", "--preserve-symlinks-main", "--require", join(input.root, "pi-fetch.cjs"), ...snapshot.args, ...input.args],
      timeoutMs: input.timeoutMs, memoryBytes: WINDOWS_HOST_PROFILE.memoryBytes, cpuSeconds: 120, maxOutputBytes: 16777216,
      beforeExecute: input.beforeExecute,
      interactive: {
        collectOutput: false,
        onStarted: control => { this.control = control; if (this.ended) control.cancel(); started(); },
        onData: (stream, data) => {
          if (stream !== "stdout" || this.ended) return;
          try {
            for (const frame of this.frames.read(data)) {
              if (frame.sestinaTransport) this.transport?.(frame); else this.listener?.(frame);
            }
          } catch { this.terminate(); this.closed?.(null); }
        },
      },
    }).then(result => {
      this.result = result;
      if (!result.started) failed(Error(result.reason ?? "host_probe_failed"));
      try { this.frames.end(); this.closed?.(result.reason ? null : result.exitCode); } catch { this.closed?.(null); }
    }, (error: unknown) => { failed(error); this.closed?.(null); });
    await ready;
  }
  write(message: Wire) {
    if (!this.control || this.ended) agentFail("host_disconnected");
    this.control.write(Buffer.from(JSON.stringify(message) + "\n"));
  }
  end() { this.control?.end(); }
  terminate() { this.ended = true; this.control?.cancel(); }
  async dispose() {
    this.terminate(); await this.completion;
    if (this.result?.reason === "windows_cleanup_unconfirmed") agentFail("host_cleanup_unconfirmed");
  }
}
