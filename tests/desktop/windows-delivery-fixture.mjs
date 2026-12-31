import { agentFixture } from "../agent-cycle/agent-fixture.ts";
import { KernelManuscripts } from "@sestina/core";
import { writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
let revision;
const f = await agentFixture(false);
try {
  const m = new KernelManuscripts(f.k.database, f.k.projectId);
  const created = await m.create({
    requestId: "public-candidate-doc",
    title: "合成数据研究手稿",
    language: "zh-CN",
    selected: {
      briefVersionId: null,
      design: null,
      literature: null,
      results: null,
      reproductionReportId: null,
    },
  });
  const { manuscriptId, draftId } = created.manuscript;
  const preview = await f.k.manuscriptPrepareAdoption(
    {
      manuscriptId,
      draftId,
      previewHash: created.previewHash,
      requestId: "test-adopt-public-candidate",
      reason: "Synthetic Windows export verification",
      target: null,
    },
    f.cap,
  );
  const effect = preview.review.effectDraft;
  const receipt = f.k.commitEffect(
    preview.review.id,
    preview.review.version,
    effect.previewHash,
    effect.authorityCommandId,
    f.cap,
  );
  const confirmed = await f.k.manuscriptRecordAdoption(
    { manuscriptId, draftId, receiptId: receipt.id },
    f.cap,
  );
  if (!confirmed.adoption) throw Error("not adopted");
  revision = confirmed.adoption.revisionId;
} finally {
  f.k.close();
}

const project = f.root;
await writeFile(
  ".tmp/desktop-platform/delivery/fixture.json",
  JSON.stringify({ project, revision }),
  { flag: "wx" },
);
