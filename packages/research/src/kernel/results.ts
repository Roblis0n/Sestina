import {
  kernelHash,
  kernelRecord,
  kernelSha,
  kernelText,
} from "./records.js";
import { agentFail, agentId, agentInt } from "./agent.js";
import { parseAnalysisMethod, parseAnalysisPreparationCommitment, type AnalysisPreparationCommitment, type AnalysisMethod, type AnalysisMethodV1, type AnalysisMethodV2, type AnalysisMethodWelch, type AnalysisMethodOls, type AnalysisOlsResult, type AnalysisStatistics } from "./analysis-workflow.js";

export const RESULTS_SCHEMA = "1.0.0" as const;
export const RESULTS_METRICS = [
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
  "meanDifference",
  "standardError",
  "degreesOfFreedom",
  "tStatistic",
  "pTwoSided",
  "ci95Lower",
  "ci95Upper",
  "coefficient",
  "effectiveRows",
  "rSquared",
  "adjustedRSquared",
] as const;
export type ResultMetricId = (typeof RESULTS_METRICS)[number];
export type ResultSourceKind = "analysis-job" | "pi-analysis-job";
export type ResultOutputName = "statistics.json" | "result.json";

/** Exact execution lineage. Fields that do not exist for the fixed workflow
 * (Pi plan/approval) are deliberately absent rather than synthesized. */
export interface ResultsSourceRef {
  schemaVersion: typeof RESULTS_SCHEMA;
  sourceKind: ResultSourceKind;
  projectId: string;
  runId: string;
  jobAttemptId: string;
  ownerTaskId: string;
  ownerAgentId: string;
  goalRevision: number;
  grantRevision: number;
  executionIdentity: string;
  manifestDigest: string;
  inputSnapshotDigest: string;
  methodDigest: string;
  input: {
    artifactId: string;
    revisionId: string;
    digest: string;
    originalDigest: string;
    parser: string;
  };
  output: {
    candidateId: string;
    name: ResultOutputName;
    digest: string;
    bytes: number;
  };
  planId?: string;
  planDigest?: string;
  approvalMessageId?: string;
}

interface ResultsSourceProjectionBase {
  sourceId: string;
  ref: ResultsSourceRef;
  status: "completed" | "partial";
  method: AnalysisMethod;
  dataDictionary: Record<string, string>;
  statistics: AnalysisStatistics;
  coverage: { inputRows: number; processedRows: number; unprocessedRows: number };
  notes: string[];
}
export type ResultsPreparationCommitment = AnalysisPreparationCommitment;
export type ResultsSourceProjection =
  | (Omit<ResultsSourceProjectionBase, "method" | "statistics"> & {
      method: AnalysisMethodV1;
      statistics: AnalysisStatistics & { methodVersion: "1.0.0" };
      preparationCommitment?: never;
    })
  | (Omit<ResultsSourceProjectionBase, "method" | "statistics"> & {
      method: AnalysisMethodV2;
      statistics: AnalysisStatistics & { methodVersion: "2.0.0" };
      /** Execution-manifest commitment for the exact prepared snapshot used by v2. */
      preparationCommitment: ResultsPreparationCommitment;
    })
  | (Omit<ResultsSourceProjectionBase, "method" | "statistics"> & {
      method: AnalysisMethodWelch;
      statistics: AnalysisStatistics & { methodVersion: "1.0.0"; welch: NonNullable<AnalysisStatistics["welch"]> };
      preparationCommitment: ResultsPreparationCommitment;
    })
  | (Omit<ResultsSourceProjectionBase, "method" | "statistics"> & {
      method: AnalysisMethodOls;
      statistics: AnalysisOlsResult;
      preparationCommitment: ResultsPreparationCommitment;
    });

export interface ResultsSourceState {
  sourceId: string;
  status: "current" | "needs_new_result" | "new_result_available";
  inputArtifactId: string;
  boundRevisionId: string;
  currentRevisionId: string | null;
  availableSourceIds: string[];
  pendingPlans: { runId: string; planId: string; methodDigest: string; approved: boolean; executionState: string }[];
  reason: string;
}

export interface ResultsNumericBinding {
  id: string;
  sourceId: string;
  fieldPath: string;
  metric: ResultMetricId;
  group: string | null;
  /** Present only when the binding targets the explicit missing-label group bucket. */
  groupKind?: "missing";
  /** Ordered comparison identity for a two-group contrast, absent for group statistics. */
  contrast?: { referenceGroup: string; comparisonGroup: string };
  /** OLS bindings identify the exact run model and its intercept or input field. */
  modelId?: string;
  termId?: string;
  rawValue: number | null;
  displayValue: string | null;
  displayRule: "integer" | "decimal-2" | "scientific" | "log10" | "unknown";
  denominator: { metric: ResultMetricId; value: number } | null;
  sampleDefinition: string;
  variable: string | null;
  meaning: string | null;
  unit: string | null;
  /** Present for v2 only; v1 persisted bindings retain their exact shape. */
  observationUnit?: string | null;
  sampleUnit?: string | null;
  undefinedReason?: string | null;
  methodConditions: {
    methodId: AnalysisMethod["id"];
    methodVersion: AnalysisMethod["version"];
    missing: AnalysisMethod["missing"];
    duplicates: AnalysisMethod["duplicates"];
  };
}

export interface ResultsSelectedSource {
  sourceId: string;
  ref: ResultsSourceRef;
  projection: ResultsSourceProjection;
  projectionDigest: string;
}
export interface ResultsDraftConfig {
  selectedSources: ResultsSelectedSource[];
  metrics: ResultMetricId[];
  groups: string[];
  /** Explicitly include the null-label bucket for a mapped v2 grouping field. */
  includeMissingGroup?: boolean;
  bindingCatalog: ResultsNumericBinding[];
  writingGoal: string;
  confirmed: true;
}
export interface ResultsDraftOutputBlock {
  id: string;
  kind: "observation" | "interpretation" | "limitations";
  text: string;
  sourceIds: string[];
  bindingIds: string[];
  unverifiedNumericClaims: boolean;
}
export interface ResultsDraftOutput {
  revision: number;
  blocks: ResultsDraftOutputBlock[];
}
export interface ResultsTextBlock {
  id: string;
  kind: "table" | "observation" | "interpretation" | "limitations";
  /** User-editable text after deterministic binding substitution. */
  text: string;
  /** Original model template; numeric slots are {{result:<bindingId>}}. */
  modelText: string;
  selected: boolean;
  bindingIds: string[];
  sourceIds: string[];
  bindingStatus: "verified" | "needs_calibration" | "unverified";
  updateStatus:
    | "current"
    | "replaceable"
    | "review_required"
    | "mapping_uncertain"
    | "needs_new_result";
}
export interface ResultsDocument {
  format: "sestina-results-draft";
  schemaVersion: typeof RESULTS_SCHEMA;
  projectId: string;
  runId: string;
  candidateId: string;
  resultDigest: string;
  writingGoal: string;
  metrics: ResultMetricId[];
  groups: string[];
  sources: ResultsSourceProjection[];
  bindings: ResultsNumericBinding[];
  conditions: {
    inputDigest: string;
    inputSnapshotDigest: string;
    methodDigest: string;
    method: AnalysisMethod;
    dataDictionary: Record<string, string>;
    coverage: ResultsSourceProjection["coverage"];
  }[];
  blocks: ResultsTextBlock[];
  version: number;
  previousDraftId: string | null;
  comparison?: ResultsComparison;
  authorStatementReview?: ResultsAuthorStatementReview;
  /** W03 local table whose rows come from each source's own grouped statistics. */
  localDescriptive?: true;
  /** Absent in historical tables. Their Markdown is part of the adoption digest. */
  descriptiveLayout?: "descriptive-records/1";
  /** Present only for the versioned, explicitly selected two-model table. */
  olsComparison?: OlsComparisonTable;
  comparisonBaseDraftId?: string | null;
  /** Exact author-selected update scope frozen into a saved comparison draft. */
  updateBlockIds?: string[];
  /** Hash of the submitted save payload, allowing safe idempotent retries. */
  saveInputHash?: string;
}
export type ResultsAuthorStatementDecision =
  | { kind: "old_only" | "new" }
  | { kind: "comparison"; group: { kind: "group"; group: string } | { kind: "missing"; group: null } };

export interface ResultsAuthorStatementReview {
  target: { artifactId: string; revisionId: string };
  decision: ResultsAuthorStatementDecision;
  reason: string;
}

export interface ResultsComparison {
  comparisonId: string;
  oldSource: ResultsSourceProjection;
  newSource: ResultsSourceProjection;
  conditionDiffs: { field: string; before: unknown; after: unknown; status: "changed" | "same" | "unknown" }[];
  metricDiffs: { metric: ResultMetricId; group: string | null; groupKind?: "missing"; termId?: string; before: number | null; after: number | null; status: "changed" | "same" | "mapping_uncertain" }[];
  tableStatus: "replaceable" | "review_required" | "mapping_uncertain";
  impacts: { blockId: string; status: ResultsTextBlock["updateStatus"]; reason: string; defaultSelected: boolean }[];
  /** A proposed change to one explicitly named comparison column. */
  olsColumnChange?: { column: "left" | "right"; before: OlsComparisonTable; after: OlsComparisonTable };
  /** Whole-table replacement verified by the W03 actual-results comparison. */
  tableJoin?: true;
  updateChoices: ResultsTextBlock["kind"][];
  coherentBlockIds: string[];
  /** Present only when whole-table replacement needs explicit model-change consent. */
  modelChange?: { requiresConfirmation: true; oldModelId: string; newModelId: string };
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
export function parseResultsStatistics(input: unknown): AnalysisStatistics {
  if (!input || typeof input !== "object" || Array.isArray(input)) agentFail("invalid_record");
  const v2 = (input as Record<string, unknown>).methodVersion === "2.0.0";
  const isWelch = (input as Record<string, unknown>).welch !== undefined;
  const fields = [
    "schemaVersion", "methodVersion", "inputRows", "uniqueRows", "duplicateRows",
    "missingValueRows", "nonmissingRows", "sum", "mean", "groups", "processedRows", "unprocessedRows",
    ...(v2 ? ["minimum", "maximum", "median", "sampleStandardDeviation", "undefinedMetrics"] : []), ...(isWelch ? ["welch"] : []),
  ];
  const s = kernelRecord(input, fields);
  if (s.schemaVersion !== "1.0.0" || !["1.0.0", "2.0.0"].includes(String(s.methodVersion))) agentFail("unsupported_schema");
  for (const key of ["inputRows", "uniqueRows", "duplicateRows", "missingValueRows", "nonmissingRows", "processedRows", "unprocessedRows"])
    agentInt(s[key], 10000);
  if (!finite(s.sum) || !Number.isSafeInteger(s.inputRows) || !Number.isSafeInteger(s.uniqueRows) ||
      !Number.isSafeInteger(s.duplicateRows) || !Number.isSafeInteger(s.missingValueRows) ||
      !Number.isSafeInteger(s.nonmissingRows) || !Number.isSafeInteger(s.processedRows) ||
      !Number.isSafeInteger(s.unprocessedRows) || Math.abs(s.sum) > 1e13)
    agentFail("result_unproven");
  if (s.mean !== null && (!finite(s.mean) || Math.abs(s.mean) > 1e9)) agentFail("result_unproven");
  const metricFields = ["minimum", "maximum", "median", "sampleStandardDeviation"] as const;
  const parseV2Fields = (record: Record<string, unknown>, count: number) => {
    if (!v2) return {};
    const undefinedRaw = kernelRecord(record.undefinedMetrics, metricFields);
    const undefinedMetrics: Partial<Record<(typeof metricFields)[number], "no_valid_values" | "requires_at_least_two_values">> = {};
    for (const metric of metricFields) {
      const value = record[metric];
      const limit = metric === "sampleStandardDeviation" ? 2_000_000_000 : 1e9;
      if (value !== null && (!finite(value) || Math.abs(value) > limit)) agentFail("result_unproven");
      const reason = undefinedRaw[metric];
      if (reason !== undefined) {
        if (value !== null) agentFail("result_unproven");
        if (reason === "no_valid_values" || reason === "requires_at_least_two_values") undefinedMetrics[metric] = reason;
        else agentFail("result_unproven");
      } else if (value === null) agentFail("result_unproven");
    }
    if (count === 0) {
      for (const metric of metricFields)
        if (undefinedMetrics[metric] !== "no_valid_values") agentFail("result_unproven");
    } else {
      if (undefinedMetrics.minimum || undefinedMetrics.maximum || undefinedMetrics.median) agentFail("result_unproven");
      const min = record.minimum as number, max = record.maximum as number, median = record.median as number;
      if (min > max || median < min || median > max) agentFail("result_unproven");
      if (count === 1 && undefinedMetrics.sampleStandardDeviation !== "requires_at_least_two_values") agentFail("result_unproven");
      if (count > 1 && (undefinedMetrics.sampleStandardDeviation || (record.sampleStandardDeviation as number) < 0)) agentFail("result_unproven");
    }
    return { ...Object.fromEntries(metricFields.map((metric) => [metric, record[metric]])), undefinedMetrics };
  };
  const v2Overall = parseV2Fields(s, Number(s.nonmissingRows));
  if (!Array.isArray(s.groups) || s.groups.length > 1000) agentFail("result_unproven");
  const inputRows = Number(s.inputRows), uniqueRows = Number(s.uniqueRows), duplicateRows = Number(s.duplicateRows);
  const missingValueRows = Number(s.missingValueRows), nonmissingRows = Number(s.nonmissingRows);
  const processedRows = Number(s.processedRows), unprocessedRows = Number(s.unprocessedRows);
  if (inputRows !== processedRows + unprocessedRows || (!isWelch && processedRows !== uniqueRows + duplicateRows) ||
      uniqueRows !== nonmissingRows + missingValueRows ||
      (nonmissingRows === 0 ? s.mean !== null || s.sum !== 0 : s.mean === null || !closeEnough(s.mean, s.sum / nonmissingRows)))
    agentFail("result_unproven");
  const groups = s.groups.map((raw) => {
    const g = kernelRecord(raw, ["group", "uniqueRows", "nonmissingRows", "missingValueRows", "sum", "mean", ...(v2 ? ["minimum", "maximum", "median", "sampleStandardDeviation", "undefinedMetrics"] : isWelch ? ["sampleStandardDeviation", "undefinedMetrics"] : [])]);
    if (g.group !== null) kernelText(g.group, 512);
    agentInt(g.uniqueRows, 10000);
    agentInt(g.nonmissingRows, 10000);
    agentInt(g.missingValueRows, 10000);
    if (!Number.isSafeInteger(g.uniqueRows) || !Number.isSafeInteger(g.nonmissingRows) || !Number.isSafeInteger(g.missingValueRows)) agentFail("result_unproven");
    if (!finite(g.sum) || Math.abs(g.sum) > 1e13 || (g.mean !== null && (!finite(g.mean) || Math.abs(g.mean) > 1e9))) agentFail("result_unproven");
    const groupUniqueRows = g.uniqueRows, groupNonmissingRows = g.nonmissingRows, groupMissingRows = g.missingValueRows;
    if (groupUniqueRows !== groupNonmissingRows + groupMissingRows ||
        (groupNonmissingRows === 0 ? g.mean !== null || g.sum !== 0 : g.mean === null || !closeEnough(g.mean, g.sum / groupNonmissingRows)))
      agentFail("result_unproven");
    if (isWelch) {
      const undefinedMetrics = kernelRecord(g.undefinedMetrics, ["sampleStandardDeviation"]);
      if (groupNonmissingRows < 2) {
        const expected = groupNonmissingRows === 0 ? "no_valid_values" : "requires_at_least_two_values";
        if (g.sampleStandardDeviation !== null || undefinedMetrics.sampleStandardDeviation !== expected) agentFail("result_unproven");
      } else if (!finite(g.sampleStandardDeviation) || g.sampleStandardDeviation < 0 || g.sampleStandardDeviation > 2e9 || undefinedMetrics.sampleStandardDeviation !== undefined) agentFail("result_unproven");
      return { group: g.group, uniqueRows: groupUniqueRows, nonmissingRows: groupNonmissingRows, missingValueRows: groupMissingRows, sum: g.sum, mean: g.mean, sampleStandardDeviation: g.sampleStandardDeviation, undefinedMetrics };
    }
    return { group: g.group, uniqueRows: groupUniqueRows, nonmissingRows: groupNonmissingRows, missingValueRows: groupMissingRows, sum: g.sum, mean: g.mean, ...parseV2Fields(g, g.nonmissingRows) };
  });
  if (new Set(groups.map((g) => g.group)).size !== groups.length ||
      ((!v2 || groups.length > 0) && (groups.reduce((n, g) => n + g.uniqueRows, 0) !== uniqueRows ||
      groups.reduce((n, g) => n + g.nonmissingRows, 0) !== nonmissingRows ||
      groups.reduce((n, g) => n + g.missingValueRows, 0) !== missingValueRows ||
      !closeEnough(groups.reduce((n, g) => n + g.sum, 0), s.sum)))) agentFail("result_unproven");
  if (!v2 && groups.some((g) => g.group === null)) agentFail("result_unproven");
  let welch: AnalysisStatistics["welch"];
  if (isWelch) {
    if (v2 || duplicateRows !== 0 || groups.length !== 2) agentFail("result_unproven");
    const w = kernelRecord(s.welch, ["schemaVersion", "algorithm", "referenceGroup", "comparisonGroup", "status", "reason", "estimate", "standardError", "degreesOfFreedom", "t", "pTwoSided", "ci95", "sampleFlow"]);
    if (w.schemaVersion !== "1.0.0" || w.algorithm !== "sestina-welch/1.0.0" || !["estimable", "not_estimable"].includes(String(w.status))) agentFail("result_unproven");
    kernelText(w.referenceGroup, 512); kernelText(w.comparisonGroup, 512);
    if (w.referenceGroup === w.comparisonGroup || groups[0]?.group !== w.referenceGroup || groups[1]?.group !== w.comparisonGroup) agentFail("result_unproven");
    const flow = kernelRecord(w.sampleFlow, ["inputRows", "selectedRows", "unselectedRows", "missingValueRows", "referenceValidRows", "comparisonValidRows", "unitCheck"]);
    for (const key of ["inputRows", "selectedRows", "unselectedRows", "missingValueRows", "referenceValidRows", "comparisonValidRows"]) agentInt(flow[key], 10000);
    if (flow.inputRows !== inputRows || flow.selectedRows !== uniqueRows || Number(flow.unselectedRows) + uniqueRows !== processedRows || flow.missingValueRows !== missingValueRows || flow.referenceValidRows !== groups[0].nonmissingRows || flow.comparisonValidRows !== groups[1].nonmissingRows || !["checked", "not_provided"].includes(String(flow.unitCheck))) agentFail("result_unproven");
    const ci = kernelRecord(w.ci95, ["lower", "upper"]);
    const numericFields = ["estimate", "standardError", "degreesOfFreedom", "t", "pTwoSided"] as const;
    if (w.status === "estimable") {
      if (w.reason !== null || numericFields.some((key) => !finite(w[key])) || !finite(ci.lower) || !finite(ci.upper) || Number(w.standardError) <= 0 || Number(w.degreesOfFreedom) <= 0 || Number(w.pTwoSided) <= 0 || Number(w.pTwoSided) > 1 || ci.lower > Number(w.estimate) || ci.upper < Number(w.estimate) || ci.lower > ci.upper) agentFail("result_unproven");
      const a = groups[0], b = groups[1];
      if (a.nonmissingRows < 2 || b.nonmissingRows < 2 || a.mean === null || b.mean === null || typeof a.sampleStandardDeviation !== "number" || typeof b.sampleStandardDeviation !== "number") agentFail("result_unproven");
      const scaledA = a.sampleStandardDeviation / Math.sqrt(a.nonmissingRows), scaledB = b.sampleStandardDeviation / Math.sqrt(b.nonmissingRows);
      const se = Math.hypot(scaledA, scaledB), wa = scaledA / se, wb = scaledB / se;
      const df = 1 / (wa ** 4 / (a.nonmissingRows - 1) + wb ** 4 / (b.nonmissingRows - 1));
      const symmetricError = Math.abs((Number(w.estimate) - ci.lower) - (ci.upper - Number(w.estimate)));
      const symmetryTolerance = 16 * Number.EPSILON * Math.max(Math.abs(Number(w.estimate)), Math.abs(ci.lower), Math.abs(ci.upper)) + 16 * Number.MIN_VALUE;
      if (!closeWelch(Number(w.estimate), b.mean - a.mean) || !closeWelch(Number(w.standardError), se) || !closeWelch(Number(w.degreesOfFreedom), df) || !closeWelch(Number(w.t), Number(w.estimate) / se) || symmetricError > symmetryTolerance) agentFail("result_unproven");
    } else {
      if (!["insufficient_sample", "both_zero_variance", "numerical_failure"].includes(String(w.reason)) || numericFields.some((key) => w[key] !== null) || ci.lower !== null || ci.upper !== null) agentFail("result_unproven");
    }
    welch = { ...w, ci95: ci, sampleFlow: flow } as AnalysisStatistics["welch"];
  }
  return { schemaVersion: "1.0.0", methodVersion: v2 ? "2.0.0" : "1.0.0", inputRows, uniqueRows, duplicateRows, missingValueRows, nonmissingRows, sum: s.sum, mean: s.mean, ...v2Overall, groups, processedRows, unprocessedRows, ...(welch ? { welch } : {}) };
}
/** Structural boundary for the separate OLS output contract. The managed
 * source is additionally re-computed from the frozen preparation in Core. */
export function parseResultsOlsStatistics(input: unknown): AnalysisOlsResult {
  const v = kernelRecord(input, ["schemaVersion", "methodId", "methodVersion", "inputRows", "processedRows", "unprocessedRows", "excludedRows", "ols"]);
  if (v.schemaVersion !== "1.0.0" || v.methodId !== "ols-hc3" || v.methodVersion !== "1.0.0") agentFail("unsupported_schema");
  for (const key of ["inputRows", "processedRows", "unprocessedRows", "excludedRows"]) { agentInt(v[key], 10000); if (!Number.isSafeInteger(v[key])) agentFail("result_unproven"); }
  if (Number(v.processedRows) + Number(v.unprocessedRows) !== v.inputRows || Number(v.excludedRows) > Number(v.processedRows)) agentFail("result_unproven");
  const model = kernelRecord(v.ols, ["schemaVersion", "algorithm", "status", "reason", "n", "k", "degreesOfFreedom", "rSquared", "adjustedRSquared", "fitUndefinedReason", "coefficients", "covariance", "covarianceUndefinedReason"]);
  if (model.schemaVersion !== "1.0.0" || model.algorithm !== "sestina-ols-hc3/1.0.0" || !["estimable", "not_estimable"].includes(String(model.status))) agentFail("result_unproven");
  agentInt(model.n, 10000); agentInt(model.k, 9);
  if (!Number.isSafeInteger(model.n) || !Number.isSafeInteger(model.k) || model.k < 2 || model.n !== Number(v.processedRows) - Number(v.excludedRows)) agentFail("result_unproven");
  if (model.degreesOfFreedom !== null && (!Number.isSafeInteger(model.degreesOfFreedom) || Number(model.degreesOfFreedom) !== model.n - model.k)) agentFail("result_unproven");
  for (const key of ["rSquared", "adjustedRSquared"]) if (model[key] !== null && !finite(model[key])) agentFail("result_unproven");
  if (model.fitUndefinedReason !== null && (typeof model.fitUndefinedReason !== "string" || !["constant_outcome", "insufficient_residual_degrees_of_freedom", "not_estimable"].includes(model.fitUndefinedReason))) agentFail("result_unproven");
  const estimateReasons = ["insufficient_sample", "constant_predictor", "rank_deficient", "ill_conditioned", "non_finite_input", "numerical_failure", "representation_unavailable"];
  const inferenceReasons = ["insufficient_residual_degrees_of_freedom", "perfect_fit", "near_unit_leverage", "zero_standard_error", "numerical_failure", "t_out_of_range", "interval_unrepresentable", "representation_unavailable"];
  if (model.status === "estimable" ? model.reason !== null : !estimateReasons.includes(String(model.reason))) agentFail("result_unproven");
  if (model.covariance === null) {
    if (model.covarianceUndefinedReason !== null && (typeof model.covarianceUndefinedReason !== "string" || !["insufficient_residual_degrees_of_freedom", "perfect_fit", "near_unit_leverage", "numerical_failure", "unrepresentable", "not_estimable", "representation_unavailable"].includes(model.covarianceUndefinedReason))) agentFail("result_unproven");
    if (model.status === "estimable" && model.covarianceUndefinedReason === null) agentFail("result_unproven");
  } else {
    if (![null, "representation_unavailable"].includes(model.covarianceUndefinedReason as null | "representation_unavailable") || !Array.isArray(model.covariance) || model.covariance.length !== model.k || model.covariance.some(row => !Array.isArray(row) || row.length !== model.k || row.some(value => value !== null && !finite(value)))) agentFail("result_unproven");
    let missingCovariance = false;
    for (let i = 0; i < model.k; i++) for (let j = 0; j < model.k; j++) {
      const covariance = model.covariance as (number | null)[][];
      const a = covariance[i]?.[j], b = covariance[j]?.[i];
      if (a === null || b === null) { if (a !== b) agentFail("result_unproven"); missingCovariance = true; }
      else if (a === undefined || b === undefined || !closeWelch(a, b) || (i === j && a < 0)) agentFail("result_unproven");
    }
    if (missingCovariance !== (model.covarianceUndefinedReason === "representation_unavailable")) agentFail("result_unproven");
  }
  if (!Array.isArray(model.coefficients) || model.coefficients.length !== model.k) agentFail("result_unproven");
  const seen = new Set<string>();
  for (const raw of model.coefficients) {
    const c = kernelRecord(raw, ["termId", "estimate", "estimateReason", "standardError", "t", "pTwoSided", "log10PTwoSided", "pValueStatus", "ci95", "inferenceReason", "representationUnavailable"]);
    const unavailable = c.representationUnavailable === undefined ? [] : c.representationUnavailable;
    if (!Array.isArray(unavailable) || new Set(unavailable).size !== unavailable.length || unavailable.some(value => !["estimate", "standardError", "t", "ci95.lower", "ci95.upper"].includes(String(value)))) agentFail("result_unproven");
    kernelText(c.termId, 512);
    if (seen.has(c.termId) || (c.termId !== "intercept" && !c.termId.startsWith("field:"))) agentFail("result_unproven");
    seen.add(c.termId);
    for (const key of ["estimate", "standardError", "t", "pTwoSided", "log10PTwoSided"]) if (c[key] !== null && !finite(c[key])) agentFail("result_unproven");
    if (c.estimate === null ? !estimateReasons.includes(String(c.estimateReason)) : c.estimateReason !== null) agentFail("result_unproven");
    if (model.status === "estimable" ? c.estimate === null && (c.estimateReason !== "representation_unavailable" || !unavailable.includes("estimate")) : c.estimate !== null || c.estimateReason !== model.reason) agentFail("result_unproven");
    if (c.inferenceReason !== null && (typeof c.inferenceReason !== "string" || !inferenceReasons.includes(c.inferenceReason))) agentFail("result_unproven");
    if (!["available", "underflow", "not_estimable"].includes(String(c.pValueStatus))) agentFail("result_unproven");
    if (c.standardError !== null && Number(c.standardError) < 0) agentFail("result_unproven");
    if (c.pValueStatus === "available" && (!finite(c.pTwoSided) || c.pTwoSided <= 0 || c.pTwoSided > 1 || !finite(c.log10PTwoSided) || c.log10PTwoSided > 0)) agentFail("result_unproven");
    if (c.pValueStatus === "underflow" && (c.pTwoSided !== null || !finite(c.log10PTwoSided) || c.log10PTwoSided >= -323)) agentFail("result_unproven");
    if (c.pValueStatus === "not_estimable" && (c.pTwoSided !== null || c.log10PTwoSided !== null)) agentFail("result_unproven");
    const ci = kernelRecord(c.ci95, ["lower", "upper"]);
    if (ci.lower !== null && !finite(ci.lower) || ci.upper !== null && !finite(ci.upper) || (ci.lower === null) !== (ci.upper === null) && !(ci.lower === null ? unavailable.includes("ci95.lower") : unavailable.includes("ci95.upper")) || finite(ci.lower) && finite(ci.upper) && ci.lower > ci.upper) agentFail("result_unproven");
    const represented = { estimate: c.estimate, standardError: c.standardError, t: c.t, "ci95.lower": ci.lower, "ci95.upper": ci.upper };
    if (unavailable.some(value => represented[String(value) as keyof typeof represented] !== null)) agentFail("result_unproven");
  }
  if (!seen.has("intercept")) agentFail("result_unproven");
  return v as unknown as AnalysisOlsResult;
}
function closeEnough(actual: number, expected: number) {
  return Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected));
}
function closeWelch(actual: number, expected: number) {
  if (actual === expected) return true;
  if (actual === 0 || expected === 0) return false;
  return Math.abs(actual - expected) <= 2e-10 * Math.max(Math.abs(actual), Math.abs(expected)) + 16 * Number.MIN_VALUE;
}

export function parseResultsSourceRef(input: unknown): ResultsSourceRef {
  const v = kernelRecord(input, [
    "schemaVersion", "sourceKind", "projectId", "runId", "jobAttemptId", "ownerTaskId", "ownerAgentId",
    "goalRevision", "grantRevision", "executionIdentity", "manifestDigest", "inputSnapshotDigest", "methodDigest",
    "input", "output", "planId", "planDigest", "approvalMessageId",
  ]);
  if (v.schemaVersion !== RESULTS_SCHEMA || !["analysis-job", "pi-analysis-job"].includes(String(v.sourceKind))) agentFail("invalid_record");
  for (const key of ["projectId", "runId", "jobAttemptId", "ownerTaskId", "ownerAgentId"]) agentId(v[key]);
  agentInt(v.goalRevision); agentInt(v.grantRevision);
  for (const key of ["executionIdentity", "manifestDigest", "inputSnapshotDigest", "methodDigest"]) kernelSha(v[key]);
  const inputRef = kernelRecord(v.input, ["artifactId", "revisionId", "digest", "originalDigest", "parser"]);
  agentId(inputRef.artifactId); agentId(inputRef.revisionId); kernelSha(inputRef.digest); kernelSha(inputRef.originalDigest); kernelText(inputRef.parser, 512);
  const out = kernelRecord(v.output, ["candidateId", "name", "digest", "bytes"]);
  kernelText(out.candidateId, 160); kernelSha(out.digest); agentInt(out.bytes, 1_048_576);
  if (!Number.isSafeInteger(out.bytes) || !["statistics.json", "result.json"].includes(String(out.name))) agentFail("invalid_record");
  if (v.sourceKind === "analysis-job") {
    if (v.planId !== undefined || v.planDigest !== undefined || v.approvalMessageId !== undefined) agentFail("invalid_record");
  } else {
    agentId(v.planId); kernelSha(v.planDigest); agentId(v.approvalMessageId);
  }
  return v as unknown as ResultsSourceRef;
}
export function resultsSourceId(ref: unknown) {
  return kernelHash(parseResultsSourceRef(ref));
}

export function resultsBindingId(sourceId: string, metric: ResultMetricId, group: string | null, groupKind?: "missing", termId?: string) {
  agentId(sourceId);
  if (!(RESULTS_METRICS as readonly string[]).includes(metric)) agentFail("invalid_record");
  const identity = { sourceId, metric, group, ...(groupKind === "missing" ? { groupKind } : {}), ...(termId !== undefined ? { termId } : {}) };
  return `rb_${kernelHash(identity).slice(0, 28)}`;
}
/** A target key intentionally excludes Run identity so matching can compare two
 * explicit source runs; model conditions are checked separately. */
export function resultsBindingTargetKey(binding: Pick<ResultsNumericBinding, "metric" | "group" | "groupKind" | "termId">) {
  return JSON.stringify([binding.metric, binding.group, binding.groupKind ?? null, binding.termId ?? null]);
}
export function resultsOlsModelId(source: ResultsSourceProjection) {
  if (source.method.id !== "ols-hc3") return agentFail("invalid_record");
  return `olsmodel_${kernelHash({ method: source.method, preparation: source.preparationCommitment, runId: source.ref.runId, executionIdentity: source.ref.executionIdentity, output: source.ref.output, inputSnapshotDigest: source.ref.inputSnapshotDigest }).slice(0, 32)}`;
}
export function resultsOlsModelChange(oldSource: ResultsSourceProjection, newSource: ResultsSourceProjection) {
  if (oldSource.method.id !== "ols-hc3" || newSource.method.id !== "ols-hc3" || oldSource.ref.input.artifactId !== newSource.ref.input.artifactId || kernelHash(oldSource.method) === kernelHash(newSource.method)) return null;
  return { requiresConfirmation: true as const, oldModelId: resultsOlsModelId(oldSource), newModelId: resultsOlsModelId(newSource) };
}
const countMetrics: readonly ResultMetricId[] = ["inputRows", "uniqueRows", "duplicateRows", "missingValueRows", "nonmissingRows"];
const valueMetrics: readonly ResultMetricId[] = ["sum", "mean", "minimum", "maximum", "median", "sampleStandardDeviation"];
const contrastMetrics: readonly ResultMetricId[] = ["meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"];
const olsTermMetrics: readonly ResultMetricId[] = ["coefficient", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"];
const olsModelMetrics: readonly ResultMetricId[] = ["inputRows", "effectiveRows", "rSquared", "adjustedRSquared"];
export function resultMetricSupported(method: AnalysisMethod, metric: ResultMetricId) {
  if (method.id === "ols-hc3") return [...olsTermMetrics, ...olsModelMetrics].includes(metric);
  if (["coefficient", "effectiveRows", "rSquared", "adjustedRSquared"].includes(metric)) return false;
  if (contrastMetrics.includes(metric)) return method.id === "welch-two-sample";
  if (method.id === "welch-two-sample") return !["minimum", "maximum", "median"].includes(metric);
  return !["minimum", "maximum", "median", "sampleStandardDeviation"].includes(metric) || method.version === "2.0.0";
}
function display(raw: number | null, metric: ResultMetricId) {
  if (raw === null) return { value: null, rule: "unknown" as const };
  if (["inputRows", "uniqueRows", "duplicateRows", "missingValueRows", "nonmissingRows", "effectiveRows"].includes(metric))
    return { value: String(raw), rule: "integer" as const };
  if ((contrastMetrics.includes(metric) || metric === "coefficient") && raw !== 0 && Math.abs(raw) < 0.005) return { value: raw.toExponential(3), rule: "scientific" as const };
  return { value: raw.toFixed(2).replace(/\.00$/, "").replace(/(\.\d*[1-9])0+$/, "$1"), rule: "decimal-2" as const };
}
function metricContext(metric: ResultMetricId, group: string | null, stats: AnalysisStatistics, method: AnalysisMethod, groupsByName: ReadonlyMap<string | null, AnalysisStatistics["groups"][number]>, groupKind?: "missing"): { path: string; value: number | null; denominator: ResultsNumericBinding["denominator"]; sample: string; variable: string | null; undefinedReason: string | null } {
  if (method.id === "ols-hc3") agentFail("invalid_record");
  if (contrastMetrics.includes(metric)) {
    if (method.id !== "welch-two-sample" || group !== null || groupKind || !stats.welch) agentFail("invalid_record");
    const w = stats.welch;
    const values: Record<string, { path: string; value: number | null }> = {
      meanDifference: { path: "welch.estimate", value: w.estimate }, standardError: { path: "welch.standardError", value: w.standardError },
      degreesOfFreedom: { path: "welch.degreesOfFreedom", value: w.degreesOfFreedom }, tStatistic: { path: "welch.t", value: w.t },
      pTwoSided: { path: "welch.pTwoSided", value: w.pTwoSided }, ci95Lower: { path: "welch.ci95.lower", value: w.ci95.lower }, ci95Upper: { path: "welch.ci95.upper", value: w.ci95.upper },
    };
    const result = values[metric] ?? agentFail("invalid_record");
    return { ...result, denominator: null, sample: `Comparison ${JSON.stringify(w.comparisonGroup)} minus reference ${JSON.stringify(w.referenceGroup)}; independent samples as judged by the researcher`, variable: method.variables.value, undefinedReason: result.value === null ? w.reason : null };
  }
  const groupStats = groupKind === "missing" ? groupsByName.get(null) ?? agentFail("invalid_record") : group === null ? null : groupsByName.get(group) ?? agentFail("invalid_record");
  const source = groupStats ?? stats;
  const groupField: Partial<Record<ResultMetricId, string | undefined>> = {
    inputRows: group === null ? "inputRows" : undefined,
    uniqueRows: "uniqueRows",
    duplicateRows: group === null ? "duplicateRows" : undefined,
    missingValueRows: "missingValueRows",
    nonmissingRows: "nonmissingRows",
    sum: "sum",
    mean: "mean",
    minimum: "minimum",
    maximum: "maximum",
    median: "median",
    sampleStandardDeviation: "sampleStandardDeviation",
  };
  const path = groupKind === "missing" ? `groups[null].${metric}` : group === null ? metric : `groups[${JSON.stringify(group)}].${metric}`;
  const key = groupField[metric];
  if (!key) agentFail("invalid_record");
  const value = (source as unknown as Record<string, number | null>)[key];
  const denominator = valueMetrics.includes(metric)
    ? { metric: "nonmissingRows" as const, value: groupStats?.nonmissingRows ?? stats.nonmissingRows }
    : metric === "nonmissingRows" ? { metric: "uniqueRows" as const, value: groupStats?.uniqueRows ?? stats.uniqueRows } : null;
  const variable = [...valueMetrics, "missingValueRows", "nonmissingRows"].includes(metric) ? method.variables.value : null;
  const groupPrefix = groupKind === "missing" ? "Missing group; " : group === null ? "" : `Group ${JSON.stringify(group)}; `;
  const sample: Partial<Record<ResultMetricId, string>> = {
    inputRows: "Input records included in the execution snapshot",
    uniqueRows: "Records retained after the declared duplicate rule",
    duplicateRows: "Records excluded by the declared duplicate rule",
    missingValueRows: `Retained records with missing ${method.variables.value}`,
    nonmissingRows: `Retained records with observed ${method.variables.value}`,
    sum: `Sum among retained records with observed ${method.variables.value}`,
    mean: `Mean among retained records with observed ${method.variables.value}`,
    minimum: `Minimum among retained records with observed ${method.variables.value}`,
    maximum: `Maximum among retained records with observed ${method.variables.value}`,
    median: `Median among retained records with observed ${method.variables.value}`,
    sampleStandardDeviation: `Sample standard deviation (n−1) among retained records with observed ${method.variables.value}`,
  };
  const undefinedMetrics = (source as unknown as { undefinedMetrics?: Partial<Record<string, string>> }).undefinedMetrics;
  const undefinedReason = value === null ? undefinedMetrics?.[metric] ?? (metric === "mean" && (groupStats?.nonmissingRows ?? stats.nonmissingRows) === 0 ? "no_valid_values" : null) : null;
  return { path, value: value ?? null, denominator, sample: `${groupPrefix}${sample[metric] ?? ""}`, variable, undefinedReason };
}
function buildOlsBindings(source: ResultsSourceProjection, metrics: readonly ResultMetricId[]): ResultsNumericBinding[] {
  if (source.method.id !== "ols-hc3") return agentFail("invalid_record");
  const method = source.method, stats = source.statistics as AnalysisOlsResult, modelId = resultsOlsModelId(source);
  const model = stats.ols, yUnit = method.preparation.dictionary[method.variables.outcome]?.unit ?? null;
  const common = {
    sourceId: source.sourceId, group: null, denominator: null,
    sampleDefinition: source.preparationCommitment?.version === "2.0.0"
      ? `Intersection of source records complete under each model's own rules; this model uses ${JSON.stringify([method.variables.outcome, ...method.variables.predictors])}; n=${model.n}; independent observations are a researcher judgment.`
      : `Complete cases across ${JSON.stringify([method.variables.outcome, ...method.variables.predictors])}; n=${model.n}; independent observations are a researcher judgment.`,
    methodConditions: { methodId: method.id, methodVersion: method.version, missing: method.missing, duplicates: method.duplicates },
    observationUnit: method.preparation.observationUnit, sampleUnit: method.preparation.sampleUnit, modelId,
  } as const;
  const bindings: ResultsNumericBinding[] = [];
  for (const metric of metrics) {
    if (!resultMetricSupported(method, metric)) agentFail("unsupported_schema");
    if (olsModelMetrics.includes(metric)) {
      const value = metric === "inputRows" ? stats.inputRows : metric === "effectiveRows" ? model.n : metric === "rSquared" ? model.rSquared : model.adjustedRSquared;
      const shown = metric === "rSquared" && value !== null && value !== 0 && Math.abs(value) <= 64 * Number.EPSILON
        ? { value: "≈0", rule: "decimal-2" as const }
        : display(value, metric);
      bindings.push({ ...common, id: resultsBindingId(source.sourceId, metric, null), fieldPath: metric === "inputRows" ? "inputRows" : `ols.${metric === "effectiveRows" ? "n" : metric}`,
        metric, rawValue: value, displayValue: shown.value, displayRule: shown.rule, variable: null, meaning: null,
        unit: metric === "inputRows" || metric === "effectiveRows" ? "records" : null, undefinedReason: value === null ? model.fitUndefinedReason : null });
      continue;
    }
    for (const coefficient of model.coefficients) {
      const field = coefficient.termId === "intercept" ? null : coefficient.termId.slice("field:".length);
      const xUnit = field === null ? null : method.preparation.dictionary[field]?.unit ?? null;
      const unit = field === null ? yUnit : yUnit !== null && xUnit !== null ? `${yUnit} / ${xUnit}` : null;
      const value = metric === "coefficient" ? coefficient.estimate : metric === "standardError" ? coefficient.standardError : metric === "degreesOfFreedom" ? model.degreesOfFreedom : metric === "tStatistic" ? coefficient.t : metric === "pTwoSided" ? coefficient.pTwoSided : metric === "ci95Lower" ? coefficient.ci95.lower : coefficient.ci95.upper;
      const isUnderflow = metric === "pTwoSided" && coefficient.pValueStatus === "underflow" && coefficient.log10PTwoSided !== null;
      const log10Probability = coefficient.log10PTwoSided;
      const shown = isUnderflow && log10Probability !== null ? { value: `10^(${log10Probability.toFixed(3)})`, rule: "log10" as const } : display(value, metric);
      const property = metric === "coefficient" ? "estimate" : metric === "standardError" ? "standardError" : metric === "degreesOfFreedom" ? "degreesOfFreedom" : metric === "tStatistic" ? "t" : metric === "pTwoSided" ? "pTwoSided" : metric === "ci95Lower" ? "ci95.lower" : "ci95.upper";
      bindings.push({ ...common, id: resultsBindingId(source.sourceId, metric, null, undefined, coefficient.termId), termId: coefficient.termId,
        fieldPath: metric === "degreesOfFreedom" ? "ols.degreesOfFreedom" : `ols.coefficients[${JSON.stringify(coefficient.termId)}].${property}`,
        metric, rawValue: value, displayValue: shown.value, displayRule: shown.rule,
        variable: field, meaning: field === null ? "Intercept" : method.preparation.dictionary[field]?.meaning ?? null,
        unit: ["coefficient", "standardError", "ci95Lower", "ci95Upper"].includes(metric) ? unit : null,
        undefinedReason: value === null ? (isUnderflow ? "probability_underflow" : metric === "coefficient" ? coefficient.estimateReason : coefficient.inferenceReason ?? model.reason) : null });
    }
  }
  return bindings;
}
export function buildResultsBindings(source: ResultsSourceProjection, metrics: readonly ResultMetricId[], groups: readonly string[], includeMissingGroup = false) {
  if (source.method.id === "ols-hc3") {
    if (groups.length || includeMissingGroup) agentFail("invalid_record");
    return buildOlsBindings(source, metrics);
  }
  const statistics = source.statistics as AnalysisStatistics;
  const groupsByName = new Map<string | null, AnalysisStatistics["groups"][number]>();
  for (const group of statistics.groups) {
    if (!groupsByName.has(group.group)) groupsByName.set(group.group, group);
  }
  if (includeMissingGroup && (source.method.version !== "2.0.0" || source.method.variables.group === null || !groupsByName.has(null))) agentFail("invalid_record");
  const bindings: ResultsNumericBinding[] = [];
  for (const metric of metrics) {
    if (!resultMetricSupported(source.method, metric)) agentFail("unsupported_schema");
    const overall = metricContext(metric, null, statistics, source.method, groupsByName), shown = display(overall.value, metric);
    const dictionary = source.method.version === "2.0.0" || source.method.id === "welch-two-sample" ? source.method.preparation.dictionary : null;
    const v2 = dictionary !== null;
    const createBinding = (group: string | null, context: ReturnType<typeof metricContext>, value: ReturnType<typeof display>, groupKind?: "missing"): ResultsNumericBinding => ({ id: resultsBindingId(source.sourceId, metric, group, groupKind), sourceId: source.sourceId, fieldPath: context.path, metric, group, ...(groupKind ? { groupKind } : {}), ...(contrastMetrics.includes(metric) && source.method.id === "welch-two-sample" ? { contrast: { ...source.method.comparison } } : {}), rawValue: context.value, displayValue: value.value, displayRule: value.rule, denominator: context.denominator, sampleDefinition: context.sample, variable: context.variable, meaning: v2 ? (valueMetrics.includes(metric) || contrastMetrics.includes(metric) ? dictionary.valueMeaning : null) : context.variable ? source.dataDictionary[context.variable] ?? null : null, unit: v2 ? (countMetrics.includes(metric) ? "records" : [...valueMetrics, "meanDifference", "standardError", "ci95Lower", "ci95Upper"].includes(metric) ? dictionary.unit : null) : null, methodConditions: { methodId: source.method.id, methodVersion: source.method.version, missing: source.method.missing, duplicates: source.method.duplicates }, ...(v2 ? { observationUnit: dictionary.observationUnit, sampleUnit: dictionary.sampleUnit, undefinedReason: context.undefinedReason } : {}) });
    // Welch reports within-group sample standard deviations, not a pooled
    // or overall standard deviation; do not manufacture an overall value.
    if (!(source.method.id === "welch-two-sample" && metric === "sampleStandardDeviation")) bindings.push(createBinding(null, overall, shown));
    for (const group of groups) {
      if (["inputRows", "duplicateRows"].includes(metric) || contrastMetrics.includes(metric)) continue;
      const context = metricContext(metric, group, statistics, source.method, groupsByName), value = display(context.value, metric);
      bindings.push(createBinding(group, context, value));
    }
    if (includeMissingGroup && !["inputRows", "duplicateRows"].includes(metric)) {
      const context = metricContext(metric, null, statistics, source.method, groupsByName, "missing"), value = display(context.value, metric);
      bindings.push(createBinding(null, context, value, "missing"));
    }
  }
  return bindings;
}

export function parseResultsSourceProjection(input: unknown): ResultsSourceProjection {
  const v = kernelRecord(input, ["sourceId", "ref", "status", "method", "preparationCommitment", "dataDictionary", "statistics", "coverage", "notes"]), ref = parseResultsSourceRef(v.ref);
  if (v.sourceId !== resultsSourceId(ref) || !["completed", "partial"].includes(String(v.status))) agentFail("result_unproven");
  const dictionary = v.dataDictionary && typeof v.dataDictionary === "object" && !Array.isArray(v.dataDictionary) ? v.dataDictionary as Record<string, unknown> : agentFail("invalid_record");
  const method = parseAnalysisMethod(v.method), statistics = method.id === "ols-hc3" ? parseResultsOlsStatistics(v.statistics) : parseResultsStatistics(v.statistics), dict = kernelRecord(dictionary, Object.keys(dictionary));
  let preparationCommitment: ResultsSourceProjection["preparationCommitment"];
  if (method.version === "2.0.0" || method.id === "welch-two-sample" || method.id === "ols-hc3") {
    const commitment = parseAnalysisPreparationCommitment(v.preparationCommitment, method);
    if (commitment.sourceDigest !== ref.input.digest) agentFail("source_changed");
    preparationCommitment = commitment;
  } else if (v.preparationCommitment !== undefined) agentFail("invalid_record");
  if (kernelHash(method) !== ref.methodDigest || statistics.methodVersion !== method.version) agentFail("result_unproven");
  if (method.id === "ols-hc3") {
    const ols = (statistics as AnalysisOlsResult).ols;
    if (ref.sourceKind !== "analysis-job" || v.status !== "completed" || ols.k !== method.variables.predictors.length + 1 || kernelHash(ols.coefficients.map(c => c.termId)) !== kernelHash(["intercept", ...method.variables.predictors.map(field => `field:${field}`)])) agentFail("result_unproven");
  } else if (method.version === "2.0.0" && (method.variables.group === null ? (statistics as AnalysisStatistics).groups.length !== 0 : (statistics as AnalysisStatistics).uniqueRows > 0 && (statistics as AnalysisStatistics).groups.length === 0)) agentFail("result_unproven");
  if (method.id === "welch-two-sample") {
    const w = (statistics as AnalysisStatistics).welch;
    if (!w || ref.sourceKind !== "analysis-job" || v.status !== "completed" || w.referenceGroup !== method.comparison.referenceGroup || w.comparisonGroup !== method.comparison.comparisonGroup || w.sampleFlow.unitCheck !== (method.variables.subject === null ? "not_provided" : "checked")) agentFail("result_unproven");
  } else if (method.id !== "ols-hc3" && (statistics as AnalysisStatistics).welch !== undefined) agentFail("result_unproven");
  for (const value of Object.values(dict)) kernelText(value, 2048);
  const coverage = kernelRecord(v.coverage, ["inputRows", "processedRows", "unprocessedRows"]);
  for (const key of ["inputRows", "processedRows", "unprocessedRows"]) { agentInt(coverage[key], 10000); if (!Number.isSafeInteger(coverage[key])) agentFail("result_unproven"); }
  if (coverage.inputRows !== statistics.inputRows || coverage.processedRows !== statistics.processedRows || coverage.unprocessedRows !== statistics.unprocessedRows ||
    (v.status === "completed" && (statistics.unprocessedRows !== 0 || statistics.processedRows !== statistics.inputRows)) ||
    (v.status === "partial" && (statistics.processedRows <= 0 || statistics.unprocessedRows <= 0))) agentFail("result_unproven");
  if (!Array.isArray(v.notes) || v.notes.length > 32) agentFail("invalid_record"); v.notes.forEach((note) => { kernelText(note, 2048); });
  return { sourceId: v.sourceId, ref, status: v.status as ResultsSourceProjection["status"], method, ...(preparationCommitment ? { preparationCommitment } : {}), dataDictionary: dict as Record<string, string>, statistics, coverage: { inputRows: coverage.inputRows, processedRows: coverage.processedRows, unprocessedRows: coverage.unprocessedRows }, notes: v.notes as string[] } as ResultsSourceProjection;
}

export function parseResultsDraftConfig(input: unknown): ResultsDraftConfig {
  const v = kernelRecord(input, ["selectedSources", "metrics", "groups", "includeMissingGroup", "bindingCatalog", "writingGoal", "confirmed"]);
  if (v.includeMissingGroup !== undefined && typeof v.includeMissingGroup !== "boolean") agentFail("invalid_record");
  if (!Array.isArray(v.selectedSources) || v.selectedSources.length !== 1) agentFail("invalid_record");
  const sources = v.selectedSources.map((raw) => {
    const s = kernelRecord(raw, ["sourceId", "ref", "projection", "projectionDigest"]), ref = parseResultsSourceRef(s.ref), projection = parseResultsSourceProjection(s.projection);
    kernelSha(s.projectionDigest);
    if (s.sourceId !== resultsSourceId(ref) || projection.sourceId !== s.sourceId || kernelHash(projection) !== s.projectionDigest || kernelHash(projection.ref) !== kernelHash(ref)) agentFail("result_unproven");
    return { sourceId: s.sourceId, ref, projection, projectionDigest: s.projectionDigest };
  });
  if (!Array.isArray(v.metrics) || !v.metrics.length || v.metrics.length > RESULTS_METRICS.length) agentFail("invalid_record");
  const metrics = v.metrics.map((metric) => {
    if (!(RESULTS_METRICS as readonly unknown[]).includes(metric)) agentFail("invalid_record");
    return metric as ResultMetricId;
  });
  if (new Set(metrics).size !== metrics.length) agentFail("invalid_record");
  if (!Array.isArray(v.groups) || v.groups.length > 1000) agentFail("invalid_record");
  const groups = v.groups.map((group) => { kernelText(group, 512); return group; });
  const projection = sources[0]?.projection ?? agentFail("invalid_record");
  const includeMissingGroup = v.includeMissingGroup === true;
  if (metrics.some((metric) => !resultMetricSupported(projection.method, metric)) || ((projection.method.id === "ols-hc3" || projection.method.variables.group === null) && (groups.length > 0 || includeMissingGroup))) agentFail("unsupported_schema");
  if (includeMissingGroup && (projection.method.version !== "2.0.0" || !(projection.statistics as AnalysisStatistics).groups.some((g) => g.group === null))) agentFail("invalid_record");
  if (new Set(groups).size !== groups.length || groups.some((group) => projection.method.id === "ols-hc3" || !(projection.statistics as AnalysisStatistics).groups.some((g) => g.group === group))) agentFail("invalid_record");
  const bindingCatalog = buildResultsBindings(projection, metrics, groups, includeMissingGroup), suppliedCatalog = v.bindingCatalog;
  if (!Array.isArray(suppliedCatalog) || kernelHash(suppliedCatalog) !== kernelHash(bindingCatalog)) agentFail("result_unproven");
  kernelText(v.writingGoal, 8192);
  if (v.confirmed !== true) agentFail("authority_required");
  return { selectedSources: sources, metrics, groups, ...(includeMissingGroup ? { includeMissingGroup: true } : {}), bindingCatalog, writingGoal: v.writingGoal, confirmed: true };
}

const placeholder = /\{\{result:([^{}]+)\}\}/g;
const numeric = /(?<![\p{L}\p{N}_])[+-]?(?:\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?|[.,]\d+)/gu;
export function parseResultsDraftOutput(input: unknown, expectedRevision: number, sourceIds: readonly string[], bindingIds: readonly string[]): ResultsDraftOutput {
  const v = kernelRecord(input, ["schemaVersion", "kind", "workflowRevision", "blocks"]);
  if (v.schemaVersion !== RESULTS_SCHEMA || v.kind !== "results_draft") agentFail("invalid_record");
  agentInt(v.workflowRevision); if (v.workflowRevision !== expectedRevision) agentFail("direction_stale");
  if (!Array.isArray(v.blocks) || v.blocks.length < 3 || v.blocks.length > 64) agentFail("invalid_record");
  const blocks = v.blocks.map((raw) => {
    const b = kernelRecord(raw, ["id", "kind", "text", "sourceIds"]);
    agentId(b.id); if (!("observation|interpretation|limitations".split("|") as unknown[]).includes(b.kind)) agentFail("invalid_record");
    kernelText(b.text, 16384); if (!b.text.isWellFormed()) agentFail("invalid_record");
    if (!Array.isArray(b.sourceIds) || !b.sourceIds.length || b.sourceIds.some((id) => !sourceIds.includes(String(id))) || new Set(b.sourceIds).size !== b.sourceIds.length) agentFail("permission_denied");
    const tokens = [...b.text.matchAll(placeholder)], ids = tokens.map((token) => String(token[1]));
    if (ids.some((id) => !bindingIds.includes(id)) || new Set(ids).size !== ids.length) agentFail("result_unproven");
    const without = b.text.replace(placeholder, "");
    const unverifiedNumericClaims = numeric.test(without);
    numeric.lastIndex = 0;
    return { id: b.id, kind: b.kind as ResultsDraftOutputBlock["kind"], text: b.text, sourceIds: b.sourceIds as string[], bindingIds: [...new Set(ids)], unverifiedNumericClaims };
  });
  for (const kind of ["observation", "interpretation", "limitations"])
    if (!blocks.some((b) => b.kind === kind)) agentFail("invalid_record");
  if (new Set(blocks.map((b) => b.id)).size !== blocks.length) agentFail("invalid_record");
  return { revision: expectedRevision, blocks };
}

export function resultsTableMarkdown(bindings: readonly ResultsNumericBinding[], groups: readonly string[], layout: "compact" | "ols-compact/1" | "ols-legacy/1" | "descriptive-local/1" | "descriptive-records/1" = "compact") {
  if (bindings.some(binding => binding.methodConditions.methodId === "ols-hc3")) {
    const cell = (value: string) => value.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
    const labels: Partial<Record<ResultMetricId, string>> = { coefficient: "Coefficient", standardError: "HC3 SE", degreesOfFreedom: "Residual df", tStatistic: "t", pTwoSided: "Two-sided p", ci95Lower: "95% CI lower", ci95Upper: "95% CI upper", inputRows: "Input records", effectiveRows: "Complete cases (n)", rSquared: "R²", adjustedRSquared: "Adjusted R²" };
    const terms = [...new Set(bindings.map(binding => binding.termId).filter((value): value is string => value !== undefined))];
    const termBindings = terms.flatMap(termId => bindings.filter(binding => binding.termId === termId)), modelBindings = bindings.filter(binding => binding.termId === undefined);
    const ordered = layout === "ols-legacy/1" ? [...termBindings, ...modelBindings] : termBindings;
    const table = ["| 项 / Term | 指标 / Metric | 数值 / Value | 单位 / Unit |", "| --- | --- | --- | --- |", ...ordered.map(binding => {
      const term = binding.termId === undefined ? "模型 / Model" : binding.termId === "intercept" ? "截距 / Intercept" : binding.termId.slice("field:".length);
      const value = binding.displayValue ?? `不可估计 / Not estimable (${binding.undefinedReason ?? "unknown"})`;
      const unit = layout === "compact" && ["degreesOfFreedom", "tStatistic", "pTwoSided"].includes(binding.metric) ? "无量纲 / dimensionless" : binding.unit ?? "未知 / Unknown";
      return `| ${cell(term)} | ${cell(labels[binding.metric] ?? binding.metric)} | ${cell(value)} | ${cell(unit)} |`;
    })].join("\n");
    if (layout === "ols-legacy/1" || modelBindings.length === 0) return table;
    const summary = modelBindings.map(binding => `${labels[binding.metric] ?? binding.metric}: ${binding.displayValue ?? `不可估计 / Not estimable (${binding.undefinedReason ?? "unknown"})`}${binding.unit ? ` ${binding.unit}` : layout === "compact" && ["rSquared", "adjustedRSquared"].includes(binding.metric) ? " (无量纲 / dimensionless)" : ""}`).join("; ");
    return `${table}\n\n样本和拟合 / Sample and fit: ${summary}。`;
  }
  const contrasts = bindings.filter((binding) => binding.contrast !== undefined);
  if (bindings.some((binding) => binding.methodConditions.methodId === "welch-two-sample")) {
    const cell = (value: string) => value.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
    const groupMetrics = [...new Set(bindings.filter((binding) => !binding.contrast && binding.group !== null).map((binding) => binding.metric))];
    const lines = groupMetrics.length ? [
      `| 分组 / Group | ${groupMetrics.join(" | ")} |`,
      `| ${["---", ...groupMetrics.map(() => "---")].join(" | ")} |`,
      ...groups.map((group) => `| ${cell(group)} | ${groupMetrics.map((metric) => cell(bindings.find((binding) => binding.group === group && binding.metric === metric)?.displayValue ?? "未知 / Unknown")).join(" | ")} |`),
    ] : [];
    if (contrasts.length) lines.push(
      ...(lines.length ? [""] : []),
      "| 有序比较 / Ordered contrast | 指标 / Metric | 数值 / Value | 单位 / Unit |",
      "| --- | --- | --- | --- |",
      ...contrasts.map((binding) => `| ${cell(`${binding.contrast?.comparisonGroup ?? ""} − ${binding.contrast?.referenceGroup ?? ""}`)} | ${binding.metric} | ${cell(binding.displayValue ?? `不可估计 / Not estimable (${binding.undefinedReason ?? "unknown"})`)} | ${cell(binding.unit ?? "—")} |`),
    );
    return lines.join("\n");
  }
  const metrics = [...new Set(bindings.filter((b) => b.group === null).map((b) => b.metric))];
  const localDescriptive = layout === "descriptive-local/1" || layout === "descriptive-records/1";
  const cell = (value: string) => (localDescriptive ? value.replace(/[\\`*_{}[\]<>]/g, "\\$&") : value).replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
  const labels: Partial<Record<ResultMetricId, string>> = {
    nonmissingRows: layout === "descriptive-records/1" ? "有效观测数 / Valid observations" : "有效样本数 / Valid n",
    mean: "均值 / Mean",
  };
  const noValues = localDescriptive ? "不可计算（无有效值） / Not calculable (no valid values)" : "未知 / Unknown (no valid values)";
  const rows = [
    `| 分组 / Group | ${metrics.map(metric => localDescriptive ? labels[metric] ?? metric : metric).join(" | ")} |`,
    `| ${["---", ...metrics.map(() => "---")].join(" | ")} |`,
    ...[null, ...groups].map((group) => `| ${cell(group ?? "Overall / 总体")} | ${metrics.map((metric) => {
      const binding = bindings.find((b) => b.metric === metric && b.group === group && !b.groupKind);
      if (!binding) return "不适用 / N/A";
      if (binding.displayValue !== null) return binding.displayValue;
      if (binding.undefinedReason === "requires_at_least_two_values") return "未知 / Unknown (requires at least two valid values)";
      if (binding.undefinedReason === "no_valid_values") return noValues;
      return "未知 / Unknown";
    }).map(cell).join(" | ")} |`),
    ...(bindings.some((binding) => binding.groupKind === "missing") ? [`| Missing group / 缺失分组 | ${metrics.map((metric) => {
      const binding = bindings.find((b) => b.metric === metric && b.groupKind === "missing");
      if (!binding) return "不适用 / N/A";
      if (binding.displayValue !== null) return binding.displayValue;
      if (binding.undefinedReason === "requires_at_least_two_values") return "未知 / Unknown (requires at least two valid values)";
      if (binding.undefinedReason === "no_valid_values") return noValues;
      return "未知 / Unknown";
    }).map(cell).join(" | ")} |`] : []),
  ];
  return rows.join("\n");
}
export function renderResultsText(text: string, bindings: readonly ResultsNumericBinding[]) {
  const byId = new Map(bindings.map((b) => [b.id, b.displayValue ?? (b.methodConditions.methodId === "ols-hc3" && b.undefinedReason ? `不可估计 / Not estimable (${b.undefinedReason})` : "未知 / Unknown")]));
  return text.replace(placeholder, (_whole, id: string) => byId.get(id) ?? "[待校准]");
}

/** Frozen summaries contain no source record lists or raw observations. The
 * caller must supply positions from the verified managed preparations. */
export type OlsSampleIdentity = ResultsSourceRef["input"] & {
  inputSnapshotDigest: string;
  format: string;
}
export interface OlsSampleRelation {
  version: "1.0.0";
  status: "same" | "different" | "unproven";
  reason: "verified_source_records" | "input_identity_mismatch" | "record_identity_unavailable";
  leftN: number;
  rightN: number;
  commonN: number | null;
  leftOnlyN: number | null;
  rightOnlyN: number | null;
}
export interface OlsComparisonCell {
  sourceId: string;
  modelId: string;
  runId: string;
  output: ResultsSourceRef["output"];
  termId: string | null;
  metric: ResultMetricId;
  bindingId: string | null;
  status: "available" | "not_in_model" | "not_estimable" | "probability_underflow" | "representation_unavailable" | "mapping_conflict";
  display: string;
  reason: string | null;
}
export interface OlsComparisonRow {
  id: string;
  termId: string | null;
  label: string;
  unit: string | null;
  metric: ResultMetricId;
  cells: [OlsComparisonCell, OlsComparisonCell];
}
export interface OlsComparisonTable {
  type: "ols-model-comparison";
  version: "1.0.0";
  columns: [{ label: string; sourceId: string; modelId: string; ref: ResultsSourceRef; method: AnalysisMethodOls }, { label: string; sourceId: string; modelId: string; ref: ResultsSourceRef; method: AnalysisMethodOls }];
  sampleRelation: OlsSampleRelation;
  rows: OlsComparisonRow[];
}
export interface OlsComparisonPresentation {
  type: "ols-model-comparison";
  version: "1.0.0";
  columns: [{ label: string; sourceId: string; modelId: string }, { label: string; sourceId: string; modelId: string }];
}
export function olsComparisonPresentation(table: OlsComparisonTable): OlsComparisonPresentation {
  const columns = table.columns.map(({ label, sourceId, modelId }) => ({ label, sourceId, modelId })) as OlsComparisonPresentation["columns"];
  return { type: table.type, version: table.version, columns };
}

/** Only exact input and parse identities permit set correspondence. */
export function compareOlsSampleRecords(left: OlsSampleIdentity, right: OlsSampleIdentity, leftRecords: readonly number[] | null, rightRecords: readonly number[] | null, leftCount?: number, rightCount?: number): OlsSampleRelation {
  for (const identity of [left, right]) {
    const value = kernelRecord(identity, ["artifactId", "revisionId", "digest", "originalDigest", "parser", "inputSnapshotDigest", "format"]);
    agentId(value.artifactId); agentId(value.revisionId); kernelSha(value.digest); kernelSha(value.originalDigest); kernelSha(value.inputSnapshotDigest);
    kernelText(value.parser, 512); kernelText(value.format, 64);
  }
  const count = (records: readonly number[] | null, claimed: number | undefined) => {
    if (records === null) {
      if (!Number.isSafeInteger(claimed) || Number(claimed) < 0 || Number(claimed) > 10000) agentFail("result_unproven");
      return Number(claimed);
    }
    if (records.length > 10000 || records.some(record => !Number.isSafeInteger(record) || record < 1 || record > 10000) || new Set(records).size !== records.length || (claimed !== undefined && claimed !== records.length)) agentFail("result_unproven");
    return records.length;
  };
  const leftN = count(leftRecords, leftCount), rightN = count(rightRecords, rightCount);
  const unknown = (reason: OlsSampleRelation["reason"]): OlsSampleRelation => ({ version: "1.0.0", status: "unproven", reason, leftN, rightN, commonN: null, leftOnlyN: null, rightOnlyN: null });
  if (kernelHash(left) !== kernelHash(right)) return unknown("input_identity_mismatch");
  if (leftRecords === null || rightRecords === null) return unknown("record_identity_unavailable");
  const rightSet = new Set(rightRecords), commonN = leftRecords.filter(record => rightSet.has(record)).length;
  const leftOnlyN = leftN - commonN, rightOnlyN = rightN - commonN;
  return { version: "1.0.0", status: leftOnlyN === 0 && rightOnlyN === 0 ? "same" : "different", reason: "verified_source_records", leftN, rightN, commonN, leftOnlyN, rightOnlyN };
}

const olsComparisonTermMetrics: readonly ResultMetricId[] = ["coefficient", "standardError", "ci95Lower", "ci95Upper", "pTwoSided"];
const olsComparisonModelMetrics: readonly ResultMetricId[] = ["effectiveRows", "rSquared", "adjustedRSquared"];
/** Constructed only from already verified source projections and sample proof;
 * Core redoes both verifications on each read and canonical use. */
export function buildOlsComparison(sources: readonly [ResultsSourceProjection, ResultsSourceProjection], labels: readonly [string, string], sampleRelation: OlsSampleRelation): OlsComparisonTable {
  const [leftRaw, rightRaw] = sources.map(parseResultsSourceProjection) as [ResultsSourceProjection, ResultsSourceProjection];
  if (leftRaw.method.id !== "ols-hc3" || rightRaw.method.id !== "ols-hc3" || leftRaw.status !== "completed" || rightRaw.status !== "completed" || leftRaw.ref.projectId !== rightRaw.ref.projectId || leftRaw.sourceId === rightRaw.sourceId || leftRaw.ref.runId === rightRaw.ref.runId) agentFail("relation_mismatch");
  const [left, right] = [leftRaw, rightRaw] as [Extract<ResultsSourceProjection, { method: AnalysisMethodOls }>, Extract<ResultsSourceProjection, { method: AnalysisMethodOls }>];
  for (const label of labels) { kernelText(label, 256); if (!label.trim()) agentFail("invalid_record"); }
  if (labels[0].trim().normalize("NFC") === labels[1].trim().normalize("NFC")) agentFail("invalid_record");
  const relationRecord = kernelRecord(sampleRelation, ["version", "status", "reason", "leftN", "rightN", "commonN", "leftOnlyN", "rightOnlyN"]);
  if (relationRecord.version !== "1.0.0" || sampleRelation.leftN !== left.statistics.ols.n || sampleRelation.rightN !== right.statistics.ols.n || !["same", "different", "unproven"].includes(sampleRelation.status)) agentFail("result_unproven");
  if (sampleRelation.status === "unproven") {
    if (sampleRelation.commonN !== null || sampleRelation.leftOnlyN !== null || sampleRelation.rightOnlyN !== null || !["input_identity_mismatch", "record_identity_unavailable"].includes(sampleRelation.reason)) agentFail("result_unproven");
  } else if (sampleRelation.reason !== "verified_source_records" || !Number.isSafeInteger(sampleRelation.commonN) || !Number.isSafeInteger(sampleRelation.leftOnlyN) || !Number.isSafeInteger(sampleRelation.rightOnlyN) || Number(sampleRelation.commonN) < 0 || Number(sampleRelation.leftOnlyN) < 0 || Number(sampleRelation.rightOnlyN) < 0 || Number(sampleRelation.commonN) + Number(sampleRelation.leftOnlyN) !== sampleRelation.leftN || Number(sampleRelation.commonN) + Number(sampleRelation.rightOnlyN) !== sampleRelation.rightN || (sampleRelation.status === "same") !== (sampleRelation.leftOnlyN === 0 && sampleRelation.rightOnlyN === 0)) agentFail("result_unproven");
  const models = [left, right] as const;
  const bindings = models.map(model => buildResultsBindings(model, [...olsComparisonTermMetrics, ...olsComparisonModelMetrics], []));
  const columns = models.map((model, index) => ({ label: index === 0 ? labels[0] : labels[1], sourceId: model.sourceId, modelId: resultsOlsModelId(model), ref: model.ref, method: model.method })) as OlsComparisonTable["columns"];
  const inputMatches = sampleRelation.reason !== "input_identity_mismatch" && kernelHash(left.ref.input) === kernelHash(right.ref.input) && left.ref.inputSnapshotDigest === right.ref.inputSnapshotDigest;
  const sameEntry = (a: { meaning: string; unit: string | null } | undefined, b: { meaning: string; unit: string | null } | undefined) => Boolean(a && b && a.meaning.trim() && b.meaning.trim() && a.unit !== null && b.unit !== null && kernelHash(a) === kernelHash(b));
  const outcomeMatches = left.method.variables.outcome === right.method.variables.outcome && sameEntry(left.method.preparation.dictionary[left.method.variables.outcome], right.method.preparation.dictionary[right.method.variables.outcome]);
  const terms = (model: typeof left) => ["intercept", ...model.method.variables.predictors.map(field => `field:${field}`)];
  const leftTerms = terms(left), rightTerms = terms(right);
  const canMatch = (termId: string) => inputMatches && outcomeMatches && (termId === "intercept" || sameEntry(left.method.preparation.dictionary[termId.slice(6)], right.method.preparation.dictionary[termId.slice(6)]));
  interface Entry { termId: string; sides: [boolean, boolean]; conflict: boolean }
  const entries: Entry[] = [];
  for (const termId of leftTerms) {
    const exists = rightTerms.includes(termId), matched = exists && canMatch(termId);
    entries.push({ termId, sides: [true, matched], conflict: exists && !matched });
    if (exists && !matched) entries.push({ termId, sides: [false, true], conflict: true });
  }
  for (const termId of rightTerms) if (!leftTerms.includes(termId)) entries.push({ termId, sides: [false, true], conflict: false });
  const makeCell = (index: 0 | 1, termId: string | null, metric: ResultMetricId, present: boolean, conflict: boolean): OlsComparisonCell => {
    const column = columns[index];
    const base = { sourceId: column.sourceId, modelId: column.modelId, runId: column.ref.runId, output: column.ref.output, termId, metric };
    if (!present) return { ...base, bindingId: null, status: conflict ? "mapping_conflict" : "not_in_model", display: conflict ? "对应关系未证明 / Mapping unproven" : "未纳入 / Not included", reason: conflict ? "source_meaning_or_unit_mismatch" : null };
    const binding = (bindings[index] ?? agentFail("result_unproven")).find(item => item.metric === metric && (item.termId ?? null) === termId) ?? agentFail("result_unproven");
    const status: OlsComparisonCell["status"] = binding.undefinedReason === "probability_underflow" ? "probability_underflow" : binding.undefinedReason === "representation_unavailable" ? "representation_unavailable" : binding.displayValue === null ? "not_estimable" : "available";
    const displayValue = status === "representation_unavailable" ? "数值表示不可用 / Representation unavailable" : status === "not_estimable" ? `不可估计 / Not estimable (${binding.undefinedReason ?? "unknown"})` : binding.displayValue ?? agentFail("result_unproven");
    return { ...base, bindingId: binding.id, status, display: displayValue, reason: binding.undefinedReason ?? null };
  };
  const rows: OlsComparisonRow[] = [];
  for (const entry of entries) for (const metric of olsComparisonTermMetrics) {
    const owner = entry.sides[0] ? 0 : 1, binding = (bindings[owner] ?? agentFail("result_unproven")).find(item => item.termId === entry.termId && item.metric === "coefficient") ?? agentFail("result_unproven");
    const name = entry.termId === "intercept" ? "截距 / Intercept" : entry.termId.slice(6);
    const label = entry.conflict ? `${name} (${owner === 0 ? "左列 / Left" : "右列 / Right"})` : name;
    rows.push({ id: `ocrow_${kernelHash({ termId: entry.termId, sides: entry.sides, metric }).slice(0, 24)}`, termId: entry.termId, label, unit: metric === "pTwoSided" ? "无量纲 / dimensionless" : binding.unit, metric, cells: [makeCell(0, entry.termId, metric, entry.sides[0], entry.conflict), makeCell(1, entry.termId, metric, entry.sides[1], entry.conflict)] });
  }
  for (const metric of olsComparisonModelMetrics) rows.push({ id: `ocrow_${kernelHash({ metric }).slice(0, 24)}`, termId: null, label: "模型 / Model", unit: metric === "effectiveRows" ? "records" : "无量纲 / dimensionless", metric, cells: [makeCell(0, null, metric, true, false), makeCell(1, null, metric, true, false)] });
  return { type: "ols-model-comparison", version: "1.0.0", columns, sampleRelation, rows };
}
export function resultsOlsComparisonMarkdown(comparison: OlsComparisonTable) {
  // Escape the literal backslash first together with Markdown punctuation, so
  // a source label such as `A\|B` cannot become an extra table column.
  const cell = (value: string) => value.replace(/[\\`*_{}[\]<>!$~|]/g, "\\$&").replace(/\r\n|\r|\n/g, "<br>");
  const metricLabels: Partial<Record<ResultMetricId, string>> = { coefficient: "系数 / Coefficient", standardError: "HC3 标准误 / SE", ci95Lower: "95% CI 下限 / lower", ci95Upper: "95% CI 上限 / upper", pTwoSided: "双侧 p / Two-sided p", effectiveRows: "有效样本 / n", rSquared: "R²", adjustedRSquared: "调整 R² / Adjusted R²" };
  const lines = [`| 项及单位 / Term and unit | 指标 / Metric | ${cell(comparison.columns[0].label)} | ${cell(comparison.columns[1].label)} |`, "| --- | --- | --- | --- |", ...comparison.rows.map(row => `| ${cell(row.label)} (${cell(row.unit ?? "单位未知 / unit unknown")}) | ${cell(metricLabels[row.metric] ?? row.metric)} | ${cell(row.cells[0].display)} | ${cell(row.cells[1].display)} |`)];
  const r = comparison.sampleRelation;
  const relation = r.status === "unproven" ? `无法证明样本关系 / Sample relationship unproven (left n=${r.leftN}; right n=${r.rightN}; ${r.reason})` : `${r.status === "same" ? "实际样本相同 / Same records" : "实际样本不同 / Different records"}: left n=${r.leftN}; right n=${r.rightN}; 共同 / common=${r.commonN}; 左侧独有 / left only=${r.leftOnlyN}; 右侧独有 / right only=${r.rightOnlyN}`;
  lines.push("", `${relation}。样本关系依据已核验的原料版本、解析身份与来源记录位置；不显示原始记录。 / Sample relation uses verified material, parser and source record positions; records are not shown.`, "", "OLS 含截距、无权重；HC3 标准误与 Student-t 残差自由度近似区间。系数为条件关联；比较不证明因果、机制、稳健性或系数差异显著。 / OLS with intercept and no weights; HC3 standard errors and Student-t residual-df intervals. These are conditional associations; comparison does not establish causation, mechanism, robustness or a significant coefficient difference.");
  return lines.join("\n");
}
