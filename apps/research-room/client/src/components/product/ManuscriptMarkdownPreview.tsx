import { createElement, type ReactNode } from "react";

type PreviewBlock =
  | { kind: "heading"; level: number; text: string; key: number }
  | { kind: "paragraph"; text: string; key: number }
  | { kind: "quote"; text: string; key: number }
  | { kind: "code"; text: string; key: number }
  | { kind: "list"; ordered: boolean; items: string[]; key: number }
  | { kind: "table"; rows: string[][]; key: number };

const splitRow = (line: string) => {
  const value = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return value.split("|").map((cell) => cell.trim());
};
const isTableRule = (line: string) =>
  /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/.test(line.trim());
const isSpecial = (line: string) =>
  /^#{1,6}\s/.test(line) ||
  /^\s*[-*+]\s+/.test(line) ||
  /^\s*\d+[.)]\s+/.test(line) ||
  /^>\s?/.test(line) ||
  line.startsWith("```");

function parseMarkdown(markdown: string): PreviewBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n"), blocks: PreviewBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (!line.trim()) { index++; continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "", key: index++ });
      continue;
    }
    if (line.startsWith("```")) {
      const content: string[] = [];
      index++;
      while (index < lines.length && !(lines[index] ?? "").startsWith("```")) content.push(lines[index++] ?? "");
      if (index < lines.length) index++;
      blocks.push({ kind: "code", text: content.join("\n"), key: index });
      continue;
    }
    if (index + 1 < lines.length && line.includes("|") && isTableRule(lines[index + 1] ?? "")) {
      const rows = [splitRow(line)];
      index += 2;
      while (index < lines.length && (lines[index] ?? "").includes("|") && (lines[index] ?? "").trim()) rows.push(splitRow(lines[index++] ?? ""));
      blocks.push({ kind: "table", rows, key: index });
      continue;
    }
    const firstList = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (firstList) {
      const ordered = /^\d/.test(firstList[1] ?? "");
      const items: string[] = [];
      while (index < lines.length) {
        const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[index] ?? "");
        if (!item || /^\d/.test(item[1] ?? "") !== ordered) break;
        items.push(item[2] ?? "");
        index++;
      }
      blocks.push({ kind: "list", ordered, items, key: index });
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index] ?? "")) quote.push((lines[index++] ?? "").replace(/^>\s?/, ""));
      blocks.push({ kind: "quote", text: quote.join("\n"), key: index });
      continue;
    }
    const paragraph = [line];
    index++;
    while (index < lines.length && (lines[index] ?? "").trim() && !isSpecial(lines[index] ?? "") && !(index + 1 < lines.length && (lines[index] ?? "").includes("|") && isTableRule(lines[index + 1] ?? ""))) paragraph.push(lines[index++] ?? "");
    blocks.push({ kind: "paragraph", text: paragraph.join("\n"), key: index });
  }
  return blocks;
}

export function ManuscriptMarkdownPreview({ markdown, en }: { markdown: string; en: boolean }) {
  const blocks = parseMarkdown(markdown);
  const rendered: ReactNode[] = blocks.map((block) => {
    if (block.kind === "heading") {
      const tag = `h${Math.min(block.level, 6)}`;
      return createElement(tag, { key: block.key }, block.text);
    }
    if (block.kind === "paragraph") return <p key={block.key} className="manuscript-preview-paragraph">{block.text}</p>;
    if (block.kind === "quote") return <blockquote key={block.key}>{block.text}</blockquote>;
    if (block.kind === "code") return <pre key={block.key}><code>{block.text}</code></pre>;
    if (block.kind === "list") {
      const List = block.ordered ? "ol" : "ul";
      return <List key={block.key}>{block.items.map((item, index) => <li key={index}>{item}</li>)}</List>;
    }
    const [head, ...body] = block.rows;
    return <div className="manuscript-preview-table-wrap" key={block.key} tabIndex={0} aria-label={en ? "Scrollable manuscript table" : "可横向浏览的稿件表格"}>
      <table><thead><tr>{(head ?? []).map((cell, index) => <th key={index} scope="col">{cell}</th>)}</tr></thead>
        <tbody>{body.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table>
    </div>;
  });
  return <article className="manuscript-rendered-preview" aria-label={en ? "Rendered manuscript preview" : "稿件预览"}>{rendered.length ? rendered : <p>{en ? "The manuscript preview is empty." : "稿件预览为空。"}</p>}</article>;
}
