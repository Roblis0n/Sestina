import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { resultsProtocolReply } from "./synthetic-results.ts";

// Built-Electron acceptance for the real analysis -> Results -> comparison
// path. Python runs only in the two explicitly approved Pi analysis plans.
const root = resolve(import.meta.dirname, "../.."),
  workArea = join(root, ".tmp/agent-cycle"),
  resumeArea = process.env.SESTINA_RESULTS_UI_RESUME
    ? resolve(process.env.SESTINA_RESULTS_UI_RESUME)
    : undefined,
  previous = resumeArea
    ? JSON.parse(await readFile(join(resumeArea, "report.json"), "utf8"))
    : undefined,
  area = resumeArea
    ? resumeArea
    : await (async () => {
        await mkdir(workArea, { recursive: true });
        return mkdtemp(join(workArea, "windows-pi-results-"));
      })(),
  project = join(area, "合成分析与Results"),
  profile = join(area, "profile"),
  inputPath = join(area, "描述统计合成数据.json");
if (!resumeArea) await mkdir(project);
const rows = [
  { subject: "s1", group: "A", value: 2 },
  { subject: "s2", group: "A", value: 4 },
  { subject: "s3", group: "A", value: null },
  { subject: "s4", group: "B", value: 10 },
  { subject: "s4", group: "B", value: 10 },
  { subject: "s5", group: "B", value: 20 },
];
if (!resumeArea) await writeFile(inputPath, JSON.stringify(rows, null, 2));
const report = {
    ...(previous ?? {}),
    passed: false,
    stage: previous?.stage ?? "launch",
    area,
    project,
    evidence: "built_research_room_real_pi_two_python_runs_local_synthetic_writer",
    requests: [...(previous?.requests ?? [])],
    screenshots: [...(previous?.screenshots ?? [])],
    errors: [],
    externalModelRequests: 0,
    pythonExecutions: previous?.pythonExecutions ?? 0,
  },
  planMethods = new Map(),
  runs = { ...(previous?.runs ?? {}) },
  artifacts = { ...(previous?.artifacts ?? {}) },
  sourceIds = { ...(previous?.sourceIds ?? {}) },
  exported = {},
  areaSource = JSON.stringify(rows[0]),
  resuming = Boolean(resumeArea),
  diagnosticOnly = process.env.SESTINA_RESULTS_DIAG_ONLY === "1",
  reportPath = join(area, diagnosticOnly ? "diagnostic-report.json" : "report.json"),
  errors = report.errors;
if (resuming) {
  delete report.failure;
  delete report.fixtureError;
  delete report.launchDiagnosis;
  delete report.electronExit;
  delete report.visibleFailure;
}
if (resuming && process.env.SESTINA_RESULTS_NEW_SESSION === "1" && !previous?.newAuthorizationSession) {
  const legacyRunId = runs.analysis1,
    legacyPlanId = runs.plan1,
    old = previous?.resumeDiagnostics;
  assert.ok(legacyRunId && legacyPlanId && old, "legacy_unexecuted_plan_evidence_required");
  report.legacyUnexecutedPlan = {
    runId: legacyRunId,
    planId: legacyPlanId,
    runStatus: old.run.status,
    approved: old.plans?.[0]?.approved,
    current: old.plans?.[0]?.current,
    execution: old.plans?.[0]?.execution,
    analysisJobs: old.budget?.analysis?.jobs,
    unknownJobs: old.budget?.analysis?.unknownJobs,
    selectableSourceIds: old.selectableSourcesForRun?.map((source) => source.sourceId) ?? [],
  };
  assert.equal(report.legacyUnexecutedPlan.approved, true);
  assert.equal(report.legacyUnexecutedPlan.analysisJobs, 0);
  assert.deepEqual(report.legacyUnexecutedPlan.selectableSourceIds, []);
  runs.legacyAnalysis = legacyRunId;
  runs.legacyPlan = legacyPlanId;
  delete runs.analysis1;
  delete runs.analysis2;
  delete runs.plan1;
  delete runs.plan2;
  delete runs.results;
  delete runs.review1;
  delete runs.review2;
  delete artifacts.results;
  delete artifacts.firstReviewId;
  delete artifacts.secondReviewId;
  delete sourceIds.first;
  delete sourceIds.second;
  report.newAuthorizationSession = true;
  report.pythonExecutions = 0;
  report.stage = "legacy-plan-preserved";
}
let app, page, fixtureError, analysisProposalCount = previous?.analysisProposalCount ?? 0;
if (resuming) assert.ok(Number.isInteger(previous?.serverPort), "resume_requires_the_original_synthetic_service_port");

async function checkpoint(stage) {
  report.stage = stage;
  report.runs = { ...runs };
  report.artifacts = { ...artifacts };
  report.sourceIds = { ...sourceIds };
  report.analysisProposalCount = analysisProposalCount;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
}

const parseJson = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : null;
  } catch {
    return null;
  }
};
const toolValues = (body) =>
  body.messages
    .filter((message) => message.role === "tool")
    .map((message) => parseJson(message.content));
const containsExactIdentity = (value, identity) => {
  if (value === identity) return true;
  if (Array.isArray(value)) return value.some((item) => containsExactIdentity(item, identity));
  if (value && typeof value === "object")
    return Object.values(value).some((item) => containsExactIdentity(item, identity));
  return false;
};
const recordSettledAnalysisJob = async (ordinal, runId, planId, detail) => {
  assert.equal(detail.run.status, "completed");
  assert.equal(detail.budget.analysis.jobs, 1);
  assert.equal(detail.budget.analysis.unknownJobs, 0);
  assert.ok(planId, "settled_analysis_requires_exact_plan_identity");
  const attempts = (detail.records ?? []).filter((record) =>
    record.kind === "attempt" && record.payload.requestId === `analysis:${planId}`,
  );
  assert.equal(attempts.length, 1, "each_completed_plan_must_have_one_exact_job_attempt");
  const [attempt] = attempts;
  assert.equal(attempt.payload.state, "settled");
  assert.equal(attempt.payload.type, "tool");
  const planRows = await command("agent_analysis_plans", { runId }),
    planRow = planRows.find((row) => row.plan.planId === planId),
    execution = planRow?.execution;
  assert.ok(planRow, "completed_analysis_requires_exact_persisted_plan");
  assert.equal(planRow.current, true);
  assert.equal(planRow.approved, true);
  assert.equal(execution?.attemptId, attempt.id);
  assert.equal(execution?.state, "settled");
  assert.equal(execution?.outcome, "completed");
  assert.equal(execution?.artifactsIntegrity, "verified");
  assert.ok(execution?.artifacts.some((artifact) => artifact.name === "statistics.json"),
    "completed_analysis_requires_kernel_verified_statistics_output");
  report[`analysis${ordinal}Budget`] = detail.budget.analysis;
  report.completedAnalysisJobs ??= [];
  if (!report.completedAnalysisJobs.some((job) => job.planId === planId))
    report.completedAnalysisJobs.push({ runId, planId, jobId: attempt.id, requestId: `analysis:${planId}` });
};
const expectedFor = (duplicates) =>
  duplicates === "keep_all"
    ? {
        inputRows: 6,
        uniqueRows: 6,
        duplicateRows: 0,
        missingValueRows: 1,
        nonmissingRows: 5,
        sum: 46,
        mean: 9.2,
        groupSums: [6, 40],
        groupMeans: [3, 40 / 3],
      }
    : {
        inputRows: 6,
        uniqueRows: 5,
        duplicateRows: 1,
        missingValueRows: 1,
        nonmissingRows: 4,
        sum: 36,
        mean: 9,
        groupSums: [6, 30],
        groupMeans: [3, 15],
      };
const python = (keepAll) => `import json,sys
rows=json.load(open(sys.argv[1],encoding='utf-8'))
${keepAll ? "unique=rows" : "seen=set(); unique=[]\nfor r in rows:\n    key=(r['subject'],r['group'],r['value'])\n    if key not in seen:\n        seen.add(key); unique.append(r)"}
values=[r['value'] for r in unique if r['value'] is not None]
groups=[]
for group in dict.fromkeys(r['group'] for r in unique):
    selected=[r for r in unique if r['group']==group]
    valid=[r['value'] for r in selected if r['value'] is not None]
    groups.append(dict(group=group,uniqueRows=len(selected),nonmissingRows=len(valid),missingValueRows=len(selected)-len(valid),sum=sum(valid),mean=sum(valid)/len(valid) if valid else None))
output=dict(schemaVersion='1.0.0',methodVersion='1.0.0',inputRows=len(rows),uniqueRows=len(unique),duplicateRows=len(rows)-len(unique),missingValueRows=len(unique)-len(values),nonmissingRows=len(values),sum=sum(values),mean=sum(values)/len(values) if values else None,groups=groups,processedRows=len(rows),unprocessedRows=0)
with open('/output/statistics.json','w',encoding='utf-8') as result: json.dump(output,result)
`;

function analysisProtocolReply(body) {
  const messages = body.messages
    .filter((message) => message.role === "user")
    .map((message) => parseJson(message.content)),
    task = messages.find((value) => value?.materials && value?.candidateRootHandle);
  if (!task || task.workflow?.kind === "results_draft") return null;
  const material = task.materials[0], tools = toolValues(body), count = tools.length;
  if (!material) throw Error("analysis_material_missing");
  let name, args;
  if (count === 0) {
    analysisProposalCount++;
    const goalText = [task.goal, task.purpose, JSON.stringify(task)].filter(Boolean).join(" "),
      duplicates = /keep[_\s-]*all|保留全部重复|保留所有重复/.test(goalText)
        ? "keep_all"
        : "subject_group_value_keep_first",
      keepAll = duplicates === "keep_all";
    args = {
      artifactId: material.artifactId,
      revisionId: material.revisionId,
      format: "json",
      method: {
        schemaVersion: "1.0.0",
        id: "descriptive-statistics",
        version: "1.0.0",
        variables: { subject: "subject", group: "group", value: "value" },
        missing: "exclude_value_keep_record",
        duplicates,
        seed: 0,
      },
      dataDictionary: {
        subject: "Synthetic record identifier",
        group: "Synthetic analysis group",
        value: "Synthetic observed value; unit unspecified",
      },
      code: python(keepAll),
      expectedArtifacts: ["statistics.json"],
    };
    name = "propose_analysis";
    report.requests.push({ workflow: "analysis", tool: name, duplicates });
  } else if (count === 1) {
    const planId = tools[0]?.planId;
    assert.ok(planId);
    name = "execute_analysis";
    args = { planId };
    report.pythonExecutionRequests = (report.pythonExecutionRequests ?? 0) + 1;
    report.requests.push({ workflow: "analysis", tool: name, planId });
  } else if (count === 2) {
    const planId = tools[0]?.planId;
    assert.equal(tools[1]?.status, "completed");
    assert.ok(planId);
    name = "read_analysis";
    args = { planId, artifactName: "statistics.json", offset: 0, limit: 6000 };
    report.requests.push({ workflow: "analysis", tool: name, planId });
  } else if (count === 3) {
    const planId = tools[0]?.planId,
      duplicates = planMethods.get(planId);
    assert.ok(planId && duplicates, "analysis_plan_method_missing");
    const actual = parseJson(tools[2]?.text ?? "");
    assert.ok(actual, "analysis_output_not_read");
    const expected = expectedFor(duplicates);
    assert.deepEqual(
      {
        inputRows: actual.inputRows,
        uniqueRows: actual.uniqueRows,
        duplicateRows: actual.duplicateRows,
        missingValueRows: actual.missingValueRows,
        nonmissingRows: actual.nonmissingRows,
        sum: actual.sum,
        mean: actual.mean,
      },
      {
        inputRows: expected.inputRows,
        uniqueRows: expected.uniqueRows,
        duplicateRows: expected.duplicateRows,
        missingValueRows: expected.missingValueRows,
        nonmissingRows: expected.nonmissingRows,
        sum: expected.sum,
        mean: expected.mean,
      },
    );
    assert.deepEqual(actual.groups.map((group) => group.sum), expected.groupSums);
    assert.deepEqual(actual.groups.map((group) => group.mean), expected.groupMeans);
    const sourceKeys = material.fragmentIds.map(
      (fragmentId) => `${material.artifactId}:${material.revisionId}:${fragmentId}`,
    );
    name = "save_candidate";
    args = {
      name: "描述统计执行说明.md",
      text: `实际执行的描述统计输出为均值 ${actual.mean}、总和 ${actual.sum}。方法为 ${duplicates}，输出仅用于合成工程验收，科学适用性未核验。`,
      rootHandle: task.candidateRootHandle,
      sources: sourceKeys,
    };
    report.requests.push({ workflow: "analysis", tool: name, planId });
  } else if (count === 4) {
    const planId = tools[0]?.planId,
      duplicates = planMethods.get(planId);
    assert.ok(planId && duplicates);
    name = "submit_opinion";
    args = {
      name: "描述统计方法核查.md",
      text: "本意见仅核对合成数据与实际 Python 执行输出；不证明方法对真实研究适用，也不支持因果解释。",
      rootHandle: task.candidateRootHandle,
      sources: material.fragmentIds.map(
        (fragmentId) => `${material.artifactId}:${material.revisionId}:${fragmentId}`,
      ),
      verdict: "insufficient",
      publicReason: "Only the executed synthetic computation is checked; research validity remains unknown.",
      analysisRefs: [{ planId, artifactName: "statistics.json" }],
    };
    report.requests.push({ workflow: "analysis", tool: name, planId });
  } else {
    return null;
  }
  if (name === "propose_analysis") {
    const duplicates = args.method.duplicates;
    // The actual generated plan ID is only known after the Kernel returns it;
    // remember the most recently proposed method when parsing that reply.
    report.pendingDuplicates = duplicates;
  }
  return { id: `results-analysis-${count}`, name, arguments: args };
}

const server = createServer(async (request, response) => {
  try {
    let raw = "";
    for await (const chunk of request) raw += String(chunk);
    assert.equal(request.headers.authorization, "Bearer synthetic-ui-engineering-key");
    const body = JSON.parse(raw),
      userObjects = body.messages
        .filter((message) => message.role === "user")
        .map((message) => parseJson(message.content)),
      isResults = userObjects.some((value) => value?.workflow?.kind === "results_draft");
    assert.ok(String(body.model ?? "").includes("synthetic-model"));
    if (isResults && report.resultsWriterCompleted && runs.results &&
      body.messages.some((message) => containsExactIdentity(parseJson(message.content), runs.results))) {
      throw Error("resume_refused_to_replay_completed_results_writer");
    }
    let call = null;
    if (isResults) {
      assert.equal(JSON.stringify(body).includes(areaSource), false, "raw_input_rows_were_sent_to_writer");
      call = resultsProtocolReply(body);
      if (call?.name === "read_result") {
        const selected = userObjects
          .map((value) => value?.workflow?.config?.selectedSources?.[0])
          .find(Boolean);
        assert.ok(selected?.sourceId);
        report.resultReadCalls = (report.resultReadCalls ?? 0) + 1;
        report.resultSourceId = selected.sourceId;
      }
      report.requests.push({ workflow: "results_draft", tool: call?.name ?? "final" });
    } else {
      call = analysisProtocolReply(body);
      const tools = toolValues(body);
      if (call?.name === "execute_analysis" &&
        (report.completedAnalysisJobs ?? []).some((job) => job.planId === call.arguments.planId))
        throw Error("resume_refused_to_replay_settled_successful_analysis_job");
      if (call?.name === "propose_analysis") {
        // On the next turn toolValues[0] contains the plan ID and this method
        // map is populated below from that actual Kernel reply.
      } else if (tools[0]?.planId && report.pendingDuplicates && !planMethods.has(tools[0].planId)) {
        planMethods.set(tools[0].planId, report.pendingDuplicates);
        delete report.pendingDuplicates;
      }
    }
    const delta = call
      ? {
          tool_calls: [
            {
              index: 0,
              id: call.id,
              type: "function",
              function: {
                name: call.name,
                arguments: JSON.stringify(call.arguments),
              },
            },
          ],
        }
      : { content: isResults ? "Results candidate is saved for user editing and Review." : "Analysis candidates await user Review." };
    const chunk = (value, finishReason) =>
      `data: ${JSON.stringify({ id: "synthetic-results", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta: value, finish_reason: finishReason }] })}\n\n`;
    await checkpoint(report.stage);
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(chunk(delta, null));
    response.end(`${chunk({}, call ? "tool_calls" : "stop")}data: [DONE]\n\n`);
  } catch (error) {
    fixtureError = String(error);
    errors.push(`protocol:${fixtureError}`);
    response.destroy();
  }
});
server.listen(resuming ? previous.serverPort : 0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`,
  env = { ...process.env };
report.serverPort = server.address().port;
await checkpoint(report.stage);
delete env.ELECTRON_RUN_AS_NODE;
const options = {
  chromiumSandbox: true,
  executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"),
  args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"],
  env,
};
const shutdown = async () => {
  if (app) {
    try {
      const process = app.process();
      if (process.exitCode === null && process.signalCode === null) process.kill();
    } catch {
      // Electron may have exited while a failed launch was being diagnosed.
    }
    await app.close().catch(() => {});
    app = undefined;
  }
};
const launch = async () => {
  app = await _electron.launch(options);
  app.process().stderr?.on("data", (chunk) => {
    report.electronStderr = `${report.electronStderr ?? ""}${chunk.toString()}`.slice(-12000);
  });
  app.process().on("exit", (code, signal) => {
    report.electronExit = { code, signal };
  });
  app.on("window", (window) => {
    report.electronWindows = [...(report.electronWindows ?? []), { url: window.url() }];
    window.on("pageerror", (error) => errors.push(`window:${window.url()}:${error.message}`));
    window.on("console", (message) => {
      if (message.type() === "error") errors.push(`console:${window.url()}:${message.text()}`);
    });
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  page.on("pageerror", (error) => errors.push(`renderer:${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console:${page.url()}:${message.text()}`);
  });
  try {
    await page.waitForFunction(() => Boolean(window.sestinaDesktop), { timeout: 25000 });
  } catch (error) {
    report.launchDiagnosis = {
      url: page.url(),
      title: await page.title().catch(() => "unavailable"),
      body: await page.locator("body").innerText().catch(() => "unavailable"),
      windows: app.windows().map((window) => window.url()),
      process: (() => {
        try {
          const child = app.process();
          return { exitCode: child.exitCode, signalCode: child.signalCode, killed: child.killed };
        } catch { return "process_unavailable"; }
      })(),
    };
    throw error;
  }
  if (await page.getByRole("button", { name: "中文", exact: true }).count())
    await page.getByRole("button", { name: "中文", exact: true }).click();
};
const command = async (action, input) =>
  page.evaluate(async ({ action, input }) => {
    const session = (await window.sestinaDesktop.methods.kernelStatus()).value,
      request = {
        action,
        projectId: session.projectId,
        sessionGeneration: session.sessionGeneration,
        ...(action === "read" ? { reviewId: input } : input ? { input } : {}),
      },
      result = await window.sestinaDesktop.commands[action](request);
    if (!result.ok) throw Error(JSON.stringify(result.error));
    return result.value;
  }, { action, input });
const shot = async (name, target = page) => {
  await target.evaluate(() => new Promise((resolveFrame) => requestAnimationFrame(() => requestAnimationFrame(resolveFrame))));
  await target.waitForTimeout(120);
  const png = await app.evaluate(async ({ BrowserWindow }, url) =>
    (await BrowserWindow.getAllWindows().find((window) => window.webContents.getURL() === url).capturePage()).toPNG().toString("base64"), target.url());
  const path = join(area, `${name}.png`);
  await writeFile(path, Buffer.from(png, "base64"));
  report.screenshots.push(path);
};
const trusted = async (trigger, required, name, cancel = false, waitForNext = false) => {
  const modalPromise = app.waitForEvent("window");
  await trigger();
  const modal = await modalPromise;
  await modal.waitForURL(/trusted-preview\.html$/);
  for (const value of required) await expect(modal.locator("pre")).toContainText(value);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  if (name) await shot(name, modal);
  const next = waitForNext ? app.waitForEvent("window") : undefined;
  await modal.locator(cancel ? "#cancel" : "#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
  return next;
};
const selectProject = async (create) => {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  if (create) {
    await page.getByText("在此文件夹创建项目", { exact: true }).click();
    await page.getByLabel("项目名称", { exact: true }).fill("合成描述统计与Results联动");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建项目", exact: true }).click();
  } else await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("heading", { name: "今日 / 审议", exact: true })).toBeVisible({ timeout: 60000 });
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible({ timeout: 60000 });
  const expectedProjectId = previous?.resumeDiagnostics?.session?.projectId;
  await expect.poll(async () => {
    try {
      const status = await page.evaluate(() => window.sestinaDesktop.methods.kernelStatus());
      if (!status.ok || !status.value.projectId) return false;
      report.selectProjectDiagnostics = {
        projectId: status.value.projectId,
        sessionGeneration: status.value.sessionGeneration,
      };
      if (expectedProjectId && status.value.projectId !== expectedProjectId) return false;
      // Use the same public command wrapper as the rest of this harness. This
      // also waits for persisted runs to become readable after project open.
      await command("agent_list");
      return true;
    } catch {
      return false;
    }
  }, { timeout: 90000, intervals: [250, 500, 1000] }).toBe(true);
  await checkpoint("project-ready");
};
const addAnalysisInput = async () => {
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, inputPath);
  await page.getByRole("button", { name: "选择本地文件", exact: true }).click();
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), ["描述统计合成数据.json"], "analysis-input-adoption");
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
};
const openPiSettings = async () => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const connectionDetails = page.locator("details").filter({ hasText: "外部助手接入与能力" }).first();
  const piCard = page.getByRole("region", { name: "Pi CLI", exact: true });
  await expect(connectionDetails).toHaveCount(1);
  if (!(await connectionDetails.evaluate((element) => element.open)))
    await connectionDetails.locator("summary").click();
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
  await expect(piCard).toBeVisible({ timeout: 90000 });
};
const configurePi = async (alreadyOpen = false) => {
  if (!alreadyOpen) await openPiSettings();
  const card = page.getByRole("region", { name: "Pi CLI", exact: true });
  await card.getByRole("button", { name: "选择用于候选交接", exact: true }).click();
  await page.getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true }).fill(join(root, "apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  await trusted(() => card.getByRole("button", { name: "探测可用协议（不调用模型）", exact: true }).click(), ["pi-cli"], "pi-probe");
  await expect(card).toContainText("运行时可用，认证未配置", { timeout: 60000 });
  await card.getByText("本次会话的网络与 API 凭证", { exact: true }).click();
  await card.getByLabel("允许一个明确接收方（或本地合成服务）", { exact: true }).check();
  await card.getByLabel("接收方来源（不含路径）", { exact: true }).fill(origin);
  await card.getByLabel("请求模型标识（实际模型未经核验）", { exact: true }).fill("synthetic-model");
  await card.getByLabel("最长连接窗口（毫秒，1–300000）", { exact: true }).fill("300000");
  await card.getByLabel("在独立原生窗口输入自己的 API 密钥（当前联网配方必需）", { exact: true }).check();
  const keyWindow = await trusted(() => card.getByRole("button", { name: "原生确认后使用此会话配置", exact: true }).click(), ["本地合成工程服务"], "pi-session", false, true);
  const keyDialog = await keyWindow;
  await keyDialog.waitForURL(/trusted-preview\.html$/);
  await keyDialog.getByLabel("API 密钥", { exact: true }).fill("synthetic-ui-engineering-key");
  await keyDialog.locator("#confirm").click();
  await expect(card).toContainText("可运行（任务须批准）", { timeout: 90000 });
  await card.getByRole("button", { name: "选为任务执行 Host（需单独授权与能力核验）", exact: true }).click();
};
const saveAnalysisTask = async (goal) => {
  const input = page.getByLabel("待核查论断或任务目标", { exact: true });
  if (!(await input.isVisible())) await page.getByText("建立新的研究任务或调整材料选择", { exact: true }).click();
  await expect(page.getByText(/新任务执行身份：pi-cli/)).toBeVisible();
  await input.fill(goal);
  await page.getByRole("group", { name: "建立任务", exact: true }).getByLabel("描述统计合成数据.json · 当前版本", { exact: true }).check();
  await page.getByLabel("请求授权方式", { exact: true }).selectOption("delegated_task");
  await page.getByLabel("允许 Pi 提出任务内分析方案（具体方案另行确认）", { exact: true }).check();
  await page.getByRole("button", { name: "保存任务草稿", exact: true }).click();
  await expect.poll(async () => (await command("agent_list")).some((run) => run.goal === goal), { timeout: 30000 }).toBe(true);
  return (await command("agent_list")).find((run) => run.goal === goal);
};
const selectRun = async (run) => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const buttons = page.getByRole("region", { name: "研究任务", exact: true }).locator(":scope > ul > li > button");
  const rows = await command("agent_list"), index = rows.findIndex((item) => item.id === run.id);
  assert.ok(index >= 0, "run_not_in_task_list");
  await buttons.nth(index).click();
  await expect(page.getByRole("heading", { name: run.goal, exact: true })).toBeVisible();
};
const executeAnalysis = async (goal, ordinal, existingRun) => {
  report.stage = `analysis-${ordinal}-plan`;
  const run = existingRun ?? await saveAnalysisTask(goal);
  runs[`analysis${ordinal}`] = run.id;
  if (!existingRun) {
    await trusted(() => page.getByRole("button", { name: "批准任务范围", exact: true }).click(), ["propose_analysis", "execute_analysis", "read_analysis"], `analysis-${ordinal}-scope`);
    await page.getByRole("button", { name: "开始任务", exact: true }).click();
  } else {
    await selectRun(run);
    assert.equal((await command("agent_read", { runId: run.id })).run.status, "paused", "resume_only_a_waiting_plan_without_replaying_provider_work");
  }
  await expect.poll(async () => (await command("agent_read", { runId: run.id })).run.status, { timeout: 90000, intervals: [1000, 2000] }).toBe("paused");
  const planned = await command("agent_analysis_plans", { runId: run.id });
  assert.equal(planned.length, 1);
  const duplicateRule = planned[0].plan.request.method.duplicates;
  assert.equal(duplicateRule, ordinal === 1 ? "subject_group_value_keep_first" : "keep_all");
  runs[`plan${ordinal}`] = planned[0].plan.planId;
  const available = await command("workflow_results_sources", {});
  assert.equal(
    available.sources.some((source) => source.ref.runId === run.id && source.ref.planId === runs[`plan${ordinal}`]),
    false,
    "unexecuted_plan_must_not_be_selectable_as_a_results_source",
  );
  if (runs.legacyAnalysis) {
    assert.equal(
      available.sources.some((source) => source.ref.runId === runs.legacyAnalysis && source.ref.planId === runs.legacyPlan),
      false,
      "legacy_approved_but_unexecuted_plan_must_remain_unselectable",
    );
    report.legacyUnexecutedPlan.selectableAfterFreshSession = false;
  }
  report.unexecutedPlanExcluded = true;
  await checkpoint(`analysis${ordinal}-plan-ready`);
  const planPanel = page.getByRole("region", { name: "任务内分析", exact: true });
  await expect(planPanel).toContainText(duplicateRule);
  if (planned[0].approved) {
    await expect(page.getByRole("button", { name: "核验并继续", exact: true })).toBeVisible();
    const previousRequestCount = report.requests.length;
    await page.getByRole("button", { name: "核验并继续", exact: true }).click();
    try {
      await expect.poll(async () => {
        const detail = await command("agent_read", { runId: run.id });
        return detail.run.status === "running" || detail.run.status === "completed" ||
          detail.budget.analysis.jobs > 0 || report.requests.length > previousRequestCount;
      }, { timeout: 45000, intervals: [250, 500, 1000] }).toBe(true);
    } catch (error) {
      const [detail, refreshedPlans] = await Promise.all([
        command("agent_read", { runId: run.id }).catch((readError) => ({ readError: String(readError) })),
        command("agent_analysis_plans", { runId: run.id }).catch((planError) => ({ planError: String(planError) })),
      ]);
      report.resumeNoProgress = {
        status: detail.run?.status,
        lastError: detail.run?.lastError,
        budget: detail.budget?.analysis,
        plan: refreshedPlans[0]?.plan ? {
          approved: refreshedPlans[0].approved,
          current: refreshedPlans[0].current,
          execution: refreshedPlans[0].team?.execution ?? refreshedPlans[0].execution,
        } : refreshedPlans.planError,
        requestsAdded: report.requests.length - previousRequestCount,
        visible: await page.locator("body").innerText().catch(() => "unavailable"),
      };
      await checkpoint(`analysis${ordinal}-resume-no-progress`);
      throw new Error(`analysis_resume_made_no_progress:${JSON.stringify(report.resumeNoProgress)}`, { cause: error });
    }
  } else {
    await trusted(() => page.getByRole("button", { name: "确认分析方案并继续", exact: true }).click(), ["statistics.json", "本次仅批准本地执行"], `analysis-${ordinal}-approval`);
  }
  await expect.poll(async () => (await command("agent_read", { runId: run.id })).run.status, { timeout: 120000, intervals: [1000, 2000] }).toBe("completed");
  const detail = await command("agent_read", { runId: run.id });
  assert.equal(detail.budget.analysis.jobs, 1);
  assert.equal(detail.budget.analysis.unknownJobs, 0);
  await recordSettledAnalysisJob(ordinal, run.id, runs[`plan${ordinal}`], detail);
  runs[`analysis${ordinal}`] = run.id;
  await checkpoint(`analysis${ordinal}-complete`);
  return run;
};
const runCreated = async (kind, goal) => {
  await expect.poll(async () => (await command("agent_list")).some((run) => run.scope.workflow?.kind === kind && run.goal === goal), { timeout: 30000 }).toBe(true);
  const run = (await command("agent_list")).find((item) => item.scope.workflow?.kind === kind && item.goal === goal);
  assert.ok(run);
  await trusted(() => page.getByRole("button", { name: "批准任务范围", exact: true }).click(), ["read_result", "save_candidate"], "results-scope");
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect.poll(async () => (await command("agent_read", { runId: run.id })).run.status, { timeout: 180000, intervals: [1000, 2000] }).toBe("completed");
  const workflow = await command("workflow_read", { runId: run.id, offset: 0, limit: 20 });
  assert.ok(workflow.results.some((candidate) => candidate.kind === "results_draft"));
  assert.equal(errors.length, 0, JSON.stringify(errors));
  if (kind === "results_draft") {
    runs.results = run.id;
    report.resultsWriterCompleted = true;
    await checkpoint("results-writer-complete");
  }
  return run;
};
const resultsPanel = () => page.locator("section.results-draft");
const openResultsEditor = async () => {
  const panel = resultsPanel();
  if (!(await panel.getByLabel("结果表（完整口径块）", { exact: true }).count())) {
    await panel.getByRole("button", { name: "打开结果表／Results 编辑", exact: true }).click();
    await expect(panel.getByLabel("结果表（完整口径块）", { exact: true })).toBeVisible();
  }
  return panel;
};
const reviewResults = async (panel, reason, name, expectedEffect) => {
  await panel.getByLabel("Results 采纳理由", { exact: true }).fill(reason);
  await panel.getByRole("button", { name: "将 Results 送入正式审议", exact: true }).click();
  await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const review = (await command("read", reviewId)).review,
    effect = review.effectDraft?.payload ?? review.effectDraft;
  assert.equal(review.status, "manifest_confirmed", "results_review_must_be_prepared_and_manifest_confirmed_before_effect_confirmation");
  assert.ok(expectedEffect, "results_review_effect_expectation_required");
  assert.equal(effect?.kind, expectedEffect.kind, "results_review_effect_kind_must_match_target");
  if (expectedEffect.kind === "append_revision") {
    assert.ok(expectedEffect.expectedCurrentRevision, "append_revision_requires_frozen_current_revision");
    assert.equal(effect.expectedCurrentRevision, expectedEffect.expectedCurrentRevision);
    assert.equal(effect.artifactId, expectedEffect.artifactId);
  } else assert.equal(expectedEffect.kind, "register_material");
  const confirmationText = expectedEffect.kind === "append_revision"
    ? [effect.kind, expectedEffect.expectedCurrentRevision]
    : [effect.kind];
  await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click(), confirmationText, name);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  return reviewId;
};
const exportAt = async (panel, index, path) => {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, path);
  await panel.getByRole("button", { name: "导出 Results Markdown", exact: true }).nth(index).click();
  await expect.poll(async () => {
    try { return (await readFile(path)).length > 0; } catch { return false; }
  }).toBe(true);
  return readFile(path, "utf8");
};
const pickAnalysisSource = async (run, planId, sourceId) => {
  await selectRun(run);
  const analysis = page.getByRole("region", { name: "任务内分析", exact: true });
  const selectButton = analysis.getByRole("button", { name: "为此分析选择 Results 输出", exact: true });
  if (!(await selectButton.count())) {
    // Completed analysis plans are intentionally collapsed in the Room. Open
    // the exact saved plan before using its source-selection action.
    const planDetails = analysis.locator("details").filter({ hasText: "分析方案 1" }).first();
    await expect(planDetails).toBeVisible();
    await planDetails.locator("summary").click();
  }
  await expect(selectButton).toBeVisible();
  await selectButton.click();
  const input = page.locator(".results-workflow");
  await expect(input).toBeVisible();
  await expect(input.getByLabel("选择分析作业和输出", { exact: true })).toHaveValue(sourceId);
  const selected = (await command("workflow_results_sources", {})).sources.find((source) => source.sourceId === sourceId);
  assert.equal(selected?.ref.runId, run.id, "selected_source_must_belong_to_the_selected_run");
  assert.equal(selected?.ref.planId, planId, "selected_source_must_match_the_exact_approved_plan");
  return input;
};
const appearanceSweep = async (phase) => {
  const rootPanel = resultsPanel();
  for (const english of [false, true]) {
    await page.getByRole("button", { name: english ? "EN" : "中文", exact: true }).click();
    for (const [theme, zh, enLabel] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 1000));
      await page.getByRole("button", { name: english ? "Appearance" : "外观", exact: true }).click();
      await page.getByRole("radio", { name: english ? enLabel : zh, exact: true }).check();
      await page.getByRole("button", { name: english ? "Apply appearance" : "应用外观", exact: true }).click();
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      const editor = english ? "Results table (complete result block)" : "结果表（完整口径块）",
        interp = english ? "Proposed interpretation" : "解释候选";
      await expect(rootPanel.getByLabel(editor, { exact: true })).toBeVisible();
      await expect(rootPanel.getByLabel(interp, { exact: true })).toHaveValue(/作者改写/);
      if (phase === "b") {
        await expect(rootPanel.getByLabel(editor, { exact: true })).toHaveValue(/9\.2/);
        await expect(rootPanel.getByLabel(editor, { exact: true })).toHaveValue(/46/);
        await expect(rootPanel.getByLabel(english ? "Observations" : "观察结果", { exact: true })).toHaveValue(report.originalObservation);
        await expect(rootPanel.getByLabel(english ? "Limitations" : "局限说明", { exact: true })).toHaveValue(report.preservedLimitations);
        const interpretationField = rootPanel.getByLabel(interp, { exact: true }).locator("xpath=ancestor::fieldset[1]"),
          observationField = rootPanel.getByLabel(english ? "Observations" : "观察结果", { exact: true }).locator("xpath=ancestor::fieldset[1]"),
          limitationsField = rootPanel.getByLabel(english ? "Limitations" : "局限说明", { exact: true }).locator("xpath=ancestor::fieldset[1]");
        await expect(interpretationField.locator("legend")).toContainText(english ? "Author review required" : "需要作者复核");
        await expect(observationField.locator("legend")).toContainText(english ? "Author review required" : "需要作者复核");
        await expect(limitationsField.locator("legend")).toContainText(english ? "Author review required" : "需要作者复核");
      }
      await rootPanel.getByLabel(interp, { exact: true }).scrollIntoViewIfNeeded();
      await shot(`results-${phase}-${english ? "en" : "zh"}-${theme}-200`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), `horizontal_overflow_${english}_${theme}`);
      await rootPanel.getByLabel(interp, { exact: true }).focus();
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement !== document.body));
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await page.getByRole("radio", { name: "浅色", exact: true }).check();
  await page.getByRole("button", { name: "应用外观", exact: true }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000));
};

try {
  await launch();
  await selectProject(!resuming);
  if (process.env.SESTINA_RESULTS_READONLY === "1") {
    const runsNow = await command("agent_list"),
      resultsRun = runsNow.find((run) =>
        run.scope.workflow?.kind === "results_draft" && run.goal === "报告同一合成样本的描述统计及分组差异，保留规则和缺失值口径；观察与解释分开。",
      );
    let resultsDetail, workflowRead, workflowReadError;
    if (resultsRun) {
      resultsDetail = await command("agent_read", { runId: resultsRun.id });
      try {
        workflowRead = await command("workflow_read", { runId: resultsRun.id, offset: 0, limit: 20 });
      } catch (error) {
        workflowReadError = String(error);
      }
    }
    report.resultsWriterDiagnostic = {
      run: resultsRun ? {
        id: resultsRun.id,
        status: resultsDetail.run.status,
        lastError: resultsDetail.run.lastError,
        budget: resultsDetail.budget,
      } : null,
      attempts: (resultsDetail?.records ?? []).filter((record) => record.kind === "attempt").map((record) => ({
        id: record.id,
        taskId: record.taskId,
        agentId: record.agentId,
        requestId: record.payload.requestId,
        state: record.payload.state,
        errorCode: record.payload.errorCode,
        type: record.payload.type,
      })),
      tasks: (resultsDetail?.records ?? []).filter((record) => record.kind === "task").map((record) => ({
        id: record.id,
        state: record.payload.state,
        waiting: record.payload.waiting,
        purpose: record.payload.purpose,
        outputIds: record.payload.outputIds,
      })),
      candidates: (resultsDetail?.records ?? []).filter((record) => record.kind === "candidate").map((record) => ({
        id: record.id,
        name: record.payload.name,
        state: record.payload.state,
      })),
      workflowResults: workflowRead?.results?.map((result) => ({ kind: result.kind, id: result.id })) ?? null,
      workflowReadError,
    };
    const diagnosticPath = join(area, "results-status-diagnostic.json");
    await writeFile(diagnosticPath, JSON.stringify(report.resultsWriterDiagnostic, null, 2));
    await shutdown();
    server.closeAllConnections();
    await new Promise((resolveClose) => server.close(resolveClose));
    console.log(diagnosticPath);
    process.exit(0);
  }
  if (diagnosticOnly) {
    const runId = runs.analysis1;
    assert.ok(runId, "diagnostic_requires_saved_analysis_run");
    const plans = await command("agent_analysis_plans", { runId }),
      sources = await command("workflow_results_sources", {}),
      detail = await command("agent_read", { runId }).catch((error) => ({ readError: String(error) }));
    const diagnosticPlanId = plans[0]?.plan.planId,
      analysisJobAttempt = (detail.records ?? []).find((record) =>
        record.kind === "attempt" && record.payload.requestId === `analysis:${diagnosticPlanId}`,
      ),
      jobResult = analysisJobAttempt?.payload.result,
      jobOutcome = jobResult?.outcome,
      jobManifest = jobResult?.manifest;
    let savedExecutionManifest, savedStatisticsOutput;
    if (diagnosticPlanId) {
      try {
        const manifestFile = await command("agent_candidate", {
          runId,
          candidateId: `analysis-manifest:${diagnosticPlanId}`,
          offset: 0,
          limit: 12000,
        });
        savedExecutionManifest = parseJson(manifestFile.text);
      } catch (error) {
        savedExecutionManifest = { readError: String(error) };
      }
      try {
        const statisticsFile = await command("agent_candidate", {
          runId,
          candidateId: `analysis-file:${diagnosticPlanId}:statistics.json`,
          offset: 0,
          limit: 12000,
        });
        savedStatisticsOutput = statisticsFile.text;
      } catch (error) {
        savedStatisticsOutput = { readError: String(error) };
      }
    }
    report.resumeDiagnostics = {
      run: {
        id: detail.run?.id,
        status: detail.run?.status,
        goalRevision: detail.run?.goalRevision,
        grantRevision: detail.run?.grantRevision,
        revocationEpoch: detail.run?.revocationEpoch,
        runEpoch: detail.run?.runEpoch,
        lastError: detail.run?.lastError,
        readError: detail.readError,
      },
      grant: detail.grant,
      budget: detail.budget,
      attempts: (detail.records ?? []).filter((record) => record.kind === "attempt").map((record) => ({
        id: record.id,
        taskId: record.taskId,
        agentId: record.agentId,
        requestId: record.payload.requestId,
        state: record.payload.state,
        errorCode: record.payload.errorCode,
        stale: record.payload.stale,
        type: record.payload.type,
      })),
      tasks: (detail.records ?? []).filter((record) => record.kind === "task").map((record) => ({
        id: record.id,
        state: record.payload.state,
        waiting: record.payload.waiting,
        purpose: record.payload.purpose,
        outputIds: record.payload.outputIds,
      })),
      plans: plans.map((row) => ({
        planId: row.plan.planId,
        approved: row.approved,
        current: row.current,
        planDigest: row.planDigest,
        codeDigest: row.plan.codeDigest,
        method: row.plan.request.method,
        execution: row.team?.execution ?? row.execution,
      })),
      analysisJobAttempt: analysisJobAttempt ? {
        id: analysisJobAttempt.id,
        requestId: analysisJobAttempt.payload.requestId,
        state: analysisJobAttempt.payload.state,
        errorCode: analysisJobAttempt.payload.errorCode,
        inputName: analysisJobAttempt.payload.input?.name,
        elapsedMs: jobResult?.elapsedMs,
        outcome: jobOutcome ? {
          status: jobOutcome.status,
          reason: jobOutcome.reason,
          exitCode: jobOutcome.exitCode,
          backend: jobOutcome.backend,
          processedRows: jobOutcome.processedRows,
          inputRows: jobOutcome.inputRows,
          unprocessedRows: jobOutcome.unprocessedRows,
          safeLog: jobOutcome.safeLog,
          artifacts: (jobOutcome.artifacts ?? []).map((artifact) => ({ name: artifact.name, digest: artifact.digest, bytes: artifact.bytes })),
          executionEvidence: jobOutcome.executionEvidence,
          isolationEvidence: jobOutcome.isolationEvidence,
        } : null,
        manifest: jobManifest ? {
          status: jobManifest.status,
          exitCode: jobManifest.exitCode,
          safeLog: jobManifest.safeLog,
          unfinishedSteps: jobManifest.unfinishedSteps,
          executionIdentity: jobManifest.executionIdentity,
          artifacts: jobManifest.artifacts,
        } : null,
      } : null,
      savedExecutionManifest: savedExecutionManifest ? {
        schemaVersion: savedExecutionManifest.schemaVersion,
        status: savedExecutionManifest.status,
        exitCode: savedExecutionManifest.exitCode,
        backend: savedExecutionManifest.identity?.backend,
        environment: savedExecutionManifest.identity?.environment,
        profileDigest: savedExecutionManifest.identity?.environment?.profileDigest ?? savedExecutionManifest.profileDigest,
        identity: savedExecutionManifest.identity,
        safeLog: savedExecutionManifest.safeLog,
        unfinishedSteps: savedExecutionManifest.unfinishedSteps,
        executionIdentity: savedExecutionManifest.executionIdentity,
        artifacts: savedExecutionManifest.artifacts,
        readError: savedExecutionManifest.readError,
      } : null,
      savedStatisticsOutput,
      session: await page.evaluate(async () => (await window.sestinaDesktop.methods.kernelStatus()).value),
      selectableSourcesForRun: sources.sources.filter((source) => source.ref.runId === runId).map((source) => ({
        sourceId: source.sourceId,
        planId: source.ref.planId,
        outputDigest: source.ref.output.digest,
      })),
    };
    report.stage = "diagnostic-only";
    await writeFile(reportPath, JSON.stringify(report, null, 2));
    await shutdown();
    server.closeAllConnections();
    await new Promise((resolveClose) => server.close(resolveClose));
    console.log(reportPath);
    process.exit(0);
  }
  if (resuming) {
    let persistedWriterProof;
    try {
      persistedWriterProof = JSON.parse(await readFile(join(area, "results-status-diagnostic.json"), "utf8"));
    } catch { /* A prior stage may not have needed a separate status proof. */ }
    const savedWriter = previous?.resultsWriterDiagnostic?.workflowResults?.some((result) => result.kind === "results_draft")
        ? previous.resultsWriterDiagnostic
        : persistedWriterProof,
      validSavedCandidateResume = previous?.stage === "project-ready" &&
        typeof previous?.runs?.results === "string" &&
        previous?.resultsCandidateSaved === true &&
        typeof previous?.resultsCandidateId === "string" &&
        savedWriter?.run?.id === previous.runs.results &&
        savedWriter?.run?.status === "paused" &&
        savedWriter?.run?.budget?.unknownRequests === 0 &&
        savedWriter?.run?.budget?.inFlight === 0 &&
        savedWriter?.attempts?.length === 12 &&
        savedWriter.attempts.every((attempt) => attempt.state === "settled" && !attempt.errorCode) &&
        savedWriter.candidates?.some((candidate) => candidate.id === previous.resultsCandidateId && candidate.name.endsWith(".json")) &&
        savedWriter.workflowResults?.some((result) => result.kind === "results_draft");
    assert.ok(
      previous.stage === "project-ready"
        ? validSavedCandidateResume
        : [
        "analysis1-complete",
        "analysis-1-plan",
        "analysis1-plan-ready",
      "analysis1-uncertain-preserved",
      "analysis1-resume-no-progress",
      "diagnostic-only",
      "resume-host-session-checked",
      "legacy-plan-preserved",
      "results-writing-task",
      "results-writer-candidate-saved",
      "results-edit-and-first-adoption",
        "results-writer-complete",
        "results-v1-adopted",
        "appearance-qa-complete",
        "analysis2-complete",
        "analysis-2-plan",
        "analysis2-plan-ready",
      "explicit-new-result-comparison",
      "export-and-reopen",
        "results-v2-adopted",
        "exports-complete",
        "visual-acceptance-complete",
        "complete",
      ].includes(previous.stage),
      `resume_refused_at_non_ui_checkpoint:${previous.stage}`,
    );
    if (previous.stage === "project-ready" && validSavedCandidateResume) {
      const liveWriter = await command("agent_read", { runId: previous.runs.results }),
        liveCandidate = (liveWriter.records ?? []).find((record) =>
          record.kind === "candidate" && record.id === previous.resultsCandidateId && record.payload.name.endsWith(".json"),
        ),
        liveWorkflow = await command("workflow_read", { runId: previous.runs.results, offset: 0, limit: 20 });
      assert.equal(liveWriter.run.status, "paused");
      assert.equal(liveWriter.budget.unknownRequests, 0);
      assert.equal(liveWriter.budget.inFlight, 0);
      assert.ok(liveCandidate, "live_saved_results_candidate_must_match_exact_reported_id");
      assert.ok(liveWorkflow.results.some((result) => result.kind === "results_draft"),
        "live_workflow_read_must_confirm_the_saved_results_draft");
      report.liveSavedCandidateResumeVerified = true;
    }
    if (!runs.analysis2 || !runs.results) {
      await openPiSettings();
      const piPanel = page.getByRole("region", { name: "Pi CLI", exact: true }),
        piText = await piPanel.innerText().catch(() => "");
      report.resumePiPanel = piText.slice(0, 5000);
      await checkpoint("resume-host-session-checked");
      if (!/已配置，仅本次项目会话有效|configured for this project session/i.test(piText)) {
        await configurePi(true);
      } else {
        // The in-memory Host session can survive a Room navigation while the
        // AgentTaskPanel React state resets to its embedded default. Re-select
        // the already-configured Pi as execution Host without rotating the
        // credential or re-running discovery.
        await piPanel.getByRole("button", {
          name: "选为任务执行 Host（需单独授权与能力核验）",
          exact: true,
        }).click();
      }
    }
  } else {
    await addAnalysisInput();
    await configurePi();
  }

  let analysisGoal1 = report.analysisGoal1 ?? (report.newAuthorizationSession
      ? "Results验收新授权任务一：按首次出现规则去重，排除缺失值并报告总体与分组描述统计"
      : "对合成数据按首次出现规则去重，排除缺失值并报告总体与分组描述统计"),
    analysisGoal2 = report.newAuthorizationSession
      ? "Results验收新授权任务二：改变规则为保留全部重复记录，排除缺失值并报告总体与分组描述统计"
      : "已改变去重规则为保留全部重复记录；请使用已有分析批准路径重新执行",
    resultGoal = "报告同一合成样本的描述统计及分组差异，保留规则和缺失值口径；观察与解释分开。";
  if (resuming && runs.analysis1 && !report.analysis1Budget) {
    const priorFirst = await command("agent_read", { runId: runs.analysis1 });
    if (priorFirst.run.status === "uncertain") {
      const priorPlans = await command("agent_analysis_plans", { runId: runs.analysis1 }),
        priorPlan = priorPlans.find((row) => row.plan.planId === runs.plan1),
        priorExecution = priorPlan?.team?.execution ?? priorPlan?.execution;
      assert.ok(priorPlan, "uncertain_prior_plan_must_remain_inspectable");
      assert.equal(priorExecution?.state, "settled", "uncertain_prior_analysis_attempt_must_be_settled");
      assert.equal(priorExecution?.outcome, "not_executed", "uncertain_prior_attempt_must_not_be_counted_as_python");
      assert.deepEqual(priorExecution?.artifacts, [], "not_executed_prior_attempt_must_have_no_output_artifacts");
      assert.equal(priorFirst.budget.analysis.unknownJobs, 0, "unknown_provider_attempt_must_not_be_misreported_as_python");
      report.uncertainAnalysisRuns ??= [];
      if (!report.uncertainAnalysisRuns.some((item) => item.runId === runs.analysis1))
        report.uncertainAnalysisRuns.push({
          runId: runs.analysis1,
          planId: runs.plan1,
          status: priorFirst.run.status,
          analysisJobs: priorFirst.budget.analysis.jobs,
          executionState: priorExecution.state,
          executionOutcome: priorExecution.outcome,
          unknownJobs: priorFirst.budget.analysis.unknownJobs,
          lastError: priorFirst.run.lastError,
        });
      const priorSources = await command("workflow_results_sources", {});
      assert.equal(priorSources.sources.some((source) => source.ref.runId === runs.analysis1), false,
        "uncertain_provider_attempt_must_not_become_a_results_source");
      report.uncertainAnalysisRuns.find((item) => item.runId === runs.analysis1).selectableSourceIds = priorSources.sources
        .filter((source) => source.ref.runId === runs.analysis1)
        .map((source) => source.sourceId);
      runs.uncertainAnalysis1 = runs.analysis1;
      delete runs.analysis1;
      delete runs.plan1;
      analysisGoal1 = `${analysisGoal1}（新授权执行；前次请求未知并保留）`;
      report.analysisGoal1 = analysisGoal1;
      await checkpoint("analysis1-uncertain-preserved");
    }
  }
  const savedRuns = await command("agent_list");
  let first = runs.analysis1
    ? savedRuns.find((run) => run.id === runs.analysis1)
    : savedRuns.find((run) => run.goal === analysisGoal1);
  if (first && !runs.analysis1) {
    const detail = await command("agent_read", { runId: first.id });
    if (detail.run.status === "paused" && detail.budget.analysis.jobs === 0 && detail.budget.analysis.unknownJobs === 0) {
      runs.analysis1 = first.id;
      first = await executeAnalysis(analysisGoal1, 1, first);
    } else if (detail.run.status !== "completed" || detail.budget.analysis.jobs !== 1 || detail.budget.analysis.unknownJobs !== 0)
      throw Error("resume_refused_to_repeat_or_continue_an_incomplete_first_analysis");
    else {
      runs.analysis1 = first.id;
      const plans = await command("agent_analysis_plans", { runId: first.id });
      assert.equal(plans.length, 1);
      runs.plan1 = plans[0].plan.planId;
      await checkpoint("analysis1-complete");
    }
  }
  if (!first) first = await executeAnalysis(analysisGoal1, 1);
  assert.ok(first);
  let firstDetail = await command("agent_read", { runId: first.id });
  if (firstDetail.run.status === "paused" && firstDetail.budget.analysis.jobs === 0 && firstDetail.budget.analysis.unknownJobs === 0)
    first = await executeAnalysis(analysisGoal1, 1, first);
  firstDetail = await command("agent_read", { runId: first.id });
  assert.equal(firstDetail.run.status, "completed");
  assert.equal(firstDetail.budget.analysis.jobs, 1);
  assert.equal(firstDetail.budget.analysis.unknownJobs, 0);
  report.pythonExecutions = firstDetail.budget.analysis.jobs;
  runs.analysis1 = first.id;
  await recordSettledAnalysisJob(1, first.id, runs.plan1, firstDetail);
  report.analysisRuns = [runs.analysis1];
  if (resuming && !runs.plan1) {
    const plans = await command("agent_analysis_plans", { runId: first.id });
    assert.equal(plans.length, 1);
    runs.plan1 = plans[0].plan.planId;
  }
  await checkpoint("analysis1-complete");

  const firstSources = await command("workflow_results_sources", {}),
    firstSource = firstSources.sources.find((source) => source.ref.runId === first.id);
  assert.ok(firstSource, "completed_first_result_not_selectable");
  assert.equal(firstSource.ref.sourceKind, "pi-analysis-job");
  assert.equal(firstSource.ref.planId, runs.plan1);
  if (runs.legacyAnalysis) {
    const [legacyDetail, legacyPlans] = await Promise.all([
      command("agent_read", { runId: runs.legacyAnalysis }),
      command("agent_analysis_plans", { runId: runs.legacyAnalysis }),
    ]);
    assert.equal(legacyDetail.run.status, "paused");
    assert.equal(legacyDetail.budget.analysis.jobs, 0);
    assert.equal(legacyDetail.budget.analysis.unknownJobs, 0);
    assert.equal(legacyPlans[0].plan.planId, runs.legacyPlan);
    assert.equal(legacyPlans[0].approved, true);
    assert.equal(firstSources.sources.some((source) => source.ref.runId === runs.legacyAnalysis), false);
    report.legacyUnexecutedPlan.selectableAfterFirstSuccess = false;
  }
  sourceIds.first = firstSource.sourceId;

  let resultsRun = runs.results
    ? savedRuns.find((run) => run.id === runs.results)
    : savedRuns.find((run) => run.scope.workflow?.kind === "results_draft" && run.goal === resultGoal);
  if (resultsRun && !runs.results) {
    const detail = await command("agent_read", { runId: resultsRun.id });
    if (detail.run.status !== "completed")
      throw Error("resume_refused_to_repeat_or_continue_an_incomplete_results_writer");
    runs.results = resultsRun.id;
    report.resultsWriterCompleted = true;
    const workflow = await command("workflow_read", { runId: resultsRun.id, offset: 0, limit: 20 });
    assert.ok(workflow.results.some((candidate) => candidate.kind === "results_draft"));
    await checkpoint("results-writer-complete");
  }
  if (!resultsRun) {
    assert.equal(firstSources.sources.length, 1, "only_the_actual_completed_analysis_should_be_selectable_before_B");
    report.stage = "results-writing-task";
    const resultsInput = await pickAnalysisSource(first, runs.plan1, sourceIds.first);
    await resultsInput.getByLabel("选择分析作业和输出", { exact: true }).selectOption(sourceIds.first);
    await resultsInput.getByLabel("Results 写作目标", { exact: true }).fill(resultGoal);
    await resultsInput.getByLabel("允许将所选统计结果、方法条件和字典用于本次写作外发", { exact: true }).check();
    await resultsInput.getByRole("button", { name: "核对结果写作外发内容", exact: true }).click();
    await expect(resultsInput.getByRole("region", { name: "结果写作外发预览", exact: true })).toBeVisible();
    const outbound = await resultsInput.getByRole("region", { name: "结果写作外发预览", exact: true }).innerText();
    assert.match(outbound, /statistics\.json/);
    assert.equal(outbound.includes(areaSource), false);
    // Host selection survives the project session, but the new-task form
    // defaults back to exact single-request mode after reopening the Room.
    await page.getByLabel("请求授权方式", { exact: true }).selectOption("delegated_task");
    await resultsInput.getByRole("button", { name: "创建 Results 写作任务", exact: true }).click();
    resultsRun = await runCreated("results_draft", resultGoal);
  }
  assert.ok(resultsRun);
  runs.results = resultsRun.id;
  const resultsRunDetail = await command("agent_read", { runId: resultsRun.id });
  assert.ok(["completed", "paused"].includes(resultsRunDetail.run.status));
  const savedResultsCandidate = (resultsRunDetail.records ?? []).find((record) =>
    record.kind === "candidate" && record.id === "candidate:tool:results-save-structured-candidate" && record.payload.name === "results-draft.json",
  );
  assert.ok(savedResultsCandidate, "writer_candidate_must_be_retained_before_editing");
  report.resultsCandidateSaved = true;
  report.resultsCandidateId = savedResultsCandidate.id;
  report.resultsWriterCompleted = resultsRunDetail.run.status === "completed";
  if (resultsRunDetail.run.status === "paused") {
    assert.equal(resultsRunDetail.budget.unknownRequests, 0);
    assert.equal(resultsRunDetail.budget.inFlight, 0);
  }
  const savedWorkflow = await command("workflow_read", { runId: resultsRun.id, offset: 0, limit: 20 });
  assert.ok(savedWorkflow.results.some((candidate) => candidate.kind === "results_draft"));
  assert.ok(report.resultReadCalls > 1, "writer_did_not_continue_across_paged_kernel_projection");

  let resultArtifact = artifacts.results
      ? (await command("materials")).artifacts.find((artifact) => artifact.id === artifacts.results)
      : undefined;
  if (!resultArtifact) {
    // Recover the exact artifact if a UI error occurred after Review committed
    // but before the progress checkpoint was written.
    resultArtifact = (await command("materials")).artifacts.find((artifact) =>
      artifact.revisions.some((revision) => revision.managedMaterial?.results?.runId === resultsRun.id),
    );
    if (resultArtifact) {
      artifacts.results = resultArtifact.id;
      report.firstAdoptedRevision = resultArtifact.activeRevisionId;
      const adoptedRun = runs.results;
      if (!report.userInterpretation && adoptedRun) {
        await selectRun(savedRuns.find((run) => run.id === adoptedRun));
        const recovered = await openResultsEditor();
        report.userInterpretation = await recovered.getByLabel("解释候选", { exact: true }).inputValue();
        report.originalObservation = await recovered.getByLabel("观察结果", { exact: true }).inputValue();
        report.preservedLimitations = await recovered.getByLabel("局限说明", { exact: true }).inputValue();
      }
      await checkpoint("results-v1-adopted");
    }
  }

  if (!resultArtifact) {
    report.stage = "results-edit-and-first-adoption";
    await selectRun(resultsRun);
    const draft = await openResultsEditor(),
      table = draft.getByLabel("结果表（完整口径块）", { exact: true }),
      observation = draft.getByLabel("观察结果", { exact: true }),
      interpretation = draft.getByLabel("解释候选", { exact: true }),
      limitations = draft.getByLabel("局限说明", { exact: true });
    await expect(table).toHaveValue(/9/);
    await expect(table).toHaveValue(/36/);
    await expect(table).toHaveValue(/15/);
    await expect(observation).toHaveValue(/mean was 9 among 4 observed values/);
    await expect(observation).not.toHaveValue(/\{\{result:/);
    report.originalObservation = await observation.inputValue();
    report.firstTable = await table.inputValue();
    await table.scrollIntoViewIfNeeded();
    await shot("results-a-table-visible");
    const actualTable = draft.getByRole("table"),
      overallRow = actualTable.getByRole("row").filter({ hasText: "总体" }),
      meanCell = overallRow.getByRole("cell").last();
    await meanCell.getByRole("button", { name: "9", exact: true }).click();
    const actualBasis = draft.getByText("所选数字的实际结果依据", { exact: true }).locator("xpath=ancestor::details[1]"),
      basisText = await actualBasis.locator("pre").innerText();
    assert.ok(basisText.includes(sourceIds.first), "numeric_cell_must_open_its_exact_selected_source");
    assert.ok(basisText.includes(runs.analysis1), "numeric_cell_must_open_its_original_run");
    assert.ok(basisText.includes("fdc97b1ca29d6d496418234d4a695af035c1c7c08fa4137fffd338f69bb85c1e"),
      "numeric_cell_must_open_its_exact_output_digest");
    await expect(actualBasis).toContainText("fdc97b1ca29d6d496418234d4a695af035c1c7c08fa4137fffd338f69bb85c1e");
    report.numericCellOpensExactResultEvidence = true;
    const tableField = table.locator("xpath=ancestor::fieldset[1]"),
      tableLegend = tableField.locator("legend"),
      changedMean = report.firstTable.replace(/\|\s*9(?:\.0+)?\s*\|/, "| 9.1 |");
    assert.notEqual(changedMean, report.firstTable, "synthetic_table_must_expose_the_bound_mean_cell");
    await expect(tableLegend).toContainText("与实际输出一致");
    await table.fill(changedMean);
    await expect(tableLegend).toContainText("用户编辑后待校准");
    await table.fill(report.firstTable);
    await expect(tableLegend).toContainText("与实际输出一致");
    report.manualBoundNumberEditImmediateCalibration = true;
    report.userInterpretation = `作者改写：该样本中 B 组的描述均值较高，但本观察不支持因果推断，也不代表目标总体。${" 保留研究者语境并等待复核。".repeat(24)}`;
    await interpretation.fill(report.userInterpretation);
    report.preservedLimitations = await limitations.inputValue();
    await draft.getByRole("button", { name: "保存 Results 草稿并查看完整差异", exact: true }).click();
    await expect(interpretation).toHaveValue(report.userInterpretation);
    await expect(draft.getByText("完整 Markdown 成果预览", { exact: true })).toBeVisible();
    report.manuscriptUserTextPreservedAfterSave = (await interpretation.inputValue()) === report.userInterpretation;
    artifacts.firstReviewId = await reviewResults(draft, "采纳首轮真实执行统计；保留作者解释和科学限制。", "results-review-v1", { kind: "register_material" });
    resultArtifact = (await command("materials")).artifacts.find((artifact) => artifact.revisions.some((revision) => revision.managedMaterial?.results?.runId === resultsRun.id));
    assert.ok(resultArtifact, "managed_results_material_missing_after_review");
    artifacts.results = resultArtifact.id;
    report.firstAdoptedRevision = resultArtifact.activeRevisionId;
    await checkpoint("results-v1-adopted");
  }
  assert.ok(resultArtifact);
  artifacts.results = resultArtifact.id;
  const firstManuscriptRun = resultsRun;
  await selectRun(firstManuscriptRun);
  let editor = await openResultsEditor();
  if (!report.userInterpretation) {
    report.userInterpretation = await editor.getByLabel("解释候选", { exact: true }).inputValue();
    report.originalObservation = await editor.getByLabel("观察结果", { exact: true }).inputValue();
    report.preservedLimitations = await editor.getByLabel("局限说明", { exact: true }).inputValue();
  }
  if (report.userInterpretation)
    await expect(editor.getByLabel("解释候选", { exact: true })).toHaveValue(report.userInterpretation);
  assert.ok(report.userInterpretation.startsWith("作者改写"), "adopted_manuscript_user_edit_missing");
  const firstExportPath = join(area, "Results-v1.md");
  try {
    exported.first = await readFile(firstExportPath, "utf8");
  } catch {
    await expect(editor.getByRole("button", { name: "导出 Results Markdown", exact: true })).toHaveCount(1);
    exported.first = await exportAt(editor, 0, firstExportPath);
  }
  assert.match(exported.first, /statistics\.json/);
  assert.match(exported.first, /9/);
  assert.ok(exported.first.includes(runs.analysis1));
  assert.match(exported.first, /\|/);
  if (!report.appearanceQaComplete) {
    await appearanceSweep("a");
    report.appearanceQaComplete = true;
    await checkpoint("appearance-qa-complete");
  }

  let second = runs.analysis2
    ? (await command("agent_list")).find((run) => run.id === runs.analysis2)
    : (await command("agent_list")).find((run) => run.goal === analysisGoal2);
  if (second && !runs.analysis2) {
    const detail = await command("agent_read", { runId: second.id });
    if (detail.run.status === "paused" && detail.budget.analysis.jobs === 0 && detail.budget.analysis.unknownJobs === 0) {
      runs.analysis2 = second.id;
      second = await executeAnalysis(analysisGoal2, 2, second);
    } else if (detail.run.status !== "completed" || detail.budget.analysis.jobs !== 1 || detail.budget.analysis.unknownJobs !== 0)
      throw Error("resume_refused_to_repeat_or_continue_an_incomplete_second_analysis");
    else {
      runs.analysis2 = second.id;
      const plans = await command("agent_analysis_plans", { runId: second.id });
      assert.equal(plans.length, 1);
      runs.plan2 = plans[0].plan.planId;
      await checkpoint("analysis2-complete");
    }
  }
  if (!second) second = await executeAnalysis(analysisGoal2, 2);
  else {
    const existingDetail = await command("agent_read", { runId: second.id });
    if (existingDetail.run.status === "paused" && existingDetail.budget.analysis.jobs === 0 && existingDetail.budget.analysis.unknownJobs === 0)
      second = await executeAnalysis(analysisGoal2, 2, second);
    else if (existingDetail.run.status !== "completed")
      throw Error("resume_refused_to_repeat_or_continue_an_unknown_second_analysis");
  }
  assert.ok(second);
  runs.analysis2 = second.id;
  const secondDetail = await command("agent_read", { runId: second.id });
  assert.equal(secondDetail.run.status, "completed");
  assert.equal(firstDetail.budget.analysis.jobs + secondDetail.budget.analysis.jobs, 2);
  report.pythonExecutions = firstDetail.budget.analysis.jobs + secondDetail.budget.analysis.jobs;
  assert.equal(report.pythonExecutions, 2);
  await recordSettledAnalysisJob(2, second.id, runs.plan2, secondDetail);
  report.analysisRuns = [runs.analysis1, runs.analysis2];
  await checkpoint("analysis2-complete");

  const allSources = await command("workflow_results_sources", {});
  assert.equal(allSources.sources.length, 2, "only_two_successfully_executed_results_should_be_selectable");
  const sourceA = allSources.sources.find((source) => source.ref.runId === runs.analysis1),
    sourceB = allSources.sources.find((source) => source.ref.runId === runs.analysis2);
  assert.ok(sourceA && sourceB);
  assert.equal(sourceA.ref.sourceKind, "pi-analysis-job");
  assert.equal(sourceB.ref.sourceKind, "pi-analysis-job");
  assert.notEqual(sourceA.ref.planId, sourceB.ref.planId);
  assert.notEqual(sourceA.ref.methodDigest, sourceB.ref.methodDigest);
  for (const source of [sourceA, sourceB]) {
    assert.ok(source.ref.jobAttemptId && source.ref.executionIdentity);
    assert.ok(source.ref.manifestDigest && source.ref.inputSnapshotDigest);
    assert.ok(source.ref.input.digest && source.ref.output.digest);
    assert.ok(source.ref.planDigest && source.ref.approvalMessageId);
    assert.equal(source.coverage.unprocessedRows, 0);
  }
  assert.equal(sourceA.ref.input.artifactId, sourceB.ref.input.artifactId);
  assert.equal(sourceA.ref.input.revisionId, sourceB.ref.input.revisionId);
  assert.equal(sourceA.ref.input.digest, sourceB.ref.input.digest);
  assert.equal(sourceA.method.duplicates, "subject_group_value_keep_first");
  assert.equal(sourceB.method.duplicates, "keep_all");
  assert.notEqual(sourceA.ref.output.digest, sourceB.ref.output.digest);
  report.resultSourceEvidence = [sourceA, sourceB].map((source) => ({
    sourceId: source.sourceId,
    ref: source.ref,
    method: source.method,
    coverage: source.coverage,
    statistics: source.statistics,
  }));
  assert.equal(sourceA.statistics.mean, 9);
  assert.equal(sourceB.statistics.mean, 9.2);
  sourceIds.first = sourceA.sourceId;
  sourceIds.second = sourceB.sourceId;

  let currentMaterials = await command("materials"),
    after = currentMaterials.artifacts.find((artifact) => artifact.id === artifacts.results);
  if (!report.secondAdoptedRevision && after && after.activeRevisionId !== report.firstAdoptedRevision) {
    report.secondAdoptedRevision = after.activeRevisionId;
    await checkpoint("results-v2-adopted");
  }
  if (!report.secondAdoptedRevision) {
    report.stage = "explicit-new-result-comparison";
    await selectRun(firstManuscriptRun);
    editor = await openResultsEditor();
    const comparisonDetails = editor.locator("details").filter({ hasText: "新分析结果" });
    if (!(await comparisonDetails.getAttribute("open")))
      await comparisonDetails.locator("summary").click();
    await editor.getByRole("button", { name: "载入可比较实际结果", exact: true }).click();
    await editor.getByLabel("已采纳稿件基线").selectOption(report.firstAdoptedRevision);
    await editor.getByLabel("另一份实际分析结果", { exact: true }).selectOption(sourceB.sourceId);
    await editor.getByRole("button", { name: "比较结果与稿件影响", exact: true }).click();
    const compare = editor.locator(".results-comparison");
    const conditionAndMetricDiffs = await compare.locator("pre").innerText();
    report.comparisonDiffs = conditionAndMetricDiffs;
    assert.match(conditionAndMetricDiffs, /"field":\s*"duplicateRule"/);
    assert.match(conditionAndMetricDiffs, /"field":\s*"codeDigest"[\s\S]*?"status":\s*"changed"/);
    assert.match(conditionAndMetricDiffs, /"field":\s*"inputDigest"[\s\S]*?"status":\s*"same"/);
    assert.match(conditionAndMetricDiffs, /"field":\s*"unit"[\s\S]*?"status":\s*"unknown"/);
    await expect(compare).toContainText("duplicateRule");
    await expect(compare).toContainText("keep_all");
    await expect(compare).toContainText("9.2");
    await expect(compare).toContainText("9");
    const impactGroup = compare.getByRole("group", { name: "选择 Results 更新范围", exact: true }),
      impactLabels = impactGroup.locator("label");
    assert.equal(await impactGroup.getByRole("checkbox", { checked: true }).count(), 0, "no_impact_should_be_preselected");
    for (let index = 0; index < await impactLabels.count(); index++) {
      const label = impactLabels.nth(index), text = await label.innerText(), checkbox = label.getByRole("checkbox");
      if (text.includes("结果表")) await checkbox.check();
      else await checkbox.uncheck();
    }
    assert.equal(await impactGroup.getByRole("checkbox", { checked: true }).count(), 1, "only_the_coherent_table_block_should_be_selected");
    await compare.scrollIntoViewIfNeeded();
    await shot("results-b-condition-comparison-and-selection");
    await editor.getByRole("button", { name: "生成所选更新的完整预览", exact: true }).click();
    const updatedTable = editor.getByLabel("结果表（完整口径块）", { exact: true });
    await expect(updatedTable).toHaveValue(/9\.2/);
    await expect(updatedTable).toHaveValue(/46/);
    await expect(updatedTable).toHaveValue(/13\.33/);
    report.updatedTable = await updatedTable.inputValue();
    await updatedTable.scrollIntoViewIfNeeded();
    await shot("results-b-updated-table-visible");
    await expect(editor.getByLabel("观察结果", { exact: true })).toHaveValue(report.originalObservation);
    await expect(editor.getByLabel("解释候选", { exact: true })).toHaveValue(report.userInterpretation);
    await expect(editor.getByLabel("局限说明", { exact: true })).toHaveValue(report.preservedLimitations);
    const interpretationField = editor.getByLabel("解释候选", { exact: true }).locator("xpath=ancestor::fieldset[1]"),
      observationField = editor.getByLabel("观察结果", { exact: true }).locator("xpath=ancestor::fieldset[1]"),
      limitationsField = editor.getByLabel("局限说明", { exact: true }).locator("xpath=ancestor::fieldset[1]"),
      tableField = editor.getByLabel("结果表（完整口径块）", { exact: true }).locator("xpath=ancestor::fieldset[1]");
    await expect(observationField.locator("legend")).toContainText("需要作者复核");
    await expect(interpretationField.locator("legend")).toContainText("需要作者复核");
    await expect(limitationsField.locator("legend")).toContainText("需要作者复核");
    await expect(tableField.locator("legend")).toContainText("与实际输出一致");
    report.selectiveUpdatePreservedUserText = true;
    report.selectiveUpdatePreservedInterpretation = true;
    report.selectiveUpdatePreservedLimitations = true;
    report.selectiveUpdatePreservedObservationPending = true;
    report.selectedUpdateBlocks = ["results-table"];
    if (!report.appearanceQaBComplete) {
      await appearanceSweep("b");
      report.appearanceQaBComplete = true;
      await checkpoint("explicit-new-result-comparison");
    }
    artifacts.secondReviewId = await reviewResults(editor, "仅更新整块结果表以保持新口径一致，作者解释和局限保留待复核。", "results-review-v2", {
      kind: "append_revision",
      artifactId: artifacts.results,
      expectedCurrentRevision: report.firstAdoptedRevision,
    });
    currentMaterials = await command("materials");
    after = currentMaterials.artifacts.find((artifact) => artifact.id === artifacts.results);
    assert.ok(after);
    assert.equal(after.revisions.length, resultArtifact.revisions.length + 1, "append_one_revision_to_the_existing_results_artifact");
    report.secondAdoptedRevision = after.activeRevisionId;
    await checkpoint("results-v2-adopted");
  }

  report.stage = "export-and-reopen";
  await selectRun(firstManuscriptRun);
  editor = await openResultsEditor();
  const secondExportPath = join(area, "Results-v2.md");
  try {
    exported.second = await readFile(secondExportPath, "utf8");
  } catch {
    await expect(editor.getByRole("button", { name: "导出 Results Markdown", exact: true })).toHaveCount(2);
    exported.second = await exportAt(editor, 1, secondExportPath);
  }
  assert.match(exported.second, /46/);
  assert.match(exported.second, /9\.2/);
  assert.match(exported.second, /作者改写/);
  assert.match(exported.second, /结果来源|result source|statistics\.json/i);
  assert.ok(exported.second.includes(runs.analysis1));
  assert.ok(exported.second.includes(runs.analysis2));
  assert.match(exported.second, /unknown|未知/);
  await checkpoint("exports-complete");
  const requestsBeforeReopen = report.requests.length,
    executionsBeforeReopen = report.pythonExecutions,
    readsBeforeReopen = report.resultReadCalls;
  await shutdown();
  await launch();
  await selectProject(false);
  await selectRun(firstManuscriptRun);
  editor = await openResultsEditor();
  await editor.getByRole("button", { name: "重新读取 Results 保存状态", exact: true }).click();
  await expect(editor.getByLabel("结果表（完整口径块）", { exact: true })).toHaveValue(/9\.2/);
  await expect(editor.getByLabel("解释候选", { exact: true })).toHaveValue(report.userInterpretation);
  assert.equal(report.requests.length, requestsBeforeReopen);
  assert.equal(report.pythonExecutions, executionsBeforeReopen);
  assert.equal(report.resultReadCalls, readsBeforeReopen);
  assert.equal((await command("agent_read", { runId: runs.analysis1 })).budget.analysis.jobs, 1);
  assert.equal((await command("agent_read", { runId: runs.analysis2 })).budget.analysis.jobs, 1);
  report.reopenedWithoutReanalysisOrResend = true;
  report.stage = "visual-acceptance-complete";

  assert.equal(fixtureError, undefined);
  assert.deepEqual(errors, []);
  assert.equal(report.pythonExecutions, 2);
  assert.ok(report.resultReadCalls > 1);
  assert.ok(analysisProposalCount >= 2, "two_new_analysis_plans_must_be_proposed");
  assert.equal(report.completedAnalysisJobs?.length, 2, "only_two_exact_plans_may_have_settled_successful_jobs");
  assert.deepEqual(new Set(report.completedAnalysisJobs.map((job) => job.jobId)).size, 2);
  for (const prior of report.uncertainAnalysisRuns ?? []) {
    const uncertainDetail = await command("agent_read", { runId: prior.runId });
    assert.equal(uncertainDetail.run.status, "uncertain");
    assert.equal(uncertainDetail.budget.analysis.jobs, prior.analysisJobs ?? 0,
      "uncertain_run_ledger_count_must_match_its_recorded_attempt_count");
    assert.equal(uncertainDetail.budget.analysis.unknownJobs, 0);
    if (prior.executionOutcome === "not_executed") {
      const plans = await command("agent_analysis_plans", { runId: prior.runId }),
        plan = plans.find((item) => item.plan.planId === prior.planId),
        execution = plan?.team?.execution ?? plan?.execution;
      assert.equal(execution?.state, "settled");
      assert.equal(execution?.outcome, "not_executed");
      assert.deepEqual(execution?.artifacts, []);
    }
    assert.equal((await command("workflow_results_sources", {})).sources.some((source) => source.ref.runId === prior.runId), false);
  }
  if (runs.legacyAnalysis) {
    const legacyDetail = await command("agent_read", { runId: runs.legacyAnalysis });
    assert.equal(legacyDetail.budget.analysis.jobs, 0, "legacy_unexecuted_plan_must_not_be_replayed");
    assert.equal((await command("workflow_results_sources", {})).sources.some((source) => source.ref.runId === runs.legacyAnalysis), false);
    report.legacyUnexecutedPlan.remainedUnexecuted = true;
    report.legacyUnexecutedPlan.selectableAtCompletion = false;
  }
  assert.equal(report.requests.filter((entry) => entry.workflow === "results_draft" && entry.tool === "read_result").length, report.resultReadCalls);
  report.outputChecks = {
    v1ContainsActualTableAndSource: true,
    v2ContainsActualUpdatedTableAndSource: true,
    bothExportsReadable: true,
    savedTableKeepsOriginalValues: Boolean(report.firstTable?.includes("36")),
    updatedTableUsesOneNewRun: Boolean(report.updatedTable?.includes("46")),
    originalObservationRetainedPendingReview: Boolean(report.selectiveUpdatePreservedObservationPending),
    authorInterpretationRetained: Boolean(report.selectiveUpdatePreservedUserText),
    limitationsRetained: Boolean(report.selectiveUpdatePreservedLimitations),
  };
  report.passed = true;
  report.stage = "complete";
} catch (error) {
  report.failure = String(error);
  report.fixtureError = fixtureError;
  if (page && !page.isClosed()) {
    report.visibleFailure = await page.locator("body").innerText().catch(() => "unavailable");
    await shot("failure").catch(() => {});
  }
  throw error;
} finally {
  report.runs = { ...runs };
  report.artifacts = { ...artifacts };
  report.sourceIds = { ...sourceIds };
  report.analysisProposalCount = analysisProposalCount;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  server.closeAllConnections();
  server.close();
  await shutdown();
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(reportPath);
}
