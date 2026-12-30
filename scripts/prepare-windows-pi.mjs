import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile, access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { patchWindowsPi, patchWindowsPiTrust, patchWindowsPiMatcher } from "./lib/windows-pi-runtime.mjs";
import { isWindowsPiPrepared } from "./lib/windows-pi-package.mjs";

const root = resolve(import.meta.dirname, ".."), directory = join(root, "runtimes/pi-windows");
const nodeVersion = "24.13.0", piVersion = "1.12.0";
const archiveHash = "ca2742695be8de44027d71b3f53a4bdb36009b95575fe1ae6f7f0b5ce091cb88";
const executableHash = "d14ba95cdce1ef7dc9ad3ac74949ca5db38b27378ee30f30a23cf26f9e875a11";
const archiveUrl = `https://nodejs.org/dist/v${nodeVersion}/node-v${nodeVersion}-win-x64.zip`;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
if (process.platform !== "win32" || process.arch !== "x64") throw Error("windows_x64_required");
if (process.argv.length > 3 || (process.argv[2] && process.argv[2] !== "--ensure"))
  throw Error("unexpected_prepare_argument");
if (process.argv[2] === "--ensure" && await isWindowsPiPrepared(directory)) {
  console.log(`Verified existing Pi ${piVersion} / Node ${nodeVersion} preparation`);
  process.exit(0);
}
const cache = join(root, ".cache/pi-windows");
await mkdir(cache, { recursive: true });
const archive = join(cache, `node-${nodeVersion}.zip`);
let bytes;
try { bytes = await readFile(archive); } catch { /* Only the pinned archive may be downloaded. */ }
if (!bytes) {
  const response = await fetch(archiveUrl, { redirect: "error" });
  if (!response.ok) throw Error("node_download_failed");
  bytes = Buffer.from(await response.arrayBuffer());
  if (sha(bytes) !== archiveHash) throw Error("node_archive_integrity_mismatch");
  await writeFile(archive, bytes, { flag: "wx" });
}
if (sha(bytes) !== archiveHash) throw Error("node_archive_integrity_mismatch");
const extracted = join(cache, `node-v${nodeVersion}-win-x64`);
try { await access(join(extracted, "node.exe")); } catch {
  // Use the system archive reader on the hash-verified Node ZIP. PowerShell's
  // Expand-Archive can return success without providing node.exe on a fresh runner.
  const windows = process.env.SystemRoot ?? "C:/Windows";
  execFileSync(join(windows, "System32", "tar.exe"), ["-xf", archive, "-C", cache], {
    windowsHide: true, stdio: "pipe",
  });
  await access(join(extracted, "node.exe"));
  await access(join(extracted, "node_modules/npm/bin/npm-cli.js"));
}
if (sha(await readFile(join(extracted, "node.exe"))) !== executableHash) throw Error("cached_node_integrity_mismatch");
await copyFile(join(extracted, "node.exe"), join(directory, "node.exe"));
await copyFile(join(extracted, "LICENSE"), join(directory, "NODE-LICENSE"));
// npm ci consumes our exact lock and Pi's published shrinkwrap. No lifecycle
// script runs, and its cache and all installed dependencies remain project-local.
execFileSync(join(directory, "node.exe"), [join(extracted, "node_modules/npm/bin/npm-cli.js"),
  "ci", "--prefix", directory, "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline",
  "--cache", join(root, ".tmp/pi-runtime-cache/npm")], { windowsHide: true, stdio: "inherit" });
const pkg = join(directory, "node_modules/@earendil-works/pi-coding-agent");
const metadata = JSON.parse(await readFile(join(pkg, "package.json"), "utf8"));
if (metadata.version !== piVersion) throw Error("pi_version_mismatch");
const identity = {
  schemaVersion: "1.0.0", piVersion, nodeVersion,
  piSourceCommit: "145f6b3a1f9239e82e587ad60a17290227ae1b55",
  piSource: "https://github.com/earendil-works/pi/tree/145f6b3a1f9239e82e587ad60a17290227ae1b55",
  piArchive: "https://registry.npmjs.org/@earendil-works/pi-coding-agent/-/pi-coding-agent-1.12.0.tgz",
  piIntegrity: "sha512-DI7YaoRnLoudJD1Foj+eN1aqTuXowMkM8Biix+IAstlSNPOMSdcESqQO8/YGLenf/JZOBzt5Cgc4FZs+ZANtXQ==",
  piLicense: "MIT", nodeArchive: archiveUrl, nodeArchiveSha256: archiveHash,
  nodeSha256: sha(await readFile(join(directory, "node.exe"))),
  dependencyLockSha256: sha(await readFile(join(directory, "package-lock.json"))),
  piLicenseSha256: sha(await readFile(join(directory, "PI-LICENSE"))),
  nodeLicenseSha256: sha(await readFile(join(directory, "NODE-LICENSE"))),
  patches: [await patchWindowsPi(directory), await patchWindowsPiTrust(directory), await patchWindowsPiMatcher(directory)],
};
await writeFile(join(directory, "runtime-identity.json"), JSON.stringify(identity, null, 2) + "\n");
console.log(`Prepared Pi ${piVersion} / Node ${nodeVersion}: ${join(pkg, "dist/bundle/cli.js")}`);
