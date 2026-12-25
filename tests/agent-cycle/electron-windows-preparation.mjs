import { projectSection, ensureTaskWorkflow, ensureHostPanel, showTaskList, ensureMaterialMode, openPreferences, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { syntheticPreparationResultsReply } from "./synthetic-preparation-results.ts";

// Real Windows desktop acceptance for the user-approved preparation path.
// Material registration, confirmations, Runs and Reviews use the actual UI;
// the only service is an explicitly configured loopback writer fixture.
const root = resolve(import.meta.dirname, "../.."),
  outputRoot = join(root, ".tmp/agent-cycle/new"),
  priorArea = process.argv.find((arg) => arg.startsWith("--area="))?.slice(7),
  profileArg = process.argv.find((arg) => arg.startsWith("--profile="))?.slice(10),
  area = priorArea ? resolve(priorArea) : await (async () => {
    await mkdir(outputRoot, { recursive: true });
    return mkdtemp(join(outputRoot, "windows-preparation-"));
  })(),
  project = join(area, "同一合成研究项目"),
  profile = profileArg ? resolve(profileArg) : join(area, "profile"),
  reportPath = join(area, "report.json"),
  inputPath = join(area, "合成观测数据.csv");
await mkdir(project, { recursive: true });
const csv = [
  "subject_id,condition,score",
  "p1,A,1.5",
  "p2,A,-2",
  "p3,B,NA",
  "p3,B,NA",
  "p4,,3.25",
  "p5,B,2.5",
  "p5,B,2.5",
].join("\n");
if (!priorArea) await writeFile(inputPath, csv, "utf8");
const report = priorArea
  ? JSON.parse(await readFile(reportPath, "utf8"))
  : {
      passed: false,
      stage: "create-project",
      area,
      project,
      screenshots: [],
      errors: [],
      externalModelRequests: 0,
      syntheticLoopbackRequests: 0,
      runs: [],
    };
if (priorArea) {
  delete report.failure;
  delete report.visibleFailure;
}
let app, page, fixtureError;
const writerServer = createServer(async (request, response) => {
  try {
    if (request.method === "GET") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: "synthetic-model" }] }));
      return;
    }
    let raw = "";
    for await (const chunk of request) {
      raw += String(chunk);
      if (raw.length > 4_194_304) throw Error("synthetic_request_too_large");
    }
    const body = JSON.parse(raw);
    assert.equal(request.headers.authorization, "Bearer synthetic-ui-engineering-key");
    assert.equal(JSON.stringify(body).includes(csv), false, "raw_input_must_not_reach_writer");
    const call = syntheticPreparationResultsReply(body);
    report.syntheticLoopbackRequests++;
    report.writerCalls ??= [];
    report.writerCalls.push(call?.name ?? "final");
    const delta = call
      ? { tool_calls: [{ index: 0, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] }
      : { content: "The selected Results candidate is saved for the author to review." };
    const chunk = (value, finish) => `data: ${JSON.stringify({ id: "synthetic-preparation-writer", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta: value, finish_reason: finish }] })}\n\n`;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(chunk(delta, null));
    response.end(`${chunk({}, call ? "tool_calls" : "stop")}data: [DONE]\n\n`);
  } catch (error) {
    fixtureError = String(error);
    report.errors.push(`synthetic-writer:${fixtureError}`);
    response.destroy();
  }
});
writerServer.listen(0, "127.0.0.1");
await once(writerServer, "listening");
const writerOrigin = `http://127.0.0.1:${writerServer.address().port}`,
  env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const checkpoint = async (stage) => {
  report.stage = stage;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  process.stdout.write(`${stage}\n`);
};
const read = async (action, input) => page.evaluate(async ({ action, input }) => {
  const state = (await window.sestinaDesktop.methods.kernelStatus()).value,
    result = await window.sestinaDesktop.commands[action]({
      action,
      projectId: state.projectId,
      sessionGeneration: state.sessionGeneration,
      ...(action === "read" ? { reviewId: input } : input ? { input } : {}),
    });
  if (!result.ok) throw Error(JSON.stringify(result.error));
  return result.value;
}, { action, input });
const launch = async () => {
  app = await _electron.launch({
    executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"),
    chromiumSandbox: true,
    args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"],
    env,
  });
  app.process().stderr?.on("data", (chunk) => {
    report.electronStderr = `${report.electronStderr ?? ""}${chunk}`.slice(-10000);
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  page.on("pageerror", (error) => report.errors.push(`renderer:${error.message}`));
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await switchLanguage(page, "zh-CN");
};
const shutdown = async () => {
  if (!app) return;
  const current = app;
  app = undefined;
  await current.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
  try { if (current.process().exitCode === null) current.process().kill(); } catch { /* already exited */ }
  await current.close().catch(() => {});
};
const pickProject = async (create) => {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  if (create) {
    await page.getByText("在此文件夹创建项目", { exact: true }).click();
    await page.getByLabel("项目名称", { exact: true }).fill("同一合成研究项目");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建项目", exact: true }).click();
  } else {
    await page.getByRole("button", { name: "打开项目", exact: true }).click();
  }
  await expect((await projectSection(page, "研究任务"))).toBeVisible({ timeout: 60000 });
  await expect.poll(async () => (await page.evaluate(() => window.sestinaDesktop.methods.kernelStatus())).value?.projectId).toBeTruthy();
};
const screenshot = async (name, target = page) => {
  await target.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await target.waitForTimeout(100);
  const png = await app.evaluate(async ({ BrowserWindow }, url) =>
    (await BrowserWindow.getAllWindows().find((window) => window.webContents.getURL() === url).capturePage()).toPNG().toString("base64"),
  target.url());
  const path = join(area, `${name}.png`);
  await writeFile(path, Buffer.from(png, "base64"));
  if (!report.screenshots.includes(path)) report.screenshots.push(path);
};
const trusted = async (trigger, required, name, nextWindow = false) => {
  const waiting = app.waitForEvent("window", { timeout: 30000 });
  await trigger();
  const modal = await waiting;
  await modal.waitForURL(/trusted-preview\.html$/);
  for (const text of required) await expect(modal.locator("pre")).toContainText(text);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  await screenshot(name, modal);
  const following = nextWindow ? app.waitForEvent("window", { timeout: 30000 }) : undefined;
  await modal.locator("#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
  return following;
};
const addMaterial = async (name, contents) => {
  const path = join(area, name);
  await writeFile(path, contents, "utf8");
  await (await projectSection(page, "材料与来源")).click();
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, path);
  await ensureMaterialMode(page, "file"); await page.getByRole("button", { name: "选择本地文件", exact: true }).click();
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), [name], `material-${name}`);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
};
const workflowForm = async () => {
  await (await projectSection(page, "研究任务")).click();
  await ensureTaskWorkflow(page, "research");
  const heading = page.getByText("科研工作流：引用核查、资料筛选与数据分析", { exact: true }),
    form = page.locator("#research-workflow-inputs");
  if ((await form.getAttribute("open")) === null) await heading.click();
  await expect(form).toBeVisible();
  await form.getByLabel("工作流", { exact: true }).selectOption("analysis");
  return form;
};
const configurePi = async () => {
  await (await projectSection(page, "研究任务")).click();
  await ensureHostPanel(page); const access = page.locator("details").filter({ hasText: "外部助手接入与能力" }).first(),
    card = page.getByRole("region", { name: "Pi CLI", exact: true });
  if (!(await access.evaluate((element) => element.open))) await access.locator("summary").click();
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
  await expect(card).toBeVisible({ timeout: 90000 });
  await card.getByRole("button", { name: "选择用于候选交接", exact: true }).click();
  await page.getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true }).fill(join(root, "apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  await trusted(() => card.getByRole("button", { name: "探测可用协议（不调用模型）", exact: true }).click(), ["pi-cli"], "pi-probe");
  await expect(card).toContainText("运行时可用，认证未配置", { timeout: 60000 });
  await card.getByText("本次会话的网络与 API 凭证", { exact: true }).click();
  await card.getByLabel("允许一个明确接收方（或本地合成服务）", { exact: true }).check();
  await card.getByLabel("接收方来源（不含路径）", { exact: true }).fill(writerOrigin);
  await card.getByLabel("请求模型标识（实际模型未经核验）", { exact: true }).fill("synthetic-model");
  await card.getByLabel("最长连接窗口（毫秒，1–300000）", { exact: true }).fill("300000");
  await card.getByLabel("在独立原生窗口输入自己的 API 密钥（当前联网配方必需）", { exact: true }).check();
  const keyWindowPending = await trusted(() => card.getByRole("button", { name: "原生确认后使用此会话配置", exact: true }).click(), ["本地合成工程服务"], "synthetic-writer-session", true),
    keyWindow = await keyWindowPending;
  await keyWindow.waitForURL(/trusted-preview\.html$/);
  await screenshot("synthetic-writer-key-entry", keyWindow);
  await keyWindow.getByLabel("API 密钥", { exact: true }).fill("synthetic-ui-engineering-key");
  await keyWindow.locator("#confirm").click();
  await expect.poll(() => keyWindow.isClosed()).toBe(true);
  await expect(card).toContainText("可运行（任务须批准）", { timeout: 90000 });
  await card.getByRole("button", { name: "选为任务执行 Host（需单独授权与能力核验）", exact: true }).click();
  await page.getByLabel("请求授权方式", { exact: true }).selectOption("delegated_task");
};
const selectRun = async (runId) => {
  await (await projectSection(page, /^(研究任务|Research tasks)$/)).click();
  const discardDialog = page.getByRole("dialog");
  if (await discardDialog.count()) {
    const discard = discardDialog.getByRole("button", { name: /^(放弃修改并离开|Discard changes and leave)$/, exact: true });
    if (await discard.count()) await discard.click();
  }
  const rows = await read("agent_list"), index = rows.findIndex((run) => run.id === runId);
  assert.ok(index >= 0, `run_missing:${runId}`);
  await showTaskList(page); await page.getByRole("region", { name: /^(研究任务|Research tasks)$/ }).locator(".task-browser__list > ul > li > button").nth(index).click();
  await expect(page.getByRole("heading", { name: rows[index].goal, exact: true })).toBeVisible();
};
const checkArrowRightScroll = async (region, name) => {
  await region.scrollIntoViewIfNeeded();
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const before = await region.evaluate((element) => {
    element.scrollLeft = 0;
    element.focus();
    return {
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      scrollLeft: element.scrollLeft,
      focused: document.activeElement === element,
    };
  });
  await page.keyboard.press("ArrowRight");
  let after = await region.evaluate((element) => ({ scrollLeft: element.scrollLeft }));
  const scrollable = before.scrollWidth > before.clientWidth + 1;
  let keyboardFailure;
  if (scrollable && before.focused) {
    try {
      await expect.poll(async () => {
        after = await region.evaluate((element) => ({ scrollLeft: element.scrollLeft }));
        return after.scrollLeft > before.scrollLeft;
      }, { timeout: 1000, intervals: [16, 32, 64, 128] }).toBe(true);
    } catch (error) {
      keyboardFailure = error;
    }
  }
  report.keyboardScrollChecks ??= [];
  report.keyboardScrollChecks.push({ name, fontSize: "200%", ...before, afterScrollLeft: after.scrollLeft, scrollable });
  if (scrollable)
    assert.ok(before.focused && after.scrollLeft > before.scrollLeft,
      `${name}_arrow_right_must_scroll_the_focused_table: focused=${before.focused}, before=${before.scrollLeft}, after=${after.scrollLeft}${keyboardFailure ? `; ${keyboardFailure.message}` : ""}`);
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
};
const completeAnalysisRun = async (duplicateRule, ordinal) => {
  const goal = `验收运行 ${ordinal}：${"完整数据准备、冻结规则、真实 Python 与结果来源追溯。".repeat(12)}`;
  let run = (await read("agent_list")).filter((item) => item.goal === goal).at(-1);
  if (!run) {
    const form = await workflowForm();
    await form.getByLabel("研究目的（可选）", { exact: true }).fill(goal);
    await form.getByLabel("输入数据版本", { exact: true }).selectOption(report.dataRevisionId);
    await form.getByLabel("数据格式", { exact: true }).selectOption("csv");
    await form.getByTestId("analysis-preview-source").click();
    await expect(form).toContainText("subject_id");
    if (ordinal === 1 && !report.viewports?.some((item) => item.name === "source-preview")) {
      await screenshot("source-preview");
      await inspectUi(form.getByTestId("analysis-preview-source"), "source-preview");
    }
    await form.getByLabel("数值变量", { exact: true }).selectOption("score");
    await form.getByLabel("主体标识（可选）", { exact: true }).selectOption("subject_id");
    await form.getByLabel("分组变量（可选）", { exact: true }).selectOption("condition");
    await form.getByLabel("数值变量含义", { exact: true }).fill("合成观测分数");
    await form.getByLabel("数值单位", { exact: true }).fill("points");
    await form.getByLabel("观察单位", { exact: true }).fill("一条合成观测记录");
    await form.getByLabel("样本单位", { exact: true }).fill("合成参与者标识");
    await form.getByLabel("score 缺失标记", { exact: true }).fill("NA");
    await form.getByLabel("重复记录处理", { exact: true }).selectOption(duplicateRule);
    await form.getByTestId("analysis-preview-preparation").click();
    await expect(form.getByTestId("analysis-confirm-preparation")).toBeVisible();
    if (ordinal === 1 && !report.viewports?.some((item) => item.name === "preparation-preview")) {
      await screenshot("preparation-preview");
      await inspectUi(form.getByTestId("analysis-preview-preparation"), "preparation-preview");
    }
    await form.locator("details").filter({ hasText: "查看示例记录" }).locator("summary").click();
    await expect(form.getByRole("region", { name: "示例记录表，可横向滚动" })).toContainText("p5");
    const issueDetails = form.locator("details").filter({ hasText: "异常与缺失位置" });
    if (await issueDetails.count()) {
      await issueDetails.locator("summary").click();
      await expect(issueDetails).toContainText("全量重复候选 2 条");
    }
    const preparedCounts = await form.locator(".workflow-counts dd").allTextContents();
    assert.equal(preparedCounts.length, 5);
    const [originalRecords, retainedRecords, excludedRecords] = preparedCounts.map(Number);
    assert.equal(retainedRecords + excludedRecords, originalRecords, "retained and excluded counts must reconcile to the complete source");
    assert.equal(excludedRecords, ordinal === 1 ? 2 : 0, "the duplicate rule change must create a distinct preparation count");
    const excludedDetails = form.locator("details").filter({ hasText: "实际按规则排除的重复记录" });
    if (excludedRecords > 0) {
      assert.equal(await excludedDetails.count(), 1, "excluded source rows must be independently locatable");
      await excludedDetails.locator("summary").click();
      await expect(excludedDetails).toContainText("4 →");
      await expect(excludedDetails).toContainText("7 →");
    } else assert.equal(await excludedDetails.count(), 0, "keep-all preserves duplicate candidates without reporting exclusions");
    await form.locator("details").filter({ hasText: "保留记录来源定位" }).locator("summary").click();
  const retainedTable = form.getByRole("region", { name: "准备后记录来源表，可横向滚动" });
  await expect(retainedTable).toContainText("p5");
  if (ordinal === 1) {
    await checkArrowRightScroll(form.getByRole("region", { name: "示例记录表，可横向滚动" }), "analysis-sample-table");
    await checkArrowRightScroll(retainedTable, "analysis-prepared-source-table");
  }
    const summary = await form.innerText();
    assert.match(summary, /score/);
    assert.match(summary, /p5/);
    await screenshot("preparation-preview-record-lineage");
    await form.getByLabel("执行方式", { exact: true }).selectOption("isolated_python");
    await form.getByTestId("analysis-confirm-preparation").locator("input").check();
    await expect(form.getByTestId("analysis-create-run")).toBeEnabled();
    await form.getByTestId("analysis-create-run").click();
    await expect.poll(async () => (await read("agent_list")).some((item) => item.goal === goal), { timeout: 15000 }).toBe(true);
    run = (await read("agent_list")).filter((item) => item.goal === goal).at(-1);
  }
  assert.ok(run);
  const runId = run.id;
  await selectRun(runId);
  const preview = await read("agent_preview", { runId });
  assert.equal(preview.provider, null);
  assert.equal(preview.analysisPlan.backend, "isolated_python");
  assert.equal(preview.analysisPlan.method.version, "2.0.0");
  assert.equal(preview.analysisPlan.method.duplicates, duplicateRule);
  const confirmation = preview.analysisPlan.preparation ?? preview.analysisPlan.config?.preparation;
  assert.ok(confirmation?.confirmationDigest && confirmation?.snapshotDigest && confirmation?.sourceDigest);
  await trusted(() => page.getByRole("button", { name: "批准任务范围", exact: true }).click(), [preview.analysisPlan.codeDigest, "isolated_python", "statistics.json"], `run-${ordinal}-grant`);
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect.poll(async () => (await read("agent_read", { runId })).run.status, { timeout: 120000, intervals: [500, 1000, 2000] }).toBe("completed");
  const sources = await read("workflow_results_sources", {}), source = sources.sources.find((candidate) => candidate.ref.runId === runId);
  assert.ok(source, `completed_run_${ordinal}_must_be_a_formal_results_source`);
  assert.equal(source.method.version, "2.0.0");
  assert.equal(source.method.duplicates, duplicateRule);
  assert.equal(source.preparationCommitment?.confirmationDigest, confirmation.confirmationDigest);
  assert.equal(source.preparationCommitment?.sourceDigest, confirmation.sourceDigest);
  assert.equal(source.preparationCommitment?.snapshotDigest, confirmation.snapshotDigest);
  assert.equal(source.statistics.inputRows, 7);
  assert.equal(source.statistics.uniqueRows, duplicateRule === "keep_all" ? 7 : 5);
  assert.equal(source.statistics.duplicateRows, duplicateRule === "keep_all" ? 0 : 2);
  assert.equal(source.statistics.missingValueRows, duplicateRule === "keep_all" ? 2 : 1);
  assert.equal(source.statistics.nonmissingRows, duplicateRule === "keep_all" ? 5 : 4);
  assert.equal(source.statistics.sum, duplicateRule === "keep_all" ? 7.75 : 5.25);
  assert.equal(source.statistics.median, duplicateRule === "keep_all" ? 2.5 : 2);
  assert.equal(source.statistics.minimum, -2);
  assert.equal(source.statistics.maximum, 3.25);
  assert.ok(source.statistics.groups.some((group) => group.group === null), "missing group remains a distinct statistics bucket");
  await screenshot(`analysis-run-${ordinal}-complete`);
  return { runId, source, preparation: confirmation };
};
const createResults = async (runId, source, ordinal, targetArtifact) => {
  await configurePi();
  await selectRun(runId);
  await expect(page.getByRole("button", { name: "用实际输出写 Results", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "用实际输出写 Results", exact: true }).click();
  const form = page.locator(".results-workflow");
  await expect(form).toBeVisible();
  await expect(form.getByLabel("选择分析作业和输出", { exact: true })).toHaveValue(source.sourceId);
  const metricGroup = form.getByRole("group", { name: "选择指标", exact: true });
  for (const label of await metricGroup.locator("label").all()) {
    const text = await label.innerText(), checkbox = label.getByRole("checkbox");
    if (/中位数|Median|有效值数|Nonmissing values/i.test(text) && !(await checkbox.isChecked())) await checkbox.check();
    else if (!/中位数|Median|有效值数|Nonmissing values/i.test(text) && await checkbox.isChecked()) await checkbox.uncheck();
  }
  const missing = form.getByTestId("results-missing-group");
  if (await missing.count()) await missing.getByRole("checkbox").check();
  const baseGoal = `只使用真实 v2 输出中的中位数和来源方法信息，工程验收版本 ${ordinal}。`;
  let attempt = report.resultsAttempt ?? 1,
    goal = report.resultsTaskGoal ?? baseGoal,
    priorRuns = await read("agent_list"),
    matchingRuns = priorRuns.filter((item) => item.goal === goal),
    uncertainRuns = matchingRuns.filter((item) => item.status === "uncertain"),
    run = matchingRuns.at(-1);
  const pausedRuns = matchingRuns.filter((item) => item.status === "paused");
  if (uncertainRuns.length) {
    report.unknownResultsRuns ??= [];
    for (const uncertain of uncertainRuns)
      if (!report.unknownResultsRuns.some((entry) => entry.runId === uncertain.id))
        report.unknownResultsRuns.push({ runId: uncertain.id, goal: uncertain.goal, status: uncertain.status });
    attempt += 1;
    goal = `${baseGoal}（新执行 ${attempt}，保留未知尝试）`;
    run = priorRuns.filter((item) => item.goal === goal).at(-1);
  } else if (pausedRuns.length) {
    report.pausedResultsRuns ??= [];
    for (const paused of pausedRuns)
      if (!report.pausedResultsRuns.some((entry) => entry.runId === paused.id))
        report.pausedResultsRuns.push({ runId: paused.id, goal: paused.goal, status: paused.status, lastError: paused.lastError ?? null });
    attempt += 1;
    goal = `${baseGoal}（新执行 ${attempt}，保留已暂停尝试）`;
    run = priorRuns.filter((item) => item.goal === goal).at(-1);
  } else if (run && ["failed", "cancelled"].includes(run.status)) {
    attempt += 1;
    goal = `${baseGoal}（新执行 ${attempt}，前次状态 ${run.status}）`;
    run = priorRuns.filter((item) => item.goal === goal).at(-1);
  }
  report.resultsAttempt = attempt;
  report.resultsTaskGoal = goal;
  if (!run) {
    await form.getByLabel("Results 写作目标", { exact: true }).fill(goal);
    await form.getByLabel("允许将所选统计结果、方法条件和字典用于本次写作外发", { exact: true }).check();
    await form.getByRole("button", { name: "核对结果写作外发内容", exact: true }).click();
    const outbound = form.getByRole("region", { name: "结果写作外发预览", exact: true });
    await expect(outbound).toBeVisible();
    await expect(outbound).toContainText("median");
    await expect(outbound).toContainText("preparation");
    await expect(outbound.getByRole("button", { name: "创建 Results 写作任务", exact: true })).toBeEnabled();
    await screenshot(`results-outbound-${ordinal}-${attempt}`);
    await outbound.getByRole("button", { name: "创建 Results 写作任务", exact: true }).click();
    await screenshot(`results-create-pending-${ordinal}-${attempt}`);
    await expect.poll(async () => (await read("agent_list")).some((item) => item.goal === goal), { timeout: 60000, intervals: [500, 1000, 2000] }).toBe(true);
    run = (await read("agent_list")).filter((item) => item.goal === goal).at(-1);
  }
  assert.ok(run);
  report.resultsTaskId = run.id;
  await selectRun(run.id);
  if (run.status !== "completed" && run.status !== "running") {
    const approve = page.getByRole("button", { name: "批准任务范围", exact: true });
    await expect(approve).toBeVisible();
    await trusted(() => approve.click(), ["read_result", "save_candidate"], `results-${ordinal}-grant-${attempt}`);
    const start = page.getByRole("button", { name: "开始任务", exact: true });
    await expect(start).toBeVisible();
    await start.click();
  }
  await expect.poll(async () => (await read("agent_read", { runId: run.id })).run.status, { timeout: 180000, intervals: [1000, 2000] }).toBe("completed");
  const resultRun = await read("agent_read", { runId: run.id });
  assert.equal(resultRun.run.status, "completed");
  const workflow = await read("workflow_read", { runId: run.id, offset: 0, limit: 20 });
  assert.ok(workflow.results.some((row) => row.kind === "results_draft"));
  const editor = page.locator("section.results-draft");
  await expect(editor).toBeVisible();
  await editor.getByRole("button", { name: "打开结果表／Results 编辑", exact: true }).click();
  const table = editor.getByLabel(/^(结果表（完整口径块）|Results table \(complete result block\))$/);
  await expect(table).toBeVisible();
  await expect(table).toHaveValue(/中位数|median/i);
  await expect(table).toHaveValue(ordinal === 1 ? /\b2\b/ : /2\.5/);
  if (ordinal === 1) {
    await inspectUi(table, "results-table", async () => {
      await selectRun(run.id);
      const resultEditor = page.locator("section.results-draft"),
        tableLabel = /^(结果表（完整口径块）|Results table \(complete result block\))$/,
        currentTable = resultEditor.getByLabel(tableLabel);
      if (!(await currentTable.count()))
        await resultEditor.getByRole("button", { name: /^(打开结果表／Results 编辑|Open results table \/ Results editor)$/ }).click();
      await expect(resultEditor.getByLabel(tableLabel)).toBeVisible();
    });
    await checkArrowRightScroll(table, "results-numerical-table");
    const interpretation = editor.getByLabel("解释候选", { exact: true });
    report.authorInterpretation = `作者保留的解释：这份合成项目只验证绑定，不能推广到真实人群。${" 未知与局限仍需研究者判断。".repeat(18)}`;
    await interpretation.fill(report.authorInterpretation);
  }
  await editor.getByRole("button", { name: "保存 Results 草稿并查看完整差异", exact: true }).click();
  await expect(editor.getByText("完整 Markdown 成果预览", { exact: true })).toBeVisible();
  await editor.getByLabel("Results 采纳理由", { exact: true }).fill(`采纳真实 v2 统计来源 ${source.ref.runId}；保留研究者说明与未知。`);
  if (targetArtifact) await editor.getByLabel("Results 保存目标", { exact: true }).selectOption(targetArtifact.id);
  await editor.getByRole("button", { name: "将 Results 送入正式审议", exact: true }).click();
  await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1)),
    review = await read("read", reviewId), effect = review.review.effectDraft?.payload ?? review.review.effectDraft;
  assert.equal(review.review.status, "manifest_confirmed");
  const confirmation = effect?.kind === "append_revision" ? [effect.kind, effect.expectedCurrentRevision] : [effect?.kind];
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), confirmation, `results-${ordinal}-adoption`);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  const savedMaterials = await read("materials"), artifact = savedMaterials.artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.results?.runId === run.id));
  assert.ok(artifact);
  return { runId: run.id, artifact, sourceId: source.sourceId };
};
const selectivelyUpdateResults = async (resultsRunId, source, adoptedArtifact) => {
  await selectRun(resultsRunId);
  const editor = page.locator("section.results-draft");
  if (!(await editor.getByLabel("结果表（完整口径块）", { exact: true }).count()))
    await editor.getByRole("button", { name: "打开结果表／Results 编辑", exact: true }).click();
  await expect(editor.getByLabel("结果表（完整口径块）", { exact: true })).toBeVisible();
  const compareDetails = editor.locator("details").filter({ hasText: "新分析结果" }).first();
  if (!(await compareDetails.evaluate((element) => element.open))) await compareDetails.locator("summary").click();
  await editor.getByRole("button", { name: "载入可比较实际结果", exact: true }).click();
  await editor.locator("label").filter({ hasText: /已采纳稿件基线|Adopted manuscript baseline/ }).locator("select").selectOption(adoptedArtifact.activeRevisionId);
  await editor.getByLabel("另一份实际分析结果", { exact: true }).selectOption(source.sourceId);
  await editor.getByRole("button", { name: "比较结果与稿件影响", exact: true }).click();
  const comparison = editor.locator(".results-comparison"), detail = await comparison.locator("pre").innerText();
  report.resultsComparison = detail;
  assert.match(detail, /duplicates|duplicateRule/);
  assert.match(detail, /subject_group_value_keep_first/);
  assert.match(detail, /keep_all/);
  const scope = comparison.getByRole("group", { name: "选择 Results 更新范围", exact: true }),
    labels = scope.locator("label");
  for (const label of await labels.all()) {
    const text = await label.innerText(), checkbox = label.getByRole("checkbox");
    if (/结果表|Results table/i.test(text)) await checkbox.check();
    else await checkbox.uncheck();
  }
  assert.equal(await scope.getByRole("checkbox", { checked: true }).count(), 1, "only_full_table_update_selected");
  await screenshot("results-selective-update-comparison");
  await editor.getByRole("button", { name: "生成所选更新的完整预览", exact: true }).click();
  const table = editor.getByLabel("结果表（完整口径块）", { exact: true });
  await expect(table).toHaveValue(/2\.5/);
  await expect(editor.getByLabel("解释候选", { exact: true })).toHaveValue(report.authorInterpretation);
  report.selectiveUpdatePreservedAuthorText = true;
  await table.focus(); await page.keyboard.press("Tab");
  assert.ok(await page.evaluate(() => document.activeElement !== document.body));
  await editor.getByLabel("Results 采纳理由", { exact: true }).fill("只更新完整结果表以匹配保留全部重复的新分析；解释和局限保留待作者复核。");
  await editor.getByRole("button", { name: "将 Results 送入正式审议", exact: true }).click();
  await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1)),
    review = await read("read", reviewId), effect = review.review.effectDraft?.payload ?? review.review.effectDraft;
  assert.equal(review.review.status, "manifest_confirmed");
  assert.equal(effect?.kind, "append_revision");
  assert.equal(effect?.artifactId, adoptedArtifact.id);
  assert.equal(effect?.expectedCurrentRevision, adoptedArtifact.activeRevisionId);
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), ["append_revision", adoptedArtifact.activeRevisionId], "results-selective-update-adoption");
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  const materials = await read("materials"), current = materials.artifacts.find((artifact) => artifact.id === adoptedArtifact.id);
  assert.ok(current && current.activeRevisionId !== adoptedArtifact.activeRevisionId);
  return current;
};
const createReproductionComparison = async (source) => {
  await page.getByRole("button", { name: /^(论文结果复现|Paper result reproduction)$/ }).click();
  const panel = page.getByRole("region", { name: /^(论文结果复现|Paper result reproduction)$/ }),
    paperSource = await read("material_source", { artifactId: report.paperArtifactId, revisionId: report.paperRevisionId });
  await expect(panel).toBeVisible();
  const title = "合成中位数工程对照";
  let group = (await read("reproduction_list", {})).groups.find((entry) => entry.contract.title === title);
  let mappingAlreadySaved = false;
  if (group) {
    await panel.getByLabel("目标组", { exact: true }).selectOption(group.groupId);
    await expect.poll(async () => (await panel.getByLabel("目标组", { exact: true }).inputValue()) === group.groupId).toBe(true);
    const savedMetric = group.contract.targets[0].mapping?.metric ?? null;
    assert.ok(savedMetric === null || savedMetric === "median", "resume the existing target group without replacing an unrelated mapping");
    mappingAlreadySaved = savedMetric === "median";
  } else {
    await panel.getByLabel("目标组名称", { exact: true }).fill(title);
    await panel.getByLabel("数据来源声明", { exact: true }).selectOption("synthetic_demo");
    await panel.getByLabel("来源声明依据", { exact: true }).fill("预先固定的合成 CSV 与手算结果，只验证工程绑定。");
    await panel.getByLabel("论文材料确切版本", { exact: true }).selectOption(`${report.paperArtifactId}:${report.paperRevisionId}`);
    await expect(panel.getByLabel("绑定原文片段", { exact: true })).toBeVisible();
    const fragment = paperSource.fragments.find((item) => paperSource.text.slice(item.locator.start, item.locator.end).includes("中位数为2.0")) ?? paperSource.fragments[0];
    await panel.getByLabel("绑定原文片段", { exact: true }).selectOption(fragment.id);
    await panel.getByLabel("人工定位：页码、表图、行列", { exact: true }).fill("合成目标文件第1段；人工确认，无虚构页码");
    await panel.getByLabel("指标名称", { exact: true }).fill("合成数据中位数");
    await panel.getByLabel("指标定义（空白为未知）", { exact: true }).fill("所选有效数值的中位数");
    await panel.getByLabel("分组与样本口径", { exact: true }).fill("排除 NA 标记并按主体、组别、数值保留首条；总体");
    await panel.getByLabel("原报告数值文本", { exact: true }).fill("2.0");
    await panel.getByLabel("可计算目标值（空白为未知）", { exact: true }).fill("2");
    await panel.getByLabel("目标单位", { exact: true }).fill("points");
    await panel.getByLabel("显示精度与舍入声明", { exact: true }).fill("一位小数显示；对照使用未舍入实际值与精确目标2.0。");
    await panel.getByLabel("所需数据", { exact: true }).fill("合成观测数据.csv 的精确受管版本");
    await panel.getByLabel("所需代码", { exact: true }).fill("与批准 Run 清单绑定的生成统计脚本");
    await panel.getByLabel("事前比较规则", { exact: true }).selectOption("absolute");
    await panel.getByLabel("绝对容差", { exact: true }).fill("0");
    await panel.getByLabel("容差或区间依据（必填）", { exact: true }).fill("执行前对 [-2, 1.5, 2.5, 3.25] 手算中位数2.0；采用精确对照。");
    await panel.getByLabel("确认本版目标、输入与比较规则；结果后修改将保存新版本", { exact: true }).check();
    await panel.getByRole("button", { name: "保存目标合同新版本", exact: true }).click();
    await expect.poll(async () => (await read("reproduction_list", {})).groups.some((entry) => entry.contract.title === title), { timeout: 30000, intervals: [200, 500, 1000] }).toBe(true);
    await expect(panel).toHaveAttribute("aria-busy", "false");
    group = (await read("reproduction_list", {})).groups.find((entry) => entry.contract.title === title);
    assert.ok(group);
    assert.equal(group.contract.targets[0].mapping?.metric ?? null, null, "the initial prospective contract is saved without an unsupported metric mapping");
  }
  report.reproductionContractId = group.id;
  report.reproductionGroupId = group.groupId;
  await panel.getByLabel("对照时点", { exact: true }).selectOption("post_hoc");
  await panel.getByLabel("实际运行", { exact: true }).selectOption(source.ref.runId);
  const exactRun = await read("agent_read", { runId: source.ref.runId });
  if (!group.contract.workflow || group.contract.workflow.config.method.version !== "2.0.0" || group.contract.workflow.config.preparation?.snapshotDigest !== exactRun.run.scope.workflow.config.preparation?.snapshotDigest) {
    const copySettings = panel.getByRole("button", { name: /^(采用所选运行的确切分析设置|Use this run's exact analysis settings)$/ });
    await expect(copySettings).toBeVisible();
    await copySettings.click();
    const exactSettings = panel.getByTestId("reproduction-exact-analysis-settings");
    await expect(exactSettings).toContainText(source.ref.runId);
    const exactWorkflowDetails = panel.locator("summary").filter({ hasText: /^(确切数据、方法与代码|Exact data, method and code)$/ });
    if (!(await exactWorkflowDetails.evaluate((summary) => summary.parentElement.open))) await exactWorkflowDetails.click();
    await exactSettings.locator("details").locator("summary").click();
    await expect(exactSettings.locator("pre")).toContainText("descriptive-statistics");
    await expect(exactSettings.locator("pre")).toContainText("2.0.0");
    await expect(exactSettings.locator("pre")).toContainText(source.preparationCommitment.snapshotDigest);
    await panel.getByLabel(/^(确认本版目标、输入与比较规则；结果后修改将保存新版本|Confirm this version's targets, inputs and rules; later changes create a new version)$/).check();
    await panel.getByRole("button", { name: /^(保存目标合同新版本|Save new contract version)$/ }).click();
    await expect.poll(async () => (await read("reproduction_list", {})).groups.some((entry) => entry.contract.title === title && entry.contract.workflow?.kind === "analysis" && entry.contract.workflow.config.method.version === "2.0.0" && entry.contract.workflow.config.preparation?.snapshotDigest === exactRun.run.scope.workflow.config.preparation?.snapshotDigest), { timeout: 30000, intervals: [200, 500, 1000] }).toBe(true);
    await expect(panel).toHaveAttribute("aria-busy", "false");
    group = (await read("reproduction_list", {})).groups.find((entry) => entry.contract.title === title);
  }
  assert.deepEqual(group.contract.workflow, exactRun.run.scope.workflow, "the post-hoc reproduction contract must use the selected completed run's exact frozen analysis workflow and preparation");
  report.reproductionContractId = group.id;
  await panel.getByLabel("实际运行", { exact: true }).selectOption(source.ref.runId);
  await panel.getByRole("button", { name: "核验本次执行产物", exact: true }).click();
  let outputSelect = panel.getByLabel("真实统计产物", { exact: true });
  await expect(outputSelect.locator("option")).toHaveCount(2);
  if (!mappingAlreadySaved) {
    const metricMapping = panel.getByLabel("结果字段映射", { exact: true });
    await metricMapping.selectOption("median");
    await expect(metricMapping).toHaveValue("median");
    await panel.getByLabel("输出单位", { exact: true }).fill("points");
    await panel.getByLabel("口径与定义一致的依据", { exact: true }).fill("Results 和新方法均映射至 score 的总体 median；合成夹具明确固定规则。");
    await panel.getByLabel("确认本版目标、输入与比较规则；结果后修改将保存新版本", { exact: true }).check();
    await screenshot("w04-median-mapping-before-save");
    await panel.getByRole("button", { name: "保存目标合同新版本", exact: true }).click();
    let mappingSaveOutcome = "pending";
    await expect.poll(async () => {
      const saved = (await read("reproduction_list", {})).groups.find((entry) => entry.contract.title === title),
        alert = panel.getByRole("alert");
      if (saved?.contract.targets[0].mapping?.metric === "median") mappingSaveOutcome = "saved";
      else if (await alert.count()) mappingSaveOutcome = `error:${await alert.innerText()}`;
      return mappingSaveOutcome;
    }, { timeout: 30000, intervals: [200, 500, 1000] }).not.toBe("pending");
    report.w04MappingSaveOutcome = mappingSaveOutcome;
    await checkpoint("w04-median-mapping-save-outcome");
    assert.equal(mappingSaveOutcome, "saved", `W04 mapping save result: ${mappingSaveOutcome}`);
    await expect(panel).toHaveAttribute("aria-busy", "false");
    group = (await read("reproduction_list", {})).groups.find((entry) => entry.contract.title === title);
  } else report.w04MappingSaveOutcome ??= "saved-before-resume";
  assert.ok(group);
  assert.equal(group.contract.targets[0].mapping?.metric, "median");
  await panel.getByLabel("对照时点", { exact: true }).selectOption("post_hoc");
  await panel.getByLabel("实际运行", { exact: true }).selectOption(source.ref.runId);
  await panel.getByRole("button", { name: "核验本次执行产物", exact: true }).click();
  outputSelect = panel.getByLabel("真实统计产物", { exact: true });
  await expect(outputSelect.locator("option")).toHaveCount(2);
  await panel.getByRole("button", { name: "生成确定性对照", exact: true }).click();
  await expect(panel.locator("table")).toContainText("合成数据中位数");
  await expect(panel.locator("table")).toContainText("2.0");
  await expect(panel.locator("table")).toContainText("符合已声明标准");
  const comparisonTable = panel.getByRole("region", { name: /^(完整数值对照表|Complete numerical comparison table)$/ });
  const ensureComparison = async () => {
    await page.getByRole("button", { name: /^(论文结果复现|Paper result reproduction)$/ }).click();
    await expect(panel).toBeVisible();
    const groupSelect = panel.getByLabel(/^(目标组|Target group)$/);
    if (await groupSelect.inputValue() !== group.groupId) await groupSelect.selectOption(group.groupId);
    await panel.getByLabel(/^(对照时点|Comparison timing)$/).selectOption("post_hoc");
    await panel.getByLabel(/^(实际运行|Actual run)$/).selectOption(source.ref.runId);
    await panel.getByRole("button", { name: /^(核验本次执行产物|Verify this run's outputs)$/ }).click();
    await expect(panel.getByLabel(/^(真实统计产物|Verified statistics artifact)$/).locator("option")).toHaveCount(2);
    if (!(await comparisonTable.isVisible().catch(() => false))) {
      await panel.getByRole("button", { name: /^(生成确定性对照|Generate deterministic comparison)$/ }).click();
    }
    await expect(comparisonTable).toContainText(/合成数据中位数|Synthetic median/);
    await expect(comparisonTable).toContainText("2.0");
  };
  await inspectUi(comparisonTable, "w04-numerical-comparison", ensureComparison);
  await checkArrowRightScroll(comparisonTable, "w04-numerical-comparison-table");
  const frozenContract = await read("reproduction_read", { contractId: group.id });
  assert.equal(frozenContract.contract.targets[0].mapping.metric, "median");
  const sourceRefs = await read("reproduction_sources", { contractId: group.id, runId: source.ref.runId, timing: "post_hoc" });
  assert.equal(sourceRefs.sources.length, 1);
  const comparison = await read("reproduction_compare", { contractId: group.id, runId: source.ref.runId, timing: "post_hoc", sourceRef: sourceRefs.sources[0].ref });
  assert.equal(comparison.manifest?.manifest?.status ?? comparison.manifest?.status, "completed");
  assert.equal(comparison.executionStatus, "completed");
  assert.equal(comparison.rows[0]?.rawActual, 2, "W04 must read the actual median field from the selected v2 result");
  assert.equal(comparison.rows[0]?.actual, 2);
  assert.equal(comparison.rows[0]?.judgment, "within_tolerance");
  report.reproductionComparison = comparison;
  await screenshot("w04-median-comparison");
  await checkpoint("w04-median-compared");
};
const createManuscriptAndHandoff = async (resultsArtifact, { title = "同一合成项目的可追溯研究稿件", handoff = true, adopt = true, slot = "final" } = {}) => {
  await page.getByRole("button", { name: /^(研究稿件|Research manuscript)$/ }).click();
  const panel = page.getByRole("region", { name: /^(研究稿件|Research manuscript)$/ });
  await expect(panel).toBeVisible();
  const catalog = await read("manuscripts"),
    options = catalog.sources.filter((source) => source.kind === "results" && source.available && source.adopted && source.artifactId === resultsArtifact.id);
  assert.ok(options.length, "the adopted formal Results artifact must be available to the manuscript assembler");
  const selectedSource = options.find((source) => source.current) ?? options[0];
  report.manuscriptSource = selectedSource;
  const executionSource = slot === "initial" ? report.firstSource : report.secondSource;
  assert.ok(executionSource, "the selected formal Results source must resolve to its exact completed execution");
  assert.equal(selectedSource.artifactId, resultsArtifact.id);
  const existing = (await read("manuscripts")).manuscripts.find((manuscript) => manuscript.manuscriptId === report[`${slot}ManuscriptId`] || manuscript.title === title);
  let item = existing, current, authorText;
  if (existing) {
    await panel.getByRole("button", { name: existing.title, exact: true }).click();
    await expect(panel.getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
    current = await read("manuscript_read", { manuscriptId: existing.manuscriptId });
    const discussion = current.manuscript.sections.find((section) => section.kind === "discussion"),
      authoredBlock = discussion?.blocks.find((block) => block.text.startsWith("作者说明：本合成工程仅验证本地材料、准备、执行和结果绑定；不代表真实研究总体。"));
    assert.ok(authoredBlock, "resume the already saved author explanation instead of replacing it with another draft");
    authorText = authoredBlock.text;
    assert.ok(authorText.length >= 500, "the saved long author explanation remains intact");
  } else {
    const titleInput = panel.getByLabel("稿件标题", { exact: true });
    if (!(await titleInput.count()))
      await panel.getByRole("button", { name: "新建另一份稿件", exact: true }).click();
    await panel.getByLabel("稿件标题", { exact: true }).fill(title);
    await panel.getByLabel("稿件语言（与界面语言分开）", { exact: true }).fill("zh-CN");
    await panel.locator(".manuscript-source-option").filter({ hasText: selectedSource.revisionId }).getByRole("radio").check();
    await panel.getByRole("button", { name: "建立可编辑稿件", exact: true }).click();
    await expect(panel.getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
    const created = await read("manuscripts");
    item = created.manuscripts.find((manuscript) => manuscript.title === title);
  }
  assert.ok(item);
  report[`${slot}ManuscriptId`] = item.manuscriptId;
  current ??= await read("manuscript_read", { manuscriptId: item.manuscriptId });
  const methodSection = current.manuscript.sections.find((section) => section.kind === "methods"),
    methodText = methodSection?.blocks.map((block) => block.text).join("\n") ?? "",
    resultBlocks = current.manuscript.sections.flatMap((section) => section.blocks).filter((block) => block.resultRefs.some((ref) => ref.runId === executionSource.ref.runId)),
    resultMetrics = resultBlocks.flatMap((block) => block.bindings.map((binding) => binding.metric));
  assert.ok(resultBlocks.length, "assembled manuscript must cite the exact selected Results execution");
  assert.ok(methodText.includes("descriptive-statistics/2.0.0"), "manuscript Methods must name the versioned method");
  assert.ok(methodText.includes(executionSource.ref.methodDigest), "manuscript Methods must retain the method digest");
  assert.ok(methodText.includes(executionSource.preparationCommitment.confirmationDigest), "manuscript Methods must retain the frozen preparation confirmation");
  assert.ok(methodText.includes(executionSource.preparationCommitment.sourceDigest), "manuscript Methods must retain the exact source digest");
  assert.ok(methodText.includes(executionSource.preparationCommitment.snapshotDigest), "manuscript Methods must retain the prepared snapshot digest");
  assert.ok(resultMetrics.includes("median") && resultMetrics.includes("nonmissingRows"), "manuscript must bind the new value statistic and its denominator");
  assert.ok(current.markdown.includes("descriptive-statistics/2.0.0") && current.markdown.includes("median"), "saved manuscript Markdown must expose v2 Methods and its selected metric");
  if (!authorText) {
    const expectedAuthorText = `作者说明：本合成工程仅验证本地材料、准备、执行和结果绑定；不代表真实研究总体。\n\n${"未知单位以外的解释仍需作者判断；未选原始数据附件。".repeat(20)}`,
      discussion = current.manuscript.sections.find((section) => section.kind === "discussion");
    assert.ok(discussion?.blocks.length);
    const discussionId = discussion.blocks[0].id,
      section = panel.locator(".manuscript-section").filter({ hasText: discussionId });
    await section.locator("textarea").first().fill(expectedAuthorText);
    await panel.getByLabel("添加章节类型", { exact: true }).selectOption("custom");
    const custom = panel.locator(".manuscript-section").last();
    await custom.getByLabel("章节标题", { exact: true }).fill("工程验证说明");
    await custom.locator("textarea").fill("这里仅记载合成测试边界，不扩展为科研结论。\n\n|依据|状态|\n|---|---|\n|真实 Python 执行|已验证|\n|真实研究有效性|未知|");
    await panel.getByRole("button", { name: "保存稿件草稿", exact: true }).click();
    await expect.poll(async () => {
      current = await read("manuscript_read", { manuscriptId: item.manuscriptId });
      return current.manuscript.sections.find((candidate) => candidate.kind === "discussion")?.blocks.some((block) => block.text === expectedAuthorText) ?? false;
    }, { timeout: 30000, intervals: [200, 500, 1000] }).toBe(true);
    const savedDiscussion = current.manuscript.sections.find((candidate) => candidate.kind === "discussion");
    assert.ok(savedDiscussion?.blocks.some((block) => block.text === expectedAuthorText), "the author explanation must survive as an exact saved block");
    authorText = expectedAuthorText;
  }
  report[`${slot}AuthorManuscriptText`] = authorText;
  report[`${slot}ManuscriptDraftId`] = current.manuscript.draftId;
  if (slot === "initial") report.initialManuscriptDraftPrepared = true;
  if (current.adoption) {
    report[`${slot}ManuscriptAdoption`] = current.adoption;
    report[`${slot}ManuscriptAdoptionRevisionId`] = current.adoption.revisionId;
  }
  await screenshot(`manuscript-authored-draft-${slot}`);
  const ensureManuscriptDraft = async () => {
    await page.getByRole("button", { name: /^(研究稿件|Research manuscript)$/ }).click();
    await expect(panel).toBeVisible();
    const editor = panel.locator(".manuscript-editor");
    if (!(await editor.getByRole("heading", { name: item.title, exact: true }).count()))
      await panel.getByRole("button", { name: item.title, exact: true }).click();
    await expect(editor.getByRole("heading", { name: item.title, exact: true })).toBeVisible();
  };
  if (handoff) await inspectUi(panel.locator(".manuscript-editor"), "manuscript-draft", ensureManuscriptDraft);
  if (!adopt) {
    await checkpoint("initial-manuscript-saved-before-rule-change");
    return current;
  }
  let adopted = current.adoption ? current : undefined;
  if (!adopted) {
    await panel.getByLabel("采纳理由", { exact: true }).fill("正式采纳包含真实 v2 Results 数值绑定、方法与执行来源的合成工程稿件；仅作为工程验收。");
    await panel.getByRole("button", { name: "准备正式采纳 Review", exact: true }).click();
    await page.waitForURL(/\/project\/reviews\/[^/]+$/);
    const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1)), review = await read("read", reviewId), effect = review.review.effectDraft?.payload ?? review.review.effectDraft;
    assert.equal(review.review.status, "manifest_confirmed");
    await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), [effect.kind], "manuscript-adoption");
    await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
    adopted = await read("manuscript_read", { manuscriptId: item.manuscriptId });
  }
  assert.ok(adopted.adoption);
  report[`${slot}ManuscriptAdoption`] = adopted.adoption;
  report[`${slot}ManuscriptDraftId`] = adopted.manuscript.draftId;
  report[`${slot}ManuscriptAdoptionRevisionId`] = adopted.adoption.revisionId;
  if (slot === "final") {
    report.manuscriptId = item.manuscriptId;
    report.manuscriptAdoption = adopted.adoption;
    report.manuscriptDraftId = adopted.manuscript.draftId;
    report.authorManuscriptText = authorText;
  }
  if (!handoff) {
    await checkpoint("initial-manuscript-adopted-before-rule-change");
    return adopted;
  }
  await (await projectSection(page, "研究稿件")).click();
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "读取已采纳版本", exact: true }).click();
  const adoptedRevisionSelect = panel.getByLabel(/^(选择稿件采纳版本|Choose adopted manuscript revision)$/);
  await expect(adoptedRevisionSelect).toBeVisible();
  await adoptedRevisionSelect.selectOption(adopted.manuscript.draftId);
  await panel.getByRole("button", { name: "生成交接包预览", exact: true }).click();
  const frozen = { manuscriptId: item.manuscriptId, draftId: adopted.manuscript.draftId, artifactId: adopted.adoption.artifactId, revisionId: adopted.adoption.revisionId, attachments: [] },
    preview = await read("manuscript_handoff_preview", frozen),
    indexFile = preview.files.find((file) => file.name === "来源与运行索引.json");
  assert.ok(indexFile);
  const index = JSON.parse(indexFile.text), resultSource = index.results.find((item) => item.ref.runId === report.secondRunId),
    execution = index.executions.find((item) => item.runId === report.secondRunId);
  assert.ok(resultSource, "manuscript must trace the selectively updated Results revision");
  assert.ok(execution, "handoff index must trace the preparation-backed run used by Results");
  assert.equal(resultSource.method.version, "2.0.0");
  assert.equal(resultSource.preparationCommitment.confirmationDigest, report.secondSource.preparationCommitment.confirmationDigest);
  assert.equal(resultSource.preparationCommitment.sourceDigest, report.secondSource.preparationCommitment.sourceDigest);
  assert.equal(resultSource.preparationCommitment.snapshotDigest, report.secondSource.preparationCommitment.snapshotDigest);
  assert.equal(execution.methodVersion, "2.0.0");
  assert.equal(execution.preparation.version, "1.0.0");
  assert.equal(execution.preparation.confirmationDigest, report.secondSource.preparationCommitment.confirmationDigest);
  assert.equal(execution.preparation.sourceDigest, report.secondSource.preparationCommitment.sourceDigest);
  assert.equal(execution.preparation.snapshotDigest, report.secondSource.preparationCommitment.snapshotDigest);
  assert.notEqual(execution.inputSnapshotDigest, execution.preparation.snapshotDigest, "execution input snapshot and preparation snapshot are distinct identities");
  assert.ok(execution.inputs.some((input) => input.originalDigest === report.secondSource.ref.input.originalDigest));
  assert.equal(index.attachments.length, 0, "raw inputs are not copied without an explicit attachment selection");
  report.handoffIndexExecution = execution;
  const ensureHandoffPreview = async () => {
    await ensureManuscriptDraft();
    if (!(await panel.locator(".manuscript-handoff-preview").isVisible().catch(() => false))) {
      const loadHistory = panel.getByRole("button", { name: /^(读取已采纳版本|Load adopted revisions)$/ });
      if (await panel.getByLabel(/^(选择稿件采纳版本|Choose adopted manuscript revision)$/).count() === 0)
        await loadHistory.click();
      const revisionSelect = panel.getByLabel(/^(选择稿件采纳版本|Choose adopted manuscript revision)$/);
      await revisionSelect.selectOption(adopted.manuscript.draftId);
      await panel.getByRole("button", { name: /^(生成交接包预览|Prepare handoff preview)$/ }).click();
    }
    await expect(panel.locator(".manuscript-handoff-preview")).toContainText("来源与运行索引.json");
  };
  await inspectUi(panel.locator(".manuscript-handoff-preview"), "manuscript-handoff", ensureHandoffPreview);
  const output = join(area, "研究稿件交接包.zip"), { unzipSync } = createRequire(join(root, "packages/core/package.json"))("fflate");
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, output);
  await panel.getByRole("button", { name: "用桌面保存对话框导出本地交接包", exact: true }).click();
  await expect(panel).toContainText("已保存并重新核对交接包");
  const archive = unzipSync(await readFile(output));
  assert.deepEqual(Object.keys(archive).sort(), preview.files.map((file) => file.name).sort());
  report.handoffOutput = output;
  await screenshot("handoff-preview");
  await shutdown();
  await launch();
  await pickProject(false);
  const reopened = await read("manuscript_read", { manuscriptId: item.manuscriptId });
  assert.equal(reopened.manuscript.draftId, adopted.manuscript.draftId);
  assert.equal(reopened.adoption.revisionId, adopted.adoption.revisionId);
  assert.ok(reopened.markdown.includes(authorText));
  const reopenedSources = await read("workflow_results_sources", {});
  assert.equal(reopenedSources.sources.length, 2);
  assert.ok(reopenedSources.sources.some((source) => source.ref.runId === report.firstRunId));
  assert.ok(reopenedSources.sources.some((source) => source.ref.runId === report.secondRunId));
  assert.equal(report.syntheticLoopbackRequests, report.writerCalls.length);
  report.reopened = true;
  await screenshot("reopened-manuscript");
  await checkpoint("desktop-acceptance-complete");
};
const appearance = async (en, theme) => {
  await switchLanguage(page, en ? "en" : "zh-CN");
  await openPreferences(page);
  await page.getByRole("radio", { name: theme === "light" ? (en ? "Light" : "浅色") : theme === "dark" ? (en ? "Dark" : "深色") : (en ? "High contrast" : "高对比"), exact: true }).check();
  await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
};
const inspectUi = async (target, name, ensureVisible) => {
  report.viewports ??= [];
  for (const en of [false, true]) {
    for (const theme of ["light", "dark", "high_contrast"]) {
      await appearance(en, theme);
      for (const width of [1100, 1440]) {
        if (report.viewports?.some((item) => item.name === name && item.en === en && item.theme === theme && item.requestedWidth === width)) continue;
        if (ensureVisible && !(await target.isVisible().catch(() => false))) await ensureVisible();
        await app.evaluate(({ BrowserWindow }, width) => {
          const window = BrowserWindow.getAllWindows()[0];
          window.unmaximize(); window.setContentSize(width, 980);
        }, width);
        await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await expect(target).toBeVisible();
        const dimensions = await page.evaluate(() => ({
          width: innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          fontSize: window.getComputedStyle(document.documentElement).fontSize,
        }));
        assert.ok(dimensions.scrollWidth <= dimensions.clientWidth + 2, `${name}_overflow_${en}_${theme}_${width}:${JSON.stringify(dimensions)}`);
        assert.ok(Number.parseFloat(dimensions.fontSize) >= 32, `${name}_200_percent_text_not_applied`);
        report.viewports.push({ name, en, theme, requestedWidth: width, ...dimensions });
        await target.scrollIntoViewIfNeeded();
        if (width === 1100) await screenshot(`${name}-${en ? "en" : "zh"}-${theme}-200`);
        await target.focus().catch(() => {});
        await page.keyboard.press("Tab");
        assert.ok(await page.evaluate(() => document.activeElement !== document.body), `${name}_keyboard_focus_lost`);
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      }
    }
  }
  await appearance(false, "light");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 980));
  if (ensureVisible && !(await target.isVisible().catch(() => false))) await ensureVisible();
};

try {
  await launch();
  await pickProject(!report.created);
  if (process.argv.includes("--inspect-final-manuscript")) {
    const current = await read("manuscript_read", { manuscriptId: report.finalManuscriptId });
    report.inspectedFinalManuscript = {
      draftId: current.manuscript.draftId,
      discussionBlocks: current.manuscript.sections.find((section) => section.kind === "discussion")?.blocks.map((block) => ({ id: block.id, text: block.text })) ?? [],
      markdown: current.markdown,
    };
    report.stage = "existing-final-manuscript-inspected";
    await checkpoint(report.stage);
  } else if (process.argv.includes("--inspect-reproduction")) {
    const listing = await read("reproduction_list", {}),
      groups = listing.groups.filter((entry) => entry.contract.title === "合成中位数工程对照"),
      exactRun = await read("agent_read", { runId: report.firstRunId });
    report.inspectedReproduction = await Promise.all(groups.map(async (group) => ({
      group,
      detail: await read("reproduction_read", { contractId: group.id }),
    })));
    report.inspectedW04SourceRun = { runId: report.firstRunId, workflow: exactRun.run.scope.workflow };
    report.stage = "existing-reproduction-inspected";
    await checkpoint(report.stage);
  } else if (process.argv.includes("--inspect-manuscript")) {
    report.inspectedInitialManuscript = await read("manuscript_read", { manuscriptId: report.initialManuscriptId });
    report.stage = "existing-manuscript-inspected";
    await checkpoint(report.stage);
  } else if (process.argv.includes("--inspect-results-run")) {
    report.diagnosticPriorFailure ??= report.failure;
    delete report.failure;
    delete report.visibleFailure;
    const rows = await read("agent_list"),
      targetRuns = rows.filter((run) => run.goal.startsWith("只使用真实 v2 输出中的中位数和来源方法信息，工程验收版本 1。"));
    report.inspectedResultsRuns = await Promise.all(targetRuns.map(async (run) => {
      const detail = await read("agent_read", { runId: run.id });
      return {
        runId: run.id,
        listStatus: run.status,
        goal: run.goal,
        grantRevision: detail.run?.grantRevision,
        goalRevision: detail.run?.goalRevision,
        lastError: detail.run?.lastError ?? detail.run?.lastFailure ?? null,
        run: detail.run,
        tasks: detail.tasks,
        attempts: detail.attempts,
      };
    }));
    report.stage = "existing-results-run-inspected";
    await checkpoint(report.stage);
  } else {
  report.created = true;
  if (!report.materialsAdded) {
    await addMaterial("合成观测数据.csv", csv);
    await addMaterial("合成论文目标.md", "合成工程目标：描述性统计中位数为2.0 points。\n目标仅供本地工程验证，不代表任何真实论文或人群。\n");
    report.materialsAdded = true;
    await checkpoint("materials-adopted");
  }
  const materials = await read("materials"),
    data = materials.artifacts.find((artifact) => artifact.title === "合成观测数据.csv"),
    paper = materials.artifacts.find((artifact) => artifact.title === "合成论文目标.md");
  assert.ok(data && paper);
  report.dataArtifactId = data.id;
  report.dataRevisionId = data.activeRevisionId;
  report.paperArtifactId = paper.id;
  report.paperRevisionId = paper.activeRevisionId;

  let firstRun = report.firstRunId
    ? { runId: report.firstRunId, source: report.firstSource, preparation: report.firstPreparation }
    : await completeAnalysisRun("subject_group_value_keep_first", 1);
  report.firstRunId = firstRun.runId;
  report.firstSource ??= firstRun.source;
  report.firstPreparation ??= firstRun.preparation;
  if (!report.firstSource) {
    const sourceCatalog = await read("workflow_results_sources", {});
    report.firstSource = sourceCatalog.sources.find((source) => source.ref.runId === report.firstRunId);
  }
  assert.ok(report.firstSource);
  report.runs ??= [];
  if (!report.runs.some((run) => run.runId === report.firstRunId)) report.runs.push({ runId: report.firstRunId, duplicateRule: "subject_group_value_keep_first" });
  await checkpoint("first-isolated-python-run");

  if (!report.firstResults) {
    report.firstResults = await createResults(report.firstRunId, report.firstSource, 1);
    await checkpoint("first-results-adopted");
  }
  if (!report.initialManuscriptDraftPrepared) {
    await createManuscriptAndHandoff(report.firstResults.artifact, {
      title: "同一合成研究稿件初版",
      handoff: false,
      adopt: false,
      slot: "initial",
    });
  }
  const secondRun = report.secondRunId
    ? { runId: report.secondRunId, source: report.secondSource, preparation: report.secondPreparation }
    : await completeAnalysisRun("keep_all", 2);
  report.secondRunId = secondRun.runId;
  report.secondSource ??= secondRun.source;
  report.secondPreparation ??= secondRun.preparation;
  report.runs.push({ runId: report.secondRunId, duplicateRule: "keep_all" });
  await checkpoint("second-isolated-python-run");
  report.updatedResultsArtifact ??= await selectivelyUpdateResults(report.firstResults.runId, report.secondSource, report.firstResults.artifact);
  await checkpoint("results-selective-update-adopted");

  const initialManuscript = await read("manuscript_read", { manuscriptId: report.initialManuscriptId });
  assert.equal(initialManuscript.manuscript.draftId, report.initialManuscriptDraftId, "pre-change manuscript identity remains unchanged");
  const initialAuthorBlock = initialManuscript.manuscript.sections.find((section) => section.kind === "discussion")?.blocks.find((block) => block.text === report.initialAuthorManuscriptText);
  assert.ok(initialAuthorBlock, "pre-change author explanation remains attached to the original manuscript");
  if (report.initialManuscriptAdoptionRevisionId)
    assert.equal(initialManuscript.adoption.revisionId, report.initialManuscriptAdoptionRevisionId, "pre-change adopted manuscript revision remains unchanged");
  else assert.equal(initialManuscript.adoption, null, "the preserved pre-change draft is not misreported as adopted");
  report.initialManuscriptPreservedAfterPreparationChange = true;
  await checkpoint("initial-manuscript-preserved-after-preparation-change");

  if (!report.reproductionComparison) await createReproductionComparison(report.firstSource);
  if (!report.handoffOutput || !report.reopened)
    await createManuscriptAndHandoff(report.updatedResultsArtifact);
  report.viewports = [...new Map((report.viewports ?? []).map((item) => [
    `${item.name}|${item.en}|${item.theme}|${item.requestedWidth}`,
    item,
  ])).values()];
  report.keyboardScrollChecks = [...new Map((report.keyboardScrollChecks ?? []).map((item) => [item.name, item])).values()];
  assert.ok(report.firstRunId && report.secondRunId && report.firstRunId !== report.secondRunId, "two separate preparation versions must have distinct real Runs");
  assert.ok(report.reproductionComparison?.rows.some((row) => row.rawActual === 2 && row.actual === 2 && row.judgment === "within_tolerance"), "W04 must compare the first completed Run's actual median output");
  assert.ok(report.w04MappingSaveOutcome === "saved" || report.w04MappingSaveOutcome === "saved-before-resume", "the formal W04 target must retain its median mapping");
  assert.ok(report.selectiveUpdatePreservedAuthorText && report.initialManuscriptPreservedAfterPreparationChange, "selective Results update must preserve unselected explanation and the prior manuscript identity");
  assert.ok(report.manuscriptAdoption && report.manuscriptId && report.manuscriptDraftId, "the final manuscript must have a formal adoption receipt");
  assert.ok(report.handoffIndexExecution?.methodVersion === "2.0.0" && report.handoffIndexExecution.preparation?.snapshotDigest === report.secondSource.preparationCommitment.snapshotDigest, "the handoff index must trace the second Run's exact v2 preparation");
  assert.ok(report.handoffOutput && report.reopened, "the accepted handoff ZIP must be exported and the project reopened");
  const finalZip = createRequire(join(root, "packages/core/package.json"))("fflate").unzipSync(await readFile(report.handoffOutput));
  assert.ok(finalZip["来源与运行索引.json"], "the exported ZIP must contain the verified provenance index");
  report.passed = true;
  report.completedAt = new Date().toISOString();
  delete report.remainingStage;
  await checkpoint("desktop-acceptance-complete");
  }
} catch (error) {
  report.failure = String(error);
  report.fixtureError = fixtureError;
  if (page && !page.isClosed()) {
    report.visibleFailure = await page.locator("body").innerText().catch(() => "unavailable");
    await screenshot("failure").catch(() => {});
  }
  throw error;
} finally {
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  await shutdown();
  writerServer.closeAllConnections();
  await new Promise((done) => writerServer.close(done));
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  process.stdout.write(`${reportPath}\n`);
}
