import { expect, it } from "vitest";
import { buildFigurePlotData, computeOlsAnalysisResult, createFigureSpec, kernelHash, parseAnalysisMethod, renderFigureSvg, resultsSourceId } from "@sestina/research";

it("keeps frozen 1440px coefficient plots and explicitly renders a readable 960px publication version", () => {
  const field = "每周投入时长与较长的变量说明";
  const method = parseAnalysisMethod({ schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0", variables: { subject: null, outcome: "score", predictors: [field] }, missing: "complete_cases", duplicates: "keep_all", seed: 0,
    preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { score: [], [field]: [] }, dictionary: { score: { meaning: "Score", unit: "points" }, [field]: { meaning: "Weekly time", unit: "hours" } }, observationUnit: "person", sampleUnit: "person" },
    independence: { design: "independent", rationale: "Synthetic independent observations for rendering verification." }, algorithm: "sestina-ols-hc3/1.0.0" });
  const input = JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ score: 3 + i * 2 + (i % 3 - 1) * .4, [field]: i })));
  const statistics = computeOlsAnalysisResult(input, "json", method), digest = kernelHash(input);
  const ref = { schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId: "run", jobAttemptId: "job", ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1,
    executionIdentity: kernelHash("execution"), manifestDigest: kernelHash("manifest"), inputSnapshotDigest: digest, methodDigest: kernelHash(method),
    input: { artifactId: "artifact", revisionId: "revision", digest, originalDigest: digest, parser: "json/1" }, output: { candidateId: "candidate", name: "statistics.json", digest: kernelHash(statistics), bytes: Buffer.byteLength(JSON.stringify(statistics)) } };
  const source = { sourceId: resultsSourceId(ref), ref, status: "completed", method, statistics, dataDictionary: {}, coverage: { inputRows: 12, processedRows: 12, unprocessedRows: 0 }, notes: [],
    preparationCommitment: { version: "1.0.0", confirmationDigest: kernelHash("confirmation"), sourceDigest: digest, snapshotDigest: kernelHash("preparation") } };
  const settings = { sourceId: source.sourceId, metric: "coefficient", termId: `field:${field}`, groups: [{ identity: { kind: "overall" }, label: field }], showSampleStandardDeviation: false, precision: 4, title: "OLS coefficient and HC3 95% confidence interval", caption: "", altText: "One coefficient with a zero reference and HC3 interval", authorExplanation: "" };
  const legacy = buildFigurePlotData(source, settings), legacySvg = renderFigureSvg(legacy);
  const readableSettings = { ...settings, layoutVersion: "ols-publication/1" };
  expect(createFigureSpec(source, readableSettings).layoutVersion).toBe("ols-publication/1");
  const plot = buildFigurePlotData(source, readableSettings), svg = renderFigureSvg(plot);
  expect(legacy.layout.width).toBe(1440);
  expect(plot.layout.width).toBe(960);
  expect(plot.layout.rows[0]?.labelLines.length).toBeGreaterThan(1);
  const sizes = [...svg.matchAll(/font-size="(\d+)"/g)].map(match => Number(match[1]));
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(18);
  expect(svg).toContain("HC3"); expect(svg).toContain("Zero reference");
  expect(renderFigureSvg(buildFigurePlotData(source, settings))).toBe(legacySvg);
});
