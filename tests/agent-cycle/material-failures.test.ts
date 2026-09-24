import { it, expect } from "vitest";
import { mkdtemp, rm, unlink, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createKernelProject,
  openResearchDeliberationKernel,
  createProjectStateBackup,
  previewProjectStateRestore,
  restoreProjectState,
  type KernelApplicationOptions,
} from "@sestina/core";
const token = Object.freeze({});
const options: KernelApplicationOptions = {
  resolveUser: (v) =>
    v === token ? { kind: "user", actorId: "synthetic-user" } : undefined,
};
async function fixture(extra: Partial<KernelApplicationOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), "sestina-material-failure-"));
  await createKernelProject({
    projectPath: root,
    title: "Synthetic materials",
    confirmed: true,
  });
  const k = await openResearchDeliberationKernel(root, {
    ...options,
    ...extra,
  });
  const prepare = async (payload: unknown) => {
    const r = k.createReview("Synthetic material review", token);
    const s = await k.skipAssessment(r.id, r.version, token);
    return k.prepareEffect(s.id, s.version, payload, token);
  };
  const commit = (r: Awaited<ReturnType<typeof prepare>>) =>
    k.commitEffect(
      r.id,
      r.version,
      r.effectDraft!.previewHash,
      r.effectDraft!.authorityCommandId!,
      token,
    );
  const intake = (requestId: string, text = "Synthetic source") =>
    k.intakeMaterial(
      { requestId, name: "observations.txt", mode: "text", text },
      token,
    );
  return {
    root,
    k,
    prepare,
    commit,
    intake,
    cleanup: async () => {
      k.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
it.each(["blob_published", "candidate_saved"] as const)(
  "W06 %s failure keeps canonical state empty and same-request retry recovers",
  async (point) => {
    let enabled = true;
    const f = await fixture({
      materialFaultInjection: (p) => {
        if (enabled && p === point) throw Error("synthetic fault");
      },
    });
    try {
      await expect(f.intake("retry-material")).rejects.toThrow();
      expect(f.k.materials(token).artifacts).toEqual([]);
      expect(f.k.materials(token).candidates).toEqual([]);
      enabled = false;
      const c = await f.intake("retry-material");
      expect(await f.intake("retry-material")).toEqual(c);
      expect(f.k.materials(token).candidates).toHaveLength(1);
      f.commit(
        await f.prepare({
          kind: "register_material",
          candidateId: c.id,
          reason: "Register",
        }),
      );
      expect(f.k.materials(token).artifacts).toHaveLength(1);
    } finally {
      await f.cleanup();
    }
  },
);
it("W06 only one of two candidates based on v1 becomes current; rejected candidate remains available", async () => {
  const f = await fixture();
  try {
    const c = await f.intake("v1");
    f.commit(
      await f.prepare({
        kind: "register_material",
        candidateId: c.id,
        reason: "Register",
      }),
    );
    const a = f.k.materials(token).artifacts[0]!;
    const [b, candidate] = await Promise.all([
      f.intake("v2-a", "Second A"),
      f.intake("v2-b", "Second B"),
    ]);
    const payload = (candidateId: string) => ({
      kind: "append_revision",
      candidateId,
      artifactId: a.id,
      expectedCurrentRevision: a.activeRevisionId,
      reason: "Append",
    });
    const first = await f.prepare(payload(b.id)),
      second = await f.prepare(payload(candidate.id));
    f.commit(first);
    expect(() => f.commit(second)).toThrow();
    expect(f.k.materials(token).artifacts[0]?.revisions).toHaveLength(2);
    expect(f.k.materials(token).candidates.map((c) => c.id)).toContain(
      candidate.id,
    );
  } finally {
    await f.cleanup();
  }
});
it("W07 rejects arbitrary paths, other-project candidates, and altered source locators", async () => {
  const a = await fixture(),
    b = await fixture();
  try {
    const c = await a.intake("source");
    expect(() =>
      b.k.readMaterialSource({ candidateId: c.id }, token),
    ).toThrow();
    expect(() =>
      a.k.readMaterialSource({ candidateId: "../../state.sqlite" }, token),
    ).toThrow();
    await expect(
      a.k.intakeMaterial(
        { requestId: "path", name: "x.txt", mode: "copy", path: "C:/secret" },
        token,
      ),
    ).rejects.toThrow();
    a.commit(
      await a.prepare({
        kind: "register_material",
        candidateId: c.id,
        reason: "Register",
      }),
    );
    const artifact = a.k.materials(token).artifacts[0]!,
      v1 = artifact.activeRevisionId!;
    const source = a.k.readMaterialSource(
      { artifactId: artifact.id, revisionId: v1, fragmentId: "fragment-1" },
      token,
    ).sourceRef!;
    await expect(
      a.prepare({
        kind: "create_or_resolve_issue",
        mode: "create",
        reason: "Synthetic",
        issue: {
          kind: "evidence_boundary",
          target: { kind: "artifact", artifactId: artifact.id },
          violatedCriterion: "Bound source",
          rationaleConcepts: ["source"],
          summary: "Synthetic boundary",
          sourceArtifactId: artifact.id,
          sourceRevisionId: v1,
          sourceRevisionContentHash: source.digest,
          lineageRootRevisionId: v1,
          sourceRef: {
            ...source,
            locator: { ...source.locator, end: source.locator.end - 1 },
          },
        },
      }),
    ).rejects.toThrow();
  } finally {
    await a.cleanup();
    await b.cleanup();
  }
});
it("W06 backup restores all material bytes before records, and cannot revive forgotten material", async () => {
  const f = await fixture();
  let reopened: typeof f.k | undefined;
  try {
    const c = await f.intake("v1");
    f.commit(
      await f.prepare({
        kind: "register_material",
        candidateId: c.id,
        reason: "Register",
      }),
    );
    const a = f.k.materials(token).artifacts[0]!;
    const backup = await createProjectStateBackup({
      projectRoot: f.root,
      kernelRecovery: true,
    });
    expect(backup.ok).toBe(true);
    if (!backup.ok) throw Error("backup failed");
    f.k.close();
    const path = join(
      f.root,
      ".sestina",
      "materials",
      "blobs",
      c.material.original.digest,
    );
    const original = await readFile(path);
    await unlink(path);
    const input = {
      projectRoot: f.root,
      backupId: backup.value.backupId,
      kernelRecovery: true,
    };
    const preview = await previewProjectStateRestore(input);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw Error("preview failed");
    const restored = await restoreProjectState({
      ...input,
      confirmed: true,
      expectedStateHash: preview.value.currentStateHash,
      expectedManifestHash: preview.value.manifestHash,
    });
    expect(restored.ok).toBe(true);
    expect(await readFile(path)).toEqual(original);
    reopened = await openResearchDeliberationKernel(f.root, options);
    expect(
      reopened.readMaterialSource(
        { artifactId: a.id, revisionId: a.activeRevisionId },
        token,
      ).text,
    ).toBe("Synthetic source");
    const forget = reopened.previewForgetMaterial(a.id, token);
    reopened.forgetMaterial(
      "forget-source",
      forget.projectRevision,
      {
        artifactId: a.id,
        expectedVersion: forget.artifact.version,
        reason: "Forget",
      },
      token,
    );
    const copyPlan = await reopened.privacyCopyPreview(token);
    expect(copyPlan.blocked).toEqual([]);
    expect(
      copyPlan.files.some((file) =>
        file.locationToken.startsWith("backups/forensic/"),
      ),
    ).toBe(true);
    reopened.close();
    reopened = undefined;
    expect((await previewProjectStateRestore(input)).ok).toBe(false);
    reopened = await openResearchDeliberationKernel(f.root, options);
    const finalPlan = await reopened.privacyCopyPreview(token);
    const forensicFile = finalPlan.files.find((file) =>
      file.locationToken.startsWith("backups/forensic/"),
    )!;
    const unknownFile = join(
      f.root,
      ".sestina",
      forensicFile.locationToken.split("/").slice(0, -1).join("/"),
      "unexpected.txt",
    );
    await writeFile(unknownFile, "Synthetic unknown file");
    expect(
      (await reopened.privacyCopyPreview(token)).blocked.length,
    ).toBeGreaterThan(0);
    await unlink(unknownFile);
    expect(
      (await reopened.cleanupPrivacy(finalPlan.planHash, false, token)).status,
    ).toBe("complete");
  } finally {
    reopened?.close();
    await f.cleanup();
  }
});
