import { createHash } from "node:crypto";
import { agentFail, kernelHash } from "@sestina/research";
import { groupedManuscriptChanges, type ManuscriptTextChange } from "./manuscript-collation-diff.js";
import { createManuscriptDocxReflowManifest, type ManuscriptExportProjection, type ManuscriptExportBlock,
  type ManuscriptDocxReflowAnchor } from "./manuscript-document-export.js";
import { anchorBaseText } from "./manuscript-external-format.js";
import { inspectWordCommentConversations } from "./word-comment-threads.js";
import { checkRevisionAuthor, checkTrackedPair, checkTrackedSource, parseTrackedManuscriptIndex, trackedChangeId, trackedEditionKey,
  type TrackedManuscriptChange, type TrackedManuscriptIndex, type TrackedManuscriptSource } from "./manuscript-tracked-index.js";
import { escapeWord, packWordArchive, patchWordXml, readWordBody, trackedProperty, wordDocumentPath, wordPropertiesPath,
  type WordBody, type WordParagraph, type WordRun, type WordXmlPatch } from "./word-manuscript-xml.js";

export { parseTrackedManuscriptIndex, type TrackedManuscriptChange, type TrackedManuscriptIndex, type TrackedManuscriptSource };
export { inspectManuscriptWordReturn, type ManuscriptWordReturn } from "./manuscript-tracked-return.js";

export interface TrackedManuscriptInput {
  baseline: ManuscriptExportProjection;
  target: ManuscriptExportProjection;
  ordinaryDocx: Uint8Array;
  author: string;
  datedAt?: string;
  discussionDocx?: Uint8Array;
  sources?: readonly TrackedManuscriptSource[];
}

const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const paragraphOnly = (block: ManuscriptExportBlock) => block.kind !== "table" && block.kind !== "figure" &&
  block.nodes.every(node => node.type === "paragraph" && node.children.every(child =>
    child.type === "text" || child.type === "link" && child.href.startsWith("sestina-object:")));

function linkedObjects(block: ManuscriptExportBlock, nodeId: string) {
  const node = block.nodes[Number(/^n(\d+)$/u.exec(nodeId)?.[1])];
  return node?.type === "paragraph" ? node.children.flatMap(child =>
    child.type === "link" && child.href.startsWith("sestina-object:") ? [[child.href, child.displayText]] : []) : [];
}

function sourceMap(input: TrackedManuscriptInput) {
  const result = new Map<string, TrackedManuscriptSource>();
  const blocks = new Set([input.baseline, input.target].flatMap(projection =>
    projection.sections.flatMap(section => section.blocks.map(block => block.blockId))));
  for (const source of input.sources ?? []) {
    if (result.has(source.blockId) || !blocks.has(source.blockId)) agentFail("relation_mismatch");
    checkTrackedSource(source, source.blockId);
    result.set(source.blockId, source);
  }
  return result;
}

function blocksById(projection: ManuscriptExportProjection) {
  const result = new Map<string, { sectionId: string; block: ManuscriptExportBlock }>();
  for (const section of projection.sections) for (const block of section.blocks) {
    if (result.has(block.blockId)) agentFail("relation_mismatch");
    result.set(block.blockId, { sectionId: section.sectionId, block });
  }
  return result;
}

function revisionMarkup(input: TrackedManuscriptInput, next: () => number) {
  const author = escapeWord(input.author), date = input.datedAt ? ' w:date="' + input.datedAt + '"' : "";
  return (change: TrackedManuscriptChange, kind: "ins" | "del", run?: string) => {
    const id = next();
    change.wordIds.push(id);
    const start = '<w:' + kind + ' w:id="' + String(id) + '" w:author="' + author + '"' + date;
    return run === undefined ? start + "/>" : start + ">" + run + "</w:" + kind + ">";
  };
}

type Mark = ReturnType<typeof revisionMarkup>;
function deletedRun(text: string) {
  return '<w:r><w:delText xml:space="preserve">' + escapeWord(text) + '</w:delText></w:r>';
}
function textPortion(xml: string, paragraph: WordParagraph, run: WordRun, start: number, end: number) {
  if (start === run.start && end === run.end) return xml.slice(run.open, run.close);
  if (start === end) return "";
  return xml.slice(run.open, run.textOpen) + escapeWord(paragraph.text.slice(start, end)) + xml.slice(run.textClose, run.close);
}

/** Split only the original text runs. Range markers and internal hyperlinks
 * stay at their exact positions, never nested inside a replacement wrapper. */
function changedRuns(body: WordBody, paragraph: WordParagraph, edits: TrackedManuscriptChange[], mark: Mark): WordXmlPatch[] {
  const patches: WordXmlPatch[] = [];
  let first = 0;
  for (const run of paragraph.runs) {
    while (first < edits.length && (edits[first]?.afterEnd ?? 0) < run.start) ++first;
    let cursor = run.start, content = "";
    for (let index = first; index < edits.length; index++) {
      const change = edits[index];
      if (!change || change.afterStart > run.end) break;
      const start = Math.max(run.start, change.afterStart), end = Math.min(run.end, change.afterEnd);
      const remove = change.before && change.afterStart >= run.start &&
        (change.afterStart < run.end || change.afterStart === paragraph.text.length);
      if (start >= end && !remove) continue;
      if (run.link && remove && (start === run.start || start === run.end) && start >= end) {
        const close = "</w:hyperlink>";
        const position = start === run.start ? body.xml.lastIndexOf("<w:hyperlink", run.open) :
          body.xml.indexOf(close, run.close) + close.length;
        if (position < paragraph.open || position > paragraph.close) agentFail("relation_mismatch");
        patches.push({ start: position, end: position, content: mark(change, "del", deletedRun(change.before)) });
        continue;
      }
      if (run.link || run.textOpen <= 0 || run.textClose < run.textOpen) agentFail("relation_mismatch");
      content += textPortion(body.xml, paragraph, run, cursor, start);
      if (remove) content += mark(change, "del", deletedRun(change.before));
      if (start < end) content += mark(change, "ins", textPortion(body.xml, paragraph, run, start, end));
      cursor = end;
    }
    if (content) {
      content += textPortion(body.xml, paragraph, run, cursor, run.end);
      patches.push({ start: run.open, end: run.close, content });
    }
  }
  return patches;
}


/** Paragraph bookmarks are ordinal within each block. A plain insertion can
 * shift an entire suffix, including frozen method metadata. Only realign if
 * the complete surrounding nodes agree and the insertion site is unique. */
function insertedParagraph(before: ManuscriptExportBlock, after: ManuscriptExportBlock) {
  if (before.kind !== after.kind || before.citations.length || after.citations.length ||
      before.nodes.length + 1 !== after.nodes.length || !before.nodes.length ||
      !after.nodes.every(node => node.type === "unsupported" ||
        node.type === "paragraph" && node.children.every(c => c.type === "text"))) return;
  const a = before.nodes.map(node => JSON.stringify(node)), b = after.nodes.map(node => JSON.stringify(node));
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (i > 0 && b[i - 1] === b[i] || a.slice(i).some((value, pos) => value !== b[i + pos + 1])) return;
  const inserted = after.nodes[i];
  if (inserted?.type !== "paragraph" || !inserted.children.every(child => child.type === "text")) return;
  const paragraph = inserted.children.map(child => child.text).join("");
  const pieces = after.originalText.split(/\r?\n[ \t]*\r?\n/u);
  if (!paragraph.trim() || pieces.length !== b.length || pieces[i] !== paragraph ||
      pieces.toSpliced(i, 1).join("\n\n") !== before.originalText.replaceAll("\r\n", "\n")) return;
  return "n" + String(i);
}

function changedAnchors(input: TrackedManuscriptInput, body: WordBody, alignParagraphs: boolean) {
  const { baseline, target } = input;
  const older = createManuscriptDocxReflowManifest(baseline), current = body.manifest;
  const prior = blocksById(baseline), later = blocksById(target), sources = sourceMap(input);
  const changes: TrackedManuscriptChange[] = [], patches: WordXmlPatch[] = [];
  const unsupported: TrackedManuscriptIndex["unsupported"] = [];
  const reported = new Set<string>();
  const warn = (reason: string, blockId?: string, sectionId?: string) => {
    const key = [reason, blockId, sectionId].join("\0");
    if (!reported.has(key)) unsupported.push({ reason, ...(blockId ? { blockId } : {}), ...(sectionId ? { sectionId } : {}) });
    reported.add(key);
  };
  let id = Math.max(10_000, body.maxId);
  const mark = revisionMarkup(input, () => ++id);
  const create = (anchor: ManuscriptDocxReflowAnchor, kind: TrackedManuscriptChange["kind"], span: ManuscriptTextChange) => {
    const { sectionId, blockId, bookmark } = anchor;
    if (!sectionId || !blockId || changes.length >= 4096) agentFail("invalid_record");
    const source = sources.get(blockId);
    const row = { sectionId, blockId, bookmark, kind, ...span, ...(source ? { source } : {}) };
    const result = { ...row, changeId: trackedChangeId(baseline.identity, target.identity, row), wordIds: [] as number[] };
    changes.push(result);
    return result;
  };
  const generated = (anchors: typeof older.anchors) => anchors.filter(row => row.role === "generated").map(row => [row.bookmark, row.textDigest]);
  if (kernelHash(generated(older.anchors)) !== kernelHash(generated(current.anchors)))
    warn("标题、自动说明、书目或来源附录有变化，保留目标正式稿的生成内容。");
  const previousOrder = [...prior.keys()].filter(key => later.has(key));
  const insertions = new Map<string, string>();
  const currentOrder = [...later.keys()].filter(key => prior.has(key));
  const moved = new Set(currentOrder.filter((key, pos) => key !== previousOrder[pos]));
  for (const [blockId, { sectionId, block }] of later) {
    const previous = prior.get(blockId);
    if (alignParagraphs && previous?.sectionId === sectionId && !moved.has(blockId) && block.kind !== "table" && block.kind !== "figure") {
      const inserted = insertedParagraph(previous.block, block);
      if (inserted) insertions.set(blockId, inserted);
    }
    if (previous && (previous.sectionId !== sectionId || moved.has(blockId)))
      warn("内容块移动，保留目标位置。", blockId, sectionId);
    if (block.kind === "table" || block.kind === "figure") {
      if (!previous || kernelHash(previous.block) !== kernelHash(block))
        warn("图形、表格或题注有变化，保留目标正式稿中的对象和来源。", blockId, sectionId);
    } else if (previous && (kernelHash(block.citations) !== kernelHash(previous.block.citations) ||
        kernelHash(block.authorEvidence ?? null) !== kernelHash(previous.block.authorEvidence ?? null) ||
        kernelHash(block.resultRefs) !== kernelHash(previous.block.resultRefs) || kernelHash(block.sourceRefs) !== kernelHash(previous.block.sourceRefs)))
      warn("引用或研究依据有变化，请在版本比较中复核。", blockId, sectionId);
  }

  const oldByName = new Map(older.anchors.map(anchor => [anchor.bookmark, anchor]));
  const nowByName = new Map(current.anchors.map(anchor => [anchor.bookmark, anchor]));
  for (const anchor of current.anchors) {
    const { blockId, sectionId, bookmark, nodeId } = anchor;
    if (!blockId || !sectionId || anchor.role !== "author") continue;
    const block = later.get(blockId)?.block ?? agentFail("relation_mismatch");
    if (block.kind === "table" || block.kind === "figure") continue;
    const inserted = insertions.get(blockId);
    if (inserted && inserted !== nodeId) continue;
    const previous = prior.get(blockId), old = inserted ? undefined : oldByName.get(bookmark);
    if (old && previous && kernelHash(linkedObjects(previous.block, nodeId)) !== kernelHash(linkedObjects(block, nodeId))) {
      warn("交叉引用的目标或编号有变化，保留目标正式稿中的链接。", blockId, sectionId); continue;
    }
    if (old?.textDigest === anchor.textDigest) continue;
    const row = body.anchors.get(bookmark);
    const after = anchorBaseText(block, nodeId);
    if (!row || body.ambiguous.has(bookmark) || typeof after !== "string" || row.text !== after) agentFail("source_changed");
    const before = old && previous ? anchorBaseText(previous.block, nodeId) : "";
    if (anchor.nodeKind !== "paragraph" || row.unsafe || !row.body || !after || before === null ||
        (!inserted && (!paragraphOnly(block) || previous && (!paragraphOnly(previous.block) || previous.sectionId !== sectionId)))) {
      warn("段落格式或对象结构无法无损转换，保留目标正式稿。", blockId, sectionId); continue;
    }
    const spans = groupedManuscriptChanges(before, after, row.links);
    if (spans.some(span => row.links.some(link => span.afterStart < link.end && link.start < span.afterEnd)) ||
        !old && (row.links.length || block.citations.length)) {
      warn("交叉引用本身有变化，保留目标正式稿中的链接。", blockId, sectionId); continue;
    }
    const revised = spans.map(span => create(anchor, old ? "text" : "paragraph_added", span));
    const addition = revised[0];
    if (!old && addition) {
      const offset = body.xml.indexOf("<w:rPr>", row.open);
      if (offset < row.open || offset > (row.runs[0]?.open ?? row.open)) agentFail("source_changed");
      const pos = offset + "<w:rPr>".length;
      patches.push({ start: pos, end: pos, content: mark(addition, "ins") });
    }
    patches.push(...changedRuns(body, row, revised, mark));
  }

  // A removed paragraph carries both a deleted paragraph mark and deleted
  // text. Inserting just delText would leave an empty paragraph after acceptance.
  let previousClose = 0, section: string | null = null;
  for (const anchor of older.anchors) {
    const { blockId, sectionId, bookmark, nodeId } = anchor;
    const row = body.anchors.get(bookmark);
    if (nowByName.has(bookmark)) {
      if (row?.body) { previousClose = row.close; section = sectionId; }
      continue;
    }
    if (!blockId || !sectionId || anchor.role === "generated") continue;
    const block = prior.get(blockId)?.block ?? agentFail("relation_mismatch");
    const before = anchorBaseText(block, nodeId);
    if (anchor.nodeKind !== "paragraph" || !paragraphOnly(block) || !before || !previousClose || section !== sectionId ||
        block.citations.length || later.get(blockId) && later.get(blockId)?.sectionId !== sectionId ||
        block.nodes.some(node => node.type === "paragraph" && node.children.some(child => child.type === "link"))) {
      warn("移除的对象或段落无法安全恢复到原位置，需单独核对。", blockId, sectionId); continue;
    }
    const change = create(anchor, "paragraph_removed", { before, after: "", start: 0, end: before.length, afterStart: 0, afterEnd: 0 });
    const bookmarkId = String(++id);
    const props = "<w:pPr><w:rPr>" + mark(change, "del") + "</w:rPr></w:pPr>";
    const start = '<w:bookmarkStart w:name="' + bookmark + '" w:id="' + bookmarkId + '"/>';
    patches.push({ start: previousClose, end: previousClose, content: "<w:p>" + props + start + mark(change, "del", deletedRun(before)) +
      '<w:bookmarkEnd w:id="' + bookmarkId + '"/></w:p>' });
  }
  const represented = new Set([...changes, ...unsupported].map(item => item.blockId));
  for (const [blockId, { block, sectionId }] of later) {
    const old = prior.get(blockId)?.block;
    if (old && !represented.has(blockId) && old.originalText !== block.originalText)
      warn("格式或源标记发生变化，显示文字相同，保留目标稿的格式。", blockId, sectionId);
  }
  return { changes, unsupported, document: patchWordXml(body.xml, patches) };
}

function archiveWithRevisions(body: WordBody, document: string, edition: string) {
  const custom = body.properties.xml;
  if (body.properties.edition !== undefined || !custom.includes("</Properties>")) agentFail("source_changed");
  const settingsPath = "word/settings.xml";
  const settings = Buffer.from(body.parts[settingsPath] ?? agentFail("source_changed")).toString("utf8");
  if (!settings.includes('<w:trackRevisions w:val="false"/>')) agentFail("source_changed");
  const revisionSettings = '<w:revisionView w:markup="1" w:comments="1" w:insDel="1" w:formatting="1"/><w:trackRevisions w:val="true"/>';
  const property = '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="3" name="' + trackedProperty +
    '"><vt:lpwstr>' + edition + "</vt:lpwstr></property>";
  const parts = { ...body.parts, [wordDocumentPath]: Buffer.from(document),
    [settingsPath]: Buffer.from(settings.replace('<w:trackRevisions w:val="false"/>', revisionSettings)),
    [wordPropertiesPath]: Buffer.from(custom.replace("</Properties>", property + "</Properties>")) };
  return packWordArchive(parts);
}

export function createTrackedManuscriptDocx(input: TrackedManuscriptInput, alignParagraphs = true) {
  const { target, baseline, author, datedAt } = input;
  checkTrackedPair(baseline.identity, target.identity);
  checkRevisionAuthor(author, datedAt);
  const clean = Uint8Array.from(input.ordinaryDocx);
  const ordinary = readWordBody(clean, target);
  const discussion = input.discussionDocx ? readWordBody(input.discussionDocx, target) : undefined;
  if (ordinary.snapshot.comments.length || ordinary.revisions.length || ordinary.snapshot.blocks.some(block =>
    block.anchorStatus !== "verified" || block.externalText !== block.baseText)) agentFail("source_changed");
  if (discussion) {
    const threads = inspectWordCommentConversations(input.discussionDocx ?? agentFail("source_changed"));
    if (discussion.revisions.length || !threads.length || threads.some(thread => !thread.supported) ||
        discussion.paragraphs.length !== ordinary.paragraphs.length ||
        discussion.paragraphs.some((row, i) => row.text !== ordinary.paragraphs[i]?.text ||
          kernelHash(row.links) !== kernelHash(ordinary.paragraphs[i].links))) agentFail("source_changed");
  }
  const { changes, unsupported, document } = changedAnchors(input, discussion ?? ordinary, alignParagraphs);
  const details = { baseline: baseline.identity, target: target.identity, author, ...(datedAt ? { datedAt } : {}),
    cleanDigest: digest(clean), changes, unsupported };
  const edition = trackedEditionKey(details);
  const trackedDiscussion = discussion && archiveWithRevisions(discussion, document, edition + ".discussion");
  // The discussion version may split an insertion at comment boundaries.
  // Keep the same native revision ids in the plain and annotated files.
  const standalone = discussion ? document
    .replace(/<w:commentRange(?:Start|End)\b[^>]*\/>/gu, "")
    .replace(/<w:r\b[^>]*><w:commentReference\b[^>]*\/><\/w:r>/gu, "") : document;
  if (standalone.includes("<w:commentReference")) agentFail("relation_mismatch");
  const tracked = archiveWithRevisions(ordinary, standalone, edition);
  const index = parseTrackedManuscriptIndex({ format: "sestina-manuscript-tracked", schemaVersion: "1.0.0", ...details,
    trackedDigest: digest(tracked), ...(trackedDiscussion ? { trackedDiscussionDigest: digest(trackedDiscussion) } : {}) });
  return { clean, tracked, ...(trackedDiscussion ? { trackedDiscussion } : {}), index };
}
