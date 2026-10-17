import { describe, expect, it } from "vitest";
import {
  buildResultsBindings,
  kernelHash,
  parseResultsDraftConfig,
  parseResultsDraftOutput,
  parseResultsSourceRef,
  resultsBindingId,
  resultsSourceId,
} from "../src/index.js";

const sha = (letter: string) => letter.repeat(64);
const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "id", group: "arm", value: "score" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
};
const ref = {
  schemaVersion: "1.0.0",
  sourceKind: "analysis-job",
  projectId: "rprj_00000000000000000000000000000001",
  runId: "run_00000000000000000000000000000001",
  jobAttemptId: "attempt_00000000000000000000000000000001",
  ownerTaskId: "task",
  ownerAgentId: "coordinator",
  goalRevision: 1,
  grantRevision: 1,
  executionIdentity: sha("a"),
  manifestDigest: sha("b"),
  inputSnapshotDigest: sha("c"),
  methodDigest: kernelHash(method),
  input: {
    artifactId: "rart_00000000000000000000000000000001",
    revisionId: "rrev_00000000000000000000000000000001",
    digest: sha("e"),
    originalDigest: sha("f"),
    parser: "sestina-json/1",
  },
  output: {
    candidateId: "mat_00000000000000000000000000000001",
    name: "statistics.json",
    digest: sha("1"),
    bytes: 128,
  },
};
const stats = {
  schemaVersion: "1.0.0",
  methodVersion: "1.0.0",
  inputRows: 5,
  uniqueRows: 4,
  duplicateRows: 1,
  missingValueRows: 1,
  nonmissingRows: 3,
  sum: 9,
  mean: 3,
  groups: [
    { group: "A", uniqueRows: 2, nonmissingRows: 1, missingValueRows: 1, sum: 2, mean: 2 },
    { group: "B", uniqueRows: 2, nonmissingRows: 2, missingValueRows: 0, sum: 7, mean: 3.5 },
  ],
  processedRows: 5,
  unprocessedRows: 0,
};
const projection = {
  sourceId: resultsSourceId(ref),
  ref,
  status: "completed",
  method,
  dataDictionary: { score: "Observed score" },
  statistics: stats,
  coverage: { inputRows: 5, processedRows: 5, unprocessedRows: 0 },
  notes: [],
};

describe("Kernel Results contracts", () => {
  it("rejects fabricated plan identities for the fixed analysis-job path", () => {
    expect(() => parseResultsSourceRef({ ...ref, planId: "invented-plan" })).toThrow();
    expect(parseResultsSourceRef(ref).sourceKind).toBe("analysis-job");
  });

  it("requires a selected source, explicit metrics, writing goal, and confirmation", () => {
    expect(() => parseResultsDraftConfig({
      selectedSources: [{ sourceId: projection.sourceId, ref, projection, projectionDigest: kernelHash(projection) }],
      writingGoal: "Describe the observed values.",
      confirmed: true,
    })).toThrow();
    expect(parseResultsDraftConfig({
      selectedSources: [{ sourceId: projection.sourceId, ref, projection, projectionDigest: kernelHash(projection) }],
      metrics: ["mean"],
      groups: [],
      bindingCatalog: buildResultsBindings(projection, ["mean"], []),
      writingGoal: "Describe the observed values.",
      confirmed: true,
    }).confirmed).toBe(true);
  });

  it("does not accept model-authored numeric values as bound result values", () => {
    const bindingId = resultsBindingId("source", "mean", null);
    const output = {
      schemaVersion: "1.0.0",
      kind: "results_draft",
      workflowRevision: 1,
      blocks: [
        { id: "obs", kind: "observation", text: `The mean was {{result:${bindingId}}}.`, sourceIds: ["source"] },
        { id: "interp", kind: "interpretation", text: "The pattern may reflect sample composition.", sourceIds: ["source"] },
        { id: "limits", kind: "limitations", text: "This description does not establish causality.", sourceIds: ["source"] },
      ],
    };
    expect(parseResultsDraftOutput(output, 1, ["source"], [bindingId]).blocks).toHaveLength(3);
    const extraClaim = parseResultsDraftOutput({
      ...output,
      blocks: output.blocks.map((block, i) => i ? block : { ...block, text: "The mean was 999." }),
    }, 1, ["source"], [bindingId]);
    expect(extraClaim.blocks[0]?.unverifiedNumericClaims).toBe(true);
  });
});
