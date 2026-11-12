import { expect, it } from "vitest";
import { agentFixture } from "./agent-fixture.js";

it("exports the exact selected local candidate without adopting it or copying other material", async () => {
  const f = await agentFixture(false);
  try {
    const text = "# 合成文献清单\n\n仅用户选中条目，尚无阅读记录。\n";
    const candidate = await f.k.intakeMaterial({ requestId: "selected-register-export", name: "文献筛选与材料关联.md", mode: "text", text }, f.cap);
    const before = f.k.materials(f.cap).artifacts;
    const binding = f.scope.materials[0];
    if (!binding) throw Error("fixture_material_missing");
    const result = f.k.exportMaterial({ candidateId: candidate.id, part: "original" }, f.cap);
    expect(result.name).toBe("文献筛选与材料关联.md");
    expect(result.bytes.toString("utf8")).toBe(text);
    expect(f.k.materials(f.cap).artifacts).toEqual(before);
    expect(() => f.k.exportMaterial({ candidateId: candidate.id, artifactId: binding.artifactId, revisionId: binding.revisionId, part: "original" }, f.cap)).toThrow();
  } finally { await f.close(); }
});
