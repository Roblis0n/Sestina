import {
  agentFail,
  kernelHash,
  parseMaterialSourceRef,
  type AgentFence,
  type AgentRun,
  type AgentMemoryOrigin,
} from "@sestina/research";
import { readKernelSnapshot, RunRepository } from "@sestina/research-store";
import type { StorageDatabase } from "@sestina/storage";
import { projectMemory, projectMemorySource } from "./kernel-memory.js";
import { KernelMaterials } from "./kernel-materials.js";

/** A projection, never a research decision or an implicit authority grant. */
export function researchContext(
  db: StorageDatabase,
  projectId: string,
  run: AgentRun,
  at: string,
  fence?: AgentFence,
) {
  const snapshot = readKernelSnapshot(db, projectId),
    repo = new RunRepository(db, projectId),
    materials = new KernelMaterials(db, projectId);
  const included: {
    kind: "memory" | "constraint";
    id: string;
    version: number;
    content: unknown;
    authority: string;
    sources: ReturnType<typeof parseMaterialSourceRef>[];
  }[] = [];
  const excluded: { kind: string; id: string; reason: string }[] = [];
  const scope = fence?.taskId
    ? (repo.record(run.id, "task", fence.taskId)?.payload.scope as
        AgentRun["scope"] | undefined)
    : run.scope;
  if (!scope) agentFail("permission_denied");
  const independent =
    run.scope.collaboration?.mode === "independent" &&
    (!fence?.taskId ||
      Number(repo.record(run.id, "task", fence.taskId)?.payload.round ?? 1) ===
        1);
  const selected = scope.context;
  for (const p of projectMemory(snapshot, at)) {
    const item = p.item,
      ref = selected?.memories.find((r) => r.id === item.id);
    if (!ref) continue;
    let reason = !p.recallEligible ? p.reason : null;
    if (item.state !== "forgotten") {
      if (ref.version !== item.version || ref.contentHash !== item.contentHash)
        reason = "memory_changed";
      if (
        !ref.outbound ||
        !p.sendEligible ||
        (scope.provider.locality === "external" &&
          item.sensitivity !== "public")
      )
        reason ??= "outbound_not_authorized";
      if (item.origin) {
        if (independent) reason ??= "independent_first_round";
        if (item.origin.goalHash !== kernelHash(run.goal))
          reason ??= "goal_changed";
        try {
          const originRun = repo.get(item.origin.runId);
          if (
            originRun.forgotten ||
            originRun.goalRevision !== item.origin.goalRevision
          )
            reason ??= "origin_direction_changed";
          for (const source of item.origin.sources) {
            const permitted = scope.materials.find(
              (m) =>
                m.artifactId === source.artifactId &&
                m.revisionId === source.revisionId &&
                m.fragmentIds.includes(source.fragmentId),
            );
            if (!permitted?.outbound) {
              reason ??= "source_not_authorized";
              continue;
            }
            const actual = materials.read({
              artifactId: source.artifactId,
              revisionId: source.revisionId,
              fragmentId: source.fragmentId,
            });
            if (kernelHash(actual.sourceRef) !== kernelHash(source))
              reason ??= "source_changed";
          }
        } catch {
          reason ??= "source_unavailable";
        }
      }
      if (!reason)
        included.push({
          kind: "memory",
          id: item.id,
          version: item.version,
          content: item.content,
          authority: "working_memory_non_authoritative",
          sources: item.origin?.sources ?? [],
        });
    }
    if (reason) excluded.push({ kind: "memory", id: item.id, reason });
  }
  for (const ref of selected?.memories ?? [])
    if (
      !snapshot.state.objects.some(
        (o) => o.kind === "memory" && o.id === ref.id,
      )
    )
      excluded.push({
        kind: "memory",
        id: ref.id,
        reason: "source_unavailable",
      });
  for (const ref of selected?.constraints ?? []) {
    const object = snapshot.state.objects.find(
      (o) => o.kind === ref.kind && o.id === ref.id,
    );
    const reason = !object
      ? "source_unavailable"
      : !ref.outbound
        ? "outbound_not_authorized"
        : object.version !== ref.version ||
            kernelHash(object.data) !== ref.contentHash
          ? "constraint_changed"
          : null;
    if (reason) excluded.push({ kind: "constraint", id: ref.id, reason });
    else if (object)
      included.push({
        kind: "constraint",
        id: ref.id,
        version: object.version,
        content: object.data,
        authority: "canonical",
        sources: [],
      });
  }
  return {
    schemaVersion: "1.0.0" as const,
    runId: run.id,
    goalRevision: run.goalRevision,
    projectRevision: snapshot.head.revision,
    goal: run.goal,
    included,
    excluded,
    sources: included.flatMap((i) => i.sources),
    unknowns: [
      "Memory and summaries are non-authoritative; semantic agreement with sources is unverified.",
    ],
  };
}

export function memoryProposal(
  db: StorageDatabase,
  projectId: string,
  runId: string,
  candidateId: string,
  text: string,
) {
  const repo = new RunRepository(db, projectId),
    run = repo.get(runId),
    candidate =
      repo.record(runId, "candidate", candidateId) ??
      agentFail("source_missing");
  const grant = repo.grant(runId, candidate.grantRevision);
  if (grant.scope.context?.retention !== "memory_proposals")
    agentFail("memory_retention_not_authorized");
  if (
    run.forgotten ||
    candidate.goalRevision !== run.goalRevision ||
    candidate.payload.status !== "indexed"
  )
    agentFail("direction_stale");
  if (Buffer.byteLength(text) > 16384) agentFail("memory_content_too_large");
  const sources = (candidate.payload.sources as unknown[]).map(
      parseMaterialSourceRef,
    ),
    snapshot = readKernelSnapshot(db, projectId);
  if (!sources.length) agentFail("source_missing");
  const materials = new KernelMaterials(db, projectId);
  for (const s of sources) {
    const a = materials.list().artifacts.find((a) => a.id === s.artifactId);
    if (a?.activeRevisionId !== s.revisionId) agentFail("source_changed");
    if (
      kernelHash(
        materials.read({
          artifactId: s.artifactId,
          revisionId: s.revisionId,
          fragmentId: s.fragmentId,
        }).sourceRef,
      ) !== kernelHash(s)
    )
      agentFail("source_changed");
  }
  const started = repo
    .records(runId, "event")
    .find(
      (e) =>
        e.runEpoch === candidate.runEpoch && e.payload.type === "run_started",
    );
  const producerId =
    candidate.agentId ??
    (typeof started?.payload.operationId === "string"
      ? started.payload.operationId
      : null);
  if (!producerId) agentFail("memory_producer_unproven");
  const origin: AgentMemoryOrigin = {
    schemaVersion: "1.0.0",
    producer: "agent",
    producerId,
    runId,
    candidateId,
    candidateDigest: String(candidate.payload.digest),
    goalRevision: candidate.goalRevision,
    goalHash: kernelHash(run.goal),
    projectRevision: snapshot.head.revision,
    method: "model_candidate",
    sources,
  };
  const first = sources[0] ?? agentFail("source_missing");
  const object =
    snapshot.state.objects.find(
      (o) => o.kind === "revision" && o.id === first.revisionId,
    ) ?? agentFail("source_missing");
  return {
    projectStateRevision: snapshot.head.revision,
    input: {
      action: "create",
      kind: "resume_note",
      content: { text },
      source: projectMemorySource(snapshot, {
        kind: "revision",
        id: object.id,
        version: object.version,
      }),
      origin,
      retention: { policy: "until_unpinned" },
      sensitivity: "project_private",
      outboundPolicy: "never_send",
      publicReason:
        "User selected a source-linked agent candidate for governed memory; it remains non-authoritative.",
    },
  };
}
