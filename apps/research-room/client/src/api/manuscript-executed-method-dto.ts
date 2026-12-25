import { decodeAnalysisTableJoinComparisonBasis } from "./analysis-table-join-dto.js";
import { decodeLocalJson } from "./kernel-dto.js";
import { decodeFigureAnalysisRef, decodeMaterialRef } from "./manuscript-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";
import { decodeResultsSources, type ResultsSourceDto } from "./results-dto.js";

type Comparison = ReturnType<typeof decodeAnalysisTableJoinComparisonBasis>;

export interface ManuscriptExecutedMethodPreviewDto {
  previewHash: string;
  existingMethodBlocks: { sectionId: string; blockId: string; text: string }[];
  source: ResultsSourceDto;
  sourceRefs: MaterialSourceRefDto[];
  evidence: {
    rulesMatch: boolean | null;
    sameObservations: boolean | null;
    observationCount: number;
    groupField: string | null;
    valueField: string;
    missingRule: string;
    duplicatesRule: string;
    numericConversion: string;
    missingMarkers: Record<string, string[]>;
    changesAvailable: boolean;
    changesCount: number;
    changesTruncated: boolean;
    changes: { key: string; before: string | null; after: string | null; truncated: boolean }[];
    comparison: Comparison | null;
  };
  suggestedText: string;
}

function invalid(): never { throw Error("invalid_manuscript_projection"); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const nullableText = (value: unknown) => value === null || typeof value === "string";
const nullableBoolean = (value: unknown) => value === null || typeof value === "boolean";

export function decodeManuscriptExecutedMethodPreview(input: unknown): ManuscriptExecutedMethodPreviewDto {
  const value = record(decodeLocalJson(input));
  if (!nonempty(value.previewHash) || !/^[a-f0-9]{64}$/u.test(value.previewHash) ||
      !nonempty(value.suggestedText) || !Array.isArray(value.existingMethodBlocks) ||
      !Array.isArray(value.sourceRefs)) invalid();
  for (const raw of value.existingMethodBlocks) {
    const block = record(raw);
    if (![block.sectionId, block.blockId, block.text].every(nonempty)) invalid();
  }
  const source = decodeResultsSources({ sources: [value.source] }).sources[0];
  if (source?.status !== "completed" || !source.preparationCommitment) invalid();
  const ref = decodeFigureAnalysisRef(source.ref);
  if (!ref.input || ref.output.name !== "statistics.json") invalid();
  const sourceRefs = value.sourceRefs.map(decodeMaterialRef);
  if (sourceRefs.some(item => item.projectId !== ref.projectId)) invalid();
  const evidence = record(value.evidence);
  const comparison = evidence.comparison === null ? null : decodeAnalysisTableJoinComparisonBasis(evidence.comparison);
  if (!nullableBoolean(evidence.rulesMatch) || !nullableBoolean(evidence.sameObservations) ||
      !Number.isSafeInteger(evidence.observationCount) || Number(evidence.observationCount) < 0 ||
      evidence.observationCount !== source.coverage.inputRows || !nullableText(evidence.groupField) ||
      ![evidence.valueField, evidence.missingRule, evidence.duplicatesRule, evidence.numericConversion].every(nonempty) ||
      typeof evidence.changesAvailable !== "boolean" || typeof evidence.changesTruncated !== "boolean" ||
      typeof evidence.changesCount !== "number" || !Number.isSafeInteger(evidence.changesCount) ||
      !Array.isArray(evidence.changes) || evidence.changes.length > 50 || evidence.changes.length > evidence.changesCount ||
      (!evidence.changesAvailable && evidence.changesCount !== 0)) invalid();
  for (const markers of Object.values(record(evidence.missingMarkers))) {
    if (!Array.isArray(markers) || markers.some(marker => typeof marker !== "string")) invalid();
  }
  for (const raw of evidence.changes) {
    const change = record(raw);
    if (typeof change.key !== "string" || !change.key.length || !nullableText(change.before) || !nullableText(change.after) ||
        typeof change.truncated !== "boolean" || (!change.truncated && change.before === change.after)) invalid();
  }
  if (comparison && (comparison.next.sourceRef.executionIdentity !== ref.executionIdentity ||
      comparison.next.sourceRef.output.digest !== ref.output.digest)) invalid();
  return value as unknown as ManuscriptExecutedMethodPreviewDto;
}
