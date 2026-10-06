import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, win32 } from "node:path";

export const WINDOWS_EXECUTION_PROFILE = Object.freeze({
  version: "windows-lpac-stdio-v1",
  platform: "win32/x64",
  network: "no_network_capabilities",
  files: "approved_snapshot_readonly",
  output: "bounded_stdio_only",
  processes: 1,
  profile: "removed_before_dispatch",
});
export function validateWindowsPath(path: string) {
  if (
    !/^[A-Za-z]:\\/.test(path) ||
    path.length > 240 ||
    path.includes("\0") ||
    path.slice(2).includes(":") ||
    path.includes("/") ||
    win32.normalize(path) !== path ||
    path
      .slice(3)
      .split("\\")
      .some(
        (part) =>
          !part ||
          /[. ]$/.test(part) ||
          /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part),
      )
  )
    throw Error("windows_path_rejected");
  return path;
}
export async function assertWindowsPath(path: string) {
  validateWindowsPath(path);
  for (
    let current = path;
    current !== dirname(current);
    current = dirname(current)
  ) {
    const stat = await lstat(current);
    if (
      stat.isSymbolicLink() ||
      (await realpath(current)).toLowerCase() !== current.toLowerCase()
    )
      throw Error("windows_reparse_point_rejected");
  }
}
export interface WindowsExecutionResult {
  started: boolean;
  exitCode: number | null;
  reason: string | null;
  stdout: Buffer;
  stderr: Buffer;
  cancelled: boolean;
}
export interface WindowsPipeControl {
  write(bytes: Buffer): void;
  end(): void;
  cancel(): void;
}
export async function windowsLauncherIdentity(directory: string) {
  const executable = join(directory, "sestina-windows-execution.exe");
  await assertWindowsPath(executable);
  const identity: unknown = JSON.parse(
    await readFile(join(directory, "identity.json"), "utf8"),
  );
  if (
    !identity ||
    typeof identity !== "object" ||
    !("sha256" in identity) ||
    !("profile" in identity) ||
    identity.profile !== WINDOWS_EXECUTION_PROFILE.version ||
    identity.sha256 !==
      createHash("sha256")
        .update(await readFile(executable))
        .digest("hex")
  )
    throw Error("windows_launcher_identity_mismatch");
  return {
    executable,
    digest: createHash("sha256").update(JSON.stringify(identity)).digest("hex"),
  };
}
/** The launcher creates the child suspended under LPAC and an owned Job. The
 * existing authority fence runs on its ready event, immediately before GO. */
export async function executeWindows(input: {
  launcherDirectory: string;
  root: string;
  executable: string;
  args: string[];
  timeoutMs: number;
  memoryBytes: number;
  cpuSeconds: number;
  maxOutputBytes: number;
  signal?: AbortSignal;
  beforeExecute?: () => void;
  /** Opt-in duplex transport. Offline analysis keeps its closed stdin profile. */
  interactive?: {
    collectOutput?: boolean;
    onStarted(control: WindowsPipeControl): void;
    onData?(stream: "stdout" | "stderr", bytes: Buffer): void;
  };
  /** Nonsecret Pi switches only; the launcher rejects other environment keys. */
  piEnvironment?: Record<string, string>;
}): Promise<WindowsExecutionResult> {
  if (process.platform !== "win32" || process.arch !== "x64")
    throw Error("windows_platform_unsupported");
  const launcher = await windowsLauncherIdentity(input.launcherDirectory);
  await assertWindowsPath(input.root);
  await assertWindowsPath(input.executable);
  if (
    !input.executable.toLowerCase().startsWith(input.root.toLowerCase() + "\\")
  )
    throw Error("launch_outside_owned_root");
  const spec = join(input.root, "launch.json");
  await writeFile(
    spec,
    JSON.stringify({
      root: input.root,
      executable: input.executable,
      args: input.args,
      timeoutMs: input.timeoutMs,
      memoryBytes: input.memoryBytes,
      cpuSeconds: input.cpuSeconds,
      maxOutputBytes: input.maxOutputBytes,
      interactive: Boolean(input.interactive),
      piEnvironment: input.piEnvironment ?? {},
    }),
    { flag: "wx" },
  );
  if (input.signal?.aborted)
    return {
      started: false,
      exitCode: null,
      reason: "cancelled",
      cancelled: true,
      stdout: Buffer.alloc(0),
      stderr: Buffer.alloc(0),
    };
  return new Promise((resolve, reject) => {
    const helperEnvironment = Object.fromEntries(
      [
        "SystemRoot",
        "WINDIR",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "TEMP",
        "TMP",
      ].flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : [])),
    );
    const child = spawn(launcher.executable, [spec], {
      cwd: input.root,
      windowsHide: true,
      env: helperEnvironment,
      stdio: "pipe",
    });
    const result: WindowsExecutionResult = {
      started: false,
      exitCode: null,
      reason: null,
      cancelled: false,
      stdout: Buffer.alloc(0),
      stderr: Buffer.alloc(0),
    };
    let pending = "",
      ready = false,
      exited = false,
      bytes = 0,
      boundaryError: unknown;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const stop = (reason: string) => {
      result.reason ??= reason;
      if (!child.stdin.destroyed) child.stdin.end("CANCEL\n");
      killTimer ??= setTimeout(() => {
        result.reason = "windows_cleanup_unconfirmed";
        child.kill();
      }, 5000);
    };
    const abort = () => {
      result.cancelled = true;
      stop("cancelled");
    };
    let inputBytes = 0;
    const control: WindowsPipeControl = {
      write(data) {
        inputBytes += data.length;
        if (!input.interactive || !result.started || exited || data.length > 1048576 ||
            inputBytes > 16777216 || child.stdin.writableLength > 2097152)
          throw Error("windows_input_limit");
        child.stdin.write(`INPUT ${data.toString("base64")}\n`);
      },
      end() { if (!child.stdin.destroyed) child.stdin.write("EOF\n"); },
      cancel() { stop("cancelled"); },
    };
    const timer = setTimeout(() => {
      stop("windows_launcher_timeout");
    }, input.timeoutMs + 15000);
    input.signal?.addEventListener("abort", abort, { once: true });
    if (input.signal?.aborted) abort();
    child.stdin.on("error", () => {
      stop("windows_launcher_disconnected");
    });
    child.stderr.resume();
    child.stdout.on("data", (chunk: Buffer) => {
      pending += chunk.toString("utf8");
      for (;;) {
        const lf = pending.indexOf("\n");
        if (lf < 0) break;
        // A pipe read may coalesce many valid frames. Bound each complete
        // frame and the unfinished tail, not the aggregate OS read chunk.
        if (lf > 65536) { stop("windows_launcher_frame_limit"); return; }
        const line = pending.slice(0, lf);
        pending = pending.slice(lf + 1);
        try {
          const frame = JSON.parse(line) as Record<string, unknown>;
          if (
            frame.type === "ready" &&
            !ready &&
            frame.profile === WINDOWS_EXECUTION_PROFILE.version
          ) {
            ready = true;
            try {
              input.signal?.throwIfAborted();
              input.beforeExecute?.();
            } catch (error) {
              boundaryError = error;
              stop("dispatch_not_authorized");
              continue;
            }
            child.stdin.write("GO\n");
          } else if (frame.type === "started" && ready && !result.started) {
            result.started = true;
            input.interactive?.onStarted(control);
          } else if (
            frame.type === "data" &&
            result.started &&
            (frame.stream === "stdout" || frame.stream === "stderr") &&
            typeof frame.base64 === "string"
          ) {
            const data = Buffer.from(frame.base64, "base64");
            bytes += data.length;
            if (bytes > input.maxOutputBytes) stop("output_limit_exceeded");
            else {
              if (input.interactive?.collectOutput !== false) result[frame.stream] = Buffer.concat([
                result[frame.stream],
                data,
              ]);
              input.interactive?.onData?.(frame.stream, data);
            }
          } else if (
            frame.type === "exit" &&
            result.started &&
            Number.isInteger(frame.exitCode)
          ) {
            exited = true;
            result.exitCode = Number(frame.exitCode);
            if (typeof frame.reason === "string")
              result.reason ??= frame.reason;
          } else if (
            frame.type === "error" &&
            typeof frame.reason === "string"
          ) {
            if (frame.reason === "windows_cleanup_unconfirmed")
              result.reason = frame.reason;
            else result.reason ??= frame.reason;
          } else stop("windows_launcher_protocol_error");
        } catch {
          stop("windows_launcher_protocol_error");
        }
      }
      if (pending.length > 65536) stop("windows_launcher_frame_limit");
    });
    child.once("error", () => {
      result.reason ??= "windows_launcher_unavailable";
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      input.signal?.removeEventListener("abort", abort);
      if (boundaryError)
        reject(
          boundaryError instanceof Error
            ? boundaryError
            : new Error("dispatch_not_authorized"),
        );
      else {
        if (exited && code !== 0) result.reason = "windows_cleanup_unconfirmed";
        if (!exited)
          result.reason ??= result.started
            ? "execution_result_unknown"
            : "windows_launch_not_executed";
        resolve(result);
      }
    });
  });
}
