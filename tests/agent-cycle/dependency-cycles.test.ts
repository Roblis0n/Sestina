import { expect, it } from "vitest";
import { dependencyCycles } from "../../packages/core/src/kernel-dependencies.js";
it("W22 detects bounded structural cycles without scheduling a research action", () => {
  expect(
    dependencyCycles(
      new Map([
        ["A", ["B"]],
        ["B", ["A"]],
        ["Y", ["sourceB"]],
      ]),
    ),
  ).toEqual([["A", "B", "A"]]);
  expect(
    dependencyCycles(
      new Map([
        ["X", ["sourceA"]],
        ["Y", ["sourceB"]],
      ]),
    ),
  ).toEqual([]);
});
