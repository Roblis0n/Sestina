import { projectSection, ensureTaskWorkflow, showTaskList, ensureMaterialMode, openPreferences, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect as baseExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// Built Electron acceptance. Mutations and confirmations originate in the UI;
// only native file-picker return values are substituted. No model or fixture
// service is started. Checkpoints preserve completed analyses across retries.
const expect = baseExpect.configure({ timeout: 45_000 });
const root = resolve(import.meta.dirname, "../..");
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const smoke = process.argv.includes("--smoke");
const boundary = process.argv.includes("--boundary-only");
const tableOnly = process.argv.includes("--table-check");
const area = resolve(option("area") ?? join(root, ".tmp/agent-cycle/welch-20261027"));
const project = join(area, "合成 Welch 研究项目"), profile = join(area, "profile"), output = join(area, "交付样例"), reportPath = join(area, "report.json");
const filename = "合成两组数据.csv", ref = "参照组—合成研究样本", cmp = "比较组—合成研究样本与较长标签";
const csv = (v) => boundary
  ? ["subject_id,condition,score", `c1,${ref},2`, `c2,${ref},2`, `c3,${ref},2`, `t1,${cmp},4`, `t2,${cmp},4`, `t3,${cmp},4`, `t4,${cmp},4`, `t5,${cmp},NA`, "x1,其他组,50"].join("\n") + "\n"
  : ["subject_id,condition,score", `c1,${ref},1`, `c2,${ref},2`, `c3,${ref},4`, `t1,${cmp},${v ? 5 : 3}`, `t2,${cmp},6`, `t3,${cmp},8`, `t4,${cmp},12`, `t5,${cmp},NA`, "x1,其他组,50"].join("\n") + "\n";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
await mkdir(project, { recursive: true }); await mkdir(output, { recursive: true });
const report = await readFile(reportPath, "utf8").then(JSON.parse, () => ({ passed: false, stage: "new", area, project, output, runs: [], screenshots: [], errors: [], externalRequests: [], pids: [] }));
if (smoke) assert.ok(report.run1 && report.run2 && report.manuscript3 && report.finalManuscript && report.finalExport && report.appearanceComplete && (report.appearance?.length ?? 0) >= 60 && report.authorEditedUpdate, "read_only_smoke_requires_completed_acceptance");
if (tableOnly) assert.ok(report.projectCreated && report.run2 && report.figure2, "table_check_requires_completed_sources");
if (report.failure) { (report.previousFailures ??= []).push({ stage: report.stage, failure: report.failure }); delete report.failure; }
report.passed = false;
const checkpoint = async (stage) => { report.stage = stage; await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n"); process.stdout.write(`${stage}\n`); };
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const require = createRequire(join(root, "apps/desktop/package.json"));
const { unzipSync } = createRequire(join(root, "packages/core/package.json"))("fflate");
let app, page;
const reads = new Set(["materials", "material_source", "agent_list", "agent_read", "agent_preview", "agent_candidate", "workflow_results_sources", "workflow_results_read", "workflow_read", "figures_list", "figures_read", "figures_preview", "manuscripts", "manuscript_read", "manuscript_check_updates", "manuscript_handoff_preview", "read"]);
const read = async (action, input) => {
  assert.ok(reads.has(action), `read_only_action_required:${action}`);
  return page.evaluate(async ({ action, input }) => {
    const state = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const result = await window.sestinaDesktop.commands[action]({ action, projectId: state.projectId, sessionGeneration: state.sessionGeneration, ...(action === "read" ? { reviewId: input } : input ? { input } : {}) });
    if (!result.ok) throw Error(JSON.stringify(result.error));
    return result.value;
  }, { action, input });
};
const launch = async (create) => {
  app = await _electron.launch({ executablePath: require("electron"), chromiumSandbox: true, args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"], env });
  report.pids.push({ pid: app.process().pid, at: new Date().toISOString() });
  page = await app.firstWindow(); page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => report.errors.push(`renderer:${error.message}`));
  page.on("request", (request) => { const url = request.url(); if (/^https?:/u.test(url) && !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/u.test(url)) report.externalRequests.push(url); });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await expect(page.locator(".language-screen").or(page.getByRole("button", { name: /^(偏好设置|Preferences)$/u })).first()).toBeVisible();
  await switchLanguage(page, "zh-CN");
  await expect(page.getByRole("button", { name: "偏好设置", exact: true })).toBeVisible();
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  if (create) {
    await page.getByText("在此文件夹创建项目", { exact: true }).click();
    await page.getByLabel("项目名称", { exact: true }).fill("合成 Welch 研究项目");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建项目", exact: true }).click();
  } else await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect((await projectSection(page, "研究任务"))).toBeVisible({ timeout: 60_000 });
};
const shutdown = async () => {
  if (!app) return;
  const current = app; app = undefined;
  await current.evaluate(({ app: instance }) => instance.exit(0)).catch(() => {});
  await current.close().catch(() => {});
};
const shot = async (name, target = page) => {
  const png = await app.evaluate(async ({ BrowserWindow }, url) => {
    const win = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL() === url);
    if (!win) throw Error("capture_window_missing");
    return (await win.capturePage()).toPNG().toString("base64");
  }, target.url());
  const path = join(area, `${name}.png`); await writeFile(path, Buffer.from(png, "base64"));
  if (!report.screenshots.includes(path)) report.screenshots.push(path);
};
const trusted = async (trigger, expected, label) => {
  const pending = app.waitForEvent("window", { timeout: 30_000 }); await trigger();
  const modal = await pending; await modal.waitForURL(/trusted-preview\.html$/);
  for (const text of expected) await expect(modal.locator("pre")).toContainText(text);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  await shot(label, modal); await modal.locator("#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
};
const approveReview = async (label) => {
  await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const id = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const review = await read("read", id), effect = review.review.effectDraft?.payload ?? review.review.effectDraft;
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), [effect.kind], label);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  return { reviewId: id, effect };
};
const importData = async (ordinal, target) => {
  const folder = join(area, `输入-${ordinal}`), path = join(folder, filename), text = csv(ordinal === 2);
  await mkdir(folder, { recursive: true }); await writeFile(path, text, "utf8");
  await (await projectSection(page, "材料与来源")).click();
  await app.evaluate(({ dialog }, filePath) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] }); }, path);
  await ensureMaterialMode(page, "file"); await page.getByRole("button", { name: "选择本地文件", exact: true }).click();
  const row = page.locator(".kernel-review-list > li").filter({ has: page.locator("strong", { hasText: filename }) }).last();
  if (target) await page.getByLabel("采纳方式").selectOption(target.id);
  await row.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await approveReview(`input-${ordinal}-adoption`);
  const materials = await read("materials"), artifact = target ? materials.artifacts.find((item) => item.id === target.id) : materials.artifacts.find((item) => item.title === filename);
  assert.ok(artifact?.activeRevisionId); const source = await read("material_source", { artifactId: artifact.id, revisionId: artifact.activeRevisionId });
  assert.equal(source.material.original.digest, sha(text));
  assert.equal(await readFile(path, "utf8"), text);
  if (target) assert.notEqual(artifact.activeRevisionId, target.activeRevisionId);
  return { artifact, source, path };
};
const selectRun = async (runId) => {
  await (await projectSection(page, "研究任务")).click();
  const discard = page.getByRole("dialog").getByRole("button", { name: "放弃修改并离开", exact: true });
  if (await discard.count()) await discard.click();
  const runs = await read("agent_list"), index = runs.findIndex((run) => run.id === runId);
  assert.ok(index >= 0); await showTaskList(page); await page.getByRole("region", { name: "研究任务", exact: true }).locator(".task-browser__list > ul > li > button").nth(index).click();
  await expect(page.getByRole("heading", { name: runs[index].goal, exact: true })).toBeVisible();
};
const inspectRun = async (runId) => {
  const records = new Map(); let before, latest;
  for (let i = 0; i < 20; i++) {
    const detail = await read("agent_read", { runId, ...(before === undefined ? {} : { before }) });
    latest ??= detail;
    for (const record of [...detail.records, ...(detail.highlights ?? [])]) records.set(`${record.kind}:${record.id}`, record);
    if (detail.olderBefore === null) return { ...latest, records: [...records.values()] };
    assert.notEqual(detail.olderBefore, before); before = detail.olderBefore;
  }
  throw Error("run_ledger_page_limit");
};
const candidateText = async (runId, candidateId, expectedDigest) => {
  let text = "", offset = 0;
  for (let i = 0; i < 64; i++) {
    const chunk = await read("agent_candidate", { runId, candidateId, offset, limit: 6000 });
    assert.equal(chunk.offset, offset); text += chunk.text;
    if (chunk.nextOffset === null) { assert.equal(sha(text), expectedDigest); return text; }
    assert.ok(chunk.nextOffset > offset); offset = chunk.nextOffset;
  }
  throw Error("candidate_page_limit");
};
const verifyActualRun = async (run, ordinal) => {
  const detail = await inspectRun(run.runId);
  assert.equal(detail.run.status, "completed"); assert.equal(detail.budget.requests, 0);
  assert.equal(detail.records.filter((record) => record.kind === "attempt" && record.payload.type === "provider").length, 0);
  const jobs = detail.records.filter((record) => record.kind === "attempt" && record.payload.type === "tool" && record.payload.requestId === `analysis:g${detail.run.goalRevision}`);
  assert.equal(jobs.length, 1); assert.equal(jobs[0].payload.state, "settled");
  const output = detail.records.find((record) => record.kind === "candidate" && record.id === run.source.ref.output.candidateId);
  assert.ok(output); assert.equal(output.payload.name, "statistics.json"); assert.equal(output.payload.digest, run.source.ref.output.digest);
  const text = await candidateText(run.runId, output.id, output.payload.digest), parsed = JSON.parse(text);
  assert.deepEqual(parsed.welch, run.source.statistics.welch);
  assert.deepEqual(parsed.groups, run.source.statistics.groups);
  const path = join(area, `真实分析-${ordinal}-statistics.json`);
  if (smoke) assert.equal(sha(await readFile(path)), output.payload.digest);
  else await writeFile(path, text, "utf8");
  return { runId: run.runId, jobAttemptId: jobs[0].id, sourceId: run.source.sourceId, outputPath: path, outputDigest: output.payload.digest, outputBytes: Buffer.byteLength(text), modelAttempts: 0, budgetRequests: 0 };
};
const analysis = async (ordinal, data) => {
  const goal = `Welch 合成验收 ${ordinal}：明确独立样本与有序比较`;
  let run = (await read("agent_list")).find((item) => item.goal === goal);
  if (!run) {
    await (await projectSection(page, "研究任务")).click();
    await ensureTaskWorkflow(page, "research"); const form = page.locator("#research-workflow-inputs");
    if (!(await form.evaluate((element) => element.open))) await form.locator("summary").first().click();
    await form.getByLabel("工作流", { exact: true }).selectOption("analysis");
    await form.getByLabel("研究目的（可选）", { exact: true }).fill(goal);
    await form.getByLabel("输入数据版本", { exact: true }).selectOption(data.artifact.activeRevisionId);
    await form.getByLabel("数据格式", { exact: true }).selectOption("csv");
    await form.getByLabel("分析方法", { exact: true }).selectOption("welch-two-sample");
    await form.getByTestId("analysis-preview-source").click();
    await form.getByLabel("数值变量", { exact: true }).selectOption("score");
    await form.getByLabel("主体标识（可选）", { exact: true }).selectOption("subject_id");
    await form.getByLabel("分组变量（必选）", { exact: true }).selectOption("condition");
    await form.getByLabel("数值变量含义", { exact: true }).fill("合成观察分数");
    await form.getByLabel("数值单位", { exact: true }).fill("points");
    await form.getByLabel("分组变量含义", { exact: true }).fill("合成参与者所属的参照组、比较组或其他组");
    await form.getByLabel("观察单位", { exact: true }).fill("单条参与者观测");
    await form.getByLabel("样本单位", { exact: true }).fill("独立合成参与者");
    await form.getByLabel("参照组（确切值）", { exact: true }).fill(ref);
    await form.getByLabel("比较组（确切值）", { exact: true }).fill(cmp);
    await form.getByLabel("独立性判断依据", { exact: true }).fill("每个合成参与者仅出现一次，分组互斥，无已知配对、重复或聚类；这是研究者判断。");
    await form.getByRole("checkbox", { name: /我判断两个样本相互独立/ }).check();
    await form.getByLabel("score 缺失标记", { exact: true }).fill("NA");
    await form.getByTestId("analysis-preview-preparation").click();
    await expect(form.getByTestId("analysis-confirm-preparation")).toBeVisible();
    await expect(form.getByRole("region", { name: "两组样本流", exact: true })).toContainText("其他或缺失组别记录，不进入检验: 1");
    await form.getByTestId("analysis-confirm-preparation").locator("input").check();
    await shot(`analysis-${ordinal}-preparation`);
    await form.getByTestId("analysis-create-run").click();
    await expect.poll(async () => (await read("agent_list")).some((item) => item.goal === goal)).toBe(true);
    run = (await read("agent_list")).find((item) => item.goal === goal);
    report.runs.push({ ordinal, runId: run.id, stage: "created" }); await checkpoint(`run-${ordinal}-created`);
  }
  await selectRun(run.id);
  let detail = await read("agent_read", { runId: run.id });
  if (detail.run.status === "draft") {
    const preview = await read("agent_preview", { runId: run.id });
    assert.equal(preview.analysisPlan.method.id, "welch-two-sample"); assert.equal(preview.analysisPlan.backend, "isolated_python");
    await trusted(() => page.getByRole("button", { name: "批准任务范围", exact: true }).click(), ["isolated_python", preview.analysisPlan.codeDigest], `run-${ordinal}-grant`);
    await expect(page.getByRole("button", { name: "开始任务", exact: true })).toBeVisible();
    detail = await read("agent_read", { runId: run.id });
  }
  if (detail.run.status === "ready") await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect.poll(async () => (await read("agent_read", { runId: run.id })).run.status, { timeout: 120_000, intervals: [500, 1000, 2000] }).toBe("completed");
  const sources = (await read("workflow_results_sources", {})).sources, source = sources.find((item) => item.ref.runId === run.id);
  assert.ok(source, "Real completed analysis must have a verified Results projection");
  assert.equal(source.method.id, "welch-two-sample");
  assert.equal(source.dataDictionary.condition, "合成参与者所属的参照组、比较组或其他组");
  assert.equal(source.statistics.welch.referenceGroup, ref); assert.equal(source.statistics.welch.comparisonGroup, cmp);
  assert.equal(source.statistics.welch.sampleFlow.unselectedRows, 1); assert.equal(source.statistics.welch.sampleFlow.missingValueRows, 1);
  if (boundary) {
    assert.equal(source.statistics.welch.status, "not_estimable");
    assert.equal(source.statistics.welch.reason, "both_zero_variance");
    for (const key of ["estimate", "standardError", "degreesOfFreedom", "t", "pTwoSided"]) assert.equal(source.statistics.welch[key], null);
    assert.deepEqual(source.statistics.welch.ci95, { lower: null, upper: null });
    assert.deepEqual(source.statistics.groups.map((group) => [group.nonmissingRows, group.mean, group.sampleStandardDeviation]), [[3, 2, 0], [4, 4, 0]]);
  } else assert.equal(source.statistics.welch.status, "estimable");
  const proof = await verifyActualRun({ runId: run.id, source }, ordinal);
  const record = report.runs.find((item) => item.runId === run.id); if (record) record.stage = "completed";
  await shot(`analysis-${ordinal}-completed`); return { runId: run.id, source, proof };
};
const resultsPanel = async () => {
  await (await projectSection(page, "研究任务")).click();
  const discard = page.getByRole("dialog").getByRole("button", { name: "放弃修改并离开", exact: true });
  if (await discard.count()) await discard.click();
  await ensureTaskWorkflow(page, "results"); const panel = page.locator("details.results-workflow");
  if (!(await panel.evaluate((element) => element.open))) await panel.locator("summary").first().click();
  await panel.getByRole("button", { name: "刷新实际结果", exact: true }).click();
  return panel;
};
const createLocalResults = async (run, slot, authorEdit = false) => {
  const panel = await resultsPanel(), goal = authorEdit ? "合成 Welch 结果：作者改写后选择性更新验证" : "合成 Welch 结果：报告明确方向、区间和局限";
  await panel.getByLabel("选择分析作业和输出", { exact: true }).selectOption(run.source.sourceId);
  await expect(panel.getByRole("region", { name: "Welch 已核验结果", exact: true })).toContainText(cmp);
  await panel.getByLabel("Results 写作目标", { exact: true }).fill(goal);
  await panel.getByRole("button", { name: "生成本地结果表与观察稿", exact: true }).click();
  const editor = panel.locator("section.results-draft");
  await expect(editor.getByLabel("结果表（完整口径块）", { exact: true })).toBeVisible();
  await expect(editor).toContainText(cmp);
  if (authorEdit) {
    const observation = editor.getByLabel("观察结果", { exact: true });
    await observation.fill((await observation.inputValue()) + " 作者补充：此观察仅针对合成样本，具体解释仍待复核。");
    await expect(editor).toContainText("文字已修改，原有数值与语境绑定待校准");
  }
  await editor.getByRole("button", { name: "保存 Results 草稿并查看完整差异", exact: true }).click();
  await expect(editor.getByText("完整 Markdown 成果预览", { exact: true })).toBeVisible();
  let drafts;
  await expect.poll(async () => { drafts = (await read("workflow_results_sources", {})).localDrafts ?? []; return drafts.some((item) => item.sourceId === run.source.sourceId && item.writingGoal === goal); }).toBe(true);
  const draft = drafts.find((item) => item.sourceId === run.source.sourceId && item.writingGoal === goal);
  assert.ok(draft); const view = await read("workflow_results_read", { runId: draft.runId, candidateId: draft.candidateId });
  assert.ok(view.bindings.some((item) => item.metric === "meanDifference" && item.contrast?.comparisonGroup === cmp && item.contrast?.referenceGroup === ref));
  report[`${slot}Draft`] = draft; await checkpoint(`${slot}-draft-saved`);
  await editor.getByLabel("Results 采纳理由", { exact: true }).fill("核对真实运行、组方向与绑定；合成工程验收，研究解释仍由作者判断。");
  await editor.getByRole("button", { name: "将 Results 送入正式审议", exact: true }).click();
  await approveReview(`${slot}-results-adoption`);
  const artifacts = (await read("materials")).artifacts, artifact = artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.results?.candidateId === draft.candidateId));
  assert.ok(artifact, "Adopted local Results artifact must retain the exact candidate");
  return { draft, artifact, view };
};
const openLocalResults = async (draft) => {
  const panel = await resultsPanel();
  await panel.getByLabel("恢复本地 Results 草稿", { exact: true }).selectOption(`${draft.runId}\u001f${draft.candidateId}`);
  await panel.getByRole("button", { name: "打开所选本地草稿", exact: true }).click();
  const editor = panel.locator("section.results-draft");
  await expect(editor.getByLabel("结果表（完整口径块）", { exact: true })).toBeVisible();
  return editor;
};
const updateLocalResults = async (original, next) => {
  const editor = await openLocalResults(original.draft);
  const details = editor.locator("details").filter({ hasText: "新分析结果" }).first();
  if (!(await details.evaluate((element) => element.open))) await details.locator("summary").click();
  await editor.getByRole("button", { name: "载入可比较实际结果", exact: true }).click();
  await editor.locator("label").filter({ hasText: "已采纳稿件基线" }).locator("select").selectOption(original.artifact.activeRevisionId);
  await editor.getByLabel("另一份实际分析结果", { exact: true }).selectOption(next.source.sourceId);
  await editor.getByRole("button", { name: "比较结果与稿件影响", exact: true }).click();
  const comparison = editor.locator(".results-comparison"); await expect(comparison).toBeVisible();
  const scope = comparison.getByRole("group", { name: "选择 Results 更新范围", exact: true });
  for (const label of await scope.locator("label").all()) { const box = label.getByRole("checkbox"); if (/结果表/.test(await label.innerText())) await box.check(); else await box.uncheck(); }
  assert.equal(await scope.getByRole("checkbox", { checked: true }).count(), 1);
  await shot("results-selective-comparison");
  await editor.getByRole("button", { name: "生成所选更新的完整预览", exact: true }).click();
  if (original.view.blocks.some((block) => block.text.includes("作者补充：此观察仅针对合成样本"))) {
    const originalBlock = original.view.blocks.find((block) => block.text.includes("作者补充：此观察仅针对合成样本"));
    await expect(editor.getByLabel("观察结果", { exact: true })).toHaveValue(originalBlock.text);
    const after = await read("workflow_results_read", { runId: original.draft.runId, candidateId: original.draft.candidateId });
    const preserved = after.blocks.find((block) => block.id === originalBlock.id);
    assert.equal(preserved.text, originalBlock.text); assert.equal(preserved.bindingStatus, "needs_calibration");
    report.authorRewritePreserved = { blockId: preserved.id, text: preserved.text, bindingStatus: preserved.bindingStatus, selectedUpdate: "results-table" };
  }
  await editor.getByLabel("Results 采纳理由", { exact: true }).fill("只更新所选结果表，保留其他正文和研究者解释。");
  await editor.getByRole("button", { name: "将 Results 送入正式审议", exact: true }).click();
  const review = await approveReview("results-selective-adoption");
  assert.equal(review.effect.kind, "append_revision"); assert.equal(review.effect.artifactId, original.artifact.id);
  const updated = (await read("materials")).artifacts.find((item) => item.id === original.artifact.id);
  assert.ok(updated && updated.activeRevisionId !== original.artifact.activeRevisionId); return updated;
};
const createFigure = async (run, slot, previous) => {
  const workflow = await resultsPanel(), panel = workflow.getByRole("region", { name: "科研结果图形", exact: true });
  await panel.getByRole("button", { name: "读取图形草稿与已采纳版本", exact: true }).click();
  if (previous) await panel.getByLabel("从确切已采纳图形开始修改／比较", { exact: true }).selectOption(`${previous.adoption.artifactId}\u001f${previous.adoption.revisionId}`);
  await panel.getByLabel("图形 Results 来源", { exact: true }).selectOption(run.source.sourceId);
  await expect(panel.getByLabel("图形指标", { exact: true })).toHaveValue("meanDifference");
  await panel.getByLabel("图形显示精度", { exact: true }).fill(previous ? "3" : "2");
  await panel.getByLabel("图形标题", { exact: true }).fill(`合成 Welch 均值差及 95% CI ${slot}`);
  await panel.getByLabel("替代文本", { exact: true }).fill(`${cmp} 减 ${ref} 的均值差，区间为 95% 置信区间，零线为参考。`);
  await panel.getByRole("button", { name: "生成／重新核对图形预览", exact: true }).click();
  await expect.poll(async () => (await panel.locator(".results-figure-preview").count()) + (await panel.getByRole("alert").count())).toBeGreaterThan(0);
  if (await panel.getByRole("alert").count()) {
    const layout = await panel.getByLabel("图形版式", { exact: true }).inputValue();
    const settings = { sourceId: run.source.sourceId, metric: "meanDifference", ...(layout === "welch-publication/1" ? { layoutVersion: layout } : {}), groups: [{ identity: { kind: "overall" }, label: `${cmp} − ${ref}` }], showSampleStandardDeviation: false, precision: previous ? 3 : 2, title: `合成 Welch 均值差及 95% CI ${slot}`, caption: previous?.document.spec.caption ?? "", altText: `${cmp} 减 ${ref} 的均值差，区间为 95% 置信区间，零线为参考。`, authorExplanation: previous?.document.spec.authorExplanation ?? "" };
    const raw = await read("figures_preview", { sourceId: run.source.sourceId, settings });
    const path = join(area, `${slot}-raw-figure-preview.json`); await writeFile(path, JSON.stringify(raw, null, 2));
    throw Error(`figure_client_rejected_projection:${await panel.getByRole("alert").innerText()}; raw=${path}`);
  }
  await expect(panel.locator(".results-figure-preview img")).toBeVisible();
  await expect(panel.getByRole("region", { name: "均值差及置信区间原始数值", exact: true })).toContainText(cmp);
  await shot(`${slot}-figure-preview`);
  await panel.getByRole("button", { name: "保存为新的不可变图形草稿版本", exact: true }).click();
  await panel.getByLabel("图形采纳 Review 理由", { exact: true }).fill("核对冻结来源、方向和 95% 区间；合成工程验收。");
  const list = await read("figures_list", {}), selected = list.figures.find((item) => item.title === `合成 Welch 均值差及 95% CI ${slot}`); assert.ok(selected);
  await panel.getByRole("button", { name: "准备图形正式采纳 Review", exact: true }).click();
  await approveReview(`${slot}-figure-adoption`);
  const saved = await read("figures_read", { figureId: selected.figureId, draftId: selected.draftId });
  assert.ok(saved.adoption); assert.equal(saved.document.spec.kind, "welch-mean-difference-ci");
  assert.equal(saved.document.spec.sourceId, run.source.sourceId);
  assert.equal(saved.document.plotData.points[0].contrastInterval.lower, run.source.statistics.welch.ci95.lower);
  if (saved.document.spec.layoutVersion === "welch-publication/1") assert.equal(saved.document.assets.png.width, 960);
  return saved;
};
const exportFigure = async (figure, slot) => {
  const workflow = await resultsPanel(), panel = workflow.getByRole("region", { name: "科研结果图形", exact: true });
  await panel.getByRole("button", { name: "读取图形草稿与已采纳版本", exact: true }).click();
  await panel.getByLabel("从确切已采纳图形开始修改／比较", { exact: true }).selectOption(`${figure.adoption.artifactId}\u001f${figure.adoption.revisionId}`);
  const paths = {};
  for (const format of ["svg", "png"]) {
    const path = join(output, `${slot}.${format}`);
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, path);
    await panel.getByRole("button", { name: `导出确切已采纳 ${format.toUpperCase()}`, exact: true }).click();
    await expect(panel).toContainText(`已保存并核验 · ${format.toUpperCase()}`);
    const bytes = await readFile(path); assert.equal(sha(bytes), figure.document.assets[format].digest);
    const image = await app.evaluate(async ({ BrowserWindow }, filePath) => {
      const win = new BrowserWindow({ width: 1480, height: 980, show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      try {
        await win.loadFile(filePath); win.showInactive();
        await win.webContents.executeJavaScript("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))");
        const dimensions = await win.webContents.executeJavaScript("document.documentElement.tagName === 'svg' ? [Number(document.documentElement.getAttribute('width')), Number(document.documentElement.getAttribute('height'))] : [document.images[0]?.naturalWidth, document.images[0]?.naturalHeight]");
        return { dimensions, png: (await win.capturePage()).toPNG().toString("base64") };
      } finally { win.destroy(); }
    }, path);
    assert.ok(image.dimensions[0] > 0 && image.dimensions[1] > 0);
    const screenshot = `${path}.opened.png`; await writeFile(screenshot, Buffer.from(image.png, "base64")); report.screenshots.push(screenshot);
    paths[format] = { path, digest: sha(bytes), dimensions: image.dimensions, screenshot };
  }
  return paths;
};
const manuscriptPanel = () => page.getByRole("region", { name: /^(研究稿件|Research manuscript)$/, exact: true });
const openManuscript = async (id) => {
  await (await projectSection(page, "研究稿件")).click();
  const panel = manuscriptPanel(); await expect(panel).toBeVisible();
  if (id) {
    const entry = (await read("manuscripts")).manuscripts.find((item) => item.manuscriptId === id); assert.ok(entry);
    await panel.locator(".manuscript-list").getByRole("button", { name: entry.title, exact: true }).click();
    await expect(panel.getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
  }
  return panel;
};
const createManuscript = async (results, figure, title = "合成 Welch 均值差及区间稿件") => {
  let panel = await openManuscript(), entry = (await read("manuscripts")).manuscripts.find((item) => item.title === title);
  if (entry) panel = await openManuscript(entry.manuscriptId);
  else {
    if (!(await panel.getByLabel("稿件标题", { exact: true }).count())) await panel.getByRole("button", { name: "新建另一份稿件", exact: true }).click();
    await panel.getByLabel("稿件标题", { exact: true }).fill(title);
    await panel.getByLabel("稿件语言（与界面语言分开）", { exact: true }).fill("zh-CN");
    await panel.locator(".manuscript-source-option").filter({ hasText: results.artifact.activeRevisionId }).getByRole("radio").check();
    await panel.getByRole("button", { name: "建立可编辑稿件", exact: true }).click();
    await expect(panel.getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
    entry = (await read("manuscripts")).manuscripts.find((item) => item.title === title);
  }
  assert.ok(entry);
  let current = await read("manuscript_read", { manuscriptId: entry.manuscriptId });
  const resultSection = current.manuscript.sections.find((section) => section.kind === "results"); assert.ok(resultSection);
  if (!current.manuscript.sections.flatMap((section) => section.blocks).some((block) => block.figureRef?.revisionId === figure.adoption.revisionId)) {
    await panel.getByRole("button", { name: "读取已采纳图形版本", exact: true }).click();
    await panel.getByLabel("选择确切已采纳图形版本", { exact: true }).selectOption(`${figure.adoption.artifactId}\u001f${figure.adoption.revisionId}`);
    await panel.getByLabel("选择图形插入章节", { exact: true }).selectOption(resultSection.id);
    await panel.getByRole("button", { name: "插入该已采纳图形", exact: true }).click();
  }
  await expect(panel.locator(".manuscript-figure-block img")).toBeVisible();
  await panel.locator(".manuscript-figure-block").getByLabel("图注", { exact: true }).fill("合成数据的比较组减参照组均值差，区间表示 95% 置信区间，零线为参考。");
  const authorText = "作者说明：合成验收只核对数值来源，不证明代表性、独立性或因果关系。" + " 原文由作者保留。".repeat(15);
  const discussion = current.manuscript.sections.find((section) => section.kind === "discussion");
  if (discussion?.blocks.length) await panel.locator(".manuscript-section").filter({ hasText: discussion.blocks[0].id }).locator("textarea").first().fill(authorText);
  await panel.getByRole("button", { name: "保存稿件草稿", exact: true }).click();
  await expect.poll(async () => (await read("manuscript_read", { manuscriptId: entry.manuscriptId })).manuscript.sections.flatMap((section) => section.blocks).some((block) => block.figureRef?.revisionId === figure.adoption.revisionId)).toBe(true);
  current = await read("manuscript_read", { manuscriptId: entry.manuscriptId });
  assert.ok(current.manuscript.sections.flatMap((section) => section.blocks).some((block) => block.bindings?.some((binding) => binding.metric === "meanDifference")));
  await panel.getByLabel("采纳理由", { exact: true }).fill("核对合成结果和已采纳图形，保留作者解释与独立性判断。");
  await panel.getByRole("button", { name: "准备正式采纳 Review", exact: true }).click();
  await approveReview(`manuscript-${sha(title).slice(0, 12)}-adoption`);
  const adopted = await read("manuscript_read", { manuscriptId: entry.manuscriptId }); assert.ok(adopted.adoption);
  return { manuscriptId: entry.manuscriptId, authorText, adopted };
};
const exportManuscript = async (manuscript, slot) => {
  const panel = await openManuscript(manuscript.manuscriptId), handoff = panel.locator(".manuscript-handoff-section");
  await handoff.getByRole("button", { name: "读取已采纳版本", exact: true }).click();
  await handoff.getByLabel("选择稿件采纳版本", { exact: true }).selectOption(manuscript.adopted.manuscript.draftId);
  await handoff.getByLabel("将 DOCX 加入交接包", { exact: true }).check();
  await handoff.getByLabel("将 PDF 加入交接包", { exact: true }).check();
  await handoff.getByRole("button", { name: "读取导出内容与限制", exact: true }).click();
  await expect(handoff.locator(".manuscript-export-source-preview")).toBeVisible();
  await handoff.getByRole("button", { name: "生成所选格式", exact: true }).click();
  await expect(handoff.getByTestId("manuscript-export-preparation")).toBeVisible({ timeout: 120_000 });
  const paths = {};
  for (const [format, label] of [["docx", "保存 DOCX"], ["pdf", "保存 PDF"], ["zip", "保存包含所选格式的交接包"]]) {
    const path = join(output, `${slot}.${format}`);
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, path);
    await handoff.getByRole("button", { name: label, exact: true }).click();
    await expect.poll(() => stat(path).then((item) => item.size, () => 0), { timeout: 120_000 }).toBeGreaterThan(100);
    paths[format] = path;
  }
  const archive = unzipSync(await readFile(paths.zip)), markdownName = Object.keys(archive).find((name) => name.endsWith(".md"));
  assert.ok(markdownName); const markdown = Buffer.from(archive[markdownName]).toString("utf8");
  assert.ok(markdown.includes(cmp) && markdown.includes(ref));
  paths.markdown = join(output, `${slot}.md`); await writeFile(paths.markdown, markdown);
  const xml = Buffer.from(unzipSync(await readFile(paths.docx))["word/document.xml"]).toString("utf8");
  assert.ok(xml.includes(cmp) && xml.includes(ref));
  assert.ok(Object.keys(archive).some((name) => name.endsWith("figure.svg")) && Object.keys(archive).some((name) => name.endsWith("figure.png")));
  paths.digests = Object.fromEntries(await Promise.all(Object.entries(paths).filter(([, value]) => typeof value === "string").map(async ([key, value]) => [key, sha(await readFile(value))])));
  return paths;
};
const updateManuscriptFigure = async (manuscript, figure) => {
  const panel = await openManuscript(manuscript.manuscriptId), before = await read("manuscript_read", { manuscriptId: manuscript.manuscriptId });
  await panel.getByRole("button", { name: "检查直接来源变化", exact: true }).click();
  const update = panel.locator(".manuscript-update-preview");
  await expect.poll(async () => (await update.count()) + (await panel.getByRole("alert").count())).toBeGreaterThan(0);
  if (await panel.getByRole("alert").count()) {
    const raw = await read("manuscript_check_updates", { manuscriptId: before.manuscript.manuscriptId, draftId: before.manuscript.draftId });
    const path = join(area, "raw-manuscript-update.json"); await writeFile(path, JSON.stringify(raw, null, 2));
    throw Error(`manuscript_client_rejected_update:${await panel.getByRole("alert").innerText()}; raw=${path}`);
  }
  await expect(update).toBeVisible();
  const oldBlocks = before.manuscript.sections.flatMap((section) => section.blocks), target = oldBlocks.find((block) => block.figureRef?.artifactId === figure.adoption.artifactId); assert.ok(target);
  const scope = update.getByRole("group", { name: "选择局部更新范围", exact: true });
  await scope.getByRole("checkbox", { name: new RegExp(target.id) }).check();
  await update.locator(".manuscript-source-option").filter({ hasText: figure.adoption.revisionId }).locator('input[name="update-figure"]').check();
  await shot("manuscript-selective-update");
  await update.getByRole("button", { name: "只更新所选块／凭据", exact: true }).click();
  await expect(panel).toContainText("所选直接依赖已更新为当前草稿");
  let after = await read("manuscript_read", { manuscriptId: manuscript.manuscriptId });
  const newBlocks = after.manuscript.sections.flatMap((section) => section.blocks);
  for (const old of oldBlocks) {
    const current = newBlocks.find((block) => block.id === old.id); assert.ok(current);
    if (old.id === target.id) assert.equal(current.figureRef.revisionId, figure.adoption.revisionId);
    else assert.deepEqual(current, old, `unselected_block_changed:${old.id}`);
  }
  await panel.getByLabel("采纳理由", { exact: true }).fill("只更新选中的图形版本，保留正文、解释、引文及其他结果。");
  await panel.getByRole("button", { name: "准备正式采纳 Review", exact: true }).click();
  await approveReview("manuscript-updated-adoption");
  after = await read("manuscript_read", { manuscriptId: manuscript.manuscriptId }); assert.ok(after.adoption);
  return { ...manuscript, adopted: after };
};
const updateManuscriptResults = async (manuscript, resultArtifact) => {
  const panel = await openManuscript(manuscript.manuscriptId), before = await read("manuscript_read", { manuscriptId: manuscript.manuscriptId });
  await panel.getByRole("button", { name: "检查直接来源变化", exact: true }).click();
  const update = panel.locator(".manuscript-update-preview"); await expect(update).toBeVisible();
  const oldBlocks = before.manuscript.sections.flatMap((section) => section.blocks);
  const target = oldBlocks.find((block) => block.bindings?.some((binding) => binding.metric === "meanDifference")); assert.ok(target, "Manuscript must have a bound contrast block");
  const scope = update.getByRole("group", { name: "选择局部更新范围", exact: true });
  await scope.getByRole("checkbox", { name: new RegExp(target.id) }).check();
  await update.locator(".manuscript-source-option").filter({ hasText: resultArtifact.activeRevisionId }).locator('input[name="update-results"]').check();
  await shot("manuscript-results-selective-update");
  await update.getByRole("button", { name: "只更新所选块／凭据", exact: true }).click();
  await expect(panel).toContainText("所选直接依赖已更新为当前草稿");
  let after = await read("manuscript_read", { manuscriptId: manuscript.manuscriptId });
  const newBlocks = after.manuscript.sections.flatMap((section) => section.blocks);
  for (const old of oldBlocks) {
    const current = newBlocks.find((block) => block.id === old.id); assert.ok(current);
    if (old.id !== target.id) assert.deepEqual(current, old, `unselected_block_changed:${old.id}`);
  }
  const replacement = newBlocks.find((block) => block.id === target.id);
  assert.ok(replacement.bindings.some((binding) => binding.metric === "meanDifference" && binding.rawValue === report.run2.source.statistics.welch.estimate));
  await panel.getByLabel("采纳理由", { exact: true }).fill("只更新所选结果块，保留其余作者文字、图形、引文和意见关系。");
  await panel.getByRole("button", { name: "准备正式采纳 Review", exact: true }).click();
  await approveReview("manuscript-results-updated-adoption");
  after = await read("manuscript_read", { manuscriptId: manuscript.manuscriptId }); assert.ok(after.adoption);
  return { ...manuscript, adopted: after };
};
const appearanceSweep = async (name, target) => {
  report.appearance ??= [];
  for (const en of [false, true]) for (const [theme, zh, english] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) for (const width of [1100, 1440]) {
    if (report.appearance.some((item) => item.name === name && item.en === en && item.theme === theme && item.width === width)) continue;
    await switchLanguage(page, en ? "en" : "zh-CN");
    await openPreferences(page);
    await page.getByRole("radio", { name: en ? english : zh, exact: true }).check();
    await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
    await app.evaluate(({ BrowserWindow }, value) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(value, 980); }, width);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await expect(target).toBeVisible(); await target.scrollIntoViewIfNeeded();
    const keyboardTarget = target.locator('input, button, select, textarea, [tabindex="0"]').first();
    await keyboardTarget.focus(); await page.keyboard.press("Tab");
    if (name === "tables-results" || name === "tables-figure") {
      const region = name === "tables-results"
        ? target.getByRole("region", { name: en ? "Two-group statistics table" : "两组统计表", exact: true })
        : target.getByRole("region", { name: en ? "Raw mean difference and confidence interval values" : "均值差及置信区间原始数值", exact: true });
      const facts = await region.locator("tbody td").evaluateAll((cells) => cells.map((cell) => ({ text: cell.textContent, whiteSpace: getComputedStyle(cell).whiteSpace, padding: Number.parseFloat(getComputedStyle(cell).paddingInlineStart) })));
      assert.ok(facts.length && facts.every((cell) => cell.whiteSpace === "nowrap" && (name !== "tables-results" || cell.padding > 1)), `${name}:numeric_cells_not_readable:${JSON.stringify(facts)}`);
      const scroll = await region.evaluate((element) => { element.scrollLeft = 0; return element.scrollWidth > element.clientWidth + 1; });
      await region.focus(); await page.keyboard.press("ArrowRight");
      if (scroll) await expect.poll(() => region.evaluate((element) => element.scrollLeft), { timeout: 3000 }).toBeGreaterThan(0);
    }
    const dimensions = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, fontSize: getComputedStyle(document.documentElement).fontSize, focused: document.activeElement !== document.body }));
    assert.ok(dimensions.scrollWidth <= dimensions.clientWidth + 2 && dimensions.focused && Number.parseFloat(dimensions.fontSize) >= 32);
    await shot(`${name}-${en ? "en" : "zh"}-${theme}-${width}-200`);
    report.appearance.push({ name, en, theme, width, ...dimensions });
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  }
  await switchLanguage(page, "zh-CN");
};
const inspectAppearance = async () => {
  await (await projectSection(page, "研究任务")).click();
  await ensureTaskWorkflow(page, "research"); const form = page.locator("#research-workflow-inputs");
  if (!(await form.evaluate((element) => element.open))) await form.locator("summary").first().click();
  await form.getByLabel("工作流", { exact: true }).selectOption("analysis");
  await form.getByLabel("输入数据版本", { exact: true }).selectOption(report.data2.artifact.activeRevisionId);
  await form.getByLabel("数据格式", { exact: true }).selectOption("csv");
  await form.getByLabel("分析方法", { exact: true }).selectOption("welch-two-sample");
  await form.getByTestId("analysis-preview-source").click();
  await form.getByLabel("数值变量", { exact: true }).selectOption("score");
  await form.getByLabel("主体标识（可选）", { exact: true }).selectOption("subject_id");
  await form.getByLabel("分组变量（必选）", { exact: true }).selectOption("condition");
  await form.getByLabel("数值变量含义", { exact: true }).fill("合成观察分数");
  await form.getByLabel("数值单位", { exact: true }).fill("points");
  await form.getByLabel("分组变量含义", { exact: true }).fill("合成参与者所属的参照组、比较组或其他组");
  await form.getByLabel("观察单位", { exact: true }).fill("单条参与者观测");
  await form.getByLabel("样本单位", { exact: true }).fill("独立合成参与者");
  await form.getByLabel("参照组（确切值）", { exact: true }).fill(ref);
  await form.getByLabel("比较组（确切值）", { exact: true }).fill(cmp);
  await form.getByLabel("独立性判断依据", { exact: true }).fill("合成参与者每人一次，分组互斥；这是研究者判断。".repeat(8));
  await form.getByRole("checkbox", { name: /我判断两个样本相互独立/ }).check();
  await form.getByLabel("score 缺失标记", { exact: true }).fill("NA");
  await form.getByTestId("analysis-preview-preparation").click();
  await expect(form.getByTestId("analysis-confirm-preparation")).toBeVisible();
  await appearanceSweep("analysis-preparation", form.locator("fieldset").filter({ hasText: /两组方向与适用性|Two-group direction and suitability/ }).first());
  const workflow = await resultsPanel();
  await workflow.getByLabel("选择分析作业和输出", { exact: true }).selectOption(report.run2.source.sourceId);
  await appearanceSweep("results-values", workflow.locator('section[aria-label="Welch 已核验结果"],section[aria-label="Verified Welch results"]'));
  const editor = await openLocalResults(report.results1.draft);
  await appearanceSweep("results-draft", editor);
  const panel = workflow.getByRole("region", { name: /^(科研结果图形|Research result figures)$/, exact: true });
  await panel.getByRole("button", { name: "读取图形草稿与已采纳版本", exact: true }).click();
  await panel.getByLabel("从确切已采纳图形开始修改／比较", { exact: true }).selectOption(`${report.figure2.adoption.artifactId}\u001f${report.figure2.adoption.revisionId}`);
  await appearanceSweep("figure", panel.locator(".results-figure-preview"));
  await (await projectSection(page, "研究稿件")).click();
  const discard = page.getByRole("dialog").getByRole("button", { name: "放弃修改并离开", exact: true }); if (await discard.count()) await discard.click();
  const manuscript = await openManuscript((report.manuscript3 ?? report.manuscript2).manuscriptId);
  await appearanceSweep("manuscript-preview", manuscript.locator(".manuscript-preview-panel"));
};
const inspectBoundary = async (run) => {
  const workflow = await resultsPanel();
  await workflow.getByLabel("选择分析作业和输出", { exact: true }).selectOption(run.source.sourceId);
  const result = workflow.locator('section[aria-label="Welch 已核验结果"],section[aria-label="Verified Welch results"]');
  await expect(result).toContainText("both_zero_variance");
  await expect(result).toContainText("不可估计");
  await expect(result).toContainText(ref); await expect(result).toContainText(cmp);
  const figure = workflow.getByRole("region", { name: /^(科研结果图形|Research result figures)$/, exact: true });
  await figure.getByLabel("图形 Results 来源", { exact: true }).selectOption(run.source.sourceId);
  await figure.getByRole("button", { name: "生成／重新核对图形预览", exact: true }).click();
  await expect(figure.locator(".results-figure-preview img")).toBeVisible();
  await expect(figure.locator(".results-figure-preview")).toContainText("本次差值不可估计");
  await expect(figure.locator(".results-figure-preview")).toContainText("both_zero_variance");
  await appearanceSweep("boundary-results", result);
  await appearanceSweep("boundary-figure", figure.locator(".results-figure-preview"));
  const actual = (await read("workflow_results_sources", {})).sources.find((source) => source.ref.runId === run.runId);
  assert.equal(actual.statistics.welch.estimate, null); assert.deepEqual(actual.statistics.welch.ci95, { lower: null, upper: null });
};
const inspectTables = async () => {
  const workflow = await resultsPanel();
  await workflow.getByLabel("选择分析作业和输出", { exact: true }).selectOption(report.run2.source.sourceId);
  const values = workflow.locator('section[aria-label="Welch 已核验结果"],section[aria-label="Verified Welch results"]');
  await appearanceSweep("tables-results", values);
  const panel = workflow.getByRole("region", { name: /^(科研结果图形|Research result figures)$/, exact: true });
  await panel.getByRole("button", { name: "读取图形草稿与已采纳版本", exact: true }).click();
  await panel.getByLabel("从确切已采纳图形开始修改／比较", { exact: true }).selectOption(`${report.figure2.adoption.artifactId}\u001f${report.figure2.adoption.revisionId}`);
  await appearanceSweep("tables-figure", panel.locator(".results-figure-preview"));
};

try {
  await launch(!report.projectCreated); report.projectCreated = true; await checkpoint("project-open");
  if (tableOnly) {
    await inspectTables(); report.tableCheckPassed = true; report.passed = true; await checkpoint("table-check-complete");
  } else {
  if (!report.data1) { report.data1 = await importData(1); await checkpoint("data-v1-adopted"); }
  if (!report.run1) { report.run1 = await analysis(1, report.data1); await checkpoint("run-v1-complete"); }
  if (boundary) {
    await inspectBoundary(report.run1); report.boundaryVerified = true; report.passed = true; await checkpoint("boundary-complete");
  } else {
  if (!report.results1) { report.results1 = await createLocalResults(report.run1, "initial"); await checkpoint("results-v1-adopted"); }
  if (!report.figure1) { report.figure1 = await createFigure(report.run1, "初版"); await checkpoint("figure-v1-adopted"); }
  if (!report.figurePresentation) {
    const count = (await read("agent_list")).length;
    report.figurePresentation = await createFigure(report.run1, "仅改标题与精度", report.figure1);
    assert.equal(report.figurePresentation.document.figureId, report.figure1.document.figureId);
    assert.equal(report.figurePresentation.document.spec.sourceId, report.figure1.document.spec.sourceId);
    assert.equal(report.figurePresentation.document.plotData.points[0].rawValue, report.figure1.document.plotData.points[0].rawValue);
    assert.equal((await read("agent_list")).length, count, "Changing presentation must not create or rerun analysis");
    await checkpoint("figure-presentation-only");
  }
  if (!report.figureExport1) { report.figureExport1 = await exportFigure(report.figure1, "初版 Welch 均值差及置信区间"); await checkpoint("figure-v1-exported"); }
  if (!report.manuscript1) { report.manuscript1 = await createManuscript(report.results1, report.figurePresentation); await checkpoint("manuscript-v1-adopted"); }
  if (!report.export1) { report.export1 = await exportManuscript(report.manuscript1, "初版 Welch 稿件"); await checkpoint("export-v1"); }
  if (!report.data2) { report.data2 = await importData(2, report.data1.artifact); await checkpoint("data-v2-adopted"); }
  if (!report.run2) { report.run2 = await analysis(2, report.data2); await checkpoint("run-v2-complete"); }
  assert.notEqual(report.run1.source.ref.input.digest, report.run2.source.ref.input.digest);
  assert.notEqual(report.run1.source.statistics.welch.estimate, report.run2.source.statistics.welch.estimate);
  assert.equal(report.run1.source.dataDictionary.condition, "合成参与者所属的参照组、比较组或其他组");
  assert.equal(report.run2.source.dataDictionary.condition, "合成参与者所属的参照组、比较组或其他组");
  if (!report.results2) { report.results2 = await updateLocalResults(report.results1, report.run2); await checkpoint("results-v2-selective-adoption"); }
  if (!report.figure2) { report.figure2 = await createFigure(report.run2, "更新版", report.figurePresentation); await checkpoint("figure-v2-adopted"); }
  if (!report.figureExport2) { report.figureExport2 = await exportFigure(report.figure2, "更新版 Welch 均值差及置信区间"); await checkpoint("figure-v2-exported"); }
  if (!report.manuscript2) { report.manuscript2 = await updateManuscriptFigure(report.manuscript1, report.figure2); await checkpoint("manuscript-v2-selective-adoption"); }
  if (!report.manuscript3) { report.manuscript3 = await updateManuscriptResults(report.manuscript2, report.results2); await checkpoint("manuscript-results-selective-adoption"); }
  if (!report.export2) { report.export2 = await exportManuscript(report.manuscript3, "更新版 Welch 稿件"); await checkpoint("export-v2"); }
  if (process.argv.includes("--final-build") && !report.finalResults) { report.finalResults = await createLocalResults(report.run2, "final"); await checkpoint("final-results-adopted"); }
  if (process.argv.includes("--final-build") && !report.finalManuscript) {
    report.finalManuscript = await createManuscript(report.finalResults, report.figure2, "最终合成 Welch 均值差及区间稿件");
    assert.ok(!report.finalManuscript.adopted.markdown.includes("模型候选，待作者采纳"), "Local deterministic results must not be attributed to a model");
    assert.ok(report.finalManuscript.adopted.markdown.includes("合成参与者所属的参照组、比较组或其他组"), "The frozen grouping-variable meaning must be visible in the manuscript");
    await checkpoint("final-manuscript-adopted");
  }
  if (process.argv.includes("--final-build") && !report.finalExport) { report.finalExport = await exportManuscript(report.finalManuscript, "最终 Welch 稿件"); await checkpoint("final-export"); }
  if (process.argv.includes("--final-build") && !report.authorEditedResults) { report.authorEditedResults = await createLocalResults(report.run1, "author-edited", true); await checkpoint("author-edited-results-adopted"); }
  if (process.argv.includes("--final-build") && !report.authorEditedUpdate) { report.authorEditedUpdate = await updateLocalResults(report.authorEditedResults, report.run2); assert.ok(report.authorRewritePreserved); await checkpoint("author-edit-preserved"); }
  if (!report.appearanceComplete || (report.appearance?.length ?? 0) < 60) { await inspectAppearance(); report.appearanceComplete = true; await checkpoint("appearance-complete"); }
  await shutdown(); await launch(false);
  const reopened = await read("manuscript_read", { manuscriptId: report.manuscript3.manuscriptId });
  assert.deepEqual(reopened.manuscript, report.manuscript3.adopted.manuscript);
  assert.equal(reopened.adoption.revisionId, report.manuscript3.adopted.adoption.revisionId);
  if (report.finalManuscript) {
    const finalReopened = await read("manuscript_read", { manuscriptId: report.finalManuscript.manuscriptId });
    assert.deepEqual(finalReopened.manuscript, report.finalManuscript.adopted.manuscript);
    assert.equal(finalReopened.adoption.revisionId, report.finalManuscript.adopted.adoption.revisionId);
  }
  for (const figure of [report.figure1, report.figurePresentation, report.figure2]) {
    const exact = await read("figures_read", { artifactId: figure.adoption.artifactId, revisionId: figure.adoption.revisionId });
    assert.equal(exact.document.assets.png.digest, figure.document.assets.png.digest);
  }
  const sources = (await read("workflow_results_sources", {})).sources;
  assert.ok(sources.some((item) => item.ref.runId === report.run1.runId) && sources.some((item) => item.ref.runId === report.run2.runId));
  report.executionProof = [await verifyActualRun(report.run1, 1), await verifyActualRun(report.run2, 2)];
  assert.deepEqual(report.errors, []); assert.deepEqual(report.externalRequests, []);
  report.reopened = true; report.passed = true; await checkpoint("complete");
  }
  }
} catch (error) {
  report.failure = String(error?.stack ?? error);
  if (page) { report.visibleFailure = (await page.locator("body").innerText().catch(() => "")).slice(-16000); await shot("failure").catch(() => {}); }
  process.exitCode = 1;
} finally {
  await shutdown(); await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
}
