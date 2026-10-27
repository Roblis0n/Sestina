import { describe, expect, it } from "vitest";
import {
  copyPreparedAnalysisWorkflow,
  exactV2WorkflowForSave,
  newWelchReproductionMapping,
  reproductionMetricsForWorkflow,
} from "../../apps/research-room/client/src/components/product/ReproductionPanel.js";
import { decodeReproductionView, decodeReproductionReport } from "../../apps/research-room/client/src/api/reproduction-dto.js";

const method = {
  schemaVersion: "1.0.0" as const, id: "welch-two-sample" as const, version: "1.0.0" as const,
  variables: { subject: null, group: "arm", value: "score" },
  missing: "exclude_value_keep_record" as const, duplicates: "keep_all" as const, seed: 0 as const,
  preparation: { version: "1.0.0" as const, numericConversion: "strict_decimal" as const, missingMarkers: {},
    dictionary: { valueMeaning: "Score", unit: "points", observationUnit: "person", sampleUnit: "person" } },
  comparison: { referenceGroup: "R", comparisonGroup: "C" },
  independence: { design: "independent" as const, rationale: "Different people" }, algorithm: "sestina-welch/1.0.0" as const,
};
const workflow = {
  schemaVersion: "1.0.0" as const, kind: "analysis" as const, revision: 1,
  config: { sourceKey: "data:version:fragment", format: "csv" as const, backend: "isolated_python" as const, method,
    preparation: { version: "1.0.0" as const, confirmationDigest: "a".repeat(64), sourceDigest: "b".repeat(64), snapshotDigest: "c".repeat(64) },
    dataDictionary: { arm: "Group" } },
};

describe("Welch reproduction editor", () => {
  it("keeps legacy report presentation and rejects an unknown new presentation version", () => {
    const legacy = { id: "report", markdown: "Historical bytes", verified: true, value: {
      comparison: { contractId: "contract", rows: [], counts: {}, scientificValidity: "not_established", timing: "prospective" }, author: {},
    } };
    expect(decodeReproductionReport(legacy)).toEqual(legacy);
    expect(decodeReproductionReport({ ...legacy, value: { ...legacy.value, presentationVersion: "welch-readable/1" } }).value.presentationVersion).toBe("welch-readable/1");
    expect(() => decodeReproductionReport({ ...legacy, value: { ...legacy.value, presentationVersion: "unknown/999" } })).toThrow("invalid_reproduction_projection");
  });
  it("copies an already prepared task without running it and preserves its exact snapshot", () => {
    const copied = copyPreparedAnalysisWorkflow({ status: "draft", scope: { workflow } });
    expect(copied).toEqual(workflow);
    expect(copied).not.toBe(workflow);
    expect(exactV2WorkflowForSave(copied, method)).toEqual(workflow);
    expect(copyPreparedAnalysisWorkflow({ status: "draft", scope: { workflow: { ...workflow, config: { ...workflow.config, preparation: undefined } } } })).toBeNull();
  });
  it("lists only valid group or contrast metrics before a run, with explicit direction", () => {
    expect(reproductionMetricsForWorkflow(method)).toEqual(["nonmissingRows", "mean", "sampleStandardDeviation", "meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"]);
    expect(newWelchReproductionMapping("meanDifference", method)).toMatchObject({ group: null, contrast: { referenceGroup: "", comparisonGroup: "" } });
    expect(newWelchReproductionMapping("mean", method)).toMatchObject({ group: null });
    expect(newWelchReproductionMapping("mean", method)).not.toHaveProperty("contrast");
  });
  it("decodes a versioned target without treating a malformed contrast as valid", () => {
    const view = { id: "contract", groupId: "group", versions: [], runs: [], reports: [], sourceChecks: [], readiness: {},
      contract: { schemaVersion: "1.1.0", title: "test", workflow, targets: [{ id: "t", metric: "difference", missing: [], rule: { kind: "unconfirmed" },
        reportedMethod: { id: "welch-two-sample", tails: "two-sided", confidenceLevel: 0.95 }, reportedValueKind: "exact",
        mapping: { metric: "meanDifference", group: null, contrast: { referenceGroup: "R", comparisonGroup: "C" }, outputUnit: "points", scopeBasis: "same", conversion: null } }] } };
    expect(decodeReproductionView(view).contract.schemaVersion).toBe("1.1.0");
    const broken = structuredClone(view);
    const target = broken.contract.targets[0];
    if (!target) throw Error("missing test target");
    target.mapping.contrast.comparisonGroup = "R";
    expect(() => decodeReproductionView(broken)).toThrow();
  });
});
