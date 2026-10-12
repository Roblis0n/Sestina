import { execFileSync, spawn } from "node:child_process";
import {
  mkdir,
  readFile,
  writeFile,
  cp,
  access,
  chmod,
  unlink,
} from "node:fs/promises";
import { resolve, join, dirname, relative, sep, isAbsolute } from "node:path";
import { parseArgs } from "node:util";
import { desktopExecutable } from "./lib/desktop-distribution.mjs";
import { fileSha256 } from "./lib/desktop-readiness.mjs";
import { assertTeamAnalysisInstalledEvidence } from "./lib/team-analysis-evidence.mjs";
import {
  desktopEvidenceArguments,
  inspectTargetRelease,
  verifyPublishedTargetRelease,
} from "./lib/target-verification.mjs";

async function main() {
const { values } = parseArgs({
  options: {
    profile: { type: "string", default: "candidate" },
    version: { type: "string", default: "0.3.0" },
    tag: { type: "string" },
    "release-config": { type: "string" },
    "shared-public": { type: "string" },
    "previous-installer": { type: "string" },
    "previous-manifest": { type: "string" },
    manifest: { type: "string" },
    installer: { type: "string" },
    installed: { type: "string" },
    "lifecycle-result": { type: "string" },
    "reinstall-result": { type: "string" },
    "visual-observation": { type: "string" },
    readiness: { type: "string" },
    "run-reinstall": { type: "boolean", default: false },
    "install-only": { type: "boolean", default: false },
    "installation-receipt": { type: "string" },
    "pi-installation-stage": { type: "boolean", default: false },
    "pi-team-installation-stage": { type: "boolean", default: false },
    "pi-team-analysis-installation-stage": { type: "boolean", default: false },
    "team-analysis-report": { type: "string" },
    "team-report": { type: "string" },
    "previous-schema33-project": { type: "string" },
    "pi-report": { type: "string" },
    "analysis-report": { type: "string" },
    "update-private-key": { type: "string" },
    "update-key-id": { type: "string" },
    "published-directory": { type: "string" },
    "published-repository": { type: "string" },
    output: { type: "string", default: ".tmp/desktop-platform" },
    "execution-stage": { type: "boolean", default: false },
  },
});
const area = resolve(values.output);
if (
  !area.startsWith(resolve(".tmp") + "/") &&
  !area.startsWith(resolve(".tmp") + "\\")
)
  throw Error("isolated_platform_area_required");
await mkdir(area, { recursive: true });
const node = (script, args = [], env = process.env) =>
  execFileSync(process.execPath, [resolve(script), ...args], {
    env,
    windowsHide: true,
    stdio: "inherit",
  });
const artifacts = join(area, "artifacts");
let publication;
const piInstallationStage =
  values["pi-installation-stage"] || values["execution-stage"] || values["pi-team-installation-stage"] || values["pi-team-analysis-installation-stage"];
if ([values["pi-installation-stage"], values["execution-stage"], values["pi-team-installation-stage"], values["pi-team-analysis-installation-stage"]].filter(Boolean).length > 1)
  throw Error("choose_one_pi_installation_stage_flag");
if (values["install-only"] && piInstallationStage)
  throw Error("install_only_and_pi_installation_stage_are_separate_invocations");
if ((values["pi-report"] || values["analysis-report"] || values["team-report"] || values["team-analysis-report"]) && !piInstallationStage)
  throw Error("installed_report_reuse_requires_pi_installation_stage");
if (values["team-analysis-report"] && !values["pi-team-analysis-installation-stage"])
  throw Error("team_analysis_report_requires_team_analysis_installation_stage");
if (values["team-analysis-report"] && values["pi-team-analysis-installation-stage"])
  throw Error("team_analysis_installation_requires_fresh_driver_execution");
try {
  if (
    (values["install-only"] || piInstallationStage) &&
    (values["published-directory"] || values["published-repository"] ||
      values["update-private-key"] || values["update-key-id"])
  )
    throw Error("pi_local_preview_stage_rejects_publication_and_update_signing");
  if (values["published-directory"] || values["published-repository"]) {
    if (
      !values["published-directory"] ||
      !values["published-repository"] ||
      values.manifest ||
      values.installed ||
      values["previous-installer"] ||
      values["update-private-key"]
    )
      throw Error(
        "published_installation_requires_reviewed_directory_repository_and_fresh_installation",
      );
    const index = await inspectTargetRelease(
      resolve(values["published-directory"]),
      {},
    );
    publication = await verifyPublishedTargetRelease({
      directory: resolve(values["published-directory"]),
      repository: values["published-repository"],
      identity: {
        sourceCommit: index.sourceCommit,
        publicTag: index.publicTag,
        version: index.version,
      },
      output: join(area, "published-download"),
    });
    await writeFile(
      join(area, "download-receipt.json"),
      JSON.stringify(publication, null, 2),
    );
    const asset = (role) =>
      index.assets.find(
        (item) =>
          item.target === `${process.platform}-${process.arch}` &&
          item.role === role,
      );
    values.manifest = join(publication.directory, asset("manifest").name);
    values.installer = join(publication.directory, asset("installer").name);
    values.profile = "release";
    values.version = index.version;
    values.tag = index.publicTag;
  }
  if (
    !!values.manifest !== !!values.installer ||
    (values.installed && !values.manifest)
  )
    throw Error("existing_package_requires_manifest_and_installer");
  if (values["previous-installer"] && !values["previous-manifest"])
    throw Error("previous_installer_manifest_required");
  if (values["previous-installer"] && process.platform !== "win32")
    throw Error(
      "native_platform_lifecycle_result_required_use_bound_results_not_windows_installer_automation",
    );
  if (
    values["previous-installer"] &&
    (values.installed || values["lifecycle-result"])
  )
    throw Error("choose_executed_lifecycle_or_bound_result");
  if (
    values["run-reinstall"] &&
    (process.platform !== "win32" ||
      !values["previous-installer"] ||
      values["reinstall-result"])
  )
    throw Error("reinstall_execution_requires_fresh_windows_lifecycle");
  if (
    values["install-only"] &&
    (!values.manifest || !values.installer || values.installed ||
      values["installation-receipt"])
  )
    throw Error("install_only_requires_explicit_artifacts_and_fresh_destination");
  if (
    piInstallationStage &&
    (!values.manifest || !values.installer || !values.installed ||
      !values["installation-receipt"])
  )
    throw Error("pi_installation_stage_requires_explicit_artifacts_install_and_receipt");
  const buildArgs = [
    process.platform,
    "--profile",
    values.profile,
    "--version",
    values.version,
    "--output",
    artifacts,
  ];
  if (values.tag) buildArgs.push("--tag", values.tag);
  if(values.profile === "candidate") buildArgs.push("--isolated-preview");
  if (values["release-config"])
    buildArgs.push("--release-config", values["release-config"]);
  if (!values.manifest) node("scripts/package-desktop.mjs", buildArgs);
  const manifestPath = values.manifest
    ? resolve(values.manifest)
    : join(artifacts, "candidate-manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const installer = values.installer
    ? resolve(values.installer)
    : join(artifacts, manifest.envelope.files[0].name);
  if (
    manifest.platform !== process.platform ||
    manifest.arch !== process.arch ||
    !manifest.envelope?.files?.some(
      (file) => file.sha256 === fileSha256(installer),
    )
  )
    throw Error("platform_package_binding_mismatch");
  if (
    manifest.profile !== values.profile ||
    (values.profile === "release" &&
      (manifest.version !== values.version ||
        manifest.publicTag !== values.tag))
  )
    throw Error("platform_distribution_profile_mismatch");
  if (values["install-only"]) {
    if (
      process.platform !== "win32" ||
      process.arch !== "x64" ||
      !values.manifest ||
      !values.installer ||
      values.installed ||
      values["installation-receipt"] ||
      values["previous-installer"] ||
      values["run-reinstall"] ||
      manifest.installationScope !== "isolated_preview" ||
      manifest.platform !== "win32" ||
      manifest.arch !== "x64" ||
      manifest.profile !== "candidate"
    )
      throw Error(
        "install_only_requires_explicit_windows_x64_local_preview_artifacts",
      );
    const installed = join(area, "installed");
    if (
      await access(installed).then(
        () => true,
        () => false,
      )
    )
      throw Error("fresh_isolated_installation_directory_required");
    const receiptPath = join(area, "installation.json");
    if (
      await access(receiptPath).then(
        () => true,
        () => false,
      )
    )
      throw Error("fresh_installation_receipt_required");
    const startedAt = new Date().toISOString();
    let installerExitCode = null;
    await new Promise((done, reject) => {
      const child = spawn(installer, ["/S", `/D=${installed}`], {
        windowsHide: true,
        windowsVerbatimArguments: true,
        stdio: "ignore",
      });
      child.once("error", reject);
      child.once("exit", (code) => {
        installerExitCode = code;
        code === 0 ? done() : reject(Error(`install_exit_${code}`));
      });
    });
    const completedAt = new Date().toISOString();
    const executable = join(installed, desktopExecutable(manifest, "win32"));
    if (
      installerExitCode !== 0 ||
      !(await access(executable).then(
        () => true,
        () => false,
      ))
    )
      throw Error("installer_exit_succeeded_without_installed_executable");
    const executorIdentity = execFileSync("whoami", [], {
      encoding: "utf8",
      windowsHide: true,
    }).trim();
    if (!executorIdentity) throw Error("installer_executor_identity_missing");
    const receipt = {
      sourceCommit: manifest.sourceCommit,
      installerSha256: fileSha256(installer),
      platform: process.platform,
      arch: process.arch,
      installed,
      verificationCommit: execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
        windowsHide: true,
      }).trim(),
      manifestSha256: fileSha256(manifestPath),
      executable: desktopExecutable(manifest, process.platform),
      installationScope: manifest.installationScope,
      installerExitCode,
      startedAt,
      completedAt,
      executorIdentity,
      kind: "actual_installer",
      nativeWizard: "not_established",
      acceptance: "installation_only_no_platform_or_ui_acceptance",
    };
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + "\n", {
      flag: "wx",
    });
    console.log(
      JSON.stringify({
        passed: true,
        result: "actual_installer_completed_only",
        installationReceipt: receiptPath,
        receiptSha256: fileSha256(receiptPath),
        installed,
        sourceCommit: manifest.sourceCommit,
        installerSha256: receipt.installerSha256,
      }),
    );
    return;
  }
  if (
    values["installation-receipt"] &&
    !piInstallationStage
  )
    throw Error("installation_receipt_requires_pi_installation_stage");
  if (
    piInstallationStage &&
    (!values.manifest || !values.installer || !values.installed ||
      !values["installation-receipt"] || values["previous-installer"] ||
      values["run-reinstall"] || process.platform !== "win32" ||
      process.arch !== "x64" || manifest.installationScope !== "isolated_preview" ||
      manifest.profile !== "candidate")
  )
    throw Error("pi_installation_stage_requires_bound_installed_windows_preview_and_receipt");
  if (!!values["update-private-key"] !== !!values["update-key-id"])
    throw Error("explicit_update_key_and_id_required");
  if (values["update-private-key"])
    node("scripts/sign-desktop-update.mjs", [
      "--manifest",
      manifestPath,
      "--installer",
      installer,
      "--private-key",
      resolve(values["update-private-key"]),
      "--key-id",
      values["update-key-id"],
      "--output",
      join(area, "update"),
    ]);
  if (values.manifest && !publication) {
    // Keep supplied artifacts available to the workflow uploader as well.
    await mkdir(artifacts, { recursive: true });
    const sums = (
      await readFile(join(dirname(manifestPath), "SHA256SUMS"), "utf8")
    )
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        const matched = /^([a-f0-9]{64})  ([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(
          line,
        );
        if (
          !matched ||
          fileSha256(join(dirname(manifestPath), matched[2])) !== matched[1]
        )
          throw Error("supplied_package_checksum_mismatch");
        return matched[2];
      });
    for (const file of ["SHA256SUMS", ...sums]) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(file))
        throw Error("package_asset_name_invalid");
      const source = join(dirname(manifestPath), file),
        destination = join(artifacts, file);
      if (source !== destination)
        await cp(source, destination, { force: false, errorOnExist: true });
    }
  }
  if (values["previous-installer"]) {
    const previous = JSON.parse(
      await readFile(resolve(values["previous-manifest"]), "utf8"),
    );
    if (
      previous.platform !== process.platform ||
      previous.arch !== process.arch ||
      !previous.envelope?.files?.some(
        (file) =>
          file.sha256 === fileSha256(resolve(values["previous-installer"])),
      )
    )
      throw Error("previous_package_binding_mismatch");
  }
  const installed = values.installed
    ? resolve(values.installed)
    : join(
        area,
      process.platform === "darwin" ? "installed/Sestina.app" : "installed",
      );
  let installationReceipt = null;
  let installationReceiptSha256 = null;
  if (piInstallationStage) {
    const installationReceiptPath = resolve(values["installation-receipt"]);
    installationReceipt = JSON.parse(
      await readFile(installationReceiptPath, "utf8"),
    );
    installationReceiptSha256 = fileSha256(installationReceiptPath);
    const sameInstallPath =
      resolve(installationReceipt.installed ?? "").toLowerCase() ===
      installed.toLowerCase();
    if (
      installationReceipt.kind !== "actual_installer" ||
      installationReceipt.acceptance !==
        "installation_only_no_platform_or_ui_acceptance" ||
      installationReceipt.installerExitCode !== 0 ||
      !installationReceipt.executorIdentity ||
      !sameInstallPath ||
      installationReceipt.sourceCommit !== manifest.sourceCommit ||
      installationReceipt.installerSha256 !== fileSha256(installer) ||
      installationReceipt.manifestSha256 !== fileSha256(manifestPath) ||
      installationReceipt.platform !== "win32" ||
      installationReceipt.arch !== "x64" ||
      installationReceipt.installationScope !== "isolated_preview" ||
      installationReceipt.executable !==
        desktopExecutable(manifest, "win32") ||
      !Number.isFinite(Date.parse(installationReceipt.startedAt)) ||
      !Number.isFinite(Date.parse(installationReceipt.completedAt)) ||
      Date.parse(installationReceipt.completedAt) <
        Date.parse(installationReceipt.startedAt)
    )
      throw Error("actual_installer_receipt_does_not_match_selected_package");
  }
  let lifecycle = values["lifecycle-result"];
  if (!values.installed) {
    const occupied = await access(installed).then(
      () => true,
      () => false,
    );
    if (occupied) throw Error("fresh_isolated_installation_directory_required");
  }
  const run = (command, args) =>
    execFileSync(command, args, { windowsHide: true, stdio: "inherit" });
  if (values.installed) {
    // The common artifact verifier rechecks the selected installation before use.
  } else if (process.platform === "win32" && values["previous-installer"]) {
    node(
      "node_modules/vite-node/vite-node.mjs",
      [
        "--config",
        "tests/post-0.2/vitest.foundation.config.ts",
        "tests/desktop/installed-lifecycle.ts",
      ],
      {
        ...process.env,
        SESTINA_UPGRADE_AREA: area,
        SESTINA_PREVIOUS_INSTALLER: resolve(values["previous-installer"]),
        SESTINA_UPGRADE_INSTALLER: installer,
        SESTINA_UPGRADE_MANIFEST: manifestPath,
      },
    );
    lifecycle = join(area, "lifecycle-result.json");
    if (values["run-reinstall"]) {
      node(
        "node_modules/vite-node/vite-node.mjs",
        [
          "--config",
          "tests/post-0.2/vitest.foundation.config.ts",
          "tests/desktop/installed-reinstall.ts",
        ],
        {
          ...process.env,
          SESTINA_UPGRADE_AREA: area,
          SESTINA_UPGRADE_INSTALLER: installer,
          SESTINA_UPGRADE_MANIFEST: manifestPath,
        },
      );
      values["reinstall-result"] = join(area, "reinstall-result.json");
    }
  } else if (process.platform === "win32") {
    await new Promise((done, reject) => {
      const child = spawn(installer, ["/S", `/D=${installed}`], {
        windowsHide: true,
        windowsVerbatimArguments: true,
        stdio: "ignore",
      });
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0 ? done() : reject(Error(`install_exit_${code}`)),
      );
    });
  } else if (process.platform === "darwin") {
    const mount = join(area, "dmg-mount");
    await mkdir(mount);
    run("hdiutil", [
      "attach",
      "-nobrowse",
      "-readonly",
      "-mountpoint",
      mount,
      installer,
    ]);
    try {
      await mkdir(join(area, "installed"));
      run("ditto", [join(mount, "Sestina.app"), installed]);
    } finally {
      run("hdiutil", ["detach", mount]);
    }
  } else {
    const extract = join(area, "appimage-extract");
    await mkdir(extract);
    await chmod(installer, 0o755);
    execFileSync(installer, ["--appimage-extract"], {
      cwd: extract,
      stdio: "ignore",
    });
    await cp(join(extract, "squashfs-root"), installed, {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
  }
  const installationEvidencePath =
    piInstallationStage &&
    resolve(values["installation-receipt"]).toLowerCase() ===
      join(area, "installation.json").toLowerCase()
      ? join(area, "installation-reverification.json")
      : join(area, "installation.json");
  await writeFile(
    installationEvidencePath,
    JSON.stringify(
      {
        sourceCommit: manifest.sourceCommit,
        installerSha256: fileSha256(installer),
        platform: process.platform,
        arch: process.arch,
        installed,
        verificationCommit: execFileSync("git", ["rev-parse", "HEAD"], {
          encoding: "utf8",
          windowsHide: true,
        }).trim(),
        manifestSha256: fileSha256(manifestPath),
        previousInstallerSha256: values["previous-installer"]
          ? fileSha256(resolve(values["previous-installer"]))
          : null,
        executable: desktopExecutable(manifest, process.platform),
        kind: values.installed
          ? "existing_installation_reverified"
          : process.platform === "linux"
            ? "actual_appimage_extraction"
            : "actual_installer",
        nativeWizard: "not_established",
        upgradeLifecycle: lifecycle
          ? "supplied_bound_result"
          : "not_established",
        ...(piInstallationStage
          ? {
              installationReceipt: resolve(values["installation-receipt"]),
              installationReceiptSha256,
              kind: "existing_installation_reverified_after_actual_installer_receipt",
            }
          : {}),
      },
      null,
      2,
    ),
  );
  if (publication) {
    // Recheck the downloaded installation and reuse the established research
    // journey fixture, without rerunning public/performance/visual acceptance.
    const artifactOutput = execFileSync(
      process.execPath,
      [
        resolve("scripts/verify-desktop-artifact.mjs"),
        installed,
        manifestPath,
        manifest.sourceCommit,
        installer,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    await writeFile(join(area, "published-artifact.log"), artifactOutput);
    const checked = JSON.parse(artifactOutput.trim().split(/\r?\n/).at(-1));
    if (
      !checked.passed ||
      checked.identity.sourceCommit !== manifest.sourceCommit
    )
      throw Error("published_installed_artifact_failed");
    const environment = {
      ...process.env,
      SESTINA_TEST_INSTALLED_EXECUTABLE: join(
        installed,
        desktopExecutable(manifest, process.platform),
      ),
      SESTINA_TARGET_OUTPUT: join(area, "published-journeys"),
    };
    delete environment.ELECTRON_RUN_AS_NODE;
    delete environment.SESTINA_TEST_ALLOW_DEVELOPMENT;
    node(
      "node_modules/vite-node/vite-node.mjs",
      [
        "--config",
        "tests/post-0.2/vitest.foundation.config.ts",
        "tests/desktop/installed-journeys.ts",
      ],
      environment,
    );
    const journeyPath = join(area, "published-journeys/result.json");
    const journeys = JSON.parse(await readFile(journeyPath, "utf8"));
    if (
      !journeys.passed ||
      journeys.identity.sourceCommit !== manifest.sourceCommit ||
      !journeys.cases.includes("offline-decision-restart-views")
    )
      throw Error("published_reopen_not_executed");
    await writeFile(
      join(area, "published-installation.json"),
      JSON.stringify(
        {
          passed: true,
          sourceCommit: manifest.sourceCommit,
          installerSha256: fileSha256(installer),
          platform: process.platform,
          arch: process.arch,
          verificationCommit: execFileSync("git", ["rev-parse", "HEAD"], {
            encoding: "utf8",
            windowsHide: true,
          }).trim(),
          installed,
          repository: publication.repository,
          tag: publication.tag,
          origin: "github_release_download",
          skipped: 0,
          todo: 0,
          cases: [
            "downloaded-package-installed",
            "installed-artifact-verified",
            "project-open-quit-reopen",
          ],
          evidence: [
            join(area, "download-receipt.json"),
            join(area, "installation.json"),
            join(area, "published-artifact.log"),
            journeyPath,
          ].map((path, index) => ({
            role: ["download", "installation", "artifact", "journeys"][index],
            path: relative(area, path).replaceAll("\\", "/"),
            sha256: fileSha256(path),
          })),
          nativeObservation: "separate_formal_acceptance_required",
        },
        null,
        2,
      ),
    );
  } else if (values["pi-team-analysis-installation-stage"]) {
    const executable = join(installed, desktopExecutable(manifest, process.platform));
    const artifactOutput = execFileSync(process.execPath, [
      resolve("scripts/verify-desktop-artifact.mjs"), installed, manifestPath,
      manifest.sourceCommit, installer,
    ], { encoding: "utf8", windowsHide: true });
    await writeFile(join(area, "installed-artifact-verification.json"), artifactOutput);
    const verified = JSON.parse(artifactOutput.trim().split(/\r?\n/).at(-1));
    if (!verified.passed || verified.identity.sourceCommit !== manifest.sourceCommit)
      throw Error("installed_artifact_not_verified");
    const script = "tests/agent-cycle/electron-windows-pi-team-analysis.mjs";
    const environment = { ...process.env, SESTINA_TEST_INSTALLED_EXECUTABLE: executable };
    delete environment.ELECTRON_RUN_AS_NODE;
    const reportPath = resolve(".tmp/agent-cycle/electron-windows-pi-team-analysis.json");
    await unlink(reportPath).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    node(script, [], environment);
    const report = JSON.parse(await readFile(reportPath, "utf8"));
    assertTeamAnalysisInstalledEvidence(report, {
      executable, sourceCommit: manifest.sourceCommit, version: manifest.version,
      maximumProjectSchema: verified.identity.maximumProjectSchema,
      piRuntime: verified.identity.windowsPiRuntime,
      scriptSha256: fileSha256(resolve(script)),
      syntheticSha256: fileSha256(resolve("tests/agent-cycle/synthetic-team-analysis.ts")),
    });
    const evidence = {
      passed: true, gate: "windows-pi-team-analysis-installation",
      sourceCommit: manifest.sourceCommit, installerSha256: fileSha256(installer),
      manifestSha256: fileSha256(manifestPath), installed,
      actualInstallerReceipt: { path: resolve(values["installation-receipt"]),
        sha256: installationReceiptSha256, ...installationReceipt },
      installedArtifact: verified.identity,
      teamAnalysis: { report: reportPath, reportSha256: fileSha256(reportPath),
        verificationScriptSha256: report.verificationScriptSha256,
        syntheticProtocolSha256: report.syntheticProtocolSha256,
        analysis: report.analysis, syntheticMethodError: report.syntheticMethodError,
        reviewId: report.reviewId, correctReviewApplied: report.correctReviewApplied,
        correctReviewReceiptId: report.correctReviewReceiptId,
        reopenedWithoutReplay: report.reopenedWithoutReplay,
        reopenedWithoutRecompute: report.reopenedWithoutRecompute,
        cancelledAnalysisStopped: report.cancelledAnalysisStopped,
        closedAnalysisStopped: report.closedAnalysisStopped, appearance: report.appearance },
      schema36Compatibility: report.schemaUpgrade, oldWriter: report.oldWriter,
      publicGate: "separate_required", realModel: "skipped_by_user",
      signing: "unsigned_local_preview", publication: "not_authorized",
    };
    await writeFile(join(area, "windows-pi-installation.json"),
      JSON.stringify(evidence, null, 2) + "\n", { flag: "wx" });
    console.log(JSON.stringify({ passed: true, gate: evidence.gate,
      sourceCommit: evidence.sourceCommit, report: join(area, "windows-pi-installation.json") }));
  } else if (values["pi-team-installation-stage"]) {
    const executable=join(installed,desktopExecutable(manifest,process.platform));
    const artifactOutput=execFileSync(process.execPath,[resolve('scripts/verify-desktop-artifact.mjs'),installed,manifestPath,manifest.sourceCommit,installer],{encoding:'utf8',windowsHide:true});
    await writeFile(join(area,'installed-artifact-verification.json'),artifactOutput);
    const verified=JSON.parse(artifactOutput.trim().split(/\r?\n/).at(-1)); if(!verified.passed||verified.identity.sourceCommit!==manifest.sourceCommit)throw Error('installed_artifact_not_verified');
    const environment={...process.env,SESTINA_TEST_INSTALLED_EXECUTABLE:executable}; delete environment.ELECTRON_RUN_AS_NODE;
    if(!values['team-report'])node('tests/agent-cycle/electron-windows-pi-team.mjs',[],environment);
    const reportPath=resolve(values['team-report']??'.tmp/agent-cycle/electron-windows-pi-team.json'), report=JSON.parse(await readFile(reportPath,'utf8'));
    if(report.syntheticProtocolSha256!==fileSha256(resolve('tests/agent-cycle/synthetic-team.ts'))||report.verificationScriptSha256!==fileSha256(resolve('tests/agent-cycle/electron-windows-pi-team.mjs'))||resolve(report.installedExecutable??'.')!==executable||report.packageIdentity?.sourceCommit!==manifest.sourceCommit||report.packageIdentity?.version!==manifest.version||!report.cleanup?.childExited)throw Error('installed_team_report_identity_mismatch');
    const runtime=verified.identity.windowsPiRuntime;
    if(!runtime||report.packageIdentity.runtime.runtimeManifestSha256!==runtime.manifestSha256||report.packageIdentity.runtime.runtimeIdentitySha256!==runtime.identitySha256||report.installedRuntime?.nodeSha256!==runtime.nodeSha256)throw Error('installed_team_runtime_changed');
    if(!report.passed||report.evidence!=='actual_installed_electron_real_pi_team_synthetic_only'||report.installation?.packaged!==true||report.installation?.graphicsFlags!=='installed_default_chromium_configuration'||report.installedRuntime?.source!=='installer_resources'||report.team?.mode!=='independent'||report.team?.tasks?.length!==3||report.team.tasks.some(t=>t.state!=='completed')||new Set(report.team.candidates.flatMap(c=>c.sources.map(s=>s.artifactId))).size!==2||new Set(report.team.candidates.filter(c=>c.agentId!=='coordinator').map(c=>c.verdict)).size!==2||!report.team.messages.some(m=>m.kind==='critique'&&m.disputeId)||!report.reviewId||!report.reopenedWithoutReplay||!report.cancelledSocketClosed||!report.closedSocketClosed||!report.closedRunId||!(report.closedRequestCount>1)||report.appearance?.length!==6||report.schemaUpgrade?.from!==34||report.schemaUpgrade?.to!==36||!report.schemaUpgrade.backupRestored||!report.schemaUpgrade.sourceDatabaseUnchanged||!report.oldWriter?.passed||report.oldWriter.databaseSha256Before!==report.oldWriter.databaseSha256After)throw Error('installed_team_evidence_incomplete');
    const evidence={passed:true,gate:'windows-pi-team-installation',sourceCommit:manifest.sourceCommit,installerSha256:fileSha256(installer),manifestSha256:fileSha256(manifestPath),installed,actualInstallerReceipt:{path:resolve(values['installation-receipt']),sha256:installationReceiptSha256,...installationReceipt},installedArtifact:verified.identity,team:{report:reportPath,reportSha256:fileSha256(reportPath),verificationScriptSha256:report.verificationScriptSha256,syntheticProtocolSha256:report.syntheticProtocolSha256,tasks:report.team.tasks,requests:report.requests.length,reviewId:report.reviewId,reopenedWithoutReplay:report.reopenedWithoutReplay,closedRunId:report.closedRunId,closedRequestCount:report.closedRequestCount,closedSocketClosed:report.closedSocketClosed,appearance:report.appearance},schema34Compatibility:report.schemaUpgrade,oldWriter:report.oldWriter,publicGate:'separate_required',realModel:'skipped_by_user',signing:'unsigned_local_preview',publication:'not_authorized'};
    await writeFile(join(area,'windows-pi-installation.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({passed:true,gate:evidence.gate,sourceCommit:evidence.sourceCommit,report:join(area,'windows-pi-installation.json')}));
  } else if (piInstallationStage) {
    const evidencePath = join(area, "windows-pi-installation.json");
    if (
      await access(evidencePath).then(
        () => true,
        () => false,
      )
    )
      throw Error("fresh_pi_installation_evidence_directory_required");
    const within = (parent, candidate) => {
      const rel = relative(parent, candidate);
      return rel === "" ||
        (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
    };
    const temporaryRoot = resolve(".tmp");
    const previousSchema33Project = resolve(
      values["previous-schema33-project"] ??
        ".tmp/agent-cycle/analysis-isolation-ui-FQYGDC/synthetic-project",
    );
    if (
      !within(temporaryRoot, previousSchema33Project) ||
      previousSchema33Project === temporaryRoot
    )
      throw Error("previous_schema33_fixture_must_remain_in_project_tmp");
    const previousSchema33ReportPath = join(
      dirname(previousSchema33Project),
      "report.json",
    );
    const previousSchema33Report = JSON.parse(
      await readFile(previousSchema33ReportPath, "utf8"),
    );
    if (
      !previousSchema33Report.passed ||
      resolve(previousSchema33Report.project) !== previousSchema33Project ||
      previousSchema33Report.schemaUpgrade?.to !== 33
    )
      throw Error("previous_local_preview_schema33_evidence_invalid");
    const previousSchema33Database = join(
      previousSchema33Project,
      ".sestina/state.sqlite",
    );
    const previousSchema33DatabaseSha256 = fileSha256(
      previousSchema33Database,
    );
    const previousSchema33OriginalSha256 = previousSchema33DatabaseSha256;

    const oldWriterReportPath = resolve(
      ".tmp/windows-pi-old-writer-VXyAXy/report.json",
    );
    const oldWriterReport = JSON.parse(
      await readFile(oldWriterReportPath, "utf8"),
    );
    if (
      !oldWriterReport.passed ||
      oldWriterReport.source !==
        "actual existing local-preview 44bcfaf6 schema33 writer"
    )
      throw Error("schema33_old_writer_rejection_evidence_invalid");
    const oldWriterDatabase = join(
      resolve(oldWriterReport.project),
      ".sestina/state.sqlite",
    );
    const oldWriterDatabaseSha256Before = fileSha256(oldWriterDatabase);
    if (oldWriterDatabaseSha256Before !== oldWriterReport.databaseSha256)
      throw Error("schema33_old_writer_source_changed_since_acceptance");

    const executable = join(
      installed,
      desktopExecutable(manifest, process.platform),
    );
    const environment = {
      ...process.env,
      SESTINA_TEST_INSTALLED_EXECUTABLE: executable,
    };
    delete environment.ELECTRON_RUN_AS_NODE;
    delete environment.SESTINA_TEST_ALLOW_DEVELOPMENT;
    delete environment.SESTINA_TEST_SOFTWARE_DRAWING;
    for (const key of [
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "GEMINI_API_KEY",
      "PI_API_KEY",
      "HTTP_PROXY",
      "HTTPS_PROXY",
      "ALL_PROXY",
      "NO_PROXY",
      "http_proxy",
      "https_proxy",
      "all_proxy",
      "no_proxy",
    ])
      delete environment[key];

    const artifactOutput = execFileSync(
      process.execPath,
      [
        resolve("scripts/verify-desktop-artifact.mjs"),
        installed,
        manifestPath,
        manifest.sourceCommit,
        installer,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    await writeFile(join(area, "installed-artifact-verification.json"), artifactOutput);
    const verifiedArtifact = JSON.parse(
      artifactOutput.trim().split(/\r?\n/).at(-1),
    );
    if (
      !verifiedArtifact.passed ||
      verifiedArtifact.identity.sourceCommit !== manifest.sourceCommit ||
      !verifiedArtifact.identity.windowsPiRuntime
    )
      throw Error("installed_windows_pi_artifact_not_verified");

    const assertReportBinding = (report, script) => {
      if (report.verificationScriptSha256 !== fileSha256(resolve(script)) ||
          resolve(report.installedExecutable ?? ".") !== executable ||
          report.packageIdentity?.sourceCommit !== manifest.sourceCommit ||
          report.packageIdentity?.version !== manifest.version ||
          report.installation?.version !== manifest.version ||
          report.cleanup?.childExited !== true)
        throw Error("installed_report_source_or_runtime_binding_mismatch");
    };
    if (!values["pi-report"])
      node("tests/agent-cycle/electron-windows-pi.mjs", [], environment);
    const piReportPath = resolve(values["pi-report"] ?? ".tmp/agent-cycle/electron-windows-pi.json");
    const piReport = JSON.parse(await readFile(piReportPath, "utf8"));
    assertReportBinding(piReport, "tests/agent-cycle/electron-windows-pi.mjs");
    if (piReport.packageIdentity?.runtime?.runtimeManifestSha256 !== verifiedArtifact.identity.windowsPiRuntime.manifestSha256 ||
        piReport.packageIdentity?.runtime?.runtimeIdentitySha256 !== verifiedArtifact.identity.windowsPiRuntime.identitySha256 ||
        piReport.installedRuntime?.nodeSha256 !== verifiedArtifact.identity.windowsPiRuntime.nodeSha256)
      throw Error("installed_pi_report_runtime_bytes_changed");
    if (
      !piReport.passed ||
      piReport.evidence !==
        "actual_installed_electron_real_pi_local_synthetic_only" ||
      piReport.installation?.packaged !== true ||
      piReport.installation?.graphicsFlags !==
        "installed_default_chromium_configuration" ||
      piReport.installedRuntime?.source !== "installer_resources" ||
      piReport.installedRuntime?.relativeRoot !== "native/windows-pi" ||
      piReport.requests?.length !== 3 ||
      piReport.approvedRequests?.length !== 3 ||
      JSON.stringify(piReport.requests) !==
        JSON.stringify(piReport.approvedRequests) ||
      piReport.completedRun == null ||
      piReport.reviewId == null ||
      piReport.reviewSnapshot?.status !== "draft" ||
      piReport.hostCapability?.version !== "0.99.1" ||
      piReport.hostCapability?.start?.support !== "supported" ||
      piReport.hostCapability?.start?.evidence !== "probed_synthetic" ||
      piReport.requestEvidence?.cancelledRequestSocketClosed !== true ||
      piReport.requestEvidence?.interruptedUsageUnknown !== true ||
      piReport.screenshots?.length < 10 ||
      piReport.appearance?.filter((item) => item.textPercent === 200).length !== 6
    )
      throw Error("installed_windows_pi_ui_evidence_incomplete");

    const analysisEnvironment = {
      ...environment,
      SESTINA_TEST_PREVIOUS_SCHEMA33_PROJECT: previousSchema33Project,
    };
    if (!values["analysis-report"])
      node(
        "tests/agent-cycle/electron-analysis-isolation.mjs",
        ["--representative"],
        analysisEnvironment,
      );
    const analysisReportPath = resolve(
      values["analysis-report"] ?? ".tmp/agent-cycle/electron-analysis-isolation.json",
    );
    const analysisReport = JSON.parse(
      await readFile(analysisReportPath, "utf8"),
    );
    assertReportBinding(analysisReport, "tests/agent-cycle/electron-analysis-isolation.mjs");
    if (analysisReport.build?.mainSha256 !== manifest.files.find(item => item.path === "dist/main.cjs")?.sha256 ||
        analysisReport.build?.assetsSha256 !== manifest.files.find(item => item.path === "dist/assets.json")?.sha256)
      throw Error("installed_analysis_report_application_bytes_changed");
    if (
      !analysisReport.passed ||
      analysisReport.evidence !== "actual_installed_electron_synthetic_only" ||
      analysisReport.installation?.packaged !== true ||
      analysisReport.runs?.length !== 1 ||
      analysisReport.providerRequests !== 0 ||
      analysisReport.schemaUpgrade?.from !== 33 ||
      analysisReport.schemaUpgrade?.to !== 36 ||
      analysisReport.schemaUpgrade?.backupPresent !== true ||
      analysisReport.schemaUpgrade?.backupRestored !== true ||
      analysisReport.schemaUpgrade?.source !== previousSchema33Project ||
      analysisReport.schemaUpgrade?.sourceDatabaseSha256 !== previousSchema33OriginalSha256 ||
      analysisReport.schemaUpgrade?.sourceDatabaseUnchanged !== true
    )
      throw Error("installed_analysis_or_schema33_compatibility_evidence_incomplete");

    const oldWriterDatabaseSha256After = fileSha256(oldWriterDatabase);
    const previousSchema33DatabaseSha256After = fileSha256(
      previousSchema33Database,
    );
    if (
      oldWriterDatabaseSha256After !== oldWriterDatabaseSha256Before ||
      previousSchema33DatabaseSha256After !== previousSchema33OriginalSha256
    )
      throw Error("compatibility_source_fixture_was_modified");
    const evidence = {
      passed: true,
      gate: "windows-pi-installation",
      sourceCommit: manifest.sourceCommit,
      installerSha256: fileSha256(installer),
      manifestSha256: fileSha256(manifestPath),
      installed,
      verificationCommit: execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
        windowsHide: true,
      }).trim(),
      actualInstallerReceipt: {
        path: resolve(values["installation-receipt"]),
        sha256: installationReceiptSha256,
        kind: installationReceipt.kind,
        executorIdentity: installationReceipt.executorIdentity,
        installerExitCode: installationReceipt.installerExitCode,
        startedAt: installationReceipt.startedAt,
        completedAt: installationReceipt.completedAt,
      },
      installedArtifact: {
        sourceCommit: verifiedArtifact.identity.sourceCommit,
        piRuntime: verifiedArtifact.identity.windowsPiRuntime,
        verificationReport: relative(area, join(area, "installed-artifact-verification.json")),
      },
      installedPi: {
        report: piReportPath,
        reportSha256: fileSha256(piReportPath),
        verificationScriptSha256: piReport.verificationScriptSha256,
        evidence: piReport.evidence,
        root: piReport.installedRuntime.relativeRoot,
        entry: piReport.installedRuntime.relativeEntry,
        runtimeFilesVerified: piReport.installedRuntime.filesVerified,
        piVersion: piReport.packageIdentity.runtime.piVersion,
        nodeVersion: piReport.packageIdentity.runtime.nodeVersion,
        source: "actual_installer_resources",
        requests: piReport.requests.length,
        approvedRequests: piReport.approvedRequests.length,
        completedRun: piReport.completedRun,
        cancelledRun: piReport.cancelledRun,
        interruptedRun: piReport.interruptedRun,
        reviewId: piReport.reviewId,
        requestEvidence: piReport.requestEvidence,
        screenshots: piReport.screenshots.length,
      },
      representativeOfflineAnalysis: {
        report: analysisReportPath,
        reportSha256: fileSha256(analysisReportPath),
        verificationScriptSha256: analysisReport.verificationScriptSha256,
        runs: analysisReport.runs.length,
        providerRequests: analysisReport.providerRequests,
        evidence: analysisReport.evidence,
      },
      schema33Compatibility: {
        from: 33,
        to: 36,
        priorProject: previousSchema33Project,
        sourceDatabaseSha256Before: previousSchema33OriginalSha256,
        sourceDatabaseSha256After: previousSchema33DatabaseSha256After,
        backupPresent: analysisReport.schemaUpgrade.backupPresent,
        backupRestored: analysisReport.schemaUpgrade.backupRestored,
        sourceDatabaseUnchanged:
          analysisReport.schemaUpgrade.sourceDatabaseUnchanged,
        oldWriterRejection: {
          source: oldWriterReport.source,
          project: oldWriterReport.project,
          reportSha256: fileSha256(oldWriterReportPath),
          databaseSha256Before: oldWriterDatabaseSha256Before,
          databaseSha256After: oldWriterDatabaseSha256After,
          rejectedWithoutModification: true,
        },
      },
      reverifiedInstallation: {
        path: installationEvidencePath,
        sha256: fileSha256(installationEvidencePath),
        kind: "existing_installation_reverified_after_actual_installer_receipt",
      },
      publicGate: "separate_required",
      publication: "not_authorized",
    };
    await writeFile(evidencePath, JSON.stringify(evidence, null, 2) + "\n", {
      flag: "wx",
    });
  } else {
    const args = [
      "--phase",
      "final",
      "--manifest",
      manifestPath,
      "--installed",
      installed,
      "--installer",
      installer,
      "--output",
      join(area, "verification"),
    ];
    args.push(
      ...desktopEvidenceArguments({ ...values, "lifecycle-result": lifecycle }),
    );
    node("scripts/run-target-gates.mjs", args, {
      ...process.env,
      SESTINA_RELEASE_CONFIG: values["release-config"] ?? "",
    });
  }
} catch (error) {
  await writeFile(
    join(area, "platform-failure.json"),
    JSON.stringify(
      {
        platform: process.platform,
        arch: process.arch,
        localPassed: false,
        formalAcceptance: "not_established",
        published: false,
        error: String(error),
      },
      null,
      2,
    ),
  );
  throw error;
}
}

await main();
