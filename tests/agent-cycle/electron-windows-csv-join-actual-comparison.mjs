import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

assert.equal(process.platform, "win32");
const root = resolve(process.env.SESTINA_W03_WORKTREE ?? join(import.meta.dirname, "../.."));
const require = createRequire(join(root, "package.json"));
const { _electron, expect } = require("@playwright/test");
const { ensureMaterialMode, ensureTaskWorkflow, projectSection, showTaskList, switchLanguage } =
  await import(pathToFileURL(join(root, "tests/agent-cycle/project-navigation.mjs")).href);

// Exercise the built Windows app. Only the file chooser is stubbed to point to
// synthetic paths. Material Review, Run authorization and fixed statistics use production paths.
const resumeFrom = process.env.SESTINA_W03_ACCEPTANCE_RESUME;
const area = resumeFrom ? resolve(resumeFrom) :
  await mkdtemp(join(resolve(process.env.SESTINA_W03_ACCEPTANCE_ROOT ?? tmpdir()), "sestina-w03-actual-comparison-"));
const desktop = resolve(process.env.SESTINA_W03_DESKTOP_PATH ?? join(root, "apps/desktop"));
const projectTitle = "合成站点配对研究";
const project = join(area, projectTitle);
const profile = join(area, "profile");
const reportFile = join(area, "report.json");
const observationCsv = "站点,数值\nA,10\nA,14\nB,30\nC,50\nD,70\n";
const referenceCsv = "站点,分组\nA,甲\nB,乙\nD,丁\n";
const newerReferenceCsv = "站点,分组\nD,丁\nA,丙\nC,甲\n";
const outputColumn = "研究分组";
const oldGoal = "旧对照表描述统计";
const counts = { observationRows: 5, referenceRows: 3, matchedRows: 4, unmatchedRows: 1, emptyKeyRows: 0, unusedReferenceRows: 0 };
const groups = [["甲", 2, 12], ["乙", 1, 30], ["丁", 1, 70], [null, 1, 50]];
const report = resumeFrom ? JSON.parse(await readFile(reportFile, "utf8")) :
  { passed: false, project, screenshots: [], electron: [], externalRendererRequests: [] };
if (resumeFrom) {
  assert.equal(report.project, project);
  assert.ok(report.originalResult?.ref && report.newResult?.ref);
  if (report.failure) report.previousFailure = report.failure;
  delete report.failure;
  report.passed = false;
}
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
let app, launchedProcess, page, observation, reference, derived, resultSource;

async function checkpoint(stage) {
  report.stage = stage;
  await writeFile(reportFile, JSON.stringify(report, null, 2));
  process.stdout.write(stage + "\n");
}

async function read(action, input) {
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
    args: [desktop, "--user-data-dir=" + profile, "--force-device-scale-factor=1"],
    env,
  });
  const processHandle = app.process();
  launchedProcess = processHandle;
  report.electron.push({ pid: processHandle.pid, parentPid: process.pid, args: processHandle.spawnargs, launchedAt: new Date().toISOString() });
  processHandle.stderr?.on("data", (chunk) => {
    report.lastElectronStderr = (String(report.lastElectronStderr ?? "") + chunk).slice(-12000);
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  page.on("pageerror", (error) => { (report.rendererErrors ??= []).push(error.message); });
  page.on("request", (request) => {
    if (/^https?:/u.test(request.url())) report.externalRendererRequests.push(request.url());
  });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await switchLanguage(page, "zh-CN");
}

async function shutdown() {
  if (!app) return;
  const current = app;
  const processHandle = launchedProcess;
  const identity = processHandle ? report.electron.at(-1) : undefined;
  app = undefined;
  launchedProcess = undefined;

  const hasExited = () =>
    processHandle && (processHandle.exitCode !== null || processHandle.signalCode !== null);

  try {
    if (identity && !hasExited()) {
      identity.metrics = await current.evaluate(({ app: electron }) =>
        electron.getAppMetrics().map(({ pid, type, creationTime }) => ({ pid, type, creationTime })),
      ).catch(() => []);
    }
    if (!hasExited()) {
      try {
        const window = page;
        const closing = current.close();
        if (window && !window.isClosed()) {
          const leave = window.getByRole("button", { name: "放弃修改并离开", exact: true });
          await Promise.race([closing, leave.click({ timeout: 10000 }).catch(error => {
            if (!window.isClosed()) throw error;
          })]);
        }
        await closing;
      }
      catch (error) { if (!hasExited()) throw error; }
    }
  } finally {
    if (identity) {
      identity.exitCode = processHandle.exitCode;
      identity.signal = processHandle.signalCode;
    }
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

async function trusted(trigger, expected, name) {
  const waiting = app.waitForEvent("window", { timeout: 30000 });
  await trigger();
  const modal = await waiting;
  await modal.waitForURL(/trusted-preview\.html$/u);
  for (const text of expected) await expect(modal.locator("pre")).toContainText(text);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  if (name) await screenshot(name, modal);
  await modal.locator("#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
}

async function selectProject(create) {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  if (create) {
    await page.getByText("在此文件夹创建项目", { exact: true }).click();
    await page.getByLabel("项目名称", { exact: true }).fill(projectTitle);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建项目", exact: true }).click();
  } else {
    await page.getByRole("button", { name: "打开项目", exact: true }).click();
  }
  await expect(await projectSection(page, "研究任务")).toBeVisible({ timeout: 60000 });
}

async function navigate(name) {
  await (await projectSection(page, name)).click();
  const abandon = page.getByRole("button", { name: /^(舍弃修改并离开|放弃修改并离开)$/u });
  if (await abandon.isVisible()) await abandon.click();
}

async function adoptReview(expected, name) {
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  assert.equal((await read("read", reviewId)).review.status, "manifest_confirmed");
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), expected, name);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  return reviewId;
}

async function addMaterial(name, csv, target) {
  const path = join(area, name);
  await writeFile(path, csv, "utf8");
  await navigate("材料与来源");
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, path);
  await ensureMaterialMode(page, "file");
  await page.getByRole("button", { name: "选择本地文件", exact: true }).click();
  if (target) await page.getByRole("combobox", { name: /^采纳方式/u }).selectOption(target);
  const candidate = page.locator(".kernel-review-list li").filter({ has: page.getByText(name, { exact: true }) });
  await candidate.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await adoptReview(target ? ["append_revision", name] : [name]);
  const artifact = (await read("materials")).artifacts.find((item) => target ? item.id === target : item.title === name);
  assert.ok(artifact);
  return { artifactId: artifact.id, revisionId: artifact.activeRevisionId };
}

async function analysisForm() {
  await navigate("研究任务");
  await ensureTaskWorkflow(page, "research");
  const form = page.locator("#research-workflow-inputs");
  if ((await form.getAttribute("open")) === null) await form.locator(":scope > summary").click();
  await form.getByLabel("工作流", { exact: true }).selectOption("analysis");
  return form;
}

async function joinPreview(referenceRevision) {
  const panel = (await analysisForm()).getByTestId("analysis-table-join");
  if ((await panel.getAttribute("open")) === null) await panel.locator(":scope > summary").click();
  await panel.getByTestId("analysis-table-join-observation").selectOption(observation.revisionId);
  await panel.getByTestId("analysis-table-join-reference").selectOption(referenceRevision);
  await panel.getByTestId("analysis-table-join-observation-key").selectOption("站点");
  await panel.getByTestId("analysis-table-join-reference-key").selectOption("站点");
  await panel.getByTestId("analysis-table-join-reference-column-0").selectOption("分组");
  await panel.getByTestId("analysis-table-join-output-column-0").fill(outputColumn);
  await panel.getByTestId("analysis-table-join-preview").click();
  return panel;
}

async function verifyJoin(target) {
  const summary = target.getByTestId("analysis-table-join-counts");
  for (const [key, count] of Object.entries(counts)) {
    await expect(summary.locator('dd[data-join-count="' + key + '"]')).toHaveText(String(count));
  }
  const records = target.getByTestId("analysis-table-join-rows");
  const row = (number) => records.locator('[data-join-observation-record="' + number + '"]');
  await expect(records.locator("[data-join-observation-record]")).toHaveCount(5);
  for (const [number, group] of [[1, "甲"], [2, "甲"], [3, "乙"], [5, "丁"]]) await expect(row(number)).toContainText(group);
  await expect(row(4)).toContainText("C");
  assert.equal(await row(4).getAttribute("data-join-status"), "unmatched");
  return records;
}

async function selectRun(goal) {
  await navigate("研究任务");
  await showTaskList(page);
  await page.locator(".task-browser__list > ul > li > button").filter({ hasText: goal }).click();
  await expect(page.getByRole("heading", { name: goal, exact: true })).toBeVisible();
}

async function runAnalysis() {
  const form = await analysisForm();
  await form.getByLabel("研究目的（可选）", { exact: true }).fill(oldGoal);
  await form.getByLabel("输入数据版本", { exact: true }).selectOption(derived.revisionId);
  await form.getByLabel("分析方法", { exact: true }).selectOption("descriptive-statistics");
  await form.getByLabel("数据格式", { exact: true }).selectOption("csv");
  await form.getByTestId("analysis-preview-source").click();
  await form.getByLabel("数值变量", { exact: true }).selectOption("数值");
  await form.getByLabel("分组变量（可选）", { exact: true }).selectOption(outputColumn);
  await form.getByLabel("主体标识（可选）", { exact: true }).selectOption("站点");
  await form.getByLabel("数值变量含义", { exact: true }).fill("观测值");
  await form.getByLabel("数值单位", { exact: true }).fill("分");
  await form.getByLabel("观察单位", { exact: true }).fill("观测记录");
  await form.getByLabel("样本单位", { exact: true }).fill("站点");
  await form.getByLabel("数值 缺失标记", { exact: true }).fill("NA");
  await form.getByLabel("研究分组 缺失标记", { exact: true }).fill("未知");
  await form.getByLabel("重复记录处理", { exact: true }).selectOption("keep_all");
  await form.getByTestId("analysis-preview-preparation").click();
  await form.getByLabel("执行方式", { exact: true }).selectOption("trusted_statistics");
  await form.getByTestId("analysis-confirm-preparation").locator("input").check();
  await form.getByTestId("analysis-create-run").click();
  await expect.poll(async () => (await read("agent_list")).some((candidate) => candidate.goal === oldGoal)).toBe(true);
  const run = (await read("agent_list")).find((candidate) => candidate.goal === oldGoal);
  await selectRun(oldGoal);
  const preview = await read("agent_preview", { runId: run.id });
  assert.equal(preview.provider, null);
  assert.equal(preview.analysisPlan.backend, "trusted_statistics");
  assert.equal(preview.analysisPlan.method.id, "descriptive-statistics");
  assert.equal(preview.analysisPlan.method.version, "2.0.0");
  await trusted(
    () => page.getByRole("button", { name: "批准任务范围", exact: true }).click(),
    ["trusted_statistics"],
    "analysis-approval",
  );
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect.poll(async () => {
    const { run: current } = await read("agent_read", { runId: run.id });
    report.runStatus = current.status;
    if (["failed", "cancelled", "paused", "uncertain"].includes(current.status)) {
      throw Error(JSON.stringify({ status: current.status, lastError: current.lastError }));
    }
    return current.status;
  }, { timeout: 120000, intervals: [500, 1000, 2000] }).toBe("completed");
  const source = (await read("workflow_results_sources", {})).sources.find((item) => item.ref.runId === run.id);
  assert.ok(source);
  assert.equal(source.ref.input.artifactId, derived.artifactId);
  assert.equal(source.ref.input.revisionId, derived.revisionId);
  assert.equal(source.statistics.inputRows, 5);
  assert.equal(source.statistics.uniqueRows, 5);
  assert.equal(source.statistics.groups.length, groups.length);
  for (const [group, count, mean] of groups) {
    const actual = source.statistics.groups.find((entry) => entry.group === group);
    assert.equal(actual?.nonmissingRows, count);
    assert.equal(actual?.mean, mean);
  }
  return source;
}

async function openProvenance(source, expectedVersions, expectedGroups, goal) {
  await selectRun(goal);
  await page.getByRole("button", { name: "用实际输出写 Results", exact: true }).click();
  const results = page.locator(".results-workflow:visible");
  await expect(results.getByLabel("选择分析作业和输出", { exact: true })).toHaveValue(source.sourceId);
  const provenance = results.getByTestId("results-table-join");
  const openTable = provenance.getByTestId("results-open-table-join");
  if (await openTable.isVisible()) await openTable.click();
  for (const { revisionId } of expectedVersions) await expect(provenance).toContainText(revisionId);
  for (const [group, count, mean] of expectedGroups) {
    const row = results.getByTestId("results-table-join-groups").getByRole("row").filter({
      has: page.getByRole("rowheader", { name: group ?? "分组缺失", exact: true }),
    });
    await expect(row.getByRole("cell")).toHaveText([String(count), String(mean)]);
  }
  return provenance;
}

async function chooseNewTable(newDerived) {
  const provenance = page.getByTestId("results-table-join");
  await provenance.getByTestId("table-join-reuse-analysis").click();
  const chooser = provenance.getByTestId("table-join-reuse-choices");
  await expect(chooser).toBeVisible();
  const select = chooser.locator("label").filter({ hasText: "已采纳的对应派生表" }).locator("select");
  await select.selectOption(newDerived.revisionId);
  await chooser.getByTestId("table-join-prepare-new-analysis").click();
  const preparation = page.getByTestId("table-join-analysis-preparation");
  await expect(preparation).toBeVisible();
  return preparation;
}

async function assertOriginalMethod(preparation, newDerived) {
  await expect(preparation.getByLabel("输入数据版本", { exact: true })).toHaveValue(newDerived.revisionId);
  await expect(preparation.getByLabel("数值变量", { exact: true })).toHaveValue("数值");
  await expect(preparation.getByLabel("分组变量（可选）", { exact: true })).toHaveValue("研究分组");
  await expect(preparation.getByLabel("主体标识（可选）", { exact: true })).toHaveValue("站点");
  await expect(preparation.getByLabel("重复记录处理", { exact: true })).toHaveValue("keep_all");
  await expect(preparation.getByLabel("数值变量含义", { exact: true })).toHaveValue("观测值");
  await expect(preparation.getByLabel("数值单位", { exact: true })).toHaveValue("分");
  await expect(preparation.getByLabel("观察单位", { exact: true })).toHaveValue("观测记录");
  await expect(preparation.getByLabel("样本单位", { exact: true })).toHaveValue("站点");
  await expect(preparation.getByLabel("数值 缺失标记", { exact: true })).toHaveValue("NA");
  await expect(preparation.getByLabel("研究分组 缺失标记", { exact: true })).toHaveValue("未知");
  await expect(preparation.getByLabel("执行方式", { exact: true })).toHaveValue("trusted_statistics");
  await expect(preparation.getByTestId("analysis-confirm-preparation").locator("input")).not.toBeChecked();
}

async function assertActualComparison(oldSource, newSource, newReference) {
  const results = page.locator(".results-workflow:visible");
  await expect(results.getByLabel("选择分析作业和输出", { exact: true })).toHaveValue(oldSource.sourceId);
  await results.getByTestId("table-join-compare-actual").click();
  const comparison = results.getByTestId("table-join-actual-comparison");
  const select = comparison.locator("label").filter({ hasText: "选择已完成的新 Run" }).locator("select");
  const option = select.locator("option").filter({ hasText: newSource.ref.runId });
  await expect(option).toHaveCount(1);
  await expect(option).toContainText("第 2 版");
  await expect(select).toHaveValue("");
  const choiceKey = await option.getAttribute("value");
  assert.ok(choiceKey);
  await select.selectOption(choiceKey);
  await comparison.getByTestId("table-join-compare-selected").click();
  await expect(select).toHaveValue(choiceKey);
  const table = comparison.getByTestId("table-join-actual-comparison-table");
  await expect(table).toBeVisible();
  const cell = (group, side, name) =>
    table.locator('[data-result-group="' + group + '"] [data-comparison-side="' + side + '"] [data-comparison-metric="' + name + '"]');
  for (const [group, side, name, value] of [
    ["overall", "old", "n", "5"], ["overall", "old", "mean", "34.8"],
    ["overall", "new", "n", "5"], ["overall", "new", "mean", "34.8"],
    ["甲", "old", "n", "2"], ["甲", "old", "mean", "12"],
    ["甲", "new", "n", "1"], ["甲", "new", "mean", "50"],
    ["甲", "delta", "mean", "+38"],
    ["missing", "old", "mean", "50"], ["missing", "new", "mean", "30"],
    ["missing", "delta", "mean", "−20"],
    ["乙", "old", "n", "1"], ["乙", "old", "mean", "30"],
    ["丙", "new", "n", "2"], ["丙", "new", "mean", "12"],
  ]) await expect(cell(group, side, name)).toHaveText(value);
  await expect(table.locator('[data-result-group="乙"]')).toContainText("消失");
  await expect(table.locator('[data-result-group="丙"]')).toContainText("新增");
  await expect(table.locator('[data-result-group="乙"] [data-comparison-side="new"]')).toContainText("不存在");
  await expect(table.locator('[data-result-group="丙"] [data-comparison-side="old"]')).toContainText("不存在");
  await table.scrollIntoViewIfNeeded();
  await screenshot("actual-results-comparison");
  await comparison.getByRole("button", { name: "关闭比较", exact: true }).click();
  await results.getByTestId("table-join-compare-actual").click();
  const reopened = results.getByTestId("table-join-actual-comparison");
  await expect(reopened.locator("label").filter({ hasText: "选择已完成的新 Run" }).locator("select")).toHaveValue(choiceKey);
  await expect(reopened.getByTestId("table-join-actual-comparison-table")).toHaveCount(0);
  await reopened.getByTestId("table-join-compare-selected").click();
  await expect(cell("甲", "delta", "mean")).toHaveText("+38");
  report.comparison = { oldRun: oldSource.ref.runId, newRun: newSource.ref.runId, newReference };
}

async function runFixture() {
  await checkpoint("launch");
  await launch();
  await selectProject(true);
  await checkpoint("intake");
  observation = await addMaterial("观测表.csv", observationCsv);
  reference = await addMaterial("对照表.csv", referenceCsv);
  report.sources = { observation, reference };

  await checkpoint("original-derived-table");
  const panel = await joinPreview(reference.revisionId);
  await verifyJoin(panel);
  const before = await read("materials");
  await panel.getByTestId("analysis-table-join-save").click();
  const review = panel.getByTestId("analysis-table-join-review");
  await expect(review).toBeEnabled();
  const pending = (await read("materials")).candidates.filter(item => !before.candidates.some(({ id }) => id === item.id));
  assert.equal(pending.length, 1);
  await review.click();
  await adoptReview([pending[0].material.name], "original-table-adoption");
  const adopted = (await read("materials")).artifacts.filter(item => !before.artifacts.some(({ id }) => id === item.id));
  assert.equal(adopted.length, 1);
  derived = { artifactId: adopted[0].id, revisionId: adopted[0].activeRevisionId };
  report.oldDerived = derived;

  await checkpoint("original-trusted-statistics");
  resultSource = await runAnalysis();
  assert.equal(resultSource.statistics.nonmissingRows, 5);
  assert.equal(resultSource.statistics.mean, 34.8);
  report.originalResult = { ref: resultSource.ref, method: resultSource.method, statistics: resultSource.statistics };

  await checkpoint("adopt-new-reference");
  const newReference = await addMaterial("新版对照表.csv", newerReferenceCsv, reference.artifactId);
  assert.equal(newReference.artifactId, reference.artifactId);
  assert.notEqual(newReference.revisionId, reference.revisionId);
  report.newReference = newReference;

  await checkpoint("preview-and-adopt-new-derived-table");
  let provenance = await openProvenance(resultSource, [derived, observation, reference], groups, oldGoal);
  await provenance.getByRole("button", { name: "预览新版对照表的影响", exact: true }).click();
  const impact = provenance.getByTestId("table-join-reference-impact");
  await impact.locator("label").filter({ hasText: "较新对照表版本" }).locator("select").selectOption(newReference.revisionId);
  await impact.getByRole("button", { name: "预览变化", exact: true }).click();
  const impactCounts = impact.getByTestId("table-join-impact-counts");
  for (const [key, value] of Object.entries({ observationRows: 5, gained: 1, lost: 1, changed: 2, unchanged: 1 })) {
    await expect(impactCounts.locator('[data-impact-count="' + key + '"]')).toHaveText(String(value));
  }
  const priorMaterials = await read("materials");
  const priorRuns = await read("agent_list");
  await impact.getByRole("button", { name: "按此版本生成", exact: true }).click();
  await expect(impact.getByRole("button", { name: "准备采纳审议", exact: true })).toBeVisible();
  const generated = (await read("materials")).candidates.filter(item => !priorMaterials.candidates.some(({ id }) => id === item.id));
  assert.equal(generated.length, 1);
  assert.deepEqual(await read("agent_list"), priorRuns);
  await impact.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await adoptReview([generated[0].material.name], "new-table-adoption");
  const newArtifacts = (await read("materials")).artifacts.filter(item => !priorMaterials.artifacts.some(({ id }) => id === item.id));
  assert.equal(newArtifacts.length, 1);
  const newDerived = { artifactId: newArtifacts[0].id, revisionId: newArtifacts[0].activeRevisionId };
  report.newDerived = newDerived;

  await checkpoint("reopen-and-prepare-from-old-results");
  await shutdown();
  await launch();
  await selectProject(false);
  provenance = await openProvenance(resultSource, [derived, observation, reference], groups, oldGoal);
  await provenance.getByTestId("table-join-reuse-analysis").click();
  const chooser = provenance.getByTestId("table-join-reuse-choices");
  await expect(chooser).toBeVisible();
  await chooser.getByTestId("table-join-reuse-cancel").click();
  await expect(page.locator(".results-workflow:visible").getByLabel("选择分析作业和输出", { exact: true })).toHaveValue(resultSource.sourceId);
  let preparation = await chooseNewTable(newDerived);
  await assertOriginalMethod(preparation, newDerived);
  await preparation.getByTestId("table-join-return-results").click();
  await expect(page.locator(".results-workflow:visible").getByLabel("选择分析作业和输出", { exact: true })).toHaveValue(resultSource.sourceId);
  preparation = await chooseNewTable(newDerived);
  await assertOriginalMethod(preparation, newDerived);
  await preparation.getByLabel("研究目的（可选）", { exact: true }).fill("新版对照表描述统计");
  await preparation.getByTestId("analysis-confirm-preparation").locator("input").check();
  const oldRunIds = new Set((await read("agent_list")).map(run => run.id));
  await preparation.getByTestId("analysis-create-run").click();
  await expect.poll(async () => (await read("agent_list")).filter(run => !oldRunIds.has(run.id)).length).toBe(1);
  const newRun = (await read("agent_list")).find(run => !oldRunIds.has(run.id));
  assert.ok(newRun);
  const preview = await read("agent_preview", { runId: newRun.id });
  assert.equal(preview.provider, null);
  assert.equal(preview.analysisPlan.backend, "trusted_statistics");
  assert.equal(preview.analysisPlan.method.id, "descriptive-statistics");
  assert.equal(preview.analysisPlan.method.version, "2.0.0");
  await trusted(() => page.getByRole("button", { name: "批准任务范围", exact: true }).click(), ["trusted_statistics"], "new-run-approval");
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect.poll(async () => {
    const { run } = await read("agent_read", { runId: newRun.id });
    if (["failed", "cancelled", "paused", "uncertain"].includes(run.status)) throw Error(JSON.stringify({ status: run.status, lastError: run.lastError }));
    return run.status;
  }, { timeout: 120000, intervals: [500, 1000, 2000] }).toBe("completed");
  const newSource = (await read("workflow_results_sources", {})).sources.find(item => item.ref.runId === newRun.id);
  assert.ok(newSource);
  assert.deepEqual(newSource.method, resultSource.method);
  assert.deepEqual(newSource.dataDictionary, resultSource.dataDictionary);
  assert.equal(newSource.ref.input.artifactId, newDerived.artifactId);
  assert.equal(newSource.ref.input.revisionId, newDerived.revisionId);
  assert.equal(newSource.statistics.nonmissingRows, 5);
  assert.equal(newSource.statistics.mean, 34.8);
  report.newResult = { ref: newSource.ref, method: newSource.method, statistics: newSource.statistics };
  return { newDerived, newReference, newSource };
}

async function reopenFixture() {
  await launch();
  await selectProject(false);
  ({ observation, reference } = report.sources);
  derived = report.oldDerived;
  const { sources } = await read("workflow_results_sources", {});
  resultSource = sources.find(source => source.ref.runId === report.originalResult.ref.runId);
  const newSource = sources.find(source => source.ref.runId === report.newResult.ref.runId);
  assert.deepEqual(resultSource?.ref, report.originalResult.ref);
  assert.deepEqual(newSource?.ref, report.newResult.ref);
  return { newDerived: report.newDerived, newReference: report.newReference, newSource };
}

if (!resumeFrom) await mkdir(project, { recursive: true });
try {
  const { newDerived, newReference, newSource } = resumeFrom ? await reopenFixture() : await runFixture();
  await checkpoint("compare-actual-results");
  await openProvenance(resultSource, [derived, observation, reference], groups, oldGoal);
  await assertActualComparison(resultSource, newSource, newReference);

  await checkpoint("reopen-both-sources");
  await shutdown();
  await launch();
  await selectProject(false);
  await openProvenance(resultSource, [derived, observation, reference], groups, oldGoal);
  await openProvenance(newSource, [newDerived, observation, newReference], [["甲", 1, 50], ["丙", 2, 12], ["丁", 1, 70], [null, 1, 30]], "新版对照表描述统计");
  report.reopenedBothSources = true;
  assert.deepEqual(report.externalRendererRequests, []);
  assert.deepEqual(report.rendererErrors ?? [], []);
  report.passed = true;
  await checkpoint("complete");
} catch (error) {
  report.failure = error instanceof Error ? error.stack : String(error);
  await writeFile(reportFile, JSON.stringify(report, null, 2));
  if (page && !page.isClosed()) await screenshot("failure").catch(() => {});
  throw error;
} finally {
  try {
    await shutdown();
  } finally {
    await writeFile(reportFile, JSON.stringify(report, null, 2));
    process.stdout.write(reportFile + "\n");
  }
}
