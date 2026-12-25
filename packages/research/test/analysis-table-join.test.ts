import { describe, expect, it } from "vitest";
import { parseAnalysisRecords, planAnalysisTableJoin } from "../src/index.js";

const rule = {
  observationKey: "site",
  referenceKey: "lookup",
  columns: [{ referenceColumn: "label", outputColumn: "group" }],
};

describe("CSV analysis table join", () => {
  it("keeps all observation records in order, with exact matching and full counts", () => {
    const joined = planAnalysisTableJoin(
      "site,value\n01,10\n01,14\n1,30\n99,50\n,70\n",
      "lookup,label\n01,alpha\n1,beta\n77,gamma\n",
      rule,
    );

    expect(joined.status).toBe("ready");
    expect(joined.counts).toEqual({
      observationRows: 5,
      referenceRows: 3,
      matchedRows: 3,
      unmatchedRows: 1,
      emptyKeyRows: 1,
      unusedReferenceRows: 1,
    });
    expect(joined.rows).toEqual([
      { observationRecord: 1, referenceRecord: 1, status: "matched", key: "01", attachedValues: ["alpha"] },
      { observationRecord: 2, referenceRecord: 1, status: "matched", key: "01", attachedValues: ["alpha"] },
      { observationRecord: 3, referenceRecord: 2, status: "matched", key: "1", attachedValues: ["beta"] },
      { observationRecord: 4, referenceRecord: null, status: "unmatched", key: "99", attachedValues: null },
      { observationRecord: 5, referenceRecord: null, status: "empty_key", key: "", attachedValues: null },
    ]);
    if (joined.outputCsv === null) throw new Error("Expected joined CSV");
    expect(parseAnalysisRecords(joined.outputCsv, "csv")).toEqual([
      { site: "01", value: "10", group: "alpha" },
      { site: "01", value: "14", group: "alpha" },
      { site: "1", value: "30", group: "beta" },
      { site: "99", value: "50", group: "" },
      { site: "", value: "70", group: "" },
    ]);
  });

  it("distinguishes exact white space and Unicode, and round-trips quoted cells", () => {
    const joined = planAnalysisTableJoin(
      'site,value\r\n" 01",10\r\n"a,b\r\nc",14\r\n"",50\r\n" ",60\r\ne\u0301,70\r\n',
      'lookup,label,note\r\n01,alpha,x\r\n"a,b\r\nc","A ""quoted"",\r\nvalue",note\r\n" ",,\r\n,do-not-attach,x\r\n\u00e9,beta,y\r\n',
      {
        ...rule,
        columns: [...rule.columns, { referenceColumn: "note", outputColumn: "note" }],
      },
    );

    expect(joined.status).toBe("ready");
    expect(joined.rows.map((row) => row.status)).toEqual([
      "unmatched", "matched", "empty_key", "matched_empty_value", "unmatched",
    ]);
    expect(joined.rows[3]?.attachedValues).toEqual(["", ""]);
    expect(joined.counts).toMatchObject({
      matchedRows: 2, unmatchedRows: 2, emptyKeyRows: 1, unusedReferenceRows: 3,
    });
    expect(joined.reference[1]).toEqual({ lookup: "a,b\r\nc", label: 'A "quoted",\r\nvalue', note: "note" });
    if (joined.outputCsv === null) throw new Error("Expected joined CSV");
    expect(parseAnalysisRecords(joined.outputCsv, "csv")[1]).toEqual({
      site: "a,b\r\nc", value: "14", group: 'A "quoted",\r\nvalue', note: "note",
    });
  });

  it("lists all conflicting reference records, even for keys with no observations", () => {
    const joined = planAnalysisTableJoin(
      "site,value\n01,10\n1,30\n,50\n",
      'lookup,label\n01,alpha\n,empty\n77,beta\n01,alpha\n77,gamma\n1,delta\n,empty\n01,epsilon\n',
      rule,
    );

    expect(joined.status).toBe("conflict");
    expect(joined.outputCsv).toBeNull();
    expect(joined.conflicts).toEqual([
      { key: "01", referenceRecords: [1, 4, 8] },
      { key: "77", referenceRecords: [3, 5] },
    ]);
    expect(joined.rows[0]).toMatchObject({ status: "duplicate_reference_key", referenceRecord: null });
    expect(joined.rows[2]).toMatchObject({ status: "empty_key", referenceRecord: null });
  });

  it("requires explicit names for collisions and rejects invalid source columns", () => {
    const join = (columns: { referenceColumn: string; outputColumn: string }[]) =>
      planAnalysisTableJoin("site,value\n01,10\n", "lookup,label\n01,alpha\n", { ...rule, columns });

    expect(() => join([{ referenceColumn: "label", outputColumn: "value" }])).toThrow("output_column_collision");
    expect(() => join([...rule.columns, ...rule.columns])).toThrow("output_column_collision");
    expect(() => join([{ referenceColumn: "missing", outputColumn: "group" }])).toThrow("reference_column_missing");
    expect(() => join([{ referenceColumn: "label", outputColumn: " " }])).toThrow("invalid_output_column");
    expect(() => planAnalysisTableJoin("site,site\n01,10\n", "lookup,label\n01,alpha\n", rule))
      .toThrow("invalid_dataset");
  });

  it("retains the complete summary when repeated attachments exceed the execution input limit", () => {
    const joined = planAnalysisTableJoin(
      `site,value\n${"01,10\n".repeat(6)}`,
      `lookup,label\n01,${"x".repeat(400_000)}\n`,
      rule,
    );

    expect(joined.status).toBe("output_limit_exceeded");
    expect(joined.outputCsv).toBeNull();
    expect(joined.counts).toMatchObject({ observationRows: 6, matchedRows: 6 });
    expect(joined.rows).toHaveLength(6);
  });
});
