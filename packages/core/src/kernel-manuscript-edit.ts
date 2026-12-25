import {
  agentFail, agentId, kernelHash, kernelId, kernelRecord, kernelSha, parseManuscriptEdits,
  type ManuscriptBlock, type ManuscriptDocument, type ManuscriptEditInput, type ManuscriptEditRecord, type ManuscriptEditReview,
} from "@sestina/research";
import { withReadSnapshot, type StorageDatabase } from "@sestina/storage";
import { KernelManuscripts, type ManuscriptReadResult } from "./kernel-manuscripts.js";
import { withMaterialVerificationScope } from "./kernel-materials.js";
import {
  editReplySource, editVersion, projectEditBlocks, type EditReplySource, type ManuscriptEditBlock,
  type ManuscriptEditEvidence, type ManuscriptEditReply, type ManuscriptEditVersion,
} from "./kernel-manuscript-edit-evidence.js";
import { reviewedManuscriptSentences } from "./kernel-manuscript-results-review.js";
import { paperEvidence } from "./kernel-paper-evidence.js";
import { correctionFigure } from "./kernel-paper-revision.js";
import { manuscriptEditSourceDigest, sameManuscriptFields, type CollationChoice } from "./manuscript-collation.js";
import { manuscriptTextChanges, type ManuscriptTextChange } from "./manuscript-collation-diff.js";

export type { ManuscriptEditBlock, ManuscriptEditEvidence, ManuscriptEditReply, ManuscriptEditVersion } from "./kernel-manuscript-edit-evidence.js";

export interface ManuscriptEditHistory {
  version: ManuscriptEditVersion;
  baseDraftId: string;
  blockId: string;
  sectionId: string;
  sectionTitle: string;
  before: string;
  after: string;
  reason: string;
  reply: ManuscriptEditReply | null;
  replySentenceIds: string[];
  reviews: ManuscriptEditReview[];
  evidence: ManuscriptEditEvidence[];
  collation?: NonNullable<ManuscriptEditRecord["collation"]>;
}

export interface ManuscriptEditWorkspace {
  manuscriptId: string;
  baseDraftId: string;
  title: string;
  current: ManuscriptEditVersion | null;
  retainedDraft?: ManuscriptEditVersion;
  versions: ManuscriptEditVersion[];
  pendingReview: ManuscriptReadResult["pendingReview"];
  reply: ManuscriptEditReply | null;
  blocks: ManuscriptEditBlock[];
  history: ManuscriptEditHistory[];
}

export interface ManuscriptEditPreview {
  previewHash: string;
  ready: boolean;
  edits: {
    blockId: string;
    before: string;
    after: string;
    changes: ManuscriptTextChange[];
    sentences: ReturnType<typeof reviewedManuscriptSentences>;
  }[];
}

export interface VerifiedCollation {
  historyId: string;
  baseRevisionId: string;
  targetRevisionId: string;
  returnIds: string[];
  choices: CollationChoice[];
  candidateId: string;
  edits: { blockId: string; text: string }[];
}

interface EditRequest {
  manuscriptId: string;
  baseDraftId: string;
  replyRevisionId?: string;
  itemId?: string;
  edits: ManuscriptEditInput[];
}
type EditChain = ReturnType<KernelManuscripts["editChain"]>;
type EditEntry = EditChain[number];

function locator(service: KernelManuscripts, raw: Record<string, unknown>) {
  let source: EditReplySource | undefined;
  if (raw.replyRevisionId !== undefined || raw.itemId !== undefined) {
    kernelId(raw.replyRevisionId, "rrev_");
    agentId(raw.itemId);
    source = editReplySource(service, raw.replyRevisionId, raw.itemId);
  }
  const manuscriptId = raw.manuscriptId === undefined ? source?.manuscriptId : raw.manuscriptId;
  kernelId(manuscriptId, "rman_");
  if (source && source.manuscriptId !== manuscriptId) agentFail("relation_mismatch");
  return { manuscriptId, source };
}

function parseRequest(input: unknown, collation?: VerifiedCollation): EditRequest {
  const { manuscriptId, baseDraftId, replyRevisionId, itemId, edits: raw } =
    kernelRecord(input, ["manuscriptId", "baseDraftId", "replyRevisionId", "itemId", "edits"]);
  kernelId(manuscriptId, "rman_");
  agentId(baseDraftId);
  const edits = parseManuscriptEdits(raw);
  if (replyRevisionId !== undefined || itemId !== undefined) {
    if (collation) agentFail("relation_mismatch");
    kernelId(replyRevisionId, "rrev_");
    agentId(itemId);
    return { manuscriptId, baseDraftId, replyRevisionId, itemId, edits };
  }
  if (collation && (collation.edits.length !== edits.length || !edits.every(edit =>
    collation.edits.some(saved => saved.blockId === edit.blockId && saved.text === edit.text)))) agentFail("manuscript_binding_changed");
  return { manuscriptId, baseDraftId, edits };
}

function selectedEvidence(rows: ManuscriptEditEvidence[], reviews: readonly ManuscriptEditReview[]) {
  const ids = new Set(reviews.flatMap(review => review.evidenceIds));
  const result = rows.filter(row => ids.has(row.id));
  if (result.length !== ids.size) agentFail("source_changed");
  return result;
}

function sourceRecord(reply: ManuscriptEditReply) {
  const { replyRevisionId, itemId, draftCandidateId, roundCandidateId, replyReceiptId, replyArtifactId } = reply;
  return { replyRevisionId, itemId, draftCandidateId, roundCandidateId, replyReceiptId, replyArtifactId, sourceDigest: kernelHash(reply) };
}

function collationRecord(input: VerifiedCollation) {
  const { historyId, candidateId, baseRevisionId, targetRevisionId, returnIds, choices } = input;
  return { historyId, candidateId, baseRevisionId, targetRevisionId, returnIds, choicesDigest: kernelHash(choices) };
}

function blockMap(document: ManuscriptDocument) {
  return new Map(document.sections.flatMap(section => section.blocks.map(block => [block.id, block] as const)));
}

function lastCurrentText(chain: EditChain, document: ManuscriptDocument, blockId: string) {
  const block = blockMap(document).get(blockId) ?? agentFail("relation_mismatch");
  if (block.updateStatus === "current" || !block.resultRefs.length) return block.text;
  const source = manuscriptEditSourceDigest(block);
  const at = chain.findIndex(row => row.document.draftId === document.draftId);
  for (let index = at - 1; index >= 0; --index) {
    const prior = chain[index];
    const candidate = prior && blockMap(prior.document).get(blockId);
    if (!candidate || manuscriptEditSourceDigest(candidate) !== source) break;
    if (candidate.updateStatus === "current") return candidate.text;
  }
  return "";
}

function comparedFields(left: ManuscriptBlock, right: ManuscriptBlock, before: ManuscriptEditBlock, after: ManuscriptEditBlock) {
  const fields: string[] = [];
  if (left.text !== right.text) fields.push("text");
  if (left.kind !== right.kind || before.sectionTitle !== after.sectionTitle) fields.push("section");
  if (before.caption !== after.caption || before.altText !== after.altText || before.explanation !== after.explanation) fields.push("caption");
  if (before.figureRevisionId !== after.figureRevisionId || (right.kind === "figure" && before.objectLabel !== after.objectLabel)) fields.push("figure");
  if (right.kind === "table" && (left.text !== right.text || before.objectLabel !== after.objectLabel)) fields.push("table");
  if (kernelHash(before.references) !== kernelHash(after.references) || kernelHash(left.citations) !== kernelHash(right.citations))
    fields.push("references");
  if (manuscriptEditSourceDigest(left) !== manuscriptEditSourceDigest(right) ||
      kernelHash(left.resultsPresentation ?? null) !== kernelHash(right.resultsPresentation ?? null)) fields.push("sources");
  if (kernelHash(left.statementReview ?? null) !== kernelHash(right.statementReview ?? null) ||
      left.updateStatus !== right.updateStatus || left.bindingStatus !== right.bindingStatus) fields.push("review");
  return fields;
}

function compareDocuments(left: ManuscriptDocument, right: ManuscriptDocument, before: ManuscriptEditBlock[], after: ManuscriptEditBlock[],
  history: ManuscriptEditHistory[]) {
  const fields: string[] = [];
  if (left.title !== right.title) fields.push("title");
  if (left.language !== right.language) fields.push("language");
  if (kernelHash(left.references) !== kernelHash(right.references)) fields.push("references");
  if (kernelHash(left.selection) !== kernelHash(right.selection)) fields.push("sources");
  if (kernelHash(left.terminology) !== kernelHash(right.terminology)) fields.push("terminology");
  const headings = (doc: ManuscriptDocument) => doc.sections.map(section => [section.id, section.title, section.kind]);
  if (kernelHash(headings(left)) !== kernelHash(headings(right))) fields.push("section");
  const old = new Map(before.map(row => [row.blockId, row])), next = new Map(after.map(row => [row.blockId, row]));
  const previous = blockMap(left), current = blockMap(right);
  const coordinates = (blocks: ManuscriptEditBlock[], other: typeof old) =>
    new Map(blocks.filter(block => other.has(block.blockId)).map((row, index) => [row.blockId, index]));
  const oldOrder = coordinates(before, next), nextOrder = coordinates(after, old);
  // Insert removed blocks next to their nearest surviving successor.
  const ids: string[] = [], removed = new Map<string, string[]>();
  let pending: string[] = [];
  for (const id of old.keys()) {
    if (!next.has(id)) pending.push(id);
    else if (pending.length) { removed.set(id, pending); pending = []; }
  }
  for (const id of next.keys()) ids.push(...(removed.get(id) ?? []), id);
  ids.push(...pending);
  const byBlock = new Map<string, ManuscriptEditHistory[]>();
  for (const item of history) {
    const group = byBlock.get(item.blockId) ?? [];
    group.push(item);
    byBlock.set(item.blockId, group);
  }
  const blocks = ids.map(blockId => {
    const a = old.get(blockId) ?? null, b = next.get(blockId) ?? null;
    const changes = manuscriptTextChanges(a?.text ?? "", b?.text ?? "");
    const changed = a && b ? comparedFields(previous.get(blockId) ?? agentFail("relation_mismatch"),
      current.get(blockId) ?? agentFail("relation_mismatch"), a, b) : [a ? "removed" : "added"];
    if (a && b && (a.sectionId !== b.sectionId || oldOrder.get(blockId) !== nextOrder.get(blockId))) changed.push("moved");
    const records = byBlock.get(blockId) ?? [];
    if (a && b && !changes.length && records.some(row => row.reviews.length) && !changed.includes("review")) changed.push("review");
    return { blockId, before: a, after: b, fields: changed, changes, history: records };
  });
  return { fields, blocks };
}

export class KernelManuscriptEdit {
  readonly manuscripts: KernelManuscripts;
  constructor(readonly db: StorageDatabase, readonly projectId: string) {
    this.manuscripts = new KernelManuscripts(db, projectId);
  }
  private snapshot<T>(read: () => T): T {
    return withReadSnapshot(this.db, () => withMaterialVerificationScope(this.db, this.projectId, read));
  }
  private version(entry: EditEntry) {
    return editVersion(this.manuscripts, entry.document, entry.adoption);
  }
  private manuscript(entry: EditEntry) {
    const { manuscriptId, draftId } = entry.document;
    return this.manuscripts.read({ manuscriptId, draftId });
  }
  private context(manuscriptId: string, source?: EditReplySource) {
    const chain = this.manuscripts.editChain(manuscriptId);
    const tip = chain.at(-1) ?? agentFail("relation_mismatch");
    const formal = chain.findLast(row => row.adoption);
    const current = formal ? this.version(formal) : null;
    if (source && (!current?.artifactId || source.reply.version.artifactId !== current.artifactId ||
        !chain.some(entry => entry.adoption?.revisionId === source.reply.version.revisionId))) agentFail("relation_mismatch");
    const latest = this.manuscript(tip);
    // A reply concerns a formally adopted manuscript. An unrelated local
    // candidate remains inspectable on its own branch, never silently merged.
    const origin = tip.document.authorEdit?.reply;
    const resume = source && origin?.replyRevisionId === source.reply.replyRevisionId && origin.itemId === source.reply.itemId;
    const branch = source && formal && tip !== formal && !resume ? formal : undefined;
    const base = branch ? this.manuscript(branch) : latest;
    const blocks = projectEditBlocks(this.manuscripts, base, source);
    if (branch) {
      const local = blockMap(latest.manuscript);
      for (const block of blocks) {
        const text = local.get(block.blockId)?.text;
        if (text !== undefined && text !== block.text) block.localText = text;
      }
    }
    return { chain, tip, current, latest, base, blocks, retainedDraft: branch ? this.version(tip) : undefined };
  }

  private withRetained(chain: EditChain): EditChain {
    const result = [...chain], known = new Set(chain.map(row => row.document.draftId));
    for (const entry of chain) {
      const draftId = entry.document.authorEdit?.retainedDraftId;
      if (!draftId || known.has(draftId)) continue;
      const { manuscriptId } = entry.document;
      const read = this.manuscripts.read({ manuscriptId, draftId });
      const candidate = this.manuscripts.materials.byRequest("manuscript:draft:" + manuscriptId + ":" + draftId) ?? agentFail("relation_mismatch");
      result.push({ document: read.manuscript, adoption: read.adoption, candidateId: candidate.id });
      known.add(draftId);
    }
    return result.sort((a, b) => a.document.version - b.document.version);
  }
  private history(chain: EditChain, from = 0, to = chain.length) {
    const records: ManuscriptEditHistory[] = [];
    for (const entry of chain.slice(from, to)) {
      const { document } = entry;
      const operation = document.authorEdit;
      if (!operation) continue;
      const version = this.version(entry);
      const parent = chain.find(row => row.document.draftId === operation.baseDraftId) ?? agentFail("relation_mismatch");
      const reply = operation.reply ? editReplySource(this.manuscripts, operation.reply.replyRevisionId, operation.reply.itemId) : undefined;
      if (reply && (reply.manuscriptId !== document.manuscriptId || kernelHash(sourceRecord(reply.reply)) !== kernelHash(operation.reply)))
        agentFail("opinion_binding_changed");
      const original = projectEditBlocks(this.manuscripts, this.manuscript(parent), reply);
      const corrected = operation.correction ? paperEvidence(this.manuscripts.materials, correctionFigure(document).resultRefs) : null;
      const saved = blockMap(document);
      for (const edit of operation.edits) {
        const before = original.find(row => row.blockId === edit.blockId) ?? agentFail("relation_mismatch");
        const after = saved.get(edit.blockId) ?? agentFail("relation_mismatch");
        const evidence = selectedEvidence(corrected ?? before.evidence, edit.reviews);
        if (kernelHash(before.text) !== edit.beforeDigest || kernelHash(after.text) !== edit.afterDigest ||
            kernelHash(evidence) !== edit.evidenceDigest) agentFail("manuscript_binding_changed");
        records.push({ version, baseDraftId: operation.baseDraftId, blockId: edit.blockId, sectionId: before.sectionId,
          sectionTitle: before.sectionTitle, before: before.text, after: after.text, reason: edit.reason, reply: reply?.reply ?? null,
          replySentenceIds: edit.replySentenceIds, reviews: edit.reviews, evidence,
          ...(operation.collation ? { collation: operation.collation } : {}) });
      }
    }
    return records;
  }

  workspace(input: unknown): ManuscriptEditWorkspace {
    const value = kernelRecord(input, ["manuscriptId", "replyRevisionId", "itemId"]);
    return this.snapshot(() => {
      const { manuscriptId, source } = locator(this.manuscripts, value);
      const { current, chain, tip, blocks, latest, base, retainedDraft } = this.context(manuscriptId, source);
      const versions = this.withRetained(chain).filter(row => row.adoption !== null || row === tip || !chain.includes(row))
        .map(row => this.version(row));
      const history = this.history(chain);
      for (const block of blocks) {
        const prior = history.findLast(record => record.blockId === block.blockId && record.after === block.text);
        if (prior?.reviews.length) block.reviewReason = prior.reviews.map(review => review.reason).join("\n");
      }
      return { manuscriptId, title: base.manuscript.title, baseDraftId: tip.document.draftId, ...(retainedDraft ? { retainedDraft } : {}),
        current, versions, blocks, history, reply: source?.reply ?? null, pendingReview: latest.pendingReview };
    });
  }

  compare(input: unknown) {
    const { manuscriptId, beforeDraftId, afterDraftId } = kernelRecord(input, ["manuscriptId", "beforeDraftId", "afterDraftId"]);
    kernelId(manuscriptId, "rman_");
    agentId(beforeDraftId);
    agentId(afterDraftId);
    return this.snapshot(() => {
      const active = this.manuscripts.editChain(manuscriptId);
      const chain = this.withRetained(active);
      const index = (draftId: string) => {
        const at = chain.findIndex(entry => entry.document.draftId === draftId);
        if (at < 0) agentFail("relation_mismatch");
        return at;
      };
      const a = index(beforeDraftId), b = index(afterDraftId);
      const left = chain[a] ?? agentFail("relation_mismatch"), right = chain[b] ?? agentFail("relation_mismatch");
      const before = projectEditBlocks(this.manuscripts, this.manuscript(left), undefined, false);
      const after = projectEditBlocks(this.manuscripts, this.manuscript(right), undefined, false);
      const history = this.history(active).filter(record => record.version.version > Math.min(left.document.version, right.document.version)
        && record.version.version <= Math.max(left.document.version, right.document.version));
      if (a > b) history.reverse();
      return { before: this.version(left), after: this.version(right), ...compareDocuments(left.document, right.document, before, after, history) };
    });
  }

  private plan(request: EditRequest, collation?: VerifiedCollation) {
    const { manuscriptId, source } = locator(this.manuscripts, { ...request });
    const { current, latest, base, blocks, chain, retainedDraft } = this.context(manuscriptId, source);
    if (!current?.revisionId || !current.artifactId) agentFail("authority_required");
    if (latest.manuscript.draftId !== request.baseDraftId || latest.pendingReview ||
      this.manuscripts.materials.registeredArtifact(current.artifactId).activeRevisionId !== current.revisionId) agentFail("stale_revision");
    if (collation) {
      const formal = chain.filter(entry => entry.adoption?.artifactId === current.artifactId);
      const base = formal.findIndex(entry => entry.adoption?.revisionId === collation.baseRevisionId);
      const target = formal.findIndex(entry => entry.adoption?.revisionId === collation.targetRevisionId);
      if (base < 0 || target < base) agentFail("relation_mismatch");
    }
    let ready = true;
    const edits = request.edits.map(edit => {
      const block = blocks.find(row => row.blockId === edit.blockId) ?? agentFail("relation_mismatch");
      if (!block.editable || !sameManuscriptFields(block.text, edit.text) || (source && !block.located)) agentFail("manuscript_scope_violation");
      if (edit.replySentenceIds.some(id => !source?.reply.sentences.some(sentence => sentence.id === id))) agentFail("opinion_binding_changed");
      const sentences = reviewedManuscriptSentences(block.text, edit.text, block.requiresReview, edit.reviews, block.evidence,
        lastCurrentText(chain, base.manuscript, block.blockId));
      if (edit.text === block.text || !edit.reason.trim() || (source && !edit.replySentenceIds.length) ||
          sentences.some(sentence => sentence.required && !sentence.reviewed) ||
          edit.reviews.some(review => !sentences.some(sentence => sentence.start === review.start && sentence.reviewed))) ready = false;
      return { blockId: block.blockId, before: block.text, after: edit.text, changes: manuscriptTextChanges(block.text, edit.text), sentences };
    });
    const inputHash = kernelHash({ request, collation: collation ? collationRecord(collation) : null });
    const record = {
      schemaVersion: "1.0.0" as const, baseDraftId: base.manuscript.draftId, baseRevisionId: current.revisionId, inputHash,
      ...(retainedDraft ? { retainedDraftId: retainedDraft.draftId } : {}),
      ...(source ? { reply: sourceRecord(source.reply) } : {}), ...(collation ? { collation: collationRecord(collation) } : {}),
      edits: request.edits.map(edit => {
        const block = blocks.find(row => row.blockId === edit.blockId) ?? agentFail("relation_mismatch");
        return { blockId: edit.blockId, beforeDigest: kernelHash(block.text), afterDigest: kernelHash(edit.text), reason: edit.reason,
          reviews: edit.reviews, replySentenceIds: edit.replySentenceIds,
          evidenceDigest: kernelHash(selectedEvidence(block.evidence, edit.reviews)) };
      }),
    };
    const previewHash = kernelHash({ projectId: this.projectId, manuscriptId, base: base.previewHash, latest: latest.previewHash, record });
    const preview: ManuscriptEditPreview = { previewHash, ready, edits };
    return { preview, authorEdit: { ...record, previewHash } };
  }

  preview(input: unknown) {
    return this.snapshot(() => this.plan(parseRequest(input)).preview);
  }
  previewCollation(input: unknown, verified: VerifiedCollation) {
    return this.snapshot(() => this.plan(parseRequest(input, verified), verified).preview);
  }
  async save(input: unknown): Promise<ManuscriptReadResult> {
    return this.saveCandidate(input);
  }
  async saveCollation(input: unknown, verified: VerifiedCollation): Promise<ManuscriptReadResult> {
    return this.saveCandidate(input, verified);
  }
  private async saveCandidate(input: unknown, collation?: VerifiedCollation): Promise<ManuscriptReadResult> {
    const { previewHash, requestId, ...raw } = kernelRecord(input, ["manuscriptId", "baseDraftId", "itemId", "replyRevisionId", "edits", "previewHash", "requestId"]);
    kernelSha(previewHash);
    agentId(requestId);
    const request = parseRequest(raw, collation);
    const { manuscriptId } = request;
    const draftId = "md_" + kernelHash({ kind: "author-edit", manuscriptId, requestId }).slice(0, 32);
    const key = "manuscript:draft:" + manuscriptId + ":" + draftId;
    const materials = this.manuscripts.materials;
    const inputHash = kernelHash({ request, collation: collation ? collationRecord(collation) : null });
    const read = () => {
      const result = this.manuscripts.read({ manuscriptId, draftId });
      if (result.manuscript.authorEdit?.inputHash !== inputHash || result.manuscript.authorEdit.previewHash !== previewHash)
        agentFail("idempotency_conflict");
      return result;
    };
    if (materials.byRequest(key)) return read();
    const verify = () => {
      const { preview, authorEdit } = this.plan(request, collation);
      if (preview.previewHash !== previewHash || inputHash !== authorEdit.inputHash) agentFail("review_preview_changed");
      if (!preview.ready) agentFail("authority_required");
      return authorEdit;
    };
    const candidate = this.snapshot(() => this.manuscripts.prepareAuthorEdit(manuscriptId, draftId, verify(), request.edits));
    await materials.intake({ requestId: key, name: "研究稿件.json", mode: "text", text: JSON.stringify(candidate.document),
      derivedFromCandidateIds: candidate.derivedFromCandidateIds }, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      () => { if (!materials.byRequest(key)) this.snapshot(verify); });
    return read();
  }
}
