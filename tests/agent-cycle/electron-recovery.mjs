import { projectSection, ensureMaterialMode } from "./project-navigation.mjs";
import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
const root = resolve("."),
  out = join(root, ".tmp/agent-cycle");
const state = JSON.parse(
  await readFile(join(out, "journey-state.json"), "utf8"),
);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({
  chromiumSandbox: true,
  executablePath: createRequire(join(root, "apps/desktop/package.json"))(
    "electron",
  ),
  args: [join(root, "apps/desktop"), "--user-data-dir=" + state.profile],
  env,
});
let page;
const count = async () =>
  page.evaluate(async () => {
    const s = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const r = await window.sestinaDesktop.commands.materials({
      action: "materials",
      projectId: s.projectId,
      sessionGeneration: s.sessionGeneration,
    });
    if (!r.ok) throw Error(r.error.code);
    return r.value.artifacts.length;
  });
try {
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, state.project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await (await projectSection(page, "材料与来源")).click();
  const before = await count();
  await ensureMaterialMode(page, "text"); await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill("回执恢复.md");
  await page
    .getByLabel("内容", { exact: true })
    .fill("local file evidence — synthetic receipt recovery");
  await page.getByRole("button", { name: "保存候选", exact: true }).click();
  await page
    .getByRole("listitem")
    .filter({ hasText: "回执恢复.md" })
    .last()
    .getByRole("button", { name: "准备采纳审议", exact: true })
    .click();
  await app.evaluate(({ ipcMain }) => {
    let loseRead = false;
    for (const action of ["commit", "read"]) {
      const channel = "sestina:command:" + action,
        original = ipcMain._invokeHandlers.get(channel);
      if (!original) throw Error("Missing production IPC");
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (...args) => {
        if (action === "read" && loseRead) {
          loseRead = false;
          return {
            ok: false,
            error: { code: "operation_failed", reasons: [], retryable: true },
          };
        }
        const result = await original(...args);
        if (action === "commit" && result.ok) {
          loseRead = true;
          return {
            ok: false,
            error: { code: "operation_failed", reasons: [], retryable: true },
          };
        }
        return result;
      });
    }
  });
  const pending = app.waitForEvent("window");
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const modal = await pending;
  await expect(modal.locator("pre")).toContainText("local file evidence");
  await expect(modal.locator("#confirm")).toBeEnabled();
  await modal.locator("#confirm").click();
  await expect(
    page.getByText(
      "操作已保存，但视图刷新失败。请重新读取或查询保存回执，不要重复提交。",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "确认并保存", exact: true }),
  ).toHaveCount(0);
  assert.equal(await count(), before + 1);
  const png = await app.evaluate(async ({ BrowserWindow }) =>
    (
      await BrowserWindow.getAllWindows()[0].capturePage(undefined, {
        stayAwake: true,
        stayHidden: false,
      })
    )
      .toPNG()
      .toString("base64"),
  );
  await writeFile(
    join(out, "commit-receipt-recovery.png"),
    Buffer.from(png, "base64"),
  );
  await page.getByRole("button", { name: "查询保存结果", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
  assert.equal(await count(), before + 1);
  await (await projectSection(page, "材料与来源")).click();
  await page
    .getByRole("listitem")
    .filter({ hasText: "合成文本层.pdf" })
    .last()
    .getByRole("button", { name: "准备采纳审议", exact: true })
    .click();
  const reviewId = new URL(page.url()).pathname.split("/").at(-1);
  assert.ok(reviewId.startsWith("rrvw_"));
  // Change the saved effect through the real draft API while the workbench
  // still shows the old projection. The trusted window must expose the new one.
  await page.evaluate(async (reviewId) => {
    const s = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const base = {
      projectId: s.projectId,
      sessionGeneration: s.sessionGeneration,
      reviewId,
    };
    const read = await window.sestinaDesktop.commands.read({
      ...base,
      action: "read",
    });
    if (!read.ok) throw Error("read failed");
    const edit = await window.sestinaDesktop.commands.prepare_effect({
      ...base,
      action: "prepare_effect",
      expectedVersion: read.value.review.version,
      payload: {
        ...read.value.review.effectDraft.payload,
        reason: "B：实际已保存的理由已变化",
      },
    });
    if (!edit.ok) throw Error(JSON.stringify(edit.error));
  }, reviewId);
  const staleWindow = app.waitForEvent("window");
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const stale = await staleWindow;
  await expect(stale.locator("pre")).toContainText("Synthetic PDF evidence");
  await expect(stale.locator("pre")).toContainText("B：实际已保存的理由已变化");
  await expect(stale.locator("#confirm")).toBeEnabled();
  await stale.locator("#confirm").click();
  await expect(
    page.getByText(
      "这次确认与当前修改不再匹配，草稿已保留。请核对实际修改并重新确认。",
    ),
  ).toBeVisible();
  assert.equal(await count(), before + 1);
  const result = {
    passed: true,
    realCommit: true,
    lostReplyRecoveredByReceipt: true,
    projectionErrorRecovered: true,
    additionalArtifactCount: 1,
    changedDraftInvalidatesRealTrustedWindow: true,
  };
  await writeFile(
    join(out, "electron-recovery.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(result);
} catch (error) {
  await writeFile(
    join(out, "recovery-dom.txt"),
    await page
      .locator("body")
      .innerText()
      .catch(() => ""),
  );
  await writeFile(
    join(out, "electron-recovery.json"),
    JSON.stringify({ passed: false, error: String(error) }, null, 2),
  );
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  await app
    .evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().forEach((w) => w.destroy()),
    )
    .catch(() => {});
  await app.close();
}
