import { _electron, expect as playwrightExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { once } from "node:events";

const expect = playwrightExpect.configure({ timeout: 30_000 });
const root = resolve(import.meta.dirname, "../.."),
  option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3),
  localeOnly = process.argv.includes("--locale-only"),
  uiOnly = localeOnly || process.argv.includes("--ui-only"),
  runId = new Date().toISOString().replace(/[:.]/g, "-"),
  area = resolve(option("area") ?? join(root, `.tmp/agent-cycle/windows-manuscript-documents-${runId}`)),
  existingProject = option("existing-project") ? resolve(option("existing-project")) : undefined,
  acceptedReportPath = option("accepted-report") ? resolve(option("accepted-report")) : undefined,
  project = existingProject ?? join(area, "合成研究项目"),
  runArea = join(area, `document-export-${runId}`),
  profile = join(uiOnly ? runArea : area, "profile"),
  reportPath = join(runArea, "report.json"),
  output = join(runArea, "exports"),
  report = {
    area,
    project,
    runArea,
    passed: false,
    stage: "prepare",
    screenshots: [],
    errors: [],
    requests: [],
    externalModelRequests: 0,
    additionalAnalysisRuns: 0,
    processShutdowns: [],
    cleanupErrors: [],
    wordRender: null,
    pdfRender: null,
  };

const python = option("python");
if (!uiOnly) assert.ok(python, "Pass --python=<workspace-bundled-python.exe> for independent PDF rendering and text checks.");
await mkdir(area, { recursive: true });
await mkdir(runArea, { recursive: false });
await mkdir(output, { recursive: true });

const source = resolve(
  option("source") ?? join(root, ".tmp/agent-cycle/windows-figures/同一合成研究项目"),
);
assert.ok(await stat(join(source, ".sestina", "state.sqlite")).then(() => true, () => false), `The verified synthetic project is missing: ${source}`);
if (existingProject) {
  assert.ok(acceptedReportPath, "Pass --accepted-report=<report.json> when reusing an adopted synthetic project.");
  assert.ok(await stat(join(project, ".sestina", "state.sqlite")).then(() => true, () => false), `The retained synthetic project is missing: ${project}`);
} else {
  assert.equal(await stat(join(project, ".sestina", "state.sqlite")).then(() => true, () => false), false,
    `Refusing to reuse a prior task copy with possible edits: ${project}. Choose a fresh --area.`);
  await cp(source, project, { recursive: true, errorOnExist: true, force: false });
}
const baselinePath = resolve(
  option("baseline") ?? join(root, ".tmp/agent-cycle/windows-figures/report.json"),
);
const baseline = JSON.parse(await readFile(baselinePath, "utf8"));
assert.equal(baseline.passed, true, "Use the previously passed synthetic project evidence as the source baseline.");
assert.equal(baseline.externalModelRequests, 0);
assert.equal(baseline.additionalPythonExecutions, 0);
const acceptedEvidence = acceptedReportPath ? JSON.parse(await readFile(acceptedReportPath, "utf8")) : undefined;
if (uiOnly) {
  assert.ok(existingProject && acceptedEvidence, "--ui-only/--locale-only requires --existing-project and --accepted-report from the completed adoption/export run.");
  assert.ok(acceptedEvidence.exportProjectionHash && acceptedEvidence.pdfPreviewPages > 1,
    "The retained evidence must include a successfully prepared, paginated PDF export.");
}
if (acceptedEvidence) {
  assert.equal(acceptedEvidence.manuscriptId, acceptedEvidence.longContentAdoption?.manuscriptId);
  assert.equal(acceptedEvidence.exportDraftId, acceptedEvidence.longContentAdoption?.draftId);
  assert.equal(acceptedEvidence.exportArtifactId, acceptedEvidence.longContentAdoption?.artifactId);
  assert.equal(acceptedEvidence.exportRevisionId, acceptedEvidence.longContentAdoption?.revisionId);
  for (const key of ["manuscriptId", "longContentAdoption", "exportDraftId", "exportArtifactId", "exportRevisionId", "exportMarkdownSha256", "figureRefs"]) {
    report[key] = acceptedEvidence[key];
  }
  report.parentAcceptanceReport = acceptedReportPath;
  report.mode = localeOnly ? "locale-only" : uiOnly ? "ui-only" : "full";
}

const require = createRequire(join(root, "packages/core/package.json"));
const { unzipSync } = require("fflate");
const wordHelper = join(root, "tests/agent-cycle/word-render-manuscript-docx.ps1");
const pdfHelper = join(root, "tests/agent-cycle/render-verify-manuscript-pdfs.py");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const paragraphMarkerStart = "SYNTHETIC_LONG_PARAGRAPH_BEGIN";
const paragraphMarkerEnd = "SYNTHETIC_LONG_PARAGRAPH_END";
const tableMarkerStart = "SYNTHETIC_LONG_TABLE_BEGIN";
const tableHeaderMarker = "SYNTHETIC_TABLE_HEADER_REPEAT";
const tableMarkerEnd = "SYNTHETIC_LONG_TABLE_ROW_060_END";
const unsavedMarker = "UNSAVED_EDIT_MUST_NOT_APPEAR_IN_EXPORT";
const contentMarkers = [
  paragraphMarkerStart,
  paragraphMarkerEnd,
  tableMarkerStart,
  tableHeaderMarker,
  tableMarkerEnd,
  "SYNTHETIC_LONG_IDENTIFIER_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ",
];
const longParagraph = [
  paragraphMarkerStart,
  ...Array.from(
    { length: 18 },
    (_, index) =>
      `段落片段 ${String(index + 1).padStart(2, "0")}：本次只用于分页和字符布局验收，保留中文标点、English terms, identifiers, and the author’s uncertainty. 观察记录仍是合成数据；没有额外的样本、分析或研究主张。`,
  ),
  `无空格长标识 SYNTHETIC_LONG_IDENTIFIER_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ，以及保留域名 https://example.invalid/sestina/${"long-path-segment-".repeat(16)}end。`,
  paragraphMarkerEnd,
].join(" ");
const longTable = [
  `**${tableMarkerStart}**`,
  "",
  `| ${tableHeaderMarker} | 合成组别 | 记录编号与长标识 | 作者说明 |`,
  "| --- | --- | --- | --- |",
  ...Array.from({ length: 60 }, (_, index) => {
    const row = String(index + 1).padStart(3, "0");
    const identifier = index === 36
      ? "SYNTHETIC_LONG_IDENTIFIER_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ"
      : `SYNTHETIC_RECORD_${row}`;
    const note = index === 59
      ? tableMarkerEnd
      : `合成行 ${row}；状态保留为未验证，不表示研究结论。`;
    return `| ${row} | ${index % 3 === 2 ? "缺失组" : index % 2 === 0 ? "A" : "B"} | ${identifier} | ${note} |`;
  }),
].join("\n");
const authoredBlockText = [
  "本节为工程分页验收夹具，单独采纳后再从同一确切版本导出。",
  longParagraph,
  longTable,
  "**SYNTHETIC_LONG_TABLE_CAPTION** 本表只用于验证真实 Word 表格、跨页表头与长标识换行。",
].join("\n\n");

let app;
let page;
const observePage = (target) => {
  target.on("pageerror", (error) => report.errors.push(error.message));
  target.on("request", (request) => {
    const url = request.url();
    if (/^https?:/i.test(url)) {
      try {
        const host = new URL(url).hostname.toLowerCase();
        if (!new Set(["localhost", "127.0.0.1", "::1", "sestina.local"]).has(host)) report.requests.push(url);
      } catch {
        report.requests.push(url);
      }
    }
  });
};
const command = async (action, input) =>
  page.evaluate(async ({ action, input }) => {
    const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const result = await window.sestinaDesktop.commands[action]({
      action,
      projectId: session.projectId,
      sessionGeneration: session.sessionGeneration,
      ...(input === undefined ? {} : { input }),
    });
    if (!result.ok) throw Error(JSON.stringify(result.error));
    return result.value;
  }, { action, input });

const checkpoint = async (stage) => {
  report.stage = stage;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  process.stdout.write(`${stage}\n`);
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readManuscript = async (draftId) =>
  command("manuscript_read", {
    manuscriptId: report.manuscriptId,
    ...(draftId ? { draftId } : {}),
  });
const panel = () => page.getByRole("region", { name: /^(研究稿件|Research manuscript)$/ });
const panelButton = (name) => panel().getByRole("button", { name, exact: true });
const clickPanelButton = async (name) => {
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().startsWith("sestina://"));
    if (!window) throw Error("The task-owned Research Room window is missing.");
    if (window.isMinimized()) window.restore();
    if (!window.isVisible()) window.show();
    window.setContentSize(1440, 1000);
    window.focus();
    window.webContents.focus();
  });
  const button = panelButton(name);
  await button.scrollIntoViewIfNeeded();
  await expect(button).toBeEnabled({ timeout: 120_000 });
  await button.focus();
  await expect(button).toBeFocused();
  await button.press("Enter");
};

const launch = async () => {
  app = await _electron.launch({
    executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"),
    chromiumSandbox: true,
    args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"],
    env,
  });
  report.processIds ??= [];
  report.processIds.push(app.process().pid);
  app.process().stderr?.on("data", (chunk) => {
    report.electronStderr = `${report.electronStderr ?? ""}${chunk}`.slice(-12_000);
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(45_000);
  observePage(page);
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.show();
    window.restore();
    window.setContentSize(1440, 1000);
    window.focus();
  });
  await page.waitForFunction(() => innerWidth === 1440 && window.innerHeight >= 950);
  if (await page.getByRole("button", { name: "EN", exact: true }).count()) {
    await page.getByRole("button", { name: "中文", exact: true }).click();
  }
};

const shutdown = async () => {
  if (!app) return;
  const current = app;
  const processHandle = current.process();
  app = undefined;
  await current.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
  await current.close().catch(() => {});
  if (processHandle.exitCode === null) {
    await Promise.race([once(processHandle, "close"), new Promise((done) => setTimeout(done, 5000))]);
  }
  if (processHandle.exitCode === null) processHandle.kill();
  if (processHandle.exitCode === null) {
    await Promise.race([once(processHandle, "close"), new Promise((done) => setTimeout(done, 5000))]);
  }
  const shutdownState = { pid: processHandle.pid, exitCode: processHandle.exitCode, signalCode: processHandle.signalCode };
  report.processShutdowns.push(shutdownState);
  if (shutdownState.exitCode === null && shutdownState.signalCode === null) {
    report.cleanupErrors.push(`Electron process ${processHandle.pid} did not exit after closing its owned app handle.`);
  }
};

const screenshot = async (name, target = page) => {
  await target.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const png = await app.evaluate(async ({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL() === url);
    if (!window) throw Error(`No BrowserWindow matches screenshot URL: ${url}`);
    return (await window.capturePage()).toPNG().toString("base64");
  }, target.url());
  const path = join(runArea, `${name}.png`);
  await writeFile(path, Buffer.from(png, "base64"));
  report.screenshots.push(path);
  return path;
};

const openProject = async () => {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible();
};

const openManuscript = async () => {
  await page.getByRole("button", { name: "研究稿件", exact: true }).click();
  const manuscriptPanel = panel();
  const catalog = await command("manuscripts");
  const item = catalog.manuscripts.find((entry) => entry.manuscriptId === report.manuscriptId);
  assert.ok(item, `The existing manuscript is missing: ${report.manuscriptId}`);
  await manuscriptPanel.locator(".manuscript-list").getByRole("button", { name: item.title, exact: true }).click();
  await expect(manuscriptPanel.getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
  return manuscriptPanel;
};

const createAndAdoptLongContent = async () => {
  const before = await readManuscript();
  assert.ok(before.adoption, "Start from a previously adopted manuscript revision.");
  assert.equal(before.adoption.revisionId, baseline.finalManuscript.adoption.revisionId, "Start from a fresh copy of the saved synthetic project.");
  assert.ok(!before.markdown.includes(paragraphMarkerStart), "The task project must be a fresh copy before adding pagination content.");
  const figureRefs = before.manuscript.sections.flatMap((section) => section.blocks)
    .filter((block) => block.kind === "figure")
    .map((block) => block.figureRef);
  assert.equal(figureRefs.length, 2, "The verified project should retain its two adopted figures.");
  report.manuscriptId = before.manuscript.manuscriptId;
  report.baseDraftId = before.manuscript.draftId;
  report.baseArtifactId = before.adoption.artifactId;
  report.baseRevisionId = before.adoption.revisionId;
  report.figureRefs = figureRefs;
  report.agentRunsBefore ??= (await command("agent_list")).map((run) => run.id).sort();

  const sectionSelector = panel().getByLabel("添加章节类型", { exact: true });
  await sectionSelector.selectOption("custom");
  const section = panel().locator(".manuscript-section").last();
  await section.getByLabel("章节标题", { exact: true }).fill("跨页导出验收 / Multi-page export acceptance");
  await section.getByLabel("作者可编辑文字", { exact: true }).fill(authoredBlockText);
  await expect(panel()).toContainText(tableMarkerEnd);
  await screenshot("long-paragraph-and-table-before-save");
  await clickPanelButton("保存稿件草稿");
  // Manuscript saving re-projects source and figure evidence in the Kernel and
  // can take longer than the ordinary short UI assertions. Wait for the real
  // panel operation to finish before reading the new immutable draft.
  await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  const alerts = await panel().getByRole("alert").allTextContents();
  assert.deepEqual(alerts, [], `Saving the edited manuscript produced a UI error: ${alerts.join(" | ")}`);
  const currentSummary = (await command("manuscripts")).manuscripts.find((entry) => entry.manuscriptId === report.manuscriptId);
  assert.ok(currentSummary, `The manuscript disappeared from the catalog after saving: ${report.manuscriptId}`);
  const saved = await readManuscript(currentSummary.draftId);
  report.manuscriptSaveReadback = {
    draftId: saved.manuscript.draftId,
    version: saved.manuscript.version,
    paragraph: saved.markdown.includes(paragraphMarkerStart) && saved.markdown.includes(paragraphMarkerEnd),
    tableHeader: saved.markdown.includes(tableHeaderMarker),
    tableEnd: saved.markdown.includes(tableMarkerEnd),
    markdownCharacters: saved.markdown.length,
  };
  assert.equal(saved.manuscript.draftId, currentSummary.draftId, "Read back the exact current draft from the manuscript catalog.");
  assert.ok(saved.markdown.includes(paragraphMarkerStart));
  assert.ok(saved.markdown.includes(paragraphMarkerEnd));
  assert.ok(saved.markdown.includes(tableHeaderMarker));
  assert.ok(saved.markdown.includes(tableMarkerEnd));
  report.longContentDraftId = saved.manuscript.draftId;
  report.savedLongContent = {
    draftId: saved.manuscript.draftId,
    version: saved.manuscript.version,
    markdownSha256: sha256(Buffer.from(saved.markdown, "utf8")),
    sectionId: saved.manuscript.sections.at(-1)?.id,
    tableRows: 60,
    figureRefs,
  };
  await checkpoint("long-content-saved-through-ui");

  await panel().getByLabel("采纳理由", { exact: true }).fill(
    "采纳本次合成分页验收段落与表格，保留原有确切 Results 来源和两项已采纳图形。",
  );
  await clickPanelButton("准备正式采纳 Review");
  await expect(page).toHaveURL(/\/project\/reviews\//);
  const waiting = app.waitForEvent("window", { timeout: 30_000 });
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const trusted = await waiting;
  observePage(trusted);
  await trusted.waitForURL(/trusted-preview\.html$/);
  await expect(trusted.locator("pre")).toContainText("append_revision");
  assert.equal(await trusted.evaluate(() => typeof window.sestinaDesktop), "undefined");
  await screenshot("adoption-trusted-preview", trusted);
  await trusted.locator("#confirm").click();
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  await openManuscript();
  const current = await readManuscript(report.longContentDraftId);
  assert.ok(current.adoption?.revisionId, "Long content must pass through formal trusted adoption.");
  assert.ok(current.markdown.includes(tableMarkerEnd));
  assert.equal(current.manuscript.draftId, report.longContentDraftId);
  report.longContentAdoption = current.adoption;
  report.exportDraftId = current.manuscript.draftId;
  report.exportArtifactId = current.adoption.artifactId;
  report.exportRevisionId = current.adoption.revisionId;
  report.exportMarkdownSha256 = sha256(Buffer.from(current.markdown, "utf8"));
  report.figureRefs = current.manuscript.sections.flatMap((section) => section.blocks)
    .filter((block) => block.kind === "figure")
    .map((block) => block.figureRef);
  assert.deepEqual(report.figureRefs, figureRefs);
  await checkpoint("long-content-formally-adopted");
  return current;
};

const loadAdoptedHandoffRevision = async () => {
  await clickPanelButton("读取已采纳版本");
  await panel().getByLabel("选择稿件采纳版本", { exact: true }).selectOption(report.exportDraftId);
  await panel().getByLabel("将 DOCX 加入交接包", { exact: true }).check();
  await panel().getByLabel("将 PDF 加入交接包", { exact: true }).check();
  const select = panel().getByLabel("选择稿件采纳版本", { exact: true });
  await checkpoint("exact-adopted-revision-selected-for-export");
  assert.equal(await select.inputValue(), report.exportDraftId);
};

const readFrozenExportPreview = async (prefix = "export") => {
  const projectionStartedAt = Date.now();
  await clickPanelButton("读取导出内容与限制");
  const preview = panel().locator(".manuscript-export-content-preview");
  await expect(preview).toBeVisible({ timeout: 120_000 });
  await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  const text = await preview.innerText();
  for (const marker of [paragraphMarkerStart, tableHeaderMarker, tableMarkerEnd]) assert.ok(text.includes(marker), `Export preview omitted ${marker}`);
  assert.ok(!text.includes(unsavedMarker), "Unsaved local text must not enter the projection from the selected adopted revision.");
  const sourcePreview = panel().locator(".manuscript-export-source-preview");
  await expect(sourcePreview).toContainText(report.exportRevisionId);
  const sourceText = await sourcePreview.innerText();
  const projectionHash = await sourcePreview.locator("p").nth(1).locator("code").innerText();
  assert.match(projectionHash, /^[a-f0-9]{64}$/);
  report.exportProjectionHash = projectionHash;
  report.exportPreviewText = text;
  report.exportProjectionIdentity = sourceText.slice(0, 1200);
  report.projectionDurationMs = Date.now() - projectionStartedAt;
  await screenshot("frozen-export-content-and-limits");
  await checkpoint(`${prefix}-projection-loaded`);
  const preparationStartedAt = Date.now();
  await clickPanelButton("生成所选格式");
  await checkpoint(`${prefix}-preparation-requested`);
  await panel().locator(".manuscript-export-file-list, [role='alert']").waitFor({ state: "visible", timeout: 120_000 });
  await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  const alerts = await panel().getByRole("alert").allTextContents();
  if (alerts.length) throw Error(`manuscript_export_prepare_failed: ${alerts.join(" | ")}`);
  const preparedPanel = panel().locator(".manuscript-export-preparation-panel");
  await expect(preparedPanel).toBeVisible({ timeout: 120_000 });
  const outputPreview = panel().locator(".manuscript-pdf-preview");
  await expect(outputPreview).toBeVisible({ timeout: 120_000 });
  await expect(outputPreview.locator('[data-testid="manuscript-pdf-page-canvas"]')).toBeVisible({ timeout: 120_000 });
  const controls = outputPreview.locator(".manuscript-pdf-page-controls");
  const pageStatus = controls.locator('[aria-live="polite"]');
  const pageText = () => pageStatus.innerText();
  const pageCountMatch = (await pageText()).match(/(\d+)\s*\/\s*(\d+)/);
  assert.ok(pageCountMatch, `PDF preview did not expose its page count: ${await pageText()}`);
  const expectedPageCount = Number(pageCountMatch[2]);
  assert.ok(expectedPageCount > 0);
  const renderedPages = [];
  for (let pageNumber = 1; pageNumber <= expectedPageCount; pageNumber++) {
    if (pageNumber > 1) {
      await controls.getByRole("button", { name: "下一页", exact: true }).click();
      await expect.poll(pageText).toContain(`${pageNumber} / ${expectedPageCount}`);
    }
    const canvas = outputPreview.locator('[data-testid="manuscript-pdf-page-canvas"]');
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    const pageLabel = await canvas.getAttribute("aria-label");
    assert.equal(pageLabel, `PDF 第 ${pageNumber} 页`, `The actual PDF canvas should show page ${pageNumber}.`);
    renderedPages.push(pageLabel);
  }
  assert.equal(renderedPages.length, expectedPageCount, "The preview must render each PDF page through its actual page controls.");
  if (expectedPageCount > 1) {
    await expect(controls.getByRole("button", { name: "下一页", exact: true })).toBeDisabled();
    for (let pageNumber = expectedPageCount - 1; pageNumber >= 1; pageNumber--) {
      await controls.getByRole("button", { name: "上一页", exact: true }).click();
      await expect.poll(pageText).toContain(`${pageNumber} / ${expectedPageCount}`);
    }
  }
  const outputText = await preparedPanel.innerText();
  assert.ok(outputText.includes(report.exportProjectionHash), "Prepared formats must use the exact visible frozen projection.");
  report.preparedProjectionHash = report.exportProjectionHash;
  report.frozenPreviewHash = (outputText.match(/(?:交付摘要|Preview digest)[:：\s]+([a-f0-9]{64})/i) ?? [])[1] ?? null;
  assert.match(report.frozenPreviewHash ?? "", /^[a-f0-9]{64}$/);
  report.pdfPreviewPages = expectedPageCount;
  report.preparationDurationMs = Date.now() - preparationStartedAt;
  assert.ok(report.pdfPreviewPages > 0, "The actual PDF page preview did not render.");
  await screenshot("frozen-pdf-page-preview");
  await checkpoint(`${prefix}-formats-prepared`, { pages: expectedPageCount, durationMs: report.preparationDurationMs, projectionHash });
  return { preview, sourcePreview, preparedPanel, outputPreview, outputText };
};

const configureSaveDialog = async (path, canceled = false) =>
  app.evaluate(({ dialog }, value) => {
    dialog.showSaveDialog = async () => value.canceled
      ? { canceled: true, filePath: undefined }
      : { canceled: false, filePath: value.path };
  }, { path, canceled });

const saveDocument = async (name, path, cancel = false) => {
  await configureSaveDialog(path, cancel);
  await clickPanelButton(name);
  if (cancel) {
    await expect(panel().locator(".manuscript-handoff-section > p[role='status']")).toContainText("取消");
    await assert.rejects(stat(path));
    return null;
  }
  await expect.poll(async () => stat(path).then((item) => item.size, () => 0)).toBeGreaterThan(0);
  return readFile(path);
};

const expectSaveFailure = async (name, path) => {
  await configureSaveDialog(path, false);
  await clickPanelButton(name);
  await expect(panel().getByRole("alert")).toBeVisible();
  await assert.rejects(stat(path));
  report.saveFailureText = await panel().getByRole("alert").innerText();
};

const inspectDocx = (bytes) => {
  const entries = unzipSync(bytes);
  assert.ok(entries["[Content_Types].xml"]);
  assert.ok(entries["word/document.xml"]);
  const documentXml = Buffer.from(entries["word/document.xml"]).toString("utf8");
  const relationships = Buffer.from(entries["word/_rels/document.xml.rels"] ?? "").toString("utf8");
  const mediaPaths = Object.keys(entries).filter((name) => /^word\/media\//i.test(name)).sort();
  const tables = (documentXml.match(/<w:tbl(?:\s|>)/g) ?? []).length;
  const paragraphs = (documentXml.match(/<w:p(?:\s|>)/g) ?? []).length;
  const drawings = (documentXml.match(/<w:drawing(?:\s|>)/g) ?? []).length;
  const rows = (documentXml.match(/<w:tr(?:\s|>)/g) ?? []).length;
  const headerRows = (documentXml.match(/<w:tblHeader(?:\s|\/|>)/g) ?? []).length;
  const text = Buffer.from(documentXml.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
  const bodyText = text.toString("utf8");
  for (const marker of contentMarkers) assert.ok(bodyText.includes(marker), `DOCX body did not contain ${marker}`);
  assert.ok(tables >= 2, `DOCX should contain native Word tables for the existing and long manuscript tables; found ${tables}.`);
  assert.ok(rows >= 60, `DOCX should contain at least 60 native table rows; found ${rows}.`);
  assert.ok(headerRows >= 1, "DOCX should mark at least one table header row for repetition across pages.");
  assert.ok(paragraphs > 20, "DOCX body should consist of editable Word paragraphs.");
  assert.ok(drawings >= 2, "Both exact adopted figures should be embedded as editable inline objects.");
  assert.ok(mediaPaths.length >= 2, "The DOCX should embed both frozen figure images.");
  assert.match(documentXml, /<wp:docPr[^>]*descr="[^"]+"/, "Figure alternative text should be present in the document structure.");
  assert.doesNotMatch(relationships, /TargetMode="External"/, "DOCX should not contain external relationships.");
  assert.ok(!Object.keys(entries).some((name) => /vbaProject|embeddings\//i.test(name)), "DOCX should not contain macros or embedded active files.");
  assert.doesNotMatch(documentXml, /<w:shd\b[^>]*w:fill="(?!auto|nil)[A-Fa-f0-9]{6}/, "Tables should not add colored cell fills.");
  assert.ok(!bodyText.includes(unsavedMarker), "Unsaved local edits must not enter the saved DOCX.");
  return {
    sha256: sha256(bytes),
    bytes: bytes.length,
    paragraphs,
    tables,
    tableRows: rows,
    repeatedHeaderRows: headerRows,
    drawings,
    media: mediaPaths.map((name) => ({ name, bytes: entries[name].length, sha256: sha256(entries[name]) })),
    bodyTextSha256: sha256(text),
  };
};

const runHelper = async (executable, args, label, helperEnv = env) => {
  const child = spawn(executable, args, { cwd: root, windowsHide: true, env: helperEnv, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  const timeout = setTimeout(() => child.kill(), 180_000);
  const [code] = await once(child, "close");
  clearTimeout(timeout);
  assert.equal(code, 0, `${label} failed:\n${stderr}\n${stdout}`);
  return { stdout, stderr };
};

const runWordRender = async (docxPath, directory) => {
  const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
  const wordEnv = { ...env };
  // The parent may be pwsh 7; let Windows PowerShell 5.1 establish its own
  // built-in module path instead of importing incompatible pwsh modules.
  delete wordEnv.PSModulePath;
  const reportFile = join(runArea, "word-render-report.json");
  await runHelper(powershell, [
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", wordHelper,
    "-Docx", docxPath,
    "-AreaRoot", area,
    "-OutputDirectory", directory,
    "-ReportPath", reportFile,
  ], "Word rendering", wordEnv);
  const result = JSON.parse(await readFile(reportFile, "utf8"));
  assert.equal(result.status, "complete", JSON.stringify(result));
  assert.equal(result.processExited, true, "The isolated task-owned Word instance must exit after rendering.");
  assert.ok(result.pages >= 3, `A multi-page DOCX should render across multiple pages; Word reported ${result.pages}.`);
  assert.ok(result.paragraphs > 20);
  assert.ok(result.tables >= 2);
  assert.ok(result.inlineImages >= 2);
  assert.equal(result.editabilityProof?.paragraphPersistedAfterReopen, true, "A new paragraph marker must survive Word save and reopen.");
  assert.ok(result.editabilityProof.paragraphCountAfterReopen > result.editabilityProof.paragraphCountBeforeEdit);
  assert.equal(result.editabilityProof.tableCellPersistedAfterReopen, true, "An edited native table cell marker must survive Word save and reopen.");
  assert.equal(result.editabilityProof.originalExportSha256Unchanged, true, "The original exported DOCX must remain unchanged during editability proof.");
  report.editabilityProof = result.editabilityProof;
  report.editableCopyPath = result.editableCopyPath;
  return result;
};

const runPdfRender = async (productPdf, wordPdf, directory) => {
  const args = [
    pdfHelper,
    "--pdf", `product=${productPdf}`,
    "--pdf", `word=${wordPdf}`,
    "--output-dir", directory,
    ...contentMarkers.flatMap((marker) => ["--marker", marker]),
    "--marker", "SYNTHETIC_LONG_TABLE_CAPTION",
    "--forbidden", unsavedMarker,
  ];
  const { stdout } = await runHelper(python, args, "PDF rendering and extraction");
  const result = JSON.parse(stdout.trim());
  const product = result.pdfs.find((entry) => entry.label === "product");
  const word = result.pdfs.find((entry) => entry.label === "word");
  assert.ok(product && word);
  for (const pdf of [product, word]) {
    assert.ok(pdf.pageCount >= 3, `${pdf.label} PDF should contain the long paragraph and cross-page table; found ${pdf.pageCount} pages.`);
    assert.equal(pdf.a4PortraitPages, pdf.pageCount);
    assert.ok(pdf.markerPages[tableMarkerEnd][0] > pdf.markerPages[tableMarkerStart][0], `${pdf.label} long table did not span more than one page.`);
    assert.ok(pdf.markerPages[paragraphMarkerEnd][0] > pdf.markerPages[paragraphMarkerStart][0], `${pdf.label} long paragraph should flow across pages.`);
  }
  const productHeaderPages = product.markerPages[tableHeaderMarker];
  const wordHeaderPages = word.markerPages[tableHeaderMarker];
  assert.ok(productHeaderPages.includes(product.markerPages[tableMarkerEnd][0]), "Product PDF should repeat the long table header on its last page.");
  assert.ok(wordHeaderPages.includes(word.markerPages[tableMarkerEnd][0]), "Word should repeat the long table header on its last page.");
  return result;
};

const inspectResponsiveUi = async () => {
  const exportSection = panel().locator(".manuscript-handoff-section");
  const target = panel().locator(".manuscript-pdf-preview");
  const canvas = target.locator('[data-testid="manuscript-pdf-page-canvas"]');
  const controls = target.locator(".manuscript-pdf-page-controls");
  const saveActions = panel().locator(".manuscript-export-save-actions");
  const formatOptions = panel().locator(".manuscript-export-format-options");
  const themeChoices = [
    ["light", "浅色", "Light"],
    ["dark", "深色", "Dark"],
    ["high_contrast", "高对比", "High contrast"],
  ];
  report.viewports = [];
  for (const en of [false, true]) {
    await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
    await expect(exportSection.getByRole("heading", { level: 2 })).toHaveText(en ? "Local handoff from an adopted manuscript" : "已采纳稿件的本地交接");
    await expect(target).toHaveAttribute("aria-label", en ? "Paginated PDF preview" : "PDF 分页预览");
    await expect(canvas).toBeVisible();
    for (const [theme, zh, english] of themeChoices) {
      await page.getByRole("button", { name: en ? "Appearance" : "外观", exact: true }).click();
      await page.getByRole("radio", { name: en ? english : zh, exact: true }).check();
      await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
      for (const width of [1100, 1440]) {
        await app.evaluate(({ BrowserWindow }, size) => {
          const window = BrowserWindow.getAllWindows()[0];
          window.unmaximize();
          window.setContentSize(size, 1000);
        }, width);
        await page.waitForFunction((size) => innerWidth === size, width);
        await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await expect(target).toBeVisible();
        const dimensions = await page.evaluate(() => ({
          viewportWidth: innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          fontSize: getComputedStyle(document.documentElement).fontSize,
        }));
        assert.ok(dimensions.scrollWidth <= dimensions.clientWidth + 2, JSON.stringify({ en, theme, width, dimensions }));
        assert.ok(Number.parseFloat(dimensions.fontSize) >= 32, JSON.stringify(dimensions));

        const docxChoice = formatOptions.getByRole("checkbox", { name: en ? "Include DOCX in handoff package" : "将 DOCX 加入交接包", exact: true });
        const pdfChoice = formatOptions.getByRole("checkbox", { name: en ? "Include PDF in handoff package" : "将 PDF 加入交接包", exact: true });
        await expect(formatOptions).toBeVisible();
        await expect(docxChoice).toBeChecked();
        await expect(pdfChoice).toBeChecked();
        await docxChoice.focus();
        await expect(docxChoice).toBeFocused();
        await screenshot(`ui-only-formats-${en ? "en" : "zh"}-${theme}-${width}-200`);

        const previous = controls.getByRole("button", { name: en ? "Previous page" : "上一页", exact: true });
        const next = controls.getByRole("button", { name: en ? "Next page" : "下一页", exact: true });
        await expect(previous).toBeVisible();
        await expect(next).toBeVisible();
        const pageStatus = controls.locator('[aria-live="polite"]');
        const pageCountMatch = (await pageStatus.innerText()).match(/(\d+)\s*\/\s*(\d+)/);
        assert.ok(pageCountMatch, `The actual PDF page count is missing: ${await pageStatus.innerText()}`);
        const pageCount = Number(pageCountMatch[2]);
        assert.ok(pageCount > 1, `The retained acceptance revision should exercise page navigation; it has ${pageCount} page(s).`);
        await expect(target.locator(".manuscript-pdf-page")).toHaveAttribute("aria-busy", "false");
        await next.focus();
        await expect(next).toBeFocused();
        await expect(next).toBeEnabled();
        await next.press("Enter");
        await expect.poll(() => pageStatus.innerText()).toContain(en ? `Page 2 / ${pageCount}` : `第 2 / ${pageCount}`);
        await expect(canvas).toHaveAttribute("aria-label", en ? "PDF page 2" : "PDF 第 2 页");
        await expect(target.locator(".manuscript-pdf-page")).toHaveAttribute("aria-busy", "false");
        await previous.focus();
        await expect(previous).toBeFocused();
        await expect(previous).toBeEnabled();
        await previous.press("Enter");
        await expect.poll(() => pageStatus.innerText()).toContain(en ? `Page 1 / ${pageCount}` : `第 1 / ${pageCount}`);
        await expect(canvas).toHaveAttribute("aria-label", en ? "PDF page 1" : "PDF 第 1 页");
        await next.focus();
        await expect(next).toBeFocused();
        const focus = await next.evaluate((button) => {
          const active = document.activeElement;
          const rect = active?.getBoundingClientRect();
          return {
            tagName: active?.tagName ?? null,
            label: active?.getAttribute("aria-label") ?? active?.textContent?.trim().slice(0, 100) ?? "",
            width: rect?.width ?? 0,
            height: rect?.height ?? 0,
            focused: active === button,
          };
        });
        assert.ok(focus.tagName === "BUTTON" && focus.width > 0 && focus.height > 0 && focus.focused,
          `The PDF next-page control should be the real keyboard focus target: ${JSON.stringify(focus)}`);
        await screenshot(`ui-only-pdf-${en ? "en" : "zh"}-${theme}-${width}-200`);

        const pdfSaveButton = saveActions.getByRole("button", { name: en ? "Save PDF" : "保存 PDF", exact: true });
        await expect(pdfSaveButton).toBeVisible();
        await pdfSaveButton.focus();
        await expect(pdfSaveButton).toBeFocused();
        const saveFocus = await pdfSaveButton.evaluate((button) => {
          const rect = button.getBoundingClientRect();
          return { tagName: button.tagName, focused: document.activeElement === button, width: rect.width, height: rect.height };
        });
        assert.ok(saveFocus.tagName === "BUTTON" && saveFocus.focused && saveFocus.width > 0 && saveFocus.height > 0,
          `Save PDF should remain a visible, focusable action: ${JSON.stringify(saveFocus)}`);
        await screenshot(`ui-only-save-${en ? "en" : "zh"}-${theme}-${width}-200`);
        report.viewports.push({ en, theme, width, ...dimensions, pdfPages: pageCount, pdfFocus: focus, saveFocus });
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      }
    }
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await page.getByRole("radio", { name: "浅色", exact: true }).check();
  await page.getByRole("button", { name: "应用外观", exact: true }).click();
  await expect(exportSection).toBeVisible();
};

const inspectUiOnlySaveStates = async () => {
  const canceledPath = join(output, "cancelled-save-must-not-exist.docx");
  await saveDocument("保存 DOCX", canceledPath, true);
  const blocker = join(output, "save-failure-file-blocker");
  await writeFile(blocker, "synthetic write-failure guard");
  await expectSaveFailure("保存 PDF", join(blocker, "cannot-write.pdf"));
  assert.equal(await readFile(blocker, "utf8"), "synthetic write-failure guard");
  await expect(panel()).toContainText(tableMarkerEnd);
  report.saveDialogCancellationVerified = true;
  report.saveFailureVerified = true;
};

const inspectLocalizedPreparedNotice = async () => {
  const sourcePreview = panel().locator(".manuscript-export-source-preview");
  await clickPanelButton("读取导出内容与限制");
  await expect(sourcePreview).toBeVisible({ timeout: 120_000 });
  await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  const projectionHash = await sourcePreview.locator("p").nth(1).locator("code").innerText();
  assert.equal(projectionHash, acceptedEvidence.exportProjectionHash,
    "Locale-only verification must use the retained exact adopted-revision projection.");
  report.exportProjectionHash = projectionHash;

  await clickPanelButton("生成所选格式");
  const prepared = panel().locator(".manuscript-export-preparation-panel");
  await expect(prepared).toBeVisible({ timeout: 120_000 });
  const fileRows = prepared.locator(".manuscript-export-file-list li");
  await expect(fileRows.first()).toBeVisible();
  await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  await expect(prepared).toContainText(projectionHash);
  const previewHash = await prepared.locator("p").nth(1).locator("code").nth(1).innerText();
  assert.match(previewHash, /^[a-f0-9]{64}$/);
  const filesBeforeLocaleChange = await fileRows.allTextContents();
  assert.ok(filesBeforeLocaleChange.some((item) => item.includes("研究稿件.docx")));
  assert.ok(filesBeforeLocaleChange.some((item) => item.includes("研究稿件.pdf")));

  const zhNotice = "DOCX／PDF 字节已冻结；预览与保存将使用同一生成结果。";
  await expect(panel().getByText(zhNotice, { exact: true })).toBeVisible();
  report.localePreparedNoticeZh = zhNotice;
  report.localePreparedProjectionHash = projectionHash;
  report.localePreparedPreviewHash = previewHash;
  report.localePreparedFiles = filesBeforeLocaleChange;

  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(panel().locator(".manuscript-handoff-section").getByRole("heading", { level: 2 }))
    .toHaveText("Local handoff from an adopted manuscript");
  const enNotice = "DOCX/PDF bytes are frozen. Preview and save use this same generated result.";
  const status = panel().getByText(enNotice, { exact: true });
  await expect(status).toBeVisible();
  report.localePreparedNoticeEn = enNotice;

  const saveActions = panel().locator(".manuscript-export-save-actions");
  await expect(saveActions.getByRole("button", { name: "Save DOCX", exact: true })).toBeVisible();
  await expect(saveActions.getByRole("button", { name: "Save PDF", exact: true })).toBeVisible();
  await expect(fileRows).toHaveCount(filesBeforeLocaleChange.length);
  assert.equal(await prepared.locator("p").nth(1).locator("code").nth(0).innerText(), projectionHash);
  assert.equal(await prepared.locator("p").nth(1).locator("code").nth(1).innerText(), previewHash);
  assert.deepEqual(await fileRows.allTextContents(), filesBeforeLocaleChange,
    "Changing the locale must keep the same frozen generated output and manifest.");
  report.localeFrozenBytesPreserved = true;

  report.localeNoticeViewports = [];
  for (const width of [1100, 1440]) {
    await app.evaluate(({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.unmaximize();
      window.setContentSize(size, 1000);
    }, width);
    await page.waitForFunction((size) => innerWidth === size, width);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await status.scrollIntoViewIfNeeded();
    await expect(status).toBeVisible();
    const layout = await page.evaluate(() => {
      const element = [...document.querySelectorAll(".manuscript-handoff-section > p[role='status']")]
        .find((item) => item.textContent?.trim() === "DOCX/PDF bytes are frozen. Preview and save use this same generated result.");
      if (!element) return null;
      const range = document.createRange();
      range.selectNodeContents(element);
      const rects = [...range.getClientRects()];
      const bounds = element.getBoundingClientRect();
      return {
        viewportWidth: innerWidth,
        documentWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        rootFontSize: getComputedStyle(document.documentElement).fontSize,
        left: bounds.left,
        right: bounds.right,
        lineCount: new Set(rects.map((rect) => Math.round(rect.top))).size,
      };
    });
    assert.ok(layout, `English prepared notice is missing at width ${width}.`);
    assert.equal(layout.viewportWidth, width);
    assert.ok(Number.parseFloat(layout.rootFontSize) >= 32, JSON.stringify(layout));
    assert.ok(layout.scrollWidth <= layout.documentWidth + 2, JSON.stringify(layout));
    assert.ok(layout.left >= -1 && layout.right <= layout.viewportWidth + 1, JSON.stringify(layout));
    assert.ok(layout.lineCount > 1, `The 200% English notice should wrap at ${width}px: ${JSON.stringify(layout)}`);
    const currentHash = await prepared.locator("p").nth(1).locator("code").nth(1).innerText();
    assert.equal(currentHash, previewHash);
    await screenshot(`locale-only-prepared-notice-en-${width}-200`);
    report.localeNoticeViewports.push({ width, ...layout });
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  }

  await expect(saveActions.getByRole("button", { name: "Save DOCX", exact: true })).toBeVisible();
  await expect(saveActions.getByRole("button", { name: "Save PDF", exact: true })).toBeVisible();
  assert.equal(await prepared.locator("p").nth(1).locator("code").nth(1).innerText(), previewHash);
  report.successfulPrepareCount = 1;
  report.localeNoticeWrapAndOverflowVerified = true;
  await checkpoint("locale-only-prepared-notice-en-1100-1440-200-verified");
};

const doExport = async (prefix, exerciseCancellationAndDirtyEdit = true) => {
  const docxPath = join(output, `${prefix}-研究稿件.docx`);
  const pdfPath = join(output, `${prefix}-研究稿件.pdf`);
  if (await stat(docxPath).then(() => true, () => false) || await stat(pdfPath).then(() => true, () => false)) {
    throw Error(`Refusing to overwrite a previous export under ${output}`);
  }

  await loadAdoptedHandoffRevision();
  if (exerciseCancellationAndDirtyEdit) {
    const editSection = panel().locator(".manuscript-section").last();
    const editText = editSection.getByLabel("作者可编辑文字", { exact: true }).first();
    const originalEdit = await editText.inputValue();
    await editText.fill(`${originalEdit}\n\n${unsavedMarker}`);
    assert.ok((await editText.inputValue()).includes(unsavedMarker), "The editor should contain the unsaved marker during export.");
    report.unsavedEditIsolated = true;
    await checkpoint(`${prefix}-unsaved-local-edit-applied`);
  }
  await readFrozenExportPreview(prefix);
  report.exportProjectionHashes ??= {};
  report.exportProjectionHashes[prefix] = report.exportProjectionHash;
  report.exportPackagePreviewHashes ??= {};
  report.exportPackagePreviewHashes[prefix] = report.frozenPreviewHash;

  if (exerciseCancellationAndDirtyEdit) {
    const cancelPath = join(output, `${prefix}-canceled.docx`);
    await saveDocument("保存 DOCX", cancelPath, true);

    const blocker = join(output, `${prefix}-file-is-not-directory`);
    await writeFile(blocker, "synthetic write-failure guard");
    const failedPath = join(blocker, "cannot-write.pdf");
    await expectSaveFailure("保存 PDF", failedPath);
    assert.equal(await readFile(blocker, "utf8"), "synthetic write-failure guard", "A failed save must preserve the existing obstructing file.");
    await expect(panel()).toContainText(tableMarkerEnd);
  }

  const docxBytes = await saveDocument("保存 DOCX", docxPath);
  const pdfBytes = await saveDocument("保存 PDF", pdfPath);
  assert.ok(docxBytes && pdfBytes);
  assert.ok(!Buffer.from(docxBytes).includes(Buffer.from(unsavedMarker)));
  assert.ok(!Buffer.from(pdfBytes).includes(Buffer.from(unsavedMarker)));
  const docxFacts = { path: docxPath, ...inspectDocx(docxBytes) };
  const pdfFacts = { path: pdfPath, bytes: pdfBytes.length, sha256: sha256(pdfBytes) };
  const manifestRows = await panel().locator(".manuscript-export-preparation-panel .manuscript-export-file-list li").evaluateAll((rows) => rows.map((row) => ({
    name: row.querySelector("code")?.textContent?.trim() ?? "",
    text: row.textContent ?? "",
  })));
  for (const [name, facts] of [["研究稿件.docx", docxFacts], ["研究稿件.pdf", pdfFacts]]) {
    const row = manifestRows.find((item) => item.name === name);
    assert.ok(row, `The frozen export preview is missing ${name}.`);
    const manifestDigest = row.text.match(/[a-f0-9]{64}/i)?.[0]?.toLowerCase();
    assert.equal(manifestDigest, facts.sha256, `${name} must save as the same bytes listed in the frozen preview.`);
  }
  report.independentExports ??= {};
  report.independentExports[prefix] = { docx: docxFacts, pdf: pdfFacts };
  if (prefix === "first") {
    report.independentDocx = docxFacts;
    report.independentPdf = pdfFacts;
  }
  await checkpoint(`${prefix}-independently-saved`);
  return { docxPath, pdfPath, docxBytes, pdfBytes, docxFacts, pdfFacts, preparedPanel: panel().locator(".manuscript-export-preparation-panel") };
};

const saveAndUnpackHandoff = async ({ docxBytes, pdfBytes, preparedPanel }) => {
  const zipPath = join(output, "研究稿件-DOCX与PDF交接包.zip");
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, zipPath);
  await preparedPanel.getByRole("button", { name: "保存包含所选格式的交接包", exact: true }).click();
  await expect.poll(async () => stat(zipPath).then((item) => item.size, () => 0)).toBeGreaterThan(0);
  const zipBytes = await readFile(zipPath);
  const entries = unzipSync(zipBytes);
  const names = Object.keys(entries).sort();
  const docxName = names.find((name) => /\.docx$/i.test(name));
  const pdfName = names.find((name) => /\.pdf$/i.test(name));
  assert.ok(docxName && pdfName, `Handoff package must contain DOCX and PDF: ${names.join(", ")}`);
  assert.deepEqual(Buffer.from(entries[docxName]), docxBytes, "Packaged DOCX must equal the independently saved DOCX bytes.");
  assert.deepEqual(Buffer.from(entries[pdfName]), pdfBytes, "Packaged PDF must equal the independently saved PDF bytes.");
  assert.ok(names.includes("来源与运行索引.json"));
  const index = JSON.parse(Buffer.from(entries["来源与运行索引.json"]).toString("utf8"));
  const indexText = JSON.stringify(index);
  assert.equal(index.documentExports?.projectionHash, report.exportProjectionHash);
  assert.equal(index.documentExports?.artifactId, report.exportArtifactId);
  assert.equal(index.documentExports?.revisionId, report.exportRevisionId);
  assert.equal(index.documentExports?.files?.length, 2);
  for (const identity of [report.exportArtifactId, report.exportRevisionId, sha256(docxBytes), sha256(pdfBytes)]) {
    assert.ok(indexText.includes(identity), `Handoff index did not record ${identity}`);
  }
  assert.deepEqual(names, (await preparedPanel.locator(".manuscript-export-file-list li code").allTextContents()).map((name) => name.trim()).sort());

  const external = join(runArea, "package-opened-outside-project");
  await mkdir(external, { recursive: false });
  for (const name of names) {
    const target = resolve(external, name);
    const rel = relative(external, target);
    assert.ok(!isAbsolute(name) && rel && rel !== ".." && !rel.startsWith(`..${sep}`), `Unsafe archive path: ${name}`);
    const parent = join(target, "..");
    await mkdir(parent, { recursive: true });
    await writeFile(target, entries[name]);
  }
  report.handoff = {
    path: zipPath,
    bytes: zipBytes.length,
    sha256: sha256(zipBytes),
    entries: names,
    docxPath: join(external, docxName),
    pdfPath: join(external, pdfName),
    docxName,
    pdfName,
    index: { manuscript: index.manuscript, figures: index.figures?.length ?? 0 },
  };
  await screenshot("handoff-with-docx-and-pdf");
  await checkpoint("handoff-saved-and-unpacked-outside-project");
  return report.handoff;
};

const exerciseGenerationCancellation = async () => {
  await clickPanelButton("关闭导出预览");
  await expect(panel().locator(".manuscript-export-source-preview")).toHaveCount(0);
  await expect(panel().locator(".manuscript-pdf-preview")).toHaveCount(0);
  const projectionStartedAt = Date.now();
  await clickPanelButton("读取导出内容与限制");
  await expect(panel().locator(".manuscript-export-source-preview")).toBeVisible({ timeout: 120_000 });
  await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  report.cancellationProjectionHash = await panel().locator(".manuscript-export-source-preview p code").first().innerText();
  assert.equal(report.cancellationProjectionHash, report.exportProjectionHash, "Closing and reopening preview must retain the same exact adopted projection.");
  report.cancellationProjectionDurationMs = Date.now() - projectionStartedAt;
  await checkpoint("cancel-test-projection-reloaded");

  const prepStartedAt = Date.now();
  await clickPanelButton("生成所选格式");
  const cancelButton = panelButton("取消导出生成");
  await expect(cancelButton).toBeVisible({ timeout: 30_000 });
  report.printWindowsDuringCancellation = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => ({ url: window.webContents.getURL(), visible: window.isVisible() })));
  report.cancellationPreparationElapsedMs = Date.now() - prepStartedAt;
  await clickPanelButton("取消导出生成");
  await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  await expect(panel().getByRole("alert")).toContainText("导出已取消");
  const files = panel().locator(".manuscript-export-preparation-panel .manuscript-export-file-list");
  await expect(files).toHaveCount(0);
  await expect(panel().getByRole("button", { name: "保存 DOCX", exact: true })).toHaveCount(0);
  await expect(panel().getByRole("button", { name: "保存 PDF", exact: true })).toHaveCount(0);
  await expect(panel().locator(".manuscript-pdf-preview")).toHaveCount(0);
  await expect.poll(async () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((window) => window.webContents.getURL().startsWith("sestina://print/")).length), { timeout: 30_000 })
    .toBe(0);
  report.printWindowsAfterCancellation = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => ({ url: window.webContents.getURL(), visible: window.isVisible() })));
  assert.deepEqual(report.printWindowsAfterCancellation.map((window) => window.url), [page.url()], "Cancellation must release the owned print window and retain only the research window.");
  await screenshot("generation-canceled-after-preview-close");
  await checkpoint("preview-closed-generation-canceled-print-window-released");
};

const readProcessRuns = async () => (await command("agent_list")).map((run) => run.id).sort();

try {
  await checkpoint(existingProject ? "retained-adopted-project-ready" : "verified-source-copy");
  await launch();
  await openProject();
  const initial = await command("manuscripts");
  const expectedManuscriptId = acceptedEvidence?.manuscriptId ?? baseline.manuscriptId;
  const existing = initial.manuscripts.find((item) => item.manuscriptId === expectedManuscriptId);
  assert.ok(existing, "The saved synthetic manuscript must already be present in the copied project.");
  report.manuscriptId = existing.manuscriptId;
  const runsBefore = await readProcessRuns();
  report.agentRunsBefore = runsBefore;
  const exactBefore = await readManuscript();
  report.manuscriptBefore = {
    draftId: exactBefore.manuscript.draftId,
    adoption: exactBefore.adoption,
    markdownSha256: sha256(Buffer.from(exactBefore.markdown, "utf8")),
  };
  await openManuscript();
  const accepted = acceptedEvidence
    ? await readManuscript(report.exportDraftId)
    : await createAndAdoptLongContent();
  if (acceptedEvidence) {
    assert.equal(accepted.manuscript.draftId, report.exportDraftId);
    assert.equal(accepted.adoption?.artifactId, report.exportArtifactId);
    assert.equal(accepted.adoption?.revisionId, report.exportRevisionId);
    assert.equal(sha256(Buffer.from(accepted.markdown, "utf8")), report.exportMarkdownSha256);
    assert.ok(accepted.markdown.includes(paragraphMarkerStart));
    assert.ok(accepted.markdown.includes(tableMarkerEnd));
    await checkpoint("retained-exact-adopted-revision-verified");
  }
  assert.ok(accepted.adoption?.revisionId);
  if (localeOnly) {
    await loadAdoptedHandoffRevision();
    await inspectLocalizedPreparedNotice();
    assert.equal(report.exportProjectionHash, acceptedEvidence.exportProjectionHash);
    assert.deepEqual((await readProcessRuns()).sort(), runsBefore, "Locale-only verification must not add analysis or model runs.");
    report.additionalAnalysisRuns = 0;
    report.externalModelRequests = report.requests.length;
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.requests, [], "The local locale check must not make external network requests.");
    assert.equal(report.externalModelRequests, 0);
    report.passed = true;
    await checkpoint("locale-only-complete");
  } else if (uiOnly) {
    await loadAdoptedHandoffRevision();
    const prepared = await readFrozenExportPreview("ui-only");
    assert.equal(report.exportProjectionHash, acceptedEvidence.exportProjectionHash,
      "The new desktop process must reproduce the retained exact-revision projection.");
    assert.ok(prepared.outputText.includes("研究稿件.docx"));
    assert.ok(prepared.outputText.includes("研究稿件.pdf"));
    assert.equal(report.pdfPreviewPages, acceptedEvidence.pdfPreviewPages,
      "PDF.js should show the same actual page count for the same frozen revision.");
    report.successfulPrepareCount = 1;
    await checkpoint("ui-only-frozen-export-prepared-once");

    await inspectResponsiveUi();
    await inspectUiOnlySaveStates();
    await checkpoint("ui-only-12-format-pdf-save-states-verified");
    await exerciseGenerationCancellation();

    const reopened = await readManuscript(report.exportDraftId);
    assert.equal(reopened.adoption?.artifactId, report.exportArtifactId);
    assert.equal(reopened.adoption?.revisionId, report.exportRevisionId);
    assert.equal(sha256(Buffer.from(reopened.markdown, "utf8")), report.exportMarkdownSha256);
    assert.ok(reopened.markdown.includes(paragraphMarkerStart));
    assert.ok(reopened.markdown.includes(tableMarkerEnd));
    assert.ok(!reopened.markdown.includes(unsavedMarker));
    assert.deepEqual((await readProcessRuns()).sort(), runsBefore, "UI-only export checks must not add analysis or model runs.");
    report.additionalAnalysisRuns = 0;
    report.externalModelRequests = report.requests.length;
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.requests, [], "The local UI acceptance must not make external network requests.");
    assert.equal(report.externalModelRequests, 0);
    report.passed = true;
    await checkpoint("ui-only-complete");
  } else {
    await doExport("first");
    await inspectResponsiveUi();
    const beforeDiscard = await readManuscript(report.exportDraftId);
    assert.equal(sha256(Buffer.from(beforeDiscard.markdown, "utf8")), report.exportMarkdownSha256);
    await shutdown();

    await launch();
    await openProject();
    const afterDiscard = await readManuscript(report.exportDraftId);
    assert.equal(sha256(Buffer.from(afterDiscard.markdown, "utf8")), report.exportMarkdownSha256);
    assert.ok(!afterDiscard.markdown.includes(unsavedMarker));
    await openManuscript();
    const reopenedExport = await doExport("reopened", false);
    assert.equal(report.exportProjectionHashes.reopened, report.exportProjectionHashes.first,
      "The exact historical revision must resolve to the same frozen projection after reopening.");
    assert.equal(reopenedExport.docxFacts.bodyTextSha256,
      report.independentExports.first.docx.bodyTextSha256,
      "The reopened adopted revision should produce the same editable DOCX body.");
    assert.equal(reopenedExport.docxFacts.tables, report.independentExports.first.docx.tables);
    assert.deepEqual(reopenedExport.docxFacts.media.map((item) => item.sha256), report.independentExports.first.docx.media.map((item) => item.sha256));
    const handoff = await saveAndUnpackHandoff(reopenedExport);

    const documentQa = join(runArea, "document-render-qa");
    const wordQa = await runWordRender(handoff.docxPath, join(documentQa, "word"));
    report.wordRender = wordQa;
    await checkpoint("independent-word-render-complete");
    const pdfQa = await runPdfRender(handoff.pdfPath, wordQa.pdf, join(documentQa, "pdf-pages"));
    report.pdfRender = pdfQa;
    await checkpoint("word-and-product-pdf-rendered");
    await exerciseGenerationCancellation();

    const currentBeforeReopen = await readManuscript(report.exportDraftId);
    assert.deepEqual(currentBeforeReopen.manuscript, accepted.manuscript);
    const runsBeforeReopen = await readProcessRuns();
    assert.deepEqual(runsBeforeReopen, runsBefore, "The export flow must not create model or analysis runs.");
    report.additionalAnalysisRuns = runsBeforeReopen.length - runsBefore.length;
    report.externalModelRequests = report.requests.length;
    const finalReadback = await readManuscript(report.exportDraftId);
    assert.equal(finalReadback.adoption?.artifactId, report.exportArtifactId);
    assert.equal(finalReadback.adoption?.revisionId, report.exportRevisionId);
    assert.equal(sha256(Buffer.from(finalReadback.markdown, "utf8")), report.exportMarkdownSha256);
    assert.ok(finalReadback.markdown.includes(paragraphMarkerStart));
    assert.ok(finalReadback.markdown.includes(tableMarkerEnd));
    assert.ok(!finalReadback.markdown.includes(unsavedMarker), "Unsaved editor text must not alter the adopted version after reopening.");
    assert.deepEqual((await readProcessRuns()).sort(), runsBefore, "Reopening and exporting should not add runs.");
    for (const figureRef of report.figureRefs) {
      const exactFigure = await command("figures_read", figureRef);
      assert.equal(exactFigure.adoption?.artifactId, figureRef.artifactId);
      assert.equal(exactFigure.adoption?.revisionId, figureRef.revisionId);
    }
    report.reopenedExport = {
      revisionId: finalReadback.adoption.revisionId,
      projectionHash: report.exportProjectionHash,
      docx: report.independentExports.reopened.docx,
      pdf: report.independentExports.reopened.pdf,
      pdfPreviewPages: report.pdfPreviewPages,
    };
    await checkpoint("reopened-exact-revision-reexported-and-packaged");

    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.requests, [], "The local export acceptance must not make external network requests.");
    assert.equal(report.additionalAnalysisRuns, 0);
    assert.equal(report.externalModelRequests, 0);
    report.passed = true;
    await checkpoint("complete");
  }
} catch (error) {
  report.failure = String(error.stack ?? error);
  if (page) {
    try {
      report.visibleFailure = (await page.locator("body").innerText()).slice(-16_000);
      if (app) await screenshot("failure").catch(() => {});
    } catch { /* Keep the original error. */ }
  }
  process.exitCode = 1;
} finally {
  try {
    await shutdown();
  } catch (error) {
    report.cleanupErrors.push(String(error.stack ?? error));
    process.exitCode = 1;
  }
  if (report.cleanupErrors.length) {
    report.passed = false;
    process.exitCode = 1;
  }
  await writeFile(reportPath, JSON.stringify(report, null, 2));
}
