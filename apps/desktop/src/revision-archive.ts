import { randomUUID } from "node:crypto";
import { lstat, open } from "node:fs/promises";
import { extname, isAbsolute } from "node:path";
import { readRevisionArchive, type RevisionDeliveryHistory } from "@sestina/core";
import type { KernelApplicationApi } from "@sestina/application";
import { readSelectedManuscriptSnapshot } from "./manuscript-import.js";

async function inspect(path: string, expectedDigest?: string, manuscriptWordPath?: string) {
  if (!isAbsolute(path) || extname(path).toLowerCase() !== ".zip" || /^[/\\]{2}/.test(path)) throw Error("revision_archive_invalid");
  const original = await lstat(path).catch(() => { throw Error("revision_archive_missing"); });
  if (!original.isFile() || original.isSymbolicLink() || original.size > 33 * 1024 * 1024) throw Error("revision_archive_invalid");
  const file = await open(path, "r").catch(() => { throw Error("revision_archive_missing"); });
  try {
    const bytes = Buffer.alloc(original.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw Error("revision_archive_changed");
      offset += bytesRead;
    }
    const after = await file.stat();
    if (after.size !== original.size || after.ino !== original.ino || after.mtimeMs !== original.mtimeMs)
      throw Error("revision_archive_changed");
    let archive: ReturnType<typeof readRevisionArchive>;
    try { archive = readRevisionArchive(bytes, manuscriptWordPath); }
    catch (error) {
      if (expectedDigest) throw Error("revision_archive_changed", { cause: error });
      if (error instanceof Error && error.message === "revision_index_invalid") throw error;
      throw Error("revision_archive_invalid", { cause: error });
    }
    if (expectedDigest && expectedDigest !== archive.archiveDigest) throw Error("revision_archive_changed");
    const { wordBytes, ...metadata } = archive;
    return { wordBytes, metadata: { ...metadata, archivePath: path } };
  } finally { await file.close(); }
}

export class RevisionArchiveFiles {
  private pending?: { token: string; session: number; projectId: string; manuscriptId: string; path: string; digest: string };
  constructor(private api: KernelApplicationApi) {}
  clear() { this.pending = undefined; }

  async recordSaved(path: string, digest: string, selection: unknown, projectId: string, session: number) {
    try {
      const { metadata } = await inspect(path, digest);
      await this.api.revisionArchive("register", { ...metadata, source: "export", selection }, projectId, session);
    } catch (error) { throw Error("revision_history_unconfirmed", { cause: error }); }
  }

  async handle(body: Record<string, unknown>, pick: () => Promise<string | undefined>, active: () => boolean) {
    const { projectId, sessionGeneration: session, readOnly } = this.api.status();
    const { manuscriptId, historyId, operation } = body;
    if (!projectId || projectId !== body.projectId || session !== body.sessionGeneration || !active()) throw Error("session_changed");
    if (typeof manuscriptId !== "string" || !manuscriptId) throw Error("invalid_payload");
    if (readOnly && operation !== "verify") throw Error("authority_required");
    const check = () => {
      if (!active() || this.api.status().sessionGeneration !== session) throw Error("session_changed");
    };
    if (operation === "preview" || operation === "register") {
      const pending = this.pending;
      this.clear();
      if (operation === "register" && (pending?.session !== session || pending.projectId !== projectId ||
        pending.manuscriptId !== manuscriptId || pending.token !== body.token)) throw Error("revision_archive_expired");
      const path = operation === "preview" ? await pick() : pending?.path;
      if (!path) return { cancelled: true };
      check();
      const { metadata } = await inspect(path, operation === "register" ? pending?.digest : undefined);
      check();
      const ref = metadata.index.manuscript as Record<string, unknown> | undefined;
      if (ref?.manuscriptId !== manuscriptId) throw Error("revision_delivery_manuscript_mismatch");
      const history = await this.api.revisionArchive(operation, { ...metadata, source: "import" }, projectId, session);
      if (operation === "register") return { history, verified: true };
      check();
      const token = randomUUID();
      this.pending = { token, session, projectId, manuscriptId, path, digest: metadata.archiveDigest };
      return { token, history };
    }
    if (typeof historyId !== "string" || !["verify", "relocate", "word", "return"].includes(String(operation))) throw Error("invalid_payload");
    const identity = { historyId, manuscriptId };
    const record = await this.api.revisionArchive("history", identity, projectId, session) as RevisionDeliveryHistory;
    if (operation === "return") {
      const kind = body.sentKind ?? (record.selection.revisionDelivery.tracked ? "tracked" : "ordinary");
      const sentPath = kind === "tracked" ? "研究稿件（显示修订）.docx" : kind === "ordinary" ? "研究稿件.docx" :
        kind === "clean" ? "研究稿件（清洁稿）.docx" : kind === "trackedDiscussion" ? "研究稿件（显示修订与讨论）.docx" : kind === "discussion" ?
          record.files.find(row => ["所选稿件（含原批注）.docx", "带批注答复的研究稿件.docx"].includes(row.path))?.path : undefined;
      if (!sentPath || !record.files.some(file => file.path === sentPath)) throw Error("revision_word_missing");
      check();
      const selected = await pick();
      if (!selected) return { cancelled: true };
      check();
      const returned = await readSelectedManuscriptSnapshot(selected);
      if (returned.format !== "docx") throw Error("unsupported_format");
      const { metadata, wordBytes } = await inspect(record.archivePath, record.archiveDigest, sentPath);
      check();
      if (!wordBytes) throw Error("revision_word_missing");
      return this.api.revisionArchive("return", { ...identity, name: returned.name, label: body.label, sentPath,
        sentBytes: wordBytes, index: metadata.index }, projectId, session, returned.bytes);
    }
    const path = operation === "relocate" ? await pick() : record.archivePath;
    if (!path) return { cancelled: true };
    check();
    const { metadata, wordBytes } = await inspect(path, record.archiveDigest);
    check();
    if (operation === "word") {
      if (!wordBytes) throw Error("revision_word_missing");
      return this.api.revisionArchive("word", metadata.index, projectId, session, wordBytes);
    }
    if (operation === "relocate") {
      const history = await this.api.revisionArchive("relocate", { ...identity, archivePath: path,
        archiveDigest: metadata.archiveDigest, archiveBytes: metadata.archiveBytes }, projectId, session);
      return { verified: true, history };
    }
    return { verified: true };
  }
}
