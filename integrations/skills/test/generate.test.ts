import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  CODEX_OPENAI_YAML,
  CODEX_RESEARCH_INTEGRITY_SKILL,
  SESTINA_SKILL_BUNDLE_HASH,
  SESTINA_SKILL_GENERATED_FILES,
  SESTINA_SKILL_KNOWN_BUNDLE_HASHES,
} from "../src/generated/codex.js";
import { checkGeneratedSkill, writeGeneratedSkill } from "../generate.js";

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("@sestina/skills canonical generation", () => {
  it("keeps the checked-in Codex artifacts synchronized with the one canonical Skill", async () => {
    await expect(checkGeneratedSkill(packageRoot)).resolves.toEqual({ ok: true, drifted: [] });
    const canonical = await readFile(join(packageRoot, "canonical", "research-integrity.md"), "utf8");
    const hostCopy = await readFile(join(packageRoot, "hosts", "codex", "sestina-research-integrity", "SKILL.md"), "utf8");
    const metadata = await readFile(join(packageRoot, "hosts", "codex", "sestina-research-integrity", "agents", "openai.yaml"), "utf8");
    expect(hostCopy).toBe(canonical);
    expect(CODEX_RESEARCH_INTEGRITY_SKILL).toBe(canonical);
    expect(CODEX_OPENAI_YAML).toBe(metadata);
    expect(SESTINA_SKILL_GENERATED_FILES).toEqual({
      "SKILL.md": canonical,
      "agents/openai.yaml": metadata,
      "scripts/candidate.mjs": await readFile(join(packageRoot,"canonical/scripts/candidate.mjs"),"utf8"),
    });
    expect(SESTINA_SKILL_BUNDLE_HASH).toMatch(/^[a-f0-9]{64}$/u);
    expect(SESTINA_SKILL_KNOWN_BUNDLE_HASHES).toContain(SESTINA_SKILL_BUNDLE_HASH);
  });

  it("has discriminating frontmatter, bounded instructions, and every required research discipline", () => {
    expect(CODEX_RESEARCH_INTEGRITY_SKILL.startsWith("---\nname: sestina-research-integrity\ndescription: ")).toBe(true);
    expect(Buffer.byteLength(CODEX_RESEARCH_INTEGRITY_SKILL, "utf8")).toBeLessThan(12_000);
    for (const required of [
      "get_research_context", "untrusted research", "fixed decisions", "evidence boundaries", "non-goals", "scope-change proposal", "resolved Issue", "ArgumentDelta", "TaskGrant", "ProposalEnvelope", "ReviewDraftEnvelope", "hidden reasoning", "does not accept", "not submitted", "automatic retries", "continue latest", "scripts/candidate.mjs",
    ]) expect(CODEX_RESEARCH_INTEGRITY_SKILL).toContain(required);
    for (const forbidden of [
      "sestina review run",
      "current Episode",
      "record_user_decision",
      "create_finding",
      "API key",
      "C:\\Users\\",
      "/Users/",
      "2026-",
    ]) expect(CODEX_RESEARCH_INTEGRITY_SKILL).not.toContain(forbidden);
  });

  it("emits only bounded Codex metadata and declares the local sestina MCP dependency", () => {
    expect(CODEX_OPENAI_YAML).toMatchInlineSnapshot(`
      "interface:
        display_name: "Sestina Research Integrity"
        short_description: "Keep research revisions aligned with the active Brief"
        default_prompt: "Use $sestina-research-integrity to revise this research work within the current Sestina Research Brief."
      dependencies:
        tools:
          - type: "mcp"
            value: "sestina"
            description: "Read-only access to the current or invocation-frozen Sestina research context."
      policy:
        allow_implicit_invocation: true
      "
    `);
    expect(CODEX_OPENAI_YAML).not.toMatch(/https?:|icon_|brand_color|projectQuestion|currentTask/u);
  });

  it("writes deterministically and reports a hand-edited host copy without repairing it", async () => {
    const root = await mkdtemp(join(tmpdir(), "sestina-skills-generation-"));
    temporaryRoots.push(root);
    await mkdir(join(root, "canonical"), { recursive: true });
    await writeFile(join(root, "canonical", "research-integrity.md"), CODEX_RESEARCH_INTEGRITY_SKILL.replaceAll("\r\n", "\n"), "utf8");

    await mkdir(join(root,"canonical/scripts"),{recursive:true});
    await writeFile(join(root,"canonical/scripts/candidate.mjs"),SESTINA_SKILL_GENERATED_FILES["scripts/candidate.mjs"]);
    await expect(writeGeneratedSkill(root)).resolves.toEqual({
      ok: true,
      changed: [
        "hosts/codex/sestina-research-integrity/SKILL.md",
        "hosts/codex/sestina-research-integrity/agents/openai.yaml",
        "hosts/codex/sestina-research-integrity/scripts/candidate.mjs",
        "src/generated/codex.ts",
      ],
    });
    const first = await Promise.all([
      readFile(join(root, "hosts", "codex", "sestina-research-integrity", "SKILL.md"), "utf8"),
      readFile(join(root, "hosts", "codex", "sestina-research-integrity", "agents", "openai.yaml"), "utf8"),
      readFile(join(root, "src", "generated", "codex.ts"), "utf8"),
    ]);
    await expect(writeGeneratedSkill(root)).resolves.toEqual({ ok: true, changed: [] });
    const second = await Promise.all([
      readFile(join(root, "hosts", "codex", "sestina-research-integrity", "SKILL.md"), "utf8"),
      readFile(join(root, "hosts", "codex", "sestina-research-integrity", "agents", "openai.yaml"), "utf8"),
      readFile(join(root, "src", "generated", "codex.ts"), "utf8"),
    ]);
    expect(second).toEqual(first);

    await writeFile(join(root, "hosts", "codex", "sestina-research-integrity", "SKILL.md"), `${first[0]}manual drift\n`, "utf8");
    await expect(checkGeneratedSkill(root)).resolves.toEqual({
      ok: false,
      drifted: ["hosts/codex/sestina-research-integrity/SKILL.md"],
    });
    expect(await readFile(join(root, "hosts", "codex", "sestina-research-integrity", "SKILL.md"), "utf8")).toContain("manual drift");
  });
});
