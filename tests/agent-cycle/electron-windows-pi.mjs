import { projectSection, ensureTaskWorkflow, ensureHostPanel, showTaskList, ensureMaterialMode, openPreferences, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile, readFile, lstat, readdir } from "node:fs/promises";
import { resolve, join, dirname, relative, sep, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

// Actual built Electron and Pi. Only the folder picker is supplied by the test.
// The independent trusted configuration/key windows are operated through UI.
// Only the public synthetic key is entered. No real account or model is involved.
assert.equal(process.platform, "win32");
const root = resolve(import.meta.dirname, "../.."), out = join(root, ".tmp/agent-cycle");
const installedExecutable = process.env.SESTINA_TEST_INSTALLED_EXECUTABLE && resolve(process.env.SESTINA_TEST_INSTALLED_EXECUTABLE);
assert.ok(installedExecutable, "Windows Pi acceptance requires the installed Local Preview executable");
const installedResources = join(dirname(installedExecutable), "resources"),
  piRuntimeRoot = join(installedResources, "native", "windows-pi"),
  piEntry = join(piRuntimeRoot, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "bundle", "cli.js");
await mkdir(out, { recursive: true });
const area = await mkdtemp(join(out, "windows-pi-ui-")), project = join(area, "合成研究"), profile = join(area, "profile");
await mkdir(project);
const report = { passed: false, stage: "launch", area, evidence: "actual_installed_electron_real_pi_local_synthetic_only", requests: [], screenshots: [], appearance: [], errors: [] };
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
report.installedExecutable = installedExecutable;
report.verificationScriptSha256 = sha256(await readFile(resolve(import.meta.dirname, "electron-windows-pi.mjs")));
const within = (rootPath, candidate) => {
  const rel = relative(rootPath, candidate);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};
const verifyInstalledPi = async (resourcesPath) => {
  assert.equal(resolve(resourcesPath), resolve(installedResources), "Electron must run from the selected installed resources");
  for (const path of [installedExecutable, piRuntimeRoot, piEntry, join(piRuntimeRoot, "node.exe"),
    join(piRuntimeRoot, "runtime-identity.json"), join(piRuntimeRoot, "runtime-manifest.json")]) {
    const stat = await lstat(path);
    assert.ok(stat.isFile() || path === piRuntimeRoot && stat.isDirectory(), `installed Pi resource missing: ${path}`);
    assert.equal(stat.isSymbolicLink(), false, `installed Pi resource cannot be a link: ${path}`);
  }
  assert.ok(within(installedResources, piRuntimeRoot));
  const runtime = JSON.parse(await readFile(join(piRuntimeRoot, "runtime-identity.json"), "utf8"));
  const manifest = JSON.parse(await readFile(join(piRuntimeRoot, "runtime-manifest.json"), "utf8"));
  const desktopRequire = createRequire(join(root, "apps/desktop/package.json"));
  const builderRequire = createRequire(desktopRequire.resolve("electron-builder"));
  const appBuilderRequire = createRequire(builderRequire.resolve("app-builder-lib"));
  const asar = appBuilderRequire("@electron/asar");
  const packageIdentity = JSON.parse(asar.extractFile(join(installedResources, "app.asar"), "dist/identity.json").toString("utf8"));
  const expected = packageIdentity.windowsPiRuntime;
  assert.ok(expected, "installed app identity must bind its Pi runtime");
  assert.equal(expected.root, "native/windows-pi");
  assert.equal(expected.manifest, "runtime-manifest.json");
  assert.equal(expected.manifestSha256, sha256(await readFile(join(piRuntimeRoot, "runtime-manifest.json"))));
  assert.equal(expected.identitySha256, sha256(await readFile(join(piRuntimeRoot, "runtime-identity.json"))));
  assert.equal(manifest.schemaVersion, "1.0.0");
  assert.equal(manifest.piVersion, "1.12.0");
  assert.equal(manifest.nodeVersion, "24.13.0");
  assert.equal(manifest.piVersion, runtime.piVersion);
  assert.equal(manifest.nodeVersion, runtime.nodeVersion);
  assert.equal(manifest.identitySha256, expected.identitySha256);
  assert.equal(manifest.nodeSha256, expected.nodeSha256);
  assert.equal(manifest.dependencyLockSha256, expected.dependencyLockSha256);
  assert.equal(manifest.piSourceCommit, expected.piSourceCommit);
  assert.equal(runtime.nodeSha256, sha256(await readFile(join(piRuntimeRoot, "node.exe"))));
  assert.equal(runtime.dependencyLockSha256, sha256(await readFile(join(piRuntimeRoot, "package-lock.json"))));
  assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0);
  const seen = new Set();
  for (const item of manifest.files) {
    assert.equal(typeof item.path, "string");
    assert.match(item.path, /^[A-Za-z0-9@._/-]+$/);
    assert.ok(!item.path.startsWith("/") && !item.path.split("/").some(part => ["", ".", ".."].includes(part)));
    assert.ok(/^[a-f0-9]{64}$/.test(item.sha256) && Number.isSafeInteger(item.size) && item.size >= 0);
    assert.ok(!seen.has(item.path), `duplicate installed Pi manifest entry: ${item.path}`);
    seen.add(item.path);
    const path = resolve(piRuntimeRoot, item.path);
    assert.ok(within(piRuntimeRoot, path));
    const stat = await lstat(path);
    assert.ok(stat.isFile() && !stat.isSymbolicLink());
    const bytes = await readFile(path);
    assert.equal(bytes.length, item.size, `installed Pi resource size mismatch: ${item.path}`);
    assert.equal(sha256(bytes), item.sha256, `installed Pi resource digest mismatch: ${item.path}`);
  }
  assert.ok(seen.has("node.exe") && seen.has("package-lock.json") && seen.has("runtime-identity.json") && seen.has("PI-LICENSE") && seen.has("NODE-LICENSE") && seen.has("THIRD-PARTY-LICENSES.md"));
  assert.ok(seen.has("node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  report.packageIdentity = { sourceCommit: packageIdentity.sourceCommit, version: packageIdentity.version,
    runtime: { piVersion: expected.piVersion, nodeVersion: expected.nodeVersion, piSourceCommit: expected.piSourceCommit,
      nodeSha256: expected.nodeSha256, dependencyLockSha256: expected.dependencyLockSha256,
      runtimeManifestSha256: expected.manifestSha256, runtimeIdentitySha256: expected.identitySha256 } };
  report.installedRuntime = { source: "installer_resources", relativeRoot: relative(installedResources, piRuntimeRoot).replaceAll("\\", "/"),
    relativeEntry: relative(installedResources, piEntry).replaceAll("\\", "/"), filesVerified: manifest.files.length,
    entrySha256: sha256(await readFile(piEntry)), nodeSha256: sha256(await readFile(join(piRuntimeRoot, "node.exe"))) };
  return piEntry;
};
const goal = "独立 Pi 合成工程核查：观察研究是否支持因果结论？",
  authGoal = "合成认证拒绝验收：401 后不得重试并可重新配置。",
  cancelGoal = "合成安装态取消：明确关联不构成因果证据。",
  closeGoal = "合成安装态关闭：结果不确定时不得重放。";
const heldResponses = new Map();
report.authFailure = { goal: authGoal, fixtureStatus: 401, requests: [], approvedRequest: null };
const server = createServer(async (request, response) => {
  let text = ""; for await (const bytes of request) text += bytes;
  assert.equal(request.headers.authorization, "Bearer synthetic-ui-engineering-key");
  const body = JSON.parse(text), task = JSON.parse(body.messages[0].content);
  assert.equal(body.messages.length, 1); assert.ok([goal, authGoal, cancelGoal, closeGoal].includes(task.goal));
  if (task.goal === authGoal) {
    report.authFailure.requests.push(body);
    response.writeHead(401, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "private-provider-detail-must-not-be-persisted", path: "C:\\synthetic-private\\provider" }));
    return;
  }
  report.requests.push(body);
  report.requestGoals = [...(report.requestGoals ?? []), task.goal];
  if (task.goal !== goal) {
    heldResponses.set(task.goal, response);
    response.once("close", () => report.closedResponses = [...(report.closedResponses ?? []), task.goal]);
    return;
  }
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
const origin = `http://127.0.0.1:${server.address().port}`;
const home = join(area, "home"), temporary = join(area, "tmp");
await mkdir(home); await mkdir(temporary);
const env = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home,"config"), XDG_CACHE_HOME: join(home,"cache"),
  XDG_DATA_HOME: join(home,"data"), TEMP: temporary, TMP: temporary, TMPDIR: temporary, LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC" };
env.PATH = `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0`;
for (const key of ["SystemRoot", "WINDIR", "COMSPEC"]) if (process.env[key]) env[key] = process.env[key];
const options = { chromiumSandbox: true, executablePath: installedExecutable,
  args: [`--user-data-dir=${profile}`, "--force-device-scale-factor=1"], env, cwd: area, timeout: 30000 };
let app, electronProcess, page;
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
const piHostProjection = (host) => host ? {
  product: host.product,
  version: host.version,
  installation: host.installation,
  executionState: host.executionState,
  executionBoundary: host.executionBoundary,
  executablePresent: typeof host.executable === "string",
  executableMatchesBundledEntry: typeof host.executable === "string" && resolve(host.executable) === resolve(piEntry),
  capabilities: Object.fromEntries(Object.entries(host.capabilities ?? {}).map(([name, capability]) => [name, {
    support: capability.support,
    evidence: capability.evidence,
  }])),
  limitations: host.limitations ?? [],
} : { product: "pi-cli", projection: "not_found" };
const assertBundledPiDiscovery = async (hostCard) => {
  const host = (await read("agent_hosts")).find(item => item.product === "pi-cli");
  assert.equal(host?.installation, "found");
  assert.equal(typeof host?.executable, "string");
  assert.equal(resolve(host.executable), resolve(piEntry), "Pi discovery must select the entry inside installed resources");
  await expect(hostCard).toContainText("已找到安装入口");
  await expect(page.getByText("Windows 本地预览版随应用携带固定版本独立 Pi 1.12.0。", { exact: false })).toBeVisible();
  await expect(page.getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true })).toHaveValue("");
  report.autoDiscovery = { source: "packaged_host_paths", product: host.product,
    installation: host.installation, executableMatchesBundledEntry: true,
    optionalOverrideEmpty: true, fixedVersionVisible: true };
  return host;
};
const pick = async () => {
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
};
const ensureHostPanelOpen = async () => {
  await ensureHostPanel(page);
  const summary = page.getByText("外部助手接入与能力", { exact: true });
  const details = summary.locator("xpath=..");
  if (!(await details.evaluate(element => Boolean(element.open)))) await summary.click();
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
  electronProcess = app.process();
  report.electronPid = electronProcess.pid;
  electronProcess.stderr.on("data", bytes => { report.stderr = ((report.stderr ?? "") + String(bytes)).slice(-8192); });
  page.on("pageerror", error => report.errors.push(error.message));
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  assert.ok(page.url().startsWith("sestina://app/"));
  const runtime = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, version: app.getVersion() }));
  assert.equal(runtime.packaged, true);
  if (!report.installedRuntime) await verifyInstalledPi(runtime.resourcesPath);
  else assert.equal(resolve(runtime.resourcesPath), resolve(installedResources));
  assert.equal(runtime.version, report.packageIdentity.version);
  report.installation = { packaged: runtime.packaged, version: runtime.version, resourcesPath: runtime.resourcesPath,
    graphicsFlags: "installed_default_chromium_configuration" };
};
const authorizeAndStart = async (taskGoal, approvalShot) => {
  await (await projectSection(page, "研究任务")).click();
  // A prior task's host disclosure can still be visible until React
  // finishes changing routes. Wait for the actual list before probing it.
  await expect(page.getByText("选择任务查看详情", { exact: true })).toBeVisible();
  await ensureHostPanelOpen();
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
  const hostCard = page.getByRole("region", { name: "Pi CLI", exact: true });
  await expect(hostCard).toBeVisible();
  await assertBundledPiDiscovery(hostCard);
  await hostCard.getByRole("button", { name: "选择用于候选交接", exact: true }).click();
  await trusted(() => hostCard.getByRole("button", { name: "探测可用协议（不调用模型）", exact: true }).click(),
    ["pi-cli", "不发送模型任务"], `${approvalShot}-no-model-probe`);
  await expect(hostCard).toContainText("可运行（任务须批准）", { timeout: 45000 });
  await hostCard.getByRole("button", { name: "选为任务执行 Host（需单独授权与能力核验）", exact: true }).click();
  const goalInput = page.getByLabel("待核查论断或任务目标", { exact: true });
  if (!(await goalInput.isVisible()))
    await ensureTaskWorkflow(page, "general");
  await goalInput.fill(taskGoal);
  const form = page.getByRole("group", { name: "建立任务", exact: true });
  const selectedSource = form.getByLabel("合成来源.md · 当前版本", { exact: true });
  if (!(await selectedSource.isChecked())) await selectedSource.check();
  await form.getByRole("button", { name: "保存任务草稿", exact: true }).click();
  await expect.poll(async () => (await read("agent_list")).some(run => run.goal === taskGoal), { timeout: 10000 }).toBe(true);
  const run = (await read("agent_list")).find(item => item.goal === taskGoal);
  assert.ok(run);
  const preview = await read("agent_preview", { runId: run.id });
  assert.equal(preview.outboundRequest.synthetic, true);
  const approve = () => page.getByRole("button", { name: "批准任务范围", exact: true }).click();
  await trusted(approve, ["完整外发请求", "windows_lpac_brokered_v1", taskGoal], approvalShot);
  if (taskGoal === authGoal)
    report.authFailure.approvedRequest = preview.outboundRequest.body;
  else
    report.approvedRequests = [...(report.approvedRequests ?? []), preview.outboundRequest.body];
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  return { run, preview };
};
try {
  await launch();
  await pick(); await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("Windows Pi 合成工程验收");
  await page.getByRole("checkbox").check(); await page.getByRole("button", { name: "创建项目", exact: true }).click();
  report.stage = "material";
  await (await projectSection(page, "材料与来源")).click();
  await ensureMaterialMode(page, "text"); await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill("合成来源.md");
  await page.getByLabel("内容", { exact: true }).fill("合成观察研究：120 名参与者，没有随机分配，只观察到相关关系，不能证明因果。");
  await page.getByRole("button", { name: "保存候选", exact: true }).click();
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), ["合成来源.md"], "material-approved");
  await (await projectSection(page, "研究任务")).click();
  await ensureHostPanelOpen();
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
  const card = page.getByRole("region", { name: "Pi CLI", exact: true });
  await assertBundledPiDiscovery(card);
  report.stage = "probe";
  await trusted(() => card.getByRole("button", { name: "探测可用协议（不调用模型）", exact: true }).click(), ["pi-cli", "不发送模型任务"], "pi-no-model-probe");
  await expect(card).toContainText("运行时可用，认证未配置", { timeout: 45000 });
  await expect(card).toContainText("1.12.0");
  await card.getByText("查看逐项协议能力与证据", { exact: true }).click();
  await expect(card).toContainText("启动模型任务");
  await expect(card).toContainText("协议支持");
  await expect(card).toContainText("合成协议通过");
  const piHost = (await read("agent_hosts")).find(item => item.product === "pi-cli");
  assert.equal(piHost?.version, "1.12.0");
  assert.equal(piHost?.capabilities?.start?.support, "supported");
  assert.equal(piHost?.capabilities?.start?.evidence, "probed_synthetic");
  report.hostCapability = { version: piHost.version, executionState: piHost.executionState,
    start: piHost.capabilities.start, boundary: piHost.executionBoundary };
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
  if (!(await goalInput.isVisible())) await ensureTaskWorkflow(page, "general");
  await goalInput.fill(goal); await page.getByRole("group", { name: "建立任务", exact: true }).getByLabel("合成来源.md · 当前版本", { exact: true }).check();
  await page.getByRole("button", { name: "保存任务草稿", exact: true }).click();
  await expect.poll(async () => (await read("agent_list")).some(r => r.goal === goal), { timeout: 10000 }).toBe(true);
  const run = (await read("agent_list")).find(r => r.goal === goal); assert.ok(run);
  const preview = await read("agent_preview", { runId: run.id });
  report.approvedRequests = [preview.outboundRequest.body];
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
  report.completedRun = run.id;
  report.reviewSnapshot = { reviewId, status: review.status, suggestionSha256: sha256(Buffer.from(review.suggestion)) };

  report.stage = "authentication_rejected_and_reconfiguration_available";
  const rejected = await authorizeAndStart(authGoal, "pi-authentication-rejected-approved");
  report.authFailure.runId = rejected.run.id;
  await expect.poll(() => report.authFailure.requests.length, { timeout: 45000 }).toBe(1);
  await expect.poll(async () => (await read("agent_read", { runId: rejected.run.id })).run.status, { timeout: 45000 }).toBe("uncertain");
  const rejectedDetail = await read("agent_read", { runId: rejected.run.id });
  const rejectedCandidates = [...rejectedDetail.records, ...(rejectedDetail.highlights ?? [])].filter(item => item.kind === "candidate");
  assert.equal(rejectedDetail.run.lastError, "host_authentication_rejected");
  assert.equal(rejectedDetail.budget.requests, 1);
  assert.equal(rejectedDetail.budget.usageUnknown, true);
  assert.equal(rejectedCandidates.length, 0);
  assert.deepEqual(report.authFailure.requests, [rejected.preview.outboundRequest.body]);
  assert.deepEqual(report.authFailure.approvedRequest, rejected.preview.outboundRequest.body);
  const safeAuthenticationCopy = "接收方拒绝了认证或账户权限（401/403）";
  await expect(page.locator("p").filter({ hasText: safeAuthenticationCopy })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "执行结果未知" })).toBeVisible();
  const errorBody = await page.locator("body").innerText();
  assert.equal(errorBody.includes("private-provider-detail-must-not-be-persisted"), false);
  assert.equal(errorBody.includes("C:\\synthetic-private\\provider"), false);
  assert.equal(JSON.stringify(rejectedDetail).includes("private-provider-detail-must-not-be-persisted"), false);
  await delay(1200);
  assert.equal(report.authFailure.requests.length, 1, "401 must not trigger an automatic retry");
  const reconfigureButton = page.getByRole("button", { name: "原生确认后使用此会话配置", exact: true });
  if (!(await reconfigureButton.isVisible()))
    await page.getByText("本次会话的网络与 API 凭证", { exact: true }).click();
  await expect(reconfigureButton).toBeVisible();
  await expect(reconfigureButton).toBeEnabled();
  await shot("pi-authentication-rejected-actionable-no-retry");
  report.authFailure.status = rejectedDetail.run.status;
  report.authFailure.errorCode = rejectedDetail.run.lastError;
  report.authFailure.requestsObserved = report.authFailure.requests.length;
  report.authFailure.usageUnknown = rejectedDetail.budget.usageUnknown;
  report.authFailure.candidateCount = rejectedCandidates.length;
  report.authFailure.safeErrorVisible = true;
  report.authFailure.rawErrorBodyHidden = true;
  report.authFailure.reconfigurationActionVisible = true;

  report.stage = "cancel_after_send";
  const cancellation = await authorizeAndStart(cancelGoal, "pi-cancel-task-approved");
  report.cancelledRun = cancellation.run.id;
  await expect.poll(() => report.requestGoals?.includes(cancelGoal) ?? false, { timeout: 45000 }).toBe(true);
  await page.getByRole("button", { name: "取消任务", exact: true }).click();
  await expect.poll(async () => (await read("agent_read", { runId: cancellation.run.id })).run.status, { timeout: 45000 }).toBe("uncertain");
  await expect.poll(() => report.closedResponses?.includes(cancelGoal) ?? false, { timeout: 15000 }).toBe(true);
  const cancellationDetail = await read("agent_read", { runId: cancellation.run.id });
  assert.equal(cancellationDetail.run.status, "uncertain");
  assert.equal(cancellationDetail.run.lastError, "operation_unknown");
  assert.equal(cancellationDetail.budget.requests, 1);
  assert.equal(cancellationDetail.budget.usageUnknown, true);
  const cancellationRecords = [...cancellationDetail.records, ...(cancellationDetail.highlights ?? [])];
  const cancellationEventTypes = cancellationRecords.filter(item => item.kind === "event").map(item => item.payload.type);
  assert.ok(cancellationEventTypes.includes("cancel_requested"), "the user's cancellation request must be recorded in the ledger");
  assert.ok(cancellationEventTypes.includes("run_uncertain"), "an unresolved sent request must settle as uncertain");
  assert.equal(cancellationRecords.filter(item => item.kind === "candidate").length, 0);
  await shot("pi-cancel-requested-after-send-uncertain-unknown-usage-no-candidate");

  report.stage = "close_during_sent_request";
  const interrupted = await authorizeAndStart(closeGoal, "pi-close-task-approved");
  report.interruptedRun = interrupted.run.id;
  await expect.poll(() => report.requestGoals?.includes(closeGoal) ?? false, { timeout: 45000 }).toBe(true);
  const beforeClose = await read("agent_read", { runId: interrupted.run.id });
  assert.equal(beforeClose.budget.requests, 1);
  report.closeLedgerBefore = { status: beforeClose.run.status, usageUnknown: beforeClose.budget.usageUnknown };
  await app.close();
  await expect.poll(() => report.closedResponses?.includes(closeGoal) ?? false, { timeout: 15000 }).toBe(true);
  assert.ok(electronProcess.exitCode !== null || electronProcess.signalCode !== null,
    "closing Sestina must exit the installed Electron process");
  report.stage = "restart_after_close_during_sent_request";
  await launch(); await pick(); await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect((await projectSection(page, "研究任务"))).toBeVisible();
  assert.equal((await read("agent_read", { runId: run.id })).run.status, "completed");
  assert.equal((await read("read", reviewId)).review.status, "draft");
  const cancellationAfterRestart = await read("agent_read", { runId: cancellation.run.id });
  assert.equal(cancellationAfterRestart.run.status, "uncertain");
  assert.equal(cancellationAfterRestart.run.lastError, "operation_unknown");
  assert.equal(cancellationAfterRestart.budget.requests, 1);
  assert.equal(cancellationAfterRestart.budget.usageUnknown, true);
  const cancellationRecordsAfterRestart = [...cancellationAfterRestart.records, ...(cancellationAfterRestart.highlights ?? [])];
  assert.ok(cancellationRecordsAfterRestart.filter(item => item.kind === "event").some(item => item.payload.type === "cancel_requested"));
  assert.equal(cancellationRecordsAfterRestart.filter(item => item.kind === "candidate").length, 0);
  const authAfterRestart = await read("agent_read", { runId: rejected.run.id });
  assert.equal(authAfterRestart.run.status, "uncertain");
  assert.equal(authAfterRestart.run.lastError, "host_authentication_rejected");
  assert.equal(authAfterRestart.budget.requests, 1);
  assert.equal(authAfterRestart.budget.usageUnknown, true);
  assert.equal(([...authAfterRestart.records, ...(authAfterRestart.highlights ?? [])]).filter(item => item.kind === "candidate").length, 0);
  report.authFailure.statusAfterRestart = authAfterRestart.run.status;
  const interruptedAfterRestart = await read("agent_read", { runId: interrupted.run.id });
  assert.notEqual(interruptedAfterRestart.run.status, "running", "an interrupted sent request must not resume on reopen");
  assert.equal(interruptedAfterRestart.budget.requests, 1);
  assert.equal(interruptedAfterRestart.budget.usageUnknown, true);
  assert.equal(([...interruptedAfterRestart.records, ...(interruptedAfterRestart.highlights ?? [])]).filter(item => item.kind === "candidate").length, 0);
  await delay(1500);
  assert.equal(report.requests.length, 3, "reopen must not replay completed, cancelled, or interrupted Pi work");
  assert.equal(report.requestGoals.filter(item => item === cancelGoal).length, 1, "reopen must not replay the cancelled request");
  assert.deepEqual(report.requests, report.approvedRequests, "each actual synthetic HTTP request must equal one explicit task preview");
  const completedAfterRestart = await read("agent_read", { runId: run.id });
  const candidateIdsAfterRestart = [...completedAfterRestart.records, ...(completedAfterRestart.highlights ?? [])].filter(item => item.kind === "candidate").map(item => item.id);
  assert.equal(new Set(candidateIdsAfterRestart).size, 1);
  assert.equal((await read("read", reviewId)).review.status, "draft");
  assert.equal(report.authFailure.requests.length, 1, "reopen must not replay the rejected Pi request");
  report.totalSyntheticRequests = report.requests.length + report.authFailure.requests.length;
  assert.equal(report.totalSyntheticRequests, 4, "the explicit 401 fixture is included in the synthetic request total");
  report.records = ["completed_candidate_review_reopened_without_replay", "cancel_requested_sent_request_kept_uncertain_unknown_usage_without_candidate", "closed_sent_request_reopened_uncertain_without_replay"];
  report.requestEvidence = { explicitlyApproved: report.approvedRequests.length, actualRequests: report.requests.length,
    goals: report.requestGoals, cancelledRequestSocketClosed: report.closedResponses.includes(cancelGoal),
    cancellation: { runAfterRestart: cancellationAfterRestart.run.status, lastError: cancellationAfterRestart.run.lastError,
      requests: cancellationAfterRestart.budget.requests, usageUnknown: cancellationAfterRestart.budget.usageUnknown,
      cancelRequestedEvent: true, noCandidate: true, noReplayAfterRestart: true },
    closedRequestSocketClosed: report.closedResponses.includes(closeGoal), interruptedRunAfterRestart: interruptedAfterRestart.run.status,
    interruptedUsageUnknown: interruptedAfterRestart.budget.usageUnknown,
    authenticationRejected: { explicitlyApproved: 1, actualRequests: report.authFailure.requests.length,
      status: authAfterRestart.run.status, errorCode: authAfterRestart.run.lastError,
      usageUnknown: authAfterRestart.budget.usageUnknown, noCandidate: true, noReplayAfterRestart: true },
    totalExplicitlyApprovedTasks: report.approvedRequests.length + 1,
    totalSyntheticRequests: report.totalSyntheticRequests };
  await (await projectSection(page, "研究任务")).click();
  await showTaskList(page); await page.getByRole("button", { name: `${goal} · 候选已备齐`, exact: true }).click();
  await page.getByRole("button", { name: "进入审议", exact: true }).click();
  await page.waitForURL(url => url.pathname.endsWith(reviewId));
  assert.ok(page.url().endsWith(reviewId)); await shot("pi-review-reopened");
  report.stage = "appearance";
  await (await projectSection(page, "研究任务")).click();
  await showTaskList(page); await page.getByRole("button", { name: `${goal} · 候选已备齐`, exact: true }).click();
  for (const en of [false, true]) {
    await switchLanguage(page, en ? "en" : "zh-CN");
    for (const [theme, zh, english] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) {
      const width = theme === "high_contrast" ? 1100 : 1440;
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 1000), width);
      await openPreferences(page);
      await page.getByRole("radio", { name: en ? english : zh, exact: true }).check();
      await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
      await page.evaluate(() => document.documentElement.style.fontSize = "200%");
      const runDetails = page.locator("details").filter({ has: page.locator("summary", { hasText: /^(运行详情|Run details)$/u }) });
      if (await runDetails.count() > 0 && !(await runDetails.first().evaluate(el => el.open))) {
        await runDetails.first().locator(":scope > summary").click();
      }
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
  assert.deepEqual(report.errors, []);
  assert.equal(report.requests.length, 3);
  assert.deepEqual(report.requests, report.approvedRequests);
  assert.equal(report.totalSyntheticRequests, 4);
  assert.equal(report.authFailure.requests.length, 1);
  assert.equal(report.installation.packaged, true);
  assert.equal(report.installedRuntime.source, "installer_resources");
  report.passed = true; report.stage = "complete";
} catch (error) {
  report.failure = String(error);
  try {
    const hosts = await read("agent_hosts");
    report.probeDiagnostics = piHostProjection(hosts.find(item => item.product === "pi-cli"));
  } catch {
    report.probeDiagnostics = { product: "pi-cli", projection: "agent_hosts_read_failed" };
  }
  if (page && !page.isClosed()) {
    report.visibleFailure = await page.locator("body").innerText({ timeout: 1000 }).catch(() => "unavailable");
    if (report.visibleFailure !== "unavailable") await shot("failure").catch(() => {});
  }
  throw error;
}
finally {
  server.closeAllConnections(); await new Promise(done => server.close(done));
  if (electronProcess) {
    const owned = electronProcess;
    let deadline;
    try {
      // Playwright owns a cmd wrapper on Windows. Its close path also detaches
      // the debugger; killing only the wrapper leaves Electron alive. If this
      // run already closed the app, use the cached child handle and do not call
      // process() or close() on the released ElectronApplication again.
      if (owned.exitCode === null && owned.signalCode === null)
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
