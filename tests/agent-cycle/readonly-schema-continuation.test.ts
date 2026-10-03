import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createKernelProject,
  openKernelProject,
  openResearchDeliberationKernel,
  readKernelReadonlyContext,
} from "@sestina/core";
import { AGENT_SCHEMA_VERSION, KERNEL_SCHEMA_VERSION } from "@sestina/storage";
import * as storage from "@sestina/storage";
import { agentFixture } from "./agent-fixture.js";

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function fixture(current = true) {
  const root = await mkdtemp(join(tmpdir(), "sestina-readonly-schema-"));
  roots.push(root);
  await createKernelProject({
    projectPath: root,
    title: "Synthetic read-only continuation",
    confirmed: true,
  });
  if (current) {
    const kernel = await openResearchDeliberationKernel(root, {
      resolveUser: () => undefined,
    });
    kernel.close();
  }
  return root;
}

async function inventory(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  async function visit(directory: string, prefix = "") {
    for (const item of (await readdir(directory, { withFileTypes: true })).sort(
      (a, b) => a.name.localeCompare(b.name),
    )) {
      const name = `${prefix}${item.name}`,
        path = join(directory, item.name);
      if (item.isDirectory()) {
        files[`${name}/`] = "directory";
        await visit(path, `${name}/`);
      } else {
        expect(item.isFile()).toBe(true);
        files[name] = createHash("sha256")
          .update(await readFile(path))
          .digest("hex");
      }
    }
  }
  await visit(root);
  return files;
}

function mutate(root: string, sql: string) {
  const db = new DatabaseSync(join(root, ".sestina/state.sqlite"));
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

async function rejectsWithoutWrites(
  root: string,
  expected?: string,
  live = false,
) {
  const before = await inventory(root);
  if (expected)
    await expect(readKernelReadonlyContext(root)).rejects.toThrow(expected);
  else await expect(readKernelReadonlyContext(root)).rejects.toThrow();
  const after = await inventory(root);
  expect(Object.keys(after)).toEqual(Object.keys(before));
  if (live) {
    delete before[".sestina/state.sqlite-shm"];
    delete after[".sestina/state.sqlite-shm"];
  }
  expect(after).toEqual(before);
}

describe("read-only Kernel continuation schema boundary", () => {
  it.each([false, true])(
    "reads and reports the actual supported schema; current=%s",
    async (current) => {
      const root = await fixture(current),
        before = await inventory(root);
      const context = await readKernelReadonlyContext(root);
      expect(context?.projectId).toMatch(/^rprj_/);
      expect(context?.source.schema).toBe(
        current ? AGENT_SCHEMA_VERSION : KERNEL_SCHEMA_VERSION,
      );
      expect(context?.source.canonicalHash).toMatch(/^[0-9a-f]{64}$/);
      expect(await readKernelReadonlyContext(root)).toEqual(context);
      expect(await inventory(root)).toEqual(before);
    },
  );

  it("rejects a genuine next schema without migrations, repair or sidecars", async () => {
    const root = await fixture();
    mutate(
      root,
      `INSERT INTO migrations(version,name,status,runtime_version,started_at,finished_at) VALUES(${AGENT_SCHEMA_VERSION + 1},'synthetic-future','completed','synthetic',1,1)`,
    );
    await rejectsWithoutWrites(root, "future_schema");
  });

  it("detects a future schema committed in WAL instead of reading the old schema", async () => {
    const root = await fixture();
    const db = new DatabaseSync(join(root, ".sestina/state.sqlite"));
    try {
      db.exec(
        `INSERT INTO migrations(version,name,status,runtime_version,started_at,finished_at) VALUES(${AGENT_SCHEMA_VERSION + 1},'synthetic-future','completed','synthetic',1,1)`,
      );
      expect(
        (await readFile(join(root, ".sestina/state.sqlite-wal"))).length,
      ).toBeGreaterThan(32);
      await rejectsWithoutWrites(root, "future_schema", true);
    } finally {
      db.close();
    }
    await rejectsWithoutWrites(root, "future_schema");
  });

  it("reads the latest canonical revision from stable live WAL without creating files or changing DB/WAL bytes", async () => {
    const f = await agentFixture();
    try {
      const checkpoint = await storage.openDatabase({
        path: join(f.root, ".sestina/state.sqlite"),
        readOnly: true,
        immutable: true,
        migrate: false,
      });
      let oldRevision: number;
      try {
        oldRevision = checkpoint.get<{ revision: number }>(
          "SELECT revision FROM research_project_state_heads",
        )!.revision;
      } finally {
        checkpoint.close();
      }
      const revision = f.k.brief(f.cap).projectStateRevision;
      expect(revision).toBeGreaterThan(oldRevision);
      expect(
        (await readFile(join(f.root, ".sestina/state.sqlite-wal"))).length,
      ).toBeGreaterThan(32);
      const before = await inventory(f.root);
      const context = await readKernelReadonlyContext(f.root);
      expect(context?.source.schema).toBe(AGENT_SCHEMA_VERSION);
      expect(context?.source.projectStateRevision).toBe(revision);
      const readOnly = await openKernelProject(f.root, true);
      try {
        expect(readOnly.readOnly).toBe(true);
        expect(() =>
          readOnly.raw.exec(
            "UPDATE migrations SET name='forbidden' WHERE version=33",
          ),
        ).toThrow();
      } finally {
        readOnly.close();
      }
      const after = await inventory(f.root);
      expect(Object.keys(after)).toEqual(Object.keys(before));
      delete before[".sestina/state.sqlite-shm"];
      delete after[".sestina/state.sqlite-shm"];
      expect(after).toEqual(before);
      expect(f.k.brief(f.cap).projectStateRevision).toBe(revision);
    } finally {
      await f.close();
    }
  });

  it("rejects a nonempty WAL without an existing regular SHM instead of creating it", async () => {
    const root = await fixture();
    await writeFile(join(root, ".sestina/state.sqlite-wal"), Buffer.alloc(32));
    await rejectsWithoutWrites(root, "read_snapshot_unavailable");
  });

  it.each([false, true])(
    "the checkpointed SQLite handle rejects SQL writes; current=%s",
    async (current) => {
      const root = await fixture(current),
        before = await inventory(root);
      const db = await openKernelProject(root, true, {
        readonlyImmutable: true,
      });
      try {
        expect(db.readOnly).toBe(true);
        expect(() =>
          db.raw.exec(
            "UPDATE migrations SET name='forbidden' WHERE version=25",
          ),
        ).toThrow();
      } finally {
        db.close();
      }
      expect(await inventory(root)).toEqual(before);
    },
  );

  it("rejects a commit racing the final snapshot check", async () => {
    const root = await fixture();
    let db: DatabaseSync | undefined,
      checks = 0;
    const hashFile = storage.hashFile;
    vi.spyOn(storage, "hashFile").mockImplementation(async (path) => {
      const hash = await hashFile(path);
      // Keep real hashing and real SQLite writes; inject only the commit timing.
      if (++checks === 2) {
        db = new DatabaseSync(path);
        db.exec(
          "UPDATE migrations SET finished_at=finished_at+1 WHERE version=33",
        );
      }
      return hash;
    });
    try {
      await expect(readKernelReadonlyContext(root)).rejects.toThrow(
        "read_snapshot_unavailable",
      );
      expect(checks).toBe(2);
    } finally {
      db?.close();
    }
  });

  it("rejects an incomplete current migration journal", async () => {
    const root = await fixture();
    mutate(root, "DELETE FROM migrations WHERE version=29");
    await rejectsWithoutWrites(root, "corrupt_state");
  });

  it("rejects a forged migration name", async () => {
    const root = await fixture();
    mutate(
      root,
      "UPDATE migrations SET name='synthetic-corrupt' WHERE version=33",
    );
    await rejectsWithoutWrites(root, "corrupt_state");
  });

  it("rejects missing canonical state without creating a replacement", async () => {
    const root = await fixture();
    mutate(root, "DROP TABLE research_project_state_heads");
    await rejectsWithoutWrites(root);
  });

  it("rejects a pending migration recovery marker without repairing it", async () => {
    const root = await fixture();
    await writeFile(
      join(root, ".sestina/.agent-migration.json"),
      '{"synthetic":"pending"}\n',
    );
    await rejectsWithoutWrites(root, "recovery_required");
  });

  it("rejects non-SQLite bytes without replacing the database", async () => {
    const root = await fixture();
    await writeFile(
      join(root, ".sestina/state.sqlite"),
      "synthetic corrupt database\n",
    );
    await rejectsWithoutWrites(root);
  });
});
