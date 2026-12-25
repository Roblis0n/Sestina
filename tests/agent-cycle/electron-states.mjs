import { ensureMaterialMode, openPreferences, switchLanguage } from "./project-navigation.mjs";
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
const records = [],
  errors = [];
let page;
const shot = async (name, target = page) => {
  await target.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await target.waitForTimeout(200);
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
const appearance = async (theme, en = false) => {
  await openPreferences(page);
  await page.locator(`input[name="theme"][value="${theme}"]`).check();
  await page.locator('input[name="motion"][value="on"]').check();
  await page
    .getByRole("button", {
      name: en ? "Apply appearance" : "应用外观",
      exact: true,
    })
    .click();
};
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
try {
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  page.on("pageerror", (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, state.project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  if (process.env.SESTINA_STATE_PART !== "brief") {
    await page.getByRole("link", { name: "项目", exact: true }).click();
    await page
      .getByRole("button", { name: "合成观察不能单独证明因果", exact: true })
      .click();
    await page
      .getByRole("button", { name: "阅读引用版本与片段", exact: true })
      .click();
    await expect(page.locator(".material-text").first()).toContainText(
      "B：第一版",
    );
    await expect(
      page.getByText("已有新版；当前来源仍绑定所选旧版本。", { exact: false }),
    ).toBeVisible();
    records.push("reopened_issue_navigates_to_original_v1_passage");
    await page.getByLabel("问题正文").fill("尚未准备审议的临时来源问题");
    await page.getByRole("link",{name:"项目",exact:true}).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("button",{name:"保存草稿并离开",exact:true})).toHaveCount(0);
    await page.getByRole("button",{name:"留在此处",exact:true}).click();
    await expect(page.getByLabel("问题正文")).toHaveValue("尚未准备审议的临时来源问题");
    await page.getByLabel("问题正文").fill("");
    records.push("temporary_source_issue_navigation_warns_without_false_saved_draft_option");
    await appearance("light");
    await shot("materials-zh-light");
    await switchLanguage(page, "en");
    await appearance("dark", true);
    await page
      .getByRole("button", { name: "Compare with current", exact: true })
      .click();
    await page
      .getByRole("region", { name: "Material reader" })
      .scrollIntoViewIfNeeded();
    await shot("materials-en-dark");
    await appearance("high_contrast", true);
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      w.setSize(1100, 850);
    });
    await page.evaluate(
      () => (document.documentElement.style.fontSize = "200%"),
    );
    await page
      .getByRole("region", { name: "Material reader" })
      .scrollIntoViewIfNeeded();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "200% must not introduce page-wide horizontal overflow",
    );
    await shot("materials-en-high-contrast-200");
    await page.evaluate(() => (document.documentElement.style.fontSize = ""));
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(1440, 1000),
    );
    await switchLanguage(page, "zh-CN");
    await appearance("dark");
    records.push(
      "zh_en_light_dark_high_contrast_1100_1440_200percent_reduced_motion",
    );
    // A local file selected by the trusted main process; original bytes never enter renderer arguments.
    const invalid = join(state.area, "无法解码.txt");
    await writeFile(invalid, new Uint8Array([255, 128]));
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [path],
      });
    }, invalid);
    await ensureMaterialMode(page, "file"); await page
      .getByRole("button", { name: "选择本地文件", exact: true })
      .click();
    await expect(page.getByRole("alert")).toContainText("UTF-8");
    await shot("material-encoding-recovery");
    const selected = join(state.area, "选择的合成材料.csv");
    await writeFile(selected, 'id,quote\n1,"local file evidence"\n');
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [path],
      });
    }, selected);
    await ensureMaterialMode(page, "file"); await page
      .getByRole("button", { name: "选择本地文件", exact: true })
      .click();
    await page
      .getByRole("listitem")
      .filter({ hasText: "选择的合成材料.csv" })
      .last()
      .getByRole("button", { name: "阅读候选", exact: true })
      .click();
    await expect(page.locator(".material-text").first()).toContainText(
      "local file evidence",
    );
    assert.equal(
      await readFile(selected, "utf8"),
      'id,quote\n1,"local file evidence"\n',
    );
    records.push(
      "native_file_candidate_csv_record_field_and_original_preserved",
    );
    const content = "BT /F1 12 Tf 20 700 Td (Synthetic PDF evidence) Tj ET";
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ];
    let pdf = "%PDF-1.4\n";
    const offsets = [];
    for (const [i, o] of objects.entries()) {
      offsets.push(Buffer.byteLength(pdf));
      pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    }
    const xref = Buffer.byteLength(pdf);
    pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const pdfPath = join(state.area, "合成文本层.pdf");
    await writeFile(pdfPath, pdf);
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [path],
      });
    }, pdfPath);
    await ensureMaterialMode(page, "file"); await page
      .getByRole("button", { name: "选择本地文件", exact: true })
      .click();
    await page
      .getByRole("listitem")
      .filter({ hasText: "合成文本层.pdf" })
      .last()
      .getByRole("button", { name: "阅读候选", exact: true })
      .click();
    await expect(page.locator(".material-text").first()).toContainText(
      "Synthetic PDF evidence",
    );
    records.push(
      "built_electron_pdf_textlayer_and_safe_encoding_error_recovery",
    );
    await page.getByLabel("候选类型").selectOption("url");
    await page
      .getByLabel("来源名称")
      .fill("仅登记的外部来源");
    await page
      .getByLabel("来源网址——尚未取得全文")
      .fill("https://example.invalid/no-fetch");
    await page.getByRole("button", { name: "保存候选", exact: true }).click();
    await expect(
      page.getByRole("listitem").filter({ hasText: "仅登记的外部来源" }).last(),
    ).toContainText("尚未取得全文");
    await page.getByLabel("候选类型").selectOption("text");
    await ensureMaterialMode(page, "text"); await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill("长正文.md");
    const long =
      "可信长内容：" +
      "合成文本只用于布局检查。\n".repeat(1400) +
      "可见尾部 TAIL [safe] \u202E";
    await page.getByLabel("内容", { exact: true }).fill(long);
    await page.getByRole("button", { name: "保存候选", exact: true }).click();
    await page
      .getByRole("listitem")
      .filter({ hasText: "长正文.md" })
      .last()
      .getByRole("button", { name: "准备采纳审议", exact: true })
      .click();
    const pending = app.waitForEvent("window");
    await page.getByRole("button", { name: "确认并保存", exact: true }).click();
    const modal = await pending;
    await expect(modal.locator("pre")).toContainText("TAIL [safe] [U+202E]");
    assert.equal(
      await modal.locator("html").getAttribute("data-theme"),
      "dark",
    );
    await expect(modal.locator("#cancel")).toBeFocused();
    await expect(modal.locator("#confirm")).toBeEnabled();
    await modal.locator("#cancel").press("Tab");
    await expect(modal.locator("#confirm")).toBeFocused();
    await modal.evaluate(
      () => (document.documentElement.style.fontSize = "200%"),
    );
    await modal.locator("pre").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await shot("trusted-dark-long-200", modal);
    await modal.keyboard.press("Escape").catch((error) => {
      if (!modal.isClosed()) throw error;
    });
    await expect(
      page.getByRole("button", { name: "确认并保存", exact: true }),
    ).toBeEnabled();
    records.push(
      "real_trusted_dark_long_control_escape_keyboard_cancel_200percent",
    );
  }
  await page.getByRole("link", { name: "项目", exact: true }).click();
  await page.getByRole("button", { name: "研究简报", exact: true }).click();
  await page.getByRole("button", { name: "修改简报", exact: true }).click();
  await page
    .getByRole("textbox", { name: "研究问题", exact: true })
    .fill("怎样核对不同版本的证据？");
  await page.getByLabel("本次修改的理由").fill("合成界面验证");
  // Delay only the reply after a real production draft save, leaving editing usable.
  await app.evaluate(({ ipcMain }) => {
    const channel = "sestina:command:create",
      previous = ipcMain._invokeHandlers.get(channel);
    if (!previous) throw Error("Missing real create IPC");
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (...args) => {
      const result = await previous(...args);
      await new Promise((r) => setTimeout(r, 1500));
      return result;
    });
  });
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  await page
    .getByRole("textbox", { name: "研究问题", exact: true })
    .fill("保存期间新编辑：保留此句");
  await expect(
    page.getByText("草稿已保存，请核对修改后再确认。"),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "研究问题", exact: true }),
  ).toHaveValue("保存期间新编辑：保留此句");
  await page.getByRole("button", { name: "核对当前版本", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "研究问题", exact: true }),
  ).toHaveValue("保存期间新编辑：保留此句");
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "保存草稿", exact: true }),
  ).toBeEnabled();
  await page
    .locator(".brief-form > details > summary")
    .filter({ hasText: "证据门槛" })
    .click();
  await page.getByRole("button", { name: "添加门槛", exact: true }).click();
  await page.getByRole("link", { name: "今日 / 审议", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot("brief-button-edit-unsaved");
  records.push(
    "brief_inflight_edit_and_refresh_preserved_button_only_navigation_guard",
  );
  await writeFile(
    join(out, "electron-states.json"),
    JSON.stringify({ passed: true, records, errors }, null, 2),
  );
  console.log(JSON.stringify({ passed: true, records }));
} catch (error) {
  await writeFile(
    join(out, "states-dom.html"),
    await page.content().catch(() => ""),
  );
  await shot("states-failure").catch(() => {});
  await writeFile(
    join(out, "states-dom.txt"),
    await page
      .locator("body")
      .innerText()
      .catch(() => ""),
  );
  await writeFile(
    join(out, "electron-states.json"),
    JSON.stringify(
      { passed: false, records, error: String(error), errors },
      null,
      2,
    ),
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
