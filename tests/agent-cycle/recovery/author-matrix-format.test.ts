import { expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { KernelLiteratureRegister, migrateAgentProject, openResearchDeliberationKernel } from "@sestina/core";
import { AGENT_SCHEMA_VERSION } from "@sestina/storage";
import { agentFixture } from "../agent-fixture.js";

it("upgrades a format 55 project without changing its author screening history and rejects the old writer", async () => {
  expect(AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(58);
  const f = await agentFixture();
  try {
    new KernelLiteratureRegister(f.k.database, f.k.projectId).rules({ requestId: "rules", expectedRevision: 0, question: "Synthetic question", rules: "Synthetic inclusion rule" });
    const history = f.k.database.all("SELECT project_id,sequence,request_id,input_hash,data FROM research_literature_register_events ORDER BY sequence");
    const runs = f.runs.details(f.run.id);
    const path = join(f.root, ".sestina/state.sqlite");
    f.k.close();
    const old = new DatabaseSync(path);
    old.exec("DROP TABLE research_author_matrix_events");
    old.exec("DELETE FROM migrations WHERE version>=56");
    old.close();
    const before = await readFile(path);
    expect(await migrateAgentProject({ projectRoot: f.root, faultInjection: async point => {
      if (point === "validated") expect(await readFile(path)).toEqual(before);
    } })).toMatchObject({ state: "upgraded", sourceSchema: 55, targetSchema: AGENT_SCHEMA_VERSION });
    const k = await openResearchDeliberationKernel(f.root, f.options);
    expect(k.database.all("SELECT project_id,sequence,request_id,input_hash,data FROM research_literature_register_events ORDER BY sequence")).toEqual(history);
    expect((await k.agentRuns(f.cap)).details(f.run.id)).toEqual(runs);
    expect(k.database.get("SELECT name,status FROM migrations WHERE version=56")).toEqual({ name: "056-author-evidence-matrix", status: "completed" });
    k.close();
    const migrated = await readFile(path);
    const oldWriter = () => {
      const db = new DatabaseSync(path, { readOnly: true });
      try { if (Number(db.prepare("SELECT max(version) AS version FROM migrations WHERE status='completed'").get()?.version) > 55) throw Error("future_schema"); }
      finally { db.close(); }
    };
    expect(oldWriter).toThrow("future_schema");
    expect(await readFile(path)).toEqual(migrated);
  } finally { await f.close(); }
});

