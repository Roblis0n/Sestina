import { expect, it } from "vitest";
import { createRequire } from "node:module";
import { createManuscriptArchive, createManuscriptDocx, readRevisionArchive, KernelManuscripts } from "@sestina/core";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { KernelRevisionDeliveries } from "../../packages/core/src/kernel-revision-deliveries.js";
import { augmentManuscriptHandoff } from "../../apps/desktop/src/manuscript-documents.js";
import { carriedReviewEvidence, retainedBlockDecision } from "../../packages/core/src/kernel-tracked-delivery.js";
import { revisionOptions } from "../../packages/core/src/kernel-revision-selection.js";
import { agentFixture } from "./agent-fixture.js";

const reply = { artifactId: "reply-artifact", revisionId: "reply-revision", receiptId: "reply-receipt" };
const options = {
  entries: [{ replies: reply, matrix: reply, reportIds: [] }],
  document: { name: "Study", description: "", title: "Results", preface: "", groupBy: "none",
    includeLocation: true, includeEvidence: false, includeAttachments: false, docx: true, pdf: true },
};
const tracked = { baseRevisionId: "original-version", author: "Researcher", includeChanges: true, includeEvidence: false };
const codec = createRequire(import.meta.url)("../../packages/core/node_modules/fflate") as {
  unzipSync(bytes: Uint8Array): Record<string, Uint8Array>; zipSync(files: Record<string, Uint8Array>, options: { mtime: Date }): Uint8Array;
};

it("carries a formal decision through unrelated edits only for a continuous exact passage and basis", () => {
  const start = { id: "a", digest: "one" }, mid = { id: "b", digest: "one" }, end = { id: "c", digest: "one" };
  const chain = [start, mid, end];
  expect(retainedBlockDecision(chain, "a", "c")).toBe(true);
  expect(retainedBlockDecision(chain, "c", "a")).toBe(false);
  expect(retainedBlockDecision(chain, "a", "d")).toBe(false);
  expect(retainedBlockDecision([start, { id: "b", digest: null }, end], "a", "c")).toBe(false);
  mid.digest = "other";
  expect(retainedBlockDecision(chain, "a", "c")).toBe(false);
});

it("binds received files to the verified dispatch and resumes a manual conflict without mutating the adopted text", async () => {
  const f = await agentFixture(false, "Which records?");
  try {
    const { k, cap } = f;
    const manuscripts = new KernelManuscripts(k.database, k.projectId), opinions = new KernelOpinions(k.database, k.projectId);
    const deliveries = new KernelRevisionDeliveries(k.database, k.projectId);
    const commit = (review: ReturnType<typeof k.readReview>["review"]) => {
      const effect = review.effectDraft;
      if (!effect?.authorityCommandId) throw Error("missing_effect");
      const receipt = k.commitEffect(review.id, review.version, effect.previewHash, effect.authorityCommandId, cap);
      const artifactId = receipt.resultingObjects.find(row => row.kind === "artifact")?.id;
      const revisionId = receipt.resultingObjects.find(row => row.kind === "revision")?.id;
      if (!artifactId || !revisionId) throw Error("missing_adoption");
      return { artifactId, revisionId, receiptId: receipt.id };
    };
    const seed = await manuscripts.create({ requestId: "seed", title: "Study", language: "en" });
    const { manuscriptId } = seed.manuscript;
    const blockId = seed.manuscript.sections.find(row => row.kind === "introduction")?.blocks[0]?.id;
    if (!blockId || !f.source.sourceRef) throw Error("missing_source");
    const adopt = async (base: string, text: string, key: string) => {
      const draft = await manuscripts.save({ manuscriptId, draftId: base, requestId: "save-" + key, edits: [{ blockId, text }] });
      const draftId = draft.manuscript.draftId;
      const prepared = await k.manuscriptPrepareAdoption({ manuscriptId, draftId, previewHash: draft.previewHash,
        requestId: "review-" + key, reason: "Author review", target: null }, cap);
      const ref = commit(prepared.review);
      manuscripts.recordAdoption({ manuscriptId, draftId, receiptId: ref.receiptId });
      return { ...ref, manuscriptId, draftId };
    };
    const first = await adopt(seed.manuscript.draftId, "The initial description.", "first");
    expect(k.opinionManuscripts(cap)).toEqual({ versions: [{ ...first, title: "Study", version: 2, current: true }] });
    expect(() => k.opinionManuscripts({})).toThrow();
    const round = await opinions.open({ requestId: "question", manuscript: first,
      comments: [{ sourceRef: f.source.sourceRef, start: 0, end: 14 }] });
    const comment = round.round.comments[0];
    if (!comment) throw Error("missing_comment");
    const item = { id: "item-source", commentId: comment.id, parentItemId: null,
      sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: comment.text, category: "clarification",
      target: { status: "unlocated" }, disposition: { kind: "explain", reason: "Define records" }, workStatus: "blocked",
      taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [], reproductionRefs: [] };
    const draft = await opinions.saveDraft({ candidateId: round.roundCandidateId, expectedDraftId: round.draftId, requestId: "edit-reply",
      items: [item], unprocessed: [], responses: [{ id: "reply-one", itemIds: [item.id], selected: true, text: "Individual records.",
        status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }] }, "user");
    const scope = { candidateId: round.roundCandidateId, draftId: draft.draftId };
    const matrix = commit(await k.prepareOpinionMatrix({ ...scope, requestId: "matrix", reason: "Exact selection" }, cap));
    const replies = commit(await k.prepareOpinionReplies({ ...scope, matrix, scope: [item.id], requestId: "reply", reason: "Adopt reply" }, cap));
    const next = await adopt(first.draftId, "The revised description.", "second");
    const { artifactId, revisionId, draftId } = next;
    const selection = { manuscriptId, artifactId, revisionId, draftId, attachments: [], revisionDelivery: {
      document: { ...options.document, includeHistory: true, docx: false, pdf: false },
      entries: [{ matrix, replies, reportIds: [] }], tracked: { ...tracked, baseRevisionId: first.revisionId },
    } };
    expect(() => deliveries.handoff.preview({ ...selection, revisionId: first.revisionId, draftId: first.draftId, artifactId: first.artifactId, revisionDelivery: {
      ...selection.revisionDelivery, tracked: { ...tracked, baseRevisionId: revisionId },
    } })).toThrow("relation_mismatch");
    const projection = manuscripts.exportProjection({ manuscriptId, artifactId, revisionId, draftId });
    const bytes = await createManuscriptDocx(projection);
    const plan = deliveries.handoff.preview(selection);
    const prepared = deliveries.handoff.prepare(selection, plan.previewHash, bytes);
    const files = augmentManuscriptHandoff(prepared.files, [{ format: "docx", bytes }], { artifactId, revisionId,
      projectionHash: projection.projectionHash, generatorVersion: "synthetic", layoutVersion: "synthetic" });
    const archive = createManuscriptArchive(files), sentPath = "研究稿件（显示修订）.docx";
    const { wordBytes, ...meta } = readRevisionArchive(archive, sentPath);
    if (!wordBytes) throw Error("missing_word_file");
    const description = { ...meta, archivePath: "test.zip", source: "export", selection };
    expect(() => deliveries.previewHistory({ ...description, trackedInputs: {} })).toThrow();
    const { historyId } = await deliveries.recordHistory(description);
    const origin = { manuscriptId, historyId };
    const receive = (change: string, sentBytes: Uint8Array = wordBytes, path = "研究稿件.docx") => {
      const parts = codec.unzipSync(bytes);
      const xml = Buffer.from(parts["word/document.xml"] ?? []).toString("utf8");
      parts["word/document.xml"] = Buffer.from(xml.replace("The revised description.", change));
      return k.revisionArchive("return", { ...origin, name: "reply.docx", label: change, index: meta.index,
        sentPath: path, sentBytes }, cap, codec.zipSync(parts, { mtime: new Date(2000, 0, 1) }));
    };
    await expect(receive("The alternate description.")).rejects.toThrow("source_changed");
    await receive("The alternate description.", bytes);
    const repeated = await receive("The alternate description.", bytes);
    expect(repeated).toMatchObject({ duplicate: true });
    const cleanPath = "研究稿件（清洁稿）.docx";
    const clean = readRevisionArchive(archive, cleanPath).wordBytes;
    if (!clean) throw Error("missing_clean_file");
    await receive("The other description.", clean, cleanPath);
    const initial = k.manuscriptCollationWorkspace(origin, cap);
    expect(initial.returns).toHaveLength(2);
    expect(initial.complete).toBe(false);
    expect(initial.locations.some(loc => loc.kind === "conflict")).toBe(true);
    const choices = initial.locations.map(loc => ({ locationId: loc.locationId, choice: "manual", text: "clarified" }));
    const request = { ...origin, choices, expectedVersion: 0, localDraftId: draftId, returnIds: initial.returnIds };
    const progress = await k.manuscriptCollationSave(request, cap);
    expect(progress.complete).toBe(true);
    const received = progress.returns[0];
    if (!received) throw Error("missing_return");
    await expect(k.manuscriptCollationOpinion({ ...origin, returnId: received.returnId, paragraphId: "AB12CD34",
      durableId: "A1B2C3D4" }, cap)).rejects.toThrow("relation_mismatch");
    expect(k.manuscriptCollationWorkspace(origin, cap)).toEqual(progress);
    await expect(k.manuscriptCollationSave(request, cap)).rejects.toThrow("stale_revision");
    const subsequent = await k.manuscriptCollationSave({ ...request, choices: [], expectedVersion: 1 }, cap);
    expect(subsequent.complete).toBe(false);
    expect(progress.candidateId).toBeTruthy();
    expect(k.manuscriptCollationWorkspace({ ...origin, candidateId: progress.candidateId }, cap)).toEqual({ ...progress, historical: true });
    expect(() => k.manuscriptCollationWorkspace({ ...origin, candidateId: "unknown" }, cap)).toThrow();
    expect(manuscripts.read({ manuscriptId }).adoption?.revisionId).toBe(next.revisionId);
    expect(() => k.manuscriptCollationWorkspace({ ...origin, manuscriptId: "another-paper" }, cap)).toThrow();
  } finally { await f.close(); }
}, 90_000);

it("includes only the local evidence for unique, retained sentences of a formal merge", () => {
  const local = "Figure 1 reports observations. The group contained 3 records. Same. Same.";
  const final = "Table 1. Figure 1 reports observations. The group contained 2 records. Same.";
  const limit = local.indexOf(" The");
  const evidence = carriedReviewEvidence(local, final, [
    { text: local.slice(0, limit), evidenceIds: ["figure"] },
    { text: "The group contained 3 records.", evidenceIds: ["obsolete"] },
    { text: "Same.", evidenceIds: ["ambiguous"] },
    { text: "observations.", evidenceIds: ["fragment"] },
  ]);
  expect(evidence).toEqual(["figure"]);
});

it("preserves the exact Word baseline, author and disclosure choices across a saved delivery", () => {
  expect(revisionOptions({ ...options, tracked }, true).tracked).toEqual(tracked);
  expect(revisionOptions(options)).toEqual(options);
  for (const invalid of [{ author: "" }, { includeEvidence: "yes" }, { baseRevisionId: "" }, { revisionId: "unexpected" }])
    expect(() => revisionOptions({ ...options, tracked: { ...tracked, ...invalid } })).toThrow();
});

it("keeps each discussion and unit attachment bound to its own adopted reply", () => {
  const other = { ...reply, revisionId: "another-revision" };
  const entries = [...options.entries, { replies: other, matrix: reply, reportIds: [],
    unitsObservations: { responseId: "answered", bindingId: "selection" } }];
  const threads = [{ itemId: "original", replyRevisionId: reply.revisionId, sourceCandidateId: "sent",
    indexCandidateId: "index", indexDigest: "a".repeat(64) }, { itemId: "another", replyRevisionId: other.revisionId }];
  const wordReplies = { mode: "selected_manuscript", author: "Author", threads };
  const input = { ...options, entries, wordReplies };
  expect(revisionOptions(input)).toEqual(input);
  expect(() => revisionOptions({ ...input, entries: options.entries })).toThrow("relation_mismatch");
  expect(() => revisionOptions({ ...input, wordReplies: { ...wordReplies, replyRevisionId: reply.revisionId } })).toThrow();
  expect(() => revisionOptions({ ...input, wordReplies: { ...wordReplies, mode: "append" } })).toThrow();
  expect(() => revisionOptions({ ...input, entries: [{ ...entries[1], unitsObservations: { bindingId: "selection" } }] })).toThrow();
});

it("only accepts a confirmed target range for migration to the selected manuscript", () => {
  const relocation = { itemId: "question", sourceRevisionId: "old", targetRevisionId: "new", blockId: "results",
    start: 3, end: 6, quote: "ABC", confirmed: true };
  const word = { mode: "selected_manuscript", replyRevisionId: reply.revisionId,
    sourceCandidateId: "file", indexCandidateId: "index", indexDigest: "a".repeat(64), relocations: [relocation] };
  expect(revisionOptions({ ...options, wordReplies: word }).wordReplies).toEqual(word);
  for (const invalid of [{ mode: "append", author: "Author" }, { relocations: [{ ...relocation, confirmed: false }] }])
    expect(() => revisionOptions({ ...options, wordReplies: { ...word, ...invalid } })).toThrow();
});

it("recovers only the manuscript review that belongs to the selected draft and drops it after adoption", async () => {
  const f = await agentFixture(false, "Synthetic study");
  try {
    const created = await f.k.manuscriptCreate({ requestId: "collaboration-paper", title: "A", language: "en" }, f.cap);
    const { manuscriptId, draftId, version } = created.manuscript;
    const other = await f.k.manuscriptCreate({ requestId: "other-paper", title: "B", language: "en" }, f.cap);
    const preparation = await f.k.manuscriptPrepareAdoption({ manuscriptId, draftId, previewHash: created.previewHash,
      requestId: "collaboration-review", reason: "Confirm manuscript", target: null }, f.cap);
    const { review } = preparation;
    expect(f.k.manuscriptEditPending({ manuscriptId }, f.cap).items).toMatchObject([{ reviewId: review.id, draftId, version }]);
    expect(f.k.manuscriptEditPending({ manuscriptId: other.manuscript.manuscriptId }, f.cap).items).toEqual([]);
    const effect = review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("missing_effect");
    const receipt = f.k.commitEffect(review.id, review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    await f.k.manuscriptRecordAdoption({ manuscriptId, draftId, receiptId: receipt.id }, f.cap);
    expect(f.k.manuscriptEditPending({ manuscriptId }, f.cap).items).toEqual([]);
  } finally { await f.close(); }
});
