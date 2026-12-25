import { describe, expect, it } from "vitest";
import { containingManuscriptSentence, exactTextSelection, replaceManuscriptSelection } from "../client/src/components/product/manuscript-edit-selection.js";

describe("manuscript edit selections", () => {
  it("uses the selected occurrence in a Chinese paragraph and preserves unselected text", () => {
    const paragraph = "第 1 条。图 1。第 1 条。";
    const start = paragraph.lastIndexOf("第 1 条");
    const selected = exactTextSelection(paragraph, start, start + 5);
    expect(selected).toEqual({ start, end: start + 5, text: "第 1 条" });
    if (!selected) throw Error("Expected exact repeated passage");
    expect(replaceManuscriptSelection(paragraph, selected, "第 2 条")).toBe("第 1 条。图 1。第 2 条。");
    expect(replaceManuscriptSelection("文字已变化。", selected, "第 2 条")).toBeUndefined();
  });

  it("rejects selection inside a surrogate pair and retains UTF-16 offsets for evidence review", () => {
    const paragraph = "观测🙂。 第 2 条有效！\nNo. 3 is missing.";
    expect(exactTextSelection(paragraph, 2, 3)).toBeUndefined();
    expect(exactTextSelection(paragraph, 2, 4)?.text).toBe("🙂");
    const sentence = exactTextSelection(paragraph, 0, 5), inside = exactTextSelection(paragraph, 2, 4), across = exactTextSelection(paragraph, 2, 8);
    if (!sentence || !inside || !across) throw Error("Expected valid UTF-16 ranges");
    expect(containingManuscriptSentence([sentence], inside)).toEqual(sentence);
    expect(containingManuscriptSentence([sentence], across)).toBeUndefined();
  });
});
