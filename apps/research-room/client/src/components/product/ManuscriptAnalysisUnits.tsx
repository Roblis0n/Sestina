import { sameAnalysisRun } from "../../api/analysis-units-dto.js";
import type { ManuscriptBlockDto } from "../../api/manuscript-dto.js";
import { decodeResultsSources } from "../../api/results-dto.js";
import type { ComparisonFigureDocumentDto } from "../../api/figure-dto.js";
import { AnalysisUnitsForResult } from "./AnalysisUnits.js";

export function ManuscriptAnalysisUnits({ block, projectId, en, readOnly }: {
  block: ManuscriptBlockDto; projectId: string; en: boolean; readOnly: boolean;
}) {
  const sources = block.resultSources.flatMap(raw => {
    try { return decodeResultsSources({ sources: [raw] }).sources; }
    catch { return []; }
  });
  return <>{sources.filter(source => block.resultRefs.some(ref => sameAnalysisRun(ref, source.ref))).map(source =>
    <AnalysisUnitsForResult key={source.sourceId} {...{ source, projectId, en, readOnly }} />)}</>;
}

export function ManuscriptFigureAnalysisUnits({ spec, projectId, en, readOnly }: {
  spec: ComparisonFigureDocumentDto["spec"]; projectId: string; en: boolean; readOnly: boolean;
}) {
  return <>{(["old", "new"] as const).map(role => {
    const source = spec.sources[role];
    if (!sameAnalysisRun(source.ref, source.projection.ref)) return null;
    return <details key={role}>
      <summary>{role === "old" ? spec.oldLabel : spec.newLabel} · {en ? "Inspect figure analysis units" : "核对图形来源的统计口径"}</summary>
      <AnalysisUnitsForResult source={source.projection} {...{ projectId, en, readOnly }} />
    </details>;
  })}</>;
}
