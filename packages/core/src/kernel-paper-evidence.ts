import {
  agentFail, kernelHash, type ComparisonFigureSettings, type ManuscriptEditReview, type ResultsSourceRef,
} from "@sestina/research";
import { analysisTableJoinOverallObservationDetails, compareAnalysisTableJoinResults, type ComparisonRow } from "./kernel-analysis-table-join-comparison.js";
import { analysisUnitSummaries } from "./kernel-analysis-units.js";
import type { ManuscriptEditEvidence } from "./kernel-manuscript-edit-evidence.js";
import { reviewedManuscriptSentences } from "./kernel-manuscript-results-review.js";
import { withMaterialVerificationMemo, type KernelMaterials } from "./kernel-materials.js";

type Row = Pick<ComparisonRow, "kind" | "group" | "before" | "after">;

export function paperFigureChanges(
  groups: ComparisonFigureSettings["groups"], beforeRows: readonly Row[], afterRows: readonly Row[],
) {
  return groups.map(({ label, identity }) => {
    function values(rows: readonly Row[]) {
      const row = rows.find(item => identity.kind === "value"
        ? item.kind === "group" && item.group === identity.value
        : item.kind === identity.kind) ?? agentFail("result_unproven");
      const point = ({ mean, effectiveRows, reason }: Row["before"]) => ({ mean, effectiveRows, state: reason ?? "present" });
      return { old: point(row.before), new: point(row.after) };
    }
    return { label, before: values(beforeRows), after: values(afterRows) };
  });
}

/** Replacing the computation invalidates even a verbatim sentence's earlier verification. */
export function reviewedCorrectionSentences(text: string, reviews: readonly ManuscriptEditReview[],
  evidence: readonly Pick<ManuscriptEditEvidence, "id" | "scope">[]) {
  return reviewedManuscriptSentences("", text, true, reviews, evidence);
}

const caption = (side: Row["before"]) => side.reason === "group_absent" ? "未出现 / absent"
  : side.reason === "no_valid_values" ? "无有效值 / no valid values (n=0)" : String(side.mean) + " (n=" + String(side.effectiveRows) + ")";

/** IDs address a particular pair of frozen runs. A record's group assignment and
 * its numerical contribution are distinct parts of the evidence. */
export function paperEvidence(materials: KernelMaterials, refs: readonly ResultsSourceRef[]): ManuscriptEditEvidence[] {
  const resultRef = refs[0] ?? agentFail("relation_mismatch");
  const newSourceRef = refs[1] ?? agentFail("relation_mismatch");
  const pair = { resultRef, newSourceRef };
  return withMaterialVerificationMemo(materials.db, materials.projectId, "paper-evidence:" + kernelHash(pair), () => {
    const comparison = compareAnalysisTableJoinResults(materials, pair);
    if (comparison.differences.length || refs.length !== 2) agentFail("relation_mismatch");
    const oldVersion = comparison.old.reference.version, newVersion = comparison.next.reference.version;
    const items: ManuscriptEditEvidence[] = [];
    const add = (row: Omit<ManuscriptEditEvidence, "id" | "scope">) => {
      items.push({ ...row, scope: "direct", id: "mev_" + kernelHash([pair, row]).slice(0, 32) });
    };
    for (const { kind, group, before, after } of comparison.rows) {
      const label = kind === "overall" ? "总体 / Overall" : group ?? "缺失分组 / Missing group";
      add({ kind, label, group, oldVersion, newVersion, before, after,
        reason: "v" + String(oldVersion) + " · " + caption(before) + " → v" + String(newVersion) + " · " + caption(after),
        observations: { ...pair, group: { kind, group } } });
    }
    const details = analysisTableJoinOverallObservationDetails(materials, pair);
    const detail = (side: (typeof details.rows)[number]["before"]) => [
      side.referenceRecord === null ? "未匹配 / unmatched" : "#" + String(side.referenceRecord) + " → " + (side.group ?? "∅"),
      side.value ?? "NA", side.counted ? "计入 / included" :
        side.status === "missing_value" ? "缺失，未计入 / missing, excluded" : "重复，未计入 / duplicate, excluded",
    ].join(" · ");
    const affected = new Set(details.rows.filter(row => row.before.group !== row.after.group).map(row => row.after.group));
    for (const row of details.rows) {
      if (details.rows.length > 256 && !affected.has(row.after.group)) continue;
      const group = row.after.group;
      const kind = group === null ? "missing" : "group";
      add({ kind, group, oldVersion, newVersion, label: "#" + String(row.observationRecord) + " · " + row.key,
        reason: "v" + String(oldVersion) + " · " + detail(row.before) + " → v" + String(newVersion) + " · " + detail(row.after),
        observations: { ...pair, group: { kind, group } } });
    }
    for (const side of [comparison.old, comparison.next]) {
      const sourceRef = side.sourceRef;
      for (const summary of analysisUnitSummaries(materials, sourceRef)) {
        if (summary.group.kind !== "overall") continue;
        const label = "v" + String(side.reference.version) + " · " + (summary.subjectField ?? "记录 / Records");
        add({ kind: "method", label, group: null, sourceRef,
          reason: "n=" + String(summary.effectiveRows) + " · " + String(summary.distinctSubjects ?? "?") + " 个主体 / subjects · mean=" + String(summary.recordMean ?? "∅") +
            "\n" + sourceRef.runId + " · " + sourceRef.output.digest });
        if (summary.supplement) add({ kind: "overall", group: null, sourceRef,
          label: label + " · 主体等权 / equal weight",
          reason: "mean=" + String(summary.supplement.subjectMean) + " · " + summary.supplement.candidateId + " · " + summary.supplement.digest });
      }
    }
    return items;
  });
}

export function selectedPaperEvidence(rows: ManuscriptEditEvidence[], reviews: readonly ManuscriptEditReview[]) {
  const ids = new Set(reviews.flatMap(review => review.evidenceIds));
  const selected = rows.filter(row => ids.has(row.id));
  if (selected.length !== ids.size) agentFail("source_changed");
  return selected;
}
