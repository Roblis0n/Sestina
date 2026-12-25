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
const area = resolve(option("area") ?? join(root, ".tmp/agent-cycle/ols-comparison-20261029"));
const project = join(area, "合成双模型研究项目"), profile = join(area, "profile"), output = join(area, "交付样例"), reportPath = join(area, "report.json");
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
const reads = new Set(["materials", "material_source", "agent_list", "agent_read", "agent_preview", "agent_candidate", "workflow_results_sources", "workflow_results_read", "workflow_read", "figures_list", "figures_read", "figures_preview", "manuscripts", "manuscript_read", "manuscript_check_updates", "manuscript_handoff_preview", "workflow_ols_comparison_preview", "workflow_ols_common_preview", "read"]);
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
    await page.getByLabel("项目名称", { exact: true }).fill("合成双模型研究项目");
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
  assert.equal(parsed.methodId, "ols-hc3"); assert.equal(parsed.ols.n, ordinal === 1 ? 39 : 38); assert.equal(parsed.excludedRows, ordinal === 1 ? 2 : 3);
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
    if (ordinal === 2) await form.getByLabel("X: " + predictor2, {exact:true}).check();
    await form.getByLabel("个体标识（可选，仅帮助检查）", {exact:true}).selectOption("subject_id");
    for (const [field,meaning,unit] of [[outcome,"连续观察分数","points"],[predictor,"合成参与者的每周投入时间，保留原量纲","hours"],...(ordinal === 2 ? [[predictor2,"合成参与者的基线数值测量","mg"]] : [])]) {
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
    await expect(form.getByRole("region",{name:"回归完整案例准备",exact:true})).toContainText(ordinal === 1 ? "41 → 2 → 39" : "41 → 3 → 38");
    await form.getByTestId("analysis-confirm-preparation").locator("input").check();
    // A changed unit invalidates the exact preparation authorization.
    await form.getByLabel(predictor+" 单位",{exact:true}).fill("hour");
    await expect(form.getByTestId("analysis-confirm-preparation")).toHaveCount(0);
    await expect(form.getByTestId("analysis-create-run")).toBeDisabled();
    await form.getByLabel(predictor+" 单位",{exact:true}).fill("hours");
    await form.getByTestId("analysis-preview-preparation").click();
    await form.getByTestId("analysis-confirm-preparation").locator("input").check();
    await shot("analysis-"+ordinal+"-preparation");
    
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
  assert.equal(source.statistics.ols.coefficients.length,ordinal === 1 ? 2 : 3); assert.ok(source.statistics.ols.coefficients.every(c=>c.inferenceReason===null));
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
  assert.ok(!Object.keys(archive).some(name => /preparation\.json|statistics\.json|reproduction\.json|input\.(csv|json)/.test(name)), "Raw inputs and full sample records are not default attachments");
  const tableRefs=manuscript.adopted.manuscript.sections.flatMap(section=>section.blocks).find(block=>block.sourceBlockId==="results-table")?.resultRefs;assert.equal(tableRefs?.length,2);
  for (const ref of tableRefs) assert.ok(markdown.includes(ref.runId) && xml.includes(ref.runId), "Both exact Run sources must be exported");
  paths.digests = Object.fromEntries(await Promise.all(Object.entries(paths).filter(([, value]) => typeof value === "string").map(async ([key, value]) => [key, sha(await readFile(value))])));
  return paths;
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
    await expect(target).toBeVisible();await target.evaluate(element=>{element.style.scrollMarginTop="5rem";element.scrollIntoView({block:"start"});});
    const focusable=target.locator('input,button,select,textarea,[tabindex="0"]').first();
    if(await focusable.count())await focusable.focus();else await target.evaluate(element=>{element.tabIndex=0;element.focus();});
    await page.keyboard.press("Tab");await page.keyboard.press("Shift+Tab");
    const facts=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,focused:document.activeElement!==document.body,fontSize:getComputedStyle(document.documentElement).fontSize}));
    assert.ok(facts.scrollWidth<=facts.clientWidth+2&&facts.focused,JSON.stringify(facts));
    if(zoom===200)assert.ok(parseFloat(facts.fontSize)>=32);
    const region=target.locator('[role="region"][tabindex="0"]').first();
    if(await region.count()){
      await region.evaluate(element=>{element.scrollLeft=0;});await region.focus();await page.keyboard.press("ArrowRight");
      if(await region.evaluate(element=>element.scrollWidth>element.clientWidth+2))await expect.poll(()=>region.evaluate(element=>element.scrollLeft)).toBeGreaterThan(0);
      await region.evaluate(element=>{element.scrollLeft=0;});
    }
    await shot(name+"-"+locale+"-"+theme+"-"+width+"-"+zoom);report.appearance.push({name,locale,theme,width,zoom,...facts});
  }
  await page.evaluate(()=>document.documentElement.style.fontSize="16px");await switchLanguage(page, "zh-CN");
};

const comparisonPanel = async () => {
  const parent=await resultsPanel(), panel=parent.getByTestId("ols-comparison-panel");
  if (!(await panel.evaluate(element=>element.open))) await panel.locator("summary").first().click();
  await panel.getByRole("button",{name:"刷新双模型来源",exact:true}).click();
  return panel;
};
const selectPair = async (left,right) => {
  const panel=await comparisonPanel();
  await panel.getByLabel("左模型来源",{exact:true}).selectOption("result:"+left.source.sourceId);
  await panel.getByLabel("右模型来源",{exact:true}).selectOption("result:"+right.source.sourceId);
  await panel.getByLabel("左模型标签",{exact:true}).fill("基础模型");
  await panel.getByLabel("右模型标签",{exact:true}).fill("加入基线控制变量的模型");
  return panel;
};
const executeExisting = async (id,side,tag="") => {
  await selectRun(id);let detail=await read("agent_read",{runId:id});
  if(detail.run.status==="draft"){
    const preview=await read("agent_preview",{runId:id});
    assert.equal(preview.analysisPlan.preparation.version,"2.0.0");
    await trusted(()=>page.getByRole("button",{name:"批准任务范围",exact:true}).click(),["isolated_python",preview.analysisPlan.codeDigest],`common-${side}-grant`);
    await expect(page.getByRole("button",{name:"开始任务",exact:true})).toBeVisible();
    detail=await read("agent_read",{runId:id});
  }
  if(detail.run.status==="ready")await page.getByRole("button",{name:"开始任务",exact:true}).click();
  await expect.poll(async()=>(await read("agent_read",{runId:id})).run.status,{timeout:120000,intervals:[500,1000,2000]}).toBe("completed");
  const source=(await read("workflow_results_sources",{})).sources.find(source=>source.ref.runId===id);assert.ok(source);
  assert.equal(source.statistics.ols.n,38);assert.equal(source.statistics.ols.status,"estimable");
  const full=await inspectRun(id);assert.equal(full.records.filter(record=>record.kind==="attempt"&&record.payload.type==="provider").length,0);
  const text=await candidateText(id,source.ref.output.candidateId,source.ref.output.digest);
  const path=join(area,`${tag}共同样本-${side}-statistics.json`);await writeFile(path,text);
  const field=tag?"originActualCommon":"actualCommon";report[field]??=[];report[field][side]={runId:id,output:path,digest:source.ref.output.digest};
  return {runId:id,source};
};
const commonSample = async () => {
  let panel=await selectPair(report.run1,report.run2);
  const before=(await read("agent_list")).length;
  await panel.getByRole("button",{name:"核验实际样本关系与并列表",exact:true}).click();
  await expect(panel.getByRole("region",{name:"两模型实际样本关系",exact:true})).toContainText("已证明使用不同记录");
  await panel.getByRole("button",{name:"准备共同样本预览",exact:true}).click();
  await expect(panel.getByRole("region",{name:"共同样本准备与独立执行",exact:true})).toContainText("39 / 38");
  assert.equal((await read("agent_list")).length,before);
  await expect(panel.getByRole("button",{name:"保存左模型共同样本配置",exact:true})).toBeDisabled();
  if(!report.commonAppearance){await appearanceSweep("common-sample",panel);report.commonAppearance=true;await checkpoint("common-sample-appearance");}
  await panel.getByTestId("ols-common-confirm").check();
  await panel.getByRole("button",{name:"保存左模型共同样本配置",exact:true}).click();
  await expect.poll(async()=>(await read("agent_list")).filter(run=>run.scope.workflow?.config?.preparation?.commonSample?.side===0).length).toBe(1);
  const left=(await read("agent_list")).find(run=>run.scope.workflow?.config?.preparation?.commonSample?.side===0);assert.ok(left);
  await panel.getByRole("button",{name:"保存右模型共同样本配置",exact:true}).click();
  await expect.poll(async()=>(await read("agent_list")).filter(run=>run.scope.workflow?.config?.preparation?.commonSample?.side===1).length).toBe(1);
  const right=(await read("agent_list")).find(run=>run.scope.workflow?.config?.preparation?.commonSample?.side===1);assert.ok(right);
  assert.equal(left.scope.workflow.config.preparation.commonSample.agreementDigest,right.scope.workflow.config.preparation.commonSample.agreementDigest);
  report.commonIds=[left.id,right.id];await checkpoint("common-settings-saved");
};
const adoptComparison = async (left=report.commonLeft,right=report.commonRight,goal="比较基础模型与加入控制变量的模型，保留两组确切来源，不作因果或稳健性结论。",target) => {
  const panel=await selectPair(left,right);
  await panel.getByRole("button",{name:"核验实际样本关系与并列表",exact:true}).click();
  await expect(panel.getByRole("region",{name:"两模型实际样本关系",exact:true})).toContainText("已证明使用相同记录");
  await panel.getByLabel("双模型写作目的",{exact:true}).fill(goal);
  await panel.getByRole("button",{name:"生成本地双模型表与说明稿",exact:true}).click();
  const editor=(await resultsPanel()).locator("section.results-draft");
  await expect(editor.getByRole("region",{name:"正式双模型并列表",exact:true})).toBeVisible();
  if(!report.tableAppearance){await appearanceSweep("two-model-table",editor);report.tableAppearance=true;await checkpoint("table-appearance");}
  await editor.getByRole("button",{name:"保存 Results 草稿并查看完整差异",exact:true}).click();
  const draft=(await read("workflow_results_sources",{})).localDrafts.find(item=>item.writingGoal===goal && item.sourceId===left.source.sourceId);assert.ok(draft);
  const view=await read("workflow_results_read",{runId:draft.runId,candidateId:draft.candidateId});assert.equal(view.olsComparison.sampleRelation.status,"same");
  report.comparisonDraft=draft;await checkpoint("comparison-draft-saved");
  if(target)await editor.locator("label").filter({hasText:"Results 保存目标"}).locator("select").selectOption(target.id);
  await editor.getByLabel("Results 采纳理由",{exact:true}).fill("已核对两模型变量、共同样本、HC3推断及确切独立Run，采纳比较表。");
  await editor.getByRole("button",{name:"将 Results 送入正式审议",exact:true}).click();await approveReview("comparison-results-adoption");
  const artifact=(await read("materials")).artifacts.find(item=>item.revisions.some(revision=>revision.managedMaterial?.results?.draftCandidateId===view.draftId));assert.ok(artifact);
  return {draft,view,artifact};
};
const createComparisonManuscript = async () => {
  let panel=await openManuscript(), entry=(await read("manuscripts")).manuscripts.find(item=>item.title==="双模型共同样本比较稿件");
  if(!entry){
    await panel.getByLabel("稿件标题",{exact:true}).fill("双模型共同样本比较稿件");
    await panel.getByLabel("稿件语言（与界面语言分开）",{exact:true}).fill("zh-CN");
    await panel.locator(".manuscript-source-option").filter({hasText:report.comparison.artifact.activeRevisionId}).getByRole("radio").check();
    await panel.getByRole("button",{name:"建立可编辑稿件",exact:true}).click();
    await expect(panel.getByRole("heading",{name:"章节结构",exact:true})).toBeVisible();
    entry=(await read("manuscripts")).manuscripts.find(item=>item.title==="双模型共同样本比较稿件");
  }
  assert.ok(entry);panel=await openManuscript(entry.manuscriptId);
  const current=await read("manuscript_read",{manuscriptId:entry.manuscriptId}), blocks=current.manuscript.sections.flatMap(section=>section.blocks);
  const discussion=current.manuscript.sections.find(section=>section.kind==="discussion"), target=discussion?.blocks[0];
  const marker="作者保留说明：此处只描述合成样本的条件线性关联，系数变化不能证明因果、机制或稳健性。";
  if(target){await panel.locator(".manuscript-block").filter({hasText:target.id}).getByLabel("作者可编辑文字",{exact:true}).fill(marker);await panel.getByRole("button",{name:"保存稿件草稿",exact:true}).click();}
  await panel.getByLabel("采纳理由",{exact:true}).fill("核对正式双模型原生表及两列来源，经本地Review采纳同一稿件。");
  await panel.getByRole("button",{name:"准备正式采纳 Review",exact:true}).click();await approveReview("comparison-manuscript-adoption");
  const adopted=await read("manuscript_read",{manuscriptId:entry.manuscriptId});assert.ok(adopted.adoption);
  assert.ok(blocks.some(block=>block.sourceBlockId==="results-table"));
  return {manuscriptId:entry.manuscriptId,adopted,marker};
};
const openComparisonDraft=async(original=report.comparison)=>{
  const panel=await resultsPanel(),draft=original.draft;
  await panel.getByLabel("恢复本地 Results 草稿",{exact:true}).selectOption(`${draft.runId}\u001f${draft.candidateId}`);
  await panel.getByRole("button",{name:"打开所选本地草稿",exact:true}).click();return panel.locator("section.results-draft");
};
const replaceOneColumn=async(original=report.comparison)=>{
  const editor=await openComparisonDraft(original), detail=editor.locator(".results-comparison");
  if(!(await detail.evaluate(element=>element.open)))await detail.locator(":scope > summary").click();
  const resumed=await read("workflow_results_read",{runId:original.draft.runId,candidateId:original.draft.candidateId});
  if(resumed.comparison?.olsColumnChange && resumed.olsComparison.columns[0].ref.runId===report.run1.runId){
    assert.deepEqual(resumed.olsComparison.columns[1],original.view.olsComparison.columns[1]);assert.equal(resumed.olsComparison.sampleRelation.status,"different");
    await expect(editor.getByRole("region",{name:"单列替换及样本声明变化",exact:true})).toContainText("已证明使用不同记录");
    await editor.getByLabel("Results 采纳理由",{exact:true}).fill("恢复已明确保存的单列更新预览，保留右模型与其他作者文字，核对后正式采纳。");
    await editor.getByRole("button",{name:"将 Results 送入正式审议",exact:true}).click();await approveReview("resumed-column-adoption");
    const artifact=(await read("materials")).artifacts.find(item=>item.id===original.artifact.id);assert.notEqual(artifact.activeRevisionId,original.artifact.activeRevisionId);report.updatedComparison=resumed;return artifact;
  }
  await editor.getByRole("button",{name:"载入可比较实际结果",exact:true}).click();
  await editor.locator("label").filter({hasText:"已采纳稿件基线"}).locator("select").selectOption(original.artifact.activeRevisionId);
  await editor.getByLabel("另一份实际分析结果",{exact:true}).selectOption(report.run1.source.sourceId);
  await editor.getByLabel("明确替换哪一列",{exact:true}).selectOption("left");
  await editor.getByRole("button",{name:"比较结果与稿件影响",exact:true}).click();
  await expect(editor.getByRole("region",{name:"单列替换及样本声明变化",exact:true})).toContainText("已证明使用不同记录");
  const scope=detail.getByRole("group",{name:"选择 Results 更新范围",exact:true});
  await expect(scope).toBeVisible();
  for(const label of await scope.locator("label").all()){const box=label.getByRole("checkbox");const id=await label.getAttribute("data-result-block");if(id==="results-table"||id==="ols-method-left")await box.check();else await box.uncheck();}
  const consent=detail.getByRole("checkbox",{name:/我已核对完整模型条件变化/});if(await consent.count())await consent.check();
  await shot("single-column-replacement");
  if(!report.updateAppearance){await appearanceSweep("single-column-update",detail);report.updateAppearance=true;await checkpoint("update-appearance");}
  await editor.getByRole("button",{name:"生成所选更新的完整预览",exact:true}).click();
  await expect(editor.locator('fieldset[data-result-block="results-table"]').getByRole("region",{name:"两模型实际样本关系",exact:true})).toContainText("已证明使用不同记录");
  const updated=await read("workflow_results_read",{runId:original.draft.runId,candidateId:original.draft.candidateId});
  assert.equal(updated.olsComparison.columns[0].ref.runId,report.run1.runId);assert.deepEqual(updated.olsComparison.columns[1],original.view.olsComparison.columns[1]);assert.equal(updated.olsComparison.sampleRelation.status,"different");
  report.updatedComparison=updated;await checkpoint("column-preview-saved");
  await editor.getByLabel("Results 采纳理由",{exact:true}).fill("明确只替换左模型，重新核验全表映射和样本差异，右列与作者文字保留。");
  await editor.getByRole("button",{name:"将 Results 送入正式审议",exact:true}).click();await approveReview("comparison-column-adoption");
  const artifact=(await read("materials")).artifacts.find(item=>item.id===original.artifact.id);assert.notEqual(artifact.activeRevisionId,original.artifact.activeRevisionId);return artifact;
};
const updateSameManuscript=async(manuscript=report.manuscript,artifact=report.replacedArtifact,allModels=false,finalTitle)=>{
  const before=await read("manuscript_read",{manuscriptId:manuscript.manuscriptId}), panel=await openManuscript(manuscript.manuscriptId);
  const targetBlocks=before.manuscript.sections.flatMap(section=>section.blocks).filter(block=>["results-table","ols-method-left",...(allModels?["ols-method-right"]:[])].includes(block.sourceBlockId));
  if(targetBlocks.length>=2&&targetBlocks.every(block=>block.resultMaterialRef?.revisionId===artifact.activeRevisionId)){
    if(finalTitle&&before.manuscript.title!==finalTitle){await panel.getByLabel("标题",{exact:true}).fill(finalTitle);await panel.getByRole("button",{name:"保存稿件草稿",exact:true}).click();}
    await panel.getByLabel("采纳理由",{exact:true}).fill("恢复已保存的局部更新草稿，核对未选作者原文与待校准标记后正式采纳。");
    await panel.getByRole("button",{name:"准备正式采纳 Review",exact:true}).click();await approveReview("resumed-manuscript-update");
    return {...manuscript,adopted:await read("manuscript_read",{manuscriptId:manuscript.manuscriptId})};
  }
  await panel.getByRole("button",{name:"检查直接来源变化",exact:true}).click();const update=panel.locator(".manuscript-update-preview");
  await expect.poll(async()=>(await update.count())+(await panel.getByRole("alert").count())).toBeGreaterThan(0);
  if(await panel.getByRole("alert").count()){const raw=await read("manuscript_check_updates",{manuscriptId:before.manuscript.manuscriptId,draftId:before.manuscript.draftId});const invalid=[];const walk=(value,path,depth=0)=>{if(value===undefined||typeof value==="number"&&!Number.isFinite(value)||depth>48||typeof value==="string"&&value.length>1048576)invalid.push({path,type:typeof value,depth});else if(value&&typeof value==="object")for(const [key,child]of Object.entries(value))walk(child,`${path}.${key}`,depth+1);};walk(raw,"root");await writeFile(join(area,"raw-comparison-manuscript-update.json"),JSON.stringify(raw,null,2));await writeFile(join(area,"raw-comparison-manuscript-update-invalid.json"),JSON.stringify(invalid,null,2));throw Error("comparison_manuscript_client_rejected:"+await panel.getByRole("alert").innerText()+":"+JSON.stringify(invalid));}
  await expect(update).toBeVisible();
  const old=before.manuscript.sections.flatMap(section=>section.blocks), ids=old.filter(block=>["results-table","ols-method-left",...(allModels?["ols-method-right"]:[])].includes(block.sourceBlockId)).map(block=>block.id);
  assert.ok(ids.length>=1);const scope=update.getByRole("group",{name:"选择局部更新范围",exact:true});
  for(const id of ids)await scope.getByRole("checkbox",{name:new RegExp(id)}).check();
  await update.locator(".manuscript-source-option").filter({hasText:artifact.activeRevisionId}).locator('input[name="update-results"]').check();
  await update.getByRole("button",{name:"只更新所选块／凭据",exact:true}).click();await expect(panel).toContainText("所选直接依赖已更新为当前草稿");
  const current=await read("manuscript_read",{manuscriptId:manuscript.manuscriptId});
  for(const block of old)if(!ids.includes(block.id)){
    const actual=current.manuscript.sections.flatMap(section=>section.blocks).find(item=>item.id===block.id);assert.ok(actual);
    if(actual.bindingStatus!==block.bindingStatus||actual.updateStatus!==block.updateStatus){assert.ok(["author_claim","model_candidate","hypothesis"].includes(block.basis));assert.equal(actual.bindingStatus,"needs_calibration");assert.equal(actual.updateStatus,"needs_calibration");const {bindingStatus:oldBinding,updateStatus:oldStatus,...oldRest}=block,{bindingStatus:newBinding,updateStatus:newStatus,...newRest}=actual;assert.deepEqual(newRest,oldRest);report.authorCalibrationPreserved={blockId:block.id,oldBinding,oldStatus,newBinding,newStatus,text:actual.text};}
    else assert.deepEqual(actual,block);
  }
  if(finalTitle){await panel.getByLabel("标题",{exact:true}).fill(finalTitle);await panel.getByRole("button",{name:"保存稿件草稿",exact:true}).click();await expect.poll(async()=>(await read("manuscript_read",{manuscriptId:manuscript.manuscriptId})).manuscript.title).toBe(finalTitle);}
  await panel.getByLabel("采纳理由",{exact:true}).fill("同一稿件只更新所选比较表与样本说明，保留未选作者文字。");
  await panel.getByRole("button",{name:"准备正式采纳 Review",exact:true}).click();await approveReview("comparison-local-manuscript-update");
  return {...manuscript,adopted:await read("manuscript_read",{manuscriptId:manuscript.manuscriptId})};
};
const originJourney=async()=>{
  if(!report.originIds){
    const panel=await selectPair(report.run1,report.run2),before=new Set((await read("agent_list")).map(run=>run.id));
    await panel.getByRole("button",{name:"核验实际样本关系与并列表",exact:true}).click();
    await expect(panel.getByRole("region",{name:"两模型实际样本关系",exact:true})).toContainText("已证明使用不同记录");
    await panel.getByRole("button",{name:"准备共同样本预览",exact:true}).click();
    await expect(panel.getByRole("region",{name:"共同样本准备与独立执行",exact:true})).toContainText("39 / 38");
    await panel.getByTestId("ols-common-confirm").check();
    await panel.getByRole("button",{name:"保存左模型共同样本配置",exact:true}).click();
    let left;await expect.poll(async()=>{left=(await read("agent_list")).find(run=>!before.has(run.id)&&run.scope.workflow?.config?.preparation?.commonSample?.side===0);return Boolean(left);}).toBe(true);
    const agreement=left.scope.workflow.config.preparation.commonSample.agreement;assert.equal(agreement.origins?.length,2);
    assert.equal(agreement.origins[0].runId,report.run1.runId);assert.equal(agreement.origins[1].runId,report.run2.runId);
    await panel.getByRole("button",{name:"保存右模型共同样本配置",exact:true}).click();
    let right;await expect.poll(async()=>{right=(await read("agent_list")).find(run=>!before.has(run.id)&&run.scope.workflow?.config?.preparation?.commonSample?.side===1);return Boolean(right);}).toBe(true);
    assert.deepEqual(right.scope.workflow.config.preparation.commonSample.agreement,agreement);
    report.originIds=[left.id,right.id];report.originAgreement=agreement;await checkpoint("origin-settings-frozen");
  }
  if(!report.originLeft){report.originLeft=await executeExisting(report.originIds[0],0,"确切来源-");assert.deepEqual(report.originLeft.source.statistics,report.commonLeft.source.statistics);await checkpoint("origin-left-complete");}
  if(!report.originRight){report.originRight=await executeExisting(report.originIds[1],1,"确切来源-");assert.deepEqual(report.originRight.source.statistics,report.commonRight.source.statistics);await checkpoint("origin-right-complete");}
  if(!report.originComparison){report.originComparison=await adoptComparison(report.originLeft,report.originRight,"保留左右原始Run确切选择的共同样本双模型表，不从标签推断来源。",report.comparison.artifact);await checkpoint("origin-comparison-adopted");}
  if(!report.originCommonManuscript){report.originCommonManuscript=await updateSameManuscript(report.finalManuscript,report.originComparison.artifact,true);await checkpoint("origin-same-manuscript");}
  if(!report.originReplacedArtifact){report.originReplacedArtifact=await replaceOneColumn(report.originComparison);await checkpoint("origin-column-replaced");}
  if(!report.originFinalManuscript){report.originFinalManuscript=await updateSameManuscript(report.originCommonManuscript,report.originReplacedArtifact,false,"双模型样本关系比较稿件");await checkpoint("origin-local-update-adopted");}
  if(!report.originFinalExport){report.originFinalExport=await exportManuscript(report.originFinalManuscript,"最终确切来源双模型稿件");await checkpoint("origin-final-export");}
};
try {
  await launch(!report.projectCreated);report.projectCreated=true;await checkpoint("project-opened");
  if(!report.input1){report.input1=await importData(1);await checkpoint("input");}
  if(!report.run1){report.run1=await analysis(1,report.input1);await checkpoint("base-run");}
  if(!report.run2){report.run2=await analysis(2,report.input1);await checkpoint("controlled-run");}
  if(process.argv.includes("--origin-final"))await originJourney();
  else {
  if(!report.commonIds)await commonSample();
  if(!report.commonLeft){report.commonLeft=await executeExisting(report.commonIds[0],0);await checkpoint("common-left-complete");}
  if(!report.commonRight){report.commonRight=await executeExisting(report.commonIds[1],1);await checkpoint("common-right-complete");}
  if(!report.comparison){report.comparison=await adoptComparison();await checkpoint("comparison-adopted");}
  if(!report.manuscript){report.manuscript=await createComparisonManuscript();await checkpoint("manuscript-adopted");}
  if(!report.originalExport){report.originalExport=await exportManuscript(report.manuscript,"共同样本双模型稿件");await checkpoint("common-exported");}
  if(!report.replacedArtifact){report.replacedArtifact=await replaceOneColumn();await checkpoint("column-replaced");}
  if(!report.finalManuscript){report.finalManuscript=await updateSameManuscript();await checkpoint("same-manuscript-updated");}
  if(!report.finalExport){report.finalExport=await exportManuscript(report.finalManuscript,"单列更新双模型稿件");await checkpoint("final-exported");}
  }
  assert.equal((await read("agent_list")).filter(run=>run.scope.workflow?.kind==="analysis").length,process.argv.includes("--origin-final")?6:4);
  await shutdown();await launch(false);
  const finalManuscript=process.argv.includes("--origin-final")?report.originFinalManuscript:report.finalManuscript;
  assert.deepEqual((await read("manuscript_read",{manuscriptId:finalManuscript.manuscriptId})).manuscript,finalManuscript.adopted.manuscript);
  assert.equal((await read("workflow_results_sources",{})).sources.filter(source=>source.method.id==="ols-hc3").length,process.argv.includes("--origin-final")?6:4);
  if(process.argv.includes("--final-ui-check")){
    const before=(await read("agent_list")).length,panel=await selectPair(report.originLeft,report.originRight);
    await expect(panel.getByRole("button",{name:"准备共同样本预览",exact:true})).toBeDisabled();
    await expect(panel).toContainText("不支持把已限制样本重新配对");
    await panel.getByLabel("已保存的双模型配置",{exact:true}).selectOption(report.originIds[0]);
    await panel.getByRole("button",{name:"核验并恢复所选冻结配置",exact:true}).click();
    const common=panel.getByRole("region",{name:/^(共同样本准备与独立执行|Common-sample preparation and independent execution)$/});await expect(common).toContainText("39 / 38");
    await panel.getByTestId("ols-common-confirm").check();
    await expect(panel.getByRole("button",{name:"保存左模型共同样本配置",exact:true})).toBeDisabled();await expect(panel.getByRole("button",{name:"保存右模型共同样本配置",exact:true})).toBeDisabled();
    await common.locator("details > summary").click();await expect(common).toContainText(report.run1.runId);await expect(common).toContainText(report.run2.runId);
    await appearanceSweep("frozen-origin-recovery-readable",common);assert.equal((await read("agent_list")).length,before);report.finalRecoveryChecked=true;await checkpoint("frozen-origin-restored-no-execution");
    await panel.getByRole("button",{name:"退出恢复，重新选择模型",exact:true}).click();
    const finalPanel=await selectPair(report.run1,report.originRight);
    await finalPanel.getByRole("button",{name:"核验实际样本关系与并列表",exact:true}).click();
    const finalTable=finalPanel.getByRole("region",{name:/^(正式双模型并列表|Formal two-model table)$/});
    await expect(finalTable).toContainText("已证明使用不同记录");
    await finalTable.locator(":scope > details > summary").click();await expect(finalTable).toContainText(report.run1.runId);await expect(finalTable).toContainText(report.originRight.runId);
    await appearanceSweep("final-two-model-table",finalTable);
    await switchLanguage(page, "en");await page.evaluate(()=>document.documentElement.style.fontSize="32px");await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1100,1000));
    const finalScroll=finalTable.locator(".workflow-table-scroll");await finalScroll.evaluate(element=>{element.scrollLeft=element.scrollWidth;element.scrollIntoView({block:"start"});});await shot("final-two-model-table-right-200");
    await page.evaluate(()=>document.documentElement.style.fontSize="16px");await switchLanguage(page, "zh-CN");
    assert.equal((await read("agent_list")).length,before);report.finalTableChecked=true;await checkpoint("final-table-verified-no-execution");
  }
  report.reopened=true;assert.deepEqual(report.errors,[]);assert.deepEqual(report.externalRequests,[]);report.passed=true;await checkpoint("passed");
} catch(error){report.failure=String(error?.stack??error);if(page&&!page.isClosed()){await shot("last-failure").catch(()=>{});await writeFile(join(area,"last-failure-ui.txt"),await page.locator("body").innerText().catch(()=>"UI unavailable"));}await checkpoint("failed");throw error;} finally{await shutdown();}
