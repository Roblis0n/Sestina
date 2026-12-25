import { expect, it } from "vitest";
import { resultsSourceId, type KernelReview, type ManuscriptEditReview } from "@sestina/research";
import { KernelResults } from "../../packages/core/src/kernel-results.js";
import { KernelManuscripts } from "../../packages/core/src/kernel-manuscripts.js";
import { KernelManuscriptEdit } from "../../packages/core/src/kernel-manuscript-edit.js";
import {
  decodeCorrectionPaperDraft, decodeCorrectionPaperPreview, decodeCorrectionPaperWorkspace,
} from "../../apps/research-room/client/src/api/correction-publication-dto.js";
import { decodeManuscriptEditWorkspace } from "../../apps/research-room/client/src/api/manuscript-edit-dto.js";
import { observationFixture } from "./observation-fixture.js";
import { required } from "./analysis-units-fixture.js";

it("keeps the adopted Results, figure and paper identities through separate Reviews of a two-sided correction", async () => {
  const { fixture, beforeRefs, afterRefs } = await observationFixture();
  const { k, cap } = fixture;
  const manuscripts = new KernelManuscripts(k.database, k.projectId);
  const results = new KernelResults(k.database, k.projectId);
  const reason = "Checked both recomputations";
  const commit = (review: KernelReview) => {
    const effect = required(review.effectDraft);
    const receipt = k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
    const revisionId = required(receipt.resultingObjects.find(item => item.kind === "revision")?.id);
    const artifactId = required(k.materials(cap).artifacts.find(item => item.activeRevisionId === revisionId)?.id);
    return { artifactId, revisionId };
  };
  const adoptResults = async (view: ReturnType<KernelResults["read"]>, requestId: string) =>
    commit(await k.prepareResults({ runId: view.runId, candidateId: view.candidateId, requestId,
      expectedDraftId: view.draftId, target: view.comparisonTarget ?? null, reason,
      ...(view.comparison ? { comparisonId: view.comparison.comparisonId, updateBlockIds: view.updateBlockIds } : {}) }, cap));
  try {
    const [resultRef, newSourceRef] = beforeRefs;
    const initial = await results.createLocal({ requestId: "paper-local", sourceRef: resultRef, writingGoal: "Compare means" });
    const old = await results.save({ runId: initial.runId, candidateId: initial.candidateId, requestId: "paper-old",
      expectedDraftId: initial.draftId, edits: initial.blocks.map(row => ({ blockId: row.id, text: row.kind === "interpretation" ? "C" : row.text })) });
    const pair = { resultRef, newSourceRef, target: await adoptResults(old, "paper-first") };
    const update = await results.saveTableJoinDraftUpdate({ ...pair, requestId: "paper-update",
      previewHash: results.previewTableJoinDraftUpdate(pair).previewHash });
    const statement = { target: await adoptResults(update, "paper-second"), expectedDraftId: update.draftId, originalText: "C",
      decision: { kind: "comparison", group: { kind: "group", group: "甲" } }, text: "B、C 均值 40。", reason };
    const revised = await results.saveTableJoinAuthorReview({ ...statement, requestId: "paper-statement",
      previewHash: results.previewTableJoinAuthorReview(statement).previewHash });
    const originalResults = await adoptResults(revised, "paper-revised");
    const settings = { kind: "group-mean-comparison", language: "zh-CN", oldSourceId: resultsSourceId(resultRef),
      newSourceId: resultsSourceId(newSourceRef), oldLabel: "a", newLabel: "b", precision: 2, title: "均值",
      caption: "分组均值", altText: "甲组从 50 至 40", authorExplanation: "",
      groups: [{ identity: { kind: "overall" }, label: "总体" }, { identity: { kind: "value", value: "甲" }, label: "甲" },
        { identity: { kind: "missing" }, label: "缺失分组" }] };
    const preview = await manuscripts.figures.preview({ settings });
    const { document: original } = await manuscripts.figures.save({ settings, requestId: "paper-figure", previewHash: preview.previewHash });
    const figureReview = async (figureId: string, draftId: string, previewHash: string) =>
      (await k.figures("prepare", { figureId, draftId, previewHash, requestId: "review-" + draftId, reason }, cap) as { review: KernelReview }).review;
    const originalFigure = commit(await figureReview(original.figureId, original.draftId, original.previewHash));
    const { manuscript } = await manuscripts.create({ requestId: "paper-initial", title: "均值", language: "zh-CN",
      selection: { briefVersionId: null, design: null, literature: null, results: originalResults, reproductionReportId: null } });
    const { manuscriptId } = manuscript;
    const table = required(manuscript.sections.flatMap(section => section.blocks).find(block => block.kind === "table"));
    const links = "[[sestina:table:" + table.id + "]]和[[sestina:figure:comparison]]";
    const parent = await manuscripts.save({ manuscriptId, draftId: manuscript.draftId, requestId: "paper-insert",
      document: { ...manuscript, sections: manuscript.sections.map(section => section.kind !== "results" ? section : {
        ...section, blocks: [...section.blocks.map(block => block.kind === "table" ? { ...block, tableTitle: "原表" } :
          { ...block, text: links + block.text }), { id: "comparison", kind: "figure", text: "", figureRef: originalFigure }] }) } });
    const baseDraftId = parent.manuscript.draftId;
    const originalPaper = commit((await k.manuscriptPrepareAdoption({ manuscriptId, draftId: baseDraftId,
      previewHash: parent.previewHash, reason, requestId: "paper-base" }, cap)).review);
    const call = (action: string, data: object = {}) =>
      k.observationCorrection({ action, manuscriptId, baseDraftId, afterRefs, ...data }, cap);
    const workspace = () => call("paper_workspace").then(decodeCorrectionPaperWorkspace);
    const inspect = (data: object) => call("paper_preview", data).then(decodeCorrectionPaperPreview);
    const save = (data: object, previewHash: string, requestId: string) =>
      call("paper_save", { ...data, previewHash, requestId, confirmed: true }).then(decodeCorrectionPaperDraft);

    const first = await workspace();
    expect(first.results.beforeTable).toContain("34.8");
    expect(first.results.afterTable).toContain("有效观测数 / Valid observations");
    expect(first.results.afterTable).toContain("| 4 | 36 |");
    expect(first.figure.adopted).toBeNull();
    await expect(call("paper_workspace", { afterRefs: [resultRef, afterRefs[1]] })).rejects.toThrow();
    await expect(inspect({ stage: "manuscript", choices: [], tableTitle: "新表" })).rejects.toThrow("authority_required");
    const replacement = { stage: "results", text: "甲组均值保持 50。" };
    const checked = await inspect(replacement);
    await expect(save({ ...replacement, text: "stale" }, checked.previewHash, "mismatch")).rejects.toThrow("review_preview_changed");
    const draft = await save(replacement, checked.previewHash, "save-results");
    expect(await save(replacement, checked.previewHash, "save-results")).toEqual(draft);
    const resultReview = await k.prepareResults({ runId: draft.runId, candidateId: draft.candidateId,
      expectedDraftId: draft.draftId, comparisonId: draft.comparisonId, updateBlockIds: draft.updateBlockIds,
      target: draft.target, reason, requestId: "correct-results" }, cap);
    expect((await workspace()).drafts).toMatchObject([{ draftId: draft.draftId, reviewId: resultReview.id }]);
    const correctedResults = commit(resultReview);
    expect(correctedResults.artifactId).toBe(originalResults.artifactId);
    const chart = { stage: "figure", title: "复算", caption: "两版分组均值", altText: "两版甲组均为 50，缺失组一侧无有效值，另一侧未出现。" };
    const chartPreview = await inspect(chart);
    expect(chartPreview.figure?.spec).toMatchObject({ title: chart.title, altText: chart.altText, caption: chart.caption });
    const figure = await save(chart, chartPreview.previewHash, "save-figure");
    expect(figure.figureId).toBe(original.figureId);
    const correctedFigure = commit(await figureReview(required(figure.figureId), figure.draftId, figure.previewHash));
    const reread = manuscripts.figures.readAdopted(correctedFigure).document;
    expect(reread.version).toBe(original.version + 1);
    expect(reread.parentDraftId).toBe(original.draftId);
    expect(manuscripts.figures.readAdopted(originalFigure).document).toEqual(original);
    const current = await workspace();
    expect(current.results.adopted).toEqual(correctedResults);
    expect(current.figure.adopted).toEqual(correctedFigure);
    expect(current.evidence.find(item => item.label.includes("#3 · B"))?.detail).toContain("未计入");
    expect(current.evidence.find(item => item.label.includes("#4 · C"))?.detail).toContain("50");
    const choices = current.blocks.map(({ blockId, action, kind }) => action !== "edit" ? { blockId, action } :
      { blockId, action, text: kind === "methods" ? "按观测记录计数。" : links + "中，B 匹配但未计入，C 计入。甲组均值为 50。" });
    const edit = { stage: "manuscript", choices, tableTitle: "新表" };
    const sentences = await inspect(edit);
    expect(sentences.ready).toBe(false);
    await expect(save(edit, sentences.previewHash, "no-approval")).rejects.toThrow("authority_required");
    const complete = { ...edit, choices: choices.map(choice => {
      if (choice.action !== "edit") return choice;
      const reviews: ManuscriptEditReview[] = sentences.sentences.filter(row => row.blockId === choice.blockId)
        .map(({ start, end, text }) => ({ start, end, text, reason, confirmed: true,
          evidenceIds: current.evidence.filter(row => /#3 · B|#4 · C|甲/.test(row.label)).map(row => row.id) }));
      return { ...choice, reviews };
    }) };
    const final = await inspect(complete);
    expect(final.ready).toBe(true);
    const paper = await save(complete, final.previewHash, "save-paper");
    const revision = commit((await k.manuscriptPrepareAdoption({ manuscriptId, draftId: paper.draftId, previewHash: paper.previewHash,
      target: originalPaper, reason, requestId: "correct-paper" }, cap)).review);
    expect(revision.artifactId).toBe(originalPaper.artifactId);
    const read = manuscripts.read({ manuscriptId });
    expect(read.manuscript.selection.results).toEqual(correctedResults);
    const blocks = read.manuscript.sections.flatMap(section => section.blocks);
    expect(blocks.find(row => row.kind === "table")).toMatchObject({ id: table.id, tableTitle: "新表", resultRefs: [afterRefs[1]] });
    expect(blocks.find(row => row.kind === "table")?.text).toBe(first.results.afterTable);
    expect(blocks.find(row => row.kind === "figure")).toMatchObject({ figureRef: correctedFigure, resultRefs: afterRefs });
    expect(blocks.find(row => row.text.startsWith(links))?.resultRefs).toEqual(afterRefs);
    expect(manuscripts.read({ manuscriptId, draftId: baseDraftId }).manuscript).toEqual(parent.manuscript);
    const method = required(blocks.find(row => row.kind === "methods" && row.resultRefs[0]?.runId === afterRefs[1].runId));
    const basis = manuscripts.mappingBasis({ manuscriptId, revisionId: revision.revisionId, blockId: method.id, key: "B", observationRecord: 3 });
    expect(basis.changes[0]?.observations[0]?.observation).toMatchObject({ status: "missing_value", group: "甲", value: null });
    const reopened = decodeManuscriptEditWorkspace(new KernelManuscriptEdit(k.database, k.projectId).workspace({ manuscriptId }), { manuscriptId });
    const history = reopened.history.filter(row => row.version.revisionId === revision.revisionId);
    expect(history).toHaveLength(3);
    for (const item of history) {
      expect(item.reviews.length).toBeGreaterThan(0);
      for (const review of item.reviews) {
        expect(review.evidenceIds.length).toBeGreaterThan(0);
        for (const id of review.evidenceIds) expect(item.evidence.some(value => value.id === id)).toBe(true);
      }
    }
    expect((await workspace()).manuscript).toMatchObject(revision);
  } finally { await fixture.close(); }
}, 360_000);
