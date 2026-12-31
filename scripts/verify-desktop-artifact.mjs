import { createRequire } from "node:module";
import { readFile, readdir, lstat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join, resolve, normalize } from "node:path";
import { desktopExecutable, projectSchemaCeiling } from "./lib/desktop-distribution.mjs";
import { queryWindowsSignature } from "./lib/desktop-signing.mjs";
import {
  desktopResources,
  assertDesktopBinary,
} from "./lib/target-verification.mjs";
const root = resolve(import.meta.dirname, "..");
const desktopRequire = createRequire(join(root, "apps/desktop/package.json"));
const builderRequire = createRequire(
  desktopRequire.resolve("electron-builder"),
);
const appBuilderRequire = createRequire(
  builderRequire.resolve("app-builder-lib"),
);
const asar = appBuilderRequire("@electron/asar");
const directory = resolve(
  process.argv[2] ?? "release/desktop/win32-x64/win-unpacked",
);
const manifestPath = resolve(
  process.argv[3] ?? "release/desktop/win32-x64/candidate-manifest.json",
);
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const resources = desktopResources(directory, manifest.platform);
const archive = join(resources, "app.asar");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const identity = JSON.parse(
  asar.extractFile(archive, "dist/identity.json").toString("utf8"),
);
for (const key of [
  "sourceCommit",
  "sequence",
  "sourceTree",
  "lockSha256",
  "electron",
  "schema",
  "minimumReadableKernelSchema",
  "maximumProjectSchema",
  "featureMigrationSourceSha256",
  "platform",
  "arch",
  "logoSha256",
  "version",
  "channel",
  "buildNode",
  "packageManager",
  "buildCommand",
  "migrationSourceSha256",
  "productName",
  "appId",
  "executableName",
  "storageName",
  "installationScope",
  "profile",
  "baseVersion",
  "publicTag",
])
  if (identity[key] !== manifest[key])
    throw new Error(`desktop_identity_mismatch:${key}`);
if (
  !["internal_candidate", "stable"].includes(identity.channel) ||
  identity.signed !== false ||
  !/^[a-f0-9]{40}$/.test(identity.sourceCommit)
)
  throw new Error("candidate_identity_invalid");
const git = (...args) =>
  execFileSync("git", args, { cwd: root, windowsHide: true });
const expectedSource =
  process.argv[4] ?? git("rev-parse", "HEAD").toString().trim();
const expectedMaximumProjectSchema = projectSchemaCeiling(
  git("show", `${expectedSource}:packages/storage/src/agent-schema.ts`).toString(
    "utf8",
  ),
);
if (
  identity.minimumReadableKernelSchema !== 25 ||
  identity.maximumProjectSchema !== expectedMaximumProjectSchema ||
  !/^[a-f0-9]{64}$/.test(identity.featureMigrationSourceSha256)
)
  throw Error("desktop_schema_identity_invalid");
if (JSON.stringify(identity.update) !== JSON.stringify(manifest.update))
  throw Error("desktop_update_identity_mismatch");
const manual = identity.profile === "windows-manual";
if (manual && (identity.installationScope !== "windows_manual" ||
    identity.productName !== "Sestina Windows" || identity.storageName !== "Sestina Local Preview" ||
    identity.appId !== "org.sestina.desktop.localpreview" || identity.executableName !== "Sestina" ||
    identity.platform !== "win32" || identity.arch !== "x64" ||
    identity.version !== identity.baseVersion || identity.publicTag !== "v" + identity.version ||
    identity.channel !== "internal_candidate" || manifest.signingStatus !== "unsigned_windows_manual"))
  throw Error("desktop_windows_manual_identity_invalid");
if (
  !manual && identity.profile &&
  (identity.installationScope === "isolated_preview"
    ? identity.profile !== "candidate" || identity.productName !== "Sestina Local Preview" || identity.appId !== "org.sestina.desktop.localpreview" || identity.storageName !== "Sestina Local Preview"
    : identity.productName !== "Sestina" || identity.appId !== "org.sestina.desktop" || identity.storageName !== "Sestina Candidate")
)
  throw Error("desktop_product_identity_invalid");
if (
  identity.channel === "stable" &&
  (identity.profile !== "release" ||
    identity.publicTag !== `v${identity.version}` ||
    !Object.keys(identity.update?.roots ?? {}).length)
)
  throw Error("desktop_release_identity_invalid");
if (
  identity.channel === "internal_candidate" &&
  (identity.update?.source || Object.keys(identity.update?.roots ?? {}).length)
)
  throw Error("candidate_production_trust_refused");
if (identity.sourceCommit !== expectedSource)
  throw new Error("desktop_expected_source_mismatch");
if (
  identity.sourceTree !==
  git("rev-parse", `${expectedSource}^{tree}`).toString().trim()
)
  throw new Error("desktop_source_tree_mismatch");
for (const [field, path] of [
  ["lockSha256", "pnpm-lock.yaml"],
  ["migrationSourceSha256", "packages/storage/src/kernel-schema.ts"],
  ["featureMigrationSourceSha256", "packages/storage/src/agent-schema.ts"],
  ["logoSha256", "apps/research-room/client/public/sestina-logo.png"],
]) {
  if (identity[field] !== sha(git("show", `${expectedSource}:${path}`)))
    throw new Error(`desktop_source_content_mismatch:${field}`);
}
if (
  JSON.parse(asar.extractFile(archive, "package.json").toString()).version !==
  identity.version
)
  throw new Error("desktop_package_version_mismatch");
const binaryPath = join(
  directory,
  desktopExecutable(identity, identity.platform),
);
assertDesktopBinary(
  await readFile(binaryPath),
  identity.platform,
  identity.arch,
);
const expected = new Set(manifest.files.map((file) => "/" + file.path));
if (expected.size !== manifest.files.length)
  throw Error("desktop_duplicate_content");
const companion =
  /^dist\/companion\/(?:index\.js|main\.js|runtime\.js|package\.json|runtime-identity\.json|NODE-LICENSE\.txt|node(?:\.exe)?|sestina-mcp(?:\.cmd)?|skills\/(?:agent-corrector|sestina-research-integrity)\/(?:SKILL\.md|agents\/openai\.yaml|references\/(?:drift-rubrics|intervention-contract|task-anchor)\.md))$/;
const native =
  /^dist\/node_modules\/(?:@primno\/dpapi\/(?:package\.json|LICENSE|dist\/index\.js|prebuilds\/win32-(?:x64|arm64)\/@primno\+dpapi\.node)|node-gyp-build\/(?:package\.json|LICENSE|index\.js|node-gyp-build\.js)|@napi-rs\/keyring(?:-(?:darwin-arm64|linux-x64-gnu))?\/(?:package\.json|LICENSE|README\.md|index\.js|keytar\.js|keyring\.[a-z0-9-]+\.node))$/;
const addedResources = new Set([
  "dist/agent-runtime-summary.json",
  "dist/material-parser-worker.cjs",
  "dist/trusted-preview-preload.cjs",
  "dist/trusted-preview.html",
  "dist/third-party/pi-0.87.0-LICENSE",
  "dist/third-party/typebox-1.3.27-LICENSE",
  "dist/third-party/docx-9.7.1-LICENSE",
  ...[
    "LICENSE_FOXIT",
    "LICENSE_LIBERATION",
    "FoxitDingbats.pfb",
    "FoxitFixed.pfb",
    "FoxitFixedBold.pfb",
    "FoxitFixedBoldItalic.pfb",
    "FoxitFixedItalic.pfb",
    "FoxitSerif.pfb",
    "FoxitSerifBold.pfb",
    "FoxitSerifBoldItalic.pfb",
    "FoxitSerifItalic.pfb",
    "FoxitSymbol.pfb",
    "LiberationSans-Bold.ttf",
    "LiberationSans-BoldItalic.ttf",
    "LiberationSans-Italic.ttf",
    "LiberationSans-Regular.ttf",
  ].map((name) => `dist/standard_fonts/${name}`),
]);
const candidateHelper =
  "dist/companion/skills/sestina-research-integrity/scripts/candidate.mjs";
const canvasTarget = {
  linux: "linux-x64-gnu",
  darwin: "darwin-arm64",
  win32: "win32-x64-msvc",
}[identity.platform];
const canvasResources = new Set([
  ...[
    "LICENSE",
    "package.json",
    "index.js",
    "js-binding.js",
    "load-image.js",
    "geometry.js",
    "node-canvas.js",
  ].map((name) => `dist/node_modules/@napi-rs/canvas/${name}`),
  `dist/node_modules/@napi-rs/canvas-${canvasTarget}/package.json`,
  `dist/node_modules/@napi-rs/canvas-${canvasTarget}/skia.${canvasTarget}.node`,
]);
const isCompanion = (path) => companion.test(path) || path === candidateHelper;
const windowsResources=new Set();
const windowsPiResources=new Set();
if(identity.platform === "win32" && identity.arch === "x64") {
  const prefix="dist/windows-execution/";
  const runtime=JSON.parse(await readFile(join(resources,"native/windows-execution/python/runtime-manifest.json"),"utf8"));
  if(runtime.runtime!=="CPython"||runtime.version!=="3.12.10"||!Array.isArray(runtime.files)||runtime.files.length>4096) throw Error("desktop_python_manifest_invalid");
  for(const name of ["identity.json","sestina-windows-execution.exe","analysis-runner.py","pi-fetch.cjs","pi-managed.mjs","python/runtime-manifest.json"]) windowsResources.add(prefix+name);
  for(const item of runtime.files) {
    if(typeof item.path!=="string"||! /^(?:python(?:312|3)?\.(?:exe|dll)|python312\._pth|vcruntime140(?:_1)?\.dll|LICENSE\.txt|(?:Lib|DLLs)\/[A-Za-z0-9_.\-/]+)$/.test(item.path)||item.path.split('/').some(p=>!p||p==='.'||p==='..'||['site-packages','__pycache__'].includes(p))||! /^[a-f0-9]{64}$/.test(item.sha256)) throw Error("desktop_python_manifest_invalid");
    const path=prefix+"python/"+item.path;
    if(windowsResources.has(path)||manifest.files.find(file=>file.path===path)?.sha256!==item.sha256) throw Error("desktop_python_content_mismatch");
    windowsResources.add(path);
  }
  for(const path of windowsResources) if(!expected.has('/'+path)) throw Error("desktop_windows_runtime_missing");
  const piIdentity=identity.windowsPiRuntime;
  if(!piIdentity||piIdentity.root!=="native/windows-pi"||piIdentity.manifest!=="runtime-manifest.json"||
    piIdentity.piVersion!=="1.12.0"||piIdentity.nodeVersion!=="24.13.0"||
    piIdentity.piSourceCommit!=="145f6b3a1f9239e82e587ad60a17290227ae1b55"||
    ![piIdentity.manifestSha256,piIdentity.nodeSha256,piIdentity.dependencyLockSha256,piIdentity.identitySha256].every(value=>/^[a-f0-9]{64}$/.test(value)))
    throw Error("desktop_windows_pi_identity_invalid");
  const piRoot=join(resources,"native/windows-pi"), piManifestPath=join(piRoot,piIdentity.manifest),
    piManifestBytes=await readFile(piManifestPath), piManifest=JSON.parse(piManifestBytes.toString("utf8"));
  if(sha(piManifestBytes)!==piIdentity.manifestSha256||piManifest.schemaVersion!=="1.0.0"||
    piManifest.piVersion!==piIdentity.piVersion||piManifest.nodeVersion!==piIdentity.nodeVersion||
    piManifest.piSourceCommit!==piIdentity.piSourceCommit||piManifest.nodeSha256!==piIdentity.nodeSha256||
    piManifest.dependencyLockSha256!==piIdentity.dependencyLockSha256||piManifest.identitySha256!==piIdentity.identitySha256||
    piManifest.piArchive!=="https://registry.npmjs.org/@earendil-works/pi-coding-agent/-/pi-coding-agent-1.12.0.tgz"||
    piManifest.piIntegrity!=="sha512-DI7YaoRnLoudJD1Foj+eN1aqTuXowMkM8Biix+IAstlSNPOMSdcESqQO8/YGLenf/JZOBzt5Cgc4FZs+ZANtXQ=="||
    piManifest.nodeArchiveSha256!=="ca2742695be8de44027d71b3f53a4bdb36009b95575fe1ae6f7f0b5ce091cb88"||
    piIdentity.nodeSha256!=="d14ba95cdce1ef7dc9ad3ac74949ca5db38b27378ee30f30a23cf26f9e875a11"||
    piIdentity.dependencyLockSha256!=="6ba5f5da8bcdb34da31d5e4ed9b668a8aa6824320fd386fc77e357cdbca50c18"||
    !Array.isArray(piManifest.files)||!piManifest.files.length||piManifest.files.length>8190)
    throw Error("desktop_windows_pi_manifest_invalid");
  const piSeen=new Set();
  for(const item of piManifest.files) {
    if(!item||typeof item.path!=="string"||item.path.length>4096||
      !/^[A-Za-z0-9@._/-]+$/.test(item.path)||item.path.startsWith("/")||
      item.path.split("/").some(part=>!part||part==="."||part==="..")||
      !Number.isSafeInteger(item.size)||item.size<0||!/^[a-f0-9]{64}$/.test(item.sha256)||piSeen.has(item.path))
      throw Error("desktop_windows_pi_manifest_invalid");
    piSeen.add(item.path);
    const relativePath=item.path.replaceAll("\\","/"), packagedPath=`dist/windows-pi/${relativePath}`;
    const packaged=manifest.files.find(file=>file.path===packagedPath);
    if(!packaged||packaged.size!==item.size||packaged.sha256!==item.sha256) throw Error("desktop_windows_pi_content_mismatch");
    windowsPiResources.add(packagedPath);
  }
  const piIdentityPath=join(piRoot,"runtime-identity.json"), piIdentityBytes=await readFile(piIdentityPath),
    piLockBytes=await readFile(join(piRoot,"package-lock.json")), piNodeBytes=await readFile(join(piRoot,"node.exe"));
  if(sha(piIdentityBytes)!==piIdentity.identitySha256||sha(piLockBytes)!==piIdentity.dependencyLockSha256||
    sha(piNodeBytes)!==piIdentity.nodeSha256||piManifest.nodeSha256!==piIdentity.nodeSha256)
    throw Error("desktop_windows_pi_identity_mismatch");
  const requiredPiFiles=["node.exe","package-lock.json","runtime-identity.json","PI-LICENSE","NODE-LICENSE","THIRD-PARTY-LICENSES.md",
    "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"];
  if(requiredPiFiles.some(path=>!piSeen.has(path))) throw Error("desktop_windows_pi_runtime_incomplete");
  const packagedPiManifest=manifest.files.find(file=>file.path==="dist/windows-pi/runtime-manifest.json");
  if(!packagedPiManifest||packagedPiManifest.sha256!==piIdentity.manifestSha256) throw Error("desktop_windows_pi_content_mismatch");
  windowsPiResources.add("dist/windows-pi/runtime-manifest.json");
  for(const path of windowsPiResources) if(!expected.has('/'+path)) throw Error("desktop_windows_pi_runtime_missing");
}
const isNative = (path) => native.test(path) || canvasResources.has(path) || windowsResources.has(path) || windowsPiResources.has(path);
for (const file of manifest.files) {
  if (
    !/^(?:dist\/(?:main\.cjs|preload\.cjs|assets\.json|identity\.json|(?:renderer|runtime)-inputs\.json|client\/(?:index\.html|sestina-logo\.png|assets\/[a-zA-Z0-9_.-]+))|package\.json|LICENSE|THIRD-PARTY-NOTICES\.md)$/.test(
      file.path,
    ) &&
    !addedResources.has(file.path) &&
    !isCompanion(file.path) &&
    !isNative(file.path)
  )
    throw new Error("desktop_unapproved_content");
  const bytes = isCompanion(file.path)
    ? await readFile(join(resources, file.path.slice(5)))
    : isNative(file.path)
      ? await readFile(join(resources, "native", file.path.slice(5)))
      : asar.extractFile(archive, normalize(file.path));
  if (bytes.length !== file.size || sha(bytes) !== file.sha256)
    throw new Error(`desktop_content_mismatch:${file.path}`);
}
async function inspectResources(folder, prefix) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name),
      name = `${prefix}/${entry.name}`;
    if (entry.isSymbolicLink()) throw Error("desktop_resource_symlink");
    if (entry.isDirectory()) await inspectResources(path, name);
    else if (!entry.isFile() || !expected.has(name))
      throw Error(`desktop_unlisted_content:${name}`);
  }
}
await inspectResources(join(resources, "companion"), "/dist/companion");
await inspectResources(
  join(resources, "native/node_modules"),
  "/dist/node_modules",
);
if(windowsResources.size) await inspectResources(join(resources,"native/windows-execution"),"/dist/windows-execution");
if(windowsPiResources.size) await inspectResources(join(resources,"native/windows-pi"),"/dist/windows-pi");
const runtime = JSON.parse(
  await readFile(join(resources, "companion/runtime-identity.json"), "utf8"),
);
const runtimeBytes = await readFile(
  join(
    resources,
    "companion",
    identity.platform === "win32" ? "node.exe" : "node",
  ),
);
if (
  runtime.platform !== identity.platform ||
  runtime.arch !== identity.arch ||
  runtime.version !== "24.13.0" ||
  runtime.sha256 !== sha(runtimeBytes)
)
  throw Error("desktop_companion_identity_mismatch");
assertDesktopBinary(runtimeBytes, identity.platform, identity.arch);
if (!(await lstat(join(resources, "companion"))).isDirectory())
  throw Error("desktop_companion_missing");
for (const name of asar
  .listPackage(archive)
  .map((name) => name.replaceAll("\\", "/"))) {
  const info = asar.statFile(archive, normalize(name.replace(/^\//, "")));
  if (!info.files && !expected.has(name))
    throw new Error(`desktop_unlisted_content:${name}`);
}
if (
  sha(asar.extractFile(archive, normalize("dist/client/sestina-logo.png"))) !==
  manifest.logoSha256
)
  throw new Error("desktop_logo_mismatch");
let outerSignature = { status: "not_observed" };
if (process.argv[5]) {
  const installer = resolve(process.argv[5]);
  const installerSha256 = sha(await readFile(installer));
  if (
    manifest.envelope &&
    !manifest.envelope.files?.some((file) => file.sha256 === installerSha256)
  )
    throw Error("desktop_envelope_bytes_mismatch");
  if (process.platform === "win32") {
    const inspect = queryWindowsSignature;
    const actual = inspect(installer),
      binary = inspect(binaryPath);
    if (
      identity.channel === "stable" &&
      (actual.status !== "Valid" ||
        binary.status !== "Valid" ||
        actual.signer !== manifest.envelope?.signer ||
        binary.signer !== actual.signer)
    )
      throw Error("desktop_release_signature_invalid");
    if (manual && (actual.status !== "NotSigned" || binary.status !== "NotSigned"))
      throw Error("desktop_windows_manual_signature_mismatch");
    outerSignature = {
      ...actual,
      binaryStatus: binary.status,
      installerSha256,
    };
  } else if (identity.channel === "stable" && process.platform === "darwin") {
    for (const [tool, args] of [
      ["codesign", ["--verify", "--deep", "--strict", directory]],
      ["spctl", ["--assess", "--type", "execute", directory]],
      ["xcrun", ["stapler", "validate", directory]],
      ["hdiutil", ["verify", installer]],
    ])
      execFileSync(tool, args, { stdio: "pipe" });
    outerSignature = { status: "signed_notarized_verified", installerSha256 };
  } else
    outerSignature = {
      status: manifest.signingStatus ?? "not_configured",
      installerSha256,
    };
} else if (manual || identity.channel === "stable")
  throw Error("desktop_release_installer_required");
console.log(
  JSON.stringify({
    passed: true,
    installedDirectory: directory,
    identity,
    verifiedFiles: expected.size,
    outerSignature,
  }),
);
