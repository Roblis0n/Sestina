import { agentFail, agentId, agentInt } from "./agent.js";
import { kernelHash, kernelId, kernelRecord, kernelText } from "./records.js";
import { manuscriptBibliographyReferenceId, manuscriptCitationReferenceId, parseManuscriptCitation, parseManuscriptReference,
  type ManuscriptCitation, type ManuscriptReference } from "./manuscript.js";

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
  | (OpinionAuthorLocated & { kind: "text_change"; base: OpinionAuthorVersionRef; after: OpinionAuthorVersionRef;
    before: OpinionAuthorTextRange | null; afterText: OpinionAuthorTextRange | null })
  | (OpinionAuthorCitationFact & { kind: "citation_added" | "citation_removed"; base: OpinionAuthorVersionRef; after: OpinionAuthorVersionRef })
  | (OpinionAuthorCitationFact & { kind: "current_excerpt"; version: OpinionAuthorVersionRef });
export interface OpinionAuthorAssociation { id: string; itemId: string; reason: string; fact: OpinionAuthorFact }
export interface OpinionAuthorChoice { id: string; fact: OpinionAuthorFact }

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
