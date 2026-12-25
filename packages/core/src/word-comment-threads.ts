import { createHash, randomBytes } from "node:crypto";
import { posix as path } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { SaxesParser } from "saxes";

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WORD14 = "http://schemas.microsoft.com/office/word/2010/wordml";
const WORD15 = "http://schemas.microsoft.com/office/word/2012/wordml";
const WORD16CID = "http://schemas.microsoft.com/office/word/2016/wordml/cid";
const WORD16CEX = "http://schemas.microsoft.com/office/word/2018/wordml/cex";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES = "http://schemas.openxmlformats.org/package/2006/content-types";
const COMMENT_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments";
const EXTENDED_REL = "http://schemas.microsoft.com/office/2011/relationships/commentsExtended";
const IDS_REL = "http://schemas.microsoft.com/office/2016/09/relationships/commentsIds";
const EXTENSIBLE_REL = "http://schemas.microsoft.com/office/2018/08/relationships/commentsExtensible";
const MAX_SOURCE = 32 * 1024 * 1024;
const MAX_EXPANDED = 64 * 1024 * 1024;
const MAX_XML = 16 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

export interface WordCommentThreadInspection {
  readonly parentCommentId: string;
  readonly quote: string;
  readonly commentText: string;
  readonly supported: boolean;
  readonly reasons: readonly string[];
}

export interface WordCommentReply {
  readonly parentCommentId: string;
  readonly quote: string;
  readonly commentText: string;
  readonly replyText: string;
  readonly author: string;
}

export interface WordCommentMessage {
  readonly commentId: string;
  readonly paragraphId: string;
  readonly durableId: string;
  readonly text: string;
  readonly author: string;
  readonly initials?: string;
  readonly date: string;
  readonly externalState: "resolved" | "open" | "unknown";
  readonly supported: boolean;
}

export interface WordCommentConversation extends WordCommentThreadInspection {
  readonly root: WordCommentMessage;
  readonly replies: readonly WordCommentMessage[];
  readonly anchor?: { readonly paragraphId: string; readonly paragraph: number; readonly start: number; readonly end: number };
}

interface XmlTag {
  readonly name: string;
  readonly local: string;
  readonly uri: string;
  readonly attributes: Record<string, { readonly local: string; readonly uri: string; readonly value: string }>;
}
interface Comment {
  id: string;
  author: string;
  initials: string;
  date: string;
  paragraphs: { id: string; text: string }[];
  unsupported: boolean;
}
interface Range {
  id: string;
  startParagraph: number;
  endParagraph: number;
  startInsertion: number;
  endInsertion: number;
  startTextPosition: number;
  endTextPosition: number;
  paragraphId: string;
  paragraphTextPosition: number;
  text: string;
  invalid: boolean;
  overlaps: Set<string>;
}
interface Extension { paraId: string; parent: string; done: string }
interface IdRecord { paraId: string; durableId: string }
interface Relationship { type: string; target: string; external: boolean }

function attribute(tag: XmlTag, uri: string, local: string) {
  return Object.values(tag.attributes).find(item => item.uri === uri && item.local === local)?.value ?? "";
}

function requiredPart<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("word_comment_archive_invalid");
  return value;
}

export function parseXml(
  bytes: Uint8Array,
  expectedUri: string,
  expectedRoot: string,
  open: (tag: XmlTag, position: number) => void = () => undefined,
  close: (tag: XmlTag, position: number) => void = () => undefined,
  text: (value: string) => void = () => undefined,
) {
  if (bytes.length > MAX_XML) throw new Error("word_comment_xml_limit");
  const xml = decoder.decode(bytes);
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml)) throw new Error("word_comment_xml_invalid");
  const parser = new SaxesParser({ xmlns: true });
  let root = "", count = 0;
  parser.on("doctype", () => { throw new Error("word_comment_xml_invalid"); });
  parser.on("opentag", tag => {
    count += 1;
    if (count > 500_000) throw new Error("word_comment_xml_limit");
    if (!root) {
      if (tag.uri !== expectedUri || tag.local !== expectedRoot) throw new Error("word_comment_xml_invalid");
      root = tag.name;
    }
    open(tag, parser.position);
  });
  parser.on("closetag", tag => { close(tag, parser.position); });
  parser.on("text", text);
  parser.on("cdata", text);
  parser.on("error", error => { throw error; });
  parser.write(xml).close();
  if (!root) throw new Error("word_comment_xml_invalid");
  return { xml, root };
}

function extract(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_SOURCE) throw new Error("word_comment_archive_invalid");
  const names = new Set<string>();
  let expanded = 0;
  return unzipSync(bytes, { filter: entry => {
    const name = entry.name;
    if (names.has(name) || names.size >= 4096 || !name || name.includes("\\") || name.startsWith("/") || path.normalize(name) !== name || name.split("/").includes(".."))
      throw new Error("word_comment_archive_invalid");
    names.add(name);
    expanded += entry.originalSize;
    if (entry.originalSize > MAX_SOURCE || expanded > MAX_EXPANDED || (entry.size === 0 ? entry.originalSize > 0 : entry.originalSize / entry.size > 2000))
      throw new Error("word_comment_archive_limit");
    return true;
  }});
}

function readPackage(bytes: Uint8Array) {
  const archive = extract(bytes);
  const document = archive["word/document.xml"], relations = archive["word/_rels/document.xml.rels"];
  if (!document || !relations) throw new Error("word_comment_archive_invalid");
  const relationships: Relationship[] = [];
  const relationshipIds = new Set<string>();
  const relationsXml = parseXml(relations, RELS, "Relationships", tag => {
    if (tag.uri !== RELS || tag.local !== "Relationship") return;
    const id = attribute(tag, "", "Id"), type = attribute(tag, "", "Type"), target = attribute(tag, "", "Target");
    if (!id || !type || !target || relationshipIds.has(id)) throw new Error("word_comment_relationship_invalid");
    relationshipIds.add(id);
    relationships.push({ type, target, external: attribute(tag, "", "TargetMode").toLowerCase() === "external" });
  });
  const part = (type: string, required: boolean) => {
    const rows = relationships.filter(row => row.type === type);
    if (!rows.length && !required) return undefined;
    if (rows.length !== 1 || !rows[0] || rows[0].external) throw new Error("word_comment_relationship_invalid");
    const target = rows[0].target;
    if (target.includes("\\") || target.includes("?") || target.includes("#")) throw new Error("word_comment_relationship_invalid");
    const resolved = target.startsWith("/") ? target.slice(1) : path.normalize(path.join("word", target));
    if (!resolved.startsWith("word/") || !archive[resolved]) throw new Error("word_comment_relationship_invalid");
    return resolved;
  };
  const commentsPath = requiredPart(part(COMMENT_REL, true));
  const extensionPath = part(EXTENDED_REL, false);
  const idsPath = part(IDS_REL, false);
  const extensiblePath = part(EXTENSIBLE_REL, false);
  if (Boolean(idsPath) !== Boolean(extensiblePath)) throw new Error("word_comment_relationship_invalid");

  const comments: Comment[] = [];
  let comment: Comment | undefined, paragraph: Comment["paragraphs"][number] | undefined, textDepth = 0;
  const commentsXml = parseXml(requiredPart(archive[commentsPath]), WORD, "comments", tag => {
    if (tag.uri !== WORD) return;
    if (tag.local === "comment") {
      if (comment) throw new Error("word_comment_xml_invalid");
      comment = { id: attribute(tag, WORD, "id"), author: attribute(tag, WORD, "author"), initials: attribute(tag, WORD, "initials"),
        date: attribute(tag, WORD, "date"), paragraphs: [], unsupported: false };
      comments.push(comment);
    } else if (comment && tag.local === "p") {
      paragraph = { id: attribute(tag, WORD14, "paraId").toUpperCase(), text: "" };
      comment.paragraphs.push(paragraph);
    } else if (comment && tag.local === "t") textDepth += 1;
    else if (comment && paragraph && tag.local === "tab") paragraph.text += "\t";
    else if (comment && paragraph && ["br", "cr"].includes(tag.local)) paragraph.text += "\n";
    else if (comment && ["drawing", "pict", "object", "altChunk", "subDoc", "sym", "ins", "del", "moveFrom", "moveTo", "commentRangeStart", "commentRangeEnd", "commentReference"].includes(tag.local)) comment.unsupported = true;
  }, tag => {
    if (tag.uri !== WORD) return;
    if (tag.local === "t") textDepth -= 1;
    if (tag.local === "p") paragraph = undefined;
    if (tag.local === "comment") comment = undefined;
  }, value => { if (paragraph && textDepth > 0) paragraph.text += value; });

  const ranges: Range[] = [], active: Range[] = [], references = new Map<string, number>(), referenceEnds = new Map<string, { position: number; paragraph: number }[]>(), documentIds = new Set<string>();
  const stack: string[] = [];
  const rangeEnds = new Map<string, number>();
  let currentParagraph = 0, paragraphCounter = 0, docTextDepth = 0, textPosition = 0;
  let paragraphId = "", paragraphTextPosition = 0;
  let currentRun: { id: string; valid: boolean; depth: number } | undefined;
  const appendDocumentText = (value: string) => {
    textPosition += value.length;
    for (const range of active) range.text += value;
  };
  const documentXml = parseXml(document, WORD, "document", tag => {
    const parent = stack.at(-1);
    stack.push(tag.uri === WORD ? tag.local : "");
    if (tag.uri !== WORD) return;
    const anyId = attribute(tag, WORD, "id");
    if (/^\d+$/.test(anyId)) documentIds.add(anyId);
    if (tag.local === "p") {
      currentParagraph = ++paragraphCounter;
      paragraphId = attribute(tag, WORD14, "paraId").toUpperCase();
      paragraphTextPosition = textPosition;
    }
    if (tag.local === "r") currentRun = { id: "", valid: parent === "p", depth: stack.length };
    if (tag.local === "commentRangeStart") {
      const id = attribute(tag, WORD, "id");
      const range: Range = { id, startParagraph: currentParagraph, endParagraph: 0, startInsertion: 0, endInsertion: 0,
        startTextPosition: textPosition, endTextPosition: 0, paragraphId, paragraphTextPosition,
        text: "", invalid: !currentParagraph || parent !== "p", overlaps: new Set() };
      for (const other of active) { other.overlaps.add(id); range.overlaps.add(other.id); }
      ranges.push(range); active.push(range); documentIds.add(id);
    } else if (tag.local === "commentRangeEnd") {
      const id = attribute(tag, WORD, "id"), index = active.findIndex(range => range.id === id);
      rangeEnds.set(id, (rangeEnds.get(id) ?? 0) + 1);
      documentIds.add(id);
      if (index >= 0) {
        const range = requiredPart(active[index]);
        range.endParagraph = currentParagraph;
        range.endTextPosition = textPosition;
        active.splice(index, 1);
      }
    } else if (tag.local === "commentReference") {
      const id = attribute(tag, WORD, "id");
      documentIds.add(id); references.set(id, (references.get(id) ?? 0) + 1);
      if (currentRun && parent === "r" && !currentRun.id) currentRun.id = id;
      else if (currentRun) currentRun.valid = false;
    } else if (tag.local === "t") docTextDepth += 1;
    else if (tag.local === "tab") appendDocumentText("\t");
    else if (["br", "cr"].includes(tag.local)) appendDocumentText("\n");
    else if (["drawing", "pict", "object", "altChunk", "subDoc", "sym", "ins", "del", "moveFrom", "moveTo", "fldChar", "instrText"].includes(tag.local)) for (const range of active) range.invalid = true;
    if (currentRun && ["t", "tab", "br", "cr", "drawing", "object"].includes(tag.local)) currentRun.valid = false;
  }, (tag, position) => {
    if (tag.uri === WORD) {
      if (tag.local === "t") docTextDepth -= 1;
      if (tag.local === "commentRangeStart") {
        const id = attribute(tag, WORD, "id"), range = [...active].reverse().find(row => row.id === id && !row.startInsertion);
        if (range) range.startInsertion = position;
      }
      if (tag.local === "commentRangeEnd") {
        const id = attribute(tag, WORD, "id"), range = [...ranges].reverse().find(row => row.id === id && row.endParagraph && !row.endInsertion);
        if (range) range.endInsertion = position;
      }
      if (tag.local === "r" && currentRun?.depth === stack.length) {
        if (currentRun.valid && currentRun.id) referenceEnds.set(currentRun.id, [...(referenceEnds.get(currentRun.id) ?? []), { position, paragraph: currentParagraph }]);
        currentRun = undefined;
      }
      if (tag.local === "p") currentParagraph = 0;
    }
    stack.pop();
  }, value => { if (docTextDepth > 0) appendDocumentText(value); });

  const extensions: Extension[] = [];
  const extensionXml = extensionPath ? parseXml(requiredPart(archive[extensionPath]), WORD15, "commentsEx", tag => {
    if (tag.uri === WORD15 && tag.local === "commentEx") extensions.push({ paraId: attribute(tag, WORD15, "paraId").toUpperCase(), parent: attribute(tag, WORD15, "paraIdParent").toUpperCase(), done: attribute(tag, WORD15, "done").toLowerCase() });
  }) : undefined;
  const ids: IdRecord[] = [];
  const idsXml = idsPath ? parseXml(requiredPart(archive[idsPath]), WORD16CID, "commentsIds", tag => {
    if (tag.uri === WORD16CID && tag.local === "commentId") ids.push({ paraId: attribute(tag, WORD16CID, "paraId").toUpperCase(), durableId: attribute(tag, WORD16CID, "durableId").toUpperCase() });
  }) : undefined;
  const durableIds: string[] = [];
  const extensibleXml = extensiblePath ? parseXml(requiredPart(archive[extensiblePath]), WORD16CEX, "commentsExtensible", tag => {
    if (tag.uri === WORD16CEX && tag.local === "commentExtensible") durableIds.push(attribute(tag, WORD16CEX, "durableId").toUpperCase());
  }) : undefined;
  const knownParts = new Set([commentsPath, extensionPath, idsPath, extensiblePath].filter(Boolean));
  const unknownPart = Object.keys(archive).some(name => /^word\/comments[^/]*\.xml$/i.test(name) && !knownParts.has(name));
  const definitions = new Set(comments.map(item => item.id));
  const orphaned = ranges.some(range => !definitions.has(range.id)) ||
    [...rangeEnds.keys(), ...references.keys()].some(id => !definitions.has(id));
  return { archive, commentsPath, extensionPath, idsPath, extensiblePath, commentsXml, documentXml, relationsXml, relationshipIds, extensionXml, idsXml, extensibleXml, comments, ranges, rangeEnds, references, referenceEnds, documentIds, extensions, ids, durableIds, unknownPart, orphaned };
}

type WordPackage = ReturnType<typeof readPackage>;
function inspect(pkg: WordPackage): WordCommentThreadInspection[] {
  return pkg.comments.map(comment => {
    const reasons: string[] = [];
    if (pkg.orphaned) reasons.push("comment_definition_missing");
    if (!/^(?:0|[1-9]\d{0,9})$/.test(comment.id) || Number(comment.id) > 2147483647 || pkg.comments.filter(row => row.id === comment.id).length !== 1) reasons.push("comment_id_ambiguous");
    if (comment.unsupported || comment.paragraphs.length !== 1) reasons.push("comment_paragraph_unsupported");
    const paragraph = comment.paragraphs[0], paraId = paragraph?.id ?? "";
    if (!/^[0-9A-F]{8}$/.test(paraId) || pkg.comments.flatMap(row => row.paragraphs).filter(row => row.id === paraId).length !== 1) reasons.push("comment_paragraph_identity_ambiguous");
    if (!pkg.extensionPath) reasons.push("comment_threads_missing");
    const extensions = pkg.extensions.filter(row => row.paraId === paraId), extension = extensions[0];
    if (pkg.extensionPath && (extensions.length !== 1 || !extension || !["", "0", "1", "false", "true", "off", "on"].includes(extension.done))) reasons.push("comment_thread_identity_ambiguous");
    if (extension?.parent) reasons.push("comment_is_reply");
    const ranges = pkg.ranges.filter(row => row.id === comment.id), range = ranges[0];
    const referenceEnds = pkg.referenceEnds.get(comment.id) ?? [], reference = referenceEnds[0];
    if (ranges.length !== 1 || pkg.rangeEnds.get(comment.id) !== 1 || !range?.endParagraph || !range.startInsertion || !range.endInsertion || !range.text ||
        pkg.references.get(comment.id) !== 1 || referenceEnds.length !== 1 || reference?.paragraph !== range.endParagraph ||
        reference.position <= range.endInsertion || range.endInsertion <= range.startInsertion) reasons.push("comment_range_ambiguous");
    if (range && range.startParagraph !== range.endParagraph) reasons.push("comment_range_crosses_paragraph");
    const unsupportedOverlap = range && [...range.overlaps].some(id => {
      const childComments = pkg.comments.filter(row => row.id === id), child = childComments[0], childParagraph = child?.paragraphs[0];
      const childExtensions = pkg.extensions.filter(row => row.paraId === childParagraph?.id), childRanges = pkg.ranges.filter(row => row.id === id), childRange = childRanges[0];
      return childComments.length !== 1 || child?.paragraphs.length !== 1 || childExtensions.length !== 1 || childExtensions[0]?.parent !== paraId ||
        childRanges.length !== 1 || !childRange || childRange.invalid || childRange.startParagraph !== range.startParagraph || childRange.endParagraph !== range.endParagraph ||
        childRange.startTextPosition !== range.startTextPosition || childRange.endTextPosition !== range.endTextPosition ||
        pkg.rangeEnds.get(id) !== 1 || pkg.references.get(id) !== 1 || pkg.referenceEnds.get(id)?.length !== 1;
    });
    if (range?.invalid || unsupportedOverlap) reasons.push("comment_range_contains_unsupported_content");
    if (pkg.idsPath) {
      const ids = pkg.ids.filter(row => row.paraId === paraId), id = ids[0];
      if (ids.length !== 1 || !id || !/^[0-9A-F]{8}$/.test(id.durableId) || pkg.ids.filter(row => row.durableId === id.durableId).length !== 1 || pkg.durableIds.filter(value => value === id.durableId).length !== 1) reasons.push("comment_identity_metadata_invalid");
    }
    if (pkg.unknownPart) reasons.push("comment_part_unsupported");
    return { parentCommentId: comment.id, quote: range?.text ?? "", commentText: comment.paragraphs.map(row => row.text).join("\n"), supported: reasons.length === 0, reasons };
  });
}

export function inspectWordCommentThreads(bytes: Uint8Array): WordCommentThreadInspection[] {
  return inspect(readPackage(bytes));
}

export function inspectWordCommentConversations(bytes: Uint8Array): WordCommentConversation[] {
  const pkg = readPackage(bytes);
  const rows = inspect(pkg);
  const repliesByParent = new Map<string, WordCommentMessage[]>();
  const messages = pkg.comments.map((comment, index): WordCommentMessage => {
    const row = requiredPart(rows[index]);
    const paragraphId = comment.paragraphs[0]?.id ?? "";
    const extension = pkg.extensions.find(value => value.paraId === paragraphId);
    const range = pkg.ranges.find(value => value.id === comment.id);
    const message: WordCommentMessage = {
      commentId: comment.id, paragraphId, durableId: pkg.ids.find(value => value.paraId === paragraphId)?.durableId ?? "",
      text: row.commentText, author: comment.author, ...(comment.initials ? { initials: comment.initials } : {}), date: comment.date,
      externalState: ["1", "true", "on"].includes(extension?.done ?? "") ? "resolved"
        : ["0", "false", "off"].includes(extension?.done ?? "") ? "open" : "unknown",
      supported: !range?.invalid && row.reasons.every(reason => reason === "comment_is_reply" || reason === "comment_range_contains_unsupported_content"),
    };
    if (extension?.parent) {
      const siblings = repliesByParent.get(extension.parent) ?? [];
      siblings.push(message);
      repliesByParent.set(extension.parent, siblings);
    }
    return message;
  });
  return rows.flatMap((row, index) => {
    if (row.reasons.includes("comment_is_reply")) return [];
    const root = { ...requiredPart(messages[index]), supported: row.supported };
    const range = pkg.ranges.find(value => value.id === root.commentId);
    const anchor = range && range.startParagraph === range.endParagraph
      ? { paragraphId: range.paragraphId, paragraph: range.startParagraph,
          start: range.startTextPosition - range.paragraphTextPosition, end: range.endTextPosition - range.paragraphTextPosition }
      : undefined;
    return [{ ...row, root, replies: repliesByParent.get(root.paragraphId) ?? [], ...(anchor ? { anchor } : {}) }];
  });
}

export function validXmlText(text: string) {
  for (const character of text) {
    const point = requiredPart(character.codePointAt(0));
    if (point !== 9 && point !== 10 && point !== 13 && (point < 32 || point >= 0xD800 && point <= 0xDFFF || point === 0xFFFE || point === 0xFFFF)) return false;
  }
  return true;
}
function escapeXml(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}
function appendXml(part: { xml: string; root: string }, content: string) {
  const escaped = part.root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const closing = new RegExp(`</${escaped}\\s*>\\s*$`), match = closing.exec(part.xml);
  if (match) return strToU8(`${part.xml.slice(0, match.index)}${content}${part.xml.slice(match.index)}`);
  if (/<[^<>]+\/\s*>\s*$/.test(part.xml)) return strToU8(part.xml.replace(/\/\s*>\s*$/, () => `>${content}</${part.root}>`));
  throw new Error("word_comment_xml_invalid");
}
function uniqueHex(used: Set<string>) {
  let value: string;
  do {
    const bytes = randomBytes(4);
    bytes[0] = bytes.readUInt8(0) & 0x7f;
    value = bytes.toString("hex").toUpperCase();
  } while (value === "00000000" || used.has(value));
  used.add(value);
  return value;
}
function commentTextXml(text: string) {
  return text.split(/(\r\n|\r|\n|\t)/).map(part => part === "\t" ? "<w:tab/>" : /^[\r\n]+$/.test(part) ? "<w:br/>" : part ? `<w:t xml:space="preserve">${escapeXml(part)}</w:t>` : "").join("");
}

function checkReplies(replies: unknown): asserts replies is readonly WordCommentReply[] {
  if (!Array.isArray(replies) || !replies.length || replies.length > 20_000) throw new Error("word_comment_reply_invalid");
  for (const raw of replies as unknown[]) {
    if (!raw || typeof raw !== "object") throw new Error("word_comment_reply_invalid");
    const item = raw as Record<string, unknown>;
    for (const key of ["parentCommentId", "quote", "commentText", "replyText", "author"])
      if (typeof item[key] !== "string") throw new Error("word_comment_reply_invalid");
  }
}

export function addWordCommentReplies(bytes: Uint8Array, replies: readonly WordCommentReply[]): Uint8Array {
  checkReplies(replies);
  const pkg = readPackage(bytes), inspected = inspect(pkg), selectedIds = new Set<string>();
  const paragraphIds = new Set(pkg.comments.flatMap(comment => comment.paragraphs.map(paragraph => paragraph.id)).concat(pkg.extensions.flatMap(row => [row.paraId, row.parent]), pkg.ids.map(row => row.paraId)));
  const durableIds = new Set(pkg.ids.map(row => row.durableId).concat(pkg.durableIds));
  const commentIds = new Set(pkg.comments.map(comment => comment.id).concat([...pkg.documentIds]));
  let nextId = 0;
  let commentXml = "", extensionXml = "", idsXml = "", extensibleXml = "";
  const documentInsertions: { position: number; content: string }[] = [];
  for (const reply of replies) {
    const author = reply.author.trim();
    if (!author || author.length > 128 || !validXmlText(author) || !reply.replyText.trim() || Buffer.byteLength(reply.replyText, "utf8") > 2 * 1024 * 1024 || !validXmlText(reply.replyText)) throw new Error("word_comment_reply_invalid");
    const matches = inspected.filter(row => row.parentCommentId === reply.parentCommentId);
    const match = matches[0];
    if (selectedIds.has(reply.parentCommentId) || matches.length !== 1 || !match?.supported || match.quote !== reply.quote || match.commentText !== reply.commentText) throw new Error("word_comment_target_changed");
    selectedIds.add(reply.parentCommentId);
    while (commentIds.has(String(nextId))) nextId += 1;
    if (nextId > 2147483647) throw new Error("word_comment_id_limit");
    const newId = String(nextId++), parent = requiredPart(pkg.comments.find(row => row.id === reply.parentCommentId));
    const parentParaId = requiredPart(parent.paragraphs[0]).id, paraId = uniqueHex(paragraphIds), durableId = uniqueHex(durableIds);
    const date = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const range = requiredPart(pkg.ranges.find(row => row.id === reply.parentCommentId));
    const existingReplies = [...range.overlaps].map(id => requiredPart(pkg.ranges.find(row => row.id === id)));
    const startPosition = Math.max(range.startInsertion, ...existingReplies.map(row => row.startInsertion));
    const endPosition = Math.max(...[range, ...existingReplies].map(row => requiredPart(pkg.referenceEnds.get(row.id)?.[0]).position));
    documentInsertions.push({ position: startPosition, content: `<w:commentRangeStart xmlns:w="${WORD}" w:id="${newId}"/>` });
    documentInsertions.push({ position: endPosition, content: `<w:commentRangeEnd xmlns:w="${WORD}" w:id="${newId}"/><w:r xmlns:w="${WORD}"><w:commentReference w:id="${newId}"/></w:r>` });
    commentXml += `<w:comment xmlns:w="${WORD}" xmlns:w14="${WORD14}" w:id="${newId}" w:author="${escapeXml(author)}" w:date="${date}"><w:p w14:paraId="${paraId}"><w:r><w:annotationRef/></w:r><w:r>${commentTextXml(reply.replyText)}</w:r></w:p></w:comment>`;
    extensionXml += `<w15:commentEx xmlns:w15="${WORD15}" w15:paraId="${paraId}" w15:paraIdParent="${parentParaId}" w15:done="0"/>`;
    idsXml += `<w16cid:commentId xmlns:w16cid="${WORD16CID}" w16cid:paraId="${paraId}" w16cid:durableId="${durableId}"/>`;
    extensibleXml += `<w16cex:commentExtensible xmlns:w16cex="${WORD16CEX}" w16cex:durableId="${durableId}" w16cex:dateUtc="${date}"/>`;
  }
  if (!pkg.extensionPath || !pkg.extensionXml) throw new Error("word_comment_threads_missing");
  let documentXml = pkg.documentXml.xml;
  for (const insertion of documentInsertions.sort((a, b) => b.position - a.position)) documentXml = `${documentXml.slice(0, insertion.position)}${insertion.content}${documentXml.slice(insertion.position)}`;
  pkg.archive["word/document.xml"] = strToU8(documentXml);
  pkg.archive[pkg.commentsPath] = appendXml(pkg.commentsXml, commentXml);
  pkg.archive[pkg.extensionPath] = appendXml(pkg.extensionXml, extensionXml);
  if (pkg.idsPath && pkg.idsXml && pkg.extensiblePath && pkg.extensibleXml) {
    pkg.archive[pkg.idsPath] = appendXml(pkg.idsXml, idsXml);
    pkg.archive[pkg.extensiblePath] = appendXml(pkg.extensibleXml, extensibleXml);
  }
  return zipSync(pkg.archive);
}

export interface WordCommentTransfer {
  readonly bookmark: string;
  readonly textDigest: string;
  readonly start: number;
  readonly end: number;
  readonly quote: string;
  readonly messages: readonly WordCommentMessage[];
}

interface TextRunPosition { open: number; textOpen: number; textClose: number; close: number; text: string; supported: boolean; link: boolean }
interface ParagraphBookmark { id: string; name: string; runs: TextRunPosition[]; supported: boolean }

function findBookmarkRuns(document: Uint8Array, names: ReadonlySet<string>) {
  const xml = decoder.decode(document), stack: string[] = [], found = new Map<string, ParagraphBookmark[]>();
  let bookmark: ParagraphBookmark | undefined, run: TextRunPosition | undefined;
  parseXml(document, WORD, "document", (tag, position) => {
    const parent = stack.at(-1);
    stack.push(tag.uri === WORD ? tag.local : "");
    if (!bookmark && parent === "p" && tag.uri === WORD && tag.local === "bookmarkStart") {
      const name = attribute(tag, WORD, "name");
      if (names.has(name)) bookmark = { id: attribute(tag, WORD, "id"), name, runs: [], supported: true };
    } else if (bookmark && parent === "p" && tag.uri === WORD && tag.local === "bookmarkEnd" && attribute(tag, WORD, "id") === bookmark.id) {
      const matches = found.get(bookmark.name) ?? [];
      matches.push(bookmark);
      found.set(bookmark.name, matches);
      bookmark = undefined;
    } else if (bookmark && parent === "p") {
      const link = tag.local === "hyperlink" && /^sestina_n_[a-f0-9]{30}$/u.test(attribute(tag, WORD, "anchor")) &&
        !Object.values(tag.attributes).some(item => item.local === "id");
      if (tag.uri === WORD && (tag.local === "r" || link)) {
        run = { open: xml.lastIndexOf("<", position - 1), textOpen: 0, textClose: 0, close: 0, text: "", supported: true, link };
      } else bookmark.supported = false;
    } else if (run?.link && parent === "hyperlink" && (tag.uri !== WORD || tag.local !== "r")) {
      run.supported = false;
    } else if (run && parent === "r") {
      if (tag.uri === WORD && tag.local === "t" && !run.textOpen) run.textOpen = position;
      else if (!(tag.uri === WORD && tag.local === "rPr")) run.supported = false;
    }
  }, (tag, position) => {
    const current = stack.pop();
    if (run && stack.at(-1) === "r" && current === "t") run.textClose = xml.lastIndexOf("</", position - 1);
    if (run && stack.at(-1) === "p" && current === (run.link ? "hyperlink" : "r")) {
      run.close = position;
      if (run.textOpen && run.textClose >= run.textOpen && run.supported) bookmark?.runs.push(run);
      else if (bookmark) bookmark.supported = false;
      run = undefined;
    }
    if (tag.uri === WORD && tag.local === "p") bookmark = undefined;
  }, text => { if (run && stack.at(-1) === "t") run.text += text; });
  return found;
}

/** Add only anchored text messages to a freshly generated ordinary DOCX. */
export function transferWordCommentThreads(ordinaryDocx: Uint8Array, transfers: readonly WordCommentTransfer[]): Uint8Array {
  const pkg = readPackage(ordinaryDocx);
  if (!transfers.length || pkg.comments.length || pkg.ranges.length || pkg.references.size || pkg.extensionPath || pkg.idsPath || pkg.unknownPart)
    throw new Error("word_comment_target_changed");
  const archive = pkg.archive, documentPath = "word/document.xml", typesPath = "[Content_Types].xml";
  const bookmarks = findBookmarkRuns(requiredPart(archive[documentPath]), new Set(transfers.map(thread => thread.bookmark)));
  const byBookmark = new Map<string, WordCommentTransfer[]>();
  for (const thread of transfers) {
    const group = byBookmark.get(thread.bookmark) ?? [];
    group.push(thread);
    byBookmark.set(thread.bookmark, group);
  }
  const documentEdits: { start: number; end: number; content: string }[] = [];
  const commentXml: string[] = [], extensionXml: string[] = [], idsXml: string[] = [], extensibleXml: string[] = [];
  const paragraphIds = new Set<string>(), durableIds = new Set<string>();
  let nextId = 0;
  for (const [name, group] of byBookmark) {
    const matches = bookmarks.get(name), bookmark = matches?.[0];
    if (matches?.length !== 1 || !bookmark?.supported || !bookmark.runs.length) throw new Error("word_comment_target_changed");
    const paragraphText = bookmark.runs.map(run => run.text).join("");
    const digest = createHash("sha256").update(paragraphText).digest("hex");
    const marks: { offset: number; xml: string }[] = [];
    for (const thread of group.sort((left, right) => left.start - right.start)) {
      const messages = thread.messages, root = messages[0], lastMark = marks.at(-1);
      if (!root || thread.start < (lastMark?.offset ?? 0) || thread.end <= thread.start || thread.end > paragraphText.length ||
          !Number.isSafeInteger(thread.start) || !Number.isSafeInteger(thread.end) || thread.textDigest !== digest ||
          paragraphText.slice(thread.start, thread.end) !== thread.quote || !thread.quote.isWellFormed())
        throw new Error("word_comment_target_changed");
      let starts = "", ends = "";
      for (const message of messages) {
        if (!message.supported || !/^[A-F0-9]{8}$/.test(message.paragraphId) || !/^[A-F0-9]{8}$/.test(message.durableId) ||
            paragraphIds.has(message.paragraphId) || durableIds.has(message.durableId) ||
            ![message.text, message.author, message.initials ?? "", message.date].every(validXmlText))
          throw new Error("word_comment_thread_identity_invalid");
        paragraphIds.add(message.paragraphId);
        durableIds.add(message.durableId);
        while (pkg.documentIds.has(String(nextId))) nextId += 1;
        const id = String(nextId++);
        const parent = message === root ? "" : ` w15:paraIdParent="${root.paragraphId}"`;
        const done = message.externalState === "unknown" ? "" : ` w15:done="${message.externalState === "resolved" ? "1" : "0"}"`;
        const date = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(message.date) ? message.date : "";
        const initial = message.initials ? ` w:initials="${escapeXml(message.initials)}"` : "";
        commentXml.push(`<w:comment w:id="${id}" w:author="${escapeXml(message.author)}"${initial}${date ? ` w:date="${date}"` : ""}><w:p w14:paraId="${message.paragraphId}"><w:r><w:annotationRef/></w:r><w:r>${commentTextXml(message.text)}</w:r></w:p></w:comment>`);
        extensionXml.push(`<w15:commentEx w15:paraId="${message.paragraphId}"${parent}${done}/>`);
        idsXml.push(`<w16cid:commentId w16cid:paraId="${message.paragraphId}" w16cid:durableId="${message.durableId}"/>`);
        extensibleXml.push(`<w16cex:commentExtensible w16cex:durableId="${message.durableId}"${date ? ` w16cex:dateUtc="${date}"` : ""}/>`);
        starts += `<w:commentRangeStart xmlns:w="${WORD}" w:id="${id}"/>`;
        ends += `<w:commentRangeEnd xmlns:w="${WORD}" w:id="${id}"/><w:r xmlns:w="${WORD}"><w:commentReference w:id="${id}"/></w:r>`;
      }
      marks.push({ offset: thread.start, xml: starts }, { offset: thread.end, xml: ends });
    }
    let offset = 0, nextMark = 0;
    const xml = pkg.documentXml.xml;
    for (const [index, run] of bookmark.runs.entries()) {
      const end = offset + run.text.length, lastRun = index === bookmark.runs.length - 1;
      if (run.link && group.some(thread => thread.start < end && offset < thread.end))
        throw new Error("word_comment_target_changed");
      const original = xml.slice(run.open, run.close);
      const fragment = (start: number, finish: number) => {
        if (start === finish) return "";
        if (start === offset && finish === end) return original;
        const text = run.text.slice(start - offset, finish - offset);
        let head = xml.slice(run.open, run.textOpen);
        if (/^\s|\s$/u.test(text) && !/\bxml:space\s*=/.test(head.slice(head.lastIndexOf("<"))))
          head = head.slice(0, -1) + ' xml:space="preserve">';
        return head + escapeXml(text) + xml.slice(run.textClose, run.close);
      };
      let content = "", cursor = offset;
      while (nextMark < marks.length) {
        const mark = requiredPart(marks[nextMark]);
        if (mark.offset > end || mark.offset === end && !lastRun) break;
        content += fragment(cursor, mark.offset) + mark.xml;
        cursor = mark.offset;
        nextMark += 1;
      }
      content += fragment(cursor, end);
      if (content !== original) documentEdits.push({ start: run.open, end: run.close, content });
      offset = end;
    }
    if (nextMark !== marks.length) throw new Error("word_comment_target_changed");
  }

  let documentXml = pkg.documentXml.xml;
  for (const edit of documentEdits.sort((left, right) => right.start - left.start))
    documentXml = documentXml.slice(0, edit.start) + edit.content + documentXml.slice(edit.end);
  archive[documentPath] = strToU8(documentXml);
  archive[pkg.commentsPath] = strToU8(`<w:comments xmlns:w="${WORD}" xmlns:w14="${WORD14}">${commentXml.join("")}</w:comments>`);
  const newParts = [
    { name: "commentsExtended", rel: EXTENDED_REL, root: "w15:commentsEx", namespace: `xmlns:w15="${WORD15}"`, rows: extensionXml },
    { name: "commentsIds", rel: IDS_REL, root: "w16cid:commentsIds", namespace: `xmlns:w16cid="${WORD16CID}"`, rows: idsXml },
    { name: "commentsExtensible", rel: EXTENSIBLE_REL, root: "w16cex:commentsExtensible", namespace: `xmlns:w16cex="${WORD16CEX}"`, rows: extensibleXml },
  ];
  const typesBytes = archive[typesPath];
  if (!typesBytes) throw new Error("word_comment_archive_invalid");
  const existingTypes = new Set<string>();
  const types = parseXml(typesBytes, CONTENT_TYPES, "Types", tag => {
    if (tag.uri === CONTENT_TYPES && tag.local === "Override") existingTypes.add(attribute(tag, "", "PartName"));
  });
  const overrides: string[] = [], relationships: string[] = [];
  for (const [index, part] of newParts.entries()) {
    const name = `${part.name}.xml`, partPath = `word/${name}`, relationId = `rIdSestinaWordThread${index}`;
    if (archive[partPath] || existingTypes.has(`/${partPath}`) || pkg.relationshipIds.has(relationId)) throw new Error("word_comment_relationship_invalid");
    archive[partPath] = strToU8(`<${part.root} ${part.namespace}>${part.rows.join("")}</${part.root}>`);
    relationships.push(`<Relationship xmlns="${RELS}" Id="${relationId}" Type="${part.rel}" Target="${name}"/>`);
    overrides.push(`<Override xmlns="${CONTENT_TYPES}" PartName="/${partPath}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${part.name}+xml"/>`);
  }
  archive["word/_rels/document.xml.rels"] = appendXml(pkg.relationsXml, relationships.join(""));
  archive[typesPath] = appendXml(types, overrides.join(""));
  return zipSync(archive);
}
