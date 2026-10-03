import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { KernelApplicationApi } from "@sestina/application";
import {
  AGENT_DEFAULT_BUDGET,
  KernelRuns,
  kernelHash,
  openResearchDeliberationKernel,
  type AgentRun,
  type KernelReview,
  type ResearchDeliberationKernel,
} from "@sestina/core";

const method = {
  schemaVersion: "1.0.0",
  id: "descriptive-statistics",
  version: "1.0.0",
  variables: { subject: "subject", group: "group", value: "value" },
  missing: "exclude_value_keep_record",
  duplicates: "subject_group_value_keep_first",
  seed: 0,
} as const;

type Materials = ReturnType<ResearchDeliberationKernel["materials"]>;
type Source = ReturnType<ResearchDeliberationKernel["readMaterialSource"]>;
type RunDetails = {
  run: AgentRun;
  records: { id: string; kind: string; payload: Record<string, unknown> }[];
};
type Workflow = {
  results: { candidateId: string; rows: { id: string }[] }[];
  decisions: unknown[];
};

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "sestina-workflow-review-"));
  const api = new KernelApplicationApi({});
  const execute = <T = unknown>(
    action: string,
    body: Record<string, unknown> = {},
  ) =>
    api.execute({
      projectId: api.status().projectId,
      sessionGeneration: api.status().sessionGeneration,
      action,
      ...body,
    }) as Promise<T>;
  await api.create({
    projectPath: root,
    title: "Synthetic workflow Review identity",
    confirmed: true,
  });
  return {
    root,
    api,
    execute,
    review: (runId: string, candidateId: string, part = "result") =>
      execute<KernelReview>("workflow_review", {
        input: { runId, candidateId, rowIds: ["analysis-result"], part },
      }),
    close: async () => {
      await api.quiesce();
      api.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function completedAnalysis(f: Fixture, id: string, value: number) {
  // Material registration takes the real user-authorized Review/receipt path.
  const candidate = await f.execute<{ id: string }>("intake_material", {
    input: {
      requestId: `intake-${id}`,
      name: `${id}.csv`,
      mode: "text",
      text: `subject,group,value\ns1,A,${value}\ns2,A,${value + 2}\n`,
    },
  });
  const created = await f.execute<KernelReview>("create", {
    suggestion: "Register synthetic analysis input",
  });
  const ready = await f.execute<KernelReview>("skip_assessment", {
    reviewId: created.id,
    expectedVersion: created.version,
  });
  const prepared = await f.execute<KernelReview>("prepare_effect", {
    reviewId: ready.id,
    expectedVersion: ready.version,
    payload: {
      kind: "register_material",
      candidateId: candidate.id,
      reason: "Synthetic regression input",
    },
  });
  expect(prepared.effectDraft).not.toBeNull();
  await f.execute("commit", {
    reviewId: prepared.id,
    expectedVersion: prepared.version,
    previewHash: prepared.effectDraft!.previewHash,
    authorityCommandId: prepared.effectDraft!.authorityCommandId,
    confirmed: true,
  });
  const materials = await f.execute<Materials>("materials");
  const artifact = materials.artifacts.find((a) =>
    a.revisions.some((r) => r.managedMaterial?.candidateId === candidate.id),
  );
  expect(artifact).toBeDefined();
  const source = await f.execute<Source>("material_source", {
    input: { artifactId: artifact!.id, revisionId: artifact!.activeRevisionId },
  });
  const run = await f.execute<AgentRun>("agent_create", {
    input: {
      requestId: `run-${id}`,
      goal: "Compute synthetic descriptive statistics for user Review",
      materials: [
        {
          artifactId: artifact!.id,
          revisionId: artifact!.activeRevisionId,
          fragmentIds: source.fragments.map((fragment) => fragment.id),
          contentHash: source.material.parsed.digest,
          permissionVersion: source.material.privacyVersion,
          outbound: false,
        },
      ],
      budget: { ...AGENT_DEFAULT_BUDGET },
      validUntil: new Date(Date.now() + 3600000).toISOString(),
      workflow: {
        schemaVersion: "1.0.0",
        kind: "analysis",
        revision: 1,
        config: {
          sourceKey: `${artifact!.id}:${artifact!.activeRevisionId}:fragment-1`,
          format: "csv",
          method,
          backend: "trusted_statistics",
          dataDictionary: {
            subject: "Synthetic participant identifier",
            group: "Synthetic study group",
            value: "Synthetic observed value",
          },
        },
      },
    },
  });
  await f.execute("agent_approve", {
    input: { runId: run.id, expectedRevision: run.revision },
    confirmed: true,
  });
  await f.execute("agent_start", { input: { runId: run.id } });
  await vi.waitFor(
    async () => {
      const read = await f.execute<RunDetails>("agent_read", {
        input: { runId: run.id },
      });
      expect(read.run.status, read.run.lastError ?? "").toBe("completed");
    },
    { timeout: 10000, interval: 10 },
  );
  const workflow = await f.execute<Workflow>("workflow_read", {
    input: { runId: run.id },
  });
  expect(workflow.results).toHaveLength(1);
  expect(workflow.results[0]!.rows.map((row) => row.id)).toEqual([
    "analysis-result",
  ]);
  return { run, candidateId: workflow.results[0]!.candidateId };
}

describe("Workflow Review identity through the production application API", () => {
  it("isolates identical row selections across independent analysis runs and durably replays each draft", async () => {
    const f = await fixture();
    try {
      const first = await completedAnalysis(f, "first", 2);
      const second = await completedAnalysis(f, "second", 10);
      expect(first.run.id).not.toBe(second.run.id);
      expect(first.candidateId).toBe(second.candidateId);
      const materialsBefore = await f.execute<Materials>("materials");
      const briefBefore = await f.execute("brief");

      const firstReview = await f.review(first.run.id, first.candidateId);
      // Both runs use the same local Host and the deterministic analysis-result row ID.
      const secondReview = await f.review(second.run.id, second.candidateId);
      expect(secondReview.id).not.toBe(firstReview.id);
      expect(secondReview.intake!.envelope.source.hostId).toBe(
        firstReview.intake!.envelope.source.hostId,
      );
      expect(secondReview.intake!.envelope.source.invocationId).not.toBe(
        firstReview.intake!.envelope.source.invocationId,
      );
      expect(await f.review(first.run.id, first.candidateId)).toEqual(
        firstReview,
      );
      expect(await f.review(second.run.id, second.candidateId)).toEqual(
        secondReview,
      );

      const metadataReview = await f.review(
        first.run.id,
        first.candidateId,
        "metadata",
      );
      expect(metadataReview.id).not.toBe(firstReview.id);
      expect(
        await f.review(first.run.id, first.candidateId, "metadata"),
      ).toEqual(metadataReview);
      for (const review of [firstReview, secondReview, metadataReview]) {
        expect(review.status).toBe("draft");
        expect(review.effectDraft).toBeNull();
        expect(review.terminalOutcome).toBeNull();
        expect(review.intake?.authority).toBe("draft_only");
        expect(JSON.parse(review.suggestion).adoptionStatus).toBe(
          "pending_user_review",
        );
      }

      await f.api.quiesce();
      f.api.close();
      await f.api.open({ projectPath: f.root });
      expect(await f.review(first.run.id, first.candidateId)).toEqual(
        firstReview,
      );
      expect(await f.review(second.run.id, second.candidateId)).toEqual(
        secondReview,
      );
      expect(
        await f.review(first.run.id, first.candidateId, "metadata"),
      ).toEqual(metadataReview);
      expect(await f.execute("materials")).toEqual(materialsBefore);
      expect(await f.execute("brief")).toEqual(briefBefore);
      for (const item of [first, second]) {
        const workflow = await f.execute<Workflow>("workflow_read", {
          input: { runId: item.run.id },
        });
        expect(workflow.decisions).toEqual([]);
      }
    } finally {
      await f.close();
    }
  });

  it("reuses the current imported draft after candidate linking fails and the project reopens", async () => {
    const f = await fixture();
    try {
      const analysis = await completedAnalysis(f, "interrupted", 6);
      const link = vi
        .spyOn(KernelRuns.prototype, "linkWorkflowReview")
        .mockImplementationOnce(() => {
          throw new Error("synthetic_link_interruption");
        });
      let importedId: string;
      try {
        await expect(
          f.review(analysis.run.id, analysis.candidateId),
        ).rejects.toThrow("synthetic_link_interruption");
        expect(link).toHaveBeenCalledTimes(1);
        importedId = link.mock.calls[0]![3];
      } finally {
        link.mockRestore();
      }
      const imported = await f.execute<{ review: KernelReview }>("read", {
        reviewId: importedId!,
      });
      expect(imported.review.status).toBe("draft");
      expect(imported.review.terminalOutcome).toBeNull();
      f.api.close();
      await f.api.open({ projectPath: f.root });
      expect(await f.review(analysis.run.id, analysis.candidateId)).toEqual(
        imported.review,
      );
      expect(await f.review(analysis.run.id, analysis.candidateId)).toEqual(
        imported.review,
      );
    } finally {
      await f.close();
    }
  });

  it.each(["linked", "unlinked", "different-envelope"] as const)(
    "preserves legacy %s intake without adopting another envelope",
    async (legacyState) => {
      const f = await fixture();
      try {
        const analysis = await completedAnalysis(f, "legacy", 4);
        await f.api.quiesce();
        f.api.close();
        const capability = Object.freeze({});
        const kernel = await openResearchDeliberationKernel(f.root, {
          resolveUser: (value) =>
            value === capability
              ? { kind: "user", actorId: "synthetic-user" }
              : undefined,
        });
        let legacyReview: KernelReview;
        try {
          const runs = await kernel.agentRuns(capability);
          const rowIds = ["analysis-result"],
            part = "result";
          const selection = runs.workflowSelection(
            analysis.run.id,
            analysis.candidateId,
            rowIds,
            part,
          );
          const key = kernelHash({ rows: rowIds, part });
          const envelope = {
            schemaVersion: "1.0.0",
            projectId: kernel.projectId,
            suggestion: JSON.stringify({
              identity: selection.identity,
              part,
              selected: selection.selected,
              adoptionStatus: "pending_user_review",
              ...(legacyState === "different-envelope"
                ? { publicReason: "A different synthetic envelope" }
                : {}),
            }),
            source: {
              kind: "host",
              hostId: runs.candidateHostId(
                analysis.run.id,
                analysis.candidateId,
              ),
              invocationId: `workflow:${key}`,
            },
            createdAt: selection.c.createdAt,
          };
          // A genuine imported draft represents older persisted state. Omitting
          // the link models a crash between intake and candidate-link storage.
          legacyReview = kernel.importReviewEnvelope(
            { ...envelope, envelopeHash: kernelHash(envelope) },
            `agent:${analysis.run.id}`,
          );
          if (legacyState === "linked") {
            runs.linkWorkflowReview(
              analysis.run.id,
              analysis.candidateId,
              key,
              legacyReview.id,
            );
          }
        } finally {
          kernel.close();
        }
        await f.api.open({ projectPath: f.root });
        const review = await f.review(analysis.run.id, analysis.candidateId);
        if (legacyState === "different-envelope") {
          expect(review.id).not.toBe(legacyReview!.id);
          expect(review.intake!.envelope.envelopeHash).not.toBe(
            legacyReview!.intake!.envelope.envelopeHash,
          );
        } else {
          expect(review).toEqual(legacyReview!);
        }
        expect(review.status).toBe("draft");
        expect(review.effectDraft).toBeNull();
        expect(review.terminalOutcome).toBeNull();
        f.api.close();
        await f.api.open({ projectPath: f.root });
        expect(await f.review(analysis.run.id, analysis.candidateId)).toEqual(
          review,
        );
      } finally {
        await f.close();
      }
    },
  );
});
