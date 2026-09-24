import { it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createKernelProject,
  openResearchDeliberationKernel,
  createProjectStateBackup,
} from "@sestina/core";
import { readKernelSnapshot } from "@sestina/research-store";

it("W06 empty project registers v1, appends v2, preserves old source and reopens through production Kernel", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-material-"));
  const token = Object.freeze({});
  const options = {
    resolveUser: (value: unknown) =>
      value === token
        ? { kind: "user" as const, actorId: "synthetic-user" }
        : undefined,
  };
  let k: Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    await createKernelProject({
      projectPath: root,
      title: "Synthetic source lifecycle",
      confirmed: true,
    });
    k = await openResearchDeliberationKernel(root, options);
    const candidate = await k.intakeMaterial(
      {
        requestId: "synthetic-intake-1",
        name: "observations.md",
        mode: "text",
        text: "# Observations\nVersion one evidence.\n",
      },
      token,
    );
    const adopt = async (payload: unknown) => {
      const review = k!.createReview("User adopts synthetic source", token);
      const ready = await k!.skipAssessment(review.id, review.version, token);
      const prepared = k!.prepareEffect(
        ready.id,
        ready.version,
        payload,
        token,
      );
      const d = prepared.effectDraft!;
      const receipt = k!.commitEffect(
        prepared.id,
        prepared.version,
        d.previewHash,
        d.authorityCommandId!,
        token,
      );
      expect(
        k!.commitEffect(
          prepared.id,
          prepared.version,
          d.previewHash,
          d.authorityCommandId!,
          token,
        ),
      ).toEqual(receipt);
      return receipt;
    };
    await adopt({
      kind: "register_material",
      candidateId: candidate.id,
      reason: "Register source",
    });
    const first = k.materials(token).artifacts[0]!;
    const v1 = first.activeRevisionId!;
    expect(
      k.readMaterialSource({ artifactId: first.id, revisionId: v1 }, token)
        .text,
    ).toContain("Version one");
    expect(
      k
        .exportMaterial(
          { artifactId: first.id, revisionId: v1, part: "original" },
          token,
        )
        .bytes.toString("utf8"),
    ).toBe("# Observations\nVersion one evidence.\n");
    const backup = await createProjectStateBackup({
      projectRoot: root,
      kernelRecovery: true,
    });
    expect(backup.ok).toBe(true);
    const source = k.readMaterialSource(
      { artifactId: first.id, revisionId: v1, fragmentId: "fragment-2" },
      token,
    );
    await adopt({
      kind: "create_or_resolve_issue",
      mode: "create",
      reason: "Keep this evidence boundary",
      issue: {
        kind: "evidence_boundary",
        target: { kind: "artifact", artifactId: first.id },
        violatedCriterion: "Do not infer causality",
        rationaleConcepts: ["observations"],
        summary: "Observational source needs qualification",
        sourceArtifactId: first.id,
        sourceRevisionId: v1,
        sourceRevisionContentHash: first.revisions[0]!.content.contentHash,
        lineageRootRevisionId: v1,
        sourceRef: source.sourceRef,
      },
    });
    const next = await k.intakeMaterial(
      {
        requestId: "synthetic-intake-2",
        name: "observations.md",
        mode: "text",
        text: "# Observations\nVersion two evidence.\n",
      },
      token,
    );
    await adopt({
      kind: "append_revision",
      candidateId: next.id,
      artifactId: first.id,
      expectedCurrentRevision: v1,
      reason: "Append source",
    });
    expect(
      k.readMaterialSource({ artifactId: first.id, revisionId: v1 }, token)
        .text,
    ).toContain("Version one");
    k.close();
    k = await openResearchDeliberationKernel(root, options);
    const reopened = k.materials(token).artifacts[0]!;
    expect(reopened.revisions).toHaveLength(2);
    expect(reopened.activeRevisionId).not.toBe(v1);
    const issue = readKernelSnapshot(
      k.database,
      k.projectId,
    ).state.objects.find((o) => o.kind === "issue")!;
    expect(issue.data.sourceRef).toEqual(source.sourceRef);
    expect(issue.data.sourceRevisionId).toBe(v1);
    expect(
      k.readMaterialSource({ artifactId: first.id, revisionId: v1 }, token)
        .text,
    ).toContain("Version one");
    const preview = k.previewForgetMaterial(first.id, token);
    k.forgetMaterial(
      "synthetic-forget",
      preview.projectRevision,
      {
        artifactId: first.id,
        expectedVersion: preview.artifact.version,
        reason: "Forget synthetic source",
      },
      token,
    );
    expect(() =>
      k!.readMaterialSource({ artifactId: first.id, revisionId: v1 }, token),
    ).toThrow();
    expect(() =>
      k!.exportMaterial(
        { artifactId: first.id, revisionId: v1, part: "original" },
        token,
      ),
    ).toThrow();
    const plan = await k.privacyCopyPreview(token);
    expect(
      plan.files.some((f) => f.locationToken.startsWith("materials/blobs/")),
    ).toBe(true);
    expect(plan.blocked).toEqual([]);
    const cleanup = await k.cleanupPrivacy(plan.planHash, false, token);
    expect(cleanup.status).toBe("complete");
  } finally {
    k?.close();
    await rm(root, { recursive: true, force: true });
  }
});
