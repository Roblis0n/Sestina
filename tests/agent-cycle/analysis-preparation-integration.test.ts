import { expect, it } from "vitest";
import { agentFixture } from "./agent-fixture.js";
import { LOCAL_ANALYSIS_PROVIDER, analysisPlan } from "@sestina/application";
import { WORKFLOW_TOOL_LIMITS } from "@sestina/core";

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined)
    throw Error("fixture_value_missing");
  return value;
}

it("freezes the exact complete source and rejects changed preparation before creating a Run", async () => {
  const f = await agentFixture();
  try {
    const candidate = await f.k.intakeMaterial(
      {
        requestId: "prep-source",
        name: "measurements.json",
        mode: "text",
        text: JSON.stringify([
          { person: "a", score: "2" },
          { person: "a", score: "2" },
          { person: "b", score: "NA" },
          { person: "c", score: "8" },
        ]),
      },
      f.cap,
    );
    const review = f.k.createReview("Synthetic preparation source", f.cap),
      ready = await f.k.skipAssessment(review.id, review.version, f.cap),
      prepared = f.k.prepareEffect(
        ready.id,
        ready.version,
        {
          kind: "register_material",
          candidateId: candidate.id,
          reason: "Synthetic data",
        },
        f.cap,
      ),
      draft = required(prepared.effectDraft);
    f.k.commitEffect(
      prepared.id,
      prepared.version,
      draft.previewHash,
      required(draft.authorityCommandId),
      f.cap,
    );
    const artifact = required(
      f.k
        .materials(f.cap)
        .artifacts.find((a) =>
          a.revisions.some(
            (r) => r.managedMaterial?.candidateId === candidate.id,
          ),
        ),
    );
    const ref = {
      artifactId: artifact.id,
      revisionId: required(artifact.activeRevisionId),
      format: "json",
    };
    const method = {
      schemaVersion: "1.0.0",
      id: "descriptive-statistics",
      version: "2.0.0",
      variables: { subject: "person", group: null, value: "score" },
      missing: "exclude_value_keep_record",
      duplicates: "subject_group_value_keep_first",
      seed: 0,
      preparation: {
        version: "1.0.0",
        missingMarkers: { score: ["NA"] },
        numericConversion: "strict_decimal",
        dictionary: {
          valueMeaning: null,
          unit: "points",
          observationUnit: "measurement",
          sampleUnit: "person",
        },
      },
    };
    const preview = f.k.previewAnalysisPreparation({ ...ref, method }, f.cap);
    expect(preview.preview).toMatchObject({
      status: "ready",
      readStatus: "complete",
      inputRows: 4,
    });
    expect(preview.confirmationDigest).toMatch(/^[a-f0-9]{64}$/);
    const source = f.k.readMaterialSource(
      { artifactId: ref.artifactId, revisionId: ref.revisionId },
      f.cap,
    );
    const scope = {
      ...f.scope,
      provider: LOCAL_ANALYSIS_PROVIDER,
      materials: [
        {
          artifactId: ref.artifactId,
          revisionId: ref.revisionId,
          fragmentIds: source.fragments.map((x) => x.id),
          contentHash: source.material.parsed.digest,
          permissionVersion: source.material.privacyVersion,
          outbound: false,
        },
      ],
      toolLimits: WORKFLOW_TOOL_LIMITS,
      workflow: {
        schemaVersion: "1.0.0",
        kind: "analysis",
        revision: 1,
        config: {
          sourceKey: `${ref.artifactId}:${ref.revisionId}:${required(source.fragments[0]).id}`,
          format: "json",
          method,
          backend: "isolated_python",
          dataDictionary: {},
          preparation: {
            version: "1.0.0",
            confirmationDigest: required(preview.confirmationDigest),
            sourceDigest: preview.source.digest,
            snapshotDigest: required(preview.preparedSnapshotDigest),
          },
        },
      },
    };
    const run = f.runs.create({
      projectSessionId: "preparation-session",
      requestId: "prepared-original",
      goal: "Prepared data",
      scope,
    });
    expect(run.scope.workflow?.config.preparation).toEqual(
      scope.workflow.config.preparation,
    );
    expect(analysisPlan(f.runs,run.id)?.preparation).toEqual(scope.workflow.config.preparation);
    const changed = structuredClone(scope);
    changed.workflow.config.method.preparation.missingMarkers.score = [
      "different",
    ];
    expect(() =>
      f.runs.create({
        projectSessionId: "preparation-session",
        requestId: "prepared-changed",
        goal: "Changed rules",
        scope: changed,
      }),
    ).toThrow();
    const changedSource = structuredClone(scope);
    changedSource.workflow.config.preparation.sourceDigest = "0".repeat(64);
    expect(() =>
      f.runs.create({
        projectSessionId: "preparation-session",
        requestId: "prepared-changed-source",
        goal: "Changed source",
        scope: changedSource,
      }),
    ).toThrow();
    expect(
      f.k.readMaterialSource(
        { artifactId: ref.artifactId, revisionId: ref.revisionId },
        f.cap,
      ).text,
    ).toEqual(source.text);
  } finally {
    await f.close();
  }
});
