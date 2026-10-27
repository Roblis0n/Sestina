import type { OpinionPreviewDto } from "../../api/opinions-dto.js";

/** Prepare a local matrix export from the exact selected draft. A fresh Kernel
 * projection is required whenever the draft binds reproduction comparisons. */
export async function prepareOpinionMatrixExport(
  preview: OpinionPreviewDto,
  format: "markdown" | "json",
  readCurrent: () => Promise<OpinionPreviewDto>,
): Promise<string> {
  const hasReproductionRefs = preview.round.items.some((item) => (item.reproductionRefs?.length ?? 0) > 0);
  if (!hasReproductionRefs)
    return format === "markdown" ? preview.matrixMarkdown : JSON.stringify(preview.round, null, 2);

  const fresh = await readCurrent();
  if (fresh.candidateId !== preview.candidateId || fresh.roundCandidateId !== preview.roundCandidateId || fresh.draftId !== preview.draftId)
    throw Error("opinion_export_revision_changed");
  const entries = (round: OpinionPreviewDto["round"]) => round.items.flatMap((item) => (item.reproductionRefs ?? []).map((ref) => ({ itemId: item.id, ref })));
  const expected = entries(preview.round), actual = entries(fresh.round);
  if (JSON.stringify(expected) !== JSON.stringify(actual)) throw Error("opinion_export_revision_changed");
  const refs = actual.map(({ itemId, ref }) => ({ itemId, reportId: ref.reportId, targetId: ref.targetId }));
  const statuses = fresh.reproductionStatuses ?? [];
  if (!refs.length || statuses.length !== refs.length || refs.some((ref) => {
    const status = statuses.find((row) => row.itemId === ref.itemId && row.reportId === ref.reportId && row.targetId === ref.targetId);
    return !status || status.status === "unverifiable";
  })) throw Error("reproduction_source_unverifiable");

  if (format === "markdown") return fresh.matrixMarkdown;
  return JSON.stringify({
    format: "sestina-opinion-matrix-export",
    schemaVersion: "1.0.0",
    candidateId: fresh.candidateId,
    roundCandidateId: fresh.roundCandidateId,
    draftId: fresh.draftId,
    previewHash: fresh.previewHash,
    round: fresh.round,
    reproductionStatuses: statuses,
  }, null, 2);
}
