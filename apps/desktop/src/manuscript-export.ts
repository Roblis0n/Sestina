import { createHash, randomUUID } from "node:crypto";
import { link, lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createManuscriptArchive, verifyManuscriptArchive, type ManuscriptHandoffFile } from "@sestina/core";

export interface SaveFrozenOptions { noOverwrite?: boolean }

/** Publish a verified temporary file using the filesystem's atomic create-if-absent operation. */
async function saveFrozenBytesWithoutOverwrite<T>(target: string, bytes: Uint8Array,
  revalidate: () => void | Promise<void>, verify: (bytes: Uint8Array) => T) {
  const temporary = join(dirname(target), `.sestina-handoff-${randomUUID()}.tmp`), frozen = Uint8Array.from(bytes);
  let created = false;
  try {
    const handle = await open(temporary, "wx", 0o600);
    created = true;
    try { await handle.writeFile(frozen); await handle.sync(); } finally { await handle.close(); }
    verify(await readFile(temporary));
    await revalidate();
    try { await link(temporary, target); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw Error("destination_exists", { cause: error });
      throw error;
    }
    verify(await readFile(target));
    await revalidate();
    const result = verify(await readFile(target));
    await unlink(temporary);
    created = false;
    return result;
  } finally {
    if (created) await unlink(temporary);
  }
}

/**
 * Stage verified bytes beside their destination and publish them by rename.
 * On a failed read-back, restore only into a vacant destination.
 */
export async function saveFrozenBytes<T>(
  target: string,
  bytes: Uint8Array,
  revalidate: () => void | Promise<void>,
  verify: (bytes: Uint8Array) => T,
  options: SaveFrozenOptions = {},
) {
  if (options.noOverwrite) return saveFrozenBytesWithoutOverwrite(target, bytes, revalidate, verify);
  const frozenBytes = Uint8Array.from(bytes), temporary = join(dirname(target), `.sestina-handoff-${randomUUID()}.tmp`),
    backup = join(dirname(target), `.sestina-handoff-${randomUUID()}.backup`);
  const existing = await lstat(target).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  });
  if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw Error("permission_denied");
  let created = false, backupCreated = false, published = false;
  let previousDigest: string | undefined;
  let staged: { dev: number; ino: number; size: number; mtimeMs: number } | undefined;
  try {
    if (existing) {
      const previous = await readFile(target), current = await lstat(target);
      if (current.isSymbolicLink() || !current.isFile() || current.ino !== existing.ino || current.size !== existing.size || current.mtimeMs !== existing.mtimeMs)
        throw Error("destination_changed");
      previousDigest = createHash("sha256").update(previous).digest("hex");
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
    staged = await lstat(temporary);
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
    // Another editor can preserve both the length and timestamp of an in-place edit.
    if (previousDigest !== undefined) {
      const currentDigest = createHash("sha256").update(await readFile(target)).digest("hex");
      if (currentDigest !== previousDigest) throw Error("destination_changed");
      await checkDestination();
    }
    await rename(temporary, target);
    created = false;
    published = true;
    const saved = await readFile(target), result = verify(saved);
    if (backupCreated) { await unlink(backup); backupCreated = false; }
    published = false;
    return result;
  } catch (error) {
    if (published) {
      const retained = (cause: unknown) => backupCreated
        ? Object.assign(Error("export_backup_retained", { cause }), { recoveryPath: backup })
        : Error("export_target_replaced", { cause });
      const isPublishedFile = async (path: string) => {
        const expected = staged;
        if (!expected) return false;
        const matches = (value: Awaited<ReturnType<typeof lstat>>) => value.isFile() && !value.isSymbolicLink()
          && value.dev === expected.dev && value.ino === expected.ino && value.size === expected.size && value.mtimeMs === expected.mtimeMs;
        try {
          if (!matches(await lstat(path))) return false;
          if (!(await readFile(path)).equals(frozenBytes)) return false;
          return matches(await lstat(path));
        } catch { return false; }
      };
      if (!await isPublishedFile(target)) throw retained(error);

      // Checking the public path before unlink/replace cannot protect a late
      // writer. Move the entry aside, then verify what was actually moved.
      // Publish with create-if-absent so any later writer keeps the pathname.
      const captured = join(dirname(target), `.sestina-handoff-${randomUUID()}.recovery`);
      try { await rename(target, captured); }
      catch (cause) { throw retained(cause); }
      if (!await isPublishedFile(captured)) {
        try {
          const info = await lstat(captured);
          if (!info.isFile() || info.isSymbolicLink()) throw Error("destination_changed", { cause: error });
          await link(captured, target);
          await unlink(captured);
        } catch (cause) {
          throw Object.assign(Error("export_recovery_retained", { cause }), { recoveryPath: captured });
        }
        throw retained(error);
      }
      if (backupCreated) {
        try {
          await link(backup, target);
          await unlink(backup);
          backupCreated = false;
        } catch (cause) {
          // The original backup remains recoverable even if another program
          // created the target while it was vacant.
          await unlink(captured).catch(() => undefined);
          throw retained(cause);
        }
      }
      await unlink(captured);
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
  options: SaveFrozenOptions = {},
) {
  const bytes = createManuscriptArchive(files);
  return saveFrozenBytes(target, bytes, revalidate, (saved) => {
    const verified = verifyManuscriptArchive(saved, files);
    return { ...verified, digest: createHash("sha256").update(saved).digest("hex") };
  }, options);
}
