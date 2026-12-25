import {
  agentFail, authorFactId, kernelHash, manuscriptCitationReferenceId, parseOpinionAuthorVersion,
  type ManuscriptBlock, type ManuscriptCitation, type ManuscriptDocument, type ManuscriptReference,
  type OpinionAuthorChoice, type OpinionAuthorFact, type OpinionAuthorTextRange, type OpinionAuthorVersionRef,
} from "@sestina/research";
import { rangeUnchanged } from "./opinion-version-impact.js";

interface DocumentVersion { version: OpinionAuthorVersionRef; document: ManuscriptDocument }
interface LocatedBlock { sectionId: string; block: ManuscriptBlock }
interface LocatedCitation { citation: ManuscriptCitation; reference: ManuscriptReference; occurrence: number }

function assertVersion({ version: raw, document }: DocumentVersion) {
  const version = parseOpinionAuthorVersion(raw);
  if (version.manuscriptId !== document.manuscriptId || version.draftId !== document.draftId) agentFail("relation_mismatch");
  return version;
}
function blocks(document: ManuscriptDocument) {
  return new Map(document.sections.flatMap(section => section.blocks.map(block => [block.id, { sectionId: section.id, block }] as const)));
}
function isAuthorBlock(block: ManuscriptBlock | undefined) {
  return Boolean(block && ["prose", "literature", "custom"].includes(block.kind) && ["author_claim", "hypothesis"].includes(block.basis) &&
    block.editOrigin?.kind === "author" && block.modelText === undefined && !block.literatureMaterialRef && !block.resultMaterialRef && !block.derivedFromBlocks?.length &&
    !block.resultRefs.length && !block.figureRef && !block.planRef && !block.reproductionReportId);
}
function authorCitations(document: ManuscriptDocument, row: LocatedBlock): LocatedCitation[] {
  const referenceMap = new Map(document.references.map(reference => [reference.id, reference])), counts = new Map<string, number>();
  return row.block.citations.flatMap(citation => {
    if (!citation.authorEvidence) return [];
    const reference = referenceMap.get(manuscriptCitationReferenceId(citation));
    if (!reference?.bibliographyBinding || !reference.bibliographyProjection || citation.referenceId !== reference.id ||
      citation.manuscriptLocation.sectionId !== row.sectionId || citation.manuscriptLocation.blockId !== row.block.id) agentFail("relation_mismatch");
    const key = kernelHash(citation), occurrence = counts.get(key) ?? 0;
    counts.set(key, occurrence + 1);
    return [{ citation, reference, occurrence }];
  });
}
function citationIdentity(value: LocatedCitation) {
  const { manuscriptLocation: _location, ...citation } = value.citation;
  void _location;
  return kernelHash({ citation, reference: value.reference });
}
function choice(fact: OpinionAuthorFact): OpinionAuthorChoice { return { id: authorFactId(fact), fact }; }

/** Return exact UTF-16 ranges. A bounded LCS splits separated changes; for a
 * very large changed window the honest fallback is one larger changed range. */
function textRanges(before: string, after: string): { before: OpinionAuthorTextRange; after: OpinionAuthorTextRange }[] {
  if (before === after) return [];
  const a = Array.from(before), b = Array.from(after);
  let prefix = 0, suffix = 0;
  while (prefix < Math.min(a.length, b.length) && a[prefix] === b[prefix]) prefix++;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - suffix - 1] === b[b.length - suffix - 1]) suffix++;
  const old = a.slice(prefix, a.length - suffix), next = b.slice(prefix, b.length - suffix);
  const offsets = (parts: string[]) => { const result = [0]; for (const part of parts) result.push((result.at(-1) ?? 0) + part.length); return result; };
  const ao = offsets(a), bo = offsets(b);
  const make = (startA: number, endA: number, startB: number, endB: number) => {
    const startBefore = ao[startA] ?? agentFail("corrupt_state"), endBefore = ao[endA] ?? agentFail("corrupt_state"),
      startAfter = bo[startB] ?? agentFail("corrupt_state"), endAfter = bo[endB] ?? agentFail("corrupt_state");
    return { before: { start: startBefore, end: endBefore, text: before.slice(startBefore, endBefore) },
      after: { start: startAfter, end: endAfter, text: after.slice(startAfter, endAfter) } };
  };
  if (old.length * next.length > 1_000_000 || old.length + next.length > 8192)
    return [make(prefix, a.length - suffix, prefix, b.length - suffix)];
  const width = next.length + 1, matrix = new Uint32Array((old.length + 1) * width);
  for (let i = old.length - 1; i >= 0; i--) for (let j = next.length - 1; j >= 0; j--)
    matrix[i * width + j] = old[i] === next[j] ? 1 + (matrix[(i + 1) * width + j + 1] ?? 0) :
      Math.max(matrix[(i + 1) * width + j] ?? 0, matrix[i * width + j + 1] ?? 0);
  interface Span { startA: number; endA: number; startB: number; endB: number }
  const edits: Span[] = [];
  let i = 0, j = 0, active: Span | null = null;
  const finish = () => { if (active) edits.push(active); active = null; };
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && old[i] === next[j]) { finish(); i++; j++; continue; }
    active ??= { startA: prefix + i, endA: prefix + i, startB: prefix + j, endB: prefix + j };
    if (j < next.length && (i === old.length || (matrix[i * width + j + 1] ?? 0) >= (matrix[(i + 1) * width + j] ?? 0))) j++;
    else i++;
    active.endA = prefix + i; active.endB = prefix + j;
  }
  finish();
  const joined: Span[] = [];
  for (const edit of edits) {
    const previous = joined.at(-1);
    if (previous && edit.startA - previous.endA <= 3 && edit.startB - previous.endB <= 3) {
      previous.endA = edit.endA; previous.endB = edit.endB;
    } else joined.push({ ...edit });
  }
  if (joined.length > 128) return [make(prefix, a.length - suffix, prefix, b.length - suffix)];
  return joined.map(span => make(span.startA, span.endA, span.startB, span.endB));
}

/** Compare only verified author blocks. Callers MUST first independently
 * verify both adoption receipts, same-project identity and revision ancestry. */
export function compareAuthorManuscripts(input: { base: OpinionAuthorVersionRef; after: OpinionAuthorVersionRef;
  baseDocument: ManuscriptDocument; afterDocument: ManuscriptDocument }): OpinionAuthorChoice[] {
  const base = assertVersion({ version: input.base, document: input.baseDocument }), after = assertVersion({ version: input.after, document: input.afterDocument });
  if (base.manuscriptId !== after.manuscriptId || base.artifactId !== after.artifactId || base.revisionId === after.revisionId ||
    input.baseDocument.projectId !== input.afterDocument.projectId) agentFail("relation_mismatch");
  const old = blocks(input.baseDocument), next = blocks(input.afterDocument), choices: OpinionAuthorChoice[] = [];
  for (const blockId of new Set([...old.keys(), ...next.keys()])) {
    const before = old.get(blockId), afterRow = next.get(blockId), oldAuthor = isAuthorBlock(before?.block), newAuthor = isAuthorBlock(afterRow?.block);
    if (!oldAuthor && !newAuthor) continue;
    // A transition into/out of author scope is not enough to treat a model or
    // other non-author block as an author-authored insertion/deletion.
    if (before && !oldAuthor || afterRow && !newAuthor) continue;
    const sectionId = (afterRow ?? before)?.sectionId ?? agentFail("corrupt_state");
    if (!before || !afterRow) {
      const content = before?.block.text ?? afterRow?.block.text ?? agentFail("corrupt_state");
      choices.push(choice({ kind: "text_change", base, after, sectionId, blockId,
        before: before ? { start: 0, end: content.length, text: content } : null,
        afterText: afterRow ? { start: 0, end: content.length, text: content } : null }));
    } else for (const change of textRanges(before.block.text, afterRow.block.text))
      choices.push(choice({ kind: "text_change", base, after, sectionId, blockId, before: change.before, afterText: change.after }));

    const oldCitations = before ? authorCitations(input.baseDocument, before) : [],
      newCitations = afterRow ? authorCitations(input.afterDocument, afterRow) : [];
    // Exact content identity is authoritative, including matrix/row/excerpt,
    // bibliography and source. Moving the same relation within a block does not
    // become a new citation merely because the text offsets shifted.
    const unmatchedOld = [...oldCitations], unmatchedNew = [...newCitations];
    for (let index = unmatchedNew.length - 1; index >= 0; index--) {
      const row = unmatchedNew[index] ?? agentFail("corrupt_state"), exact = unmatchedOld.findIndex(item => kernelHash(item) === kernelHash(row));
      if (exact >= 0) { unmatchedOld.splice(exact, 1); unmatchedNew.splice(index, 1); }
    }
    for (let index = unmatchedNew.length - 1; index >= 0; index--) {
      const row = unmatchedNew[index] ?? agentFail("corrupt_state"), identity = citationIdentity(row), matching = unmatchedOld.filter(item => citationIdentity(item) === identity);
      const matchingNew = unmatchedNew.filter(item => citationIdentity(item) === identity);
      if (matching.length === 1 && matchingNew.length === 1) {
        unmatchedOld.splice(unmatchedOld.indexOf(matching[0] ?? agentFail("corrupt_state")), 1); unmatchedNew.splice(index, 1);
      } else if (matching.length && matchingNew.length) agentFail("relation_mismatch");
    }
    for (const row of unmatchedOld) choices.push(choice({ kind: "citation_removed", base, after, sectionId: before?.sectionId ?? sectionId, blockId, ...row }));
    for (const row of unmatchedNew) choices.push(choice({ kind: "citation_added", base, after, sectionId: afterRow?.sectionId ?? sectionId, blockId, ...row }));
  }
  if (new Set(choices.map(item => item.id)).size !== choices.length) agentFail("corrupt_state");
  return choices;
}

/** The caller must first prove this version is the current formally adopted head. */
export function currentAuthorExcerpts(input: DocumentVersion): OpinionAuthorChoice[] {
  const version = assertVersion(input), choices: OpinionAuthorChoice[] = [];
  for (const row of blocks(input.document).values()) if (isAuthorBlock(row.block)) for (const citation of authorCitations(input.document, row))
    choices.push(choice({ kind: "current_excerpt", version, sectionId: row.sectionId, blockId: row.block.id, ...citation }));
  if (new Set(choices.map(item => item.id)).size !== choices.length) agentFail("corrupt_state");
  return choices;
}

/** Check the specific selected position/relationship against an actual current
 * adopted document; the historical document must also be independently read. */
export function authorFactCurrent(fact: OpinionAuthorFact, historical: ManuscriptDocument, current: ManuscriptDocument): boolean {
  const version = "version" in fact ? fact.version : fact.after;
  if (historical.manuscriptId !== version.manuscriptId || historical.draftId !== version.draftId ||
    current.manuscriptId !== version.manuscriptId || current.projectId !== historical.projectId) return false;
  const old = blocks(historical).get(fact.blockId), now = blocks(current).get(fact.blockId);
  if (fact.kind === "analysis_units") {
    const digest = kernelHash(fact.via ?? fact.sourceRef);
    return [old, now].every(row => row?.sectionId === fact.sectionId && row.block.resultRefs.some(ref => kernelHash(ref) === digest));
  }
  if (fact.kind === "supplementary_group_comparison") {
    return Boolean(old && now && old.sectionId === fact.sectionId && now.sectionId === fact.sectionId &&
      old.block.statementReview && kernelHash(old.block.statementReview.sources.new) === kernelHash(fact.oldSourceRef) &&
      kernelHash(old.block.statementReview.group) === kernelHash(fact.group) &&
      kernelHash(old.block.statementReview) === kernelHash(now.block.statementReview ?? null) && old.block.text === now.block.text);
  }
  if (fact.kind === "manuscript_mapping_observation" || fact.kind === "word_follow_up_overall_statistics") {
    return Boolean(old && now && old.sectionId === fact.sectionId && now.sectionId === fact.sectionId &&
      old.block.kind === "methods" && kernelHash(old.block) === kernelHash(now.block));
  }
  if (fact.kind === "manuscript_statement_review") {
    return [old, now].every(row => row?.sectionId === fact.sectionId &&
      row.block.updateStatus === "current" && row.block.text === fact.review.text &&
      kernelHash(row.block.statementReview ?? null) === kernelHash(fact.review));
  }
  if (fact.kind === "text_change") {
    if (!fact.afterText) return !old && !now;
    if (!old || !now || old.sectionId !== fact.sectionId || now.sectionId !== fact.sectionId || !isAuthorBlock(now.block) ||
      old.block.text.slice(fact.afterText.start, fact.afterText.end) !== fact.afterText.text) return false;
    // Empty after ranges represent deletions. Compare their nearby anchors so
    // reinsertion at the deletion site cannot be mistaken for current absence.
    const start = fact.afterText.start === fact.afterText.end ? Math.max(0, fact.afterText.start - 16) : fact.afterText.start,
      end = fact.afterText.start === fact.afterText.end ? Math.min(old.block.text.length, fact.afterText.end + 16) : fact.afterText.end;
    if (start === end && old.block.text !== now.block.text) return false;
    return rangeUnchanged(old.block.text, now.block.text, start, end);
  }
  if (fact.kind === "citation_removed") {
    // Removing the entire paragraph is not proof that the selected relation
    // still describes a location in the current manuscript.
    return Boolean(old && now && old.sectionId === fact.sectionId && now.sectionId === fact.sectionId && isAuthorBlock(now.block) &&
      !authorCitations(current, now).some(row => citationIdentity(row) === citationIdentity(fact)));
  }
  if (!old || !now || old.sectionId !== fact.sectionId || now.sectionId !== fact.sectionId || !isAuthorBlock(now.block)) return false;
  const selected = citationIdentity(fact), before = authorCitations(historical, old).filter(row => citationIdentity(row) === selected),
    after = authorCitations(current, now).filter(row => citationIdentity(row) === selected);
  const exactOld = before.find(row => kernelHash(row) === kernelHash({ citation: fact.citation, reference: fact.reference, occurrence: fact.occurrence }));
  if (!exactOld) return false;
  if (after.some(row => kernelHash(row) === kernelHash(exactOld))) return true;
  return before.length === 1 && after.length === 1;
}
