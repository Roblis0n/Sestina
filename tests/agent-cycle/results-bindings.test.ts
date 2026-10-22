import { describe, expect, it } from "vitest";
import {
  buildResultsBindings,
  computeAnalysisStatistics,
  kernelHash,
  parseAnalysisMethod,
  parseResultsDraftConfig,
  parseResultsDraftOutput,
  parseResultsStatistics,
  resultsTableMarkdown,
  resultMetricSupported,
  renderResultsText,
  resultsSourceId,
  RESULTS_METRICS,
  type AnalysisMethodV1,
  type AnalysisMethodV2,
  type ResultsSourceProjection,
} from "@sestina/research";

const method = parseAnalysisMethod({
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
}) as AnalysisMethodV1;
function source(values: (number | null)[]): ResultsSourceProjection {
  const statistics = computeAnalysisStatistics(
    values.map((value, i) => ({
      subject: `s${i}`,
      group: i < 2 ? "A" : "B",
      value,
    })),
    method,
  ) as ReturnType<typeof computeAnalysisStatistics> & { methodVersion: "1.0.0" };
  return {
    sourceId: kernelHash(values),
    ref: {
      schemaVersion: "1.0.0",
      sourceKind: "analysis-job",
      projectId: "project",
      runId: "run",
      jobAttemptId: "job",
      ownerTaskId: "task",
      ownerAgentId: "agent",
      goalRevision: 1,
      grantRevision: 1,
      executionIdentity: kernelHash("execution"),
      manifestDigest: kernelHash("manifest"),
      inputSnapshotDigest: kernelHash(values),
      methodDigest: kernelHash(method),
      input: {
        artifactId: "artifact",
        revisionId: "revision",
        digest: kernelHash(values),
        originalDigest: kernelHash(values),
        parser: "json/1",
      },
      output: {
        candidateId: "candidate",
        name: "statistics.json",
        digest: kernelHash(statistics),
        bytes: 100,
      },
    },
    status: "completed",
    method,
    dataDictionary: { value: "Observed value; unit was not supplied" },
    statistics,
    coverage: {
      inputRows: statistics.inputRows,
      processedRows: statistics.processedRows,
      unprocessedRows: statistics.unprocessedRows,
    },
    notes: [],
  };
}
describe("Results numerical contracts", () => {
  it("preserves v1 grouped-accounting validation for non-empty results", () => {
    expect(() =>
      parseResultsStatistics({
        schemaVersion: "1.0.0",
        methodVersion: "1.0.0",
        inputRows: 1,
        uniqueRows: 1,
        duplicateRows: 0,
        missingValueRows: 0,
        nonmissingRows: 1,
        sum: 5,
        mean: 5,
        groups: [],
        processedRows: 1,
        unprocessedRows: 0,
      }),
    ).toThrow("result_unproven");
  });

  it("projects version 2 descriptive metrics with their declared unit and sample denominator", () => {
    const methodV2 = parseAnalysisMethod({
      schemaVersion: "1.0.0",
      id: "descriptive-statistics",
      version: "2.0.0",
      variables: { subject: "subject", group: null, value: "score" },
      missing: "exclude_value_keep_record",
      duplicates: "keep_all",
      seed: 0,
      preparation: {
        version: "1.0.0",
        missingMarkers: {},
        numericConversion: "strict_decimal",
        dictionary: {
          valueMeaning: "Reported score",
          unit: "points",
          observationUnit: "visit",
          sampleUnit: "participant",
        },
      },
    }) as AnalysisMethodV2;
    const v2Stats = {
      schemaVersion: "1.0.0",
      methodVersion: "2.0.0",
      inputRows: 3,
      uniqueRows: 3,
      duplicateRows: 0,
      missingValueRows: 0,
      nonmissingRows: 3,
      sum: 9,
      mean: 3,
      minimum: 1,
      maximum: 5,
      median: 3,
      sampleStandardDeviation: 2,
      undefinedMetrics: {},
      groups: [],
      processedRows: 3,
      unprocessedRows: 0,
    };
    expect(parseResultsStatistics(v2Stats)).toMatchObject({
      methodVersion: "2.0.0",
      minimum: 1,
      maximum: 5,
      median: 3,
      sampleStandardDeviation: 2,
      undefinedMetrics: {},
    });
    expect(parseResultsStatistics({
      ...v2Stats,
      uniqueRows: 1,
      nonmissingRows: 0,
      missingValueRows: 1,
      sum: 0,
      mean: null,
      minimum: null,
      maximum: null,
      median: null,
      sampleStandardDeviation: null,
      undefinedMetrics: {
        minimum: "no_valid_values",
        maximum: "no_valid_values",
        median: "no_valid_values",
        sampleStandardDeviation: "no_valid_values",
      },
      groups: [],
      processedRows: 1,
      inputRows: 1,
    })).toMatchObject({ nonmissingRows: 0, sampleStandardDeviation: null });
    const v2Source = {
      ...source([1, 3, 5]),
      method: methodV2,
      dataDictionary: { score: "legacy free text must remain free text" },
      statistics: v2Stats,
      ref: { ...source([1, 3, 5]).ref, methodDigest: kernelHash(methodV2) },
      coverage: { inputRows: 3, processedRows: 3, unprocessedRows: 0 },
    } as unknown as ResultsSourceProjection;
    const bindings = buildResultsBindings(
      v2Source,
      ["median", "sampleStandardDeviation", "minimum", "maximum", "inputRows"],
      [],
    );
    expect(RESULTS_METRICS).toContain("median");
    expect(bindings.find((binding) => binding.metric === "median")).toMatchObject({
      rawValue: 3,
      denominator: { metric: "nonmissingRows", value: 3 },
      meaning: "Reported score",
      unit: "points",
      observationUnit: "visit",
      sampleUnit: "participant",
    });
    expect(bindings.find((binding) => binding.metric === "sampleStandardDeviation")).toMatchObject({
      rawValue: 2,
      denominator: { metric: "nonmissingRows", value: 3 },
      unit: "points",
    });
    expect(bindings.find((binding) => binding.metric === "inputRows")?.unit).toBe("records");
  });

  it("keeps a missing-label group bucket distinct from the overall binding", () => {
    const methodV2 = parseAnalysisMethod({
      schemaVersion: "1.0.0",
      id: "descriptive-statistics",
      version: "2.0.0",
      variables: { subject: null, group: "arm", value: "score" },
      missing: "exclude_value_keep_record",
      duplicates: "keep_all",
      seed: 0,
      preparation: {
        version: "1.0.0",
        missingMarkers: {},
        numericConversion: "strict_decimal",
        dictionary: { valueMeaning: null, unit: null, observationUnit: null, sampleUnit: null },
      },
    }) as AnalysisMethodV2;
    const statistics = parseResultsStatistics({
      schemaVersion: "1.0.0",
      methodVersion: "2.0.0",
      inputRows: 3,
      uniqueRows: 3,
      duplicateRows: 0,
      missingValueRows: 0,
      nonmissingRows: 3,
      sum: 16,
      mean: 16 / 3,
      minimum: 2,
      maximum: 10,
      median: 4,
      sampleStandardDeviation: 4,
      undefinedMetrics: {},
      groups: [
        { group: "A", uniqueRows: 2, nonmissingRows: 2, missingValueRows: 0, sum: 12, mean: 6, minimum: 2, maximum: 10, median: 6, sampleStandardDeviation: Math.sqrt(32), undefinedMetrics: {} },
        { group: null, uniqueRows: 1, nonmissingRows: 1, missingValueRows: 0, sum: 4, mean: 4, minimum: 4, maximum: 4, median: 4, sampleStandardDeviation: null, undefinedMetrics: { sampleStandardDeviation: "requires_at_least_two_values" } },
      ],
      processedRows: 3,
      unprocessedRows: 0,
    }) as ReturnType<typeof parseResultsStatistics> & { methodVersion: "2.0.0" };
    const base = source([2, 4, 10]);
    const ref = { ...base.ref, methodDigest: kernelHash(methodV2) };
    const v2Source = {
      ...base,
      sourceId: resultsSourceId(ref),
      method: methodV2,
      preparationCommitment: { version: "1.0.0", confirmationDigest: kernelHash("confirm"), sourceDigest: ref.input.digest, snapshotDigest: kernelHash("prepared snapshot") },
      statistics,
      ref,
      coverage: { inputRows: 3, processedRows: 3, unprocessedRows: 0 },
    } as unknown as ResultsSourceProjection;
    const bindings = buildResultsBindings(v2Source, ["mean", "inputRows"], [], true);
    const overall = bindings.find((binding) => binding.metric === "mean" && binding.group === null && !binding.groupKind);
    const missing = bindings.find((binding) => binding.metric === "mean" && binding.groupKind === "missing");
    expect(overall?.rawValue).toBeCloseTo(16 / 3);
    expect(missing).toMatchObject({
      group: null,
      groupKind: "missing",
      fieldPath: "groups[null].mean",
      rawValue: 4,
    });
    expect(missing?.sampleDefinition).toContain("Missing group");
    expect(missing?.id).not.toBe(overall?.id);
    expect(bindings.filter((binding) => binding.metric === "inputRows")).toHaveLength(1);
    expect(resultsTableMarkdown(bindings, [])).toContain("Missing group / 缺失分组");
    const config = parseResultsDraftConfig({
      selectedSources: [{ sourceId: v2Source.sourceId, ref: v2Source.ref, projection: v2Source, projectionDigest: kernelHash(v2Source) }],
      metrics: ["mean"],
      groups: [],
      includeMissingGroup: true,
      bindingCatalog: buildResultsBindings(v2Source, ["mean"], [], true),
      writingGoal: "Describe the observed means.",
      confirmed: true,
    });
    expect(config.includeMissingGroup).toBe(true);
    expect(config.bindingCatalog.filter((binding) => binding.group === null)).toHaveLength(2);
    expect(() => parseResultsDraftConfig({
      selectedSources: [{ sourceId: v2Source.sourceId, ref: v2Source.ref, projection: v2Source, projectionDigest: kernelHash(v2Source) }],
      metrics: ["mean"],
      groups: [],
      includeMissingGroup: true,
      bindingCatalog: buildResultsBindings(v2Source, ["mean"], []),
      writingGoal: "Describe the observed means.",
      confirmed: true,
    })).toThrow();
    expect(() => buildResultsBindings(v2Source, ["mean"], [], true)).not.toThrow();
    const noMissingBucket = { ...v2Source, statistics: { ...statistics, groups: statistics.groups.filter((group) => group.group !== null) } } as unknown as ResultsSourceProjection;
    expect(() => buildResultsBindings(noMissingBucket, ["mean"], [], true)).toThrow();
  });

  it("keeps sparse multi-metric and multi-group token selections exact", () => {
    const s = source([2, 4, 10, 20]), catalog = buildResultsBindings(s, ["mean", "sum"], ["A", "B"]),
      selected = [
        catalog.find((binding) => binding.metric === "mean" && binding.group === null),
        catalog.find((binding) => binding.metric === "sum" && binding.group === "A"),
        catalog.find((binding) => binding.metric === "mean" && binding.group === "B"),
      ];
    if (selected.some((binding) => !binding)) throw Error("sparse_result_binding_missing");
    const sparse = selected as NonNullable<(typeof selected)[number]>[];
    expect(sparse).toHaveLength(3);
    expect(catalog).toHaveLength(6);
    for (const binding of sparse) {
      const exact = buildResultsBindings(s, [binding.metric], binding.group === null ? [] : [binding.group])
        .find((candidate) => candidate.id === binding.id);
      expect(exact).toEqual(binding);
    }
    expect(sparse.map(({ metric, group }) => `${metric}:${group ?? "overall"}`)).toEqual([
      "mean:overall", "sum:A", "mean:B",
    ]);
  });

  it("keeps null unknown, preserves raw precision and binds group denominators only where the operator supplies them", () => {
    const s = source([null, null, 1.004, 1.004]);
    const v1Metrics = RESULTS_METRICS.filter((metric) => resultMetricSupported(s.method, metric));
    const bindings = buildResultsBindings(s, v1Metrics, ["A", "B"]);
    expect(
      bindings.find((b) => b.metric === "mean" && b.group === "A"),
    ).toMatchObject({
      rawValue: null,
      displayValue: null,
      unit: null,
      denominator: { metric: "nonmissingRows", value: 0 },
    });
    expect(
      bindings.find((b) => b.metric === "mean" && b.group === "B"),
    ).toMatchObject({
      rawValue: 1.004,
      displayValue: "1",
      denominator: { metric: "nonmissingRows", value: 2 },
    });
    expect(
      bindings.some(
        (b) =>
          b.group !== null && ["inputRows", "duplicateRows"].includes(b.metric),
      ),
    ).toBe(false);
    const changed = buildResultsBindings(
      source([null, null, 1.003, 1.003]),
      ["mean"],
      ["B"],
    );
    expect(changed.find((b) => b.group === "B")?.displayValue).toBe(
      bindings.find((b) => b.metric === "mean" && b.group === "B")
        ?.displayValue,
    );
    expect(changed.find((b) => b.group === "B")?.rawValue).not.toBe(
      bindings.find((b) => b.metric === "mean" && b.group === "B")?.rawValue,
    );
  });
  it("rejects inconsistent operator statistics and retains an extra free-text quantity as unverified", () => {
    const s = source([2, 4, 10, 20]);
    expect(() =>
      parseResultsStatistics({ ...s.statistics, nonmissingRows: 0 }),
    ).toThrow();
    const bindings = buildResultsBindings(s, ["mean"], []),
      id = bindings[0]?.id;
    if (!id) throw Error("missing_mean_binding");
    const result = parseResultsDraftOutput(
      {
        schemaVersion: "1.0.0",
        kind: "results_draft",
        workflowRevision: 1,
        blocks: [
          {
            id: "o",
            kind: "observation",
            text: `Mean {{result:${id}}}; an extra 99 is unverified.`,
            sourceIds: [s.sourceId],
          },
          {
            id: "i",
            kind: "interpretation",
            text: "Interpretation is a proposal.",
            sourceIds: [s.sourceId],
          },
          {
            id: "l",
            kind: "limitations",
            text: "Limited sample.",
            sourceIds: [s.sourceId],
          },
        ],
      },
      1,
      [s.sourceId],
      [id],
    );
    expect(result.blocks[0]?.unverifiedNumericClaims).toBe(true);
    const observation = result.blocks[0];
    if (!observation) throw Error("missing_observation");
    expect(renderResultsText(observation.text, bindings)).toBe(
      "Mean 9; an extra 99 is unverified.",
    );
    expect(() =>
      parseResultsDraftOutput(
        {
          schemaVersion: "1.0.0",
          kind: "results_draft",
          workflowRevision: 1,
          blocks: [
            {
              id: "o",
              kind: "observation",
              text: "{{result:unknown}}",
              sourceIds: [s.sourceId],
            },
          ],
        },
        1,
        [s.sourceId],
        [id],
      ),
    ).toThrow();
  });
});
