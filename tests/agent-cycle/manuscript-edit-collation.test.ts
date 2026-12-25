import { describe, expect, it } from "vitest";
import type { ManuscriptDocument } from "@sestina/research";
import { manuscriptTextChanges } from "../../packages/core/src/manuscript-collation-diff.js";
import { collateManuscripts, type CollationChoice } from "../../packages/core/src/manuscript-collation.js";

const token = "[[sestina:figure:mb_chart]]";
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing_manuscript_collation_fixture");
  return value;
}
function draft(text: string, draftId: string): ManuscriptDocument {
  return {
    format: "sestina-manuscript-draft", schemaVersion: "1.0.0", projectId: "project", manuscriptId: "m", draftId,
    parentDraftId: null, previousDraftId: null, version: 1, title: "Synthetic", language: "zh-CN",
    selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
    sections: [{ id: "section", title: "Results", kind: "results", blocks: [
      { id: "passage", text, kind: "prose", basis: "author_claim", sourceRefs: [], citations: [], resultRefs: [],
        resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" },
    ] }], references: [], terminology: [],
  };
}
const returned = (returnId: string, text: string) => ({ returnId, blocks: [{ blockId: "passage", text }] });
const targetText = "两组。原记录。共同后缀。甲组均值。补充说明。末尾。" + token;
const target = draft(targetText, "target");
const local = draft(targetText.replace("末尾", "本地末尾"), "local");
const first = returned("alpha", targetText.replace("两组", "两类").replace("原记录", "站点记录").replace("甲组", "第一组"));
const second = returned("beta", targetText.replace("两组", "两类").replace("原记录", "有效记录").replace("补充说明", "补充总体说明"));

describe("manuscript collation", () => {
  it("keeps a delivered replacement together when a return has the full earlier text", () => {
    const before = "两版甲组由不同记录构成。旧版甲组包含第 1、2 条观测。";
    const after = "按第 1 版对照表分组时，甲组包含观测表第 1、2 条记录。";
    const current = draft(after, "later");
    const input = { baseline: draft(before, "earlier"), target: current, local: current,
      returns: [returned("earlier-copy", before), returned("later-copy", after)] };
    const { locations } = collateManuscripts({ ...input, choices: [] });
    expect(locations.map(row => [row.baselineText, row.targetText])).toEqual([
      ["两版甲组由不同记录构成。旧版", "按第 1 版对照表分组时，"], ["", "观测表"], ["观测", "记录"],
    ]);
    const choices = locations.map(({ locationId }): CollationChoice => ({ locationId, choice: "return", returnId: "earlier-copy" }));
    expect(collateManuscripts({ ...input, choices }).edits).toEqual([{ blockId: "passage", text: before }]);
  });

  it("locates edits in UTF-16 without splitting repeated Chinese, supplementary characters or fields", () => {
    const before = "记录一。记录二。🌱" + token + "末尾";
    const after = "记录一。记录三。🌳" + token.replace("chart", "graph") + "末尾。";
    const changes = manuscriptTextChanges(before, after);
    expect(changes.length).toBeGreaterThan(1);
    let applied = before;
    for (const change of [...changes].reverse()) {
      expect(before.slice(change.start, change.end)).toBe(change.before);
      expect(after.slice(change.afterStart, change.afterEnd)).toBe(change.after);
      expect(change.before).not.toMatch(/[\ud800-\udfff]/u);
      applied = applied.slice(0, change.start) + change.after + applied.slice(change.end);
    }
    expect(applied).toBe(after);
    expect(changes.some(change => change.before.includes(token))).toBe(true);
  });

  it("keeps both sources of common edits, local text and independent changes, requiring a decision per conflict", () => {
    const request = { baseline: target, target, local, returns: [first, second], choices: [] };
    const partial = collateManuscripts(request);
    expect(partial.complete).toBe(false);
    expect(partial.edits).toEqual([]);
    expect(partial.locations.map(row => row.kind)).toEqual(["shared", "conflict", "independent", "independent", "local"]);
    expect(partial.locations[0]?.returns.map(source => source.returnId)).toEqual(["alpha", "beta"]);
    expect(collateManuscripts({ ...request, returns: [second, first] })).toEqual(partial);
    const choices = partial.locations.filter(row => row.kind !== "local").map((row): CollationChoice => row.kind === "conflict"
      ? { locationId: row.locationId, choice: "manual", text: "有效站点" }
      : { locationId: row.locationId, choice: "return", returnId: required(row.returns.find(source => source.changed)).returnId });
    const merged = collateManuscripts({ ...request, choices });
    expect(merged.complete).toBe(true);
    expect(merged.edits).toEqual([{ blockId: "passage", text: "两类。有效站点记录。共同后缀。第一组均值。补充总体说明。本地末尾。" + token }]);
    expect(() => collateManuscripts({ ...request, choices: [...choices, required(choices[0])] })).toThrow();
    expect(() => collateManuscripts({ ...request, choices, local: draft(targetText.replace("原记录", "本地记录"), "next") })).toThrow();
  });

  it("exposes original, target, returned and local wording independently, guarding reference edits and missing correspondence", () => {
    const baseline = draft(targetText.replace("原记录", "旧记录"), "prior");
    const request = { baseline, target, local: target, returns: [returned("alpha", targetText)], choices: [] };
    const location = required(collateManuscripts(request).locations[0]);
    expect(location).toMatchObject({ kind: "unchanged", baselineText: "旧", targetText: "原", localText: "原" });
    expect(collateManuscripts({ ...request, choices: [{ locationId: location.locationId, choice: "baseline" }] }).edits[0]?.text)
      .toBe(baseline.sections[0]?.blocks[0]?.text);
    const bad = { ...request, returns: [returned("alpha", targetText.replace(token, "图 9"))] };
    const problem = required(collateManuscripts(bad).locations.find(row => row.reason === "protected"));
    expect(problem.kind).toBe("conflict");
    expect(() => collateManuscripts({ ...bad, choices: [{ locationId: problem.locationId, choice: "return", returnId: "alpha" }] })).toThrow();
    expect(collateManuscripts({ ...request, returns: [first, { returnId: "beta", blocks: [] }] }).locations[0]?.reason).toBe("unmapped");
    expect(() => collateManuscripts({ ...request, target: { ...target, manuscriptId: "another" } })).toThrow();
  });
  it("does not infer an edit from a missing, unlocated or ambiguously removed repeated passage", () => {
    const source = draft("记录一。记录一。", "repeat");
    const request = { baseline: source, target: source, local: source, choices: [] };
    const ambiguous = collateManuscripts({ ...request, returns: [returned("alpha", "记录一。")] });
    expect(ambiguous.locations[0]?.reason).toBe("ambiguous");
    for (const status of ["unknown", "removed"] as const) {
      const returns = [{ returnId: "alpha", blocks: [{ blockId: "passage", text: "", status }] }];
      const pending = collateManuscripts({ ...request, returns });
      expect(pending.locations[0]).toMatchObject({ reason: "unmapped", returns: [{ status }] });
      expect(pending.complete).toBe(false);
      const locationId = required(pending.locations[0]).locationId;
      const kept = collateManuscripts({ ...request, returns, choices: [{ locationId, choice: "local" }] });
      expect(kept).toMatchObject({ complete: true, edits: [] });
    }
  });
  it("requires explicit conflict choices for same-position insertions and overlapping deletion vs replacement", () => {
    const source = draft("甲组原始观测。", "conflict");
    const request = { baseline: source, target: source, local: source, choices: [] };
    for (const [alpha, beta] of [["甲组有原始观测。", "甲组仅有原始观测。"], ["甲组观测。", "甲组有效观测。"]] as const) {
      const returns = [returned("alpha", alpha), returned("beta", beta)];
      const pending = collateManuscripts({ ...request, returns });
      expect(pending.locations).toMatchObject([{ kind: "conflict", reason: "overlap" }]);
      const locationId = required(pending.locations[0]).locationId;
      expect(collateManuscripts({ ...request, returns, choices: [{ locationId, choice: "return", returnId: "beta" }] }).edits[0]?.text)
        .toBe(beta);
    }
  });
  it("keeps one dense Chinese rewrite together, with a separate sentence appended after the local wording", () => {
    const first = "第2版甲组只有观测表第4条记录，值为50。";
    const second = "第3版保留第4条，均值为40。";
    const one = "按第 2 版对照表分组时，甲组仅含站点 C 的第 4 条观测，数值为 50。";
    const two = "第 2 版对照表中，观测表的第 4 条记录是甲组唯一的有效观测，均值为 50。";
    const localSentence = "第 3 版增加站点 B，甲组的两条记录均值为 40。";
    const extra = "两次运行的总体均值相同。";
    const baseline = draft(first + second, "baseline");
    const request = { baseline, target: baseline, local: draft(first + localSentence, "working"),
      returns: [returned("alpha", one + second), returned("beta", two + second + extra)] };
    const proposal = collateManuscripts({ ...request, choices: [] });
    expect(proposal.locations.filter(row => row.kind === "conflict")).toMatchObject([
      { targetText: first, returns: [{ text: one }, { text: two }] },
    ]);
    const choices = proposal.locations.filter(row => row.kind !== "local").map((row): CollationChoice =>
      ({ locationId: row.locationId, choice: "return", returnId: row.kind === "conflict" ? "alpha" : "beta" }));
    expect(collateManuscripts({ ...request, choices }).edits[0]?.text).toBe(one + localSentence + extra);
  });
});
