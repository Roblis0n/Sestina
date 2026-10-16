import { expect, it } from "vitest";
import { KernelApplicationApi, ToolBroker } from "@sestina/application";
import {
  WORKFLOW_TOOL_LIMITS,
  openResearchDeliberationKernel,
  createProjectStateBackup,
  previewProjectStateRestore,
  restoreProjectState,
  type AgentScope,
} from "@sestina/core";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";

it("keeps matrix evidence, selected synthesis and edited claim mappings bound to real reads through Review and reopen", async () => {
  const f = await agentFixture(
    true,
    "正文观察：参与者报告改善。\n方法：访谈。\n不能推断因果。",
    "正文材料.md",
  );
  try {
    const extra = async (id: string, text: string) => {
      const c = await f.k.intakeMaterial(
        { requestId: id, name: `${id}.md`, mode: "text", text },
        f.cap,
      );
      let r = f.k.createReview("Register synthetic source", f.cap);
      r = await f.k.skipAssessment(r.id, r.version, f.cap);
      r = f.k.prepareEffect(
        r.id,
        r.version,
        {
          kind: "register_material",
          candidateId: c.id,
          reason: "Synthetic source",
        },
        f.cap,
      );
      const d = fixtureValue(r.effectDraft, "literature-fixture");
      f.k.commitEffect(
        r.id,
        r.version,
        d.previewHash,
        fixtureValue(d.authorityCommandId, "literature-fixture"),
        f.cap,
      );
      const a = fixtureValue(
        f.k
          .materials(f.cap)
          .artifacts.find((a) =>
            a.revisions.some((r) => r.managedMaterial?.candidateId === c.id),
          ),
        "literature-fixture",
      );
      const s = f.k.readMaterialSource(
        {
          artifactId: a.id,
          revisionId: fixtureValue(a.activeRevisionId, "literature-fixture"),
        },
        f.cap,
      );
      return {
        artifactId: a.id,
        revisionId: fixtureValue(a.activeRevisionId, "literature-fixture"),
        fragmentIds: s.fragments.map((x) => x.id),
        contentHash: s.material.parsed.digest,
        permissionVersion: s.material.privacyVersion,
        outbound: true,
      };
    };
    const abstract = await extra("仅摘要", "摘要：报告改善，未提供方法细节。"),
      contrary = await extra("分歧材料", "反例：在另一语境中未观察到改善。"),
      unread = await extra("未读材料", "本轮不得将这句话作为已读证据。");
    const materials = [...f.scope.materials, abstract, contrary, unread];
    const scope: AgentScope = {
      ...f.scope,
      materials,
      toolLimits: WORKFLOW_TOOL_LIMITS,
      workflow: {
        schemaVersion: "1.0.0",
        kind: "evidence_matrix",
        revision: 1,
        config: {
          question: "改善的适用条件是什么？",
          extractionGoal: "比较论点、语境、方法及反例",
          screeningRunId: null,
          confirmed: true,
          materials: materials.map((m, i) => ({
            artifactId: m.artifactId,
            revisionId: m.revisionId,
            providedScope:
              i === 1 ? "abstract" : i === 3 ? "unknown" : "full_text",
          })),
        },
      },
    };
    const run = f.runs.create({
      requestId: "matrix",
      projectSessionId: "session",
      goal: "比较改善条件",
      scope,
    });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const fence = f.runs.claim(run.id, "coordinator"),
      broker = new ToolBroker(f.runs, fence);
    const reads: { sourceKey: string; text: string }[] = [];
    for (const m of materials.slice(0, 3))
      reads.push(
        JSON.parse(
          (
            await broker.call(`read-${reads.length}`, "read_source", {
              artifactId: m.artifactId,
              revisionId: m.revisionId,
              fragmentId: m.fragmentIds[0],
              offset: 0,
              limit: 6000,
            })
          ).text,
        ) as { sourceKey: string; text: string },
      );
    const rows = reads.map((p, i) => ({
      id: `e${i}`,
      materialId: fixtureValue(materials[i], "literature-fixture").artifactId,
      concept: "改善",
      context: i === 1 ? "未知" : "特定语境",
      method: i === 1 ? "未知：仅摘要" : "访谈或理论论证",
      finding: i === 2 ? "存在分歧" : "报告改善",
      limitations: "不能推断因果",
      citations: [
        { sourceKey: p.sourceKey, start: 0, end: p.text.length, quote: p.text },
      ],
      unverified: ["研究解释尚未验证"],
    }));
    rows.push({
      ...fixtureValue(rows[0], "literature-fixture"),
      id: "e3",
      concept: "第二个概念",
    });
    const unobserved = f.k.readMaterialSource(
      {
        artifactId: unread.artifactId,
        revisionId: unread.revisionId,
        fragmentId: unread.fragmentIds[0],
      },
      f.cap,
    );
    expect(() =>
      f.runs.candidate(
        fence,
        "unread-quote",
        {
          name: "未读伪引用.json",
          text: JSON.stringify({
            schemaVersion: "1.0.0",
            kind: "evidence_matrix",
            workflowRevision: 1,
            rows: [
              {
                ...rows[0],
                materialId: unread.artifactId,
                citations: [
                  {
                    sourceKey: `${unread.artifactId}:${unread.revisionId}:${unread.fragmentIds[0]}`,
                    start: 0,
                    end: unobserved.text.length,
                    quote: unobserved.text,
                  },
                ],
              },
            ],
          }),
          rootHandle: scope.candidateRootHandle,
          opinion: null,
        },
        [unobserved.sourceRef],
      ),
    ).toThrow("source_not_read");
    const save = (rows: unknown[], id: string) =>
      broker.call(id, "save_candidate", {
        name: "证据矩阵.json",
        text: JSON.stringify({
          schemaVersion: "1.0.0",
          kind: "evidence_matrix",
          workflowRevision: 1,
          rows,
        }),
        rootHandle: scope.candidateRootHandle,
        sources: reads.map((r) => r.sourceKey),
      });
    await expect(
      save(
        [
          {
            ...rows[0],
            citations: [
              {
                ...fixtureValue(rows[0], "literature-fixture").citations[0],
                quote: "伪造",
              },
            ],
          },
        ],
        "fake",
      ),
    ).rejects.toThrow();
    const saved = JSON.parse((await save(rows, "matrix-result")).text) as {
        candidateId: string;
      },
      input = { runId: run.id, candidateId: saved.candidateId };
    const view = f.k.literatureRead(input, f.cap);
    expect(view.coverage).toMatchObject({
      materialCount: 4,
      evidenceCount: 4,
      unread: 1,
      partial: 1,
    });
    expect(view.coverage.materials[1]).toMatchObject({
      providedScope: "abstract",
      readState: "complete",
    });
    const draft = await f.k.saveLiterature(
      {
        ...input,
        expectedDraftId: null,
        requestId: "matrix-edit",
        edits: view.rows.map((r, i) => ({
          id: r.id,
          selected: true,
          fields: {
            ...r.fields,
            finding: i === 0 ? "用户修正的归纳" : r.fields.finding,
          },
          note: i === 0 ? "研究者自己的解释" : "",
        })),
      },
      f.cap,
    );
    expect(draft.rows[0]?.citations).toEqual(view.rows[0]?.citations);
    await expect(
      f.k.saveLiterature(
        {
          ...input,
          expectedDraftId: draft.draftId,
          requestId: "tamper-quote",
          edits: draft.rows.map((r) => ({
            id: r.id,
            selected: true,
            fields: r.fields,
            note: r.note,
            citations: [],
          })),
        },
        f.cap,
      ),
    ).rejects.toThrow();
    const adopt = async (
      request: Parameters<typeof f.k.prepareLiterature>[0],
    ) => {
      const r = await f.k.prepareLiterature(request, f.cap),
        d = fixtureValue(r.effectDraft, "literature-fixture");
      if (!r.terminalOutcome)
        f.k.commitEffect(
          r.id,
          r.version,
          d.previewHash,
          fixtureValue(d.authorityCommandId, "literature-fixture"),
          f.cap,
        );
      return r;
    };
    const request = {
      ...input,
      draftId: fixtureValue(draft.draftId, "literature-fixture"),
      previewHash: draft.previewHash,
      reason: "保存可审议矩阵",
      target: null,
    };
    const review = await adopt(request);
    expect((await f.k.prepareLiterature(request, f.cap)).id).toBe(review.id);
    const matrix = fixtureValue(
      f.k
        .materials(f.cap)
        .artifacts.find((a) =>
          a.revisions.some(
            (r) => r.managedMaterial?.literature?.kind === "evidence_matrix",
          ),
        ),
      "literature-fixture",
    );
    const prepared = f.k.literatureInput(
      {
        matrix: {
          artifactId: matrix.id,
          revisionId: fixtureValue(
            matrix.activeRevisionId,
            "literature-fixture",
          ),
        },
        entryIds: ["e0", "e2"],
        question: "改善条件",
        section: "共同点与分歧",
        outbound: true,
      },
      f.cap,
    );
    expect(prepared.workflow.config.entries).toHaveLength(2);
    expect(JSON.stringify(prepared.workflow)).not.toContain("第二个概念");
    expect(() =>
      f.runs.create({
        requestId: "forged-selection",
        projectSessionId: "session",
        goal: "invalid",
        scope: {
          ...scope,
          materials: prepared.materials,
          workflow: {
            ...prepared.workflow,
            config: { ...prepared.workflow.config, entries: [] },
          },
        },
      }),
    ).toThrow();
    expect(() =>
      f.runs.create({
        requestId: "unapproved-matrix",
        projectSessionId: "session",
        goal: "invalid",
        scope: {
          ...scope,
          materials: prepared.materials.map((m) => ({ ...m, outbound: false })),
          workflow: prepared.workflow,
        },
      }),
    ).toThrow();
    const writing = f.runs.create({
      requestId: "writing",
      projectSessionId: "session",
      goal: "比较共同点与分歧",
      scope: {
        ...scope,
        materials: prepared.materials,
        workflow: prepared.workflow,
      },
    });
    f.runs.approve(writing.id, writing.revision, "synthetic-user");
    const wf = f.runs.claim(writing.id, "coordinator"),
      wb = new ToolBroker(f.runs, wf);
    for (const m of prepared.materials)
      for (const fragmentId of m.fragmentIds)
        await wb.call(`read-${m.artifactId}-${fragmentId}`, "read_source", {
          artifactId: m.artifactId,
          revisionId: m.revisionId,
          fragmentId,
          offset: 0,
          limit: 6000,
        });
    const blocks = [
      {
        id: "b1",
        text: "不同材料给出了不同观察，不能推断普遍因果。",
        basis: "synthesis",
        entryIds: ["e0", "e2"],
        citations: [
          fixtureValue(rows[0], "literature-fixture").citations[0],
          fixtureValue(rows[2], "literature-fixture").citations[0],
        ],
        limitations: ["仅比较所选材料"],
      },
    ];
    const wc = JSON.parse(
      (
        await wb.call("write", "save_candidate", {
          name: "综述块.json",
          text: JSON.stringify({
            schemaVersion: "1.0.0",
            kind: "literature_draft",
            workflowRevision: 1,
            blocks,
          }),
          rootHandle: scope.candidateRootHandle,
          sources: [...wb.sourceRefs.keys()],
        })
      ).text,
    ) as { candidateId: string };
    const wi = { runId: writing.id, candidateId: wc.candidateId },
      initial = f.k.literatureRead(wi, f.cap);
    const edited = await f.k.saveLiterature(
      {
        ...wi,
        requestId: "writing-edit",
        expectedDraftId: null,
        edits: initial.rows.map((r) => ({
          id: r.id,
          selected: true,
          text: "所选材料的观察存在分歧，适用条件仍需研究。\n\n第二段保留证据缺口，不推断因果。",
        })),
      },
      f.cap,
    );
    expect(edited.mappings[0]?.mappingStatus).toBe("uncertain");
    expect(edited.markdown).toContain(
      fixtureValue(
        fixtureValue(rows[0], "literature-fixture").citations[0],
        "literature-fixture",
      ).quote,
    );
    await adopt({
      ...wi,
      draftId: fixtureValue(edited.draftId, "literature-fixture"),
      previewHash: edited.previewHash,
      reason: "采纳综述候选",
      target: null,
    });
    const manuscript = fixtureValue(
      f.k
        .materials(f.cap)
        .artifacts.find((a) =>
          a.revisions.some(
            (r) => r.managedMaterial?.literature?.kind === "literature_draft",
          ),
        ),
      "literature-fixture",
    );
    const claims = f.k.literatureClaims(
      {
        artifactId: manuscript.id,
        revisionId: fixtureValue(
          manuscript.activeRevisionId,
          "literature-fixture",
        ),
      },
      f.cap,
    );
    expect(claims.workflow.kind).toBe("claim_check");
    expect(claims.workflow.config.mappings).toMatchObject([
      {
        mappingStatus: "uncertain",
        claim: "所选材料的观察存在分歧，适用条件仍需研究。",
      },
      { mappingStatus: "uncertain", claim: "第二段保留证据缺口，不推断因果。" },
    ]);
    const output = f.k
      .exportMaterial(
        {
          artifactId: manuscript.id,
          revisionId: fixtureValue(
            manuscript.activeRevisionId,
            "literature-fixture",
          ),
          part: "original",
        },
        f.cap,
      )
      .bytes.toString("utf8");
    expect(output).toBe(edited.markdown);
    expect(
      f.k
        .exportMaterial(
          {
            artifactId: matrix.id,
            revisionId: fixtureValue(
              matrix.activeRevisionId,
              "literature-fixture",
            ),
            part: "literature_markdown",
          },
          f.cap,
        )
        .bytes.toString("utf8"),
    ).toContain("用户修正的归纳");
    f.k.close();
    const backup = await createProjectStateBackup({
      projectRoot: f.root,
      kernelRecovery: true,
    });
    if (!backup.ok) throw Error(JSON.stringify(backup.error));
    const restore = {
        projectRoot: f.root,
        backupId: backup.value.backupId,
        kernelRecovery: true,
      },
      restorePreview = await previewProjectStateRestore(restore);
    if (!restorePreview.ok) throw Error(JSON.stringify(restorePreview.error));
    expect(
      await restoreProjectState({
        ...restore,
        confirmed: true,
        expectedStateHash: restorePreview.value.currentStateHash,
        expectedManifestHash: restorePreview.value.manifestHash,
      }),
    ).toMatchObject({ ok: true });
    f.k.close();
    f.k = await openResearchDeliberationKernel(f.root, f.options);
    f.runs = await f.k.agentRuns(f.cap);
    expect(f.k.literatureRead(wi, f.cap).draftId).toBe(edited.draftId);
    expect(
      f.k.literatureClaims(
        {
          artifactId: manuscript.id,
          revisionId: fixtureValue(
            manuscript.activeRevisionId,
            "literature-fixture",
          ),
        },
        f.cap,
      ),
    ).toEqual(claims);
    const newDraft = await f.k.saveLiterature(
      {
        ...input,
        expectedDraftId: draft.draftId,
        requestId: "matrix-version-2",
        edits: draft.rows.map((r) => ({
          id: r.id,
          selected: true,
          fields: r.fields,
          note: "新的明确矩阵版本",
        })),
      },
      f.cap,
    );
    await adopt({
      ...input,
      draftId: fixtureValue(newDraft.draftId, "literature-fixture"),
      previewHash: newDraft.previewHash,
      reason: "追加矩阵修订",
      target: {
        artifactId: matrix.id,
        revisionId: fixtureValue(matrix.activeRevisionId, "literature-fixture"),
      },
    });
    expect(
      f.k.materials(f.cap).artifacts.find((a) => a.id === matrix.id)?.revisions,
    ).toHaveLength(2);
    expect(f.k.literatureRead(wi, f.cap).dependencyStates).toContainEqual(
      expect.objectContaining({ artifactId: matrix.id, state: "stale" }),
    );
    expect(() => {
      f.runs.verifyScope({
        ...scope,
        materials: claims.materials,
        workflow: claims.workflow,
      });
    }).toThrow("literature_dependency_stale");
    expect(() =>
      f.k.literatureClaims(
        {
          artifactId: manuscript.id,
          revisionId: fixtureValue(
            manuscript.activeRevisionId,
            "literature-fixture",
          ),
        },
        f.cap,
      ),
    ).toThrow("literature_dependency_stale");
    expect(
      f.k
        .exportMaterial(
          {
            artifactId: matrix.id,
            revisionId: fixtureValue(
              matrix.activeRevisionId,
              "literature-fixture",
            ),
            part: "original",
          },
          f.cap,
        )
        .bytes.toString("utf8"),
    ).not.toContain("新的明确矩阵版本");
    const preview = f.k.previewForgetMaterial(contrary.artifactId, f.cap);
    f.k.forgetMaterial(
      "forget-evidence",
      preview.projectRevision,
      {
        artifactId: contrary.artifactId,
        expectedVersion: preview.artifact.version,
        reason: "Forget synthetic evidence",
      },
      f.cap,
    );
    expect(() =>
      f.k.literatureInput(
        {
          matrix: {
            artifactId: matrix.id,
            revisionId: fixtureValue(
              matrix.activeRevisionId,
              "literature-fixture",
            ),
          },
          entryIds: ["e2"],
          question: "q",
          section: "s",
          outbound: true,
        },
        f.cap,
      ),
    ).toThrow();
    expect(() =>
      f.k.literatureClaims(
        {
          artifactId: manuscript.id,
          revisionId: fixtureValue(
            manuscript.activeRevisionId,
            "literature-fixture",
          ),
        },
        f.cap,
      ),
    ).toThrow();
  } finally {
    f.k.close();
    await f.close();
  }
});

function fixtureValue<T>(value: T | undefined | null, name: string): T {
  if (value === null || value === undefined)
    throw Error(`fixture_missing:${name}`);
  return value;
}

it("requires explicit managed standalone Pi for the new desktop workflows instead of an embedded fallback", async () => {
  const f = await agentFixture();
  f.k.close();
  const api = new KernelApplicationApi({
    agentTransport: syntheticTransport(f.scope),
  });
  try {
    await api.open({ projectPath: f.root });
    await expect(
      api.execute({
        action: "agent_create",
        projectId: api.status().projectId,
        sessionGeneration: api.status().sessionGeneration,
        input: {
          requestId: "no-implicit-fallback",
          goal: "Extract evidence",
          materials: f.scope.materials,
          budget: f.scope.budget,
          validUntil: f.scope.validUntil,
          workflow: {
            schemaVersion: "1.0.0",
            kind: "evidence_matrix",
            revision: 1,
            config: {
              question: "q",
              extractionGoal: "g",
              confirmed: true,
              screeningRunId: null,
              materials: f.scope.materials.map((m) => ({
                artifactId: m.artifactId,
                revisionId: m.revisionId,
                providedScope: "unknown",
              })),
            },
          },
        },
      }),
    ).rejects.toThrow("permission_denied");
  } finally {
    await api.quiesce();
    api.close();
    await f.close();
  }
});
