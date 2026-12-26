import { _electron, expect } from "@playwright/test";
import { projectSection, ensureMaterialMode } from "./project-navigation.mjs";
import { mkdir, mkdtemp, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const out = resolve(import.meta.dirname, "../../.tmp/agent-cycle");
await mkdir(out, { recursive: true });
const area = await mkdtemp(join(out, "prefs-")),
  profile = join(area, "profile"),
  project = join(area, "课题"),
  input = join(area, "示例.csv");
console.log(area);
await mkdir(profile);
await mkdir(project);
await writeFile(input, "site,value\nA,2\nB,3\n");
await writeFile(join(profile, "preferences.json"), "{broken");
const exe = process.env.SESTINA_TEST_INSTALLED_EXECUTABLE;
const app = await _electron.launch({
  executablePath:
    exe ||
    createRequire(
      resolve(import.meta.dirname, "../../apps/desktop/package.json"),
    )("electron"),
  args: [
    ...(exe ? [] : [resolve(import.meta.dirname, "../../apps/desktop")]),
    "--user-data-dir=" + profile,
  ],
  env: {
    SystemRoot: process.env.SystemRoot,
    USERPROFILE: area,
    APPDATA: profile,
    LOCALAPPDATA: profile,
    TEMP: area,
    TMP: area,
    PATH: process.env.SystemRoot + "\\System32",
  },
});
const page = await app.firstWindow();
page.setDefaultTimeout(7000);
const button = (name) => page.getByRole("button", { name, exact: true });
try {
  await button("选择文件夹").waitFor();
  const warning = await page
    .getByRole("alert")
    .filter({ hasText: "偏好设置" })
    .innerText();
  console.log("warning", warning);
  await page.screenshot({ path: join(area, "startup.png") });
  await app.evaluate(({ shell, app }) => {
    shell.openPath = async (p) =>
      p === app.getPath("userData") ? "" : "bad path";
  });
  await button("打开设置文件夹").focus();
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (
            await window.sestinaDesktop.methods.preferences({
              action: "show_folder",
              input: "invalid",
            })
          ).ok,
      ),
    )
    .toBe(false);
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (
            await window.sestinaDesktop.methods.preferences({
              action: "show_folder",
            })
          ).ok,
      ),
    )
    .toBe(true);
  await app.evaluate(
    ({ dialog }, [folder, input]) => {
      dialog.showOpenDialog = async (_, opts) => ({
        canceled: false,
        filePaths: [opts.properties.includes("openDirectory") ? folder : input],
      });
    },
    [project, input],
  );
  await button("选择文件夹").click();
  await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("设置故障检查");
  await page.getByRole("checkbox").check();
  await button("创建项目").click();
  await (await projectSection(page, "材料与来源")).click();
  await ensureMaterialMode(page, "file");
  await button("选择本地文件").click();
  await button("准备采纳审议").click();
  await button("确认并保存").click();
  await expect.poll(() => app.windows().length, { timeout: 6000 }).toBe(2);
  const modal = app.windows().find((w) => w !== page);
  await expect(modal.locator("pre")).toContainText("示例.csv");
  await modal.locator("#confirm").click();
  await expect.poll(() => modal.isClosed()).toBe(true);
  await expect(page.getByRole("heading", { name: "产物 · 版本 1", exact: true })).toBeVisible();
  assert.equal(
    await readFile(join(profile, "preferences.json"), "utf8"),
    "{broken",
  );
  assert.match(warning, /偏好/);
  console.log("confirmed and preserved");
} finally {
  await app.close();
}
