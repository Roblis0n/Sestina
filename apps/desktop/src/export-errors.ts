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
