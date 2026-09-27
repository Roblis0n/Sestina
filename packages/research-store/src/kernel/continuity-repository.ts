import {
  agentFail,
  agentId,
  kernelCanonicalJson,
  kernelHash,
  kernelRecord,
  kernelText,
  kernelInteger,
  kernelSha,
  kernelTime,
  parseAgentScope,
} from "@sestina/research";
import { withTransaction, type StorageDatabase } from "@sestina/storage";
import { RunRepository } from "./run-repository.js";

export interface ContinuityRecord {
  schemaVersion: "1.0.0";
  projectId: string;
  id: string;
  kind: "branch" | "impact";
  revision: number;
  payload: Record<string, unknown>;
  digest: string;
}

/** Validate the durable joins before opening, backing up or switching a staged DB. */
export function validateContinuityRelations(
  db: StorageDatabase,
  projectId: string,
) {
  const repository = new ContinuityRepository(db, projectId),
    runs = new RunRepository(db, projectId);
  for (const r of repository.list("branch")) {
    const p = kernelRecord(r.payload, [
      "requestId",
      "inputHash",
      "name",
      "hypothesis",
      "creatorId",
      "createdAt",
      "runId",
      "goalRevision",
      "baseProjectRevision",
      "artifactId",
      "baseRevisionId",
      "materials",
      "scopeHash",
      "status",
      "adoptions",
    ]);
    for (const k of [
      "requestId",
      "creatorId",
      "runId",
      "artifactId",
      "baseRevisionId",
    ])
      agentId(p[k]);
    kernelSha(p.inputHash);
    kernelSha(p.scopeHash);
    kernelTime(p.createdAt);
    kernelText(p.name, 160);
    kernelText(p.hypothesis, 8192);
    kernelInteger(p.goalRevision);
    kernelInteger(p.baseProjectRevision);
    const run = runs.get(String(p.runId));
    if (
      p.goalRevision > run.goalRevision ||
      !["open", "abandoned", "forgotten"].includes(String(p.status))
    )
      agentFail("corrupt_state");
    parseAgentScope({ ...run.scope, materials: p.materials });
    if (
      !db.get(
        "SELECT revision_id FROM artifact_revisions WHERE project_id=? AND artifact_id=? AND revision_id=?",
        projectId,
        String(p.artifactId),
        String(p.baseRevisionId),
      )
    )
      agentFail("corrupt_state");
    if (!Array.isArray(p.adoptions) || p.adoptions.length > 1000)
      agentFail("corrupt_state");
    for (const raw of p.adoptions) {
      const a = kernelRecord(raw, [
        "key",
        "candidateId",
        "paragraphs",
        "reviewId",
        "expectedCurrentRevision",
        "inputHash",
      ]);
      for (const k of [
        "key",
        "candidateId",
        "reviewId",
        "expectedCurrentRevision",
      ])
        agentId(a[k]);
      kernelSha(a.inputHash);
      if (
        !Array.isArray(a.paragraphs) ||
        a.paragraphs.some((x) => !Number.isSafeInteger(x) || x < 0) ||
        !runs.record(run.id, "candidate", String(a.candidateId)) ||
        !db.get(
          "SELECT review_id FROM research_reviews WHERE project_id=? AND review_id=?",
          projectId,
          String(a.reviewId),
        )
      )
        agentFail("corrupt_state");
    }
  }
  for (const r of repository.list("impact")) {
    const p = kernelRecord(r.payload, [
      "inputHash",
      "eventId",
      "planHash",
      "runId",
      "targetRunId",
      "selectedKeys",
      "sourceRunIds",
      "reusedItems",
      "status",
      "createdAt",
    ]);
    kernelSha(p.inputHash);
    kernelSha(p.planHash);
    kernelTime(p.createdAt);
    if (
      p.eventId !== `impact:${p.planHash}` ||
      p.status !== "prepared" ||
      !Array.isArray(p.sourceRunIds) ||
      !Array.isArray(p.selectedKeys) ||
      !Array.isArray(p.reusedItems)
    )
      agentFail("corrupt_state");
    for (const runId of [
      p.runId,
      p.targetRunId,
      ...(p.sourceRunIds as unknown[]),
    ]) {
      agentId(runId);
      runs.get(runId);
    }
    for (const key of p.selectedKeys) kernelText(key, 512);
    for (const raw of p.reusedItems) {
      const item = kernelRecord(raw, ["key", "identityHash", "reusedFrom"]);
      kernelText(item.key, 512);
      kernelSha(item.identityHash);
      if (item.reusedFrom) {
        const ref = kernelRecord(item.reusedFrom, ["runId", "candidateId"]);
        if (
          !runs.record(String(ref.runId), "candidate", String(ref.candidateId))
        )
          agentFail("corrupt_state");
      }
    }
  }
}
function parse(input: unknown): ContinuityRecord {
  const v = kernelRecord(input, [
    "schemaVersion",
    "projectId",
    "id",
    "kind",
    "revision",
    "payload",
    "digest",
  ]);
  if (v.schemaVersion !== "1.0.0") agentFail("unsupported_schema");
  if (!["branch", "impact"].includes(String(v.kind)))
    agentFail("invalid_record");
  kernelText(v.id, 160);
  kernelText(v.projectId, 160);
  kernelInteger(v.revision);
  if (
    !v.payload ||
    typeof v.payload !== "object" ||
    Array.isArray(v.payload) ||
    kernelHash(v.payload) !== v.digest
  )
    agentFail("corrupt_state");
  return v as unknown as ContinuityRecord;
}
/** Same project database and run-only authorizer; cannot mutate canonical state. */
export class ContinuityRepository {
  constructor(
    private readonly db: StorageDatabase,
    readonly projectId: string,
  ) {}
  list(kind: ContinuityRecord["kind"]) {
    if (
      !this.db.get(
        "SELECT name FROM sqlite_schema WHERE name='research_continuity'",
      )
    )
      return [];
    return this.db
      .all<{ data: string; record_id: string; revision: number }>(
        "SELECT data,record_id,revision FROM research_continuity WHERE project_id=? AND kind=? ORDER BY rowid",
        this.projectId,
        kind,
      )
      .map((row) => {
        const r = parse(JSON.parse(row.data));
        if (
          r.id !== row.record_id ||
          r.projectId !== this.projectId ||
          r.kind !== kind ||
          r.revision !== row.revision
        )
          agentFail("corrupt_state");
        return r;
      });
  }
  get(kind: ContinuityRecord["kind"], id: string) {
    return (
      this.list(kind).find((r) => r.id === id) ?? agentFail("relation_mismatch")
    );
  }
  put(
    kind: ContinuityRecord["kind"],
    id: string,
    payload: Record<string, unknown>,
    expected = 0,
  ) {
    return withTransaction(this.db, () =>
      this.db.withKernelWrite("run", () => {
        const r = parse({
          schemaVersion: "1.0.0",
          projectId: this.projectId,
          id,
          kind,
          revision: expected + 1,
          payload,
          digest: kernelHash(payload),
        });
        if (!expected)
          this.db.run(
            "INSERT INTO research_continuity(project_id,kind,record_id,revision,data) VALUES(?,?,?,?,?)",
            this.projectId,
            kind,
            id,
            r.revision,
            kernelCanonicalJson(r),
          );
        else if (
          Number(
            this.db.run(
              "UPDATE research_continuity SET revision=?,data=? WHERE project_id=? AND kind=? AND record_id=? AND revision=?",
              r.revision,
              kernelCanonicalJson(r),
              this.projectId,
              kind,
              id,
              expected,
            ).changes,
          ) !== 1
        )
          agentFail("stale_revision");
        return r;
      }),
    );
  }
}
