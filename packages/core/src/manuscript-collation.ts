import {
  agentFail, agentId, kernelHash, kernelRecord, kernelText, manuscriptObjectReferencePattern,
  type ManuscriptBlock, type ManuscriptDocument,
} from "@sestina/research";
import { groupedManuscriptChanges, manuscriptTextChanges, type ManuscriptTextChange } from "./manuscript-collation-diff.js";
import { manuscriptSentenceRanges } from "./kernel-manuscript-results-review.js";

type ReturnedStatus = "verified" | "unknown" | "removed";

export interface CollationChoice {
  locationId: string;
  choice: "local" | "target" | "baseline" | "return" | "manual" | "pending";
  returnId?: string;
  text?: string;
}

export interface CollationLocation {
  locationId: string;
  sectionId: string;
  sectionTitle: string;
  blockId: string;
  start: number;
  end: number;
  baselineText: string;
  targetText: string;
  localText: string;
  returns: { returnId: string; text: string; changed: boolean; status?: ReturnedStatus }[];
  kind: "shared" | "independent" | "conflict" | "local" | "unchanged";
  reason?: "overlap" | "source_changed" | "unmapped" | "ambiguous" | "protected";
  beforeContext: string;
  afterContext: string;
  choice: CollationChoice | null;
  finalText: string | null;
}

export interface ManuscriptCollationInput {
  baseline: ManuscriptDocument;
  target: ManuscriptDocument;
  local: ManuscriptDocument;
  returns: readonly { returnId: string; blocks: readonly { blockId: string; text: string; status?: ReturnedStatus }[] }[];
  choices: readonly CollationChoice[];
}

export function parseCollationChoice(input: unknown): CollationChoice {
  const { locationId, choice, returnId, text } = kernelRecord(input, ["locationId", "choice", "returnId", "text"]);
  agentId(locationId);
  if (choice === "return" && text === undefined) {
    agentId(returnId);
    return { locationId, choice, returnId };
  }
  if (choice === "manual" && returnId === undefined) {
    kernelText(text, 2_097_152, true);
    if (/[\ud800-\udfff]/u.test(text)) agentFail("invalid_record");
    return { locationId, choice, text };
  }
  if (text !== undefined || returnId !== undefined ||
      (choice !== "local" && choice !== "baseline" && choice !== "target" && choice !== "pending")) agentFail("invalid_record");
  return { locationId, choice };
}

export function manuscriptEditSourceDigest(block: ManuscriptBlock) {
  return kernelHash({
    kind: block.kind, source: block.sourceBlockId ?? null, refs: block.sourceRefs, citations: block.citations,
    result: block.resultMaterialRef ?? null, outputs: block.resultRefs, bindings: block.bindings,
    literature: block.literatureMaterialRef ?? null, reproduction: block.reproductionReportId ?? null,
    plan: block.planRef ?? null, figure: block.figureRef ?? null, authorEvidence: block.authorEvidence ?? null,
    derived: block.derivedFromBlocks ?? [],
  });
}

export function manuscriptEditAllowed(block: ManuscriptBlock) {
  const statement = block.kind === "prose" && block.basis === "author_claim" &&
    block.sourceBlockId === "descriptive-interpretation" && block.resultRefs.length === 2 && Boolean(block.resultMaterialRef);
  return ["prose", "methods", "custom"].includes(block.kind) && !block.authorEvidence && (!block.modelText || statement) &&
    !block.citations.length && !block.bindings.length && !block.planRef && !block.literatureMaterialRef &&
    !block.reproductionReportId && !block.derivedFromBlocks?.length &&
    (!block.resultMaterialRef || statement) && (!block.resultRefs.length || statement || block.kind === "methods");
}

export function sameManuscriptFields(before: string, after: string) {
  const markers = (text: string) => [...text.matchAll(manuscriptObjectReferencePattern())].map(match => match[0]);
  return kernelHash(markers(before)) === kernelHash(markers(after)) &&
    !after.replace(manuscriptObjectReferencePattern(), "").includes("[[sestina:");
}

type Edit = ManuscriptTextChange & { side: number };
interface Cluster { start: number; end: number; edits: Edit[] }

// A minimal character alignment can interleave two Chinese paraphrases with
// a dozen independent punctuation or spacing choices. Join nearby fragments
// of the same rewrite, keeping unrelated authors and sentences separate.
function readableLocations(target: string, raw: Cluster[]) {
  if (raw.length < 3) return raw;
  const sentences = manuscriptSentenceRanges(target);
  const result: Cluster[] = [];
  const participants = (row: Cluster) => new Set(row.edits.map(edit => edit.side));
  for (let i = 0; i < raw.length;) {
    const first = raw[i] ?? agentFail("invalid_record");
    let end = first.end, last = i + 1;
    const sides = participants(first);
    let conflict = sides.size > 1 && first.edits.some(edit => edit.after !== first.edits[0]?.after);
    let identicalSources = true;
    while (last < raw.length) {
      const next = raw[last] ?? agentFail("invalid_record");
      if (next.start - end > 3 || /[。！？.!?\r\n]/u.test(target.slice(first.start, next.start))) break;
      const match = participants(next);
      if (![...match].some(side => sides.has(side))) break;
      if (sides.size !== match.size || [...match].some(side => !sides.has(side))) identicalSources = false;
      if (match.size > 1 && next.edits.some(edit => edit.after !== next.edits[0]?.after)) conflict = true;
      for (const side of match) sides.add(side);
      end = next.end;
      last++;
    }
    if (last - i < 3 || (!identicalSources && !conflict)) {
      result.push(first);
      ++i;
      continue;
    }
    const joined = { start: first.start, end, edits: raw.slice(i, last).flatMap(row => row.edits) };
    const sentence = sentences.find(row => row.start <= joined.start && row.end >= joined.end);
    if (sentence && joined.start - sentence.start <= 3 && sentence.end - joined.end <= 3 &&
        (result.at(-1)?.end ?? 0) <= sentence.start && (raw[last]?.start ?? target.length) >= sentence.end) {
      joined.start = sentence.start;
      joined.end = sentence.end;
    }
    result.push(joined);
    i = last;
  }
  return result;
}

// A boundary insertion is adjacent to a replacement, unless the insertion
// falls strictly inside it. Two insertions at the same offset do overlap.
function clusters(target: string, texts: string[]): Cluster[] {
  // Use the same forward alignment as Word for the delivered baseline.
  // A second, reverse diff can match incidental characters at other positions.
  const baseline = texts[0];
  const reversed = baseline !== undefined && baseline !== target
    ? groupedManuscriptChanges(baseline, target).map(({ start, end, before, after, afterStart, afterEnd }) => ({
      start: afterStart, end: afterEnd, before: after, after: before, afterStart: start, afterEnd: end,
    })) : undefined;
  const changesFor = (text: string) => reversed && text === baseline ? reversed : manuscriptTextChanges(target, text);
  const edits = texts.flatMap((text, side) => changesFor(text).map((change, index, changes) => {
    const punctuation = target.charAt(change.start);
    // When a sentence ends with identical punctuation, prefer an appended
    // sentence to an insertion before the local sentence's final full stop.
    if (texts[0] === target && !change.before && /^[。？！]$/u.test(punctuation) && change.after.startsWith(punctuation) &&
        (changes[index + 1]?.start ?? target.length) > change.start) {
      return { ...change, side, start: change.start + 1, end: change.end + 1,
        afterStart: change.afterStart + 1, afterEnd: change.afterEnd + 1, after: change.after.slice(1) + punctuation };
    }
    return { ...change, side };
  }));
  edits.sort((a, b) => a.start - b.start || a.end - b.end || a.side - b.side);
  const result: Cluster[] = [];
  for (const edit of edits) {
    const previous = result.at(-1);
    if (previous && (edit.start < previous.end || (edit.start === edit.end && previous.start === edit.start))) {
      previous.end = Math.max(previous.end, edit.end);
      previous.edits.push(edit);
    } else result.push({ start: edit.start, end: edit.end, edits: [edit] });
  }
  return texts[0] === target ? readableLocations(target, result) : result;
}

function excerpt(target: string, cluster: Cluster, side: number) {
  let cursor = cluster.start, text = "";
  for (const edit of cluster.edits) if (edit.side === side) {
    text += target.slice(cursor, edit.start) + edit.after;
    cursor = edit.end;
  }
  return text + target.slice(cursor, cluster.end);
}

function ambiguousEdit(target: string, change: ManuscriptTextChange) {
  if (change.before && change.after) return false;
  const repeated = change.before || change.after;
  return repeated.length > 0 && (target.slice(change.start - repeated.length, change.start) === repeated ||
    target.slice(change.end, change.end + repeated.length) === repeated);
}

function classify(target: string, local: string, returns: CollationLocation["returns"], reason?: CollationLocation["reason"]): Pick<CollationLocation, "kind" | "reason"> {
  if (reason) return { kind: "conflict", reason };
  const changed = returns.filter(row => row.changed);
  if (!changed.length) return { kind: target === local ? "unchanged" : "local" };
  if (changed.some(row => row.text !== changed[0]?.text || (local !== target && row.text !== local)))
    return { kind: "conflict", reason: "overlap" };
  return { kind: changed.length > 1 ? "shared" : "independent" };
}

function resolve(location: CollationLocation): string | null {
  const { choice, reason } = location;
  if (!choice || choice.choice === "pending") return !choice && location.kind === "local" ? location.localText : null;
  if (choice.choice === "local") return location.localText;
  if (reason && reason !== "overlap") agentFail("manuscript_scope_violation");
  if (choice.choice === "baseline") return location.baselineText;
  if (choice.choice === "target") return location.targetText;
  if (choice.choice === "manual") return choice.text ?? agentFail("invalid_record");
  const row = location.returns.find(source => source.returnId === choice.returnId) ?? agentFail("relation_mismatch");
  return row.text;
}

function blockMap(document: ManuscriptDocument) {
  return new Map(document.sections.flatMap(section => section.blocks.map(block => [block.id, block] as const)));
}

function context(text: string, index: number, before: boolean) {
  const offset = before ? Math.max(0, index - 40) : Math.min(text.length, index + 40);
  const safe = /[\udc00-\udfff]/u.test(text.charAt(offset)) ? offset - 1 : offset;
  return before ? text.slice(safe, index) : text.slice(index, safe);
}

/** Three-way comparisons all use the exact delivered target as their common
 * coordinate system. A returned file supplies text, never research objects. */
export function collateManuscripts(input: ManuscriptCollationInput) {
  const { baseline, target, local } = input;
  if ([baseline, local].some(doc => doc.projectId !== target.projectId || doc.manuscriptId !== target.manuscriptId))
    agentFail("relation_mismatch");
  if (!input.returns.length || input.returns.length > 64 || input.choices.length > 8192) agentFail("invalid_record");
  const prior = blockMap(baseline), current = blockMap(local), sent = blockMap(target);
  const files = input.returns.map(file => {
    agentId(file.returnId);
    const blocks = new Map<string, { text: string; status: ReturnedStatus }>();
    for (const { blockId, text, status = "verified" } of file.blocks) {
      if (!sent.has(blockId) || blocks.has(blockId)) agentFail("relation_mismatch");
      kernelText(text, 2_097_152, true);
      if (!["verified", "unknown", "removed"].includes(status)) agentFail("invalid_record");
      blocks.set(blockId, { text, status });
    }
    return { returnId: file.returnId, blocks };
  }).sort((a, b) => a.returnId < b.returnId ? -1 : a.returnId > b.returnId ? 1 : 0);
  if (new Set(files.map(file => file.returnId)).size !== files.length) agentFail("invalid_record");
  const choices = new Map(input.choices.map(raw => {
    const value = parseCollationChoice(raw);
    return [value.locationId, value];
  }));
  if (choices.size !== input.choices.length) agentFail("invalid_record");
  const locations: CollationLocation[] = [], edits: { blockId: string; text: string }[] = [];
  for (const section of target.sections) for (const block of section.blocks) {
    const blockId = block.id;
    if (files.every(file => !file.blocks.has(blockId))) continue;
    const old = prior.get(blockId), active = current.get(blockId);
    const oldText = old?.text ?? "", activeText = active?.text ?? "";
    const returned = files.map(file => file.blocks.get(blockId) ?? { text: "", status: "unknown" as const });
    const texts = [oldText, activeText, ...returned.map(row => row.status === "verified" ? row.text : block.text)];
    const groups = clusters(block.text, texts);
    const source = manuscriptEditSourceDigest(block);
    const problem = !active || !old || returned.some(row => row.status !== "verified") ? "unmapped" :
      manuscriptEditSourceDigest(active) !== source || manuscriptEditSourceDigest(old) !== source ? "source_changed" :
      !manuscriptEditAllowed(active) || texts.some(text => !sameManuscriptFields(block.text, text)) ? "protected" : undefined;
    if (problem && !groups.length && problem !== "protected") groups.push({ start: 0, end: block.text.length, edits: [] });
    if (!groups.length) continue;
    const identity = kernelHash({ manuscriptId: target.manuscriptId, baseline: baseline.draftId, target: target.draftId,
      local: local.draftId, blockId, source, texts: texts.map(text => kernelHash(text)), returnIds: files.map(file => file.returnId),
      ...(problem === "unmapped" ? { statuses: returned.map(row => row.status) } : {}), problem: problem ?? null });
    let cursor = 0, merged = "";
    for (const cluster of groups) {
      const { start, end } = cluster;
      const baselineText = excerpt(block.text, cluster, 0), targetText = block.text.slice(start, end), localText = excerpt(block.text, cluster, 1);
      const returns = files.map((file, index) => {
        const status = returned[index]?.status ?? "unknown";
        if (status !== "verified") return { returnId: file.returnId, text: "", changed: false, status };
        const text = excerpt(block.text, cluster, index + 2);
        return { returnId: file.returnId, text, changed: text !== targetText };
      });
      const locationId = "loc_" + kernelHash({ identity, start, end }).slice(0, 32);
      const location: CollationLocation = {
        locationId, sectionId: section.id, sectionTitle: section.title, blockId, start, end, baselineText, targetText, localText, returns,
        ...classify(targetText, localText, returns, problem ??
          (cluster.edits.some(edit => edit.side >= 2 && ambiguousEdit(block.text, edit)) ? "ambiguous" : undefined)),
        beforeContext: context(block.text, start, true), afterContext: context(block.text, end, false),
        choice: choices.get(locationId) ?? null, finalText: null,
      };
      choices.delete(locationId);
      location.finalText = resolve(location);
      locations.push(location);
      if (locations.length > 8192) agentFail("invalid_record");
      merged += block.text.slice(cursor, start) + (location.finalText ?? localText);
      cursor = end;
    }
    merged += block.text.slice(cursor);
    if (merged === activeText) continue;
    kernelText(merged, 2_097_152, true);
    if (problem || !sameManuscriptFields(activeText, merged)) agentFail("manuscript_scope_violation");
    edits.push({ blockId, text: merged });
  }
  if (choices.size) agentFail("stale_revision");
  return { locations, edits, complete: locations.length > 0 && locations.every(location => location.finalText !== null) };
}
