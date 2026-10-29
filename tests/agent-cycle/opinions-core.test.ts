import { strict as assert } from "node:assert";
import { expect, it } from "vitest";
import { openResearchDeliberationKernel, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { ToolBroker } from "@sestina/application";
import { KernelMaterials } from "../../packages/core/src/kernel-materials.js";
import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { KernelManuscripts } from "../../packages/core/src/kernel-manuscripts.js";
import { KernelManuscriptHandoff } from "../../packages/core/src/kernel-manuscript-handoff.js";
import { applyExactUtf8Patches, assertExpressionOnly } from "../../packages/core/src/kernel-material-revisions.js";
import { decodeOpinionRevisionPreview, decodeOpinionWorkspace } from "../../apps/research-room/client/src/api/opinions-dto.js";
import { agentFixture } from "./agent-fixture.js";

function required<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw Error(`fixture_value_missing:${label}`);
  return value;
}

it("applies an opinion edit to the exact adopted structured manuscript block through KernelManuscripts", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({
      requestId: "structured-opinion-adoption-seed", title: "Structured opinion", language: "en",
    });
    const section = created.manuscript.sections.find((row) => row.kind === "abstract");
    const block = section?.blocks[0];
    if (!section || !block) throw Error("structured_opinion_abstract_missing");
    const baseText = "The sample contained 10 observations.";
    const authored = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "structured-opinion-seed-text", edits: [{ blockId: block.id, text: baseText }] });
    const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId,
      previewHash: authored.previewHash, requestId: "structured-opinion-seed-review", reason: "Register synthetic manuscript baseline.", target: null }, f.cap);
    const effect = prepared.review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("structured_opinion_seed_effect_missing");
    const receipt = f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const adopted = await f.k.manuscriptRecordAdoption({ manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId,
      receiptId: receipt.id }, f.cap);
    const target = { manuscriptId: adopted.manuscript.manuscriptId, draftId: adopted.manuscript.draftId,
      artifactId: adopted.adoption?.artifactId, revisionId: adopted.adoption?.revisionId, receiptId: adopted.adoption?.receiptId,
      sectionId: section.id, blockId: block.id, field: "text", start: baseText.indexOf("10"), end: baseText.indexOf("10") + 2, quote: "10" };
    if (!target.artifactId || !target.revisionId || !target.receiptId) throw Error("structured_opinion_adoption_missing");
    const api = manuscripts as unknown as {
      inspectOpinionTarget(input: unknown): { target: { blockDigest: string }; current: { draftId: string; value: string } };
      saveOpinionEdits(input: unknown): Promise<{ read: { manuscript: { draftId: string; sections: typeof authored.manuscript.sections } } }>;
    };
    const inspected = api.inspectOpinionTarget({ ...target, end: target.end, quote: "10" });
    expect(inspected.current.value.slice(target.start, target.end)).toBe("10");
    expect(inspected.target.blockDigest).toMatch(/^[a-f0-9]{64}$/);
    const result = await api.saveOpinionEdits({ manuscriptId: adopted.manuscript.manuscriptId, baseDraftId: adopted.manuscript.draftId,
      expectedDraftId: adopted.manuscript.draftId, requestId: "structured-opinion-selected-edit", edits: [{ ...target,
        blockDigest: inspected.target.blockDigest, original: "10", replacement: "12", itemIds: ["opinion-1"], editId: "edit-1" }] });
    const saved = result.read.manuscript.sections.flatMap((row) => row.blocks).find((row) => row.id === block.id);
    expect(result.read.manuscript.draftId).not.toBe(adopted.manuscript.draftId);
    expect(saved?.text).toBe("The sample contained 12 observations.");
    expect(result.read.manuscript.sections.flatMap((row) => row.blocks).find((row) => row.id !== block.id)?.text)
      .toBe(authored.manuscript.sections.flatMap((row) => row.blocks).find((row) => row.id !== block.id)?.text);
  } finally { await f.close(); }
});

it("recompares a structured opinion against the adopted head, preserves sibling drafts, and exposes same-block conflicts", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({
      requestId: "structured-opinion-head-seed", title: "Structured opinion head", language: "en",
    });
    const abstract = created.manuscript.sections.find((row) => row.kind === "abstract")?.blocks[0],
      introduction = created.manuscript.sections.find((row) => row.kind === "introduction")?.blocks[0];
    if (!abstract || !introduction) throw Error("structured_opinion_head_blocks_missing");
    const baselineText = "The observed association appears in the sample.";
    const baselineDraft = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "structured-opinion-head-baseline", edits: [{ blockId: abstract.id, text: baselineText }, { blockId: introduction.id, text: "Baseline introduction." }] });
    const adopt = async (read: typeof baselineDraft, requestId: string) => {
      const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId,
        previewHash: read.previewHash, requestId, reason: "Review a synthetic structured opinion head advance.", target: null }, f.cap),
        effect = prepared.review.effectDraft;
      if (!effect?.authorityCommandId) throw Error("structured_opinion_head_effect_missing");
      const receipt = f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, effect.authorityCommandId, f.cap);
      return f.k.manuscriptRecordAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId, receiptId: receipt.id }, f.cap);
    };
    const baseline = await adopt(baselineDraft, "structured-opinion-head-adopt-baseline"), baselineAdoption = required(baseline.adoption, "structured-opinion-head-baseline-adoption");
    const sibling = await manuscripts.save({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
      requestId: "structured-opinion-head-sibling", edits: [{ blockId: introduction.id, text: "Unselected sibling exploration." }] });
    const localHeadDraft = await manuscripts.save({ manuscriptId: baseline.manuscript.manuscriptId, draftId: baseline.manuscript.draftId,
      requestId: "structured-opinion-head-local", edits: [{ blockId: introduction.id, text: "Separately adopted local introduction." }] });
    const localHead = await adopt(localHeadDraft, "structured-opinion-head-adopt-local"), localAdoption = required(localHead.adoption, "structured-opinion-head-local-adoption");
    const api = manuscripts as unknown as {
      inspectOpinionTarget(input: unknown): { target: { blockDigest: string } };
      previewOpinionEdits(input: unknown): { document: typeof baseline.manuscript; conflicts: readonly { editId: string; base: string; current: string; proposed: string }[] };
      saveOpinionEdits(input: unknown): Promise<{ read: { manuscript: typeof baseline.manuscript } }>;
    };
    const targetStart = baselineText.indexOf("association"), inspected = api.inspectOpinionTarget({ manuscriptId: baseline.manuscript.manuscriptId,
      draftId: baseline.manuscript.draftId, artifactId: baselineAdoption.artifactId, revisionId: baselineAdoption.revisionId,
      receiptId: baselineAdoption.receiptId, sectionId: baseline.manuscript.sections.find((row) => row.blocks.some((block) => block.id === abstract.id))?.id,
      blockId: abstract.id, field: "text", start: targetStart, end: targetStart + "association".length, quote: "association" });
    const edit = { editId: "opn_edit_rebased-target", itemIds: ["opn_item_rebased-target"], manuscriptId: baseline.manuscript.manuscriptId,
      draftId: baseline.manuscript.draftId, artifactId: baselineAdoption.artifactId, revisionId: baselineAdoption.revisionId, receiptId: baselineAdoption.receiptId,
      sectionId: baseline.manuscript.sections.find((row) => row.blocks.some((block) => block.id === abstract.id))?.id, blockId: abstract.id, field: "text",
      blockDigest: inspected.target.blockDigest, start: targetStart, end: targetStart + "association".length, quote: "association", original: "association",
      replacement: "relationship" };
    const baseInput = { manuscriptId: baseline.manuscript.manuscriptId, baseDraftId: baseline.manuscript.draftId,
      expectedDraftId: localHead.manuscript.draftId, requestId: "structured-opinion-head-rebased-save", edits: [edit] };
    const preview = api.previewOpinionEdits(baseInput);
    expect(preview.conflicts).toEqual([]);
    const proposedIntro = preview.document.sections.flatMap((row) => row.blocks).find((block) => block.id === introduction.id)?.text;
    expect(proposedIntro).toBe("Separately adopted local introduction.");
    const saved = await api.saveOpinionEdits(baseInput);
    expect(saved.read.manuscript.parentDraftId).toBe(localHead.manuscript.draftId);
    expect(saved.read.manuscript.sections.flatMap((row) => row.blocks).find((block) => block.id === abstract.id)?.text)
      .toBe("The observed relationship appears in the sample.");
    expect(saved.read.manuscript.sections.flatMap((row) => row.blocks).find((block) => block.id === introduction.id)?.text)
      .toBe("Separately adopted local introduction.");
    expect(manuscripts.read({ manuscriptId: baseline.manuscript.manuscriptId, draftId: sibling.manuscript.draftId }).manuscript.sections
      .flatMap((row) => row.blocks).find((block) => block.id === introduction.id)?.text).toBe("Unselected sibling exploration.");

    const conflictingDraft = await manuscripts.save({ manuscriptId: localHead.manuscript.manuscriptId, draftId: localHead.manuscript.draftId,
      requestId: "structured-opinion-head-same-block-change", edits: [{ blockId: abstract.id, text: "The observed link appears in the sample." }] });
    const conflictingHead = await adopt(conflictingDraft, "structured-opinion-head-adopt-same-block-change"),
      conflicts = api.previewOpinionEdits({ ...baseInput, expectedDraftId: conflictingHead.manuscript.draftId, requestId: "structured-opinion-head-conflict-preview" }).conflicts;
    expect(conflicts).toEqual([expect.objectContaining({ editId: edit.editId, base: "association", current: "The observed link appears in the sample.", proposed: "relationship" })]);
    await expect(api.saveOpinionEdits({ ...baseInput, expectedDraftId: conflictingHead.manuscript.draftId,
      requestId: "structured-opinion-head-conflict-save" })).rejects.toThrow("revision_baseline_changed");
    expect(localAdoption.receiptId).not.toBe(baselineAdoption.receiptId);
  } finally { await f.close(); }
});

it("confirms a structured opinion target through the Kernel and persists its exact block digest", async () => {
  const f = await agentFixture();
  try {
    const manuscripts = new KernelManuscripts(f.k.database, f.k.projectId), created = await manuscripts.create({
      requestId: "structured-opinion-target-seed", title: "Structured opinion target", language: "en",
    });
    const section = created.manuscript.sections.find((row) => row.kind === "abstract"), block = section?.blocks[0];
    if (!section || !block) throw Error("structured_opinion_target_missing");
    const text = "The review should explain the observed association.";
    const edited = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "structured-opinion-target-text", edits: [{ blockId: block.id, text }] });
    const prepared = await f.k.manuscriptPrepareAdoption({ manuscriptId: edited.manuscript.manuscriptId, draftId: edited.manuscript.draftId,
      previewHash: edited.previewHash, requestId: "structured-opinion-target-review", reason: "Adopt synthetic target text.", target: null }, f.cap);
    const effect = prepared.review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("structured_opinion_target_effect_missing");
    const receipt = f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, effect.authorityCommandId, f.cap);
    const adopted = await f.k.manuscriptRecordAdoption({ manuscriptId: edited.manuscript.manuscriptId, draftId: edited.manuscript.draftId,
      receiptId: receipt.id }, f.cap);
    const initialAdoption = required(adopted.adoption, "structured-opinion-target-adoption"),
      source = f.k.readMaterialSource({ artifactId: initialAdoption.artifactId, revisionId: initialAdoption.revisionId }, f.cap);
    const fragment = source.fragments[0];
    if (!fragment) throw Error("structured_opinion_target_source_missing");
    const commentSource = f.k.readMaterialSource({ artifactId: initialAdoption.artifactId, revisionId: initialAdoption.revisionId,
      fragmentId: fragment.id }, f.cap);
    const commentSourceRef = required(commentSource.sourceRef, "structured-opinion-target-source-ref");
    const comment = commentSource.text.slice(0, Math.min(20, commentSource.text.length)), commentStart = 0;
    if (!comment) throw Error("structured_opinion_target_comment_text_missing");
    const opened = await f.k.opinionOpen({ requestId: "structured-opinion-target-open", manuscript: {
      artifactId: initialAdoption.artifactId, revisionId: initialAdoption.revisionId,
      manuscriptId: adopted.manuscript.manuscriptId, draftId: adopted.manuscript.draftId, receiptId: initialAdoption.receiptId,
    }, comments: [{ sourceRef: commentSourceRef, start: commentStart, end: commentStart + comment.length }] }, f.cap);
    const openedComment = opened.round.comments[0];
    if (!openedComment) throw Error("structured_opinion_comment_missing");
    const start = text.indexOf("observed association"), otherStart = text.indexOf("review");
    const item = { id: "structured-opinion-target-item", commentId: openedComment.id, parentItemId: null,
      sourceSpan: { start: 0, end: comment.length, text: comment }, summary: "Clarify the scope", category: "clarification",
      target: { status: "confirmed", artifactId: initialAdoption.artifactId, revisionId: initialAdoption.revisionId,
        start, end: start + "observed association".length, quote: "observed association", structured: {
          manuscriptId: adopted.manuscript.manuscriptId, draftId: adopted.manuscript.draftId, artifactId: initialAdoption.artifactId,
          revisionId: initialAdoption.revisionId, receiptId: initialAdoption.receiptId, sectionId: section.id, blockId: block.id, field: "text",
        } }, disposition: { kind: "adopt", reason: "Make the scope explicit." }, workStatus: "not_started", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] };
    const otherItem = { ...item, id: "structured-opinion-target-item-two", summary: "Clarify the discussion subject", target: {
      ...item.target, start: otherStart, end: otherStart + "review".length, quote: "review" }, disposition: { kind: "adopt", reason: "Clarify the same change's scope." } };
    const saved = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId, requestId: "structured-opinion-target-save",
      items: [item, otherItem], unprocessed: [], responses: [] }, f.cap);
    const confirmed = saved.round.items[0]?.target;
    expect(confirmed?.status).toBe("confirmed");
    if (confirmed?.status !== "confirmed" || !confirmed.structured) throw Error("structured_opinion_target_not_confirmed");
    expect(confirmed.structured.blockDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(confirmed.structured.blockId).toBe(block.id);

    const revisionBase = f.k.opinionRevision({ candidateId: opened.roundCandidateId, opinionDraftId: saved.draftId, itemIds: [item.id, otherItem.id] }, f.cap);
    expect(revisionBase.structured).toBeDefined();
    expect(decodeOpinionRevisionPreview(revisionBase).manuscriptDraft).toBeUndefined();
    const proposed = "reported association", sharedStart = text.indexOf("should explain"), firstWordStart = text.indexOf("The"),
      structured = { manuscriptId: adopted.manuscript.manuscriptId, draftId: adopted.manuscript.draftId, artifactId: initialAdoption.artifactId,
        revisionId: initialAdoption.revisionId, receiptId: initialAdoption.receiptId, sectionId: section.id, blockId: block.id, field: "text" };
    const revisionDraft = await f.k.saveOpinionRevision({ candidateId: opened.roundCandidateId, opinionDraftId: saved.draftId,
      expectedRevisionDraftId: null, requestId: "structured-opinion-target-revision-draft", itemIds: [item.id, otherItem.id],
      edits: [
        ...revisionBase.edits.map((edit) => edit.itemIds.includes(item.id)
          ? { ...edit, selected: true, replacement: proposed, reason: "Clarify the wording without changing the study claim." }
          : { ...edit, selected: false, replacement: edit.original }),
        { id: "opn_edit_shared-test", itemIds: [item.id, otherItem.id], start: sharedStart, end: sharedStart + "should explain".length, original: "should explain",
          replacement: "must describe", selected: true, reason: "Apply one author-selected wording change to both linked opinions.", structured },
        { id: "opn_edit_one-item-test", itemIds: [item.id], start: firstWordStart, end: firstWordStart + "The".length, original: "The",
          replacement: "This", selected: true, reason: "Make a separate edit for the first opinion.", structured },
      ] }, f.cap);
    expect(revisionDraft.conflict).toBe(false);
    expect("structuredPreview" in revisionDraft ? revisionDraft.structuredPreview.proposed : undefined).toBeDefined();
    expect(decodeOpinionRevisionPreview(revisionDraft).structuredPreview?.document.manuscriptId).toBe(adopted.manuscript.manuscriptId);
    const savedManuscriptDraft = revisionDraft.structured?.savedManuscriptDraft;
    if (!savedManuscriptDraft) throw Error("structured_opinion_saved_manuscript_missing");
    const savedManuscriptRead = manuscripts.read({ manuscriptId: adopted.manuscript.manuscriptId, draftId: savedManuscriptDraft.draftId });
    expect(decodeOpinionRevisionPreview(revisionDraft).manuscriptDraft).toEqual({
      manuscriptId: savedManuscriptRead.manuscript.manuscriptId,
      draftId: savedManuscriptRead.manuscript.draftId,
      previewHash: savedManuscriptRead.previewHash,
    });
    const review = await f.k.prepareOpinionRevision({ candidateId: opened.roundCandidateId, opinionDraftId: saved.draftId,
      revisionDraftId: revisionDraft.draftId, itemIds: [item.id, otherItem.id], previewHash: revisionDraft.previewHash,
      requestId: "structured-opinion-target-review", reason: "Review the selected structured manuscript edit." }, f.cap);
    const revisionEffect = review.effectDraft;
    if (!revisionEffect?.authorityCommandId) throw Error("structured_opinion_revision_effect_missing");
    expect(revisionEffect.payload).toMatchObject({ kind: "append_revision", artifactId: initialAdoption.artifactId });
    const revisionReceipt = f.k.commitEffect(review.id, review.version, revisionEffect.previewHash, revisionEffect.authorityCommandId, f.cap);
    const adoptedRevisionId = revisionReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    if (!adoptedRevisionId) throw Error("structured_opinion_revision_receipt_missing");
    await f.k.recordOpinionRevisionAdoption(revisionReceipt, f.cap);
    const linked = f.k.opinionRead({ candidateId: opened.roundCandidateId }, f.cap);
    expect(decodeOpinionWorkspace(linked).round.items.find((row) => row.id === item.id)?.target).toMatchObject({ status: "confirmed", quote: proposed });
    const linkedItem = linked.round.items.find((row) => row.id === item.id), otherLinkedItem = linked.round.items.find((row) => row.id === otherItem.id), linkedChange = linkedItem?.changes.at(-1);
    expect(linkedChange).toMatchObject({ artifactId: initialAdoption.artifactId, baseRevisionId: initialAdoption.revisionId,
      newRevisionId: adoptedRevisionId, receiptId: revisionReceipt.id, itemIds: [item.id, otherItem.id] });
    expect(otherLinkedItem?.changes.at(-1)).toEqual(linkedChange);
    expect(linkedChange?.structuredTargets).toHaveLength(3);
    expect(linkedChange?.structuredTargets).toEqual(expect.arrayContaining([expect.objectContaining({
      sectionId: section.id, blockId: block.id, field: "text", before: "observed association", after: proposed, itemIds: [item.id],
    })]));
    const adoptedRevision = manuscripts.read({ manuscriptId: adopted.manuscript.manuscriptId, draftId: savedManuscriptDraft.draftId });
    expect(adoptedRevision.adoption).toMatchObject({ artifactId: initialAdoption.artifactId, revisionId: adoptedRevisionId, receiptId: revisionReceipt.id });
    expect(adoptedRevision.manuscript.sections.flatMap((row) => row.blocks).find((row) => row.id === block.id)?.text)
      .toBe("This review must describe the reported association.");
    await f.k.recordOpinionRevisionAdoption(revisionReceipt, f.cap);
    expect(f.k.opinionRead({ candidateId: opened.roundCandidateId }, f.cap).round.items.find((row) => row.id === item.id)?.changes).toHaveLength(1);
    expect(f.k.opinionRead({ candidateId: opened.roundCandidateId }, f.cap).round.items.find((row) => row.id === otherItem.id)?.changes).toHaveLength(1);
    const linkedTip = f.k.opinionRead({ candidateId: opened.roundCandidateId }, f.cap);
    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: linkedTip.draftId,
      requestId: "structured-opinion-target-matrix", reason: "Prepare replies to the adopted wording." }, f.cap);
    const matrixEffect = matrixReview.effectDraft;
    if (!matrixEffect?.authorityCommandId) throw Error("structured_opinion_matrix_effect_missing");
    const matrixReceipt = f.k.commitEffect(matrixReview.id, matrixReview.version, matrixEffect.previewHash, matrixEffect.authorityCommandId, f.cap);
    const matrixArtifactId = matrixReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id,
      matrixRevisionId = matrixReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    if (!matrixArtifactId || !matrixRevisionId) throw Error("structured_opinion_matrix_receipt_missing");
    const replyInput = new KernelOpinions(f.k.database, f.k.projectId).replyInput({ candidateId: opened.roundCandidateId, draftId: linkedTip.draftId,
      matrix: { artifactId: matrixArtifactId, revisionId: matrixRevisionId, receiptId: matrixReceipt.id }, scope: [item.id], evidenceRefs: [], selectedResults: [], confirmed: true });
    const replyItems = replyInput.workflow.config.items as { comment?: { text: string }; target: unknown; changes: { structuredTargets?: unknown[] }[] }[], replyItem = replyItems[0];
    expect(replyItem?.comment?.text).toBe(comment);
    expect(replyItem?.target).toMatchObject({ status: "confirmed", quote: proposed, structured: { revisionId: adoptedRevisionId, receiptId: revisionReceipt.id } });
    expect(replyItem?.changes[0]?.structuredTargets).toContainEqual(expect.objectContaining({ itemIds: [item.id], before: "observed association", after: proposed }));
    expect(replyInput.materials).toEqual(expect.arrayContaining([expect.objectContaining({ artifactId: initialAdoption.artifactId, revisionId: adoptedRevisionId })]));

    const response = { id: "delivery-structured-response", itemIds: [item.id], selected: true, text: "The wording was revised.",
      status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] };
    const withResponse = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: linkedTip.draftId,
      requestId: "structured-delivery-response", items: linkedTip.round.items, unprocessed: linkedTip.round.unprocessed, responses: [response] }, f.cap);
    const matrix = { artifactId: matrixArtifactId, revisionId: matrixRevisionId, receiptId: matrixReceipt.id };
    const repliesReview = await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: withResponse.draftId,
      matrix, scope: [item.id], requestId: "structured-delivery-reply", reason: "Adopt the scoped response." }, f.cap);
    const repliesEffect = required(repliesReview.effectDraft, "structured-delivery-reply-effect");
    const repliesReceipt = f.k.commitEffect(repliesReview.id, repliesReview.version, repliesEffect.previewHash,
      required(repliesEffect.authorityCommandId, "structured-delivery-reply-command"), f.cap);
    const replies = { artifactId: required(repliesReceipt.resultingObjects.find(object => object.kind === "artifact")?.id, "structured-delivery-reply-artifact"),
      revisionId: required(repliesReceipt.resultingObjects.find(object => object.kind === "revision")?.id, "structured-delivery-reply-revision"), receiptId: repliesReceipt.id };
    const handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId), delivery = { replies, matrix, reportIds: [] };
    const beforeChange = { manuscriptId: adopted.manuscript.manuscriptId, draftId: adopted.manuscript.draftId,
      artifactId: initialAdoption.artifactId, revisionId: initialAdoption.revisionId, attachments: [], revisionDelivery: delivery };
    expect(() => handoff.preview(beforeChange)).toThrow("revision_delivery_manuscript_mismatch");
    const correct = { ...beforeChange, draftId: savedManuscriptDraft.draftId, revisionId: adoptedRevisionId };
    expect(handoff.preview(correct).revisionDelivery?.changeStatuses).toContainEqual(expect.objectContaining({
      itemId: item.id, revisionId: adoptedRevisionId, status: "applicable" }));
    const changed = await manuscripts.save({ manuscriptId: correct.manuscriptId, draftId: correct.draftId,
      requestId: "structured-delivery-altered", edits: [{ blockId: block.id, text: "The author removed the previously adopted wording." }] });
    const changedReview = await f.k.manuscriptPrepareAdoption({ manuscriptId: correct.manuscriptId, draftId: changed.manuscript.draftId,
      previewHash: changed.previewHash, requestId: "structured-delivery-altered-review", reason: "Adopt changed wording", target: null }, f.cap);
    const changedEffect = required(changedReview.review.effectDraft, "structured-delivery-altered-effect");
    const changedReceipt = f.k.commitEffect(changedReview.review.id, changedReview.review.version, changedEffect.previewHash,
      required(changedEffect.authorityCommandId, "structured-delivery-altered-command"), f.cap);
    const changedAdoption = await f.k.manuscriptRecordAdoption({ manuscriptId: correct.manuscriptId,
      draftId: changed.manuscript.draftId, receiptId: changedReceipt.id }, f.cap);
    expect(() => handoff.preview({ ...correct, draftId: changed.manuscript.draftId,
      revisionId: required(changedAdoption.adoption, "structured-delivery-altered-adoption").revisionId })).toThrow("revision_delivery_manuscript_mismatch");
  } finally { await f.close(); }
});

it("keeps an opinion round, adopted matrix and scoped replies across reopen and retries", async () => {
  const f = await agentFixture(true, "A survey observed a correlation in 120 participants; no causal inference is available.", "Opinion source.md");
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const source = f.source, sourceRef=source.sourceRef, revisionQuote = "observed a correlation",
      targetStart = source.text.indexOf(revisionQuote);
    assert(targetStart >= 0 && sourceRef);
    const comment = "Please clarify the wording.";
    const commentCandidate = await f.k.intakeMaterial({ requestId: "opinion-reviewer-comment-source", name: "Reviewer comment.txt", mode: "text", text: comment }, f.cap);
    let commentReview = f.k.createReview("Register synthetic reviewer comment", f.cap);
    commentReview = await f.k.skipAssessment(commentReview.id, commentReview.version, f.cap);
    commentReview = f.k.prepareEffect(commentReview.id, commentReview.version,
      { kind: "register_material", candidateId: commentCandidate.id, reason: "Synthetic reviewer comment" }, f.cap);
    const commentEffect = commentReview.effectDraft;
    assert(commentEffect?.authorityCommandId);
    const commentReceipt = f.k.commitEffect(commentReview.id, commentReview.version, commentEffect.previewHash, commentEffect.authorityCommandId, f.cap);
    const commentArtifactId = commentReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    assert(commentArtifactId);
    const registeredCommentArtifact = f.k.materials(f.cap).artifacts.find((artifact) => artifact.id === commentArtifactId);
    assert(registeredCommentArtifact?.activeRevisionId);
    const commentMaterial = f.k.readMaterialSource({ artifactId: registeredCommentArtifact.id, revisionId: registeredCommentArtifact.activeRevisionId }, f.cap);
    const commentFragment = commentMaterial.fragments[0];
    assert(commentFragment);
    const commentSource = f.k.readMaterialSource({ artifactId: registeredCommentArtifact.id, revisionId: registeredCommentArtifact.activeRevisionId, fragmentId: commentFragment.id }, f.cap);
    assert(commentSource.sourceRef);
    const opened = await f.k.opinionOpen({
      requestId: "opinion-round-core-open",
      manuscript: { artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId },
      comments: [{ sourceRef: commentSource.sourceRef, start: 0, end: comment.length, author: "Synthetic reviewer" }],
    }, f.cap);
    const openedComment=opened.round.comments[0];
    assert(openedComment);
    const item = {
      id: "opinion_item_core_1", commentId: openedComment.id, parentItemId: null,
      sourceSpan: { start: 0, end: comment.length, text: comment }, summary: "Clarify wording",
      category: "clarification", target: { status: "confirmed", artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId,
        fragmentId: sourceRef.fragmentId, start: targetStart, end: targetStart + revisionQuote.length, quote: revisionQuote },
      disposition: { kind: "adopt", reason: "Clarify the wording while retaining the observational scope." },
      workStatus: "not_started", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [],
    };
    const saved = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId,
      requestId: "opinion-round-core-item-save", items: [item], unprocessed: [], responses: [] }, f.cap);
    expect(saved.round.comments[0]?.text).toBe(comment);
    expect(saved.round.items[0]?.disposition.kind).toBe("adopt");

    const revisionBase = f.k.opinionRevision({ candidateId: opened.roundCandidateId, opinionDraftId: saved.draftId, itemIds: [item.id] }, f.cap);
    expect(revisionBase.edits).toHaveLength(1);
    expect(revisionBase.edits[0]?.original).toBe(revisionQuote);
    assertExpressionOnly(revisionBase.before, revisionBase.before.replace(revisionQuote, "recorded a correlation"));
    const previewPatch = applyExactUtf8Patches(revisionBase.before, Buffer.from(revisionBase.before), revisionBase.edits.map((edit) => ({ ...edit, replacement: "recorded a correlation" })));
    expect(previewPatch.after).toBe(revisionBase.before.replace(revisionQuote, "recorded a correlation"));
    const revisionDraft = await f.k.saveOpinionRevision({ candidateId: opened.roundCandidateId, opinionDraftId: saved.draftId,
      expectedRevisionDraftId: null, requestId: "opinion-round-core-revision-draft", itemIds: [item.id],
      edits: revisionBase.edits.map((edit) => ({ ...edit, selected: true, replacement: "reported a correlation", reason: "Clarify wording only." })) }, f.cap);
    expect(revisionDraft.after).toBe(source.text.replace(revisionQuote, "reported a correlation"));
    const revisionReview = await f.k.prepareOpinionRevision({ candidateId: opened.roundCandidateId, opinionDraftId: saved.draftId,
      revisionDraftId: revisionDraft.draftId, itemIds: [item.id], previewHash: revisionDraft.previewHash,
      requestId: "opinion-round-core-revision-review", reason: "Adopt the author-edited exact expression change." }, f.cap);
    const revisionEffect = revisionReview.effectDraft;
    assert(revisionEffect?.authorityCommandId);
    expect((revisionEffect.payload as { kind?: unknown }).kind).toBe("append_revision");
    const revisionReceipt = f.k.commitEffect(revisionReview.id, revisionReview.version, revisionEffect.previewHash,
      revisionEffect.authorityCommandId, f.cap);
    const adoptedRevisionId = revisionReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(adoptedRevisionId);
    const opinions = new KernelOpinions(f.k.database, f.k.projectId);
    const adopted = await opinions.recordAdoptedRevisionFromReceipt({ artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId, receiptId: revisionReceipt.id });
    assert(adopted);
    const adoptedChange = adopted.round.items[0]?.changes[0];
    assert(adoptedChange);
    expect(adoptedChange).toMatchObject({ baseRevisionId: sourceRef.revisionId, newRevisionId: adoptedRevisionId, receiptId: revisionReceipt.id });
    expect(adoptedChange.afterRefs).toHaveLength(1);
    const repeatedAdoption = await opinions.recordAdoptedRevisionFromReceipt({ artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId, receiptId: revisionReceipt.id });
    expect(repeatedAdoption?.draftId).toBe(adopted.draftId);

    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: adopted.draftId,
      requestId: "opinion-round-core-matrix", reason: "Preserve the author's disposition." }, f.cap);
    const matrixEffect = matrixReview.effectDraft;
    assert(matrixEffect?.authorityCommandId);
    expect(matrixEffect.payload).toMatchObject({ kind: "register_material" });
    const matrixReceipt = f.k.commitEffect(matrixReview.id, matrixReview.version, matrixEffect.previewHash,
      matrixEffect.authorityCommandId, f.cap);
    const matrixArtifactId = matrixReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    const matrixRevisionId = matrixReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(matrixArtifactId && matrixRevisionId);

    const response = { id: "opinion_response_core_1", itemIds: [item.id], selected: true,
      text: "The author accepts a wording clarification while keeping the observational scope.",
      status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] };
    const secondaryResponse = { ...response, id: "opinion_response_core_2", selected: false,
      text: "A separate unselected response draft." };
    const withResponse = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: adopted.draftId,
      requestId: "opinion-round-core-response-save", items: adopted.round.items, unprocessed: [], responses: [response, secondaryResponse] }, f.cap);
    const originalResponse = withResponse.round.responses[0];
    const originalSecondaryResponse = withResponse.round.responses[1];
    assert(originalResponse && originalSecondaryResponse && adoptedChange);
    const boundText = "The author accepts a wording clarification while keeping the observational scope.";
    const boundResponse = { ...originalResponse, text: boundText, status: "verified" as const, claimBindings: [
      { id: "synthetic_adopted_revision_binding", kind: "revision" as const, referenceId: adoptedChange.id,
        start: 0, end: 18, text: boundText.slice(0, 18) },
    ], unverifiedClaims: [] };
    const seededRound = { ...withResponse.round, version: withResponse.round.version + 1, previousDraftId: withResponse.draftId,
      responses: [boundResponse, originalSecondaryResponse] };
    const seededSnapshot = await new KernelMaterials(f.k.database, f.k.projectId).intake({ requestId: "opinions:test-seed-bound-response",
      name: "Bound response test snapshot.json", mode: "text", text: JSON.stringify({ format: "sestina-opinion-round-snapshot", schemaVersion: "1.0.0",
        projectId: f.k.projectId, roundCandidateId: opened.roundCandidateId, round: seededRound }), derivedFromCandidateIds: [withResponse.draftId] });
    const authorEdited = { ...boundResponse, text: "The author revised the wording and retained the observational scope." };
    const editedResponseRound = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: seededSnapshot.id,
      requestId: "opinion-round-core-edit-bound-response", items: seededRound.items, unprocessed: seededRound.unprocessed,
      responses: [authorEdited, originalSecondaryResponse] }, f.cap);
    expect(editedResponseRound.round.responses[0]?.text).toBe(authorEdited.text);
    expect(editedResponseRound.round.responses[0]?.claimBindings).toEqual([]);
    expect(editedResponseRound.round.responses[0]?.status).toBe("needs_calibration");
    expect(editedResponseRound.round.responses[0]?.unverifiedClaims).toContain("Author-edited text requires claim calibration; completion statements must be checked again.");
    const editedAfterApply = editedResponseRound;
    const matrix = { artifactId: matrixArtifactId, revisionId: matrixRevisionId, receiptId: matrixReceipt.id };
    const replyReview = await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: editedAfterApply.draftId,
      matrix, scope: [item.id], requestId: "opinion-round-core-replies", reason: "Save the author's point-by-point response." }, f.cap);
    const replyEffect = replyReview.effectDraft;
    assert(replyEffect?.authorityCommandId);
    const replyReceipt = f.k.commitEffect(replyReview.id, replyReview.version, replyEffect.previewHash,
      replyEffect.authorityCommandId, f.cap);
    expect(replyReceipt.effectKind).toBe("register_material");
    expect((await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: editedAfterApply.draftId,
      matrix, scope: [item.id], requestId: "opinion-round-core-replies", reason: "Save the author's point-by-point response." }, f.cap)).id).toBe(replyReview.id);

    const currentManuscript = f.k.readMaterialSource({ artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId }, f.cap);
    const currentFragment = currentManuscript.fragments.find((fragment) => fragment.id === sourceRef.fragmentId);
    assert(currentFragment);
    const currentSource = f.k.readMaterialSource({ artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId, fragmentId: currentFragment.id }, f.cap);
    const currentQuote = "reported a correlation", currentStart = currentSource.text.indexOf(currentQuote);
    assert(currentStart >= 0);
    const confirmedTarget = { status: "confirmed" as const, artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId,
      fragmentId: currentFragment.id, start: currentStart, end: currentStart + currentQuote.length, quote: currentQuote };
    const forgedItems = editedAfterApply.round.items.map((row) => row.id === item.id ? { ...row, target: confirmedTarget } : row);
    await expect(f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: editedAfterApply.draftId,
      requestId: "opinion-round-core-forged-target", items: forgedItems, unprocessed: editedAfterApply.round.unprocessed,
      responses: editedAfterApply.round.responses }, f.cap)).rejects.toThrow("opinion_binding_changed");
    const reanchorInput = { candidateId: opened.roundCandidateId, draftId: editedAfterApply.draftId, requestId: "opinion-round-core-reanchor",
      itemId: item.id, target: { artifactId: sourceRef.artifactId, revisionId: adoptedRevisionId, fragmentId: currentFragment.id,
        start: currentStart, end: currentStart + currentQuote.length, quote: currentQuote }, reason: "I reviewed the newly adopted manuscript paragraph." };
    const reanchored = await opinions.reanchorTarget(reanchorInput);
    expect(reanchored.round.items[0]?.target).toEqual(confirmedTarget);
    expect(reanchored.round.targetReviews).toHaveLength(1);
    expect(reanchored.round.targetReviews[0]).toMatchObject({ itemId: item.id, previousTarget: item.target, newTarget: confirmedTarget,
      reviewedChangeIds: [adoptedChange.id], reason: reanchorInput.reason });
    expect(reanchored.round.responses[0]?.staleReasons).toContain("author_disposition_or_selected_basis_changed");
    const refreshedMatrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: reanchored.draftId,
      requestId: "opinion-round-core-refreshed-matrix", reason: "Adopt the explicitly reviewed current response basis." }, f.cap);
    const refreshedMatrixEffect = refreshedMatrixReview.effectDraft;
    assert(refreshedMatrixEffect?.authorityCommandId);
    const refreshedMatrixReceipt = f.k.commitEffect(refreshedMatrixReview.id, refreshedMatrixReview.version,
      refreshedMatrixEffect.previewHash, refreshedMatrixEffect.authorityCommandId, f.cap);
    const refreshedMatrixArtifactId = refreshedMatrixReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id,
      refreshedMatrixRevisionId = refreshedMatrixReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(refreshedMatrixArtifactId && refreshedMatrixRevisionId);
    const refreshedMatrix = { artifactId: refreshedMatrixArtifactId, revisionId: refreshedMatrixRevisionId, receiptId: refreshedMatrixReceipt.id };
    await expect(f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: reanchored.draftId,
      matrix: refreshedMatrix, scope: [item.id], requestId: "opinion-round-core-replies-before-basis-review", reason: "Reject stale response basis." }, f.cap))
      .rejects.toThrow("revision_baseline_changed");
    const responseId = reanchored.round.responses[0]?.id;
    assert(responseId);
    const reviewedBasis = await opinions.reviewResponseBasis({
      candidateId: opened.roundCandidateId, draftId: reanchored.draftId, requestId: "opinion-round-core-response-basis-review",
      responseId, reason: "I reviewed the current target, adopted change and author disposition for this reply.",
    });
    const reviewedResponse = reviewedBasis.round.responses.find((row) => row.id === responseId);
    assert(reviewedResponse);
    expect(reviewedResponse.basisReview).toMatchObject({ itemIds: [item.id], reason: "I reviewed the current target, adopted change and author disposition for this reply." });
    expect(reviewedResponse.staleReasons).not.toContain("author_disposition_or_selected_basis_changed");
    expect(reviewedResponse.status).toBe("needs_calibration");
    const idempotentBasisReview = await opinions.reviewResponseBasis({
      candidateId: opened.roundCandidateId, draftId: reanchored.draftId, requestId: "opinion-round-core-response-basis-review",
      responseId, reason: "I reviewed the current target, adopted change and author disposition for this reply.",
    });
    const idempotentResponse = idempotentBasisReview.round.responses.find((row) => row.id === responseId);
    assert(idempotentResponse);
    expect(idempotentResponse.basisReview?.id).toBe(reviewedResponse.basisReview?.id);
    const unselectedResponse = reviewedBasis.round.responses.find((row) => row.id === originalSecondaryResponse.id);
    expect(unselectedResponse?.selected).toBe(false);
    expect(unselectedResponse?.staleReasons).toContain("author_disposition_or_selected_basis_changed");
    expect(unselectedResponse?.basisReview).toBeUndefined();
    const historicalReviewDraft = f.k.opinionRead({ candidateId: opened.roundCandidateId, draftId: reanchored.draftId }, f.cap);
    const historicalResponse = historicalReviewDraft.round.responses.find((row) => row.id === responseId);
    expect(historicalResponse?.basisReview).toBeUndefined();
    expect(historicalResponse?.staleReasons).toContain("author_disposition_or_selected_basis_changed");
    const afterBasisReview = await f.k.prepareOpinionReplies({ candidateId: opened.roundCandidateId, draftId: reviewedBasis.draftId,
      matrix: refreshedMatrix, scope: [item.id], requestId: "opinion-round-core-replies-after-basis-review", reason: "Use the explicitly reviewed current reply basis." }, f.cap);
    expect(afterBasisReview.id).toBeDefined();
    const repeatedReanchor = await opinions.reanchorTarget(reanchorInput);
    expect(repeatedReanchor.draftId).toBe(reviewedBasis.draftId);
    const savedAfterReanchor = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: reviewedBasis.draftId,
      requestId: "opinion-round-core-save-after-reanchor", items: reviewedBasis.round.items, unprocessed: reviewedBasis.round.unprocessed,
      responses: reviewedBasis.round.responses }, f.cap);
    expect(savedAfterReanchor.round.targetReviews).toEqual(reviewedBasis.round.targetReviews);

    const laterText = currentManuscript.text.replace("reported a correlation", "described a correlation");
    const laterCandidate = await f.k.intakeMaterial({ requestId: "opinion-round-core-later-manuscript", name: "Synthetic manuscript.md", mode: "text", text: laterText }, f.cap);
    let laterReview = f.k.createReview("Append a later synthetic manuscript version", f.cap);
    laterReview = await f.k.skipAssessment(laterReview.id, laterReview.version, f.cap);
    laterReview = f.k.prepareEffect(laterReview.id, laterReview.version, { kind: "append_revision", candidateId: laterCandidate.id,
      artifactId: sourceRef.artifactId, expectedCurrentRevision: adoptedRevisionId, reason: "Test changed manuscript target handling." }, f.cap);
    const laterEffect = laterReview.effectDraft;
    assert(laterEffect?.authorityCommandId);
    const laterReceipt = f.k.commitEffect(laterReview.id, laterReview.version, laterEffect.previewHash, laterEffect.authorityCommandId, f.cap);
    const laterRevisionId = laterReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(laterRevisionId);
    const staleTip = f.k.opinionRead({ candidateId: opened.roundCandidateId }, f.cap);
    expect(staleTip.invalidations.flatMap((entry) => entry.itemIds)).toContain(item.id);
    await expect(opinions.reviewResponseBasis({
      candidateId: opened.roundCandidateId, draftId: staleTip.draftId, requestId: "opinion-round-core-response-basis-review-current-target-stale",
      responseId, reason: "Attempt review while the target is stale.",
    })).rejects.toThrow("revision_baseline_changed");
    const laterManuscript = f.k.readMaterialSource({ artifactId: sourceRef.artifactId, revisionId: laterRevisionId }, f.cap);
    const laterQuote = "described a correlation";
    const laterFragment = laterManuscript.fragments.map((fragment) => ({ fragment, text: laterManuscript.text.slice(fragment.locator.start, fragment.locator.end) }))
      .find(({ text }) => text.includes(laterQuote))?.fragment;
    assert(laterFragment);
    const laterFragmentSource = f.k.readMaterialSource({ artifactId: sourceRef.artifactId, revisionId: laterRevisionId, fragmentId: laterFragment.id }, f.cap);
    const laterStart = laterFragmentSource.text.indexOf(laterQuote);
    assert(laterStart >= 0);
    const finalReanchor = await opinions.reanchorTarget({ candidateId: opened.roundCandidateId, draftId: savedAfterReanchor.draftId,
      requestId: "opinion-round-core-reanchor-latest", itemId: item.id, target: { artifactId: sourceRef.artifactId, revisionId: laterRevisionId,
        fragmentId: laterFragment.id, start: laterStart, end: laterStart + laterQuote.length, quote: laterQuote },
      reason: "I reviewed the newly adopted manuscript version and confirmed the revised location." });
    expect(finalReanchor.invalidations.flatMap((entry) => entry.itemIds)).not.toContain(item.id);
    expect(finalReanchor.round.targetReviews).toHaveLength(2);
    const replayedOldBasisReview = await opinions.reviewResponseBasis({
      candidateId: opened.roundCandidateId, draftId: reanchored.draftId, requestId: "opinion-round-core-response-basis-review",
      responseId, reason: "I reviewed the current target, adopted change and author disposition for this reply.",
    });
    const replayedResponse = replayedOldBasisReview.round.responses.find((row) => row.id === responseId);
    expect(replayedResponse?.staleReasons).toContain("author_disposition_or_selected_basis_changed");
    const latestMatrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: finalReanchor.draftId,
      requestId: "opinion-round-core-latest-matrix", reason: "Refresh the disposition matrix after target review." }, f.cap);
    const latestMatrixEffect = latestMatrixReview.effectDraft;
    assert(latestMatrixEffect?.authorityCommandId);
    const latestMatrixReceipt = f.k.commitEffect(latestMatrixReview.id, latestMatrixReview.version, latestMatrixEffect.previewHash,
      latestMatrixEffect.authorityCommandId, f.cap);
    const latestMatrixArtifactId = latestMatrixReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    const latestMatrixRevisionId = latestMatrixReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(latestMatrixArtifactId && latestMatrixRevisionId);
    const currentMatrix = { artifactId: latestMatrixArtifactId, revisionId: latestMatrixRevisionId, receiptId: latestMatrixReceipt.id };
    const replyPackage = opinions.replyInput({ candidateId: opened.roundCandidateId, draftId: finalReanchor.draftId,
      matrix: currentMatrix, scope: [item.id], evidenceRefs: [], selectedResults: [], confirmed: true });
    const scopedMaterials = new Map<string, { artifactId: string; revisionId: string; fragmentIds: string[]; contentHash: string; permissionVersion: number; outbound: boolean }>();
    for (const ref of replyPackage.materials) {
      const actual = f.k.readMaterialSource({ artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId }, f.cap);
      const key = `${ref.artifactId}:${ref.revisionId}`;
      const prior = scopedMaterials.get(key);
      if (prior) prior.fragmentIds.push(ref.fragmentId);
      else scopedMaterials.set(key, { artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentIds: [ref.fragmentId],
        contentHash: actual.material.parsed.digest, permissionVersion: actual.material.privacyVersion, outbound: true });
    }
    const replyScope = { ...f.scope, materials: [...scopedMaterials.values()], tools: ["read_source", "save_candidate"],
      toolLimits: WORKFLOW_TOOL_LIMITS, workflow: replyPackage.workflow };
    const replyRun = f.runs.create({ requestId: "opinion-late-candidate-apply", projectSessionId: "opinion-cycle", goal: "Prepare an unconfirmed synthetic reply candidate.", scope: replyScope });
    f.runs.approve(replyRun.id, replyRun.revision, "synthetic-user");
    const replyFence = f.runs.claim(replyRun.id, "coordinator"), replyBroker = new ToolBroker(f.runs, replyFence);
    for (const [index, ref] of replyPackage.materials.entries()) await replyBroker.call(`opinion-late-read-${index}`, "read_source", {
      artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId, offset: 0, limit: 6000,
    });
    await replyBroker.call("opinion-late-save", "save_candidate", { name: "opinion-reply.json", rootHandle: replyScope.candidateRootHandle,
      sources: replyPackage.materials.map((ref) => `${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`), text: JSON.stringify({ revision: 1, responses: [{ id: "candidate-response", itemIds: [item.id],
        text: "Candidate reply generated from approved reads.", claimBindings: [], unverifiedClaims: [] }] }) });
    expect(f.runs.finish(replyFence).status).toBe("completed");
    const indexedReply = f.runs.details(replyRun.id).records.find((record) => record.kind === "candidate" && record.payload.status === "indexed");
    assert(indexedReply);
    const authorTextAfterRun = "Author edits made after the successful reply run.";
    const responseOnlyDraft = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: finalReanchor.draftId,
      requestId: "opinion-round-core-reply-edit-after-run", items: finalReanchor.round.items, unprocessed: finalReanchor.round.unprocessed,
      responses: finalReanchor.round.responses.map((response) => ({ ...response, text: authorTextAfterRun, selected: false })) }, f.cap);
    const lateApplyInput = { candidateId: opened.roundCandidateId, draftId: responseOnlyDraft.draftId, runId: replyRun.id, agentCandidateId: indexedReply.id };
    const lateApplied = await opinions.applyReplyCandidate(lateApplyInput);
    expect(lateApplied.round.responses).toContainEqual(expect.objectContaining({ text: authorTextAfterRun, selected: false }));
    expect(lateApplied.round.responses).toContainEqual(expect.objectContaining({ text: "Candidate reply generated from approved reads.", selected: true }));
    const postApplyAuthorText = "Author's further reply edit is retained on retry.";
    const postApplyEdit = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: lateApplied.draftId,
      requestId: "opinion-round-core-reply-edit-after-apply", items: lateApplied.round.items, unprocessed: lateApplied.round.unprocessed,
      responses: lateApplied.round.responses.map((response) => ({ ...response, text: postApplyAuthorText, selected: false })) }, f.cap);
    const idempotentLatestApply = await opinions.applyReplyCandidate(lateApplyInput);
    expect(idempotentLatestApply.draftId).toBe(postApplyEdit.draftId);
    expect(idempotentLatestApply.round.responses).toContainEqual(expect.objectContaining({ text: postApplyAuthorText, selected: false }));
    const currentReply = (opinions).replyInput({ candidateId: opened.roundCandidateId, draftId: idempotentLatestApply.draftId,
      matrix: currentMatrix, scope: [item.id],
      evidenceRefs: [], selectedResults: [], confirmed: true }) as unknown as { workflow: { config: { items: { target: { revisionId: string } }[] } } };
    expect(currentReply.workflow.config.items[0]?.target.revisionId).toBe(laterRevisionId);
    const basisChangedItems = idempotentLatestApply.round.items.map((row) => row.id === item.id
      ? { ...row, evidenceRefs: [...row.evidenceRefs, commentSource.sourceRef] } : row);
    const basisChanged = await f.k.opinionSave({ candidateId: opened.roundCandidateId, expectedDraftId: idempotentLatestApply.draftId,
      requestId: "opinion-round-core-reply-basis-change", items: basisChangedItems, unprocessed: idempotentLatestApply.round.unprocessed,
      responses: idempotentLatestApply.round.responses }, f.cap);
    await expect(opinions.applyReplyCandidate({ ...lateApplyInput, draftId: basisChanged.draftId })).rejects.toThrow();

    f.k.close();
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    const restored = reopened.opinionRead({ candidateId: opened.roundCandidateId }, f.cap);
    expect(restored.draftId).toBe(basisChanged.draftId);
    expect(restored.round.comments[0]?.text).toBe(comment);
    expect(restored.round.responses[0]?.text).toBe(postApplyAuthorText);
    expect(restored.round.targetReviews).toEqual(finalReanchor.round.targetReviews);
    expect(restored.availableMatrices).toContainEqual(expect.objectContaining({ artifactId: matrixArtifactId, revisionId: matrixRevisionId, receiptId: matrixReceipt.id }));
  } finally {
    reopened?.close();
    await f.close();
  }
});

it("refreshes a comment source with exact-only disposition carryover and scoped invalidation", async () => {
  const f = await agentFixture(true, "A synthetic manuscript for comment-source refresh.", "Refresh manuscript.md");
  try {
    const manuscript = f.source.sourceRef;
    assert(manuscript);
    const originalText = "Please clarify wording.\n\nPlease expand analysis rationale.\n\nPlease discuss limitations.";
    const commentCandidate = await f.k.intakeMaterial({ requestId: "opinion-refresh-source-initial", name: "Comments.txt", mode: "text", text: originalText }, f.cap);
    let register = f.k.createReview("Register refresh source", f.cap);
    register = await f.k.skipAssessment(register.id, register.version, f.cap);
    register = f.k.prepareEffect(register.id, register.version, { kind: "register_material", candidateId: commentCandidate.id, reason: "Synthetic reviewer comments" }, f.cap);
    const registerEffect = register.effectDraft;
    assert(registerEffect?.authorityCommandId);
    const registerReceipt = f.k.commitEffect(register.id, register.version, registerEffect.previewHash, registerEffect.authorityCommandId, f.cap);
    const commentArtifactId = registerReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    const commentRevisionId = registerReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(commentArtifactId && commentRevisionId);

    const comments = ["Please clarify wording.", "Please expand analysis rationale.", "Please discuss limitations."];
    const rangesFor = (artifactId: string, revisionId: string, texts: string[]) => {
      const material = f.k.readMaterialSource({ artifactId, revisionId }, f.cap);
      return texts.map((text) => {
        const fragment = material.fragments.map((row) => ({ row, text: material.text.slice(row.locator.start, row.locator.end) }))
          .find((row) => row.text.includes(text));
        assert(fragment);
        const source = f.k.readMaterialSource({ artifactId, revisionId, fragmentId: fragment.row.id }, f.cap);
        assert(source.sourceRef);
        const start = fragment.text.indexOf(text);
        return { sourceRef: source.sourceRef, start, end: start + text.length };
      });
    };
    const ranges = rangesFor(commentArtifactId, commentRevisionId, comments);
    const opinions = new KernelOpinions(f.k.database, f.k.projectId) as unknown as {
      open(input: unknown): Promise<{ roundCandidateId: string; draftId: string; round: { comments: { id: string }[] } }>;
      saveDraft(input: unknown, actorId: string): Promise<{ draftId: string; round: { comments: { id: string }[]; items: { id: string }[] } }>;
      previewSourceRefresh(input: unknown): { draftId: string; previewHash: string; groups: { status: string; oldComments: { id: string; text: string }[]; newComments: { id: string; text: string }[] }[] };
      refreshSource(input: unknown): Promise<{
        draftId: string;
        round: {
          comments: { id: string; text: string; sourceStatus: string; supersededBy: string | null }[];
          items: { id: string; commentId: string; disposition: { kind: string } }[];
          unprocessed: { commentId: string; text: string }[];
          responses: { itemIds: string[]; staleReasons: string[] }[];
          sourceUpdates: { entries: { status: string }[] }[];
        };
      }>;
    };
    const opened = await opinions.open({ requestId: "opinion-source-refresh-round", manuscript: { artifactId: manuscript.artifactId, revisionId: manuscript.revisionId }, comments: ranges });
    const originalItemIds = opened.round.comments.map((comment, index) => `refresh_item_${index + 1}`);
    const items = opened.round.comments.map((comment, index) => {
      const commentText = comments[index];
      if (commentText === undefined) throw new Error("Missing synthetic comment text.");
      return { id: originalItemIds[index], commentId: comment.id, parentItemId: null,
        sourceSpan: { start: 0, end: commentText.length, text: commentText }, summary: `Resolve ${commentText}`, category: "clarification",
        target: { status: "unlocated" }, disposition: { kind: "adopt", reason: "Author chose to address this point." }, workStatus: "not_started",
        taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [] };
    });
    const responses = originalItemIds.map((id, index) => ({ id: `refresh_response_${index + 1}`, itemIds: [id], selected: true,
      text: `We addressed ${comments[index]}`, status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] }));
    const saved = await opinions.saveDraft({ candidateId: opened.roundCandidateId, expectedDraftId: opened.draftId, requestId: "opinion-source-refresh-items",
      items, unprocessed: [], responses }, "synthetic_author");
    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: opened.roundCandidateId, draftId: saved.draftId,
      requestId: "opinion-source-refresh-matrix", reason: "Adopt the synthetic author matrix." }, f.cap);
    const matrixEffect = matrixReview.effectDraft;
    assert(matrixEffect?.authorityCommandId);
    const matrixReceipt = f.k.commitEffect(matrixReview.id, matrixReview.version, matrixEffect.previewHash, matrixEffect.authorityCommandId, f.cap);
    const matrixArtifactId = matrixReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id;
    const matrixRevisionId = matrixReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(matrixArtifactId && matrixRevisionId);

    const changedText = "Please clarify wording.\n\nPlease detail the analysis rationale.\n\nPlease report missing data.";
    const nextCandidate = await f.k.intakeMaterial({ requestId: "opinion-refresh-source-next", name: "Comments.txt", mode: "text", text: changedText }, f.cap);
    let append = f.k.createReview("Append refreshed comment source", f.cap);
    append = await f.k.skipAssessment(append.id, append.version, f.cap);
    append = f.k.prepareEffect(append.id, append.version, { kind: "append_revision", candidateId: nextCandidate.id, artifactId: commentArtifactId,
      expectedCurrentRevision: commentRevisionId, reason: "Refresh synthetic reviewer comments" }, f.cap);
    const appendEffect = append.effectDraft;
    assert(appendEffect?.authorityCommandId);
    const appendReceipt = f.k.commitEffect(append.id, append.version, appendEffect.previewHash, appendEffect.authorityCommandId, f.cap);
    const nextRevisionId = appendReceipt.resultingObjects.find((object) => object.kind === "revision")?.id;
    assert(nextRevisionId);
    const nextComments = ["Please clarify wording.", "Please detail the analysis rationale.", "Please report missing data."];
    const nextRanges = rangesFor(commentArtifactId, nextRevisionId, nextComments);
    const previewInput = { candidateId: opened.roundCandidateId, draftId: saved.draftId, source: { artifactId: commentArtifactId, revisionId: nextRevisionId }, comments: nextRanges };
    const preview = opinions.previewSourceRefresh(previewInput);
    expect(preview.groups.map((group) => group.status).sort()).toEqual(["added", "added", "exact_unique", "removed", "removed"]);
    const exact = preview.groups.find((group) => group.status === "exact_unique");
    const removed = preview.groups.find((group) => group.status === "removed" && group.oldComments[0]?.text === "Please expand analysis rationale.");
    const added = preview.groups.find((group) => group.status === "added" && group.newComments[0]?.text === "Please detail the analysis rationale.");
    const exactOld = exact?.oldComments[0], exactNew = exact?.newComments[0], removedOld = removed?.oldComments[0], addedNew = added?.newComments[0];
    assert(exactOld && exactNew && removedOld && addedNew);
    const mappings = [
      { oldCommentId: exactOld.id, newCommentId: exactNew.id, mode: "preserve_exact" },
      { oldCommentId: removedOld.id, newCommentId: addedNew.id, mode: "relate_changed" },
    ];
    const refreshed = await opinions.refreshSource({ ...previewInput, requestId: "opinion-source-refresh-commit", previewHash: preview.previewHash, mappings });
    expect(refreshed.round.items.map((item) => item.id)).toEqual(originalItemIds);
    expect(refreshed.round.items.map((item) => item.disposition.kind)).toEqual(["adopt", "pending", "pending"]);
    expect(refreshed.round.sourceUpdates.at(-1)?.entries.map((entry) => entry.status).sort()).toEqual(["added_pending", "changed_pending", "exact_preserved", "removed_pending"]);
    expect(refreshed.round.unprocessed).toContainEqual(expect.objectContaining({ text: "Please report missing data." }));
    const preservedOld = refreshed.round.comments.find((comment) => comment.id === exactOld.id);
    expect(preservedOld).toMatchObject({ sourceStatus: "superseded", supersededBy: exactNew.id });
    expect(refreshed.round.responses[0]?.staleReasons).toEqual([]);
    expect(refreshed.round.responses[1]?.staleReasons.length).toBeGreaterThan(0);
    expect(refreshed.round.responses[2]?.staleReasons.length).toBeGreaterThan(0);
    const replyPackage = (opinions as unknown as KernelOpinions).replyInput({ candidateId: opened.roundCandidateId, draftId: refreshed.draftId,
      matrix: { artifactId: matrixArtifactId, revisionId: matrixRevisionId, receiptId: matrixReceipt.id }, scope: [originalItemIds[0]],
      evidenceRefs: [], selectedResults: [], confirmed: true }) as unknown as {
        materials: unknown[]; workflow: { config: { items: { comment: { id: string; sourceRef: { revisionId: string } } }[] } };
      };
    expect(replyPackage.workflow.config.items[0]?.comment.id).toBe(exactNew.id);
    expect(replyPackage.workflow.config.items[0]?.comment.sourceRef.revisionId).toBe(nextRevisionId);
    expect(replyPackage.materials).toContainEqual(nextRanges[0]?.sourceRef);
    const repeated = await opinions.refreshSource({ ...previewInput, requestId: "opinion-source-refresh-commit", previewHash: preview.previewHash, mappings });
    expect(repeated.draftId).toBe(refreshed.draftId);
  } finally {
    await f.close();
  }
});

it("rejects an ordinary uploaded JSON candidate that imitates a server opinion snapshot", async () => {
  const f = await agentFixture(true, "A synthetic manuscript.", "Imitation manuscript.md");
  try {
    const ref = f.source.sourceRef;
    assert(ref);
    const opinions = new KernelOpinions(f.k.database, f.k.projectId);
    const opened = await opinions.open({ requestId: "snapshot-authenticity-open", manuscript: { artifactId: ref.artifactId, revisionId: ref.revisionId },
      comments: [{ sourceRef: ref, start: 0, end: f.source.text.length }] });
    const forged = await opinions.materials.intake({ requestId: "ordinary-user-json", name: "Opinion-like.json", mode: "text",
      text: JSON.stringify({ format: "sestina-opinion-round-snapshot", schemaVersion: "1.0.0", projectId: f.k.projectId,
        roundCandidateId: opened.roundCandidateId, round: opened.round }) });
    expect(() => opinions.read({ candidateId: forged.id })).toThrow();
  } finally {
    await f.close();
  }
});
