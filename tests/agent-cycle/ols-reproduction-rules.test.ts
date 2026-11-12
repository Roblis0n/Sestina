import { describe, expect, it } from "vitest";
import {
  compareOlsReproductionTarget, kernelHash, parseReproductionContract,
  parseResultsSourceProjection, resultsOlsModelId, resultsSourceId,
  type ReproductionContract, type ReproductionTarget,
} from "@sestina/research";

const digest = kernelHash("synthetic");
const quote = "Synthetic technical fixture: βx 2, βz 3, n 8, SE 0.2, t 5, p < 0.05, p = 1e-400, CI [0.5, 1.5]";
const paperSource = { ref: { schemaVersion: "1.0.0", projectId: `rprj_${"0".repeat(26)}`, artifactId: `rart_${"0".repeat(26)}`, revisionId: `rrev_${"0".repeat(26)}`, digest, originalDigest: digest, fragmentId: "fragment", locator: { kind: "text", start: 0, end: quote.length }, availability: "parsed", permissionVersion: 1 }, start: 0, end: quote.length, quote };
const method = { schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0", variables: { subject: null, outcome: "y", predictors: ["x", "z"] }, missing: "complete_cases", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { y: [], x: [], z: [] }, dictionary: { y: { meaning: "Outcome", unit: "points" }, x: { meaning: "Exposure", unit: "hours" }, z: { meaning: "Age", unit: "years" } }, observationUnit: "person", sampleUnit: "person" }, independence: { design: "independent", rationale: "Synthetic test" }, algorithm: "sestina-ols-hc3/1.0.0" };
function makeSource(runId: string, underflow = false) {
  const coefficients = ["intercept", "field:x", "field:z"].map((termId, i) => ({ termId, estimate: i + 1, estimateReason: null, standardError: 0.2, t: 5, pTwoSided: underflow && i === 1 ? null : 0.05, log10PTwoSided: underflow && i === 1 ? -400 : Math.log10(0.05), pValueStatus: underflow && i === 1 ? "underflow" : "available", ci95: { lower: 0.5, upper: 1.5 }, inferenceReason: null }));
  const statistics = { schemaVersion: "1.0.0", methodId: "ols-hc3", methodVersion: "1.0.0", inputRows: 10, processedRows: 10, unprocessedRows: 0, excludedRows: 2, ols: { schemaVersion: "1.0.0", algorithm: "sestina-ols-hc3/1.0.0", status: "estimable", reason: null, n: 8, k: 3, degreesOfFreedom: 5, rSquared: 0.6, adjustedRSquared: 0.4, fitUndefinedReason: null, coefficients, covariance: [[0.04,0,0],[0,0.04,0],[0,0,0.04]], covarianceUndefinedReason: null } };
  const ref = { schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId, jobAttemptId: `job-${runId}`, ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1, executionIdentity: kernelHash(runId), manifestDigest: digest, inputSnapshotDigest: digest, methodDigest: kernelHash(method), input: { artifactId: "artifact", revisionId: "revision", digest, originalDigest: digest, parser: "synthetic-json/1" }, output: { candidateId: `output-${runId}`, name: "statistics.json", digest: kernelHash(statistics), bytes: 100 } };
  return parseResultsSourceProjection({ sourceId: resultsSourceId(ref), ref, status: "completed", method, preparationCommitment: { version: "1.0.0", confirmationDigest: digest, sourceDigest: digest, snapshotDigest: digest }, dataDictionary: {}, statistics, coverage: { inputRows: 10, processedRows: 10, unprocessedRows: 0 }, notes: [] });
}
const source = makeSource("chosen");
const paper = { source: paperSource, tableLocator: "Table 2", modelColumn: "Model A", outcome: { name: "score", definition: "Outcome", unit: "points", localField: "y" }, predictors: [{ name: "exposure", definition: "Exposure", unit: "hours", localField: "x", role: "predictor" }, { name: "age", definition: "Age", unit: "years", localField: "z", role: "control" }], intercept: "included", weights: "none", sample: "Authors report adults; records unavailable", missing: "complete_cases", estimator: "ols", covariance: "hc3", tails: "two-sided", confidenceLevel: 0.95, referenceDistribution: "student-t", degreesOfFreedom: "n-k" };
function target(termId: string | null, metric: string, value: number | null, unit: string, extra: Record<string, unknown> = {}) {
  return { id: `${termId ?? "model"}-${metric}`, kind: "numeric", source: paperSource, manualLocator: "Table 2", metric, definition: "Synthetic estimate", sample: "Authors report adults", reportedText: String(value), value, unit, precision: "explicit", requiredData: [], requiredCode: [], missing: [], mapping: null, olsMapping: { termId, metric }, reportedValueKind: "exact", rule: { kind: "absolute", absolute: 0.001, reason: "Synthetic check" }, ...extra } as unknown as ReproductionTarget;
}
function contract(targets = [target("field:x", "coefficient", 2, "points / hours")]) {
  return { schemaVersion: "ols-reproduction/1.0.0", title: "Synthetic technical verification", dataOrigin: "synthetic_demo", dataOriginNote: "", conditions: "", confirmed: true, workflow: null, patch: null, targets, ols: { paper: structuredClone(paper), selection: { kind: "result", sourceRef: source.ref, modelId: resultsOlsModelId(source) } } } as unknown as ReproductionContract;
}
const compare = (t: ReproductionTarget, c: ReproductionContract = contract([t]), s = source) => compareOlsReproductionTarget(t, c, s);

describe("OLS-specific paper reproduction", () => {
  it("can freeze every supported metric for eight predictors plus the intercept and three model metrics",()=>{
    const terms=["intercept",...Array.from({length:8},(_,index)=>`field:x${index}`)];
    const metrics=["coefficient","standardError","tStatistic","degreesOfFreedom","pTwoSided","ci95Lower","ci95Upper"];
    const targets=[...terms.flatMap(term=>metrics.map(metric=>target(term,metric,2,"dimensionless"))),...['effectiveRows','rSquared','adjustedRSquared'].map(metric=>target(null,metric,2,"dimensionless"))];
    expect(targets).toHaveLength(66);
    expect(parseReproductionContract(contract(targets)).targets).toHaveLength(66);
    expect(()=>parseReproductionContract(contract(Array.from({length:129},(_,index)=>({...targets[0],id:`target-${index}`} as ReproductionTarget))))).toThrow();
  });
  it("strictly parses a separate contract and rejects wrong term/metric pairs or a generic conversion", () => {
    expect(parseReproductionContract(contract())).toEqual(contract());
    expect(() => parseReproductionContract({ ...contract(), targets: [target(null, "coefficient", 2, "points")] })).toThrow();
    expect(() => parseReproductionContract({ ...contract(), targets: [target("field:x", "effectiveRows", 8, "records")] })).toThrow();
    expect(() => parseReproductionContract({ ...contract(), targets: [{ ...target("field:x", "coefficient", 2, "points / hours"), conversion: { scale: 1, offset: 0 } }] })).toThrow();
    const extraRule = target("field:x", "coefficient", 2, "points / hours", { rule: { kind: "absolute", absolute: 0.01, relative: 0.5, reason: "Ambiguous extra rule" } });
    expect(() => parseReproductionContract({ ...contract(), targets: [extraRule] })).toThrow();
    const otherRevision = { ...paperSource, ref: { ...paperSource.ref, revisionId: `rrev_${"1".repeat(26)}` } };
    expect(() => parseReproductionContract({ ...contract(), targets: [target("field:x", "coefficient", 2, "points / hours", { source: otherRevision })] })).toThrow();
  });
  it("uses exact source, model, term and metric while preserving unproven paper sample", () => {
    const x = target("field:x", "coefficient", 2, "points / hours"), z = target("field:z", "coefficient", 3, "points / years"), n = target(null, "effectiveRows", 8, "records");
    expect(compare(x)).toMatchObject({ actual: 2, numericJudgment: "within_tolerance", conditions: { sample: "unproven" }, binding: { sourceId: source.sourceId, termId: "field:x", modelId: resultsOlsModelId(source) } });
    expect(compare(z)).toMatchObject({ actual: 3, binding: { termId: "field:z" } });
    expect(compare(n)).toMatchObject({ actual: 8, binding: { metric: "effectiveRows" } });
    expect(compare(x, contract([x]), makeSource("other"))).toMatchObject({ judgment: "mapping_uncertain", conditions: { identity: "mismatch" } });
    expect(compare(target("field:absent", "coefficient", 3, "points / years"))).toMatchObject({ valueStatus: "not_in_model" });
  });
  it("separates point-estimate conditions from HC3 inference and rejects incorrect units", () => {
    const x = target("field:x", "coefficient", 2, "points / hours"), se = target("field:x", "standardError", 0.2, "points / hours");
    const c = contract([x, se]); if (!c.ols) throw Error("ols missing"); c.ols.paper.covariance = "classical";
    expect(compare(x, c)).toMatchObject({ numericJudgment: "within_tolerance", conditions: { inference: "not_required" } });
    expect(compare(se, c)).toMatchObject({ numericJudgment: "within_tolerance", judgment: "scope_uncertain", conditions: { inference: "mismatch" } });
    expect(compare(target("field:x", "coefficient", 2, "points / days"))).toMatchObject({ judgment: "unit_uncertain" });
    const t = target("field:x", "tStatistic", 5, "dimensionless"), differentDf = contract([t]);
    if (!differentDf.ols) throw Error("ols missing");
    differentDf.ols.paper.degreesOfFreedom = "other";
    expect(compare(t, differentDf)).toMatchObject({ numericJudgment: "within_tolerance", conditions: { inference: "mismatch" } });
  });
  it("requires a real precision rule and compares underflow thresholds without treating null as zero", () => {
    const p = target("field:x", "pTwoSided", null, "dimensionless", { reportedText: "p < 0.05", reportedValueKind: "threshold", rule: { kind: "interval", lower: 0, upper: 0.05, lowerInclusive: true, upperInclusive: false, reason: "Reported threshold" } });
    const tiny = makeSource("tiny", true), c = contract([p]); if (!c.ols) throw Error("ols missing"); c.ols.selection = { kind: "result", sourceRef: tiny.ref, modelId: resultsOlsModelId(tiny) };
    expect(compare(p, c, tiny)).toMatchObject({ actual: null, valueStatus: "probability_underflow", log10Probability: -400, numericJudgment: "within_tolerance" });
    const wrong = target("field:x", "pTwoSided", null, "dimensionless", { ...p, rule: { kind: "interval", lower: 0, upper: 0.01, lowerInclusive: true, upperInclusive: false, reason: "Different threshold" } });
    expect(compare(wrong, c, tiny).numericJudgment).toBe("rule_unconfirmed");
    const misleadingZero = target("field:x", "pTwoSided", 0, "dimensionless", { reportedText: "p = 1e-400" });
    expect(compare(misleadingZero, c, tiny)).toMatchObject({ numericJudgment: "rule_unconfirmed", comparisonReason: "reported_value_not_in_text" });
    const wrongEndpoint = target("field:x", "ci95Lower", 1.5, "points / hours", { reportedText: "CI [0.5, 1.5]" });
    expect(compare(wrongEndpoint)).toMatchObject({ numericJudgment: "rule_unconfirmed", comparisonReason: "reported_interval_endpoint_mismatch" });
    expect(compare({ ...target("field:x", "coefficient", 2, "points / hours"), reportedValueKind: "rounded", precision: null }).numericJudgment).toBe("rule_unconfirmed");
  });
  it("does not treat a number absent from the verified paper quote as a reported paper value", () => {
    const invented = target("field:x", "coefficient", 9, "points / hours");
    expect(compare(invented)).toMatchObject({ judgment: "missing_material", comparisonReason: "reported_text_not_in_quote" });
    const mistranscribed = target("field:x", "coefficient", 9, "points / hours", { reportedText: "2" });
    expect(compare(mistranscribed)).toMatchObject({ numericJudgment: "rule_unconfirmed", comparisonReason: "reported_value_not_in_text" });
  });
});
