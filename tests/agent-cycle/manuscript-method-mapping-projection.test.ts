import { expect, it } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { KernelMaterials } from "../../packages/core/src/kernel-materials.js";
import { projectManuscriptMappingBasis } from "../../packages/core/src/kernel-manuscript-mapping-basis.js";
import { agentFixture } from "./agent-fixture.js";

it("distinguishes an added mapping used by the mean from one without an observation", async () => {
  const fixture = await agentFixture(false, "site,value\nA,10\nA,14\nB,30\nC,50\n", "observations.csv");
  const { k, cap, runs } = fixture;
  const service = new AnalysisJobService(runs);
  const required = <T,>(value: T | null | undefined): T => {
    if (value == null) throw Error("fixture_value_missing");
    return value;
  };
  interface Version { artifactId: string; revisionId: string }
  const adopt = async (candidateId: string, target?: Version): Promise<Version> => {
    const review = k.createReview("Register synthetic CSV", cap);
    const ready = await k.skipAssessment(review.id, review.version, cap);
    const reason = "Synthetic CSV";
    const prepared = k.prepareEffect(ready.id, ready.version, target
      ? { kind: "append_revision", candidateId, artifactId: target.artifactId, expectedCurrentRevision: target.revisionId, reason }
      : { kind: "register_material", candidateId, reason }, cap);
    const draft = required(prepared.effectDraft);
    k.commitEffect(prepared.id, prepared.version, draft.previewHash, required(draft.authorityCommandId), cap);
    const artifact = required(k.materials(cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidateId)));
    return { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) };
  };
  const intake = async (requestId: string, text: string) => k.intakeMaterial({ requestId, name: requestId + ".csv", mode: "text", text }, cap);
  const method = {
    schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
    variables: { subject: null, group: "label", value: "value" },
    missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
    preparation: { version: "1.0.0", missingMarkers: {}, numericConversion: "strict_decimal",
      dictionary: { valueMeaning: null, unit: null, observationUnit: null, sampleUnit: null } },
  } as const;
  const execute = async (input: Version, requestId: string) => {
    const source = k.readMaterialSource(input, cap);
    const preparation = k.previewAnalysisPreparation({ ...input, method, format: "csv" }, cap);
    const run = runs.create({ requestId, projectSessionId: "mapping-sample", goal: requestId,
      scope: { ...fixture.scope, provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS,
        materials: [{ ...input, fragmentIds: source.fragments.map(fragment => fragment.id), contentHash: source.material.parsed.digest,
          permissionVersion: source.material.privacyVersion, outbound: false }],
        workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1,
          config: { sourceKey: [input.artifactId, input.revisionId, required(source.fragments[0]).id].join(":"), format: "csv", method,
            backend: "trusted_statistics", dataDictionary: {}, preparation: { version: "1.0.0",
              confirmationDigest: required(preparation.confirmationDigest), sourceDigest: preparation.source.digest,
              snapshotDigest: required(preparation.preparedSnapshotDigest) } } } } });
    runs.approve(run.id, run.revision, "synthetic-user");
    service.start(run.id);
    expect((await service.wait(run.id)).run.status).toBe("completed");
    return required(k.resultsSources({}, cap).sources.find(source => source.ref.runId === run.id));
  };
  try {
    const original = required(fixture.source.sourceRef);
    const observation = { artifactId: original.artifactId, revisionId: original.revisionId };
    const reference = await adopt((await intake("mapping-old", "site,group\nA,丙\nC,甲\n")).id);
    const recipe = { observation, reference, rule: { observationKey: "site", referenceKey: "site",
      columns: [{ referenceColumn: "group", outputColumn: "label" }] } };
    const preview = k.previewAnalysisTableJoin(recipe, cap);
    const oldInput = await adopt((await k.saveAnalysisTableJoin({ ...recipe, confirmationDigest: required(preview.confirmationDigest) }, cap)).candidateId);
    const oldSource = await execute(oldInput, "old-analysis");
    const nextReference = await adopt((await intake("mapping-new", "site,group\nA,丙\nC,甲\nB,甲\nZ,甲\n")).id, reference);
    const impactInput = { resultRef: oldSource.ref, referenceRevisionId: nextReference.revisionId };
    const impact = k.previewAnalysisTableJoinReferenceImpact(impactInput, cap);
    const nextInput = await adopt((await k.saveAnalysisTableJoinReferenceImpact({ ...impactInput, confirmationDigest: required(impact.confirmationDigest) }, cap)).candidateId);
    const nextSource = await execute(nextInput, "new-analysis");
    const version = { manuscriptId: "rman_00000000000000000000000000", draftId: "synthetic-draft",
      artifactId: "rart_00000000000000000000000000", revisionId: "rrev_00000000000000000000000000", receiptId: "rrcp_00000000000000000000000000" };
    const projection = projectManuscriptMappingBasis({ materials: new KernelMaterials(k.database, k.projectId), version,
      sectionId: "methods", blockId: "methods-block", oldSourceRef: oldSource.ref, newSource: nextSource });
    expect(projection.changes.map(({ key, before, after }) => ({ key, before, after }))).toEqual([
      { key: "B", before: null, after: "甲" }, { key: "Z", before: null, after: "甲" },
    ]);
    const used = required(projection.changes.find(change => change.key === "B"));
    const unused = required(projection.changes.find(change => change.key === "Z"));
    expect(used.observations).toHaveLength(1);
    expect(used.observations[0]?.observation).toMatchObject({ record: 3, csvLine: 4, group: "甲", value: 30, status: "included", referenceRecord: 3 });
    expect(unused.observations).toEqual([]);
    if (!("groups" in nextSource.statistics)) throw Error("unexpected_statistics");
    expect(nextSource.statistics.groups.find(group => group.group === "甲")).toMatchObject({ nonmissingRows: 2, sum: 80, mean: 40 });
  } finally { service.close(); await fixture.close(); }
}, 120_000);
