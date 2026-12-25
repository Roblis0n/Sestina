import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

assert.equal(process.platform, "win32");
const root = resolve(process.env.SESTINA_W03_WORKTREE ?? join(import.meta.dirname, "../.."));
const require = createRequire(join(root, "package.json"));
const { _electron, expect } = require("@playwright/test");
const { ensureMaterialMode, ensureTaskWorkflow, openPreferences, projectSection, showTaskList, switchLanguage } =
  await import(pathToFileURL(join(root, "tests/agent-cycle/project-navigation.mjs")).href);

// Exercise the built Windows app. Only the file chooser is stubbed to point to
// synthetic paths. Material Review, Run authorization and Python are real.
const area = await mkdtemp(join(resolve(process.env.SESTINA_W03_ACCEPTANCE_ROOT ?? tmpdir()), "sestina-w03-csv-join-"));
const desktop = resolve(process.env.SESTINA_W03_DESKTOP_PATH ?? join(root, "apps/desktop"));
const projectTitle = "合成站点配对研究";
const project = join(area, projectTitle);
const profile = join(area, "profile");
const reportFile = join(area, "report.json");
const observationCsv = "站点,数值\n01,10\n01,14\n1,30\n99,50\n,70\n";
const referenceCsv = "站点,分组\n01,甲\n1,乙\n77,丙\n";
const outputColumn = "研究分组";
const goal = "按观测表补入的研究分组计算描述统计";
const counts = { observationRows: 5, referenceRows: 3, matchedRows: 3, unmatchedRows: 1, emptyKeyRows: 1, unusedReferenceRows: 1 };
const groups = [["甲", 2, 12], ["乙", 1, 30], [null, 2, 60]];
const report = { passed: false, project, screenshots: [], viewports: [], electron: [], externalRendererRequests: [] };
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
      try { await current.close(); }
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
  const abandon = page.getByRole("button", { name: "舍弃修改并离开", exact: true });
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
  for (const [number, group] of [[1, "甲"], [2, "甲"], [3, "乙"]]) await expect(row(number)).toContainText(group);
  await expect(row(4)).toContainText("99");
  const unmatched = await row(4).getAttribute("data-join-status");
  const empty = await row(5).getAttribute("data-join-status");
  assert.ok(unmatched && empty && unmatched !== empty);
  return records;
}

async function appearance(language, zhTheme, enTheme) {
  await switchLanguage(page, language);
  await openPreferences(page);
  await page.getByRole("radio", { name: language === "en" ? enTheme : zhTheme, exact: true }).check();
  await page.getByRole("button", { name: language === "en" ? "Apply appearance" : "应用外观", exact: true }).click();
}

async function inspectUi(target, name) {
  for (const language of ["zh-CN", "en"]) {
    for (const [zh, en] of [["浅色", "Light"], ["深色", "Dark"], ["高对比", "High contrast"]]) {
      await appearance(language, zh, en);
      for (const width of [1100, 1440]) {
        await app.evaluate(({ BrowserWindow }, size) => {
          const window = BrowserWindow.getAllWindows()[0];
          window.unmaximize();
          window.setContentSize(size, 980);
        }, width);
        await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await expect(target).toBeVisible();
        const dimensions = await page.evaluate(() => ({
          width: innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          fontSize: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
        }));
        assert.ok(dimensions.scrollWidth <= dimensions.clientWidth + 2 && dimensions.fontSize >= 32, JSON.stringify(dimensions));
        report.viewports.push({ name, language, theme: en, requestedWidth: width, ...dimensions });
        if (width === 1100) {
          await target.scrollIntoViewIfNeeded();
          await screenshot(name + "-" + language + "-" + en.toLowerCase().replaceAll(" ", "-"));
        }
      }
    }
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await appearance("zh-CN", "浅色", "Light");
}

async function selectRun() {
  await navigate("研究任务");
  await showTaskList(page);
  await page.locator(".task-browser__list > ul > li > button").filter({ hasText: goal }).click();
  await expect(page.getByRole("heading", { name: goal, exact: true })).toBeVisible();
}

async function runAnalysis() {
  const form = await analysisForm();
  await form.getByLabel("研究目的（可选）", { exact: true }).fill(goal);
  await form.getByLabel("输入数据版本", { exact: true }).selectOption(derived.revisionId);
  await form.getByLabel("分析方法", { exact: true }).selectOption("descriptive-statistics");
  await form.getByLabel("数据格式", { exact: true }).selectOption("csv");
  await form.getByTestId("analysis-preview-source").click();
  await form.getByLabel("数值变量", { exact: true }).selectOption("数值");
  await form.getByLabel("分组变量（可选）", { exact: true }).selectOption(outputColumn);
  await form.getByLabel("重复记录处理", { exact: true }).selectOption("keep_all");
  await form.getByTestId("analysis-preview-preparation").click();
  await form.getByLabel("执行方式", { exact: true }).selectOption("isolated_python");
  await form.getByTestId("analysis-confirm-preparation").locator("input").check();
  await form.getByTestId("analysis-create-run").click();
  await expect.poll(async () => (await read("agent_list")).some((candidate) => candidate.goal === goal)).toBe(true);
  const run = (await read("agent_list")).find((candidate) => candidate.goal === goal);
  await selectRun();
  const preview = await read("agent_preview", { runId: run.id });
  assert.equal(preview.provider, null);
  assert.equal(preview.analysisPlan.backend, "isolated_python");
  assert.equal(preview.analysisPlan.method.id, "descriptive-statistics");
  assert.equal(preview.analysisPlan.method.version, "2.0.0");
  await trusted(
    () => page.getByRole("button", { name: "批准任务范围", exact: true }).click(),
    [preview.analysisPlan.codeDigest, "isolated_python", "statistics.json"],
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

async function openProvenance() {
  await selectRun();
  await page.getByRole("button", { name: "用实际输出写 Results", exact: true }).click();
  const results = page.locator(".results-workflow:visible");
  await expect(results.getByLabel("选择分析作业和输出", { exact: true })).toHaveValue(resultSource.sourceId);
  await results.getByTestId("results-open-table-join").click();
  const provenance = results.getByTestId("results-table-join");
  for (const { revisionId } of [derived, observation, reference]) await expect(provenance).toContainText(revisionId);
  await verifyJoin(provenance);
  for (const [group, count, mean] of groups) {
    const row = results.getByTestId("results-table-join-groups").getByRole("row").filter({
      has: page.getByRole("rowheader", { name: group ?? "分组缺失", exact: true }),
    });
    await expect(row.getByRole("cell")).toHaveText([String(count), String(mean)]);
  }
  return provenance;
}

await mkdir(project, { recursive: true });
try {
  await checkpoint("launch");
  await launch();
  await selectProject(true);
  await checkpoint("intake");
  observation = await addMaterial("观测表.csv", observationCsv);
  reference = await addMaterial("对照表.csv", referenceCsv);
  report.sources = { observation, reference };

  await checkpoint("join-preview");
  const panel = await joinPreview(reference.revisionId);
  const rows = await verifyJoin(panel);
  const firstSource = rows.getByRole("button", { name: "查看对照表记录 1", exact: true }).first();
  await firstSource.focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByTestId("analysis-table-join-source-record")).toContainText("甲");
  await screenshot("preview-source-record");
  await inspectUi(rows, "join-preview");

  await checkpoint("join-review");
  const before = await read("materials");
  await panel.getByTestId("analysis-table-join-save").click();
  const review = panel.getByTestId("analysis-table-join-review");
  await expect(review).toBeEnabled();
  const pending = (await read("materials")).candidates.filter((item) => !before.candidates.some(({ id }) => id === item.id));
  assert.equal(pending.length, 1);
  await review.click();
  report.reviewId = await adoptReview([pending[0].material.name], "join-adoption");
  const adopted = (await read("materials")).artifacts.filter((item) => !before.artifacts.some(({ id }) => id === item.id));
  assert.equal(adopted.length, 1);
  derived = { artifactId: adopted[0].id, revisionId: adopted[0].activeRevisionId };
  Object.assign(report, { derived, counts });

  await checkpoint("descriptive-statistics");
  resultSource = await runAnalysis();
  report.result = { ref: resultSource.ref, method: resultSource.method.id + "/" + resultSource.method.version, groups: resultSource.statistics.groups };
  const initialProvenance = await openProvenance();
  await screenshot("results-provenance");
  await inspectUi(initialProvenance.getByTestId("analysis-table-join-rows"), "results-provenance");

  await checkpoint("reopen-and-append-reference-revision");
  await shutdown();
  await launch();
  await selectProject(false);
  report.reopened = true;
  const updated = await addMaterial("对照表.csv", referenceCsv + "01,冲突组\n", reference.artifactId);
  assert.equal(updated.artifactId, reference.artifactId);
  assert.notEqual(updated.revisionId, reference.revisionId);
  report.newReference = updated;

  await checkpoint("duplicate-key-conflict");
  const candidateIds = (await read("materials")).candidates.map(({ id }) => id);
  const conflict = await joinPreview(updated.revisionId);
  const conflictRows = conflict.getByTestId("analysis-table-join-conflicts");
  await expect(conflictRows.locator("[data-join-reference-record]")).toHaveCount(2);
  for (const [number, value] of [[1, "甲"], [4, "冲突组"]]) {
    const row = conflictRows.locator('[data-join-reference-record="' + number + '"]');
    await expect(row).toContainText("01");
    await row.getByRole("button", { name: "查看对照表记录 " + number, exact: true }).click();
    await expect(conflict.getByTestId("analysis-table-join-source-record")).toContainText(value);
  }
  const save = conflict.getByTestId("analysis-table-join-save");
  if (await save.count()) await expect(save).toBeDisabled();
  assert.deepEqual((await read("materials")).candidates.map(({ id }) => id), candidateIds);
  report.conflicts = [1, 4];
  await screenshot("duplicate-reference-key");

  await checkpoint("historical-results-after-conflict");
  await navigate("材料与来源");
  const historical = await openProvenance();
  await expect(historical).not.toContainText(updated.revisionId);
  await historical.getByRole("button", { name: "查看对照表记录 1", exact: true }).first().click();
  await expect(historical.getByTestId("analysis-table-join-source-record")).toContainText("甲");
  await screenshot("historical-provenance");
  report.historicalProvenanceVerified = true;
  assert.deepEqual(report.externalRendererRequests, []);
  assert.deepEqual(report.rendererErrors ?? [], []);
  report.passed = true;
  await checkpoint("complete");
} catch (error) {
  report.failure = error instanceof Error ? error.stack : String(error);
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