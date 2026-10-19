import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { manuscriptProtocolReply } from "./synthetic-manuscript.ts";
import { literatureProtocolReply } from "./synthetic-literature.ts";
import { addAdoptedLiteratureToManuscriptProject } from "./manuscript-literature-ui.mjs";

// Built Research Room acceptance. Reuses previously verified synthetic analysis;
// writes originate in UI and adoption goes through the actual trusted window.
const root = resolve(import.meta.dirname, "../.."), base = join(root, ".tmp/agent-cycle");
await mkdir(base, { recursive: true });
const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const { unzipSync } = createRequire(join(root, "packages/core/package.json"))("fflate");
const prior = option("area"), area = prior ? resolve(prior) : await mkdtemp(join(base, "windows-manuscript-"));
const project = join(area, "合成研究稿件交接"), profile = join(area, "profile"), reportPath = join(area, "report.json");
if (!prior) {
  const source = option("source");
  assert.ok(source, "Pass --source=<existing verified synthetic project>; no analysis is rerun.");
  await cp(resolve(source), project, { recursive: true, errorOnExist: true, force: false });
}
const report = prior ? JSON.parse(await readFile(reportPath, "utf8")) : { area, project, passed: false, stage: "copied", errors: [], screenshots: [], externalModelRequests: 0, additionalPythonExecutions: 0 };
report.passed = false;
if (report.failure) { (report.driverFailures ??= []).push({ stage: report.stage, failure: report.failure }); delete report.failure; }
let app, page;
const server = createServer(async (request, response) => {
  try {
    if (request.method === "GET") { response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify({ data: [{ id: "synthetic-model" }] })); return; }
    let raw = "";
    for await (const chunk of request) { raw += String(chunk); if (raw.length > 4_194_304) throw Error("synthetic_request_too_large"); }
    const body = JSON.parse(raw);
    const literatureTask = body.messages.some(message => message.role === "user" && /"kind":"(?:evidence_matrix|literature_draft)"/.test(message.content));
    const call = literatureTask ? literatureProtocolReply(body) : manuscriptProtocolReply(body);
    (report.requests ??= []).push(call?.name ?? "final");
    const delta = call ? { tool_calls: [{ index: 0, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] } : { content: "The selected manuscript proposal is saved for the author to review." };
    const event = (value, finishReason) => `data: ${JSON.stringify({ id: "synthetic-manuscript", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta: value, finish_reason: finishReason }] })}\n\n`;
    response.writeHead(200, { "content-type": "text/event-stream" }); response.write(event(delta, null));
    response.end(`${event({}, call ? "tool_calls" : "stop")}data: [DONE]\n\n`);
  } catch (error) { report.errors.push(`local-protocol:${String(error)}`); response.destroy(); }
});
server.listen(report.serverPort ?? 0, "127.0.0.1"); await once(server, "listening");
report.serverPort = server.address().port;
const origin = `http://127.0.0.1:${report.serverPort}`;
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const checkpoint = async stage => { report.stage = stage; await writeFile(reportPath, JSON.stringify(report, null, 2)); process.stdout.write(`${stage}\n`); };
const command = async (action, input) => page.evaluate(async ({ action, input }) => {
  const state = (await window.sestinaDesktop.methods.kernelStatus()).value;
  const result = await window.sestinaDesktop.commands[action]({ action, projectId: state.projectId, sessionGeneration: state.sessionGeneration, ...(input ? { input } : {}) });
  if (!result.ok) throw Error(JSON.stringify(result.error));
  return result.value;
}, { action, input });
const launch = async () => {
  app = await _electron.launch({ executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"), chromiumSandbox: true, args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`], env });
  app.process().stderr?.on("data", chunk => { report.electronStderr = `${report.electronStderr ?? ""}${chunk}`.slice(-6000); });
  page = await app.firstWindow(); page.setDefaultTimeout(20000);
  page.on("pageerror", error => report.errors.push(error.message));
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究稿件", exact: true })).toBeVisible();
};
const shutdown = async () => {
  if (!app) return; const previous = app; app = undefined;
  await previous.evaluate(({ app }) => app.exit(0)).catch(() => {});
  try { if (previous.process().exitCode === null) previous.process().kill(); } catch { /* Already exited. */ }
  await previous.close().catch(() => {});
};
const shot = async name => {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString("base64"));
  const path = join(area, `${name}.png`); await writeFile(path, Buffer.from(png, "base64")); report.screenshots.push(path);
};
const panel = () => page.getByRole("region", { name: "研究稿件", exact: true });
const go = async () => { await page.getByRole("button", { name: "研究稿件", exact: true }).click(); await expect(panel()).toBeVisible(); };
const button = name => panel().getByRole("button", { name, exact: true }).click();
const selected = async () => {
  const catalog = await command("manuscripts");
  const item = catalog.manuscripts.find(item => item.manuscriptId === report.manuscriptId) ?? catalog.manuscripts.find(item => item.title === "合成成果的可追溯研究稿件");
  assert.ok(item, JSON.stringify(catalog));
  return command("manuscript_read", { manuscriptId: item.manuscriptId });
};
const adopt = async () => {
  const existing = await selected();
  if (existing.adoption) return existing;
  await panel().getByLabel("采纳理由", { exact: true }).fill("采纳确切稿件版本，保留合成工程演示、作者解释与缺失说明。");
  await button("准备正式采纳 Review");
  await expect(page).toHaveURL(/\/project\/reviews\//);
  const waiting = app.waitForEvent("window", { timeout: 30000 });
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const trusted = await waiting; await trusted.waitForURL(/trusted-preview\.html$/);
  await expect(trusted.locator("pre")).toContainText("manuscript");
  assert.equal(await trusted.evaluate(() => typeof window.sestinaDesktop), "undefined");
  await trusted.locator("#confirm").click();
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  await go();
  const current = await selected(); assert.ok(current.adoption, JSON.stringify(current));
  return current;
};
const trustedAction = async (trigger, required, credential = false) => {
  process.stdout.write(`trusted-window: ${required.join(", ")}\n`);
  const waiting = app.waitForEvent("window", { timeout: 30000 }); await trigger();
  const modal = await waiting; await modal.waitForURL(/trusted-preview\.html$/);
  for (const text of required) await expect(modal.locator("pre")).toContainText(text);
  const next = credential ? app.waitForEvent("window", { timeout: 30000 }) : undefined;
  await modal.locator("#confirm").click();
  if (next) {
    const key = await next; await key.waitForURL(/trusted-preview\.html$/);
    await key.getByLabel("API 密钥", { exact: true }).fill("synthetic-manuscript-engineering-key");
    await key.locator("#confirm").click();
  }
};
const configurePi = async () => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const connections = page.locator("details").filter({ hasText: "外部助手接入与能力" }).first();
  if (!(await connections.evaluate(element => element.open))) await connections.locator("summary").click();
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
  const card = page.getByRole("region", { name: "Pi CLI", exact: true });
  await expect(card).toBeVisible({ timeout: 90000 });
  await card.getByRole("button", { name: "选择用于候选交接", exact: true }).click();
  await page.getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true }).fill(join(root, "apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  await trustedAction(() => card.getByRole("button", { name: "探测可用协议（不调用模型）", exact: true }).click(), ["pi-cli"]);
  await expect(card).toContainText("运行时可用，认证未配置", { timeout: 60000 });
  await card.getByText("本次会话的网络与 API 凭证", { exact: true }).click();
  await card.getByLabel("允许一个明确接收方（或本地合成服务）", { exact: true }).check();
  await card.getByLabel("接收方来源（不含路径）", { exact: true }).fill(origin);
  await card.getByLabel("请求模型标识（实际模型未经核验）", { exact: true }).fill("synthetic-model");
  await card.getByLabel("最长连接窗口（毫秒，1–300000）", { exact: true }).fill("300000");
  await card.getByLabel("在独立原生窗口输入自己的 API 密钥（当前联网配方必需）", { exact: true }).check();
  await trustedAction(() => card.getByRole("button", { name: "原生确认后使用此会话配置", exact: true }).click(), ["本地合成工程服务"], true);
  await expect(card).toContainText("可运行（任务须批准）", { timeout: 90000 });
  await card.getByRole("button", { name: "选为任务执行 Host（需单独授权与能力核验）", exact: true }).click();
};

try {
  await launch(); await go();
  if (!report.manuscriptId && !report.literature) {
    await configurePi();
    report.literature = await addAdoptedLiteratureToManuscriptProject({ app, page, root, area, trustedAction });
    await checkpoint("literature-prepared");
    await go();
  }
  if (!report.manuscriptId) {
    const catalog = await command("manuscripts");
    const resultOptions = catalog.sources.filter(source => source.kind === "results" && source.available && source.adopted);
    assert.ok(resultOptions.length > 0, "The source project must contain an actually adopted governed Results revision.");
    const source = resultOptions.find(source => !source.current) ?? resultOptions[0];
    report.initialResult = source;
    const brief = catalog.sources.find(source => source.kind === "brief" && source.current && source.available);
    await panel().getByLabel("稿件标题", { exact: true }).fill("合成成果的可追溯研究稿件");
    await panel().getByLabel("稿件语言（与界面语言分开）", { exact: true }).fill("zh-CN");
    await panel().locator(".manuscript-source-option").filter({ hasText: source.revisionId }).getByRole("radio").check();
    if (report.literature) await panel().locator(".manuscript-source-option").filter({ hasText: report.literature.literature.revisionId }).getByRole("radio").check();
    if (brief) await panel().locator(".manuscript-source-option").filter({ hasText: brief.revisionId }).getByRole("radio").check();
    await button("建立可编辑稿件");
    await expect(panel().getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
    const current = await selected(); report.manuscriptId = current.manuscript.manuscriptId; report.createdDraft = current.manuscript.draftId;
    assert.ok(current.manuscript.sections.some(section => section.blocks.some(block => block.resultRefs.length > 0)));
    if (report.literature) assert.ok(current.manuscript.sections.some(section => section.blocks.some(block => block.citations.some(citation => citation.quote === report.literature.literature.citation.quote))));
    await checkpoint("assembled");
  }
  if (!report.editedDraft) {
    const current = await selected();
    const index = current.manuscript.sections.findIndex(section => section.kind === "discussion"); assert.ok(index >= 0);
    const discussionId = current.manuscript.sections[index].blocks[0].id;
    const section = panel().locator(".manuscript-section").filter({ hasText: discussionId });
    const authorText = `作者解释候选：这些合成数据仅证明应用的绑定与交接行为，不能推广至真实研究总体。\n\n${"长内容用于核对中文段落与大字号显示；保留限制、否定与未知条件。".repeat(18)}`;
    report.editorDiagnostics = { sections: await panel().locator(".manuscript-section").count(), matched: await section.count(), textareas: await section.locator("textarea").count() };
    await section.locator("textarea").first().fill(authorText);
    await section.getByRole("button", { name: "上移章节", exact: true }).click();
    await panel().getByLabel("添加章节类型", { exact: true }).selectOption("custom");
    const added = panel().locator(".manuscript-section").last();
    await added.getByLabel("章节标题", { exact: true }).fill("作者附记");
    await added.locator("textarea").fill("保持计划与执行事实分离；这里是作者文字，不是模型证据。\n\n|附记|状态|\n|---|---|\n|未包含原始数据|不能独立重跑|");
    await button("保存稿件草稿");
    await expect.poll(async () => (await selected()).manuscript.version).toBeGreaterThan(current.manuscript.version);
    const edited = await selected(); report.editedDraft = edited.manuscript.draftId;
    report.authorText = authorText; report.resultsRefs = edited.manuscript.sections.flatMap(section => section.blocks.flatMap(block => block.resultRefs));
    assert.ok(edited.markdown.includes(authorText));
    await shot("assembled-edited"); await checkpoint("edited");
  }
  if (!report.adoptedDraft) {
    if (!report.writingChecked) {
      await configurePi(); await go();
      const current = await selected(), discussion = current.manuscript.sections.find(section => section.kind === "discussion");
      assert.ok(discussion?.blocks[0]);
      const targetId = discussion.blocks[0].id;
      const writing = panel().locator(".manuscript-writing-section");
      await writing.getByRole("group", { name: "写作范围", exact: true }).locator("label").filter({ hasText: targetId }).getByRole("checkbox").check();
      const bodyBlock = current.manuscript.sections.flatMap(section => section.blocks).find(block => block.resultRefs.length);
      assert.ok(bodyBlock, "A real Results block must be explicitly selected as read-only writing context.");
      await writing.getByRole("group", { name: "明确选择只读正文上下文", exact: true }).locator("label").filter({ hasText: bodyBlock.id }).getByRole("checkbox").check();
      const selectedContext = writing.locator("details").filter({ hasText: "明确选择的精确来源与真实 Results" });
      for (const checkbox of await selectedContext.getByRole("checkbox").all()) await checkbox.check();
      await writing.getByLabel("本次写作说明", { exact: true }).fill("本地合成协议演示：只保存当前作者表述，不改变数字、否定、方法或结论强度；语义等价未获证明。读取已明确选择的正文依据与实际结果。");
      await writing.getByLabel("我确认以上精确块、上下文和来源用于本次候选任务。创建 Run 前仍会单独审阅外发授权。", { exact: true }).check();
      await button("检查任务范围并继续");
      await expect(page.getByRole("region", { name: "研究稿件局部写作任务", exact: true })).toBeVisible();
      await page.getByLabel("允许将本次选定的正文块、Results 投影和材料片段发送给下列模型连接", { exact: true }).check();
      await page.getByLabel("模型请求总次数", { exact: true }).fill("12");
      await page.getByRole("button", { name: "保存任务草稿", exact: true }).click();
      await expect.poll(async () => (await command("agent_list")).filter(run => run.scope?.workflow?.kind === "manuscript_draft").length).toBeGreaterThan(0);
      const run = (await command("agent_list")).find(run => run.scope?.workflow?.kind === "manuscript_draft");
      report.writingRunId = run.id;
      await trustedAction(() => page.getByRole("button", { name: "批准任务范围", exact: true }).click(), ["manuscript_draft", "read_result", "save_candidate"]);
      await page.getByRole("button", { name: "开始任务", exact: true }).click();
      await expect.poll(async () => (await command("agent_read", { runId: run.id })).run.status, { timeout: 120000 }).toBe("completed");
      const proposal = page.getByRole("article", { name: "研究稿件模型候选", exact: true });
      await expect(proposal).toBeVisible();
      await proposal.getByRole("checkbox").check();
      await proposal.getByRole("button", { name: "保存所选块为可编辑稿件草稿", exact: true }).click();
      await expect.poll(async () => (await selected()).manuscript.draftId).not.toBe(current.manuscript.draftId);
      await go();
      const returned = await selected();
      assert.ok(returned.markdown.includes(report.authorText));
      assert.ok(returned.manuscript.sections.flatMap(section => section.blocks).some(block => block.editOrigin?.kind === "model_candidate" && block.editOrigin.runId === run.id));
      assert.ok((report.requests ?? []).includes("read_result")); assert.ok((report.requests ?? []).includes("save_candidate"));
      report.writingChecked = true; await checkpoint("scoped-writing");
    }
    const adopted = await adopt(); report.adoptedDraft = adopted.manuscript.draftId; report.adoption = adopted.adoption;
    assert.equal(adopted.adoption.artifactKind, "manuscript");
    await checkpoint("adopted");
  }
  if (!report.traceChecked) {
    const beforeTrace = await selected();
    const cited = beforeTrace.manuscript.sections.flatMap(section => section.blocks).find(block => block.citations.length);
    assert.ok(cited);
    const citation = cited.citations[0];
    const citedEditor = panel().locator(".manuscript-block").filter({ hasText: cited.id });
    await citedEditor.locator("summary").filter({ hasText: "精确引文、版本与定位" }).click();
    await expect(citedEditor.locator("blockquote")).toContainText(citation.quote);
    await citedEditor.getByRole("button", { name: "打开确切引文来源", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/project/materials\\?artifact=${citation.sourceRef.artifactId}`));
    await expect(page.locator("body")).toContainText(citation.quote);
    await go();
    const actual = beforeTrace.manuscript.sections.flatMap(section => section.blocks).find(block => block.resultRefs.length);
    assert.ok(actual);
    const resultEditor = panel().locator(".manuscript-block").filter({ hasText: actual.id });
    await resultEditor.locator("summary").filter({ hasText: "真实运行与产物关系" }).first().click();
    await expect(resultEditor).toContainText(actual.resultRefs[0].jobAttemptId);
    await expect(resultEditor).toContainText(actual.resultRefs[0].output.digest);
    await resultEditor.getByRole("button", { name: "打开真实运行", exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/project/tasks\\?run=${actual.resultRefs[0].runId}`));
    await go();
    assert.equal((await selected()).manuscript.draftId, beforeTrace.manuscript.draftId);
    report.traceChecked = true; await checkpoint("sources-and-runs-opened");
  }
  if (!report.sourceUpdateChecked) {
    const before = await selected(), catalog = await command("manuscripts");
    const newest = catalog.sources.find(source => source.kind === "results" && source.current && source.adopted && source.available && source.artifactId === report.initialResult.artifactId);
    if (newest && newest.revisionId !== report.initialResult.revisionId) {
      if (!report.updatedDraft) {
      await button("检查直接来源变化");
      await expect(panel().getByText("更新前预览：仅选择直接受影响的块", { exact: true })).toBeVisible();
      await panel().locator(".manuscript-update-preview .manuscript-source-option").filter({ hasText: newest.revisionId }).getByRole("radio").check();
      for (const checkbox of await panel().getByRole("group", { name: "选择局部更新范围", exact: true }).getByRole("checkbox").all()) await checkbox.check();
      await button("只更新所选块／凭据");
      await expect.poll(async () => (await selected()).manuscript.draftId).not.toBe(before.manuscript.draftId);
      const updated = await selected();
      assert.ok(updated.markdown.includes(report.authorText), "Unselected author text must survive source update.");
      report.updatedDraft = updated.manuscript.draftId;
      await checkpoint("source-updated");
      }
      const savedUpdate = await selected();
      const calibrations = savedUpdate.manuscript.sections.flatMap(section => section.blocks).filter(block => block.bindingStatus === "needs_calibration");
      if (calibrations.length) {
        const materials = await command("materials");
        const adoptedResult = materials.artifacts.find(artifact => artifact.id === newest.artifactId)?.revisions.find(revision => revision.id === newest.revisionId)?.managedMaterial?.results;
        assert.ok(adoptedResult);
        const frozenResult = await command("material_source", { candidateId: adoptedResult.draftCandidateId });
        const result = JSON.parse(frozenResult.text);
        for (const block of calibrations) {
          const canonical = result.blocks.find(sourceBlock => sourceBlock.id === block.sourceBlockId);
          assert.ok(canonical && canonical.text === block.text, "Only the exact canonical Results wording can clear the earlier conservative calibration state.");
          const editor = panel().locator(".manuscript-block").filter({ hasText: block.id }).locator("textarea");
          await editor.fill(`${canonical.text}\n`); await editor.fill(canonical.text);
        }
        await button("保存稿件草稿");
        await expect.poll(async () => (await selected()).manuscript.draftId).not.toBe(savedUpdate.manuscript.draftId);
        const repaired = await selected();
        assert.ok(!repaired.manuscript.sections.flatMap(section => section.blocks).some(block => block.bindingStatus === "needs_calibration"));
        report.canonicalCalibrationRecovery = calibrations.map(block => block.id);
        report.updatedDraft = repaired.manuscript.draftId;
      }
      report.updatedAdoption = (await adopt()).adoption;
      assert.equal(report.updatedAdoption.artifactId, report.adoption.artifactId, "The same manuscript receives append_revision.");
      assert.notEqual(report.updatedAdoption.revisionId, report.adoption.revisionId);
    } else {
      throw Error("The reusable synthetic fixture needs historical and current adopted Results versions to exercise selective update.");
    }
    report.sourceUpdateChecked = true; await checkpoint("selective-update");
  }
  if (!report.exportsChecked || option("refresh-export") === "true") {
    await button("读取已采纳版本");
    // Freeze the first adopted version even though a newer manuscript now exists.
    await panel().getByLabel("选择稿件采纳版本").selectOption(report.adoptedDraft);
    await button("生成交接包预览");
    const frozenInput = { manuscriptId: report.manuscriptId, draftId: report.adoptedDraft, artifactId: report.adoption.artifactId, revisionId: report.adoption.revisionId, attachments: [] };
    const initial = await command("manuscript_handoff_preview", frozenInput);
    assert.equal(initial.files.length, 3);
    assert.equal(initial.revisionId, report.adoption.revisionId);
    assert.ok(initial.files[0].text.includes(report.authorText));
    const attachment = initial.choices.find(choice => /\.ipynb$/i.test(choice.name)) ?? initial.choices.find(choice => /\.py$/i.test(choice.name)) ?? initial.choices.find(choice => choice.name === "reproduction.json");
    if (attachment) {
      await panel().getByRole("group", { name: "选择附加文件", exact: true }).locator("label").filter({ hasText: attachment.digest }).getByRole("checkbox").check();
      await button("用当前选择重新核对预览");
    }
    const preview = await command("manuscript_handoff_preview", { ...frozenInput, attachments: attachment ? [attachment.selection] : [] });
    report.handoffPreview = { ...preview, files: preview.files.map(file => ({ name: file.name, digest: file.digest, bytes: file.bytes })) };
    const saveName = "用桌面保存对话框导出本地交接包";
    await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); });
    await button(saveName); await expect(panel()).toContainText("已取消保存");
    assert.deepEqual((await selected()).adoption, report.updatedAdoption);
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, join(project, ".sestina", "forbidden-handoff.zip"));
    await button(saveName); await expect(panel().getByRole("alert")).toBeVisible();
    const output = join(area, "研究稿件交接包.zip");
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, output);
    await button(saveName); await expect(panel()).toContainText("已保存并重新核对交接包");
    const saved = await readFile(output), entries = unzipSync(saved);
    assert.deepEqual(Object.keys(entries).sort(), preview.files.map(file => file.name).sort());
    for (const file of preview.files) {
      const actual = Buffer.from(entries[file.name]);
      assert.equal(actual.length, file.bytes); assert.equal(createHash("sha256").update(actual).digest("hex"), file.digest);
    }
    const markdown = Buffer.from(entries["研究稿件.md"]).toString("utf8"), index = JSON.parse(Buffer.from(entries["来源与运行索引.json"]).toString("utf8"));
    assert.equal(index.manuscript.revisionId, report.adoption.revisionId);
    assert.ok(markdown.includes("|")); assert.ok(markdown.includes(report.authorText)); assert.ok(index.blocks.some(block => block.resultRefs.length > 0));
    // Open the saved Markdown bytes in the same rendered preview after selecting
    // their adopted historical revision; verify DOM headings, paragraphs and tables.
    report.exportPath = output; report.exportDigest = createHash("sha256").update(saved).digest("hex");
    await writeFile(join(area, "研究稿件.md"), markdown);
    const exact = await command("manuscript_read", { manuscriptId: report.manuscriptId, draftId: report.adoptedDraft });
    assert.equal(exact.markdown, await readFile(join(area, "研究稿件.md"), "utf8"));
    await panel().getByLabel("读取确切历史稿").selectOption(report.adoptedDraft);
    const rendered = panel().getByRole("article", { name: "稿件预览", exact: true });
    await expect(rendered.locator("h1")).toContainText("合成成果的可追溯研究稿件");
    await expect(rendered.locator("table").first()).toBeVisible();
    await expect(rendered).toContainText(report.authorText.split("\n\n")[0]);
    await rendered.scrollIntoViewIfNeeded(); await shot("saved-markdown-rendered");
    report.savedMarkdownRendered = true;
    await button("返回当前草稿");
    await button("读取已采纳版本");
    await panel().getByLabel("选择稿件采纳版本").selectOption(report.adoptedDraft);
    await button("生成交接包预览");
    report.exportsChecked = true; await shot("handoff-saved"); await checkpoint("handoff-exported");
  }
  if (!report.appearanceChecked || option("refresh-appearance") === "true") {
    await button("读取已采纳版本");
    await panel().getByLabel("选择稿件采纳版本").selectOption(report.adoptedDraft);
    await button("生成交接包预览");
    report.viewports = [];
    for (const en of [false, true]) {
      await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
      for (const [theme, zh, english] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) {
        await page.getByRole("button", { name: en ? "Appearance" : "外观", exact: true }).click();
        await page.getByRole("radio", { name: en ? english : zh, exact: true }).check();
        await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
        for (const width of [1100, 1440]) {
          await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 1000), width);
          await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
          for (const [state, target] of [["editor", page.locator(".manuscript-section").first()], ["preview", page.locator(".manuscript-rendered-preview").first()], ["handoff", page.locator(".manuscript-handoff-section")]]) {
            await target.evaluate(element => { element.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" }); });
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            const dimensions = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, fontSize: getComputedStyle(document.documentElement).fontSize }));
            if (dimensions.scrollWidth > dimensions.clientWidth + 2) report.overflowDetails = await page.evaluate(() => [...document.querySelectorAll("body *")].map(element => ({ tag: element.tagName, className: element.className, right: element.getBoundingClientRect().right, width: element.getBoundingClientRect().width, text: element.textContent?.slice(0, 80) })).filter(element => element.right > document.documentElement.clientWidth + 2 && element.width > 0).sort((a, b) => b.right - a.right).slice(0, 24));
            if (dimensions.scrollWidth > dimensions.clientWidth + 2) report.layoutDetails = await page.evaluate(() => [...document.querySelectorAll(".manuscript-panel,.manuscript-layout,.manuscript-editor,.manuscript-list,.manuscript-preview-table-wrap,.manuscript-rendered-preview,.manuscript-handoff-section,.manuscript-panel select,.manuscript-panel fieldset")].map(element => ({ tag: element.tagName, className: element.className, right: element.getBoundingClientRect().right, width: element.getBoundingClientRect().width, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, overflowX: getComputedStyle(element).overflowX, text: element.textContent?.slice(0, 70) })));
            assert.ok(dimensions.scrollWidth <= dimensions.clientWidth + 2, JSON.stringify({ state, theme, width, dimensions }));
            assert.ok(parseFloat(dimensions.fontSize) >= 32);
            report.viewports.push({ en, theme, width, state, ...dimensions });
            if (width === 1100) await shot(`${state}-${en ? "en" : "zh"}-${theme}-200`);
          }
          await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
        }
      }
    }
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await page.keyboard.press("Tab"); assert.ok(await page.locator(":focus").count());
    const before = await selected(); assert.equal(before.manuscript.language, "zh-CN"); assert.ok(before.markdown.includes(report.authorText));
    report.appearanceChecked = true; await checkpoint("appearance");
  }
  if (!report.reopened) {
    const before = await selected(); report.beforeReopen = { draftId: before.manuscript.draftId, markdownDigest: createHash("sha256").update(before.markdown).digest("hex"), resultRefs: before.manuscript.sections.flatMap(section => section.blocks.flatMap(block => block.resultRefs)), sourceStates: before.sourceStates };
    await shutdown(); await launch(); await go();
    const reopened = await selected();
    assert.equal(reopened.manuscript.draftId, report.beforeReopen.draftId);
    assert.equal(createHash("sha256").update(reopened.markdown).digest("hex"), report.beforeReopen.markdownDigest);
    assert.deepEqual(reopened.manuscript.sections.flatMap(section => section.blocks.flatMap(block => block.resultRefs)), report.beforeReopen.resultRefs);
    assert.deepEqual(reopened.sourceStates, report.beforeReopen.sourceStates);
    report.reopened = true; await shot("reopened");
  }
  const delivery = await selected();
  assert.equal(delivery.manuscript.draftId, report.beforeReopen.draftId);
  assert.equal(createHash("sha256").update(delivery.markdown).digest("hex"), report.beforeReopen.markdownDigest);
  const deliveredZip = await readFile(report.exportPath);
  assert.equal(createHash("sha256").update(deliveredZip).digest("hex"), report.exportDigest);
  const deliveredEntries = unzipSync(deliveredZip);
  const deliveredIndex = JSON.parse(Buffer.from(deliveredEntries["来源与运行索引.json"]).toString("utf8"));
  assert.equal(deliveredIndex.manuscript.revisionId, report.adoption.revisionId);
  if (!report.tableKeyboardChecked) {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 1000));
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const table = panel().locator(".manuscript-preview-table-wrap").first();
    await table.scrollIntoViewIfNeeded(); await table.focus();
    assert.ok(await table.evaluate(element => element.scrollWidth > element.clientWidth));
    await table.evaluate(element => { element.scrollLeft = 0; });
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => table.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2));
    await shot("delivery-keyboard-table-200");
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    report.tableKeyboardChecked = true;
  }
  await expect(panel().locator(".manuscript-rendered-preview").first()).toContainText(report.authorText.split("\n\n")[0]);
  await shot("delivery-current");
  assert.deepEqual(report.errors, []);
  report.passed = true; await checkpoint("complete");
} catch (error) {
  report.failure = String(error.stack ?? error);
  try { report.visibleFailure = (await page.locator("body").innerText()).slice(-16000); await shot("failure"); } catch { /* Keep the original error. */ }
  process.exitCode = 1;
} finally { await shutdown(); await new Promise(done => server.close(done)); await writeFile(reportPath, JSON.stringify(report, null, 2)); }
