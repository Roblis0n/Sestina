import { decodeLocalJson, decodeReview, type KernelReviewDto } from "./kernel-dto.js";
import { decodeResultsSources, type ResultsBindingDto, type ResultsSourceDto, type ResultsSourceRefDto } from "./results-dto.js";

export type FigureMetric = "mean" | "median" | "meanDifference" | "coefficient";
export type FigureGroupIdentity =
  | { kind: "overall" }
  | { kind: "value"; value: string }
  | { kind: "missing" };
export interface FigureGroupSelection {
  identity: FigureGroupIdentity;
  label: string;
}
export interface FigureSettings {
  sourceId: string;
  metric: FigureMetric;
  layoutVersion?: "welch-publication/1" | "ols-publication/1";
  termId?: string;
  groups: FigureGroupSelection[];
  showSampleStandardDeviation: boolean;
  precision: number;
  title: string;
  caption: string;
  altText: string;
  authorExplanation: string;
}
export interface FigureIssueDto {
  code: string;
  message: string;
  pointId?: string | null;
}
export interface FigureSpecDto extends FigureSettings {
  schemaVersion: "1.0.0";
  kind: "descriptive-summary-point" | "welch-mean-difference-ci" | "ols-coefficient-ci";
  source: { sourceId: string; ref: ResultsSourceRefDto; projection: ResultsSourceDto; projectionDigest: string };
  copyAuthorship: {
    caption: "user";
    authorExplanation: "user";
    verification: "not_assessed";
  };
}
export interface FigurePointDto {
  id: string;
  identity: FigureGroupIdentity;
  label: string;
  binding: ResultsBindingDto;
  rawValue: number | null;
  valueDisplay: string | null;
  effectiveN: number;
  unit: string | null;
  sampleDefinition: string;
  undefinedReason: string | null;
  sampleStandardDeviation: number | null;
  standardDeviationReason: string | null;
  standardDeviationBinding: ResultsBindingDto | null;
  contrastInterval?: { lower: number | null; upper: number | null; confidenceLevel: 0.95; lowerBinding: ResultsBindingDto; upperBinding: ResultsBindingDto };
  x: number | null;
  lowerRangeX: number | null;
  upperRangeX: number | null;
  y: number;
}
export interface FigurePlotDataDto {
  schemaVersion: "1.0.0";
  kind: "descriptive-summary-point" | "welch-mean-difference-ci" | "ols-coefficient-ci";
  metric: FigureMetric;
  sourceId: string;
  sourceRef: ResultsSourceRefDto;
  projectionDigest: string;
  methodVersion: "1.0.0" | "2.0.0";
  preparationCommitment?: { version: "1.0.0"; confirmationDigest: string; sourceDigest: string; snapshotDigest: string };
  coverage: { processedRows: number; inputRows: number; unprocessedRows: number };
  status: "ready" | "no_valid_values";
  title: string;
  caption: string;
  altText: string;
  showSampleStandardDeviation: boolean;
  precision: number;
  axis: {
    scale: "linear";
    minimum: number | null;
    maximum: number | null;
    ticks: number[];
  };
  points: FigurePointDto[];
  layout: Record<string, unknown>;
  plotDataDigest: string;
}
export interface FigureAssetTextDto {
  mediaType: "image/svg+xml";
  encoding: "utf-8";
  text: string;
  bytes: number;
  digest: string;
}
export interface FigureAssetBinaryDto {
  mediaType: "image/png";
  encoding: "base64";
  data: string;
  bytes: number;
  width: number;
  height: number;
  digest: string;
}
export const figureRenderVersionV1 = "sestina-svg-layout/1.0.0+napi-rs-canvas/0.1.100" as const;
export const figureRenderVersionV2 = "sestina-svg-layout/1.0.0+napi-rs-canvas/0.1.100+root-font-family/2" as const;
export const figureFontFamilies = [
  "Microsoft YaHei",
  "Noto Sans SC",
  "Noto Sans CJK SC",
  "Noto Sans CJK TC",
  "DengXian",
  "SimHei",
  "SimSun",
  "PingFang SC",
  "Hiragino Sans GB",
  "WenQuanYi Zen Hei",
] as const;
export type FigureFontFamily = typeof figureFontFamilies[number];
interface FigureAssetsBaseDto {
  svg: FigureAssetTextDto;
  png: FigureAssetBinaryDto;
}
export type FigureAssetsDto =
  | (FigureAssetsBaseDto & { renderVersion: typeof figureRenderVersionV1; fontFamily?: never })
  | (FigureAssetsBaseDto & { renderVersion: typeof figureRenderVersionV2; fontFamily: FigureFontFamily });
export interface FigurePreviewResultDto {
  status: "ready" | "unsupported" | "render_failed";
  previewHash: string;
  spec: FigureSpecDto | null;
  plotData: FigurePlotDataDto | null;
  assets: FigureAssetsDto | null;
  issues: FigureIssueDto[];
}
export interface FigureAdoptionDto {
  figureId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  receiptId: string;
  reviewId: string;
  revisionDigest: string;
  artifactKind: "figure";
}
export interface FigureDocumentDto {
  format: "sestina-figure-draft";
  schemaVersion: "1.0.0";
  projectId: string;
  figureId: string;
  draftId: string;
  parentDraftId: string | null;
  version: number;
  spec: FigureSpecDto;
  plotData: FigurePlotDataDto;
  assets: FigureAssetsDto;
  previewHash: string;
}
export interface FigureReadResultDto {
  document: FigureDocumentDto;
  adoption: FigureAdoptionDto | null;
  sourceState: FigureSourceStateDto;
}
export interface FigureSourceStateDto {
  sourceId: string;
  status: "current" | "newer_available" | "unavailable";
  newerSourceIds: string[];
  reason: string | null;
}
export interface FigureSummaryDto {
  figureId: string;
  title: string;
  sourceId: string;
  draftId: string;
  version: number;
  draftIds: string[];
  adoption: FigureAdoptionDto | null;
  pendingReview: { reviewId: string; draftId: string } | null;
  available: boolean;
  reason: string | null;
  sourceState: FigureSourceStateDto;
  updatedAt: string;
}
export interface FigureAdoptedVersionDto {
  figureId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  currentRevisionId: string;
  isCurrent: boolean;
  title: string;
  caption: string;
  altText: string;
  svgDigest: string;
  svgBytes: number;
  pngDigest: string;
  pngBytes: number;
  pngWidth: number;
  pngHeight: number;
  available: boolean;
  status: "current" | "newer_available" | "unavailable";
  reason: string | null;
}
export interface FigureListDto {
  figures: FigureSummaryDto[];
  adopted: FigureAdoptedVersionDto[];
}
export interface FigureSaveResultDto extends FigureReadResultDto {
  candidate: Record<string, unknown>;
}
export type FigurePrepareResultDto = FigureReadResultDto & { review: KernelReviewDto };

type Dict = Record<string, unknown>;
const object = (value: unknown): Dict => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid_figure_projection");
  return value as Dict;
};
const text = (value: unknown): value is string => typeof value === "string";
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const finiteOrNull = (value: unknown): value is number | null => value === null || typeof value === "number" && Number.isFinite(value);
const safeInteger = (value: unknown, minimum = 0): value is number => Number.isSafeInteger(value) && Number(value) >= minimum;

export function decodeFigureGroupIdentity(value: unknown): FigureGroupIdentity {
  const v = object(value);
  if (v.kind === "overall" || v.kind === "missing") return { kind: v.kind };
  if (v.kind === "value" && text(v.value)) return { kind: "value", value: v.value };
  throw Error("invalid_figure_projection");
}

function decodeGroupSelection(value: unknown): FigureGroupSelection {
  const v = object(value);
  if (!text(v.label)) throw Error("invalid_figure_projection");
  return { identity: decodeFigureGroupIdentity(v.identity), label: v.label };
}

export function decodeFigureSettings(value: unknown): FigureSettings {
  const v = object(value);
  if (!text(v.sourceId) || !["mean", "median", "meanDifference", "coefficient"].includes(String(v.metric)) || !Array.isArray(v.groups) ||
      typeof v.showSampleStandardDeviation !== "boolean" || !safeInteger(v.precision) || v.precision > 12 ||
      !text(v.title) || !text(v.caption) || !text(v.altText) || !text(v.authorExplanation)) throw Error("invalid_figure_projection");
  const groups = v.groups.map(decodeGroupSelection), identities = groups.map((group) => JSON.stringify(group.identity));
  if (!groups.length || new Set(identities).size !== identities.length || groups.filter((group) => group.identity.kind === "overall").length > 1 ||
      (v.metric !== "mean" && v.showSampleStandardDeviation) ||
      (["meanDifference", "coefficient"].includes(String(v.metric)) && (groups.length !== 1 || groups[0]?.identity.kind !== "overall")) ||
      (v.metric === "coefficient" ? !text(v.termId) || !v.termId : v.termId !== undefined) ||
      (v.layoutVersion !== undefined && !(v.metric === "meanDifference" && v.layoutVersion === "welch-publication/1") && !(v.metric === "coefficient" && v.layoutVersion === "ols-publication/1"))) throw Error("invalid_figure_projection");
  return { sourceId: v.sourceId, metric: v.metric as FigureMetric, ...(typeof v.termId === "string" ? { termId: v.termId } : {}), ...(v.layoutVersion === "welch-publication/1" || v.layoutVersion === "ols-publication/1" ? { layoutVersion: v.layoutVersion } : {}), groups, showSampleStandardDeviation: v.showSampleStandardDeviation, precision: v.precision, title: v.title, caption: v.caption, altText: v.altText, authorExplanation: v.authorExplanation };
}

function decodeSourceRef(value: unknown): ResultsSourceRefDto {
  const v = object(value), output = object(v.output);
  if (!(v.sourceKind === "analysis-job" || v.sourceKind === "pi-analysis-job") || !text(v.runId) || !text(v.jobAttemptId) || !text(v.executionIdentity) ||
      !text(output.candidateId) || !text(output.name) || !digest(output.digest) || !safeInteger(output.bytes)) throw Error("invalid_figure_projection");
  if (v.input !== undefined) {
    const input = object(v.input);
    if (!digest(input.digest)) throw Error("invalid_figure_projection");
  }
  return v as ResultsSourceRefDto;
}

function sameSourceRef(a: ResultsSourceRefDto, b: ResultsSourceRefDto): boolean {
  return a.sourceKind === b.sourceKind && a.runId === b.runId && a.jobAttemptId === b.jobAttemptId && a.executionIdentity === b.executionIdentity &&
    a.output.candidateId === b.output.candidateId && a.output.name === b.output.name && a.output.digest === b.output.digest && a.output.bytes === b.output.bytes &&
    (a.input?.digest ?? null) === (b.input?.digest ?? null);
}

function decodeSpec(value: unknown): FigureSpecDto {
  const v = object(value), settings = decodeFigureSettings(v);
  const source = object(v.source), copyAuthorship = object(v.copyAuthorship);
  if (v.schemaVersion !== "1.0.0" || !["descriptive-summary-point", "welch-mean-difference-ci", "ols-coefficient-ci"].includes(String(v.kind)) || !text(source.sourceId) || source.sourceId !== settings.sourceId || !digest(source.projectionDigest) ||
      copyAuthorship.caption !== "user" || copyAuthorship.authorExplanation !== "user" || copyAuthorship.verification !== "not_assessed") throw Error("invalid_figure_projection");
  const ref = decodeSourceRef(source.ref);
  const projections = decodeResultsSources({ sources: [source.projection] });
  const projection = projections.sources[0];
  if (!projection?.sourceId || projection.sourceId !== settings.sourceId || !sameSourceRef(decodeSourceRef(projection.ref), ref)) throw Error("invalid_figure_projection");
  if ((projection.method.id === "welch-two-sample") !== (settings.metric === "meanDifference") ||
      (projection.method.id === "ols-hc3") !== (settings.metric === "coefficient") ||
      v.kind !== (settings.metric === "coefficient" ? "ols-coefficient-ci" : settings.metric === "meanDifference" ? "welch-mean-difference-ci" : "descriptive-summary-point")) throw Error("invalid_figure_projection");
  return { ...settings, schemaVersion: "1.0.0", kind: v.kind as FigureSpecDto["kind"], source: { sourceId: source.sourceId, ref, projection, projectionDigest: source.projectionDigest }, copyAuthorship: copyAuthorship as unknown as FigureSpecDto["copyAuthorship"] };
}

function decodePointBinding(value: unknown, sourceId: string, metric: string, identity: FigureGroupIdentity): ResultsBindingDto {
  const binding = object(value);
  if (!text(binding.id) || binding.sourceId !== sourceId || binding.metric !== metric || !(binding.group === null || text(binding.group)) ||
      !(binding.groupKind === undefined || binding.groupKind === "missing") || !finiteOrNull(binding.rawValue) ||
      !(binding.displayValue === null || text(binding.displayValue)) || !text(binding.fieldPath) || !text(binding.sampleDefinition)) throw Error("invalid_figure_projection");
  if (identity.kind === "overall" && (binding.group !== null || binding.groupKind === "missing") ||
      identity.kind === "missing" && (binding.group !== null || binding.groupKind !== "missing") ||
      identity.kind === "value" && (binding.group !== identity.value || binding.groupKind === "missing")) throw Error("invalid_figure_projection");
  return binding as unknown as ResultsBindingDto;
}

function decodePoint(value: unknown, metric: FigureMetric, sourceId: string, methodVersion: "1.0.0" | "2.0.0"): FigurePointDto {
  const v = object(value), identity = decodeFigureGroupIdentity(v.identity);
  if (!text(v.id) || !text(v.label) || !finiteOrNull(v.rawValue) || !(v.valueDisplay === null || text(v.valueDisplay)) ||
      !safeInteger(v.effectiveN) || !(v.unit === null || text(v.unit)) || !text(v.sampleDefinition) || !(v.undefinedReason === null || text(v.undefinedReason)) ||
      !finiteOrNull(v.sampleStandardDeviation) || !(v.standardDeviationReason === null || text(v.standardDeviationReason)) || !finiteOrNull(v.x) ||
      !finiteOrNull(v.lowerRangeX) || !finiteOrNull(v.upperRangeX) || typeof v.y !== "number" || !Number.isFinite(v.y)) throw Error("invalid_figure_projection");
  const binding = decodePointBinding(v.binding, sourceId, metric, identity);
  if (v.rawValue !== binding.rawValue || (v.standardDeviationBinding === null && v.sampleStandardDeviation !== null) ||
      (metric === "median" || methodVersion === "1.0.0") && v.standardDeviationBinding !== null ||
      metric === "mean" && methodVersion === "2.0.0" && v.standardDeviationBinding === null) throw Error("invalid_figure_projection");
  const standardDeviationBinding = v.standardDeviationBinding === null
    ? null
    : decodePointBinding(v.standardDeviationBinding, sourceId, "sampleStandardDeviation", identity);
  if (standardDeviationBinding && standardDeviationBinding.rawValue !== v.sampleStandardDeviation) throw Error("invalid_figure_projection");
  if (metric === "median" && standardDeviationBinding !== null) throw Error("invalid_figure_projection");
  return { ...v, identity, binding, standardDeviationBinding } as unknown as FigurePointDto;
}

function decodePlotData(value: unknown, spec: FigureSpecDto): FigurePlotDataDto {
  const v = object(value), axis = object(v.axis), sourceRef = decodeSourceRef(v.sourceRef), projectionMethod = spec.source.projection.method;
  if (v.schemaVersion !== "1.0.0" || v.kind !== spec.kind || v.metric !== spec.metric || v.sourceId !== spec.source.sourceId ||
      !sameSourceRef(sourceRef, spec.source.ref) || !digest(v.projectionDigest) || v.projectionDigest !== spec.source.projectionDigest || v.methodVersion !== projectionMethod.version ||
      !["ready", "no_valid_values"].includes(String(v.status)) || !text(v.title) || v.title !== spec.title || !text(v.caption) || v.caption !== spec.caption || !text(v.altText) || v.altText !== spec.altText || typeof v.showSampleStandardDeviation !== "boolean" || v.showSampleStandardDeviation !== spec.showSampleStandardDeviation ||
      !safeInteger(v.precision) || v.precision > 12 || (v.metric !== "mean" && v.showSampleStandardDeviation) || axis.scale !== "linear" || !finiteOrNull(axis.minimum) || !finiteOrNull(axis.maximum) ||
      (axis.minimum !== null && axis.maximum !== null && axis.minimum > axis.maximum) || !Array.isArray(axis.ticks) || axis.ticks.some((tick) => typeof tick !== "number" || !Number.isFinite(tick)) ||
      !Array.isArray(v.points) || !digest(v.plotDataDigest)) throw Error("invalid_figure_projection");
  const coverage = object(v.coverage);
  if (!["processedRows", "inputRows", "unprocessedRows"].every((key) => safeInteger(coverage[key]))) throw Error("invalid_figure_projection");
  if (v.preparationCommitment !== undefined) {
    const commitment = object(v.preparationCommitment);
    if (commitment.version !== "1.0.0" || !digest(commitment.confirmationDigest) || !digest(commitment.sourceDigest) || !digest(commitment.snapshotDigest)) throw Error("invalid_figure_projection");
  }
  const points = v.points.map((point) => decodePoint(point, spec.metric, spec.source.sourceId, projectionMethod.version));
  if (spec.kind === "welch-mean-difference-ci") {
    if (projectionMethod.id !== "welch-two-sample" || !spec.source.projection.statistics.welch || points.length !== 1) throw Error("invalid_figure_projection");
    const w = spec.source.projection.statistics.welch, point = points[0];
    if (!point) throw Error("invalid_figure_projection");
    const interval = object(point.contrastInterval), lower = decodePointBinding(interval.lowerBinding, spec.source.sourceId, "ci95Lower", point.identity), upper = decodePointBinding(interval.upperBinding, spec.source.sourceId, "ci95Upper", point.identity);
    const checkContrast = (binding: ResultsBindingDto) => binding.contrast?.referenceGroup === w.referenceGroup && binding.contrast.comparisonGroup === w.comparisonGroup;
    if (point.label !== `${w.comparisonGroup} − ${w.referenceGroup}` || point.rawValue !== w.estimate || !checkContrast(point.binding) || !checkContrast(lower) || !checkContrast(upper) ||
      interval.confidenceLevel !== 0.95 || interval.lower !== w.ci95.lower || interval.upper !== w.ci95.upper || lower.rawValue !== w.ci95.lower || upper.rawValue !== w.ci95.upper ||
      point.standardDeviationBinding !== null || point.sampleStandardDeviation !== null ||
      (axis.minimum !== null && axis.minimum > 0) || (axis.maximum !== null && axis.maximum < 0)) throw Error("invalid_figure_projection");
  } else if (spec.kind === "ols-coefficient-ci") {
    const stats = spec.source.projection.statistics.ols, c = stats?.coefficients.find(coefficient => coefficient.termId === spec.termId), point = points[0];
    if (projectionMethod.id !== "ols-hc3" || !c || points.length !== 1 || !point || point.binding.termId !== spec.termId || !/^olsmodel_[a-f0-9]{32}$/.test(point.binding.modelId ?? "") || point.rawValue !== c.estimate) throw Error("invalid_figure_projection");
    const interval = object(point.contrastInterval), lower = decodePointBinding(interval.lowerBinding, spec.source.sourceId, "ci95Lower", point.identity), upper = decodePointBinding(interval.upperBinding, spec.source.sourceId, "ci95Upper", point.identity);
    if (interval.confidenceLevel !== 0.95 || interval.lower !== c.ci95.lower || interval.upper !== c.ci95.upper || lower.rawValue !== c.ci95.lower || upper.rawValue !== c.ci95.upper || lower.termId !== spec.termId || upper.termId !== spec.termId || lower.modelId !== point.binding.modelId || upper.modelId !== point.binding.modelId ||
      point.standardDeviationBinding !== null || point.sampleStandardDeviation !== null || axis.minimum !== null && axis.minimum > 0 || axis.maximum !== null && axis.maximum < 0) throw Error("invalid_figure_projection");
  } else if (points.some((point) => point.contrastInterval !== undefined)) throw Error("invalid_figure_projection");
  const expectedIdentities = spec.groups.map((group) => JSON.stringify(group.identity));
  if (points.length !== expectedIdentities.length || points.some((point, index) => JSON.stringify(point.identity) !== expectedIdentities[index]) || new Set(points.map((point) => point.id)).size !== points.length) throw Error("invalid_figure_projection");
  const layout = object(v.layout);
  if (spec.kind === "welch-mean-difference-ci" && layout.width !== (spec.layoutVersion === "welch-publication/1" ? 960 : 1440)) throw Error("invalid_figure_projection");
  if (spec.kind === "ols-coefficient-ci" && layout.width !== (spec.layoutVersion === "ols-publication/1" ? 960 : 1440)) throw Error("invalid_figure_projection");
  return { ...v, axis: axis as unknown as FigurePlotDataDto["axis"], points, layout } as unknown as FigurePlotDataDto;
}

const allowedSvgAttributes: Record<string, ReadonlySet<string>> = {
  svg: new Set(["xmlns", "width", "height", "viewbox", "role", "aria-labelledby", "font-family"]),
  title: new Set(["id"]),
  desc: new Set(["id"]),
  rect: new Set(["width", "height", "fill"]),
  text: new Set(["x", "y", "text-anchor", "font-size", "font-weight", "fill"]),
  line: new Set(["x1", "y1", "x2", "y2", "stroke", "stroke-width", "stroke-dasharray"]),
  circle: new Set(["cx", "cy", "r", "fill", "stroke", "stroke-width"]),
  style: new Set(),
};

function safeSvgAttribute(tag: string, name: string, value: string): boolean {
  const numeric = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  if (name === "xmlns") return value === "http://www.w3.org/2000/svg";
  if (name === "aria-labelledby") return value === "figure-title figure-desc";
  if (name === "role") return value === "img";
  if (name === "id") return value === (tag === "title" ? "figure-title" : "figure-desc");
  if (name === "font-family") return tag === "svg" && figureFontFamilies.includes(value as FigureFontFamily);
  if (name === "viewbox") return /^\d+(?:\.\d+)? \d+(?:\.\d+)? \d+(?:\.\d+)? \d+(?:\.\d+)?$/.test(value);
  if (name === "width" || name === "height") return numeric.test(value) || value === "100%";
  if (["x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "stroke-width", "font-size"].includes(name)) return numeric.test(value);
  if (name === "text-anchor") return ["start", "middle", "end"].includes(value);
  if (name === "font-weight") return ["normal", "bold", "600", "700"].includes(value);
  if (name === "stroke-dasharray") return tag === "line" && value === "6 4";
  if (["fill", "stroke"].includes(name)) return /^#[0-9a-f]{6}$/i.test(value);
  return false;
}

function validateSafeSvg(svg: string, expectedFontFamily?: FigureFontFamily): void {
  if (!/^<svg(?:\s|>)/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) throw Error("invalid_figure_projection");
  const tags = [...svg.matchAll(/<([^<>]*)>/g)];
  if (!tags.length || svg.replace(/<[^<>]*>/g, "").includes("<") || svg.replace(/<[^<>]*>/g, "").includes(">")) throw Error("invalid_figure_projection");
  const stack: string[] = [];
  let rootFontFamily: string | undefined;
  for (const token of tags) {
    const match = /^(\/)?([a-z][a-z0-9:-]*)\b([\s\S]*)$/i.exec(token[1] ?? "");
    const closing = Boolean(match?.[1]), tag = match?.[2]?.toLowerCase(), remainder = match?.[3] ?? "";
    if (!tag || !allowedSvgAttributes[tag]) throw Error("invalid_figure_projection");
    if (closing) {
      if (remainder.trim() || stack.pop() !== tag) throw Error("invalid_figure_projection");
      continue;
    }
    const selfClosing = remainder.trimEnd().endsWith("/");
    const attributeText = selfClosing ? remainder.trimEnd().slice(0, -1) : remainder;
    let remaining = attributeText, attributeCount = 0;
    const seenAttributes = new Set<string>();
    while (remaining.trim()) {
      const attribute = /^\s+([a-z_:][a-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(remaining);
      if (!attribute) throw Error("invalid_figure_projection");
      const name = (attribute[1] ?? "").toLowerCase(), value = attribute[2] ?? attribute[3] ?? "";
      if (seenAttributes.has(name)) throw Error("invalid_figure_projection");
      seenAttributes.add(name);
      if (!allowedSvgAttributes[tag].has(name) || name.startsWith("on") || ["href", "src", "style"].includes(name) || /url\s*\(|javascript:|data:/i.test(value) || !safeSvgAttribute(tag, name, value)) throw Error("invalid_figure_projection");
      if (tag === "svg" && name === "font-family") rootFontFamily = value;
      remaining = remaining.slice(attribute[0].length);
      attributeCount += 1;
    }
    if (tag === "svg" && stack.length !== 0 || tag === "style" && attributeCount !== 0) throw Error("invalid_figure_projection");
    if (!selfClosing) stack.push(tag);
  }
  if (stack.length !== 0 || tags[0]?.[1]?.replace(/^\s*/, "").slice(0, 3).toLowerCase() !== "svg" || rootFontFamily !== expectedFontFamily) throw Error("invalid_figure_projection");
  for (const style of svg.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const css = style[1];
    if (typeof css !== "string" || !/^\s*text\{font-family:[A-Za-z0-9 ,'-]+;?\}\s*$/i.test(css)) throw Error("invalid_figure_projection");
  }
}

function decodeAssets(value: unknown): FigureAssetsDto {
  const v = object(value), svg = object(v.svg), png = object(v.png);
  if (svg.mediaType !== "image/svg+xml" || svg.encoding !== "utf-8" || !text(svg.text) || !safeInteger(svg.bytes) || svg.bytes > 768 * 1024 ||
      new TextEncoder().encode(svg.text).byteLength !== svg.bytes || !digest(svg.digest) || png.mediaType !== "image/png" || png.encoding !== "base64" || !text(png.data) ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(png.data) || !safeInteger(png.bytes, 1) ||
      png.bytes > 1024 * 1024 || Math.floor(png.data.length * 3 / 4) - (png.data.endsWith("==") ? 2 : png.data.endsWith("=") ? 1 : 0) !== png.bytes || !safeInteger(png.width, 1) || !safeInteger(png.height, 1) || !digest(png.digest)) throw Error("invalid_figure_projection");
  const assetData = { svg: svg as unknown as FigureAssetTextDto, png: png as unknown as FigureAssetBinaryDto };
  if (v.renderVersion === figureRenderVersionV1 && v.fontFamily === undefined) {
    validateSafeSvg(svg.text);
    return { renderVersion: figureRenderVersionV1, ...assetData };
  }
  if (v.renderVersion === figureRenderVersionV2 && typeof v.fontFamily === "string" && figureFontFamilies.includes(v.fontFamily as FigureFontFamily)) {
    validateSafeSvg(svg.text, v.fontFamily as FigureFontFamily);
    return { renderVersion: figureRenderVersionV2, fontFamily: v.fontFamily as FigureFontFamily, ...assetData };
  }
  throw Error("invalid_figure_projection");
}

export function decodeFigurePreviewResult(value: unknown): FigurePreviewResultDto {
  decodeLocalJson(value);
  const v = object(value), spec = v.spec === null ? null : decodeSpec(v.spec);
  if (!["ready", "unsupported", "render_failed"].includes(String(v.status)) || !digest(v.previewHash) || !Array.isArray(v.issues)) throw Error("invalid_figure_projection");
  const issues = v.issues.map((raw) => {
    const issue = object(raw);
    if (!text(issue.code) || !text(issue.message) || !(issue.pointId === undefined || issue.pointId === null || text(issue.pointId))) throw Error("invalid_figure_projection");
    return issue as unknown as FigureIssueDto;
  });
  const plotData = v.plotData === null ? null : spec ? decodePlotData(v.plotData, spec) : (() => { throw Error("invalid_figure_projection"); })();
  const assets = v.assets === null ? null : decodeAssets(v.assets);
  if (v.status === "ready" && (!spec || !plotData || !assets) || v.status === "render_failed" && (!spec || !plotData || assets !== null) || v.status === "unsupported" && (plotData !== null || assets !== null)) throw Error("invalid_figure_projection");
  return { status: v.status as FigurePreviewResultDto["status"], previewHash: v.previewHash, spec, plotData, assets, issues };
}

function decodeAdoption(value: unknown): FigureAdoptionDto | null {
  if (value === null) return null;
  const v = object(value);
  if (!text(v.figureId) || !text(v.draftId) || !text(v.artifactId) || !text(v.revisionId) || !text(v.receiptId) || !text(v.reviewId) || !digest(v.revisionDigest) || v.artifactKind !== "figure") throw Error("invalid_figure_projection");
  return v as unknown as FigureAdoptionDto;
}

function decodeSourceState(value: unknown): FigureSourceStateDto {
  const v = object(value);
  if (!text(v.sourceId) || (!v.sourceId && v.status !== "unavailable") || !["current", "newer_available", "unavailable"].includes(String(v.status)) || !Array.isArray(v.newerSourceIds) || v.newerSourceIds.some((id) => !text(id)) || !(v.reason === null || text(v.reason)) || (v.status === "unavailable" && !v.reason)) throw Error("invalid_figure_projection");
  return v as unknown as FigureSourceStateDto;
}

function decodeDocument(value: unknown): FigureDocumentDto {
  const v = object(value), spec = decodeSpec(v.spec);
  if (v.format !== "sestina-figure-draft" || v.schemaVersion !== "1.0.0" || !text(v.projectId) || !text(v.figureId) || !text(v.draftId) ||
      !(v.parentDraftId === null || text(v.parentDraftId)) || !safeInteger(v.version, 1) || !digest(v.previewHash)) throw Error("invalid_figure_projection");
  const plotData = decodePlotData(v.plotData, spec);
  const assets = decodeAssets(v.assets);
  return { ...v, spec, plotData, assets } as unknown as FigureDocumentDto;
}

export function decodeFigureReadResult(value: unknown): FigureReadResultDto {
  decodeLocalJson(value);
  const v = object(value), document = decodeDocument(v.document);
  const sourceState = decodeSourceState(v.sourceState);
  if (sourceState.sourceId !== document.spec.sourceId) throw Error("invalid_figure_projection");
  const adoption = decodeAdoption(v.adoption);
  if (adoption && (adoption.figureId !== document.figureId || adoption.draftId !== document.draftId)) throw Error("invalid_figure_projection");
  return { document, adoption, sourceState };
}

function decodePending(value: unknown): { reviewId: string; draftId: string } | null {
  if (value === null) return null;
  const pending = object(value);
  if (!text(pending.reviewId) || !text(pending.draftId)) throw Error("invalid_figure_projection");
  return { reviewId: pending.reviewId, draftId: pending.draftId };
}

function decodeSummary(value: unknown): FigureSummaryDto {
  const v = object(value);
  if (!text(v.figureId) || !/^rfig_[a-f0-9]{32}$/.test(v.figureId) || !text(v.title) || !text(v.sourceId) || !text(v.draftId) || !safeInteger(v.version) || !Array.isArray(v.draftIds) || v.draftIds.some((id) => !text(id)) ||
      typeof v.available !== "boolean" || !(v.reason === null || text(v.reason))) throw Error("invalid_figure_projection");
  const adoption = decodeAdoption(v.adoption), pendingReview = decodePending(v.pendingReview);
  const sourceState = decodeSourceState(v.sourceState);
  const unavailablePlaceholder = !v.available && !v.sourceId && !v.draftId && v.version === 0 && v.updatedAt === "" && v.draftIds.length === 0;
  if ((!unavailablePlaceholder && (!text(v.updatedAt) || !Number.isFinite(Date.parse(v.updatedAt)) || !v.sourceId || !v.draftId || v.version < 1)) ||
      (v.available && (!v.sourceId || !v.draftId || v.version < 1 || sourceState.status === "unavailable")) ||
      (!v.available && !v.reason) || sourceState.sourceId !== v.sourceId) throw Error("invalid_figure_projection");
  return { ...v, adoption, pendingReview, sourceState } as unknown as FigureSummaryDto;
}

function decodeAdoptedVersion(value: unknown): FigureAdoptedVersionDto {
  const v = object(value);
  if (!text(v.figureId) || !text(v.draftId) || !text(v.artifactId) || !text(v.revisionId) || !text(v.currentRevisionId) || typeof v.isCurrent !== "boolean" ||
      !text(v.title) || !text(v.caption) || !text(v.altText) || !text(v.svgDigest) || !(v.svgDigest === "" || digest(v.svgDigest)) || !safeInteger(v.svgBytes) ||
      !text(v.pngDigest) || !(v.pngDigest === "" || digest(v.pngDigest)) || !safeInteger(v.pngBytes) || !safeInteger(v.pngWidth) || !safeInteger(v.pngHeight) ||
      typeof v.available !== "boolean" || !["current", "newer_available", "unavailable"].includes(String(v.status)) || !(v.reason === null || text(v.reason)) ||
      (v.available && (!digest(v.svgDigest) || !safeInteger(v.svgBytes, 1) || !digest(v.pngDigest) || !safeInteger(v.pngBytes, 1) || !safeInteger(v.pngWidth, 1) || !safeInteger(v.pngHeight, 1) || v.status === "unavailable")) ||
      (!v.available && (!v.reason || v.status !== "unavailable"))) throw Error("invalid_figure_projection");
  return v as unknown as FigureAdoptedVersionDto;
}

export function decodeFigureList(value: unknown): FigureListDto {
  decodeLocalJson(value);
  const v = object(value);
  if (!Array.isArray(v.figures) || !Array.isArray(v.adopted)) throw Error("invalid_figure_projection");
  const figures = v.figures.map(decodeSummary), adopted = v.adopted.map(decodeAdoptedVersion);
  if (new Set(figures.map((figure) => figure.figureId)).size !== figures.length || new Set(adopted.map((figure) => `${figure.artifactId}\u001f${figure.revisionId}`)).size !== adopted.length) throw Error("invalid_figure_projection");
  return { figures, adopted };
}

export function decodeFigureSaveResult(value: unknown): FigureSaveResultDto {
  decodeLocalJson(value);
  const v = object(value), figure = decodeFigureReadResult(v), candidate = object(v.candidate);
  return { ...figure, candidate };
}

export function decodeFigurePrepareResult(value: unknown): FigurePrepareResultDto {
  decodeLocalJson(value);
  const projection = decodeFigureReadResult(value), v = object(value);
  return { ...projection, review: decodeReview(v.review) };
}
