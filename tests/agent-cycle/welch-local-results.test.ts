import { expect, it } from "vitest";
import { agentFixture } from "./agent-fixture.js";

it("refuses a local Results document without a verified executed source and leaves the ledger unchanged", async () => {
  const f = await agentFixture();
  try {
    const before = f.runs.details(f.run.id);
    await expect(f.k.createLocalResults({ requestId: "local-forged-source", sourceRef: {}, writingGoal: "Synthetic local Results" }, f.cap)).rejects.toThrow(/invalid_record|result_unproven|source_missing/);
    expect(f.runs.details(f.run.id)).toEqual(before);
  } finally { await f.close(); }
});
