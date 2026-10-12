import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
const { assertTeamAnalysisInstalledEvidence } = await import("../../scripts/lib/team-analysis-evidence.mjs") as {
  assertTeamAnalysisInstalledEvidence: (report: unknown, binding: unknown) => void;
};

it("recognizes the team analysis installation gate and requires a bound real installation", () => {
  const result = spawnSync(process.execPath, [
    "scripts/run-desktop-platform.mjs", "--pi-team-analysis-installation-stage",
    "--output", ".tmp/team-analysis-gate-red",
  ], { encoding: "utf8", windowsHide: true });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("pi_installation_stage_requires_explicit_artifacts_install_and_receipt");
  expect(result.stderr).not.toContain("Unknown option");
});

it("does not allow analysis report reuse without the analysis installation gate", () => {
  const result = spawnSync(process.execPath, [
    "scripts/run-desktop-platform.mjs", "--team-analysis-report", "synthetic.json",
    "--output", ".tmp/team-analysis-gate-red",
  ], { encoding: "utf8", windowsHide: true });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("installed_report_reuse_requires_pi_installation_stage");
});

it("requires a fresh driver execution even when an installation report is supplied", () => {
  const result = spawnSync(process.execPath, [
    "scripts/run-desktop-platform.mjs", "--pi-team-analysis-installation-stage",
    "--team-analysis-report", "synthetic.json",
    "--output", ".tmp/team-analysis-gate-red",
  ], { encoding: "utf8", windowsHide: true });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("team_analysis_installation_requires_fresh_driver_execution");
});

// Synthetic receipt shapes only; these tests do not establish native acceptance.
const binding = {
  executable: "D:/synthetic-installed/Sestina.exe", sourceCommit: "a".repeat(40),
  version: "0.3.0-g10.synthetic", maximumProjectSchema: 38,
  piRuntime: { manifestSha256: "b".repeat(64), identitySha256: "c".repeat(64), nodeSha256: "d".repeat(64) },
  scriptSha256: "e".repeat(64), syntheticSha256: "f".repeat(64),
};
const receipt = () => ({
  passed: true, verificationScriptSha256: binding.scriptSha256,
  syntheticProtocolSha256: binding.syntheticSha256, installedExecutable: binding.executable,
  packageIdentity: { sourceCommit: binding.sourceCommit, version: binding.version,
    runtime: { runtimeManifestSha256: binding.piRuntime.manifestSha256,
      runtimeIdentitySha256: binding.piRuntime.identitySha256 } },
  cleanup: { childExited: true, closeWindowQuiesced: true },
  closeActiveCleanup: { childExited: true, closeWindowQuiesced: true },
  installedRuntime: { source: "installer_resources", nodeSha256: binding.piRuntime.nodeSha256 },
  evidence: "actual_installed_electron_real_pi_team_analysis_synthetic_only",
  installation: { packaged: true, graphicsFlags: "installed_default_chromium_configuration" },
  installedPython: { source: "installer_resources", verified: true },
  analysis: { executionCount: 1, planId: "analysis_synthetic", ownerTaskId: "g1:owner",
    ownerAgentId: "worker:owner", reviewerReadCode: true, reviewerReadResult: true,
    coordinatorArtifactRefs: true, jobCompleted: true },
  reviewId: "review_synthetic", correctReviewApplied: true,
  correctReviewReceiptId: "receipt_synthetic",
  reopenedWithoutReplay: true, reopenedWithoutRecompute: true,
  cancelledAnalysisStopped: true, closedAnalysisStopped: true,
  appearance: ["en", "zh-CN"].flatMap((locale) =>
    ["light", "dark", "high-contrast"].map((theme) => ({
      locale, theme, screenshot: fileURLToPath(import.meta.url),
      desktopWidths: [1100, 1440], keyboard: true, longContent: true,
      text200Percent: true,
    })),
  ),
  syntheticMethodError: { label: "synthetic_method_error", executionCount: 1,
    issueCandidatePreserved: true, disagreementPreserved: true, reviewPending: true,
    formalResultUnchanged: true },
  schemaUpgrade: { from: 36, to: 38, backupRestored: true, sourceDatabaseUnchanged: true },
  oldWriter: { passed: true, databaseSha256Before: "1".repeat(64), databaseSha256After: "1".repeat(64) },
});

it("rejects an old successful team chat report as evidence for installed analysis", () => {
  const report = receipt();
  report.evidence = "actual_installed_electron_real_pi_team_synthetic_only";
  expect(() => { assertTeamAnalysisInstalledEvidence(report, binding); }).toThrow("evidence_incomplete");
  expect(() => { assertTeamAnalysisInstalledEvidence(receipt(), binding); }).not.toThrow();
});

it("requires application quiesce before accepting a closed analysis window", () => {
  const report = receipt(); report.closeActiveCleanup.closeWindowQuiesced = false;
  expect(() => { assertTeamAnalysisInstalledEvidence(report, binding); }).toThrow("identity_mismatch");
  const missing = { ...receipt(), closeActiveCleanup: { childExited: true } };
  expect(() => { assertTeamAnalysisInstalledEvidence(missing, binding); }).toThrow("identity_mismatch");
});

it("retains the verified active-close receipt after later ordinary window closures", () => {
  const report = receipt(); report.cleanup.closeWindowQuiesced = false;
  expect(() => { assertTeamAnalysisInstalledEvidence(report, binding); }).not.toThrow();
  report.cleanup.childExited = false;
  expect(() => { assertTeamAnalysisInstalledEvidence(report, binding); }).toThrow("identity_mismatch");
});

it.each(["reviewerReadCode", "reviewerReadResult", "coordinatorArtifactRefs", "jobCompleted"] as const)(
  "requires actual analysis evidence for %s", (field) => {
    const report = receipt(); report.analysis[field] = false;
    expect(() => { assertTeamAnalysisInstalledEvidence(report, binding); }).toThrow("evidence_incomplete");
  },
);

it("rejects recompute on reopen and loss of the synthetic method dispute", () => {
  const replay = receipt(); replay.reopenedWithoutRecompute = false;
  expect(() => { assertTeamAnalysisInstalledEvidence(replay, binding); }).toThrow("evidence_incomplete");
  const dispute = receipt(); dispute.syntheticMethodError.disagreementPreserved = false;
  expect(() => { assertTeamAnalysisInstalledEvidence(dispute, binding); }).toThrow("evidence_incomplete");
  const undecided = receipt(); undecided.correctReviewApplied = false;
  expect(() => { assertTeamAnalysisInstalledEvidence(undecided, binding); }).toThrow("evidence_incomplete");
  const changedWriter = receipt(); changedWriter.oldWriter.databaseSha256After = "2".repeat(64);
  expect(() => { assertTeamAnalysisInstalledEvidence(changedWriter, binding); }).toThrow("compatibility_incomplete");
  const staleScript = receipt(); staleScript.verificationScriptSha256 = "0".repeat(64);
  expect(() => { assertTeamAnalysisInstalledEvidence(staleScript, binding); }).toThrow("identity_mismatch");
});

it("requires both locale and theme coverage and actual appearance evidence", () => {
  const duplicate = receipt(); duplicate.appearance[1] = { ...duplicate.appearance[0] };
  expect(() => { assertTeamAnalysisInstalledEvidence(duplicate, binding); }).toThrow("appearance_incomplete");
  const missingScreenshot = receipt(); missingScreenshot.appearance[0].screenshot = "missing-synthetic-image.png";
  expect(() => { assertTeamAnalysisInstalledEvidence(missingScreenshot, binding); }).toThrow("appearance_incomplete");
  const narrow = receipt(); narrow.appearance.forEach((item) => { item.desktopWidths = [1440]; });
  expect(() => { assertTeamAnalysisInstalledEvidence(narrow, binding); }).toThrow("appearance_incomplete");
});
