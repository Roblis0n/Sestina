import { agentFail, kernelHash, manuscriptObjectReferencePattern } from "@sestina/research";
import { manuscriptTextChanges, type ManuscriptTextChange } from "./manuscript-collation-diff.js";
import { manuscriptDocxObjectAnchors, type ManuscriptExportProjection, type ManuscriptExportBlock } from "./manuscript-document-export.js";
import { anchorBaseText } from "./manuscript-external-format.js";
import { inspectWordCommentConversations, type WordCommentConversation, type WordCommentMessage } from "./word-comment-threads.js";
import { parseTrackedManuscriptIndex, trackedEditionKey, type TrackedManuscriptChange, type TrackedManuscriptIndex } from "./manuscript-tracked-index.js";
import { patchWordXml, readWordBody, wordFinalView, type WordBody, type WordParagraph, type WordRevision } from "./word-manuscript-xml.js";

export interface ReturnedBlock {
  sectionId: string;
  blockId: string;
  text: string;
  visibleText: string;
  status: "verified" | "unknown" | "removed";
}
export interface ReturnedChange {
  changeId: string;
  blockId: string;
  status: "target" | "baseline" | "pending" | "rewritten" | "additional" | "unknown";
  before: string;
  after: string;
  returned: string;
  start: number;
  end: number;
  authors: string[];
}
export interface ReturnedComment {
  commentId: string;
  kind: "root" | "reply";
  paragraphId: string;
  durableId: string;
  rootCommentId: string;
  rootParagraphId: string;
  rootDurableId: string;
  anchor?: VisibleCommentAnchor & { sentText: string };
  author: string;
  text: string;
  quote: string;
  blockId?: string;
  priorQuote?: string;
  status: "new" | "historical" | "selection_changed" | "changed" | "unknown";
}
export interface VisibleCommentAnchor {
  sectionId: string;
  blockId: string;
  nodeId: string;
  bookmark: string;
  start: number;
  end: number;
  visibleText: string;
  hasRevisions: boolean;
}
export interface ManuscriptWordReturn {
  digest: string;
  blocks: ReturnedBlock[];
  changes: ReturnedChange[];
  comments: ReturnedComment[];
  authors: string[];
  issues: string[];
}

function orderedAnchors(body: WordBody) {
  let ordinal = 0;
  const ambiguous = new Set(body.ambiguous);
  const present = body.manifest.anchors.flatMap(anchor => {
    const row = body.anchors.get(anchor.bookmark);
    if (row?.names.length !== 1) { ambiguous.add(anchor.bookmark); return []; }
    return [{ name: anchor.bookmark, ordinal: row.ordinal }];
  });
  for (const row of present) {
    if (row.ordinal <= ordinal) ambiguous.add(row.name);
    ordinal = Math.max(ordinal, row.ordinal);
  }
  ordinal = Number.MAX_SAFE_INTEGER;
  for (const row of present.reverse()) {
    if (row.ordinal >= ordinal) ambiguous.add(row.name);
    ordinal = Math.min(ordinal, row.ordinal);
  }
  return ambiguous;
}

function textWithReferences(row: WordParagraph, source: string, targets: ReadonlyMap<string, string>, body: WordBody) {
  const references = [...source.matchAll(manuscriptObjectReferencePattern())];
  if (row.links.length !== references.length || manuscriptObjectReferencePattern().test(row.text)) return null;
  const patches = [];
  for (const [index, link] of row.links.entries()) {
    const reference = references[index];
    if (!reference?.[1] || !reference[2] || !body.anchors.has(link.target) || body.ambiguous.has(link.target) ||
        targets.get("sestina-object:" + reference[1] + ":" + reference[2]) !== link.target) return null;
    patches.push({ start: link.start, end: link.end, content: reference[0] });
  }
  return patchWordXml(row.text, patches);
}

/** Recover author Markdown only for a verified one-to-one paragraph sequence.
 * A label alone cannot recreate a research object. Both its identity and its
 * visible caption have to match the actual sent file. */
function authorText(block: ManuscriptExportBlock, rows: WordParagraph[], sent: WordParagraph[],
  targets: ReadonlyMap<string, string>, body: WordBody): string | null {
  const pieces = block.originalText.split(/(\r?\n[ \t]*\r?\n)/u);
  if (pieces.length !== 2 * rows.length - 1 || rows.length !== block.nodes.length) return null;
  for (const [i, row] of rows.entries()) {
    const previous = sent[i], source = pieces[i * 2], node = block.nodes[i];
    if (!previous || source === undefined || !row.body || row.unsafe || node?.type !== "paragraph" ||
        previous.links.length !== row.links.length || row.links.some((link, j) => {
          const old = previous.links[j];
          return old?.target !== link.target || previous.text.slice(old.start, old.end) !== row.text.slice(link.start, link.end);
        })) return null;
    if (row.text === previous.text) continue;
    if (block.citations.length || node.children.some(child => child.type !== "text" &&
        (child.type !== "link" || !child.href.startsWith("sestina-object:"))) || previous.text !== anchorBaseText(block, "n" + String(i)) ||
        textWithReferences(previous, source, targets, body) !== source) return null;
    const changed = textWithReferences(row, source, targets, body);
    if (changed === null || /[\r\n]/u.test(changed) || !changed.isWellFormed()) return null;
    pieces[i * 2] = changed;
  }
  const result = pieces.join("");
  return Buffer.byteLength(result) <= 2 * 1024 * 1024 ? result : null;
}

/** Losing a bookmark alone does not mean deletion. Only a tracked whole
 * paragraph can be absent, with its two original neighbours now adjacent. */
function absentParagraphs(sent: WordBody, body: WordBody, tracked?: TrackedManuscriptIndex) {
  const absent = new Set<string>();
  for (const edit of tracked?.changes ?? []) {
    const name = edit.bookmark, original = sent.anchors.get(name);
    if (edit.kind === "text" || !original?.body || original.unsafe || body.anchors.has(name) ||
        body.ambiguous.has(name) || sent.ambiguous.has(name)) continue;
    const before = sent.paragraphs[original.ordinal - 2], after = sent.paragraphs[original.ordinal];
    if (before?.names.length !== 1 || after?.names.length !== 1) continue;
    const left = before.names[0], right = after.names[0];
    if (!left || !right || [left, right].some(key => body.ambiguous.has(key) || sent.ambiguous.has(key))) continue;
    const prev = body.anchors.get(left), next = body.anchors.get(right);
    if (prev?.names.length === 1 && next?.names.length === 1 && prev.ordinal + 1 === next.ordinal) absent.add(name);
  }
  return absent;
}

function compareBlocks(target: ManuscriptExportProjection, sent: WordBody, body: WordBody, issues: Set<string>, absent: ReadonlySet<string>) {
  const uncertain = orderedAnchors(body), targets = manuscriptDocxObjectAnchors(target, body.manifest);
  const blocks: ReturnedBlock[] = [];
  const byBlock = new Map<string, string[]>();
  for (const anchor of body.manifest.anchors) {
    if (!anchor.blockId || anchor.role !== "author") continue;
    const names = byBlock.get(anchor.blockId) ?? [];
    names.push(anchor.bookmark); byBlock.set(anchor.blockId, names);
  }
  const snapshots = new Map(body.snapshot.blocks.map(block => [block.blockId, block]));
  for (const section of target.sections) for (const block of section.blocks) {
    const { blockId, originalText } = block, names = byBlock.get(blockId) ?? [];
    if (names.length && names.every(name => absent.has(name))) {
      blocks.push({ sectionId: section.sectionId, blockId, text: "", visibleText: "", status: "removed" });
      issues.add("回件中已无该段正文，段落结构变化需单独核对。");
      continue;
    }
    const frozen = snapshots.get(blockId), pairs = names.flatMap(name => {
      const original = sent.anchors.get(name), returned = body.anchors.get(name);
      if (!original || !returned || uncertain.has(name) || sent.ambiguous.has(name)) return [];
      return [{ original, returned }];
    });
    const rows = pairs.map(pair => pair.returned), originals = pairs.map(pair => pair.original);
    const visibleText = rows.map(row => row.text).join("\n\n");
    let text: string | null = null;
    if (pairs.length === names.length) {
      if (block.kind === "table" || block.kind === "figure") {
        if (frozen?.anchorStatus === "verified" && frozen.baseText === frozen.externalText &&
            (frozen.externalFigureCaption === undefined || frozen.externalFigureCaption === frozen.baseFigureCaption) &&
            (frozen.externalFigureAuthorExplanation === undefined || frozen.externalFigureAuthorExplanation === frozen.baseFigureAuthorExplanation) &&
            !(block.kind === "figure" && body.snapshot.unsupported.some(issue => issue.code === "image_changed")) &&
            pairs.every(pair => pair.original.text === pair.returned.text && !pair.returned.revisions.length)) text = originalText;
        else issues.add("图表或题注与发件不同，需单独复核。");
      } else if (pairs.length) {
        text = authorText(block, rows, originals, targets, body);
        if (text === null && pairs.every(pair => !pair.returned.unsafe && !pair.returned.links.length &&
            !pair.original.links.length && !pair.returned.revisions.length) && frozen?.anchorStatus === "verified")
          text = frozen.externalText;
      }
    }
    if (text === null) issues.add("内容块 " + blockId + " 的定位、引用或结构无法核对，保留本地内容。");
    blocks.push({ sectionId: section.sectionId, blockId, text: text ?? originalText, visibleText,
      status: text === null ? "unknown" : "verified" });
  }
  return blocks;
}

const uniqueAuthors = (rows: readonly { author: string }[]) => [...new Set(rows.map(row => row.author).filter(Boolean))];
const near = (revision: WordRevision, start: number, end: number) =>
  revision.kind === "del" ? revision.start >= start && revision.start <= end : revision.end > start && revision.start < end;

/** Word commonly renumbers ids and splits a run after saving. A matching
 * native fragment must still carry the actual author, range and payload. */
function pending(row: WordParagraph, start: number, end: number, edit: TrackedManuscriptChange, author: string) {
  const revisions = row.revisions.filter(revision => !revision.paragraphMark && revision.author === author && near(revision, start, end));
  const inserted = revisions.filter(revision => revision.kind === "ins");
  const deleted = revisions.filter(revision => revision.kind === "del");
  const sameInsertion = edit.after && inserted[0]?.start === start && inserted.at(-1)?.end === end &&
    inserted.map(revision => revision.text).join("") === edit.after;
  const sameDeletion = edit.before && deleted.length && deleted.every(revision => revision.start === start || revision.start === end) &&
    deleted.map(revision => revision.text).join("") === edit.before;
  return Boolean(sameInsertion || sameDeletion);
}

function oldParagraph(target: string, changes: TrackedManuscriptChange[]) {
  return patchWordXml(target, changes.map(edit => {
    if (target.slice(edit.afterStart, edit.afterEnd) !== edit.after) agentFail("relation_mismatch");
    return { start: edit.afterStart, end: edit.afterEnd, content: edit.before };
  }));
}

function overlaps(edit: TrackedManuscriptChange, change: ManuscriptTextChange) {
  if (edit.afterStart === edit.afterEnd) return change.start <= edit.afterStart && change.end >= edit.afterEnd;
  if (change.start === change.end) return change.start > edit.afterStart && change.start < edit.afterEnd;
  return change.start < edit.afterEnd && change.end > edit.afterStart;
}

function boundaries(start: number, end: number, differences: ManuscriptTextChange[]) {
  let from = start, to = end;
  for (const change of differences) {
    const delta = change.after.length - change.before.length;
    if (change.end <= start && !(start === end && change.start === start)) from += delta;
    else if (change.start < start && change.end > start) return null;
    if (change.end <= end && (change.start < end || start === end)) to += delta;
    else if (change.start < end && change.end > end) return null;
  }
  return { start: from, end: to };
}

function resultFor(edit: TrackedManuscriptChange, status: ReturnedChange["status"], returned = "", authors: string[] = []): ReturnedChange {
  const { changeId, blockId, before, after, start, end } = edit;
  return { changeId, blockId, status, before, after, returned, start, end, authors };
}

/** Word may serialize a replacement as either insert/delete or delete/insert.
 * Preserve the collaborator's actual selection when reversing the native
 * runs exactly recovers the delivered paragraph, including repeated words. */
function nativeChanges(target: string, row: WordParagraph) {
  if (!row.revisions.length || row.revisions.some(part => part.paragraphMark)) return;
  const changes: ManuscriptTextChange[] = [];
  let delta = 0, previousAuthor = "";
  for (const part of row.revisions) {
    const prior = changes.at(-1);
    const start = part.start + delta;
    const change = prior?.afterEnd === part.start && part.author === previousAuthor ? prior :
      { start, end: start, afterStart: part.start, afterEnd: part.start, before: "", after: "" };
    if (change !== prior) changes.push(change);
    if (part.kind === "del") {
      change.before += part.text; change.end += part.text.length; delta += part.text.length;
    } else {
      change.after += part.text; change.afterEnd = part.end; delta -= part.text.length;
    }
    previousAuthor = part.author;
  }
  if (changes.some(change => change.start < 0 || change.end > target.length ||
      target.slice(change.start, change.end) !== change.before || row.text.slice(change.afterStart, change.afterEnd) !== change.after) ||
      patchWordXml(target, changes.map(({ start, end, after }) => ({ start, end, content: after }))) !== row.text) return;
  return changes.filter(change => change.before !== change.after);
}

function compareParagraph(bookmark: string, blockId: string, target: string, row: WordParagraph,
  delivered: TrackedManuscriptChange[], author: string, digest: string) {
  const original = oldParagraph(target, delivered);
  const baseline = original === row.text && delivered.length > 0;
  const native = delivered.length ? undefined : nativeChanges(target, row);
  const differences = baseline ? [] : native ?? manuscriptTextChanges(target, row.text);
  const changes = delivered.map(edit => {
    const range = baseline ? edit : boundaries(edit.afterStart, edit.afterEnd, differences);
    if (!range) return resultFor(edit, "unknown");
    const { start, end } = range, returned = row.text.slice(start, end);
    const authors = uniqueAuthors(row.revisions.filter(revision => near(revision, start, end)));
    if (pending(row, start, end, edit, author)) return resultFor(edit, "pending", returned, authors);
    if (returned === edit.after) return resultFor(edit, "target", returned, authors);
    if (returned === edit.before) return resultFor(edit, "baseline", returned, authors);
    return resultFor(edit, "rewritten", returned, authors);
  });
  for (const change of differences) {
    if (delivered.some(edit => overlaps(edit, change))) continue;
    const { start, end, before, after, afterStart, afterEnd } = change;
    changes.push({ changeId: "tadd_" + kernelHash({ digest, bookmark, change }).slice(0, 32), blockId,
      status: "additional", before, after: before, returned: after, start, end,
      authors: uniqueAuthors(row.revisions.filter(item => near(item, afterStart, afterEnd))) });
  }
  return changes;
}

function compareChanges(sent: WordBody, body: WordBody, tracked: TrackedManuscriptIndex | undefined, blocks: ReturnedBlock[],
  absent: ReadonlySet<string>) {
  const delivered = new Map<string, TrackedManuscriptChange[]>();
  for (const change of tracked?.changes ?? []) {
    const rows = delivered.get(change.bookmark) ?? [];
    rows.push(change); delivered.set(change.bookmark, rows);
  }
  const byBlock = new Map(blocks.map(block => [block.blockId, block]));
  const changes: ReturnedChange[] = [];
  for (const anchor of body.manifest.anchors) {
    if (anchor.role !== "author" || anchor.nodeKind !== "paragraph" || !anchor.blockId) continue;
    const { bookmark, blockId } = anchor, previous = sent.anchors.get(bookmark), row = body.anchors.get(bookmark);
    const edits = delivered.get(bookmark) ?? [];
    if (edits.some(edit => edit.blockId !== blockId || edit.sectionId !== anchor.sectionId)) agentFail("relation_mismatch");
    delivered.delete(bookmark);
    if (absent.has(bookmark)) {
      for (const edit of edits) changes.push(resultFor(edit, "baseline"));
      continue;
    }
    if (byBlock.get(blockId)?.status !== "verified" || !row || !previous) {
      for (const edit of edits) changes.push(resultFor(edit, "unknown"));
      continue;
    }
    changes.push(...compareParagraph(bookmark, blockId, previous.text, row, edits, tracked?.author ?? "", body.snapshot.rawDigest));
  }
  for (const [bookmark, edits] of delivered) for (const edit of edits) {
    if (edit.kind !== "paragraph_removed") agentFail("relation_mismatch");
    const row = body.anchors.get(bookmark);
    if (absent.has(bookmark)) changes.push(resultFor(edit, "target"));
    else if (!row || row.unsafe || body.ambiguous.has(bookmark)) changes.push(resultFor(edit, "unknown"));
    else changes.push(...compareParagraph(bookmark, edit.blockId, "", row, [edit], tracked?.author ?? "", body.snapshot.rawDigest));
  }
  return changes;
}

/** The transient final-text view gives paragraph coordinates, while the
 * original bytes independently give bookmark coordinates. Require both.
 * Neither the largest common substring nor the first matching appendix is
 * evidence of a location in an author's paragraph. */
function visibleAnchor(body: WordBody, thread: WordCommentConversation, uncertain: ReadonlySet<string>): VisibleCommentAnchor | undefined {
  const range = thread.anchor;
  if (!range || !thread.supported || !thread.quote.trim()) return;
  const row = body.paragraphs[range.paragraph - 1], bookmark = row?.names[0];
  if (!row?.body || row.unsafe || !bookmark || uncertain.has(bookmark) || body.anchors.get(bookmark) !== row ||
      row.text.slice(range.start, range.end) !== thread.quote ||
      row.links.some(link => link.start < range.end && range.start < link.end)) return;
  const anchor = body.manifest.anchors.find(item => item.bookmark === bookmark);
  if (!anchor?.sectionId || !anchor.blockId || anchor.role !== "author" || anchor.nodeKind !== "paragraph") return;
  for (const message of [thread.root, ...thread.replies]) {
    const source = body.snapshot.comments.filter(item => item.commentId === message.commentId);
    const original = source[0], raw = original?.sourceRange;
    if (!message.supported || !message.paragraphId || !message.durableId || !row.comments.includes(message.commentId) ||
        source.length !== 1 || original?.text !== message.text || original.externalQuote !== thread.quote ||
        original.externalState.parentCommentId !== (message === thread.root ? undefined : thread.parentCommentId) ||
        raw?.coordinateSpace !== "anchored_node" || raw.bookmark !== bookmark ||
        raw.start !== range.start || raw.end !== range.end) return;
  }
  return { sectionId: anchor.sectionId, blockId: anchor.blockId, nodeId: anchor.nodeId, bookmark,
    start: range.start, end: range.end, visibleText: row.text, hasRevisions: row.revisions.length > 0 };
}

export function visibleWordDiscussions(body: WordBody) {
  const uncertain = orderedAnchors(body);
  return inspectWordCommentConversations(wordFinalView(body)).map(thread => ({ thread,
    anchor: visibleAnchor(body, thread, uncertain) }));
}

function messages(body: WordBody, issues: Set<string>) {
  if (!body.snapshot.comments.length) return [];
  const rows = visibleWordDiscussions(body).flatMap(({ thread, anchor }) => [thread.root, ...thread.replies].map(message => ({
    message, anchor, quote: thread.quote, root: thread.root,
  })));
  if (rows.length !== body.snapshot.comments.length || rows.some(row => !row.anchor)) issues.add("部分 Word 批注的圈选或身份无法核对。");
  return rows;
}

function sameMessage(left: WordCommentMessage, right: WordCommentMessage) {
  return left.paragraphId === right.paragraphId && left.durableId === right.durableId &&
    left.author === right.author && left.text === right.text;
}

function compareComments(sent: WordBody, body: WordBody, blocks: ReturnedBlock[], issues: Set<string>): ReturnedComment[] {
  const old = messages(sent, issues), current = messages(body, issues);
  const missing = old.some(item => !current.some(row => sameMessage(item.message, row.message) && sameMessage(item.root, row.root)));
  const comments = current.map(({ message, anchor, quote, root }): ReturnedComment => {
    const matches = old.filter(row => row.message.paragraphId === message.paragraphId ||
      message.durableId && row.message.durableId === message.durableId);
    const prior = matches[0];
    const previous = anchor && sent.anchors.get(anchor.bookmark);
    const verified = anchor && previous?.body && !previous.unsafe && !sent.ambiguous.has(anchor.bookmark) &&
      blocks.some(row => row.blockId === anchor.blockId && row.sectionId === anchor.sectionId && row.status === "verified")
      ? { ...anchor, sentText: previous.text } : undefined;
    const status = !verified || matches.length > 1 ? "unknown" : !prior ? (missing ? "unknown" : "new") :
      prior.anchor?.bookmark === verified.bookmark && sameMessage(prior.root, root) && sameMessage(prior.message, message)
        ? (prior.quote === quote && prior.anchor.start === verified.start && prior.anchor.end === verified.end
          ? "historical" : "selection_changed") : "changed";
    return { commentId: message.commentId, author: message.author, text: message.text, quote, kind: message === root ? "root" : "reply",
      paragraphId: message.paragraphId, durableId: message.durableId, rootParagraphId: root.paragraphId,
      rootDurableId: root.durableId, rootCommentId: root.commentId,
      ...(status === "selection_changed" && prior ? { priorQuote: prior.quote } : {}),
      ...(verified ? { blockId: verified.blockId, anchor: verified } : {}), status };
  });
  if (missing) issues.add("发件中的部分历史消息在回件中缺失或发生变化。");
  return comments;
}

export function inspectManuscriptWordReturn(input: {
  target: ManuscriptExportProjection;
  sentDocx: Uint8Array;
  returnedDocx: Uint8Array;
  tracked?: TrackedManuscriptIndex;
}): ManuscriptWordReturn {
  const { target } = input;
  const tracked = input.tracked === undefined ? undefined : parseTrackedManuscriptIndex(input.tracked);
  const sent = readWordBody(input.sentDocx, target);
  if (tracked && (kernelHash(tracked.target) !== kernelHash(target.identity) ||
      ![tracked.trackedDigest, tracked.trackedDiscussionDigest].includes(sent.snapshot.rawDigest))) agentFail("relation_mismatch");
  const edition = tracked ? trackedEditionKey(tracked) + (tracked.trackedDiscussionDigest === sent.snapshot.rawDigest ? ".discussion" : "") : undefined;
  const body = readWordBody(input.returnedDocx, target);
  if (sent.properties.edition !== edition || body.properties.edition !== edition ||
      sent.manifest.generatorVersion !== body.manifest.generatorVersion) agentFail("relation_mismatch");
  const issues = new Set<string>();
  const absent = absentParagraphs(sent, body, tracked);
  const blocks = compareBlocks(target, sent, body, issues, absent);
  const changes = compareChanges(sent, body, tracked, blocks, absent);
  const comments = compareComments(sent, body, blocks, issues);
  if (changes.some(change => change.status === "unknown")) issues.add("部分修订无法逐处对应，需核对原始文件。");
  if (body.paragraphs.some(row => row.body && row.text && !row.names.length)) issues.add("存在未定位的新增段落，请在原文件中核对。");
  if (body.snapshot.unsupported.some(issue => issue.code === "image_changed")) issues.add("回件中的图像有变化，保留本地正式图形。");
  const reported = body.authors.filter(author => !sent.authors.includes(author)).map(author => ({ author }));
  const authors = uniqueAuthors([...body.revisions, ...comments, ...reported]);
  return { digest: body.snapshot.rawDigest, blocks, changes, comments, authors, issues: [...issues] };
}
