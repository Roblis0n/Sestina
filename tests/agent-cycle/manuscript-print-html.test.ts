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
