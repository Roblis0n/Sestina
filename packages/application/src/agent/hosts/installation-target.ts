import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstat,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  basename,
  dirname,
  delimiter,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { agentFail } from "@sestina/core";
import type { HostProduct } from "./protocol.js";
import { captureWindowsHost } from "./windows-isolation.js";
import {
  hostExecutionIsolationIdentity,
  hostRuntimeAssetsIdentity,
  prepareHostExecutionCommand,
} from "./execution-isolation.js";

export interface HostCommandTarget {
  executable: string;
  args: string[];
  /** Exact files for the existing digest/snapshot boundary, never live directories. */
  runtimeReadPaths?: string[];
}

// Verified against the exact public npm archives, not an executable name heuristic.
// https://registry.npmjs.org/@earendil-works/pi-coding-agent/0.99.1
// https://registry.npmjs.org/@openai/codex/0.159.0-alpha.7
const PI = {
  name: "@earendil-works/pi-coding-agent",
  version: "0.99.1",
  bin: "dist/bundle/cli.js",
  launcher: "e79626f2dd6f94aa45d30f3fa63cd84319a6eefcd150b353cfaf274366926774",
};
const CODEX = {
  name: "@openai/codex",
  version: "0.159.0-alpha.7",
  bin: "bin/codex.js",
  launcher: "61b0194f3bb6534439c8d26a3ed57d0805f84b884588b761795323eeb92fcf70",
};
const MAX_FILES = 8190;
const MAX_BYTES = 402_653_184;
const MAX_DEPTH = 32;
type Metadata = Record<string, unknown>;
function object(value: unknown): Metadata {
  if (!value || typeof value !== "object" || Array.isArray(value))
    agentFail("host_version_unsupported");
  return value as Metadata;
}
function contained(root: string, path: string) {
  const value = relative(root, path);
  return value !== ".." && !value.startsWith(`..${sep}`) && !isAbsolute(value);
}
function checkedInput(path: string) {
  if (
    !path ||
    path.length > 4096 ||
    path.includes("\0") ||
    path.split(/[\\/]/).includes("..")
  )
    agentFail("host_runtime_paths_rejected");
  return resolve(path);
}
async function exists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return false;
    throw error;
  }
}
async function regular(path: string) {
  const stat = await lstat(path);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    (await realpath(path)) !== path
  )
    agentFail("host_runtime_paths_rejected");
  return stat;
}
async function metadata(
  root: string,
  name: string,
  version: string | readonly string[],
): Promise<Metadata> {
  const path = join(root, "package.json"),
    stat = await regular(path);
  if (stat.size > 65_536) agentFail("host_runtime_assets_too_large");
  const value = object(JSON.parse(await readFile(path, "utf8")) as unknown);
  if (value.name !== name || typeof value.version !== "string" || (typeof version === "string" ? value.version !== version : !version.includes(value.version)))
    agentFail("host_version_unsupported");
  return value;
}
async function native(path: string) {
  const stat = await regular(path);
  if (stat.size < 20 || (process.platform !== "win32" && !(stat.mode & 0o111)))
    return false;
  const handle = await open(path, "r"),
    header = Buffer.alloc(64);
  try {
    await handle.read(header, 0, header.length, 0);
  } finally {
    await handle.close();
  }
  if (process.platform === "linux") {
    return (
      header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) &&
      header[4] === 2 &&
      header[5] === 1 &&
      header[6] === 1 &&
      [2, 3].includes(header.readUInt16LE(16)) &&
      header.readUInt16LE(18) ===
        (process.arch === "x64" ? 62 : process.arch === "arm64" ? 183 : -1)
    );
  }
  if (process.platform === "darwin")
    return [0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(
      header.readUInt32BE(0),
    );
  return (
    process.platform === "win32" && header[0] === 0x4d && header[1] === 0x5a
  );
}

// Pi 0.99.1 requires Node >=22.19.0. Electron embeds Node but is not a Node
// command-line interpreter; never depend on ELECTRON_RUN_AS_NODE or its fuse.
function supportedNode(version: unknown): boolean {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version))
    return false;
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return major > 22 || (major === 22 && minor >= 19);
}
async function verifyNodeInterpreter(executable: string): Promise<boolean> {
  const root = await mkdtemp(join(tmpdir(), "sestina-node-probe-"));
  try {
    const installation = {
        product: "pi-cli" as const,
        executable,
        args: [],
        version: null,
      },
      isolation = await hostExecutionIsolationIdentity();
    if (isolation.kind === "windows_lpac_brokered_v1") {
      const value = JSON.parse(await captureWindowsHost(installation, ["-p", "JSON.stringify({name:process.release.name,node:process.versions.node,electron:process.versions.electron??null})"], root)) as Record<string, unknown>;
      return value.name === "node" && value.electron === null && supportedNode(value.node);
    }
    if (isolation.kind !== "linux_brokered_v1") return false;
    // No ambient preload, Electron, proxy, credential or user config variables.
    const env = {
      PATH: "/usr/bin:/bin",
      HOME: "/work",
      LANG: "C.UTF-8",
      TMPDIR: "/work",
      TMP: "/work",
      TEMP: "/work",
    };
    const command = await prepareHostExecutionCommand({
      installation,
      args: [
        "-p",
        "JSON.stringify({name:process.release.name,node:process.versions.node,electron:process.versions.electron??null})",
      ],
      root,
      env,
      runtimeReadPaths: [],
      runtimeAssetsDigest: await hostRuntimeAssetsIdentity(installation, []),
      proxy: false,
      runtimeDigest: isolation.runtimeDigest,
      timeoutMs: 3000,
    });
    const result = await new Promise<string>((resolve) => {
      const child = spawn(command.executable, command.args, {
        cwd: root,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "",
        failed = false;
      const timer = setTimeout(() => {
        failed = true;
        child.kill("SIGKILL");
      }, 5000);
      child.stdout.on("data", (data: Buffer) => {
        if (Buffer.byteLength(output) + data.length > 4096) {
          failed = true;
          child.kill("SIGKILL");
        } else output += data.toString("utf8");
      });
      child.stderr.resume();
      child.once("error", () => {
        failed = true;
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        resolve(failed || code !== 0 ? "" : output);
      });
    });
    if (!result) return false;
    const identity: unknown = JSON.parse(result);
    return (
      !!identity &&
      typeof identity === "object" &&
      !Array.isArray(identity) &&
      "name" in identity &&
      identity.name === "node" &&
      "electron" in identity &&
      identity.electron === null &&
      "node" in identity &&
      supportedNode(identity.node)
    );
  } catch {
    return false;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
async function nodeInterpreter(): Promise<string> {
  const current = await realpath(process.execPath);
  if (!process.versions.electron) {
    if (
      process.release.name === "node" &&
      supportedNode(process.versions.node) &&
      (await native(current))
    )
      return current;
    agentFail("host_version_unsupported");
  }
  // Absolute PATH entries only; no shell, cwd fallback, registry, HOME traversal,
  // install or download. At most 32 directories and four distinct native probes.
  const path = process.env.PATH ?? "";
  if (path.length > 32768) agentFail("host_version_unsupported");
  const candidates = new Set<string>();
  for (const directory of path.split(delimiter).slice(0, 32)) {
    if (
      !isAbsolute(directory) ||
      directory.length > 4096 ||
      directory.includes("\0") ||
      directory.split(/[\\/]/).includes("..")
    )
      continue;
    let candidate: string;
    try {
      candidate = await realpath(
        join(directory, process.platform === "win32" ? "node.exe" : "node"),
      );
    } catch {
      continue;
    }
    if (candidate === current || candidates.has(candidate)) continue;
    candidates.add(candidate);
    if (candidates.size > 4) break;
    if ((await native(candidate)) && (await verifyNodeInterpreter(candidate)))
      return candidate;
  }
  agentFail("host_version_unsupported");
}

/** Read-only recipe traversal. Unrelated packages, HOME, and package scripts are never selected. */
class Assets {
  readonly files = new Set<string>();
  private bytes = 0;
  private visited = 0;
  async file(path: string) {
    if (this.files.has(path)) return;
    const stat = await regular(path);
    if (this.files.size >= MAX_FILES || (this.bytes += stat.size) > MAX_BYTES)
      agentFail("host_runtime_assets_too_large");
    this.files.add(path);
  }
  async tree(
    root: string,
    path: string,
    extensions: RegExp,
    depth = 0,
  ): Promise<void> {
    if (depth > MAX_DEPTH || ++this.visited > MAX_FILES * 2)
      agentFail("host_runtime_assets_too_large");
    const stat = await lstat(path);
    if (
      !contained(root, path) ||
      stat.isSymbolicLink() ||
      (await realpath(path)) !== path
    )
      agentFail("host_runtime_paths_rejected");
    if (stat.isFile()) {
      if (extensions.test(path)) await this.file(path);
      return;
    }
    if (!stat.isDirectory()) agentFail("host_runtime_paths_rejected");
    const names = (await readdir(path)).sort();
    if (names.length > MAX_FILES) agentFail("host_runtime_assets_too_large");
    for (const name of names) {
      // Hidden state and nested package-manager trees are outside these asset recipes.
      if (name.startsWith(".") || name === "node_modules")
        agentFail("host_runtime_paths_rejected");
      await this.tree(root, join(path, name), extensions, depth + 1);
    }
  }
  async optionalTree(root: string, path: string, extensions: RegExp) {
    if (await exists(path)) await this.tree(root, path, extensions);
  }
}

/** Only package-local and owning node_modules resolution; never Node's global/HOME search. */
async function dependency(
  from: string,
  name: string,
): Promise<string | undefined> {
  if (!/^(?:@[a-z0-9-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(name))
    agentFail("host_runtime_paths_rejected");
  const marker = `${sep}node_modules${sep}`,
    index = from.lastIndexOf(marker);
  if (index < 0) agentFail("host_version_unsupported");
  const scope = from.slice(0, index + marker.length - 1);
  for (const candidate of [
    join(from, "node_modules", name),
    join(scope, name),
  ]) {
    if (!(await exists(candidate))) continue;
    // npm's concrete package tree is supported. Arbitrary linked workspaces and
    // pnpm store links require a separately verified layout recipe; fail closed.
    const actual = await realpath(candidate);
    if (actual !== candidate || !contained(scope, actual))
      agentFail("host_runtime_paths_rejected");
    return actual;
  }
  return undefined;
}
function onlyDependencies(meta: Metadata, expected: Record<string, string>) {
  const actual =
    meta.dependencies === undefined ? {} : object(meta.dependencies);
  if (
    Object.keys(actual).length !== Object.keys(expected).length ||
    Object.entries(expected).some(([name, version]) => actual[name] !== version)
  )
    agentFail("host_version_unsupported");
}
async function piTarget(
  entry: string,
  root: string,
  meta: Metadata,
): Promise<HostCommandTarget> {
  const deps = object(meta.dependencies);
  if (
    (meta.version === "1.12.0"
      ? deps["@earendil-works/chord"] !== undefined ||
        deps["cross-spawn"] !== "7.1.2" || deps["brace-expansion"] !== "5.0.12" ||
        deps.undici !== "8.12.4" || deps.minimatch !== "11.0.13" || deps.semver !== "7.8.6"
      : deps["@earendil-works/chord"] !== "^0.99.1") ||
    deps["@silvia-odwyer/photon-node"] !== "0.3.4" ||
    deps.jiti !== "2.7.0"
  )
    agentFail("host_version_unsupported");
  const assets = new Assets(),
    runtime = join(root, "dist/bundle/cli-runtime.js");
  await assets.file(join(root, "package.json"));
  await assets.file(entry);
  await assets.file(runtime);
  await assets.tree(root, join(root, "dist/bundle"), /[.]js$/);
  for (const [path, extension] of [
    ["dist/modes/interactive/theme", /[.]json$/],
    ["dist/modes/interactive/assets", /[.]png$/],
    ["dist/core/export-html", /[.](?:html|css|js)$/],
  ] as const)
    await assets.optionalTree(root, join(root, path), extension);
  // These are the external packages of the pinned bundles. All other
  // Pi dependencies are already bundled; traversing the entire npm tree would
  // expose unrelated packages and installation state unnecessarily.
  const recipes: {
    name: string;
    version: string;
    trees: string[];
    files: string[];
    dependencies: Record<string, string>;
  }[] = [
    {
      name: "@earendil-works/chord",
      version: "0.99.1",
      trees: ["dist"],
      files: [],
      dependencies: { esbuild: "0.28.2" },
    },
    {
      name: "@silvia-odwyer/photon-node",
      version: "0.3.4",
      trees: [],
      files: ["photon_rs.js", "photon_rs_bg.wasm"],
      dependencies: {},
    },
    {
      name: "jiti",
      version: "2.7.0",
      trees: ["lib", "dist"],
      files: [],
      dependencies: {},
    },
  ];
  for (const recipe of recipes) {
    // Only the earlier Pi bundle uses Chord and its esbuild accelerator.
    if (recipe.name === "@earendil-works/chord" && meta.version === "1.12.0") continue;
    const pkg = await dependency(root, recipe.name);
    if (!pkg) agentFail("host_version_unsupported");
    const value = await metadata(pkg, recipe.name, recipe.version);
    onlyDependencies(value, recipe.dependencies);
    await assets.file(join(pkg, "package.json"));
    for (const file of recipe.files) await assets.file(join(pkg, file));
    for (const tree of recipe.trees)
      await assets.tree(pkg, join(pkg, tree), /[.][cm]?js$/);
    if (
      recipe.name === "@silvia-odwyer/photon-node" &&
      (await exists(join(pkg, "photon_rs_bg.js")))
    )
      await assets.file(join(pkg, "photon_rs_bg.js"));
    if (recipe.name === "@earendil-works/chord") {
      const esbuild = await dependency(pkg, "esbuild");
      if (!esbuild) agentFail("host_version_unsupported");
      const buildMeta = await metadata(esbuild, "esbuild", "0.28.2");
      onlyDependencies(buildMeta, {});
      await assets.file(join(esbuild, "package.json"));
      await assets.file(join(esbuild, "lib/main.js"));
      // The native accelerator is optional and is never executed by this resolver.
      // Host subprocess creation remains prohibited by the execution boundary.
      const platformName = `@esbuild/${process.platform}-${process.arch}`;
      const optional =
        buildMeta.optionalDependencies === undefined
          ? {}
          : object(buildMeta.optionalDependencies);
      if (optional[platformName] !== undefined) {
        if (optional[platformName] !== "0.28.2")
          agentFail("host_version_unsupported");
        const platformRoot = await dependency(esbuild, platformName);
        if (platformRoot) {
          await metadata(platformRoot, platformName, "0.28.2");
          await assets.file(join(platformRoot, "package.json"));
          await assets.file(
            join(
              platformRoot,
              process.platform === "win32" ? "esbuild.exe" : "bin/esbuild",
            ),
          );
        }
      }
    }
  }
  const localNode = join(root, "../../..", "node.exe");
  const executable = process.platform === "win32" && await exists(localNode)
    ? (await verifyNodeInterpreter(localNode) ? localNode : agentFail("host_version_unsupported"))
    : await nodeInterpreter();
  return {
    executable,
    args: [runtime],
    runtimeReadPaths: [...assets.files].sort(),
  };
}
async function codexTarget(
  entry: string,
  root: string,
  meta: Metadata,
): Promise<HostCommandTarget> {
  const triples: Record<string, string> = {
    "linux/x64": "x86_64-unknown-linux-musl",
    "linux/arm64": "aarch64-unknown-linux-musl",
    "darwin/x64": "x86_64-apple-darwin",
    "darwin/arm64": "aarch64-apple-darwin",
    "win32/x64": "x86_64-pc-windows-msvc",
    "win32/arm64": "aarch64-pc-windows-msvc",
  };
  const triple = triples[`${process.platform}/${process.arch}`];
  if (!triple) agentFail("host_version_unsupported");
  const name = `@openai/codex-${process.platform}-${process.arch}`,
    version = `${CODEX.version}-${process.platform}-${process.arch}`;
  if (
    object(meta.optionalDependencies)[name] !== `npm:@openai/codex@${version}`
  )
    agentFail("host_version_unsupported");
  const assets = new Assets();
  await assets.file(entry);
  await assets.file(join(root, "package.json"));
  const platformRoot = await dependency(root, name);
  let vendorRoot = root;
  if (platformRoot) {
    const platformMeta = await metadata(platformRoot, CODEX.name, version);
    if (
      !Array.isArray(platformMeta.os) ||
      !platformMeta.os.includes(process.platform) ||
      !Array.isArray(platformMeta.cpu) ||
      !platformMeta.cpu.includes(process.arch)
    )
      agentFail("host_version_unsupported");
    await assets.file(join(platformRoot, "package.json"));
    vendorRoot = platformRoot;
  }
  const executable = join(
    vendorRoot,
    "vendor",
    triple,
    "bin",
    process.platform === "win32" ? "codex.exe" : "codex",
  );
  if (!(await native(executable))) agentFail("host_version_unsupported");
  return { executable, args: [], runtimeReadPaths: [...assets.files].sort() };
}

/** Never launches a wrapper or install script. External Node identity probes are confined. */
export async function resolveHostCommandTarget(
  product: HostProduct,
  path: string,
): Promise<HostCommandTarget> {
  try {
    const entry = await realpath(checkedInput(path));
    if (await native(entry)) return { executable: entry, args: [] };
    const recipe =
      product === "pi-cli" ? PI : product === "codex-cli" ? CODEX : undefined;
    if (!recipe || !entry.endsWith(`${sep}${recipe.bin.split("/").join(sep)}`))
      agentFail("host_version_unsupported");
    const root = entry.slice(0, -(recipe.bin.length + 1));
    if (
      basename(dirname(dirname(root))) !== "node_modules" ||
      !root.endsWith(`${sep}${recipe.name.split("/").join(sep)}`)
    )
      agentFail("host_version_unsupported");
    const meta = await metadata(root, recipe.name, recipe === PI ? [PI.version, "1.12.0"] : recipe.version);
    const bin = object(meta.bin);
    if (
      meta.type !== "module" ||
      bin[product === "pi-cli" ? "pi" : "codex"] !== recipe.bin
    )
      agentFail("host_version_unsupported");
    const stat = await regular(entry);
    if (
      stat.size > 16_384 ||
      createHash("sha256")
        .update(await readFile(entry))
        .digest("hex") !== recipe.launcher
    )
      agentFail("host_version_unsupported");
    return product === "pi-cli"
      ? await piTarget(entry, root, meta)
      : await codexTarget(entry, root, meta);
  } catch (error) {
    if (
      error instanceof Error &&
      /^(?:host_runtime_paths_rejected|host_runtime_assets_too_large|host_version_unsupported)$/.test(
        error.message,
      )
    )
      throw error;
    agentFail("host_version_unsupported");
  }
}
