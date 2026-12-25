import { describe, expect, it } from "vitest";
import { markdownFor, withManuscriptDraftHead } from "../client/src/components/product/manuscript-preview.js";
import type { ManuscriptBlockDto, ManuscriptDocumentDto, ManuscriptReadDto, ManuscriptsDto } from "../client/src/api/manuscript-dto.js";

const sourceRef = {
  schemaVersion: "1.0.0" as const,
  projectId: "rprj_123456789ABCDEFGHJKMNPQRS",
  artifactId: "rart_123456789ABCDEFGHJKMNPQRS",
  revisionId: "rrev_123456789ABCDEFGHJKMNPQRS",
  digest: "a".repeat(64),
  originalDigest: "b".repeat(64),
  fragmentId: "fragment-1",
  locator: { kind: "text", start: 0, end: 64 },
  availability: "parsed" as const,
  permissionVersion: 1,
};

function block(overrides: Partial<ManuscriptBlockDto> = {}): ManuscriptBlockDto {
  return {
    id: "block-1", kind: "prose", text: "Supported statement.", basis: "source_fact",
    sourceRefs: [sourceRef], citations: [{ sourceKey: "source-key", start: 0, end: 3, quote: "句子", locator: { kind: "text", start: 0, end: 3 }, sourceRef, manuscriptLocation: { sectionId: "section-1", blockId: "block-1", offset: 0 } }],
    resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current", ...overrides,
  };
}

function document(sections: ManuscriptDocumentDto["sections"], references: ManuscriptDocumentDto["references"]): ManuscriptDocumentDto {
  return {
    format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: sourceRef.projectId,
    manuscriptId: "rman_123456789ABCDEFGHJKMNPQRS", draftId: "draft-1", parentDraftId: null, previousDraftId: null,
    title: "可编辑研究稿", language: "zh-CN",
    selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
    sections, references, terminology: [], version: 1,
  };
}

describe("manuscript local Markdown preview", () => {
  it("shows live table and figure labels from the manuscript language and order", () => {
    const table = block({ id: "table-target", kind: "table", text: "| 组别 | 均值 |\n| --- | --- |\n| 甲 | 40 |", tableTitle: "第 3 次运行的分组均值", citations: [] });
    const figure = block({ id: "figure-target", kind: "figure", text: "", citations: [],
      figureRef: { artifactId: "rart_123456789ABCDEFGHJKMNPQRS", revisionId: "rrev_123456789ABCDEFGHJKMNPQRS" },
      figureCaption: "第 2、3 次运行", figureAltText: "分组均值", figureAuthorExplanation: "" });
    const prose = block({ id: "author", kind: "prose", citations: [], text: "[[sestina:table:table-target]]列出均值。[[sestina:figure:figure-target]]比较两次运行。" });
    const earlier = block({ ...table, id: "table-earlier", tableTitle: "较早的表" });
    const one = markdownFor(document([{ id: "section-1", kind: "results", title: "结果", blocks: [prose, table, figure] }], []));
    expect(one).toContain("[表 1](#sestina-table-table-target)列出均值。");
    expect(one).toContain("[图 1](#sestina-figure-figure-target)比较两次运行。");
    expect(one).toContain("**表 1. 第 3 次运行的分组均值**");
    const reordered = markdownFor(document([{ id: "section-1", kind: "results", title: "结果", blocks: [prose, earlier, table, figure] }], []));
    expect(reordered).toContain("[表 2](#sestina-table-table-target)列出均值。");
    expect(reordered).toContain("[图 1](#sestina-figure-figure-target)比较两次运行。");
    const removed = markdownFor(document([{ id: "section-1", kind: "results", title: "结果", blocks: [prose, figure] }], []));
    expect(removed).toContain("〔表已移除，请重新选择〕列出均值。");
  });

  it("keeps adopted figure identity, package-relative assets, caption, alt text, and order in the rendered manuscript", () => {
    const first = block({
      id: "figure-block-1", kind: "figure", text: "", sourceRefs: [], citations: [], resultRefs: [],
      figureRef: { artifactId: "rart_123456789ABCDEFGHJKMNPQRS", revisionId: "rrev_123456789ABCDEFGHJKMNPQRS" },
      figureCaption: "均值与样本离散程度", figureAltText: "按组显示的均值点图", figureAuthorExplanation: "作者的暂定解释。",
    });
    const second = block({
      id: "figure-block-2", kind: "figure", text: "", sourceRefs: [], citations: [], resultRefs: [],
      figureRef: { artifactId: "rart_23456789ABCDEFGHJKMNPQRS1", revisionId: "rrev_23456789ABCDEFGHJKMNPQRS1" },
      figureCaption: "中位数", figureAltText: "中位数点图", figureAuthorExplanation: "",
    });
    const markdown = markdownFor({ ...document([
      { id: "section-1", kind: "results", title: "结果", blocks: [first, second] },
    ], []), language: "en" });

    expect(markdown.indexOf("Figure 1")).toBeLessThan(markdown.indexOf("Figure 2"));
    expect(markdown).toContain("![按组显示的均值点图](figures/rart_123456789ABCDEFGHJKMNPQRS/rrev_123456789ABCDEFGHJKMNPQRS/figure.svg)");
    expect(markdown).toContain("作者的暂定解释。");
    expect(markdown).toContain("rart_123456789ABCDEFGHJKMNPQRS@rrev_123456789ABCDEFGHJKMNPQRS");
  });

  it("keeps references at their selected section and preserves exact access scope", () => {
    const markdown = markdownFor(document([
      { id: "section-1", kind: "introduction", title: "引言", blocks: [block()] },
      { id: "section-2", kind: "references", title: "参考文献", blocks: [] },
      { id: "section-3", kind: "discussion", title: "讨论", blocks: [block({ id: "block-2", text: "Later section.", citations: [] })] },
    ], [{
      id: "mref-1", sourceRef, sourceName: "synthetic.txt", title: "Synthetic source", authors: ["Example author"], year: 2025,
      doi: null, missingFields: ["doi"], accessScope: { providedScope: "selected pages", readState: "partial", readCharacters: 32, suppliedCharacters: 64, gaps: ["tables omitted"] },
    }]));

    expect(markdown.indexOf("## 引言")).toBeLessThan(markdown.indexOf("## 参考文献"));
    expect(markdown.indexOf("## 参考文献")).toBeLessThan(markdown.indexOf("## 讨论"));
    expect(markdown).toContain("[1]");
    expect(markdown).toContain("selected pages; read partial (32/64 UTF-16 characters); gaps: tables omitted.");
    expect(markdown).not.toContain("Required citation records");
  });

  it("uses each citation's explicit bibliography identity while retaining its material location", () => {
    const appendix = { ...sourceRef, artifactId: "rart_appendix", revisionId: "rrev_appendix", fragmentId: "appendix-1" };
    const cite = (ref: typeof sourceRef, referenceId: string, blockId: string) => ({
      sourceKey: `source-${blockId}`, start: 0, end: 2, quote: "原文", locator: { kind: "text", start: 0, end: 2 }, sourceRef: ref,
      manuscriptLocation: { sectionId: "section-1", blockId, offset: 0 }, referenceId,
    });
    const references = [
      { id: "entry-a", sourceRef, sourceName: "正文.txt", title: "Article A", authors: [], year: null, doi: null, missingFields: ["author", "year", "doi"] as ("author" | "year" | "doi")[] },
      { id: "entry-b", sourceRef, sourceName: "正文.txt", title: "Article B", authors: [], year: null, doi: null, missingFields: ["author", "year", "doi"] as ("author" | "year" | "doi")[] },
    ];
    const markdown = markdownFor(document([{ id: "section-1", kind: "discussion", title: "讨论", blocks: [
      block({ id: "block-1", text: "First author's claim.", basis: "author_claim", citations: [cite(sourceRef, "entry-a", "block-1")] }),
      block({ id: "block-2", text: "Second author's claim.", basis: "author_claim", citations: [cite(sourceRef, "entry-b", "block-2")] }),
      block({ id: "block-3", text: "Appendix author's claim.", basis: "author_claim", sourceRefs: [appendix], citations: [cite(appendix, "entry-a", "block-3")] }),
    ] }], references));

    expect(markdown).toContain("First author's claim.[1]");
    expect(markdown).toContain("Second author's claim.[2]");
    expect(markdown).toContain("Appendix author's claim.[1]");
    expect(markdown).toContain("作者主张");
    expect(markdown).toContain("Article A");
    expect(markdown).toContain("Article B");
  });

  it("keeps a historical citation on its original reference when the same material gains an explicit author reference", () => {
    const ordinary = block({ text: "Historical review.", basis: "source_fact" });
    const selected = block({ id: "block-2", text: "New author argument.", basis: "author_claim", citations: [{ ...ordinary.citations[0]!, referenceId: "author-entry", manuscriptLocation: { sectionId: "section-1", blockId: "block-2", offset: 0 } }] });
    const makeReference = (id: string, title: string) => ({ id, sourceRef, sourceName: "same-material.txt", title, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi"] as ("author" | "year" | "doi")[] });
    const markdown = markdownFor(document([{ id: "section-1", kind: "discussion", title: "讨论", blocks: [ordinary, selected] }], [makeReference("legacy-entry", "Historical bibliography"), makeReference("author-entry", "Author selection")]));

    expect(markdown).toContain("Historical review.[1]");
    expect(markdown).toContain("New author argument.[2]");
  });

  it("uses the Kernel's historical citation projection when an unused explicit reference shares the same material", () => {
    const legacy = block({ text: "Historical review." });
    const makeReference = (id: string, title: string) => ({ id, sourceRef, sourceName: "same-material.txt", title, authors: [], year: null, doi: null, missingFields: ["author", "year", "doi"] as ("author" | "year" | "doi")[] });
    const input = document([{ id: "section-1", kind: "discussion", title: "讨论", blocks: [legacy] }], [makeReference("legacy-entry", "Historical bibliography"), makeReference("unused-author-entry", "Unused author selection")]);
    expect(markdownFor(input, [{ blockId: "block-1", citationIndex: 0, referenceId: "legacy-entry" }])).toContain("Historical review.[1]");
  });

  it("labels planned methods and reproduction report text without claiming execution", () => {
    const markdown = markdownFor(document([
      { id: "section-plan", kind: "methods", title: "方法", blocks: [block({ id: "plan-block", kind: "design", text: "Planned analysis.", basis: "adopted_plan", planRef: { kind: "design", candidateId: "design-candidate", draftId: "design-draft" }, citations: [], sourceRefs: [] })] },
      { id: "section-repro", kind: "reproduction", title: "复现说明", blocks: [block({ id: "repro-block", kind: "reproduction", text: "Comparison details.", basis: "reproduction_report", reproductionReportId: "report-1", citations: [], sourceRefs: [] })] },
    ], []));

    expect(markdown).toContain("研究计划（已采纳设计；不代表已执行）。");
    expect(markdown).toContain("复现报告原文；请区分真实运行、事后对照、技术演示、未比较项与作者解释。");
  });

  it("moves the manuscript summary head to a newly saved draft and retains its history", () => {
    const current = document([], []);
    const next: ManuscriptDocumentDto = { ...current, draftId: "draft-2", previousDraftId: "draft-1", parentDraftId: "draft-1", version: 2, title: "Updated manuscript" };
    const catalog: ManuscriptsDto = {
      manuscripts: [{ manuscriptId: current.manuscriptId, title: current.title, language: current.language, draftId: current.draftId, version: 1, draftIds: [current.draftId], adoption: null, pendingReview: null, updatedAt: "2026-10-19T00:00:00.000Z" }],
      sources: [],
    };
    const projection: ManuscriptReadDto = { manuscript: next, markdown: "# Updated manuscript\n", previewHash: "digest", adoption: null, pendingReview: null, sourceStates: [] };

    const refreshed = withManuscriptDraftHead(catalog, projection);
    expect(refreshed.manuscripts[0]?.draftId).toBe("draft-2");
    expect(refreshed.manuscripts[0]?.draftIds).toEqual(["draft-1", "draft-2"]);
    expect(refreshed.manuscripts[0]?.version).toBe(2);
  });
});
