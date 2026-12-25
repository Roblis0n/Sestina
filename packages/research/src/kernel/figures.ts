import { agentFail, agentId } from "./agent.js";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import {
  freezeKernel,
  kernelBytesHash,
  kernelHash,
  kernelInteger,
  kernelRecord,
  kernelSha,
  kernelText,
} from "./records.js";
import {
  buildResultsBindings,
  parseResultsSourceProjection,
  parseResultsSourceRef,
  resultMetricSupported,
  resultsBindingId,
  resultsSourceId,
  type ResultMetricId,
  type ResultsNumericBinding,
  type ResultsPreparationCommitment,
  type ResultsSourceProjection,
  type ResultsSourceRef,
} from "./results.js";
import type { AnalysisOlsResult, AnalysisStatistics } from "./analysis-workflow.js";

export const FIGURE_SCHEMA = "1.0.0" as const;
export const FIGURE_FORMAT = "sestina-figure-draft" as const;
export const FIGURE_KIND = "descriptive-summary-point" as const;
export const FIGURE_WELCH_KIND = "welch-mean-difference-ci" as const;
export const FIGURE_OLS_KIND = "ols-coefficient-ci" as const;
export const FIGURE_COMPARISON_KIND = "group-mean-comparison" as const;
export const FIGURE_WELCH_PUBLICATION_LAYOUT = "welch-publication/1" as const;
export const FIGURE_OLS_PUBLICATION_LAYOUT = "ols-publication/1" as const;
export const FIGURE_RENDER_VERSION_V1 = "sestina-svg-layout/1.0.0+napi-rs-canvas/0.1.100" as const;
export const FIGURE_RENDER_VERSION = "sestina-svg-layout/1.0.0+napi-rs-canvas/0.1.100+root-font-family/2" as const;
export const FIGURE_FONT_FAMILIES = Object.freeze([
  "Microsoft YaHei", "Noto Sans SC", "Noto Sans CJK SC", "Noto Sans CJK TC",
  "DengXian", "SimHei", "SimSun", "PingFang SC", "Hiragino Sans GB", "WenQuanYi Zen Hei",
] as const);
export type FigureFontFamily = typeof FIGURE_FONT_FAMILIES[number];
export type FigureRenderVersion = typeof FIGURE_RENDER_VERSION_V1 | typeof FIGURE_RENDER_VERSION;
export const FIGURE_DEFAULT_FONT_FAMILY: FigureFontFamily = "Microsoft YaHei";
/** Known versions stay readable so accepted, frozen assets never depend on today's renderer. */
export const FIGURE_KNOWN_RENDER_VERSIONS = Object.freeze([
  FIGURE_RENDER_VERSION_V1,
  FIGURE_RENDER_VERSION,
] as const);
export const FIGURE_LIMITS = Object.freeze({
  groups: 32,
  labelBytes: 192,
  titleBytes: 512,
  captionBytes: 1536,
  altTextBytes: 2048,
  authorExplanationBytes: 8192,
  precision: 12,
  width: 1440,
  height: 4096,
  svgBytes: 768 * 1024,
  pngBytes: 1024 * 1024,
  documentBytes: 2 * 1024 * 1024,
});
export type FigureMetric = "mean" | "median" | "meanDifference" | "coefficient";
export type FigureGroupIdentity =
  | { readonly kind: "overall" }
  | { readonly kind: "value"; readonly value: string }
  | { readonly kind: "missing" };
export interface FigureGroupSelection {
  readonly identity: FigureGroupIdentity;
  readonly label: string;
}
export interface FigureSettings {
  readonly sourceId: string;
  readonly metric: FigureMetric;
  readonly termId?: string;
  readonly groups: readonly FigureGroupSelection[];
  readonly showSampleStandardDeviation: boolean;
  readonly precision: number;
  readonly title: string;
  readonly caption: string;
  readonly altText: string;
  readonly authorExplanation: string;
  /** Explicit opt-in; omission retains the original frozen 1440px layout. */
  readonly layoutVersion?: typeof FIGURE_WELCH_PUBLICATION_LAYOUT | typeof FIGURE_OLS_PUBLICATION_LAYOUT;
}
export interface FigureSpec extends FigureSettings {
  readonly schemaVersion: typeof FIGURE_SCHEMA;
  readonly kind: typeof FIGURE_KIND | typeof FIGURE_WELCH_KIND | typeof FIGURE_OLS_KIND;
  readonly source: {
    readonly sourceId: string;
    readonly ref: ResultsSourceRef;
    readonly projection: ResultsSourceProjection;
    readonly projectionDigest: string;
  };
  readonly copyAuthorship: {
    readonly caption: "user";
    readonly authorExplanation: "user";
    readonly verification: "not_assessed";
  };
}
export interface ComparisonFigureSettings {
  readonly kind: typeof FIGURE_COMPARISON_KIND;
  readonly language: "zh-CN" | "en";
  readonly oldSourceId: string;
  readonly newSourceId: string;
  readonly oldLabel: string;
  readonly newLabel: string;
  readonly groups: readonly FigureGroupSelection[];
  readonly precision: number;
  readonly title: string;
  readonly caption: string;
  readonly altText: string;
  readonly authorExplanation: string;
}
export interface FigureSource {
  readonly sourceId: string;
  readonly ref: ResultsSourceRef;
  readonly projection: ResultsSourceProjection;
  readonly projectionDigest: string;
}
export interface ComparisonFigureValue {
  readonly effectiveRows: number;
  readonly mean: number | null;
  readonly reason: "group_absent" | "no_valid_values" | null;
}
export interface ComparisonFigureRow {
  readonly identity: FigureGroupIdentity;
  readonly old: ComparisonFigureValue;
  readonly new: ComparisonFigureValue;
}
export interface ComparisonFigureSpec extends ComparisonFigureSettings {
  readonly schemaVersion: typeof FIGURE_SCHEMA;
  readonly sources: { readonly old: FigureSource; readonly new: FigureSource };
  readonly comparisonRows: readonly ComparisonFigureRow[];
  readonly copyAuthorship: FigureSpec["copyAuthorship"];
}
export type AnyFigureSpec = FigureSpec | ComparisonFigureSpec;
export interface FigureAxis {
  readonly scale: "linear";
  readonly minimum: number | null;
  readonly maximum: number | null;
  readonly ticks: readonly number[];
}
export interface FigureLayoutRow {
  readonly pointId: string;
  readonly centerY: number;
  readonly labelLines: readonly string[];
  readonly statusLines: readonly string[];
  readonly top: number;
  readonly height: number;
}
export interface FigureLayoutTick {
  readonly value: number;
  readonly x: number;
  readonly label: string;
}
export interface FigureLayout {
  readonly width: number;
  readonly height: number;
  readonly labelX: number;
  readonly valueX: number;
  readonly countX: number;
  readonly statusX: number;
  readonly plotLeft: number;
  readonly plotTop: number;
  readonly plotWidth: number;
  readonly plotHeight: number;
  readonly titleLines: readonly string[];
  readonly captionLines: readonly string[];
  readonly rows: readonly FigureLayoutRow[];
  readonly ticks: readonly FigureLayoutTick[];
  readonly noteLines: readonly string[];
  readonly noteTop: number;
  readonly emptyMessage: string | null;
}
export interface FigurePlotPoint {
  readonly id: string;
  readonly identity: FigureGroupIdentity;
  readonly label: string;
  readonly binding: ResultsNumericBinding;
  readonly rawValue: number | null;
  readonly valueDisplay: string | null;
  readonly effectiveN: number;
  readonly unit: string | null;
  readonly sampleDefinition: string;
  readonly undefinedReason: string | null;
  readonly sampleStandardDeviation: number | null;
  readonly standardDeviationReason: string | null;
  readonly standardDeviationBinding: ResultsNumericBinding | null;
  readonly contrastInterval?: {
    readonly lower: number | null;
    readonly upper: number | null;
    readonly confidenceLevel: 0.95;
    readonly lowerBinding: ResultsNumericBinding;
    readonly upperBinding: ResultsNumericBinding;
  };
  readonly x: number | null;
  readonly lowerRangeX: number | null;
  readonly upperRangeX: number | null;
  readonly y: number;
}
export interface FigurePlotData {
  readonly schemaVersion: typeof FIGURE_SCHEMA;
  readonly kind: typeof FIGURE_KIND | typeof FIGURE_WELCH_KIND | typeof FIGURE_OLS_KIND;
  readonly sourceId: string;
  readonly sourceRef: ResultsSourceRef;
  readonly projectionDigest: string;
  readonly methodVersion: ResultsSourceProjection["method"]["version"];
  readonly preparationCommitment?: ResultsPreparationCommitment;
  readonly coverage: ResultsSourceProjection["coverage"];
  readonly metric: FigureMetric;
  readonly status: "ready" | "no_valid_values";
  readonly title: string;
  readonly caption: string;
  readonly altText: string;
  readonly showSampleStandardDeviation: boolean;
  readonly precision: number;
  readonly axis: FigureAxis;
  readonly points: readonly FigurePlotPoint[];
  readonly layout: FigureLayout;
  readonly plotDataDigest: string;
}
export interface ComparisonFigureSide {
  readonly role: "old" | "new";
  readonly rawValue: number | null;
  readonly valueDisplay: string | null;
  readonly effectiveN: number;
  readonly reason: "group_absent" | "no_valid_values" | null;
  readonly binding: ResultsNumericBinding | null;
  readonly countBinding: ResultsNumericBinding | null;
  readonly x: number | null;
  readonly y: number;
}
export interface ComparisonFigurePlotData {
  readonly schemaVersion: typeof FIGURE_SCHEMA;
  readonly kind: typeof FIGURE_COMPARISON_KIND;
  readonly language: "zh-CN" | "en";
  readonly sources: { readonly old: Omit<FigureSource, "projection"> & { readonly role: "old" }; readonly new: Omit<FigureSource, "projection"> & { readonly role: "new" } };
  readonly metric: "mean";
  readonly status: "ready" | "no_valid_values";
  readonly title: string;
  readonly caption: string;
  readonly altText: string;
  readonly precision: number;
  readonly oldLabel: string;
  readonly newLabel: string;
  readonly axis: FigureAxis;
  readonly rows: readonly { readonly id: string; readonly identity: FigureGroupIdentity; readonly label: string; readonly old: ComparisonFigureSide; readonly new: ComparisonFigureSide }[];
  readonly layout: FigureLayout;
  readonly plotDataDigest: string;
}
export type AnyFigurePlotData = FigurePlotData | ComparisonFigurePlotData;
export interface FigureSvgAsset {
  readonly mediaType: "image/svg+xml";
  readonly encoding: "utf-8";
  readonly text: string;
  readonly bytes: number;
  readonly digest: string;
}
export interface FigurePngAsset {
  readonly mediaType: "image/png";
  readonly encoding: "base64";
  readonly data: string;
  readonly bytes: number;
  readonly width: number;
  readonly height: number;
  readonly digest: string;
}
export interface FigureAssets {
  readonly renderVersion: FigureRenderVersion;
  readonly fontFamily?: FigureFontFamily;
  readonly svg: FigureSvgAsset;
  readonly png: FigurePngAsset;
}
export interface FigureDocument {
  readonly format: typeof FIGURE_FORMAT;
  readonly schemaVersion: typeof FIGURE_SCHEMA;
  readonly projectId: string;
  readonly figureId: string;
  readonly draftId: string;
  readonly parentDraftId: string | null;
  readonly version: number;
  readonly spec: AnyFigureSpec;
  readonly plotData: AnyFigurePlotData;
  readonly assets: FigureAssets;
  readonly previewHash: string;
}
export interface FigureIssue {
  readonly code: string;
  readonly message: string;
  readonly pointId?: string;
}
export interface FigurePreviewResult {
  readonly status: "ready" | "unsupported" | "render_failed";
  readonly previewHash: string;
  readonly spec: AnyFigureSpec | null;
  readonly plotData: AnyFigurePlotData | null;
  readonly assets: FigureAssets | null;
  readonly issues: readonly FigureIssue[];
}

function parseGroupIdentity(input: unknown): FigureGroupIdentity {
  const v = kernelRecord(input, ["kind", "value"]);
  if (v.kind === "overall") {
    if (v.value !== undefined) agentFail("invalid_record");
    return { kind: "overall" };
  }
  if (v.kind === "missing") {
    if (v.value !== undefined) agentFail("invalid_record");
    return { kind: "missing" };
  }
  if (v.kind === "value") {
    kernelText(v.value, 512);
    return { kind: "value", value: v.value };
  }
  return agentFail("invalid_record");
}

function parseGroups(input: unknown, allowOverallWithGroups = false): FigureGroupSelection[] {
  if (!Array.isArray(input) || !input.length || input.length > FIGURE_LIMITS.groups) agentFail("invalid_record");
  const groups = input.map((raw) => {
    const v = kernelRecord(raw, ["identity", "label"]), identity = parseGroupIdentity(v.identity);
    kernelText(v.label, FIGURE_LIMITS.labelBytes);
    return { identity, label: v.label };
  });
  const keys = groups.map(({ identity }) => JSON.stringify(identity));
  if (new Set(keys).size !== keys.length || (!allowOverallWithGroups && groups.some(({ identity }) => identity.kind === "overall") && groups.length !== 1)) agentFail("invalid_record");
  return groups;
}

export function parseFigureSettings(input: unknown): FigureSettings {
  const v = kernelRecord(input, [
    "sourceId", "metric", "groups", "showSampleStandardDeviation", "precision",
    "title", "caption", "altText", "authorExplanation", "layoutVersion", "termId",
  ]);
  kernelSha(v.sourceId);
  if (v.metric !== "mean" && v.metric !== "median" && v.metric !== "meanDifference" && v.metric !== "coefficient") agentFail("invalid_record");
  if (v.metric === "coefficient") { kernelText(v.termId, 512); if (v.termId !== "intercept" && !v.termId.startsWith("field:")) agentFail("invalid_record"); }
  else if (v.termId !== undefined) agentFail("invalid_record");
  if (typeof v.showSampleStandardDeviation !== "boolean") agentFail("invalid_record");
  kernelInteger(v.precision, 0);
  if (v.precision > FIGURE_LIMITS.precision) agentFail("invalid_record");
  if (v.metric !== "mean" && v.showSampleStandardDeviation) agentFail("invalid_record");
  if (v.layoutVersion !== undefined && !(v.layoutVersion === FIGURE_WELCH_PUBLICATION_LAYOUT && v.metric === "meanDifference") && !(v.layoutVersion === FIGURE_OLS_PUBLICATION_LAYOUT && v.metric === "coefficient")) agentFail("invalid_record");
  kernelText(v.title, FIGURE_LIMITS.titleBytes);
  kernelText(v.caption, FIGURE_LIMITS.captionBytes, true);
  kernelText(v.altText, FIGURE_LIMITS.altTextBytes);
  kernelText(v.authorExplanation, FIGURE_LIMITS.authorExplanationBytes, true);
  return freezeKernel({
    sourceId: v.sourceId,
    metric: v.metric,
    ...(v.metric === "coefficient" ? { termId: v.termId } : {}),
    groups: parseGroups(v.groups),
    showSampleStandardDeviation: v.showSampleStandardDeviation,
    precision: v.precision,
    title: v.title,
    caption: v.caption,
    altText: v.altText,
    authorExplanation: v.authorExplanation,
    ...(v.layoutVersion === FIGURE_WELCH_PUBLICATION_LAYOUT || v.layoutVersion === FIGURE_OLS_PUBLICATION_LAYOUT ? { layoutVersion: v.layoutVersion } : {}),
  });
}

export function parseComparisonFigureSettings(input: unknown): ComparisonFigureSettings {
  const v = kernelRecord(input, ["kind", "language", "oldSourceId", "newSourceId", "oldLabel", "newLabel", "groups", "precision", "title", "caption", "altText", "authorExplanation"]);
  if (v.kind !== FIGURE_COMPARISON_KIND) agentFail("unsupported_schema");
  if (v.language !== undefined && v.language !== "zh-CN" && v.language !== "en") agentFail("invalid_record");
  kernelSha(v.oldSourceId); kernelSha(v.newSourceId);
  if (v.oldSourceId === v.newSourceId) agentFail("relation_mismatch");
  kernelText(v.oldLabel, FIGURE_LIMITS.labelBytes); kernelText(v.newLabel, FIGURE_LIMITS.labelBytes);
  kernelInteger(v.precision, 0);
  if (v.precision > FIGURE_LIMITS.precision) agentFail("invalid_record");
  kernelText(v.title, FIGURE_LIMITS.titleBytes); kernelText(v.caption, FIGURE_LIMITS.captionBytes, true);
  kernelText(v.altText, FIGURE_LIMITS.altTextBytes); kernelText(v.authorExplanation, FIGURE_LIMITS.authorExplanationBytes, true);
  return freezeKernel({ kind: FIGURE_COMPARISON_KIND, language: v.language ?? "zh-CN", oldSourceId: v.oldSourceId, newSourceId: v.newSourceId,
    oldLabel: v.oldLabel, newLabel: v.newLabel, groups: parseGroups(v.groups, true), precision: v.precision,
    title: v.title, caption: v.caption, altText: v.altText, authorExplanation: v.authorExplanation });
}

function parseFigureSource(input: unknown): FigureSource {
  const source = kernelRecord(input, ["sourceId", "ref", "projection", "projectionDigest"]),
    projection = parseResultsSourceProjection(source.projection), ref = parseResultsSourceRef(source.ref);
  kernelSha(source.projectionDigest);
  if (source.sourceId !== resultsSourceId(ref) || projection.sourceId !== source.sourceId || kernelHash(projection) !== source.projectionDigest || kernelHash(projection.ref) !== kernelHash(ref)) agentFail("source_changed");
  return { sourceId: projection.sourceId, ref, projection, projectionDigest: source.projectionDigest };
}

function comparisonValue(source: ResultsSourceProjection, identity: FigureGroupIdentity): ComparisonFigureValue {
  if (source.method.id !== "descriptive-statistics" || source.method.version !== "2.0.0") agentFail("unsupported_schema");
  const statistics = source.statistics as AnalysisStatistics;
  if (identity.kind !== "overall" && !statistics.groups.some(row => row.group === (identity.kind === "value" ? identity.value : null)))
    return { effectiveRows: 0, mean: null, reason: "group_absent" };
  if (identity.kind !== "overall" && source.method.variables.group === null) agentFail("relation_mismatch");
  const mean = bindingFor(source, "mean", identity), count = bindingFor(source, "nonmissingRows", identity);
  if (count.rawValue === null || !Number.isSafeInteger(count.rawValue) || count.rawValue < 0 || (mean.rawValue === null && mean.undefinedReason !== "no_valid_values")) agentFail("result_unproven");
  return { effectiveRows: count.rawValue, mean: mean.rawValue, reason: mean.rawValue === null ? "no_valid_values" : null };
}

function parseComparisonFigureSpec(input: unknown): ComparisonFigureSpec {
  const v = kernelRecord(input, ["schemaVersion", "kind", "language", "oldSourceId", "newSourceId", "oldLabel", "newLabel", "groups", "precision", "title", "caption", "altText", "authorExplanation", "sources", "comparisonRows", "copyAuthorship"]);
  if (v.schemaVersion !== FIGURE_SCHEMA || v.kind !== FIGURE_COMPARISON_KIND) agentFail("unsupported_schema");
  const settings = parseComparisonFigureSettings({ kind: v.kind, language: v.language, oldSourceId: v.oldSourceId, newSourceId: v.newSourceId, oldLabel: v.oldLabel, newLabel: v.newLabel,
    groups: v.groups, precision: v.precision, title: v.title, caption: v.caption, altText: v.altText, authorExplanation: v.authorExplanation });
  const rawSources = kernelRecord(v.sources, ["old", "new"]), old = parseFigureSource(rawSources.old), next = parseFigureSource(rawSources.new);
  if (old.sourceId !== settings.oldSourceId || next.sourceId !== settings.newSourceId || old.ref.projectId !== next.ref.projectId) agentFail("source_changed");
  const authorship = kernelRecord(v.copyAuthorship, ["caption", "authorExplanation", "verification"]);
  if (authorship.caption !== "user" || authorship.authorExplanation !== "user" || authorship.verification !== "not_assessed") agentFail("invalid_record");
  if (!Array.isArray(v.comparisonRows) || v.comparisonRows.length !== settings.groups.length) agentFail("invalid_record");
  const rawRows = v.comparisonRows;
  const comparisonRows = settings.groups.map(({ identity }, index) => {
    const row = kernelRecord(rawRows[index], ["identity", "old", "new"]), parsedIdentity = parseGroupIdentity(row.identity);
    const expected = { identity, old: comparisonValue(old.projection, identity), new: comparisonValue(next.projection, identity) };
    if (kernelHash(parsedIdentity) !== kernelHash(identity) || kernelHash(row.old) !== kernelHash(expected.old) || kernelHash(row.new) !== kernelHash(expected.new)) agentFail("figure_binding_changed");
    return expected;
  });
  return freezeKernel({ schemaVersion: FIGURE_SCHEMA, ...settings, sources: { old, new: next }, comparisonRows,
    copyAuthorship: { caption: "user", authorExplanation: "user", verification: "not_assessed" } });
}

export function createComparisonFigureSpec(sourcesInput: unknown, settingsInput: unknown, rowsInput: unknown): ComparisonFigureSpec {
  const settings = parseComparisonFigureSettings(settingsInput), rawSources = kernelRecord(sourcesInput, ["old", "new"]),
    old = parseResultsSourceProjection(rawSources.old), next = parseResultsSourceProjection(rawSources.new);
  if (!Array.isArray(rowsInput)) agentFail("invalid_record");
  const comparisonRows = settings.groups.map(({ identity }) => {
    const matches = rowsInput.filter(raw => {
      const row = kernelRecord(raw, ["kind", "group", "presence", "before", "after", "delta"]);
      return identity.kind === "overall" ? row.kind === "overall" : identity.kind === "missing" ? row.kind === "missing" : row.kind === "group" && row.group === identity.value;
    });
    if (matches.length !== 1) agentFail("relation_mismatch");
    const row = kernelRecord(matches[0], ["kind", "group", "presence", "before", "after", "delta"]);
    return { identity, old: row.before, new: row.after };
  });
  const source = (projection: ResultsSourceProjection): FigureSource => ({ sourceId: projection.sourceId, ref: projection.ref, projection, projectionDigest: kernelHash(projection) });
  return parseComparisonFigureSpec({ schemaVersion: FIGURE_SCHEMA, ...settings, sources: { old: source(old), new: source(next) }, comparisonRows,
    copyAuthorship: { caption: "user", authorExplanation: "user", verification: "not_assessed" } });
}

function validateSelection(source: ResultsSourceProjection, settings: FigureSettings) {
  if (source.sourceId !== settings.sourceId || resultsSourceId(source.ref) !== source.sourceId) agentFail("source_changed");
  if (!resultMetricSupported(source.method, settings.metric)) agentFail("unsupported_schema");
  if (source.method.id === "ols-hc3") {
    if (settings.metric !== "coefficient" || settings.groups.length !== 1 || settings.groups[0]?.identity.kind !== "overall" || settings.showSampleStandardDeviation || !["intercept", ...source.method.variables.predictors.map(field => `field:${field}`)].includes(settings.termId ?? "")) agentFail("invalid_record");
    return;
  }
  if (settings.metric === "coefficient") agentFail("unsupported_schema");
  if ((settings.metric === "meanDifference") !== (source.method.id === "welch-two-sample")) agentFail("unsupported_schema");
  if (settings.metric === "meanDifference" && (settings.groups.length !== 1 || settings.groups[0]?.identity.kind !== "overall" || settings.showSampleStandardDeviation)) agentFail("invalid_record");
  if (settings.showSampleStandardDeviation && !resultMetricSupported(source.method, "sampleStandardDeviation")) agentFail("unsupported_schema");
  const grouped = source.method.variables.group !== null;
  for (const { identity } of settings.groups) {
    if (!grouped && identity.kind !== "overall") agentFail("invalid_record");
    if (identity.kind === "value" && !(source.statistics as AnalysisStatistics).groups.some((item) => item.group === identity.value)) agentFail("invalid_record");
    if (identity.kind === "missing" && !(source.statistics as AnalysisStatistics).groups.some((item) => item.group === null)) agentFail("invalid_record");
  }
}

export function parseFigureSpec(input: unknown): AnyFigureSpec {
  if (typeof input === "object" && input !== null && "kind" in input && input.kind === FIGURE_COMPARISON_KIND) return parseComparisonFigureSpec(input);
  const v = kernelRecord(input, [
    "schemaVersion", "kind", "sourceId", "source", "metric", "groups", "showSampleStandardDeviation",
    "precision", "title", "caption", "altText", "authorExplanation", "copyAuthorship", "layoutVersion", "termId",
  ]);
  if (v.schemaVersion !== FIGURE_SCHEMA || ![FIGURE_KIND, FIGURE_WELCH_KIND, FIGURE_OLS_KIND].includes(v.kind as typeof FIGURE_KIND | typeof FIGURE_WELCH_KIND | typeof FIGURE_OLS_KIND)) agentFail("unsupported_schema");
  const source = kernelRecord(v.source, ["sourceId", "ref", "projection", "projectionDigest"]), projection = parseResultsSourceProjection(source.projection), ref = parseResultsSourceRef(source.ref), projectionDigest = source.projectionDigest;
  kernelSha(projectionDigest);
  if (source.sourceId !== resultsSourceId(ref) || projection.sourceId !== source.sourceId || projection.sourceId !== v.sourceId || kernelHash(projection) !== projectionDigest || kernelHash(projection.ref) !== kernelHash(ref)) agentFail("source_changed");
  const settings = parseFigureSettings({
    sourceId: v.sourceId, metric: v.metric, groups: v.groups, showSampleStandardDeviation: v.showSampleStandardDeviation,
    precision: v.precision, title: v.title, caption: v.caption, altText: v.altText, authorExplanation: v.authorExplanation,
    ...(v.termId === undefined ? {} : { termId: v.termId }),
    ...(v.layoutVersion === undefined ? {} : { layoutVersion: v.layoutVersion }),
  });
  const authorship = kernelRecord(v.copyAuthorship, ["caption", "authorExplanation", "verification"]);
  if (authorship.caption !== "user" || authorship.authorExplanation !== "user" || authorship.verification !== "not_assessed") agentFail("invalid_record");
  const parsed: FigureSpec = {
    schemaVersion: FIGURE_SCHEMA,
    kind: settings.metric === "meanDifference" ? FIGURE_WELCH_KIND : settings.metric === "coefficient" ? FIGURE_OLS_KIND : FIGURE_KIND,
    ...settings,
    source: { sourceId: source.sourceId, ref, projection, projectionDigest },
    copyAuthorship: { caption: "user", authorExplanation: "user", verification: "not_assessed" },
  };
  if (v.kind !== parsed.kind) agentFail("result_unproven");
  validateSelection(projection, settings);
  return freezeKernel(parsed);
}

export function createFigureSpec(sourceInput: unknown, settingsInput: unknown): FigureSpec {
  const source = parseResultsSourceProjection(sourceInput), settings = parseFigureSettings(settingsInput);
  validateSelection(source, settings);
  return parseFigureSpec({
    schemaVersion: FIGURE_SCHEMA,
    kind: settings.metric === "meanDifference" ? FIGURE_WELCH_KIND : settings.metric === "coefficient" ? FIGURE_OLS_KIND : FIGURE_KIND,
    ...settings,
    source: { sourceId: source.sourceId, ref: source.ref, projection: source, projectionDigest: kernelHash(source) },
    copyAuthorship: { caption: "user", authorExplanation: "user", verification: "not_assessed" },
  }) as FigureSpec;
}

function numberDisplay(value: number, precision: number) {
  const fixed = value.toFixed(precision);
  return precision === 0 ? fixed : fixed.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
}
function contrastNumberDisplay(value: number, precision: number) {
  const fixed = numberDisplay(value, precision);
  return value !== 0 && Number(fixed) === 0 ? value.toExponential(Math.min(precision + 1, 8)) : fixed;
}

/** Conservative SVG text measurement; CJK glyphs receive a full-em width budget. */
function wrapPixels(text: string, width: number, fontSize: number): string[] {
  if (!text) return [];
  const lines: string[] = [];
  let line = "", used = 0;
  for (const char of text.replace(/\r\n?/g, "\n")) {
    if (char === "\n") { lines.push(line); line = ""; used = 0; continue; }
    const code = char.codePointAt(0) ?? 0, glyph = fontSize * (code >= 0x2e80 || code > 0xffff ? 1 : 0.62);
    if (line && used + glyph > width) { lines.push(line); line = ""; used = 0; }
    line += char;
    used += glyph;
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}

/** Publication notes favor word boundaries; long unbroken labels still wrap. */
function wrapPublicationWords(text: string, width: number, fontSize: number): string[] {
  if (!text) return [];
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    const tokens = paragraph.match(/\S+\s*/gu) ?? [];
    let line = "";
    for (const token of tokens) {
      if (wrapPixels(line + token, width, fontSize).length === 1) { line += token; continue; }
      if (line) lines.push(line.trimEnd());
      const chunks = wrapPixels(token.trimEnd(), width, fontSize);
      lines.push(...chunks.slice(0, -1));
      line = (chunks.at(-1) ?? "") + (/\s$/u.test(token) ? " " : "");
    }
    if (line) lines.push(line.trimEnd());
    else if (!tokens.length) lines.push("");
  }
  return lines;
}

function reasonLabel(reason: string | null): string {
  switch (reason) {
    case "requires_at_least_two_values": return "SD unavailable: n < 2";
    case "metric_unavailable_in_v1": return "SD unavailable: source metric not reported";
    case "no_valid_values": return "SD unavailable: no valid values";
    case "not_applicable_for_median": return "SD not applicable to median";
    case null: return "";
    default: return `SD unavailable: ${reason}`;
  }
}

const pngCrcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();
function pngCrc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (pngCrcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function validatePngStructure(bytes: Buffer, width: number, height: number) {
  if (bytes.length < 8 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") agentFail("figure_asset_invalid");
  let offset = 8, seenHeader = false, seenData = false, dataEnded = false, seenEnd = false, chunks = 0, colorType = -1;
  const imageData: Buffer[] = [];
  while (offset < bytes.length) {
    if (++chunks > 4096 || offset + 12 > bytes.length) agentFail("figure_asset_invalid");
    const length = bytes.readUInt32BE(offset), type = bytes.toString("ascii", offset + 4, offset + 8), end = offset + 12 + length;
    if (end > bytes.length || !/^[A-Za-z]{4}$/.test(type)) agentFail("figure_asset_invalid");
    const chunk = bytes.subarray(offset + 4, end - 4);
    if (pngCrc32(chunk) !== bytes.readUInt32BE(end - 4)) agentFail("figure_asset_invalid");
    if (!seenHeader) {
      colorType = bytes[offset + 17] ?? -1;
      if (type !== "IHDR" || length !== 13 || bytes.readUInt32BE(offset + 8) !== width || bytes.readUInt32BE(offset + 12) !== height || bytes[offset + 16] !== 8 || ![2, 6].includes(colorType) || bytes[offset + 18] !== 0 || bytes[offset + 19] !== 0 || bytes[offset + 20] !== 0) agentFail("figure_asset_invalid");
      seenHeader = true;
    } else if (type === "IHDR") agentFail("figure_asset_invalid");
    if (/^[A-Z]/.test(type) && !["IHDR", "IDAT", "IEND"].includes(type)) agentFail("figure_asset_invalid");
    if (type === "IDAT") {
      if (dataEnded) agentFail("figure_asset_invalid");
      seenData = true;
      imageData.push(bytes.subarray(offset + 8, end - 4));
    } else if (seenData && type !== "IEND") dataEnded = true;
    if (type === "IEND") {
      if (length !== 0 || !seenData || end !== bytes.length) agentFail("figure_asset_invalid");
      seenEnd = true;
      break;
    }
    offset = end;
  }
  if (!seenHeader || !seenData || !seenEnd) agentFail("figure_asset_invalid");
  const bytesPerPixel = colorType === 6 ? 4 : 3, rowBytes = width * bytesPerPixel, expectedBytes = (rowBytes + 1) * height;
  let decoded: Buffer;
  try { decoded = inflateSync(Buffer.concat(imageData), { maxOutputLength: expectedBytes + 1 }); }
  catch { return agentFail("figure_asset_invalid"); }
  if (decoded.byteLength !== expectedBytes) agentFail("figure_asset_invalid");
  for (let row = 0; row < height; row += 1) if ((decoded[row * (rowBytes + 1)] ?? 255) > 4) agentFail("figure_asset_invalid");
}

function stableAxis(values: readonly number[]): FigureAxis {
  if (!values.length) return { scale: "linear", minimum: null, maximum: null, ticks: [] };
  if (values.some((value) => !Number.isFinite(value))) agentFail("invalid_record");
  const dataMin = Math.min(...values), dataMax = Math.max(...values), rawSpan = dataMax - dataMin;
  if (!Number.isFinite(rawSpan)) agentFail("invalid_record");
  const padding = rawSpan === 0
    ? Math.max(Math.abs(dataMax) * 0.1, dataMax === 0 ? 1 : Number.MIN_VALUE)
    : rawSpan * 0.08;
  let minimum = dataMin - padding, maximum = dataMax + padding;
  if (minimum === dataMin) minimum = dataMin - Number.MIN_VALUE;
  if (maximum === dataMax) maximum = dataMax + Number.MIN_VALUE;
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || !(maximum > minimum)) agentFail("invalid_record");
  const scale = Math.max(Math.abs(minimum), Math.abs(maximum), 1), minScaled = minimum / scale, maxScaled = maximum / scale, scaledSpan = maxScaled - minScaled;
  if (!Number.isFinite(scaledSpan) || scaledSpan <= 0) agentFail("invalid_record");
  const ticks = Array.from({ length: 6 }, (_, index) => (minScaled + scaledSpan * index / 5) * scale);
  if (ticks.some((value) => !Number.isFinite(value))) agentFail("invalid_record");
  return { scale: "linear", minimum, maximum, ticks };
}

function mapX(value: number, axis: FigureAxis, plotLeft: number, plotWidth: number) {
  const minimum = axis.minimum, maximum = axis.maximum;
  if (minimum === null || maximum === null) return null;
  const scale = Math.max(Math.abs(minimum), Math.abs(maximum), Math.abs(value), 1), min = minimum / scale, max = maximum / scale, point = value / scale;
  const ratio = (point - min) / (max - min);
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) agentFail("invalid_record");
  return plotLeft + ratio * plotWidth;
}

function makeLayout(
  spec: FigureSpec,
  axis: FigureAxis,
  pointRows: readonly { id: string; label: string; rawValue: number | null; valueDisplay: string | null; effectiveN: number; undefinedReason: string | null; standardDeviationReason: string | null; sampleStandardDeviation: number | null }[],
  hasValues: boolean,
  noteText: readonly string[],
): FigureLayout {
  const publication = spec.layoutVersion === FIGURE_WELCH_PUBLICATION_LAYOUT || spec.layoutVersion === FIGURE_OLS_PUBLICATION_LAYOUT;
  const width = publication ? 960 : FIGURE_LIMITS.width, labelX = 24, plotLeft = publication ? 240 : 360, statusWidth = publication ? 172 : 224,
    countWidth = Math.max(56, ...pointRows.map((point) => String(point.effectiveN).length * (publication ? 11.16 : 9) + 10)),
     valueWidth = Math.max(80, ...pointRows.map((point) => (point.valueDisplay ?? "Undefined").length * (publication ? 11.16 : 9) + 18)),
    statusX = width - 24 - statusWidth, countX = statusX - 14 - countWidth,
    valueX = countX - 14 - valueWidth, plotWidth = valueX - plotLeft - 24;
  if (plotWidth < (publication ? 100 : 160)) agentFail("invalid_record");
  const titleLines = wrapPixels(spec.title, width - 64, 28), captionLines = publication ? wrapPublicationWords(spec.caption, width - plotLeft - 32, 18) : wrapPixels(spec.caption, width - plotLeft - 32, 15),
    noteLines = noteText.flatMap((line) => publication ? wrapPublicationWords(line, width - plotLeft - 32, 18) : wrapPixels(line, width - plotLeft - 32, 14));
  const titleHeight = titleLines.length * 34, rowRecords = pointRows.map((point) => {
    const labelLines = wrapPixels(point.label, plotLeft - labelX - 24, publication ? 20 : 16),
      statusText = point.rawValue === null
        ? spec.kind === FIGURE_WELCH_KIND
          ? `Not estimable: ${point.undefinedReason === "insufficient_sample" ? "at least two observations are required in each group" : point.undefinedReason === "both_zero_variance" ? "both groups have zero variance" : point.undefinedReason === "numerical_failure" ? "numerical calculation unavailable" : point.undefinedReason ?? "not reported"}`
          : `Value undefined: ${point.undefinedReason ?? "not reported"}`
        : spec.kind === FIGURE_OLS_KIND && point.undefinedReason
          ? `Interval unavailable: ${point.undefinedReason}`
        : point.sampleStandardDeviation === null && point.standardDeviationReason
          ? reasonLabel(point.standardDeviationReason)
          : "",
      statusLines = wrapPixels(statusText, width - statusX - 24, publication ? 18 : 14),
      height = Math.max(42, labelLines.length * (publication ? 24 : 20) + 16, statusLines.length * (publication ? 22 : 18) + 16);
    return { pointId: point.id, labelLines, statusLines, height };
  });
  const emptyMessage = hasValues ? null : spec.kind === FIGURE_WELCH_KIND ? "Mean difference and interval cannot be estimated; see status." : spec.kind === FIGURE_OLS_KIND ? "Coefficient cannot be estimated; see status." : "No valid values are available for the selected source, metric, and groups.";
  const extraEmptyHeight = publication && emptyMessage ? wrapPixels(emptyMessage, width - plotLeft - 32, 18).length * 22 + 12 : 0;
  const noteSpacing = publication ? 24 : 22;
  const plotTop = 104 + titleHeight, plotHeight = rowRecords.reduce((sum, row) => sum + row.height, 0), noteTop = plotTop + plotHeight + 72 + extraEmptyHeight, captionTop = noteTop + noteLines.length * noteSpacing + 24;
  const height = captionTop + captionLines.length * noteSpacing + 40;
  if (height > FIGURE_LIMITS.height) agentFail("invalid_record");
  let y = plotTop;
  const rows = rowRecords.map((row) => {
    const result = { pointId: row.pointId, centerY: y + row.height / 2, labelLines: row.labelLines, statusLines: row.statusLines, top: y, height: row.height };
    y += row.height;
    return result;
  });
  let ticks = axis.ticks.map((value) => {
    const x = mapX(value, axis, plotLeft, plotWidth);
    if (x === null) agentFail("invalid_record");
    return { value, x, label: spec.kind === FIGURE_WELCH_KIND || spec.kind === FIGURE_OLS_KIND ? contrastNumberDisplay(value, Math.min(FIGURE_LIMITS.precision, Math.max(spec.precision, 2))) : numberDisplay(value, Math.min(FIGURE_LIMITS.precision, Math.max(spec.precision, 2))) };
  });
  if (publication && ticks.length > 2) {
    // Tick labels are formatted numbers, so their glyphs are ASCII only.
    const longest = Math.max(...ticks.map((tick) => tick.label.length * 11.16));
    const count = Math.min(ticks.length, Math.max(2, Math.floor((plotWidth + 12) / (longest + 12))));
    const all = ticks;
    ticks = Array.from({length:count},(_,index)=>all[Math.round(index * (all.length - 1) / (count - 1))] ?? agentFail("invalid_record"));
  }
  return {
    width, height, labelX, valueX, countX, statusX, plotLeft, plotTop, plotWidth, plotHeight,
    titleLines, captionLines, rows, ticks, noteLines, noteTop,
    emptyMessage,
  };
}

function bindingFor(source: ResultsSourceProjection, metric: ResultMetricId, identity: FigureGroupIdentity): ResultsNumericBinding {
  const group = identity.kind === "value" ? identity.value : null, missing = identity.kind === "missing";
  const bindings = buildResultsBindings(source, [metric], group === null ? [] : [group], missing);
  const id = resultsBindingId(source.sourceId, metric, group, missing ? "missing" : undefined);
  return bindings.find((binding) => binding.id === id) ?? agentFail("result_unproven");
}

export function buildFigurePlotData(sourceInput: unknown, settingsInput: unknown): FigurePlotData {
  const source = parseResultsSourceProjection(sourceInput), settings = parseFigureSettings(settingsInput);
  validateSelection(source, settings);
  const spec = createFigureSpec(source, settings), data: Omit<FigurePlotData, "layout" | "plotDataDigest"> = {
    schemaVersion: FIGURE_SCHEMA,
    kind: settings.metric === "meanDifference" ? FIGURE_WELCH_KIND : settings.metric === "coefficient" ? FIGURE_OLS_KIND : FIGURE_KIND,
    sourceId: source.sourceId,
    sourceRef: source.ref,
    projectionDigest: kernelHash(source),
    methodVersion: source.method.version,
    ...(source.preparationCommitment ? { preparationCommitment: source.preparationCommitment } : {}),
    coverage: source.coverage,
    metric: settings.metric,
    status: "ready",
    title: settings.title,
    caption: settings.caption,
    altText: settings.altText,
    showSampleStandardDeviation: settings.showSampleStandardDeviation,
    precision: settings.precision,
    axis: { scale: "linear", minimum: null, maximum: null, ticks: [] },
    points: [],
  };
  const provisional = settings.groups.map(({ identity, label: selectedLabel }) => {
    if (settings.metric === "coefficient") {
      if (source.method.id !== "ols-hc3") agentFail("result_unproven");
      const find = (metric: ResultMetricId) => buildResultsBindings(source, [metric], []).find(item => item.termId === settings.termId) ?? agentFail("result_unproven");
      const binding = find("coefficient"), lowerBinding = find("ci95Lower"), upperBinding = find("ci95Upper");
      const model = (source.statistics as AnalysisOlsResult).ols;
      return {
        id: binding.id, identity, label: settings.termId === "intercept" ? "Intercept" : settings.termId?.slice("field:".length) ?? agentFail("invalid_record"),
        binding, rawValue: binding.rawValue, valueDisplay: binding.rawValue === null ? null : contrastNumberDisplay(binding.rawValue, settings.precision),
        effectiveN: model.n, unit: binding.unit, sampleDefinition: binding.sampleDefinition,
        undefinedReason: binding.rawValue === null ? binding.undefinedReason ?? "not_estimable" : lowerBinding.rawValue === null ? lowerBinding.undefinedReason ?? "not_estimable" : upperBinding.rawValue === null ? upperBinding.undefinedReason ?? "not_estimable" : null,
        sampleStandardDeviation: null, standardDeviationReason: null, standardDeviationBinding: null,
        contrastInterval: { lower: lowerBinding.rawValue, upper: upperBinding.rawValue, confidenceLevel: 0.95 as const, lowerBinding, upperBinding },
      };
    }
    const binding = bindingFor(source, settings.metric, identity), effectiveN = binding.denominator?.value ?? 0;
    const contrast = settings.metric === "meanDifference" ? (source.statistics as AnalysisStatistics).welch ?? agentFail("result_unproven") : null;
    const label = contrast ? `${contrast.comparisonGroup} − ${contrast.referenceGroup}` : selectedLabel;
    const sdBinding = settings.metric === "mean" && source.method.version !== "1.0.0"
      ? bindingFor(source, "sampleStandardDeviation", identity)
      : null;
    const sampleStandardDeviation = sdBinding?.rawValue ?? null;
    const standardDeviationReason = contrast ? null : settings.metric === "median"
      ? "not_applicable_for_median"
      : source.method.version === "1.0.0"
        ? "metric_unavailable_in_v1"
        : sdBinding?.undefinedReason ?? (sampleStandardDeviation === null ? "no_valid_values" : null);
    const undefinedReason = binding.rawValue === null ? binding.undefinedReason ?? (effectiveN === 0 ? "no_valid_values" : "metric_undefined") : null;
    return {
      id: binding.id,
      identity,
      label,
      binding,
      rawValue: binding.rawValue,
      valueDisplay: binding.rawValue === null ? null : contrast ? contrastNumberDisplay(binding.rawValue, settings.precision) : numberDisplay(binding.rawValue, settings.precision),
      effectiveN: contrast ? contrast.sampleFlow.referenceValidRows + contrast.sampleFlow.comparisonValidRows : effectiveN,
      unit: binding.unit,
      sampleDefinition: binding.sampleDefinition,
      undefinedReason,
      sampleStandardDeviation,
      standardDeviationReason,
      standardDeviationBinding: sdBinding,
      ...(contrast ? { contrastInterval: { lower: contrast.ci95.lower, upper: contrast.ci95.upper, confidenceLevel: 0.95 as const, lowerBinding: bindingFor(source, "ci95Lower", identity), upperBinding: bindingFor(source, "ci95Upper", identity) } } : {}),
    };
  });
  const rangeValues = provisional.flatMap((point) => {
    if (point.rawValue === null) return [];
    if (point.contrastInterval) return [0, point.rawValue, ...(point.contrastInterval.lower === null ? [] : [point.contrastInterval.lower]), ...(point.contrastInterval.upper === null ? [] : [point.contrastInterval.upper])];
    if (settings.showSampleStandardDeviation && point.sampleStandardDeviation !== null)
      return [point.rawValue - point.sampleStandardDeviation, point.rawValue + point.sampleStandardDeviation];
    return [point.rawValue];
  });
  const axis = stableAxis(rangeValues);
  const units = [...new Set(provisional.map((point) => point.unit))], noteLines = settings.metric === "coefficient" ? [
    "Point: OLS coefficient; bar: 95% HC3 confidence interval. Dashed line: zero reference.",
    `Unit: ${units.filter((unit): unit is string => unit !== null).join(", ") || "not reported"}.`,
    "Inference uses a two-sided Student-t approximation with residual degrees of freedom n−k.",
    "HC3 does not establish independent observations or identify a causal effect.",
  ] : settings.metric === "meanDifference" ? [
    "Point: comparison group minus reference group. Bar: 95% confidence interval. Zero reference is shown as a dashed line when estimable.",
    `Direction: ${(source.statistics as AnalysisStatistics).welch?.comparisonGroup ?? ""} − ${(source.statistics as AnalysisStatistics).welch?.referenceGroup ?? ""}; n: ${(source.statistics as AnalysisStatistics).welch?.sampleFlow.comparisonValidRows ?? 0} and ${(source.statistics as AnalysisStatistics).welch?.sampleFlow.referenceValidRows ?? 0}, respectively.`,
    `Unit: ${units.filter((unit): unit is string => unit !== null).join(", ") || "not reported"}.`,
    "Researcher judgment of independence and distributional assumptions is not established by this calculation.",
  ] : [
    settings.showSampleStandardDeviation
      ? "Error bars show mean ± 1 sample standard deviation (n−1), a measure of sample dispersion. They are not standard errors, confidence intervals, or significance tests."
      : "Descriptive summaries only. Groups are not connected; the display does not imply time order or trend.",
    "n counts retained records with an observed value. Unselected groups are separate from records excluded by analysis rules.",
    units.every((unit) => unit === null) ? "Unit not reported in the verified result." : `Unit: ${units.filter((unit): unit is string => unit !== null).join(", ")}`,
    ...(source.coverage.unprocessedRows > 0 ? [`Execution coverage: ${source.coverage.processedRows} of ${source.coverage.inputRows} input records processed; ${source.coverage.unprocessedRows} unprocessed.`] : []),
  ];
  const layout = makeLayout(spec, axis, provisional, rangeValues.length > 0, noteLines), rowById = new Map(layout.rows.map((row) => [row.pointId, row]));
  const points: FigurePlotPoint[] = provisional.map((point) => {
    const y = rowById.get(point.id)?.centerY ?? agentFail("corrupt_state"),
      x = point.rawValue === null ? null : mapX(point.rawValue, axis, layout.plotLeft, layout.plotWidth),
      lowerRangeX = point.contrastInterval && point.contrastInterval.lower !== null ? mapX(point.contrastInterval.lower, axis, layout.plotLeft, layout.plotWidth) : settings.showSampleStandardDeviation && point.rawValue !== null && point.sampleStandardDeviation !== null ? mapX(point.rawValue - point.sampleStandardDeviation, axis, layout.plotLeft, layout.plotWidth) : null,
      upperRangeX = point.contrastInterval && point.contrastInterval.upper !== null ? mapX(point.contrastInterval.upper, axis, layout.plotLeft, layout.plotWidth) : settings.showSampleStandardDeviation && point.rawValue !== null && point.sampleStandardDeviation !== null ? mapX(point.rawValue + point.sampleStandardDeviation, axis, layout.plotLeft, layout.plotWidth) : null;
    return { ...point, x, lowerRangeX, upperRangeX, y };
  });
  const normalized = {
    ...data,
    status: rangeValues.length ? "ready" as const : "no_valid_values" as const,
    axis,
    points,
    layout,
  };
  return freezeKernel({ ...normalized, plotDataDigest: kernelHash(normalized) });
}

export function buildComparisonFigurePlotData(input: unknown): ComparisonFigurePlotData {
  const spec = parseComparisonFigureSpec(input);
  const values = spec.comparisonRows.flatMap(row => [row.old.mean, row.new.mean].filter((value): value is number => value !== null));
  const axis = stableAxis(values), width = 960, plotLeft = 228, plotWidth = 300, valueX = 558, countX = 700, statusX = 758;
  const titleLines = wrapPixels(spec.title, width - 64, 28), captionLines = wrapPublicationWords(spec.caption, width - plotLeft - 32, 18);
  const noteLines = (spec.language === "zh-CN" ? ["圆点和方块分别表示两个所选结果来源的均值。", "n 为保留记录中有观测值的数量。“未出现”与“无有效值”分别标示。"]
    : ["Points show group means from the two selected Results sources.", "n counts retained records with observed values. Absent groups and groups with no valid values are distinct."])
    .flatMap(line => wrapPublicationWords(line, width - plotLeft - 32, 17));
  const legendLines = Math.max(wrapPixels(spec.oldLabel, 190, 18).length, wrapPixels(spec.newLabel, 190, 18).length);
  const plotTop = 134 + titleLines.length * 34 + (legendLines - 1) * 22;
  let y = plotTop;
  const layoutRows = spec.groups.map(({ identity, label }) => {
    const labelLines = wrapPixels(label, plotLeft - 40, 20), height = Math.max(70, labelLines.length * 24 + 16),
      pointId = `comparison_${kernelHash(identity).slice(0, 24)}`;
    const row = { pointId, centerY: y + height / 2, labelLines, statusLines: [] as string[], top: y, height };
    y += height;
    return row;
  });
  const plotHeight = y - plotTop, noteTop = y + 58, height = noteTop + noteLines.length * 23 + captionLines.length * 24 + 52;
  if (height > FIGURE_LIMITS.height) agentFail("invalid_record");
  let ticks = axis.ticks.map(value => ({ value, x: mapX(value, axis, plotLeft, plotWidth) ?? agentFail("invalid_record"),
    label: numberDisplay(value, Math.min(FIGURE_LIMITS.precision, Math.max(spec.precision, 2))) }));
  if (ticks.length > 2) {
    const longest = Math.max(...ticks.map(tick => tick.label.length * 10));
    const count = Math.min(ticks.length, Math.max(2, Math.floor((plotWidth + 12) / (longest + 12)))), all = ticks;
    ticks = Array.from({ length: count }, (_, index) => all[Math.round(index * (all.length - 1) / (count - 1))] ?? agentFail("invalid_record"));
  }
  const layout: FigureLayout = { width, height, labelX: 24, valueX, countX, statusX, plotLeft, plotTop, plotWidth, plotHeight,
    titleLines, captionLines, rows: layoutRows, ticks, noteLines, noteTop,
    emptyMessage: values.length ? null : spec.language === "zh-CN" ? "所选分组均无有效值。" : "No valid values in the selected groups." };
  const rows = spec.groups.map(({ identity, label }, index) => {
    const row = spec.comparisonRows[index] ?? agentFail("corrupt_state"), layoutRow = layoutRows[index] ?? agentFail("corrupt_state");
    const side = (role: "old" | "new", value: ComparisonFigureValue): ComparisonFigureSide => {
      const source = spec.sources[role].projection, binding = value.reason === "group_absent" ? null : bindingFor(source, "mean", identity),
        countBinding = value.reason === "group_absent" ? null : bindingFor(source, "nonmissingRows", identity);
      let valueDisplay = value.mean === null ? null : contrastNumberDisplay(value.mean, spec.precision);
      if (valueDisplay && valueDisplay.length > 12 && value.mean !== null) valueDisplay = value.mean.toExponential(Math.min(spec.precision, 6));
      return { role, rawValue: value.mean, valueDisplay,
        effectiveN: value.effectiveRows, reason: value.reason, binding, countBinding,
        x: value.mean === null ? null : mapX(value.mean, axis, plotLeft, plotWidth), y: layoutRow.centerY + (role === "old" ? -13 : 13) };
    };
    return { id: layoutRow.pointId, identity, label, old: side("old", row.old), new: side("new", row.new) };
  });
  const source = <T extends "old" | "new">(role: T) => ({ role, sourceId: spec.sources[role].sourceId, ref: spec.sources[role].ref, projectionDigest: spec.sources[role].projectionDigest });
  const result = { schemaVersion: FIGURE_SCHEMA, kind: FIGURE_COMPARISON_KIND, language: spec.language, sources: { old: source("old"), new: source("new") }, metric: "mean" as const,
    status: values.length ? "ready" as const : "no_valid_values" as const, title: spec.title, caption: spec.caption, altText: spec.altText,
    precision: spec.precision, oldLabel: spec.oldLabel, newLabel: spec.newLabel, axis, rows, layout };
  return freezeKernel({ ...result, plotDataDigest: kernelHash(result) });
}

export function figurePreviewDigest(specInput: unknown, plotInput: unknown, renderVersion: string, assetDigests: { svg: string; png: string }) {
  const spec = parseFigureSpec(specInput), plot = kernelRecord(plotInput, spec.kind === FIGURE_COMPARISON_KIND ? [
    "schemaVersion", "kind", "language", "sources", "metric", "status", "title", "caption", "altText", "precision", "oldLabel", "newLabel", "axis", "rows", "layout", "plotDataDigest",
  ] : [
    "schemaVersion", "kind", "sourceId", "sourceRef", "projectionDigest", "methodVersion", "preparationCommitment", "coverage", "metric", "status", "title", "caption", "altText", "showSampleStandardDeviation", "precision", "axis", "points", "layout", "plotDataDigest",
  ]);
  kernelSha(plot.plotDataDigest);
  kernelSha(assetDigests.svg); kernelSha(assetDigests.png); kernelText(renderVersion, 80);
  return kernelHash({ spec, plotDataDigest: plot.plotDataDigest, renderVersion, assetDigests });
}

/** Re-derive plot bindings only from the frozen, verified Results projection. */
export function parseFigurePlotData(input: unknown, specInput: unknown): AnyFigurePlotData {
  const spec = parseFigureSpec(specInput);
  if (spec.kind === FIGURE_COMPARISON_KIND) {
    const expected = buildComparisonFigurePlotData(spec);
    if (kernelHash(input) !== kernelHash(expected)) agentFail("figure_binding_changed");
    return expected;
  }
  const value = kernelRecord(input, [
    "schemaVersion", "kind", "sourceId", "sourceRef", "projectionDigest", "methodVersion", "preparationCommitment", "coverage", "metric", "status", "title", "caption", "altText", "showSampleStandardDeviation", "precision", "axis", "points", "layout", "plotDataDigest",
  ]);
  const expected = buildFigurePlotData(spec.source.projection, {
    sourceId: spec.sourceId,
    metric: spec.metric,
    ...(spec.termId === undefined ? {} : { termId: spec.termId }),
    groups: spec.groups,
    showSampleStandardDeviation: spec.showSampleStandardDeviation,
    precision: spec.precision,
    title: spec.title,
    caption: spec.caption,
    altText: spec.altText,
    authorExplanation: spec.authorExplanation,
    ...(spec.layoutVersion === undefined ? {} : { layoutVersion: spec.layoutVersion }),
  });
  if (kernelHash(value) !== kernelHash(expected)) agentFail("figure_binding_changed");
  return expected;
}

export function parseFigureDocument(input: unknown, projectId?: string): FigureDocument {
  const v = kernelRecord(input, [
    "format", "schemaVersion", "projectId", "figureId", "draftId", "parentDraftId", "version", "spec", "plotData", "assets", "previewHash",
  ]);
  if (v.format !== FIGURE_FORMAT || v.schemaVersion !== FIGURE_SCHEMA) agentFail("unsupported_schema");
  kernelText(v.projectId, 160); if (projectId !== undefined && projectId !== v.projectId) agentFail("relation_mismatch");
  if (typeof v.figureId !== "string" || !/^rfig_[a-f0-9]{32}$/.test(v.figureId)) agentFail("invalid_record");
  agentId(v.draftId); if (v.parentDraftId !== null) agentId(v.parentDraftId); kernelInteger(v.version, 1);
  const spec = parseFigureSpec(v.spec), plot = parseFigurePlotData(v.plotData, spec);
  const assetsInput = kernelRecord(v.assets, ["renderVersion", "fontFamily", "svg", "png"]), svg = kernelRecord(assetsInput.svg, ["mediaType", "encoding", "text", "bytes", "digest"]), png = kernelRecord(assetsInput.png, ["mediaType", "encoding", "data", "bytes", "width", "height", "digest"]);
  if (!FIGURE_KNOWN_RENDER_VERSIONS.includes(assetsInput.renderVersion as typeof FIGURE_KNOWN_RENDER_VERSIONS[number]) || svg.mediaType !== "image/svg+xml" || svg.encoding !== "utf-8" || typeof svg.text !== "string" || png.mediaType !== "image/png" || png.encoding !== "base64" || typeof png.data !== "string") agentFail("figure_asset_invalid");
  const renderVersion = assetsInput.renderVersion as FigureRenderVersion;
  let fontFamily: FigureFontFamily | undefined;
  if (renderVersion === FIGURE_RENDER_VERSION) {
    if (typeof assetsInput.fontFamily !== "string" || !FIGURE_FONT_FAMILIES.includes(assetsInput.fontFamily as FigureFontFamily)) agentFail("figure_asset_invalid");
    fontFamily = assetsInput.fontFamily as FigureFontFamily;
  } else if (assetsInput.fontFamily !== undefined) agentFail("figure_asset_invalid");
  kernelInteger(svg.bytes, 1); kernelSha(svg.digest); kernelInteger(png.bytes, 1); kernelSha(png.digest); kernelInteger(png.width, 1); kernelInteger(png.height, 1);
  const pngBytes = Buffer.from(png.data, "base64");
  if (svg.bytes > FIGURE_LIMITS.svgBytes || png.bytes > FIGURE_LIMITS.pngBytes || png.width !== plot.layout.width || png.height !== plot.layout.height || Buffer.byteLength(svg.text) !== svg.bytes || pngBytes.byteLength !== png.bytes || pngBytes.toString("base64") !== png.data || kernelBytesHash(svg.text) !== svg.digest || createHash("sha256").update(pngBytes).digest("hex") !== png.digest) agentFail("figure_asset_invalid");
  validatePngStructure(pngBytes, png.width, png.height);
  // The SVG is accepted only when it is byte-for-byte the renderer output for
  // the validated plot below. Inspecting the whole XML string with attribute
  // regexes would misclassify ordinary user-visible copy such as `condition=A`
  // or `onload=` as markup. The exact renderer equality is the safety boundary.
  if (!svg.text.startsWith("<svg ")) agentFail("figure_asset_invalid");
  if (svg.text !== renderFigureSvg(plot, renderVersion, fontFamily)) agentFail("figure_asset_invalid");
  kernelSha(v.previewHash);
  if (v.previewHash !== figurePreviewDigest(spec, plot, String(assetsInput.renderVersion), { svg: svg.digest, png: png.digest })) agentFail("figure_asset_invalid");
  const document: FigureDocument = {
    format: FIGURE_FORMAT, schemaVersion: FIGURE_SCHEMA, projectId: v.projectId, figureId: v.figureId, draftId: v.draftId,
    parentDraftId: v.parentDraftId, version: v.version, spec, plotData: plot,
    assets: assetsInput as unknown as FigureAssets, previewHash: v.previewHash,
  };
  return freezeKernel(document);
}

function escapeXml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function textLines(lines: readonly string[], x: number, y: number, size: number, lineHeight: number, anchor = "start", weight = "normal", fill = "#17212b") {
  return lines.map((line, index) => `<text x="${x}" y="${y + index * lineHeight}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}" fill="${fill}">${escapeXml(line)}</text>`).join("");
}

export function renderFigureSvg(
  p: AnyFigurePlotData,
  renderVersion: FigureRenderVersion = FIGURE_RENDER_VERSION,
  fontFamily: FigureFontFamily = FIGURE_DEFAULT_FONT_FAMILY,
): string {
  if (p.kind === FIGURE_COMPARISON_KIND) return renderComparisonFigureSvg(p, renderVersion, fontFamily);
  const publication = (p.kind === FIGURE_WELCH_KIND || p.kind === FIGURE_OLS_KIND) && p.layout.width === 960;
  if ((!publication && p.layout.width !== FIGURE_LIMITS.width) || p.layout.height > FIGURE_LIMITS.height || !FIGURE_KNOWN_RENDER_VERSIONS.includes(renderVersion)) agentFail("invalid_record");
  if (renderVersion === FIGURE_RENDER_VERSION && !FIGURE_FONT_FAMILIES.includes(fontFamily)) agentFail("invalid_record");
  const layout = p.layout, titleY = 54, rowById = new Map(layout.rows.map((row) => [row.pointId, row] as const));
  const title = textLines(layout.titleLines, layout.width / 2, titleY, 28, 34, "middle", "700");
  const headerSize = publication ? 18 : 14;
  const headerY = layout.plotTop - (publication ? 54 : 38);
  const headers = `<text x="${layout.plotLeft}" y="${headerY}" font-size="${headerSize}" font-weight="700" fill="#536273">${escapeXml(p.metric === "mean" ? "Mean" : p.metric === "meanDifference" ? "Mean difference" : p.metric === "coefficient" ? "Coefficient" : "Median")}</text><text x="${layout.valueX}" y="${headerY}" font-size="${headerSize}" font-weight="700" fill="#536273">Value</text><text x="${layout.countX}" y="${headerY}" font-size="${headerSize}" font-weight="700" fill="#536273">n</text><text x="${layout.statusX}" y="${headerY}" font-size="${headerSize}" font-weight="700" fill="#536273">Status</text>`;
  const grid = layout.ticks.map((tick) => `<line x1="${tick.x}" y1="${layout.plotTop - 12}" x2="${tick.x}" y2="${layout.plotTop + layout.plotHeight}" stroke="#d8dee5" stroke-width="1"/><text x="${tick.x}" y="${layout.plotTop - 24}" text-anchor="middle" font-size="${publication ? 18 : 16}" fill="#283746">${escapeXml(tick.label)}</text>`).join("");
  const rows = p.points.map((point: FigurePlotPoint) => {
    const row = rowById.get(point.id) ?? agentFail("corrupt_state"),
      label = textLines(row.labelLines, layout.plotLeft - 24, row.centerY - (row.labelLines.length - 1) * (publication ? 12 : 10) + 5, publication ? 20 : 16, publication ? 24 : 20, "end"),
      status = textLines(row.statusLines, layout.statusX, row.centerY - (row.statusLines.length - 1) * (publication ? 11 : 9) + 5, publication ? 18 : 13, publication ? 22 : 18, "start", "normal", "#7a2e0e");
    if (point.rawValue === null || point.x === null) return `${label}<text x="${layout.valueX}" y="${row.centerY + 6}" font-size="${publication ? 18 : 15}" fill="#536273">Undefined</text><text x="${layout.countX}" y="${row.centerY + 6}" font-size="${publication ? 18 : 15}" fill="#283746">${point.effectiveN}</text>${status}`;
    const range = (p.showSampleStandardDeviation || p.kind === FIGURE_WELCH_KIND || p.kind === FIGURE_OLS_KIND) && point.lowerRangeX !== null && point.upperRangeX !== null
      ? `<line x1="${point.lowerRangeX}" y1="${row.centerY}" x2="${point.upperRangeX}" y2="${row.centerY}" stroke="#146c94" stroke-width="3"/><line x1="${point.lowerRangeX}" y1="${row.centerY - 8}" x2="${point.lowerRangeX}" y2="${row.centerY + 8}" stroke="#146c94" stroke-width="2"/><line x1="${point.upperRangeX}" y1="${row.centerY - 8}" x2="${point.upperRangeX}" y2="${row.centerY + 8}" stroke="#146c94" stroke-width="2"/>`
      : "";
    return `${label}${range}<circle cx="${point.x}" cy="${row.centerY}" r="8" fill="#102a43" stroke="#ffffff" stroke-width="2"/><text x="${layout.valueX}" y="${row.centerY + 6}" font-size="${publication ? 18 : 15}" font-weight="600" fill="#102a43">${escapeXml(point.valueDisplay ?? "")}</text><text x="${layout.countX}" y="${row.centerY + 6}" font-size="${publication ? 18 : 15}" fill="#283746">${point.effectiveN}</text>${status}`;
  }).join("");
  const axisLine = `<line x1="${layout.plotLeft}" y1="${layout.plotTop - 12}" x2="${layout.plotLeft + layout.plotWidth}" y2="${layout.plotTop - 12}" stroke="#283746" stroke-width="2"/>`;
  const zeroX = p.kind === FIGURE_WELCH_KIND || p.kind === FIGURE_OLS_KIND ? mapX(0, p.axis, layout.plotLeft, layout.plotWidth) : null;
  const zero = zeroX === null ? "" : `<line x1="${zeroX}" y1="${layout.plotTop - 12}" x2="${zeroX}" y2="${layout.plotTop + layout.plotHeight}" stroke="#6a7380" stroke-width="2" stroke-dasharray="6 4"><title>Zero reference</title></line>`;
  const notesSvg = layout.noteLines.map((line, index) => `<text x="${layout.plotLeft}" y="${layout.noteTop + index * (publication ? 24 : 22)}" font-size="${publication ? 18 : 14}" fill="#283746">${escapeXml(line)}</text>`).join("");
  const caption = textLines(layout.captionLines, layout.plotLeft, layout.height - layout.captionLines.length * (publication ? 24 : 22) - 18, publication ? 18 : 15, publication ? 24 : 22, "start", "normal", "#283746");
  const noValues = layout.emptyMessage ? publication ? textLines(wrapPixels(layout.emptyMessage, layout.width - layout.plotLeft - 32, 18),layout.plotLeft,layout.plotTop + layout.plotHeight + 30,18,22,"start","normal","#7a2e0e") : `<text x="${layout.plotLeft + layout.plotWidth / 2}" y="${layout.plotTop + 32}" text-anchor="middle" font-size="17" fill="#7a2e0e">${escapeXml(layout.emptyMessage)}</text>` : "";
  const rootFont = renderVersion === FIGURE_RENDER_VERSION ? ` font-family="${escapeXml(fontFamily)}"` : "",
    legacyStyle = renderVersion === FIGURE_RENDER_VERSION_V1 ? "<style>text{font-family:'Segoe UI','Microsoft YaHei','Noto Sans CJK SC','Noto Sans CJK TC',Arial,sans-serif}</style>" : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" role="img" aria-labelledby="figure-title figure-desc"${rootFont}><title id="figure-title">${escapeXml(p.title)}</title><desc id="figure-desc">${escapeXml(p.altText)}</desc><rect width="100%" height="100%" fill="#ffffff"/>${title}${headers}${grid}${zero}${axisLine}${rows}${noValues}${notesSvg}${caption}${legacyStyle}</svg>`;
  if (Buffer.byteLength(svg, "utf8") > FIGURE_LIMITS.svgBytes) agentFail("invalid_record");
  return svg;
}

function renderComparisonFigureSvg(p: ComparisonFigurePlotData, renderVersion: FigureRenderVersion, fontFamily: FigureFontFamily) {
  const layout = p.layout;
  if (layout.width !== 960 || layout.height > FIGURE_LIMITS.height || !FIGURE_KNOWN_RENDER_VERSIONS.includes(renderVersion) ||
      (renderVersion === FIGURE_RENDER_VERSION && !FIGURE_FONT_FAMILIES.includes(fontFamily))) agentFail("invalid_record");
  const oldLines = wrapPixels(p.oldLabel, 190, 18), newLines = wrapPixels(p.newLabel, 190, 18), legendLines = Math.max(oldLines.length, newLines.length);
  const title = textLines(layout.titleLines, layout.width / 2, 45, 28, 34, "middle", "700"), legendY = layout.plotTop - 87 - (legendLines - 1) * 22;
  const legend = `<circle cx="${layout.plotLeft + 6}" cy="${legendY}" r="7" fill="#174b76"/>${textLines(oldLines, layout.plotLeft + 22, legendY + 6, 18, 22, "start", "normal", "#174b76")}<rect x="${layout.plotLeft + 240}" y="${legendY - 7}" width="14" height="14" fill="#a34520"/>${textLines(newLines, layout.plotLeft + 262, legendY + 6, 18, 22, "start", "normal", "#a34520")}`;
  const headerY = layout.plotTop - 45;
  const headers = `<text x="${layout.plotLeft}" y="${headerY}" font-size="17" font-weight="700">${p.language === "zh-CN" ? "均值" : "Mean"}</text><text x="${layout.valueX}" y="${headerY}" font-size="17" font-weight="700">${p.language === "zh-CN" ? "数值" : "Value"}</text><text x="${layout.countX}" y="${headerY}" font-size="17" font-weight="700">n</text><text x="${layout.statusX}" y="${headerY}" font-size="17" font-weight="700">${p.language === "zh-CN" ? "状态" : "Status"}</text>`;
  const grid = layout.ticks.map(tick => `<line x1="${tick.x}" y1="${layout.plotTop - 12}" x2="${tick.x}" y2="${layout.plotTop + layout.plotHeight}" stroke="#d8dee5"/><text x="${tick.x}" y="${layout.plotTop - 22}" text-anchor="middle" font-size="17">${escapeXml(tick.label)}</text>`).join("");
  const rows = p.rows.map((row, index) => {
    const position = layout.rows[index] ?? agentFail("corrupt_state"), label = textLines(position.labelLines, layout.plotLeft - 24,
      position.centerY - (position.labelLines.length - 1) * 12 + 5, 20, 24, "end");
    const side = (value: ComparisonFigureSide) => {
      const color = value.role === "old" ? "#174b76" : "#a34520", marker = value.x === null ? "" : value.role === "old"
        ? `<circle cx="${value.x}" cy="${value.y}" r="7" fill="${color}"/>`
        : `<rect x="${value.x - 7}" y="${value.y - 7}" width="14" height="14" fill="${color}"/>`;
      const status = value.reason === "group_absent" ? p.language === "zh-CN" ? "未出现" : "Group absent"
        : value.reason === "no_valid_values" ? p.language === "zh-CN" ? "无有效值" : "No valid values" : "";
      return `${marker}<text x="${layout.valueX}" y="${value.y + 6}" font-size="18" fill="${color}">${escapeXml(value.valueDisplay ?? "—")}</text><text x="${layout.countX}" y="${value.y + 6}" font-size="18" fill="${color}">${value.reason === "group_absent" ? "—" : value.effectiveN}</text><text x="${layout.statusX}" y="${value.y + 6}" font-size="16" fill="${color}">${status}</text>`;
    };
    return `${label}${side(row.old)}${side(row.new)}`;
  }).join("");
  const notes = textLines(layout.noteLines, layout.plotLeft, layout.noteTop, 17, 23, "start", "normal", "#283746"),
    caption = textLines(layout.captionLines, layout.plotLeft, layout.height - layout.captionLines.length * 24 - 18, 18, 24, "start", "normal", "#283746"),
    font = renderVersion === FIGURE_RENDER_VERSION ? ` font-family="${escapeXml(fontFamily)}"` : "",
    legacyStyle = renderVersion === FIGURE_RENDER_VERSION_V1 ? "<style>text{font-family:'Segoe UI','Microsoft YaHei','Noto Sans CJK SC','Noto Sans CJK TC',Arial,sans-serif}</style>" : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" role="img" aria-labelledby="figure-title figure-desc"${font}><title id="figure-title">${escapeXml(p.title)}</title><desc id="figure-desc">${escapeXml(p.altText)}</desc><rect width="100%" height="100%" fill="#ffffff"/>${title}${legend}${headers}${grid}${rows}${notes}${caption}${legacyStyle}</svg>`;
  if (Buffer.byteLength(svg, "utf8") > FIGURE_LIMITS.svgBytes) agentFail("invalid_record");
  return svg;
}

export function figureResultsSources(specInput: unknown): readonly (FigureSource & { readonly role: "source" | "old" | "new" })[] {
  const spec = parseFigureSpec(specInput);
  return spec.kind === FIGURE_COMPARISON_KIND
    ? [{ role: "old", ...spec.sources.old }, { role: "new", ...spec.sources.new }]
    : [{ role: "source", ...spec.source }];
}

export function figureSourceRefs(specInput: unknown): readonly ResultsSourceRef[] {
  return figureResultsSources(specInput).map(source => source.ref);
}

export function figureBindings(plot: AnyFigurePlotData): readonly ResultsNumericBinding[] {
  if (plot.kind === FIGURE_COMPARISON_KIND) return plot.rows.flatMap(row => [row.old, row.new].flatMap(side => [...(side.binding ? [side.binding] : []), ...(side.countBinding ? [side.countBinding] : [])]));
  return plot.points.flatMap((point) => [point.binding, ...(point.standardDeviationBinding ? [point.standardDeviationBinding] : []), ...(point.contrastInterval ? [point.contrastInterval.lowerBinding, point.contrastInterval.upperBinding] : [])]);
}
