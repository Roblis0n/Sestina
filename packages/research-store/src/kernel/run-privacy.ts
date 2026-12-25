import {
  KernelFault,
  kernelCanonicalJson,
  kernelHash,
  kernelRecord,
  parseAgentRecord,
  parseAgentRun,
  parseAgentScope,
  opinionTaskAuthorContext,
  parseResultsDraftConfig,
  parseResultsSourceRef,
  parseTaskGrant,
  type AgentScope,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { redactKernelMemoryCopies } from "./privacy.js";
import { ContinuityRepository } from "./continuity-repository.js";

export interface AgentRunRedaction {
  readonly projectId: string;
  readonly objectId: string;
  readonly artifactIds?: readonly string[];
  readonly memoryIds?: readonly string[];
  readonly revision: number;
  readonly at: string;
  readonly commandId: string;
}

const erasedBody = "[forgotten research context]";

function eraseScope(scope: AgentScope): AgentScope {
  const { context, workflow, ...remaining } = scope;
  void context;
  void workflow;
  return parseAgentScope({
    ...remaining,
    materials: [],
    tools: remaining.tools.filter((tool) => tool !== "read_result"),
  });
}

function redactBranchCopies(
  db: StorageDatabase,
  input: AgentRunRedaction,
  runIds: readonly string[],
): void {
  const runs = new Set(runIds);
  const artifacts = new Set(input.artifactIds ?? []);
  for (const record of new ContinuityRepository(db, input.projectId).list(
    "branch",
  )) {
    const p = record.payload;
    if (
      typeof p.runId !== "string" ||
      typeof p.artifactId !== "string" ||
      !Array.isArray(p.materials)
    )
      throw new KernelFault("corrupt_state");
    const selected = p.materials.some((raw: unknown) => {
      if (
        !raw ||
        typeof raw !== "object" ||
        !("artifactId" in raw) ||
        typeof raw.artifactId !== "string"
      )
        throw new KernelFault("corrupt_state");
      return artifacts.has(raw.artifactId);
    });
    if (
      p.status === "forgotten" ||
      (!runs.has(p.runId) && !artifacts.has(p.artifactId) && !selected)
    )
      continue;
    const payload = {
      ...p,
      name: "[forgotten]",
      hypothesis: "[forgotten]",
      status: "forgotten",
      materials: [],
    };
    const after = {
      ...record,
      revision: record.revision + 1,
      payload,
      digest: kernelHash(payload),
    };
    // Keep the canonical transaction rather than entering the repository's
    // separate Run write scope. Branch adoption refs and hashes stay intact.
    const changed = db.run(
      "UPDATE research_continuity SET revision=?,data=? WHERE project_id=? AND kind='branch' AND record_id=? AND revision=?",
      after.revision,
      kernelCanonicalJson(after),
      input.projectId,
      record.id,
      record.revision,
    );
    if (Number(changed.changes) !== 1) throw new KernelFault("stale_revision");
  }
}

/** Scrub managed copies inside the canonical Forget transaction. Returned Run IDs
 * let related continuity records join the same transaction without reselecting. */
export function redactAgentRunCopies(
  db: StorageDatabase,
  input: AgentRunRedaction,
): readonly string[] {
  if (!db.isKernelCanonicalWrite || !db.isTransaction)
    throw new KernelFault("authority_required");
  if (
    !db.get("SELECT name FROM sqlite_schema WHERE name='research_agent_runs'")
  )
    return [];
  const artifacts = new Set(input.artifactIds ?? []);
  const memories = new Set(input.memoryIds ?? []);
  const matches = (scope: AgentScope) =>
    scope.materials.some((m) => artifacts.has(m.artifactId)) ||
    scope.context?.memories.some((m) => memories.has(m.id)) === true ||
    (scope.workflow?.kind === "opinion_reply" &&
      opinionTaskAuthorContext(scope.workflow.config)?.dependencyArtifactIds.some(id => artifacts.has(id)) === true) ||
    (scope.workflow?.kind === "results_draft" &&
      parseResultsDraftConfig(scope.workflow.config).selectedSources.some((source) =>
        artifacts.has(source.ref.input.artifactId),
      ));
  const affected: string[] = [];
  for (const row of db.all<{ data: string }>(
    "SELECT data FROM research_agent_runs WHERE project_id=?",
    input.projectId,
  )) {
    const run = parseAgentRun(JSON.parse(row.data));
    if (run.forgotten) continue;
    const grants = db
      .all<{ data: string }>(
        "SELECT data FROM research_agent_grants WHERE run_id=?",
        run.id,
      )
      .map((row) => parseTaskGrant(JSON.parse(row.data)));
    const records = db
      .all<{ data: string }>(
        "SELECT data FROM research_agent_records WHERE run_id=?",
        run.id,
      )
      .map((row) => parseAgentRecord(JSON.parse(row.data)));
    if (
      !matches(run.scope) &&
      !grants.some((g) => matches(g.scope)) &&
      !records.some(
        (r) =>
          r.kind === "task" &&
          r.schemaVersion === "2.0.0" &&
          matches(parseAgentScope(r.payload.scope)),
      ) &&
      !records.some((record) => {
        if (
          record.kind !== "message" ||
          record.payload.kind !== "result" ||
          !record.id.startsWith("results-comparison:")
        )
          return false;
        if (typeof record.payload.body !== "string")
          throw new KernelFault("corrupt_state");
        const body = kernelRecord(JSON.parse(record.payload.body), [
          "comparison",
          "newSourceRef",
          "target",
          "baseDraftId",
        ]);
        const source = parseResultsSourceRef(body.newSourceRef);
        return artifacts.has(source.input.artifactId);
      })
    )
      continue;
    affected.push(run.id);
    const after = parseAgentRun({
      ...run,
      scope: eraseScope(run.scope),
      goal: erasedBody,
      revision: run.revision + 1,
      runEpoch: run.runEpoch + 1,
      revocationEpoch: run.revocationEpoch + 1,
      status: "cancelled",
      activeCoordinatorId: null,
      leaseUntil: 0,
      checkpointRef: null,
      forgotten: true,
      updatedAt: input.at,
      lastError: "source_missing",
    });
    db.run(
      "UPDATE research_agent_runs SET revision=?,data=? WHERE project_id=? AND run_id=?",
      after.revision,
      kernelCanonicalJson(after),
      input.projectId,
      run.id,
    );
    for (const grant of grants) {
      const afterGrant = parseTaskGrant({
        ...grant,
        scope: eraseScope(grant.scope),
      });
      db.run(
        "UPDATE research_agent_grants SET data=? WHERE run_id=? AND revision=?",
        kernelCanonicalJson(afterGrant),
        run.id,
        grant.revision,
      );
    }
    const reviews = new Set<string>();
    for (const record of records) {
      let payload = record.payload;
      switch (record.kind) {
        case "candidate":
          if (typeof payload.reviewId === "string")
            reviews.add(payload.reviewId);
          for (const id of Object.values(
            (payload.reviewSelections ?? {}) as Record<string, string>,
          ))
            reviews.add(id);
          payload = {
            ...payload,
            name: "forgotten.md",
            sources: [],
            status: "forgotten",
            opinion: null,
          };
          break;
        case "attempt":
          // State and sideEffectObservation describe actual execution. Forget
          // does not turn an already dispatched request into a not-sent fact.
          payload = { ...payload, input: null, result: null, sources: [] };
          break;
        case "checkpoint":
          payload = { ...payload, messages: [], sources: [] };
          break;
        case "message":
          payload = { ...payload, body: erasedBody, sourceRefs: [] };
          break;
        case "direction":
          payload = { ...payload, goal: erasedBody };
          break;
        case "task":
          payload = {
            ...payload,
            purpose: erasedBody,
            expectedOutput: erasedBody,
            state: "cancelled",
            ...(record.schemaVersion === "2.0.0"
              ? {
                  scope: eraseScope(parseAgentScope(payload.scope)),
                  checkpointRef: null,
                  outputIds: [],
                  waiting: null,
                }
              : {}),
          };
          break;
        default:
          // Reservations, usage, event and host identities contain execution
          // facts rather than research bodies; retain them verbatim.
          continue;
      }
      const afterRecord = parseAgentRecord({ ...record, payload });
      db.run(
        "UPDATE research_agent_records SET data=? WHERE run_id=? AND kind=? AND record_id=?",
        kernelCanonicalJson(afterRecord),
        run.id,
        record.kind,
        record.id,
      );
    }
    if (reviews.size)
      redactKernelMemoryCopies(
        db,
        input.projectId,
        input.objectId,
        input.revision,
        input.at,
        input.commandId,
        undefined,
        [...reviews],
      );
  }
  redactBranchCopies(db, input, affected);
  return affected;
}
