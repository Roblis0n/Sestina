import { assert, expect, it } from "vitest";
import {
  WORKFLOW_TOOL_LIMITS,
  openResearchDeliberationKernel,
  createProjectStateBackup,
  previewProjectStateRestore,
  restoreProjectState,
} from "@sestina/core";
import { ToolBroker } from "@sestina/application";
import { agentFixture } from "./agent-fixture.js";

const original =
  "\ufeff# 合成稿😀\r\n甲结论。乙结论。丙结论。\r\n保留原引文 [1]。\r\n";
async function fixture(overlap = false) {
  const f = await agentFixture(true, original, "合成稿.md");
  const m = f.scope.materials[0];
  assert(m);
  const source = f.k.readMaterialSource(
    {
      artifactId: m.artifactId,
      revisionId: m.revisionId,
      fragmentId: "fragment-2",
    },
    f.cap,
  );
  const key = `${m.artifactId}:${m.revisionId}:fragment-2`;
  const mappings = ["甲结论。", "乙结论。", "丙结论。"].map((claim, i) => ({
    id: `claim-${i}`,
    sourceKey: key,
    start: overlap ? 0 : i * 4,
    end: overlap ? 4 : i * 4 + 4,
    claim: overlap ? "甲结论。" : claim,
    sourceKeys: [key],
    mappingStatus: "confirmed",
  }));
  const run = f.runs.create({
    requestId: "claims",
    projectSessionId: "session",
    goal: "核对三条合成论断",
    scope: {
      ...f.scope,
      toolLimits: WORKFLOW_TOOL_LIMITS,
      workflow: {
        schemaVersion: "1.0.0",
        kind: "claim_check",
        revision: 1,
        config: { document: key, mappings },
      },
    },
  });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  const broker = new ToolBroker(f.runs, f.runs.claim(run.id, "coordinator"));
  await broker.call("read", "read_source", {
    artifactId: m.artifactId,
    revisionId: m.revisionId,
    fragmentId: "fragment-2",
    offset: 0,
    limit: 6000,
  });
  const output = await broker.call("save", "save_candidate", {
    name: "核查.json",
    rootHandle: f.scope.candidateRootHandle,
    sources: [key],
    text: JSON.stringify({
      schemaVersion: "1.0.0",
      kind: "claim_check",
      workflowRevision: 1,
      rulesRevision: null,
      rows: mappings.map((mapping) => ({
        id: mapping.id,
        status: "insufficient_evidence",
        reason: "需要限定表述",
        citations: [
          { sourceKey: key, start: 0, end: 4, quote: source.text.slice(0, 4) },
        ],
        unverified: ["不能证明因果"],
        inference: "association",
        textRevision: `${mapping.claim}（建议）`,
      })),
    }),
  });
  return {
    ...f,
    claimRun: run,
    candidateId: (JSON.parse(output.text) as { candidateId: string })
      .candidateId,
    m,
  };
}

it("persists exact user-edited partial revision, adopts through Review once, reopens and exports original UTF-8 bytes", async () => {
  const f = await fixture();
  try {
    const input = { runId: f.claimRun.id, candidateId: f.candidateId };
    const loaded = f.k.claimRevision(input, f.cap);
    expect(loaded.edits).toHaveLength(3);
    const draft = await f.k.saveClaimRevision(
      {
        ...input,
        requestId: "edit-1",
        expectedDraftId: null,
        edits: loaded.edits.map((e, i) => ({
          rowId: e.rowId,
          selected: i === 1,
          replacement: i === 1 ? "乙仅为相关😀。" : e.proposed,
        })),
      },
      f.cap,
    );
    expect(draft.before).toBe(original);
    expect(draft.after).toBe(original.replace("乙结论。", "乙仅为相关😀。"));
    const request = {
      ...input,
      draftId: draft.draftId,
      previewHash: draft.previewHash,
      reason: "只采纳乙的限定措辞",
    };
    const review = await f.k.prepareClaimRevision(request, f.cap);
    const d = review.effectDraft;
    assert(d?.authorityCommandId);
    expect(d.payload).toMatchObject({
      kind: "append_revision",
      artifactId: f.m.artifactId,
      expectedCurrentRevision: f.m.revisionId,
    });
    const receipt = f.k.commitEffect(
      review.id,
      review.version,
      d.previewHash,
      d.authorityCommandId,
      f.cap,
    );
    expect((await f.k.prepareClaimRevision(request, f.cap)).id).toBe(review.id);
    expect(
      f.k.commitEffect(
        review.id,
        review.version,
        d.previewHash,
        d.authorityCommandId,
        f.cap,
      ),
    ).toEqual(receipt);
    const a = f.k.materials(f.cap).artifacts[0];
    assert(a);
    expect(a.revisions).toHaveLength(2);
    expect(
      f.k
        .exportMaterial(
          {
            artifactId: a.id,
            revisionId: a.activeRevisionId,
            part: "original",
          },
          f.cap,
        )
        .bytes.toString("utf8"),
    ).toBe(draft.after);
    expect(
      f.k
        .exportMaterial(
          { artifactId: a.id, revisionId: f.m.revisionId, part: "original" },
          f.cap,
        )
        .bytes.toString("utf8"),
    ).toBe(original);
    expect(f.runs.workflowRead(f.claimRun.id).counts.byStatus).toEqual({
      insufficient_evidence: 3,
    });
    f.k.close();
    const backup = await createProjectStateBackup({
      projectRoot: f.root,
      kernelRecovery: true,
    });
    assert(backup.ok);
    const restore = {
      projectRoot: f.root,
      backupId: backup.value.backupId,
      kernelRecovery: true,
    };
    const recovery = await previewProjectStateRestore(restore);
    assert(recovery.ok);
    expect(
      await restoreProjectState({
        ...restore,
        confirmed: true,
        expectedStateHash: recovery.value.currentStateHash,
        expectedManifestHash: recovery.value.manifestHash,
      }),
    ).toMatchObject({ ok: true });
    const reopened = await openResearchDeliberationKernel(f.root, f.options);
    try {
      expect(reopened.claimRevision(input, f.cap).draftId).toBe(draft.draftId);
      expect(reopened.readReview(review.id, f.cap).review.status).toBe(
        "committed",
      );
      expect(
        reopened
          .exportMaterial(
            {
              artifactId: a.id,
              revisionId: a.activeRevisionId,
              part: "original",
            },
            f.cap,
          )
          .bytes.toString("utf8"),
      ).toBe(draft.after);
      const forget = reopened.previewForgetMaterial(a.id, f.cap);
      reopened.forgetMaterial(
        "forget-revision",
        forget.projectRevision,
        {
          artifactId: a.id,
          expectedVersion: forget.artifact.version,
          reason: "Forget synthetic manuscript and derivatives",
        },
        f.cap,
      );
      expect(() => reopened.claimRevision(input, f.cap)).toThrow();
      expect(() =>
        reopened.readMaterialSource({ candidateId: draft.draftId }, f.cap),
      ).toThrow();
      expect(() =>
        reopened.exportMaterial(
          {
            artifactId: a.id,
            revisionId: a.activeRevisionId,
            part: "original",
          },
          f.cap,
        ),
      ).toThrow();
    } finally {
      reopened.close();
    }
  } finally {
    await f.close();
  }
});

it("rejects overlapping selections and stale baselines without losing saved user input", async () => {
  const f = await fixture(true);
  try {
    const input = { runId: f.claimRun.id, candidateId: f.candidateId },
      loaded = f.k.claimRevision(input, f.cap);
    await expect(
      f.k.saveClaimRevision(
        {
          ...input,
          requestId: "overlap",
          expectedDraftId: null,
          edits: loaded.edits.map((e) => ({
            rowId: e.rowId,
            selected: true,
            replacement: e.proposed,
          })),
        },
        f.cap,
      ),
    ).rejects.toThrow("revision_overlap");
    const draft = await f.k.saveClaimRevision(
      {
        ...input,
        requestId: "one",
        expectedDraftId: null,
        edits: loaded.edits.map((e, i) => ({
          rowId: e.rowId,
          selected: i === 0,
          replacement: "用户保留的输入",
        })),
      },
      f.cap,
    );
    const next = await f.k.intakeMaterial(
      {
        requestId: "new-document",
        name: "合成稿.md",
        mode: "text",
        text: "外部更新的新稿",
      },
      f.cap,
    );
    const review = f.k.createReview("用户更新稿件", f.cap),
      ready = await f.k.skipAssessment(review.id, review.version, f.cap),
      prepared = f.k.prepareEffect(
        ready.id,
        ready.version,
        {
          kind: "append_revision",
          candidateId: next.id,
          artifactId: f.m.artifactId,
          expectedCurrentRevision: f.m.revisionId,
          reason: "新稿",
        },
        f.cap,
      ),
      d = prepared.effectDraft;
    assert(d?.authorityCommandId);
    f.k.commitEffect(
      prepared.id,
      prepared.version,
      d.previewHash,
      d.authorityCommandId,
      f.cap,
    );
    await expect(
      f.k.prepareClaimRevision(
        {
          ...input,
          draftId: draft.draftId,
          previewHash: draft.previewHash,
          reason: "旧草稿",
        },
        f.cap,
      ),
    ).rejects.toThrow("revision_baseline_changed");
    expect(f.k.claimRevision(input, f.cap)).toMatchObject({
      draftId: draft.draftId,
      conflict: true,
    });
    expect(f.k.claimRevision(input, f.cap).edits[0]?.replacement).toBe(
      "用户保留的输入",
    );
  } finally {
    await f.close();
  }
});
