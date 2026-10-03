import { join } from "node:path";
import { lstat } from "node:fs/promises";
import {
  AGENT_SCHEMA_VERSION,
  KERNEL_SCHEMA_VERSION,
  hashFile,
  openDatabase,
  readSchemaVersion,
} from "@sestina/storage";
import { readKernelSnapshot } from "@sestina/research-store";
import {
  parseResearchDecision,
  parseResearchIssue,
  parseRevisionEpisode,
} from "@sestina/research";
import { openKernelProject } from "./kernel-migration.js";
import { projectBrief } from "./kernel-brief.js";
import { unwrapKernelDomain } from "./kernel-effects.js";

async function regularFile(path: string) {
  const info = await lstat(path).catch((error: unknown) => {
    if ((error as { code?: string }).code === "ENOENT") return undefined;
    throw error;
  });
  if (info && (!info.isFile() || info.isSymbolicLink()))
    throw new Error("read_snapshot_unavailable");
  return info;
}

function fileIdentity(
  info: NonNullable<Awaited<ReturnType<typeof regularFile>>>,
) {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
}

async function stableFileHash(path: string) {
  const before = await regularFile(path);
  if (!before) throw new Error("read_snapshot_unavailable");
  const hash = await hashFile(path);
  const after = await regularFile(path);
  if (!after || fileIdentity(before) !== fileIdentity(after))
    throw new Error("read_snapshot_unavailable");
  return `${fileIdentity(after)}:${hash}`;
}

async function snapshotIdentity(path: string) {
  const wal = await regularFile(`${path}-wal`);
  const live = (wal?.size ?? 0) > 0;
  const shm = live ? await regularFile(`${path}-shm`) : undefined;
  if (live && !shm) throw new Error("read_snapshot_unavailable");
  const database = await stableFileHash(path);
  const walHash = wal ? await stableFileHash(`${path}-wal`) : "absent";
  const afterWal = await regularFile(`${path}-wal`);
  if (
    (wal ? fileIdentity(wal) : "absent") !==
    (afterWal ? fileIdentity(afterWal) : "absent")
  )
    throw new Error("read_snapshot_unavailable");
  if (shm) {
    const afterShm = await regularFile(`${path}-shm`);
    if (shm.dev !== afterShm?.dev || shm.ino !== afterShm.ino)
      throw new Error("read_snapshot_unavailable");
  }
  // Existing live SHM coordinates readers. Its contents are operational state;
  // database/WAL bytes and the SHM file identity must remain stable.
  return {
    immutable: !live,
    fingerprint: `${database}:${walHash}:${shm ? `${shm.dev}:${shm.ino}` : "none"}`,
  };
}

/** Read-only integrations get data, never a Kernel instance or Authority capability. */
export async function readKernelReadonlyContext(projectRoot: string) {
  const path = join(projectRoot, ".sestina/state.sqlite");
  // Checkpointed projects need no sidecars. Live projects require existing
  // WAL/SHM and a WAL-aware read-only handle so committed context is not stale.
  const identity = await snapshotIdentity(path);
  const inspection = await openDatabase({
    path,
    readOnly: true,
    immutable: true,
    migrate: false,
  });
  let schema: number;
  try {
    schema = readSchemaVersion(inspection);
  } finally {
    inspection.close();
  }
  if (schema < KERNEL_SCHEMA_VERSION) {
    if ((await snapshotIdentity(path)).fingerprint !== identity.fingerprint)
      throw new Error("read_snapshot_unavailable");
    return undefined;
  }
  if (schema > AGENT_SCHEMA_VERSION) throw new Error("future_schema");
  // The shared read-only opener validates every migration and canonical record.
  // Supported continuation schemas must never enter the legacy fallback.
  const database = await openKernelProject(projectRoot, true, {
    readonlyImmutable: identity.immutable,
  });
  try {
    const project = database.get<{ project_id: string }>(
      "SELECT project_id FROM research_projects",
    );
    if (!project) throw new Error("invalid_project");
    const snapshot = readKernelSnapshot(database, project.project_id);
    const brief = projectBrief(snapshot);
    const decisions = snapshot.state.objects
      .filter((row) => row.kind === "decision")
      .map((row) => unwrapKernelDomain(parseResearchDecision(row.data)));
    const issues = snapshot.state.objects
      .filter((row) => row.kind === "issue")
      .map((row) => unwrapKernelDomain(parseResearchIssue(row.data)));
    const episodes = snapshot.state.objects
      .filter((row) => row.kind === "episode")
      .map((row) => unwrapKernelDomain(parseRevisionEpisode(row.data)));
    const episode = episodes.sort((a, b) => {
      const current = (status: string) =>
        [
          "active",
          "candidate_submitted",
          "reviewed",
          "user_action_required",
        ].includes(status)
          ? 1
          : 0;
      return (
        current(b.status) - current(a.status) ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        b.id.localeCompare(a.id)
      );
    })[0];
    const context = {
      projectId: snapshot.head.projectId,
      source: {
        schema: readSchemaVersion(database),
        projectStateRevision: snapshot.head.revision,
        canonicalHash: snapshot.head.canonicalHash,
      },
      brief:
        brief.brief && brief.active
          ? { brief: brief.brief, version: brief.active }
          : null,
      continuity: {
        currentEpisode: episode
          ? {
              id: episode.id,
              status: episode.status,
              artifactId: episode.artifactId,
              baselineRevisionId: episode.lockedStart.baselineRevisionId,
              candidateRevisionId: episode.candidateRevisionId ?? null,
            }
          : null,
        activeDecisions: decisions
          .filter(
            (item): item is typeof item & { status: "accepted" | "frozen" } =>
              item.status === "accepted" || item.status === "frozen",
          )
          .map((item) => ({
            id: item.id,
            status: item.status,
            statement: item.statement,
            reopenCondition: item.reopenConditions.join("; ") || null,
          })),
        relevantIssues: issues.map((item) => ({
          id: item.id,
          status: item.status,
          summary: item.summary,
          reopenCondition:
            [...item.transitions]
              .reverse()
              .map((row) => row.reason)
              .find((reason) => reason.includes("Invalidation condition:"))
              ?.split("Invalidation condition:")[1]
              ?.trim() ?? null,
          resolutionRecorded:
            item.resolution !== undefined || item.status === "waived",
        })),
      },
    };
    if ((await snapshotIdentity(path)).fingerprint !== identity.fingerprint)
      throw new Error("read_snapshot_unavailable");
    return context;
  } finally {
    database.close();
  }
}
