// Windows manual-download channel. It deliberately has no publishing credentials.
import { createHash } from "node:crypto";
import { appendFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertWindowsChecks } from "./lib/target-verification.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const read = async path => JSON.parse(await readFile(path, "utf8"));
const commit = process.env.GITHUB_SHA;
if (process.platform !== "win32" || process.arch !== "x64" ||
    process.env.GITHUB_ACTIONS !== "true" || process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
    !/^[0-9a-f]{40}$/.test(commit ?? "")) throw Error("windows_ci_context_required");

if (process.argv[2] === "temp") {
  const parent = await realpath(process.env.RUNNER_TEMP);
  const directory = await mkdtemp(join(parent, "sestina-"));
  if (/[\r\n]/u.test(directory) || (await lstat(directory)).isSymbolicLink() ||
      await realpath(directory) !== directory) throw Error("windows_temp_identity_mismatch");
  await appendFile(process.env.GITHUB_ENV, "TEMP=" + directory + "\nTMP=" + directory + "\n");
} else if (process.argv[2] === "baseline") {
  // Fetch only the previous, public, isolated Windows installer and its original manifest.
  const directory = ".tmp/desktop-inputs";
  await mkdir(".tmp", { recursive: true });
  await mkdir(directory);
  const installer = "Sestina-0.3.0-g10.b760eb2c-win32-x64.exe";
  for (const [name, expected] of [
    ["candidate-manifest.json", "e72849bd5046197cce4bd45912ca3ba291345c2936d1746aa741b0569cef4d85"],
    [installer, "cbe672b3a2108c719fb10ffd0994417376d2c4ac01ef41196f14368b313cdfa0"],
  ]) {
    const response = await fetch("https://github.com/Roblis0n/Sestina/releases/download/v0.3.0-g10.b760eb2c/" + name,
      { signal: AbortSignal.timeout(300000) });
    if (!response.ok) throw Error("windows_baseline_unavailable");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (sha(bytes) !== expected) throw Error("windows_baseline_changed");
    await writeFile(join(directory, name), bytes, { flag: "wx" });
  }
  await writeFile(join(directory, "desktop-input.json"), JSON.stringify({
    schema: 1, target: "win32-x64", "previous-installer": installer,
    "previous-manifest": "candidate-manifest.json", "run-reinstall": true,
  }), { flag: "wx" });
} else if (process.argv[2] === "verify") {
  const root = ".tmp/desktop-platform";
  const result = await read(join(root, "verification/result.json"));
  if (process.env.SHARED_RESULT !== "success" || process.env.WINDOWS_RESULT !== "success") {
    const errors = Object.entries(result.checks ?? {}).filter(([, c]) => c.status !== "passed")
      .map(([id, c]) => [id, c.status]);
    console.error("Incomplete Windows checks", errors);
    throw Error("windows_ci_jobs_incomplete");
  }
  const artifacts = join(root, "artifacts");
  const names = (await readdir(artifacts)).filter(n => n.endsWith(".exe"));
  if (names.length !== 1) throw Error("windows_installer_count");
  const digest = sha(await readFile(join(artifacts, names[0])));
  const manifestPath = join(artifacts, "candidate-manifest.json");
  const manifest = await read(manifestPath);
  if (manifest.profile !== "windows-manual" || manifest.publicTag !== "v" + manifest.version ||
      manifest.signingStatus !== "unsigned_windows_manual" || manifest.signed !== false ||
      manifest.sourceCommit !== commit || manifest.platform !== "win32" || manifest.arch !== "x64" ||
      manifest.version !== result.version || result.manifestSha256 !== sha(await readFile(manifestPath)) ||
      !manifest.envelope?.files?.some(file => file.sha256 === digest) ||
      manifest.unsignedCoreSha256 !== sha(await readFile(join(artifacts, "unsigned-core.tar.gz"))))
    throw Error("windows_artifact_mismatch");
  const delivery = await read(join(root, "verification/windows-delivery.json"));
  if (!delivery.passed || !delivery.restored || delivery.source !== commit ||
      delivery.installerSha256 !== digest || delivery.version !== manifest.version ||
      delivery.passes.length !== 2 || new Set(delivery.passes).size !== 2 ||
      delivery.passes.includes(delivery.writer.pid) || delivery.writer.digest === delivery.recovered ||
      delivery.assets.length !== 6 ||
      ![1, 2].every(pass => ["pdf", "docx", "zip"].every(ext =>
        delivery.assets.some(a => a.pass === pass && a.ext === ext &&
          /^[0-9a-f]{64}$/.test(a.digest) && (ext !== "docx" || a.digest === delivery.recovered)))))
    throw Error("windows_delivery_evidence_incomplete");
  const count = assertWindowsChecks(result, commit, digest);
  console.log(JSON.stringify({ target: "win32-x64", sourceCommit: commit, count,
    installerSha256: digest, windowsChecksPassed: true, published: false }));
} else throw Error("windows_ci_mode_required");
