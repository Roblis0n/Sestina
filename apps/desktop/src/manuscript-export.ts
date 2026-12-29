import { createHash, randomUUID } from "node:crypto";
import { link, open, readFile, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createManuscriptArchive, verifyManuscriptArchive, type ManuscriptHandoffFile } from "@sestina/core";

/** Publish a verified temporary file using the filesystem's atomic create-if-absent operation. */
export async function saveFrozenBytes<T>(target: string, bytes: Uint8Array,
  revalidate: () => void | Promise<void>, verify: (bytes: Uint8Array) => T) {
  const temporary = join(dirname(target), `.sestina-handoff-${randomUUID()}.tmp`), frozen = Uint8Array.from(bytes);
  let created = false;
  try {
    const handle = await open(temporary, "wx", 0o600);
    created = true;
    try { await handle.writeFile(frozen); await handle.sync(); } finally { await handle.close(); }
    verify(await readFile(temporary));
    await revalidate();
    // A destination check followed by rename can overwrite a late writer.
    // Link in the same directory or fail closed, including on unsupported volumes.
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

/** Create a new archive only. An existing pathname always belongs to its current writer. */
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
