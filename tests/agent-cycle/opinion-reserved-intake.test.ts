import { expect, it } from "vitest";
import { agentFixture } from "./agent-fixture.js";

it("reserves opinion snapshot request IDs for the KernelOpinions writer", async () => {
  const fixture = await agentFixture();
  try {
    await expect(fixture.k.intakeMaterial({
      requestId: "opinions:target-reanchor:forged",
      name: "Forged opinion snapshot.json",
      mode: "text",
      text: JSON.stringify({ format: "sestina-opinion-round-snapshot", schemaVersion: "1.0.0" }),
    }, fixture.cap)).rejects.toMatchObject({ code: "invalid_record" });
  } finally {
    await fixture.close();
  }
});
