import {
  kernelRecord,
  kernelText,
  kernelInteger,
  kernelHash,
  kernelSha,
  kernelBytesHash,
} from "./records.js";
import { agentFail, agentId, agentInt } from "./agent.js";
import {
  parseAnalysisMethod,
  parseAnalysisPreparationCommitment,
  inspectAnalysisNotebook,
} from "./analysis-workflow.js";
import { importBibliography } from "./bibliography.js";
import { parseLiteratureConfig } from "./literature.js";
import { parseResultsDraftConfig } from "./results.js";
import { parseResultsSourceProjection, parseResultsSourceRef, resultsSourceId, type ResultsSelectedSource } from "./results.js";
import { parseMaterialSourceRef } from "../artifact/managed-material.js";
import { parseDesignDraftConfig, type DesignDraftConfig } from "./design.js";
import { parseManuscriptDraftConfig, type ManuscriptDraftConfig } from "./manuscript.js";
import { parseOpinionDocxCommentOrigin, type OpinionDocxCommentOrigin } from "./opinions.js";
import { opinionTaskAuthorContext } from "./opinion-author-links.js";

export const WORKFLOW_SCHEMA = "1.0.0" as const;
export const CLAIM_VERDICTS = [
  "supported",
  "partially_supported",
  "contradicted",
  "insufficient_evidence",
  "source_unavailable",
  "mapping_uncertain",
] as const;
export const SCREENING_VERDICTS = [
  "include_candidate",
  "exclude_candidate",
  "needs_human",
  "unreadable",
  "duplicate_candidate",
] as const;
export interface ClaimMapping {
  id: string;
  sourceKey: string;
  start: number;
  end: number;
  claim: string;
  sourceKeys: string[];
  mappingStatus: "confirmed" | "uncertain" | "unavailable";
}
export interface ClaimIncrementalSelection {
  rowId: string;
  runId: string;
  candidateId: string;
  rowDigest: string;
  bindingHash: string;
  mode: "recheck" | "reuse";
}
export interface ClaimIncremental {
  originRunId: string;
  planHash: string;
  selected: ClaimIncrementalSelection[];
  coverage: {rowId:string;status:string}[];
}
export function parseClaimIncremental(input: unknown): ClaimIncremental {
  const v=kernelRecord(input,["originRunId","planHash","selected","coverage"]);
  agentId(v.originRunId); kernelSha(v.planHash);
  if(!Array.isArray(v.selected)||!v.selected.length||v.selected.length>256||!Array.isArray(v.coverage)||v.coverage.length>256)agentFail("invalid_record");
  for(const raw of v.selected){const s=kernelRecord(raw,["rowId","runId","candidateId","rowDigest","bindingHash","mode"]);for(const k of ["rowId","runId","candidateId"])agentId(s[k]);kernelSha(s.rowDigest);kernelSha(s.bindingHash);if(!["recheck","reuse"].includes(String(s.mode)))agentFail("invalid_record");}
  for(const raw of v.coverage){const c=kernelRecord(raw,["rowId","status"]);agentId(c.rowId);if(!["stale","blocked","needs_review","reusable","unknown"].includes(String(c.status)))agentFail("invalid_record");}
  const selected=v.selected as ClaimIncrementalSelection[],coverage=v.coverage as ClaimIncremental["coverage"];
  if(new Set(selected.map(s=>s.rowId)).size!==selected.length||new Set(coverage.map(c=>c.rowId)).size!==coverage.length||selected.some(s=>!coverage.some(c=>c.rowId===s.rowId)))agentFail("invalid_record");
  return v as unknown as ClaimIncremental;
}
export interface ScreeningRules {
  revision: number;
  object: string;
  time: string;
  region: string;
  materialTypes: string;
  include: string;
  exclude: string;
  confirmed: true;
}
export interface WorkflowInput {
  schemaVersion: typeof WORKFLOW_SCHEMA;
  kind: "claim_check" | "screening" | "analysis" | "evidence_matrix" | "literature_draft" | "results_draft" | "opinion_decompose" | "opinion_reply" | "design_draft" | "manuscript_draft";
  revision: number;
  config: Record<string, unknown>;
}
export interface OpinionDecomposeConfig {
  roundCandidateId: string;
  draftCandidateId: string;
  commentIds: string[];
  manuscript: { artifactId: string; revisionId: string; digest: string };
  comments: (
    | { id: string; text: string; sourceKey: string; start: number; end: number; docxOrigin?: never }
    | { id: string; text: string; sourceKey?: never; start: number; end: number; docxOrigin: OpinionDocxCommentOrigin }
  )[];
  confirmed: true;
}
export interface OpinionReplyConfig {
  roundCandidateId: string;
  draftCandidateId: string;
  matrix: { artifactId: string; revisionId: string; receiptId: string };
  scope: string[];
  authorReasons: { itemId: string; disposition: string; reason: string }[];
  evidenceRefs: ReturnType<typeof parseMaterialSourceRef>[];
  materialRefs?: ReturnType<typeof parseMaterialSourceRef>[];
  items?: Record<string, unknown>[];
  selectedResults: ResultsSelectedSource[];
  confirmed: true;
}
export type DesignDraftWorkflowConfig = DesignDraftConfig;
export type ManuscriptDraftWorkflowConfig = ManuscriptDraftConfig;
export interface WorkflowCitation {
  sourceKey: string;
  start: number;
  end: number;
  quote: string;
}
export interface WorkflowRow {
  id: string;
  status: string;
  reason: string;
  citations: WorkflowCitation[];
  unverified: string[];
  inference:
    | "descriptive"
    | "association"
    | "causal"
    | "generalization"
    | "contrary"
    | "not_applicable";
  metadataCorrection?: string;
  textRevision?: string;
  reusedFrom?: { runId: string; candidateId: string };
}
export interface WorkflowResult {
  schemaVersion: typeof WORKFLOW_SCHEMA;
  kind: "claim_check" | "screening";
  workflowRevision: number;
  rulesRevision: number | null;
  rows: WorkflowRow[];
}
function strings(v: unknown, max = 128): string[] {
  if (!Array.isArray(v) || v.length > max) agentFail("invalid_record");
  for (const x of v) kernelText(x, 8192);
  return v as string[];
}
export function workflowKey(v: unknown): asserts v is string {
  kernelText(v, 512);
  if (v.split(":").length !== 3) agentFail("invalid_record");
}

function parseOpinionDecomposeComment(input: unknown, commentIds: readonly string[]) {
  const row = kernelRecord(input, ["id", "text", "sourceKey", "start", "end", "docxOrigin"]);
  agentId(row.id); agentInt(row.start); agentInt(row.end);
  kernelText(row.text, row.docxOrigin === undefined ? 16384 : 2_097_152);
  if (row.end <= row.start || row.end - row.start !== row.text.length || !commentIds.includes(row.id)) agentFail("invalid_record");
  if (row.docxOrigin !== undefined) {
    if (row.sourceKey !== undefined || row.start !== 0 || row.end !== row.text.length) agentFail("invalid_record");
    return { id: row.id, text: row.text, start: row.start, end: row.end, docxOrigin: parseOpinionDocxCommentOrigin(row.docxOrigin) };
  }
  workflowKey(row.sourceKey);
  return { id: row.id, text: row.text, sourceKey: row.sourceKey, start: row.start, end: row.end };
}

export function parseClaimMapping(input: unknown): ClaimMapping {
  const v = kernelRecord(input, [
    "id",
    "sourceKey",
    "start",
    "end",
    "claim",
    "sourceKeys",
    "mappingStatus",
  ]);
  agentId(v.id);
  workflowKey(v.sourceKey);
  agentInt(v.start);
  agentInt(v.end);
  kernelText(v.claim, 16384);
  if (
    v.end <= v.start ||
    !["confirmed", "uncertain", "unavailable"].includes(String(v.mappingStatus))
  )
    agentFail("invalid_record");
  strings(v.sourceKeys).forEach(workflowKey);
  return v as unknown as ClaimMapping;
}
export function parseScreeningRules(input: unknown): ScreeningRules {
  const v = kernelRecord(input, [
    "revision",
    "object",
    "time",
    "region",
    "materialTypes",
    "include",
    "exclude",
    "confirmed",
  ]);
  kernelInteger(v.revision, 1);
  for (const key of [
    "object",
    "time",
    "region",
    "materialTypes",
    "include",
    "exclude",
  ])
    kernelText(v[key], 8192);
  if (v.confirmed !== true) agentFail("authority_required");
  return v as unknown as ScreeningRules;
}
export function parseWorkflowInput(input: unknown): WorkflowInput {
  const v = kernelRecord(input, [
    "schemaVersion",
    "kind",
    "revision",
    "config",
  ]);
  if (v.schemaVersion !== WORKFLOW_SCHEMA) agentFail("unsupported_schema");
  kernelInteger(v.revision, 1);
  if (v.kind === "claim_check") {
    const c = kernelRecord(v.config, ["document", "mappings", "incremental"]);
    workflowKey(c.document);
    if (
      !Array.isArray(c.mappings) ||
      (!c.mappings.length && c.incremental === undefined) ||
      c.mappings.length > 256
    )
      agentFail("invalid_record");
    const rows = c.mappings.map(parseClaimMapping);
    if(c.incremental!==undefined){const inc=parseClaimIncremental(c.incremental);if(kernelHash(inc.selected.filter(s=>s.mode==="recheck").map(s=>s.rowId).sort())!==kernelHash(rows.map(m=>m.id).sort()))agentFail("invalid_record");}
    if (
      new Set(rows.map((r) => r.id)).size !== rows.length ||
      rows.some(
        (r) =>
          r.sourceKey.split(":").slice(0, 2).join(":") !==
          String(c.document).split(":").slice(0, 2).join(":"),
      )
    )
      agentFail("invalid_record");
  } else if (v.kind === "screening") {
    const c = kernelRecord(v.config, ["rules", "previousRunId"]);
    parseScreeningRules(c.rules);
    if (c.previousRunId !== null) agentId(c.previousRunId);
  } else if (v.kind === "evidence_matrix" || v.kind === "literature_draft") {
    parseLiteratureConfig(v.kind, v.config);
  } else if (v.kind === "results_draft") {
    v.config = parseResultsDraftConfig(v.config);
  } else if (v.kind === "opinion_decompose") {
    const c = kernelRecord(v.config, ["roundCandidateId", "draftCandidateId", "commentIds", "manuscript", "comments", "confirmed"]);
    agentId(c.roundCandidateId);
    agentId(c.draftCandidateId);
    const commentIds = strings(c.commentIds, 128);
    if (!commentIds.length || new Set(commentIds).size !== commentIds.length) agentFail("invalid_record");
    const manuscript = kernelRecord(c.manuscript, ["artifactId", "revisionId", "digest"]);
    agentId(manuscript.artifactId); agentId(manuscript.revisionId); kernelSha(manuscript.digest);
    if (c.confirmed !== true || !Array.isArray(c.comments) || !c.comments.length || c.comments.length > 128) agentFail("authority_required");
    const comments = c.comments.map((raw) => parseOpinionDecomposeComment(raw, commentIds));
    if (new Set(comments.map((row) => row.id)).size !== comments.length || commentIds.some((id) => !comments.some((row) => row.id === id))) agentFail("invalid_record");
    c.commentIds = commentIds; c.comments = comments;
  } else if (v.kind === "opinion_reply") {
    const c = kernelRecord(v.config, ["roundCandidateId", "draftCandidateId", "matrix", "scope", "authorReasons", "evidenceRefs", "materialRefs", "items", "selectedResults", "confirmed"]);
    agentId(c.roundCandidateId); agentId(c.draftCandidateId);
    const matrix = kernelRecord(c.matrix, ["artifactId", "revisionId", "receiptId"]);
    agentId(matrix.artifactId); agentId(matrix.revisionId); agentId(matrix.receiptId);
    const scope = strings(c.scope, 128); if (!scope.length || new Set(scope).size !== scope.length) agentFail("invalid_record");
    if (!Array.isArray(c.authorReasons) || c.authorReasons.length > 128) agentFail("invalid_record");
    const authorReasons = c.authorReasons.map((raw) => {
      const row = kernelRecord(raw, ["itemId", "disposition", "reason"]);
      agentId(row.itemId); kernelText(row.disposition, 32); kernelText(row.reason, 4096, true);
      if (!scope.includes(row.itemId)) agentFail("relation_mismatch");
      return row;
    });
    const evidenceRefs = Array.isArray(c.evidenceRefs) && c.evidenceRefs.length <= 64 ? c.evidenceRefs.map(parseMaterialSourceRef) : agentFail("invalid_record");
    const materialRefs = c.materialRefs === undefined ? undefined : Array.isArray(c.materialRefs) && c.materialRefs.length <= 128 ? c.materialRefs.map(parseMaterialSourceRef) : agentFail("invalid_record");
    if (c.items !== undefined && (!Array.isArray(c.items) || c.items.length > 128)) agentFail("invalid_record");
    if (!Array.isArray(c.selectedResults) || c.selectedResults.length > 16) agentFail("invalid_record");
    const selectedResults = c.selectedResults.map((raw) => {
      const selected = kernelRecord(raw, ["sourceId", "ref", "projection", "projectionDigest"]), ref = parseResultsSourceRef(selected.ref), projection = parseResultsSourceProjection(selected.projection);
      kernelSha(selected.projectionDigest);
      if (selected.sourceId !== resultsSourceId(ref) || projection.sourceId !== selected.sourceId || kernelHash(projection.ref) !== kernelHash(ref) || kernelHash(projection) !== selected.projectionDigest) agentFail("result_unproven");
      return { sourceId: selected.sourceId, ref, projection, projectionDigest: selected.projectionDigest };
    });
    if (new Set(selectedResults.map((source) => source.sourceId)).size !== selectedResults.length || c.confirmed !== true) agentFail("authority_required");
    const authorContext = opinionTaskAuthorContext(c);
    if (authorContext && (authorReasons.length || evidenceRefs.length || selectedResults.length || !materialRefs ||
      authorContext.items.length !== scope.length || authorContext.items.some(item => !scope.includes(item.id)))) agentFail("opinion_author_basis_local_only");
    c.scope = scope; c.authorReasons = authorReasons; c.evidenceRefs = evidenceRefs; c.selectedResults = selectedResults;
    if (materialRefs) c.materialRefs = materialRefs;
  } else if (v.kind === "design_draft") {
    v.config = parseDesignDraftConfig(v.config);
  } else if (v.kind === "manuscript_draft") {
    v.config = parseManuscriptDraftConfig(v.config);
  } else if (v.kind === "analysis") {
    const c = kernelRecord(v.config, [
      "sourceKey",
      "format",
      "method",
      "backend",
      "dataDictionary",
      "execution",
      "preparation",
    ]);
    workflowKey(c.sourceKey);
    if (
      !["json", "csv"].includes(String(c.format)) ||
      !["trusted_statistics", "export_only", "isolated_python"].includes(String(c.backend))
    )
      agentFail("invalid_record");
    const method = parseAnalysisMethod(c.method);
    if ((method.id === "welch-two-sample" || method.id === "ols-hc3") && (c.backend !== "isolated_python" || c.execution !== undefined)) agentFail("permission_denied");
    if (method.id === "welch-two-sample" || method.id === "ols-hc3" || method.version === "2.0.0") {
      parseAnalysisPreparationCommitment(c.preparation, method);
    } else if (c.preparation !== undefined) agentFail("invalid_record");
    if (c.execution !== undefined) {
      if (c.backend !== "isolated_python") agentFail("permission_denied");
      const execution = kernelRecord(c.execution, ["kind", "source", "digest", "expectedArtifacts"]);
      if (!["python", "notebook"].includes(String(execution.kind))) agentFail("invalid_record");
      kernelText(execution.source, 131072); kernelSha(execution.digest);
      if (!Array.isArray(execution.expectedArtifacts) || execution.expectedArtifacts.length < 1 || execution.expectedArtifacts.length > 4 || new Set(execution.expectedArtifacts).size !== execution.expectedArtifacts.length || execution.expectedArtifacts.some(name=>!["statistics.json","result.json","result.csv","result.txt"].includes(String(name)))) agentFail("invalid_record");
      if (kernelBytesHash(execution.source) !== execution.digest) agentFail("source_changed");
      if (execution.kind === "notebook") inspectAnalysisNotebook(execution.source);
    }
    if (
      !c.dataDictionary ||
      typeof c.dataDictionary !== "object" ||
      Array.isArray(c.dataDictionary) ||
      Object.keys(c.dataDictionary).length > 128
    )
      agentFail("invalid_record");
    Object.entries(c.dataDictionary).forEach(([k, value]) => {
      kernelText(k, 128);
      kernelText(value, 2048);
    });
  } else agentFail("invalid_record");
  if (Buffer.byteLength(JSON.stringify(v)) > 262144)
    agentFail("output_limit_exceeded");
  return v as unknown as WorkflowInput;
}
export function parseWorkflowResult(input: unknown): WorkflowResult {
  const v = kernelRecord(input, [
    "schemaVersion",
    "kind",
    "workflowRevision",
    "rulesRevision",
    "rows",
  ]);
  if (v.schemaVersion !== WORKFLOW_SCHEMA) agentFail("unsupported_schema");
  kernelInteger(v.workflowRevision, 1);
  const statuses =
    v.kind === "claim_check"
      ? CLAIM_VERDICTS
      : v.kind === "screening"
        ? SCREENING_VERDICTS
        : agentFail("invalid_record");
  if (v.kind === "screening") kernelInteger(v.rulesRevision, 1);
  else if (v.rulesRevision !== null) agentFail("invalid_record");
  if (!Array.isArray(v.rows) || !v.rows.length || v.rows.length > 1024)
    agentFail("invalid_record");
  for (const raw of v.rows) {
    const r = kernelRecord(raw, [
      "id",
      "status",
      "reason",
      "citations",
      "unverified",
      "inference",
      "metadataCorrection",
      "textRevision",
      "reusedFrom",
    ]);
    if (r.reusedFrom !== undefined) {
      const from = kernelRecord(r.reusedFrom, ["runId", "candidateId"]);
      agentId(from.runId);
      agentId(from.candidateId);
    }
    agentId(r.id);
    kernelText(r.reason, 8192);
    strings(r.unverified, 64);
    if (
      !(statuses as readonly unknown[]).includes(r.status) ||
      ![
        "descriptive",
        "association",
        "causal",
        "generalization",
        "contrary",
        "not_applicable",
      ].includes(String(r.inference))
    )
      agentFail("invalid_record");
    if (!Array.isArray(r.citations) || r.citations.length > 128)
      agentFail("invalid_record");
    for (const raw of r.citations) {
      const c = kernelRecord(raw, ["sourceKey", "start", "end", "quote"]);
      workflowKey(c.sourceKey);
      agentInt(c.start);
      agentInt(c.end);
      kernelText(c.quote, 2048);
      if (c.end <= c.start || c.end - c.start !== c.quote.length)
        agentFail("invalid_record");
    }
    for (const key of ["metadataCorrection", "textRevision"])
      if (r[key] !== undefined) kernelText(r[key], 8192);
  }
  if (new Set(v.rows.map((r) => (r as WorkflowRow).id)).size !== v.rows.length)
    agentFail("invalid_record");
  return v as unknown as WorkflowResult;
}
/** RFC 4180 field quoting and equal-width records, also accepting LF or CR line endings.
 * The validator keeps CSV as passive text and never evaluates spreadsheet formulae.
 * Reference: https://www.rfc-editor.org/rfc/rfc4180#section-2 . */
function validateCsvOutput(text: string) {
  let state: "start" | "unquoted" | "quoted" | "closed" = "start";
  let columns = 1,
    expectedColumns: number | undefined,
    rows = 0,
    rowStarted = false;
  const record = () => {
    if (columns > 256 || ++rows > 20_000) agentFail("output_limit_exceeded");
    expectedColumns ??= columns;
    if (columns !== expectedColumns) agentFail("invalid_record");
    columns = 1;
    state = "start";
    rowStarted = false;
  };
  for (
    let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    index < text.length;
    index++
  ) {
    const c = text[index];
    if (state === "quoted") {
      if (c === '"') {
        if (text[index + 1] === '"') index++;
        else state = "closed";
      }
      continue;
    }
    if (c === ",") {
      if (++columns > 256) agentFail("output_limit_exceeded");
      state = "start";
      rowStarted = true;
    } else if (c === "\r" || c === "\n") {
      record();
      if (c === "\r" && text[index + 1] === "\n") index++;
    } else if (c === '"') {
      if (state !== "start") agentFail("invalid_record");
      state = "quoted";
      rowStarted = true;
    } else {
      if (state === "closed") agentFail("invalid_record");
      state = "unquoted";
      rowStarted = true;
    }
  }
  if (state === "quoted") agentFail("invalid_record");
  if (rowStarted) record();
}
export function validateManagedOutput(name: string, text: string) {
  if (
    !/^[a-zA-Z0-9\u3400-\u9fff _-]+\.(md|py|txt|json|csv|bib|ris|ipynb)$/.test(
      name,
    )
  )
    agentFail("permission_denied");
  if (Buffer.byteLength(text) > 2097152) agentFail("output_limit_exceeded");
  if (/\.(json|ipynb)$/.test(name)) {
    let v: unknown;
    try {
      v = JSON.parse(text);
    } catch {
      agentFail("invalid_record");
    }
    const visit = (x: unknown, depth: number) => {
      if (depth > 32) agentFail("invalid_record");
      if (x && typeof x === "object")
        for (const [k, y] of Object.entries(x)) {
          if (["__proto__", "prototype", "constructor"].includes(k))
            agentFail("invalid_record");
          visit(y, depth + 1);
        }
    };
    visit(v, 0);
    if (name.endsWith(".ipynb")) inspectAnalysisNotebook(text);
  }
  if (name.endsWith(".csv")) validateCsvOutput(text);
  if (name.endsWith(".bib")) importBibliography("bibtex", text);
  if (name.endsWith(".ris")) importBibliography("ris", text);
  return {
    format: name.slice(name.lastIndexOf(".") + 1),
    bytes: Buffer.byteLength(text),
  };
}
/** Reuse is conservative: only an identical rule and identical material revision can be reused. */
export function screeningRuleImpact(
  previous: ScreeningRules,
  next: ScreeningRules,
) {
  const keys = [
    "object",
    "time",
    "region",
    "materialTypes",
    "include",
    "exclude",
  ] as const;
  const changed = keys.filter((k) => previous[k] !== next[k]);
  return {
    changed,
    reuseAllowed: changed.length === 0,
    previousDigest: kernelHash(previous),
    nextDigest: kernelHash(next),
  };
}
