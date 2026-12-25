import { projectSection, ensureTaskWorkflow, openHostPanel, showTaskList, ensureMaterialMode, openPreferences, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, writeFile, cp, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { execFileSync } from "node:child_process";

// Run from the repository after `node scripts/build-desktop.mjs`:
//   DISPLAY=:0 node tests/agent-cycle/electron-analysis-isolation.mjs
// Or use `xvfb-run -a node ...` where no native display is available.
// Requires Linux x64, Electron's real Chromium sandbox, /usr/bin/{bwrap,
// unshare,python3}, and working user/mount/network namespaces + seccomp.
// Missing isolation is a FAILURE, never a skip or a trusted_statistics fallback.
// No provider server, credentials, account copying, model call, or direct DB seed.
// Only native picker responses are supplied; trusted decisions use real UI clicks.
const root = resolve(import.meta.dirname, "../.."),
  out = join(root, ".tmp/agent-cycle");
const representative = process.argv.includes("--representative"),
  previousSchema33Project = process.env.SESTINA_TEST_PREVIOUS_SCHEMA33_PROJECT
    ? resolve(process.env.SESTINA_TEST_PREVIOUS_SCHEMA33_PROJECT)
    : undefined;
if (representative && !previousSchema33Project)
  throw Error("representative_mode_requires_previous_schema33_project");
await mkdir(out, { recursive: true });
const area = await mkdtemp(join(out, "analysis-isolation-ui-")),
  project = join(area, "synthetic-project"),
  profile = join(area, "profile"),
  home = join(area, "home"),
  // Chromium appends scoped_dir.../SingletonSocket; keep AF_UNIX paths short.
  temporary = await mkdtemp(join(root, ".tmp/ai-"));
for (const path of [project, profile, home, temporary])
  await mkdir(path, { recursive: true });

const report = {
  passed: false,
  startedAt: new Date().toISOString(),
  stage: "prerequisites",
  area,
  project,
  profile,
  temporary,
  platform: `${process.platform}/${process.arch}`,
  node: process.version,
  records: [],
  screenshots: [],
  runs: [],
  trustedWindows: [],
  rendererErrors: [],
  rendererNetworkRequests: [],
  evidence: "actual_built_electron_synthetic_only",
  semanticQuality: "not_evaluated",
  providerRequests: null,
  providerEvidence: "not_yet_verified",
  fixtureRetention: "Fresh synthetic files retained here for inspection",
};
let app,
  page,
  child,
  stderr = "",
  deadline;
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
report.verificationScriptSha256 = sha256(await readFile(import.meta.filename));
report.installedExecutable = process.env.SESTINA_TEST_INSTALLED_EXECUTABLE
  ? resolve(process.env.SESTINA_TEST_INSTALLED_EXECUTABLE) : null;
const nativeBackend = process.platform === "win32" ? "sestina-windows-lpac/1.0.0" : "sestina-linux-single-process/1.0.0";
const bounded = async (work, milliseconds, label) => {
  let timer;
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error(`${label}_timeout`)),
          milliseconds,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};
const writeReport = () =>
  Promise.all([
    writeFile(
      join(area, "report.json"),
      JSON.stringify(report, null, 2) + "\n",
    ),
    writeFile(
      join(out, "electron-analysis-isolation.json"),
      JSON.stringify(report, null, 2) + "\n",
    ),
  ]);

// This helper is observation-only. Mutations under test must originate from UI.
const reads = new Set([
  "materials",
  "material_source",
  "agent_list",
  "agent_read",
  "agent_candidate",
  "agent_preview",
  "workflow_read",
  "read",
  "agent_hosts",
]);
const command = async (action, body = {}) => {
  assert.ok(reads.has(action), `No test-authority mutation through ${action}`);
  return page.evaluate(
    async ({ action, body }) => {
      const status = await window.sestinaDesktop.methods.kernelStatus();
      if (!status.ok) throw Error(JSON.stringify(status.error));
      const result = await window.sestinaDesktop.commands[action]({
        action,
        projectId: status.value.projectId,
        sessionGeneration: status.value.sessionGeneration,
        ...body,
      });
      if (!result.ok) throw Error(JSON.stringify(result.error));
      return result.value;
    },
    { action, body },
  );
};
const providerIsAbsent = async () => {
  for (const second of [false, true]) {
    const result = await page.evaluate(
      (second) => window.sestinaDesktop.methods.providerStatus({ second }),
      second,
    );
    assert.equal(result.ok, true);
    assert.equal(result.value.mode, "offline_ledger");
    assert.equal(result.value.secretConfigured, false);
    assert.equal(result.value.config, undefined);
  }
};
const shot = async (name, target = page) => {
  // Background parent windows can suspend animation frames while a modal is open.
  await Promise.race([
    target.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    ),
    delay(500),
  ]);
  const png = await bounded(
    app.evaluate(async ({ BrowserWindow }, url) => {
      const window = BrowserWindow.getAllWindows().find(
        (item) => item.webContents.getURL() === url,
      );
      if (!window) throw Error("capture_window_missing");
      const image = await window.capturePage(undefined, {
        stayAwake: true,
        stayHidden: false,
      });
      if (image.isEmpty()) throw Error("capture_empty");
      return image.toPNG().toString("base64");
    }, target.url()),
    5000,
    "native_capture",
  );
  const path = join(area, `${name}.png`);
  const bytes = Buffer.from(png, "base64");
  assert.ok(
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    "real PNG capture",
  );
  await writeFile(path, bytes);
  report.screenshots.push({
    name,
    path,
    bytes: bytes.length,
    sha256: sha256(bytes),
  });
};
const securityOf = (target) =>
  app.evaluate(({ app, BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find(
      (item) => item.webContents.getURL() === url,
    );
    const preferences = window.webContents.getLastWebPreferences();
    return {
      nodeIntegration: preferences.nodeIntegration,
      contextIsolation: preferences.contextIsolation,
      sandbox: preferences.sandbox,
      webSecurity: preferences.webSecurity,
      noSandboxSwitch: app.commandLine.hasSwitch("no-sandbox"),
      disableSetuidSandboxSwitch: app.commandLine.hasSwitch(
        "disable-setuid-sandbox",
      ),
      modal: window.isModal(),
    };
  }, target.url());
const assertSecurity = async (target, modal) => {
  const security = await securityOf(target);
  assert.deepEqual(security, {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    noSandboxSwitch: false,
    disableSetuidSandboxSwitch: false,
    modal,
  });
  assert.equal(await target.evaluate(() => typeof window.require), "undefined");
  if (modal)
    assert.equal(
      await target.evaluate(() => typeof window.sestinaDesktop),
      "undefined",
    );
  return security;
};
const trusted = async (trigger, expected, name, { cancel = false } = {}) => {
  const [modal] = await Promise.all([
    app.waitForEvent("window", { timeout: 15000 }),
    trigger(),
  ]);
  await modal.waitForURL(/trusted-preview\.html$/);
  for (const text of expected)
    await expect(modal.locator("pre")).toContainText(text);
  const security = await assertSecurity(modal, true);
  await expect(modal.locator("#confirm")).toBeEnabled();
  await shot(name, modal);
  const selector = cancel ? "#cancel" : "#confirm";
  const marker = `synthetic-native-trusted-click:${name}:${selector}`;
  let modalCrashed = false;
  modal.once("crash", () => {
    modalCrashed = true;
  });
  // Observe the native input event before the real handler replies. Do not
  // replace the handler, invoke IPC, synthesize a click, or delay its decision.
  await modal.evaluate(
    ({ selector, marker }) => {
      document.querySelector(selector).addEventListener(
        "click",
        (event) => {
          if (event.isTrusted) console.info(marker);
        },
        { capture: true, once: true },
      );
    },
    { selector, marker },
  );
  const [closed, clicked, action] = await Promise.allSettled([
    modal.waitForEvent("close", { timeout: 15000 }),
    modal.waitForEvent("console", {
      predicate: (message) => message.text() === marker,
      timeout: 15000,
    }),
    modal.locator(selector).click(),
  ]);
  if (closed.status === "rejected") throw closed.reason;
  if (clicked.status === "rejected") throw clicked.reason;
  assert.equal(modalCrashed, false, "trusted renderer must not crash");
  assert.equal(modal.isClosed(), true);
  if (action.status === "rejected") {
    // Main synchronously destroys the modal after the trusted reply. Only this
    // specific post-click transport race is allowed, never a timeout or crash.
    assert.match(
      String(action.reason),
      /^Error: locator\.click: Target page, context or browser has been closed\b/,
    );
  }
  assert.equal(
    page.isClosed(),
    false,
    "research window survives the modal decision",
  );
  assert.equal(child.exitCode, null, "Electron must still be running");
  assert.equal(child.signalCode, null);
  assert.equal(
    await bounded(
      page.evaluate(() => Boolean(window.sestinaDesktop)),
      3000,
      "parent_after_trusted_click",
    ),
    true,
  );
  await expect
    .poll(async () => {
      try {
        await command("agent_list");
        return true;
      } catch (error) {
        if (String(error).includes("confirmation_in_progress")) return false;
        throw error;
      }
    }, {timeout:30000})
    .toBe(true);
  report.trustedWindows.push({
    name,
    decision: cancel ? "cancel" : "confirm",
    security,
    clickTransport:
      action.status === "fulfilled"
        ? "completed"
        : "modal_closed_after_observed_trusted_click",
  });
};
const chooseFile = async (path, button) => {
  // This substitutes only OS picker selection, never trusted confirmation.
  await app.evaluate(({ dialog }, path) => {
    globalThis.__analysisIsolationPicker = null;
    dialog.showOpenDialog = async (...args) => {
      const options = args.at(-1);
      globalThis.__analysisIsolationPicker = {
        properties: options.properties,
        filters: options.filters ?? [],
      };
      return { canceled: false, filePaths: [path] };
    };
  }, path);
  await page.getByRole("button", { name: button, exact: true }).click();
  await expect
    .poll(() =>
      app.evaluate(() => globalThis.__analysisIsolationPicker !== null),
    )
    .toBe(true);
  if (button === "选择本地文件") {
    const picker = await app.evaluate(
      () => globalThis.__analysisIsolationPicker,
    );
    assert.ok(picker.properties.includes("openFile"));
    assert.ok(
      picker.filters.some((filter) =>
        filter.extensions.includes(extname(path).slice(1)),
      ),
      `The real native file picker must offer ${extname(path)}; selection injection must not bypass its filters`,
    );
  }
};
const selectProject = (path=project) => chooseFile(path, "选择文件夹");
const adoptFile = async (fixture) => {
  report.stage = `adopt_${fixture.format}`;
  const path = join(area, fixture.name);
  await writeFile(path, fixture.text);
  await (await projectSection(page, "材料与来源")).click();
  await ensureMaterialMode(page, "file");
  await chooseFile(path, "选择本地文件");
  const candidate = page
    .getByRole("listitem")
    .filter({ hasText: fixture.name });
  await expect(candidate).toHaveCount(1);
  await candidate
    .getByRole("button", { name: "准备采纳审议", exact: true })
    .click();
  await trusted(
    () => page.getByRole("button", { name: "确认并保存", exact: true }).click(),
    [fixture.name, "subject"],
    `${fixture.format}-material-approval`,
  );
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
  const artifact = (await command("materials")).artifacts.find(
    (item) => item.title === fixture.name,
  );
  assert.ok(artifact?.activeRevisionId);
  const source = await command("material_source", {
    input: { artifactId: artifact.id, revisionId: artifact.activeRevisionId },
  });
  assert.equal(source.material.parser, fixture.parser);
  assert.equal(
    await readFile(path, "utf8"),
    fixture.text,
    "native input original remains unchanged",
  );
  assert.equal(source.material.original.digest, sha256(fixture.text));
  report.records.push(
    `${fixture.format}_native_file_real_parser_trusted_adoption`,
  );
  return { artifact, source, path };
};
const inspectRun = async (runId) => {
  const records = new Map();
  let before, latest;
  for (let index = 0; index < 20; index++) {
    const detail = await command("agent_read", {
      input: { runId, ...(before === undefined ? {} : { before }) },
    });
    latest ??= detail;
    // The persistent primary key is (run_id, kind, record_id). A reservation
    // deliberately shares its attempt's id; id-only deduplication erases proof.
    for (const record of [...detail.records, ...(detail.highlights ?? [])])
      records.set(`${record.kind}:${record.id}`, record);
    if (detail.olderBefore === null)
      return { ...latest, records: [...records.values()] };
    assert.notEqual(detail.olderBefore, before, "ledger pagination advances");
    before = detail.olderBefore;
  }
  throw Error("unexpected_ledger_page_limit");
};
const candidateText = async (runId, candidate) => {
  let text = "",
    offset = 0;
  for (let index = 0; index < 64; index++) {
    const chunk = await command("agent_candidate", {
      input: { runId, candidateId: candidate.id, offset, limit: 6000 },
    });
    assert.equal(chunk.offset, offset);
    text += chunk.text;
    if (chunk.nextOffset === null) {
      assert.equal(text.length, chunk.totalCharacters);
      assert.equal(sha256(text), candidate.payload.digest);
      return text;
    }
    assert.ok(chunk.nextOffset > offset);
    offset = chunk.nextOffset;
  }
  throw Error("unexpected_candidate_page_limit");
};
const ledgerProof = (detail) => {
  const providerAttempts = detail.records.filter(
    (record) => record.kind === "attempt" && record.payload.type === "provider",
  );
  assert.equal(
    detail.budget.requests,
    0,
    "analysis must never consume a model request",
  );
  assert.equal(
    providerAttempts.length,
    0,
    "no model attempt, including failed or unknown attempts",
  );
  const attempts = detail.records.filter((record) => record.kind === "attempt");
  assert.ok(attempts.length > 0);
  assert.ok(attempts.every((record) => record.payload.type === "tool"));
  assert.ok(
    attempts.every((record) => record.payload.state === "settled"),
    "all local attempts settled",
  );
  const jobs = attempts.filter(
    (record) =>
      record.payload.requestId === `analysis:g${detail.run.goalRevision}`,
  );
  assert.equal(
    jobs.length,
    1,
    "exactly one settled analysis job for this approved goal",
  );
  const reservations = detail.records.filter(
    (record) => record.kind === "reservation",
  );
  assert.equal(reservations.length, attempts.length);
  for (const attempt of attempts) {
    const matching = reservations.filter(
      (record) => record.payload.attemptId === attempt.id,
    );
    assert.equal(
      matching.length,
      1,
      "every observed attempt retains its own resource reservation",
    );
    assert.equal(matching[0].payload.state, "consumed");
    assert.equal(
      matching[0].payload.requests,
      0,
      "local analysis reserves no model request",
    );
  }
  return {
    runRevision: detail.run.revision,
    runEpoch: detail.run.runEpoch,
    grantRevision: detail.run.grantRevision,
    attemptIds: attempts.map((record) => record.id).sort(),
    analysisAttemptId: jobs[0].id,
    reservationIds: reservations.map((record) => record.id).sort(),
    candidateDigests: detail.records
      .filter((record) => record.kind === "candidate")
      .map((record) => ({ id: record.id, digest: record.payload.digest }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    budget: detail.budget,
  };
};
const workflowRead = (runId) =>
  command("workflow_read", { input: { runId, offset: 0, limit: 20 } });
const selectRun = async (goal) => {
  await showTaskList(page);
  await page
    .getByRole("listitem")
    .filter({ hasText: goal })
    .getByRole("button")
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: goal, exact: true }),
  ).toBeVisible();
  await expect(
    page
      .locator(".workflow-results")
      .getByRole("heading", { name: "analysis-result.json", exact: true }),
  ).toBeVisible();
};
const enterResultReview = async (expectation) => {
  const results = page.getByRole("region", { name: "工作流结果", exact: true });
  await results.getByRole("checkbox").first().check();
  await results
    .getByLabel("送入审议的部分", { exact: true })
    .selectOption("result");
  await results
    .getByRole("button", { name: "仅将选中部分送入审议", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "审议建议", exact: true }),
  ).toBeVisible();
  const suggestion = await page
    .getByRole("textbox", { name: "建议内容", exact: true })
    .inputValue();
  const selected = JSON.parse(suggestion);
  assert.equal(selected.adoptionStatus, "pending_user_review");
  assert.equal(selected.part, "result");
  assert.equal(selected.selected.length, 1);
  if (Object.hasOwn(expectation, "mean")) {
    assert.equal(selected.selected[0].statistics.mean, expectation.mean);
  } else {
    assert.equal(
      selected.selected[0].statistics,
      null,
      "custom output is not promoted to verified statistics",
    );
    const artifact = selected.selected[0].manifest.artifacts.find(
      (item) => item.name === expectation.artifact.name,
    );
    assert.ok(
      artifact,
      "the Review binds the newly produced required artifact",
    );
    assert.equal(artifact.digest, expectation.artifact.digest);
    assert.equal(
      selected.selected[0].manifest.identity.environment.selectedSourceDigest,
      expectation.selectedSourceDigest,
    );
  }
  assert.equal(
    selected.selected[0].manifest.identity.backend,
    nativeBackend,
  );
  const route = new URL(page.url()).pathname.match(
    /^\/project\/reviews\/([^/]+)$/,
  );
  assert.ok(route, "the visible Review route supplies the saved Review id");
  const reviewId = decodeURIComponent(route[1]);
  const read = await command("read", { reviewId });
  assert.equal(read.review.status, "draft");
  assert.ok(
    !read.review.terminalOutcome,
    "candidate has not acquired research authority",
  );
  assert.equal(read.review.suggestion, suggestion);
  return { reviewId, suggestion };
};

const fixtures = [
  {
    format: "json",
    name: "synthetic-analysis.json",
    parser: "sestina-json/1",
    goal: "Synthetic isolated Python JSON result",
    text: JSON.stringify([
      { subject: "s1", group: "A", value: 2 },
      { subject: "s2", group: "A", value: 4 },
      { subject: "s3", group: "A", value: null },
      { subject: "s4", group: "B", value: 10 },
      { subject: "s4", group: "B", value: 10 },
      { subject: "s5", group: "B", value: 20 },
    ]),
    expected: {
      inputRows: 6,
      uniqueRows: 5,
      duplicateRows: 1,
      missingValueRows: 1,
      nonmissingRows: 4,
      sum: 36,
      mean: 9,
    },
    groups: { A: 3, B: 15 },
  },
  {
    format: "csv",
    name: "synthetic-analysis.csv",
    parser: "csv-parse/6.1.0+sestina/1",
    goal: "Synthetic isolated Python CSV result",
    text: "subject,group,value\ns1,A,1\ns2,A,3\ns3,B,\ns2,A,3\n",
    expected: {
      inputRows: 4,
      uniqueRows: 3,
      duplicateRows: 1,
      missingValueRows: 1,
      nonmissingRows: 2,
      sum: 4,
      mean: 2,
    },
    groups: { A: 2, B: null },
  },
];

const forgedNotebookOutput = "FORGED_NOTEBOOK_HISTORY_MUST_NOT_BECOME_RESULT";
const notebookCells = [
  {
    id: "synthetic-read-input",
    cell_type: "code",
    metadata: {},
    execution_count: 999,
    outputs: [],
    source: [
      "import json, sys\n",
      "with open(sys.argv[1], encoding='utf-8') as source:\n",
      "    rows = json.load(source)\n",
    ],
  },
  {
    id: "synthetic-write-result",
    cell_type: "code",
    metadata: {},
    execution_count: 1000,
    outputs: [
      { output_type: "stream", name: "stdout", text: forgedNotebookOutput },
    ],
    source: [
      "result = {'marker': 'executed-selected-visible-cells', 'inputRows': len(rows), 'rawValueSum': sum(row['value'] or 0 for row in rows)}\n",
      "with open('/output/result.json', 'w', encoding='utf-8') as target:\n",
      "    json.dump(result, target, sort_keys=True)\n",
    ],
  },
];
const notebookSource = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: {},
  cells: notebookCells,
});
const notebookFixture = {
  ...fixtures[0],
  caseName: "notebook",
  goal: "Synthetic selected Notebook cells result",
  execution: {
    kind: "notebook",
    source: notebookSource,
    digest: sha256(notebookSource),
    expectedArtifacts: ["result.json"],
  },
  selectedCode: notebookCells.map((cell) => cell.source.join("")).join("\n\n"),
  expectedOutput: {
    marker: "executed-selected-visible-cells",
    inputRows: 6,
    rawValueSum: 46,
  },
};

async function exerciseAnalysis(fixture, material) {
  const caseName = fixture.caseName ?? fixture.format;
  report.stage = `prepare_${caseName}`;
  await (await projectSection(page, "研究任务")).click();
  await ensureTaskWorkflow(page, "research");
  const form = page.locator("#research-workflow-inputs");
  if ((await form.getAttribute("open")) === null)
    await form.locator("summary").first().click();
  await form.getByLabel("工作流", { exact: true }).selectOption("analysis");
  await form.getByLabel("研究目的（可选）", { exact: true }).fill(fixture.goal);
  await form
    .getByLabel("输入数据版本", { exact: true })
    .selectOption(material.artifact.activeRevisionId);
  await form
    .getByLabel("数据格式", { exact: true })
    .selectOption(fixture.format);
  for (const label of [
    "记录主体变量含义和单位",
    "分组变量含义和单位",
    "数值变量含义和单位",
  ])
    await form
      .getByLabel(label, { exact: true })
      .fill("Synthetic unitless fixture; engineering regression only");
  await form
    .getByLabel("执行方式", { exact: true })
    .selectOption("isolated_python");
  await expect(
    form.getByRole("region", { name: "已选执行代码", exact: true }),
  ).toBeVisible();
  await expect(
    form.getByLabel("明确选择的完整代码或 Notebook JSON", { exact: true }),
  ).toHaveValue("");
  if (fixture.execution) {
    await form.getByRole("combobox", { name: "代码类型", exact: true }).selectOption("notebook");
    await form
      .getByRole("combobox", { name: "必需输出文件", exact: true })
      .selectOption("result.json");
    await form
      .getByLabel("明确选择的完整代码或 Notebook JSON", { exact: true })
      .fill(fixture.execution.source);
  }
  await form
    .getByLabel(
      "我已核对输入版本、变量含义、去重、缺失及方法；保存后还需批准执行范围。",
      { exact: true },
    )
    .check();
  await shot(`${caseName}-isolated-plan`);
  await form
    .getByRole("button", { name: "保存工作流草稿", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "批准任务范围", exact: true }),
  ).toBeEnabled();
  const runs = (await command("agent_list")).filter(
    (run) => run.goal === fixture.goal,
  );
  assert.equal(runs.length, 1);
  const run = runs[0];
  assert.equal(run.status, "draft");
  assert.equal(run.scope.workflow.config.backend, "isolated_python");
  assert.equal(run.scope.workflow.config.format, fixture.format);
  if (fixture.execution)
    assert.deepEqual(run.scope.workflow.config.execution, fixture.execution);
  else assert.equal(run.scope.workflow.config.execution, undefined);
  assert.equal(run.scope.host, undefined);
  assert.equal(run.scope.materials.length, 1);
  assert.equal(run.scope.materials[0].outbound, false);
  assert.equal(
    run.scope.materials[0].revisionId,
    material.artifact.activeRevisionId,
  );
  assert.equal(
    run.scope.materials[0].contentHash,
    material.source.material.parsed.digest,
  );
  assert.deepEqual(
    [...run.scope.materials[0].fragmentIds].sort(),
    material.source.fragments.map((fragment) => fragment.id).sort(),
  );
  await expect(
    page.getByRole("button", { name: "开始任务", exact: true }),
  ).toHaveCount(0);
  const preview = await command("agent_preview", { input: { runId: run.id } });
  assert.equal(preview.provider, null);
  assert.equal(preview.analysisPlan.backend, "isolated_python");
  assert.equal(
    preview.analysisPlan.codeDigest,
    sha256(preview.analysisPlan.code),
  );
  assert.match(preview.analysisPlan.isolationProfileDigest, /^[a-f0-9]{64}$/);
  assert.equal(preview.analysisPlan.permissions.network, false);
  assert.equal(preview.analysisPlan.permissions.subprocesses, false);
  if (fixture.execution) {
    assert.equal(preview.analysisPlan.code, fixture.selectedCode);
    assert.equal(
      preview.analysisPlan.capabilities.executionMode,
      "selected_visible_python_cells_only",
    );
    assert.ok(preview.analysisPlan.expectedArtifacts.includes("result.json"));
    assert.ok(!preview.analysisPlan.code.includes(forgedNotebookOutput));
  }
  const expectedApproval = [
    fixture.goal,
    "isolated_python",
    material.artifact.activeRevisionId,
    preview.analysisPlan.codeDigest,
    '"network": false',
    '"subprocesses": false',
    ...(fixture.execution
      ? [fixture.execution.digest, "result.json", '"kind": "notebook"']
      : []),
  ];
  const approve = () =>
    page.getByRole("button", { name: "批准任务范围", exact: true }).click();
  if (caseName === "json") {
    await trusted(approve, expectedApproval, "json-task-approval-cancelled", {
      cancel: true,
    });
    const cancelled = await command("agent_read", { input: { runId: run.id } });
    assert.equal(cancelled.run.status, "draft");
    assert.equal(cancelled.grant, null);
    assert.equal(cancelled.budget.requests, 0);
    assert.ok(!cancelled.records.some((record) => record.kind === "attempt"));
    await expect(
      page.getByRole("button", { name: "批准任务范围", exact: true }),
    ).toBeEnabled();
    report.records.push(
      "cancelled_trusted_task_approval_retains_unapproved_draft",
    );
  }
  await trusted(
    approve,
    expectedApproval,
    `${caseName}-task-approval-confirmed`,
  );
  const approved = await command("agent_read", { input: { runId: run.id } });
  assert.equal(approved.run.status, "ready");
  assert.ok(approved.grant);
  report.stage = `execute_${caseName}`;
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect
    .poll(
      async () => {
        const current = await command("agent_read", {
          input: { runId: run.id },
        });
        return ["ready", "running"].includes(current.run.status)
          ? "pending"
          : current.run.status;
      },
      { timeout: 45000 },
    )
    .not.toBe("pending");
  const completed = await inspectRun(run.id);
  assert.equal(
    completed.run.status,
    "completed",
    `isolated execution required: ${completed.run.lastError ?? completed.run.status}`,
  );
  const candidates = completed.records.filter(
    (record) => record.kind === "candidate",
  );
  const getCandidate = (name) => {
    const matching = candidates.filter(
      (candidate) => candidate.payload.name === name,
    );
    assert.equal(matching.length, 1, `exactly one ${name}`);
    return matching[0];
  };
  let reviewExpectation;
  if (fixture.execution) {
    const output = getCandidate("result.json");
    const text = await candidateText(run.id, output);
    assert.deepEqual(JSON.parse(text), fixture.expectedOutput);
    assert.ok(!text.includes(forgedNotebookOutput));
    assert.ok(
      !candidates.some((item) => item.payload.name === "statistics.json"),
    );
    assert.equal(
      await candidateText(run.id, getCandidate("analysis.py")),
      fixture.selectedCode,
    );
    const generatedText = await candidateText(
      run.id,
      getCandidate("analysis.ipynb"),
    );
    const generated = JSON.parse(generatedText);
    assert.equal(generated.metadata.sestina.executionStatus, "not_executed");
    assert.equal(generated.metadata.sestina.candidate, true);
    const cells = generated.cells.filter((cell) => cell.cell_type === "code");
    assert.ok(cells.length > 0);
    for (const cell of cells) {
      assert.equal(cell.execution_count, null);
      assert.deepEqual(cell.outputs, []);
    }
    assert.ok(!generatedText.includes(forgedNotebookOutput));
    reviewExpectation = {
      artifact: { name: "result.json", digest: output.payload.digest },
      selectedSourceDigest: fixture.execution.digest,
    };
  } else {
    const stats = JSON.parse(
      await candidateText(run.id, getCandidate("statistics.json")),
    );
    assert.deepEqual(
      Object.fromEntries(
        Object.keys(fixture.expected).map((key) => [key, stats[key]]),
      ),
      fixture.expected,
    );
    for (const [group, mean] of Object.entries(fixture.groups))
      assert.equal(
        stats.groups.find((entry) => entry.group === group)?.mean,
        mean,
      );
    reviewExpectation = { mean: fixture.expected.mean };
  }
  const reproduction = JSON.parse(
    await candidateText(run.id, getCandidate("reproduction.json")),
  );
  const manifest = reproduction.manifest;
  if (fixture.execution) {
    assert.deepEqual(reproduction.selectedExecution, fixture.execution);
    // This is selected visible Python-cell execution, not a Jupyter kernel run.
    assert.deepEqual(reproduction.notebookExecution, {
      mode: "selected_visible_python_cells",
      status: "completed",
      inheritedOutputs: "not_used",
      generatedNotebook: "not_executed",
    });
    assert.equal(
      manifest.identity.environment.selectedSourceDigest,
      fixture.execution.digest,
    );
    assert.equal(manifest.identity.codeDigest, sha256(fixture.selectedCode));
    assert.notEqual(manifest.identity.codeDigest, fixture.execution.digest);
    assert.ok(manifest.identity.expectedArtifacts.includes("result.json"));
    assert.ok(
      manifest.artifacts.some(
        (item) =>
          item.name === "result.json" &&
          item.digest === reviewExpectation.artifact.digest,
      ),
    );
  }
  assert.equal(manifest.status, "completed");
  assert.equal(manifest.exitCode, 0);
  assert.equal(manifest.identity.backend, nativeBackend);
  assert.equal(manifest.identity.environment.runtime, "python");
  assert.equal(
    manifest.identity.environment.dependencies,
    "standard_library_only",
  );
  assert.notEqual(manifest.identity.environment.version, "unverified");
  assert.equal(
    manifest.identity.environment.isolationProfileDigest,
    preview.analysisPlan.isolationProfileDigest,
  );
  assert.equal(manifest.identity.permissions.network, false);
  assert.equal(manifest.identity.permissions.subprocesses, false);
  assert.equal(manifest.identity.codeDigest, preview.analysisPlan.codeDigest);
  assert.equal(
    manifest.identity.inputs[0].revision,
    material.artifact.activeRevisionId,
  );
  assert.equal(
    manifest.identity.inputs[0].originalDigest,
    sha256(fixture.text),
  );
  const input = reproduction.files.find(
    (file) => file.name === `input.${fixture.format}`,
  );
  assert.ok(input);
  assert.equal(manifest.identity.inputSnapshotDigest, sha256(input.text));
  assert.equal(
    manifest.identity.environment.inputRepresentation,
    fixture.format === "csv"
      ? "approved_csv_fields/1.0.0"
      : "approved_parsed_text/1.0.0",
  );
  for (const artifact of manifest.artifacts) {
    const file = reproduction.files.find((file) => file.name === artifact.name);
    assert.ok(file);
    assert.equal(artifact.digest, sha256(file.text));
    assert.equal(artifact.bytes, Buffer.byteLength(file.text));
  }
  const workflow = await workflowRead(run.id);
  assert.equal(workflow.results.length, 1);
  assert.equal(workflow.results[0].executionStatus, "completed");
  assert.equal(workflow.results[0].rows[0].humanStatus, "not_confirmed");
  assert.equal(workflow.decisions.length, 0);
  if (fixture.execution) {
    assert.equal(workflow.results[0].rows[0].statistics, null);
    assert.equal(
      workflow.results[0].rows[0].inputRows,
      null,
      "custom execution does not establish verified row counts",
    );
  } else {
    assert.equal(
      workflow.results[0].rows[0].statistics.mean,
      fixture.expected.mean,
    );
  }
  await expect(
    page
      .locator(".workflow-results")
      .getByRole("heading", { name: "analysis-result.json", exact: true }),
  ).toBeVisible();
  await page.locator(".workflow-results").scrollIntoViewIfNeeded();
  await shot(`${caseName}-isolated-result`);
  const review = await enterResultReview(reviewExpectation);
  await shot(`${caseName}-result-in-review`);
  const proof = ledgerProof(await inspectRun(run.id));
  await providerIsAbsent();
  report.runs.push({
    runId: run.id,
    goal: fixture.goal,
    format: fixture.format,
    caseName,
    expected: fixture.execution ? fixture.expectedOutput : fixture.expected,
    reviewExpectation,
    ...(fixture.execution
      ? { notebookExecution: reproduction.notebookExecution }
      : {}),
    reviewId: review.reviewId,
    suggestionDigest: sha256(review.suggestion),
    executionIdentity: manifest.executionIdentity,
    inputSnapshotDigest: manifest.identity.inputSnapshotDigest,
    codeDigest: manifest.identity.codeDigest,
    isolationProfileDigest:
      manifest.identity.environment.isolationProfileDigest,
    proof,
  });
  report.records.push(
    `${caseName}_isolated_python_ui_approved_real_execution_candidate_to_review_no_model`,
  );
  if (fixture.execution)
    report.records.push(
      "notebook_selected_visible_cells_fresh_required_output_prior_output_ignored_generated_notebook_unexecuted",
    );
}

async function missingHostProbe() {
  report.stage = "missing_host_no_model_probe";
  await (await projectSection(page, "研究任务")).click();
  await openHostPanel(page);
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
  const card = page.getByRole("region", { name: "Antigravity", exact: true });
  await expect(card).toBeVisible();
  const missing = join(area, "deliberately-missing-host");
  await page
    .getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true })
    .fill(missing);
  await trusted(
    () =>
      card
        .getByRole("button", { name: "探测可用协议（不调用模型）", exact: true })
        .click(),
    ["antigravity", JSON.stringify(missing).slice(1,-1), "不发送模型任务"],
    "missing-host-trusted-probe",
  );
  await expect(
    page.getByRole("alert").filter({ hasText: "连接未建立" }),
  ).toBeVisible();
  const host = (await command("agent_hosts")).find(
    (item) => item.product === "antigravity",
  );
  assert.equal(host.connected, false);
  assert.equal(host.version, null);
  await expect(
    card.getByRole("button", {
      name: "选为任务执行 Host（需单独授权与能力核验）",
      exact: true,
    }),
  ).toHaveCount(0);
  await shot("missing-host-safe-error");
  await providerIsAbsent();
  report.records.push(
    "missing_host_explicit_trusted_probe_safe_error_no_model_no_execution_selection",
  );
}

async function affectedAppearance() {
  report.stage="affected_analysis_appearance";
  await (await projectSection(page, "研究任务")).click();
  await ensureTaskWorkflow(page, "research");
  const form=page.locator("#research-workflow-inputs");
  if(await form.getAttribute("open")===null) await form.locator("summary").first().click();
  await form.getByLabel("工作流",{exact:true}).selectOption("analysis");
  await form.getByLabel("执行方式",{exact:true}).selectOption("isolated_python");
  const longCode="# Synthetic long input; unexecuted visual check\n"+"# 输入版本、明确批准的代码和结果必须绑定 / approved input and output provenance. ".repeat(32);
  await form.getByLabel("明确选择的完整代码或 Notebook JSON",{exact:true}).fill(longCode);
  report.appearance=[];
  for(const en of [false,true]) {
    await switchLanguage(page, en ? "en" : "zh-CN");
    for(const [theme,zh,label] of [["light","浅色","Light"],["dark","深色","Dark"],["high_contrast","高对比","High contrast"]]) {
      const width=theme==="high_contrast"?1100:1440;
      await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setSize(width,1000),width);
      await openPreferences(page);
      await page.getByRole("radio",{name:en?label:zh,exact:true}).check();
      await page.getByRole("button",{name:en?"Apply appearance":"应用外观",exact:true}).click();
      await page.evaluate(()=>{document.documentElement.style.fontSize="200%";});
      const executionMode=form.getByLabel(en?"Execution mode":"执行方式",{exact:true});
      await executionMode.focus();
      await page.keyboard.press("Tab");
      assert.equal(await form.evaluate(element=>element.contains(document.activeElement)),true);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      const name=`analysis-${en?"en":"zh"}-${theme}-long-200-percent`;
      await shot(name);
      await form.getByLabel(en?"Explicit full code or Notebook JSON":"明确选择的完整代码或 Notebook JSON",{exact:true}).scrollIntoViewIfNeeded();
      await shot(`${name}-code`);
      report.appearance.push({language:en?"en":"zh-CN",theme,width,textPercent:200,longContent:true,keyboardFocus:true,horizontalOverflow:false});
      await page.evaluate(()=>{document.documentElement.style.fontSize="";});
    }
  }
  await switchLanguage(page, "zh-CN");
  report.records.push("affected_analysis_ui_en_zh_three_themes_long_content_keyboard_200_percent");
}

async function journey() {
  assert.ok(["linux","win32"].includes(process.platform),"this acceptance requires a supported actual platform");
  assert.equal(process.arch, "x64", "the isolated backend requires x64");
  for (const tool of process.platform === "linux" ? ["/usr/bin/bwrap", "/usr/bin/unshare", "/usr/bin/python3"] : [])
    await access(tool);
  let main, assets;
  if (report.installedExecutable) {
    const desktopRequire = createRequire(join(root, "apps/desktop/package.json"));
    const builderRequire = createRequire(desktopRequire.resolve("electron-builder"));
    const appBuilderRequire = createRequire(builderRequire.resolve("app-builder-lib"));
    const asar = appBuilderRequire("@electron/asar");
    const archive = join(dirname(report.installedExecutable), "resources/app.asar");
    main = asar.extractFile(archive, "dist/main.cjs");
    assets = asar.extractFile(archive, "dist/assets.json");
    report.packageIdentity = JSON.parse(asar.extractFile(archive, "dist/identity.json").toString("utf8"));
  } else {
    main = await readFile(join(root, "apps/desktop/dist/main.cjs"));
    assets = await readFile(join(root, "apps/desktop/dist/assets.json"));
  }
  report.build = {
    mainSha256: sha256(main),
    assetsSha256: sha256(assets),
  };
  // Preserve only display/session plumbing. No inherited API keys, proxies,
  // NODE_OPTIONS, host configurations, user HOME, or auth stores are copied.
  const env = {
    PATH: process.platform === "win32"
      ? join(process.env.SystemRoot ?? "C:\\Windows", "System32")
      : "/usr/bin:/bin",
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"),
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_DATA_HOME: join(home, "data"),
    XDG_CACHE_HOME: join(home, "cache"),
    TMPDIR: temporary,
    TMP: temporary,
    TEMP: temporary,
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    TZ: "UTC",
  };
  for (const key of [
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "XDG_RUNTIME_DIR",
    "SystemRoot", "WINDIR", "COMSPEC",
  ])
    if (process.env[key]) env[key] = process.env[key];
  report.stage = "launch_built_electron";
  const launchOptions={
    chromiumSandbox: true,
    executablePath: process.env.SESTINA_TEST_INSTALLED_EXECUTABLE || createRequire(join(root, "apps/desktop/package.json"))(
      "electron",
    ),
    args: [
      ...(process.env.SESTINA_TEST_INSTALLED_EXECUTABLE ? [] : [join(root, "apps/desktop")]),
      `--user-data-dir=${profile}`,
      "--force-device-scale-factor=1",
      ...(process.env.SESTINA_TEST_SOFTWARE_DRAWING === "1" ? ["--disable-gpu", "--in-process-gpu"] : []),
    ],
    cwd: area,
    env,
    timeout: 30000,
  };
  app = await _electron.launch(launchOptions);
  child = app.process();
  child.stderr?.on("data", (chunk) => {
    stderr = (stderr + String(chunk)).slice(-16384);
  });
  app.on("window", (window) =>
    window.on("pageerror", (error) =>
      report.rendererErrors.push(error.message),
    ),
  );
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => report.rendererErrors.push(error.message));
  page.context().on("request", (request) => {
    if (/^(?:https?|wss?):/i.test(request.url()))
      report.rendererNetworkRequests.push({
        method: request.method(),
        url: request.url(),
      });
  });
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  assert.ok(
    page.url().startsWith("sestina://app/"),
    "actual desktop protocol, no browser substitute",
  );
  report.mainWindowSecurity = await assertSecurity(page, false);
  report.electron = await app.evaluate(() => process.versions.electron);
  report.installation=await app.evaluate(({app})=>({packaged:app.isPackaged,version:app.getVersion(),name:app.getName()}));
  if(process.env.SESTINA_TEST_INSTALLED_EXECUTABLE) {
    assert.equal(report.installation.packaged,true);
    report.evidence="actual_installed_electron_synthetic_only";
  }
  await providerIsAbsent();
  await selectProject();
  await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page
    .getByLabel("项目名称", { exact: true })
    .fill("Synthetic native isolated analysis regression");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  const selectedFixtures = representative ? fixtures.slice(0, 1) : fixtures;
  const materials = [];
  for (const fixture of selectedFixtures) materials.push(await adoptFile(fixture));
  for (const [index, fixture] of selectedFixtures.entries())
    await exerciseAnalysis(fixture, materials[index]);
  if (!representative) {
    await exerciseAnalysis(notebookFixture, materials[0]);
    await missingHostProbe();
  }

  report.stage = "close_and_reopen";
  const before = new Map();
  for (const run of report.runs)
    before.set(run.runId, ledgerProof(await inspectRun(run.runId)));
  const closed = await page.evaluate(() =>
    window.sestinaDesktop.methods.closeProject(),
  );
  assert.equal(closed.ok, true);
  assert.equal(closed.value.projectId, null);
  await page.reload();
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await selectProject();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  for (const run of report.runs) {
    await (await projectSection(page, "研究任务")).click();
    await selectRun(run.goal);
    assert.deepEqual(
      ledgerProof(await inspectRun(run.runId)),
      before.get(run.runId),
      "reopen cannot rerun work, spend budget, or duplicate output",
    );
    const review = await enterResultReview(run.reviewExpectation);
    assert.equal(
      review.reviewId,
      run.reviewId,
      "same result selection reopens the same persistent Review",
    );
    assert.equal(sha256(review.suggestion), run.suggestionDigest);
    assert.equal(
      (await workflowRead(run.runId)).decisions.length,
      0,
      "entering Review never adopts a candidate",
    );
    await shot(`${run.caseName}-review-reopened`);
  }
  for (const [index, fixture] of selectedFixtures.entries())
    assert.equal(await readFile(materials[index].path, "utf8"), fixture.text);
  report.stage="application_exit_and_restart";
  await app.close();
  assert.notEqual(child.exitCode,null);
  app=await _electron.launch(launchOptions);
  child=app.process();page=await app.firstWindow();page.setDefaultTimeout(15000);
  page.on("pageerror",error=>report.rendererErrors.push(error.message));
  await page.waitForFunction(()=>Boolean(window.sestinaDesktop));
  await selectProject();
  await page.getByRole("button",{name:"打开项目",exact:true}).click();
  await expect((await projectSection(page, "研究任务"))).toBeVisible();
  for(const run of report.runs) assert.deepEqual(ledgerProof(await inspectRun(run.runId)),before.get(run.runId));
  report.records.push("application_process_exited_and_restarted_same_saved_runs_no_reexecution");
  if (!representative) await affectedAppearance();
  // Use the retained previous Local Preview schema-33 synthetic project for
  // compatibility acceptance. The source and its database remain untouched.
  report.stage=representative ? "schema33_upgrade_backup_restore" : "schema32_upgrade_recovery";
  const beforeUpgradeClose=await page.evaluate(()=>window.sestinaDesktop.methods.closeProject());
  assert.equal(beforeUpgradeClose.ok,true);
  await page.reload();
  await page.waitForFunction(()=>Boolean(window.sestinaDesktop));
  const originalDatabase=previousSchema33Project
    ? await readFile(join(previousSchema33Project,".sestina/state.sqlite"))
    : await readFile(join(project,".sestina/state.sqlite"));
  const oldProject=join(area,representative?"previous-local-preview-schema33-copy":"synthetic-schema32-copy");
  const previousReport=previousSchema33Project
    ? JSON.parse(await readFile(join(dirname(previousSchema33Project),"report.json"),"utf8"))
    : undefined;
  if(previousSchema33Project) {
    assert.equal(previousReport.passed,true);
    assert.equal(resolve(previousReport.project),previousSchema33Project);
    assert.equal(previousReport.schemaUpgrade?.to,33);
    const sourceDb=new DatabaseSync(join(previousSchema33Project,".sestina/state.sqlite"),{readOnly:true});
    try {assert.equal(sourceDb.prepare("SELECT max(version) version FROM migrations").get().version,33);} finally {sourceDb.close();}
  }
  await cp(previousSchema33Project??project,oldProject,{recursive:true,errorOnExist:true,force:false});
  if(!previousSchema33Project) {
    const oldDatabase=new DatabaseSync(join(oldProject,".sestina/state.sqlite"));
    try {oldDatabase.exec("DELETE FROM migrations WHERE version>=33");assert.equal(oldDatabase.prepare("SELECT max(version) version FROM migrations").get().version,32);}
    finally {oldDatabase.close();}
  }
  await selectProject(oldProject);
  if(previousSchema33Project) {
    // The schema migrator's SQLite safety copy is not a complete managed
    // recovery bundle. Use the existing UI to save the schema33 project before
    // opening/upgrading this independent copy, then restore that exact bundle.
    const beforeUpgradeRecovery=page.locator(".desktop-recovery");
    await beforeUpgradeRecovery.locator("summary").first().click();
    await beforeUpgradeRecovery.getByRole("button",{name:"创建备份",exact:true}).click();
    await expect(beforeUpgradeRecovery.getByRole("status")).toContainText("备份已创建并验证",{timeout:30000});
    await shot("schema33-managed-backup-before-upgrade");
  }
  await page.getByRole("button",{name:"打开项目",exact:true}).click();
  await expect((await projectSection(page, "研究任务"))).toBeVisible();
  const migrated=new DatabaseSync(join(oldProject,".sestina/state.sqlite"),{readOnly:true});
  try {assert.equal(migrated.prepare("SELECT max(version) version FROM migrations").get().version,36);} finally {migrated.close();}
  const expectedPriorRuns=previousReport?.runs??report.runs;
  const upgradedRuns=await command("agent_list");
  for(const previous of expectedPriorRuns) {
    const run=upgradedRuns.find(item=>item.id===previous.runId);
    assert.ok(run,`schema migration must preserve prior run ${previous.runId}`);
    if(previous.reviewId) assert.equal((await command("read",{reviewId:previous.reviewId})).review.status,"draft");
  }
  const backups=await readdir(join(oldProject,".sestina/backups"));
  if(previousSchema33Project) {
    const schema33Backup=backups.find(name=>name.includes("v33")&&name.endsWith(".sqlite"));
    assert.ok(schema33Backup,"schema 33 migration must preserve a pre-upgrade backup");
    assert.equal((await page.evaluate(()=>window.sestinaDesktop.methods.closeProject())).ok,true);
    await page.reload();
    await selectProject(oldProject);
    const recovery=page.locator(".desktop-recovery");
    await recovery.locator("summary").first().click();
    await recovery.getByRole("button",{name:"检查已有备份",exact:true}).click();
    await expect(recovery.locator(".backup-list > li").first()).toBeVisible({timeout:30000});
    const backupStatus=await page.evaluate(async projectPath=>{
      const session=await window.sestinaDesktop.methods.kernelStatus();
      if(!session.ok) throw Error("session_unavailable");
      const result=await window.sestinaDesktop.methods.maintenance({action:"backup_status",projectPath,sessionGeneration:session.value.sessionGeneration});
      if(!result.ok) throw Error(JSON.stringify(result.error));
      return result.value;
    },oldProject);
    const backupIndex=backupStatus.backups.findIndex(backup=>backup.databaseSchemaVersion===33&&backup.valid);
    assert.ok(backupIndex>=0,"verified schema33 pre-upgrade bundle must exist");
    await recovery.locator(".backup-list > li").nth(backupIndex).getByRole("button",{name:"预览恢复",exact:true}).click();
    const previewRegion=recovery.getByRole("region",{name:"恢复预览",exact:true});
    await expect(previewRegion).toBeVisible();
    await previewRegion.locator("summary").click();
    await expect(previewRegion).toContainText(backupStatus.backups[backupIndex].backupId);
    await expect(previewRegion).toContainText("Schema 33");
    await shot("schema33-restore-preview");
    // Reuse the established recovery harness: only the OS warning response is
    // injected; UI preview and the main-owned source/state binding stay real.
    await app.evaluate(({dialog},projectPath)=>{
      const original=dialog.showMessageBox;
      globalThis.__analysisRecoveryConfirmation=null;
      dialog.showMessageBox=async(_parent,options)=>{
        dialog.showMessageBox=original;
        if(options.type!=="warning"||options.title!=="Sestina"||
          options.message!=="应用已核对的恢复或迁移？"||
          options.detail!==`项目文件夹：${projectPath}\n\n项目服务会在修改文件前再次核对来源。来源已变化时，操作会停止。`||
          JSON.stringify(options.buttons)!==JSON.stringify(["取消","应用已核对的修改"])||options.defaultId!==0||options.cancelId!==0)
          throw Error("unexpected_native_maintenance_confirmation");
        globalThis.__analysisRecoveryConfirmation={operation:"backup_restore",options,response:1,responseSource:"test_injected_os_dialog_response"};
        return {response:1,checkboxChecked:false};
      };
    },oldProject);
    await recovery.getByRole("button",{name:"恢复此备份",exact:true}).click();
    await expect(recovery.getByRole("status")).toContainText("备份已恢复并验证",{timeout:30000});
    report.recoveryNativeConfirmation=await app.evaluate(()=>globalThis.__analysisRecoveryConfirmation);
    assert.equal(report.recoveryNativeConfirmation?.response,1);
    await shot("schema33-restored-and-verified");
    await recovery.getByRole("button",{name:"打开恢复后的项目",exact:true}).click();
    await expect((await projectSection(page, "研究任务"))).toBeVisible({timeout:30000});
    const restored=new DatabaseSync(join(oldProject,".sestina/state.sqlite"),{readOnly:true});
    try {assert.equal(restored.prepare("SELECT max(version) version FROM migrations").get().version,36);} finally {restored.close();}
    const afterRestore=await command("agent_list");
    for(const previous of expectedPriorRuns) assert.ok(afterRestore.some(item=>item.id===previous.runId));
    report.records.push("previous_local_preview_schema33_copy_upgraded_to36_backup_verified_restored_and_reopened_prior_runs_preserved");
    report.schemaUpgrade={from:33,to:36,source:previousSchema33Project,sourceDatabaseSha256:sha256(originalDatabase),syntheticCopy:true,backupPresent:true,backupRestored:true,priorRunsPreserved:expectedPriorRuns.length,sourceDatabaseUnchanged:sha256(await readFile(join(previousSchema33Project,".sestina/state.sqlite")))===sha256(originalDatabase)};
  } else {
    assert.deepEqual(await readFile(join(project,".sestina/state.sqlite")),originalDatabase);
    assert.ok(backups.some(name=>name.includes("v32")&&name.endsWith(".sqlite")));
    report.records.push("schema32_synthetic_copy_upgrades_to36_with_backup_same_runs_original_unchanged");
    report.schemaUpgrade={from:32,to:36,syntheticCopy:true,backupPresent:true,originalUnchanged:true};
  }
  await providerIsAbsent();
  assert.deepEqual(report.rendererErrors, []);
  assert.deepEqual(
    report.rendererNetworkRequests,
    [],
    "no renderer HTTP/WebSocket activity",
  );
  report.providerRequests = report.runs.reduce(
    (total, run) => total + run.proof.budget.requests,
    0,
  );
  report.providerEvidence =
    "both_providers_unconfigured_and_complete_attempt_ledgers_checked";
  report.records.push(
    representative
      ? "reopened_representative_json_analysis_result_and_pending_review_without_reexecution_or_model_attempts"
      : "reopened_json_csv_notebook_results_and_same_pending_reviews_without_reexecution_or_model_attempts",
  );
  report.stage = "completed";
  report.passed = true;
}

await writeReport();
try {
  await Promise.race([
    journey(),
    new Promise((_, reject) => {
      deadline = setTimeout(
        () => reject(Error(`journey_timeout:${report.stage}`)),
        360000,
      );
    }),
  ]);
} catch (error) {
  report.passed = false;
  report.error = String(error);
  report.failedAtStage = report.stage;
  if (page && app) {
    for (const [index, window] of app.windows().slice(0, 3).entries()) {
      if (window.isClosed()) continue;
      await shot(`failure-${index}`, window).catch((captureError) => {
        report.captureError = String(captureError);
      });
    }
    report.visibleFailureText = await bounded(
      page.locator("body").innerText(),
      3000,
      "failure_text",
    ).catch(() => "unavailable");
  }
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  // Only this invocation's child is stopped. No process-name kill, broad deletion,
  // sandbox weakening, permission changes, or cleanup outside this synthetic area.
  if (app)
    await bounded(
      app.close(),
      15000,
      "electron_exit",
    ).catch(() => {
      report.passed = false;
      report.cleanupError = "electron_close_unconfirmed";
      process.exitCode = 1;
    });
  if (child && child.exitCode === null && child.signalCode === null) {
    await Promise.race([
      new Promise((done) => child.once("exit", done)),
      delay(3000),
    ]);
    if (child.exitCode === null && child.signalCode === null) {
      // On Windows the owned child is Playwright's cmd wrapper; stop its
      // complete owned tree if graceful shutdown did not finish.
      if (process.platform === "win32")
        execFileSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "pipe" });
      else child.kill("SIGKILL");
      await Promise.race([
        new Promise((done) => child.once("exit", done)),
        delay(3000),
      ]);
    }
  }
  report.cleanup = {
    childExited: !child || child.exitCode !== null || child.signalCode !== null,
    syntheticFixturesRetained: true,
  };
  if (!report.cleanup.childExited) {
    report.passed = false;
    report.cleanup.error = "launched_electron_process_exit_unconfirmed";
    process.exitCode = 1;
  }
  report.stderrTail = stderr;
  report.finishedAt = new Date().toISOString();
  await writeReport();
  console.log(
    JSON.stringify({
      passed: report.passed,
      stage: report.stage,
      error: report.error ?? null,
      report: join(out, "electron-analysis-isolation.json"),
      area,
      records: report.records,
      screenshots: report.screenshots.length,
    }),
  );
}
