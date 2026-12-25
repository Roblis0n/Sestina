import { projectSection, ensureTaskWorkflow, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect as baseExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

// Only the built app's visible controls perform mutations. IPC is used here
// exclusively to inspect the exact records after each user-visible action.
const expect = baseExpect.configure({ timeout: 120_000 });
const root = resolve(import.meta.dirname, "../..");
const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const area = resolve(option("area") ?? join(root, ".tmp/agent-cycle/manuscript-author-evidence-20261030/final-journey"));
const baseline = join(root, ".tmp/agent-cycle/author-matrix-20261030/final-journey");
const project = join(area, "合成作者正文项目"), profile = join(area, "profile"), output = join(area, "交付样例"), reportPath = join(area, "report.json");
const executable = resolve(option("electron") ?? join(root, "apps/desktop/node_modules/electron/dist/electron.exe"));
const title = "合成作者论证与确切证据";
const paragraphA = "正文和附录分别描述有限的相关现象与检查范围；不同书目版本可能解释同一材料，不能将二者默认为同一记录。";
const paragraphB = "摘要提出一种暂时相关，但并不能证实所有人都有效；第二处正文提供不同上下文，仍需进一步检验。";
const oldReport = JSON.parse(await readFile(join(baseline, "report.json"), "utf8"));
const require = createRequire(join(root, "packages/core/package.json"));
const { unzipSync } = require("fflate");
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const sha = data => createHash("sha256").update(data).digest("hex");
await mkdir(area, { recursive: true }); await mkdir(output, { recursive: true });
const exists = await stat(project).then(() => true, () => false);
const report = await readFile(reportPath, "utf8").then(JSON.parse, () => null);
if (exists && !report) throw Error("existing_synthetic_project_preserved_without_report");
if (!exists) await cp(join(baseline, "合成作者证据矩阵项目"), project, { recursive: true, force: false, errorOnExist: true });
const result = report ?? { project, output, sourceProject: oldReport.project, passed: false, stage: "copied", receipts: [], screenshots: [], pids: [], shutdowns: [], errors: [], externalRequests: [], mainFetchAttempts: [] };
if (result.failure) { (result.previousFailures ??= []).push({ stage: result.stage, error: result.failure }); delete result.failure; }
result.passed = false;
result.build = { main: sha(await readFile(join(root, "apps/desktop/dist/main.cjs"))), renderer: sha(await readFile(join(root, "apps/desktop/dist/client/index.html"))) };
let app, page, handle, manuscriptId = result.manuscriptId;
const checkpoint = async stage => { result.stage = stage; await writeFile(reportPath, JSON.stringify(result, null, 2)); process.stdout.write(`${stage}\n`); };
await checkpoint(result.stage);
const allowedReads = new Set(["manuscripts", "manuscript_read", "manuscript_author_evidence_choices", "manuscript_check_updates", "manuscript_handoff_preview", "manuscript_export_projection", "workflow_register_read", "workflow_author_matrix_open", "workflow_author_matrix_read", "materials", "material_source", "agent_list", "read"]);
const read = async (action, input) => {
  assert.ok(allowedReads.has(action), `read-only action: ${action}`);
  return page.evaluate(async ({ action, input }) => {
    const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const request = { action, projectId: session.projectId, sessionGeneration: session.sessionGeneration, ...(action === "read" ? { reviewId: input } : input === undefined ? {} : { input }) };
    for (let n = 0; n < 60; n++) {
      const response = await window.sestinaDesktop.commands[action](request);
      if (response.ok) return response.value;
      if (response.error.code !== "confirmation_in_progress") throw Error(JSON.stringify(response.error));
      await new Promise(done => setTimeout(done, 100));
    }
    throw Error("confirmation_did_not_settle");
  }, { action, input });
};
const click = async (scope, name) => {
  const control = scope.getByRole("button", { name, exact: true });
  await expect(control).toHaveCount(1); await control.scrollIntoViewIfNeeded(); await expect(control).toBeEnabled(); await control.click({ noWaitAfter: true });
};
const panel = () => page.locator(".manuscript-panel");
const blockFor = id => panel().locator(".manuscript-block").filter({ hasText: id });
const manuscript = draftId => read("manuscript_read", { manuscriptId, ...(draftId ? { draftId } : {}) });
const screenshot = async (name, target = page) => {
  await target.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const png = await app.evaluate(async ({ BrowserWindow }, url) => (await BrowserWindow.getAllWindows().find(win => win.webContents.getURL() === url).capturePage()).toPNG().toString("base64"), target.url());
  const path = join(area, `${name}.png`); await writeFile(path, Buffer.from(png, "base64")); result.screenshots.push(path);
};
const launch = async () => {
  if (!await stat(executable).then(item => item.isFile(), () => false)) throw Error(`local_electron_runtime_missing:${executable}`);
  app = await _electron.launch({ executablePath: executable, chromiumSandbox: true,
    args: [join(root, "apps/desktop/dist/main.cjs"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"], env });
  handle = app.process(); result.pids.push({ pid: handle.pid, startedAt: new Date().toISOString(), profile });
  handle.stderr?.on("data", chunk => { result.stderr = ((result.stderr ?? "") + String(chunk)).slice(-12000); });
  await app.evaluate(() => { globalThis.__manuscriptFetchAttempts = []; globalThis.fetch = input => { globalThis.__manuscriptFetchAttempts.push(String(input)); throw Error("acceptance_network_blocked"); }; });
  page = await app.firstWindow(); page.setDefaultTimeout(120_000);
  page.on("pageerror", error => result.errors.push(error.message));
  page.on("request", request => { if (/^https?:/iu.test(request.url()) && !["localhost", "127.0.0.1", "sestina.local", "::1"].includes(new URL(request.url()).hostname)) result.externalRequests.push(request.url()); });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop)); await switchLanguage(page, "zh-CN");
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.restore(); window.setContentSize(1440, 1000); window.focus(); });
  try { await read("manuscripts"); } catch {
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
    await click(page, "选择文件夹"); await click(page, "打开项目");
    await expect((await projectSection(page, "研究任务"))).toBeVisible();
    await expect.poll(async () => { try { await read("manuscripts"); return true; } catch { return false; } }).toBe(true);
  }
  result.pids.push(...(await app.evaluate(({ app: instance }) => instance.getAppMetrics())).map(({ pid, creationTime, type }) => ({ pid, creationTime, type, profile })));
};
const shutdown = async () => {
  if (!app) return; const current = app, process = handle; app = undefined;
  result.mainFetchAttempts.push(...await current.evaluate(() => globalThis.__manuscriptFetchAttempts ?? []).catch(() => []));
  const metrics = await current.evaluate(({ app: instance }) => instance.getAppMetrics()).catch(() => []);
  result.pids.push(...metrics.map(({ pid, creationTime, type }) => ({ pid, creationTime, type, profile })));
  await current.evaluate(({ app: instance }) => instance.exit(0)).catch(() => {}); await current.close().catch(() => {});
  if (process.exitCode === null && process.signalCode === null) await Promise.race([once(process, "close"), new Promise(done => setTimeout(done, 7000))]);
  if (process.exitCode === null && process.signalCode === null) process.kill();
  if (process.exitCode === null && process.signalCode === null) await Promise.race([once(process, "close"), new Promise(done => setTimeout(done, 5000))]);
  assert.ok(process.exitCode !== null || process.signalCode !== null, "task-owned Electron must exit");
  await new Promise(done => setTimeout(done, 1000));
  const remaining = metrics.filter(({ pid }) => { try { globalThis.process.kill(pid, 0); return true; } catch { return false; } });
  result.shutdowns.push({ pid: process.pid, exitCode: process.exitCode, signalCode: process.signalCode, metrics, remaining });
};
const openManuscript = async () => {
  if (!page.url().includes("/project/manuscript")) await (await projectSection(page, "研究稿件")).click();
  await expect(panel()).toBeVisible();
  if (manuscriptId) {
    const entry = (await read("manuscripts")).manuscripts.find(item => item.manuscriptId === manuscriptId); assert.ok(entry);
    const button = panel().locator(".manuscript-list").getByRole("button", { name: entry.title, exact: true });
    if (await button.getAttribute("aria-pressed") !== "true") await click(panel().locator(".manuscript-list"), entry.title);
    await expect(panel().getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
  }
};
const approve = async (kind, name) => {
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u);
  const id = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const before = (await read("read", id)).review;
  assert.equal(before.effectDraft?.payload?.kind ?? before.effectDraft?.kind, kind);
  const next = app.waitForEvent("window", { timeout: 120_000 }); await click(page, "确认并保存");
  const trusted = await next; await trusted.waitForURL(/trusted-preview\.html$/u);
  assert.equal(await trusted.evaluate(() => typeof window.sestinaDesktop), "undefined");
  await expect(trusted.locator("pre")).toContainText(kind); await screenshot(name, trusted);
  await trusted.locator("#confirm").click({ noWaitAfter: true });
  let after; await expect.poll(async () => { after = (await read("read", id)).review; return Boolean(after.terminalOutcome?.receiptId); }).toBe(true);
  result.receipts.push({ reviewId: id, kind, receiptId: after.terminalOutcome.receiptId });
};
const selectEvidence = async (blockId, matrix, selections, reason, kind = "synthesis", replace = []) => {
  const before = await manuscript(), block = blockFor(blockId), controls = block.locator("details.manuscript-author-selection");
  await expect(controls).toHaveCount(1); await controls.locator(":scope > summary").click();
  await click(controls, "读取已采纳作者矩阵");
  await controls.getByLabel("已采纳作者矩阵版本", { exact: true }).selectOption(`${matrix.artifactId}\u001f${matrix.revisionId}`);
  await click(controls, "读取所选矩阵行");
  await expect(controls.locator(".manuscript-author-row").first()).toBeVisible({ timeout: 20_000 });
  for (const selection of selections) {
    const row = controls.locator(".manuscript-author-row").filter({ has: page.getByRole("heading", { name: new RegExp(selection.rowId, "u") }) });
    await expect(row).toHaveCount(1);
    for (const quote of selection.quotes) {
      const excerpt = row.locator(".manuscript-author-excerpt").filter({ has: page.locator("blockquote", { hasText: quote }) });
      await expect(excerpt).toHaveCount(1); await excerpt.getByRole("checkbox").check();
    }
    await row.getByLabel(`采用证据行 ${selection.rowId} 的理由`, { exact: true }).fill(selection.reason);
  }
  for (const prior of replace) {
    const group = controls.getByRole("group", { name: "选择要由新摘录替换的旧关系（可留空）", exact: true });
    const label = group.locator("label").filter({ hasText: prior.rowId }).filter({ hasText: prior.quote });
    await expect(label).toHaveCount(1); await label.getByRole("checkbox").check();
  }
  await controls.getByLabel("本段作者文字类型", { exact: true }).selectOption(kind);
  await controls.getByLabel("材料之间的关系及本段判断", { exact: true }).fill(reason);
  await click(controls, "预览本段证据与书目关系");
  await expect(controls.locator(".manuscript-author-diff")).toBeVisible();
  for (const selection of selections) for (const quote of selection.quotes) await expect(controls.locator(".manuscript-author-diff")).toContainText(quote);
  await screenshot(`绑定预览-${blockId.slice(-8)}-${result.receipts.length}`);
  await click(controls, "保存本段证据关系");
  let after; await expect.poll(async () => { after = await manuscript(); return after.manuscript.draftId !== before.manuscript.draftId; }).toBe(true);
  return after;
};
const adoptManuscript = async (kind, name) => {
  await panel().getByLabel("采纳理由", { exact: true }).fill("合成验收：确认本稿作者文字、已选原文与书目关系，解释仍待检验。");
  await click(panel(), "准备正式采纳 Review"); await approve(kind, name); await openManuscript();
  let adopted; await expect.poll(async () => { adopted = await manuscript(); return Boolean(adopted.adoption); }).toBe(true);
  return adopted;
};
const verifyPdfText = async (paths, adopted) => {
  const runtime = join(process.env.USERPROFILE, ".cache/codex-runtimes/codex-primary-runtime/dependencies"), python = join(runtime, "python/python.exe");
  const pdfText = execFileSync(python, ["-c", "import sys; from pypdf import PdfReader; r=PdfReader(sys.argv[1]); print('\\n'.join(p.extract_text() or '' for p in r.pages))", paths.pdf],
    { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" }, maxBuffer: 20_000_000 });
  paths.pdfText = paths.pdfText ?? join(output, `${paths.prefix}-PDF提取文字.txt`);
  await writeFile(paths.pdfText, pdfText, "utf8");
  const normalized = pdfText.replace(/\s/gu, "");
  const blocks = adopted.manuscript.sections.flatMap(section => section.blocks), numbers = new Map(adopted.manuscript.references.map((reference, index) => [reference.id, index + 1]));
  const cited = id => {
    const block = blocks.find(item => item.id === id); assert.ok(block);
    return block.citations.map(citation => `[${numbers.get(citation.referenceId)}]`).join("");
  };
  for (const [text, id] of [[paragraphA, result.blockIds.firstId], [paragraphB, result.blockIds.secondId]]) {
    assert.ok(normalized.includes(text.replace(/\s/gu, "") + cited(id)), `PDF paragraph or citation numbers missing: ${id}`);
  }
  for (const text of ["重复证据片段", "作者记录一种暂时的相关现象", "仅报告检查范围", ...adopted.manuscript.references.filter(ref => ref.bibliographyBinding).map(ref => ref.title)])
    assert.ok(normalized.includes(text.replace(/\s/gu, "")), `PDF reference or quotation missing: ${text}`);
  assert.ok(!normalized.includes(oldReport.expected.absentMarker.replace(/\s/gu, "")), "unselected material was included in PDF");
  paths.pdfTextHasParagraphs = [true, true]; paths.pdfCitationMarkers = [cited(result.blockIds.firstId), cited(result.blockIds.secondId)]; paths.pdfTextUtf8Verified = true;
};
const exportFiles = async (adopted, prefix) => {
  const handoff = panel().locator(".manuscript-handoff-section");
  await click(handoff, "读取已采纳版本"); await handoff.getByLabel("选择稿件采纳版本", { exact: true }).selectOption(adopted.manuscript.draftId);
  await handoff.getByLabel("将 DOCX 加入交接包", { exact: true }).check(); await handoff.getByLabel("将 PDF 加入交接包", { exact: true }).check();
  await click(handoff, "读取导出内容与限制");
  await expect(handoff.locator(".manuscript-export-source-preview")).toBeVisible();
  const subset = handoff.getByRole("group", { name: "选择附加文件", exact: true }).locator("label").filter({ hasText: /本稿所引书目-.*\.bib/u });
  const subsetCount = await subset.count();
  assert.ok(subsetCount > 0, "the handoff must offer cited bibliography subsets");
  for (let index = 0; index < subsetCount; index++) await subset.nth(index).getByRole("checkbox").check();
  await click(handoff, "读取导出内容与限制");
  await click(handoff, "生成所选格式");
  const prepared = handoff.getByTestId("manuscript-export-preparation"); await expect(prepared.getByRole("button", { name: "保存 DOCX", exact: true })).toBeVisible();
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); });
  await click(prepared, "保存 DOCX"); await expect(handoff).toContainText("已取消");
  const paths = {};
  for (const [format, name] of [["docx", "保存 DOCX"], ["pdf", "保存 PDF"], ["zip", "保存包含所选格式的交接包"]]) {
    const path = join(output, `${prefix}.${format}`);
    await app.evaluate(({ dialog }, target) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: target }); }, path);
    await click(prepared, name); await expect.poll(() => stat(path).then(item => item.size, () => 0)).toBeGreaterThan(100); paths[format] = path;
  }
  const archive = unzipSync(await readFile(paths.zip));
  const md = Buffer.from(archive["研究稿件.md"] ?? []), index = Buffer.from(archive["来源与运行索引.json"] ?? []);
  assert.ok(md.length && index.length, "handoff has Markdown and trace index");
  paths.md = join(output, `${prefix}.md`); paths.index = join(output, `${prefix}-来源索引.json`);
  await writeFile(paths.md, md); await writeFile(paths.index, index);
  const text = md.toString("utf8"), data = JSON.parse(index.toString("utf8"));
  const bibs = Object.entries(archive).filter(([name]) => name.endsWith(".bib"));
  assert.equal(bibs.length, subsetCount);
  const bibText = bibs.map(([, bytes]) => Buffer.from(bytes).toString("utf8")).join("\n");
  for (const reference of adopted.manuscript.references.filter(ref => ref.bibliographyBinding)) assert.ok(bibText.includes(reference.title), `cited bibliography missing ${reference.title}`);
  for (const excluded of ["仅有元数据的记录", "人工排除的记录", oldReport.expected.absentMarker]) assert.ok(!bibText.includes(excluded), `unselected content included in bibliography: ${excluded}`);
  const xml = Buffer.from(unzipSync(await readFile(paths.docx))["word/document.xml"] ?? []).toString("utf8");
  for (const value of [paragraphA, paragraphB, "重复证据片段", "作者记录一种暂时的相关现象", "仅报告检查范围"]) {
    assert.ok(text.includes(value), `markdown missing ${value}`); assert.ok(xml.includes(value), `docx missing ${value}`);
  }
  assert.ok(!text.includes(oldReport.expected.absentMarker) && !xml.includes(oldReport.expected.absentMarker) && !index.includes(oldReport.expected.absentMarker));
  assert.ok(data.authorEvidenceRows.length >= 3);
  const referenced = adopted.manuscript.references.filter(ref => ref.bibliographyBinding);
  assert.ok(referenced.length >= 3); for (const ref of referenced) { assert.ok(text.includes(ref.title)); assert.ok(xml.includes(ref.title)); }
  assert.equal(sha(await readFile(paths.docx)), sha(Buffer.from(archive["研究稿件.docx"] ?? [])));
  assert.equal(sha(await readFile(paths.pdf)), sha(Buffer.from(archive["研究稿件.pdf"] ?? [])));
  const runtime = join(process.env.USERPROFILE, ".cache/codex-runtimes/codex-primary-runtime/dependencies");
  const poppler = join(runtime, "native/poppler/Library/bin/pdftoppm.exe");
  paths.prefix = prefix; paths.pdfText = join(output, `${prefix}-PDF提取文字.txt`); await verifyPdfText(paths, adopted);
  const renderBase = join(output, `${prefix}-PDF页`); execFileSync(poppler, ["-png", "-r", "90", paths.pdf, renderBase], { timeout: 120_000 });
  paths.pdfRenderBase = renderBase;
  paths.digests = Object.fromEntries(await Promise.all(["docx", "pdf", "zip", "md", "index"].map(async key => [key, sha(await readFile(paths[key]))])));
  paths.entryNames = Object.keys(archive);
  await screenshot(`${prefix}-导出预览`); return paths;
};
const reviseMatrix = async matrixId => {
  await (await projectSection(page, "研究任务")).click(); await ensureTaskWorkflow(page, "research"); const outer = page.locator("#research-workflow-inputs");
  if (!await outer.evaluate(node => node.open)) await outer.locator(":scope > summary").click();
  const register = page.locator(".literature-register"); if (!await register.evaluate(node => node.open)) await register.locator(":scope > summary").click();
  await register.getByRole("button", { name: "作者整理证据", exact: true }).last().click();
  const author = page.locator(".author-evidence-matrix"); await expect(author).toContainText("来源：本地作者");
  const baselineDocument = JSON.parse((await read("material_source", { artifactId: oldReport.adoptedV2.artifactId, revisionId: oldReport.adoptedV2.revisionId })).text);
  const existing = await read("workflow_author_matrix_read", { matrixId });
  if (existing.document.rows[2].note !== "新版本只修订此行的作者笔记，原文位置与其他行保持。") {
    await author.getByLabel("作者笔记 3", { exact: true }).fill("新版本只修订此行的作者笔记，原文位置与其他行保持。");
    await click(author, "保存作者草稿"); await expect(author).toContainText("作者草稿已保存，尚未正式采纳。");
  }
  const pending = await read("workflow_author_matrix_read", { matrixId });
  if (pending.adopted.find(item => item.current)?.revisionId === oldReport.adoptedV2.revisionId) {
    await author.getByLabel("作者矩阵采纳理由", { exact: true }).fill("只更新所选行的作者笔记，保留原始摘录和其他行。");
    await click(author, "作者矩阵送入正式审议"); await approve("append_revision", "矩阵修订采纳");
  }
  const updated = await read("workflow_author_matrix_read", { matrixId });
  const version = updated.adopted.find(item => item.current); assert.ok(version);
  assert.equal(version.artifactId, oldReport.adoptedV2.artifactId); assert.notEqual(version.revisionId, oldReport.adoptedV2.revisionId);
  assert.equal(updated.document.rows[2].note, "新版本只修订此行的作者笔记，原文位置与其他行保持。");
  for (const i of [0, 1, 3]) assert.deepEqual(updated.document.rows[i], baselineDocument.rows[i]);
  return { version, before: baselineDocument, after: updated.document };
};

try {
  if (process.argv.includes("--verify-pdf-only")) {
    assert.ok(result.firstExport && result.secondExport && result.initialAdoption && result.updatedAdoption);
    await verifyPdfText(result.firstExport, result.initialAdoption); await verifyPdfText(result.secondExport, result.updatedAdoption);
    result.passed = true; await checkpoint("两版PDF正文与引文已核验");
  } else if (process.argv.includes("--export-current")) {
    assert.ok(result.updatedAdoption);
    await launch(); await openManuscript();
    const current = await manuscript(); assert.deepEqual(current.manuscript, result.updatedAdoption.manuscript);
    const delivery = await exportFiles(current, "最终构建-选择更新后");
    result.finalBuildExport = { ...delivery, build: result.build }; await shutdown();
    assert.deepEqual(result.externalRequests, []); assert.deepEqual(result.mainFetchAttempts, []);
    result.passed = true; await checkpoint("最终构建已重开并重新交付");
  } else {
  await launch(); await openManuscript();
  if (!manuscriptId) {
    await panel().getByLabel("稿件标题", { exact: true }).fill(title); await click(panel(), "建立可编辑稿件");
    let entry; await expect.poll(async () => { entry = (await read("manuscripts")).manuscripts.find(item => item.title === title); return Boolean(entry); }).toBe(true);
    manuscriptId = entry.manuscriptId; result.manuscriptId = manuscriptId; await checkpoint("稿件已建立");
  }
  await openManuscript(); let current = await manuscript();
  const firstSection = current.manuscript.sections.find(section => section.kind === "related_work"), secondSection = current.manuscript.sections.find(section => section.kind === "discussion");
  assert.ok(firstSection?.blocks[0] && secondSection?.blocks[0]);
  const firstId = firstSection.blocks[0].id, secondId = secondSection.blocks[0].id;
  result.blockIds = { firstId, secondId };
  if (!current.manuscript.sections.flatMap(section => section.blocks).some(block => block.text === paragraphA)) {
    await blockFor(firstId).getByLabel("作者可编辑文字", { exact: true }).fill(paragraphA);
    await blockFor(secondId).getByLabel("作者可编辑文字", { exact: true }).fill(paragraphB);
    const beforeId = current.manuscript.draftId; await click(panel(), "保存稿件草稿");
    await expect.poll(async () => { current = await manuscript(); return current.manuscript.draftId !== beforeId; }).toBe(true);
    await checkpoint("两段作者文字已保存");
  }
  const baseMatrix = oldReport.adoptedV2, rows = oldReport.draft.rows;
  const findBlock = (record, id) => record.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === id);
  if (!findBlock(current, firstId)?.authorEvidence) {
    current = await selectEvidence(firstId, baseMatrix, [
      { rowId: rows[1], quotes: ["重复证据片段", "仅报告检查范围"], reason: "采用同一文献的正文和附录证据，区分其范围。" },
      { rowId: rows[3], quotes: ["重复证据片段"], reason: "同一材料按另一确切书目版本单独使用。" },
    ], "将正文与附录的有限观察并列；不同书目版本分开确认。");
    await checkpoint("第一段证据已保存");
  }
  if (!findBlock(current, secondId)?.authorEvidence) {
    current = await selectEvidence(secondId, baseMatrix, [
      { rowId: rows[0], quotes: ["作者记录一种暂时的相关现象"], reason: "只采用摘要选文，不能据此推断普遍效应。" },
      { rowId: rows[2], quotes: ["重复证据片段"], reason: "采用正文的另一处位置作为比较。" },
    ], "摘要与正文不同位置提供有限依据；普遍有效仍是假设。", "hypothesis");
    await checkpoint("第二段证据已保存");
  }
  result.beforeReviewDraft = current.manuscript; await shutdown(); await launch(); await openManuscript();
  current = await manuscript(); assert.deepEqual(current.manuscript, result.beforeReviewDraft); await checkpoint("关闭重开保持稿件与绑定");
  if (!current.adoption) { current = await adoptManuscript("register_material", "稿件首次采纳"); result.initialAdoption = current; await checkpoint("稿件首次采纳完成"); }
  if (!result.uiSnapshot) {
    await shutdown();
    const snapshot = join(area, "首次采纳后视觉验收源项目");
    if (await stat(snapshot).then(() => true, () => false)) throw Error("existing_visual_snapshot_preserved");
    await cp(project, snapshot, { recursive: true, force: false, errorOnExist: true });
    result.uiSnapshot = snapshot; await checkpoint("已保存关闭后的界面验收源副本");
    await launch(); await openManuscript(); current = await manuscript();
  }
  if (!result.firstExport) { result.firstExport = await exportFiles(current, "首次采纳"); await checkpoint("首次交付已保存"); }
  if (!result.matrixUpdate) { result.matrixUpdate = await reviseMatrix(oldReport.draft.matrixId); await checkpoint("上游矩阵已修订并采纳"); }
  await openManuscript(); const beforeUpdate = await manuscript();
  const status = beforeUpdate.sourceStates.find(item => item.key.startsWith("author_matrix:") && item.selectedRevisionId === baseMatrix.revisionId);
  assert.ok(status && status.state === "newer_available", "the earlier matrix remains bound while its newer revision is visible");
  if (!result.updatedAdoption) {
    const beforeSecond = findBlock(beforeUpdate, secondId); const prior = beforeSecond.citations.find(citation => citation.authorEvidence?.rowId === rows[2]); assert.ok(prior);
    current = await selectEvidence(secondId, result.matrixUpdate.version, [{ rowId: rows[2], quotes: [prior.quote], reason: "重新确认修订后的该行关系，保留作者文字。" }],
      "摘要和正文仍只支持有限观察；作者假设继续等待检验。", "hypothesis", [{ rowId: rows[2], quote: prior.quote }]);
    assert.deepEqual(findBlock(current, firstId), findBlock(beforeUpdate, firstId));
    assert.equal(findBlock(current, secondId).text, beforeSecond.text);
    const afterSecond = findBlock(current, secondId);
    assert.ok(afterSecond.citations.some(citation => citation.authorEvidence?.rowId === rows[0] && citation.authorEvidence.matrixRef.revisionId === baseMatrix.revisionId));
    assert.ok(afterSecond.citations.some(citation => citation.authorEvidence?.rowId === rows[2] && citation.authorEvidence.matrixRef.revisionId === result.matrixUpdate.version.revisionId));
    result.afterRebinding = current.manuscript; await checkpoint("仅第二段指定关系已更新");
    current = await adoptManuscript("append_revision", "稿件更新采纳"); result.updatedAdoption = current; await checkpoint("更新稿件采纳完成");
  } else current = result.updatedAdoption;
  if (!result.secondExport) { result.secondExport = await exportFiles(current, "选择更新后"); await checkpoint("更新后交付已保存"); }
  assert.equal((await read("agent_list")).length, 0); await shutdown();
  assert.deepEqual(result.externalRequests, []); assert.deepEqual(result.mainFetchAttempts, []);
  result.passed = true; await checkpoint("全部交付检查完成");
  }
} catch (error) {
  result.failure = { message: String(error?.stack ?? error), url: page?.url() ?? null };
  if (app && page) {
    result.failure.alerts = await page.locator('[role="alert"]').allTextContents().catch(() => []);
    result.failure.body = (await page.locator("body").innerText().catch(() => "")).slice(0, 25_000);
    if (manuscriptId) result.failure.rawChoices = await read("manuscript_author_evidence_choices", { manuscriptId, draftId: (await manuscript()).manuscript.draftId,
      matrix: { artifactId: oldReport.adoptedV2.artifactId, revisionId: oldReport.adoptedV2.revisionId } }).catch(error => ({ error: String(error) }));
    await screenshot("失败现场").catch(() => {});
  }
  await checkpoint("失败待修正"); throw error;
} finally { await shutdown(); await checkpoint(result.stage); }
