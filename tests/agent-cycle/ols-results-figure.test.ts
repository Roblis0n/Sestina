import { describe, expect, it } from "vitest";
import {
  buildFigurePlotData,
  buildResultsBindings,
  createFigureSpec,
  compareReproductionTarget,
  kernelHash,
  parseResultsSourceProjection,
  renderFigureSvg,
  resultsOlsModelChange,
  resultsBindingTargetKey,
  resultsSourceId,
  resultsTableMarkdown,
  parseManuscriptDocument,
  renderManuscriptMarkdown,
} from "@sestina/research";
import { createManuscriptExportProjection } from "@sestina/core";
import { decorateManuscriptHandoffMarkdown, parseExternalManuscriptSnapshot, wrapManuscriptHandoffBlock } from "../../packages/core/src/manuscript-external-format.js";
import { decodeResultsSources } from "../../apps/research-room/client/src/api/results-dto.js";
import { decodeFigurePreviewResult, decodeFigureSettings } from "../../apps/research-room/client/src/api/figure-dto.js";

// Contract-level synthetic output: a production Results source is independently
// revalidated against the exact prepared data and managed execution by Core.
const method = {
  schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0",
  variables: { subject: null, outcome: "score", predictors: ["hours", "age"] },
  missing: "complete_cases", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { score: [], hours: [], age: [] },
    dictionary: { score: { meaning: "Observed score", unit: "points" }, hours: { meaning: "Duration", unit: "hours" }, age: { meaning: "Age", unit: "years" } },
    observationUnit: "person", sampleUnit: "person" },
  independence: { design: "independent", rationale: "Researcher judged the observations independent." },
  algorithm: "sestina-ols-hc3/1.0.0",
} as const;
const term = (termId: string, estimate: number, standardError: number, lower: number, upper: number) => ({
  termId, estimate, estimateReason: null, standardError, t: estimate / standardError,
  pTwoSided: 0.1, log10PTwoSided: -1, pValueStatus: "available",
  ci95: { lower, upper }, inferenceReason: null,
});
const statistics = { schemaVersion: "1.0.0", methodId: "ols-hc3", methodVersion: "1.0.0", inputRows: 10, processedRows: 10, unprocessedRows: 0, excludedRows: 2,
  ols: { schemaVersion: "1.0.0", algorithm: "sestina-ols-hc3/1.0.0", status: "estimable", reason: null, n: 8, k: 3, degreesOfFreedom: 5,
    rSquared: 0.6, adjustedRSquared: 0.44, fitUndefinedReason: null, covariance: [[0.25, 0, 0], [0, 0.16, 0], [0, 0, 0.04]], covarianceUndefinedReason: null,
    coefficients: [term("intercept", 3, 0.5, 2, 4), term("field:hours", 2, 0.4, 1, 3), term("field:age", -0.5, 0.2, -1, 0)] } };
const digest = kernelHash("input");
const ref = { schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId: "run", jobAttemptId: "job", ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1,
  executionIdentity: kernelHash("execution"), manifestDigest: kernelHash("manifest"), inputSnapshotDigest: digest, methodDigest: kernelHash(method),
  input: { artifactId: "artifact", revisionId: "revision", digest, originalDigest: digest, parser: "json/1" },
  output: { candidateId: "candidate", name: "statistics.json", digest: kernelHash(statistics), bytes: 100 } };
const rawSource = { sourceId: resultsSourceId(ref), ref, status: "completed", method,
  preparationCommitment: { version: "1.0.0", confirmationDigest: kernelHash("confirm"), sourceDigest: digest, snapshotDigest: kernelHash("snapshot") },
  dataDictionary: {}, statistics, coverage: { inputRows: 10, processedRows: 10, unprocessedRows: 0 }, notes: [] };
const settings = { sourceId: rawSource.sourceId, metric: "coefficient", termId: "field:hours", groups: [{ identity: { kind: "overall" }, label: "ignored" }],
  showSampleStandardDeviation: false, precision: 3, title: "Hours coefficient", caption: "", altText: "Hours coefficient and 95% HC3 interval", authorExplanation: "" };

describe("OLS Results term and model identity", () => {
  it("binds each coefficient and interval by stable term and exact run, with original variable units", () => {
    const source = parseResultsSourceProjection(rawSource);
    const bindings = buildResultsBindings(source, ["coefficient", "standardError", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"], []);
    const coefficients = bindings.filter(binding => binding.metric === "coefficient");
    expect(coefficients.map(binding => binding.termId)).toEqual(["intercept", "field:hours", "field:age"]);
    expect(new Set(coefficients.map(binding => binding.id)).size).toBe(3);
    expect(new Set(coefficients.map(binding => resultsBindingTargetKey(binding))).size).toBe(3);
    expect(coefficients.map(binding => binding.unit)).toEqual(["points", "points / hours", "points / years"]);
    expect(coefficients.every(binding => binding.modelId === coefficients[0]?.modelId)).toBe(true);
    expect(resultsTableMarkdown(bindings, [])).toContain("HC3");
    expect(resultsTableMarkdown(bindings, [])).toContain("hours");
    const newRef = { ...ref, runId: "run2", executionIdentity: kernelHash("execution2") };
    const newSource = parseResultsSourceProjection({ ...rawSource, ref: newRef, sourceId: resultsSourceId(newRef) });
    expect(buildResultsBindings(newSource, ["coefficient"], [])[0]?.modelId).not.toBe(coefficients[0]?.modelId);
  });
  it("keeps model counts and fit statistics in a bound paragraph after the compact coefficient table", () => {
    const source = parseResultsSourceProjection(rawSource);
    const bindings = buildResultsBindings(source, ["inputRows", "effectiveRows", "rSquared", "adjustedRSquared", "coefficient", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"], []);
    const markdown = resultsTableMarkdown(bindings, []), [table, summary] = markdown.split("\n\n");
    expect(table?.split("\n").filter(line => line.startsWith("| "))).toHaveLength(23);
    expect(table).not.toContain("Adjusted R²");
    expect(table).toContain("| hours | t | 5 | 无量纲 / dimensionless |");
    expect(summary).toContain("Adjusted R²");
    expect(summary).toContain("0.44");
    expect(summary).toContain("Complete cases (n)");
    const legacy = resultsTableMarkdown(bindings, [], "ols-legacy/1");
    expect(legacy.split("\n").filter(line => line.startsWith("| "))).toHaveLength(27);
    expect(legacy).toContain("| 模型 / Model | Adjusted R² | 0.44 | 未知 / Unknown |");
  });
  it("freezes one selected term per chart, with actual confidence limits and zero reference", () => {
    const spec = createFigureSpec(rawSource, settings), plot = buildFigurePlotData(rawSource, settings);
    expect(spec.kind).toBe("ols-coefficient-ci");
    expect(plot.points).toHaveLength(1);
    expect(plot.points[0]).toMatchObject({ label: "hours", rawValue: 2, unit: "points / hours", contrastInterval: { lower: 1, upper: 3 } });
    expect(plot.axis.minimum).toBeLessThan(0);
    expect(renderFigureSvg(plot)).toContain("HC3");
    expect(renderFigureSvg(plot)).toContain("Zero reference");
    expect(() => createFigureSpec(rawSource, { ...settings, termId: "field:missing" })).toThrow();
  });
  it("passes the actual source, figure settings, spec and plot through client decoders", () => {
    const source = parseResultsSourceProjection(rawSource), spec = createFigureSpec(source, settings), plot = buildFigurePlotData(source, settings);
    expect(decodeResultsSources({ sources: [source] }).sources[0]?.sourceId).toBe(source.sourceId);
    expect(decodeFigureSettings(settings).termId).toBe("field:hours");
    const preview = decodeFigurePreviewResult({ status: "render_failed", previewHash: kernelHash("preview"), spec, plotData: plot, assets: null, issues: [] });
    expect(preview.spec?.termId).toBe("field:hours");
    expect(preview.plotData?.points[0]?.binding.termId).toBe("field:hours");
    expect(preview.plotData?.points[0]?.contrastInterval?.lower).toBe(1);
  });
  it("preserves estimable coefficients when interval inference is unavailable", () => {
    const coefficients = statistics.ols.coefficients.map((c, i) => i !== 1 ? c : { ...c, standardError: null, t: null, pTwoSided: null, log10PTwoSided: null, pValueStatus: "not_estimable", ci95: { lower: null, upper: null }, inferenceReason: "near_unit_leverage" });
    const source = { ...rawSource, statistics: { ...statistics, ols: { ...statistics.ols, coefficients, covariance: null, covarianceUndefinedReason: "near_unit_leverage" } } };
    const binding = buildResultsBindings(parseResultsSourceProjection(source), ["coefficient", "ci95Lower"], []);
    expect(binding.find(b => b.metric === "coefficient" && b.termId === "field:hours")?.rawValue).toBe(2);
    expect(binding.find(b => b.metric === "ci95Lower" && b.termId === "field:hours")).toMatchObject({ rawValue: null, undefinedReason: "near_unit_leverage" });
    const plot = buildFigurePlotData(source, settings);
    expect(plot.points[0]).toMatchObject({ rawValue: 2, contrastInterval: { lower: null, upper: null } });
    expect(renderFigureSvg(plot)).toContain("leverage");
  });
  it("preserves other terms and interval endpoints when a derived value cannot be safely represented", () => {
    const coefficients = statistics.ols.coefficients.map((c, i) => i !== 1 ? c : { ...c, estimate: null, estimateReason: "representation_unavailable", ci95: { lower: null, upper: 3 }, inferenceReason: "representation_unavailable", representationUnavailable: ["estimate", "ci95.lower"] });
    const covariance = [[0.25, 0, 0], [0, 0.16, null], [0, null, 0.04]];
    const source = parseResultsSourceProjection({ ...rawSource, statistics: { ...statistics, ols: { ...statistics.ols, coefficients, covariance, covarianceUndefinedReason: "representation_unavailable" } } });
    const bindings = buildResultsBindings(source, ["coefficient", "ci95Lower", "ci95Upper"], []);
    expect(bindings.find(binding => binding.termId === "field:hours" && binding.metric === "coefficient")).toMatchObject({ rawValue: null, undefinedReason: "representation_unavailable" });
    expect(bindings.find(binding => binding.termId === "field:hours" && binding.metric === "ci95Upper")?.rawValue).toBe(3);
    expect(bindings.find(binding => binding.termId === "field:age" && binding.metric === "coefficient")?.rawValue).toBe(-0.5);
    expect(buildFigurePlotData(source, settings).points[0]?.rawValue).toBeNull();
    const falsified = coefficients.map((c, i) => i !== 1 ? c : { ...c, representationUnavailable: ["ci95.lower"] });
    expect(() => parseResultsSourceProjection({ ...rawSource, statistics: { ...statistics, ols: { ...statistics.ols, coefficients: falsified, covariance, covarianceUndefinedReason: "representation_unavailable" } } })).toThrow();
    const asymmetric = [[0.25, 0, 0], [0, 0.16, null], [0, 0, 0.04]];
    expect(() => parseResultsSourceProjection({ ...rawSource, statistics: { ...statistics, ols: { ...statistics.ols, coefficients, covariance: asymmetric, covarianceUndefinedReason: "representation_unavailable" } } })).toThrow();
  });
  it("draws the estimate but clearly marks an interval with an unavailable upper endpoint", () => {
    const coefficients = statistics.ols.coefficients.map((c, i) => i !== 1 ? c : { ...c, ci95: { lower: 1, upper: null }, inferenceReason: "representation_unavailable", representationUnavailable: ["ci95.upper"] });
    const plot = buildFigurePlotData({ ...rawSource, statistics: { ...statistics, ols: { ...statistics.ols, coefficients } } }, settings);
    expect(plot.points[0]).toMatchObject({ rawValue: 2, undefinedReason: "representation_unavailable", contrastInterval: { lower: 1, upper: null } });
    expect(renderFigureSvg(plot)).toContain("Interval unavailable");
  });
  it("reports extreme probabilities from the log tail, never as exact zero", () => {
    const coefficients = statistics.ols.coefficients.map((c, i) => i !== 1 ? c : { ...c, pTwoSided: null, log10PTwoSided: -420, pValueStatus: "underflow" });
    const source = { ...rawSource, statistics: { ...statistics, ols: { ...statistics.ols, coefficients } } };
    const binding = buildResultsBindings(parseResultsSourceProjection(source), ["pTwoSided"], []).find(b => b.termId === "field:hours");
    expect(binding?.rawValue).toBeNull();
    expect(binding?.displayValue).toContain("-420");
    expect(binding?.displayValue).not.toBe("0");
  });
  it("does not round a nonzero small coefficient to zero", () => {
    const coefficients = statistics.ols.coefficients.map((c, i) => i !== 1 ? c : { ...c, estimate: 0.000001 });
    const source = parseResultsSourceProjection({ ...rawSource, statistics: { ...statistics, ols: { ...statistics.ols, coefficients } } });
    expect(buildResultsBindings(source, ["coefficient"], []).find(binding => binding.termId === "field:hours")?.displayValue).toBe("1.000e-6");
  });
  it("shows a roundoff-scale R² as approximately zero while retaining the raw estimate", () => {
    const raw = -4.440892098500626e-16;
    const source = parseResultsSourceProjection({ ...rawSource, statistics: { ...statistics, ols: { ...statistics.ols, rSquared: raw } } });
    expect(buildResultsBindings(source, ["rSquared"], [])[0]).toMatchObject({ rawValue: raw, displayValue: "≈0" });
  });
  it("clearly refuses OLS on the existing reproduction path instead of treating it as descriptive", () => {
    const source = parseResultsSourceProjection(rawSource);
    const target = { kind: "numeric", missing: [], source: {}, mapping: { metric: "inputRows", group: null } };
    expect(compareReproductionTarget(target as never, source)).toMatchObject({ judgment: "unsupported", comparisonReason: "ols_reproduction_unsupported", actual: null });
  });
  it("requires explicit whole-table consent for a changed model even if a field name matches", () => {
    const before = parseResultsSourceProjection(rawSource);
    const changedMethod = { ...method, variables: { ...method.variables, predictors: ["hours"] }, preparation: { ...method.preparation, missingMarkers: { score: [], hours: [] }, dictionary: { score: method.preparation.dictionary.score, hours: method.preparation.dictionary.hours } } };
    const changedStatistics = { ...statistics, ols: { ...statistics.ols, k: 2, degreesOfFreedom: 6, adjustedRSquared: 0.5333333333333333, coefficients: statistics.ols.coefficients.slice(0, 2), covariance: [[0.25, 0], [0, 0.16]] } };
    const changedRef = { ...ref, runId: "run2", executionIdentity: kernelHash("run2"), methodDigest: kernelHash(changedMethod) };
    const after = parseResultsSourceProjection({ ...rawSource, sourceId: resultsSourceId(changedRef), ref: changedRef, method: changedMethod, statistics: changedStatistics });
    expect(resultsOlsModelChange(before, after)).toMatchObject({ requiresConfirmation: true });
    expect(resultsBindingTargetKey(buildResultsBindings(before, ["coefficient"], [])[1]!)).toBe(resultsBindingTargetKey(buildResultsBindings(after, ["coefficient"], [])[1]!));
    expect(resultsOlsModelChange(before, before)).toBeNull();
  });
  it("marks retained historical OLS sources and author calibration at export without changing author text", () => {
    const projectId = `rprj_${"0".repeat(26)}`, artifactId = `rart_${"0".repeat(26)}`, oldRevision = `rrev_${"0".repeat(26)}`, newRevision = `rrev_${"1".repeat(26)}`;
    const oldRef = { ...ref, projectId, input: { ...ref.input, artifactId, revisionId: oldRevision } }, oldSource = parseResultsSourceProjection({ ...rawSource, sourceId: resultsSourceId(oldRef), ref: oldRef });
    const newRef = { ...oldRef, runId: "run-new", executionIdentity: kernelHash("new-run") }, newSource = parseResultsSourceProjection({ ...rawSource, sourceId: resultsSourceId(newRef), ref: newRef });
    const bound = (source: typeof oldSource) => buildResultsBindings(source, ["coefficient"], []).filter(binding => binding.termId === "field:hours");
    const retained = { id: "old-term", kind: "results", text: "Historical coefficient text.", basis: "executed_fact", sourceRefs: [], citations: [], resultRefs: [oldRef], resultSources: [oldSource], bindings: bound(oldSource), bindingStatus: "verified", updateStatus: "current", resultMaterialRef: { artifactId, revisionId: oldRevision } };
    const kept = { ...retained, id: "kept-term", text: "The author's interpretation remains unchanged.", basis: "author_claim", resultRefs: [newRef], resultSources: [newSource], bindings: bound(newSource), bindingStatus: "needs_calibration", updateStatus: "needs_calibration", resultMaterialRef: { artifactId, revisionId: newRevision } };
    const doc = parseManuscriptDocument({ format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId, manuscriptId: `rman_${"0".repeat(26)}`, draftId: "draft-ols-status", parentDraftId: null, previousDraftId: null, version: 1, title: "Synthetic manuscript", language: "en", selection: { briefVersionId: null, design: null, literature: null, results: { artifactId, revisionId: newRevision }, reproductionReportId: null }, references: [], terminology: [], sections: [{ id: "section-results", kind: "results", title: "Results", blocks: [retained, kept] }] });
    const identity = { projectId, manuscriptId: doc.manuscriptId, draftId: doc.draftId, artifactId, revisionId: newRevision, receiptId: "receipt", revisionDigest: digest, title: doc.title, language: doc.language, version: doc.version };
    const canonical = renderManuscriptMarkdown(doc), annotated = renderManuscriptMarkdown(doc, { includeOlsSourceStatus: true });
    expect(canonical).not.toContain("本段保留先前绑定的 Results 修订");
    expect(annotated).toContain("本段保留先前绑定的 Results 修订");
    expect(annotated).toContain("修订不同不表示分析 Run 不同");
    expect(annotated).toContain("作者保留文字，数值绑定待校准");
    expect(doc.sections[0]?.blocks.map(block => block.text)).toEqual([retained.text, kept.text]);
    const projection = createManuscriptExportProjection(doc, identity, new Map());
    const notes = projection.content.filter(item => item.type === "status_note");
    expect(notes.some(item => item.blockId === "old-term" && item.message.includes("本段保留先前绑定的 Results 修订"))).toBe(true);
    expect(notes.some(item => item.blockId === "kept-term" && item.message.includes("作者保留文字，数值绑定待校准"))).toBe(true);
    const anchored = renderManuscriptMarkdown(doc, { includeOlsSourceStatus: true, wrapBlock: block => wrapManuscriptHandoffBlock(block, projection) });
    const handoff = decorateManuscriptHandoffMarkdown(anchored, projection);
    const imported = parseExternalManuscriptSnapshot({ bytes: Buffer.from(handoff), format: "markdown", projection, baseMarkdown: annotated });
    expect(imported.unsupported).toEqual([]);
    expect(imported.blocks.map(block => block.externalText)).toEqual([retained.text, kept.text]);
  });
});
