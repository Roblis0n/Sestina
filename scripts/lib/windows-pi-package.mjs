import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const PI_VERSION = "1.12.0";
const NODE_VERSION = "24.13.0";
const NODE_SHA256 =
  "d14ba95cdce1ef7dc9ad3ac74949ca5db38b27378ee30f30a23cf26f9e875a11";
const LOCK_SHA256 =
  "6ba5f5da8bcdb34da31d5e4ed9b668a8aa6824320fd386fc77e357cdbca50c18";
const PI_LICENSE_SHA256 =
  "4780a6e9d4b2213784027092b8f305d49059728495fab1ddb93f3c6fb8b283c7";
const NODE_LICENSE_SHA256 =
  "b4c7840e841ab8f14543646bd941d01a459fb0f8ce1249244341b2a63272ca79";
const PI_LAUNCHER_SHA256 =
  "e79626f2dd6f94aa45d30f3fa63cd84319a6eefcd150b353cfaf274366926774";
const PI_SOURCE_COMMIT = "145f6b3a1f9239e82e587ad60a17290227ae1b55";
const PI_ARCHIVE =
  "https://registry.npmjs.org/@earendil-works/pi-coding-agent/-/pi-coding-agent-1.12.0.tgz";
const PI_INTEGRITY =
  "sha512-DI7YaoRnLoudJD1Foj+eN1aqTuXowMkM8Biix+IAstlSNPOMSdcESqQO8/YGLenf/JZOBzt5Cgc4FZs+ZANtXQ==";
const PI_PATCH = {
  id: "sestina-readonly-settings-1",
  source: "Pi 1.12.0 FileSettingsStorage",
  originalSha256:
    "b09a8ea00185618da5f1327528d330c9db9a18f73eb6dcbb15d94bf26f8cbbcb",
  sha256: "1ba22e1812e06a02c65340cd261e059d414b2dbbf8f7d9ee6b2e4985f8bf7b90",
};
const TRUST_PATCH = {
  id: "sestina-absent-trust-1",
  source: "Pi 1.12.0 ProjectTrustStore",
  originalSha256: "e10bfdd3dc41b90f5369f088e6d54bf682b7bcf076b1b9046e48be10e343d8fe",
  sha256: "c921d969019e18b35bbfd10119cc9c3794ebc5cb5493213fbabe1bfb73888502",
};
const MATCH_PATCH = {
  id: "sestina-minimatch-11.0.28",
  source: "Pi 1.12.0 bundled minimatch",
  originalSha256: PI_PATCH.sha256,
  sha256: "c02ffa184c846241b8585f318aa8718d3900613426f8c54b64859891738aa44b",
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

function isWithin(root, candidate) {
  const rel = relative(root, candidate);
  return rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function samePath(left, right) {
  return isWithin(left, right) && isWithin(right, left);
}

async function assertSafeDestination(runtimeRoot, destination) {
  if (typeof destination !== "string" || !isAbsolute(destination))
    throw Error("windows_pi_runtime_destination_rejected");

  const projectRoot = await realpath(resolve(import.meta.dirname, "../.."));
  const target = resolve(destination);
  const source = resolve(runtimeRoot);
  const buildTarget = resolve(projectRoot, "apps/desktop/dist/windows-pi");
  const temporaryRoot = resolve(projectRoot, ".tmp");
  const isBuildTarget = samePath(target, buildTarget);
  const isTemporaryTarget = isWithin(temporaryRoot, target) &&
    !samePath(target, temporaryRoot);

  // Staging is only allowed in the known generated build location or below
  // the project's temporary workspace. This rejects the workspace root,
  // source trees, ancestors and arbitrary paths before any recursive removal.
  if ((!isBuildTarget && !isTemporaryTarget) ||
      isWithin(source, target) || isWithin(target, source) ||
      !isWithin(projectRoot, target) || samePath(target, projectRoot))
    throw Error("windows_pi_runtime_destination_rejected");

  const parts = relative(projectRoot, target).split(sep).filter(Boolean);
  let current = projectRoot;
  for (const part of parts) {
    current = join(current, part);
    try {
      const stat = await lstat(current);
      if (stat.isSymbolicLink() || !stat.isDirectory() ||
          !samePath(await realpath(current), current))
        throw Error("windows_pi_runtime_destination_rejected");
    } catch (error) {
      if (error?.code === "ENOENT") break;
      throw error;
    }
  }
  return { projectRoot, target };
}

async function checkedFile(root, path) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || (await realpath(path)) !== path)
    throw Error("windows_pi_runtime_file_rejected");
  const rel = relative(root, path);
  if (rel === ".." || rel.startsWith(`..${sep}`) || resolve(root, rel) !== path)
    throw Error("windows_pi_runtime_path_rejected");
  return rel.replaceAll("\\", "/");
}

async function addTree(root, path, extensions, files, depth = 0) {
  if (depth > 32) throw Error("windows_pi_runtime_too_deep");
  const stat = await lstat(path);
  if (stat.isSymbolicLink() || (await realpath(path)) !== path)
    throw Error("windows_pi_runtime_path_rejected");
  if (stat.isFile()) {
    if (extensions.test(path)) files.add(await checkedFile(root, path));
    return;
  }
  if (!stat.isDirectory()) throw Error("windows_pi_runtime_path_rejected");
  const names = (await readdir(path)).sort((a, b) => a.localeCompare(b));
  if (names.some((name) => name.startsWith(".") || name === "node_modules"))
    throw Error("windows_pi_runtime_path_rejected");
  for (const name of names)
    await addTree(root, join(path, name), extensions, files, depth + 1);
}

async function addFile(root, relativePath, files) {
  files.add(await checkedFile(root, join(root, relativePath)));
}

function exactDependencies(metadata, expected) {
  const actual = metadata.dependencies ?? {};
  if (
    Object.keys(actual).length !== Object.keys(expected).length ||
    Object.entries(expected).some(([name, version]) => actual[name] !== version)
  )
    throw Error("windows_pi_dependency_identity_mismatch");
}

async function packageMetadata(root, packagePath, name, version) {
  const bytes = await readFile(join(root, packagePath, "package.json"));
  const value = JSON.parse(bytes.toString("utf8"));
  if (value.name !== name || value.version !== version)
    throw Error("windows_pi_dependency_identity_mismatch");
  return value;
}

async function sourceFiles(runtimeRoot) {
  const root = resolve(runtimeRoot);
  const identityBytes = await readFile(join(root, "runtime-identity.json"));
  const identity = JSON.parse(identityBytes.toString("utf8"));
  const lockBytes = await readFile(join(root, "package-lock.json"));
  const nodeBytes = await readFile(join(root, "node.exe"));
  const piLicenseBytes = await readFile(join(root, "PI-LICENSE"));
  const nodeLicenseBytes = await readFile(join(root, "NODE-LICENSE"));
  if (
    identity.schemaVersion !== "1.0.0" ||
    identity.piVersion !== PI_VERSION ||
    identity.nodeVersion !== NODE_VERSION ||
    identity.piSourceCommit !== PI_SOURCE_COMMIT ||
    identity.piSource !== `https://github.com/earendil-works/pi/tree/${PI_SOURCE_COMMIT}` ||
    identity.piArchive !== PI_ARCHIVE ||
    identity.piIntegrity !== PI_INTEGRITY ||
    identity.piLicense !== "MIT" ||
    identity.nodeArchive !== `https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-win-x64.zip` ||
    identity.nodeArchiveSha256 !==
      "ca2742695be8de44027d71b3f53a4bdb36009b95575fe1ae6f7f0b5ce091cb88" ||
    identity.nodeSha256 !== NODE_SHA256 ||
    sha(lockBytes) !== LOCK_SHA256 ||
    identity.dependencyLockSha256 !== sha(lockBytes) ||
    sha(nodeBytes) !== NODE_SHA256 ||
    sha(piLicenseBytes) !== PI_LICENSE_SHA256 ||
    sha(nodeLicenseBytes) !== NODE_LICENSE_SHA256 ||
    !Array.isArray(identity.patches) ||
    identity.patches.length !== 3 ||
    [PI_PATCH, TRUST_PATCH, MATCH_PATCH].some((patch, index) =>
      identity.patches[index]?.id !== patch.id ||
      identity.patches[index]?.source !== patch.source ||
      identity.patches[index]?.originalSha256 !== patch.originalSha256 ||
      identity.patches[index]?.sha256 !== patch.sha256)
  )
    throw Error("windows_pi_runtime_identity_mismatch");

  const piRelative = "node_modules/@earendil-works/pi-coding-agent";
  const pi = await packageMetadata(
    root,
    piRelative,
    "@earendil-works/pi-coding-agent",
    PI_VERSION,
  );
  if (
    pi.type !== "module" ||
    pi.bin?.pi !== "dist/bundle/cli.js" ||
    sha(await readFile(join(root, piRelative, "dist/bundle/cli.js"))) !==
      PI_LAUNCHER_SHA256 ||
    pi.dependencies?.["@earendil-works/chord"] !== undefined ||
    pi.dependencies?.["cross-spawn"] !== "7.1.2" ||
    pi.dependencies?.["brace-expansion"] !== "5.0.12" ||
    pi.dependencies?.minimatch !== "11.0.13" ||
    pi.dependencies?.semver !== "7.8.6" ||
    pi.dependencies?.undici !== "8.12.4" ||
    pi.dependencies?.["@silvia-odwyer/photon-node"] !== "0.3.4" ||
    pi.dependencies?.jiti !== "2.7.0"
  )
    throw Error("windows_pi_package_identity_mismatch");

  for (const [chunk, patch] of [["chunk-I52WLI6L.js", MATCH_PATCH], ["chunk-CFLQIQSB.js", TRUST_PATCH]]) {
    if (sha(await readFile(join(root, piRelative, "dist/bundle/chunks", chunk))) !== patch.sha256)
      throw Error("windows_pi_patch_mismatch");
  }
  const files = new Set([
    "node.exe",
    "package-lock.json",
    "runtime-identity.json",
    "PI-LICENSE",
    "NODE-LICENSE",
  ]);
  await addFile(root, "node.exe", files);
  await addFile(root, "package-lock.json", files);
  await addFile(root, "runtime-identity.json", files);
  await addFile(root, "PI-LICENSE", files);
  await addFile(root, "NODE-LICENSE", files);
  await addFile(root, `${piRelative}/package.json`, files);
  await addFile(root, `${piRelative}/dist/bundle/cli.js`, files);
  await addFile(root, `${piRelative}/dist/bundle/cli-runtime.js`, files);
  await addTree(root, join(root, piRelative, "dist/bundle"), /[.]js$/u, files);
  for (const [path, extensions] of [
    ["dist/modes/interactive/theme", /[.]json$/u],
    ["dist/modes/interactive/assets", /[.]png$/u],
    ["dist/core/export-html", /[.](?:html|css|js)$/u],
  ])
    await addTree(root, join(root, piRelative, path), extensions, files).catch(
      (error) => {
        if (error?.code !== "ENOENT") throw error;
      },
    );

  const packages = [];
  const addPackage = async ({
    relativePath,
    name,
    version,
    dependencies,
    trees = [],
    packageFiles = [],
    licensePaths = [],
  }) => {
    const metadata = await packageMetadata(root, relativePath, name, version);
    exactDependencies(metadata, dependencies);
    await addFile(root, `${relativePath}/package.json`, files);
    for (const file of packageFiles)
      await addFile(root, `${relativePath}/${file}`, files);
    for (const tree of trees)
      await addTree(root, join(root, relativePath, tree), /[.][cm]?js$/u, files);
    const presentLicenses = [];
    for (const license of licensePaths) {
      try {
        await addFile(root, `${relativePath}/${license}`, files);
        presentLicenses.push(`${relativePath}/${license}`);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    }
    packages.push({
      name,
      version,
      license: metadata.license ?? null,
      licenseFiles: presentLicenses,
    });
    return metadata;
  };

  const photonRelative = `${piRelative}/node_modules/@silvia-odwyer/photon-node`;
  await addPackage({
    relativePath: photonRelative,
    name: "@silvia-odwyer/photon-node",
    version: "0.3.4",
    dependencies: {},
    packageFiles: ["photon_rs.js", "photon_rs_bg.wasm"],
    licensePaths: ["LICENSE.md"],
  });
  const optionalPhotonJavascript = `${photonRelative}/photon_rs_bg.js`;
  try {
    await addFile(root, optionalPhotonJavascript, files);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await addPackage({
    relativePath: `${piRelative}/node_modules/jiti`,
    name: "jiti",
    version: "2.7.0",
    dependencies: {},
    trees: ["lib", "dist"],
    licensePaths: ["LICENSE"],
  });
  // These modules are compiled into the replaced matcher, not live imports.
  for (const [path, name, version, licenseFile] of [
    ["minimatch", "minimatch", "11.0.28", "LICENSE.md"],
    ["minimatch/node_modules/brace-expansion", "brace-expansion", "5.1.6", "LICENSE"],
    ["balanced-match", "balanced-match", "4.0.4", "LICENSE.md"],
    ["@isaacs/nonrecursive-glob-match", "@isaacs/nonrecursive-glob-match", "1.1.14", "LICENSE.md"],
  ]) {
    const directory = "node_modules/" + path;
    const meta = await packageMetadata(root, directory, name, version);
    const licensePath = directory + "/" + licenseFile;
    await addFile(root, licensePath, files);
    packages.push({ name, version, license: meta.license, licenseFiles: [licensePath] });
  }
  const licenses = [
    {
      name: "Node.js",
      version: NODE_VERSION,
      license: "MIT",
      files: ["NODE-LICENSE"],
    },
    {
      name: "@earendil-works/pi-coding-agent",
      version: PI_VERSION,
      license: pi.license,
      files: ["PI-LICENSE"],
    },
    ...packages.map((item) => ({
      ...item,
      files:
        item.licenseFiles.length > 0
          ? item.licenseFiles
          : item.name.startsWith("@earendil-works/")
            ? ["PI-LICENSE"]
            : [],
    })),
  ];
  const notice = [
    "# Fixed Windows Pi runtime licenses",
    "",
    `Pi ${PI_VERSION} and Node.js ${NODE_VERSION} are bundled for the Windows x64 Local Preview. Package versions and declared SPDX/license values below come from the pinned npm package metadata. The referenced license files are included in this directory tree.`,
    "",
    ...licenses.map(
      (item) =>
        `- ${item.name}@${item.version}: ${item.license ?? "license not declared"}; ${item.files.length ? item.files.join(", ") : "no license text file was included by the published package"}`,
    ),
    "",
  ].join("\n");
  const noticeBytes = Buffer.from(notice, "utf8");
  const noticePath = "THIRD-PARTY-LICENSES.md";
  const entries = [];
  for (const path of [...files].sort((a, b) => a.localeCompare(b))) {
    const bytes = await readFile(join(root, path));
    entries.push({ path, size: bytes.length, sha256: sha(bytes) });
  }
  entries.push({ path: noticePath, size: noticeBytes.length, sha256: sha(noticeBytes) });
  entries.sort((a, b) => a.path.localeCompare(b.path));
  const totalBytes = entries.reduce((total, file) => total + file.size, 0);
  if (entries.length > 8190 || totalBytes > 402_653_184)
    throw Error("windows_pi_runtime_too_large");
  return {
    root,
    identity,
    files: entries,
    packages: licenses,
    notice: noticeBytes,
  };
}

/** Copies only the already verified runtime closure used by the Host resolver. */
export async function stageWindowsPiRuntime(runtimeRoot, destination) {
  const { target } = await assertSafeDestination(runtimeRoot, destination);
  const inspected = await sourceFiles(runtimeRoot);
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  for (const file of inspected.files) {
    const output = file.path === "THIRD-PARTY-LICENSES.md"
      ? inspected.notice
      : await readFile(join(inspected.root, file.path));
    if (sha(output) !== file.sha256 || output.length !== file.size)
      throw Error("windows_pi_runtime_copy_mismatch");
    const path = join(target, ...file.path.split("/"));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, output, { flag: "wx" });
  }
  const identitySha256 = sha(await readFile(join(inspected.root, "runtime-identity.json")));
  const lockSha256 = sha(await readFile(join(inspected.root, "package-lock.json")));
  const manifest = {
    schemaVersion: "1.0.0",
    piVersion: PI_VERSION,
    nodeVersion: NODE_VERSION,
    piSourceCommit: PI_SOURCE_COMMIT,
    piArchive: PI_ARCHIVE,
    piIntegrity: PI_INTEGRITY,
    nodeArchiveSha256:
      "ca2742695be8de44027d71b3f53a4bdb36009b95575fe1ae6f7f0b5ce091cb88",
    nodeSha256: NODE_SHA256,
    dependencyLockSha256: lockSha256,
    identitySha256,
    patches: [PI_PATCH, TRUST_PATCH, MATCH_PATCH],
    packages: inspected.packages,
    files: inspected.files,
  };
  await writeFile(
    join(target, "runtime-manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    { flag: "wx" },
  );
  return manifest;
}

/** Validates an existing preparation without touching cache, lock, or dependencies. */
export async function isWindowsPiPrepared(runtimeRoot) {
  try {
    const inspected = await sourceFiles(runtimeRoot);
    return inspected.files.length > 0;
  } catch {
    return false;
  }
}
