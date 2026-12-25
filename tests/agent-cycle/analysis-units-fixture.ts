import { expect } from "vitest";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import type { AnalysisMethodV2 } from "@sestina/research";
import { KernelMaterials } from "../../packages/core/src/kernel-materials.js";
import { agentFixture } from "./agent-fixture.js";

export function required<T>(value: T | null | undefined): T {
  if (value == null) throw Error("missing_synthetic_input");
  return value;
}

export const method: AnalysisMethodV2 = {
  schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
  variables: { subject: "site", group: "category", value: "reading" },
  missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
  preparation: {
    version: "1.0.0", missingMarkers: { reading: ["NA"], category: ["?"] }, numericConversion: "strict_decimal",
    dictionary: { valueMeaning: "score", unit: "points", observationUnit: "visit", sampleUnit: "station" },
  },
};
interface Version { artifactId: string; revisionId: string }

export async function fixtureFor(text: string, format = "csv") {
  const fixture = await agentFixture(false, text, "measurements." + format);
  const { k, cap, runs } = fixture;
  const service = new AnalysisJobService(runs);
  const source = required(fixture.source.sourceRef);
  const observation = { artifactId: source.artifactId, revisionId: required(source.revisionId) };
  const execute = async (goal: string, rule = method, input: Version = observation) => {
    const data = k.readMaterialSource(input, cap);
    const preview = k.previewAnalysisPreparation({ ...input, method: rule, format }, cap);
    const run = runs.create({
      requestId: goal, projectSessionId: "units", goal, scope: {
        ...fixture.scope, provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS,
        materials: [{ ...input, fragmentIds: data.fragments.map(f => f.id), contentHash: data.material.parsed.digest,
          permissionVersion: data.material.privacyVersion, outbound: false }],
        workflow: { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: {
          sourceKey: [input.artifactId, input.revisionId, required(data.fragments[0]).id].join(":"),
          format, method: rule, backend: "trusted_statistics", dataDictionary: {},
          preparation: { version: "1.0.0", confirmationDigest: required(preview.confirmationDigest),
            sourceDigest: preview.source.digest, snapshotDigest: required(preview.preparedSnapshotDigest) },
        } },
      },
    });
    runs.approve(run.id, run.revision, "synthetic-user");
    service.start(run.id);
    const completed = (await service.wait(run.id)).run;
    expect(completed.status, completed.lastError ?? "local statistics job").toBe("completed");
    return required(k.resultsSources({}, cap).sources.find(item => item.ref.runId === run.id)).ref;
  };
  return { ...fixture, observation, execute, materials: new KernelMaterials(k.database, k.projectId),
    close: async () => { service.close(); await fixture.close(); } };
}

export async function adopt(f: Awaited<ReturnType<typeof fixtureFor>>, candidateId: string, prior?: Version) {
  const { k, cap } = f;
  let review = k.createReview("Register the synthetic join source", cap);
  review = await k.skipAssessment(review.id, review.version, cap);
  const reason = "Synthetic units fixture";
  review = k.prepareEffect(review.id, review.version, prior
    ? { kind: "append_revision", candidateId, artifactId: prior.artifactId, expectedCurrentRevision: prior.revisionId, reason }
    : { kind: "register_material", candidateId, reason }, cap);
  const draft = required(review.effectDraft);
  k.commitEffect(review.id, review.version, draft.previewHash, required(draft.authorityCommandId), cap);
  const artifact = required(k.materials(cap).artifacts.find(item =>
    item.revisions.some(revision => revision.managedMaterial?.candidateId === candidateId)));
  return { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) };
}
