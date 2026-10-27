import { agentFail, agentId } from "./agent.js";
import { kernelRecord, kernelText, kernelSha } from "./records.js";
import {
  parseMaterialSourceRef,
  type MaterialSourceRef,
} from "../artifact/managed-material.js";
import { parseWorkflowInput, type WorkflowInput } from "./workflows.js";
import {
  RESULTS_METRICS,
  type ResultMetricId,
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
    outputUnit: string | null;
    scopeBasis: string | null;
    conversion: { scale: number; offset: number; reason: string } | null;
  } | null;
  rule: ReproductionRule;
}
export interface ReproductionContract {
  schemaVersion: "1.0.0";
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
  if (v.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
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
      ]);
      if (!(RESULTS_METRICS as readonly unknown[]).includes(m.metric))
        agentFail("invalid_record");
      if (m.groupKind !== undefined && (m.groupKind !== "missing" || m.group !== null)) agentFail("invalid_record");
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
        outputUnit: optionalText(m.outputUnit, 128),
        scopeBasis: optionalText(m.scopeBasis),
        conversion,
      };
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
      rule: parseReproductionRule(t.rule),
    };
  });
  if (new Set(targets.map((t) => t.id)).size !== targets.length)
    agentFail("invalid_record");
  const workflow = v.workflow === null ? null : parseWorkflowInput(v.workflow);
  if (workflow && workflow.kind !== "analysis") agentFail("invalid_record");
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
    schemaVersion: "1.0.0",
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
  if (target.kind !== "numeric")
    return { ...empty, judgment: "unsupported" as const, rawActual: null };
  const sourceMethod: unknown = source ? Reflect.get(source, "method") : null;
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
  const row = m.groupKind === "missing"
    ? source.statistics.groups.find((g) => g.group === null)
    : m.group === null
      ? source.statistics
      : source.statistics.groups.find((g) => g.group === m.group);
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
