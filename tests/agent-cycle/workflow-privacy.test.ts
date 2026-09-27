import { expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  createProjectStateBackup,
  openResearchDeliberationKernel,
  previewProjectStateRestore,
} from "@sestina/core";
import { importBibliography, exportBibliography } from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

it("S07 source forgetting covers derived library, standard exports, dependent Run, backup and reopened privacy cleanup", async () => {
  const f = await agentFixture();
  let reopened:
    Awaited<ReturnType<typeof openResearchDeliberationKernel>> | undefined;
  try {
    const bib =
      "@article{Synthetic,title={S07_PRIVATE_LIBRARY_ENTRY},doi={10.1234/synthetic},year={2026}}";
    const original = await f.k.intakeMaterial(
      {
        requestId: "bibliography-source",
        name: "原始书目.bib",
        mode: "text",
        text: bib,
      },
      f.cap,
    );
    const adopt = async (candidateId: string) => {
      const review = f.k.createReview(
        "Adopt selected synthetic exchange",
        f.cap,
      );
      const ready = await f.k.skipAssessment(review.id, review.version, f.cap);
      const prepared = f.k.prepareEffect(
        ready.id,
        ready.version,
        {
          kind: "register_material",
          candidateId,
          reason: "Keep the selected source",
        },
        f.cap,
      );
      const draft = prepared.effectDraft!;
      f.k.commitEffect(
        prepared.id,
        prepared.version,
        draft.previewHash,
        draft.authorityCommandId!,
        f.cap,
      );
      return f.k
        .materials(f.cap)
        .artifacts.find((a) =>
          a.revisions.some(
            (r) => r.managedMaterial?.candidateId === candidateId,
          ),
        )!;
    };
    const originalArtifact = await adopt(original.id);
    const imported = importBibliography("bibtex", bib);
    const library = await f.k.intakeMaterial(
      {
        requestId: "derived-library",
        name: "无损书目.json",
        mode: "text",
        text: JSON.stringify(imported),
        derivedFromCandidateIds: [original.id],
      },
      f.cap,
    );
    const pendingExport = await f.k.intakeMaterial(
      {
        requestId: "pending-export",
        name: "待采纳书目.ris",
        mode: "text",
        text: exportBibliography("ris", imported.entries),
        derivedFromCandidateIds: [library.id],
      },
      f.cap,
    );
    const adoptedExport = await f.k.intakeMaterial(
      {
        requestId: "adopted-export",
        name: "已采纳书目.bib",
        mode: "text",
        text: exportBibliography("bibtex", imported.entries),
        derivedFromCandidateIds: [library.id],
      },
      f.cap,
    );
    const exportedArtifact = await adopt(adoptedExport.id);
    const read = f.k.readMaterialSource(
      {
        artifactId: exportedArtifact.id,
        revisionId: exportedArtifact.activeRevisionId!,
        fragmentId: "fragment-1",
      },
      f.cap,
    );
    expect(read.text).toContain("S07_PRIVATE_LIBRARY_ENTRY");
    const run = f.runs.create({
      requestId: "derived-run",
      projectSessionId: "session",
      goal: "Inspect the authorized derived bibliography",
      scope: {
        ...f.scope,
        materials: [
          {
            artifactId: exportedArtifact.id,
            revisionId: exportedArtifact.activeRevisionId!,
            fragmentIds: ["fragment-1"],
            contentHash: read.material.parsed.digest,
            permissionVersion: read.material.privacyVersion,
            outbound: false,
          },
        ],
      },
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const fence = f.runs.claim(run.id, "coordinator");
    f.runs.candidate(
      fence,
      "derived-run-result",
      {
        name: "来源结果.md",
        text: "S07_PRIVATE_LIBRARY_ENTRY is a synthetic entry.",
        rootHandle: f.scope.candidateRootHandle,
        opinion: null,
      },
      [read.sourceRef],
    );
    const backup = await createProjectStateBackup({
      projectRoot: f.root,
      kernelRecovery: true,
    });
    expect(backup.ok).toBe(true);
    if (!backup.ok) throw Error("Synthetic source backup failed");
    const preview = f.k.previewForgetMaterial(originalArtifact.id, f.cap);
    f.k.forgetMaterial(
      "forget-library-source",
      preview.projectRevision,
      {
        artifactId: originalArtifact.id,
        expectedVersion: originalArtifact.version,
        reason: "Forget source and all managed derivatives",
      },
      f.cap,
    );
    expect(
      f.k.materials(f.cap).candidates.map((candidate) => candidate.id),
    ).not.toContain(library.id);
    expect(
      f.k.materials(f.cap).candidates.map((candidate) => candidate.id),
    ).not.toContain(pendingExport.id);
    for (const candidate of [original, library, pendingExport, adoptedExport])
      expect(() =>
        f.k.readMaterialSource({ candidateId: candidate.id }, f.cap),
      ).toThrow();
    expect(() =>
      f.k.exportMaterial(
        {
          artifactId: exportedArtifact.id,
          revisionId: exportedArtifact.activeRevisionId!,
          part: "original",
        },
        f.cap,
      ),
    ).toThrow();
    expect(() => f.runs.candidateText(run.id, "derived-run-result")).toThrow();
    expect(f.runs.read(run.id)).toMatchObject({
      forgotten: true,
      status: "cancelled",
    });
    f.k.close();
    expect(
      (
        await previewProjectStateRestore({
          projectRoot: f.root,
          backupId: backup.value.backupId,
          kernelRecovery: true,
        })
      ).ok,
    ).toBe(false);
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    expect(reopened.materials(f.cap).candidates).toHaveLength(0);
    expect(() =>
      reopened!.readMaterialSource({ candidateId: pendingExport.id }, f.cap),
    ).toThrow();
    const cleanupPlan = await reopened.privacyCopyPreview(f.cap);
    expect(cleanupPlan.blocked).toEqual([]);
    expect(
      cleanupPlan.files.some((file) =>
        file.locationToken.startsWith("backups/"),
      ),
    ).toBe(true);
    expect(
      cleanupPlan.files.some(
        (file) =>
          file.locationToken ===
          `materials/blobs/${library.material.original.digest}`,
      ),
    ).toBe(true);
    expect(
      (await reopened.cleanupPrivacy(cleanupPlan.planHash, false, f.cap))
        .status,
    ).toBe("complete");
    expect(
      existsSync(
        join(
          f.root,
          ".sestina",
          "materials",
          "blobs",
          library.material.original.digest,
        ),
      ),
    ).toBe(false);
    expect(
      existsSync(
        join(
          f.root,
          ".sestina",
          "materials",
          "blobs",
          pendingExport.material.original.digest,
        ),
      ),
    ).toBe(false);
    // The unrelated source selected when creating the fixture remains readable.
    expect(
      reopened.readMaterialSource(
        {
          artifactId: f.scope.materials[0]!.artifactId,
          revisionId: f.scope.materials[0]!.revisionId,
        },
        f.cap,
      ).text,
    ).toContain("correlation");
  } finally {
    reopened?.close();
    await f.close();
  }
});
