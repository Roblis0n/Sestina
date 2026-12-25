import { createHash } from "node:crypto";
import {
  agentFail, agentId, agentInt, kernelBytesHash, kernelHash, kernelRecord, kernelSha, kernelText,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { withMaterialVerificationScope } from "./kernel-materials.js";
import { KernelRevisionDeliveries, type RevisionDeliveryHistory } from "./kernel-revision-deliveries.js";
import { collateManuscripts, parseCollationChoice, type CollationChoice } from "./manuscript-collation.js";
import { inspectManuscriptWordReturn, parseTrackedManuscriptIndex } from "./manuscript-tracked.js";
import { formalProjection, trackedNames } from "./kernel-tracked-delivery.js";
import { KernelOpinionDocx } from "./kernel-opinion-docx.js";
import { KernelOpinions } from "./kernel-opinions.js";

interface Label { returnId: string; label: string }
interface Progress {
  version: number;
  localDraftId: string;
  returnIds: string[];
  choices: CollationChoice[];
  labels: Label[];
  candidateId: string;
}
interface Identity { manuscriptId: string; historyId: string }
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const root = (id: Identity) => "revision-word:collate:" + kernelHash(id).slice(0, 32) + ":";
const idFor = (historyId: string, hash: string) => "ret_" + kernelHash({ historyId, hash }).slice(0, 32);
const names = ["研究稿件.docx", "所选稿件（含原批注）.docx", "带批注答复的研究稿件.docx", trackedNames.clean, trackedNames.tracked, trackedNames.discussion];

function identity(input: Record<string, unknown>) {
  const { manuscriptId, historyId } = input;
  agentId(manuscriptId); agentId(historyId);
  return { manuscriptId, historyId };
}
function array<T>(input: unknown, read: (row: unknown) => T, limit = 64) {
  if (!Array.isArray(input) || input.length > limit) agentFail("invalid_record");
  return input.map(read);
}
function ids(input: unknown) {
  const value = array(input, id => { agentId(id); return id; });
  if (new Set(value).size !== value.length) agentFail("invalid_record");
  return value;
}
function sourceLabel(input: unknown) {
  kernelText(input, 256);
  if (!input.trim() || !input.isWellFormed() || /[\r\n\t]/u.test(input)) agentFail("invalid_record");
  return input.trim();
}
function labels(input: unknown): Label[] {
  const values = array(input, item => {
    const { returnId, label } = kernelRecord(item, ["returnId", "label"]);
    agentId(returnId);
    return { returnId, label: sourceLabel(label) };
  });
  if (new Set(values.map(x => x.returnId)).size !== values.length) agentFail("invalid_record");
  return values;
}
function sentFile(history: RevisionDeliveryHistory, path: string) {
  if (!names.includes(path)) agentFail("relation_mismatch");
  const file = history.files.find(row => row.path === path);
  if (!file) agentFail("relation_mismatch");
  return file;
}
function trackedFile(path: string) {
  return path === trackedNames.tracked || path === trackedNames.discussion;
}

/** Both copies are project-managed. Reopening a collation never reads an
 * arbitrary path from the renderer or depends on the ZIP still being there. */
export class KernelManuscriptCollaboration {
  private readonly deliveries: KernelRevisionDeliveries;
  constructor(private readonly db: StorageDatabase, private readonly projectId: string) {
    this.deliveries = new KernelRevisionDeliveries(db, projectId);
  }
  private get materials() { return this.deliveries.materials; }
  private get manuscripts() { return this.deliveries.manuscripts; }
  private source(id: Identity) {
    const { history, candidateId } = this.deliveries.historySource(id.manuscriptId, id.historyId);
    const { artifactId, draftId, revisionId, revisionDelivery } = history.selection;
    const target = this.manuscripts.exportProjection({ manuscriptId: id.manuscriptId, artifactId, draftId, revisionId });
    const baseline = revisionDelivery.tracked ?
      formalProjection(this.manuscripts, target.identity, revisionDelivery.tracked.baseRevisionId) : target;
    return { history, candidateId, baseline, target };
  }
  private raw(candidateId: string) {
    const { material } = this.materials.candidate(candidateId);
    return this.materials.blob(material.original.digest, material.original.bytes);
  }
  private records(id: Identity, kind: "return" | "progress") {
    const prefix = root(id) + kind + ":";
    const rows = this.db.all<{ candidate_id: string; request_id: string }>(
      "SELECT candidate_id,request_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE ? AND status<>'forgotten' ORDER BY rowid",
      this.projectId, prefix + "%");
    return rows.map(row => {
      const text = this.raw(row.candidate_id).toString("utf8");
      if (row.request_id !== prefix + kernelBytesHash(text)) agentFail("corrupt_state");
      const event = kernelRecord(JSON.parse(text), ["schemaVersion", "projectId", "historyId", "manuscriptId", "value"]);
      if (event.schemaVersion !== "1.0.0" || event.projectId !== this.projectId || event.historyId !== id.historyId ||
          event.manuscriptId !== id.manuscriptId) agentFail("corrupt_state");
      return { candidateId: row.candidate_id, value: event.value };
    });
  }
  private async append(id: Identity, kind: "return" | "progress", value: unknown, sources: string[], guard: () => void) {
    const text = JSON.stringify({ schemaVersion: "1.0.0", projectId: this.projectId, ...id, value });
    await this.materials.intake({ requestId: root(id) + kind + ":" + kernelBytesHash(text), mode: "text",
      name: kind === "return" ? "稿件回件登记.json" : "逐处合稿决定.json", text, derivedFromCandidateIds: [...new Set(sources)] },
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, guard);
  }
  private files(id: Identity) {
    const seen = new Set<string>();
    return this.records(id, "return").map(({ value, candidateId: eventId }) => {
      const { returnId, candidateId, sentId, sentPath, name, label, digest: hash, tracked } =
        kernelRecord(value, ["returnId", "candidateId", "sentId", "sentPath", "name", "label", "digest", "tracked"]);
      agentId(returnId); agentId(candidateId); agentId(sentId); kernelText(sentPath, 256); kernelText(name, 200); kernelSha(hash);
      const file = this.materials.candidate(candidateId);
      if (file.material.original.digest !== hash || returnId !== idFor(id.historyId, hash) || seen.has(returnId) ||
          trackedFile(sentPath) !== (tracked !== undefined)) agentFail("corrupt_state");
      seen.add(returnId);
      return { returnId, eventId, candidateId, sentId, sentPath, label: sourceLabel(label), name, digest: hash,
        importedAt: file.createdAt, ...(tracked === undefined ? {} : { tracked: parseTrackedManuscriptIndex(tracked) }) };
    });
  }
  private progress(id: Identity, candidateId?: string): Progress | undefined {
    const records = this.records(id, "progress");
    const position = candidateId === undefined ? records.length - 1 : records.findIndex(row => row.candidateId === candidateId);
    const latest = records[position];
    if (candidateId !== undefined && !latest) agentFail("relation_mismatch");
    if (!latest) return;
    const { version, localDraftId, returnIds, choices, labels: saved } = kernelRecord(latest.value,
      ["version", "localDraftId", "returnIds", "choices", "labels"]);
    agentId(localDraftId);
    if (version !== position + 1) agentFail("corrupt_state");
    return { version, localDraftId, candidateId: latest.candidateId, returnIds: ids(returnIds),
      choices: array(choices, parseCollationChoice, 8192), labels: labels(saved) };
  }
  private opinionKey(id: Identity, paragraphId: string, durableId: string) {
    return root(id) + "opinion:" + kernelHash({ paragraphId, durableId });
  }
  private linkedOpinion(id: Identity, comment: { paragraphId: string; durableId: string; text: string }) {
    const link = this.materials.byRequest(this.opinionKey(id, comment.paragraphId, comment.durableId));
    if (!link) return;
    const value = kernelRecord(JSON.parse(this.raw(link.id).toString("utf8")),
      ["schemaVersion", "manuscriptId", "historyId", "returnId", "paragraphId", "durableId", "textDigest", "roundCandidateId", "commentId"]);
    agentId(value.roundCandidateId); agentId(value.returnId); agentId(value.commentId);
    if (value.schemaVersion !== "1.0.0" || value.manuscriptId !== id.manuscriptId || value.historyId !== id.historyId ||
        value.paragraphId !== comment.paragraphId || value.durableId !== comment.durableId ||
        value.textDigest !== kernelBytesHash(comment.text) || !link.material.derivedFromCandidateIds?.includes(value.roundCandidateId))
      agentFail("relation_mismatch");
    const view = new KernelOpinions(this.db, this.projectId).read({ candidateId: value.roundCandidateId });
    const original = view.round.comments.find(c => c.docxOrigin?.commentId === value.commentId && !c.followUp);
    if (original?.text !== comment.text) agentFail("relation_mismatch");
    const items = view.round.items.filter(item => item.commentId === original.id);
    return { view, ...(items.length === 1 ? { opinionItemId: items[0]?.id } : {}) };
  }
  async opinion(input: unknown, actorId: string) {
    const row = kernelRecord(input, ["manuscriptId", "historyId", "returnId", "paragraphId", "durableId"]);
    const id = identity(row), { returnId, paragraphId, durableId } = row;
    agentId(returnId); agentId(paragraphId); agentId(durableId);
    const { file, target, bytes, comment, prior } = withMaterialVerificationScope(this.db, this.projectId, () => {
      const { target, history } = this.source(id);
      const file = this.files(id).find(f => f.returnId === returnId) ?? agentFail("relation_mismatch");
      const sentDocx = this.raw(file.sentId), bytes = this.raw(file.candidateId);
      if (digest(sentDocx) !== sentFile(history, file.sentPath).digest || digest(bytes) !== file.digest) agentFail("source_changed");
      const analysis = inspectManuscriptWordReturn({ sentDocx, returnedDocx: bytes, target, tracked: file.tracked });
      const matches = analysis.comments.filter(c => c.paragraphId === paragraphId && c.durableId === durableId);
      const comment = matches[0];
      if (!comment?.anchor || matches.length !== 1 || comment.kind !== "root" || comment.status !== "new" ||
          !comment.quote || !comment.text.trim() || comment.anchor.visibleText.slice(comment.anchor.start, comment.anchor.end) !== comment.quote)
        agentFail("relation_mismatch");
      return { file, target, bytes, comment, prior: this.linkedOpinion(id, comment) };
    });
    if (prior) return prior.view;
    kernelText(comment.text, 16384);
    const { snapshot } = await this.manuscripts.externalImport({ manuscriptId: id.manuscriptId,
      baselineDraftId: target.identity.draftId, baselineReceiptId: target.identity.receiptId, format: "docx",
      name: file.name, requestId: "collation:" + file.digest }, bytes);
    const docx = new KernelOpinionDocx(this.db, this.projectId);
    const source = docx.preview({ candidateId: snapshot.candidateId });
    const origin = source.comments.filter(c => c.commentId === comment.commentId);
    if (source.fileDigest !== file.digest || origin.length !== 1 || origin[0]?.text !== comment.text ||
        origin[0].externalQuote !== comment.quote || origin[0].sourceRange.bookmark !== comment.anchor?.bookmark)
      agentFail("relation_mismatch");
    let view = await docx.import({ candidateId: source.candidateId, previewHash: source.previewHash,
      commentIds: [comment.commentId], requestId: "collation:" + file.digest });
    if (view.draftId === view.roundCandidateId) {
      const original = view.round.comments[0] ?? agentFail("opinion_binding_changed");
      const key = kernelHash([view.roundCandidateId, original.id]).slice(0, 32);
      view = await new KernelOpinions(this.db, this.projectId).saveDraft({
        candidateId: view.roundCandidateId, expectedDraftId: view.draftId, requestId: "collation-" + key,
        items: [{ id: "opn_item_" + key, commentId: original.id, parentItemId: null, category: null, summary: "",
          sourceSpan: { text: original.text, start: 0, end: original.text.length }, target: { status: "needs_confirmation" },
          disposition: { kind: "pending", reason: "" }, workStatus: "not_started", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] }],
        unprocessed: [], responses: [],
      }, actorId);
    }
    const text = JSON.stringify({ schemaVersion: "1.0.0", ...id, returnId, paragraphId, durableId, textDigest: kernelBytesHash(comment.text),
      commentId: comment.commentId, roundCandidateId: view.roundCandidateId });
    await this.materials.intake({ requestId: this.opinionKey(id, paragraphId, durableId), mode: "text", name: "回件批注与意见轮次.json",
      text, derivedFromCandidateIds: [file.eventId, view.roundCandidateId] });
    return view;
  }
  original(input: unknown) {
    const row = kernelRecord(input, ["manuscriptId", "historyId", "returnId"]), id = identity(row);
    this.deliveries.history(id);
    const file = this.files(id).find(item => item.returnId === row.returnId) ?? agentFail("relation_mismatch");
    return { bytes: this.raw(file.candidateId), digest: file.digest, name: file.name };
  }
  /** A tracked copy shares the plain discussion's index, but has a different
   * digest and native revisions. Require the exact registered pair before
   * comparing its visible ranges with the annotated formal manuscript. */
  trackedDiscussionSource(index: unknown, indexDigest: string, returnedDigest: string) {
    const tracked = parseTrackedManuscriptIndex(index);
    if (!tracked.trackedDiscussionDigest) return;
    const { manuscriptId } = tracked.target;
    const histories = this.deliveries.wordOrigins({ manuscript: tracked.target, deliveryIndexDigest: indexDigest,
      sent: { digest: tracked.trackedDiscussionDigest } });
    const matches = histories.flatMap(({ historyId }) => this.files({ manuscriptId, historyId })
      .filter(file => file.sentPath === trackedNames.discussion && file.digest === returnedDigest));
    const file = matches[0];
    if (matches.length !== 1 || !file) return;
    if (!file.tracked || kernelHash(file.tracked) !== kernelHash(tracked)) agentFail("source_changed");
    const sentDocx = this.raw(file.sentId);
    if (digest(sentDocx) !== tracked.trackedDiscussionDigest) agentFail("source_changed");
    const { artifactId, revisionId, draftId } = tracked.target;
    const target = this.manuscripts.exportProjection({ manuscriptId, artifactId, revisionId, draftId });
    const analysis = inspectManuscriptWordReturn({ sentDocx, returnedDocx: this.raw(file.candidateId), target, tracked });
    if (analysis.digest !== returnedDigest) agentFail("source_changed");
    return { comments: analysis.comments,
      sent: { candidateId: file.sentId, digest: tracked.trackedDiscussionDigest, name: file.sentPath } };
  }
  async receive(input: unknown, bytes: Uint8Array) {
    const row = kernelRecord(input, ["manuscriptId", "historyId", "sentBytes", "sentPath", "index", "name", "label"]);
    const id = identity(row), { sentBytes, sentPath, index, name } = row;
    kernelText(name, 200); kernelText(sentPath, 256);
    if (!/\.docx$/iu.test(name) || /[\\/]/u.test(name) || !(sentBytes instanceof Uint8Array)) agentFail("invalid_record");
    const label = sourceLabel(row.label === "" ? name : row.label ?? name);
    const { history, candidateId, target } = withMaterialVerificationScope(this.db, this.projectId, () => this.source(id));
    const sent = sentFile(history, sentPath);
    if (digest(sentBytes) !== sent.digest || history.files.find(f => f.path === "返修来源与版本索引.json")?.digest !==
        kernelBytesHash(JSON.stringify(index, null, 2))) agentFail("source_changed");
    const hash = digest(bytes), returnId = idFor(id.historyId, hash);
    const prior = this.files(id);
    if (prior.some(item => item.returnId === returnId)) return { returnId, duplicate: true };
    if (prior.length >= 64) agentFail("invalid_record");
    if (!index || typeof index !== "object") agentFail("invalid_record");
    const tracked = trackedFile(sentPath) ? parseTrackedManuscriptIndex("tracked" in index ? index.tracked : undefined) : undefined;
    const analysis = inspectManuscriptWordReturn({ sentDocx: sentBytes, returnedDocx: bytes, target, tracked });
    if (analysis.digest !== hash || !analysis.blocks.some(block => block.status === "verified")) agentFail("relation_mismatch");
    const origin = await this.materials.intake({ requestId: root(id) + "sent:" + kernelHash({ sentPath, digest: sent.digest }), name: sentPath,
      mode: "copy", derivedFromCandidateIds: [candidateId] }, sentBytes);
    const copy = await this.materials.intake({ requestId: root(id) + "file:" + hash, name: "协作者返回稿件.docx",
      mode: "copy", derivedFromCandidateIds: [origin.id] }, bytes);
    await this.append(id, "return", { returnId, sentId: origin.id, sentPath, candidateId: copy.id, label, name, digest: hash, tracked },
      [candidateId, origin.id, copy.id], () => {
        const current = this.files(id);
        if (current.length >= 64 || current.some(f => f.returnId === returnId)) agentFail("stale_revision");
      });
    return { returnId, duplicate: false };
  }
  private view(row: Record<string, unknown>) {
    const id = identity(row), { history, target, baseline } = this.source(id);
    const { candidateId } = row;
    if (candidateId !== undefined) {
      agentId(candidateId);
      if (row.localDraftId !== undefined || row.returnIds !== undefined || row.choices !== undefined) agentFail("invalid_record");
    }
    const progress = this.progress(id, candidateId);
    const files = this.files(id).filter(file => candidateId === undefined || progress?.labels.some(item => item.returnId === file.returnId));
    const latest = this.manuscripts.read({ manuscriptId: id.manuscriptId }).manuscript;
    const localDraftId = row.localDraftId ?? progress?.localDraftId ?? latest.draftId;
    agentId(localDraftId);
    const read = (draftId: string) => this.manuscripts.read({ manuscriptId: id.manuscriptId, draftId }).manuscript;
    const returnIds = row.returnIds !== undefined ? ids(row.returnIds) : progress?.returnIds ?? files.map(f => f.returnId);
    if (returnIds.some(key => !files.some(f => f.returnId === key))) agentFail("relation_mismatch");
    const same = progress?.localDraftId === localDraftId && kernelHash([...returnIds].sort()) === kernelHash([...progress.returnIds].sort());
    const choices = row.choices === undefined ? (same ? progress.choices : []) : array(row.choices, parseCollationChoice, 8192);
    const returned = files.map(file => {
      const { sentId, tracked, eventId, ...info } = file;
      const sentDocx = this.raw(sentId);
      if (digest(sentDocx) !== sentFile(history, file.sentPath).digest) agentFail("source_changed");
      const checked = inspectManuscriptWordReturn({ sentDocx, returnedDocx: this.raw(file.candidateId), target, tracked });
      if (checked.digest !== file.digest) agentFail("source_changed");
      const label = progress?.labels.find(item => item.returnId === file.returnId)?.label ?? file.label;
      return { eventId, info: { ...info, label, authors: checked.authors, issues: checked.issues,
        changes: checked.changes, comments: checked.comments.map(({ quote, ...comment }) => {
          const current = comment.anchor && latest.sections.find(s => s.id === comment.anchor?.sectionId)?.blocks.find(b => b.id === comment.anchor?.blockId);
          const linked = comment.kind === "root" && comment.status === "new" && comment.anchor ? this.linkedOpinion(id, comment) : undefined;
          return { ...comment, selection: quote, ...(current ? { currentText: current.text } : {}),
            ...(linked ? { opinionCandidateId: linked.view.roundCandidateId, opinionItemId: linked.opinionItemId } : {}) };
        }) },
        blocks: checked.blocks.map(({ blockId, text, status }) => ({ blockId, text, status })) };
    });
    const selected = returned.filter(item => returnIds.includes(item.info.returnId));
    if (!selected.length && choices.length) agentFail("invalid_record");
    const merged = selected.length ? collateManuscripts({ baseline: read(baseline.identity.draftId), target: read(target.identity.draftId),
      local: read(localDraftId), returns: selected.map(({ info, blocks }) => ({ returnId: info.returnId, blocks })), choices }) :
      { locations: [], edits: [], complete: false };
    return { progress, sources: returned.map(item => item.eventId), workspace: { ...id, version: progress?.version ?? 0,
      ...(progress ? { candidateId: progress.candidateId } : {}), ...(candidateId ? { historical: true } : {}),
      baseRevisionId: baseline.identity.revisionId, targetRevisionId: target.identity.revisionId, localDraftId, latestDraftId: latest.draftId,
      stale: localDraftId !== latest.draftId, returnIds, returns: returned.map(item => item.info), choices, ...merged } };
  }
  workspace(input: unknown) {
    const row = kernelRecord(input, ["manuscriptId", "historyId", "localDraftId", "returnIds", "choices", "candidateId"]);
    return withMaterialVerificationScope(this.db, this.projectId, () => this.view(row).workspace);
  }
  async save(input: unknown) {
    const row = kernelRecord(input, ["manuscriptId", "historyId", "localDraftId", "returnIds", "choices", "expectedVersion", "labels"]);
    const { expectedVersion } = row, id = identity(row);
    agentInt(expectedVersion);
    const { workspace, sources } = withMaterialVerificationScope(this.db, this.projectId, () => this.view(row));
    if (workspace.stale || expectedVersion !== workspace.version) agentFail("stale_revision");
    const updates = row.labels === undefined ? [] : labels(row.labels);
    if (updates.some(item => !workspace.returns.some(f => f.returnId === item.returnId))) agentFail("relation_mismatch");
    const { localDraftId, returnIds, choices } = workspace;
    const value = { version: expectedVersion + 1, localDraftId, returnIds, choices,
      labels: workspace.returns.map(({ returnId, label }) => ({ returnId, label: updates.find(item => item.returnId === returnId)?.label ?? label })) };
    if (!sources.length) agentFail("invalid_record");
    await this.append(id, "progress", value, sources, () => {
      if ((this.progress(id)?.version ?? 0) !== expectedVersion ||
          this.manuscripts.read({ manuscriptId: id.manuscriptId }).manuscript.draftId !== localDraftId) agentFail("stale_revision");
    });
    return this.workspace(id);
  }
  verified(request: unknown, collation: unknown) {
    const { historyId, version } = kernelRecord(collation, ["historyId", "version"]);
    agentId(historyId); agentInt(version);
    if (!request || typeof request !== "object" || !("manuscriptId" in request) || !("baseDraftId" in request)) agentFail("invalid_record");
    const { workspace, progress } = withMaterialVerificationScope(this.db, this.projectId, () =>
      this.view({ manuscriptId: request.manuscriptId, historyId }));
    if (!progress || !workspace.complete || progress.version !== version ||
        request.baseDraftId !== workspace.localDraftId || !workspace.edits.length) agentFail("stale_revision");
    const { baseRevisionId, targetRevisionId, returnIds, choices, edits } = workspace;
    return { historyId, baseRevisionId, targetRevisionId, returnIds, choices, edits, candidateId: progress.candidateId };
  }
}
