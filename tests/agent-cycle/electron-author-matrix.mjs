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
const area = resolve(process.argv.find((arg) => arg.startsWith("--area="))?.slice(7) ?? join(root, ".tmp/agent-cycle/author-matrix-20261030"));
const executable = resolve(process.argv.find((arg) => arg.startsWith("--electron="))?.slice(11) ?? join(root, "apps/desktop/node_modules/electron/dist/electron.exe"));
const project = join(area, "合成作者证据矩阵项目"), profile = join(area, "profile"), output = join(area, "交付样例"), reportPath = join(area, "report.json");
await mkdir(project, { recursive: true }); await mkdir(output, { recursive: true });
const resume = process.argv.includes("--resume");
const report = resume ? JSON.parse(await readFile(reportPath, "utf8")) : { project, output, passed: false, stage: "new", screenshots: [], appearance: [], errors: [], externalRequests: [], pids: [], receipts: [] };
report.mainFetchAttempts ??= [];
if (!process.argv.includes("--history-only")) report.passed = false;
if (report.failure) { (report.previousFailures ??= []).push({ stage: report.stage, failure: report.failure }); delete report.failure; }
const build = { main: createHash("sha256").update(await readFile(join(root, "apps/desktop/dist/main.cjs"))).digest("hex"), renderer: createHash("sha256").update(await readFile(join(root, "apps/desktop/dist/client/index.html"))).digest("hex") };
if (report.build && (report.build.main !== build.main || report.build.renderer !== build.renderer)) { (report.previousBuilds ??= []).push({ build: report.build, appearance: report.appearance, screenshots: report.screenshots }); report.appearance = []; report.screenshots = []; }
report.build = build;
const noExportRun = ["--history-only", "--source-change-only", "--forget-only", "--setup-only"].some((flag) => process.argv.includes(flag));
const finalOutput = noExportRun ? report.exported?.directory : join(output, `${build.renderer.slice(0, 8)}-${Date.now()}`);
if (finalOutput) await mkdir(finalOutput, { recursive: true }); report.finalOutput = finalOutput ?? null;
const checkpoint = async (stage) => { report.stage = stage; await writeFile(reportPath, JSON.stringify(report, null, 2)); process.stdout.write(`${stage}\n`); };
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
let app, page, processHandle;
const click = async (scope, name) => { const button = scope.getByRole("button", { name, exact: true }); await expect(button).toHaveCount(1, { timeout: 5000 }); await button.scrollIntoViewIfNeeded(); await expect(button).toBeEnabled(); await button.click({ noWaitAfter: true }); };
const read = async (action, input) => {
  const allowed = ["materials", "material_source", "workflow_register_read", "workflow_register_sources", "workflow_author_matrix_open", "workflow_author_matrix_read", "workflow_author_matrix_material", "workflow_literature_input", "agent_list", "read"];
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
  await app.evaluate(() => { globalThis.__authorMatrixFetchAttempts = []; globalThis.fetch = (input) => { globalThis.__authorMatrixFetchAttempts.push(String(input)); throw Error("author_matrix_test_network_blocked"); }; });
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
  if (create) { await page.getByText("在此文件夹创建项目", { exact: true }).click(); await page.getByLabel("项目名称", { exact: true }).fill("合成作者证据矩阵项目"); await page.getByRole("checkbox").check(); await click(page, "创建项目"); }
  else await click(page, "打开项目");
  await expect((await projectSection(page, "研究任务"))).toBeVisible({ timeout: 120000 });
  await expect.poll(async () => { try { await read("agent_list"); return true; } catch { return false; } }).toBe(true);
};
const shutdown = async () => {
  if (!app) return; const handle = processHandle, current = app; app = undefined;
  const mainFetch = await current.evaluate(() => globalThis.__authorMatrixFetchAttempts ?? []).catch(() => []); report.mainFetchAttempts.push(...mainFetch);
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
const approveReview = async (name, effect = "register_material") => {
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u); const id = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  await trusted(() => click(page, "确认并保存"), effect, name);
  await expect.poll(async () => (await read("read", id)).review.terminalOutcome?.receiptId).toBeTruthy();
  report.receipts.push(id);
};
const addMaterial = async (name, text, target = "") => {
  await (await projectSection(page, "材料与来源")).click(); await ensureMaterialMode(page, "text"); await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill(name); await page.getByLabel("内容", { exact: true }).fill(text); await click(page, "保存候选");
  await expect.poll(async () => (await read("materials")).candidates.some((item) => item.material.name === name)).toBe(true);
  const candidates = (await read("materials")).candidates, index = candidates.findLastIndex((item) => item.material.name === name); assert.ok(index >= 0);
  if (target) await page.getByRole("combobox", { name: /^采纳方式/u }).selectOption(target);
  await click(page.locator(".kernel-review-list li").nth(index), "准备采纳审议"); await approveReview(`adopt-${report.receipts.length}`, target ? "append_revision" : "register_material");
  const artifact = (await read("materials")).artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.candidateId === candidates[index].id)); assert.ok(artifact?.activeRevisionId); return { artifactId: artifact.id, revisionId: artifact.activeRevisionId, name };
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
    if (name === "author-matrix") await expect(target).toContainText(en ? "Matrix file saved." : "矩阵文件已保存。");
    await app.evaluate(({ BrowserWindow }, n) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(n, 980); }, width); await page.evaluate((percent) => { document.documentElement.style.fontSize = `${percent}%`; }, size);
    await expect(target).toBeVisible(); await target.evaluate((node) => node.scrollIntoView({ block: "start" }));
    await page.bringToFront(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
    const focus = target.locator('input:not(:disabled),button:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]').first(); await focus.focus();
    const started = await focus.evaluate((node) => document.activeElement === node); await page.keyboard.press("Tab");
    const advanced = await focus.evaluate((node) => document.activeElement !== node && document.activeElement !== document.body);
    await page.keyboard.press("Shift+Tab"); const restored = await focus.evaluate((node) => document.activeElement === node);
    const measured = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, focused: document.activeElement !== document.body }));
    assert.ok(measured.scrollWidth <= measured.clientWidth + 2 && measured.focused && started && advanced && restored, `layout_or_focus:${name}:${en}:${theme}:${width}:${size}`); await shot(`${name}-${en ? "en" : "zh"}-${theme}-${width}-${size}`); report.appearance.push({ name, en, theme, width, size, keyboard: { started, advanced, restored }, ...measured });
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; }); await switchLanguage(page, "zh-CN");
};
const authorPanel = () => page.locator(".author-evidence-matrix");
const openAuthor = async () => {
  await goRegister();
  const button = register().getByRole("button", { name: "作者整理证据", exact: true }).last();
  await expect(button).toBeVisible();
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await expect(authorPanel()).toContainText("来源：本地作者");
  const preparation = (await view()).preparations.find((item) => item.id === report.preparationId);
  assert.ok(preparation, "saved preparation identity is available");
  const reference = preparation.workflow.config.registerPreparation;
  const result = await read("workflow_author_matrix_open", { preparation: reference });
  return { preparation, reference, result };
};
const selectQuote = async ({ preparation, reference, matrixId, artifactId, entryId, openForEntryId = entryId, quote, occurrence = 0, destination = "", fieldName = "excerpt" }) => {
  const panel = authorPanel(), relation = preparation.relations.find((item) => item.artifactId === artifactId && item.entryId === entryId);
  assert.ok(relation, `expected relation for ${entryId}`);
  const openedRelation = preparation.relations.find((item) => item.artifactId === artifactId && item.entryId === openForEntryId);
  assert.ok(openedRelation);
  await panel.getByLabel("准备内材料关系", { exact: true }).selectOption(openedRelation.linkId);
  await click(panel, "打开真实材料");
  await expect(panel.getByLabel("本行所属文献条目", { exact: true })).toBeVisible();
  await panel.getByLabel("本行所属文献条目", { exact: true }).selectOption(entryId);
  const available = await read("workflow_author_matrix_material", { matrixId, preparation: reference, linkId: openedRelation.linkId });
  const matching = [];
  for (const fragment of available.fragments) {
    const item = await read("workflow_author_matrix_material", { matrixId, preparation: reference, linkId: openedRelation.linkId, fragmentId: fragment.id });
    for (let start = item.fragment.text.indexOf(quote); start >= 0; start = item.fragment.text.indexOf(quote, start + quote.length)) matching.push({ id: fragment.id, start, text: item.fragment.text });
  }
  const choice = matching[occurrence]; assert.ok(choice, `quotation occurrence ${occurrence} is available`);
  await panel.getByLabel("材料片段", { exact: true }).selectOption(choice.id);
  const context = panel.getByLabel("原文上下文", { exact: true });
  await expect(context).toHaveValue(choice.text);
  await context.scrollIntoViewIfNeeded(); await page.bringToFront();
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.show(); win.focus(); });
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFocused())).toBe(true);
  const position = await context.evaluate((element, target) => {
    const style = getComputedStyle(element), rect = element.getBoundingClientRect(), canvas = document.createElement("canvas"), drawing = canvas.getContext("2d");
    drawing.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const left = rect.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft), top = rect.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop);
    const prefix = drawing.measureText(element.value.slice(0, target.start)).width, span = drawing.measureText(target.quote).width, letter = drawing.measureText(target.quote[0]).width;
    return { x1: left + prefix + letter * 0.15, x2: left + prefix + span - letter * 0.15, y: top + parseFloat(style.fontSize) * 0.65 };
  }, { start: choice.start, quote });
  await page.mouse.move(position.x1, position.y); await page.mouse.down(); await page.mouse.move(position.x2, position.y, { steps: 15 }); await page.mouse.up();
  const selectionState = await context.evaluate((element) => ({ start: element.selectionStart, end: element.selectionEnd, active: document.activeElement === element, focused: document.hasFocus(), text: element.value.slice(element.selectionStart, element.selectionEnd) }));
  process.stdout.write(`pointer-selection ${JSON.stringify(selectionState)}\n`);
  await expect(panel).toContainText(`[${choice.start}, ${choice.start + quote.length}) UTF-16`, { timeout: 3000 });
  await panel.getByLabel("摘录对应字段", { exact: true }).selectOption(fieldName);
  await panel.getByLabel("摘录加入位置", { exact: true }).selectOption(destination);
  await click(panel, "加入所选原文摘录");
  await expect(panel).toContainText("已加入当前编辑");
  return { linkId: relation.linkId, openedLinkId: openedRelation.linkId, fragmentId: choice.id, start: choice.start, end: choice.start + quote.length, quote };
};
const authorField = async (index, fieldName, value) => {
  const panel = authorPanel();
  await panel.getByLabel(`${fieldName} ${index}`, { exact: true }).fill(value);
  await panel.getByLabel(`${fieldName} 状态 ${index}`, { exact: true }).selectOption("reported");
};
const saveAuthor = async () => {
  await click(authorPanel(), "保存作者草稿");
  await expect(authorPanel()).toContainText("作者草稿已保存，尚未正式采纳。");
};
const adoptAuthor = async (effect) => {
  const panel = authorPanel();
  await panel.getByLabel("作者矩阵采纳理由", { exact: true }).fill("合成验收：核对选中行、确切来源及局限后采纳。");
  await click(panel, "作者矩阵送入正式审议");
  await approveReview(`author-review-${report.receipts.length}`, effect);
};
const historyAfterReopen = async () => {
  assert.ok(report.passed && report.adoptedV1 && report.adoptedV2 && report.finalReopened);
  await launch(false); const { result } = await openAuthor();
  const first = (await read("material_source", { artifactId: report.adoptedV1.artifactId, revisionId: report.adoptedV1.revisionId })).text;
  const current = (await read("material_source", { artifactId: report.adoptedV2.artifactId, revisionId: report.adoptedV2.revisionId })).text;
  assert.equal(createHash("sha256").update(first).digest("hex"), report.versionOneDigest);
  assert.equal(result.adopted.find((item) => item.current)?.revisionId, report.adoptedV2.revisionId);
  const oldRows = JSON.parse(first).rows, currentRows = JSON.parse(current).rows;
  for (const i of [0, 1, 3]) assert.deepEqual(currentRows[i], oldRows[i]);
  assert.deepEqual(result.document.rows, currentRows); assert.equal((await read("agent_list")).length, 0);
  report.historyAfterFinalReopen = { verified: true, versionOneDigest: report.versionOneDigest, oldRevision: report.adoptedV1.revisionId, currentRevision: report.adoptedV2.revisionId };
  await checkpoint("passed");
};
const sourceChangeJourney = async () => {
  assert.ok(report.adoptedV1 && report.adoptedV2 && report.draft);
  await launch(false); let { result } = await openAuthor();
  const matrixId = result.document.matrixId, originalRows = result.document.rows;
  const currentSource = (await read("materials")).artifacts.find((item) => item.id === report.full.artifactId); assert.ok(currentSource?.activeRevisionId);
  const sourceV3 = currentSource.activeRevisionId === report.full.revisionId
    ? await addMaterial("合成正文.txt", "第三版合成正文：来源已经变化，需要重新选择确切原文。\n", report.full.artifactId)
    : { artifactId: currentSource.id, revisionId: currentSource.activeRevisionId, name: currentSource.title };
  assert.equal(sourceV3.artifactId, report.full.artifactId); assert.notEqual(sourceV3.revisionId, report.full.revisionId);
  ({ result } = await openAuthor());
  assert.deepEqual(result.document.rows, originalRows, "new source versions never migrate author quotations or conclusions");
  assert.deepEqual(result.dependencyStates.map((item) => item.state), ["current", "needs_review", "needs_review", "needs_review"]);
  const oldSource = await read("material_source", { artifactId: report.full.artifactId, revisionId: report.full.revisionId });
  assert.equal(oldSource.newerRevisionId, sourceV3.revisionId); assert.ok(oldSource.text.includes(report.expected.fullRepeated));
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(1100, 980); });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await expect(authorPanel()).toContainText("尚未提供材料"); await expect(authorPanel()).toContainText("未提供正文");
  await expect(authorPanel()).toContainText("提供范围: 摘要"); await expect(authorPanel()).toContainText("解析状态: 已解析");
  await expect(authorPanel().getByText("仍可核验，已有来源变化，需逐行复核", { exact: false })).toHaveCount(3);
  await authorPanel().getByText("仍可核验，已有来源变化，需逐行复核", { exact: false }).first().scrollIntoViewIfNeeded();
  await shot("source-stale-zh"); await switchLanguage(page, "en");
  await expect(authorPanel()).toContainText("No material supplied"); await expect(authorPanel()).toContainText("Full text not supplied");
  await expect(authorPanel()).toContainText("Supplied scope: Abstract"); await expect(authorPanel()).toContainText("Parsing: Parsed");
  await expect(authorPanel().getByText("Still verifiable; sources changed, review the affected rows", { exact: false })).toHaveCount(3);
  await openPreferences(page); await page.getByRole("radio", { name: "High contrast", exact: true }).check(); await click(page, "Apply appearance");
  await authorPanel().getByText("Still verifiable; sources changed, review the affected rows", { exact: false }).first().scrollIntoViewIfNeeded(); await shot("source-stale-en-high-contrast");
  await switchLanguage(page, "zh-CN");
  await authorPanel().getByLabel("作者矩阵采纳理由", { exact: true }).fill("合成反例：尝试采纳过期来源。");
  await click(authorPanel(), "作者矩阵送入正式审议");
  await expect(authorPanel().getByRole("alert")).toContainText("literature_dependency_stale", { timeout: 12000 });
  await expect(authorPanel().getByRole("alert")).toContainText("确切旧来源仍可核验");
  await authorPanel().getByRole("alert").scrollIntoViewIfNeeded(); await shot("source-stale-blocked-zh-200");
  await switchLanguage(page, "en"); await expect(authorPanel().getByRole("alert")).toContainText("The exact old sources remain verifiable");
  await authorPanel().getByRole("alert").scrollIntoViewIfNeeded(); await shot("source-stale-blocked-en-200");
  const staleLayout = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  assert.ok(staleLayout.scrollWidth <= staleLayout.clientWidth + 2, "stale notice must fit at 200% text");
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; }); await switchLanguage(page, "zh-CN");
  await authorPanel().getByLabel("正式矩阵版本", { exact: true }).selectOption(report.adoptedV2.revisionId);
  await click(authorPanel(), "用此作者矩阵准备综述");
  const literature = page.locator(".literature-workflow"); await click(literature, "打开矩阵并选择条目");
  await literature.getByRole("checkbox", { name: new RegExp(originalRows[1].id, "u") }).check();
  await literature.getByLabel("本次研究问题", { exact: true }).fill("合成反例：来源变化后是否可继续。");
  await literature.getByLabel("写作小节目标", { exact: true }).fill("不得沿用过期来源。");
  await literature.getByRole("checkbox", { name: /我确认本次选择集合/u }).check();
  await literature.getByRole("checkbox", { name: /允许所选材料、矩阵内容及用户笔记/u }).check();
  await click(literature, "核对文献任务范围");
  await expect(literature.getByRole("alert")).toContainText("literature_dependency_stale", { timeout: 12000 });
  assert.equal((await read("agent_list")).length, 0);
  report.staleProof = { newRevision: sourceV3.revisionId, oldRevision: report.full.revisionId, rowStates: result.dependencyStates, historicalQuotesPreserved: true, adoptionBlocked: true, synthesisBlocked: true, bilingualScopeAndNotices: true, layoutAt200: staleLayout };
  await checkpoint("stale-source-verified");
  if (process.argv.includes("--stale-only")) { report.passed = true; await checkpoint("passed"); return; }
  await shutdown(); await launch(false);
  await (await projectSection(page, "材料与来源")).click();
  const material = page.locator(".material-panel article").filter({ has: page.getByRole("heading", { name: "合成正文.txt", exact: true }) });
  await expect(material).toHaveCount(1); await trusted(() => click(material, "遗忘受管材料"), undefined, "forget-source-confirmation");
  await expect(page.getByText("材料访问已撤销", { exact: false })).toBeVisible();
  await shutdown(); await launch(false); await goRegister();
  await register().getByRole("button", { name: "作者整理证据", exact: true }).last().click();
  await expect(authorPanel().getByRole("alert")).toContainText("确切来源已损坏、被遗忘或无法核验", { timeout: 12000 });
  await expect(authorPanel()).not.toContainText(report.expected.fullRepeated);
  const rejected = [];
  for (const draftId of [undefined, report.draft.draftId]) {
    try { await read("workflow_author_matrix_read", { matrixId, ...(draftId ? { draftId } : {}) }); throw Error("forgotten_draft_was_readable"); }
    catch (error) { if (!/material_unavailable|material_candidate_forgotten|source_missing/u.test(String(error))) throw error; rejected.push(String(error)); }
  }
  await authorPanel().getByRole("alert").scrollIntoViewIfNeeded(); await shot("source-forgotten-zh"); await switchLanguage(page, "en");
  await expect(authorPanel().getByRole("alert")).toContainText("The exact source is damaged, forgotten or unverifiable");
  await authorPanel().getByRole("alert").scrollIntoViewIfNeeded(); await shot("source-forgotten-en-high-contrast");
  assert.equal((await read("agent_list")).length, 0);
  report.forgottenProof = { rejected, currentAndHistoricalDraftDenied: true, uiErrorVisible: true, modelRuns: 0 };
  report.passed = true; await checkpoint("passed");
};
const forgetProbe = async () => {
  assert.ok(report.adoptedV1 && report.adoptedV2 && report.draft);
  await launch(false); await (await projectSection(page, "材料与来源")).click();
  const source = (await read("materials")).artifacts.find((item) => item.id === report.full.artifactId); assert.ok(source);
  if (!source.tombstone) {
    const material = page.locator(".material-panel article").filter({ has: page.getByRole("heading", { name: "合成正文.txt", exact: true }) });
    await expect(material).toHaveCount(1); await trusted(() => click(material, "遗忘受管材料"), undefined, "forget-source-confirmation");
    await expect(page.getByText("材料访问已撤销", { exact: false })).toBeVisible();
  }
  await shutdown(); await launch(false); await goRegister();
  await register().getByRole("button", { name: "作者整理证据", exact: true }).last().click();
  await expect(authorPanel().locator('[role="alert"]')).toHaveCount(1, { timeout: 12000 });
  const panelAutomaticallyOpen = await authorPanel().evaluate((node) => node.open);
  if (!panelAutomaticallyOpen) await authorPanel().locator(":scope > summary").click();
  const alert = authorPanel().getByRole("alert"); await expect(alert).toBeVisible();
  const alertText = await alert.innerText(), rejected = [];
  for (const draftId of [undefined, report.draft.draftId]) {
    try { await read("workflow_author_matrix_read", { matrixId: report.draft.matrixId, ...(draftId ? { draftId } : {}) }); throw Error("forgotten_draft_was_readable"); }
    catch (error) { if (!/material_unavailable|material_candidate_forgotten|source_missing/u.test(String(error))) throw error; rejected.push(String(error)); }
  }
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(1100, 980); });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await alert.scrollIntoViewIfNeeded(); await shot("source-forgotten-zh-200"); await switchLanguage(page, "en");
  await expect.poll(() => authorPanel().getByRole("alert").innerText()).not.toBe(alertText);
  const englishAlert = await authorPanel().getByRole("alert").innerText(); await alert.scrollIntoViewIfNeeded(); await shot("source-forgotten-en-200");
  const forgottenLayout = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  assert.ok(forgottenLayout.scrollWidth <= forgottenLayout.clientWidth + 2, "unavailable notice must fit at 200% text");
  report.forgottenProof = { rejected, currentAndHistoricalDraftDenied: true, panelAutomaticallyOpen, alertText, englishAlert, modelRuns: (await read("agent_list")).length, layoutAt200: forgottenLayout };
  await checkpoint("forgotten-inspected");
  assert.equal(panelAutomaticallyOpen, true, "opening from the register must make an error visible");
  assert.match(alertText, /确切来源已损坏、被遗忘或无法核验/u);
  assert.match(englishAlert, /The exact source is damaged, forgotten or unverifiable/u);
  report.passed = true; await checkpoint("passed");
};
const authorJourney = async () => {
  assert.equal(report.setupComplete, true, "the synthetic preparation must already exist");
  await launch(false);
  let { preparation, reference, result } = await openAuthor();
  const matrixId = result.document.matrixId, [metaId, abstractId, fullId, otherVersionId] = report.expected.rows;
  assert.equal(result.document.sourceType, "local_author");
  assert.ok(!("runId" in result.document) && !("candidateId" in result.document));
  assert.equal(result.document.coverage.entryCount, 4);
  assert.ok(result.document.coverage.missing.some((gap) => gap.entryId === metaId));
  assert.equal((await read("agent_list")).length, 0);
  let initial, adoptedV1, v1Text, adoptedV2, v2, abstractQuote;
  if (process.argv.includes("--continue-adopted")) {
    adoptedV1 = report.adoptedV1; adoptedV2 = report.adoptedV2; abstractQuote = report.quotations?.abstractQuote;
    assert.ok(adoptedV1 && adoptedV2 && abstractQuote && report.draftReopened, "the earlier completed stages must be recorded");
    v1Text = (await read("material_source", { artifactId: adoptedV1.artifactId, revisionId: adoptedV1.revisionId })).text;
    initial = JSON.parse(v1Text);
    assert.equal(createHash("sha256").update(v1Text).digest("hex"), report.versionOneDigest);
    v2 = JSON.parse((await read("material_source", { artifactId: adoptedV2.artifactId, revisionId: adoptedV2.revisionId })).text);
    assert.equal(result.adopted.find((item) => item.current)?.revisionId, adoptedV2.revisionId);
    assert.equal(adoptedV1.artifactId, adoptedV2.artifactId); assert.notEqual(adoptedV1.revisionId, adoptedV2.revisionId);
    assert.deepEqual(result.document.rows, v2.rows);
    for (const i of [0, 1, 3]) assert.deepEqual(v2.rows[i], initial.rows[i]);
    assert.equal(v2.rows[2].note, "仅第二处的作者笔记经人工修订。");
  } else {
  assert.equal(result.document.rows.length, 0, "run from a fresh author matrix");
  abstractQuote = await selectQuote({ preparation, reference, matrixId, artifactId: report.abstract.artifactId, entryId: abstractId, quote: "作者记录一种暂时的相关现象", fieldName: "interpretation" });
  await authorField(1, "问题或概念", "摘要中的暂时相关现象");
  await authorField(1, "作者归纳的发现或主张", "摘要仅报告相关现象。");
  await authorPanel().getByLabel("作者解释 1", { exact: true }).fill(report.expected.unsupportedInterpretation);
  await authorPanel().getByLabel("作者笔记 1", { exact: true }).fill("保留摘要级范围；引文不足以证明此解释。");
  const firstQuote = await selectQuote({ preparation, reference, matrixId, artifactId: report.full.artifactId, entryId: fullId, quote: report.expected.fullRepeated, occurrence: 0 });
  await authorField(2, "问题或概念", "正文第一处重复片段");
  await authorPanel().getByLabel("作者笔记 2", { exact: true }).fill(`保留第一处作者笔记。${"长内容换行检查。".repeat(30)}`);
  const secondQuote = await selectQuote({ preparation, reference, matrixId, artifactId: report.full.artifactId, entryId: fullId, quote: report.expected.fullRepeated, occurrence: 1, destination: "" });
  await authorField(3, "问题或概念", "正文第二处重复片段");
  const otherQuote = await selectQuote({ preparation, reference, matrixId, artifactId: report.full.artifactId, entryId: otherVersionId, openForEntryId: fullId, quote: report.expected.fullRepeated, occurrence: 1, destination: "" });
  await authorField(4, "问题或概念", "另一书目版本的人工归属");
  const firstRowId = (await authorPanel().locator(".author-evidence-row").nth(1).locator("p").first().innerText()).split("行身份:").at(-1).trim();
  const appendixQuote = await selectQuote({ preparation, reference, matrixId, artifactId: report.appendix.artifactId, entryId: fullId, quote: "仅报告检查范围", destination: firstRowId, fieldName: "limitations" });
  await expect(authorPanel()).toContainText("原文位置核验只证明摘录存在");
  await saveAuthor();
  result = await read("workflow_author_matrix_read", { matrixId });
  initial = result.document;
  assert.equal(initial.rows.length, 4); assert.equal(initial.version, 1);
  assert.equal(initial.coverage.entryCount, 4); assert.equal(initial.coverage.evidenceCount, 4);
  assert.ok(initial.rows[0].unverified.includes("author_interpretation_not_verified"));
  assert.equal(initial.rows[0].interpretation, report.expected.unsupportedInterpretation);
  assert.equal(initial.rows[1].citations.length, 2);
  assert.notEqual(firstQuote.fragmentId, secondQuote.fragmentId, "identical text retains the actual fragment position");
  assert.notEqual(firstQuote.linkId, otherQuote.linkId, "the author chose each bibliography relationship");
  assert.notEqual(otherQuote.linkId, otherQuote.openedLinkId, "a shared source supports explicitly choosing a different linked entry");
  assert.equal(initial.rows[3].citations[0].linkId, otherQuote.linkId);
  assert.ok(initial.coverage.materials.every((item) => item.modelReadRanges.length === 0));
  report.quotations = { abstractQuote, firstQuote, secondQuote, otherQuote, appendixQuote };
  report.draft = { matrixId, draftId: result.draftId, version: initial.version, rows: initial.rows.map((row) => row.id) };
  await checkpoint("author-draft-saved");
  await click(authorPanel(), "重新打开已保存草稿");
  await expect(authorPanel().getByLabel("作者笔记 2", { exact: true })).toHaveValue(initial.rows[1].note);
  await shutdown(); await launch(false);
  ({ preparation, reference, result } = await openAuthor());
  assert.equal(result.draftId, report.draft.draftId);
  assert.deepEqual(result.document.rows, initial.rows);
  await expect(authorPanel().getByLabel("作者解释 1", { exact: true })).toHaveValue(report.expected.unsupportedInterpretation);
  report.draftReopened = true; await checkpoint("author-draft-reopened");
  await adoptAuthor("register_material");
  ({ result } = await openAuthor());
  adoptedV1 = result.adopted.find((item) => item.current); assert.ok(adoptedV1);
  v1Text = (await read("material_source", { artifactId: adoptedV1.artifactId, revisionId: adoptedV1.revisionId })).text;
  const v1 = JSON.parse(v1Text); assert.deepEqual(v1.rows, initial.rows);
  report.adoptedV1 = adoptedV1; report.versionOneDigest = createHash("sha256").update(v1Text).digest("hex");
  await checkpoint("author-matrix-adopted");
  await authorPanel().getByLabel("作者笔记 3", { exact: true }).fill("仅第二处的作者笔记经人工修订。");
  await saveAuthor();
  result = await read("workflow_author_matrix_read", { matrixId });
  assert.equal(result.document.version, 2);
  assert.deepEqual(result.document.rows[0], initial.rows[0]);
  assert.deepEqual(result.document.rows[1], initial.rows[1]);
  assert.deepEqual(result.document.rows[3], initial.rows[3]);
  assert.equal(result.document.rows[2].note, "仅第二处的作者笔记经人工修订。");
  await adoptAuthor("append_revision");
  ({ result } = await openAuthor());
  adoptedV2 = result.adopted.find((item) => item.current); assert.ok(adoptedV2);
  assert.equal(adoptedV2.artifactId, adoptedV1.artifactId); assert.notEqual(adoptedV2.revisionId, adoptedV1.revisionId);
  const v1After = (await read("material_source", { artifactId: adoptedV1.artifactId, revisionId: adoptedV1.revisionId })).text;
  assert.equal(v1After, v1Text, "adopting a revision preserves historical bytes");
  const v2Text = (await read("material_source", { artifactId: adoptedV2.artifactId, revisionId: adoptedV2.revisionId })).text; v2 = JSON.parse(v2Text);
  assert.deepEqual(v2.rows, result.document.rows); report.adoptedV2 = adoptedV2;
  await checkpoint("author-matrix-revised");
  }
  await authorPanel().getByLabel("正式矩阵版本", { exact: true }).selectOption(adoptedV2.revisionId);
  await click(authorPanel(), "选择此正式版本的行");
  await authorPanel().getByRole("checkbox", { name: /^导出行 3/u }).uncheck();
  await authorPanel().getByRole("checkbox", { name: /^导出行 4/u }).uncheck();
  await click(authorPanel(), "准备所选矩阵行导出");
  await expect(authorPanel().getByRole("button", { name: "保存矩阵 Markdown", exact: true })).toBeVisible();
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); });
  await click(authorPanel(), "保存矩阵 Markdown"); await expect(authorPanel()).toContainText("已取消保存，未写入文件。");
  for (const [button, name] of [["保存矩阵 Markdown", "作者文献证据矩阵.md"], ["保存矩阵结构化记录", "作者文献证据矩阵.json"]]) {
    const path = join(finalOutput, name); await app.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, path);
    await click(authorPanel(), button); await expect.poll(() => stat(path).then((item) => item.size > 0, () => false)).toBe(true); await expect(authorPanel()).toContainText("矩阵文件已保存。");
  }
  const md = await readFile(join(finalOutput, "作者文献证据矩阵.md"), "utf8"), record = JSON.parse(await readFile(join(finalOutput, "作者文献证据矩阵.json"), "utf8"));
  assert.deepEqual(record.rows, v2.rows.slice(0, 2)); assert.equal(record.revisionId, adoptedV2.revisionId);
  assert.equal(record.coverage.entryCount, 4); assert.equal(record.coverage.evidenceCount, 2);
  assert.equal(record.rows[0].interpretation, report.expected.unsupportedInterpretation);
  const markdownCell = (value) => value.replace(/\\/gu, "\\\\").replace(/\|/gu, "\\|").replace(/\r?\n/gu, "<br>");
  for (const row of record.rows) {
    for (const value of [row.id, row.entryId, ...Object.values(row.fields), row.note, row.interpretation, ...row.unverified]) if (value) assert.ok(md.includes(markdownCell(value)), `readable export retains ${value}`);
    for (const citation of row.citations) assert.ok(md.includes(citation.quote) && md.includes(citation.sourceRef.revisionId) && md.includes(citation.sourceRef.fragmentId));
  }
  for (const binding of record.bindings) assert.ok(md.includes(binding.rowId) && md.includes(binding.entry.binding.revisionId) && binding.relations.every((relation) => md.includes(relation.linkId)));
  for (const gap of record.coverage.missing) assert.ok(md.includes(gap.entryId) && md.includes(gap.reason));
  assert.ok(!md.includes(v2.rows[2].id) && !md.includes(v2.rows[3].id));
  assert.ok(!md.includes(report.expected.absentMarker) && !JSON.stringify(record).includes(report.expected.absentMarker));
  report.exported = { directory: finalOutput, selectedRows: record.rows.map((row) => row.id), markdownSha256: createHash("sha256").update(md).digest("hex"), structuredSha256: createHash("sha256").update(JSON.stringify(record, null, 2)).digest("hex"), cancelled: true };
  await checkpoint("author-matrix-exported");
  await click(authorPanel(), "用此作者矩阵准备综述");
  const literature = page.locator(".literature-workflow"); await expect(literature).toBeVisible();
  await click(literature, "打开矩阵并选择条目");
  const selection = literature.getByRole("checkbox", { name: new RegExp(v2.rows[0].id, "u") }); await selection.check();
  await literature.getByLabel("本次研究问题", { exact: true }).fill("合成综述：只讨论选中摘要行的范围。");
  await literature.getByLabel("写作小节目标", { exact: true }).fill("核对所选范围，保留未验证的作者解释。");
  await literature.getByRole("checkbox", { name: /我确认本次选择集合/u }).check();
  await literature.getByRole("checkbox", { name: /允许所选材料、矩阵内容及用户笔记/u }).check();
  await click(literature, "核对文献任务范围");
  await expect(literature.getByText("下一步在任务中预览完整外发内容，原生确认后才执行。", { exact: true })).toBeVisible({ timeout: 12000 });
  await literature.getByText("检查选定矩阵与笔记的准确内容", { exact: true }).click();
  const displayedConfig = JSON.parse(await literature.locator("pre.kernel-json").innerText());
  const input = await read("workflow_literature_input", { matrix: { artifactId: adoptedV2.artifactId, revisionId: adoptedV2.revisionId }, entryIds: [v2.rows[0].id], question: "合成综述：只讨论选中摘要行的范围。", section: "核对所选范围，保留未验证的作者解释。", outbound: true });
  assert.deepEqual(displayedConfig, input.workflow.config, "the displayed preview is the verified input configuration");
  assert.deepEqual(input.workflow.config.entryIds, [v2.rows[0].id]); assert.equal(input.workflow.config.entries.length, 1);
  assert.equal(input.workflow.config.entries[0].interpretation, report.expected.unsupportedInterpretation);
  assert.ok(input.workflow.config.entries[0].unverified.includes("author_interpretation_not_verified"));
  assert.equal(input.workflow.config.entries[0].bibliography.binding.entryId, abstractId);
  assert.ok(input.workflow.config.authorScope.missing.some((gap) => gap.entryId === metaId));
  const allowedAbstract = input.materials.find((item) => item.artifactId === report.abstract.artifactId); assert.ok(allowedAbstract);
  assert.deepEqual(allowedAbstract.selectedRanges, [{ fragmentId: abstractQuote.fragmentId, start: abstractQuote.start, end: abstractQuote.end }]);
  assert.ok(!JSON.stringify(input).includes(report.expected.absentMarker));
  assert.ok(!JSON.stringify(input).includes("正文第一处重复片段"));
  assert.ok(!input.materials.some((item) => item.artifactId === report.full.artifactId || item.artifactId === report.appendix.artifactId));
  assert.equal((await read("agent_list")).length, 0);
  report.synthesisPreview = input; await checkpoint("synthesis-input-previewed");
  await appearance("author-matrix", authorPanel());
  await appearance("author-row-long", authorPanel().locator(".author-evidence-row").nth(1));
  await appearance("synthesis-input", literature);
  await shutdown(); await launch(false); ({ result } = await openAuthor());
  assert.equal(result.adopted.find((item) => item.current)?.revisionId, adoptedV2.revisionId);
  assert.deepEqual(result.document.rows, v2.rows); assert.equal((await read("agent_list")).length, 0);
  assert.equal((await read("material_source", { artifactId: adoptedV1.artifactId, revisionId: adoptedV1.revisionId })).text, v1Text);
  report.finalReopened = true; assert.deepEqual(report.errors, []); assert.deepEqual(report.externalRequests, []); assert.deepEqual(report.mainFetchAttempts, []);
  assert.deepEqual(await app.evaluate(() => globalThis.__authorMatrixFetchAttempts), []);
  report.passed = true; await checkpoint("passed");
};
try {
  if (process.argv.includes("--forget-only")) {
    await forgetProbe();
  } else if (process.argv.includes("--source-change-only")) {
    await sourceChangeJourney();
  } else if (process.argv.includes("--history-only")) {
    await historyAfterReopen();
  } else if (!process.argv.includes("--setup-only")) {
    await authorJourney();
  } else {
  const exists = await stat(join(project, ".sestina/state.sqlite")).then(() => true, () => false); if (exists && !resume) throw Error("existing_synthetic_project_preserved_use_resume"); if (!exists && resume) throw Error("resume_project_missing");
  await launch(!exists); await checkpoint(exists ? "project-resumed" : "project-created");
  const existingMaterials = (await read("materials")).artifacts;
  const knownMaterial = (name) => { const artifact = existingMaterials.find((item) => item.title === name); return artifact?.activeRevisionId ? { artifactId: artifact.id, revisionId: artifact.activeRevisionId, name } : null; };
  const abstract = knownMaterial("合成摘要.txt") ?? await addMaterial("合成摘要.txt", "合成摘要：仅给出摘要，未提供正文与方法。作者记录一种暂时的相关现象。\n");
  const fullOriginal = knownMaterial("合成正文.txt") ?? await addMaterial("合成正文.txt", "旧版本的合成正文；与新版本同名但内容不同。\n");
  const existingFull = (await read("materials")).artifacts.find((item) => item.id === fullOriginal.artifactId);
  const full = existingFull.revisions.length > 1 ? fullOriginal : await addMaterial("合成正文.txt", "第一处上下文含重复证据片段，此处不能证明因果关系。\n\n第二处上下文也含重复证据片段，作者保留不同的上下文。未选择的私人背景不应外发。\n", fullOriginal.artifactId);
  const appendix = knownMaterial("合成附录.txt") ?? await addMaterial("合成附录.txt", "合成附录：与正文分开的补充部分，仅报告检查范围。\n");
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
  const otherVersion = data.entries.find((row) => row.entry?.citekey === "version"); assert.ok(otherVersion);
  await decide(otherVersion.id, "include", "合成关系：另一版本与同一材料关联，行归属需手工选择。"); await link(otherVersion.id, full, "full_text");
  for (const entry of [meta, abstractRow, newFull, otherVersion]) await rowFor(entry.id).getByRole("checkbox").check();
  data = await view(); if (!data.preparations.some((item) => item.state === "current" && item.entryIds.includes(otherVersion.id))) { await register().getByLabel("提取目标", { exact: true }).fill("仅为选定实际材料预备可追溯的证据矩阵，不产生研究发现。"); await click(register(), "预览并保存准备"); await expect(register().getByRole("region", { name: "待确认预览" })).toContainText("尚未提供材料"); await confirmPending("prepare"); }
  data = await view(); const preparation = data.preparations.at(-1); assert.equal(preparation.materials.length, 3); assert.equal(preparation.relations.length, 4); assert.equal(preparation.missing.length, 2); assert.equal(preparation.state, "current"); assert.equal((await read("agent_list")).length, 0);
  await checkpoint("matrix-preparation-saved");
  report.setupComplete = true; report.preparationId = preparation.id; report.full = full; report.abstract = abstract; report.appendix = appendix;
  report.expected = { fullRepeated: "重复证据片段", unsupportedInterpretation: "本研究充分证明所有人都有效", absentMarker: "未选择的私人背景不应外发", rows: [meta.id, abstractRow.id, newFull.id, otherVersion.id] };
  await checkpoint("setup-complete");
  }
} catch (error) { report.passed = false; report.failure = error.stack ?? String(error); if (page) { report.failureView = { url: page.url(), text: (await page.locator("body").innerText().catch(() => "")).slice(-20000) }; await shot("failure").catch(() => {}); } process.exitCode = 1; await checkpoint("failed"); }
finally { await shutdown().catch((error) => { report.cleanupError = String(error); process.exitCode = 1; }); await writeFile(reportPath, JSON.stringify(report, null, 2)); }
