import { agentFail, kernelHash, manuscriptStatementReviewTextMatches, type ManuscriptEditReview } from "@sestina/research";
import { manuscriptTextChanges } from "./manuscript-collation-diff.js";

export function manuscriptSentenceRanges(text: string) {
  let cursor = 0;
  const ranges: { start: number; end: number; text: string }[] = [];
  function append(stop: number) {
    const raw = text.slice(cursor, stop);
    const sentence = raw.trim(), start = cursor + raw.length - raw.trimStart().length;
    if (sentence) ranges.push({ start, end: start + sentence.length, text: sentence });
    cursor = stop;
  }
  for (const separator of text.matchAll(/(?:[。！？!?]+|[.](?=["’”」』）)]*(?:\s|$)))["’”」』）)]*|[\r\n]+/gu))
    append(separator.index + separator[0].length);
  append(text.length);
  return ranges;
}

function unchangedSentences(before: string, after: string) {
  const earlier = new Map(manuscriptSentenceRanges(before).map(row => [row.start, row]));
  const changes = manuscriptTextChanges(before, after);
  return ({ start, end, text }: { start: number; end: number; text: string }) => {
    const preceding = changes.findLast(change => change.afterEnd <= start);
    const previousStart = start + (preceding ? preceding.end - preceding.afterEnd : 0);
    return earlier.get(previousStart)?.text === text &&
      !changes.some(change => change.afterStart < end && change.afterEnd > start);
  };
}

/** Carry only unchanged sentence boundaries across the edit. Repetition
 * elsewhere in a paragraph does not confer the old review on a new sentence. */
export function reviewedManuscriptSentences(
  before: string, after: string, needsEvidence: boolean, reviews: readonly ManuscriptEditReview[],
  evidence: readonly { id: string; scope: "direct" | "background" }[],
  lastCurrentText = before,
) {
  const scopes = new Map(evidence.map(item => [item.id, item.scope]));
  const unchanged = unchangedSentences(before, after);
  const stillCurrent = lastCurrentText === before ? unchanged : unchangedSentences(lastCurrentText, after);
  const confirmations = new Map(reviews.map(review => [review.start, review]));
  const result = manuscriptSentenceRanges(after).map(sentence => {
    const { start, end, text } = sentence;
    const review = confirmations.get(start);
    if (review && (review.end !== end || review.text !== text || review.evidenceIds.some(id => !scopes.has(id))))
      agentFail("manuscript_binding_changed");
    confirmations.delete(start);
    const reviewed = Boolean(review?.confirmed && review.reason.trim() && review.evidenceIds.some(id => scopes.get(id) === "direct"));
    return { ...sentence, required: needsEvidence && (!unchanged(sentence) || !stillCurrent(sentence)), reviewed };
  });
  if (confirmations.size || (needsEvidence && !result.length)) agentFail("manuscript_binding_changed");
  // For deletion of an entire sentence, ask the author to review the new
  // boundary in context rather than silently carrying all its old evidence.
  if (needsEvidence && before !== after && result.every(row => !row.required)) {
    for (const change of manuscriptTextChanges(before, after)) {
      const boundary = result.find(row => row.end > change.afterStart) ?? result.at(-1);
      if (boundary) boundary.required = true;
    }
  }
  return result;
}

export function matchHistoricalResultsReview(input: {
  currentText: string;
  sourceText: string;
  blockRefs: readonly unknown[];
  sourceRefs: readonly unknown[];
  comparisonRefs: readonly unknown[];
}): { status: "matched"; text: string } | { status: "unmatched"; reason: "text_changed_or_ambiguous" | "output_mismatch" } {
  if (/\r?\n[ \t]*\r?\n/u.test(input.sourceText) || !manuscriptStatementReviewTextMatches(input.currentText, input.sourceText))
    return { status: "unmatched", reason: "text_changed_or_ambiguous" };
  if (input.blockRefs.length !== 2 || kernelHash(input.blockRefs) !== kernelHash(input.sourceRefs) ||
      kernelHash(input.sourceRefs) !== kernelHash(input.comparisonRefs))
    return { status: "unmatched", reason: "output_mismatch" };
  return { status: "matched", text: input.sourceText };
}

export function changedManuscriptSentence(before: string, after: string): { before: string; after: string } | undefined {
  const sentences = (text: string) => (text.match(/[^。！？\n]+[。！？]?/gu) ?? []).map(sentence => sentence.trim()).filter(Boolean);
  const previous = sentences(before), current = sentences(after);
  if (previous.length !== current.length) return undefined;
  const changed = current.flatMap((sentence, index) => sentence === previous[index] ? [] : [index]);
  if (changed.length !== 1) return undefined;
  const index = changed[0];
  if (index === undefined) return undefined;
  const prior = previous[index], next = current[index];
  return prior === undefined || next === undefined ? undefined : { before: prior, after: next };
}
