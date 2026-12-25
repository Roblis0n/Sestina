import {
  agentFail, kernelHash, kernelRecord, kernelText, parseManuscriptEdits,
  type ManuscriptBlock, type ManuscriptDocument, type ManuscriptEditRecord, type ManuscriptEditReview, type ResultsSourceRef,
} from "@sestina/research";
import { sameManuscriptFields } from "./manuscript-collation.js";
import { reviewedCorrectionSentences, selectedPaperEvidence } from "./kernel-paper-evidence.js";
import type { ManuscriptEditEvidence } from "./kernel-manuscript-edit-evidence.js";

type Choice = NonNullable<ManuscriptEditRecord["correction"]>["choices"][number];
export interface PaperVersion { artifactId: string; revisionId: string }
export function historicalMethodText(language: ManuscriptDocument["language"], original: string) {
  return (language === "zh-CN" ? "【历史方法，本轮未复算】" : "[Historical method, not rerun in this correction] ") + original;
}
export interface PaperInput {
  results: PaperVersion;
  figure: PaperVersion;
  tableTitle: string;
  edits: { blockId: string; text: string }[];
}
export function correctionFigure(document: ManuscriptDocument) {
  const choices = document.authorEdit?.correction?.choices ?? agentFail("relation_mismatch");
  const selected = new Set(choices.filter(row => row.action === "replace").map(row => row.blockId));
  return document.sections.flatMap(section => section.blocks)
    .find(block => block.kind === "figure" && selected.has(block.id)) ?? agentFail("relation_mismatch");
}

export function paperBlocks(document: ManuscriptDocument, figureId: string, before: readonly ResultsSourceRef[],
  originalSources: readonly ResultsSourceRef[], table: string, caption: string) {
  const target = document.selection.results;
  const original = new Set(originalSources.map(ref => kernelHash(ref)));
  const sourceIds = new Set(before.map(ref => kernelHash(ref)));
  return document.sections.flatMap(section => section.blocks.map(block => {
    let action: Choice["action"] = "retain", proposed = block.text;
    const before = block.kind === "figure" ? [block.figureCaption, block.figureAltText].filter(Boolean).join("\n") : block.text;
    if (block.id === figureId) {
      action = "replace";
      proposed = caption;
    } else if (target && block.resultMaterialRef?.artifactId === target.artifactId && block.resultMaterialRef.revisionId === target.revisionId) {
      if (block.sourceBlockId === "results-table" && block.kind === "table") {
        action = "replace";
        proposed = table;
      } else if (block.sourceBlockId === "descriptive-interpretation") action = "edit";
    } else if (section.kind === "methods" && block.kind === "methods" && block.resultRefs.length === 1 &&
        block.resultRefs.every(ref => original.has(kernelHash(ref)))) {
      action = block.resultRefs.every(ref => sourceIds.has(kernelHash(ref))) ? "edit" : "remove";
      if (action === "edit" && block.basis === "executed_fact") proposed = "";
    } else if (section.kind === "methods" && block.kind === "prose" && block.basis === "missing" &&
        !block.resultRefs.length && !block.sourceRefs.length && !block.citations.length) action = "remove";
    if (action === "remove") proposed = "";
    return { blockId: block.id, section: section.kind, title: block.tableTitle ?? section.title, kind: block.kind,
      before, proposed, action, editable: action === "edit" };
  }));
}

/** The request names individual stable block IDs, never a replacement section. */
export function paperDecisions(blocks: ReturnType<typeof paperBlocks>, input: unknown, evidence: ManuscriptEditEvidence[]) {
  if (!Array.isArray(input) || input.length > blocks.length) agentFail("invalid_record");
  const entries = input.map(raw => kernelRecord(raw, ["blockId", "action", "text", "reviews"]));
  const selected = new Map(entries.map(entry => [entry.blockId, entry]));
  if (selected.size !== entries.length) agentFail("invalid_record");
  const choices: Choice[] = [];
  const edits: { blockId: string; text: string; reviews: ManuscriptEditReview[] }[] = [];
  const records: ManuscriptEditRecord["edits"] = [];
  const sentences = [];
  let ready = true;
  for (const block of blocks) {
    const { blockId, action } = block;
    const entry = selected.get(blockId);
    if (!entry) { ready = false; continue; }
    selected.delete(blockId);
    const historical = entry.action === "historical" && action === "remove" && block.kind === "methods" && block.section === "methods";
    if (!historical && action !== entry.action) agentFail("manuscript_scope_violation");
    choices.push({ blockId, action: historical ? "historical" : action });
    if (action !== "edit") {
      if (entry.text !== undefined || entry.reviews !== undefined) agentFail("manuscript_scope_violation");
      continue;
    }
    const text = entry.text === undefined ? block.proposed : entry.text;
    kernelText(text, 2_097_152, true);
    if (!text.trim()) { ready = false; continue; }
    if (!sameManuscriptFields(block.before, text)) agentFail("manuscript_scope_violation");
    const edit = parseManuscriptEdits([{ blockId, text, reason: "", reviews: entry.reviews }])[0] ?? agentFail("invalid_record");
    const inspected = reviewedCorrectionSentences(text, edit.reviews, evidence);
    if (inspected.some(row => !row.reviewed)) ready = false;
    sentences.push(...inspected.map(({ start, end, text, reviewed }) => ({ blockId, start, end, text, reviewed })));
    edits.push({ blockId, text, reviews: edit.reviews });
    records.push({ blockId, beforeDigest: kernelHash(block.before), afterDigest: kernelHash(text),
      reason: "按更正后的运行逐句复核。 / Rechecked against the corrected outputs.", replySentenceIds: [],
      reviews: edit.reviews, evidenceDigest: kernelHash(selectedPaperEvidence(evidence, edit.reviews)) });
  }
  if (selected.size) agentFail("relation_mismatch");
  return { ready: ready && Boolean(edits.length), edits, choices, records, sentences };
}

export function validatePaperEdits(parent: ManuscriptDocument, operation: ManuscriptEditRecord, input: PaperInput,
  figureBlock: ManuscriptBlock, before: readonly ResultsSourceRef[], original: readonly ResultsSourceRef[],
  evidence: ManuscriptEditEvidence[]) {
  const correction = operation.correction ?? agentFail("authority_required");
  const { results, figure, tableTitle, edits } = input;
  if (correction.sourceDigest !== kernelHash({ results, figure, tableTitle, refs: figureBlock.resultRefs }))
    agentFail("manuscript_binding_changed");
  const prior = parent.sections.flatMap(section => section.blocks).find(block => block.id === figureBlock.id);
  if (prior?.figureRef?.artifactId !== figure.artifactId || kernelHash(prior.resultRefs) !== kernelHash(before))
    agentFail("figure_binding_changed");
  const blocks = paperBlocks(parent, figureBlock.id, before, original, "", "");
  const decisions = paperDecisions(blocks, correction.choices.map(choice => {
    if (choice.action !== "edit") return choice;
    return { ...choice, text: edits.find(edit => edit.blockId === choice.blockId)?.text,
      reviews: operation.edits.find(edit => edit.blockId === choice.blockId)?.reviews };
  }), evidence);
  if (!decisions.ready || kernelHash(decisions.records) !== kernelHash(operation.edits) ||
      kernelHash(decisions.choices) !== kernelHash(correction.choices)) agentFail("manuscript_binding_changed");
}
