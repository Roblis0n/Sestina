import { expect, it } from "vitest";
import { compareReferenceGroupValues, referenceGroupMappingApplied } from "../../packages/core/src/kernel-manuscript-executed-method-evidence.js";
import { csvRecordStartLines } from "../../packages/core/src/kernel-manuscript-mapping-basis.js";

it("counts every mapping difference while bounding the preview", () => {
  const original = [{ site: "A", group: "甲" }, { site: "B", group: "乙" }];
  const expanded = [
    { site: "A", group: "甲" },
    { site: "B", group: "丙" },
    { site: "X".repeat(129), group: "甲".repeat(129) },
    ...Array.from({ length: 51 }, (_, index) => ({ site: `N${index}`, group: "甲" })),
  ];
  const result = compareReferenceGroupValues(original, expanded, "site", "group");
  expect(result.changesCount).toBe(53);
  expect(result.changes).toHaveLength(50);
  expect(result.changesTruncated).toBe(true);
  expect(result.changes[0]).toEqual({ key: "B", before: "乙", after: "丙", truncated: false });
  expect(result.changes[1]).toEqual({ key: "X".repeat(128), before: null, after: "甲".repeat(128), truncated: true });
});

it("describes a mapping as applied only when a retained observation actually uses that group", () => {
  const rows = [{ observationRecord: 3, referenceRecord: 4, status: "matched" as const, key: "B", attachedValues: ["甲"] }];
  expect(referenceGroupMappingApplied(rows, [{ sourceRecord: 3, group: "甲" }], "B", "甲", 0)).toBe(true);
  expect(referenceGroupMappingApplied(rows, [{ sourceRecord: 3, group: "甲" }], "C", "甲", 0)).toBe(false);
  expect(referenceGroupMappingApplied(rows, [], "B", "甲", 0)).toBe(false);
  expect(referenceGroupMappingApplied(rows, [{ sourceRecord: 3, group: null }], "B", "甲", 0)).toBe(false);
});

it("distinguishes an added mapping used by an observation from an unused added mapping", () => {
  const previous = [{ site: "A", group: "甲" }];
  const current = [...previous, { site: "B", group: "甲" }, { site: "Z", group: "甲" }];
  const changes = compareReferenceGroupValues(previous, current, "site", "group");
  expect(changes.changes).toEqual([
    { key: "B", before: null, after: "甲", truncated: false },
    { key: "Z", before: null, after: "甲", truncated: false },
  ]);
  const rows = [{ observationRecord: 3, referenceRecord: 2, status: "matched" as const, key: "B", attachedValues: ["甲"] }];
  const retained = [{ sourceRecord: 3, group: "甲" }];
  expect(referenceGroupMappingApplied(rows, retained, "B", "甲", 0)).toBe(true);
  expect(referenceGroupMappingApplied(rows, retained, "Z", "甲", 0)).toBe(false);
});

it("reports the physical CSV start line for logical records with quoted newlines", () => {
  const csv = '\uFEFFsite,value\r\n"A\nx",10\r\n"B ""east""",30\r\n';
  const expected = { columns: ["site", "value"], rows: [{ site: "A\nx", value: "10" }, { site: 'B "east"', value: "30" }] };
  expect(csvRecordStartLines(csv, expected)).toEqual([1, 2, 4]);
  expect(csvRecordStartLines(csv, { ...expected, rows: expected.rows.slice(0, 1) })).toEqual([]);
});
