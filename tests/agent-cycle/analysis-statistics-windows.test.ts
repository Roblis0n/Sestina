import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { parseAnalysisMethod } from "@sestina/research";
import {
  configureWindowsAnalysisRuntime,
  runIsolatedAnalysis,
} from "../../packages/application/src/research-workflows/analysis-backend.js";

const method = parseAnalysisMethod({
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "2.0.0",
  variables: { subject: "participant", group: "arm", value: "score" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
  preparation: {
    version: "1.0.0",
    numericConversion: "strict_decimal",
    missingMarkers: { score: ["NA"] },
    dictionary: {
      valueMeaning: "synthetic score",
      unit: "points",
      observationUnit: "measurement occasion",
      sampleUnit: "participant",
    },
  },
});

const text = JSON.stringify([
  { participant: "a1", arm: "A", score: "-1.25" },
  { participant: "a2", arm: "A", score: "2.75" },
  { participant: "a3", arm: "A", score: "2.75" },
  { participant: null, arm: "A", score: "-1.25" },
  { participant: "b1", arm: "B", score: "4" },
  { participant: "b2", arm: "B", score: "4" },
  { participant: "c1", arm: "C", score: "9" },
  { participant: "d1", arm: "D", score: "NA" },
  { participant: "d2", arm: "D" },
  { participant: "ng", arm: null, score: "1.5" },
  { participant: "e1", arm: "E", score: "3.5" },
  { participant: "e1", arm: "E", score: "3.5" },
]);

describe("version 2.0.0 statistics in the isolated Python child", () => {
  beforeAll(() => { configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution")); });
  afterAll(() => { configureWindowsAnalysisRuntime(undefined); });

  it("independently validates decimal, negative, constant, singleton, all-missing, null-group and missing-ID results", async () => {
    const result = await runIsolatedAnalysis({ text, format: "json", method });
    if (result.status === "not_executed") {
      expect(process.platform).not.toBe("win32");
      expect(result.isolationEvidence?.support).toBe("unsupported");
      expect(result.executionEvidence).toBeUndefined();
      expect(result.artifacts).toEqual([]);
      return;
    }

    expect(result.isolationEvidence?.support).toBe("supported");
    expect(result.isolationEvidence?.evidence).toBe("verified_local");
    expect(result.status, JSON.stringify(result.safeLog)).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(result.executionEvidence?.inputDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(result.artifacts?.some((artifact) => artifact.name === "statistics.json")).toBe(true);
    expect(result.outputText).toBe(result.artifacts?.find((artifact) => artifact.name === "statistics.json")?.text);
    expect(result.statistics).toMatchObject({
      methodVersion: "2.0.0",
      inputRows: 12,
      uniqueRows: 11,
      duplicateRows: 1,
      missingValueRows: 2,
      nonmissingRows: 9,
      sum: 25,
      mean: 25 / 9,
      minimum: -1.25,
      maximum: 9,
      median: 2.75,
      undefinedMetrics: {},
      groups: [
        {
          group: "A",
          uniqueRows: 4,
          nonmissingRows: 4,
          sum: 3,
          mean: 0.75,
          minimum: -1.25,
          maximum: 2.75,
          median: 0.75,
          undefinedMetrics: {},
        },
        { group: "B", nonmissingRows: 2, sum: 8, mean: 4, minimum: 4, maximum: 4, median: 4, sampleStandardDeviation: 0 },
        { group: "C", nonmissingRows: 1, sum: 9, minimum: 9, maximum: 9, median: 9, sampleStandardDeviation: null, undefinedMetrics: { sampleStandardDeviation: "requires_at_least_two_values" } },
        { group: "D", nonmissingRows: 0, missingValueRows: 2, sum: 0, mean: null, minimum: null, maximum: null, median: null, sampleStandardDeviation: null, undefinedMetrics: { minimum: "no_valid_values", maximum: "no_valid_values", median: "no_valid_values", sampleStandardDeviation: "no_valid_values" } },
        { group: null, nonmissingRows: 1, sum: 1.5, minimum: 1.5, maximum: 1.5, median: 1.5, sampleStandardDeviation: null, undefinedMetrics: { sampleStandardDeviation: "requires_at_least_two_values" } },
        { group: "E", nonmissingRows: 1, sum: 3.5, minimum: 3.5, maximum: 3.5, median: 3.5, sampleStandardDeviation: null, undefinedMetrics: { sampleStandardDeviation: "requires_at_least_two_values" } },
      ],
    });
    if (!result.statistics || "ols" in result.statistics) throw Error("expected_descriptive_statistics");
    expect(result.statistics.sampleStandardDeviation).toBeCloseTo(Math.sqrt(2747 / 288), 14);
    expect(result.statistics.groups[0]?.sampleStandardDeviation).toBeCloseTo(Math.sqrt(16 / 3), 14);
  });

  it("preserves representable tiny variation and subnormal medians in actual Python output", async () => {
    const tinyText = JSON.stringify([
      { participant: "t1", arm: "tiny", score: "-1e-200" },
      { participant: "t2", arm: "tiny", score: "1e-200" },
      { participant: "s1", arm: "subnormal", score: "5e-324" },
      { participant: "s2", arm: "subnormal", score: "5e-324" },
    ]);
    const result = await runIsolatedAnalysis({ text: tinyText, format: "json", method });
    if (result.status === "not_executed") {
      expect(process.platform).not.toBe("win32");
      expect(result.isolationEvidence?.support).toBe("unsupported");
      return;
    }
    expect(result.status, JSON.stringify(result.safeLog)).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(result.executionEvidence?.inputDigest).toMatch(/^[a-f0-9]{64}$/);
    if (!result.statistics || "ols" in result.statistics) throw Error("expected_descriptive_statistics");
    const tiny = result.statistics.groups.find((group) => group.group === "tiny"),
      subnormal = result.statistics.groups.find((group) => group.group === "subnormal");
    expect(tiny?.sampleStandardDeviation).toBeGreaterThan(0);
    expect((tiny?.sampleStandardDeviation ?? 0) / 1e-200).toBeCloseTo(Math.SQRT2, 14);
    expect(subnormal?.median).toBe(Number.MIN_VALUE);
    expect(subnormal?.sampleStandardDeviation).toBe(0);
    expect(result.outputText).toBe(result.artifacts?.find((artifact) => artifact.name === "statistics.json")?.text);
  });
});
