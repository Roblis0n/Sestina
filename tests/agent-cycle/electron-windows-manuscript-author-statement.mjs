import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { projectSection, switchLanguage } from "./project-navigation.mjs";

assert.equal(process.platform, "win32");
const root = resolve(import.meta.dirname, "../..");
const require = createRequire(join(root, "package.json"));
const { _electron, expect } = require("@playwright/test");
const { unzipSync } = createRequire(join(root, "packages/core/package.json"))("fflate");
const argument = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const fixture = resolve(argument("fixture") ?? join(root, "temp/sestina-w03-author-statement-KtstXZ"));
const reference = JSON.parse(await readFile(join(fixture, "report.json"), "utf8"));
const area = argument("area") ? resolve(argument("area")) : await mkdtemp(join(root, "temp/sestina-w03-manuscript-"));
const project = join(area, "合成站点配对研究");
const profile = join(area, "profile");
const resultPath = join(area, "manuscript-report.json");
const desktopApp = resolve(argument("desktop") ?? process.env.SESTINA_W03_DESKTOP_APP ?? join(root, "apps/desktop"));
const originalProject = join(fixture, "合成站点配对研究");
await mkdir(area, { recursive: true });
if (!await stat(project).then(() => true, () => false)) {
  await cp(originalProject, project, { recursive: true, force: false, errorOnExist: true });
}
assert.notEqual(resolve(project), resolve(originalProject), "Use a copy of the synthetic project.");
assert.equal(await stat(resultPath).then(() => true, () => false), false, "Choose an unused journey area.");
const report = {
  project, originalProject, desktopApp, fixtureReport: join(fixture, "report.json"),
  stage: "copied", passed: false, screenshots: [], errors: [], electron: [],
};
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const checkpoint = async stage => {
  report.stage = stage;
  await writeFile(resultPath, JSON.stringify(report, null, 2));
  process.stdout.write(`${stage}\n`);
};
const allowedReads = new Set(["agent_list", "manuscripts", "manuscript_read", "read"]);
let app, page, handle;
const read = async (action, input) => {
  assert.ok(allowedReads.has(action), `read-only command: ${action}`);
  return page.evaluate(async ({ action, input }) => {
    const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const reply = await window.sestinaDesktop.commands[action]({
      action, projectId: session.projectId, sessionGeneration: session.sessionGeneration,
      ...(action === "read" ? { reviewId: input } : input ? { input } : {}),
    });
    if (!reply.ok) throw Error(JSON.stringify(reply.error));
    return reply.value;
  }, { action, input });
};
const panel = () => page.getByRole("region", { name: "研究稿件", exact: true });
const click = async (scope, name) => {
  const button = scope.getByRole("button", { name, exact: true });
  await expect(button).toHaveCount(1);
  await button.scrollIntoViewIfNeeded();
  await expect(button).toBeEnabled();
  await button.click();
};
const screenshot = async name => {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const image = await app.evaluate(async ({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL() === url);
    if (!window) throw Error("research_room_window_missing");
    return (await window.capturePage()).toPNG().toString("base64");
  }, page.url());
  const path = join(area, `${name}.png`);
  await writeFile(path, Buffer.from(image, "base64"));
  report.screenshots.push(path);
};
const launch = async () => {
  app = await _electron.launch({
    executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"),
    chromiumSandbox: true,
    args: [desktopApp, `--user-data-dir=${profile}`, "--force-device-scale-factor=1"], env,
  });
  handle = app.process();
  report.electron.push({ pid: handle.pid, parentPid: process.pid, args: handle.spawnargs, startedAt: new Date().toISOString() });
  page = await app.firstWindow();
  page.setDefaultTimeout(60000);
  page.on("pageerror", error => report.errors.push(error.message));
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await switchLanguage(page, "zh-CN");
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.restore(); window.setContentSize(1440, 1000); window.focus();
  });
  try { await read("manuscripts"); } catch {
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
    await click(page, "选择文件夹");
    await click(page, "打开项目");
    await expect(await projectSection(page, "研究稿件")).toBeVisible();
  }
};
const shutdown = async () => {
  if (!app) return;
  const current = app, processHandle = handle, identity = report.electron.at(-1);
  app = undefined;
  identity.metrics = await current.evaluate(({ app: electron }) => electron.getAppMetrics().map(({ pid, type, creationTime }) => ({ pid, type, creationTime }))).catch(() => []);
  await current.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
  await current.close().catch(() => {});
  if (processHandle.exitCode === null && processHandle.signalCode === null)
    await Promise.race([once(processHandle, "close"), new Promise(done => setTimeout(done, 7000))]);
  if (processHandle.exitCode === null && processHandle.signalCode === null) processHandle.kill();
  if (processHandle.exitCode === null && processHandle.signalCode === null)
    await Promise.race([once(processHandle, "close"), new Promise(done => setTimeout(done, 5000))]);
  identity.exitCode = processHandle.exitCode; identity.signal = processHandle.signalCode;
  assert.ok(identity.exitCode !== null || identity.signal !== null, "Task-owned Electron must exit.");
};
const openManuscript = async title => {
  if (!page.url().includes("/project/manuscript")) await (await projectSection(page, "研究稿件")).click();
  await expect(panel()).toBeVisible();
  if (title) {
    const entry = panel().locator(".manuscript-list").getByRole("button", { name: title, exact: true });
    if (await entry.getAttribute("aria-pressed") !== "true") await entry.click();
    await expect(panel().getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
  }
};
const blocks = value => value.manuscript.sections.flatMap(section => section.blocks);
const sourceBlock = (value, id) => {
  const found = blocks(value).filter(block => block.sourceBlockId === id);
  assert.equal(found.length, 1, `one manuscript block for ${id}`);
  return found[0];
};
const statement = value => value.authorStatements?.find(item => item.blockId === sourceBlock(value, "descriptive-interpretation").id);
const readManuscript = id => read("manuscript_read", { manuscriptId: id });
const compareOutputs = outputs => {
  assert.deepEqual(outputs.map(item => [item.role, item.ref.runId, item.ref.output.digest]).sort(), [
    ["old", reference.oldRun, reference.oldOutput], ["new", reference.newRun, reference.newOutput],
  ].sort());
};
const assertReviewed = value => {
  const block = sourceBlock(value, "descriptive-interpretation"), evidence = statement(value);
  assert.equal(block.text, reference.revisedSentence);
  assert.equal(block.basis, "author_claim");
  assert.equal(block.resultMaterialRef.revisionId, reference.thirdRevision);
  assert.ok(evidence, "author statement must be projected on its manuscript block");
  assert.equal(evidence.resultMaterialRef.revisionId, reference.thirdRevision);
  assert.equal(evidence.review.target.revisionId, reference.parentRevision);
  assert.deepEqual(evidence.review.decision, { kind: "comparison", group: { kind: "group", group: "甲" } });
  assert.equal(evidence.review.reason, reference.reason);
  compareOutputs(evidence.outputs);
  return block;
};
const assertTable = (value, revision) => {
  const table = sourceBlock(value, "results-table");
  assert.equal(table.resultMaterialRef.revisionId, revision);
  assert.equal(table.resultRefs.length, 1);
  assert.equal(table.resultRefs[0].runId, reference.newRun);
  assert.equal(table.resultRefs[0].output.digest, reference.newOutput);
  assert.match(table.text, /甲/u);
  assert.match(table.text, /\b1\b/u);
  assert.match(table.text, /\b50\b/u);
  return table;
};
const assertRunSet = async () => {
  const runs = await read("agent_list");
  assert.deepEqual(runs.map(run => run.id).sort(), [reference.oldRun, reference.newRun].sort());
  return runs.map(run => run.id).sort();
};
const createManuscript = async (title, revision) => {
  const catalog = await read("manuscripts");
  const selected = catalog.sources.filter(source => source.kind === "results" && source.artifactId === reference.artifactId && source.revisionId === revision && source.available && source.adopted);
  assert.equal(selected.length, 1);
  await panel().getByLabel("稿件标题", { exact: true }).fill(title);
  await panel().getByLabel("稿件语言（与界面语言分开）", { exact: true }).fill("zh-CN");
  await panel().locator(".manuscript-create .manuscript-source-option").filter({ hasText: revision }).getByRole("radio").check();
  await click(panel(), "建立可编辑稿件");
  await expect(panel().getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
  const item = (await read("manuscripts")).manuscripts.find(entry => entry.title === title);
  assert.ok(item);
  return readManuscript(item.manuscriptId);
};
const selectUpdate = async blockId => {
  await click(panel(), "检查直接来源变化");
  const preview = panel().locator(".manuscript-update-preview");
  await expect(preview).toBeVisible();
  await preview.getByRole("group", { name: "选择局部更新范围", exact: true }).locator("label").filter({ hasText: blockId }).getByRole("checkbox").check();
  await preview.locator(".manuscript-source-option").filter({ hasText: reference.thirdRevision }).getByRole("radio").check();
  const comparison = preview.getByTestId("manuscript-result-conflict");
  await expect(comparison).toBeVisible();
  await expect(comparison.getByTestId("manuscript-result-conflict-original")).toContainText(reference.originalSentence);
  await expect(comparison.getByTestId("manuscript-result-conflict-current")).toContainText(report.rewrittenSentence);
  await expect(comparison.getByTestId("manuscript-result-conflict-proposed")).toContainText(reference.revisedSentence);
  return preview;
};
const applyUpdate = async (preview, resolution, manuscriptId, beforeDraft) => {
  await preview.getByLabel("作者说明冲突处理", { exact: true }).selectOption(resolution);
  const decision = preview.getByTestId("manuscript-result-conflict-decision-preview");
  if (resolution === "keep") {
    await expect(decision).toContainText(report.rewrittenSentence);
    await expect(decision).toContainText(reference.parentRevision);
    await expect(decision).toContainText(reference.oldOutput);
    await expect(decision).toContainText("待复核");
    await expect(decision).not.toContainText(reference.reason);
    await decision.scrollIntoViewIfNeeded(); await screenshot("保留改写预览");
  } else {
    await expect(decision).toContainText(reference.revisedSentence);
    await expect(decision).toContainText(reference.reason);
    await expect(decision).toContainText(reference.newOutput);
  }
  await click(preview, "只更新所选块／凭据");
  await expect.poll(async () => (await readManuscript(manuscriptId)).manuscript.draftId).not.toBe(beforeDraft);
  return readManuscript(manuscriptId);
};
const approve = async () => {
  await panel().getByLabel("采纳理由", { exact: true }).fill("采纳所选作者说明，并保留统计表各自的真实来源。");
  await click(panel(), "准备正式采纳 Review");
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const review = (await read("read", reviewId)).review;
  assert.equal(review.effectDraft?.payload?.kind ?? review.effectDraft?.kind, "register_material");
  const waiting = app.waitForEvent("window", { timeout: 60000 });
  await click(page, "确认并保存");
  const trusted = await waiting;
  await trusted.waitForURL(/trusted-preview\.html$/u);
  await expect(trusted.locator("pre")).toContainText("manuscript");
  await trusted.locator("#confirm").click();
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  report.reviewId = reviewId;
};
const exportHandoff = async adopted => {
  const handoff = panel().locator(".manuscript-handoff-section");
  await click(handoff, "读取已采纳版本");
  await handoff.getByLabel("选择稿件采纳版本", { exact: true }).selectOption(adopted.manuscript.draftId);
  await handoff.getByLabel("将 DOCX 加入交接包", { exact: true }).check();
  await click(handoff, "读取导出内容与限制");
  await expect(handoff.locator(".manuscript-export-source-preview")).toBeVisible({ timeout: 120000 });
  await click(handoff, "生成所选格式");
  const prepared = handoff.getByTestId("manuscript-export-preparation");
  await expect(prepared.getByRole("button", { name: "保存包含所选格式的交接包", exact: true })).toBeVisible({ timeout: 120000 });
  const zipPath = join(area, "研究稿件交接包.zip");
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, zipPath);
  await click(prepared, "保存包含所选格式的交接包");
  await expect.poll(() => stat(zipPath).then(item => item.size, () => 0)).toBeGreaterThan(100);
  const entries = unzipSync(await readFile(zipPath));
  for (const name of ["研究稿件.md", "研究稿件.docx", "来源与运行索引.json"]) assert.ok(entries[name], `missing ${name}`);
  const markdown = Buffer.from(entries["研究稿件.md"]).toString("utf8");
  const index = JSON.parse(Buffer.from(entries["来源与运行索引.json"]).toString("utf8"));
  assert.ok(markdown.includes(reference.revisedSentence));
  assert.ok(!markdown.includes(report.rewrittenSentence));
  const statementBlock = index.blocks.find(item => item.blockId === report.statementBlockId);
  const tableBlock = index.blocks.find(item => item.blockId === report.tableBlockId);
  assert.ok(statementBlock?.authorStatement && tableBlock, "handoff must link evidence to each block");
  assert.equal(statementBlock.authorStatement.resultMaterialRef.revisionId, reference.thirdRevision);
  assert.equal(statementBlock.authorStatement.review.target.revisionId, reference.parentRevision);
  assert.deepEqual(statementBlock.authorStatement.review.decision, { kind: "comparison", group: { kind: "group", group: "甲" } });
  assert.equal(statementBlock.authorStatement.review.reason, reference.reason);
  compareOutputs(statementBlock.authorStatement.outputs);
  assert.equal(tableBlock.resultMaterialRef.revisionId, reference.parentRevision);
  assert.equal(tableBlock.resultRefs.length, 1);
  assert.equal(tableBlock.resultRefs[0].runId, reference.newRun);
  assert.equal(tableBlock.resultRefs[0].output.digest, reference.newOutput);
  const docxPath = join(area, "交接包内研究稿件.docx");
  const indexPath = join(area, "交接包内来源与运行索引.json");
  await writeFile(docxPath, entries["研究稿件.docx"]);
  await writeFile(indexPath, entries["来源与运行索引.json"]);
  return { zipPath, docxPath, indexPath, zipSha256: sha(await readFile(zipPath)), docxSha256: sha(entries["研究稿件.docx"]) };
};
const inspectWord = async handoff => {
  const helper = join(area, "read-handoff-word.ps1");
  const textPath = join(area, "交接包内Word文字.txt");
  const wordReport = join(area, "word-report.json");
  const pdfPath = join(area, "word-rendered.pdf");
  const script = String.raw`
param([string]$Docx, [string]$TextPath, [string]$ReportPath, [string]$PdfPath)
$ErrorActionPreference = 'Stop'
$prior = @((Get-Process -Name WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }))
$word = $null
$probe = $null
$document = $null
$owned = $false
$identified = 0
$start = $null
$info = @{status='failed'; processId=$null; processStart=$null; processExited=$false; error=$null}
function Set-DispatchProperty([object]$Target, [string]$Name, [object]$Value) {
  [void]$Target.GetType().InvokeMember($Name, [Reflection.BindingFlags]::SetProperty, $null, $Target, @($Value))
}
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SestinaJourneyWordProcess {
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
'@
  $word = [Activator]::CreateInstance([Type]::GetTypeFromProgID('Word.Application'))
  $probe = $word.Documents.Add()
  [uint32]$identified = 0
  [void][SestinaJourneyWordProcess]::GetWindowThreadProcessId([IntPtr]$probe.ActiveWindow.Hwnd, [ref]$identified)
  if ($identified -eq 0 -or $prior -contains [int]$identified) { throw 'Cannot identify a task-owned Word process.' }
  $process = Get-Process -Id $identified
  if (-not $process.Path.EndsWith('\WINWORD.EXE', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected Word process executable.' }
  $owned = $true
  $start = $process.StartTime.ToUniversalTime().ToString('o')
  $info.processId = $identified
  $info.processStart = $start
  [void]$probe.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($probe)
  $probe = $null
  Set-DispatchProperty $word 'DisplayAlerts' 0
  Set-DispatchProperty $word 'AutomationSecurity' 3
  $document = $word.Documents.Open($Docx, $false, $true, $false)
  if (-not $document.ReadOnly) { throw 'The packaged DOCX was expected to open read-only.' }
  $document.Repaginate()
  $info.pages = [int]$document.ComputeStatistics(2)
  $info.tables = [int]$document.Tables.Count
  $info.wordVersion = [string]$word.Version
  [IO.File]::WriteAllText($TextPath, [string]$document.Content.Text, [Text.UTF8Encoding]::new($false))
  $document.ExportAsFixedFormat($PdfPath,17)
  $info.status = 'opened-read-only'
} catch {
  $info.error = $_.Exception.ToString()
} finally {
  if ($document) { try { [void]$document.Close(0) } catch {}; [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document) }
  if ($probe) { try { [void]$probe.Close(0) } catch {}; [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($probe) }
  if ($word) {
    if ($owned) { try { $word.Quit() } catch {} }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($word)
  }
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  if ($owned) {
    for ($i = 0; $i -lt 30; $i++) {
      $process = Get-Process -Id $identified -ErrorAction SilentlyContinue
      if (-not $process -or $process.StartTime.ToUniversalTime().ToString('o') -ne $start) { break }
      Start-Sleep -Milliseconds 200
    }
    $process = Get-Process -Id $identified -ErrorAction SilentlyContinue
    if ($process -and $process.StartTime.ToUniversalTime().ToString('o') -eq $start) {
      Stop-Process -Id $identified
      for ($i = 0; $i -lt 20; $i++) {
        $process = Get-Process -Id $identified -ErrorAction SilentlyContinue
        if (-not $process -or $process.StartTime.ToUniversalTime().ToString('o') -ne $start) { break }
        Start-Sleep -Milliseconds 100
      }
    }
    $process = Get-Process -Id $identified -ErrorAction SilentlyContinue
    $info.processExited = -not $process -or $process.StartTime.ToUniversalTime().ToString('o') -ne $start
  }
  [IO.File]::WriteAllText($ReportPath, ($info | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
}
if ($info.status -ne 'opened-read-only' -or -not $info.processExited) { exit 1 }
`;
  await writeFile(helper, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(script, "utf8")]));
  await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", helper, handoff.docxPath, textPath, wordReport, pdfPath], { windowsHide: true, timeout: 120000 });
  const info = JSON.parse(await readFile(wordReport, "utf8"));
  const text = await readFile(textPath, "utf8");
  assert.equal(info.status, "opened-read-only");
  assert.equal(info.processExited, true);
  assert.ok(info.pages > 0 && info.tables > 0);
  assert.ok(text.includes(reference.revisedSentence));
  assert.match(text.replace(/[\r\n\t\u0007]+/gu, " ").replace(/\s+/gu, " "), /甲\s+1\s+50/u);
  const start = text.indexOf(`Block: ${report.statementBlockId}`);
  assert.ok(start >= 0, "Word source appendix must identify the statement block.");
  const end = text.indexOf("Block: ", start + 7);
  const appendix = text.slice(start, end < 0 ? undefined : end);
  for (const value of [reference.reason, reference.parentRevision, reference.thirdRevision, reference.oldRun, reference.newRun, "甲"])
    assert.ok(appendix.includes(value), `Word statement appendix did not expose ${value}`);
  assert.ok(!text.includes(report.rewrittenSentence));
  return { ...info, textPath, wordReport, pdfPath, inputSha256: sha(await readFile(handoff.docxPath)) };
};

try {
  await checkpoint("copied");
  await launch(); await openManuscript();
  report.runsBefore = await assertRunSet();
  const directTitle = "直接引用已复核说明的稿件";
  let direct = await createManuscript(directTitle, reference.thirdRevision);
  report.directManuscriptId = direct.manuscript.manuscriptId;
  const directBlock = assertReviewed(direct);
  assertTable(direct, reference.thirdRevision);
  const sourcePanel = panel().locator(".manuscript-block").filter({ hasText: directBlock.id }).getByTestId("manuscript-author-statement");
  await expect(sourcePanel).toContainText(reference.thirdRevision);
  await expect(sourcePanel).toContainText(reference.parentRevision);
  await expect(sourcePanel).toContainText(reference.reason);
  await expect(sourcePanel).toContainText(reference.oldRun);
  await expect(sourcePanel).toContainText(reference.newRun);
  await expect(sourcePanel).toContainText(reference.oldOutput);
  await expect(sourcePanel).toContainText(reference.newOutput);
  await expect(sourcePanel).toContainText("两版比较");
  await expect(sourcePanel).toContainText("甲");
  await sourcePanel.scrollIntoViewIfNeeded(); await screenshot("直接引用-v3");
  await shutdown(); await launch(); await openManuscript(directTitle);
  direct = await readManuscript(report.directManuscriptId);
  assertReviewed(direct); assertTable(direct, reference.thirdRevision);
  await checkpoint("direct-v3-reopened");

  await click(panel(), "新建另一份稿件");
  const oldTitle = "从旧说明更新的研究稿件";
  let old = await createManuscript(oldTitle, reference.parentRevision);
  report.manuscriptId = old.manuscript.manuscriptId;
  const originalBlock = sourceBlock(old, "descriptive-interpretation");
  const originalTable = assertTable(old, reference.parentRevision);
  assert.equal(originalBlock.text, reference.originalSentence);
  assert.equal(statement(old)?.review, undefined);
  report.statementBlockId = originalBlock.id; report.tableBlockId = originalTable.id;
  report.rewrittenSentence = "作者改写：两次分组观测的差别仍需进一步核对。";
  await panel().locator(".manuscript-block").filter({ hasText: originalBlock.id }).getByLabel("作者可编辑文字", { exact: true }).fill(report.rewrittenSentence);
  await click(panel(), "保存稿件草稿");
  await expect.poll(async () => (await readManuscript(report.manuscriptId)).manuscript.draftId).not.toBe(old.manuscript.draftId);
  old = await readManuscript(report.manuscriptId);
  const beforeOthers = blocks(old).filter(block => block.id !== originalBlock.id);
  let preview = await selectUpdate(originalBlock.id);
  await preview.getByTestId("manuscript-result-conflict").scrollIntoViewIfNeeded(); await screenshot("更新前三方对照");
  let kept = await applyUpdate(preview, "keep", report.manuscriptId, old.manuscript.draftId);
  const keptBlock = sourceBlock(kept, "descriptive-interpretation");
  assert.equal(keptBlock.text, report.rewrittenSentence);
  assert.equal(keptBlock.resultMaterialRef.revisionId, reference.parentRevision);
  assert.equal(keptBlock.updateStatus, "review_required");
  assert.equal(statement(kept)?.review, undefined);
  assert.deepEqual(keptBlock.resultRefs, sourceBlock(old, "descriptive-interpretation").resultRefs);
  assert.deepEqual(blocks(kept).filter(block => block.id !== originalBlock.id), beforeOthers);
  assertTable(kept, reference.parentRevision);
  report.keptDraftId = kept.manuscript.draftId;
  const keptEditor = panel().locator(".manuscript-block").filter({ hasText: originalBlock.id });
  const keptSource = keptEditor.getByTestId("manuscript-author-statement");
  await expect(keptEditor.getByLabel("作者可编辑文字", { exact: true })).toHaveValue(report.rewrittenSentence);
  await expect(keptSource).toContainText(reference.parentRevision);
  await expect(keptSource).toContainText(reference.oldRun);
  await expect(keptSource).toContainText("待复核");
  await expect(keptSource).not.toContainText(reference.reason);
  await keptEditor.scrollIntoViewIfNeeded();
  await screenshot("保留改写与原来源");
  await checkpoint("kept-rewrite");

  preview = await selectUpdate(originalBlock.id);
  let revised = await applyUpdate(preview, "replace", report.manuscriptId, kept.manuscript.draftId);
  assertReviewed(revised); assertTable(revised, reference.parentRevision);
  assert.deepEqual(blocks(revised).filter(block => block.id !== originalBlock.id), beforeOthers);
  report.updatedDraftId = revised.manuscript.draftId;
  await approve(); await openManuscript(oldTitle);
  revised = await readManuscript(report.manuscriptId);
  assert.ok(revised.adoption);
  assertReviewed(revised); assertTable(revised, reference.parentRevision);
  report.adoption = revised.adoption;
  await checkpoint("review-adopted");
  report.handoff = await exportHandoff(revised);
  report.runsAfter = await assertRunSet();
  assert.deepEqual(report.runsAfter, report.runsBefore);
  assert.deepEqual(report.errors, []);
  await checkpoint("handoff-created");
  await shutdown();
  report.word = await inspectWord(report.handoff);
  assert.equal(report.word.inputSha256, report.handoff.docxSha256);
  report.passed = true;
  await checkpoint("desktop-journey-and-word-complete");
} catch (error) {
  report.failure = { message: String(error?.stack ?? error), url: page?.url() ?? null };
  if (page && !page.isClosed()) {
    report.failure.alerts = await page.locator('[role="alert"]').allTextContents().catch(() => []);
    report.failure.body = (await page.locator("body").innerText().catch(() => "")).slice(0, 25000);
  }
  await checkpoint(report.stage);
  throw error;
} finally {
  await shutdown();
  await checkpoint(report.stage);
}
