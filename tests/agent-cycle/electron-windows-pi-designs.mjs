import { _electron, expect as baseExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { designProtocolReply } from "./synthetic-designs.ts";

const expect = baseExpect.configure({ timeout: 30000 });
const root = resolve(import.meta.dirname, "../.."), resume = process.env.SESTINA_DESIGNS_UI_RESUME;
await mkdir(join(root, ".tmp/agent-cycle"), { recursive: true });
const area = resume ? resolve(resume) : await mkdtemp(join(root, ".tmp/agent-cycle/windows-pi-designs-"));
const project = join(area, "合成选题与研究设计"), profile = join(area, "profile"), reportPath = join(area, "report.json");
await mkdir(project, { recursive: true });
const report = resume ? JSON.parse(await readFile(reportPath, "utf8")) : { passed: false, stage: "launch", area, project, requests: [], screenshots: [], errors: [], externalModelRequests: 0, newPythonExecutions: 0 };
if (report.failure) { report.driverFailures ??= []; report.driverFailures.push({ stage: report.stage, failure: report.failure, fixtureError: report.fixtureError }); }
report.passed = false; report.errors = []; delete report.failure; delete report.fixtureError;
let app, page, fixtureError;
const checkpoint = async stage => { report.stage = stage; await writeFile(reportPath, JSON.stringify(report, null, 2)); };
const server = createServer(async (request, response) => {
  try {
    let raw = ""; for await (const chunk of request) raw += String(chunk);
    assert.equal(request.headers.authorization, "Bearer synthetic-ui-engineering-key");
    const body = JSON.parse(raw), call = designProtocolReply(body);
    const task = body.messages.filter(message => message.role === "user").map(message => { try { return JSON.parse(message.content); } catch { return {}; } }).find(value => value.workflow);
    report.requests.push({ workflow: task?.workflow.kind, tool: call?.name ?? "final", at: new Date().toISOString(), ...(call?.name === "read_source" ? { ...call.arguments } : {}) });
    const delta = call ? { tool_calls: [{ index: 0, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] } : { content: "候选已保存，等待用户判断；研究问题尚未被证明解决。" };
    const chunk = (value, finishReason) => `data: ${JSON.stringify({ id: "synthetic-designs", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta: value, finish_reason: finishReason }] })}\n\n`;
    await checkpoint(report.stage);
    response.writeHead(200, { "content-type": "text/event-stream" }); response.write(chunk(delta, null)); response.end(`${chunk({}, call ? "tool_calls" : "stop")}data: [DONE]\n\n`);
  } catch (error) { fixtureError = String(error); report.errors.push(`protocol:${fixtureError}`); response.destroy(); }
});
server.listen(resume ? report.serverPort : 0, "127.0.0.1"); await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`, env = { ...process.env }; report.serverPort = server.address().port; delete env.ELECTRON_RUN_AS_NODE;
const shutdown = async () => {
  if (!app) return; const current = app; app = undefined;
  await current.evaluate(({ app }) => app.exit(0)).catch(() => {});
  try { const child = current.process(); if (child.exitCode === null) child.kill(); } catch { /* Already exited. */ }
  let timer; try { await Promise.race([current.close().catch(() => {}), new Promise(done => { timer = setTimeout(done, 5000); })]); } finally { if (timer) clearTimeout(timer); }
};
const launch = async () => {
  app = await _electron.launch({ chromiumSandbox: true, executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"), args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"], env });
  app.process().stderr?.on("data", chunk => { report.electronStderr = `${report.electronStderr ?? ""}${chunk}`.slice(-8000); });
  page = await app.firstWindow(); page.setDefaultTimeout(25000); page.on("pageerror", error => report.errors.push(`renderer:${error.message}`));
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  if (await page.getByRole("button", { name: "中文", exact: true }).count()) await page.getByRole("button", { name: "中文", exact: true }).click();
};
const command = async (action, input) => page.evaluate(async ({ action, input }) => {
  const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
  const reply = await window.sestinaDesktop.commands[action]({ action, projectId: session.projectId, sessionGeneration: session.sessionGeneration, ...(action === "read" ? { reviewId: input } : input ? { input } : {}) });
  if (!reply.ok) throw Error(JSON.stringify(reply.error)); return reply.value;
}, { action, input });
const shot = async (name, target = page) => {
  await target.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const png = await app.evaluate(async ({ BrowserWindow }, url) => (await BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === url).capturePage()).toPNG().toString("base64"), target.url());
  const path = join(area, `${name}.png`); await writeFile(path, Buffer.from(png, "base64")); report.screenshots.push(path);
};
const trusted = async (trigger, required, name, nextWindow = false) => {
  const pending = app.waitForEvent("window"); await trigger(); const modal = await pending; await modal.waitForURL(/trusted-preview\.html$/);
  for (const value of required) await expect(modal.locator("pre")).toContainText(value);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  if (name) await shot(name, modal); const next = nextWindow ? app.waitForEvent("window") : undefined;
  await modal.locator("#confirm").click(); await expect.poll(() => modal.isClosed()).toBe(true); return next;
};
const openProject = async () => {
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  const existing = await access(join(project, ".sestina/state.sqlite")).then(() => true, () => false);
  if (!existing) {
    await page.getByText("在此文件夹创建项目", { exact: true }).click();
    await page.getByLabel("项目名称", { exact: true }).fill("合成选题与研究设计");
    await page.getByRole("checkbox").check(); await page.getByRole("button", { name: "创建项目", exact: true }).click();
  } else await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible({ timeout: 90000 });
  await expect.poll(async () => { try { await command("agent_list"); return true; } catch { return false; } }, { timeout: 90000 }).toBe(true);
  report.projectCreated = true;
};
const configurePi = async () => {
  if (new URL(page.url()).pathname !== "/project/tasks") await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const details = page.locator("details").filter({ hasText: "外部助手接入与能力" }).first(); if (!(await details.evaluate(element => element.open))) await details.locator("summary").click();
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click(); const card = page.getByRole("region", { name: "Pi CLI", exact: true }); await expect(card).toBeVisible({ timeout: 90000 });
  const expand = async () => { const summary = card.getByText("本次会话的网络与 API 凭证", { exact: true }); if (await summary.count() && !(await summary.evaluate(element => element.closest("details").open))) await summary.click(); };
  await expand();
  if (!(await card.getByRole("button", { name: "检查会话配置", exact: true }).count())) {
    await card.getByRole("button", { name: "选择用于候选交接", exact: true }).click();
    await page.getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true }).fill(join(root, "apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
    await trusted(() => card.getByRole("button", { name: "探测可用协议（不调用模型）", exact: true }).click(), ["pi-cli"], "pi-probe");
    await expect(card).toContainText(/运行时可用，认证未配置|可运行（任务须批准）/, { timeout: 60000 }); await expand();
  }
  await card.getByRole("button", { name: "检查会话配置", exact: true }).click();
  await expect(card.getByRole("button", { name: "检查会话配置", exact: true })).toBeEnabled();
  if (!(await card.innerText()).includes("已配置，仅本次项目会话有效")) {
    await card.getByLabel("允许一个明确接收方（或本地合成服务）", { exact: true }).check();
    await card.getByLabel("接收方来源（不含路径）", { exact: true }).fill(origin);
    await card.getByLabel("请求模型标识（实际模型未经核验）", { exact: true }).fill("synthetic-model");
    await card.getByLabel("最长连接窗口（毫秒，1–300000）", { exact: true }).fill("300000");
    await card.getByLabel("最多双向字节数（1–16777216）", { exact: true }).fill("16777216");
    await card.getByLabel("在独立原生窗口输入自己的 API 密钥（当前联网配方必需）", { exact: true }).check();
    const key = await (await trusted(() => card.getByRole("button", { name: "原生确认后使用此会话配置", exact: true }).click(), ["本地合成工程服务"], "pi-session", true));
    await key.waitForURL(/trusted-preview\.html$/); await key.getByLabel("API 密钥", { exact: true }).fill("synthetic-ui-engineering-key"); await key.locator("#confirm").click();
    await expect.poll(() => key.isClosed()).toBe(true);
    await expect(card.getByRole("button", { name: "检查会话配置", exact: true })).toBeEnabled({ timeout: 90000 });
    await expect(card).toContainText("已配置，仅本次项目会话有效", { timeout: 90000 });
    await expect(card).toContainText("可运行（任务须批准）", { timeout: 90000 });
  }
  await card.getByRole("button", { name: "选为任务执行 Host（需单独授权与能力核验）", exact: true }).click();
  await page.getByLabel("请求授权方式", { exact: true }).selectOption("delegated_task"); await page.getByLabel("累计 token 保守预留上限", { exact: true }).fill("2000000");
};
const finishReview = async (kind, name) => {
  await page.waitForURL(/\/project\/reviews\/[^/]+$/); const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const view = await command("read", reviewId); assert.equal(view.review.status, "manifest_confirmed");
  assert.equal(view.review.effectDraft?.payload?.kind ?? view.review.effectDraft?.kind, kind);
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), [kind], name);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible(); return reviewId;
};
const adoptText = async (name, text, target) => {
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）", { exact: true }).fill(name); await page.getByLabel("内容", { exact: true }).fill(text); await page.getByRole("button", { name: "保存候选", exact: true }).click();
  if (target) await page.getByLabel("采纳方式").selectOption(target);
  const row = page.locator(".kernel-review-list > li").filter({ has: page.locator("strong", { hasText: name }) }).last();
  await row.getByRole("button", { name: "准备采纳审议", exact: true }).click(); await finishReview(target ? "append_revision" : "register_material", `material-${name.replace(/\.[^.]+$/, "")}`);
  return (await command("materials")).artifacts.find(artifact => artifact.revisions.some(revision => revision.managedMaterial?.name === name));
};
const runToCandidate = async (runId, phase) => {
  if (new URL(page.url()).pathname !== "/project/tasks") await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const all = await command("agent_list"), index = all.findIndex(run => run.id === runId); assert.ok(index >= 0);
  await page.getByRole("region", { name: "研究任务", exact: true }).locator(":scope > ul > li > button").nth(index).click();
  const detail = await command("agent_read", { runId });
  if (detail.run.status === "draft") {
    await command("agent_preview", { runId });
    await trusted(() => page.getByRole("button", { name: "批准任务范围", exact: true }).click(), ["read_source", "save_candidate"], `${phase}-grant`);
    await page.getByRole("button", { name: "开始任务", exact: true }).click();
  } else if (detail.run.status === "ready") await page.getByRole("button", { name: "开始任务", exact: true }).click();
  const deadline = Date.now() + 295000;
  while (true) {
    const live = await command("agent_read", { runId });
    const indexed = live.records.some(record => record.kind === "candidate" && record.payload.status === "indexed");
    if (indexed && ["completed", "awaiting_user", "paused"].includes(live.run.status)) break;
    if (["paused", "failed", "uncertain", "cancelled"].includes(live.run.status) || Date.now() >= deadline) {
      report.stoppedRuns ??= [];
      report.stoppedRuns.push({ id: runId, status: live.run.status, lastError: live.run.lastError, attempts: live.records.filter(record => record.kind === "attempt").map(record => ({ id: record.id, state: record.payload.state, type: record.payload.type, errorCode: record.payload.errorCode })) });
      throw Error(`run_has_no_saved_candidate:${live.run.status}:${live.run.lastError ?? "no_error"}`);
    }
    await page.waitForTimeout(1000);
  }
  const completed = await command("agent_read", { runId }); const candidate = completed.records.find(record => record.kind === "candidate" && record.payload.status === "indexed");
  assert.ok(candidate); report[`${phase}RunStatus`] = completed.run.status; report[`${phase}CandidateId`] = candidate.id; await checkpoint(`${phase}-candidate`); return candidate;
};
const appearanceSweep = async phase => {
  for (const english of [false, true]) {
    await page.getByRole("button", { name: english ? "EN" : "中文", exact: true }).click();
    for (const [theme, zh, en] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 1000));
      await page.getByRole("button", { name: english ? "Appearance" : "外观", exact: true }).click(); await page.getByRole("radio", { name: english ? en : zh, exact: true }).check(); await page.getByRole("button", { name: english ? "Apply appearance" : "应用外观", exact: true }).click();
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      const panel = page.getByRole("region", { name: english ? "Topic and research design" : "选题与研究设计", exact: true });
      await expect(panel).toBeVisible();
      const steps = panel.getByRole("region", { name: english ? "Design steps and run status" : "设计步骤与运行状态", exact: true });
      const field = phase === "comparison" ? panel.getByRole("region", { name: english ? "Compare saved design candidates" : "比较已保存的设计候选", exact: true }).locator("article").first() : ["steps", "stale"].includes(phase) ? steps.locator("summary").first() : phase === "preview" ? panel.getByLabel(english ? "Reason for this adoption" : "本次采纳理由", { exact: true }) : panel.getByLabel(english ? "Proposed claim to test" : "拟检验的主张", { exact: true });
      if (await field.count()) await field.scrollIntoViewIfNeeded();
      if (await field.count() && phase !== "comparison") { await field.focus(); await page.keyboard.press("Tab"); assert.ok(await page.evaluate(() => document.activeElement !== document.body)); }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), `design_horizontal_overflow_${phase}_${english}_${theme}`);
      await shot(`design-${phase}-${english ? "en" : "zh"}-${theme}-200`); await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }
  }
  await page.getByRole("button", { name: "中文", exact: true }).click(); await page.getByRole("button", { name: "外观", exact: true }).click(); await page.getByRole("radio", { name: "浅色", exact: true }).check(); await page.getByRole("button", { name: "应用外观", exact: true }).click(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000));
};

const designPanel = () => page.getByRole("region", { name: "选题与研究设计", exact: true });
const designList = async () => (await command("workflow_research_design_list")).designs;
const designView = async candidateId => command("workflow_research_design_read", { candidateId });
const openDesign = async candidateId => {
  await page.getByRole("button", { name: "选题与研究设计", exact: true }).click(); const panel = designPanel(); await expect(panel).toBeVisible();
  if (candidateId) {
    const view = await designView(candidateId);
    const row = panel.getByRole("complementary", { name: "已保存的设计候选", exact: true }).locator("li").filter({ hasText: view.draftId });
    await row.getByRole("button", { name: "打开候选", exact: true }).click();
    await expect(panel.getByLabel("研究问题", { exact: true })).toHaveValue(view.question);
  }
  return panel;
};
const adoptDesign = async (candidateId, label) => {
  const panel = await openDesign(candidateId);
  await panel.getByLabel("本次采纳理由", { exact: true }).fill("作者确认此暂定解释设计；保留未知材料、替代解释和非目标。");
  await panel.getByRole("button", { name: "预览并准备 Brief 审议", exact: true }).click();
  await expect(panel.getByRole("region", { name: "研究简报修改预览", exact: true })).toBeVisible();
  await shot(`${label}-brief-preview`);
  await panel.getByRole("button", { name: "保存并打开既有 Review", exact: true }).click(); const reviewId = await finishReview("patch_brief", `${label}-trusted-adoption`);
  await openDesign(candidateId);
  await expect.poll(async () => Boolean((await designView(candidateId)).adoption)).toBe(true);
  const view = await designView(candidateId); assert.equal(view.adoption.reviewId, reviewId); return view;
};

try {
  await launch(); await openProject();
  if (!report.manualCandidateId) {
    const panel = await openDesign();
    await panel.getByLabel("研究问题", { exact: true }).fill("所选材料如何支持或限制当前解释？");
    await panel.getByLabel("研究目标", { exact: true }).fill("形成理论与解释性研究设计，保留反例和论证边界。");
    await panel.getByLabel("用户补充设定", { exact: true }).fill("作者原始设定：没有数据时仍保存暂定设计，不强制统计方法。");
    await panel.getByLabel("研究对象与范围", { exact: true }).fill("合成政策论述及其明确的解释范围。");
    await panel.getByLabel("分析单位", { exact: true }).fill("一个命题及其支持与反例论证。");
    await panel.getByRole("button", { name: "保存候选与编辑稿", exact: true }).click();
    await expect.poll(async () => (await designList()).length).toBeGreaterThan(0);
    const saved = (await designList()).find(view => view.question === "所选材料如何支持或限制当前解释？"); assert.ok(saved);
    report.manualCandidateId = saved.candidateId;
    assert.equal((saved.sourceRefs ?? saved.design.sourceRefs).length, 0); assert.equal(saved.adoption, null);
    await appearanceSweep("manual"); await checkpoint("manual-saved");
  }
  if (!report.manualAdopted) {
    report.manualAdoption = (await adoptDesign(report.manualCandidateId, "theory-without-materials")).adoption;
    report.manualAdopted = true; await checkpoint("manual-adopted");
  }
  if (!report.sourceArtifactId) {
    const source = await adoptText("设计依据.md", "# 合成理论材料\n\n材料描述了有限语境中的观察，同时保留了不同解释。\n\n一个反例指出：相似表述在另一语境中可能具有不同含义。\n");
    report.sourceArtifactId = source.id; report.sourceRevisionId = source.activeRevisionId; await checkpoint("source-adopted");
  }
  if (!report.stepCompleted) await configurePi();
  if (report.stepRunId && !report.stepCompleted) {
    const savedRun = await command("agent_read", { runId: report.stepRunId });
    if (savedRun.run.status === "draft") {
      try { await command("agent_preview", { runId: report.stepRunId }); }
      catch (error) {
        if (!String(error).includes('"code":"configuration_changed"')) throw error;
        assert.equal(savedRun.run.grantRevision, 0);
        assert.equal(savedRun.records.some(record => record.kind === "attempt"), false);
        report.replacementDraftRuns ??= [];
        report.replacementDraftRuns.push({ runId: report.stepRunId, reason: "The old draft retains its former session credential; explicitly create a new generation through the UI." });
        delete report.stepRunId;
        await checkpoint("explicit-new-step-generation-required");
      }
    }
  }
  if (!report.designRunId) {
    const panel = await openDesign(report.manualCandidateId);
    await panel.getByRole("button", { name: "新建设计候选", exact: true }).click();
    await panel.getByLabel("研究目标", { exact: true }).fill("依据明确选定的理论材料细化解释与反例；先筛选文本，第二年数据缺失则保留等待。");
    await panel.getByLabel("用户补充设定", { exact: true }).fill("作者后续设定：保持已确认问题，保留第一版的非目标和未知；不存在第二年数据。");
    await panel.getByRole("checkbox", { name: new RegExp(report.sourceRevisionId) }).check();
    await panel.getByRole("button", { name: "生成设计候选", exact: true }).click();
    await expect(panel.getByRole("region", { name: "模型外发确认", exact: true })).toContainText("作者后续设定");
    await panel.getByRole("checkbox", { name: /我已核对这次将发送/ }).check();
    await panel.getByRole("button", { name: "继续到现有任务授权", exact: true }).click();
    const creation = page.locator("details").filter({ has: page.getByRole("button", { name: "保存任务草稿", exact: true }) }).first();
    if (!(await creation.evaluate(element => element.open))) await creation.locator("summary").first().click();
    const beforeIds = new Set((await command("agent_list")).map(run => run.id));
    await page.getByRole("button", { name: "保存任务草稿", exact: true }).click();
    await expect.poll(async () => (await command("agent_list")).some(run => !beforeIds.has(run.id) && run.scope.workflow?.kind === "design_draft")).toBe(true);
    report.designRunId = (await command("agent_list")).find(run => !beforeIds.has(run.id) && run.scope.workflow?.kind === "design_draft").id;
    await checkpoint("design-task-created");
  }
  if (!report.designLoaded) {
    await runToCandidate(report.designRunId, "design");
    await page.getByRole("button", { name: "保存为设计候选", exact: true }).last().click();
    await expect.poll(async () => (await designList()).some(view => view.origin?.runId === report.designRunId)).toBe(true);
    const generated = (await designList()).find(view => view.origin?.runId === report.designRunId); report.generatedCandidateId = generated.candidateId; report.designLoaded = true;
    await checkpoint("generated-design-loaded");
  }
  if (!report.authorEdited) {
    const panel = await openDesign(report.generatedCandidateId);
    const authorClaim = Array.from({ length: 18 }, () => "作者保留的限定：只讨论所选材料中的命题、论据和反例；观察不自动成为因果解释。").join("\n");
    await panel.getByLabel("拟检验的主张", { exact: true }).fill(authorClaim);
    await panel.getByLabel("未知条件", { exact: true }).fill("第二年观测数据尚未取得。\n作者保留：文献覆盖与解释有效性仍待研究者判断。");
    await panel.getByRole("button", { name: "保存候选与编辑稿", exact: true }).click();
    await expect.poll(async () => (await designView(report.generatedCandidateId)).design.proposedClaim).toBe(authorClaim);
    report.authorClaim = authorClaim; report.authorEdited = true; await appearanceSweep("generated"); await checkpoint("author-edited");
  }
  if (!report.sourceNavigationChecked) {
    const view = await designView(report.generatedCandidateId), citation = view.design.bases.flatMap(basis => basis.citations)[0]; assert.ok(citation);
    const [artifactId, revisionId, fragmentId] = citation.sourceKey.split(":"), actual = await command("material_source", { artifactId, revisionId, fragmentId });
    assert.equal(revisionId, report.sourceRevisionId); assert.equal(actual.text.slice(citation.start, citation.end), citation.quote);
    const panel = await openDesign(report.generatedCandidateId);
    await panel.getByRole("link", { name: "阅读引用所在的准确来源位置", exact: true }).first().click();
    await expect(page.getByRole("region", { name: "材料阅读区", exact: true })).toContainText(citation.quote);
    await openDesign(report.generatedCandidateId); report.sourceNavigationChecked = true; await checkpoint("source-navigation");
  }
  if (!report.comparisonChecked) {
    const panel = await openDesign(report.generatedCandidateId), original = await designView(report.manualCandidateId);
    await panel.getByLabel("对照候选", { exact: true }).selectOption(original.draftId);
    const comparison = panel.getByRole("region", { name: "比较已保存的设计候选", exact: true });
    await expect(comparison).toContainText(report.authorClaim);
    await expect(comparison).toContainText("一个命题及其支持与反例论证。");
    await expect(comparison).toContainText(report.sourceRevisionId);
    await appearanceSweep("comparison");
    assert.equal((await designView(report.generatedCandidateId)).design.proposedClaim, report.authorClaim);
    report.comparisonChecked = true; await checkpoint("comparison-checked");
  }
  if (!report.generatedAdopted) {
    const panel = await openDesign(report.generatedCandidateId);
    await panel.getByRole("button", { name: "预览并准备 Brief 审议", exact: true }).click(); await appearanceSweep("preview");
    report.designAdoption = (await adoptDesign(report.generatedCandidateId, "material-design")).adoption;
    report.generatedAdopted = true; await checkpoint("design-adopted");
  }
  const adopted = await designView(report.generatedCandidateId), states = adopted.steps;
  const stateFor = id => states.find(item => (item.stepId ?? item.step?.id) === id);
  assert.equal(stateFor("screen-text")?.status, report.sourceChanged ? "stale" : "ready"); assert.equal(stateFor("follow-up")?.status, "waiting_material");
  if (!report.stepRunId) {
    const panel = await openDesign(report.generatedCandidateId);
    const step = panel.locator(".research-design-step").filter({ has: page.getByRole("heading", { name: "筛选所选文本的适用论据和反例", exact: true }) });
    const beforeRuns = await command("agent_list"), before = beforeRuns.length, beforeRunIds = new Set(beforeRuns.map(run => run.id));
    await step.getByRole("button", { name: report.replacementDraftRuns?.length ? "再次执行此步骤（创建新运行）" : "按此设计准备任务", exact: true }).click();
    assert.equal((await command("agent_list")).length, before, "opening_existing_workflow_must_not_create_run");
    await configurePi();
    await page.getByRole("checkbox", { name: /我已核对并确认以上规则/ }).check();
    await page.getByRole("checkbox", { name: "允许所选片段发送至此模型连接", exact: true }).check();
    await page.getByRole("checkbox", { name: "允许将已采纳的 Brief 版本发送给本次执行器", exact: true }).check();
    await page.getByRole("button", { name: "保存工作流草稿", exact: true }).click();
    await expect.poll(async () => (await command("agent_list")).some(run => !beforeRunIds.has(run.id) && run.scope.designOrigin?.candidateId === report.generatedCandidateId && run.scope.designOrigin?.stepId === "screen-text")).toBe(true);
    const stepRun = (await command("agent_list")).find(run => !beforeRunIds.has(run.id) && run.scope.designOrigin?.candidateId === report.generatedCandidateId && run.scope.designOrigin?.stepId === "screen-text"); report.stepRunId = stepRun.id;
    assert.equal(stepRun.scope.designOrigin.briefVersionId, report.designAdoption.briefVersionId);
    assert.equal(stepRun.scope.designOrigin.adoptionReceiptId, report.designAdoption.receiptId);
    assert.ok(stepRun.scope.context?.constraints.some(ref => ref.kind === "brief"), "exact_brief_must_be_scoped");
    await checkpoint("step-task-created");
  }
  if (!report.stepCompleted) {
    await runToCandidate(report.stepRunId, "screening");
    const run = await command("agent_read", { runId: report.stepRunId }); assert.equal(run.run.status, "completed");
    report.stepCompleted = true; await checkpoint("step-completed");
  }
  const activePanel = await openDesign(report.generatedCandidateId);
  await activePanel.locator(".research-design-step p").filter({ hasText: report.stepRunId }).getByRole("button", { name: "打开任务和结果", exact: true }).click();
  await page.waitForURL(url => url.pathname === "/project/tasks" && url.searchParams.get("run") === report.stepRunId);
  await page.getByRole("button", { name: "查看候选", exact: true }).last().click();
  await expect(page.locator("body")).toContainText("已实际读取片段");
  report.taskAndResultNavigationChecked = true;
  await openDesign(report.generatedCandidateId); await appearanceSweep("steps");
  if (!report.sourceChanged) {
    const changed = await adoptText("设计依据.md", "# 合成理论材料\n\n材料新版改变了解释条件：原先观察只适用于另一个语境。\n\n反例与原解释的关系需要作者重新核对。\n", report.sourceArtifactId);
    assert.notEqual(changed.activeRevisionId, report.sourceRevisionId); report.newSourceRevisionId = changed.activeRevisionId; report.sourceChanged = true; await checkpoint("source-changed");
  }
  await openDesign(report.generatedCandidateId);
  const changedView = await designView(report.generatedCandidateId), changedStates = changedView.steps;
  assert.equal(changedStates.find(item => (item.stepId ?? item.step?.id) === "screen-text")?.status, "stale");
  assert.equal(changedStates.find(item => (item.stepId ?? item.step?.id) === "follow-up")?.status, "waiting_material");
  assert.equal(changedView.design.proposedClaim, report.authorClaim); assert.equal((await command("agent_read", { runId: report.stepRunId })).run.status, "completed");
  await appearanceSweep("stale");
  const countBefore = (await command("agent_list")).length, requestCount = report.requests.length;
  await checkpoint("reopening"); await shutdown(); await launch(); await openProject(); await openDesign(report.generatedCandidateId);
  const reopened = await designView(report.generatedCandidateId);
  assert.equal(reopened.design.proposedClaim, report.authorClaim); assert.equal(reopened.adoption.receiptId, report.designAdoption.receiptId);
  assert.equal((await command("agent_list")).length, countBefore); assert.equal(report.requests.length, requestCount);
  assert.equal((await command("agent_read", { runId: report.stepRunId })).run.scope.designOrigin.briefVersionId, report.designAdoption.briefVersionId);
  if (!report.measuredViewports || report.measuredViewports.length !== 12) {
    report.measuredViewports = [];
    for (const english of [false, true]) {
      await page.getByRole("button", { name: english ? "EN" : "中文", exact: true }).click();
      for (const [theme, zh, en] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) {
        await page.getByRole("button", { name: english ? "Appearance" : "外观", exact: true }).click();
        await page.getByRole("radio", { name: english ? en : zh, exact: true }).check();
        await page.getByRole("button", { name: english ? "Apply appearance" : "应用外观", exact: true }).click();
        for (const width of [1100, 1240]) {
          await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 1000), width);
          await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
          const actual = page.getByRole("region", { name: english ? "Topic and research design" : "选题与研究设计", exact: true }).locator(".research-design-step p").filter({ hasText: report.stepRunId });
          await actual.scrollIntoViewIfNeeded(); await expect(actual).toContainText(english ? "Actual task completed" : "实际任务已完成");
          const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, rootFontSize: getComputedStyle(document.documentElement).fontSize, documentWidth: document.documentElement.scrollWidth }));
          report.lastMeasuredViewport = { requestedWidth: width, ...viewport };
          assert.ok(viewport.documentWidth <= viewport.width + 2);
          assert.ok(Number.parseFloat(viewport.rootFontSize) >= 32);
          report.measuredViewports.push({ language: english ? "en" : "zh", theme, requestedWidth: width, ...viewport }); await shot(`design-final-${english ? "en" : "zh"}-${theme}-${width}-200`);
          await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
        }
      }
    }
    assert.equal(new Set(report.measuredViewports.map(viewport => viewport.width)).size, 2);
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
  for (const kind of ["design_draft", "screening"]) {
    assert.ok(report.requests.some(request => request.workflow === kind && request.tool === "read_source"));
    assert.ok(report.requests.some(request => request.workflow === kind && request.tool === "save_candidate"));
  }
  assert.deepEqual(report.errors, []);
  report.reopenAndIdempotencyChecked = true; report.passed = true; await shot("design-reopened"); await checkpoint("complete");
  process.stdout.write(`${JSON.stringify({ passed: true, area, report: reportPath, requests: report.requests.length, externalModelRequests: 0, newPythonExecutions: 0 })}\n`);
} catch (error) {
  report.failure = String(error); if (fixtureError) report.fixtureError = fixtureError;
  if (page && app) { try { await shot("failure"); report.failureText = (await page.locator("body").innerText()).slice(-16000); } catch { /* Preserve original failure. */ } }
  await checkpoint(report.stage); throw error;
} finally { await shutdown(); await new Promise(done => server.close(done)); }
