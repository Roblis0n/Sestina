import { describe, expect, it } from "vitest";
import { matchHistoricalResultsReview, changedManuscriptSentence } from "../../packages/core/src/kernel-manuscript-results-review.js";

describe("historical Results review correspondence", () => {
  const original = "The previous group had one observation. The later group has two.";
  const old = { runId: "run_old", output: { digest: "old" } };
  const next = { runId: "run_new", output: { digest: "new" } };
  const input = { sourceText: original, currentText: `Table 1 introduces the results.\n\n${original}`,
    blockRefs: [old, next], sourceRefs: [old, next], comparisonRefs: [old, next] };

  it("matches the whole paragraph only once and preserves both exact outputs", () => {
    expect(matchHistoricalResultsReview(input)).toEqual({ status: "matched", text: original });
    expect(matchHistoricalResultsReview({ ...input, currentText: `${input.currentText}\n\n${original}` }))
      .toEqual({ status: "unmatched", reason: "text_changed_or_ambiguous" });
    expect(matchHistoricalResultsReview({ ...input, currentText: input.currentText.replace("two.", "three.") }))
      .toEqual({ status: "unmatched", reason: "text_changed_or_ambiguous" });
    expect(matchHistoricalResultsReview({ ...input, blockRefs: [old, { ...next, output: { digest: "other" } }] }))
      .toEqual({ status: "unmatched", reason: "output_mismatch" });
    expect(matchHistoricalResultsReview({ ...input, comparisonRefs: [next, old] }))
      .toEqual({ status: "unmatched", reason: "output_mismatch" });
  });

  it("identifies the changed sentence from its saved predecessor", () => {
    const before = `表 1 列出分组均值。图 1 比较两次运行。\n\n${original}`;
    const after = before.replace("分组均值", "各组均值");
    expect(changedManuscriptSentence(before, after)).toEqual({ before: "表 1 列出分组均值。", after: "表 1 列出各组均值。" });
    expect(changedManuscriptSentence(before, after.replace("图 1", "图 2"))).toBeUndefined();
  });
});
