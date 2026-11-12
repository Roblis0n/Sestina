import { _electron, expect as baseExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// Real built Research Room; all project mutations use its visible interface.
// The paper and comments below are synthetic technical acceptance material.
const expect = baseExpect.configure({ timeout: 45_000 });
const root = resolve(import.meta.dirname, "../..");
const area = resolve(process.argv.find(arg => arg.startsWith("--area="))?.slice(7) ?? join(root, ".tmp/agent-cycle/ols-reproduction-20261029"));
const project = join(area, "合成OLS复现研究项目"), profile = join(area, process.argv.includes("--fresh-profile") ? "profile-fresh" : "profile"), output = join(area, "交付样例"), reportPath = join(area, "report.json");
await mkdir(output, { recursive: true });
const report = await readFile(reportPath, "utf8").then(JSON.parse, () => ({ passed: false, stage: "new", project, output, pids: [], errors: [], externalRequests: [] }));
if (report.failure) { (report.previousFailures ??= []).push({ stage: report.stage, failure: report.failure }); delete report.failure; }
const checkpoint = async stage => { report.stage = stage; await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n"); process.stdout.write(`${stage}\n`); };
const sha = value => createHash("sha256").update(value).digest("hex");
const require = createRequire(join(root, "apps/desktop/package.json"));
const { unzipSync } = createRequire(join(root, "packages/core/package.json"))("fflate");
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const noGpuDiagnostic = process.argv.includes("--no-gpu-diagnostic");
const readableFinal = process.argv.includes("--readable-final");
const visualRefine = process.argv.includes("--visual-refine");
report.launchOptions = { noGpuDiagnostic, chromiumSandbox: true };
let app, page;
const reads = new Set(["materials", "material_source", "agent_list", "agent_read", "agent_preview", "workflow_results_sources", "reproduction_list", "reproduction_read", "reproduction_sources", "reproduction_report", "reproduction_compare", "manuscripts", "manuscript_read", "manuscript_check_updates", "workflow_opinions_list", "workflow_opinions_read", "workflow_opinions_delivery_choices", "read"]);
const read = async (action, input) => {
  assert.ok(reads.has(action));
  for (let attempt = 0; attempt < 25; attempt++) {
    const result = await page.evaluate(async ({ action, input }) => {
      const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
      return window.sestinaDesktop.commands[action]({ action, projectId: session.projectId, sessionGeneration: session.sessionGeneration, ...(action === "read" ? { reviewId: input } : input ? { input } : {}) });
    }, { action, input });
    if (result.ok) return result.value;
    if (result.error.code !== "confirmation_in_progress") throw Error(JSON.stringify(result.error));
    await new Promise(done => setTimeout(done, 100));
  }
  throw Error(`confirmation_did_not_settle:${action}`);
};
const launch = async () => {
  app = await _electron.launch({ executablePath: join(root, "apps/desktop/node_modules/electron/dist/electron.exe"), chromiumSandbox: true, args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1", ...(noGpuDiagnostic ? ["--disable-gpu", "--disable-software-rasterizer"] : [])], env });
  app.process().stderr.on("data", chunk => { (report.stderr ??= []).push(String(chunk)); process.stdout.write(chunk); });
  app.process().on("exit", (code, signal) => { process.stdout.write(`desktop exit code=${code} signal=${signal}\n`); });
  report.pids.push({ pid: app.process().pid, startedAt: new Date().toISOString(), profile });
  page = await app.firstWindow(); page.setDefaultTimeout(30_000);
  page.on("pageerror", error => report.errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") { (report.consoleErrors ??= []).push(message.text()); process.stdout.write(`console-error: ${message.text()}\n`); } });
  page.on("crash", () => { (report.runtimeEvents ??= []).push("renderer_crash"); });
  page.on("close", () => { (report.runtimeEvents ??= []).push("window_closed"); });
  await app.evaluate(({ BrowserWindow }) => { for (const win of BrowserWindow.getAllWindows()) win.webContents.on("render-process-gone", (_event, details) => { process.stderr.write(`renderer-gone:${JSON.stringify(details)}\n`); }); });
  page.on("request", request => { if (/^https?:/u.test(request.url())) report.externalRequests.push(request.url()); });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop)).catch(async error => { process.stdout.write(JSON.stringify({ url: page.url(), body: await page.locator("body").innerText().catch(() => ""), windows: await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => ({ url: win.webContents.getURL(), preferences: win.webContents.getLastWebPreferences() }))) }) + "\n"); throw error; });
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await shot("before-open-project");
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  report.openDiagnostic = await page.evaluate(async () => ({ url: location.href, text: document.body.innerText.slice(-4000), status: await window.sestinaDesktop.methods.kernelStatus() })).catch(error => ({ error: String(error), url: page.url() }));
  process.stdout.write(`open-status: ${JSON.stringify(report.openDiagnostic)}\n`);
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible({ timeout: 90_000 });
  const metrics = await app.evaluate(({ app: instance }) => instance.getAppMetrics());
  report.pids.push(...metrics.map(({ pid, creationTime, type }) => ({ pid, creationTime, type, profile })));
  await checkpoint("project-opened");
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
  await writeFile(join(area, `${name}.png`), Buffer.from(png, "base64"));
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
  await page.waitForURL(/\/project\/reviews\/[^/]+$/, { timeout: 120_000 });
  const id = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const review = await read("read", id), effect = review.review.effectDraft?.payload ?? review.review.effectDraft;
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), [effect.kind], name);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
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
const reproduction = () => page.getByRole("region", { name: /^(论文结果复现|Paper result reproduction)$/, exact: true });
const goReproduction = async () => { await page.getByRole("button", { name: "论文结果复现", exact: true }).click(); return reproduction(); };
const fill = (label, value) => reproduction().getByLabel(label, { exact: true }).fill(String(value));
const choose = (label, value) => reproduction().getByLabel(label, { exact: true }).selectOption(value);
const click = name => reproduction().getByRole("button", { name, exact: true }).click();
const selectGroup = async () => { await goReproduction(); await choose("目标组", report.groupId); };

const freezePostHoc = async () => {
  await goReproduction(); await click("新建 OLS 复现合同");
  const catalog = await read("reproduction_list");
  const table = catalog.olsTables.find(item => item.columns[1].method.variables.predictors.length >= 2 && item.columns[1].ref.runId === "run_fdd7b35f-34a3-4cc5-b37b-a3d88f4232fe") ?? catalog.olsTables.find(item => item.columns[1].method.variables.predictors.length >= 2);
  assert.ok(table, "exact_two_model_table_required");
  const column = table.columns[1], source = catalog.olsSources.find(item => item.modelId === column.modelId && item.source.ref.runId === column.ref.runId); assert.ok(source);
  report.selected = { table: { artifactId: table.artifactId, revisionId: table.revisionId, column: "right" }, modelId: column.modelId, runId: column.ref.runId, sourceRef: column.ref, method: column.method };
  await choose("双模型表版本", `${table.artifactId}:${table.revisionId}`);
  assert.equal(await reproduction().getByRole("button", { name: "使用所选表列的真实结果", exact: true }).isEnabled(), false);
  await choose("表中所选列", "right"); await click("使用所选表列的真实结果");
  await fill("目标组名称", "合成技术验收：OLS 原文逐项比较"); await choose("数据来源声明", "synthetic_demo"); await fill("来源声明依据", "固定合成技术验收，论文材料、变量和记录均为模拟；不是真实论文复现。");
  const method = column.method, stats = source.source.statistics.ols, predictors = method.variables.predictors;
  const terms = predictors.slice(0, 2).map(field => stats.coefficients.find(item => item.termId === `field:${field}`));
  assert.ok(terms.every(Boolean));
  const paperText = `合成技术验收材料，不是真实论文。表1模型B，OLS，因变量${method.variables.outcome}，完整自变量与控制项为${predictors.join("、")}；包含截距、无权重，完整案例。协方差报告为普通标准误，双侧Student-t检验，自由度n-k，95%区间。作者声明样本为合成记录，不证明与本机样本一致。\n\n合成表1模型B：${predictors[0]}系数 ${terms[0].estimate}；${predictors[1]}系数 ${terms[1].estimate}；有效n ${stats.n}；${predictors[0]}标准误 ${terms[0].standardError}。另有一项未提供所需材料。\n`;
  report.paper = await importMaterial("合成OLS论文原文.txt", paperText);
  await goReproduction();
  // Navigation unmounts the editor, so repeat the explicit exact-table choice.
  await click("新建 OLS 复现合同"); await choose("双模型表版本", `${table.artifactId}:${table.revisionId}`); await choose("表中所选列", "right"); await click("使用所选表列的真实结果");
  await fill("目标组名称", "合成技术验收：OLS 原文逐项比较"); await choose("数据来源声明", "synthetic_demo"); await fill("来源声明依据", "合成技术验收；不是实际论文或研究数据。");
  await choose("论文材料确切版本", `${report.paper.id}:${report.paper.activeRevisionId}`);
  const textSource = await read("material_source", { artifactId: report.paper.id, revisionId: report.paper.activeRevisionId });
  await choose("绑定原文片段", textSource.fragments[0].id); await click("将当前目标原文绑定为模型条件来源");
  const resultFragment = textSource.fragments.find(fragment => textSource.text.slice(fragment.locator.start, fragment.locator.end).includes(String(terms[0].estimate)));
  assert.ok(resultFragment, "reported_values_fragment_required"); await choose("绑定原文片段", resultFragment.id);
  await fill("论文表／图定位", "合成表1（人工标注）"); await fill("论文模型列标识", "模型B");
  await fill("论文因变量：论文名称", method.variables.outcome); await fill("论文因变量：定义", method.preparation.dictionary[method.variables.outcome].meaning); await fill("论文因变量：量纲／单位", method.preparation.dictionary[method.variables.outcome].unit); await choose("论文因变量：对应本地字段", method.variables.outcome);
  for (let i = 0; i < predictors.length; i++) {
    await click("添加论文变量或控制项"); const field = predictors[i], label = `论文自变量 ${i + 1}`;
    await fill(`${label}：论文名称`, field); await fill(`${label}：定义`, method.preparation.dictionary[field].meaning); await fill(`${label}：量纲／单位`, method.preparation.dictionary[field].unit); await choose(`${label}：对应本地字段`, field);
    if (i > 0) await choose(`变量 ${i + 1} 的作用`, "control");
  }
  for (const [label, value] of [["论文模型截距", "included"], ["论文模型权重", "none"], ["论文缺失处理", "complete_cases"], ["论文估计方法", "ols"], ["论文协方差方法", "classical"], ["论文检验方向", "two-sided"], ["论文参考分布", "student-t"], ["论文自由度约定", "n-k"]]) await choose(label, value);
  await fill("论文置信水平（空白为未知）", "0.95"); await fill("论文样本口径及依据（作者声明）", "合成记录；仅作者声明，与本机样本对应未证明。");
  const setTarget = async (name, reported, unit, metric, term, missing = false) => {
    await fill("指标名称", name); await fill("人工定位：页码、表图、行列", "合成表1模型B（人工标注）"); await fill("原报告数值文本", reported);
    await choose("论文数值的报告方式", "exact"); await fill("可计算目标值（空白为未知）", reported); await fill("目标单位", unit);
    await choose("OLS 结果指标", metric); if (term) await choose("确切回归项", term);
    await choose("事前比较规则", "absolute"); await fill("绝对容差", "0"); await fill("容差或区间依据（必填）", "合成材料直接保留本机值的完整十进制表示；技术验收使用零绝对误差。此合同事后形成。");
    if (missing) await fill("缺失资料或条件（每行一项）", "合成目标缺少相应论文资料，不作比较。");
  };
  await setTarget(`${predictors[0]} 系数`, terms[0].estimate, `points / hours`, "coefficient", terms[0].termId);
  await click("复制为另一目标"); await setTarget(`${predictors[1]} 系数`, terms[1].estimate, `points / mg`, "coefficient", terms[1].termId);
  await click("复制为另一目标"); await setTarget("有效样本 n", stats.n, "records", "effectiveRows", null);
  await click("复制为另一目标"); await setTarget(`${predictors[0]} 标准误`, terms[0].standardError, `points / hours`, "standardError", terms[0].termId);
  await click("复制为另一目标"); await setTarget("缺资料目标", terms[0].estimate, `points / hours`, "coefficient", terms[0].termId, true);
  await reproduction().getByLabel("确认本版目标、输入与比较规则；结果后修改将保存新版本", { exact: true }).check(); await click("保存目标合同新版本");
  await expect.poll(async () => (await read("reproduction_list")).groups.some(item => item.contract.title === "合成技术验收：OLS 原文逐项比较")).toBe(true);
  const saved = (await read("reproduction_list")).groups.find(item => item.contract.title === "合成技术验收：OLS 原文逐项比较");
  report.groupId = saved.groupId; report.contractId = saved.id; report.targetIds = saved.contract.targets.map(item => item.id);
  assert.equal(saved.contract.ols.selection.modelId, column.modelId); assert.deepEqual(saved.contract.ols.selection.table, report.selected.table); assert.equal(saved.contract.ols.selection.sourceRef.runId, column.ref.runId);
  await checkpoint("posthoc-contract-frozen");
};

const compareAndAdopt = async (contractId, label) => {
  await selectGroup(); await click("核验本次执行产物"); await click("生成确定性对照");
  const comparison = await read("reproduction_compare", { contractId, runId: report.selected.runId, timing: "post_hoc", sourceRef: report.selected.sourceRef });
  assert.equal(comparison.rows.length, 5); assert.equal(comparison.rows[0].conditions.inference, "not_required"); assert.equal(comparison.rows[3].conditions.inference, "mismatch"); assert.equal(comparison.rows[4].judgment, "missing_material");
  await expect(reproduction().getByRole("region", { name: "OLS 逐项数值比较", exact: true })).toBeVisible();
  await fill("复现说明", `${label}：核对确切模型、各变量及真实数值。普通标准误与HC3不符；论文样本对应未证明。`);
  await fill("局限与未完成项", "合成技术验收，不是真实论文复现；缺失材料、样本对应及推断条件保留未完成状态。");
  await fill("再次运行条件", "规则变化仅重新比较已有真实结果；改变模型或数据需另行明确授权。");
  await click("保存复现说明新版本");
  await expect.poll(async () => (await read("reproduction_read", { contractId })).reports.length).toBeGreaterThan(0);
  const saved = (await read("reproduction_read", { contractId })).reports.at(-1), view = await read("reproduction_report", { reportId: saved.id });
  assert.equal(view.verified, true); assert.equal(view.value.timing, "post_hoc");
  await click("进入审议并采纳复现说明"); await approveReview(`ols-${label}-report-adoption`);
  return saved.id;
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
const createManuscript = async () => {
  const panel = await openManuscript();
  if (await panel.getByRole("button", { name: "新建另一份稿件", exact: true }).count()) await panel.getByRole("button", { name: "新建另一份稿件", exact: true }).click();
  await panel.getByLabel("稿件标题", { exact: true }).fill("合成OLS复现与双模型表稿件");
  await panel.getByLabel("稿件语言（与界面语言分开）", { exact: true }).fill("zh-CN");
  await panel.locator(".manuscript-source-option").filter({ hasText: report.selected.table.revisionId }).getByRole("radio").check();
  await panel.locator(".manuscript-source-option").filter({ hasText: report.reportId }).getByRole("radio").check();
  await panel.getByRole("button", { name: "建立可编辑稿件", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
  report.manuscriptId = (await read("manuscripts")).manuscripts.find(item => item.title === "合成OLS复现与双模型表稿件").manuscriptId;
  let view = await read("manuscript_read", { manuscriptId: report.manuscriptId });
  assert.ok(view.manuscript.sections.flatMap(section => section.blocks).some(block => block.reproductionReportId === report.reportId));
  assert.ok(view.markdown.includes("每周投入") && view.markdown.includes("HC3"));
  const discussion = view.manuscript.sections.find(section => section.kind === "discussion");
  report.authorText = "合成技术验收作者文字：报告的比较不证明论文样本、独立性或因果结论；同稿更新应保留这段文字。";
  await panel.locator(".manuscript-section").filter({ hasText: discussion.blocks[0].id }).locator("textarea").first().fill(report.authorText);
  await panel.getByRole("button", { name: "保存稿件草稿", exact: true }).click();
  await panel.getByLabel("采纳理由", { exact: true }).fill("采纳合成双模型表及单模型复现报告，保留作者文字与条件限制。");
  await panel.getByRole("button", { name: "准备正式采纳 Review", exact: true }).click(); await approveReview("manuscript-initial-adoption");
  view = await read("manuscript_read", { manuscriptId: report.manuscriptId }); assert.ok(view.adoption);
  report.manuscript = view; await checkpoint("manuscript-with-table-and-report-adopted");
};
const comments = ["意见一：请分别核对两项系数、普通标准误与HC3的区别。", "意见二：请说明样本对应和缺资料目标的状态。"];
const opinions = () => page.getByRole("region", { name: /^(意见处理与逐条回复|Opinion handling and point-by-point replies)$/, exact: true });
const openOpinions = async () => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click(); const panel = opinions();
  if (!(await panel.locator(":scope > details").evaluate(element => element.open))) await panel.locator(":scope > details > summary").click();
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
const pendingMatrixReview = draftId => {
  const db = new DatabaseSync(join(project, ".sestina/state.sqlite"), { readOnly: true });
  try {
    const records = db.prepare("SELECT review_id,status,data FROM research_reviews WHERE status = ? ORDER BY created_at DESC").all("manifest_confirmed");
    for (const row of records) {
      const data = JSON.parse(row.data); let suggestion;
      try { suggestion = JSON.parse(data.suggestion); } catch { continue; }
      if (suggestion.kind === "opinion_matrix" && suggestion.roundCandidateId === report.roundId && suggestion.draftCandidateId === draftId && data.effectDraft?.payload?.kind === "register_material") return row.review_id;
    }
    return null;
  } finally { db.close(); }
};
const openSavedReview = async reviewId => {
  const review = await read("read", reviewId);
  assert.equal(review.review.status, "manifest_confirmed");
  await page.getByRole("link", { name: "今日 / 审议", exact: true }).click();
  const discard = page.getByRole("dialog").getByRole("button", { name: "放弃修改并离开", exact: true });
  if (await discard.count()) await discard.click();
  const result = await page.evaluate(async () => {
    const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
    return window.sestinaDesktop.commands.workspace({ action: "workspace", projectId: session.projectId, sessionGeneration: session.sessionGeneration, query: { view: "today", limit: 30 } });
  });
  assert.equal(result.ok, true); const reviews = result.value.items.filter(item => item.kind === "review"), index = reviews.findIndex(item => item.id === reviewId);
  assert.ok(index >= 0, `saved_review_not_visible:${reviewId}`);
  await page.getByRole("region", { name: "待处理审议", exact: true }).locator("li").nth(index).getByRole("button", { name: "继续审议", exact: true }).click();
};
const createOpinions = async () => {
  report.comments = await importMaterial("合成审稿意见.txt", comments.join("\n\n") + "\n");
  let panel = await openOpinions();
  if (!report.roundId) {
  await panel.getByLabel("选择已采纳稿件版本", { exact: true }).selectOption(`structured:${report.manuscriptId}:${report.manuscript.manuscript.draftId}`);
  await panel.getByLabel("选择意见材料版本", { exact: true }).selectOption(`${report.comments.id}\u001f${report.comments.activeRevisionId}`);
  await panel.getByRole("button", { name: "读取意见材料", exact: true }).click();
  const source = await read("material_source", { artifactId: report.comments.id, revisionId: report.comments.activeRevisionId });
  for (const comment of comments) {
    const fragment = source.fragments.find(item => source.text.slice(item.locator.start, item.locator.end).includes(comment)); assert.ok(fragment);
    await panel.getByLabel("选择意见原文片段", { exact: true }).selectOption(fragment.id); await panel.getByRole("button", { name: "添加所选原文意见", exact: true }).click();
  }
  await panel.getByRole("button", { name: "创建意见处理轮次", exact: true }).click();
  await expect.poll(async () => (await read("workflow_opinions_list")).length).toBeGreaterThan(0);
  report.roundId = (await read("workflow_opinions_list")).at(-1).candidateId; await checkpoint("opinion-round-created");
  }
  if (!(await workspace()).round.items.length) {
  for (let i = 0; i < comments.length; i++) await panel.getByRole("button", { name: "从整条原意见创建处理项", exact: true }).filter({ visible: true }).nth(i).click();
  const fields = panel.locator(".opinion-item");
  for (let i = 0; i < comments.length; i++) {
    await fields.nth(i).getByLabel("作者摘要（可编辑）", { exact: true }).fill(`合成事项 ${i + 1}`); await fields.nth(i).getByLabel("作者处置", { exact: true }).selectOption("explain");
    await fields.nth(i).getByLabel("必要理由", { exact: true }).fill("依据具体真实比较项说明边界，不自动关闭意见。");
  }
  await panel.getByRole("button", { name: "保存处置矩阵草稿", exact: true }).click();
  await expect.poll(async () => (await workspace()).round.items.length).toBe(comments.length);
  }
  let current = await workspace(); report.itemIds = current.round.items.map(item => item.id);
  if (!current.round.items[0].reproductionRefs?.length) {
  await addEvidence(report.itemIds[0], report.reportId, report.targetIds[0]); await addEvidence(report.itemIds[1], report.reportId, report.targetIds[4]);
  await panel.getByRole("button", { name: "保存处置矩阵草稿", exact: true }).click();
  await expect.poll(async () => (await workspace()).round.items[0].reproductionRefs?.length ?? 0).toBe(1);
  }
  current = await workspace(); report.initialOpinion = current;
  assert.equal(current.round.items[0].reproductionRefs[0].targetId, report.targetIds[0]);
  await checkpoint("specific-report-targets-linked");
};
const adoptReplies = async (initial = false) => {
  let panel = await openOpinions(), current = await workspace();
  if (initial && (!report.replyTexts || current.round.responses.some(response => response.text !== report.replyTexts[response.id] || !response.selected))) {
    report.replyTexts = {};
    for (const response of current.round.responses) {
      const text = `合成验收：依据报告 ${report.reportId} 的具体目标和真实 Run ${report.selected.runId}，保留变量、样本及推断方法的未完成条件。没有自动关闭意见。`;
      report.replyTexts[response.id] = text;
      const field = responseField(response.itemIds.join(", ")); await field.getByRole("checkbox", { name: /纳入本次回复/ }).check(); await field.getByLabel("作者逐条回复", { exact: true }).fill(text);
    }
    await panel.getByRole("button", { name: "保存回复草稿并预览", exact: true }).click();
    await expect.poll(async () => (await workspace()).round.responses.every(response => response.text === report.replyTexts[response.id])).toBe(true);
    current = await workspace();
  }
  for (const response of current.round.responses.filter(row => row.selected && row.staleReasons.length)) {
    const field = responseField(response.itemIds.join(", "));
    await field.getByLabel("本条回复依据复核理由（必填）", { exact: true }).fill("重新核对确切报告、对应目标及真实 Run，保留作者回复。");
    await field.getByRole("button", { name: "仅复核此条回复的当前依据", exact: true }).click();
    await expect.poll(async () => (await workspace()).round.responses.find(row => row.id === response.id).staleReasons.length).toBe(0);
  }
  await panel.getByRole("button", { name: "查看完整矩阵与回复预览", exact: true }).click();
  await panel.getByLabel("矩阵采纳理由", { exact: true }).fill("按目标核验真实比较及未完成条件。");
  current = await workspace();
  const pending = pendingMatrixReview(current.draftId);
  const started = Date.now(); report.matrixSubmissionStarted = new Date(started).toISOString(); await checkpoint(pending ? "resuming-matrix-review" : "matrix-review-submission-started");
  if (pending) { report.resumedMatrixReview = pending; await openSavedReview(pending); }
  else await panel.getByRole("button", { name: "将矩阵送入正式审议", exact: true }).click({ timeout: 120_000 });
  await page.waitForURL(/\/project\/reviews\/[^/]+$/, { timeout: 120_000 });
  (report.matrixReviewReadyMs ??= []).push({ resumed: Boolean(pending), elapsed: Date.now() - started });
  await approveReview("ols-opinion-matrix");
  (report.matrixElapsedMs ??= []).push(Date.now() - started); await checkpoint("matrix-review-adopted");
  panel = await openOpinions(); current = await workspace();
  const matrix = current.availableMatrices.filter(item => item.roundCandidateId === report.roundId).at(-1); assert.ok(matrix);
  await panel.getByLabel("本次回复依据的正式采纳矩阵", { exact: true }).selectOption(`${matrix.artifactId}:${matrix.revisionId}:${matrix.receiptId}`);
  await panel.getByLabel("回复采纳理由", { exact: true }).fill("采纳具体目标依据与作者说明；不关闭意见。");
  await panel.getByRole("button", { name: "将所选逐条回复送入正式审议", exact: true }).click(); await approveReview("ols-replies");
  await checkpoint(initial ? "original-replies-adopted" : "revised-replies-adopted");
};
const changeRule = async () => {
  await selectGroup(); await choose("编辑目标项", "0"); await fill("绝对容差", "0.1"); await fill("容差或区间依据（必填）", "研究者明确修改后验绝对容差为0.1；保持同一真实Run与报告原文。");
  await reproduction().getByLabel("确认本版目标、输入与比较规则；结果后修改将保存新版本", { exact: true }).check(); await click("保存目标合同新版本");
  await expect.poll(async () => (await read("reproduction_list")).groups.find(item => item.groupId === report.groupId)?.id).not.toBe(report.contractId);
  report.changedContractId = (await read("reproduction_list")).groups.find(item => item.groupId === report.groupId).id;
  const changed = await workspace(); report.impact = changed.round.responses.map(row => ({ id: row.id, itemIds: row.itemIds, staleReasons: row.staleReasons }));
  assert.ok(changed.round.responses.some(row => row.itemIds.includes(report.itemIds[0]) && row.staleReasons.length));
  report.changedReportId = await compareAndAdopt(report.changedContractId, "修改规则的后验比较");
  await openOpinions(); const old = issue(report.itemIds[0]).getByTestId("opinion-reproduction-evidence").filter({ hasText: report.targetIds[0] });
  await old.locator("..").getByRole("button", { name: "取消关联此比较项", exact: true }).click(); await addEvidence(report.itemIds[0], report.changedReportId, report.targetIds[0]);
  await opinions().getByRole("button", { name: "保存处置矩阵草稿", exact: true }).click();
  await expect.poll(async () => (await workspace()).round.items[0].reproductionRefs.find(ref => ref.targetId === report.targetIds[0]).reportId).toBe(report.changedReportId);
  const after = await workspace(); assert.deepEqual(after.round.items[1], report.initialOpinion.round.items[1]);
  assert.equal((await read("reproduction_report", { reportId: report.reportId })).verified, true);
  await checkpoint("changed-rule-report-and-opinion-review");
};
const updateManuscript = async (oldReportId = report.reportId, newReportId = report.changedReportId) => {
  const before = await read("manuscript_read", { manuscriptId: report.manuscriptId });
  if (before.manuscript.selection.reproductionReportId === newReportId) {
    const panel = await openManuscript();
    if (!before.adoption) { await panel.getByLabel("采纳理由", { exact: true }).fill("仅更新所选复现报告块，保留其他正文与双模型表。"); await panel.getByRole("button", { name: "准备正式采纳 Review", exact: true }).click(); await approveReview("manuscript-selective-update"); }
    report.manuscript = await read("manuscript_read", { manuscriptId: report.manuscriptId }); assert.ok(report.manuscript.adoption); return;
  }
  const block = before.manuscript.sections.flatMap(section => section.blocks).find(item => item.reproductionReportId === oldReportId); assert.ok(block);
  const panel = await openManuscript(); await panel.getByRole("button", { name: "检查直接来源变化", exact: true }).click();
  const option = panel.locator(".manuscript-source-option").filter({ hasText: newReportId });
  await option.getByRole("radio").check(); await panel.getByRole("button", { name: "预览所选复现报告变化", exact: true }).click();
  await expect(panel.getByRole("region", { name: "复现报告三方对照", exact: true })).toContainText(newReportId);
  await panel.getByRole("group", { name: "选择局部更新范围", exact: true }).getByLabel(new RegExp(block.id)).check();
  if (await panel.getByLabel("复现作者文字处理", { exact: true }).count()) await panel.getByLabel("复现作者文字处理", { exact: true }).selectOption("replace");
  if (await panel.getByRole("checkbox", { name: /关系尚不明确/ }).count()) await panel.getByRole("checkbox", { name: /关系尚不明确/ }).check();
  await panel.getByRole("button", { name: "只更新所选块／凭据", exact: true }).click();
  await expect.poll(async () => (await read("manuscript_read", { manuscriptId: report.manuscriptId })).manuscript.selection.reproductionReportId).toBe(newReportId);
  let after = await read("manuscript_read", { manuscriptId: report.manuscriptId });
  assert.equal(after.manuscript.manuscriptId, before.manuscript.manuscriptId);
  for (const prior of before.manuscript.sections.flatMap(section => section.blocks).filter(item => item.id !== block.id)) {
    const current = after.manuscript.sections.flatMap(section => section.blocks).find(item => item.id === prior.id); assert.ok(current); assert.equal(current.text, prior.text);
  }
  assert.ok(after.markdown.includes(report.authorText)); assert.ok(after.markdown.includes("每周投入") && after.markdown.includes("HC3"));
  await panel.getByLabel("采纳理由", { exact: true }).fill("仅替换所选复现报告块，保留双模型表和作者文字。");
  await panel.getByRole("button", { name: "准备正式采纳 Review", exact: true }).click(); await approveReview("manuscript-selective-update");
  after = await read("manuscript_read", { manuscriptId: report.manuscriptId }); assert.ok(after.adoption); report.manuscript = after;
  await checkpoint("same-manuscript-report-block-updated");
};
const delivery = async (final = false) => {
  const panel = await openManuscript(), handoff = panel.locator(".manuscript-handoff-section");
  await handoff.getByRole("button", { name: "读取已采纳版本", exact: true }).click();
  await handoff.getByLabel("选择稿件采纳版本", { exact: true }).selectOption(report.manuscript.manuscript.draftId);
  await handoff.getByLabel("返修意见轮", { exact: true }).selectOption(report.roundId); await handoff.getByRole("button", { name: "读取正式回复与矩阵", exact: true }).click();
  const choices = await read("workflow_opinions_delivery_choices", { candidateId: report.roundId }), reply = choices.replies.at(-1); assert.ok(reply);
  const matrix = choices.matrices.find(item => item.revisionId === reply.matrix.revisionId && item.receiptId === reply.matrix.receiptId); assert.ok(matrix);
  await handoff.getByLabel("正式逐条回复版本", { exact: true }).selectOption(reply.revisionId); await handoff.getByLabel("对应意见矩阵版本", { exact: true }).selectOption(matrix.revisionId);
  await handoff.getByRole("button", { name: "读取导出内容与限制", exact: true }).click(); await expect(handoff.getByRole("region", { name: "统一返修版本核验", exact: true })).toBeVisible();
  for (const id of [report.reportId, report.changedReportId, report.readableReportId].filter(Boolean)) {
    const checkbox = handoff.getByLabel(`纳入复现报告 ${id}`, { exact: true }); if (await checkbox.count()) await checkbox.check();
  }
  await handoff.getByRole("button", { name: "读取导出内容与限制", exact: true }).click(); await handoff.getByRole("button", { name: "生成所选格式", exact: true }).click();
  await expect(handoff.getByRole("region", { name: "冻结导出预览", exact: true })).toBeVisible({ timeout: 120_000 });
  const prefix = final ? "最终可读OLS" : "合成OLS";
  const paths = { docx: join(output, `${prefix}返修稿件.docx`), pdf: join(output, `${prefix}返修稿件.pdf`), zip: join(output, `${prefix}完整返修交付包.zip`) };
  for (const [kind, label] of [["docx", "保存 DOCX"], ["pdf", "保存 PDF"], ["zip", "保存包含所选格式的交接包"]]) {
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, paths[kind]); await handoff.getByRole("button", { name: label, exact: true }).click();
    await expect.poll(() => stat(paths[kind]).then(item => item.size, () => 0), { timeout: 120_000 }).toBeGreaterThan(100);
  }
  const archive = unzipSync(await readFile(paths.zip)), names = Object.keys(archive).sort();
  for (const name of ["研究稿件.md", "研究稿件.docx", "研究稿件.pdf", "逐条回复.md", "意见处置矩阵.md", "意见处置矩阵.json", "来源与运行索引.json", "返修来源与版本索引.json"]) assert.ok(archive[name], `missing_delivery_file:${name}`);
  assert.equal(sha(archive["研究稿件.docx"]), sha(await readFile(paths.docx))); assert.equal(sha(archive["研究稿件.pdf"]), sha(await readFile(paths.pdf)));
  assert.ok(!names.some(name => /reproduction\.json|statistics\.json|\.csv$|\.ipynb$|\.py$/i.test(name)));
  const index = JSON.parse(Buffer.from(archive["返修来源与版本索引.json"]).toString("utf8"));
  for (const item of index.files) { assert.ok(archive[item.path]); assert.equal(archive[item.path].length, item.bytes); assert.equal(sha(archive[item.path]), item.digest); }
  for (const name of ["研究稿件.md", "逐条回复.md", "意见处置矩阵.md", "意见处置矩阵.json", "返修来源与版本索引.json"]) await writeFile(join(output, final ? `最终${name}` : name), archive[name]);
  assert.ok(Buffer.from(archive["研究稿件.md"]).toString("utf8").includes(report.authorText));
  report.delivery = { paths, names, reply, matrix, reports: index.reports, hashes: { zip: sha(await readFile(paths.zip)), docx: sha(archive["研究稿件.docx"]), pdf: sha(archive["研究稿件.pdf"]) } };
  await checkpoint("revision-delivery-exported-and-inspected");
};
const exportReproductionReport = async (reportId = report.changedReportId) => {
  await selectGroup(); await choose("已保存复现说明", reportId); await click("准备本地导出清单");
  const paths = {};
  for (const name of ["论文结果复现说明.md", "目标与比较清单.json"]) {
    const path = join(output, `${reportId === report.readableReportId ? "最终可读OLS" : "最终OLS"}${name}`);
    await app.evaluate(({ BrowserWindow }, filePath) => { BrowserWindow.getAllWindows()[0].webContents.session.once("will-download", (_event, item) => item.setSavePath(filePath)); }, path);
    await reproduction().getByRole("button", { name: `保存 ${name}`, exact: true }).click(); await expect.poll(() => stat(path).then(item => item.size, () => 0)).toBeGreaterThan(0); paths[name] = path;
  }
  const exported = JSON.parse(await readFile(paths["目标与比较清单.json"], "utf8"));
  assert.equal(exported.reportId, reportId); assert.equal(exported.report.runId, report.selected.runId);
  assert.equal(exported.report.comparison.manifest?.projectionVersion, "ols-execution-index/1");
  const json = JSON.stringify(exported.report.comparison.manifest);
  assert.ok(!json.includes('"snapshotText"') && !json.includes('"completeRows"') && !json.includes('"sourceRecord"'));
  if (reportId === report.readableReportId) report.finalReproductionExport = paths; else report.reproductionExport = paths;
  await checkpoint("default-reproduction-export-checked");
};
const selectRun = async runId => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const runs = await read("agent_list"), index = runs.findIndex(run => run.id === runId); assert.ok(index >= 0);
  await page.getByRole("region", { name: "研究任务", exact: true }).locator(":scope > ul > li > button").nth(index).click();
  await expect(page.getByRole("heading", { name: runs[index].goal, exact: true })).toBeVisible();
};
const prospectiveRun = async () => {
  const goal = "合成技术验收：冻结后才执行的OLS准备", method = report.selected.method;
  report.runIdsBeforeProspective ??= (await read("agent_list")).map(item => item.id).sort();
  let template = (await read("agent_list")).find(item => item.goal === goal);
  if (!template) {
    await page.getByRole("button", { name: "研究任务", exact: true }).click(); const form = page.locator("#research-workflow-inputs");
    if (!(await form.evaluate(element => element.open))) await form.locator("summary").first().click();
    await form.getByLabel("工作流", { exact: true }).selectOption("analysis"); await form.getByLabel("研究目的（可选）", { exact: true }).fill(goal);
    await form.getByLabel("输入数据版本", { exact: true }).selectOption(report.selected.sourceRef.input.revisionId);
    await form.getByLabel("数据格式", { exact: true }).selectOption("csv"); await form.getByLabel("分析方法", { exact: true }).selectOption("ols-hc3"); await form.getByTestId("analysis-preview-source").click();
    await form.getByLabel("连续因变量 Y", { exact: true }).selectOption(method.variables.outcome);
    for (const field of method.variables.predictors) await form.getByLabel(`X: ${field}`, { exact: true }).check();
    if (method.variables.subject) await form.getByLabel("个体标识（可选，仅帮助检查）", { exact: true }).selectOption(method.variables.subject);
    for (const field of [method.variables.outcome, ...method.variables.predictors]) {
      await form.getByLabel(`${field} 含义`, { exact: true }).fill(method.preparation.dictionary[field].meaning); await form.getByLabel(`${field} 单位`, { exact: true }).fill(method.preparation.dictionary[field].unit ?? "");
      await form.getByLabel(`${field} 缺失标记`, { exact: true }).fill(method.preparation.missingMarkers[field].join("\n"));
    }
    await form.getByLabel("回归观察单位", { exact: true }).fill(method.preparation.observationUnit ?? ""); await form.getByLabel("回归样本单位", { exact: true }).fill(method.preparation.sampleUnit ?? "");
    await form.getByLabel("回归独立观测判断依据", { exact: true }).fill(method.independence.rationale); await form.getByRole("checkbox", { name: /我已判断观察相互独立/ }).check();
    await form.getByTestId("analysis-preview-preparation").click(); await form.getByTestId("analysis-confirm-preparation").locator("input").check(); await form.getByTestId("analysis-create-run").click();
    await expect.poll(async () => (await read("agent_list")).some(item => item.goal === goal)).toBe(true); template = (await read("agent_list")).find(item => item.goal === goal);
  }
  assert.equal(template.status, "draft"); report.templateRunId = template.id; await checkpoint("prospective-settings-saved-not-executed");
  if (!report.prospectiveContractId) {
    await goReproduction(); await click("新建 OLS 复现合同");
    const details = reproduction().locator("details").filter({ has: page.getByText("确切数据、方法与代码", { exact: true }) });
    if (!(await details.evaluate(element => element.open))) await details.locator("summary").click();
    await choose("选择已准备的分析任务设置", template.id); await click("复制所选任务的确切准备设置");
    await fill("目标组名称", "合成技术验收：事前OLS有效样本"); await choose("数据来源声明", "synthetic_demo"); await fill("来源声明依据", "合成技术验收；合同冻结后才批准执行。")
    await choose("论文材料确切版本", `${report.paper.id}:${report.paper.activeRevisionId}`);
    const textSource = await read("material_source", { artifactId: report.paper.id, revisionId: report.paper.activeRevisionId });
    await choose("绑定原文片段", textSource.fragments[0].id); await click("将当前目标原文绑定为模型条件来源");
    const resultFragment = textSource.fragments.find(item => textSource.text.slice(item.locator.start, item.locator.end).includes("有效n")); assert.ok(resultFragment); await choose("绑定原文片段", resultFragment.id);
    await fill("论文表／图定位", "合成表1"); await fill("论文模型列标识", "模型B");
    await fill("论文因变量：论文名称", method.variables.outcome); await fill("论文因变量：定义", method.preparation.dictionary[method.variables.outcome].meaning); await fill("论文因变量：量纲／单位", method.preparation.dictionary[method.variables.outcome].unit); await choose("论文因变量：对应本地字段", method.variables.outcome);
    for (let i = 0; i < method.variables.predictors.length; i++) {
      await click("添加论文变量或控制项"); const field = method.variables.predictors[i], label = `论文自变量 ${i + 1}`;
      await fill(`${label}：论文名称`, field); await fill(`${label}：定义`, method.preparation.dictionary[field].meaning); await fill(`${label}：量纲／单位`, method.preparation.dictionary[field].unit); await choose(`${label}：对应本地字段`, field);
      if (i) await choose(`变量 ${i + 1} 的作用`, "control");
    }
    for (const [label, value] of [["论文模型截距", "included"], ["论文模型权重", "none"], ["论文缺失处理", "complete_cases"], ["论文估计方法", "ols"], ["论文协方差方法", "classical"], ["论文检验方向", "two-sided"], ["论文参考分布", "student-t"], ["论文自由度约定", "n-k"]]) await choose(label, value);
    await fill("论文置信水平（空白为未知）", "0.95"); await fill("论文样本口径及依据（作者声明）", "合成样本作者声明；与本机样本对应未证明。");
    await fill("指标名称", "有效样本 n"); await fill("人工定位：页码、表图、行列", "合成表1模型B"); await fill("原报告数值文本", "38"); await choose("论文数值的报告方式", "exact"); await fill("可计算目标值（空白为未知）", "38"); await fill("目标单位", "records"); await choose("OLS 结果指标", "effectiveRows");
    await choose("事前比较规则", "absolute"); await fill("绝对容差", "0"); await fill("容差或区间依据（必填）", "合成有效样本数为整数，事前要求精确一致。");
    await reproduction().getByLabel("确认本版目标、输入与比较规则；结果后修改将保存新版本", { exact: true }).check(); await click("保存目标合同新版本");
    await expect.poll(async () => (await read("reproduction_list")).groups.some(item => item.contract.title === "合成技术验收：事前OLS有效样本")).toBe(true);
    const saved = (await read("reproduction_list")).groups.find(item => item.contract.title === "合成技术验收：事前OLS有效样本"); report.prospectiveContractId = saved.id; report.prospectiveGroupId = saved.groupId;
    assert.equal(saved.contract.ols.selection.kind, "prospective"); assert.equal(saved.runs.length, 0); await checkpoint("prospective-contract-frozen-before-run");
  }
  await goReproduction(); await choose("目标组", report.prospectiveGroupId);
  const frozen = await read("reproduction_read", { contractId: report.prospectiveContractId });
  let runId = frozen.runs[0]?.id;
  if (!runId) {
    await click("准备已有分析任务"); await click("保存分析任务并前往批准"); await expect(page).toHaveURL(/\/project\/tasks\?run=/);
    runId = new URL(page.url()).searchParams.get("run"); assert.ok(runId); report.prospectiveRunId = runId; await checkpoint("prospective-run-created-not-started");
  } else { report.prospectiveRunId = runId; await selectRun(runId); }
  let detail = await read("agent_read", { runId }); assert.equal(detail.run.scope.reproductionOrigin.contractId, report.prospectiveContractId);
  if (detail.run.status === "draft") {
    const preview = await read("agent_preview", { runId }); assert.equal(preview.analysisPlan.method.id, "ols-hc3");
    await trusted(() => page.getByRole("button", { name: "批准任务范围", exact: true }).click(), [preview.analysisPlan.codeDigest, "isolated_python"], "prospective-ols-grant");
    await expect(page.getByRole("button", { name: "开始任务", exact: true })).toBeVisible({ timeout: 120_000 }); detail = await read("agent_read", { runId });
  }
  if (detail.run.status === "ready") await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect.poll(async () => (await read("agent_read", { runId })).run.status, { timeout: 120_000 }).toBe("completed");
  const sources = await read("reproduction_sources", { contractId: report.prospectiveContractId, runId, timing: "prospective" }); assert.equal(sources.sources.length, 1);
  const comparison = await read("reproduction_compare", { contractId: report.prospectiveContractId, runId, timing: "prospective", sourceRef: sources.sources[0].ref });
  assert.equal(comparison.timing, "prospective"); assert.equal(comparison.rows[0].binding.modelId.startsWith("olsmodel_"), true);
  report.prospectiveProof = { runId, sourceRef: sources.sources[0].ref, timing: comparison.timing, modelId: comparison.rows[0].binding.modelId }; await checkpoint("prospective-real-run-verified");
};
const appearanceSweep = async (name, target, table = false) => {
  report.appearance ??= [];
  for (const en of [false, true]) for (const [theme, zh, english] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) for (const width of [1100, 1440]) for (const percent of [100, 200]) {
    if (report.appearance.some(item => item.name === name && item.en === en && item.theme === theme && item.width === width && item.percent === percent)) continue;
    await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
    await page.getByRole("button", { name: en ? "Appearance" : "外观", exact: true }).click(); await page.getByRole("radio", { name: en ? english : zh, exact: true }).check(); await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
    await app.evaluate(({ BrowserWindow }, n) => { const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setContentSize(n, 980); }, width);
    await page.evaluate(size => { document.documentElement.style.fontSize = `${size}%`; }, percent);
    await expect(target).toBeVisible(); await target.evaluate(element => element.scrollIntoView({ block: "start" }));
    const focus = table ? target : target.locator('input,button,select,textarea,[tabindex="0"]').first(); await focus.focus();
    if (table) { const scrollable = await target.evaluate(element => element.scrollWidth > element.clientWidth + 1); await page.keyboard.press("ArrowRight"); if (scrollable) await expect.poll(() => target.evaluate(element => element.scrollLeft)).toBeGreaterThan(0); await target.evaluate(element => { element.scrollLeft = 0; }); }
    else { await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab"); await page.locator(":focus").scrollIntoViewIfNeeded(); }
    await target.evaluate(element => { const header = document.querySelector(".app-chrome"), offset = header?.getBoundingClientRect().height ?? 0; window.scrollBy(0, element.getBoundingClientRect().top - offset - 16); });
    const dimensions = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, fontSize: getComputedStyle(document.documentElement).fontSize, focused: document.activeElement !== document.body }));
    assert.ok(dimensions.scrollWidth <= dimensions.clientWidth + 2 && dimensions.focused, `layout_or_focus:${name}:${en}:${theme}:${width}:${percent}`);
    await shot(`${name}-${en ? "en" : "zh"}-${theme}-${width}-${percent}`); report.appearance.push({ name, en, theme, width, percent, ...dimensions });
    if (report.appearance.filter(item => item.name === name).length % 12 === 0) process.stdout.write(`appearance ${name}: ${report.appearance.filter(item => item.name === name).length}/24\n`);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; }); await page.getByRole("button", { name: "中文", exact: true }).click();
};
const inspectAppearance = async () => {
  await selectGroup(); await choose("编辑目标项", "0");
  await appearanceSweep("ols-target-mapping", reproduction().getByLabel(/^(OLS 结果指标|OLS result metric)$/).locator(".."));
  await click("核验本次执行产物"); await click("生成确定性对照");
  await appearanceSweep("ols-comparison", reproduction().locator(".ols-reproduction-table"), true);
  await choose("已保存复现说明", report.readableReportId ?? report.changedReportId);
  const preview = reproduction().locator("details").filter({ has: page.getByText("完整复现说明预览", { exact: true }) });
  if (!(await preview.evaluate(element => element.open))) await preview.locator("summary").click();
  await appearanceSweep("ols-saved-report", reproduction().getByRole("article", { name: /^(已保存 OLS 可读复现报告|Saved readable OLS reproduction report)$/, exact: true }));
  await openOpinions();
  await appearanceSweep("ols-opinion-evidence", issue(report.itemIds[0]).getByTestId("opinion-reproduction-evidence").first().locator(".."));
  await checkpoint("ols-ui-appearance-checked");
};
const inspectFinalMapping = async () => {
  await selectGroup(); await choose("编辑目标项", "0");
  await appearanceSweep("ols-final-target-mapping", reproduction().getByLabel(/^(OLS 结果指标|OLS result metric)$/).locator(".."));
  await click("核验本次执行产物"); await click("生成确定性对照");
  const table = reproduction().locator(".ols-reproduction-table");
  for (const en of [false, true]) {
    await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
    await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setContentSize(1100, 980); });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await table.evaluate(element => { element.scrollLeft = 0; element.scrollIntoView({ block: "start" }); }); await table.focus();
    const scrollable = await table.evaluate(element => element.scrollWidth > element.clientWidth + 1);
    await page.keyboard.press("ArrowRight"); if (scrollable) await expect.poll(() => table.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    // Let the keyboard's compositor animation settle before resetting the view.
    await page.waitForTimeout(1200);
    await table.evaluate(element => { element.style.scrollBehavior = "auto"; element.scrollLeft = 0; });
    await page.waitForTimeout(250);
    const edges = await table.evaluate(element => { const region = element.getBoundingClientRect(), cell = element.querySelector("th"), bounds = cell?.getBoundingClientRect(), range = document.createRange(); if (cell) range.selectNodeContents(cell); const textBounds = range.getBoundingClientRect(); return { scrollLeft: element.scrollLeft, regionLeft: region.left, regionRight: region.right, cellLeft: bounds?.left, textLeft: textBounds.left, viewportWidth: innerWidth, documentScroll: document.documentElement.scrollLeft }; });
    (report.finalTableEdges ??= []).push({ en, ...edges });
    assert.ok(edges.scrollLeft <= 1, `table_not_reset:${JSON.stringify(edges)}`); assert.ok(edges.textLeft >= edges.regionLeft - 1 && edges.regionRight <= edges.viewportWidth + 1, `first_column_must_be_visible:${JSON.stringify(edges)}`);
    await shot(`ols-final-comparison-${en ? "en" : "zh"}-1100-200`);
    await table.evaluate(element => { element.scrollLeft = element.scrollWidth; });
    const right = await table.evaluate(element => { const region = element.getBoundingClientRect(), cell = element.querySelector("tbody tr td:last-child"), range = document.createRange(); if (cell) range.selectNodeContents(cell); const bounds = range.getBoundingClientRect(); return { scrollLeft: element.scrollLeft, regionRight: region.right, textRight: bounds.right }; });
    assert.ok(right.textRight <= right.regionRight + 1, `last_column_must_be_visible:${JSON.stringify(right)}`);
    await shot(`ols-final-comparison-${en ? "en" : "zh"}-right-1100-200`);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; }); await page.getByRole("button", { name: "中文", exact: true }).click();
  report.finalMappingAppearance = true; await checkpoint("final-localized-mapping-and-table-checked");
};
const createReadableReport = async () => {
  await selectGroup(); await choose("已保存复现说明", report.changedReportId);
  const old = await read("reproduction_report", { reportId: report.changedReportId }); assert.equal(old.verified, true);
  const existing = (await read("reproduction_read", { contractId: report.changedContractId })).reports.find(item => item.parentId === report.changedReportId);
  if (existing) {
    const prior = await read("reproduction_report", { reportId: existing.id });
    if (prior.value.presentationVersion === "ols-readable/2" && prior.value.author.summary.includes("本版采用逐项可读")) {
      await choose("已保存复现说明", existing.id);
      if (!prior.adoption) { await click("进入审议并采纳复现说明"); await approveReview("ols-readable-report-adoption"); }
      report.readableReportId = existing.id; await checkpoint("readable-report-version-adopted"); return;
    }
  }
  await fill("复现说明", `${old.value.author.summary}\n\n本版采用逐项可读的模型条件与状态文字；比较和同一真实执行身份不变。`);
  const before = await read("reproduction_read", { contractId: report.changedContractId });
  await click("保存复现说明新版本");
  await expect.poll(async () => (await read("reproduction_read", { contractId: report.changedContractId })).reports.length).toBeGreaterThan(before.reports.length);
  const next = (await read("reproduction_read", { contractId: report.changedContractId })).reports.at(-1), result = await read("reproduction_report", { reportId: next.id });
  assert.equal(result.verified, true); assert.equal(result.value.presentationVersion, "ols-readable/2"); assert.equal(result.value.runId, report.selected.runId); assert.deepEqual(result.value.comparison, old.value.comparison);
  await click("进入审议并采纳复现说明"); await approveReview("ols-readable-report-adoption");
  report.readableReportId = next.id; await checkpoint("readable-report-version-adopted");
};
const rebindReadableEvidence = async () => {
  await openOpinions(); const before = await workspace(), unchanged = structuredClone(before.round.items[1]);
  if (before.round.items[0].reproductionRefs.some(ref => ref.targetId === report.targetIds[0] && ref.reportId === report.readableReportId)) { assert.deepEqual(before.round.items[1], report.initialOpinion.round.items[1]); return; }
  const old = issue(report.itemIds[0]).getByTestId("opinion-reproduction-evidence").filter({ hasText: report.targetIds[0] });
  await old.locator("..").getByRole("button", { name: "取消关联此比较项", exact: true }).click(); await addEvidence(report.itemIds[0], report.readableReportId, report.targetIds[0]);
  await opinions().getByRole("button", { name: "保存处置矩阵草稿", exact: true }).click();
  await expect.poll(async () => (await workspace()).round.items[0].reproductionRefs.find(ref => ref.targetId === report.targetIds[0]).reportId).toBe(report.readableReportId);
  const after = await workspace(); assert.deepEqual(after.round.items[1], unchanged);
  assert.ok(after.round.responses.some(response => response.itemIds.includes(report.itemIds[0]) && response.staleReasons.length));
  await checkpoint("readable-report-target-rebound-other-opinion-unchanged");
};

try {
  await launch();
  if (visualRefine) {
    await inspectFinalMapping(); await shutdown(); await launch();
    const reopened = await read("manuscript_read", { manuscriptId: report.manuscriptId }); assert.deepEqual(reopened.manuscript, report.manuscript.manuscript); assert.deepEqual(reopened.adoption, report.manuscript.adoption);
    for (const id of [report.reportId, report.changedReportId, report.readableReportId]) assert.equal((await read("reproduction_report", { reportId: id })).verified, true);
    const ids = (await read("agent_list")).map(item => item.id).sort(); assert.deepEqual(ids.filter(id => !report.runIdsBeforeProspective.includes(id)).sort(), [report.templateRunId, report.prospectiveRunId].sort());
    report.reopened = true; report.passed = true; await checkpoint("final-localized-build-reopened");
  } else if (readableFinal) {
    if (!report.readableReportId) await createReadableReport();
    if (!report.readableEvidenceBound) { await rebindReadableEvidence(); report.readableEvidenceBound = true; await checkpoint("readable-evidence-saved"); }
    if (!report.readableManuscriptUpdated) { await updateManuscript(report.changedReportId, report.readableReportId); report.readableManuscriptUpdated = true; await checkpoint("readable-same-manuscript-updated"); }
    if (!report.readableRepliesAdopted) { await adoptReplies(); report.readableRepliesAdopted = true; await checkpoint("readable-replies-adopted"); }
    if (!report.readableDelivery) { report.initialDelivery ??= report.delivery; await delivery(true); report.readableDelivery = report.delivery; await checkpoint("readable-delivery-frozen"); }
    if (!report.finalReproductionExport) await exportReproductionReport(report.readableReportId);
    if (!report.finalAppearanceChecked) { report.appearance = []; await inspectAppearance(); report.finalAppearanceChecked = true; await checkpoint("final-appearance-complete"); }
    await shutdown(); await launch();
    const reopened = await read("manuscript_read", { manuscriptId: report.manuscriptId }); assert.deepEqual(reopened.manuscript, report.manuscript.manuscript); assert.deepEqual(reopened.adoption, report.manuscript.adoption);
    for (const id of [report.reportId, report.changedReportId, report.readableReportId]) assert.equal((await read("reproduction_report", { reportId: id })).verified, true);
    const ids = (await read("agent_list")).map(item => item.id).sort(); assert.deepEqual(ids.filter(id => !report.runIdsBeforeProspective.includes(id)).sort(), [report.templateRunId, report.prospectiveRunId].sort());
    report.reopened = true; report.passed = true; await checkpoint("final-readable-delivery-reopened");
  } else {
  if (!report.runIdsBeforeProspective && !report.prospectiveRunId) { report.runIdsBeforeProspective = (await read("agent_list")).map(item => item.id).sort(); await checkpoint("existing-runs-recorded"); }
  if (!report.contractId) await freezePostHoc();
  if (!report.reportId) { report.reportId = await compareAndAdopt(report.contractId, "原规则"); await checkpoint("original-report-adopted"); }
  if (!report.manuscript) await createManuscript();
  if (!report.initialOpinion) await createOpinions();
  if (!report.initialRepliesAdopted) { await adoptReplies(true); report.initialRepliesAdopted = true; await checkpoint("initial-replies-complete"); }
  if (!report.changedReportId) await changeRule();
  if (!report.updatedManuscript) { await updateManuscript(); report.updatedManuscript = true; await checkpoint("selective-update-complete"); }
  if (!report.finalRepliesAdopted) { await adoptReplies(); report.finalRepliesAdopted = true; await checkpoint("final-replies-complete"); }
  if (!report.delivery) await delivery();
  if (!report.reproductionExport) await exportReproductionReport();
  if (!report.prospectiveProof) await prospectiveRun();
  if (!report.appearanceChecked) { await inspectAppearance(); report.appearanceChecked = true; await checkpoint("appearance-complete"); }
  await shutdown(); await launch();
  const reopened = await read("manuscript_read", { manuscriptId: report.manuscriptId }); assert.deepEqual(reopened.manuscript, report.manuscript.manuscript); assert.deepEqual(reopened.adoption, report.manuscript.adoption);
  assert.equal((await read("reproduction_report", { reportId: report.reportId })).verified, true); assert.equal((await read("reproduction_report", { reportId: report.changedReportId })).verified, true);
  const ids = (await read("agent_list")).map(item => item.id).sort();
  assert.deepEqual(ids.filter(id => !report.runIdsBeforeProspective.includes(id)).sort(), [report.templateRunId, report.prospectiveRunId].sort());
  report.reopened = true; report.passed = true; await checkpoint("posthoc-delivery-reopened");
  }
} catch (error) {
  report.failure = String(error?.stack ?? error); await checkpoint(`failure-${report.stage}`); if (app) await shot("failure").catch(() => {}); process.exitCode = 1;
} finally {
  if (app) { const metrics = await app.evaluate(({ app: instance }) => instance.getAppMetrics()).catch(() => []); report.pids.push(...metrics.map(({ pid, creationTime, type }) => ({ pid, creationTime, type, profile }))); }
  await shutdown(); await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
}
