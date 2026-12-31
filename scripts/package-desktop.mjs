import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  writeFile,
  cp,
  rename,
} from "node:fs/promises";
import { join, resolve, relative } from "node:path";
import { parseArgs } from "node:util";
import { createDeterministicTarGzip } from "./lib/archive.mjs";
import { desktopDistribution, installedWindowsElectronDist, projectSchemaCeiling } from "./lib/desktop-distribution.mjs";
import { verifyDesktopEnvelope } from "./lib/desktop-signing.mjs";
import { windowsPiExtraResources } from "./lib/windows-pi-resources.mjs";

const root = resolve(import.meta.dirname, "..");
// This local recipe never consumes a signing account inherited from the shell.
for (const key of Object.keys(process.env))
  if (/^(?:(?:WIN_)?CSC_|APPLE_|APPSTORE_)/.test(key)) delete process.env[key];
process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
const desktopRequire = createRequire(join(root, "apps/desktop/package.json"));
const { build, Platform, Arch } = desktopRequire("electron-builder");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    output: { type: "string" },
    arch: { type: "string" },
    "core-only": { type: "boolean", default: false },
    "isolated-preview": { type: "boolean", default: false },
    profile: { type: "string", default: "candidate" },
    version: { type: "string", default: "0.3.0" },
    tag: { type: "string" },
    "release-config": { type: "string" },
  },
});
if (positionals.length > 1) throw Error("unexpected_packaging_argument");
const target = positionals[0] ?? process.platform;
const architecture = values.arch ?? (target === process.platform ? process.arch : target === "darwin" ? "arm64" : "x64");
if (!["win32-x64", "darwin-arm64", "linux-x64"].includes(`${target}-${architecture}`)) throw Error("unsupported_desktop_architecture");
if (!["win32", "darwin", "linux"].includes(target))
  throw new Error("unsupported_desktop_target");
const git = (...args) =>
  execFileSync("git", args, { cwd: root, windowsHide: true }).toString().trim();
const sourceCommit = git("rev-parse", "HEAD"),
  sourceTree = git("rev-parse", "HEAD^{tree}");
const releaseConfig = values["release-config"]
  ? JSON.parse(await readFile(resolve(values["release-config"]), "utf8"))
  : undefined;
const distribution = desktopDistribution({
  sourceCommit,
  target,
  profile: values.profile,
  version: values.version,
  tag: values.tag,
  tagCommit: values.tag
    ? git("rev-parse", `refs/tags/${values.tag}^{commit}`)
    : undefined,
  config: releaseConfig,
  isolatedPreview: values["isolated-preview"],
});
if (values.profile === "windows-manual") {
  if (process.platform !== "win32" || process.arch !== "x64" || architecture !== "x64" ||
      git("status", "--porcelain", "--untracked-files=normal"))
    throw Error("windows_manual_requires_clean_native_source");
}
if (values.profile === "release") {
  if (process.platform !== target || process.arch !== architecture)
    throw Error("release_requires_native_target");
  if (git("status", "--porcelain", "--untracked-files=normal"))
    throw Error("release_requires_clean_checkout");
  if (git("rev-parse", "--abbrev-ref", "HEAD") !== "HEAD")
    throw Error("release_requires_detached_tag");
  if (!values["core-only"] && target !== "linux") {
    const signing = releaseConfig.signing;
    const certificate = await readFile(resolve(signing.certificateFile));
    if (
      createHash("sha256").update(certificate).digest("hex") !==
      signing.certificateSha256
    )
      throw Error("release_certificate_hash_mismatch");
    if (!process.env.SESTINA_SIGNING_PASSWORD)
      throw Error("release_signing_password_missing");
    process.env.CSC_LINK = resolve(signing.certificateFile);
    process.env.CSC_KEY_PASSWORD = process.env.SESTINA_SIGNING_PASSWORD;
  }
}
// Reference material and inherited local preferences are outside the build.
const dirty = git(
  "diff",
  "HEAD",
  "--name-only",
  "--",
  "apps",
  "packages",
  "scripts",
  "pnpm-workspace.yaml",
  "package.json",
  "docs/release/THIRD-PARTY-NOTICES.md",
);
if (dirty) throw new Error("desktop_source_not_committed");
if (
  git(
    "ls-files",
    "--others",
    "--exclude-standard",
    "--",
    "apps",
    "packages",
    "scripts",
  )
)
  throw new Error("desktop_untracked_source");
const committedLock = execFileSync(
  "git",
  ["show", `${sourceCommit}:pnpm-lock.yaml`],
  { cwd: root, windowsHide: true },
);
// This retired importer is an inherited local cleanup, outside every desktop dependency.
const runtimeLock = (bytes) =>
  bytes
    .toString()
    .replaceAll("\r\n", "\n")
    .replace(/^  spikes\/mcp-v2:\n[\s\S]*?(?=^packages:)/m, "");
if (
  runtimeLock(committedLock) !==
  runtimeLock(await readFile(join(root, "pnpm-lock.yaml")))
)
  throw new Error("desktop_dependency_lock_changed");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const version = distribution.version;
const output = values.output
  ? resolve(values.output)
  : join(root, "release", "desktop", `${target}-${architecture}`, version);
if (!/^(?:\.tmp|release)[\\/]/.test(relative(root, output)))
  throw Error("desktop_output_outside_artifact_area");
const staging = join(
  root,
  ".tmp",
  "desktop-packaging",
  `${target}-${architecture}`,
  sourceCommit,
  randomUUID(),
);
const app = join(staging, "app");
await mkdir(app, { recursive: true });
await mkdir(output, { recursive: true });
execFileSync(
  process.execPath,
  [join(root, "scripts/build-desktop.mjs"), target, architecture],
  {
    cwd: root,
    windowsHide: true,
    stdio: "inherit",
  },
);
await cp(join(root, "apps/desktop/dist"), join(app, "dist"), {
  recursive: true,
  force: true,
});
const lockBytes = execFileSync(
  "git",
  ["show", `${sourceCommit}:pnpm-lock.yaml`],
  { cwd: root, windowsHide: true },
);
const featureSchemaBytes = execFileSync(
  "git",
  ["show", `${sourceCommit}:packages/storage/src/agent-schema.ts`],
  { cwd: root, windowsHide: true },
);
const maximumProjectSchema = projectSchemaCeiling(featureSchemaBytes.toString("utf8"));
let windowsPiRuntime;
let windowsPiResources = [];
if (target === "win32" && architecture === "x64") {
  const runtimeManifestBytes = await readFile(
    join(app, "dist/windows-pi/runtime-manifest.json"),
  );
  const runtimeManifest = JSON.parse(runtimeManifestBytes.toString("utf8"));
  if (
    runtimeManifest.schemaVersion !== "1.0.0" ||
    runtimeManifest.piVersion !== "1.12.0" ||
    runtimeManifest.nodeVersion !== "24.13.0" ||
    !Array.isArray(runtimeManifest.files) ||
    !runtimeManifest.files.some(
      (file) =>
        file.path ===
        "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
    ) ||
    !runtimeManifest.files.some((file) => file.path === "node.exe")
  )
    throw Error("windows_pi_runtime_manifest_invalid");
  windowsPiResources = windowsPiExtraResources(
    join(app, "dist/windows-pi"),
    runtimeManifest,
  );
  windowsPiRuntime = {
    root: "native/windows-pi",
    manifest: "runtime-manifest.json",
    manifestSha256: sha(runtimeManifestBytes),
    piVersion: runtimeManifest.piVersion,
    nodeVersion: runtimeManifest.nodeVersion,
    nodeSha256: runtimeManifest.nodeSha256,
    dependencyLockSha256: runtimeManifest.dependencyLockSha256,
    identitySha256: runtimeManifest.identitySha256,
    piSourceCommit: runtimeManifest.piSourceCommit,
  };
}
const identity = {
  ...distribution,
  sequence: Number(git("show", "-s", "--format=%ct", sourceCommit)),
  version,
  sourceCommit,
  sourceTree,
  lockSha256: sha(lockBytes),
  electron: "44.13.3",
  buildNode: process.versions.node,
  packageManager: JSON.parse(await readFile(join(root, "package.json"), "utf8"))
    .packageManager,
  buildCommand: `pnpm desktop:package ${target} --arch ${architecture} --profile ${distribution.profile} --version ${distribution.baseVersion}${values["isolated-preview"] ? " --isolated-preview" : ""}${values.tag ? ` --tag ${values.tag} --release-config <explicit-local-config>` : ""}`,
  migrationSourceSha256: sha(
    execFileSync(
      "git",
      ["show", `${sourceCommit}:packages/storage/src/kernel-schema.ts`],
      { cwd: root, windowsHide: true },
    ),
  ),
  schema: 25,
  minimumReadableKernelSchema: 25,
  maximumProjectSchema,
  featureMigrationSourceSha256: sha(featureSchemaBytes),
  platform: target,
  arch: architecture,
  logoSha256: sha(
    await readFile(
      join(root, "apps/research-room/client/public/sestina-logo.png"),
    ),
  ),
  signed: false,
  ...(windowsPiRuntime ? { windowsPiRuntime } : {}),
};
await writeFile(
  join(app, "dist/identity.json"),
  JSON.stringify(identity, null, 2) + "\n",
);
await writeFile(
  join(app, "package.json"),
  JSON.stringify(
    {
      name: "sestina-desktop",
      version,
      description: "Sestina local research desktop",
      author: "Sestina contributors",
      license: "Apache-2.0",
      main: "dist/main.cjs",
    },
    null,
    2,
  ) + "\n",
);
await cp(join(root, "LICENSE"), join(app, "LICENSE"));
await cp(
  join(root, "docs/release/THIRD-PARTY-NOTICES.md"),
  join(app, "THIRD-PARTY-NOTICES.md"),
);
const entries = [];
async function walk(relative = "") {
  for (const entry of (
    await readdir(join(app, relative), { withFileTypes: true })
  ).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = relative + entry.name;
    if (entry.isSymbolicLink()) throw new Error("desktop_package_symlink");
    if (entry.isDirectory()) await walk(name + "/");
    else
      entries.push({
        path: name,
        data: await readFile(join(app, name)),
        mode:
          target !== "win32" &&
          ["dist/companion/node", "dist/companion/sestina-mcp"].includes(name)
            ? 0o755
            : 0o644,
      });
  }
}
await walk();
// The bundled Node executable is about 90 MB. Preview archive limits retain
// their defaults; only this exact runtime entry receives the desktop allowance.
for (const entry of entries)
  if (
    entry.data.length > 32 * 1024 * 1024 &&
    !/^dist\/(?:companion\/node(?:\.exe)?|windows-pi\/node\.exe)$/.test(entry.path)
  )
    throw Error("desktop_entry_too_large");
await createDeterministicTarGzip(
  join(output, "unsigned-core.tar.gz"),
  entries,
  {
    maxFiles: target === "win32" ? 1536 : 256,
    maxEntryBytes: 128 * 1024 * 1024,
    maxTotalBytes: target === "win32" ? 512 * 1024 * 1024 : 256 * 1024 * 1024,
  },
);
const core = await readFile(join(output, "unsigned-core.tar.gz"));

await writeFile(
  join(output, "candidate-manifest.json"),
  JSON.stringify(
    {
      ...identity,
      unsignedCoreSha256: sha(core),
      files: entries.map((entry) => ({
        path: entry.path,
        size: entry.data.length,
        sha256: sha(entry.data),
      })),
      signingStatus:
        distribution.profile === "release"
          ? "pending_outer_verification"
          : "not_configured",
    },
    null,
    2,
  ) + "\n",
);
if (values["core-only"]) {
  console.log(
    JSON.stringify({
      output,
      identity,
      coreOnly: true,
      unsignedCoreSha256: sha(core),
    }),
  );
  process.exit(0);
}
const targets =
  target === "win32"
    ? Platform.WINDOWS.createTarget(["nsis"], architecture === "arm64" ? Arch.arm64 : Arch.x64)
    : target === "darwin"
      ? Platform.MAC.createTarget(["dmg"], architecture === "arm64" ? Arch.arm64 : Arch.x64)
      : Platform.LINUX.createTarget(["AppImage"], architecture === "arm64" ? Arch.arm64 : Arch.x64);
const artifacts = await build({
  targets,
  publish: "never",
  config: {
    appId: distribution.appId,
    productName: distribution.productName,
    executableName: distribution.executableName,
    artifactName: `Sestina-${version}-${target}-${architecture}.\${ext}`,
    electronVersion: "44.13.3",
    ...(target === "win32" && target === process.platform && architecture === process.arch
      ? { electronDist: installedWindowsElectronDist(desktopRequire, "44.13.3") }
      : {}),
    directories: { app, output },
    files: [
      "dist/**/*",
      "!dist/companion/**/*",
      "!dist/node_modules/**/*",
      "!dist/windows-execution/**/*",
      "!dist/windows-pi/**/*",
      "package.json",
      "LICENSE",
      "THIRD-PARTY-NOTICES.md",
    ],
    extraResources: [
      { from: join(app, "dist/companion"), to: "companion" },
      { from: join(app, "dist/node_modules"), to: "native/node_modules" },
      ...(target === "win32" && architecture === "x64" ? [{ from: join(app, "dist/windows-execution"), to: "native/windows-execution" }] : []),
      ...windowsPiResources,
    ],
    asar: true,
    npmRebuild: false,
    publish: null,
    forceCodeSigning: distribution.profile === "release" && target !== "linux",
    afterSign:
      distribution.profile === "release" && target === "darwin"
        ? async ({ appOutDir }) => {
            const builderRequire = createRequire(
              createRequire(join(root, "apps/desktop/package.json")).resolve(
                "electron-builder",
              ),
            );
            const nativeRequire = createRequire(
              builderRequire.resolve("app-builder-lib"),
            );
            const { notarize } = nativeRequire("@electron/notarize");
            await notarize({
              appPath: join(appOutDir, "Sestina.app"),
              keychainProfile: releaseConfig.signing.keychainProfile,
            });
          }
        : undefined,
    win: {
      target: "nsis",
      signExecutable: distribution.profile === "release",
      ...(distribution.profile === "release" && target === "win32"
        ? {
            signtoolOptions: {
              publisherName: releaseConfig.signing.publisherName,
              signingHashAlgorithms: ["sha256"],
            },
          }
        : {}),
      icon: join(root, "apps/research-room/client/public/sestina-logo.png"),
    },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      deleteAppDataOnUninstall: false,
    },
    mac: {
      target: "dmg",
      identity:
        distribution.profile === "release" && target === "darwin"
          ? releaseConfig.signing.identity
          : null,
      notarize: false,
      hardenedRuntime: true,
      category: "public.app-category.productivity",
    },
    linux: {
      target: "AppImage",
      category: "Office",
      executableName: distribution.executableName,
      icon: join(root, "apps/research-room/client/public/sestina-logo.png"),
    },
  },
});
const envelope = await verifyDesktopEnvelope({
  target,
  output,
  artifacts,
  distribution,
  signing: releaseConfig?.signing,
});
const manifestPath = join(output, "candidate-manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
manifest.signingStatus = envelope.status;
manifest.envelope = envelope;
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
const checksumFiles = [
  ...artifacts.filter((file) => /\.(?:exe|dmg|AppImage|blockmap)$/.test(file)),
  manifestPath,
  join(output, "unsigned-core.tar.gz"),
];
await writeFile(
  join(output, "SHA256SUMS"),
  (
    await Promise.all(
      checksumFiles.map(
        async (file) =>
          `${sha(await readFile(file))}  ${relative(output, file)}`,
      ),
    )
  ).join("\n") + "\n",
);
// Builder's unresolved NSIS diagnostic template is build metadata, not a release manifest.
await rename(
  join(output, "builder-debug.yml"),
  join(staging, "builder-debug.yml"),
).catch((error) => {
  if (error.code !== "ENOENT") throw error;
});
console.log(JSON.stringify({ output, identity }));
