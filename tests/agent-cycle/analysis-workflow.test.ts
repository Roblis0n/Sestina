import { describe, expect, it, vi } from "vitest";
import { setImmediate } from "node:timers/promises";
import {
  analysisExecutionIdentity,
  computeAnalysisStatistics,
  createAnalysisNotebook,
  createAnalysisPythonScript,
  inspectAnalysisNotebook,
  parseAnalysisDataset,
  parseAnalysisMethod,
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
    expect(counterexample.statistics?.sum).toBe(56);
    expect(counterexample.statistics?.mean).toBe(14);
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
    const parsed = JSON.parse(notebook);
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
    malformed.cells[1].outputs[0].data["text/plain"] = 42;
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
      format: "python" as "json",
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
    expect(analysisExecutionIdentity({ ...identity })).toBe(original);
    expect(
      analysisExecutionIdentity({
        ...identity,
        inputs: [{ ...identity.inputs[0]!, revision: 2 }],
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
