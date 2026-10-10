import { describe, expect, it } from "vitest";
import {
  validateWindowsPath,
  assertWindowsPath,
  executeWindows,
} from "../../packages/application/src/execution/windows-execution.js";
import {
  cp,
  mkdir,
  mkdtemp,
  rm,
  writeFile,
  readFile,
  symlink,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";

async function nativeRun(
  code: string,
  options: Partial<Parameters<typeof executeWindows>[0]> = {},
) {
  await mkdir(resolve(".tmp/windows-boundary-tests"), { recursive: true });
  const root = await mkdtemp(resolve(".tmp/windows-boundary-tests/run-"));
  try {
    await cp(resolve(".tmp/windows-execution/python"), join(root, "python"), {
      recursive: true,
    });
    return await executeWindows({
      launcherDirectory: resolve(".tmp/windows-execution"),
      root,
      executable: join(root, "python/python.exe"),
      args: ["-I", "-S", "-B", "-c", code],
      timeoutMs: 5000,
      memoryBytes: 536870912,
      cpuSeconds: 4,
      maxOutputBytes: 65536,
      ...options,
    });
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

describe("Windows execution boundary", () => {
  it("synthetic control framing accepts coalesced bounded frames but rejects an oversized frame", async () => {
    if (process.platform !== "win32") return;
    const directory = await mkdtemp(resolve(".tmp/helper-frames-"));
    try {
      for (const oversized of [false, true]) {
        const data = Buffer.alloc(512, 120), frame = JSON.stringify({ type: "data", stream: "stdout", base64: data.toString("base64") }) + "\n";
        const frames = oversized ? JSON.stringify({ type: "data", stream: "stdout", base64: "A".repeat(65537) }) + "\n" : frame.repeat(100);
        const emit = (value: unknown) => `System.Console.WriteLine(${JSON.stringify(JSON.stringify(value))});`;
        const source = join(directory, "Control.cs"), exe = join(directory, "sestina-windows-execution.exe");
        await writeFile(source, `class Control { static int Main() { ${emit({type:"ready",profile:"windows-lpac-stdio-v1"})} System.Console.ReadLine(); ${emit({type:"started"})} System.Console.Write(${JSON.stringify(frames)}); ${emit({type:"exit",exitCode:0})} return 0; } }`);
        execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), ["/nologo", `/out:${exe}`, source], { windowsHide: true });
        await writeFile(join(directory, "identity.json"), JSON.stringify({profile:"windows-lpac-stdio-v1",sha256:createHash("sha256").update(await readFile(exe)).digest("hex")}));
        const result = await nativeRun("pass", { launcherDirectory: directory });
        if (oversized) expect(result.reason).toBe("windows_launcher_frame_limit");
        else { expect(result.reason).toBeNull(); expect(result.stdout).toEqual(Buffer.alloc(51200, 120)); }
      }
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
  it("synthetic control transport rejects helper death after a reported child exit",async()=>{
    if(process.platform!=="win32") return;
    const directory=await mkdtemp(resolve(".tmp/helper-control-"));
    try {
      const emit=(frame:unknown)=>`System.Console.WriteLine(${JSON.stringify(JSON.stringify(frame))});`;
      const source=join(directory,"Control.cs"),exe=join(directory,"sestina-windows-execution.exe");
      await writeFile(source,`class Control { static int Main() { ${emit({type:"ready",profile:"windows-lpac-stdio-v1"})} System.Console.ReadLine(); ${emit({type:"started"})} ${emit({type:"exit",exitCode:0})} return 17; } }`);
      execFileSync(join(process.env.SystemRoot??"C:\\Windows","Microsoft.NET/Framework64/v4.0.30319/csc.exe"),["/nologo",`/out:${exe}`,source],{windowsHide:true});
      await writeFile(join(directory,"identity.json"),JSON.stringify({profile:"windows-lpac-stdio-v1",sha256:createHash("sha256").update(await readFile(exe)).digest("hex")}));
      const result=await nativeRun("pass",{launcherDirectory:directory});
      expect(result).toMatchObject({started:true,exitCode:0,reason:"windows_cleanup_unconfirmed"});
    }finally{await rm(directory,{recursive:true,force:true});}
  });
  it("rejects device, UNC, stream, relative and alias paths before dispatch", () => {
    for (const path of [
      "relative.exe",
      "C:relative.exe",
      "\\\\server\\share\\x",
      "\\\\?\\C:\\x",
      "C:\\x:secret",
      "C:\\x\\..\\y",
      "C:\\x.\\y",
      "C:\\NUL",
      "C:\\x\\CON.txt",
    ])
      expect(() => validateWindowsPath(path)).toThrow("windows_path_rejected");
    expect(validateWindowsPath("C:\\owned task\\input.json")).toBe(
      "C:\\owned task\\input.json",
    );
  });
  it("actually starts an approved process", async () => {
    if (process.platform !== "win32") return;
    await mkdir(resolve(".tmp/windows-boundary-tests"), { recursive: true });
    const root = await mkdtemp(resolve(".tmp/windows-boundary-tests/run-"));
    try {
      await cp(resolve(".tmp/windows-execution/python"), join(root, "python"), {
        recursive: true,
      });
      const executable = join(root, "python", "python.exe");
      const result = await executeWindows({
        launcherDirectory: resolve(".tmp/windows-execution"),
        root,
        executable,
        args: [
          "-I",
          "-S",
          "-B",
          "-c",
          "import sys;sys.stdout.write('owned-process')",
        ],
        timeoutMs: 5000,
        memoryBytes: 536870912,
        cpuSeconds: 4,
        maxOutputBytes: 65536,
      });
      expect(
        result,
        JSON.stringify({
          ...result,
          stdout: result.stdout.toString(),
          stderr: result.stderr.toString(),
        }),
      ).toMatchObject({ started: true, exitCode: 0, reason: null });
      expect(result.stdout.toString()).toBe("owned-process");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("blocks outside reads and writes, inherited secrets and junction paths", async () => {
    if (process.platform !== "win32") return;
    const area = await mkdtemp(resolve(".tmp/outside-canary-"));
    const canary = join(area, "secret.txt"),
      linked = join(area, "linked");
    const previous = process.env.SESTINA_CANARY_SECRET;
    try {
      await writeFile(canary, "synthetic-only");
      process.env.SESTINA_CANARY_SECRET = "must-not-inherit";
      const code = `import os,json\np=${JSON.stringify(canary)}\nc={'secret_absent':'SESTINA_CANARY_SECRET' not in os.environ}\nfor mode in ['r','w']:\n try:\n  open(p,mode);c[mode]=False\n except PermissionError:c[mode]=True\nprint(json.dumps(c))`;
      const result = await nativeRun(code);
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout.toString())).toEqual({
        secret_absent: true,
        r: true,
        w: true,
      });
      expect(await readFile(canary, "utf8")).toBe("synthetic-only");
      await symlink(
        resolve(".tmp/windows-execution/python"),
        linked,
        "junction",
      );
      await expect(
        assertWindowsPath(join(linked, "python.exe")),
      ).rejects.toThrow("windows_reparse_point_rejected");
    } finally {
      if (previous === undefined) delete process.env.SESTINA_CANARY_SECRET;
      else process.env.SESTINA_CANARY_SECRET = previous;
      await rm(area, { recursive: true, force: true });
    }
  });
  it("rechecks revoked authority before resuming approved code", async () => {
    if (process.platform !== "win32") return;
    const revoked = new Error("grant_revoked");
    await expect(
      nativeRun("print('must-not-run')", {
        beforeExecute: () => {
          throw revoked;
        },
      }),
    ).rejects.toBe(revoked);
  });
  it("enforces output, CPU, memory and wall-time limits in the real process", async () => {
    if (process.platform !== "win32") return;
    const output = await nativeRun(
      "import sys\nwhile True:sys.stdout.write('x'*8192);sys.stdout.flush()",
      { maxOutputBytes: 1024 },
    );
    expect(output).toMatchObject({
      started: true,
      reason: "output_limit_exceeded",
    });
    expect(output.stdout.length).toBeLessThanOrEqual(1024);
    const time = await nativeRun("import time;time.sleep(30)", {
      timeoutMs: 100,
    });
    expect(time).toMatchObject({
      started: true,
      reason: "time_limit_exceeded",
    });
    const cpu = await nativeRun("while True:pass", {
      cpuSeconds: 1,
      // Windows periodically samples Job CPU time. Keep this observation
      // window separate from the independently asserted 100 ms wall limit.
      timeoutMs: 20000,
    });
    expect(cpu.started).toBe(true);
    expect(cpu.exitCode).not.toBe(0);
    expect(cpu.reason, JSON.stringify({ ...cpu, stdout: cpu.stdout.toString(), stderr: cpu.stderr.toString() })).not.toBe("time_limit_exceeded");
    const memory = await nativeRun(
      "try:\n x=bytearray(256*1024*1024)\n print('unbounded')\nexcept MemoryError:print('memory-denied')",
      { memoryBytes: 67108864 },
    );
    expect(memory.exitCode).toBe(0);
    expect(memory.stdout.toString().trim()).toBe("memory-denied");
  });
  it("cancels only its owned task and leaves an unrelated process running", async () => {
    if (process.platform !== "win32") return;
    const sibling = spawn(
      process.execPath,
      ["-e", "setTimeout(()=>{},30000)"],
      { windowsHide: true, stdio: "ignore" },
    );
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await nativeRun("import time;time.sleep(30)", {
        signal: controller.signal,
        beforeExecute: () => {
          timer = setTimeout(() => controller.abort(), 100);
        },
      });
      expect(result).toMatchObject({
        started: true,
        cancelled: true,
        reason: "cancelled",
      });
      expect(sibling.exitCode).toBeNull();
      expect(() => process.kill(sibling.pid!, 0)).not.toThrow();
    } finally {
      clearTimeout(timer);
      const closed = once(sibling, "close");
      sibling.kill();
      await closed;
    }
  });
});
