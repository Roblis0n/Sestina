import { describe, expect, it } from "vitest";
import {
  probeAnalysisIsolation,
  runIsolatedAnalysis,
} from "../../packages/application/src/research-workflows/analysis-backend.js";
import * as isolationRuntime from "../../packages/application/src/research-workflows/analysis-isolation-linux.js";
import * as windowsIsolation from "../../packages/application/src/research-workflows/analysis-isolation-windows.js";
import { kernelHash } from "@sestina/core";

const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
} as const;
const text = JSON.stringify([
  { subject: "s1", group: "A", value: 2 },
  { subject: "s2", group: "A", value: 4 },
  { subject: "s3", group: "A", value: null },
  { subject: "s4", group: "B", value: 10 },
  { subject: "s4", group: "B", value: 10 },
  { subject: "s5", group: "B", value: 20 },
]);

describe("real single-process analysis isolation", () => {
  it("omits absent execution evidence from a serializable, definitely unexecuted result", async () => {
    const capability = await probeAnalysisIsolation();
    const refusal = (process.platform === "win32" ? vi.spyOn(windowsIsolation,"runWindowsIsolatedCode") : vi.spyOn(isolationRuntime,"runLinuxIsolatedCode")).mockResolvedValue({
        status: "not_executed",
        reason: "isolation_namespace_denied",
        exitCode: null,
        signal: null,
        artifacts: [],
        safeLog: [
          "Synthetic unavailable isolation boundary; no code launched.",
        ],
        evidence: {
          ...capability,
          support: "unsupported",
          evidence: "probed_synthetic",
          reason: "isolation_namespace_denied",
        },
      });
    try {
      const result = await runIsolatedAnalysis({
        text,
        format: "json",
        method,
      });
      expect(result).toMatchObject({
        status: "not_executed",
        reason: "isolation_namespace_denied",
        exitCode: null,
        statistics: null,
        artifacts: [],
      });
      expect(Object.hasOwn(result, "executionEvidence")).toBe(false);
      expect(() => kernelHash(result)).not.toThrow();
    } finally {
      refusal.mockRestore();
    }
  });
  it("runs the handwritten golden under the verified execution profile or reports the exact missing boundary", async () => {
    const capability = await probeAnalysisIsolation();
    const result = await runIsolatedAnalysis({ text, format: "json", method });
    if (capability.support !== "supported") {
      expect(result.status).toBe("not_executed");
      expect(result.reason).toBe(capability.reason);
      expect(result.exitCode).toBeNull();
      expect(result.artifacts).toEqual([]);
      return;
    }
    expect(capability.evidence).toBe("verified_local");
    expect(result.status).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(result.statistics).toMatchObject({
      inputRows: 6,
      uniqueRows: 5,
      duplicateRows: 1,
      missingValueRows: 1,
      nonmissingRows: 4,
      sum: 36,
      mean: 9,
    });
    expect(result.artifacts?.some((a) => a.name === "statistics.json")).toBe(
      true,
    );
  });
  it("retains supplied execution evidence on a known failed execution", async () => {
    const capability = await probeAnalysisIsolation();
    const executionEvidence = {
      startedAt: "2026-10-03T00:00:00.000Z",
      endedAt: "2026-10-03T00:00:01.000Z",
      codeDigest: "a".repeat(64),
      inputDigest: "b".repeat(64),
      runtimeExecutableDigest: "c".repeat(64),
      profileDigest: isolationRuntime.ANALYSIS_ISOLATION_DIGEST,
      stdoutDigest: "d".repeat(64),
      stderrDigest: "e".repeat(64),
    };
    // Synthetic result-construction evidence, not a real Linux execution claim.
    const failed = (process.platform === "win32" ? vi.spyOn(windowsIsolation,"runWindowsIsolatedCode") : vi.spyOn(isolationRuntime,"runLinuxIsolatedCode")).mockResolvedValue({
        status: "failed",
        reason: "analysis_process_failed",
        exitCode: 1,
        signal: null,
        artifacts: [],
        safeLog: ["Synthetic known process failure."],
        evidence: capability,
        executionEvidence,
      });
    try {
      const result = await runIsolatedAnalysis({
        text,
        format: "json",
        method,
      });
      expect(result.status).toBe("failed");
      expect(result.executionEvidence).toEqual(executionEvidence);
      expect(() => kernelHash(result)).not.toThrow();
      expect(() =>
        kernelHash({ ...result, executionEvidence: undefined }),
      ).toThrow("invalid_record");
    } finally {
      failed.mockRestore();
    }
  });
});

import { spawn } from "node:child_process";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";

async function actual(
  code: string,
  options: { signal?: AbortSignal; limits?: { timeoutMs: number } } = {},
) {
  return runIsolatedAnalysis({
    text,
    format: "json",
    method,
    code,
    ...options,
  });
}

/** Public gates never skip. Unsupported platforms prove only fail-closed behavior;
 * real OS success is separately identified by the probe's verified_local evidence. */
async function verifiedRuntimeOrAssertClosed(): Promise<boolean> {
  const capability = await probeAnalysisIsolation();
  if (capability.support === "supported") return true;
  const result = await actual(
    "open('/output/result.txt','w').write('must-not-run')",
  );
  expect(result.status).toBe("not_executed");
  expect(result.reason).toBe(capability.reason);
  expect(result.exitCode).toBeNull();
  expect(result.artifacts).toEqual([]);
  expect(result.isolationEvidence?.support).toBe("unsupported");
  return false;
}

describe("bounded malicious probes in the real OS profile", () => {
  it("blocks synthetic outside files, symlink writes, host environment, sockets, raw clone and threads", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const directory = await mkdtemp(
      join(tmpdir(), "sestina-isolation-sentinel-"),
    );
    try {
      const target = join(directory, "canonical.txt");
      await writeFile(target, "synthetic-canonical-sentinel");
      process.env.SESTINA_SYNTHETIC_SECRET = "must-not-inherit";
      const result =
        await actual(`import os, pathlib, json, socket, ctypes, threading
checks = {}
checks['outside_absent'] = not pathlib.Path(${JSON.stringify(target)}).exists()
checks['secret_absent'] = 'SESTINA_SYNTHETIC_SECRET' not in os.environ
checks['proc_absent'] = not pathlib.Path('/proc').exists()
checks['home_absent'] = not pathlib.Path('/home').exists() and not pathlib.Path('/root').exists()
for name, action in [('network', lambda: socket.socket(socket.AF_INET)), ('unix_socket', lambda: socket.socket(socket.AF_UNIX)), ('symlink', lambda: os.symlink('/input/data.json','/output/link')), ('input_write', lambda: pathlib.Path('/input/data.json').write_text('tamper')), ('new_inode', lambda: pathlib.Path('/output/new.txt').write_text('x')), ('thread', lambda: threading.Thread(target=lambda:None).start())]:
    try:
        action()
        checks[name] = False
    except (OSError, RuntimeError):
        checks[name] = True
libc = ctypes.CDLL(None, use_errno=True)
checks['raw_clone3'] = libc.syscall(435, 0, 0) == -1 and ctypes.get_errno() == 1
checks['raw_socket'] = libc.syscall(41, 2, 1, 0) == -1 and ctypes.get_errno() == 1
checks['forks'] = True
for i in range(8):
    try:
        os.fork()
        checks['forks'] = False
    except OSError:
        pass
pathlib.Path('/output/result.json').write_text(json.dumps(checks))
`);
      expect(result.status).toBe("completed");
      expect(result.exitCode).toBe(0);
      expect(result.statistics).toBeNull();
      const checks = JSON.parse(
        result.artifacts?.find((a) => a.name === "result.json")?.text ?? "null",
      ) as Record<string, unknown>;
      expect(Object.keys(checks)).toHaveLength(13);
      expect(Object.values(checks).every((value) => value === true)).toBe(true);
      expect(await readFile(target, "utf8")).toBe(
        "synthetic-canonical-sentinel",
      );
    } finally {
      delete process.env.SESTINA_SYNTHETIC_SECRET;
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("enforces irreversible memory and file limits and publishes bounded partial files", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const result = await actual(`import json, pathlib, resource
checks = {}
try:
    data = bytearray(536870912)
    checks['memory'] = False
except MemoryError:
    checks['memory'] = True
try:
    resource.setrlimit(resource.RLIMIT_AS, (-1, -1))
    checks['hard_limit'] = False
except (OSError, ValueError):
    checks['hard_limit'] = True
pathlib.Path('/output/result.json').write_text(json.dumps(checks))
`);
    expect(result.status).toBe("completed");
    expect(
      JSON.parse(result.artifacts?.[0]?.text ?? "null") as unknown,
    ).toEqual({
      memory: true,
      hard_limit: true,
    });
    const overflow = await actual(
      "open('/output/result.txt','w').write('x' * 2097152)",
    );
    expect(overflow.status).toBe("failed");
    expect(overflow.exitCode).not.toBe(0);
    expect(
      overflow.artifacts?.find((a) => a.name === "result.txt")?.bytes,
    ).toBe(1_048_576);
  });

  it("caps wall time and logs while retaining completed candidate output", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const result = await actual(
      "import pathlib,time\npathlib.Path('/output/result.txt').write_text('partial')\ntime.sleep(10)",
      { limits: { timeoutMs: 250 } },
    );
    expect(result.status).toBe("failed");
    expect(result.reason).toBe("time_limit_exceeded");
    expect(result.artifacts?.find((a) => a.name === "result.txt")?.text).toBe(
      "partial",
    );
    const flood = await actual("import os\nwhile True: os.write(1,b'x'*65536)");
    expect(flood.status).toBe("failed");
    expect(flood.reason).toBe("log_limit_exceeded");
    expect(JSON.stringify(flood.safeLog)).not.toContain("xxxxxxxxxx");
  });

  it("cancels only the owned namespace, preserves partial output, cleans staging and leaves an unrelated process alive", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const before = new Set(
      (await readdir(tmpdir())).filter((name) =>
        name.startsWith("sestina-analysis-"),
      ),
    );
    const unrelated = spawn(
      "/usr/bin/python3",
      ["-I", "-S", "-c", "import time; time.sleep(15)"],
      { env: { PATH: "/usr/bin" }, stdio: "ignore" },
    );
    const abort = new AbortController();
    const timer = setTimeout(() => {
      abort.abort();
    }, 1000);
    try {
      const result = await actual(
        "import pathlib,time\npathlib.Path('/output/result.txt').write_text('partial-before-cancel')\ntime.sleep(10)",
        { signal: abort.signal },
      );
      expect(result.status).toBe("cancelled");
      expect(result.artifacts?.find((a) => a.name === "result.txt")?.text).toBe(
        "partial-before-cancel",
      );
      expect(unrelated.exitCode).toBeNull();
      expect(unrelated.killed).toBe(false);
      const after = (await readdir(tmpdir())).filter(
        (name) => name.startsWith("sestina-analysis-") && !before.has(name),
      );
      expect(after).toEqual([]);
    } finally {
      clearTimeout(timer);
      unrelated.kill("SIGKILL");
    }
  });

  it("executes explicit visible Notebook code while ignoring legacy outputs, and refuses hidden cells", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const cell = {
      id: "synthetic-cell",
      cell_type: "code",
      source: ["open('/output/result.txt','w').write('actually-executed')"],
      execution_count: 999,
      metadata: {} as Record<string, unknown>,
      outputs: [
        { output_type: "stream", name: "stdout", text: "forged-success" },
      ],
    };
    const notebook = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {},
      cells: [cell],
    };
    const executed = await runIsolatedAnalysis({
      text,
      format: "json",
      method,
      notebook: JSON.stringify(notebook),
    });
    expect(executed.status).toBe("completed");
    expect(executed.artifacts?.find((a) => a.name === "result.txt")?.text).toBe(
      "actually-executed",
    );
    expect(JSON.stringify(executed)).not.toContain("forged-success");
    cell.metadata = { jupyter: { source_hidden: true } };
    const hidden = await runIsolatedAnalysis({
      text,
      format: "json",
      method,
      notebook: JSON.stringify(notebook),
    });
    expect(hidden.status).not.toBe("completed");
    expect(hidden.exitCode).toBeNull();
    expect(hidden.artifacts).toEqual([]);
  });

  it("does not install missing dependencies or turn exit zero into verified statistics", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const missing = await actual(
      "import sestina_deliberately_missing_analysis_dependency",
    );
    expect(missing.status).toBe("failed");
    expect(missing.exitCode).toBe(1);
    expect(missing.artifacts).toEqual([]);
    const fabricated = await actual(
      "open('/output/statistics.json','w').write('{\"mean\":999}')",
    );
    expect(fabricated.status).toBe("completed");
    expect(fabricated.statistics).toBeNull();
  });

  it("fails closed without launching a bare Python fallback when namespace launch is denied", async () => {
    const spy = vi.spyOn(childProcess, "spawn").mockImplementation(() => {
      throw Object.assign(new Error("synthetic launch denied"), {
        code: "EACCES",
      });
    });
    syncBuiltinESMExports();
    try {
      const result = await actual(
        "open('/output/result.txt','w').write('must-not-run')",
      );
      expect(result.status).toBe("not_executed");
      expect(result.exitCode).toBeNull();
      expect(result.artifacts).toEqual([]);
      expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
      expect(
        spy.mock.calls.every((call) => call[0] === "/usr/bin/unshare"),
      ).toBe(true);
    } finally {
      spy.mockRestore();
      syncBuiltinESMExports();
    }
  });
});

describe("analysis dispatch and recorded identity", () => {
  it("checks application authority at the last execution boundary and propagates stale authority", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const boundary = new Error("synthetic_grant_revoked");
    let calls = 0;
    await expect(
      runIsolatedAnalysis({
        text,
        format: "json",
        method,
        code: "open('/output/result.txt','w').write('must-not-run')",
        beforeExecute: () => {
          calls++;
          throw boundary;
        },
      }),
    ).rejects.toBe(boundary);
    expect(calls).toBe(1);
  });
  it("records actual execution timestamps and executable, code, input and profile digests", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const result = await actual(
      "open('/output/result.txt','w').write('identity')",
    );
    const evidence = result.executionEvidence;
    expect(evidence).toBeDefined();
    if (!evidence) throw new Error("Execution evidence missing");
    for (const value of [
      evidence.codeDigest,
      evidence.inputDigest,
      evidence.runtimeExecutableDigest,
    ])
      expect(value).toMatch(/^[a-f0-9]{64}$/);
    expect(evidence.profileDigest).toBe(
      result.isolationEvidence?.profileDigest,
    );
    expect(Date.parse(evidence.endedAt)).toBeGreaterThanOrEqual(
      Date.parse(evidence.startedAt),
    );
    expect(result.environment.version).not.toBe("unverified");
  });
});

describe("untrusted execution evidence cannot rewrite launch facts", () => {
  it("does not trust forged launcher stderr to claim code was not executed", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const result = await actual(
      "import sys\nopen('/output/result.txt','w').write('ran')\nsys.stderr.write('bwrap: Operation not permitted\\n')\nsys.exit(1)",
    );
    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.artifacts?.find((a) => a.name === "result.txt")?.text).toBe(
      "ran",
    );
  });
  it("reports malformed binary candidate output as executed but failed", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const result = await actual(
      "open('/output/result.txt','wb').write(b'\\xff\\xfe')",
    );
    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(0);
    expect(result.executionEvidence).toBeDefined();
  });
});

describe("kernel CPU budget", () => {
  it("terminates CPU-bound code at an irreversible tightened kernel CPU limit", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const started = performance.now();
    const result = await actual(
      "import resource\nresource.setrlimit(resource.RLIMIT_CPU,(1,1))\nwhile True: pass",
      { limits: { timeoutMs: 4000 } },
    );
    expect(result.status).toBe("failed");
    expect(result.exitCode).not.toBe(0);
    expect(result.reason).not.toBe("time_limit_exceeded");
    expect(performance.now() - started).toBeLessThan(4000);
  });
});

describe("partial candidate retention", () => {
  it("retains validated files when later outputs exceed the total candidate budget", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    const result = await actual(
      "open('/output/statistics.json','w').write('x'*600000)\nopen('/output/result.txt','w').write('y'*600000)",
    );
    expect(result.status).toBe("failed");
    expect(result.reason).toBe("output_limit_exceeded");
    expect(result.exitCode).toBe(0);
    expect(
      result.artifacts?.map((a) => ({ name: a.name, bytes: a.bytes })),
    ).toEqual([{ name: "statistics.json", bytes: 600000 }]);
  });
});

describe("approved runtime identity fence", () => {
  it("refuses code when the executable identity differs from the prepared manifest", async () => {
    if (!(await verifiedRuntimeOrAssertClosed())) return;
    let dispatched = false;
    const result = await runIsolatedAnalysis({
      text,
      format: "json",
      method,
      code: "pass",
      expectedRuntimeIdentityDigest: "0".repeat(64),
      beforeExecute: () => {
        dispatched = true;
      },
    });
    expect(result.status).toBe("not_executed");
    expect(result.reason).toBe("isolation_runtime_changed");
    expect(result.exitCode).toBeNull();
    expect(result.artifacts).toEqual([]);
    expect(dispatched).toBe(false);
  });
});
