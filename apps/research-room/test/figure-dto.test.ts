import { describe, expect, it } from "vitest";
import { decodeComparisonFigurePreviewResult, decodeFigureList, decodeFigurePreviewResult, figureRenderVersionV1, figureRenderVersionV2, type ComparisonFigureSpecDto, type FigurePreviewResultDto } from "../client/src/api/figure-dto.js";
import { compareGroupMeanFigureViews, comparisonFigureGroups } from "../client/src/components/product/group-mean-comparison-model.js";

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
  it("compares every plotted row and preserves the author's original and proposed words when the old source changes", () => {
    const overall = { identity: { kind: "overall" as const }, label: "总体" };
    const first = { identity: { kind: "value" as const, value: "甲" }, label: "甲" };
    const third = { identity: { kind: "value" as const, value: "丙" }, label: "丙" };
    const missing = { identity: { kind: "missing" as const }, label: "缺失分组" };
    const groups = [overall, first, third, missing];
    const value = (rawValue: number, effectiveN: number) => ({ rawValue, effectiveN, reason: null });
    const absent = { rawValue: null, effectiveN: 0, reason: "group_absent" as const };
    const spec = { oldSourceId: "run-1", newSourceId: "run-3", groups, title: "均值", caption: "第 1 版为 12", altText: "第 1 版 12", authorExplanation: "" };
    const rows = [
      { ...overall, old: value(34.8, 5), new: value(34.8, 5) },
      { ...first, old: value(12, 2), new: value(40, 2) },
      { ...third, old: absent, new: value(12, 2) },
      { ...missing, old: value(50, 1), new: absent },
    ];
    const proposed = [
      { ...overall, old: value(34.8, 5), new: value(34.8, 5) },
      { ...first, old: value(50, 1), new: value(40, 2) },
      { ...third, old: value(12, 2), new: value(12, 2) },
      { ...missing, old: value(30, 1), new: absent },
    ];
    const changes = compareGroupMeanFigureViews({ spec, plotData: { rows } }, {
      spec: { ...spec, oldSourceId: "run-2", caption: "第 2、3 次运行", altText: "甲组 50 和 40" },
      plotData: { rows: proposed },
    });
    expect(changes.sourceChanges).toEqual(["old"]);
    expect(changes.comparisonRows.map(row => [row.label, row.before?.old, row.before?.new, row.after?.old, row.after?.new]))
      .toEqual(rows.map((row, index) => [row.label, row.old, row.new, proposed[index]?.old, proposed[index]?.new]));
    expect(changes.textComparisons.filter(change => change.field === "caption" || change.field === "altText"))
      .toEqual([{ field: "caption", before: "第 1 版为 12", after: "第 2、3 次运行" },
        { field: "altText", before: "第 1 版 12", after: "甲组 50 和 40" }]);
  });
  it("shows the change to the newer side separately from the figure's two-sided comparison", () => {
    const groups = [
      { identity: { kind: "value" as const, value: "甲" }, label: "甲" },
      { identity: { kind: "missing" as const }, label: "缺失分组" },
    ];
    const spec = { oldSourceId: "run-1", newSourceId: "run-2", groups, title: "均值", caption: "", altText: "图", authorExplanation: "" };
    const rows = [
      { ...groups[0]!, old: { rawValue: 12, effectiveN: 2, reason: null }, new: { rawValue: 50, effectiveN: 1, reason: null } },
      { ...groups[1]!, old: { rawValue: 50, effectiveN: 1, reason: null }, new: { rawValue: 30, effectiveN: 1, reason: null } },
    ];
    const nextRows = [
      { ...rows[0]!, new: { rawValue: 40, effectiveN: 2, reason: null } },
      { ...rows[1]!, new: { rawValue: null, effectiveN: 0, reason: "group_absent" as const } },
    ];
    const changes = compareGroupMeanFigureViews({ spec, plotData: { rows } }, {
      spec: { ...spec, newSourceId: "run-3" }, plotData: { rows: nextRows },
    });
    expect(changes.sourceChanges).toEqual(["new"]);
    expect(changes.valueChanges.map(change => [change.label, change.role, change.before.rawValue, change.after.rawValue]))
      .toEqual([["甲", "new", 50, 40], ["缺失分组", "new", 30, null]]);
    expect(changes.reasonChanges.map(change => [change.label, change.role, change.after.reason]))
      .toEqual([["缺失分组", "new", "group_absent"]]);
  });
  it("distinguishes caption and display changes from changes to matching group values", () => {
    const selected = [
      { identity: { kind: "overall" as const }, label: "总体" },
      { identity: { kind: "value" as const, value: "甲" }, label: "甲" },
      { identity: { kind: "value" as const, value: "乙" }, label: "乙" },
      { identity: { kind: "value" as const, value: "丙" }, label: "丙" },
      { identity: { kind: "missing" as const }, label: "缺失分组" },
    ];
    const spec = { oldSourceId: "old", newSourceId: "new", groups: selected, title: "均值", caption: "各组", altText: "各组均值", authorExplanation: "解释" };
    const rows = selected.map((group, index) => ({ ...group, old: { rawValue: index, effectiveN: 2, reason: null }, new: { rawValue: index + 1, effectiveN: 1, reason: null } }));
    const original = { spec, plotData: { rows } };
    const textOnly = { spec: { ...spec, caption: "所选组" }, plotData: { rows } };
    const textDiff = compareGroupMeanFigureViews(original, textOnly);
    expect(textDiff.textChanges).toEqual([{ field: "caption", before: "各组", after: "所选组" }]);
    expect(textDiff.hiddenGroups).toEqual([]);
    expect(textDiff.valueChanges).toEqual([]);

    const filtered = { spec: { ...textOnly.spec, groups: selected.filter(group => group.label !== "乙") }, plotData: { rows: rows.filter(row => row.label !== "乙") } };
    const filteredDiff = compareGroupMeanFigureViews(original, filtered);
    expect(filteredDiff.hiddenGroups.map(group => group.label)).toEqual(["乙"]);
    expect(filteredDiff.valueChanges).toEqual([]);
    const reordered = { ...filtered, spec: { ...filtered.spec, groups: [...selected.slice(0, 2).reverse(), ...selected.slice(3)] } };
    expect(compareGroupMeanFigureViews(original, reordered).orderChanged).toBe(true);
    const changedRows = filtered.plotData.rows.map(row => row.label === "甲" ? { ...row, new: { ...row.new, rawValue: 50, effectiveN: 1 } } : row);
    const changedDiff = compareGroupMeanFigureViews(original, { ...filtered, plotData: { rows: changedRows } });
    expect(changedDiff.valueChanges.map(change => [change.label, change.role, change.before.rawValue, change.after.rawValue])).toEqual([["甲", "new", 2, 50]]);
    const absent = { ...filtered, plotData: { rows: filtered.plotData.rows.map(row => row.label === "丙" ? { ...row, old: { rawValue: null, effectiveN: 0, reason: "group_absent" as const } } : row) } };
    const noValues = { ...absent, plotData: { rows: absent.plotData.rows.map(row => row.label === "丙" ? { ...row, old: { rawValue: null, effectiveN: 0, reason: "no_valid_values" as const } } : row) } };
    const reasonDiff = compareGroupMeanFigureViews(absent, noValues);
    expect(reasonDiff.valueChanges).toEqual([]);
    expect(reasonDiff.reasonChanges.map(change => [change.label, change.role])).toEqual([["丙", "old"]]);
  });
  it("offers identities from both complete sources after a filtered version is reopened", () => {
    const spec = {
      language: "zh-CN", groups: [{ identity: { kind: "value", value: "甲" }, label: "作者的甲标签" }],
      sources: {
        old: { projection: { statistics: { groups: [{ group: "甲" }, { group: "乙" }, { group: null }] } } },
        new: { projection: { statistics: { groups: [{ group: "甲" }, { group: "丙" }] } } },
      },
    } as unknown as ComparisonFigureSpecDto;
    expect(comparisonFigureGroups(spec).map(group => group.label)).toEqual(["作者的甲标签", "总体", "乙", "缺失分组", "丙"]);
  });
  it("decodes a comparison after the author moves or hides the overall row", () => {
    const inputDigest = "1".repeat(64);
    const makeSide = (id: string) => {
      const sideRef = { ...ref, runId: `run-${id}`, input: { artifactId: `artifact-${id}`, revisionId: `revision-${id}`, digest: inputDigest } };
      const metrics = { minimum: 1, maximum: 1, median: 1, sampleStandardDeviation: 0 };
      const projection = { ...sourceProjection, sourceId: id, ref: sideRef,
        method: { ...sourceProjection.method, version: "2.0.0", missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
          preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: {}, dictionary: { valueMeaning: "score", unit: null, observationUnit: "participant", sampleUnit: "participant" } } },
        statistics: { schemaVersion: "1.0.0", methodVersion: "2.0.0", ...metrics, groups: [{ group: "甲", ...metrics }] },
        preparationCommitment: { version: "1.0.0", sourceDigest: inputDigest, confirmationDigest: "2".repeat(64), snapshotDigest: "3".repeat(64) } };
      return { sourceId: id, ref: sideRef, projection, projectionDigest };
    };
    const spec = { schemaVersion: "1.0.0", kind: "group-mean-comparison", language: "zh-CN", oldSourceId: "old", newSourceId: "new",
      oldLabel: "旧版", newLabel: "新版", groups: [{ identity: { kind: "value", value: "甲" }, label: "甲" }, { identity: { kind: "overall" }, label: "总体" }],
      precision: 2, title: "图", caption: "", altText: "图", authorExplanation: "", sources: { old: makeSide("old"), new: makeSide("new") },
      copyAuthorship: { caption: "user", authorExplanation: "user", verification: "not_assessed" } };
    const preview = { status: "unsupported", previewHash: "4".repeat(64), spec, plotData: null, assets: null, issues: [] };
    expect(decodeComparisonFigurePreviewResult(preview).spec?.groups.map(group => group.label)).toEqual(["甲", "总体"]);
    expect(decodeComparisonFigurePreviewResult({ ...preview, spec: { ...spec, groups: spec.groups.slice(0, 1) } }).spec?.groups.map(group => group.label)).toEqual(["甲"]);
  });
  it("accepts a comparison refusal and keeps the reason visible", () => {
    const value = { status: "unsupported", previewHash: "a".repeat(64), spec: null, plotData: null, assets: null,
      issues: [{ code: "source_changed", message: "The two sources can no longer be compared." }] };
    expect(decodeComparisonFigurePreviewResult(value)).toEqual(value);
    expect(() => decodeComparisonFigurePreviewResult(figure())).toThrow("invalid_figure_projection");
  });
  it("permits square markers with numeric coordinates", () => {
    const value = figureV2(), asset = value.assets!.svg;
    asset.text = asset.text.replace("</svg>", '<rect x="2.5" y="5" width="4" height="4" fill="#a34520"/></svg>');
    asset.bytes = new TextEncoder().encode(asset.text).byteLength;
    expect(decodeFigurePreviewResult(value).assets?.svg.text).toContain('x="2.5" y="5"');
    asset.text = asset.text.replace('x="2.5"', 'x="url(5)"');
    asset.bytes = new TextEncoder().encode(asset.text).byteLength;
    expect(() => decodeFigurePreviewResult(value)).toThrow("invalid_figure_projection");
  });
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
