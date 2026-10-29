import { createRequire } from "node:module";
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  readFile,
  readdir,
  writeFile,
  rm,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { buildMcp } from "../../integrations/mcp/build-lib.mjs";
// Both the desktop and the standalone Research Room ship the same native
// dependency closure. Resolve from the declared package, then copy real files
// rather than pnpm links so the output can run outside the workspace.
export async function stageNativeDependencies(
  root,
  out,
  platform = process.platform,
  arch = process.arch,
) {
  const native = join(out, "node_modules");
  const secrets = createRequire(join(root, "packages/secrets/package.json"));
  async function files(name, from, names) {
    for (const namePart of names) {
      const to = join(native, name, namePart);
      await mkdir(dirname(to), { recursive: true });
      await copyFile(join(from, namePart), to);
    }
  }
  // PDF.js's declared Node dependency provides its real DOM geometry types.
  // Text extraction does not render canvases. Ship the pinned public package
  // and only the requested target binary, outside ASAR like the secret adapters.
  const core=createRequire(join(root,"packages/core/package.json"));
  const pdf=createRequire(core.resolve("pdfjs-dist/legacy/build/pdf.mjs"));
  const canvas=dirname(pdf.resolve("@napi-rs/canvas"));
  await files("@napi-rs/canvas",canvas,(await readdir(canvas)).filter(n=>n.endsWith(".js")||n==="package.json"||/^LICENSE/.test(n)));
  const canvasTarget=`@napi-rs/canvas-${platform}-${arch}${platform==="win32"?"-msvc":platform==="linux"?"-gnu":""}`;
  const canvasBinary=dirname(createRequire(join(canvas,"package.json")).resolve(`${canvasTarget}/package.json`));
  await files(canvasTarget,canvasBinary,(await readdir(canvasBinary)).filter(n=>n.endsWith(".node")||n==="package.json"||/^LICENSE/.test(n)));
  if (platform === "win32") {
    const source = dirname(secrets.resolve("@primno/dpapi/package.json"));
    await files("@primno/dpapi", source, [
      "package.json",
      "LICENSE",
      "dist/index.js",
      `prebuilds/win32-${arch}/@primno+dpapi.node`,
    ]);
    const loader = dirname(
      createRequire(join(source, "package.json")).resolve(
        "node-gyp-build/package.json",
      ),
    );
    await files("node-gyp-build", loader, [
      "package.json",
      "LICENSE",
      "index.js",
      "node-gyp-build.js",
    ]);
  } else {
    const source = dirname(secrets.resolve("@napi-rs/keyring/package.json"));
    await files("@napi-rs/keyring", source, [
      "package.json",
      "LICENSE",
      "index.js",
      "keytar.js",
    ]);
    const name = `@napi-rs/keyring-${platform}-${arch}${platform === "linux" ? "-gnu" : ""}`;
    const binary = dirname(
      createRequire(join(source, "package.json")).resolve(
        `${name}/package.json`,
      ),
    );
    await files(
      name,
      binary,
      (await readdir(binary)).filter(
        (n) => n === "package.json" || n.endsWith(".node") || n === "README.md",
      ),
    );
  }
}

// The bundled CJS worker must resolve PDF.js's native dependency from its
// runtime location (or Electron's explicitly supplied unpacked resources).
export const pdfNativeWorkerPlugin = {
  name: "pdf-node-worker-module-location",
  setup(context) {
    context.onLoad({filter: /pdfjs-dist[\\/]legacy[\\/]build[\\/]pdf\.mjs$/}, async args => ({
      contents: (await readFile(args.path, "utf8")).replaceAll("import.meta.url", "(process.getBuiltinModule('node:worker_threads').workerData?.nativeRequireBase ?? __filename)"),
      loader: "js", resolveDir: dirname(args.path),
    }));
  },
};

export async function buildDesktopCompanion(
  root,
  out,
  platform = process.platform,
  arch = process.arch,
) {
  if (out !== join(root, "apps/desktop/dist"))
    throw Error("desktop_output_path_invalid");
  await rm(join(out, "node_modules"), { recursive: true, force: true });
  await rm(join(out, "companion"), { recursive: true, force: true });
  await stageNativeDependencies(root, out, platform, arch);
  // The companion is outside ASAR so a host can launch its own bounded Node
  // process without Electron RUN_AS_NODE or a development installation.
  const companion = join(out, "companion");
  await mkdir(companion, { recursive: true });
  await buildMcp(companion);
  await writeFile(
    join(companion, "package.json"),
    JSON.stringify({ type: "module", private: true }),
  );
  const runtime = process.env.SESTINA_COMPANION_NODE ?? process.execPath;
  if (platform !== process.platform || arch !== process.arch) {
    if (!process.env.SESTINA_COMPANION_NODE)
      throw Error("target_companion_node_required");
  }
  if (process.versions.node !== "24.13.0")
    throw Error("companion_build_node_version_mismatch");
  const executable = platform === "win32" ? "node.exe" : "node";
  await copyFile(runtime, join(companion, executable));
  await chmod(join(companion, executable), 0o755);
  await copyFile(
    join(root, "docs/release/NODE-RUNTIME-LICENSE.txt"),
    join(companion, "NODE-LICENSE.txt"),
  );
  await writeFile(
    join(companion, "runtime-identity.json"),
    JSON.stringify({
      version: "24.13.0",
      platform,
      arch,
      sha256: createHash("sha256")
        .update(await readFile(runtime))
        .digest("hex"),
    }),
  );
  await cp(
    join(root, "integrations/skills/hosts/codex"),
    join(companion, "skills"),
    { recursive: true },
  );
  if (platform === "win32")
    await writeFile(
      join(companion, "sestina-mcp.cmd"),
      '@echo off\r\n"%~dp0node.exe" "%~dp0main.js" %*\r\n',
    );
  else {
    await writeFile(
      join(companion, "sestina-mcp"),
      '#!/bin/sh\nSELF_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$SELF_DIR/node" "$SELF_DIR/main.js" "$@"\n',
    );
    await chmod(join(companion, "sestina-mcp"), 0o755);
  }
}
