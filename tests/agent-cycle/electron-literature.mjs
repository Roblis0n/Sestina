import { projectSection, ensureTaskWorkflow, ensureHostPanel, openHostPanel, showTaskList, ensureMaterialMode, openPreferences, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve("."),
  resume = process.env.SESTINA_LITERATURE_UI_RESUME,
  area = resume
    ? resolve(resume)
    : await mkdtemp(join(root, ".tmp/agent-cycle/literature-")),
  project = join(area, "合成文献矩阵综述"),
  profile = join(area, "profile");
assert.ok(area.startsWith(join(root, ".tmp/agent-cycle/literature-")));
if (!resume) await mkdir(project);
const earlier = resume
  ? JSON.parse(await readFile(join(area, "report.json"), "utf8"))
  : undefined;
const records = [...(earlier?.records ?? [])],
  requests = [...(earlier?.requests ?? [])],
  errors = [],
  screens = [...(earlier?.screens ?? [])];
const viewports = [...(earlier?.viewports ?? [])];
const inheritedRequests = requests.length;
const ids = { ...(earlier?.ids ?? {}) };
let stage = "launch",
  app,
  page;
const report = async (passed, extra = {}) =>
  writeFile(
    join(area, "report.json"),
    JSON.stringify(
      {
        passed,
        stage,
        area,
        project,
        ids,
        records: [...new Set(records)],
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

import { literatureProtocolReply } from "./synthetic-literature.ts";
const server = createServer((request, response) => {
  void (async () => {
    try {
      let raw = "";
      for await (const chunk of request) raw += String(chunk);
      const body = JSON.parse(raw);
      assert.equal(
        request.headers.authorization,
        "Bearer synthetic-ui-engineering-key",
      );
      const call = literatureProtocolReply(body);
      requests.push({
        kind: body.messages
          .filter((m) => m.role === "user")
          .map((m) => {
            try {
              return JSON.parse(m.content).workflow?.kind;
            } catch {
              return null;
            }
          })
          .find(Boolean),
        tool: call?.name ?? "final",
      });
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
        : { content: "Structured candidates await user Review." };
      response.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (delta, finish_reason) => ({
        id: "synthetic-literature",
        object: "chat.completion.chunk",
        model: "synthetic-model",
        created: 1,
        choices: [{ index: 0, delta, finish_reason }],
        usage: { prompt_tokens: 12, completion_tokens: 16, total_tokens: 28 },
      });
      response.write("data: " + JSON.stringify(chunk(delta, null)) + "\n\n");
      response.end(
        "data: " +
          JSON.stringify(chunk({}, call ? "tool_calls" : "stop")) +
          "\n\ndata: [DONE]\n\n",
      );
    } catch (e) {
      errors.push(String(e));
      response.destroy();
    }
  })();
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
  await switchLanguage(page, "zh-CN");
  await expect(
    page.getByRole("button", { name: "偏好设置", exact: true }),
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
      .fill("合成文献矩阵与综述");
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
  await (await projectSection(page, "材料与来源")).click();
  await ensureMaterialMode(page, "text"); await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill(name);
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

async function configureHost() {
  await openHostPanel(page);
  await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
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
}

async function chooseHost() {
  await ensureHostPanel(page);
  const detail = page
    .locator("details")
    .filter({ has: page.getByText("外部助手接入与能力", { exact: true }) })
    .first();
  if ((await detail.getAttribute("open")) === null)
    await detail.locator("summary").first().click();
  if (
    !(await page.getByRole("region", { name: "Pi CLI", exact: true }).count())
  )
    await page
      .getByRole("button", { name: "发现本机入口", exact: true })
      .click();
  await page
    .getByRole("region", { name: "Pi CLI", exact: true })
    .getByRole("button", {
      name: "选为任务执行 Host（需单独授权与能力核验）",
      exact: true,
    })
    .click();
  await page
    .getByLabel("请求授权方式", { exact: true })
    .selectOption("delegated_task");
  await page
    .getByLabel("累计 token 保守预留上限", { exact: true })
    .fill("300000");
}
async function selectRun(id) {
  await (await projectSection(page, "材料与来源")).click();
  await (await projectSection(page, "研究任务")).click();
  const runs = await command("agent_list"),
    index = runs.findIndex((r) => r.id === id);
  assert.ok(index >= 0);
  await showTaskList(page);
  await page
    .getByRole("region", { name: "研究任务", exact: true })
    .locator(".task-browser__list > ul > li > button")
    .nth(index)
    .click();
}
async function editor(id) {
  await selectRun(id);
  const panel = page.locator(".literature-result");
  await panel
    .getByRole("button", { name: "打开证据矩阵／综述编辑", exact: true })
    .click();
  await expect(panel.locator("fieldset").first()).toBeVisible();
  return panel;
}
async function runCreated(kind, status) {
  await expect
    .poll(
      async () =>
        Boolean(
          (await command("agent_list")).find(
            (r) => r.scope.workflow?.kind === kind,
          ),
        ),
      { timeout: 20000 },
    )
    .toBe(true);
  const run = (await command("agent_list")).find(
    (r) => r.scope.workflow?.kind === kind,
  );
  assert.ok(run);
  ids[kind] = run.id;
  await report(false);
  await trusted(
    () =>
      page.getByRole("button", { name: "批准任务范围", exact: true }).click(),
    run.goal,
  );
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await command("agent_read", { input: { runId: run.id } })).run.status,
      { timeout: 240000, intervals: [1000, 2000] },
    )
    .toBe(status);
  assert.equal(errors.length, 0);
  await report(false);
  return run;
}
async function saveAndAdopt(panel) {
  await panel
    .getByRole("button", { name: "保存新版本并查看完整预览", exact: true })
    .click();
  await expect(panel.getByLabel("完整研究产物", { exact: true })).toBeVisible();
  await panel
    .getByLabel("研究产物采纳理由", { exact: true })
    .fill("保留可追溯证据和研究解释限制，采纳本次版本。");
  await panel
    .getByRole("button", { name: "将研究产物送入正式审议", exact: true })
    .click();
  await trusted(
    () => page.getByRole("button", { name: "确认并保存", exact: true }).click(),
    "register_material",
  );
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
}
async function exportButton(panel, label, name) {
  const path = join(area, name);
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
  }, path);
  await panel.getByRole("button", { name: label, exact: true }).click();
  await expect
    .poll(async () => {
      try {
        return (await readFile(path)).length > 0;
      } catch {
        return false;
      }
    })
    .toBe(true);
  return readFile(path, "utf8");
}
async function createLiterature() {
  await ensureTaskWorkflow(page, "literature");
  const panel = page.locator(".literature-workflow");
  await panel
    .getByLabel(
      "我确认本次选择集合、提供范围和目标；模型纳入候选不是我的既有决定",
      { exact: true },
    )
    .check();
  await panel
    .getByLabel("允许所选材料、矩阵内容及用户笔记用于本次外发", { exact: true })
    .check();
  await panel
    .getByRole("button", { name: "核对文献任务范围", exact: true })
    .click();
  await panel
    .getByRole("button", { name: "创建文献研究任务", exact: true })
    .click();
}
try {
  await launch();
  await selectProject(!resume);
  if (!ids.claim_check) {
    let panel;
    const input = page.locator(".literature-workflow");
    if (!ids.evidence_matrix) {
      stage = "synthetic-material-intake";
      if (!resume) {
        await addMaterial(
          "正文材料.md",
          "合成正文：参与者报告改善。\n方法：访谈。\n限制：不能推断因果。\n",
        );
        await addMaterial("仅摘要.md", "摘要：观察到改善，方法细节未提供。\n");
        await addMaterial("分歧材料.md", "另一语境未观察到改善。\n");
        await addMaterial(
          "本轮未读.md",
          "此材料未在本轮读取，不能冒充已读证据。\n",
        );
      }
      await (await projectSection(page, "研究任务")).click();
      stage = "native-pi-configuration";
      await configureHost();
      await chooseHost();
      stage = "matrix-input";
      await ensureTaskWorkflow(page, "literature");
      if (!(await input.evaluate(element => element.open))) await input.locator("summary").first().click();
      await input
        .getByLabel("本次研究问题", { exact: true })
        .fill("改善在什么条件下成立？");
      await input
        .getByLabel("提取目标", { exact: true })
        .fill("比较语境、方法、论点、反例与缺失信息");
      for (const [name, scope] of [
        ["正文材料.md", "full_text"],
        ["仅摘要.md", "abstract"],
        ["分歧材料.md", "full_text"],
        ["本轮未读.md", "unknown"],
      ]) {
        await input
          .getByRole("checkbox", { name: new RegExp(`^${name}`) })
          .check();
        await input
          .getByLabel(`用户提供范围 · ${name}`, { exact: true })
          .selectOption(scope);
      }
      await shot("matrix-input");
      await createLiterature();
      stage = "real-pi-matrix";
      const a = await runCreated("evidence_matrix", "awaiting_user");
      panel = await editor(a.id);
      await expect(panel).toContainText("本轮未读");
      await expect(panel).toContainText("部分读取");
      await panel
        .getByLabel("关键发现或论点 1", { exact: true })
        .fill("用户修正：改善描述受语境限制。");
      await panel
        .getByLabel("研究者笔记 1", { exact: true })
        .fill("用户解释：应比较替代解释，不能据此认定因果。");
      await panel.getByText("原文与定位 1", { exact: true }).first().click();
      await panel
        .getByRole("button", { name: "查看原文上下文", exact: true })
        .first()
        .click();
      await expect(panel).toContainText("合成正文：参与者报告改善。");
      await shot("matrix-edit-and-source");
      stage = "matrix-review";
      await saveAndAdopt(panel);
      panel = await editor(a.id);
      const json = JSON.parse(
        await exportButton(panel, "导出矩阵 JSON", "文献证据矩阵.json"),
      );
      assert.equal(json.rows.length, 4);
      assert.equal(json.coverage.unread, 1);
      assert.equal(json.coverage.partial, 1);
      assert.match(
        await exportButton(panel, "导出矩阵 Markdown", "文献证据矩阵.md"),
        /用户修正/,
      );
      records.push(
        "matrix_actual_reads_four_materials_four_entries_partial_abstract_unread_edit_review_exports",
      );
      await report(false);
    } else {
      await (await projectSection(page, "研究任务")).click();
      await configureHost();
    }
    if (!ids.literature_draft) {
      panel = await editor(ids.evidence_matrix);
      stage = "selected-writing-input";
      await chooseHost();
      await panel
        .getByRole("button", { name: "用此矩阵写综述", exact: true })
        .click();
      await input
        .getByRole("button", { name: "打开矩阵并选择条目", exact: true })
        .click();
      for (const id of ["e0", "e1", "e2"])
        await input
          .getByRole("checkbox", { name: new RegExp(`^写作条目 ${id}`) })
          .check();
      await input
        .getByLabel("本次研究问题", { exact: true })
        .fill("改善的共同点、分歧和适用边界是什么？");
      await input
        .getByLabel("写作小节目标", { exact: true })
        .fill("比较共同点、分歧、适用条件及证据缺口");
      await shot("selected-matrix-writing");
      await createLiterature();
      stage = "real-pi-synthesis";
      const b = await runCreated("literature_draft", "completed");
      panel = await editor(b.id);
      await panel
        .getByLabel("综述文本块 1", { exact: true })
        .fill(
          "用户修改：所选材料的改善观察存在语境差异，尚不能推断普遍因果。😀",
        );
      await expect(panel).toContainText("引用映射待用户校准");
      await shot("synthesis-edited-mapping");
      stage = "synthesis-review";
      await saveAndAdopt(panel);
      panel = await editor(b.id);
      const markdown = await exportButton(
        panel,
        "导出综述 Markdown",
        "文献综述.md",
      );
      assert.match(markdown, /用户修改/);
      assert.match(markdown, /\[\^source-1\]/);
      assert.match(markdown, /合成正文：参与者报告改善/);
      records.push(
        "selected_three_of_four_entries_original_references_edited_mapping_review_markdown",
      );
      await report(false);
    }
    panel = await editor(ids.literature_draft);
    stage = "claim-prefill";
    await chooseHost();
    await panel
      .getByRole("button", { name: "进入已有论断核查", exact: true })
      .click();
    await expect(
      page
        .getByLabel("待核查原文（可缩小到连续的论断原句）", { exact: true })
        .first(),
    ).toHaveValue(
      "用户修改：所选材料的改善观察存在语境差异，尚不能推断普遍因果。😀",
    );
    await shot("claim-prefill");
    const manuscript = await material("文献综述.md"),
      prepared = await command("workflow_literature_claims", {
        input: {
          artifactId: manuscript.artifactId,
          revisionId: manuscript.revisionId,
        },
      });
    assert.equal(
      prepared.workflow.config.mappings[0].mappingStatus,
      "uncertain",
    );
    for (const m of prepared.workflow.config.mappings) {
      const [artifactId, revisionId, fragmentId] = m.sourceKey.split(":");
      const source = await command("material_source", {
        input: { artifactId, revisionId, fragmentId },
      });
      assert.equal(source.text.slice(m.start, m.end), m.claim);
    }
    const existing = page
      .locator(".kernel-workflow-panel")
      .filter({
        has: page
          .getByLabel("待核查原文（可缩小到连续的论断原句）", { exact: true })
          .first(),
      });
    await existing
      .getByRole("checkbox", {
        name: "允许所选片段发送至此模型连接",
        exact: true,
      })
      .check();
    await existing
      .getByRole("button", { name: "保存工作流草稿", exact: true })
      .click();
    stage = "real-pi-existing-claim-check";
    await runCreated("claim_check", "completed");
    records.push(
      "existing_claim_check_prefilled_exact_offsets_original_sources_and_uncertain_edits",
    );
    await report(false);
    await app.evaluate(({ app }) => app.exit(0));
    app = undefined;
    await launch();
    await selectProject(false);
  }
  stage = "reopen-and-visual-states";
  const before = requests.length;
  let panel = await editor(ids.evidence_matrix);
  await expect(panel.getByLabel("研究者笔记 1", { exact: true })).toHaveValue(
    "用户解释：应比较替代解释，不能据此认定因果。",
  );
  await shot("reopened-matrix");
  panel = await editor(ids.literature_draft);
  await expect(panel.getByLabel("综述文本块 1", { exact: true })).toHaveValue(
    "用户修改：所选材料的改善观察存在语境差异，尚不能推断普遍因果。😀",
  );
  assert.match(
    await exportButton(panel, "导出综述 Markdown", "重开文献综述.md"),
    /用户修改/,
  );
  if(!process.env.SESTINA_LITERATURE_UI_REOPEN_ONLY){
  for (const kind of ["evidence_matrix", "literature_draft"]) {
    await switchLanguage(page, "zh-CN");
    panel = await editor(ids[kind]);
    const editedLabel =
        kind === "evidence_matrix" ? "研究者笔记 1" : "综述文本块 2",
      oldText = await panel
        .getByLabel(editedLabel, { exact: true })
        .inputValue();
    await panel
      .getByLabel(editedLabel, { exact: true })
      .fill(
        "较长的研究者解释与限定条件；需要保留原始证据、不同语境、反例和未确定事项。".repeat(
          70,
        ),
      );
    for (const en of [false, true])
      for (const theme of ["light", "dark", "high_contrast"]) {
        await switchLanguage(page, en ? "en" : "zh-CN");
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
          ({ BrowserWindow }, { url, width }) => {
            const w = BrowserWindow.getAllWindows().find(
              (w) => w.webContents.getURL() === url,
            );
            w.unmaximize();
            w.setContentSize(width, 950);
          },
          { url: page.url(), width },
        );
        await page.waitForFunction((w) => innerWidth === w, width);
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        await panel
          .getByLabel(
            kind === "evidence_matrix"
              ? en
                ? "Research notes 1"
                : "研究者笔记 1"
              : en
                ? "Synthesis text block 2"
                : "综述文本块 2",
            { exact: true },
          )
          .focus();
        await page.keyboard.press("Tab");
        assert.ok(
          await page.evaluate(() => document.activeElement !== document.body),
        );
        await panel.locator("fieldset").first().scrollIntoViewIfNeeded();
        const viewport = await page.evaluate(() => ({
          width: innerWidth,
          fontSize: getComputedStyle(document.documentElement).fontSize,
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
        }));
        assert.equal(viewport.overflow, false);
        assert.equal(viewport.fontSize, "32px");
        viewports.push({ kind, en, theme, ...viewport });
        await shot(`${kind}-${en ? "en" : "zh"}-${theme}-${width}-long-200`);
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "";
        });
      }
    await switchLanguage(page, "zh-CN");
    await panel.getByLabel(editedLabel, { exact: true }).fill(oldText);
    await expect(
      panel.getByLabel("完整研究产物", { exact: true }),
    ).toBeVisible();
  }
  }
  if (!ids.sourceUpdated) {
    const originalSource = await material("正文材料.md");
    await addMaterial(
      "正文材料.md",
      "合成正文新版本：语境限定已变化。\n",
      originalSource.artifactId,
    );
    ids.sourceUpdated = true;
    await report(false);
  }
  panel = await editor(ids.literature_draft);
  await expect(panel.getByRole("alert").first()).toContainText("依赖已失效");
  await panel.getByText("来源依赖状态", { exact: true }).click();
  await shot("stale-original-dependency");
  records.push(
    "matrix_and_synthesis_long_content_visual_states_and_original_revision_stale",
  );
  assert.equal(requests.length, before);
  assert.equal(errors.length, 0);
  records.push(
    "built_desktop_reopen_export_zero_requests_six_language_theme_states_keyboard_200_percent",
  );
  stage = "complete";
  await report(true);
  console.log(
    JSON.stringify({ passed: true, area, requests: requests.length, records }),
  );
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
