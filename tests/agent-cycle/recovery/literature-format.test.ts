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
import { AGENT_SCHEMA_VERSION, migration041 } from "@sestina/storage";
import { agentFixture } from "../agent-fixture.js";

it("upgrades a schema40 copy to 41, keeps the ledger exact, backs up/restores and rejects the previous writer ceiling", async () => {
  const f = await agentFixture();
  try {
    const path = join(f.root, ".sestina/state.sqlite"),
      before = f.runs.details(f.run.id);
    f.k.close();
    const old = new DatabaseSync(path);
    old.exec("DELETE FROM migrations WHERE version=41");
    old.close();
    const original = await readFile(path);
    const result = await migrateAgentProject({
      projectRoot: f.root,
      faultInjection: async (point) => {
        if (point === "validated")
          expect(await readFile(path)).toEqual(original);
      },
    });
    expect(result).toMatchObject({
      state: "upgraded",
      sourceSchema: 40,
      targetSchema: 41,
    });
    const k = await openResearchDeliberationKernel(f.root, f.options);
    expect((await k.agentRuns(f.cap)).details(f.run.id)).toEqual(before);
    expect(k.schemaVersion).toBe(41);
    k.close();
    const writer = vi.fn(),
      unchanged = await readFile(path);
    // Frozen HEAD 60611a0 feature ceiling preflight: reject before opening a writer.
    const previousWriter = () => {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        const v = db
          .prepare(
            "SELECT max(version) version FROM migrations WHERE status='completed'",
          )
          .get();
        if (Number(v?.version) > 40) throw Error("future_schema");
      } finally {
        db.close();
      }
      writer();
    };
    expect(previousWriter).toThrow("future_schema");
    expect(writer).not.toHaveBeenCalled();
    expect(await readFile(path)).toEqual(unchanged);
    const backup = await createProjectStateBackup({
      projectRoot: f.root,
      kernelRecovery: true,
    });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    expect(backup.value.databaseSchemaVersion).toBe(41);
    const restore = {
        projectRoot: f.root,
        backupId: backup.value.backupId,
        kernelRecovery: true,
      },
      preview = await previewProjectStateRestore(restore);
    if (!preview.ok) throw Error(JSON.stringify(preview.error));
    expect(
      await restoreProjectState({
        ...restore,
        confirmed: true,
        expectedStateHash: preview.value.currentStateHash,
        expectedManifestHash: preview.value.manifestHash,
      }),
    ).toMatchObject({ ok: true });
    expect((await readKernelReadonlyContext(f.root))?.source.schema).toBe(41);
    expect(AGENT_SCHEMA_VERSION).toBe(41);
    const exec = vi.fn();
    migration041.up({ exec } as never);
    expect(exec).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});
