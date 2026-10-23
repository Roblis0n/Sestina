import { describe, expect, it } from "vitest";
import { decodeManuscripts } from "../client/src/api/manuscript-dto.js";

describe("manuscript catalog decoder", () => {
  it("accepts the exact analysis source reference on an adopted figure choice", () => {
    const catalog = {
      manuscripts: [],
      sources: [{
        id: "figure:artifact-figure:revision-figure",
        kind: "figure",
        title: "Synthetic group means",
        artifactId: "artifact-figure",
        revisionId: "revision-figure",
        candidateId: null,
        draftId: "figure-draft",
        sourceRef: {
          schemaVersion: "1.0.0",
          sourceKind: "analysis-job",
          projectId: "project-1",
          runId: "run-1",
          jobAttemptId: "attempt-1",
          ownerTaskId: "task",
          ownerAgentId: "coordinator",
          goalRevision: 1,
          grantRevision: 1,
          executionIdentity: "execution-1",
          manifestDigest: "a".repeat(64),
          inputSnapshotDigest: "b".repeat(64),
          methodDigest: "c".repeat(64),
          input: {
            artifactId: "artifact-data",
            revisionId: "revision-data",
            digest: "d".repeat(64),
            originalDigest: "e".repeat(64),
            parser: "csv-parse/6.1.0+sestina/1",
          },
          output: { candidateId: "candidate-statistics", name: "statistics.json", digest: "f".repeat(64), bytes: 100 },
        },
        current: true,
        adopted: true,
        available: true,
        receiptId: "receipt-figure",
        runId: "run-1",
      }],
    };

    expect(decodeManuscripts(catalog).sources[0]).toMatchObject({ kind: "figure", artifactId: "artifact-figure", revisionId: "revision-figure" });
  });
});
