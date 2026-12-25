import { agentFail, agentId, kernelHash, kernelRecord, parseKernelReview, type ResultsSourceRef } from "@sestina/research";
import { withReadSnapshot } from "@sestina/storage";
import { withMaterialVerificationScope, type KernelMaterials } from "./kernel-materials.js";
import { KernelResults } from "./kernel-results.js";
import { analysisUnitSummaries, analysisUnitsEvidence } from "./kernel-analysis-units.js";
import { readCorrection } from "./kernel-observation-source.js";
import { analysisUnitUses } from "./kernel-analysis-unit-uses.js";
import { KernelRevisionDeliveries } from "./kernel-revision-deliveries.js";

interface Paper {
  manuscriptId: string; baseDraftId: string; title: string; version: number; active: boolean; runIds: string[];
  history: { historyId: string; replyCount: number; files: string[]; attachments: { itemId: string; revisionId: string }[] }[];
}

// Reachability is evidence of use, not a judgment on the author's conclusions.
export function correctionImpact(materials: KernelMaterials, input: unknown) {
  const { observation, candidateId } = kernelRecord(input, ["observation", "candidateId"]);
  const { artifactId, revisionId } = kernelRecord(observation, ["artifactId", "revisionId"]);
  agentId(artifactId); agentId(revisionId);
  const matches = (v: { artifactId: string; revisionId: string } | undefined) =>
    v?.artifactId === artifactId && v.revisionId === revisionId;
  const { db, projectId } = materials;
  return withReadSnapshot(db, () => withMaterialVerificationScope(db, projectId, () => {
    materials.read({ artifactId, revisionId });
    const change = candidateId === undefined ? undefined : readCorrection(materials, candidateId);
    if (change && !matches(change.observation)) agentFail("relation_mismatch");
    const unavailable: string[] = [];
    const papers = new Map<string, Paper>();
    const deliveries = new KernelRevisionDeliveries(db, projectId);
    const artifacts = materials.registeredArtifacts().filter(a => !a.tombstone);
    const revisions = artifacts.flatMap(a => a.revisions.map(r => ({ artifactId: a.id, revisionId: r.id, material: r.managedMaterial })));
    const derived = revisions.filter(v => matches(v.material?.tableJoin?.observation)).map(v => ({
      artifactId: v.artifactId, revisionId: v.revisionId, name: v.material?.name, reference: v.material?.tableJoin?.reference,
    }));
    const inputs = new Set([revisionId, ...derived.map(d => d.revisionId)]);
    const runs = new KernelResults(db, projectId).sources().sources.flatMap(({ ref }) => {
      if (ref.sourceKind !== "analysis-job" || ref.output.name !== "statistics.json" || !inputs.has(ref.input.revisionId)) return [];
      try {
        const summary = analysisUnitSummaries(materials, ref).find(s => s.group.kind === "overall");
        if (!summary) { unavailable.push(ref.runId); return []; }
        const record = change ? (() => {
          const view = analysisUnitsEvidence(materials, { sourceRef: ref, group: summary.group,
            confirmationDigest: summary.confirmationDigest });
          if (!matches(view.observation ?? ref.input)) agentFail("relation_mismatch");
          const row = view.rows[change.record - 1];
          if (row?.sourceRecord !== change.record) agentFail("result_unproven");
          return { ...row, valueField: view.method.variables.value === change.column };
        })() : null;
        const uses = analysisUnitUses(materials, ref);
        if (uses.unavailable) unavailable.push(ref.runId + " · " + String(uses.unavailable));
        const used = (source: ResultsSourceRef) => source.runId === ref.runId && kernelHash(source) === kernelHash(ref);
        for (const u of uses.items) {
          if (u.kind === "reply") continue;
          const key = u.revisionId;
          const paper: Paper = papers.get(key) ?? { manuscriptId: u.manuscriptId, baseDraftId: u.draftId, title: u.title,
            version: u.version, active: u.current, runIds: [], history: [] };
          if (!paper.runIds.includes(ref.runId)) paper.runIds.push(ref.runId);
          papers.set(key, paper);
        }
        const resultMaterials = revisions.flatMap(({material:m,artifactId,revisionId}) =>
          m?.results?.sourceRefs.some(used) ? [{artifactId,revisionId,name:m.name}] : []);
        const figureMaterials = revisions.flatMap(({material:m,artifactId,revisionId}) =>
          m?.figure?.sourceRefs.some(used) ? [{artifactId,revisionId,name:m.name}] : []);
        return [{ sourceRef: ref, record, referenceVersion: summary.reference?.version ?? null,
          derivedName: materials.read({ artifactId: ref.input.artifactId, revisionId: ref.input.revisionId }).material.name,
          summary, uses, resultMaterials, figureMaterials, results: resultMaterials.map(r => r.revisionId),
          figures: figureMaterials.map(r => r.revisionId) }];
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        unavailable.push(ref.runId + " · " + error.message);
        return [];
      }
    });
    const sources = new Set(runs.map(r => kernelHash(r.sourceRef)));
    for (const id of new Set([...papers.values()].map(p => p.manuscriptId))) {
      const { history, issues } = deliveries.linkedHistory(id);
      unavailable.push(...issues);
      for (const h of history) {
        const paper = papers.get(h.selection.revisionId);
        if (paper?.baseDraftId !== h.selection.draftId || paper.manuscriptId !== id) continue;
        const { entries } = h.selection.revisionDelivery;
        paper.history.push({ historyId: h.historyId, replyCount: entries.length,
          files: h.files.map(f => f.path), attachments: entries.flatMap(entry => {
            const group = entry.groupObservations;
            return group && (sources.has(kernelHash(group.resultRef)) || sources.has(kernelHash(group.newSourceRef)))
              ? [{ itemId: group.itemId, revisionId: entry.replies.revisionId }] : [];
          }) });
      }
    }
    // Navigation only. A suggestion can preselect an existing pair, never
    // establish authority, prove completion or bypass observationPlan.
    const linked = new Set<string>();
    if (change?.corrected) {
      for (const row of db.all<{data:string}>("SELECT data FROM research_reviews WHERE project_id=? AND status='committed'", projectId)) {
        const review = parseKernelReview(JSON.parse(row.data));
        if (review.source.kind !== "host" || !review.suggestion.includes("corrected_observation_join")) continue;
        let note: unknown;
        try { note = JSON.parse(review.suggestion); } catch { continue; }
        if (!note || typeof note !== "object" || !("kind" in note) || note.kind !== "corrected_observation_join" ||
            !("correctionId" in note) || note.correctionId !== candidateId || !("sourceRef" in note)) continue;
        const digest = kernelHash(note.sourceRef);
        const match = runs.find(run => kernelHash(run.sourceRef) === digest);
        if (!match) continue;
        linked.add(match.sourceRef.runId);
        if ("pairedRunIds" in note && Array.isArray(note.pairedRunIds) && note.pairedRunIds.length === 2 &&
            note.pairedRunIds.includes(match.sourceRef.runId)) {
          for (const id of note.pairedRunIds) if (typeof id === "string" && runs.some(run => run.sourceRef.runId === id)) linked.add(id);
        }
      }
    }
    const resumeRunIds = linked.size === 2 ? runs.filter(run => linked.has(run.sourceRef.runId))
      .sort((a,b) => (a.referenceVersion ?? 0) - (b.referenceVersion ?? 0)).map(run => run.sourceRef.runId) : [];
    return { derived, runs, resumeRunIds, papers: [...papers.values()].sort((a,b) => Number(b.active)-Number(a.active) || b.version-a.version), unavailable };
  }));
}
