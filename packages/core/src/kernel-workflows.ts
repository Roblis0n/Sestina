import {
  agentFail,
  agentId,
  agentInt,
  kernelHash,
  kernelRecord,
  kernelText,
  parseClaimMapping,
  parseScreeningRules,
  parseWorkflowResult,
  screeningRuleImpact,
  type AgentFence,
  type AgentRecord,
  type AgentRun,
  type WorkflowRow,
  type WorkflowInput,
  type MaterialSourceRef,
  parseMaterialSourceRef,
  parseOpinionDecompositionOutput,
  parseStoredOpinionReplyOutput,
  opinionTaskAuthorContext,
  parseDesignDraftPayload,
  parseManuscriptDraftConfig,
  parseManuscriptDraftPayload,
} from "@sestina/research";
import type { KernelRuns } from "./kernel-runs.js";
import { recordClaimDependencies } from "./kernel-claim-impact.js";
import { normalizeLiteratureResult } from "./kernel-literature.js";
import { normalizeResultsDraftResult, verifyOpinionReplyResultReads, verifyManuscriptDraftResultReads } from "./kernel-results.js";
import { normalizeOpinionWorkflowResult } from "./kernel-opinions.js";
import { verifyOlsSourceSnapshot } from "./kernel-analysis-source-proof.js";
import { parseClaimIncremental } from "@sestina/research";
import {
  createAnalysisExecutionManifest,
  createAnalysisPythonScript,
  approvedAnalysisCode,
  kernelBytesHash,
  parseAnalysisMethod,
  parseAnalysisPreparationCommitment,
  olsCommonSampleRule,
  type AnalysisExecutionManifest,
  type AnalysisStatistics,
} from "@sestina/research";

export function sourceKey(ref: {
  artifactId: string;
  revisionId: string;
  fragmentId: string;
}) {
  return `${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}`;
}
function resultOf(
  runs: KernelRuns,
  runId: string,
  c: AgentRecord,
): Record<string, unknown> | null {
  if (
    !String(c.payload.name).endsWith(".json") ||
    c.payload.status !== "indexed"
  )
    return null;
  const value = JSON.parse(runs.candidateText(runId, c.id)) as Record<
    string,
    unknown
  > | null;
  return value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    value.format === "sestina-workflow-result"
    ? value
    : null;
}
export function workflowReads(runs: KernelRuns, f: AgentFence) {
  const ranges = new Map<string, { start: number; end: number }[]>();
  for (const a of runs.repository.records(f.runId, "attempt")) {
    if (
      a.goalRevision !== f.goalRevision ||
      a.taskId !== f.taskId ||
      a.agentId !== f.agentId ||
      !["settled", "response_received"].includes(String(a.payload.state))
    )
      continue;
    const input = a.payload.input as {
      name?: string;
      arguments?: Record<string, unknown>;
    } | null;
    if (input?.name !== "read_source") continue;
    const output = a.payload.result as { text?: string } | null;
    if (typeof output?.text !== "string") continue;
    const page = JSON.parse(output.text) as {
      sourceKey: string;
      offset: number;
      text: string;
    };
    if (typeof page.sourceKey !== "string" || typeof page.text !== "string")
      continue;
    const list = ranges.get(page.sourceKey) ?? [];
    list.push({ start: page.offset, end: page.offset + page.text.length });
    ranges.set(page.sourceKey, list);
  }
  return ranges;
}
/** Legacy proposals require full fragments. Author excerpts are checked per suggestion. */
export function verifyOpinionWorkflowSourceReads(runs: KernelRuns, f: AgentFence, candidateId?: string) {
  const run = runs.assertFence(f), workflow = run.scope.workflow;
  if (!workflow || !["opinion_decompose", "opinion_reply"].includes(workflow.kind)) agentFail("permission_denied");
  const scope = runs.scopeFor(f), required: MaterialSourceRef[] = workflow.kind === "opinion_reply"
    ? (Array.isArray(workflow.config.materialRefs) ? workflow.config.materialRefs as MaterialSourceRef[] : agentFail("source_missing"))
    : scope.materials.flatMap((material) => {
      const revisionId = typeof material.revisionId === "string" ? material.revisionId : agentFail("invalid_record");
      return material.fragmentIds.map((fragmentId) => {
        const source = runs.source(f, material.artifactId, revisionId, fragmentId, 0, 1);
        return parseMaterialSourceRef(source.sourceRef);
      });
    });
  const authorContext = workflow.kind === "opinion_reply" && opinionTaskAuthorContext(workflow.config);
  if (!required.length && !authorContext) agentFail("source_missing");
  const readPage = (ref: MaterialSourceRef, offset: number, limit: number) => runs.source(f, ref.artifactId, ref.revisionId, ref.fragmentId, offset, limit);
  const lengths = new Map<string, number>();
  for (const ref of required) {
    const grant = scope.materials.find((material) => material.artifactId === ref.artifactId && material.revisionId === ref.revisionId);
    if (!grant?.outbound || !grant.fragmentIds.includes(ref.fragmentId)) agentFail("outbound_permission_denied");
    const actual = readPage(ref, 0, 1);
    if (kernelHash(parseMaterialSourceRef(actual.sourceRef)) !== kernelHash(ref)) agentFail("source_changed");
    lengths.set(sourceKey(ref), actual.totalCharacters);
  }
  const attempts = runs.repository.records(run.id, "attempt");
  const cutoff = authorContext ? opinionCandidateSaveAttemptIndex(attempts, candidateId) : attempts.length;
  const ranges = opinionSourceReadCoverage(runs.projectId, f, required, attempts.slice(0, cutoff), readPage);
  if (!authorContext) for (const [key, length] of lengths) {
    if (!covers(ranges.get(key) ?? [], 0, length)) agentFail("source_not_read");
  }
  return ranges;
}

export function opinionCandidateSaveAttemptIndex(attempts: AgentRecord[], candidateId: string | undefined) {
  const index = attempts.findIndex(attempt => `candidate:${String(attempt.payload.requestId)}` === candidateId &&
    (attempt.payload.input as { name?: string } | null)?.name === "save_candidate");
  return index >= 0 ? index : agentFail("result_unproven");
}

export function opinionSourceReadCoverage(projectId: string, f: Omit<AgentFence, "coordinatorId">,
  required: MaterialSourceRef[], attempts: AgentRecord[],
  readPage: (ref: MaterialSourceRef, offset: number, limit: number) => ReturnType<KernelRuns["source"]>) {
  const unique = new Map(required.map(ref => [sourceKey(ref), ref]));
  if (unique.size !== required.length) agentFail("invalid_record");
  const ranges = new Map<string, { start: number; end: number }[]>();
  for (const attempt of attempts) {
    if (attempt.actorKind !== "runtime" || attempt.projectId !== projectId || attempt.runId !== f.runId ||
      attempt.runEpoch !== f.runEpoch || attempt.goalRevision !== f.goalRevision || attempt.grantRevision !== f.grantRevision ||
      attempt.taskId !== f.taskId || attempt.agentId !== f.agentId || attempt.payload.type !== "tool" ||
      !["settled", "response_received"].includes(String(attempt.payload.state))) continue;
    try {
      const input = kernelRecord(attempt.payload.input, ["name", "arguments"]);
      if (input.name !== "read_source") continue;
      const args = kernelRecord(input.arguments, ["artifactId", "revisionId", "fragmentId", "offset", "limit"]),
        ref = unique.get(`${String(args.artifactId)}:${String(args.revisionId)}:${String(args.fragmentId)}`);
      if (!ref) continue;
      const offset = Number(args.offset), limit = Number(args.limit);
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 6000) continue;
      const recordedSources = attempt.payload.sources;
      if (!Array.isArray(recordedSources) || recordedSources.length !== 1 || kernelHash(recordedSources[0]) !== kernelHash(ref)) continue;
      const result = kernelRecord(attempt.payload.result, ["text", "sources", "sourceKey", "progressKey"]),
        page = kernelRecord(JSON.parse(String(result.text)), ["text", "sourceRef", "offset", "nextOffset", "totalCharacters", "outbound", "sourceKey"]),
        actual = readPage(ref, offset, limit), key = sourceKey(ref), start = actual.offset, end = start + actual.text.length;
      if (page.sourceKey !== key || page.sourceRef === undefined || kernelHash(page.sourceRef) !== kernelHash(ref) ||
        kernelHash(actual.sourceRef) !== kernelHash(ref) ||
        result.sourceKey !== key || page.outbound !== true || !actual.outbound || page.offset !== start || page.totalCharacters !== actual.totalCharacters ||
        page.text !== actual.text || page.nextOffset !== actual.nextOffset || end <= start ||
        !Array.isArray(result.sources) || result.sources.length !== 1 || kernelHash(result.sources[0]) !== kernelHash(ref)) continue;
      ranges.set(key, [...(ranges.get(key) ?? []), { start, end }]);
    } catch { /* malformed, stale or unrelated reads cannot establish source use */ }
  }
  return ranges;
}
/** Manuscript writing uses only explicitly selected source fragments, fully
 * read through this Run. The workflow itself may legitimately select none. */
export function verifyManuscriptDraftSourceReads(runs: KernelRuns, f: AgentFence) {
  const run = runs.assertFence(f), workflow = run.scope.workflow;
  if (workflow?.kind !== "manuscript_draft") agentFail("permission_denied");
  const config = parseManuscriptDraftConfig(workflow.config),
    scope = runs.scopeFor(f),
    required = config.selectedSources;
  if (!required.length) return [];
  const unique = new Map(required.map((ref) => [sourceKey(ref), ref]));
  if (unique.size !== required.length) agentFail("invalid_record");
  const totals = new Map<string, number>(),
    ranges = new Map<string, { start: number; end: number }[]>();
  for (const [key, ref] of unique) {
    const grant = scope.materials.find((material) => material.artifactId === ref.artifactId && material.revisionId === ref.revisionId);
    if (!grant?.outbound || !grant.fragmentIds.includes(ref.fragmentId) || grant.contentHash !== ref.digest || grant.permissionVersion !== ref.permissionVersion) agentFail("outbound_permission_denied");
    const actual = runs.source(f, ref.artifactId, ref.revisionId, ref.fragmentId, 0, 1);
    if (kernelHash(actual.sourceRef) !== kernelHash(ref)) agentFail("source_changed");
    totals.set(key, actual.totalCharacters);
  }
  for (const attempt of runs.repository.records(run.id, "attempt")) {
    if (attempt.actorKind !== "runtime" || attempt.projectId !== runs.projectId || attempt.runId !== f.runId || attempt.runEpoch !== f.runEpoch || attempt.goalRevision !== f.goalRevision || attempt.grantRevision !== f.grantRevision || attempt.taskId !== f.taskId || attempt.agentId !== f.agentId || attempt.payload.type !== "tool" || !["settled", "response_received"].includes(String(attempt.payload.state))) continue;
    try {
      const input = kernelRecord(attempt.payload.input, ["name", "arguments"]);
      if (input.name !== "read_source") continue;
      const args = kernelRecord(input.arguments, ["artifactId", "revisionId", "fragmentId", "offset", "limit"]),
        key = `${String(args.artifactId)}:${String(args.revisionId)}:${String(args.fragmentId)}`,
        ref = unique.get(key);
      if (!ref) continue;
      const offset = Number(args.offset), limit = Number(args.limit),
        reserved = attempt.payload.sources;
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 6000 || !Array.isArray(reserved) || reserved.length !== 1 || kernelHash(reserved[0]) !== kernelHash(ref)) continue;
      const result = kernelRecord(attempt.payload.result, ["text", "sources", "sourceKey", "progressKey"]),
        page = kernelRecord(JSON.parse(String(result.text)), ["text", "sourceRef", "offset", "nextOffset", "totalCharacters", "outbound", "sourceKey"]),
        actual = runs.source(f, ref.artifactId, ref.revisionId, ref.fragmentId, offset, limit),
        end = offset + actual.text.length;
      if (page.sourceKey !== key || result.sourceKey !== key || page.outbound !== true || page.offset !== offset || page.totalCharacters !== actual.totalCharacters || page.text !== actual.text || page.nextOffset !== actual.nextOffset || page.sourceRef === undefined || kernelHash(page.sourceRef) !== kernelHash(ref) || !Array.isArray(result.sources) || result.sources.length !== 1 || kernelHash(result.sources[0]) !== kernelHash(ref)) continue;
      ranges.set(key, [...(ranges.get(key) ?? []), { start: offset, end }]);
    } catch { /* malformed, stale or unrelated reads do not count as evidence */ }
  }
  for (const key of unique.keys()) if (!covers(ranges.get(key) ?? [], 0, totals.get(key) ?? 0)) agentFail("source_not_fully_read");
  return required;
}
export function covers(
  ranges: { start: number; end: number }[],
  start: number,
  end: number,
) {
  let cursor = start;
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (r.start > cursor) break;
    if (r.end > cursor) cursor = r.end;
    if (cursor >= end) return true;
  }
  return false;
}
export function normalizeWorkflowResult(
  runs: KernelRuns,
  f: AgentFence,
  text: string,
  sources: unknown[],
  candidateId?: string,
) {
  const run = runs.assertFence(f),
    workflow = run.scope.workflow ?? agentFail("invalid_record");
  if (workflow.kind === "evidence_matrix" || workflow.kind === "literature_draft")
    return normalizeLiteratureResult(runs, f, text, sources as MaterialSourceRef[]);
  if (workflow.kind === "results_draft")
    return normalizeResultsDraftResult(runs, f, text, sources);
  if (workflow.kind === "manuscript_draft") {
    const config = parseManuscriptDraftConfig(workflow.config),
      sourceProof = verifyManuscriptDraftSourceReads(runs, f),
      resultProof = verifyManuscriptDraftResultReads(runs, f),
      sourceList = (sources as MaterialSourceRef[]).map(parseMaterialSourceRef);
    if (sourceList.length !== config.selectedSources.length || new Set(sourceList.map((ref) => kernelHash(ref))).size !== sourceList.length || sourceList.some((ref) => !config.selectedSources.some((selected) => kernelHash(selected) === kernelHash(ref))) || config.selectedSources.some((selected) => !sourceList.some((ref) => kernelHash(selected) === kernelHash(ref)))) agentFail("source_missing");
    const payload = parseManuscriptDraftPayload(JSON.parse(text), config);
    if (payload.workflowRevision !== workflow.revision) agentFail("direction_stale");
    const identity = {
      projectId: run.projectId,
      runId: run.id,
      goalRevision: run.goalRevision,
      grantRevision: run.grantRevision,
      workflowRevision: workflow.revision,
      manuscriptId: config.manuscriptId,
      draftId: config.draftId,
      draftVersion: config.draftVersion,
      draftDigest: config.draftDigest,
      configDigest: kernelHash(config),
      blockIds: config.blockIds,
      contextBlockIds: config.contextBlockIds,
      editKind: config.editKind,
      sourceRefs: sourceProof,
      resultRefs: resultProof.map((source) => source.ref),
      resultSourceIds: resultProof.map((source) => source.sourceId),
    };
    const document = payload;
    return JSON.stringify({ format: "sestina-workflow-result", schemaVersion: "1.0.0", identity, executionStatus: "completed", adoptionStatus: "not_adopted", result: document, resultDigest: kernelHash({ identity, document }) });
  }
  if (workflow.kind === "opinion_decompose" || workflow.kind === "opinion_reply") {
    const reads = verifyOpinionWorkflowSourceReads(runs, f, candidateId);
    const selectedResults = workflow.kind === "opinion_reply" ? workflow.config.selectedResults as unknown[] : [];
    const resultReadProof = selectedResults.length ? verifyOpinionReplyResultReads(runs, f, selectedResults) : [];
    return normalizeOpinionWorkflowResult(runs, f, workflow.kind, text, sources as MaterialSourceRef[], resultReadProof, reads);
  }
  if (workflow.kind === "analysis")
    return normalizeAnalysisResult(
      runs,
      f,
      text,
      sources as MaterialSourceRef[],
    );
  const result = parseWorkflowResult(JSON.parse(text));
  if (
    result.kind !== workflow.kind ||
    result.workflowRevision !== workflow.revision
  )
    agentFail("direction_stale");
  const reads = workflowReads(runs, f),
    scope = runs.scopeFor(f),
    sourceList = sources as MaterialSourceRef[];
  if (
    workflow.kind === "screening" &&
    result.rulesRevision !== parseScreeningRules(workflow.config.rules).revision
  )
    agentFail("rules_changed");
  const rows = result.rows.map((row) => {
    const mapping =
      workflow.kind === "claim_check"
        ? (workflow.config.mappings as unknown[])
            .map(parseClaimMapping)
            .find((m) => m.id === row.id)
        : null;
    const material =
      workflow.kind === "screening"
        ? scope.materials.find((m) => m.artifactId === row.id)
        : null;
    if (
      (workflow.kind === "claim_check" && !mapping) ||
      (workflow.kind === "screening" && !material)
    )
      agentFail("permission_denied");
    let reused = false;
    if (row.reusedFrom) {
      if(workflow.kind==="claim_check")agentFail("invalid_reuse");
      const available = screeningReuse(runs, run.id);
      const old = available.rows.find((r) => r.id === row.id);
      if (!old || kernelHash(old) !== kernelHash(row))
        agentFail("invalid_reuse");
      reused = true;
    }
    if (
      (mapping?.mappingStatus === "uncertain" &&
        row.status !== "mapping_uncertain") ||
      (mapping?.mappingStatus === "unavailable" &&
        row.status !== "source_unavailable")
    )
      agentFail("mapping_uncertain");
    if (
      !row.citations.length &&
      ![
        "source_unavailable",
        "mapping_uncertain",
        "unreadable",
        "needs_human",
        "insufficient_evidence",
      ].includes(row.status)
    )
      agentFail("source_missing");
    if (
      [
        "source_unavailable",
        "mapping_uncertain",
        "insufficient_evidence",
        "unreadable",
        "needs_human",
      ].includes(row.status) &&
      !row.unverified.length
    )
      agentFail("unverified_scope_missing");
    const citations = row.citations.map((c) => {
      const ref =
        sourceList.find((s) => sourceKey(s) === c.sourceKey) ??
        agentFail("source_missing");
      if (
        (mapping && !mapping.sourceKeys.includes(c.sourceKey)) ||
        (material && material.artifactId !== ref.artifactId)
      )
        agentFail("permission_denied");
      if (!reused && !covers(reads.get(c.sourceKey) ?? [], c.start, c.end))
        agentFail("source_not_read");
      const actual = runs.source(
        f,
        ref.artifactId,
        ref.revisionId,
        ref.fragmentId,
        c.start,
        c.end - c.start,
      );
      if (actual.text !== c.quote) agentFail("quote_mismatch");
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
    if (
      material &&
      row.status === "unreadable" &&
      runs.workflowMaterial(run.id, material.artifactId).material
        .availability === "parsed"
    )
      agentFail("parse_state_mismatch");
    if (
      !reused &&
      material &&
      [
        "include_candidate",
        "exclude_candidate",
        "duplicate_candidate",
      ].includes(row.status)
    ) {
      for (const fragmentId of material.fragmentIds) {
        const p = runs.source(
          f,
          material.artifactId,
          material.revisionId,
          fragmentId,
        );
        if (
          !covers(
            reads.get(sourceKey({ ...material, fragmentId })) ?? [],
            0,
            p.totalCharacters,
          )
        )
          agentFail("source_not_fully_read");
      }
    }
    return {
      ...row,
      citations,
      humanStatus: "not_confirmed",
      ...(mapping ? { document: mapping } : {}),
      ...(mapping ? { dependencies: recordClaimDependencies(runs,f) } : {}),
      ...(material
        ? {
            material,
            parseState: runs.workflowMaterial(run.id, material.artifactId)
              .material.availability,
          }
        : {}),
    };
  });
  const identity = {
    projectId: run.projectId,
    runId: run.id,
    taskId: f.taskId ?? "task",
    agentId: f.agentId ?? "coordinator",
    goalRevision: run.goalRevision,
    grantRevision: run.grantRevision,
    workflowRevision: workflow.revision,
    input: scope.materials,
    methodDigest: kernelHash(workflow.config),
  };
  return JSON.stringify({
    format: "sestina-workflow-result",
    schemaVersion: "1.0.0",
    identity,
    executionStatus: "completed",
    adoptionStatus: "not_adopted",
    result: { ...result, rows },
    resultDigest: kernelHash({ identity, rows }),
  });
}
function normalizeAnalysisResult(
  runs: KernelRuns,
  f: AgentFence,
  text: string,
  sources: MaterialSourceRef[],
) {
  const run = runs.assertFence(f),
    w = run.scope.workflow ?? agentFail("invalid_record");
  const request = kernelRecord(JSON.parse(text), [
    "schemaVersion",
    "kind",
    "workflowRevision",
    "rulesRevision",
    "jobAttemptId",
  ]);
  if (
    request.schemaVersion !== "1.0.0" ||
    request.kind !== "analysis" ||
    request.workflowRevision !== w.revision ||
    request.rulesRevision !== null
  )
    agentFail("direction_stale");
  agentId(request.jobAttemptId);
  const attempt =
    runs.repository.record(run.id, "attempt", request.jobAttemptId) ??
    agentFail("relation_mismatch");
  if (
    attempt.goalRevision !== f.goalRevision ||
    attempt.taskId !== f.taskId ||
    attempt.agentId !== f.agentId ||
    !["settled", "response_received"].includes(String(attempt.payload.state))
  )
    agentFail("result_unproven");
  const input = attempt.payload.input as {
    name: string;
    arguments: { manifest: AnalysisExecutionManifest };
  };
  if (input.name !== "analysis_job") agentFail("result_unproven");
  const observation = attempt.payload.result as {
    manifest: AnalysisExecutionManifest;
    outcome: {
      status: string;
      backend: string;
      reason: string | null;
      statistics: AnalysisStatistics | import("@sestina/research").AnalysisOlsResult | null;
      outputText: string | null;
      outputDigest: string | null;
      inputRows: number | null;
      processedRows: number;
      unprocessedRows: number | null;
      executionEvidence?: {startedAt:string;endedAt:string;codeDigest:string;inputDigest:string;runtimeExecutableDigest:string;profileDigest:string};
    };
  };
  const manifest = createAnalysisExecutionManifest(observation.manifest),
    identity = manifest.identity,
    outcome = observation.outcome;
  const method = parseAnalysisMethod(w.config.method),
    commonSample = method.id === "ols-hc3" ? olsCommonSampleRule(parseAnalysisPreparationCommitment(w.config.preparation,method)) : undefined,
    scope = runs.scopeFor(f),
    reads = workflowReads(runs, f);
  if (
    kernelHash(manifest) !== kernelHash(observation.manifest) ||
    manifest.executionIdentity !== input.arguments.manifest.executionIdentity ||
    identity.projectId !== run.projectId ||
    identity.runId !== run.id ||
    identity.taskId !== (f.taskId ?? "task") ||
    identity.agentId !== (f.agentId ?? "coordinator") ||
    identity.goalRevision !== run.goalRevision ||
    kernelHash(identity.method) !== kernelHash(method) ||
    ((method.id === "welch-two-sample" || method.id === "ols-hc3" || method.version === "2.0.0") && kernelHash(identity.preparation) !== kernelHash(w.config.preparation)) ||
    identity.codeDigest !==
      kernelBytesHash(w.config.backend === "isolated_python" ? approvedAnalysisCode(method,w.config.execution as {kind:"python"|"notebook";source:string;digest:string}|undefined,commonSample) : createAnalysisPythonScript(method,commonSample)) ||
    !(w.config.backend === "isolated_python"
      ? ["sestina-linux-single-process/1.0.0", "sestina-windows-lpac/1.0.0"].includes(identity.backend)
      : identity.backend === (w.config.backend === "export_only" ? "sestina-export-only/1.0.0" : "sestina-fixed-statistics/1.0.0")) ||
    identity.backend !== outcome.backend ||
    manifest.status !== outcome.status
  )
    agentFail("result_unproven");
  if (method.id === "ols-hc3") {
    // The fixed Job reads the complete snapshot directly, bound by the Run
    // identity and preparation. Do not fabricate a tool read for every CSV
    // cell; verify that the one recorded source anchor is the same one used
    // by the candidate and reconstruct the complete authorized snapshot.
    if (kernelHash(attempt.payload.sources) !== kernelHash(sources)) agentFail("source_changed");
    verifyOlsSourceSnapshot(runs,run,attempt,identity,scope);
  } else for (const material of identity.inputs) {
    const approved =
      scope.materials.find(
        (m) =>
          m.artifactId === material.materialId &&
          m.revisionId === material.revision &&
          m.contentHash === material.digest,
      ) ?? agentFail("permission_denied");
    for (const fragmentId of approved.fragmentIds) {
      const ref =
        sources.find(
          (s) =>
            s.artifactId === approved.artifactId &&
            s.revisionId === approved.revisionId &&
            s.fragmentId === fragmentId,
        ) ?? agentFail("source_missing");
      const page = runs.source(
        f,
        ref.artifactId,
        ref.revisionId,
        ref.fragmentId,
      );
      if (!covers(reads.get(sourceKey(ref)) ?? [], 0, page.totalCharacters))
        agentFail("source_not_fully_read");
    }
  }
  agentInt(outcome.processedRows);
  if (outcome.inputRows === null) {
    if (outcome.unprocessedRows !== null || outcome.processedRows !== 0)
      agentFail("result_unproven");
  } else {
    agentInt(outcome.inputRows);
    agentInt(outcome.unprocessedRows);
    if (
      outcome.inputRows !==
      outcome.processedRows + outcome.unprocessedRows
    )
      agentFail("result_unproven");
  }
  if (w.config.backend === "isolated_python" && manifest.status === "completed") {
    const observed = outcome.executionEvidence;
    if (!observed) agentFail("result_unproven");
    if (observed.codeDigest !== identity.codeDigest || observed.inputDigest !== identity.inputSnapshotDigest || observed.runtimeExecutableDigest !== identity.environment.runtimeExecutableDigest || observed.profileDigest !== identity.environment.isolationProfileDigest || !Number.isFinite(Date.parse(observed.startedAt)) || !Number.isFinite(Date.parse(observed.endedAt)) || Date.parse(observed.endedAt) < Date.parse(observed.startedAt)) agentFail("result_unproven");
  }
  if (manifest.status === "completed" && !(w.config.backend === "isolated_python" && w.config.execution !== undefined)) {
    if (
      !outcome.statistics ||
      outcome.outputText === null ||
      kernelBytesHash(outcome.outputText) !== outcome.outputDigest ||
      kernelHash(JSON.parse(outcome.outputText)) !==
        kernelHash(outcome.statistics) ||
      outcome.statistics.inputRows !== outcome.inputRows ||
      outcome.unprocessedRows !== 0
    )
      agentFail("result_unproven");
    const statisticsArtifact = manifest.artifacts.find(
      (a) => a.name === "statistics.json",
    );
    if (
      statisticsArtifact?.digest !== outcome.outputDigest ||
      statisticsArtifact.bytes !== Buffer.byteLength(outcome.outputText)
    )
      agentFail("result_unproven");
  } else if (
    outcome.statistics !== null ||
    outcome.outputText !== null ||
    outcome.outputDigest !== null
  )
    agentFail("result_unproven");
  if (manifest.status === "completed" && w.config.backend === "isolated_python" && w.config.execution !== undefined) {
    const execution = w.config.execution as {expectedArtifacts:string[]};
    if (manifest.exitCode !== 0 || execution.expectedArtifacts.some(name=>!manifest.artifacts.some(artifact=>artifact.name===name))) agentFail("result_unproven");
  }
  const row = {
    id: "analysis-result",
    status: manifest.status,
    reason:
      outcome.reason ??
      (w.config.backend === "isolated_python" ? "Isolated process result; execution does not establish scientific validity. User review required." : "Fixed descriptive statistics completed; interpretation and adoption require user review."),
    citations: sources.map((ref) => ({
      sourceKey: sourceKey(ref),
      sourceRef: ref,
      locator: ref.locator,
    })),
    unverified: [...manifest.unfinishedSteps],
    inference: "descriptive",
    statistics: outcome.statistics,
    inputRows: outcome.inputRows,
    processedRows: outcome.processedRows,
    unprocessedRows: outcome.unprocessedRows,
    humanStatus: "not_confirmed",
  };
  const result = {
    schemaVersion: "1.0.0",
    kind: "analysis",
    workflowRevision: w.revision,
    rulesRevision: null,
    rows: [row],
  };
  return JSON.stringify({
    format: "sestina-workflow-result",
    schemaVersion: "1.0.0",
    identity,
    manifest,
    executionStatus: manifest.status,
    adoptionStatus: "not_adopted",
    result,
    resultDigest: kernelHash({ identity, rows: result.rows }),
  });
}
const rowFields = [
  "id",
  "status",
  "reason",
  "citations",
  "unverified",
  "inference",
  "metadataCorrection",
  "textRevision",
];
export function screeningReuse(runs: KernelRuns, runId: string) {
  const run = runs.read(runId),
    w = run.scope.workflow;
  const empty = {
    rows: [] as WorkflowRow[],
    sources: [] as MaterialSourceRef[],
    changed: [] as string[],
  };
  if (
    w?.kind !== "screening" ||
    w.config.previousRunId === null ||
    run.forgotten ||
    run.scope.collaboration?.mode === "independent"
  )
    return empty;
  agentId(w.config.previousRunId);
  const previous = runs.read(w.config.previousRunId),
    old = previous.scope.workflow;
  if (previous.forgotten || old?.kind !== "screening") return empty;
  const impact = screeningRuleImpact(
    parseScreeningRules(old.config.rules),
    parseScreeningRules(w.config.rules),
  );
  if (!impact.reuseAllowed) return { ...empty, changed: impact.changed };
  const rows = new Map<string, WorkflowRow>(),
    sources = new Map<string, MaterialSourceRef>();
  for (const c of runs.repository.records(previous.id, "candidate")) {
    const value = resultOf(runs, previous.id, c);
    if (!value || c.goalRevision !== previous.goalRevision) continue;
    for (const r of (
      value.result as { rows: (WorkflowRow & { material?: unknown })[] }
    ).rows) {
      const current = run.scope.materials.find((m) => m.artifactId === r.id),
        prior = previous.scope.materials.find((m) => m.artifactId === r.id);
      if (!current || !prior || kernelHash(current) !== kernelHash(prior))
        continue;
      const row = Object.fromEntries(
        Object.entries(r).filter(([key]) => rowFields.includes(key)),
      ) as unknown as WorkflowRow;
      row.citations = r.citations.map((c) => ({
        sourceKey: c.sourceKey,
        start: c.start,
        end: c.end,
        quote: c.quote,
      }));
      row.reusedFrom = { runId: previous.id, candidateId: c.id };
      rows.set(row.id, row);
      for (const ref of c.payload.sources as MaterialSourceRef[])
        if (current.artifactId === ref.artifactId)
          sources.set(sourceKey(ref), ref);
    }
  }
  return {
    rows: [...rows.values()],
    sources: [...sources.values()],
    changed: impact.changed,
  };
}
export function workflowRead(
  runs: KernelRuns,
  runId: string,
  offset = 0,
  limit = 20,
) {
  agentInt(offset);
  agentInt(limit, 100);
  if (limit < 1) agentFail("invalid_record");
  const run = runs.read(runId);
  if (run.forgotten) agentFail("source_missing");
  const input = run.scope.workflow ?? agentFail("invalid_record");
  if (input.kind === "opinion_decompose" || input.kind === "opinion_reply")
    return opinionWorkflowRead(runs, runId, run, input, offset, limit);
  if (input.kind === "design_draft") {
    const candidates = runs.repository.records(runId, "candidate")
      .filter((candidate) => candidate.goalRevision === run.goalRevision && candidate.payload.status === "indexed" && candidate.payload.name === "research-design.json")
      .map((candidate) => {
        const payload = parseDesignDraftPayload(JSON.parse(runs.candidateText(runId, candidate.id)));
        if (payload.workflowRevision !== input.revision) agentFail("direction_stale");
        return { candidateId: candidate.id, name: String(candidate.payload.name), kind: "design_draft", payload, digest: candidate.payload.digest, createdAt: candidate.createdAt, rows: [] as WorkflowRow[], total: 0, shown: 0, identity: null, executionStatus: "completed" };
      });
    return { input, results: candidates.slice(offset, offset + limit), counts: { total: 1, processed: candidates.length ? 1 : 0, unprocessed: candidates.length ? 0 : 1, unread: 0, failed: 0, failedAttempts: 0, needsHuman: 0, duplicates: 0, byStatus: candidates.length ? { proposal_saved: 1 } : {} }, duplicateRelations: [] as { rowId: string; relation: string }[], claimCoverage: undefined, offset, limit, revision: candidates.length };
  }
  const all = runs.repository
    .records(runId, "candidate")
    .filter((c) => c.goalRevision === run.goalRevision)
    .map((c) => ({ c, value: resultOf(runs, runId, c) }))
    .filter((x) => x.value !== null);
  const latest = new Map<string, WorkflowRow>();
  const results = all.map(({ c, value }) => {
    const v = value as {
      result: {
        kind?: string;
        rows?: unknown;
        format?: unknown;
        blocks?: unknown;
      };
      identity: unknown;
      executionStatus: string;
    };
    if (input.kind === "manuscript_draft") {
      if (c.payload.name !== "manuscript-draft.json" || v.result.kind !== "manuscript_draft") agentFail("invalid_record");
      const config = parseManuscriptDraftConfig(input.config),
        payload = parseManuscriptDraftPayload(v.result, config);
      if (payload.workflowRevision !== input.revision) agentFail("direction_stale");
      return {
        candidateId: c.id,
        name: c.payload.name,
        kind: "manuscript_draft",
        payload,
        rows: [] as WorkflowRow[],
        total: 0,
        shown: 0,
        identity: v.identity,
        executionStatus: v.executionStatus,
        digest: c.payload.digest,
        createdAt: c.createdAt,
        blockCount: payload.blocks.length,
      };
    }
    if (input.kind === "results_draft") {
      if (
        v.result.format !== "sestina-results-draft" ||
        !Array.isArray(v.result.blocks)
      )
        agentFail("invalid_record");
      return {
        candidateId: c.id,
        name: String(c.payload.name),
        kind: "results_draft",
        rows: [] as WorkflowRow[],
        total: 0,
        shown: 0,
        identity: v.identity,
        executionStatus: v.executionStatus,
        digest: c.payload.digest,
        blockCount: v.result.blocks.length,
      };
    }
    if (!Array.isArray(v.result.rows)) agentFail("invalid_record");
    const rows = v.result.rows as WorkflowRow[];
    for (const row of rows) latest.set(row.id, row);
    return {
      candidateId: c.id,
      name: String(c.payload.name),
      kind: v.result.kind,
      rows: rows.slice(offset, offset + limit),
      total: rows.length,
      shown: rows.slice(offset, offset + limit).length,
      identity: v.identity,
      executionStatus: v.executionStatus,
      digest: c.payload.digest,
    };
  });
  const incremental=input.kind==="claim_check"&&input.config.incremental?parseClaimIncremental(input.config.incremental):null;
  const reused=incremental?runs.claimReused(runId):[];
  const reusedCount=reused.filter(r=>r.status==="historical_reuse").length;
  const literature = input.kind === "evidence_matrix" || input.kind === "literature_draft";
  const resultsDraftProcessed =
    input.kind === "results_draft" &&
    results.some((result) => result.kind === "results_draft")
      ? 1
      : 0;
  const manuscriptDraftProcessed = input.kind === "manuscript_draft" && results.some((result) => result.kind === "manuscript_draft") ? 1 : 0;
  const literatureCoverage = literature ? all.at(-1)?.value?.coverage as {materialCount:number;evidenceCount:number;unread:number;partial:number;materials:{readState:string}[]} | undefined : undefined;
  const literatureProcessed = input.kind === "evidence_matrix" ? new Set([...latest.values()].map(r=>(r as unknown as {materialId:string}).materialId)).size : latest.size ? 1 : 0;
  const total = input.kind === "results_draft" || input.kind === "manuscript_draft" ? 1 : literature ? input.kind === "evidence_matrix" ? run.scope.materials.length : 1 : incremental ? incremental.selected.length :
    input.kind === "claim_check"
      ? (input.config.mappings as unknown[]).length
      : input.kind === "screening"
        ? run.scope.materials.length
        : 1;
  const decisions = runs.repository
    .records(runId, "message")
    .filter(
      (r) =>
        r.actorKind === "user" &&
        String(r.payload.messageId).startsWith("workflow-decision:"),
    );
  const decisionRows = decisions.map(
    (r) => JSON.parse(String(r.payload.body)) as Record<string, unknown>,
  );
  const byStatus: Record<string, number> = literature ? {} : Object.fromEntries(
    [...new Set([...latest.values()].map((r) => r.status))].map((s) => [
      s,
      [...latest.values()].filter((r) => r.status === s).length,
    ]),
  );
  const duplicateRelations =
    input.kind === "screening" ? screeningDuplicates(runs, runId) : [];
  const attempts = runs.repository
    .records(runId, "attempt")
    .filter((a) => a.goalRevision === run.goalRevision);
  const readKeys = new Set(
    attempts
      .filter(
        (a) =>
          (a.payload.input as { name?: string } | null)?.name ===
            "read_source" &&
          ["settled", "response_received"].includes(String(a.payload.state)),
      )
      .map((a) => {
        const p = a.payload.result as { text?: string } | null;
        return p?.text
          ? (JSON.parse(p.text) as { sourceKey: string }).sourceKey
          : "";
      }),
  );
  const unread =
    input.kind === "screening"
      ? run.scope.materials.filter(
          (m) =>
            !latest.get(m.artifactId)?.reusedFrom &&
            !m.fragmentIds.some((fragmentId) =>
              readKeys.has(sourceKey({ ...m, fragmentId })),
            ),
        ).length
      : input.kind === "claim_check"
        ? (input.config.mappings as unknown[])
            .map(parseClaimMapping)
            .filter((m) => !m.sourceKeys.some((k) => readKeys.has(k))).length
        : latest.size
          ? 0
          : manuscriptDraftProcessed ? 0 : 1;
  const failedAttempts = attempts.filter(
    (a) => a.payload.errorCode !== null,
  ).length;
  const failed =
    byStatus.failed ?? (failedAttempts && latest.size + reusedCount < total ? null : 0);
  return {
    input,
    results,
    decisions: decisionRows,
    duplicateRelations,
    counts: {
      total,
      processed: input.kind === "results_draft" ? resultsDraftProcessed : input.kind === "manuscript_draft" ? manuscriptDraftProcessed : literature ? literatureProcessed : latest.size + reusedCount,
      unprocessed: Math.max(0, total - (input.kind === "results_draft" ? resultsDraftProcessed : input.kind === "manuscript_draft" ? manuscriptDraftProcessed : literature ? literatureProcessed : latest.size + reusedCount)),
      ...(literature ? {materialCount:literatureCoverage?.materialCount??run.scope.materials.length,evidenceCount:latest.size,partiallyRead:literatureCoverage?.partial??0} : {}),
      ...(incremental?{newlyChecked:latest.size,historicalReused:reusedCount,pendingRecheck:Math.max(0,total-latest.size-reusedCount),notSelected:incremental.coverage.length-incremental.selected.length}:{}),
      unread: input.kind === "results_draft" ? (resultsDraftProcessed ? 0 : 1) : input.kind === "manuscript_draft" ? (manuscriptDraftProcessed ? 0 : 1) : literature ? literatureCoverage?.unread ?? run.scope.materials.length : unread,
      failed,
      failedAttempts,
      needsHuman:
        (byStatus.needs_human ?? 0) + (byStatus.mapping_uncertain ?? 0),
      duplicates: duplicateRelations.length,
      byStatus,
    },
    offset,
    ...(incremental?{claimCoverage:incremental.coverage.map(c=>{
      const selected=incremental.selected.find(s=>s.rowId===c.rowId),reuse=reused.find(r=>r.rowId===c.rowId);
      return {impactStatus:c.status,...(reuse??{rowId:c.rowId,status:!selected?"not_selected":latest.has(c.rowId)?"newly_checked":"pending_recheck"}),...(latest.has(c.rowId)?{row:latest.get(c.rowId)}:{})};})}:{}),
    limit,
    revision: decisions.length,
  };
}

function opinionWorkflowRead(
  runs: KernelRuns,
  runId: string,
  run: AgentRun,
  input: WorkflowInput,
  offset: number,
  limit: number,
) {
  if (input.kind !== "opinion_decompose" && input.kind !== "opinion_reply")
    agentFail("invalid_record");
  const expectedName = input.kind === "opinion_decompose" ? "opinion-decomposition.json" : "opinion-reply.json";
  const outputs = runs.repository.records(runId, "candidate")
    .filter((candidate) => candidate.goalRevision === run.goalRevision && candidate.payload.status === "indexed" && candidate.payload.name === expectedName)
    .flatMap((candidate) => {
      try {
        const value = JSON.parse(runs.candidateText(runId, candidate.id)) as Record<string, unknown>;
        if (input.kind === "opinion_decompose") {
          if (value.revision !== 1 || !Array.isArray(value.items) || !Array.isArray(value.unprocessed)) return [];
          const items = value.items.map((raw) => {
            const item = kernelRecord(raw, ["id", "commentId", "start", "end", "quote", "summary", "category", "target", "suggestedDisposition", "rationale"]),
              target = kernelRecord(item.target, ["status", "sourceKey", "quote", "start", "end"]);
            if (target.status !== "needs_confirmation") agentFail("invalid_record");
            const proposalTarget = { sourceKey: target.sourceKey, quote: target.quote,
              ...(target.start === undefined ? {} : { start: target.start }), ...(target.end === undefined ? {} : { end: target.end }) };
            return { ...item, target: proposalTarget };
          });
          const parsed = parseOpinionDecompositionOutput({ revision: value.revision, items, unprocessed: value.unprocessed });
          return [{ candidate, itemCount: parsed.items.length, unresolvedCount: parsed.unprocessed.length }];
        }
        const parsed = parseStoredOpinionReplyOutput(value);
        return [{ candidate, itemCount: parsed.responses.length, unresolvedCount: parsed.responses.filter(response => response.unverifiedClaims.length > 0 || response.authorBasisSuggestions?.length).length }];
      } catch {
        // Malformed, stale or non-normalized candidate text is not complete workflow output.
        return [];
      }
    });
  const shown = outputs.slice(offset, offset + limit);
  const processed = outputs.length > 0 ? 1 : 0;
  const attempts = runs.repository.records(runId, "attempt").filter((attempt) => attempt.goalRevision === run.goalRevision);
  const failedAttempts = attempts.filter((attempt) => attempt.payload.errorCode !== null).length;
  return {
    input,
    results: shown.map(({ candidate, itemCount, unresolvedCount }) => ({
      candidateId: candidate.id,
      name: String(candidate.payload.name),
      kind: input.kind,
      rows: [] as WorkflowRow[],
      total: itemCount,
      shown: itemCount,
      identity: null,
      executionStatus: "proposal_saved",
      digest: String(candidate.payload.digest),
      unresolvedCount,
    })),
    decisions: [],
    duplicateRelations: [],
    counts: {
      total: 1,
      processed,
      unprocessed: 1 - processed,
      unread: processed ? 0 : 1,
      failed: failedAttempts && !processed ? null : 0,
      failedAttempts,
      needsHuman: 0,
      duplicates: 0,
      byStatus: processed ? { proposal_saved: 1 } : {},
    },
    claimCoverage: undefined,
    offset,
    limit,
    revision: 0,
  };
}

export function screeningDuplicates(runs: KernelRuns, runId: string) {
  const run = runs.read(runId);
  if (run.forgotten) agentFail("source_missing");
  const materials = run.scope.materials.map((m) => ({
      scope: m,
      source: runs.workflowMaterial(runId, m.artifactId),
    })),
    relations: {
      left: string;
      right: string;
      kind: string;
      disposition: string;
    }[] = [];
  for (let i = 0; i < materials.length; i++)
    for (let j = i + 1; j < materials.length; j++) {
      const a = materials[i] ?? agentFail("invalid_record"),
        b = materials[j] ?? agentFail("invalid_record");
      const whole = (x: typeof a) =>
        x.source.material.availability === "parsed" &&
        x.source.fragments.every((f) => x.scope.fragmentIds.includes(f.id));
      const normalize = (s: string) =>
        s.normalize("NFKC").replace(/\s+/gu, " ").trim();
      let kind: string | null =
        a.source.material.original.digest === b.source.material.original.digest
          ? "byte_identical"
          : whole(a) &&
              whole(b) &&
              normalize(a.source.text) &&
              normalize(a.source.text) === normalize(b.source.text)
            ? "normalized_content_identical"
            : null;
      if (
        !kind &&
        normalize(a.source.material.name).replace(/\.[^.]+$/, "") ===
          normalize(b.source.material.name).replace(/\.[^.]+$/, "")
      )
        kind = "title_similarity_candidate";
      if (kind)
        relations.push({
          left: a.scope.artifactId,
          right: b.scope.artifactId,
          kind,
          disposition: "all_originals_retained_pending_user",
        });
    }
  return relations;
}
export function workflowSelection(
  runs: KernelRuns,
  runId: string,
  candidateId: string,
  rowIds: unknown,
  part: unknown,
) {
  const run = runs.read(runId),
    c =
      runs.repository.record(runId, "candidate", candidateId) ??
      agentFail("relation_mismatch");
  if (run.forgotten || c.goalRevision !== run.goalRevision)
    agentFail("direction_stale");
  if (
    !Array.isArray(rowIds) ||
    !rowIds.length ||
    rowIds.length > 256 ||
    new Set(rowIds).size !== rowIds.length
  )
    agentFail("invalid_record");
  rowIds.forEach(agentId);
  if (!["metadata", "text", "result"].includes(String(part)))
    agentFail("invalid_record");
  const value = resultOf(runs, runId, c) ?? agentFail("invalid_record"),
    result = value.result as {
      rows: (WorkflowRow & { statistics?: unknown })[];
    };
  const rows = rowIds.map(
    (id) =>
      result.rows.find((r) => r.id === id) ?? agentFail("relation_mismatch"),
  );
  return {
    run,
    c,
    rows,
    identity: value.identity,
    selected: rows.map((r) => ({
      id: r.id,
      citations: r.citations,
      ...(part === "metadata"
        ? { metadataCorrection: r.metadataCorrection ?? null }
        : part === "text"
          ? { textRevision: r.textRevision ?? null }
          : {
              status: r.status,
              reason: r.reason,
              unverified: r.unverified,
              ...(r.statistics !== undefined
                ? { statistics: r.statistics, manifest: value.manifest }
                : {}),
            }),
    })),
  };
}
export function parseWorkflowDecision(input: unknown) {
  const v = kernelRecord(input, [
    "runId",
    "candidateId",
    "rowIds",
    "decision",
    "reason",
    "requestId",
    "expectedRevision",
  ]);
  for (const key of ["runId", "candidateId", "requestId"]) agentId(v[key]);
  kernelText(v.reason, 8192);
  agentInt(v.expectedRevision);
  if (
    !["include", "exclude", "merge", "confirm", "withdraw"].includes(
      String(v.decision),
    )
  )
    agentFail("invalid_record");
  return v as {
    runId: string;
    candidateId: string;
    rowIds: string[];
    decision: string;
    reason: string;
    requestId: string;
    expectedRevision: number;
  };
}
export function assertWorkflowScope(runs: KernelRuns, run: AgentRun) {
  const input = run.scope.workflow;
  if (!input) return;
  // Opinion replies may need the exact pre-edit and adopted post-edit
  // revisions of one manuscript. Their workflow materialRefs pin each
  // artifact/revision/fragment explicitly, so those multiple revisions are
  // unambiguous within this narrowly scoped read grant.
  if (input.kind !== "opinion_reply" &&
    new Set(run.scope.materials.map((m) => m.artifactId)).size !==
    run.scope.materials.length
  )
    agentFail("ambiguous_material_revision");
  const keys = run.scope.materials.flatMap((m) =>
    m.fragmentIds.map((fragmentId) => sourceKey({ ...m, fragmentId })),
  );
  if (input.kind === "claim_check")
    for (const raw of input.config.mappings as unknown[]) {
      const m = parseClaimMapping(raw);
      if (
        !keys.includes(m.sourceKey) ||
        m.sourceKeys.some((k) => !keys.includes(k))
      )
        agentFail("permission_denied");
      const [artifactId, , fragmentId] = m.sourceKey.split(":");
      const material = runs.workflowMaterial(
        run.id,
        artifactId ?? "",
        fragmentId,
      );
      if (material.text.slice(m.start, m.end) !== m.claim)
        agentFail("quote_mismatch");
    }
  if (
    input.kind === "analysis" &&
    !keys.includes(String(input.config.sourceKey))
  )
    agentFail("permission_denied");
}
