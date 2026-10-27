import { expect, it } from "vitest";
import { buildResultsBindings, computeAnalysisStatistics, kernelHash, parseAnalysisMethod, parseManuscriptDocument, parseResultsSourceProjection, resultsSourceId } from "@sestina/research";

const method = parseAnalysisMethod({
  schemaVersion: "1.0.0", id: "welch-two-sample", version: "1.0.0", variables: { subject: null, group: "arm", value: "score" }, missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: {}, dictionary: { valueMeaning: "Synthetic score", unit: "points", observationUnit: "person", sampleUnit: "person" } },
  comparison: { referenceGroup: "A", comparisonGroup: "B" }, independence: { design: "independent", rationale: "Separate synthetic participants." }, algorithm: "sestina-welch/1.0.0",
});
function document() {
  const statistics = computeAnalysisStatistics([1, 2, 3, 4, 6, 9, 11].map((value, i) => ({ subject: null, group: i < 3 ? "A" : "B", value })), method);
  const digest = kernelHash("synthetic-input"), ref = {
    schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "rprj_00000000000000000000000000", runId: "run-welch", jobAttemptId: "attempt-welch", ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1,
    executionIdentity: digest, manifestDigest: digest, inputSnapshotDigest: digest, methodDigest: kernelHash(method),
    input: { artifactId: "rart_00000000000000000000000000", revisionId: "rrev_00000000000000000000000000", digest, originalDigest: digest, parser: "json/1" }, output: { candidateId: "candidate-welch", name: "statistics.json", digest: kernelHash(statistics), bytes: 100 },
  };
  const source = parseResultsSourceProjection({ sourceId: resultsSourceId(ref), ref, method, statistics, status: "completed", dataDictionary: {}, coverage: { inputRows: 7, processedRows: 7, unprocessedRows: 0 }, notes: [], preparationCommitment: { version: "1.0.0", confirmationDigest: digest, sourceDigest: digest, snapshotDigest: digest } });
  const bindings = buildResultsBindings(source, ["meanDifference", "pTwoSided", "ci95Lower", "ci95Upper"], ["A", "B"]);
  return {
    format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: ref.projectId, manuscriptId: "rman_00000000000000000000000000", draftId: "draft-welch", parentDraftId: null, previousDraftId: null, version: 1, title: "Welch synthetic manuscript", language: "en",
    selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null }, references: [], terminology: [],
    sections: [{ id: "section-results", kind: "results", title: "Results", blocks: [{ id: "welch-block", kind: "results", text: "B minus A", basis: "executed_fact", sourceRefs: [], citations: [], resultRefs: [ref], resultSources: [source], bindings, bindingStatus: "verified", updateStatus: "current" }] }],
  };
}
it("round-trips ordered Welch manuscript bindings, including p precision and confidence bounds", () => {
  const input = document(), parsed = parseManuscriptDocument(input);
  expect(parsed.sections[0]?.blocks[0]?.bindings).toEqual(input.sections[0]?.blocks[0]?.bindings);
  expect(parsed.sections[0]?.blocks[0]?.bindings.find(binding => binding.metric === "meanDifference")?.contrast).toEqual({ referenceGroup: "A", comparisonGroup: "B" });
});
it("rejects a malformed or erased contrast identity at the manuscript boundary", () => {
  for (const contrast of [undefined, { referenceGroup: "A", comparisonGroup: "A" }]) {
    const input = document();
    for (const binding of input.sections[0]?.blocks[0]?.bindings ?? []) binding.contrast = contrast;
    expect(() => parseManuscriptDocument(input)).toThrow();
  }
});
it("preserves an explicitly empty figure caption accepted by the frozen figure contract", () => {
  const input = document(), block = input.sections[0]?.blocks[0];
  if (!block) throw Error("synthetic_block_missing");
  const figure = { ...block, kind: "figure", text: "", figureRef: { artifactId: "rart_11111111111111111111111111", revisionId: "rrev_11111111111111111111111111" }, figureCaption: "", figureAltText: "B minus A with the exact 95 percent confidence interval.", figureAuthorExplanation: "" };
  const withFigure = { ...input, sections: [{ ...input.sections[0], blocks: [figure] }] };
  expect(parseManuscriptDocument(withFigure).sections[0]?.blocks[0]?.figureCaption).toBe("");
});
