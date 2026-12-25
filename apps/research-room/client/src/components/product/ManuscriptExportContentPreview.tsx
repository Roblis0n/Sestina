import type { ReactNode } from "react";
import type {
  ManuscriptExportBlockNodeDto,
  ManuscriptExportContentNodeDto,
  ManuscriptExportInlineNodeDto,
  ManuscriptExportProjectionDto,
} from "../../api/manuscript-export-dto.js";

function inline(nodes: ManuscriptExportInlineNodeDto[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}:${index}`;
    if (node.type === "text") return <span key={key}>{node.text}</span>;
    if (node.type === "code") return <code key={key}>{node.text}</code>;
    if (node.type === "citation_marker") return <sup className="manuscript-export-citation" key={key} aria-label={node.label}>{node.label}</sup>;
    if (node.type === "break") return <br key={key} />;
    if (node.type === "unsupported") return <span key={key}>{node.raw}</span>;
    if (node.type === "link") return <span key={key}>{node.displayText}</span>;
    const children = inline(node.children, key);
    return node.type === "emphasis"
      ? <em key={key}>{children}</em>
      : <strong key={key}>{children}</strong>;
  });
}

function blocks(nodes: ManuscriptExportBlockNodeDto[], keyPrefix: string, en: boolean): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}:${index}`;
    if (node.type === "paragraph") return <p key={key}>{inline(node.children, key)}</p>;
    if (node.type === "heading") {
      const tag = `h${Math.min(6, Math.max(2, node.level + 1))}` as "h2" | "h3" | "h4" | "h5" | "h6";
      const Heading = tag;
      return <Heading key={key}>{inline(node.children, key)}</Heading>;
    }
    if (node.type === "blockquote") return <blockquote key={key}>{blocks(node.nodes, key, en)}</blockquote>;
    if (node.type === "list") {
      const List = node.ordered ? "ol" : "ul";
      return <List key={key} start={node.ordered ? node.start : undefined}>{node.items.map((item, itemIndex) => <li key={`${key}:${itemIndex}`}>{blocks(item.nodes, `${key}:${itemIndex}`, en)}</li>)}</List>;
    }
    if (node.type === "code_block") return <pre key={key}><code>{node.text}</code></pre>;
    if (node.type === "unsupported") return <pre key={key}>{node.raw}</pre>;
    return <div className="manuscript-preview-table-wrap" key={key} tabIndex={0} role="region" aria-label={en ? "Manuscript table" : "稿件表格"}>
      <table><thead><tr>{node.header.map((cell, cellIndex) => <th key={cellIndex} scope="col">{inline(cell, `${key}:h:${cellIndex}`)}</th>)}</tr></thead>
        <tbody>{node.rows.map((row, rowIndex) => <tr key={`${key}:r:${rowIndex}`}>{row.map((cell, cellIndex) => <td key={`${key}:r:${rowIndex}:c:${cellIndex}`}>{inline(cell, `${key}:r:${rowIndex}:c:${cellIndex}`)}</td>)}</tr>)}</tbody>
      </table>
    </div>;
  });
}

function contentNode(node: ManuscriptExportContentNodeDto, index: number, en: boolean, tableCaptions: ReadonlyMap<string, string>): ReactNode {
  const key = `${node.type}:${index}`;
  if (node.type === "document_title") return <h3 key={key}>{node.text}</h3>;
  if (node.type === "section_heading") return <h4 key={key}>{node.text}</h4>;
  if (node.type === "markdown_block") {
    const tableCaption = tableCaptions.get(`${node.sectionId}\u001f${node.blockId}`);
    return <section className="manuscript-export-block" key={key} data-block-id={node.blockId}>{tableCaption && <p><strong>{tableCaption}</strong></p>}{blocks(node.nodes, key, en)}</section>;
  }
  if (node.type === "status_note") return <aside className="inline-warning" key={key}><strong>{node.label}</strong> {node.message}</aside>;
  if (node.type === "figure") return <figure className="manuscript-export-figure" key={key}>
    <img src={`data:image/png;base64,${node.figure.png.base64}`} alt={node.figure.altText} />
    <figcaption>{node.figure.captionText}</figcaption>
    <small>{node.figure.figureRef.artifactId}@{node.figure.figureRef.revisionId}</small>
    {node.figure.explanationText && <p>{node.figure.explanationText}</p>}
  </figure>;
  if (node.type === "bibliography_heading" || node.type === "source_appendix_heading") return <h4 key={key}>{node.text}</h4>;
  if (node.type === "reference") return <section className="manuscript-export-reference" key={key}>{node.lines.map((line, lineIndex) => <p key={`${key}:${lineIndex}`}>{line}</p>)}</section>;
  if (node.type === "export_warning") return <aside className="inline-warning" key={key} data-export-warning={node.code}><strong>{en ? "Export note:" : "导出提示："}</strong> {node.message}</aside>;
  return <section className="manuscript-export-reference" key={key}><strong>{node.title}</strong>{node.lines.map((line, lineIndex) => <p key={`${key}:${lineIndex}`}>{line}</p>)}</section>;
}

export function ManuscriptExportContentPreview({ projection, en }: { projection: ManuscriptExportProjectionDto; en: boolean }) {
  const tableCaptions = new Map(projection.sections.flatMap(section => section.blocks.flatMap(block => block.tableCaption ? [[`${section.sectionId}\u001f${block.blockId}`, block.tableCaption] as const] : [])));
  return <article className="manuscript-rendered-preview manuscript-export-content-preview" data-testid="manuscript-export-content-preview" aria-label={en ? "Frozen manuscript export content" : "冻结的稿件导出内容"}>
    {projection.content.map((node, index) => contentNode(node, index, en, tableCaptions))}
  </article>;
}
