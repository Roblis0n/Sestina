import { _electron } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { constants } from "node:fs";
import { copyFile, cp, mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Real saved format-54 main, a copy of the local synthetic format-56 project,
// and the standard sandboxed Electron runtime. This is not a format-55 writer.
const root = resolve(import.meta.dirname, "../..");
const area = join(root, ".tmp/agent-cycle/author-matrix-20261030");
const original = join(area, "合成作者证据矩阵项目");
const copy = join(area, "旧写入器56验证副本");
const originalDb = join(original, ".sestina/state.sqlite"), copyDb = join(copy, ".sestina/state.sqlite");
const savedMain = join(root, ".tmp/agent-cycle/literature-register-55/format54-main.cjs");
const temporaryMain = join(root, "apps/desktop/dist/format54-author-writer-probe.cjs");
const executable = join(root, "apps/desktop/node_modules/electron/dist/electron.exe");
const profile = join(area, "old-writer-profile"), output = join(area, "old-writer-format54-evidence.json");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const report = { passed: false, original, copy, pids: [], errors: [], format56: false };
let app, handle, createdTemporaryMain = false, createdProfile = false;
try {
  const copyExists = await stat(copy).then(() => true, () => false);
  if (copyExists) {
    assert.ok(process.argv.includes("--reuse-copy"), "preserve any existing verification copy");
    const previous = JSON.parse(await readFile(output, "utf8"));
    assert.equal(previous.copy, copy); assert.equal(previous.after, previous.before);
    report.previousFailure = previous.failure;
  }
  assert.ok(!await stat(profile).then(() => true, () => false), "preserve any existing profile");
  const beforeOriginal = hash(await readFile(originalDb)); report.originalBefore = beforeOriginal;
  if (!copyExists) await cp(original, copy, { recursive: true, errorOnExist: true, force: false });
  const db = new DatabaseSync(copyDb, { readOnly: true });
  try { report.schema = db.prepare("SELECT MAX(version) AS version FROM migrations WHERE status='completed'").get().version; }
  finally { db.close(); }
  assert.equal(report.schema, 56); report.format56 = true;
  report.before = hash(await readFile(copyDb)); assert.equal(report.before, beforeOriginal);
  report.mainSha256 = hash(await readFile(savedMain));
  assert.equal(report.mainSha256, "80e7d599dce6994d87c0ff9c5612dc62a56d6537934c48d80c323b086c3cd2bf");
  await copyFile(savedMain, temporaryMain, constants.COPYFILE_EXCL);
  createdTemporaryMain = true;
  await mkdir(profile, { recursive: false });
  createdProfile = true;
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: executable, chromiumSandbox: true, args: [temporaryMain, `--user-data-dir=${profile}`], env });
  handle = app.process(); report.pid = handle.pid; report.startedAt = new Date().toISOString();
  const page = await app.firstWindow(); page.setDefaultTimeout(30000);
  page.on("pageerror", error => report.errors.push(error.message));
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  report.runtime = await app.evaluate(({ app: instance }) => ({ electron: process.versions.electron, appPath: instance.getAppPath(), execPath: process.execPath }));
  report.pids = await app.evaluate(({ app: instance }) => instance.getAppMetrics().map(({ pid, creationTime, type }) => ({ pid, creationTime, type })));
  const chinese = page.getByRole("button", { name: "中文", exact: true });
  if (await chinese.isVisible()) await chinese.click();
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, copy);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  report.reply = await page.evaluate(path => window.sestinaDesktop.methods.open({ projectPath: path, readOnly: false }), copy);
  assert.equal(report.reply?.ok, false); assert.equal(report.reply?.error?.code, "future_schema");
  report.rejected = true;
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString("base64"));
  await writeFile(join(area, "old-writer-format54-rejected.png"), Buffer.from(png, "base64"));
} catch (error) { report.failure = error.stack ?? String(error); process.exitCode = 1; }
finally {
  if (app) {
    await app.evaluate(({ app: instance }) => instance.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    if (handle && handle.exitCode === null && handle.signalCode === null) await Promise.race([once(handle, "close"), new Promise(done => setTimeout(done, 7000))]);
    report.exitCode = handle?.exitCode; report.signalCode = handle?.signalCode;
    const remaining = report.pids.filter(({ pid }) => { try { process.kill(pid, 0); return true; } catch { return false; } });
    report.remaining = remaining;
    if (remaining.length || (handle && handle.exitCode === null && handle.signalCode === null)) { report.cleanupError = "task_process_still_running"; process.exitCode = 1; }
  }
  if (await stat(copyDb).then(() => true, () => false)) report.after = hash(await readFile(copyDb));
  report.originalAfter = hash(await readFile(originalDb));
  if (report.before && report.after !== report.before || report.originalBefore && report.originalAfter !== report.originalBefore) { report.failure ??= "database_hash_changed"; process.exitCode = 1; }
  if (createdTemporaryMain) await rm(temporaryMain, { force: false });
  if (createdProfile && !report.cleanupError && await stat(profile).then(() => true, () => false)) {
    const resolvedArea = await realpath(area), resolvedProfile = await realpath(profile);
    if (!resolvedProfile.startsWith(resolvedArea + sep) || resolvedProfile !== join(resolvedArea, "old-writer-profile")) throw Error("unsafe_profile_cleanup");
    await rm(resolvedProfile, { recursive: true, force: false }); report.profileRemoved = true;
  }
  report.passed = Boolean(report.rejected && report.format56 && !report.failure && !report.cleanupError && report.before === report.after && report.originalBefore === report.originalAfter && !report.errors.length);
  await writeFile(output, JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
  process.stdout.write(`${report.passed ? "passed" : "failed"}: ${output}\n`);
}
