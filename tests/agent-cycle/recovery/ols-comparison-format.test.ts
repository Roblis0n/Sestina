import { expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import {
  createProjectStateBackup,
  migrateAgentProject,
  openResearchDeliberationKernel,
  previewProjectStateRestore,
  readKernelReadonlyContext,
  restoreProjectState,
} from "@sestina/core";
import * as storage from "@sestina/storage";
import { agentFixture } from "../agent-fixture.js";

it("upgrades the closed format 52 without rewriting its ledger and restores a current-format backup", async () => {
  expect(storage.AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(58);
  const f = await agentFixture();
  try {
    const path = join(f.root, ".sestina/state.sqlite");
    const originalRun = f.runs.details(f.run.id);
    f.k.close();
    // This fixture has only format-52-compatible content. Reopen it at that
    // format to exercise the migration's copy-and-verify boundary.
    const old = new DatabaseSync(path);
    old.exec("DELETE FROM migrations WHERE version>=53");
    old.exec("DROP TABLE research_literature_register_events"); old.exec("DROP TABLE research_author_matrix_events");
    const shape = old.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND tbl_name NOT IN ('research_literature_register_events','research_author_matrix_events') ORDER BY type,name").all();
    const priorLedger = old.prepare("SELECT kind,record_id,sequence,data FROM research_agent_records ORDER BY kind,record_id").all();
    old.close();
    const before = await readFile(path);
    const oldBackup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
    if (!oldBackup.ok) throw Error(JSON.stringify(oldBackup.error));
    expect(oldBackup.value.databaseSchemaVersion).toBe(52);
    const migration = await migrateAgentProject({ projectRoot: f.root, faultInjection: async point => {
      if (point === "validated") expect(await readFile(path)).toEqual(before);
    } });
    expect(migration).toMatchObject({ state: "upgraded", sourceSchema: 52, targetSchema: storage.AGENT_SCHEMA_VERSION });
    const k = await openResearchDeliberationKernel(f.root, f.options);
    expect((await k.agentRuns(f.cap)).details(f.run.id)).toEqual(originalRun);
    expect(k.database.all("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND tbl_name NOT IN ('research_literature_register_events','research_author_matrix_events') ORDER BY type,name")).toEqual(shape);
    expect(k.database.all("SELECT kind,record_id,sequence,data FROM research_agent_records ORDER BY kind,record_id")).toEqual(priorLedger);
    expect(k.database.get("SELECT name,status FROM migrations WHERE version=53")).toEqual({ name: "053-ols-model-comparison", status: "completed" });
    k.close();

    const migrated = await readFile(path), oldWriter = vi.fn();
    const oldWriterOpen = () => {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        if (Number(db.prepare("SELECT max(version) AS version FROM migrations WHERE status='completed'").get()?.version) > 52) throw Error("future_schema");
        oldWriter();
      } finally { db.close(); }
    };
    expect(oldWriterOpen).toThrow("future_schema");
    expect(oldWriter).not.toHaveBeenCalled();
    expect(await readFile(path)).toEqual(migrated);

    const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    expect(backup.value.databaseSchemaVersion).toBe(storage.AGENT_SCHEMA_VERSION);
    const restore = { projectRoot: f.root, backupId: backup.value.backupId, kernelRecovery: true };
    const preview = await previewProjectStateRestore(restore);
    if (!preview.ok) throw Error(JSON.stringify(preview.error));
    expect(await restoreProjectState({ ...restore, confirmed: true, expectedStateHash: preview.value.currentStateHash, expectedManifestHash: preview.value.manifestHash })).toMatchObject({ ok: true });
    expect((await readKernelReadonlyContext(f.root))?.source.schema).toBe(storage.AGENT_SCHEMA_VERSION);
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    expect((await reopened.agentRuns(f.cap)).details(f.run.id)).toEqual(originalRun);
    reopened.close();
    // A pre-upgrade backup can be restored only while execution history still
    // agrees, then the current runtime re-applies its normal forward migration.
    const oldRestore = { projectRoot: f.root, backupId: oldBackup.value.backupId, kernelRecovery: true };
    const oldPreview = await previewProjectStateRestore(oldRestore);
    if (!oldPreview.ok) throw Error(JSON.stringify(oldPreview.error));
    expect(await restoreProjectState({ ...oldRestore, confirmed: true, expectedStateHash: oldPreview.value.currentStateHash, expectedManifestHash: oldPreview.value.manifestHash })).toMatchObject({ ok: true });
    expect((await readKernelReadonlyContext(f.root))?.source.schema).toBe(52);
    expect(await migrateAgentProject({ projectRoot: f.root })).toMatchObject({ state: "upgraded", sourceSchema: 52, targetSchema: storage.AGENT_SCHEMA_VERSION });
    const reupgraded = await openResearchDeliberationKernel(f.root, f.options);
    expect((await reupgraded.agentRuns(f.cap)).details(f.run.id)).toEqual(originalRun);
    reupgraded.close();
    const exec = vi.fn();
    const gate = (storage as unknown as Record<string, { up(db: { exec: typeof exec }): void }>).migration053;
    if (!gate) throw Error("missing_format_gate");
    gate.up({ exec });
    expect(exec).not.toHaveBeenCalled();
  } finally { await f.close(); }
});
