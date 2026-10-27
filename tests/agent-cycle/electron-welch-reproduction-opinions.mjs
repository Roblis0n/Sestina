import { _electron, expect as baseExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// Built desktop acceptance using synthetic material only. Mutations originate
// in the UI; native picker responses are supplied by the established driver.
// Checkpoints prevent a failed observation from launching another analysis.
const expect = baseExpect.configure({ timeout: 45_000 });
const root = resolve(import.meta.dirname, "../..");
const area = resolve(process.argv.find(arg => arg.startsWith("--area="))?.slice(7) ?? join(root, ".tmp/agent-cycle/welch-reproduction-opinions-20261027"));
const appearanceAOnly = process.argv.includes("--visual-a-only");
const appearanceOnly = process.argv.includes("--appearance-only") || appearanceAOnly;
const readableOnly = process.argv.includes("--final-readable");
const detailOnly = process.argv.includes("--table-detail-only");
const project = join(area, "合成 Welch 论文复现与意见回复"), profile = join(area, "profile"), output = join(area, "交付样例"), reportPath = join(area, "report.json");
const ref = "参照组—合成样本", cmp = "比较组—合成样本与较长标签";
const dataText = ["subject_id,condition,score", `c1,${ref},1`, `c2,${ref},2`, `c3,${ref},4`, `t1,${cmp},3`, `t2,${cmp},6`, `t3,${cmp},8`, `t4,${cmp},12`, `t5,${cmp},NA`, "x1,其他组,50"].join("\n") + "\n";
const comments = ["意见一：请核对论文均值差及第二年缺资料的状态。", "意见二：请说明差异目标与真实计算结果的差别。", "意见三：请保留研究者解释及研究有效性边界。"];
const sha = value => createHash("sha256").update(value).digest("hex");
await mkdir(project, { recursive: true }); await mkdir(output, { recursive: true });
const report = await readFile(reportPath, "utf8").then(JSON.parse, () => ({ passed: false, area, project, output, stage: "new", screenshots: [], pids: [], errors: [], externalRequests: [], modelCalls: 0 }));
if (report.failure) { (report.previousFailures ??= []).push({ stage: report.stage, failure: report.failure }); delete report.failure; }
const checkpoint = async stage => { report.stage = stage; await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n"); process.stdout.write(`${stage}\n`); };
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const require = createRequire(join(root, "apps/desktop/package.json"));
const { unzipSync } = createRequire(join(root, "packages/core/package.json"))("fflate");
let app, page;
const reads = new Set(["materials", "material_source", "agent_list", "agent_read", "agent_preview", "agent_candidate", "workflow_results_sources", "reproduction_list", "reproduction_read", "reproduction_sources", "reproduction_report", "reproduction_compare", "manuscripts", "manuscript_read", "workflow_opinions_list", "workflow_opinions_read", "workflow_opinions_preview", "read"]);
const read = async (action, input) => {
  assert.ok(reads.has(action), `read_only_action_required:${action}`);
  for (let attempt = 0; attempt < 25; attempt++) {
    const result = await page.evaluate(async ({ action, input }) => {
    const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const result = await window.sestinaDesktop.commands[action]({ action, projectId: session.projectId, sessionGeneration: session.sessionGeneration, ...(action === "read" ? { reviewId: input } : input ? { input } : {}) });
    return result;
  }, { action, input });
    if (result.ok) return result.value;
    if (result.error.code !== "confirmation_in_progress") throw Error(JSON.stringify(result.error));
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(`confirmation_did_not_settle:${action}`);
};
const launch = async () => {
  app = await _electron.launch({ executablePath: require("electron"), chromiumSandbox: true, args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"], env });
  report.pids.push({ pid: app.process().pid, startedAt: new Date().toISOString(), profile });
  page = await app.firstWindow(); page.setDefaultTimeout(30_000);
  page.on("pageerror", error => report.errors.push(error.message));
  page.on("request", request => { if (/^https?:/u.test(request.url())) report.externalRequests.push(request.url()); });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  if (!report.created) {
    await page.getByText("在此文件夹创建项目", { exact: true }).click();
    await page.getByLabel("项目名称", { exact: true }).fill("合成 Welch 论文复现与意见回复");
    await page.getByRole("checkbox").check(); await page.getByRole("button", { name: "创建项目", exact: true }).click();
    report.created = true; await checkpoint("created");
  } else await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible({ timeout: 90_000 });
};
const shutdown = async () => {
  if (!app) return;
  const current = app; app = undefined;
  await current.evaluate(({ app: instance }) => instance.exit(0)).catch(() => {});
  await current.close().catch(() => {});
};
const shot = async (name, target = page) => {
  await target.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const png = await app.evaluate(async ({ BrowserWindow }, url) => (await BrowserWindow.getAllWindows().find(win => win.webContents.getURL() === url).capturePage()).toPNG().toString("base64"), target.url());
  const path = join(area, `${name}.png`); await writeFile(path, Buffer.from(png, "base64"));
  if (!report.screenshots.includes(path)) report.screenshots.push(path);
};
const trusted = async (trigger, facts, name) => {
  const pending = app.waitForEvent("window"); await trigger(); const modal = await pending;
  await modal.waitForURL(/trusted-preview\.html$/);
  for (const fact of facts) await expect(modal.locator("pre")).toContainText(fact);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  await shot(name, modal); await modal.locator("#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
};
const approveReview = async name => {
  await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const id = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const review = await read("read", id), effect = review.review.effectDraft?.payload ?? review.review.effectDraft;
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), [effect.kind], name);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  return { reviewId: id, effect };
};
const importMaterial = async (name, text) => {
  const known = (await read("materials")).artifacts.find(item => item.title === name);
  if (known) return known;
  const path = join(area, name); await writeFile(path, text);
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  await app.evaluate(({ dialog }, filePath) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] }); }, path);
  await page.getByRole("button", { name: "选择本地文件", exact: true }).click();
  const row = page.locator(".kernel-review-list > li").filter({ has: page.locator("strong", { hasText: name }) }).last();
  await row.getByRole("button", { name: "准备采纳审议", exact: true }).click(); await approveReview(`import-${name}`);
  const artifact = (await read("materials")).artifacts.find(item => item.title === name); assert.ok(artifact?.activeRevisionId);
  return artifact;
};
const selectRun = async runId => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const runs = await read("agent_list"), index = runs.findIndex(run => run.id === runId); assert.ok(index >= 0);
  await page.getByRole("region", { name: "研究任务", exact: true }).locator(":scope > ul > li > button").nth(index).click();
  await expect(page.getByRole("heading", { name: runs[index].goal, exact: true })).toBeVisible();
};
const prepareTemplate = async data => {
  const goal = "仅保存 Welch 设置用于事前复现；此任务不执行";
  let run = (await read("agent_list")).find(item => item.goal === goal);
  if (!run) {
    await page.getByRole("button", { name: "研究任务", exact: true }).click();
    const form = page.locator("#research-workflow-inputs");
    if (!(await form.evaluate(el => el.open))) await form.locator("summary").first().click();
    await form.getByLabel("工作流", { exact: true }).selectOption("analysis");
    await form.getByLabel("研究目的（可选）", { exact: true }).fill(goal);
    await form.getByLabel("输入数据版本", { exact: true }).selectOption(data.activeRevisionId);
    await form.getByLabel("数据格式", { exact: true }).selectOption("csv");
    await form.getByLabel("分析方法", { exact: true }).selectOption("welch-two-sample");
    await form.getByTestId("analysis-preview-source").click();
    await form.getByLabel("数值变量", { exact: true }).selectOption("score");
    await form.getByLabel("主体标识（可选）", { exact: true }).selectOption("subject_id");
    await form.getByLabel("分组变量（必选）", { exact: true }).selectOption("condition");
    for (const [label, value] of [["数值变量含义", "合成观察分数"], ["数值单位", "points"], ["分组变量含义", "合成独立样本分组"], ["观察单位", "参与者观测"], ["样本单位", "独立合成参与者"], ["参照组（确切值）", ref], ["比较组（确切值）", cmp], ["独立性判断依据", "合成参与者标识唯一、分组互斥；此为作者判断。"], ["score 缺失标记", "NA"]]) await form.getByLabel(label, { exact: true }).fill(value);
    await form.getByRole("checkbox", { name: /我判断两个样本相互独立/ }).check();
    await form.getByTestId("analysis-preview-preparation").click();
    await form.getByTestId("analysis-confirm-preparation").locator("input").check();
    await form.getByTestId("analysis-create-run").click();
    await expect.poll(async () => (await read("agent_list")).some(item => item.goal === goal)).toBe(true);
    run = (await read("agent_list")).find(item => item.goal === goal);
  }
  assert.equal((await read("agent_read", { runId: run.id })).run.status, "draft");
  return run.id;
};
const reproduction = () => page.getByRole("region", { name: /^(论文结果复现|Paper result reproduction)$/, exact: true });
const goReproduction = async () => { await page.getByRole("button", { name: "论文结果复现", exact: true }).click(); return reproduction(); };
const fill = (label, value) => reproduction().getByLabel(label, { exact: true }).fill(String(value));
const choose = (label, value) => reproduction().getByLabel(label, { exact: true }).selectOption(value);
const click = name => reproduction().getByRole("button", { name, exact: true }).click();
const selectGroup = async () => { await goReproduction(); await choose("目标组", report.groupId); };
const saveContract = async () => {
  await reproduction().getByLabel("确认本版目标、输入与比较规则；结果后修改将保存新版本", { exact: true }).check();
  await click("保存目标合同新版本");
  await expect(reproduction().getByRole("button", { name: "保存目标合同新版本", exact: true })).toBeEnabled();
  await expect(reproduction().getByRole("alert")).toHaveCount(0);
  const groups = (await read("reproduction_list")).groups;
  const group = groups.find(item => item.contract.title === "合成 Welch 论文目标：符合、差异与缺资料"); assert.ok(group);
  report.groupId ??= group.groupId;
  return group.id;
};
const freezeTargets = async () => {
  await goReproduction();
  const detail = reproduction().locator("details").filter({ has: page.getByText("确切数据、方法与代码", { exact: true }) });
  if (!(await detail.evaluate(el => el.open))) await detail.locator("summary").click();
  await choose("选择已准备的分析任务设置", report.templateRunId); await click("复制所选任务的确切准备设置");
  await fill("目标组名称", "合成 Welch 论文目标：符合、差异与缺资料");
  await choose("数据来源声明", "synthetic_demo"); await fill("来源声明依据", "固定合成工程演示，不是真实论文数据。");
  await choose("论文材料确切版本", `${report.paper.id}:${report.paper.activeRevisionId}`);
  const source = await read("material_source", { artifactId: report.paper.id, revisionId: report.paper.activeRevisionId });
  await choose("绑定原文片段", source.fragments.find(fragment => source.text.slice(fragment.locator.start, fragment.locator.end).includes("4.9167"))?.id ?? source.fragments[0].id);
  for (const [label, value] of [["人工定位：页码、表图、行列", "合成表1；人工标注"], ["指标名称", "表1 有序均值差"], ["指标定义（空白为未知）", "比较组减参照组的有效样本均值差"], ["分组与样本口径", "参照n=3、比较n=4；排除所选缺失1条、未选组1条；保留所有原始行"], ["原报告数值文本", "4.9167"], ["目标单位", "points"], ["显示精度与舍入声明", "报告4位小数，按明确绝对容差比较"], ["所需数据", "合成两组数据.csv"], ["所需代码", "既有受管Welch固定实现"]]) await fill(label, value);
  await choose("论文报告的方法", "welch-two-sample"); await choose("论文报告的检验方向", "two-sided");
  await fill("论文报告的置信水平（例如 0.95；空白为未知）", "0.95"); await choose("论文数值的报告方式", "rounded");
  await fill("可计算目标值（空白为未知）", "4.9167"); await choose("结果字段映射", "meanDifference");
  await choose("论文参照组", ref); await choose("论文比较组", cmp);
  await fill("输出单位", "points"); await fill("口径与定义一致的依据", "冻结输入、准备、变量、单位及组方向相同，固定双侧95%Welch。");
  await choose("事前比较规则", "absolute"); await fill("绝对容差", "0.0001");
  await fill("容差或区间依据（必填）", "合成论文报告4位小数，事前明确绝对容差0.0001。");
  await click("复制为另一目标"); await fill("指标名称", "表2 有意保留的差异目标");
  await choose("绑定原文片段", source.fragments.find(fragment => source.text.slice(fragment.locator.start, fragment.locator.end).includes("99 points"))?.id ?? source.fragments[0].id);
  await fill("人工定位：页码、表图、行列", "合成表2；人工标注");
  await fill("原报告数值文本", "99"); await choose("论文数值的报告方式", "exact"); await fill("可计算目标值（空白为未知）", "99");
  await click("复制为另一目标"); await fill("指标名称", "表3 第二年缺资料");
  await choose("绑定原文片段", source.fragments.find(fragment => source.text.slice(fragment.locator.start, fragment.locator.end).includes("第二年数据"))?.id ?? source.fragments[0].id);
  await fill("人工定位：页码、表图、行列", "合成表3；人工标注");
  await fill("缺失资料或条件（每行一项）", "第二年原始数据没有提供，不能比较");
  await fill("运行条件、依赖与限制", "既有LPAC隔离Python，禁止网络；合成演示不证明研究设计或科学解释。");
  const contractId = await saveContract(), contract = await read("reproduction_read", { contractId });
  assert.equal(contract.contract.schemaVersion, "1.1.0"); assert.equal(contract.runs.length, 0);
  report.targetIds = contract.contract.targets.map(target => target.id);
  assert.equal((await read("agent_read", { runId: report.templateRunId })).run.status, "draft");
  return contractId;
};
const executeProspective = async () => {
  await selectGroup();
  const contract = await read("reproduction_read", { contractId: report.contractId });
  let runId = contract.runs[0]?.id;
  if (!runId) {
    await click("准备已有分析任务"); await click("保存分析任务并前往批准");
    await expect(page).toHaveURL(/\/project\/tasks\?run=/);
    runId = new URL(page.url()).searchParams.get("run"); assert.ok(runId);
    report.runId = runId; await checkpoint("prospective-run-created-not-started");
  } else await selectRun(runId);
  let detail = await read("agent_read", { runId });
  assert.equal(detail.run.scope.reproductionOrigin.contractId, report.contractId);
  if (detail.run.status === "draft") {
    const preview = await read("agent_preview", { runId });
    assert.equal(preview.analysisPlan.method.id, "welch-two-sample");
    await trusted(() => page.getByRole("button", { name: "批准任务范围", exact: true }).click(), [preview.analysisPlan.codeDigest, "isolated_python"], "welch-prospective-grant");
    await expect(page.getByRole("button", { name: "开始任务", exact: true })).toBeVisible({ timeout: 120_000 });
    detail = await read("agent_read", { runId });
  }
  if (detail.run.status === "ready") await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect.poll(async () => (await read("agent_read", { runId })).run.status, { timeout: 120_000 }).toBe("completed");
  const sources = await read("reproduction_sources", { contractId: report.contractId, runId, timing: "prospective" });
  assert.equal(sources.sources.length, 1); const source = sources.sources[0];
  assert.equal(source.statistics.welch.estimate, 4.916666666666666);
  detail = await read("agent_read", { runId }); assert.equal(detail.budget.requests, 0);
  const comparison = await read("reproduction_compare", { contractId: report.contractId, runId, timing: "prospective", sourceRef: source.ref });
  assert.equal(comparison.manifest.manifest.identity.backend, "sestina-windows-lpac/1.0.0");
  const chunk = await read("agent_candidate", { runId, candidateId: source.ref.output.candidateId, offset: 0, limit: 6000 });
  let text = chunk.text, next = chunk.nextOffset;
  while (next !== null) { const page = await read("agent_candidate", { runId, candidateId: source.ref.output.candidateId, offset: next, limit: 6000 }); text += page.text; next = page.nextOffset; }
  assert.equal(sha(text), source.ref.output.digest); await writeFile(join(output, "真实Welch-statistics.json"), text);
  report.executionProof = { runId, sourceRef: source.ref, manifest: comparison.manifest, modelRequests: 0 };
  return runId;
};
const compareAndAdopt = async (contractId, timing, label) => {
  await selectGroup(); await choose("对照时点", timing); await choose("实际运行", report.runId);
  await click("核验本次执行产物"); await click("生成确定性对照");
  await expect(reproduction().locator("table")).toContainText("超出容差");
  await expect(reproduction().locator("table")).toContainText("缺资料");
  for (const [field, value] of [["复现说明", `${label}：保留实际比较、方向、差异和缺资料状态；作者解释未获证明。`], ["局限与未完成项", "合成技术演示；独立性和设计有效性仍需研究者判断。第二年缺资料。"], ["再次运行条件", "只改规则复用确切真实Run；输入或方法变化须另行明确授权。"]]) await fill(field, value);
  await click("保存复现说明新版本");
  await expect.poll(async () => (await read("reproduction_read", { contractId })).reports.length).toBeGreaterThan(0);
  const saved = (await read("reproduction_read", { contractId })).reports.at(-1), view = await read("reproduction_report", { reportId: saved.id });
  assert.equal(view.verified, true); assert.equal(view.value.timing, timing);
  if (!view.adoption) { await click("进入审议并采纳复现说明"); await approveReview(`report-${label}-adoption`); }
  return saved.id;
};
const download = async (target, label, path) => {
  await app.evaluate(({ BrowserWindow }, filePath) => { BrowserWindow.getAllWindows()[0].webContents.session.once("will-download", (_event, item) => item.setSavePath(filePath)); }, path);
  await target.getByRole("button", { name: label, exact: true }).click();
  await expect.poll(() => stat(path).then(value => value.size, () => 0)).toBeGreaterThan(0);
};
const exportReport = async () => {
  await selectGroup(); await choose("已保存复现说明", report.reportId); await click("准备本地导出清单");
  for (const name of ["论文结果复现说明.md", "目标与比较清单.json"]) await download(reproduction(), `保存 ${name}`, join(output, name));
  const manifest = JSON.parse(await readFile(join(output, "目标与比较清单.json"), "utf8"));
  assert.equal(manifest.reportId, report.reportId); assert.equal(manifest.report.runId, report.runId);
  assert.ok((await readFile(join(output, "论文结果复现说明.md"), "utf8")).includes(cmp));
};
const manuscriptPanel = () => page.getByRole("region", { name: /^(研究稿件|Research manuscript)$/, exact: true });
const openManuscript = async () => {
  await page.getByRole("button", { name: "研究稿件", exact: true }).click(); const panel = manuscriptPanel();
  if (report.manuscriptId) {
    const entry = (await read("manuscripts")).manuscripts.find(item => item.manuscriptId === report.manuscriptId); assert.ok(entry);
    await panel.locator(".manuscript-list").getByRole("button", { name: entry.title, exact: true }).click();
  }
  return panel;
};
const createManuscript = async (title = "合成 Welch 论文复现说明稿件", selectedReportId = report.reportId) => {
  const panel = await openManuscript();
  if (!report.manuscriptId) {
    await panel.getByLabel("稿件标题", { exact: true }).fill(title);
    await panel.getByLabel("稿件语言（与界面语言分开）", { exact: true }).fill("zh-CN");
    await panel.locator(".manuscript-source-option").filter({ hasText: selectedReportId }).getByRole("radio").check();
    await panel.getByRole("button", { name: "建立可编辑稿件", exact: true }).click();
    await expect(panel.getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
    report.manuscriptId = (await read("manuscripts")).manuscripts.find(item => item.title === title).manuscriptId;
    await checkpoint("manuscript-draft-created");
  }
  let view = await read("manuscript_read", { manuscriptId: report.manuscriptId });
  const reproductionBlock = view.manuscript.sections.flatMap(section => section.blocks).find(block => block.reproductionReportId === selectedReportId); assert.ok(reproductionBlock);
  assert.ok(reproductionBlock.text.includes(cmp) && reproductionBlock.text.includes("4.916666666666666"));
  if (!view.adoption) {
    const section = view.manuscript.sections.find(section => section.kind === "discussion");
    if (section?.blocks.length) {
      report.authorText = "作者解释：该合成示例只核对数值、比较规则与执行来源。独立性、代表性和科学解释未确立。" + " 作者原文应在选择性更新时保留。".repeat(8);
      await panel.locator(".manuscript-section").filter({ hasText: section.blocks[0].id }).locator("textarea").first().fill(report.authorText);
      await panel.getByRole("button", { name: "保存稿件草稿", exact: true }).click();
    }
    await panel.getByLabel("采纳理由", { exact: true }).fill("沿既有入口纳入已采纳复现报告；不将数值符合等同科学证明。");
    await panel.getByRole("button", { name: "准备正式采纳 Review", exact: true }).click(); await approveReview("manuscript-reproduction-adoption");
    view = await read("manuscript_read", { manuscriptId: report.manuscriptId });
  }
  assert.ok(view.adoption); report.manuscript = view;
};
const exportManuscript = async (label = "已采纳复现稿件") => {
  const panel = await openManuscript(), handoff = panel.locator(".manuscript-handoff-section");
  await handoff.getByRole("button", { name: "读取已采纳版本", exact: true }).click();
  await handoff.getByLabel("选择稿件采纳版本", { exact: true }).selectOption(report.manuscript.manuscript.draftId);
  await handoff.getByLabel("将 DOCX 加入交接包", { exact: true }).check(); await handoff.getByLabel("将 PDF 加入交接包", { exact: true }).check();
  await handoff.getByRole("button", { name: "读取导出内容与限制", exact: true }).click();
  await expect(handoff.locator(".manuscript-export-source-preview")).toBeVisible();
  await handoff.getByRole("button", { name: "生成所选格式", exact: true }).click();
  await expect(handoff.getByTestId("manuscript-export-preparation")).toBeVisible({ timeout: 120_000 });
  const paths = {};
  for (const [format, buttonLabel] of [["docx", "保存 DOCX"], ["pdf", "保存 PDF"], ["zip", "保存包含所选格式的交接包"]]) {
    const path = join(output, `${label}.${format}`);
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, path);
    await handoff.getByRole("button", { name: buttonLabel, exact: true }).click();
    await expect.poll(() => stat(path).then(item => item.size, () => 0), { timeout: 120_000 }).toBeGreaterThan(100); paths[format] = path;
  }
  const archive = unzipSync(await readFile(paths.zip));
  const markdown = Buffer.from(archive["研究稿件.md"]).toString("utf8");
  assert.ok(markdown.includes(cmp) && markdown.includes("missing_material"));
  assert.ok(Buffer.from(archive["来源与运行索引.json"]).toString("utf8").includes(report.manuscript.manuscript.selection.reproductionReportId));
  paths.markdown = join(output, `${label}.md`); await writeFile(paths.markdown, markdown);
  const xml = Buffer.from(unzipSync(await readFile(paths.docx))["word/document.xml"]).toString("utf8");
  assert.ok(xml.includes(cmp) && xml.includes("4.916666666666666"));
  report.manuscriptExport = paths;
};
const opinions = () => page.getByRole("region", { name: /^(意见处理与逐条回复|Opinion handling and point-by-point replies)$/, exact: true });
const openOpinions = async () => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click(); const panel = opinions();
  if (!(await panel.locator(":scope > details").evaluate(el => el.open))) await panel.locator(":scope > details > summary").click();
  if (report.roundId) { await panel.getByLabel("重新打开已保存轮次", { exact: true }).selectOption(report.roundId); await panel.getByRole("button", { name: "打开意见处置矩阵", exact: true }).click(); }
  return panel;
};
const workspace = () => read("workflow_opinions_read", { candidateId: report.roundId });
const issue = id => opinions().locator(".opinion-item").filter({ hasText: id });
const responseField = id => opinions().locator(".opinion-responses > fieldset").filter({ hasText: id });
const addEvidence = async (itemId, reportId, targetId) => {
  const field = issue(itemId); await field.getByLabel("选择已采纳复现报告的比较项", { exact: true }).selectOption(JSON.stringify([reportId, targetId]));
  await field.getByRole("button", { name: "添加此复现比较项", exact: true }).click();
};
const createOpinions = async () => {
  let panel = await openOpinions();
  if (!report.roundId) {
    await panel.getByLabel("选择已采纳稿件版本", { exact: true }).selectOption(`structured:${report.manuscriptId}:${report.manuscript.manuscript.draftId}`);
    await panel.getByLabel("选择意见材料版本", { exact: true }).selectOption(`${report.comments.id}\u001f${report.comments.activeRevisionId}`);
    await panel.getByRole("button", { name: "读取意见材料", exact: true }).click();
    const source = await read("material_source", { artifactId: report.comments.id, revisionId: report.comments.activeRevisionId });
    for (const comment of comments) {
      const fragment = source.fragments.find(fragment => source.text.slice(fragment.locator.start, fragment.locator.end).includes(comment)); assert.ok(fragment);
      await panel.getByLabel("选择意见原文片段", { exact: true }).selectOption(fragment.id);
      await panel.getByRole("button", { name: "添加所选原文意见", exact: true }).click();
    }
    await panel.getByRole("button", { name: "创建意见处理轮次", exact: true }).click();
    await expect.poll(async () => (await read("workflow_opinions_list")).length).toBeGreaterThan(0);
    report.roundId = (await read("workflow_opinions_list")).at(-1).candidateId; await checkpoint("opinion-round-created");
  }
  let current = await workspace();
  if (!current.round.items.length) {
    for (let i = 0; i < comments.length; i++) await panel.getByRole("button", { name: "从整条原意见创建处理项", exact: true }).filter({ visible: true }).nth(i).click();
    const itemFields = panel.locator(".opinion-item");
    for (let i = 0; i < 3; i++) {
      await itemFields.nth(i).getByLabel("作者摘要（可编辑）", { exact: true }).fill(`合成回复事项 ${i + 1}`);
      await itemFields.nth(i).getByLabel("作者处置", { exact: true }).selectOption("explain");
      await itemFields.nth(i).getByLabel("必要理由", { exact: true }).fill("以既有真实比较与缺失状态解释，未正式改稿，不自动关闭意见。");
    }
    const ids = await itemFields.evaluateAll(elements => elements.map(el => el.querySelector("h5")?.textContent));
    assert.equal(ids.length, 3);
    // Save newly created author items first, then bind server-generated choices.
    await panel.getByRole("button", { name: "保存处置矩阵草稿", exact: true }).click();
    await expect.poll(async () => (await workspace()).round.items.length).toBe(3); current = await workspace();
  }
  report.itemIds = current.round.items.map(item => item.id);
  if (!current.round.items[0].reproductionRefs?.length) {
    await addEvidence(report.itemIds[0], report.reportId, report.targetIds[0]);
    await addEvidence(report.itemIds[0], report.reportId, report.targetIds[2]);
    await addEvidence(report.itemIds[1], report.reportId, report.targetIds[1]);
    await panel.getByRole("button", { name: "保存处置矩阵草稿", exact: true }).click();
    await expect.poll(async () => (await workspace()).round.items[0].reproductionRefs?.length ?? 0).toBe(2); current = await workspace();
  }
  assert.equal(current.round.items[0].reproductionRefs.length, 2); assert.equal(current.round.items[1].reproductionRefs.length, 1);
  report.initialOpinion = current; await checkpoint("specific-comparisons-bound");
};
const saveAndAdoptReplies = async (label, initial = false) => {
  let panel = await openOpinions(), current = await workspace();
  if (initial) {
    const texts = ["已执行受管Welch分析。表1按事前规则符合容差；表3因第二年资料不足未比较。没有据此宣称科学解释或稿件修改完成。", "已执行分析并比较表2，实际值与报告99有差异；差异原因仍是作者待检验解释。尚未据此修改稿件。", "保留研究者对独立性、代表性和因果解释的判断；本条没有新增依据、分析或稿件修改。"];
    report.replyTexts = {};
    for (let i = 0; i < current.round.responses.length; i++) {
      const response = current.round.responses[i], field = responseField(response.itemIds.join(", "));
      const text = texts[i] + "\n\n作者补充：保留确切历史快照与未完成事项。".repeat(6);
      report.replyTexts[response.id] = text;
      await field.getByRole("checkbox", { name: /纳入本次回复/ }).check();
      await field.getByLabel("作者逐条回复", { exact: true }).fill(text);
    }
    await panel.getByRole("button", { name: "保存回复草稿并预览", exact: true }).click();
    await expect.poll(async () => (await workspace()).round.responses.every(response => response.text === report.replyTexts[response.id])).toBe(true); current = await workspace();
  }
  // Evidence selection is an author change to the response basis. The existing
  // explicit review action records this check without rewriting author prose.
  for (const response of current.round.responses.filter(response => response.selected && response.staleReasons.includes("author_disposition_or_selected_basis_changed"))) {
    const field = responseField(response.itemIds.join(", "));
    await field.getByLabel("本条回复依据复核理由（必填）", { exact: true }).fill("逐项核对所选真实报告、比较规则及未完成状态，保留作者文字。");
    await field.getByRole("button", { name: "仅复核此条回复的当前依据", exact: true }).click();
    await expect.poll(async () => (await workspace()).round.responses.find(row => row.id === response.id).staleReasons.length).toBe(0);
  }
  current = await workspace();
  await panel.getByRole("button", { name: "查看完整矩阵与回复预览", exact: true }).click();
  await panel.getByLabel("矩阵采纳理由", { exact: true }).fill("核对真实复现比较与缺资料状态，不宣称已改稿。");
  await panel.getByRole("button", { name: "将矩阵送入正式审议", exact: true }).click(); await approveReview(`matrix-${label}`);
  panel = await openOpinions(); current = await workspace();
  const matrix = current.availableMatrices.filter(item => item.roundCandidateId === report.roundId).at(-1); assert.ok(matrix);
  await panel.getByLabel("本次回复依据的正式采纳矩阵", { exact: true }).selectOption(`${matrix.artifactId}:${matrix.revisionId}:${matrix.receiptId}`);
  await panel.getByLabel("回复采纳理由", { exact: true }).fill("采纳作者逐条回复与确切比较项依据，未代替研究者裁决。");
  await panel.getByRole("button", { name: "将所选逐条回复送入正式审议", exact: true }).click(); await approveReview(`replies-${label}`);
  return workspace();
};
const exportReplies = async label => {
  const panel = await openOpinions(); await panel.getByRole("button", { name: "查看完整矩阵与回复预览", exact: true }).click();
  await download(panel, "导出矩阵 Markdown", join(output, `${label}意见处置矩阵.md`));
  await download(panel, "导出矩阵 JSON", join(output, `${label}意见处置矩阵.json`));
  const current = await workspace(), materials = await read("materials"), candidates = materials.artifacts.flatMap(artifact => artifact.revisions.filter(revision => revision.managedMaterial?.opinions?.kind === "replies" && revision.managedMaterial.opinions.roundCandidateId === report.roundId && revision.managedMaterial.opinions.draftCandidateId === current.draftId).map(revision => ({ artifactId: artifact.id, revisionId: revision.id })));
  assert.ok(candidates.length); const selected = candidates.at(-1), path = join(output, `${label}已采纳逐条回复.md`);
  await panel.getByLabel("选择已采纳回复版本", { exact: true }).selectOption(`${selected.artifactId}\u001f${selected.revisionId}`);
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, path);
  await panel.getByRole("button", { name: "用桌面保存对话框导出已采纳回复", exact: true }).click();
  await expect.poll(() => stat(path).then(item => item.size, () => 0)).toBeGreaterThan(0);
  const text = await readFile(path, "utf8");
  assert.ok(text.includes(report.reportId) && text.includes(report.runId) && text.includes("missing_material"));
  for (const value of Object.values(report.replyTexts)) assert.ok(text.includes(value));
  return { path, ...selected, digest: sha(text) };
};
const changeOnlyOneRule = async () => {
  await selectGroup(); await choose("编辑目标项", "0");
  await fill("绝对容差", "0"); await fill("容差或区间依据（必填）", "有意义的规则变化：舍入值仍保留4位小数身份，现明确要求零绝对差；此为事后比较，数字不变。");
  report.changedContractId = await saveContract();
  assert.notEqual(report.changedContractId, report.contractId);
  await checkpoint("one-target-rule-changed-no-rerun");
  const after = await workspace();
  const responses = after.round.responses.filter(response => response.staleReasons.length);
  assert.equal(responses.length, 1); assert.deepEqual(responses[0].itemIds, [report.itemIds[0]]);
  for (const response of after.round.responses) assert.equal(response.text, report.replyTexts[response.id]);
  report.impact = { invalidations: after.invalidations, statuses: after.reproductionStatuses, responses: after.round.responses.map(response => ({ id: response.id, itemIds: response.itemIds, staleReasons: response.staleReasons })) };
  report.changedReportId = await compareAndAdopt(report.changedContractId, "post_hoc", "只改规则的事后比较");
  const changed = await read("reproduction_report", { reportId: report.changedReportId });
  assert.equal(changed.value.comparison.rows[0].judgment, "outside_tolerance");
  assert.equal(changed.value.runId, report.runId);
  assert.equal((await read("agent_list")).length, 2);
  await openOpinions();
  const old = issue(report.itemIds[0]).getByTestId("opinion-reproduction-evidence").filter({ hasText: report.targetIds[0] });
  await old.locator("..").getByRole("button", { name: "取消关联此比较项", exact: true }).click();
  await addEvidence(report.itemIds[0], report.changedReportId, report.targetIds[0]);
  await opinions().getByRole("button", { name: "保存处置矩阵草稿", exact: true }).click();
  await expect.poll(async () => (await workspace()).round.items[0].reproductionRefs.find(ref => ref.targetId === report.targetIds[0]).reportId).toBe(report.changedReportId);
  const selected = await workspace();
  assert.deepEqual(selected.round.items[1], report.initialOpinion.round.items[1]);
  assert.deepEqual(selected.round.items[2], report.initialOpinion.round.items[2]);
  assert.equal(selected.round.items[0].reproductionRefs.find(ref => ref.targetId === report.targetIds[0]).reportId, report.changedReportId);
  assert.equal(selected.round.items[0].reproductionRefs.find(ref => ref.targetId === report.targetIds[2]).reportId, report.reportId);
  const historical = await read("workflow_opinions_read", { candidateId: report.roundId, draftId: report.initialOpinion.draftId });
  assert.deepEqual(historical.round.items, report.initialOpinion.round.items);
  const beforeManuscript = await read("manuscript_read", { manuscriptId: report.manuscriptId });
  assert.deepEqual(beforeManuscript.manuscript, report.manuscript.manuscript);
  report.selectiveUpdate = { beforeDraftId: report.initialOpinion.draftId, afterDraftId: selected.draftId, changedReportId: report.changedReportId, unchangedRunCount: 2, unchangedManuscriptDraft: beforeManuscript.manuscript.draftId };
};
const appearance = async (name, target, tablePosition) => {
  report.appearance ??= [];
  for (const en of [false, true]) for (const [theme, zh, english] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) for (const width of [1100, 1440]) {
    if (report.appearance.some(row => row.name === name && row.en === en && row.theme === theme && row.width === width)) continue;
    await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
    await page.getByRole("button", { name: en ? "Appearance" : "外观", exact: true }).click();
    await page.getByRole("radio", { name: en ? english : zh, exact: true }).check();
    await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
    await app.evaluate(({ BrowserWindow }, width) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(width, 980); }, width);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await expect(target).toBeVisible(); await target.evaluate(el => el.scrollIntoView({ block: "start" }));
    let tableKeyboard = null;
    if (tablePosition) {
      await target.evaluate(el => { el.scrollLeft = 0; }); await target.focus();
      const canScroll = await target.evaluate(el => el.scrollWidth > el.clientWidth + 1);
      await page.keyboard.press("ArrowRight");
      if (canScroll) await expect.poll(() => target.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
      tableKeyboard = { canScroll, arrowScroll: await target.evaluate(el => el.scrollLeft) };
      await target.evaluate((el, position) => { el.scrollLeft = position === "right" ? el.scrollWidth : 0; }, tablePosition);
    } else {
      const control = target.locator('input,button,select,textarea,[tabindex="0"]').first();
      if (await control.count()) {
        await control.focus(); await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");
        await page.locator(":focus").scrollIntoViewIfNeeded();
      }
    }
    await target.evaluate(el => { const header = document.querySelector(".app-chrome"), offset = header?.getBoundingClientRect().height ?? 0; window.scrollBy(0, el.getBoundingClientRect().top - offset - 16); });
    const dimensions = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, fontSize: getComputedStyle(document.documentElement).fontSize, focused: document.activeElement !== document.body }));
    assert.ok(dimensions.scrollWidth <= dimensions.clientWidth + 2 && Number.parseFloat(dimensions.fontSize) >= 32, `layout_overflow:${name}:${en}:${theme}:${width}`);
    const focusedElement = await page.evaluate(() => { const el = document.activeElement, rect = el.getBoundingClientRect(); return { tag: el.tagName, role: el.getAttribute("role"), top: rect.top, bottom: rect.bottom, label: el.getAttribute("aria-label"), visible: rect.bottom > 0 && rect.top < innerHeight }; });
    assert.ok(focusedElement.visible && dimensions.focused, `focused_control_outside_view:${name}`);
    await shot(`${name}-${en ? "en" : "zh"}-${theme}-${width}-200`); report.appearance.push({ name, en, theme, width, ...dimensions, focusedElement, tableKeyboard });
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
};
const inspectAppearance = async () => {
  await selectGroup(); await choose("编辑目标项", "0");
  await appearance("welch-target-method", reproduction().getByLabel(/^(论文报告的方法|Method reported in the paper)$/).locator(".."));
  await appearance("welch-target-mapping", reproduction().getByLabel(/^(结果字段映射|Output metric mapping)$/).locator(".."));
  await choose("对照时点", "post_hoc"); await choose("实际运行", report.runId); await click("核验本次执行产物"); await click("生成确定性对照");
  await appearance("welch-reproduction-comparison", reproduction().locator(".reproduction-table"), "left");
  await appearance("welch-reproduction-judgment", reproduction().locator(".reproduction-table"), "right");
  if (!appearanceAOnly) {
    await openOpinions(); await appearance("opinion-reproduction-evidence", issue(report.itemIds[0]).locator(".opinion-reproduction-evidence"));
    await appearance("opinion-reply-basis", opinions().locator(".opinion-responses"));
  }
};
const finalizeReadableDelivery = async () => {
  if (!report.readableReportId) {
    await selectGroup(); await choose("已保存复现说明", report.changedReportId);
    await expect(reproduction().getByLabel("复现说明", { exact: true })).toHaveValue(/只改规则/);
    await fill("复现说明", "可读复现报告：保留同一真实Run与事后零容差规则。表1和表2存在差异，第二年因资料不足未比较；原事前通过只适用于原合同容差。完整冻结内容另见机器清单。作者解释不等于科学证明。");
    await click("保存复现说明新版本");
    await expect.poll(async () => (await read("reproduction_read", { contractId: report.changedContractId })).reports.length).toBeGreaterThan(1);
    const next = (await read("reproduction_read", { contractId: report.changedContractId })).reports.at(-1);
    const view = await read("reproduction_report", { reportId: next.id });
    assert.equal(view.value.presentationVersion, "welch-readable/1");
    assert.equal(view.value.parentId, report.changedReportId);
    assert.deepEqual(view.value.comparison, (await read("reproduction_report", { reportId: report.changedReportId })).value.comparison);
    await click("进入审议并采纳复现说明"); await approveReview("readable-report-adoption");
    report.readableReportId = next.id; await checkpoint("readable-report-version-adopted");
  }
  if (!report.readableReportExported) {
    await selectGroup(); await choose("已保存复现说明", report.readableReportId); await click("准备本地导出清单");
    for (const name of ["论文结果复现说明.md", "目标与比较清单.json"]) await download(reproduction(), `保存 ${name}`, join(output, `最终可读${name}`));
    const frozen = JSON.parse(await readFile(join(output, "最终可读目标与比较清单.json"), "utf8"));
    assert.equal(frozen.reportId, report.readableReportId); assert.equal(frozen.report.sourceRef.output.digest, report.executionProof.sourceRef.output.digest);
    report.readableReportExported = true; await checkpoint("readable-report-exported-with-full-frozen-manifest");
  }
  if (!report.readableManuscript) {
    if (!report.initialManuscriptId) {
      report.initialManuscript = report.manuscript; report.initialManuscriptId = report.manuscriptId;
      delete report.manuscriptId; delete report.manuscript;
      await checkpoint("original-manuscript-retained-for-readable-copy");
    }
    await page.getByRole("button", { name: "研究稿件", exact: true }).click();
    const panel = manuscriptPanel();
    if (await panel.getByRole("button", { name: "新建另一份稿件", exact: true }).count()) await panel.getByRole("button", { name: "新建另一份稿件", exact: true }).click();
    await createManuscript("合成 Welch 可读复现说明稿件", report.readableReportId);
    assert.deepEqual((await read("manuscript_read", { manuscriptId: report.initialManuscriptId })).manuscript, report.initialManuscript.manuscript);
    report.readableManuscript = true;
    await checkpoint("readable-manuscript-copy-adopted-original-unchanged");
  }
  if (!report.readableManuscriptExport || !report.readableManuscriptExport.pdf.endsWith("最终可读复现稿件.pdf")) {
    report.initialManuscriptExport ??= report.manuscriptExport;
    await exportManuscript("最终可读复现稿件"); report.readableManuscriptExport = report.manuscriptExport;
    await checkpoint("readable-docx-pdf-zip-exported");
  }
  if (!report.clarifiedReply) {
    await openOpinions(); const current = await workspace(), first = current.round.responses.find(response => response.itemIds.includes(report.itemIds[0]));
    const text = `已执行同一受管Welch分析。历史事前报告 ${report.reportId} 按原绝对容差0.0001判定表1符合；当前明确选择的事后报告 ${report.changedReportId} 改用零容差，表1因此有差异，未重跑分析。表3仍因第二年资料不足未比较。上述数值比较不证明科学解释，未据此宣称已完成意见要求的科学性改稿。\n\n作者明确编辑此条回复以说明新旧规则；未选回复与此前文字快照保留。`;
    await responseField(first.itemIds.join(", ")).getByLabel("作者逐条回复", { exact: true }).fill(text);
    await opinions().getByRole("button", { name: "保存回复草稿并预览", exact: true }).click();
    await expect.poll(async () => (await workspace()).round.responses.find(response => response.id === first.id).text).toBe(text);
    report.replyTexts[first.id] = text;
    await saveAndAdoptReplies("clarified"); report.clarifiedReply = true; await checkpoint("author-explicitly-clarified-rule-timing-in-selected-reply");
  }
  report.finalCurrentReplyExport = await exportReplies("最终");
  assert.equal((await read("agent_list")).length, 2);
  assert.equal((await read("reproduction_report", { reportId: report.reportId })).verified, true);
};
const inspectTableDetails = async () => {
  await selectGroup(); await choose("对照时点", "post_hoc"); await choose("实际运行", report.runId);
  await click("核验本次执行产物"); await click("生成确定性对照");
  const table = reproduction().locator(".reproduction-table");
  assert.equal(await table.locator("tbody tr").count(), 3);
  report.tableDetails = [];
  for (const en of [false, true]) {
    await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
    await page.getByRole("button", { name: en ? "Appearance" : "外观", exact: true }).click();
    await page.getByRole("radio", { name: en ? "High contrast" : "深色", exact: true }).check();
    await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 980), en ? 1100 : 1440);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    for (const [name, row, column] of [["converted", 0, 3], ["scope-direction", 0, 6], ["missing-target", 2, 6]]) {
      const cell = table.locator("tbody tr").nth(row).locator("th,td").nth(column);
      await table.evaluate(el => el.focus());
      await cell.evaluate(el => { const region=el.closest(".reproduction-table"), header=document.querySelector(".app-chrome"); region.scrollLeft+=el.getBoundingClientRect().left-region.getBoundingClientRect().left-16; window.scrollBy(0,el.getBoundingClientRect().top-(header?.getBoundingClientRect().height??0)-20); });
      await shot(`table-detail-${name}-${en ? "en" : "zh"}-200`);
      const text = await cell.innerText();
      if (name === "converted") assert.equal(text, "4.916666666666666");
      if (name === "scope-direction") assert.ok(text.includes(cmp) && text.includes(ref) && text.includes("points"));
      report.tableDetails.push({ name, en, row, column, text });
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
};

// Flow steps are checkpointed individually so restoration never repeats a
// successfully dispatched computation merely to repair a later UI assertion.
try {
  await launch();
  if (detailOnly) {
    await inspectTableDetails(); await checkpoint("middle-columns-and-third-target-checked");
  } else if (readableOnly) {
    await finalizeReadableDelivery(); await checkpoint("readable-final-delivery-verified");
  } else if (appearanceOnly) {
    report.previousAppearance ??= report.appearance;
    report.appearance = appearanceAOnly ? report.appearance.filter(row => row.name.startsWith("opinion-")) : []; report.appearanceComplete = false;
    await inspectAppearance(); report.appearanceComplete = true;
    report.finalCurrentReplyExport = await exportReplies("最终");
    const matrix = JSON.parse(await readFile(join(output, "最终意见处置矩阵.json"), "utf8"));
    assert.equal(matrix.format, "sestina-opinion-matrix-export");
    assert.equal(matrix.reproductionStatuses.length, 3);
    await checkpoint("appearance-and-current-matrix-export-verified");
  } else if (!process.argv.includes("--smoke")) {
    report.data ??= await importMaterial("合成两组数据.csv", dataText);
    report.paper ??= await importMaterial("合成论文目标.md", "合成工程演示，并非真实论文。\n\n表1：比较组减参照组的均值差报告为4.9167 points；使用Welch两独立组、双侧、95%置信水平。\n\n表2：均值差报告为99 points，用于显示差异。\n\n表3：第二年数据缺失，不能比较。\n");
    report.comments ??= await importMaterial("合成审阅意见.md", comments.join("\n\n") + "\n");
    report.templateRunId ??= await prepareTemplate(report.data);
    await checkpoint("prepared-template-without-execution");
    if (!report.contractId) { report.contractId = await freezeTargets(); await checkpoint("targets-frozen-before-execution"); }
    if (!report.runId || !report.executionProof) { report.runId = await executeProspective(); await checkpoint("real-welch-execution-verified"); }
    if (!report.reportId) { report.reportId = await compareAndAdopt(report.contractId, "prospective", "事前复现"); await checkpoint("report-adopted"); }
    if (!report.reportExported) { await exportReport(); report.reportExported = true; await checkpoint("report-exported"); }
    if (!report.manuscript) { await createManuscript(); await checkpoint("reproduction-incorporated-and-adopted-in-manuscript"); }
    if (!report.manuscriptExport) { await exportManuscript(); await checkpoint("manuscript-docx-pdf-zip-exported"); }
    if (!report.initialOpinion) await createOpinions();
    if (!report.initialReplies) { report.initialReplies = await saveAndAdoptReplies("initial", true); await checkpoint("author-replies-and-specific-evidence-adopted"); }
    if (!report.initialReplyExport) { report.initialReplyExport = await exportReplies("原版"); await checkpoint("initial-replies-exported"); }
    if (!report.selectiveUpdate) { await changeOnlyOneRule(); await checkpoint("exact-impact-and-selective-basis-update"); }
    if (!report.finalReplies) { report.finalReplies = await saveAndAdoptReplies("updated"); await checkpoint("selected-reply-basis-reviewed-and-adopted"); }
    if (!report.finalReplyExport) { report.finalReplyExport = await exportReplies("更新后"); await checkpoint("updated-replies-exported"); }
    if (!report.appearanceComplete) { await inspectAppearance(); report.appearanceComplete = true; await checkpoint("appearance-checked"); }
    assert.ok(report.finalReplies, "acceptance_flow_not_complete");
  }
  assert.equal(report.errors.length, 0); assert.equal(report.externalRequests.length, 0);
  await shutdown(); await launch();
  assert.ok((await read("reproduction_report", { reportId: report.reportId })).adoption);
  const reopened = await workspace();
  for (const response of reopened.round.responses) assert.equal(response.text, report.replyTexts[response.id]);
  assert.deepEqual((await read("manuscript_read", { manuscriptId: report.manuscriptId })).manuscript, report.manuscript.manuscript);
  assert.equal((await read("agent_list")).length, 2);
  report.reopened = true; report.passed = true; await checkpoint("passed");
} catch (error) {
  report.passed = false; report.failure = error.stack ?? String(error);
  if (app) await shot(`failure-${report.stage}`).catch(() => {});
  await checkpoint(`failed-${report.stage}`); throw error;
} finally { await shutdown(); await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n"); }
