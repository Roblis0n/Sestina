import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const args = process.argv.slice(2);
if (args[0] === "--") args.shift();
const [platform, arch, ...options] = args;
if (
  !["win32", "darwin", "linux"].includes(platform) ||
  !["x64", "arm64"].includes(arch)
)
  throw Error(
    "usage: verify:platform <win32|darwin|linux> <x64|arm64> [desktop platform options]",
  );
if (platform !== process.platform || arch !== process.arch)
  throw Error("platform_runner_mismatch");
const entry = "scripts/run-desktop-platform.mjs";
if (options.length === 1 && options[0] === "--describe") {
  console.log(
    JSON.stringify({
      product: "electron-research-room",
      entry,
      legacyEntry: "scripts/run-legacy-loopback-platform-gates.mjs",
      platform,
      arch,
    }),
  );
} else {
  const root = resolve(import.meta.dirname, "..");
  const run = spawnSync(process.execPath, [resolve(root, entry), ...options], {
    cwd: root,
    env: process.env,
    windowsHide: true,
    stdio: "inherit",
  });
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
}
