import { KernelOpinions } from "../../packages/core/src/kernel-opinions.js";
import { manuscriptAuthorEvidenceFixture } from "./manuscript-author-evidence-fixture.js";

export const citationOpinion = "请仅补充这两条文献引用。";
export const localOpinion = "只留本地的第二条意见，请调整附录。";
export const localText = "Another unselected manuscript paragraph.";
export const localBibliographyNote = "Raw bibliography note remains local.";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw Error("missing_synthetic_author_reply_fixture");
  return value;
}

export async function seedAuthorReply(projectRoot: string) {
  const f = await manuscriptAuthorEvidenceFixture({ projectRoot, rawBibliographyNote: localBibliographyNote });
  const { kernel, manuscripts, cap } = f;
  try {
    const created = await manuscripts.create({ requestId: "author-pi-create", title: "合成仅补引用稿件", language: "en" });
    const section = required(created.manuscript.sections.find(row => row.kind === "discussion"));
    const prose = (id: string, text: string) => ({ id, kind: "prose", basis: "author_claim", text, sourceRefs: [], citations: [],
      resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" });
    const initial = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId, requestId: "author-pi-text",
      document: { ...created.manuscript, sections: created.manuscript.sections.map(row => row.id === section.id ? {
        ...row, blocks: [...row.blocks, prose("citation-only", "The observations remain tentative."), prose("unselected-prose", localText)],
      } : row) } });
    function commit(review: Awaited<ReturnType<typeof kernel.skipAssessment>>) {
      const effect = required(review.effectDraft);
      return kernel.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
    }
    async function adopt(read: typeof initial, requestId: string) {
      const { review } = await kernel.manuscriptPrepareAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId,
        previewHash: read.previewHash, requestId, reason: "Synthetic adopted manuscript", target: null }, cap);
      const result = await kernel.manuscriptRecordAdoption({ manuscriptId: read.manuscript.manuscriptId, draftId: read.manuscript.draftId, receiptId: commit(review).id }, cap);
      const identity = required(result.adoption);
      return { manuscriptId: identity.manuscriptId, draftId: identity.draftId, artifactId: identity.artifactId, revisionId: identity.revisionId, receiptId: identity.receiptId };
    }
    const base = await adopt(initial, "author-pi-base");
    const rows = f.evidence.choices({ matrix: f.matrix }).rows;
    const input = { manuscriptId: base.manuscriptId, draftId: base.draftId,
      selections: ["first-row", "second-row"].map(rowId => {
        const row = required(rows.find(item => item.rowId === rowId));
        const excerpt = required(row.excerpts.find(item => item.quote.includes("observation")));
        return { blockId: "citation-only", matrix: f.matrix, rowId, excerptKeys: [excerpt.excerptKey], reason: "Select the exact citation" };
      }),
      textKind: "synthesis", relationReason: "The author added citations only." };
    const evidencePreview = manuscripts.authorEvidencePreview(input);
    const after = await adopt(await manuscripts.authorEvidenceSave({ ...input, previewHash: evidencePreview.previewHash, requestId: "author-pi-citations" }), "author-pi-adopt-citations");
    const opinions = new KernelOpinions(kernel.database, kernel.projectId);
    const commentMaterial = await f.adopt("author-pi-comments", "合成双意见.txt", `${citationOpinion} ${localOpinion}`);
    const source = kernel.readMaterialSource(commentMaterial, cap);
    const comments = [citationOpinion, localOpinion].map(text => {
      const fragment = required(source.fragments.find(fragment => source.text.slice(fragment.locator.start, fragment.locator.end).includes(text)));
      const fragmentRead = kernel.readMaterialSource({ ...commentMaterial, fragmentId: fragment.id }, cap);
      const start = fragmentRead.text.indexOf(text);
      return { sourceRef: required(fragmentRead.sourceRef), start, end: start + text.length };
    });
    const opened = await opinions.open({ requestId: "author-pi-round", manuscript: base, comments });
    const items = opened.round.comments.map((comment, index) => ({
      id: index === 0 ? "citation-opinion" : "local-opinion", commentId: comment.id, parentItemId: null,
      sourceSpan: { start: 0, end: comment.text.length, text: comment.text }, summary: comment.text, category: "evidence",
      target: { status: "unlocated" }, disposition: { kind: index === 0 ? "adopt" : "defer", reason: index === 0 ? "作者只补引用，正文保留。" : "本地第二条理由" },
      workStatus: "not_started", taskLinks: [], changes: [], evidenceRefs: [], resultRefs: [],
    }));
    let view = await opinions.saveDraft({ candidateId: opened.candidateId, expectedDraftId: opened.draftId, requestId: "author-pi-items", items,
      unprocessed: [], responses: items.map(item => ({ id: `reply-${item.id}`, itemIds: [item.id], text: item.id === "citation-opinion" ? "作者原有手写回复。" : "本地第二条回复",
        selected: item.id === "citation-opinion", status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] })) }, "author");
    for (const mode of ["changes", "current_excerpt"]) {
      const comparison = { candidateId: view.candidateId, draftId: view.draftId, manuscriptId: base.manuscriptId, baseDraftId: base.draftId, afterDraftId: after.draftId, mode };
      const { choices } = opinions.authorChoices(comparison);
      const choiceIds = choices.filter(row => row.fact.kind === (mode === "changes" ? "citation_added" : "current_excerpt")).map(row => row.id);
      if (choiceIds.length !== 2) throw Error("expected_two_citation_facts");
      const selection = { ...comparison, itemIds: ["citation-opinion"], choiceIds, reason: mode === "changes" ? "回应所选意见中的引用要求。" : "供作者解释引用内容。" };
      const preview = opinions.authorLinkPreview(selection);
      view = await opinions.authorLinkSave({ ...selection, previewHash: preview.previewHash, requestId: `author-pi-link-${mode}` });
    }
    const matrixReview = await kernel.prepareOpinionMatrix({ candidateId: view.candidateId, draftId: view.draftId, requestId: "author-pi-matrix", reason: "Synthetic opinion matrix" }, cap);
    const matrixReceipt = commit(matrixReview);
    const matrix = { artifactId: required(matrixReceipt.resultingObjects.find(row => row.kind === "artifact")).id,
      revisionId: required(matrixReceipt.resultingObjects.find(row => row.kind === "revision")).id, receiptId: matrixReceipt.id };
    return { projectRoot, roundCandidateId: view.roundCandidateId, draftId: view.draftId, after, matrix,
      authorAssociations: required(view.round.authorAssociations) };
  } finally {
    kernel.close();
  }
}
