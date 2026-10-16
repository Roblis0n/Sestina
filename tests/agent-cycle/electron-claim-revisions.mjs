import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve("."),
  resume = process.env.SESTINA_CLAIM_UI_RESUME,
  area = resume
    ? resolve(resume)
    : await mkdtemp(join(root, ".tmp/agent-cycle/claim-revisions-")),
  project = join(area, "合成稿件修订"),
  profile = join(area, "profile");
assert.ok(area.startsWith(join(root, ".tmp/agent-cycle/claim-revisions-")));
if (!resume) await mkdir(project);
const earlier = resume
  ? JSON.parse(await readFile(join(area, "report.json"), "utf8"))
  : undefined;
const records = [...(earlier?.records ?? [])],
  requests = [...(earlier?.requests ?? [])],
  errors = [],
  screens = [];
const viewports = [];
const inheritedRequests = requests.length;
const goal = "合成稿件的逐论断核查与修订";
// Pasted textarea content has LF newlines. Byte-preserving CRLF/BOM cases are
// separately exercised through immutable managed intake in claim-revision.test.ts.
const original =
  "\ufeff甲断言。\n乙断言。\n丙断言。\n研究范围：独立描述与相关性，不能推断因果。\n";
let stage = "launch",
  app,
  page;
const report = async (passed, extra = {}) =>
  writeFile(
    join(area, resume ? "reopen-final-build.json" : "report.json"),
    JSON.stringify(
      {
        passed,
        stage,
        area,
        project,
        records,
        requests,
        errors,
        screens,
        viewports,
        externalModelRequests: 0,
        currentSegmentRequests: requests.length - inheritedRequests,
        ...(resume ? { continuedFrom: "report.json" } : {}),
        ...extra,
      },
      null,
      2,
    ),
  );
const server = createServer((request, response) => {
  void (async () => {
    let raw = "";
    for await (const p of request) raw += p;
    const body = JSON.parse(raw);
    assert.equal(
      request.headers.authorization,
      "Bearer synthetic-ui-engineering-key",
    );
    const task = body.messages
      .filter((m) => m.role === "user")
      .map((m) => {
        try {
          return JSON.parse(m.content);
        } catch {
          return {};
        }
      })
      .find((m) => m.workflow && m.materials);
    assert.equal(task.workflow.kind, "claim_check");
    assert.equal(task.workflow.config.incremental, undefined);
    const mappings = task.workflow.config.mappings,
      results = body.messages
        .filter((m) => m.role === "tool")
        .map((m) => JSON.parse(m.content)),
      reads = results.filter(
        (r) => typeof r.sourceKey === "string" && typeof r.text === "string",
      );
    const materials = task.materials.flatMap((m) =>
      m.fragmentIds.map((fragmentId) => ({
        ...m,
        fragmentId,
        key: `${m.artifactId}:${m.revisionId}:${fragmentId}`,
      })),
    );
    const next = materials.find(
      (m) =>
        !(mappings.length === 3 && m.fragmentId === "fragment-4") &&
        !reads.some((r) => r.sourceKey === m.key),
    );
    let tool;
    if (next)
      tool = {
        id: `read-${reads.length}`,
        name: "read_source",
        args: {
          artifactId: next.artifactId,
          revisionId: next.revisionId,
          fragmentId: next.fragmentId,
          offset: 0,
          limit: 6000,
        },
      };
    else if (!results.some((r) => r.candidateId))
      tool = {
        id: "claim-result",
        name: "save_candidate",
        args: {
          name: "合成论断核查.json",
          rootHandle: task.candidateRootHandle,
          sources: reads.map((r) => r.sourceKey),
          text: JSON.stringify({
            schemaVersion: "1.0.0",
            kind: "claim_check",
            workflowRevision: task.workflow.revision,
            rulesRevision: null,
            rows: mappings.map((m) => ({
              id: m.id,
              status: "insufficient_evidence",
              reason: "实际合成来源仅提供描述或关联，不能推断因果。",
              citations: m.sourceKeys.map((key) => {
                const r = reads.find((r) => r.sourceKey === key);
                assert.ok(r, "citation must come from a real tool read");
                return {
                  sourceKey: key,
                  start: 0,
                  end: r.text.length,
                  quote: r.text,
                };
              }),
              unverified: ["科研有效性未经验证"],
              inference: "association",
              ...(mappings.length === 3
                ? { textRevision: `${m.claim}（模型建议）` }
                : {}),
            })),
          }),
        },
      };
    requests.push({
      stage,
      mappings: mappings.map((m) => m.id),
      materials: task.materials,
      reads: reads.map((r) => r.sourceKey),
      tool: tool?.name ?? "stop",
    });
    response.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (delta, finish) =>
      `data: ${JSON.stringify({ id: "synthetic-claim-cycle", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    response.write(
      chunk(
        tool
          ? {
              tool_calls: [
                {
                  index: 0,
                  id: tool.id,
                  type: "function",
                  function: {
                    name: tool.name,
                    arguments: JSON.stringify(tool.args),
                  },
                },
              ],
            }
          : { content: "合成候选已保存，等待用户审议。" },
        null,
      ),
    );
    response.end(chunk({}, tool ? "tool_calls" : "stop") + "data: [DONE]\n\n");
  })().catch((e) => {
    errors.push(String(e));
    response.destroy();
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
async function launch() {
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
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  await page.waitForFunction(() => !!window.sestinaDesktop);
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "外观", exact: true }),
  ).toBeVisible();
  page.on("pageerror", (e) => errors.push(`renderer:${e.message}`));
}
const command = async (action, body = {}) =>
  page.evaluate(
    async ({ action, body }) => {
      const s = (await window.sestinaDesktop.methods.kernelStatus()).value;
      const r = await window.sestinaDesktop.commands[action]({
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
async function shot(name, target = page) {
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
  await writeFile(join(area, `${name}.png`), Buffer.from(png, "base64"));
  screens.push(name);
}
async function trusted(trigger, text, name, next = false) {
  const window = app.waitForEvent("window"),
    work = Promise.resolve().then(trigger);
  const modal = await window;
  await expect(modal.locator("pre")).toContainText(text);
  await expect(modal.locator("#confirm")).toBeEnabled();
  if (name) await shot(name, modal);
  const following = next ? app.waitForEvent("window") : undefined;
  await modal.locator("#confirm").click();
  if (following) {
    await work;
    return following;
  }
  await work;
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
}
async function selectProject(create = false) {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  if (create) {
    await page.getByText("在此文件夹创建项目", { exact: true }).click();
    await page
      .getByLabel("项目名称", { exact: true })
      .fill("合成稿件修订与增量复核");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "创建项目", exact: true }).click();
  } else
    await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect
    .poll(
      async () => {
        try {
          await command("agent_list");
          return true;
        } catch (error) {
          if (String(error).includes("illegal_transition")) return false;
          throw error;
        }
      },
      { timeout: 15000 },
    )
    .toBe(true);
}
async function addMaterial(name, text, target) {
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill(name);
  await page.getByLabel("内容", { exact: true }).fill(text);
  await page.getByRole("button", { name: "保存候选", exact: true }).click();
  if (target)
    await page
      .getByRole("combobox", { name: /^采纳方式/ })
      .selectOption(target);
  const candidate = page
    .locator(".kernel-review-list li")
    .filter({ hasText: name })
    .last();
  await candidate
    .getByRole("button", { name: "准备采纳审议", exact: true })
    .click();
  await trusted(
    () => page.getByRole("button", { name: "确认并保存", exact: true }).click(),
    name,
  );
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
}
async function material(name) {
  const a = (await command("materials")).artifacts.find(
    (a) => a.title === name,
  );
  const source = await command("material_source", {
    input: { artifactId: a.id, revisionId: a.activeRevisionId },
  });
  return {
    artifactId: a.id,
    revisionId: a.activeRevisionId,
    fragmentIds: source.fragments.map((f) => f.id),
    contentHash: source.material.parsed.digest,
    permissionVersion: source.material.privacyVersion,
    outbound: true,
  };
}
const key = (m, f = "fragment-1") => `${m.artifactId}:${m.revisionId}:${f}`;
async function selectRun(id) {
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const runs = (await command("agent_list")).filter((r) => r.goal === goal),
    index = runs.findIndex((r) => r.id === id);
  assert.ok(index >= 0);
  await page
    .getByRole("region", { name: "研究任务", exact: true })
    .locator(":scope > ul > li > button")
    .filter({ hasText: goal })
    .nth(index)
    .click();
}
async function execute(run) {
  await selectRun(run.id);
  await trusted(
    () =>
      page.getByRole("button", { name: "批准任务范围", exact: true }).click(),
    goal,
  );
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await command("agent_read", { input: { runId: run.id } })).run.status,
      { timeout: 150000, intervals: [1000, 2000] },
    )
    .toBe("completed");
  return command("workflow_read", { input: { runId: run.id } });
}
async function createRun(materials, mappings, id) {
  return command("agent_create", {
    input: {
      requestId: id,
      goal,
      materials,
      workflow: {
        schemaVersion: "1.0.0",
        kind: "claim_check",
        revision: 1,
        config: { document: key(materials[0]), mappings },
      },
      hostProduct: "pi-cli",
      managedPi: {
        schemaVersion: "1.0.0",
        maxTokens: 200000,
        maxDurationMs: 300000,
      },
      budget: {
        requests: 15,
        tools: 40,
        outputTokens: 1024,
        candidateBytes: 2097152,
        concurrency: 1,
      },
      validUntil: new Date(Date.now() + 7200000).toISOString(),
    },
  });
}

try {
  if (resume) {
    stage = "final-build-reopen";
    await launch();
    await selectProject();
    const runs = (await command("agent_list")).filter((r) => r.goal === goal),
      first = runs.find((r) => r.scope.workflow?.config.mappings.length === 3),
      next = runs.find((r) => r.scope.workflow?.config.incremental);
    assert.ok(first && next);
    await selectRun(next.id);
    const view = await command("workflow_read", { input: { runId: next.id } });
    assert.deepEqual(
      view.claimCoverage.map((c) => c.status),
      ["newly_checked", "not_selected", "historical_reuse"],
    );
    assert.equal(view.counts.processed, 2);
    assert.equal(view.counts.historicalReused, 1);
    assert.equal(view.counts.notSelected, 1);
    await shot("final-build-reopened-coverage");
    const impact = page.locator(".impact-review-panel");
    await impact.locator("summary").first().click();
    await impact
      .getByRole("button", { name: "核对影响与可复用结果", exact: true })
      .click();
    const plan = await command("impact_preview", { input: { runId: next.id } });
    assert.equal(plan.items.length, 3);
    assert.equal(plan.items.find((i) => i.rowId === "ui-0").runId, next.id);
    assert.deepEqual(
      plan.items.map((i) => [i.rowId, i.status]),
      [
        ["ui-0", "reusable"],
        ["ui-1", "unknown"],
        ["ui-2", "reusable"],
      ],
    );
    await shot("final-build-followup-full-claim-coverage");
    await selectRun(first.id);
    const panel = page.locator(".claim-revision-panel");
    await panel.locator("summary").first().click();
    await panel
      .getByRole("button", { name: "打开修订草稿", exact: true })
      .click();
    await expect(
      panel.getByLabel("用户替换文字 1", { exact: true }),
    ).toHaveValue("甲仅为相关观察😀。");
    await expect(panel.getByRole("alert")).toContainText("原稿已有新版本");
    const candidateId = (
        await command("workflow_read", { input: { runId: first.id } })
      ).results[0].candidateId,
      draft = await command("workflow_text_revision", {
        input: { runId: first.id, candidateId },
      }),
      m = await material("合成稿.md");
    assert.equal(
      draft.after,
      original.replace("甲断言。", "甲仅为相关观察😀。"),
    );
    assert.equal(
      (await command("materials")).artifacts.find((a) => a.id === m.artifactId)
        .revisions.length,
      2,
    );
    const exportPath = join(area, "重开采纳稿.md");
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    }, exportPath);
    const exported = await page.evaluate(async (m) => {
      const s = (await window.sestinaDesktop.methods.kernelStatus()).value;
      return window.sestinaDesktop.methods.exportMaterial({
        projectId: s.projectId,
        sessionGeneration: s.sessionGeneration,
        artifactId: m.artifactId,
        revisionId: m.revisionId,
        part: "original",
      });
    }, m);
    assert.equal(exported.ok, true);
    assert.equal(await readFile(exportPath, "utf8"), draft.after);
    await shot("final-build-reopened-draft-conflict");
    const longReplacement =
      "这是未选中的长段落建议，用于检查换行与输入保留；不会改变已采纳稿件。".repeat(
        40,
      );
    await panel
      .getByLabel("用户替换文字 3", { exact: true })
      .fill(longReplacement);
    await panel
      .getByRole("button", { name: "保存草稿并生成完整差异", exact: true })
      .click();
    await expect(panel.locator("ins")).toHaveText("甲仅为相关观察😀。");
    for (const en of [false, true]) {
      await page
        .getByRole("button", { name: en ? "EN" : "中文", exact: true })
        .click();
      for (const theme of ["light", "dark", "high_contrast"]) {
        await page
          .getByRole("button", {
            name: en ? "Appearance" : "外观",
            exact: true,
          })
          .click();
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
            const w = BrowserWindow.getAllWindows().find(
              (w) => w.webContents.getURL() === url,
            );
            w.unmaximize();
            w.setContentSize(width, 950);
          },
          { width, url: page.url() },
        );
        await page.waitForFunction((width) => innerWidth === width, width);
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        await panel
          .getByLabel(en ? "Your replacement text 3" : "用户替换文字 3", {
            exact: true,
          })
          .focus();
        await page.keyboard.press("Tab");
        assert.ok(
          await page.evaluate(() => document.activeElement !== document.body),
        );
        await panel.locator("ins").scrollIntoViewIfNeeded();
        const viewport = await page.evaluate(() => ({
          width: innerWidth,
          height: innerHeight,
          fontSize: getComputedStyle(document.documentElement).fontSize,
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
        }));
        assert.equal(viewport.overflow, false);
        assert.equal(viewport.fontSize, "32px");
        viewports.push({ en, theme, ...viewport });
        await shot(`final-${en ? "en" : "zh"}-${theme}-${width}-200`);
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "";
        });
      }
    }
    const saved = await command("workflow_text_revision", {
      input: { runId: first.id, candidateId },
    });
    assert.equal(saved.after, draft.after);
    assert.equal(saved.edits[2].selected, false);
    assert.equal(saved.edits[2].replacement, longReplacement);
    assert.equal(requests.length, inheritedRequests);
    assert.equal(errors.length, 0);
    records.push(
      "final_build_full_reopen_preserves_revision_draft_export_and_coverage_zero_requests",
      "followup_impact_includes_unselected_and_rechecked_claims",
      "actual_main_window_1440_1100_both_languages_three_themes_keyboard_long_unselected_text_200percent",
    );
    stage = "complete";
    await report(true, { runs: { first: first.id, incremental: next.id } });
    console.log(
      JSON.stringify({
        passed: true,
        area,
        currentSegmentRequests: 0,
        totalPriorRequests: inheritedRequests,
        records,
      }),
    );
  } else {
    await launch();
    await selectProject(true);
    await addMaterial("合成稿.md", original);
    await addMaterial("依据甲.txt", "来源甲：相关观察。\n");
    await addMaterial("独立依据.txt", "来源乙丙：不依赖来源甲的独立描述。\n");
    await page.getByRole("button", { name: "研究任务", exact: true }).click();
    await page.getByText("外部助手接入与能力", { exact: true }).click();
    await page
      .getByRole("button", { name: "发现本机入口", exact: true })
      .click();
    const card = page.getByRole("region", { name: "Pi CLI", exact: true });
    await card
      .getByRole("button", { name: "选择用于候选交接", exact: true })
      .click();
    await page
      .getByLabel("可选：指定已安装可执行文件（用于连接探测）", { exact: true })
      .fill(
        join(
          root,
          "apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
        ),
      );
    await trusted(
      () =>
        card
          .getByRole("button", {
            name: "探测可用协议（不调用模型）",
            exact: true,
          })
          .click(),
      "pi-cli",
    );
    await expect(card).toContainText("运行时可用，认证未配置", {
      timeout: 45000,
    });
    await card.getByText("本次会话的网络与 API 凭证", { exact: true }).click();
    await card
      .getByLabel("允许一个明确接收方（或本地合成服务）", { exact: true })
      .check();
    await card
      .getByLabel("接收方来源（不含路径）", { exact: true })
      .fill(`http://127.0.0.1:${server.address().port}`);
    await card
      .getByLabel("请求模型标识（实际模型未经核验）", { exact: true })
      .fill("synthetic-model");
    await card
      .getByLabel("最长连接窗口（毫秒，1–300000）", { exact: true })
      .fill("300000");
    await card
      .getByLabel("在独立原生窗口输入自己的 API 密钥（当前联网配方必需）", {
        exact: true,
      })
      .check();
    const secret = await trusted(
      () =>
        card
          .getByRole("button", {
            name: "原生确认后使用此会话配置",
            exact: true,
          })
          .click(),
      "本地合成工程服务",
      undefined,
      true,
    );
    await secret.waitForURL(/trusted-preview\.html$/);
    await secret
      .getByLabel("API 密钥", { exact: true })
      .fill("synthetic-ui-engineering-key");
    await secret.locator("#confirm").click();
    await expect(card).toContainText("可运行（任务须批准）", {
      timeout: 90000,
    });
    const manuscript = await material("合成稿.md"),
      a = await material("依据甲.txt"),
      b = await material("独立依据.txt");
    const mappings = ["甲断言。", "乙断言。", "丙断言。"].map((claim, i) => ({
      id: `ui-${i}`,
      sourceKey: key(manuscript, `fragment-${i + 1}`),
      start: 0,
      end: claim.length,
      claim,
      sourceKeys: [key(i === 0 ? a : b)],
      mappingStatus: "confirmed",
    }));
    stage = "initial-check";
    const first = await createRun([manuscript, a, b], mappings, "ui-initial"),
      result = await execute(first),
      candidateId = result.results[0].candidateId;
    records.push("real_pi_initial_tool_driven_three_proposals");
    await report(false, { firstRun: first.id });
    stage = "revision-preview";
    const panel = page.locator(".claim-revision-panel");
    await panel.locator("summary").first().click();
    await panel
      .getByRole("button", { name: "打开修订草稿", exact: true })
      .click();
    await panel.getByLabel("选择修改 1", { exact: true }).check();
    await panel
      .getByLabel("用户替换文字 1", { exact: true })
      .fill("甲仅为相关观察😀。");
    await panel
      .getByRole("button", { name: "保存草稿并生成完整差异", exact: true })
      .click();
    await expect(panel.locator("del")).toHaveCount(1);
    await expect(panel.locator("ins")).toHaveText("甲仅为相关观察😀。");
    const draft = await command("workflow_text_revision", {
      input: { runId: first.id, candidateId },
    });
    assert.equal(
      draft.after,
      original.replace("甲断言。", "甲仅为相关观察😀。"),
    );
    await panel
      .getByLabel("采纳理由", { exact: true })
      .fill("用户只采纳甲的限定措辞；其余文字与引文保留。");
    await shot("selected-edited-full-diff");
    await panel
      .getByRole("button", { name: "将精确修订送入正式审议", exact: true })
      .click();
    await trusted(
      () =>
        page.getByRole("button", { name: "确认并保存", exact: true }).click(),
      "append_revision",
      "trusted-revision-adoption",
    );
    await expect(
      page.getByRole("heading", { name: "保存结果", exact: true }),
    ).toBeVisible();
    records.push("ui_partial_edit_diff_trusted_same_artifact_revision");
    const current = await material("合成稿.md");
    assert.notEqual(current.revisionId, manuscript.revisionId);
    const exported = join(area, "采纳稿.md");
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    }, exported);
    const exportResult = await page.evaluate(async (m) => {
      const s = (await window.sestinaDesktop.methods.kernelStatus()).value;
      return window.sestinaDesktop.methods.exportMaterial({
        projectId: s.projectId,
        sessionGeneration: s.sessionGeneration,
        artifactId: m.artifactId,
        revisionId: m.revisionId,
        part: "original",
      });
    }, current);
    assert.equal(exportResult.ok, true);
    assert.equal(await readFile(exported, "utf8"), draft.after);
    records.push("native_export_exact_adopted_bytes");
    stage = "independent-check";
    const independent = await createRun(
      [current, b],
      [{ ...mappings[2], sourceKey: key(current, "fragment-3") }],
      "ui-independent",
    );
    await execute(independent);
    records.push(
      "independent_c_execution_includes_full_new_manuscript_and_own_source",
    );
    await addMaterial(
      "依据甲.txt",
      "来源甲：相关观察。\n新增限定：不能推及其他人群。\n",
      a.artifactId,
    );
    stage = "impact-preview";
    await selectRun(first.id);
    const impact = page.locator(".impact-review-panel");
    await impact.locator("summary").first().click();
    await impact
      .getByRole("button", { name: "核对影响与可复用结果", exact: true })
      .click();
    const plan = await command("impact_preview", {
      input: { runId: first.id },
    });
    assert.deepEqual(
      plan.items.map((i) => [i.rowId, i.status]),
      [
        ["ui-0", "stale"],
        ["ui-1", "unknown"],
        ["ui-2", "reusable"],
      ],
    );
    await impact
      .getByLabel("纳入本次增量复核", { exact: true })
      .first()
      .check();
    await impact
      .getByLabel("纳入本轮覆盖，复用原结果", { exact: true })
      .check();
    await impact
      .getByLabel("按以上所选项准备增量复核任务", { exact: true })
      .check();
    await shot("claim-impact-selected");
    const count = requests.length;
    await impact
      .getByRole("button", { name: "创建待批准的增量任务", exact: true })
      .click();
    const next = (await command("agent_list")).find(
      (r) => r.scope.workflow?.config.incremental,
    );
    assert.deepEqual(
      next.scope.workflow.config.mappings.map((m) => m.id),
      ["ui-0"],
    );
    assert.equal(requests.length, count);
    stage = "incremental-check";
    const before = requests.length;
    await execute(next);
    assert.ok(requests.length > before);
    for (const r of requests.slice(before))
      assert.deepEqual(r.mappings, ["ui-0"]);
    const view = await command("workflow_read", { input: { runId: next.id } });
    assert.equal(view.counts.newlyChecked, 1);
    assert.equal(view.counts.historicalReused, 1);
    assert.equal(view.counts.notSelected, 1);
    assert.deepEqual(
      view.claimCoverage.map((c) => c.status),
      ["newly_checked", "not_selected", "historical_reuse"],
    );
    await expect(
      page.getByRole("region", { name: "逐论断覆盖", exact: true }),
    ).toContainText("历史复用");
    await shot("incremental-merged-coverage");
    records.push(
      "selected_mapping_only_on_actual_wire_independent_reuse_unknown_unselected",
    );
    stage = "conflict-and-appearance";
    await selectRun(first.id);
    const stale = page.locator(".claim-revision-panel");
    await stale.locator("summary").first().click();
    await stale
      .getByRole("button", { name: "打开修订草稿", exact: true })
      .click();
    await expect(stale.getByRole("alert")).toContainText("原稿已有新版本");
    await expect(
      stale.getByLabel("用户替换文字 1", { exact: true }),
    ).toHaveValue("甲仅为相关观察😀。");
    await shot("stale-baseline-input-retained");
    for (const en of [false, true]) {
      await page
        .getByRole("button", { name: en ? "EN" : "中文", exact: true })
        .click();
      for (const theme of ["light", "dark", "high_contrast"]) {
        await page
          .getByRole("button", {
            name: en ? "Appearance" : "外观",
            exact: true,
          })
          .click();
        await page.locator(`input[name="theme"][value="${theme}"]`).check();
        await page
          .getByRole("button", {
            name: en ? "Apply appearance" : "应用外观",
            exact: true,
          })
          .click();
        await app.evaluate(
          ({ BrowserWindow }, { width, url }) => {
            const w = BrowserWindow.getAllWindows().find(
              (w) => w.webContents.getURL() === url,
            );
            w.unmaximize();
            w.setContentSize(width, 950);
          },
          { width: theme === "high_contrast" ? 1100 : 1440, url: page.url() },
        );
        await page.waitForFunction(
          (width) => innerWidth === width,
          theme === "high_contrast" ? 1100 : 1440,
        );
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        await stale
          .getByLabel(en ? "Your replacement text 1" : "用户替换文字 1", {
            exact: true,
          })
          .focus();
        await page.keyboard.press("Tab");
        assert.ok(
          await page.evaluate(() => document.activeElement !== document.body),
        );
        await stale.locator("ins").scrollIntoViewIfNeeded();
        await shot(`revision-${en ? "en" : "zh"}-${theme}-200`);
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
        );
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "";
        });
      }
    }
    await page.getByRole("button", { name: "中文", exact: true }).click();
    records.push("built_zh_en_three_themes_keyboard_200percent");
    stage = "full-reopen";
    const beforeReopen = requests.length;
    await app.evaluate(({ app }) => app.exit(0));
    await app.close().catch(() => {});
    await launch();
    await selectProject();
    await selectRun(next.id);
    const reopened = await command("workflow_read", {
      input: { runId: next.id },
    });
    assert.deepEqual(reopened.claimCoverage, view.claimCoverage);
    assert.equal(requests.length, beforeReopen);
    await shot("reopened-incremental-results");
    await selectRun(first.id);
    const restored = page.locator(".claim-revision-panel");
    await restored.locator("summary").first().click();
    await restored
      .getByRole("button", { name: "打开修订草稿", exact: true })
      .click();
    await expect(
      restored.getByLabel("用户替换文字 1", { exact: true }),
    ).toHaveValue("甲仅为相关观察😀。");
    assert.equal(
      (await command("materials")).artifacts.find(
        (a) => a.id === manuscript.artifactId,
      ).revisions.length,
      2,
    );
    records.push(
      "full_app_reopen_preserves_draft_revision_sources_coverage_zero_network",
    );
    assert.equal(errors.length, 0);
    stage = "complete";
    await report(true, {
      runs: {
        first: first.id,
        independent: independent.id,
        incremental: next.id,
      },
      draftId: draft.draftId,
    });
    console.log(
      JSON.stringify({
        passed: true,
        area,
        requests: requests.length,
        records,
      }),
    );
  }
} catch (error) {
  await shot("failure").catch(() => {});
  await report(false, {
    error: String(error),
    body: page
      ? await page
          .locator("body")
          .innerText()
          .catch(() => "")
      : "",
  });
  console.error(error);
  process.exitCode = 1;
} finally {
  await app?.evaluate(({ app }) => app.exit(0)).catch(() => {});
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
