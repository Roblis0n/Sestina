import { randomUUID } from "node:crypto";
import { setTimeout as waitForLease } from "node:timers/promises";
import { basename, join, resolve } from "node:path";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
} from "node:fs/promises";
import {
  AGENT_SCHEMA_VERSION,
  acquireProjectWriteLease,
  backupDatabase,
  hashFile,
  kernelTableFingerprint,
  MaintenanceGuard,
  migration026,
  migration027,
  migration028,
  migration029,
  migration030,
  migration031,
  migration032,
  migration033,
  migration034,
  migration035,
  migration036,
  migration037,
  migration038,
  migration039,
  migration040, migration041, migration042, migration043, migration044, migration045, migration046, migration047, migration048, migration049, migration050, migration051, migration052, migration053, migration054, migration055, migration056, migration057, migration058, migration059,
  openDatabase,
  readSchemaVersion,
  withTransaction,
  type StorageDatabase,
} from "@sestina/storage";
import { validateKernelDatabase } from "@sestina/research-store";
import {
  KernelFault,
  kernelCanonicalJson,
  kernelHash,
  kernelRecord,
} from "@sestina/research";
import { materialCopyRefs, verifyMaterialCopy } from "./material-copies.js";

export type AgentMigrationFaultPoint =
  | "staged"
  | `migration_${number}`
  | "validated"
  | "before_swap"
  | "old_database_moved"
  | "database_installed";
export interface AgentMigrationOptions {
  readonly projectRoot: string;
  readonly writerLeaseOwned?: boolean;
  readonly faultInjection?: (
    point: AgentMigrationFaultPoint,
  ) => void | Promise<void>;
}
const journalName = ".agent-migration.json";
const databaseName = "state.sqlite";
const suffixes = ["", "-wal", "-shm"] as const;
const migrations = [
  migration026,
  migration027,
  migration028,
  migration029,
  migration030,
  migration031,
  migration032,
  migration033,
  migration034,
  migration035,
  migration036,
  migration037,
  migration038,
  migration039,
  migration040, migration041, migration042, migration043, migration044, migration045, migration046, migration047, migration048, migration049, migration050, migration051, migration052, migration053, migration054, migration055, migration056, migration057, migration058, migration059,
];
interface Journal {
  schemaVersion: "1.0.0";
  id: string;
  projectId: string;
  sourceSchema: number;
  sourceHash: string;
  sourceWalHash: string | null;
  backupName: string;
  backupHash: string;
  targetHash: string | null;
  stage: "staged" | "validated" | "swapping" | "installed";
}
async function info(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
async function fileHash(path: string): Promise<string | null> {
  const s = await info(path);
  if (!s) return null;
  if (!s.isFile() || s.isSymbolicLink() || s.size > 16 * 1024 ** 3)
    throw new KernelFault("corrupt_state");
  return hashFile(path);
}
async function rootFor(root: string) {
  const project = await realpath(resolve(root));
  const data = join(project, ".sestina");
  const s = await info(data);
  if (
    !s?.isDirectory() ||
    s.isSymbolicLink() ||
    (await realpath(data)) !== data
  )
    throw new KernelFault("invalid_record");
  const backups = join(data, "backups"),
    backupInfo = await info(backups);
  if (
    backupInfo &&
    (!backupInfo.isDirectory() ||
      backupInfo.isSymbolicLink() ||
      (await realpath(backups)) !== backups)
  )
    throw new KernelFault("invalid_record");
  return data;
}
async function briefText(root: string) {
  const path = join(root, "research-brief.yaml"),
    s = await info(path);
  if (!s?.isFile() || s.isSymbolicLink() || s.size > 4 * 1024 ** 2)
    throw new KernelFault("corrupt_state");
  const text = await readFile(path, "utf8");
  if (Buffer.byteLength(text) !== s.size)
    throw new KernelFault("corrupt_state");
  return text;
}
async function writeJournal(root: string, value: Journal) {
  const next = join(root, journalName + ".pending");
  const existing = await info(next);
  if (existing && (!existing.isFile() || existing.isSymbolicLink()))
    throw new KernelFault("corrupt_state");
  const handle = await open(next, "w", 0o600);
  try {
    await handle.writeFile(kernelCanonicalJson(value));
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(next, join(root, journalName));
}
async function readJournal(root: string): Promise<Journal | undefined> {
  const path = join(root, journalName),
    s = await info(path);
  if (!s) return undefined;
  if (!s.isFile() || s.isSymbolicLink() || s.size > 65536)
    throw new KernelFault("corrupt_state");
  const v = kernelRecord(JSON.parse(await readFile(path, "utf8")), [
    "schemaVersion",
    "id",
    "projectId",
    "sourceSchema",
    "sourceHash",
    "sourceWalHash",
    "backupName",
    "backupHash",
    "targetHash",
    "stage",
  ]);
  if (
    v.schemaVersion !== "1.0.0" ||
    typeof v.id !== "string" ||
    !/^[a-f0-9-]{36}$/.test(v.id) ||
    typeof v.projectId !== "string" ||
    !/^rprj_[A-Z0-9]{26}$/.test(v.projectId) ||
    !Number.isSafeInteger(v.sourceSchema) ||
    Number(v.sourceSchema) < 25 ||
    Number(v.sourceSchema) >= AGENT_SCHEMA_VERSION ||
    !["staged", "validated", "swapping", "installed"].includes(
      String(v.stage),
    ) ||
    typeof v.backupName !== "string" ||
    !/^sestina-v\d+-backup-[\w-]+\.sqlite$/.test(v.backupName)
  )
    throw new KernelFault("corrupt_state");
  for (const key of ["sourceHash", "backupHash", "sourceWalHash", "targetHash"])
    if (
      !(v[key] === null && ["sourceWalHash", "targetHash"].includes(key)) &&
      (typeof v[key] !== "string" || !/^[a-f0-9]{64}$/.test(v[key]))
    )
      throw new KernelFault("corrupt_state");
  return v as unknown as Journal;
}
function preservedTables(db: StorageDatabase) {
  return db
    .all<{ name: string }>(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .filter(
      (row) => row.name !== "migrations" && row.name !== "maintenance_locks",
    )
    .map((row) => ({
      name: row.name,
      ...kernelTableFingerprint(db, row.name),
    }));
}
async function cleanup(root: string, j: Journal) {
  const directory = join(root, `.agent-upgrade-${j.id}`);
  if (await info(directory)) {
    if (
      (await lstat(directory)).isSymbolicLink() ||
      (await realpath(directory)) !== directory
    )
      throw new KernelFault("corrupt_state");
    for (const base of ["stage.sqlite", "original.sqlite"])
      for (const suffix of suffixes) {
        const path = join(directory, base + suffix);
        await fileHash(path);
        await rm(path, { force: true });
      }
    await rmdir(directory);
  }
  await rm(join(root, journalName));
  await rm(join(root, journalName + ".pending"), { force: true });
}
async function validateTarget(path: string, root: string, projectId: string) {
  const targetInfo = await info(path);
  if (!targetInfo?.isFile() || targetInfo.isSymbolicLink())
    throw new KernelFault("corrupt_state");
  const db = await openDatabase({
    path,
    readOnly: true,
    immutable: true,
    migrate: false,
  });
  try {
    validateKernelDatabase(db, projectId, await briefText(root), true);
    for (const ref of materialCopyRefs(db)) verifyMaterialCopy(root, ref);
  } finally {
    db.close();
  }
}
async function recover(root: string, j: Journal) {
  const directory = join(root, `.agent-upgrade-${j.id}`);
  const directoryInfo = await info(directory);
  if (
    directoryInfo &&
    (!directoryInfo.isDirectory() ||
      directoryInfo.isSymbolicLink() ||
      (await realpath(directory)) !== directory)
  )
    throw new KernelFault("corrupt_state");
  const database = join(root, databaseName);
  if ((await fileHash(join(root, "backups", j.backupName))) !== j.backupHash)
    throw new KernelFault("corrupt_state");
  const current = await fileHash(database);
  if (j.targetHash && current === j.targetHash) {
    if ((await fileHash(database + "-wal")) !== null)
      throw new KernelFault("corrupt_state");
    await validateTarget(database, root, j.projectId);
    await cleanup(root, j);
    return;
  }
  const original = join(directory, "original.sqlite");
  const originalHash = await fileHash(original);
  if (originalHash !== null && originalHash !== j.sourceHash)
    throw new KernelFault("corrupt_state");
  if (current !== null && current !== j.sourceHash)
    throw new KernelFault("corrupt_state");
  if (originalHash !== null) {
    if (current !== null) throw new KernelFault("corrupt_state");
    await rename(original, database);
  } else if (current !== j.sourceHash) throw new KernelFault("corrupt_state");
  for (const suffix of ["-wal", "-shm"]) {
    const old = join(directory, "original.sqlite" + suffix);
    const previous = await fileHash(old);
    if (previous !== null) {
      if (
        (await fileHash(database + suffix)) !== null ||
        (suffix === "-wal" && previous !== j.sourceWalHash)
      )
        throw new KernelFault("corrupt_state");
      await rename(old, database + suffix);
    }
  }
  if ((await fileHash(database + "-wal")) !== j.sourceWalHash)
    throw new KernelFault("corrupt_state");
  // Keep the verified backup even if recovery itself is interrupted. Privacy
  // inventory also discovers these standard managed backup files on disk.
  await cleanup(root, j);
}

async function acquireAgentWriterLease(database: string) {
  // Concurrent opens may briefly compete for the no-op schema inspection.
  // Retry only acquisition (no research writes or dispatch); a
  // genuinely active writer remains fenced and receives storage_busy.
  for (let attempt = 0; ; attempt++) {
    try {
      return acquireProjectWriteLease(database);
    } catch (error) {
      if (
        attempt >= 10 ||
        !error ||
        typeof error !== "object" ||
        !("code" in error) ||
        error.code !== "storage_busy"
      )
        throw error;
      await waitForLease(100);
    }
  }
}

export async function acquireAgentProjectLease(projectRoot: string) {
  return acquireAgentWriterLease(join(await rootFor(projectRoot), databaseName));
}

/** Upgrade only a verified SQLite snapshot; the live store is fenced and is
 * replaced after validation. Existing grants and execution rows remain exact. */
export async function migrateAgentProject(options: AgentMigrationOptions) {
  const root = await rootFor(options.projectRoot),
    database = join(root, databaseName);
  let lease: ReturnType<typeof acquireProjectWriteLease> | undefined;
  let guard: MaintenanceGuard | undefined;
  let source: StorageDatabase | undefined;
  let staged: StorageDatabase | undefined;
  try {
    if (!options.writerLeaseOwned) {
      lease = await acquireAgentWriterLease(database);
    }
    guard = await MaintenanceGuard.acquire({
      databasePath: database,
      scope: "migrations",
      ownerId: "agent-schema-upgrade",
    });
    const pending = await readJournal(root);
    if (pending) await recover(root, pending);
    for (const suffix of suffixes) {
      const s = await info(database + suffix);
      if ((!suffix && !s) || (s && (!s.isFile() || s.isSymbolicLink())))
        throw new KernelFault("corrupt_state");
    }
    source = await openDatabase({
      path: database,
      readOnly: true,
      migrate: false,
    });
    const sourceSchema = readSchemaVersion(source);
    if (sourceSchema === AGENT_SCHEMA_VERSION)
      return {
        state: "already_current" as const,
        sourceSchema,
        targetSchema: AGENT_SCHEMA_VERSION,
      };
    if (sourceSchema < 25 || sourceSchema > AGENT_SCHEMA_VERSION)
      throw new KernelFault("future_schema");
    const projects = source.all<{ project_id: string }>(
      "SELECT project_id FROM research_projects",
    );
    const project = projects[0];
    if (projects.length !== 1 || !project)
      throw new KernelFault("corrupt_state");
    const projectId = project.project_id;
    validateKernelDatabase(source, projectId, await briefText(root), true);
    for (const ref of materialCopyRefs(source)) verifyMaterialCopy(root, ref);
    const before = preservedTables(source);
    const backupDirectory = join(root, "backups");
    if ((await info(backupDirectory))?.isSymbolicLink())
      throw new KernelFault("corrupt_state");
    const backup = await backupDatabase(source, {
      backupDirectory,
      dataRoot: root,
    });
    source.close();
    source = undefined;
    const id = randomUUID(),
      directory = join(root, `.agent-upgrade-${id}`);
    await mkdir(directory);
    const stage = join(directory, "stage.sqlite");
    const sourceHash = await fileHash(database);
    if (sourceHash === null) throw new KernelFault("corrupt_state");
    const j: Journal = {
      schemaVersion: "1.0.0",
      id,
      projectId,
      sourceSchema,
      sourceHash,
      sourceWalHash: await fileHash(database + "-wal"),
      backupName: basename(backup.path),
      backupHash: backup.hash,
      targetHash: null,
      stage: "staged",
    };
    await writeJournal(root, j);
    await copyFile(backup.path, stage);
    if ((await hashFile(stage)) !== backup.hash)
      throw new KernelFault("corrupt_state");
    await options.faultInjection?.("staged");
    staged = await openDatabase({ path: stage, migrate: false });
    staged.maintenanceOwned = true;
    for (const migration of migrations.filter(
      (m) => m.version > sourceSchema,
    )) {
      const db = staged;
      withTransaction(db, () => {
        db.withKernelWrite("migration", () => {
          migration.up(db);
          db.run(
            "INSERT INTO migrations(version,name,status,runtime_version,backup_path,backup_hash,started_at,finished_at) VALUES(?,?,'completed','agent-cycle-3',?,?,?,?)",
            migration.version,
            migration.name,
            backup.path,
            backup.hash,
            Date.now(),
            Date.now(),
          );
        });
      });
      await options.faultInjection?.(`migration_${migration.version}`);
    }
    const after = preservedTables(staged);
    if (
      before.some(
        (table) =>
          kernelHash(table) !==
          kernelHash(after.find((row) => row.name === table.name)),
      )
    )
      throw new KernelFault("corrupt_state");
    const stagedDb = staged;
    withTransaction(stagedDb, () => {
      stagedDb.withKernelWrite("migration", () => {
        stagedDb.run(
          "INSERT INTO research_copy_inventory(copy_id,project_id,copy_kind,location_token,source_revision,content_hash,status,created_at,data) VALUES(?,?,'managed_backup',?,0,?,'retained',?,?)",
          `agent-schema-${backup.hash}`,
          projectId,
          `backups/${basename(backup.path)}`,
          backup.hash,
          new Date().toISOString(),
          kernelCanonicalJson({
            schema: sourceSchema,
            purpose: "pre_agent_migration",
          }),
        );
      });
    });
    staged.close();
    staged = undefined;
    await validateTarget(stage, root, projectId);
    j.targetHash = await hashFile(stage);
    j.stage = "validated";
    await writeJournal(root, j);
    await options.faultInjection?.("validated");
    if (
      (await fileHash(database)) !== j.sourceHash ||
      (await fileHash(database + "-wal")) !== j.sourceWalHash
    )
      throw new KernelFault("stale_revision");
    await options.faultInjection?.("before_swap");
    j.stage = "swapping";
    await writeJournal(root, j);
    await rename(database, join(directory, "original.sqlite"));
    await options.faultInjection?.("old_database_moved");
    for (const suffix of ["-wal", "-shm"])
      if ((await fileHash(database + suffix)) !== null)
        await rename(
          database + suffix,
          join(directory, "original.sqlite" + suffix),
        );
    await rename(stage, database);
    j.stage = "installed";
    await writeJournal(root, j);
    await options.faultInjection?.("database_installed");
    await validateTarget(database, root, projectId);
    await cleanup(root, j);
    return {
      state: "upgraded" as const,
      sourceSchema,
      targetSchema: AGENT_SCHEMA_VERSION,
      backupPath: backup.path,
    };
  } finally {
    staged?.close();
    source?.close();
    guard?.release();
    lease?.release();
  }
}
