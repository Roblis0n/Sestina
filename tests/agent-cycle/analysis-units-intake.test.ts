import { expect, it } from "vitest";
import { agentFixture } from "./agent-fixture.js";

it("does not let generic text intake reserve a local subject-mean calculation identity", async () => {
  const fixture = await agentFixture(false);
  try {
    const requestId = "analysis-subject-means:" + "f".repeat(64);
    await expect(fixture.k.intakeMaterial({
      requestId, name: "result.json", mode: "text", text: "{}",
    }, fixture.cap)).rejects.toMatchObject({ code: "invalid_record" });
  } finally { await fixture.close(); }
});
