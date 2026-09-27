import {
  agentFail,
  agentId,
  kernelHash,
  kernelRecord,
  kernelText,
  kernelInteger,
  parseAgentScope,
  type AgentMaterialScope,
} from "@sestina/research";
import {
  ContinuityRepository,
  readKernelSnapshot,
  type ContinuityRecord,
} from "@sestina/research-store";
import type { StorageDatabase } from "@sestina/storage";
import { KernelRuns } from "./kernel-runs.js";
import { KernelMaterials } from "./kernel-materials.js";

interface BranchAdoption {
  key: string;
  candidateId: string;
  paragraphs: number[];
  reviewId: string;
  expectedCurrentRevision: string;
  inputHash: string;
}
export interface ResearchBranch {
  id: string;
  revision: number;
  requestId: string;
  inputHash: string;
  name: string;
  hypothesis: string;
  creatorId: string;
  createdAt: string;
  runId: string;
  goalRevision: number;
  baseProjectRevision: number;
  artifactId: string;
  baseRevisionId: string;
  materials: AgentMaterialScope[];
  scopeHash: string;
  status: "open" | "abandoned" | "forgotten";
  adoptions: BranchAdoption[];
}
function branchRecord(r: ContinuityRecord): ResearchBranch {
  const p = kernelRecord(r.payload, [
    "requestId",
    "inputHash",
    "name",
    "hypothesis",
    "creatorId",
    "createdAt",
    "runId",
    "goalRevision",
    "baseProjectRevision",
    "artifactId",
    "baseRevisionId",
    "materials",
    "scopeHash",
    "status",
    "adoptions",
  ]);
  for (const key of [
    "requestId",
    "creatorId",
    "runId",
    "artifactId",
    "baseRevisionId",
  ])
    agentId(p[key]);
  kernelText(p.name, 160);
  kernelText(p.hypothesis, 8192);
  kernelInteger(p.goalRevision);
  kernelInteger(p.baseProjectRevision);
  if (
    !["open", "abandoned", "forgotten"].includes(String(p.status)) ||
    !Array.isArray(p.adoptions) ||
    p.adoptions.length > 1000 ||
    !Array.isArray(p.materials)
  )
    agentFail("corrupt_state");
  for (const raw of p.adoptions) {
    const a = kernelRecord(raw, [
      "key",
      "candidateId",
      "paragraphs",
      "reviewId",
      "expectedCurrentRevision",
      "inputHash",
    ]);
    agentId(a.key);
    agentId(a.candidateId);
    agentId(a.reviewId);
    if (
      !Array.isArray(a.paragraphs) ||
      a.paragraphs.some((i) => !Number.isSafeInteger(i) || i < 0)
    )
      agentFail("corrupt_state");
  }
  return { ...p, id: r.id, revision: r.revision } as unknown as ResearchBranch;
}
const paragraphs = (text: string) => text.split(/\r?\n\s*\r?\n/u);
export class KernelBranches {
  readonly repository: ContinuityRepository;
  private readonly runs: KernelRuns;
  private readonly materials: KernelMaterials;
  constructor(
    private readonly db: StorageDatabase,
    readonly projectId: string,
  ) {
    this.repository = new ContinuityRepository(db, projectId);
    this.runs = new KernelRuns(db, projectId);
    this.materials = new KernelMaterials(db, projectId);
  }
  list() {
    return { branches: this.repository.list("branch").map(branchRecord) };
  }
  get(id: string) {
    agentId(id);
    return branchRecord(this.repository.get("branch", id));
  }
  private save(b: ResearchBranch) {
    const { id, revision, ...payload } = b;
    return branchRecord(this.repository.put("branch", id, payload, revision));
  }
  create(input: unknown, creatorId: string) {
    const v = kernelRecord(input, [
      "requestId",
      "runId",
      "name",
      "hypothesis",
      "artifactId",
    ]);
    for (const key of ["requestId", "runId", "artifactId"]) agentId(v[key]);
    kernelText(v.name, 160);
    kernelText(v.hypothesis, 8192);
    agentId(creatorId);
    const inputHash = kernelHash(v),
      old = this.list().branches.find((b) => b.requestId === v.requestId);
    if (old) {
      if (old.inputHash !== inputHash) agentFail("idempotency_conflict");
      return old;
    }
    const run = this.runs.read(String(v.runId));
    if (
      run.runEpoch !== 0 ||
      !["draft", "ready"].includes(run.status) ||
      run.forgotten
    )
      agentFail("branch_requires_unstarted_run");
    if (this.list().branches.some((b) => b.runId === run.id))
      agentFail("branch_run_already_bound");
    const artifact = this.materials
      .list()
      .artifacts.find((a) => a.id === v.artifactId);
    if (!artifact?.activeRevisionId || artifact.tombstone)
      agentFail("source_missing");
    if (
      !run.scope.materials.some(
        (m) =>
          m.artifactId === artifact.id &&
          m.revisionId === artifact.activeRevisionId,
      )
    )
      agentFail("permission_denied");
    parseAgentScope(run.scope);
    this.materials.read({
      artifactId: artifact.id,
      revisionId: artifact.activeRevisionId,
    });
    const snapshot = readKernelSnapshot(this.db, this.projectId),
      id = `branch:${kernelHash({ projectId: this.projectId, requestId: v.requestId }).slice(0, 32)}`;
    return branchRecord(
      this.repository.put("branch", id, {
        ...v,
        inputHash,
        creatorId,
        createdAt: new Date().toISOString(),
        goalRevision: run.goalRevision,
        baseProjectRevision: snapshot.head.revision,
        baseRevisionId: artifact.activeRevisionId,
        materials: run.scope.materials,
        scopeHash: kernelHash(run.scope),
        status: "open",
        adoptions: [],
      }),
    );
  }
  adoptions(b: ResearchBranch) {
    return b.adoptions.map((a) => {
      const row = this.db.get<{ data: string }>(
        "SELECT data FROM research_reviews WHERE project_id=? AND review_id=?",
        this.projectId,
        a.reviewId,
      );
      const review = row
        ? (JSON.parse(row.data) as {
            status: string;
            terminalOutcome?: { receiptId: string };
            effectDraft?: { payload?: { expectedCurrentRevision?: string } };
          })
        : null;
      const current = this.materials
        .list()
        .artifacts.find((x) => x.id === b.artifactId)?.activeRevisionId;
      return {
        ...a,
        state:
          review?.status === "committed"
            ? ("committed" as const)
            : !review
              ? ("not_submitted" as const)
              : current !== a.expectedCurrentRevision
                ? ("conflict" as const)
                : ("pending" as const),
        receiptId: review?.terminalOutcome?.receiptId ?? null,
      };
    });
  }
  compare(input: unknown) {
    const v = kernelRecord(input, ["branchId", "candidateId"]);
    agentId(v.branchId);
    if (v.candidateId !== undefined) agentId(v.candidateId);
    const branch = this.get(v.branchId),
      run = this.runs.read(branch.runId),
      snapshot = readKernelSnapshot(this.db, this.projectId);
    let blockedReason: string | null =
      branch.status !== "open"
        ? `branch_${branch.status}`
        : run.forgotten
          ? "source_forgotten"
          : run.goalRevision !== branch.goalRevision
            ? "direction_changed"
            : null;
    const available = this.runs.repository
      .records(run.id, "candidate")
      .filter((c) => c.goalRevision === branch.goalRevision);
    const candidates = available.map((c) => ({
      id: c.id,
      name: String(c.payload.name),
      status: String(c.payload.status),
    }));
    const selected = v.candidateId
      ? available.find((c) => c.id === v.candidateId)
      : undefined;
    if (v.candidateId && !selected) agentFail("relation_mismatch");
    let baseText: string,
      currentText: string,
      currentRevisionId = "",
      candidateText = "";
    try {
      if (branch.status === "forgotten" || run.forgotten)
        agentFail("source_forgotten");
      for (const s of branch.materials)
        this.materials.read({
          artifactId: s.artifactId,
          revisionId: s.revisionId,
        });
      const artifact = this.materials
        .list()
        .artifacts.find((a) => a.id === branch.artifactId);
      if (!artifact?.activeRevisionId || artifact.tombstone)
        agentFail("source_forgotten");
      currentRevisionId = artifact.activeRevisionId;
      baseText = this.materials.read({
        artifactId: branch.artifactId,
        revisionId: branch.baseRevisionId,
      }).text;
      currentText = this.materials.read({
        artifactId: branch.artifactId,
        revisionId: currentRevisionId,
      }).text;
      if (selected)
        candidateText = this.runs.candidateText(run.id, selected.id);
    } catch {
      blockedReason = "source_unavailable";
      baseText = "";
      currentText = "";
      candidateText = "";
    }
    const base = paragraphs(baseText),
      current = paragraphs(currentText),
      candidate = paragraphs(candidateText);
    const rows =
      selected && !blockedReason
        ? Array.from(
            { length: Math.max(base.length, current.length, candidate.length) },
            (_, index) => {
              const b = base[index] ?? "",
                c = current[index] ?? "",
                p = candidate[index] ?? "";
              const status =
                p === c && c === b
                  ? "unchanged"
                  : c === b
                    ? "candidate_change"
                    : p === b || p === c
                      ? "current_change"
                      : "conflict";
              return { index, base: b, current: c, candidate: p, status };
            },
          )
        : [];
    const conflicts: {
      kind: "structure" | "text" | "citation" | "method" | "privacy";
      reason: string;
    }[] = [];
    if (blockedReason)
      conflicts.push({ kind: "privacy", reason: blockedReason });
    if (selected) {
      if (base.length !== current.length || base.length !== candidate.length)
        conflicts.push({
          kind: "structure",
          reason:
            "paragraph_structure_changed_positions_require_explicit_review",
        });
      if (rows.some((r) => r.current !== r.base && r.current !== r.candidate))
        conflicts.push({
          kind: "text",
          reason: "formal_text_advanced_since_branch_base",
        });
      const citations = (t: string) =>
        t.match(/\[@[^\]]+\]|\[[0-9,; –-]+\]|10\.\d{4,9}\/[^\s]+/gu) ?? [];
      if (
        kernelHash(citations(baseText)) !== kernelHash(citations(candidateText))
      )
        conflicts.push({
          kind: "citation",
          reason: "candidate_citation_relationships_need_review",
        });
      if (run.scope.workflow?.kind === "analysis")
        conflicts.push({
          kind: "method",
          reason:
            "compare_analysis_parameters_and_observed_manifest_before_adoption",
        });
    }
    return {
      branch,
      currentProjectRevision: snapshot.head.revision,
      base: { revisionId: branch.baseRevisionId, text: baseText },
      current: { revisionId: currentRevisionId, text: currentText },
      candidates,
      candidate: selected ? { id: selected.id, text: candidateText } : null,
      paragraphs: rows,
      conflicts,
      adoptions: this.adoptions(branch),
      blockedReason,
    };
  }
  selection(input: unknown) {
    const v = kernelRecord(input, [
      "branchId",
      "candidateId",
      "paragraphs",
      "resolveConflicts",
      "reason",
      "requestId",
    ]);
    agentId(v.branchId);
    agentId(v.candidateId);
    agentId(v.requestId);
    kernelText(v.reason, 4096);
    if (
      !Array.isArray(v.paragraphs) ||
      !v.paragraphs.length ||
      v.paragraphs.length > 2000 ||
      v.paragraphs.some((i) => !Number.isSafeInteger(i) || i < 0) ||
      new Set(v.paragraphs).size !== v.paragraphs.length ||
      typeof v.resolveConflicts !== "boolean"
    )
      agentFail("invalid_record");
    const { requestId, ...intent } = v;
    const branch = this.get(v.branchId),
      key = `adoption:${kernelHash({ branchId: branch.id, requestId }).slice(0, 32)}`,
      inputHash = kernelHash({
        ...intent,
        paragraphs: [...(v.paragraphs as number[])].sort((a, b) => a - b),
      }),
      prior = this.adoptions(branch).find(
        (a) => a.key === key || (a.inputHash === inputHash && a.state !== "conflict"),
      );
    if (prior) {
      if (prior.inputHash !== inputHash) agentFail("idempotency_conflict");
      return {
        prior,
        branch,
        key,
        inputHash,
        input: v,
        text: "",
        currentRevisionId: "",
        derivedFromCandidateIds: [] as string[],
      };
    }
    const comparison = this.compare({
      branchId: branch.id,
      candidateId: v.candidateId,
    });
    if (comparison.blockedReason) agentFail(comparison.blockedReason);
    const chosen = v.paragraphs as number[];
    if (chosen.some((i) => !comparison.paragraphs[i]))
      agentFail("invalid_record");
    if (
      !v.resolveConflicts &&
      (comparison.conflicts.some((c) => c.kind !== "text") ||
        chosen.some((i) => {
          const r = comparison.paragraphs[i] ?? agentFail("invalid_record");
          return r.current !== r.base && r.candidate !== r.current;
        }))
    )
      agentFail("branch_conflict_requires_user_resolution");
    const merged = paragraphs(comparison.current.text);
    for (const index of chosen.sort((a, b) => a - b)) {
      const row = comparison.paragraphs[index] ?? agentFail("invalid_record");
      if (index > merged.length)
        agentFail("branch_structure_requires_complete_selection");
      merged[index] = row.candidate;
    }
    const text = merged.join("\n\n");
    if (!text.trim()) agentFail("invalid_record");
    const all = this.materials.list().artifacts;
    const derivedFromCandidateIds = [
      ...new Set(
        [
          ...branch.materials.map(
            (m) =>
              all
                .find((a) => a.id === m.artifactId)
                ?.revisions.find((r) => r.id === m.revisionId)?.managedMaterial
                ?.candidateId,
          ),
          all
            .find((a) => a.id === branch.artifactId)
            ?.revisions.find((r) => r.id === comparison.current.revisionId)
            ?.managedMaterial?.candidateId,
        ].filter((id): id is string => !!id),
      ),
    ];
    return {
      prior: null,
      branch,
      key,
      inputHash,
      input: v,
      text,
      currentRevisionId: comparison.current.revisionId,
      derivedFromCandidateIds,
    };
  }
  link(branchId: string, adoption: BranchAdoption) {
    const b = this.get(branchId);
    if (b.adoptions.some((a) => a.key === adoption.key)) return b;
    return this.save({ ...b, adoptions: [...b.adoptions, adoption] });
  }
  abandon(input: unknown) {
    const v = kernelRecord(input, ["branchId", "expectedRevision", "reason"]);
    agentId(v.branchId);
    kernelInteger(v.expectedRevision);
    kernelText(v.reason, 4096);
    const b = this.get(v.branchId);
    if (b.revision !== v.expectedRevision) agentFail("stale_revision");
    if (b.status !== "open") agentFail("illegal_transition");
    const affectedCandidateIds = this.runs.repository
      .records(b.runId, "candidate")
      .map((c) => c.id);
    return {
      branch: this.save({ ...b, status: "abandoned" }),
      affectedCandidateIds,
      retainedReceiptIds: this.adoptions(b).flatMap((a) =>
        a.receiptId ? [a.receiptId] : [],
      ),
    };
  }
}
