import { createHash } from "node:crypto";
import { agentFail, kernelHash } from "@sestina/research";
import type { KernelManuscripts } from "./kernel-manuscripts.js";
import { manuscriptSentenceRanges } from "./kernel-manuscript-results-review.js";
import { KernelManuscriptEdit } from "./kernel-manuscript-edit.js";
import { manuscriptEditSourceDigest } from "./manuscript-collation.js";
import type { ManuscriptExportIdentity, ManuscriptExportProjection } from "./manuscript-document-export.js";
import type { ManuscriptHandoffFile } from "./manuscript-archive.js";
import type { RevisionDeliveryOptions } from "./kernel-revision-selection.js";
import type { RevisionResponseDocument } from "./kernel-revision-documents.js";
import { createTrackedManuscriptDocx, type TrackedManuscriptSource } from "./manuscript-tracked.js";

export const trackedNames = {
  clean: "研究稿件（清洁稿）.docx",
  tracked: "研究稿件（显示修订）.docx",
  discussion: "研究稿件（显示修订与讨论）.docx",
} as const;
const indexName = "返修来源与版本索引.json";

export function formalProjection(service: KernelManuscripts, target: ManuscriptExportIdentity, revisionId: string) {
  const { manuscriptId, artifactId } = target;
  const artifact = service.materials.registeredArtifacts().find(item => item.id === artifactId && !item.tombstone && item.kind === "manuscript");
  const marker = artifact?.revisions.find(item => item.id === revisionId)?.managedMaterial?.manuscript;
  if (marker?.manuscriptId !== manuscriptId || revisionId === target.revisionId) agentFail("relation_mismatch");
  const origin = service.exportProjection({ artifactId, manuscriptId, draftId: marker.draftId, revisionId });
  if (origin.identity.version >= target.version) agentFail("relation_mismatch");
  return origin;
}

/** A local edit may be carried into the adopted merge unchanged. Only
 * unique, whole sentences can carry their evidence through that step. */
export function carriedReviewEvidence(local: string, final: string, reviews: readonly {
  text: string; evidenceIds: readonly string[];
}[]) {
  const occurrences = (value: string) => {
    const result = new Map<string, number>();
    for (const { text } of manuscriptSentenceRanges(value)) result.set(text, (result.get(text) ?? 0) + 1);
    return result;
  };
  const before = occurrences(local), after = occurrences(final);
  return [...new Set(reviews.flatMap(row => before.get(row.text) === 1 && after.get(row.text) === 1 ? row.evidenceIds : []))];
}

export function retainedBlockDecision(chain: readonly { id: string; digest: string | null }[], from: string, to: string) {
  const start = chain.findIndex(row => row.id === from), end = chain.findIndex(row => row.id === to);
  const digest = chain[start]?.digest;
  return !!digest && start < end && chain.slice(start, end + 1).every(row => row.digest === digest);
}

export function planTrackedDelivery(service: KernelManuscripts, target: ManuscriptExportProjection,
  options: Pick<RevisionDeliveryOptions, "tracked" | "entries" | "wordReplies">) {
  const tracked = options.tracked ?? agentFail("invalid_record");
  const baseline = formalProjection(service, target.identity, tracked.baseRevisionId);
  const compare = new KernelManuscriptEdit(service.db, service.projectId).compare({
    manuscriptId: target.identity.manuscriptId, beforeDraftId: baseline.identity.draftId, afterDraftId: target.identity.draftId,
  });
  const changes: NonNullable<RevisionResponseDocument["manuscriptChanges"]> = [];
  const sources: TrackedManuscriptSource[] = [];
  const selected = new Set(options.entries.map(entry => entry.replies.revisionId));
  const chain = options.wordReplies?.threads ? service.editChain(target.identity.manuscriptId) : [];
  for (const block of compare.blocks) {
    if (block.before?.text === block.after?.text) continue;
    const { before, after, blockId } = block;
    const section = after?.sectionTitle ?? before?.sectionTitle ?? "";
    const actual = block.history.filter(item => item.version.revisionId === target.identity.revisionId && item.after === after?.text);
    const latest = block.history.at(-1);
    // A later Methods edit need not sever the provenance of an unchanged
    // Results passage. Never reattach a decision after a removal or a revert.
    if (chain.length && !actual.length && latest?.version.revisionId && latest.after === after?.text &&
        latest.reply && selected.has(latest.reply.replyRevisionId)) {
      const proof = chain.map(({ document }) => {
        const node = document.sections.find(section => section.id === latest.sectionId)?.blocks.find(row => row.id === blockId);
        return { id: document.draftId, digest: node?.text === latest.after ? manuscriptEditSourceDigest(node) : null };
      });
      if (retainedBlockDecision(proof, latest.version.draftId, target.identity.draftId)) actual.push(latest);
    }
    const reply = actual.flatMap(item => item.reply && selected.has(item.reply.replyRevisionId) ? [item.reply] : []);
    const carried = actual.flatMap(item => {
      if (!item.collation) return [];
      const local = block.history.find(row => row.version.draftId === item.baseDraftId && row.after === item.before);
      if (!local) return [];
      const ids = new Set(carriedReviewEvidence(item.before, item.after, local.reviews.filter(row =>
        !item.reviews.some(current => current.text === row.text))));
      return ids.size ? [{ draftId: local.version.draftId, evidence: local.evidence.filter(row => ids.has(row.id)) }] : [];
    });
    const evidence = tracked.includeEvidence ? [...actual.flatMap(item => item.evidence), ...carried.flatMap(row => row.evidence)] : [];
    const unique = (values: string[]) => [...new Set(values)];
    sources.push({ blockId, itemIds: unique(reply.map(row => row.itemId)), replyRevisionIds: unique(reply.map(row => row.replyRevisionId)),
      evidenceIds: unique(evidence.map(row => row.id)), decisionIds: unique(actual.flatMap(item =>
        [item.version.draftId, ...(item.collation ? [item.collation.candidateId] : []), ...carried.map(row => row.draftId)])) });
    const readable = (part: typeof before) => part?.references.reduce((text, ref) => text.replaceAll(ref.token, ref.label), part.text) ?? "";
    if (tracked.includeChanges) changes.push({ section, before: readable(before), after: readable(after),
      reason: unique(actual.map(item => item.reason)).join("\n"), evidence: unique(evidence.map(item => {
        if (item.kind === "method") return item.label + "\n" + item.reason;
        if (!item.before || !item.after) return item.label;
        const summary = (version: number | undefined, value: NonNullable<typeof item.before>) =>
          (version === undefined ? "" : `v${version} `) + `n = ${value.effectiveRows}, M = ${value.mean ?? "—"}`;
        return item.label + " · " + summary(item.oldVersion, item.before) + " → " + summary(item.newVersion, item.after);
      })) });
  }
  return { baseline, target, author: tracked.author, changes, sources };
}

export function finishTrackedDelivery(plan: ReturnType<typeof planTrackedDelivery>, files: ManuscriptHandoffFile[],
  ordinaryDocx: Uint8Array, withDiscussion: boolean) {
  const original = files.find(file => file.name === indexName) ?? files.find(file => file.name === "来源与运行索引.json");
  if (!original?.text) agentFail("revision_index_invalid");
  const index = JSON.parse(original.text) as Record<string, unknown>;
  if (!Array.isArray(index.files)) agentFail("revision_index_invalid");
  const annotated = withDiscussion ? files.find(file => file.name === "所选稿件（含原批注）.docx") : undefined;
  if (withDiscussion && !annotated?.base64) agentFail("word_reply_delivery_unavailable");
  const result = createTrackedManuscriptDocx({ ...plan, ordinaryDocx,
    ...(annotated?.base64 ? { discussionDocx: Buffer.from(annotated.base64, "base64") } : {}) });
  const make = (name: string, data: Uint8Array): ManuscriptHandoffFile => ({
    name, mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    encoding: "base64", base64: Buffer.from(data).toString("base64"), bytes: data.byteLength,
    digest: createHash("sha256").update(data).digest("hex"),
  });
  const generated = [make(trackedNames.clean, result.clean), make(trackedNames.tracked, result.tracked),
    ...(result.trackedDiscussion ? [make(trackedNames.discussion, result.trackedDiscussion)] : [])];
  const text = JSON.stringify({ ...index, tracked: result.index,
    files: [...(index.files as unknown[]), ...generated.map(({ name, bytes, digest, mimeType }) => ({ path: name, bytes, digest, mimeType }))] }, null, 2);
  const updated = files.map(file => file.name !== original.name ? file : { ...original, text,
    bytes: Buffer.byteLength(text), digest: createHash("sha256").update(text).digest("hex") });
  return { files: [...updated, ...generated], issues: [...new Set(result.index.unsupported.map(item => {
    const section = plan.target.sections.find(row => row.sectionId === item.sectionId) ??
      plan.baseline.sections.find(row => row.sectionId === item.sectionId);
    return (section ? section.title + "　" : "") + item.reason;
  }))] };
}

export function checkTrackedArchive(service: KernelManuscripts, options: RevisionDeliveryOptions,
  target: ManuscriptExportProjection, actual: unknown, ordinaryDocx: Uint8Array, discussionDocx?: Uint8Array) {
  const plan = planTrackedDelivery(service, target, options);
  const expected = createTrackedManuscriptDocx({ ...plan, ordinaryDocx, discussionDocx });
  if (kernelHash(actual) !== kernelHash(expected.index)) {
    // Earlier exports compared only ordinal paragraph bookmarks. Their complete
    // tracked text, provenance and both Word digests must still agree.
    if (!expected.index.changes.some(change => change.kind === "paragraph_added")) agentFail("revision_index_mismatch");
    const previous = planTrackedDelivery(service, target, { tracked: options.tracked, entries: options.entries });
    const legacy = createTrackedManuscriptDocx({ ...previous, ordinaryDocx, discussionDocx }, false);
    if (kernelHash(actual) !== kernelHash(legacy.index)) agentFail("revision_index_mismatch");
    return legacy.index;
  }
  return expected.index;
}
