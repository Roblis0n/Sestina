import { expect, it } from "vitest";
import { resultsTableMarkdown, type ResultsNumericBinding } from "@sestina/research";
import { paperFigureChanges, reviewedCorrectionSentences } from "../../packages/core/src/kernel-paper-evidence.js";
import { paperDecisions } from "../../packages/core/src/kernel-paper-revision.js";

it("keeps individual block decisions and cross references intact, including the obsolete method removal", () => {
  const links = "[[sestina:table:tab]]与[[sestina:figure:fig]]";
  const text = links + "显示甲组仅 C 计入。";
  const blocks: Parameters<typeof paperDecisions>[0] = [
    { blockId: "legacy", kind: "methods", section: "methods", title: "方法", before: "旧运行", proposed: "", action: "remove", editable: false },
    { blockId: "body", kind: "prose", section: "results", title: "结果", before: links + "原结论。", proposed: "", action: "edit", editable: true },
    { blockId: "merge", kind: "prose", section: "results", title: "结果", before: "合稿内容", proposed: "合稿内容", action: "retain", editable: false },
  ];
  const evidence = [{ id: "new", scope: "direct", kind: "group", label: "甲", group: "甲", reason: "确认计入记录" }] as const;
  const edit = { blockId: "body", action: "edit", text, reviews: [
    { start: 0, end: text.length, text, confirmed: true, evidenceIds: ["new"], reason: "核对实际记录" },
  ] };
  const keep = { blockId: "merge", action: "retain" };
  const remove = { blockId: "legacy", action: "remove" };
  const check = (...choices: unknown[]) => paperDecisions(blocks, choices, [...evidence]);
  expect(check(edit, keep).ready).toBe(false);
  expect(check(edit, keep, remove).ready).toBe(true);
  expect(() => check(edit, { ...keep, text: "整章覆盖" }, remove)).toThrow("manuscript_scope_violation");
  expect(() => check(edit, keep, { ...remove, action: "retain" })).toThrow("manuscript_scope_violation");
  const historical = { ...remove, action: "historical" };
  expect(check(edit, keep, historical).choices).toEqual([historical, { blockId: "body", action: "edit" }, keep]);
  expect(() => check(edit, keep, { ...historical, text: "新结果" })).toThrow("manuscript_scope_violation");
  expect(() => check({ blockId: "body", action: "historical" }, keep, remove)).toThrow("manuscript_scope_violation");
  expect(() => check(edit, { ...keep, action: "historical" }, remove)).toThrow("manuscript_scope_violation");
  expect(() => check({ ...edit, text: "删除交叉引用。" }, keep, remove)).toThrow("manuscript_scope_violation");
});

it("labels the count as valid observations while preserving frozen local Results Markdown", () => {
  const count: ResultsNumericBinding = {
    id: "count", sourceId: "source", metric: "nonmissingRows", fieldPath: "nonmissingRows",
    rawValue: 4, displayValue: "4", displayRule: "integer", group: null, denominator: null,
    variable: "reading", meaning: null, unit: "records", observationUnit: "visit", sampleUnit: "station",
    sampleDefinition: "Retained records with observed values",
    methodConditions: { methodId: "descriptive-statistics", methodVersion: "2.0.0", missing: "exclude_value_keep_record", duplicates: "keep_all" },
  };
  const legacy = resultsTableMarkdown([count], [], "descriptive-local/1");
  const corrected = resultsTableMarkdown([count], [], "descriptive-records/1");
  expect(legacy).toContain("有效样本数 / Valid n");
  expect(corrected).toEqual(legacy.replace("有效样本数 / Valid n", "有效观测数 / Valid observations"));
});

it("shows both replacements, preserving the distinction between no usable values and a group absent from a side", () => {
  const value = (mean: number, effectiveRows: number) => ({ mean, effectiveRows, reason: null });
  const absent = { mean: null, effectiveRows: 0, reason: "group_absent" } as const;
  const missing = { mean: null, effectiveRows: 0, reason: "no_valid_values" } as const;
  const groups = [{ identity: { kind: "missing" }, label: "缺失" }, { identity: { kind: "value", value: "甲" }, label: "甲" }] as const;
  const original = [
    { kind: "group", group: "甲", before: value(50, 1), after: value(40, 2) },
    { kind: "missing", group: null, before: value(30, 1), after: absent },
  ] as const;
  const corrected = [
    { kind: "group", group: "甲", before: value(50, 1), after: value(50, 1) },
    { kind: "missing", group: null, before: missing, after: absent },
  ] as const;
  const rows = paperFigureChanges(groups, original, corrected);
  expect(rows).toMatchObject([
    { label: "缺失", before: { old: { mean: 30 } }, after: { old: { mean: null, effectiveRows: 0, state: "no_valid_values" }, new: { mean: null, state: "group_absent" } } },
    { label: "甲", before: { new: { mean: 40, effectiveRows: 2 } }, after: { old: { mean: 50 }, new: { mean: 50, effectiveRows: 1 } } },
  ]);
  expect(() => paperFigureChanges(groups, original, corrected.slice(1))).toThrow("result_unproven");
});

it("requires fresh author decisions on every sentence, including unchanged words with replaced evidence", () => {
  const evidence = [{ id: "evidence", scope: "direct" as const }];
  const first = { start: 0, end: 2, text: "甲。", confirmed: true, reason: "复算", evidenceIds: ["evidence"] };
  const text = "甲。乙。";
  expect(reviewedCorrectionSentences(text, [first], evidence).map(row => row.reviewed)).toEqual([true, false]);
  expect(() => reviewedCorrectionSentences(text, [{ ...first, evidenceIds: ["old"] }], evidence)).toThrow("manuscript_binding_changed");
  expect(() => reviewedCorrectionSentences("甲乙。", [first], evidence)).toThrow("manuscript_binding_changed");
});
