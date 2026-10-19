import { createHash, randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createManuscriptArchive, verifyManuscriptArchive, type ManuscriptHandoffFile } from "@sestina/core";

/** Write beside the destination, verify saved bytes, then publish in one rename. */
export async function saveFrozenManuscriptArchive(
  target: string,
  files: readonly ManuscriptHandoffFile[],
  revalidate: () => void | Promise<void>,
) {
  const bytes = createManuscriptArchive(files),
    temporary = join(dirname(target), `.sestina-handoff-${randomUUID()}.tmp`);
  const existing = await lstat(target).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  });
  if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw Error("permission_denied");
  let created = false;
  try {
    const handle = await open(temporary, "wx", 0o600);
    created = true;
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    const actual = await readFile(temporary), verified = verifyManuscriptArchive(actual, files);
    const current = await lstat(target).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    });
    if (current && (!current.isFile() || current.isSymbolicLink()) ||
      Boolean(current) !== Boolean(existing) ||
      current && existing && (current.ino !== existing.ino || current.size !== existing.size || current.mtimeMs !== existing.mtimeMs))
      throw Error("destination_changed");
    await revalidate();
    await rename(temporary, target);
    created = false;
    const saved = await readFile(target);
    verifyManuscriptArchive(saved, files);
    return { ...verified, digest: createHash("sha256").update(saved).digest("hex") };
  } finally {
    if (created) await unlink(temporary);
  }
}
