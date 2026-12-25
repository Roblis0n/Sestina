import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

assert.equal(process.platform, "win32");
const root = resolve(import.meta.dirname, "../..");
const require = createRequire(join(root, "package.json"));
const { _electron, expect } = require("@playwright/test");
const { projectSection, showTaskList, switchLanguage } =
  await import(pathToFileURL(join(root, "tests/agent-cycle/project-navigation.mjs")).href);
const desktopApp = process.env.SESTINA_W03_DESKTOP_APP
  ? resolve(process.env.SESTINA_W03_DESKTOP_APP)
  : join(root, "apps/desktop");
const fixture = join(root, "temp/sestina-w03-results-draft-c0nGH8");
const projectTitle = "合成站点配对研究";
const fixtureReport = JSON.parse(await readFile(join(fixture, "report.json"), "utf8"));
const area = await mkdtemp(join(root, "temp/sestina-w03-author-statement-"));
const project = join(area, projectTitle);
const profile = join(area, "profile");
const reportPath = join(area, "report.json");
const report = {
  project,
  originalProject: join(fixture, projectTitle),
  oldRun: fixtureReport.oldRun,
  newRun: fixtureReport.newRun,
  oldOutput: fixtureReport.oldOutput,
  newOutput: fixtureReport.newOutput,
  candidateId: fixtureReport.candidateId,
  artifactId: fixtureReport.artifactId,
  artifactTitle: fixtureReport.artifactTitle,
  desktopApp,
  parentRevision: fixtureReport.secondRevision,
  originalSentence: fixtureReport.sentence,
  revisedSentence: "两版甲组由不同观测构成。旧版甲组包含第 1、2 条观测，新版甲组包含第 4 条观测。",
  reason: "核对甲组两版的观测记录、分组与实际输出后，由作者作出判断。",
  electron: [],
  rendererErrors: [],
  screenshots: [],
  passed: false,
};
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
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
    args: [desktopApp, "--user-data-dir=" + profile, "--force-device-scale-factor=1"],
    env,
  });
  processHandle = app.process();
  report.electron.push({ pid: processHandle.pid, parentPid: process.pid, args: processHandle.spawnargs, launchedAt: new Date().toISOString() });
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  page.on("pageerror", (error) => report.rendererErrors.push(error.message));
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

async function screenshot(name) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const bytes = await app.evaluate(async ({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL() === url);
    if (!window) throw Error("capture_window_missing");
    return (await window.capturePage()).toPNG().toString("base64");
  }, page.url());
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

async function restoreDraft(panel) {
  const sources = await command("workflow_results_sources", {});
  const draft = sources.localDrafts.find((entry) => entry.runId === report.oldRun && entry.candidateId === report.candidateId);
  assert.ok(draft, "saved_local_draft_must_be_reopenable");
  await panel.getByLabel("恢复本地 Results 草稿", { exact: true }).selectOption(`${draft.runId}\u001f${draft.candidateId}`);
  await panel.getByRole("button", { name: "打开所选本地草稿", exact: true }).click();
  const editor = panel.locator("section.results-draft");
  await expect(editor.getByLabel(/^(作者说明|解释候选)$/u)).toBeVisible();
  return editor;
}

async function openComparison(panel) {
  await panel.getByTestId("table-join-compare-actual").click();
  const comparison = panel.getByTestId("table-join-actual-comparison");
  const select = comparison.locator("label").filter({ hasText: "选择已完成的新 Run" }).locator("select");
  const option = select.locator("option").filter({ hasText: report.newRun });
  await expect(option).toHaveCount(1);
  await select.selectOption(await option.getAttribute("value"));
  await comparison.getByTestId("table-join-compare-selected").click();
  await expect(comparison.getByTestId("table-join-actual-comparison-table")).toBeVisible();
  return comparison;
}

async function openGroup(comparison, group) {
  const groupKey = group === "缺失分组" ? "missing" : group;
  const row = comparison.getByTestId("table-join-actual-comparison-table").locator("tr[data-result-group]")
    .filter({ has: page.getByTestId("table-join-observations-open") })
    .filter({ hasText: group });
  await expect(row).toHaveAttribute("data-result-group", groupKey);
  await row.getByTestId("table-join-observations-open").click();
  const observations = comparison.getByTestId("table-join-observations");
  await expect(observations.getByTestId("table-join-observation-table")).toBeVisible();
  return observations;
}

async function checkSource(observations, row, button, record, cells) {
  await row.getByTestId(button).click();
  const source = observations.getByTestId("table-join-observation-source-record");
  await expect(source).toContainText(`第 ${record} 条数据记录`);
  for (const [name, value] of cells) {
    const field = source.locator("dl > div").filter({ has: page.getByText(name, { exact: true }) });
    await expect(field.locator("dd")).toHaveText(value);
  }
  await source.getByRole("button", { name: "关闭来源记录", exact: true }).click();
}

async function checkGroupA(observations) {
  await expect(observations.getByTestId("table-join-observation-counts")).toContainText("旧版计入均值 2");
  await expect(observations.getByTestId("table-join-observation-counts")).toContainText("新版计入均值 1");
  const rows = observations.locator("tr[data-observation-record]");
  await expect(rows).toHaveCount(3);
  for (const [record, key, value, oldGroup, newGroup] of [
    [1, "A", "10", "甲", "丙"],
    [2, "A", "14", "甲", "丙"],
    [4, "C", "50", "缺失分组", "甲"],
  ]) {
    const row = rows.filter({ has: page.getByRole("button", { name: `查看观测记录 ${record}`, exact: true }) });
    await expect(row).toHaveAttribute("data-observation-record", String(record));
    await expect(row.locator("td").first()).toHaveText(key);
    for (const [side, group] of [["old", oldGroup], ["next", newGroup]]) {
      const cell = row.locator(`[data-observation-side="${side}"]`);
      await expect(cell).toContainText(`组别 ${group}`);
      await expect(cell).toContainText(`分析值 ${value}`);
      await expect(cell).toContainText("计入均值");
    }
  }
}

async function checkObservationPath(comparison) {
  let observations = await openGroup(comparison, "甲");
  await checkGroupA(observations);
  const first = observations.locator('tr[data-observation-record="1"]');
  await checkSource(observations, first, "table-join-observation-source", 1, [["站点", "A"], ["数值", "10"]]);
  await checkSource(observations, first, "table-join-reference-source-old", 1, [["站点", "A"], ["分组", "甲"]]);
  await checkSource(observations, first, "table-join-reference-source-new", 2, [["站点", "A"], ["分组", "丙"]]);
  await screenshot("group-a-observations");

  observations = await openGroup(comparison, "缺失分组");
  await expect(observations.locator("tr[data-observation-record]")).toHaveCount(2);
  await expect(observations.locator('tr[data-observation-record="4"] [data-observation-side="old"]')).toContainText("组别 缺失分组");
  await expect(observations.locator('tr[data-observation-record="3"] [data-observation-side="next"]')).toContainText("组别 缺失分组");

  observations = await openGroup(comparison, "丁");
  const fifth = observations.locator('tr[data-observation-record="5"]');
  await expect(observations.locator("tr[data-observation-record]")).toHaveCount(1);
  for (const side of ["old", "next"]) {
    await expect(fifth.locator(`[data-observation-side="${side}"]`)).toContainText("组别 丁");
    await expect(fifth.locator(`[data-observation-side="${side}"]`)).toContainText("分析值 70");
  }
  await checkSource(observations, fifth, "table-join-reference-source-old", 3, [["站点", "D"], ["分组", "丁"]]);
  await checkSource(observations, fifth, "table-join-reference-source-new", 1, [["站点", "D"], ["分组", "丁"]]);
  await comparison.getByRole("button", { name: "关闭比较", exact: true }).click();
}

async function reviseAuthorStatement(panel, baseline) {
  let editor = panel.locator("section.results-draft");
  const launchReview = editor.getByTestId("table-join-author-review-open");
  await launchReview.click();
  let review = editor.getByTestId("table-join-author-review");
  await expect(review).toContainText(report.originalSentence);
  await expect(review).toContainText(report.oldRun);
  await expect(review).toContainText(report.newRun);
  await review.getByTestId("table-join-author-review-cancel").click();
  const afterCancel = await command("workflow_results_read", { runId: report.oldRun, candidateId: report.candidateId });
  assert.deepEqual(afterCancel.blocks, baseline.blocks);
  assert.deepEqual(afterCancel.adopted, baseline.adopted);
  assert.equal(afterCancel.draftId, baseline.draftId);

  await launchReview.click();
  review = editor.getByTestId("table-join-author-review");
  await review.getByTestId("table-join-author-review-old-source").selectOption(baseline.comparison.oldSource.sourceId);
  await review.getByTestId("table-join-author-review-new-source").selectOption(baseline.comparison.newSource.sourceId);
  await review.getByTestId("table-join-author-review-compare").click();
  await review.getByTestId("table-join-author-review-group").selectOption({ label: "甲" });
  await review.getByTestId("table-join-author-review-observations").click();
  await checkGroupA(review.getByTestId("table-join-observations"));
  await screenshot("v2-author-review-observations");
  await review.getByTestId("table-join-author-decision-comparison").check();
  await review.getByTestId("table-join-author-review-text").fill(report.revisedSentence);
  await review.getByTestId("table-join-author-review-reason").fill(report.reason);
  await review.locator("fieldset").last().evaluate(element => element.scrollIntoView({ block: "center" }));
  await screenshot("author-review-choice");
  await review.getByTestId("table-join-author-review-preview").click();
  const preview = review.getByTestId("table-join-author-review-preview-result");
  await expect(preview).toContainText(report.originalSentence);
  await expect(preview).toContainText(report.revisedSentence);
  await expect(preview).toContainText(report.oldRun);
  await expect(preview).toContainText(report.newRun);
  await expect(preview).toContainText("甲");
  await preview.getByRole("heading", { name: "说明修订预览", exact: true }).evaluate(element => element.scrollIntoView({ block: "start" }));
  await screenshot("author-review-preview");
  await review.getByTestId("table-join-author-review-save").scrollIntoViewIfNeeded();
  await screenshot("author-review-confirmation");
  await review.getByTestId("table-join-author-review-save").click();
  try {
    await expect.poll(async () => (await command("workflow_results_read", { runId: report.oldRun, candidateId: report.candidateId })).draftId, { timeout: 30000 })
      .not.toBe(baseline.draftId);
  } catch (error) {
    report.alerts = await page.locator('[role="alert"]').allInnerTexts();
    report.authorReviewText = await review.allInnerTexts();
    if (await review.isVisible()) {
      await review.scrollIntoViewIfNeeded();
      await screenshot("author-review-failure");
    }
    throw error;
  }
  const candidate = await command("workflow_results_read", { runId: report.oldRun, candidateId: report.candidateId });
  assert.equal(candidate.blocks.find((block) => block.kind === "interpretation").text, report.revisedSentence);
  assert.deepEqual(candidate.comparisonTarget, { artifactId: report.artifactId, revisionId: report.parentRevision });
  editor = panel.locator("section.results-draft");
  await expect(editor.getByLabel(/^(作者说明|解释候选)$/u)).toHaveValue(report.revisedSentence);
  return editor;
}

async function reviewResults(editor) {
  await editor.getByLabel("Results 采纳理由", { exact: true }).fill("根据两次实际输出和分组观测复核作者说明。");
  await editor.getByRole("button", { name: "将 Results 送入正式审议", exact: true }).click();
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const review = (await command("read", reviewId)).review;
  const effect = review.effectDraft?.payload ?? review.effectDraft;
  assert.equal(review.status, "manifest_confirmed");
  assert.equal(effect.kind, "append_revision");
  assert.equal(effect.expectedCurrentRevision, report.parentRevision);
  const waiting = app.waitForEvent("window", { timeout: 30000 });
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const modal = await waiting;
  await modal.waitForURL(/trusted-preview\.html$/u);
  await expect(modal.locator("pre")).toContainText("append_revision");
  await modal.locator("#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  return reviewId;
}

function blockText(markdown, heading) {
  const start = markdown.indexOf(`## ${heading}`);
  assert.ok(start >= 0, `missing_markdown_section_${heading}`);
  const end = markdown.indexOf("\n## ", start + 3);
  return markdown.slice(start, end < 0 ? undefined : end);
}

async function readVersion(article, buttonName, outputDigest) {
  await article.getByRole("button", { name: buttonName, exact: true }).click();
  const reader = page.getByRole("region", { name: "材料阅读区", exact: true });
  const content = reader.locator("pre.material-text").first();
  await expect(content).toContainText(outputDigest);
  return content.innerText();
}

async function checkTable(editor, source) {
  const table = editor.getByRole("region", { name: "实际结果表", exact: true }).getByRole("table");
  for (const [group, n, mean] of [["总体", 5, 34.8], ["甲", 1, 50], ["丙", 2, 12], ["丁", 1, 70], ["分组缺失", 1, 30]]) {
    const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: group, exact: true }) });
    await expect(row.getByRole("cell")).toHaveText([String(n), String(mean)]);
  }
  const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "甲", exact: true }) });
  await row.getByRole("cell").last().getByRole("button").click();
  const evidence = editor.getByText("所选数字的实际结果依据", { exact: true }).locator("xpath=ancestor::details[1]");
  await expect(evidence).toContainText(source.ref.runId);
  await expect(evidence).toContainText(source.ref.output.digest);
}

async function verifyReopenedVersions() {
  await shutdown();
  await launch();
  await (await projectSection(page, "材料与来源")).click();
  const article = page.locator("article").filter({ has: page.getByRole("heading", { name: report.artifactTitle, exact: true }) });
  await expect(article).toHaveCount(1);
  const previous = await readVersion(article, "v2", report.newOutput);
  const previousTable = blockText(previous, "结果表 / Results table");
  const previousExplanation = blockText(previous, "作者说明 / Author interpretation");
  assert.ok(previousTable.includes(report.newRun));
  assert.ok(previousExplanation.includes(report.originalSentence));
  assert.ok(previousExplanation.includes(report.oldRun));
  assert.ok(previousExplanation.includes(report.oldOutput));
  assert.ok(previousExplanation.includes("需要作者复核"));
  await screenshot("reopened-v2");
  const current = await readVersion(article, "v3 · 当前", report.newOutput);
  const currentTable = blockText(current, "结果表 / Results table");
  const currentExplanation = blockText(current, "作者说明 / Author interpretation");
  assert.ok(currentTable.includes(report.newRun));
  assert.ok(currentExplanation.includes(report.revisedSentence));
  for (const expected of [report.oldRun, report.newRun, report.oldOutput, report.newOutput, "两版比较 / Comparison · 甲", "作者判断", report.reason]) {
    assert.ok(currentExplanation.includes(expected), `missing_v3_explanation_${expected}`);
  }
  await screenshot("reopened-v3");

  const { panel, oldSource, newSource } = await selectOldResults();
  const editor = await restoreDraft(panel);
  const target = revisionId => ({ artifactId: report.artifactId, revisionId });
  const previousView = await command("workflow_results_read", { runId: report.oldRun, candidateId: report.candidateId, target: target(report.parentRevision) });
  const currentView = await command("workflow_results_read", { runId: report.oldRun, candidateId: report.candidateId, target: target(report.thirdRevision) });
  const previousBlock = previousView.blocks.find((block) => block.kind === "interpretation");
  const currentBlock = currentView.blocks.find((block) => block.kind === "interpretation");
  assert.equal(previousBlock.text, report.originalSentence);
  assert.equal(previousBlock.updateStatus, "review_required");
  assert.deepEqual(previousBlock.sourceIds, [oldSource.sourceId]);
  assert.ok(!previousView.authorStatementReview);
  assert.equal(currentBlock.text, report.revisedSentence);
  assert.deepEqual(new Set(currentBlock.sourceIds), new Set([oldSource.sourceId, newSource.sourceId]));
  assert.equal(currentBlock.bindingStatus, "unverified");
  assert.deepEqual(currentView.authorStatementReview.target, target(report.parentRevision));
  assert.deepEqual(currentView.authorStatementReview.decision, { kind: "comparison", group: { kind: "group", group: "甲" } });
  assert.equal(currentView.authorStatementReview.reason, report.reason);
  assert.deepEqual(currentView.comparison.oldSource.ref, oldSource.ref);
  assert.deepEqual(currentView.comparison.newSource.ref, newSource.ref);
  for (const view of [previousView, currentView]) {
    assert.deepEqual(view.blocks.find((block) => block.kind === "table").sourceIds, [newSource.sourceId]);
  }
  for (const [revision, sentence] of [[report.parentRevision, report.originalSentence], [report.thirdRevision, report.revisedSentence]]) {
    await editor.locator(`[data-testid="results-open-adopted"][data-results-revision="${revision}"]`).click();
    const inspected = page.getByTestId("results-inspected-version");
    await expect(inspected.getByLabel(/^(作者说明|解释候选)$/u)).toHaveValue(sentence);
    if (revision === report.parentRevision) {
      await expect(inspected.locator('[data-result-block="descriptive-interpretation"]')).toContainText("需要作者复核");
      const sources = inspected.getByTestId("table-join-author-sources");
      await expect(sources).toContainText(report.oldRun);
      await expect(sources).toContainText(report.oldOutput);
    }
    else {
      const basis = inspected.getByTestId("table-join-author-review-basis");
      for (const expected of ["所选组 甲", "作者判断", report.reason]) {
        await expect(basis).toContainText(expected);
      }
      const sources = inspected.getByTestId("table-join-author-sources");
      for (const expected of [report.oldRun, report.newRun, report.oldOutput, report.newOutput]) await expect(sources).toContainText(expected);
    }
    await checkTable(inspected, newSource);
    await inspected.getByRole("button", { name: "返回当前 Results 草稿", exact: true }).click();
  }
  assert.equal((await command("agent_list")).length, 2);
}

await cp(join(fixture, projectTitle), project, { recursive: true });

try {
  await checkpoint("launch-v2-copy");
  await launch();
  const beforeMaterials = await command("materials");
  const original = beforeMaterials.artifacts.find((item) => item.id === report.artifactId);
  assert.ok(original);
  assert.equal(original.activeRevisionId, report.parentRevision);
  assert.equal((await command("agent_list")).length, 2);
  const { panel } = await selectOldResults();
  await restoreDraft(panel);
  const baseline = await command("workflow_results_read", { runId: report.oldRun, candidateId: report.candidateId });
  const interpretation = baseline.blocks.find((block) => block.kind === "interpretation");
  assert.equal(interpretation.text, report.originalSentence);
  assert.equal(interpretation.updateStatus, "review_required");
  await checkpoint("v2-copy-verified");
  const comparison = await openComparison(panel);
  await checkObservationPath(comparison);
  const afterViewing = await command("workflow_results_read", { runId: report.oldRun, candidateId: report.candidateId });
  assert.deepEqual(afterViewing.blocks, baseline.blocks);
  assert.deepEqual(afterViewing.adopted, baseline.adopted);
  assert.equal((await command("agent_list")).length, 2);
  await checkpoint("comparison-observations-verified");
  const editor = await reviseAuthorStatement(panel, baseline);
  await checkpoint("author-review-candidate-created");
  report.thirdReview = await reviewResults(editor);
  const afterReview = await command("materials");
  const updated = afterReview.artifacts.find((item) => item.id === report.artifactId);
  assert.ok(updated);
  assert.notEqual(updated.activeRevisionId, report.parentRevision);
  report.thirdRevision = updated.activeRevisionId;
  await checkpoint("author-review-adopted-v3");
  await verifyReopenedVersions();
  assert.deepEqual(report.rendererErrors, []);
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
