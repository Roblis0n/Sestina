import { decodeLocalJson } from "./kernel-dto.js";
import {
  decodeAnalysisMethod,
  type WorkflowInputDto,
  type AnalysisMethodDto,
} from "./workflow-dto.js";
import type { AgentScopeDto } from "./agent-dto.js";

export const resultsMetrics = [
  "inputRows",
  "uniqueRows",
  "duplicateRows",
  "missingValueRows",
  "nonmissingRows",
  "sum",
  "mean",
  "minimum",
  "maximum",
  "median",
  "sampleStandardDeviation",
  "meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper",
] as const;
const contrastMetrics = new Set<string>(["meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"]);
const v2OnlyMetrics = new Set<string>([
  "minimum",
  "maximum",
  "median",
  "sampleStandardDeviation",
]);
export const resultsMetricsForMethod = (method: AnalysisMethodDto) =>
  resultsMetrics.filter((metric) => method.id === "welch-two-sample"
    ? !["minimum", "maximum", "median"].includes(metric)
    : !contrastMetrics.has(metric) && (method.version === "2.0.0" || !v2OnlyMetrics.has(metric)));
export type ResultsSourceRefDto = Record<string, unknown> & {
  sourceKind: "analysis-job" | "pi-analysis-job";
  runId: string;
  jobAttemptId: string;
  executionIdentity: string;
  input?: { digest: string };
  output: { candidateId: string; name: string; digest: string; bytes: number };
};
export interface ResultsPreparationCommitmentDto {
  version: "1.0.0";
  confirmationDigest: string;
  sourceDigest: string;
  snapshotDigest: string;
}
export interface ResultsSourceDto {
  sourceId: string;
  ref: ResultsSourceRefDto;
  status: "completed" | "partial";
  projectionDigest?: string;
  method: AnalysisMethodDto;
  preparationCommitment?: ResultsPreparationCommitmentDto;
  dataDictionary: Record<string, string>;
  statistics: Record<string, unknown> & {
    groups: { group: string | null; [key: string]: unknown }[];
    welch?: WelchStatisticsDto;
  };
  coverage: {
    processedRows: number;
    inputRows: number;
    unprocessedRows: number;
  };
  notes: string[];
}
export interface WelchStatisticsDto {
  schemaVersion: "1.0.0";
  algorithm: "sestina-welch/1.0.0";
  referenceGroup: string;
  comparisonGroup: string;
  status: "estimable" | "not_estimable";
  reason: "insufficient_sample" | "both_zero_variance" | "numerical_failure" | null;
  estimate: number | null;
  standardError: number | null;
  degreesOfFreedom: number | null;
  t: number | null;
  pTwoSided: number | null;
  ci95: { lower: number | null; upper: number | null };
  sampleFlow: { inputRows: number; selectedRows: number; unselectedRows: number; missingValueRows: number; referenceValidRows: number; comparisonValidRows: number; unitCheck: "checked" | "not_provided" };
}
export interface ResultsSourcesDto {
  sources: ResultsSourceDto[];
  localDrafts?: { runId: string; candidateId: string; draftId: string | null; sourceId: string; writingGoal: string; version: number }[];
  unavailableLocalDrafts?: { runId: string; candidateId: string | null; reason: string }[];
}
export interface ResultsInputDto {
  workflow: WorkflowInputDto;
  materials?: AgentScopeDto["materials"];
  sources: ResultsSourceDto[];
  outboundContext?: unknown;
}
export interface ResultsBlockDto {
  id: string;
  kind: "table" | "observation" | "interpretation" | "limitations";
  text: string;
  modelText: string;
  selected: boolean;
  updateStatus: string;
  bindingIds: string[];
  bindingStatus: "verified" | "needs_calibration" | "unverified";
}
export interface ResultsBindingDto {
  id: string;
  sourceId: string;
  metric: string;
  group: string | null;
  groupKind?: "missing";
  contrast?: { referenceGroup: string; comparisonGroup: string };
  rawValue: number | null;
  displayValue: string | null;
  [key: string]: unknown;
}
export function resultsBindingRowKey(binding: ResultsBindingDto): string {
  return binding.contrast
    ? JSON.stringify(["contrast", binding.contrast.referenceGroup, binding.contrast.comparisonGroup])
    : JSON.stringify([binding.groupKind === "missing" ? "missing" : binding.group === null ? "overall" : "group", binding.group]);
}
export interface ResultsViewDto {
  format: "sestina-results-draft";
  schemaVersion: "1.0.0";
  runId: string;
  candidateId: string;
  draftId: string | null;
  version: number;
  previewHash: string;
  sources: ResultsSourceDto[];
  conditions: unknown;
  sourceStates?: {
    sourceId: string;
    status: "current" | "needs_new_result" | "new_result_available";
    inputArtifactId: string;
    boundRevisionId: string;
    currentRevisionId: string | null;
    availableSourceIds: string[];
    reason: string;
  }[];
  bindings: ResultsBindingDto[];
  blocks: ResultsBlockDto[];
  markdown: string;
  adopted: { artifactId: string; revisionId: string; current: boolean }[];
  comparison?: ResultsComparisonDto["comparison"] | null;
  updateBlockIds?: string[];
  comparisonTarget?: { artifactId: string; revisionId: string } | null;
  baselineMarkdown?: string;
}
export interface ResultsComparisonDto {
  base: ResultsViewDto;
  comparison: {
    comparisonId: string;
    oldSource: ResultsSourceDto;
    newSource: ResultsSourceDto;
    conditionDiffs: unknown[];
    metricDiffs: unknown[];
    tableStatus: string;
    impacts: {
      blockId: string;
      status: string;
      reason: string;
      defaultSelected: boolean;
    }[];
    updateChoices: string[];
    coherentBlockIds: string[];
  };
}
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw Error("invalid_results_projection");
  return v as Record<string, unknown>;
};
const isDigest = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const descriptiveMetricNames = [
  "minimum",
  "maximum",
  "median",
  "sampleStandardDeviation",
] as const;
const decodeStatistics = (raw: unknown, method: AnalysisMethodDto) => {
  const stats = record(raw);
  if (
    stats.schemaVersion !== "1.0.0" ||
    stats.methodVersion !== method.version ||
    !Array.isArray(stats.groups)
  ) throw Error("invalid_results_projection");
  if (method.id === "welch-two-sample") {
    const w = record(stats.welch), ci = record(w.ci95), flow = record(w.sampleFlow);
    const groups = stats.groups.map(record);
    const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
    const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
    const values = [w.estimate, w.standardError, w.degreesOfFreedom, w.t, w.pTwoSided, ci.lower, ci.upper];
    if (w.schemaVersion !== "1.0.0" || w.algorithm !== method.algorithm || w.referenceGroup !== method.comparison.referenceGroup ||
      w.comparisonGroup !== method.comparison.comparisonGroup || groups.length !== 2 || groups[0]?.group !== w.referenceGroup || groups[1]?.group !== w.comparisonGroup ||
      !["estimable", "not_estimable"].includes(String(w.status)) ||
      ![flow.inputRows, flow.selectedRows, flow.unselectedRows, flow.missingValueRows, flow.referenceValidRows, flow.comparisonValidRows].every(count) ||
      Number(flow.selectedRows) + Number(flow.unselectedRows) !== Number(flow.inputRows) ||
      Number(flow.referenceValidRows) + Number(flow.comparisonValidRows) + Number(flow.missingValueRows) !== Number(flow.selectedRows) ||
      !["checked", "not_provided"].includes(String(flow.unitCheck)) ||
      (method.variables.subject === null) !== (flow.unitCheck === "not_provided") ||
      groups.some((group, index) => !count(group.nonmissingRows) || Number(group.nonmissingRows) !== Number(index === 0 ? flow.referenceValidRows : flow.comparisonValidRows) ||
        !(group.mean === null || finite(group.mean)) || !(group.sampleStandardDeviation === null || (finite(group.sampleStandardDeviation) && group.sampleStandardDeviation >= 0)))
    ) throw Error("invalid_results_projection");
    if (w.status === "estimable") {
      if (w.reason !== null || !values.every(finite) || Number(w.standardError) <= 0 || Number(w.degreesOfFreedom) <= 0 ||
        Number(w.pTwoSided) <= 0 || Number(w.pTwoSided) > 1 || Number(ci.lower) > Number(w.estimate) || Number(ci.upper) < Number(w.estimate))
        throw Error("invalid_results_projection");
    } else if (!["insufficient_sample", "both_zero_variance", "numerical_failure"].includes(String(w.reason)) || values.some((value) => value !== null)) {
      throw Error("invalid_results_projection");
    }
    return stats;
  }
  if (stats.welch !== undefined) throw Error("invalid_results_projection");
  const checkMetrics = (item: Record<string, unknown>) => {
    const undefinedMetrics = item.undefinedMetrics === undefined
      ? {}
      : record(item.undefinedMetrics);
    if (Object.keys(undefinedMetrics).some((metric) => !v2OnlyMetrics.has(metric)))
      throw Error("invalid_results_projection");
    for (const metric of descriptiveMetricNames) {
      const value = item[metric], reason = undefinedMetrics[metric];
      if (method.version === "1.0.0") {
        if (value !== undefined || reason !== undefined)
          throw Error("invalid_results_projection");
        continue;
      }
      if (
        (value !== null && (typeof value !== "number" || !Number.isFinite(value))) ||
        (value === null && !["no_valid_values", "requires_at_least_two_values"].includes(String(reason))) ||
        (value !== null && reason !== undefined)
      ) throw Error("invalid_results_projection");
    }
    if (Object.keys(undefinedMetrics).some((key) =>
      !descriptiveMetricNames.includes(key as (typeof descriptiveMetricNames)[number]),
    )) throw Error("invalid_results_projection");
  };
  if (method.version === "2.0.0") {
    checkMetrics(stats);
    for (const group of stats.groups) {
      const item = record(group);
      if (!(item.group === null || typeof item.group === "string")) throw Error("invalid_results_projection");
      checkMetrics(item);
    }
  } else if (Object.hasOwn(stats, "minimum") || Object.hasOwn(stats, "undefinedMetrics")) {
    throw Error("invalid_results_projection");
  }
  for (const group of stats.groups) {
    const item = record(group);
    if (!(item.group === null || typeof item.group === "string"))
      throw Error("invalid_results_projection");
  }
  return stats;
};
const source = (raw: unknown) => {
  const v = record(raw),
    ref = record(v.ref),
    output = record(ref.output);
  const method = decodeAnalysisMethod(v.method);
  if (
    typeof v.sourceId !== "string" ||
    !["analysis-job", "pi-analysis-job"].includes(String(ref.sourceKind)) ||
    typeof ref.runId !== "string" ||
    typeof ref.jobAttemptId !== "string" ||
    typeof ref.executionIdentity !== "string" ||
    typeof output.candidateId !== "string" ||
    typeof output.digest !== "string" ||
    typeof output.name !== "string" ||
    !["completed", "partial"].includes(String(v.status)) ||
    !Array.isArray(record(v.statistics).groups) ||
    !Array.isArray(v.notes)
  )
    throw Error("invalid_results_projection");
  if (method.id === "welch-two-sample" || method.version === "2.0.0") {
    const input = record(ref.input), commitment = record(v.preparationCommitment);
    if (
      commitment.version !== "1.0.0" ||
      !isDigest(commitment.confirmationDigest) ||
      !isDigest(commitment.sourceDigest) ||
      !isDigest(commitment.snapshotDigest) ||
      !isDigest(input.digest) ||
      commitment.sourceDigest !== input.digest
    ) throw Error("invalid_results_projection");
  } else if (v.preparationCommitment !== undefined) {
    throw Error("invalid_results_projection");
  }
  decodeStatistics(v.statistics, method);
  record(v.coverage);
  record(v.dataDictionary);
};
export function decodeResultsSources(input: unknown): ResultsSourcesDto {
  decodeLocalJson(input);
  const v = record(input);
  if (!Array.isArray(v.sources)) throw Error("invalid_results_projection");
  v.sources.forEach(source);
  if (v.localDrafts !== undefined) {
    if (!Array.isArray(v.localDrafts)) throw Error("invalid_results_projection");
    const sources = new Set(v.sources.map((item) => String(record(item).sourceId)));
    for (const raw of v.localDrafts) {
      const item = record(raw);
      if (![item.runId, item.candidateId, item.sourceId, item.writingGoal].every((value) => typeof value === "string" && value.length > 0) ||
        !(item.draftId === null || typeof item.draftId === "string" && item.draftId.length > 0) ||
        !Number.isSafeInteger(item.version) || Number(item.version) < 1 || !sources.has(String(item.sourceId))) throw Error("invalid_results_projection");
    }
  }
  if (v.unavailableLocalDrafts !== undefined) {
    if (!Array.isArray(v.unavailableLocalDrafts)) throw Error("invalid_results_projection");
    for (const raw of v.unavailableLocalDrafts) {
      const item = record(raw);
      if (typeof item.runId !== "string" || !item.runId || !(item.candidateId === null || typeof item.candidateId === "string" && item.candidateId.length > 0) || typeof item.reason !== "string" || !item.reason) throw Error("invalid_results_projection");
    }
  }
  return v as unknown as ResultsSourcesDto;
}
export function decodeResults(input: unknown): ResultsViewDto {
  decodeLocalJson(input);
  const v = record(input);
  if (
    v.format !== "sestina-results-draft" ||
    v.schemaVersion !== "1.0.0" ||
    typeof v.runId !== "string" ||
    typeof v.candidateId !== "string" ||
    typeof v.previewHash !== "string" ||
    typeof v.markdown !== "string" ||
    !Array.isArray(v.blocks) ||
    !Array.isArray(v.bindings) ||
    !Array.isArray(v.sources) ||
    !Array.isArray(v.adopted)
  )
    throw Error("invalid_results_projection");
  v.sources.forEach(source);
  const sourceIds = new Set(
    v.sources.map((raw) => String(record(raw).sourceId)),
  );
  const decodedSources = v.sources.map((raw) => record(raw));
  const bindingIds = new Set<string>();
  v.bindings.forEach((raw) => {
    const b = record(raw);
    const bindingSource = decodedSources.find((candidate) => candidate.sourceId === b.sourceId),
      bindingMethod = bindingSource ? decodeAnalysisMethod(bindingSource.method) : null,
      bindingStatistics = bindingSource ? record(bindingSource.statistics) : null,
      bindingGroups = Array.isArray(bindingStatistics?.groups) ? bindingStatistics.groups : [];
    if (
      typeof b.id !== "string" ||
      bindingIds.has(b.id) ||
      !sourceIds.has(String(b.sourceId)) ||
      !resultsMetrics.includes(b.metric as (typeof resultsMetrics)[number]) ||
      !(b.group === null || typeof b.group === "string") ||
      !(b.groupKind === undefined || b.groupKind === "missing") ||
      (b.groupKind === "missing" &&
        (b.group !== null || !bindingSource ||
          bindingMethod?.version !== "2.0.0" ||
          bindingMethod.variables.group === null ||
          !bindingGroups.some((rawGroup) => record(rawGroup).group === null))) ||
      !(
        b.rawValue === null ||
        (typeof b.rawValue === "number" && Number.isFinite(b.rawValue))
      ) ||
      !(b.displayValue === null || typeof b.displayValue === "string")
    )
      throw Error("invalid_results_projection");
    if (contrastMetrics.has(String(b.metric))) {
      if (bindingMethod?.id !== "welch-two-sample" || b.group !== null || b.groupKind !== undefined || !bindingStatistics)
        throw Error("invalid_results_projection");
      const contrast = record(b.contrast), w = record(bindingStatistics.welch), ci = record(w.ci95);
      const expected: Record<string, unknown> = { meanDifference: w.estimate, standardError: w.standardError, degreesOfFreedom: w.degreesOfFreedom, tStatistic: w.t, pTwoSided: w.pTwoSided, ci95Lower: ci.lower, ci95Upper: ci.upper };
      if (contrast.referenceGroup !== bindingMethod.comparison.referenceGroup || contrast.comparisonGroup !== bindingMethod.comparison.comparisonGroup || b.rawValue !== expected[String(b.metric)])
        throw Error("invalid_results_projection");
    } else if (b.contrast !== undefined) throw Error("invalid_results_projection");
    bindingIds.add(b.id);
  });
  v.blocks.forEach((raw) => {
    const b = record(raw);
    if (
      typeof b.id !== "string" ||
      typeof b.text !== "string" ||
      typeof b.modelText !== "string" ||
      typeof b.selected !== "boolean" ||
      !["verified", "needs_calibration", "unverified"].includes(
        String(b.bindingStatus),
      ) ||
      typeof b.updateStatus !== "string" ||
      !Array.isArray(b.bindingIds) ||
      !["table", "observation", "interpretation", "limitations"].includes(
        String(b.kind),
      )
    )
      throw Error("invalid_results_projection");
    if (
      b.bindingIds.some((id) => typeof id !== "string" || !bindingIds.has(id))
    )
      throw Error("invalid_results_projection");
  });
  if (v.comparison !== undefined && v.comparison !== null) {
    const comparison = record(v.comparison);
    if (
      typeof comparison.comparisonId !== "string" ||
      !Array.isArray(comparison.impacts)
    )
      throw Error("invalid_results_projection");
    source(comparison.oldSource);
    source(comparison.newSource);
  }
  if (v.comparisonTarget !== undefined && v.comparisonTarget !== null) {
    const target = record(v.comparisonTarget);
    if (
      typeof target.artifactId !== "string" ||
      typeof target.revisionId !== "string"
    )
      throw Error("invalid_results_projection");
  }
  const blockIds = new Set(v.blocks.map((raw) => String(record(raw).id)));
  if (
    v.updateBlockIds !== undefined &&
    (!Array.isArray(v.updateBlockIds) ||
      v.updateBlockIds.some(
        (id) => typeof id !== "string" || !blockIds.has(id),
      ))
  )
    throw Error("invalid_results_projection");
  if (
    v.baselineMarkdown !== undefined &&
    typeof v.baselineMarkdown !== "string"
  )
    throw Error("invalid_results_projection");
  return v as unknown as ResultsViewDto;
}
export function decodeResultsComparison(input: unknown): ResultsComparisonDto {
  decodeLocalJson(input);
  const v = record(input),
    c = record(v.comparison);
  decodeResults(v.base);
  source(c.oldSource);
  source(c.newSource);
  if (
    typeof c.comparisonId !== "string" ||
    !Array.isArray(c.impacts) ||
    !Array.isArray(c.conditionDiffs) ||
    !Array.isArray(c.metricDiffs)
  )
    throw Error("invalid_results_projection");
  return v as unknown as ResultsComparisonDto;
}
