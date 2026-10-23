import { describe, expect, it } from "vitest";
import { decodeFigureList, decodeFigurePreviewResult, figureRenderVersionV1, figureRenderVersionV2, type FigurePreviewResultDto } from "../client/src/api/figure-dto.js";

const projectionDigest = "a".repeat(64);
const ref = {
  sourceKind: "analysis-job",
  runId: "run-1",
  jobAttemptId: "attempt-1",
  executionIdentity: "exec-1",
  output: { candidateId: "candidate-1", name: "statistics.json", digest: "b".repeat(64), bytes: 100 },
};
const groups = [
  { identity: { kind: "value", value: "(missing)" }, label: "(missing)" },
  { identity: { kind: "missing" }, label: "Missing group" },
] as const;
const binding = (id: string, group: string | null, value: number | null, groupKind?: "missing") => ({
  id, sourceId: "source-1", fieldPath: "statistics.groups", metric: "mean", group,
  ...(groupKind ? { groupKind } : {}), rawValue: value, displayValue: value === null ? null : String(value),
  displayRule: "decimal-2", denominator: null, sampleDefinition: "retained valid values", variable: "value",
  meaning: null, unit: null, methodConditions: { methodId: "descriptive-statistics", methodVersion: "2.0.0", missing: "exclude_value_keep_record", duplicates: "keep_all" },
});
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title id="figure-title">condition=A; onload= is plain label text</title><circle cx="5" cy="5" r="2"/><style>text{font-family:\'Segoe UI\',\'Microsoft YaHei\',\'Noto Sans CJK SC\',\'Noto Sans CJK TC\',Arial,sans-serif}</style></svg>';
const sourceProjection = {
  sourceId: "source-1",
  ref,
  status: "completed",
  method: {
    schemaVersion: "1.0.0", id: "descriptive-statistics", version: "1.0.0", missing: "exclude_value_keep_record",
    duplicates: "subject_group_value_keep_first", seed: 1,
    variables: { subject: "person", group: "arm", value: "score" },
  },
  dataDictionary: {},
  statistics: { schemaVersion: "1.0.0", methodVersion: "1.0.0", groups: [{ group: "(missing)" }, { group: null }] },
  coverage: { processedRows: 4, inputRows: 4, unprocessedRows: 0 },
  notes: [],
};

function figure(overrides: Partial<FigurePreviewResultDto> = {}): FigurePreviewResultDto {
  const settings = {
    sourceId: "source-1", metric: "mean" as const, groups: [...groups], showSampleStandardDeviation: false,
    precision: 2, title: "Summary", caption: "", altText: "Point plot", authorExplanation: "",
  };
  return {
    status: "ready",
    previewHash: "c".repeat(64),
    spec: {
      ...settings, schemaVersion: "1.0.0", kind: "descriptive-summary-point",
      source: { sourceId: "source-1", ref, projection: sourceProjection, projectionDigest },
      copyAuthorship: { caption: "user", authorExplanation: "user", verification: "not_assessed" },
    },
    plotData: {
      schemaVersion: "1.0.0", kind: "descriptive-summary-point", metric: "mean", sourceId: "source-1", sourceRef: ref,
      projectionDigest, methodVersion: "1.0.0", status: "ready", title: "Summary", caption: "", altText: "Point plot", showSampleStandardDeviation: false, precision: 2,
      coverage: { processedRows: 4, inputRows: 4, unprocessedRows: 0 },
      axis: { scale: "linear", minimum: 0, maximum: 4, ticks: [0, 2, 4] },
      points: [
        { id: "point-value", identity: groups[0].identity, label: groups[0].label, binding: binding("binding-value", "(missing)", 2), rawValue: 2, valueDisplay: "2.00", effectiveN: 2, unit: null, sampleDefinition: "retained valid values", undefinedReason: null, sampleStandardDeviation: null, standardDeviationReason: null, standardDeviationBinding: null, x: 1, lowerRangeX: null, upperRangeX: null, y: 2 },
        { id: "point-missing", identity: groups[1].identity, label: groups[1].label, binding: binding("binding-missing", null, null, "missing"), rawValue: null, valueDisplay: null, effectiveN: 0, unit: null, sampleDefinition: "retained valid values", undefinedReason: "no_valid_values", sampleStandardDeviation: null, standardDeviationReason: "no_valid_values", standardDeviationBinding: null, x: null, lowerRangeX: null, upperRangeX: null, y: 3 },
      ],
      layout: { width: 640, height: 400 }, plotDataDigest: "d".repeat(64),
    },
    assets: {
      renderVersion: figureRenderVersionV1,
      svg: { mediaType: "image/svg+xml", encoding: "utf-8", text: svg, bytes: new TextEncoder().encode(svg).byteLength, digest: "e".repeat(64) },
      png: { mediaType: "image/png", encoding: "base64", data: "iVBORw0KGgo=", bytes: 8, width: 640, height: 400, digest: "f".repeat(64) },
    },
    issues: [],
    ...overrides,
  };
}

function figureV2(): FigurePreviewResultDto {
  const previous = figure();
  if (!previous.assets) throw Error("fixture_assets_missing");
  const svgText = previous.assets.svg.text.replace(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox',
    '<svg xmlns="http://www.w3.org/2000/svg" font-family="Microsoft YaHei" viewBox',
  );
  return {
    ...previous,
    assets: {
      renderVersion: figureRenderVersionV2,
      fontFamily: "Microsoft YaHei",
      svg: { ...previous.assets.svg, text: svgText, bytes: new TextEncoder().encode(svgText).byteLength },
      png: previous.assets.png,
    },
  };
}

describe("figure preview decoder", () => {
  it("preserves all selected identities, including a literal missing-like value and the missing bucket", () => {
    const decoded = decodeFigurePreviewResult(figure());
    expect(decoded.plotData?.points.map((point) => point.identity)).toEqual([
      { kind: "value", value: "(missing)" },
      { kind: "missing" },
    ]);
    expect(decoded.assets?.png.bytes).toBe(8);
  });

  it("rejects a projection that silently omits a selected group", () => {
    const value = figure();
    value.plotData?.points.pop();
    expect(() => decodeFigurePreviewResult(value)).toThrow("invalid_figure_projection");
  });

  it("rejects active or externally linked SVG content before preview", () => {
    const value = figure();
    if (!value.assets) throw Error("fixture_assets_missing");
    value.assets.svg.text = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    value.assets.svg.bytes = new TextEncoder().encode(value.assets.svg.text).byteLength;
    expect(() => decodeFigurePreviewResult(value)).toThrow("invalid_figure_projection");
  });

  it("checks SVG attributes without treating visible label text as markup", () => {
    expect(decodeFigurePreviewResult(figure()).assets?.svg.text).toContain("condition=A; onload=");
    const value = figure();
    if (!value.assets) throw Error("fixture_assets_missing");
    value.assets.svg.text = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text x="1" y="1" onload="alert(1)">safe-looking label</text></svg>';
    value.assets.svg.bytes = new TextEncoder().encode(value.assets.svg.text).byteLength;
    expect(() => decodeFigurePreviewResult(value)).toThrow("invalid_figure_projection");
  });

  it("keeps historical v1 assets readable and validates the frozen v2 CJK font", () => {
    const historical = decodeFigurePreviewResult(figure());
    expect(historical.assets?.renderVersion).toBe(figureRenderVersionV1);
    expect(historical.assets && "fontFamily" in historical.assets).toBe(false);

    const current = decodeFigurePreviewResult(figureV2());
    expect(current.assets).toMatchObject({ renderVersion: figureRenderVersionV2, fontFamily: "Microsoft YaHei" });

    const mismatched = figureV2() as unknown as { assets: Record<string, unknown> };
    mismatched.assets.fontFamily = "Noto Sans SC";
    expect(() => decodeFigurePreviewResult(mismatched)).toThrow("invalid_figure_projection");

    const disallowed = figureV2() as unknown as { assets: Record<string, unknown> };
    disallowed.assets.fontFamily = "Verdana";
    expect(() => decodeFigurePreviewResult(disallowed)).toThrow("invalid_figure_projection");
  });

  it("decodes the actual figure list shape and requires unavailable draft status to remain explicit", () => {
    const sourceState = { sourceId: "source-1", status: "unavailable", newerSourceIds: [], reason: "source_forgotten" };
    const summary = {
      figureId: "rfig_0123456789abcdef0123456789abcdef", title: "Unavailable figure", sourceId: "source-1",
      draftId: "fd_0123456789abcdef0123456789abcdef", version: 1, draftIds: ["fd_0123456789abcdef0123456789abcdef"],
      adoption: null, pendingReview: null, available: false, reason: "source_forgotten", sourceState, updatedAt: "2026-10-23T00:00:00.000Z",
    };
    const decoded = decodeFigureList({ figures: [summary], adopted: [] });
    expect(decoded.figures[0]).toMatchObject({ available: false, reason: "source_forgotten", sourceState });
    const malformed = { ...summary } as Record<string, unknown>;
    delete malformed.available;
    expect(() => decodeFigureList({ figures: [malformed], adopted: [] })).toThrow("invalid_figure_projection");
  });
});
