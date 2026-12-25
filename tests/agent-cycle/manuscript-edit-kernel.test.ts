import { expect, it } from "vitest";
import { KernelManuscripts, openResearchDeliberationKernel } from "@sestina/core";
import { KernelManuscriptEdit } from "../../packages/core/src/kernel-manuscript-edit.js";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import type { KernelReview } from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("missing_manuscript_edit_fixture");
  return value;
}

it("follows the exact adopted reply, retaining a different pending local draft and its unselected changes", async () => {
  const f = await agentFixture(false, "这里的新版具体指哪一次？");
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const edits = new KernelManuscriptEdit(f.k.database, f.k.projectId);
    const opinions = new KernelOpinions(f.k.database, f.k.projectId);
    const commit = (review: KernelReview) => {
      const effect = required(review.effectDraft);
      const receipt = f.k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
      return { artifactId: required(receipt.resultingObjects.find(item => item.kind === "artifact")?.id),
        revisionId: required(receipt.resultingObjects.find(item => item.kind === "revision")?.id), receiptId: receipt.id };
    };
    const seed = (await manuscripts.create({ requestId: "reply-seed", title: "对照表版本", language: "zh-CN" })).manuscript;
    const manuscriptId = seed.manuscriptId;
    const section = required(seed.sections.find(row => row.kind === "introduction"));
    const blockId = required(section.blocks[0]).id;
    const otherBlockId = required(seed.sections.find(row => row.kind === "discussion")?.blocks[0]).id;
    const text = "新版仅包含记录一。";
    const before = await manuscripts.save({ manuscriptId, draftId: seed.draftId, requestId: "reply-before",
      edits: [{ blockId, text }, { blockId: otherBlockId, text }] });
    const draftId = before.manuscript.draftId;
    const preparation = await f.k.manuscriptPrepareAdoption({ manuscriptId, draftId, previewHash: before.previewHash,
      requestId: "reply-initial", reason: "采纳初稿", target: null }, f.cap);
    const original = commit(preparation.review);
    const opened = await opinions.open({ requestId: "question", manuscript: { manuscriptId, draftId, ...original },
      comments: [{ sourceRef: required(f.source.sourceRef), start: 0, end: f.source.text.length }] });
    const comment = required(opened.round.comments[0]), itemId = "question-item";
    const structured = { manuscriptId, draftId, ...original, sectionId: section.id, blockId, field: "text" };
    const item = { id: itemId, commentId: comment.id, parentItemId: null, sourceSpan: { start: 0, end: comment.text.length, text: comment.text },
      summary: comment.text, category: "clarification", target: { status: "confirmed", artifactId: original.artifactId,
        revisionId: original.revisionId, start: 0, end: 2, quote: "新版", structured },
      disposition: { kind: "explain", reason: "暂不改文" }, workStatus: "not_started",
      taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] };
    const reply = { id: "answer", itemIds: [itemId], selected: true, text: "这里指第 2 版。第 3 版属于后续分析。",
      status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] };
    const frozen = await opinions.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId,
      requestId: "author-explanation", items: [item], unprocessed: [], responses: [reply] }, "synthetic-user");
    const opinion = { candidateId: opened.roundCandidateId, draftId: frozen.draftId };
    const matrix = commit(await f.k.prepareOpinionMatrix({ ...opinion, requestId: "matrix", reason: "采纳处置" }, f.cap));
    const answer = commit(await f.k.prepareOpinionReplies({ ...opinion, matrix, scope: [itemId],
      requestId: "reply", reason: "采用说明" }, f.cap));
    const local = await manuscripts.save({ manuscriptId, draftId, requestId: "local",
      edits: [{ blockId, text: "新版包含记录一。" }, { blockId: otherBlockId, text: "不应自动合入" }] });
    const locator = { replyRevisionId: answer.revisionId, itemId };
    const workspace = edits.workspace(locator);
    expect(workspace.blocks.filter(row => row.located)).toMatchObject([{ blockId, text, localText: "新版包含记录一。" }]);
    expect(workspace.retainedDraft?.draftId).toBe(local.manuscript.draftId);
    expect(workspace.reply?.disposition).toBe("explain");
    const proposed = { blockId, text: "第 2 版仅包含记录一。", reason: "为读者澄清对照表版本", replySentenceIds: [required(workspace.reply?.sentences[0]).id] };
    const request = { ...locator, manuscriptId, baseDraftId: workspace.baseDraftId, edits: [proposed] };
    expect(() => edits.preview({ ...request, edits: [{ ...proposed, blockId: otherBlockId }] })).toThrow();
    expect(() => edits.preview({ ...request, edits: [{ ...proposed, replySentenceIds: ["unrelated"] }] })).toThrow();
    expect(edits.preview({ ...request, edits: [{ ...proposed, replySentenceIds: [] }] }).ready).toBe(false);
    const saved = await edits.save({ ...request, previewHash: edits.preview(request).previewHash, requestId: "clarify" });
    expect(saved.manuscript.parentDraftId).toBe(draftId);
    expect(saved.manuscript.version).toBe(local.manuscript.version + 1);
    expect(saved.manuscript.sections.flatMap(row => row.blocks).find(row => row.id === otherBlockId)?.text).toBe(text);
    const finalReview = await f.k.manuscriptPrepareAdoption({ manuscriptId, draftId: saved.manuscript.draftId,
      previewHash: saved.previewHash, requestId: "clarification", reason: proposed.reason, target: null }, f.cap);
    const final = commit(finalReview.review);
    expect(final.artifactId).toBe(original.artifactId);
    const restored = edits.workspace(locator);
    expect(restored.history).toMatchObject([{ before: text, after: proposed.text, reply: { replyRevisionId: answer.revisionId,
      dispositionReason: "暂不改文" }, version: { revisionId: final.revisionId } }]);
    expect(restored.versions.find(row => row.draftId === local.manuscript.draftId)?.revisionId).toBeNull();
    const compare = edits.compare({ manuscriptId, beforeDraftId: draftId, afterDraftId: saved.manuscript.draftId });
    expect(compare.blocks.filter(row => row.fields.length).map(row => row.blockId)).toEqual([blockId]);
    expect(opinions.read(opinion).round.items[0]?.disposition).toEqual(item.disposition);
    expect(manuscripts.read({ manuscriptId, draftId: local.manuscript.draftId }).manuscript).toEqual(local.manuscript);
  } finally { await f.close(); }
});

it("saves exactly the previewed local candidate, recovers Review and traces formal versions without rewriting the previous manuscript", async () => {
  const f = await agentFixture(false);
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
    const edits = new KernelManuscriptEdit(f.k.database, f.k.projectId);
    const seed = (await manuscripts.create({ requestId: "seed", title: "回件所依据的论文", language: "zh-CN" })).manuscript;
    const manuscriptId = seed.manuscriptId, blockId = required(seed.sections.find(section => section.kind === "introduction")?.blocks[0]).id;
    const text = "原文保留。甲组只有记录一。";
    const base = await manuscripts.save({ manuscriptId, draftId: seed.draftId, requestId: "before", edits: [{ blockId, text }] });
    const beforeDraftId = base.manuscript.draftId;
    const prior = await f.k.manuscriptPrepareAdoption({ manuscriptId, draftId: beforeDraftId, previewHash: base.previewHash,
      requestId: "first", reason: "初稿", target: null }, f.cap);
    const priorEffect = required(prior.review.effectDraft);
    f.k.commitEffect(prior.review.id, prior.review.version, priorEffect.previewHash, required(priorEffect.authorityCommandId), f.cap);
    const original = edits.workspace({ manuscriptId });
    expect(original.current?.draftId).toBe(beforeDraftId);
    const change = { blockId, text: "原文保留。甲组有记录一。", reason: "去掉没有充分解释的限定词。" };
    const request = { manuscriptId, baseDraftId: beforeDraftId, edits: [change] };
    const preview = edits.preview(request);
    expect(preview.ready).toBe(true);
    expect(preview.edits[0]?.changes).toEqual([{ start: 7, end: 8, before: "只", afterStart: 7, afterEnd: 7, after: "" }]);
    const save = { ...request, requestId: "revision", previewHash: preview.previewHash };
    await expect(edits.save({ ...save, edits: [{ ...change, text: "改过的预览" }] })).rejects.toThrow();
    const saved = await edits.save(save);
    expect(saved.adoption).toBeNull();
    const afterDraftId = saved.manuscript.draftId;
    expect((await edits.save(save)).manuscript.draftId).toEqual(afterDraftId);
    await expect(edits.save({ ...save, edits: [{ ...change, reason: "另一个原因" }] })).rejects.toThrow();
    expect(() => edits.preview(request)).toThrow();
    expect(edits.compare({ manuscriptId, beforeDraftId, afterDraftId }).blocks.filter(row => row.fields.length)).toMatchObject([
      { blockId, fields: ["text"], history: [{ reason: change.reason, version: { revisionId: null } }] },
    ]);
    const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId, draftId: afterDraftId, previewHash: saved.previewHash,
      requestId: "next", reason: change.reason, target: null }, f.cap);
    expect(edits.workspace({ manuscriptId }).pendingReview?.reviewId).toBe(prepared.review.id);
    const effect = required(prepared.review.effectDraft);
    f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, required(effect.authorityCommandId), f.cap);
    const final = edits.workspace({ manuscriptId });
    expect(final.current?.artifactId).toBe(original.current?.artifactId);
    expect(final.current?.revisionId).not.toBe(original.current?.revisionId);
    expect(final.history).toMatchObject([{ reason: change.reason, version: final.current, before: text, after: change.text }]);
    expect(manuscripts.read({ manuscriptId, draftId: beforeDraftId }).manuscript).toEqual(base.manuscript);
    const reopened = await openResearchDeliberationKernel(f.root, { ...f.options, readOnly: true });
    try {
      expect(new KernelManuscriptEdit(reopened.database, reopened.projectId).workspace({ manuscriptId }).history).toEqual(final.history);
    } finally { reopened.close(); }
  } finally { await f.close(); }
});
