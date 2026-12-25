import { agentFail, applyManuscriptExternalWordRevisions, type ManuscriptExternalWordRevision } from "@sestina/research";

export type ManuscriptWordMerge =
  | { kind: "merged"; text: string; edits: { revisionId: string; start: number; end: number }[] }
  | { kind: "conflict"; revisionIds: string[]; reason: "overlap_or_ambiguous" | "source_changed" | "alignment_limit" };

const maxAlignmentCells = 1_000_000;

function alignmentBoundaries(base: string, current: string) {
  const width = current.length + 1, cells = (base.length + 1) * width;
  const distances = new Uint32Array(cells);
  const distanceAt = (index: number) => distances[index] ?? agentFail("invalid_record");
  for (let i = base.length; i >= 0; i -= 1) for (let j = current.length; j >= 0; j -= 1) {
    const at = i * width + j;
    if (i === base.length) distances[at] = current.length - j;
    else if (j === current.length) distances[at] = base.length - i;
    else distances[at] = base[i] === current[j] ? distanceAt(at + width + 1) : 1 + Math.min(distanceAt(at + width), distanceAt(at + 1));
  }

  // Follow all shortest alignments. A boundary reached at different current offsets has no unique location.
  const reachable = new Uint8Array(cells), first = new Int32Array(base.length + 1).fill(-1), last = new Int32Array(base.length + 1), removed = new Uint8Array(base.length);
  reachable[0] = 1;
  for (let i = 0; i <= base.length; i += 1) for (let j = 0; j <= current.length; j += 1) {
    const at = i * width + j, distance = distanceAt(at);
    if (!reachable[at]) continue;
    if (first[i] === -1) first[i] = j;
    last[i] = j;
    if (i < base.length && distanceAt(at + width) + 1 === distance) { reachable[at + width] = 1; removed[i] = 1; }
    if (j < current.length && distanceAt(at + 1) + 1 === distance) reachable[at + 1] = 1;
    if (i < base.length && j < current.length && base[i] === current[j] && distances[at + width + 1] === distance) reachable[at + width + 1] = 1;
  }
  return { offset: (index: number) => first[index] === last[index] ? first[index] : -1, removed };
}

function hasUniqueContext(base: string, current: string, baseStart: number, baseEnd: number, start: number, end: number) {
  let before = 0, after = 0;
  while (before < 32 && baseStart > before && start > before && base[baseStart - before - 1] === current[start - before - 1]) before += 1;
  while (after < 32 && baseEnd + after < base.length && end + after < current.length && base[baseEnd + after] === current[end + after]) after += 1;
  const context = base.slice(baseStart - before, baseEnd + after);
  return context.length > 0 && current.indexOf(context) === start - before && current.lastIndexOf(context) === start - before;
}

export function mergeManuscriptWordRevisions(base: string, current: string, revisions: readonly ManuscriptExternalWordRevision[], sameSource: boolean): ManuscriptWordMerge {
  const conflict = (reason: Extract<ManuscriptWordMerge, { kind: "conflict" }>["reason"]): ManuscriptWordMerge => ({ kind: "conflict", reason, revisionIds: revisions.map(revision => revision.id) });
  if (!sameSource) return conflict("source_changed");
  if (base !== current && (base.length + 1) * (current.length + 1) > maxAlignmentCells) return conflict("alignment_limit");
  const alignment = base === current ? undefined : alignmentBoundaries(base, current);
  const mapped = revisions.map(revision => ({ revision, start: alignment?.offset(revision.start) ?? revision.start, end: alignment?.offset(revision.end) ?? revision.end }));
  const conflicts = mapped.filter(({ revision, start, end }, index) => start < 0 || end < start ||
    (index > 0 && (mapped[index - 1]?.end ?? 0) > start) || current.slice(start, end) !== revision.deletedText ||
    (revision.start === revision.end && (alignment?.removed[revision.start - 1] === 1 || alignment?.removed[revision.start] === 1)) ||
    (alignment !== undefined && !hasUniqueContext(base, current, revision.start, revision.end, start, end)) ||
    /[\uDC00-\uDFFF]/u.test(current.charAt(start)) || /[\uDC00-\uDFFF]/u.test(current.charAt(end)));
  if (conflicts.length) return { kind: "conflict", reason: "overlap_or_ambiguous", revisionIds: conflicts.map(({ revision }) => revision.id) };

  let cursor = 0, length = 0;
  const parts: string[] = [];
  const edits = mapped.map(({ revision, start, end }) => {
    const before = current.slice(cursor, start), inserted = applyManuscriptExternalWordRevisions(revision.deletedText, [{ ...revision, start: 0, end: revision.deletedText.length }]);
    parts.push(before, inserted);
    const edit = { revisionId: revision.id, start: length + before.length, end: length + before.length + inserted.length };
    length = edit.end; cursor = end;
    return edit;
  });
  return { kind: "merged", text: parts.join("") + current.slice(cursor), edits };
}
