import { createElement, type ReactNode } from "react";
import type { FigureAssetsDto } from "../../api/figure-dto.js";
import { FigureAssetImage } from "./FigureAssetImage.js";

type PreviewBlock =
  | { kind: "heading"; level: number; text: string; key: number }
  | { kind: "paragraph"; text: string; key: number }
  | { kind: "quote"; text: string; key: number }
  | { kind: "code"; text: string; key: number }
  | { kind: "list"; ordered: boolean; items: string[]; key: number }
  | { kind: "table"; rows: string[][]; key: number }
  | { kind: "figure"; alt: string; path: string; caption: string; explanation: string; explanationStatus: "not_assessed" | "not_independently_verified" | null; source: string; reference: string; key: number };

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

type FigureQuote =
  | { kind: "reference"; value: string }
  | { kind: "source"; value: string }
  | { kind: "explanation"; value: string; status: "not_assessed" | "not_independently_verified" };

function parseFigureQuote(line: string): FigureQuote | null {
  const quote = /^>\s?(.*)$/.exec(line);
  const text = quote?.[1] ?? "";
  const reference = /^(?:图形版本\s*\/\s*Exact figure revision:|Exact adopted figure revision:|确切已采纳图形版本：)\s*(.*)$/.exec(text);
  if (reference) return { kind: "reference", value: (reference[1] ?? "").trim() };
  const source = /^(?:已核验数值来源\s*\/\s*Verified result source:|Verified result source:|已核验数值来源：)\s*(.*)$/.exec(text);
  if (source) return { kind: "source", value: (source[1] ?? "").trim() };
  const independentlyVerified = /^(?:作者解释\s*\/\s*Author explanation \(not independently verified\):|Author explanation \(not independently verified\):|作者解释（未独立核验）：)\s*(.*)$/.exec(text);
  if (independentlyVerified) return { kind: "explanation", value: (independentlyVerified[1] ?? "").trim(), status: "not_independently_verified" };
  const notAssessed = /^(?:Author explanation \(not assessed\):|作者解释（未评估）：)\s*(.*)$/.exec(text);
  if (notAssessed) return { kind: "explanation", value: (notAssessed[1] ?? "").trim(), status: "not_assessed" };
  return null;
}

function parseMarkdown(markdown: string): PreviewBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n")
    .filter(line => !/^<a id="sestina-(?:table|figure)-[A-Za-z0-9_.:-]+"><\/a>$/u.test(line)), blocks: PreviewBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (!line.trim()) { index++; continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "", key: index++ });
      continue;
    }
    const figure = /^!\[((?:\\.|[^\]])*)\]\((figures\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/figure\.svg)\)$/.exec(line);
    if (figure) {
      const alt = (figure[1] ?? "").replace(/\\([\\\]])/g, "$1"), path = figure[2] ?? "";
      let caption = "", explanation = "", explanationStatus: "not_assessed" | "not_independently_verified" | null = null, source = "", reference = "";
      index++;
      while (index < lines.length && !(lines[index] ?? "").trim()) index++;
      const canonicalCaption = /^\*\*((?:Figure \d+\.|图 \d+\.)\s+.*?)\*\*$/.exec(lines[index] ?? "");
      const localCaption = /^\*\*((?:Figure \d+\.|图 \d+\.)\*\*)\s*(.*)$/.exec(lines[index] ?? "");
      if (canonicalCaption) { caption = (canonicalCaption[1] ?? "").trim(); index++; }
      else if (localCaption) { caption = `${(localCaption[1] ?? "").replaceAll("*", "")} ${(localCaption[2] ?? "")}`.trim(); index++; }
      let quoteIndex = index;
      while (quoteIndex < lines.length) {
        while (quoteIndex < lines.length && !(lines[quoteIndex] ?? "").trim()) quoteIndex++;
        const quote = parseFigureQuote(lines[quoteIndex] ?? "");
        if (!quote) break;
        if (quote.kind === "reference") reference = quote.value;
        else if (quote.kind === "source") source = quote.value;
        else {
          const explanationLines = [quote.value];
          explanationStatus = quote.status;
          quoteIndex++;
          while (quoteIndex < lines.length) {
            const continuation = /^>\s?(.*)$/.exec(lines[quoteIndex] ?? "");
            if (!continuation || parseFigureQuote(lines[quoteIndex] ?? "")) break;
            explanationLines.push(continuation[1] ?? "");
            quoteIndex++;
          }
          explanation = explanationLines.join("\n");
          continue;
        }
        quoteIndex++;
        let separatorEnd = quoteIndex;
        while (/^>\s*$/.test(lines[separatorEnd] ?? "")) separatorEnd++;
        if (separatorEnd > quoteIndex && parseFigureQuote(lines[separatorEnd] ?? "")) quoteIndex = separatorEnd;
      }
      index = quoteIndex;
      blocks.push({ kind: "figure", alt, path, caption, explanation, explanationStatus, source, reference, key: index });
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

function renderObjectReferences(text: string): ReactNode[] {
  const pieces: ReactNode[] = [];
  const pattern = /\[([^\]]+)\]\(#sestina-(?:table|figure)-([A-Za-z0-9_.:-]+)\)|\*\*([^*\n]+)\*\*/gu;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    pieces.push(text.slice(offset, match.index));
    pieces.push(match[3] ? <strong key={match.index}>{match[3]}</strong> :
      <a key={`${match.index}:${match[2]}`} href={`#manuscript-block-${match[2]}`}>{match[1]}</a>);
    offset = match.index + match[0].length;
  }
  pieces.push(text.slice(offset));
  return pieces;
}

export function ManuscriptMarkdownPreview({ markdown, en, figureAssets = {} }: { markdown: string; en: boolean; figureAssets?: Readonly<Record<string, FigureAssetsDto | undefined>> }) {
  const blocks = parseMarkdown(markdown);
  const rendered: ReactNode[] = blocks.map((block) => {
    if (block.kind === "heading") {
      const tag = `h${Math.min(block.level, 6)}`;
      return createElement(tag, { key: block.key }, block.text);
    }
    if (block.kind === "paragraph") return <p key={block.key} className="manuscript-preview-paragraph">{renderObjectReferences(block.text)}</p>;
    if (block.kind === "quote") return <blockquote key={block.key}>{block.text}</blockquote>;
    if (block.kind === "code") return <pre key={block.key}><code>{block.text}</code></pre>;
    if (block.kind === "list") {
      const List = block.ordered ? "ol" : "ul";
      return <List key={block.key}>{block.items.map((item, index) => <li key={index}>{item}</li>)}</List>;
    }
    if (block.kind === "figure") {
      const assets = figureAssets[block.path];
      return <figure className="manuscript-figure-preview" key={block.key}>
        <FigureAssetImage assets={assets} alt={block.alt} unavailableLabel={en ? `Figure asset unavailable: ${block.path}` : `图形资产不可用：${block.path}`} />
        {block.caption && <figcaption>{block.caption}</figcaption>}
        {block.source && <small>{en ? "Verified result source" : "已核验数值来源"}: {block.source}</small>}
        {block.explanation && <p><strong>{block.explanationStatus === "not_independently_verified" ? en ? "Author explanation (not independently verified)" : "作者解释（未独立核验）" : en ? "Author explanation (not assessed)" : "作者解释（未评估）"}:</strong> {block.explanation}</p>}
        {block.reference && <small>{en ? "Exact adopted figure revision" : "确切已采纳图形版本"}: {block.reference}</small>}
      </figure>;
    }
    const [head, ...body] = block.rows;
    return <div className="manuscript-preview-table-wrap" key={block.key} tabIndex={0} aria-label={en ? "Scrollable manuscript table" : "可横向浏览的稿件表格"}>
      <table><thead><tr>{(head ?? []).map((cell, index) => <th key={index} scope="col">{cell}</th>)}</tr></thead>
        <tbody>{body.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table>
    </div>;
  });
  return <article className="manuscript-rendered-preview" aria-label={en ? "Rendered manuscript preview" : "稿件预览"}>{rendered.length ? rendered : <p>{en ? "The manuscript preview is empty." : "稿件预览为空。"}</p>}</article>;
}
