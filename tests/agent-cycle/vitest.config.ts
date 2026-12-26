import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

// Production exports only: never inherit the historical fixture-entry alias.
export default defineConfig({
  resolve: {
    alias: Object.fromEntries([
      ["@sestina/research/manuscript-object-references", resolve("packages/research/src/kernel/manuscript-object-references.ts")],
      ...[
        "core",
        "research",
        "research-store",
        "storage",
        "schema",
        "review",
        "secrets",
        "application",
        "application-ports",
      ].map((name) => [
        `@sestina/${name}`,
        resolve(`packages/${name}/src/index.ts`),
      ]),
    ]),
  },
  test: {
    globalSetup: [resolve("tests/agent-cycle/windows-test-directory.ts")],
    include: ["tests/agent-cycle/**/*.test.ts"],
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 60000,
  },
});
