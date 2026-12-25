import { _electron, expect as playwrightExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const expect = playwrightExpect.configure({ timeout: 30_000 });
const root = resolve(import.meta.dirname, "../..");
const location = join(root, ".tmp/agent-cycle");
await mkdir(location, { recursive: true });
const area = await mkdtemp(join(location, "windows-pi-author-replies-"));
const project = join(area, "合成双意见返修");
await mkdir(project);
const seedBundle = join(area, "fixture.cjs");
const parserWorker = join(area, "material-parser-worker.cjs");
const require = createRequire(import.meta.url);
const { unzipSync } = createRequire(join(root, "packages/core/package.json"))("fflate");
const report = { stage: "seed", project, requests: [], processes: [], rendererErrors: [], externalModelRequests: 0 };
const checkpoint = async stage => {
  report.stage = stage;
  await writeFile(join(area, "report.json"), JSON.stringify(report, null, 2));
};
console.log(area);
await checkpoint("seed");
await build({ entryPoints: [join(import.meta.dirname, "pi-author-reply-fixture.ts")], outfile: seedBundle,
  bundle: true, platform: "node", format: "cjs", target: "node24", external: ["@napi-rs/canvas", "@primno/dpapi", "@napi-rs/keyring"] });
await copyFile(join(root, "apps/desktop/dist/material-parser-worker.cjs"), parserWorker);
let fixture;
let seed;
try {
  fixture = require(seedBundle);
  seed = await fixture.seedAuthorReply(project);
} finally { await Promise.all([unlink(seedBundle), unlink(parserWorker)]); }

const { citationOpinion, localOpinion, localText, localBibliographyNote } = fixture;
const denied = [localOpinion, "本地第二条理由", localText, "Other unselected sentence", localBibliographyNote,
  "Author summary", "All populations benefit", "rawFields", "The observations remain tentative."];
const citationSentence = "我们已补充第一条引用。";
const secondCitationSentence = "我们也新增了第二条引用。";
const excerptSentence = "第一条来源提供了关于观察的文字。";
const unreadSentence = "第二条来源确认了其余观察。";
const unsupported = "我们已重分析数据。";
const responseText = [citationSentence, secondCitationSentence, excerptSentence, unreadSentence, unsupported].join("");
const editedSentence = "我们在讨论部分补充了第一条引用。";
const finalText = responseText.replace(citationSentence, editedSentence);
const credential = "synthetic-author-reply-key";
let fixtureError;
const server = createServer(async (request, response) => {
  try {
    assert.equal(request.url, "/v1/chat/completions");
    assert.equal(request.headers.authorization, `Bearer ${credential}`);
    let raw = "";
    for await (const chunk of request) raw += String(chunk);
    const body = JSON.parse(raw);
    for (const value of denied) assert.ok(!raw.includes(value), `unexpected content sent to Pi: ${value}`);
    const context = body.messages.filter(message => message.role === "user").map(message => JSON.parse(message.content))
      .find(message => message.workflow?.config?.authorBasis);
    assert.ok(context);
    const { items, authorBasis, scope } = context.workflow.config;
    assert.deepEqual(scope, ["citation-opinion"]);
    assert.deepEqual(items, [{ id: "citation-opinion", text: citationOpinion, disposition: "adopt", reason: "作者只补引用，正文保留。" }]);
    assert.deepEqual(authorBasis.map(basis => basis.kind).sort(), ["citation_added", "citation_added", "current_excerpt", "current_excerpt"]);
    const excerpts = authorBasis.filter(basis => basis.kind === "current_excerpt").sort((a, b) => a.excerpt.start - b.excerpt.start);
    const [first, second] = excerpts;
    assert.equal(first.excerpt.sourceKey, second.excerpt.sourceKey);
    const [artifactId, revisionId, fragmentId] = first.excerpt.sourceKey.split(":");
    const excerptsExpected = seed.authorAssociations.filter(row => row.fact.kind === "current_excerpt").sort((a, b) => a.fact.citation.start - b.fact.citation.start);
    assert.ok(first.excerpt.end < second.excerpt.start);
    const pages = body.messages.filter(message => message.role === "tool").map(message => JSON.parse(message.content)).filter(page => page.sourceKey);
    const fullFragment = "First observation. Other unselected sentence. Second observation.";
    let call;
    const read = (id, offset, limit) => ({ id, name: "read_source", arguments: { artifactId, revisionId, fragmentId, offset, limit } });
    if (!pages.length) {
      assert.ok(!raw.includes(excerptsExpected[0].fact.citation.quote) && !raw.includes(excerptsExpected[1].fact.citation.quote));
      call = read("first-allowed-range", 0, 6000);
    } else {
      const expectedPages = [
        { offset: first.excerpt.start, end: first.excerpt.end, next: second.excerpt.start },
        { offset: second.excerpt.start + 1, end: second.excerpt.end, next: null },
      ];
      for (const [index, page] of pages.entries()) {
        const expected = expectedPages[index];
        assert.equal(page.sourceKey, first.excerpt.sourceKey);
        assert.equal(page.offset, expected.offset);
        assert.equal(page.text, fullFragment.slice(expected.offset, expected.end));
        assert.equal(page.nextOffset, expected.next);
      }
      if (pages.length === 1) call = read("skip-one-character", pages[0].nextOffset + 1, 6000);
      if (pages.length === 2 && !body.messages.some(message => message.role === "tool" && JSON.parse(message.content).candidateId)) {
        const additions = authorBasis.filter(row => row.kind === "citation_added");
        const suggestion = (sentence, basis) => { const start = responseText.indexOf(sentence); return { associationId: basis.id, start, end: start + sentence.length, text: sentence }; };
        call = { id: "draft-author-reply", name: "save_candidate", arguments: {
          name: "opinion-reply.json", rootHandle: context.candidateRootHandle ?? "managed-candidates", sources: [first.excerpt.sourceKey],
          text: JSON.stringify({ revision: 1, responses: [{ id: "draft-reply", itemIds: scope, text: responseText, claimBindings: [], unverifiedClaims: [],
            authorBasisSuggestions: [suggestion(citationSentence, additions.find(row => row.reference.title === "First work")),
              suggestion(secondCitationSentence, additions.find(row => row.reference.title === "Second work")), suggestion(excerptSentence, first), suggestion(unreadSentence, second)] }] }),
        } };
      }
    }
    report.requests.push({ next: call?.name ?? "finish", pages: pages.map(({ text, offset, nextOffset }) => ({ text, offset, nextOffset })) });
    const delta = call ? { tool_calls: [{ index: 0, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] }
      : { content: "草稿已保存，请作者确认句级依据。" };
    const event = (change, finishReason) => `data: ${JSON.stringify({ id: "author-reply", object: "chat.completion.chunk", model: "synthetic-model", created: 1,
      choices: [{ index: 0, delta: change, finish_reason: finishReason }] })}\n\n`;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(event(delta, null) + event({}, call ? "tool_calls" : "stop") + "data: [DONE]\n\n");
  } catch (error) {
    fixtureError = String(error);
    response.destroy();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
report.port = server.address().port;
const origin = `http://127.0.0.1:${report.port}`;
let app;
let page;
const click = (scope, name) => scope.getByRole("button", { name, exact: true }).click();
const trusted = async (trigger, required, next = false) => {
  const wait = app.waitForEvent("window");
  await trigger();
  const modal = await wait;
  await modal.waitForURL(/trusted-preview\.html$/u);
  await expect(modal.locator("pre")).toContainText(required);
  const following = next ? app.waitForEvent("window") : undefined;
  await modal.locator("#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
  return following;
};
const launch = async () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ chromiumSandbox: true, executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"),
    args: [join(root, "apps/desktop"), `--user-data-dir=${join(area, "profile")}`], env });
  report.processes.push({ pid: app.process().pid, launched: Date.now() });
  page = await app.firstWindow();
  page.on("pageerror", error => report.rendererErrors.push(error.message));
  if (await page.getByRole("button", { name: "中文", exact: true }).count()) await click(page, "中文");
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await click(page, "选择文件夹");
  await click(page, "打开项目");
  await expect(page.getByRole("link", { name: "项目", exact: true })).toBeVisible({ timeout: 90_000 });
};
const close = async () => {
  if (!app) return;
  const current = app;
  app = undefined;
  report.processes.push(...await current.evaluate(({ app }) => app.getAppMetrics().map(({ pid, creationTime, type }) => ({ pid, creationTime, type }))).catch(() => []));
  await current.close();
};
const command = (action, input) => page.evaluate(async ({ action, input }) => {
  const { value: session } = await window.sestinaDesktop.methods.kernelStatus();
  const reply = await window.sestinaDesktop.commands[action]({ action, projectId: session.projectId, sessionGeneration: session.sessionGeneration, ...(input === undefined ? {} : { input }) });
  if (!reply.ok) throw Error(JSON.stringify(reply.error));
  return reply.value;
}, { action, input });
const workspace = () => command("workflow_opinions_read", { candidateId: seed.roundCandidateId });
const openTaskWork = async () => {
  if (!new URL(page.url()).pathname.endsWith("/project/tasks")) {
    await page.getByRole("link", { name: "项目", exact: true }).click();
    await page.getByRole("link", { name: "研究任务", exact: true }).click();
  }
  const workType = page.getByLabel("工作类型", { exact: true });
  if (!(await workType.isVisible())) await click(page, "新建任务");
  await workType.selectOption("opinion");
};
const openRound = async () => {
  await openTaskWork();
  const panel = page.getByRole("region", { name: "意见处理与逐条回复", exact: true });
  await panel.getByLabel("重新打开已保存轮次").selectOption(seed.roundCandidateId);
  await click(panel, "打开意见处置矩阵");
  await expect(panel.locator(".opinion-source-comments")).toBeVisible();
  return panel;
};
const openPi = async () => {
  await openTaskWork();
  const details = page.locator("details").filter({ hasText: "外部助手接入与能力" }).first();
  if (!(await details.evaluate(element => element.open))) await details.locator("summary").click();
  await click(page, "发现本机入口");
  const card = page.getByRole("region", { name: "Pi CLI", exact: true });
  await click(card, "选择用于候选交接");
  await page.getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true }).fill(join(root, "apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  await trusted(() => click(card, "探测可用协议（不调用模型）"), "pi-cli");
  await expect(card).toContainText(/运行时可用，认证未配置|可运行（任务须批准）/u, { timeout: 60_000 });
  const summary = card.getByText("本次会话的网络与 API 凭证", { exact: true });
  if (!(await summary.evaluate(element => element.closest("details").open))) await summary.click();
  await card.getByLabel("允许一个明确接收方（或本地合成服务）", { exact: true }).check();
  await card.getByLabel("接收方来源（不含路径）", { exact: true }).fill(origin);
  await card.getByLabel("请求模型标识（实际模型未经核验）", { exact: true }).fill("synthetic-model");
  await card.getByLabel("最长连接窗口（毫秒，1–300000）", { exact: true }).fill("300000");
  await card.getByLabel("最多双向字节数（1–16777216）", { exact: true }).fill("16777216");
  await card.getByLabel("在独立原生窗口输入自己的 API 密钥（当前联网配方必需）", { exact: true }).check();
  const keyDialog = await trusted(() => click(card, "原生确认后使用此会话配置"), "本地合成工程服务", true);
  await keyDialog.getByLabel("API 密钥", { exact: true }).fill(credential);
  await keyDialog.locator("#confirm").click();
  await expect(card).toContainText("可运行（任务须批准）", { timeout: 90_000 });
  await click(card, "选为任务执行 Host（需单独授权与能力核验）");
  await page.getByLabel("请求授权方式", { exact: true }).selectOption("delegated_task");
  await page.getByLabel("累计 token 保守预留上限", { exact: true }).fill("2000000");
};
try {
  await launch();
  await checkpoint("desktop-open");
  await openPi();
  let panel = await openRound();
  await checkpoint("opinion-open");
  const selection = panel.getByRole("group", { name: "选择允许 Pi 使用的作者依据", exact: true });
  const checkboxes = await selection.getByRole("checkbox").all();
  assert.equal(checkboxes.length, 4);
  for (const checkbox of checkboxes) { await expect(checkbox).not.toBeChecked(); await checkbox.check(); }
  const previewButton = "预览逐条回复任务上下文";
  await click(panel, previewButton);
  const preview = panel.getByRole("region", { name: "任务上下文预览", exact: true });
  await expect(preview).toContainText(citationOpinion);
  await expect(preview).not.toContainText(localOpinion);
  await expect(preview).not.toContainText(/改前文字|改后文字|Other unselected sentence/u);
  await expect(preview.getByRole("heading", { name: "新增引用", exact: true })).toHaveCount(2);
  await checkpoint("context-previewed");
  const approval = panel.getByRole("checkbox", { name: /我已核对上方逐条回复范围与依据/u });
  const create = panel.getByRole("button", { name: "创建受管 Pi 回复草稿任务", exact: true });
  await approval.check();
  await checkboxes[0].uncheck();
  await expect(create).toBeDisabled();
  await checkboxes[0].check();
  await click(panel, previewButton);
  await approval.check();
  await create.click();
  await expect.poll(async () => (await command("agent_list")).length).toBe(1);
  const [run] = await command("agent_list");
  report.runId = run.id;
  assert.equal(run.scope.materials.length, 1);
  assert.equal(run.scope.materials[0].selectedRanges.length, 2);
  await trusted(() => click(page, "批准任务范围"), "read_source");
  await click(page, "开始任务");
  await checkpoint("model-running");
  await expect.poll(async () => {
    if (fixtureError) throw Error(fixtureError);
    return (await command("agent_list"))[0].status;
  }, { timeout: 295_000, intervals: [1000, 2000] }).toBe("completed");
  const detail = await command("agent_read", { runId: run.id });
  const candidate = detail.records.find(row => row.kind === "candidate" && row.payload.status === "indexed");
  assert.ok(candidate);
  await click(page, "返回意见处理");
  const load = () => panel.getByRole("button", { name: /服务端核验并载入未确认回复草稿/u }).click();
  await load();
  const model = async () => (await workspace()).round.responses.find(row => row.id.startsWith("opn_pi_response:"));
  await expect.poll(async () => Boolean(await model())).toBe(true);
  const reply = await model();
  assert.equal(reply.text, responseText);
  assert.equal(reply.claimBindings.length, 0);
  assert.ok(reply.unverifiedClaims.some(claim => claim.includes(unreadSentence)));
  assert.ok(reply.unverifiedClaims.some(claim => claim.includes(unsupported)));
  assert.equal((await workspace()).replySuggestions[reply.id].suggestions.length, 3);
  const editor = () => panel.locator(".opinion-responses > fieldset").filter({ has: page.getByRole("checkbox", { name: /纳入本次回复/u, checked: true }) });
  const draft = editor().getByLabel("作者逐条回复", { exact: true });
  await draft.fill(finalText);
  await click(panel, "保存处置矩阵草稿");
  await expect.poll(async () => (await model()).text).toBe(finalText);
  await load();
  await expect(draft).toHaveValue(finalText);
  const suggestion = text => editor().locator(".opinion-author-association").filter({ hasText: text });
  await draft.evaluate((element, end) => { element.focus(); element.setSelectionRange(0, end); element.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true })); }, editedSentence.length);
  await click(suggestion(citationSentence), "确认此建议关联");
  await expect.poll(async () => (await model()).claimBindings.length).toBe(1);
  await click(suggestion(secondCitationSentence), "放弃此建议");
  await expect(suggestion(secondCitationSentence)).toHaveCount(0);
  const start = finalText.indexOf(excerptSentence);
  await draft.evaluate((element, range) => { element.focus(); element.setSelectionRange(range.start, range.end); element.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true })); }, { start, end: start + excerptSentence.length });
  await click(suggestion(excerptSentence), "确认此建议关联");
  await expect.poll(async () => (await model()).claimBindings.length).toBe(2);
  await checkpoint("author-confirmed");
  await close();
  await launch();
  panel = await openRound();
  const reopened = await workspace();
  assert.equal(reopened.round.responses.find(row => row.id === "reply-citation-opinion").text, "作者原有手写回复。");
  assert.equal((await model()).text, finalText);
  assert.deepEqual((await model()).claimBindings.map(binding => binding.text).sort(), [editedSentence, excerptSentence].sort());
  assert.equal(reopened.replySuggestions[reply.id], undefined);
  await panel.getByLabel("回复采纳理由", { exact: true }).fill("确认作者修订后的回复及两处句级依据。");
  await click(panel, "将所选逐条回复送入正式审议");
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u);
  await trusted(() => click(page, "确认并保存"), "register_material");
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  const choices = await command("workflow_opinions_delivery_choices", { candidateId: seed.roundCandidateId });
  const formal = choices.replies.find(row => row.itemIds.length === 1 && row.itemIds[0] === "citation-opinion");
  assert.ok(formal);
  await page.getByRole("link", { name: "研究稿件", exact: true }).click();
  const handoff = page.locator(".manuscript-handoff-section");
  await click(handoff, "读取已采纳版本");
  await handoff.getByLabel("选择稿件采纳版本", { exact: true }).selectOption(seed.after.draftId);
  await handoff.getByLabel("返修意见轮", { exact: true }).selectOption(seed.roundCandidateId);
  await click(handoff, "读取正式回复与矩阵");
  await handoff.getByLabel("正式逐条回复版本", { exact: true }).selectOption(formal.revisionId);
  await handoff.getByLabel("对应意见矩阵版本", { exact: true }).selectOption(seed.matrix.revisionId);
  await click(handoff, "读取导出内容与限制");
  await expect(handoff.getByRole("region", { name: "统一返修版本核验", exact: true })).toBeVisible();
  await click(handoff, "生成所选格式");
  const archivePath = join(area, "合成返修交接包.zip");
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, archivePath);
  await click(handoff, "保存包含所选格式的交接包");
  await expect.poll(() => stat(archivePath).then(value => value.size, () => 0)).toBeGreaterThan(100);
  const archive = unzipSync(await readFile(archivePath));
  const index = JSON.parse(Buffer.from(archive["返修来源与版本索引.json"]).toString("utf8"));
  assert.deepEqual(index.itemIds, ["citation-opinion"]);
  assert.deepEqual(index.authorClaimBindings.map(row => row.binding.text).sort(), [editedSentence, excerptSentence].sort());
  assert.ok(Buffer.from(archive["逐条回复.md"]).toString("utf8").includes(editedSentence));
  assert.ok(!JSON.stringify(index).includes(localOpinion));
  assert.deepEqual(report.rendererErrors, []);
  report.archive = archivePath;
  report.passed = true;
  await checkpoint("complete");
} catch (error) {
  report.failure = String(error);
  report.fixtureError = fixtureError;
  await checkpoint(report.stage);
  throw error;
} finally {
  try { await close(); }
  finally {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await checkpoint(report.stage);
  }
}
