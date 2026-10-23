import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ManuscriptMarkdownPreview } from "../client/src/components/product/ManuscriptMarkdownPreview.js";

describe("canonical manuscript figure Markdown preview", () => {
  it("keeps Core's caption, exact revision, verified result source, and author attribution together", () => {
    const markdown = [
      "## Results",
      "",
      "![Synthetic group means](figures/rart_figure1234567890123456789012/rrev_figure12345678901234567890123/figure.svg)",
      "",
      "**图 1. Synthetic group means.**",
      "",
      "> 图形版本 / Exact figure revision: rart_figure1234567890123456789012@rrev_figure12345678901234567890123",
      ">",
      "> 已核验数值来源 / Verified result source: analysis-job/run-1/attempt-1 · statistics.json (abcdef123456)",
      ">",
      "> 作者解释 / Author explanation (not independently verified): This synthetic figure illustrates the exact adopted values.",
      "> Follow-up author note.",
    ].join("\n");
    const html = renderToStaticMarkup(createElement(ManuscriptMarkdownPreview, { markdown, en: false }));
    const figureHtml = html.slice(html.indexOf("<figure"), html.indexOf("</figure>") + "</figure>".length);

    expect(figureHtml).toContain("<figcaption>图 1. Synthetic group means.</figcaption>");
    expect(figureHtml).toContain("确切已采纳图形版本: rart_figure1234567890123456789012@rrev_figure12345678901234567890123");
    expect(figureHtml).toContain("已核验数值来源: analysis-job/run-1/attempt-1 · statistics.json (abcdef123456)");
    expect(figureHtml).toContain("作者解释（未独立核验）:");
    expect(figureHtml).toContain("This synthetic figure illustrates the exact adopted values.");
    expect(figureHtml).toContain("Follow-up author note.");
    expect(html).not.toContain("<blockquote>");
  });

  it("keeps the prior local preview caption and author label readable", () => {
    const markdown = [
      "![Example](figures/rart_figure1234567890123456789012/rrev_figure12345678901234567890123/figure.svg)",
      "",
      "**Figure 1.** Mean values",
      "",
      "> Author explanation (not assessed): Synthetic interpretation.",
      "",
      "> Exact adopted figure revision: rart_figure1234567890123456789012@rrev_figure12345678901234567890123",
    ].join("\n");
    const html = renderToStaticMarkup(createElement(ManuscriptMarkdownPreview, { markdown, en: true }));

    expect(html).toContain("<figcaption>Figure 1. Mean values</figcaption>");
    expect(html).toContain("Author explanation (not assessed):</strong> Synthetic interpretation.");
    expect(html).toContain("Exact adopted figure revision: rart_figure1234567890123456789012@rrev_figure12345678901234567890123");
    expect(html).not.toContain("<blockquote>");
  });
});
