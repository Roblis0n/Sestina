import { expect, it } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { readManuscriptExecutedMethodEvidence } from "../../packages/core/src/kernel-manuscript-executed-method-evidence.js";
import { agentFixture } from "./agent-fixture.js";

it("describes a completed CSV analysis without a derived table", async () => {
  const fixture = await agentFixture(false, "site,value,group\nA,10,甲\nB,30,乙\n", "observations.csv");
  const { k, cap, runs } = fixture;
  const service = new AnalysisJobService(runs);
  try {
    const ref = fixture.source.sourceRef;
    if (!ref) throw Error("source_missing");
    const input = { artifactId: ref.artifactId, revisionId: ref.revisionId };
    const material = k.readMaterialSource(input, cap);
    const method = {
      schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
      variables: { subject: "site", group: "group", value: "value" },
      missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
      preparation: { version: "1.0.0", missingMarkers: {}, numericConversion: "strict_decimal",
        dictionary: { valueMeaning: null, unit: null, observationUnit: null, sampleUnit: null } },
    } as const;
    const preparation = k.previewAnalysisPreparation({ ...input, method, format: "csv" }, cap);
    if (!preparation.confirmationDigest || !preparation.preparedSnapshotDigest) throw Error("preparation_missing");
    const run = runs.create({
      requestId: "raw-csv-analysis", projectSessionId: "raw-csv-session", goal: "Describe CSV",
      scope: {
        ...fixture.scope, provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS,
        materials: [{ ...input, fragmentIds: material.fragments.map(fragment => fragment.id),
          contentHash: material.material.parsed.digest, permissionVersion: material.material.privacyVersion, outbound: false }],
        workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1,
          config: { sourceKey: [input.artifactId, input.revisionId, material.fragments[0]?.id].join(":"), format: "csv",
            method, backend: "trusted_statistics", dataDictionary: {},
            preparation: { version: "1.0.0", confirmationDigest: preparation.confirmationDigest,
              sourceDigest: preparation.source.digest, snapshotDigest: preparation.preparedSnapshotDigest } } },
      },
    });
    runs.approve(run.id, run.revision, "synthetic-user");
    service.start(run.id);
    expect((await service.wait(run.id)).run.status).toBe("completed");
    const source = k.resultsSources({}, cap).sources.find(item => item.ref.runId === run.id);
    if (!source) throw Error("result_missing");
    const evidence = readManuscriptExecutedMethodEvidence(k.database, k.projectId, source);
    expect(evidence.source.ref).toEqual(source.ref);
    expect(evidence.sourceRefs).toEqual([]);
    expect(evidence.evidence).toMatchObject({ observationCount: 2, groupField: "group", valueField: "value",
      comparison: null, rulesMatch: null, sameObservations: null, changesAvailable: false });
    expect(evidence.suggestedText).toContain("descriptive-statistics/2.0.0");
    expect(() => readManuscriptExecutedMethodEvidence(k.database, k.projectId, source, source.ref)).toThrow("relation_mismatch");
  } finally {
    service.close();
    await fixture.close();
  }
}, 120_000);
