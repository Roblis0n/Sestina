import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// Actual built Research Room; all mutations originate from UI. Synthetic only.
// Native file chooser responses are supplied by the existing Electron test driver;
// research and execution approval still use the real trusted preview window.
const root = resolve(import.meta.dirname, "../.."),
  out = join(root, ".tmp/agent-cycle");
await mkdir(out, { recursive: true });
const priorArea = process.argv
  .find((arg) => arg.startsWith("--area="))
  ?.slice(7);
const area = priorArea
  ? resolve(priorArea)
  : await mkdtemp(join(out, "windows-reproduction-"));
const project = join(area, "合成论文结果复现"),
  profile = join(area, "profile"),
  reportPath = join(area, "report.json");
await mkdir(project, { recursive: true });
const report = priorArea
  ? JSON.parse(await readFile(reportPath, "utf8"))
  : {
      passed: false,
      area,
      project,
      stage: "create",
      screenshots: [],
      errors: [],
      runs: [],
      externalModelRequests: 0,
      scientificValidity: "not_established",
    };
if (report.failure) {
  (report.driverFailures ??= []).push({
    stage: report.stage,
    failure: report.failure,
  });
  delete report.failure;
  delete report.failureText;
}
let app, page;
if (process.argv.includes("--appearance")) report.appearanceChecked = false;
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const launch = async () => {
  app = await _electron.launch({
    executablePath: createRequire(join(root, "apps/desktop/package.json"))(
      "electron",
    ),
    chromiumSandbox: true,
    args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`],
    env,
  });
  app.process().stderr?.on("data", (chunk) => {
    report.electronStderr = `${report.electronStderr ?? ""}${chunk}`.slice(
      -10000,
    );
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => report.errors.push(e.message));
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "选择文件夹", exact: true }),
  ).toBeVisible();
};
const shutdown = async () => {
  if (!app) return;
  const current = app;
  app = undefined;
  await current.evaluate(({ app }) => app.exit(0)).catch(() => {});
  try {
    const child = current.process();
    if (child.exitCode === null) child.kill();
  } catch {
    /* Already exited. */
  }
  await current.close().catch(() => {});
};
const checkpoint = async (stage) => {
  report.stage = stage;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  process.stdout.write(`${stage}\n`);
};
const sha = (text) => createHash("sha256").update(text).digest("hex");
const read = async (action, input) =>
  page.evaluate(
    async ({ action, input }) => {
      const session = (await window.sestinaDesktop.methods.kernelStatus())
        .value;
      const result = await window.sestinaDesktop.commands[action]({
        action,
        projectId: session.projectId,
        sessionGeneration: session.sessionGeneration,
        ...(action === "read" ? { reviewId: input } : input ? { input } : {}),
      });
      if (!result.ok) throw Error(JSON.stringify(result.error));
      return result.value;
    },
    { action, input },
  );
const shot = async (name, target = page) => {
  await target.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
  const png = await app.evaluate(
    async ({ BrowserWindow }, url) =>
      (
        await BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL() === url)
          .capturePage()
      )
        .toPNG()
        .toString("base64"),
    target.url(),
  );
  const path = join(area, `${name}.png`);
  await writeFile(path, Buffer.from(png, "base64"));
  report.screenshots.push(path);
};
const trusted = async (trigger, required, name) => {
  const waiting = app.waitForEvent("window");
  await trigger();
  const modal = await waiting;
  await modal.waitForURL(/trusted-preview\.html$/);
  for (const text of required)
    await expect(modal.locator("pre")).toContainText(text);
  assert.equal(
    await modal.evaluate(() => typeof window.sestinaDesktop),
    "undefined",
  );
  await shot(name, modal);
  await modal.locator("#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
};
const pickProject = async () => {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
};
const panel = () =>
  page.getByRole("region", { name: "论文结果复现", exact: true });
const go = async () => {
  await page.getByRole("button", { name: "论文结果复现", exact: true }).click();
  await expect(
    panel().getByRole("button", { name: "刷新实际记录", exact: true }),
  ).toBeEnabled();
};
const fill = (label, text) =>
  panel().getByLabel(label, { exact: true }).fill(String(text));
const choose = (label, value) =>
  panel().getByLabel(label, { exact: true }).selectOption(value);
const button = (name) =>
  panel().getByRole("button", { name, exact: true }).click();
const openInputs = async () => {
  const details = panel()
    .locator("details")
    .filter({ has: page.getByText("确切数据、方法与代码", { exact: true }) });
  if (!(await details.evaluate((el) => el.open)))
    await details.locator("summary").click();
};
const currentGroups = async () => (await read("reproduction_list")).groups;
const importMaterial = async (name, content) => {
  const path = join(area, name);
  await writeFile(path, content);
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, path);
  await page.getByRole("button", { name: "选择本地文件", exact: true }).click();
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await trusted(
    () => page.getByRole("button", { name: "确认并保存", exact: true }).click(),
    [name],
    `import-${name}`,
  );
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
};
const selectGroup = async (groupId) => {
  await go();
  await choose("目标组", groupId);
};
const saveContract = async () => {
  await panel()
    .getByLabel("确认本版目标、输入与比较规则；结果后修改将保存新版本", {
      exact: true,
    })
    .check();
  await button("保存目标合同新版本");
  await expect(
    panel().getByRole("button", { name: "保存目标合同新版本", exact: true }),
  ).toBeEnabled();
  await expect(panel().getByRole("alert")).toHaveCount(0);
};
const compare = async () => {
  await button("核验本次执行产物");
  await expect(
    panel().getByLabel("真实统计产物", { exact: true }).locator("option"),
  ).toHaveCount(2);
  await button("生成确定性对照");
  await expect(panel().locator("table")).toContainText("符合已声明标准");
  await expect(panel().locator("table")).toContainText("超出容差");
  await expect(panel().locator("table")).toContainText("缺资料");
};
const runCurrent = async (patch) => {
  await button("准备已有分析任务");
  await button("保存分析任务并前往批准");
  await expect(page).toHaveURL(/\/project\/tasks\?run=/);
  const runId = new URL(page.url()).searchParams.get("run"),
    preview = await read("agent_preview", { runId });
  assert.equal(preview.provider, null);
  assert.equal(preview.analysisPlan.backend, "isolated_python");
  report.standardCode ??= preview.analysisPlan.code;
  const before = await read("agent_read", { runId });
  if (before.run.status === "draft")
    await trusted(
      () =>
        page.getByRole("button", { name: "批准任务范围", exact: true }).click(),
      [
        preview.analysisPlan.codeDigest,
        "isolated_python",
      '"network": false',
      ],
      patch ? "patch-approval" : "baseline-approval",
    );
  if (["draft", "ready"].includes(before.run.status))
    await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect
    .poll(async () => (await read("agent_read", { runId })).run.status, {
      timeout: 90000,
    })
    .toBe("completed");
  const detail = await read("agent_read", { runId }),
    contractId = patch ? report.patchContractId : report.baselineContractId;
  const sources = await read("reproduction_sources", {
    contractId,
    runId,
    timing: "prospective",
  });
  assert.equal(sources.sources.length, 1, JSON.stringify(sources));
  const source = sources.sources[0],
    comparison = await read("reproduction_compare", {
      contractId,
      runId,
      timing: "prospective",
      sourceRef: source.ref,
    });
  const manifest = comparison.manifest.manifest;
  assert.equal(manifest.status, "completed");
  assert.equal(manifest.identity.backend, "sestina-windows-lpac/1.0.0");
  assert.equal(detail.budget.requests, 0);
  if (!report.runs.some((r) => r.runId === runId))
    report.runs.push({
      runId,
      jobAttemptId: source.ref.jobAttemptId,
      manifest,
      patch,
    });
  return runId;
};
const savedReport = async (contractId, runId) => {
  const group = await read("reproduction_read", { contractId });
  return group.reports.find((r) => r.runId === runId)?.id;
};
const waitReport = async (contractId, runId) => {
  await expect.poll(() => savedReport(contractId, runId)).toBeTruthy();
  return savedReport(contractId, runId);
};
const adoptIfNeeded = async (id) => {
  const r = await read("reproduction_report", { reportId: id });
  if (r.adoption) return;
  await choose("已保存复现说明", id);
  await expect(
    panel().getByRole("button", {
      name: "进入审议并采纳复现说明",
      exact: true,
    }),
  ).toBeEnabled();
  await adoptCurrentReport();
};
const adoptCurrentReport = async () => {
  await button("进入审议并采纳复现说明");
  await expect(page).toHaveURL(/\/project\/reviews\//);
  await trusted(
    () => page.getByRole("button", { name: "确认并保存", exact: true }).click(),
    ["论文结果复现说明.md", "register_material"],
    `report-adoption-${report.runs.length}`,
  );
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
};
const saveDownload = async (filename) => {
  const path = join(area, filename);
  await app.evaluate(({ BrowserWindow }, path) => {
    BrowserWindow.getAllWindows()[0].webContents.session.once(
      "will-download",
      (_event, item) => item.setSavePath(path),
    );
  }, path);
  await button(`保存 ${filename}`);
  await expect
    .poll(async () => {
      try {
        return (await readFile(path)).length;
      } catch {
        return 0;
      }
    })
    .toBeGreaterThan(0);
  return readFile(path, "utf8");
};
try {
  await launch();
  await pickProject();
  if (!report.created) {
    await page.getByText("在此文件夹创建项目", { exact: true }).click();
    await page.getByLabel("项目名称", { exact: true }).fill("合成论文结果复现");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建项目", exact: true }).click();
    report.created = true;
    await checkpoint("created");
  } else {
    await page.getByRole("button", { name: "打开项目", exact: true }).click();
    await expect
      .poll(
        async () =>
          (
            await page.evaluate(() =>
              window.sestinaDesktop.methods.kernelStatus(),
            )
          ).value?.projectId,
      )
      .toBeTruthy();
  }
  if (!report.imported) {
    await importMaterial(
      "合成论文目标.md",
      "工程技术演示，不是真实论文。\n表1：合成分数总体均值9.0，总和35.0；B组第二年总和尚缺数据。\n预先规定绝对容差0；合成真实总和应为36，因此报告目标35应超出容差。\n数据为2、4、10、20；另有一个重复的10和一个缺失值，去重并排除缺失后均值9。\n",
    );
    await importMaterial(
      "合成观测数据.json",
      JSON.stringify([
        { subject: "a1", group: "A", value: 2 },
        { subject: "a2", group: "A", value: 4 },
        { subject: "a3", group: "A", value: null },
        { subject: "b1", group: "B", value: 10 },
        { subject: "b1", group: "B", value: 10 },
        { subject: "b2", group: "B", value: 20 },
      ]),
    );
    report.imported = true;
    await checkpoint("imported");
  }
  const materials = await read("materials"),
    paper = materials.artifacts.find((a) => a.title === "合成论文目标.md"),
    data = materials.artifacts.find((a) => a.title === "合成观测数据.json");
  assert.ok(paper && data);
  const paperSource = await read("material_source", {
    artifactId: paper.id,
    revisionId: paper.activeRevisionId,
  });
  await go();
  if (!report.groupId) {
    await fill("目标组名称", "合成技术演示：总体均值与差异");
    await choose("数据来源声明", "synthetic_demo");
    await fill(
      "来源声明依据",
      "固定合成夹具；原始观测和手算目标在执行前给定。",
    );
    await choose("论文材料确切版本", `${paper.id}:${paper.activeRevisionId}`);
    await expect(
      panel().getByLabel("绑定原文片段", { exact: true }),
    ).toBeVisible();
    await choose(
      "绑定原文片段",
      (
        paperSource.fragments.find((f) =>
          paperSource.text
            .slice(f.locator.start, f.locator.end)
            .includes("均值9.0"),
        ) ?? paperSource.fragments[0]
      ).id,
    );
    await fill(
      "人工定位：页码、表图、行列",
      "表1，总体均值；人工标注，不虚构页码",
    );
    await fill("指标名称", "总体均值");
    await fill("指标定义（空白为未知）", "非缺失合成分数的算术平均");
    await fill("分组与样本口径", "按subject/group/value去重后，所有非缺失观测");
    await fill("原报告数值文本", "9.0");
    await fill("可计算目标值（空白为未知）", 9);
    await fill("目标单位", "points");
    await fill(
      "显示精度与舍入声明",
      "报告1位小数；原始精度未知；本合成夹具预先精确比较。",
    );
    await fill("所需数据", "合成观测数据.json");
    await fill("所需代码", "现有固定统计脚本");
    await choose("结果字段映射", "mean");
    await fill("输出单位", "points");
    await fill("口径与定义一致的依据", "夹具明确指定同一去重样本和value变量。");
    await choose("事前比较规则", "absolute");
    await fill("绝对容差", 0);
    await fill(
      "容差或区间依据（必填）",
      "运行前手算：2+4+10+20=36，36/4=9；采用精确比较。",
    );
    await button("复制为另一目标");
    await fill("指标名称", "总和差异");
    await fill("指标定义（空白为未知）", "非缺失合成分数总和");
    await fill("原报告数值文本", "35.0");
    await fill("可计算目标值（空白为未知）", 35);
    await choose("结果字段映射", "sum");
    await fill("输出单位", "points");
    await fill(
      "口径与定义一致的依据",
      "相同合成去重样本，预先目标35将与实际36形成差异。",
    );
    await button("复制为另一目标");
    await fill("指标名称", "第二年缺资料");
    await fill("缺失资料或条件（每行一项）", "第二年原始数据尚不可得");
    await openInputs();
    await choose("分析数据版本", `${data.id}:${data.activeRevisionId}`);
    for (const key of ["subject", "group", "value"])
      await fill(`变量定义 ${key}`, `合成${key}，仅技术演示`);
    await fill(
      "运行条件、依赖与限制",
      "标准库隔离Python，无网络与子进程，使用现有受控执行；科研有效性未确立。",
    );
    await saveContract();
    const g = (await currentGroups()).find(
      (g) => g.contract.title === "合成技术演示：总体均值与差异",
    );
    assert.ok(g);
    report.groupId = g.groupId;
    report.baselineContractId = g.id;
    await checkpoint("contract");
  }
  await selectGroup(report.groupId);
  if (!report.baselineRunId) {
    report.baselineRunId = await runCurrent(false);
    await checkpoint("baseline-executed");
  }
  await selectGroup(report.groupId);
  report.baselineReportId ??= await savedReport(
    report.baselineContractId,
    report.baselineRunId,
  );
  if (!report.baselineReportId) {
    await choose("实际运行", report.baselineRunId);
    await compare();
    await fill(
      "复现说明",
      "预先目标均值9精确符合；总和目标35与实际36相差1；第二年缺资料保持未比较。本记录是合成工程技术演示。",
    );
    await fill(
      "局限与未完成项",
      "不证明真实论文、研究设计、因果解释或总体代表性。缺第二年数据。\n" +
        "保留明确范围和作者未知。".repeat(45),
    );
    await fill(
      "再次运行条件",
      "得到第二年授权数据后建立新的合同版本，重新明确口径与标准。",
    );
    await button("保存复现说明新版本");
    report.baselineReportId = await waitReport(
      report.baselineContractId,
      report.baselineRunId,
    );
  }
  await adoptIfNeeded(report.baselineReportId);
  await checkpoint("baseline-adopted");
  await selectGroup(report.groupId);
  if (!report.patchContractId) {
    await openInputs();
    const patched =
      report.standardCode +
      "\n# Compatibility candidate: uses the standard library only.\n";
    await fill(
      "确切代码或仅选中可见单元的 Notebook（空白采用现有标准脚本）",
      patched,
    );
    await panel()
      .getByLabel("本次包含兼容补丁，保留原代码", { exact: true })
      .check();
    await fill(
      "原代码（不覆盖）",
      "import synthetic_legacy_dependency\n" + report.standardCode,
    );
    await fill(
      "修改原因",
      "合成原代码有不可用的旧依赖导入；移除此夹具未使用的导入，保留完整原件与候选。无通用依赖安装。",
    );
    await fill(
      "是否可能改变分析含义：作者说明",
      "本夹具未使用旧依赖；仅作者说明，系统不证明语义等价。按既有批准流程真实执行新候选。",
    );
    await saveContract();
    const g = (await currentGroups()).find((g) => g.groupId === report.groupId);
    report.patchContractId = g.id;
    await checkpoint("patch-contract");
  }
  await selectGroup(report.groupId);
  if (!report.patchRunId) {
    report.patchRunId = await runCurrent(true);
    await checkpoint("patch-executed");
  }
  await selectGroup(report.groupId);
  report.patchReportId ??= await savedReport(
    report.patchContractId,
    report.patchRunId,
  );
  if (!report.patchReportId) {
    await choose("实际运行", report.patchRunId);
    await compare();
    await fill(
      "复现说明",
      "兼容候选已通过原批准链实际执行。保留原代码和完整差异。均值符合、总和超差、第二年缺资料；科学解释未确立。",
    );
    await fill(
      "局限与未完成项",
      "缺第二年原始数据；本技术演示不能替代真实论文复现。".repeat(30),
    );
    await fill(
      "再次运行条件",
      "变更目标、映射、代码或容差时保存新合同；不得修改旧执行的事前标准。",
    );
    await button("保存复现说明新版本");
    report.patchReportId = await waitReport(
      report.patchContractId,
      report.patchRunId,
    );
  }
  await adoptIfNeeded(report.patchReportId);
  await checkpoint("patch-adopted");
  await selectGroup(report.groupId);
  await choose("已保存复现说明", report.patchReportId);
  await expect(panel()).toContainText("已采纳版本");
  if (!report.exportsChecked) {
    await panel()
      .getByLabel(
        "明确包含所选运行原有 reproduction.json（含其输入快照、代码和结果）",
        { exact: true },
      )
      .check();
    await button("准备本地导出清单");
    const markdown = await saveDownload("论文结果复现说明.md"),
      machine = JSON.parse(await saveDownload("目标与比较清单.json")),
      reproduction = await saveDownload("reproduction.json");
    assert.equal(machine.reportId, report.patchReportId);
    assert.equal(machine.report.comparison.counts.withinTolerance, 1);
    assert.equal(machine.report.comparison.counts.compared, 2);
    assert.equal(machine.report.comparison.counts.notCompared, 1);
    assert.ok(markdown.includes(report.patchContractId));
    assert.ok(markdown.includes("synthetic_legacy_dependency"));
    const actual = JSON.parse(reproduction);
    assert.equal(
      actual.manifest.executionIdentity,
      machine.report.sourceRef.executionIdentity,
    );
    assert.equal(
      actual.manifest.identity.codeDigest,
      report.runs.find((r) => r.patch).manifest.identity.codeDigest,
    );
    assert.equal(sha(markdown), machine.adoption.digest);
    report.exportFiles = [
      "论文结果复现说明.md",
      "目标与比较清单.json",
      "reproduction.json",
    ].map((name) => join(area, name));
    report.exportsChecked = true;
    await checkpoint("exported");
  }
  if (!report.waitingGroupId) {
    await button("新建目标组");
    await fill("目标组名称", "第二年数据等待组");
    await choose("数据来源声明", "unknown");
    await fill("指标名称", "第二年总和");
    await fill("原报告数值文本", "未报告");
    await fill("缺失资料或条件（每行一项）", "第二年原始数据与代码未提供");
    await saveContract();
    const g = (await currentGroups()).find(
      (g) => g.contract.title === "第二年数据等待组",
    );
    report.waitingGroupId = g.groupId;
    assert.equal(g.readiness.status, "waiting");
    assert.equal(g.runs.length, 0);
    await expect(
      panel().getByRole("button", { name: "准备已有分析任务", exact: true }),
    ).toBeDisabled();
    await shot("waiting-materials");
    await checkpoint("waiting-group");
  }
  await selectGroup(report.groupId);
  await choose("已保存复现说明", report.patchReportId);
  const exportedAgain = await read("reproduction_export", {
    reportId: report.patchReportId,
    includeReproduction: true,
  });
  for (const file of exportedAgain.files)
    assert.equal(
      sha(await readFile(join(area, file.name), "utf8")),
      file.digest,
    );
  if (!report.frozenComparisonChecked) {
    await fill("原报告数值文本", "99999 unsaved change");
    await expect(panel().locator("table")).not.toContainText("99999");
    await expect(
      panel().getByRole("button", {
        name: "进入审议并采纳复现说明",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(panel()).toContainText("下列对照仍绑定已保存的冻结版本");
    await selectGroup(report.groupId);
    await choose("已保存复现说明", report.patchReportId);
    await fill("复现说明", "Unsaved author explanation");
    await expect(
      panel().getByRole("button", { name: "准备本地导出清单", exact: true }),
    ).toBeDisabled();
    await selectGroup(report.groupId);
    await choose("已保存复现说明", report.patchReportId);
    report.frozenComparisonChecked = true;
  }
  if (!report.appearanceChecked) {
    report.viewports = [];
    for (const en of [false, true]) {
      await page
        .getByRole("button", { name: en ? "EN" : "中文", exact: true })
        .click();
      for (const [theme, zh, english] of [
        ["light", "浅色", "Light"],
        ["dark", "深色", "Dark"],
        ["high_contrast", "高对比", "High contrast"],
      ]) {
        await page
          .getByRole("button", {
            name: en ? "Appearance" : "外观",
            exact: true,
          })
          .click();
        await page
          .getByRole("radio", { name: en ? english : zh, exact: true })
          .check();
        await page
          .getByRole("button", {
            name: en ? "Apply appearance" : "应用外观",
            exact: true,
          })
          .click();
        for (const width of [1100, 1440]) {
          await app.evaluate(
            ({ BrowserWindow }, width) =>
              BrowserWindow.getAllWindows()[0].setSize(width, 1000),
            width,
          );
          await page.evaluate(() => {
            document.documentElement.style.fontSize = "200%";
          });
          const region = page.getByRole("region", {
            name: en ? "Paper result reproduction" : "论文结果复现",
            exact: true,
          });
          for (const [state, locator] of [
            [
              "target",
              region.getByLabel(
                en ? "Originally reported value text" : "原报告数值文本",
                { exact: true },
              ),
            ],
            ["comparison", region.locator("table")],
            [
              "report",
              region.getByLabel(
                en ? "Limitations and unfinished items" : "局限与未完成项",
                { exact: true },
              ),
            ],
          ]) {
            await locator.scrollIntoViewIfNeeded();
            if (state === "comparison") {
              const tableRegion = region.getByRole("region", {
                name: en
                  ? "Complete numerical comparison table"
                  : "完整数值对照表",
                exact: true,
              });
              await tableRegion.focus();
              const before = await tableRegion.evaluate((el) => el.scrollLeft);
              for (let i = 0; i < 10; i++)
                await page.keyboard.press("ArrowRight");
              await expect
                .poll(() => tableRegion.evaluate((el) => el.scrollLeft))
                .toBeGreaterThan(before);
              await tableRegion.press("Home");
              assert.equal(
                await region
                  .locator("table td")
                  .nth(1)
                  .evaluate((el) => getComputedStyle(el).whiteSpace),
                "nowrap",
              );
            }
            const viewport = await page.evaluate(() => ({
              width: innerWidth,
              documentWidth: document.documentElement.scrollWidth,
              fontSize: getComputedStyle(document.documentElement).fontSize,
            }));
            assert.ok(
              viewport.documentWidth <= viewport.width + 2,
              JSON.stringify(viewport),
            );
            assert.ok(Number.parseFloat(viewport.fontSize) >= 32);
            report.viewports.push({ en, theme, width, state, ...viewport });
            if (width === 1100)
              await shot(`${state}-${en ? "en" : "zh"}-${theme}-200`);
          }
          await region
            .getByRole("button", {
              name: en ? "Save report version" : "保存复现说明新版本",
              exact: true,
            })
            .focus();
          await page.keyboard.press("Tab");
          assert.ok(
            await page.evaluate(() => document.activeElement !== document.body),
          );
          await page.evaluate(() => {
            document.documentElement.style.fontSize = "";
          });
        }
      }
    }
    report.appearanceChecked = true;
    await checkpoint("appearance");
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
  const beforeRuns = await read("agent_list");
  await shutdown();
  await launch();
  await pickProject();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          await page.evaluate(() =>
            window.sestinaDesktop.methods.kernelStatus(),
          )
        ).value?.projectId,
    )
    .toBeTruthy();
  await selectGroup(report.groupId);
  await choose("已保存复现说明", report.patchReportId);
  await expect(panel()).toContainText("已采纳版本");
  const afterRuns = await read("agent_list");
  assert.deepEqual(
    afterRuns.map((r) => [r.id, r.status]),
    beforeRuns.map((r) => [r.id, r.status]),
  );
  const saved = await read("reproduction_report", {
    reportId: report.patchReportId,
  });
  assert.equal(saved.verified, true);
  assert.equal(saved.value.comparison.rows[0].rawActual, 9);
  assert.equal(
    (await read("reproduction_report", { reportId: report.baselineReportId }))
      .verified,
    true,
  );
  assert.equal(report.runs.length, 2);
  assert.deepEqual(report.errors, []);
  report.reopened = true;
  report.passed = true;
  await shot("reopened");
  await checkpoint("complete");
  process.stdout.write(
    `${JSON.stringify({ passed: true, area, actualPythonJobs: 2, externalModelRequests: 0 })}\n`,
  );
} catch (error) {
  report.failure = String(error);
  if (page && app) {
    try {
      await shot("failure");
      report.failureText = (await page.locator("body").innerText()).slice(
        -18000,
      );
    } catch {
      /* Keep original failure. */
    }
  }
  await checkpoint(report.stage);
  throw error;
} finally {
  await shutdown();
}
