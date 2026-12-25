import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import {
  createProjectStateBackup,
  inspectProjectRecovery,
  migrateAgentProject,
  openKernelProject,
  openResearchDeliberationKernel,
  previewProjectStateRestore,
  readKernelReadonlyContext,
} from "@sestina/core";
import * as storage from "@sestina/storage";
import { parseAgentHost } from "@sestina/research";
import { agentFixture } from "../agent-fixture.js";
import {
  schema32HostShape,
  schema32WriterPreflight,
} from "./schema32-compatibility-fixture.js";

const host = {
  schemaVersion: "1.0.0" as const,
  product: "pi-cli" as const,
  version: "synthetic-1",
  mode: "supervised_host" as const,
  executableDigest: "a".repeat(64),
  configDigest: "b".repeat(64),
  credentialScope: "isolated_host_owned" as const,
  retention: "host_managed_unknown" as const,
};
const execution = {
  schemaVersion: "1.0.0" as const,
  boundary: "linux_brokered_v1" as const,
  configurationId: "synthetic-configuration-1",
  requestedModel: "synthetic-model-1",
  runtimeDigest: "c".repeat(64),
  network: {
    origin: "https://provider.example.test",
    maxConnections: 1,
    maxBytes: 1024,
    maxDurationMs: 1000,
  },
  authentication: {
    kind: "environment" as const,
    variable: "OPENAI_API_KEY" as const,
    credentialId: "synthetic-credential-1",
    generation: 1,
  },
};
const databasePath = (root: string) => join(root, ".sestina/state.sqlite");

afterEach(() => vi.restoreAllMocks());

async function inventory(
  root: string,
  prefix = "",
): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const name = `${prefix}${entry.name}`,
      path = join(root, entry.name);
    if (entry.isDirectory())
      Object.assign(files, await inventory(path, `${name}/`));
    else
      files[name] = createHash("sha256")
        .update(await readFile(path))
        .digest("hex");
  }
  return files;
}

async function schema32Fixture() {
  const f = await agentFixture();
  const oldRun = f.runs.create({
    requestId: "legacy-host",
    projectSessionId: "session-1",
    goal: "Synthetic historical Host task",
    scope: {
      ...f.scope,
      provider: { ...f.scope.provider, locality: "external" },
      host,
    },
  });
  f.runs.approve(oldRun.id, oldRun.revision, "synthetic-user");
  const oldDetails = f.runs.details(oldRun.id);
  f.k.close();
  // Synthetic historical fixture: 033 through the current format contain no
  // DDL except the later author tables, which are removed with the later ledger.
  const db = new DatabaseSync(databasePath(f.root));
  try {
    db.exec("DELETE FROM migrations WHERE version>=33");
    db.exec("DROP TABLE research_literature_register_events"); db.exec("DROP TABLE research_author_matrix_events");
  } finally {
    db.close();
  }
  return { ...f, oldRun, oldDetails };
}

function fingerprints(db: storage.StorageDatabase) {
  return Object.fromEntries(
    db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .filter(
        (row) =>
          ![
            "migrations",
            "maintenance_locks",
            "research_copy_inventory",
            "research_literature_register_events",
            "research_author_matrix_events",
          ].includes(row.name),
      )
      .map((row) => [row.name, storage.kernelTableFingerprint(db, row.name)]),
  );
}

it("033 advances only the feature-format ceiling and adds no DDL", () => {
  expect(storage.KERNEL_SCHEMA_VERSION).toBe(25);
  expect(storage.AGENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(58);
  const migration = storage.migration033;
  expect(migration).toMatchObject({
    version: 33,
    name: "033-host-execution-metadata",
  });
  const exec = vi.fn(),
    run = vi.fn();
  migration.up({ exec, run } as unknown as storage.StorageDatabase);
  expect(exec).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it("upgrades a verified schema32 copy, preserves old rows and shape, and backs up the old format", async () => {
  const f = await schema32Fixture();
  try {
    const old = await storage.openDatabase({
      path: databasePath(f.root),
      readOnly: true,
      immutable: true,
      migrate: false,
    });
    let rows: ReturnType<typeof fingerprints>;
    let shape: ReturnType<typeof old.all>;
    try {
      rows = fingerprints(old);
      shape = old.all(
        "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE tbl_name NOT IN ('research_literature_register_events','research_author_matrix_events') ORDER BY name",
      );
      expect(storage.readSchemaVersion(old)).toBe(32);
    } finally {
      old.close();
    }
    const before = await readFile(databasePath(f.root));
    const result = await migrateAgentProject({
      projectRoot: f.root,
      faultInjection: async (point) => {
        if (["migration_33", "validated", "before_swap"].includes(point))
          expect(await readFile(databasePath(f.root))).toEqual(before);
      },
    });
    expect(result).toMatchObject({
      state: "upgraded",
      sourceSchema: 32,
      targetSchema: storage.AGENT_SCHEMA_VERSION,
    });
    if (!result.backupPath) throw Error("missing_backup");
    const backup = await storage.openDatabase({
      path: result.backupPath,
      readOnly: true,
      immutable: true,
      migrate: false,
    });
    try {
      expect(storage.readSchemaVersion(backup)).toBe(32);
      expect(fingerprints(backup)).toEqual(rows);
    } finally {
      backup.close();
    }
    const k = await openResearchDeliberationKernel(f.root, f.options);
    try {
      expect(fingerprints(k.database)).toEqual(rows);
      expect(
        k.database.all(
          "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE tbl_name NOT IN ('research_literature_register_events','research_author_matrix_events') ORDER BY name",
        ),
      ).toEqual(shape);
      storage.verifyKernelTargetShape(k.database);
      expect((await k.agentRuns(f.cap)).details(f.oldRun.id)).toEqual(
        f.oldDetails,
      );
      expect(f.oldDetails.run.scope.host).not.toHaveProperty("execution");
      expect(
        k.database.get("SELECT name,status FROM migrations WHERE version=33"),
      ).toMatchObject({
        name: "033-host-execution-metadata",
        status: "completed",
      });
    } finally {
      k.close();
    }
  } finally {
    await f.close();
  }
});

it("retains existing execution JSON at the current schema and refuses the frozen max32 writer before any write", async () => {
  const f = await schema32Fixture();
  try {
    const k = await openResearchDeliberationKernel(f.root, f.options);
    const { run, grant } = await (async () => {
      try {
        const runs = await k.agentRuns(f.cap);
        const run = runs.create({
          requestId: "execution-host",
          projectSessionId: "session-1",
          goal: "Synthetic selected Host",
          scope: {
            ...f.scope,
            provider: { ...f.scope.provider, locality: "external" },
            host: parseAgentHost({ ...host, execution }),
          },
        });
        const grant = runs.approve(run.id, run.revision, "synthetic-user");
        expect(grant.scope.host?.execution).toEqual(execution);
        expect(storage.readSchemaVersion(k.database)).toBe(storage.AGENT_SCHEMA_VERSION);
        return { run, grant };
      } finally {
        k.close();
      }
    })();
    const before = await inventory(f.root),
      writableOpen = vi.fn();
    expect(() => {
      schema32HostShape(host);
    }).not.toThrow();
    expect(() => {
      schema32HostShape({ ...host, execution });
    }).toThrow("invalid_record");
    expect(() => {
      schema32WriterPreflight(databasePath(f.root), writableOpen);
    }).toThrow("future_schema");
    expect(writableOpen).not.toHaveBeenCalled();
    expect((await inventory(f.root))[".sestina/state.sqlite"]).toBe(
      before[".sestina/state.sqlite"],
    );
    const beforeReadonly = await inventory(f.root);
    expect((await readKernelReadonlyContext(f.root))?.source.schema).toBe(
      storage.AGENT_SCHEMA_VERSION,
    );
    expect(await inventory(f.root)).toEqual(beforeReadonly);
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try {
      expect(
        (await reopened.agentRuns(f.cap)).repository.grant(run.id, 1),
      ).toEqual(grant);
    } finally {
      reopened.close();
    }
  } finally {
    await f.close();
  }
});

it("refuses a future schema without research writes or backup creation", async () => {
  const f = await agentFixture();
  try {
    expect(storage.readSchemaVersion(f.k.database)).toBe(storage.AGENT_SCHEMA_VERSION);
    f.k.close();
    const db = new DatabaseSync(databasePath(f.root));
    try {
      db.prepare(
        "INSERT INTO migrations(version,name,status,runtime_version,started_at,finished_at) VALUES(?,'synthetic-future','completed','synthetic',1,1)",
      ).run(storage.AGENT_SCHEMA_VERSION + 1);
    } finally {
      db.close();
    }
    const before = await inventory(f.root);
    await expect(readKernelReadonlyContext(f.root)).rejects.toThrow(
      "future_schema",
    );
    expect(await inventory(f.root)).toEqual(before);
    await expect(openKernelProject(f.root)).rejects.toMatchObject({
      code: "future_schema",
    });
    const after = await inventory(f.root);
    // Writer acquisition owns separate operational lock files. Existing WAL
    // mode can create empty sidecars while inspecting, never research writes.
    for (const [name, hash] of Object.entries(before))
      if (!name.includes(".sestina-maintenance.sqlite"))
        expect(after[name]).toBe(hash);
    for (const name of Object.keys(after).filter((name) => !(name in before)))
      expect([
        ".sestina/state.sqlite-wal",
        ".sestina/state.sqlite-shm",
      ]).toContain(name);
    if (
      after[".sestina/state.sqlite-wal"] &&
      !before[".sestina/state.sqlite-wal"]
    )
      expect((await readFile(databasePath(f.root) + "-wal")).length).toBe(0);
  } finally {
    await f.close();
  }
});

it("rolls back a failed033 transaction in staging and keeps the source bytes recoverable", async () => {
  const f = await schema32Fixture();
  try {
    const before = await readFile(databasePath(f.root));
    const migration = storage.migration033;
    const up = vi.spyOn(migration, "up").mockImplementation((db) => {
      db.exec("CREATE TABLE synthetic_failed_migration (id INTEGER)");
      throw Error("synthetic_migration_failure");
    });
    await expect(migrateAgentProject({ projectRoot: f.root })).rejects.toThrow(
      "synthetic_migration_failure",
    );
    expect(await readFile(databasePath(f.root))).toEqual(before);
    const journal = JSON.parse(
      await readFile(join(f.root, ".sestina/.agent-migration.json"), "utf8"),
    ) as { id: string };
    const stage = await storage.openDatabase({
      path: join(
        f.root,
        ".sestina",
        `.agent-upgrade-${journal.id}`,
        "stage.sqlite",
      ),
      readOnly: true,
      immutable: true,
      migrate: false,
    });
    try {
      expect(storage.readSchemaVersion(stage)).toBe(32);
      expect(
        stage.get(
          "SELECT name FROM sqlite_schema WHERE name='synthetic_failed_migration'",
        ),
      ).toBeUndefined();
    } finally {
      stage.close();
    }
    up.mockRestore();
    await expect(
      migrateAgentProject({ projectRoot: f.root }),
    ).resolves.toMatchObject({
      sourceSchema: 32,
      targetSchema: storage.AGENT_SCHEMA_VERSION,
    });
    const k = await openResearchDeliberationKernel(f.root, f.options);
    try {
      expect((await k.agentRuns(f.cap)).details(f.oldRun.id)).toEqual(
        f.oldDetails,
      );
    } finally {
      k.close();
    }
  } finally {
    await f.close();
  }
});

it("backs up the current schema and still refuses to restore an older execution ledger", async () => {
  const f = await agentFixture();
  try {
    const backup = await createProjectStateBackup({
      projectRoot: f.root,
      kernelRecovery: true,
    });
    expect(backup.ok).toBe(true);
    if (!backup.ok) throw Error("backup_failed");
    expect(backup.value.databaseSchemaVersion).toBe(storage.AGENT_SCHEMA_VERSION);
    expect(
      await inspectProjectRecovery({
        projectRoot: f.root,
        kernelRecovery: true,
      }),
    ).toMatchObject({
      ok: true,
      value: {
        schema: {
          version: storage.AGENT_SCHEMA_VERSION,
          supportedVersion: storage.AGENT_SCHEMA_VERSION,
          supportedMinimum: storage.KERNEL_SCHEMA_VERSION,
        },
      },
    });
    f.runs.create({
      requestId: "after-backup",
      projectSessionId: "session-1",
      goal: "Synthetic later execution",
      scope: f.scope,
    });
    expect(
      await previewProjectStateRestore({
        projectRoot: f.root,
        backupId: backup.value.backupId,
        kernelRecovery: true,
      }),
    ).toMatchObject({
      ok: false,
      error: { recoveryReason: "execution_history_mismatch" },
    });
  } finally {
    await f.close();
  }
});
