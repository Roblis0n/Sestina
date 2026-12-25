import {
  AgentFault,
  KernelFault,
  agentFail,
  kernelHash,
  parseResultsSourceRef,
  prepareAnalysisData,
  type AgentRun,
  type AnalysisTableJoinRule,
  type AnalysisTableJoinCounts,
  type ResultsSourceRef,
} from "@sestina/research";
import { withReadSnapshot, withTransaction, type StorageDatabase } from "@sestina/storage";
import { previewAnalysisPreparationSource } from "./kernel-analysis-preparation.js";
import {
  deriveAnalysisTableJoin,
  readAnalysisTableJoin,
  resolveAnalysisTableJoinRelation,
  type SourceVersion,
} from "./kernel-analysis-table-join.js";
import {
  compareAnalysisTableJoinResults,
  comparisonRows,
  sourceDifferences,
  verifiedDescriptiveSource,
  type ComparisonRow,
} from "./kernel-analysis-table-join-comparison.js";
import { analysisUnitSummaries } from "./kernel-analysis-units.js";
import {
  KernelMaterials,
  MaterialFault,
  withMaterialVerificationMemo,
  withMaterialVerificationScope,
} from "./kernel-materials.js";
import { KernelResults } from "./kernel-results.js";
import {
  adoptedCorrection,
  adoptionReceipt,
  candidateBinding,
  describe,
  version,
  type AdoptedCorrection,
  type Observation,
} from "./kernel-observation-source.js";

type Pair = [ResultsSourceRef, ResultsSourceRef];
const RUN = "observation-reanalysis:";
export function snapshot<T>(materials: KernelMaterials, read: () => T) {
  return withReadSnapshot(materials.db, () => withMaterialVerificationScope(materials.db, materials.projectId, read));
}
export function unavailableReason(error: unknown) {
  if (error instanceof MaterialFault) return error.reasons[0] ?? "material_unavailable";
  if (error instanceof AgentFault || error instanceof KernelFault) return error.code;
  throw error;
}
function sourceList(materials: KernelMaterials) {
  return withMaterialVerificationMemo(
    materials.db,
    materials.projectId,
    "observation:source-list",
    () => new KernelResults(materials.db, materials.projectId).sources({}).sources,
  );
}
export function exactPair(materials: KernelMaterials, refs: unknown) {
  if (!Array.isArray(refs) || refs.length !== 2) throw new KernelFault("invalid_record");
  const pair = compareAnalysisTableJoinResults(materials, {
    resultRef: parseResultsSourceRef(refs[0]),
    newSourceRef: parseResultsSourceRef(refs[1]),
  });
  if (pair.differences.length || pair.old.runId === pair.next.runId) agentFail("relation_mismatch");
  return pair;
}
export function availablePairs(materials: KernelMaterials, unavailable: { id: string; reason: string }[]) {
  const sources = sourceList(materials).filter(
    (item) =>
      item.ref.sourceKind === "analysis-job" &&
      item.method.id === "descriptive-statistics" &&
      item.method.version === "2.0.0",
  );
  const proven = new Set(sources.map((item) => item.ref.runId));
  const inputs = new Set(
    materials
      .registeredArtifacts()
      .flatMap((artifact) => artifact.revisions.filter((row) => row.managedMaterial?.tableJoin).map((row) => row.id)),
  );
  for (const run of new KernelResults(materials.db, materials.projectId).runs.list()) {
    if (
      run.forgotten ||
      run.scope.workflow?.kind !== "analysis" ||
      run.scope.workflow.config.backend !== "trusted_statistics" ||
      proven.has(run.id) ||
      !run.scope.materials.some((source) => inputs.has(source.revisionId))
    )
      continue;
    const method = run.scope.workflow.config.method as { id?: string; version?: string };
    if (method.id !== "descriptive-statistics" || method.version !== "2.0.0") continue;
    if (run.status === "completed" || run.lastError)
      unavailable.push({ id: run.id, reason: run.lastError ?? "result_unproven" });
  }
  const candidates = sources.flatMap(({ ref }) => {
    try {
      const join = materials.read(version(ref.input)).material.tableJoin;
      if (!join) return [];
      return [
        { ref, observation: describe(materials, join.observation), reference: describe(materials, join.reference) },
      ];
    } catch (error) {
      unavailable.push({ id: ref.runId, reason: unavailableReason(error) });
      return [];
    }
  });
  const pairs: { beforeRefs: Pair; observation: Observation; references: [Observation, Observation] }[] = [];
  for (const a of candidates)
    for (const b of candidates) {
      if (
        !sameVersion(a.observation, b.observation) ||
        a.reference.artifactId !== b.reference.artifactId ||
        a.reference.version >= b.reference.version
      )
        continue;
      try {
        const pair = compareAnalysisTableJoinResults(materials, { resultRef: a.ref, newSourceRef: b.ref });
        if (!pair.differences.length)
          pairs.push({
            beforeRefs: [a.ref, b.ref],
            observation: a.observation,
            references: [a.reference, b.reference],
          });
      } catch (error) {
        unavailable.push({ id: a.ref.runId + ":" + b.ref.runId, reason: unavailableReason(error) });
      }
    }
  return pairs;
}
function sameVersion(a: SourceVersion, b: SourceVersion) {
  return a.artifactId === b.artifactId && a.revisionId === b.revisionId;
}

/** Each side derives from its own frozen job. The observation successor is the one
 * independently proven edit; neither a matching filename nor equal row counts suffice. */
interface Recipe {
  results: KernelResults;
  source: ReturnType<typeof verifiedDescriptiveSource>["source"];
  correction: AdoptedCorrection;
  reference: Observation;
  recipe: { observation: SourceVersion; reference: SourceVersion; rule: AnalysisTableJoinRule };
  joinDigest: string;
  requestPrefix: string;
  counts: AnalysisTableJoinCounts;
  preparation: ReturnType<typeof prepareAnalysisData>["counts"];
  preparedDigest: string | null;
  reason: string | null;
}
function recipeFor(materials: KernelMaterials, correction: AdoptedCorrection, ref: ResultsSourceRef): Recipe {
  const results = new KernelResults(materials.db, materials.projectId);
  const verified = verifiedDescriptiveSource(results, ref);
  const source: ReturnType<typeof verifiedDescriptiveSource>["source"] = verified.source;
  const format = verified.format;
  const input = version(source.ref.input);
  const previous = materials.read(input).material.tableJoin;
  if (!previous || format !== "csv" || !sameVersion(previous.observation, correction.observation))
    agentFail("relation_mismatch");
  const { oldJoin } = resolveAnalysisTableJoinRelation(materials, input, input);
  const reference = describe(materials, previous.reference);
  const recipe = { observation: version(correction.corrected), reference: version(reference), rule: previous.rule };
  const revised = deriveAnalysisTableJoin(materials, recipe.observation, recipe.reference, recipe.rule);
  const { plan, confirmationDigest } = revised;
  if (plan.status === "conflict") agentFail("table_join_duplicate_reference_key");
  if (!confirmationDigest || plan.outputCsv === null) agentFail("table_join_output_limit");
  if (
    plan.observation.length !== correction.rowTotal ||
    oldJoin.observation.length !== correction.rowTotal ||
    JSON.stringify(oldJoin.observation.columns) !== JSON.stringify(plan.observation.columns)
  )
    agentFail("source_changed");
  for (const [index, row] of oldJoin.observation.entries()) {
    const after = plan.observation[index];
    if (!after) agentFail("source_changed");
    for (const column of oldJoin.observation.columns) {
      const changed = index + 1 === correction.record && column === correction.column;
      if (
        changed
          ? row[column] !== correction.original || after[column] !== correction.replacement
          : row[column] !== after[column]
      )
        agentFail("source_changed");
    }
  }
  const prepared = prepareAnalysisData(plan.outputCsv, "csv", source.method);
  const requestPrefix = RUN + source.ref.runId + ":" + correction.candidateId + ":";
  return {
    results,
    source,
    correction,
    reference,
    recipe,
    joinDigest: confirmationDigest,
    requestPrefix,
    counts: plan.counts,
    preparation: prepared.counts,
    preparedDigest: prepared.snapshotDigest,
    reason: prepared.reason,
  };
}

function joinedTable(materials: KernelMaterials, recipe: Recipe) {
  const candidate = materials.byRequest("analysis-table-join:" + recipe.joinDigest);
  if (!candidate) return { joinCandidateId: null, table: null, reviewId: null, receiptId: null };
  const { adopted: table } = candidateBinding(materials, candidate.id);
  if (!table) return { joinCandidateId: candidate.id, table, reviewId: null, receiptId: null };
  const actual = readAnalysisTableJoin(materials, version(table));
  if (actual.confirmationDigest !== recipe.joinDigest) agentFail("source_changed");
  return { joinCandidateId: candidate.id, table, ...adoptionReceipt(materials, table, "register_material") };
}

function runInput(materials: KernelMaterials, recipe: Recipe, table: Observation, ordinal: number, validUntil: string) {
  const { source, results, reference, requestPrefix } = recipe;
  const base = results.runs.read(source.ref.runId);
  const { provider, tools, toolLimits, budget, candidateRootHandle } = base.scope;
  if (
    provider.locality !== "local" ||
    provider.model !== "local-fixed-analysis-no-model" ||
    base.scope.host ||
    base.scope.managedPi
  )
    agentFail("unsupported_schema");
  const input = version(table),
    data = materials.read(input);
  const preview = previewAnalysisPreparationSource(data, { ...input, format: "csv", method: source.method });
  if (
    !preview.confirmationDigest ||
    !preview.preparedSnapshotDigest ||
    preview.preparedSnapshotDigest !== recipe.preparedDigest
  )
    agentFail("source_changed");
  const first = data.fragments[0] ?? agentFail("source_missing");
  const goal =
    "原始观测更正复算 / Observation correction · " +
    reference.name +
    " v" +
    String(reference.version) +
    " · " +
    source.ref.runId;
  return {
    requestId: requestPrefix + String(ordinal),
    projectSessionId: "observation:" + recipe.correction.candidateId,
    goal,
    scope: {
      provider,
      tools,
      toolLimits,
      budget,
      candidateRootHandle,
      validUntil,
      materials: [
        {
          ...input,
          fragmentIds: data.fragments.map((f) => f.id),
          contentHash: data.material.parsed.digest,
          permissionVersion: data.material.privacyVersion,
          outbound: false,
        },
      ],
      workflow: {
        schemaVersion: "1.0.0",
        kind: "analysis",
        revision: 1,
        config: {
          sourceKey: [input.artifactId, input.revisionId, first.id].join(":"),
          format: "csv",
          backend: "trusted_statistics",
          method: source.method,
          dataDictionary: source.dataDictionary,
          preparation: {
            version: "1.0.0",
            confirmationDigest: preview.confirmationDigest,
            sourceDigest: preview.source.digest,
            snapshotDigest: preview.preparedSnapshotDigest,
          },
        },
      },
    },
  };
}
function expired(run: AgentRun) {
  return ["draft", "paused", "ready", "failed"].includes(run.status) && Date.parse(run.scope.validUntil) <= Date.now();
}
function replaceable(recipe: Recipe, run: AgentRun) {
  return (
    (expired(run) || (run.status === "cancelled" && !run.lastError)) &&
    !run.forgotten &&
    !recipe.results.runs.repository
      .records(run.id, "attempt")
      .some(
        (attempt) =>
          ["dispatch_intent_saved", "sent", "unknown_after_dispatch", "cancel_requested"].includes(
            String(attempt.payload.state),
          ) ||
          attempt.payload.sideEffectObservation === "unknown" ||
          ((attempt.payload.input as { name?: string } | null)?.name === "analysis_job" &&
            attempt.payload.state !== "failed_before_send"),
      )
  );
}
function attemptsFor(materials: KernelMaterials, recipe: Recipe, table: Observation) {
  const attempts = recipe.results.runs
    .list()
    .filter((run) => run.requestId.startsWith(recipe.requestPrefix))
    .sort(
      (a, b) =>
        Number(a.requestId.slice(recipe.requestPrefix.length)) - Number(b.requestId.slice(recipe.requestPrefix.length)),
    );
  for (const [index, run] of attempts.entries()) {
    const expected = runInput(materials, recipe, table, index + 1, run.scope.validUntil);
    if (
      run.forgotten ||
      run.requestId !== expected.requestId ||
      run.inputHash !== kernelHash(expected) ||
      run.goalRevision !== 1 ||
      run.goal !== expected.goal ||
      kernelHash(run.scope) !== kernelHash(expected.scope) ||
      (index < attempts.length - 1 && (run.status !== "cancelled" || !replaceable(recipe, run)))
    )
      agentFail("source_changed");
  }
  return attempts;
}

export function verifyObservationRun(db: StorageDatabase, projectId: string, run: AgentRun) {
  if (!run.requestId.startsWith(RUN)) return;
  if (run.status === "uncertain") agentFail("operation_unknown");
  const materials = new KernelMaterials(db, projectId);
  snapshot(materials, () => {
    const [, originalId, candidateId] = run.requestId.split(":");
    const original = sourceList(materials).filter(
      (item) => item.ref.runId === originalId && item.ref.output.name === "statistics.json",
    );
    const correction = adoptedCorrection(materials, candidateId);
    if (!correction.current || original.length !== 1) agentFail("source_changed");
    const recipe = recipeFor(materials, correction, original[0]?.ref ?? agentFail("source_missing"));
    const { table } = joinedTable(materials, recipe);
    if (!table || attemptsFor(materials, recipe, table).at(-1)?.id !== run.id) agentFail("source_changed");
  });
}
export function createObservationRun(materials: KernelMaterials, recipe: Recipe, request: Record<string, unknown>) {
  const { replaceCancelledRunId, replaceExpiredRunId } = request;
  if (replaceCancelledRunId !== undefined && replaceExpiredRunId !== undefined) throw new KernelFault("invalid_record");
  return withTransaction(materials.db, () => {
    const { table } = joinedTable(materials, recipe);
    if (!table || !adoptedCorrection(materials, recipe.correction.candidateId).current || recipe.reason)
      agentFail("source_changed");
    const attempts = attemptsFor(materials, recipe, table),
      last = attempts.at(-1);
    const runs = recipe.results.runs;
    if (replaceExpiredRunId !== undefined) {
      if (typeof replaceExpiredRunId !== "string" || last?.id !== replaceExpiredRunId || !expired(last) || !replaceable(recipe, last))
        agentFail("operation_unknown");
      runs.stop(last.id, "cancel");
      if (runs.finishStop(last.id).status !== "cancelled") agentFail("operation_unknown");
    } else if (replaceCancelledRunId !== undefined) {
      if (last?.status !== "cancelled" || !replaceable(recipe, last) || replaceCancelledRunId !== last.id)
        agentFail("operation_unknown");
    } else if (last) return last;
    return runs.create(
      runInput(materials, recipe, table, attempts.length + 1, new Date(Date.now() + 3600000).toISOString()),
    );
  });
}

export function verifyObservationCorrectionSide(
  materials: KernelMaterials,
  oldSourceRef: ResultsSourceRef,
  newSourceRef: ResultsSourceRef,
) {
  return snapshot(materials, () => {
    const before = parseResultsSourceRef(oldSourceRef),
      after = parseResultsSourceRef(newSourceRef);
    const nextJoin = materials.read(version(after.input)).material.tableJoin ?? agentFail("relation_mismatch");
    const correction = adoptedCorrection(materials, nextJoin.observation.candidateId);
    const recipe = recipeFor(materials, correction, before);
    const { table } = joinedTable(materials, recipe);
    if (!table || !sameVersion(table, after.input) || attemptsFor(materials, recipe, table).at(-1)?.id !== after.runId)
      agentFail("relation_mismatch");
    const next = verifiedDescriptiveSource(recipe.results, after);
    if (
      next.format !== "csv" ||
      sourceDifferences(recipe.results, recipe.source, next.source).length ||
      next.source.preparationCommitment.snapshotDigest !== recipe.preparedDigest
    )
      agentFail("source_changed");
    return { correction, reference: recipe.reference, rows: comparisonRows(recipe.source, next.source) };
  });
}
export function verifyObservationCorrectionPairs(
  materials: KernelMaterials,
  beforeRefs: readonly ResultsSourceRef[],
  afterRefs: readonly ResultsSourceRef[],
) {
  return snapshot(materials, () => {
    const before = exactPair(materials, beforeRefs),
      after = exactPair(materials, afterRefs);
    const sides = [
      verifyObservationCorrectionSide(materials, before.old.sourceRef, after.old.sourceRef),
      verifyObservationCorrectionSide(materials, before.next.sourceRef, after.next.sourceRef),
    ] as const;
    if (sides[0].correction.candidateId !== sides[1].correction.candidateId) agentFail("relation_mismatch");
    return { correction: sides[0].correction, before, after, sides };
  });
}

function sideProjection(materials: KernelMaterials, recipe: Recipe, lookupReview: (id: string) => string | null) {
  const { source, reference, results } = recipe;
  const side = {
    reference,
    rule: recipe.recipe.rule,
    method: source.method,
    dataDictionary: source.dataDictionary,
    counts: recipe.counts,
    preparation: recipe.preparation,
    preparedDigest: recipe.preparedDigest,
    joinDigest: recipe.joinDigest,
    joinCandidateId: null as string | null,
    joinReviewId: null as string | null,
    joinReceiptId: null as string | null,
    table: null as Observation | null,
    runId: null as string | null,
    runStatus: null as string | null,
    canReplace: false,
    reason: recipe.reason,
    sourceRef: null as ResultsSourceRef | null,
    rows: [] as ComparisonRow[],
    beforeSum: source.statistics.sum,
    afterSum: null as number | null,
    beforeUnits: analysisUnitSummaries(materials, source.ref),
    afterUnits: [] as ReturnType<typeof analysisUnitSummaries>,
  };
  try {
    const { joinCandidateId, table, reviewId, receiptId } = joinedTable(materials, recipe);
    side.joinCandidateId = joinCandidateId;
    side.joinReviewId = reviewId ?? (joinCandidateId ? lookupReview(joinCandidateId) : null);
    side.joinReceiptId = receiptId;
    side.table = table;
    if (!table) return side;
    const run = attemptsFor(materials, recipe, table).at(-1);
    if (!run) return side;
    side.runId = run.id;
    side.runStatus = run.status;
    side.canReplace = replaceable(recipe, run);
    if (run.status !== "completed") {
      side.reason = expired(run)
        ? "grant_expired"
        : (run.lastError ?? (run.status === "uncertain" ? "operation_unknown" : null));
      return side;
    }
    const outputs = sourceList(materials).filter(
      (item) => item.ref.runId === run.id && item.ref.output.name === "statistics.json",
    );
    if (outputs.length !== 1) agentFail("result_unproven");
    const ref = outputs[0]?.ref ?? agentFail("result_unproven");
    const next = verifiedDescriptiveSource(results, ref);
    if (
      !sameVersion(table, ref.input) ||
      sourceDifferences(results, source, next.source).length ||
      next.source.preparationCommitment.snapshotDigest !== recipe.preparedDigest
    )
      agentFail("source_changed");
    side.afterUnits = analysisUnitSummaries(materials, ref);
    side.rows = comparisonRows(source, next.source);
    side.afterSum = next.source.statistics.sum;
    side.sourceRef = ref;
  } catch (error) {
    side.reason = unavailableReason(error);
  }
  return side;
}

export function observationPlan(
  materials: KernelMaterials,
  candidateId: unknown,
  refs: unknown,
  lookupReview: (id: string) => string | null,
) {
  return snapshot(materials, () => {
    const correction = adoptedCorrection(materials, candidateId);
    const original = exactPair(materials, refs);
    const beforeRefs: Pair = [original.old.sourceRef, original.next.sourceRef];
    const recipes = [
      recipeFor(materials, correction, beforeRefs[0]),
      recipeFor(materials, correction, beforeRefs[1]),
    ] as const;
    const confirmationDigest = kernelHash({
      projectId: materials.projectId,
      beforeRefs,
      correctionId: correction.candidateId,
      edit: correction.confirmationDigest,
      joins: recipes.map((r) => r.joinDigest),
      prepared: recipes.map((r) => r.preparedDigest),
    });
    const sides = [
      sideProjection(materials, recipes[0], lookupReview),
      sideProjection(materials, recipes[1], lookupReview),
    ] as const;
    const afterRefs: Pair | null =
      sides[0].sourceRef && sides[1].sourceRef ? [sides[0].sourceRef, sides[1].sourceRef] : null;
    if (afterRefs) verifyObservationCorrectionPairs(materials, beforeRefs, afterRefs);
    return { recipes, view: { correction, beforeRefs, confirmationDigest, sides, complete: !!afterRefs, afterRefs } };
  });
}
