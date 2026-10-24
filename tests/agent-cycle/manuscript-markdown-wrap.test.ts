import { expect, it } from "vitest";
import { renderManuscriptMarkdown, type ManuscriptDocument } from "@sestina/research";

it("wraps each rendered manuscript block at its stable identity without changing default rendering", () => {
  const document = {
    format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: "rprj_00000000000000000000000000",
    manuscriptId: "rman_00000000000000000000000000", draftId: "draft-wrap", parentDraftId: null, previousDraftId: null, version: 1,
    title: "Repeated text", language: "en",
    selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
    sections: [{ id: "section-one", kind: "custom", title: "Section", blocks: [
      { id: "first", kind: "custom", text: "Repeated paragraph.", basis: "author_claim", sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" },
      { id: "second", kind: "custom", text: "Repeated paragraph.", basis: "author_claim", sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" },
    ] }], references: [], terminology: [],
  } as unknown as ManuscriptDocument;
  const original = renderManuscriptMarkdown(document), seen: string[] = [], wrapped = renderManuscriptMarkdown(document, { wrapBlock: input => {
    seen.push(`${input.sectionId}/${input.blockId}/${input.kind}`);
    return `<!-- ${input.blockId} -->\n${input.body}`;
  } });

  expect(renderManuscriptMarkdown(document)).toBe(original);
  expect(seen).toEqual(["section-one/first/custom", "section-one/second/custom"]);
  expect(wrapped.match(/<!-- first -->/g)).toHaveLength(1);
  expect(wrapped.match(/<!-- second -->/g)).toHaveLength(1);
});
