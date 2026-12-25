import { expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { migrateAgentProject, openResearchDeliberationKernel, createProjectStateBackup, previewProjectStateRestore, restoreProjectState, readKernelReadonlyContext } from "@sestina/core";
import { AGENT_SCHEMA_VERSION } from "@sestina/storage";
import * as storage from "@sestina/storage";
import { agentFixture } from "../agent-fixture.js";

it("gates Welch reproduction and opinion evidence at format51 without rewriting history, and restores its backup", async () => {
  expect(AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(58);
  const f = await agentFixture();
  try {
    const path = join(f.root, ".sestina/state.sqlite"), beforeRun = f.runs.details(f.run.id);
    f.k.close();
    const old = new DatabaseSync(path);
    old.exec("DELETE FROM migrations WHERE version>=51");
    old.exec("DROP TABLE research_literature_register_events"); old.exec("DROP TABLE research_author_matrix_events");
    const shape = old.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND tbl_name NOT IN ('research_literature_register_events','research_author_matrix_events') ORDER BY type,name").all();
    old.close();
    const original = await readFile(path);
    expect(await migrateAgentProject({ projectRoot: f.root, faultInjection: async point => {
      if (point === "validated") expect(await readFile(path)).toEqual(original);
    } })).toMatchObject({ state: "upgraded", sourceSchema: 50, targetSchema: storage.AGENT_SCHEMA_VERSION });
    const k = await openResearchDeliberationKernel(f.root, f.options);
    expect((await k.agentRuns(f.cap)).details(f.run.id)).toEqual(beforeRun);
    expect(k.database.all("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND tbl_name NOT IN ('research_literature_register_events','research_author_matrix_events') ORDER BY type,name")).toEqual(shape);
    expect(k.database.get("SELECT name,status FROM migrations WHERE version=51")).toEqual({ name: "051-welch-reproduction-opinion-evidence", status: "completed" });
    k.close();
    const beforeRejectedWriter = await readFile(path), writer = vi.fn();
    const previousWriter = () => {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        if (Number(db.prepare("SELECT max(version) version FROM migrations WHERE status='completed'").get()?.version) > 50) throw Error("future_schema");
        writer();
      } finally { db.close(); }
    };
    expect(previousWriter).toThrow("future_schema");
    expect(writer).not.toHaveBeenCalled();
    expect(await readFile(path)).toEqual(beforeRejectedWriter);
    const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    expect(backup.value.databaseSchemaVersion).toBe(storage.AGENT_SCHEMA_VERSION);
    const restore = { projectRoot: f.root, backupId: backup.value.backupId, kernelRecovery: true };
    const preview = await previewProjectStateRestore(restore);
    if (!preview.ok) throw Error(JSON.stringify(preview.error));
    expect(await restoreProjectState({ ...restore, confirmed: true, expectedStateHash: preview.value.currentStateHash, expectedManifestHash: preview.value.manifestHash })).toMatchObject({ ok: true });
    expect((await readKernelReadonlyContext(f.root))?.source.schema).toBe(storage.AGENT_SCHEMA_VERSION);
    const exec = vi.fn();
    const migration = (storage as Record<string, unknown>).migration051 as { up(db: { exec: typeof exec }): void };
    migration.up({ exec });
    expect(exec).not.toHaveBeenCalled();
  } finally { await f.close(); }
});
