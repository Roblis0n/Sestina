import { describe, expect, it } from "vitest";
import { defaultFigureSettings, moveFigureGroup } from "../client/src/components/product/figure-ui-model.js";
import type { ResultsSourceDto } from "../client/src/api/results-dto.js";

function source(overrides: Partial<ResultsSourceDto> = {}): ResultsSourceDto {
  return {
    sourceId: "source-1",
    ref: {
      sourceKind: "analysis-job",
      runId: "run-1",
      jobAttemptId: "attempt-1",
      executionIdentity: "exec-1",
      output: { candidateId: "candidate-1", name: "statistics.json", digest: "a".repeat(64), bytes: 100 },
    },
    status: "completed",
    method: { id: "descriptive-statistics", version: "2.0.0", variables: { group: "group", value: "value" } } as ResultsSourceDto["method"],
    dataDictionary: {},
    statistics: { schemaVersion: "1.0.0", methodVersion: "2.0.0", groups: [{ group: "(missing)" }, { group: null }, { group: "later" }] },
    coverage: { processedRows: 4, inputRows: 4, unprocessedRows: 0 },
    notes: [],
    ...overrides,
  };
}

describe("descriptive figure editor settings", () => {
  it("keeps a real '(missing)' label distinct from the missing-group bucket", () => {
    const settings = defaultFigureSettings(source(), false);

    expect(settings.groups.map((group) => group.identity)).toEqual([
      { kind: "value", value: "(missing)" },
      { kind: "missing" },
      { kind: "value", value: "later" },
    ]);
  });

  it("moves selected group identity without re-keying it from its display label", () => {
    const settings = defaultFigureSettings(source(), true);
    const moved = moveFigureGroup(settings.groups, JSON.stringify({ kind: "missing" }), -1);

    expect(moved.map((group) => group.identity)).toEqual([
      { kind: "missing" },
      { kind: "value", value: "(missing)" },
      { kind: "value", value: "later" },
    ]);
    expect(moved[0]?.label).toBe("Missing group");
  });

  it("uses one overall point when the verified method has no grouping variable", () => {
    const settings = defaultFigureSettings(source({
      method: { id: "descriptive-statistics", version: "2.0.0", variables: { group: null, value: "value" } } as ResultsSourceDto["method"],
      statistics: { schemaVersion: "1.0.0", methodVersion: "2.0.0", groups: [{ group: null }] },
    }), false);

    expect(settings.groups).toEqual([{ identity: { kind: "overall" }, label: "总体" }]);
  });
});
