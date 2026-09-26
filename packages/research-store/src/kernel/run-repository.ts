import {
  kernelCanonicalJson,
  parseAgentRun,
  parseTaskGrant,
  parseAgentRecord,
  agentFail,
  agentInt,
  type AgentRun,
  type TaskGrant,
  type AgentRecord,
} from "@sestina/research";
import { withTransaction, type StorageDatabase } from "@sestina/storage";

/** Shares the project connection/transaction owner; this role cannot write research objects. */
export class RunRepository {
  constructor(
    private readonly db: StorageDatabase,
    readonly projectId: string,
  ) {}
  transaction<T>(work: () => T): T {
    return withTransaction(this.db, () => this.db.withKernelWrite("run", work));
  }
  list(): AgentRun[] {
    if (
      !this.db.get(
        "SELECT name FROM sqlite_schema WHERE name='research_agent_runs'",
      )
    )
      return [];
    return this.db
      .all<{ data: string; revision: number; run_id: string }>(
        "SELECT run_id,revision,data FROM research_agent_runs WHERE project_id=? ORDER BY rowid DESC",
        this.projectId,
      )
      .map((row) => {
        const v = parseAgentRun(JSON.parse(row.data));
        if (
          v.projectId !== this.projectId ||
          v.id !== row.run_id ||
          v.revision !== row.revision
        )
          agentFail("corrupt_state");
        return v;
      });
  }
  get(id: string): AgentRun {
    const row = this.db.get<{ data: string; revision: number }>(
      "SELECT data,revision FROM research_agent_runs WHERE project_id=? AND run_id=?",
      this.projectId,
      id,
    );
    if (!row) return agentFail("relation_mismatch");
    const run = parseAgentRun(JSON.parse(row.data));
    if (
      run.id !== id ||
      run.projectId !== this.projectId ||
      run.revision !== row.revision
    )
      agentFail("corrupt_state");
    return run;
  }
  put(run: AgentRun, expected?: number): AgentRun {
    const v = parseAgentRun(run);
    if (v.projectId !== this.projectId) agentFail("relation_mismatch");
    if (expected === undefined)
      this.db.run(
        "INSERT INTO research_agent_runs(run_id,project_id,request_id,revision,data) VALUES(?,?,?,?,?)",
        v.id,
        v.projectId,
        v.requestId,
        v.revision,
        kernelCanonicalJson(v),
      );
    else {
      if (v.revision !== expected + 1) agentFail("stale_revision");
      const result = this.db.run(
        "UPDATE research_agent_runs SET revision=?,data=? WHERE run_id=? AND project_id=? AND revision=?",
        v.revision,
        kernelCanonicalJson(v),
        v.id,
        v.projectId,
        expected,
      );
      if (Number(result.changes) !== 1) agentFail("stale_revision");
    }
    return v;
  }
  grant(runId: string, revision: number): TaskGrant {
    this.get(runId);
    const row = this.db.get<{ data: string }>(
      "SELECT data FROM research_agent_grants WHERE run_id=? AND revision=?",
      runId,
      revision,
    );
    if (!row) return agentFail("permission_denied");
    const v = parseTaskGrant(JSON.parse(row.data));
    if (
      v.projectId !== this.projectId ||
      v.runId !== runId ||
      v.revision !== revision
    )
      agentFail("corrupt_state");
    return v;
  }
  addGrant(grant: TaskGrant) {
    const v = parseTaskGrant(grant);
    this.get(v.runId);
    if (v.projectId !== this.projectId) agentFail("relation_mismatch");
    this.db.run(
      "INSERT INTO research_agent_grants(run_id,revision,data) VALUES(?,?,?)",
      v.runId,
      v.revision,
      kernelCanonicalJson(v),
    );
    return v;
  }
  records(runId: string, kind?: AgentRecord["kind"]): AgentRecord[] {
    this.get(runId);
    return this.db
      .all<{ data: string; record_id: string; kind: string }>(
        "SELECT kind,record_id,data FROM research_agent_records WHERE run_id=? AND (? IS NULL OR kind=?) ORDER BY sequence",
        runId,
        kind ?? null,
        kind ?? null,
      )
      .map((row) => {
        const v = parseAgentRecord(JSON.parse(row.data));
        if (
          v.projectId !== this.projectId ||
          v.runId !== runId ||
          v.id !== row.record_id ||
          v.kind !== row.kind
        )
          agentFail("corrupt_state");
        return v;
      })
      .filter((r) => !kind || r.kind === kind);
  }
  record(runId: string, kind: AgentRecord["kind"], id: string) {
    this.get(runId);
    const row = this.db.get<{ data: string }>(
      "SELECT data FROM research_agent_records WHERE run_id=? AND kind=? AND record_id=?",
      runId,
      kind,
      id,
    );
    if (!row) return undefined;
    const r = parseAgentRecord(JSON.parse(row.data));
    if (
      r.projectId !== this.projectId ||
      r.runId !== runId ||
      r.id !== id ||
      r.kind !== kind
    )
      agentFail("corrupt_state");
    return r;
  }
  page(
    runId: string,
    before = Number.MAX_SAFE_INTEGER,
    kinds: AgentRecord["kind"][] = [],
  ) {
    this.get(runId);
    agentInt(before, Number.MAX_SAFE_INTEGER);
    const rows = this.db.all<{
      sequence: number;
      record_id: string;
      kind: string;
      data: string;
    }>(
      `SELECT sequence,record_id,kind,data FROM research_agent_records WHERE run_id=? AND sequence<? ${kinds.length ? `AND kind IN (${kinds.map(() => "?").join(",")})` : ""} ORDER BY sequence DESC LIMIT 129`,
      runId,
      before,
      ...kinds,
    );
    const selected = rows.slice(0, 128);
    return {
      olderBefore:
        rows.length > 128
          ? (selected.at(-1) ?? agentFail("corrupt_state")).sequence
          : null,
      records: selected.reverse().map((row) => {
        const r = parseAgentRecord(JSON.parse(row.data));
        if (
          r.projectId !== this.projectId ||
          r.runId !== runId ||
          r.id !== row.record_id ||
          r.kind !== row.kind
        )
          agentFail("corrupt_state");
        return r;
      }),
    };
  }
  add(record: AgentRecord) {
    const v = parseAgentRecord(record);
    this.get(v.runId);
    if (v.projectId !== this.projectId) agentFail("relation_mismatch");
    this.db.run(
      "INSERT INTO research_agent_records(run_id,kind,record_id,sequence,data) VALUES(?,?,?,(SELECT coalesce(max(sequence),0)+1 FROM research_agent_records WHERE run_id=?),?)",
      v.runId,
      v.kind,
      v.id,
      v.runId,
      kernelCanonicalJson(v),
    );
    return v;
  }
  update(record: AgentRecord) {
    const v = parseAgentRecord(record),
      before = this.record(v.runId, v.kind, v.id);
    if (
      v.projectId !== before?.projectId ||
      v.runEpoch !== before.runEpoch ||
      v.goalRevision !== before.goalRevision ||
      v.grantRevision !== before.grantRevision ||
      v.createdAt !== before.createdAt ||
      v.actorKind !== before.actorKind
    )
      agentFail("relation_mismatch");
    this.db.run(
      "UPDATE research_agent_records SET data=? WHERE run_id=? AND kind=? AND record_id=?",
      kernelCanonicalJson(v),
      v.runId,
      v.kind,
      v.id,
    );
    return v;
  }
}
