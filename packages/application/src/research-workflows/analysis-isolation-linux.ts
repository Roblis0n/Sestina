import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** An intentionally narrow Linux profile. No writable directory, network, process
 * creation, runtime package installation, host HOME, /proc or inherited secrets. */
export const ANALYSIS_ISOLATION_PROFILE = Object.freeze({
  version: "linux-single-process/1.0.0",
  memoryBytes: 268_435_456,
  cpuSeconds: 4,
  timeoutMs: 5000,
  maxInputBytes: 2_097_152,
  maxCodeBytes: 262_144,
  maxOutputBytes: 1_048_576,
  maxFiles: 4,
  maxWritableBytes: 4_194_304,
  maxProcesses: 1,
  maxOpenFiles: 32,
  maxLogBytes: 65_536,
});
export const ANALYSIS_OUTPUT_NAMES = [
  "statistics.json",
  "result.json",
  "result.csv",
  "result.txt",
] as const;
export const ANALYSIS_ISOLATION_DIGEST = createHash("sha256")
  .update(
    JSON.stringify({
      profile: ANALYSIS_ISOLATION_PROFILE,
      outputNames: ANALYSIS_OUTPUT_NAMES,
      seccomp: createHash("sha256")
        .update(analysisSeccompFilter())
        .digest("hex"),
      network: "new_empty_namespace_and_seccomp",
      files: "readonly_root_fixed_writable_file_slots",
      subprocesses: "seccomp_denied_including_threads",
      architecture: "linux_x64",
    }),
  )
  .digest("hex");
export interface IsolationArtifact {
  name: string;
  text: string;
  digest: string;
  bytes: number;
}
export interface IsolationEvidence {
  support: "supported" | "unsupported";
  evidence: "verified_local" | "probed_synthetic" | "documented";
  reason: string | null;
  profileDigest: string;
  platform: string;
  backend: "sestina-linux-single-process/1.0.0" | "sestina-windows-lpac/1.0.0";
  environment: Record<string, string>;
}
export interface LinuxIsolationResult {
  status: "completed" | "failed" | "cancelled" | "not_executed";
  reason: string | null;
  exitCode: number | null;
  signal: string | null;
  artifacts: IsolationArtifact[];
  safeLog: string[];
  evidence: IsolationEvidence;
  executionEvidence?: {
    startedAt: string;
    endedAt: string;
    codeDigest: string;
    inputDigest: string;
    runtimeExecutableDigest: string;
    profileDigest: string;
    stdoutDigest: string;
    stderrDigest: string;
  };
}
const BACKEND = "sestina-linux-single-process/1.0.0" as const;
const TOOLS = {
  unshare: "/usr/bin/unshare",
  bwrap: "/usr/bin/bwrap",
  python: "/usr/bin/python3",
};
const ENV = {
  PATH: "/usr/bin:/bin",
  LANG: "C.UTF-8",
  LC_ALL: "C.UTF-8",
  TZ: "UTC",
};
const reasonEvidence = (
  reason: string | null,
  verified = false,
): IsolationEvidence => ({
  support: verified ? "supported" : "unsupported",
  evidence: verified
    ? "verified_local"
    : reason === "isolation_platform_unverified"
      ? "documented"
      : "probed_synthetic",
  reason,
  profileDigest: ANALYSIS_ISOLATION_DIGEST,
  platform: `${process.platform}/${process.arch}`,
  backend: BACKEND,
  environment: {
    runtime: "python",
    dependencies: "standard_library_only",
    profile: ANALYSIS_ISOLATION_PROFILE.version,
    isolationProfileDigest: ANALYSIS_ISOLATION_DIGEST,
    network: "denied",
    subprocesses: "denied",
    temporaryFiles: "denied",
    writableDiskBytes: String(ANALYSIS_ISOLATION_PROFILE.maxWritableBytes),
    outputSlots: ANALYSIS_OUTPUT_NAMES.join(","),
    version: "unverified",
  },
});

/** Classic seccomp BPF, x86-64 only. Unknown architectures and x32 fail closed.
 * This is an allowlist, not a Python monkeypatch or an RLIMIT_NPROC sandbox. */
export function analysisSeccompFilter(): Buffer {
  const allow = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    21, 23, 24, 25, 26, 27, 28, 32, 33, 35, 36, 37, 38, 39, 40, 59, 60, 61, 62,
    63, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89,
    90, 91, 95, 96, 97, 98, 99, 100, 102, 104, 107, 108, 110, 111, 115, 118,
    120, 121, 124, 125, 131, 137, 138, 140, 143, 145, 146, 147, 148, 158, 160,
    186, 202, 204, 217, 218, 219, 228, 229, 230, 231, 234, 235, 247, 257, 258,
    261, 262, 263, 264, 265, 266, 267, 268, 269, 270, 271, 273, 280, 281, 283,
    284, 285, 286, 287, 289, 290, 292, 295, 296, 302, 309, 316, 318, 332, 334,
    436, 439, 452,
  ];
  const instructions: [number, number, number, number][] = [
    [0x20, 0, 0, 4],
    [0x15, 1, 0, 0xc000003e],
    [0x06, 0, 0, 0x80000000],
    [0x20, 0, 0, 0],
    [0x35, 0, 1, 0x40000000],
    [0x06, 0, 0, 0x80000000],
    // Only read the two isolation facts. Never let code clear parent-death
    // handling, alter capabilities, or use another mutable prctl operation.
    [0x15, 0, 5, 157],
    [0x20, 0, 0, 16],
    [0x15, 2, 0, 21],
    [0x15, 1, 0, 39],
    [0x06, 0, 0, 0x00050001],
    [0x06, 0, 0, 0x7fff0000],
  ];
  for (const syscall of allow)
    instructions.push([0x15, 0, 1, syscall], [0x06, 0, 0, 0x7fff0000]);
  instructions.push([0x06, 0, 0, 0x00050001]); // EPERM, including clone/fork/socket/mount/ptrace/io_uring.
  const buffer = Buffer.alloc(instructions.length * 8);
  instructions.forEach(([code, jt, jf, k], index) => {
    buffer.writeUInt16LE(code, index * 8);
    buffer[index * 8 + 2] = jt;
    buffer[index * 8 + 3] = jf;
    buffer.writeUInt32LE(k, index * 8 + 4);
  });
  return buffer;
}

function runner(inputName: string, maxOutputBytes: number): string {
  const p = ANALYSIS_ISOLATION_PROFILE;
  // Runs only after bwrap applies the seccomp filter. Hard limits precede user code.
  return `import os, resource, runpy, sys\nresource.setrlimit(resource.RLIMIT_AS, (${p.memoryBytes}, ${p.memoryBytes}))\nresource.setrlimit(resource.RLIMIT_CPU, (${p.cpuSeconds}, ${p.cpuSeconds}))\nresource.setrlimit(resource.RLIMIT_FSIZE, (${maxOutputBytes}, ${maxOutputBytes}))\nresource.setrlimit(resource.RLIMIT_NOFILE, (${p.maxOpenFiles}, ${p.maxOpenFiles}))\nresource.setrlimit(resource.RLIMIT_CORE, (0, 0))\nos.closerange(3, ${p.maxOpenFiles})\nsys.dont_write_bytecode = True\nsys.argv = ["/input/analysis.py", "/input/${inputName}", "/output/statistics.json"]\nrunpy.run_path("/input/analysis.py", run_name="__main__")\n`;
}

async function collect(
  directory: string,
  maxOutputBytes: number,
): Promise<{ artifacts: IsolationArtifact[]; reason: string | null }> {
  const artifacts: IsolationArtifact[] = [];
  let bytes = 0;
  for (const name of ANALYSIS_OUTPUT_NAMES) {
    try {
      const path = join(directory, "output", name);
      const info = await lstat(path);
      if (
        !info.isFile() ||
        info.isSymbolicLink() ||
        info.nlink !== 1 ||
        info.size > maxOutputBytes
      )
        throw new Error("unsafe_output_file");
      bytes += info.size;
      if (bytes > maxOutputBytes) throw new Error("output_limit_exceeded");
      if (!info.size) continue;
      const handle = await open(
        path,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        const actual = await handle.stat();
        if (
          actual.ino !== info.ino ||
          actual.dev !== info.dev ||
          actual.size !== info.size
        )
          throw new Error("unsafe_output_file");
        const raw = await handle.readFile();
        const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
        artifacts.push({
          name,
          text,
          digest: createHash("sha256").update(raw).digest("hex"),
          bytes: raw.length,
        });
      } finally {
        await handle.close();
      }
    } catch (error) {
      const reason =
        error instanceof Error &&
        ["unsafe_output_file", "output_limit_exceeded"].includes(error.message)
          ? error.message
          : "invalid_output_file";
      return { artifacts, reason };
    }
  }
  return { artifacts, reason: null };
}

async function execute(input: {
  code: string;
  text: string;
  format: "json" | "csv";
  signal?: AbortSignal;
  timeoutMs?: number;
  maxOutputBytes?: number;
  beforeExecute?: () => void;
  expectedRuntimeIdentity?: string;
  probe?: boolean;
}): Promise<LinuxIsolationResult> {
  const evidence = reasonEvidence(null);
  const result: LinuxIsolationResult = {
    status: "not_executed",
    reason: null,
    exitCode: null,
    signal: null,
    artifacts: [],
    safeLog: [],
    evidence,
  };
  const timeoutMs = input.timeoutMs ?? ANALYSIS_ISOLATION_PROFILE.timeoutMs;
  const maxOutputBytes =
    input.maxOutputBytes ?? ANALYSIS_ISOLATION_PROFILE.maxOutputBytes;
  if (input.signal?.aborted)
    return { ...result, status: "cancelled", reason: "cancelled" };
  if (process.platform !== "linux" || process.arch !== "x64")
    return { ...result, reason: "isolation_platform_unverified" };
  if (
    Buffer.byteLength(input.code) > ANALYSIS_ISOLATION_PROFILE.maxCodeBytes ||
    Buffer.byteLength(input.text) > ANALYSIS_ISOLATION_PROFILE.maxInputBytes
  )
    return { ...result, reason: "input_limit_exceeded" };
  if (
    ![timeoutMs, maxOutputBytes].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    ) ||
    timeoutMs > ANALYSIS_ISOLATION_PROFILE.timeoutMs ||
    maxOutputBytes > ANALYSIS_ISOLATION_PROFILE.maxOutputBytes
  )
    return { ...result, reason: "invalid_resource_limits" };
  let boundaryError: unknown;
  let startedAt: string | undefined;
  let directory: string | undefined;
  let filter: Awaited<ReturnType<typeof open>> | undefined;
  try {
    // Only fixed system-owned executables are used. No PATH discovery or shell.
    const runtimeHashes: Record<string, string> = {};
    for (const [name, path] of Object.entries(TOOLS)) {
      const actual = await realpath(path),
        info = await lstat(actual);
      if (
        !info.isFile() ||
        (info.mode & 0o022) !== 0 ||
        info.uid === process.getuid?.()
      )
        return { ...result, reason: "isolation_runtime_untrusted" };
      runtimeHashes[name] = createHash("sha256")
        .update(await readFile(actual))
        .digest("hex");
    }
    const {
      python: pythonDigest,
      bwrap: bwrapDigest,
      unshare: unshareDigest,
    } = runtimeHashes;
    if (!pythonDigest || !bwrapDigest || !unshareDigest)
      return { ...result, reason: "isolation_dependency_missing" };
    evidence.environment.runtimeExecutableDigest = pythonDigest;
    evidence.environment.runtimeIdentityDigest = createHash("sha256")
      .update(JSON.stringify(runtimeHashes))
      .digest("hex");
    evidence.environment.bwrapDigest = bwrapDigest;
    evidence.environment.unshareDigest = unshareDigest;
    if (
      input.expectedRuntimeIdentity &&
      input.expectedRuntimeIdentity !==
        evidence.environment.runtimeIdentityDigest
    )
      return { ...result, reason: "isolation_runtime_changed" };
    directory = await mkdtemp(join(tmpdir(), "sestina-analysis-"));
    await chmod(directory, 0o700);
    await mkdir(join(directory, "input"), { mode: 0o700 });
    await mkdir(join(directory, "output"), { mode: 0o700 });
    const inputName = `data.${input.format}`;
    await writeFile(join(directory, "input", inputName), input.text, {
      mode: 0o400,
    });
    await writeFile(join(directory, "input", "analysis.py"), input.code, {
      mode: 0o400,
    });
    await writeFile(
      join(directory, "runner.py"),
      runner(inputName, maxOutputBytes),
      { mode: 0o400 },
    );
    await writeFile(join(directory, "seccomp.bpf"), analysisSeccompFilter(), {
      mode: 0o400,
    });
    for (const name of ANALYSIS_OUTPUT_NAMES)
      await writeFile(join(directory, "output", name), "", { mode: 0o600 });
    filter = await open(
      join(directory, "seccomp.bpf"),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    const filterFd = filter.fd;
    const args = [
      "--user",
      "--map-root-user",
      "--net",
      TOOLS.bwrap,
      "--unshare-all",
      "--share-net",
      "--die-with-parent",
      "--new-session",
      "--cap-drop",
      "ALL",
      "--dir",
      "/usr",
      "--ro-bind",
      "/usr/bin",
      "/usr/bin",
      "--ro-bind",
      "/usr/lib",
      "/usr/lib",
      "--ro-bind",
      "/lib",
      "/lib",
      "--ro-bind-try",
      "/lib64",
      "/lib64",
      "--dir",
      "/input",
      "--dir",
      "/output",
      "--ro-bind",
      join(directory, "input"),
      "/input",
      "--ro-bind",
      join(directory, "runner.py"),
      "/runner.py",
    ];
    for (const name of ANALYSIS_OUTPUT_NAMES)
      args.push("--bind", join(directory, "output", name), `/output/${name}`);
    args.push("--remount-ro", "/", "--clearenv");
    for (const [key, value] of Object.entries({
      ...ENV,
      HOME: "/nonexistent",
      OMP_NUM_THREADS: "1",
      OPENBLAS_NUM_THREADS: "1",
      MKL_NUM_THREADS: "1",
    }))
      args.push("--setenv", key, value);
    args.push(
      "--chdir",
      "/output",
      "--seccomp",
      "3",
      TOOLS.python,
      "-I",
      "-S",
      "-B",
      "/runner.py",
    );
    // The application lease, grant, direction, source and cancellation fences
    // are checked after every asynchronous preparation step, at final dispatch.
    try {
      input.beforeExecute?.();
    } catch (error) {
      boundaryError = error;
      throw error;
    }
    if (input.signal?.aborted)
      return { ...result, status: "cancelled", reason: "cancelled" };
    startedAt = new Date().toISOString();
    const observation = await new Promise<{
      exitCode: number | null;
      signal: string | null;
      cancelled: boolean;
      timedOut: boolean;
      logLimit: boolean;
      stderr: string;
      logBytes: number;
      stdoutDigest: string;
      stderrDigest: string;
    }>((resolve, reject) => {
      const child = spawn(TOOLS.unshare, args, {
        env: ENV,
        cwd: directory,
        detached: true,
        stdio: ["ignore", "pipe", "pipe", filterFd],
      });
      const stdoutHash = createHash("sha256"),
        stderrHash = createHash("sha256");
      let cancelled = false,
        timedOut = false,
        logLimit = false,
        logBytes = 0,
        stderr = "",
        finished = false;
      const terminate = () => {
        if (child.pid) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            /* already exited */
          }
        }
      };
      const abort = () => {
        cancelled = true;
        terminate();
      };
      const timer = setTimeout(() => {
        timedOut = true;
        terminate();
      }, timeoutMs);
      input.signal?.addEventListener("abort", abort, { once: true });
      if (input.signal?.aborted) abort();
      const cleanup = () => {
        finished = true;
        clearTimeout(timer);
        input.signal?.removeEventListener("abort", abort);
      };
      child.stdout?.on("data", (chunk: Buffer) => {
        stdoutHash.update(chunk);
        logBytes += chunk.length;
        if (logBytes > ANALYSIS_ISOLATION_PROFILE.maxLogBytes) {
          logLimit = true;
          terminate();
        }
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderrHash.update(chunk);
        logBytes += chunk.length;
        if (stderr.length < 4096)
          stderr += chunk.subarray(0, 4096 - stderr.length).toString("utf8");
        if (logBytes > ANALYSIS_ISOLATION_PROFILE.maxLogBytes) {
          logLimit = true;
          terminate();
        }
      });
      child.once("error", (error) => {
        if (!finished) {
          cleanup();
          reject(error);
        }
      });
      child.once("close", (exitCode, signal) => {
        cleanup();
        resolve({
          exitCode,
          signal,
          cancelled,
          timedOut,
          logLimit,
          stderr,
          logBytes,
          stdoutDigest: stdoutHash.digest("hex"),
          stderrDigest: stderrHash.digest("hex"),
        });
      });
    });
    result.executionEvidence = {
      startedAt,
      endedAt: new Date().toISOString(),
      codeDigest: createHash("sha256").update(input.code).digest("hex"),
      inputDigest: createHash("sha256").update(input.text).digest("hex"),
      runtimeExecutableDigest: pythonDigest,
      profileDigest: ANALYSIS_ISOLATION_DIGEST,
      stdoutDigest: observation.stdoutDigest,
      stderrDigest: observation.stderrDigest,
    };
    result.exitCode = observation.exitCode;
    result.signal = observation.signal;
    result.status = observation.cancelled
      ? "cancelled"
      : !observation.timedOut &&
          !observation.logLimit &&
          observation.exitCode === 0
        ? "completed"
        : "failed";
    result.reason = observation.cancelled
      ? "cancelled"
      : observation.timedOut
        ? "time_limit_exceeded"
        : observation.logLimit
          ? "log_limit_exceeded"
          : observation.exitCode === 0
            ? null
            : observation.stderr.includes("ModuleNotFoundError:")
              ? "analysis_dependency_missing"
              : observation.stderr.includes("MemoryError")
                ? "memory_limit_exceeded"
                : observation.stderr.includes("File too large")
                  ? "file_limit_exceeded"
                  : "analysis_process_failed";
    // Only trusted probe diagnostics can identify pre-execution bootstrap failure.
    // User code can forge stderr text; it cannot erase an actual execution fact.
    if (input.probe && /^(unshare|bwrap):/m.test(observation.stderr)) {
      result.status = "not_executed";
      result.exitCode = null;
      result.reason = /seccomp/i.test(observation.stderr)
        ? "isolation_seccomp_unavailable"
        : /Operation not permitted|Permission denied/i.test(observation.stderr)
          ? "isolation_namespace_denied"
          : "isolation_launch_failed";
    }
    const collected = await collect(directory, maxOutputBytes);
    result.artifacts = collected.artifacts;
    if (collected.reason) {
      result.status = result.status === "cancelled" ? "cancelled" : "failed";
      result.reason = collected.reason;
    }
    result.safeLog = [
      `Process status: ${result.status}; exit: ${result.exitCode ?? "none"}; signal: ${result.signal ?? "none"}.`,
      `Captured ${Math.min(observation.logBytes, ANALYSIS_ISOLATION_PROFILE.maxLogBytes)} bounded log bytes; raw code output is not persisted.`,
      "Outputs are untrusted candidates; normal process exit does not establish scientific correctness.",
    ];
    return result;
  } catch (error) {
    if (boundaryError !== undefined && error === boundaryError) throw error;
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "";
    const known =
      error instanceof Error &&
      ["unsafe_output_file", "output_limit_exceeded"].includes(error.message)
        ? error.message
        : null;
    return {
      ...result,
      status: known || result.executionEvidence ? "failed" : "not_executed",
      reason:
        known ??
        (code === "ENOENT"
          ? "isolation_dependency_missing"
          : "isolation_launch_failed"),
      safeLog: [
        "The verified execution boundary was unavailable; no bare Python fallback was used.",
      ],
    };
  } finally {
    await filter?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}

const PROBE_CODE = `import ctypes, errno, json, os, pathlib, resource, socket, sys\nchecks = {}\nchecks['no_home'] = not pathlib.Path('/home').exists() and not pathlib.Path('/root').exists()\nchecks['no_proc'] = not pathlib.Path('/proc').exists()\nchecks['no_host_environment'] = set(os.environ) <= {'PATH','LANG','LC_ALL','TZ','HOME','OMP_NUM_THREADS','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','PWD'} and os.environ.get('PWD') == '/output'\nchecks['fixed_process'] = True\nfor action in (lambda: os.fork(), lambda: socket.socket(), lambda: pathlib.Path('/outside').write_text('no'), lambda: pathlib.Path('/output/new-file').write_text('no'), lambda: pathlib.Path('/input/data.json').write_text('no')):\n    try:\n        action()\n        checks['fixed_process'] = False\n    except (PermissionError, OSError):\n        pass\nchecks['memory_limit'] = resource.getrlimit(resource.RLIMIT_AS) == (${ANALYSIS_ISOLATION_PROFILE.memoryBytes}, ${ANALYSIS_ISOLATION_PROFILE.memoryBytes})\nchecks['cpu_limit'] = resource.getrlimit(resource.RLIMIT_CPU) == (${ANALYSIS_ISOLATION_PROFILE.cpuSeconds}, ${ANALYSIS_ISOLATION_PROFILE.cpuSeconds})\nchecks['file_limit'] = resource.getrlimit(resource.RLIMIT_FSIZE) == (${ANALYSIS_ISOLATION_PROFILE.maxOutputBytes}, ${ANALYSIS_ISOLATION_PROFILE.maxOutputBytes})\ntry:\n    resource.setrlimit(resource.RLIMIT_AS, (-1, -1))\n    checks['hard_limit'] = False\nexcept (ValueError, OSError):\n    checks['hard_limit'] = True\nlibc = ctypes.CDLL(None, use_errno=True)\nchecks['seccomp_irreversible'] = libc.prctl(22, 0, 0, 0, 0) == -1 and libc.prctl(1, 0, 0, 0, 0) == -1\nchecks['no_new_privileges'] = libc.prctl(39, 0, 0, 0, 0) == 1\nchecks['seccomp'] = libc.prctl(21, 0, 0, 0, 0) == 2\nwith open('/output/statistics.json', 'w') as out:\n    json.dump({'checks': checks, 'pythonVersion': sys.version.split()[0], 'environmentKeys': sorted(os.environ)}, out)\n`;
export async function probeAnalysisIsolation(
  input: { signal?: AbortSignal } = {},
): Promise<IsolationEvidence> {
  const result = await execute({
    code: PROBE_CODE,
    probe: true,
    text: "[]",
    format: "json",
    signal: input.signal,
  });
  if (result.status !== "completed")
    return reasonEvidence(result.reason ?? "isolation_probe_failed");
  try {
    const packet: unknown = JSON.parse(
      result.artifacts.find((a) => a.name === "statistics.json")?.text ??
        "null",
    );
    if (
      !packet ||
      typeof packet !== "object" ||
      !("checks" in packet) ||
      !("pythonVersion" in packet)
    )
      return reasonEvidence("isolation_probe_failed");
    const checks = packet.checks;
    if (
      !checks ||
      typeof checks !== "object" ||
      Object.keys(checks).length !== 11 ||
      !Object.values(checks).every((value) => value === true) ||
      typeof packet.pythonVersion !== "string"
    )
      return reasonEvidence("isolation_probe_failed");
    const verified = reasonEvidence(null, true);
    verified.environment = {
      ...result.evidence.environment,
      version: packet.pythonVersion,
    };
    return verified;
  } catch {
    return reasonEvidence("isolation_probe_failed");
  }
}
export async function runLinuxIsolatedCode(
  input: Parameters<typeof execute>[0],
): Promise<LinuxIsolationResult> {
  const evidence = await probeAnalysisIsolation({ signal: input.signal });
  if (evidence.support !== "supported")
    return {
      status: input.signal?.aborted ? "cancelled" : "not_executed",
      reason: evidence.reason,
      exitCode: null,
      signal: null,
      artifacts: [],
      safeLog: [
        `Constrained execution unavailable: ${evidence.reason}. No fallback was attempted.`,
      ],
      evidence,
    };
  if (
    input.expectedRuntimeIdentity &&
    input.expectedRuntimeIdentity !== evidence.environment.runtimeIdentityDigest
  )
    return {
      status: "not_executed",
      reason: "isolation_runtime_changed",
      exitCode: null,
      signal: null,
      artifacts: [],
      safeLog: [
        "The runtime identity changed after the approved manifest was prepared.",
      ],
      evidence,
    };
  const result = await execute({
    ...input,
    probe: false,
    expectedRuntimeIdentity: evidence.environment.runtimeIdentityDigest,
  });
  return {
    ...result,
    evidence: {
      ...evidence,
      environment: {
        ...evidence.environment,
        ...result.evidence.environment,
        version: evidence.environment.version ?? "unverified",
      },
    },
  };
}
