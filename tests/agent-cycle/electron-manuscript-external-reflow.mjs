import { _electron, expect as playwrightExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { once } from "node:events";

const expect = playwrightExpect.configure({ timeout: 30_000 });
const root = resolve(import.meta.dirname, "../.."),
  option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3),
  runId = new Date().toISOString().replace(/[:.]/g, "-"),
  area = resolve(option("area") ?? join(root, ".tmp/agent-cycle/manuscript-reflow-acceptance-20261023")),
  project = resolve(option("project") ?? join(area, "合成研究项目")),
  acceptedReportPath = resolve(option("accepted-report") ?? join(root, ".tmp/agent-cycle/manuscript-documents-final-acceptance-2026-10-23-r5/document-export-2026-10-23T11-15-09-982Z/report.json")),
  electronExecutable = resolve(option("electron-executable") ?? join(root, "apps/desktop/node_modules/electron/dist/electron.exe")),
  markdownResumeRun = option("resume-markdown-from") ? resolve(option("resume-markdown-from")) : undefined,
  localReviewResumeReportPath = option("resume-local-review-from") ? resolve(option("resume-local-review-from")) : undefined,
  importCheckpointReportPath = option("resume-import-checkpoint-from") ? resolve(option("resume-import-checkpoint-from")) : undefined,
  mergeResumeReportPath = option("resume-after-merge-invalidation-from") ? resolve(option("resume-after-merge-invalidation-from")) : undefined,
  savedMarkdownResumeReportPath = option("resume-saved-markdown-from") ? resolve(option("resume-saved-markdown-from")) : undefined,
  markdownAdoptionResumeReportPath = option("resume-after-markdown-adoption-from") ? resolve(option("resume-after-markdown-adoption-from")) : undefined,
  wordEditResumeReportPath = option("resume-after-word-edit-from") ? resolve(option("resume-after-word-edit-from")) : undefined,
  finishResumeReportPath = option("finish-from") ? resolve(option("finish-from")) : undefined,
  buttonResumeReportPath = option("buttons-from") ? resolve(option("buttons-from")) : undefined,
  docxSourceResumeReportPath = option("resume-word-source-from") ? resolve(option("resume-word-source-from")) : wordEditResumeReportPath,
  preflightOnly = process.argv.includes("--preflight-only"),
  runArea = join(area, `desktop-reflow-${runId}`),
  profile = join(runArea, "profile"),
  output = join(runArea, "artifacts"),
  reportPath = join(runArea, "report.json"),
  report = {
    passed: false,
    stage: "prepare",
    area,
    project,
    runArea,
    screenshots: [],
    externalRequests: [],
    processShutdowns: [],
    errors: [],
    cleanupErrors: [],
    markdown: {},
    docx: {},
    negativeCandidates: [],
  };

const expectedStateSha256 = "0f1a0de7dc927a476809be7da802a92bcc837ddd613be7955b8b79d4933c52e3";
const targetExternalParserVersion = "1.0.5";
const require = createRequire(join(root, "packages/core/package.json"));
const { unzipSync, zipSync } = require("fflate");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

let app;
let appProcessHandle;
let page;
let initialProjectSha256;
let manuscriptId;
let initialRuns;
let chosenBlocks;
let localReviewResumeReport;
let importCheckpointReport;
let mergeResumeReport;
let savedMarkdownResumeReport;
let wordEditResumeReport;
let finishResumeReport;
let buttonResumeReport;
let pickerCancelVerified = false;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const command = async (action, input) => page.evaluate(async ({ action, input }) => {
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
const panel = () => page.getByRole("region", { name: /^(研究稿件|Research manuscript)$/ });
const externalPanel = () => panel().getByTestId("manuscript-external-panel");
const clickPanelButton = async (name) => {
  const button = panel().getByRole("button", { name, exact: true });
  await button.scrollIntoViewIfNeeded();
  await expect(button).toBeEnabled({ timeout: 120_000 });
  await button.click({ timeout: 120_000 });
};
const readManuscript = (draftId) => command("manuscript_read", {
  manuscriptId,
  ...(draftId ? { draftId } : {}),
});
const catalog = () => command("manuscripts");
const getCurrentRead = async () => {
  const summary = (await catalog()).manuscripts.find((item) => item.manuscriptId === manuscriptId);
  assert.ok(summary, `Manuscript disappeared from the catalog: ${manuscriptId}`);
  return readManuscript(summary.draftId);
};
const readFormalHeadForCandidate = async (candidateId) => {
  const comparison = await command("manuscript_external_compare", { candidateId });
  const draftId = comparison.head.draftId;
  assert.ok(draftId, "The Kernel comparison must expose the exact current formal head draft.");
  const read = await readManuscript(draftId);
  assert.equal(read.manuscript.draftId, draftId);
  return { comparison, read };
};
const allBlocks = (read) => read.manuscript.sections.flatMap((section) => section.blocks.map((block) => ({ sectionId: section.id, sectionTitle: section.title, ...block })));
const blockById = (read, blockId) => {
  const matches = allBlocks(read).filter((block) => block.id === blockId);
  assert.equal(matches.length, 1, `Expected exactly one manuscript block with id ${blockId}.`);
  return matches[0];
};
const articleForBlock = (blockId) => panel().locator(".manuscript-block").filter({ hasText: blockId });

const observePage = (target) => {
  target.on("pageerror", (error) => report.errors.push(error.message));
  target.on("console", (message) => { report.rendererConsole ??= []; report.rendererConsole.push({ type: message.type(), text: message.text() }); });
  target.on("close", () => { report.windowClosedAt = new Date().toISOString(); });
  target.on("crash", () => { report.windowCrashedAt = new Date().toISOString(); });
  target.on("request", (request) => {
    if (!/^https?:/i.test(request.url())) return;
    try {
      const host = new URL(request.url()).hostname.toLowerCase();
      if (!new Set(["localhost", "127.0.0.1", "::1", "sestina.local"]).has(host)) report.externalRequests.push(request.url());
    } catch { report.externalRequests.push(request.url()); }
  });
};
const checkpoint = async (stage) => {
  report.stage = stage;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  process.stdout.write(`${stage}\n`);
};
const screenshot = async (name, target = page) => {
  await target.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const encoded = await app.evaluate(({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL() === url);
    if (!window) throw Error(`No task-owned window matches ${url}`);
    return window.capturePage().then((image) => image.toPNG().toString("base64"));
  }, target.url());
  const path = join(runArea, `${name}.png`);
  await writeFile(path, Buffer.from(encoded, "base64"));
  report.screenshots.push(path);
  return path;
};

const launch = async () => {
  app = await _electron.launch({
    executablePath: electronExecutable,
    chromiumSandbox: true,
    args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"],
    env,
  });
  appProcessHandle = app.process();
  report.processIds ??= [];
  report.processIds.push(appProcessHandle.pid);
  appProcessHandle.stderr?.on("data", (chunk) => { report.electronStderr = `${report.electronStderr ?? ""}${chunk}`.slice(-12_000); });
  appProcessHandle.stdout?.on("data", (chunk) => { report.electronStdout = `${report.electronStdout ?? ""}${chunk}`.slice(-12_000); });
  app.on("console", (message) => { report.electronConsole ??= []; report.electronConsole.push(message.text()); });
  page = await app.firstWindow();
  page.setDefaultTimeout(45_000);
  observePage(page);
  report.firstWindow = { url: page.url(), isClosed: page.isClosed() };
  page.on("domcontentloaded", () => { report.firstWindowDomContentLoadedAt = new Date().toISOString(); });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.show(); window.restore(); window.setContentSize(1440, 1000); window.focus(); window.webContents.focus();
  });
  await page.waitForFunction(() => innerWidth === 1440 && innerHeight >= 950);
  if (await page.getByRole("button", { name: "中文", exact: true }).count()) {
    await page.getByRole("button", { name: "中文", exact: true }).click();
  }
};
const shutdown = async () => {
  if (!app && !appProcessHandle) return;
  const current = app, processHandle = appProcessHandle;
  app = undefined;
  appProcessHandle = undefined;
  if (current) {
    await current.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
    await current.close().catch(() => {});
  }
  if (processHandle && processHandle.exitCode === null) await Promise.race([once(processHandle, "close"), new Promise((done) => setTimeout(done, 7000))]);
  if (processHandle && processHandle.exitCode === null) processHandle.kill();
  if (processHandle && processHandle.exitCode === null) await Promise.race([once(processHandle, "close"), new Promise((done) => setTimeout(done, 5000))]);
  const result = { pid: processHandle?.pid ?? null, exitCode: processHandle?.exitCode ?? null, signalCode: processHandle?.signalCode ?? null };
  report.processShutdowns.push(result);
  if (!processHandle || (result.exitCode === null && result.signalCode === null)) report.cleanupErrors.push(`The task-owned Electron process could not be verified as closed.`);
};

const openProject = async () => {
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible();
};
const openManuscript = async (tracePrefix) => {
  if (tracePrefix) await checkpoint(`${tracePrefix}-before-navigation`);
  await page.getByRole("button", { name: "研究稿件", exact: true }).click();
  if (tracePrefix) await checkpoint(`${tracePrefix}-after-navigation`);
  if (tracePrefix) await checkpoint(`${tracePrefix}-before-catalog-read`);
  const currentCatalog = await catalog();
  if (tracePrefix) await checkpoint(`${tracePrefix}-after-catalog-read`);
  const item = currentCatalog.manuscripts.find((entry) => entry.manuscriptId === manuscriptId);
  assert.ok(item, `Expected manuscript was not found: ${manuscriptId}`);
  if (tracePrefix) await checkpoint(`${tracePrefix}-before-selecting-manuscript`);
  await panel().locator(".manuscript-list").getByRole("button", { name: item.title, exact: true }).click();
  if (tracePrefix) await checkpoint(`${tracePrefix}-after-selecting-manuscript`);
  if (tracePrefix) await checkpoint(`${tracePrefix}-before-manuscript-heading`);
  await expect(panel().getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
  if (tracePrefix) await checkpoint(`${tracePrefix}-after-manuscript-heading`);
  return panel();
};

const setHandoffSelection = async (draftId, formats = []) => {
  await clickPanelButton("读取已采纳版本");
  const revision = panel().getByLabel("选择稿件采纳版本", { exact: true });
  await revision.selectOption(draftId);
  for (const [format, label] of [["docx", "将 DOCX 加入交接包"], ["pdf", "将 PDF 加入交接包"]]) {
    const checkbox = panel().getByLabel(label, { exact: true });
    if (formats.includes(format)) await checkbox.check(); else await checkbox.uncheck();
  }
  return revision;
};
const readHandoffPreview = async () => {
  await clickPanelButton("读取导出内容与限制");
  await expect(panel().locator(".manuscript-handoff-preview")).toBeVisible({ timeout: 120_000 });
  await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  const selectedDraftId = await panel().getByLabel("选择稿件采纳版本", { exact: true }).inputValue();
  assert.ok(selectedDraftId, "The UI must keep the exact adopted manuscript baseline selected.");
  await expect(panel().locator(".manuscript-handoff-preview")).toContainText(selectedDraftId);
  const sourcePreview = panel().locator(".manuscript-export-source-preview");
  let projectionHash;
  if (await sourcePreview.count()) {
    await expect(sourcePreview).toContainText(/导出投影摘要|Export projection digest/);
    const codeValues = await sourcePreview.locator("code").allInnerTexts();
    projectionHash = codeValues.map((value) => value.trim()).find((value) => /^[a-f0-9]{64}$/i.test(value));
    assert.ok(projectionHash, `The visible export projection digest was not found among code values: ${JSON.stringify(codeValues.slice(0, 12))}`);
  } else {
    // The legacy Markdown handoff intentionally omits the document projection
    // preview when DOCX/PDF are not selected. Read the exact same adopted
    // projection through the typed, read-only command instead of changing the
    // real UI flow by enabling an unrelated document export.
    const adopted = await readManuscript(selectedDraftId);
    assert.ok(adopted.adoption?.artifactId && adopted.adoption.revisionId);
    const projection = await command("manuscript_export_projection", {
      manuscriptId,
      draftId: selectedDraftId,
      artifactId: adopted.adoption.artifactId,
      revisionId: adopted.adoption.revisionId,
    });
    assert.equal(projection.identity.draftId, selectedDraftId);
    assert.equal(projection.identity.revisionId, adopted.adoption.revisionId);
    projectionHash = projection.projectionHash;
  }
  assert.match(projectionHash, /^[a-f0-9]{64}$/);
  const sourceText = await sourcePreview.count()
    ? await sourcePreview.innerText()
    : await panel().locator(".manuscript-handoff-preview").innerText();
  return { projectionHash, sourceText };
};
const exportMarkdownHandoff = async (baseline) => {
  await setHandoffSelection(baseline.manuscript.draftId);
  const preview = await readHandoffPreview();
  const archivePath = join(output, "markdown-baseline-handoff.zip");
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, archivePath);
  await clickPanelButton("用桌面保存对话框导出本地交接包");
  await expect(panel()).toContainText("已保存并重新核对交接包", { timeout: 120_000 });
  const archiveBytes = await readFile(archivePath), archive = unzipSync(archiveBytes), markdownBytes = archive["研究稿件.md"];
  assert.ok(markdownBytes?.byteLength, "The real desktop handoff ZIP must contain 研究稿件.md.");
  const markdown = Buffer.from(markdownBytes).toString("utf8");
  assert.ok(markdown.includes("sestina:manuscript-reflow/1:"), "New handoff Markdown must contain a readable reflow manifest comment.");
  const figureBlocks = allBlocks(baseline).filter((block) => block.kind === "figure"), bodyAnchors = locateMarkdownAnchors(markdown).anchors;
  if (figureBlocks.length) {
    assert.ok(markdown.includes("<!-- sestina:figure-caption:start:mf_"), "Figure captions must have their own locator outside the author body anchor.");
    assert.ok(bodyAnchors.every((anchor) => !anchor.body.includes("sestina:figure-caption:") && !anchor.body.includes("sestina:figure-explanation:")),
      "Figure caption and explanation locators must stay separate from authored block text.");
  }
  return {
    archivePath, archiveSha256: sha256(archiveBytes), markdown,
    markdownSha256: sha256(Buffer.from(markdown, "utf8")), projectionHash: preview.projectionHash,
    figureCaptionMarkerCount: (markdown.match(/<!-- sestina:figure-caption:start:mf_[a-f0-9]{24}:/g) ?? []).length,
    figureExplanationMarkerCount: (markdown.match(/<!-- sestina:figure-explanation:start:mf_[a-f0-9]{24}:/g) ?? []).length,
  };
};

const reuseMarkdownExport = async (baseline, priorRun) => {
  const prior = JSON.parse(await readFile(join(priorRun, "report.json"), "utf8"));
  assert.equal(prior.stage, "markdown-exported-and-anchor-verified", "Resume only from the retained, verified real UI Markdown export checkpoint.");
  assert.equal(prior.markdown.baselineDraftId, baseline.manuscript.draftId);
  assert.equal(prior.markdown.baselineRevisionId, baseline.adoption.revisionId);
  const archiveBytes = await readFile(prior.markdown.handoffZipPath);
  assert.equal(sha256(archiveBytes), prior.markdown.handoffZipSha256);
  const archive = unzipSync(archiveBytes), markdownBytes = archive["研究稿件.md"];
  assert.ok(markdownBytes?.byteLength);
  assert.equal(sha256(Buffer.from(markdownBytes)), prior.markdown.exportedMarkdownSha256);
  const externalBytes = await readFile(prior.markdown.externalFilePath);
  assert.equal(sha256(externalBytes), prior.markdown.externalFileSha256);
  const markdown = Buffer.from(markdownBytes).toString("utf8"), externalMarkdown = externalBytes.toString("utf8");
  const anchors = locateMarkdownAnchors(markdown).anchors, external = locateMarkdownAnchors(externalMarkdown).anchors;
  for (const [key, blockId] of Object.entries(prior.markdown.blockIds)) {
    if (!blockId) continue;
    assert.equal(anchors.filter((anchor) => anchor.blockId === blockId).length, 1, `Reused Markdown export is missing its recorded ${key} block.`);
    assert.equal(external.filter((anchor) => anchor.blockId === blockId).length, 1, `Reused candidate is missing its recorded ${key} block.`);
  }
  assert.ok(external.find((anchor) => anchor.blockId === prior.markdown.blockIds.selectedExternal)?.body.includes("MD_EXTERNAL_SELECTED_20261023"));
  const externalPath = join(output, "external-markdown-edit.md");
  await writeFile(externalPath, externalBytes, { flag: "wx" });
  return {
    markdownExport: {
      archivePath: prior.markdown.handoffZipPath,
      archiveSha256: prior.markdown.handoffZipSha256,
      markdown,
      markdownSha256: prior.markdown.exportedMarkdownSha256,
      projectionHash: prior.markdown.projectionHash,
      figureCaptionMarkerCount: prior.markdown.figureCaptionMarkerCount,
      figureExplanationMarkerCount: prior.markdown.figureExplanationMarkerCount,
    },
    externalMarkdown,
    externalPath,
    blockIds: prior.markdown.blockIds,
    priorReport: prior,
  };
};

const locateMarkdownAnchors = (markdown) => {
  const lines = markdown.split("\n"), anchors = [];
  for (let startLine = 0; startLine < lines.length; startLine++) {
    const match = lines[startLine].match(/^<!-- sestina:block:start:(mb_[a-f0-9]{24}):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):([a-f0-9]{64}) -->$/);
    if (!match) continue;
    const anchorId = match[1], endLine = lines.indexOf(`<!-- sestina:block:end:${anchorId} -->`, startLine + 1);
    if (endLine < 0) throw Error(`Missing end locator for ${anchorId}`);
    const body = lines.slice(startLine + 1, endLine).join("\n");
    anchors.push({
      anchorId,
      sectionId: Buffer.from(match[2], "base64url").toString("utf8"),
      blockId: Buffer.from(match[3], "base64url").toString("utf8"),
      baseTextSha256: match[4],
      body,
      startLine,
      endLine,
    });
    startLine = endLine;
  }
  const keys = anchors.map((anchor) => `${anchor.sectionId}\0${anchor.blockId}`);
  assert.equal(new Set(keys).size, anchors.length, "Each Markdown section/block locator must occur exactly once.");
  return { lines, anchors };
};
const modifyMarkdownBlock = (markdown, blockId, suffix, transform = (value) => `${value}${suffix}`, expectedCurrentDigest) => {
  const { lines, anchors } = locateMarkdownAnchors(markdown), match = anchors.filter((anchor) => anchor.blockId === blockId);
  assert.equal(match.length, 1, `Expected one export anchor for ${blockId}.`);
  const anchor = match[0];
  const expectedDigest = expectedCurrentDigest ?? anchor.baseTextSha256;
  assert.equal(sha256(Buffer.from(anchor.body, "utf8")), expectedDigest, `Current Markdown text digest differs for ${blockId}.`);
  const changed = transform(anchor.body);
  assert.notEqual(changed, anchor.body, `External edit did not change ${blockId}.`);
  lines.splice(anchor.startLine + 1, anchor.endLine - anchor.startLine - 1, changed);
  return lines.join("\n");
};
const safeProseBlocks = (read) => allBlocks(read).filter((block) => block.kind !== "figure" && block.kind !== "table" && typeof block.text === "string" && block.text.trim().length >= 24 && !isMarkdownTable(block.text) &&
  !(block.bindings?.length) && !(block.citations?.length) && !(block.sourceRefs?.length) && !(block.resultRefs?.length) && !(block.resultSources?.length));
const isMarkdownTable = (text) => /^\|[^\n]+\|\s*\r?\n\|[\s:|+-]+\|/m.test(text);
const hasNumericDataCell = (text) => {
  const lines = text.split(/\r?\n/);
  for (let index = 0; index + 2 < lines.length; index++) {
    if (!/^\|[^\n]+\|$/.test(lines[index]) || !/^\|[\s:|+-]+\|$/.test(lines[index + 1])) continue;
    for (let row = index + 2; row < lines.length && /^\|[^\n]+\|$/.test(lines[row]); row++) {
      const cells = lines[row].slice(1, -1).split("|");
      if (cells.slice(1).some((cell) => /(?<![\w.])[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?![\w.])/u.test(cell))) return true;
    }
  }
  return false;
};
const ruleTableGrid = (text) => text.split(/\r?\n/u)
  .filter((line) => /^\s*\|[^\n]*\|\s*$/u.test(line))
  .map((line) => line.trim().slice(1, -1).split("|").map((cell) => cell.trim()))
  .filter((cells) => !cells.every((cell) => /^:?-{3,}:?$/u.test(cell)));
const firstNumericReplacement = (text) => {
  const match = text.match(/(?<![\w.])[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?![\w.])/u);
  if (!match || match.index === undefined) return null;
  const value = Number(match[0]);
  if (!Number.isFinite(value)) return null;
  const replacement = String(value + 1);
  return { before: match[0], after: replacement, text: `${text.slice(0, match.index)}${replacement}${text.slice(match.index + match[0].length)}` };
};

const editLocalBlock = async (blockId, suffix, exactBaseRead = undefined) => {
  const historySelect = panel().getByLabel("读取确切历史稿", { exact: true });
  if (exactBaseRead && await historySelect.count()) {
    await historySelect.selectOption(exactBaseRead.manuscript.draftId);
    await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    await expect(articleForBlock(blockId).getByLabel("作者可编辑文字", { exact: true })).toHaveValue(blockById(exactBaseRead, blockId).text);
  }
  const selectedDraftId = await historySelect.count() ? await historySelect.inputValue() : undefined;
  const before = exactBaseRead ?? (selectedDraftId ? await readManuscript(selectedDraftId) : await getCurrentRead()),
    block = blockById(before, blockId), nextText = `${block.text}${suffix}`;
  const article = articleForBlock(blockId);
  await expect(article).toHaveCount(1);
  const editor = article.getByLabel("作者可编辑文字", { exact: true });
  await editor.fill(nextText);
  await expect(editor).toHaveValue(nextText);
  await clickPanelButton("保存稿件草稿");
  await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  const savedDraftId = await historySelect.count() ? await historySelect.inputValue() : (await catalog()).manuscripts.find(item => item.manuscriptId === manuscriptId)?.draftId;
  assert.ok(savedDraftId && savedDraftId !== before.manuscript.draftId, "The local parallel edit must become a separate manuscript draft from the exact selected base.");
  const saved = await readManuscript(savedDraftId);
  assert.equal(blockById(saved, blockId).text, nextText);
  return saved;
};
const beginUnsavedEditorEdit = async (read, blockId) => {
  const block = blockById(read, blockId), originalText = block.text,
    unsavedText = `${originalText} [TEMP_UNSAVED_EXTERNAL_ISOLATION_20261023]`,
    editor = articleForBlock(blockId).getByLabel("作者可编辑文字", { exact: true });
  await checkpoint("unsaved-editor-before-visible-check");
  await expect(editor).toBeVisible();
  await checkpoint("unsaved-editor-after-visible-check");
  await checkpoint("unsaved-editor-before-fill");
  await editor.fill(unsavedText);
  await checkpoint("unsaved-editor-after-fill");
  await expect(editor).toHaveValue(unsavedText);
  return { blockId, originalText, unsavedText };
};
const completeTrustedReview = async (mode, reason, externalCandidateId = undefined) => {
  let pendingDraftId;
  if (mode === "local") {
    const summary = (await catalog()).manuscripts.find(item => item.manuscriptId === manuscriptId);
    assert.ok(summary?.draftId, "The local Review must begin from an exact saved draft.");
    pendingDraftId = summary.draftId;
    const mainReasons = panel().getByLabel("采纳理由", { exact: true });
    await mainReasons.first().fill(reason);
    await clickPanelButton("准备正式采纳 Review");
  } else {
    const savedPanel = externalPanel().getByTestId("manuscript-external-saved");
    const draftIdMatch = (await savedPanel.innerText()).match(/md_[a-f0-9]{32}/);
    assert.ok(draftIdMatch, "The external Review must begin from the exact saved candidate draft.");
    pendingDraftId = draftIdMatch[0];
    await savedPanel.getByLabel("采纳理由", { exact: true }).fill(reason);
    await checkpoint("before-external-candidate-review-submit");
    await savedPanel.getByRole("button", { name: "将候选稿送入 Review", exact: true }).click();
    await checkpoint("after-external-candidate-review-submit");
  }
  await expect(page).toHaveURL(/\/project\/reviews\//, { timeout: 120_000 });
  if (mode === "external") await checkpoint("external-candidate-review-route-open");
  const trustedPending = app.waitForEvent("window", { timeout: 120_000 });
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const trusted = await trustedPending;
  observePage(trusted);
  await trusted.waitForURL(/trusted-preview\.html$/);
  await expect(trusted.locator("pre")).toContainText("append_revision");
  assert.equal(await trusted.evaluate(() => typeof window.sestinaDesktop), "undefined");
  await screenshot(`review-${mode}-${report.reviewReceipts?.length ?? 0}`, trusted);
  await trusted.locator("#confirm").click();
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible({ timeout: 120_000 });
  await openManuscript();
  const current = await readManuscript(pendingDraftId);
  assert.equal(current.manuscript.draftId, pendingDraftId, "Review verification must read the exact draft sent to Review, not whichever draft is newest in the catalog.");
  assert.ok(current.adoption?.revisionId && current.adoption.receiptId, "Review must append a formal revision and receipt.");
  if (mode === "external") {
    const formalHead = await readFormalHeadForCandidate(externalCandidateId);
    assert.equal(formalHead.comparison.head.draftId, pendingDraftId, "The reviewed external candidate must become the formal head of the same manuscript.");
    assert.equal(formalHead.comparison.head.adoption.receiptId, current.adoption.receiptId);
    assert.equal(formalHead.comparison.head.adoption.revisionId, current.adoption.revisionId);
  }
  report.reviewReceipts ??= [];
  report.reviewReceipts.push({ draftId: current.manuscript.draftId, artifactId: current.adoption.artifactId, revisionId: current.adoption.revisionId, receiptId: current.adoption.receiptId });
  return current;
};

const readExternalCandidates = () => command("manuscript_external_list", { manuscriptId });
const verifyNativePickerCancellation = async (filePath) => {
  if (pickerCancelVerified) return;
  const external = externalPanel();
  await checkpoint("before-picker-cancel-readonly-candidate-list");
  const candidatesBefore = await readExternalCandidates();
  await checkpoint("after-picker-cancel-readonly-candidate-list");
  await checkpoint("before-picker-cancel-readonly-formal-head");
  const headBefore = await getCurrentRead();
  await checkpoint("after-picker-cancel-readonly-formal-head");
  const inputHashBefore = sha256(await readFile(filePath)),
    beforeCandidates = candidatesBefore.candidates.map(item => `${item.candidateId}\0${item.rawDigest}\0${item.format}\0${item.baselineDraftId}`).sort();
  await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); });
  await checkpoint("before-native-picker-cancel");
  await external.getByRole("button", { name: "选择外部 Markdown／DOCX", exact: true }).click();
  await expect(external).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  await checkpoint("after-native-picker-cancel");
  await checkpoint("before-picker-cancel-readonly-candidate-list-after");
  const candidatesAfter = await readExternalCandidates();
  await checkpoint("after-picker-cancel-readonly-candidate-list-after");
  await checkpoint("before-picker-cancel-readonly-formal-head-after");
  const headAfter = await getCurrentRead();
  await checkpoint("after-picker-cancel-readonly-formal-head-after");
  const inputHashAfter = sha256(await readFile(filePath)),
    afterCandidates = candidatesAfter.candidates.map(item => `${item.candidateId}\0${item.rawDigest}\0${item.format}\0${item.baselineDraftId}`).sort();
  assert.deepEqual(afterCandidates, beforeCandidates, "Cancelling the native file picker must not create, replace, or remove a snapshot.");
  assert.equal(headAfter.manuscript.draftId, headBefore.manuscript.draftId);
  assert.equal(headAfter.adoption?.revisionId, headBefore.adoption?.revisionId);
  assert.equal(headAfter.adoption?.receiptId, headBefore.adoption?.receiptId);
  assert.equal(inputHashAfter, inputHashBefore, "Picker cancellation must leave the selected external file untouched.");
  report.pickerCancel = { candidateCountBefore: beforeCandidates.length, candidateCountAfter: afterCandidates.length, formalDraftId: headAfter.manuscript.draftId, fileSha256: inputHashAfter };
  pickerCancelVerified = true;
};
const selectExternalFile = async (filePath, baselineDraftId, expectedFormat, { requireParserUpgradeFrom } = {}) => {
  const external = externalPanel();
  const trace = async (name, action) => {
    await checkpoint(`${name}-starting`);
    const value = await action();
    await checkpoint(`${name}-complete`);
    return value;
  };
  await trace("external-panel-visible", () => expect(external).toBeVisible());
  await checkpoint("before-external-baseline-list-load");
  await trace("external-baseline-list-load-click", () => external.getByRole("button", { name: "读取基线与已存候选", exact: true }).click());
  await trace("external-baseline-list-load-ready", () => expect(external).toHaveAttribute("aria-busy", "false", { timeout: 120_000 }));
  await checkpoint("after-external-baseline-list-load");
  await trace("external-baseline-select", () => external.getByLabel("导出时的确切本地基线", { exact: true }).selectOption(baselineDraftId));
  await trace("external-file-dialog-prepare", () => app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, filePath));
  await checkpoint("before-native-picker-file-selection");
  await trace("external-file-picker-click", () => external.getByRole("button", { name: "选择外部 Markdown／DOCX", exact: true }).click());
  await checkpoint("after-native-picker-file-selection-click");
  const comparison = external.getByTestId("manuscript-external-comparison");
  await trace("external-comparison-ready", () => expect(external).toHaveAttribute("aria-busy", "false", { timeout: 120_000 }));
  const importError = external.getByRole("alert");
  if (await importError.count()) throw new Error(`External import failed: ${await importError.innerText()}`);
  await trace("external-comparison-visible", () => expect(comparison).toBeVisible());
  await checkpoint("after-external-comparison-ready");
  const fileBytes = await trace("external-selected-file-read", () => readFile(filePath)), digest = sha256(fileBytes);
  await checkpoint("before-external-candidate-list-read");
  const listed = await trace("external-candidate-list-read", () => readExternalCandidates());
  await checkpoint("after-external-candidate-list-read");
  const matching = listed.candidates.filter((entry) => entry.available !== false && entry.rawDigest === digest && entry.format === expectedFormat && entry.baselineDraftId === baselineDraftId);
  const snapshots = [];
  for (const entry of matching) {
    await checkpoint(`before-external-snapshot-read-${snapshots.length + 1}`);
    snapshots.push({ entry, snapshot: await command("manuscript_external_read", { candidateId: entry.candidateId }) });
    await checkpoint(`after-external-snapshot-read-${snapshots.length}`);
  }
  const upgradedSnapshots = snapshots.filter(({ snapshot }) => snapshot.parserVersion === targetExternalParserVersion);
  assert.ok(upgradedSnapshots.length > 0, `The exact selected bytes must be frozen with parser ${targetExternalParserVersion}.`);
  if (requireParserUpgradeFrom) {
    const retainedOld = snapshots.filter(({ snapshot }) => snapshot.parserVersion === requireParserUpgradeFrom);
    assert.equal(retainedOld.length, 1, `The prior parser ${requireParserUpgradeFrom} snapshot must remain readable exactly once after reselecting the same bytes.`);
    const upgraded = upgradedSnapshots.find(({ entry }) => entry.candidateId !== retainedOld[0].entry.candidateId);
    assert.ok(upgraded, "The same bytes parsed under the new parser must produce a distinct immutable candidate; it must not replace the old snapshot.");
    const retainedIntermediate = snapshots.filter(({ snapshot }) => snapshot.parserVersion === "1.0.1");
    assert.equal(retainedIntermediate.length, 1, "The earlier parser 1.0.1 snapshot must remain readable after the 1.0.2 reparse.");
    report.markdown.parserUpgrade = {
      retainedCandidateId: retainedOld[0].entry.candidateId,
      retainedParserVersion: retainedOld[0].snapshot.parserVersion,
      retainedIntermediateCandidateId: retainedIntermediate[0].entry.candidateId,
      retainedIntermediateParserVersion: retainedIntermediate[0].snapshot.parserVersion,
      newCandidateId: upgraded.entry.candidateId,
      newParserVersion: upgraded.snapshot.parserVersion,
      sameRawDigest: upgraded.snapshot.rawDigest === retainedOld[0].snapshot.rawDigest,
      oldCandidateRetained: true,
    };
    assert.equal(upgraded.snapshot.rawDigest, retainedOld[0].snapshot.rawDigest);
  }
  const candidate = upgradedSnapshots[0]?.entry;
  assert.ok(candidate, `The selected ${expectedFormat} snapshot was not persisted with the exact bytes and baseline.`);
  await checkpoint("before-external-comparison-read");
  const kernelComparison = await command("manuscript_external_compare", { candidateId: candidate.candidateId });
  report.kernelComparisonDiagnostics ??= [];
  report.kernelComparisonDiagnostics.push({
    candidateId: candidate.candidateId,
    rawDigest: digest,
    baselineDraftId,
    format: expectedFormat,
    comparison: kernelComparison,
  });
  await checkpoint("external-kernel-comparison-captured");
  await checkpoint("after-external-comparison-read");
  assert.equal(kernelComparison.snapshot.rawDigest, digest);
  assert.equal(kernelComparison.snapshot.parserVersion, targetExternalParserVersion);
  assert.equal(kernelComparison.snapshot.baseline.draftId, baselineDraftId);
  report.lastExternalCandidate = { candidateId: candidate.candidateId, filePath, digest, baselineDraftId, format: expectedFormat };
  return { candidate, comparison, kernelComparison };
};

const inspectComparisonUi = async (lookups) => {
  const comparison = externalPanel().getByTestId("manuscript-external-comparison"),
    initialLocale = "zh",
    themeChoices = [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]];
  report.comparisonViewports = [];
  for (const en of [false, true]) {
    await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
    await expect(externalPanel().getByRole("heading", { name: en ? "Import external edits" : "导入外部修改", exact: true })).toBeVisible();
    for (const [theme, zh, english] of themeChoices) {
      await page.getByRole("button", { name: en ? "Appearance" : "外观", exact: true }).click();
      await page.getByRole("radio", { name: en ? english : zh, exact: true }).check();
      await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
      for (const width of [1100, 1440]) {
        await app.evaluate(({ BrowserWindow }, size) => { const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setContentSize(size, 1000); }, width);
        await page.waitForFunction((size) => innerWidth === size, width);
        await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await expect(comparison).toBeVisible();
        const details = await page.evaluate(() => ({
          width: innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          fontSize: getComputedStyle(document.documentElement).fontSize,
        }));
        assert.ok(details.scrollWidth <= details.clientWidth + 2, JSON.stringify({ en, theme, width, details }));
        assert.ok(Number.parseFloat(details.fontSize) >= 32, JSON.stringify(details));
        const select = externalPanel().getByLabel(lookups.keyboardChoice.label(en), { exact: true });
        await select.focus();
        await expect(select).toBeFocused();
        assert.equal(await select.inputValue(), "local");
        await select.press("ArrowDown"); await select.press("ArrowUp"); await select.press("Enter");
        assert.equal(await select.inputValue(), "local");
        const image = await screenshot(`comparison-${en ? "en" : "zh"}-${theme}-${width}-200`);
        report.comparisonViewports.push({ en, theme, width, ...details, screenshot: image });
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      }
    }
  }
  await page.getByRole("button", { name: initialLocale === "zh" ? "中文" : "EN", exact: true }).click();
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await page.getByRole("radio", { name: "浅色", exact: true }).check();
  await page.getByRole("button", { name: "应用外观", exact: true }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 1000));
  await page.waitForFunction(() => innerWidth === 1440);

  const score = (block) => ["base", "current", "external"].flatMap(side => [block[`${side}Text`], block[`${side}FigureCaption`], block[`${side}FigureAuthorExplanation`]])
    .reduce((total, value) => total + (typeof value === "string" ? value.length : 0), 0);
  const longestBlock = [...lookups.kernelComparison.blocks].sort((left, right) => score(right) - score(left))[0];
  assert.ok(longestBlock && score(longestBlock) > 0, "The real comparison must contain at least one text-bearing block.");
  const longestRow = comparison.getByTestId(`external-block-${longestBlock.blockId}`);
  if (!(await longestRow.evaluate(element => element.open))) await longestRow.locator("summary").click();
  await expect(longestRow.locator(".manuscript-external-columns")).toBeVisible();
  const sides = ["base", "current", "external"];
  const sideHeadings = ["导出基线", "当前正式稿", "外部候选"];
  await expect(longestRow.locator(".manuscript-external-columns > section")).toHaveCount(3);
  for (const [index, side] of sides.entries()) {
    const column = longestRow.locator(".manuscript-external-columns > section").nth(index),
      actual = await column.locator("pre").allTextContents(),
      expected = [longestBlock[`${side}Text`] ?? ""];
    await expect(column.locator("h5")).toHaveText(sideHeadings[index]);
    for (const property of [`${side}FigureCaption`, `${side}FigureAuthorExplanation`]) {
      if (longestBlock[property] !== undefined) expected.push(longestBlock[property]);
    }
    assert.deepEqual(actual, expected, `The visible ${side} column for ${longestBlock.blockId} must match the Kernel comparison text exactly.`);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 1600));
  await page.waitForFunction(() => innerWidth === 1100);
  await longestRow.scrollIntoViewIfNeeded();
  const longTextViewport = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    fontSize: getComputedStyle(document.documentElement).fontSize,
  }));
  assert.ok(longTextViewport.scrollWidth <= longTextViewport.clientWidth + 2, JSON.stringify(longTextViewport));
  assert.ok(Number.parseFloat(longTextViewport.fontSize) >= 32, JSON.stringify(longTextViewport));
  const longTextScreenshot = await screenshot("comparison-longest-text-200");
  report.longTextComparison = {
    blockId: longestBlock.blockId,
    status: longestBlock.status,
    textLengths: Object.fromEntries(sides.map(side => [side, longestBlock[`${side}Text`]?.length ?? 0])),
    allThreeColumnsMatchKernel: true,
    viewport: longTextViewport,
    screenshot: longTextScreenshot,
  };
  const conflictRow = lookups.conflictBlockId ? comparison.getByTestId(`external-block-${lookups.conflictBlockId}`) : undefined,
    calibrationRow = lookups.calibrationBlockId ? comparison.getByTestId(`external-block-${lookups.calibrationBlockId}`) : undefined;
  if (conflictRow) {
    await expect(conflictRow).toContainText(/双方修改|conflict/i);
    await conflictRow.scrollIntoViewIfNeeded();
    report.conflictComparisonScreenshot = await screenshot("comparison-conflict-200");
  }
  if (calibrationRow) {
    await expect(calibrationRow).toContainText(/待校准|calibration/i);
    await calibrationRow.scrollIntoViewIfNeeded();
    report.calibrationComparisonScreenshot = await screenshot("comparison-calibration-200");
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 1000));
  await page.waitForFunction(() => innerWidth === 1440);
};

const makeDocxWithDocumentXml = (bytes, transform) => {
  const entries = unzipSync(bytes), xml = Buffer.from(entries["word/document.xml"] ?? []).toString("utf8");
  assert.ok(xml, "DOCX must contain word/document.xml.");
  entries["word/document.xml"] = Buffer.from(transform(xml), "utf8");
  return zipSync(entries, { level: 6 });
};
const xmlAttribute = (tag, name) => tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];
const damageBookmark = (bytes, name, mode, otherName) => makeDocxWithDocumentXml(bytes, (xml) => {
  const starts = [...xml.matchAll(/<w:bookmarkStart\b[^>]*>/g)].map((match) => match[0]);
  const chosen = starts.filter((tag) => xmlAttribute(tag, "w:name") === (mode === "duplicate" ? otherName : name));
  assert.equal(chosen.length, 1, `Expected one bookmarkStart for ${mode === "duplicate" ? otherName : name}.`);
  const originalTag = chosen[0], id = xmlAttribute(originalTag, "w:id");
  assert.ok(id);
  if (mode === "missing") {
    const endTags = [...xml.matchAll(/<w:bookmarkEnd\b[^>]*>/g)].map((match) => match[0]).filter((tag) => xmlAttribute(tag, "w:id") === id);
    assert.equal(endTags.length, 1, `Expected one matching bookmarkEnd for ${name}.`);
    return xml.replace(originalTag, "").replace(endTags[0], "");
  }
  return xml.replace(originalTag, originalTag.replace(`w:name="${otherName}"`, `w:name="${name}"`));
});

const runWordEdit = async (docxPath, paragraphBlockId, tableBlockId) => {
  const helper = join(root, "tests/agent-cycle/word-edit-manuscript-reflow.ps1"), resultPath = join(runArea, "word-edit-report.json");
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", helper, "-Docx", docxPath, "-AreaRoot", area, "-ReportPath", resultPath,
    "-ParagraphBlockId", paragraphBlockId, "-TableBlockId", tableBlockId];
  const process = spawn("powershell.exe", args, { cwd: root, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  process.stdout.on("data", (chunk) => { stdout = `${stdout}${chunk}`.slice(-12_000); });
  process.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-12_000); });
  const [exitCode] = await once(process, "close");
  report.wordHelper = { pid: process.pid, exitCode, stdout, stderr, helper };
  assert.equal(exitCode, 0, `The task-owned Word IDispatch edit failed: ${stderr || stdout}`);
  const result = JSON.parse(await readFile(resultPath, "utf8"));
  assert.equal(result.status, "complete", result.error ?? "Word did not complete actual save-close-reopen verification.");
  assert.equal(result.updateLinksAtOpenRestored, true, "The task-owned Word instance must restore its original UpdateLinksAtOpen preference.");
  assert.equal(result.processExited, true, "The task-owned Word instance must close after the real save-reopen check.");
  assert.equal(result.originalInputUnchanged, true);
  assert.equal(result.bookmarkCountBefore, result.bookmarkCountAfter);
  assert.equal(result.customManifestBeforeSha256, result.customManifestAfterSha256);
  assert.equal(result.paragraphEdit.blockId, paragraphBlockId);
  assert.equal(result.tableCellEdit.blockId, tableBlockId);
  report.wordEdit = result;
  return result;
};

const exportFinalDocxPdf = async (adoptedRead) => {
  await setHandoffSelection(adoptedRead.manuscript.draftId, ["docx", "pdf"]);
  const projection = await readHandoffPreview();
  await clickPanelButton("生成所选格式");
  const preparation = panel().locator(".manuscript-export-preparation-panel");
  await expect(preparation).toBeVisible({ timeout: 120_000 });
  await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
  const docxPath = join(output, "final-adopted-manuscript.docx"), pdfPath = join(output, "final-adopted-manuscript.pdf");
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, docxPath);
  await clickPanelButton("保存 DOCX");
  await expect(panel()).toContainText("文件已保存并重新核对", { timeout: 120_000 });
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, pdfPath);
  await clickPanelButton("保存 PDF");
  await expect(panel()).toContainText("文件已保存并重新核对", { timeout: 120_000 });
  const docx = await readFile(docxPath), pdf = await readFile(pdfPath), archive = unzipSync(docx), customXml = Buffer.from(archive["docProps/custom.xml"] ?? []).toString("utf8");
  assert.ok(customXml.includes("SestinaReflowManifest"));
  const encoded = customXml.match(/<vt:lpwstr>([\s\S]*?)<\/vt:lpwstr>/)?.[1];
  assert.ok(encoded, "Final DOCX must contain the Sestina reflow manifest property.");
  const manifest = JSON.parse(encoded.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
  assert.equal(manifest.identity.manuscriptId, manuscriptId);
  assert.equal(manifest.identity.draftId, adoptedRead.manuscript.draftId);
  assert.equal(manifest.identity.revisionId, adoptedRead.adoption.revisionId);
  assert.ok(manifest.anchors.length > 0);
  assert.ok(pdf.byteLength > 1000);
  report.finalExports = {
    docxPath, pdfPath, docxBytes: docx.byteLength, pdfBytes: pdf.byteLength,
    docxSha256: sha256(docx), pdfSha256: sha256(pdf), projectionHash: projection.projectionHash,
    manifestIdentity: manifest.identity, anchors: manifest.anchors.length,
  };
  return { docxPath, pdfPath, manifest };
};

try {
  await mkdir(runArea, { recursive: false });
  await mkdir(output, { recursive: true });
  assert.ok(await stat(join(project, ".sestina", "state.sqlite")).then(() => true, () => false), `The isolated synthetic project is missing: ${project}`);
  assert.ok(await stat(acceptedReportPath).then(() => true, () => false), `Accepted synthetic project evidence is missing: ${acceptedReportPath}`);
  const acceptedEvidence = JSON.parse(await readFile(acceptedReportPath, "utf8"));
  assert.equal(acceptedEvidence.passed, true, "Continue only from the retained passed synthetic project evidence.");
  if (localReviewResumeReportPath) {
    localReviewResumeReport = JSON.parse(await readFile(localReviewResumeReportPath, "utf8"));
    assert.equal(localReviewResumeReport.stage, "markdown-local-parallel-revision-reviewed", "Resume only from the exact report checkpoint after the parallel local Review.");
    assert.equal(localReviewResumeReport.manuscriptId, acceptedEvidence.manuscriptId);
    const priorLocalReview = localReviewResumeReport.reviewReceipts?.at(-1);
    assert.ok(priorLocalReview?.draftId && priorLocalReview.receiptId && priorLocalReview.revisionId, "The resume report must retain the exact R2 draft, receipt, and revision.");
    assert.equal(priorLocalReview.artifactId, acceptedEvidence.exportArtifactId, "Resume only within the original manuscript artifact.");
  }
  if (importCheckpointReportPath) {
    importCheckpointReport = JSON.parse(await readFile(importCheckpointReportPath, "utf8"));
    assert.equal(importCheckpointReport.stage, "after-external-comparison-read", "Resume only from the report captured after the second immutable snapshot comparison.");
    assert.equal(importCheckpointReport.manuscriptId, acceptedEvidence.manuscriptId);
    assert.equal(importCheckpointReport.markdown.baselineDraftId, localReviewResumeReport.markdown.baselineDraftId);
    assert.equal(importCheckpointReport.kernelComparisonDiagnostics?.length, 2, "The incomplete report must retain both original and changed-file comparison DTOs.");
    assert.equal(importCheckpointReport.dirtyEditorTest?.preservedThroughImport, true, "Reuse only the completed import-isolation evidence.");
    assert.ok(importCheckpointReport.pickerCancel, "The incomplete report must retain the completed picker-cancel verification.");
  }
  if (mergeResumeReportPath) {
    mergeResumeReport = JSON.parse(await readFile(mergeResumeReportPath, "utf8"));
    assert.equal(mergeResumeReport.stage, "after-formal-head-check-after-merge-edit", "Resume after the already verified saved-merge invalidation and formal-head check.");
    assert.equal(mergeResumeReport.manuscriptId, acceptedEvidence.manuscriptId);
    assert.equal(mergeResumeReport.markdown?.mergeSaveInvalidation?.savedPanelCleared, true);
    assert.match(mergeResumeReport.markdown?.reusedInitialSelectiveCandidateDraftId ?? "", /^md_[a-f0-9]{32}$/u);
    assert.equal(mergeResumeReport.markdown.mergeSaveInvalidation.formalRevisionId, localReviewResumeReport.reviewReceipts.at(-1).revisionId);
  }
  if (savedMarkdownResumeReportPath) {
    savedMarkdownResumeReport = JSON.parse(await readFile(savedMarkdownResumeReportPath, "utf8"));
    assert.ok(["after-formal-head-check-after-discard", "after-external-candidate-review-submit"].includes(savedMarkdownResumeReport.stage), "Resume only after the dirty editor was discarded and the exact candidate was recovered, before any formal adoption.");
    assert.equal(savedMarkdownResumeReport.manuscriptId, acceptedEvidence.manuscriptId);
    assert.equal(savedMarkdownResumeReport.markdown?.savedDraftRecovery?.comparisonCleared, true);
    assert.equal(savedMarkdownResumeReport.markdown?.savedDraftRecovery?.exactDraftRestored, true);
    assert.equal(savedMarkdownResumeReport.markdown?.savedDraftRecovery?.draftId, savedMarkdownResumeReport.markdown?.finalSelectiveDraftAfterMergeInvalidation);
    assert.match(savedMarkdownResumeReport.markdown.savedDraftRecovery.draftId, /^md_[a-f0-9]{32}$/u);
    assert.match(savedMarkdownResumeReport.lastExternalCandidate?.candidateId ?? "", /^mat_[a-f0-9]{32}$/u);
    if (savedMarkdownResumeReport.stage === "after-formal-head-check-after-discard") assert.match(savedMarkdownResumeReport.failure ?? "", /toHaveURL/);
    if (savedMarkdownResumeReport.stage === "after-external-candidate-review-submit") {
      assert.equal(savedMarkdownResumeReport.markdown?.reusedSavedCandidate?.draftId, savedMarkdownResumeReport.markdown?.savedDraftRecovery?.draftId);
      assert.ok(savedMarkdownResumeReport.reviewSubmitRejected?.message, "A resumed Review submit attempt must retain its explicit rejection evidence.");
    }
    assert.equal(savedMarkdownResumeReport.reviewReceipts?.at(-1)?.revisionId, localReviewResumeReport?.reviewReceipts?.at(-1)?.revisionId);
  }
  if (wordEditResumeReportPath) {
    wordEditResumeReport = JSON.parse(await readFile(wordEditResumeReportPath, "utf8"));
    assert.ok(["docx-local-parallel-revision-reviewed", "before-external-baseline-list-load"].includes(wordEditResumeReport.stage), "Resume only from the Word-save checkpoint after the local R4 Review.");
    assert.equal(wordEditResumeReport.manuscriptId, acceptedEvidence.manuscriptId);
    assert.ok(wordEditResumeReport.runArea?.startsWith(area), "Reuse only the task-owned Word checkpoint inside this synthetic acceptance area.");
    const word = JSON.parse(await readFile(join(wordEditResumeReport.runArea, "word-edit-report.json"), "utf8")),
      docx = wordEditResumeReport.docx ?? {}, receipt = wordEditResumeReport.reviewReceipts?.at(-1);
    assert.equal(word.status, "complete", word.error ?? "The retained Word copy must have passed save-close-reopen verification.");
    assert.equal(word.processExited, true);
    assert.equal(word.originalInputUnchanged, true);
    assert.equal(word.bookmarkCountBefore, 492);
    assert.equal(word.bookmarkCountAfter, 492);
    assert.equal(word.customManifestBeforeSha256, word.customManifestAfterSha256);
    assert.equal(word.baselineIdentity?.manuscriptId, acceptedEvidence.manuscriptId);
    assert.equal(word.baselineIdentity?.draftId, docx.baselineDraftId);
    assert.equal(word.baselineIdentity?.revisionId, docx.baselineRevisionId);
    assert.equal(word.tableCellEdit?.blockId, docx.tableCellAnchor?.blockId);
    assert.equal(word.tableCellEdit?.nodeId, docx.tableCellAnchor?.nodeId);
    assert.equal(word.tableCellEdit?.textBefore, "2.5");
    assert.equal(word.tableCellEdit?.numericEdit?.before, "2.5");
    assert.equal(word.tableCellEdit?.numericEdit?.after, "3.5");
    assert.equal(docx.wordNumericChange?.before, "2.5");
    assert.equal(docx.wordNumericChange?.after, "3.5");
    assert.equal(docx.tableCellAnchor?.textAfter, "3.5");
    assert.ok(docx.sourcePath?.startsWith(area) && docx.wordSavedCopyPath?.startsWith(area));
    assert.equal(sha256(await readFile(docx.sourcePath)), docx.sourceSha256, "The exact R3 export must still match its frozen SHA before reuse.");
    assert.equal(sha256(await readFile(docx.wordSavedCopyPath)), word.editableCopySha256, "Reuse only the exact Word-saved copy that passed the anchored-value check.");
    assert.equal(word.editableCopy, docx.wordSavedCopyPath);
    assert.ok(receipt?.draftId && receipt.revisionId && receipt.receiptId, "The Word resume checkpoint must retain the R4 Review receipt.");
    assert.equal(receipt.artifactId, acceptedEvidence.exportArtifactId);
    assert.equal(receipt.revisionId, wordEditResumeReport.reviewReceipts.at(-1).revisionId);
    assert.ok(docx.parallelDraftBase?.formalHeadStayedR3 && docx.parallelDraftBase?.exploratoryDraftPreserved);
    wordEditResumeReport.wordEdit = word;
    wordEditResumeReport.docx.wordEditReportPath = join(wordEditResumeReport.runArea, "word-edit-report.json");
  }
  if (finishResumeReportPath) {
    finishResumeReport = JSON.parse(await readFile(finishResumeReportPath, "utf8"));
    const docx = finishResumeReport.docx ?? {}, adoption = docx.selectiveAdoption,
      receipt = finishResumeReport.reviewReceipts?.at(-1), word = finishResumeReport.wordEdit,
      duplicate = finishResumeReport.kernelComparisonDiagnostics?.find(({ comparison }) =>
        comparison.unmapped?.some((item) => item.reason === "anchor_duplicate") && comparison.unsupported?.some((item) => item.code === "duplicate_anchor")),
      missing = finishResumeReport.kernelComparisonDiagnostics?.find(({ comparison }) =>
        comparison.unmapped?.some((item) => item.reason === "anchor_missing") && comparison.unsupported?.some((item) => item.code === "missing_anchor")),
      wordCandidate = finishResumeReport.kernelComparisonDiagnostics?.find(({ rawDigest, comparison }) =>
        rawDigest === word?.editableCopySha256 && comparison.snapshot?.parserVersion === targetExternalParserVersion && comparison.snapshot?.baseline?.draftId === docx.baselineDraftId);
    assert.equal(finishResumeReport.stage, "after-external-comparison-read", "Finish only from the retained duplicate-anchor comparison checkpoint.");
    assert.equal(finishResumeReport.manuscriptId, acceptedEvidence.manuscriptId);
    assert.equal(finishResumeReport.project, project);
    assert.match(finishResumeReport.failure ?? "", /toContainText\(expected\) failed/u, "The retained run must have stopped only at the duplicate candidate's collapsed-column heading assertion.");
    assert.ok(wordCandidate && duplicate && missing, "The retained report must include frozen Word, missing-anchor and duplicate-anchor comparisons.");
    assert.equal(word?.status, "complete");
    assert.equal(docx.wordNumericChange?.before, "2.5");
    assert.equal(docx.wordNumericChange?.after, "3.5");
    assert.equal(word.editableCopySha256, "738e7db2bc87d98928a5b3cec21560cfe85f8148ba0f45dfbac0308cad7f4b7e");
    assert.equal(sha256(await readFile(docx.sourcePath)), docx.sourceSha256, "The R3 baseline DOCX must remain byte-for-byte unchanged.");
    assert.equal(sha256(await readFile(docx.wordSavedCopyPath)), word.editableCopySha256, "Finish only from the verified, unchanged Word-saved copy.");
    assert.equal(duplicate.candidateId, "mat_c44d60b87c6212d95d790d96b2088619");
    assert.equal(duplicate.comparison.snapshot.rawDigest, "7de2be9819492bcaae1baaca589fcd9ae18c966eaa380b79255ca31fe4de6cc0");
    assert.equal(duplicate.comparison.blocks.length, 0);
    assert.ok(duplicate.comparison.unmapped.length > 0 && duplicate.comparison.unsupported.some((item) => item.code === "duplicate_anchor"));
    assert.equal(missing.comparison.unmapped.some((item) => item.reason === "anchor_missing"), true);
    assert.equal(duplicate.comparison.head.draftId, receipt?.draftId);
    assert.equal(duplicate.comparison.head.adoption?.revisionId, receipt?.revisionId);
    assert.equal(duplicate.comparison.head.adoption?.receiptId, receipt?.receiptId);
    assert.equal(adoption?.candidateDraftId, receipt?.draftId);
    assert.equal(adoption?.adoptedRevisionId, receipt?.revisionId);
    assert.equal(adoption?.adoptedReceiptId, receipt?.receiptId);
    assert.equal(receipt?.revisionId, "rrev_159JDCW5AC7BCC1GDB7S43B6Y6");
    assert.equal(receipt?.receiptId, "rrcp_7EJKGY6XZ48J641PJEVYTHXD4J");
    assert.equal(adoption?.tableBindingStatus, "needs_calibration");
    assert.equal(adoption?.tableUpdateStatus, "needs_calibration");
    const duplicatePath = join(finishResumeReport.runArea, "artifacts", "word-anchor-duplicated.docx");
    assert.equal(sha256(await readFile(duplicatePath)), duplicate.comparison.snapshot.rawDigest, "The duplicated-anchor candidate must still match its frozen bytes.");
    finishResumeReport.docx.duplicateAnchorPath = duplicatePath;
  }
  if (buttonResumeReportPath) {
    buttonResumeReport = JSON.parse(await readFile(buttonResumeReportPath, "utf8"));
    const receipt = buttonResumeReport.reviewReceipts?.at(-1), docx = buttonResumeReport.docx ?? {};
    assert.equal(buttonResumeReport.stage, "finish-three-way-and-calibration-screenshots-captured");
    assert.equal(buttonResumeReport.manuscriptId, acceptedEvidence.manuscriptId);
    assert.equal(buttonResumeReport.project, project);
    assert.match(buttonResumeReport.failure ?? "", /scrollWidth.*1746/u, "Resume only after the unrelated expanded duplicate-anchor list caused the viewport overflow check to stop.");
    assert.equal(receipt?.revisionId, docx.selectiveAdoption?.adoptedRevisionId);
    assert.equal(receipt?.receiptId, docx.selectiveAdoption?.adoptedReceiptId);
    assert.ok(buttonResumeReport.finalExports?.docxPath && buttonResumeReport.finalExports?.pdfPath);
    assert.equal(sha256(await readFile(buttonResumeReport.finalExports.docxPath)), buttonResumeReport.finalExports.docxSha256);
    assert.equal(sha256(await readFile(buttonResumeReport.finalExports.pdfPath)), buttonResumeReport.finalExports.pdfSha256);
    assert.ok(docx.threeWayConflictScreenshot && docx.calibrationScreenshot && docx.missingAnchorScreenshot && docx.duplicateAnchorScreenshot);
    assert.ok(docx.duplicateAnchorCandidate?.candidateId && docx.duplicateAnchorPath);
    assert.equal(sha256(await readFile(docx.duplicateAnchorPath)), docx.duplicateAnchorCandidate.rawDigest);
  }
  const electronMetadata = await stat(electronExecutable);
  assert.ok(electronMetadata.size > 100_000_000, `The fixed workspace Electron binary is missing or incomplete: ${electronExecutable}`);
  report.electronExecutable = electronExecutable;
  report.electronBinaryBytes = electronMetadata.size;
  manuscriptId = acceptedEvidence.manuscriptId;
  report.parentAcceptanceReport = acceptedReportPath;
  report.manuscriptId = manuscriptId;
  report.projectStateSha256Before = sha256(await readFile(join(project, ".sestina", "state.sqlite")));
  if (!localReviewResumeReportPath && !markdownAdoptionResumeReportPath && !finishResumeReportPath && !buttonResumeReportPath) assert.equal(report.projectStateSha256Before, expectedStateSha256, "Use the clean, exact verified project copy for the initial real desktop run.");
  initialProjectSha256 = report.projectStateSha256Before;
  await checkpoint("isolated-synthetic-copy-verified");
  await launch();
  await openProject();
  if (buttonResumeReportPath) {
    const prior = buttonResumeReport, receipt = prior.reviewReceipts.at(-1), docx = prior.docx,
      duplicateCandidateId = docx.duplicateAnchorCandidate.candidateId;
    report.screenshots = [...prior.screenshots];
    report.reviewReceipts = [...prior.reviewReceipts]; report.markdown = prior.markdown; report.docx = { ...docx, resumedButtonViewReport: buttonResumeReportPath };
    report.finalExports = prior.finalExports; report.finalRevisionId = prior.finalRevisionId; report.finalReceiptId = prior.finalReceiptId;
    report.wordEdit = prior.wordEdit; report.agentRunsBefore = [...prior.agentRunsBefore];
    await openManuscript("continue-writing-button-open-manuscript");
    initialRuns = (await command("agent_list")).map((item) => item.id).sort();
    assert.deepEqual(initialRuns, [...prior.agentRunsBefore].sort());
    const history = panel().getByLabel("读取确切历史稿", { exact: true });
    const loadCandidates = externalPanel().getByRole("button", { name: "读取基线与已存候选", exact: true });
    await loadCandidates.scrollIntoViewIfNeeded(); await loadCandidates.click();
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    const candidateSelect = externalPanel().getByLabel("恢复已存外部候选", { exact: true });
    await candidateSelect.selectOption(duplicateCandidateId);
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    const pending = externalPanel().getByTestId("manuscript-external-comparison"),
      duplicateIssue = pending.locator("details").filter({ hasText: "定位重复，不能自动选择其中一处" }).first();
    await expect(pending.getByRole("heading", { name: "未映射内容", exact: true })).toBeVisible();
    await expect(duplicateIssue).toBeVisible();
    await duplicateIssue.locator("summary").click();
    await history.selectOption(docx.baselineDraftId);
    await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    await expect(history).toHaveValue(docx.baselineDraftId);
    const r3Read = await readManuscript(docx.baselineDraftId);
    assert.equal(r3Read.adoption?.revisionId, docx.baselineRevisionId);
    assert.equal(r3Read.adoption?.receiptId, prior.reviewReceipts[1].receiptId);
    report.continueWritingButtonScreenshots = [];
    for (const [en, locale] of [[false, "zh"], [true, "en"]]) {
      await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
      const button = panel().getByRole("button", { name: en ? "Continue writing from this version" : "从此版本继续写作", exact: true });
      await expect(button).toBeVisible(); await expect(button).toBeEnabled();
      await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setContentSize(1100, 1500); window.focus(); });
      await page.waitForFunction(() => innerWidth === 1100);
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      const layout = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, fontSize: getComputedStyle(document.documentElement).fontSize }));
      assert.ok(layout.scrollWidth <= layout.clientWidth + 2, JSON.stringify(layout));
      assert.ok(Number.parseFloat(layout.fontSize) >= 32, JSON.stringify(layout));
      if (!en) {
        await duplicateIssue.scrollIntoViewIfNeeded();
        report.docx.duplicatePending200Screenshot = await screenshot("docx-duplicate-anchor-pending-zh-1100-200");
        const pendingLayout = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, fontSize: getComputedStyle(document.documentElement).fontSize }));
        assert.ok(pendingLayout.scrollWidth <= pendingLayout.clientWidth + 2, JSON.stringify(pendingLayout));
        report.docx.duplicatePending200Layout = pendingLayout;
      }
      await button.focus(); await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
      await expect(button).toBeFocused();
      const path = await screenshot(`continue-writing-r3-${locale}-1100-200-keyboard`);
      report.continueWritingButtonScreenshots.push({ locale, ...layout, focusedByKeyboard: true, screenshot: path });
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 1000));
    const currentHead = await command("manuscript_external_compare", { candidateId: duplicateCandidateId });
    assert.equal(currentHead.head.draftId, receipt.draftId);
    assert.equal(currentHead.head.adoption.revisionId, receipt.revisionId);
    assert.equal(currentHead.head.adoption.receiptId, receipt.receiptId);
    assert.deepEqual((await command("agent_list")).map((item) => item.id).sort(), initialRuns);
    report.projectStateSha256After = sha256(await readFile(join(project, ".sestina", "state.sqlite")));
    assert.equal(report.projectStateSha256After, report.projectStateSha256Before, "Button visibility and keyboard inspection must not write project state.");
    report.externalModelRequests = 0; report.additionalAnalysisRuns = 0;
    await shutdown();
    assert.deepEqual(report.errors, []); assert.deepEqual(report.externalRequests, []); assert.deepEqual(report.cleanupErrors, []);
    report.passed = true;
    await checkpoint("continue-writing-button-zh-en-200-keyboard-complete");
    throw Object.assign(new Error("button_checkpoint_complete"), { preflightComplete: true });
  }
  if (finishResumeReportPath) {
    const prior = finishResumeReport, docx = prior.docx, receipt = prior.reviewReceipts.at(-1),
      diagnostics = prior.kernelComparisonDiagnostics,
      duplicate = diagnostics.find(({ comparison }) => comparison.unmapped?.some((item) => item.reason === "anchor_duplicate")),
      missing = diagnostics.find(({ comparison }) => comparison.unmapped?.some((item) => item.reason === "anchor_missing")),
      wordCandidate = diagnostics.find(({ rawDigest }) => rawDigest === prior.wordEdit.editableCopySha256);
    report.screenshots = [...prior.screenshots];
    report.reviewReceipts = [...prior.reviewReceipts];
    report.markdown = prior.markdown;
    report.docx = { ...docx, resumedFinishCheckpoint: finishResumeReportPath };
    report.wordEdit = prior.wordEdit;
    report.agentRunsBefore = [...prior.agentRunsBefore];
    await checkpoint("finish-from-r5-checkpoint-verified");

    const frozenDuplicate = await command("manuscript_external_compare", { candidateId: duplicate.candidateId });
    assert.equal(frozenDuplicate.snapshot.rawDigest, duplicate.rawDigest);
    assert.equal(frozenDuplicate.snapshot.parserVersion, targetExternalParserVersion);
    assert.equal(frozenDuplicate.snapshot.baseline.draftId, docx.baselineDraftId);
    assert.equal(frozenDuplicate.head.draftId, receipt.draftId);
    assert.equal(frozenDuplicate.head.adoption.revisionId, receipt.revisionId);
    assert.equal(frozenDuplicate.head.adoption.receiptId, receipt.receiptId);
    assert.ok(frozenDuplicate.unmapped.some((item) => item.reason === "anchor_duplicate"));
    assert.ok(frozenDuplicate.unsupported.some((item) => item.code === "duplicate_anchor"));
    assert.equal(frozenDuplicate.blocks.length, 0);
    report.docx.duplicateAnchorCandidate = { candidateId: duplicate.candidateId, rawDigest: duplicate.rawDigest, parserVersion: frozenDuplicate.snapshot.parserVersion,
      unmapped: frozenDuplicate.unmapped.length, unsupported: frozenDuplicate.unsupported.length, blocks: frozenDuplicate.blocks.length,
      exactFormalHead: { draftId: frozenDuplicate.head.draftId, revisionId: frozenDuplicate.head.adoption.revisionId, receiptId: frozenDuplicate.head.adoption.receiptId } };
    await checkpoint("finish-frozen-duplicate-candidate-head-verified");

    await shutdown(); await launch(); await openProject(); await openManuscript("finish-r5-reopen");
    const r5History = panel().getByLabel("读取确切历史稿", { exact: true });
    await r5History.selectOption(receipt.draftId);
    await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    await expect(r5History).toHaveValue(receipt.draftId);
    const reopenedR5 = await readManuscript(receipt.draftId);
    assert.equal(reopenedR5.manuscript.manuscriptId, prior.manuscriptId);
    assert.equal(reopenedR5.adoption?.artifactId, receipt.artifactId);
    assert.equal(reopenedR5.adoption?.revisionId, receipt.revisionId);
    assert.equal(reopenedR5.adoption?.receiptId, receipt.receiptId);
    assert.deepEqual(ruleTableGrid(blockById(reopenedR5, docx.blockIds.tableCellExternal).text), docx.importedTableGrid, "Reopening R5 must preserve every adopted table cell.");
    report.restartVerified = { draftId: receipt.draftId, artifactId: receipt.artifactId, revisionId: receipt.revisionId, receiptId: receipt.receiptId };
    await checkpoint("finish-r5-reopen-verified");

    await exportFinalDocxPdf(reopenedR5);
    report.finalRevisionId = reopenedR5.adoption.revisionId;
    report.finalReceiptId = reopenedR5.adoption.receiptId;
    await checkpoint("finish-r5-docx-pdf-exported");

    const loadCandidates = externalPanel().getByRole("button", { name: "读取基线与已存候选", exact: true });
    await loadCandidates.scrollIntoViewIfNeeded(); await loadCandidates.click();
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    const candidateSelect = externalPanel().getByLabel("恢复已存外部候选", { exact: true });
    assert.ok((await readExternalCandidates()).candidates.some((item) => item.candidateId === wordCandidate.candidateId));

    await candidateSelect.selectOption(wordCandidate.candidateId);
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    const comparison = externalPanel().getByTestId("manuscript-external-comparison"),
      paragraphRow = comparison.getByTestId(`external-block-${docx.blockIds.paragraphConflict}`),
      tableRow = comparison.getByTestId(`external-block-${docx.blockIds.tableCellExternal}`);
    await expect(paragraphRow).toContainText("DOCX_LOCAL_PARALLEL_20261023");
    await expect(paragraphRow).toContainText("WORD\\_REFLOW\\_PARAGRAPH\\_EDIT\\_20261023");
    await expect(paragraphRow).toContainText("导出基线");
    await expect(paragraphRow).toContainText("当前正式稿");
    await expect(paragraphRow).toContainText("外部候选");
    await expect(tableRow).toContainText("3.5");
    await expect(tableRow).toContainText(/需要重新校准|calibration/i);
    await paragraphRow.scrollIntoViewIfNeeded();
    if (!(await paragraphRow.evaluate((element) => element.open))) await paragraphRow.locator("summary").click();
    report.docx.threeWayConflictScreenshot = await screenshot("docx-three-way-conflict-r5");
    await tableRow.scrollIntoViewIfNeeded();
    if (!(await tableRow.evaluate((element) => element.open))) await tableRow.locator("summary").click();
    await expect(tableRow.locator(".manuscript-external-columns")).toBeVisible();
    report.docx.calibrationScreenshot = await screenshot("docx-table-needs-calibration-r5");
    await checkpoint("finish-three-way-and-calibration-screenshots-captured");

    const missingEntry = prior.negativeCandidates.find((item) => item.kind === "missing");
    assert.ok(missingEntry);
    for (const negative of [{ kind: "missing", entry: missingEntry, diagnostic: missing, text: "块定位缺失，不代表删除该块" },
      { kind: "duplicate", entry: { path: docx.duplicateAnchorPath, digest: duplicate.rawDigest }, diagnostic: duplicate, text: "定位重复，不能自动选择其中一处" }]) {
      assert.equal(sha256(await readFile(negative.entry.path)), negative.entry.digest, `${negative.kind} anchor candidate bytes must remain unchanged.`);
      await candidateSelect.selectOption(negative.diagnostic.candidateId);
      await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
      const pending = externalPanel().getByTestId("manuscript-external-comparison");
      await expect(pending.getByRole("heading", { name: "未映射内容", exact: true })).toBeVisible();
      const issue = pending.locator("details").filter({ hasText: negative.text }).first();
      await expect(issue).toBeVisible();
      await issue.locator("summary").click();
      report.docx[`${negative.kind}AnchorScreenshot`] = await screenshot(`docx-${negative.kind}-anchor-pending-r5`);
    }

    const r3DraftId = docx.baselineDraftId;
    await r5History.selectOption(r3DraftId);
    await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    await expect(r5History).toHaveValue(r3DraftId);
    const r3Read = await readManuscript(r3DraftId);
    assert.equal(r3Read.adoption?.revisionId, docx.baselineRevisionId);
    assert.equal(r3Read.adoption?.receiptId, prior.reviewReceipts[1].receiptId);
    report.continueWritingButtonScreenshots = [];
    for (const [en, locale] of [[false, "zh"], [true, "en"]]) {
      await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
      const button = panel().getByRole("button", { name: en ? "Continue writing from this version" : "从此版本继续写作", exact: true });
      await expect(button).toBeVisible(); await expect(button).toBeEnabled();
      await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setContentSize(1100, 1500); window.focus(); });
      await page.waitForFunction(() => innerWidth === 1100);
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      const layout = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, fontSize: getComputedStyle(document.documentElement).fontSize }));
      assert.ok(layout.scrollWidth <= layout.clientWidth + 2, JSON.stringify(layout));
      assert.ok(Number.parseFloat(layout.fontSize) >= 32, JSON.stringify(layout));
      await button.focus(); await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
      await expect(button).toBeFocused();
      const path = await screenshot(`continue-writing-r3-${locale}-1100-200-keyboard`);
      report.continueWritingButtonScreenshots.push({ locale, ...layout, focusedByKeyboard: true, screenshot: path });
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 1000));
    const afterFinishHead = await readFormalHeadForCandidate(duplicate.candidateId);
    assert.equal(afterFinishHead.comparison.head.draftId, receipt.draftId);
    assert.equal(afterFinishHead.comparison.head.adoption.revisionId, receipt.revisionId);
    assert.equal(afterFinishHead.comparison.head.adoption.receiptId, receipt.receiptId);
    assert.deepEqual((await command("agent_list")).map((item) => item.id).sort(), [...prior.agentRunsBefore].sort(), "Finishing the DOCX acceptance must not create model or analysis runs.");
    report.externalModelRequests = 0; report.additionalAnalysisRuns = 0;
    await shutdown();
    report.projectStateSha256After = sha256(await readFile(join(project, ".sestina", "state.sqlite")));
    assert.deepEqual(report.externalRequests, []);
    assert.deepEqual(report.cleanupErrors, []);
    report.passed = true;
    await checkpoint("markdown-docx-review-reexport-reopen-complete");
    throw Object.assign(new Error("finish_checkpoint_complete"), { preflightComplete: true });
  }
  const currentCatalog = await catalog();
  assert.ok(currentCatalog.manuscripts.some((item) => item.manuscriptId === manuscriptId), `Synthetic project is missing expected manuscript ${manuscriptId}.`);
  const baselineDraftId = localReviewResumeReportPath ? localReviewResumeReport.markdown.baselineDraftId : acceptedEvidence.exportDraftId;
  const baseline = await readManuscript(baselineDraftId);
  assert.equal(baseline.adoption?.artifactId, acceptedEvidence.exportArtifactId);
  assert.equal(baseline.adoption?.revisionId, localReviewResumeReportPath ? localReviewResumeReport.markdown.baselineRevisionId : acceptedEvidence.exportRevisionId);
  if (!localReviewResumeReportPath) assert.equal(sha256(Buffer.from(baseline.markdown, "utf8")), acceptedEvidence.exportMarkdownSha256);
  await openManuscript();
  initialRuns = (await command("agent_list")).map((item) => item.id).sort();
  report.agentRunsBefore = initialRuns;
  if (localReviewResumeReportPath) {
    const receipt = localReviewResumeReport.reviewReceipts.at(-1), current = importCheckpointReport
      ? savedMarkdownResumeReport
        ? { read: await readManuscript(receipt.draftId) }
        : await readFormalHeadForCandidate(importCheckpointReport.kernelComparisonDiagnostics[0].candidateId)
      : { read: await readManuscript(receipt.draftId) };
    assert.equal(current.read.manuscript.draftId, receipt.draftId, "The exact formal head must still match the saved R2 checkpoint; newer unadopted candidates may exist.");
    assert.equal(current.read.adoption?.artifactId, receipt.artifactId);
    assert.equal(current.read.adoption?.revisionId, receipt.revisionId);
    assert.equal(current.read.adoption?.receiptId, receipt.receiptId);
    assert.deepEqual(initialRuns, [...localReviewResumeReport.agentRunsBefore].sort(), "Resume only if analysis/model run state still matches the retained R2 checkpoint.");
    report.resumedFromLocalReview = { reportPath: localReviewResumeReportPath, ...receipt };
    report.reviewReceipts = [...localReviewResumeReport.reviewReceipts];
  }

  if (preflightOnly) {
    const targets = safeProseBlocks(baseline).slice(0, 4);
    assert.ok(targets.length >= 3, "The synthetic manuscript must expose enough editable prose for a focused UI preflight.");
    report.uiPreflight = [];
    for (const block of targets) {
      const article = articleForBlock(block.id);
      await expect(article).toHaveCount(1);
      const editor = article.getByLabel("作者可编辑文字", { exact: true });
      await expect(editor).toBeVisible();
      report.uiPreflight.push({ blockId: block.id, articleCount: 1, editableControlCount: await editor.count() });
    }
    const saveButton = panel().getByRole("button", { name: "保存稿件草稿", exact: true });
    const reviewButton = panel().getByRole("button", { name: "准备正式采纳 Review", exact: true });
    await expect(saveButton).toBeVisible();
    await expect(reviewButton).toBeVisible();
    const loadCandidatesButton = externalPanel().getByRole("button", { name: "读取基线与已存候选", exact: true });
    await expect(loadCandidatesButton).toBeVisible();
    await expect(loadCandidatesButton).toBeEnabled();
    await screenshot("ui-critical-locators-preflight");
    report.uiPreflightButtons = { savePresent: true, prepareReviewPresent: true, loadExternalCandidates: true };
    await shutdown();
    report.projectStateSha256After = sha256(await readFile(join(project, ".sestina", "state.sqlite")));
    assert.equal(report.projectStateSha256After, initialProjectSha256, "The UI preflight must not change the synthetic manuscript state.");
    report.passed = true;
    await checkpoint("ui-critical-locators-preflight-complete");
    throw Object.assign(new Error("ui_preflight_complete"), { preflightComplete: true });
  }

  let reopenedMarkdown;
  if (markdownAdoptionResumeReportPath) {
    const adoptionResumeReport = JSON.parse(await readFile(markdownAdoptionResumeReportPath, "utf8")),
      receipt = adoptionResumeReport.reviewReceipts?.at(-1),
      selectiveAdoption = adoptionResumeReport.markdown?.selectiveAdoption,
      candidateId = adoptionResumeReport.lastExternalCandidate?.candidateId;
    assert.equal(adoptionResumeReport.stage, "markdown-adoption-survived-desktop-reopen", "Resume only from the exact report after the Markdown Review and desktop reopen.");
    assert.equal(adoptionResumeReport.manuscriptId, manuscriptId);
    assert.equal(receipt?.draftId, adoptionResumeReport.restartVerified?.draftId);
    assert.equal(receipt?.revisionId, adoptionResumeReport.restartVerified?.revisionId);
    assert.equal(receipt?.receiptId, selectiveAdoption?.adoptedReceiptId);
    assert.equal(receipt?.revisionId, selectiveAdoption?.adoptedRevisionId);
    assert.ok(candidateId && selectiveAdoption?.candidateDraftId, "The resumed report must identify the exact reviewed candidate and external snapshot.");
    assert.deepEqual(initialRuns, [...adoptionResumeReport.agentRunsBefore].sort(), "Resume only if analysis/model run state still matches the completed Markdown acceptance.");
    const formal = await readFormalHeadForCandidate(candidateId);
    const expectedFormalReceipt = wordEditResumeReport?.reviewReceipts?.at(-1) ?? receipt;
    assert.equal(formal.comparison.head.draftId, expectedFormalReceipt.draftId, "The exact latest trusted Review receipt must still be the current formal head.");
    assert.equal(formal.comparison.head.adoption?.artifactId, expectedFormalReceipt.artifactId);
    assert.equal(formal.comparison.head.adoption?.revisionId, expectedFormalReceipt.revisionId);
    assert.equal(formal.comparison.head.adoption?.receiptId, expectedFormalReceipt.receiptId);
    const blockIds = adoptionResumeReport.markdown.blockIds;
    assert.ok(blockIds?.selectedExternal && blockIds?.conflict && blockIds?.externalLeftUnselected && blockIds?.localOnly);
    chosenBlocks = {
      mdExternal: blockById(baseline, blockIds.selectedExternal),
      mdConflict: blockById(baseline, blockIds.conflict),
      mdUnselected: blockById(baseline, blockIds.externalLeftUnselected),
      mdLocalOnly: blockById(baseline, blockIds.localOnly),
    };
    const history = panel().getByLabel("读取确切历史稿", { exact: true });
    if (await history.count()) {
      await history.selectOption(receipt.draftId);
      await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
      await expect(history).toHaveValue(receipt.draftId);
    }
    reopenedMarkdown = await readManuscript(receipt.draftId);
    assert.equal(reopenedMarkdown.manuscript.draftId, receipt.draftId);
    assert.equal(reopenedMarkdown.adoption?.artifactId, receipt.artifactId);
    assert.equal(reopenedMarkdown.adoption?.revisionId, receipt.revisionId);
    assert.equal(reopenedMarkdown.adoption?.receiptId, receipt.receiptId);
    await expect(articleForBlock(chosenBlocks.mdExternal.id).getByLabel("作者可编辑文字", { exact: true })).toHaveValue(blockById(reopenedMarkdown, chosenBlocks.mdExternal.id).text);
    assert.equal(blockById(reopenedMarkdown, chosenBlocks.mdExternal.id).text.includes("MD_EXTERNAL_SELECTED_20261023"), true);
    assert.ok(blockById(reopenedMarkdown, chosenBlocks.mdConflict.id).text.includes("MD_LOCAL_PARALLEL_20261023"));
    assert.ok(!blockById(reopenedMarkdown, chosenBlocks.mdConflict.id).text.includes("MD_EXTERNAL_CONFLICT_20261023"));
    assert.ok(!blockById(reopenedMarkdown, chosenBlocks.mdUnselected.id).text.includes("MD_EXTERNAL_UNSELECTED_20261023"));
    assert.ok(blockById(reopenedMarkdown, chosenBlocks.mdLocalOnly.id).text.includes("MD_LOCAL_ONLY_20261023"));
    report.markdown = { ...adoptionResumeReport.markdown, resumedAfterAdoptionReport: markdownAdoptionResumeReportPath };
    report.restartVerified = adoptionResumeReport.restartVerified;
    report.selectiveAdoption = adoptionResumeReport.markdown.selectiveAdoption;
    report.reviewReceipts = adoptionResumeReport.reviewReceipts;
    report.agentRunsBefore = adoptionResumeReport.agentRunsBefore;
    report.reusedMarkdownExport = adoptionResumeReport.reusedMarkdownExport;
    report.reusedImportEvidence = adoptionResumeReport.reusedImportEvidence;
    report.kernelComparisonDiagnostics = adoptionResumeReport.kernelComparisonDiagnostics;
    report.lastExternalCandidate = adoptionResumeReport.lastExternalCandidate;
    report.dirtyEditorTest = adoptionResumeReport.dirtyEditorTest;
    report.resumedFromLocalReview = adoptionResumeReport.resumedFromLocalReview;
    await checkpoint("resumed-from-verified-markdown-adoption-after-reopen");
  } else {
  // Markdown phase: export the exact adopted handoff, modify only anchor-delimited
  // author text, advance the local head in parallel, then resolve through Review.
  const safe = safeProseBlocks(baseline);
  assert.ok(safe.length >= 3, `Synthetic manuscript needs three independent unbound author text blocks; found ${safe.length}.`);
  const mdExternal = safe[0], mdConflict = safe[1], mdUnselected = safe[2];
  const numericBound = allBlocks(baseline).find((block) => block.kind !== "figure" && (block.bindings?.length ?? 0) > 0 && /(?<![\w.])[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?![\w.])/u.test(block.text));
  const mdLocalOnly = safe[3] ?? allBlocks(baseline).find((block) => block.id !== mdExternal.id && block.id !== mdConflict.id && block.id !== mdUnselected.id &&
    block.id !== numericBound?.id && block.kind !== "figure" && block.kind !== "table" && typeof block.text === "string" && block.text.trim().length >= 24 && !isMarkdownTable(block.text));
  assert.ok(mdLocalOnly, `Synthetic manuscript needs a separate local-only text block; found ${allBlocks(baseline).length} blocks.`);
  if (localReviewResumeReportPath) {
    assert.equal(localReviewResumeReport.markdown.blockIds.selectedExternal, mdExternal.id);
    assert.equal(localReviewResumeReport.markdown.blockIds.conflict, mdConflict.id);
    assert.equal(localReviewResumeReport.markdown.blockIds.externalLeftUnselected, mdUnselected.id);
    assert.equal(localReviewResumeReport.markdown.blockIds.localOnly, mdLocalOnly.id);
  }
  chosenBlocks = { mdExternal, mdConflict, mdUnselected, mdLocalOnly };
  let markdownExport, externalMarkdown, markdownCandidatePath;
  if (markdownResumeRun) {
    const reused = await reuseMarkdownExport(baseline, markdownResumeRun);
    markdownExport = reused.markdownExport;
    externalMarkdown = reused.externalMarkdown;
    markdownCandidatePath = reused.externalPath;
    const priorBlockIds = reused.blockIds;
    assert.equal(priorBlockIds.selectedExternal, mdExternal.id);
    assert.equal(priorBlockIds.conflict, mdConflict.id);
    assert.equal(priorBlockIds.externalLeftUnselected, mdUnselected.id);
    assert.equal(priorBlockIds.localOnly, mdLocalOnly.id);
    assert.equal(priorBlockIds.numericBound ?? null, numericBound?.id ?? null);
    report.markdown = {
      ...reused.priorReport.markdown,
      resumedFrom: markdownResumeRun,
      externalFilePath: markdownCandidatePath,
      externalFileSha256: sha256(Buffer.from(externalMarkdown, "utf8")),
    };
    report.reusedMarkdownExport = { archivePath: markdownExport.archivePath, archiveSha256: markdownExport.archiveSha256, priorRun: markdownResumeRun };
    await checkpoint("verified-markdown-export-reused-from-real-desktop-run");
  } else {
    markdownExport = await exportMarkdownHandoff(baseline);
    await checkpoint("markdown-exported-and-anchor-verified");
    externalMarkdown = markdownExport.markdown;
    externalMarkdown = modifyMarkdownBlock(externalMarkdown, mdExternal.id, " [MD_EXTERNAL_SELECTED_20261023]");
    externalMarkdown = modifyMarkdownBlock(externalMarkdown, mdConflict.id, " [MD_EXTERNAL_CONFLICT_20261023]");
    externalMarkdown = modifyMarkdownBlock(externalMarkdown, mdUnselected.id, " [MD_EXTERNAL_UNSELECTED_20261023]");
    if (numericBound) {
      const changed = firstNumericReplacement(numericBound.text);
      assert.ok(changed, `Bound block ${numericBound.id} should contain a numeric candidate for impact display.`);
      externalMarkdown = modifyMarkdownBlock(externalMarkdown, numericBound.id, "", () => changed.text);
      report.markdown.numericCandidate = { blockId: numericBound.id, numberBefore: changed.before, numberAfter: changed.after };
    } else report.markdown.numericCandidate = { available: false, reason: "No source-bound synthetic manuscript block contains a displayed number." };
    markdownCandidatePath = join(output, "external-markdown-edit.md");
    await writeFile(markdownCandidatePath, Buffer.from(externalMarkdown, "utf8"), { flag: "wx" });
    report.markdown = {
      ...report.markdown,
      baselineDraftId: baseline.manuscript.draftId,
      baselineRevisionId: baseline.adoption.revisionId,
      projectionHash: markdownExport.projectionHash,
      handoffZipPath: markdownExport.archivePath,
      handoffZipSha256: markdownExport.archiveSha256,
      exportedMarkdownSha256: markdownExport.markdownSha256,
      figureCaptionMarkerCount: markdownExport.figureCaptionMarkerCount,
      figureExplanationMarkerCount: markdownExport.figureExplanationMarkerCount,
      externalFilePath: markdownCandidatePath,
      externalFileSha256: sha256(Buffer.from(externalMarkdown, "utf8")),
      blockIds: { selectedExternal: mdExternal.id, conflict: mdConflict.id, externalLeftUnselected: mdUnselected.id, localOnly: mdLocalOnly.id, numericBound: numericBound?.id ?? null },
    };
  }
  let markdownR2;
  if (localReviewResumeReportPath) {
    const receipt = localReviewResumeReport.reviewReceipts.at(-1);
    markdownR2 = await readManuscript(receipt.draftId);
    assert.equal(markdownR2.adoption?.revisionId, receipt.revisionId);
    assert.ok(blockById(markdownR2, mdConflict.id).text.includes("MD_LOCAL_PARALLEL_20261023"));
    assert.ok(blockById(markdownR2, mdLocalOnly.id).text.includes("MD_LOCAL_ONLY_20261023"));
    await checkpoint("resumed-from-verified-local-parallel-review");
  } else {
    await editLocalBlock(mdConflict.id, " [MD_LOCAL_PARALLEL_20261023]");
    await editLocalBlock(mdLocalOnly.id, " [MD_LOCAL_ONLY_20261023]");
    markdownR2 = await completeTrustedReview("local", "合成桌面回流验收：保留并行本地修改。");
    assert.equal(markdownR2.adoption.artifactId, baseline.adoption.artifactId);
    assert.notEqual(markdownR2.adoption.revisionId, baseline.adoption.revisionId);
    await checkpoint("markdown-local-parallel-revision-reviewed");
  }

  let dirtyEditorScenario, dirtyEditor, importedMarkdown, mdComparison, byId, markdownCandidateDraft;
  if (savedMarkdownResumeReport) {
    const originalDiagnostic = importCheckpointReport.kernelComparisonDiagnostics[0],
      originalComparison = originalDiagnostic.comparison,
      candidateId = savedMarkdownResumeReport.lastExternalCandidate.candidateId,
      savedDraftId = savedMarkdownResumeReport.markdown.savedDraftRecovery.draftId;
    assert.equal(originalDiagnostic.candidateId, candidateId);
    assert.equal(originalComparison.snapshot.rawDigest, savedMarkdownResumeReport.markdown.externalFileSha256);
    report.markdown = { ...savedMarkdownResumeReport.markdown };
    report.reusedImportEvidence = savedMarkdownResumeReport.reusedImportEvidence;
    report.kernelComparisonDiagnostics = importCheckpointReport.kernelComparisonDiagnostics;
    report.lastExternalCandidate = savedMarkdownResumeReport.lastExternalCandidate;
    report.dirtyEditorTest = savedMarkdownResumeReport.dirtyEditorTest;
    await expect(externalPanel()).toBeVisible({ timeout: 120_000 });
    await externalPanel().getByRole("button", { name: "读取基线与已存候选", exact: true }).click();
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    await externalPanel().getByLabel("恢复已存外部候选", { exact: true }).selectOption(candidateId);
    await expect(externalPanel().getByTestId("manuscript-external-comparison")).toBeVisible({ timeout: 120_000 });
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    mdComparison = originalComparison;
    assert.equal(mdComparison.head.draftId, markdownR2.manuscript.draftId);
    assert.equal(mdComparison.head.adoption?.receiptId, markdownR2.adoption.receiptId);
    importedMarkdown = { candidate: originalComparison.snapshot, comparison: externalPanel().getByTestId("manuscript-external-comparison"), kernelComparison: mdComparison };
    byId = new Map(mdComparison.blocks.map((block) => [block.blockId, block]));
    markdownCandidateDraft = await readManuscript(savedDraftId);
    assert.equal(markdownCandidateDraft.manuscript.draftId, savedDraftId);
    assert.equal(markdownCandidateDraft.adoption, null);
    assert.equal(blockById(markdownCandidateDraft, mdExternal.id).text, byId.get(mdExternal.id).externalText);
    assert.ok(blockById(markdownCandidateDraft, mdConflict.id).text.includes("MD_LOCAL_PARALLEL_20261023"));
    assert.ok(!blockById(markdownCandidateDraft, mdConflict.id).text.includes("MD_EXTERNAL_CONFLICT_20261023"));
    assert.ok(!blockById(markdownCandidateDraft, mdUnselected.id).text.includes("MD_EXTERNAL_UNSELECTED_20261023"));
    assert.ok(blockById(markdownCandidateDraft, mdLocalOnly.id).text.includes("MD_LOCAL_ONLY_20261023"));
    report.markdown.reusedSavedCandidate = { reportPath: savedMarkdownResumeReportPath, draftId: savedDraftId, reviewPrepareRetriedAfterRouteTimeout: true };
    await checkpoint("resumed-exact-saved-markdown-candidate-before-review");
  } else if (importCheckpointReport) {
    const [originalDiagnostic, changedDiagnostic] = importCheckpointReport.kernelComparisonDiagnostics,
      originalCandidateId = originalDiagnostic.candidateId,
      originalComparison = originalDiagnostic.comparison,
      changedComparison = changedDiagnostic.comparison,
      changedPath = importCheckpointReport.lastExternalCandidate.filePath,
      changedPathDigest = sha256(await readFile(changedPath)),
      originalExternalPath = localReviewResumeReport.markdown.externalFilePath;
    assert.ok(changedPath.startsWith(area), "Resume only from the task-owned changed-file candidate inside the isolated acceptance area.");
    assert.equal(sha256(await readFile(originalExternalPath)), originalComparison.snapshot.rawDigest, "The original selected Markdown file must remain preserved beside the changed reselected copy.");
    assert.equal(originalComparison.snapshot.parserVersion, "1.0.2");
    assert.equal(originalComparison.snapshot.rawDigest, importCheckpointReport.markdown.externalFileSha256);
    assert.equal(originalComparison.snapshot.baseline.draftId, baseline.manuscript.draftId);
    assert.equal(changedDiagnostic.candidateId, importCheckpointReport.lastExternalCandidate.candidateId);
    assert.equal(changedComparison.snapshot.rawDigest, changedDiagnostic.rawDigest);
    assert.equal(changedPathDigest, changedDiagnostic.rawDigest, "Resume only from the exact changed file bytes captured by the previous run.");
    assert.ok(originalComparison.blocks.find((block) => block.blockId === mdExternal.id)?.externalText.includes("MD_EXTERNAL_SELECTED_20261023"));
    assert.ok(!originalComparison.blocks.find((block) => block.blockId === mdExternal.id)?.externalText.includes("MD_EXTERNAL_SECOND_SELECTION_20261023"));
    assert.ok(changedComparison.blocks.find((block) => block.blockId === mdExternal.id)?.externalText.includes("MD_EXTERNAL_SECOND_SELECTION_20261023"));
    await checkpoint("before-resuming-frozen-markdown-candidate-ui");
    await externalPanel().getByRole("button", { name: "读取基线与已存候选", exact: true }).click();
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    const candidateSelect = externalPanel().getByLabel("恢复已存外部候选", { exact: true });
    await expect(candidateSelect).toBeVisible();
    await candidateSelect.selectOption(originalCandidateId);
    await expect(externalPanel().getByTestId("manuscript-external-comparison")).toBeVisible({ timeout: 120_000 });
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    importedMarkdown = { candidate: originalComparison.snapshot, comparison: externalPanel().getByTestId("manuscript-external-comparison"), kernelComparison: originalComparison };
    assert.equal(originalComparison.head.draftId, markdownR2.manuscript.draftId);
    assert.equal(originalComparison.head.adoption.revisionId, markdownR2.adoption.revisionId);
    assert.equal(originalComparison.head.adoption.receiptId, markdownR2.adoption.receiptId);
    report.markdown = {
      ...report.markdown,
      ...importCheckpointReport.markdown,
      externalFilePath: originalExternalPath,
      externalFileSha256: originalComparison.snapshot.rawDigest,
      reselectedExternalFilePath: changedPath,
      reselectedExternalFileSha256: changedPathDigest,
      resumedFromIncompleteImportReport: importCheckpointReportPath,
      snapshotFreeze: {
        originalCandidateId,
        originalDigest: originalComparison.snapshot.rawDigest,
        changedFileCandidateId: changedDiagnostic.candidateId,
        changedFileDigest: changedDiagnostic.rawDigest,
        oldCandidateStayedFrozen: true,
      },
    };
    report.reusedImportEvidence = { reportPath: importCheckpointReportPath, cancellationPassed: Boolean(importCheckpointReport.pickerCancel), parserUpgrade: importCheckpointReport.markdown.parserUpgrade };
    report.lastExternalCandidate = { candidateId: originalCandidateId, filePath: originalExternalPath, digest: originalComparison.snapshot.rawDigest, baselineDraftId: baseline.manuscript.draftId, format: "markdown" };
    report.kernelComparisonDiagnostics = importCheckpointReport.kernelComparisonDiagnostics;
    await checkpoint("resumed-from-exact-1.0.2-frozen-markdown-candidate");
    mdComparison = originalComparison;
    byId = new Map(mdComparison.blocks.map((block) => [block.blockId, block]));
  } else {
    await checkpoint("before-unsaved-editor-isolation-test");
    dirtyEditorScenario = await beginUnsavedEditorEdit(markdownR2, mdLocalOnly.id);
    await checkpoint("after-unsaved-editor-isolation-test");
    report.dirtyEditorTest = { blockId: dirtyEditorScenario.blockId, unsavedMarker: "TEMP_UNSAVED_EXTERNAL_ISOLATION_20261023", preservedThroughImport: false, preservedThroughSave: false, discardedOnNavigation: false };
    importedMarkdown = await selectExternalFile(markdownCandidatePath, baseline.manuscript.draftId, "markdown",
      localReviewResumeReportPath ? { requireParserUpgradeFrom: "1.0.0" } : undefined);
    await verifyNativePickerCancellation(markdownCandidatePath);
    dirtyEditor = articleForBlock(dirtyEditorScenario.blockId).getByLabel("作者可编辑文字", { exact: true });
    await expect(dirtyEditor).toHaveValue(dirtyEditorScenario.unsavedText);
    report.dirtyEditorTest.preservedThroughImport = true;
    mdComparison = importedMarkdown.kernelComparison;
    byId = new Map(mdComparison.blocks.map((block) => [block.blockId, block]));
  }
  assert.equal(byId.get(mdExternal.id)?.status, "external_only");
  assert.equal(byId.get(mdConflict.id)?.status, "conflict");
  assert.equal(byId.get(mdUnselected.id)?.status, "external_only");
  assert.equal(byId.get(mdLocalOnly.id)?.status, "local_only");
  for (const [block, expectedLabel] of [[mdExternal, "仅外部修改"], [mdConflict, "双方修改：需要选择"], [mdUnselected, "仅外部修改"], [mdLocalOnly, "仅本地修改，保留当前稿"]]) {
    const row = externalPanel().getByTestId(`external-block-${block.id}`);
    await expect(row).toContainText(expectedLabel);
    await expect(row).toContainText("导出基线"); await expect(row).toContainText("当前正式稿"); await expect(row).toContainText("外部候选");
  }
  if (numericBound) {
    const numberRow = externalPanel().getByTestId(`external-block-${numericBound.id}`);
    await expect(numberRow).toContainText(/待校准|calibration/i);
    assert.ok(byId.get(numericBound.id)?.impacts?.length, "A changed bound block must expose source impact before adoption.");
    report.markdown.numericImpact = byId.get(numericBound.id).impacts;
  }
  if (!importCheckpointReport) {
    // Change the exact file that was first selected. The persisted candidate must
    // remain tied to its copied bytes even after that path now names new content.
    const firstSelectedExternal = locateMarkdownAnchors(externalMarkdown).anchors.find((anchor) => anchor.blockId === mdExternal.id);
    assert.ok(firstSelectedExternal?.body.includes("MD_EXTERNAL_SELECTED_20261023"));
    const changedSameFile = modifyMarkdownBlock(
      externalMarkdown,
      mdExternal.id,
      " [MD_EXTERNAL_SECOND_SELECTION_20261023]",
      undefined,
      sha256(Buffer.from(firstSelectedExternal.body, "utf8")),
    );
    await writeFile(markdownCandidatePath, Buffer.from(changedSameFile, "utf8"));
    const frozenBeforeReselect = await command("manuscript_external_compare", { candidateId: importedMarkdown.candidate.candidateId });
    assert.equal(frozenBeforeReselect.snapshot.rawDigest, importedMarkdown.candidate.rawDigest);
    assert.ok(frozenBeforeReselect.blocks.find((block) => block.blockId === mdExternal.id)?.externalText.includes("MD_EXTERNAL_SELECTED_20261023"));
    assert.ok(!frozenBeforeReselect.blocks.find((block) => block.blockId === mdExternal.id)?.externalText.includes("MD_EXTERNAL_SECOND_SELECTION_20261023"));
    const reselectedMarkdown = await selectExternalFile(markdownCandidatePath, baseline.manuscript.draftId, "markdown");
    assert.notEqual(reselectedMarkdown.candidate.candidateId, importedMarkdown.candidate.candidateId, "Changed bytes from a reselected file must create a new immutable candidate.");
    assert.notEqual(reselectedMarkdown.candidate.rawDigest, importedMarkdown.candidate.rawDigest);
    const frozenAfterReselect = await command("manuscript_external_compare", { candidateId: importedMarkdown.candidate.candidateId });
    assert.equal(frozenAfterReselect.snapshot.rawDigest, importedMarkdown.candidate.rawDigest);
    assert.ok(!frozenAfterReselect.blocks.find((block) => block.blockId === mdExternal.id)?.externalText.includes("MD_EXTERNAL_SECOND_SELECTION_20261023"));
    await externalPanel().getByLabel("恢复已存外部候选", { exact: true }).selectOption(importedMarkdown.candidate.candidateId);
    await expect(externalPanel().getByTestId("manuscript-external-comparison")).toBeVisible();
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    assert.equal((await command("manuscript_external_compare", { candidateId: importedMarkdown.candidate.candidateId })).snapshot.rawDigest, importedMarkdown.candidate.rawDigest);
    report.markdown.snapshotFreeze = {
      originalCandidateId: importedMarkdown.candidate.candidateId,
      originalDigest: importedMarkdown.candidate.rawDigest,
      changedFileCandidateId: reselectedMarkdown.candidate.candidateId,
      changedFileDigest: reselectedMarkdown.candidate.rawDigest,
      oldCandidateStayedFrozen: true,
    };
  }
  if (!importCheckpointReport) {
    await inspectComparisonUi({
      keyboardChoice: { label: (en) => `${mdExternal.id} ${en ? "Edit choice" : "修改选择"}` },
      kernelComparison: mdComparison,
      conflictBlockId: mdConflict.id,
      calibrationBlockId: numericBound?.id,
    });
  }
  if (importCheckpointReport && !savedMarkdownResumeReport) {
    dirtyEditorScenario = await beginUnsavedEditorEdit(markdownR2, mdLocalOnly.id);
    dirtyEditor = articleForBlock(dirtyEditorScenario.blockId).getByLabel("作者可编辑文字", { exact: true });
    report.dirtyEditorTest = {
      ...importCheckpointReport.dirtyEditorTest,
      blockId: dirtyEditorScenario.blockId,
      preservedThroughImport: true,
      preservedThroughSave: false,
      discardedOnNavigation: false,
      resumedFromReport: importCheckpointReportPath,
    };
    await expect(dirtyEditor).toHaveValue(dirtyEditorScenario.unsavedText);
    await checkpoint("resumed-dirty-editor-before-selective-save");
  }
  let savedPanel, initialDraftIdMatch, initialMarkdownCandidateDraft;
  if (savedMarkdownResumeReport) {
    initialDraftIdMatch = [markdownCandidateDraft.manuscript.draftId];
    initialMarkdownCandidateDraft = markdownCandidateDraft;
    await externalPanel().getByLabel("恢复已保存的回流草稿", { exact: true }).selectOption(initialDraftIdMatch[0]);
    savedPanel = externalPanel().getByTestId("manuscript-external-saved");
    await expect(savedPanel).toContainText(initialDraftIdMatch[0]);
    await expect(externalPanel().getByTestId("manuscript-external-comparison")).toHaveCount(0);
  } else if (importCheckpointReport) {
    const currentSnapshot = await command("manuscript_external_read", { candidateId: importedMarkdown.candidate.candidateId });
    const candidateDrafts = await Promise.all((currentSnapshot.savedDraftIds ?? []).map(async draftId => ({ draftId, read: await readManuscript(draftId) })));
    const reusable = candidateDrafts.filter(({ read }) => read.adoption === null &&
      blockById(read, mdExternal.id).text === byId.get(mdExternal.id).externalText &&
      blockById(read, mdConflict.id).text.includes("MD_LOCAL_PARALLEL_20261023") &&
      !blockById(read, mdConflict.id).text.includes("MD_EXTERNAL_CONFLICT_20261023") &&
      !blockById(read, mdConflict.id).text.includes("MERGE_SAVE_INVALIDATION_20261023") &&
      !blockById(read, mdUnselected.id).text.includes("MD_EXTERNAL_UNSELECTED_20261023") &&
      blockById(read, mdLocalOnly.id).text.includes("MD_LOCAL_ONLY_20261023") &&
      !blockById(read, mdLocalOnly.id).text.includes("TEMP_UNSAVED_EXTERNAL_ISOLATION_20261023"));
    assert.ok(reusable.length > 0, "Resume must reuse the already saved selective Markdown candidate with the expected block choices.");
    initialMarkdownCandidateDraft = reusable[0].read;
    initialDraftIdMatch = [reusable[0].draftId];
    await externalPanel().getByLabel("恢复已保存的回流草稿", { exact: true }).selectOption(initialDraftIdMatch[0]);
    savedPanel = externalPanel().getByTestId("manuscript-external-saved");
    await expect(savedPanel).toContainText(initialDraftIdMatch[0]);
    await expect(externalPanel().getByTestId("manuscript-external-comparison")).toHaveCount(0);
    await externalPanel().getByRole("button", { name: "按当前正式稿重新比较", exact: true }).click();
    await expect(externalPanel().getByTestId("manuscript-external-comparison")).toBeVisible({ timeout: 120_000 });
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    const externalChoice = externalPanel().getByLabel(`${mdExternal.id} 修改选择`, { exact: true });
    await externalChoice.focus(); await externalChoice.press("ArrowDown"); await externalChoice.press("Enter");
    await expect(externalChoice).toHaveValue("external");
    await externalPanel().getByLabel(`${mdConflict.id} 修改选择`, { exact: true }).selectOption("local");
    await externalPanel().getByLabel(`${mdUnselected.id} 修改选择`, { exact: true }).selectOption("local");
    if (numericBound) await externalPanel().getByLabel(`${numericBound.id} 修改选择`, { exact: true }).selectOption("local");
    await expect(externalPanel()).toContainText("已选择 1 个块");
    report.markdown.reusedInitialSelectiveCandidateDraftId = initialDraftIdMatch[0];
  } else {
    const externalChoice = externalPanel().getByLabel(`${mdExternal.id} 修改选择`, { exact: true });
    await externalChoice.focus(); await externalChoice.press("ArrowDown"); await externalChoice.press("Enter");
    await expect(externalChoice).toHaveValue("external");
    await externalPanel().getByLabel(`${mdConflict.id} 修改选择`, { exact: true }).selectOption("local");
    await externalPanel().getByLabel(`${mdUnselected.id} 修改选择`, { exact: true }).selectOption("local");
    if (numericBound) await externalPanel().getByLabel(`${numericBound.id} 修改选择`, { exact: true }).selectOption("local");
    await expect(externalPanel()).toContainText("已选择 1 个块");
    await externalPanel().getByRole("button", { name: "保存所选修改为候选稿", exact: true }).click();
    await expect(externalPanel().getByTestId("manuscript-external-saved")).toBeVisible({ timeout: 120_000 });
    await expect(externalPanel()).toContainText("正式稿尚未改变");
    savedPanel = externalPanel().getByTestId("manuscript-external-saved");
    initialDraftIdMatch = (await savedPanel.innerText()).match(/md_[a-f0-9]{32}/);
    assert.ok(initialDraftIdMatch, "Selective Markdown import must produce a distinct candidate draft.");
    initialMarkdownCandidateDraft = await readManuscript(initialDraftIdMatch[0]);
  }
  assert.equal(initialMarkdownCandidateDraft.adoption, null, "The external candidate must not become formal before Review.");
  assert.equal(blockById(initialMarkdownCandidateDraft, mdExternal.id).text, byId.get(mdExternal.id).externalText);
  assert.ok(blockById(initialMarkdownCandidateDraft, mdExternal.id).text.includes("MD_EXTERNAL_SELECTED_20261023"));
  assert.ok(blockById(initialMarkdownCandidateDraft, mdConflict.id).text.includes("MD_LOCAL_PARALLEL_20261023"));
  assert.ok(!blockById(initialMarkdownCandidateDraft, mdConflict.id).text.includes("MD_EXTERNAL_CONFLICT_20261023"));
  assert.ok(blockById(initialMarkdownCandidateDraft, mdUnselected.id).text.includes("MD_EXTERNAL_UNSELECTED_20261023") === false);
  assert.ok(blockById(initialMarkdownCandidateDraft, mdLocalOnly.id).text.includes("MD_LOCAL_ONLY_20261023"));
  assert.ok(!blockById(initialMarkdownCandidateDraft, mdLocalOnly.id).text.includes("TEMP_UNSAVED_EXTERNAL_ISOLATION_20261023"), "Unsaved editor text must not leak into the separate imported candidate.");
  const mergeRow = externalPanel().getByTestId(`external-block-${mdConflict.id}`),
    conflictChoice = externalPanel().getByLabel(`${mdConflict.id} 修改选择`, { exact: true }),
    mergeEditor = mergeRow.locator("textarea").first(),
    exploratoryMergeText = `${byId.get(mdConflict.id).currentText} ${byId.get(mdConflict.id).externalText} [MERGE_SAVE_INVALIDATION_20261023]`;
  if (savedMarkdownResumeReport) {
    markdownCandidateDraft = initialMarkdownCandidateDraft;
  } else if (mergeResumeReport) {
    report.markdown.mergeSaveInvalidation = mergeResumeReport.markdown.mergeSaveInvalidation;
    assert.equal(report.markdown.mergeSaveInvalidation.formalRevisionId, markdownR2.adoption.revisionId);
    await expect(externalPanel()).toContainText("已选择 1 个块");
    await externalPanel().getByRole("button", { name: "保存所选修改为候选稿", exact: true }).click();
    savedPanel = externalPanel().getByTestId("manuscript-external-saved");
    await expect(savedPanel).toBeVisible({ timeout: 120_000 });
    const finalDraftIdMatch = (await savedPanel.innerText()).match(/md_[a-f0-9]{32}/);
    assert.ok(finalDraftIdMatch, "After reusing the verified initial selection and merge-invalidation evidence, the final selective candidate must be saved from the current comparison.");
    markdownCandidateDraft = await readManuscript(finalDraftIdMatch[0]);
    report.markdown.finalSelectiveDraftAfterMergeInvalidation = finalDraftIdMatch[0];
    await checkpoint("resumed-final-selective-candidate-saved");
  } else {
    await conflictChoice.selectOption("merge");
    await expect(mergeRow.locator("textarea")).toHaveCount(1);
    await mergeEditor.fill(exploratoryMergeText);
    await externalPanel().getByRole("button", { name: "保存所选修改为候选稿", exact: true }).click();
    await expect(externalPanel().getByTestId("manuscript-external-saved")).toBeVisible({ timeout: 120_000 });
    const mergeSavedPanel = externalPanel().getByTestId("manuscript-external-saved"), mergeDraftIdMatch = (await mergeSavedPanel.innerText()).match(/md_[a-f0-9]{32}/);
    assert.ok(mergeDraftIdMatch, "The exploratory merged selection must save as a separate draft.");
    const exploratoryMergeDraft = await readManuscript(mergeDraftIdMatch[0]);
    assert.equal(blockById(exploratoryMergeDraft, mdConflict.id).text, exploratoryMergeText);
    const editedMergeText = `${exploratoryMergeText} [EDITED_AFTER_SAVE_20261023]`;
    await mergeEditor.fill(editedMergeText);
    await expect(externalPanel().getByTestId("manuscript-external-saved")).toHaveCount(0);
    await checkpoint("before-formal-head-check-after-merge-edit");
    const mergeEditFormalHead = await readFormalHeadForCandidate(importedMarkdown.candidate.candidateId);
    await checkpoint("after-formal-head-check-after-merge-edit");
    assert.equal(mergeEditFormalHead.comparison.head.draftId, markdownR2.manuscript.draftId, "Changing a saved merge must not change the current formal head.");
    assert.equal(mergeEditFormalHead.comparison.head.adoption.revisionId, markdownR2.adoption.revisionId);
    assert.equal(mergeEditFormalHead.comparison.head.adoption.receiptId, markdownR2.adoption.receiptId);
    report.markdown.mergeSaveInvalidation = { savedDraftId: mergeDraftIdMatch[0], savedText: exploratoryMergeText, editedText: editedMergeText, savedPanelCleared: true, formalRevisionId: markdownR2.adoption.revisionId };
    await conflictChoice.selectOption("local");
    await expect(externalPanel()).toContainText("已选择 1 个块");
    await externalPanel().getByRole("button", { name: "保存所选修改为候选稿", exact: true }).click();
    await expect(externalPanel().getByTestId("manuscript-external-saved")).toBeVisible({ timeout: 120_000 });
    savedPanel = externalPanel().getByTestId("manuscript-external-saved");
    const draftIdMatch = (await savedPanel.innerText()).match(/md_[a-f0-9]{32}/);
    assert.ok(draftIdMatch, "The final selective candidate must be saved again after changing the merge selection.");
    markdownCandidateDraft = await readManuscript(draftIdMatch[0]);
  }
  assert.equal(markdownCandidateDraft.adoption, null, "The external candidate must not become formal before Review.");
  assert.equal(blockById(markdownCandidateDraft, mdExternal.id).text, byId.get(mdExternal.id).externalText);
  assert.ok(blockById(markdownCandidateDraft, mdExternal.id).text.includes("MD_EXTERNAL_SELECTED_20261023"));
  assert.ok(blockById(markdownCandidateDraft, mdConflict.id).text.includes("MD_LOCAL_PARALLEL_20261023"));
  assert.ok(!blockById(markdownCandidateDraft, mdConflict.id).text.includes("MD_EXTERNAL_CONFLICT_20261023"));
  assert.ok(blockById(markdownCandidateDraft, mdUnselected.id).text.includes("MD_EXTERNAL_UNSELECTED_20261023") === false);
  assert.ok(blockById(markdownCandidateDraft, mdLocalOnly.id).text.includes("MD_LOCAL_ONLY_20261023"));
  assert.ok(!blockById(markdownCandidateDraft, mdLocalOnly.id).text.includes("TEMP_UNSAVED_EXTERNAL_ISOLATION_20261023"), "Unsaved editor text must not leak into the separate imported candidate.");
  if (!savedMarkdownResumeReport) {
    const savedExternalPanel = externalPanel().getByTestId("manuscript-external-saved"),
      openCandidateButton = savedExternalPanel.getByRole("button", { name: "打开候选稿查看", exact: true }),
      sendCandidateButton = savedExternalPanel.getByRole("button", { name: "将候选稿送入 Review", exact: true });
    await savedExternalPanel.getByLabel("采纳理由", { exact: true }).fill("合成隔离验证：先放弃未保存的本地编辑，再恢复候选进入 Review。");
    await expect(dirtyEditor).toHaveValue(dirtyEditorScenario.unsavedText);
    await expect(openCandidateButton).toBeDisabled();
    await expect(sendCandidateButton).toBeDisabled();
    await checkpoint("before-formal-head-check-before-discard");
    const formalBeforeDiscardState = await readFormalHeadForCandidate(importedMarkdown.candidate.candidateId),
      formalBeforeDiscard = formalBeforeDiscardState.read;
    await checkpoint("after-formal-head-check-before-discard");
    assert.equal(formalBeforeDiscardState.comparison.head.draftId, markdownR2.manuscript.draftId);
    assert.equal(formalBeforeDiscardState.comparison.head.adoption.revisionId, markdownR2.adoption.revisionId);
    assert.equal(formalBeforeDiscardState.comparison.head.adoption.receiptId, markdownR2.adoption.receiptId);
    assert.equal(blockById(formalBeforeDiscard, mdLocalOnly.id).text, dirtyEditorScenario.originalText);
    assert.ok(!blockById(formalBeforeDiscard, mdLocalOnly.id).text.includes("TEMP_UNSAVED_EXTERNAL_ISOLATION_20261023"));
    report.dirtyEditorTest.preservedThroughSave = true;
    await page.getByRole("button", { name: "研究任务", exact: true }).click();
    await expect(page.getByRole("heading", { name: "离开前保存修改？", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "放弃修改并离开", exact: true }).click();
    await openManuscript();
    await checkpoint("before-formal-head-check-after-discard");
    const afterDiscardState = await readFormalHeadForCandidate(importedMarkdown.candidate.candidateId),
      afterDiscard = afterDiscardState.read;
    await checkpoint("after-formal-head-check-after-discard");
    assert.equal(afterDiscardState.comparison.head.draftId, markdownR2.manuscript.draftId);
    assert.equal(afterDiscardState.comparison.head.adoption.revisionId, formalBeforeDiscard.adoption.revisionId);
    assert.equal(afterDiscardState.comparison.head.adoption.receiptId, formalBeforeDiscard.adoption.receiptId);
    assert.equal(blockById(afterDiscard, mdLocalOnly.id).text, dirtyEditorScenario.originalText);
    await externalPanel().getByRole("button", { name: "读取基线与已存候选", exact: true }).click();
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    await externalPanel().getByLabel("恢复已存外部候选", { exact: true }).selectOption(importedMarkdown.candidate.candidateId);
    await expect(externalPanel().getByTestId("manuscript-external-comparison")).toBeVisible({ timeout: 120_000 });
    await expect(externalPanel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    await externalPanel().getByLabel("恢复已保存的回流草稿", { exact: true }).selectOption(markdownCandidateDraft.manuscript.draftId);
    await expect(externalPanel().getByTestId("manuscript-external-saved")).toContainText(markdownCandidateDraft.manuscript.draftId);
    await expect(externalPanel().getByTestId("manuscript-external-comparison")).toHaveCount(0);
    await expect(externalPanel().getByTestId(`external-block-${mdConflict.id}`)).toHaveCount(0);
    const recoveredMarkdownCandidate = await readManuscript(markdownCandidateDraft.manuscript.draftId);
    assert.equal(recoveredMarkdownCandidate.manuscript.draftId, markdownCandidateDraft.manuscript.draftId);
    assert.equal(blockById(recoveredMarkdownCandidate, mdExternal.id).text, blockById(markdownCandidateDraft, mdExternal.id).text);
    report.markdown.savedDraftRecovery = { draftId: markdownCandidateDraft.manuscript.draftId, comparisonCleared: true, exactDraftRestored: true };
    const recoveredFormalHead = await readFormalHeadForCandidate(importedMarkdown.candidate.candidateId);
    assert.equal(recoveredFormalHead.comparison.head.draftId, markdownR2.manuscript.draftId);
    assert.equal(recoveredFormalHead.comparison.head.adoption.revisionId, formalBeforeDiscard.adoption.revisionId);
    assert.equal(recoveredFormalHead.comparison.head.adoption.receiptId, formalBeforeDiscard.adoption.receiptId);
    assert.equal(blockById(recoveredFormalHead.read, mdLocalOnly.id).text, dirtyEditorScenario.originalText);
    report.dirtyEditorTest.discardedOnNavigation = true;
    report.dirtyEditorTest.candidateRecovered = true;
  }
  const markdownR3 = await completeTrustedReview("external", "研究者明确选择一个外部段落，保留本地冲突和未选修改。", importedMarkdown.candidate.candidateId);
  assert.equal(markdownR3.manuscript.manuscriptId, manuscriptId);
  assert.equal(markdownR3.adoption.artifactId, baseline.adoption.artifactId);
  assert.notEqual(markdownR3.adoption.revisionId, markdownR2.adoption.revisionId);
  assert.ok(blockById(markdownR3, mdExternal.id).text.includes("MD_EXTERNAL_SELECTED_20261023"));
  assert.ok(blockById(markdownR3, mdConflict.id).text.includes("MD_LOCAL_PARALLEL_20261023"));
  assert.ok(!blockById(markdownR3, mdConflict.id).text.includes("MD_EXTERNAL_CONFLICT_20261023"));
  assert.ok(!blockById(markdownR3, mdUnselected.id).text.includes("MD_EXTERNAL_UNSELECTED_20261023"));
  assert.ok(blockById(markdownR3, mdLocalOnly.id).text.includes("MD_LOCAL_ONLY_20261023"));
  for (const figure of allBlocks(baseline).filter((block) => block.kind === "figure")) {
    const adoptedFigure = blockById(markdownR3, figure.id);
    assert.deepEqual(adoptedFigure.figureRef, figure.figureRef, `External Markdown must not forge figure identity for ${figure.id}.`);
    assert.equal(adoptedFigure.figureCaption, figure.figureCaption, `External Markdown body edits must not rewrite figure caption ${figure.id}.`);
  }
  report.markdown.selectiveAdoption = {
    candidateDraftId: markdownCandidateDraft.manuscript.draftId,
    currentRevisionBeforeAdoption: markdownR2.adoption.revisionId,
    adoptedRevisionId: markdownR3.adoption.revisionId,
    adoptedReceiptId: markdownR3.adoption.receiptId,
    selectedExternalBlockId: mdExternal.id,
    keptLocalConflictBlockId: mdConflict.id,
    keptLocalOnlyBlockId: mdLocalOnly.id,
    rejectedUnselectedExternalBlockId: mdUnselected.id,
    preservedUnselectedLocalText: blockById(markdownR3, mdUnselected.id).text,
  };
  await checkpoint("markdown-selective-external-edit-adopted-through-review");

  // A fresh desktop process proves that the same artifact and receipt-backed
  // revision survive restart before the DOCX handoff is created.
  await shutdown();
  await launch(); await openProject(); await openManuscript();
  const reopenedHistory = panel().getByLabel("读取确切历史稿", { exact: true });
  if (await reopenedHistory.count()) {
    await reopenedHistory.selectOption(markdownR3.manuscript.draftId);
    await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    await expect(reopenedHistory).toHaveValue(markdownR3.manuscript.draftId);
  }
  reopenedMarkdown = await readManuscript(markdownR3.manuscript.draftId);
  if (await reopenedHistory.count()) await expect(articleForBlock(chosenBlocks.mdExternal.id).getByLabel("作者可编辑文字", { exact: true })).toHaveValue(blockById(reopenedMarkdown, chosenBlocks.mdExternal.id).text);
  assert.equal(reopenedMarkdown.adoption?.artifactId, markdownR3.adoption.artifactId);
  assert.equal(reopenedMarkdown.adoption?.revisionId, markdownR3.adoption.revisionId);
  assert.equal(sha256(Buffer.from(reopenedMarkdown.markdown, "utf8")), sha256(Buffer.from(markdownR3.markdown, "utf8")));
  assert.deepEqual((await command("agent_list")).map((item) => item.id).sort(), initialRuns, "Markdown import and Review must not create analysis/model runs.");
  report.restartVerified = { manuscriptId, draftId: reopenedMarkdown.manuscript.draftId, artifactId: reopenedMarkdown.adoption.artifactId, revisionId: reopenedMarkdown.adoption.revisionId };
  await checkpoint("markdown-adoption-survived-desktop-reopen");
  }

  // DOCX phase uses the same adopted revision, Kernel comparison and Review
  // chain. Word edits an independent exported copy and must preserve locators.
  const beforeDocx = reopenedMarkdown, numericTables = allBlocks(beforeDocx)
    .filter((block) => typeof block.text === "string" && isMarkdownTable(block.text) && hasNumericDataCell(block.text))
    .sort((left, right) => right.text.length - left.text.length),
    wordTable = numericTables.find((block) => (block.bindings?.length ?? 0) > 0) ?? numericTables[0];
  assert.ok(wordTable, "Retained synthetic manuscript must contain a regular table with a numeric data cell for the Word test.");
  // The Markdown-selected abstract block contains unsupported Markdown and is
  // intentionally not represented by editable paragraph anchors in DOCX.
  // Use the retained, unselected prose block that has a supported paragraph
  // locator for the independent Word conflict path.
  const wordParagraph = chosenBlocks.mdUnselected;
  report.docx.blockIds = { paragraphConflict: wordParagraph.id, tableCellExternal: wordTable.id, tableHasBindings: Boolean(wordTable.bindings?.length) };
  await checkpoint("markdown-adoption-reopened-before-docx-export");

  let docxPreview, sourceDocxPath;
  await checkpoint("docx-baseline-export-starting");
  if (docxSourceResumeReportPath) {
    const previousDocxReport = JSON.parse(await readFile(docxSourceResumeReportPath, "utf8")),
      previousDocx = previousDocxReport.docx ?? {};
    assert.ok(["markdown-adoption-survived-desktop-reopen", "resumed-from-verified-markdown-adoption-after-reopen", "docx-baseline-exported-before-word", "word-save-and-reopen-starting", "word-saved-and-reopened-copy-retains-bookmarks", "docx-local-parallel-revision-reviewed", "before-external-baseline-list-load"].includes(previousDocxReport.stage));
    assert.equal(previousDocxReport.manuscriptId, manuscriptId);
    assert.equal(previousDocx.baselineDraftId, beforeDocx.manuscript.draftId);
    assert.equal(previousDocx.baselineRevisionId, beforeDocx.adoption.revisionId);
    assert.ok(previousDocx.sourcePath && previousDocx.sourceSha256 && previousDocx.projectionHash);
    assert.ok(previousDocx.sourcePath.startsWith(area), "Reuse only the prior task-owned R3 DOCX export inside this synthetic acceptance area.");
    sourceDocxPath = previousDocx.sourcePath;
    assert.equal(sha256(await readFile(sourceDocxPath)), previousDocx.sourceSha256, "The exact previously exported DOCX bytes must remain unchanged before Word opens a separate copy.");
    docxPreview = { projectionHash: previousDocx.projectionHash };
    report.docx.reusedSource = { reportPath: docxSourceResumeReportPath, sourcePath: sourceDocxPath, sourceSha256: previousDocx.sourceSha256 };
  } else {
    await setHandoffSelection(beforeDocx.manuscript.draftId, ["docx"]);
    docxPreview = await readHandoffPreview();
    await clickPanelButton("生成所选格式");
    const preparation = panel().locator(".manuscript-export-preparation-panel");
    await expect(preparation).toBeVisible({ timeout: 120_000 });
    await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    sourceDocxPath = join(output, "docx-before-word-edit.docx");
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, sourceDocxPath);
    await clickPanelButton("保存 DOCX");
    await expect(panel()).toContainText("文件已保存并重新核对", { timeout: 120_000 });
  }
  report.docx.baselineDraftId = beforeDocx.manuscript.draftId;
  report.docx.baselineRevisionId = beforeDocx.adoption.revisionId;
  report.docx.projectionHash = docxPreview.projectionHash;
  report.docx.sourcePath = sourceDocxPath;
  report.docx.sourceSha256 = sha256(await readFile(sourceDocxPath));
  await checkpoint("docx-baseline-exported-before-word");
  await checkpoint("word-save-and-reopen-starting");
  let wordEdits;
  if (wordEditResumeReport) {
    wordEdits = wordEditResumeReport.wordEdit;
    report.wordEdit = wordEdits;
    report.docx.wordEditReportPath = wordEditResumeReport.docx.wordEditReportPath;
    await checkpoint("word-copy-reused-from-verified-save-close-reopen");
  } else {
    await checkpoint("word-edit-action-starting");
    wordEdits = await runWordEdit(sourceDocxPath, wordParagraph.id, wordTable.id);
    await checkpoint("word-edit-action-complete");
  }
  assert.equal(wordEdits.baselineIdentity.manuscriptId, manuscriptId);
  assert.equal(wordEdits.baselineIdentity.draftId, beforeDocx.manuscript.draftId);
  assert.equal(wordEdits.baselineIdentity.revisionId, beforeDocx.adoption.revisionId);
  assert.equal(wordEdits.baselineProjectionHash, docxPreview.projectionHash);
  assert.ok(wordEdits.generatorVersion, "The frozen DOCX manifest must identify the generator version.");
  assert.ok(wordEdits.tableCellEdit.numericEdit, "Word must change a real numeric value in an ordinary table cell.");
  assert.equal(wordEdits.tableCellEdit.numericEdit.before, wordEdits.tableCellEdit.textBefore, "Word must change the complete original number without splitting a decimal around the edit marker.");
  const wordNumericAfter = wordEdits.tableCellEdit.numericEdit.after;
  const tableCellNodeMatch = wordEdits.tableCellEdit.nodeId.match(/\.r(\d+)\.c(\d+)$/u), expectedDocxTableGrid = ruleTableGrid(wordTable.text);
  assert.ok(tableCellNodeMatch, "The Word numeric edit must retain the exact mapped table row and column identity.");
  const targetTableRow = Number(tableCellNodeMatch[1]) + 1, targetTableColumn = Number(tableCellNodeMatch[2]);
  assert.equal(wordEdits.tableCellEdit.row, targetTableRow + 1, "The Word cell row must match its mapped Markdown data row after the header.");
  assert.equal(wordEdits.tableCellEdit.column, targetTableColumn + 1);
  assert.equal(expectedDocxTableGrid[targetTableRow]?.[targetTableColumn], wordEdits.tableCellEdit.textBefore, "The exact baseline Markdown table cell must match Word's frozen bookmark text.");
  expectedDocxTableGrid[targetTableRow][targetTableColumn] = wordNumericAfter;
  report.docx.wordSavedCopyPath = wordEdits.editableCopy;
  report.docx.wordNumericChange = wordEdits.tableCellEdit.numericEdit;
  report.docx.tableCellAnchor = { blockId: wordEdits.tableCellEdit.blockId, nodeId: wordEdits.tableCellEdit.nodeId, textBefore: wordEdits.tableCellEdit.textBefore, textAfter: wordEdits.tableCellEdit.numericEdit.after };
  report.docx.wordCellMapping = { blockId: wordTable.id, nodeId: wordEdits.tableCellEdit.nodeId, markdownRow: targetTableRow, markdownColumn: targetTableColumn, before: wordEdits.tableCellEdit.textBefore, after: wordNumericAfter };
  await checkpoint("word-saved-and-reopened-copy-retains-bookmarks");

  await openManuscript(wordEditResumeReport ? "docx-resume-open-manuscript" : undefined);
  let docxR4, exploratoryDraftId, exploratoryDigest;
  if (wordEditResumeReport) {
    const priorR4Receipt = wordEditResumeReport.reviewReceipts.at(-1), priorParallel = wordEditResumeReport.docx.parallelDraftBase;
    assert.equal(priorR4Receipt.artifactId, beforeDocx.adoption.artifactId);
    assert.ok(priorParallel?.writableDraftId && priorParallel.sourceDraftId === beforeDocx.manuscript.draftId);
    await checkpoint("docx-resume-r4-read-starting");
    docxR4 = await readManuscript(priorR4Receipt.draftId);
    await checkpoint("docx-resume-r4-read-complete");
    assert.equal(docxR4.adoption?.artifactId, priorR4Receipt.artifactId);
    assert.equal(docxR4.adoption?.revisionId, priorR4Receipt.revisionId);
    assert.equal(docxR4.adoption?.receiptId, priorR4Receipt.receiptId);
    assert.ok(blockById(docxR4, wordParagraph.id).text.includes("DOCX_LOCAL_PARALLEL_20261023"));
    await checkpoint("docx-resume-r4-formal-head-check-starting");
    const r4Head = await readFormalHeadForCandidate(report.lastExternalCandidate.candidateId);
    await checkpoint("docx-resume-r4-formal-head-check-complete");
    assert.equal(r4Head.comparison.head.draftId, priorR4Receipt.draftId);
    assert.equal(r4Head.comparison.head.adoption?.revisionId, priorR4Receipt.revisionId);
    const historySelect = panel().getByLabel("读取确切历史稿", { exact: true });
    await checkpoint("docx-resume-r4-ui-select-starting");
    await historySelect.selectOption(priorR4Receipt.draftId);
    await checkpoint("docx-resume-r4-ui-select-complete");
    await checkpoint("docx-resume-r4-ui-load-starting");
    await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    await expect(historySelect).toHaveValue(priorR4Receipt.draftId);
    await checkpoint("docx-resume-r4-ui-load-complete");
    await expect(articleForBlock(wordParagraph.id).getByLabel("作者可编辑文字", { exact: true })).toHaveValue(blockById(docxR4, wordParagraph.id).text);
    report.reviewReceipts = [...wordEditResumeReport.reviewReceipts];
    report.docx.parallelDraftBase = priorParallel;
    report.docx.resumedFromWordLocalReview = { reportPath: wordEditResumeReportPath, ...priorR4Receipt };
    exploratoryDraftId = priorParallel.exploratoryDraftId;
    await checkpoint("docx-resume-exploratory-draft-read-starting");
    const exploratoryDraftBefore = await readManuscript(exploratoryDraftId);
    await checkpoint("docx-resume-exploratory-draft-read-complete");
    exploratoryDigest = sha256(Buffer.from(exploratoryDraftBefore.markdown, "utf8"));
  } else {
    const headBeforeParallel = await readFormalHeadForCandidate(report.lastExternalCandidate.candidateId),
      historySelect = panel().getByLabel("读取确切历史稿", { exact: true });
    assert.equal(headBeforeParallel.comparison.head.draftId, reopenedMarkdown.manuscript.draftId, "The exact R3 manuscript must remain the formal head before creating the Word conflict.");
    exploratoryDraftId = (await catalog()).manuscripts.find((item) => item.manuscriptId === manuscriptId)?.draftId;
    assert.ok(exploratoryDraftId && exploratoryDraftId !== reopenedMarkdown.manuscript.draftId, "The earlier unadopted exploratory draft must remain separate from formal R3.");
    const exploratoryDraftBefore = await readManuscript(exploratoryDraftId);
    exploratoryDigest = sha256(Buffer.from(exploratoryDraftBefore.markdown, "utf8"));
    await historySelect.selectOption(reopenedMarkdown.manuscript.draftId);
    await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    await expect(articleForBlock(wordParagraph.id).getByLabel("作者可编辑文字", { exact: true })).toHaveValue(blockById(reopenedMarkdown, wordParagraph.id).text);
    await clickPanelButton("从此版本继续写作");
    await expect(panel()).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    const parallelBaseDraftId = await historySelect.inputValue();
    assert.ok(parallelBaseDraftId && parallelBaseDraftId !== reopenedMarkdown.manuscript.draftId && parallelBaseDraftId !== exploratoryDraftId, "Continuing from R3 must create a separate writable draft without reusing D2.");
    const parallelBase = await readManuscript(parallelBaseDraftId);
    assert.deepEqual(allBlocks(parallelBase).map(({ sectionId, id, text }) => [sectionId, id, text]), allBlocks(reopenedMarkdown).map(({ sectionId, id, text }) => [sectionId, id, text]), "The new writable draft must copy exact R3 block identities and text.");
    const headAfterParallelBase = await readFormalHeadForCandidate(report.lastExternalCandidate.candidateId),
      exploratoryDraftAfter = await readManuscript(exploratoryDraftId);
    assert.equal(headAfterParallelBase.comparison.head.draftId, reopenedMarkdown.manuscript.draftId, "Creating a writable parallel copy must not advance the formal R3 head.");
    assert.equal(sha256(Buffer.from(exploratoryDraftAfter.markdown, "utf8")), exploratoryDigest, "The previous exploratory draft must remain unchanged.");
    report.docx.parallelDraftBase = { sourceDraftId: reopenedMarkdown.manuscript.draftId, writableDraftId: parallelBaseDraftId, formalHeadStayedR3: true, exploratoryDraftId, exploratoryDraftPreserved: true };
    await checkpoint("docx-parallel-local-edit-starting");
    await editLocalBlock(wordParagraph.id, " [DOCX_LOCAL_PARALLEL_20261023]", parallelBase);
    docxR4 = await completeTrustedReview("local", "合成桌面回流验收：在 Word 返回前推进并行本地段落修改。");
    assert.equal(docxR4.adoption.artifactId, beforeDocx.adoption.artifactId);
    assert.notEqual(docxR4.adoption.revisionId, beforeDocx.adoption.revisionId);
    await checkpoint("docx-local-parallel-revision-reviewed");
  }

  const importedDocx = await selectExternalFile(wordEdits.editableCopy, beforeDocx.manuscript.draftId, "docx"), docxComparison = importedDocx.kernelComparison,
    docxById = new Map(docxComparison.blocks.map((block) => [block.blockId, block]));
  await checkpoint("docx-external-candidate-frozen");
  assert.equal(docxById.get(wordParagraph.id)?.status, "conflict");
  assert.equal(docxById.get(wordTable.id)?.status, "external_only");
  const paragraphRow = externalPanel().getByTestId(`external-block-${wordParagraph.id}`), tableRow = externalPanel().getByTestId(`external-block-${wordTable.id}`);
  await expect(paragraphRow).toContainText("双方修改：需要选择");
  await expect(paragraphRow).toContainText("DOCX_LOCAL_PARALLEL_20261023");
  await expect(paragraphRow).toContainText("WORD\\_REFLOW\\_PARAGRAPH\\_EDIT\\_20261023");
  await expect(tableRow).toContainText("仅外部修改");
  await expect(tableRow).toContainText(String(wordEdits.tableCellEdit.numericEdit.after));
  if (wordTable.bindings?.length) {
    assert.ok(docxById.get(wordTable.id)?.impacts?.length, "A changed source-bound table must report calibration or source impact.");
    await expect(tableRow).toContainText(/需要重新校准|calibration/i);
    report.docx.tableImpact = docxById.get(wordTable.id).impacts;
  }
  await externalPanel().getByLabel(`${wordParagraph.id} 修改选择`, { exact: true }).selectOption("local");
  await externalPanel().getByLabel(`${wordTable.id} 修改选择`, { exact: true }).selectOption("external");
  await expect(externalPanel()).toContainText("已选择 1 个块");
  await externalPanel().getByRole("button", { name: "保存所选修改为候选稿", exact: true }).click();
  await expect(externalPanel().getByTestId("manuscript-external-saved")).toBeVisible({ timeout: 120_000 });
  const docxSavedText = await externalPanel().getByTestId("manuscript-external-saved").innerText(), docxDraftMatch = docxSavedText.match(/md_[a-f0-9]{32}/);
  assert.ok(docxDraftMatch, "Word import must create a separate candidate draft before Review.");
  const docxCandidateDraft = await readManuscript(docxDraftMatch[0]);
  assert.equal(docxCandidateDraft.adoption, null);
  const importedWordTableText = blockById(docxCandidateDraft, wordTable.id).text;
  assert.equal(importedWordTableText, docxById.get(wordTable.id).externalText, "The saved DOCX candidate must retain the complete mapped table text from the frozen Word snapshot.");
  assert.deepEqual(ruleTableGrid(importedWordTableText), expectedDocxTableGrid, "The Word candidate must change only the mapped table cell and preserve every other table cell.");
  report.docx.importedTableGrid = ruleTableGrid(importedWordTableText);
  assert.equal(blockById(docxCandidateDraft, wordParagraph.id).text, blockById(docxR4, wordParagraph.id).text, "The saved candidate must preserve the exact parallel local paragraph when the Word conflict is left unselected.");
  const docxR5 = await completeTrustedReview("external", "研究者选择 Word 普通表格单元格改稿，保留并行本地正文冲突。", importedDocx.candidate.candidateId);
  assert.equal(docxR5.manuscript.manuscriptId, manuscriptId);
  assert.equal(docxR5.adoption.artifactId, docxR4.adoption.artifactId);
  assert.notEqual(docxR5.adoption.revisionId, docxR4.adoption.revisionId);
  assert.equal(blockById(docxR5, wordTable.id).text, importedWordTableText);
  assert.deepEqual(ruleTableGrid(blockById(docxR5, wordTable.id).text), expectedDocxTableGrid);
  assert.equal(blockById(docxR5, wordParagraph.id).text, blockById(docxR4, wordParagraph.id).text, "Review adoption must preserve the exact local R4 paragraph while the Word-conflict choice stays local.");
  if (wordTable.bindings?.length) {
    assert.equal(blockById(docxR5, wordTable.id).bindingStatus, "needs_calibration");
    assert.equal(blockById(docxR5, wordTable.id).updateStatus, "needs_calibration");
  }
  report.docx.selectiveAdoption = {
    candidateDraftId: docxCandidateDraft.manuscript.draftId,
    revisionBefore: docxR4.adoption.revisionId,
    adoptedRevisionId: docxR5.adoption.revisionId,
    adoptedReceiptId: docxR5.adoption.receiptId,
    selectedTableBlockId: wordTable.id,
    keptLocalConflictBlockId: wordParagraph.id,
    tableBindingStatus: blockById(docxR5, wordTable.id).bindingStatus,
    tableUpdateStatus: blockById(docxR5, wordTable.id).updateStatus,
  };
  await checkpoint("docx-table-edit-adopted-and-numeric-binding-left-for-calibration");

  // Missing and duplicated anchors must stay unresolved in the same import UI.
  const wordBytes = await readFile(wordEdits.editableCopy),
    missing = damageBookmark(wordBytes, wordEdits.paragraphEdit.anchor, "missing"),
    duplicate = damageBookmark(wordBytes, wordEdits.paragraphEdit.anchor, "duplicate", wordEdits.tableCellEdit.anchor),
    missingPath = join(output, "word-anchor-missing.docx"), duplicatePath = join(output, "word-anchor-duplicated.docx");
  await writeFile(missingPath, missing, { flag: "wx" }); await writeFile(duplicatePath, duplicate, { flag: "wx" });
  for (const [kind, candidatePath] of [["missing", missingPath], ["duplicate", duplicatePath]]) {
    const pending = await selectExternalFile(candidatePath, beforeDocx.manuscript.draftId, "docx"), comparison = pending.kernelComparison;
    assert.ok(comparison.unmapped.length + comparison.unsupported.length > 0, `${kind} Word bookmark must be explicit pending content, not a guessed block overwrite.`);
    const issueRows = externalPanel().getByTestId("manuscript-external-comparison");
    await expect(issueRows).toContainText(/未映射内容|未支持／待处理内容/);
    report.negativeCandidates.push({ kind, path: candidatePath, digest: pending.candidate.rawDigest, unmapped: comparison.unmapped.length, unsupported: comparison.unsupported.length,
      issueCodes: [...comparison.unmapped.map((item) => item.reason), ...comparison.unsupported.map((item) => item.code)] });
  }
  const afterNegativeDocxState = await readFormalHeadForCandidate(importedDocx.candidate.candidateId);
  assert.equal(afterNegativeDocxState.comparison.head.draftId, docxR5.manuscript.draftId, "Negative anchor candidates must not change the formal head.");
  assert.equal(afterNegativeDocxState.comparison.head.adoption.revisionId, docxR5.adoption.revisionId);
  assert.equal(afterNegativeDocxState.comparison.head.adoption.receiptId, docxR5.adoption.receiptId);

  const reopenedCandidate = await readManuscript(docxR5.manuscript.draftId);
  await shutdown(); await launch(); await openProject(); await openManuscript();
  const reopenedFinal = await readManuscript(docxR5.manuscript.draftId);
  assert.equal(reopenedFinal.adoption?.artifactId, reopenedCandidate.adoption.artifactId);
  assert.equal(reopenedFinal.adoption?.revisionId, reopenedCandidate.adoption.revisionId);
  assert.deepEqual((await command("agent_list")).map((item) => item.id).sort(), initialRuns, "The full reflow path must not create model or analysis runs.");
  await exportFinalDocxPdf(reopenedFinal);
  report.finalRevisionId = reopenedFinal.adoption.revisionId;
  report.finalReceiptId = reopenedFinal.adoption.receiptId;
  report.externalModelRequests = report.externalRequests.length;
  report.additionalAnalysisRuns = 0;
  await shutdown();
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.externalRequests, [], "The local reflow workflow must not contact external services.");
  assert.deepEqual(report.cleanupErrors, []);
  report.projectStateSha256After = sha256(await readFile(join(project, ".sestina", "state.sqlite")));
  assert.notEqual(report.projectStateSha256After, initialProjectSha256, "The isolated synthetic project must contain the reviewed reflow revisions.");
  report.passed = true;
  await checkpoint("markdown-docx-review-reexport-reopen-complete");
} catch (error) {
  if (!error?.preflightComplete) {
    report.failure = String(error.stack ?? error);
    if (page) {
      try { report.visibleFailure = (await page.locator("body").innerText()).slice(-16_000); if (app) await screenshot("failure").catch(() => {}); } catch { /* Keep the original failure. */ }
    }
    process.exitCode = 1;
  }
} finally {
  await shutdown();
  try { await writeFile(reportPath, JSON.stringify(report, null, 2)); } catch (error) { report.cleanupErrors.push(`Could not write acceptance evidence: ${String(error)}`); }
}

if (report.passed) process.stdout.write(`${reportPath}\n`);
