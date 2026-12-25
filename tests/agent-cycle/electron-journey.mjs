import { projectSection, ensureMaterialMode } from "./project-navigation.mjs";
import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
const root = resolve("."),
  out = join(root, ".tmp/agent-cycle");
await mkdir(out, { recursive: true });
const area = await mkdtemp(join(out, "journey-")),
  project = join(area, "合成研究"),
  profile = join(area, "profile");
await mkdir(project);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const executablePath = createRequire(join(root, "apps/desktop/package.json"))(
  "electron",
);
const app = await _electron.launch({
  chromiumSandbox: true,
  executablePath,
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
  await target.waitForTimeout(150);
  const png = await app.evaluate(async ({ BrowserWindow }, url) => {
    const w = BrowserWindow.getAllWindows().find(
      (w) => w.webContents.getURL() === url,
    );
    return (
      await w.capturePage(undefined, { stayAwake: true, stayHidden: false })
    )
      .toPNG()
      .toString("base64");
  }, target.url());
  await writeFile(join(out, name + ".png"), Buffer.from(png, "base64"));
};
const command = async (action, body = {}) =>
  page.evaluate(
    async ({ action, body }) => {
      const session = (await window.sestinaDesktop.methods.kernelStatus())
        .value;
      const result = await window.sestinaDesktop.commands[action]({
        action,
        projectId: session.projectId,
        sessionGeneration: session.sessionGeneration,
        ...body,
      });
      if (!result.ok) throw Error(JSON.stringify(result.error));
      return result.value;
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
const trusted = async ({ cancel = false, expectedText = "B：第一版" } = {}) => {
  const pending = app.waitForEvent("window");
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const modal = await pending;
  await expect(modal.locator("pre")).toContainText(expectedText);
  const isolation = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes("trusted-preview.html"),
    );
    const p = w.webContents.getLastWebPreferences();
    return {
      nodeIntegration: p.nodeIntegration,
      contextIsolation: p.contextIsolation,
      sandbox: p.sandbox,
    };
  });
  assert.deepEqual(isolation, {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
  });
  assert.equal(
    await modal.evaluate(() => typeof window.sestinaDesktop),
    "undefined",
  );
  assert.equal(await modal.evaluate(() => typeof window.require), "undefined");
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes("trusted-preview.html"))
          ?.isVisible(),
      ),
    )
    .toBe(true);
  await shot(cancel ? "trusted-cancel" : "trusted-actual-content", modal);
  await expect(modal.locator("#confirm")).toBeEnabled();
  await modal.locator(cancel ? "#cancel" : "#confirm").click();
  if (cancel) {
    await expect(
      page.getByRole("button", { name: "确认并保存", exact: true }),
    ).toBeEnabled();
    records.push("cancel_retains_review");
  } else {
    await expect(
      page.getByRole("heading", { name: "保存结果", exact: true }),
    ).toBeVisible();
    records.push("real_electron_isolated_trusted_confirmation");
  }
};
try {
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  page.on("pageerror", (e) => errors.push(e.message));
  await select();
  await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("合成材料来源闭环");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await (await projectSection(page, "材料与来源")).click();
  await expect(
    page.getByText("尚无正式材料。候选经你的可信确认后才会登记。"),
  ).toBeVisible();
  await shot("empty-project");
  await ensureMaterialMode(page, "text"); await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill("观察记录.md");
  await page
    .getByLabel("内容", { exact: true })
    .fill(
      "# 合成观察\nB：第一版仅为观察性材料，不支持因果推断。\n末尾核验：可信正文必须完整显示。",
    );
  await page.getByRole("button", { name: "保存候选", exact: true }).click();
  await page.getByRole("button", { name: "阅读候选", exact: true }).click();
  await expect(page.locator(".material-text").first()).toContainText(
    "B：第一版",
  );
  await page
    .getByRole("region", { name: "材料阅读区" })
    .scrollIntoViewIfNeeded();
  await shot("candidate-v1");
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await expect(page.getByLabel("新评估关注的操作")).toHaveValue("register_material");
  await trusted({ cancel: true });
  await trusted();
  await (await projectSection(page, "材料与来源")).click();
  await page.getByRole("button", { name: "v1 · 当前", exact: true }).click();
  await page.getByLabel("来源位置").selectOption("fragment-2");
  await page.getByLabel("问题正文").fill("合成观察不能单独证明因果");
  await page.getByLabel("证据边界／判断标准").fill("观察关联不等于因果");
  await page
    .getByRole("button", { name: "准备 Issue 审议", exact: true })
    .click();
  await trusted({ expectedText: "合成观察不能单独证明因果" });
  const before = await command("materials");
  const artifact = before.artifacts[0],
    v1 = artifact.activeRevisionId;
  await (await projectSection(page, "材料与来源")).click();
  await ensureMaterialMode(page, "text"); await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill("观察记录.md");
  await page
    .getByLabel("内容", { exact: true })
    .fill("# 合成观察\n第二版增加限定：不同情境尚待比较。");
  await page.getByRole("button", { name: "保存候选", exact: true }).click();
  await page.getByLabel("采纳方式").selectOption(artifact.id);
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await expect(page.getByLabel("新评估关注的操作")).toHaveValue("append_revision");
  await trusted({ expectedText: "第二版增加限定" });
  await (await projectSection(page, "材料与来源")).click();
  await page.getByRole("button", { name: "v1", exact: true }).click();
  await expect(
    page.getByText("已有新版；当前来源仍绑定所选旧版本。", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "与当前版比较", exact: true }).click();
  await expect(page.locator(".material-text").first()).toContainText(
    "B：第一版",
  );
  await expect(page.locator(".material-text").nth(1)).toContainText("第二版");
  await page
    .getByRole("region", { name: "材料阅读区" })
    .scrollIntoViewIfNeeded();
  await shot("v1-v2-comparison");
  const material = await command("materials");
  assert.equal(material.artifacts[0].revisions.length, 2);
  await writeFile(
    join(out, "journey-state.json"),
    JSON.stringify(
      { project, profile, artifactId: artifact.id, v1, area },
      null,
      2,
    ),
  );
  records.push("empty_project_ui_v1_issue_v2_old_source");
  await page.evaluate(async () => {
    await window.sestinaDesktop.methods.closeProject();
  });
  await page.reload();
  await select();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await (await projectSection(page, "材料与来源")).click();
  await page.getByRole("button", { name: "v1", exact: true }).click();
  await expect(page.locator(".material-text").first()).toContainText(
    "B：第一版",
  );
  await expect(
    page.getByRole("button", { name: "v2 · 当前", exact: true }),
  ).toBeVisible();
  await shot("reopened-two-versions");
  records.push("close_reopen_preserves_versions");
  await writeFile(
    join(out, "electron-journey.json"),
    JSON.stringify({ passed: true, records, area, errors }, null, 2),
  );
  console.log(JSON.stringify({ passed: true, records, area }));
} catch (error) {
  await shot("journey-failure").catch(() => {});
  console.error(error);
  console.error(errors.join("\n"));
  await writeFile(
    join(out, "electron-journey.json"),
    JSON.stringify(
      { passed: false, records, area, error: String(error), errors },
      null,
      2,
    ),
  );
  process.exitCode = 1;
} finally {
  await app.close();
}
