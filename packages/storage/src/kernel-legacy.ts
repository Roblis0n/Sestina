import { createHash } from "node:crypto";
import { SestinaError, SestinaErrorCode } from "@sestina/schema";
import type { StorageDatabase } from "./connection.js";
import shapes from "./migrations/kernel-legacy-shapes.json" with { type: "json" };
import target from "./migrations/kernel-target-shape.json" with { type: "json" };
import { MATERIAL_CANDIDATE_SQL } from "./material-schema.js";
import { AGENT_TABLE_SQL, AGENT_TABLES } from "./agent-schema.js";

export function verifyKernelTargetShape(db: StorageDatabase): void {
  const rows = db.all<{type:string;name:string;tbl_name:string;sql:string|null}>(
    "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY name",
  );
  const materialRows = rows.filter(r => r.tbl_name === "research_material_candidates");
  for (const table of AGENT_TABLES) {
    const actual = rows.filter(r => r.tbl_name === table);
    if (actual.length && (actual.length !== (["research_agent_runs", "research_literature_register_events", "research_author_matrix_events"].includes(table) ? 3 : 2) || actual.some(r => r.type === "table" ? r.name !== table || r.sql !== AGENT_TABLE_SQL[table as keyof typeof AGENT_TABLE_SQL] : r.type !== "index" || !new RegExp(`^sqlite_autoindex_${table}_[12]$`).test(r.name) || r.sql !== null)))
      throw new SestinaError(SestinaErrorCode.database_corrupt, "Unrecognized agent schema structure");
  }
  if (materialRows.length && (materialRows.length !== 3 || materialRows.some(r => r.type === "table" ? r.name !== "research_material_candidates" || r.sql !== MATERIAL_CANDIDATE_SQL : r.type !== "index" || !["sqlite_autoindex_research_material_candidates_1", "sqlite_autoindex_research_material_candidates_2"].includes(r.name) || r.sql !== null)))
    throw new SestinaError(SestinaErrorCode.database_corrupt, "Unrecognized material schema structure");
  if (
    target.schema !== 25 ||
    createHash("sha256").update(JSON.stringify(rows.filter(r => r.tbl_name !== "research_material_candidates" && !AGENT_TABLES.includes(r.tbl_name)))).digest("hex") !==
      target.sha256
  )
    throw new SestinaError(
      SestinaErrorCode.database_corrupt,
      "Unrecognized Kernel schema structure",
    );
}

/** Pinned schema structure, not authority over research content. */
export function verifyKernelLegacyShape(
  db: StorageDatabase,
  version: number,
): void {
  const expected = (shapes.schemas as Readonly<Record<string, string>>)[
    version
  ];
  const schema = db.all(
    "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY name",
  );
  if (
    !expected ||
    createHash("sha256").update(JSON.stringify(schema)).digest("hex") !==
      expected
  )
    throw new SestinaError(
      SestinaErrorCode.database_corrupt,
      "Unrecognized legacy schema structure",
    );
}
/** Exact row-content preservation proof; order-independent, duplicate-sensitive. */
export function kernelTableFingerprint(
  db: StorageDatabase,
  table: string,
): { rows: number; contentHash: string } {
  if (!/^[a-z0-9_]+$/.test(table))
    throw new SestinaError(
      SestinaErrorCode.validation_failed,
      "Invalid table identifier",
    );
  const hashes: string[] = [];
  for (const row of db.raw.prepare(`SELECT * FROM ${table}`).iterate()) {
    const encoded = JSON.stringify(row, (_key, value: unknown) =>
      value instanceof Uint8Array
        ? { blobBase64: Buffer.from(value).toString("base64") }
        : typeof value === "bigint"
          ? { sqliteInteger: value.toString() }
          : value,
    );
    hashes.push(createHash("sha256").update(encoded).digest("hex"));
  }
  return {
    rows: hashes.length,
    contentHash: createHash("sha256")
      .update(hashes.sort().join("\n"))
      .digest("hex"),
  };
}
