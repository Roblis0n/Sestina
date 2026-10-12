import { resolve } from "node:path";
import { existsSync } from "node:fs";

// This receipt proves the local synthetic engineering path, not research quality.
export function assertTeamAnalysisInstalledEvidence(report, binding) {
  const runtime = binding.piRuntime;
  if (
    report.verificationScriptSha256 !== binding.scriptSha256 ||
    report.syntheticProtocolSha256 !== binding.syntheticSha256 ||
    resolve(report.installedExecutable ?? ".") !== resolve(binding.executable) ||
    report.packageIdentity?.sourceCommit !== binding.sourceCommit ||
    report.packageIdentity?.version !== binding.version ||
    report.cleanup?.childExited !== true ||
    report.closeActiveCleanup?.childExited !== true ||
    report.closeActiveCleanup?.closeWindowQuiesced !== true || !runtime ||
    report.packageIdentity?.runtime?.runtimeManifestSha256 !== runtime.manifestSha256 ||
    report.packageIdentity?.runtime?.runtimeIdentitySha256 !== runtime.identitySha256 ||
    report.installedRuntime?.nodeSha256 !== runtime.nodeSha256
  ) throw Error("installed_team_analysis_report_identity_mismatch");
  if (
    !report.passed ||
    report.evidence !== "actual_installed_electron_real_pi_team_analysis_synthetic_only" ||
    report.installation?.packaged !== true ||
    report.installation?.graphicsFlags !== "installed_default_chromium_configuration" ||
    report.installedRuntime?.source !== "installer_resources" ||
    report.installedPython?.source !== "installer_resources" ||
    report.installedPython?.verified !== true ||
    report.analysis?.executionCount !== 1 || !report.analysis?.planId ||
    !report.analysis?.ownerTaskId || !report.analysis?.ownerAgentId ||
    report.analysis?.reviewerReadCode !== true ||
    report.analysis?.reviewerReadResult !== true ||
    report.analysis?.coordinatorArtifactRefs !== true ||
    report.analysis?.jobCompleted !== true || !report.reviewId ||
    report.correctReviewApplied !== true || !report.correctReviewReceiptId ||
    report.reopenedWithoutReplay !== true || report.reopenedWithoutRecompute !== true ||
    report.cancelledAnalysisStopped !== true || report.closedAnalysisStopped !== true ||
    report.appearance?.length !== 6 ||
    report.syntheticMethodError?.label !== "synthetic_method_error" ||
    report.syntheticMethodError?.executionCount !== 1 ||
    report.syntheticMethodError?.issueCandidatePreserved !== true ||
    report.syntheticMethodError?.disagreementPreserved !== true ||
    report.syntheticMethodError?.reviewPending !== true ||
    report.syntheticMethodError?.formalResultUnchanged !== true
  ) throw Error("installed_team_analysis_evidence_incomplete");
  const appearancePairs = new Set();
  const widths = new Set();
  for (const item of report.appearance) {
    if (
      !["en", "zh-CN"].includes(item.locale) ||
      !["light", "dark", "high-contrast"].includes(item.theme) ||
      typeof item.screenshot !== "string" || !existsSync(item.screenshot) ||
      !Array.isArray(item.desktopWidths) ||
      !item.desktopWidths.some((width) => width === 1100 || width === 1440) ||
      item.keyboard !== true || item.longContent !== true || item.text200Percent !== true
    ) throw Error("installed_team_analysis_appearance_incomplete");
    appearancePairs.add(`${item.locale}:${item.theme}`);
    for (const width of item.desktopWidths) widths.add(width);
  }
  if (appearancePairs.size !== 6 || !widths.has(1100) || !widths.has(1440))
    throw Error("installed_team_analysis_appearance_incomplete");
  if (
    report.schemaUpgrade?.from !== 36 ||
    report.schemaUpgrade?.to !== binding.maximumProjectSchema ||
    report.schemaUpgrade?.backupRestored !== true ||
    report.schemaUpgrade?.sourceDatabaseUnchanged !== true ||
    report.oldWriter?.passed !== true ||
    !report.oldWriter?.databaseSha256Before ||
    report.oldWriter.databaseSha256Before !== report.oldWriter.databaseSha256After
  ) throw Error("installed_team_analysis_compatibility_incomplete");
}
