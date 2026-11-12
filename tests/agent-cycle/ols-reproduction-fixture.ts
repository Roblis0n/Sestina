import { agentFixture } from "./agent-fixture.js";

export const reproductionOlsMethod = {
  schemaVersion: "1.0.0", id: "ols-hc3", version: "1.0.0", algorithm: "sestina-ols-hc3/1.0.0",
  variables: { subject: null, outcome: "y", predictors: ["x", "z"] }, missing: "complete_cases", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: { y: [], x: [], z: [] }, dictionary: { y: { meaning: "Synthetic score", unit: "points" }, x: { meaning: "Synthetic time", unit: "hours" }, z: { meaning: "Synthetic control", unit: "years" } }, observationUnit: "record", sampleUnit: "person" },
  independence: { design: "independent", rationale: "Synthetic technical acceptance only" },
};
export const reproductionOlsRows = Array.from({ length: 18 }, (_, i) => ({ x: i + 1, z: i % 4, y: 4 + 1.7 * i + .6 * (i % 4) + (i % 3 === 0 ? 1.2 : -.5) }));

export async function reproductionOlsFixture() {
  const f = await agentFixture(false, JSON.stringify(reproductionOlsRows), "synthetic-ols.json");
  const paperText = "Synthetic technical acceptance, not a real paper. Table 1, model A: the time coefficient is 1.7; the control coefficient is 0.6; the effective sample is 18; the reported standard error is 0.1. A secondary target is unavailable.";
  const paperCandidate = await f.k.intakeMaterial({ requestId: "ols-fixture-paper", name: "synthetic-paper.txt", mode: "text", text: paperText }, f.cap);
  const paperReview = f.k.createReview("Register synthetic paper", f.cap);
  const paperReady = await f.k.skipAssessment(paperReview.id, paperReview.version, f.cap);
  const paperPrepared = f.k.prepareEffect(paperReady.id, paperReady.version, { kind: "register_material", candidateId: paperCandidate.id, reason: "Synthetic technical fixture" }, f.cap);
  const effect = paperPrepared.effectDraft;
  if (!effect?.authorityCommandId) throw Error("paper_review_missing");
  const receipt = f.k.commitEffect(paperPrepared.id, paperPrepared.version, effect.previewHash, effect.authorityCommandId, f.cap);
  const paperId = receipt.resultingObjects.find(object => object.kind === "artifact")?.id;
  const paperRevision = receipt.resultingObjects.find(object => object.kind === "revision")?.id;
  if (!paperId || !paperRevision) throw Error("paper_receipt_missing");
  const paper = f.k.readMaterialSource({ artifactId: paperId, revisionId: paperRevision }, f.cap);
  const paperFragment = paper.fragments[0];
  if (!paperFragment) throw Error("paper_fragment_missing");
  const source = f.k.readMaterialSource({ artifactId: paperId, revisionId: paperRevision, fragmentId: paperFragment.id }, f.cap);
  if (!source.sourceRef) throw Error("paper_source_missing");
  const material = f.scope.materials[0];
  if (!material) throw Error("fixture_input_missing");
  const preview = f.k.previewAnalysisPreparation({ artifactId: material.artifactId, revisionId: material.revisionId, format: "json", method: reproductionOlsMethod }, f.cap);
  const workflow = { schemaVersion: "1.0.0", kind: "analysis", revision: 1, config: { sourceKey: `${material.artifactId}:${material.revisionId}:${material.fragmentIds[0]}`, format: "json", backend: "isolated_python", method: reproductionOlsMethod, dataDictionary: {}, preparation: { version: "1.0.0", confirmationDigest: preview.confirmationDigest, sourceDigest: preview.source.digest, snapshotDigest: preview.preparedSnapshotDigest } } };
  const quote = { ref: source.sourceRef, start: 0, end: source.text.length, quote: source.text };
  const target = (id: string, termId: string | null, metric: string, value: number, unit: string) => ({ id, kind: "numeric", source: quote, manualLocator: "Synthetic Table 1, model A", metric, definition: "Synthetic technical acceptance target", sample: "Declared synthetic records; paper sample identity unproven", reportedText: String(value), value, unit, precision: "exact synthetic assertion", requiredData: [], requiredCode: [], missing: [], mapping: null, reportedValueKind: "exact", olsMapping: { termId, metric }, rule: { kind: "absolute", absolute: 1e-8, reason: "Synthetic acceptance tolerance" } });
  const contract = { schemaVersion: "ols-reproduction/1.0.0", title: "Synthetic OLS technical acceptance", dataOrigin: "synthetic_demo", dataOriginNote: "Not a real paper reproduction", targets: [target("time", "field:x", "coefficient", 1.7, "points / hours"), target("control", "field:z", "coefficient", .6, "points / years"), target("sample", null, "effectiveRows", 18, "records")], workflow, patch: null, conditions: "Synthetic technical acceptance only", confirmed: true,
    ols: { paper: { source: quote, tableLocator: "Synthetic Table 1", modelColumn: "A", outcome: { name: "y", definition: "Synthetic score", unit: "points", localField: "y" }, predictors: [{ name: "x", definition: "Synthetic time", unit: "hours", localField: "x", role: "predictor" }, { name: "z", definition: "Synthetic control", unit: "years", localField: "z", role: "control" }], intercept: "included", weights: "none", sample: "Declared synthetic records", missing: "complete_cases", estimator: "ols", covariance: "hc3", tails: "two-sided", confidenceLevel: .95, referenceDistribution: "student-t", degreesOfFreedom: "n-k" }, selection: { kind: "prospective" } } };
  return { ...f, paper: source, workflow, contract, target };
}
