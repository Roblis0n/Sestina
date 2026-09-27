import { describe, expect, it, vi } from "vitest";
import { WORKFLOW_TOOL_LIMITS, type AgentScope } from "@sestina/core";
import { AgentRunService, ToolBroker } from "@sestina/application";
import type { ScreeningRules, WorkflowRow } from "@sestina/research";
import { agentFixture } from "./agent-fixture.js";

type Fixture = Awaited<ReturnType<typeof agentFixture>>;
const rules: ScreeningRules = {
  revision: 1,
  object: "adult participants",
  time: "any date",
  region: "any region",
  materialTypes: "original research",
  include: "body reports an adult participant study",
  exclude: "body reports only a commentary without original observations",
  confirmed: true,
};

async function adopt(f: Fixture, payload: unknown) {
  const review = f.k.createReview("Keep synthetic screening source", f.cap);
  const ready = await f.k.skipAssessment(review.id, review.version, f.cap);
  const prepared = f.k.prepareEffect(ready.id, ready.version, payload, f.cap);
  const draft = prepared.effectDraft!;
  f.k.commitEffect(
    prepared.id,
    prepared.version,
    draft.previewHash,
    draft.authorityCommandId!,
    f.cap,
  );
}

function materialScope(f: Fixture, artifactId: string, revisionId: string) {
  const source = f.k.readMaterialSource({ artifactId, revisionId }, f.cap);
  return {
    artifactId,
    revisionId,
    fragmentIds: source.fragments.map((fragment) => fragment.id),
    contentHash: source.material.parsed.digest,
    permissionVersion: source.material.privacyVersion,
    outbound: false,
  };
}

async function register(f: Fixture, id: string, name: string, text: string) {
  const candidate = await f.k.intakeMaterial(
    { requestId: id, name, mode: "text", text },
    f.cap,
  );
  await adopt(f, {
    kind: "register_material",
    candidateId: candidate.id,
    reason: "Synthetic original retained",
  });
  const artifact = f.k
    .materials(f.cap)
    .artifacts.find((a) =>
      a.revisions.some((r) => r.managedMaterial?.candidateId === candidate.id),
    )!;
  return materialScope(f, artifact.id, artifact.activeRevisionId!);
}

function createScreening(
  f: Fixture,
  id: string,
  materials = f.scope.materials,
  nextRules = rules,
  previousRunId: string | null = null,
) {
  const run = f.runs.create({
    requestId: id,
    projectSessionId: "screening-session",
    goal: "Apply the confirmed screening rules to the authorized source bodies",
    scope: {
      ...f.scope,
      materials,
      toolLimits: WORKFLOW_TOOL_LIMITS,
      workflow: {
        schemaVersion: "1.0.0",
        kind: "screening",
        revision: 1,
        config: { rules: nextRules, previousRunId },
      },
    },
  });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  return run;
}

async function readAll(
  broker: ToolBroker,
  material: AgentScope["materials"][number],
) {
  for (const fragmentId of material.fragmentIds) {
    let offset: number | null = 0;
    do {
      const page = await broker.call(
        `read-${material.artifactId}-${fragmentId}-${offset}`,
        "read_source",
        {
          artifactId: material.artifactId,
          revisionId: material.revisionId,
          fragmentId,
          offset,
          limit: 6000,
        },
      );
      offset = (JSON.parse(page.text) as { nextOffset: number | null })
        .nextOffset;
    } while (offset !== null);
  }
}

function row(
  f: Fixture,
  material: AgentScope["materials"][number],
  status = "include_candidate",
): WorkflowRow {
  const fragmentId = material.fragmentIds.at(-1)!;
  const source = f.k.readMaterialSource(
    {
      artifactId: material.artifactId,
      revisionId: material.revisionId,
      fragmentId,
    },
    f.cap,
  );
  return {
    id: material.artifactId,
    status,
    reason:
      "The located body evidence meets the confirmed screening criterion.",
    citations: [
      {
        sourceKey: `${material.artifactId}:${material.revisionId}:${fragmentId}`,
        start: 0,
        end: source.text.length,
        quote: source.text,
      },
    ],
    unverified: [],
    inference: "not_applicable",
  };
}

async function save(
  broker: ToolBroker,
  rows: WorkflowRow[],
  id = "save-screening",
  rulesRevision = 1,
) {
  const saved = await broker.call(id, "save_candidate", {
    name: "筛选候选.json",
    text: JSON.stringify({
      schemaVersion: "1.0.0",
      kind: "screening",
      workflowRevision: 1,
      rulesRevision,
      rows,
    }),
    rootHandle: broker.scope().candidateRootHandle,
    sources: [...broker.sourceRefs.keys()],
  });
  return (JSON.parse(saved.text) as { candidateId: string }).candidateId;
}

describe("W19 screening through production Kernel and ToolBroker", () => {
  it("reuses identical rules and source versions without another read task or provider call, retaining the original human reason", async () => {
    const f = await agentFixture();
    let service: AgentRunService | undefined;
    try {
      const original = createScreening(f, "screen-original");
      const broker = new ToolBroker(
        f.runs,
        f.runs.claim(original.id, "coordinator"),
      );
      await readAll(broker, f.scope.materials[0]!);
      const candidateId = await save(broker, [row(f, f.scope.materials[0]!)]);
      f.runs.workflowDecide(
        {
          runId: original.id,
          candidateId,
          rowIds: [f.scope.materials[0]!.artifactId],
          decision: "include",
          reason: "I independently checked the adult cohort in the body.",
          requestId: "human-original",
          expectedRevision: 0,
        },
        "synthetic-user",
      );
      f.runs.finish(broker.fence);
      const send = vi.fn(async () => {
        throw new Error("Fully reused screening must not query a provider");
      });
      service = new AgentRunService(f.runs, {
        identity: async () => f.scope.provider,
        send,
      });
      for (const revision of [1, 2]) {
        const next = createScreening(
          f,
          `screen-reuse-${revision}`,
          f.scope.materials,
          { ...rules, revision },
          original.id,
        );
        service.start(next.id);
        await service.wait(next.id);
        const page = f.runs.workflowRead(next.id);
        expect(page.counts).toMatchObject({
          total: 1,
          processed: 1,
          unprocessed: 0,
          unread: 0,
        });
        expect(page.results).toHaveLength(1);
        expect(page.results[0]!.rows[0]).toMatchObject({
          id: f.scope.materials[0]!.artifactId,
          status: "include_candidate",
          reusedFrom: { runId: original.id, candidateId },
          humanStatus: "not_confirmed",
        });
        const saved = JSON.parse(
          f.runs.candidateText(next.id, page.results[0]!.candidateId),
        );
        expect(saved.result.rulesRevision).toBe(revision);
        expect(
          f.runs.repository
            .records(next.id, "attempt")
            .filter(
              (attempt) =>
                (attempt.payload.input as { name?: string })?.name ===
                "read_source",
            ),
        ).toHaveLength(0);
        expect(page.decisions).toHaveLength(0);
      }
      expect(send).not.toHaveBeenCalled();
      expect(f.runs.workflowRead(original.id).decisions).toMatchObject([
        {
          decision: "include",
          reason: "I independently checked the adult cohort in the body.",
        },
      ]);
    } finally {
      service?.close();
      await f.close();
    }
  });

  it("rejects stale reuse after semantic rules or material revisions change while preserving old results and human reasons", async () => {
    const f = await agentFixture();
    try {
      const material = f.scope.materials[0]!;
      const original = createScreening(f, "screen-old");
      const broker = new ToolBroker(
        f.runs,
        f.runs.claim(original.id, "coordinator"),
      );
      await readAll(broker, material);
      const candidateId = await save(broker, [row(f, material)]);
      f.runs.workflowDecide(
        {
          runId: original.id,
          candidateId,
          rowIds: [material.artifactId],
          decision: "include",
          reason: "Original reason remains linked to the old rule and source.",
          requestId: "old-reason",
          expectedRevision: 0,
        },
        "synthetic-user",
      );
      const originalBytes = f.runs.candidateText(original.id, candidateId);
      for (const field of [
        "object",
        "time",
        "region",
        "materialTypes",
        "include",
        "exclude",
      ] as const) {
        const next = createScreening(
          f,
          `changed-${field}`,
          f.scope.materials,
          { ...rules, revision: 2, [field]: `Changed ${field} criterion` },
          original.id,
        );
        expect(f.runs.screeningReuse(next.id)).toMatchObject({
          rows: [],
          sources: [],
          changed: [field],
        });
        expect(f.runs.workflowRead(next.id).counts).toMatchObject({
          processed: 0,
          unprocessed: 1,
        });
      }
      const eligible = createScreening(
        f,
        "eligible",
        f.scope.materials,
        rules,
        original.id,
      );
      const priorRow = f.runs.screeningReuse(eligible.id).rows[0]!;
      const changed = createScreening(
        f,
        "changed-forgery",
        f.scope.materials,
        { ...rules, revision: 2, include: "Only randomized adult trials" },
        original.id,
      );
      const changedBroker = new ToolBroker(
        f.runs,
        f.runs.claim(changed.id, "coordinator"),
      );
      changedBroker.restoreSources(f.runs.screeningReuse(eligible.id).sources);
      await expect(
        save(changedBroker, [priorRow], "stale-row", 2),
      ).rejects.toThrow("invalid_reuse");
      const updated = await f.k.intakeMaterial(
        {
          requestId: "updated-source",
          name: "Source-A.md",
          mode: "text",
          text: `${f.source.text} A revised sample definition was supplied.`,
        },
        f.cap,
      );
      await adopt(f, {
        kind: "append_revision",
        candidateId: updated.id,
        artifactId: material.artifactId,
        expectedCurrentRevision: material.revisionId,
        reason: "Preserve original and register a revised source",
      });
      const artifact = f.k
        .materials(f.cap)
        .artifacts.find((a) => a.id === material.artifactId)!;
      const revised = materialScope(f, artifact.id, artifact.activeRevisionId!);
      const nextVersion = createScreening(
        f,
        "source-v2",
        [revised],
        rules,
        original.id,
      );
      expect(f.runs.screeningReuse(nextVersion.id).rows).toEqual([]);
      expect(f.runs.candidateText(original.id, candidateId)).toBe(
        originalBytes,
      );
      expect(f.runs.workflowRead(original.id).decisions[0]).toMatchObject({
        reason: "Original reason remains linked to the old rule and source.",
      });
      expect(
        f.k.readMaterialSource(
          { artifactId: material.artifactId, revisionId: material.revisionId },
          f.cap,
        ).text,
      ).toBe(f.source.text);
    } finally {
      await f.close();
    }
  });

  it("requires body reads and keeps inclusion, exclusion, unreadable and needs-human outcomes distinct", async () => {
    const f = await agentFixture();
    try {
      const included = await register(
        f,
        "body-source",
        "An ordinary account.md",
        "A neutral heading\nWe observed adult participants in an original study.",
      );
      const excluded = await register(
        f,
        "excluded-source",
        "Commentary.md",
        "This is solely a commentary; it contains no original observations.",
      );
      const unreadable = await register(
        f,
        "unreadable-source",
        "Unparsed.txt",
        "   \n",
      );
      const uncertain = await register(
        f,
        "uncertain-source",
        "Ambiguous.md",
        "The document omits participant eligibility.",
      );
      const run = createScreening(f, "body-screen", [
        included,
        excluded,
        unreadable,
        uncertain,
      ]);
      const broker = new ToolBroker(
        f.runs,
        f.runs.claim(run.id, "coordinator"),
      );
      const includedRow = row(f, included);
      // Reading only the located body quote does not establish whole-material coverage.
      await broker.call("read-body-only", "read_source", {
        artifactId: included.artifactId,
        revisionId: included.revisionId,
        fragmentId: included.fragmentIds.at(-1)!,
        offset: 0,
        limit: 6000,
      });
      await expect(
        save(broker, [includedRow], "incomplete-read"),
      ).rejects.toThrow("source_not_fully_read");
      await readAll(broker, included);
      await readAll(broker, excluded);
      await readAll(broker, uncertain);
      await expect(
        save(
          broker,
          [
            {
              ...includedRow,
              status: "unreadable",
              citations: [],
              unverified: [
                "A claim of unreadability contradicted by the parse state",
              ],
            },
          ],
          "false-unreadable",
        ),
      ).rejects.toThrow("parse_state_mismatch");
      const candidateId = await save(broker, [
        includedRow,
        {
          ...row(f, excluded, "exclude_candidate"),
          reason:
            "The body says it is commentary without original observations.",
        },
        {
          id: unreadable.artifactId,
          status: "unreadable",
          reason: "No readable text was obtained; eligibility is unknown.",
          citations: [],
          unverified: ["Full text and eligibility have not been assessed"],
          inference: "not_applicable",
        },
        {
          ...row(f, uncertain, "needs_human"),
          reason: "Eligibility is not stated clearly enough to decide.",
          unverified: ["Participant eligibility requires human review"],
        },
      ]);
      const page = f.runs.workflowRead(run.id);
      expect(page.counts).toMatchObject({
        total: 4,
        processed: 4,
        unprocessed: 0,
        unread: 1,
        needsHuman: 1,
        byStatus: {
          include_candidate: 1,
          exclude_candidate: 1,
          unreadable: 1,
          needs_human: 1,
        },
      });
      const result = JSON.parse(f.runs.candidateText(run.id, candidateId));
      expect(
        result.result.rows.find(
          (r: WorkflowRow) => r.id === unreadable.artifactId,
        ),
      ).toMatchObject({ status: "unreadable", parseState: "unparsed" });
      expect(includedRow.citations[0]!.quote).toContain("adult participants");
      expect(
        f.k.readMaterialSource(
          { artifactId: included.artifactId, revisionId: included.revisionId },
          f.cap,
        ).material.name,
      ).not.toMatch(/adult|participant/i);
      expect(page.decisions).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it("reports byte, normalized-content and title relations without replacing or merging any original", async () => {
    const f = await agentFixture();
    try {
      const originals = [
        ["byte-a", "Byte A.md", "An identical original."],
        ["byte-b", "Byte B.md", "An identical original."],
        ["normalized-a", "Normalization A.md", "A  normalized\nbody."],
        ["normalized-b", "Normalization B.md", "A normalized body."],
        ["title-a", "Shared account.md", "The first source describes adults."],
        [
          "title-b",
          "Shared account.txt",
          "The second source describes adolescents.",
        ],
      ] as const;
      const materials: AgentScope["materials"] = [];
      for (const [id, name, text] of originals)
        materials.push(await register(f, id, name, text));
      const run = createScreening(f, "relations", materials);
      const page = f.runs.workflowRead(run.id);
      expect(page.duplicateRelations).toEqual([
        {
          left: materials[0]!.artifactId,
          right: materials[1]!.artifactId,
          kind: "byte_identical",
          disposition: "all_originals_retained_pending_user",
        },
        {
          left: materials[2]!.artifactId,
          right: materials[3]!.artifactId,
          kind: "normalized_content_identical",
          disposition: "all_originals_retained_pending_user",
        },
        {
          left: materials[4]!.artifactId,
          right: materials[5]!.artifactId,
          kind: "title_similarity_candidate",
          disposition: "all_originals_retained_pending_user",
        },
      ]);
      expect(page.counts).toMatchObject({
        total: 6,
        processed: 0,
        unprocessed: 6,
        duplicates: 3,
      });
      expect(page.results).toEqual([]);
      expect(page.decisions).toEqual([]);
      for (let i = 0; i < materials.length; i++) {
        const material = materials[i]!;
        expect(
          f.k
            .exportMaterial(
              {
                artifactId: material.artifactId,
                revisionId: material.revisionId,
                part: "original",
              },
              f.cap,
            )
            .bytes.toString("utf8"),
        ).toBe(originals[i]![2]);
      }
      expect(f.k.materials(f.cap).artifacts).toHaveLength(7);
    } finally {
      await f.close();
    }
  });

  it("retries a partially failed batch and withdrawal without duplicating earlier judgments or altering originals", async () => {
    const f = await agentFixture();
    try {
      const second = await register(
        f,
        "batch-second",
        "Second.md",
        "An original adult participant study.",
      );
      const materials = [f.scope.materials[0]!, second];
      const run = createScreening(f, "batch-run", materials);
      const broker = new ToolBroker(
        f.runs,
        f.runs.claim(run.id, "coordinator"),
      );
      for (const material of materials) await readAll(broker, material);
      const candidateId = await save(
        broker,
        materials.map((material) => row(f, material)),
      );
      const candidateBytes = f.runs.candidateText(run.id, candidateId);
      const decision = {
        runId: run.id,
        candidateId,
        rowIds: materials.map((m) => m.artifactId),
        decision: "include",
        reason: "I checked the two source bodies.",
        requestId: "batch-include",
        expectedRevision: 0,
      };
      const add = f.runs.repository.add.bind(f.runs.repository);
      let writes = 0;
      const fault = vi
        .spyOn(f.runs.repository, "add")
        .mockImplementation((record) => {
          if (
            record.kind === "message" &&
            record.actorKind === "user" &&
            String(record.payload.messageId).startsWith("workflow-decision:") &&
            ++writes === 2
          )
            throw Object.assign(
              new Error("Synthetic transient storage failure"),
              { code: "storage_failed" },
            );
          return add(record);
        });
      try {
        expect(f.runs.workflowDecide(decision, "synthetic-user")).toMatchObject(
          [
            { id: materials[0]!.artifactId, status: "saved", reused: false },
            {
              id: materials[1]!.artifactId,
              status: "failed",
              code: "storage_failed",
            },
          ],
        );
      } finally {
        fault.mockRestore();
      }
      expect(f.runs.workflowRead(run.id).decisions).toHaveLength(1);
      const retry = f.runs.workflowDecide(decision, "synthetic-user");
      expect(retry).toMatchObject([
        { status: "saved", reused: true },
        { status: "saved", reused: false },
      ]);
      expect(f.runs.workflowDecide(decision, "synthetic-user")).toMatchObject([
        { reused: true },
        { reused: true },
      ]);
      expect(f.runs.workflowRead(run.id).decisions).toHaveLength(2);
      expect(() =>
        f.runs.workflowDecide(
          { ...decision, reason: "A different action under the same request" },
          "synthetic-user",
        ),
      ).toThrow("idempotency_conflict");
      const withdraw = {
        ...decision,
        rowIds: [second.artifactId],
        decision: "withdraw",
        requestId: "withdraw-second",
        expectedRevision: 2,
        reason: "Reconsider this item without erasing its earlier judgment.",
      };
      expect(
        f.runs.workflowDecide(withdraw, "synthetic-user")[0],
      ).toMatchObject({ status: "saved", reused: false });
      expect(
        f.runs.workflowDecide(withdraw, "synthetic-user")[0],
      ).toMatchObject({ status: "saved", reused: true });
      expect(f.runs.workflowRead(run.id).decisions).toMatchObject([
        { decision: "include", version: 1 },
        { decision: "include", version: 2 },
        { decision: "withdraw", version: 3, rowId: second.artifactId },
      ]);
      expect(f.runs.candidateText(run.id, candidateId)).toBe(candidateBytes);
      expect(
        f.k.readMaterialSource(
          { artifactId: second.artifactId, revisionId: second.revisionId },
          f.cap,
        ).text,
      ).toBe("An original adult participant study.");
      expect(f.k.materials(f.cap).artifacts).toHaveLength(2);
    } finally {
      await f.close();
    }
  });
});
