import type { Migration } from "./migrator.js";

export const MATERIAL_SCHEMA_VERSION = 26;
export const MATERIAL_CANDIDATE_SQL = `CREATE TABLE research_material_candidates (
 candidate_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, request_id TEXT NOT NULL,
 input_hash TEXT NOT NULL CHECK(length(input_hash)=64),
 status TEXT NOT NULL CHECK(status IN ('pending','adopted','forgotten')),
 artifact_id TEXT, revision_id TEXT,
 data TEXT NOT NULL CHECK(json_valid(data) AND length(data)<=8388608),
 UNIQUE(project_id,request_id), FOREIGN KEY(project_id) REFERENCES research_projects(project_id)
) STRICT`;
export const migration026: Migration = {
  version: MATERIAL_SCHEMA_VERSION,
  name: "026-managed-material-candidates",
  up(db) {
    db.exec(MATERIAL_CANDIDATE_SQL);
  },
};
