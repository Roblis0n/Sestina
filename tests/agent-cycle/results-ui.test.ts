import { describe, expect, it } from "vitest";
import { decodeAnalysisTableJoinAuthorReviewPreview } from "../../apps/research-room/client/src/api/analysis-table-join-dto.js";
import {
  copyExactV2AnalysisWorkflow,
  exactV2WorkflowForSave,
  newReproductionMapping,
  pendingSavedReproductionMetric,
  reproductionMappingWithGroup,
  reproductionMappingWithMissingGroup,
  reproductionWorkflowEditorState,
} from "../../apps/research-room/client/src/components/product/ReproductionPanel.js";
import { decodeAnalysisMethod, decodeAnalysisPreparationPreview, decodeWorkflowInput } from "../../apps/research-room/client/src/api/workflow-dto.js";
import {
  decodeResults,
  decodeResultsSources,
  resultsMetricsForMethod,
} from "../../apps/research-room/client/src/api/results-dto.js";
import { resultsMetrics } from "../../apps/research-room/client/src/api/results-dto.js";

describe("Results renderer boundary", () => {
  it("accepts an author-review preview that preserves both original sources", () => {
    const source = (runId: string) => ({
      schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId,
      jobAttemptId: `attempt-${runId}`, ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1,
      executionIdentity: "a".repeat(64), manifestDigest: "b".repeat(64), inputSnapshotDigest: "c".repeat(64), methodDigest: "d".repeat(64),
      input: { artifactId: "input", revisionId: "revision", parser: "csv", digest: "e".repeat(64), originalDigest: "f".repeat(64) },
      output: { candidateId: `candidate-${runId}`, name: "statistics.json", digest: "1".repeat(64), bytes: 10 },
    });
    const original = [source("run-1"), source("run-2")];
    const preview = {
      previewHash: "2".repeat(64), originalText: "original", text: "original", reason: "keep the original scope",
      decision: { kind: "old_only" }, beforeSourceRefs: original, afterSourceRefs: original,
    };
    expect(decodeAnalysisTableJoinAuthorReviewPreview(preview)).toEqual(preview);
    const revised = {
      ...preview, text: "revised", decision: { kind: "comparison", group: { kind: "group", group: "甲" } },
      afterSourceRefs: [original[1], source("run-3")],
    };
    expect(decodeAnalysisTableJoinAuthorReviewPreview(revised)).toEqual(revised);
    expect(() => decodeAnalysisTableJoinAuthorReviewPreview({ ...preview, beforeSourceRefs: [] })).toThrow();
    expect(() => decodeAnalysisTableJoinAuthorReviewPreview({ ...preview, afterSourceRefs: [] })).toThrow();
    expect(() => decodeAnalysisTableJoinAuthorReviewPreview({ ...preview, afterSourceRefs: [original[1]] })).toThrow();
  });
  it("accepts the distinct results workflow without disguising it as literature", () => {
    expect(
      decodeWorkflowInput({
        schemaVersion: "1.0.0",
        revision: 1,
        kind: "results_draft",
        config: {},
      }).kind,
    ).toBe("results_draft");
  });
  it("accepts v2 descriptive metrics and rejects undefined metrics without a reason", () => {
    const source = {
      sourceId: "source-v2",
      ref: {
        sourceKind: "analysis-job",
        runId: "run-v2",
        jobAttemptId: "attempt-v2",
        executionIdentity: "identity-v2",
        input: { digest: "9".repeat(64) },
        output: { candidateId: "candidate-v2", name: "statistics.json", digest: "a".repeat(64), bytes: 10 },
      },
      status: "completed",
      preparationCommitment: {
        version: "1.0.0",
        confirmationDigest: "6".repeat(64),
        sourceDigest: "9".repeat(64),
        snapshotDigest: "7".repeat(64),
      },
      method: {
        schemaVersion: "1.0.0",
        id: "descriptive-statistics",
        version: "2.0.0",
        variables: { subject: null, group: null, value: "score" },
        missing: "exclude_value_keep_record",
        duplicates: "keep_all",
        seed: 0,
        preparation: {
          version: "1.0.0",
          missingMarkers: {},
          numericConversion: "strict_decimal",
          dictionary: { valueMeaning: null, unit: null, observationUnit: null, sampleUnit: null },
        },
      },
      dataDictionary: {},
      statistics: {
        schemaVersion: "1.0.0",
        methodVersion: "2.0.0",
        inputRows: 2,
        uniqueRows: 2,
        duplicateRows: 0,
        missingValueRows: 0,
        nonmissingRows: 2,
        sum: 5,
        mean: 2.5,
        minimum: 2,
        maximum: 3,
        median: 2.5,
        sampleStandardDeviation: Math.SQRT1_2,
        undefinedMetrics: {},
        groups: [],
        processedRows: 2,
        unprocessedRows: 0,
      },
      coverage: { processedRows: 2, inputRows: 2, unprocessedRows: 0 },
      notes: [],
    };
    expect(resultsMetrics).toContain("sampleStandardDeviation");
    expect(decodeResultsSources({ sources: [source] }).sources[0]?.method.version).toBe("2.0.0");
    expect(() => decodeResultsSources({ sources: [{ ...source, preparationCommitment: undefined }] })).toThrow();
    expect(() => decodeResultsSources({
      sources: [{ ...source, preparationCommitment: { ...source.preparationCommitment, sourceDigest: "8".repeat(64) } }],
    })).toThrow();
    expect(() => decodeResultsSources({
      sources: [{
        ...source,
        statistics: { ...source.statistics, median: null, undefinedMetrics: {} },
      }],
    })).toThrow();
  });
  it("keeps v1 results on their historical metric set", () => {
    const method = {
      schemaVersion: "1.0.0",
      id: "descriptive-statistics",
      version: "1.0.0",
      variables: { subject: "participant", group: "arm", value: "score" },
      missing: "exclude_value_keep_record",
      duplicates: "subject_group_value_keep_first",
      seed: 0,
    };
    const source = {
      sourceId: "source-v1",
      ref: {
        sourceKind: "analysis-job",
        runId: "run-v1",
        jobAttemptId: "attempt-v1",
        executionIdentity: "identity-v1",
        output: { candidateId: "candidate-v1", name: "statistics.json", digest: "d".repeat(64), bytes: 10 },
      },
      status: "completed",
      method,
      dataDictionary: {},
      statistics: {
        schemaVersion: "1.0.0",
        methodVersion: "1.0.0",
        inputRows: 1,
        uniqueRows: 1,
        duplicateRows: 0,
        missingValueRows: 0,
        nonmissingRows: 1,
        sum: 3,
        mean: 3,
        groups: [],
        processedRows: 1,
        unprocessedRows: 0,
      },
      coverage: { processedRows: 1, inputRows: 1, unprocessedRows: 0 },
      notes: [],
    };
    expect(decodeResultsSources({ sources: [source] }).sources[0]?.method.version).toBe("1.0.0");
    expect(resultsMetricsForMethod(decodeAnalysisMethod(method))).not.toContain("median");
  });
  it("accepts a bounded preparation preview with a private snapshot body and separate envelope confirmation", () => {
    const digest = (character: string) => character.repeat(64);
    const preview = {
      schemaVersion: "1.0.0",
      status: "ready",
      reason: null,
      sourceDigest: digest("a"),
      byteLength: 24,
      readStatus: "complete",
      inputRows: 1,
      columns: [{ name: "score", observedType: "number", missingRows: 0, numericRows: 1, invalidNumericRows: 0 }],
      sampleRows: [{ sourceRecord: 1, values: { score: 2 }, truncatedFields: [] }],
      issues: [],
      duplicateCandidates: [],
      duplicateCandidateCount: 0,
    };
    const result = decodeAnalysisPreparationPreview({
      source: { artifactId: "artifact", revisionId: "revision", digest: digest("b"), originalDigest: digest("c"), parser: "csv" },
      preview,
      prepared: {
        schemaVersion: "1.0.0",
        methodVersion: "2.0.0",
        status: "ready",
        reason: null,
        sourceDigest: digest("a"),
        methodDigest: digest("d"),
        snapshotDigest: digest("e"),
        snapshotText: null,
        confirmationDigest: digest("f"),
        counts: { originalRecords: 1, retainedRecords: 1, excludedDuplicateRecords: 0, retainedValidValues: 1, retainedMissingValues: 0 },
        retainedRows: [{ preparedRecord: 1, sourceRecord: 1, subject: null, group: null, value: 2 }],
        excludedDuplicates: [],
        failureLocations: [],
      },
      confirmationDigest: digest("1"),
      preparedSnapshotDigest: digest("e"),
    });
    expect(result.prepared?.snapshotText).toBeNull();
    expect(result.confirmationDigest).not.toBe(result.prepared?.confirmationDigest);
  });
  it("decodes v2 analysis inputs with explicit no-group and frozen preparation provenance", () => {
    const workflow = {
      schemaVersion: "1.0.0",
      revision: 1,
      kind: "analysis",
      config: {
        sourceKey: "artifact:revision:fragment",
        format: "csv",
        backend: "trusted_statistics",
        method: {
          schemaVersion: "1.0.0",
          id: "descriptive-statistics",
          version: "2.0.0",
          variables: { subject: null, group: null, value: "measurement" },
          missing: "exclude_value_keep_record",
          duplicates: "keep_all",
          seed: 0,
          preparation: {
            version: "1.0.0",
            missingMarkers: { measurement: ["NA"] },
            numericConversion: "strict_decimal",
            dictionary: {
              valueMeaning: "elapsed time",
              unit: "seconds",
              observationUnit: "trial",
              sampleUnit: "participant",
            },
          },
        },
        preparation: {
          version: "1.0.0",
          confirmationDigest: "a".repeat(64),
          sourceDigest: "b".repeat(64),
          snapshotDigest: "c".repeat(64),
        },
        dataDictionary: { measurement: "elapsed time" },
      },
    };
    expect(decodeWorkflowInput(workflow)).toMatchObject({
      kind: "analysis",
      config: { method: { version: "2.0.0", variables: { group: null } } },
    });
    expect(() =>
      decodeWorkflowInput({
        ...workflow,
        config: {
          ...workflow.config,
          preparation: {
            ...workflow.config.preparation,
            confirmationDigest: "stale",
          },
        },
      }),
    ).toThrow();
    expect(() =>
      decodeWorkflowInput({
        ...workflow,
        config: {
          ...workflow.config,
          method: {
            ...workflow.config.method,
            variables: { subject: null, group: null, value: "measurement" },
            duplicates: "subject_group_value_keep_first",
          },
        },
      }),
    ).toThrow();
  });
  it("rejects malformed source and editable draft projections before rendering", () => {
    expect(() =>
      decodeResultsSources({
        sources: [{ ref: { sourceKind: "model-said-complete" } }],
        unavailable: [],
      }),
    ).toThrow();
    expect(() =>
      decodeResults({
        format: "sestina-results-draft",
        schemaVersion: "1.0.0",
        blocks: [{ text: null }],
      }),
    ).toThrow();
    expect(() =>
      decodeResults({
        format: "sestina-results-draft",
        schemaVersion: "2.0.0",
        blocks: [],
      }),
    ).toThrow();
  });
  it("rejects a displayed binding whose approved result source is absent", () => {
    expect(() =>
      decodeResults({
        format: "sestina-results-draft",
        schemaVersion: "1.0.0",
        runId: "run",
        candidateId: "candidate",
        draftId: null,
        version: 1,
        previewHash: "digest",
        markdown: "Mean 99",
        sources: [],
        adopted: [],
        bindings: [
          {
            id: "value",
            sourceId: "not-approved",
            metric: "mean",
            group: null,
            rawValue: 99,
            displayValue: "99",
          },
        ],
        blocks: [
          {
            id: "observation",
            kind: "observation",
            text: "Mean 99",
            modelText: "Mean 99",
            selected: true,
            updateStatus: "current",
            bindingStatus: "verified",
            bindingIds: ["value"],
          },
        ],
      }),
    ).toThrow();
  });
});

describe("post-hoc v2 reproduction workflow selection", () => {
  const method = {
    schemaVersion: "1.0.0" as const,
    id: "descriptive-statistics" as const,
    version: "2.0.0" as const,
    variables: { subject: "participant_id", group: "condition", value: "score" },
    missing: "exclude_value_keep_record" as const,
    duplicates: "keep_all" as const,
    seed: 17,
    preparation: {
      version: "1.0.0" as const,
      missingMarkers: { score: ["NA", "missing"] },
      numericConversion: "strict_decimal" as const,
      dictionary: {
        valueMeaning: "reaction score",
        unit: "points",
        observationUnit: "trial",
        sampleUnit: "participant",
      },
    },
  };
  const exactWorkflow = {
    schemaVersion: "1.0.0" as const,
    kind: "analysis" as const,
    revision: 4,
    config: {
      sourceKey: "artifact-1:revision-9:fragment-2",
      format: "csv" as const,
      backend: "isolated_python" as const,
      method,
      preparation: {
        version: "1.0.0" as const,
        confirmationDigest: "a".repeat(64),
        sourceDigest: "b".repeat(64),
        snapshotDigest: "c".repeat(64),
      },
      dataDictionary: { score: "reaction score", participant_id: "participant identifier" },
      execution: {
        kind: "python" as const,
        source: "print('frozen script')",
        digest: "d".repeat(64),
        expectedArtifacts: ["statistics.json", "notes.json"],
      },
    },
  };

  it("copies the completed run's full v2 workflow and preserves it exactly for a new contract version", () => {
    const run = {
      status: "completed",
      scope: { workflow: exactWorkflow },
    };

    const copied = copyExactV2AnalysisWorkflow(run);
    expect(copied).toEqual(exactWorkflow);
    expect(copied).not.toBe(exactWorkflow);
    expect(exactV2WorkflowForSave(copied, method)).toEqual(exactWorkflow);
  });

  it("resets v2 editor state when loading a contract without an analysis workflow", () => {
    expect(reproductionWorkflowEditorState(exactWorkflow)).toMatchObject({
      dataKey: "artifact-1:revision-9",
      method: { version: "2.0.0", variables: exactWorkflow.config.method.variables },
      format: "csv",
      code: "print('frozen script')",
      codeKind: "python",
      output: "statistics.json",
    });
    expect(reproductionWorkflowEditorState(null)).toMatchObject({
      dataKey: "",
      method: { version: "1.0.0" },
      format: "json",
      dictionary: { subject: "", group: "", value: "" },
      code: "",
      codeKind: "python",
      output: "statistics.json",
    });
  });

  it("does not copy unknown or v1 runs and keeps legacy v1 workflow reconstruction unchanged", () => {
    const run = { status: "uncertain", scope: { workflow: exactWorkflow } };
    expect(copyExactV2AnalysisWorkflow(run)).toBeNull();
    expect(copyExactV2AnalysisWorkflow(undefined)).toBeNull();
    const legacyWorkflow = {
      ...exactWorkflow,
      config: {
        ...exactWorkflow.config,
        method: {
          ...method,
          version: "1.0.0" as const,
          variables: { subject: "participant_id", group: "condition", value: "score" },
        },
      },
    };
    expect(copyExactV2AnalysisWorkflow({ status: "completed", scope: { workflow: legacyWorkflow } })).toBeNull();
    expect(exactV2WorkflowForSave(null, {
      schemaVersion: "1.0.0",
      id: "descriptive-statistics",
      version: "1.0.0",
      variables: { subject: "subject", group: "group", value: "value" },
      missing: "exclude_value_keep_record",
      duplicates: "subject_group_value_keep_first",
      seed: 0,
    })).toBeNull();
    expect(() => exactV2WorkflowForSave(null, method)).toThrow("exact_analysis_workflow_required");
  });
});

describe("W04 result metric mapping serialization", () => {
  it("omits absent groupKind while retaining the explicit missing-group choice", () => {
    const initial = newReproductionMapping("median");
    expect(Object.hasOwn(initial, "groupKind")).toBe(false);

    const missingGroup = reproductionMappingWithMissingGroup(initial, true);
    expect(missingGroup).toMatchObject({ group: null, groupKind: "missing" });

    const ordinaryGroup = reproductionMappingWithGroup(missingGroup, "treatment");
    expect(ordinaryGroup).toMatchObject({ group: "treatment" });
    expect(Object.hasOwn(ordinaryGroup, "groupKind")).toBe(false);

    const overall = reproductionMappingWithMissingGroup(missingGroup, false);
    expect(overall).toMatchObject({ group: null });
    expect(Object.hasOwn(overall, "groupKind")).toBe(false);
    for (const mapping of [initial, ordinaryGroup, overall]) {
      expect(JSON.parse(JSON.stringify(mapping))).toEqual(mapping);
    }
  });

  it("keeps a saved metric visible as pending verification when source options are empty", () => {
    const mapping = { ...newReproductionMapping("median"), group: null };
    expect(pendingSavedReproductionMetric([], mapping)).toBe("median");
    expect(pendingSavedReproductionMetric(["mean", "median"], mapping)).toBeNull();
  });
});
