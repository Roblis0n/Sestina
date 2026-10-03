import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
const root = resolve("."),
  out = join(root, ".tmp/agent-cycle");
await mkdir(out, { recursive: true });
const area = await mkdtemp(join(out, "agent-ui-")),
  project = join(area, "合成单Agent研究"),
  profile = join(area, "profile");
await mkdir(project);
let mode = "normal",
  requests = 0;
const observed = [];
const server = createServer((req, res) => {
  void (async () => {
    let raw = "";
    for await (const part of req) raw += part;
    requests++;
    const request = JSON.parse(raw);
    observed.push({
      path: req.url,
      tools: request.tools.map((t) => t.function.name),
    });
    if (mode === "hold") return;
    const results = request.messages.filter((m) => m.role === "tool"),
      initial = JSON.parse(
        request.messages.find((m) => m.role === "user").content,
      ),
      m = initial.materials[0];
    let calls = [];
    if (mode !== "direction") {
      if (!results.length)
        calls = [
          {
            id: "read-1",
            type: "function",
            function: {
              name: "read_source",
              arguments: JSON.stringify({
                artifactId: m.artifactId,
                revisionId: m.revisionId,
                fragmentId: m.fragmentIds[0],
                offset: 0,
                limit: 6000,
              }),
            },
          },
        ];
      else if (!results.some((r) => JSON.parse(r.content).candidateId)) {
        const source = results
          .map((r) => JSON.parse(r.content))
          .find((s) => s.text?.includes("不能据此作因果结论"));
        if (!source) {
          assert.ok(
            m.fragmentIds[results.length],
            "a relevant real fragment remains",
          );
          calls = [
            {
              id: `read-${results.length + 1}`,
              type: "function",
              function: {
                name: "read_source",
                arguments: JSON.stringify({
                  artifactId: m.artifactId,
                  revisionId: m.revisionId,
                  fragmentId: m.fragmentIds[results.length],
                  offset: 0,
                  limit: 6000,
                }),
              },
            },
          ];
        } else
          calls = [
            {
              id: "opinion-1",
              type: "function",
              function: {
                name: "submit_opinion",
                arguments: JSON.stringify({
                  name: "合成论断核查.md",
                  text: `# 合成核查候选\n\n来源：${source.sourceKey}\n定位：${JSON.stringify(source.sourceRef.locator)}\n\n${source.text}\n\n证据不足：横截面相关不足以支持因果论断，也不能证明因果关系不存在。`,
                  rootHandle: initial.candidateRootHandle,
                  sources: [source.sourceKey],
                  verdict: "insufficient",
                  publicReason: "未随机分配，缺少支持因果推断的研究设计。",
                }),
              },
            },
          ];
      }
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: calls.length ? "tool_calls" : "stop",
            message: {
              content:
                mode === "direction"
                  ? "请澄清本次核查的边界。"
                  : "已处理本次批准范围。",
              tool_calls: calls,
              reasoning_content: "UNSAVED_SYNTHETIC_REASONING",
            },
          },
        ],
        usage: { total_tokens: 20 },
      }),
    );
  })().catch((error) => {
    console.error("synthetic_service_failure", error);
    res.writeHead(500);
    res.end("synthetic_service_failure");
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const launchedAt = performance.now();
let initializedMs;
const app = await _electron.launch({
  chromiumSandbox: true,
  executablePath: createRequire(join(root, "apps/desktop/package.json"))(
    "electron",
  ),
  args: [join(root, "apps/desktop"), "--user-data-dir=" + profile],
  env,
});
const records = [],
  errors = [];
app.process().stderr.on("data", (d) => errors.push(String(d)));
let page;
const shot = async (name, target = page) => {
  await target.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  const png = await app.evaluate(
    async ({ BrowserWindow }, url) =>
      (
        await BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL() === url)
          .capturePage(undefined, { stayAwake: true, stayHidden: false })
      )
        .toPNG()
        .toString("base64"),
    target.url(),
  );
  await writeFile(join(out, name + ".png"), Buffer.from(png, "base64"));
};
const command = async (action, body = {}) =>
  page.evaluate(
    async ({ action, body }) => {
      const s = (await window.sestinaDesktop.methods.kernelStatus()).value,
        r = await window.sestinaDesktop.commands[action]({
          action,
          projectId: s.projectId,
          sessionGeneration: s.sessionGeneration,
          ...body,
        });
      if (!r.ok) throw Error(JSON.stringify(r.error));
      return r.value;
    },
    { action, body },
  );
const select = async () => {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
};
const clickTrustedChoice = async (modal, selector, name) => {
  const marker = `synthetic-trusted-click:${name}:${selector}`;
  let crashed = false;
  modal.once("crash", () => { crashed = true; });
  await modal.evaluate(({ selector, marker }) => {
    document.querySelector(selector).addEventListener("click", (event) => {
      if (event.isTrusted) console.info(marker);
    }, { capture: true, once: true });
  }, { selector, marker });
  const [closed, clicked, action] = await Promise.allSettled([
    modal.waitForEvent("close", { timeout: 15000 }),
    modal.waitForEvent("console", { predicate: (message) => message.text() === marker, timeout: 15000 }),
    modal.locator(selector).click(),
  ]);
  if (closed.status === "rejected") throw closed.reason;
  if (clicked.status === "rejected") throw clicked.reason;
  assert.equal(crashed, false);
  assert.equal(modal.isClosed(), true);
  if (action.status === "rejected")
    assert.match(String(action.reason), /^Error: locator\.click: Target page, context or browser has been closed\b/);
  assert.equal(page.isClosed(), false);
  assert.equal(app.process().exitCode, null);
  assert.equal(app.process().signalCode, null);
  assert.equal(await page.evaluate(() => Boolean(window.sestinaDesktop)), true);
};
const trusted = async (
  button,
  expected,
  { cancel = false, name = "agent-trusted" } = {},
) => {
  const trigger = page.getByRole("button", { name: button, exact: true });
  await expect(trigger).toBeEnabled();
  const [modal] = await Promise.all([
    app.waitForEvent("window"),
    trigger.click(),
  ]);
  await expect(modal.locator("pre")).toContainText(expected);
  await expect(modal.locator("#confirm")).toBeEnabled();
  await shot(name, modal);
  await clickTrustedChoice(modal, cancel ? "#cancel" : "#confirm", name);
  await expect
    .poll(async () => {
      try {
        await command("agent_list");
        return true;
      } catch (e) {
        if (String(e).includes("confirmation_in_progress")) return false;
        throw e;
      }
    })
    .toBe(true);
};
const createTask = async (goal) => {
  if(!(await page.getByLabel("待核查论断或任务目标",{exact:true}).isVisible()))await page.getByText("建立新的研究任务或调整材料选择",{exact:true}).click();
  await page.getByLabel("待核查论断或任务目标", { exact: true }).fill(goal);
  await page
    .getByRole("group", { name: "获准材料版本", exact: true })
    .getByRole("checkbox")
    .first()
    .check();
  await page.getByRole("button", { name: "保存任务草稿", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "批准任务范围", exact: true }),
  ).toBeEnabled();
  return (await command("agent_list"))[0];
};
const runDetail = async (id) => command("agent_read", { input: { runId: id } });
const chooseTask = async (goal) =>
  page
    .getByRole("listitem")
    .filter({ hasText: goal })
    .getByRole("button")
    .click();
const appearance = async (theme, en = false) => {
  await page
    .getByRole("button", { name: en ? "Appearance" : "外观", exact: true })
    .click();
  await page.locator(`input[name="theme"][value="${theme}"]`).check();
  await page
    .getByRole("button", {
      name: en ? "Apply appearance" : "应用外观",
      exact: true,
    })
    .click();
};
const helper = async (...args) =>
  new Promise((resolve, reject) => {
    const child = spawn(
      join(root, "apps/desktop/dist/companion", process.platform === "win32" ? "node.exe" : "node"),
      [
        join(
          root,
          "apps/desktop/dist/companion/skills/sestina-research-integrity/scripts/candidate.mjs",
        ),
        ...args,
      ],
      {
        windowsHide: true,
        stdio: "pipe",
        env: { ...env, HOME: area, USERPROFILE: area },
      },
    );
    let text = "",
      error = "";
    child.stdout.on("data", (p) => (text += p));
    child.stderr.on("data", (p) => (error += p));
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0 ? resolve(text) : reject(Error(error)),
    );
  });
try {
  page = await app.firstWindow();
  initializedMs = performance.now() - launchedAt;
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  page.on("pageerror", (e) => errors.push(e.message));
  await select();
  await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page
    .getByLabel("项目名称", { exact: true })
    .fill("S03 S04 合成研究闭环");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  const configured = await page.evaluate(
    async (baseUrl) =>
      window.sestinaDesktop.methods.providerSave({
        input: {
          providerId: "synthetic-local",
          baseUrl,
          model: "synthetic",
          timeoutMs: 15000,
          maxOutputTokens: 4096,
        },
      }),
    `http://127.0.0.1:${address.port}/v1`,
  );
  assert.equal(configured.ok, true);
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  await page
    .getByLabel("名称（粘贴文本请带 .txt 或 .md）")
    .fill("Source-A_v1.txt");
  const source = await readFile(
    join(
      root,
      "tests/fixtures/agent-cycle/Source-A_v1.txt",
    ),
    "utf8",
  );
  await page.getByLabel("内容", { exact: true }).fill(source);
  await page.getByRole("button", { name: "保存候选", exact: true }).click();
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await trusted("确认并保存", "不能据此作因果结论", {
    name: "agent-material-approved",
  });
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const first = await createTask(
    "Source-A 是否证明工具使用因果性地提高研究信心？",
  );
  await trusted("批准任务范围", "后续请求在本次批准的范围内执行", {
    cancel: true,
    name: "agent-grant-cancel",
  });
  assert.equal((await runDetail(first.id)).run.grantRevision, 0);
  assert.equal(requests, 0);
  await trusted("批准任务范围", "/v1/chat/completions", {
    name: "agent-grant-approved",
  });
  await expect(
    page.getByRole("button", { name: "开始任务", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect
    .poll(async () => (await runDetail(first.id)).run.status)
    .toBe("completed");
  await expect(
    page.getByRole("button", { name: "查看候选", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "查看候选", exact: true }).click();
  await expect(page.locator("pre").last()).toContainText("证据不足");
  assert.ok(requests >= 3);
  assert.ok(
    !JSON.stringify(await runDetail(first.id)).includes(
      "UNSAVED_SYNTHETIC_REASONING",
    ),
  );
  const exportedFile = join(area, "导出候选.md");
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, exportedFile);
  await page.getByRole("button", { name: "导出候选", exact: true }).click();
  await expect
    .poll(async () => readFile(exportedFile, "utf8").catch(() => ""))
    .toContain("证据不足");
  records.push("native_candidate_export");
  await shot("agent-completed-candidate");
  records.push(
    "empty_project_source_task_grant_cancel_approve_real_pi_read_located_insufficient_candidate",
  );
  await page.getByRole("button", { name: "进入审议", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "建议内容", exact: true }),
  ).toHaveValue(/证据不足/);
  await page
    .getByRole("button", { name: "跳过评估，继续处理", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "研究操作", exact: true })
    .selectOption("create_decision");
  await page
    .getByRole("textbox", { name: "具体内容", exact: true })
    .fill("先确认研究方向");
  await page
    .getByRole("textbox", { name: "理由", exact: true })
    .fill("检查空项目的决定边界");
  await page.getByRole("button", { name: "查看修改", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("保存决定前请先保存简报");
  await page
    .getByRole("combobox", { name: "研究操作", exact: true })
    .selectOption("add_evidence");
  await page
    .getByRole("textbox", { name: "具体内容", exact: true })
    .fill("依据 Source-A 的横截面材料，暂不作因果性结论。");
  await page
    .getByRole("combobox", { name: "证据类别", exact: true })
    .selectOption("literature_source");
  await page
    .getByRole("combobox", { name: "证据状态", exact: true })
    .selectOption("current");
  await page
    .getByRole("combobox", { name: "推断范围", exact: true })
    .selectOption("associational");
  await page
    .getByRole("textbox", { name: "来源说明", exact: true })
    .fill("合成 Source-A_v1.txt 的段落2，非随机横截面观察。");
  await page
    .getByRole("textbox", { name: "来源中的位置（可选）", exact: true })
    .fill("段落2 / fragment-4 / 字符85–135");
  await page
    .getByRole("textbox", { name: "理由", exact: true })
    .fill("用户核对候选的来源定位后确认该证据边界。");
  await page.getByRole("button", { name: "查看修改", exact: true }).click();
  await trusted("确认并保存", "暂不作因果性结论", {
    name: "agent-user-adoption",
  });
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
  records.push("user_review_canonical_effect_receipt");
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  mode = "direction";
  const second = await createTask("先明确核查边界");
  await trusted("批准任务范围", "先明确核查边界");
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect
    .poll(async () => (await runDetail(second.id)).run.status)
    .toBe("awaiting_user");
  await chooseTask(second.goal);
  await page
    .getByLabel("新的任务目标", { exact: true })
    .fill("只核查 Source-A 因果论断的证据边界");
  await trusted("确认任务调整", "只核查 Source-A 因果论断的证据边界", {
    name: "agent-direction",
  });
  await expect
    .poll(async () => (await runDetail(second.id)).run.status)
    .toBe("paused");
  const beforeClose = requests;
  await page.evaluate(async () => window.sestinaDesktop.methods.closeProject());
  await page.reload();
  await select();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await chooseTask("只核查 Source-A 因果论断的证据边界");
  assert.equal(requests, beforeClose);
  assert.equal((await runDetail(second.id)).run.grantRevision, 2);
  await shot("agent-reopened-paused");
  mode = "normal";
  await page.getByRole("button", { name: "核验并继续", exact: true }).click();
  await expect
    .poll(async () => (await runDetail(second.id)).run.status)
    .toBe("completed");
  records.push(
    "direction_subset_derives_grant_budget_preserved_reopen_manual_resume",
  );
  mode = "hold";
  const third = await createTask("用于暂停恢复验证的合成任务");
  await trusted("批准任务范围", "用于暂停恢复验证");
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await runDetail(third.id)).records.filter(
          (r) => r.kind === "attempt" && r.payload.state === "sent",
        ).length,
    )
    .toBe(1);
  await page.getByRole("button", { name: "暂停", exact: true }).click();
  await expect
    .poll(async () => (await runDetail(third.id)).run.status)
    .toBe("uncertain");
  await shot("agent-unknown-after-pause");
  await page.getByRole("button", { name: "取消任务", exact: true }).click();
  await expect
    .poll(async () => (await runDetail(third.id)).run.revocationEpoch)
    .toBeGreaterThan(0);
  records.push("pause_propagates_abort_unknown_consumption_cancel_revokes");
  mode = "normal";
  const fourth = await createTask(
    "通用候选交接合成任务" + "；核查证据边界并保留来源定位".repeat(35),
  );
  await trusted("批准任务范围", "通用候选交接合成任务");
  await page
    .getByLabel("本机会话标识", { exact: true })
    .fill("fake-host-electron-session");
  await trusted("批准本次交接", "fake-host-electron-session", {
    name: "agent-host-approval",
  });
  await expect(
    page.getByRole("button", { name: "关闭候选桥", exact: true }),
  ).toBeVisible();
  const connection = JSON.parse(await page.locator("pre").last().innerText()),
    connectionFile = join(area, "connection.json"),
    contextFile = join(area, "context.json"),
    candidateFile = join(area, "Host候选.py"),
    proposalFile = join(area, "proposal.json");
  await writeFile(connectionFile, JSON.stringify(connection));
  await helper("context", connectionFile, contextFile);
  const context = JSON.parse(await readFile(contextFile, "utf8"));
  assert.equal(context.bundle.hostSessionId, "fake-host-electron-session");
  await writeFile(
    candidateFile,
    `# 合成 Host 候选\n来源：${JSON.stringify(context.bundle.sources[0].sourceRef.locator)}\n当前材料不足以支持因果结论。\n# Unexecuted synthetic script\nraise RuntimeError("UNEXECUTED_SYNTHETIC_SCRIPT")`,
  );
  await helper(
    "propose",
    contextFile,
    candidateFile,
    "insufficient",
    "只有横截面相关资料",
    proposalFile,
  );
  const submitted = JSON.parse(
    await helper("submit", connectionFile, proposalFile),
  );
  assert.equal(submitted.authority, "draft_only");
  assert.equal(submitted.candidate.scriptExecution, "unavailable_not_run");
  assert.deepEqual(
    JSON.parse(await helper("submit", connectionFile, proposalFile)),
    submitted,
  );
  assert.equal(
    (await runDetail(fourth.id)).records.filter((r) => r.kind === "candidate")
      .length,
    1,
  );
  await helper("status", connectionFile, submitted.proposalId);
  await page.getByRole("button", { name: "关闭候选桥", exact: true }).click();
  await helper(
    "offline",
    context.bundle.projectId,
    candidateFile,
    join(area, "可导入候选.json"),
  );
  records.push(
    "built_companion_skill_context_proposal_submit_replay_status_offline_fallback",
  );
  await appearance("light");
  await shot("agent-zh-light");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await appearance("dark", true);
  await chooseTask(fourth.goal);
  await shot("agent-en-dark");
  await appearance("high_contrast", true);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1100, 850),
  );
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  await page
    .getByRole("button", { name: "Inspect full scope and grant", exact: true })
    .click();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "no page-wide overflow at 200 percent",
  );
  await page.keyboard.press("Tab");
  assert.ok(
    await page.evaluate(() => document.activeElement !== document.body),
  );
  await shot("agent-en-high-contrast-200");
  await page.evaluate(() => (document.documentElement.style.fontSize = ""));
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1440, 1000),
  );
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await appearance("dark");
  await shot("agent-zh-dark");
  records.push("zh_en_light_dark_high_contrast_1100_1440_keyboard_200percent");
  await page.evaluate(async () => window.sestinaDesktop.methods.closeProject());
  await page.reload();
  await select();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await chooseTask(first.goal);
  await expect(
    page.getByText("已进入审议，可查看处理结果", { exact: false }),
  ).toBeVisible();
  const reopened = await runDetail(first.id),
    candidate = reopened.records.find((r) => r.kind === "candidate");
  assert.ok(candidate.payload.reviewId);
  const reviewed = await command("read", {
    reviewId: candidate.payload.reviewId,
  });
  assert.equal(reviewed.review.status, "committed");
  assert.ok(reviewed.review.terminalOutcome.receiptId);
  await shot("agent-final-reopen");
  records.push("reopen_source_candidate_review_receipt_link");
  await writeFile(
    join(out, "electron-agent.json"),
    JSON.stringify(
      {
        passed: true,
        initializedMs,
        area,
        records,
        requests,
        observed,
        errors,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, records, requests, area }));
} catch (error) {
  await shot("agent-failure").catch(() => {});
  await writeFile(
    join(out, "electron-agent.json"),
    JSON.stringify(
      {
        passed: false,
        error: String(error),
        body: page ? await page.locator("body").innerText().catch(()=>"") : "window_not_ready",
        area,
        records,
        requests,
        errors,
      },
      null,
      2,
    ),
  );
  console.error(error);
  process.exitCode = 1;
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
