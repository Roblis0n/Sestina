import { spawnSync, execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  assertExecutedTests,
  targetCheckAffected,
} from "./lib/target-verification.mjs";
import { fileSha256 } from "./lib/desktop-readiness.mjs";

const root = resolve(import.meta.dirname, "..");
const node = process.execPath;
const eslint = resolve(root, "node_modules/eslint/bin/eslint.js");
const tsc = resolve(root, "node_modules/typescript/bin/tsc");
const vitest = resolve(root, "node_modules/vitest/vitest.mjs");

function runNode(label, args) {
  if (
    args[0] === vitest &&
    args.includes("tests/post-0.2/vitest.foundation.config.ts") &&
    process.env.SESTINA_FOUNDATION_REUSE &&
    process.env.SESTINA_VERIFICATION_OUTPUT
  ) {
    const receipt = JSON.parse(
      readFileSync(resolve(process.env.SESTINA_FOUNDATION_REUSE), "utf8"),
    );
    const reportPath = resolve(
      process.env.SESTINA_VERIFICATION_OUTPUT,
      "foundation.json",
    );
    if (
      !/^[a-f0-9]{40}$/.test(receipt.sourceCommit) ||
      fileSha256(reportPath) !== receipt.reportSha256
    )
      throw Error("foundation_reuse_proof_mismatch");
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: root,
        windowsHide: true,
        encoding: "utf8",
      }).trim();
    git("merge-base", "--is-ancestor", receipt.sourceCommit, "HEAD");
    const changed = git("diff", receipt.sourceCommit, "HEAD", "--name-only")
      .split("\n")
      .filter(Boolean);
    if (targetCheckAffected("foundation", changed))
      throw Error("foundation_reuse_source_changed");
    const count = assertExecutedTests(
      JSON.parse(readFileSync(reportPath, "utf8")),
    );
    if (count !== receipt.count) throw Error("foundation_reuse_count_changed");
    process.stdout.write(
      `\n[public shared] ${label}: reused ${count} executed assertions from ${receipt.sourceCommit}; unchanged dependency scope and report ${receipt.reportSha256}\n`,
    );
    return;
  }
  if (args[0] === vitest && process.env.SESTINA_VERIFICATION_OUTPUT) {
    const output = resolve(process.env.SESTINA_VERIFICATION_OUTPUT);
    mkdirSync(output, { recursive: true });
    const file = args.includes("tests/agent-cycle/vitest.config.ts") ? "agent-cycle.json" : args.includes("--project")
      ? "public-unit.json"
      : "foundation.json";
    args = [
      ...args,
      "--reporter=default",
      "--reporter=json",
      `--outputFile=${resolve(output, file)}`,
    ];
  }
  process.stdout.write(`\n[public shared] ${label}\n`);
  const result = spawnSync(node, args, {
    cwd: root,
    env: { ...process.env, CI: "true", NO_COLOR: "1" },
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    process.stderr.write(`[public shared] failed: ${label}\n`);
    process.exit(result.status ?? 1);
  }
}

function run(label, entry, args = []) {
  runNode(label, [entry, ...args]);
}

run("production-source lint", eslint, [
  "apps/cli/src/main.ts",
  "apps/research-room/src/main.ts",
  "apps/research-room/src/server.ts",
  "apps/research-room/src/kernel-api.ts",
  "apps/research-room/shared",
  "apps/desktop/src",
  "packages/application/src",
  "packages/application-ports/src",
  "apps/research-room/client/src",
  "packages/core/src",
  "packages/research/src",
  "packages/research-store/src",
  "packages/storage/src",
  "packages/pilot/src",
  "packages/schema/src",
  "--max-warnings",
  "0",
]);

for (const project of [
  "packages/schema/tsconfig.json",
  "packages/storage/tsconfig.json",
  "packages/research/tsconfig.json",
  "packages/research-store/tsconfig.json",
  "packages/secrets/tsconfig.json",
  "packages/core/tsconfig.json",
  "packages/pilot/tsconfig.json",
  "apps/research-room/tsconfig.json",
  "apps/research-room/client/tsconfig.json",
  "apps/desktop/tsconfig.json",
  "packages/application/tsconfig.json",
  "packages/application-ports/tsconfig.json",
  "integrations/mcp/tsconfig.json",
  "apps/cli/tsconfig.json",
]) {
  run(`typecheck ${project}`, tsc, ["--noEmit", "-p", project]);
}

run("public-preview, resilience, privacy, and authority tests", vitest, [
  "run",
  "--project",
  "unit",
  "packages/schema/test/release-contract.test.ts",
  "packages/core/test/release-identity.test.ts",
  "packages/core/test/recovery.test.ts",
  "packages/storage/test/backup.test.ts",
  "packages/storage/test/migrations.test.ts",
  "packages/storage/test/migration-016.test.ts",
  "packages/storage/test/migration-017.test.ts",
  "packages/storage/test/migrations-018.test.ts",
  "packages/storage/test/migration-019.test.ts",
  "packages/storage/test/migration-020.test.ts",
  "integrations/mcp/test",
  "packages/secrets/test",
  "packages/pilot/test",
  "apps/cli/test/version.test.ts",
  "apps/research-room/test/api-boundary.test.ts",
  "apps/research-room/test/client-assets.test.ts",
  "apps/research-room/test/production-entry.test.ts",
  "apps/research-room/test/provider-settings.test.ts",
  "apps/research-room/test/server.test.ts",
  "apps/research-room/test/ri53-api.test.ts",
  "apps/research-room/test/ri53-responsive-chrome.test.ts",
  "tests/repository/public-preview-contract.test.ts",
  "tests/repository/shape-fixtures.test.ts",
  "tests/repository/platform-entry.test.ts",
  "tests/repository/team-analysis-installation.test.ts",
  "tests/repository/release-archive.test.ts",
  "tests/repository/release-artifact-contract.test.ts",
  "tests/repository/release-verifier-negative.test.ts",
  "tests/repository/desktop-readiness.test.ts",
  "tests/repository/target-verification.test.ts",
  "tests/repository/desktop-distribution.test.ts",
  "tests/repository/desktop-closeout.test.ts",
  "tests/repository/desktop-release-closure.test.ts",
  "tests/repository/desktop-artifact-closure.test.ts",
  "tests/repository/installed-resource-metrics.test.ts",
  "--maxWorkers=1",
  "--no-file-parallelism",
]);

run("W26 offline evaluation contract", resolve(root,"researchbench/linux-continuation/verify-offline.mjs"));
runNode("W26 scoring tests (node:test, separate from Vitest counts)", ["--test", resolve(root,"researchbench/linux-continuation/tests/scoring.test.mjs")]);
runNode("W25/W26 adoption and evidence audit (node:test, separate)", ["--test", resolve(root,"researchbench/linux-continuation/tests/evidence-audit.test.mjs")]);
run("Current adoption register audit", resolve(root,"researchbench/linux-continuation/audit-evidence.mjs"), ["--adoption", resolve(root,"docs/agent-cycle/one-shot/host-adoption-register.json")]);

run(
  "G0 frozen contracts",
  resolve(root, "scripts/verify-post-0.2-contracts.mjs"),
);
run("Agent cycle production-entry regressions", vitest, ["run", "--config", "tests/agent-cycle/vitest.config.ts"]);
run(
  "Pinned legacy source and recipe provenance",
  resolve(root, "scripts/verify-post-0.2-toolchain.mjs"),
);
run(
  "Pinned old release fixture provenance",
  resolve(root, "scripts/materialize-post-0.2-release.mjs"),
  ["--verify-inputs"],
);
run(
  "G1 downstream discovery and immutable corpus declarations",
  resolve(root, "scripts/verify-post-0.2-discovery.mjs"),
);
run(
  "Schema 021–025 deterministic structure",
  resolve(root, "scripts/verify-post-0.2-schema.mjs"),
);
run(
  "G1–G9 foundation and application contracts (G10/G12 RED has independent commands)",
  vitest,
  ["run", "--config", "tests/post-0.2/vitest.foundation.config.ts"],
);

for (const script of [
  "scripts/build-release.mjs",
  "scripts/build-pilot-kit.mjs",
  "scripts/package-pilot-kit.mjs",
  "scripts/assemble-public-release.mjs",
  "scripts/verify-public-release.mjs",
  "scripts/lib/release-verifier.mjs",
  "scripts/lib/public-release-verifier.mjs",
  "scripts/run-fresh-install.mjs",
  "scripts/run-public-platform-gates.mjs",
  "scripts/prepare-release-lifecycle-fixture.mjs",
  "scripts/check-desktop-readiness.mjs",
  "scripts/lib/desktop-readiness.mjs",
  "scripts/lib/target-verification.mjs",
  "scripts/run-target-gates.mjs",
  "scripts/run-desktop-platform.mjs",
  "scripts/lib/team-analysis-evidence.mjs",
  "scripts/run-desktop-workflow.mjs",
  "scripts/audit-public-history.mjs",
  "scripts/verify-public-repository.mjs",
]) {
  runNode(`syntax ${script}`, ["--check", resolve(root, script)]);
}

for (const script of [
  "scripts/verify-public-repository.mjs",
  "scripts/check-doc-links.mjs",
  "scripts/check-repository-shape.mjs",
  "scripts/verify-architecture.mjs",
  "scripts/audit-public-history.mjs",
]) {
  run(script, resolve(root, script));
}

process.stdout.write(
  "\n[public shared] all deterministic public gates passed\n",
);
if (process.env.SESTINA_VERIFICATION_OUTPUT) {
  const directory = resolve(process.env.SESTINA_VERIFICATION_OUTPUT);
  const reports = ["public-unit.json", "foundation.json", "agent-cycle.json"].map((path) => ({
    path,
    sha256: fileSha256(resolve(directory, path)),
    count: assertExecutedTests(
      JSON.parse(readFileSync(resolve(directory, path), "utf8")),
    ),
  }));
  writeFileSync(
    resolve(directory, "shared-public.json"),
    JSON.stringify(
      {
        schema: 1,
        passed: true,
        sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: root,
          windowsHide: true,
          encoding: "utf8",
        }).trim(),
        platform: process.platform,
        arch: process.arch,
        node: process.version,
        reports,
      },
      null,
      2,
    ),
  );
}
