import { open, mkdir, realpath, lstat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { dirname, join, basename } from "node:path";

const queues = new Map<string, Promise<void>>();
/** FIFO within a process, SQLite's OS lease across processes. The coordination
 * database contains no settings or secrets. OS locks release on process exit;
 * no timeout, PID reuse, or stale-file deletion can steal a live transaction. */
export async function withProviderFileLock<T>(
  path: string,
  operation: () => Promise<T>,
): Promise<T> {
  await mkdir(dirname(path), { recursive: true });
  const directory = await realpath(dirname(path));
  const key = join(directory, basename(path));
  const previous = queues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => pending);
  queues.set(key, tail);
  await previous;
  let database: DatabaseSync | undefined;
  try {
    const lockPath = key + ".lock.sqlite";
    try {
      const handle = await open(lockPath, "wx", 0o600);
      await handle.close();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    for (const candidate of [
      lockPath,
      lockPath + "-journal",
      lockPath + "-wal",
      lockPath + "-shm",
    ]) {
      try {
        const stat = await lstat(candidate);
        if (!stat.isFile() || stat.isSymbolicLink())
          throw Error("provider_configuration_busy");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    database = new DatabaseSync(lockPath);
    database.exec("PRAGMA busy_timeout=25");
    for (let attempt = 0; ; attempt++) {
      try {
        database.exec("BEGIN IMMEDIATE");
        break;
      } catch (error) {
        if ((error as { errcode?: number }).errcode !== 5 || attempt >= 100)
          throw Object.assign(Error("provider_configuration_busy"), {
            code: "provider_configuration_busy",
          });
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
    return await operation();
  } finally {
    try {
      database?.close();
    } finally {
      release();
      if (queues.get(key) === tail) queues.delete(key);
    }
  }
}
