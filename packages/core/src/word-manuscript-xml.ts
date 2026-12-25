import { unzipSync, zipSync } from "fflate";
import { agentFail } from "@sestina/research";
import { parseXml } from "./word-comment-threads.js";
import { parseExternalManuscriptSnapshot } from "./manuscript-external-format.js";
import { createManuscriptDocxReflowManifest, type ManuscriptExportProjection } from "./manuscript-document-export.js";

const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const custom = "http://schemas.openxmlformats.org/officeDocument/2006/custom-properties";
export const trackedProperty = "SestinaTrackedEdition";
export const wordDocumentPath = "word/document.xml";
export const wordPropertiesPath = "docProps/custom.xml";
export const escapeWord = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

export interface WordSpan { start: number; end: number }
export interface WordXmlPatch extends WordSpan { content: string }
export interface WordRun extends WordSpan {
  open: number; close: number; textOpen: number; textClose: number; link: boolean;
}
export interface WordRevision extends WordSpan {
  kind: "ins" | "del";
  author: string;
  date: string;
  id: string;
  text: string;
  paragraphMark: boolean;
  open: number; openEnd: number; closeStart: number; close: number;
}
export interface WordLink extends WordSpan { target: string }
export interface WordParagraph {
  open: number;
  close: number;
  ordinal: number;
  text: string;
  body: boolean;
  unsafe: boolean;
  names: string[];
  runs: WordRun[];
  revisions: WordRevision[];
  links: WordLink[];
  comments: string[];
}

export function patchWordXml(xml: string, edits: readonly WordXmlPatch[]) {
  const output = [];
  let cursor = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (edit.start < cursor || edit.start > edit.end || edit.end > xml.length) agentFail("relation_mismatch");
    output.push(xml.slice(cursor, edit.start), edit.content);
    cursor = edit.end;
  }
  output.push(xml.slice(cursor));
  return output.join("");
}

export function packWordArchive(parts: Record<string, Uint8Array>) {
  return zipSync(parts, { level: 6, mtime: new Date(2000, 0, 1) });
}

function checkProperties(bytes: Uint8Array, target: ManuscriptExportProjection) {
  const properties = new Map<string, string>();
  let key = "", reading = false;
  const { xml } = parseXml(bytes, custom, "Properties", tag => {
    if (tag.uri === custom && tag.local === "property") {
      key = tag.attributes.name?.value ?? "";
      if (key !== "SestinaReflowManifest" && key !== trackedProperty) key = "";
      if (key && properties.has(key)) agentFail("relation_mismatch");
      if (key) properties.set(key, "");
    }
    if (tag.local === "lpwstr" && tag.uri === "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes") reading = true;
  }, tag => {
    if (tag.local === "property") key = "";
    if (tag.local === "lpwstr") reading = false;
  }, value => { if (key && reading) properties.set(key, (properties.get(key) ?? "") + value); });
  const raw = properties.get("SestinaReflowManifest");
  if (!raw) agentFail("relation_mismatch");
  const stored = JSON.parse(raw) as { generatorVersion?: unknown } | null;
  const version = stored?.generatorVersion;
  const manifest = createManuscriptDocxReflowManifest(target, version === "1.0.0" || version === "1.0.1" ? version : undefined);
  if (JSON.stringify(stored) !== JSON.stringify(manifest)) agentFail("relation_mismatch");
  return { xml, manifest, edition: properties.get(trackedProperty) };
}

function fileAuthors(bytes?: Uint8Array) {
  const authors: string[] = [];
  if (!bytes?.length) return authors;
  const core = "http://schemas.openxmlformats.org/package/2006/metadata/core-properties";
  const dc = "http://purl.org/dc/elements/1.1/";
  let value = "", collecting = false;
  parseXml(bytes, core, "coreProperties", tag => {
    collecting = tag.uri === core && tag.local === "lastModifiedBy" || tag.uri === dc && tag.local === "creator";
    value = "";
  }, () => {
    if (collecting && value.trim() && value.length <= 256 && authors.length < 2) authors.push(value.trim());
    collecting = false;
  }, text => { if (collecting) value += text; });
  return authors;
}

/** A Word save may move a bookmark immediately outside a paragraph or change
 * numeric ids. Bind the unique name and paragraph, never a text search hit. */
function scanWordBody(bytes: Uint8Array) {
  const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const paragraphs: WordParagraph[] = [], stack: string[] = [], active = new Map<string, string>();
  const anchors = new Map<string, WordParagraph>(), seen = new Set<string>(), ambiguous = new Set<string>();
  const revisions: WordRevision[] = [];
  let paragraph: WordParagraph | undefined, run: WordRun | undefined, revision: WordRevision | undefined;
  let link: WordLink | undefined, code: string | undefined, markDepth = 0, current = 0;
  let maxId = 0, nested = 0;
  const attach = (row: WordParagraph, name: string) => {
    if (anchors.has(name)) ambiguous.add(name);
    anchors.set(name, row);
    row.names.push(name);
  };
  const addText = (value: string) => {
    if (!paragraph || nested) return;
    if (revision) revision.text += value;
    if (revision?.kind !== "del") paragraph.text += value;
  };
  parseXml(bytes, word, "document", (tag, position) => {
    const parent = stack.at(-1);
    const type = tag.uri === word ? tag.local : "";
    stack.push(type);
    if (stack.length > 256) agentFail("invalid_record");
    if (!type) return;
    const attr = (name: string) => Object.values(tag.attributes).find(item => item.uri === word && item.local === name)?.value ?? "";
    const id = attr("id"), open = xml.lastIndexOf("<", position - 1);
    if (/^\d{1,10}$/u.test(id)) maxId = Math.max(maxId, Number(id));
    if (type === "p") {
      if (paragraph) { paragraph.unsafe = true; nested++; return; }
      paragraph = { open, close: 0, body: parent === "body", ordinal: ++current, unsafe: false,
        names: [], runs: [], revisions: [], links: [], comments: [], text: "" };
      paragraphs.push(paragraph);
      for (const name of active.values()) attach(paragraph, name);
    }
    if (nested) return;
    if (type === "bookmarkStart") {
      const name = attr("name");
      if (!name.startsWith("sestina_n_")) return;
      if (seen.has(name) || active.has(id) || !id || (parent !== "p" && parent !== "body")) ambiguous.add(name);
      if (active.size >= 256) agentFail("invalid_record");
      seen.add(name); active.set(id, name);
      if (paragraph) attach(paragraph, name);
    }
    if (type === "bookmarkEnd") active.delete(id);
    if (!paragraph) return;
    const start = paragraph.text.length;
    if (type === "commentRangeStart") paragraph.comments.push(id);
    if (type === "r") run = { open, close: 0, start, end: start, textOpen: 0, textClose: 0, link: !!link };
    if (type === "t" && run) {
      if (run.textOpen) run.textOpen = -1;
      else run.textOpen = position;
    }
    if (type === "ins" || type === "del") {
      if (revision) { paragraph.unsafe = true; return; }
      const paragraphMark = parent === "rPr" && stack.at(-3) === "pPr";
      if (!paragraphMark && parent !== "p" && parent !== "hyperlink") paragraph.unsafe = true;
      revision = { start, end: start, kind: type, author: attr("author"), date: attr("date"), id, text: "", paragraphMark,
        open, openEnd: position, closeStart: 0, close: 0 };
      markDepth = stack.length;
      paragraph.revisions.push(revision); revisions.push(revision);
    } else if (type === "hyperlink") {
      if (link) paragraph.unsafe = true;
      link = { target: attr("anchor"), start, end: start };
      if (!link.target || Object.values(tag.attributes).some(row => row.local === "id")) paragraph.unsafe = true;
    } else if (type === "fldChar") {
      const marker = attr("fldCharType");
      if (marker === "begin" && code === undefined && !link) code = "";
      else if (marker === "separate" && code !== undefined) {
        const result = /^\s*HYPERLINK\s+\\l\s+"?(sestina_n_[a-f0-9]{30}(?:[a-f0-9]{2})?)"?\s*$/iu.exec(code);
        if (result?.[1]) link = { target: result[1], start, end: start };
        else paragraph.unsafe = true;
        code = undefined;
      } else if (marker === "end" && link) {
        link.end = start; paragraph.links.push(link); link = undefined;
      } else paragraph.unsafe = true;
    } else if (type === "tab") addText("\t");
    else if (type === "br" || type === "cr") addText("\n");
    else if (["moveFrom", "moveTo", "object", "drawing", "pict", "fldSimple", "altChunk", "sdt", "sym", "subDoc"].includes(type))
      paragraph.unsafe = true;
  }, (tag, position) => {
    const type = stack.pop();
    if (nested) { if (type === "p") nested--; return; }
    if (!paragraph || tag.uri !== word) return;
    const end = paragraph.text.length;
    if (type === "t" && run) run.textClose = xml.lastIndexOf("</", position - 1);
    if (type === "r" && run) {
      run.close = position; run.end = end;
      if (run.end > run.start) paragraph.runs.push(run);
      run = undefined;
    }
    if ((type === "del" || type === "ins") && revision && markDepth === stack.length + 1) {
      revision.end = end;
      revision.close = position;
      revision.closeStart = position === revision.openEnd ? position : xml.lastIndexOf("</", position - 1);
      revision = undefined;
    }
    if (type === "hyperlink" && link) {
      link.end = end; paragraph.links.push(link); link = undefined;
    }
    if (type === "p") {
      if (link || code !== undefined || run || revision || paragraph.names.length !== 1) paragraph.unsafe = true;
      paragraph.close = position;
      paragraph = undefined; link = undefined; code = undefined; run = undefined; revision = undefined;
    }
  }, value => {
    if (stack.at(-1) === "instrText" && code !== undefined) code += value;
    if (stack.at(-1) === "t" || stack.at(-1) === "delText") addText(value);
  });
  for (const name of active.values()) ambiguous.add(name);
  return { xml, paragraphs, anchors, ambiguous, revisions, maxId };
}

/** First run the bounded archive/CRC, relationships, XML and manifest checks
 * of the existing external manuscript reader. Never unzip an unbounded return. */
export function readWordBody(bytes: Uint8Array, target: ManuscriptExportProjection) {
  const snapshot = parseExternalManuscriptSnapshot({ format: "docx", bytes, projection: target });
  const parts = unzipSync(bytes);
  const { manifest, ...properties } = checkProperties(parts[wordPropertiesPath] ?? agentFail("relation_mismatch"), target);
  const body = scanWordBody(parts[wordDocumentPath] ?? agentFail("relation_mismatch"));
  if (snapshot.unsupported.some(issue => ["embedded_content", "handoff_baseline_mismatch"].includes(issue.code))) agentFail("relation_mismatch");
  return { ...body, snapshot, parts, properties, manifest, authors: fileAuthors(parts["docProps/core.xml"]) };
}

export type WordBody = ReturnType<typeof readWordBody>;

/** Build a transient final-text view only for verifying anchors and comments.
 * Preserve the actual received archive and process revisions from the original. */
export function wordFinalView(body: WordBody) {
  const edits: WordXmlPatch[] = [];
  for (const revision of body.revisions) {
    if (revision.kind === "del" || revision.paragraphMark) edits.push({ start: revision.open, end: revision.close, content: "" });
    else edits.push({ start: revision.open, end: revision.openEnd, content: "" },
      { start: revision.closeStart, end: revision.close, content: "" });
  }
  return packWordArchive({ ...body.parts, [wordDocumentPath]: Buffer.from(patchWordXml(body.xml, edits)) });
}
