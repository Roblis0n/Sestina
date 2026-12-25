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
import { AGENT_SCHEMA_VERSION, migration046 } from "@sestina/storage";
import { agentFixture } from "../agent-fixture.js";

it("upgrades format45 through the manuscript format46 gate and current format without changing the ledger or SQLite shape", async () => {
  expect(AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(58);
  const f = await agentFixture();
  try {
    const path = join(f.root, ".sestina/state.sqlite"),
      beforeRun = f.runs.details(f.run.id);
    f.k.close();
    const old = new DatabaseSync(path);
    old.exec("DELETE FROM migrations WHERE version>=46");
    old.exec("DROP TABLE research_literature_register_events"); old.exec("DROP TABLE research_author_matrix_events");
    const schemaBefore = old
      .prepare(
        "SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND tbl_name NOT IN ('research_literature_register_events','research_author_matrix_events') ORDER BY type,name",
      )
      .all();
    old.close();
    const original = await readFile(path);
    const result = await migrateAgentProject({
      projectRoot: f.root,
      faultInjection: async (point) => {
        if (point === "validated") expect(await readFile(path)).toEqual(original);
      },
    });
    expect(result).toMatchObject({ state: "upgraded", sourceSchema: 45, targetSchema: AGENT_SCHEMA_VERSION });
    const k = await openResearchDeliberationKernel(f.root, f.options);
    expect((await k.agentRuns(f.cap)).details(f.run.id)).toEqual(beforeRun);
    expect(k.schemaVersion).toBe(AGENT_SCHEMA_VERSION);
    expect(k.database.all<{ version: number; name: string; status: string }>(
      "SELECT version,name,status FROM migrations WHERE version>=46 ORDER BY version",
    )).toEqual([
      { version: 46, name: "046-manuscript-writing-workflows", status: "completed" },
      { version: 47, name: "047-analysis-preparation-statistics", status: "completed" },
      { version: 48, name: "048-scientific-figures", status: "completed" },
      { version: 49, name: "049-manuscript-bibliography-bindings", status: "completed" },
      { version: 50, name: "050-welch-two-sample", status: "completed" },
      { version: 51, name: "051-welch-reproduction-opinion-evidence", status: "completed" },
      { version: 52, name: "052-ols-hc3", status: "completed" },
      { version: 53, name: "053-ols-model-comparison", status: "completed" },
      { version: 54, name: "054-ols-reproduction", status: "completed" },
      { version: 55, name: "055-literature-register", status: "completed" },
      { version: 56, name: "056-author-evidence-matrix", status: "completed" },
      { version: 57, name: "057-manuscript-author-evidence", status: "completed" },
      { version: 58, name: "058-opinion-author-basis", status: "completed" },
      { version: 59, name: "059-csv-table-join", status: "completed" },
    ]);
    expect(k.database.all(
      "SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND tbl_name NOT IN ('research_literature_register_events','research_author_matrix_events') ORDER BY type,name",
    )).toEqual(schemaBefore);
    k.close();

    const writer = vi.fn(), unchanged = await readFile(path),
      previousWriter = () => {
        const db = new DatabaseSync(path, { readOnly: true });
        try {
          const version = db.prepare("SELECT max(version) version FROM migrations WHERE status='completed'").get();
          if (Number(version?.version) > 45) throw Error("future_schema");
          writer();
        } finally { db.close(); }
      };
    expect(previousWriter).toThrow("future_schema");
    expect(writer).not.toHaveBeenCalled();
    expect(await readFile(path)).toEqual(unchanged);

    const backup = await createProjectStateBackup({ projectRoot: f.root, kernelRecovery: true });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    expect(backup.value.databaseSchemaVersion).toBe(AGENT_SCHEMA_VERSION);
    const restore = { projectRoot: f.root, backupId: backup.value.backupId, kernelRecovery: true },
      preview = await previewProjectStateRestore(restore);
    if (!preview.ok) throw Error(JSON.stringify(preview.error));
    expect(await restoreProjectState({ ...restore, confirmed: true, expectedStateHash: preview.value.currentStateHash, expectedManifestHash: preview.value.manifestHash })).toMatchObject({ ok: true });
    expect((await readKernelReadonlyContext(f.root))?.source.schema).toBe(AGENT_SCHEMA_VERSION);

    const exec = vi.fn();
    migration046.up({ exec } as never);
    expect(exec).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});
