import type { OpinionAuthorBasisStateDto, OpinionClaimBindingDto, OpinionFollowUpReplyDto, OpinionResponseDto, OpinionWorkspaceDto } from "../../api/opinions-dto.js";

export interface ReplyDiffPiece { kind: "unchanged" | "removed" | "added"; text: string; change?: number }
export interface ReplyDiff { pieces: ReplyDiffPiece[]; changeCount: number; simplified: boolean }

/** The formal reply identifies the saved draft from which it was adopted. */
export function classifyDraftProvenance(reply: OpinionFollowUpReplyDto, draftId: string | null): "same" | "different" | "unknown" {
  if (!reply.draftCandidateId || !draftId) return "unknown";
  return reply.draftCandidateId === draftId ? "same" : "different";
}

/** Compare Unicode code points, preserving both exact inputs even when the bounded diff is simplified. */
export function diffReplyText(before: string, after: string): ReplyDiff {
  if (before === after) return { pieces: before ? [{ kind: "unchanged", text: before }] : [], changeCount: 0, simplified: false };
  const oldChars = Array.from(before), newChars = Array.from(after);
  let prefix = 0, suffix = 0;
  while (prefix < oldChars.length && prefix < newChars.length && oldChars[prefix] === newChars[prefix]) prefix++;
  while (suffix < oldChars.length - prefix && suffix < newChars.length - prefix && oldChars[oldChars.length - 1 - suffix] === newChars[newChars.length - 1 - suffix]) suffix++;
  const a = oldChars.slice(prefix, oldChars.length - suffix), b = newChars.slice(prefix, newChars.length - suffix);
  const maxDepth = Math.min(a.length + b.length, 512), offset = maxDepth + 1;
  const positions = new Int32Array(maxDepth * 2 + 3).fill(-1), trace: Int32Array[] = [];
  positions[offset + 1] = 0;
  let depth = -1, work = 0;
  for (let d = 0; d <= maxDepth && work <= 500_000; d++) {
    trace.push(positions.slice());
    for (let k = -d; k <= d; k += 2) {
      work++;
      let x = k === -d || (k !== d && (positions[offset + k - 1] ?? -1) < (positions[offset + k + 1] ?? -1))
        ? positions[offset + k + 1] ?? 0 : (positions[offset + k - 1] ?? -1) + 1;
      let y = x - k;
      while (x < a.length && y < b.length && a[x] === b[y]) { x++; y++; work++; }
      positions[offset + k] = x;
      if (x >= a.length && y >= b.length) { depth = d; break; }
      if (work > 500_000) break;
    }
    if (depth >= 0) break;
  }
  const middle: ReplyDiffPiece[] = [];
  if (depth < 0) {
    if (a.length) middle.push({ kind: "removed", text: a.join("") });
    if (b.length) middle.push({ kind: "added", text: b.join("") });
  } else {
    let x = a.length, y = b.length;
    for (let d = depth; d >= 0; d--) {
      const previous = trace[d];
      if (!previous) break;
      const k = x - y, prevK = k === -d || (k !== d && (previous[offset + k - 1] ?? -1) < (previous[offset + k + 1] ?? -1)) ? k + 1 : k - 1;
      const prevX = Math.max(0, previous[offset + prevK] ?? 0), prevY = prevX - prevK;
      while (x > prevX && y > prevY) { middle.push({ kind: "unchanged", text: a[--x] ?? "" }); y--; }
      if (d === 0) break;
      if (x === prevX) middle.push({ kind: "added", text: b[--y] ?? "" });
      else middle.push({ kind: "removed", text: a[--x] ?? "" });
    }
    middle.reverse();
  }
  const parts: ReplyDiffPiece[] = [];
  if (prefix) parts.push({ kind: "unchanged", text: oldChars.slice(0, prefix).join("") });
  for (const part of middle) parts.push(part);
  if (suffix) parts.push({ kind: "unchanged", text: oldChars.slice(oldChars.length - suffix).join("") });
  const joined: ReplyDiffPiece[] = [];
  for (const part of parts) {
    if (!part.text) continue;
    const last = joined.at(-1);
    if (last?.kind === part.kind) last.text += part.text;
    else joined.push({ ...part });
  }
  const pieces: ReplyDiffPiece[] = [];
  let changeCount = 0, inChange = false;
  joined.forEach((part, index) => {
    const isShortBridge = part.kind === "unchanged" && Array.from(part.text).length <= 3 &&
      index > 0 && index < joined.length - 1 && joined[index - 1]?.kind !== "unchanged" && joined[index + 1]?.kind !== "unchanged";
    if (part.kind === "unchanged" && !isShortBridge) { inChange = false; pieces.push(part); return; }
    if (!inChange) { changeCount++; inChange = true; }
    pieces.push({ ...part, change: changeCount });
  });
  return { pieces, changeCount, simplified: depth < 0 };
}

function sameBinding(left: OpinionClaimBindingDto, right: OpinionClaimBindingDto) {
  const a = left.author, b = right.author;
  if (left.id !== right.id || left.kind !== right.kind || left.referenceId !== right.referenceId || left.start !== right.start ||
      left.end !== right.end || left.text !== right.text) return false;
  if (!a || !b) return a === b;
  return a.reason === b.reason && a.historical === b.historical && a.basisDigest === b.basisDigest &&
    a.itemIds.length === b.itemIds.length && a.itemIds.every((id, index) => id === b.itemIds[index]);
}

export type AdoptedBindingLocation = { location: "history" | "missing" | "different_response" | "conflict" } |
  { location: "current"; status: OpinionAuthorBasisStateDto | "unknown" };

export function classifyAdoptedBinding(reply: OpinionFollowUpReplyDto, response: OpinionResponseDto,
  binding: OpinionClaimBindingDto, workspace: OpinionWorkspaceDto): AdoptedBindingLocation {
  if (reply.responseId !== response.id) return { location: "different_response" };
  const current = response.claimBindings.find(row => row.id === binding.id);
  const history = response.bindingHistory?.find(row => row.id === binding.id);
  if (current && history || current && !sameBinding(current, binding) || history && !sameBinding(history, binding)) return { location: "conflict" };
  if (history) return { location: "history" };
  if (!current) return { location: "missing" };
  if (response.text.slice(current.start, current.end) !== current.text) return { location: "conflict" };
  const status = workspace.claimStatuses?.find(row => row.responseId === response.id && row.bindingId === binding.id)?.status ?? "unknown";
  return { location: "current", status };
}

