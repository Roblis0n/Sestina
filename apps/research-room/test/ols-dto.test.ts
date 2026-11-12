import { describe, expect, it } from "vitest";
import { decodeAnalysisMethod } from "../client/src/api/workflow-dto.js";
import { resultsBindingRowKey, resultsMetricsForMethod } from "../client/src/api/results-dto.js";
import type { ResultsSourceDto } from "../client/src/api/results-dto.js";
import { defaultFigureSettings } from "../client/src/components/product/figure-ui-model.js";
import { decodeFigureSettings } from "../client/src/api/figure-dto.js";

const method = {
  schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0",
  variables: { subject: null, outcome: "score", predictors: ["dose", "age"] },
  missing: "complete_cases", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { score: [], dose: [], age: [] },
    dictionary: { score: { meaning: "Outcome score", unit: "points" }, dose: { meaning: "Dose", unit: "mg" }, age: { meaning: "Age", unit: "years" } },
    observationUnit: "person", sampleUnit: "person" },
  independence: { design: "independent", rationale: "One observation per participant" },
  algorithm: "sestina-ols-hc3/1.0.0",
} as const;

describe("OLS Research Room contracts", () => {
  it("starts new coefficient figures with an explicit manuscript-readable layout while accepting frozen legacy settings", () => {
    const source = { sourceId: "a".repeat(64), method: decodeAnalysisMethod(method) } as ResultsSourceDto;
    const settings = defaultFigureSettings(source, false);
    expect(settings.layoutVersion).toBe("ols-publication/1");
    expect(decodeFigureSettings(settings).layoutVersion).toBe("ols-publication/1");
    const { layoutVersion, ...legacy } = settings;
    expect(layoutVersion).toBe("ols-publication/1");
    expect(decodeFigureSettings(legacy).layoutVersion).toBeUndefined();
  });
  it("decodes explicit ordered multi-column mappings and exposes coefficient metrics", () => {
    const decoded = decodeAnalysisMethod(method);
    expect(decoded.id).toBe("ols-hc3");
    expect(resultsMetricsForMethod(decoded)).toContain("coefficient");
    expect(resultsMetricsForMethod(decoded)).not.toContain("mean");
  });
  it("rejects duplicated predictors, unannotated fields and accidental transforms", () => {
    expect(() => decodeAnalysisMethod({ ...method, variables: { ...method.variables, predictors: ["dose", "dose"] } })).toThrow();
    expect(() => decodeAnalysisMethod({ ...method, preparation: { ...method.preparation, dictionary: { score: { meaning: "Score", unit: "points" } } } })).toThrow();
    expect(() => decodeAnalysisMethod({ ...method, transform: "standardize" })).toThrow();
  });
  it("accepts explicitly declared missing markers for the optional subject without treating it as a numeric predictor", () => {
    const candidate={...method,variables:{...method.variables,subject:"person_id"},preparation:{...method.preparation,missingMarkers:{...method.preparation.missingMarkers,person_id:["unknown"]}}};
    const decoded=decodeAnalysisMethod(candidate);
    expect(decoded.variables.subject).toBe("person_id");
    expect(() => decodeAnalysisMethod({...candidate,preparation:{...candidate.preparation,missingMarkers:{...candidate.preparation.missingMarkers,unselected:["NA"]}}})).toThrow();
  });
  it("uses exact model and term identity rather than metric and null group", () => {
    const base = { id: "b", sourceId: "s", metric: "coefficient", group: null, rawValue: 1, displayValue: "1" };
    const a = resultsBindingRowKey({ ...base, termId: "field:dose", modelId: "model-a" });
    expect(a).not.toBe(resultsBindingRowKey({ ...base, termId: "field:age", modelId: "model-a" }));
    expect(a).not.toBe(resultsBindingRowKey({ ...base, termId: "field:dose", modelId: "model-b" }));
  });
});
