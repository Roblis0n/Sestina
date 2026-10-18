import { _electron, expect as baseExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const expect = baseExpect.configure({ timeout: 30000 });

// A real built-Electron / independent Pi acceptance path. Reuse the verified
// synthetic analysis artifacts; this workflow must never execute Python again.
const root = resolve(import.meta.dirname, "../.."),
  resume = process.env.SESTINA_OPINIONS_UI_RESUME,
  area = resume ? resolve(resume) : await (async () => {
    const base = join(root, ".tmp/agent-cycle");
    await mkdir(base, { recursive: true });
    return mkdtemp(join(base, "windows-pi-opinions-"));
  })(),
  project = join(area, "合成意见修订与回复"),
  profile = join(area, "profile"),
  reportPath = join(area, "report.json"),
  report = resume ? JSON.parse(await readFile(reportPath, "utf8")) : {
    passed: false, stage: "launch", area, project,
    externalModelRequests: 0, newPythonExecutions: 0,
    requests: [], screenshots: [], errors: [],
  };
if (resume && report.failure) {
  report.previousDriverFailures ??= [];
  report.previousDriverFailures.push({ stage: report.stage, failure: report.failure, fixtureError: report.fixtureError });
}
report.passed = false;
report.errors = [];
delete report.failure;
if (!resume) {
  const prior = JSON.parse(await readFile(join(root, ".tmp/agent-cycle/windows-pi-results-SDso7q/report.json"), "utf8"));
  assert.equal(prior.passed, true);
  await cp(prior.project, project, { recursive: true, force: false, errorOnExist: true });
  report.reusedAnalysisEvidence = { project: prior.project, pythonExecutions: prior.pythonExecutions };
}
let app, page, fixtureError;
const manuscriptText = "# 合成修订稿\n\n本研究说明了观察结果。\n\n需要进一步说明。\n\n对照结果段落保留现有证据边界。\n\n需要进一步说明。\n",
  commentTexts = [
    "请澄清“本研究说明了观察结果”的表达，并补充已有描述统计的样本处理说明。",
    "请保留对照结果段落。",
    "请删除对照结果段落。",
    "请增加第二年纵向随访分析；目前没有第二年数据。",
    "请修改“需要进一步说明”一句。",
  ],
  commentsText = commentTexts.join("\n\n");
const checkpoint = async (stage) => {
  report.stage = stage;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
};
const server = createServer(async (request, response) => {
  try {
    let raw = "";
    for await (const chunk of request) raw += String(chunk);
    assert.equal(request.headers.authorization, "Bearer synthetic-ui-engineering-key");
    const body = JSON.parse(raw);
    assert.ok(!body.messages.some(message => /"subject"\s*:\s*"s[1-5]"/u.test(String(message.content))), "raw_dataset_rows_must_not_enter_opinion_context");
    const { opinionProtocolReply } = await import("./synthetic-opinions.ts");
    const call = opinionProtocolReply(body);
    assert.ok(!["propose_analysis", "execute_analysis", "analysis_job"].includes(call?.name), "opinion_workflow_must_not_execute_analysis");
    report.requests.push({ tool: call?.name ?? "final", at: new Date().toISOString(),
      ...(call?.name === "read_source" ? { fragmentId: call.arguments.fragmentId, revisionId: call.arguments.revisionId } : {}),
      ...(call?.name === "read_result" ? { sourceId: call.arguments.sourceId, offset: call.arguments.offset } : {}) });
    const delta = call ? { tool_calls: [{ index: 0, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] }
      : { content: "意见候选已保存，等待作者编辑与正式审议。" };
    const chunk = (value, finishReason) => `data: ${JSON.stringify({ id: "synthetic-opinions", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta: value, finish_reason: finishReason }] })}\n\n`;
    await checkpoint(report.stage);
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(chunk(delta, null));
    response.end(`${chunk({}, call ? "tool_calls" : "stop")}data: [DONE]\n\n`);
  } catch (error) {
    fixtureError = String(error);
    report.errors.push(`protocol:${fixtureError}`);
    response.destroy();
  }
});
server.listen(resume ? report.serverPort : 0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`,
  env = { ...process.env };
report.serverPort = server.address().port;
delete env.ELECTRON_RUN_AS_NODE;
const shutdown = async () => {
  if (!app) return;
  const current = app;
  await current.evaluate(({ app }) => app.exit(0)).catch(() => {});
  try { const child = current.process(); if (child.exitCode === null) child.kill(); } catch { /* process may have exited */ }
  let timer;
  try { await Promise.race([current.close().catch(() => {}), new Promise(done => { timer = setTimeout(done, 5000); })]); }
  finally { if (timer) clearTimeout(timer); }
  app = undefined;
};
const launch = async () => {
  app = await _electron.launch({
    chromiumSandbox: true,
    executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"),
    args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"], env,
  });
  app.process().stderr?.on("data", chunk => { report.electronStderr = `${report.electronStderr ?? ""}${chunk}`.slice(-12000); });
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  page.on("pageerror", error => report.errors.push(`renderer:${error.message}`));
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  if (await page.getByRole("button", { name: "中文", exact: true }).count()) await page.getByRole("button", { name: "中文", exact: true }).click();
};
const command = async (action, input) => page.evaluate(async ({ action, input }) => {
  const session = (await window.sestinaDesktop.methods.kernelStatus()).value,
    request = { action, projectId: session.projectId, sessionGeneration: session.sessionGeneration,
      ...(action === "read" ? { reviewId: input } : input ? { input } : {}) },
    reply = await window.sestinaDesktop.commands[action](request);
  if (!reply.ok) throw Error(JSON.stringify(reply.error));
  return reply.value;
}, { action, input });
const shot = async (name, target = page) => {
  await target.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const png = await app.evaluate(async ({ BrowserWindow }, url) =>
    (await BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === url).capturePage()).toPNG().toString("base64"), target.url());
  const path = join(area, `${name}.png`);
  await writeFile(path, Buffer.from(png, "base64"));
  report.screenshots.push(path);
};
const trusted = async (trigger, required, name, nextWindow = false) => {
  const modalPromise = app.waitForEvent("window");
  await trigger();
  const modal = await modalPromise;
  await modal.waitForURL(/trusted-preview\.html$/);
  for (const value of required) await expect(modal.locator("pre")).toContainText(value);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  if (name) await shot(name, modal);
  const next = nextWindow ? app.waitForEvent("window") : undefined;
  await modal.locator("#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
  return next;
};
const openProject = async () => {
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible({ timeout: 90000 });
  await expect.poll(async () => { try { await command("agent_list"); return true; } catch { return false; } }, { timeout: 90000 }).toBe(true);
};
const configurePi = async () => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const details = page.locator("details").filter({ hasText: "外部助手接入与能力" }).first();
  if (!(await details.evaluate(element => element.open))) await details.locator("summary").click();
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
  const card = page.getByRole("region", { name: "Pi CLI", exact: true });
  await expect(card).toBeVisible({ timeout: 90000 });
  const expandConnection = async () => {
    const summary = card.getByText("本次会话的网络与 API 凭证", { exact: true });
    if (await summary.count() && !(await summary.evaluate(element => element.closest("details").open))) await summary.click();
  };
  await expandConnection();
  if ((await card.innerText()).includes("已配置，仅本次项目会话有效")) {
    await card.getByRole("button", { name: "选为任务执行 Host（需单独授权与能力核验）", exact: true }).click();
    await page.getByLabel("请求授权方式", { exact: true }).selectOption("delegated_task");
    await page.getByLabel("累计 token 保守预留上限", { exact: true }).fill("2000000");
    return;
  }
  await card.getByRole("button", { name: "选择用于候选交接", exact: true }).click();
  await page.getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true }).fill(join(root, "apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  await trusted(() => card.getByRole("button", { name: "探测可用协议（不调用模型）", exact: true }).click(), ["pi-cli"], "pi-probe");
  await expect(card).toContainText(/运行时可用，认证未配置|可运行（任务须批准）/, { timeout: 60000 });
  await expandConnection();
  await card.getByLabel("允许一个明确接收方（或本地合成服务）", { exact: true }).check();
  await card.getByLabel("接收方来源（不含路径）", { exact: true }).fill(origin);
  await card.getByLabel("请求模型标识（实际模型未经核验）", { exact: true }).fill("synthetic-model");
  await card.getByLabel("最长连接窗口（毫秒，1–300000）", { exact: true }).fill("300000");
  await card.getByLabel("最多双向字节数（1–16777216）", { exact: true }).fill("16777216");
  await card.getByLabel("在独立原生窗口输入自己的 API 密钥（当前联网配方必需）", { exact: true }).check();
  const keyDialog = await (await trusted(() => card.getByRole("button", { name: "原生确认后使用此会话配置", exact: true }).click(), ["本地合成工程服务"], "pi-session", true));
  await keyDialog.waitForURL(/trusted-preview\.html$/);
  await keyDialog.getByLabel("API 密钥", { exact: true }).fill("synthetic-ui-engineering-key");
  await keyDialog.locator("#confirm").click();
  await expect(card).toContainText("可运行（任务须批准）", { timeout: 90000 });
  await card.getByRole("button", { name: "选为任务执行 Host（需单独授权与能力核验）", exact: true }).click();
  await page.getByLabel("请求授权方式", { exact: true }).selectOption("delegated_task");
  await page.getByLabel("累计 token 保守预留上限", { exact: true }).fill("2000000");
};
const materialByName = async (name) => (await command("materials")).artifacts.find(artifact => artifact.revisions.some(revision => revision.managedMaterial?.name === name));
const analysisJobIdentities = async () => {
  const found = [];
  for (const run of await command("agent_list")) {
    const detail = await command("agent_read", { runId: run.id });
    for (const record of detail.records ?? []) {
      if (record.kind === "attempt" && record.payload?.input?.name === "analysis_job")
        found.push({ runId: run.id, attemptId: record.id, state: record.payload.state, result: record.payload.result });
    }
  }
  return found.sort((a, b) => `${a.runId}/${a.attemptId}`.localeCompare(`${b.runId}/${b.attemptId}`));
};
const adoptText = async (name, text, target) => {
  if (target) {
    const existing = (await command("materials")).artifacts.find(artifact => artifact.id === target);
    if (existing?.activeRevisionId && (await command("material_source", { artifactId: target, revisionId: existing.activeRevisionId })).text === text) return existing;
  }
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  const pending = (await command("materials")).candidates.filter(candidate => candidate.material.name === name);
  let reusable = false;
  for (const candidate of pending) {
    const source = await command("material_source", { candidateId: candidate.id });
    if (source.text === text) { reusable = true; break; }
  }
  if (!reusable) {
    await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）", { exact: true }).fill(name);
    await page.getByLabel("内容", { exact: true }).fill(text);
    await page.getByRole("button", { name: "保存候选", exact: true }).click();
  }
  const candidateRow = page.locator(".kernel-review-list > li").filter({ has: page.locator("strong", { hasText: name }) }).last();
  await expect(candidateRow.getByRole("button", { name: "准备采纳审议", exact: true })).toBeEnabled();
  if (target) await page.getByLabel("采纳方式").selectOption(target);
  await candidateRow.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), [target ? "append_revision" : "register_material"], `material-${name.replace(/\.[^.]+$/, "")}`);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  return materialByName(name);
};
const opinionPanel = () => page.getByRole("region", { name: "意见处理与逐条回复", exact: true });
const openOpinions = async () => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const panel = opinionPanel(), details = panel.locator("details").first();
  if (!(await details.evaluate(element => element.open))) await details.locator("summary").first().click();
  return panel;
};
const finishReview = async (kind, name) => {
  await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const id = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1)),
    review = (await command("read", id)).review;
  assert.equal(review.status, "manifest_confirmed");
  assert.equal(review.effectDraft?.payload?.kind ?? review.effectDraft?.kind, kind);
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), [kind], name);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  return id;
};
const appearanceSweep = async (phase) => {
  for (const english of [false, true]) {
    await page.getByRole("button", { name: english ? "EN" : "中文", exact: true }).click();
    for (const [theme, zh, enLabel] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 1000));
      await page.getByRole("button", { name: english ? "Appearance" : "外观", exact: true }).click();
      await page.getByRole("radio", { name: english ? enLabel : zh, exact: true }).check();
      await page.getByRole("button", { name: english ? "Apply appearance" : "应用外观", exact: true }).click();
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      const panel = page.getByRole("region", { name: english ? "Opinion handling and point-by-point replies" : "意见处理与逐条回复", exact: true }),
        field = phase === "b" ? panel.locator(".opinion-responses > fieldset").filter({ has: page.getByRole("checkbox", { name: english ? /Include in this reply set/ : /纳入本次回复/, checked: true }) }).first().getByLabel(english ? "Author response" : "作者逐条回复")
          : panel.getByLabel(phase === "a" ? (english ? "Author summary (editable)" : "作者摘要（可编辑）")
          : phase === "target" ? (english ? "Reason for re-anchoring (required)" : "重新定位理由（必填）")
            : phase === "source" ? (english ? "New opinion source text (select one exact comment)" : "新意见材料原文（按住拖选一条意见）")
              : (english ? "Author response" : "作者逐条回复")).first();
      await expect(field).toBeVisible();
      await field.scrollIntoViewIfNeeded();
      await field.focus();
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement !== document.body));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), `opinion_horizontal_overflow_${phase}_${english}_${theme}`);
      await shot(`opinions-${phase}-${english ? "en" : "zh"}-${theme}-200`);
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await page.getByRole("radio", { name: "浅色", exact: true }).check();
  await page.getByRole("button", { name: "应用外观", exact: true }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000));
};
const workspace = () => command("workflow_opinions_read", { candidateId: report.roundCandidateId });
const openSavedRound = async () => {
  await writeFile(join(area, "raw-workspace.json"), JSON.stringify(await workspace(), null, 2));
  const panel = await openOpinions();
  await panel.getByLabel("重新打开已保存轮次").selectOption(report.roundCandidateId);
  await panel.getByRole("button", { name: "打开意见处置矩阵", exact: true }).click();
  await expect(panel.locator(".opinion-source-comments")).toBeVisible();
  return panel;
};
const saveMatrixDraft = async (panel) => {
  const prior = await workspace();
  await panel.getByRole("button", { name: "保存处置矩阵草稿", exact: true }).click();
  await expect.poll(async () => (await workspace()).draftId).not.toBe(prior.draftId);
  return workspace();
};
const selectRun = async (runId) => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const all = await command("agent_list"), index = all.findIndex(run => run.id === runId);
  assert.ok(index >= 0);
  await page.getByRole("region", { name: "研究任务", exact: true }).locator(":scope > ul > li > button").nth(index).click();
  return openSavedRound();
};
const runOpinion = async (kind, trackingKey = kind) => {
  report.runs ??= {};
  if (report[`${trackingKey}Applied`]) return openSavedRound();
  let runId = report.runs[trackingKey];
  let panel = opinionPanel();
  if (runId) {
    const old = await command("agent_read", { runId });
    if (["paused", "awaiting_user", "failed", "uncertain"].includes(old.run.status) && !old.records.some(record => record.kind === "candidate" && record.payload.status === "indexed")) {
      // A stopped grant is historical evidence, not a replay instruction. This
      // explicit new UI task gets a new trusted grant and keeps all old usage.
      report.stoppedOpinionRuns ??= [];
      report.stoppedOpinionRuns.push({ runId, status: old.run.status, budget: old.budget });
      delete report.runs[trackingKey];
      runId = undefined;
    }
  }
  if (!runId) {
    const beforeIds = new Set((await command("agent_list")).map(run => run.id));
    await panel.getByRole("checkbox", { name: /确认仅发送|我已核对并同意/ }).check();
    await panel.getByRole("button", { name: kind === "opinion_decompose" ? "创建受管 Pi 拆分任务" : "创建受管 Pi 回复草稿任务", exact: true }).click();
    await expect.poll(async () => (await command("agent_list")).some(run => !beforeIds.has(run.id) && run.scope.workflow?.kind === kind && run.scope.workflow.config.roundCandidateId === report.roundCandidateId)).toBe(true);
    const run = (await command("agent_list")).find(run => !beforeIds.has(run.id) && run.scope.workflow?.kind === kind && run.scope.workflow.config.roundCandidateId === report.roundCandidateId);
    runId = run.id; report.runs[trackingKey] = runId;
    await checkpoint(`${kind}-created`);
  } else await selectRun(runId);
  const detail = await command("agent_read", { runId });
  if (detail.run.status === "draft") {
    await trusted(() => page.getByRole("button", { name: "批准任务范围", exact: true }).click(), ["read_source", "save_candidate"], `${kind}-grant`);
    await page.getByRole("button", { name: "开始任务", exact: true }).click();
  } else if (detail.run.status === "ready") await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect.poll(async () => {
    const status = (await command("agent_list")).find(run => run.id === runId)?.status;
    if (!["completed", "awaiting_user", "paused"].includes(status)) return false;
    const live = await command("agent_read", { runId });
    return ["completed", "awaiting_user", "paused"].includes(live.run.status) && live.records.some(record => record.kind === "candidate" && record.payload.status === "indexed");
  }, { timeout: 295000, intervals: [2000, 5000] }).toBe(true);
  const completed = await command("agent_read", { runId }), candidate = completed.records.find(record => record.kind === "candidate" && record.payload.status === "indexed");
  report.opinionRunStates ??= {};
  report.opinionRunStates[trackingKey] = completed.run.status;
  assert.ok(candidate, `${kind}_candidate_missing`);
  report[`${trackingKey}CandidateId`] = candidate.id;
  panel = opinionPanel();
  const candidateLabel = kind === "opinion_reply" ? "服务端核验并载入未确认回复草稿" : "读取并作为未确认建议载入";
  const beforeResponseIds = kind === "opinion_reply" ? new Set((await workspace()).round.responses.map(response => response.id)) : undefined;
  await panel.getByRole("button", { name: new RegExp(`${candidateLabel}.*${candidate.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).click();
  if (kind === "opinion_reply") {
    await expect.poll(async () => (await workspace()).round.responses.some(response => !beforeResponseIds.has(response.id) && response.text.trim()), { timeout: 30000 }).toBe(true);
    await expect(panel.getByRole("button", { name: "保存处置矩阵草稿", exact: true })).toBeEnabled();
    report[`${trackingKey}Applied`] = true;
  }
  await checkpoint(`${kind}-proposal-loaded`);
  return panel;
};
const exportButton = async (panel, label, filename) => {
  const path = join(area, filename);
  await app.evaluate(({ BrowserWindow }, path) => {
    BrowserWindow.getAllWindows()[0].webContents.session.once("will-download", (_event, item) => item.setSavePath(path));
  }, path);
  await panel.getByRole("button", { name: label, exact: true }).click();
  await expect.poll(async () => { try { return (await readFile(path)).length; } catch { return 0; } }).toBeGreaterThan(0);
  return readFile(path, "utf8");
};
const exportRegisteredReply = async (panel, filename = "逐条回复.md", scope = null) => {
  const artifacts = await command("materials"),
    row = artifacts.artifacts.flatMap(artifact => artifact.revisions.map(revision => ({ artifactId: artifact.id, revision })))
      .find(row => row.revision.managedMaterial?.opinions?.kind === "replies" && row.revision.managedMaterial.opinions.roundCandidateId === report.roundCandidateId && (!scope || JSON.stringify(row.revision.managedMaterial.opinions.itemIds) === JSON.stringify(scope)));
  assert.ok(row, "registered_reply_required_for_export");
  const path = join(area, filename);
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, path);
  await panel.getByLabel("选择已采纳回复版本", { exact: true }).selectOption(`${row.artifactId}\u001f${row.revision.id}`);
  await panel.getByRole("button", { name: "用桌面保存对话框导出已采纳回复", exact: true }).click();
  await expect.poll(async () => { try { return (await readFile(path)).length; } catch { return 0; } }).toBeGreaterThan(0);
  return readFile(path, "utf8");
};

// The scenario below is extended alongside the production DTOs. It deliberately
// uses the actual renderer and trusted confirmation windows for author actions.
try {
  await launch();
  await openProject();
  await checkpoint("project-ready");
  report.analysisJobsBefore ??= await analysisJobIdentities();
  report.verifiedResultsBefore ??= (await command("workflow_results_sources", {})).sources.map(source => ({ sourceId: source.sourceId, ref: source.ref }));
  assert.equal(report.verifiedResultsBefore.length, 2, "reuse_requires_two_existing_verified_executions");
  report.manuscript = await materialByName("合成修订稿.md") ?? await adoptText("合成修订稿.md", manuscriptText);
  report.comments = await materialByName("合成多方意见.md") ?? await adoptText("合成多方意见.md", commentsText);
  assert.ok(report.manuscript?.activeRevisionId && report.comments?.activeRevisionId);
  await checkpoint("source-materials-adopted");
  if (!report.replyProposalSaved || !report.targetedReplyRegeneration) {
    await configurePi();
    await checkpoint("pi-ready");
  }
  let panel = await openOpinions();
  if (!report.roundCandidateId) {
    await panel.getByLabel("选择已采纳稿件版本", { exact: true }).selectOption(`${report.manuscript.id}\u001f${report.manuscript.activeRevisionId}`);
    await panel.getByLabel("选择意见材料版本", { exact: true }).selectOption(`${report.comments.id}\u001f${report.comments.activeRevisionId}`);
    await panel.getByRole("button", { name: "读取意见材料", exact: true }).click();
    const source = await command("material_source", { artifactId: report.comments.id, revisionId: report.comments.activeRevisionId });
    for (let index = 0; index < commentTexts.length; index++) {
      const quote = commentTexts[index], fragment = source.fragments.find(fragment => source.text.slice(fragment.locator.start, fragment.locator.end).includes(quote));
      assert.ok(fragment, "comment_fragment_missing");
      await panel.getByLabel("选择意见原文片段", { exact: true }).selectOption(fragment.id);
      const text = source.text.slice(fragment.locator.start, fragment.locator.end), start = text.indexOf(quote);
      await panel.getByLabel("意见材料原文（按住拖选一条意见）", { exact: true }).evaluate((element, range) => { element.focus(); element.setSelectionRange(range.start, range.end); element.dispatchEvent(new Event("select", { bubbles: true })); }, { start, end: start + quote.length });
      if (index < 4) await panel.getByLabel("意见提出者（可留空）", { exact: true }).fill(["导师甲", "审稿人甲", "审稿人乙", "合作者"][index]);
      await panel.getByRole("button", { name: "添加所选原文意见", exact: true }).click();
    }
    await panel.getByRole("button", { name: "创建意见处理轮次", exact: true }).click();
    await expect.poll(async () => (await command("workflow_opinions_list")).length).toBeGreaterThan(0);
    const rounds = await command("workflow_opinions_list");
    report.roundCandidateId = rounds.find(round => round.manuscript.artifactId === report.manuscript.id)?.candidateId;
    assert.ok(report.roundCandidateId);
    await checkpoint("opinion-round-created");
  }
  panel = await openSavedRound();
  let current = await workspace();
  if (!report.decompositionSaved) {
    for (const box of await panel.getByRole("checkbox", { name: /选择供拆分建议使用/ }).all()) await box.check();
    panel = await runOpinion("opinion_decompose");
    await expect(panel.locator(".opinion-item")).toHaveCount(6);
    current = await saveMatrixDraft(panel);
    assert.equal(current.round.comments.length, 5);
    assert.equal(current.round.items.length, 6);
    assert.ok(current.round.items.every(item => item.disposition.kind === "pending" && item.target.status !== "confirmed"));
    report.decompositionSaved = true;
    await checkpoint("decomposition-saved");
  }
  // Author decisions remain separate from model suggestions and proof of work.
  if (!report.dispositionsSaved) {
    current = await workspace();
    for (const item of current.round.items) {
      const article = panel.locator(".opinion-item").filter({ hasText: item.id }).first(), original = current.round.comments.find(comment => comment.id === item.commentId).text;
      let kind = "adopt", reason = "只澄清表达，不改变数字、方法、样本或结论强度。";
      if (item.category === "evidence") { kind = "partial"; reason = "关联已有真实描述统计；分析已经发生，但本项分析说明尚未写入稿件。"; }
      else if (original.includes("保留对照")) { kind = "explain"; reason = "两条意见相互冲突。保留现有段落并说明适用边界，不自动服从任一方。"; }
      else if (original.includes("删除对照")) { kind = "disagree"; reason = "与保留意见冲突，作者不同意删除现有证据边界说明。"; }
      else if (original.includes("第二年")) { kind = "defer"; reason = "缺少第二年随访数据，未运行新分析，不能声称已经完成。"; }
      else if (original.includes("需要进一步说明")) { kind = "clarify"; reason = "同一句出现两次，无法唯一定位，等待意见提出者澄清。"; }
      await article.getByLabel("作者处置").selectOption(kind);
      await article.getByLabel("必要理由", { exact: true }).fill(reason);
      if (item.category === "clarification" && original.includes("请澄清")) {
        await article.getByRole("button", { name: "读取所选稿件以确认位置", exact: true }).click();
        const source = await command("material_source", { artifactId: report.manuscript.id, revisionId: report.manuscript.activeRevisionId }), quote = "本研究说明了观察结果。",
          fragment = source.fragments.find(fragment => source.text.slice(fragment.locator.start, fragment.locator.end).includes(quote));
        assert.ok(fragment);
        await article.getByLabel("选择稿件定位片段", { exact: true }).selectOption(fragment.id);
        const local = source.text.slice(fragment.locator.start, fragment.locator.end), start = local.indexOf(quote);
        await article.getByLabel("稿件原文（拖选准确定位）", { exact: true }).evaluate((element, range) => { element.focus(); element.setSelectionRange(range.start, range.end); element.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true })); }, { start, end: start + quote.length });
        await article.getByRole("button", { name: "确认这段稿件位置", exact: true }).click();
        report.expressionItemId = item.id;
      }
      if (item.category === "evidence") {
        const links = article.locator("details.opinion-links");
        await links.locator("summary").click();
        await article.getByLabel("选择实际分析结果", { exact: true }).selectOption(report.verifiedResultsBefore[0].sourceId);
        await article.getByRole("button", { name: "关联此实际结果", exact: true }).click();
        report.analysisItemId = item.id;
      }
    }
    current = await saveMatrixDraft(panel);
    assert.ok(current.round.items.find(item => item.id === report.analysisItemId).resultRefs.length);
    assert.equal(current.round.items.find(item => item.id === report.analysisItemId).changes.length, 0);
    report.dispositionsSaved = true;
    await checkpoint("author-dispositions-and-real-result-linked");
  }
  if (!report.unprovenCompletionRejected) {
    current = await workspace();
    const request = { candidateId: current.candidateId, expectedDraftId: current.draftId, requestId: "window-unknown-result-rejection", items: structuredClone(current.round.items), unprocessed: current.round.unprocessed, responses: current.round.responses },
      analysis = request.items.find(item => item.id === report.analysisItemId);
    assert.ok(analysis?.resultRefs[0]);
    analysis.resultRefs[0].jobAttemptId = "attempt:unknown-opinion-job";
    await assert.rejects(command("workflow_opinions_save", request), /result_unproven|source_missing|relation_mismatch|invalid_record/);
    const forged = { ...request, requestId: "window-fake-receipt-rejection", items: structuredClone(current.round.items) };
    forged.items.find(item => item.id === report.expressionItemId).changes = [{ id: "forged-change", itemIds: [report.expressionItemId], artifactId: report.manuscript.id, baseRevisionId: report.manuscript.activeRevisionId, newRevisionId: report.manuscript.activeRevisionId, receiptId: `rrcp_${"Z".repeat(26)}`, editIds: [], afterRefs: [] }];
    await assert.rejects(command("workflow_opinions_save", forged), /operation_failed|opinion_binding_changed|receipt_missing|receipt_mismatch|result_unproven|relation_mismatch|invalid_record/);
    assert.equal((await workspace()).draftId, current.draftId);
    report.unprovenCompletionRejected = true;
    await checkpoint("unknown-result-and-uncommitted-proof-rejected");
  }
  if (!report.revisionAdopted) {
    for (const box of await panel.getByRole("checkbox", { name: /选择此处理项/ }).all()) await box.uncheck();
    const expression = panel.locator(".opinion-item").filter({ hasText: report.expressionItemId }).first();
    await expression.getByRole("checkbox", { name: /选择此处理项/ }).check();
    await panel.getByRole("button", { name: "为所选已确认意见打开定点修订", exact: true }).click();
    await panel.getByRole("checkbox", { name: /纳入此替换/ }).check();
    await panel.getByLabel("作者编辑的替换文字").fill("本研究报告了观察性结果。");
    await panel.getByRole("button", { name: "保存修订候选与差异", exact: true }).click();
    await expect(panel.getByRole("button", { name: "保存修订候选与差异", exact: true })).toBeDisabled();
    const candidateOnly = await workspace();
    assert.equal(candidateOnly.round.items.find(item => item.id === report.expressionItemId).changes.length, 0, "a_saved_revision_candidate_is_not_an_adopted_change");
    assert.equal((await materialByName("合成修订稿.md")).activeRevisionId, report.manuscript.activeRevisionId);
    report.candidateNotCompletionVerified = true;
    await shot("opinions-a-complete-exact-diff");
    await panel.getByLabel("修订采纳理由", { exact: true }).fill("按作者确认只澄清表达，保留研究范围与原有数字及方法。");
    await panel.getByRole("button", { name: "将定点修订送入正式审议", exact: true }).click();
    report.revisionReviewId = await finishReview("append_revision", "opinions-a-revision-trusted-adoption");
    panel = await openSavedRound();
    current = await workspace();
    const adopted = current.round.items.find(item => item.id === report.expressionItemId).changes.find(change => change.newRevisionId && change.receiptId);
    assert.ok(adopted, "committed_revision_receipt_must_be_linked_to_the_opinion");
    report.revisionBinding = adopted;
    assert.notEqual(adopted.newRevisionId, report.manuscript.activeRevisionId);
    const text = await command("material_source", { artifactId: adopted.artifactId, revisionId: adopted.newRevisionId });
    assert.equal(text.text, manuscriptText.replace("本研究说明了观察结果。", "本研究报告了观察性结果。"));
    report.revisionAdopted = true;
    await checkpoint("actual-revision-adopted-and-linked");
  }
  if (!report.appearanceA) {
    await appearanceSweep("a"); report.appearanceA = true;
    await checkpoint("appearance-a-complete");
  }
  if (!report.matrixAdopted) {
    await panel.getByRole("button", { name: "查看完整矩阵与回复预览", exact: true }).click();
    await panel.getByLabel("矩阵采纳理由", { exact: true }).fill("作者确认冲突处置、未完成事项和实际依据；不以分析成功代替稿件修改。");
    await panel.getByRole("button", { name: "将矩阵送入正式审议", exact: true }).click();
    report.matrixReviewId = await finishReview("register_material", "opinions-a-matrix-trusted-adoption");
    panel = await openSavedRound();
    current = await workspace();
    report.matrix = current.availableMatrices.find(matrix => matrix.roundCandidateId === report.roundCandidateId);
    assert.ok(report.matrix?.receiptId && report.matrix?.revisionId);
    report.matrixAdopted = true;
    await checkpoint("stage-a-complete-entering-replies");
  }
  // Continue directly into B. No new analysis or broad model replay is needed.
  if (!report.replyProposalSaved) {
    const recorded = report.runs?.opinion_reply ? await command("agent_read", { runId: report.runs.opinion_reply }) : undefined;
    if (!recorded?.records.some(record => record.kind === "candidate" && record.payload.status === "indexed")) {
      if (!report.runs?.opinion_reply) { await configurePi(); panel = await openSavedRound(); }
      for (const box of await panel.getByRole("checkbox", { name: /纳入本次回复/ }).all()) await box.check();
      await saveMatrixDraft(panel);
      await panel.getByLabel("本次回复依据的正式采纳矩阵").selectOption(`${report.matrix.artifactId}:${report.matrix.revisionId}:${report.matrix.receiptId}`);
      current = await workspace();
      const prepared = await command("workflow_opinions_reply_input", { candidateId: current.candidateId, draftId: current.draftId,
        matrix: { artifactId: report.matrix.artifactId, revisionId: report.matrix.revisionId, receiptId: report.matrix.receiptId },
        scope: [...new Set(current.round.responses.filter(response => response.selected).flatMap(response => response.itemIds))],
        evidenceRefs: [], selectedResults: current.round.items.flatMap(item => item.resultRefs), outbound: true });
      await writeFile(join(area, "reply-prepared.json"), JSON.stringify(prepared, null, 2));
      await checkpoint("opinion-reply-input-prepared");
    }
    panel = await runOpinion("opinion_reply");
    current = await workspace();
    const selectedResponses = current.round.responses.filter(response => response.selected);
    assert.equal(selectedResponses.length, 6);
    assert.ok(selectedResponses.every(response => response.text.trim()));
    report.authorResponseId = selectedResponses[0].id;
    const text = selectedResponses.map(response => response.text).join("\n");
    assert.match(text, /committed receipt|adopted/i);
    assert.match(text, /historical analysis|verified result/i);
    assert.match(text, /not.*manuscript revision|does not mean/i);
    assert.match(text, /conflict|disagree/i);
    assert.match(text, /second.year|dataset|data.*unavailable/i);
    assert.match(text, /not.*confirmed|ambiguous|disambiguated|clarif/i);
    report.replyProposalSaved = true;
    await checkpoint("reply-proposal-saved");
  }
  if (!report.replyEdited) {
    const selectedField = panel.locator(".opinion-responses > fieldset").filter({ has: page.getByRole("checkbox", { name: /纳入本次回复/, checked: true }) }).first(),
      editor = selectedField.getByLabel("作者逐条回复"), original = await editor.inputValue();
    report.authorReplyText ??= `${original}\n\n作者补充：本次只按已记录依据回应；缺失数据与未确认位置保持未完成。${"这是一段用于长内容窗口检查的作者说明。".repeat(12)}`;
    await editor.fill(report.authorReplyText);
    await panel.getByRole("button", { name: "保存回复草稿并预览", exact: true }).click();
    await expect.poll(async () => (await workspace()).round.responses.find(response => response.id === report.authorResponseId)?.text).toBe(report.authorReplyText);
    current = await workspace();
    assert.equal(current.round.responses.find(response => response.id === report.authorResponseId).status, "needs_calibration", "free_author_edits_cannot_be_verified_by_an_old_fact_binding");
    report.replyEdited = true;
    await checkpoint("author-reply-edit-preserved-pending-calibration");
  }
  if (!report.appearanceB) {
    await appearanceSweep("b"); report.appearanceB = true;
    await checkpoint("appearance-b-complete");
  }
  if (!report.repliesAdopted) {
    await panel.getByLabel("本次回复依据的正式采纳矩阵").selectOption(`${report.matrix.artifactId}:${report.matrix.revisionId}:${report.matrix.receiptId}`);
    await panel.getByLabel("回复采纳理由", { exact: true }).fill("保存作者可编辑逐条回复；自由文字待校准，不把历史分析或候选写成整项完成。");
    await panel.getByRole("button", { name: "将所选逐条回复送入正式审议", exact: true }).click();
    report.replyReviewId = await finishReview("register_material", "opinions-b-replies-trusted-adoption");
    report.repliesAdopted = true;
    await checkpoint("replies-adopted");
    panel = await openSavedRound();
  }
  if (!report.exportsChecked) {
    await panel.getByRole("button", { name: "查看完整矩阵与回复预览", exact: true }).click();
    const matrix = await exportButton(panel, "导出矩阵 Markdown", "意见处置矩阵.md"),
      machine = JSON.parse(await exportButton(panel, "导出矩阵 JSON", "意见处置矩阵.json")),
      replies = await exportRegisteredReply(panel),
      changes = await exportButton(panel, "导出真实修改索引", "实际修改索引.md");
    assert.equal(machine.comments.length, 5);
    for (const quote of commentTexts) assert.ok(matrix.includes(quote), "original_comment_missing_from_matrix_export");
    assert.ok(replies.includes("作者补充："));
    assert.ok(changes.includes(report.revisionBinding.newRevisionId) && changes.includes(report.revisionBinding.receiptId));
    assert.match(replies, /needs calibration|待校准|Unverified/);
    report.exportsChecked = true;
    await checkpoint("editable-local-exports-checked");
  }
  if (report.exportsChecked && !report.manuscriptExportChecked) {
    await page.getByRole("button", { name: "材料与来源", exact: true }).click();
    const manuscript = await materialByName("合成修订稿.md"), index = manuscript.revisions.findIndex(revision => revision.id === report.revisionBinding.newRevisionId);
    assert.ok(index >= 0);
    const article = page.locator("article").filter({ has: page.getByRole("heading", { name: manuscript.title, exact: true }) }).first();
    await article.getByRole("button", { name: new RegExp(`^v${index + 1}(?: · 当前)?$`) }).click();
    const path = join(area, "意见定点修订稿.md");
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, path);
    await page.getByRole("button", { name: "导出原件副本", exact: true }).click();
    await expect.poll(async () => { try { return (await readFile(path)).length; } catch { return 0; } }).toBeGreaterThan(0);
    assert.equal(await readFile(path, "utf8"), manuscriptText.replace("本研究说明了观察结果。", "本研究报告了观察性结果。"));
    report.manuscriptExportChecked = true;
    panel = await openSavedRound();
    await checkpoint("adopted-manuscript-export-checked");
  }
  if (!report.selectiveVersionReview) {
    current = await workspace();
    report.beforeVersionResponses = current.round.responses.map(response => ({ id: response.id, itemIds: response.itemIds, text: response.text }));
    const adoptedSource = await command("material_source", { artifactId: report.revisionBinding.artifactId, revisionId: report.revisionBinding.newRevisionId });
    await adoptText("合成修订稿.md", adoptedSource.text.replace("本研究报告了观察性结果。", "本研究进一步澄清了观察性结果的表达。"), report.manuscript.id);
    panel = await openSavedRound();
    current = await workspace();
    assert.ok(current.invalidations.length > 0, "changed_target_must_require_review");
    assert.ok(current.invalidations.every(row => row.itemIds.every(id => id === report.expressionItemId)), "unrelated_opinions_must_not_be_invalidated_by_one_local_change");
    for (const previous of report.beforeVersionResponses) assert.equal(current.round.responses.find(response => response.id === previous.id)?.text, previous.text);
    const artifactsNow = await command("materials"), replyMaterial = artifactsNow.artifacts.flatMap(artifact => artifact.revisions.map(revision => ({ artifactId: artifact.id, revision }))).find(row => row.revision.managedMaterial?.opinions?.kind === "replies" && row.revision.managedMaterial.opinions.roundCandidateId === report.roundCandidateId);
    assert.ok(replyMaterial, "adopted_reply_material_missing");
    const historical = await command("material_source", { artifactId: replyMaterial.artifactId, revisionId: replyMaterial.revision.id });
    assert.ok(historical.text.includes("作者补充："), "historical_adopted_reply_must_remain_readable_after_related_version_changes");
    report.selectiveVersionReview = true;
    await shot("opinions-b-selective-review-after-version-change");
    await checkpoint("only-related-replies-require-version-review");
  }
  if (!report.targetReanchored) {
    current = await workspace();
    const manuscript = await materialByName("合成修订稿.md"),
      source = await command("material_source", { artifactId: manuscript.id, revisionId: manuscript.activeRevisionId }),
      quote = "本研究进一步澄清了观察性结果的表达。",
      fragment = source.fragments.find(fragment => source.text.slice(fragment.locator.start, fragment.locator.end).includes(quote));
    assert.ok(fragment);
    const article = panel.locator(".opinion-item").filter({ hasText: report.expressionItemId }).first();
    await article.getByRole("button", { name: "读取当前稿件以定向复核", exact: true }).click();
    await article.getByLabel("选择定向复核稿件片段", { exact: true }).selectOption(fragment.id);
    const local = source.text.slice(fragment.locator.start, fragment.locator.end), start = local.indexOf(quote);
    await article.getByLabel("当前稿件原文（拖选新定位）", { exact: true }).evaluate((element, range) => { element.focus(); element.setSelectionRange(range.start, range.end); element.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true })); }, { start, end: start + quote.length });
    await article.getByLabel("重新定位理由（必填）").fill("作者核对当前已采纳稿件的新位置；保留原修订回执作为历史事实，只定向重新准备此项回复。");
    if (!report.appearanceTarget) { await appearanceSweep("target"); report.appearanceTarget = true; }
    await article.getByRole("button", { name: "确认新稿位置并仅复核此项", exact: true }).click();
    await expect.poll(async () => (await workspace()).round.items.find(item => item.id === report.expressionItemId).target.revisionId).toBe(manuscript.activeRevisionId);
    const updated = await workspace();
    assert.ok(updated.round.targetReviews.some(review => review.itemId === report.expressionItemId));
    assert.ok(updated.round.items.find(item => item.id === report.expressionItemId).changes.some(change => change.receiptId === report.revisionBinding.receiptId));
    report.targetReanchored = true;
    report.beforeTargetedResponses = updated.round.responses.map(response => ({ id: response.id, itemIds: response.itemIds, text: response.text }));
    await checkpoint("author-confirmed-current-manuscript-location");
  }
  if (!report.targetedMatrix) {
    await panel.getByRole("button", { name: "查看完整矩阵与回复预览", exact: true }).click();
    await panel.getByLabel("矩阵采纳理由").fill("保存本次新稿位置复核与历史变更边界，仅重新准备作者所选的一条回复。");
    const draftId = (await workspace()).draftId;
    await panel.getByRole("button", { name: "将矩阵送入正式审议", exact: true }).click();
    await finishReview("register_material", "opinions-b-targeted-matrix-adoption");
    panel = await openSavedRound();
    report.targetedMatrix = (await workspace()).availableMatrices.find(matrix => matrix.draftCandidateId === draftId);
    assert.ok(report.targetedMatrix?.receiptId);
    await checkpoint("targeted-review-matrix-adopted");
  }
  if (!report.targetedReplyRegeneration) {
    if (!report.runs?.opinion_reply_targeted) { await configurePi(); panel = await openSavedRound(); }
    for (const box of await panel.getByRole("checkbox", { name: /纳入本次回复/ }).all()) await box.uncheck();
    await panel.locator(".opinion-responses > fieldset").filter({ hasText: report.expressionItemId }).last().getByRole("checkbox", { name: /纳入本次回复/ }).check();
    await saveMatrixDraft(panel);
    await panel.getByLabel("本次回复依据的正式采纳矩阵").selectOption(`${report.targetedMatrix.artifactId}:${report.targetedMatrix.revisionId}:${report.targetedMatrix.receiptId}`);
    panel = await runOpinion("opinion_reply", "opinion_reply_targeted");
    current = await workspace();
    const targetedRun = await command("agent_read", { runId: report.runs.opinion_reply_targeted });
    assert.equal(targetedRun.run.status, "completed");
    assert.deepEqual(targetedRun.run.scope.workflow.config.scope, [report.expressionItemId]);
    for (const response of report.beforeTargetedResponses) assert.equal(current.round.responses.find(row => row.id === response.id).text, response.text);
    assert.equal(current.round.responses.filter(response => response.selected).length, 1);
    await panel.getByLabel("回复采纳理由").fill("只保存已重新定位的一条回复；其余逐条回复和作者文字保持原样，不重跑任何分析。");
    await panel.getByRole("button", { name: "将所选逐条回复送入正式审议", exact: true }).click();
    await finishReview("register_material", "opinions-b-targeted-reply-adoption");
    panel = await openSavedRound();
    report.targetedReplyRegeneration = true;
    await shot("opinions-b-only-one-response-regenerated");
    await checkpoint("only-selected-affected-response-regenerated-and-adopted");
  }
  if (report.targetedReplyRegeneration && !report.targetedReplyExportChecked) {
    const exported = await exportRegisteredReply(panel, "逐条回复_定向复核.md", [report.expressionItemId]);
    assert.ok(exported.includes(report.expressionItemId));
    report.targetedReplyExportChecked = true;
    await checkpoint("targeted-reply-export-checked");
  }
  if (!report.commentVersionRefresh) {
    current = await workspace();
    const before = current, oldNoData = before.round.comments.find(comment => comment.text.includes("第二年")),
      addedComment = "请补充研究局限的适用条件。", nextCommentsText = `${addedComment}\n\n${commentsText.replaceAll("第二年", "第三年")}`;
    assert.ok(oldNoData);
    const updatedMaterial = await adoptText("合成多方意见.md", nextCommentsText, report.comments.id);
    panel = await openSavedRound();
    const refresh = panel.getByRole("region", { name: "导入新意见版本", exact: true });
    await refresh.getByLabel("选择新意见材料版本", { exact: true }).selectOption(`${report.comments.id}\u001f${updatedMaterial.activeRevisionId}`);
    await refresh.getByRole("button", { name: "读取新意见版本", exact: true }).click();
    const source = await command("material_source", { artifactId: report.comments.id, revisionId: updatedMaterial.activeRevisionId });
    for (const fragment of source.fragments) {
      const text = source.text.slice(fragment.locator.start, fragment.locator.end);
      if (!text.trim()) continue;
      await refresh.getByLabel("选择新意见原文片段", { exact: true }).selectOption(fragment.id);
      await expect(refresh.getByLabel("新意见材料原文（按住拖选一条意见）", { exact: true })).toHaveValue(text);
      await refresh.getByRole("button", { name: "添加所选新版本意见", exact: true }).click();
    }
    await refresh.getByRole("button", { name: "预览新意见版本对应关系", exact: true }).click();
    const exact = refresh.getByRole("checkbox", { name: "我确认此项原文完全相同，保留原作者处置", exact: true });
    await expect(exact).toHaveCount(4);
    for (const box of await exact.all()) await box.check();
    const comparison = refresh.getByRole("region", { name: "新旧意见版本对照", exact: true });
    const changedGroup = comparison.locator("ol > li").filter({ has: page.getByRole("button", { name: "仅关联为改写历史，不继承处置", exact: true }) }).first();
    if (await changedGroup.count()) {
      await changedGroup.getByRole("combobox").nth(0).selectOption(oldNoData.id);
      const option = await changedGroup.getByRole("combobox").nth(1).locator("option").filter({ hasText: "第三年" }).getAttribute("value");
      await changedGroup.getByRole("combobox").nth(1).selectOption(option);
      await changedGroup.getByRole("button", { name: "仅关联为改写历史，不继承处置", exact: true }).click();
    }
    await refresh.getByRole("checkbox", { name: "我确认未映射的新增、改写、删除或对应不明意见将继续待确认；它们不会继承旧处置。", exact: true }).check();
    if (!report.appearanceSource) { await appearanceSweep("source"); report.appearanceSource = true; }
    await refresh.getByRole("button", { name: "确认对应关系并保存新意见版本", exact: true }).click();
    await expect.poll(async () => (await workspace()).round.sourceUpdates?.length ?? 0).toBeGreaterThan(0);
    current = await workspace();
    const update = current.round.sourceUpdates.at(-1);
    assert.equal(update.entries.filter(entry => entry.status === "exact_preserved").length, 4);
    assert.ok(update.entries.some(entry => entry.status !== "exact_preserved"));
    assert.ok(current.round.comments.some(comment => comment.text.includes(addedComment)));
    assert.ok(current.round.unprocessed.some(range => range.text.includes(addedComment) || range.text.includes("第三年")));
    for (const item of before.round.items) {
      const next = current.round.items.find(row => row.id === item.id);
      if (item.commentId === oldNoData.id) assert.equal(next.disposition.kind, "pending");
      else assert.deepEqual(next.disposition, item.disposition);
    }
    for (const response of before.round.responses) assert.equal(current.round.responses.find(row => row.id === response.id).text, response.text);
    const preserved = update.entries.filter(entry => entry.status === "exact_preserved").flatMap(entry => entry.oldCommentIds),
      unchangedResponseIds = before.round.responses.filter(response => response.itemIds.every(id => preserved.includes(before.round.items.find(item => item.id === id).commentId))).map(response => response.id);
    for (const id of unchangedResponseIds) {
      const old = before.round.responses.find(response => response.id === id), next = current.round.responses.find(response => response.id === id);
      assert.deepEqual(next.staleReasons, old.staleReasons, "proved_unchanged_comments_do_not_invalidate_their_replies");
    }
    report.commentVersionRefresh = { revisionId: updatedMaterial.activeRevisionId, exactPreserved: 4, updateId: update.id, commentCount: current.round.comments.length };
    await shot("opinions-b-comment-version-exact-and-pending");
    await checkpoint("opinion-new-version-preserved-and-unmapped-pending");
  }
  if (report.commentVersionRefresh && !report.finalMatrixExportsChecked) {
    await panel.getByRole("button", { name: "查看完整矩阵与回复预览", exact: true }).click();
    const human = await exportButton(panel, "导出矩阵 Markdown", "意见处置矩阵_复核后.md"),
      machine = JSON.parse(await exportButton(panel, "导出矩阵 JSON", "意见处置矩阵_复核后.json")),
      index = await exportButton(panel, "导出真实修改索引", "实际修改索引_复核后.md");
    assert.ok(human.includes("第三年") && human.includes("请补充研究局限"));
    assert.ok(machine.sourceUpdates.length && machine.targetReviews.length);
    assert.ok(index.includes(report.revisionBinding.receiptId));
    report.finalMatrixExportsChecked = true;
    await checkpoint("latest-matrix-and-history-exports-checked");
  }
  const formalBefore = (await command("materials")).artifacts.map(artifact => ({ id: artifact.id, revisions: artifact.revisions.map(revision => revision.id) })),
    taskIdsBefore = (await command("agent_list")).map(run => run.id), requestsBefore = report.requests.length;
  await saveMatrixDraft(panel);
  await saveMatrixDraft(panel);
  assert.deepEqual((await command("materials")).artifacts.map(artifact => ({ id: artifact.id, revisions: artifact.revisions.map(revision => revision.id) })), formalBefore);
  assert.deepEqual((await command("agent_list")).map(run => run.id), taskIdsBefore);
  await shutdown();
  await launch();
  await openProject();
  panel = await openSavedRound();
  current = await workspace();
  assert.equal(current.round.comments.length, report.commentVersionRefresh.commentCount);
  assert.ok(current.round.responses.some(response => response.text === report.authorReplyText));
  assert.ok(current.round.items.find(item => item.id === report.expressionItemId).changes.some(change => change.receiptId === report.revisionBinding.receiptId));
  assert.ok(current.round.items.find(item => item.id === report.analysisItemId).resultRefs.length);
  assert.deepEqual((await command("materials")).artifacts.map(artifact => ({ id: artifact.id, revisions: artifact.revisions.map(revision => revision.id) })), formalBefore);
  assert.deepEqual((await command("agent_list")).map(run => run.id), taskIdsBefore);
  assert.equal(report.requests.length, requestsBefore);
  assert.deepEqual(await analysisJobIdentities(), report.analysisJobsBefore);
  report.reopenAndIdempotencyChecked = true;
  report.newPythonExecutions = 0;
  assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
  delete report.fixtureError;
  delete report.visibleFailure;
  report.passed = true;
  await checkpoint("complete");
} catch (error) {
  report.failure = error instanceof Error ? error.stack : String(error);
  if (fixtureError) report.fixtureError = fixtureError;
  if (page) {
    report.visibleFailure = await page.locator("body").innerText().catch(() => "unavailable");
    await shot("failure").catch(() => {});
  }
  throw error;
} finally {
  await checkpoint(report.stage);
  await shutdown();
  server.closeAllConnections();
  await new Promise(done => server.close(done));
}
