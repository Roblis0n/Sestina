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
const area = resolve(option("area") ?? join(root, ".tmp/agent-cycle/ols-20261029"));
const project = join(area, "合成 OLS 研究项目"), profile = join(area, "profile"), output = join(area, "交付样例"), reportPath = join(area, "report.json");
const filename = "合成多元回归数据.csv", outcome = "连续研究分数", predictor = "每周投入时长与较长的变量说明", predictor2 = "基线测量毫克数";
const csv = (v) => {
  const rows = ["subject_id," + outcome + "," + predictor + "," + predictor2];
  for (let i=0;i<40;i++) {
    const x=(i%11)+1, z=1000+(i*i%37)*100, noise=((i*17%23)-11)*(0.2+x/15);
    const y=7+1.7*x-0.0012*z+noise+(v && i%4===0 ? 4.2 : 0);
    rows.push(["s"+i,i===38?"NA":y,i===37?"NA":x,i===37||i===39?"NA":z].join(","));
  }
  rows.push(rows[1]); return rows.join("\n")+"\n";
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
await mkdir(project, { recursive: true }); await mkdir(output, { recursive: true });
const report = await readFile(reportPath, "utf8").then(JSON.parse, () => ({ passed: false, stage: "new", area, project, output, runs: [], screenshots: [], errors: [], externalRequests: [], pids: [] }));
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
  app.process().stderr.on("data", chunk => process.stdout.write(chunk));
  report.processMetrics??=[];report.processMetrics.push(...await app.evaluate(({app})=>app.getAppMetrics().map(item=>({pid:item.pid,creationTime:item.creationTime,type:item.type}))));
  report.pids.push({ pid: app.process().pid, at: new Date().toISOString() });
  page = await app.firstWindow(); page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => report.errors.push(`renderer:${error.message}`));
  page.on("request", (request) => { const url = request.url(); if (/^https?:/u.test(url) && !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/u.test(url)) report.externalRequests.push(url); });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop)).catch(async error => { process.stdout.write(JSON.stringify({url:page.url(),body:await page.locator("body").innerText(),windows:await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().map(win=>({url:win.webContents.getURL(),preferences:win.webContents.getLastWebPreferences()})))})+"\n"); throw error; });
  await expect(page.locator(".language-screen").or(page.getByRole("button", { name: /^(偏好设置|Preferences)$/u })).first()).toBeVisible();
  await switchLanguage(page, "zh-CN");
  await expect(page.getByRole("button", { name: "偏好设置", exact: true })).toBeVisible();
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  if (create) {
    await page.getByText("在此文件夹创建项目", { exact: true }).click();
    await page.getByLabel("项目名称", { exact: true }).fill("合成 OLS 研究项目");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建项目", exact: true }).click();
  } else await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect((await projectSection(page, "研究任务"))).toBeVisible({ timeout: 60_000 });
};
const shutdown = async () => {
  if (!app) return;
  const current = app; app = undefined;
  report.processMetrics??=[];report.processMetrics.push(...await current.evaluate(({app})=>app.getAppMetrics().map(item=>({pid:item.pid,creationTime:item.creationTime,type:item.type}))).catch(()=>[]));
  await current.evaluate(({ app: instance }) => instance.exit(0)).catch(() => {});
  await current.close().catch(() => {});
  await writeFile(reportPath,JSON.stringify(report,null,2)+"\n");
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
  assert.deepEqual(parsed.ols, run.source.statistics.ols);
  assert.equal(parsed.methodId, "ols-hc3"); assert.equal(parsed.ols.n, 38); assert.equal(parsed.excludedRows, 3);
  const path = join(area, `真实分析-${ordinal}-statistics.json`);
  if (smoke) assert.equal(sha(await readFile(path)), output.payload.digest);
  else await writeFile(path, text, "utf8");
  return { runId: run.runId, jobAttemptId: jobs[0].id, sourceId: run.source.sourceId, outputPath: path, outputDigest: output.payload.digest, outputBytes: Buffer.byteLength(text), modelAttempts: 0, budgetRequests: 0 };
};
const analysis = async (ordinal, data) => {
  const goal = "OLS 合成验收 " + ordinal + "：明确多列映射与 HC3 推断";
  let run = (await read("agent_list")).find(item => item.goal === goal);
  if (!run) {
    await (await projectSection(page, "研究任务")).click();
    await ensureTaskWorkflow(page, "research"); const form=page.locator("#research-workflow-inputs");
    if (!(await form.evaluate(element => element.open))) await form.locator("summary").first().click();
    await form.getByLabel("工作流", {exact:true}).selectOption("analysis");
    await form.getByLabel("研究目的（可选）", {exact:true}).fill(goal);
    await form.getByLabel("输入数据版本", {exact:true}).selectOption(data.artifact.activeRevisionId);
    await form.getByLabel("数据格式", {exact:true}).selectOption("csv");
    await form.getByLabel("分析方法", {exact:true}).selectOption("ols-hc3");
    await form.getByTestId("analysis-preview-source").click();
    await form.getByLabel("连续因变量 Y", {exact:true}).selectOption(outcome);
    await form.getByLabel("X: " + predictor, {exact:true}).check();
    await form.getByLabel("X: " + predictor2, {exact:true}).check();
    await form.getByLabel("个体标识（可选，仅帮助检查）", {exact:true}).selectOption("subject_id");
    for (const [field,meaning,unit] of [[outcome,"连续观察分数","points"],[predictor,"合成参与者的每周投入时间，保留原量纲","hours"],[predictor2,"合成参与者的基线数值测量","mg"]]) {
      await form.getByLabel(field+" 含义",{exact:true}).fill(meaning);
      await form.getByLabel(field+" 单位",{exact:true}).fill(unit);
      await form.getByLabel(field+" 缺失标记",{exact:true}).fill("NA");
    }
    await form.getByLabel("回归观察单位",{exact:true}).fill("合成个体观测");
    await form.getByLabel("回归样本单位",{exact:true}).fill("合成个体");
    await form.getByLabel("回归独立观测判断依据",{exact:true}).fill("合成技术数据；重复行按规则保留并明示；独立性属于研究者假设而非系统证明。");
    await form.getByRole("checkbox",{name:/我已判断观察相互独立/}).check();
    await form.getByTestId("analysis-preview-preparation").click();
    await expect(form.getByTestId("analysis-confirm-preparation")).toBeVisible();
    await expect(form.getByRole("region",{name:"回归完整案例准备",exact:true})).toContainText("41 → 3 → 38");
    await form.getByTestId("analysis-confirm-preparation").locator("input").check();
    // A changed unit invalidates the exact preparation authorization.
    await form.getByLabel(predictor+" 单位",{exact:true}).fill("hour");
    await expect(form.getByTestId("analysis-confirm-preparation")).toHaveCount(0);
    await expect(form.getByTestId("analysis-create-run")).toBeDisabled();
    await form.getByLabel(predictor+" 单位",{exact:true}).fill("hours");
    await form.getByTestId("analysis-preview-preparation").click();
    await form.getByTestId("analysis-confirm-preparation").locator("input").check();
    await shot("analysis-"+ordinal+"-preparation");
    if(ordinal===1) await appearanceSweep("preparation",form.locator(".ols-method-editor"));
    await form.getByTestId("analysis-create-run").click();
    await expect.poll(async()=>(await read("agent_list")).some(item=>item.goal===goal)).toBe(true);
    run=(await read("agent_list")).find(item=>item.goal===goal);
    report.runs.push({ordinal,runId:run.id,stage:"created"}); await checkpoint("run-"+ordinal+"-created");
  }
  await selectRun(run.id); let detail=await read("agent_read",{runId:run.id});
  if(detail.run.status==="draft") {
    const preview=await read("agent_preview",{runId:run.id});
    assert.equal(preview.analysisPlan.method.id,"ols-hc3"); assert.equal(preview.analysisPlan.backend,"isolated_python");
    await trusted(()=>page.getByRole("button",{name:"批准任务范围",exact:true}).click(),["isolated_python",preview.analysisPlan.codeDigest],"run-"+ordinal+"-grant");
    await expect(page.getByRole("button",{name:"开始任务",exact:true})).toBeVisible(); detail=await read("agent_read",{runId:run.id});
  }
  if(detail.run.status==="ready") await page.getByRole("button",{name:"开始任务",exact:true}).click();
  await expect.poll(async()=>(await read("agent_read",{runId:run.id})).run.status,{timeout:120000,intervals:[500,1000,2000]}).toBe("completed");
  const source=(await read("workflow_results_sources",{})).sources.find(item=>item.ref.runId===run.id);
  assert.ok(source); assert.equal(source.method.id,"ols-hc3"); assert.equal(source.statistics.ols.status,"estimable");
  assert.equal(source.statistics.ols.coefficients.length,3); assert.ok(source.statistics.ols.coefficients.every(c=>c.inferenceReason===null));
  const proof=await verifyActualRun({runId:run.id,source},ordinal); await shot("analysis-"+ordinal+"-completed"); return {runId:run.id,source,proof};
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
const createLocalResults = async (run, slot, authorEdit = false, adoptionTarget) => {
  const recovery=adoptionTarget?report[`${slot}Draft`]:undefined;
  if(recovery){
    const editor=await openLocalResults(recovery),view=await read("workflow_results_read",{runId:recovery.runId,candidateId:recovery.candidateId});
    let artifact=(await read("materials")).artifacts.find(item=>item.revisions.some(revision=>revision.managedMaterial?.results?.draftCandidateId===view.draftId));
    if(!artifact){
      await editor.locator("label").filter({hasText:"Results 保存目标"}).locator("select").selectOption(adoptionTarget.id);
      await editor.getByLabel("Results 采纳理由",{exact:true}).fill("明确采纳同一真实Run的紧凑系数表排版，保留历史Results及未选作者稿件。");
      await editor.getByRole("button",{name:"将 Results 送入正式审议",exact:true}).click();await approveReview(slot+"-results-adoption");
      artifact=(await read("materials")).artifacts.find(item=>item.revisions.some(revision=>revision.managedMaterial?.results?.draftCandidateId===view.draftId));
    }
    assert.ok(artifact);return {draft:recovery,artifact,view};
  }
  const panel = await resultsPanel(), goal = authorEdit ? "合成 OLS 结果：作者改写后选择性更新验证" : "合成 OLS 结果：报告明确方向、区间和局限";
  const previousCandidates=new Set(((await read("workflow_results_sources",{})).localDrafts??[]).map(item=>item.candidateId));
  await panel.getByLabel("选择分析作业和输出", { exact: true }).selectOption(run.source.sourceId);
  await expect(panel.getByRole("region", { name: "OLS＋HC3 已核验结果", exact: true })).toContainText(predictor);
  await panel.getByLabel("Results 写作目标", { exact: true }).fill(goal);
  await panel.getByRole("button", { name: "生成本地结果表与观察稿", exact: true }).click();
  const editor = panel.locator("section.results-draft");
  await expect(editor.getByLabel("结果表（完整口径块）", { exact: true })).toBeVisible();
  await expect(editor).toContainText(predictor);
  if (authorEdit) {
    const observation = editor.getByLabel("观察结果", { exact: true }).nth(2);
    await observation.fill((await observation.inputValue()) + " 作者补充：此观察仅针对合成样本，具体解释仍待复核。");
    await expect(editor).toContainText("文字已修改，原有数值与语境绑定待校准");
  }
  await editor.getByRole("button", { name: "保存 Results 草稿并查看完整差异", exact: true }).click();
  await expect(editor.getByText("完整 Markdown 成果预览", { exact: true })).toBeVisible();
  let drafts;
  await expect.poll(async () => { drafts = (await read("workflow_results_sources", {})).localDrafts ?? []; return drafts.some((item) => item.sourceId === run.source.sourceId && item.writingGoal === goal); }).toBe(true);
  const draft = drafts.find((item) => item.sourceId === run.source.sourceId && item.writingGoal === goal && !previousCandidates.has(item.candidateId));
  assert.ok(draft); const view = await read("workflow_results_read", { runId: draft.runId, candidateId: draft.candidateId });
  assert.ok(view.bindings.some((item) => item.metric === "coefficient" && item.termId === "field:"+predictor && item.modelId));
  report[`${slot}Draft`] = draft; await checkpoint(`${slot}-draft-saved`);
  if(adoptionTarget) await editor.locator("label").filter({hasText:"Results 保存目标"}).locator("select").selectOption(adoptionTarget.id);
  await editor.getByLabel("Results 采纳理由", { exact: true }).fill("核对真实运行、组方向与绑定；合成工程验收，研究解释仍由作者判断。");
  await editor.getByRole("button", { name: "将 Results 送入正式审议", exact: true }).click();
  await approveReview(`${slot}-results-adoption`);
  const artifacts = (await read("materials")).artifacts, artifact = artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.results?.draftCandidateId === view.draftId && revision.managedMaterial.results.candidateId === draft.candidateId));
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
const updateLocalResults = async (original, next, tableOnly = false) => {
  const editor = await openLocalResults(original.draft);
  const details = editor.locator("details").filter({ hasText: "新分析结果" }).first();
  if (!(await details.evaluate((element) => element.open))) await details.locator("summary").click();
  await editor.getByRole("button", { name: "载入可比较实际结果", exact: true }).click();
  await editor.locator("label").filter({ hasText: "已采纳稿件基线" }).locator("select").selectOption(original.artifact.activeRevisionId);
  await editor.getByLabel("另一份实际分析结果", { exact: true }).selectOption(next.source.sourceId);
  await editor.getByRole("button", { name: "比较结果与稿件影响", exact: true }).click();
  const comparison = editor.locator(".results-comparison"); await expect(comparison).toBeVisible();
  const scope = comparison.getByRole("group", { name: "选择 Results 更新范围", exact: true });
  await expect(scope).toBeVisible();await expect(scope.locator('label[data-result-block="results-table"]')).toBeVisible();
  const selectedIds=["results-table",...(tableOnly?[]:original.view.blocks.filter(block=>block.id.startsWith("ols-term_")&&block.bindingIds.some(id=>original.view.bindings.some(binding=>binding.id===id&&["intercept","field:"+predictor].includes(binding.termId)))).map(block=>block.id))];
  for (const label of await scope.locator("label").all()) { const box = label.getByRole("checkbox"); if (selectedIds.includes(await label.getAttribute("data-result-block"))) await box.check(); else await box.uncheck(); }
  assert.equal(await scope.getByRole("checkbox", { checked: true }).count(), selectedIds.length);
  await shot("results-selective-comparison");
  await editor.getByRole("button", { name: "生成所选更新的完整预览", exact: true }).click();
  if (original.view.blocks.some((block) => block.text.includes("作者补充：此观察仅针对合成样本"))) {
    const originalBlock = original.view.blocks.find((block) => block.text.includes("作者补充：此观察仅针对合成样本"));
    await expect(editor.getByLabel("观察结果", { exact: true }).nth(2)).toHaveValue(originalBlock.text);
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
const createFigure = async(run,slot,previous)=>{
  const workflow=await resultsPanel(), panel=workflow.getByRole("region",{name:/^(科研结果图形|Research result figures)$/,exact:true});
  await panel.getByRole("button",{name:"读取图形草稿与已采纳版本",exact:true}).click();
  if(previous) await panel.getByLabel("从确切已采纳图形开始修改／比较",{exact:true}).selectOption(previous.adoption.artifactId+"\u001f"+previous.adoption.revisionId);
  await panel.getByLabel("图形 Results 来源",{exact:true}).selectOption(run.source.sourceId);
  await expect(panel.getByLabel("图形指标",{exact:true})).toHaveValue("coefficient");
  await panel.getByLabel("单个回归系数",{exact:true}).selectOption("field:"+predictor);
  await panel.getByLabel("图形显示精度",{exact:true}).fill("4");
  const title="合成 OLS 单系数及 HC3 95% 区间 "+slot;
  await panel.getByLabel("图形标题",{exact:true}).fill(title);
  await panel.getByLabel("替代文本",{exact:true}).fill("每周投入时长的条件线性关联系数，单位 points / hours；HC3 95%置信区间与零参考线。");
  await panel.getByRole("button",{name:"生成／重新核对图形预览",exact:true}).click();
  await expect(panel.locator(".results-figure-preview img")).toBeVisible();
  await expect(panel.getByRole("region",{name:"系数及置信区间原始数值",exact:true})).toContainText(predictor);
  await shot(slot+"-figure-preview");
  if(slot==="initial") await appearanceSweep("coefficient-figure",panel.locator(".results-figure-preview"));
  if(slot==="readable") await appearanceSweep("readable-coefficient-figure",panel.locator(".results-figure-preview img"));
  await panel.getByRole("button",{name:"保存为新的不可变图形草稿版本",exact:true}).click();
  await panel.getByLabel("图形采纳 Review 理由",{exact:true}).fill("核对确切模型和单个term、单位、HC3区间与真实Run来源。");
  const selected=(await read("figures_list",{})).figures.find(item=>item.title===title);assert.ok(selected);
  await panel.getByRole("button",{name:"准备图形正式采纳 Review",exact:true}).click();await approveReview(slot+"-figure-adoption");
  const saved=await read("figures_read",{figureId:selected.figureId,draftId:selected.draftId});
  assert.ok(saved.adoption);assert.equal(saved.document.spec.kind,"ols-coefficient-ci");assert.equal(saved.document.spec.termId,"field:"+predictor);
  assert.equal(saved.document.plotData.points[0].contrastInterval.lower,run.source.statistics.ols.coefficients[1].ci95.lower);return saved;
};
const exportFigure = async (figure, slot) => {
  const workflow = await resultsPanel(), panel = workflow.getByRole("region", { name: /^(科研结果图形|Research result figures)$/, exact: true });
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
const createManuscript = async (results, figure, title = "合成 OLS 均值差及区间稿件") => {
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
  await panel.locator(".manuscript-figure-block").getByLabel("图注", { exact: true }).fill("合成样本的条件线性关联系数，单位 points / hours；HC3 95%置信区间，零线为参考。");
  const authorText = "作者说明：合成验收只核对数值来源，不证明代表性、独立性或因果关系。" + " 原文由作者保留。";
  const discussion = current.manuscript.sections.find((section) => section.kind === "discussion");
  if (discussion?.blocks.length) await panel.locator(".manuscript-section").filter({ hasText: discussion.blocks[0].id }).locator("textarea").first().fill(authorText);
  const authored = current.manuscript.sections.flatMap(section=>section.blocks).filter(block=>block.sourceBlockId?.startsWith("ols-term_")&&block.bindings.some(binding=>["intercept","field:"+predictor].includes(binding.termId)));
  assert.equal(authored.length,2);
  const authorMarker=" 作者补充：此处是针对旧样本的解释，更新后需明确核准。";
  for(const block of authored) if(!block.text.includes(authorMarker)) await panel.locator(".manuscript-block").filter({hasText:block.id}).getByLabel("作者可编辑文字",{exact:true}).fill(block.text+authorMarker);
  await panel.getByRole("button", { name: "保存稿件草稿", exact: true }).click();
  await expect.poll(async () => (await read("manuscript_read", { manuscriptId: entry.manuscriptId })).manuscript.sections.flatMap((section) => section.blocks).some((block) => block.figureRef?.revisionId === figure.adoption.revisionId)).toBe(true);
  current = await read("manuscript_read", { manuscriptId: entry.manuscriptId });
  assert.ok(current.manuscript.sections.flatMap((section) => section.blocks).some((block) => block.bindings?.some((binding) => binding.metric === "coefficient")));
  await panel.getByLabel("采纳理由", { exact: true }).fill("核对合成结果和已采纳图形，保留作者解释与独立性判断。");
  await panel.getByRole("button", { name: "准备正式采纳 Review", exact: true }).click();
  await approveReview(`manuscript-${sha(title).slice(0, 12)}-adoption`);
  const adopted = await read("manuscript_read", { manuscriptId: entry.manuscriptId }); assert.ok(adopted.adoption);
  return { manuscriptId: entry.manuscriptId, authorText, authored:authored.map(block=>({id:block.id,termId:block.bindings.find(binding=>binding.metric==="coefficient").termId})), adopted };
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
  assert.ok(markdown.includes(predictor) && markdown.includes(outcome));
  paths.markdown = join(output, `${slot}.md`); await writeFile(paths.markdown, markdown);
  const xml = Buffer.from(unzipSync(await readFile(paths.docx))["word/document.xml"]).toString("utf8");
  assert.ok(xml.includes(predictor) && xml.includes(outcome));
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
  let result=manuscript;
  for(const resolution of ["keep","replace"]){
    if(resolution==="keep"&&report.manuscriptKeep){result=report.manuscriptKeep;continue;}
    const panel=await openManuscript(result.manuscriptId), before=await read("manuscript_read",{manuscriptId:result.manuscriptId});
    const oldBlocks=before.manuscript.sections.flatMap(section=>section.blocks), selectedTerm=resolution==="keep"?"field:"+predictor:"intercept";
    const target=oldBlocks.find(block=>block.sourceBlockId?.startsWith("ols-term_")&&block.bindings.some(binding=>binding.termId===selectedTerm));assert.ok(target);
    const table=oldBlocks.find(block=>block.sourceBlockId==="results-table");assert.ok(table);
    const selectedIds=[target.id,...(resolution==="keep"?[table.id]:[])];
    await panel.getByRole("button",{name:"检查直接来源变化",exact:true}).click();
    const update=panel.locator(".manuscript-update-preview");await expect(update).toBeVisible();
    const scope=update.getByRole("group",{name:"选择局部更新范围",exact:true});
    for(const id of selectedIds)await scope.getByRole("checkbox",{name:new RegExp(id)}).check();
    await update.locator(".manuscript-source-option").filter({hasText:resultArtifact.activeRevisionId}).locator('input[name="update-results"]').check();
    const confirm=update.getByRole("button",{name:"只更新所选块／凭据",exact:true});await expect(confirm).toBeDisabled();
    if(resolution==="keep")await appearanceSweep("manuscript-author-conflict",update);
    await update.getByLabel("回归结果作者文字处理",{exact:true}).selectOption(resolution);
    await shot("manuscript-"+resolution+"-choice");await confirm.click();await expect(panel).toContainText("所选直接依赖已更新为当前草稿");
    let after=await read("manuscript_read",{manuscriptId:result.manuscriptId});const newBlocks=after.manuscript.sections.flatMap(section=>section.blocks);
    for(const old of oldBlocks)if(!selectedIds.includes(old.id))assert.deepEqual(newBlocks.find(block=>block.id===old.id),old,"unselected_block_changed:"+old.id);
    const changed=newBlocks.find(block=>block.id===target.id);assert.ok(changed);
    if(resolution==="keep"){assert.equal(changed.text,target.text);assert.equal(changed.bindingStatus,"needs_calibration");report.authorRewritePreserved={blockId:changed.id,text:changed.text,bindingStatus:changed.bindingStatus};}
    else {assert.ok(!changed.text.includes("作者补充：此处是针对旧样本的解释"));assert.ok(changed.bindings.some(binding=>binding.metric==="coefficient"&&binding.termId==="intercept"&&binding.rawValue===report.run2.source.statistics.ols.coefficients[0].estimate));report.authorReplaceVerified={blockId:changed.id,text:changed.text};}
    await panel.getByLabel("采纳理由",{exact:true}).fill("明确选择"+resolution+"作者改写冲突；未选文字、来源、图形和引用保留。");
    await panel.getByRole("button",{name:"准备正式采纳 Review",exact:true}).click();await approveReview("manuscript-"+resolution+"-adoption");
    after=await read("manuscript_read",{manuscriptId:result.manuscriptId});assert.ok(after.adoption);result={...manuscript,adopted:after};
    if(resolution==="keep"){report.manuscriptKeep=result;await checkpoint("manuscript-author-keep");}
  }
  return result;
};
const refreshManuscriptTable = async (manuscript,resultArtifact)=>{
  const panel=await openManuscript(manuscript.manuscriptId),before=await read("manuscript_read",{manuscriptId:manuscript.manuscriptId}),oldBlocks=before.manuscript.sections.flatMap(section=>section.blocks);
  const target=oldBlocks.find(block=>block.sourceBlockId==="results-table");assert.ok(target);
  await panel.getByRole("button",{name:"检查直接来源变化",exact:true}).click();const update=panel.locator(".manuscript-update-preview");await expect(update).toBeVisible();
  await update.getByRole("group",{name:"选择局部更新范围",exact:true}).getByRole("checkbox",{name:new RegExp(target.id)}).check();
  await update.locator(".manuscript-source-option").filter({hasText:resultArtifact.activeRevisionId}).locator('input[name="update-results"]').check();
  await update.getByRole("button",{name:"只更新所选块／凭据",exact:true}).click();await expect(panel).toContainText("所选直接依赖已更新为当前草稿");
  const current=await read("manuscript_read",{manuscriptId:manuscript.manuscriptId});
  for(const old of oldBlocks)if(old.id!==target.id)assert.deepEqual(current.manuscript.sections.flatMap(section=>section.blocks).find(block=>block.id===old.id),old,"unselected_block_changed:"+old.id);
  await panel.getByLabel("采纳理由",{exact:true}).fill("明确选用同一真实Run的可读系数表排版，保留未选作者文字与来源。");
  await panel.getByRole("button",{name:"准备正式采纳 Review",exact:true}).click();await approveReview("manuscript-readable-table-adoption");
  const adopted=await read("manuscript_read",{manuscriptId:manuscript.manuscriptId});assert.ok(adopted.adoption);return {...manuscript,adopted};
};

const appearanceSweep = async(name,target)=>{
  report.appearance??=[];
  for(const locale of ["zh-CN","en-US"]) for(const theme of ["light","dark","high_contrast"]) for(const width of [1100,1440]) for(const zoom of [100,200]) {
    if(report.appearance.some(item=>item.name===name&&item.locale===locale&&item.theme===theme&&item.width===width&&item.zoom===zoom))continue;
    await switchLanguage(page, locale);
    await page.evaluate(zoom=>document.documentElement.style.fontSize=zoom===200?"32px":"16px",zoom);
    await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setSize(width,1000),width);
    // Use the actual appearance controls for locale/theme; persistence keys alone are not a UI test.
    await openPreferences(page);
    const dialog=page.getByRole("dialog");
    const labels={light:/^(浅色|Light)$/,dark:/^(深色|Dark)$/, "high_contrast":/^(高对比|High contrast)$/};
    await dialog.getByRole("radio",{name:labels[theme]}).check();
    await dialog.getByRole("button",{name:/^(应用外观|Apply appearance)$/}).click();
    await expect(target).toBeVisible();await target.scrollIntoViewIfNeeded();
    const focusable=target.locator('input,button,select,textarea,[tabindex="0"]').first();
    if(await focusable.count())await focusable.focus();else await target.evaluate(element=>{element.tabIndex=0;element.focus();});
    await page.keyboard.press("Tab");await page.keyboard.press("Shift+Tab");
    const facts=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,focused:document.activeElement!==document.body,fontSize:getComputedStyle(document.documentElement).fontSize}));
    assert.ok(facts.scrollWidth<=facts.clientWidth+2&&facts.focused,JSON.stringify(facts));
    if(zoom===200)assert.ok(parseFloat(facts.fontSize)>=32);
    const region=target.locator('[role="region"][tabindex="0"]').first();
    if(await region.count()){await region.focus();await page.keyboard.press("ArrowRight");}
    await shot(name+"-"+locale+"-"+theme+"-"+width+"-"+zoom);report.appearance.push({name,locale,theme,width,zoom,...facts});
  }
  await page.evaluate(()=>document.documentElement.style.fontSize="16px");await switchLanguage(page, "zh-CN");
};
const appearance = async()=>{
  const workflow=await resultsPanel();await workflow.getByLabel("选择分析作业和输出",{exact:true}).selectOption(report.run2.source.sourceId);
  await appearanceSweep("coefficient-table",workflow.locator('section[aria-label="OLS＋HC3 已核验结果"],section[aria-label="Verified OLS + HC3 results"]'));
  report.appearanceComplete=true;
};
try {
  await launch(!report.projectCreated);report.projectCreated=true;await checkpoint("project-opened");
  if(!report.input1){report.input1=await importData(1);await checkpoint("input-v1");}
  if(!report.run1){report.run1=await analysis(1,report.input1);await checkpoint("run-v1");}
  if(!report.results1){report.results1=await createLocalResults(report.run1,"initial",false);await checkpoint("results-v1");}
  if(!report.figure1){report.figure1=await createFigure(report.run1,"initial");await checkpoint("figure-v1");}
  if(!report.manuscript1){report.manuscript1=await createManuscript(report.results1,report.figure1,"合成多元回归研究稿件");await checkpoint("manuscript-v1");}
  if(!report.export1){report.export1=await exportManuscript(report.manuscript1,"初版多元回归稿件");await checkpoint("export-v1");}
  if(!report.input2){report.input2=await importData(2,report.input1.artifact);await checkpoint("input-v2");}
  if(!report.run2){report.run2=await analysis(2,report.input2);await checkpoint("run-v2");}
  assert.notEqual(report.run1.source.ref.input.digest,report.run2.source.ref.input.digest);
  if(!report.results2){report.results2=await updateLocalResults(report.results1,report.run2);await checkpoint("results-v2");}
  if(!report.figure2){report.figure2=await createFigure(report.run2,"updated",report.figure1);await checkpoint("figure-v2");}
  if(!report.manuscript2){report.manuscript2=await updateManuscriptResults(report.manuscript1,report.results2);await checkpoint("manuscript-results-updated");}
  if(!report.manuscript3){report.manuscript3=await updateManuscriptFigure(report.manuscript2,report.figure2);await checkpoint("manuscript-figure-updated");}
  if(!report.export2){report.export2=await exportManuscript(report.manuscript3,"更新版多元回归稿件");await checkpoint("export-v2");}
  if(!report.figureExports){report.figureExports=await exportFigure(report.figure2,"回归系数与HC3区间");await checkpoint("figure-exported");}
  if(!report.appearanceComplete)await appearance();
  if(process.argv.includes("--readable-layout")){
    if(!report.readableResults){const readable=await createLocalResults(report.run2,"readable",false,report.results2);report.readableResults=readable.artifact;await checkpoint("readable-results-adopted");}
    if(!report.readableFigure){report.readableFigure=await createFigure(report.run2,"readable",report.figure2);assert.equal(report.readableFigure.document.assets.png.width,960);await checkpoint("readable-figure-adopted");}
    if(!report.readableTableManuscript){report.readableTableManuscript=await refreshManuscriptTable(report.manuscript3,report.readableResults);await checkpoint("readable-table-manuscript");}
    if(!report.finalManuscript){report.finalManuscript=await updateManuscriptFigure(report.readableTableManuscript,report.readableFigure);await checkpoint("readable-figure-manuscript");}
    if(!report.finalExport){report.finalExport=await exportManuscript(report.finalManuscript,"最终可读多元回归稿件");await checkpoint("final-readable-export");}
    if(!report.finalFigureExport){report.finalFigureExport=await exportFigure(report.readableFigure,"最终回归系数与HC3区间");await checkpoint("final-readable-figure-export");}
  }
  if(process.argv.includes("--final-export-check")&&!report.checkedExport){
    report.checkedExport=await exportManuscript(report.finalManuscript??report.manuscript3,"最终校核多元回归稿件");await checkpoint("checked-export");
  }
  const expectedManuscript=report.finalManuscript??report.manuscript3;
  await shutdown();await launch(false);
  const reopened=await read("manuscript_read",{manuscriptId:expectedManuscript.manuscriptId});assert.deepEqual(reopened.manuscript,expectedManuscript.adopted.manuscript);
  if(process.argv.includes("--final-code-check")&&!report.finalCodeRun){
    report.finalCodeRun=await analysis(3,report.input2);await checkpoint("final-code-run");
    const workflow=await resultsPanel();await workflow.getByLabel("选择分析作业和输出",{exact:true}).selectOption(report.finalCodeRun.source.sourceId);
    await expect(workflow.getByRole("region",{name:"OLS＋HC3 已核验结果",exact:true})).toContainText(predictor);
    const retained=await read("manuscript_read",{manuscriptId:expectedManuscript.manuscriptId});assert.deepEqual(retained.manuscript,expectedManuscript.adopted.manuscript,"A newer Run must not silently replace manuscript authority");
    await shutdown();await launch(false);
    const sources=(await read("workflow_results_sources",{})).sources;assert.ok(sources.some(source=>source.ref.runId===report.finalCodeRun.runId));
  }
  report.reopened=true;assert.deepEqual(report.errors,[]);assert.deepEqual(report.externalRequests,[]);report.passed=true;await checkpoint("passed");
} catch(error){report.failure=String(error?.stack??error);if(page&&!page.isClosed()){await shot("last-failure").catch(()=>{});await writeFile(join(area,"last-failure-ui.txt"),await page.locator("body").innerText().catch(()=>"UI unavailable"));}await checkpoint("failed");throw error;} finally{await shutdown();}
