import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

if (process.argv.length !== 2) {
  process.stderr.write("usage: node scripts/test-mcp-state-symlink.mjs\n");
  process.exit(2);
}

const repositoryRoot = resolve(import.meta.dirname, "..");
const vitest = resolve(repositoryRoot, "node_modules/vitest/vitest.mjs");
const result = spawnSync(
  process.execPath,
  [
    vitest,
    "run",
    "integrations/mcp/test/security-paths.test.ts",
    "--maxWorkers=1",
    "--no-file-parallelism",
  ],
  {
    cwd: repositoryRoot,
    stdio: "inherit",
    windowsHide: true,
  },
);

if (result.error) {
  process.stderr.write("mcp_file_symlink_test_launch_failed\n");
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
