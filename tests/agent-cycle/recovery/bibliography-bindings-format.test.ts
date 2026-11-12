import { expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import {
  migrateAgentProject, openResearchDeliberationKernel,
  createProjectStateBackup, previewProjectStateRestore,
  restoreProjectState, readKernelReadonlyContext,
} from "@sestina/core";
import { AGENT_SCHEMA_VERSION, migration049 } from "@sestina/storage";
import { agentFixture } from "../agent-fixture.js";

it("protects bibliography bindings with format49 and preserves format48 state through upgrade and recovery", async () => {
  expect(AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(49);
  const f = await agentFixture();
  try {
    const path = join(f.root, ".sestina/state.sqlite"), beforeRun = f.runs.details(f.run.id);
    f.k.close();
    const old = new DatabaseSync(path);
    old.exec("DELETE FROM migrations WHERE version>=49");
    old.exec("DROP TABLE research_literature_register_events"); old.exec("DROP TABLE research_author_matrix_events");
    const shape = old.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND tbl_name NOT IN ('research_literature_register_events','research_author_matrix_events') ORDER BY type,name").all();
    old.close();
    const original = await readFile(path);
    const result = await migrateAgentProject({ projectRoot: f.root, faultInjection: async (point) => {
      if (point === "validated") expect(await readFile(path)).toEqual(original);
    } });
    expect(result).toMatchObject({ state: "upgraded", sourceSchema: 48, targetSchema: AGENT_SCHEMA_VERSION });
    const k = await openResearchDeliberationKernel(f.root, f.options);
    expect(k.schemaVersion).toBe(AGENT_SCHEMA_VERSION);
    expect((await k.agentRuns(f.cap)).details(f.run.id)).toEqual(beforeRun);
    expect(k.database.all("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND tbl_name NOT IN ('research_literature_register_events','research_author_matrix_events') ORDER BY type,name")).toEqual(shape);
    expect(k.database.get("SELECT version,name,status FROM migrations WHERE version=49")).toEqual({ version: 49, name: "049-manuscript-bibliography-bindings", status: "completed" });
    k.close();
    const writer = vi.fn(), unchanged = await readFile(path);
    const oldWriter = () => {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        const row = db.prepare("SELECT max(version) version FROM migrations WHERE status='completed'").get();
        if (Number(row?.version) > 48) throw Error("future_schema");
        writer();
      } finally { db.close(); }
    };
    expect(oldWriter).toThrow("future_schema");
    expect(writer).not.toHaveBeenCalled();
    expect(await readFile(path)).toEqual(unchanged);
    const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    expect(backup.value.databaseSchemaVersion).toBe(AGENT_SCHEMA_VERSION);
    const restore = { projectRoot: f.root, backupId: backup.value.backupId, kernelRecovery: true };
    const preview = await previewProjectStateRestore(restore);
    if (!preview.ok) throw Error(JSON.stringify(preview.error));
    expect(await restoreProjectState({ ...restore, confirmed: true, expectedStateHash: preview.value.currentStateHash, expectedManifestHash: preview.value.manifestHash })).toMatchObject({ ok: true });
    expect((await readKernelReadonlyContext(f.root))?.source.schema).toBe(AGENT_SCHEMA_VERSION);
    const exec = vi.fn();
    migration049.up({ exec } as never);
    expect(exec).not.toHaveBeenCalled();
  } finally { await f.close(); }
});
