import { describe, expect, it } from "vitest";
import {
  buildResultsBindings,
  computeAnalysisStatistics,
  kernelHash,
  parseAnalysisMethod,
  parseResultsDraftOutput,
  parseResultsStatistics,
  renderResultsText,
  RESULTS_METRICS,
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
});
function source(values: (number | null)[]): ResultsSourceProjection {
  const statistics = computeAnalysisStatistics(
    values.map((value, i) => ({
      subject: `s${i}`,
      group: i < 2 ? "A" : "B",
      value,
    })),
    method,
  );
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
    const bindings = buildResultsBindings(s, RESULTS_METRICS, ["A", "B"]);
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
