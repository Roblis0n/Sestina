import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import {
  analysisExecutionIdentity,
  analysisGeneratedCodeDigestMatches,
  computeAnalysisStatistics,
  createAnalysisNotebook,
  createAnalysisPythonScript,
  createIsolatedAnalysisCode,
  inspectAnalysisNotebook,
  parseAnalysisDataset,
  parseAnalysisMethod,
  previewAnalysisData,
  prepareAnalysisData,
  analysisStatisticsMatch,
  transitionAnalysisJob,
} from "@sestina/research";
import {
  analysisBackendCapabilities,
  runTrustedAnalysis,
} from "@sestina/application";

const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
} as const;
// Only data enter the product; expected values stay in test assertions.
const rows = [
  { subject: "s1", group: "A", value: 2 },
  { subject: "s2", group: "A", value: 4 },
  { subject: "s3", group: "A", value: null },
  { subject: "s4", group: "B", value: 10 },
  { subject: "s4", group: "B", value: 10 },
  { subject: "s5", group: "B", value: 20 },
];

describe("W20 trusted statistics and reproducible analysis", () => {
  it("recognizes only current or frozen generated v2 code digests", () => {
    const v2 = parseAnalysisMethod({
      ...method,
      version: "2.0.0",
      duplicates: "keep_all",
      variables: { subject: null, group: null, value: "score" },
      preparation: {
        version: "1.0.0",
        numericConversion: "strict_decimal",
        missingMarkers: { score: ["NA"] },
        dictionary: { valueMeaning: null, unit: null, observationUnit: null, sampleUnit: null },
      },
    });
    if (v2.version !== "2.0.0") throw new Error("Expected v2 analysis method");
    const replaceExactlyOnce = (source: string, before: string, after: string) => {
      expect(source.indexOf(before)).toBeGreaterThanOrEqual(0);
      expect(source.indexOf(before)).toBe(source.lastIndexOf(before));
      return source.replace(before, after);
    };
    const current = createAnalysisPythonScript(v2),
      currentIsolated = createIsolatedAnalysisCode(v2),
      historical = replaceExactlyOnce(
        replaceExactlyOnce(
          current,
          "median = ordered[middle] if n % 2 else (ordered[middle - 1] + ordered[middle]) / 2",
          "median = ordered[middle] if n % 2 else ordered[middle - 1] / 2 + ordered[middle] / 2",
        ),
        "            anchor = values[0]\n            scale = max(abs(value - anchor) for value in values)\n            if scale == 0:\n                sd = 0.0\n            else:\n                offsets = [(value - anchor) / scale for value in values]\n                mean_offset = 0.0\n                for value in offsets: mean_offset += value / n\n                squared = compensation = 0.0\n                for value in offsets:\n                    term = (value - mean_offset) ** 2 - compensation\n                    next_value = squared + term\n                    compensation = (next_value - squared) - term\n                    squared = next_value\n                sd = scale * math.sqrt(max(0.0, squared / (n - 1)))",
          "            mean_term = 0.0\n            for value in values: mean_term += value / n\n            squared = compensation = 0.0\n            for value in values:\n                term = (value - mean_term) ** 2 - compensation\n                next_value = squared + term\n                compensation = (next_value - squared) - term\n                squared = next_value\n            sd = math.sqrt(max(0.0, squared / (n - 1)))",
        ),
        digest = (code: string) => createHash("sha256").update(code, "utf8").digest("hex"),
      historicalIsolated = historical.replace('open(sys.argv[2], "x",', 'open(sys.argv[2], "w",');
    expect(digest(historical)).toBe("b22d976cb5697363f93412f770426534ca7a6b15dcc61f3132efc5066f9b1786");
    expect(analysisGeneratedCodeDigestMatches(v2, digest(current), false)).toBe(true);
    expect(analysisGeneratedCodeDigestMatches(v2, digest(currentIsolated), true)).toBe(true);
    expect(analysisGeneratedCodeDigestMatches(v2, digest(historical), false)).toBe(true);
    expect(analysisGeneratedCodeDigestMatches(v2, digest(historicalIsolated), true)).toBe(true);
    expect(analysisGeneratedCodeDigestMatches(v2, digest(`${historical}# changed`), false)).toBe(false);
    const currentV1 = createAnalysisPythonScript(method);
    expect(analysisGeneratedCodeDigestMatches(method, digest(currentV1), false)).toBe(true);
    expect(analysisGeneratedCodeDigestMatches(method, digest(`${currentV1}# changed`), false)).toBe(false);
  });

  it("calculates versioned descriptive statistics with explicit ungrouped and undefined metrics", () => {
    const v2 = parseAnalysisMethod({
      ...method,
      version: "2.0.0",
      variables: { subject: "participant", group: null, value: "score" },
      preparation: {
        version: "1.0.0",
        numericConversion: "strict_decimal",
        missingMarkers: { score: ["NA", "missing"] },
        dictionary: {
          valueMeaning: null,
          unit: null,
          observationUnit: "measurement occasion",
          sampleUnit: null,
        },
      },
    });
    const input = JSON.stringify([
      { participant: "p1", score: "1" },
      { participant: "p2", score: "2" },
      { participant: "p3", score: "8" },
      { participant: "p4", score: "NA" },
    ]);
    const data = parseAnalysisDataset(input, "json", v2);
    const stats = computeAnalysisStatistics(data, v2);
    expect(stats).toMatchObject({
      methodVersion: "2.0.0",
      inputRows: 4,
      uniqueRows: 4,
      missingValueRows: 1,
      nonmissingRows: 3,
      sum: 11,
      mean: 11 / 3,
      minimum: 1,
      maximum: 8,
      median: 2,
      undefinedMetrics: {},
      groups: [],
    });
    expect(stats.sampleStandardDeviation).toBeCloseTo(Math.sqrt(43 / 3), 14);
    expect(analysisStatisticsMatch({...stats, sampleStandardDeviation:(stats.sampleStandardDeviation ?? 0)+Number.EPSILON},stats,v2)).toBe(true);
    expect(analysisStatisticsMatch({...stats, sum:stats.sum+1e-12},stats,v2)).toBe(false);
    expect(analysisStatisticsMatch({...stats, sampleStandardDeviation:(stats.sampleStandardDeviation ?? 0)+1e-12},stats,v2)).toBe(false);
    expect(analysisStatisticsMatch({...stats, sampleStandardDeviation:JSON.parse("1e999") as number},stats,v2)).toBe(false);
    const one = computeAnalysisStatistics(
      parseAnalysisDataset(
        JSON.stringify([{ participant: "p1", score: "-7" }]),
        "json",
        v2,
      ),
      v2,
    );
    expect(one).toMatchObject({
      minimum: -7,
      maximum: -7,
      median: -7,
      sampleStandardDeviation: null,
      undefinedMetrics: {
        sampleStandardDeviation: "requires_at_least_two_values",
      },
    });
  });

  it("applies field-scoped missing markers and rejects unmarked malformed numeric values with row location", () => {
    const v2 = parseAnalysisMethod({
      ...method,
      version: "2.0.0",
      variables: { subject: null, group: "arm", value: "score" },
      duplicates: "keep_all",
      preparation: {
        version: "1.0.0",
        numericConversion: "strict_decimal",
        missingMarkers: { score: ["NA"], arm: ["-"] },
        dictionary: {
          valueMeaning: "response score",
          unit: "points",
          observationUnit: "record",
          sampleUnit: "participant",
        },
      },
    });
    expect(
      computeAnalysisStatistics(
        parseAnalysisDataset(
          JSON.stringify([
            { arm: "A", score: "NA" },
            { arm: "-", score: "2.5" },
            { arm: "B", score: "3.5" },
          ]),
          "json",
          v2,
        ),
        v2,
      ),
    ).toMatchObject({
      inputRows: 3,
      uniqueRows: 3,
      duplicateRows: 0,
      missingValueRows: 1,
      nonmissingRows: 2,
      groups: [
        { group: "A", missingValueRows: 1, nonmissingRows: 0, minimum: null },
        { group: null, missingValueRows: 0, nonmissingRows: 1, minimum: 2.5 },
        { group: "B", missingValueRows: 0, nonmissingRows: 1, minimum: 3.5 },
      ],
    });
    expect(() =>
      parseAnalysisDataset(
        JSON.stringify([{ arm: "A", score: "typo" }]),
        "json",
        v2,
      ),
    ).toThrow(/record 1.*score/i);
  });

  it("defines v2 empty, constant, negative, and finite-boundary metric behavior", () => {
    const v2 = parseAnalysisMethod({
      ...method, version:"2.0.0", variables:{subject:null,group:null,value:"score"}, duplicates:"keep_all",
      preparation:{version:"1.0.0",numericConversion:"strict_decimal",missingMarkers:{score:["NA"]},dictionary:{valueMeaning:null,unit:null,observationUnit:null,sampleUnit:null}},
    });
    const empty = computeAnalysisStatistics(parseAnalysisDataset("score\r\n","csv",v2),v2);
    expect(empty).toMatchObject({minimum:null,maximum:null,median:null,sampleStandardDeviation:null,undefinedMetrics:{minimum:"no_valid_values",maximum:"no_valid_values",median:"no_valid_values",sampleStandardDeviation:"no_valid_values"}});
    const constant = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify([{score:"-4"},{score:"-4"}]),"json",v2),v2);
    expect(constant).toMatchObject({minimum:-4,maximum:-4,median:-4,sampleStandardDeviation:0,undefinedMetrics:{}});
    const repeatedConstant = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify(Array.from({length:6},()=>({score:"0.1"}))),"json",v2),v2);
    expect(repeatedConstant.sampleStandardDeviation).toBe(0);
    const bounds = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify([{score:"-1000000000"},{score:"1000000000"}]),"json",v2),v2);
    expect(bounds).toMatchObject({minimum:-1000000000,maximum:1000000000,median:0,sampleStandardDeviation:Math.sqrt(2e18)});
    const subnormalPair = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify([{score:Number.MIN_VALUE},{score:Number.MIN_VALUE}]),"json",v2),v2);
    expect(subnormalPair.median).toBe(Number.MIN_VALUE);
    expect(subnormalPair.sampleStandardDeviation).toBe(0);
    const adjacentSubnormals = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify([{score:Number.MIN_VALUE},{score:2 * Number.MIN_VALUE}]),"json",v2),v2);
    expect(adjacentSubnormals.median).toBe(2 * Number.MIN_VALUE);
    const tinySpread = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify([{score:-1e-200},{score:1e-200}]),"json",v2),v2);
    expect(tinySpread.median).toBe(0);
    expect(tinySpread.sampleStandardDeviation).toBe(Math.SQRT2 * 1e-200);
    expect(analysisStatisticsMatch({...tinySpread,sampleStandardDeviation:0},tinySpread,v2)).toBe(false);
    const allMissing = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify([{score:"NA"},{score:null}]),"json",v2),v2);
    expect(allMissing).toMatchObject({nonmissingRows:0,mean:null,minimum:null,maximum:null,median:null,sampleStandardDeviation:null,undefinedMetrics:{minimum:"no_valid_values",maximum:"no_valid_values",median:"no_valid_values",sampleStandardDeviation:"no_valid_values"}});
  });

  it("profiles the complete source while bounding samples, anomalies, and duplicate candidates", () => {
    const source = `arm,score
A,1
A,1
B,NA
C,bad
`;
    const preview = previewAnalysisData(source, "csv");
    expect(preview).toMatchObject({
      status: "ready",
      readStatus: "complete",
      inputRows: 4,
      duplicateCandidateCount: 1,
      duplicateCandidates: [{ firstRecord: 1, duplicateRecord: 2, kind: "exact_row" }],
      columns: [
        { name: "arm", observedType: "string", missingRows: 0, numericRows: 0, invalidNumericRows: 4 },
        { name: "score", observedType: "string", missingRows: 0, numericRows: 2, invalidNumericRows: 2 },
      ],
    });
    expect(preview.sampleRows).toHaveLength(4);
    expect(preview.issues.some((issue) => issue.kind === "invalid_numeric" && issue.field === "score" && issue.sourceRecord === 4)).toBe(true);
    expect(previewAnalysisData("{broken", "json")).toMatchObject({ status:"invalid", reason:"malformed_syntax", readStatus:"incomplete", inputRows:null });
  });

  it("preserves empty CSV headers, separates source failures from missing cells, and retains missing subjects", () => {
    const emptyCsv = previewAnalysisData("person,arm,score\r\n", "csv");
    expect(emptyCsv).toMatchObject({
      status: "ready",
      readStatus: "complete",
      inputRows: 0,
      columns: [
        { name: "person", observedType: "empty", missingRows: 0 },
        { name: "arm", observedType: "empty", missingRows: 0 },
        { name: "score", observedType: "empty", missingRows: 0 },
      ],
    });
    const emptyMethod = parseAnalysisMethod({
      ...method,
      version: "2.0.0",
      variables: { subject: "person", group: null, value: "score" },
      duplicates: "subject_group_value_keep_first",
      preparation: {
        version: "1.0.0",
        numericConversion: "strict_decimal",
        missingMarkers: { score: ["NA"] },
        dictionary: {
          valueMeaning: null,
          unit: null,
          observationUnit: null,
          sampleUnit: null,
        },
      },
    });
    expect(prepareAnalysisData("person,score\r\n", "csv", emptyMethod)).toMatchObject({
      status: "ready",
      counts: { originalRecords: 0, retainedRecords: 0 },
    });
    expect(prepareAnalysisData("other,score\r\n", "csv", emptyMethod)).toMatchObject({
      status: "invalid",
      failureLocations: [{ sourceRecord: 1, field: "person" }],
    });

    const duplicateMethod = parseAnalysisMethod({
      ...emptyMethod,
      variables: { subject: "person", group: null, value: "score" },
    });
    const missingIdSource = JSON.stringify([
      { person: null, score: "2.5" },
      { person: "", score: "2.5" },
      { person: "p1", score: "2.5" },
      { person: "p1", score: "2.5" },
    ]);
    const prepared = prepareAnalysisData(missingIdSource, "json", duplicateMethod);
    expect(prepared).toMatchObject({
      status: "ready",
      counts: { originalRecords: 4, retainedRecords: 3, excludedDuplicateRecords: 1 },
      retainedRows: [
        { preparedRecord: 1, sourceRecord: 1, subject: null, value: 2.5 },
        { preparedRecord: 2, sourceRecord: 2, subject: null, value: 2.5 },
        { preparedRecord: 3, sourceRecord: 3, subject: "p1", value: 2.5 },
      ],
      excludedDuplicates: [{ sourceRecord: 4, firstSourceRecord: 3 }],
    });

    const ordinaryMissing = previewAnalysisData("person,score\np1,\np2,2.5\n", "csv");
    expect(ordinaryMissing).toMatchObject({ status: "ready", readStatus: "complete", inputRows: 2 });
    expect(ordinaryMissing.issues).toContainEqual({
      sourceRecord: 1,
      field: "score",
      kind: "ordinary_missing",
      value: "",
    });
    expect(previewAnalysisData("{broken", "json")).toMatchObject({
      status: "invalid",
      reason: "malformed_syntax",
      readStatus: "incomplete",
      inputRows: null,
    });
    expect(previewAnalysisData('person,score\n"p1,2.5', "csv")).toMatchObject({
      status: "invalid",
      reason: "malformed_syntax",
      readStatus: "incomplete",
      inputRows: null,
    });
    expect(previewAnalysisData("x".repeat(2_097_153), "csv")).toMatchObject({
      status: "input_limit_exceeded",
      reason: "input_limit_exceeded",
      readStatus: "incomplete",
      inputRows: null,
    });
  });

  it("keeps the historical v1 output comparison exact", () => {
    const data = parseAnalysisDataset(JSON.stringify(rows), "json", method);
    const expected = computeAnalysisStatistics(data, method);
    expect(analysisStatisticsMatch(expected, expected, method)).toBe(true);
    expect(analysisStatisticsMatch({...expected, sum:expected.sum + 1e-12}, expected, method)).toBe(false);
  });

  it("freezes preparation source, rules, retained rows, and exact duplicate exclusions", () => {
    const v2 = parseAnalysisMethod({
      ...method, version:"2.0.0", variables:{subject:"person",group:null,value:"score"},
      preparation:{version:"1.0.0",numericConversion:"strict_decimal",missingMarkers:{score:["NA"]},dictionary:{valueMeaning:null,unit:null,observationUnit:null,sampleUnit:null}},
    });
    if (v2.version !== "2.0.0") throw new Error("Expected v2 analysis method");
    const source = JSON.stringify([{person:"p1",score:"2"},{person:"p1",score:"2"},{person:"p2",score:"NA"}]);
    const prepared = prepareAnalysisData(source,"json",v2);
    expect(prepared).toMatchObject({
      status:"ready",
      counts:{originalRecords:3,retainedRecords:2,excludedDuplicateRecords:1,retainedValidValues:1,retainedMissingValues:1},
      excludedDuplicates:[{sourceRecord:2,firstSourceRecord:1}],
      retainedRows:[{preparedRecord:1,sourceRecord:1,subject:"p1",group:null,value:2},{preparedRecord:2,sourceRecord:3,subject:"p2",group:null,value:null}],
    });
    expect(prepared.snapshotDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(prepared.confirmationDigest).toMatch(/^[a-f0-9]{64}$/);
    const changed = prepareAnalysisData(source,"json",parseAnalysisMethod({...v2,preparation:{...v2.preparation,missingMarkers:{score:["NA","-"]}}}));
    expect(changed.confirmationDigest).not.toBe(prepared.confirmationDigest);
    const invalid = prepareAnalysisData(JSON.stringify([{person:"p1",score:"typo"}]),"json",v2);
    expect(invalid).toMatchObject({status:"invalid",failureLocations:[{sourceRecord:1,field:"score",reason:"invalid_dataset"}]});
  });

  it("W20-T01 computes the hand-calculated sample and a changed-input counterexample", async () => {
    const result = await runTrustedAnalysis({
      text: JSON.stringify(rows),
      format: "json",
      method,
    });
    expect(result.status).toBe("completed");
    expect(result.statistics).toMatchObject({
      inputRows: 6,
      uniqueRows: 5,
      duplicateRows: 1,
      missingValueRows: 1,
      nonmissingRows: 4,
      sum: 36,
      mean: 9,
      groups: [
        { group: "A", uniqueRows: 3, nonmissingRows: 2, sum: 6, mean: 3 },
        { group: "B", uniqueRows: 2, nonmissingRows: 2, sum: 30, mean: 15 },
      ],
    });
    const changed = rows.map((row, index) =>
      index === 5 ? { ...row, value: 40 } : row,
    );
    const counterexample = await runTrustedAnalysis({
      text: JSON.stringify(changed),
      format: "json",
      method,
    });
    if (!counterexample.statistics || "ols" in counterexample.statistics) throw Error("expected_descriptive_statistics");
    expect(counterexample.statistics.sum).toBe(56);
    expect(counterexample.statistics.mean).toBe(14);
    expect(counterexample.outputDigest).not.toBe(result.outputDigest);
  });

  it("accepts explicit variable mappings and RFC-style quoted CSV without silently discarding invalid values", () => {
    const configured = parseAnalysisMethod({
      ...method,
      variables: { subject: "person", group: "cohort", value: "score" },
    });
    const data = parseAnalysisDataset(
      'person,cohort,score\r\n"s,1","A",2\r\ns2,A,\r\ns3,B,10\r\n',
      "csv",
      configured,
    );
    expect(computeAnalysisStatistics(data, configured)).toMatchObject({
      inputRows: 3,
      missingValueRows: 1,
      sum: 12,
      mean: 6,
    });
    expect(() =>
      parseAnalysisDataset(
        "person,cohort,score\ns1,A,garbage",
        "csv",
        configured,
      ),
    ).toThrow();
    expect(() =>
      parseAnalysisDataset('person,cohort,score\n"s1,A,2', "csv", configured),
    ).toThrow();
    expect(() =>
      parseAnalysisDataset("person,cohort,cohort\ns1,A,2", "csv", configured),
    ).toThrow();
    expect(() =>
      parseAnalysisDataset('[{"subject":"s1","group":"A"}]', "json", method),
    ).toThrow();
  });

  it("keeps empty means null, bounds values, and exposes duplicate policy changes", () => {
    expect(
      computeAnalysisStatistics(
        parseAnalysisDataset("[]", "json", method),
        method,
      ),
    ).toMatchObject({ inputRows: 0, mean: null, groups: [] });
    expect(
      computeAnalysisStatistics(
        parseAnalysisDataset(JSON.stringify(rows), "json", method),
        { ...method, duplicates: "keep_all" },
      ),
    ).toMatchObject({ uniqueRows: 6, duplicateRows: 0, sum: 46 });
    expect(() =>
      parseAnalysisDataset(
        '[{"subject":"s","group":"A","value":1e309}]',
        "json",
        method,
      ),
    ).toThrow();
  });

  it("W20-T02 creates valid unexecuted notebooks and treats imported execution evidence as external", () => {
    const code = createAnalysisPythonScript(method);
    const notebook = createAnalysisNotebook(
      code,
      "Candidate analysis; researcher confirms method.",
    );
    const parsed = JSON.parse(notebook) as { nbformat:number; nbformat_minor:number; cells:[Record<string,unknown>,{cell_type:string;execution_count:number|null;metadata:{jupyter?:{source_hidden:boolean};tags?:string[]};outputs:{output_type:string;data:Record<string,unknown>;metadata:Record<string,unknown>}[]}] };
    expect(parsed).toMatchObject({ nbformat: 4, nbformat_minor: 5 });
    expect(parsed.cells[1]).toMatchObject({
      cell_type: "code",
      execution_count: null,
      outputs: [],
    });
    parsed.cells[1].execution_count = 99;
    parsed.cells[1].metadata = { jupyter: { source_hidden: true } };
    parsed.cells[1].outputs = [
      {
        output_type: "display_data",
        data: { "text/html": "<script>steal()</script>", "text/plain": "999" },
        metadata: {},
      },
    ];
    const inspected = inspectAnalysisNotebook(JSON.stringify(parsed));
    expect(inspected).toMatchObject({
      executionStatus: "not_executed",
      provenance: "external_unverified",
      outputCount: 1,
      hiddenCellCount: 1,
      activeMimeCount: 1,
    });
    expect(inspected.safeTextPreview).not.toContain("<script>");
    expect(inspected.safeTextPreview).toContain("999");
    expect(() =>
      inspectAnalysisNotebook(JSON.stringify({ ...parsed, nbformat: 5 })),
    ).toThrow();
    expect(() =>
      inspectAnalysisNotebook(JSON.stringify({ ...parsed, extra: true })),
    ).toThrow();
    const malformed = structuredClone(parsed);
    const malformedOutput = malformed.cells[1].outputs[0];
    if (!malformedOutput) throw Error("synthetic_notebook_output_missing");
    malformedOutput.data["text/plain"] = 42;
    expect(() => inspectAnalysisNotebook(JSON.stringify(malformed))).toThrow();
    const invalidMetadata = structuredClone(parsed);
    invalidMetadata.cells[1].metadata.tags = ["duplicated", "duplicated"];
    expect(() =>
      inspectAnalysisNotebook(JSON.stringify(invalidMetadata)),
    ).toThrow();
    parsed.cells.push(parsed.cells[1]);
    expect(() => inspectAnalysisNotebook(JSON.stringify(parsed))).toThrow();
  });

  it("W20-T03/T06 exposes only a fixed operator and fails closed on resource limits", async () => {
    expect(analysisBackendCapabilities()).toMatchObject({
      arbitraryCode: "unsupported",
      notebookExecution: "unsupported",
      fixedStatistics: "supported",
    });
    const result = await runTrustedAnalysis({
      text: JSON.stringify(rows),
      format: "json",
      method,
      limits: { maxRows: 2 },
    });
    expect(result).toMatchObject({
      status: "failed",
      reason: "row_limit_exceeded",
      statistics: null,
      exitCode: null,
    });
    const output = await runTrustedAnalysis({
      text: JSON.stringify(rows),
      format: "json",
      method,
      limits: { maxOutputBytes: 2 },
    });
    expect(output).toMatchObject({
      status: "failed",
      reason: "output_limit_exceeded",
      statistics: null,
      inputRows: 6,
      processedRows: 6,
      unprocessedRows: 0,
    });
    const code = await runTrustedAnalysis({
      text: "import os; os.system('whoami')",
      format: "python",
      method,
    });
    expect(code).toMatchObject({
      status: "not_executed",
      reason: "arbitrary_code_unsupported",
      statistics: null,
    });
    const oversized = await runTrustedAnalysis({
      text: JSON.stringify(rows),
      format: "json",
      method,
      limits: { maxInputBytes: 2 },
    });
    expect(oversized.reason).toBe("input_limit_exceeded");
    const groups = await runTrustedAnalysis({
      text: JSON.stringify(rows),
      format: "json",
      method,
      limits: { maxGroups: 1 },
    });
    expect(groups.reason).toBe("group_limit_exceeded");
    const monotonicClock = vi
      .spyOn(performance, "now")
      .mockReturnValueOnce(0)
      .mockReturnValue(5001);
    try {
      const timedOut = await runTrustedAnalysis({
        text: JSON.stringify(rows),
        format: "json",
        method,
      });
      expect(timedOut).toMatchObject({
        status: "failed",
        reason: "time_limit_exceeded",
        statistics: null,
      });
    } finally {
      monotonicClock.mockRestore();
    }
  });

  it("W20-T04 cancels only this invocation, including during a chunked computation", async () => {
    const controller = new AbortController();
    const large = Array.from({ length: 4096 }, (_, index) => ({
      subject: `s${index}`,
      group: "A",
      value: index,
    }));
    const cancelled = runTrustedAnalysis({
      text: JSON.stringify(large),
      format: "json",
      method,
      signal: controller.signal,
    });
    await setImmediate();
    controller.abort();
    const healthy = runTrustedAnalysis({
      text: JSON.stringify(rows),
      format: "json",
      method,
    });
    const stopped = await cancelled;
    expect(stopped.processedRows).toBeGreaterThanOrEqual(128);
    expect(stopped.processedRows).toBeLessThan(large.length);
    expect(stopped.inputRows).toBe(large.length);
    expect(stopped.unprocessedRows).toBe(large.length - stopped.processedRows);
    expect(stopped).toMatchObject({
      status: "cancelled",
      statistics: null,
    });
    expect(await healthy).toMatchObject({ status: "completed" });
  });

  it("W20-T05 binds immutable execution identity to input, code, method, parameters and environment", () => {
    const identity = {
      schemaVersion: "1.0.0" as const,
      projectId: "project-1",
      runId: "run-1",
      taskId: "task-1",
      agentId: "agent-1",
      goalRevision: 1,
      inputs: [{ materialId: "source-1", revision: 1, digest: "a".repeat(64) }],
      method,
      codeDigest: "b".repeat(64),
      backend: "sestina-fixed-statistics/1.0.0",
      environment: { runtime: "node", version: "24.13.0" },
      limits: { maxRows: 10000 },
    };
    const original = analysisExecutionIdentity(identity);
    const firstInput = identity.inputs[0];
    if (!firstInput) throw Error("synthetic_input_missing");
    expect(analysisExecutionIdentity({ ...identity })).toBe(original);
    expect(
      analysisExecutionIdentity({
        ...identity,
        inputs: [{ ...firstInput, revision: 2 }],
      }),
    ).not.toBe(original);
    expect(
      analysisExecutionIdentity({
        ...identity,
        method: { ...method, seed: 7 },
      }),
    ).not.toBe(original);
    expect(
      analysisExecutionIdentity({ ...identity, codeDigest: "c".repeat(64) }),
    ).not.toBe(original);
    expect(transitionAnalysisJob("prepared", "running")).toBe("running");
    expect(transitionAnalysisJob("running", "uncertain")).toBe("uncertain");
    expect(() => transitionAnalysisJob("uncertain", "running")).toThrow();
    expect(() => transitionAnalysisJob("completed", "running")).toThrow();
  });
});
