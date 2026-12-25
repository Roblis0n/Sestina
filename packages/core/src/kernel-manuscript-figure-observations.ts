import { AgentFault, KernelFault, agentFail, agentId, kernelHash, kernelRecord, type ManuscriptBlock } from "@sestina/research";
import { withReadSnapshot } from "@sestina/storage";
import { analysisTableJoinObservationDetails, compareAnalysisTableJoinResults, parseTableJoinObservationGroup, type TableJoinObservationGroup } from "./kernel-analysis-table-join-comparison.js";
import { KernelManuscripts } from "./kernel-manuscripts.js";
import { withMaterialVerificationScope } from "./kernel-materials.js";

export interface ManuscriptIdentity { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId: string }
interface FigureBlock { sectionId: string; block: ManuscriptBlock; figureNumber: number }

function selectedManuscript(manuscripts: KernelManuscripts, input: Record<string, unknown>) {
  for (const key of ["manuscriptId", "draftId", "artifactId", "revisionId"]) agentId(input[key]);
  const read = manuscripts.read({ manuscriptId: input.manuscriptId, draftId: input.draftId });
  const adoption = read.adoption;
  if (!adoption || adoption.artifactId !== input.artifactId || adoption.revisionId !== input.revisionId) agentFail("authority_required");
  const material = manuscripts.materials.read({ artifactId: adoption.artifactId, revisionId: adoption.revisionId });
  if (material.text !== read.markdown) agentFail("result_unproven");
  manuscripts.validateMaterial(material.material);
  const manuscript: ManuscriptIdentity = {
    manuscriptId: adoption.manuscriptId, draftId: adoption.draftId, artifactId: adoption.artifactId,
    revisionId: adoption.revisionId, receiptId: adoption.receiptId,
  };
  let figureNumber = 0;
  const figures: FigureBlock[] = read.manuscript.sections.flatMap(section => section.blocks.flatMap(block =>
    block.kind === "figure" ? [{ sectionId: section.id, block, figureNumber: ++figureNumber }] : []));
  return { manuscript, figures };
}

function figureSource(manuscripts: KernelManuscripts, entry: FigureBlock) {
  const ref = entry.block.figureRef;
  if (!ref) agentFail("result_unproven");
  const read = manuscripts.figures.readAdopted(ref), figure = read.document;
  if (read.adoption?.artifactId !== ref.artifactId || read.adoption.revisionId !== ref.revisionId ||
      figure.projectId !== manuscripts.projectId) agentFail("result_unproven");
  if (figure.spec.kind !== "group-mean-comparison" || figure.plotData.kind !== "group-mean-comparison")
    agentFail("figure_not_comparison");
  // This also checks frozen projections and all plotted bindings against the exact Run outputs.
  manuscripts.figureSummary(ref);
  const oldSourceRef = figure.plotData.sources.old.ref, newSourceRef = figure.plotData.sources.new.ref;
  if (kernelHash(entry.block.resultRefs) !== kernelHash([oldSourceRef, newSourceRef])) agentFail("result_unproven");
  const comparison = compareAnalysisTableJoinResults(manuscripts.materials, { resultRef: oldSourceRef, newSourceRef });
  if (comparison.differences.length) agentFail("observation_sources_incompatible");
  const plotData = figure.plotData;
  const groups = plotData.rows.flatMap<{ label: string; group: TableJoinObservationGroup }>(row => row.identity.kind === "value"
    ? [{ label: row.label, group: { kind: "group" as const, group: row.identity.value } }]
    : row.identity.kind === "missing" ? [{ label: row.label, group: { kind: "missing" as const, group: null } }] : []);
  if (!groups.length) agentFail("figure_has_no_supported_groups");
  return { figure, plotData, ref, oldSourceRef, newSourceRef, groups };
}

function inSnapshot<T>(manuscripts: KernelManuscripts, work: () => T): T {
  return withReadSnapshot(manuscripts.db, () => withMaterialVerificationScope(manuscripts.db, manuscripts.projectId, work));
}

export function manuscriptFigureObservationChoices(manuscripts: KernelManuscripts, input: unknown) {
  const value = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId"]);
  return inSnapshot(manuscripts, () => {
    const selected = selectedManuscript(manuscripts, value);
    return { figures: selected.figures.map(entry => {
      const base = { sectionId: entry.sectionId, blockId: entry.block.id, figureNumber: entry.figureNumber, caption: entry.block.figureCaption ?? "" };
      try {
        const source = figureSource(manuscripts, entry);
        return { ...base, status: "ready" as const, figureRef: source.ref, figureId: source.figure.figureId, groups: source.groups };
      } catch (error) {
        if (error instanceof AgentFault || error instanceof KernelFault) return { ...base, status: "unavailable" as const, reason: error.code };
        throw error;
      }
    }) };
  });
}

export function manuscriptFigureObservationDetails(manuscripts: KernelManuscripts, input: unknown) {
  const value = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId", "blockId", "group"]);
  agentId(value.blockId);
  const group: TableJoinObservationGroup = parseTableJoinObservationGroup(value.group);
  return inSnapshot(manuscripts, () => {
    const selected = selectedManuscript(manuscripts, value);
    const entry = selected.figures.find(figure => figure.block.id === value.blockId) ?? agentFail("relation_mismatch");
    const figure = figureSource(manuscripts, entry);
    if (!figure.groups.some(candidate => kernelHash(candidate.group) === kernelHash(group))) agentFail("figure_group_not_found");
    const row = figure.plotData.rows.find(candidate => group.kind === "group"
      ? candidate.identity.kind === "value" && candidate.identity.value === group.group
      : candidate.identity.kind === "missing") ?? agentFail("figure_group_not_found");
    const details = analysisTableJoinObservationDetails(manuscripts.materials,
      { resultRef: figure.oldSourceRef, newSourceRef: figure.newSourceRef, group });
    const plotSide = (side: typeof row.old) => ({ rawValue: side.rawValue, effectiveN: side.effectiveN, reason: side.reason });
    const oldPlot = plotSide(row.old), newPlot = plotSide(row.new);
    const check = (side: "before" | "after", plot: typeof oldPlot) => {
      let total = 0, count = 0;
      for (const observation of details.rows) {
        const value = observation[side];
        if (!value.counted) continue;
        if (value.value === null) agentFail("result_unproven");
        total += value.value;
        count++;
      }
      const mean = count ? total / count : null;
      if (count !== plot.effectiveN || mean !== plot.rawValue) agentFail("result_unproven");
    };
    check("before", oldPlot);
    check("after", newPlot);
    return { source: { manuscript: selected.manuscript, sectionId: entry.sectionId, blockId: entry.block.id,
      figureNumber: entry.figureNumber, figureRef: figure.ref, figureId: figure.figure.figureId,
      plotDataDigest: figure.figure.plotData.plotDataDigest, group, oldSourceRef: figure.oldSourceRef,
      newSourceRef: figure.newSourceRef, oldPlot, newPlot }, details };
  });
}
