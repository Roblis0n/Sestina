import {
  kernelHash,
  kernelRecord,
  kernelSha,
  kernelText,
} from "./records.js";
import { agentFail, agentId, agentInt } from "./agent.js";
import { parseAnalysisMethod, type AnalysisMethod, type AnalysisStatistics } from "./analysis-workflow.js";

export const RESULTS_SCHEMA = "1.0.0" as const;
export const RESULTS_METRICS = [
  "inputRows",
  "uniqueRows",
  "duplicateRows",
  "missingValueRows",
  "nonmissingRows",
  "sum",
  "mean",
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

export interface ResultsSourceProjection {
  sourceId: string;
  ref: ResultsSourceRef;
  status: "completed" | "partial";
  method: AnalysisMethod;
  dataDictionary: Record<string, string>;
  statistics: AnalysisStatistics;
  coverage: { inputRows: number; processedRows: number; unprocessedRows: number };
  notes: string[];
}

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
  rawValue: number | null;
  displayValue: string | null;
  displayRule: "integer" | "decimal-2" | "unknown";
  denominator: { metric: ResultMetricId; value: number } | null;
  sampleDefinition: string;
  variable: string | null;
  meaning: string | null;
  unit: null;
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
  comparisonBaseDraftId?: string | null;
  /** Exact author-selected update scope frozen into a saved comparison draft. */
  updateBlockIds?: string[];
  /** Hash of the submitted save payload, allowing safe idempotent retries. */
  saveInputHash?: string;
}
export interface ResultsComparison {
  comparisonId: string;
  oldSource: ResultsSourceProjection;
  newSource: ResultsSourceProjection;
  conditionDiffs: { field: string; before: unknown; after: unknown; status: "changed" | "same" | "unknown" }[];
  metricDiffs: { metric: ResultMetricId; group: string | null; before: number | null; after: number | null; status: "changed" | "same" | "mapping_uncertain" }[];
  tableStatus: "replaceable" | "review_required" | "mapping_uncertain";
  impacts: { blockId: string; status: ResultsTextBlock["updateStatus"]; reason: string; defaultSelected: boolean }[];
  updateChoices: ResultsTextBlock["kind"][];
  coherentBlockIds: string[];
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
export function parseResultsStatistics(input: unknown): AnalysisStatistics {
  const s = kernelRecord(input, [
    "schemaVersion", "methodVersion", "inputRows", "uniqueRows", "duplicateRows",
    "missingValueRows", "nonmissingRows", "sum", "mean", "groups", "processedRows", "unprocessedRows",
  ]);
  if (s.schemaVersion !== "1.0.0" || s.methodVersion !== "1.0.0") agentFail("unsupported_schema");
  for (const key of ["inputRows", "uniqueRows", "duplicateRows", "missingValueRows", "nonmissingRows", "processedRows", "unprocessedRows"])
    agentInt(s[key], 10000);
  if (!finite(s.sum) || !Number.isSafeInteger(s.inputRows) || !Number.isSafeInteger(s.uniqueRows) ||
      !Number.isSafeInteger(s.duplicateRows) || !Number.isSafeInteger(s.missingValueRows) ||
      !Number.isSafeInteger(s.nonmissingRows) || !Number.isSafeInteger(s.processedRows) ||
      !Number.isSafeInteger(s.unprocessedRows) || Math.abs(s.sum) > 1e13)
    agentFail("result_unproven");
  if (s.mean !== null && (!finite(s.mean) || Math.abs(s.mean) > 1e9)) agentFail("result_unproven");
  if (!Array.isArray(s.groups) || s.groups.length > 1000) agentFail("result_unproven");
  const inputRows = Number(s.inputRows), uniqueRows = Number(s.uniqueRows), duplicateRows = Number(s.duplicateRows);
  const missingValueRows = Number(s.missingValueRows), nonmissingRows = Number(s.nonmissingRows);
  const processedRows = Number(s.processedRows), unprocessedRows = Number(s.unprocessedRows);
  if (inputRows !== processedRows + unprocessedRows || processedRows !== uniqueRows + duplicateRows ||
      uniqueRows !== nonmissingRows + missingValueRows ||
      (nonmissingRows === 0 ? s.mean !== null || s.sum !== 0 : s.mean === null || !closeEnough(s.mean, s.sum / nonmissingRows)))
    agentFail("result_unproven");
  const groups = s.groups.map((raw) => {
    const g = kernelRecord(raw, ["group", "uniqueRows", "nonmissingRows", "missingValueRows", "sum", "mean"]);
    kernelText(g.group, 512);
    agentInt(g.uniqueRows, 10000);
    agentInt(g.nonmissingRows, 10000);
    agentInt(g.missingValueRows, 10000);
    if (!Number.isSafeInteger(g.uniqueRows) || !Number.isSafeInteger(g.nonmissingRows) || !Number.isSafeInteger(g.missingValueRows)) agentFail("result_unproven");
    if (!finite(g.sum) || Math.abs(g.sum) > 1e13 || (g.mean !== null && (!finite(g.mean) || Math.abs(g.mean) > 1e9))) agentFail("result_unproven");
    const groupUniqueRows = g.uniqueRows, groupNonmissingRows = g.nonmissingRows, groupMissingRows = g.missingValueRows;
    if (groupUniqueRows !== groupNonmissingRows + groupMissingRows ||
        (groupNonmissingRows === 0 ? g.mean !== null || g.sum !== 0 : g.mean === null || !closeEnough(g.mean, g.sum / groupNonmissingRows)))
      agentFail("result_unproven");
    return { group: g.group, uniqueRows: groupUniqueRows, nonmissingRows: groupNonmissingRows, missingValueRows: groupMissingRows, sum: g.sum, mean: g.mean };
  });
  if (new Set(groups.map((g) => g.group)).size !== groups.length ||
      groups.reduce((n, g) => n + g.uniqueRows, 0) !== uniqueRows ||
      groups.reduce((n, g) => n + g.nonmissingRows, 0) !== nonmissingRows ||
      groups.reduce((n, g) => n + g.missingValueRows, 0) !== missingValueRows ||
      !closeEnough(groups.reduce((n, g) => n + g.sum, 0), s.sum)) agentFail("result_unproven");
  return { schemaVersion: "1.0.0", methodVersion: "1.0.0", inputRows, uniqueRows, duplicateRows, missingValueRows, nonmissingRows, sum: s.sum, mean: s.mean, groups, processedRows, unprocessedRows };
}
function closeEnough(actual: number, expected: number) {
  return Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected));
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

export function resultsBindingId(sourceId: string, metric: ResultMetricId, group: string | null) {
  agentId(sourceId);
  if (!(RESULTS_METRICS as readonly string[]).includes(metric)) agentFail("invalid_record");
  return `rb_${kernelHash({ sourceId, metric, group }).slice(0, 28)}`;
}
function display(raw: number | null, metric: ResultMetricId) {
  if (raw === null) return { value: null, rule: "unknown" as const };
  if (["inputRows", "uniqueRows", "duplicateRows", "missingValueRows", "nonmissingRows"].includes(metric))
    return { value: String(raw), rule: "integer" as const };
  return { value: raw.toFixed(2).replace(/\.00$/, "").replace(/(\.\d*[1-9])0+$/, "$1"), rule: "decimal-2" as const };
}
function metricContext(metric: ResultMetricId, group: string | null, stats: AnalysisStatistics, method: AnalysisMethod): { path: string; value: number | null; denominator: ResultsNumericBinding["denominator"]; sample: string; variable: string | null } {
  const groupStats = group === null ? null : stats.groups.find((g) => g.group === group) ?? agentFail("invalid_record");
  const source = groupStats ?? stats;
  const groupField: Record<ResultMetricId, string | undefined> = {
    inputRows: group === null ? "inputRows" : undefined,
    uniqueRows: "uniqueRows",
    duplicateRows: group === null ? "duplicateRows" : undefined,
    missingValueRows: "missingValueRows",
    nonmissingRows: "nonmissingRows",
    sum: "sum",
    mean: "mean",
  };
  const path = group === null ? metric : `groups[${JSON.stringify(group)}].${metric}`;
  const key = groupField[metric];
  if (!key) agentFail("invalid_record");
  const value = (source as unknown as Record<string, number | null>)[key];
  const denominator = ["sum", "mean"].includes(metric)
    ? { metric: "nonmissingRows" as const, value: groupStats?.nonmissingRows ?? stats.nonmissingRows }
    : metric === "nonmissingRows" ? { metric: "uniqueRows" as const, value: groupStats?.uniqueRows ?? stats.uniqueRows } : null;
  const variable = ["sum", "mean", "missingValueRows", "nonmissingRows"].includes(metric) ? method.variables.value : null;
  const groupPrefix = group === null ? "" : `Group ${JSON.stringify(group)}; `;
  const sample: Record<ResultMetricId, string> = {
    inputRows: "Input records included in the execution snapshot",
    uniqueRows: "Records retained after the declared duplicate rule",
    duplicateRows: "Records excluded by the declared duplicate rule",
    missingValueRows: `Retained records with missing ${method.variables.value}`,
    nonmissingRows: `Retained records with observed ${method.variables.value}`,
    sum: `Sum among retained records with observed ${method.variables.value}`,
    mean: `Mean among retained records with observed ${method.variables.value}`,
  };
  return { path, value: value ?? null, denominator, sample: `${groupPrefix}${sample[metric]}`, variable };
}
export function buildResultsBindings(source: ResultsSourceProjection, metrics: readonly ResultMetricId[], groups: readonly string[]) {
  const bindings: ResultsNumericBinding[] = [];
  for (const metric of metrics) {
    const overall = metricContext(metric, null, source.statistics, source.method), shown = display(overall.value, metric);
    bindings.push({ id: resultsBindingId(source.sourceId, metric, null), sourceId: source.sourceId, fieldPath: overall.path, metric, group: null, rawValue: overall.value, displayValue: shown.value, displayRule: shown.rule, denominator: overall.denominator, sampleDefinition: overall.sample, variable: overall.variable, meaning: overall.variable ? source.dataDictionary[overall.variable] ?? null : null, unit: null, methodConditions: { methodId: source.method.id, methodVersion: source.method.version, missing: source.method.missing, duplicates: source.method.duplicates } });
    for (const group of groups) {
      if (["inputRows", "duplicateRows"].includes(metric)) continue;
      const context = metricContext(metric, group, source.statistics, source.method), value = display(context.value, metric);
      bindings.push({ id: resultsBindingId(source.sourceId, metric, group), sourceId: source.sourceId, fieldPath: context.path, metric, group, rawValue: context.value, displayValue: value.value, displayRule: value.rule, denominator: context.denominator, sampleDefinition: context.sample, variable: context.variable, meaning: context.variable ? source.dataDictionary[context.variable] ?? null : null, unit: null, methodConditions: { methodId: source.method.id, methodVersion: source.method.version, missing: source.method.missing, duplicates: source.method.duplicates } });
    }
  }
  return bindings;
}

export function parseResultsSourceProjection(input: unknown): ResultsSourceProjection {
  const v = kernelRecord(input, ["sourceId", "ref", "status", "method", "dataDictionary", "statistics", "coverage", "notes"]), ref = parseResultsSourceRef(v.ref);
  if (v.sourceId !== resultsSourceId(ref) || !["completed", "partial"].includes(String(v.status))) agentFail("result_unproven");
  const dictionary = v.dataDictionary && typeof v.dataDictionary === "object" && !Array.isArray(v.dataDictionary) ? v.dataDictionary as Record<string, unknown> : agentFail("invalid_record");
  const method = parseAnalysisMethod(v.method), statistics = parseResultsStatistics(v.statistics), dict = kernelRecord(dictionary, Object.keys(dictionary));
  if (kernelHash(method) !== ref.methodDigest) agentFail("result_unproven");
  for (const value of Object.values(dict)) kernelText(value, 2048);
  const coverage = kernelRecord(v.coverage, ["inputRows", "processedRows", "unprocessedRows"]);
  for (const key of ["inputRows", "processedRows", "unprocessedRows"]) { agentInt(coverage[key], 10000); if (!Number.isSafeInteger(coverage[key])) agentFail("result_unproven"); }
  if (coverage.inputRows !== statistics.inputRows || coverage.processedRows !== statistics.processedRows || coverage.unprocessedRows !== statistics.unprocessedRows ||
    (v.status === "completed" && (statistics.unprocessedRows !== 0 || statistics.processedRows !== statistics.inputRows)) ||
    (v.status === "partial" && (statistics.processedRows <= 0 || statistics.unprocessedRows <= 0))) agentFail("result_unproven");
  if (!Array.isArray(v.notes) || v.notes.length > 32) agentFail("invalid_record"); v.notes.forEach((note) => { kernelText(note, 2048); });
  return { sourceId: v.sourceId, ref, status: v.status as ResultsSourceProjection["status"], method, dataDictionary: dict as Record<string, string>, statistics, coverage: { inputRows: coverage.inputRows, processedRows: coverage.processedRows, unprocessedRows: coverage.unprocessedRows }, notes: v.notes as string[] };
}

export function parseResultsDraftConfig(input: unknown): ResultsDraftConfig {
  const v = kernelRecord(input, ["selectedSources", "metrics", "groups", "bindingCatalog", "writingGoal", "confirmed"]);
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
  if (new Set(groups).size !== groups.length || groups.some((group) => !projection.statistics.groups.some((g) => g.group === group))) agentFail("invalid_record");
  const bindingCatalog = buildResultsBindings(projection, metrics, groups), suppliedCatalog = v.bindingCatalog;
  if (!Array.isArray(suppliedCatalog) || kernelHash(suppliedCatalog) !== kernelHash(bindingCatalog)) agentFail("result_unproven");
  kernelText(v.writingGoal, 8192);
  if (v.confirmed !== true) agentFail("authority_required");
  return { selectedSources: sources, metrics, groups, bindingCatalog, writingGoal: v.writingGoal, confirmed: true };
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

export function resultsTableMarkdown(bindings: readonly ResultsNumericBinding[], groups: readonly string[]) {
  const metrics = [...new Set(bindings.filter((b) => b.group === null).map((b) => b.metric))];
  const cell = (value: string) => value.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
  const rows = [
    `| 分组 / Group | ${metrics.map((m) => m).join(" | ")} |`,
    `| ${["---", ...metrics.map(() => "---")].join(" | ")} |`,
    ...[null, ...groups].map((group) => `| ${cell(group ?? "Overall / 总体")} | ${metrics.map((metric) => {
      const binding = bindings.find((b) => b.metric === metric && b.group === group);
      if (!binding) return "不适用 / N/A";
      return binding.displayValue ?? "未知 / Unknown";
    }).map(cell).join(" | ")} |`),
  ];
  return rows.join("\n");
}
export function renderResultsText(text: string, bindings: readonly ResultsNumericBinding[]) {
  const byId = new Map(bindings.map((b) => [b.id, b.displayValue ?? "未知 / Unknown"]));
  return text.replace(placeholder, (_whole, id: string) => byId.get(id) ?? "[待校准]");
}
