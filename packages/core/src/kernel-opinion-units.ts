import { agentFail, authorFactId, kernelHash, parseOpinionAuthorFact,
  type ManuscriptDocument, type OpinionAuthorChoice, type OpinionAuthorFact, type OpinionAuthorVersionRef, type ResultsSourceRef,
} from "@sestina/research";
import { analysisUnitsEvidence, analysisUnitSummaries } from "./kernel-analysis-units.js";
import { analysisTableJoinResultChoices, compareAnalysisTableJoinResults } from "./kernel-analysis-table-join-comparison.js";
import { withMaterialVerificationMemo, type KernelMaterials } from "./kernel-materials.js";

type UnitFact = Extract<OpinionAuthorFact, { kind: "analysis_units" }>;
type Source = Pick<UnitFact, "version" | "sectionId" | "blockId" | "sourceRef" | "via">;
type Summary = ReturnType<typeof analysisUnitSummaries>[number];

function factFor(source: Source, summary: Summary, supplementary: boolean) {
  const { reference, confirmationDigest, subjectField, group, effectiveRows, distinctSubjects, recordMean, supplement } = summary;
  return parseOpinionAuthorFact({ kind: "analysis_units", ...source, confirmationDigest, subjectField, group, effectiveRows,
    distinctSubjects, recordMean, ...(reference ? { referenceVersion: reference.version } : {}),
    ...(supplementary && supplement ? { supplement: { candidateId: supplement.candidateId, digest: supplement.digest,
      subjectMean: supplement.subjectMean, difference: supplement.difference } } : {}) });
}

function joinInput(materials: KernelMaterials, ref: ResultsSourceRef) {
  return materials.read({ artifactId: ref.input.artifactId, revisionId: ref.input.revisionId }).material.tableJoin;
}

/** A reference retained by a manuscript is direct. A compatible comparison run
 * may be chosen separately, but cannot masquerade as a manuscript source. */
export function opinionUnitChoices(materials: KernelMaterials, version: OpinionAuthorVersionRef, document: ManuscriptDocument) {
  const direct = new Map<string, Source>();
  const locations = document.sections.flatMap(section => section.blocks.map(block => ({ section, block })));
  for (const { section, block } of locations.sort((a,b) => Number(b.block.kind === "prose") - Number(a.block.kind === "prose"))) {
    for (const saved of block.resultSources) {
      const sourceRef = saved.ref;
      if (sourceRef.sourceKind !== "analysis-job" || sourceRef.output.name !== "statistics.json" ||
          saved.method.id !== "descriptive-statistics" || saved.method.version !== "2.0.0" ||
          !block.resultRefs.some(ref => kernelHash(ref) === kernelHash(sourceRef))) continue;
      if (!direct.has(sourceRef.runId)) direct.set(sourceRef.runId, { version, sectionId: section.id, blockId: block.id, sourceRef });
    }
  }
  const sources = new Map(direct);
  for (const item of direct.values()) {
    if (!joinInput(materials, item.sourceRef)) continue;
    const { candidates } = analysisTableJoinResultChoices(materials, { resultRef: item.sourceRef });
    for (const choice of candidates) {
      if (!choice.sourceRef || choice.status !== "ready" || sources.has(choice.runId)) continue;
      sources.set(choice.runId, { ...item, via: item.sourceRef, sourceRef: choice.sourceRef });
    }
  }
  const choices: OpinionAuthorChoice[] = [];
  for (const source of sources.values()) {
    for (const summary of analysisUnitSummaries(materials, source.sourceRef)) {
      for (const include of summary.supplement ? [false, true] : [false]) {
        const fact = factFor(source, summary, include);
        choices.push({ id: authorFactId(fact), fact });
      }
    }
  }
  return choices;
}

export function frozenUnits(materials: KernelMaterials, fact: UnitFact) {
  const { version, sectionId, blockId, sourceRef, via, group, confirmationDigest, supplement, subjectField } = fact;
  const proof = { sourceRef, group, confirmationDigest, ...(subjectField ? { subjectField } : {}),
    ...(supplement ? { candidateId: supplement.candidateId } : {}) };
  return withMaterialVerificationMemo(materials.db, materials.projectId, "frozen-units:" + kernelHash(fact), () => {
    if (via) {
      const pair = compareAnalysisTableJoinResults(materials, { resultRef: via, newSourceRef: sourceRef });
      if (pair.differences.length || pair.old.reference.artifactId !== pair.next.reference.artifactId)
        agentFail("opinion_binding_changed");
    }
    const data = analysisUnitsEvidence(materials, proof);
    const canonical = factFor({ version, sectionId, blockId, sourceRef, ...(via ? { via } : {}) }, data, Boolean(supplement));
    if (kernelHash(canonical) !== kernelHash(fact)) agentFail("opinion_binding_changed");
    return data;
  });
}

export function unitCaption(fact: UnitFact) {
  const label = fact.group.kind === "overall" ? "总体" : fact.group.group ?? "缺失分组";
  return [(fact.referenceVersion ? "对照表第 " + String(fact.referenceVersion) + " 版 · " : "") + label,
    "有效观测数 " + String(fact.effectiveRows), "不同主体标识数 " + String(fact.distinctSubjects ?? "未知"),
    "按记录计算的均值 " + String(fact.recordMean ?? "—"),
    ...(fact.supplement ? ["主体等权均值 " + String(fact.supplement.subjectMean)] : [])].join("，");
}
