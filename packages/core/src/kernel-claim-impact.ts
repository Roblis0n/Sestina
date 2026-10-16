import {
  agentFail,
  kernelHash,
  kernelBytesHash,
  parseClaimMapping,
  parseClaimIncremental,
  parseMaterialSourceRef,
  type AgentFence,
  type AgentRun,
  type ClaimMapping,
  type MaterialSourceRef,
  type WorkflowRow,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelRuns } from "./kernel-runs.js";
import { KernelMaterials } from "./kernel-materials.js";
import { exactUtf8, type ClaimTextDraft } from "./kernel-claim-revisions.js";
import type { ImpactItem } from "./kernel-impact.js";

export interface ClaimDependencies {
  version: string;
  complete: boolean;
  runId: string;
  goalRevision: number;
  grantRevision: number;
  revocationEpoch: number;
  executionHash: string;
  contextHash: string;
  mappings: ClaimMapping[];
  materials: MaterialSourceRef[];
  requestIds: string[];
  requestHashes: string[];
}
type StoredRow = WorkflowRow & {
  document?: ClaimMapping;
  dependencies?: ClaimDependencies;
};
export interface ClaimImpactItem extends ImpactItem {
  kind: "claim";
  rowId: string;
  mapping: ClaimMapping | null;
  rowDigest: string;
  canRecheck: boolean;
}
const exactHash = (v: unknown) => kernelBytesHash(JSON.stringify(v));
function execution(run: AgentRun) {
  return {
    goal: run.goal,
    workflowSchema: run.scope.workflow?.schemaVersion,
    method: "claim_check/1",
    provider: run.scope.provider,
    host: run.scope.host ?? null,
    tools: run.scope.tools,
    toolLimits: run.scope.toolLimits,
    context: run.scope.context ?? null,
    collaboration: run.scope.collaboration ?? null,
  };
}
function contextIdentity(context: ReturnType<KernelRuns["context"]>) {
  return exactHash({
    included: context.included,
    excluded: context.excluded,
    unknowns: context.unknowns,
  });
}
function covers(ranges: { start: number; end: number }[], end: number) {
  let at = 0;
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (r.start > at) break;
    at = Math.max(at, r.end);
  }
  return at >= end;
}
/** Server-observed dependency closure includes the ENTIRE shared request context,
 * not just citations or the model's claims about relevance. Old blobs stay unknown. */
export function recordClaimDependencies(
  runs: KernelRuns,
  f: AgentFence,
): ClaimDependencies {
  const run = runs.assertFence(f),
    scope = runs.scopeFor(f),
    w = scope.workflow ?? agentFail("invalid_record");
  const attempts = runs.repository
    .records(run.id, "attempt")
    .filter(
      (a) =>
        a.goalRevision === f.goalRevision &&
        a.taskId === f.taskId &&
        a.agentId === f.agentId &&
        a.payload.type === "provider" &&
        ["settled", "response_received"].includes(String(a.payload.state)) &&
        a.payload.stale === false,
    );
  const last = attempts.at(-1),
    input = last?.payload.input as
      | { body?: string; contextBundle?: ReturnType<KernelRuns["context"]> }
      | undefined;
  const ranges = new Map<string, { start: number; end: number }[]>();
  if (input?.body) {
    const body = JSON.parse(input.body) as {
      messages?: { role: string; content: string }[];
    };
    for (const message of body.messages ?? [])
      if (message.role === "tool") {
        try {
          const p = JSON.parse(message.content) as {
            sourceKey?: string;
            offset?: number;
            text?: string;
          };
          if (
            p.sourceKey &&
            typeof p.offset === "number" &&
            typeof p.text === "string"
          ) {
            const list = ranges.get(p.sourceKey) ?? [];
            list.push({ start: p.offset, end: p.offset + p.text.length });
            ranges.set(p.sourceKey, list);
          }
        } catch {
          /* Non-source tool output grants no read coverage. */
        }
      }
  }
  let complete = Boolean(last && input?.contextBundle) && !scope.collaboration;
  const materials: MaterialSourceRef[] = [];
  for (const m of scope.materials)
    for (const fragmentId of m.fragmentIds) {
      const p = runs.source(f, m.artifactId, m.revisionId, fragmentId);
      materials.push(parseMaterialSourceRef(p.sourceRef));
      if (
        !covers(
          ranges.get(`${m.artifactId}:${m.revisionId}:${fragmentId}`) ?? [],
          p.totalCharacters,
        )
      )
        complete = false;
    }
  return {
    version: "claim-context/1",
    complete,
    runId: run.id,
    goalRevision: run.goalRevision,
    grantRevision: run.grantRevision,
    revocationEpoch: run.revocationEpoch,
    executionHash: exactHash(execution(run)),
    contextHash: input?.contextBundle
      ? contextIdentity(input.contextBundle)
      : "",
    mappings: (w.config.mappings as unknown[]).map(parseClaimMapping),
    materials,
    requestIds: attempts.map((a) => a.id),
    requestHashes: attempts.map((a) => String(a.payload.inputHash)),
  };
}
function occurrences(text: string, quote: string) {
  const positions: number[] = [];
  for (let start = 0; start <= text.length;) {
    const at = text.indexOf(quote, start);
    if (at < 0) break;
    positions.push(at);
    if (positions.length > 1) break;
    start = at + 1;
  }
  return positions;
}
function currentSource(materials: KernelMaterials, artifactId: string) {
  const a = materials.list().artifacts.find((a) => a.id === artifactId);
  if (!a || a.tombstone || !a.activeRevisionId) agentFail("source_forgotten");
  return {
    artifact: a,
    source: materials.read({ artifactId, revisionId: a.activeRevisionId }),
  };
}
/** Verified revision edits take precedence; external imports need unique exact
 * context. There is deliberately no fuzzy or normalized string matching. */
export function relocateClaim(
  materials: KernelMaterials,
  mapping: ClaimMapping,
) {
  const [artifactId = "", revisionId = "", fragmentId = ""] =
      mapping.sourceKey.split(":"),
    old = materials.read({ artifactId, revisionId, fragmentId }),
    current = currentSource(materials, artifactId);
  if (old.text.slice(mapping.start, mapping.end) !== mapping.claim)
    agentFail("quote_mismatch");
  if (current.artifact.activeRevisionId === revisionId)
    return { mapping, changed: false, contextChanged: false };
  const fragment =
    old.fragments.find((f) => f.id === fragmentId) ??
    agentFail("source_missing");
  let start = fragment.locator.start + mapping.start,
    end = fragment.locator.start + mapping.end,
    claim = mapping.claim,
    changed = false;
  const chain = [];
  let revision = current.artifact.revisions.find(
    (r) => r.id === current.artifact.activeRevisionId,
  );
  while (revision && revision.id !== revisionId) {
    chain.unshift(revision);
    revision = current.artifact.revisions.find(
      (r) => r.id === revision?.parentRevisionId,
    );
  }
  let exact =
    Boolean(revision) && chain.every((r) => r.managedMaterial?.textRevision);
  if (exact)
    for (const r of chain) {
      const binding =
          r.managedMaterial?.textRevision ?? agentFail("source_missing"),
        draft = JSON.parse(
          materials.read({ candidateId: binding.draftCandidateId }).text,
        ) as ClaimTextDraft;
      if (
        binding.artifactId !== artifactId ||
        binding.baseRevisionId !== r.parentRevisionId ||
        draft.revisionId !== binding.baseRevisionId ||
        draft.projectId !== materials.projectId
      )
        agentFail("revision_binding_mismatch");
      const before = exactUtf8(materials, artifactId, binding.baseRevisionId),
        after = exactUtf8(materials, artifactId, r.id);
      let delta = 0,
        matched = false;
      for (const edit of draft.edits
        .filter((e) => e.selected)
        .sort((a, b) => a.start - b.start)) {
        const s = edit.start - before.bom,
          e = edit.end - before.bom;
        if (e <= start) delta += edit.replacement.length - edit.original.length;
        else if (s >= end) continue;
        else if (s === start && e === end) {
          start += delta;
          end = start + edit.replacement.length;
          claim = edit.replacement;
          changed = true;
          matched = true;
          break;
        } else {
          exact = false;
          break;
        }
      }
      if (!exact) break;
      if (!matched) {
        start += delta;
        end += delta;
      }
      if (after.text.slice(start, end) !== claim) {
        exact = false;
        break;
      }
    }
  let contextChanged = false;
  if (!exact) {
    const matches = occurrences(current.source.text, old.text);
    if (matches.length === 1) {
      const position = matches[0] ?? agentFail("source_missing");
      start = position + mapping.start;
      end = position + mapping.end;
      claim = mapping.claim;
    } else {
      const claims = occurrences(current.source.text, mapping.claim);
      if (claims.length !== 1)
        return { mapping: null, changed: true, contextChanged: true };
      start = claims[0] ?? agentFail("source_missing");
      end = start + mapping.claim.length;
      claim = mapping.claim;
      contextChanged = true;
    }
  }
  const next = current.source.fragments.filter(
    (f) => f.locator.start <= start && f.locator.end >= end,
  );
  if (next.length !== 1 || !claim)
    return { mapping: null, changed: true, contextChanged: true };
  const f = next[0] ?? agentFail("source_missing");
  // Even a mechanically untouched claim must retain the surrounding paragraph.
  if (
    !changed &&
    old.text !== current.source.text.slice(f.locator.start, f.locator.end)
  )
    contextChanged = true;
  return {
    mapping: {
      ...mapping,
      sourceKey: `${artifactId}:${current.artifact.activeRevisionId}:${f.id}`,
      start: start - f.locator.start,
      end: end - f.locator.start,
      claim,
      mappingStatus: contextChanged
        ? ("uncertain" as const)
        : mapping.mappingStatus,
    },
    changed,
    contextChanged,
  };
}
function relocateEvidence(materials: KernelMaterials, key: string) {
  const [artifactId = "", revisionId = "", fragmentId = ""] = key.split(":"),
    current = currentSource(materials, artifactId);
  if (current.artifact.activeRevisionId === revisionId) return key;
  const old = materials.read({ artifactId, revisionId, fragmentId }),
    matches = current.source.fragments.filter(
      (f) =>
        current.source.text.slice(f.locator.start, f.locator.end) === old.text,
    );
  return matches.length === 1
    ? `${artifactId}:${current.artifact.activeRevisionId}:${(matches[0] ?? agentFail("source_missing")).id}`
    : null;
}
export class KernelClaimImpact {
  readonly runs: KernelRuns;
  readonly materials: KernelMaterials;
  constructor(
    db: StorageDatabase,
    readonly projectId: string,
  ) {
    this.runs = new KernelRuns(db, projectId);
    this.materials = new KernelMaterials(db, projectId);
  }
  mappings(run: AgentRun, seen = new Set<string>()): ClaimMapping[] {
    if (seen.has(run.id)) agentFail("structural_dependency_cycle");
    seen.add(run.id);
    const workflow = run.scope.workflow ?? agentFail("workflow_missing");
    const current = (workflow.config.mappings as unknown[]).map(
      parseClaimMapping,
    );
    if (!workflow.config.incremental) return current;
    const inc = parseClaimIncremental(workflow.config.incremental);
    const previous = this.mappings(this.runs.read(inc.originRunId), seen);
    return inc.coverage.map(
      (item) =>
        current.find((m) => m.id === item.rowId) ??
        previous.find((m) => m.id === item.rowId) ??
        agentFail("mapping_uncertain"),
    );
  }
  rows(run: AgentRun) {
    return this.runs.repository
      .records(run.id, "candidate")
      .filter(
        (c) =>
          c.payload.status === "indexed" &&
          String(c.payload.name).endsWith(".json"),
      )
      .flatMap((c) => {
        const value = JSON.parse(this.runs.candidateText(run.id, c.id)) as {
          format?: string;
          result?: { kind?: string; rows: StoredRow[] };
        };
        return value.format === "sestina-workflow-result" &&
          value.result?.kind === "claim_check"
          ? value.result.rows.map((row) => ({ run, c, row }))
          : [];
      });
  }
  inspect(
    target: AgentRun,
    entry: ReturnType<KernelClaimImpact["rows"]>[number],
    targetMapping: ClaimMapping,
  ): ClaimImpactItem {
    const { run: origin, c, row } = entry,
      dep = row.dependencies,
      reasons: string[] = [];
    const outcome: { status: ImpactItem["status"] } = { status: "reusable" };
    let mapping: ClaimMapping | null = null;
    const mark = (next: ImpactItem["status"], reason: string) => {
      const rank = {
        reusable: 0,
        unknown: 1,
        needs_review: 2,
        stale: 3,
        blocked: 4,
      };
      if (rank[next] > rank[outcome.status]) outcome.status = next;
      reasons.push(reason);
    };
    try {
      const relocated = relocateClaim(this.materials, targetMapping);
      mapping = relocated.mapping;
      if (!mapping) mark("needs_review", "claim_location_unresolved");
      else {
        const refs = mapping.sourceKeys.map((key) =>
          relocateEvidence(this.materials, key),
        );
        if (refs.some((k) => k === null)) {
          mapping = { ...mapping, mappingStatus: "uncertain" };
          mark("needs_review", "citation_relation_unresolved");
        } else mapping = { ...mapping, sourceKeys: refs as string[] };
      }
      if (relocated.changed) mark("stale", "claim_text_changed");
      if (relocated.contextChanged)
        mark("needs_review", "claim_context_changed");
      // Known changes remain visible even when the old execution lacks a full
      // dependency certificate. Unknown dependencies are never backfilled.
      for (const key of targetMapping.sourceKeys) {
        const [artifactId = "", revisionId = ""] = key.split(":");
        if (
          currentSource(this.materials, artifactId).artifact
            .activeRevisionId !== revisionId
        )
          mark("stale", `source_revision_changed:${artifactId}`);
      }
      if (
        origin.forgotten ||
        target.forgotten ||
        c.payload.status !== "indexed"
      )
        mark("blocked", "source_forgotten");
      if (c.goalRevision !== origin.goalRevision)
        mark("needs_review", "origin_direction_changed");
      if (!dep?.complete || dep.version !== "claim-context/1")
        mark("unknown", "explicit_dependencies_missing");
      else {
        if (
          dep.runId !== origin.id ||
          dep.goalRevision !== c.goalRevision ||
          dep.grantRevision !== c.grantRevision ||
          dep.grantRevision !== origin.grantRevision ||
          dep.revocationEpoch !== origin.revocationEpoch
        )
          mark("blocked", "execution_permission_changed");
        if (dep.executionHash !== exactHash(execution(target)))
          mark("needs_review", "method_goal_or_execution_changed");
        if (dep.contextHash !== contextIdentity(this.runs.context(target.id)))
          mark("needs_review", "accepted_constraints_changed");
        for (const [i, id] of dep.requestIds.entries()) {
          const a = this.runs.repository.record(origin.id, "attempt", id);
          if (
            !a ||
            a.payload.inputHash !== dep.requestHashes[i] ||
            !["settled", "response_received"].includes(String(a.payload.state))
          )
            mark("blocked", "execution_identity_unproven");
        }
        for (const ref of dep.materials) {
          const current = currentSource(this.materials, ref.artifactId),
            old = this.materials.read({
              artifactId: ref.artifactId,
              revisionId: ref.revisionId,
              fragmentId: ref.fragmentId,
            });
          if (
            kernelHash(old.sourceRef) !== kernelHash(ref) ||
            current.source.material.privacyVersion !== ref.permissionVersion
          ) {
            mark("blocked", "privacy_permission_changed");
            continue;
          }
          if (current.source.material.parser !== old.material.parser)
            mark("stale", "parser_version_changed");
          if (ref.artifactId === targetMapping.sourceKey.split(":")[0]) {
            const key = relocateEvidence(
              this.materials,
              `${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`,
            );
            if (!key) mark("stale", "shared_document_context_changed");
          } else if (current.artifact.activeRevisionId !== ref.revisionId)
            mark("stale", `source_revision_changed:${ref.artifactId}`);
        }
        for (const prior of dep.mappings) {
          const mapped = relocateClaim(this.materials, prior);
          if (!mapped.mapping || mapped.changed || mapped.contextChanged)
            mark("stale", "shared_request_mapping_changed");
        }
      }
      if (!row.document) mark("unknown", "explicit_dependencies_missing");
      else {
        const prior = relocateClaim(this.materials, row.document).mapping;
        const priorSources = prior?.sourceKeys.map((key) =>
          relocateEvidence(this.materials, key),
        );
        if (
          !prior ||
          !priorSources ||
          priorSources.some((key) => key === null) ||
          exactHash({ ...prior, sourceKeys: [...priorSources].sort() }) !==
            exactHash(
              mapping
                ? { ...mapping, sourceKeys: [...mapping.sourceKeys].sort() }
                : null,
            )
        )
          mark("needs_review", "mapping_identity_changed");
      }
      if (mapping?.mappingStatus !== "confirmed")
        mark("needs_review", "mapping_confirmation_required");
    } catch {
      mark("blocked", "source_unavailable");
    }
    const status = outcome.status;
    if (status === "reusable")
      reasons.push("complete_observed_context_and_dependencies_match");
    const rowDigest = exactHash(row),
      sources = dep?.materials ?? (c.payload.sources as MaterialSourceRef[]);
    return {
      key: `claim:${origin.id}:${c.id}:${row.id}`,
      kind: "claim",
      rowId: row.id,
      runId: origin.id,
      candidateId: c.id,
      name: targetMapping.claim,
      status,
      reasons: [...new Set(reasons)],
      sources,
      reusedFrom:
        status === "reusable" ? { runId: origin.id, candidateId: c.id } : null,
      requiredPermissions: [],
      reviewIds: [],
      receiptIds: [],
      identityHash: exactHash({
        rowDigest,
        mapping,
        status,
        reasons,
        execution: execution(target),
      }),
      rowDigest,
      mapping,
      canRecheck:
        !!mapping &&
        mapping.mappingStatus === "confirmed" &&
        status !== "blocked",
    };
  }
  preview(target: AgentRun) {
    const mappings = this.mappings(target),
      origins = this.runs
        .list()
        .filter((r) => !r.forgotten && r.scope.workflow?.kind === "claim_check")
        .reverse(),
      rows = origins.flatMap((r) => this.rows(r));
    const items = mappings.map((mapping) => {
      const candidates = rows.filter(
        (e) =>
          e.row.id === mapping.id &&
          e.row.document?.sourceKey.split(":")[0] ===
            mapping.sourceKey.split(":")[0],
      );
      const inspected = candidates.map((e) => this.inspect(target, e, mapping));
      // Prefer proven reusable evidence; otherwise the newest actual row, never fabricate one.
      return (
        inspected.findLast((i) => i.status === "reusable") ??
        inspected.at(-1) ?? {
          key: `claim:${target.id}:missing:${mapping.id}`,
          kind: "claim" as const,
          rowId: mapping.id,
          runId: target.id,
          candidateId: "missing",
          name: mapping.claim,
          status: "unknown" as const,
          reasons: ["explicit_dependencies_missing"],
          sources: [],
          reusedFrom: null,
          requiredPermissions: [],
          reviewIds: [],
          receiptIds: [],
          identityHash: exactHash(mapping),
          rowDigest: exactHash(null),
          mapping: relocateClaim(this.materials, mapping).mapping,
          canRecheck:
            relocateClaim(this.materials, mapping).mapping?.mappingStatus ===
            "confirmed",
        }
      );
    });
    const summary = {
      stale: 0,
      blocked: 0,
      needs_review: 0,
      reusable: 0,
      unknown: 0,
    };
    for (const i of items) summary[i.status]++;
    const planHash = exactHash({
      target: target.id,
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
      cycles: [] as string[][],
      indexStatus: "rebuilt" as const,
    };
  }
  scope(
    target: AgentRun,
    plan: ReturnType<KernelClaimImpact["preview"]>,
    selected: ClaimImpactItem[],
  ) {
    if (selected.some((i) => i.status !== "reusable" && !i.canRecheck))
      agentFail("impact_requires_mapping_review");
    const mappings = selected
        .filter((i) => i.status !== "reusable")
        .map((i) => i.mapping ?? agentFail("mapping_uncertain")),
      keys = [
        ...new Set(mappings.flatMap((m) => [m.sourceKey, ...m.sourceKeys])),
      ];
    const available = new Map(
      target.scope.materials.map((m) => [m.artifactId, m]),
    );
    // Preserve the observed/shared material closure. A narrower mapping list is
    // not evidence that other previously exposed context became irrelevant.
    for (const item of selected.filter((i) => i.status !== "reusable")) {
      const origin = this.runs.read(item.runId);
      for (const material of origin.scope.materials) {
        if (!available.has(material.artifactId))
          available.set(material.artifactId, material);
        const current = currentSource(this.materials, material.artifactId);
        const fragments =
          current.artifact.activeRevisionId === material.revisionId
            ? material.fragmentIds
            : current.source.fragments.map((f) => f.id);
        for (const fragmentId of fragments) {
          const key = `${material.artifactId}:${current.artifact.activeRevisionId}:${fragmentId}`;
          if (!keys.includes(key)) keys.push(key);
        }
      }
    }
    const materials = [...available.values()].flatMap((old) => {
      const needed = keys.filter((k) => k.startsWith(`${old.artifactId}:`));
      if (!needed.length) return [];
      const current = currentSource(this.materials, old.artifactId),
        fragments = needed.map((k) => k.split(":")[2] ?? "");
      return [
        {
          ...old,
          revisionId:
            current.artifact.activeRevisionId ?? agentFail("source_missing"),
          contentHash: current.source.material.parsed.digest,
          permissionVersion: current.source.material.privacyVersion,
          fragmentIds: [...new Set(fragments)],
        },
      ];
    });
    if (
      keys.some(
        (k) =>
          !materials.some(
            (m) =>
              k.startsWith(`${m.artifactId}:${m.revisionId}:`) &&
              m.fragmentIds.includes(k.split(":")[2] ?? ""),
          ),
      )
    )
      agentFail("permission_denied");
    const document =
      mappings[0]?.sourceKey ??
      selected[0]?.mapping?.sourceKey ??
      agentFail("mapping_uncertain");
    return {
      ...target.scope,
      materials,
      workflow: {
        ...(target.scope.workflow ?? agentFail("workflow_missing")),
        config: {
          document,
          mappings,
          incremental: {
            originRunId: target.id,
            planHash: plan.planHash,
            selected: selected.map((i) => ({
              rowId: i.rowId,
              runId: i.runId,
              candidateId: i.candidateId,
              rowDigest: i.rowDigest,
              bindingHash: i.identityHash,
              mode: i.status === "reusable" ? "reuse" : "recheck",
            })),
            coverage: plan.items.map((i) => ({
              rowId: i.rowId,
              status: i.status,
            })),
          },
        },
      },
    };
  }
  reused(run: AgentRun) {
    if (
      run.scope.workflow?.kind !== "claim_check" ||
      !run.scope.workflow.config.incremental
    )
      return [];
    const inc = parseClaimIncremental(run.scope.workflow.config.incremental),
      target = this.runs.read(inc.originRunId);
    return inc.selected
      .filter((s) => s.mode === "reuse")
      .map((s) => {
        if (exactHash(execution(run)) !== exactHash(execution(target)))
          return {
            rowId: s.rowId,
            status: "pending_recheck" as const,
            reason: "reuse_binding_changed",
          };
        const origin = this.runs.read(s.runId);
        if (origin.forgotten)
          return {
            rowId: s.rowId,
            status: "pending_recheck" as const,
            reason: "source_forgotten",
          };
        const entry = this.rows(origin).find(
            (e) => e.c.id === s.candidateId && e.row.id === s.rowId,
          ),
          mapping = this.mappings(target).find((m) => m.id === s.rowId);
        if (!entry || !mapping)
          return {
            rowId: s.rowId,
            status: "pending_recheck" as const,
            reason: "source_unavailable",
          };
        const inspected = this.inspect(target, entry, mapping);
        if (
          inspected.status !== "reusable" ||
          inspected.rowDigest !== s.rowDigest ||
          inspected.identityHash !== s.bindingHash
        )
          return {
            rowId: s.rowId,
            status: "pending_recheck" as const,
            reason: "reuse_binding_changed",
          };
        return {
          rowId: s.rowId,
          status: "historical_reuse" as const,
          reason: "complete_observed_context_and_dependencies_match",
          runId: s.runId,
          candidateId: s.candidateId,
          row: entry.row,
        };
      });
  }
}
