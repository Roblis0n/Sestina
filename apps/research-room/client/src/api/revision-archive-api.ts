import { desktop } from "./desktop.js";
import { decodeLocalJson, type LocalJson } from "./kernel-dto.js";

interface ArchiveResult {
  cancelled?: boolean; token?: string; history?: unknown; verified?: boolean;
  sourceCandidateId?: string; indexCandidateId?: string; indexDigest?: string; deliveryIndex?: Record<string, LocalJson>;
  returnId?: string; duplicate?: boolean;
}
export async function revisionArchive(projectId: string, input: {
  manuscriptId: string; operation: "preview" | "register" | "verify" | "relocate" | "word" | "return" | "saveReturn"; historyId?: string; token?: string;
  label?: string; returnId?: string; sentKind?: "tracked" | "ordinary" | "clean" | "discussion" | "trackedDiscussion";
}): Promise<ArchiveResult> {
  const bridge = desktop();
  if (!bridge) throw Error("desktop_export_unavailable");
  const status = await bridge.methods.kernelStatus();
  const session = status.value as { projectId?: unknown; sessionGeneration?: unknown } | undefined;
  if (!status.ok || session?.projectId !== projectId || !Number.isSafeInteger(session.sessionGeneration)) throw Error("session_changed");
  const result = await bridge.methods.revisionArchive({ ...input, projectId, sessionGeneration: session.sessionGeneration });
  if (!result.ok) throw Error(result.error?.code ?? "revision_archive_invalid");
  const value = result.value as ArchiveResult | null | undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("revision_archive_invalid");
  if (value.cancelled === true) return { cancelled: true };
  if (input.operation === "saveReturn" && value.cancelled === false) return { cancelled: false };
  if (input.operation === "return") {
    if (typeof value.returnId !== "string" || typeof value.duplicate !== "boolean") throw Error("revision_archive_invalid");
    return { returnId: value.returnId, duplicate: value.duplicate };
  }
  if (input.operation === "word") {
    if (typeof value.sourceCandidateId !== "string" || typeof value.indexCandidateId !== "string" ||
      typeof value.indexDigest !== "string" || !/^[a-f0-9]{64}$/.test(value.indexDigest)) throw Error("revision_archive_invalid");
    const index = decodeLocalJson(value.deliveryIndex);
    if (!index || typeof index !== "object" || Array.isArray(index)) throw Error("revision_index_invalid");
    return { ...value, deliveryIndex: index };
  }
  if (input.operation === "preview" ? typeof value.token !== "string" || !value.history : value.verified !== true)
    throw Error("revision_archive_invalid");
  return value;
}
