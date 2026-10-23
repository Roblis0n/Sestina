import { expect, it } from "vitest";
import { agentFixture } from "./agent-fixture.js";
import { KERNEL_COMMANDS, KERNEL_READ_ONLY_COMMANDS } from "@sestina/application-ports";

it("reserves scientific figure identities and keeps adoption outside the read-only surface", async () => {
  const f = await agentFixture();
  try {
    for (const requestId of ["figure:forged-draft", "Figure:forged-draft"])
      await expect(f.k.intakeMaterial({ requestId, name: "figure.json", mode: "text", text: "{}" }, f.cap)).rejects.toMatchObject({ code: "invalid_record" });
    expect(KERNEL_COMMANDS).toContain("figures_save");
    expect(KERNEL_READ_ONLY_COMMANDS).toContain("figures_read");
    expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("figures_save");
    expect(KERNEL_READ_ONLY_COMMANDS).not.toContain("figures_prepare");
  } finally { await f.close(); }
});
