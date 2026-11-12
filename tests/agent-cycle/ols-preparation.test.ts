import { describe, expect, it } from "vitest";
import { parseAnalysisMethod, prepareAnalysisData, kernelHash } from "@sestina/research";

const method = {
  schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0",
  variables: { subject: "person", outcome: "y", predictors: ["x", "z"] },
  missing: "complete_cases", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { y: ["NA"], x: ["."], z: ["NA"] },
    dictionary: { y: { meaning: "Outcome", unit: "points" }, x: { meaning: "Age", unit: "years" }, z: { meaning: "Indicator", unit: null } },
    observationUnit: "observation", sampleUnit: "person" },
  independence: { design: "independent", rationale: "Separate observations by design." },
  algorithm: "sestina-ols-hc3/1.0.0",
};
const rows = [
  { person: "a", y: 10, x: 2, z: 0 },
  { person: "a", y: 10, x: 2, z: 0 },
  { person: "b", y: "NA", x: ".", z: 1 },
  { person: "c", y: 4, x: 2, z: "NA" },
  { person: null, y: 5, x: 3, z: 1 },
];

describe("OLS multi-column preparation", () => {
  it("records per-field missingness, overlapping joint exclusions and retained duplicates with source locations", () => {
    const prepared = prepareAnalysisData(JSON.stringify(rows), "json", parseAnalysisMethod(method));
    expect(prepared.status).toBe("ready");
    expect(prepared.ols).toMatchObject({
      fields: ["y", "x", "z"],
      originalRecords: 5, jointExcludedRows: 2, validRows: 3, duplicateCandidateCount: 1,
      missingByField: { y: 1, x: 1, z: 1 },
      excludedRows: [{ sourceRecord: 3, missingFields: ["y", "x"] }, { sourceRecord: 4, missingFields: ["z"] }],
      completeRows: [{ sourceRecord: 1, subject: "a", y: 10, x: [2, 0] }, { sourceRecord: 2, subject: "a", y: 10, x: [2, 0] }, { sourceRecord: 5, subject: null, y: 5, x: [3, 1] }],
      subjectCheck: { status: "informational", missingRows: 1, duplicateRows: 1 },
    });
    expect(prepared.retainedRows).toEqual([]);
    expect(prepared.snapshotDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("refuses malformed or non-finite values even on a row excluded for another field", () => {
    const bad = [...rows, { person: "d", y: "NA", x: "2oops", z: "1e999" }];
    const prepared = prepareAnalysisData(JSON.stringify(bad), "json", parseAnalysisMethod(method));
    expect(prepared.status).toBe("invalid");
    expect(prepared.confirmationDigest).toBeNull();
    expect(prepared.failureLocations).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceRecord: 6, field: "x", reason: "invalid_numeric" }),
      expect.objectContaining({ sourceRecord: 6, field: "z", reason: "non_finite_numeric" }),
    ]));
    const idUnderflow = prepareAnalysisData('[{"person":1e-999,"y":1,"x":2,"z":0}]', "json", parseAnalysisMethod(method));
    expect(idUnderflow.failureLocations).toContainEqual({sourceRecord:1,field:"person",reason:"numeric_underflow"});
  });

  it("binds source, variable order, dictionary, missing rules and design judgment", () => {
    const text = JSON.stringify(rows), base = prepareAnalysisData(text, "json", parseAnalysisMethod(method));
    const variants = [
      { ...method, variables: { ...method.variables, predictors: ["z", "x"] } },
      { ...method, preparation: { ...method.preparation, missingMarkers: { ...method.preparation.missingMarkers, x: [".", "NA"] } } },
      { ...method, preparation: { ...method.preparation, dictionary: { ...method.preparation.dictionary, x: { meaning: "Age", unit: "months" } } } },
      { ...method, independence: { ...method.independence, rationale: "Other judgment." } },
    ];
    for (const variant of variants) expect(prepareAnalysisData(text, "json", parseAnalysisMethod(variant)).confirmationDigest).not.toBe(base.confirmationDigest);
    expect(prepareAnalysisData(JSON.stringify([...rows, rows[0]]), "json", parseAnalysisMethod(method)).confirmationDigest).not.toBe(base.confirmationDigest);
    expect(kernelHash(parseAnalysisMethod(method))).toBe(kernelHash(parseAnalysisMethod(structuredClone(method))));
  });

  it("rejects ambiguous fields, implicit coding, invalid rules and unbounded predictor lists", () => {
    expect(() => parseAnalysisMethod({ ...method, variables: { ...method.variables, predictors: ["x", "x"] } })).toThrow();
    expect(() => parseAnalysisMethod({ ...method, variables: { ...method.variables, predictors: ["y"] } })).toThrow();
    expect(() => parseAnalysisMethod({ ...method, variables: { ...method.variables, predictors: Array.from({ length: 9 }, (_, i) => `x${i}`) } })).toThrow();
    expect(() => parseAnalysisMethod({ ...method, duplicates: "subject_group_value_keep_first" })).toThrow();
    expect(() => parseAnalysisMethod({ ...method, weights: "x" })).toThrow();
    expect(() => parseAnalysisMethod({ ...method, variables: { ...method.variables, transform: "log" } })).toThrow();
    expect(() => parseAnalysisMethod({ ...method, preparation: { ...method.preparation, standardize: true } })).toThrow();
    expect(() => parseAnalysisMethod({ ...method, preparation: { ...method.preparation, dictionary: { ...method.preparation.dictionary, x: { meaning: "Age", unit: "years", coding: "categorical" } } } })).toThrow();
    expect(() => parseAnalysisMethod({ ...method, independence: { ...method.independence, cluster: "person" } })).toThrow();
    expect(() => parseAnalysisMethod({ ...method, preparation: { ...method.preparation, dictionary: { ...method.preparation.dictionary, x: { meaning: "", unit: "years" } } } })).toThrow();
    expect(prepareAnalysisData('[{"person":"a","y":1,"x":"male","z":1}]', "json", parseAnalysisMethod(method)).status).toBe("invalid");
  });
});
