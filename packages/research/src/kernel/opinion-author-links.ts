import { agentFail, agentId, agentInt } from "./agent.js";
import { kernelHash, kernelId, kernelRecord, kernelSha, kernelText } from "./records.js";
import { parseMaterialSourceRef, type MaterialSourceRef } from "../artifact/managed-material.js";
import { manuscriptBibliographyReferenceId, manuscriptCitationReferenceId, parseManuscriptCitation, parseManuscriptReference, parseManuscriptStatementReview,
  type ManuscriptCitation, type ManuscriptReference, type ManuscriptStatementReview } from "./manuscript.js";
import { parseManuscriptMappingBasis, type ManuscriptMappingBasis } from "./manuscript-mapping-basis.js";
import { parseResultsSourceRef, type ResultsSourceRef } from "./results.js";

/** Identifies an exact formally adopted version, not an editable draft. */
export interface OpinionAuthorVersionRef {
  manuscriptId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  receiptId: string;
}
export interface OpinionAuthorTextRange { start: number; end: number; text: string }
export interface OpinionAuthorLocated { sectionId: string; blockId: string }
export interface OpinionAuthorCitationFact extends OpinionAuthorLocated {
  citation: ManuscriptCitation;
  reference: ManuscriptReference;
  /** Zero-based occurrence of the exact citation in this block. */
  occurrence: number;
}
/** Facts describe what the document contains; they do not establish a scientific claim. */
export type OpinionAuthorFact =
  | (OpinionAuthorLocated & { kind: "analysis_units"; version: OpinionAuthorVersionRef; sourceRef: ResultsSourceRef;
    via?: ResultsSourceRef; referenceVersion?: number; confirmationDigest: string; subjectField: string | null;
    group: { kind: "overall" | "missing"; group: null } | { kind: "group"; group: string };
    effectiveRows: number; distinctSubjects: number | null; recordMean: number | null;
    supplement?: { candidateId: string; digest: string; subjectMean: number; difference: number | null } })
  | (OpinionAuthorLocated & { kind: "text_change"; base: OpinionAuthorVersionRef; after: OpinionAuthorVersionRef;
    before: OpinionAuthorTextRange | null; afterText: OpinionAuthorTextRange | null })
  | (OpinionAuthorLocated & { kind: "manuscript_statement_review"; base: OpinionAuthorVersionRef; after: OpinionAuthorVersionRef;
    review: ManuscriptStatementReview })
  | (OpinionAuthorLocated & { kind: "manuscript_mapping_observation"; version: OpinionAuthorVersionRef; basis: ManuscriptMappingBasis })
  | (OpinionAuthorLocated & { kind: "supplementary_group_comparison"; version: OpinionAuthorVersionRef; originalItemId: string;
    oldSourceRef: ResultsSourceRef; newSourceRef: ResultsSourceRef;
    group: { kind: "group"; group: string } | { kind: "missing"; group: null };
    before: { effectiveRows: number; mean: number | null }; after: { effectiveRows: number; mean: number | null } })
  | (OpinionAuthorLocated & { kind: "word_follow_up_overall_statistics"; version: OpinionAuthorVersionRef; originalItemId: string;
    oldSourceRef: ResultsSourceRef; newSourceRef: ResultsSourceRef })
  | (OpinionAuthorCitationFact & { kind: "citation_added" | "citation_removed"; base: OpinionAuthorVersionRef; after: OpinionAuthorVersionRef })
  | (OpinionAuthorCitationFact & { kind: "current_excerpt"; version: OpinionAuthorVersionRef });
export interface OpinionAuthorAssociation { id: string; itemId: string; reason: string; fact: OpinionAuthorFact }
export interface OpinionAuthorChoice { id: string; fact: OpinionAuthorFact }

interface OpinionTaskAuthorBasisIdentity { id: string; itemId: string; reason: string }
interface OpinionTaskCitation { title: string | null; authors: readonly string[]; year: number | null; doi: string | null }
export type OpinionTaskAuthorBasis = OpinionTaskAuthorBasisIdentity & (
  | { kind: "text_change"; before: OpinionAuthorTextRange | null; afterText: OpinionAuthorTextRange | null }
  | { kind: "citation_added" | "citation_removed"; reference: OpinionTaskCitation }
  | { kind: "current_excerpt"; reference: OpinionTaskCitation; excerpt: { sourceRef: MaterialSourceRef; start: number; end: number } }
);
export interface OpinionTaskAuthorContext {
  selectionDigest: string;
  dependencyArtifactIds: string[];
  items: { id: string; text: string; disposition: string; reason: string }[];
  authorBasis: OpinionTaskAuthorBasis[];
}

/** The existing reply contract already carries workflow-specific projections in items. */
export function opinionTaskAuthorContext(config: Record<string, unknown>): OpinionTaskAuthorContext | undefined {
  if (!Array.isArray(config.items)) return undefined;
  const entry = (config.items as unknown[]).find(item => item && typeof item === "object" && "kind" in item && item.kind === "author_reply_selection");
  if (!entry) return undefined;
  if (config.items.length !== 1) agentFail("invalid_record");
  return parseOpinionTaskAuthorContext(entry);
}

function parseOpinionTaskAuthorContext(input: unknown): OpinionTaskAuthorContext {
  const { kind: _kind, ...context } = kernelRecord(input, ["kind", "selectionDigest", "dependencyArtifactIds", "items", "authorBasis"]);
  void _kind;
  kernelSha(context.selectionDigest);
  if (!Array.isArray(context.dependencyArtifactIds) || !context.dependencyArtifactIds.length || context.dependencyArtifactIds.length > 1024 ||
    !Array.isArray(context.items) || !context.items.length || context.items.length > 128 ||
    !Array.isArray(context.authorBasis) || !context.authorBasis.length || context.authorBasis.length > 128) agentFail("invalid_record");
  for (const id of context.dependencyArtifactIds) kernelId(id, "rart_");
  for (const input of context.items) {
    const row = kernelRecord(input, ["id", "text", "disposition", "reason"]);
    agentId(row.id); kernelText(row.text, 2_097_152); kernelText(row.disposition, 32); kernelText(row.reason, 4096, true);
  }
  for (const input of context.authorBasis) {
    const row = kernelRecord(input, ["id", "itemId", "reason", "kind", "before", "afterText", "reference", "excerpt"]);
    agentId(row.id); agentId(row.itemId); kernelText(row.reason, 4096);
    if (row.kind === "text_change") {
      if (row.reference !== undefined || row.excerpt !== undefined) agentFail("invalid_record");
      parseTextRange(row.before); parseTextRange(row.afterText);
      continue;
    }
    if (row.before !== undefined || row.afterText !== undefined) agentFail("invalid_record");
    const reference = kernelRecord(row.reference, ["title", "authors", "year", "doi"]);
    if (reference.title !== null) kernelText(reference.title, 4096);
    if (reference.doi !== null) kernelText(reference.doi, 512);
    if (reference.year !== null) agentInt(reference.year, 9999);
    if (!Array.isArray(reference.authors) || reference.authors.length > 128) agentFail("invalid_record");
    for (const author of reference.authors) kernelText(author, 512);
    if (row.kind === "current_excerpt") {
      const excerpt = kernelRecord(row.excerpt, ["sourceRef", "start", "end"]);
      parseMaterialSourceRef(excerpt.sourceRef); agentInt(excerpt.start); agentInt(excerpt.end);
      if (excerpt.end <= excerpt.start) agentFail("invalid_record");
    } else if ((row.kind !== "citation_added" && row.kind !== "citation_removed") || row.excerpt !== undefined) agentFail("invalid_record");
  }
  const parsed = context as unknown as OpinionTaskAuthorContext;
  const itemIds = new Set(parsed.items.map(item => item.id));
  if (itemIds.size !== parsed.items.length || new Set(parsed.authorBasis.map(basis => basis.id)).size !== parsed.authorBasis.length ||
    parsed.authorBasis.some(basis => !itemIds.has(basis.itemId))) agentFail("invalid_record");
  return parsed;
}

export function parseOpinionAuthorVersion(input: unknown): OpinionAuthorVersionRef {
  const value = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId", "receiptId"]);
  kernelId(value.manuscriptId, "rman_"); agentId(value.draftId); kernelId(value.artifactId, "rart_");
  kernelId(value.revisionId, "rrev_"); kernelId(value.receiptId, "rrcp_");
  return { manuscriptId: value.manuscriptId, draftId: value.draftId, artifactId: value.artifactId, revisionId: value.revisionId, receiptId: value.receiptId };
}
function parseTextRange(input: unknown): OpinionAuthorTextRange | null {
  if (input === null) return null;
  const value = kernelRecord(input, ["start", "end", "text"]);
  agentInt(value.start); agentInt(value.end); kernelText(value.text, 2_097_152, true);
  if (value.end < value.start || value.end - value.start !== value.text.length || !value.text.isWellFormed()) agentFail("invalid_record");
  return { start: value.start, end: value.end, text: value.text };
}
export function parseOpinionAuthorFact(input: unknown): OpinionAuthorFact {
  if (input && typeof input === "object" && "kind" in input && input.kind === "analysis_units") {
    const v = kernelRecord(input, ["kind", "version", "sectionId", "blockId", "sourceRef", "via", "referenceVersion",
      "confirmationDigest", "group", "subjectField", "effectiveRows", "distinctSubjects", "recordMean", "supplement"]);
    agentId(v.sectionId); agentId(v.blockId); kernelSha(v.confirmationDigest); agentInt(v.effectiveRows);
    if (v.subjectField !== null) kernelText(v.subjectField, 512);
    if (v.distinctSubjects !== null) {
      agentInt(v.distinctSubjects);
      if (v.subjectField === null || v.distinctSubjects > v.effectiveRows || (v.distinctSubjects === 0) !== (v.effectiveRows === 0))
        agentFail("invalid_record");
    }
    if (v.referenceVersion !== undefined) {
      agentInt(v.referenceVersion);
      if (!v.referenceVersion) agentFail("invalid_record");
    }
    const sourceRef = parseResultsSourceRef(v.sourceRef), via = v.via === undefined ? undefined : parseResultsSourceRef(v.via);
    if (sourceRef.sourceKind !== "analysis-job" || sourceRef.output.name !== "statistics.json" ||
        via && (via.projectId !== sourceRef.projectId || via.runId === sourceRef.runId ||
        via.sourceKind !== "analysis-job" || via.output.name !== "statistics.json")) agentFail("relation_mismatch");
    const { kind, group } = kernelRecord(v.group, ["kind", "group"]);
    const scope = (kind === "overall" || kind === "missing") && group === null ? { kind, group } as const :
      kind === "group" && typeof group === "string" && group.length && group.length <= 512 ? { kind, group } as const : agentFail("invalid_record");
    const finite = (x: unknown) => typeof x === "number" && Number.isFinite(x) ? x : agentFail("invalid_record");
    const recordMean = v.recordMean === null ? null : finite(v.recordMean);
    if ((recordMean === null) !== (v.effectiveRows === 0)) agentFail("invalid_record");
    const supplement = (() => {
      if (v.supplement === undefined) return;
      if (!v.distinctSubjects || !v.subjectField) agentFail("invalid_record");
      const s = kernelRecord(v.supplement, ["candidateId", "digest", "subjectMean", "difference"]);
      agentId(s.candidateId); kernelSha(s.digest);
      return { candidateId: s.candidateId, digest: s.digest, subjectMean: finite(s.subjectMean),
        difference: s.difference === null ? null : finite(s.difference) };
    })();
    return { kind: input.kind, version: parseOpinionAuthorVersion(v.version), sectionId: v.sectionId, blockId: v.blockId,
      sourceRef, ...(via ? { via } : {}), ...(v.referenceVersion === undefined ? {} : { referenceVersion: v.referenceVersion }),
      subjectField: v.subjectField, group: scope, confirmationDigest: v.confirmationDigest, effectiveRows: v.effectiveRows,
      distinctSubjects: v.distinctSubjects, recordMean, ...(supplement ? { supplement } : {}) };
  }
  if (input && typeof input === "object" && "kind" in input && input.kind === "supplementary_group_comparison") {
    const v = kernelRecord(input, ["kind", "version", "sectionId", "blockId", "originalItemId", "oldSourceRef", "newSourceRef", "group", "before", "after"]);
    agentId(v.sectionId); agentId(v.blockId); agentId(v.originalItemId);
    const oldSourceRef = parseResultsSourceRef(v.oldSourceRef), newSourceRef = parseResultsSourceRef(v.newSourceRef);
    if (oldSourceRef.projectId !== newSourceRef.projectId || oldSourceRef.runId === newSourceRef.runId ||
        [oldSourceRef, newSourceRef].some(ref => ref.sourceKind !== "analysis-job" || ref.output.name !== "statistics.json"))
      agentFail("relation_mismatch");
    const { kind, group } = kernelRecord(v.group, ["kind", "group"]);
    const selected = kind === "missing" && group === null ? { kind, group } as const :
      kind === "group" && typeof group === "string" && group.length > 0 && group.length <= 512
        ? { kind, group } as const : agentFail("invalid_record");
    function sample(value: unknown) {
      const { effectiveRows, mean } = kernelRecord(value, ["effectiveRows", "mean"]);
      if (typeof effectiveRows !== "number" || !Number.isSafeInteger(effectiveRows) || effectiveRows < 0 ||
          !(mean === null || typeof mean === "number" && Number.isFinite(mean)) ||
          (effectiveRows === 0) !== (mean === null)) agentFail("invalid_record");
      return { effectiveRows, mean };
    }
    return { kind: input.kind, version: parseOpinionAuthorVersion(v.version), sectionId: v.sectionId, blockId: v.blockId,
      originalItemId: v.originalItemId, oldSourceRef, newSourceRef, group: selected, before: sample(v.before), after: sample(v.after) };
  }
  if (input && typeof input === "object" && "kind" in input && input.kind === "word_follow_up_overall_statistics") {
    const { sectionId, blockId, originalItemId, version, oldSourceRef, newSourceRef } =
      kernelRecord(input, ["kind", "version", "sectionId", "blockId", "originalItemId", "oldSourceRef", "newSourceRef"]);
    agentId(sectionId); agentId(blockId); agentId(originalItemId);
    const old = parseResultsSourceRef(oldSourceRef), next = parseResultsSourceRef(newSourceRef);
    if (old.projectId !== next.projectId || old.runId === next.runId ||
        old.sourceKind !== "analysis-job" || next.sourceKind !== "analysis-job" ||
        old.output.name !== "statistics.json" || next.output.name !== "statistics.json") agentFail("relation_mismatch");
    return { kind: input.kind, version: parseOpinionAuthorVersion(version), sectionId, blockId,
      originalItemId, oldSourceRef: old, newSourceRef: next };
  }
  if (input && typeof input === "object" && "kind" in input && input.kind === "manuscript_mapping_observation") {
    const value = kernelRecord(input, ["kind", "version", "sectionId", "blockId", "basis"]);
    agentId(value.sectionId); agentId(value.blockId);
    const version = parseOpinionAuthorVersion(value.version), basis = parseManuscriptMappingBasis(value.basis);
    if (kernelHash(version) !== kernelHash(basis.version) || value.sectionId !== basis.sectionId ||
        value.blockId !== basis.blockId || basis.observation.status !== "included" || basis.observation.value === null ||
        basis.observation.group !== basis.mapping.after || basis.mapping.newReference.record === null)
      agentFail("relation_mismatch");
    return { kind: input.kind, version, sectionId: value.sectionId, blockId: value.blockId, basis };
  }
  if (input && typeof input === "object" && "kind" in input && input.kind === "manuscript_statement_review") {
    const value = kernelRecord(input, ["kind", "base", "after", "sectionId", "blockId", "review"]);
    agentId(value.sectionId); agentId(value.blockId);
    const base = parseOpinionAuthorVersion(value.base), after = parseOpinionAuthorVersion(value.after);
    const review = parseManuscriptStatementReview(value.review);
    if (base.manuscriptId !== after.manuscriptId || base.artifactId !== after.artifactId ||
      base.revisionId === after.revisionId || base.draftId === after.draftId ||
      review.target.artifactId !== base.artifactId || review.target.revisionId !== base.revisionId ||
      review.target.draftId !== base.draftId || review.target.blockId !== value.blockId) agentFail("relation_mismatch");
    return { kind: input.kind, base, after, sectionId: value.sectionId, blockId: value.blockId, review };
  }
  const value = kernelRecord(input, ["kind", "base", "after", "version", "sectionId", "blockId", "before", "afterText", "citation", "reference", "occurrence"]);
  agentId(value.sectionId); agentId(value.blockId);
  if (value.kind === "text_change") {
    if (value.version !== undefined || value.citation !== undefined || value.reference !== undefined || value.occurrence !== undefined) agentFail("invalid_record");
    const base = parseOpinionAuthorVersion(value.base), after = parseOpinionAuthorVersion(value.after), before = parseTextRange(value.before), afterText = parseTextRange(value.afterText);
    if (base.manuscriptId !== after.manuscriptId || base.artifactId !== after.artifactId || base.revisionId === after.revisionId ||
      before === null && afterText === null || before !== null && afterText !== null && before.text === afterText.text) agentFail("relation_mismatch");
    return { kind: "text_change", base, after, sectionId: value.sectionId, blockId: value.blockId, before, afterText };
  }
  if (value.kind !== "citation_added" && value.kind !== "citation_removed" && value.kind !== "current_excerpt") agentFail("invalid_record");
  if (value.before !== undefined || value.afterText !== undefined) agentFail("invalid_record");
  const citation = parseManuscriptCitation(value.citation), reference = parseManuscriptReference(value.reference);
  agentInt(value.occurrence, 511);
  if (!citation.authorEvidence || !citation.referenceId || !reference.bibliographyBinding || !reference.bibliographyProjection ||
    citation.manuscriptLocation.sectionId !== value.sectionId || citation.manuscriptLocation.blockId !== value.blockId ||
    manuscriptCitationReferenceId(citation) !== reference.id || manuscriptBibliographyReferenceId(reference.bibliographyBinding) !== reference.id) agentFail("relation_mismatch");
  const located = { sectionId: value.sectionId, blockId: value.blockId, citation, reference, occurrence: value.occurrence };
  if (value.kind === "current_excerpt") {
    if (value.base !== undefined || value.after !== undefined) agentFail("invalid_record");
    return { kind: value.kind, version: parseOpinionAuthorVersion(value.version), ...located };
  }
  if (value.version !== undefined) agentFail("invalid_record");
  const base = parseOpinionAuthorVersion(value.base), after = parseOpinionAuthorVersion(value.after);
  if (base.manuscriptId !== after.manuscriptId || base.artifactId !== after.artifactId || base.revisionId === after.revisionId) agentFail("relation_mismatch");
  return { kind: value.kind, base, after, ...located };
}
export function authorFactId(fact: OpinionAuthorFact) { return `opn_author_fact_${kernelHash(fact).slice(0, 32)}`; }
export function authorAssociationId(itemId: string, fact: OpinionAuthorFact) {
  return `opn_author_assoc_${kernelHash({ itemId, fact }).slice(0, 32)}`;
}
export function parseOpinionAuthorAssociation(input: unknown): OpinionAuthorAssociation {
  const value = kernelRecord(input, ["id", "itemId", "reason", "fact"]);
  agentId(value.id); agentId(value.itemId); kernelText(value.reason, 4096);
  if (!value.reason.trim()) agentFail("invalid_record");
  const fact = parseOpinionAuthorFact(value.fact);
  if (value.id !== authorAssociationId(value.itemId, fact)) agentFail("relation_mismatch");
  return { id: value.id, itemId: value.itemId, reason: value.reason, fact };
}
