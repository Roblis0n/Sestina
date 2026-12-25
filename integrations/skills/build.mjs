import { build } from "esbuild";
import { cp } from "node:fs/promises";
import { resolve } from "node:path";

const outputDirectory = process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname, "dist");

await build({
  entryPoints: ["src/index.ts"],
  absWorkingDir: import.meta.dirname,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  outfile: resolve(outputDirectory, "index.js"),
  sourcemap: false,
  legalComments: "eof",
});
await cp(resolve(import.meta.dirname, "hosts/codex/agent-corrector"), resolve(outputDirectory, "agent-corrector"), { recursive: true });
