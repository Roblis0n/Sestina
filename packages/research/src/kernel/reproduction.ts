import { agentFail, agentId } from "./agent.js";
import { kernelHash, kernelRecord, kernelText, kernelSha } from "./records.js";
import {
  parseMaterialSourceRef,
  type MaterialSourceRef,
} from "../artifact/managed-material.js";
import { parseWorkflowInput, type WorkflowInput } from "./workflows.js";
import { parseAnalysisMethod, type AnalysisOlsResult, type AnalysisStatistics } from "./analysis-workflow.js";
import {
  RESULTS_METRICS,
  buildResultsBindings,
  parseResultsSourceRef,
  resultsOlsModelId,
  type ResultMetricId,
  type ResultsNumericBinding,
  type ResultsSourceRef,
  type ResultsSourceProjection,
} from "./results.js";

export type ReproductionRule =
  | { kind: "unconfirmed" }
  | { kind: "absolute"; absolute: number; reason: string }
  | {
      kind: "relative";
      relative: number;
      nearZero: number;
      zeroPolicy: "uncomparable";
      reason: string;
    }
  | {
      kind: "combined";
      absolute: number;
      relative: number;
      combine: "all" | "any";
      nearZero: number;
      zeroPolicy: "uncomparable" | "absolute";
      reason: string;
    }
  | {
      kind: "interval";
      lower: number;
      upper: number;
      lowerInclusive: boolean;
      upperInclusive: boolean;
      reason: string;
    };
export type ReproductionJudgment =
  | "within_tolerance"
  | "outside_tolerance"
  | "rule_unconfirmed"
  | "mapping_uncertain"
  | "unit_uncertain"
  | "scope_uncertain"
  | "missing_material"
  | "missing_result"
  | "not_estimable"
  | "unsupported"
  | "partial"
  | "failed_or_unknown";
export interface ReproductionNumberComparison {
  actual: number | null;
  absoluteDifference: number | null;
  relativeDifference: number | null;
  judgment: ReproductionJudgment;
}
function finite(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v))
    return agentFail("invalid_record");
  return v;
}
function nonnegative(v: unknown) {
  const n = finite(v);
  if (n < 0) agentFail("invalid_record");
  return n;
}
function optionalText(v: unknown, max = 4096): string | null {
  if (v === null) return null;
  kernelText(v, max);
  return v;
}
export function parseReproductionRule(input: unknown): ReproductionRule {
  const v = kernelRecord(input, [
    "kind",
    "absolute",
    "relative",
    "nearZero",
    "zeroPolicy",
    "combine",
    "lower",
    "upper",
    "lowerInclusive",
    "upperInclusive",
    "reason",
  ]);
  if (v.kind === "unconfirmed") {
    if (Object.keys(v).length !== 1) agentFail("invalid_record");
    return { kind: "unconfirmed" };
  }
  kernelText(v.reason, 4096);
  if (!v.reason.trim()) agentFail("invalid_record");
  if (v.kind === "absolute")
    return {
      kind: "absolute",
      absolute: nonnegative(v.absolute),
      reason: v.reason,
    };
  if (v.kind === "interval") {
    const lower = finite(v.lower),
      upper = finite(v.upper);
    if (
      lower > upper ||
      typeof v.lowerInclusive !== "boolean" ||
      typeof v.upperInclusive !== "boolean" ||
      (lower === upper && (!v.lowerInclusive || !v.upperInclusive))
    )
      agentFail("invalid_record");
    return {
      kind: "interval",
      lower,
      upper,
      lowerInclusive: v.lowerInclusive,
      upperInclusive: v.upperInclusive,
      reason: v.reason,
    };
  }
  if (v.kind !== "relative" && v.kind !== "combined")
    agentFail("invalid_record");
  const relative = nonnegative(v.relative),
    nearZero = nonnegative(v.nearZero);
  if (v.kind === "relative") {
    if (v.zeroPolicy !== "uncomparable") agentFail("invalid_record");
    return {
      kind: "relative",
      relative,
      nearZero,
      zeroPolicy: "uncomparable",
      reason: v.reason,
    };
  }
  if (
    !["all", "any"].includes(String(v.combine)) ||
    !["uncomparable", "absolute"].includes(String(v.zeroPolicy))
  )
    agentFail("invalid_record");
  return {
    kind: "combined",
    absolute: nonnegative(v.absolute),
    relative,
    nearZero,
    combine: v.combine as "all" | "any",
    zeroPolicy: v.zeroPolicy as "absolute" | "uncomparable",
    reason: v.reason,
  };
}
export function compareReproductionNumber(
  target: number | null,
  actual: number | null,
  input: unknown,
): ReproductionNumberComparison {
  const rule = parseReproductionRule(input);
  if (target !== null) finite(target);
  if (actual !== null) finite(actual);
  const result: ReproductionNumberComparison = {
    actual,
    absoluteDifference: null,
    relativeDifference: null,
    judgment: target === null ? "missing_material" : "missing_result",
  };
  if (target === null || actual === null) return result;
  const delta = Math.abs(actual - target);
  if (!Number.isFinite(delta)) return { ...result, judgment: "unsupported" };
  result.absoluteDifference = delta;
  const nearZero = "nearZero" in rule ? rule.nearZero : 0;
  const relative =
    Math.abs(target) > nearZero ? delta / Math.abs(target) : null;
  result.relativeDifference =
    relative !== null && Number.isFinite(relative) ? relative : null;
  let pass: boolean;
  if (rule.kind === "unconfirmed")
    return { ...result, judgment: "rule_unconfirmed" };
  if (rule.kind === "absolute") pass = delta <= rule.absolute;
  else if (rule.kind === "interval")
    pass =
      (rule.lowerInclusive ? actual >= rule.lower : actual > rule.lower) &&
      (rule.upperInclusive ? actual <= rule.upper : actual < rule.upper);
  else if (result.relativeDifference === null) {
    if (rule.kind !== "combined" || rule.zeroPolicy !== "absolute")
      return { ...result, judgment: "rule_unconfirmed" };
    pass = delta <= rule.absolute;
  } else if (rule.kind === "relative")
    pass = result.relativeDifference <= rule.relative;
  else
    pass =
      rule.combine === "all"
        ? delta <= rule.absolute && result.relativeDifference <= rule.relative
        : delta <= rule.absolute || result.relativeDifference <= rule.relative;
  return {
    ...result,
    judgment: pass ? "within_tolerance" : "outside_tolerance",
  };
}

export interface ReproductionTarget {
  id: string;
  kind: "numeric" | "qualitative" | "proof";
  source: {
    ref: MaterialSourceRef;
    start: number;
    end: number;
    quote: string;
  } | null;
  manualLocator: string | null;
  metric: string;
  definition: string | null;
  sample: string | null;
  reportedText: string;
  value: number | null;
  unit: string | null;
  precision: string | null;
  requiredData: string[];
  requiredCode: string[];
  missing: string[];
  mapping: {
    metric: ResultMetricId;
    group: string | null;
    /** Present only for the explicit null-label group bucket; absent preserves old overall mappings. */
    groupKind?: "missing";
    /** Ordered, never implicitly reversed. Only used by the 1.1 Welch contract. */
    contrast?: { referenceGroup: string; comparisonGroup: string };
    outputUnit: string | null;
    scopeBasis: string | null;
    conversion: { scale: number; offset: number; reason: string } | null;
  } | null;
  /** Author's explicit statement about the paper, not an inferred method. */
  reportedMethod?: {
    id: "welch-two-sample" | "other" | "unknown";
    tails: "two-sided" | "one-sided" | "unknown";
    confidenceLevel: number | null;
  };
  /** A rounded display or a threshold must not be treated as an exact observation. */
  reportedValueKind?: "exact" | "rounded" | "threshold" | "unknown";
  /** Present only on the dedicated OLS contract; term IDs are explicit input identities. */
  olsMapping?: { termId: string | null; metric: OlsReproductionMetric } | null;
  rule: ReproductionRule;
}
export type OlsReproductionMetric = "effectiveRows" | "rSquared" | "adjustedRSquared" | "coefficient" | "standardError" | "degreesOfFreedom" | "tStatistic" | "pTwoSided" | "ci95Lower" | "ci95Upper";
export interface OlsPaperVariable {
  name: string | null;
  definition: string | null;
  unit: string | null;
  localField: string | null;
}
export interface OlsPaperModel {
  source: ReproductionTarget["source"];
  tableLocator: string | null;
  modelColumn: string | null;
  outcome: OlsPaperVariable;
  predictors: (OlsPaperVariable & { role: "predictor" | "control" })[];
  intercept: "included" | "excluded" | "unknown";
  weights: "none" | "weighted" | "unknown";
  sample: string | null;
  missing: "complete_cases" | "other" | "unknown";
  estimator: "ols" | "other" | "unknown";
  covariance: "hc3" | "classical" | "clustered" | "other" | "unknown";
  tails: "two-sided" | "one-sided" | "unknown";
  confidenceLevel: number | null;
  referenceDistribution: "student-t" | "normal" | "other" | "unknown";
  degreesOfFreedom: "n-k" | "other" | "unknown";
}
export type OlsReproductionSelection =
  | { kind: "prospective" }
  | { kind: "result"; sourceRef: ResultsSourceRef; modelId: string; table?: { artifactId: string; revisionId: string; column: "left" | "right" } };
interface ReproductionContractFields {
  title: string;
  dataOrigin:
    | "original_declared"
    | "reconstructed_declared"
    | "synthetic_demo"
    | "unknown";
  dataOriginNote: string;
  targets: ReproductionTarget[];
  workflow: WorkflowInput | null;
  patch: {
    originalCode: string;
    reason: string;
    semanticImpact: string;
  } | null;
  conditions: string;
  confirmed: boolean;
}
/** Historical contracts keep their original shape and remain separately discriminated. */
export type ReproductionContract =
  | (ReproductionContractFields & { schemaVersion: "1.0.0" | "1.1.0"; ols?: never })
  | (ReproductionContractFields & { schemaVersion: "ols-reproduction/1.0.0"; ols: { paper: OlsPaperModel; selection: OlsReproductionSelection } });
function texts(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 64)
    return agentFail("invalid_record");
  return value.map((x) => {
    kernelText(x, 4096);
    return x;
  });
}
export function parseReproductionContract(
  input: unknown,
): ReproductionContract {
  if (input !== null && typeof input === "object" && Reflect.get(input, "schemaVersion") === "ols-reproduction/1.0.0")
    return parseOlsReproductionContract(input);
  const v = kernelRecord(input, [
    "schemaVersion",
    "title",
    "dataOrigin",
    "dataOriginNote",
    "targets",
    "workflow",
    "patch",
    "conditions",
    "confirmed",
  ]);
  if (v.schemaVersion !== "1.0.0" && v.schemaVersion !== "1.1.0") agentFail("unsupported_schema");
  const welchContract = v.schemaVersion === "1.1.0";
  kernelText(v.title, 512);
  kernelText(v.dataOriginNote, 4096, true);
  kernelText(v.conditions, 8192, true);
  if (
    ![
      "original_declared",
      "reconstructed_declared",
      "synthetic_demo",
      "unknown",
    ].includes(String(v.dataOrigin)) ||
    typeof v.confirmed !== "boolean" ||
    !Array.isArray(v.targets) ||
    !v.targets.length ||
    v.targets.length > 64
  )
    agentFail("invalid_record");
  const targets = v.targets.map((raw): ReproductionTarget => {
    const t = kernelRecord(raw, [
      "id",
      "kind",
      "source",
      "manualLocator",
      "metric",
      "definition",
      "sample",
      "reportedText",
      "value",
      "unit",
      "precision",
      "requiredData",
      "requiredCode",
      "missing",
      "mapping",
      "rule",
      ...(welchContract ? ["reportedMethod", "reportedValueKind"] : []),
    ]);
    agentId(t.id);
    kernelText(t.metric, 512);
    kernelText(t.reportedText, 2048, true);
    if (!["numeric", "qualitative", "proof"].includes(String(t.kind)))
      agentFail("invalid_record");
    let source: ReproductionTarget["source"] = null;
    if (t.source !== null) {
      const s = kernelRecord(t.source, ["ref", "start", "end", "quote"]),
        ref = parseMaterialSourceRef(s.ref);
      kernelText(s.quote, 16384);
      if (
        !Number.isSafeInteger(s.start) ||
        !Number.isSafeInteger(s.end) ||
        Number(s.start) < 0 ||
        Number(s.end) !== Number(s.start) + s.quote.length
      )
        agentFail("invalid_record");
      source = {
        ref,
        start: Number(s.start),
        end: Number(s.end),
        quote: s.quote,
      };
    }
    let mapping: ReproductionTarget["mapping"] = null;
    if (t.mapping !== null) {
      const m = kernelRecord(t.mapping, [
        "metric",
        "group",
        "groupKind",
        "outputUnit",
        "scopeBasis",
        "conversion",
        ...(welchContract ? ["contrast"] : []),
      ]);
      if (!(RESULTS_METRICS as readonly unknown[]).includes(m.metric))
        agentFail("invalid_record");
      if (m.groupKind !== undefined && (m.groupKind !== "missing" || m.group !== null)) agentFail("invalid_record");
      let contrast: NonNullable<ReproductionTarget["mapping"]>["contrast"];
      if (m.contrast !== undefined) {
        const c = kernelRecord(m.contrast, ["referenceGroup", "comparisonGroup"]);
        kernelText(c.referenceGroup, 512);
        kernelText(c.comparisonGroup, 512);
        if (!c.referenceGroup.trim() || !c.comparisonGroup.trim() || c.referenceGroup === c.comparisonGroup) agentFail("invalid_record");
        contrast = { referenceGroup: c.referenceGroup, comparisonGroup: c.comparisonGroup };
        if (m.group !== null || m.groupKind !== undefined || !["meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"].includes(String(m.metric))) agentFail("invalid_record");
      }
      let conversion: NonNullable<ReproductionTarget["mapping"]>["conversion"] =
        null;
      if (m.conversion !== null) {
        const c = kernelRecord(m.conversion, ["scale", "offset", "reason"]);
        kernelText(c.reason, 4096);
        if (!c.reason.trim() || finite(c.scale) === 0)
          agentFail("invalid_record");
        conversion = {
          scale: finite(c.scale),
          offset: finite(c.offset),
          reason: c.reason,
        };
      }
      mapping = {
        metric: m.metric as ResultMetricId,
        group: optionalText(m.group, 512),
        ...(m.groupKind === "missing" ? { groupKind: "missing" as const } : {}),
        ...(contrast ? { contrast } : {}),
        outputUnit: optionalText(m.outputUnit, 128),
        scopeBasis: optionalText(m.scopeBasis),
        conversion,
      };
    }
    let reportedMethod: ReproductionTarget["reportedMethod"];
    let reportedValueKind: ReproductionTarget["reportedValueKind"];
    if (welchContract) {
      const method = kernelRecord(t.reportedMethod, ["id", "tails", "confidenceLevel"]);
      if (!["welch-two-sample", "other", "unknown"].includes(String(method.id)) ||
          !["two-sided", "one-sided", "unknown"].includes(String(method.tails)) ||
          (method.confidenceLevel !== null && (finite(method.confidenceLevel) <= 0 || Number(method.confidenceLevel) >= 1)) ||
          !["exact", "rounded", "threshold", "unknown"].includes(String(t.reportedValueKind))) agentFail("invalid_record");
      reportedMethod = { id: method.id as "welch-two-sample" | "other" | "unknown", tails: method.tails as "two-sided" | "one-sided" | "unknown", confidenceLevel: method.confidenceLevel === null ? null : finite(method.confidenceLevel) };
      reportedValueKind = t.reportedValueKind as ReproductionTarget["reportedValueKind"];
      if (reportedValueKind === "threshold" && t.value !== null) agentFail("invalid_record");
    }
    return {
      id: t.id,
      kind: t.kind as ReproductionTarget["kind"],
      source,
      manualLocator: optionalText(t.manualLocator),
      metric: t.metric,
      definition: optionalText(t.definition),
      sample: optionalText(t.sample),
      reportedText: t.reportedText,
      value: t.value === null ? null : finite(t.value),
      unit: optionalText(t.unit, 128),
      precision: optionalText(t.precision),
      requiredData: texts(t.requiredData),
      requiredCode: texts(t.requiredCode),
      missing: texts(t.missing),
      mapping,
      ...(welchContract ? { reportedMethod, reportedValueKind } : {}),
      rule: parseReproductionRule(t.rule),
    };
  });
  if (new Set(targets.map((t) => t.id)).size !== targets.length)
    agentFail("invalid_record");
  const workflow = v.workflow === null ? null : parseWorkflowInput(v.workflow);
  if (workflow && workflow.kind !== "analysis") agentFail("invalid_record");
  if (welchContract && workflow && parseAnalysisMethod(workflow.config.method).id !== "welch-two-sample") agentFail("invalid_record");
  let patch: ReproductionContract["patch"] = null;
  if (v.patch !== null) {
    const p = kernelRecord(v.patch, [
      "originalCode",
      "reason",
      "semanticImpact",
    ]);
    kernelText(p.originalCode, 262144);
    kernelText(p.reason, 8192);
    kernelText(p.semanticImpact, 8192);
    patch = {
      originalCode: p.originalCode,
      reason: p.reason,
      semanticImpact: p.semanticImpact,
    };
  }
  return {
    schemaVersion: v.schemaVersion,
    title: v.title,
    dataOrigin: v.dataOrigin as ReproductionContract["dataOrigin"],
    dataOriginNote: v.dataOriginNote,
    targets,
    workflow,
    patch,
    conditions: v.conditions,
    confirmed: v.confirmed,
  };
}

const OLS_MODEL_METRICS: readonly OlsReproductionMetric[] = ["effectiveRows", "rSquared", "adjustedRSquared"];
const OLS_TERM_METRICS: readonly OlsReproductionMetric[] = ["coefficient", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"];

function parseOlsQuote(input: unknown): ReproductionTarget["source"] {
  if (input === null) return null;
  const s = kernelRecord(input, ["ref", "start", "end", "quote"]);
  const ref = parseMaterialSourceRef(s.ref);
  kernelText(s.quote, 16384);
  if (!Number.isSafeInteger(s.start) || !Number.isSafeInteger(s.end) || Number(s.start) < 0 || Number(s.end) !== Number(s.start) + s.quote.length) agentFail("invalid_record");
  return { ref, start: Number(s.start), end: Number(s.end), quote: s.quote };
}
function parseOlsVariable(input: unknown, role: false): OlsPaperVariable;
function parseOlsVariable(input: unknown, role: true): OlsPaperVariable & { role: "predictor" | "control" };
function parseOlsVariable(input: unknown, role: boolean): OlsPaperVariable | (OlsPaperVariable & { role: "predictor" | "control" }) {
  const v = kernelRecord(input, ["name", "definition", "unit", "localField", ...(role ? ["role"] : [])]);
  if (role && v.role !== "predictor" && v.role !== "control") agentFail("invalid_record");
  const variable = { name: optionalText(v.name, 512), definition: optionalText(v.definition, 4096), unit: optionalText(v.unit, 128), localField: optionalText(v.localField, 512) };
  return role ? { ...variable, role: v.role as "predictor" | "control" } : variable;
}
function parseOlsReproductionContract(input: unknown): ReproductionContract {
  const v = kernelRecord(input, ["schemaVersion", "title", "dataOrigin", "dataOriginNote", "targets", "workflow", "patch", "conditions", "confirmed", "ols"]);
  kernelText(v.title, 512); kernelText(v.dataOriginNote, 4096, true); kernelText(v.conditions, 8192, true);
  // Nine terms (eight predictors plus intercept) × seven metrics and three
  // model metrics already require 66 targets. Historical contracts retain 64.
  if (!["original_declared", "reconstructed_declared", "synthetic_demo", "unknown"].includes(String(v.dataOrigin)) || typeof v.confirmed !== "boolean" || !Array.isArray(v.targets) || !v.targets.length || v.targets.length > 128) agentFail("invalid_record");
  const ols = kernelRecord(v.ols, ["paper", "selection"]), p = kernelRecord(ols.paper, ["source", "tableLocator", "modelColumn", "outcome", "predictors", "intercept", "weights", "sample", "missing", "estimator", "covariance", "tails", "confidenceLevel", "referenceDistribution", "degreesOfFreedom"]);
  if (!Array.isArray(p.predictors) || p.predictors.length > 64 || !["included", "excluded", "unknown"].includes(String(p.intercept)) || !["none", "weighted", "unknown"].includes(String(p.weights)) || !["complete_cases", "other", "unknown"].includes(String(p.missing)) || !["ols", "other", "unknown"].includes(String(p.estimator)) || !["hc3", "classical", "clustered", "other", "unknown"].includes(String(p.covariance)) || !["two-sided", "one-sided", "unknown"].includes(String(p.tails)) || !["student-t", "normal", "other", "unknown"].includes(String(p.referenceDistribution)) || !["n-k", "other", "unknown"].includes(String(p.degreesOfFreedom))) agentFail("invalid_record");
  const confidenceLevel = p.confidenceLevel === null ? null : finite(p.confidenceLevel);
  if (confidenceLevel !== null && (confidenceLevel <= 0 || confidenceLevel >= 1)) agentFail("invalid_record");
  const predictors = p.predictors.map(raw => parseOlsVariable(raw, true));
  const knownFields = predictors.map(x => x.localField).filter((x): x is string => x !== null);
  if (new Set(knownFields).size !== knownFields.length) agentFail("invalid_record");
  const paper: OlsPaperModel = { source: parseOlsQuote(p.source), tableLocator: optionalText(p.tableLocator), modelColumn: optionalText(p.modelColumn), outcome: parseOlsVariable(p.outcome, false), predictors, intercept: p.intercept as OlsPaperModel["intercept"], weights: p.weights as OlsPaperModel["weights"], sample: optionalText(p.sample), missing: p.missing as OlsPaperModel["missing"], estimator: p.estimator as OlsPaperModel["estimator"], covariance: p.covariance as OlsPaperModel["covariance"], tails: p.tails as OlsPaperModel["tails"], confidenceLevel, referenceDistribution: p.referenceDistribution as OlsPaperModel["referenceDistribution"], degreesOfFreedom: p.degreesOfFreedom as OlsPaperModel["degreesOfFreedom"] };
  const selected = kernelRecord(ols.selection, ["kind", "sourceRef", "modelId", "table"]);
  let selection: OlsReproductionSelection;
  if (selected.kind === "prospective") {
    if (Object.keys(selected).length !== 1) agentFail("invalid_record");
    selection = { kind: "prospective" };
  } else if (selected.kind === "result") {
    const sourceRef = parseResultsSourceRef(selected.sourceRef);
    agentId(selected.modelId);
    let table: Extract<OlsReproductionSelection, {kind: "result"}>["table"];
    if (selected.table !== undefined) {
      const t = kernelRecord(selected.table, ["artifactId", "revisionId", "column"]);
      agentId(t.artifactId); agentId(t.revisionId);
      if (t.column !== "left" && t.column !== "right") agentFail("invalid_record");
      table = { artifactId: t.artifactId, revisionId: t.revisionId, column: t.column };
    }
    selection = { kind: "result", sourceRef, modelId: selected.modelId, ...(table ? { table } : {}) };
  } else return agentFail("invalid_record");
  const targets = v.targets.map((raw): ReproductionTarget => {
    const t = kernelRecord(raw, ["id", "kind", "source", "manualLocator", "metric", "definition", "sample", "reportedText", "value", "unit", "precision", "requiredData", "requiredCode", "missing", "mapping", "reportedValueKind", "olsMapping", "rule"]);
    agentId(t.id); kernelText(t.metric, 512); kernelText(t.reportedText, 2048, true);
    if (!["numeric", "qualitative", "proof"].includes(String(t.kind)) || t.mapping !== null || !["exact", "rounded", "threshold", "unknown"].includes(String(t.reportedValueKind))) agentFail("invalid_record");
    let mapping: ReproductionTarget["olsMapping"] = null;
    if (t.olsMapping !== null) {
      const m = kernelRecord(t.olsMapping, ["termId", "metric"]);
      if (m.termId === null) {
        if (!OLS_MODEL_METRICS.includes(m.metric as OlsReproductionMetric)) agentFail("invalid_record");
      } else {
        kernelText(m.termId, 518);
        if (!(m.termId === "intercept" || (m.termId.startsWith("field:") && m.termId.slice(6).trim())) || !OLS_TERM_METRICS.includes(m.metric as OlsReproductionMetric)) agentFail("invalid_record");
      }
      mapping = { termId: m.termId, metric: m.metric as OlsReproductionMetric };
    }
    const value = t.value === null ? null : finite(t.value);
    if (t.reportedValueKind === "threshold" && value !== null) agentFail("invalid_record");
    const targetSource = parseOlsQuote(t.source);
    if (paper.source && targetSource && ["projectId", "artifactId", "revisionId", "digest", "originalDigest"].some(key => paper.source?.ref[key as keyof MaterialSourceRef] !== targetSource.ref[key as keyof MaterialSourceRef])) agentFail("relation_mismatch");
    const rule = parseReproductionRule(t.rule);
    if (kernelHash(t.rule) !== kernelHash(rule)) agentFail("invalid_record");
    return { id: t.id, kind: t.kind as ReproductionTarget["kind"], source: targetSource, manualLocator: optionalText(t.manualLocator), metric: t.metric, definition: optionalText(t.definition), sample: optionalText(t.sample), reportedText: t.reportedText, value, unit: optionalText(t.unit, 128), precision: optionalText(t.precision), requiredData: texts(t.requiredData), requiredCode: texts(t.requiredCode), missing: texts(t.missing), mapping: null, olsMapping: mapping, reportedValueKind: t.reportedValueKind as ReproductionTarget["reportedValueKind"], rule };
  });
  if (new Set(targets.map(t => t.id)).size !== targets.length) agentFail("invalid_record");
  const workflow = v.workflow === null ? null : parseWorkflowInput(v.workflow);
  if (workflow && (workflow.kind !== "analysis" || parseAnalysisMethod(workflow.config.method).id !== "ols-hc3")) agentFail("invalid_record");
  let patch: ReproductionContract["patch"] = null;
  if (v.patch !== null) {
    const item = kernelRecord(v.patch, ["originalCode", "reason", "semanticImpact"]);
    kernelText(item.originalCode, 262144); kernelText(item.reason, 8192); kernelText(item.semanticImpact, 8192);
    patch = { originalCode: item.originalCode, reason: item.reason, semanticImpact: item.semanticImpact };
  }
  return { schemaVersion: "ols-reproduction/1.0.0", title: v.title, dataOrigin: v.dataOrigin as ReproductionContract["dataOrigin"], dataOriginNote: v.dataOriginNote, targets, workflow, patch, conditions: v.conditions, confirmed: v.confirmed, ols: { paper, selection } };
}
export interface ReproductionOrigin {
  schemaVersion: "1.0.0";
  contractId: string;
  contractDigest: string;
  requestId: string;
}
export function parseReproductionOrigin(input: unknown): ReproductionOrigin {
  const v = kernelRecord(input, [
    "schemaVersion",
    "contractId",
    "contractDigest",
    "requestId",
  ]);
  if (v.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
  agentId(v.contractId);
  agentId(v.requestId);
  kernelSha(v.contractDigest);
  return v as unknown as ReproductionOrigin;
}

const WELCH_GROUP_METRICS: readonly ResultMetricId[] = ["nonmissingRows", "mean", "sampleStandardDeviation"];
const WELCH_CONTRAST_METRICS: readonly ResultMetricId[] = ["meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"];
const WELCH_DIMENSIONLESS_METRICS: readonly ResultMetricId[] = ["degreesOfFreedom", "tStatistic", "pTwoSided"];

/** Only an explicit, exactly matching interval represents a reported p threshold. */
function thresholdIntervalMatches(target: ReproductionTarget): boolean {
  if (target.mapping?.metric !== "pTwoSided" || target.value !== null || target.rule.kind !== "interval") return false;
  const match = /^\s*(?:p\s*)?(<=|>=|<|>|≤|≥)\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*$/i.exec(target.reportedText);
  if (!match) return false;
  const bound = Number(match[2]);
  if (!Number.isFinite(bound) || bound < 0 || bound > 1) return false;
  const r = target.rule;
  if (match[1] === "<" || match[1] === "<=" || match[1] === "≤")
    return r.lower === 0 && r.lowerInclusive && r.upper === bound && r.upperInclusive === (match[1] !== "<");
  return r.upper === 1 && r.upperInclusive && r.lower === bound && r.lowerInclusive === (match[1] !== ">");
}

export type OlsConditionState = "matched" | "mismatch" | "unproven";
export interface OlsReproductionComparison extends ReproductionNumberComparison {
  rawActual: number | null;
  binding: ResultsNumericBinding | null;
  undefinedReason: string | null;
  comparisonReason: string | null;
  numericJudgment: ReproductionJudgment;
  valueStatus: "available" | "not_in_model" | "not_estimable" | "probability_underflow" | "representation_unavailable" | "missing_result" | "not_executed" | "failed" | "cancelled" | "execution_unknown" | "running";
  log10Probability: number | null;
  conditions: { identity: OlsConditionState; model: OlsConditionState; variables: OlsConditionState; units: OlsConditionState; sample: "unproven"; inference: OlsConditionState | "not_required" };
}
function olsCondition(values: readonly (boolean | null)[]): OlsConditionState {
  return values.some(v => v === false) ? "mismatch" : values.some(v => v === null) ? "unproven" : "matched";
}
function olsEquality(actual: unknown, expected: unknown): boolean | null {
  return actual === null || actual === undefined || actual === "unknown" ? null : actual === expected;
}
/** The rule must preserve the exact published threshold, including endpoints. */
function olsThreshold(target: ReproductionTarget): { operator: string; bound: number } | null {
  if (target.olsMapping?.metric !== "pTwoSided" || target.value !== null || target.rule.kind !== "interval") return null;
  const match = /^\s*(?:p\s*)?(<=|>=|<|>|≤|≥)\s*([+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*$/i.exec(target.reportedText);
  if (!match) return null;
  const bound = Number(match[2]);
  // A positive literal that underflows as a JS number cannot be represented by
  // the numeric interval contract and must never silently become zero.
  if (!Number.isFinite(bound) || bound < 0 || bound > 1 || (bound === 0 && /[1-9]/.test((match[2] ?? "").split(/e/i)[0] ?? ""))) return null;
  const r = target.rule, upperBound = match[1] === "<" || match[1] === "<=" || match[1] === "≤";
  if (upperBound ? !(r.lower === 0 && r.lowerInclusive && r.upper === bound && r.upperInclusive === (match[1] !== "<")) : !(r.upper === 1 && r.upperInclusive && r.lower === bound && r.lowerInclusive === (match[1] !== ">"))) return null;
  return { operator: match[1] ?? "", bound };
}
function olsThresholdPass(value: number | null, log10: number | null, threshold: { operator: string; bound: number }): boolean | null {
  const { operator, bound } = threshold;
  // Underflow retains a finite log10(p), so p is strictly positive. Compare
  // in log space rather than substituting 0 or a representable minimum.
  if (value === null) {
    if (log10 === null || !Number.isFinite(log10)) return null;
    if (bound === 0) return operator === ">" || operator === ">=" || operator === "≥";
    const limit = Math.log10(bound);
    return operator === "<" ? log10 < limit : operator === "<=" || operator === "≤" ? log10 <= limit : operator === ">" ? log10 > limit : log10 >= limit;
  }
  return operator === "<" ? value < bound : operator === "<=" || operator === "≤" ? value <= bound : operator === ">" ? value > bound : value >= bound;
}
function olsLiteralNumber(text: string): number | null {
  const value = Number(text), mantissa = text.split(/e/i)[0] ?? "";
  return Number.isFinite(value) && !(value === 0 && /[1-9]/.test(mantissa)) ? value : null;
}

/** Compare one explicitly mapped term in an already verified execution source.
 * Core owns source verification and, for prospective runs, origin authorization. */
export function compareOlsReproductionTarget(target: ReproductionTarget, contract: ReproductionContract, source: ResultsSourceProjection | null): OlsReproductionComparison {
  const paper = contract.ols?.paper, mapping = target.olsMapping;
  const conditions: OlsReproductionComparison["conditions"] = { identity: "unproven", model: "unproven", variables: "unproven", units: "unproven", sample: "unproven", inference: "unproven" };
  const result: OlsReproductionComparison = { actual: null, rawActual: null, absoluteDifference: null, relativeDifference: null, judgment: "failed_or_unknown", numericJudgment: "failed_or_unknown", binding: null, undefinedReason: null, comparisonReason: null, valueStatus: "not_executed", log10Probability: null, conditions };
  const finish = (judgment: ReproductionJudgment, reason: string) => ({ ...result, judgment, comparisonReason: reason });
  if (contract.schemaVersion !== "ols-reproduction/1.0.0" || !paper) return finish("unsupported", "ols_contract_required");
  if (target.kind !== "numeric") return finish("unsupported", "non_numeric_target");
  if (!source) return finish("failed_or_unknown", "verified_result_unavailable");
  if (source.method.id !== "ols-hc3") return finish("unsupported", "source_method_not_ols");
  const selection = contract.ols.selection;
  conditions.identity = selection.kind === "result"
    ? kernelHash(selection.sourceRef) === kernelHash(source.ref) && selection.modelId === resultsOlsModelId(source) ? "matched" : "mismatch"
    : contract.workflow && kernelHash(contract.workflow.config.method) === kernelHash(source.method) ? "matched" : "unproven";
  if (contract.workflow && kernelHash(contract.workflow.config.method) !== kernelHash(source.method)) conditions.identity = "mismatch";
  if (conditions.identity === "mismatch") return finish("mapping_uncertain", "source_or_model_identity_mismatch");
  if (!mapping) return finish("mapping_uncertain", "term_or_metric_unconfirmed");
  if (!OLS_MODEL_METRICS.includes(mapping.metric) && !OLS_TERM_METRICS.includes(mapping.metric)) return finish("mapping_uncertain", "metric_unsupported");
  const local = source.method, terms = ["intercept", ...local.variables.predictors.map(field => `field:${field}`)];
  if ((mapping.termId === null && !OLS_MODEL_METRICS.includes(mapping.metric)) || (mapping.termId !== null && !OLS_TERM_METRICS.includes(mapping.metric))) return finish("mapping_uncertain", "term_metric_mismatch");
  if (mapping.termId !== null && !terms.includes(mapping.termId)) {
    result.valueStatus = "not_in_model";
    result.numericJudgment = "missing_result";
    return finish("missing_result", "term_not_in_model");
  }
  const binding = buildResultsBindings(source, [mapping.metric], []).find(item => (item.termId ?? null) === mapping.termId && item.metric === mapping.metric);
  if (binding?.modelId !== resultsOlsModelId(source) || binding.sourceId !== source.sourceId) return finish("mapping_uncertain", "exact_binding_unavailable");
  result.binding = binding;
  result.actual = binding.rawValue;
  result.rawActual = binding.rawValue;
  result.undefinedReason = binding.undefinedReason ?? null;
  const term = mapping.termId === null ? undefined : (source.statistics as AnalysisOlsResult).ols.coefficients.find(item => item.termId === mapping.termId);
  result.log10Probability = mapping.metric === "pTwoSided" ? term?.log10PTwoSided ?? null : null;
  result.valueStatus = binding.undefinedReason === "probability_underflow" ? "probability_underflow" : binding.undefinedReason === "representation_unavailable" ? "representation_unavailable" : binding.rawValue === null ? binding.undefinedReason ? "not_estimable" : "missing_result" : "available";

  conditions.model = olsCondition([
    paper.source ? true : null,
    olsEquality(paper.estimator, "ols"), olsEquality(paper.intercept, "included"),
    olsEquality(paper.weights, "none"), olsEquality(paper.missing, "complete_cases"),
  ]);
  const all = [paper.outcome, ...paper.predictors];
  const variableChecks: (boolean | null)[] = [olsEquality(paper.outcome.localField, local.variables.outcome)];
  if (!paper.predictors.length || paper.predictors.some(v => v.localField === null)) variableChecks.push(null);
  else variableChecks.push(paper.predictors.length === local.variables.predictors.length && paper.predictors.every(v => local.variables.predictors.includes(v.localField ?? "")));
  const unitChecks: (boolean | null)[] = [];
  for (const v of all) {
    const dictionary = v.localField ? local.preparation.dictionary[v.localField] : undefined;
    variableChecks.push(v.name && v.definition && dictionary?.meaning ? v.definition === dictionary.meaning : null);
    unitChecks.push(v.unit && dictionary?.unit ? v.unit === dictionary.unit : null);
  }
  conditions.variables = olsCondition(variableChecks);
  const outputUnit = mapping.metric === "effectiveRows" ? "records" : ["rSquared", "adjustedRSquared", "degreesOfFreedom", "tStatistic", "pTwoSided"].includes(mapping.metric) ? "dimensionless" : binding.unit;
  unitChecks.push(target.unit && outputUnit ? target.unit === outputUnit : null);
  conditions.units = olsCondition(unitChecks);
  const covarianceRequired = ["standardError", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"].includes(mapping.metric);
  const referenceRequired = ["degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"].includes(mapping.metric);
  const tailRequired = mapping.metric === "pTwoSided";
  const confidenceRequired = mapping.metric === "ci95Lower" || mapping.metric === "ci95Upper";
  const inferenceChecks = [
    ...(covarianceRequired ? [olsEquality(paper.covariance, "hc3")] : []),
    ...(referenceRequired ? [olsEquality(paper.referenceDistribution, "student-t"), olsEquality(paper.degreesOfFreedom, "n-k")] : []),
    ...(tailRequired ? [olsEquality(paper.tails, "two-sided")] : []),
    ...(confidenceRequired ? [olsEquality(paper.confidenceLevel, 0.95)] : []),
  ];
  conditions.inference = inferenceChecks.length ? olsCondition(inferenceChecks) : "not_required";
  if (!target.source || target.missing.length) {
    result.numericJudgment = "missing_material";
    return finish("missing_material", "target_material_missing");
  }
  if (!target.reportedText.trim() || !target.source.quote.includes(target.reportedText)) {
    result.numericJudgment = "missing_material";
    return finish("missing_material", "reported_text_not_in_quote");
  }
  if ((target.reportedValueKind === "exact" || target.reportedValueKind === "rounded") && target.value !== null) {
    const literals = target.reportedText.match(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi) ?? [];
    if (!literals.some(value => olsLiteralNumber(value) === target.value)) {
      result.numericJudgment = "rule_unconfirmed";
      return finish("rule_unconfirmed", "reported_value_not_in_text");
    }
    const interval = /(?:\[|\()\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*,\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(?:\]|\))/i.exec(target.reportedText);
    if (interval && ((mapping.metric === "ci95Lower" && olsLiteralNumber(interval[1] ?? "") !== target.value) || (mapping.metric === "ci95Upper" && olsLiteralNumber(interval[2] ?? "") !== target.value))) {
      result.numericJudgment = "rule_unconfirmed";
      return finish("rule_unconfirmed", "reported_interval_endpoint_mismatch");
    }
  }
  if (result.valueStatus === "not_estimable" || result.valueStatus === "representation_unavailable" || result.valueStatus === "missing_result") {
    result.numericJudgment = result.valueStatus === "not_estimable" ? "not_estimable" : "missing_result";
    return finish(result.numericJudgment, result.valueStatus);
  }
  if (!target.reportedValueKind || target.reportedValueKind === "unknown" || (target.reportedValueKind === "rounded" && !target.precision?.trim()) || (target.reportedValueKind !== "threshold" && /[<>≤≥]/.test(target.reportedText))) {
    result.numericJudgment = "rule_unconfirmed";
  } else if (target.reportedValueKind === "threshold") {
    const threshold = olsThreshold(target), pass = threshold ? olsThresholdPass(binding.rawValue, result.log10Probability, threshold) : null;
    result.numericJudgment = pass === null ? "rule_unconfirmed" : pass ? "within_tolerance" : "outside_tolerance";
  } else if (result.valueStatus === "probability_underflow") {
    result.numericJudgment = "missing_result";
  } else {
    const compared = compareReproductionNumber(target.value, binding.rawValue, target.rule);
    result.numericJudgment = compared.judgment;
    result.absoluteDifference = compared.absoluteDifference;
    result.relativeDifference = compared.relativeDifference;
  }
  if (conditions.units !== "matched") return finish("unit_uncertain", "variable_or_target_unit_unconfirmed");
  if (conditions.variables !== "matched") return finish("mapping_uncertain", "model_variables_unconfirmed");
  // This contract records a paper-side sample declaration, not verified paper
  // source-record correspondence. Numeric agreement cannot waive that gap.
  return finish("scope_uncertain", conditions.inference === "mismatch" ? "inference_mismatch" : "conditions_or_paper_sample_unproven");
}

interface WelchComparison extends ReproductionNumberComparison {
  rawActual: number | null;
  binding: ResultsNumericBinding | null;
  undefinedReason: string | null;
  comparisonReason: string | null;
}
function compareWelchTarget(target: ReproductionTarget, source: ResultsSourceProjection | null): WelchComparison {
  const empty: ReproductionNumberComparison = { actual: null, absoluteDifference: null, relativeDifference: null, judgment: "failed_or_unknown" };
  const result = (judgment: ReproductionJudgment, comparisonReason: string, extras: Partial<WelchComparison> = {}): WelchComparison => ({
    ...empty, judgment, rawActual: null, binding: null, undefinedReason: null, comparisonReason, ...extras,
  });
  if (target.kind !== "numeric") return result("unsupported", "non_numeric_target");
  if (target.missing.length || !target.source) return result("missing_material", "target_material_missing");
  if (!source) return result("failed_or_unknown", "verified_result_unavailable");
  if (source.method.id !== "welch-two-sample") return result("unsupported", "source_method_not_welch");
  const m = target.mapping;
  if (!m || m.groupKind || (!WELCH_GROUP_METRICS.includes(m.metric) && !WELCH_CONTRAST_METRICS.includes(m.metric)))
    return result("mapping_uncertain", "unsupported_metric_or_group");
  const isContrast = WELCH_CONTRAST_METRICS.includes(m.metric);
  const comparison = source.method.comparison;
  if (isContrast) {
    if (m.group !== null || m.contrast?.referenceGroup !== comparison.referenceGroup || m.contrast.comparisonGroup !== comparison.comparisonGroup)
      return result("mapping_uncertain", "contrast_direction_or_groups_unconfirmed");
  } else if (m.contrast || m.group === null || ![comparison.referenceGroup, comparison.comparisonGroup].includes(m.group)) {
    return result("mapping_uncertain", "group_unconfirmed");
  }
  if (!isContrast && !(source.statistics as AnalysisStatistics).groups.some((group) => group.group === m.group)) return result("missing_result", "selected_group_not_observed");
  const binding = buildResultsBindings(source, [m.metric], isContrast || m.group === null ? [] : [m.group])
    .find((item) => isContrast ? item.contrast !== undefined : item.group === m.group && item.contrast === undefined);
  if (!binding) return result("mapping_uncertain", "binding_unavailable");
  const rawActual = binding.rawValue;
  if (rawActual === null) return result(binding.undefinedReason ? "not_estimable" : "missing_result", "result_not_available", { binding, undefinedReason: binding.undefinedReason ?? null });

  // Results uses null for dimensionless measures; reproduction demands an explicit
  // unit so a variable unit can never accidentally be applied to t, df, or p.
  const outputUnit = m.metric === "nonmissingRows" ? "records" : WELCH_DIMENSIONLESS_METRICS.includes(m.metric) ? "dimensionless" : binding.unit;
  if (!outputUnit || !target.unit || m.outputUnit !== outputUnit || (target.unit !== outputUnit && !m.conversion))
    return result("unit_uncertain", "output_or_target_unit_unconfirmed", { rawActual, actual: rawActual, binding });
  if (m.conversion && (m.conversion.scale <= 0 ||
      (m.metric !== "mean" && m.conversion.offset !== 0) ||
      (WELCH_DIMENSIONLESS_METRICS.includes(m.metric) || m.metric === "nonmissingRows") ||
      (target.unit === outputUnit && (m.conversion.scale !== 1 || m.conversion.offset !== 0))))
    return result("unit_uncertain", "unsupported_unit_conversion", { rawActual, actual: rawActual, binding });
  const actual = m.conversion ? rawActual * m.conversion.scale + m.conversion.offset : rawActual;
  if (!Number.isFinite(actual)) return result("unsupported", "conversion_not_finite", { rawActual, binding });
  const details = { rawActual, binding, undefinedReason: null };
  const method = target.reportedMethod;
  if (method?.id !== "welch-two-sample")
    return result("scope_uncertain", "reported_method_mismatch_or_unknown", { ...details, actual });
  if (method.tails !== "two-sided")
    return result("scope_uncertain", "reported_test_tail_mismatch_or_unknown", { ...details, actual });
  if (method.confidenceLevel !== 0.95)
    return result("scope_uncertain", "reported_confidence_mismatch_or_unknown", { ...details, actual });
  if (!m.scopeBasis || !target.definition || !target.sample)
    return result("scope_uncertain", "sample_or_definition_unconfirmed", { ...details, actual });
  if (!target.reportedValueKind || target.reportedValueKind === "unknown" ||
      (target.reportedValueKind === "rounded" && !target.precision?.trim()) ||
      (target.reportedValueKind !== "threshold" && /[<>≤≥]/.test(target.reportedText)))
    return result("rule_unconfirmed", "reported_precision_or_threshold_unconfirmed", { ...details, actual });
  if (target.reportedValueKind === "threshold") {
    if (!thresholdIntervalMatches(target)) return result("rule_unconfirmed", "threshold_interval_mismatch", { ...details, actual });
    const r = target.rule as Extract<ReproductionRule, { kind: "interval" }>;
    const pass = (r.lowerInclusive ? actual >= r.lower : actual > r.lower) && (r.upperInclusive ? actual <= r.upper : actual < r.upper);
    return { ...empty, actual, ...details, judgment: source.status === "partial" ? "partial" as const : pass ? "within_tolerance" as const : "outside_tolerance" as const, comparisonReason: source.status === "partial" ? "partial_result" : null };
  }
  const compared = compareReproductionNumber(target.value, actual, target.rule);
  return { ...compared, ...details, judgment: source.status === "partial" ? "partial" as const : compared.judgment, comparisonReason: source.status === "partial" ? "partial_result" : null };
}

export function compareReproductionTarget(
  target: ReproductionTarget,
  source: ResultsSourceProjection | null,
) {
  const empty: ReproductionNumberComparison = {
    actual: null,
    absoluteDifference: null,
    relativeDifference: null,
    judgment: "failed_or_unknown",
  };
  const sourceMethod: unknown = source ? Reflect.get(source, "method") : null;
  if (sourceMethod !== null && typeof sourceMethod === "object" && Reflect.get(sourceMethod, "id") === "ols-hc3")
    return { ...empty, judgment: "unsupported" as const, rawActual: null, comparisonReason: "ols_reproduction_unsupported" };
  if (target.kind !== "numeric")
    return { ...empty, judgment: "unsupported" as const, rawActual: null };
  if (target.reportedMethod !== undefined) return compareWelchTarget(target, source);
  if (sourceMethod !== null && typeof sourceMethod === "object" && Reflect.get(sourceMethod, "id") === "welch-two-sample")
    return { ...empty, judgment: "unsupported" as const, rawActual: null };
  if (target.missing.length || !target.source)
    return { ...empty, judgment: "missing_material" as const, rawActual: null };
  if (!source) return { ...empty, rawActual: null };
  const m = target.mapping;
  if (!m)
    return {
      ...empty,
      judgment: "mapping_uncertain" as const,
      rawActual: null,
    };
  const statistics = source.statistics as AnalysisStatistics;
  const row = m.groupKind === "missing"
    ? statistics.groups.find((g) => g.group === null)
    : m.group === null
      ? statistics
      : statistics.groups.find((g) => g.group === m.group);
  if (!row || !Object.hasOwn(row, m.metric))
    return {
      ...empty,
      judgment: "mapping_uncertain" as const,
      rawActual: null,
    };
  const rawActual =
    (row as unknown as Record<string, number | null>)[m.metric] ?? null;
  if (rawActual === null)
    return { ...empty, judgment: "missing_result" as const, rawActual };
  if (
    !target.unit ||
    !m.outputUnit ||
    (target.unit !== m.outputUnit && !m.conversion)
  )
    return {
      ...empty,
      actual: rawActual,
      rawActual,
      judgment: "unit_uncertain" as const,
    };
  const actual = m.conversion
    ? rawActual * m.conversion.scale + m.conversion.offset
    : rawActual;
  if (!Number.isFinite(actual))
    return { ...empty, rawActual, judgment: "unsupported" as const };
  const result = compareReproductionNumber(target.value, actual, target.rule);
  if (!m.scopeBasis || !target.definition || !target.sample)
    result.judgment = "scope_uncertain";
  else if (source.status === "partial") result.judgment = "partial";
  return { ...result, rawActual };
}
