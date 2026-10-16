import {
  agentFail,
  agentId,
  kernelHash,
  kernelRecord,
  parseMaterialSourceRef,
  parseScreeningRules,
  screeningRuleImpact,
  type AgentRun,
  type MaterialSourceRef,
} from "@sestina/research";
import {
  ContinuityRepository,
  readKernelSnapshot,
} from "@sestina/research-store";
import type { StorageDatabase } from "@sestina/storage";
import { KernelRuns } from "./kernel-runs.js";
import { KernelMaterials } from "./kernel-materials.js";
import { projectMemory } from "./kernel-memory.js";
import { KernelBranches } from "./kernel-branches.js";
import { dependencyCycles } from "./kernel-dependencies.js";
import { KernelClaimImpact, type ClaimImpactItem } from "./kernel-claim-impact.js";

type ImpactStatus =
  "stale" | "blocked" | "needs_review" | "reusable" | "unknown";
export interface ImpactItem {
  key: string;
  kind: "candidate" | "memory" | "branch" | "claim";
  runId: string;
  candidateId: string;
  name: string;
  status: ImpactStatus;
  reasons: string[];
  sources: MaterialSourceRef[];
  reusedFrom: { runId: string; candidateId: string } | null;
  requiredPermissions: string[];
  reviewIds: string[];
  receiptIds: string[];
  identityHash: string;
}
/** Rebuilt from durable source/operation facts; never a semantic truth graph. */
export class KernelImpact {
  private readonly runs: KernelRuns;
  private readonly materials: KernelMaterials;
  private readonly repository: ContinuityRepository;
  constructor(
    private readonly db: StorageDatabase,
    readonly projectId: string,
  ) {
    this.runs = new KernelRuns(db, projectId);
    this.materials = new KernelMaterials(db, projectId);
    this.repository = new ContinuityRepository(db, projectId);
  }
  preview(input: unknown) {
    const v = kernelRecord(input, ["runId"]);
    agentId(v.runId);
    const target = this.runs.read(v.runId),
      items: ImpactItem[] = [],
      artifacts = this.materials.list().artifacts;
    if(target.scope.workflow?.kind==="claim_check")return new KernelClaimImpact(this.db,this.projectId).preview(target);
    const inspect = (
      sources: MaterialSourceRef[],
      origin: AgentRun,
    ): {
      status: ImpactStatus;
      reasons: string[];
      requiredPermissions: string[];
    } => {
      const reasons: string[] = [],
        requiredPermissions: string[] = [];
      let status: ImpactStatus = sources.length ? "reusable" : "unknown";
      const rank: Record<ImpactStatus, number> = {
        reusable: 0,
        unknown: 1,
        needs_review: 2,
        stale: 3,
        blocked: 4,
      };
      const mark = (next: ImpactStatus, reason: string) => {
        if (rank[next] > rank[status]) status = next;
        reasons.push(reason);
      };
      if (!sources.length) reasons.push("explicit_dependencies_missing");
      if (origin.forgotten || target.forgotten)
        mark("blocked", "source_forgotten");
      if (origin.goal !== target.goal)
        mark(
          "needs_review",
          "goal_applicability_changed_semantic_review_required",
        );
      if (
        kernelHash(origin.scope.toolLimits) !==
          kernelHash(target.scope.toolLimits) ||
        origin.scope.provider.model !== target.scope.provider.model
      )
        mark("needs_review", "tool_or_model_identity_changed");
      if (
        kernelHash(origin.scope.context?.constraints ?? []) !==
        kernelHash(target.scope.context?.constraints ?? [])
      )
        mark("needs_review", "accepted_constraints_changed");
      const snapshot = readKernelSnapshot(this.db, this.projectId);
      for (const ref of target.scope.context?.constraints ?? []) {
        const object = snapshot.state.objects.find(
          (o) => o.kind === ref.kind && o.id === ref.id,
        );
        if (
          object?.version !== ref.version ||
          kernelHash(object.data) !== ref.contentHash
        )
          mark("needs_review", "accepted_constraint_no_longer_current");
      }
      if (
        origin.scope.collaboration?.mode === "independent" ||
        target.scope.collaboration?.mode === "independent"
      )
        mark(
          "needs_review",
          "independent_first_round_cannot_reuse_conclusions",
        );
      const before = origin.scope.workflow,
        after = target.scope.workflow;
      if (before?.kind !== after?.kind)
        mark("needs_review", "method_family_changed");
      else if (before?.kind === "screening" && after?.kind === "screening") {
        if (
          !screeningRuleImpact(
            parseScreeningRules(before.config.rules),
            parseScreeningRules(after.config.rules),
          ).reuseAllowed
        )
          mark(
            "stale",
            "screening_rules_changed_all_selected_materials_require_rescreening",
          );
      } else if (before && after) {
        const identity = (config: Record<string, unknown>) =>
          Object.fromEntries(
            Object.entries(config).filter(
              ([k]) => k !== "sourceKey" && k !== "document",
            ),
          );
        if (
          kernelHash(identity(before.config)) !==
          kernelHash(identity(after.config))
        )
          mark("stale", "method_parameters_or_mapping_changed");
      }
      for (const source of sources) {
        try {
          const artifact = artifacts.find((a) => a.id === source.artifactId);
          if (!artifact?.activeRevisionId || artifact.tombstone) {
            mark("blocked", "source_forgotten_or_missing");
            continue;
          }
          const old = this.materials.read({
            artifactId: source.artifactId,
            revisionId: source.revisionId,
            fragmentId: source.fragmentId,
          });
          const current = this.materials.read({
            artifactId: artifact.id,
            revisionId: artifact.activeRevisionId,
          });
          if (kernelHash(old.sourceRef) !== kernelHash(source)) {
            mark("blocked", "source_identity_unproven");
            continue;
          }
          if (
            artifact.activeRevisionId !== source.revisionId ||
            current.material.parsed.digest !== source.digest
          )
            mark("stale", `source_revision_changed:${source.artifactId}`);
          if (old.material.parser !== current.material.parser)
            mark("stale", "parser_version_changed");
          if (source.permissionVersion !== current.material.privacyVersion)
            mark("blocked", "privacy_permission_changed");
          const permission = target.scope.materials.find(
            (m) =>
              m.artifactId === artifact.id &&
              m.revisionId === artifact.activeRevisionId,
          );
          if (!permission) {
            requiredPermissions.push(
              `material:${artifact.id}:${artifact.activeRevisionId}`,
            );
            mark("needs_review", "current_source_requires_authorization");
          } else if (
            permission.permissionVersion !== current.material.privacyVersion ||
            permission.contentHash !== current.material.parsed.digest
          ) {
            mark("blocked", "target_scope_stale");
          } else if (
            artifact.activeRevisionId === source.revisionId &&
            !permission.fragmentIds.includes(source.fragmentId)
          ) {
            requiredPermissions.push(`fragment:${source.fragmentId}`);
            mark("needs_review", "fragment_requires_authorization");
          }
        } catch {
          mark("blocked", "source_unavailable");
        }
      }
      if (status === "reusable")
        reasons.push(
          "input_digest_parser_method_goal_and_current_permission_match",
        );
      return {
        status,
        reasons: [...new Set(reasons)],
        requiredPermissions: [...new Set(requiredPermissions)],
      };
    };
    for (const origin of this.runs.list())
      for (const c of this.runs.repository.records(origin.id, "candidate")) {
        const sources = (c.payload.sources as unknown[]).map(
            parseMaterialSourceRef,
          ),
          result = inspect(sources, origin),
          reviewIds = [
            ...new Set(
              [
                c.payload.reviewId,
                ...Object.values(
                  (c.payload.reviewSelections as
                    Record<string, string> | undefined) ?? {},
                ),
              ].filter((s): s is string => typeof s === "string"),
            ),
          ];
        if (c.payload.status !== "indexed") {
          result.status = "blocked";
          result.reasons.push("candidate_unavailable");
        }
        if (c.goalRevision !== origin.goalRevision) {
          if (result.status !== "blocked") result.status = "needs_review";
          result.reasons.push("origin_direction_changed");
        }
        if (origin.scope.workflow?.kind === "analysis") {
          const job = this.runs.repository
              .records(origin.id, "attempt")
              .find(
                (a) =>
                  (a.payload.input as { name?: string } | null)?.name ===
                  "analysis_job",
              ),
            manifest = (
              job?.payload.result as {
                manifest?: {
                  status: string;
                  identity: {
                    inputs: { parser: string }[];
                    backend: string;
                    method: unknown;
                  };
                  executionIdentity: string;
                };
              } | null
            )?.manifest;
          if (manifest?.status !== "completed") {
            if (result.status !== "blocked") result.status = "unknown";
            result.reasons.push("analysis_execution_not_proven");
          } else if (
            manifest.identity.backend !== "sestina-fixed-statistics/1.0.0"
          ) {
            if (result.status === "reusable") result.status = "needs_review";
            result.reasons.push("tool_version_changed");
          }
        }
        const receiptIds = reviewIds.flatMap((id) => {
          const row = this.db.get<{ data: string }>(
            "SELECT data FROM research_reviews WHERE project_id=? AND review_id=?",
            this.projectId,
            id,
          );
          const receipt = row
            ? (
                JSON.parse(row.data) as {
                  terminalOutcome?: { receiptId?: string };
                }
              ).terminalOutcome?.receiptId
            : undefined;
          return receipt ? [receipt] : [];
        });
        items.push({
          key: `candidate:${origin.id}:${c.id}`,
          kind: "candidate",
          runId: origin.id,
          candidateId: c.id,
          name: String(c.payload.name),
          ...result,
          sources,
          reusedFrom:
            result.status === "reusable"
              ? { runId: origin.id, candidateId: c.id }
              : null,
          reviewIds,
          receiptIds,
          identityHash: kernelHash({
            sources,
            workflow: origin.scope.workflow ?? null,
            goal: origin.goal,
            digest: c.payload.digest,
          }),
        });
      }
    for (const p of projectMemory(
      readKernelSnapshot(this.db, this.projectId),
      new Date().toISOString(),
    )) {
      const m = p.item,
        sources = m.state !== "forgotten" ? (m.origin?.sources ?? []) : [];
      let result: {
        status: ImpactStatus;
        reasons: string[];
        requiredPermissions: string[];
      } = {
        status: "unknown",
        reasons: ["explicit_dependencies_missing"],
        requiredPermissions: [],
      };
      if (m.state === "forgotten")
        result = {
          status: "blocked",
          reasons: ["memory_forgotten"],
          requiredPermissions: [],
        };
      else if (m.origin)
        result = inspect(sources, this.runs.read(m.origin.runId));
      if (!p.recallEligible && result.status === "reusable")
        result = {
          ...result,
          status: "needs_review",
          reasons: [...result.reasons, p.reason],
        };
      items.push({
        key: `memory:${m.id}`,
        kind: "memory",
        runId: target.id,
        candidateId: m.id,
        name: m.id,
        ...result,
        sources,
        reusedFrom: null,
        reviewIds: [],
        receiptIds: [],
        identityHash: kernelHash({ id: m.id, version: m.version }),
      });
    }
    const branches = new KernelBranches(this.db, this.projectId);
    for (const b of branches.list().branches) {
      const origin = this.runs.read(b.runId),
        sources = this.runs.repository
          .records(origin.id, "candidate")
          .filter((c) => c.goalRevision === b.goalRevision)
          .flatMap((c) =>
            (c.payload.sources as unknown[]).map(parseMaterialSourceRef),
          );
      const result = inspect(sources, origin);
      if (b.status === "forgotten") {
        result.status = "blocked";
        result.reasons.push("branch_forgotten");
      }
      items.push({
        key: `branch:${b.id}`,
        kind: "branch",
        runId: b.runId,
        candidateId: b.id,
        name: b.name,
        ...result,
        sources,
        reusedFrom: null,
        reviewIds: b.adoptions.map((a) => a.reviewId),
        receiptIds: branches
          .adoptions(b)
          .flatMap((a) => (a.receiptId ? [a.receiptId] : [])),
        identityHash: kernelHash({
          id: b.id,
          base: b.baseRevisionId,
          goal: b.goalRevision,
        }),
      });
    }
    const edges = new Map<string, string[]>();
    for (const artifact of artifacts)
      for (const revision of artifact.revisions) {
        const material = revision.managedMaterial;
        if (material) {
          edges.set(`revision:${revision.id}`, [
            `material:${material.candidateId}`,
          ]);
          edges.set(
            `material:${material.candidateId}`,
            (material.derivedFromCandidateIds ?? []).map(
              (id) => `material:${id}`,
            ),
          );
        }
      }
    for (const item of items)
      edges.set(
        item.key,
        item.sources.map((s) => `revision:${s.revisionId}`),
      );
    const cycles = dependencyCycles(edges),
      cyclic = new Set(cycles.flat());
    const reachesCycle = (node: string, seen = new Set<string>()): boolean => {
      if (cyclic.has(node)) return true;
      if (seen.has(node)) return false;
      seen.add(node);
      return (edges.get(node) ?? []).some((next) => reachesCycle(next, seen));
    };
    for (const item of items)
      if (reachesCycle(item.key)) {
        item.status = "blocked";
        item.reusedFrom = null;
        item.reasons.push("structural_dependency_cycle");
      }
    const summary: Record<ImpactStatus, number> = {
      stale: 0,
      blocked: 0,
      needs_review: 0,
      reusable: 0,
      unknown: 0,
    };
    for (const item of items) summary[item.status]++;
    const planHash = kernelHash({
      goal: target.goal,
      scope: target.scope,
      items,
    });
    return {
      planHash,
      eventId: `impact:${planHash}`,
      targetRunId: target.id,
      items,
      summary,
      automaticExecution: false as const,
      cycles,
      indexStatus: "rebuilt" as const,
    };
  }
  prepare(input: unknown) {
    const v = kernelRecord(input, [
      "runId",
      "planHash",
      "selectedKeys",
      "requestId",
    ]);
    agentId(v.runId);
    agentId(v.requestId);
    if (
      !Array.isArray(v.selectedKeys) ||
      !v.selectedKeys.length ||
      v.selectedKeys.length > 128 ||
      new Set(v.selectedKeys).size !== v.selectedKeys.length
    )
      agentFail("invalid_record");
    const inputHash = kernelHash(v),
      id = `impact:${kernelHash({ requestId: v.requestId, projectId: this.projectId }).slice(0, 32)}`,
      prior = this.repository.list("impact").find((p) => p.id === id);
    if (prior) {
      if (prior.payload.inputHash !== inputHash)
        agentFail("idempotency_conflict");
      const run = this.runs.read(String(prior.payload.runId));
      if (run.forgotten) agentFail("source_forgotten");
      return { planId: id, runId: run.id, scope: run.scope };
    }
    const duplicate = this.repository
      .list("impact")
      .find(
        (p) =>
          p.payload.targetRunId === v.runId &&
          p.payload.planHash === v.planHash &&
          kernelHash([...(p.payload.selectedKeys as string[])].sort()) ===
            kernelHash([...(v.selectedKeys as string[])].sort()),
      );
    if (duplicate) {
      const run = this.runs.read(String(duplicate.payload.runId));
      if (run.forgotten) agentFail("source_forgotten");
      return { planId: duplicate.id, runId: run.id, scope: run.scope };
    }
    const plan = this.preview({ runId: v.runId });
    if (v.planHash !== plan.planHash) agentFail("stale_impact_plan");
    const selected = v.selectedKeys.map(
      (key) =>
        plan.items.find((i) => i.key === key) ?? agentFail("relation_mismatch"),
    );
    const claimTarget=this.runs.read(v.runId);
    const claimScope=claimTarget.scope.workflow?.kind==="claim_check"
      ? new KernelClaimImpact(this.db,this.projectId).scope(claimTarget,plan as ReturnType<KernelClaimImpact["preview"]>,selected as ClaimImpactItem[]) : undefined;
    if (
      !claimScope &&
      selected.some(
        (i) =>
          i.kind !== "candidate" ||
          !["stale", "needs_review"].includes(i.status) ||
          i.requiredPermissions.length,
      )
    )
      agentFail("impact_requires_source_or_permission_review");
    const target = this.runs.read(v.runId),
      ids = new Set(
        selected.flatMap((i) => i.sources.map((s) => s.artifactId)),
      );
    let workflow = target.scope.workflow;
    if (workflow?.kind === "claim_check") {
      // Exact claim body mappings remain pinned; source changes never erase them.
      for (const mapping of workflow.config.mappings as { sourceKey: string }[])
        ids.add(mapping.sourceKey.split(":")[0] ?? agentFail("invalid_record"));
    }
    if (workflow?.kind === "screening")
      workflow = {
        ...workflow,
        config: {
          ...workflow.config,
          previousRunId: (selected[0] ?? agentFail("invalid_record")).runId,
        },
      };
    const scope = claimScope ?? {
      ...target.scope,
      ...(workflow ? { workflow } : {}),
      materials: target.scope.materials.filter((m) => ids.has(m.artifactId)),
    };
    const run = this.runs.create({
      requestId: id,
      projectSessionId: target.projectSessionId,
      goal: target.goal,
      scope,
    });
    this.repository.put("impact", id, {
      inputHash,
      eventId: plan.eventId,
      planHash: plan.planHash,
      runId: run.id,
      targetRunId: target.id,
      selectedKeys: v.selectedKeys,
      sourceRunIds: [...new Set(selected.map((i) => i.runId))],
      reusedItems: plan.items
        .filter((i) => i.status === "reusable")
        .map((i) => ({
          key: i.key,
          identityHash: i.identityHash,
          reusedFrom: i.reusedFrom,
        })),
      status: "prepared",
      createdAt: new Date().toISOString(),
    });
    return { planId: id, runId: run.id, scope: run.scope };
  }
}
