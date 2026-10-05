import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  assertWindowsPath,
  executeWindows,
  windowsLauncherIdentity,
  WINDOWS_EXECUTION_PROFILE,
} from "../execution/windows-execution.js";
import {
  ANALYSIS_ISOLATION_PROFILE,
  ANALYSIS_OUTPUT_NAMES,
  type IsolationEvidence,
  type LinuxIsolationResult,
} from "./analysis-isolation-linux.js";

const BACKEND = "sestina-windows-lpac/1.0.0" as const;
const sha = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export const WINDOWS_ANALYSIS_DIGEST = sha(
  JSON.stringify({
    profile: WINDOWS_EXECUTION_PROFILE,
    limits: ANALYSIS_ISOLATION_PROFILE,
    outputSlots: ANALYSIS_OUTPUT_NAMES,
  }),
);
let runtimeDirectory: string | undefined;
/** Main-owned installation path; never accepted from a project or renderer. */
export function configureWindowsAnalysisRuntime(directory: string | undefined) {
  runtimeDirectory = directory;
}
function evidence(reason: string | null): IsolationEvidence {
  return {
    backend: BACKEND,
    platform: `${process.platform}/${process.arch}`,
    profileDigest: WINDOWS_ANALYSIS_DIGEST,
    support: reason ? "unsupported" : "supported",
    evidence: reason ? "probed_synthetic" : "verified_local",
    reason,
    environment: {
      runtime: "python",
      version: "unverified",
      dependencies: "standard_library_only",
      profile: WINDOWS_EXECUTION_PROFILE.version,
      isolationProfileDigest: WINDOWS_ANALYSIS_DIGEST,
      network: "denied",
      subprocesses: "denied",
      temporaryFiles: "denied",
      outputInterface: "bounded_memory_slots_via_open_io_pathlib",
      writableDiskBytes: "0",
      outputSlots: ANALYSIS_OUTPUT_NAMES.join(","),
    },
  };
}
async function runtimeSnapshot(destination?: string) {
  if (!runtimeDirectory) throw Error("windows_runtime_not_configured");
  const launcher = await windowsLauncherIdentity(runtimeDirectory);
  const source = join(runtimeDirectory, "python");
  await assertWindowsPath(source);
  const manifest = JSON.parse(
    await readFile(join(source, "runtime-manifest.json"), "utf8"),
  ) as {
    runtime: string;
    version: string;
    files: { path: string; sha256: string }[];
  };
  if (
    manifest.runtime !== "CPython" ||
    manifest.version !== "3.12.10" ||
    !Array.isArray(manifest.files) ||
    manifest.files.length > 4096
  )
    throw Error("windows_runtime_identity_rejected");
  const allowed = new Set<string>();
  let bytes = 0;
  for (const file of manifest.files) {
    if (
      !/^[A-Za-z0-9_.\-/]+$/.test(file.path) ||
      file.path.split("/").some((p) => !p || p === "." || p === "..") ||
      !/^[a-f0-9]{64}$/.test(file.sha256) ||
      allowed.has(file.path)
    )
      throw Error("windows_runtime_identity_rejected");
    allowed.add(file.path);
    const path = join(source, file.path);
    await assertWindowsPath(path);
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1 || (bytes += info.size) > 134217728)
      throw Error("windows_runtime_identity_rejected");
    const data = await readFile(path);
    if (sha(data) !== file.sha256) throw Error("windows_runtime_changed");
    if (destination) {
      const target = join(destination, "python", file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, data, { flag: "wx" });
    }
  }
  const runner = await readFile(join(runtimeDirectory, "analysis-runner.py"));
  const digest = sha(
    JSON.stringify({
      launcher: launcher.digest,
      manifest,
      runner: sha(runner),
      profile: WINDOWS_ANALYSIS_DIGEST,
    }),
  );
  if (destination)
    await writeFile(join(destination, "runner.py"), runner, { flag: "wx" });
  return {
    directory: runtimeDirectory,
    digest,
    pythonDigest:
      manifest.files.find((f) => f.path === "python.exe")?.sha256 ?? "",
    version: manifest.version,
  };
}
const refusal = (reason: string): LinuxIsolationResult => ({
  status: "not_executed",
  reason,
  exitCode: null,
  signal: null,
  artifacts: [],
  safeLog: [`Windows execution refused: ${reason}.`],
  evidence: evidence(reason),
});
export class AnalysisExecutionUnknown extends Error {
  constructor() {
    super("analysis_execution_unknown");
  }
}
async function launch(input: {
  code: string;
  text: string;
  format: "json" | "csv";
  signal?: AbortSignal;
  beforeExecute?: () => void;
  timeoutMs?: number;
  maxOutputBytes?: number;
  expectedRuntimeIdentity?: string;
  probe?: boolean;
}) {
  if (process.platform !== "win32" || process.arch !== "x64")
    return refusal("isolation_platform_unverified");
  let root: string | undefined;
  let boundaryError: unknown;
  let actual: LinuxIsolationResult | undefined;
  try {
    root = await mkdtemp(join(tmpdir(), "sestina-win-"));
    const runtime = await runtimeSnapshot(root);
    if (
      input.expectedRuntimeIdentity &&
      input.expectedRuntimeIdentity !== runtime.digest
    )
      return refusal("isolation_runtime_changed");
    const record = evidence(null);
    Object.assign(record.environment, {
      runtimeIdentityDigest: runtime.digest,
      runtimeExecutableDigest: runtime.pythonDigest,
      version: runtime.version,
    });
    await writeFile(join(root, "analysis.py"), input.code, { flag: "wx" });
    await writeFile(join(root, `data.${input.format}`), input.text, {
      flag: "wx",
    });
    const maximum =
      input.maxOutputBytes ?? ANALYSIS_ISOLATION_PROFILE.maxOutputBytes;
    const startedAt = new Date().toISOString();
    const run = await executeWindows({
      launcherDirectory: runtime.directory,
      root,
      executable: join(root, "python/python.exe"),
      args: input.probe
        ? [
            "-I",
            "-S",
            "-B",
            join(root, "analysis.py"),
            join(root, `data.${input.format}`),
          ]
        : [
            "-I",
            "-S",
            "-B",
            join(root, "runner.py"),
            join(root, "analysis.py"),
            join(root, `data.${input.format}`),
            String(maximum),
          ],
      timeoutMs: input.timeoutMs ?? ANALYSIS_ISOLATION_PROFILE.timeoutMs,
      memoryBytes: ANALYSIS_ISOLATION_PROFILE.memoryBytes,
      cpuSeconds: ANALYSIS_ISOLATION_PROFILE.cpuSeconds,
      maxOutputBytes: input.probe
        ? 65536
        : Math.ceil((maximum * 4) / 3) + 131072,
      signal: input.signal,
      beforeExecute: () => {
        try {
          input.beforeExecute?.();
        } catch (error) {
          boundaryError = error;
          throw error;
        }
      },
    });
    if (!run.started)
      return {
        ...refusal(run.reason ?? "windows_launch_not_executed"),
        status: run.cancelled
          ? ("cancelled" as const)
          : ("not_executed" as const),
      };
    if (run.exitCode === null && !run.cancelled)
      throw new AnalysisExecutionUnknown();
    actual = {
      status: "failed",
      reason: "invalid_analysis_output",
      exitCode: run.exitCode,
      signal: null,
      artifacts: [],
      evidence: record,
      safeLog: ["The process ran, but its output could not be validated."],
      executionEvidence: {
        startedAt,
        endedAt: new Date().toISOString(),
        codeDigest: sha(input.code),
        inputDigest: sha(input.text),
        runtimeExecutableDigest: runtime.pythonDigest,
        profileDigest: WINDOWS_ANALYSIS_DIGEST,
        stdoutDigest: sha(run.stdout),
        stderrDigest: sha(run.stderr),
      },
    };
    let status: LinuxIsolationResult["status"] = run.cancelled
      ? "cancelled"
      : run.exitCode === 0 && !run.reason
        ? "completed"
        : "failed";
    let reason =
      run.reason ?? (run.exitCode === 0 ? null : "analysis_process_failed");

    const artifacts: LinuxIsolationResult["artifacts"] = [];
    if (input.probe) {
      artifacts.push({
        name: "statistics.json",
        text: run.stdout.toString("utf8"),
        digest: sha(run.stdout),
        bytes: run.stdout.length,
      });
    } else {
      const records = run.stdout
        .toString("utf8")
        .split(/\r?\n/)
        .filter((line) => line.startsWith("SESTINA_ANALYSIS_RESULT:"));
      if (records.length !== 1) {
        status = run.cancelled ? "cancelled" : "failed";
        reason ??= "analysis_output_missing";
      } else {
        const packet = JSON.parse(
          (records[0] ?? "").slice("SESTINA_ANALYSIS_RESULT:".length),
        ) as {
          exitCode: number;
          reason: string | null;
          artifacts: { name: string; base64: string }[];
        };
        if (
          !Number.isInteger(packet.exitCode) ||
          !Array.isArray(packet.artifacts) ||
          packet.artifacts.length > 4 ||
          packet.exitCode !== run.exitCode
        )
          throw Error("invalid_analysis_output");
        let total = 0;
        const names = new Set<string>();
        for (const item of packet.artifacts) {
          if (
            !ANALYSIS_OUTPUT_NAMES.includes(
              item.name as (typeof ANALYSIS_OUTPUT_NAMES)[number],
            ) ||
            names.has(item.name) ||
            typeof item.base64 !== "string"
          )
            throw Error("invalid_analysis_output");
          names.add(item.name);
          const data = Buffer.from(item.base64, "base64");
          if (
            (total += data.length) > maximum ||
            data.toString("base64") !== item.base64
          )
            throw Error("output_limit_exceeded");
          artifacts.push({
            name: item.name,
            text: new TextDecoder("utf-8", { fatal: true }).decode(data),
            digest: sha(data),
            bytes: data.length,
          });
        }
        if (
          packet.reason &&
          [
            "memory_limit_exceeded",
            "analysis_dependency_missing",
            "output_limit_exceeded",
            "analysis_process_failed",
          ].includes(packet.reason)
        )
          reason = packet.reason;
      }
    }
    return {
      status,
      reason,
      exitCode: run.exitCode,
      signal: null,
      artifacts,
      evidence: record,
      safeLog: [
        `Windows LPAC execution: ${status}; ${reason ?? "bounded output collected"}. No disk writes or network capabilities.`,
      ],
      executionEvidence: {
        startedAt,
        endedAt: new Date().toISOString(),
        codeDigest: sha(input.code),
        inputDigest: sha(input.text),
        runtimeExecutableDigest: runtime.pythonDigest,
        profileDigest: WINDOWS_ANALYSIS_DIGEST,
        stdoutDigest: sha(run.stdout),
        stderrDigest: sha(run.stderr),
      },
    } satisfies LinuxIsolationResult;
  } catch (error) {
    if (error === boundaryError || error instanceof AnalysisExecutionUnknown)
      throw error;
    const reason =
      error instanceof Error && /^[a-z_]+$/.test(error.message)
        ? error.message
        : "windows_runtime_unavailable";
    if (actual) return { ...actual, reason };
    return refusal(reason);
  } finally {
    if (root)
      await rm(root, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 100,
      });
  }
}
export async function probeWindowsAnalysis(
  input: { signal?: AbortSignal } = {},
): Promise<IsolationEvidence> {
  const connections = { count: 0 };
  const server = createServer((socket) => {
    connections.count++;
    socket.destroy();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as { port: number }).port;
  try {
    const code = `import json,os,socket,subprocess,sys\nc={}\nc['approved_read']=open(sys.argv[1]).read()=='[]'\nc['no_inherited_secrets']=not any(k for k in os.environ if k.endswith('_API_KEY') or k.startswith('SESTINA_CANARY'))\nfor name,action in [('readonly_input',lambda:open(sys.argv[1],'w')),('no_new_file',lambda:open(os.path.join(os.getcwd(),'escape'),'w')),('no_child',lambda:subprocess.run([sys.executable,'-c','pass']))]:\n try:action();c[name]=False\n except OSError:c[name]=True\ns=None\ntry:\n s=socket.socket();s.settimeout(1);s.connect(('127.0.0.1',${port}));c['network_denied']=False\nexcept OSError as e:c['network_denied']=e.winerror==10013\nfinally:\n if s:s.close()\nprint(json.dumps({'checks':c,'version':sys.version.split()[0]}))\n`;
    const run = await launch({
      code,
      text: "[]",
      format: "json",
      signal: input.signal,
      probe: true,
    });
    if (run.status !== "completed")
      return evidence(run.reason ?? "windows_isolation_probe_failed");
    const packet = JSON.parse(run.artifacts[0]?.text ?? "") as {
      checks: Record<string, unknown>;
      version: string;
    };
    if (
      connections.count > 0 ||
      Object.keys(packet.checks).length !== 6 ||
      !Object.values(packet.checks).every((v) => v === true) ||
      packet.version !== "3.12.10"
    )
      return evidence("windows_isolation_probe_failed");
    return run.evidence;
  } catch {
    return evidence("windows_isolation_probe_failed");
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }
}
export async function runWindowsIsolatedCode(
  input: Parameters<typeof launch>[0],
): Promise<LinuxIsolationResult> {
  if (input.signal?.aborted)
    return { ...refusal("cancelled"), status: "cancelled" };
  if (Buffer.byteLength(input.code) > ANALYSIS_ISOLATION_PROFILE.maxCodeBytes)
    return refusal("code_limit_exceeded");
  if (Buffer.byteLength(input.text) > ANALYSIS_ISOLATION_PROFILE.maxInputBytes)
    return refusal("input_limit_exceeded");
  for (const key of ["timeoutMs", "maxOutputBytes"] as const) {
    const value = input[key];
    if (
      value !== undefined &&
      (!Number.isSafeInteger(value) ||
        value < 1 ||
        value > ANALYSIS_ISOLATION_PROFILE[key])
    )
      return refusal("invalid_resource_limits");
  }
  const checked = await probeWindowsAnalysis({ signal: input.signal });
  if (input.signal?.aborted)
    return { ...refusal("cancelled"), status: "cancelled" };
  if (checked.support !== "supported")
    return {
      ...refusal(checked.reason ?? "windows_isolation_probe_failed"),
      evidence: checked,
    };
  if (
    input.expectedRuntimeIdentity &&
    input.expectedRuntimeIdentity !== checked.environment.runtimeIdentityDigest
  )
    return refusal("isolation_runtime_changed");
  return launch({
    ...input,
    expectedRuntimeIdentity: checked.environment.runtimeIdentityDigest,
  });
}
