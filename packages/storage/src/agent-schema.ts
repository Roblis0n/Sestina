import type { Migration } from "./migrator.js";

export const AGENT_SCHEMA_VERSION = 59;
export const AGENT_TABLE_SQL = {
  research_author_matrix_events: `CREATE TABLE research_author_matrix_events (project_id TEXT NOT NULL, matrix_id TEXT NOT NULL, sequence INTEGER NOT NULL, request_id TEXT NOT NULL, input_hash TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data) AND length(data)<=2097152), PRIMARY KEY(project_id,matrix_id,sequence), UNIQUE(project_id,matrix_id,request_id), FOREIGN KEY(project_id) REFERENCES research_projects(project_id)) STRICT`,
  research_literature_register_events: `CREATE TABLE research_literature_register_events (project_id TEXT NOT NULL, sequence INTEGER NOT NULL, request_id TEXT NOT NULL, input_hash TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data) AND length(data)<=2097152), PRIMARY KEY(project_id,sequence), UNIQUE(project_id,request_id), FOREIGN KEY(project_id) REFERENCES research_projects(project_id)) STRICT`,
  research_continuity: `CREATE TABLE research_continuity (project_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('branch','impact')), record_id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data) AND length(data)<=2097152), PRIMARY KEY(project_id,kind,record_id), FOREIGN KEY(project_id) REFERENCES research_projects(project_id)) STRICT`,
  research_agent_runs: `CREATE TABLE research_agent_runs (run_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, request_id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data) AND length(data)<=1048576), UNIQUE(project_id,request_id), FOREIGN KEY(project_id) REFERENCES research_projects(project_id)) STRICT`,
  research_agent_grants: `CREATE TABLE research_agent_grants (run_id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data) AND length(data)<=1048576), PRIMARY KEY(run_id,revision), FOREIGN KEY(run_id) REFERENCES research_agent_runs(run_id)) STRICT`,
  research_agent_records: `CREATE TABLE research_agent_records (run_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('task','attempt','event','message','candidate','reservation','checkpoint','direction','usage','host')), record_id TEXT NOT NULL, sequence INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data) AND length(data)<=2097152), PRIMARY KEY(run_id,kind,record_id), FOREIGN KEY(run_id) REFERENCES research_agent_runs(run_id)) STRICT`,
} as const;
export const AGENT_TABLES = Object.keys(AGENT_TABLE_SQL);
export const migration027: Migration = {
  version: 27,
  name: "027-agent-task-grants",
  up(db) {
    db.exec(AGENT_TABLE_SQL.research_agent_runs);
    db.exec(AGENT_TABLE_SQL.research_agent_grants);
  },
};
export const migration028: Migration = {
  version: 28,
  name: "028-agent-run-ledger",
  up(db) {
    db.exec(AGENT_TABLE_SQL.research_agent_records);
  },
};
/** Version gate for scoped execution records; uses the existing run tables. */
export const migration029: Migration = {
  version: 29,
  name: "029-agent-task-instances",
  up() {
    /* No new table: the strictly parsed versioned records share the ledger. */
  },
};
/** Workflow contracts and managed formats are versioned in the existing ledger. */
export const migration030: Migration = {
  version: 30,
  name: "030-research-workflows",
  up() {
    /* No second store or research writer. */
  },
};
export const migration031: Migration = {
  version: 31,
  name: "031-research-continuity",
  up(db) { db.exec(AGENT_TABLE_SQL.research_continuity); },
};

/** Version gate: exact external Host selection and approved isolated execution. */
export const migration032: Migration = {
  version: 32,
  name: "032-host-analysis-execution",
  up() { /* Strict versioned records share the existing governed ledger. */ },
};

/** Forward-format gate for scope.host.execution; older closed-key parsers
 * reject this metadata. Existing grants and governed table rows stay exact. */
export const migration033: Migration = {
  version: 33,
  name: "033-host-execution-metadata",
  up() { /* No DDL or data rewrite: only the project format advances. */ },
};

/** Windows LPAC Host and broker-owned credentials are a new closed format.
 * Schema33 writers reject this ceiling before opening the write capability. */
export const migration034: Migration = {
  version: 34,
  name: "034-windows-pi-host",
  up() { /* Existing Run/Grant/ledger; no DDL, data rewrite or authority expansion. */ },
};

/** Explicit managed Pi scope; schema34 writers cannot infer its authority. */
export const migration035: Migration = {
  version: 35,
  name: "035-managed-pi-task",
  up() { /* Existing ledger and immutable grants; no data rewrite. */ },
};

/** Managed Windows Pi team identity; older writers reject the format. */
export const migration036: Migration = {
  version: 36, name: "036-managed-pi-team",
  up() { /* Existing ledger; no DDL or historical rewrite. */ },
};

/** Approved Pi analysis plans and attempts share the existing governed ledger. */
export const migration037: Migration = {
  version: 37, name: "037-pi-task-analysis",
  up() { /* Format gate only; immutable history and tables are unchanged. */ },
};

/** Team analysis ownership and artifact provenance over the existing ledger. */
export const migration038: Migration = {
  version: 38,
  name: "038-team-analysis-review",
  up() { /* Format gate only; no DDL or historical rewrite. */ },
};

/** Managed Pi claim-check and screening Runs introduce a persisted scope
 * combination that schema38 closed parsers reject. */
export const migration039: Migration = {
  version: 39,
  name: "039-managed-pi-research-workflows",
  up() { /* Format gate only; no DDL or historical rewrite. */ },
};

/** Exact text revision provenance and claim-granular incremental scope. */
export const migration040: Migration = {
  version: 40,
  name: "040-claim-revision-impact",
  up() { /* Format gate only: existing material, Run and Review stores. */ },
};

/** Version gate for source-bound literature matrices, writing scopes and material provenance. */
export const migration041: Migration = {
  version: 41, name: "041-literature-products",
  up() { /* Existing Run, material, Review and recovery stores; no data rewrite. */ },
};

/** Historical result projections, numerical bindings and manuscript revisions
 * are a new closed format over existing governed stores. */
export const migration042: Migration = {
  version: 42, name: "042-results-manuscript-bindings",
  up() { /* No DDL, historical record rewrite, or new authority path. */ },
};

/** Opinion rounds, author dispositions and evidence-bound replies remain in
 * the existing managed material / Run / Review stores. */
export const migration043: Migration = {
  version: 43, name: "043-opinion-revision-replies",
  up() { /* Format gate only; no DDL or historical record rewrite. */ },
};

/** Research design drafts, Review adoption receipts and immutable Run origins
 * add closed records over the existing governed material and Run ledgers. */
export const migration044: Migration = {
  version: 44, name: "044-research-design-provenance",
  up() { /* Format gate only; no DDL, historical rewrite, or second store. */ },
};

/** Frozen paper reproduction contracts and exact Run origins over governed stores. */
export const migration045: Migration = {
  version: 45, name: "045-paper-result-reproduction",
  up() { /* Format gate only; immutable earlier migrations and no DDL. */ },
};

/** Governed manuscript blocks and version-bound writing workflows use existing
 * material, Run, candidate and Review ledgers; no parallel persistence store. */
export const migration046: Migration = {
  version: 46, name: "046-manuscript-writing-workflows",
  up() { /* Format gate only; no DDL or historical record rewrite. */ },
};

/** Frozen preparation and descriptive statistics v2 in the existing Run ledger. */
export const migration047: Migration = {
  version: 47, name: "047-analysis-preparation-statistics",
  up() { /* Format gate only; no DDL or historical record rewrite. */ },
};

/** Frozen scientific figure specs/assets and binary manuscript handoffs. */
export const migration048: Migration = {
  version: 48, name: "048-scientific-figures",
  up() { /* Format gate only; existing materials, Review and receipts; no DDL. */ },
};

/** Exact adopted bibliography-entry bindings and generated manuscript metadata. */
export const migration049: Migration = {
  version: 49, name: "049-manuscript-bibliography-bindings",
  up() { /* Format gate only; no DDL or historical record rewrite. */ },
};

/** Managed Welch inference, ordered contrast bindings and frozen CI figures. */
export const migration050: Migration = {
  version: 50, name: "050-welch-two-sample",
  up() { /* Format gate only; no DDL or historical record rewrite. */ },
};

/** Method-bound reproduction targets and exact adopted comparison evidence. */
export const migration051: Migration = {
  version: 51, name: "051-welch-reproduction-opinion-evidence",
  up() { /* Existing immutable material, Run and Review stores; no data rewrite. */ },
};

/** Multi-column OLS preparation, execution and result identities use existing ledgers. */
export const migration052: Migration = {
  version: 52, name: "052-ols-hc3",
  up() { /* Compatibility gate only; no DDL or historical record rewrite. */ },
};

/** Frozen two-model comparison and common-sample identities extend the ledger. */
export const migration053: Migration = {
  version: 53, name: "053-ols-model-comparison",
  up() { /* Compatibility gate only; no DDL or historical record rewrite. */ },
};

/** Exact single-model OLS reproduction contracts and reports use existing ledgers. */
export const migration054: Migration = {
  version: 54, name: "054-ols-reproduction",
  up() { /* Compatibility gate only; no DDL or historical record rewrite. */ },
};

/** Local author literature decisions and preparation history; no fabricated Run. */
export const migration055: Migration = {
  version: 55, name: "055-literature-register",
  up(db) { db.exec(AGENT_TABLE_SQL.research_literature_register_events); },
};
/** Forward gate for independent author-matrix revisions and exact source scopes. */
export const migration056: Migration = {
  version: 56,
  name: "056-author-evidence-matrix",
  up(db) { db.exec(AGENT_TABLE_SQL.research_author_matrix_events); },
};

/** Exact author-evidence citation and bibliography identities in manuscript drafts. */
export const migration057: Migration = {
  version: 57,
  name: "057-manuscript-author-evidence",
  up() { /* Compatibility gate only; no DDL or historical record rewrite. */ },
};

/** Author-selected manuscript changes and response-range evidence associations. */
export const migration058: Migration = {
  version: 58,
  name: "058-opinion-author-basis",
  up() { /* Compatibility gate only; no DDL or historical record rewrite. */ },
};

/** Managed CSV joins include source-version and record provenance. */
export const migration059: Migration = {
  version: 59,
  name: "059-csv-table-join",
  up() { /* Format gate only; no DDL or historical record rewrite. */ },
};
