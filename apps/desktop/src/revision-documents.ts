import { createRevisionDocx, revisionResponseParagraphs, type RevisionResponseDocument } from "@sestina/core";
import type { ManuscriptFileFormat } from "./manuscript-documents.js";

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");

export function revisionPrintHtml(document: RevisionResponseDocument) {
  const body = revisionResponseParagraphs(document).map(({ role, text }, index) => {
    const tag = role === "title" ? "h1" : role === "group" ? "h2" : role === "item" ? "h3" : "p";
    const style = index === 1 && document.manuscriptTitle?.trim() ? "subtitle" : role;
    return '<' + tag + ' class="' + style + '">' + escape(text) + '</' + tag + '>';
  }).join("\n");
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>' + escape(document.options.title) + '</title><style>' +
    '@page{size:A4 portrait;margin:22mm 24mm}body{margin:0;font:11pt/1.46 var(--manuscript-latin,"Times New Roman"),var(--manuscript-cjk,"SimSun"),serif;color:#000;background:white;overflow-wrap:anywhere}' +
    'h1,h2,h3,.label{break-after:avoid;page-break-after:avoid;line-height:1.32;font-weight:bold}h1{text-align:center;font-size:19pt;margin:0 0 3mm}' +
    '.subtitle{break-after:avoid;page-break-after:avoid;text-align:center;margin:0 0 5mm}' +
    'h2{font-size:15pt;margin:6mm 0 2mm}h3{font-size:13pt;margin:5mm 0 2mm}p{margin:0 0 2mm;white-space:pre-wrap;widows:2;orphans:2}' +
    '.label{margin:2.3mm 0 1mm}.quote{margin-left:6.35mm;margin-right:3.5mm}</style></head><body>' + body + '</body></html>';
}

export async function createRevisionDocuments(document: RevisionResponseDocument | undefined,
  printPdf: (html: string) => Promise<Uint8Array>) {
  const results: { format: ManuscriptFileFormat; bytes: Uint8Array }[] = [];
  if (document?.options.docx) results.push({ format: "docx", bytes: await createRevisionDocx(document) });
  if (document?.options.pdf) results.push({ format: "pdf", bytes: await printPdf(revisionPrintHtml(document)) });
  return results;
}
