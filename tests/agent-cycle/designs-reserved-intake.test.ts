import { expect, it } from "vitest";
import { agentFixture } from "./agent-fixture.js";

it("reserves design snapshot request IDs for the KernelDesigns writer", async () => {
  const fixture = await agentFixture();
  try {
    for (const requestId of ["designs:forged-snapshot", "Designs:case-variant"]) {
      await expect(fixture.k.intakeMaterial({
        requestId,
        name: "Forged research design.json",
        mode: "text",
        text: JSON.stringify({
          format: "sestina-research-design-snapshot",
          schemaVersion: "1.0.0",
          projectId: fixture.k.projectId,
          candidateId: null,
          parentDraftId: null,
        }),
      }, fixture.cap)).rejects.toMatchObject({ code: "invalid_record" });
    }
  } finally {
    await fixture.close();
  }
});
