import { DatabaseSync } from "node:sqlite";

/** Frozen compatibility boundary from d36adff4 (schema 32).
 * The old agent-migration preflight rejects sourceSchema > 32 before opening
 * a writer. This independent fixture intentionally imports no current schema
 * constant or parser; it is a boundary fixture, not an old-runtime emulator.
 */
export function schema32WriterPreflight(path: string, openWriter: () => void) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db
      .prepare(
        "SELECT max(version) version FROM migrations WHERE status='completed'",
      )
      .get();
    if (Number(row?.version) < 25 || Number(row?.version) > 32)
      throw Error("future_schema");
  } finally {
    db.close();
  }
  openWriter();
}

/** Historical parseAgentHost closed-key boundary from the same baseline. */
export function schema32HostShape(input: Record<string, unknown>) {
  const keys = [
    "schemaVersion",
    "product",
    "version",
    "mode",
    "executableDigest",
    "configDigest",
    "credentialScope",
    "retention",
  ];
  if (Object.keys(input).some((key) => !keys.includes(key)))
    throw Error("invalid_record");
}
