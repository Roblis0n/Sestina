import { agentFail, agentId, kernelHash, kernelRecord, kernelSha, type OpinionDocxCommentOrigin } from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelManuscripts } from "./kernel-manuscripts.js";
import { KernelOpinions } from "./kernel-opinions.js";

/** A frozen file is an opinion source, never authority to adopt its body or resolve its comments. */
export class KernelOpinionDocx {
  constructor(readonly db: StorageDatabase, readonly projectId: string) {}

  preview(input: unknown) {
    const v = kernelRecord(input, ["candidateId"]); agentId(v.candidateId);
    const manuscripts = new KernelManuscripts(this.db, this.projectId), snapshot = manuscripts.externalRead({ candidateId: v.candidateId });
    if (snapshot.format !== "docx") agentFail("relation_mismatch");
    const { manuscriptId, draftId, artifactId, revisionId, receiptId } = snapshot.baseline;
    // The frozen bytes do not revive a baseline the researcher has forgotten.
    manuscripts.materials.read({ artifactId, revisionId });
    const manuscript = { manuscriptId, draftId, artifactId, revisionId, receiptId };
    const value = { candidateId: snapshot.candidateId, snapshotId: snapshot.snapshotId, fileDigest: snapshot.rawDigest,
      parserVersion: snapshot.parserVersion, manuscript, comments: snapshot.comments };
    // Import preserves this historical baseline. Current target confirmation is a separate author action.
    return { ...value, previewHash: kernelHash(value) };
  }

  async import(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "previewHash", "commentIds", "requestId"]);
    agentId(v.candidateId); agentId(v.requestId); kernelSha(v.previewHash);
    if (!Array.isArray(v.commentIds) || !v.commentIds.length || v.commentIds.length > 128 ||
      new Set(v.commentIds).size !== v.commentIds.length) agentFail("invalid_record");
    const preview = this.preview({ candidateId: v.candidateId });
    if (v.previewHash !== preview.previewHash) agentFail("revision_preview_changed");
    const selected = preview.comments.filter(comment => (v.commentIds as unknown[]).includes(comment.commentId));
    if (selected.length !== v.commentIds.length) agentFail("relation_mismatch");
    const opinions = new KernelOpinions(this.db, this.projectId);
    // Selection is a set scoped to this immutable snapshot and parser; a new UI request cannot duplicate it.
    const requestId = `docx-import:${kernelHash({ candidateId: preview.candidateId, snapshotId: preview.snapshotId,
      fileDigest: preview.fileDigest, parserVersion: preview.parserVersion, commentIds: selected.map(comment => comment.commentId).sort() })}`;
    const comments = selected.map(comment => {
      const { text, ...source } = comment;
      const docxOrigin: OpinionDocxCommentOrigin = { kind: "docx_comment", snapshotCandidateId: preview.candidateId,
        snapshotId: preview.snapshotId, fileDigest: preview.fileDigest, parserVersion: preview.parserVersion, ...source };
      return { sourceRef: null, text, start: 0, end: text.length, author: comment.reportedAuthor?.author ?? null,
        date: comment.reportedDate ?? null, docxOrigin };
    });
    const opened = await opinions.open({ requestId, manuscript: preview.manuscript, comments });
    // Opening the immutable root is idempotent; returning it must not reset later author work.
    return opinions.read({ candidateId: opened.roundCandidateId });
  }
}
