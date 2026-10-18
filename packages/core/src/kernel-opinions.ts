import {
  KernelFault,
  agentFail,
  agentId,
  agentInt,
  kernelHash,
  kernelRecord,
  kernelText,
  kernelBytesHash,
  parseKernelReceipt,
  parseMaterialSourceRef,
  parseOpinionRound,
  parseOpinionAdoptedMatrix,
  parseOpinionDecompositionOutput,
  parseOpinionReplyOutput,
  parseResultsSourceRef,
  resultsSourceId,
  renderOpinionMatrix,
  renderOpinionReplies,
  opinionCommentId,
  type AgentFence,
  type OpinionAdoptedMatrixRef,
  type OpinionComment,
  type OpinionDecompositionOutput,
  type OpinionItem,
  type OpinionReplyOutput,
  type OpinionResponse,
  type OpinionRevisionBinding,
  type OpinionRound,
  type OpinionTargetReview,
  type OpinionSourceRefreshGroup,
  type OpinionSourceRefreshMapping,
  type OpinionSourceRefreshPreview,
  type OpinionUnprocessedRange,
  type MaterialSourceRef,
  type ResultsSourceRef,
  type ResultsSelectedSource,
  type WorkflowInput,
  type ManagedOpinionProvenance,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelMaterials, type MaterialCandidate } from "./kernel-materials.js";
import { KernelRuns } from "./kernel-runs.js";
import { KernelResults, resolveResultsSource } from "./kernel-results.js";
import { applyExactUtf8Patches, assertExpressionOnly, exactUtf8Material, isExactUtf16Boundary } from "./kernel-material-revisions.js";
import { getOpinionDraftInvalidations, getOpinionInvalidations } from "./opinion-version-impact.js";

interface OpinionSnapshot {
  format: "sestina-opinion-round-snapshot";
  schemaVersion: "1.0.0";
  projectId: string;
  roundCandidateId: string | null;
  round: OpinionRound;
}
export interface OpinionInvalidation {
  responseId: string;
  itemIds: string[];
  reason: string;
}
export interface OpinionView {
  candidateId: string;
  roundCandidateId: string;
  draftId: string;
  previewHash: string;
  round: OpinionRound;
  invalidations: OpinionInvalidation[];
  availableMatrices: OpinionAdoptedMatrixRef[];
}
export type OpinionResultsReadProof = readonly ResultsSelectedSource[];
interface OpinionCommentRecord {
  id: string;
  text: string;
  sourceRef: MaterialSourceRef;
  sourceStatus: "current" | "superseded";
}
interface OpinionSourceUpdateRecord {
  id: string;
  artifactId: string;
  fromRevisionId: string;
  toRevisionId: string;
  previousDraftId: string;
  entries: { id: string; status: "exact_preserved" | "exact_unconfirmed_pending" | "changed_pending" | "added_pending" | "removed_pending" | "ambiguous_pending"; oldCommentIds: string[]; newCommentIds: string[]; reason: string }[];
}
export interface OpinionRevisionEdit {
  id: string;
  itemIds: string[];
  start: number;
  end: number;
  original: string;
  replacement: string;
  selected: boolean;
  reason: string;
}
interface OpinionRevisionDraft {
  format: "sestina-opinion-revision-draft";
  schemaVersion: "1.0.0";
  projectId: string;
  candidateId: string;
  roundCandidateId: string;
  /** The opinion snapshot this revision draft was based on. */
  draftId: string;
  artifactId: string;
  revisionId: string;
  originalDigest: string;
  parsedDigest: string;
  itemIds: string[];
  edits: (OpinionRevisionEdit & { byteStart: number; byteEnd: number })[];
}

function requireValue<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) agentFail("invalid_record");
  return value;
}
function requiredId(value: unknown): string { agentId(value); return value; }
function requiredInt(value: unknown): number { agentInt(value); return value; }
function requiredText(value: unknown, max: number, allowEmpty = false): string { kernelText(value, max, allowEmpty); return value; }
function sourceKey(ref: Pick<MaterialSourceRef, "artifactId" | "revisionId" | "fragmentId">) {
  return `${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`;
}
function snapshotValue(input: unknown, projectId: string): OpinionSnapshot {
  const v = kernelRecord(input, ["format", "schemaVersion", "projectId", "roundCandidateId", "round"]);
  if (v.format !== "sestina-opinion-round-snapshot" || v.schemaVersion !== "1.0.0" || v.projectId !== projectId)
    throw new KernelFault("relation_mismatch");
  if (v.roundCandidateId !== null) agentId(v.roundCandidateId);
  return { ...v, round: parseOpinionRound(v.round) } as unknown as OpinionSnapshot;
}
function parseOpinionSourceRef(input: unknown) { return parseMaterialSourceRef(input); }
function sameRef(a: unknown, b: unknown) { return kernelHash(a) === kernelHash(b); }
function sourceCandidateId(materials: KernelMaterials, ref: MaterialSourceRef) {
  return materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId }).material.candidateId;
}
function stableUnique<T>(values: readonly T[], key: (v: T) => string): T[] {
  const map = new Map<string, T>();
  for (const value of values) map.set(key(value), value);
  return [...map.values()];
}

/** Opinion state is stored in immutable managed candidates; formal outputs stay in the existing Review path. */
export class KernelOpinions {
  readonly materials: KernelMaterials;
  readonly runs: KernelRuns;
  readonly results: KernelResults;
  constructor(readonly db: StorageDatabase, readonly projectId: string) {
    this.materials = new KernelMaterials(db, projectId);
    this.runs = new KernelRuns(db, projectId);
    this.results = new KernelResults(db, projectId, this.runs);
  }

  private actualSource(refInput: unknown) {
    const ref = parseOpinionSourceRef(refInput);
    if (ref.projectId !== this.projectId) agentFail("relation_mismatch");
    const actual = this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId });
    if (!sameRef(actual.sourceRef, ref)) agentFail("source_changed");
    return actual;
  }
  private readSnapshot(candidateId: string): { candidate: MaterialCandidate; snapshot: OpinionSnapshot } {
    agentId(candidateId);
    const candidate = this.materials.candidate(candidateId);
    const storedRequest = this.db.get<{ request_id: string }>("SELECT request_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?", this.projectId, candidateId);
    // Snapshot-shaped JSON is still ordinary source material unless it was
    // created through the reserved Kernel opinion intake namespace.
    if (!storedRequest?.request_id.startsWith("opinions:")) agentFail("invalid_record");
    const snapshot = snapshotValue(JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")), this.projectId);
    return { candidate, snapshot };
  }
  private writeSnapshot(round: OpinionRound, requestId: string, roundCandidateId: string | null, parentIds: string[]) {
    const sourceIds = [
      sourceCandidateId(this.materials, this.manuscriptSource(round.manuscript)),
      ...round.comments.map((comment) => sourceCandidateId(this.materials, comment.sourceRef)),
      ...round.items.flatMap((item) => item.evidenceRefs.map((ref) => sourceCandidateId(this.materials, ref))),
    ];
    const derivedFromCandidateIds = stableUnique([...parentIds, ...sourceIds], (id) => id).filter((id) => id !== "");
    const body: OpinionSnapshot = { format: "sestina-opinion-round-snapshot", schemaVersion: "1.0.0", projectId: this.projectId, roundCandidateId, round };
    return this.materials.intake({
      requestId: `opinions:${requestId}`,
      name: "意见轮次草稿.json",
      mode: "text",
      text: JSON.stringify(body),
      derivedFromCandidateIds: stableUnique(derivedFromCandidateIds, (id) => id),
    });
  }
  private manuscriptSource(ref: OpinionRound["manuscript"]): MaterialSourceRef {
    const read = this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId });
    if (read.material.original.digest !== ref.originalDigest || read.material.parsed.digest !== ref.parsedDigest)
      agentFail("source_changed");
    const fragment = read.fragments[0];
    if (!fragment) agentFail("source_missing");
    return parseMaterialSourceRef(this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: fragment.id }).sourceRef);
  }
  private matrixReceipt(artifactId: string, revisionId: string, receiptId: string) {
    agentId(artifactId); agentId(revisionId); agentId(receiptId);
    const row = this.db.get<{ data: string }>("SELECT data FROM research_transition_receipts WHERE project_id=? AND receipt_id=?", this.projectId, receiptId);
    if (!row) agentFail("receipt_missing");
    const receipt = parseKernelReceipt(JSON.parse(row.data));
    if (receipt.projectId !== this.projectId || !receipt.reviewId || !["register_material", "append_revision"].includes(receipt.effectKind) ||
      !receipt.resultingObjects.some((object) => object.kind === "artifact" && object.id === artifactId) ||
      !receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === revisionId)) agentFail("receipt_mismatch");
    const read = this.materials.read({ artifactId, revisionId });
    return { receipt, read };
  }
  private adoptedMatrices(): OpinionAdoptedMatrixRef[] {
    return this.materials.list().artifacts.flatMap((artifact) => artifact.revisions.flatMap((revision) => {
      const provenance = revision.managedMaterial?.opinions;
      if (provenance?.kind !== "matrix") return [];
      const receipts = this.db.all<{ receipt_id: string; data: string }>("SELECT receipt_id,data FROM research_transition_receipts WHERE project_id=?", this.projectId);
      const match = receipts.find((row) => {
        try { const receipt = parseKernelReceipt(JSON.parse(row.data)); return receipt.resultingObjects.some((o) => o.kind === "revision" && o.id === revision.id); }
        catch { return false; }
      });
      if (!match) return [];
      const { receipt } = this.matrixReceipt(artifact.id, revision.id, match.receipt_id);
      return [parseOpinionAdoptedMatrix({ artifactId: artifact.id, revisionId: revision.id, receiptId: receipt.id,
        roundCandidateId: provenance.roundCandidateId, draftCandidateId: provenance.draftCandidateId,
        roundId: provenance.roundId, itemIds: provenance.itemIds, active: artifact.activeRevisionId === revision.id,
        invalidationReasons: artifact.activeRevisionId === revision.id ? [] : ["A newer manuscript revision exists."],
      })];
    }));
  }
  private projectRound(round: OpinionRound) {
    const invalidations = getOpinionInvalidations(round, this.materials), invalidIds = new Set(invalidations.flatMap((i) => i.itemIds));
    const responses = round.responses.map((response) => {
      const affected = response.itemIds.some((id) => invalidIds.has(id));
      const verified = response.claimBindings.length > 0 && !affected && response.staleReasons.length === 0 && response.unverifiedClaims.length === 0 && response.claimBindings.every((binding) => {
        if (response.text.slice(binding.start, binding.end) !== binding.text) return false;
        return response.itemIds.some((id) => {
          const item = round.items.find((row) => row.id === id);
          if (!item) return false;
          if (binding.kind === "revision") return item.changes.some((change) => change.id === binding.referenceId && change.newRevisionId && change.receiptId && this.isCurrentRevisionBinding(change));
          if (binding.kind === "result") return item.resultRefs.some((ref) => resultsSourceId(ref) === binding.referenceId) && this.isCurrentResult(binding.referenceId, round);
          return item.evidenceRefs.some((ref) => kernelHash(ref) === binding.referenceId) && this.isCurrentEvidence(binding.referenceId, round);
        });
      });
      return { ...response, status: verified ? "verified" as const : (response.claimBindings.length || response.unverifiedClaims.length || affected ? "needs_calibration" as const : "draft" as const),
        staleReasons: affected ? [...new Set([...response.staleReasons, "A linked opinion or manuscript source changed."])] : response.staleReasons };
    });
    return { round: parseOpinionRound({ ...round, responses }), invalidations, availableMatrices: this.adoptedMatrices() };
  }
  private isCurrentRevisionBinding(change: OpinionRevisionBinding) {
    try {
      this.matrixReceipt(change.artifactId, requireValue(change.newRevisionId), requireValue(change.receiptId));
      return true;
    } catch { return false; }
  }
  private isCurrentResult(sourceId: string, round: OpinionRound) {
    const ref = round.items.flatMap((item) => item.resultRefs).find((value) => resultsSourceId(value) === sourceId);
    if (!ref) return false;
    try { resolveResultsSource(this.runs, ref); return true; } catch { return false; }
  }
  private isCurrentEvidence(sourceId: string, round: OpinionRound) {
    const ref = round.items.flatMap((item) => item.evidenceRefs).find((value) => kernelHash(value) === sourceId);
    if (!ref) return false;
    try { this.actualSource(ref); return true; } catch { return false; }
  }
  private matrixBaseRound(provenance: ManagedOpinionProvenance) {
    if (provenance.kind !== "matrix") agentFail("matrix_not_adopted");
    const { snapshot } = this.readSnapshot(provenance.draftCandidateId);
    if ((snapshot.roundCandidateId ?? provenance.draftCandidateId) !== provenance.roundCandidateId ||
      snapshot.round.roundId !== provenance.roundId) agentFail("matrix_not_adopted");
    return snapshot.round;
  }
  private assertMatrixScope(provenance: ManagedOpinionProvenance, current: OpinionRound, scopeInput: readonly string[]) {
    if (provenance.kind !== "matrix" || !scopeInput.length || new Set(scopeInput).size !== scopeInput.length ||
      scopeInput.some((id) => !provenance.itemIds.includes(id))) agentFail("matrix_not_adopted");
    const matrixRound = this.matrixBaseRound(provenance);
    const currentComments = new Map(current.comments.map((comment) => [comment.id, comment]));
    const matrixComments = new Map(matrixRound.comments.map((comment) => [comment.id, comment]));
    const matrixItems = new Map(matrixRound.items.map((item) => [item.id, item]));
    const currentItems = new Map(current.items.map((item) => [item.id, item]));
    for (const id of scopeInput) {
      const before = matrixItems.get(id), now = currentItems.get(id);
      if (!before || !now) agentFail("matrix_not_adopted");
      const basis = (item: OpinionItem) => ({ id: item.id, commentId: item.commentId, parentItemId: item.parentItemId,
        sourceSpan: item.sourceSpan, summary: item.summary, category: item.category, target: item.target, disposition: item.disposition });
      if (!sameRef(basis(before), basis(now))) agentFail("matrix_not_adopted");
      const oldComment = matrixComments.get(before.commentId), comment = currentComments.get(now.commentId);
      if (!oldComment || !comment || !sameRef({ id: oldComment.id, text: oldComment.text, author: oldComment.author, date: oldComment.date, start: oldComment.start, end: oldComment.end },
        { id: comment.id, text: comment.text, author: comment.author, date: comment.date, start: comment.start, end: comment.end })) agentFail("matrix_not_adopted");
      if (now.disposition.kind === "pending") agentFail("relation_mismatch");
    }
    return matrixRound;
  }
  private currentMappedComment(round: OpinionRound, item: OpinionItem) {
    const comments = round.comments as unknown as OpinionCommentRecord[];
    const byId = new Map<string, OpinionCommentRecord>(comments.map((comment) => [comment.id, comment] as const));
    let comment: OpinionCommentRecord | undefined = byId.get(item.commentId);
    if (!comment) return undefined;
    const sourceUpdates = round.sourceUpdates as unknown as OpinionSourceUpdateRecord[];
    for (const update of sourceUpdates) {
      const current: OpinionCommentRecord = requireValue(comment);
      if (update.artifactId !== current.sourceRef.artifactId || update.fromRevisionId !== current.sourceRef.revisionId) continue;
      const entry: OpinionSourceUpdateRecord["entries"][number] | undefined = update.entries.find((row) => row.oldCommentIds.includes(current.id));
      if (!entry) continue;
      if (entry.status !== "exact_preserved" || entry.oldCommentIds.length !== 1 || entry.newCommentIds.length !== 1) return undefined;
      const nextId: string | undefined = entry.newCommentIds[0];
      const next: OpinionCommentRecord | undefined = nextId === undefined ? undefined : byId.get(nextId);
      if (!next) return undefined;
      if (next.text !== current.text || next.sourceRef.artifactId !== update.artifactId || next.sourceRef.revisionId !== update.toRevisionId)
        return undefined;
      comment = next;
    }
    const current: OpinionCommentRecord = requireValue(comment);
    return current.sourceStatus === "current" ? current : undefined;
  }
  private latestDraftId(roundCandidateId: string) {
    const rows = this.db.all<{ candidate_id: string }>("SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND status<>'forgotten' ORDER BY rowid", this.projectId);
    const snapshots = rows.flatMap((row) => { try {
      const candidate = this.materials.candidate(row.candidate_id), snapshot = snapshotValue(JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")), this.projectId);
      const root = snapshot.roundCandidateId ?? candidate.id;
      return root === roundCandidateId ? [{ id: candidate.id, version: snapshot.round.version, createdAt: candidate.createdAt }] : [];
    } catch { return []; } });
    return snapshots.sort((a, b) => a.version - b.version || a.createdAt.localeCompare(b.createdAt)).at(-1)?.id ?? roundCandidateId;
  }
  private view(roundCandidateId: string, requestedDraftId?: string) {
    const candidateId = requestedDraftId ?? this.latestDraftId(roundCandidateId);
    const { candidate, snapshot } = this.readSnapshot(candidateId);
    const projected = this.projectRound(snapshot.round);
    const actualRoot = snapshot.roundCandidateId ?? candidate.id;
    if (actualRoot !== roundCandidateId) agentFail("relation_mismatch");
    const previewHash = kernelHash({ round: projected.round, invalidations: projected.invalidations, availableMatrices: projected.availableMatrices });
    return { candidateId: roundCandidateId, roundCandidateId, draftId: candidate.id, previewHash, ...projected };
  }

  async open(input: unknown) {
    const v = kernelRecord(input, ["requestId", "manuscript", "comments"]);
    agentId(v.requestId);
    const manuscript = kernelRecord(v.manuscript, ["artifactId", "revisionId"]);
    agentId(manuscript.artifactId); agentId(manuscript.revisionId);
    const source = this.materials.read(manuscript);
    if (source.newerRevisionId) agentFail("revision_baseline_changed");
    if (!Array.isArray(v.comments) || !v.comments.length || v.comments.length > 128) agentFail("invalid_record");
    const comments: OpinionComment[] = v.comments.map((raw) => {
      const row = kernelRecord(raw, ["sourceRef", "start", "end", "author", "date"]), ref = parseOpinionSourceRef(row.sourceRef), actual = this.actualSource(ref);
      agentInt(row.start); agentInt(row.end);
      if (row.end <= row.start || row.end > ref.locator.end - ref.locator.start) agentFail("revision_out_of_bounds");
      const text = actual.text.slice(row.start, row.end);
      if (text.length === 0 || text.length !== row.end - row.start) agentFail("invalid_record");
      if (row.author !== undefined && row.author !== null) kernelText(row.author, 512);
      if (row.date !== undefined && row.date !== null) kernelText(row.date, 256);
      return { id: opinionCommentId(ref, row.start, row.end, text), text, author: (row.author) ?? null,
        date: (row.date) ?? null, sourceRef: ref, start: row.start, end: row.end, sourceStatus: "current", supersededBy: null };
    });
    const prior = this.materials.byRequest(`opinions:${v.requestId}`);
    if (prior) return this.view(prior.id, prior.id);
    const round: OpinionRound = parseOpinionRound({ format: "sestina-opinion-round", schemaVersion: "1.0.0", projectId: this.projectId,
      roundId: `opn_round_${kernelHash({ projectId: this.projectId, requestId: v.requestId }).slice(0, 24)}`, version: 1, previousDraftId: null,
      manuscript: { artifactId: source.material.candidateId ? manuscript.artifactId : manuscript.artifactId, revisionId: manuscript.revisionId,
        originalDigest: source.material.original.digest, parsedDigest: source.material.parsed.digest }, comments, items: [],
      unprocessed: comments.map((comment) => ({ id: `opn_unprocessed_${kernelHash({ commentId: comment.id, text: comment.text }).slice(0, 20)}`,
        commentId: comment.id, start: 0, end: comment.text.length, text: comment.text, reason: "Not yet decomposed; model proposals do not establish that all requirements were found." })), responses: [] });
    // An open request is immutable and idempotent; subsequent snapshots retain this candidate as roundCandidateId.
    const candidate = this.materials.intake({ requestId: `opinions:${v.requestId}`, name: "意见轮次草稿.json", mode: "text",
      text: JSON.stringify({ format: "sestina-opinion-round-snapshot", schemaVersion: "1.0.0", projectId: this.projectId, roundCandidateId: null, round }),
      derivedFromCandidateIds: stableUnique([source.material.candidateId, ...comments.map((comment) => sourceCandidateId(this.materials, comment.sourceRef))], (id) => id) });
    const saved = await candidate;
    return this.view(saved.id, saved.id);
  }

  read(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId"]);
    agentId(v.candidateId);
    if (v.draftId !== undefined) agentId(v.draftId);
    const rootSnapshot = this.readSnapshot(v.candidateId);
    const root = rootSnapshot.snapshot.roundCandidateId ?? rootSnapshot.candidate.id;
    return this.view(root, v.draftId);
  }
  listRounds() {
    const rows = this.db.all<{ candidate_id: string; status: string }>("SELECT candidate_id,status FROM research_material_candidates WHERE project_id=? AND status<>'forgotten' ORDER BY rowid", this.projectId);
    const roots = new Set<string>();
    for (const row of rows) try { const loaded = this.readSnapshot(row.candidate_id); roots.add(loaded.snapshot.roundCandidateId ?? loaded.candidate.id); } catch { /* non-opinion candidate */ }
    return [...roots].map((root) => this.view(root));
  }
  private sourceRefreshState(input: unknown, withCommit: boolean) {
    const keys = ["candidateId", "draftId", "source", "comments", ...(withCommit ? ["requestId", "previewHash", "mappings"] : [])];
    const v = kernelRecord(input, keys);
    agentId(v.candidateId); agentId(v.draftId);
    const roundCandidateId = requiredId(v.candidateId), draftId = requiredId(v.draftId);
    if (draftId !== this.latestDraftId(roundCandidateId)) agentFail("stale_revision");
    const loaded = this.readSnapshot(draftId);
    if ((loaded.snapshot.roundCandidateId ?? loaded.candidate.id) !== roundCandidateId) agentFail("relation_mismatch");
    const source = kernelRecord(v.source, ["artifactId", "revisionId"]);
    agentId(source.artifactId); agentId(source.revisionId);
    const artifactId = requiredId(source.artifactId), revisionId = requiredId(source.revisionId);
    const sourceRead = this.materials.read({ artifactId, revisionId });
    if (sourceRead.newerRevisionId) agentFail("revision_baseline_changed");
    const artifact = this.materials.list().artifacts.find((row) => row.id === artifactId);
    const newRevision = artifact?.revisions.find((row) => row.id === revisionId);
    if (!artifact || artifact.tombstone || !newRevision) agentFail("source_missing");
    const round = loaded.snapshot.round;
    const priorUpdate = round.sourceUpdates.filter((entry) => entry.artifactId === artifactId).at(-1);
    const currentComments = round.comments.filter((comment) => comment.sourceStatus === "current" && comment.sourceRef.artifactId === artifactId);
    const oldRevisions = [...new Set(currentComments.map((comment) => comment.sourceRef.revisionId))];
    const fromRevisionId = priorUpdate?.toRevisionId ?? (oldRevisions.length === 1 ? oldRevisions[0] : null);
    if (!fromRevisionId || (oldRevisions.length && (oldRevisions.length !== 1 || oldRevisions[0] !== fromRevisionId))) agentFail("relation_mismatch");
    if (fromRevisionId === revisionId) agentFail("revision_baseline_changed");
    const revisionIds = new Set<string>();
    let cursor: (typeof newRevision) | undefined = newRevision;
    while (cursor !== undefined) {
      revisionIds.add(cursor.id);
      if (!cursor.parentRevisionId) break;
      const parentId: string = cursor.parentRevisionId;
      cursor = artifact.revisions.find((row) => row.id === parentId);
    }
    if (!revisionIds.has(fromRevisionId)) agentFail("relation_mismatch");
    const old = currentComments.filter((comment) => comment.sourceRef.revisionId === fromRevisionId);
    if (!Array.isArray(v.comments) || v.comments.length > 128) agentFail("invalid_record");
    const incoming = (v.comments as unknown[]).map((raw): OpinionComment => {
      const row = kernelRecord(raw, ["sourceRef", "start", "end", "author", "date"]);
      const ref = parseOpinionSourceRef(row.sourceRef);
      if (ref.artifactId !== artifactId || ref.revisionId !== revisionId) agentFail("relation_mismatch");
      const actual = this.actualSource(ref);
      agentInt(row.start); agentInt(row.end);
      if (row.end <= row.start || row.end > actual.text.length || !isExactUtf16Boundary(actual.text, row.start) ||
        !isExactUtf16Boundary(actual.text, row.end)) agentFail("revision_out_of_bounds");
      const text = actual.text.slice(row.start, row.end);
      if (!text) agentFail("invalid_record");
      const author = row.author ?? null, date = row.date ?? null;
      if (author !== null) kernelText(author, 512);
      if (date !== null) kernelText(date, 256);
      return { id: opinionCommentId(ref, row.start, row.end, text), text, author, date, sourceRef: ref,
        start: row.start, end: row.end, sourceStatus: "current", supersededBy: null };
    });
    if (new Set(incoming.map((comment) => comment.id)).size !== incoming.length) agentFail("invalid_record");
    const groups = this.sourceRefreshGroups(old, incoming);
    const exactMappings = groups.filter((group) => group.status === "exact_unique").map((group) => ({
      oldCommentId: requireValue(group.oldCommentIds[0]), newCommentId: requireValue(group.newCommentIds[0]),
    }));
    const previewHash = kernelHash({ roundCandidateId, draftId, source: { artifactId, revisionId }, comments: incoming, groups, exactMappings });
    return { v, roundCandidateId, draftId, loaded, round, artifactId, revisionId, fromRevisionId, old, incoming, groups, exactMappings, previewHash };
  }
  private sourceRefreshGroups(oldComments: readonly OpinionComment[], newComments: readonly OpinionComment[]): OpinionSourceRefreshGroup[] {
    const oldByText = new Map<string, OpinionComment[]>(), newByText = new Map<string, OpinionComment[]>();
    for (const comment of oldComments) oldByText.set(comment.text, [...(oldByText.get(comment.text) ?? []), comment]);
    for (const comment of newComments) newByText.set(comment.text, [...(newByText.get(comment.text) ?? []), comment]);
    const projections = (comments: readonly OpinionComment[]) => comments.map(({ id, text, author, date, sourceRef, start, end }) => ({ id, text, author, date, sourceRef, start, end }));
    const groups: OpinionSourceRefreshGroup[] = [];
    const allTexts = new Set([...oldByText.keys(), ...newByText.keys()]);
    for (const text of allTexts) {
      const old = oldByText.get(text) ?? [], next = newByText.get(text) ?? [];
      if (old.length === 1 && next.length === 1) groups.push({ status: "exact_unique", oldCommentIds: [requireValue(old[0]).id], newCommentIds: [requireValue(next[0]).id],
        oldComments: projections(old), newComments: projections(next) });
      else if (old.length && next.length) groups.push({ status: "ambiguous", oldCommentIds: old.map((comment) => comment.id), newCommentIds: next.map((comment) => comment.id),
        oldComments: projections(old), newComments: projections(next) });
      else if (old.length) groups.push({ status: "removed", oldCommentIds: old.map((comment) => comment.id), newCommentIds: [], oldComments: projections(old), newComments: [] });
      else groups.push({ status: "added", oldCommentIds: [], newCommentIds: next.map((comment) => comment.id), oldComments: [], newComments: projections(next) });
    }
    return groups;
  }
  previewSourceRefresh(input: unknown): OpinionSourceRefreshPreview {
    const state = this.sourceRefreshState(input, false);
    return { candidateId: state.roundCandidateId, roundCandidateId: state.roundCandidateId, draftId: state.draftId,
      previewHash: state.previewHash, source: { artifactId: state.artifactId, revisionId: state.revisionId }, groups: state.groups, exactMappings: state.exactMappings };
  }
  async refreshSource(input: unknown) {
    const inputValue = kernelRecord(input, ["candidateId", "draftId", "source", "comments", "requestId", "previewHash", "mappings"]);
    agentId(inputValue.candidateId); agentId(inputValue.draftId); agentId(inputValue.requestId); kernelText(inputValue.previewHash, 128);
    const mappings = (Array.isArray(inputValue.mappings) ? inputValue.mappings : agentFail("invalid_record")).map((raw): OpinionSourceRefreshMapping => {
      const row = kernelRecord(raw, ["oldCommentId", "newCommentId", "mode"]);
      kernelText(row.oldCommentId, 128); kernelText(row.newCommentId, 128);
      if (row.mode !== "preserve_exact" && row.mode !== "relate_changed") agentFail("invalid_record");
      return row as unknown as OpinionSourceRefreshMapping;
    });
    if (mappings.length > 128 || new Set(mappings.map((mapping) => mapping.oldCommentId)).size !== mappings.length ||
      new Set(mappings.map((mapping) => mapping.newCommentId)).size !== mappings.length) agentFail("invalid_record");
    const requestId = requiredId(inputValue.requestId);
    const requestKey = `opinions:source-refresh:${requestId}`;
    const updateId = `opn_source_update_${kernelHash({ requestId: inputValue.requestId, candidateId: inputValue.candidateId,
      draftId: inputValue.draftId, source: inputValue.source, comments: inputValue.comments, previewHash: inputValue.previewHash, mappings }).slice(0, 24)}`;
    const prior = this.materials.byRequest(requestKey);
    if (prior) {
      const snapshot = snapshotValue(JSON.parse(this.materials.blob(prior.material.parsed.digest, prior.material.parsed.bytes).toString("utf8")), this.projectId);
      if (snapshot.roundCandidateId !== inputValue.candidateId || !snapshot.round.sourceUpdates.some((update) => update.id === updateId)) agentFail("idempotency_conflict");
      return this.view(inputValue.candidateId);
    }
    const state = this.sourceRefreshState(inputValue, true), v = state.v;
    if (v.previewHash !== state.previewHash) agentFail("preview_changed");
    const oldById = new Map(state.old.map((comment) => [comment.id, comment])), newById = new Map(state.incoming.map((comment) => [comment.id, comment]));
    const exactPairs = new Set(state.exactMappings.map((pair) => `${pair.oldCommentId}\0${pair.newCommentId}`));
    for (const mapping of mappings) {
      const old = oldById.get(mapping.oldCommentId), next = newById.get(mapping.newCommentId);
      if (!old || !next) agentFail("relation_mismatch");
      const exact = exactPairs.has(`${mapping.oldCommentId}\0${mapping.newCommentId}`);
      if ((mapping.mode === "preserve_exact" && (!exact || old.text !== next.text)) ||
        (mapping.mode === "relate_changed" && old.text === next.text)) agentFail("relation_mismatch");
    }
    const entries: OpinionSourceUpdateRecord["entries"] = [];
    const consumedOld = new Set<string>(), consumedNew = new Set<string>();
    for (const mapping of mappings) {
      consumedOld.add(mapping.oldCommentId); consumedNew.add(mapping.newCommentId);
      entries.push({ id: `opn_source_entry_${kernelHash(mapping).slice(0, 20)}`,
        status: mapping.mode === "preserve_exact" ? "exact_preserved" : "changed_pending",
        oldCommentIds: [mapping.oldCommentId], newCommentIds: [mapping.newCommentId],
        reason: mapping.mode === "preserve_exact" ? "Author confirmed the unique literal match; prior item disposition is retained." : "Author linked changed source text; disposition must be confirmed again." });
    }
    for (const group of state.groups) {
      if (group.status === "exact_unique") {
        const oldId = requireValue(group.oldCommentIds[0]), newId = requireValue(group.newCommentIds[0]);
        if (!consumedOld.has(oldId) && !consumedNew.has(newId)) {
          consumedOld.add(oldId); consumedNew.add(newId);
          entries.push({ id: `opn_source_entry_${kernelHash({ oldId, newId }).slice(0, 20)}`, status: "exact_unconfirmed_pending",
            oldCommentIds: [oldId], newCommentIds: [newId], reason: "An exact unique match was available but the author did not confirm disposition carryover." });
        }
      } else if (group.status === "ambiguous") {
        const oldIds = group.oldCommentIds.filter((id) => !consumedOld.has(id)), newIds = group.newCommentIds.filter((id) => !consumedNew.has(id));
        if (oldIds.length && newIds.length) {
          oldIds.forEach((id) => consumedOld.add(id)); newIds.forEach((id) => consumedNew.add(id));
          entries.push({ id: `opn_source_entry_${kernelHash({ oldIds, newIds }).slice(0, 20)}`, status: "ambiguous_pending",
            oldCommentIds: oldIds, newCommentIds: newIds, reason: "Repeated literal text does not establish correspondence." });
        }
      }
    }
    const remainingOld = state.old.filter((comment) => !consumedOld.has(comment.id)), remainingNew = state.incoming.filter((comment) => !consumedNew.has(comment.id));
    for (const comment of remainingOld) entries.push({ id: `opn_source_entry_${kernelHash({ removed: comment.id }).slice(0, 20)}`, status: "removed_pending",
      oldCommentIds: [comment.id], newCommentIds: [], reason: "The prior comment is absent from the selected source version." });
    for (const comment of remainingNew) entries.push({ id: `opn_source_entry_${kernelHash({ added: comment.id }).slice(0, 20)}`, status: "added_pending",
      oldCommentIds: [], newCommentIds: [comment.id], reason: "New source text has no proven prior correspondence." });
    const pendingOld = new Set(entries.filter((entry) => entry.status !== "exact_preserved").flatMap((entry) => entry.oldCommentIds));
    const supersededBy = new Map<string, string>();
    for (const entry of entries) if (entry.newCommentIds.length === 1 && entry.oldCommentIds.length === 1)
      supersededBy.set(requireValue(entry.oldCommentIds[0]), requireValue(entry.newCommentIds[0]));
    const comments = state.round.comments.map((comment) => state.old.some((old) => old.id === comment.id)
      ? { ...comment, sourceStatus: "superseded" as const, supersededBy: supersededBy.get(comment.id) ?? null } : comment).concat(state.incoming);
    const items = state.round.items.map((item) => pendingOld.has(item.commentId)
      ? { ...item, disposition: { kind: "pending" as const, reason: "Opinion source version changed; reconfirm author disposition." } } : item);
    const newlyUnprocessed: OpinionUnprocessedRange[] = state.incoming.filter((comment) => !mappings.some((mapping) => mapping.mode === "preserve_exact" && mapping.newCommentId === comment.id))
      .map((comment) => ({ id: `opn_unprocessed_${kernelHash({ commentId: comment.id, reason: "source_refresh" }).slice(0, 20)}`,
        commentId: comment.id, start: 0, end: comment.text.length, text: comment.text, reason: "New, changed, ambiguous, or unconfirmed source text requires author review." }));
    const baseRound = parseOpinionRound({ ...state.round, version: state.round.version + 1, previousDraftId: state.draftId, comments,
      sourceUpdates: [...state.round.sourceUpdates, { id: updateId, artifactId: state.artifactId, fromRevisionId: state.fromRevisionId,
        toRevisionId: state.revisionId, previousDraftId: state.draftId, entries }], items, unprocessed: [...state.round.unprocessed, ...newlyUnprocessed] });
    let round = baseRound;
    const invalidations = getOpinionDraftInvalidations(state.round, round);
    if (invalidations.length) {
      const byId = new Map(invalidations.map((entry) => [entry.responseId, entry.reason]));
      round = parseOpinionRound({ ...round, responses: round.responses.map((response) => byId.has(response.id)
        ? { ...response, staleReasons: [...new Set([...response.staleReasons, requireValue(byId.get(response.id))])] } : response) });
    }
    const saved = await this.writeSnapshot(round, `source-refresh:${requestId}`, state.roundCandidateId, [state.draftId,
      ...state.incoming.map((comment) => sourceCandidateId(this.materials, comment.sourceRef))]);
    return this.view(state.roundCandidateId, saved.id);
  }
  async reanchorTarget(input: unknown): Promise<OpinionView> {
    const v = kernelRecord(input, ["candidateId", "draftId", "requestId", "itemId", "target", "reason"]);
    const candidateId = requiredId(v.candidateId), draftId = requiredId(v.draftId), requestId = requiredId(v.requestId), itemId = requiredId(v.itemId);
    const reason = requiredText(v.reason, 4096, true);
    const targetInput = kernelRecord(v.target, ["artifactId", "revisionId", "fragmentId", "start", "end", "quote"]);
    const artifactId = requiredId(targetInput.artifactId), revisionId = requiredId(targetInput.revisionId), fragmentId = requiredId(targetInput.fragmentId);
    const start = requiredInt(targetInput.start), end = requiredInt(targetInput.end), quote = requiredText(targetInput.quote, 8192, true);
    if (end <= start || quote.length !== end - start) agentFail("invalid_record");
    const target = { status: "confirmed" as const, artifactId, revisionId, fragmentId, start, end, quote };
    const reviewId = `opn_target_review_${kernelHash({ candidateId, draftId, requestId, itemId, target, reason }).slice(0, 24)}`;
    const requestKey = `opinions:target-reanchor:${requestId}`;
    const prior = this.materials.byRequest(requestKey);
    if (prior) {
      const snapshot = snapshotValue(JSON.parse(this.materials.blob(prior.material.parsed.digest, prior.material.parsed.bytes).toString("utf8")), this.projectId);
      if (snapshot.roundCandidateId !== candidateId || !snapshot.round.targetReviews.some((review) => review.id === reviewId)) agentFail("idempotency_conflict");
      return this.view(candidateId);
    }
    const roundCandidateId = candidateId;
    if (draftId !== this.latestDraftId(roundCandidateId)) agentFail("stale_revision");
    const base = this.readSnapshot(draftId);
    if ((base.snapshot.roundCandidateId ?? base.candidate.id) !== roundCandidateId) agentFail("relation_mismatch");
    const round = base.snapshot.round, item = round.items.find((row) => row.id === itemId);
    if (!item || target.artifactId !== round.manuscript.artifactId) agentFail("relation_mismatch");
    const artifact = this.materials.list().artifacts.find((row) => row.id === target.artifactId);
    const revision = artifact?.revisions.find((row) => row.id === target.revisionId);
    if (!artifact || artifact.tombstone || !revision || artifact.activeRevisionId !== target.revisionId) agentFail("revision_baseline_changed");
    let cursorId = revision.id, descendsFromBaseline = false;
    const visitedRevisions = new Set<string>();
    while (!visitedRevisions.has(cursorId)) {
      visitedRevisions.add(cursorId);
      const cursor = artifact.revisions.find((row) => row.id === cursorId);
      if (!cursor) break;
      if (cursor.id === round.manuscript.revisionId) { descendsFromBaseline = true; break; }
      if (!cursor.parentRevisionId) break;
      cursorId = cursor.parentRevisionId;
    }
    if (!descendsFromBaseline) agentFail("relation_mismatch");
    const source = this.materials.read({ artifactId: target.artifactId, revisionId: target.revisionId, fragmentId: target.fragmentId });
    if (!source.sourceRef || source.newerRevisionId || target.end > source.text.length || !isExactUtf16Boundary(source.text, target.start) ||
      !isExactUtf16Boundary(source.text, target.end) || source.text.slice(target.start, target.end) !== target.quote) agentFail("revision_original_mismatch");
    const isRevisionAncestor = (ancestorId: string, descendantId: string) => {
      let current = artifact.revisions.find((row) => row.id === descendantId);
      while (current) {
        if (current.id === ancestorId) return true;
        const parentId = current.parentRevisionId;
        current = parentId ? artifact.revisions.find((row) => row.id === parentId) : undefined;
      }
      return false;
    };
    const reviewedChangeIds = item.changes.flatMap((change) => {
      if (change.artifactId !== target.artifactId || !change.newRevisionId || !change.receiptId || !isRevisionAncestor(change.newRevisionId, target.revisionId)) return [];
      const { receipt, read } = this.matrixReceipt(change.artifactId, change.newRevisionId, change.receiptId);
      const adopted = artifact.revisions.find((row) => row.id === change.newRevisionId);
      if (receipt.effectKind !== "append_revision" || read.material.textRevision?.baseRevisionId !== change.baseRevisionId || adopted?.parentRevisionId !== change.baseRevisionId)
        agentFail("receipt_mismatch");
      return [change.id];
    });
    const targetReview: OpinionTargetReview = { id: reviewId, itemId: item.id, previousTarget: item.target, newTarget: target,
      reviewedChangeIds, reason };
    let next = parseOpinionRound({ ...round, version: round.version + 1, previousDraftId: draftId,
      items: round.items.map((row) => row.id === item.id ? { ...row, target } : row), targetReviews: [...round.targetReviews, targetReview] });
    const invalidations = getOpinionDraftInvalidations(round, next);
    if (invalidations.length) {
      const byId = new Map(invalidations.map((entry) => [entry.responseId, entry.reason]));
      next = parseOpinionRound({ ...next, responses: next.responses.map((response) => byId.has(response.id)
         ? { ...response, staleReasons: [...new Set([...response.staleReasons, requireValue(byId.get(response.id))])] } : response) });
    }
    const saved = await this.writeSnapshot(next, `target-reanchor:${requestId}`, roundCandidateId, [draftId, source.material.candidateId]);
    return this.view(roundCandidateId, saved.id);
  }
  saveDraft(input: unknown, actorId: string) {
    const v = kernelRecord(input, ["candidateId", "expectedDraftId", "requestId", "items", "unprocessed", "responses"]);
    for (const key of ["candidateId", "requestId"]) agentId(v[key]); agentId(actorId);
    const candidateId = requiredId(v.candidateId), root = this.readSnapshot(candidateId), roundCandidateId = root.snapshot.roundCandidateId ?? root.candidate.id;
    const expected = typeof v.expectedDraftId === "string" ? requiredId(v.expectedDraftId) : roundCandidateId, base = this.readSnapshot(expected);
    if ((base.snapshot.roundCandidateId ?? base.candidate.id) !== roundCandidateId) agentFail("relation_mismatch");
    if (!Array.isArray(v.items) || !Array.isArray(v.unprocessed) || !Array.isArray(v.responses)) agentFail("invalid_record");
    const items = v.items as OpinionItem[], unprocessed = v.unprocessed as OpinionUnprocessedRange[];
    const oldResponses = new Map(base.snapshot.round.responses.map((response) => [response.id, response]));
    const oldItems = new Map(base.snapshot.round.items.map((item) => [item.id, item]));
    const responses = (v.responses as OpinionResponse[]).map((response) => {
      const old = oldResponses.get(response.id), changed = old && old.text !== response.text;
      // A renderer may round-trip the binding list when editing a response.
      // Accept only the exact server-persisted identities, then discard those
      // bindings if their anchored text changed. Client-created bindings never
      // become completion evidence through this editable-draft path.
       if (response.claimBindings.length && (!old || !sameRef(old.claimBindings, response.claimBindings))) agentFail("result_unproven");
       const unverifiedClaims = [...new Set([...(old?.unverifiedClaims ?? []), ...response.unverifiedClaims, ...(changed ? ["Author-edited text requires claim calibration; completion statements must be checked again."] : [])])];
      return { ...response,
      // Client-authored "verified" is never accepted as proof. Free edits remain calibration work.
      status: "needs_calibration" as const,
       staleReasons: [...new Set([...(old?.staleReasons ?? []), ...response.staleReasons])],
      claimBindings: changed ? [] : old?.claimBindings ?? [], unverifiedClaims,
    };
    });
    let round = parseOpinionRound({ ...base.snapshot.round, version: base.snapshot.round.version + 1, previousDraftId: expected, items, unprocessed, responses });
    const affected = getOpinionDraftInvalidations(base.snapshot.round, round);
    if (affected.length) {
      const byId = new Map(affected.map((entry) => [entry.responseId, entry.reason]));
      round = parseOpinionRound({ ...round, responses: round.responses.map((response) => byId.has(response.id)
         ? { ...response, staleReasons: [...new Set([...response.staleReasons, requireValue(byId.get(response.id))])] }
        : response) });
    }
    for (const item of round.items) {
      const prior = oldItems.get(item.id);
      if ((!prior && item.changes.length) || (prior && !sameRef(prior.changes, item.changes))) agentFail("opinion_binding_changed");
      const targetInput = item.target;
      if (targetInput.status === "confirmed") {
        const isBaseline = sameRef(targetInput, { status: "confirmed", artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId,
          fragmentId: targetInput.fragmentId, start: targetInput.start, end: targetInput.end, quote: targetInput.quote });
        const isServerReviewed = base.snapshot.round.targetReviews.some((review) => review.itemId === item.id && sameRef(review.newTarget, targetInput));
        if (targetInput.artifactId !== round.manuscript.artifactId || (!isBaseline && !isServerReviewed)) agentFail("opinion_binding_changed");
        const manuscript = this.materials.read({ artifactId: targetInput.artifactId, revisionId: targetInput.revisionId, fragmentId: targetInput.fragmentId });
        const target = manuscript.fragments.find((fragment) => fragment.id === targetInput.fragmentId);
        if (!target || targetInput.end > target.locator.end - target.locator.start || !isExactUtf16Boundary(manuscript.text, targetInput.start) ||
          !isExactUtf16Boundary(manuscript.text, targetInput.end) || manuscript.text.slice(targetInput.start, targetInput.end) !== targetInput.quote) agentFail("revision_original_mismatch");
      }
      item.evidenceRefs.forEach((ref) => this.actualSource(ref));
      item.resultRefs.forEach((ref) => resolveResultsSource(this.runs, parseResultsSourceRef(ref)));
    }
    const requestId = requiredId(v.requestId), requestKey = `opinions:draft:${requestId}`, prior = this.materials.byRequest(requestKey);
    if (prior) {
      const saved = snapshotValue(JSON.parse(this.materials.blob(prior.material.parsed.digest, prior.material.parsed.bytes).toString("utf8")), this.projectId);
      if (saved.roundCandidateId !== roundCandidateId || !sameRef(saved.round, round)) agentFail("idempotency_conflict");
      return this.view(roundCandidateId, prior.id);
    }
    if (expected !== this.latestDraftId(roundCandidateId)) agentFail("stale_revision");
    const parentIds = stableUnique([roundCandidateId, expected], (id) => id);
    return this.writeSnapshot(round, `draft:${requestId}`, roundCandidateId, parentIds).then((candidate) => this.view(roundCandidateId, candidate.id));
  }
  preview(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId"]); agentId(v.candidateId); if (v.draftId !== undefined) agentId(v.draftId);
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId });
    return { ...view, matrixMarkdown: renderOpinionMatrix(view.round), repliesMarkdown: renderOpinionReplies(view.round), diff: { before: "", after: renderOpinionMatrix(view.round) } };
  }

  private revisionBase(candidateId: string, opinionDraftId: string, itemIds: string[]) {
    const view = this.read({ candidateId, draftId: opinionDraftId });
    if (!itemIds.length || new Set(itemIds).size !== itemIds.length) agentFail("invalid_record");
    const source = exactUtf8Material(this.materials, view.round.manuscript.artifactId, view.round.manuscript.revisionId);
    const groups = new Map<string, OpinionRevisionEdit & { byteStart: number; byteEnd: number }>();
    for (const itemId of itemIds) {
      const item = view.round.items.find((row) => row.id === itemId) ?? agentFail("relation_mismatch");
      const target = item.target;
      if (target.status !== "confirmed" || target.artifactId !== view.round.manuscript.artifactId || target.revisionId !== view.round.manuscript.revisionId)
        agentFail("revision_location_ambiguous");
      const fragment = source.fragments.find((row) => row.id === target.fragmentId) ?? agentFail("revision_location_ambiguous");
      const start = fragment.locator.start + target.start + source.bom, end = fragment.locator.start + target.end + source.bom;
      if (!isExactUtf16Boundary(source.originalText, start) || !isExactUtf16Boundary(source.originalText, end) || source.originalText.slice(start, end) !== target.quote)
        agentFail("revision_original_mismatch");
      const key = `${start}:${end}:${target.quote}`;
      const old = groups.get(key);
      if (old) old.itemIds.push(itemId);
      else groups.set(key, { id: `opn_edit_${kernelHash({ start, end, quote: target.quote }).slice(0, 24)}`, itemIds: [itemId], start, end,
        byteStart: Buffer.byteLength(source.originalText.slice(0, start)), byteEnd: Buffer.byteLength(source.originalText.slice(0, end)),
        original: target.quote, replacement: target.quote, selected: false, reason: "" });
    }
    const edits = [...groups.values()];
    if (!edits.length) agentFail("revision_suggestions_missing");
    return { view, source, value: { format: "sestina-opinion-revision-draft" as const, schemaVersion: "1.0.0" as const,
      projectId: this.projectId, candidateId: view.roundCandidateId, roundCandidateId: view.roundCandidateId, draftId: view.draftId,
      artifactId: view.round.manuscript.artifactId, revisionId: view.round.manuscript.revisionId,
      originalDigest: source.material.original.digest, parsedDigest: source.material.parsed.digest, itemIds, edits } as OpinionRevisionDraft };
  }
  private readRevisionValue(revisionDraftId: string, base: OpinionRevisionDraft) {
    const candidate = this.materials.candidate(revisionDraftId), raw = JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")) as unknown;
    const record = kernelRecord(raw, ["format", "schemaVersion", "projectId", "candidateId", "roundCandidateId", "draftId", "artifactId", "revisionId", "originalDigest", "parsedDigest", "itemIds", "edits"]);
    if (requiredText(record.format, 64) !== "sestina-opinion-revision-draft" || requiredText(record.schemaVersion, 16) !== "1.0.0" || record.projectId !== this.projectId ||
      record.candidateId !== base.candidateId || record.roundCandidateId !== base.roundCandidateId || record.draftId !== base.draftId || record.artifactId !== base.artifactId || record.revisionId !== base.revisionId ||
      record.originalDigest !== base.originalDigest || record.parsedDigest !== base.parsedDigest || !sameRef(record.itemIds, base.itemIds) || !Array.isArray(record.edits) || record.edits.length !== base.edits.length)
      agentFail("revision_binding_mismatch");
    return record as unknown as OpinionRevisionDraft;
  }
  private adoptedRevisionAfterRefs(input: { artifactId: string; baseRevisionId: string; newRevisionId: string; receiptId: string; opinionDraftId: string; roundCandidateId: string; itemIds: string[]; editIds: string[] }) {
    const { read: adopted } = this.matrixReceipt(input.artifactId, input.newRevisionId, input.receiptId), textRevision = adopted.material.textRevision, provenance = adopted.material.opinions;
    if (textRevision?.artifactId !== input.artifactId || textRevision.baseRevisionId !== input.baseRevisionId ||
      provenance?.kind !== "revision" || provenance.roundCandidateId !== input.roundCandidateId || provenance.draftCandidateId !== input.opinionDraftId ||
      !sameRef(provenance.itemIds, input.itemIds)) agentFail("opinion_binding_changed");
    const base = this.revisionBase(input.roundCandidateId, input.opinionDraftId, input.itemIds).value;
    if (base.artifactId !== input.artifactId || base.revisionId !== input.baseRevisionId) agentFail("opinion_binding_changed");
    const revisionDraft = this.readRevisionValue(textRevision.draftCandidateId, base);
    const selected = revisionDraft.edits.filter((edit) => edit.selected && input.editIds.includes(edit.id)).sort((a, b) => a.start - b.start);
    if (!selected.length || selected.length !== input.editIds.length || selected.some((edit) => edit.itemIds.every((id) => !input.itemIds.includes(id)))) agentFail("opinion_binding_changed");
    const before = exactUtf8Material(this.materials, input.artifactId, input.baseRevisionId), applied = applyExactUtf8Patches(before.originalText, before.bytes, selected), after = exactUtf8Material(this.materials, input.artifactId, input.newRevisionId);
    if (after.originalText !== applied.after) agentFail("receipt_mismatch");
    let delta = 0;
    const afterRefs: MaterialSourceRef[] = [];
    for (const edit of selected) {
      const start = edit.start - before.bom + delta, end = start + edit.replacement.length;
      if (start < 0 || end > after.text.length || after.text.slice(start, end) !== edit.replacement) agentFail("receipt_mismatch");
      const containing = after.fragments.filter((fragment) => fragment.locator.start <= start && end <= fragment.locator.end &&
        (end > start || start < fragment.locator.end || (start === after.text.length && start === fragment.locator.end)));
      if (containing.length !== 1) return [];
      const source = this.materials.read({ artifactId: input.artifactId, revisionId: input.newRevisionId, fragmentId: requireValue(containing[0]).id }).sourceRef;
      if (!source) agentFail("source_missing");
      afterRefs.push(parseMaterialSourceRef(source));
      delta += edit.replacement.length - (edit.end - edit.start);
    }
    return stableUnique(afterRefs, (ref) => kernelHash(ref));
  }
  private previewRevisionValue(draft: OpinionRevisionDraft, revisionDraftId: string | null) {
    const source = exactUtf8Material(this.materials, draft.artifactId, draft.revisionId);
    const selected = draft.edits.filter((edit) => edit.selected).sort((a, b) => a.start - b.start);
    const applied = applyExactUtf8Patches(source.originalText, source.bytes, selected);
    assertExpressionOnly(source.originalText, applied.after);
    const previewHash = kernelHash({ draftDigest: kernelBytesHash(JSON.stringify(draft)), outputDigest: applied.outputDigest });
    return { ...draft, draftId: revisionDraftId, previewHash, before: source.originalText, after: applied.after,
      conflict: source.newerRevisionId !== null, currentRevisionId: source.newerRevisionId ?? draft.revisionId, selectedCount: selected.length };
  }
  readRevision(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "opinionDraftId", "revisionDraftId", "itemIds"]);
    for (const key of ["candidateId", "opinionDraftId"]) agentId(v[key]);
    if (v.revisionDraftId !== undefined && v.revisionDraftId !== null) agentId(v.revisionDraftId);
    if (!Array.isArray(v.itemIds) || !v.itemIds.length || v.itemIds.length > 128) agentFail("invalid_record");
    const candidateId = requiredId(v.candidateId), opinionDraftId = requiredId(v.opinionDraftId);
    const revisionDraftId = v.revisionDraftId === undefined || v.revisionDraftId === null ? null : requiredId(v.revisionDraftId);
    const base = this.revisionBase(candidateId, opinionDraftId, v.itemIds as string[]).value;
    const draft = revisionDraftId ? this.readRevisionValue(revisionDraftId, base) : base;
    return this.previewRevisionValue(draft, revisionDraftId);
  }
  async saveRevision(input: unknown, actorId: string) {
    const v = kernelRecord(input, ["candidateId", "opinionDraftId", "expectedRevisionDraftId", "requestId", "itemIds", "edits"]);
    for (const key of ["candidateId", "opinionDraftId", "requestId"]) agentId(v[key]); agentId(actorId);
    if (!Array.isArray(v.itemIds) || !Array.isArray(v.edits)) agentFail("invalid_record");
    const candidateId = requiredId(v.candidateId), opinionDraftId = requiredId(v.opinionDraftId), requestId = requiredId(v.requestId);
    const expectedRevisionDraftId = typeof v.expectedRevisionDraftId === "string" ? requiredId(v.expectedRevisionDraftId) : null;
    const base = this.revisionBase(candidateId, opinionDraftId, v.itemIds as string[]).value;
    const sourceCandidate = expectedRevisionDraftId ? this.readRevisionValue(expectedRevisionDraftId, base) : base;
    if (v.edits.length !== sourceCandidate.edits.length) agentFail("invalid_record");
    const edits = sourceCandidate.edits.map((origin) => {
      const raw = (v.edits as unknown[]).find((value) => (value as { id?: unknown }).id === origin.id);
      const edit = kernelRecord(raw, ["id", "itemIds", "start", "end", "original", "replacement", "selected", "reason", "byteStart", "byteEnd"]);
      if (edit.id !== origin.id || !sameRef(edit.itemIds, origin.itemIds) || edit.start !== origin.start || edit.end !== origin.end || edit.original !== origin.original ||
        typeof edit.selected !== "boolean" || typeof edit.replacement !== "string" || edit.replacement.length > 16384 || !edit.replacement.isWellFormed()) agentFail("revision_binding_mismatch");
      kernelText(edit.reason, 4096, true);
      return { ...origin, selected: edit.selected, replacement: edit.replacement, reason: edit.reason };
    });
    const draft: OpinionRevisionDraft = { ...sourceCandidate, edits };
    this.previewRevisionValue(draft, null);
    const parents = stableUnique([base.roundCandidateId, base.draftId, sourceCandidateId(this.materials, this.manuscriptSource(this.readSnapshot(base.draftId).snapshot.round.manuscript))], (id) => id);
    const candidate = await this.materials.intake({ requestId: `opinion-revision-draft:${requestId}`, name: "意见修订草稿.json", mode: "text",
      text: JSON.stringify(draft), derivedFromCandidateIds: parents });
    return this.previewRevisionValue(draft, candidate.id);
  }
  prepareRevision(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "opinionDraftId", "revisionDraftId", "itemIds", "reason"]);
    for (const key of ["candidateId", "opinionDraftId", "revisionDraftId"]) agentId(v[key]); kernelText(v.reason, 4096);
    const preview = this.readRevision({ candidateId: v.candidateId, opinionDraftId: v.opinionDraftId, revisionDraftId: v.revisionDraftId, itemIds: v.itemIds });
    if (preview.conflict) agentFail("revision_baseline_changed");
    if (!preview.selectedCount) agentFail("selection_empty");
    const snapshot = this.readSnapshot(String(v.opinionDraftId)).snapshot;
    const opinions: ManagedOpinionProvenance = { kind: "revision", roundCandidateId: this.readSnapshot(String(v.candidateId)).snapshot.roundCandidateId ?? String(v.candidateId),
      draftCandidateId: String(v.opinionDraftId), roundId: snapshot.round.roundId, itemIds: v.itemIds as string[],
      sourceRefs: snapshot.round.items.filter((item) => (v.itemIds as string[]).includes(item.id)).flatMap((item) => item.evidenceRefs), resultRefs: [], contentDigest: kernelBytesHash(preview.after),
      target: { artifactId: preview.artifactId, revisionId: preview.revisionId } };
    const parents = stableUnique([String(v.revisionDraftId), String(v.opinionDraftId), opinions.roundCandidateId], (id) => id);
    return this.materials.intake({ requestId: `opinion-revision:${kernelHash({ revisionDraftId: v.revisionDraftId, previewHash: preview.previewHash, reason: v.reason })}`,
      name: this.materials.read({ artifactId: preview.artifactId, revisionId: preview.revisionId }).material.name, mode: "text", text: preview.after, derivedFromCandidateIds: parents }, undefined,
      { artifactId: preview.artifactId, baseRevisionId: preview.revisionId, draftCandidateId: String(v.revisionDraftId), previewHash: preview.previewHash }, undefined, undefined, opinions);
  }

  async recordRevisionAdoption(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "itemIds", "artifactId", "baseRevisionId", "newRevisionId", "receiptId", "editIds"]);
    for (const key of ["candidateId", "artifactId", "baseRevisionId", "newRevisionId", "receiptId"]) agentId(v[key]);
    if (!Array.isArray(v.itemIds) || !v.itemIds.length || !Array.isArray(v.editIds)) agentFail("invalid_record");
    const requestId = `adopted-revision:${kernelHash({ receiptId: v.receiptId, itemIds: v.itemIds })}`;
    const prior = this.materials.byRequest(`opinions:${requestId}`);
    if (prior) return this.view(this.readSnapshot(String(v.candidateId)).snapshot.roundCandidateId ?? String(v.candidateId));
    const { receipt, read } = this.matrixReceipt(String(v.artifactId), String(v.newRevisionId), String(v.receiptId));
    const artifact = this.materials.list().artifacts.find((row) => row.id === v.artifactId), revision = artifact?.revisions.find((row) => row.id === v.newRevisionId);
    if (!receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === v.newRevisionId) ||
      read.material.textRevision?.baseRevisionId !== v.baseRevisionId || revision?.parentRevisionId !== v.baseRevisionId) agentFail("receipt_mismatch");
    const base = this.readSnapshot(String(v.candidateId)), roundCandidateId = base.snapshot.roundCandidateId ?? base.candidate.id;
    const latestDraftId = this.latestDraftId(roundCandidateId), latest = this.readSnapshot(latestDraftId);
    const initialRound = base.snapshot.round, round = latest.snapshot.round;
    const itemIds = v.itemIds as string[], editIds = v.editIds as string[];
    if (itemIds.some((id) => !initialRound.items.some((item) => item.id === id) || !round.items.some((item) => item.id === id))) agentFail("relation_mismatch");
    const initialItems = new Map(initialRound.items.map((item) => [item.id, item])), currentItems = new Map(round.items.map((item) => [item.id, item]));
    const initialComments = new Map(initialRound.comments.map((comment) => [comment.id, comment])), currentComments = new Map(round.comments.map((comment) => [comment.id, comment]));
    const decisionBasis = (item: OpinionItem) => ({ id: item.id, commentId: item.commentId, parentItemId: item.parentItemId, sourceSpan: item.sourceSpan,
      summary: item.summary, category: item.category, target: item.target, disposition: item.disposition });
    if (itemIds.some((id) => {
      const before = requireValue(initialItems.get(id)), current = requireValue(currentItems.get(id));
      return !sameRef(decisionBasis(before), decisionBasis(current)) ||
        !sameRef(initialComments.get(before.commentId), currentComments.get(current.commentId));
    })) agentFail("stale_revision");
    const afterRefs = this.adoptedRevisionAfterRefs({ artifactId: String(v.artifactId), baseRevisionId: String(v.baseRevisionId), newRevisionId: String(v.newRevisionId), receiptId: String(v.receiptId),
      opinionDraftId: base.candidate.id, roundCandidateId, itemIds, editIds });
    const binding: OpinionRevisionBinding = { id: `opn_change_${kernelHash({ receiptId: v.receiptId, itemIds: v.itemIds }).slice(0, 24)}`,
      itemIds, artifactId: v.artifactId as string, baseRevisionId: v.baseRevisionId as string, newRevisionId: v.newRevisionId as string,
      receiptId: v.receiptId as string, editIds, afterRefs };
    const updated = parseOpinionRound({ ...round, version: round.version + 1, previousDraftId: latest.candidate.id, items: round.items.map((item) =>
      binding.itemIds.includes(item.id) ? { ...item, workStatus: "candidate_ready", changes: [...item.changes.filter((change) => change.id !== binding.id), binding] } : item) });
    const candidate = await this.writeSnapshot(updated, requestId, roundCandidateId, [latest.candidate.id]);
    return this.view(roundCandidateId, candidate.id);
  }
  async recordAdoptedRevisionFromReceipt(input: { artifactId: string; revisionId: string; receiptId: string }) {
    const { receipt, read } = this.matrixReceipt(input.artifactId, input.revisionId, input.receiptId);
    const provenance = read.material.opinions, textRevision = read.material.textRevision;
    if (receipt.effectKind !== "append_revision" || provenance?.kind !== "revision" || !textRevision) return null;
    if (textRevision.artifactId !== input.artifactId || textRevision.baseRevisionId !== provenance.target?.revisionId) agentFail("opinion_binding_changed");
    const candidate = this.materials.candidate(textRevision.draftCandidateId);
    const draft = kernelRecord(JSON.parse(this.materials.blob(candidate.material.parsed.digest, candidate.material.parsed.bytes).toString("utf8")),
      ["format", "schemaVersion", "projectId", "candidateId", "roundCandidateId", "draftId", "artifactId", "revisionId", "originalDigest", "parsedDigest", "itemIds", "edits"]);
    if (draft.format !== "sestina-opinion-revision-draft" || draft.schemaVersion !== "1.0.0" || draft.projectId !== this.projectId ||
      draft.roundCandidateId !== provenance.roundCandidateId || draft.draftId !== provenance.draftCandidateId || draft.artifactId !== input.artifactId ||
      draft.revisionId !== textRevision.baseRevisionId || !Array.isArray(draft.edits)) agentFail("opinion_binding_changed");
    const editIds = (draft.edits as unknown[]).flatMap((raw) => {
      const edit = kernelRecord(raw, ["id", "itemIds", "start", "end", "original", "replacement", "selected", "reason", "byteStart", "byteEnd"]);
      return edit.selected === true && Array.isArray(edit.itemIds) && edit.itemIds.some((id) => provenance.itemIds.includes(String(id))) ? [String(edit.id)] : [];
    });
    if (!editIds.length) agentFail("opinion_binding_changed");
    return this.recordRevisionAdoption({ candidateId: provenance.draftCandidateId, itemIds: provenance.itemIds, artifactId: input.artifactId,
      baseRevisionId: textRevision.baseRevisionId, newRevisionId: input.revisionId, receiptId: input.receiptId, editIds });
  }
  listAdoptableRevisions(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "itemIds"]);
    agentId(v.candidateId); agentId(v.draftId);
    if (!Array.isArray(v.itemIds) || v.itemIds.length > 128) agentFail("invalid_record");
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), items = view.round.items.filter((item) => (v.itemIds as string[]).includes(item.id));
    if (!(v.itemIds as string[]).length) return [];
    if (items.length !== v.itemIds.length) agentFail("relation_mismatch");
    const receipts = this.db.all<{ receipt_id: string; data: string }>("SELECT receipt_id,data FROM research_transition_receipts WHERE project_id=?", this.projectId);
    return this.materials.list().artifacts.flatMap((artifact) => artifact.revisions.flatMap((revision) => {
      const material = revision.managedMaterial;
      if (!material || (!material.results && !material.literature)) return [];
      const receiptRow = receipts.find((row) => {
        try {
          const receipt = parseKernelReceipt(JSON.parse(row.data));
          return receipt.effectKind === "append_revision" && receipt.resultingObjects.some((object) => object.kind === "artifact" && object.id === artifact.id) &&
            receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === revision.id);
        } catch { return false; }
      });
      if (!receiptRow || !revision.parentRevisionId) return [];
      try {
        const checked = this.matrixReceipt(artifact.id, revision.id, receiptRow.receipt_id), fragments = checked.read.fragments.slice(0, 256).flatMap((fragment) => {
          const source = this.materials.read({ artifactId: artifact.id, revisionId: revision.id, fragmentId: fragment.id });
          if (!source.sourceRef) return [];
          return [{ sourceRef: parseMaterialSourceRef(source.sourceRef), excerpt: source.text.slice(0, 1200), truncated: source.text.length > 1200 }];
        });
        return [{ artifactId: artifact.id, revisionId: revision.id, baseRevisionId: revision.parentRevisionId, receiptId: checked.receipt.id,
          kind: material.results ? "results" as const : requireValue(material.literature).kind, active: artifact.activeRevisionId === revision.id,
          fragments, afterRefs: fragments.map((fragment) => fragment.sourceRef) }];
      } catch { return []; }
    }));
  }
  async linkAdoptedRevision(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "itemIds", "artifactId", "revisionId", "receiptId", "afterRefs"]);
    for (const key of ["candidateId", "artifactId", "revisionId", "receiptId"]) agentId(v[key]);
    if (!Array.isArray(v.itemIds) || !v.itemIds.length) agentFail("invalid_record");
    const adopted = this.matrixReceipt(String(v.artifactId), String(v.revisionId), String(v.receiptId)), material = adopted.read.material;
    if ((!material.results && !material.literature) || adopted.receipt.effectKind !== "append_revision") agentFail("relation_mismatch");
    const artifact = this.materials.list().artifacts.find((row) => row.id === v.artifactId), revision = artifact?.revisions.find((row) => row.id === v.revisionId);
    const baseRevisionId = revision?.parentRevisionId ?? material.results?.target?.revisionId ?? material.literature?.target?.revisionId;
    if (!baseRevisionId || revision?.parentRevisionId !== baseRevisionId) agentFail("relation_mismatch");
    const candidateId = requiredId(v.candidateId), root = this.readSnapshot(candidateId), roundCandidateId = root.snapshot.roundCandidateId ?? root.candidate.id;
    const draftId = v.draftId === undefined ? undefined : requiredId(v.draftId);
    const base = draftId === undefined ? root : this.readSnapshot(draftId);
    if ((base.snapshot.roundCandidateId ?? base.candidate.id) !== roundCandidateId || this.latestDraftId(roundCandidateId) !== base.candidate.id) agentFail("stale_revision");
    const round = base.snapshot.round;
    const itemIds = v.itemIds as string[];
    if (itemIds.some((id) => !round.items.some((item) => item.id === id))) agentFail("relation_mismatch");
    if (!Array.isArray(v.afterRefs) || !v.afterRefs.length || v.afterRefs.length > 128) agentFail("invalid_record");
    const afterRefs = (v.afterRefs as unknown[]).map((raw) => {
      const ref = this.actualSource(raw).sourceRef;
      if (!ref || ref.artifactId !== v.artifactId || ref.revisionId !== v.revisionId) agentFail("relation_mismatch");
      return parseMaterialSourceRef(ref);
    });
    const binding: OpinionRevisionBinding = { id: `opn_change_${kernelHash({ receiptId: v.receiptId, itemIds: v.itemIds }).slice(0, 24)}`,
      itemIds, artifactId: v.artifactId as string, baseRevisionId, newRevisionId: v.revisionId as string,
      receiptId: v.receiptId as string, editIds: [], afterRefs: stableUnique(afterRefs, (ref) => kernelHash(ref)) };
    const resultRefs = material.results?.sourceRefs ?? [];
    const updated = parseOpinionRound({ ...round, version: round.version + 1, previousDraftId: String(v.candidateId), items: round.items.map((item) =>
      binding.itemIds.includes(item.id) ? { ...item, changes: [...item.changes, binding], resultRefs: stableUnique([...item.resultRefs, ...resultRefs], resultsSourceId) } : item) });
    const requestId = `linked-revision:${kernelHash({ receiptId: v.receiptId, itemIds })}`;
    const prior = this.materials.byRequest(`opinions:${requestId}`);
    if (prior) return this.view(roundCandidateId, prior.id);
    const candidate = await this.writeSnapshot(updated, requestId, roundCandidateId, [base.candidate.id]);
    return this.view(candidate.id);
  }

  decomposeInput(input: unknown) {
    const v = kernelRecord(input, ["roundCandidateId", "draftCandidateId", "commentIds"]); agentId(v.roundCandidateId); agentId(v.draftCandidateId);
    if (!Array.isArray(v.commentIds) || !v.commentIds.length || v.commentIds.length > 128) agentFail("invalid_record");
    const draft = this.readSnapshot(v.draftCandidateId), actualRoot = draft.snapshot.roundCandidateId ?? draft.candidate.id;
    if (actualRoot !== v.roundCandidateId || this.latestDraftId(v.roundCandidateId) !== v.draftCandidateId) agentFail("stale_revision");
    const round = draft.snapshot.round;
    const comments = round.comments.filter((comment) => (v.commentIds as unknown[]).includes(comment.id));
    if (comments.length !== v.commentIds.length) agentFail("relation_mismatch");
    const m = this.materials.read({ artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId });
    if (m.newerRevisionId) agentFail("revision_baseline_changed");
    const refs = stableUnique([...comments.map((comment) => comment.sourceRef), ...m.fragments.map((fragment) => this.materials.read({ artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId, fragmentId: fragment.id }).sourceRef)], (ref) => kernelHash(ref));
    const workflow: WorkflowInput = { schemaVersion: "1.0.0", kind: "opinion_decompose", revision: 1,
      config: { roundCandidateId: v.roundCandidateId, draftCandidateId: v.draftCandidateId, commentIds: comments.map((comment) => comment.id),
        manuscript: { artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId, digest: round.manuscript.parsedDigest },
        comments: comments.map((comment) => ({ id: comment.id, text: comment.text, sourceKey: sourceKey(comment.sourceRef), start: comment.start, end: comment.end })), confirmed: true } };
    return { workflow, materials: refs, sources: refs, outboundContext: { purpose: "opinion_decompose", commentIds: comments.map((comment) => comment.id), manuscript: { artifactId: round.manuscript.artifactId, revisionId: round.manuscript.revisionId } } };
  }
  replyInput(input: unknown) {
    const v = kernelRecord(input, ["candidateId", "draftId", "matrix", "scope", "evidenceRefs", "selectedResults", "confirmed"]);
    agentId(v.candidateId); agentId(v.draftId); if (v.confirmed !== true) agentFail("outbound_permission_denied");
    if (!Array.isArray(v.scope) || !v.scope.length || !Array.isArray(v.evidenceRefs) || !Array.isArray(v.selectedResults)) agentFail("invalid_record");
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), matrix = kernelRecord(v.matrix, ["artifactId", "revisionId", "receiptId"]);
    const adopted = this.matrixReceipt(String(matrix.artifactId), String(matrix.revisionId), String(matrix.receiptId));
    const provenance = adopted.read.material.opinions;
    if (provenance?.kind !== "matrix" || provenance.roundCandidateId !== view.roundCandidateId) agentFail("matrix_not_adopted");
    this.assertMatrixScope(provenance, view.round, v.scope as string[]);
    const staleItemIds = new Set(getOpinionInvalidations(view.round, this.materials).flatMap((entry) => entry.itemIds));
    if ((v.scope as string[]).some((id) => staleItemIds.has(id))) agentFail("revision_baseline_changed");
    const evidenceRefs = (v.evidenceRefs as unknown[]).map((ref) => { this.actualSource(ref); return parseMaterialSourceRef(ref); });
    const selectedResults = (v.selectedResults as ResultsSelectedSource[]).map((selected) => {
      const actual = resolveResultsSource(this.runs, selected.ref);
      if (selected.sourceId !== resultsSourceId(actual.ref) || selected.projectionDigest !== kernelHash(actual) || !sameRef(selected.projection, actual)) agentFail("result_unproven");
      return { ...selected, projection: actual, projectionDigest: kernelHash(actual) };
    });
    const items = view.round.items.filter((item) => (v.scope as string[]).includes(item.id));
    if (selectedResults.some((selected) => !items.some((item) => item.resultRefs.some((ref) => resultsSourceId(ref) === selected.sourceId)))) agentFail("result_unproven");
    const commentMap = new Map(items.map((item) => {
      const comment = this.currentMappedComment(view.round, item);
      if (!comment) agentFail("source_changed");
      this.actualSource(comment.sourceRef);
      return [item.commentId, comment] as const;
    }));
    const targetRefs = items.flatMap((item) => item.target.status === "confirmed"
      ? [this.materials.read({ artifactId: item.target.artifactId, revisionId: item.target.revisionId, fragmentId: item.target.fragmentId }).sourceRef].filter((ref): ref is MaterialSourceRef => Boolean(ref))
      : []);
    const adoptedAfterRefs = items.flatMap((item) => item.changes.flatMap((change) => {
      if (!change.newRevisionId || !change.receiptId) return [];
      this.matrixReceipt(change.artifactId, change.newRevisionId, change.receiptId);
      for (const ref of change.afterRefs) {
        if (ref.artifactId !== change.artifactId || ref.revisionId !== change.newRevisionId) agentFail("relation_mismatch");
        this.actualSource(ref);
      }
      return change.afterRefs;
    }));
    const materialRefs = stableUnique([...items.flatMap((item) => [commentMap.get(item.commentId)?.sourceRef, ...item.evidenceRefs].filter((ref): ref is MaterialSourceRef => Boolean(ref))), ...evidenceRefs, ...targetRefs, ...adoptedAfterRefs], (ref) => kernelHash(ref));
    const workflow: WorkflowInput = { schemaVersion: "1.0.0", kind: "opinion_reply", revision: 1,
      config: { roundCandidateId: view.roundCandidateId, draftCandidateId: v.draftId, matrix: { artifactId: matrix.artifactId, revisionId: matrix.revisionId, receiptId: matrix.receiptId },
        scope: v.scope, authorReasons: items.map((item) => ({ itemId: item.id, disposition: item.disposition.kind, reason: item.disposition.reason })),
        evidenceRefs, materialRefs, items: items.map((item) => ({ id: item.id, commentId: item.commentId, comment: commentMap.get(item.commentId),
          summary: item.summary, category: item.category, sourceSpan: item.sourceSpan, target: item.target, disposition: item.disposition,
        workStatus: item.workStatus, taskLinks: item.taskLinks, changes: item.changes, evidenceRefs: [...item.evidenceRefs, ...evidenceRefs], resultRefs: item.resultRefs })), selectedResults, confirmed: true } };
    return { workflow, materials: materialRefs, sources: selectedResults.map((source) => source.projection), outboundContext: { purpose: "opinion_reply", scope: v.scope, matrix: { artifactId: matrix.artifactId, revisionId: matrix.revisionId, receiptId: matrix.receiptId } } };
  }

  async prepareMatrix(input: unknown): Promise<MaterialCandidate> {
    const v = kernelRecord(input, ["candidateId", "draftId", "reason"]); agentId(v.candidateId); agentId(v.draftId); kernelText(v.reason, 4096);
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), selected = view.round.items.filter((item) => item.disposition.kind !== "pending");
    if (!selected.length) agentFail("selection_empty");
    const sourceRefs = stableUnique([...view.round.comments.map((comment) => comment.sourceRef), ...selected.flatMap((item) => item.evidenceRefs)], (ref) => kernelHash(ref));
    const resultRefs = stableUnique(selected.flatMap((item) => item.resultRefs), (ref) => resultsSourceId(ref));
    const markdown = renderOpinionMatrix(view.round);
    const opinions: ManagedOpinionProvenance = { kind: "matrix", roundCandidateId: view.roundCandidateId, draftCandidateId: view.draftId, roundId: view.round.roundId,
      itemIds: selected.map((item) => item.id), sourceRefs, resultRefs, contentDigest: kernelBytesHash(markdown) };
    const parentIds = stableUnique([view.roundCandidateId, view.draftId, ...sourceRefs.map((ref) => sourceCandidateId(this.materials, ref))], (id) => id);
    return this.materials.intake({ requestId: `opinion-matrix:${kernelHash({ draftId: view.draftId, itemIds: opinions.itemIds, reason: v.reason })}`,
      name: "意见处置矩阵.md", mode: "text", text: markdown, derivedFromCandidateIds: parentIds }, undefined, undefined, undefined, undefined, opinions);
  }

  async prepareReplies(input: unknown): Promise<MaterialCandidate> {
    const v = kernelRecord(input, ["candidateId", "draftId", "matrix", "scope", "reason"]);
    agentId(v.candidateId); agentId(v.draftId); kernelText(v.reason, 4096);
    if (!Array.isArray(v.scope) || !v.scope.length || v.scope.length > 128) agentFail("invalid_record");
    const view = this.read({ candidateId: v.candidateId, draftId: v.draftId }), matrix = kernelRecord(v.matrix, ["artifactId", "revisionId", "receiptId"]);
    const adopted = this.matrixReceipt(String(matrix.artifactId), String(matrix.revisionId), String(matrix.receiptId)), matrixProvenance = adopted.read.material.opinions;
    if (matrixProvenance?.kind !== "matrix" || matrixProvenance.roundCandidateId !== view.roundCandidateId) agentFail("matrix_not_adopted");
    this.assertMatrixScope(matrixProvenance, view.round, v.scope as string[]);
    const items = view.round.items.filter((item) => (v.scope as string[]).includes(item.id));
    if (items.length !== v.scope.length || items.some((item) => item.disposition.kind === "pending")) agentFail("relation_mismatch");
    const intersectingResponses = view.round.responses.filter((response) => response.selected && response.itemIds.some((id) => (v.scope as string[]).includes(id)));
    if (intersectingResponses.some((response) => response.itemIds.some((id) => !(v.scope as string[]).includes(id)))) agentFail("opinion_response_scope");
    const responses = intersectingResponses;
    const staleItemIds = new Set(view.invalidations.flatMap((entry) => entry.itemIds));
    if (responses.some((response) => response.staleReasons.length || response.itemIds.some((id) => staleItemIds.has(id)))) agentFail("revision_baseline_changed");
    const covered = new Set(responses.flatMap((response) => response.itemIds.filter((id) => (v.scope as string[]).includes(id))));
    if (responses.length === 0 || (v.scope as string[]).some((id) => !covered.has(id)) || responses.some((response) => !response.text.trim())) agentFail("opinion_response_incomplete");
    const round = parseOpinionRound({ ...view.round, responses });
    const markdown = renderOpinionReplies(round), commentMap = new Map(round.comments.map((comment) => [comment.id, comment]));
    const mappedCommentRefs = items.flatMap((item) => {
      const current = this.currentMappedComment(round, item);
      if (!current) agentFail("source_changed");
      this.actualSource(current.sourceRef);
      return [commentMap.get(item.commentId)?.sourceRef, current.sourceRef].filter((ref): ref is MaterialSourceRef => Boolean(ref));
    });
    const sourceRefs = stableUnique([...mappedCommentRefs, ...items.flatMap((item) => item.evidenceRefs),
      ...items.flatMap((item) => item.target.status === "confirmed" ? [this.materials.read({ artifactId: item.target.artifactId, revisionId: item.target.revisionId, fragmentId: item.target.fragmentId }).sourceRef].filter((ref): ref is MaterialSourceRef => Boolean(ref)) : []),
      ...items.flatMap((item) => item.changes.flatMap((change) => change.afterRefs))], (ref) => kernelHash(ref));
    const resultRefs = stableUnique(items.flatMap((item) => item.resultRefs), resultsSourceId);
    const revisionBindings = stableUnique(items.flatMap((item) => item.changes).filter((change) => change.newRevisionId !== null && change.receiptId !== null).map((change) => {
      const newRevisionId = requireValue(change.newRevisionId), receiptId = requireValue(change.receiptId);
      this.matrixReceipt(change.artifactId, newRevisionId, receiptId);
      change.afterRefs.forEach((ref) => this.actualSource(ref));
      return { id: change.id, itemIds: change.itemIds, artifactId: change.artifactId, baseRevisionId: change.baseRevisionId,
        newRevisionId, receiptId, editIds: change.editIds, afterRefs: change.afterRefs };
    }), (binding) => binding.id);
    const opinions: ManagedOpinionProvenance = { kind: "replies", roundCandidateId: view.roundCandidateId, draftCandidateId: view.draftId,
      roundId: view.round.roundId, itemIds: v.scope as string[], sourceRefs, resultRefs, contentDigest: kernelBytesHash(markdown),
      matrix: { artifactId: matrix.artifactId as string, revisionId: matrix.revisionId as string, receiptId: matrix.receiptId as string }, revisionBindings };
    const parents = stableUnique([view.roundCandidateId, view.draftId, adopted.read.material.candidateId, ...sourceRefs.map((ref) => sourceCandidateId(this.materials, ref))], (id) => id);
    return this.materials.intake({ requestId: `opinion-replies:${kernelHash({ draftId: view.draftId, matrix: opinions.matrix, scope: opinions.itemIds, markdown, reason: v.reason })}`,
      name: "逐条回复.md", mode: "text", text: markdown, derivedFromCandidateIds: parents }, undefined, undefined, undefined, undefined, opinions);
  }

  async applyReplyCandidate(input: unknown): Promise<OpinionView> {
    const v = kernelRecord(input, ["candidateId", "draftId", "runId", "agentCandidateId"]);
    for (const key of ["candidateId", "draftId", "runId", "agentCandidateId"]) agentId(v[key]);
    const roundCandidateId = String(v.candidateId), draftId = String(v.draftId), runId = String(v.runId), agentCandidateId = String(v.agentCandidateId);
    const requestId = `reply-candidate:${kernelHash({ roundCandidateId, runId, agentCandidateId })}`;
    const prior = this.materials.byRequest(`opinions:${requestId}`);
    const view = this.read(prior ? { candidateId: roundCandidateId } : { candidateId: roundCandidateId, draftId });
    if (!prior && view.draftId !== this.latestDraftId(roundCandidateId)) agentFail("stale_revision");
    const run = this.runs.read(runId), workflow = run.scope.workflow;
    if (run.status !== "completed" || run.forgotten || workflow?.kind !== "opinion_reply") agentFail("relation_mismatch");
    const config = kernelRecord(workflow.config, ["roundCandidateId", "draftCandidateId", "matrix", "scope", "authorReasons", "evidenceRefs", "materialRefs", "items", "selectedResults", "confirmed"]);
    const scope = config.scope;
    if (config.confirmed !== true || config.roundCandidateId !== roundCandidateId || typeof config.draftCandidateId !== "string" ||
      !Array.isArray(scope) || !scope.length || !sameRef(scope, [...new Set(scope as string[])]) || !Array.isArray(config.items) || !Array.isArray(config.evidenceRefs) || !Array.isArray(config.selectedResults))
      agentFail("opinion_binding_changed");
    // The workflow was authorized against an earlier server snapshot. Allow
    // reply-only drafts created afterward, but require the configured snapshot
    // to be an authenticated ancestor in this same round's immutable chain.
    const configuredDraftId = config.draftCandidateId;
    const configured = this.readSnapshot(configuredDraftId);
    if ((configured.snapshot.roundCandidateId ?? configured.candidate.id) !== roundCandidateId) agentFail("opinion_binding_changed");
    let ancestorId = view.draftId;
    const visitedDrafts = new Set<string>(), ancestorIds = new Set<string>([view.draftId]);
    while (ancestorId !== configuredDraftId) {
      if (visitedDrafts.has(ancestorId)) agentFail("opinion_binding_changed");
      visitedDrafts.add(ancestorId);
      const ancestor = this.readSnapshot(ancestorId);
      if ((ancestor.snapshot.roundCandidateId ?? ancestor.candidate.id) !== roundCandidateId || !ancestor.snapshot.round.previousDraftId)
        agentFail("opinion_binding_changed");
      ancestorId = ancestor.snapshot.round.previousDraftId;
      ancestorIds.add(ancestorId);
    }
    if (!ancestorIds.has(draftId)) agentFail("opinion_binding_changed");
    const scopeIds = scope as string[];
    const matrix = kernelRecord(config.matrix, ["artifactId", "revisionId", "receiptId"]);
    const matrixAdoption = this.matrixReceipt(String(matrix.artifactId), String(matrix.revisionId), String(matrix.receiptId));
    const matrixProvenance = matrixAdoption.read.material.opinions;
    if (matrixProvenance?.kind !== "matrix" || matrixProvenance.roundCandidateId !== roundCandidateId) agentFail("matrix_not_adopted");
    this.assertMatrixScope(matrixProvenance, view.round, scopeIds);
    const selectedItems = view.round.items.filter((item) => scopeIds.includes(item.id));
    if (selectedItems.length !== scopeIds.length) agentFail("relation_mismatch");
    const currentComments = new Map(selectedItems.map((item) => {
      const comment = this.currentMappedComment(view.round, item);
      if (!comment) agentFail("source_changed");
      this.actualSource(comment.sourceRef);
      return [item.commentId, comment] as const;
    }));
    const serverItemShape = (item: OpinionItem) => ({
      id: item.id, commentId: item.commentId, summary: item.summary, category: item.category, sourceSpan: item.sourceSpan,
      target: item.target, disposition: item.disposition, workStatus: item.workStatus, taskLinks: item.taskLinks,
      changes: item.changes, evidenceRefs: [...item.evidenceRefs, ...(config.evidenceRefs as MaterialSourceRef[])], resultRefs: item.resultRefs,
    });
    const configItems = (config.items as unknown[]).map((raw) => kernelRecord(raw, ["id", "commentId", "comment", "summary", "category", "sourceSpan", "target", "disposition", "workStatus", "taskLinks", "changes", "evidenceRefs", "resultRefs"]));
    const expectedConfigItems = selectedItems.map((item) => ({ ...serverItemShape(item), comment: currentComments.get(item.commentId) }));
    if (!sameRef(configItems, expectedConfigItems)) agentFail("opinion_binding_changed");
    for (const raw of configItems) {
      const item = requireValue(selectedItems.find((candidate) => candidate.id === raw.id));
      const comment = requireValue(currentComments.get(item.commentId));
      if (!sameRef(raw.comment, comment)) agentFail("opinion_binding_changed");
    }
    // Reapplying a candidate after reply-only edits returns the latest tip and
    // never replaces author text. The item/config comparison above still
    // rejects changed disposition, target, evidence, results or task links.
    if (prior) {
      const priorSnapshot = this.readSnapshot(prior.id);
      if ((priorSnapshot.snapshot.roundCandidateId ?? priorSnapshot.candidate.id) !== roundCandidateId)
        agentFail("opinion_binding_changed");
      return this.view(roundCandidateId);
    }
    const records = this.runs.details(runId).records;
    const candidate = records.find((record) => record.kind === "candidate" && record.id === agentCandidateId && record.payload.status === "indexed");
    if (!candidate) agentFail("source_missing");
    const stored = kernelRecord(JSON.parse(this.runs.candidateText(runId, agentCandidateId)), ["revision", "responses"]);
    if (stored.revision !== 1 || !Array.isArray(stored.responses)) agentFail("invalid_record");
    const responsesRaw = stored.responses.map((raw) => {
      const response = kernelRecord(raw, ["id", "itemIds", "text", "claimBindings", "unverifiedClaims", "status"]);
      if (response.status !== "needs_calibration") agentFail("result_unproven");
      return { id: response.id, itemIds: response.itemIds, text: response.text, claimBindings: response.claimBindings, unverifiedClaims: response.unverifiedClaims };
    });
    const output = parseOpinionReplyOutput({ revision: 1, responses: responsesRaw });
    const covered = new Set<string>();
    for (const response of output.responses) {
      if (response.itemIds.some((id) => !scopeIds.includes(id)) || response.itemIds.some((id) => covered.has(id))) agentFail("opinion_response_scope");
      response.itemIds.forEach((id) => covered.add(id));
      const linkedItems = selectedItems.filter((item) => response.itemIds.includes(item.id));
      for (const binding of response.claimBindings) {
        if (response.text.slice(binding.start, binding.end) !== binding.text) agentFail("result_unproven");
        const valid = binding.kind === "evidence" ? linkedItems.some((item) => item.evidenceRefs.some((ref) => kernelHash(ref) === binding.referenceId)) &&
          (config.evidenceRefs as MaterialSourceRef[]).some((ref) => kernelHash(ref) === binding.referenceId) &&
          linkedItems.some((item) => item.evidenceRefs.some((ref) => kernelHash(ref) === binding.referenceId && Boolean(this.actualSource(ref))))
          : binding.kind === "result" ? linkedItems.some((item) => item.resultRefs.some((ref) => resultsSourceId(ref) === binding.referenceId)) &&
          (config.selectedResults as ResultsSelectedSource[]).some((selected) => resultsSourceId(selected.ref) === binding.referenceId && Boolean(resolveResultsSource(this.runs, selected.ref)))
          : linkedItems.some((item) => item.changes.some((change) => change.id === binding.referenceId && change.newRevisionId && change.receiptId &&
          change.itemIds.some((id) => response.itemIds.includes(id)) && change.afterRefs.length > 0 && change.afterRefs.every((ref) => Boolean(this.actualSource(ref))))) &&
          (configItems as { changes?: OpinionRevisionBinding[] }[]).some((item) => item.changes?.some((change) => change.id === binding.referenceId && change.newRevisionId && change.receiptId &&
            Boolean(this.matrixReceipt(change.artifactId, change.newRevisionId, change.receiptId))));
        if (!valid) agentFail("result_unproven");
      }
    }
    if (scopeIds.some((id) => !covered.has(id))) agentFail("opinion_response_incomplete");
    // Candidate normalization already added unbound completion claims as unverified; retain that exact status.
    const responses: OpinionResponse[] = output.responses.map((response) => ({
      ...response, id: `opn_response_${kernelHash({ runId, agentCandidateId, id: response.id }).slice(0, 24)}`,
      selected: true, status: "needs_calibration", staleReasons: [], claimBindings: response.claimBindings,
    }));
    const round = parseOpinionRound({ ...view.round, version: view.round.version + 1, previousDraftId: draftId,
      responses: [...view.round.responses.map((response) => response.itemIds.some((id) => scopeIds.includes(id)) ? { ...response, selected: false } : response), ...responses] });
    const saved = await this.writeSnapshot(round, requestId, roundCandidateId, [draftId, matrixAdoption.read.material.candidateId]);
    return this.view(roundCandidateId, saved.id);
  }

  receiptForAdoptedRevision(input: { artifactId: string; revisionId: string; receiptId: string }) {
    return this.matrixReceipt(input.artifactId, input.revisionId, input.receiptId);
  }
  validateMaterial(material: MaterialCandidate["material"]) {
    const p = material.opinions;
    if (!p) return;
    const { candidate, snapshot } = this.readSnapshot(p.draftCandidateId);
    if (p.roundCandidateId !== (snapshot.roundCandidateId ?? candidate.id) || p.roundId !== snapshot.round.roundId || material.original.digest !== p.contentDigest) agentFail("opinion_binding_changed");
    if (p.itemIds.some((id) => !snapshot.round.items.some((item) => item.id === id))) agentFail("opinion_binding_changed");
    if (p.kind === "replies") {
      const matrix = p.matrix ?? agentFail("matrix_not_adopted"); this.matrixReceipt(matrix.artifactId, matrix.revisionId, matrix.receiptId);
      for (const binding of p.revisionBindings ?? []) {
        this.matrixReceipt(binding.artifactId, binding.newRevisionId, binding.receiptId);
        for (const ref of binding.afterRefs) this.actualSource(ref);
      }
    } else if (p.kind === "revision") {
      const textRevision = material.textRevision;
      const target = requireValue(p.target);
      if (textRevision?.artifactId !== target.artifactId || textRevision.baseRevisionId !== target.revisionId) agentFail("opinion_binding_changed");
    }
    for (const ref of p.sourceRefs) this.actualSource(ref);
    for (const ref of p.resultRefs) resolveResultsSource(this.runs, ref);
  }
  validatePreparedMaterial(material: MaterialCandidate["material"]) {
    this.validateMaterial(material);
    const p = material.opinions;
    if (!p) return;
    const latest = this.read({ candidateId: p.roundCandidateId });
    if (p.kind === "revision") {
      const target = requireValue(p.target);
      const source = this.materials.read({ artifactId: target.artifactId, revisionId: target.revisionId });
      if (source.newerRevisionId) agentFail("revision_baseline_changed");
      return;
    }
    const sourceRound = this.readSnapshot(p.draftCandidateId).snapshot.round;
    const selected = p.itemIds;
    if (p.kind === "matrix") this.assertMatrixScope(p, latest.round, selected);
    else {
      const matrix = requireValue(p.matrix);
      const adoptedMatrix = this.matrixReceipt(matrix.artifactId, matrix.revisionId, matrix.receiptId).read.material.opinions;
      if (adoptedMatrix?.kind !== "matrix") agentFail("matrix_not_adopted");
      this.assertMatrixScope(adoptedMatrix, latest.round, selected);
    }
    if (p.kind === "matrix") return;
    const before = new Map(sourceRound.items.filter((item) => selected.includes(item.id)).map((item) => [item.id, item]));
    const current = new Map(latest.round.items.filter((item) => selected.includes(item.id)).map((item) => [item.id, item]));
    const comparableItems = selected.map((id) => [requireValue(before.get(id)), requireValue(current.get(id))] as const);
    if (comparableItems.some(([previous, next]) => !sameRef(
      { changes: previous.changes, evidenceRefs: previous.evidenceRefs, resultRefs: previous.resultRefs, workStatus: previous.workStatus },
      { changes: next.changes, evidenceRefs: next.evidenceRefs, resultRefs: next.resultRefs, workStatus: next.workStatus },
    ))) agentFail("opinion_binding_changed");
    const beforeResponses = sourceRound.responses.filter((response) => response.selected && response.itemIds.every((id) => selected.includes(id)) && response.itemIds.some((id) => selected.includes(id)));
    const currentResponses = latest.round.responses.filter((response) => response.selected && response.itemIds.every((id) => selected.includes(id)) && response.itemIds.some((id) => selected.includes(id)));
    const responseKey = (response: OpinionResponse) => ({ id: response.id, itemIds: response.itemIds, text: response.text, claimBindings: response.claimBindings, unverifiedClaims: response.unverifiedClaims });
    if (!sameRef(beforeResponses.map(responseKey), currentResponses.map(responseKey))) agentFail("opinion_binding_changed");
    if (getOpinionInvalidations(latest.round, this.materials).some((entry) => entry.itemIds.some((id) => selected.includes(id)))) agentFail("opinion_binding_changed");
  }
}

/** Server-only reply result normalization hook; runtime supplies already verified source-read proofs. */
export function normalizeOpinionWorkflowResult(
  runs: KernelRuns,
  fence: AgentFence,
  workflowKind: "opinion_decompose" | "opinion_reply",
  text: string,
  approvedSourceRefs: readonly MaterialSourceRef[],
  resultReadProof: OpinionResultsReadProof = [],
): string {
  const run = runs.assertFence(fence), workflow = run.scope.workflow;
  if (workflow?.kind !== workflowKind) agentFail("relation_mismatch");
  const parsed = JSON.parse(text) as unknown;
  if (workflowKind === "opinion_decompose") {
    const output = (awaitlessParseDecomposition(parsed));
    const c = kernelRecord(workflow.config, ["roundCandidateId", "draftCandidateId", "commentIds", "manuscript", "comments", "confirmed"]);
    agentId(c.roundCandidateId); agentId(c.draftCandidateId);
    const comments = c.comments as { id: string; text: string; sourceKey: string; start: number; end: number }[], commentIds = c.commentIds as string[];
    const commentMap = new Map(comments.map((comment) => [comment.id, comment]));
    for (const item of output.items) {
      const comment = commentMap.get(item.commentId); if (!comment || !commentIds.includes(item.commentId) || item.end > comment.text.length || comment.text.slice(item.start, item.end) !== item.quote) agentFail("source_quote_mismatch");
      const source = approvedSourceRefs.find((ref) => sourceKey(ref) === comment.sourceKey); if (!source) agentFail("permission_denied");
      const validTarget = approvedSourceRefs.some((ref) => sourceKey(ref) === item.target.sourceKey);
      if (!validTarget) agentFail("permission_denied");
    }
    for (const range of output.unprocessed) {
      const comment = commentMap.get(range.commentId); if (!comment || range.end > comment.text.length || comment.text.slice(range.start, range.end) !== range.quote) agentFail("source_quote_mismatch");
    }
    return JSON.stringify({ revision: 1, items: output.items.map((item) => ({ ...item, target: { ...item.target, status: "needs_confirmation" } })), unprocessed: output.unprocessed });
  }
  const output = awaitlessParseReply(parsed);
  const config = kernelRecord(workflow.config, ["roundCandidateId", "draftCandidateId", "matrix", "scope", "authorReasons", "evidenceRefs", "materialRefs", "items", "selectedResults", "confirmed"]);
  if (!Array.isArray(config.evidenceRefs) || !Array.isArray(config.selectedResults) || !Array.isArray(config.items)) agentFail("invalid_record");
  const evidenceAllowed = new Set((config.evidenceRefs as MaterialSourceRef[]).map((ref) => kernelHash(ref)));
  const evidenceRead = new Set(approvedSourceRefs.map((ref) => kernelHash(ref)));
  const knownSources = new Set([...evidenceAllowed].filter((id) => evidenceRead.has(id)));
  const resultAllowed = new Set((config.selectedResults as ResultsSelectedSource[]).map((ref) => resultsSourceId(ref.ref)));
  const knownResults = new Set(resultReadProof.map((ref) => resultsSourceId(ref.ref)).filter((id) => resultAllowed.has(id)));
  const scope = config.scope as string[];
  const items = config.items as { id: string; changes?: OpinionRevisionBinding[]; evidenceRefs?: MaterialSourceRef[]; resultRefs?: ResultsSourceRef[] }[];
  for (const response of output.responses) {
    if (response.itemIds.some((id) => !scope.includes(id))) agentFail("relation_mismatch");
    for (const binding of response.claimBindings) {
      if (response.text.slice(binding.start, binding.end) !== binding.text) agentFail("result_unproven");
      const linkedItems = items.filter((item) => response.itemIds.includes(item.id));
      const valid = binding.kind === "evidence" ? knownSources.has(binding.referenceId) && linkedItems.some((item) => item.evidenceRefs?.some((ref) => kernelHash(ref) === binding.referenceId))
        : binding.kind === "result" ? knownResults.has(binding.referenceId) && linkedItems.some((item) => item.resultRefs?.some((ref) => resultsSourceId(ref) === binding.referenceId))
        : linkedItems.some((item) => item.changes?.some((change) => change.id === binding.referenceId && change.newRevisionId && change.receiptId &&
          change.itemIds.some((id) => response.itemIds.includes(id)) && approvedSourceRefs.some((ref) => change.afterRefs.some((after) => kernelHash(after) === kernelHash(ref)))));
      if (!valid) agentFail("result_unproven");
    }
  }
  const actionClaim = /\b(?:adopted|revised|updated|added|included|conducted|performed|reran|reanalyzed|completed|calculated|changed|incorporated|demonstrated|found|increased|decreased|improved|worsened|showed|reported)\b|已(?:经)?(?:采纳|修订|修改|更新|补充|新增|完成|进行|重做|分析|计算|加入|纳入|发现|报告|提高|降低|增加|减少)/iu;
  const unboundActionClaims = (response: OpinionReplyOutput["responses"][number]) => {
    const ranges: { start: number; end: number; text: string }[] = [];
    const pattern = /[^.!?。！？]+[.!?。！？]?/gu;
    for (const match of response.text.matchAll(pattern)) {
      const raw = match[0], trimStart = raw.search(/\S/u), trimmed = raw.trim();
      if (!trimmed || !actionClaim.test(trimmed)) continue;
      const start = match.index + trimStart, end = start + trimmed.length;
      if (!response.claimBindings.some((binding) => binding.start <= start && binding.end >= end)) ranges.push({ start, end, text: trimmed });
    }
    return ranges.map((range) => `Unverified completion statement: ${range.text}`);
  };
  return JSON.stringify({ revision: 1, responses: output.responses.map((response) => ({ ...response,
    unverifiedClaims: [...new Set([...response.unverifiedClaims, ...unboundActionClaims(response)])], status: "needs_calibration" })) });
}
function awaitlessParseDecomposition(input: unknown): OpinionDecompositionOutput {
  // Imported lazily at the module boundary would obscure the parser contract; keep it explicit.
  return parseOpinionDecompositionOutput(input);
}
function awaitlessParseReply(input: unknown): OpinionReplyOutput { return parseOpinionReplyOutput(input); }
