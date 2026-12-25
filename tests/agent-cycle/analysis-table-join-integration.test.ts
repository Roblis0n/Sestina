import { expect, it } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { openResearchDeliberationKernel, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

const observationCsv = "站点,数值\n01,10\n01,14\n1,30\n99,50\n,70\n";
const referenceCsv = "站点,分组\n01,甲\n1,乙\n77,丙\n";
const rule = {
  observationKey: "站点",
  referenceKey: "站点",
  columns: [{ referenceColumn: "分组", outputColumn: "归属" }],
};

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw Error("join_fixture_value_missing");
  return value;
}

it("freezes a paged full join, saves one candidate and follows exact ancestors after reopen", async () => {
  const fixture = await agentFixture(false, observationCsv, "observations.csv");
  const { k, cap } = fixture;
  const service = new AnalysisJobService(fixture.runs);
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  const accept = async (candidateId: string, target?: { artifactId: string; revisionId: string }) => {
    const review = k.createReview("Register synthetic CSV", cap);
    const ready = await k.skipAssessment(review.id, review.version, cap);
    const reason = "Synthetic CSV adoption";
    const prepared = k.prepareEffect(ready.id, ready.version, target ? {
      kind: "append_revision", candidateId, artifactId: target.artifactId, expectedCurrentRevision: target.revisionId, reason,
    } : { kind: "register_material", candidateId, reason }, cap);
    const draft = required(prepared.effectDraft);
    k.commitEffect(prepared.id, prepared.version, draft.previewHash, required(draft.authorityCommandId), cap);
    const artifact = required(k.materials(cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidateId)));
    return { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) };
  };
  try {
    const { artifactId, revisionId } = required(fixture.source.sourceRef);
    const observation = { artifactId, revisionId };
    const referenceCandidate = await k.intakeMaterial({ requestId: "join-reference", name: "references.csv", mode: "text", text: referenceCsv }, cap);
    const reference = await accept(referenceCandidate.id);
    const input = { observation, reference, rule };
    const preview = k.previewAnalysisTableJoin({ ...input, offset: 2, limit: 2 }, cap);
    expect(preview).toMatchObject({
      status: "ready", offset: 2, rowTotal: 5, conflictTotal: 0,
      counts: { observationRows: 5, referenceRows: 3, matchedRows: 3, unmatchedRows: 1, emptyKeyRows: 1, unusedReferenceRows: 1 },
      rows: [{ observationRecord: 3, referenceRecord: 2, attachedValues: ["乙"] }, { observationRecord: 4, referenceRecord: null, status: "unmatched" }],
      unusedReferences: [{ referenceRecord: 3, key: "77" }],
    });
    expect(k.materials(cap).candidates).toEqual([]);
    await expect(k.saveAnalysisTableJoin({ ...input, confirmationDigest: "0".repeat(64) }, cap)).rejects.toThrow("source_changed");
    const confirmation = { ...input, confirmationDigest: required(preview.confirmationDigest) };
    const saved = await Promise.all([k.saveAnalysisTableJoin(confirmation, cap), k.saveAnalysisTableJoin(confirmation, cap)]);
    expect(saved[0]).toMatchObject({ status: "pending" });
    expect(saved[1]).toEqual(saved[0]);
    expect(k.materials(cap).candidates.map(candidate => candidate.id)).toEqual([saved[0].candidateId]);
    const derived = await accept(saved[0].candidateId);
    expect(await k.saveAnalysisTableJoin(confirmation, cap)).toEqual({ candidateId: saved[0].candidateId, status: "adopted" });
    const source = k.readMaterialSource(derived, cap);
    expect(source.material.tableJoin).toMatchObject({ observation, reference, rule, referenceRecords: [1, 1, 2, null, null] });
    const method = {
      schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
      variables: { subject: null, group: "归属", value: "数值" },
      missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
      preparation: {
        version: "1.0.0", missingMarkers: {}, numericConversion: "strict_decimal",
        dictionary: { valueMeaning: null, unit: null, observationUnit: null, sampleUnit: null },
      },
    } as const;
    const prepared = k.previewAnalysisPreparation({ ...derived, format: "csv", method }, cap);
    expect(prepared.preview).toMatchObject({
      status: "ready", readStatus: "complete", inputRows: 5,
      columns: [{ name: "站点" }, { name: "数值" }, { name: "归属" }],
    });
    expect(prepared.confirmationDigest).toMatch(/^[a-f0-9]{64}$/u);
    const fragment = source.fragments[0];
    if (!fragment || !prepared.confirmationDigest || !prepared.preparedSnapshotDigest)
      throw Error("joined_analysis_preparation_missing");
    const run = fixture.runs.create({
      requestId: "joined-statistics",
      projectSessionId: "join-session",
      goal: "Compute descriptive statistics for the adopted join",
      scope: {
        ...fixture.scope,
        provider: LOCAL_ANALYSIS_PROVIDER,
        toolLimits: WORKFLOW_TOOL_LIMITS,
        materials: [{
          ...derived,
          fragmentIds: source.fragments.map(item => item.id),
          contentHash: source.material.parsed.digest,
          permissionVersion: source.material.privacyVersion,
          outbound: false,
        }],
        workflow: {
          schemaVersion: "1.0.0",
          kind: "analysis",
          revision: 1,
          config: {
            sourceKey: derived.artifactId + ":" + derived.revisionId + ":" + fragment.id,
            format: "csv",
            method,
            backend: "trusted_statistics",
            dataDictionary: {},
            preparation: {
              version: "1.0.0",
              confirmationDigest: prepared.confirmationDigest,
              sourceDigest: prepared.source.digest,
              snapshotDigest: prepared.preparedSnapshotDigest,
            },
          },
        },
      },
    });
    fixture.runs.approve(run.id, run.revision, "synthetic-user");
    service.start(run.id);
    expect((await service.wait(run.id)).run.status).toBe("completed");
    const result = k.resultsSources({}, cap).sources.find(item => item.ref.runId === run.id);
    expect(result).toMatchObject({
      ref: { input: derived },
      statistics: {
        inputRows: 5,
        uniqueRows: 5,
        groups: [
          { group: "甲", nonmissingRows: 2, mean: 12 },
          { group: "乙", nonmissingRows: 1, mean: 30 },
          { group: null, nonmissingRows: 2, mean: 60 },
        ],
      },
    });

    const conflictingCandidate = await k.intakeMaterial({
      requestId: "join-reference-conflict", name: "references.csv", mode: "text", text: referenceCsv + "01,丁\n",
    }, cap);
    const conflictingReference = await accept(conflictingCandidate.id, reference);
    const conflictingInput = { ...input, reference: conflictingReference };
    expect(k.previewAnalysisTableJoin({ ...conflictingInput, conflictOffset: 1, limit: 1 }, cap)).toMatchObject({
      status: "conflict", confirmationDigest: null, conflictTotal: 2, conflicts: [{ key: "01", referenceRecord: 4 }],
    });
    await expect(k.saveAnalysisTableJoin({ ...confirmation, reference: conflictingReference }, cap)).rejects.toThrow("table_join_duplicate_reference_key");

    k.close();
    reopened = await openResearchDeliberationKernel(fixture.root, fixture.options);
    const historicalResult = reopened.resultsSources({}, cap).sources.find(item => item.ref.runId === run.id);
    expect(historicalResult).toEqual(result);
    const runInput = historicalResult?.ref.input;
    if (!runInput?.artifactId || !runInput.revisionId) throw Error("joined_results_input_missing");
    expect(reopened.readAnalysisTableJoin({
      artifactId: runInput.artifactId,
      revisionId: runInput.revisionId,
      sourceRecord: { table: "reference", record: 1 },
    }, cap)).toMatchObject({
      output: derived, observation, reference: { ...reference, newerRevisionId: conflictingReference.revisionId },
      sourceRecord: { table: "reference", record: 1, cells: [{ column: "站点", value: "01" }, { column: "分组", value: "甲" }] },
    });
    const forgetting = reopened.previewForgetMaterial(reference.artifactId, cap);
    reopened.forgetMaterial("join-forget-reference", forgetting.projectRevision, {
      artifactId: reference.artifactId, expectedVersion: forgetting.artifact.version, reason: "Withdraw synthetic reference",
    }, cap);
    expect(() => reopened?.readAnalysisTableJoin(derived, cap)).toThrow();
    expect(() => reopened?.readMaterialSource(derived, cap)).toThrow();
    expect(reopened.readMaterialSource(observation, cap).material.name).toBe("observations.csv");
  } finally {
    service.close();
    reopened?.close();
    await fixture.close();
  }
});
