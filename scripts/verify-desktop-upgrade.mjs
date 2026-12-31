import { build } from "esbuild";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { strict as assert } from "node:assert";
import { _electron } from "@playwright/test";
import { desktopExecutable } from "./lib/desktop-distribution.mjs";
const root = resolve(import.meta.dirname, ".."),
  area = resolve(
    process.env.SESTINA_UPGRADE_AREA ?? join(root, ".tmp/g10-g11"),
  ),
  entry = join(area, "installed-upgrade-probe.cjs");
const executable = createRequire(join(root, "apps/desktop/package.json"))(
  "electron",
);
await mkdir(area, { recursive: true });
const desktopRequire = createRequire(join(root, "apps/desktop/package.json"));
const builderRequire = createRequire(
  desktopRequire.resolve("electron-builder"),
);
const appBuilderRequire = createRequire(
  builderRequire.resolve("app-builder-lib"),
);
const asar = appBuilderRequire("@electron/asar");
// Read outside Electron: its ASAR virtual filesystem caches archive handles and
// would itself prevent Windows from replacing the old installed archive.
await writeFile(
  join(area, "upgrade-current-identity.json"),
  asar.extractFile(
    join(area, "installed/resources/app.asar"),
    "dist/identity.json",
  ),
);
await build({
  entryPoints: [join(root, "tests/desktop/installed-upgrade-probe.ts")],
  outfile: entry,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron", "@primno/dpapi", "@napi-rs/keyring", "@napi-rs/canvas"],
  alias: { "@sestina/core": join(root, "packages/core/src/index.ts") },
});
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const code = await new Promise((done, reject) => {
  const child = spawn(executable, [entry, `--workspace=${root}`], {
    env,
    windowsHide: true,
    stdio: "ignore",
  });
  child.once("error", reject);
  child.once("exit", done);
});
const report = JSON.parse(
  await readFile(join(area, "installed-upgrade-result.json"), "utf8"),
);
assert.equal(code, 0, JSON.stringify(report));
assert.equal(report.passed, true);
const previous = await _electron.launch({
  chromiumSandbox: true,
  executablePath: join(
    report.restoredProgram,
    desktopExecutable(report.current, "win32"),
  ),
  args: [`--user-data-dir=${join(area, "previous-program-profile")}`],
  env,
});
try {
  await previous.firstWindow();
  assert.equal(
    await previous.evaluate(({ app }) => app.getVersion()),
    report.current.version,
  );
  console.log(
    JSON.stringify({
      previousProgramOpened: true,
      version: report.current.version,
    }),
  );
} finally {
  const child = previous.process();
  await previous
    .evaluate(({ app }) => {
      setTimeout(() => app.exit(0), 0);
    })
    .catch(() => undefined);
  await Promise.race([
    previous.close(),
    new Promise((done) => setTimeout(done, 5000)),
  ]);
  if (child.exitCode === null) child.kill();
}
const verified = { ...report, verifiedPreviousProgramActuallyOpened: true };
await writeFile(
  join(area, "installed-upgrade-result.json"),
  JSON.stringify(verified, null, 2),
);
console.log(JSON.stringify(verified));
// All durable results and process-close checks above have completed. Playwright
// can retain its transport after the bounded old-program close on Windows.
process.exit(0);
