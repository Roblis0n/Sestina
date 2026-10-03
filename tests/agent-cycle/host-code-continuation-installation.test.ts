import { afterEach, describe, expect, it } from "vitest";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  installationIdentity,
  isolatedHostEnvironment,
  resolveHostCommandTarget,
} from "@sestina/application";

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(
    temporary.splice(0).map((p) => rm(p, { recursive: true, force: true })),
  );
});
const piLauncher =
  '#!/usr/bin/env node\nimport { createRequire, enableCompileCache } from "node:module";\n\nenableCompileCache();\ncreateRequire(import.meta.url)("./cli-runtime.js");\n';
const piName = "@earendil-works/pi-coding-agent";
async function put(path: string, content: string | Buffer) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}
async function root() {
  const value = await mkdtemp(join(tmpdir(), "host-installation-"));
  temporary.push(value);
  return value;
}
async function native(path: string) {
  const data = Buffer.alloc(64);
  data.write("\x7fELF", 0, "binary");
  data[4] = 2;
  data[5] = 1;
  data[6] = 1;
  data.writeUInt16LE(3, 16);
  data.writeUInt16LE(62, 18);
  await put(path, data);
  await chmod(path, 0o755);
}
async function pi() {
  const home = await root(),
    modules = join(home, "lib/node_modules"),
    pkg = join(modules, piName),
    entry = join(pkg, "dist/bundle/cli.js");
  await put(
    join(pkg, "package.json"),
    JSON.stringify({
      name: piName,
      version: "0.99.1",
      type: "module",
      bin: { pi: "dist/bundle/cli.js" },
      dependencies: {
        "@earendil-works/chord": "^0.99.1",
        "@silvia-odwyer/photon-node": "0.3.4",
        jiti: "2.7.0",
      },
    }),
  );
  await put(entry, piLauncher);
  await put(
    join(pkg, "dist/bundle/cli-runtime.js"),
    'import "./chunks/runtime.js";\n',
  );
  await put(
    join(pkg, "dist/bundle/chunks/runtime.js"),
    'import "@earendil-works/chord";\n',
  );
  for (const [name, version, files, dependencies] of [
    [
      "@earendil-works/chord",
      "0.99.1",
      ["dist/index.js", "dist/node.js", "dist/context/index.js"],
      { esbuild: "0.28.2" },
    ],
    [
      "@silvia-odwyer/photon-node",
      "0.3.4",
      ["photon_rs.js", "photon_rs_bg.wasm"],
      {},
    ],
    ["jiti", "2.7.0", ["lib/jiti.cjs", "lib/jiti.mjs", "dist/jiti.cjs"], {}],
    ["esbuild", "0.28.2", ["lib/main.js"], {}],
  ] as const) {
    await put(
      join(modules, name, "package.json"),
      JSON.stringify({ name, version, dependencies }),
    );
    for (const file of files)
      await put(join(modules, name, file), "// synthetic runtime asset\n");
  }
  const command = join(home, "bin/pi");
  await mkdir(dirname(command), { recursive: true });
  await symlink(entry, command);
  return { home, modules, pkg, entry, command };
}

// Exact public 0.159.0-alpha.7 npm launcher bytes; never executed by these tests.
// Copyright OpenAI, Apache-2.0. The other installation assets are synthetic.
// Source: https://registry.npmjs.org/@openai/codex/0.159.0-alpha.7
const codexLauncher =
  '#!/usr/bin/env node\n// Unified entry point for the Codex CLI.\n\nimport { spawn } from "node:child_process";\nimport { existsSync, readFileSync, realpathSync } from "fs";\nimport { createRequire } from "node:module";\nimport path from "path";\nimport { fileURLToPath } from "url";\n\n// __dirname equivalent in ESM\nconst __filename = fileURLToPath(import.meta.url);\nconst __dirname = path.dirname(__filename);\nconst require = createRequire(import.meta.url);\nconst codexPackageRoot = realpathSync(path.join(__dirname, ".."));\n\nconst PLATFORM_PACKAGE_BY_TARGET = {\n  "x86_64-unknown-linux-musl": "@openai/codex-linux-x64",\n  "aarch64-unknown-linux-musl": "@openai/codex-linux-arm64",\n  "x86_64-apple-darwin": "@openai/codex-darwin-x64",\n  "aarch64-apple-darwin": "@openai/codex-darwin-arm64",\n  "x86_64-pc-windows-msvc": "@openai/codex-win32-x64",\n  "aarch64-pc-windows-msvc": "@openai/codex-win32-arm64",\n};\n\nconst { platform, arch } = process;\n\nlet targetTriple = null;\nswitch (platform) {\n  case "linux":\n  case "android":\n    switch (arch) {\n      case "x64":\n        targetTriple = "x86_64-unknown-linux-musl";\n        break;\n      case "arm64":\n        targetTriple = "aarch64-unknown-linux-musl";\n        break;\n      default:\n        break;\n    }\n    break;\n  case "darwin":\n    switch (arch) {\n      case "x64":\n        targetTriple = "x86_64-apple-darwin";\n        break;\n      case "arm64":\n        targetTriple = "aarch64-apple-darwin";\n        break;\n      default:\n        break;\n    }\n    break;\n  case "win32":\n    switch (arch) {\n      case "x64":\n        targetTriple = "x86_64-pc-windows-msvc";\n        break;\n      case "arm64":\n        targetTriple = "aarch64-pc-windows-msvc";\n        break;\n      default:\n        break;\n    }\n    break;\n  default:\n    break;\n}\n\nif (!targetTriple) {\n  throw new Error(`Unsupported platform: ${platform} (${arch})`);\n}\n\nconst platformPackage = PLATFORM_PACKAGE_BY_TARGET[targetTriple];\nif (!platformPackage) {\n  throw new Error(`Unsupported target triple: ${targetTriple}`);\n}\n\nfunction findCodexExecutable() {\n  let vendorRoot;\n  try {\n    const packageJsonPath = require.resolve(`${platformPackage}/package.json`);\n    vendorRoot = path.join(path.dirname(packageJsonPath), "vendor");\n  } catch {\n    vendorRoot = path.join(__dirname, "..", "vendor");\n  }\n\n  const codexExecutable = path.join(\n    vendorRoot,\n    targetTriple,\n    "bin",\n    process.platform === "win32" ? "codex.exe" : "codex",\n  );\n  if (existsSync(codexExecutable)) {\n    return codexExecutable;\n  }\n\n  const packageManager = detectPackageManager();\n  const updateCommand =\n    packageManager === "bun"\n      ? "bun install -g @openai/codex@latest"\n      : packageManager === "pnpm"\n        ? "pnpm add -g @openai/codex@latest"\n        : packageManager === "vite-plus"\n          ? "vp install -g @openai/codex@latest"\n          : "npm install -g @openai/codex@latest";\n  throw new Error(\n    `Missing optional dependency ${platformPackage}. Reinstall Codex: ${updateCommand}`,\n  );\n}\n\nconst binaryPath = findCodexExecutable();\n\n// Use an asynchronous spawn instead of spawnSync so that Node is able to\n// respond to signals (e.g. Ctrl-C / SIGINT) while the native binary is\n// executing. This allows us to forward those signals to the child process\n// and guarantees that when either the child terminates or the parent\n// receives a fatal signal, both processes exit in a predictable manner.\n\nfunction isPnpmOwnedCodexInstall(nodeModulesDir) {\n  if (!existsSync(path.join(nodeModulesDir, ".modules.yaml"))) {\n    return false;\n  }\n\n  try {\n    return (\n      realpathSync(path.join(nodeModulesDir, "@openai", "codex")) ===\n      codexPackageRoot\n    );\n  } catch {\n    return false;\n  }\n}\n\nfunction isVitePlusOwnedCodexInstall(packagesDir) {\n  if (path.basename(packagesDir) !== "packages") {\n    return false;\n  }\n\n  try {\n    const metadata = JSON.parse(\n      readFileSync(path.join(packagesDir, "@openai", "codex.json"), "utf8"),\n    );\n    if (metadata.name !== "@openai/codex") {\n      return false;\n    }\n\n    // Vite+ records the active global installation in packages/@openai/codex.json.\n    // Older installs have no ID or append a #-prefixed ID to the package name;\n    // newer installs put the ID in a subdirectory of the package prefix.\n    const installId = metadata.installId || "";\n    const installDir = installId.startsWith("#")\n      ? path.join(packagesDir, `@openai/codex${installId}`)\n      : path.join(packagesDir, "@openai/codex", installId);\n    for (const nodeModulesDir of [\n      path.join(installDir, "lib", "node_modules"),\n      path.join(installDir, "node_modules"),\n    ]) {\n      const packageRoot = path.join(nodeModulesDir, "@openai", "codex");\n      if (\n        existsSync(packageRoot) &&\n        realpathSync(packageRoot) === codexPackageRoot\n      ) {\n        return true;\n      }\n    }\n  } catch {\n    // Missing or unreadable ownership metadata must not prevent Codex starting.\n  }\n  return false;\n}\n\n/**\n * Use heuristics to detect the package manager that was used to install Codex\n * in order to give the user a hint about how to update it.\n */\nfunction detectPackageManager() {\n  // Package-manager ownership metadata can be several parents above the package.\n  // Search ancestors of both the canonical package root and lexical entrypoint\n  // because the package manager may link either path.\n  const entrypointDir = path.dirname(path.resolve(process.argv[1]));\n  for (const startDir of new Set([codexPackageRoot, entrypointDir])) {\n    const filesystemRoot = path.parse(startDir).root;\n    for (\n      let currentDir = startDir;\n      currentDir !== filesystemRoot;\n      currentDir = path.dirname(currentDir)\n    ) {\n      if (isVitePlusOwnedCodexInstall(currentDir)) {\n        return "vite-plus";\n      }\n      if (isPnpmOwnedCodexInstall(path.join(currentDir, "node_modules"))) {\n        return "pnpm";\n      }\n    }\n\n    if (isPnpmOwnedCodexInstall(path.join(filesystemRoot, "node_modules"))) {\n      return "pnpm";\n    }\n  }\n\n  const userAgent = process.env.npm_config_user_agent || "";\n  if (/\\bbun\\//.test(userAgent)) {\n    return "bun";\n  }\n\n  const execPath = process.env.npm_execpath || "";\n  if (execPath.includes("bun")) {\n    return "bun";\n  }\n\n  if (\n    __dirname.includes(".bun/install/global") ||\n    __dirname.includes(".bun\\\\install\\\\global")\n  ) {\n    return "bun";\n  }\n\n  return userAgent ? "npm" : null;\n}\n\nconst packageManager = detectPackageManager();\nconst packageManagerEnvVar =\n  packageManager === "bun"\n    ? "CODEX_MANAGED_BY_BUN"\n    : packageManager === "pnpm"\n      ? "CODEX_MANAGED_BY_PNPM"\n      : packageManager === "vite-plus"\n        ? "CODEX_MANAGED_BY_VITE_PLUS"\n        : "CODEX_MANAGED_BY_NPM";\nconst env = {\n  ...process.env,\n  CODEX_MANAGED_PACKAGE_ROOT: codexPackageRoot,\n};\ndelete env.CODEX_MANAGED_BY_NPM;\ndelete env.CODEX_MANAGED_BY_BUN;\ndelete env.CODEX_MANAGED_BY_PNPM;\ndelete env.CODEX_MANAGED_BY_VITE_PLUS;\nenv[packageManagerEnvVar] = "1";\n\nconst child = spawn(binaryPath, process.argv.slice(2), {\n  stdio: "inherit",\n  env,\n});\n\nchild.on("error", (err) => {\n  // Typically triggered when the binary is missing or not executable.\n  // Re-throwing here will terminate the parent with a non-zero exit code\n  // while still printing a helpful stack trace.\n  // eslint-disable-next-line no-console\n  console.error(err);\n  process.exit(1);\n});\n\n// Forward common termination signals to the child so that it shuts down\n// gracefully. In the handler we temporarily disable the default behavior of\n// exiting immediately; once the child has been signaled we simply wait for\n// its exit event which will in turn terminate the parent (see below).\nconst forwardSignal = (signal) => {\n  if (child.killed) {\n    return;\n  }\n  try {\n    child.kill(signal);\n  } catch {\n    /* ignore */\n  }\n};\n\n["SIGINT", "SIGTERM", "SIGHUP"].forEach((sig) => {\n  process.on(sig, () => forwardSignal(sig));\n});\n\n// When the child exits, mirror its termination reason in the parent so that\n// shell scripts and other tooling observe the correct exit status.\n// Wrap the lifetime of the child process in a Promise so that we can await\n// its termination in a structured way. The Promise resolves with an object\n// describing how the child exited: either via exit code or due to a signal.\nconst childResult = await new Promise((resolve) => {\n  child.on("exit", (code, signal) => {\n    if (signal) {\n      resolve({ type: "signal", signal });\n    } else {\n      resolve({ type: "code", exitCode: code ?? 1 });\n    }\n  });\n});\n\nif (childResult.type === "signal") {\n  // Re-emit the same signal so that the parent terminates with the expected\n  // semantics (this also sets the correct exit code of 128 + n).\n  process.kill(process.pid, childResult.signal);\n} else {\n  process.exit(childResult.exitCode);\n}\n';
async function codex() {
  const home = await root(),
    modules = join(home, "node_modules"),
    pkg = join(modules, "@openai/codex");
  const platformPackage = join(pkg, "node_modules/@openai/codex-linux-x64"),
    binary = join(
      platformPackage,
      "vendor/x86_64-unknown-linux-musl/bin/codex",
    );
  await put(
    join(pkg, "package.json"),
    JSON.stringify({
      name: "@openai/codex",
      version: "0.159.0-alpha.7",
      type: "module",
      bin: { codex: "bin/codex.js" },
      optionalDependencies: {
        "@openai/codex-linux-x64":
          "npm:@openai/codex@0.159.0-alpha.7-linux-x64",
      },
    }),
  );
  await put(
    join(platformPackage, "package.json"),
    JSON.stringify({
      name: "@openai/codex",
      version: "0.159.0-alpha.7-linux-x64",
      os: ["linux"],
      cpu: ["x64"],
    }),
  );
  const entry = join(pkg, "bin/codex.js"),
    command = join(home, "codex");
  await put(entry, codexLauncher);
  await symlink(entry, command);
  await native(binary);
  return { home, modules, pkg, platformPackage, binary, entry, command };
}

// Only the trusted parent runtime identity is simulated. Candidate verification
// runs the real installed Node/true binaries in the production confinement profile.
async function electronRuntime(
  executable: string,
  path: string,
  run: () => Promise<void>,
) {
  const execPath = process.execPath,
    electron = Object.getOwnPropertyDescriptor(process.versions, "electron"),
    oldPath = process.env.PATH;
  Object.defineProperty(process.versions, "electron", {
    configurable: true,
    value: "synthetic-electron",
  });
  process.execPath = executable;
  process.env.PATH = path;
  try {
    await run();
  } finally {
    process.execPath = execPath;
    if (electron) Object.defineProperty(process.versions, "electron", electron);
    else Reflect.deleteProperty(process.versions, "electron");
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  }
}

describe("known installed host launchers", () => {
  it("canonicalizes a selected native executable without enabling a shell", async () => {
    const home = await root(),
      file = join(home, "native"),
      alias = join(home, "alias");
    await native(file);
    await symlink(file, alias);
    expect(await resolveHostCommandTarget("antigravity", alias)).toEqual({
      executable: file,
      args: [],
    });
  });
  it("rejects extensionless shell, arbitrary JS, and a missing executable", async () => {
    const home = await root();
    for (const [name, source] of [
      ["pi", "#!/bin/sh\nexec node arbitrary.js\n"],
      ["codex", "#!/usr/bin/env node\nprocess.exit(0)\n"],
      ["native", "not a binary"],
    ] as const) {
      const path = join(home, name);
      await put(path, source);
      await expect(resolveHostCommandTarget("pi-cli", path)).rejects.toThrow(
        "host_version_unsupported",
      );
    }
    await expect(
      resolveHostCommandTarget("pi-cli", join(home, "missing")),
    ).rejects.toThrow("host_version_unsupported");
  });
  it("normalizes Pi npm symlinks to pinned Node and a bounded runtime closure", async () => {
    const f = await pi();
    await put(join(f.home, ".private"), "unrelated private bytes");
    await put(join(f.modules, "unrelated/index.js"), "unrelated package");
    const target = await resolveHostCommandTarget("pi-cli", f.command);
    expect(target.executable).toBe(await realpath(process.execPath));
    expect(target.args).toEqual([join(f.pkg, "dist/bundle/cli-runtime.js")]);
    expect(target.runtimeReadPaths).toEqual(
      expect.arrayContaining([
        f.entry,
        join(f.pkg, "package.json"),
        join(f.pkg, "dist/bundle/chunks/runtime.js"),
        join(f.modules, "@earendil-works/chord/dist/context/index.js"),
        join(f.modules, "@silvia-odwyer/photon-node/photon_rs_bg.wasm"),
        join(f.modules, "esbuild/lib/main.js"),
      ]),
    );
    expect(
      target.runtimeReadPaths?.some(
        (p) => p.includes("unrelated") || p.includes(".private"),
      ),
    ).toBe(false);
    for (const file of target.runtimeReadPaths ?? [])
      expect((await lstat(file)).isFile()).toBe(true);
    expect(await resolveHostCommandTarget("pi-cli", f.entry)).toEqual(target);
  });
  it("selects and confines a real PATH Node instead of Electron for the Pi launcher", async () => {
    const f = await pi(),
      node = await realpath(process.execPath),
      electron = join(f.home, "sestina-electron"),
      bin = join(f.home, "node-bin"),
      witness = join(f.home, "preload-witness");
    await native(electron);
    await mkdir(bin);
    await symlink(node, join(bin, "node"));
    const preload = join(f.home, "ambient-preload.cjs");
    await put(
      preload,
      `require("node:fs").writeFileSync(${JSON.stringify(witness)}, "unexpected")`,
    );
    const oldOptions = process.env.NODE_OPTIONS;
    process.env.NODE_OPTIONS = `--require=${preload}`;
    try {
      await electronRuntime(electron, `.:${bin}`, async () => {
        const target = await resolveHostCommandTarget("pi-cli", f.command);
        expect(target.executable).toBe(node);
        expect(target.executable).not.toBe(process.execPath);
        expect(target.args).toEqual([
          join(f.pkg, "dist/bundle/cli-runtime.js"),
        ]);
        expect(isolatedHostEnvironment(f.home)).not.toHaveProperty(
          "ELECTRON_RUN_AS_NODE",
        );
      });
      await expect(lstat(witness)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      if (oldOptions === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = oldOptions;
    }
  });
  it("fails closed in Electron when PATH has no independent Node interpreter", async () => {
    const f = await pi(),
      electron = join(f.home, "sestina-electron");
    await native(electron);
    await symlink(electron, join(f.home, "node"));
    for (const path of ["", ".", f.home]) {
      await electronRuntime(electron, path, async () => {
        await expect(
          resolveHostCommandTarget("pi-cli", f.command),
        ).rejects.toThrow("host_version_unsupported");
      });
    }
  });
  it("enforces the Pi Node version floor instead of accepting any embedded Node version", async () => {
    const f = await pi(),
      descriptor = Object.getOwnPropertyDescriptor(process.versions, "node");
    if (!descriptor) throw Error("missing trusted runtime version");
    try {
      for (const version of ["20.19.0", "22.18.0", "24", "24.0.0-pre"]) {
        Object.defineProperty(process.versions, "node", {
          ...descriptor,
          value: version,
        });
        await expect(
          resolveHostCommandTarget("pi-cli", f.command),
        ).rejects.toThrow("host_version_unsupported");
      }
      for (const version of ["22.19.0", "24.0.0"]) {
        Object.defineProperty(process.versions, "node", {
          ...descriptor,
          value: version,
        });
        expect(
          (await resolveHostCommandTarget("pi-cli", f.command)).executable,
        ).toBe(await realpath(process.execPath));
      }
    } finally {
      Object.defineProperty(process.versions, "node", descriptor);
    }
  });
  it("rejects a native non-Node PATH candidate without a shell fallback", async () => {
    const f = await pi(),
      electron = join(f.home, "sestina-electron");
    await native(electron);
    await symlink(await realpath("/usr/bin/true"), join(f.home, "node"));
    await electronRuntime(electron, f.home, async () => {
      await expect(
        resolveHostCommandTarget("pi-cli", f.command),
      ).rejects.toThrow("host_version_unsupported");
    });
  });
  it("binds the entire resolved closure to the production installation identity", async () => {
    const f = await pi();
    await Promise.all(
      Array.from({ length: 32 }, (_, n) =>
        put(
          join(f.pkg, `dist/bundle/chunks/module-${n}.js`),
          "// synthetic bundle chunk\n",
        ),
      ),
    );
    const target = await resolveHostCommandTarget("pi-cli", f.command);
    expect(target.runtimeReadPaths?.length).toBeGreaterThan(32);
    const installation = {
      product: "pi-cli" as const,
      version: "0.99.1",
      ...target,
    };
    const before = await installationIdentity(installation);
    await put(
      join(f.modules, "jiti/dist/jiti.cjs"),
      "// changed synthetic dependency\n",
    );
    const after = await installationIdentity(installation);
    expect(after.executableDigest).toBe(before.executableDigest);
    expect(after.configDigest).not.toBe(before.configDigest);
  });
  it("rejects a resolved asset replaced by a symlink before identity capture", async () => {
    const f = await pi(),
      target = await resolveHostCommandTarget("pi-cli", f.command);
    const asset = join(f.modules, "jiti/dist/jiti.cjs"),
      privateFile = join(f.home, "private.txt");
    await put(privateFile, "synthetic private bytes");
    await rm(asset);
    await symlink(privateFile, asset);
    await expect(
      installationIdentity({ product: "pi-cli", version: "0.99.1", ...target }),
    ).rejects.toThrow("host_runtime_paths_rejected");
  });
  it("rejects wrong product, package identity, version, and redirected bin", async () => {
    const f = await pi();
    await expect(
      resolveHostCommandTarget("codex-cli", f.command),
    ).rejects.toThrow("host_version_unsupported");
    const meta: Record<string, unknown> = JSON.parse(
      await readFile(join(f.pkg, "package.json"), "utf8"),
    ) as Record<string, unknown>;
    for (const changed of [
      { name: "impostor" },
      { version: "0.99.2" },
      { bin: { pi: "../../outside.js" } },
    ]) {
      await put(
        join(f.pkg, "package.json"),
        JSON.stringify({ ...meta, ...changed }),
      );
      await expect(
        resolveHostCommandTarget("pi-cli", f.command),
      ).rejects.toThrow("host_version_unsupported");
    }
  });
  it("rejects unknown Pi launcher bytes and missing runtime target", async () => {
    const f = await pi();
    await put(f.entry, piLauncher + "process.exit(0);\n");
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_version_unsupported",
    );
    await put(f.entry, piLauncher);
    await rm(join(f.pkg, "dist/bundle/cli-runtime.js"));
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_version_unsupported",
    );
  });
  it("rejects dependency identity substitutions and symlink escapes", async () => {
    const f = await pi(),
      manifest = join(f.modules, "jiti/package.json");
    await put(manifest, JSON.stringify({ name: "other", version: "2.7.0" }));
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_version_unsupported",
    );
    await put(manifest, JSON.stringify({ name: "jiti", version: "2.7.0" }));
    const outside = join(f.home, "private.js"),
      inside = join(f.pkg, "dist/bundle/chunks/escape.js");
    await put(outside, "synthetic private bytes");
    await symlink(outside, inside);
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_runtime_paths_rejected",
    );
  });
  it("rejects directory symlink escapes and direct noncanonical entry paths", async () => {
    const f = await pi(),
      bundle = join(f.pkg, "dist/bundle"),
      outside = join(f.home, "outside");
    await mkdir(outside);
    await symlink(outside, join(bundle, "escape"));
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_runtime_paths_rejected",
    );
    await rm(join(bundle, "escape"));
    await expect(
      resolveHostCommandTarget(
        "pi-cli",
        join(bundle, "..", "bundle", "cli.js") + "/../cli.js",
      ),
    ).rejects.toThrow("host_runtime_paths_rejected");
  });
  it("bounds closure bytes before attempting to read a large asset", async () => {
    const f = await pi(),
      path = join(f.pkg, "dist/bundle/chunks/large.js");
    await put(path, "");
    await truncate(path, 536_870_913);
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_runtime_assets_too_large",
    );
  });
  it("rejects linked dependencies outside the verified concrete npm layout", async () => {
    const f = await pi(),
      outside = join(f.home, "unrelated-jiti"),
      dependency = join(f.modules, "jiti");
    await put(
      join(outside, "package.json"),
      JSON.stringify({ name: "jiti", version: "2.7.0" }),
    );
    await rm(dependency, { recursive: true });
    await symlink(outside, dependency);
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_runtime_paths_rejected",
    );
  });
  it("rejects missing required dependencies and unverified dependency additions", async () => {
    const f = await pi(),
      manifest = join(f.modules, "@earendil-works/chord/package.json");
    await put(
      manifest,
      JSON.stringify({
        name: "@earendil-works/chord",
        version: "0.99.1",
        dependencies: { esbuild: "0.28.2", unrelated: "1.0.0" },
      }),
    );
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_version_unsupported",
    );
    await put(
      manifest,
      JSON.stringify({
        name: "@earendil-works/chord",
        version: "0.99.1",
        dependencies: { esbuild: "0.28.2" },
      }),
    );
    await rm(join(f.modules, "esbuild"), { recursive: true });
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_version_unsupported",
    );
  });
  it("bounds closure file count and traversal depth", async () => {
    const f = await pi(),
      dir = join(f.pkg, "dist/bundle/chunks");
    await Promise.all(
      Array.from({ length: 8192 }, (_, n) =>
        put(join(dir, `asset-${n}.js`), ""),
      ),
    );
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_runtime_assets_too_large",
    );
    await rm(dir, { recursive: true });
    await put(join(dir, ...Array<string>(33).fill("nested"), "asset.js"), "");
    await expect(resolveHostCommandTarget("pi-cli", f.command)).rejects.toThrow(
      "host_runtime_assets_too_large",
    );
  });
  it("bypasses the verified Codex npm wrapper to its selected native platform package", async () => {
    const f = await codex();
    const target = await resolveHostCommandTarget("codex-cli", f.command);
    expect(target.executable).toBe(f.binary);
    expect(target.args).toEqual([]);
    expect(target.runtimeReadPaths).toEqual(
      expect.arrayContaining([
        f.entry,
        join(f.pkg, "package.json"),
        join(f.platformPackage, "package.json"),
      ]),
    );
  });
  it("supports the exact Codex vendor fallback layout without starting the wrapper", async () => {
    const f = await codex();
    await rm(f.platformPackage, { recursive: true });
    const binary = join(f.pkg, "vendor/x86_64-unknown-linux-musl/bin/codex");
    await native(binary);
    expect(
      (await resolveHostCommandTarget("codex-cli", f.command)).executable,
    ).toBe(binary);
  });
  it("rejects a selected Codex vendor binary symlink outside its package", async () => {
    const f = await codex(),
      outside = join(f.home, "different-native");
    await native(outside);
    await rm(f.binary);
    await symlink(outside, f.binary);
    await expect(
      resolveHostCommandTarget("codex-cli", f.command),
    ).rejects.toThrow("host_runtime_paths_rejected");
  });
  it("rejects Codex missing targets, wrong optional package, nonnative target and modified launcher", async () => {
    const f = await codex();
    await rm(f.binary);
    await expect(
      resolveHostCommandTarget("codex-cli", f.command),
    ).rejects.toThrow("host_version_unsupported");
    await native(f.binary);
    await put(
      join(f.platformPackage, "package.json"),
      JSON.stringify({
        name: "@openai/codex-linux-x64",
        version: "0.159.0-alpha.7-linux-x64",
        os: ["linux"],
        cpu: ["x64"],
      }),
    );
    await expect(
      resolveHostCommandTarget("codex-cli", f.command),
    ).rejects.toThrow("host_version_unsupported");
    await put(
      join(f.platformPackage, "package.json"),
      JSON.stringify({
        name: "@openai/codex",
        version: "0.159.0-alpha.7-linux-x64",
        os: ["linux"],
        cpu: ["x64"],
      }),
    );
    await put(f.binary, "#!/bin/sh\ntrue\n");
    await expect(
      resolveHostCommandTarget("codex-cli", f.command),
    ).rejects.toThrow("host_version_unsupported");
    await native(f.binary);
    await put(f.entry, codexLauncher + "\n// modified\n");
    await expect(
      resolveHostCommandTarget("codex-cli", f.command),
    ).rejects.toThrow("host_version_unsupported");
  });
});
