import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import paths from "../agent-corrector-files.json" with { type: "json" };

// Source imports use the checked-in host files; standalone builds carry those
// same files alongside index.js. Normalize checkout line endings as generation does.
const bundled = new URL("./agent-corrector/", import.meta.url);
const root = existsSync(new URL("SKILL.md", bundled))
  ? bundled : new URL("../hosts/codex/agent-corrector/", import.meta.url);
const entries = paths.map(path => [path, `${readFileSync(new URL(path, root), "utf8").replaceAll("\r\n", "\n").replaceAll("\r", "\n").replace(/\n*$/u, "")}\n`] as const);

const files = new Map(entries);
function file(path: string): string {
  const content = files.get(path);
  if (content === undefined) throw Error(`agent_corrector_file_missing:${path}`);
  return content;
}

export const CODEX_AGENT_CORRECTOR_SKILL = file("SKILL.md");
export const CODEX_AGENT_CORRECTOR_OPENAI_YAML = file("agents/openai.yaml");
export const AGENT_CORRECTOR_REFERENCE_FILES = Object.freeze({
  "references/drift-rubrics.md": file("references/drift-rubrics.md"),
  "references/intervention-contract.md": file("references/intervention-contract.md"),
  "references/task-anchor.md": file("references/task-anchor.md"),
});
export const AGENT_CORRECTOR_GENERATED_FILES = Object.freeze({
  "SKILL.md": CODEX_AGENT_CORRECTOR_SKILL,
  "agents/openai.yaml": CODEX_AGENT_CORRECTOR_OPENAI_YAML,
  ...AGENT_CORRECTOR_REFERENCE_FILES,
});

const digest = createHash("sha256");
for (const [path, content] of [...entries].sort(([left], [right]) => left.localeCompare(right))) {
  digest.update(path, "utf8").update("\0", "utf8").update(content, "utf8").update("\0", "utf8");
}
export const AGENT_CORRECTOR_BUNDLE_HASH = digest.digest("hex");
