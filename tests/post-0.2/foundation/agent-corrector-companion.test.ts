import { expect,it } from "vitest";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { checkGeneratedSkill } from "../../../integrations/skills/generate.js";

it("G7: the merged companion remains generated, ephemeral and explicitly draft-only",async()=>{
  const root=resolve("integrations/skills");
  await expect(checkGeneratedSkill(root)).resolves.toEqual({ok:true,drifted:[]});
  const skill=await readFile(resolve(root,"hosts/codex/agent-corrector/SKILL.md"),"utf8");
  expect((await readFile(resolve(root,"canonical/agent-corrector/SKILL.md"),"utf8")).replaceAll("\r\n","\n")).toBe(skill);
  expect(skill).toContain("A user must explicitly request the");
  expect(skill).toContain("MCP surface is read-only");
  expect(skill).toContain("Do not retry submission");
  expect(skill).toContain("not a committed research change");
  expect(await readFile(resolve(root,"hosts/codex/agent-corrector/references/task-anchor.md"),"utf8")).toContain("requested_outcome");
});
