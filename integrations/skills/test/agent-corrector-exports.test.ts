import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import * as source from "../src/index.js";

const packageRoot = resolve("integrations/skills");
const run = promisify(execFile);

it("preserves the five Agent Corrector exports in source and a standalone ESM build", async () => {
  const paths = ["SKILL.md", "agents/openai.yaml", "references/drift-rubrics.md", "references/intervention-contract.md", "references/task-anchor.md"];
  const contents = await Promise.all(paths.map(async path => (await readFile(join(packageRoot, "hosts/codex/agent-corrector", path), "utf8")).replaceAll("\r\n", "\n").replaceAll("\r", "\n").replace(/\n*$/u, "") + "\n"));
  const expected = Object.fromEntries(paths.map((path, index) => [path, contents[index]]));
  expect(source.CODEX_AGENT_CORRECTOR_SKILL).toBe(expected["SKILL.md"]);
  expect(source.CODEX_AGENT_CORRECTOR_OPENAI_YAML).toBe(expected["agents/openai.yaml"]);
  expect(source.AGENT_CORRECTOR_REFERENCE_FILES).toEqual(Object.fromEntries(Object.entries(expected).slice(2)));
  expect(source.AGENT_CORRECTOR_GENERATED_FILES).toEqual(expected);
  expect(source.AGENT_CORRECTOR_BUNDLE_HASH).toBe("3cead69367f6374d859777741fdffdec95de7aa1588e9664f815db41c5ab9cb5");
  expect(Object.isFrozen(source.AGENT_CORRECTOR_REFERENCE_FILES)).toBe(true);
  expect(Object.isFrozen(source.AGENT_CORRECTOR_GENERATED_FILES)).toBe(true);

  const root = await mkdtemp(join(tmpdir(), "sestina-skills-build-"));
  try {
    await run(process.execPath, [join(packageRoot, "build.mjs"), root]);
    await writeFile(join(root, "package.json"), '{"type":"module"}');
    const built = await import(pathToFileURL(join(root, "index.js")).href) as typeof source;
    expect(built.CODEX_AGENT_CORRECTOR_SKILL).toBe(source.CODEX_AGENT_CORRECTOR_SKILL);
    expect(built.CODEX_AGENT_CORRECTOR_OPENAI_YAML).toBe(source.CODEX_AGENT_CORRECTOR_OPENAI_YAML);
    expect(built.AGENT_CORRECTOR_REFERENCE_FILES).toEqual(source.AGENT_CORRECTOR_REFERENCE_FILES);
    expect(built.AGENT_CORRECTOR_GENERATED_FILES).toEqual(source.AGENT_CORRECTOR_GENERATED_FILES);
    expect(built.AGENT_CORRECTOR_BUNDLE_HASH).toBe(source.AGENT_CORRECTOR_BUNDLE_HASH);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
