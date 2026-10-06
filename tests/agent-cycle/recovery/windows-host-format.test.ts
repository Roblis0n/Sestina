import { expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { migration034, AGENT_SCHEMA_VERSION } from "@sestina/storage";
import { migrateAgentProject } from "@sestina/core";
import { agentFixture } from "../agent-fixture.js";

it("034 advances the feature ceiling without changing frozen migrations or table shape", async () => {
  expect(AGENT_SCHEMA_VERSION).toBe(34);
  expect(migration034).toMatchObject({ version: 34, name: "034-windows-pi-host" });
  const exec = vi.fn(), run = vi.fn();
  migration034.up({ exec, run } as never);
  expect(exec).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
  const f = await agentFixture();
  try {
    const before = f.runs.details(f.run.id);
    f.k.close();
    const path = join(f.root, ".sestina/state.sqlite"), db = new DatabaseSync(path);
    db.exec("DELETE FROM migrations WHERE version=34"); db.close();
    const migrated = await migrateAgentProject({ projectRoot: f.root });
    expect(migrated).toMatchObject({ sourceSchema: 33, targetSchema: 34, state: "upgraded" });
    const backup = new DatabaseSync(migrated.backupPath!, { readOnly: true });
    expect(backup.prepare("SELECT max(version) v FROM migrations").get()!.v).toBe(33); backup.close();
    const bytes = await readFile(path), writable = vi.fn();
    // Independent frozen 0219f0b writer preflight. Never use today's ceiling.
    const old = new DatabaseSync(path, { readOnly: true });
    try {
      expect(() => {
        if (Number(old.prepare("SELECT max(version) v FROM migrations WHERE status='completed'").get()!.v) > 33)
          throw Error("future_schema");
        writable();
      }).toThrow("future_schema");
    } finally { old.close(); }
    expect(writable).not.toHaveBeenCalled(); expect(await readFile(path)).toEqual(bytes);
    expect(before.grant?.scope.host).toBeUndefined();
  } finally { await f.close(); }
});
