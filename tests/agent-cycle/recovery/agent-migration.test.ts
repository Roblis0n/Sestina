import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Socket } from "node:net";
import {
  openKernelProject,
  openResearchDeliberationKernel,
  createProjectStateBackup,
  recoverInterruptedProjectStateRestore,
} from "@sestina/core";
import { AGENT_SCHEMA_VERSION, openDatabase, withTransaction } from "@sestina/storage";
import { agentFixture } from "../agent-fixture.js";
import {
  buildProcessDriver,
  killAtCheckpoint,
} from "../../post-0.2/process-harness.js";

async function oldFixture() {
  const f = await agentFixture();
  const before = f.runs.details(f.run.id);
  // A synthetic S07 store: no continuity records, exact historical migration
  // chain through 030, and a genuinely user-approved pre-context Grant.
  withTransaction(f.k.database, () =>
    f.k.database.withKernelWrite("migration", () => {
      f.k.database.exec("DROP TABLE research_continuity");
      f.k.database.exec("DROP TABLE research_literature_register_events"); f.k.database.exec("DROP TABLE research_author_matrix_events");
      f.k.database.run("DELETE FROM migrations WHERE version>=31");
    }),
  );
  f.k.close();
  return { ...f, before };
}

it("W23 opening an S07 project upgrades a verified copy before exposing writable state", async () => {
  const f = await oldFixture();
  try {
    const db = await openKernelProject(f.root);
    try {
      expect(
        db.get<{ v: number }>("SELECT max(version) v FROM migrations")?.v,
      ).toBe(AGENT_SCHEMA_VERSION);
    } finally {
      db.close();
    }
    const k = await openResearchDeliberationKernel(f.root, f.options);
    try {
      const runs = await k.agentRuns(f.cap);
      expect(runs.details(f.run.id)).toEqual(f.before);
      expect(runs.repository.grant(f.run.id, 1).scope).not.toHaveProperty(
        "context",
      );
    } finally {
      k.close();
    }
  } finally {
    await f.close();
  }
});

let directory: string;
let driver: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "sestina-upgrade-process-"));
});
afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

it.each([
  "staged",
  "migration_31",
  "migration_32",
  "migration_33",
  "migration_34",
  "validated",
  "old_database_moved",
  "database_installed",
])(
  "W23 independent process kill at %s preserves source and resumes without replay",
  async (point) => {
    driver ??= await buildProcessDriver(
      directory,
      "tests/agent-cycle/recovery/migration-driver.ts",
    );
    const f = await oldFixture();
    try {
      const original = await readFile(join(f.root, ".sestina", "state.sqlite"));
      expect((await killAtCheckpoint(driver, [f.root, point])).point).toBe(
        point,
      );
      if (["staged", "migration_31", "migration_32", "migration_33", "migration_34", "validated"].includes(point))
        expect(
          await readFile(join(f.root, ".sestina", "state.sqlite")),
        ).toEqual(original);
      const k = await openResearchDeliberationKernel(f.root, f.options);
      try {
        const runs = await k.agentRuns(f.cap);
        expect(runs.details(f.run.id)).toEqual(f.before);
        const inventory = k.database.all<{ location_token: string }>(
          "SELECT location_token FROM research_copy_inventory WHERE copy_id LIKE 'agent-schema-%'",
        );
        expect(inventory.length).toBeGreaterThan(0);
        if (point === "staged") {
          const copies = await k.privacyCopyPreview(f.cap);
          for (const name of (
            await readdir(join(f.root, ".sestina", "backups"))
          ).filter((n) => /^sestina-v30-backup-.*\.sqlite$/.test(n)))
            expect(
              copies.files.some(
                (file) => file.locationToken === `backups/${name}`,
              ),
            ).toBe(true);
        }
        const backup = await openDatabase({
          path: join(f.root, ".sestina", inventory.at(-1)!.location_token),
          readOnly: true,
          immutable: true,
          migrate: false,
        });
        try {
          expect(
            backup.get<{ v: number }>("SELECT max(version) v FROM migrations")
              ?.v,
          ).toBe(30);
        } finally {
          backup.close();
        }
      } finally {
        k.close();
      }
    } finally {
      await f.close();
    }
  },
);

it("W23 migration carries committed WAL send facts from a killed writer without dispatching again", async () => {
  driver ??= await buildProcessDriver(
    directory,
    "tests/agent-cycle/recovery/migration-driver.ts",
  );
  const f = await oldFixture();
  try {
    const observation = await killAtCheckpoint(driver, [f.root, "wal"]);
    expect(
      (await readFile(join(f.root, ".sestina", "state.sqlite-wal"))).length,
    ).toBeGreaterThan(0);
    const k = await openResearchDeliberationKernel(f.root, f.options);
    try {
      const runs = await k.agentRuns(f.cap);
      expect(runs.details(f.run.id)).toEqual(observation.details);
      expect(
        runs.details(f.run.id).records.filter((r) => r.kind === "attempt"),
      ).toHaveLength(1);
    } finally {
      k.close();
    }
  } finally {
    await f.close();
  }
});

it("W23 an independent process killed during the restore swap recovers locally without changing execution facts", async () => {
  driver ??= await buildProcessDriver(
    directory,
    "tests/agent-cycle/recovery/migration-driver.ts",
  );
  const f = await agentFixture();
  try {
    const before = f.runs.details(f.run.id);
    const backup = await createProjectStateBackup({
      projectRoot: f.root,
      kernelRecovery: true,
    });
    if (!backup.ok) throw Error("backup_failed");
    f.k.close();
    expect(
      (
        await killAtCheckpoint(driver, [
          f.root,
          "restore_swap",
          backup.value.backupId,
        ])
      ).point,
    ).toBe("restore_swap");
    await expect(openKernelProject(f.root)).rejects.toMatchObject({
      code: "recovery_required",
    });
    const network = vi
      .spyOn(Socket.prototype, "connect")
      .mockImplementation(() => {
        throw Error("unexpected_network");
      });
    try {
      const recovered = await recoverInterruptedProjectStateRestore({
        projectRoot: f.root,
        confirmed: true,
        kernelRecovery: true,
      });
      expect(recovered).toEqual({
        ok: true,
        value: { recovered: true, networkUsed: false },
      });
      const k = await openResearchDeliberationKernel(f.root, f.options);
      try {
        expect((await k.agentRuns(f.cap)).details(f.run.id)).toEqual(before);
      } finally {
        k.close();
      }
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  } finally {
    await f.close();
  }
});
