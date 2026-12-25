import { KernelFault, agentFail, kernelHash, kernelRecord, kernelSha } from "@sestina/research";
import type { ResearchDeliberationKernel } from "./kernel-application.js";
import { saveAnalysisTableJoin, type SourceVersion } from "./kernel-analysis-table-join.js";
import { KernelMaterials } from "./kernel-materials.js";
import {
  OBSERVATION_HOST,
  OUTPUT,
  describe,
  previewObservation,
  readCorrection,
  readObservation,
  saveObservation,
  version,
  type Observation,
  type ObservationCorrection,
} from "./kernel-observation-source.js";
import {
  availablePairs,
  createObservationRun,
  observationPlan,
  snapshot,
  unavailableReason,
} from "./kernel-observation-reanalysis.js";
export { verifyObservationCorrectionPairs, verifyObservationCorrectionSide } from "./kernel-observation-reanalysis.js";
export type { Observation, ObservationCorrection, AdoptedCorrection } from "./kernel-observation-source.js";

type ReviewLookup = (id: string) => string | null;
function workspace(materials: KernelMaterials, lookupReview: ReviewLookup) {
  const observations: Observation[] = [],
    corrections: ObservationCorrection[] = [];
  const unavailable: { id: string; reason: string }[] = [];
  for (const artifact of materials.registeredArtifacts()) {
    const revision = artifact.revisions.find((row) => row.id === artifact.activeRevisionId);
    const data = revision?.managedMaterial;
    if (artifact.tombstone || !revision || !data || data.tableJoin || !/\.csv$/iu.test(data.name)) continue;
    const source = { artifactId: artifact.id, revisionId: revision.id };
    try {
      if (data.encoding !== "utf-8" || data.parser !== "csv-parse/6.1.0+sestina/1")
        agentFail("table_join_csv_required");
      observations.push(describe(materials, source));
    } catch (error) {
      unavailable.push({ id: revision.id, reason: unavailableReason(error) });
    }
  }
  const saved = materials.db.get("SELECT name FROM sqlite_schema WHERE name='research_material_candidates'")
    ? materials.db.all<{ candidate_id: string }>(
        "SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND status<>'forgotten' AND request_id LIKE ? ORDER BY rowid DESC",
        materials.projectId,
        OUTPUT + "%",
      )
    : [];
  for (const { candidate_id: id } of saved) {
    try {
      const correction = readCorrection(materials, id);
      corrections.push({ ...correction, reviewId: correction.reviewId ?? lookupReview(id) });
    } catch (error) {
      unavailable.push({ id, reason: unavailableReason(error) });
    }
  }
  return { observations, corrections, pairs: availablePairs(materials, unavailable), unavailable };
}

async function reviewCandidate(
  kernel: ResearchDeliberationKernel,
  capability: unknown,
  materials: KernelMaterials,
  candidateId: string,
  target: SourceVersion | null,
  reason: string,
  evidence: unknown,
  guard: () => void,
) {
  guard();
  const candidate = materials.candidate(candidateId);
  const envelope = {
    schemaVersion: "1.0.0",
    projectId: kernel.projectId,
    suggestion: JSON.stringify(evidence),
    source: { kind: "host", hostId: "sestina-observation-correction", invocationId: candidate.id },
    createdAt: candidate.createdAt,
  };
  let review = kernel.importReviewEnvelope({ ...envelope, envelopeHash: kernelHash(envelope) }, OBSERVATION_HOST);
  if (review.terminalOutcome) return review;
  if (review.status === "draft") review = await kernel.skipAssessment(review.id, review.version, capability);
  guard();
  if (!review.effectDraft) {
    const payload = target
      ? {
          kind: "append_revision",
          candidateId,
          artifactId: target.artifactId,
          expectedCurrentRevision: target.revisionId,
          reason,
        }
      : { kind: "register_material", candidateId, reason };
    review = kernel.prepareEffect(review.id, review.version, payload, capability);
  }
  return review;
}

export async function observationCorrection(
  kernel: ResearchDeliberationKernel,
  input: unknown,
  capability: unknown,
  assertWritable: () => void,
) {
  if (!input || typeof input !== "object" || !("action" in input)) throw new KernelFault("invalid_record");
  const request = structuredClone(input);
  const materials = new KernelMaterials(kernel.database, kernel.projectId);
  const lookupReview = (id: string) => kernel.hostDraftStatus(OBSERVATION_HOST, id)?.reviewId ?? null;
  if (request.action === "list") {
    kernelRecord(request, ["action"]);
    return snapshot(materials, () => workspace(materials, lookupReview));
  }
  if (request.action === "read") {
    const value = kernelRecord(request, ["action", "observation", "offset", "limit"]);
    return snapshot(materials, () => readObservation(materials, value));
  }
  if (request.action === "preview") return snapshot(materials, () => previewObservation(materials, request));
  if (request.action === "plan") {
    const value = kernelRecord(request, ["action", "candidateId", "beforeRefs"]);
    return observationPlan(materials, value.candidateId, value.beforeRefs, lookupReview).view;
  }
  assertWritable();
  if (request.action === "save") return saveObservation(materials, request, assertWritable);
  if (request.action === "review") {
    const value = kernelRecord(request, ["action", "candidateId"]);
    const correction = snapshot(materials, () => readCorrection(materials, value.candidateId));
    if (correction.reviewId) return kernel.readReview(correction.reviewId, capability).review;
    const id = correction.candidateId ?? agentFail("source_missing");
    const guard = () => {
      assertWritable();
      const current = readCorrection(materials, id);
      if (!current.current || current.corrected || current.confirmationDigest !== correction.confirmationDigest)
        throw new KernelFault("stale_object");
    };
    return reviewCandidate(
      kernel,
      capability,
      materials,
      id,
      version(correction.observation),
      correction.reason,
      { kind: "observation_field_correction", ...correction },
      guard,
    );
  }
  if (request.action !== "prepare_join" && request.action !== "create_run") throw new KernelFault("invalid_record");
  const value = kernelRecord(request, [
    "action",
    "candidateId",
    "beforeRefs",
    "side",
    "confirmationDigest",
    ...(request.action === "create_run" ? ["replaceCancelledRunId", "replaceExpiredRunId"] : []),
  ]);
  const side = value.side;
  if (side !== 0 && side !== 1) throw new KernelFault("invalid_record");
  kernelSha(value.confirmationDigest);
  const check = () => {
    assertWritable();
    const { recipes, view } = observationPlan(materials, value.candidateId, value.beforeRefs, lookupReview);
    if (!view.correction.current || view.confirmationDigest !== value.confirmationDigest) agentFail("source_changed");
    return { recipe: recipes[side], state: view.sides[side], pair: view.beforeRefs };
  };
  if (request.action === "create_run") {
    await kernel.agentRuns(capability);
    return createObservationRun(materials, check().recipe, value);
  }
  const { recipe, state, pair } = check();
  if (state.joinReviewId && state.table) return kernel.readReview(state.joinReviewId, capability).review;
  const saved = await saveAnalysisTableJoin(
    materials,
    { ...recipe.recipe, confirmationDigest: recipe.joinDigest },
    () => {
      assertWritable();
      if (!readCorrection(materials, value.candidateId).current) throw new KernelFault("stale_object");
    },
  );
  const reason = "原始观测更正后按同一版本对照表重新关联 / Rebuild the join with the frozen reference";
  return reviewCandidate(
    kernel,
    capability,
    materials,
    saved.candidateId,
    null,
    reason,
    {
      kind: "corrected_observation_join",
      pairedRunIds: pair.map(ref => ref.runId),
      correctionId: recipe.correction.candidateId,
      sourceRef: recipe.source.ref,
      observation: recipe.correction.corrected,
      reference: recipe.reference,
      rule: recipe.recipe.rule,
      counts: recipe.counts,
      joinDigest: recipe.joinDigest,
      preparedMaterialId: saved.candidateId,
    },
    check,
  );
}
