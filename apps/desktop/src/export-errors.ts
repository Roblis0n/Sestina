/** Only classify errors at the export boundary. Never forward native paths to the renderer. */
export function exportWriteFailure(error: unknown): never {
  if (error instanceof Error && "code" in error) {
    switch (error.code) {
      case "EACCES":
      case "EPERM":
      case "EBUSY":
      case "EROFS":
        throw new Error("export_access_failed", { cause: error });
      case "ENOSPC":
      case "EDQUOT":
        throw new Error("export_storage_full", { cause: error });
      case "ENOENT":
      case "ENOTDIR":
      case "ENODEV":
        throw new Error("export_location_missing", { cause: error });
    }
  }
  throw error;
}

/** Only the user's choice can reopen the picker. Every attempt revalidates the original request. */
export async function saveWithConflictPrompt<T>(
  save: () => T | Promise<T>,
  chooseNewName: () => Promise<boolean>,
  stillCurrent: () => boolean,
): Promise<T> {
  for (;;) {
    try {
      return await save();
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "destination_exists" ||
        (error.cause as NodeJS.ErrnoException | undefined)?.code !== "EEXIST") throw error;
      if (!stillCurrent()) throw Error("session_changed", { cause: error });
      if (!await chooseNewName()) throw error;
      if (!stillCurrent()) throw Error("session_changed", { cause: error });
    }
  }
}
