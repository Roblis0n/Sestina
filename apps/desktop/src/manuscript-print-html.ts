import { manuscriptPrintContent, type ManuscriptExportInlineNode, type ManuscriptExportMarkdownNode, type ManuscriptExportProjection, type ManuscriptPrintContentNode } from "@sestina/core";

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const objectId = (kind: "table" | "figure", blockId: string) => `sestina-${kind}-${blockId}`;
function inline(nodes: readonly ManuscriptExportInlineNode[], links: ReadonlyMap<string, string>): string {
  return nodes.map(node => {
    switch (node.type) {
      case "text": return escape(node.text);
      case "code": return `<code>${escape(node.text)}</code>`;
      case "unsupported": return escape(node.raw);
      case "citation_marker": return escape(node.label);
      case "break": return "<br>";
      case "strong": return `<strong>${inline(node.children, links)}</strong>`;
      case "emphasis": return `<em>${inline(node.children, links)}</em>`;
      case "link": {
        const target = links.get(node.href), label = escape(node.displayText);
        return target ? `<a href="#${escape(target)}" class="object-reference">${label}</a>` : label;
      }
    }
  }).join("");
}
function markdown(
  nodes: readonly ManuscriptExportMarkdownNode[], links: ReadonlyMap<string, string>,
  table?: { readonly index: number; readonly id: string; readonly caption?: string },
): string {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "paragraph": return `<p>${inline(node.children, links)}</p>`;
      case "heading": { const level = Math.max(2, Math.min(6, node.level + 1)); return `<h${level}>${inline(node.children, links)}</h${level}>`; }
      case "code_block": return `<pre><code>${escape(node.text)}</code></pre>`;
      case "unsupported": return `<pre class="unsupported">${escape(node.raw)}</pre>`;
      case "blockquote": return `<blockquote>${markdown(node.nodes, links)}</blockquote>`;
      case "list": {
        const tag = node.ordered ? "ol" : "ul";
        return `<${tag}${node.ordered ? ` start="${node.start}"` : ""}>${node.items.map(item => `<li>${markdown(item.nodes, links)}</li>`).join("")}</${tag}>`;
      }
      case "table": {
        const target = table?.index === index ? table : undefined;
        const id = target ? ` id="${escape(target.id)}"` : "";
        const caption = target?.caption ? `<caption${id}>${escape(target.caption)}</caption>` : "";
        const header = node.header.map(cell => `<th>${inline(cell, links)}</th>`).join("");
        const rows = node.rows.map(row => `<tr>${row.map(cell => `<td>${inline(cell, links)}</td>`).join("")}</tr>`).join("");
        return `<table${caption ? "" : id}>${caption}<thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table>`;
      }
    }
  }).join("\n");
}

/** Styles and markup are application-owned; every authored string is escaped. */
export function renderManuscriptPrintContent(content: readonly ManuscriptPrintContentNode[], language: string): string {
  const body = content.map(node => {
    switch (node.type) {
      case "document_title": return `<h1>${escape(node.text)}</h1>`;
      case "section_heading": return `<h2 data-section-id="${escape(node.sectionId)}">${escape(node.text)}</h2>`;
      case "bibliography_heading": return `<h3>${escape(node.text)}</h3>`;
      case "source_appendix_heading": return `<h2 class="source-heading">${escape(node.text)}</h2>`;
      case "markdown_block": {
        const links = new Map(node.objectReferences?.map(ref => [ref.href, objectId(ref.kind, ref.blockId)]));
        const table = node.kind === "table" ? { index: node.nodes.findIndex(part => part.type === "table"), id: objectId("table", node.blockId),
          ...(node.tableCaption ? { caption: node.tableCaption } : {}) } : undefined;
        return `<div data-section-id="${escape(node.sectionId)}" data-block-id="${escape(node.blockId)}">${markdown(node.nodes, links, table)}</div>`;
      }
      case "status_note": return `<p class="status"><strong>${escape(node.label)}</strong>：${escape(node.message)}</p>`;
      case "reference": return `<div class="reference" data-reference-id="${escape(node.referenceId)}">${node.lines.map(line => `<p>${escape(line)}</p>`).join("")}</div>`;
      case "source_appendix_entry": return `<div class="source-entry"><h3>${escape(node.title)}</h3>${node.lines.map(line => `<p>${escape(line)}</p>`).join("")}</div>`;
      case "export_warning": return `<p class="status">导出提示 / Export note: ${escape(node.message)}</p>`;
      case "figure": {
        const figure = node.figure;
        return `<figure id="${escape(objectId("figure", node.blockId))}" data-block-id="${escape(node.blockId)}"><img src="data:image/png;base64,${escape(figure.png.base64)}" alt="${escape(figure.altText)}"><figcaption>${escape(figure.captionText)}</figcaption></figure>${figure.explanationText ? `<p>${escape(figure.explanationText)}</p>` : ""}`;
      }
    }
  }).join("\n");
  return `<!doctype html><html lang="${escape(language)}"><head><meta charset="utf-8"><title>Research manuscript</title><style>
@page { size:A4 portrait; margin:20mm; }
* { box-sizing:border-box; }
html { --manuscript-latin:"Times New Roman"; --manuscript-cjk:"SimSun"; color:#000; background:#fff; }
body { width:170mm; max-width:170mm; margin:0; font:11pt/1.45 var(--manuscript-latin),var(--manuscript-cjk),serif; overflow-wrap:anywhere; }
h1,h2,h3,h4,h5,h6 { color:#000; line-height:1.3; break-after:avoid; page-break-after:avoid; }
h1 { font-size:20pt; margin:0 0 8mm; } h2 { font-size:15pt; margin:6mm 0 3mm; } h3 { font-size:12pt; margin:4mm 0 2mm; }
h4,h5,h6 { font-size:11pt; margin:3mm 0 2mm; }
p { margin:0 0 2.5mm; white-space:pre-wrap; orphans:2; widows:2; }
ul,ol { margin:2mm 0 3mm; padding-left:7mm; } li>p { margin-bottom:1mm; }
blockquote { margin:3mm 0 3mm 6mm; padding:0; }
pre,code { font-family:"Consolas","Courier New",var(--manuscript-cjk),monospace; font-size:10pt; }
pre { white-space:pre-wrap; overflow-wrap:anywhere; margin:3mm 0; }
table { width:100%; border-collapse:collapse; table-layout:fixed; margin:3mm 0; font-size:10pt; }
caption { text-align:left; font-size:11pt; font-weight:bold; padding:0 0 1.5mm; white-space:pre-wrap; }
thead { display:table-header-group; } th,td { border:0.5pt solid #777; padding:1.5mm; vertical-align:top; white-space:pre-wrap; overflow-wrap:anywhere; background:transparent; }
th { font-weight:bold; text-align:left; } tr { break-inside:avoid; page-break-inside:avoid; }
figure { margin:4mm 0; break-inside:avoid; page-break-inside:avoid; }
figure img { display:block; max-width:100%; max-height:170mm; width:auto; height:auto; margin:0 auto 2mm; object-fit:contain; }
figcaption { font-size:10pt; line-height:1.35; white-space:pre-wrap; }
.object-reference { color:inherit; text-decoration:underline; white-space:nowrap; }
.status { font-size:10pt; } .reference { margin:0 0 4mm; } .reference p { margin-bottom:1mm; }
.source-heading { break-before:page; } .source-entry { font-size:9pt; } .source-entry p { margin-bottom:1.5mm; }
</style></head><body>${body}</body></html>`;
}

export function renderManuscriptPrintHtml(projection: ManuscriptExportProjection): string {
  return renderManuscriptPrintContent(manuscriptPrintContent(projection), projection.identity.language);
}
