import { decodeLocalJson } from "./kernel-dto.js";
import { decodeComparisonFigurePreviewResult } from "./figure-dto.js";
import {
  correctionArray as array, correctionBoolean as boolean, correctionCount as count, correctionDigest as digest, correctionId as id,
  correctionNullable as nullable, correctionNumber as number, correctionObject as object, correctionSource as source,
  correctionText as text, correctionVersionKey as version,
} from "./observation-correction-dto.js";

function oneOf<const T extends string>(value: unknown, options: readonly T[]): T {
  const found = options.find(item => item === value);
  if (!found) throw Error("invalid_observation_correction_projection");
  return found;
}

export function decodeCorrectionImpact(value: unknown) {
  const row = object(decodeLocalJson(value));
  const material = (raw: unknown) => ({ ...version(raw), name: text(object(raw).name) });
  return { resumeRunIds: row.resumeRunIds === undefined ? [] : array(row.resumeRunIds, id), runs: array(row.runs, raw => {
    const run = object(raw), summary = object(run.summary);
    return { sourceRef: source(run.sourceRef), referenceVersion: nullable(run.referenceVersion, count), derivedName: text(run.derivedName),
      record: run.record == null ? null : (() => {
        const item = object(run.record);
        const sourceRecord = count(item.sourceRecord), referenceRecord = nullable(item.referenceRecord, count);
        const status = oneOf(item.status, ["included", "duplicate", "missing_value"] as const);
        const value = nullable(item.value, number), duplicateOf = nullable(item.duplicateOf, count);
        if (!sourceRecord || referenceRecord === 0 || status === "included" && value === null ||
            status === "missing_value" && value !== null || status === "duplicate" && (!duplicateOf || duplicateOf >= sourceRecord))
          throw Error("invalid_observation_correction_projection");
        return { sourceRecord, referenceRecord, duplicateOf, status, value, subject: nullable(item.subject, text),
          group: nullable(item.group, text), valueField: boolean(item.valueField) };
      })(),
      summary: { effectiveRows: count(summary.effectiveRows), distinctSubjects: nullable(summary.distinctSubjects, count), recordMean: nullable(summary.recordMean, number),
        supplement: nullable(summary.supplement, raw => { const item = object(raw); return { candidateId: id(item.candidateId), subjectMean: number(item.subjectMean) }; }) },
      uses: array(object(run.uses).items, raw => { const item = object(raw); return { kind: text(item.kind), title: text(item.title), excerpt: text(item.excerpt), version: count(item.version), current: boolean(item.current) }; }),
      results: array(run.results, text), figures: array(run.figures, text),
      resultMaterials: run.resultMaterials === undefined ? [] : array(run.resultMaterials, material),
      figureMaterials: run.figureMaterials === undefined ? [] : array(run.figureMaterials, material) };
  }), papers: array(row.papers, raw => {
    const paper = object(raw);
    return { title: text(paper.title), manuscriptId: id(paper.manuscriptId), baseDraftId: id(paper.baseDraftId), version: count(paper.version), active: boolean(paper.active),
      runIds: array(paper.runIds, id), history: array(paper.history, raw => {
        const history = object(raw);
        return { historyId: id(history.historyId), replyCount: count(history.replyCount), files: array(history.files, text), attachments: array(history.attachments, raw => {
          const attachment = object(raw);
          return { itemId: id(attachment.itemId), revisionId: id(attachment.revisionId) };
        }) };
      }) };
  }), unavailable: array(row.unavailable, text) };
}
export type CorrectionImpactDto = ReturnType<typeof decodeCorrectionImpact>;
export type CorrectionPaperDto = CorrectionImpactDto["papers"][number];

const paperStages = ["results", "figure", "manuscript"] as const;
export type CorrectionPaperStage = typeof paperStages[number];
const blockActions = ["retain", "remove", "replace", "edit"] as const;
export type CorrectionBlockAction = typeof blockActions[number];
export interface CorrectionWordReview { start: number; end: number; text: string; reason: string; evidenceIds: string[]; confirmed: boolean }
export interface CorrectionBlockChoice { blockId: string; action: CorrectionBlockAction | "historical"; text?: string; reviews?: CorrectionWordReview[] }

const figureWords = (raw: unknown) => {
  const row = object(raw);
  return { title: text(row.title), caption: text(row.caption), altText: text(row.altText) };
};
const point = (raw: unknown) => {
  const row = object(raw);
  return { mean: nullable(row.mean, number), effectiveRows: count(row.effectiveRows), state: text(row.state) };
};
const points = (raw: unknown) => {
  const row = object(raw);
  return { old: point(row.old), new: point(row.new) };
};
function paperDraft(raw: unknown) {
  const row = object(raw);
  return { stage: oneOf(row.stage, paperStages), target: version(row.target), previewHash: digest(row.previewHash), draftId: id(row.draftId),
    runId: row.runId === undefined ? undefined : id(row.runId), candidateId: row.candidateId === undefined ? undefined : id(row.candidateId),
    manuscriptId: row.manuscriptId === undefined ? undefined : id(row.manuscriptId), figureId: row.figureId === undefined ? undefined : id(row.figureId),
    comparisonId: row.comparisonId === undefined ? undefined : id(row.comparisonId), updateBlockIds: row.updateBlockIds === undefined ? undefined : array(row.updateBlockIds, id),
    reviewId: row.reviewId == null ? null : id(row.reviewId) };
}
export function decodeCorrectionPaperDraft(value: unknown) { return paperDraft(decodeLocalJson(value)); }
export type CorrectionPaperDraftDto = ReturnType<typeof paperDraft>;
export function decodeCorrectionPaperWorkspace(value: unknown) {
  const row = object(decodeLocalJson(value)), results = object(row.results), figure = object(row.figure);
  return {
    results: { target: version(results.target), beforeTable: text(results.beforeTable), afterTable: text(results.afterTable), beforeText: text(results.beforeText),
      afterText: nullable(results.afterText, text), adopted: nullable(results.adopted, version) },
    figure: { target: version(figure.target), before: figureWords(figure.before), rows: array(figure.rows, raw => {
      const item = object(raw);
      return { label: text(item.label), before: points(item.before), after: points(item.after) };
    }), after: nullable(figure.after, figureWords), adopted: nullable(figure.adopted, version) },
    manuscript: row.manuscript == null ? null : { ...version(row.manuscript), draftId: id(object(row.manuscript).draftId) },
    blocks: array(row.blocks, raw => {
      const block = object(raw);
      return { blockId: id(block.blockId), kind: text(block.kind), section: text(block.section), title: text(block.title),
        before: text(block.before), proposed: text(block.proposed), action: oneOf(block.action, blockActions), editable: boolean(block.editable) };
    }), evidence: array(row.evidence, raw => {
      const item = object(raw);
      return { id: id(item.id), label: text(item.label), detail: text(item.detail) };
    }), drafts: array(row.drafts, paperDraft),
  };
}
export type CorrectionPaperWorkspaceDto = ReturnType<typeof decodeCorrectionPaperWorkspace>;
export function decodeCorrectionPaperPreview(value: unknown) {
  const row = object(decodeLocalJson(value));
  return { previewHash: digest(row.previewHash), ready: boolean(row.ready), summary: text(row.summary),
    figure: row.figure === undefined ? undefined : decodeComparisonFigurePreviewResult(row.figure), sentences: array(row.sentences, raw => {
    const sentence = object(raw), start = count(sentence.start), end = count(sentence.end), content = text(sentence.text);
    if (start >= end || end - start !== content.length) throw Error("invalid_observation_correction_projection");
    return { blockId: id(sentence.blockId), start, end, text: content, reviewed: boolean(sentence.reviewed) };
  }) };
}
export type CorrectionPaperPreviewDto = ReturnType<typeof decodeCorrectionPaperPreview>;

export interface CorrectionReplyAnswer { itemId: string; blockId: string; text: string; reason: string }
function deliveryDraftLink(value: unknown) {
  const row = object(value);
  return { draftId: id(row.draftId), manuscriptId: id(row.manuscriptId), manuscriptDraftId: id(row.manuscriptDraftId) };
}
export function decodeCorrectionReplyWorkspace(value: unknown) {
  const row = object(decodeLocalJson(value));
  return { version: count(row.version), blocks: array(row.blocks, raw => {
    const block = object(raw);
    return { blockId: id(block.blockId), section: text(block.section), text: text(block.text) };
  }), items: array(row.items, raw => {
    const item = object(raw);
    return { itemId: id(item.itemId), roundCandidateId: id(item.roundCandidateId), question: text(item.question), previous: text(item.previous), evidence: array(item.evidence, text),
      revisionId: id(item.revisionId), matrixRevisionId: id(item.matrixRevisionId), correctedRevisionId: nullable(item.correctedRevisionId, id),
      pendingReviewId: nullable(item.pendingReviewId, id) };
  }), facts: array(row.facts, text), confirmationDigest: digest(row.confirmationDigest), stage: oneOf(row.stage, ["write", "matrix", "replies", "done"] as const),
  pendingReviewId: nullable(row.pendingReviewId, id), deliveryHistoryId: row.deliveryHistoryId == null ? null : id(row.deliveryHistoryId),
  deliveryDraft: row.deliveryDraft == null ? null : deliveryDraftLink(row.deliveryDraft), answers: array(row.answers, raw => {
    const answer = object(raw);
    return { itemId: id(answer.itemId), blockId: id(answer.blockId), text: text(answer.text), reason: text(answer.reason) };
  }) };
}
export type CorrectionReplyWorkspaceDto = ReturnType<typeof decodeCorrectionReplyWorkspace>;
export function decodeCorrectionDeliveryDraft(value: unknown) {
  const row = object(decodeLocalJson(value)), selection = object(row.selection);
  return { draftId: id(row.draftId), manuscriptId: id(selection.manuscriptId), manuscriptDraftId: id(selection.draftId) };
}
