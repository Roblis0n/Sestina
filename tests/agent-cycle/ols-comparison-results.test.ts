import { describe, expect, it } from "vitest";
import { kernelHash } from "@sestina/research";
import { calibrateOlsComparisonAuthorBlock, type ManuscriptBlock } from "../../packages/research/src/kernel/manuscript.js";
import { parseManuscriptMarkdown } from "@sestina/core";
import { buildOlsComparison, buildResultsBindings, compareOlsSampleRecords, parseResultsSourceProjection, resultsSourceId, resultsOlsComparisonMarkdown } from "../../packages/research/src/kernel/results.js";
import { decodeOlsComparisonPreview, decodeResults } from "../../apps/research-room/client/src/api/results-dto.js";

const digest = kernelHash("shared material");
const input = { artifactId: "artifact", revisionId: "revision", digest, originalDigest: digest, parser: "synthetic-json/1" };
const id = { ...input, inputSnapshotDigest: digest, format: "json" };
const source = (name: string, predictors: string[], overrides?: { unit?: string; special?: "unavailable" | "underflow" | "not_estimable" | "rank_deficient" }) => {
  const dictionary = Object.fromEntries(["y", ...predictors].map(field => [field, { meaning: field === "y" ? "Outcome" : field === "x" ? "Exposure" : "Control", unit: field === "y" ? "points" : field === "x" ? (overrides?.unit ?? "hours") : "years" }]));
  const method = { schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0", variables: { subject: null, outcome: "y", predictors }, missing: "complete_cases", duplicates: "keep_all", seed: 0,
    preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: Object.fromEntries(["y", ...predictors].map(field => [field, []])), dictionary, observationUnit: "person", sampleUnit: "person" }, independence: { design: "independent", rationale: "Researcher judgment." }, algorithm: "sestina-ols-hc3/1.0.0" };
  const coefficients = ["intercept", ...predictors.map(field => `field:${field}`)].map(termId => ({ termId, estimate: 1, estimateReason: null, standardError: .2, t: 5, pTwoSided: .05, log10PTwoSided: -1.301, pValueStatus: "available", ci95: { lower: .5, upper: 1.5 }, inferenceReason: null }));
  const x = coefficients.find(term => term.termId === "field:x");
  if (x && overrides?.special === "underflow") Object.assign(x, { pTwoSided: null, log10PTwoSided: -420, pValueStatus: "underflow" });
  if (x && overrides?.special === "unavailable") Object.assign(x, { estimate: null, estimateReason: "representation_unavailable", representationUnavailable: ["estimate"] });
  if (x && overrides?.special === "not_estimable") Object.assign(x, { standardError: null, t: null, pTwoSided: null, log10PTwoSided: null, pValueStatus: "not_estimable", ci95: { lower: null, upper: null }, inferenceReason: "near_unit_leverage" });
  const k = predictors.length + 1;
  const statistics = { schemaVersion: "1.0.0", methodId: "ols-hc3", methodVersion: "1.0.0", inputRows: 10, processedRows: 10, unprocessedRows: 0, excludedRows: 2, ols: { schemaVersion: "1.0.0", algorithm: "sestina-ols-hc3/1.0.0", status: "estimable", reason: null, n: 8, k, degreesOfFreedom: 8 - k, rSquared: .6, adjustedRSquared: .4, fitUndefinedReason: null, coefficients, covariance: Array.from({length:k}, (_,i) => Array.from({length:k}, (_,j) => i === j ? .04 : 0)), covarianceUndefinedReason: null } };
  if (overrides?.special === "rank_deficient") {
    coefficients.forEach(item => Object.assign(item, { estimate: null, estimateReason: "rank_deficient", standardError: null, t: null, pTwoSided: null, log10PTwoSided: null, pValueStatus: "not_estimable", ci95: { lower: null, upper: null }, inferenceReason: null }));
    Object.assign(statistics.ols, { status: "not_estimable", reason: "rank_deficient", degreesOfFreedom: null, rSquared: null, adjustedRSquared: null, fitUndefinedReason: "not_estimable", covariance: null, covarianceUndefinedReason: "not_estimable" });
  }
  const ref = { schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId: name, jobAttemptId: `job-${name}`, ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1, executionIdentity: kernelHash(name), manifestDigest: kernelHash(`${name}-manifest`), inputSnapshotDigest: digest, methodDigest: kernelHash(method), input, output: { candidateId: `output-${name}`, name: "statistics.json", digest: kernelHash(statistics), bytes: 100 } };
  return parseResultsSourceProjection({ sourceId: resultsSourceId(ref), ref, status: "completed", method, preparationCommitment: { version: "1.0.0", confirmationDigest: kernelHash(`${name}-confirm`), sourceDigest: digest, snapshotDigest: kernelHash(`${name}-snapshot`) }, dataDictionary: {}, statistics, coverage: { inputRows: 10, processedRows: 10, unprocessedRows: 0 }, notes: [] });
};
const eight = [1,2,3,4,5,6,7,8];

describe("two OLS results with explicit source and sample identity", () => {
  it("distinguishes equal n from equal source records, and compares different model variables on the same records", () => {
    expect(compareOlsSampleRecords(id, id, eight, [1,2,3,4,5,6,7,9])).toMatchObject({ status: "different", leftN: 8, rightN: 8, commonN: 7, leftOnlyN: 1, rightOnlyN: 1 });
    expect(compareOlsSampleRecords(id, id, eight, [...eight].reverse())).toMatchObject({ status: "same", commonN: 8, leftOnlyN: 0, rightOnlyN: 0 });
    expect(compareOlsSampleRecords(id, {...id, revisionId: "other"}, eight, eight)).toMatchObject({ status: "unproven", commonN: null });
    expect(() => compareOlsSampleRecords(id, id, [1,1], [1,2])).toThrow();
  });
  it("binds every cell to its exact output and separates absent fields from conflicted units", () => {
    const left = source("left", ["x"]), right = source("right", ["x", "z"]);
    const relation = compareOlsSampleRecords(id, id, eight, eight);
    const table = buildOlsComparison([left, right], ["基础模型", "控制模型"], relation);
    expect(table).toMatchObject({ type: "ols-model-comparison", version: "1.0.0", sampleRelation: { status: "same" } });
    const x = table.rows.find(row => row.termId === "field:x" && row.metric === "coefficient");
    expect(x?.cells[0]).toMatchObject({ sourceId: left.sourceId, runId: left.ref.runId, output: left.ref.output, termId: "field:x", metric: "coefficient", status: "available" });
    expect(x?.cells[1]).toMatchObject({ sourceId: right.sourceId, runId: right.ref.runId, output: right.ref.output, status: "available" });
    const z = table.rows.find(row => row.termId === "field:z" && row.metric === "coefficient");
    expect(z?.cells[0].status).toBe("not_in_model");
    expect(z?.cells[1].status).toBe("available");
    expect(resultsOlsComparisonMarkdown(table)).toContain("未纳入 / Not included");
    const conflicting = buildOlsComparison([left, source("other", ["x"], { unit: "days" })], ["左", "右"], relation);
    const conflictingRows = conflicting.rows.filter(row => row.termId === "field:x" && row.metric === "coefficient");
    expect(conflictingRows).toHaveLength(2);
    expect(conflictingRows.some(row => row.cells.some(cell => cell.status === "mapping_conflict"))).toBe(true);
  });
  it("requires two distinguishable column labels", () => {
    const relation = compareOlsSampleRecords(id, id, eight, eight);
    expect(() => buildOlsComparison([source("left", ["x"]), source("right", ["x"])], ["模型", " 模型 "], relation)).toThrow();
  });
  it("keeps a rank-deficient model visible as not estimable", () => {
    const sources = [source("left", ["x"], { special: "rank_deficient" }), source("right", ["x", "z"])];
    const table = buildOlsComparison(sources as [typeof sources[number], typeof sources[number]], ["L", "R"], compareOlsSampleRecords(id, id, eight, eight));
    expect(table.rows.find(row => row.termId === "field:x" && row.metric === "standardError")?.cells[0]).toMatchObject({ status: "not_estimable", reason: "rank_deficient" });
    expect(() => decodeOlsComparisonPreview({ comparison: table, sources })).not.toThrow();
    const metrics = ["coefficient", "standardError", "ci95Lower", "ci95Upper", "pTwoSided", "effectiveRows", "rSquared", "adjustedRSquared"] as const;
    expect(() => decodeResults({ format: "sestina-results-draft", schemaVersion: "1.0.0", runId: "left", candidateId: "draft", draftId: "saved", version: 1, previewHash: digest, sources, conditions: [], bindings: sources.flatMap(item => buildResultsBindings(item, metrics, [])), blocks: [], markdown: "", adopted: [], olsComparison: table })).not.toThrow();
  });
  it("renders inference, representation and probability underflow as different states", () => {
    const relation = compareOlsSampleRecords(id, id, eight, eight);
    const cases = [["unavailable", "coefficient", "representation_unavailable"], ["underflow", "pTwoSided", "probability_underflow"], ["not_estimable", "standardError", "not_estimable"]] as const;
    for (const [special, metric, status] of cases) {
      const sources = [source("left", ["x"], {special}), source("right", ["x"])] as const;
      const table = buildOlsComparison(sources, ["L", "R"], relation);
      const cell = table.rows.find(row => row.termId === "field:x" && row.metric === metric)?.cells[0];
      expect(cell?.status).toBe(status);
      expect(cell?.display).not.toBe("0");
      const metrics = ["coefficient", "standardError", "ci95Lower", "ci95Upper", "pTwoSided", "effectiveRows", "rSquared", "adjustedRSquared"] as const;
      const view = { format: "sestina-results-draft", schemaVersion: "1.0.0", runId: "left", candidateId: "draft", draftId: "saved", version: 1, previewHash: digest, sources, conditions: [], bindings: sources.flatMap(item => buildResultsBindings(item, metrics, [])), blocks: [], markdown: "", adopted: [], olsComparison: table };
      expect(() => decodeResults(view)).not.toThrow();
    }
  });
  it("preserves literal Markdown punctuation and backslash before pipe in native table headers", () => {
    const relation = compareOlsSampleRecords(id, id, eight, eight);
    const label = "A\\|B [group] <tag> $ ~ ` * _";
    const table = buildOlsComparison([source("left", ["x"]), source("right", ["x"])], [label, "Other"], relation);
    const parsed = parseManuscriptMarkdown(resultsOlsComparisonMarkdown(table));
    expect(parsed.warnings).toEqual([]);
    const node = parsed.nodes.find(item => item.type === "table");
    if (!node) throw Error("table_missing");
    expect(node.header).toHaveLength(4);
    expect(node.header[2]?.map(item => item.type === "text" ? item.text : "").join("")).toBe(label);
  });
  it("preserves affected author wording while requiring calibration after one column changes", () => {
    const block = { kind: "prose", text: "Author interpretation", basis: "author_claim", resultSources: [{ sourceId: "old" }], resultMaterialRef: { artifactId: "artifact", revisionId: "old-revision" }, bindingStatus: "unverified", updateStatus: "current" } as unknown as ManuscriptBlock;
    const changed = calibrateOlsComparisonAuthorBlock(block, [{ artifactId: "artifact", revisionId: "old-revision", sourceId: "old" }]);
    expect(changed).toMatchObject({ text: block.text, bindingStatus: "needs_calibration", updateStatus: "needs_calibration", resultSources: block.resultSources });
    expect(calibrateOlsComparisonAuthorBlock(block, [{ artifactId: "artifact", revisionId: "old-revision", sourceId: "other" }])).toBe(block);
  });
  it("rejects comparison projections with mismatched source identity or cell bindings", () => {
    const sources = [source("left", ["x"]), source("right", ["x", "z"])];
    const table = buildOlsComparison(sources as [typeof sources[number], typeof sources[number]], ["L", "R"], compareOlsSampleRecords(id, id, eight, eight));
    expect(() => decodeOlsComparisonPreview({ comparison: table, sources })).not.toThrow();
    const wrongRef = structuredClone({ comparison: table, sources });
    const firstRef = wrongRef.sources[0]; if (!firstRef) throw Error("source_missing");
    firstRef.ref.runId = "forged-run";
    expect(() => decodeOlsComparisonPreview(wrongRef)).toThrow();
    const wrongMethod = structuredClone({ comparison: table, sources });
    const firstMethod = wrongMethod.sources[0]; if (!firstMethod) throw Error("source_missing");
    const method = firstMethod.method;
    if (method.id !== "ols-hc3") throw Error("not_ols");
    const field = method.preparation.dictionary.x; if (!field) throw Error("field_missing");
    field.meaning = "Different meaning";
    expect(() => decodeOlsComparisonPreview(wrongMethod)).toThrow();
    const wrongPreviewCell = structuredClone({ comparison: table, sources }), previewRow = wrongPreviewCell.comparison.rows.find(item => item.metric === "coefficient");
    if (!previewRow) throw Error("row_missing");
    previewRow.cells[0].display = "999";
    expect(() => decodeOlsComparisonPreview(wrongPreviewCell)).toThrow();
    const wrongExtra = structuredClone({ comparison: table, sources }), extraSource = wrongExtra.sources[0];
    if (!extraSource) throw Error("source_missing");
    Object.assign(extraSource, { unexpected: true });
    expect(() => decodeOlsComparisonPreview(wrongExtra)).toThrow();
    const metrics = ["coefficient", "standardError", "ci95Lower", "ci95Upper", "pTwoSided", "effectiveRows", "rSquared", "adjustedRSquared"] as const;
    const bindings = sources.flatMap(item => buildResultsBindings(item, metrics, []));
    const view = { format: "sestina-results-draft", schemaVersion: "1.0.0", runId: "left", candidateId: "draft", draftId: "saved", version: 1, previewHash: digest, sources, conditions: [], bindings, blocks: [], markdown: "", adopted: [], olsComparison: table };
    expect(() => decodeResults(view)).not.toThrow();
    const wrongBinding = structuredClone(view);
    const row = wrongBinding.olsComparison.rows.find(item => item.termId === "field:x" && item.metric === "coefficient");
    if (!row) throw Error("row_missing");
    row.cells[0].bindingId = row.cells[1].bindingId;
    expect(() => decodeResults(wrongBinding)).toThrow();
    const wrongDisplay = structuredClone(view);
    const displayedRow = wrongDisplay.olsComparison.rows[0]; if (!displayedRow) throw Error("row_missing");
    displayedRow.cells[0].display = "999";
    expect(() => decodeResults(wrongDisplay)).toThrow();
    const wrongUnit = structuredClone(view), unitRow = wrongUnit.olsComparison.rows[0];
    if (!unitRow) throw Error("row_missing");
    unitRow.unit = "forged unit";
    expect(() => decodeResults(wrongUnit)).toThrow();
    const unknown = structuredClone(view);
    const unknownRow = unknown.olsComparison.rows[0]; if (!unknownRow) throw Error("row_missing");
    Object.assign(unknownRow.cells[0], { unexpected: true });
    expect(() => decodeResults(unknown)).toThrow();
  });
});
