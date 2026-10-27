import { describe, expect, it } from "vitest";
import {
  buildFigurePlotData, buildResultsBindings, computeAnalysisStatistics, createFigureSpec, kernelHash,
  parseAnalysisDataset, parseAnalysisMethod, parseFigurePlotData, parseManagedMaterial, parseResultsSourceProjection, renderFigureSvg, resultsSourceId, resultsTableMarkdown,
} from "@sestina/research";

// The reference numbers below were computed with scipy 1.18.1 ttest_ind(B, A,
// equal_var=False, alternative='two-sided'). They are not produced by the tested code.
const method = {
  schemaVersion: "1.0.0", id: "welch-two-sample", version: "1.0.0",
  variables: { subject: null, group: "group", value: "score" },
  missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: {},
    dictionary: { valueMeaning: "Score", unit: "points", observationUnit: "person", sampleUnit: "person" } },
  comparison: { referenceGroup: "A", comparisonGroup: "B" },
  independence: { design: "independent", rationale: "Researcher judged samples independent." },
  algorithm: "sestina-welch/1.0.0",
} as const;
const stats = {
  schemaVersion: "1.0.0", methodVersion: "1.0.0", inputRows: 8, processedRows: 8, unprocessedRows: 0,
  uniqueRows: 7, duplicateRows: 0, nonmissingRows: 7, missingValueRows: 0, sum: 26, mean: 26 / 7,
  groups: [
    { group: "A", uniqueRows: 3, nonmissingRows: 3, missingValueRows: 0, sum: 6, mean: 2, sampleStandardDeviation: 1, undefinedMetrics: {} },
    { group: "B", uniqueRows: 4, nonmissingRows: 4, missingValueRows: 0, sum: 20, mean: 5, sampleStandardDeviation: Math.sqrt(20 / 3), undefinedMetrics: {} },
  ],
  welch: { schemaVersion: "1.0.0", algorithm: "sestina-welch/1.0.0", referenceGroup: "A", comparisonGroup: "B", status: "estimable", reason: null,
    estimate: 3, standardError: Math.SQRT2, degreesOfFreedom: 4.0754716981132075, t: 2.121320343559643, pTwoSided: 0.09991286431180087,
    ci95: { lower: -0.8979754510831284, upper: 6.897975451083129 },
    sampleFlow: { inputRows: 8, selectedRows: 7, unselectedRows: 1, missingValueRows: 0, referenceValidRows: 3, comparisonValidRows: 4, unitCheck: "not_provided" } },
};
const digest = kernelHash("input");
const ref = { schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId: "run", jobAttemptId: "job", ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1,
  executionIdentity: kernelHash("execution"), manifestDigest: kernelHash("manifest"), inputSnapshotDigest: digest, methodDigest: kernelHash(method),
  input: { artifactId: "artifact", revisionId: "revision", digest, originalDigest: digest, parser: "json/1" },
  output: { candidateId: "candidate", name: "statistics.json", digest: kernelHash(stats), bytes: 100 } };
const rawSource = { sourceId: resultsSourceId(ref), ref, status: "completed", method,
  preparationCommitment: { version: "1.0.0", confirmationDigest: kernelHash("confirm"), sourceDigest: digest, snapshotDigest: kernelHash("snapshot") },
  dataDictionary: {}, statistics: stats, coverage: { inputRows: 8, processedRows: 8, unprocessedRows: 0 }, notes: [] };
const settings = { sourceId: rawSource.sourceId, metric: "meanDifference", groups: [{ identity: { kind: "overall" }, label: "ignored user label" }],
  showSampleStandardDeviation: false, precision: 3, title: "Synthetic contrast", caption: "", altText: "B minus A, with confidence interval", authorExplanation: "" };

describe("Welch source and frozen contrast", () => {
  it("keeps an ordered contrast in every numerical binding and reports the two group flow", () => {
    const source = parseResultsSourceProjection(rawSource);
    const bindings = buildResultsBindings(source, ["nonmissingRows", "mean", "sampleStandardDeviation", "meanDifference", "pTwoSided", "ci95Lower", "ci95Upper"], ["A", "B"]);
    const contrast = bindings.find((item) => item.metric === "meanDifference");
    expect(contrast).toMatchObject({ rawValue: 3, group: null, contrast: { comparisonGroup: "B", referenceGroup: "A" }, unit: "points" });
    expect(bindings.filter((item) => item.metric === "meanDifference")).toHaveLength(1);
    const table = resultsTableMarkdown(bindings, ["A", "B"]);
    expect(table).toContain("B − A");
    expect(table).toContain("0.1");
    const sdOnly = buildResultsBindings(source, ["sampleStandardDeviation"], ["A", "B"]);
    expect(sdOnly).toHaveLength(2);
    expect(resultsTableMarkdown(sdOnly, ["A", "B"])).toContain("sampleStandardDeviation");
  });
  it("creates an interval figure with zero, direction and actual confidence limits", () => {
    const spec = createFigureSpec(rawSource, settings);
    const plot = buildFigurePlotData(rawSource, settings);
    expect(spec.kind).toBe("welch-mean-difference-ci");
    expect(plot.kind).toBe("welch-mean-difference-ci");
    expect(plot.points[0]).toMatchObject({ rawValue: 3, label: "B − A", contrastInterval: { lower: stats.welch.ci95.lower, upper: stats.welch.ci95.upper, confidenceLevel: 0.95 } });
    expect(plot.axis.minimum).toBeLessThan(0);
    expect(plot.axis.maximum).toBeGreaterThan(0);
    expect(plot.points[0]?.lowerRangeX).not.toBeNull();
    expect(plot.points[0]?.upperRangeX).not.toBeNull();
    const svg = renderFigureSvg(plot);
    expect(svg).toContain("95% confidence interval");
    expect(svg).toContain("B − A");
    expect(svg).toContain("Zero reference");
  });
  it("uses a versioned readable print layout without changing historical Welch plots", () => {
    const historicalSpec = createFigureSpec(rawSource,settings), historical = buildFigurePlotData(rawSource,settings), historicalSvg = renderFigureSvg(historical);
    expect(historicalSpec).not.toHaveProperty("layoutVersion");
    expect(historical.layout.width).toBe(1440);
    const publicationSettings = {...settings,layoutVersion:"welch-publication/1"};
    const spec = createFigureSpec(rawSource,publicationSettings), plot = buildFigurePlotData(rawSource,publicationSettings);
    expect(spec.layoutVersion).toBe("welch-publication/1");
    expect(plot.layout.width).toBe(960);
    expect(plot.layout.plotLeft).toBe(240);
    expect(parseFigurePlotData(plot,spec)).toEqual(plot);
    expect(plot.points[0]?.rawValue).toBe(historical.points[0]?.rawValue);
    expect(plot.points[0]?.contrastInterval).toEqual(historical.points[0]?.contrastInterval);
    const svg = renderFigureSvg(plot);
    expect(svg).toContain('width="960"');
    expect(svg).toContain('font-size="20"');
    expect(svg).toContain('font-size="18"');
    expect(svg).toContain("Zero reference");
    expect(renderFigureSvg(buildFigurePlotData(rawSource,settings))).toBe(historicalSvg);
    expect(()=>createFigureSpec(rawSource,{...settings,layoutVersion:"other"})).toThrow();
    expect(()=>createFigureSpec(rawSource,{...settings,metric:"mean",layoutVersion:"welch-publication/1"})).toThrow();
  });
  it("rejects a changed group direction, sample flow, or source identity", () => {
    expect(() => parseResultsSourceProjection({ ...rawSource, statistics: { ...stats, welch: { ...stats.welch, referenceGroup: "B", comparisonGroup: "A" } } })).toThrow();
    expect(() => parseResultsSourceProjection({ ...rawSource, statistics: { ...stats, welch: { ...stats.welch, sampleFlow: { ...stats.welch.sampleFlow, unselectedRows: 2 } } } })).toThrow();
    expect(() => parseResultsSourceProjection({ ...rawSource, method: { ...method, algorithm: "other" } })).toThrow();
  });
  it("persists the contrast as its own explicit figure marker", () => {
    const blob = { digest, bytes: 1 };
    const figure = { kind: "welch_mean_difference_ci", figureId: `rfig_${"a".repeat(32)}`, draftId: `fd_${"b".repeat(32)}`,
      documentDigest: digest, specDigest: digest, plotDataDigest: digest, sourceRefs: [ref] };
    const material = { schemaVersion: "1.0.0", candidateId: `mat_${"a".repeat(32)}`, name: "Figure draft.json", mode: "text",
      original: blob, parsed: blob, index: blob, parser: "plain/1", encoding: "utf-8", offsetConvention: "utf-16-code-units-end-exclusive", availability: "parsed", gaps: [], privacyVersion: 1, figure };
    expect(parseManagedMaterial(material).figure?.kind).toBe("welch_mean_difference_ci");
    expect(() => parseManagedMaterial({ ...material, figure: { ...figure, kind: "unknown" } })).toThrow();
  });
  it("preserves a negative tiny contrast and long labels without clipping or rounding it to zero", () => {
    const comparisonGroup = `comparison-${"长".repeat(80)}`, referenceGroup = `reference-${"x".repeat(100)}`;
    const tinyMethod = parseAnalysisMethod({ ...method, comparison: { comparisonGroup, referenceGroup } });
    const rows = [
      { group: referenceGroup, score: 4e-15 }, { group: referenceGroup, score: 5e-15 }, { group: referenceGroup, score: 6e-15 },
      { group: comparisonGroup, score: 1e-15 }, { group: comparisonGroup, score: 2e-15 }, { group: comparisonGroup, score: 3e-15 },
    ];
    const tinyStats = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify(rows), "json", tinyMethod), tinyMethod);
    const tinyRef = { ...ref, methodDigest: kernelHash(tinyMethod), output: { ...ref.output, digest: kernelHash(tinyStats) } };
    const tinySource = { ...rawSource, sourceId: resultsSourceId(tinyRef), ref: tinyRef, method: tinyMethod, statistics: tinyStats,
      coverage: { inputRows: 6, processedRows: 6, unprocessedRows: 0 } };
    for (const version of [undefined,"welch-publication/1"] as const) {
      const plot = buildFigurePlotData(tinySource, { ...settings, sourceId: tinySource.sourceId, ...(version ? {layoutVersion:version} : {}) });
      const point = plot.points[0];
      expect(point?.rawValue).toBeLessThan(0);
      expect(point?.valueDisplay).toMatch(/e-/);
      expect(point?.label).toBe(`${comparisonGroup} − ${referenceGroup}`);
      expect(plot.layout.rows[0]?.labelLines.join("")).toBe(point?.label);
      expect(point?.lowerRangeX).toBeGreaterThanOrEqual(plot.layout.plotLeft);
      expect(point?.upperRangeX).toBeLessThanOrEqual(plot.layout.plotLeft + plot.layout.plotWidth);
      expect(renderFigureSvg(plot)).toContain("Zero reference");
      if (version) expect(plot.layout.ticks.length).toBeLessThanOrEqual(3);
    }
  });
  it("retains the explicit non-estimable reason instead of drawing a zero", () => {
    const parsedMethod = parseAnalysisMethod(method);
    const rows = [{ group: "A", score: 2 }, { group: "B", score: 1 }, { group: "B", score: 3 }];
    const output = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify(rows), "json", parsedMethod), parsedMethod);
    const emptyRef = { ...ref, methodDigest: kernelHash(parsedMethod), output: { ...ref.output, digest: kernelHash(output) } };
    const emptySource = { ...rawSource, sourceId: resultsSourceId(emptyRef), ref: emptyRef, method: parsedMethod, statistics: output,
      coverage: { inputRows: 3, processedRows: 3, unprocessedRows: 0 } };
    for (const version of [undefined,"welch-publication/1"] as const) {
      const plot = buildFigurePlotData(emptySource, { ...settings, sourceId: emptySource.sourceId, ...(version ? {layoutVersion:version} : {}) });
      expect(plot.status).toBe("no_valid_values");
      expect(plot.points[0]).toMatchObject({ rawValue: null, x: null, lowerRangeX: null, upperRangeX: null, undefinedReason: "insufficient_sample" });
      expect(plot.layout.rows[0]?.statusLines.join("")).toContain("at least two observations");
      expect(renderFigureSvg(plot)).toContain("cannot be estimated");
      if (version) expect(plot.layout.noteTop).toBeGreaterThan(plot.layout.plotTop + plot.layout.plotHeight + 90);
    }
  });
  it("preserves a representable 1e-300-scale interval and reverses direction with the groups", () => {
    const rows = [
      { group: "A", score: 1e-300 }, { group: "A", score: 2e-300 }, { group: "A", score: 3e-300 },
      { group: "B", score: 4e-300 }, { group: "B", score: 6e-300 }, { group: "B", score: 8e-300 },
    ];
    const project = (reverse: boolean, publication = false) => {
      const m = parseAnalysisMethod({ ...method, comparison: reverse ? { referenceGroup: "B", comparisonGroup: "A" } : method.comparison });
      const output = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify(rows), "json", m), m);
      const outputRef = { ...ref, methodDigest: kernelHash(m), output: { ...ref.output, digest: kernelHash(output) } };
      const source = { ...rawSource, sourceId: resultsSourceId(outputRef), ref: outputRef, method: m, statistics: output,
        coverage: { inputRows: 6, processedRows: 6, unprocessedRows: 0 } };
      return { output, plot: buildFigurePlotData(source, { ...settings, sourceId: source.sourceId, ...(publication ? {layoutVersion:"welch-publication/1"} : {}) }) };
    };
    const forward = project(false), reverse = project(true), a = forward.output.welch, b = reverse.output.welch;
    expect(a?.status).toBe("estimable");
    expect(b?.status).toBe("estimable");
    expect(b?.estimate).toBe(-(a?.estimate ?? 0));
    expect(b?.t).toBe(-(a?.t ?? 0));
    expect(b?.pTwoSided).toBe(a?.pTwoSided);
    expect(b?.ci95.lower).toBe(-(a?.ci95.upper ?? 0));
    expect(b?.ci95.upper).toBe(-(a?.ci95.lower ?? 0));
    for (const plot of [forward.plot, reverse.plot, project(false,true).plot, project(true,true).plot]) {
      expect(plot.points[0]?.valueDisplay).toMatch(/e-300/);
      expect(plot.points[0]?.lowerRangeX).toBeGreaterThanOrEqual(plot.layout.plotLeft);
      expect(plot.points[0]?.upperRangeX).toBeLessThanOrEqual(plot.layout.plotLeft + plot.layout.plotWidth);
      expect(plot.axis.minimum).toBeLessThan(0);
      expect(plot.axis.maximum).toBeGreaterThan(0);
    }
  });
  it("distinguishes one zero-variance group, both zero-variance groups, and tiny nonzero p values", () => {
    const parsed = parseAnalysisMethod(method);
    const calculate = (a: number[], b: number[]) => computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify([
      ...a.map(score => ({ group: "A", score })), ...b.map(score => ({ group: "B", score })),
    ]), "json", parsed), parsed);
    const oneConstant = calculate([1, 1, 1], [1, 2, 3]);
    expect(oneConstant.welch).toMatchObject({ status: "estimable", reason: null });
    expect(oneConstant.groups[0]?.sampleStandardDeviation).toBe(0);
    const bothConstant = calculate([1, 1, 1], [3, 3, 3]);
    expect(bothConstant.welch).toMatchObject({ status: "not_estimable", reason: "both_zero_variance", estimate: null, pTwoSided: null });
    const tinyP = calculate([0, 1, 2], [1000, 1001, 1002]);
    const tinyRef = { ...ref, methodDigest: kernelHash(parsed), output: { ...ref.output, digest: kernelHash(tinyP) } };
    const tinySource = parseResultsSourceProjection({ ...rawSource, sourceId: resultsSourceId(tinyRef), ref: tinyRef, method: parsed, statistics: tinyP,
      coverage: { inputRows: 6, processedRows: 6, unprocessedRows: 0 } });
    const p = buildResultsBindings(tinySource, ["pTwoSided"], [])[0];
    expect(p?.rawValue).toBeGreaterThan(0);
    expect(p?.displayRule).toBe("scientific");
    expect(p?.displayValue).toMatch(/e-/);
  });
});
