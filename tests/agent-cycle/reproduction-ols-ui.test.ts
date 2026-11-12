import { describe, expect, it } from "vitest";
import {
  copyPreparedAnalysisWorkflow,
  reproductionMetricsForWorkflow,
  reproductionWorkflowEditorState,
} from "../../apps/research-room/client/src/components/product/ReproductionPanel.js";
import { emptyOlsReproductionDetails, selectOlsTableColumn } from "../../apps/research-room/client/src/components/product/OlsReproductionEditor.js";
import { decodeReproductionList, decodeReproductionView } from "../../apps/research-room/client/src/api/reproduction-dto.js";
import { olsComparisonMetric } from "../../apps/research-room/client/src/components/product/OlsComparisonTable.js";

const method = {
  schemaVersion: "1.0.0" as const, id: "ols-hc3" as const, version: "1.0.0" as const,
  variables: { subject: null, outcome: "outcome", predictors: ["exposure", "control"] },
  missing: "complete_cases" as const, duplicates: "keep_all" as const, seed: 0 as const,
  preparation: { version: "1.0.0" as const, numericConversion: "strict_decimal" as const, missingMarkers: { outcome: [], exposure: [], control: [] },
    dictionary: { outcome: { meaning: "Outcome", unit: "points" }, exposure: { meaning: "Exposure", unit: "hours" }, control: { meaning: "Control", unit: "years" } },
    observationUnit: "person", sampleUnit: "person" },
  independence: { design: "independent" as const, rationale: "Independent observations" }, algorithm: "sestina-ols-hc3/1.0.0" as const,
};
const workflow = {
  schemaVersion: "1.0.0" as const, kind: "analysis" as const, revision: 1,
  config: { sourceKey: "data:version:fragment", format: "csv" as const, backend: "isolated_python" as const, method,
    preparation: { version: "1.0.0" as const, confirmationDigest: "a".repeat(64), sourceDigest: "b".repeat(64), snapshotDigest: "c".repeat(64) },
    dataDictionary: { outcome: "Outcome", exposure: "Exposure", control: "Control" } },
};

describe("OLS reproduction editor", () => {
  it("preserves a selected prepared OLS workflow without running or rewriting it", () => {
    const copied = copyPreparedAnalysisWorkflow({ status: "draft", scope: { workflow } });
    expect(copied).toEqual(workflow);
    expect(copied).not.toBe(workflow);
    expect(() => reproductionWorkflowEditorState(copied)).not.toThrow();
    expect(copyPreparedAnalysisWorkflow({ status: "draft", scope: { workflow: { ...workflow, config: { ...workflow.config, preparation: undefined } } } })).toBeNull();
  });
  it("offers all supported OLS term and model metrics before a result exists", () => {
    expect(reproductionMetricsForWorkflow(method)).toEqual(["coefficient", "standardError", "tStatistic", "degreesOfFreedom", "pTwoSided", "ci95Lower", "ci95Upper", "effectiveRows", "rSquared", "adjustedRSquared"]);
  });
  it("labels t and residual degrees of freedom in both interface languages", () => {
    expect(olsComparisonMetric("tStatistic", false)).toBe("t 统计量");
    expect(olsComparisonMetric("tStatistic", true)).toBe("t statistic");
    expect(olsComparisonMetric("degreesOfFreedom", false)).toBe("残差自由度");
    expect(olsComparisonMetric("degreesOfFreedom", true)).toBe("Residual degrees of freedom");
  });
  it("requires an explicit table side and binds the side's exact model and output", () => {
    const leftRef = { runId: "run-left", output: { digest: "left" } }, rightRef = { runId: "run-right", output: { digest: "right" } };
    const table = { artifactId: "artifact", revisionId: "revision", columns: [
      { label: "Same label", modelId: "model-left", ref: leftRef }, { label: "Same label", modelId: "model-right", ref: rightRef },
    ] } as never;
    const choices = [
      { modelId: "model-left", source: { ref: leftRef }, workflow },
      { modelId: "model-right", source: { ref: rightRef }, workflow },
    ] as never;
    expect(() => selectOlsTableColumn(table, "", choices)).toThrow("ols_table_side_required");
    expect(selectOlsTableColumn(table, "right", choices)).toMatchObject({
      selection: { kind: "result", modelId: "model-right", sourceRef: rightRef, table: { artifactId: "artifact", revisionId: "revision", column: "right" } },
    });
    expect(() => selectOlsTableColumn(table, "right", [choices[0]] as never)).toThrow("ols_table_source_unavailable");
  });
  it("decodes an OLS projection and rejects a term metric masquerading as a model metric", () => {
    const view = { id: "contract", groupId: "group", versions: [], runs: [], reports: [], sourceChecks: [], readiness: {},
      contract: { schemaVersion: "ols-reproduction/1.0.0", title: "Synthetic technical fixture", workflow,
        ols: emptyOlsReproductionDetails(), targets: [{ id: "t", metric: "Exposure coefficient", missing: [], rule: { kind: "unconfirmed" },
          reportedValueKind: "rounded", mapping: null, olsMapping: { termId: "field:exposure", metric: "coefficient" } }] } };
    expect(decodeReproductionView(view).contract.schemaVersion).toBe("ols-reproduction/1.0.0");
    const broken = structuredClone(view);
    const target = broken.contract.targets[0];
    if (!target) throw Error("missing target");
    target.olsMapping.termId = null as never;
    expect(() => decodeReproductionView(broken)).toThrow("invalid_reproduction_projection");
  });
  it("retains an unavailable historical table as a distinct, non-selectable state", () => {
    const unavailable = { artifactId: "table", revisionId: "revision", reason: "source_unavailable" };
    expect(decodeReproductionList({ groups: [], olsSources: [], olsTables: [], olsUnavailableTables: [unavailable] }).olsUnavailableTables).toEqual([unavailable]);
    expect(() => decodeReproductionList({ groups: [], olsUnavailableTables: [{ ...unavailable, reason: null }] })).toThrow();
  });
});
