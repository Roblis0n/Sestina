import { describe, expect, it } from "vitest";
import { parseManuscriptEdits } from "@sestina/research";
import { reviewedManuscriptSentences, manuscriptSentenceRanges } from "../../packages/core/src/kernel-manuscript-results-review.js";

describe("pre-adoption wording review", () => {
  const text = "甲组包含两条记录。总体均值为 34.8。";
  const before = "甲组包含两条记录。总体均值约为 35。";
  const evidence = [{ id: "overall", scope: "direct" as const }, { id: "later", scope: "background" as const }];
  const review = { start: 9, end: text.length, text: text.slice(9), evidenceIds: ["overall"], reason: "已核对冻结的总体均值。", confirmed: true };
  it("covers each changed sentence, keeping decimals intact and requiring an explicit judgment for the exact wording", () => {
    expect(manuscriptSentenceRanges(text).map(row => row.text)).toEqual(["甲组包含两条记录。", "总体均值为 34.8。"]);
    expect(reviewedManuscriptSentences(before, text, true, [], evidence).map(row => row.required)).toEqual([false, true]);
    expect(reviewedManuscriptSentences(before, text, true, [review], evidence)[1]?.reviewed).toBe(true);
    expect(reviewedManuscriptSentences(before, text, true, [{ ...review, confirmed: false }], evidence)[1]?.reviewed).toBe(false);
    expect(reviewedManuscriptSentences(before, text, true, [{ ...review, evidenceIds: ["later"] }], evidence)[1]?.reviewed).toBe(false);
    expect(reviewedManuscriptSentences(before, text, true, [{ ...review, evidenceIds: ["overall", "later"] }], evidence)[1]?.reviewed).toBe(true);
    expect(() => reviewedManuscriptSentences(before, text, true, [{ ...review, evidenceIds: ["wrong"] }], evidence)).toThrow();
    expect(() => reviewedManuscriptSentences(before, text.replace("34.8", "34.9"), true, [review], evidence)).toThrow();
  });
  it("rejects out-of-bounds and duplicated judgments, or a forged changed sentence", () => {
    const input = { blockId: "block", text, reviews: [review], reason: "核对统计范围" };
    expect(parseManuscriptEdits([input])[0]?.reviews).toEqual([review]);
    expect(() => parseManuscriptEdits([{ ...input, reviews: [review, review] }])).toThrow();
    expect(() => parseManuscriptEdits([{ ...input, reviews: [{ ...review, text: "并非原句" }] }])).toThrow();
    expect(() => parseManuscriptEdits([{ ...input, reviews: [{ ...review, end: text.length + 1 }] }])).toThrow();
  });
  it("keeps a pending wording change from the previous local manuscript in scope", () => {
    const latest = "表中列出每组均值。图中比较有效样本数。甲组有两条观测。";
    const verified = latest.replace("每组", "各组");
    const next = latest.replace("样本数", "观测数");
    expect(reviewedManuscriptSentences(latest, next, true, [], evidence, verified).map(row => row.required))
      .toEqual([true, true, false]);
  });
});
