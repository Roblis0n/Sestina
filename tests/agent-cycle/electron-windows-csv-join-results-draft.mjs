import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

assert.equal(process.platform, "win32");
const root = resolve(import.meta.dirname, "../..");
const require = createRequire(join(root, "package.json"));
const { _electron, expect } = require("@playwright/test");
const { projectSection, showTaskList, switchLanguage } =
  await import(pathToFileURL(join(root, "tests/agent-cycle/project-navigation.mjs")).href);
const fixture = join(root, "temp/sestina-w03-actual-comparison-XZYEed");
const projectTitle = "合成站点配对研究";
const resume = process.env.SESTINA_RESULTS_DRAFT_RESUME;
const area = resume ? resolve(resume) : await mkdtemp(join(root, "temp/sestina-w03-results-draft-"));
const project = join(area, projectTitle);
const profile = join(area, "profile");
const reportPath = join(area, "report.json");
const fixtureReport = JSON.parse(await readFile(join(fixture, "report.json"), "utf8"));
const report = resume ? JSON.parse(await readFile(reportPath, "utf8")) : {
  project,
  originalProject: join(fixture, projectTitle),
  oldRun: fixtureReport.originalResult.ref.runId,
  newRun: fixtureReport.newResult.ref.runId,
  oldOutput: fixtureReport.originalResult.ref.output.digest,
  newOutput: fixtureReport.newResult.ref.output.digest,
  sentence: "作者说明：这组观察反映样本构成，解释仍由研究者决定。",
  screenshots: [],
  electron: [],
  rendererErrors: [],
  externalRequests: [],
  passed: false,
};
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete report.failure;
report.passed = false;
let app, page, processHandle;

async function checkpoint(stage) {
  report.stage = stage;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  process.stdout.write(stage + "\n");
}

async function command(action, input) {
  return page.evaluate(async ({ action, input }) => {
    const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const reply = await window.sestinaDesktop.commands[action]({
      action,
      projectId: session.projectId,
      sessionGeneration: session.sessionGeneration,
      ...(action === "read" ? { reviewId: input } : input ? { input } : {}),
    });
    if (!reply.ok) throw Error(JSON.stringify(reply.error));
    return reply.value;
  }, { action, input });
}

async function launch() {
  app = await _electron.launch({
    executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"),
    chromiumSandbox: true,
    args: [join(root, "apps/desktop"), "--user-data-dir=" + profile, "--force-device-scale-factor=1"],
    env,
  });
  processHandle = app.process();
  report.electron.push({ pid: processHandle.pid, parentPid: process.pid, args: processHandle.spawnargs, launchedAt: new Date().toISOString() });
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  page.on("pageerror", (error) => report.rendererErrors.push(error.message));
  page.on("request", (request) => { if (/^https?:/u.test(request.url())) report.externalRequests.push(request.url()); });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await switchLanguage(page, "zh-CN");
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(await projectSection(page, "研究任务")).toBeVisible({ timeout: 60000 });
}

async function shutdown() {
  if (!app) return;
  const current = app;
  const handle = processHandle;
  const identity = report.electron.at(-1);
  app = undefined;
  processHandle = undefined;
  const exited = () => handle.exitCode !== null || handle.signalCode !== null;
  try {
    if (!exited()) identity.metrics = await current.evaluate(({ app: electron }) =>
      electron.getAppMetrics().map(({ pid, type, creationTime }) => ({ pid, type, creationTime })),
    ).catch(() => []);
    if (!exited()) {
      const closing = current.close();
      if (page && !page.isClosed()) {
        const discard = page.getByRole("button", { name: /^(舍弃修改并离开|放弃修改并离开)$/u });
        await Promise.race([closing, discard.click({ timeout: 10000 }).catch(error => {
          if (!page.isClosed()) throw error;
        })]);
      }
      await closing;
    }
  } finally {
    identity.exitCode = handle.exitCode;
    identity.signal = handle.signalCode;
  }
}

async function screenshot(name, target = page) {
  await target.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const bytes = await app.evaluate(async ({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL() === url);
    if (!window) throw Error("capture_window_missing");
    return (await window.capturePage()).toPNG().toString("base64");
  }, target.url());
  const path = join(area, name + ".png");
  await writeFile(path, Buffer.from(bytes, "base64"));
  report.screenshots.push(path);
}

async function selectOldResults() {
  await (await projectSection(page, "研究任务")).click();
  const discard = page.getByRole("button", { name: /^(舍弃修改并离开|放弃修改并离开)$/u });
  if (await discard.isVisible()) await discard.click();
  await showTaskList(page);
  await page.locator(".task-browser__list > ul > li > button").filter({ hasText: "旧对照表描述统计" }).click();
  await page.getByRole("button", { name: "用实际输出写 Results", exact: true }).click();
  const panel = page.locator(".results-workflow:visible");
  const sources = await command("workflow_results_sources", {});
  const oldSource = sources.sources.find((source) => source.ref.runId === report.oldRun);
  const newSource = sources.sources.find((source) => source.ref.runId === report.newRun);
  assert.ok(oldSource && newSource);
  assert.equal(oldSource.ref.output.digest, report.oldOutput);
  assert.equal(newSource.ref.output.digest, report.newOutput);
  await expect(panel.getByLabel("选择分析作业和输出", { exact: true })).toHaveValue(oldSource.sourceId);
  return { panel, oldSource, newSource };
}

async function checkTable(editor, expected, source) {
  const table = editor.getByRole("region", { name: "实际结果表", exact: true }).getByRole("table");
  for (const [group, n, mean] of expected) {
    const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: group, exact: true }) });
    await expect(row.getByRole("cell")).toHaveText([String(n), String(mean)]);
  }
  const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "甲", exact: true }) });
  await row.getByRole("cell").last().getByRole("button").click();
  const evidence = editor.getByText("所选数字的实际结果依据", { exact: true }).locator("xpath=ancestor::details[1]");
  await expect(evidence).toContainText(source.ref.runId);
  await expect(evidence).toContainText(source.ref.output.digest);
}

async function reviewResults(editor, expectedKind, expectedRevision) {
  await editor.getByLabel("Results 采纳理由", { exact: true }).fill("核对统计表并保留作者说明。");
  await editor.getByRole("button", { name: "将 Results 送入正式审议", exact: true }).click();
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const review = (await command("read", reviewId)).review;
  const effect = review.effectDraft?.payload ?? review.effectDraft;
  assert.equal(review.status, "manifest_confirmed");
  assert.equal(effect.kind, expectedKind);
  if (expectedRevision) assert.equal(effect.expectedCurrentRevision, expectedRevision);
  const waiting = app.waitForEvent("window", { timeout: 30000 });
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const modal = await waiting;
  await modal.waitForURL(/trusted-preview\.html$/u);
  await expect(modal.locator("pre")).toContainText(expectedKind);
  await modal.locator("#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  return reviewId;
}

async function restoreDraft(panel) {
  const drafts = await command("workflow_results_sources", {});
  const draft = drafts.localDrafts.find((entry) => entry.runId === report.oldRun && entry.candidateId === report.candidateId);
  assert.ok(draft, "saved_local_draft_must_be_reopenable");
  await panel.getByLabel("恢复本地 Results 草稿", { exact: true }).selectOption(`${draft.runId}\u001f${draft.candidateId}`);
  await panel.getByRole("button", { name: "打开所选本地草稿", exact: true }).click();
  const editor = panel.locator("section.results-draft");
  await expect(editor.getByLabel(/^(作者说明|解释候选)$/u)).toBeVisible();
  return editor;
}

async function previewReplacement(comparison) {
  await comparison.getByTestId("table-join-draft-update").click();
  const update = comparison.getByTestId("table-join-draft-update-panel");
  const select = update.getByTestId("table-join-draft-choice");
  const option = select.locator("option").filter({ hasText: report.firstRevision });
  await expect(option).toHaveCount(1);
  await select.selectOption(await option.getAttribute("value"));
  await update.getByTestId("table-join-draft-preview").click();
  const before = update.getByTestId("table-join-draft-before");
  const after = update.getByTestId("table-join-draft-after");
  for (const [table, expected] of [
    [before, [["overall", 5, 34.8], ["甲", 2, 12], ["乙", 1, 30], ["丁", 1, 70], ["missing", 1, 50]]],
    [after, [["overall", 5, 34.8], ["甲", 1, 50], ["丙", 2, 12], ["丁", 1, 70], ["missing", 1, 30]]],
  ]) {
    for (const [group, n, mean] of expected)
      await expect(table.locator(`[data-result-group="${group}"]`).getByRole("cell")).toHaveText([String(n), String(mean)]);
  }
  await expect(before.locator('[data-result-group="丙"]')).toHaveCount(0);
  await expect(after.locator('[data-result-group="乙"]')).toHaveCount(0);
  await expect(update).toContainText("新增组 丙");
  await expect(update).toContainText("消失组 乙");
  return update;
}

function blockText(markdown, heading) {
  const start = markdown.indexOf(`## ${heading}`);
  assert.ok(start >= 0, `missing_markdown_section_${heading}`);
  const end = markdown.indexOf("\n## ", start + 3);
  return markdown.slice(start, end < 0 ? undefined : end);
}

function verifyHistoricalMarkdown(markdown, expectedRun, expectedOutput, expectedRows, absentGroup) {
  const table = blockText(markdown, "结果表 / Results table");
  assert.ok(table.includes(expectedRun) && table.includes(expectedOutput));
  for (const [group, n, mean] of expectedRows)
    assert.ok(table.includes(`| ${group} | ${n} | ${mean} |`), `missing_historical_row_${group}`);
  assert.equal(table.includes(`| ${absentGroup} |`), false);
  const interpretation = blockText(markdown, "作者说明 / Author interpretation");
  assert.ok(interpretation.includes(report.sentence));
  assert.ok(interpretation.includes(report.oldRun) && interpretation.includes(report.oldOutput));
}

async function readVersion(article, buttonName, outputDigest) {
  await article.getByRole("button", { name: buttonName, exact: true }).click();
  const reader = page.getByRole("region", { name: "材料阅读区", exact: true });
  const content = reader.locator("pre.material-text").first();
  await expect(content).toContainText(outputDigest);
  return content.innerText();
}

if (!resume) {
  await mkdir(area, { recursive: true });
  await cp(join(fixture, projectTitle), project, { recursive: true });
}

try {
  await checkpoint("launch-copied-project");
  await launch();
  let { panel, oldSource, newSource } = await selectOldResults();
  assert.equal(oldSource.statistics.nonmissingRows, 5);
  assert.equal(oldSource.statistics.mean, 34.8);
  assert.equal(newSource.statistics.nonmissingRows, 5);
  assert.equal(newSource.statistics.mean, 34.8);
  report.runCount ??= (await command("agent_list")).length;
  assert.equal(report.runCount, 2);
  if (!report.firstRevision) {
    await checkpoint("create-and-save-old-draft");
    const before = await command("materials");
    let editor;
    if (report.candidateId) {
      editor = await restoreDraft(panel);
    } else {
      const beforeDrafts = await command("workflow_results_sources", {});
      await panel.getByTestId("results-create-local-descriptive").click();
      editor = panel.locator("section.results-draft");
      await expect(editor.getByLabel(/^(作者说明|解释候选)$/u)).toBeVisible();
      const drafts = await command("workflow_results_sources", {});
      const draft = drafts.localDrafts.find((entry) => entry.runId === report.oldRun &&
        !beforeDrafts.localDrafts.some((prior) => prior.candidateId === entry.candidateId));
      assert.ok(draft, "created_local_draft_missing");
      report.candidateId = draft.candidateId;
    }
    await checkTable(editor, [["总体", 5, 34.8], ["甲", 2, 12], ["乙", 1, 30], ["丁", 1, 70], ["分组缺失", 1, 50]], oldSource);
    await editor.getByLabel(/^(作者说明|解释候选)$/u).fill(report.sentence);
    await editor.getByRole("button", { name: "保存 Results 草稿并查看完整差异", exact: true }).click();
    await expect(editor.getByText("完整 Markdown 成果预览", { exact: true })).toBeVisible();
    await expect(editor.getByLabel(/^(作者说明|解释候选)$/u)).toHaveValue(report.sentence);
    await screenshot("old-draft-before-reopen");
    await checkpoint("reopen-old-draft");
    await shutdown();
    await launch();
    ({ panel, oldSource, newSource } = await selectOldResults());
    editor = await restoreDraft(panel);
    await expect(editor.getByLabel(/^(作者说明|解释候选)$/u)).toHaveValue(report.sentence);
    await checkTable(editor, [["总体", 5, 34.8], ["甲", 2, 12], ["乙", 1, 30], ["丁", 1, 70], ["分组缺失", 1, 50]], oldSource);
    await checkpoint("adopt-old-draft");
    report.firstReview = await reviewResults(editor, "register_material");
    const after = await command("materials");
    const added = after.artifacts.filter((artifact) => !before.artifacts.some((prior) => prior.id === artifact.id));
    assert.equal(added.length, 1, "review_must_register_one_results_material");
    report.artifactId = added[0].id;
    report.artifactTitle = added[0].title;
    report.firstRevision = added[0].activeRevisionId;
    await checkpoint("old-draft-adopted");
  }
  if (!report.secondRevision) {
    await checkpoint("compare-and-preview-revision");
    ({ panel, oldSource, newSource } = await selectOldResults());
    const original = await command("workflow_results_read", { runId: report.oldRun, candidateId: report.candidateId });
    const interpretation = original.blocks.find((block) => block.kind === "interpretation");
    assert.equal(interpretation.text, report.sentence);
    await panel.getByTestId("table-join-compare-actual").click();
    const comparison = panel.getByTestId("table-join-actual-comparison");
    const select = comparison.locator("label").filter({ hasText: "选择已完成的新 Run" }).locator("select");
    const option = select.locator("option").filter({ hasText: report.newRun });
    await expect(option).toHaveCount(1);
    await select.selectOption(await option.getAttribute("value"));
    await comparison.getByTestId("table-join-compare-selected").click();
    await expect(comparison.getByTestId("table-join-actual-comparison-table")).toBeVisible();
    let update = await previewReplacement(comparison);
    await screenshot("revision-preview");
    await update.getByRole("button", { name: "取消更新", exact: true }).click();
    const afterCancel = await command("workflow_results_read", { runId: report.oldRun, candidateId: report.candidateId });
    assert.deepEqual(afterCancel.blocks, original.blocks);
    assert.equal(afterCancel.draftId, original.draftId);
    assert.deepEqual(afterCancel.adopted, original.adopted);
    report.cancelPreservedDraft = true;
    update = await previewReplacement(comparison);
    await update.getByTestId("table-join-draft-replace").click();
    const editor = panel.locator("section.results-draft");
    await expect(editor.getByLabel(/^(作者说明|解释候选)$/u)).toHaveValue(report.sentence);
    await checkTable(editor, [["总体", 5, 34.8], ["甲", 1, 50], ["丙", 2, 12], ["丁", 1, 70], ["分组缺失", 1, 30]], newSource);
    const updated = await command("workflow_results_read", { runId: report.oldRun, candidateId: report.candidateId });
    const updatedInterpretation = updated.blocks.find((block) => block.kind === "interpretation");
    assert.equal(updatedInterpretation.text, interpretation.text);
    assert.deepEqual(updatedInterpretation.sourceIds, interpretation.sourceIds);
    assert.equal(updatedInterpretation.updateStatus, "review_required");
    await screenshot("revised-draft");
    await checkpoint("adopt-revision");
    report.secondReview = await reviewResults(editor, "append_revision", report.firstRevision);
    const after = await command("materials");
    const artifact = after.artifacts.find((item) => item.id === report.artifactId);
    assert.ok(artifact);
    assert.notEqual(artifact.activeRevisionId, report.firstRevision);
    report.secondRevision = artifact.activeRevisionId;
    await checkpoint("revision-adopted");
  }
  await checkpoint("reopen-both-adopted-versions");
  await shutdown();
  await launch();
  await (await projectSection(page, "材料与来源")).click();
  const article = page.locator("article").filter({ has: page.getByRole("heading", { name: report.artifactTitle, exact: true }) });
  await expect(article).toHaveCount(1);
  const firstMarkdown = await readVersion(article, "v1", report.oldOutput);
  verifyHistoricalMarkdown(firstMarkdown, report.oldRun, report.oldOutput,
    [["Overall / 总体", 5, 34.8], ["甲", 2, 12], ["乙", 1, 30], ["丁", 1, 70], ["Missing group / 缺失分组", 1, 50]], "丙");
  await screenshot("reopened-old-version");
  const secondMarkdown = await readVersion(article, "v2 · 当前", report.newOutput);
  verifyHistoricalMarkdown(secondMarkdown, report.newRun, report.newOutput,
    [["Overall / 总体", 5, 34.8], ["甲", 1, 50], ["丙", 2, 12], ["丁", 1, 70], ["Missing group / 缺失分组", 1, 30]], "乙");
  assert.ok(blockText(secondMarkdown, "作者说明 / Author interpretation").includes("需要作者复核"));
  await screenshot("reopened-new-version");
  ({ panel, oldSource, newSource } = await selectOldResults());
  const editor = await restoreDraft(panel);
  await expect(editor.getByLabel(/^(作者说明|解释候选)$/u)).toHaveValue(report.sentence);
  await checkTable(editor, [["总体", 5, 34.8], ["甲", 1, 50], ["丙", 2, 12], ["丁", 1, 70], ["分组缺失", 1, 30]], newSource);
  for (const [revision, source, expected, absent] of [
    [report.firstRevision, oldSource, [["总体", 5, 34.8], ["甲", 2, 12], ["乙", 1, 30], ["丁", 1, 70], ["分组缺失", 1, 50]], "丙"],
    [report.secondRevision, newSource, [["总体", 5, 34.8], ["甲", 1, 50], ["丙", 2, 12], ["丁", 1, 70], ["分组缺失", 1, 30]], "乙"],
  ]) {
    await editor.locator(`[data-testid="results-open-adopted"][data-results-revision="${revision}"]`).click();
    const inspected = page.getByTestId("results-inspected-version");
    await expect(inspected.getByLabel(/^(作者说明|解释候选)$/u)).toHaveValue(report.sentence);
    await checkTable(inspected, expected, source);
    await expect(inspected.getByRole("region", { name: "实际结果表", exact: true }).getByRole("rowheader", { name: absent, exact: true })).toHaveCount(0);
    await screenshot(revision === report.firstRevision ? "old-version-number-source" : "new-version-number-source");
    await inspected.getByRole("button", { name: "返回当前 Results 草稿", exact: true }).click();
  }
  assert.equal((await command("agent_list")).length, report.runCount);
  assert.deepEqual(report.rendererErrors, []);
  assert.deepEqual(report.externalRequests, []);
  report.reopenedBothVersions = true;
  report.passed = true;
  await checkpoint("complete");
} catch (error) {
  report.failure = error instanceof Error ? error.stack : String(error);
  if (page && !page.isClosed()) await screenshot("failure").catch(() => {});
  throw error;
} finally {
  try { await shutdown(); }
  finally {
    await writeFile(reportPath, JSON.stringify(report, null, 2));
    process.stdout.write(reportPath + "\n");
  }
}
