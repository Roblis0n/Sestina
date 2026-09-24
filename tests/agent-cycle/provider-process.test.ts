import { it, expect } from "vitest";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { withProviderFileLock } from "../../packages/application/src/provider-config-lock.js";
import { build } from "esbuild";
import { createFileProviderConfigStore } from "@sestina/application";

it("W03 an exited process releases configuration exclusion without stealing a live owner", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-process-lock-"));
  const path = join(root, "provider.json"),
    marker = join(root, "entered");
  try {
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import {withProviderFileLock} from ${JSON.stringify(pathToFileURL(resolve("packages/application/src/provider-config-lock.ts")).href)};import {writeFileSync} from 'node:fs';await withProviderFileLock(${JSON.stringify(path)},async()=>{writeFileSync(${JSON.stringify(marker)},'held');process.exit(0);});`,
      ],
      { windowsHide: true, stdio: "pipe" },
    );
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    expect(code).toBe(0);
    expect(await readFile(marker, "utf8")).toBe("held");
    await expect(
      withProviderFileLock(path, async () => {
        await writeFile(path, "recovered");
        return "available";
      }),
    ).resolves.toBe("available");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it("W03 separate service processes allocate unique configuration revisions", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-process-save-"));
  try {
    const path = join(root, "provider.json"),
      entry = join(root, "save.cjs");
    await build({
      stdin: {
        contents: `import {ProviderConfigurationService,createFileProviderConfigStore} from './packages/application/src/provider-settings.ts';const secrets={health:async()=>({available:false,backend:'none'}),get:async()=>undefined,describe:async()=>({configured:false}),set:async()=>{},delete:async()=>{}};const service=new ProviderConfigurationService(createFileProviderConfigStore({filePath:process.argv[2]}),secrets);service.save({providerId:'synthetic',baseUrl:'http://127.0.0.1:19876/tenant-a',model:process.argv[3],timeoutMs:1000}).then(v=>process.stdout.write(String(v.generation))).catch(e=>{console.error(e);process.exit(1);});`,
        resolveDir: resolve("."),
        loader: "ts",
      },
      bundle: true,
      platform: "node",
      format: "cjs",
      outfile: entry,
    });
    const results = await Promise.allSettled(
      Array.from(
        { length: 4 },
        (_, i) =>
          new Promise<string>((resolve, reject) => {
            const child = spawn(process.execPath, [entry, path, `model-${i}`], {
              windowsHide: true,
              stdio: "pipe",
            });
            let output = "",
              errors = "";
            child.stdout.on("data", (part) => (output += part));
            child.stderr.on("data", (part) => (errors += part));
            child.once("error", reject);
            child.once("close", (code) =>
              code === 0
                ? resolve(output)
                : reject(Error(`child_save_failed: ${errors}`)),
            );
          }),
      ),
    );
    const generations = results.map((result) => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    expect(new Set(generations).size).toBe(4);
    expect(
      (await createFileProviderConfigStore({ filePath: path }).read())
        ?.generation,
    ).toBe(4);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
