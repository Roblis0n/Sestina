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
] as const;
const v2OnlyMetrics = new Set<string>([
  "minimum",
  "maximum",
  "median",
  "sampleStandardDeviation",
]);
export const resultsMetricsForMethod = (method: AnalysisMethodDto) =>
  resultsMetrics.filter((metric) => method.version === "2.0.0" || !v2OnlyMetrics.has(metric));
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
  };
  coverage: {
    processedRows: number;
    inputRows: number;
    unprocessedRows: number;
  };
  notes: string[];
}
export interface ResultsSourcesDto {
  sources: ResultsSourceDto[];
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
  rawValue: number | null;
  displayValue: string | null;
  [key: string]: unknown;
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
  if (method.version === "2.0.0") {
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
