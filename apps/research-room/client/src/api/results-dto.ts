import { decodeLocalJson } from "./kernel-dto.js";
import {
  decodeAnalysisMethod,
  decodeAnalysisPreparationCommitment,
  type WorkflowInputDto,
  type AnalysisMethodDto,
  type AnalysisOlsMethodDto,
} from "./workflow-dto.js";
import type { AgentScopeDto } from "./agent-dto.js";
import { decodeAnalysisTableJoinAuthorDecision, type AnalysisTableJoinAuthorDecisionDto } from "./analysis-table-join-dto.js";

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
  "coefficient", "rSquared", "adjustedRSquared", "effectiveRows",
] as const;
const contrastMetrics = new Set<string>(["meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"]);
const v2OnlyMetrics = new Set<string>([
  "minimum",
  "maximum",
  "median",
  "sampleStandardDeviation",
]);
export const resultsMetricsForMethod = (method: AnalysisMethodDto) =>
  method.id === "ols-hc3" ? ["coefficient", "standardError", "tStatistic", "degreesOfFreedom", "pTwoSided", "ci95Lower", "ci95Upper", "effectiveRows", "rSquared", "adjustedRSquared"] as const : resultsMetrics.filter((metric) => !["coefficient", "rSquared", "adjustedRSquared", "effectiveRows"].includes(metric) && (method.id === "welch-two-sample"
    ? !["minimum", "maximum", "median"].includes(metric)
    : !contrastMetrics.has(metric) && (method.version === "2.0.0" || !v2OnlyMetrics.has(metric))));
export type ResultsSourceRefDto = Record<string, unknown> & {
  sourceKind: "analysis-job" | "pi-analysis-job";
  runId: string;
  jobAttemptId: string;
  executionIdentity: string;
  input?: { digest: string; artifactId?: string; revisionId?: string };
  output: { candidateId: string; name: string; digest: string; bytes: number };
};
export interface ResultsPreparationCommitmentDto {
  version: "1.0.0" | "2.0.0";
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
    groups?: { group: string | null; [key: string]: unknown }[];
    welch?: WelchStatisticsDto;
    ols?: OlsStatisticsDto;
  };
  coverage: {
    processedRows: number;
    inputRows: number;
    unprocessedRows: number;
  };
  notes: string[];
}
export interface OlsCoefficientDto {
  termId: string;
  estimate: number | null;
  estimateReason: string | null;
  standardError: number | null;
  t: number | null;
  pTwoSided: number | null;
  log10PTwoSided: number | null;
  pValueStatus: string;
  ci95: { lower: number | null; upper: number | null };
  inferenceReason: string | null;
  representationUnavailable?: ("estimate" | "standardError" | "t" | "ci95.lower" | "ci95.upper")[];
}
export interface OlsStatisticsDto {
  schemaVersion: "1.0.0"; algorithm: "sestina-ols-hc3/1.0.0";
  status: "estimable" | "not_estimable"; reason: string | null;
  n: number; k: number; degreesOfFreedom: number | null;
  rSquared: number | null; adjustedRSquared: number | null; fitUndefinedReason: string | null;
  coefficients: OlsCoefficientDto[];
  covariance: (number | null)[][] | null;
  covarianceUndefinedReason: string | null;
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
  localDescriptiveSourceIds?: string[];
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
  sourceIds: string[];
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
  termId?: string;
  modelId?: string;
  rawValue: number | null;
  displayValue: string | null;
  [key: string]: unknown;
}
export function resultsBindingRowKey(binding: ResultsBindingDto): string {
  if (binding.termId) return JSON.stringify(["term", binding.modelId, binding.termId]);
  if (binding.modelId) return JSON.stringify(["model", binding.modelId]);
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
  authorStatementReview?: {
    target: { artifactId: string; revisionId: string };
    decision: AnalysisTableJoinAuthorDecisionDto;
    reason: string;
  };
  priorAuthorStatementReview?: {
    version: { artifactId: string; revisionId: string; version: number };
    review: {
      target: { artifactId: string; revisionId: string };
      decision: AnalysisTableJoinAuthorDecisionDto;
      reason: string;
    };
  };
  authorStatementReviewTarget?: { artifactId: string; revisionId: string };
  baselineMarkdown?: string;
  olsComparison?: OlsComparisonTableDto;
  localDescriptive?: boolean;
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
    modelChange?: { requiresConfirmation: true; oldModelId: string; newModelId: string };
    olsColumnChange?: { column: "left" | "right"; before: OlsComparisonTableDto; after: OlsComparisonTableDto };
    tableJoin?: boolean;
  };
}
export interface OlsSampleRelationDto {
  version: "1.0.0";
  status: "same" | "different" | "unproven";
  reason: "verified_source_records" | "input_identity_mismatch" | "record_identity_unavailable";
  leftN: number; rightN: number;
  commonN: number | null; leftOnlyN: number | null; rightOnlyN: number | null;
}
export interface OlsComparisonCellDto {
  sourceId: string; modelId: string; runId: string;
  output: ResultsSourceRefDto["output"];
  termId: string | null; metric: string; bindingId: string | null;
  status: "available" | "not_in_model" | "not_estimable" | "probability_underflow" | "representation_unavailable" | "mapping_conflict";
  display: string; reason: string | null;
}
export interface OlsComparisonTableDto {
  type: "ols-model-comparison"; version: "1.0.0";
  columns: [{label: string; sourceId: string; modelId: string; ref: ResultsSourceRefDto; method: AnalysisOlsMethodDto}, {label: string; sourceId: string; modelId: string; ref: ResultsSourceRefDto; method: AnalysisOlsMethodDto}];
  sampleRelation: OlsSampleRelationDto;
  rows: {id: string; termId: string | null; label: string; unit: string | null; metric: string; cells: [OlsComparisonCellDto, OlsComparisonCellDto]}[];
}
export interface OlsComparisonPreviewDto { comparison: OlsComparisonTableDto; sources: [ResultsSourceDto, ResultsSourceDto] }
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw Error("invalid_results_projection");
  return v as Record<string, unknown>;
};
const isDigest = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]) => {
  if (Object.keys(value).some(key => !keys.includes(key))) throw Error("invalid_results_projection");
};
function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => sameJson(item, right[index]));
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  const a = left as Record<string, unknown>, b = right as Record<string, unknown>, aKeys = Object.keys(a).sort(), bKeys = Object.keys(b).sort();
  return aKeys.length === bKeys.length && aKeys.every((key, index) => key === bKeys[index] && sameJson(a[key], b[key]));
}
export function decodeOlsSampleRelation(input: unknown): OlsSampleRelationDto {
  const r = record(input), count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
  exactKeys(r, ["version", "status", "reason", "leftN", "rightN", "commonN", "leftOnlyN", "rightOnlyN"]);
  if (r.version !== "1.0.0" || !["same", "different", "unproven"].includes(String(r.status)) || !count(r.leftN) || !count(r.rightN)) throw Error("invalid_results_projection");
  if (r.status === "unproven") {
    if (!["input_identity_mismatch", "record_identity_unavailable"].includes(String(r.reason)) || [r.commonN, r.leftOnlyN, r.rightOnlyN].some(value => value !== null)) throw Error("invalid_results_projection");
  } else {
    if (r.reason !== "verified_source_records" || ![r.commonN,r.leftOnlyN,r.rightOnlyN].every(count) || Number(r.commonN)+Number(r.leftOnlyN) !== r.leftN || Number(r.commonN)+Number(r.rightOnlyN) !== r.rightN || (r.status === "same") !== (r.leftOnlyN === 0 && r.rightOnlyN === 0)) throw Error("invalid_results_projection");
  }
  return r as unknown as OlsSampleRelationDto;
}
export function decodeOlsComparisonTable(input: unknown): OlsComparisonTableDto {
  const table = record(input);
  exactKeys(table, ["type", "version", "columns", "sampleRelation", "rows"]);
  if (table.type !== "ols-model-comparison" || table.version !== "1.0.0" || !Array.isArray(table.columns) || table.columns.length !== 2 || !Array.isArray(table.rows)) throw Error("invalid_results_projection");
  const columns = table.columns.map(raw => {
    const col = record(raw), ref = record(col.ref), output = record(ref.output), method = decodeAnalysisMethod(col.method);
    exactKeys(col, ["label", "sourceId", "modelId", "ref", "method"]);
    exactKeys(ref, ["schemaVersion", "sourceKind", "projectId", "runId", "jobAttemptId", "ownerTaskId", "ownerAgentId", "goalRevision", "grantRevision", "executionIdentity", "manifestDigest", "inputSnapshotDigest", "methodDigest", "input", "output", "planId", "planDigest", "approvalMessageId"]);
    exactKeys(record(ref.input), ["artifactId", "revisionId", "digest", "originalDigest", "parser"]);
    exactKeys(output, ["candidateId", "name", "digest", "bytes"]);
    if (method.id === "ols-hc3") {
      const prep = record(method.preparation);
      exactKeys(prep, ["version", "numericConversion", "missingMarkers", "dictionary", "observationUnit", "sampleUnit"]);
      exactKeys(record(method.independence), ["design", "rationale"]);
    }
    if (method.id !== "ols-hc3" || typeof col.label !== "string" || !col.label.trim() || !isDigest(col.sourceId) || typeof col.modelId !== "string" || !/^olsmodel_[a-f0-9]{32}$/.test(col.modelId) || typeof ref.runId !== "string" || !isDigest(output.digest) || typeof output.candidateId !== "string") throw Error("invalid_results_projection");
    return {col,ref,output};
  });
  if (columns[0]?.col.sourceId === columns[1]?.col.sourceId || String(columns[0]?.col.label).trim().normalize("NFC") === String(columns[1]?.col.label).trim().normalize("NFC")) throw Error("invalid_results_projection");
  decodeOlsSampleRelation(table.sampleRelation);
  const ids = new Set<string>();
  for (const raw of table.rows) {
    const row = record(raw);
    exactKeys(row, ["id", "termId", "label", "unit", "metric", "cells"]);
    if (typeof row.id !== "string" || ids.has(row.id) || typeof row.label !== "string" || !(row.unit === null || typeof row.unit === "string") || !(row.termId === null || typeof row.termId === "string") || !resultsMetrics.includes(row.metric as typeof resultsMetrics[number]) || !Array.isArray(row.cells) || row.cells.length !== 2) throw Error("invalid_results_projection");
    ids.add(row.id);
    row.cells.forEach((rawCell,index) => {
      const cell = record(rawCell), output = record(cell.output), column = columns[index];
      exactKeys(cell, ["sourceId", "modelId", "runId", "output", "termId", "metric", "bindingId", "status", "display", "reason"]);
      exactKeys(output, ["candidateId", "name", "digest", "bytes"]);
      if (!column || cell.sourceId !== column.col.sourceId || cell.modelId !== column.col.modelId || cell.runId !== column.ref.runId || !sameJson(output, column.output) || cell.metric !== row.metric || cell.termId !== row.termId || typeof cell.display !== "string" || !(cell.reason === null || typeof cell.reason === "string") || !["available","not_in_model","not_estimable","probability_underflow","representation_unavailable","mapping_conflict"].includes(String(cell.status)) || !(cell.bindingId === null || typeof cell.bindingId === "string") || (cell.bindingId === null) !== ["not_in_model","mapping_conflict"].includes(String(cell.status))) throw Error("invalid_results_projection");
    });
  }
  return table as unknown as OlsComparisonTableDto;
}
export function decodeOlsComparisonPreview(input: unknown): OlsComparisonPreviewDto {
  decodeLocalJson(input);
  const value = record(input), comparison = decodeOlsComparisonTable(value.comparison);
  exactKeys(value, ["comparison", "sources"]);
  if (!Array.isArray(value.sources) || value.sources.length !== 2) throw Error("invalid_results_projection");
  value.sources.forEach(source);
  comparisonSources(comparison, value.sources);
  comparisonBindings(comparison, comparisonPreviewBindings(comparison, value.sources), value.sources);
  return value as unknown as OlsComparisonPreviewDto;
}
function comparisonSources(comparison: OlsComparisonTableDto, sources: readonly unknown[]) {
  for (const [index, column] of comparison.columns.entries()) {
    const sourceRecord = sources.map(record).find(item => item.sourceId === column.sourceId);
    if (!sourceRecord || !sameJson(sourceRecord.ref, column.ref) || !sameJson(sourceRecord.method, column.method)) throw Error("invalid_results_projection");
    exactKeys(sourceRecord, ["sourceId", "ref", "status", "method", "preparationCommitment", "dataDictionary", "statistics", "coverage", "notes", "projectionDigest"]);
    exactKeys(record(sourceRecord.coverage), ["inputRows", "processedRows", "unprocessedRows"]);
    const statistics = record(sourceRecord.statistics), model = record(statistics.ols);
    exactKeys(statistics, ["schemaVersion", "methodId", "methodVersion", "inputRows", "processedRows", "unprocessedRows", "excludedRows", "ols"]);
    exactKeys(model, ["schemaVersion", "algorithm", "status", "reason", "n", "k", "degreesOfFreedom", "rSquared", "adjustedRSquared", "fitUndefinedReason", "coefficients", "covariance", "covarianceUndefinedReason"]);
    if (!Array.isArray(model.coefficients)) throw Error("invalid_results_projection");
    for (const raw of model.coefficients) {
      const coefficient = record(raw);
      exactKeys(coefficient, ["termId", "estimate", "estimateReason", "standardError", "t", "pTwoSided", "log10PTwoSided", "pValueStatus", "ci95", "inferenceReason", "representationUnavailable"]);
      exactKeys(record(coefficient.ci95), ["lower", "upper"]);
    }
    const n = model.n;
    if (n !== (index === 0 ? comparison.sampleRelation.leftN : comparison.sampleRelation.rightN)) throw Error("invalid_results_projection");
  }
}
/** Preview has no binding catalog, so derive its visible cells directly from
 * the exact source statistics before handing the projection to the renderer. */
function comparisonPreviewBindings(comparison: OlsComparisonTableDto, sources: readonly unknown[]) {
  const result: Record<string, unknown>[] = [], targets = new Set<string>();
  for (const row of comparison.rows) for (const [index, cell] of row.cells.entries()) {
    if (cell.bindingId === null) continue;
    const column = comparison.columns[index];
    if (!column) throw Error("invalid_results_projection");
    const s = sources.map(record).find(item => item.sourceId === cell.sourceId), stats = record(s?.statistics), model = record(stats.ols);
    const terms = model.coefficients as unknown[], coefficient = row.termId === null ? null : terms.map(record).find(item => item.termId === row.termId);
    let raw: unknown, reason: unknown = null;
    if (row.termId === null) {
      const fields: Record<string, unknown> = { effectiveRows: model.n, rSquared: model.rSquared, adjustedRSquared: model.adjustedRSquared };
      if (!Object.hasOwn(fields, row.metric)) throw Error("invalid_results_projection");
      raw = fields[row.metric];
      if (raw === null) reason = model.fitUndefinedReason;
    } else {
      if (!coefficient) throw Error("invalid_results_projection");
      const ci = record(coefficient.ci95), fields: Record<string, unknown> = { coefficient: coefficient.estimate, standardError: coefficient.standardError, ci95Lower: ci.lower, ci95Upper: ci.upper, pTwoSided: coefficient.pTwoSided };
      if (!Object.hasOwn(fields, row.metric)) throw Error("invalid_results_projection");
      raw = fields[row.metric];
      if (raw === null) reason = row.metric === "pTwoSided" && coefficient.pValueStatus === "underflow" ? "probability_underflow" : row.metric === "coefficient" ? coefficient.estimateReason : coefficient.inferenceReason ?? model.reason;
    }
    if (!(raw === null || typeof raw === "number" && Number.isFinite(raw)) || !(reason === null || typeof reason === "string")) throw Error("invalid_results_projection");
    let displayValue: string | null, displayRule: string;
    if (reason === "probability_underflow") {
      if (typeof coefficient?.log10PTwoSided !== "number") throw Error("invalid_results_projection");
      displayValue = `10^(${coefficient.log10PTwoSided.toFixed(3)})`; displayRule = "log10";
    } else if (raw === null) { displayValue = null; displayRule = "unknown"; }
    else {
      const integer = row.metric === "effectiveRows", scientific = ["coefficient", "standardError", "ci95Lower", "ci95Upper", "pTwoSided"].includes(row.metric) && raw !== 0 && Math.abs(raw) < .005;
      displayValue = row.metric === "rSquared" && raw !== 0 && Math.abs(raw) <= 64 * Number.EPSILON ? "≈0" : integer ? String(raw) : scientific ? raw.toExponential(3) : raw.toFixed(2).replace(/\.00$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
      displayRule = integer ? "integer" : scientific ? "scientific" : "decimal-2";
    }
    const yUnit = column.method.preparation.dictionary[column.method.variables.outcome]?.unit ?? null;
    const xUnit = row.termId && row.termId !== "intercept" ? column.method.preparation.dictionary[row.termId.slice(6)]?.unit ?? null : null;
    const unit = row.termId === null ? row.metric === "effectiveRows" ? "records" : null : row.metric === "pTwoSided" ? null : row.termId === "intercept" ? yUnit : yUnit !== null && xUnit !== null ? `${yUnit} / ${xUnit}` : null;
    const target = JSON.stringify([index, row.termId, row.metric]);
    if (targets.has(target)) throw Error("invalid_results_projection");
    targets.add(target);
    result.push({ id: cell.bindingId, sourceId: cell.sourceId, modelId: cell.modelId, termId: row.termId ?? undefined, metric: row.metric, rawValue: raw, undefinedReason: reason, displayValue, displayRule, unit });
  }
  const expectedCount = comparison.columns.reduce((sum, column) => sum + (column.method.variables.predictors.length + 1) * 5 + 3, 0);
  if (result.length !== expectedCount) throw Error("invalid_results_projection");
  return result;
}
function comparisonBindings(comparison: OlsComparisonTableDto, bindingsInput: readonly unknown[], sources: readonly unknown[]) {
  const bindings = bindingsInput.map(record), used = new Set<string>();
  const supported = new Set(["coefficient", "standardError", "ci95Lower", "ci95Upper", "pTwoSided", "effectiveRows", "rSquared", "adjustedRSquared"]);
  const mapped = (term: string) => {
    const [left, right] = comparison.columns, leftMethod = left.method, rightMethod = right.method;
    const sameField = (first: { meaning: string | null; unit: string | null } | undefined, second: { meaning: string | null; unit: string | null } | undefined) => Boolean(first?.meaning?.trim() && second?.meaning?.trim() && first.unit !== null && second.unit !== null && sameJson(first, second));
    return comparison.sampleRelation.reason !== "input_identity_mismatch" && sameJson(left.ref.input, right.ref.input) && left.ref.inputSnapshotDigest === right.ref.inputSnapshotDigest && leftMethod.variables.outcome === rightMethod.variables.outcome && sameField(leftMethod.preparation.dictionary[leftMethod.variables.outcome], rightMethod.preparation.dictionary[rightMethod.variables.outcome]) && (term === "intercept" || sameField(leftMethod.preparation.dictionary[term.slice(6)], rightMethod.preparation.dictionary[term.slice(6)]));
  };
  for (const row of comparison.rows) {
    if (!supported.has(row.metric)) throw Error("invalid_results_projection");
    const owner = row.cells.findIndex(cell => cell.bindingId !== null);
    if (owner < 0) throw Error("invalid_results_projection");
    const ownerBinding = bindings.find(binding => binding.id === row.cells[owner]?.bindingId);
    if (!ownerBinding) throw Error("invalid_results_projection");
    const conflict = row.cells.some(cell => cell.status === "mapping_conflict");
    const name = row.termId === "intercept" ? "截距 / Intercept" : row.termId === null ? "模型 / Model" : row.termId.startsWith("field:") ? row.termId.slice(6) : "";
    const expectedLabel = conflict ? `${name} (${owner === 0 ? "左列 / Left" : "右列 / Right"})` : name;
    const expectedUnit = row.termId === null ? row.metric === "effectiveRows" ? "records" : "无量纲 / dimensionless" : row.metric === "pTwoSided" ? "无量纲 / dimensionless" : ownerBinding.unit ?? null;
    if (!name || row.label !== expectedLabel || row.unit !== expectedUnit || row.termId !== null && row.cells.every(cell => cell.bindingId !== null) && !mapped(row.termId) || row.termId !== null && conflict && mapped(row.termId)) throw Error("invalid_results_projection");
    for (const [index, cell] of row.cells.entries()) {
      const column = comparison.columns[index];
      if (!column) throw Error("invalid_results_projection");
      if (cell.bindingId === null) {
        const included = cell.termId === "intercept" || (cell.termId?.startsWith("field:") === true && column.method.variables.predictors.includes(cell.termId.slice(6)));
        if (cell.termId === null || cell.status === "not_in_model" && (included || cell.display !== "未纳入 / Not included" || cell.reason !== null) || cell.status === "mapping_conflict" && (!included || cell.display !== "对应关系未证明 / Mapping unproven" || cell.reason !== "source_meaning_or_unit_mismatch")) throw Error("invalid_results_projection");
        continue;
      }
      const binding = bindings.find(item => item.id === cell.bindingId);
      if (!binding || used.has(cell.bindingId) || binding.sourceId !== cell.sourceId || binding.modelId !== cell.modelId || binding.metric !== cell.metric || (binding.termId ?? null) !== cell.termId || (binding.undefinedReason ?? null) !== cell.reason) throw Error("invalid_results_projection");
      used.add(cell.bindingId);
      const reason = binding.undefinedReason ?? null, raw = binding.rawValue, displayValue = binding.displayValue;
      if (!(reason === null || typeof reason === "string")) throw Error("invalid_results_projection");
      const expectedStatus = reason === "probability_underflow" ? "probability_underflow" : reason === "representation_unavailable" ? "representation_unavailable" : displayValue === null ? "not_estimable" : "available";
      const expectedDisplay = expectedStatus === "representation_unavailable" ? "数值表示不可用 / Representation unavailable" : expectedStatus === "not_estimable" ? `不可估计 / Not estimable (${reason ?? "unknown"})` : displayValue;
      if (cell.status !== expectedStatus || cell.display !== expectedDisplay) throw Error("invalid_results_projection");
      if (expectedStatus === "probability_underflow") {
        const s = sources.map(record).find(item => item.sourceId === cell.sourceId), model = record(record(s?.statistics).ols);
        const coefficient = (model.coefficients as unknown[]).map(record).find(item => item.termId === cell.termId);
        if (coefficient?.pValueStatus !== "underflow" || typeof coefficient.log10PTwoSided !== "number" || displayValue !== `10^(${coefficient.log10PTwoSided.toFixed(3)})` || binding.displayRule !== "log10") throw Error("invalid_results_projection");
      } else if (raw !== null) {
        if (typeof raw !== "number" || !Number.isFinite(raw)) throw Error("invalid_results_projection");
        const integer = ["inputRows", "effectiveRows"].includes(cell.metric), scientific = ["coefficient", "standardError", "ci95Lower", "ci95Upper", "pTwoSided"].includes(cell.metric) && raw !== 0 && Math.abs(raw) < .005;
        const expected = cell.metric === "rSquared" && raw !== 0 && Math.abs(raw) <= 64 * Number.EPSILON ? "≈0" : integer ? String(raw) : scientific ? raw.toExponential(3) : raw.toFixed(2).replace(/\.00$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
        const expectedRule = integer ? "integer" : scientific ? "scientific" : "decimal-2";
        if (displayValue !== expected || binding.displayRule !== expectedRule) throw Error("invalid_results_projection");
      } else if (displayValue !== null) throw Error("invalid_results_projection");
    }
  }
  const activeIds = new Set(comparison.columns.map(column => column.sourceId));
  if (bindings.some(binding => activeIds.has(String(binding.sourceId)) && supported.has(String(binding.metric)) && (typeof binding.id !== "string" || !used.has(binding.id)))) throw Error("invalid_results_projection");
}
const descriptiveMetricNames = [
  "minimum",
  "maximum",
  "median",
  "sampleStandardDeviation",
] as const;
const decodeStatistics = (raw: unknown, method: AnalysisMethodDto) => {
  const stats = record(raw);
  if (method.id === "ols-hc3") {
    const ols = record(stats.ols), finiteOrNull = (value: unknown) => value === null || typeof value === "number" && Number.isFinite(value);
    if (stats.schemaVersion !== "1.0.0" || stats.methodId !== "ols-hc3" || stats.methodVersion !== method.version || stats.groups !== undefined || stats.welch !== undefined ||
      ![stats.inputRows, stats.processedRows, stats.unprocessedRows, stats.excludedRows, ols.n, ols.k].every(value => Number.isSafeInteger(value) && Number(value) >= 0) ||
      Number(stats.processedRows) + Number(stats.unprocessedRows) !== Number(stats.inputRows) || Number(ols.n) + Number(stats.excludedRows) !== Number(stats.inputRows) ||
      ols.schemaVersion !== "1.0.0" || ols.algorithm !== method.algorithm || ols.k !== method.variables.predictors.length + 1 ||
      !["estimable", "not_estimable"].includes(String(ols.status)) || ![ols.degreesOfFreedom, ols.rSquared, ols.adjustedRSquared].every(finiteOrNull) ||
      !Array.isArray(ols.coefficients) || ols.coefficients.length !== method.variables.predictors.length + 1) throw Error("invalid_results_projection");
    const expectedTerms = ["intercept", ...method.variables.predictors.map(field => `field:${field}`)], terms = new Set<string>();
    for (const rawCoefficient of ols.coefficients) {
      const c = record(rawCoefficient), ci = record(c.ci95);
      if (typeof c.termId !== "string" || !expectedTerms.includes(c.termId) || terms.has(c.termId) ||
        ![c.estimate, c.standardError, c.t, c.pTwoSided, c.log10PTwoSided, ci.lower, ci.upper].every(finiteOrNull) ||
        !(c.estimateReason === null || typeof c.estimateReason === "string") || !(c.inferenceReason === null || typeof c.inferenceReason === "string") ||
        c.estimate === null && !c.estimateReason || c.standardError === null && !c.inferenceReason && (ols.status !== "not_estimable" || typeof ols.reason !== "string" || c.estimateReason !== ols.reason) ||
        typeof c.pValueStatus !== "string" || c.pTwoSided !== null && (Number(c.pTwoSided) <= 0 || Number(c.pTwoSided) > 1) ||
        c.standardError !== null && Number(c.standardError) < 0 ||
        ci.lower !== null && ci.upper !== null && c.estimate !== null && (Number(ci.lower) > Number(c.estimate) || Number(ci.upper) < Number(c.estimate))) throw Error("invalid_results_projection");
      if (c.representationUnavailable !== undefined) {
        if (!Array.isArray(c.representationUnavailable) || new Set(c.representationUnavailable).size !== c.representationUnavailable.length || !c.representationUnavailable.length) throw Error("invalid_results_projection");
        for (const field of c.representationUnavailable) {
          const values: Record<string, unknown> = { estimate: c.estimate, standardError: c.standardError, t: c.t, "ci95.lower": ci.lower, "ci95.upper": ci.upper };
          if (typeof field !== "string" || !Object.hasOwn(values, field) || values[field] !== null) throw Error("invalid_results_projection");
        }
      }
      terms.add(c.termId);
    }
    if (ols.covariance === null ? typeof ols.covarianceUndefinedReason !== "string" || !ols.covarianceUndefinedReason :
      (ols.covarianceUndefinedReason !== null && ols.covarianceUndefinedReason !== "representation_unavailable") || !Array.isArray(ols.covariance) || ols.covariance.length !== expectedTerms.length || ols.covariance.some(row => !Array.isArray(row) || row.length !== expectedTerms.length || row.some(value => !(value === null && ols.covarianceUndefinedReason === "representation_unavailable") && (typeof value !== "number" || !Number.isFinite(value))))) throw Error("invalid_results_projection");
    return stats;
  }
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
  const sourceInput = ref.input === undefined ? undefined : record(ref.input);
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
    (method.id !== "ols-hc3" && !Array.isArray(record(v.statistics).groups)) ||
    !Array.isArray(v.notes)
  )
    throw Error("invalid_results_projection");
  if (sourceInput && (sourceInput.artifactId !== undefined || sourceInput.revisionId !== undefined) &&
    (typeof sourceInput.artifactId !== "string" || typeof sourceInput.revisionId !== "string"))
    throw Error("invalid_results_projection");
  if (method.id === "ols-hc3" || method.id === "welch-two-sample" || method.version === "2.0.0") {
    const input = record(ref.input), commitment = decodeAnalysisPreparationCommitment(v.preparationCommitment);
    if (
      (commitment.version === "2.0.0" && method.id !== "ols-hc3") ||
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
  if (v.localDescriptiveSourceIds !== undefined) {
    const ids = v.localDescriptiveSourceIds;
    const sources = new Set(v.sources.map((item) => String(record(item).sourceId)));
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length ||
        ids.some((id) => typeof id !== "string" || !sources.has(id))) throw Error("invalid_results_projection");
  }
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
  if (v.localDescriptive !== undefined && typeof v.localDescriptive !== "boolean")
    throw Error("invalid_results_projection");
  v.sources.forEach(source);
  const olsComparison = v.olsComparison === undefined ? null : decodeOlsComparisonTable(v.olsComparison);
  if (olsComparison) comparisonSources(olsComparison, v.sources);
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
    if (bindingMethod?.id === "ols-hc3") {
      if (typeof b.modelId !== "string" || !/^olsmodel_[a-f0-9]{32}$/.test(b.modelId) || b.group !== null || b.groupKind !== undefined || b.contrast !== undefined) throw Error("invalid_results_projection");
      const ols = record(bindingStatistics?.ols), coefficients = ols.coefficients as Record<string, unknown>[];
      if (["inputRows", "effectiveRows", "rSquared", "adjustedRSquared"].includes(String(b.metric))) {
        const expected: Record<string, unknown> = { inputRows: bindingStatistics?.inputRows, effectiveRows: ols.n, rSquared: ols.rSquared, adjustedRSquared: ols.adjustedRSquared };
        if (b.termId !== undefined || b.rawValue !== expected[String(b.metric)]) throw Error("invalid_results_projection");
      } else {
        const c = coefficients.find(coefficient => coefficient.termId === b.termId);
        if (typeof b.termId !== "string" || !c) throw Error("invalid_results_projection");
        const ci = record(c.ci95), expected: Record<string, unknown> = { coefficient: c.estimate, standardError: c.standardError, tStatistic: c.t, degreesOfFreedom: ols.degreesOfFreedom, pTwoSided: c.pTwoSided, ci95Lower: ci.lower, ci95Upper: ci.upper };
        if (!Object.hasOwn(expected, String(b.metric)) || b.rawValue !== expected[String(b.metric)]) throw Error("invalid_results_projection");
      }
    } else if (contrastMetrics.has(String(b.metric))) {
      if (bindingMethod?.id !== "welch-two-sample" || b.group !== null || b.groupKind !== undefined || !bindingStatistics)
        throw Error("invalid_results_projection");
      const contrast = record(b.contrast), w = record(bindingStatistics.welch), ci = record(w.ci95);
      const expected: Record<string, unknown> = { meanDifference: w.estimate, standardError: w.standardError, degreesOfFreedom: w.degreesOfFreedom, tStatistic: w.t, pTwoSided: w.pTwoSided, ci95Lower: ci.lower, ci95Upper: ci.upper };
      if (contrast.referenceGroup !== bindingMethod.comparison.referenceGroup || contrast.comparisonGroup !== bindingMethod.comparison.comparisonGroup || b.rawValue !== expected[String(b.metric)])
        throw Error("invalid_results_projection");
    } else if (b.contrast !== undefined) throw Error("invalid_results_projection");
    bindingIds.add(b.id);
  });
  if (olsComparison) comparisonBindings(olsComparison, v.bindings, v.sources);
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
      !Array.isArray(b.sourceIds) ||
      b.sourceIds.length === 0 ||
      b.sourceIds.some(id => typeof id !== "string" || !sourceIds.has(id)) ||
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
    if (comparison.tableJoin !== undefined && typeof comparison.tableJoin !== "boolean")
      throw Error("invalid_results_projection");
    if (
      typeof comparison.comparisonId !== "string" ||
      !Array.isArray(comparison.impacts)
    )
      throw Error("invalid_results_projection");
    source(comparison.oldSource);
    source(comparison.newSource);
    if (comparison.olsColumnChange !== undefined) {
      const change = record(comparison.olsColumnChange), before = decodeOlsComparisonTable(change.before), after = decodeOlsComparisonTable(change.after);
      if ((change.column !== "left" && change.column !== "right") || !olsComparison || !sameJson(after, olsComparison)) throw Error("invalid_results_projection");
      comparisonSources(before, v.sources);
      const index = change.column === "left" ? 0 : 1, other = index === 0 ? 1 : 0;
      if (!sameJson(before.columns[other], after.columns[other]) || before.columns[index].sourceId !== record(comparison.oldSource).sourceId || after.columns[index].sourceId !== record(comparison.newSource).sourceId) throw Error("invalid_results_projection");
    }
  }
  if (v.comparisonTarget !== undefined && v.comparisonTarget !== null) {
    const target = record(v.comparisonTarget);
    if (
      typeof target.artifactId !== "string" ||
      typeof target.revisionId !== "string"
    )
      throw Error("invalid_results_projection");
  }
  if (v.authorStatementReview !== undefined) {
    const review = record(v.authorStatementReview), target = record(review.target);
    decodeAnalysisTableJoinAuthorDecision(review.decision);
    if (v.localDescriptive !== true || record(v.comparison).tableJoin !== true ||
        typeof review.reason !== "string" || !review.reason.trim() || review.reason.length > 4096 ||
        typeof target.artifactId !== "string" || typeof target.revisionId !== "string" ||
        !sameJson(target, v.comparisonTarget)) throw Error("invalid_results_projection");
  }
  if (v.priorAuthorStatementReview !== undefined) {
    const prior = record(v.priorAuthorStatementReview), version = record(prior.version);
    const review = record(prior.review), target = record(review.target);
    decodeAnalysisTableJoinAuthorDecision(review.decision);
    if (v.localDescriptive !== true || record(v.comparison).tableJoin !== true ||
        typeof version.artifactId !== "string" || typeof version.revisionId !== "string" ||
        !Number.isSafeInteger(version.version) || Number(version.version) < 1 ||
        typeof target.artifactId !== "string" || typeof target.revisionId !== "string" ||
        typeof review.reason !== "string" || !review.reason.trim() || review.reason.length > 4096)
      throw Error("invalid_results_projection");
  }
  if (v.authorStatementReviewTarget !== undefined) {
    const target = record(v.authorStatementReviewTarget);
    if (v.localDescriptive !== true || record(v.comparison).tableJoin !== true ||
        typeof target.artifactId !== "string" || typeof target.revisionId !== "string" ||
        !v.adopted.some(raw => {
          const entry = record(raw);
          return entry.artifactId === target.artifactId && entry.revisionId === target.revisionId && entry.current === true;
        })) throw Error("invalid_results_projection");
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
  if (c.olsColumnChange !== undefined) {
    const change = record(c.olsColumnChange), before = decodeOlsComparisonTable(change.before), after = decodeOlsComparisonTable(change.after);
    if (!["left","right"].includes(String(change.column))) throw Error("invalid_results_projection");
    const retained = change.column === "left" ? 1 : 0;
    const replaced = retained === 0 ? 1 : 0, base = record(v.base);
    if (!sameJson(before.columns[retained], after.columns[retained]) || !sameJson(before, base.olsComparison) || before.columns[replaced].sourceId !== record(c.oldSource).sourceId || after.columns[replaced].sourceId !== record(c.newSource).sourceId || !Array.isArray(base.sources)) throw Error("invalid_results_projection");
    comparisonSources(before, base.sources);
    comparisonSources(after, [...base.sources.map(record), c.newSource]);
  }
  return v as unknown as ResultsComparisonDto;
}
