import { decodeLocalJson } from "./kernel-dto.js";
import type { MaterialSourceDto } from "./material-dto.js";
import type { MaterialSourceRefDto } from "./material-dto.js";

export interface ClaimMappingDto {
  id: string;
  sourceKey: string;
  start: number;
  end: number;
  claim: string;
  sourceKeys: string[];
  mappingStatus: "confirmed" | "uncertain" | "unavailable";
}
export interface ScreeningRulesDto {
  revision: number;
  object: string;
  time: string;
  region: string;
  materialTypes: string;
  include: string;
  exclude: string;
  confirmed: boolean;
}
export interface AnalysisMethodDto {
  schemaVersion: "1.0.0";
  id: "descriptive-statistics";
  version: "1.0.0";
  variables: { subject: string; group: string; value: string };
  missing: "exclude_value_keep_record";
  duplicates: "subject_group_value_keep_first" | "keep_all";
  seed: number;
}
export type WorkflowInputDto = {
  schemaVersion: "1.0.0";
  revision: number;
} & (
  | {
      kind: "claim_check";
      config: { document: string; mappings: ClaimMappingDto[] };
    }
  | {
      kind: "screening";
      config: { rules: ScreeningRulesDto; previousRunId: string | null };
    }
  | { kind: "evidence_matrix" | "literature_draft" | "results_draft"; config: Record<string, unknown> }
  | { kind: "opinion_decompose" | "opinion_reply"; config: Record<string, unknown> }
  | { kind: "manuscript_draft"; config: Record<string, unknown> }
  | {
      kind: "analysis";
      config: {
        sourceKey: string;
        format: "json" | "csv";
        method: AnalysisMethodDto;
        backend: "trusted_statistics" | "export_only" | "isolated_python";
        execution?: {kind:"python"|"notebook";source:string;digest:string;expectedArtifacts:string[]};
        dataDictionary: Record<string, string>;
      }
    }
  | {
      kind: "design_draft";
      config: {
        question: string;
        goal: string;
        briefVersionId: string | null;
        briefContext: Record<string, unknown> | null;
        selectedSources: MaterialSourceRefDto[];
        userContext: string;
      };
    }
);
export interface WorkflowResultDto {
  candidateId: string;
  name: string;
  kind: WorkflowInputDto["kind"];
  rows: Record<string, unknown>[];
  total: number;
  shown: number;
  identity: Record<string, unknown>;
  executionStatus: string;
  digest: string;
  payload?: Record<string, unknown>;
  blockCount?: number;
  createdAt?: string;
}
export interface WorkflowResultsDto {
  input: WorkflowInputDto;
  results: WorkflowResultDto[];
  decisions: Record<string, unknown>[];
  claimCoverage?: {rowId:string;impactStatus:string;status:string;reason?:string;runId?:string;candidateId?:string;row?:Record<string,unknown>}[];
  duplicateRelations?: {
    left: string;
    right: string;
    kind: string;
    disposition: string;
  }[];
  counts: {
    total: number;
    processed: number;
    unprocessed: number;
    unread: number;
    failed: number | null;
    failedAttempts: number;
    needsHuman: number;
    duplicates: number;
    byStatus: Record<string, number>;
  };
  offset: number;
  limit: number;
  revision: number;
}
const record = (input: unknown): Record<string, unknown> => {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("invalid_workflow_projection");
  return input as Record<string, unknown>;
};
export function decodeWorkflowInput(input: unknown): WorkflowInputDto {
  decodeLocalJson(input);
  const v = record(input);
  if (
    v.schemaVersion !== "1.0.0" ||
    !Number.isSafeInteger(v.revision) ||
    Number(v.revision) < 1 ||
      !["claim_check", "screening", "analysis", "evidence_matrix", "literature_draft", "results_draft", "opinion_decompose", "opinion_reply", "design_draft", "manuscript_draft"].includes(String(v.kind))
  )
    throw Error("invalid_workflow_projection");
  const config = record(v.config);
  if (
    v.kind === "claim_check" &&
    (typeof config.document !== "string" || !Array.isArray(config.mappings))
  )
    throw Error("invalid_workflow_projection");
  if (v.kind === "screening" && typeof record(config.rules).confirmed !== "boolean")
    throw Error("invalid_workflow_projection");
  if (
    v.kind === "analysis" &&
    (typeof config.sourceKey !== "string" ||
      !["json", "csv"].includes(String(config.format)) ||
      !["trusted_statistics", "export_only", "isolated_python"].includes(String(config.backend)))
  )
    throw Error("invalid_workflow_projection");
  if (v.kind === "design_draft") {
    if (typeof config.question !== "string" || typeof config.goal !== "string" || !(config.briefVersionId === null || typeof config.briefVersionId === "string") ||
      !(config.briefContext === null || (config.briefContext && typeof config.briefContext === "object" && !Array.isArray(config.briefContext))) ||
      !Array.isArray(config.selectedSources) || typeof config.userContext !== "string") throw Error("invalid_workflow_projection");
  }
  return v as unknown as WorkflowInputDto;
}
export function decodeWorkflowResults(input: unknown): WorkflowResultsDto {
  decodeLocalJson(input);
  const v = record(input);
  decodeWorkflowInput(v.input);
  if (!Array.isArray(v.results) || !Array.isArray(v.decisions))
    throw Error("invalid_workflow_projection");
  for (const entry of v.results) {
    const row = record(entry);
    if (
      typeof row.candidateId !== "string" ||
      typeof row.name !== "string" ||
      !["claim_check", "screening", "analysis", "evidence_matrix", "literature_draft", "results_draft", "opinion_decompose", "opinion_reply", "design_draft", "manuscript_draft"].includes(String(row.kind)) ||
      !Array.isArray(row.rows) ||
      !Number.isSafeInteger(row.total) ||
      Number(row.total) < row.rows.length ||
      row.shown !== row.rows.length ||
      typeof row.executionStatus !== "string" ||
      typeof row.digest !== "string"
    )
      throw Error("invalid_workflow_projection");
    row.rows.forEach(record);
    record(row.identity);
    if (row.kind === "manuscript_draft") {
      const payload = record(row.payload);
      if (row.name !== "manuscript-draft.json" || !Number.isSafeInteger(row.blockCount) || Number(row.blockCount) < 0 || typeof row.createdAt !== "string" || !Number.isSafeInteger(Date.parse(row.createdAt)) || payload.schemaVersion !== "1.0.0" || payload.kind !== "manuscript_draft" || !Number.isSafeInteger(payload.workflowRevision) || typeof payload.manuscriptId !== "string" || typeof payload.draftId !== "string" || typeof payload.draftDigest !== "string" || !Array.isArray(payload.blocks)) throw Error("invalid_workflow_projection");
      for (const rawBlock of payload.blocks) {
        const block = record(rawBlock);
        if (typeof block.id !== "string" || typeof block.text !== "string" || !["expression", "restructure", "interpretation", "analysis_suggestion"].includes(String(block.editKind))) throw Error("invalid_workflow_projection");
      }
      if (Number(row.blockCount) !== payload.blocks.length) throw Error("invalid_workflow_projection");
    }
  }
  v.decisions.forEach(record);
  const counts = record(v.counts);
  for (const key of [
    "total",
    "processed",
    "unprocessed",
    "unread",
    "failedAttempts",
    "needsHuman",
    "duplicates",
  ])
    if (!Number.isSafeInteger(counts[key]) || Number(counts[key]) < 0)
      throw Error("invalid_workflow_projection");
  if (
    counts.failed !== null &&
    (!Number.isSafeInteger(counts.failed) || Number(counts.failed) < 0)
  )
    throw Error("invalid_workflow_projection");
  for (const count of Object.values(record(counts.byStatus)))
    if (!Number.isSafeInteger(count) || Number(count) < 0)
      throw Error("invalid_workflow_projection");
  for (const key of ["offset", "limit", "revision"])
    if (!Number.isSafeInteger(v[key]) || Number(v[key]) < 0)
      throw Error("invalid_workflow_projection");
  return v as unknown as WorkflowResultsDto;
}

/** Extract candidates only from real parsed text, preserving UTF-16 positions. */
export function extractClaimMappings(
  artifactId: string,
  revisionId: string,
  text: string,
  fragments: MaterialSourceDto["fragments"],
): ClaimMappingDto[] {
  const result: ClaimMappingDto[] = [];
  for (const fragment of fragments) {
    const { start, end } = fragment.locator;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      Number(start) < 0 ||
      Number(end) < Number(start) ||
      Number(end) > text.length
    )
      throw Error("invalid_source_location");
    const passage = text.slice(Number(start), Number(end));
    for (const match of passage.matchAll(
      /[^\r\n]+(?:\r?\n(?!\r?\n)[^\r\n]+)*/g,
    )) {
      const claim = match[0].trim();
      if (!claim) continue;
      const offset = match.index + match[0].indexOf(claim);
      result.push({
        id: `claim-${result.length + 1}`,
        sourceKey: `${artifactId}:${revisionId}:${fragment.id}`,
        start: offset,
        end: offset + claim.length,
        claim,
        sourceKeys: [],
        mappingStatus: "uncertain",
      });
    }
  }
  return result;
}
