import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, rm, readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import { AGENT_SCHEMA_VERSION } from "@sestina/storage";

const execFileAsync = promisify(execFile);
const children: ChildProcessWithoutNullStreams[] = [];
const projectRoots: string[] = [];

afterEach(async () => {
  while (children.length > 0) {
    const child = children.pop();
    if (!child) continue;
    if (child.exitCode !== null) continue;
    child.kill();
    await Promise.race([
      once(child, "exit"),
      new Promise<void>((resolveWait) => setTimeout(resolveWait, 2_000)),
    ]);
  }
  while (projectRoots.length > 0) {
    const root = projectRoots.pop();
    if (root) await rm(root, { recursive: true, force: true });
  }
});

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("No TCP address was assigned.");
  await new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => {
      if (error) rejectClose(error);
      else resolveClose();
    });
  });
  return address.port;
}

async function waitForOrigin(child: ChildProcessWithoutNullStreams): Promise<string> {
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => { stderr += chunk; });

  return await new Promise<string>((resolveOrigin, rejectOrigin) => {
    const timeout = setTimeout(() => {
      rejectOrigin(new Error(`Production entry did not start. stderr: ${stderr}`));
    }, 10_000);
    const finish = (callback: () => void): void => {
      clearTimeout(timeout);
      child.stdout.removeAllListeners("data");
      child.removeAllListeners("exit");
      callback();
    };
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      const origin = /Sestina Research Room: (http:\/\/127\.0\.0\.1:\d+)/u.exec(stdout)?.[1];
      if (origin) finish(() => { resolveOrigin(origin); });
    });
    child.once("exit", (code) => {
      finish(() => {
        rejectOrigin(new Error(`Production entry exited with ${String(code)}. stderr: ${stderr}`));
      });
    });
  });
}

function syntheticPdf(): Uint8Array {
  const contents = "BT /F1 12 Tf 20 700 Td (Synthetic production evidence) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${contents.length} >>\nstream\n${contents}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => String(offset).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

describe("Research Room production entry", () => {
  it("boots the built App Shell without a development server or undeclared workspace package", async () => {
    const repositoryRoot = resolve(import.meta.dirname, "../../..");
    await execFileAsync(process.execPath, [join(repositoryRoot, "scripts", "build-research-room.mjs")], {
      cwd: repositoryRoot,
      timeout: 30_000,
      windowsHide: true,
    });

    const testHome = await mkdtemp(join(tmpdir(), "sestina-production-home-"));
    projectRoots.push(testHome);
    // Run a copy outside the workspace so Node cannot accidentally satisfy a
    // missing runtime dependency through the development installation.
    const dist = join(testHome, "dist");
    await cp(join(repositoryRoot, "apps", "research-room", "dist"), dist, { recursive: true });
    const canvasPath = join(dist, "node_modules", "@napi-rs", "canvas");
    const canvas = await execFileAsync(process.execPath, ["-e", `
      const { createCanvas } = require(process.argv[1]);
      const image = createCanvas(2, 2);
      image.getContext("2d").fillRect(0, 0, 2, 2);
      if (image.toBuffer("image/png").length === 0) process.exit(1);
    `, canvasPath], { cwd: testHome, env: { ...process.env, NODE_PATH: "" }, windowsHide: true });
    expect(canvas.stderr).toBe("");
    const workerPath = join(dist, "material-parser-worker.cjs");
    const worker = new Worker(workerPath, { workerData: {
      name: "synthetic.pdf", bytes: syntheticPdf(), nativeRequireBase: workerPath,
      standardFontDataUrl: join(dist, "standard_fonts") + "/",
    } });
    try {
      const [reply] = await once(worker, "message") as [{ ok: boolean; result?: { text: string; fragments: { locator: { kind: string; filePage: number; start: number; end: number } }[] } }];
      expect(reply.ok).toBe(true);
      expect(reply.result?.text).toContain("Synthetic production evidence");
      expect(reply.result?.fragments).toHaveLength(1);
      expect(reply.result?.fragments[0]?.locator).toMatchObject({ kind: "pdf", filePage: 1, start: 0 });
      expect(reply.result?.fragments[0]?.locator.end).toBeGreaterThan(0);
    } finally {
      await worker.terminate();
    }
    const port = await availablePort();
    const child = spawn(process.execPath, [
      join(dist, "main.js"),
      "--port",
      String(port),
    ], {
      cwd: testHome,
      env: { ...process.env, NODE_PATH: "", HOME: testHome, USERPROFILE: testHome, XDG_CONFIG_HOME: join(testHome, "config"), LOCALAPPDATA: join(testHome, "local") },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    children.push(child);

    const origin = await waitForOrigin(child);
    expect(origin).toBe(`http://127.0.0.1:${String(port)}`);
    const appShell = await fetch(origin);
    expect(appShell.status).toBe(200);
    expect(await appShell.text()).toContain("/assets/");
    const status = await fetch(`${origin}/api/status`);
    expect(status.status).toBe(200);
    const statusBody = await status.json() as {
      readonly value: { readonly languagePreference: "zh-CN" | "en" | null; readonly sessionToken: string };
    };
    expect(statusBody).toMatchObject({
      ok: true,
      value: { localOnly: true, telemetry: false },
    });

    const mutationHeaders = {
      "content-type": "application/json",
      "x-sestina-session": statusBody.value.sessionToken,
    };
    if (statusBody.value.languagePreference === null) {
      const language = await fetch(`${origin}/api/preferences/language`, {
        method: "POST",
        headers: mutationHeaders,
        body: JSON.stringify({ language: "en" }),
      });
      expect(language.status).toBe(200);
    }

    const projectRoot = await mkdtemp(join(tmpdir(), "sestina-production-entry-"));
    projectRoots.push(projectRoot);
    const opened = await fetch(`${origin}/api/project/open`, {
      method: "POST",
      headers: mutationHeaders,
      body: JSON.stringify({ projectPath: projectRoot, initializeIfNeeded: true }),
    });
    expect(opened.status).toBe(410);
    await expect(opened.json()).resolves.toMatchObject({
      ok: false,
      error: { code: "legacy_write_disabled" },
    });
    expect(await readdir(projectRoot)).toEqual([]);

    const activated = await fetch(`${origin}/api/project/brief`, {
      method: "POST",
      headers: mutationHeaders,
      body: JSON.stringify({ projectQuestion: "Can the production App persist local research state?", currentTask: "Verify production state access." }),
    });
    expect(activated.status).toBe(410);
    await expect(activated.json()).resolves.toMatchObject({
      ok: false,
      error: { code: "legacy_write_disabled" },
    });
    expect(await readdir(projectRoot)).toEqual([]);
    const created = await fetch(`${origin}/api/kernel/create`, {
      method: "POST", headers: mutationHeaders,
      body: JSON.stringify({ projectPath: projectRoot, title: "Explicit Kernel project", confirmed: true }),
    });
    expect(created.status).toBe(200);
    const createdBody = await created.json() as { ok: boolean; value: { projectId: string; sessionGeneration: number; schema: number } };
    expect(createdBody).toMatchObject({
      ok: true,
      value: { schema: AGENT_SCHEMA_VERSION, mode: "persistent_review", automaticSend: false },
    });
    const intake = await fetch(`${origin}/api/kernel/reviews`, {
      method: "POST", headers: mutationHeaders,
      body: JSON.stringify({
        action: "intake_material", projectId: createdBody.value.projectId,
        sessionGeneration: createdBody.value.sessionGeneration,
        input: { requestId: "production-worker-test", mode: "text", name: "synthetic.txt", text: "Isolated production worker evidence" },
      }),
    });
    expect(intake.status).toBe(200);
    expect(await intake.json()).toMatchObject({ ok: true, value: { material: { name: "synthetic.txt", availability: "parsed" } } });
  }, 30_000);
});
