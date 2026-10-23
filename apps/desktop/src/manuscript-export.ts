import { createHash, randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createManuscriptArchive, verifyManuscriptArchive, type ManuscriptHandoffFile } from "@sestina/core";

/**
 * Stage verified bytes beside their destination and publish them by rename.
 * If the final read-back check fails, restore the prior destination atomically.
 */
export async function saveFrozenBytes<T>(
  target: string,
  bytes: Uint8Array,
  revalidate: () => void | Promise<void>,
  verify: (bytes: Uint8Array) => T,
) {
  const frozenBytes = Uint8Array.from(bytes), temporary = join(dirname(target), `.sestina-handoff-${randomUUID()}.tmp`),
    backup = join(dirname(target), `.sestina-handoff-${randomUUID()}.backup`);
  const existing = await lstat(target).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  });
  if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw Error("permission_denied");
  let created = false, backupCreated = false, published = false;
  try {
    if (existing) {
      const previous = await readFile(target), current = await lstat(target);
      if (current.isSymbolicLink() || !current.isFile() || current.ino !== existing.ino || current.size !== existing.size || current.mtimeMs !== existing.mtimeMs)
        throw Error("destination_changed");
      const handle = await open(backup, "wx", 0o600);
      backupCreated = true;
      try {
        await handle.writeFile(previous);
        // A failed final read-back restores this file into the destination.
        // Keep the metadata that affects ordinary use and inspection.
        await handle.chmod(existing.mode & 0o7777);
        await handle.utimes(existing.atime, existing.mtime);
        await handle.sync();
      }
      finally { await handle.close(); }
    }
    const handle = await open(temporary, "wx", 0o600);
    created = true;
    try { await handle.writeFile(frozenBytes); await handle.sync(); }
    finally { await handle.close(); }
    const actual = await readFile(temporary);
    verify(actual);
    const checkDestination = async () => {
      const current = await lstat(target).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        return undefined;
      });
      if (current && (!current.isFile() || current.isSymbolicLink()) ||
        Boolean(current) !== Boolean(existing) ||
        current && existing && (current.ino !== existing.ino || current.size !== existing.size || current.mtimeMs !== existing.mtimeMs))
        throw Error("destination_changed");
    };
    await checkDestination();
    await revalidate();
    await checkDestination();
    await rename(temporary, target);
    created = false;
    published = true;
    const saved = await readFile(target), result = verify(saved);
    if (backupCreated) { await unlink(backup); backupCreated = false; }
    published = false;
    return result;
  } catch (error) {
    if (published) {
      if (backupCreated) { await rename(backup, target); backupCreated = false; }
      else { await unlink(target).catch(() => undefined); }
      published = false;
    }
    throw error;
  } finally {
    if (created) await unlink(temporary);
    if (backupCreated && !published) await unlink(backup);
  }
}

/** Write beside the destination, verify saved bytes, then publish in one rename. */
export async function saveFrozenManuscriptArchive(
  target: string,
  files: readonly ManuscriptHandoffFile[],
  revalidate: () => void | Promise<void>,
) {
  const bytes = createManuscriptArchive(files);
  return saveFrozenBytes(target, bytes, revalidate, (saved) => {
    const verified = verifyManuscriptArchive(saved, files);
    return { ...verified, digest: createHash("sha256").update(saved).digest("hex") };
  });
}
