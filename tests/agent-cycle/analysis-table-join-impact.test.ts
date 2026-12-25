import { expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { openResearchDeliberationKernel, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

const observations = "key,value\nA,10\nA,14\nB,30\nC,50\nD,70\n";
const rule = {
  observationKey: "key",
  referenceKey: "code",
  columns: [{ referenceColumn: "group", outputColumn: "label" }],
};

interface Version {
  artifactId: string;
  revisionId: string;
}

function required<T>(value: T | null | undefined): T {
  if (value == null) throw Error("impact_fixture_value_missing");
  return value;
}

it("previews a replacement reference from exact Results and reopens both independently authorized runs", async () => {
  const fixture = await agentFixture(false, observations, "observations.csv");
  const { k, cap, runs } = fixture;
  const service = new AnalysisJobService(runs);
  let reopened: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  const adopt = async (candidateId: string, target?: Version): Promise<Version> => {
    const review = k.createReview("Register synthetic CSV", cap);
    const ready = await k.skipAssessment(review.id, review.version, cap);
    const reason = "Synthetic CSV adoption";
    const prepared = k.prepareEffect(ready.id, ready.version, target
      ? { kind: "append_revision", candidateId, artifactId: target.artifactId, expectedCurrentRevision: target.revisionId, reason }
      : { kind: "register_material", candidateId, reason }, cap);
    const draft = required(prepared.effectDraft);
    k.commitEffect(prepared.id, prepared.version, draft.previewHash, required(draft.authorityCommandId), cap);
    const artifact = required(k.materials(cap).artifacts.find(item =>
      item.revisions.some(revision => revision.managedMaterial?.candidateId === candidateId)));
    return { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) };
  };
  const intake = async (requestId: string, text: string) =>
    k.intakeMaterial({ requestId, name: requestId + ".csv", mode: "text", text }, cap);
  const method = {
    schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
    variables: { subject: "key", group: "label", value: "value" },
    missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
    preparation: {
      version: "1.0.0", missingMarkers: { value: ["NA"], label: ["unknown"] }, numericConversion: "strict_decimal",
      dictionary: { valueMeaning: "Synthetic value", unit: "points", observationUnit: "row", sampleUnit: "subject" },
    },
  } as const;
  const dataDictionary = { value: "Synthetic measurement", label: "Reference group" };
  const execute = async (input: Version, goal: string) => {
    const source = k.readMaterialSource(input, cap);
    const preparation = k.previewAnalysisPreparation({ ...input, method, format: "csv" }, cap);
    const run = runs.create({
      requestId: goal, projectSessionId: "impact-session", goal,
      scope: {
        ...fixture.scope,
        provider: LOCAL_ANALYSIS_PROVIDER,
        toolLimits: WORKFLOW_TOOL_LIMITS,
        materials: [{
          ...input, fragmentIds: source.fragments.map(fragment => fragment.id),
          contentHash: source.material.parsed.digest, permissionVersion: source.material.privacyVersion, outbound: false,
        }],
        workflow: {
          schemaVersion: "1.0.0", kind: "analysis", revision: 1,
          config: {
            sourceKey: [input.artifactId, input.revisionId, required(source.fragments[0]).id].join(":"),
            format: "csv", method, backend: "trusted_statistics", dataDictionary,
            preparation: {
              version: "1.0.0", confirmationDigest: required(preparation.confirmationDigest),
              sourceDigest: preparation.source.digest, snapshotDigest: required(preparation.preparedSnapshotDigest),
            },
          },
        },
      },
    });
    runs.approve(run.id, run.revision, "synthetic-user");
    service.start(run.id);
    expect((await service.wait(run.id)).run.status).toBe("completed");
    return required(k.resultsSources({}, cap).sources.find(item => item.ref.runId === run.id));
  };

  try {
    const original = required(fixture.source.sourceRef);
    const observation = { artifactId: original.artifactId, revisionId: required(original.revisionId) };
    const reference = await adopt((await intake("original-reference", "code,group\nA,甲\nB,乙\nD,丁\n")).id);
    const recipe = { observation, reference, rule };
    const originalPreview = k.previewAnalysisTableJoin(recipe, cap);
    const oldDerived = await adopt((await k.saveAnalysisTableJoin({
      ...recipe, confirmationDigest: required(originalPreview.confirmationDigest),
    }, cap)).candidateId);
    const oldResult = await execute(oldDerived, "original-analysis");

    await adopt((await intake("new-observations", "key,value\nA,999\n")).id, observation);
    const newer = await adopt((await intake("new-reference", "code,group\nD,丁\nA,丙\nC,甲\n")).id, reference);
    const repeated = await adopt((await intake("duplicate-reference", "code,group\nA,甲\nA,乙\n")).id, newer);
    const missing = await adopt((await intake("missing-column", "code,other\nA,甲\n")).id, repeated);
    const fullValue = "正文".repeat(180) + "尾";
    const blank = await adopt((await intake("blank-reference", "code,group\nA," + fullValue + "\nC,\nD,丁\n")).id, missing);

    const resultRef = oldResult.ref;
    const initialMaterials = k.materials(cap);
    const initialRuns = runs.list();
    expect(k.analysisTableJoinReferenceChoices({ resultRef }, cap)).toMatchObject({
      versions: [expect.objectContaining(newer), expect.objectContaining(repeated), expect.objectContaining(missing), expect.objectContaining(blank)],
    });
    const input = { resultRef, referenceRevisionId: newer.revisionId };
    const first = k.previewAnalysisTableJoinReferenceImpact({ ...input, limit: 2 }, cap);
    expect(first).toMatchObject({
      observation,
      oldReference: reference,
      newReference: newer,
      counts: { observationRows: 5, gained: 1, lost: 1, changed: 2, unchanged: 1 },
      rowTotal: 4,
      rows: [
        { observationRecord: 1, change: "changed", before: { referenceRecord: 1 }, after: { referenceRecord: 2 } },
        { observationRecord: 2, change: "changed", before: { referenceRecord: 1 }, after: { referenceRecord: 2 } },
      ],
    });
    expect(k.previewAnalysisTableJoinReferenceImpact({ ...input, offset: 2, limit: 2 }, cap).rows).toMatchObject([
      { observationRecord: 3, change: "lost", after: { referenceRecord: null, values: null } },
      { observationRecord: 4, change: "gained", before: { referenceRecord: null, values: null } },
    ]);
    expect(k.previewAnalysisTableJoinReferenceImpact({ ...input, rowFilter: "unchanged" }, cap).rows).toMatchObject([
      { observationRecord: 5, change: "unchanged", before: { referenceRecord: 3 }, after: { referenceRecord: 1 } },
    ]);
    expect(() => k.previewAnalysisTableJoinReferenceImpact({ ...input, referenceRevisionId: reference.revisionId }, cap))
      .toThrow("table_join_reference_not_newer");
    expect(() => k.previewAnalysisTableJoinReferenceImpact({ ...input, referenceRevisionId: observation.revisionId }, cap))
      .toThrow("table_join_reference_not_newer");
    expect(() => k.previewAnalysisTableJoinReferenceImpact({ ...input, resultRef: { ...resultRef, input: { ...resultRef.input, ...observation } } }, cap))
      .toThrow("source_changed");
    expect(() => k.previewAnalysisTableJoinReferenceImpact({ ...input, referenceRevisionId: repeated.revisionId }, cap))
      .toThrow("table_join_duplicate_reference_key");
    expect(() => k.previewAnalysisTableJoinReferenceImpact({ ...input, referenceRevisionId: missing.revisionId }, cap))
      .toThrow("reference_column_missing");
    const blankInput = { ...input, referenceRevisionId: blank.revisionId };
    const long = k.previewAnalysisTableJoinReferenceImpact({ ...blankInput, detail: { observationRecord: 1, column: 0 } }, cap);
    expect(long.detail).toMatchObject({ before: "甲", after: fullValue });
    expect(long.rows).toContainEqual(expect.objectContaining({
      observationRecord: 4, change: "gained",
      before: { referenceRecord: null, values: null },
      after: { referenceRecord: 2, values: [{ value: "", truncated: false }] },
    }));
    await expect(k.saveAnalysisTableJoinReferenceImpact({
      ...blankInput, confirmationDigest: required(first.confirmationDigest),
    }, cap)).rejects.toThrow("source_changed");
    expect(k.materials(cap)).toEqual(initialMaterials);
    expect(runs.list()).toEqual(initialRuns);

    const confirmed = { ...input, confirmationDigest: required(first.confirmationDigest) };
    const saved = await k.saveAnalysisTableJoinReferenceImpact(confirmed, cap);
    expect(saved.status).toBe("pending");
    expect(runs.list()).toEqual(initialRuns);
    expect(k.analysisTableJoinAnalysisChoices({ resultRef }, cap).versions).toEqual([]);
    const newDerived = await adopt(saved.candidateId);
    expect((await k.saveAnalysisTableJoinReferenceImpact(confirmed, cap)).status).toBe("adopted");
    expect(k.analysisTableJoinAnalysisChoices({ resultRef }, cap).versions).toMatchObject([
      { ...newDerived, reference: { ...newer, version: 2 } },
    ]);
    const beforeReuse = runs.list();
    const reuse = k.analysisTableJoinAnalysisReuse({ resultRef, table: newDerived }, cap);
    expect(reuse).toMatchObject({ table: newDerived, format: "csv", backend: "trusted_statistics", method, dataDictionary });
    const prepared = k.previewAnalysisPreparation({ ...newDerived, format: reuse.format, method: reuse.method }, cap);
    expect(prepared.prepared?.status).toBe("ready");
    expect(prepared.confirmationDigest).toBeTruthy();
    expect(() => k.analysisTableJoinAnalysisReuse({ resultRef, table: oldDerived }, cap)).toThrow("relation_mismatch");
    expect(() => k.analysisTableJoinAnalysisReuse({ resultRef: { ...resultRef, input: { ...resultRef.input, ...observation } }, table: newDerived }, cap)).toThrow("source_changed");
    expect(runs.list()).toEqual(beforeReuse);
    const newResult = await execute(newDerived, "updated-analysis");

    const later = await adopt((await intake("later-reference", "code,group\nD,丁\nA,丙\nC,甲\nB,乙\n")).id, blank);
    const laterInput = { resultRef, referenceRevisionId: later.revisionId };
    const laterPreview = k.previewAnalysisTableJoinReferenceImpact(laterInput, cap);
    const laterSaved = await k.saveAnalysisTableJoinReferenceImpact({ ...laterInput, confirmationDigest: required(laterPreview.confirmationDigest) }, cap);
    const laterDerived = await adopt(laterSaved.candidateId);
    const damaged = k.readMaterialSource(laterDerived, cap);
    const blob = join(dirname(k.database.path), "materials", "blobs", damaged.material.original.digest);
    const originalBytes = readFileSync(blob);
    try {
      writeFileSync(blob, Buffer.alloc(originalBytes.length, 0));
      const choices = k.analysisTableJoinAnalysisChoices({ resultRef }, cap);
      expect(choices.versions).toMatchObject([{ ...newDerived, reference: { ...newer, version: 2 } }]);
      expect(choices.unavailable).toMatchObject([{ ...laterDerived, reason: "material_blob_changed" }]);
      expect(() => k.analysisTableJoinAnalysisReuse({ resultRef, table: laterDerived }, cap)).toThrow();
    } finally {
      writeFileSync(blob, originalBytes);
    }

    k.close();
    reopened = await openResearchDeliberationKernel(fixture.root, fixture.options);
    expect(reopened.analysisTableJoinAnalysisChoices({ resultRef }, cap).versions).toMatchObject([
      { ...newDerived, reference: { ...newer, version: 2 } },
      { ...laterDerived, reference: { ...later, version: 6 } },
    ]);
    expect(reopened.analysisTableJoinAnalysisReuse({ resultRef, table: newDerived }, cap)).toMatchObject({ method, dataDictionary });
    const all = reopened.resultsSources({}, cap).sources;
    for (const [result, output, originalReference] of [[oldResult, oldDerived, reference], [newResult, newDerived, newer]] as const) {
      expect(all.find(item => item.ref.runId === result.ref.runId)?.ref.input).toMatchObject(output);
      expect(reopened.readAnalysisTableJoin(output, cap)).toMatchObject({ observation, reference: originalReference, output });
    }
  } finally {
    service.close();
    reopened?.close();
    await fixture.close();
  }
});
