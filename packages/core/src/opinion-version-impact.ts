import { kernelHash, type MaterialSourceRef, type OpinionItem, type OpinionRound, type OpinionStructuredField } from "@sestina/research";

export const OPINION_RESPONSE_BASIS_STALE_REASON = "author_disposition_or_selected_basis_changed";

export interface OpinionVersionReader {
  read(input: { artifactId: string; revisionId: string }): {
    text: string;
    newerRevisionId: string | null;
    fragments: readonly { id: string; locator: { start: number; end: number } }[];
  };
}
export interface OpinionVersionInvalidation {
  responseId: string;
  itemIds: string[];
  reason: string;
}
export interface OpinionStructuredFieldReader {
  read(input: { manuscriptId: string; sectionId: string; blockId: string; field: OpinionStructuredField; cell?: { row: number; column: number } }):
    { artifactId: string; revisionId: string; receiptId: string; value: string } | null;
}
type Version = ReturnType<OpinionVersionReader["read"]>;
interface OpinionCommentRecord {
  id: string;
  text: string;
  sourceRef: MaterialSourceRef | null;
  start: number;
  sourceStatus: "current" | "superseded";
  docxOrigin?: { snapshotCandidateId: string };
}
interface OpinionSourceUpdateRecord {
  artifactId: string;
  fromRevisionId: string;
  toRevisionId: string;
  entries: { status: "exact_preserved" | "exact_unconfirmed_pending" | "changed_pending" | "added_pending" | "removed_pending" | "ambiguous_pending"; oldCommentIds: string[]; newCommentIds: string[] }[];
}

/** Exact common prefix/suffix is a bounded correspondence proof. The middle
 * is deliberately unknown, even if a similar sentence occurs elsewhere. */
function changeWindow(before: string, after: string) {
  let prefix = 0, suffix = 0;
  while (prefix < Math.min(before.length, after.length) && before[prefix] === after[prefix]) prefix++;
  while (suffix < before.length - prefix && suffix < after.length - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
  return { prefix, suffix, oldEnd: before.length - suffix, newEnd: after.length - suffix };
}
function occursOnce(text: string, quote: string) {
  const first = text.indexOf(quote);
  return first >= 0 && !text.includes(quote, first + 1);
}
function requireValue<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected a value after validation.");
  return value;
}
export function rangeUnchanged(before: string, after: string, start: number, end: number) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > before.length) return false;
  if (before === after) return true;
  const window = changeWindow(before, after), quote = before.slice(start, end);
  if (end <= window.prefix) return after.slice(start, end) === quote;
  if (start >= window.oldEnd) {
    const mappedStart = after.length - (before.length - start), mappedEnd = mappedStart + (end - start);
    if (mappedStart < 0 || after.slice(mappedStart, mappedEnd) !== quote) return false;
    // Moving a repeated phrase across an edit cannot identify which occurrence
    // survived. Keep this as an explicit mapping question for the author.
    return mappedStart === start || (quote.length > 0 && occursOnce(before, quote) && occursOnce(after, quote));
  }
  return false;
}

/** Reports current relevance only. Historical receipts and executions are
 * never erased, rewritten or treated as failed by this projection. Authority
 * and receipt validation remain the responsibility of KernelOpinions. */
export function getOpinionInvalidations(round: OpinionRound, materials: OpinionVersionReader, structuredFields?: OpinionStructuredFieldReader): OpinionVersionInvalidation[] {
  const versions = new Map<string, Version>(), reasons = new Map<string, string[]>();
  const read = (artifactId: string, revisionId: string) => {
    const key = `${artifactId}:${revisionId}`;
    const cached = versions.get(key);
    if (cached) return cached;
    const version = materials.read({ artifactId, revisionId });
    versions.set(key, version);
    return version;
  };
  const spanChanged = (artifactId: string, revisionId: string, start: number, end: number, quote?: string) => {
    const before = read(artifactId, revisionId);
    if (quote !== undefined && before.text.slice(start, end) !== quote) return true;
    if (!before.newerRevisionId) return false;
    return !rangeUnchanged(before.text, read(artifactId, before.newerRevisionId).text, start, end);
  };
  const evidenceChanged = (ref: MaterialSourceRef) => spanChanged(ref.artifactId, ref.revisionId, ref.locator.start, ref.locator.end);
  for (const item of round.items) {
    const itemReasons: string[] = [];
    const comment = currentMappedComment(round, item);
    try {
      if (!comment || (!comment.docxOrigin && (!comment.sourceRef || spanChanged(comment.sourceRef.artifactId, comment.sourceRef.revisionId,
        comment.sourceRef.locator.start + comment.start + item.sourceSpan.start,
        comment.sourceRef.locator.start + comment.start + item.sourceSpan.end, item.sourceSpan.text))))
        itemReasons.push("opinion_source_changed_or_correspondence_unproven");
    } catch { itemReasons.push("opinion_source_unavailable"); }
    const adopted = item.changes.filter(change => change.newRevisionId !== null && change.receiptId !== null), target = item.target;
    const latestTargetReview = round.targetReviews.filter(review => review.itemId === item.id).at(-1);
    let targetReviewCurrent = false;
    const matchingTargetReview = target.status === "confirmed" && latestTargetReview && JSON.stringify(latestTargetReview.newTarget) === JSON.stringify(target);
    if (target.status === "confirmed" && target.structured) {
      try {
        const current = structuredFields?.read({ manuscriptId: target.structured.manuscriptId, sectionId: target.structured.sectionId,
          blockId: target.structured.blockId, field: target.structured.field, ...(target.structured.cell ? { cell: target.structured.cell } : {}) });
        targetReviewCurrent = current?.value.slice(target.start, target.end) === target.quote;
      } catch { targetReviewCurrent = false; }
      if (!targetReviewCurrent) itemReasons.push("manuscript_target_changed_or_correspondence_unproven");
    } else if (matchingTargetReview) {
      try {
        const version = read(target.artifactId, target.revisionId), fragment = version.fragments.find(row => row.id === target.fragmentId);
        targetReviewCurrent = !version.newerRevisionId && fragment !== undefined &&
          version.text.slice(fragment.locator.start + target.start, fragment.locator.start + target.end) === target.quote;
      } catch { targetReviewCurrent = false; }
      if (!targetReviewCurrent) itemReasons.push("manuscript_target_changed_or_correspondence_unproven");
    }
    if (target.status === "confirmed" && !target.structured && !matchingTargetReview && !adopted.some(change => change.artifactId === target.artifactId)) {
      try {
        const before = read(target.artifactId, target.revisionId), fragment = before.fragments.find(row => row.id === target.fragmentId);
        if (!fragment || spanChanged(target.artifactId, target.revisionId, fragment.locator.start + target.start, fragment.locator.start + target.end, target.quote))
          itemReasons.push("manuscript_target_changed_or_correspondence_unproven");
      } catch { itemReasons.push("manuscript_target_unavailable"); }
    }
    for (const change of adopted) {
      try {
        if (targetReviewCurrent && latestTargetReview?.reviewedChangeIds.includes(change.id)) continue;
        if (change.newRevisionId === null) continue;
        if (change.structuredTargets?.length && structuredFields) {
          const bindings = change.structuredTargets.filter(binding => binding.itemIds.includes(item.id));
          for (const binding of bindings) {
            const current = structuredFields.read({ manuscriptId: binding.manuscriptId, sectionId: binding.sectionId,
              blockId: binding.blockId, field: binding.field, ...(binding.cell ? { cell: binding.cell } : {}) });
            if (current?.value.slice(binding.afterStart, binding.afterEnd) !== binding.after)
              itemReasons.push("adopted_manuscript_change_requires_review");
          }
          continue;
        }
        const accepted = read(change.artifactId, change.newRevisionId);
        if (!accepted.newerRevisionId) continue;
        const base = read(change.artifactId, change.baseRevisionId), window = changeWindow(base.text, accepted.text);
        // A deletion is anchored by its surrounding text, so reintroducing the
        // removed text cannot silently retain a current completion binding.
        const start = window.prefix === window.newEnd ? Math.max(0, window.prefix - 16) : window.prefix,
          end = window.prefix === window.newEnd ? Math.min(accepted.text.length, window.newEnd + 16) : window.newEnd;
        if (!rangeUnchanged(accepted.text, read(change.artifactId, accepted.newerRevisionId).text, start, end))
          itemReasons.push("adopted_manuscript_change_requires_review");
      } catch { itemReasons.push("adopted_revision_unavailable"); }
    }
    for (const evidence of item.evidenceRefs) {
      try { if (evidenceChanged(evidence)) itemReasons.push("selected_evidence_changed_or_correspondence_unproven"); }
      catch { itemReasons.push("selected_evidence_unavailable"); }
    }
    for (const result of item.resultRefs) {
      try {
        const input = read(result.input.artifactId, result.input.revisionId);
        if (input.newerRevisionId && input.text !== read(result.input.artifactId, input.newerRevisionId).text)
          itemReasons.push("historical_analysis_input_changed");
      } catch { itemReasons.push("analysis_input_unavailable"); }
    }
    if (itemReasons.length) reasons.set(item.id, [...new Set(itemReasons)]);
  }
  return round.responses.flatMap(response => {
    const itemIds = response.itemIds.filter(id => reasons.has(id));
    return itemIds.length ? [{ responseId: response.id, itemIds, reason: [...new Set(itemIds.flatMap(id => reasons.get(id) ?? []))].join("; ") }] : [];
  });
}

function replyBasis(item: OpinionItem) {
  return { commentId: item.commentId, sourceSpan: item.sourceSpan, summary: item.summary, category: item.category,
    target: item.target, disposition: item.disposition, workStatus: item.workStatus, taskLinks: item.taskLinks,
    changes: item.changes, evidenceRefs: item.evidenceRefs, resultRefs: item.resultRefs,
    ...(item.reproductionRefs === undefined ? {} : { reproductionRefs: item.reproductionRefs }) };
}

export function opinionResponseBasisDigest(round: Pick<OpinionRound, "items">, response: Pick<OpinionRound["responses"][number], "id" | "itemIds">) {
  const items = new Map(round.items.map((item) => [item.id, item] as const));
  const basis = response.itemIds.map((itemId) => {
    const item = items.get(itemId);
    if (!item) throw new Error("opinion_response_item_missing");
    return { itemId, basis: replyBasis(item) };
  });
  return kernelHash({ responseId: response.id, itemIds: response.itemIds, basis });
}

function currentMappedComment(round: OpinionRound, item: OpinionItem) {
  const commentRows = round.comments as unknown as OpinionCommentRecord[];
  const comments = new Map<string, OpinionCommentRecord>(commentRows.map(comment => [comment.id, comment] as const));
  let comment: OpinionCommentRecord | undefined = comments.get(item.commentId);
  if (!comment) return undefined;
  if (!comment.sourceRef) return comment.docxOrigin && comment.sourceStatus === "current" ? comment : undefined;
  const sourceUpdates = round.sourceUpdates as unknown as OpinionSourceUpdateRecord[];
  for (const update of sourceUpdates) {
    const current: OpinionCommentRecord = requireValue(comment);
    if (!current.sourceRef) continue;
    if (update.artifactId !== current.sourceRef.artifactId || update.fromRevisionId !== current.sourceRef.revisionId) continue;
    const entry: OpinionSourceUpdateRecord["entries"][number] | undefined = update.entries.find(row => row.oldCommentIds.includes(current.id));
    if (!entry) continue;
    if (entry.status !== "exact_preserved" || entry.oldCommentIds.length !== 1 || entry.newCommentIds.length !== 1) return undefined;
    const nextId: string | undefined = entry.newCommentIds[0];
    const next: OpinionCommentRecord | undefined = nextId === undefined ? undefined : comments.get(nextId);
    if (!next) return undefined;
    if (next.text !== current.text || next.sourceRef?.artifactId !== update.artifactId || next.sourceRef.revisionId !== update.toRevisionId)
      return undefined;
    comment = next;
  }
  return comment;
}

export function getOpinionDraftInvalidations(previous: OpinionRound, next: OpinionRound): OpinionVersionInvalidation[] {
  const changed = new Set(previous.items.filter(item => {
    const current = next.items.find(row => row.id === item.id);
    return !current || kernelHash(replyBasis(item)) !== kernelHash(replyBasis(current));
  }).map(item => item.id));
  return next.responses.flatMap(response => {
    const previousResponse = previous.responses.find(row => row.id === response.id),
      remapped = Boolean(previousResponse && kernelHash(previousResponse.itemIds) !== kernelHash(response.itemIds)),
      itemIds = remapped ? response.itemIds : response.itemIds.filter(id => changed.has(id));
    return itemIds.length ? [{ responseId: response.id, itemIds, reason: remapped ? "response_item_mapping_changed" : OPINION_RESPONSE_BASIS_STALE_REASON }] : [];
  });
}
