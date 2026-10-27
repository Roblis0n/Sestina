import { describe, expect, it } from "vitest";
import { decodeAnalysisMethod, analysisDictionaryForSave } from "../client/src/api/workflow-dto.js";
import { defaultFigureSettings, figureSettingsForSource, figureEmptyMessage } from "../client/src/components/product/figure-ui-model.js";
import type { ResultsSourceDto } from "../client/src/api/results-dto.js";
import { decodeResultsSources, resultsBindingRowKey, type ResultsBindingDto } from "../client/src/api/results-dto.js";
import { decodeFigurePreviewResult, decodeFigureSettings, figureRenderVersionV1 } from "../client/src/api/figure-dto.js";
import { decodeFigureUpdate } from "../client/src/api/manuscript-dto.js";

const method = {
  schemaVersion: "1.0.0", id: "welch-two-sample", version: "1.0.0",
  variables: { subject: null, group: "arm", value: "score" },
  missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
  preparation: {
    version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: {},
    dictionary: { valueMeaning: "Score", unit: "points", observationUnit: "person", sampleUnit: "person" },
  },
  comparison: { referenceGroup: "control", comparisonGroup: "treatment" },
  independence: { design: "independent", rationale: "Each person is observed once." },
  algorithm: "sestina-welch/1.0.0",
} as const;
const digest = "a".repeat(64);
const source = {
  sourceId: "source", status: "completed", method,
  ref: { sourceKind: "analysis-job", runId: "run", jobAttemptId: "attempt", executionIdentity: digest, input: { digest }, output: { candidateId: "candidate", name: "statistics.json", digest, bytes: 100 } },
  preparationCommitment: { version: "1.0.0", confirmationDigest: digest, sourceDigest: digest, snapshotDigest: digest },
  dataDictionary: {}, notes: [], coverage: { inputRows: 8, processedRows: 8, unprocessedRows: 0 },
  statistics: {
    schemaVersion: "1.0.0", methodVersion: "1.0.0",
    groups: [
      { group: "control", nonmissingRows: 3, mean: 2, sampleStandardDeviation: 1 },
      { group: "treatment", nonmissingRows: 4, mean: 3.5, sampleStandardDeviation: 2.3 },
    ],
    welch: { schemaVersion: "1.0.0", algorithm: "sestina-welch/1.0.0", referenceGroup: "control", comparisonGroup: "treatment", status: "estimable", reason: null, estimate: 1.5, standardError: 1.2, degreesOfFreedom: 4.3, t: 1.25, pTwoSided: 0.27, ci95: { lower: -1.7, upper: 4.7 }, sampleFlow: { inputRows: 8, selectedRows: 7, unselectedRows: 1, missingValueRows: 0, referenceValidRows: 3, comparisonValidRows: 4, unitCheck: "not_provided" } },
  },
};

describe("Welch interface contracts", () => {
  it("decodes the distinct method and rejects reversed identity masquerading as v1 descriptive", () => {
    expect(decodeAnalysisMethod(method)).toEqual(method);
    expect(() => decodeAnalysisMethod({ ...method, comparison: { referenceGroup: "control", comparisonGroup: "control" } })).toThrow();
    expect(() => decodeAnalysisMethod({ ...method, independence: { design: "paired", rationale: "paired" } })).toThrow();
    expect(() => decodeAnalysisMethod({ ...method, algorithm: "other/1.0.0" })).toThrow();
    expect(() => decodeAnalysisMethod({ ...method, preparation: { ...method.preparation, dictionary: { ...method.preparation.dictionary, unit: "" } } })).toThrow();
  });
  it("requires and freezes the researcher description of the grouping variable", () => {
    expect(() => analysisDictionaryForSave(method, " ", {})).toThrow("group_meaning_required");
    expect(() => analysisDictionaryForSave(method, "组".repeat(683), {})).toThrow("group_meaning_too_long");
    expect(analysisDictionaryForSave(method, "Allocated arm of this synthetic sample", { score: "Recorded score" })).toEqual({ arm: "Allocated arm of this synthetic sample", score: "Recorded score" });
  });
  it("requires method, order, preparation and finite Welch fields to match", () => {
    expect(decodeResultsSources({ sources: [source] }).sources[0]?.statistics.welch?.estimate).toBe(1.5);
    expect(() => decodeResultsSources({ sources: [{ ...source, preparationCommitment: undefined }] })).toThrow();
    const changed = structuredClone(source);
    changed.statistics.welch.comparisonGroup = "control";
    expect(() => decodeResultsSources({ sources: [changed] })).toThrow();
    const underflow = structuredClone(source);
    underflow.statistics.welch.pTwoSided = 0;
    expect(() => decodeResultsSources({ sources: [underflow] })).toThrow();
  });
  it("keeps an interrupted unsaved local draft recoverable and reports unavailable entries separately", () => {
    const value = decodeResultsSources({ sources: [source], localDrafts: [{ runId: "run", candidateId: "candidate", draftId: null, sourceId: "source", writingGoal: "Observations", version: 1 }], unavailableLocalDrafts: [{ runId: "older", candidateId: null, reason: "source_unavailable" }] });
    expect(value.localDrafts?.[0]?.draftId).toBeNull();
    expect(value.unavailableLocalDrafts?.[0]?.reason).toBe("source_unavailable");
    expect(() => decodeResultsSources({ sources: [source], unavailableLocalDrafts: [{ runId: "older", candidateId: null, reason: "" }] })).toThrow();
  });
  it("accepts only the source-bound ordered contrast and exact confidence interval in a figure", () => {
    const contrast = { referenceGroup: "control", comparisonGroup: "treatment" };
    const binding = (metric: string, rawValue: number) => ({ id: metric, sourceId: "source", metric, group: null, contrast, rawValue, displayValue: String(rawValue), fieldPath: `welch.${metric}`, sampleDefinition: "Two samples" });
    const settings = { sourceId: "source", metric: "meanDifference", groups: [{ identity: { kind: "overall" }, label: "treatment − control" }], showSampleStandardDeviation: false, precision: 2, title: "Difference", caption: "", altText: "Difference with interval", authorExplanation: "" };
    const spec = { ...settings, schemaVersion: "1.0.0", kind: "welch-mean-difference-ci", source: { sourceId: "source", ref: source.ref, projection: source, projectionDigest: digest }, copyAuthorship: { caption: "user", authorExplanation: "user", verification: "not_assessed" } };
    const point = { id: "point", identity: { kind: "overall" }, label: "treatment − control", binding: binding("meanDifference", 1.5), rawValue: 1.5, valueDisplay: "1.5", effectiveN: 7, unit: "points", sampleDefinition: "Two samples", undefinedReason: null, sampleStandardDeviation: null, standardDeviationReason: null, standardDeviationBinding: null, x: 100, lowerRangeX: 50, upperRangeX: 150, y: 100, contrastInterval: { lower: -1.7, upper: 4.7, confidenceLevel: 0.95, lowerBinding: binding("ci95Lower", -1.7), upperBinding: binding("ci95Upper", 4.7) } };
    const plotData = { schemaVersion: "1.0.0", kind: "welch-mean-difference-ci", metric: "meanDifference", sourceId: "source", sourceRef: source.ref, projectionDigest: digest, methodVersion: "1.0.0", coverage: source.coverage, status: "ready", title: settings.title, caption: settings.caption, altText: settings.altText, showSampleStandardDeviation: false, precision: 2, axis: { scale: "linear", minimum: -2, maximum: 5, ticks: [-2, 0, 5] }, points: [point], layout: { width: 1440 }, plotDataDigest: digest };
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><title id="figure-title">X</title><line x1="1" y1="1" x2="1" y2="2" stroke="#6a7380" stroke-width="2" stroke-dasharray="6 4"><title>Zero reference</title></line></svg>';
    const assets = { renderVersion: figureRenderVersionV1, svg: { mediaType: "image/svg+xml", encoding: "utf-8", text: svg, bytes: new TextEncoder().encode(svg).length, digest }, png: { mediaType: "image/png", encoding: "base64", data: "AA==", bytes: 1, width: 1, height: 1, digest } };
    const preview = { status: "ready", previewHash: digest, issues: [], spec, plotData, assets };
    expect(decodeFigurePreviewResult(preview).plotData?.points[0]?.contrastInterval?.lower).toBe(-1.7);
    const reversed = structuredClone(preview);
    const reversedPoint = reversed.plotData.points[0];
    if (!reversedPoint) throw Error("missing_point");
    reversedPoint.contrastInterval.lowerBinding.contrast.referenceGroup = "treatment";
    expect(() => decodeFigurePreviewResult(reversed)).toThrow();
    const wrongInterval = structuredClone(preview);
    const changedPoint = wrongInterval.plotData.points[0];
    if (!changedPoint) throw Error("missing_point");
    changedPoint.contrastInterval.upper = 4.8;
    expect(() => decodeFigurePreviewResult(wrongInterval)).toThrow();
    const unsafe = structuredClone(preview);
    unsafe.assets.svg.text = unsafe.assets.svg.text.replace('stroke-dasharray="6 4"', 'stroke-dasharray="url(https://example.invalid/x)"');
    unsafe.assets.svg.bytes = new TextEncoder().encode(unsafe.assets.svg.text).length;
    expect(() => decodeFigurePreviewResult(unsafe)).toThrow();
    const wrongWidth = structuredClone(preview); wrongWidth.plotData.layout.width = 960;
    expect(() => decodeFigurePreviewResult(wrongWidth)).toThrow();
  });

  it("initializes a contrast confidence-interval figure with the frozen direction", () => {
    const source = { sourceId: "source", method, statistics: { groups: [] } } as unknown as ResultsSourceDto;
    expect(defaultFigureSettings(source, false)).toMatchObject({
      metric: "meanDifference", showSampleStandardDeviation: false,
      groups: [{ identity: { kind: "overall" }, label: "treatment − control" }],
      layoutVersion: "welch-publication/1",
    });
    const settings = defaultFigureSettings(source, false);
    expect(decodeFigureSettings(settings).layoutVersion).toBe("welch-publication/1");
    expect(() => decodeFigureSettings({ ...settings, metric: "mean", layoutVersion: "welch-publication/1" })).toThrow();
    const { layoutVersion: _version, ...legacy } = settings;
    void _version;
    expect(Object.hasOwn(decodeFigureSettings(legacy), "layoutVersion")).toBe(false);
    expect(Object.hasOwn(figureSettingsForSource(legacy, source, false), "layoutVersion")).toBe(false);
    expect(figureSettingsForSource(settings, source, false).layoutVersion).toBe("welch-publication/1");
  });
  it("keeps an ordered contrast in a separate result row from an overall statistic", () => {
    const overall = { group: null } as ResultsBindingDto;
    const contrast = { group: null, contrast: { referenceGroup: "control", comparisonGroup: "treatment" } } as ResultsBindingDto;
    const reversed = { group: null, contrast: { referenceGroup: "treatment", comparisonGroup: "control" } } as ResultsBindingDto;
    expect(new Set([overall, contrast, reversed].map(resultsBindingRowKey)).size).toBe(3);
  });
  it("reports an unestimable contrast without claiming the groups had no values", () => {
    expect(figureEmptyMessage("welch-mean-difference-ci", false)).toContain("不可估计");
    expect(figureEmptyMessage("welch-mean-difference-ci", false)).not.toContain("没有可绘制的有效值");
  });
  it("accepts a Welch figure as a manuscript update comparison", () => {
    const value = { figureRef: { artifactId: "artifact", revisionId: "revision" }, title: "Difference", metric: "meanDifference", groups: [{ identity: { kind: "overall" }, label: "treatment − control" }], sourceRef: source.ref, source: { sourceId: source.sourceId, method, preparation: method.preparation, preparationCommitment: source.preparationCommitment, projectionDigest: digest }, values: [{ label: "treatment − control", rawValue: 1.5, valueDisplay: "1.5", effectiveN: 7, unit: "points", undefinedReason: null, confidenceLevel: 0.95, lower: -1.7, upper: 4.7 }], plotDataDigest: digest, specDigest: digest, svgDigest: digest, svgBytes: 100, pngDigest: digest, pngBytes: 100, pngWidth: 1440, pngHeight: 440 };
    expect(decodeFigureUpdate(value)?.metric).toBe("meanDifference");
    const changed = structuredClone(value), changedValue = changed.values[0];
    if (!changedValue) throw Error("missing_figure_value");
    changedValue.confidenceLevel = 0.90;
    expect(() => decodeFigureUpdate(changed)).toThrow();
  });
});
