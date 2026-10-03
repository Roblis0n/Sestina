import { transform } from "esbuild";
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
const area = await mkdtemp(join(out, "team-ui-")),
  project = join(area, "合成多Agent研究"),
  profile = join(area, "profile");
await mkdir(project);
let mode = "normal",
  requests = 0;
const observed = [];
const fixtureCode = await transform(
  await readFile(join(root, "tests/agent-cycle/synthetic-team.ts"), "utf8"),
  { loader: "ts", format: "esm" },
);
const { syntheticTeamTransport } = await import(
  "data:text/javascript," + encodeURIComponent(fixtureCode.code)
);
let awaitDirection = true;
const server = createServer((req, res) => {
  void (async () => {
    let raw = "";
    for await (const part of req) raw += part;
    requests++;
    const parsed = JSON.parse(raw),
      initial = JSON.parse(
        parsed.messages.find((m) => m.role === "user").content,
      );
    const scope = {
      materials: initial.materials,
      candidateRootHandle: initial.candidateRootHandle,
      tools: parsed.tools.map((t) => t.function.name),
    };
    const answer = await syntheticTeamTransport(
      scope,
      observed,
      awaitDirection,
    ).send(
      raw,
      {},
      new AbortController().signal,
      () => {},
      () => {},
    );
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              content: answer.text,
              tool_calls: answer.calls.map((c) => ({
                id: c.id,
                type: "function",
                function: {
                  name: c.name,
                  arguments: JSON.stringify(c.arguments),
                },
              })),
            },
          },
        ],
        usage: { total_tokens: answer.tokens },
      }),
    );
  })().catch((error) => {
    console.error(error);
    res.writeHead(500);
    res.end("synthetic_failure");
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
  errors = [],
  hostProbes = [];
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
const runDetail = async (id) => {
  const result=await command("agent_read",{input:{runId:id}});let before=result.olderBefore;
  for(let i=0;before!==null&&i<32;i++) {const page=await command("agent_read",{input:{runId:id,before}});result.records.unshift(...page.records);before=page.olderBefore;}
  assert.equal(before,null,"all bounded history pages inspected");return result;
};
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
  page.setDefaultTimeout(20000);
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  page.on("pageerror", (e) => errors.push(e.message));
  await select();
  await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page
    .getByLabel("项目名称", { exact: true })
    .fill("S05 S06 合成多Agent闭环");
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
    "http://127.0.0.1:" + address.port + "/v1",
  );
  assert.equal(configured.ok, true);
  for (const sample of ["A", "B"]) {
    await page.getByRole("button", { name: "材料与来源", exact: true }).click();
    await page
      .getByLabel("名称（粘贴文本请带 .txt 或 .md）")
      .fill("Source-" + sample + ".txt");
    await page
      .getByLabel("内容", { exact: true })
      .fill(
        "SYNTHETIC_SAMPLE_" +
          sample +
          "：工具使用与研究信心存在相关；样本" +
          sample +
          "未随机分配，不能据此作因果结论。",
      );
    await page.getByRole("button", { name: "保存候选", exact: true }).click();
    await page
      .getByRole("button", { name: "准备采纳审议", exact: true })
      .click();
    await trusted("确认并保存", "SYNTHETIC_SAMPLE_" + sample, {
      name: "team-material-" + sample,
    });
    await expect(
      page.getByRole("heading", { name: "保存结果", exact: true }),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await page.getByText("外部助手接入与能力", { exact: true }).click();
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Antigravity", exact: true }),
  ).toBeVisible();
  const hosts = await command("agent_hosts");
  for (const product of ["codex-cli", "pi-cli"]) {
    const h = hosts.find((h) => h.product === product);
    assert.ok(h);
    const region = page.getByRole("region", {
      name: product === "codex-cli" ? "Codex CLI" : "Pi CLI",
      exact: true,
    });
    if (!h.executable) {
      assert.equal(h.installation, "unknown");
      assert.equal(h.connected, false);
      await expect(region).toContainText("安装待确认");
      await expect(region).not.toContainText("隔离协议已连接");
      hostProbes.push({ product, version: h.version, status: "unmet_installation_prerequisite", handshake: "not_run", modelCalls: 0 });
      records.push(`${product}_not_installed_real_host_handshake_unproven`);
      continue;
    }
    const [modal] = await Promise.all([
      app.waitForEvent("window"),
      region
        .getByRole("button", { name: "探测可用协议（不调用模型）", exact: true })
        .click(),
    ]);
    await expect(modal.locator("pre")).toContainText(
      JSON.stringify(h.executable).slice(1, -1),
    );
    await clickTrustedChoice(modal, "#confirm", `host-${product}`);
    // Version/help discovery is deliberately not a native-tools handshake.
    // Only the reviewed no-tools Pi entry may establish a live connection.
    await expect.poll(async () =>
      (await command("agent_hosts")).find((host) => host.product === product)
        .connectionState,
    { timeout: 30000 }).toBe(product === "codex-cli" ? "probe_only" : "handshake_verified");
    const probed = (await command("agent_hosts")).find((host) => host.product === product);
    assert.equal(probed.product, product);
    assert.equal(probed.installation, "found");
    assert.equal(typeof probed.version, "string");
    assert.ok(probed.version.length > 0);
    await expect(region).toContainText(probed.version);
    if (product === "codex-cli") {
      assert.equal(probed.connected, false);
      assert.equal(probed.executionBoundary, "unverified");
      assert.equal(probed.runnable, "context_candidate_handoff");
      assert.ok(probed.limitations.includes("host_execution_boundary_unverified"));
      await expect(region).toContainText("未连接");
      await expect(region).not.toContainText("隔离协议已连接");
      await expect(region.getByRole("button", { name: "断开本次连接", exact: true })).toHaveCount(0);
    } else {
      assert.equal(probed.connected, true);
      assert.equal(probed.executionBoundary, "no_tools");
      await expect(region).toContainText("隔离协议已连接");
    }
    hostProbes.push({ product, version: probed.version, connectionState: probed.connectionState, connected: probed.connected, executionBoundary: probed.executionBoundary, modelCalls: 0 });
    await region.getByText("查看逐项协议能力与证据", { exact: true }).click();
    await shot("team-host-" + product);
    if (probed.connected)
      await region
        .getByRole("button", { name: "断开本次连接", exact: true })
        .click();
    await expect(region).toContainText("未连接");
  }
  assert.equal(requests, 0);
  records.push("available_host_probes_no_model_calls_unmet_host_evidence_preserved");
  await page.getByText("外部助手接入与能力", { exact: true }).click();
  await page.getByLabel("协作方式", { exact: true }).selectOption("open");
  await page.getByLabel("同时在途模型请求上限", { exact: true }).fill("2");
  await page.getByRole("group", { name: "建立任务", exact: true }).getByLabel("模型请求总次数", { exact: true }).fill("90");
  await page.getByRole("group", { name: "建立任务", exact: true }).getByLabel("工具调用总次数", { exact: true }).fill("160");
  await page
    .getByLabel("待核查论断或任务目标", { exact: true })
    .fill("公开核查样本 A 和 B，保留相关与因果解释的争议");
  const boxes = page
    .getByRole("group", { name: "获准材料版本", exact: true })
    .getByRole("checkbox");
  for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).check();
  await page.getByRole("button", { name: "保存任务草稿", exact: true }).click();
  await trusted("批准任务范围", "公开核查样本 A 和 B", {
    name: "team-scope-approved",
  });
  const run = (await command("agent_list"))[0];
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect
    .poll(async () => (await runDetail(run.id)).run.status, { timeout: 60000 })
    .toBe("awaiting_user");
  let detail = await runDetail(run.id);
  assert.equal(detail.tasks.length, 3);
  assert.equal(
    new Set(
      detail.records
        .filter((r) => r.kind === "checkpoint")
        .map((r) => r.agentId),
    ).size,
    3,
  );
  assert.ok(
    detail.records.some(
      (r) => r.kind === "message" && r.payload.kind === "critique",
    ),
  );
  const oldCandidates = detail.records.filter((r) => r.kind === "candidate");
  assert.equal(oldCandidates.length, 2);
  const bCandidate = oldCandidates.find((r) => r.agentId === "worker:b");
  assert.ok(bCandidate);
  await shot("team-discussion-before-direction");
  const room = page.getByRole("region", { name: "协作会话室", exact: true });
  await room.getByLabel("参与者", { exact: true }).selectOption("worker:b");
  await room.getByLabel("争议标识", { exact: true }).fill("selection-bias");
  await shot("team-filter-dispute");
  await room.getByLabel("争议标识", { exact: true }).fill("");
  await room.getByLabel("参与者", { exact: true }).selectOption("");
  await room
    .getByRole("button", { name: "暂停此参与者", exact: true })
    .last()
    .click();
  await expect(room).toContainText("已停止新派发");
  await shot("team-worker-paused");
  await page
    .getByLabel("新的任务目标", { exact: true })
    .fill("只讨论样本 A；样本 B 只留在历史，保留未解决的因果争议");
  await page
    .getByLabel("改用上方选定的材料与外发范围", { exact: true })
    .check();
  await page.getByText("建立新的研究任务或调整材料选择",{exact:true}).click();
  await page
    .getByRole("group", { name: "获准材料版本", exact: true })
    .getByLabel(/Source-A/)
    .check();
  await trusted("确认任务调整", "只讨论样本 A", { name: "team-direction-A" });
  await expect
    .poll(async () => (await runDetail(run.id)).run.status)
    .toBe("paused");
  assert.equal((await runDetail(run.id)).run.scope.materials.length, 1);
  records.push(
    "three_isolated_instances_reads_A_B_questions_supplemental_reads_challenges_candidate_B_history_user_direction",
  );
  awaitDirection = false;
  const beforeRestart = requests;
  await page.evaluate(async () => window.sestinaDesktop.methods.closeProject());
  await page.reload();
  await select();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await chooseTask("只讨论样本 A；样本 B 只留在历史，保留未解决的因果争议");
  assert.equal(requests, beforeRestart);
  await page.getByRole("button", { name: "核验并继续", exact: true }).click();
  await expect
    .poll(async () => (await runDetail(run.id)).run.status, { timeout: 60000 })
    .toBe("completed");
  detail = await runDetail(run.id);
  const final = detail.records.filter(
    (r) => r.kind === "candidate" && r.goalRevision === 2,
  );
  assert.equal(final.length, 3);
  const summary = final.find((r) => r.agentId === "coordinator");
  assert.ok(summary);
  const content = await command("agent_candidate", {
    input: { runId: run.id, candidateId: summary.id },
  });
  assert.ok(JSON.stringify(content).includes("SYNTHETIC_SAMPLE_A"));
  assert.ok(!JSON.stringify(content).includes("SYNTHETIC_SAMPLE_B"));
  assert.ok(
    detail.records.some((r) => r.id === bCandidate.id && r.goalRevision === 1),
  );
  await shot("team-complete-current-and-history");
  records.push(
    "manual_reopen_resume_current_goal_A_only_source_linked_summary_old_B_retained_no_resend",
  );
  // Candidate selection still enters the existing Review and native authority dialog.
  const summaryCard = page.getByRole("group",{name:"汇总候选.md",exact:true});
  await summaryCard
    .getByRole("button", { name: "进入审议", exact: true })
    .click();
  await page
    .getByRole("button", { name: "跳过评估，继续处理", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "研究操作", exact: true })
    .selectOption("add_evidence");
  await page
    .getByRole("textbox", { name: "具体内容", exact: true })
    .fill("仅样本 A 支持关联；选择偏差和因果解释仍未解决。");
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
    .fill("Source-A.txt，合成非随机观察资料");
  await page
    .getByRole("textbox", { name: "理由", exact: true })
    .fill("用户查看来源与公开分歧后采纳关联性证据。");
  await page.getByRole("button", { name: "查看修改", exact: true }).click();
  await trusted("确认并保存", "选择偏差和因果解释仍未解决", {
    name: "team-review-receipt",
  });
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await chooseTask("只讨论样本 A；样本 B 只留在历史，保留未解决的因果争议");
  await appearance("light");
  await shot("team-zh-light");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await appearance("dark", true);
  await shot("team-en-dark");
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
  );
  await page.keyboard.press("Tab");
  assert.ok(
    await page.evaluate(() => document.activeElement !== document.body),
  );
  await shot("team-en-high-contrast-200");
  await page.getByRole("region",{name:"Collaboration room",exact:true}).scrollIntoViewIfNeeded();
  await shot("team-room-high-contrast-200");
  await page.evaluate(() => (document.documentElement.style.fontSize = ""));
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1440, 1000),
  );
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await appearance("dark");
  await shot("team-zh-dark");
  const beforeClose = requests;
  await page.evaluate(async () => window.sestinaDesktop.methods.closeProject());
  await page.reload();
  await select();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await chooseTask("只讨论样本 A；样本 B 只留在历史，保留未解决的因果争议");
  const reopened = await runDetail(run.id),
    candidate = reopened.records.find((r) => r.id === summary.id),
    review = await command("read", { reviewId: candidate.payload.reviewId });
  assert.equal(requests, beforeClose);
  assert.equal(review.review.status, "committed");
  assert.ok(review.review.terminalOutcome.receiptId);
  assert.equal(reopened.budget.requests, detail.budget.requests);
  await shot("team-final-reopen");
  records.push(
    "native_user_review_receipt_reopened_budget_tasks_messages_candidates_sources",
    "zh_en_light_dark_high_contrast_desktop_keyboard_200percent",
  );
  await writeFile(
    join(out, "electron-team.json"),
    JSON.stringify(
      { passed: true, scope: "synthetic_team_workflow_and_available_host_probes", realHostAcceptance: "not_established", semanticQuality: "synthetic_only", initializedMs, area, records, requests, errors, hostProbes },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, records, requests, area }));
} catch (error) {
  console.error(error);
  await shot("team-failure").catch(() => {});
  await writeFile(
    join(out, "electron-team.json"),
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
        records,
        requests,
        errors,
        hostProbes,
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
