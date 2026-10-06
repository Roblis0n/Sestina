import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

// Actual built Electron and Pi. Only the folder picker is supplied by the test.
// The independent trusted configuration/key windows are operated through UI.
// Only the public synthetic key is entered. No real account or model is involved.
assert.equal(process.platform, "win32");
const root = resolve(import.meta.dirname, "../.."), out = join(root, ".tmp/agent-cycle");
await mkdir(out, { recursive: true });
const area = await mkdtemp(join(out, "windows-pi-ui-")), project = join(area, "合成研究"), profile = join(area, "profile");
await mkdir(project);
const report = { passed: false, stage: "launch", area, evidence: "actual_electron_real_pi_local_synthetic_only", requests: [], screenshots: [], appearance: [], errors: [] };
const server = createServer(async (request, response) => {
  let text = ""; for await (const bytes of request) text += bytes;
  assert.equal(request.headers.authorization, "Bearer synthetic-ui-engineering-key");
  const body = JSON.parse(text), task = JSON.parse(body.messages[0].content);
  report.requests.push(body);
  assert.equal(body.messages.length, 1); assert.equal(task.goal, goal);
  const result = JSON.stringify({ schemaVersion: "1.0.0", candidates: [{ name: "合成核查候选.md",
    text: "合成工程核查：这项观察研究不能证明因果。此结果仅验证工程链路，不代表真实模型研究质量。",
    sources: [task.fragments[0].sourceKey], opinion: { verdict: "not_supported", publicReason: "合成来源明确说明没有随机分配。" } }] });
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const content of [result.slice(0, 21), result.slice(21)]) response.write(`data: ${JSON.stringify({ id: "synthetic-ui", object: "chat.completion.chunk", created: 1,
    model: "synthetic-model", choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`);
  response.end(`data: ${JSON.stringify({ id: "synthetic-ui", object: "chat.completion.chunk", created: 1, model: "synthetic-model",
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 21, completion_tokens: 19, total_tokens: 40 } })}\n\ndata: [DONE]\n\n`);
});
server.listen(0, "127.0.0.1"); await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`, goal = "独立 Pi 合成工程核查：观察研究是否支持因果结论？";
const home = join(area, "home"), temporary = join(area, "tmp");
await mkdir(home); await mkdir(temporary);
const env = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home,"config"), XDG_CACHE_HOME: join(home,"cache"),
  XDG_DATA_HOME: join(home,"data"), TEMP: temporary, TMP: temporary, TMPDIR: temporary, LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC" };
env.PATH = `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0`;
for (const key of ["SystemRoot", "WINDIR", "COMSPEC"]) if (process.env[key]) env[key] = process.env[key];
const options = { chromiumSandbox: true, executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"),
  args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1", "--disable-gpu", "--in-process-gpu"], env, cwd: area, timeout: 30000 };
let app, page;
const shot = async (name, target = page) => {
  await target.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const png = await app.evaluate(async ({ BrowserWindow }, url) => (await BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === url).capturePage()).toPNG().toString("base64"), target.url());
  const path = join(area, `${name}.png`); await writeFile(path, Buffer.from(png, "base64")); report.screenshots.push(path);
};
const read = async (action, input) => {
  assert.ok(["agent_list", "agent_read", "agent_preview", "agent_hosts", "materials", "read"].includes(action));
  return page.evaluate(async ({ action, input }) => {
    const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const result = await window.sestinaDesktop.commands[action]({ action, projectId: session.projectId, sessionGeneration: session.sessionGeneration,
      ...(action === "read" ? { reviewId: input } : input ? { input } : {}) });
    if (!result.ok) throw Error(JSON.stringify(result.error)); return result.value;
  }, { action, input });
};
const pick = async () => {
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
};
const trusted = async (trigger, required, name, cancel = false, opensCredential = false) => {
  const pending = app.waitForEvent("window"); await trigger(); const modal = await pending;
  await modal.waitForURL(/trusted-preview\.html$/);
  for (const text of required) await expect(modal.locator("pre")).toContainText(text);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  await shot(name, modal);
  if (name === "pi-task-approved") {
    await modal.locator("main").evaluate(el => { el.scrollTop = el.scrollHeight; });
    await shot(`${name}-outbound`, modal);
  }
  const next = opensCredential ? app.waitForEvent("window") : undefined;
  await modal.locator(cancel ? "#cancel" : "#confirm").click({ timeout: 4000 }).catch(error => { if (!modal.isClosed()) throw error; });
  await expect.poll(() => modal.isClosed()).toBe(true);
  return next;
};
const launch = async () => {
  app = await _electron.launch(options); page = await app.firstWindow(); page.setDefaultTimeout(20000);
  report.electronPid = app.process().pid;
  app.process().stderr.on("data", bytes => { report.stderr = ((report.stderr ?? "") + String(bytes)).slice(-8192); });
  page.on("pageerror", error => report.errors.push(error.message));
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  assert.ok(page.url().startsWith("sestina://app/"));
};
try {
  await launch();
  report.mainSha256 = createHash("sha256").update(await readFile(join(root, "apps/desktop/dist/main.cjs"))).digest("hex");
  await pick(); await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("Windows Pi 合成工程验收");
  await page.getByRole("checkbox").check(); await page.getByRole("button", { name: "创建项目", exact: true }).click();
  report.stage = "material";
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill("合成来源.md");
  await page.getByLabel("内容", { exact: true }).fill("合成观察研究：120 名参与者，没有随机分配，只观察到相关关系，不能证明因果。");
  await page.getByRole("button", { name: "保存候选", exact: true }).click();
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), ["合成来源.md"], "material-approved");
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await page.getByText("外部助手接入与能力", { exact: true }).click();
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
  const card = page.getByRole("region", { name: "Pi CLI", exact: true });
  await page.getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true }).fill(join(root, "runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  report.stage = "probe";
  await trusted(() => card.getByRole("button", { name: "探测可用协议（不调用模型）", exact: true }).click(), ["pi-cli", "不发送模型任务"], "pi-no-model-probe");
  await expect(card).toContainText("运行时可用，认证未配置", { timeout: 45000 });
  await shot("pi-unconfigured"); assert.equal(report.requests.length, 0);
  await card.getByText("本次会话的网络与 API 凭证", { exact: true }).click();
  await card.getByLabel("允许一个明确接收方（或本地合成服务）", { exact: true }).check();
  await card.getByLabel("接收方来源（不含路径）", { exact: true }).fill(origin);
  await card.getByLabel("请求模型标识（实际模型未经核验）", { exact: true }).fill("synthetic-model");
  await card.getByLabel("在独立原生窗口输入自己的 API 密钥（当前联网配方必需）", { exact: true }).check();
  await shot("pi-configured-fields"); report.stage = "native_configuration";
  const keyWindow = await trusted(() => card.getByRole("button", { name: "原生确认后使用此会话配置", exact: true }).click(), [origin, "本地合成工程服务"], "pi-session-configuration", false, true);
  await keyWindow.waitForURL(/trusted-preview\.html$/);
  await expect(keyWindow.locator("#credential")).toHaveAttribute("type", "password");
  assert.equal(await keyWindow.evaluate(() => typeof window.sestinaDesktop), "undefined");
  await keyWindow.getByLabel("API 密钥", { exact: true }).fill("synthetic-ui-engineering-key");
  await shot("pi-session-key-masked", keyWindow);
  await keyWindow.locator("#confirm").click();
  await expect.poll(() => keyWindow.isClosed()).toBe(true);
  await expect(card).toContainText("可运行（任务须批准）", { timeout: 180000 });
  assert.equal(report.requests.length, 0); await shot("pi-ready");
  await card.getByRole("button", { name: "选为任务执行 Host（需单独授权与能力核验）", exact: true }).click();
  report.stage = "task";
  const goalInput = page.getByLabel("待核查论断或任务目标", { exact: true });
  if (!(await goalInput.isVisible())) await page.getByText("建立新的研究任务或调整材料选择", { exact: true }).click();
  await goalInput.fill(goal); await page.getByRole("group", { name: "建立任务", exact: true }).getByLabel("合成来源.md · 当前版本", { exact: true }).check();
  await page.getByRole("button", { name: "保存任务草稿", exact: true }).click();
  await expect.poll(async () => (await read("agent_list")).some(r => r.goal === goal), { timeout: 10000 }).toBe(true);
  const run = (await read("agent_list")).find(r => r.goal === goal); assert.ok(run);
  const preview = await read("agent_preview", { runId: run.id });
  assert.equal(preview.outboundRequest.synthetic, true);
  const approve = () => page.getByRole("button", { name: "批准任务范围", exact: true }).click();
  await trusted(approve, ["完整外发请求", "合成观察研究", origin], "pi-task-cancel", true);
  assert.equal((await read("agent_read", { runId: run.id })).run.status, "draft");
  await trusted(approve, ["完整外发请求", "windows_lpac_brokered_v1", goal], "pi-task-approved");
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect.poll(async () => (await read("agent_read", { runId: run.id })).run.status, { timeout: 45000 }).toBe("completed");
  const detail = await read("agent_read", { runId: run.id });
  assert.deepEqual(report.requests, [preview.outboundRequest.body]);
  const candidates = [...detail.records, ...(detail.highlights ?? [])].filter(r => r.kind === "candidate");
  assert.equal(new Set(candidates.map(c => c.id)).size, 1); report.runId = run.id;
  await shot("pi-candidate"); await page.getByRole("button", { name: "进入审议", exact: true }).click();
  await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const review = (await read("read", reviewId)).review;
  assert.equal(review.status, "draft"); assert.ok(!review.terminalOutcome); report.reviewId = reviewId;
  await shot("pi-review");
  report.stage = "restart";
  await app.close(); await launch(); await pick(); await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible();
  assert.equal((await read("agent_read", { runId: run.id })).run.status, "completed");
  assert.equal((await read("read", reviewId)).review.status, "draft"); assert.equal(report.requests.length, 1);
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await page.getByRole("button", { name: `${goal} · 候选已备齐`, exact: true }).click();
  await page.getByRole("button", { name: "进入审议", exact: true }).click();
  await page.waitForURL(url => url.pathname.endsWith(reviewId));
  assert.ok(page.url().endsWith(reviewId)); await shot("pi-review-reopened");
  report.stage = "appearance";
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await page.getByRole("button", { name: `${goal} · 候选已备齐`, exact: true }).click();
  for (const en of [false, true]) {
    await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
    for (const [theme, zh, english] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) {
      const width = theme === "high_contrast" ? 1100 : 1440;
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 1000), width);
      await page.getByRole("button", { name: en ? "Appearance" : "外观", exact: true }).click();
      await page.getByRole("radio", { name: en ? english : zh, exact: true }).check();
      await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
      await page.evaluate(() => document.documentElement.style.fontSize = "200%");
      const disclosure = page.getByRole("region", { name: en ? "Host execution authorization" : "Host 执行授权", exact: true });
      await disclosure.evaluate(el => el.scrollIntoView({ block: "start", behavior: "instant" }));
      await page.waitForTimeout(150);
      report.appearance.push({ targetBounds: await disclosure.boundingBox() });
      await shot(`pi-${en ? "en" : "zh"}-${theme}-200`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      await page.getByRole("button", { name: en ? "Open Review" : "进入审议", exact: true }).focus(); await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement !== document.body), true);
      report.appearance.push({ language: en ? "en" : "zh", theme, width, textPercent: 200, horizontalOverflow: false, keyboard: true });
      await page.evaluate(() => document.documentElement.style.fontSize = "");
    }
  }
  assert.deepEqual(report.errors, []); assert.equal(report.requests.length, 1);
  report.passed = true; report.stage = "complete";
} catch (error) {
  report.failure = String(error);
  if (page && !page.isClosed()) {
    report.visibleFailure = await page.locator("body").innerText({ timeout: 1000 }).catch(() => "unavailable");
    if (report.visibleFailure !== "unavailable") await shot("failure").catch(() => {});
  }
  throw error;
}
finally {
  server.closeAllConnections(); await new Promise(done => server.close(done));
  if (app) {
    const owned = app.process();
    let deadline;
    try {
      // Playwright owns a cmd wrapper on Windows. Its close path also detaches
      // the debugger; killing only the wrapper leaves Electron alive.
      await Promise.race([app.close(), new Promise((_, reject) => {
        deadline = setTimeout(() => reject(Error("electron_close_timeout")), 15000);
      })]);
    } catch {
      report.passed = false; report.cleanupError = "electron_close_unconfirmed"; process.exitCode = 1;
      if (owned.exitCode === null && owned.signalCode === null)
        execFileSync("taskkill.exe", ["/PID", String(owned.pid), "/T", "/F"], { windowsHide: true, stdio: "pipe" });
    } finally { clearTimeout(deadline); }
    report.cleanup = { childExited: owned.exitCode !== null || owned.signalCode !== null };
    if (!report.cleanup.childExited) { report.passed = false; process.exitCode = 1; }
  }
  await writeFile(join(area, "report.json"), JSON.stringify(report, null, 2));
  await writeFile(join(out, "electron-windows-pi.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, stage: report.stage, area, failure: report.failure, cleanup: report.cleanup }));
}
