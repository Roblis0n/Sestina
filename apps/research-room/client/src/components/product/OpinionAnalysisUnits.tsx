import type { OpinionAuthorFactDto } from "../../api/opinions-dto.js";
import { AnalysisUnits } from "./AnalysisUnits.js";

export type OpinionAnalysisUnitsFact = Extract<OpinionAuthorFactDto, { kind: "analysis_units" }>;

export function analysisUnitsFactLabel(fact: OpinionAnalysisUnitsFact, en: boolean) {
  const say = (zh: string, english: string) => en ? english : zh;
  const format = (value: number | null) => value === null ? "—" :
    new Intl.NumberFormat(en ? "en" : "zh-CN", { maximumSignificantDigits: 15, useGrouping: false }).format(value);
  const group = fact.group.kind === "overall" ? say("总体", "Overall") :
    fact.group.kind === "missing" ? say("缺失分组", "Missing group") : fact.group.group;
  const reference = fact.referenceVersion && say(`第 ${fact.referenceVersion} 版`, `Reference v${fact.referenceVersion}`);
  return [
    ...(reference ? [reference] : []), group,
    say(`有效观测 ${fact.effectiveRows}`, `${fact.effectiveRows} valid observations`),
    say(`主体 ${format(fact.distinctSubjects)}`, `${format(fact.distinctSubjects)} subject IDs`),
    fact.supplement ? say(`主体等权 ${format(fact.supplement.subjectMean)}`, `equal-subject mean ${format(fact.supplement.subjectMean)}`)
      : say(`按记录均值 ${format(fact.recordMean)}`, `record-weighted mean ${format(fact.recordMean)}`),
    ...(fact.via ? [say("补充对照", "Supplementary comparison")] : []),
  ].join(" · ");
}

export function AnalysisUnitsFactSummary({ fact, en, compact }: { fact: OpinionAnalysisUnitsFact; en: boolean; compact?: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  return <div className="opinion-author-fact">
    {!compact && <p><strong>{analysisUnitsFactLabel(fact, en)}</strong></p>}
    <p>{say("主体字段", "Subject field")} · {fact.subjectField ?? say("未指定", "Unspecified")}</p>
    <details><summary>{say("稿件位置与来源版本", "Manuscript location and source revisions")}</summary>
      <p><code>{fact.version.revisionId} / {fact.sectionId} / {fact.blockId}</code></p>
      <p>{say("所选运行", "Selected run")} <code>{fact.sourceRef.runId}</code></p>
      {fact.via && <p>{say("稿件直接引用的对照运行", "Comparison run cited in the manuscript")} <code>{fact.via.runId}</code></p>}
    </details>
  </div>;
}

export function OpinionAnalysisUnits({ fact, projectId, en, onComputed, compact }: {
  fact: OpinionAnalysisUnitsFact; projectId: string; en: boolean; onComputed?: () => void; compact?: boolean;
}) {
  return <>
    <AnalysisUnitsFactSummary {...{ fact, en, compact }} />
    <AnalysisUnits {...{ projectId, en }} sourceRef={fact.sourceRef} group={fact.group}
      {...(onComputed && !fact.supplement ? { onComputed } : { evidence: fact, readOnly: true })} />
  </>;
}
