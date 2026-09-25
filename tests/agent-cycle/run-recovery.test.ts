import { it, expect } from "vitest";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";
import {
  createProjectStateBackup,
  openResearchDeliberationKernel,
  KernelRuns,
  kernelHash,
  previewProjectStateRestore,
  restoreProjectState,
} from "@sestina/core";
import { unlink, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AgentRunService,
  ProgressGuard,
  ToolBroker,
} from "@sestina/application";
import { vi } from "vitest";
it("W10 restore recovers candidate bytes but cannot roll back a later grant revocation or budget", async () => {
  const f = await agentFixture(),
    service = new AgentRunService(f.runs, syntheticTransport(f.scope));
  let reopened: typeof f.k | undefined;
  try {
    service.start(f.run.id);
    await service.wait(f.run.id);
    const candidate = f.runs.repository.records(f.run.id, "candidate")[0]!;
    const pending = f.runs.create({
      requestId: "restore-pending",
      projectSessionId: "test",
      goal: "Pending task",
      scope: f.scope,
    });
    f.runs.approve(pending.id, pending.revision, "synthetic-user");
    const b = await createProjectStateBackup({
      projectRoot: f.root,
      kernelRecovery: true,
    });
    if (!b.ok) throw Error("backup_failed");
    service.close();
    f.k.close();
    const path = join(
        f.root,
        ".sestina/materials/blobs",
        String(candidate.payload.digest),
      ),
      original = await readFile(path);
    await unlink(path);
    const input = {
      projectRoot: f.root,
      backupId: b.value.backupId,
      kernelRecovery: true,
    };
    const preview = await previewProjectStateRestore(input);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw Error("preview_failed");
    expect(
      (
        await restoreProjectState({
          ...input,
          confirmed: true,
          expectedStateHash: preview.value.currentStateHash,
          expectedManifestHash: preview.value.manifestHash,
        })
      ).ok,
    ).toBe(true);
    expect(await readFile(path)).toEqual(original);
    reopened = await openResearchDeliberationKernel(f.root, f.options);
    const runs = await reopened.agentRuns(f.cap);
    runs.stop(pending.id, "revoke");
    runs.finishStop(pending.id);
    reopened.close();
    reopened = undefined;
    expect((await previewProjectStateRestore(input)).ok).toBe(false);
  } finally {
    reopened?.close();
    service.close();
    await f.close();
  }
});

it("W10 reconciles immutable publication before indexing without repeating the write", async () => {
  const f = await agentFixture();
  try {
    const fence = f.runs.claim(f.run.id, "writer"),
      broker = new ToolBroker(f.runs, fence),
      m = f.scope.materials[0]!;
    const read = await broker.call("read", "read_source", {
      artifactId: m.artifactId,
      revisionId: m.revisionId,
      fragmentId: "fragment-1",
      offset: 0,
      limit: 6000,
    });
    const original = f.runs.repository.update.bind(f.runs.repository);
    const failure = vi
      .spyOn(f.runs.repository, "update")
      .mockImplementation((record) => {
        if (record.kind === "candidate" && record.payload.status === "indexed")
          throw new Error("interrupted after publication");
        return original(record);
      });
    try {
      await expect(
        broker.call("write", "submit_opinion", {
          name: "recovered.md",
          text: "Insufficient evidence",
          rootHandle: f.scope.candidateRootHandle,
          sources: [read.sourceKey],
          verdict: "insufficient",
          publicReason: "Correlation only",
        }),
      ).rejects.toThrow();
    } finally {
      failure.mockRestore();
    }
    f.runs.recover(true);
    const c = f.runs
      .details(f.run.id)
      .records.find((r) => r.kind === "candidate")!;
    expect(c.payload.status).toBe("indexed");
    expect(f.runs.candidateText(f.run.id, c.id)).toBe("Insufficient evidence");
    expect(f.runs.read(f.run.id).status).toBe("paused");
  } finally {
    await f.close();
  }
});

it.each(["draft", "committed"])(
  "W10 candidates join backup closure; forgetting scrubs %s Review copies",
  async (reviewState) => {
    const f = await agentFixture(),
      service = new AgentRunService(f.runs, syntheticTransport(f.scope));
    try {
      service.start(f.run.id);
      await service.wait(f.run.id);
      const candidate = f.runs
        .details(f.run.id)
        .records.find((r) => r.kind === "candidate")!;
      const envelope = {
        schemaVersion: "1.0.0",
        projectId: f.k.projectId,
        suggestion: f.runs.candidateText(f.run.id, candidate.id),
        source: {
          kind: "host",
          hostId: "synthetic",
          invocationId: candidate.id,
        },
        createdAt: candidate.createdAt,
      };
      const review = f.k.importReviewEnvelope(
        { ...envelope, envelopeHash: kernelHash(envelope) },
        `agent:${f.run.id}`,
      );
      f.runs.linkReview(f.run.id, candidate.id, review.id);
      if (reviewState === "committed") {
        const ready = await f.k.skipAssessment(
          review.id,
          review.version,
          f.cap,
        );
        const prepared = f.k.prepareEffect(
          ready.id,
          ready.version,
          {
            kind: "record_only",
            outcome: "reference_only",
            reason: "Synthetic candidate retained for reference",
          },
          f.cap,
        );
        f.k.commitEffect(
          prepared.id,
          prepared.version,
          prepared.effectDraft!.previewHash,
          prepared.effectDraft!.authorityCommandId!,
          f.cap,
        );
      }
      const backup = await createProjectStateBackup({
        projectRoot: f.root,
        kernelRecovery: true,
      });
      expect(backup.ok).toBe(true);
      const artifact = f.k.materials(f.cap).artifacts[0]!,
        preview = f.k.previewForgetMaterial(artifact.id, f.cap);
      f.k.forgetMaterial(
        "forget-run",
        preview.projectRevision,
        {
          artifactId: artifact.id,
          expectedVersion: artifact.version,
          reason: "Forget synthetic source",
        },
        f.cap,
      );
      expect(f.runs.read(f.run.id).forgotten).toBe(true);
      expect(() => f.runs.candidateText(f.run.id, candidate.id)).toThrow();
      expect(JSON.stringify(f.runs.details(f.run.id))).not.toContain(
        "120 participants",
      );
      const forgottenReview = f.k.readReview(review.id, f.cap).review;
      expect(forgottenReview.status).toBe(
        reviewState === "draft" ? "stale" : "disposed",
      );
      expect(JSON.stringify(forgottenReview)).not.toContain("120 participants");
      const copies = await f.k.privacyCopyPreview(f.cap);
      expect(JSON.stringify(copies)).toContain(
        String(candidate.payload.digest),
      );
    } finally {
      service.close();
      await f.close();
    }
  },
);
it("W10 expired, revoked and retargeted grants fence old tickets without resetting usage", async () => {
  const f = await agentFixture();
  try {
    const fence = f.runs.claim(f.run.id, "first"),
      broker = new ToolBroker(f.runs, fence),
      m = f.scope.materials[0]!,
      ticket = await broker.prepare("queued", "read_source", {
        artifactId: m.artifactId,
        revisionId: m.revisionId,
        fragmentId: "fragment-1",
        offset: 0,
        limit: 100,
      });
    const next = f.runs.direction(
      f.run.id,
      1,
      "Narrow the claim",
      f.scope,
      "synthetic-user",
      "direction-1",
    );
    expect(next.grantRevision).toBe(2);
    expect(f.runs.details(f.run.id).grant?.derivedFromGrantRevision).toBe(1);
    await expect(broker.execute(ticket.id)).rejects.toThrow("direction_stale");
    expect(f.runs.budget(f.run.id).tools).toBe(0);
    const expired = new KernelRuns(
      f.k.database,
      f.k.projectId,
      () => Date.parse(f.scope.validUntil) + 1,
    );
    expect(() => expired.claim(f.run.id, "expired")).toThrow("grant_expired");
  } finally {
    await f.close();
  }
});
it("W10 trusted new pages continue; repeated errors and ABAB actions produce bounded stop signals", () => {
  const pages = new ProgressGuard();
  for (let i = 0; i < 20; i++)
    expect(
      pages.observe("read", "same text", null, `source-page-${i}`).action,
    ).toBe("continue");
  const errors = new ProgressGuard();
  expect(
    Array.from({ length: 5 }, () =>
      errors.observe("read", "failed", "read_error", null),
    ).at(-1)?.action,
  ).toBe("pause");
  const cycle = new ProgressGuard();
  expect(
    ["A", "B", "A", "B", "A", "B"]
      .map((a) => cycle.observe(a, a, null, null))
      .at(-1)?.action,
  ).toBe("pause");
});
it("W10 close and reopen preserves paused state and never starts a model request", async () => {
  const f = await agentFixture();
  try {
    f.runs.claim(f.run.id, "old-owner");
    f.k.close();
    const k = await openResearchDeliberationKernel(f.root, {
      ...f.options,
      exclusiveLease: true,
    });
    try {
      const runs = await k.agentRuns(f.cap);
      runs.recover(true);
      expect(runs.read(f.run.id).status).toBe("paused");
      expect(runs.budget(f.run.id).requests).toBe(0);
      expect(
        runs.repository.record(f.run.id, "task", "task")?.payload.state,
      ).toBe("awaiting_user");
    } finally {
      k.close();
    }
  } finally {
    await f.close();
  }
});
