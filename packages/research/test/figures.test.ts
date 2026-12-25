import { describe, expect, it } from "vitest";
import {
  buildFigurePlotData,
  buildComparisonFigurePlotData,
  createComparisonFigureSpec,
  createFigureSpec,
  figureResultsSources,
  figureBindings,
  kernelHash,
  parseFigurePlotData,
  parseResultsSourceProjection,
  renderFigureSvg,
  resultsSourceId,
  type FigureSettings,
} from "../src/index.js";

const sha = (letter: string) => letter.repeat(64);
const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "2.0.0",
  variables: { subject: "id", group: "arm", value: "score" },
  missing: "exclude_value_keep_record",
  duplicates: "keep_all",
  seed: 0,
  preparation: {
    version: "1.0.0",
    numericConversion: "strict_decimal",
    missingMarkers: {},
    dictionary: { valueMeaning: "score", unit: null, observationUnit: "participant", sampleUnit: "participant" },
  },
};
const ref = {
  schemaVersion: "1.0.0",
  sourceKind: "analysis-job",
  projectId: "rprj_00000000000000000000000000000001",
  runId: "run_00000000000000000000000000000001",
  jobAttemptId: "attempt_00000000000000000000000000000001",
  ownerTaskId: "task",
  ownerAgentId: "coordinator",
  goalRevision: 1,
  grantRevision: 1,
  executionIdentity: sha("a"),
  manifestDigest: sha("b"),
  inputSnapshotDigest: sha("c"),
  methodDigest: kernelHash(method),
  input: {
    artifactId: "rart_00000000000000000000000000000001",
    revisionId: "rrev_00000000000000000000000000000001",
    digest: sha("e"),
    originalDigest: sha("f"),
    parser: "sestina-json/1",
  },
  output: { candidateId: "mat_00000000000000000000000000000001", name: "statistics.json", digest: sha("1"), bytes: 128 },
};
const projection = parseResultsSourceProjection({
  sourceId: resultsSourceId(ref),
  ref,
  status: "completed",
  method,
  dataDictionary: { score: "score" },
  statistics: {
    schemaVersion: "1.0.0",
    methodVersion: "2.0.0",
    inputRows: 4,
    uniqueRows: 4,
    duplicateRows: 0,
    missingValueRows: 1,
    nonmissingRows: 3,
    sum: 0,
    mean: 0,
    minimum: -4,
    maximum: 4,
    median: 0,
    sampleStandardDeviation: 4,
    undefinedMetrics: {},
    groups: [
      { group: "A", uniqueRows: 2, nonmissingRows: 2, missingValueRows: 0, sum: 0, mean: 0, minimum: -4, maximum: 4, median: 0, sampleStandardDeviation: 5.656854249492381, undefinedMetrics: {} },
      { group: "B", uniqueRows: 1, nonmissingRows: 1, missingValueRows: 0, sum: 0, mean: 0, minimum: 0, maximum: 0, median: 0, sampleStandardDeviation: null, undefinedMetrics: { sampleStandardDeviation: "requires_at_least_two_values" } },
      { group: null, uniqueRows: 1, nonmissingRows: 0, missingValueRows: 1, sum: 0, mean: null, minimum: null, maximum: null, median: null, sampleStandardDeviation: null, undefinedMetrics: { minimum: "no_valid_values", maximum: "no_valid_values", median: "no_valid_values", sampleStandardDeviation: "no_valid_values" } },
    ],
    processedRows: 4,
    unprocessedRows: 0,
  },
  preparationCommitment: { version: "1.0.0", confirmationDigest: sha("2"), sourceDigest: sha("e"), snapshotDigest: sha("3") },
  coverage: { inputRows: 4, processedRows: 4, unprocessedRows: 0 },
  notes: [],
});

const settings = (overrides: Partial<FigureSettings> = {}): FigureSettings => ({
  sourceId: projection.sourceId,
  metric: "mean",
  groups: [
    { identity: { kind: "value", value: "A" }, label: "A" },
    { identity: { kind: "value", value: "B" }, label: "B" },
    { identity: { kind: "missing" }, label: "A" },
  ],
  showSampleStandardDeviation: true,
  precision: 3,
  title: "Mean score by group",
  caption: "Descriptive values only.",
  altText: "Three group means.",
  authorExplanation: "The observed sample is small.",
  ...overrides,
});

describe("two-source grouped mean figures", () => {
  it("keeps the two exact source roles, disjoint groups, missing values, and equal points distinct", () => {
    const nextRef = { ...ref, runId: "run_00000000000000000000000000000002", jobAttemptId: "attempt_00000000000000000000000000000002", output: { ...ref.output, candidateId: "mat_00000000000000000000000000000002" } };
    const next = parseResultsSourceProjection({ ...projection, sourceId: resultsSourceId(nextRef), ref: nextRef,
      statistics: { ...projection.statistics, groups: projection.statistics.groups.map(group => group.group === "B" ? { ...group, group: "C" } : group) } });
    const options = { kind: "group-mean-comparison", oldSourceId: projection.sourceId, newSourceId: next.sourceId, oldLabel: "Before", newLabel: "After",
      groups: [{ identity: { kind: "overall" }, label: "Overall" }, { identity: { kind: "value", value: "A" }, label: "A" }, { identity: { kind: "value", value: "B" }, label: "B" }, { identity: { kind: "value", value: "C" }, label: "C" }, { identity: { kind: "missing" }, label: "Missing group" }],
      precision: 2, title: "Group means", caption: "", altText: "Group means before and after", authorExplanation: "" };
    const rows = [
      { kind: "overall", group: null, before: { effectiveRows: 3, mean: 0, reason: null }, after: { effectiveRows: 3, mean: 0, reason: null } },
      { kind: "group", group: "A", before: { effectiveRows: 2, mean: 0, reason: null }, after: { effectiveRows: 2, mean: 0, reason: null } },
      { kind: "group", group: "B", before: { effectiveRows: 1, mean: 0, reason: null }, after: { effectiveRows: 0, mean: null, reason: "group_absent" } },
      { kind: "group", group: "C", before: { effectiveRows: 0, mean: null, reason: "group_absent" }, after: { effectiveRows: 1, mean: 0, reason: null } },
      { kind: "missing", group: null, before: { effectiveRows: 0, mean: null, reason: "no_valid_values" }, after: { effectiveRows: 0, mean: null, reason: "no_valid_values" } },
    ];
    const spec = createComparisonFigureSpec({ old: projection, new: next }, options, rows);
    const plot = buildComparisonFigurePlotData(spec);
    expect(figureResultsSources(spec).map(source => [source.role, source.ref.runId])).toEqual([["old", ref.runId], ["new", nextRef.runId]]);
    expect(plot.rows[1]?.old.rawValue).toBe(0);
    expect(plot.rows[1]?.new.rawValue).toBe(0);
    expect(plot.rows[1]?.old.y).not.toBe(plot.rows[1]?.new.y);
    expect(plot.rows[2]?.new.reason).toBe("group_absent");
    expect(plot.rows[4]?.old.reason).toBe("no_valid_values");
    expect(figureBindings(plot).map(binding => binding.sourceId)).toContain(next.sourceId);
    expect(parseFigurePlotData(plot, spec)).toEqual(plot);
    expect(renderFigureSvg(plot)).toContain("Before");
    expect(renderFigureSvg(plot)).toContain("未出现");
    expect(renderFigureSvg(plot)).toContain("无有效值");
    expect(() => createComparisonFigureSpec({ old: projection, new: next }, options, rows.map((row, i) => i ? row : { ...row, before: { ...row.before, mean: 9 } }))).toThrow();
  });
});

describe("descriptive summary point figures", () => {
  it("keeps missing groups distinct from same-named display labels and preserves undefined values", () => {
    const plot = buildFigurePlotData(projection, settings());
    expect(plot.points).toHaveLength(3);
    expect(plot.points.map((point) => point.identity.kind)).toEqual(["value", "value", "missing"]);
    expect(plot.points.map((point) => point.label)).toEqual(["A", "B", "A"]);
    expect(plot.points[1]?.rawValue).toBe(0);
    expect(plot.points[1]?.sampleStandardDeviation).toBeNull();
    expect(plot.points[1]?.standardDeviationReason).toBe("requires_at_least_two_values");
    expect(plot.points[2]?.rawValue).toBeNull();
    expect(plot.points[2]?.effectiveN).toBe(0);
    expect(plot.points[2]?.undefinedReason).toBe("no_valid_values");
    expect(plot.points[2]?.x).toBeNull();
    expect(plot.points[0]?.lowerRangeX).toBeGreaterThanOrEqual(plot.layout.plotLeft);
    expect(plot.points[0]?.upperRangeX).toBeLessThanOrEqual(plot.layout.plotLeft + plot.layout.plotWidth);
    expect(plot.layout.plotLeft + plot.layout.plotWidth).toBeLessThan(plot.layout.valueX);
    expect(plot.layout.valueX).toBeLessThan(plot.layout.countX);
    expect(plot.layout.countX).toBeLessThan(plot.layout.statusX);
  });

  it("revalidates each frozen point and binding against its verified source projection", () => {
    const plot = buildFigurePlotData(projection, settings());
    const altered = {
      ...plot,
      points: plot.points.map((point, index) => index ? point : {
        ...point,
        rawValue: 900,
        binding: { ...point.binding, rawValue: 900 },
      }),
    };
    expect(() => parseFigurePlotData(altered, createFigureSpec(projection, settings()))).toThrow();
  });

  it("uses one deterministic SVG layout, escapes text, and describes SD as sample spread", () => {
    const plot = buildFigurePlotData(projection, settings({ title: `<x & "y">` }));
    const first = renderFigureSvg(plot);
    expect(renderFigureSvg(plot)).toBe(first);
    expect(first).toContain("&lt;x &amp; &quot;y&quot;&gt;");
    expect(first).not.toMatch(/<script|foreignObject|(?:href|src)\s*=|https?:\/\/(?!www\.w3\.org\/2000\/svg)/i);
    expect(first).toMatch(/sample standard deviation/i);
    expect(first).toContain("not standard error");
    expect(first).toContain("width=\"1440\"");
  });

  it("renders a single overall point for an ungrouped source with negative or constant values", () => {
    const ungroupedMethod = { ...method, variables: { subject: "id", group: null, value: "score" } };
    const ungroupedRef = { ...ref, methodDigest: kernelHash(ungroupedMethod), output: { ...ref.output, digest: sha("4") } };
    const ungrouped = parseResultsSourceProjection({
      ...projection,
      ref: ungroupedRef,
      method: ungroupedMethod,
      sourceId: resultsSourceId(ungroupedRef),
      statistics: {
        ...projection.statistics,
        inputRows: 2, uniqueRows: 2, nonmissingRows: 2, missingValueRows: 0, sum: -8, mean: -4,
        minimum: -4, maximum: -4, median: -4, sampleStandardDeviation: 0,
        groups: [], processedRows: 2,
      },
      coverage: { inputRows: 2, processedRows: 2, unprocessedRows: 0 },
    });
    const plot = buildFigurePlotData(ungrouped, settings({
      sourceId: ungrouped.sourceId,
      metric: "median",
      groups: [{ identity: { kind: "overall" }, label: "Overall" }],
      showSampleStandardDeviation: false,
    }));
    expect(plot.points).toHaveLength(1);
    expect(plot.points[0]?.rawValue).toBe(-4);
    expect(plot.points[0]?.x).not.toBeNull();
    expect(plot.axis.scale).toBe("linear");
    expect(plot.axis.minimum).toBeLessThan(-4);
    expect(plot.axis.maximum).toBeGreaterThan(-4);
  });

  it("keeps an all-missing point visible without inventing a zero or numeric axis", () => {
    const plot = buildFigurePlotData(projection, settings({
      groups: [{ identity: { kind: "missing" }, label: "Missing group" }],
      showSampleStandardDeviation: false,
    }));
    expect(plot.status).toBe("no_valid_values");
    expect(plot.points).toHaveLength(1);
    expect(plot.points[0]?.rawValue).toBeNull();
    expect(plot.axis.minimum).toBeNull();
    expect(plot.axis.maximum).toBeNull();
  });

  it("rejects metrics missing from v1 and refuses overlarge or overlong categories instead of dropping text", () => {
    const methodV1 = {
      schemaVersion: "1.0.0",
      id: "descriptive-statistics",
      version: "1.0.0",
      variables: { subject: "id", group: "arm", value: "score" },
      missing: "exclude_value_keep_record",
      duplicates: "keep_all",
      seed: 0,
    };
    const refV1 = { ...ref, methodDigest: kernelHash(methodV1) };
    const v1 = parseResultsSourceProjection({
      ...projection,
      method: methodV1,
      ref: refV1,
      sourceId: resultsSourceId(refV1),
      preparationCommitment: undefined,
      statistics: {
        schemaVersion: "1.0.0", methodVersion: "1.0.0", inputRows: 4, uniqueRows: 4, duplicateRows: 0,
        missingValueRows: 1, nonmissingRows: 3, sum: 0, mean: 0,
        groups: [{ group: "A", uniqueRows: 4, nonmissingRows: 3, missingValueRows: 1, sum: 0, mean: 0 }],
        processedRows: 4, unprocessedRows: 0,
      },
      coverage: { inputRows: 4, processedRows: 4, unprocessedRows: 0 },
    });
    expect(() => buildFigurePlotData(v1, settings({ metric: "median", groups: [{ identity: { kind: "value", value: "A" }, label: "A" }], showSampleStandardDeviation: false }))).toThrow();
    expect(() => buildFigurePlotData(projection, settings({ groups: Array.from({ length: 49 }, (_, index) => ({ identity: { kind: "value" as const, value: `G${index}` }, label: `G${index}` })), showSampleStandardDeviation: false }))).toThrow();
    expect(() => buildFigurePlotData(projection, settings({ groups: [{ identity: { kind: "value", value: "A" }, label: "界".repeat(201) }], showSampleStandardDeviation: false }))).toThrow();
  });
});
