import { projectSection, ensureTaskWorkflow, ensureMaterialMode, openPreferences, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve("."),
  out = join(root, ".tmp/agent-cycle");
await mkdir(out, { recursive: true });
const area = await mkdtemp(join(out, "continuity-recovery-ui-")),
  project = join(area, "合成恢复验证"),
  profile = join(area, "profile");
await mkdir(project);
const records = [],
  errors = [],
  viewports = [],
  nativeConfirmations = [];
let requests = 0,
  hold = false,
  app,
  page,
  ownedMainPid;
const sourceText =
  "S09_SYNTHETIC_RESEARCH_BODY：只用于恢复链路验证，不能出现在元数据救援中。";
const server = createServer((request, response) => {
  void (async () => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    requests++;
    if (hold) return;
    const body = JSON.parse(raw),
      initial = body.messages
        .filter((message) => message.role === "user")
        .map((message) => JSON.parse(message.content))
        .find((value) => Array.isArray(value.materials));
    assert.ok(initial);
    const results = body.messages
      .filter((message) => message.role === "tool")
      .map((message) => JSON.parse(message.content));
    const source = results.find(
        (result) =>
          typeof result.sourceKey === "string" &&
          typeof result.text === "string",
      ),
      material = initial.materials[0];
    let calls = [];
    const call = (id, name, args) => ({
      id,
      type: "function",
      function: { name, arguments: JSON.stringify(args) },
    });
    if (!source)
      calls = [
        call("read", "read_source", {
          artifactId: material.artifactId,
          revisionId: material.revisionId,
          fragmentId: material.fragmentIds[0],
          offset: 0,
          limit: 6000,
        }),
      ];
    else if (!results.some((result) => result.candidateId))
      calls = [
        call("save", "submit_opinion", {
          name: "恢复候选.md",
          text: `S09_SYNTHETIC_CANDIDATE_BODY\n\n${source.text}`,
          rootHandle: initial.candidateRootHandle,
          sources: [source.sourceKey],
          verdict: "insufficient_evidence",
          publicReason: "合成来源仅用于核对恢复行为，不构成实际研究结论。",
        }),
      ];
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: calls.length ? "tool_calls" : "stop",
            message: { content: "合成恢复验证。", tool_calls: calls },
          },
        ],
        usage: { total_tokens: 20 },
      }),
    );
  })().catch((error) => {
    errors.push(`synthetic_service:${String(error)}`);
    response.writeHead(500);
    response.end("synthetic_failure");
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const processAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
};
const killOwnTree = async (pid) => {
  if (!pid || !processAlive(pid)) return;
  if (process.platform === "win32")
    await new Promise((resolve) =>
      execFile(
        "taskkill",
        ["/PID", String(pid), "/T", "/F"],
        { windowsHide: true, timeout: 5000 },
        () => resolve(),
      ),
    );
  else process.kill(pid, "SIGKILL");
  await expect.poll(() => processAlive(pid), { timeout: 10000 }).toBe(false);
};
const launch = async () => {
  app = await _electron.launch({
    chromiumSandbox: true,
    executablePath: createRequire(join(root, "apps/desktop/package.json"))(
      "electron",
    ),
    args: [
      join(root, "apps/desktop"),
      `--user-data-dir=${profile}`,
      "--force-device-scale-factor=1",
    ],
    env,
  });
  // The launcher wrapper can exit before Electron; retain the verified main PID.
  ownedMainPid = await app.evaluate(() => process.pid);
  app.process().stderr.on("data", (data) => errors.push(String(data)));
  page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  page.on("pageerror", (error) => errors.push(`renderer:${error.message}`));
};
const command = (action, body = {}) =>
  page.evaluate(
    async ({ action, body }) => {
      const session = (await window.sestinaDesktop.methods.kernelStatus())
        .value;
      const reply = await window.sestinaDesktop.commands[action]({
        action,
        projectId: session.projectId,
        sessionGeneration: session.sessionGeneration,
        ...body,
      });
      if (!reply.ok) throw Error(JSON.stringify(reply.error));
      return reply.value;
    },
    { action, body },
  );
const maintenance = (action) =>
  page.evaluate(
    async ({ action, project }) => {
      const session = (await window.sestinaDesktop.methods.kernelStatus())
        .value;
      const reply = await window.sestinaDesktop.methods.maintenance({
        action,
        projectPath: project,
        sessionGeneration: session.sessionGeneration,
      });
      if (!reply.ok) throw Error(JSON.stringify(reply.error));
      return reply.value;
    },
    { action, project },
  );
const shot = async (name, target = page) => {
  // A modal can suspend animation frames in the parent; evidence capture must remain bounded.
  let frameDeadline;
  await Promise.race([
    target.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    ),
    new Promise((resolve) => {
      frameDeadline = setTimeout(resolve, 1000);
    }),
  ]).finally(() => clearTimeout(frameDeadline));
  const png = await app.evaluate(
    async ({ BrowserWindow }, url) =>
      (
        await BrowserWindow.getAllWindows()
          .find((window) => window.webContents.getURL() === url)
          .capturePage(undefined, { stayAwake: true, stayHidden: false })
      )
        .toPNG()
        .toString("base64"),
    target.url(),
  );
  await writeFile(join(out, `${name}.png`), Buffer.from(png, "base64"));
};
const trusted = async (trigger, text, name) => {
  const [modal] = await Promise.all([
    app.waitForEvent("window"),
    typeof trigger === "string"
      ? page.getByRole("button", { name: trigger, exact: true }).click()
      : trigger(),
  ]);
  await expect(modal.locator("pre")).toContainText(text);
  await expect(modal.locator("#confirm")).toBeEnabled();
  if (name) await shot(name, modal);
  await modal.locator("#confirm").click();
  await expect
    .poll(async () => {
      try {
        const session = await page.evaluate(
          async () =>
            (await window.sestinaDesktop.methods.kernelStatus()).value,
        );
        if (!session.projectId) return modal.isClosed();
        await command("agent_list");
        return true;
      } catch (error) {
        if (String(error).includes("confirmation_in_progress")) return false;
        throw error;
      }
    })
    .toBe(true);
};
const confirmNativeMaintenance = async (trigger, operation) => {
  // Only the OS dialog response is injected. The renderer action and main-owned
  // preview/identity checks remain production paths; HTML previews are clicked above.
  await app.evaluate(
    ({ dialog }, { project, operation }) => {
      const original = dialog.showMessageBox;
      globalThis.__continuityNativeConfirmation = null;
      dialog.showMessageBox = async (_parent, options) => {
        dialog.showMessageBox = original;
        if (
          options.type !== "warning" ||
          options.title !== "Sestina" ||
          options.message !== "应用已核对的恢复或迁移？" ||
          options.detail !==
            `项目文件夹：${project}\n\n项目服务会在修改文件前再次核对来源。来源已变化时，操作会停止。` ||
          JSON.stringify(options.buttons) !==
            JSON.stringify(["取消", "应用已核对的修改"]) ||
          options.defaultId !== 0 ||
          options.cancelId !== 0
        )
          throw Error("unexpected_native_maintenance_confirmation");
        globalThis.__continuityNativeConfirmation = {
          operation,
          options,
          response: 1,
          responseSource: "test_injected_os_dialog_response",
        };
        return { response: 1, checkboxChecked: false };
      };
    },
    { project, operation },
  );
  await trigger();
  await expect
    .poll(() =>
      app.evaluate(() => globalThis.__continuityNativeConfirmation !== null),
    )
    .toBe(true);
  nativeConfirmations.push(
    await app.evaluate(() => globalThis.__continuityNativeConfirmation),
  );
};
const selectProject = async () => {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
};
const waitForProject = async (expectedProjectId) => {
  await expect(
    (await projectSection(page, "研究任务")),
  ).toBeVisible({ timeout: 30000 });
  await expect
    .poll(
      async () =>
        (
          await page.evaluate(async () =>
            window.sestinaDesktop.methods.kernelStatus(),
          )
        ).value.projectId,
      { timeout: 30000 },
    )
    .toBe(expectedProjectId);
};
const openDetails = async (text) => {
  const summary = page.getByText(text, { exact: true }),
    details = summary.locator("..");
  if ((await details.getAttribute("open")) === null) await summary.click();
  return details;
};
const createTask = async (goal, memory = false) => {
  await (await projectSection(page, "研究任务")).click();
  await ensureTaskWorkflow(page, "general");
  await page.getByLabel("待核查论断或任务目标", { exact: true }).fill(goal);
  await page
    .getByRole("group", { name: "获准材料版本", exact: true })
    .getByLabel(/恢复来源/)
    .check();
  if (memory) {
    const form = await openDetails("研究上下文与记忆权限");
    await form
      .getByLabel("为本任务单独选择额外上下文", { exact: true })
      .check();
    // This label wraps a select, so its accessible name also includes option text.
    const retention = form.getByRole("combobox", { name: /^长期保留/ });
    await expect(retention).toHaveCount(1);
    await expect(retention).toHaveValue("candidates_only");
    await retention.selectOption("memory_proposals");
    await expect(retention).toHaveValue("memory_proposals");
  }
  await page.getByRole("button", { name: "保存任务草稿", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: goal, exact: true }),
  ).toBeVisible();
  return (await command("agent_list")).find((run) => run.goal === goal);
};
const approveAndStart = async (run) => {
  await trusted("批准任务范围", run.goal);
  await expect(
    page.getByRole("button", { name: "开始任务", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
};
const closeToRecovery = async () => {
  await page.evaluate(async () => window.sestinaDesktop.methods.closeProject());
  await page.reload();
  await selectProject();
  return openDetails("备份与恢复");
};
try {
  await launch();
  await selectProject();
  await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page
    .getByLabel("项目名称", { exact: true })
    .fill("S09 合成一致备份与受限救援");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await (await projectSection(page, "材料与来源")).click();
  await ensureMaterialMode(page, "text"); await page
    .getByLabel("名称（粘贴文本请带 .txt 或 .md）")
    .fill("恢复来源.txt");
  await page.getByLabel("内容", { exact: true }).fill(sourceText);
  await page.getByRole("button", { name: "保存候选", exact: true }).click();
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await trusted("确认并保存", "恢复来源.txt");
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
  const source = (await command("materials")).artifacts[0];
  const configured = await page.evaluate(
    (baseUrl) =>
      window.sestinaDesktop.methods.providerSave({
        input: {
          providerId: "synthetic-local",
          baseUrl,
          model: "synthetic",
          timeoutMs: 15000,
          maxOutputTokens: 4096,
        },
      }),
    `http://127.0.0.1:${server.address().port}/v1`,
  );
  assert.equal(configured.ok, true);
  const first = await createTask("S09 已完成候选与记忆", true);
  const branchPanel = await openDetails("研究分支与三方比较");
  await branchPanel
    .getByLabel("分支名称", { exact: true })
    .fill("恢复保全分支");
  await branchPanel
    .getByLabel("解释或分析假设", { exact: true })
    .fill("用于核验分支状态进入一致备份。");
  await branchPanel
    .getByRole("combobox", { name: /^比较目标正式材料/ })
    .selectOption(source.id);
  await branchPanel
    .getByRole("button", { name: "保存候选分支", exact: true })
    .click();
  await expect(
    branchPanel.getByRole("heading", { name: "恢复保全分支", exact: true }),
  ).toBeVisible();
  await approveAndStart(first);
  await expect
    .poll(
      async () =>
        (await command("agent_read", { input: { runId: first.id } })).run
          .status,
      { timeout: 45000 },
    )
    .toBe("completed");
  await page
    .getByRole("button", { name: "预览研究记忆候选", exact: true })
    .click();
  await trusted(
    "保存为记忆候选",
    "S09_SYNTHETIC_CANDIDATE_BODY",
    "continuity-recovery-trusted-memory-create",
  );
  const candidateMemory = (await command("memory")).items.find(
    (row) => row.item.origin?.runId === first.id,
  ).item;
  await trusted("开始使用", candidateMemory.id);
  await expect
    .poll(async () =>
      (await command("memory")).items.some((row) => row.userState === "in_use"),
    )
    .toBe(true);
  await command("impact_preview", { input: { runId: first.id } });
  hold = true;
  const active = await createTask("S09 在途调用一致备份");
  const beforeActiveRequests = requests;
  await approveAndStart(active);
  await expect.poll(() => requests).toBe(beforeActiveRequests + 1);
  await page.getByRole("link", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "恢复与数据", exact: true }).click();
  await openDetails("活动任务备份");
  await page
    .getByRole("button", { name: "创建当前项目一致备份", exact: true })
    .click();
  const backupNotice = page
    .getByRole("status")
    .filter({ hasText: "一致备份已创建并核验" });
  await expect(backupNotice).toBeVisible({ timeout: 45000 });
  const backupText = await backupNotice.innerText(),
    backupId = backupText.slice(backupText.indexOf(": ") + 2).trim();
  const afterBackup = await command("agent_read", {
    input: { runId: active.id },
  });
  assert.ok(["paused", "uncertain"].includes(afterBackup.run.status));
  assert.equal(requests, beforeActiveRequests + 1);
  await shot("continuity-recovery-active-backup");
  records.push(
    "active_request_checkpoint_boundary_consistent_backup_without_automatic_retry",
  );
  const beforeCrashRequests = requests,
    mainProcess = app.process(),
    wrapperExited =
      mainProcess.exitCode === null && mainProcess.signalCode === null
        ? once(mainProcess, "exit")
        : Promise.resolve();
  await killOwnTree(ownedMainPid);
  await killOwnTree(mainProcess.pid);
  await wrapperExited;
  ownedMainPid = undefined;
  await launch();
  await selectProject();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await waitForProject(active.projectId);
  const reopened = await command("agent_read", { input: { runId: active.id } });
  assert.ok(["paused", "uncertain"].includes(reopened.run.status));
  assert.equal(requests, beforeCrashRequests);
  assert.ok(reopened.budget.requests >= afterBackup.budget.requests);
  assert.equal((await command("branch_list")).branches.length, 1);
  assert.ok(
    (await command("memory")).items.some((row) => row.userState === "in_use"),
  );
  records.push(
    "independent_electron_process_termination_reopen_preserves_new_state_consumption_no_request_replay",
  );
  let recovery = await closeToRecovery();
  await recovery
    .getByRole("button", { name: "检查已有备份", exact: true })
    .click();
  await expect(recovery.locator(".backup-list > li").first()).toBeVisible({ timeout: 30000 });
  const backups = await maintenance("backup_status"),
    backupIndex = backups.backups.findIndex(
      (backup) => backup.backupId === backupId,
    );
  assert.ok(backupIndex >= 0);
  await recovery
    .locator(".backup-list > li")
    .nth(backupIndex)
    .getByRole("button", { name: "预览恢复", exact: true })
    .click();
  await expect(
    recovery.getByRole("region", { name: "恢复预览", exact: true }),
  ).toBeVisible();
  await expect(
    recovery.getByRole("region", { name: "恢复预览", exact: true }),
  ).toContainText(backupId);
  await shot("continuity-recovery-preview-before-native-confirmation");
  await confirmNativeMaintenance(
    () =>
      recovery.getByRole("button", { name: "恢复此备份", exact: true }).click(),
    "backup_restore",
  );
  await page
    .getByRole("button", { name: "打开恢复后的项目", exact: true })
    .click();
  await waitForProject(first.projectId);
  assert.equal(requests, beforeCrashRequests);
  hold = false;
  const later = await createTask("S09 备份后的新消费");
  await approveAndStart(later);
  await expect
    .poll(
      async () =>
        (await command("agent_read", { input: { runId: later.id } })).run
          .status,
      { timeout: 45000 },
    )
    .toBe("completed");
  recovery = await closeToRecovery();
  await recovery
    .getByRole("button", { name: "检查已有备份", exact: true })
    .click();
  await expect(recovery.locator(".backup-list > li").first()).toBeVisible({ timeout: 30000 });
  const newerBackups = await maintenance("backup_status"),
    oldIndex = newerBackups.backups.findIndex(
      (backup) => backup.backupId === backupId,
    );
  await recovery
    .locator(".backup-list > li")
    .nth(oldIndex)
    .getByRole("button", { name: "诊断此备份", exact: true })
    .click();
  await expect(
    recovery.getByRole("region", { name: "恢复诊断", exact: true }),
  ).toContainText("消费");
  await shot("continuity-recovery-newer-consumption-protected");
  records.push(
    "older_backup_diagnosed_against_newer_execution_and_consumption_facts",
  );
  const databasePath = join(project, ".sestina/state.sqlite"),
    beforeCorruption = await readFile(databasePath);
  await writeFile(join(area, "合成数据库损坏前保全.sqlite"), beforeCorruption);
  const corrupted = Buffer.from("S09_SYNTHETIC_CORRUPT_DATABASE_HEADER");
  await writeFile(databasePath, corrupted);
  await recovery
    .getByRole("button", { name: "诊断项目与恢复条件", exact: true })
    .click();
  await expect(
    recovery.getByRole("region", { name: "恢复诊断", exact: true }),
  ).toContainText("隐私事实未知");
  await expect(
    recovery.getByRole("region", { name: "恢复诊断", exact: true }),
  ).toContainText("当前数据库");
  await recovery
    .getByLabel(
      "在独立受管目录生成仅含元数据的救援结果，保全原项目与备份；结果不是完整正式项目。",
      { exact: true },
    )
    .check();
  await confirmNativeMaintenance(
    () =>
      recovery
        .getByRole("button", { name: "生成受限元数据救援", exact: true })
        .click(),
    "rescue_metadata",
  );
  const rescued = recovery.getByRole("region", {
    name: "受限救援结果",
    exact: true,
  });
  await expect(rescued).toBeVisible();
  const manifestPath = await rescued.locator("code").nth(1).innerText(),
    metadataText = await readFile(manifestPath, "utf8"),
    metadata = JSON.parse(metadataText);
  assert.equal(metadata.formalProject, false);
  assert.equal(metadata.metadataOnly, true);
  assert.ok(metadata.issues.some((issue) => issue.kind === "privacy_unknown"));
  assert.ok(!metadataText.includes("S09_SYNTHETIC_RESEARCH_BODY"));
  assert.ok(!metadataText.includes("S09_SYNTHETIC_CANDIDATE_BODY"));
  assert.deepEqual(await readFile(databasePath), corrupted);
  records.push(
    "real_database_corruption_classified_metadata_only_rescue_in_separate_directory_preserves_original_bytes",
  );
  for (const en of [false, true]) {
    if (en) {
      await switchLanguage(page, "en");
      // Locators resolve lazily, so refresh the translated summary before reuse.
      recovery = await openDetails("Backups and recovery");
    }
    for (const theme of ["light", "dark", "high_contrast"]) {
      await openPreferences(page);
      await page.locator(`input[name="theme"][value="${theme}"]`).check();
      await page
        .getByRole("button", {
          name: en ? "Apply appearance" : "应用外观",
          exact: true,
        })
        .click();
      const width = theme === "high_contrast" ? 1100 : 1440;
      await app.evaluate(
        ({ BrowserWindow }, { width, url }) => {
          const window = BrowserWindow.getAllWindows().find(
            (window) => window.webContents.getURL() === url,
          );
          window.unmaximize();
          window.setContentSize(width, 950);
        },
        { width, url: page.url() },
      );
      await page.waitForFunction((width) => innerWidth === width, width);
      await page.locator(".desktop-recovery").scrollIntoViewIfNeeded();
      await shot(`continuity-recovery-${en ? "en" : "zh"}-${theme}`);
      viewports.push({ language: en ? "en" : "zh", theme, width });
    }
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await page.keyboard.press("Tab");
  assert.ok(
    await page.evaluate(() => document.activeElement !== document.body),
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await shot("continuity-recovery-en-high-contrast-200");
  const enlargedDiagnostics = recovery.getByRole("region", { name: "Recovery diagnostics", exact: true });
  const enlargedRescue = recovery.getByRole("region", { name: "Restricted rescue result", exact: true });
  for (const [name, target] of [
    ["diagnostics", enlargedDiagnostics.getByRole("heading")],
    ["rescue", enlargedRescue.getByRole("heading")],
    ["manifest", enlargedRescue.locator("code").nth(1)],
  ]) {
    await target.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await expect(target).toBeInViewport();
    await shot(`continuity-recovery-en-high-contrast-200-${name}`);
  }
  records.push(
    "actual_recovery_diagnostics_rescue_zh_en_three_themes_keyboard_200percent",
  );
  assert.ok(
    !errors.some(
      (error) =>
        error.startsWith("renderer:") || error.startsWith("synthetic_service:"),
    ),
  );
  await writeFile(
    join(out, "electron-continuity-recovery.json"),
    JSON.stringify(
      {
        passed: true,
        area,
        project,
        records,
        requests,
        backupId,
        viewports,
        errors,
        nativeConfirmations,
        semanticQuality: "synthetic_only",
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, area, records, requests }));
} catch (error) {
  let evidenceDeadline;
  await Promise.race([
    shot("continuity-recovery-failure", app?.windows().at(-1) ?? page).catch(
      () => {},
    ),
    new Promise((resolve) => {
      evidenceDeadline = setTimeout(resolve, 5000);
    }),
  ]).finally(() => clearTimeout(evidenceDeadline));
  await writeFile(
    join(out, "electron-continuity-recovery.json"),
    JSON.stringify(
      {
        passed: false,
        error: String(error),
        body: page
          ? await page
              .locator("body")
              .innerText()
              .catch(() => "")
          : "window_not_ready",
        area,
        project,
        records,
        requests,
        viewports,
        errors,
        nativeConfirmations,
      },
      null,
      2,
    ),
  );
  console.error(error);
  process.exitCode = 1;
} finally {
  // Bypass the open-project confirmation only for this script's synthetic instance.
  const child = app?.process();
  let deadline;
  try {
    if (app)
      await Promise.race([
        app.evaluate(({ app }) => app.exit(0)).catch(() => {}),
        new Promise((resolve) => {
          deadline = setTimeout(resolve, 5000);
        }),
      ]);
  } finally {
    clearTimeout(deadline);
    try {
      await killOwnTree(ownedMainPid);
      if (child && child.exitCode === null && child.signalCode === null)
        await killOwnTree(child.pid);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
}
