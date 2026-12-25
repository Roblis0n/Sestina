import { it, expect } from "vitest";
import { fixtureFor } from "./analysis-units-fixture.js";
import { correctionImpact } from "../../packages/core/src/kernel-correction-impact.js";
import { correctionInclusion } from "../../packages/core/src/kernel-correction-replies.js";

it("distinguishes a matched station with missing data from a duplicate and a valid zero in reply evidence", () => {
  expect(correctionInclusion("missing_value")).toMatch(/数值缺失.*未计入.*Missing value.*excluded/);
  expect(correctionInclusion("duplicate")).toMatch(/重复.*未计入.*Duplicate.*excluded/);
  expect(correctionInclusion("included")).toBe("已计入均值 / Included in the mean");
});

it("finds only verified uses of the exact observation and preserves distinct repeated subjects", async () => {
  const f = await fixtureFor("site,category,reading\nA,甲,10\nA,甲,14\nB,乙,30\n");
  try {
    const sourceRef = await f.execute("impact-direct");
    expect(correctionImpact(f.materials, { observation:f.observation }).runs).toMatchObject([
      { sourceRef, summary: { effectiveRows: 3, distinctSubjects: 2, recordMean: 18 } },
    ]);
    expect(() => correctionImpact(f.materials, { observation:{ ...f.observation, revisionId: "wrong" } })).toThrow();
  } finally { await f.close(); }
});
