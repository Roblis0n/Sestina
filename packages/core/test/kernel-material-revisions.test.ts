import { describe, expect, it } from "vitest";
import { assertExpressionOnly } from "../src/kernel-material-revisions.js";

describe("expression-only managed material patches", () => {
  it("rejects Chinese changes to causal, strength, method, sample and scope claims", () => {
    expect(() => { assertExpressionOnly("结果与样本相关。", "结果证实因果并显著增加。" ); }).toThrow();
  });

  it("allows a wording clarification that keeps the observational claim", () => {
    expect(() => { assertExpressionOnly("本研究说明了观察结果。", "本研究报告了观察性结果。" ); }).not.toThrow();
  });

  it("rejects Chinese numeric changes without whitespace boundaries", () => {
    expect(() => { assertExpressionOnly("样本120人。", "样本121人。" ); }).toThrow();
  });

  it("rejects dropping negation from a Chinese significance claim", () => {
    expect(() => { assertExpressionOnly("结果不显著。", "结果显著。" ); }).toThrow();
  });
});
