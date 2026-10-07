import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const RECIPIENT = "https://api.openai.com";
const MATERIAL_NAME = "合成数值材料.md";
const MATERIAL_TEXT =
  "A组：2,4,6；B组：6,9,12。均为虚构观察值，未随机分配；数值差异不能证明因果关系。";
const GOAL =
  "仅计算两组观察值的算术平均数及B−A，并严格保留限制：均为虚构观察值、未随机分配、不能证明因果关系。";
const PI_VERSION = "0.99.1";
const NODE_VERSION = "24.13.0";
const REQUEST_BUDGET = 1;
const OUTPUT_TOKENS = 512;
const MAX_NETWORK_BYTES = 1_048_576;
const MAX_DURATION_MS = 60_000;
const AUTH_WAIT_MS = 30 * 60_000;
const CREDENTIAL_WAIT_MS = 180_000;
const TASK_WAIT_MS = 90_000;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const root = resolve(import.meta.dirname, "../..");
const output = await parseArguments(process.argv.slice(2));
assert.equal(process.platform, "win32", "live Pi acceptance is Windows-only");
assert.equal(process.arch, "x64", "live Pi acceptance requires Windows x64");
const projectRoot = await realpath(root);
await prepareOutput(output, projectRoot);

const project = join(output, "synthetic-project");
const profile = join(output, "electron-profile");
const home = join(output, "isolated-home");
const temporary = join(output, "isolated-temp");
const phasePath = join(output, "phase.json");
const previewPath = join(output, "preview.json");
const authorizationPath = join(output, "authorize.json");
const evidencePath = join(output, "evidence.json");
const installedExecutable = resolve(process.argv[process.argv.indexOf("--installed-executable") + 1]);
const installedResources = join(dirname(installedExecutable), "resources");
const piRuntimeRoot = join(installedResources, "native", "windows-pi");
const piEntry = join(
  piRuntimeRoot,
  "node_modules",
  "@earendil-works",
  "pi-coding-agent",
  "dist",
  "bundle",
  "cli.js",
);
const cleanEnvironment = {
  SystemRoot: process.env.SystemRoot,
  WINDIR: process.env.WINDIR,
  COMSPEC: process.env.COMSPEC,
  SystemDrive: process.env.SystemDrive,
  PATH: `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0`,
  USERPROFILE: home,
  HOME: home,
  APPDATA: join(home, "AppData", "Roaming"),
  LOCALAPPDATA: join(home, "AppData", "Local"),
  TEMP: temporary,
  TMP: temporary,
  TMPDIR: temporary,
  LANG: "C.UTF-8",
  LC_ALL: "C.UTF-8",
  TZ: "UTC",
};
for (const key of Object.keys(cleanEnvironment))
  if (cleanEnvironment[key] === undefined) delete cleanEnvironment[key];

const state = {
  stage: "validate_installation",
  model: process.argv[process.argv.indexOf("--model") + 1],
  recipient: RECIPIENT,
  output,
  credentialEntry: "manual_trusted_native_dialog_only",
  harnessReadsCredential: false,
  screenshotsCaptured: false,
  retries: 0,
  taskRequestBudget: REQUEST_BUDGET,
  outputTokenLimit: OUTPUT_TOKENS,
  networkByteLimit: MAX_NETWORK_BYTES,
  networkDurationMs: MAX_DURATION_MS,
  project: { synthetic: true, materialName: MATERIAL_NAME, materialText: MATERIAL_TEXT, goal: GOAL },
};
let app;
let page;
let runId;
let taskPreview;
let expectedPreviewDigest;
let packageProof;

function inside(parent, candidate) {
  const rel = relative(parent, candidate);
  return rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

async function parseArguments(argv) {
  const accepted = new Set(["--installed-executable", "--model", "--output"]);
  const values = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];
    assert.ok(accepted.has(name), "unexpected live acceptance argument");
    assert.ok(value && !value.startsWith("--"), `missing value for ${name}`);
    assert.ok(!values.has(name), `duplicate argument: ${name}`);
    values.set(name, value);
  }
  assert.equal(values.size, accepted.size, "all three required arguments must be supplied");
  const executable = values.get("--installed-executable");
  const model = values.get("--model");
  const outputPath = values.get("--output");
  assert.ok(isAbsolute(executable), "installed executable must be an absolute path");
  assert.equal(extname(executable).toLowerCase(), ".exe", "installed executable must be a Windows .exe");
  assert.ok(isAbsolute(outputPath), "output must be an absolute path");
  assert.match(model, /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u);
  assert.ok(!["auto", "default", "automatic"].includes(model.toLowerCase()));
  return resolve(outputPath);
}

async function assertNoReparsePath(projectRootPath, candidate) {
  assert.ok(inside(projectRootPath, candidate));
  const components = relative(projectRootPath, candidate).split(sep).filter(Boolean);
  let current = projectRootPath;
  for (const component of components) {
    current = join(current, component);
    try {
      const stat = await lstat(current);
      assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), "output path contains a reparse point");
      assert.equal(resolve(await realpath(current)), resolve(current), "output path resolves outside its literal path");
    } catch (error) {
      if (error?.code === "ENOENT") break;
      throw error;
    }
  }
}

async function prepareOutput(destination, projectRootPath) {
  const temporaryRoot = resolve(projectRootPath, ".tmp");
  assert.ok(inside(temporaryRoot, destination) && destination !== temporaryRoot,
    "output must be a non-root directory inside this project's .tmp");
  await assertNoReparsePath(projectRootPath, destination);
  await mkdir(destination, { recursive: true });
  const entries = await readdir(destination);
  assert.deepEqual(entries, [], "output directory must be empty to avoid stale authorization or evidence");
}

async function writePhase(stage, extra = {}) {
  state.stage = stage;
  await writeFile(
    phasePath,
    `${JSON.stringify({ schemaVersion: "1.0.0", stage, model: state.model, recipient: RECIPIENT, ...extra }, null, 2)}\n`,
    { flag: "w" },
  );
  console.log(JSON.stringify({ stage, phaseFile: phasePath }));
}

async function verifyInstalledPackage() {
  const executableStat = await lstat(installedExecutable);
  assert.ok(executableStat.isFile() && !executableStat.isSymbolicLink());
  assert.equal(resolve(await realpath(installedExecutable)), installedExecutable);
  const asarPath = join(installedResources, "app.asar");
  const asarStat = await lstat(asarPath);
  assert.ok(asarStat.isFile() && !asarStat.isSymbolicLink());
  const desktopRequire = createRequire(join(root, "apps/desktop/package.json"));
  const builderRequire = createRequire(desktopRequire.resolve("electron-builder"));
  const appBuilderRequire = createRequire(builderRequire.resolve("app-builder-lib"));
  const asar = appBuilderRequire("@electron/asar");
  const identity = JSON.parse(asar.extractFile(asarPath, "dist/identity.json").toString("utf8"));
  const binding = identity.windowsPiRuntime;
  assert.ok(binding, "installed app identity must bind a bundled Windows Pi runtime");
  assert.equal(binding.root, "native/windows-pi");
  assert.equal(binding.manifest, "runtime-manifest.json");
  assert.equal(binding.piVersion, PI_VERSION);
  assert.equal(binding.nodeVersion, NODE_VERSION);
  const manifestBytes = await readFile(join(piRuntimeRoot, "runtime-manifest.json"));
  assert.equal(sha256(manifestBytes), binding.manifestSha256);
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  assert.equal(manifest.schemaVersion, "1.0.0");
  assert.equal(manifest.piVersion, PI_VERSION);
  assert.equal(manifest.nodeVersion, NODE_VERSION);
  assert.equal(manifest.piSourceCommit, binding.piSourceCommit);
  assert.equal(manifest.identitySha256, binding.identitySha256);
  assert.equal(manifest.dependencyLockSha256, binding.dependencyLockSha256);
  const nodeBytes = await readFile(join(piRuntimeRoot, "node.exe"));
  const identityBytes = await readFile(join(piRuntimeRoot, "runtime-identity.json"));
  const lockBytes = await readFile(join(piRuntimeRoot, "package-lock.json"));
  const entryBytes = await readFile(piEntry);
  assert.equal(sha256(nodeBytes), binding.nodeSha256);
  assert.equal(sha256(identityBytes), binding.identitySha256);
  assert.equal(sha256(lockBytes), binding.dependencyLockSha256);
  const entries = new Map(manifest.files.map((file) => [file.path, file]));
  for (const [path, bytes] of [
    ["node.exe", nodeBytes],
    ["runtime-identity.json", identityBytes],
    ["package-lock.json", lockBytes],
    ["node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js", entryBytes],
  ]) {
    const record = entries.get(path);
    assert.ok(record, `installed runtime manifest omits ${path}`);
    assert.equal(record.size, bytes.length);
    assert.equal(record.sha256, sha256(bytes));
  }
  packageProof = {
    applicationVersion: identity.version,
    sourceCommit: identity.sourceCommit,
    installedExecutable,
    piVersion: manifest.piVersion,
    nodeVersion: manifest.nodeVersion,
    piSourceCommit: manifest.piSourceCommit,
    runtimeManifestSha256: sha256(manifestBytes),
    runtimeIdentitySha256: sha256(identityBytes),
    nodeSha256: sha256(nodeBytes),
    piEntrySha256: sha256(entryBytes),
    manifestFileCount: manifest.files.length,
  };
}

async function read(action, input) {
  assert.ok([
    "agent_list",
    "agent_read",
    "agent_preview",
    "agent_hosts",
    "agent_candidate",
    "materials",
    "read",
  ].includes(action), "only public read projections are allowed through this helper");
  return page.evaluate(async ({ action, input }) => {
    const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const result = await window.sestinaDesktop.commands[action]({
      action,
      projectId: session.projectId,
      sessionGeneration: session.sessionGeneration,
      ...(action === "read" ? { reviewId: input } : input !== undefined ? { input } : {}),
    });
    if (!result.ok) throw Error(result.error?.code ?? "public_read_failed");
    return result.value;
  }, { action, input });
}

async function trusted(trigger, required, beforeConfirm) {
  const pending = app.waitForEvent("window");
  await trigger();
  const modal = await pending;
  await modal.waitForURL(/trusted-preview\.html$/u);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  const text = await modal.locator("pre").textContent();
  for (const value of required) assert.ok(text?.includes(value), `trusted preview omitted ${value}`);
  if (beforeConfirm) await beforeConfirm(text ?? "");
  await modal.locator("#confirm").click({ timeout: 10_000 });
  await expect.poll(() => modal.isClosed(), { timeout: 10_000 }).toBe(true);
}

async function launch() {
  const options = {
    chromiumSandbox: true,
    executablePath: installedExecutable,
    args: [`--user-data-dir=${profile}`, "--force-device-scale-factor=1"],
    env: cleanEnvironment,
    cwd: output,
    timeout: 30_000,
  };
  app = await _electron.launch(options);
  page = await app.firstWindow();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", () => { state.rendererErrorCount = (state.rendererErrorCount ?? 0) + 1; });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  assert.ok(page.url().startsWith("sestina://app/"));
  const runtime = await app.evaluate(({ app: electronApp, process: nodeProcess }) => ({
    packaged: electronApp.isPackaged,
    resourcesPath: nodeProcess.resourcesPath,
    version: electronApp.getVersion(),
  }));
  assert.equal(runtime.packaged, true);
  assert.equal(resolve(runtime.resourcesPath), resolve(installedResources));
  assert.equal(runtime.version, packageProof.applicationVersion);
  state.installation = { packaged: runtime.packaged, version: runtime.version, resourcesPath: runtime.resourcesPath };
}

async function pickSyntheticProject() {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
}

async function makeSyntheticProject() {
  await mkdir(project);
  await mkdir(profile);
  await mkdir(home);
  await mkdir(temporary);
  await pickSyntheticProject();
  await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("Pi 真实模型合成数值验收");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "材料与来源", exact: true })).toBeVisible();
}

async function addSyntheticMaterial() {
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill(MATERIAL_NAME);
  await page.getByLabel("内容", { exact: true }).fill(MATERIAL_TEXT);
  await page.getByRole("button", { name: "保存候选", exact: true }).click();
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await trusted(
    () => page.getByRole("button", { name: "确认并保存", exact: true }).click(),
    [MATERIAL_NAME, MATERIAL_TEXT],
  );
}

async function discoverAndConfigureHost() {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await page.getByText("外部助手接入与能力", { exact: true }).click();
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
  const hosts = await read("agent_hosts");
  const pi = hosts.find((host) => host.product === "pi-cli");
  assert.ok(pi, "installed Pi must be discoverable from Sestina");
  assert.equal(pi.version, PI_VERSION);
  assert.equal(pi.installation, "found");
  assert.equal(resolve(pi.executable), resolve(piEntry), "Sestina must select its packaged Pi entry");
  state.host = {
    product: pi.product,
    version: pi.version,
    installation: pi.installation,
    executable: pi.executable,
  };

  const card = page.getByRole("region", { name: "Pi CLI", exact: true });
  await trusted(
    () => card.getByRole("button", { name: "探测可用协议（不调用模型）", exact: true }).click(),
    ["pi-cli", JSON.stringify(piEntry).slice(1, -1), "不发送模型任务"],
  );
  await expect(card).toContainText("运行时可用，认证未配置", { timeout: 60_000 });

  await card.getByText("本次会话的网络与 API 凭证", { exact: true }).click();
  await card.getByLabel("允许一个明确接收方（或本地合成服务）", { exact: true }).check();
  await card.getByLabel("接收方来源（不含路径）", { exact: true }).fill(RECIPIENT);
  await card.getByLabel("请求模型标识（实际模型未经核验）", { exact: true }).fill(state.model);
  await card.getByLabel("最多双向字节数（1–16777216）", { exact: true }).fill(String(MAX_NETWORK_BYTES));
  await card.getByLabel("最长连接窗口（毫秒，1–300000）", { exact: true }).fill(String(MAX_DURATION_MS));
  await card.getByLabel("在独立原生窗口输入自己的 API 密钥（当前联网配方必需）", { exact: true }).check();
  assert.equal(await card.getByLabel("单次请求（无重试）", { exact: true }).inputValue(), "1");
  assert.equal(await card.getByLabel("接收方来源（不含路径）", { exact: true }).inputValue(), RECIPIENT);
  assert.equal(await card.getByLabel("请求模型标识（实际模型未经核验）", { exact: true }).inputValue(), state.model);

  await writePhase("awaiting_native_api_key", {
    accountMethod: "OpenAI API key entered manually in Sestina trusted native dialog",
    nextAction: "User enters the key directly in the OS dialog; the harness does not inspect or capture that dialog.",
  });
  await trusted(
    () => card.getByRole("button", { name: "原生确认后使用此会话配置", exact: true }).click(),
    [RECIPIENT, state.model, String(MAX_NETWORK_BYTES), String(MAX_DURATION_MS)],
  );
  await expect(card).toContainText("原生输入的凭证可用", { timeout: CREDENTIAL_WAIT_MS });
  await expect(card).toContainText("已配置，仅本次项目会话有效");
  state.configuration = {
    recipient: RECIPIENT,
    model: state.model,
    maxConnections: 1,
    maxBytes: MAX_NETWORK_BYTES,
    maxDurationMs: MAX_DURATION_MS,
    credentialConfigured: true,
    credentialValueRead: false,
  };
  await card.getByRole("button", { name: "选为任务执行 Host（需单独授权与能力核验）", exact: true }).click();
}

async function createPreview() {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const goalInput = page.getByLabel("待核查论断或任务目标", { exact: true });
  if (!(await goalInput.isVisible()))
    await page.getByText("建立新的研究任务或调整材料选择", { exact: true }).click();
  await goalInput.fill(GOAL);
  const form = page.getByRole("group", { name: "建立任务", exact: true });
  await form.getByLabel(`${MATERIAL_NAME} · 当前版本`, { exact: true }).check();
  await form.getByLabel("模型请求总次数", { exact: true }).fill(String(REQUEST_BUDGET));
  await form.getByLabel("工具调用总次数", { exact: true }).fill("1");
  await form.getByLabel("每次输出 token 上限", { exact: true }).fill(String(OUTPUT_TOKENS));
  await form.getByLabel("候选总字节上限", { exact: true }).fill("16384");
  await form.getByLabel("有效时长（小时）", { exact: true }).fill("0.1");
  await form.getByRole("button", { name: "保存任务草稿", exact: true }).click();
  await expect.poll(async () => (await read("agent_list")).some((run) => run.goal === GOAL), { timeout: 15_000 }).toBe(true);
  const run = (await read("agent_list")).find((item) => item.goal === GOAL);
  assert.ok(run);
  runId = run.id;
  assert.equal(run.scope.budget.requests, REQUEST_BUDGET);
  assert.equal(run.scope.budget.outputTokens, OUTPUT_TOKENS);
  assert.equal(run.scope.budget.tools, 1);
  assert.equal(run.scope.budget.concurrency, 1);
  assert.equal(run.scope.host?.product, "pi-cli");
  assert.equal(run.scope.host?.execution?.requestedModel, state.model);
  assert.deepEqual(run.scope.host?.execution?.network, {
    origin: RECIPIENT,
    maxConnections: 1,
    maxBytes: MAX_NETWORK_BYTES,
    maxDurationMs: MAX_DURATION_MS,
  });
  const preview = await read("agent_preview", { runId });
  const outbound = preview.outboundRequest;
  assert.equal(outbound.synthetic, false);
  assert.equal(outbound.kind, "windows_pi_pipe");
  assert.equal(outbound.method, "POST");
  assert.equal(outbound.url, `${RECIPIENT}/v1/chat/completions`);
  assert.equal(outbound.retry, false);
  assert.equal(outbound.requests, 1);
  assert.equal(outbound.body.model, state.model);
  assert.equal(outbound.body.max_tokens, OUTPUT_TOKENS);
  assert.equal(outbound.body.stream, true);
  assert.equal(outbound.body.messages.length, 1);
  const prompt = JSON.parse(outbound.body.messages[0].content);
  assert.equal(prompt.goal, GOAL);
  assert.ok(JSON.stringify(prompt.fragments).includes(MATERIAL_TEXT));
  const outboundJson = JSON.stringify(outbound.body);
  const outboundSha256 = sha256(outboundJson);
  const binding = {
    schemaVersion: "1.0.0",
    recipient: RECIPIENT,
    model: state.model,
    outboundJson,
    outboundSha256,
    taskScope: {
      goal: GOAL,
      material: { name: MATERIAL_NAME, content: MATERIAL_TEXT },
      budget: {
        requests: REQUEST_BUDGET,
        tools: 1,
        outputTokens: OUTPUT_TOKENS,
        candidateBytes: 16_384,
        concurrency: 1,
      },
      validHours: 0.1,
    },
    actualRequestUpperBound: REQUEST_BUDGET,
    outputTokenLimit: OUTPUT_TOKENS,
    connectionWindowMs: MAX_DURATION_MS,
    maxCombinedBytes: MAX_NETWORK_BYTES,
    automaticRetries: false,
    providerSpendCap: "not_enforced_or_known",
  };
  expectedPreviewDigest = sha256(JSON.stringify(binding));
  taskPreview = {
    ...binding,
    previewSha256: expectedPreviewDigest,
    outboundBody: outbound.body,
    runId,
    runRevision: run.revision,
  };
  await writeFile(previewPath, `${JSON.stringify(taskPreview, null, 2)}\n`, { flag: "wx" });
  state.preview = {
    previewFile: previewPath,
    previewSha256: expectedPreviewDigest,
    outboundSha256,
    runId,
    model: state.model,
    recipient: RECIPIENT,
  };
  await writePhase("awaiting_explicit_model_authorization", {
    previewSha256: expectedPreviewDigest,
    model: state.model,
    recipient: RECIPIENT,
    requiredAuthorizationFile: authorizationPath,
    authorizationFormat: { previewSha256: expectedPreviewDigest, model: state.model },
  });
}

async function waitForAuthorization() {
  const deadline = Date.now() + AUTH_WAIT_MS;
  while (Date.now() < deadline) {
    try {
      const bytes = await readFile(authorizationPath);
      const grant = JSON.parse(bytes.toString("utf8"));
      assert.deepEqual(Object.keys(grant).sort(), ["model", "previewSha256"]);
      assert.equal(grant.previewSha256, expectedPreviewDigest);
      assert.equal(grant.model, state.model);
      state.authorization = {
        matchedPreview: true,
        previewSha256: grant.previewSha256,
        model: grant.model,
        fileSha256: sha256(bytes),
      };
      return;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    await delay(500);
  }
  throw Error("authorization_not_received");
}

function projectedRun(detail) {
  const records = [...(detail.records ?? []), ...(detail.highlights ?? [])];
  const candidates = records
    .filter((record) => record.kind === "candidate")
    .map((record) => ({
      id: record.id,
      agentId: record.agentId ?? null,
      goalRevision: record.goalRevision,
      status: typeof record.payload?.status === "string" ? record.payload.status : null,
      name: typeof record.payload?.name === "string" ? record.payload.name : null,
    }));
  const uniqueCandidates = [...new Map(candidates.map((candidate) => [candidate.id, candidate])).values()];
  return {
    run: {
      id: detail.run.id,
      status: detail.run.status,
      revision: detail.run.revision,
      goalRevision: detail.run.goalRevision,
      goal: detail.run.goal,
      lastError: typeof detail.run.lastError === "string" && /^[a-z0-9_]{1,100}$/u.test(detail.run.lastError)
        ? detail.run.lastError
        : null,
      budget: detail.run.scope.budget,
      host: detail.run.scope.host ? {
        product: detail.run.scope.host.product,
        version: detail.run.scope.host.version,
        execution: detail.run.scope.host.execution ? {
          requestedModel: detail.run.scope.host.execution.requestedModel,
          boundary: detail.run.scope.host.execution.boundary,
          network: detail.run.scope.host.execution.network,
        } : null,
      } : null,
    },
    accounting: {
      requests: detail.budget.requests,
      unknownRequests: detail.budget.unknownRequests,
      usageUnknown: detail.budget.usageUnknown,
      knownTokens: detail.budget.knownTokens,
      cost: detail.budget.cost,
    },
    candidates: uniqueCandidates,
  };
}

async function pollTerminalRun() {
  const deadline = Date.now() + TASK_WAIT_MS;
  let detail;
  while (Date.now() < deadline) {
    detail = await read("agent_read", { runId });
    if (["completed", "failed", "uncertain", "cancelled", "awaiting_user"].includes(detail.run.status))
      return detail;
    await delay(1_000);
  }
  state.watchdog = "task_state_did_not_reach_terminal_before_local_watchdog";
  return detail ?? await read("agent_read", { runId });
}

async function captureReviewAndRestart(detail) {
  const projected = projectedRun(detail);
  state.firstRun = projected;
  assert.equal(detail.run.status, "completed");
  assert.equal(detail.budget.requests, 1, "the installed broker ledger must record exactly one request");
  assert.equal(projected.candidates.length, 1, "one model task must produce one unique candidate");
  const candidate = projected.candidates[0];
  const candidateResult = await read("agent_candidate", {
    runId,
    candidateId: candidate.id,
    offset: 0,
    limit: 6000,
  });
  state.candidateProjection = {
    id: candidate.id,
    name: candidate.name,
    text: candidateResult.text,
    textSha256: sha256(candidateResult.text),
    offset: candidateResult.offset,
    totalCharacters: candidateResult.totalCharacters,
    nextOffset: candidateResult.nextOffset,
  };
  await page.getByRole("button", { name: "进入审议", exact: true }).click();
  await page.waitForURL(/\/project\/reviews\/[^/]+$/u);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const review = (await read("read", reviewId)).review;
  assert.equal(review.status, "draft");
  assert.ok(!review.terminalOutcome);
  state.review = { id: reviewId, status: review.status, terminalOutcome: review.terminalOutcome ?? null };

  await app.close();
  app = undefined;
  await launch();
  await pickSyntheticProject();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible();
  const after = await read("agent_read", { runId });
  const reopenedReview = (await read("read", reviewId)).review;
  const afterProjection = projectedRun(after);
  assert.equal(after.run.status, "completed");
  assert.equal(after.budget.requests, 1);
  assert.equal(afterProjection.candidates.length, 1);
  assert.equal(afterProjection.candidates[0].id, candidate.id);
  assert.equal(reopenedReview.status, "draft");
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await page.getByRole("button", { name: `${GOAL} · 候选已备齐`, exact: true }).click();
  await page.getByRole("button", { name: "进入审议", exact: true }).click();
  await page.waitForURL((url) => url.pathname.endsWith(reviewId));
  assert.ok(page.url().endsWith(reviewId));
  state.afterRestart = {
    run: afterProjection.run,
    accounting: afterProjection.accounting,
    candidates: afterProjection.candidates,
    review: { id: reviewId, status: reopenedReview.status },
    requestCountUnchanged: after.budget.requests === detail.budget.requests,
    candidateCountUnchanged: afterProjection.candidates.length === projected.candidates.length,
  };
}

function safeFailureCode(error) {
  const code = error?.code ?? error?.message;
  if (typeof code === "string" && /^[a-z0-9_]{1,100}$/u.test(code)) return code;
  const message = String(error?.message ?? "").toLowerCase();
  if (message.includes("timeout")) return "local_ui_or_task_timeout";
  if (message.includes("assertion")) return "acceptance_assertion_failed";
  return "acceptance_failed";
}

async function closeApp() {
  if (!app) return;
  try {
    const owned = app.process();
    await app.close();
    state.electronExited = owned.exitCode !== null || owned.signalCode !== null;
    app = undefined;
  } catch {
    state.cleanup = "electron_close_unconfirmed";
    throw Error("electron_close_unconfirmed");
  }
}

try {
  await verifyInstalledPackage();
  state.package = packageProof;
  await mkdir(project);
  await mkdir(profile);
  await mkdir(home);
  await mkdir(temporary);
  await launch();
  await pickSyntheticProject();
  await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("Pi 真实模型合成数值验收");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "材料与来源", exact: true })).toBeVisible();
  await addSyntheticMaterial();
  await discoverAndConfigureHost();
  await createPreview();
  await waitForAuthorization();

  const currentPreview = await read("agent_preview", { runId });
  const currentBodyJson = JSON.stringify(currentPreview.outboundRequest.body);
  assert.equal(sha256(currentBodyJson), taskPreview.outboundSha256, "preview changed after authorization");
  const approve = () => page.getByRole("button", { name: "批准任务范围", exact: true }).click();
  await trusted(
    approve,
    ["完整外发请求", "windows_lpac_brokered_v1", GOAL, RECIPIENT, state.model],
    async (text) => {
      assert.ok(text.includes(JSON.stringify(currentPreview.outboundRequest, null, 2)),
        "trusted task approval must show the exact preview that was authorized");
      await writePhase("task_scope_trusted_approval", {
        previewSha256: expectedPreviewDigest,
        model: state.model,
        taskRequestBudget: REQUEST_BUDGET,
        outputTokenLimit: OUTPUT_TOKENS,
      });
    },
  );
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await writePhase("real_model_task_running", {
    previewSha256: expectedPreviewDigest,
    model: state.model,
    maximumRequests: REQUEST_BUDGET,
    maximumOutputTokens: OUTPUT_TOKENS,
    maximumConnectionWindowMs: MAX_DURATION_MS,
    automaticRetries: false,
  });
  const detail = await pollTerminalRun();
  state.firstRun = projectedRun(detail);
  if (detail.run.status !== "completed") {
    state.result = detail.run.status === "uncertain" ? "failed_unknown_outcome_no_retry" : "failed_no_retry";
    await writePhase(state.result, {
      runStatus: detail.run.status,
      ledgerRequests: detail.budget.requests,
      unknownRequests: detail.budget.unknownRequests,
    });
    throw Error("real_model_task_not_completed");
  }
  await captureReviewAndRestart(detail);
  state.result = "completed_candidate_review_reopened_once_without_replay";
  state.passed = true;
  await writePhase("complete", {
    previewSha256: expectedPreviewDigest,
    requestCount: state.afterRestart.accounting.requests,
    candidateCount: state.afterRestart.candidates.length,
    reviewStatus: state.afterRestart.review.status,
  });
} catch (error) {
  state.passed = false;
  state.result ??= "acceptance_failed_before_complete";
  state.failureCode = safeFailureCode(error);
  if (runId && app && page && !page.isClosed()) {
    try {
      const detail = await read("agent_read", { runId });
      state.firstRun ??= projectedRun(detail);
      if (["failed", "uncertain", "cancelled", "completed"].includes(detail.run.status))
        state.result = detail.run.status === "uncertain" ? "failed_unknown_outcome_no_retry" :
          detail.run.status === "completed" ? "completed_but_acceptance_incomplete_no_retry" : "failed_no_retry";
    } catch {
      state.finalRead = "unavailable";
    }
  }
  try { await writePhase(state.result, { failureCode: state.failureCode }); } catch { /* Preserve the original failure evidence. */ }
  process.exitCode = 1;
} finally {
  try { await closeApp(); } catch { process.exitCode = 1; }
  if (packageProof) state.package = packageProof;
  state.completedAt = new Date().toISOString();
  await writeFile(evidencePath, `${JSON.stringify(state, null, 2)}\n`, { flag: "wx" });
  console.log(JSON.stringify({
    passed: state.passed === true,
    result: state.result,
    stage: state.stage,
    output,
    evidenceFile: evidencePath,
    failureCode: state.failureCode,
  }));
}
