import { expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { migration034, migration035, migration036, migration037, migration038, migration039, AGENT_SCHEMA_VERSION } from "@sestina/storage";
import { migrateAgentProject } from "@sestina/core";
import { agentFixture } from "../agent-fixture.js";

it("reserves a new project format for persisted managed workflow scopes", () => {
  expect(AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(58);
  expect(migration039).toMatchObject({ version: 39, name: "039-managed-pi-research-workflows" });
});

it.each([34, 35, 36, 37, 38])("migrates schema %s to current format without changing frozen migrations or prior records", async sourceSchema => {
  expect(AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(58);
  expect(migration035).toMatchObject({ version: 35, name: "035-managed-pi-task" });
  expect(migration034).toMatchObject({ version: 34, name: "034-windows-pi-host" });
  const exec = vi.fn(), run = vi.fn();
  migration034.up({ exec, run } as never);
  migration035.up({ exec, run } as never);
  expect(migration036).toMatchObject({version:36,name:"036-managed-pi-team"}); migration036.up({exec,run} as never);
  expect(migration037).toMatchObject({version:37,name:"037-pi-task-analysis"}); migration037.up({exec,run} as never);
  expect(migration038).toMatchObject({version:38,name:"038-team-analysis-review"}); migration038.up({exec,run} as never);
  expect(migration039).toMatchObject({version:39,name:"039-managed-pi-research-workflows"}); migration039.up({exec,run} as never);
  expect(exec).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
  const f = await agentFixture();
  try {
    const before = f.runs.details(f.run.id);
    f.k.close();
    const path = join(f.root, ".sestina/state.sqlite"), db = new DatabaseSync(path);
    db.prepare("DELETE FROM migrations WHERE version>?").run(sourceSchema); db.exec("DROP TABLE research_literature_register_events"); db.exec("DROP TABLE research_author_matrix_events"); db.close();
    const migrated = await migrateAgentProject({ projectRoot: f.root });
    expect(migrated).toMatchObject({ sourceSchema, targetSchema: AGENT_SCHEMA_VERSION, state: "upgraded" });
    const backup = new DatabaseSync(migrated.backupPath, { readOnly: true });
    expect(backup.prepare("SELECT max(version) v FROM migrations").get()!.v).toBe(sourceSchema); backup.close();
    const bytes = await readFile(path), writable = vi.fn();
    // Frozen 0219f0b (33) / fcdbc5b9 (34) preflight, never today's ceiling.
    const old = new DatabaseSync(path, { readOnly: true });
    try {
      expect(() => {
        if (Number(old.prepare("SELECT max(version) v FROM migrations WHERE status='completed'").get()!.v) > sourceSchema)
          throw Error("future_schema");
        writable();
      }).toThrow("future_schema");
    } finally { old.close(); }
    expect(writable).not.toHaveBeenCalled(); expect(await readFile(path)).toEqual(bytes);
    expect(before.grant?.scope.host).toBeUndefined();
  } finally { await f.close(); }
});
