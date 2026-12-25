import { projectSection, ensureTaskWorkflow, ensureHostPanel, openPreferences, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect as baseExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { literatureProtocolReply } from "./synthetic-literature.ts";
import { addAdoptedLiteratureToManuscriptProject } from "./manuscript-literature-ui.mjs";

const expect = baseExpect.configure({ timeout: 60_000 });
const root = resolve(import.meta.dirname, "../..");
const option = (name) => process.argv.find((arg) => arg.startsWith("--" + name + "="))?.slice(name.length + 3);
const area = resolve(option("area") ?? join(root, ".tmp/agent-cycle/manuscript-bibliography-20261026"));
const source = join(root, ".tmp/agent-cycle/manuscript-opinions-20261025/合成研究项目");
const project = join(area, "合成研究项目");
const output = join(area, "交付样例");
const profile = join(area, "profile");
const reportPath = join(area, "report.json");
const require = createRequire(join(root, "packages/core/package.json"));
const { unzipSync } = require("fflate");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const report = await readFile(reportPath, "utf8").then(JSON.parse, () => ({ area, project, output, screenshots: [], externalRequests: [], errors: [], pids: [], shutdowns: [], receipts: [] }));
if (report.failure) { (report.previousFailures ??= []).push({ stage: report.stage, failure: report.failure }); delete report.failure; }
report.passed = false;
report.errors = [];
let server;
let app, processHandle, page, manuscriptId;
await mkdir(output, { recursive: true });
if (!await stat(join(project, ".sestina/state.sqlite")).then(() => true, () => false)) {
  await cp(source, project, { recursive: true, errorOnExist: true, force: false });
}
const checkpoint = async (stage) => {
  report.stage = stage;
  report.updatedAt = new Date().toISOString();
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  process.stdout.write(stage + "\n");
};
const command = (action, input) => page.evaluate(async ({ action, input }) => {
  const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
  const request = { action, projectId: session.projectId, sessionGeneration: session.sessionGeneration };
  if (action === "read") request.reviewId = input;
  else if (input !== undefined) request.input = input;
  const result = await window.sestinaDesktop.commands[action](request);
  if (!result.ok) throw Error(JSON.stringify(result.error));
  return result.value;
}, { action, input });
const screenshot = async (name, target = page) => {
  await target.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const encoded = await app.evaluate(({ BrowserWindow }, url) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === url).capturePage().then((i) => i.toPNG().toString("base64")), target.url());
  const path = join(area, name + ".png");
  await writeFile(path, Buffer.from(encoded, "base64"));
  report.screenshots.push(path);
};
const click = async (scope, name) => {
  const button = scope.getByRole("button", { name, exact: true });
  await button.scrollIntoViewIfNeeded();
  await expect(button).toBeEnabled();
  await button.click({ noWaitAfter: true });
};
const observe = (target) => {
  target.on("pageerror", (error) => report.errors.push(error.message));
  target.on("request", (request) => {
    if (/^https?:/i.test(request.url()) && !["localhost", "127.0.0.1", "sestina.local", "::1"].includes(new URL(request.url()).hostname)) report.externalRequests.push(request.url());
  });
};
const launch = async () => {
  app = await _electron.launch({ executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"), chromiumSandbox: true, args: [join(root, "apps/desktop/dist/main.cjs"), "--user-data-dir=" + profile, "--force-device-scale-factor=1"], env });
  processHandle = app.process(); report.pids.push(processHandle.pid);
  processHandle.stderr?.on("data", (chunk) => { report.stderr = ((report.stderr ?? "") + chunk.toString()).slice(-10000); });
  page = await app.firstWindow(); observe(page); page.setDefaultTimeout(120_000);
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.restore(); w.setContentSize(1440, 1000); w.focus(); w.webContents.focus(); });
  await expect(page.locator(".language-screen").or(page.getByRole("button", { name: /^(偏好设置|Preferences)$/u })).first()).toBeVisible({ timeout: 120_000 });
  await switchLanguage(page, "zh-CN");
  let loaded = false;
  try { await command("manuscripts"); loaded = true; } catch { /* Fresh task profile. */ }
  if (!loaded) {
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
    await click(page, "选择文件夹"); await click(page, "打开项目");
    await expect((await projectSection(page, "研究任务"))).toBeVisible({ timeout: 120_000 });
    await expect.poll(async () => { try { await command("manuscripts"); return true; } catch { return false; } }, { timeout: 120_000 }).toBe(true);
  }
};
const shutdown = async () => {
  if (!app) return;
  const handle = processHandle;
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
  app = undefined;
  if (handle.exitCode === null) await Promise.race([once(handle, "close"), new Promise((done) => setTimeout(done, 7000))]);
  if (handle.exitCode === null) handle.kill();
  if (handle.exitCode === null) await Promise.race([once(handle, "close"), new Promise((done) => setTimeout(done, 5000))]);
  report.shutdowns.push({ pid: handle.pid, exitCode: handle.exitCode, signalCode: handle.signalCode });
  assert.ok(handle.exitCode !== null || handle.signalCode !== null, "Task-owned Electron must exit.");
};
const panel = () => page.locator(".manuscript-panel");
const read = (draftId) => command("manuscript_read", { manuscriptId, ...(draftId ? { draftId } : {}) });
const current = async () => {
  const materials = await command("materials");
  const head = materials.artifacts.flatMap((a) => a.revisions.filter((r) => r.id === a.activeRevisionId && r.managedMaterial?.manuscript?.manuscriptId === manuscriptId).map((r) => ({ a, r })));
  assert.equal(head.length, 1);
  const value = await read(head[0].r.managedMaterial.manuscript.draftId);
  assert.equal(value.adoption.revisionId, head[0].r.id);
  return value;
};
const navigate = async (name) => { await click(page, name); await page.waitForTimeout(100); };
const openManuscript = async () => {
  if (!page.url().includes("/project/manuscript")) await (await projectSection(page, "研究稿件")).click();
  await expect(panel()).toBeVisible();
  await expect(panel().getByRole("heading", { name: "章节结构", exact: true })).toBeVisible({ timeout: 120_000 });
  const catalog = await command("manuscripts"), entry = catalog.manuscripts.find((m) => m.manuscriptId === manuscriptId);
  const select = panel().locator(".manuscript-list").getByRole("button", { name: entry.title, exact: true });
  if (await select.count() && await select.getAttribute("aria-pressed") !== "true") await select.click({ noWaitAfter: true });
};
const review = async (kind, name) => {
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u, { timeout: 120_000 });
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const before = (await command("read", reviewId)).review;
  assert.equal(before.status, "manifest_confirmed");
  assert.equal(before.effectDraft?.payload?.kind ?? before.effectDraft?.kind, kind);
  const pending = app.waitForEvent("window", { timeout: 120_000 });
  await click(page, "确认并保存");
  const trusted = await pending; observe(trusted);
  await trusted.waitForURL(/trusted-preview\.html$/u);
  assert.equal(await trusted.evaluate(() => typeof window.sestinaDesktop), "undefined");
  await screenshot(name, trusted);
  await expect(trusted.locator("#confirm")).toBeEnabled({ timeout: 120_000 });
  await trusted.locator("#confirm").click({ noWaitAfter: true });
  let committed;
  await expect.poll(async () => { committed = (await command("read", reviewId)).review; return Boolean(committed.terminalOutcome?.receiptId); }, { timeout: 120_000 }).toBe(true);
  report.receipts.push({ reviewId, kind, receiptId: committed.terminalOutcome.receiptId });
  await checkpoint(name);
};
const trustedAction = async (trigger, required, credential = false) => {
  const pending = app.waitForEvent("window", { timeout: 120_000 });
  await trigger();
  const trusted = await pending; observe(trusted);
  await trusted.waitForURL(/trusted-preview\.html$/u);
  for (const text of required) await expect(trusted.locator("pre")).toContainText(text);
  const keyPending = credential ? app.waitForEvent("window", { timeout: 120_000 }) : undefined;
  await expect(trusted.locator("#confirm")).toBeEnabled({ timeout: 120_000 });
  await trusted.locator("#confirm").click({ noWaitAfter: true });
  if (keyPending) {
    const key = await keyPending;
    await key.waitForURL(/trusted-preview\.html$/u);
    await key.getByLabel("API 密钥", { exact: true }).fill("synthetic-bibliography-engineering-key");
    await key.locator("#confirm").click();
  }
};
const seedLiterature = async () => {
  server = createServer(async (request, response) => {
    try {
      if (request.method === "GET") { response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify({ data: [{ id: "synthetic-model" }] })); return; }
      let raw = "";
      for await (const chunk of request) { raw += String(chunk); assert.ok(raw.length < 4_194_304); }
      const call = literatureProtocolReply(JSON.parse(raw));
      (report.syntheticToolCalls ??= []).push(call?.name ?? "final");
      const delta = call ? { tool_calls: [{ index: 0, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] } : { content: "Synthetic source quotations are saved for author review; no scientific quality is established." };
      const event = (delta, finish_reason) => `data: ${JSON.stringify({ id: "synthetic-bibliography", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      response.writeHead(200, { "content-type": "text/event-stream" }); response.write(event(delta, null)); response.end(event({}, call ? "tool_calls" : "stop") + "data: [DONE]\n\n");
    } catch (error) { report.errors.push("synthetic-peer:" + String(error)); response.destroy(); }
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  report.syntheticPort = server.address().port;
  await (await projectSection(page, "研究任务")).click();
  await ensureHostPanel(page); const details = page.locator("details").filter({ hasText: "外部助手接入与能力" }).first();
  if (!await details.evaluate((n) => n.open)) await details.locator("summary").click();
  await click(page, "发现本机入口");
  const card = page.getByRole("region", { name: "Pi CLI", exact: true });
  await expect(card).toBeVisible({ timeout: 120_000 });
  const select = card.getByRole("button", { name: "选择用于候选交接", exact: true });
  if (await select.count() && await select.isEnabled()) await select.click();
  await page.getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true }).fill(join(root, "apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  await trustedAction(() => click(card, "探测可用协议（不调用模型）"), ["pi-cli"]);
  await expect(card).toContainText("运行时可用，认证未配置", { timeout: 120_000 });
  await card.getByText("本次会话的网络与 API 凭证", { exact: true }).click();
  await card.getByLabel("允许一个明确接收方（或本地合成服务）", { exact: true }).check();
  await card.getByLabel("接收方来源（不含路径）", { exact: true }).fill(`http://127.0.0.1:${report.syntheticPort}`);
  await card.getByLabel("请求模型标识（实际模型未经核验）", { exact: true }).fill("synthetic-model");
  await card.getByLabel("最长连接窗口（毫秒，1–300000）", { exact: true }).fill("300000");
  await card.getByLabel("在独立原生窗口输入自己的 API 密钥（当前联网配方必需）", { exact: true }).check();
  await trustedAction(() => click(card, "原生确认后使用此会话配置"), ["本地合成工程服务"], true);
  await expect(card).toContainText("可运行（任务须批准）", { timeout: 120_000 });
  await click(card, "选为任务执行 Host（需单独授权与能力核验）");
  report.literature = await addAdoptedLiteratureToManuscriptProject({ app, page, root, area, trustedAction,
    originalTitle: "合成来源甲-访谈原文.md", originalText: "合成原文甲：研究者在有限情境中通过访谈记录到改善；该观察不能证明因果。\n",
    additionalOriginals: [
      { title: "合成来源乙-仅摘要.md", text: "合成摘要乙：群体报告满意度提高。只提供摘要，没有全文、方法和因果核验。\n", scope: "abstract" },
      { title: "合成来源丙-未绑定.md", text: "合成原文丙：另一情境出现不同观察，结论不能推广；此来源保持没有书目绑定。\n" },
    ],
  });
  await checkpoint("synthetic-literature-adopted");
};
const syntheticEntries = (updated = false) => [
  { id: updated ? "synthetic-alpha-published" : "synthetic-alpha", "citation-key": updated ? "alpha-published" : "same-key", type: "article-journal", title: updated ? "合成访谈改善观察 修订版" : "合成访谈改善观察", author: [{ family: "张", given: "明" }, { family: "Roe", given: "Jane" }, { literal: "合成研究协作组" }], issued: { "date-parts": [[updated ? 2026 : 2024, 5, 3]] }, "container-title": "合成方法期刊", volume: "12", issue: "2", page: "10-19", DOI: updated ? "10.1234/synthetic-alpha-published" : "10.1234/synthetic-alpha", URL: "https://example.invalid/synthetic-alpha", note: "工程验收合成条目，不是真实研究文献" },
  { id: "synthetic-beta", "citation-key": "beta-abstract", type: "report", title: "合成摘要满意度观察", author: [{ literal: "Synthetic Abstract Collective 合成摘要组" }], publisher: "合成资料中心", URL: "https://example.invalid/abstract-only", note: "无年份、无 DOI，只有摘要" },
  { id: "synthetic-conflicting-key", "citation-key": "same-key", type: "article-journal", title: "同 citekey 的另一份合成记录", author: [{ literal: "Conflict Group" }], issued: { "date-parts": [[2023]] }, DOI: "10.1234/synthetic-other" },
  { id: "synthetic-same-doi-other-version", "citation-key": "alpha-preprint", type: "article", title: "相同 DOI 的另一个合成版本", author: [{ family: "张", given: "明" }], issued: { "date-parts": [[2022]] }, DOI: "10.1234/synthetic-alpha", version: "preprint" },
];
const importBibliography = async (updated = false) => {
  await (await projectSection(page, "研究任务")).click();
  const records = syntheticEntries(updated), inputDigest = sha(Buffer.from(JSON.stringify(records)));
  let reused;
  const before = await command("materials");
  for (const candidate of before.candidates.filter((c) => c.material.name === "书目记录.json")) {
    const source = await command("material_source", { candidateId: candidate.id });
    if (JSON.parse(source.text).inputDigest === inputDigest) { reused = candidate; break; }
  }
  await ensureTaskWorkflow(page, "research");
  const workflow = page.locator("#research-workflow-inputs");
  if (!await workflow.evaluate((n) => n.open)) await workflow.locator(":scope > summary").click();
  const details = page.getByText("文献格式交换与元数据核对", { exact: true }).locator("..");
  if (!await details.evaluate((n) => n.open)) await details.locator("summary").first().click();
  await details.getByLabel("交换格式", { exact: true }).selectOption("csl-json");
  await writeFile(join(output, updated ? "合成书目修订输入.json" : "合成书目原始输入.json"), JSON.stringify(records, null, 2));
  await details.getByLabel("原始条目", { exact: true }).fill(JSON.stringify(records));
  if (!reused) {
    await click(details, "保存书目候选并检查冲突");
    await expect(details).toContainText(updated ? "冲突与不同版本关系" : "同 DOI 不同记录或版本");
  }
  await (await projectSection(page, "材料与来源")).click();
  const listed = await command("materials"), candidates = listed.candidates.filter((c) => c.material.name === "书目记录.json");
  assert.ok(candidates.length > 0);
  const candidate = reused ?? candidates.at(-1);
  if (updated) await page.locator(".material-panel > label > select").selectOption(report.bibliographyV1.artifactId);
  const row = page.locator(".kernel-review-list li").nth(listed.candidates.findIndex((c) => c.id === candidate.id));
  await click(row, "准备采纳审议");
  await review(updated ? "append_revision" : "register_material", updated ? "bibliography-v2-adopted" : "bibliography-v1-adopted");
  const materials = await command("materials");
  const artifact = updated ? materials.artifacts.find((a) => a.id === report.bibliographyV1.artifactId) : materials.artifacts.find((a) => a.revisions.some((r) => r.managedMaterial?.candidateId === candidate.id));
  assert.ok(artifact);
  const source = await command("material_source", { artifactId: artifact.id, revisionId: artifact.activeRevisionId });
  const bundle = JSON.parse(source.text);
  return { artifactId: artifact.id, revisionId: artifact.activeRevisionId, entries: bundle.entries, conflicts: bundle.conflicts };
};
const bibliographySection = () => panel().locator(".manuscript-bibliography-section");
const selectBibliography = async (reference, bibliography, entryKey) => {
  const details = bibliographySection().locator(".manuscript-bibliography-reference").filter({ hasText: reference.id });
  if (!await details.evaluate((n) => n.open)) await details.locator(":scope > summary").click();
  const entry = bibliography.entries.find((e) => e.citekey === entryKey);
  assert.ok(entry);
  await details.getByLabel(`为 ${reference.sourceName} 选择书目条目`, { exact: true }).selectOption(`${bibliography.artifactId}\u001f${bibliography.revisionId}\u001f${entry.id}`);
  await details.getByLabel(`书目对应说明 ${reference.sourceName}`, { exact: true }).fill("研究者合成核对：此确切条目对应本次选定的原文材料，元数据不能证明论文结论或全文访问。" + " 保留原文定位与证据限制。".repeat(8));
  return details;
};
const preserveContent = (before, after) => {
  assert.deepEqual(after.manuscript.sections, before.manuscript.sections);
  assert.deepEqual(after.manuscript.selection, before.manuscript.selection);
  assert.deepEqual(after.manuscript.references.map(({ bibliographyBinding, bibliographyProjection, authors, title, year, doi, missingFields, ...rest }) => rest), before.manuscript.references.map(({ bibliographyBinding, bibliographyProjection, authors, title, year, doi, missingFields, ...rest }) => rest));
};
const adoptManuscriptDraft = async (name) => {
  await panel().getByLabel("采纳理由", { exact: true }).fill("采纳合成书目对应；原文、作者正文、Results 和图形保持。" + name);
  await click(panel(), "准备正式采纳 Review");
  await review("append_revision", name);
  await openManuscript();
  return current();
};
const saveBindingDraft = async (name) => {
  const before = await read();
  await click(bibliographySection(), "保存所选对应为稿件草稿");
  let after;
  await expect.poll(async () => { after = await read(); return after.manuscript.draftId !== before.manuscript.draftId; }, { timeout: 120_000 }).toBe(true);
  preserveContent(before, after);
  report[name] = { draftId: after.manuscript.draftId, version: after.manuscript.version };
  await checkpoint(name);
  return after;
};
const prepareAndSaveExports = async (adopted, prefix) => {
  const handoff = panel().locator(".manuscript-handoff-section");
  await click(handoff, "读取已采纳版本");
  await handoff.getByLabel("选择稿件采纳版本", { exact: true }).selectOption(adopted.manuscript.draftId);
  await handoff.getByLabel("将 DOCX 加入交接包", { exact: true }).check();
  await handoff.getByLabel("将 PDF 加入交接包", { exact: true }).check();
  await click(handoff, "读取导出内容与限制");
  await expect(handoff.locator(".manuscript-export-source-preview")).toBeVisible({ timeout: 120_000 });
  await expect(handoff.locator(".manuscript-handoff-preview")).toBeVisible({ timeout: 120_000 });
  const bibliographies = handoff.getByRole("group", { name: "选择附加文件", exact: true }).locator("label").filter({ hasText: /本稿所引书目-/u }).locator("input[type=checkbox]");
  const count = await bibliographies.count();
  assert.ok(count >= 3, "The used bibliography subset must have optional standard exports.");
  for (let i = 0; i < count; i++) await bibliographies.nth(i).check();
  await click(handoff, "读取导出内容与限制");
  await click(handoff, "生成所选格式");
  await expect(handoff.getByTestId("manuscript-export-preparation")).toBeVisible({ timeout: 120_000 });
  const paths = {};
  for (const [format, name] of [["docx", "保存 DOCX"], ["pdf", "保存 PDF"], ["zip", "保存包含所选格式的交接包"]]) {
    const path = join(output, `${prefix}.${format}`);
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, path);
    await click(handoff, name);
    await expect.poll(() => stat(path).then((s) => s.size, () => 0), { timeout: 120_000 }).toBeGreaterThan(100);
    paths[format] = path;
  }
  const files = unzipSync(await readFile(paths.zip));
  for (const [name, data] of Object.entries(files)) if (/\.(?:md|json|bib|ris)$/iu.test(name)) await writeFile(join(output, prefix + "-" + name.replaceAll("/", "_")), data);
  const xml = Buffer.from(unzipSync(await readFile(paths.docx))["word/document.xml"]).toString("utf8");
  for (const reference of adopted.manuscript.references.filter((r) => r.bibliographyBinding)) {
    assert.ok(xml.includes(reference.title));
    for (const author of reference.authors) assert.ok(xml.includes(author));
  }
  assert.ok(xml.includes("No adopted bibliography entry") || xml.includes("metadata missing"));
  paths.docxDigest = sha(await readFile(paths.docx)); paths.pdfDigest = sha(await readFile(paths.pdf));
  report[prefix] = paths;
  await checkpoint(prefix + "-exports-verified");
  return paths;
};
const appearance = async (name, focus) => {
  report.appearance ??= [];
  for (const english of [false, true]) {
    await switchLanguage(page, english ? "en" : "zh-CN");
    for (const [theme, zh, en] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) for (const width of [1100, 1440]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 1000), width);
      await openPreferences(page);
      await page.getByRole("radio", { name: english ? en : zh, exact: true }).check();
      await click(page, english ? "Apply appearance" : "应用外观");
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      await focus.scrollIntoViewIfNeeded(); await focus.focus(); await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement !== document.body));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), "Horizontal overflow: " + name + "/" + english + "/" + theme + "/" + width);
      await screenshot(`${name}-${english ? "en" : "zh"}-${theme}-${width}-200`);
      const diff = bibliographySection().locator(".manuscript-bibliography-diff .manuscript-diff-columns").first();
      if (await diff.count()) { await diff.scrollIntoViewIfNeeded(); await screenshot(`${name}-${english ? "en" : "zh"}-${theme}-${width}-200-diff`); }
      report.appearance.push({ state: name, english, theme, width, fontPercent: 200 });
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }
  }
  await switchLanguage(page, "zh-CN");
  await openPreferences(page); await page.getByRole("radio", { name: "浅色", exact: true }).check(); await click(page, "应用外观");
};
const bindingJourney = async () => {
  if (!report.bibliographyV1) { report.bibliographyV1 = await importBibliography(); await checkpoint("adopted-bibliography-ready"); }
  await openManuscript();
  const baseline = await current(), first = baseline.manuscript.references.find((r) => r.sourceName === "合成来源甲-访谈原文.md"), second = baseline.manuscript.references.find((r) => r.sourceName === "合成来源乙-仅摘要.md"), unbound = baseline.manuscript.references.find((r) => r.sourceName === "合成来源丙-未绑定.md");
  assert.ok(first && second && unbound);
  if (!report.boundAdoption) {
    await click(bibliographySection(), "读取已采纳书目");
    await selectBibliography(first, report.bibliographyV1, "same-key");
    await selectBibliography(second, report.bibliographyV1, "beta-abstract");
    await click(bibliographySection(), "预览所选对应");
    await expect(bibliographySection().locator(".manuscript-bibliography-diff")).toBeVisible();
    await expect(bibliographySection()).toContainText("citekey_conflict");
    await screenshot("binding-before-cancel");
    await click(bibliographySection(), "取消书目对应");
    assert.deepEqual((await current()).adoption, baseline.adoption);
    const editor = panel().locator(".manuscript-section textarea").first(), original = await editor.inputValue();
    await editor.fill(original + " UNSAVED_BIBLIOGRAPHY_CANCELLATION_CHECK");
    await expect(bibliographySection().getByRole("button", { name: "预览所选对应", exact: true })).toBeDisabled();
    assert.equal(await editor.inputValue(), original + " UNSAVED_BIBLIOGRAPHY_CANCELLATION_CHECK");
    assert.deepEqual((await current()).adoption, baseline.adoption);
    await editor.fill(original);
    await click(panel(), "保存稿件草稿");
    await click(bibliographySection(), "读取已采纳书目");
    await selectBibliography(first, report.bibliographyV1, "same-key");
    await selectBibliography(second, report.bibliographyV1, "beta-abstract");
    await click(bibliographySection(), "预览所选对应");
    await appearance("bibliography-binding-conflict-preview", bibliographySection().locator(".manuscript-bibliography-reference select").first());
    const saved = await saveBindingDraft("bindingDraft");
    assert.equal(saved.manuscript.references.filter((r) => r.bibliographyBinding).length, 2);
    report.boundAdoption = await adoptManuscriptDraft("bibliography-binding-adopted");
    preserveContent(baseline, report.boundAdoption);
    await writeFile(join(output, "绑定后稿件.md"), report.boundAdoption.markdown);
    await shutdown(); await launch(); await openManuscript();
    assert.deepEqual((await current()).manuscript, report.boundAdoption.manuscript);
    await checkpoint("binding-survives-desktop-reopen");
  }
  if (!report["绑定后稿件"]) await prepareAndSaveExports(report.boundAdoption, "绑定后稿件");
  if (!report.bibliographyV2) { report.bibliographyV2 = await importBibliography(true); await checkpoint("bibliography-revision-ready"); }
  const retained = await command("manuscript_bibliography_choices", { manuscriptId, draftId: report.boundAdoption.manuscript.draftId });
  assert.ok(retained.bibliographies.find((b) => b.artifactId === report.bibliographyV1.artifactId && b.revisionId === report.bibliographyV1.revisionId)?.entries.some((entry) => entry.conflicts.length > 0), "The pinned historical bibliography must retain its original conflicts.");
  await openManuscript();
  if (!report.updatedAdoption) {
    await click(bibliographySection(), "读取已采纳书目");
    await expect(bibliographySection()).toContainText("新");
    await selectBibliography(first, report.bibliographyV2, "alpha-published");
    await click(bibliographySection(), "预览所选对应");
    await expect(bibliographySection().locator(".manuscript-bibliography-diff article")).toHaveCount(1);
    await appearance("bibliography-selective-update", bibliographySection().locator(".manuscript-bibliography-reference select").first());
    await saveBindingDraft("selectiveUpdateDraft");
    report.updatedAdoption = await adoptManuscriptDraft("single-bibliography-update-adopted");
    preserveContent(report.boundAdoption, report.updatedAdoption);
    const changed = report.updatedAdoption.manuscript.references.filter((r) => JSON.stringify(r) !== JSON.stringify(report.boundAdoption.manuscript.references.find((old) => old.id === r.id)));
    assert.deepEqual(changed.map((r) => r.id), [first.id]);
    assert.equal(report.updatedAdoption.manuscript.references.find((r) => r.id === second.id).bibliographyBinding.revisionId, report.bibliographyV1.revisionId);
    assert.equal(report.updatedAdoption.manuscript.references.find((r) => r.id === unbound.id).bibliographyBinding, undefined);
    await writeFile(join(output, "仅更新甲引用后的稿件.md"), report.updatedAdoption.markdown);
    const historical = await read(report.boundAdoption.manuscript.draftId);
    assert.deepEqual(historical.manuscript, report.boundAdoption.manuscript);
    await shutdown(); await launch(); await openManuscript();
    assert.deepEqual((await current()).manuscript, report.updatedAdoption.manuscript);
    await checkpoint("selective-update-and-history-survive-reopen");
  }
  if (!report["仅更新甲引用后的稿件"]) await prepareAndSaveExports(report.updatedAdoption, "仅更新甲引用后的稿件");
  report.final = await current();
  assert.deepEqual(report.final.manuscript, report.updatedAdoption.manuscript);
  assert.deepEqual(report.final.sourceStates, report.boundAdoption.sourceStates, "Metadata changes must not clear or invent source evidence states.");
  for (const [label, adopted] of [["historical", report.boundAdoption], ["current", report.updatedAdoption]]) {
    const projection = await command("manuscript_export_projection", { manuscriptId, draftId: adopted.manuscript.draftId, artifactId: adopted.adoption.artifactId, revisionId: adopted.adoption.revisionId });
    assert.deepEqual(projection.references, adopted.manuscript.references);
    report[label + "ExportAfterUpdate"] = { projectionHash: projection.projectionHash, identity: projection.identity, referenceIds: projection.references.map((r) => r.id), bibliographyBindings: projection.references.map((r) => r.bibliographyBinding ?? null) };
  }
  assert.equal(report.externalRequests.length, 0);
  assert.equal(report.errors.length, 0);
};
const wordRegression = async (path) => {
  const facts = JSON.parse(await readFile(join(area, "word-reflow-report.json"), "utf8"));
  assert.equal(facts.status, "complete");
  assert.equal(facts.processExited, true);
  assert.equal(facts.originalInputUnchanged, true);
  const formal = await current();
  assert.equal(formal.manuscript.draftId, report.updatedAdoption.manuscript.draftId);
  const external = panel().getByTestId("manuscript-external-panel");
  await click(external, "读取基线与已存候选");
  await external.getByLabel("导出时的确切本地基线", { exact: true }).selectOption(formal.manuscript.draftId);
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, path);
  await click(external, "选择外部 Markdown／DOCX");
  await expect(external).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  const digest = sha(await readFile(path));
  const candidate = (await command("manuscript_external_list", { manuscriptId })).candidates.find((c) => c.rawDigest === digest && c.baselineDraftId === formal.manuscript.draftId);
  assert.ok(candidate);
  const snapshot = await command("manuscript_external_read", { candidateId: candidate.candidateId });
  assert.equal(snapshot.comments.length, 1);
  assert.equal(snapshot.comments[0].mapping.blockId, facts.paragraphEdit.blockId);
  assert.equal(snapshot.comments[0].mapping.sectionId, facts.paragraphEdit.sectionId);
  assert.equal(snapshot.comments[0].mapping.status, "requires_confirmation");
  const compare = await command("manuscript_external_compare", { candidateId: candidate.candidateId, mappings: [] });
  const changed = compare.blocks.filter((b) => b.status !== "unchanged");
  assert.deepEqual(changed.map((b) => b.blockId), [facts.paragraphEdit.blockId]);
  const opinions = await command("workflow_opinions_docx_preview", { candidateId: candidate.candidateId });
  assert.equal(opinions.comments.length, 1);
  assert.equal(opinions.comments[0].mapping.blockId, facts.paragraphEdit.blockId);
  await expect(external.getByTestId("manuscript-external-comments")).toContainText(facts.bodyComment.commentText);
  await screenshot("bound-docx-body-edit-and-comment-location");
  const priorSavedId = snapshot.savedDraftIds?.at(-1);
  if (priorSavedId) {
    await external.getByLabel("恢复已保存的回流草稿", { exact: true }).selectOption(priorSavedId);
  } else {
    await external.getByLabel(`${facts.paragraphEdit.blockId} 修改选择`, { exact: true }).selectOption("external");
    await click(external, "保存所选修改为候选稿");
  }
  await expect(external.getByTestId("manuscript-external-saved")).toBeVisible({ timeout: 120_000 });
  const saved = await read(priorSavedId);
  assert.deepEqual(saved.manuscript.references, formal.manuscript.references);
  const changes = saved.manuscript.sections.flatMap((s) => s.blocks.filter((b) => JSON.stringify(b) !== JSON.stringify(formal.manuscript.sections.flatMap((s) => s.blocks).find((old) => old.id === b.id))));
  assert.deepEqual(changes.map((b) => b.id), [facts.paragraphEdit.blockId]);
  assert.equal(changes[0].text, changed[0].externalText);
  assert.ok(changes[0].text.includes(facts.paragraphEdit.marker.replaceAll("_", "\\_")), "DOCX plain text must retain the literal marker through Markdown escaping.");
  assert.equal((await current()).adoption.revisionId, formal.adoption.revisionId);
  report.wordRegression = { word: facts, candidateId: candidate.candidateId, comment: snapshot.comments[0], comparison: changed, savedDraftId: saved.manuscript.draftId, adoptedRevisionUnchanged: formal.adoption.revisionId };
  await checkpoint("bound-docx-external-edit-and-ordinary-comment-regression-passed");
};

try {
  await launch();
  const catalog = await command("manuscripts");
  const adopted = catalog.manuscripts.filter((m) => m.adoption);
  manuscriptId = report.citedManuscriptId ?? adopted[0].manuscriptId;
  report.manuscriptId = manuscriptId;
  const baseline = await current().catch(() => read());
  report.baseline ??= baseline;
  await writeFile(join(output, "原项目正式稿.md"), report.baseline.markdown);
  await openManuscript();
  await screenshot("baseline");
  await checkpoint("baseline-read");
  if (!process.argv.includes("--baseline-only")) {
    if (!report.literature) await seedLiterature();
    if (!report.citedManuscriptId) {
      await openManuscript();
      await click(panel(), "新建另一份稿件");
      const catalog = await command("manuscripts");
      const results = catalog.sources.find((s) => s.kind === "results" && s.current && s.available && s.adopted);
      await panel().getByLabel("稿件标题", { exact: true }).fill("合成资料的书目关联与选择更新验收");
      await panel().getByLabel("稿件语言（与界面语言分开）", { exact: true }).fill("zh-CN");
      await panel().locator(".manuscript-source-option").filter({ hasText: report.literature.literature.revisionId }).getByRole("radio").check();
      if (results) await panel().locator(".manuscript-source-option").filter({ hasText: results.revisionId }).getByRole("radio").check();
      await click(panel(), "建立可编辑稿件");
      await expect(panel().getByRole("heading", { name: "章节结构", exact: true })).toBeVisible({ timeout: 120_000 });
      const latest = (await command("manuscripts")).manuscripts.find((m) => m.title === "合成资料的书目关联与选择更新验收");
      manuscriptId = latest.manuscriptId;
      report.citedManuscriptId = manuscriptId;
      const figures = panel().locator(".manuscript-figure-insert");
      await click(figures, "读取已采纳图形版本");
      const options = figures.getByLabel("选择确切已采纳图形版本", { exact: true }).locator("option:not([disabled])");
      const figureValue = await options.nth(1).getAttribute("value");
      if (figureValue) {
        await figures.getByLabel("选择确切已采纳图形版本", { exact: true }).selectOption(figureValue);
        const target = figures.getByLabel("选择图形插入章节", { exact: true });
        await target.selectOption(await target.locator("option").nth(1).getAttribute("value"));
        await click(figures, "插入该已采纳图形");
        await checkpoint("frozen-figure-added-to-cited-manuscript");
        await click(panel(), "保存稿件草稿");
      }
      await panel().getByLabel("采纳理由", { exact: true }).fill("合成工程验收：保留三份实际原文、访问范围和精确定位；不声明科学有效性。");
      await click(panel(), "准备正式采纳 Review");
      await review("register_material", "cited-manuscript-adopted");
    }
    const pendingCited = await read();
    if (!pendingCited.adoption && !report.citedBaseline) {
      await openManuscript();
      const discussion = pendingCited.manuscript.sections.find((s) => s.kind === "discussion");
      const section = panel().locator(".manuscript-section").filter({ hasText: discussion.blocks[0].id });
      await section.locator("textarea").first().fill("合成作者说明：本稿只用于核对书目信息与实际材料对应，不能把元数据完整性当作研究有效性。 Synthetic author content keeps source evidence and bibliography identity separate; no research claim is verified.\n\n|合成项目|演示数值|\n|---|---|\n|手工排版样例|2.5|");
      await click(panel(), "保存稿件草稿");
      const refreshed = await read();
      if (!refreshed.manuscript.sections.some((s) => s.blocks.some((b) => b.figureRef))) {
        const figures = panel().locator(".manuscript-figure-insert");
        await click(figures, "读取已采纳图形版本");
        const select = figures.getByLabel("选择确切已采纳图形版本", { exact: true });
        await select.selectOption(await select.locator("option:not([disabled])").nth(1).getAttribute("value"));
        const target = figures.getByLabel("选择图形插入章节", { exact: true });
        await target.selectOption(await target.locator("option").filter({ hasText: /Results/u }).getAttribute("value"));
        await click(figures, "插入该已采纳图形"); await click(panel(), "保存稿件草稿");
      }
      await panel().getByLabel("采纳理由", { exact: true }).fill("合成引用与书目验收基线：保留实际原文、访问范围、既有 Results 和冻结图形。");
      await click(panel(), "准备正式采纳 Review");
      await review("register_material", "cited-manuscript-adopted");
    }
    const cited = await current();
    assert.ok(cited.manuscript.references.length >= 3, "Synthetic cited manuscript needs bound, unbound, and unselected-update source identities.");
    report.citedBaseline ??= cited;
    await writeFile(join(output, "绑定前稿件.md"), report.citedBaseline.markdown);
    await checkpoint("cited-baseline-ready");
    if (!process.argv.includes("--seed-only")) await bindingJourney();
    if (option("word-docx")) await wordRegression(resolve(option("word-docx")));
  }
  report.passed = true;
} catch (error) {
  report.failure = error.stack ?? String(error);
  if (page) { report.failureView = { url: page.url(), text: (await page.locator("body").innerText().catch(() => "")).slice(-18000) }; await screenshot("failure").catch(() => {}); }
  process.exitCode = 1;
} finally {
  await shutdown().catch((error) => { report.cleanupError = String(error); process.exitCode = 1; });
  if (server) { server.closeAllConnections(); await new Promise((done) => server.close(done)); }
  await checkpoint(report.passed ? "passed" : "failed");
}
