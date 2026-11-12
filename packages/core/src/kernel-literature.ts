import {
  agentFail,
  agentId,
  kernelHash,
  kernelBytesHash,
  kernelRecord,
  kernelText,
  EVIDENCE_FIELDS,
  parseEvidenceFields,
  parseLiteratureOutput,
  type AgentFence,
  type AgentScope,
  type AgentMaterialScope,
  type ManagedMaterial,
  type MaterialSourceRef,
  type LiteratureKind,
  type LiteratureDocument,
  type LiteratureEntry,
  type LiteratureCoverage,
  type LiteratureCitation,
  type AuthorMatrixDocument,
  type AuthorMatrixRow,
  type WorkflowInput,
  type ClaimMapping,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelRuns } from "./kernel-runs.js";
import { KernelMaterials } from "./kernel-materials.js";
import { KernelAuthorMatrix, renderAuthorMatrix } from "./kernel-author-matrix.js";
import { workflowReads, sourceKey } from "./kernel-workflows.js";

function merged(ranges: { start: number; end: number }[]) {
  const out: { start: number; end: number }[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const previous = out.at(-1);
    if (previous && previous.end >= range.start)
      previous.end = Math.max(previous.end, range.end);
    else out.push({ ...range });
  }
  return out;
}
const emptyFields = () => ({
  concept: "",
  context: "",
  method: "",
  finding: "",
  limitations: "",
});
const citationIdentity = (c: {
  sourceKey: string;
  start: number;
  end: number;
  quote: string;
}) => ({ sourceKey: c.sourceKey, start: c.start, end: c.end, quote: c.quote });

/** Runs, tool receipts and original material revisions remain the only evidence sources. */
export function normalizeLiteratureResult(
  runs: KernelRuns,
  fence: AgentFence,
  text: string,
  sources: MaterialSourceRef[],
) {
  const run = runs.assertFence(fence),
    w = run.scope.workflow ?? agentFail("invalid_record");
  const kind = w.kind as LiteratureKind,
    result = parseLiteratureOutput(JSON.parse(text), kind);
  if (result.revision !== w.revision) agentFail("direction_stale");
  const reads = workflowReads(runs, fence),
    scope = runs.scopeFor(fence);
  const entries = (w.config.entries ?? []) as Pick<
    LiteratureEntry,
    "id" | "materialId" | "citations"
  >[];
  const rows: LiteratureEntry[] = result.rows.map((raw) => {
    const material =
      kind === "evidence_matrix"
        ? scope.materials.find((m) => m.artifactId === raw.materialId)
        : null;
    if (kind === "evidence_matrix" && !material) agentFail("permission_denied");
    const ids = kind === "literature_draft" ? (raw.entryIds as string[]) : [];
    if (
      ids.some((id) => !entries.some((e) => e.id === id)) ||
      new Set(ids).size !== ids.length
    )
      agentFail("permission_denied");
    const citations = (
      raw.citations as {
        sourceKey: string;
        start: number;
        end: number;
        quote: string;
      }[]
    ).map((c) => {
      const ref =
        sources.find((s) => sourceKey(s) === c.sourceKey) ??
        agentFail("source_missing");
      if (material && material.artifactId !== ref.artifactId)
        agentFail("permission_denied");
      if (
        kind === "literature_draft" &&
        !entries
          .filter((e) => ids.includes(e.id))
          .some((e) =>
            e.citations.some(
              (old) => kernelHash(citationIdentity(old)) === kernelHash(c),
            ),
          )
      )
        agentFail("citation_outside_matrix_selection");
      if (
        !merged(reads.get(c.sourceKey) ?? []).some(
          (r) => r.start <= c.start && r.end >= c.end,
        )
      )
        agentFail("source_not_read");
      const page = runs.source(
        fence,
        ref.artifactId,
        ref.revisionId,
        ref.fragmentId,
        c.start,
        c.end - c.start,
      );
      if (page.text !== c.quote) agentFail("quote_mismatch");
      return {
        ...c,
        sourceRef: ref,
        locator: {
          ...ref.locator,
          start: ref.locator.start + c.start,
          end: ref.locator.start + c.end,
        },
      };
    });
    const fields =
      kind === "evidence_matrix"
        ? parseEvidenceFields(
            Object.fromEntries(EVIDENCE_FIELDS.map((k) => [k, raw[k]])),
          )
        : emptyFields();
    return {
      id: String(raw.id),
      materialId: material?.artifactId ?? "",
      selected: true,
      fields,
      modelFields: { ...fields },
      note: "",
      text: kind === "literature_draft" ? String(raw.text) : "",
      modelText: kind === "literature_draft" ? String(raw.text) : "",
      basis:
        kind === "literature_draft"
          ? (raw.basis as LiteratureEntry["basis"])
          : "evidence",
      entryIds: ids,
      citations,
      unverified: (kind === "evidence_matrix"
        ? raw.unverified
        : raw.limitations) as string[],
    };
  });
  const supplied = (w.config.materials ?? []) as {
    artifactId: string;
    providedScope: string;
  }[];
  const coverageMaterials: LiteratureCoverage["materials"] =
    kind === "evidence_matrix"
      ? scope.materials.map((m) => {
          const source = runs.workflowMaterial(run.id, m.artifactId),
            ranges = source.fragments.flatMap((fragment) =>
              merged(
                reads.get(sourceKey({ ...m, fragmentId: fragment.id })) ?? [],
              ).map((r) => ({
                sourceKey: sourceKey({ ...m, fragmentId: fragment.id }),
                ...r,
              })),
            );
          const complete =
            source.fragments.length > 0 &&
            source.fragments.every((fragment) =>
              merged(
                reads.get(sourceKey({ ...m, fragmentId: fragment.id })) ?? [],
              ).some(
                (r) =>
                  r.start === 0 &&
                  r.end === fragment.locator.end - fragment.locator.start,
              ),
            );
          return {
            artifactId: m.artifactId,
            revisionId: m.revisionId,
            name: source.material.name,
            providedScope:
              supplied.find((s) => s.artifactId === m.artifactId)
                ?.providedScope ?? "unknown",
            readState: !ranges.length
              ? "unread"
              : complete
                ? "complete"
                : "partial",
            readCharacters: ranges.reduce((sum, r) => sum + r.end - r.start, 0),
            suppliedCharacters: source.text.length,
            approvedFragments: m.fragmentIds.length,
            suppliedFragments: source.fragments.length,
            ranges,
            gaps: source.material.gaps,
          };
        })
      : (w.config.coverage as LiteratureCoverage).materials;
  const coverage: LiteratureCoverage = {
    materialCount: coverageMaterials.length,
    evidenceCount: rows.length,
    unread: coverageMaterials.filter((m) => m.readState === "unread").length,
    partial: coverageMaterials.filter((m) => m.readState === "partial").length,
    materials: coverageMaterials,
  };
  const identity = {
    projectId: run.projectId,
    runId: run.id,
    goalRevision: run.goalRevision,
    grantRevision: run.grantRevision,
    workflowRevision: w.revision,
    methodDigest: kernelHash(w.config),
  };
  return JSON.stringify({
    format: "sestina-workflow-result",
    schemaVersion: "1.0.0",
    identity,
    executionStatus: "completed",
    adoptionStatus: "not_adopted",
    result: { kind, rows },
    coverage,
    resultDigest: kernelHash({ identity, rows, coverage }),
  });
}

export function renderLiterature(doc: LiteratureDocument) {
  const rows = doc.rows.filter((r) => r.selected);
  const mappings: {
    rowId: string;
    start: number;
    end: number;
    claim: string;
    sourceKeys: string[];
    mappingStatus: ClaimMapping["mappingStatus"];
  }[] = [];
  const cell = (s: string) =>
    s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
  const sourceLine = (c: LiteratureCitation) =>
    `${c.sourceKey} · ${JSON.stringify(c.locator)} · “${c.quote}”`;
  if (doc.kind === "evidence_matrix") {
    const markdown = `# 文献证据矩阵 / Literature evidence matrix\n\n${doc.question}\n\n用户采纳不证明研究结论。User adoption does not establish scientific validity.\n\n| 条目 / Entry | 问题或概念 / Concept | 对象与语境 / Context | 方法或论证 / Method | 归纳 / Finding | 限制与反例 / Limits | 原文与定位 / Quote | 用户笔记 / Notes |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n${rows.map((r) => `| ${[r.id, ...EVIDENCE_FIELDS.map((k) => r.fields[k]), r.citations.map(sourceLine).join("\n"), r.note].map(cell).join(" | ")} |`).join("\n")}\n\n## 材料范围与本轮实际读取 / Supplied and observed scope\n\n${doc.coverage.materials.map((m) => `- ${m.name} (${m.revisionId}): ${m.providedScope}; ${m.readState}; ${m.readCharacters}/${m.suppliedCharacters} UTF-16; ${m.gaps.join("; ")}`).join("\n")}\n`;
    return { markdown, mappings };
  }
  let markdown = `# ${doc.section}\n\n研究问题 / Research question: ${doc.question}\n\n`;
  const refs: LiteratureCitation[] = [];
  for (const r of rows) {
    markdown += `**${{ evidence: "来源描述 / Source description", synthesis: "综合解释 / Synthesis", hypothesis: "待检验推断 / Hypothesis", gap: "证据缺口 / Evidence gap" }[r.basis]}**\n\n`;
    const start = markdown.length;
    markdown += r.text;
    mappings.push({
      rowId: r.id,
      start,
      end: markdown.length,
      claim: r.text,
      sourceKeys: [...new Set(r.citations.map((c) => c.sourceKey))],
      mappingStatus:
        r.text !== r.modelText
          ? "uncertain"
          : r.citations.length
            ? "confirmed"
            : "unavailable",
    });
    markdown +=
      r.citations
        .map((c) => {
          let index = refs.findIndex(
            (old) => kernelHash(old) === kernelHash(c),
          );
          if (index < 0) {
            index = refs.length;
            refs.push(c);
          }
          return ` [^source-${index + 1}]`;
        })
        .join("") + "\n\n";
    if (r.text !== r.modelText)
      markdown +=
        "映射待用户校准 / Edited claim mapping requires calibration.\n\n";
    if (r.unverified.length)
      markdown += `限制与待核 / Limitations: ${r.unverified.join("; ")}\n\n`;
  }
  markdown +=
    "## 原文引用与来源版本 / Original quotations and source revisions\n\n";
  markdown += refs
    .map((c, i) => `[^source-${i + 1}]: ${sourceLine(c)}`)
    .join("\n\n");
  markdown += `\n\n## 范围限制 / Scope limitations\n\n${doc.coverage.materials.map((m) => `- ${m.name}: ${m.providedScope}; ${m.readState} in matrix extraction; ${m.gaps.join("; ")}`).join("\n")}\n\n仅综合用户选中的矩阵条目；不是系统综述检索，引用位置核验不证明解释成立。Only selected matrix entries were synthesized; this is not a systematic search or a validation of scientific interpretation.\n`;
  return { markdown, mappings };
}

export class KernelLiterature {
  readonly runs: KernelRuns;
  readonly materials: KernelMaterials;
  readonly author: KernelAuthorMatrix;
  constructor(
    db: StorageDatabase,
    readonly projectId: string,
  ) {
    this.runs = new KernelRuns(db, projectId);
    this.materials = new KernelMaterials(db, projectId);
    this.author = new KernelAuthorMatrix(db, projectId);
  }
  base(runId: string, candidateId: string): LiteratureDocument {
    const run = this.runs.read(runId),
      w = run.scope.workflow;
    if (
      run.forgotten ||
      !w ||
      !["evidence_matrix", "literature_draft"].includes(w.kind)
    )
      agentFail("source_missing");
    const candidate =
      this.runs.repository.record(runId, "candidate", candidateId) ??
      agentFail("relation_mismatch");
    if (candidate.goalRevision !== run.goalRevision)
      agentFail("direction_stale");
    const result = JSON.parse(this.runs.candidateText(runId, candidateId)) as {
      format: string;
      result: { kind: LiteratureKind; rows: LiteratureEntry[] };
      coverage: LiteratureCoverage;
      identity: unknown;
      resultDigest: string;
    };
    if (
      result.format !== "sestina-workflow-result" ||
      result.result.kind !== w.kind ||
      kernelHash({
        identity: result.identity,
        rows: result.result.rows,
        coverage: result.coverage,
      }) !== result.resultDigest
    )
      agentFail("result_unproven");
    return {
      format: "sestina-literature-draft",
      schemaVersion: "1.0.0",
      kind: result.result.kind,
      projectId: this.projectId,
      runId,
      candidateId,
      resultDigest: result.resultDigest,
      question: String(w.config.question),
      section: String(w.config.section ?? w.config.extractionGoal),
      rows: result.result.rows,
      coverage: result.coverage,
      dependencies: run.scope.materials,
      matrix: (w.config.matrix ?? null) as LiteratureDocument["matrix"],
      version: 0,
      previousDraftId: null,
    };
  }
  readDraft(base: LiteratureDocument, draftId: string) {
    const doc = JSON.parse(
      this.materials.read({ candidateId: draftId }).text,
    ) as LiteratureDocument;
    const immutable = (d: LiteratureDocument) => ({
      ...d,
      version: 0,
      previousDraftId: null,
      rows: d.rows.map((r) => ({
        ...r,
        selected: true,
        fields: r.modelFields,
        note: "",
        text: r.modelText,
      })),
    });
    if (
      kernelHash(immutable(doc)) !== kernelHash(immutable(base)) ||
      !Number.isSafeInteger(doc.version) ||
      doc.version < 1
    )
      agentFail("literature_binding_changed");
    return doc;
  }
  dependencyStates(doc: Pick<LiteratureDocument, "dependencies">) {
    return doc.dependencies.map((m) => {
      try {
        const current = this.materials.read({
          artifactId: m.artifactId,
          revisionId: m.revisionId,
        });
        return {
          artifactId: m.artifactId,
          revisionId: m.revisionId,
          state: current.newerRevisionId
            ? "stale"
            : current.material.parsed.digest !== m.contentHash ||
                current.material.privacyVersion !== m.permissionVersion
              ? "changed"
              : "current",
          currentRevisionId: current.newerRevisionId ?? m.revisionId,
        };
      } catch {
        return {
          artifactId: m.artifactId,
          revisionId: m.revisionId,
          state: "unavailable",
          currentRevisionId: null,
        };
      }
    });
  }
  assertCurrent(doc: Pick<LiteratureDocument, "dependencies">) {
    if (this.dependencyStates(doc).some((d) => d.state !== "current"))
      agentFail("literature_dependency_stale");
  }
  projection(doc: LiteratureDocument, draftId: string | null) {
    const rendered = renderLiterature(doc),
      states = this.dependencyStates(doc);
    const adopted = this.materials.list().artifacts.flatMap((a) =>
      a.revisions
        .filter(
          (r) => r.managedMaterial?.literature?.draftCandidateId === draftId,
        )
        .map((r) => ({
          artifactId: a.id,
          revisionId: r.id,
          current: a.activeRevisionId === r.id,
        })),
    );
    return {
      ...doc,
      draftId,
      ...rendered,
      previewHash: kernelHash({ doc, rendered }),
      dependencyStates: states,
      adopted,
    };
  }
  read(input: unknown) {
    const v = kernelRecord(input, ["runId", "candidateId"]);
    agentId(v.runId);
    agentId(v.candidateId);
    const base = this.base(v.runId, v.candidateId),
      prior = this.runs.textRevisionDraft(v.runId, v.candidateId, "literature"),
      draftId = prior
        ? (JSON.parse(String(prior.payload.body)) as { draftId: string })
            .draftId
        : null;
    return this.projection(
      draftId ? this.readDraft(base, draftId) : base,
      draftId,
    );
  }
  async save(input: unknown, actorId: string) {
    const v = kernelRecord(input, [
      "runId",
      "candidateId",
      "requestId",
      "expectedDraftId",
      "edits",
    ]);
    for (const k of ["runId", "candidateId", "requestId"]) agentId(v[k]);
    if (v.expectedDraftId !== null) agentId(v.expectedDraftId);
    const base = this.base(String(v.runId), String(v.candidateId)),
      prior = v.expectedDraftId
        ? this.readDraft(base, v.expectedDraftId)
        : base;
    if (!Array.isArray(v.edits) || v.edits.length !== base.rows.length)
      agentFail("invalid_record");
    const edits = v.edits.map((raw) => {
      const e = kernelRecord(
        raw,
        base.kind === "evidence_matrix"
          ? ["id", "selected", "fields", "note"]
          : ["id", "selected", "text"],
      );
      agentId(e.id);
      if (typeof e.selected !== "boolean") agentFail("invalid_record");
      if (base.kind === "evidence_matrix") {
        parseEvidenceFields(e.fields);
        if (typeof e.note !== "string" || e.note.length > 8192)
          agentFail("invalid_record");
      } else {
        kernelText(e.text, 16384);
        if (!e.text.isWellFormed()) agentFail("invalid_record");
      }
      return e;
    });
    if (new Set(edits.map((e) => e.id)).size !== base.rows.length)
      agentFail("invalid_record");
    const doc: LiteratureDocument = {
      ...base,
      version: prior.version + 1,
      previousDraftId: v.expectedDraftId,
      rows: base.rows.map((r) => {
        const e =
          edits.find((e) => e.id === r.id) ?? agentFail("relation_mismatch");
        return { ...r, ...e };
      }),
    };
    const sourceCandidates = base.dependencies.map(
      (m) =>
        this.materials.read({
          artifactId: m.artifactId,
          revisionId: m.revisionId,
        }).material.candidateId,
    );
    if (prior.previousDraftId) this.materials.candidate(prior.previousDraftId);
    const c = await this.materials.intake({
      requestId: `literature:${kernelHash({ runId: v.runId, candidateId: v.candidateId, requestId: v.requestId })}`,
      name:
        base.kind === "evidence_matrix"
          ? "证据矩阵编辑版本.json"
          : "综述编辑版本.json",
      mode: "text",
      text: JSON.stringify(doc),
      derivedFromCandidateIds: [
        ...new Set([
          ...sourceCandidates,
          ...(v.expectedDraftId ? [v.expectedDraftId] : []),
        ]),
      ],
    });
    this.runs.saveTextRevisionDraft(
      base.runId,
      base.candidateId,
      c.id,
      v.expectedDraftId,
      String(v.requestId),
      actorId,
      (
        this.runs.repository.record(
          base.runId,
          "candidate",
          base.candidateId,
        ) ?? agentFail("source_missing")
      ).payload.sources as unknown[],
      "literature",
    );
    return this.projection(doc, c.id);
  }
  selection(input: unknown) {
    const v = kernelRecord(input, [
      "runId",
      "candidateId",
      "draftId",
      "previewHash",
      "reason",
      "target",
    ]);
    for (const k of ["runId", "candidateId", "draftId"]) agentId(v[k]);
    kernelText(v.reason, 4096);
    const doc = this.readDraft(
        this.base(String(v.runId), String(v.candidateId)),
        String(v.draftId),
      ),
      preview = this.projection(doc, String(v.draftId));
    if (preview.previewHash !== v.previewHash)
      agentFail("literature_preview_changed");
    if (!doc.rows.some((r) => r.selected))
      agentFail("literature_selection_empty");
    let target: { artifactId: string; revisionId: string } | null = null;
    if (v.target !== null) {
      const t = kernelRecord(v.target, ["artifactId", "revisionId"]);
      agentId(t.artifactId);
      agentId(t.revisionId);
      const source = this.materials.read(t);
      if (source.material.literature?.kind !== doc.kind)
        agentFail("relation_mismatch");
      target = { artifactId: t.artifactId, revisionId: t.revisionId };
    }
    return {
      doc,
      preview,
      target,
      reason: v.reason,
      key: `literature-review:${kernelHash(v)}`,
    };
  }
  published(doc: LiteratureDocument) {
    return {
      ...doc,
      rows: doc.rows.filter((r) => r.selected),
      coverage: {
        ...doc.coverage,
        evidenceCount: doc.rows.filter((r) => r.selected).length,
      },
    };
  }
  async prepareCandidate(selection: ReturnType<KernelLiterature["selection"]>) {
    const { doc, preview, target, key } = selection;
    this.assertCurrent(doc);
    if (target && this.materials.read(target).newerRevisionId)
      agentFail("revision_baseline_changed");
    const draftId = preview.draftId ?? agentFail("invalid_record"),
      draft = this.materials.candidate(draftId);
    const c = await this.materials.intake(
      {
        requestId: key,
        name:
          doc.kind === "evidence_matrix" ? "文献证据矩阵.json" : "文献综述.md",
        mode: "text",
        text:
          doc.kind === "evidence_matrix"
            ? JSON.stringify(this.published(doc), null, 2)
            : preview.markdown,
        derivedFromCandidateIds: [
          ...new Set([
            draftId,
            ...(draft.material.derivedFromCandidateIds ?? []),
          ]),
        ],
      },
      undefined,
      undefined,
      {
        kind: doc.kind,
        draftCandidateId: draftId,
        runId: doc.runId,
        candidateId: doc.candidateId,
        ...(target ? { target } : {}),
      },
    );
    this.assertCurrent(doc);
    return c;
  }
  validateMaterial(material: ManagedMaterial) {
    if (material.authorMatrix) { this.author.validateMaterial(material); return; }
    const p = material.literature;
    if (!p) return;
    const doc = this.readDraft(
      this.base(p.runId, p.candidateId),
      p.draftCandidateId,
    );
    this.assertCurrent(doc);
    const expected =
      doc.kind === "evidence_matrix"
        ? JSON.stringify(this.published(doc), null, 2)
        : renderLiterature(doc).markdown;
    if (
      p.kind !== doc.kind ||
      material.original.digest !== kernelBytesHash(expected)
    )
      agentFail("literature_binding_changed");
  }
  matrix(ref: { artifactId: string; revisionId: string }) {
    const source = this.materials.read(ref),
      p = source.material.literature;
    if (source.material.authorMatrix) return this.author.matrix(ref);
    if (p?.kind !== "evidence_matrix") agentFail("matrix_not_adopted");
    const doc = this.readDraft(
      this.base(p.runId, p.candidateId),
      p.draftCandidateId,
    );
    if (
      source.material.original.digest !==
      kernelBytesHash(JSON.stringify(this.published(doc), null, 2))
    )
      agentFail("literature_binding_changed");
    return { source, doc: this.published(doc) };
  }
  private authorInput(v: Record<string, unknown>, source: ReturnType<KernelMaterials["read"]>, doc: AuthorMatrixDocument) {
    if (source.newerRevisionId) agentFail("literature_dependency_stale");
    if (!Array.isArray(v.entryIds) || !v.entryIds.length || v.entryIds.length > 128 || new Set(v.entryIds).size !== v.entryIds.length) agentFail("invalid_record");
    const rows = v.entryIds.map(id => doc.rows.find(row => row.id === id && row.selected) ?? agentFail("relation_mismatch"));
    this.author.assertCurrent({ ...doc, rows });
    const citations = rows.flatMap(row => row.citations);
    const grouped = new Map<string, typeof citations>();
    for (const citation of citations) {
      const key = `${citation.sourceRef.artifactId}:${citation.sourceRef.revisionId}`;
      grouped.set(key, [...(grouped.get(key) ?? []), citation]);
    }
    const matrixRef = v.matrix as { artifactId: string; revisionId: string };
    const materials: AgentMaterialScope[] = [{ artifactId: matrixRef.artifactId,
      revisionId: matrixRef.revisionId, contentHash: source.material.parsed.digest,
      permissionVersion: source.material.privacyVersion, fragmentIds: [], outbound: true }];
    const coverageMaterials: LiteratureCoverage["materials"] = [];
    for (const [key, group] of grouped) {
      const first = group[0] ?? agentFail("source_missing"),
        dependency = doc.dependencies.find(item => `${item.artifactId}:${item.revisionId}` === key) ?? agentFail("source_missing");
      const rawRanges = group.map(citation => ({ fragmentId: citation.sourceRef.fragmentId, start: citation.start, end: citation.end }))
        .sort((a, b) => a.fragmentId < b.fragmentId ? -1 : a.fragmentId > b.fragmentId ? 1 : a.start - b.start || a.end - b.end);
      const selectedRanges: { fragmentId: string; start: number; end: number }[] = [];
      for (const range of rawRanges) {
        const previous = selectedRanges.at(-1);
        if (previous?.fragmentId === range.fragmentId && previous.end >= range.start) previous.end = Math.max(previous.end, range.end);
        else selectedRanges.push({ ...range });
      }
      const fragmentIds = [...new Set(selectedRanges.map(range => range.fragmentId))];
      materials.push({ ...dependency, fragmentIds, selectedRanges, outbound: true });
      const read = this.materials.read({ artifactId: dependency.artifactId, revisionId: dependency.revisionId });
      const snapshot = doc.preparations.find(item => item.preparation.links.some(link => link.id === first.linkId)) ?? agentFail("source_missing");
      const supplied = snapshot.preparation.workflow.config.materials.find(item => item.artifactId === dependency.artifactId && item.revisionId === dependency.revisionId);
      coverageMaterials.push({ artifactId: dependency.artifactId, revisionId: dependency.revisionId, name: read.material.name,
        providedScope: supplied?.providedScope ?? "unknown", readState: "unread", readCharacters: 0, suppliedCharacters: read.text.length,
        approvedFragments: fragmentIds.length, suppliedFragments: read.fragments.length, ranges: [], gaps: read.material.gaps,
        authorConfirmedRanges: group.map(c => ({ sourceKey: c.sourceKey, start: c.start, end: c.end })) });
    }
    const matrix = { ...matrixRef, digest: source.material.parsed.digest };
    const entries = rows.map(row => {
      const snapshot = doc.preparations.find(item => kernelHash(item.reference) === kernelHash(row.sourcePreparation)) ?? agentFail("source_missing");
      const bibliography = snapshot.entries.find(entry => entry.entryId === row.entryId) ?? agentFail("source_missing");
      const decision = snapshot.decisions.find(item => item.entryId === row.entryId) ?? agentFail("source_missing");
      const linkIds = new Set([row.linkId, ...row.citations.map(c => c.linkId)]);
      const relations = snapshot.preparation.relations.filter(relation => relation.entryId === row.entryId && linkIds.has(relation.linkId));
      return { id: row.id, materialId: row.materialId, fields: row.fields, note: row.note, citations: row.citations, unverified: row.unverified,
        sourceType: "local_author" as const, entryId: row.entryId, linkId: row.linkId, sourcePreparation: row.sourcePreparation,
        fieldStates: row.fieldStates, interpretation: row.interpretation, bibliography: { binding: bibliography.binding, projection: bibliography.projection }, decision, relations };
    });
    const coverage: LiteratureCoverage = { materialCount: coverageMaterials.length, evidenceCount: rows.length,
      unread: coverageMaterials.length, partial: 0, materials: coverageMaterials };
    const workflow: WorkflowInput = { schemaVersion: "1.0.0", kind: "literature_draft", revision: 1, config: {
      question: v.question, section: v.section, matrix, entryIds: v.entryIds, entries, coverage,
      authorScope: { sourceType: "local_author", preparation: doc.preparation, extractionGoal: doc.extractionGoal, entryCount: doc.coverage.entryCount,
        missing: doc.coverage.missing, rules: doc.preparations.filter(item => kernelHash(item.reference) === kernelHash(doc.preparation) || rows.some(row => kernelHash(row.sourcePreparation) === kernelHash(item.reference))).map(item => ({ preparation: item.reference, rules: item.rules })) },
    } };
    return { workflow, materials };
  }
  input(input: unknown) {
    const v = kernelRecord(input, [
        "matrix",
        "entryIds",
        "question",
        "section",
        "outbound",
      ]),
      ref = kernelRecord(v.matrix, ["artifactId", "revisionId"]);
    agentId(ref.artifactId);
    agentId(ref.revisionId);
    kernelText(v.question, 8192);
    kernelText(v.section, 8192);
    if (v.outbound !== true) agentFail("outbound_permission_denied");
    const { source, doc } = this.matrix(
      ref as { artifactId: string; revisionId: string },
    );
    if (doc.format === "sestina-author-evidence-matrix") return this.authorInput(v, source, doc);
    this.assertCurrent(doc);
    if (source.newerRevisionId) agentFail("literature_dependency_stale");
    if (
      !Array.isArray(v.entryIds) ||
      !v.entryIds.length ||
      v.entryIds.length > 128 ||
      new Set(v.entryIds).size !== v.entryIds.length
    )
      agentFail("invalid_record");
    const selected = v.entryIds.map(
      (id) =>
        doc.rows.find((r) => r.id === id) ?? agentFail("relation_mismatch"),
    );
    const keys = new Set(
        selected.flatMap((r) => r.citations.map((c) => c.sourceKey)),
      ),
      selectedIds = new Set(selected.map((r) => r.materialId));
    const matrix = {
      artifactId: ref.artifactId,
      revisionId: ref.revisionId,
      digest: source.material.parsed.digest,
    };
    const materials: AgentMaterialScope[] = [
      {
        artifactId: ref.artifactId,
        revisionId: ref.revisionId,
        contentHash: matrix.digest,
        permissionVersion: source.material.privacyVersion,
        fragmentIds: [],
        outbound: true,
      },
      ...doc.dependencies
        .filter((m) => selectedIds.has(m.artifactId))
        .map((m) => ({
          ...m,
          fragmentIds: m.fragmentIds.filter((fragmentId) =>
            keys.has(sourceKey({ ...m, fragmentId })),
          ),
          outbound: true,
        })),
    ];
    const coverageMaterials = doc.coverage.materials.filter((m) =>
      selectedIds.has(m.artifactId),
    );
    const coverage = {
      materialCount: coverageMaterials.length,
      evidenceCount: selected.length,
      unread: coverageMaterials.filter((m) => m.readState === "unread").length,
      partial: coverageMaterials.filter((m) => m.readState === "partial")
        .length,
      materials: coverageMaterials,
    };
    const workflow: WorkflowInput = {
      schemaVersion: "1.0.0",
      kind: "literature_draft",
      revision: 1,
      config: {
        question: v.question,
        section: v.section,
        matrix,
        entryIds: v.entryIds,
        entries: selected.map(
          ({ id, materialId, fields, note, citations, unverified }) => ({
            id,
            materialId,
            fields,
            note,
            citations,
            unverified,
          }),
        ),
        coverage,
      },
    };
    return { workflow, materials };
  }
  verifyScope(scope: AgentScope) {
    const w = scope.workflow;
    if (!w || !["evidence_matrix", "literature_draft"].includes(w.kind)) return;
    this.assertCurrent({ dependencies: scope.materials });
    if (w.kind === "evidence_matrix") {
      const declared = w.config.materials as {
        artifactId: string;
        revisionId: string;
      }[];
      if (
        declared.length !== scope.materials.length ||
        declared.some(
          (d) =>
            !scope.materials.some(
              (m) =>
                m.artifactId === d.artifactId && m.revisionId === d.revisionId,
            ),
        )
      )
        agentFail("permission_denied");
      if (w.config.screeningRunId !== null) {
        agentId(w.config.screeningRunId);
        const screening = this.runs.read(w.config.screeningRunId);
        if (
          screening.forgotten ||
          screening.scope.workflow?.kind !== "screening" ||
          scope.materials.some(
            (m) =>
              !screening.scope.materials.some(
                (s) =>
                  s.artifactId === m.artifactId &&
                  s.revisionId === m.revisionId,
              ),
          )
        )
          agentFail("screening_selection_changed");
      }
    } else {
      if (w.config.authorScope !== undefined &&
        (scope.context?.memories.length || scope.context?.constraints.length || scope.designOrigin || scope.reproductionOrigin)) agentFail("permission_denied");
      const m = w.config.matrix as { artifactId: string; revisionId: string };
      const expected = this.input({
        matrix: { artifactId: m.artifactId, revisionId: m.revisionId },
        entryIds: w.config.entryIds,
        question: w.config.question,
        section: w.config.section,
        outbound: true,
      });
      if (
        kernelHash(expected.workflow.config) !== kernelHash(w.config) ||
        kernelHash(expected.materials) !== kernelHash(scope.materials)
      )
        agentFail("literature_binding_changed");
    }
  }
  claims(input: unknown) {
    const v = kernelRecord(input, ["artifactId", "revisionId"]);
    agentId(v.artifactId);
    agentId(v.revisionId);
    const source = this.materials.read(v),
      p = source.material.literature;
    if (p?.kind !== "literature_draft") agentFail("literature_mapping_missing");
    this.validateMaterial(source.material);
    if (source.newerRevisionId) agentFail("literature_dependency_stale");
    const doc = this.readDraft(
        this.base(p.runId, p.candidateId),
        p.draftCandidateId,
      ),
      rendered = renderLiterature(doc);
    if (source.text !== rendered.markdown)
      agentFail("literature_binding_changed");
    const mappings: ClaimMapping[] = rendered.mappings.flatMap((m) => {
      const fragments = source.fragments.filter(
        (f) => f.locator.start < m.end && f.locator.end > m.start,
      );
      if (!fragments.length) agentFail("literature_mapping_uncertain");
      // Paragraph boundaries are parser-owned exact ranges, not inferred claims.
      // A split or edited block retains uncertain evidence correspondence.
      return fragments.flatMap((fragment, index) => {
        const start = Math.max(m.start, fragment.locator.start),
          end = Math.min(m.end, fragment.locator.end);
        const text = source.text.slice(start, end),
          claim = text.trim();
        if (!claim) return [];
        const offset = start + text.indexOf(claim) - fragment.locator.start;
        return [
          {
            id: fragments.length === 1 ? m.rowId : `${m.rowId}-${index + 1}`,
            sourceKey: sourceKey({
              artifactId: v.artifactId as string,
              revisionId: v.revisionId as string,
              fragmentId: fragment.id,
            }),
            start: offset,
            end: offset + claim.length,
            claim,
            sourceKeys: m.sourceKeys,
            mappingStatus:
              fragments.length > 1 ? ("uncertain" as const) : m.mappingStatus,
          },
        ];
      });
    });
    if (mappings.length > 256) agentFail("literature_mapping_limit");
    const material: AgentMaterialScope = {
      artifactId: v.artifactId,
      revisionId: v.revisionId,
      fragmentIds: source.fragments.map((f) => f.id),
      contentHash: source.material.parsed.digest,
      permissionVersion: source.material.privacyVersion,
      outbound: true,
    };
    const keys = new Set(mappings.flatMap((m) => m.sourceKeys)),
      materials = [
        material,
        ...doc.dependencies
          .filter((m) =>
            m.fragmentIds.some((fragmentId) =>
              keys.has(sourceKey({ ...m, fragmentId })),
            ),
          )
          .map((m) => ({
            ...m,
            fragmentIds: m.fragmentIds.filter((fragmentId) =>
              keys.has(sourceKey({ ...m, fragmentId })),
            ),
            outbound: true,
          })),
      ];
    const workflow: WorkflowInput = {
      schemaVersion: "1.0.0",
      kind: "claim_check",
      revision: 1,
      config: {
        document: sourceKey({
          ...material,
          fragmentId: source.fragments[0]?.id ?? agentFail("source_missing"),
        }),
        mappings,
      },
    };
    return { workflow, materials, question: doc.question };
  }
  exportMatrix(input: unknown) {
    const v = kernelRecord(input, ["artifactId", "revisionId"]);
    agentId(v.artifactId);
    agentId(v.revisionId);
    const { doc } = this.matrix(
      v as { artifactId: string; revisionId: string },
    );
    if (doc.format === "sestina-author-evidence-matrix") return this.exportAuthorMatrix({ ...v, entryIds: doc.rows.map(row => row.id) }).readable;
    const text = renderLiterature(doc).markdown;
    return {
      name: "文献证据矩阵.md",
      digest: kernelBytesHash(text),
      bytes: Buffer.from(text),
    };
  }
  exportAuthorMatrix(input: unknown) {
    const v = kernelRecord(input, ["artifactId", "revisionId", "entryIds"]);
    agentId(v.artifactId); agentId(v.revisionId);
    const verified = this.author.matrix({ artifactId: v.artifactId, revisionId: v.revisionId }), doc = verified.doc;
    const ids = v.entryIds === undefined ? doc.rows.filter(row => row.selected).map(row => row.id) : v.entryIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > 128 || new Set(ids).size !== ids.length) agentFail("invalid_record");
    const rows: AuthorMatrixRow[] = ids.map(id => doc.rows.find(row => row.selected && row.id === id) ?? agentFail("relation_mismatch"));
    const rowIds = new Set(rows.map(row => row.id));
    const bindings = rows.map(row => {
      const snapshot = doc.preparations.find(item => kernelHash(item.reference) === kernelHash(row.sourcePreparation)) ?? agentFail("source_missing");
      const entry = snapshot.entries.find(item => item.entryId === row.entryId) ?? agentFail("source_missing");
      const decision = snapshot.decisions.find(item => item.entryId === row.entryId) ?? agentFail("source_missing");
      const linkIds = new Set([row.linkId, ...row.citations.map(c => c.linkId)]);
      const relations = snapshot.preparation.relations.filter(relation => relation.entryId === row.entryId && linkIds.has(relation.linkId));
      return { rowId: row.id, preparation: snapshot.reference, rules: snapshot.rules, decision, entry, relations };
    });
    const relations = [...new Map(bindings.flatMap(binding => binding.relations).map(relation => [relation.linkId, relation])).values()];
    const sourceIds = new Set(relations.map(relation => `${relation.artifactId}:${relation.revisionId}`));
    const coverage = { ...doc.coverage, evidenceCount: rows.length,
      relations,
      materials: [...sourceIds].map(key => {
        const relation = relations.find(item => `${item.artifactId}:${item.revisionId}` === key) ?? agentFail("source_missing");
        const snapshot = doc.preparations.find(item => item.preparation.links.some(link => link.id === relation.linkId)) ?? agentFail("source_missing");
        const link = snapshot.preparation.links.find(item => item.id === relation.linkId) ?? agentFail("source_missing");
        const read = this.materials.read({ artifactId: relation.artifactId, revisionId: relation.revisionId });
        const provided = snapshot.preparation.workflow.config.materials.find(item => item.artifactId === relation.artifactId && item.revisionId === relation.revisionId);
        return { artifactId: relation.artifactId, revisionId: relation.revisionId, name: read.material.name, providedScope: provided?.providedScope ?? "unknown",
          availability: link.availability, gaps: link.gaps, suppliedCharacters: read.text.length, suppliedFragments: read.fragments.length,
          authorConfirmedRanges: rows.flatMap(row => row.citations.filter(c => c.sourceRef.artifactId === relation.artifactId && c.sourceRef.revisionId === relation.revisionId).map(c => ({ sourceKey: c.sourceKey, start: c.start, end: c.end }))), modelReadRanges: [] };
      }) };
    const states = verified.dependencyStates.filter(state => rowIds.has(state.rowId));
    const exportDocument = { format: "sestina-author-matrix-export", schemaVersion: "1.0.0", sourceType: "local_author",
      projectId: doc.projectId, matrixId: doc.matrixId, artifactId: v.artifactId, revisionId: v.revisionId,
      receiptId: verified.receiptId, draftId: doc.draftId, version: doc.version, preparation: doc.preparation,
      question: doc.question, extractionGoal: doc.extractionGoal, rows, bindings, coverage, dependencyStates: states };
    const renderDoc: AuthorMatrixDocument = { ...doc, rows, coverage,
      preparations: doc.preparations.map(snapshot => ({ ...snapshot, entries: snapshot.entries.filter(entry => bindings.some(binding => binding.entry.entryId === entry.entryId && kernelHash(binding.preparation) === kernelHash(snapshot.reference))) })) };
    const lines = bindings.map(binding => `- ${binding.rowId}: ${binding.entry.entryId}; bibliography ${binding.entry.binding.artifactId}@${binding.entry.binding.revisionId}; entry digest ${binding.entry.binding.entryDigest}; receipt ${binding.entry.binding.receiptId}; preparation ${binding.preparation.id}@${binding.preparation.revision}; source state ${states.find(state => state.rowId === binding.rowId)?.state ?? "unavailable"}; ${binding.relations.map(relation => `${relation.linkId}: ${relation.artifactId}@${relation.revisionId}, ${relation.part}, ${relation.providedCoverage}`).join("; ")}`);
    const markdown = `${renderAuthorMatrix(renderDoc)}\n## 所选条目来源与复核状态 / Selected bibliography bindings and review status\n\n${lines.join("\n")}\n\n矩阵 / Matrix: ${v.artifactId}@${v.revisionId}; Review receipt: ${verified.receiptId}.\n`;
    const structured = JSON.stringify(exportDocument, null, 2);
    const file = (name: string, text: string) => ({ name, digest: kernelBytesHash(text), bytes: Buffer.from(text) });
    return { readable: file("作者文献证据矩阵.md", markdown), structured: file("作者文献证据矩阵.json", structured) };
  }
}
