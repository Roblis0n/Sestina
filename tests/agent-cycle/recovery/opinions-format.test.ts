import { expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import {
  migrateAgentProject,
  openResearchDeliberationKernel,
  createProjectStateBackup,
  previewProjectStateRestore,
  restoreProjectState,
  readKernelReadonlyContext,
} from "@sestina/core";
import { AGENT_SCHEMA_VERSION } from "@sestina/storage";
import { agentFixture } from "../agent-fixture.js";

it("upgrades a schema42 copy through opinion and later formats without rewriting its ledger, restores it and fences the previous writer", async () => {
  expect(AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(43);
  const f = await agentFixture();
  try {
    const path = join(f.root, ".sestina/state.sqlite"),
      before = f.runs.details(f.run.id);
    f.k.close();
    const old = new DatabaseSync(path);
    old.exec("DELETE FROM migrations WHERE version>=43");
    old.exec("DROP TABLE research_literature_register_events"); old.exec("DROP TABLE research_author_matrix_events");
    old.close();
    const original = await readFile(path);
    const result = await migrateAgentProject({
      projectRoot: f.root,
      faultInjection: async (point) => {
        if (point === "validated") expect(await readFile(path)).toEqual(original);
      },
    });
    expect(result).toMatchObject({ state: "upgraded", sourceSchema: 42, targetSchema: AGENT_SCHEMA_VERSION });
    const k = await openResearchDeliberationKernel(f.root, f.options);
    expect((await k.agentRuns(f.cap)).details(f.run.id)).toEqual(before);
    expect(k.schemaVersion).toBe(AGENT_SCHEMA_VERSION);
    k.close();
    const writer = vi.fn(), unchanged = await readFile(path);
    const previousWriter = () => {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        const v = db.prepare("SELECT max(version) version FROM migrations WHERE status='completed'").get();
        if (Number(v?.version) > 42) throw Error("future_schema");
      } finally { db.close(); }
      writer();
    };
    expect(previousWriter).toThrow("future_schema");
    expect(writer).not.toHaveBeenCalled();
    expect(await readFile(path)).toEqual(unchanged);
    const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    expect(backup.value.databaseSchemaVersion).toBe(AGENT_SCHEMA_VERSION);
    const restore = { projectRoot: f.root, backupId: backup.value.backupId, kernelRecovery: true };
    const preview = await previewProjectStateRestore(restore);
    if (!preview.ok) throw Error(JSON.stringify(preview.error));
    expect(await restoreProjectState({ ...restore, confirmed: true,
      expectedStateHash: preview.value.currentStateHash,
      expectedManifestHash: preview.value.manifestHash,
    })).toMatchObject({ ok: true });
    expect((await readKernelReadonlyContext(f.root))?.source.schema).toBe(AGENT_SCHEMA_VERSION);
  } finally { await f.close(); }
});
