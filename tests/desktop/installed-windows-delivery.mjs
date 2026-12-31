import { _electron, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import {
  readFile,
  writeFile,
  readdir,
  stat,
  mkdir,
  utimes,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import {
  projectSection,
  ensureMaterialMode,
} from "../agent-cycle/project-navigation.mjs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// Run only on the disposable hosted Windows desktop. A local developer's
// foreground windows, project files and application profile are out of scope.
assert.equal(process.platform, "win32");
assert.equal(process.arch, "x64");
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const root = resolve(".tmp/desktop-platform");
const receipt = JSON.parse(await readFile(join(root, "lifecycle-result.json")));
const manifest = JSON.parse(
  await readFile(join(root, "artifacts/candidate-manifest.json")),
);
assert(receipt.passed && receipt.sourceCommit === process.env.GITHUB_SHA);
assert.equal(receipt.sourceCommit, manifest.sourceCommit);
assert.equal(receipt.installerSha256, manifest.envelope.files[0].sha256);
assert.equal(receipt.installed, join(root, "installed"));
assert.equal(manifest.profile, "windows-manual");
const executablePath = join(receipt.installed, "Sestina.exe");
const python = join(process.env.SESTINA_PYTHON_BUILD_SOURCE, "python.exe");
const writer = resolve("tests/desktop/edited-manuscript.py");
const version = manifest.version,
  profile = join(root, "delivery-profile"),
  area = join(root, "delivery");
await mkdir(area);
execFileSync(
  process.execPath,
  [
    "node_modules/vite-node/vite-node.mjs",
    "--config",
    "tests/agent-cycle/vitest.config.ts",
    "tests/desktop/windows-delivery-fixture.mjs",
  ],
  { windowsHide: true, stdio: "inherit" },
);
const { project, revision } = JSON.parse(
  await readFile(join(area, "fixture.json")),
);
const sha = (b) => createHash("sha256").update(b).digest("hex");
const report = {
  source: receipt.sourceCommit,
  version,
  revision,
  passes: [],
  assets: [],
};
const csv = join(area, "合成导入.csv"),
  input = 'id,note\n1,"public verification sample"\n2,"独立导入样本"\n';
await writeFile(csv, input, { flag: "wx" });
const race = join(area, "review.docx"),
  recovered = join(area, "recovered.docx");
for (const pass of [1, 2]) {
  const app = await _electron.launch({
    chromiumSandbox: true,
    executablePath,
    args: [
      "--user-data-dir=" + profile,
      "--log-net-log=" + join(area, "network-" + pass + ".json"),
    ],
    env: {
      SystemRoot: process.env.SystemRoot,
      USERPROFILE: root,
      APPDATA: profile,
      LOCALAPPDATA: profile,
      PATH: process.env.SystemRoot + "\\System32",
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
    },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(24000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const pick = async (path) =>
    app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [filePath],
      });
    }, path);
  const save = async (paths) =>
    app.evaluate(({ dialog }, paths) => {
      dialog.showSaveDialog = async () => {
        const filePath = paths.shift();
        if (!filePath) throw Error("unexpected picker");
        return { canceled: false, filePath };
      };
    }, paths);
  const shot = async (id) =>
    writeFile(
      join(area, id + ".png"),
      Buffer.from(
        await app.evaluate(async ({ BrowserWindow }) =>
          (await BrowserWindow.getAllWindows()[0].webContents.capturePage())
            .toPNG()
            .toString("base64"),
        ),
        "base64",
      ),
    );
  try {
    const ident = await app.evaluate(({ app }) => ({
      pid: process.pid,
      version: app.getVersion(),
      packaged: app.isPackaged,
      entry: process.execPath,
    }));
    assert.equal(ident.version, version);
    assert(ident.packaged);
    assert.equal(ident.entry, executablePath);
    const installedCommit = await app.evaluate(async ({ app }) => {
      const file = app.getAppPath() + "/dist/identity.json";
      return JSON.parse(
        await process.mainModule
          .require("node:fs/promises")
          .readFile(file, "utf8"),
      ).sourceCommit;
    });
    assert.equal(installedCommit, receipt.sourceCommit);
    report.passes.push(ident.pid);
    await pick(project);
    await button("选择文件夹").click();
    if (pass === 2) {
      await page.getByText("备份与恢复", { exact: true }).click();
      await button("创建备份").click();
      await expect(page.locator("body")).toContainText("备份已创建并验证");
      await button("预览恢复").click();
      await button("恢复此备份").waitFor();
      await app.evaluate(({ dialog }, pr) => {
        dialog.showMessageBox = async (_, o) => {
          if (!o.detail?.includes(pr) || o.buttons[1] !== "应用已核对的修改")
            throw Error("wrong confirm");
          return { response: 1 };
        };
      }, project);
      await button("恢复此备份").click();
      await expect(page.locator("body")).toContainText("备份已恢复并验证");
      await shot("restore");
      report.restored = true;
    }
    await button("打开项目").click();
    await (await projectSection(page, "材料与来源")).click();
    if (pass === 1) {
      await pick(csv);
      await ensureMaterialMode(page, "file");
      await button("选择本地文件").click();
    }
    await page
      .getByRole("listitem")
      .filter({ hasText: "合成导入.csv" })
      .last()
      .getByRole("button", { name: "阅读候选", exact: true })
      .click();
    await expect(page.locator(".material-text").first()).toContainText(
      "独立导入样本",
    );
    assert.equal(await readFile(csv, "utf8"), input);
    console.log("CSV verified", pass);
    await (await projectSection(page, "研究稿件")).click();
    const panel = page.getByRole("region", { name: "研究稿件", exact: true });
    await panel
      .locator(".manuscript-list")
      .getByRole("button", { name: "合成数据研究手稿", exact: true })
      .click();
    await button("读取已采纳版本").click();
    await panel
      .getByLabel("选择稿件采纳版本", { exact: true })
      .selectOption({ label: "合成数据研究手稿 · v1" });
    for (const f of ["DOCX", "PDF"])
      await panel
        .getByLabel("将 " + f + " 加入交接包", { exact: true })
        .check();
    await button("读取导出内容与限制").click();
    await button("生成所选格式").click();
    await button("保存 DOCX").waitFor({ timeout: 90000 });
    const verify = async (path) => {
      await expect
        .poll(
          async () =>
            stat(path).then(
              (v) => v.size,
              () => 0,
            ),
          { timeout: 30000 },
        )
        .toBeGreaterThan(0);
      const data = await readFile(path),
        digest = sha(data);
      await expect(
        panel.locator(".manuscript-handoff-section > p[role=status]"),
      ).toContainText(digest);
      return digest;
    };
    for (const [name, ext] of [
      ["保存 DOCX", "docx"],
      ["保存 PDF", "pdf"],
      ["保存包含所选格式的交接包", "zip"],
    ]) {
      const dest = join(area, "pass" + pass + "." + ext);
      await save([dest]);
      await button(name).click();
      const digest = await verify(dest);
      report.assets.push({ pass, ext, digest });
      console.log(pass, ext, digest);
    }
    if (pass === 1) {
      const source = join(area, "pass1.docx");
      execFileSync(python, ["-B", writer, source, race, "setup"], {
        windowsHide: true,
      });
      const timestamp = new Date(1710000000000);
      await utimes(race, timestamp, timestamp);
      const original = sha(await readFile(race));
      await save([race, recovered]);
      await app.evaluate(
        (_, { race, source, python, writer }) => {
          const fs = process.getBuiltinModule("node:fs/promises"),
            link = fs.link;
          fs.link = async (...args) => {
            if (args[1] === race) {
              fs.link = link;
              const text = process
                .getBuiltinModule("node:child_process")
                .execFileSync(python, ["-B", writer, source, race, "edit"], {
                  windowsHide: true,
                  timeout: 15000,
                  encoding: "utf8",
                });
              globalThis.syntheticWriter = JSON.parse(text);
            }
            return link(...args);
          };
        },
        { race, source, python, writer },
      );
      await button("保存 DOCX").click();
      const choice = await promisify(execFile)(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-File",
          resolve("tests/desktop/choose-export-copy.ps1"),
          String(ident.pid),
        ],
        { timeout: 30000, windowsHide: true },
      );
      assert.match(choice.stdout, /verified native Save As/);
      report.recovered = await verify(recovered);
      assert.equal(report.recovered, sha(await readFile(source)));
      report.writer = await app.evaluate(() => globalThis.syntheticWriter);
      assert.notEqual(report.writer.pid, ident.pid);
      assert.notEqual(report.writer.digest, original);
      assert.equal(sha(await readFile(race)), report.writer.digest);
      console.log("native conflict verified");
    }
    await shot("saved" + pass);
  } catch (err) {
    await writeFile(
      join(area, "diagnostic.txt"),
      await page
        .locator("body")
        .innerText()
        .catch(() => ""),
    );
    console.error(err);
    await app.evaluate(({ app }) => app.exit(1)).catch(() => {});
    throw err;
  } finally {
    await app.close().catch(() => {});
  }
}
assert.equal(sha(await readFile(race)), report.writer.digest);
assert(!(await readdir(area)).some((n) => n.startsWith(".sestina-handoff-")));
assert.equal(new Set(report.passes).size, 2);
assert.equal(report.assets.length, 6);
assert(report.restored);
assert.equal(sha(await readFile(join(area, "pass2.docx"))), report.recovered);
execFileSync(
  python,
  ["-B", writer, join(area, "pass1.docx"), race, "validate", revision],
  { windowsHide: true },
);
const load = createRequire(resolve("packages/core/package.json"));
const { getDocument } = await import(
  pathToFileURL(load.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href
);
for (const pass of [1, 2]) {
  const doc = await getDocument({
    data: new Uint8Array(await readFile(join(area, "pass" + pass + ".pdf"))),
    isEvalSupported: false,
  }).promise;
  try {
    let text = "";
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      text += (await page.getTextContent()).items.map((x) => x.str).join("");
    }
    assert(text.replace(/\s/g, "").includes("合成数据研究手稿"));
  } finally {
    await doc.destroy();
  }
  const net = JSON.parse(
    await readFile(join(area, "network-" + pass + ".json")),
  );
  const blocked = ["TCP_CONNECT", "UDP_CONNECT"].map(
    (key) => net.constants.logEventTypes[key],
  );
  assert(blocked.every(Number.isInteger) && net.events.length > 0);
  assert(!net.events.some((event) => blocked.includes(event.type)));
}
const result = {
  ...report,
  installerSha256: receipt.installerSha256,
  passed: true,
};
await writeFile(
  join(root, "verification/windows-delivery.json"),
  JSON.stringify(result, null, 2),
  { flag: "wx" },
);
console.log(
  "Verified CSV, installed restart, backup restore, DOCX, PDF, ZIP, external writer and native Save As",
  receipt.sourceCommit,
  receipt.installerSha256,
);
