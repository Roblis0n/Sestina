import { projectSection, ensureTaskWorkflow, ensureMaterialMode, openPreferences, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect as baseExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// Built desktop, local synthetic project and user-visible mutations only.
const expect = baseExpect.configure({ timeout: 60000 });
const root = resolve(import.meta.dirname, "../..");
const area = resolve(process.argv.find((arg) => arg.startsWith("--area="))?.slice(7) ?? join(root, ".tmp/agent-cycle/literature-register-20261030"));
const executable = resolve(process.argv.find((arg) => arg.startsWith("--electron="))?.slice(11) ?? join(root, "apps/desktop/node_modules/electron/dist/electron.exe"));
const project = join(area, "合成文献清单研究项目"), profile = join(area, "profile"), output = join(area, "交付样例"), reportPath = join(area, "report.json");
await mkdir(project, { recursive: true }); await mkdir(output, { recursive: true });
const resume = process.argv.includes("--resume");
const report = resume ? JSON.parse(await readFile(reportPath, "utf8")) : { project, output, passed: false, stage: "new", screenshots: [], appearance: [], errors: [], externalRequests: [], pids: [], receipts: [] };
if (report.failure) { (report.previousFailures ??= []).push({ stage: report.stage, failure: report.failure }); delete report.failure; }
const build = { main: createHash("sha256").update(await readFile(join(root, "apps/desktop/dist/main.cjs"))).digest("hex"), renderer: createHash("sha256").update(await readFile(join(root, "apps/desktop/dist/client/index.html"))).digest("hex") };
if (report.build && (report.build.main !== build.main || report.build.renderer !== build.renderer)) { (report.previousBuilds ??= []).push({ build: report.build, appearance: report.appearance, screenshots: report.screenshots }); report.appearance = []; report.screenshots = []; }
report.build = build;
const finalOutput = join(output, `${build.renderer.slice(0, 8)}-${Date.now()}`); await mkdir(finalOutput, { recursive: true }); report.finalOutput = finalOutput;
const checkpoint = async (stage) => { report.stage = stage; await writeFile(reportPath, JSON.stringify(report, null, 2)); process.stdout.write(`${stage}\n`); };
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
let app, page, processHandle;
const click = async (scope, name) => { const button = scope.getByRole("button", { name, exact: true }); await expect(button).toHaveCount(1, { timeout: 5000 }); await button.scrollIntoViewIfNeeded(); await expect(button).toBeEnabled(); await button.click({ noWaitAfter: true }); };
const read = async (action, input) => {
  const allowed = ["materials", "material_source", "workflow_register_read", "workflow_register_sources", "agent_list", "read"];
  assert.ok(allowed.includes(action), `read-only action ${action}`);
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await page.evaluate(async ({ action, input }) => { const session = (await window.sestinaDesktop.methods.kernelStatus()).value; return window.sestinaDesktop.commands[action]({ action, projectId: session.projectId, sessionGeneration: session.sessionGeneration, ...(action === "read" ? { reviewId: input } : input ? { input } : {}) }); }, { action, input });
    if (result.ok) return result.value;
    if (result.error.code !== "confirmation_in_progress") throw Error(JSON.stringify(result.error));
    await new Promise((done) => setTimeout(done, 100));
  }
  throw Error("confirmation_did_not_settle");
};
const shot = async (name, target = page) => {
  await target.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const png = await app.evaluate(async ({ BrowserWindow }, url) => (await BrowserWindow.getAllWindows().find((win) => win.webContents.getURL() === url).capturePage()).toPNG().toString("base64"), target.url());
  const path = join(area, `${name}-${report.build.renderer.slice(0, 8)}.png`); await writeFile(path, Buffer.from(png, "base64")); report.screenshots.push(path);
};
const trusted = async (trigger, expected, name) => {
  const next = app.waitForEvent("window", { timeout: 60000 }); await trigger(); const modal = await next; await modal.waitForURL(/trusted-preview\.html$/u);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  if (expected) await expect(modal.locator("pre")).toContainText(expected);
  if (name) await shot(name, modal);
  await modal.locator("#confirm").click({ noWaitAfter: true }); await expect.poll(() => modal.isClosed()).toBe(true);
};
const launch = async (create) => {
  if (!await stat(executable).then((item) => item.isFile(), () => false)) throw Error(`electron_runtime_missing:${executable}`);
  app = await _electron.launch({ chromiumSandbox: true, executablePath: executable, args: [join(root, "apps/desktop/dist/main.cjs"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"], env });
  processHandle = app.process(); report.pids.push({ pid: processHandle.pid, startedAt: new Date().toISOString(), profile });
  processHandle.stderr?.on("data", (chunk) => { report.stderr = ((report.stderr ?? "") + String(chunk)).slice(-20000); });
  processHandle.stdout?.on("data", (chunk) => { report.stdout = ((report.stdout ?? "") + String(chunk)).slice(-20000); });
  page = await app.firstWindow(); page.setDefaultTimeout(60000);
  page.on("pageerror", (error) => report.errors.push(error.message));
  page.on("request", (request) => { if (/^https?:/iu.test(request.url()) && !["localhost", "127.0.0.1", "sestina.local", "::1"].includes(new URL(request.url()).hostname)) report.externalRequests.push(request.url()); });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop)); await switchLanguage(page, "zh-CN");
  report.pids.push(...(await app.evaluate(({ app: instance }) => instance.getAppMetrics())).map(({ pid, creationTime, type }) => ({ pid, creationTime, type, profile })));
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.restore(); win.setContentSize(1440, 1000); win.focus(); });
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await click(page, "选择文件夹");
  if (create) { await page.getByText("在此文件夹创建项目", { exact: true }).click(); await page.getByLabel("项目名称", { exact: true }).fill("合成文献清单研究项目"); await page.getByRole("checkbox").check(); await click(page, "创建项目"); }
  else await click(page, "打开项目");
  await expect((await projectSection(page, "研究任务"))).toBeVisible({ timeout: 120000 });
  await expect.poll(async () => { try { await read("agent_list"); return true; } catch { return false; } }).toBe(true);
};
const shutdown = async () => {
  if (!app) return; const handle = processHandle, current = app; app = undefined;
  const metrics = await current.evaluate(({ app: instance }) => instance.getAppMetrics()).catch(() => []); report.pids.push(...metrics.map(({ pid, creationTime, type }) => ({ pid, creationTime, type, profile })));
  await current.evaluate(({ app: instance }) => instance.exit(0)).catch(() => {}); await current.close().catch(() => {});
  if (handle.exitCode === null && handle.signalCode === null) await Promise.race([once(handle, "close"), new Promise((done) => setTimeout(done, 7000))]);
  if (handle.exitCode === null && handle.signalCode === null) handle.kill();
  if (handle.exitCode === null && handle.signalCode === null) await Promise.race([once(handle, "close"), new Promise((done) => setTimeout(done, 5000))]);
  assert.ok(handle.exitCode !== null || handle.signalCode !== null, "task Electron must exit");
  await new Promise((done) => setTimeout(done, 1000));
  const remaining = metrics.filter(({ pid }) => { try { process.kill(pid, 0); return true; } catch { return false; } });
  (report.shutdowns ??= []).push({ pid: handle.pid, exitCode: handle.exitCode, signalCode: handle.signalCode, metrics, remaining });
};
const approveReview = async (name) => {
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u); const id = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  await trusted(() => click(page, "确认并保存"), "register_material", name);
  await expect.poll(async () => (await read("read", id)).review.terminalOutcome?.receiptId).toBeTruthy();
  report.receipts.push(id);
};
const addMaterial = async (name, text) => {
  await (await projectSection(page, "材料与来源")).click(); await ensureMaterialMode(page, "text"); await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill(name); await page.getByLabel("内容", { exact: true }).fill(text); await click(page, "保存候选");
  const row = page.locator(".kernel-review-list li").filter({ hasText: name }).last(); await click(row, "准备采纳审议"); await approveReview(`adopt-${report.receipts.length}`);
  const artifact = (await read("materials")).artifacts.find((item) => item.title === name); assert.ok(artifact?.activeRevisionId); return { artifactId: artifact.id, revisionId: artifact.activeRevisionId, name };
};
const taskPanel = () => page.locator("#research-workflow-inputs");
const register = () => page.locator(".literature-register");
const goRegister = async () => { await (await projectSection(page, "研究任务")).click(); await ensureTaskWorkflow(page, "research"); const outer = taskPanel(); if (!await outer.evaluate((node) => node.open)) await outer.locator(":scope > summary").click(); const panel = register(); if (!await panel.evaluate((node) => node.open)) await panel.locator(":scope > summary").click(); await expect(panel.getByText("总条目", { exact: false }).first()).toBeVisible(); return panel; };
const goBibliography = async () => { await (await projectSection(page, "研究任务")).click(); await ensureTaskWorkflow(page, "research"); const outer = taskPanel(); if (!await outer.evaluate((node) => node.open)) await outer.locator(":scope > summary").click(); const panel = page.getByText("文献格式交换与元数据核对", { exact: true }).locator(".."); if (!await panel.evaluate((node) => node.open)) await panel.locator(":scope > summary").click(); return panel; };
const entries = (changed = false) => [
  { id: "only-meta", type: "article-journal", title: "仅有元数据的记录", author: [{ family: "Lin" }], DOI: "10.1234/meta" },
  { id: "abstract", type: "article-journal", title: "只有摘要的记录", author: [{ literal: "合成摘要作者" }], DOI: "10.1234/abstract" },
  { id: "full", type: "article-journal", title: changed ? "提供正文的记录修订版" : "提供正文的记录", author: [{ family: "Zhang" }], issued: { "date-parts": [[2024]] }, DOI: "10.1234/full", version: changed ? "corrected" : "published" },
  { id: "version", type: "article-journal", title: "提供正文的记录", author: [{ family: "Zhang" }], DOI: "10.1234/full", version: "preprint" },
  { id: "excluded", type: "report", title: "人工排除的记录", DOI: "10.1234/excluded" },
];
const importBibliography = async (changed = false, target = "") => {
  const panel = await goBibliography(), records = entries(changed); if (!changed) records.push(records[2]);
  await panel.getByLabel("交换格式", { exact: true }).selectOption("csl-json"); await panel.getByLabel("原始条目", { exact: true }).fill(JSON.stringify(records)); await click(panel, "保存书目候选并检查冲突");
  await expect(panel).toContainText("冲突与不同版本关系");
  const candidate = (await read("materials")).candidates.filter((item) => item.material.name === "书目记录.json").at(-1); assert.ok(candidate);
  await (await projectSection(page, "材料与来源")).click();
  if (target) await page.getByRole("combobox", { name: /^采纳方式/u }).selectOption(target);
  const listed = (await read("materials")).candidates, index = listed.findIndex((item) => item.id === candidate.id); assert.ok(index >= 0);
  await click(page.locator(".kernel-review-list li").nth(index), "准备采纳审议");
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u); const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  await trusted(() => click(page, "确认并保存"), target ? "append_revision" : "register_material", changed ? "bibliography-update-confirm" : "bibliography-confirm");
  await expect.poll(async () => (await read("read", reviewId)).review.terminalOutcome?.receiptId).toBeTruthy();
  const artifact = (await read("materials")).artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.candidateId === candidate.id)); assert.ok(artifact?.activeRevisionId); return { artifactId: artifact.id, revisionId: artifact.activeRevisionId };
};
const view = () => read("workflow_register_read", { offset: 0, limit: 20 });
const confirmPending = async (operation) => { const pending = register().getByRole("region", { name: "待确认预览" }); await expect(pending).toBeVisible(); await trusted(() => click(pending, "继续可信确认"), operation); await expect(pending).toHaveCount(0); };
const rowFor = (id) => register().locator("article.kernel-review-item").filter({ has: page.getByText(new RegExp(`^(条目|Entry): ${id} ·`, "u")) });
const field = async (scope, name) => { const control = scope.getByLabel(name, { exact: true }); await expect(control).toHaveCount(1, { timeout: 5000 }); return control; };
const decide = async (id, choice, reason) => { const current = (await view()).entries.find((item) => item.id === id); if (current?.decision?.decision === choice && current.decision.reason === reason && !current.needsReview) return; const row = rowFor(id); await (await field(row, "决定")).selectOption(choice); await (await field(row, "依据范围")).selectOption("metadata"); await (await field(row, "决定理由")).fill(reason); await click(row, "预览决定"); await confirmPending("decide"); await checkpoint(`decision-${choice}`); };
const link = async (id, material, part) => { const current = (await view()).entries.find((item) => item.id === id); if (current?.links.some((item) => item.artifactId === material.artifactId && item.revisionId === material.revisionId && item.part === part && item.state === "current")) return; const row = rowFor(id); await (await field(row, "材料及确切版本")).selectOption(`${material.artifactId}|${material.revisionId}`); await (await field(row, "实际提供部分")).selectOption(part); await (await field(row, "该部分的提供完整性")).selectOption("complete"); await (await field(row, "确认关联的理由")).fill("合成验收：人工核对所选条目与实际材料版本。"); await click(row, "预览关联"); await confirmPending("link"); await checkpoint(`linked-${part}`); };
const appearance = async (name, target) => {
  for (const en of [false, true]) for (const [theme, zh, english] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) for (const width of [1100, 1440]) for (const size of [100, 200]) {
    if (report.appearance.some((item) => item.name === name && item.en === en && item.theme === theme && item.width === width && item.size === size)) continue;
    await switchLanguage(page, en ? "en" : "zh-CN"); await openPreferences(page); await page.getByRole("radio", { name: en ? english : zh, exact: true }).check(); await click(page, en ? "Apply appearance" : "应用外观");
    await app.evaluate(({ BrowserWindow }, n) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(n, 980); }, width); await page.evaluate((percent) => { document.documentElement.style.fontSize = `${percent}%`; }, size);
    await expect(target).toBeVisible(); await target.scrollIntoViewIfNeeded(); const focus = target.locator('input,button,select,textarea,[tabindex="0"]').first(); await focus.focus(); await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");
    const measured = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, focused: document.activeElement !== document.body }));
    assert.ok(measured.scrollWidth <= measured.clientWidth + 2 && measured.focused, `layout_or_focus:${name}:${en}:${theme}:${width}:${size}`); await shot(`${name}-${en ? "en" : "zh"}-${theme}-${width}-${size}`); report.appearance.push({ name, en, theme, width, size, ...measured });
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; }); await switchLanguage(page, "zh-CN");
};
try {
  const exists = await stat(join(project, ".sestina/state.sqlite")).then(() => true, () => false); if (exists && !resume) throw Error("existing_synthetic_project_preserved_use_resume"); if (!exists && resume) throw Error("resume_project_missing");
  await launch(!exists); await checkpoint(exists ? "project-resumed" : "project-created");
  const existingMaterials = (await read("materials")).artifacts;
  const knownMaterial = (name) => { const artifact = existingMaterials.find((item) => item.title === name); return artifact?.activeRevisionId ? { artifactId: artifact.id, revisionId: artifact.activeRevisionId, name } : null; };
  const abstract = knownMaterial("合成摘要.txt") ?? await addMaterial("合成摘要.txt", "合成摘要：仅给出摘要，未提供正文与方法。\n"), full = knownMaterial("合成正文.txt") ?? await addMaterial("合成正文.txt", "合成正文：此文件仅用于检验材料关系，不是实际研究结论。\n"), appendix = knownMaterial("合成附录.txt") ?? await addMaterial("合成附录.txt", "合成附录：与正文分开的补充部分。\n");
  const knownBib = existingMaterials.find((item) => item.title === "书目记录.json"); const v1 = knownBib ? { artifactId: knownBib.id, revisionId: knownBib.revisions[0].id } : await importBibliography(); await goRegister();
  let data = await view(); if (!data.total) { await register().getByLabel(new RegExp(v1.revisionId, "u")).check(); await click(register(), "预览加入与变化"); await confirmPending("sync"); }
  data = await view(); if (!data.rules) { await register().getByLabel("研究问题", { exact: true }).fill("合成研究问题：哪些条目与有限材料可用于后续证据提取？"); await register().getByLabel("适用规则", { exact: true }).fill("只以实际提供范围为依据；不把元数据、摘要及正文混同。"); await click(register(), "预览规则版本"); await confirmPending("rules"); }
  data = await view(); assert.ok([5, 6].includes(data.total)); const id = (key) => data.entries.find((row) => row.entry?.citekey === key && (key !== "full" || row.entry.version === "published"))?.id; assert.ok(id("only-meta") && id("abstract") && id("full") && id("version") && id("excluded"));
  const firstRow = rowFor(id("full")); report.entryAria = await firstRow.ariaSnapshot();
  for (const name of ["决定", "依据范围", "决定理由", "材料及确切版本", "实际提供部分", "该部分的提供完整性", "确认关联的理由"]) await field(firstRow, name);
  await field(register(), "研究问题"); await field(register(), "适用规则"); await field(register(), "提取目标"); await field(register(), "书目交换格式");
  await decide(id("only-meta"), "include", "题名与元数据满足初筛，尚缺原文。"); await decide(id("abstract"), "include", "题名与元数据满足初筛，继续核对摘要。"); if (data.total === 5) await decide(id("full"), "include", "题名与元数据满足初筛，继续核对正文。"); await decide(id("excluded"), "exclude", `与合成筛选规则不符。${"长理由用于检查换行和可读性。".repeat(25)}`);
  await link(id("abstract"), abstract, "abstract"); if (data.total === 5) { await link(id("full"), full, "full_text"); await link(id("full"), appendix, "appendix"); }
  data = await view(); assert.equal(data.entries.find((row) => row.id === id("only-meta")).materialStatus, "not_provided"); assert.ok(data.entries.find((row) => row.id === id("full")).links.every((item) => item.readState === "unread"));
  await checkpoint("initial-screening-and-links");
  if (data.total === 5) { const latest = (await read("materials")).artifacts.find((item) => item.id === v1.artifactId); const v2 = latest?.revisions.length > 1 ? { artifactId: latest.id, revisionId: latest.activeRevisionId } : await importBibliography(true, v1.artifactId); await goRegister(); await register().getByLabel(new RegExp(v2.revisionId, "u")).check(); await click(register(), "预览加入与变化"); await confirmPending("sync"); }
  data = await view(); assert.equal(data.total, 6); const oldFull = data.entries.find((row) => row.entry?.citekey === "full" && row.entry.version === "published"), newFull = data.entries.find((row) => row.entry?.citekey === "full" && row.entry.version === "corrected"), abstractRow = data.entries.find((row) => row.entry?.citekey === "abstract"), meta = data.entries.find((row) => row.entry?.citekey === "only-meta"), excluded = data.entries.find((row) => row.entry?.citekey === "excluded");
  assert.ok(oldFull?.needsReview && newFull && !abstractRow?.needsReview && !meta?.needsReview && !excluded?.needsReview, "only the changed old record needs review");
  await decide(newFull.id, "include", "核对修订条目后重新纳入。"); await link(newFull.id, full, "full_text"); await link(newFull.id, appendix, "appendix");
  for (const entry of [meta, abstractRow, newFull]) await rowFor(entry.id).getByRole("checkbox").check();
  data = await view(); if (!data.preparations.some((item) => item.state === "current")) { await register().getByLabel("提取目标", { exact: true }).fill("仅为选定实际材料预备可追溯的证据矩阵，不产生研究发现。"); await click(register(), "预览并保存准备"); await expect(register().getByRole("region", { name: "待确认预览" })).toContainText("尚未提供材料"); await confirmPending("prepare"); }
  data = await view(); const preparation = data.preparations.at(-1); assert.equal(preparation.materials.length, 3); assert.equal(preparation.relations.length, 3); assert.equal(preparation.missing.length, 2); assert.equal(preparation.state, "current"); assert.equal((await read("agent_list")).length, 0);
  await checkpoint("matrix-preparation-saved");
  await click(register(), "接续矩阵任务准备"); const literature = page.locator(".literature-workflow"); await expect(literature).toContainText("本任务从已保存的文献清单准备接续"); await expect(literature).toContainText("尚未提供材料"); assert.equal((await read("agent_list")).length, 0);
  await rowFor(excluded.id).getByRole("checkbox").check(); await click(register(), "准备所选条目导出");
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); }); await click(register(), "保存所选书目"); await expect(register()).toContainText("已取消保存，未写入文件。");
  for (const [button, name] of [["保存所选书目", "所选书目.bib"], ["保存可读筛选与关联清单", "文献筛选与材料关联.md"], ["保存结构化筛选与关联记录", "文献筛选与材料关联.json"]]) { const path = join(finalOutput, name); await app.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, path); await click(register(), button); await expect.poll(() => stat(path).then((value) => value.size > 0, () => false)).toBe(true); await expect(register()).toContainText("已保存所选文件。"); await expect(register().getByRole("button", { name: button, exact: true })).toBeEnabled(); }
  const structured = JSON.parse(await readFile(join(finalOutput, "文献筛选与材料关联.json"), "utf8")); assert.equal(structured.entries.length, 4); assert.ok(structured.entries.some((row) => row.decision?.decision === "exclude"));
  await checkpoint("exports-verified");
  await appearance("register", register());
  await appearance("entry-screening-long", rowFor(excluded.id));
  const metadata = page.locator(".literature-metadata-selection"); const bibliography = page.getByText("文献格式交换与元数据核对", { exact: true }).locator(".."); if (!await bibliography.evaluate((node) => node.open)) await bibliography.locator(":scope > summary").click(); if (!await metadata.evaluate((node) => node.open)) await metadata.locator(":scope > summary").click(); await appearance("saved-metadata", metadata);
  await appearance("matrix-preparation", literature);
  await shutdown(); await launch(false); await goRegister(); const reopened = await view(); assert.equal(reopened.total, 6); assert.equal(reopened.preparations.at(-1).id, preparation.id); assert.equal(reopened.preparations.at(-1).state, "current"); assert.equal((await read("agent_list")).length, 0); report.reopened = true;
  assert.deepEqual(report.externalRequests, []); assert.deepEqual(report.errors, []); report.passed = true; await checkpoint("passed");
} catch (error) { report.failure = error.stack ?? String(error); if (page) { report.failureView = { url: page.url(), text: (await page.locator("body").innerText().catch(() => "")).slice(-20000) }; await shot("failure").catch(() => {}); } process.exitCode = 1; await checkpoint("failed"); }
finally { await shutdown().catch((error) => { report.cleanupError = String(error); process.exitCode = 1; }); await writeFile(reportPath, JSON.stringify(report, null, 2)); }
