import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ResultsDraftPanel } from "../client/src/components/product/ResultsDraftPanel.js";
import type { ResultsSourceDto, ResultsViewDto, OlsComparisonTableDto } from "../client/src/api/results-dto.js";
import type { MaterialListDto } from "../client/src/api/material-dto.js";

// Reproduce the old hook initializer defaults without changing production code.
// The saved view remains identical; only the lost controls differ.
const control = vi.hoisted(() => ({ legacy: false, index: 0 }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useState: (initial: unknown) => {
    const index = control.index++;
    const old: Record<number, unknown> = { 4: "", 5: undefined, 6: false, 7: [], 8: [], 9: "", 10: "", 11: "", 15: "" };
    return actual.useState(control.legacy && Object.hasOwn(old, index) ? old[index] : initial);
  } };
});

const method = { schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0", variables: { subject: null, outcome: "score", predictors: ["hours"] }, missing: "complete_cases", duplicates: "keep_all", seed: 0, preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { score: [], hours: [] }, dictionary: { score: { meaning: "Score", unit: "points" }, hours: { meaning: "Hours", unit: "hours" } }, observationUnit: "person", sampleUnit: "person" }, independence: { design: "independent", rationale: "Researcher judgement" }, algorithm: "sestina-ols-hc3/1.0.0" } as const;
const source = (sourceId: string, runId: string) => ({ sourceId, ref: { sourceKind: "analysis-job", runId, jobAttemptId: `attempt-${runId}`, executionIdentity: "a".repeat(64), output: { candidateId: `output-${runId}`, name: "statistics.json", digest: "b".repeat(64), bytes: 100 } }, status: "completed", method, dataDictionary: {}, statistics: {}, coverage: { inputRows: 9, processedRows: 9, unprocessedRows: 0 }, notes: [] }) as unknown as ResultsSourceDto;
const old = source("old-source", "old-run"), right = source("right-source", "right-run"), replacement = source("replacement-source", "replacement-run");
const column = (s: ResultsSourceDto, label: string) => ({ label, sourceId: s.sourceId, modelId: `model-${s.ref.runId}`, ref: s.ref, method });
const relation = (status: "same" | "different") => ({ version: "1.0.0", status, reason: "verified_source_records", leftN: status === "same" ? 8 : 9, rightN: 8, commonN: 8, leftOnlyN: status === "same" ? 0 : 1, rightOnlyN: 0 });
const before = { type: "ols-model-comparison", version: "1.0.0", columns: [column(old, "Baseline"), column(right, "Controls")], sampleRelation: relation("same"), rows: [] } as unknown as OlsComparisonTableDto;
const after = { ...before, columns: [column(replacement, "Baseline"), column(right, "Controls")], sampleRelation: relation("different") } as unknown as OlsComparisonTableDto;
const blocks = ["results-table", "ols-method-left"].map(id => ({ id, kind: id === "results-table" ? "table" : "observation", text: "Saved content", modelText: "Saved content", selected: true, updateStatus: "review_required", bindingIds: [], bindingStatus: "verified" }));
const saved = { format: "sestina-results-draft", schemaVersion: "1.0.0", runId: "old-run", candidateId: "candidate", draftId: "saved-draft", version: 3, previewHash: "c".repeat(64), sources: [old, right, replacement], conditions: [], bindings: [], blocks, markdown: "Saved comparison", adopted: [{ artifactId: "adopted-results", revisionId: "base-revision", current: true }], comparisonTarget: { artifactId: "adopted-results", revisionId: "base-revision" }, baselineMarkdown: "Prior comparison", updateBlockIds: ["results-table", "ols-method-left"], olsComparison: after,
  comparison: { comparisonId: "d".repeat(64), oldSource: old, newSource: replacement, conditionDiffs: [], metricDiffs: [], tableStatus: "review_required", impacts: blocks.map(block => ({ blockId: block.id, status: "review_required", reason: "Review", defaultSelected: false })), updateChoices: ["table", "observation"], coherentBlockIds: ["results-table", "ols-method-left"], modelChange: { requiresConfirmation: true, oldModelId: "old-model", newModelId: "new-model" }, olsColumnChange: { column: "left", before, after } } } as unknown as ResultsViewDto;
const materials = { candidates: [], artifacts: [{ id: "adopted-results", title: "Adopted results", version: 1, activeRevisionId: "base-revision", revisions: [{ id: "base-revision", content: { contentHash: "x" }, managedMaterial: { results: { draftCandidateId: "draft", runId: "old-run", candidateId: "candidate" } } }] }] } as unknown as MaterialListDto;
const render = (legacy: boolean) => {
  control.legacy = legacy; control.index = 0;
  return renderToStaticMarkup(createElement(ResultsDraftPanel, { projectId: "project", runId: "old-run", candidateId: "candidate", en: true, readOnly: false, materials, onReview: vi.fn(), initialView: saved }));
};
function expectSavedReviewState(html: string) {
  expect(html).toContain("Complete table after the selected column replacement");
  expect(html).toContain("Same records verified");
  expect(html).toContain("Different records verified");
  expect(html).toContain('value="adopted-results" selected=""');
  expect(html).toContain('value="base-revision" selected=""');
  expect(html).toContain('value="replacement-source" selected=""');
  expect(html).toContain('value="left" selected=""');
  expect((html.match(/type="checkbox" checked=""/g) ?? []).length).toBe(3);
  expect(html).toContain("Complete Results revision diff");
  expect(html).toContain("Send Results to Review");
}

describe("saved two-model comparison recovery", () => {
  it("restores the frozen column, selected blocks, consent and Review target without re-comparing the old baseline", () => {
    expect(() => { expectSavedReviewState(render(true)); }).toThrow();
    expectSavedReviewState(render(false));
  });
});
