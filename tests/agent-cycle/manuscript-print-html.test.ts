import { expect, it } from "vitest";
import { renderManuscriptPrintContent } from "../../apps/desktop/src/manuscript-print-html.js";

it("renders inert A4 content with native text and repeatable table headers without loading authored resources", () => {
  const html = renderManuscriptPrintContent([
    { type: "document_title", text: "中文 <script>bad()</script>" },
    { type: "markdown_block", sectionId: "s", blockId: "b", kind: "prose", basis: "author_claim", bindingStatus: "unverified", updateStatus: "current", nodes: [
      { type: "paragraph", children: [{ type: "link", href: "file:///private", displayText: "source (file:///private)", children: [{ type: "text", text: "source" }] }] },
      { type: "table", header: [[{ type: "text", text: "指标" }]], rows: [[[{ type: "text", text: "0.123" }]]] },
      { type: "unsupported", raw: '<img src="https://example.org/image.png">' },
    ] },
  ], "zh-CN");
  expect(html).toContain("@page");
  expect(html).toContain("<thead>");
  expect(html).toContain("table-header-group");
  expect(html).toContain("0.123");
  expect(html).toContain("&lt;script&gt;");
  expect(html).toContain("&lt;img");
  expect(html).not.toContain("<script");
  expect(html).not.toContain('href="file:');
  expect(html).not.toContain('src="https:');
});

it("prints the numbered table caption and links only resolved manuscript references", () => {
  const block = { sectionId: "results", basis: "author_claim", bindingStatus: "unverified", updateStatus: "current" } as const;
  const html = renderManuscriptPrintContent([
    { ...block, type: "markdown_block", blockId: "results-table", kind: "table", tableCaption: "表 2. 第 3 次运行的分组均值", nodes: [
      { type: "table", header: [[{ type: "text", text: "分组" }]], rows: [[[{ type: "text", text: "甲" }]]] },
      { type: "table", header: [[{ type: "text", text: "备注" }]], rows: [] },
    ] },
    { ...block, type: "markdown_block", blockId: "discussion", kind: "prose", objectReferences: [
      { href: "synthetic-table", kind: "table", blockId: "results-table" },
    ], nodes: [{ type: "paragraph", children: [
      { type: "link", href: "synthetic-table", displayText: "表 2", children: [{ type: "text", text: "表 2" }] },
      { type: "link", href: "sestina-object:table:results-table", displayText: "作者链接", children: [{ type: "text", text: "作者链接" }] },
      { type: "link", href: "https://example.org", displayText: "网址 (https://example.org)", children: [{ type: "text", text: "网址" }] },
    ] }] },
  ], "zh-CN");

  expect(html.match(/表 2\. 第 3 次运行的分组均值/gu)).toHaveLength(1);
  expect(html).toMatch(/<caption[^>]*>表 2\. 第 3 次运行的分组均值<\/caption><thead>/u);
  expect(html).toContain('id="sestina-table-results-table"');
  expect(html).toMatch(/href="#sestina-table-results-table"[^>]*>表 2<\/a>/u);
  expect(html).toContain("作者链接网址 (https://example.org)");
  expect(html.match(/<a href=/gu)).toHaveLength(1);
});
