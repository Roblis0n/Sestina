import { useState } from "react";
import type { AnalysisTableJoinComparisonValuesDto, AnalysisTableJoinObservationTargetDto } from "../../api/analysis-table-join-dto.js";
import type { CorrectionPairDto, CorrectionPlanDto, CorrectionSideDto, CorrectionVersionKey } from "../../api/observation-correction-dto.js";
import type { ResultsSourceRefDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import { AnalysisUnits } from "./AnalysisUnits.js";

export function correctionMaterialHref(source: CorrectionVersionKey) {
  return `/project/materials?${new URLSearchParams({ artifact: source.artifactId, revision: source.revisionId }).toString()}`;
}

export function correctionPairKey(pair: CorrectionPairDto) {
  return pair.beforeRefs.map(source => `${source.runId}:${source.jobAttemptId}:${source.output.candidateId}`).join("|");
}

export function correctionNumberText(value: number | null | undefined, en: boolean) {
  return value == null ? "—" : new Intl.NumberFormat(en ? "en" : "zh-CN", { maximumSignificantDigits: 15, useGrouping: false }).format(value);
}

function statusText(value: string | null, en: boolean) {
  const labels: Record<string, [string, string]> = {
    draft: ["待授权", "Awaiting authorization"], awaiting_user: ["待确认", "Awaiting confirmation"], ready: ["已授权，待运行", "Authorized, ready to run"],
    running: ["正在运行", "Running"], paused: ["已暂停，可核验并继续", "Paused; verify and resume"],
    cancelled: ["已取消", "Cancelled"], cancel_requested: ["已请求取消", "Cancellation requested"], failed: ["运行失败", "Run failed"],
    completed: ["已完成", "Complete"], unknown: ["结果未知", "Outcome unknown"], uncertain: ["结果未知", "Outcome unknown"],
  };
  return value ? labels[value]?.[en ? 1 : 0] ?? (en ? "Status unavailable" : "状态暂不可读") : (en ? "Awaiting a run" : "待建立任务");
}

function groupName(group: AnalysisTableJoinObservationTargetDto, en: boolean) {
  if (group.kind === "group") return group.group;
  return group.kind === "overall" ? (en ? "Overall" : "总体") : (en ? "Missing group" : "缺失分组");
}

interface SideProps {
  projectId: string; en: boolean; readOnly: boolean; busy: boolean; before: ResultsSourceRefDto; side: CorrectionSideDto;
  onReview: (id: string) => void; onJoin: () => void; onRun: (replacement?: CorrectionRunReplacement) => void; onOpenRun: (id: string) => void; onRefresh: () => void;
}
export type CorrectionRunReplacement = { replaceCancelledRunId: string } | { replaceExpiredRunId: string };

function Statistics({ projectId, en, readOnly, before, side, onRefresh }: SideProps) {
  const [selected, setSelected] = useState(0);
  const say = (zh: string, english: string) => en ? english : zh;
  const row = side.rows[selected] ?? side.rows[0];
  if (!row || !side.sourceRef) return null;
  const group = row.kind === "group" && row.group !== null ? { kind: row.kind, group: row.group } as const
    : { kind: row.kind === "missing" ? "missing" : "overall", group: null } as const;
  const original = side.beforeUnits.find(unit => unit.group.kind === group.kind && unit.group.group === group.group);
  const corrected = side.afterUnits.find(unit => unit.group.kind === group.kind && unit.group.group === group.group);
  const point = (value: AnalysisTableJoinComparisonValuesDto) => value.reason === "group_absent" ? say("该组未出现", "Group absent")
    : value.reason === "no_valid_values" ? say("无有效值", "No valid values") : correctionNumberText(value.mean, en);
  return <>
    <div className="workflow-table-scroll correction-table" role="region" tabIndex={0} aria-label={say("本侧统计前后对照", "Before and after statistics for this side")}>
      <table>
        <caption>{say("按记录统计", "Record-weighted statistics")}</caption>
        <thead><tr><th scope="col">{say("范围", "Scope")}</th><th scope="col">{say("原均值", "Original mean")}</th><th scope="col">{say("原有效记录", "Original valid records")}</th><th scope="col">{say("更正均值", "Corrected mean")}</th><th scope="col">{say("更正有效记录", "Corrected valid records")}</th></tr></thead>
        <tbody>{side.rows.map(row => <tr key={`${row.kind}:${row.group ?? ""}`}>
          <th scope="row">{row.kind === "group" ? row.group : groupName({ kind: row.kind, group: null }, en)}</th>
          <td>{point(row.before)}</td><td>{row.before.effectiveRows}</td><td>{point(row.after)}</td><td>{row.after.effectiveRows}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p>{say("总体合计", "Overall sum")} · {correctionNumberText(side.beforeSum, en)} → {correctionNumberText(side.afterSum, en)}</p>
    <label>{say("查看分母与主体贡献的范围", "Scope for denominators and subject contributions")}
      <select value={selected} onChange={event => { setSelected(Number(event.target.value)); }}>
        {side.rows.map((row, index) => <option key={`${row.kind}:${row.group ?? ""}`} value={index}>{row.kind === "group" ? row.group : groupName({ kind: row.kind, group: null }, en)}</option>)}
      </select>
    </label>
    <dl className="correction-grid">
      <div><dt>{say("不同主体数", "Distinct subjects")}</dt><dd>{correctionNumberText(original?.distinctSubjects, en)} → {correctionNumberText(corrected?.distinctSubjects, en)}</dd></div>
      <div><dt>{say("主体等权补充均值", "Equal-subject supplemental mean")}</dt><dd>{correctionNumberText(original?.supplement?.subjectMean, en)} → {correctionNumberText(corrected?.supplement?.subjectMean, en)}</dd></div>
    </dl>
    {original && <AnalysisUnits projectId={projectId} en={en} sourceRef={before} group={original.group} evidence={original.supplement ? original : undefined}
      readOnly={readOnly} onComputed={onRefresh} label={say("原运行明细及主体等权补充", "Original run records and equal-subject analysis")} />}
    {corrected && <AnalysisUnits projectId={projectId} en={en} sourceRef={side.sourceRef} group={corrected.group} readOnly={readOnly} onComputed={onRefresh}
      label={say("更正运行明细及主体等权补充", "Corrected run records and equal-subject analysis")} />}
  </>;
}

function AnalysisSide(props: SideProps) {
  const { en, busy, readOnly, before, side, onReview, onJoin, onRun, onOpenRun } = props;
  const say = (zh: string, english: string) => en ? english : zh;
  const { runId, joinReviewId } = side;
  const method = side.method.id === "descriptive-statistics" && side.method.version === "2.0.0" ? side.method : undefined;
  const markers = method && Object.entries(method.preparation.missingMarkers).map(([column, tokens]) => `${column} · ${tokens.join(", ")}`);
  return <article className="correction-inset">
    <h3>{side.reference.name} · v{side.reference.version}</h3>
    <div className="correction-actions">
      <Button type="button" variant="quiet" onClick={() => { onOpenRun(before.runId); }}>{say("查看原运行", "Open original run")}</Button>
      <a href={correctionMaterialHref(side.reference)}>{say("查看本侧原映射表", "Inspect the original mapping for this side")}</a>
      {side.table && <a href={correctionMaterialHref(side.table)}>{say("查看已采纳的新派生表", "Open adopted corrected derived table")}</a>}
    </div>
    <details><summary>{say("原方法和匹配规则", "Original method and join rules")}</summary>
      <dl className="correction-grid"><div><dt>{say("方法", "Method")}</dt><dd>{side.method.id} · v{side.method.version}</dd></div>
        <div><dt>{say("匹配键", "Join keys")}</dt><dd>{side.rule.observationKey} → {side.rule.referenceKey}</dd></div>
        <div><dt>{say("补入列", "Joined columns")}</dt><dd>{side.rule.columns.map(column => `${column.referenceColumn} → ${column.outputColumn}`).join(", ")}</dd></div></dl>
      <p>{say("匹配／未匹配观测", "Matched / unmatched observations")} · {side.counts.matchedRows ?? "—"} / {side.counts.unmatchedRows ?? "—"}</p>
      {method && <dl className="correction-grid">
        <div><dt>{say("数值／分组／主体字段", "Value / group / subject fields")}</dt><dd>{method.variables.value} / {method.variables.group ?? "—"} / {method.variables.subject ?? "—"}</dd></div>
        <div><dt>{say("缺失值处理", "Missing-value handling")}</dt><dd>{say("保留记录并排除缺失值", "Retain records and exclude missing values")}{markers?.length ? ` · ${markers.join(" · ")}` : ""}</dd></div>
        <div><dt>{say("重复项处理", "Duplicate handling")}</dt><dd>{method.duplicates === "keep_all" ? say("保留所有记录", "Keep all records") : say("保留首条重复记录", "Keep the first duplicate record")}</dd></div>
      </dl>}
    </details>
    {side.preparation && <p>{say("新分析准备的有效／缺失／排除重复记录", "Prepared valid / missing / excluded duplicate records")} · {side.preparation.retainedValidValues} / {side.preparation.retainedMissingValues} / {side.preparation.excludedDuplicateRecords}</p>}
    <p role="status">{side.table ? statusText(side.runStatus, en) : side.joinReviewId ? say("派生表待正式审议", "Derived table awaits Review") : say("待生成新派生表", "Awaiting corrected derived table")}</p>
    {side.reason && <details><summary>{say("查看此侧状态说明", "Inspect this side's status")}</summary><p>{side.reason}</p></details>}
    <div className="correction-actions">
      {joinReviewId && !side.table && <Button type="button" disabled={busy} onClick={() => { onReview(joinReviewId); }}>{say("打开派生表审议", "Open derived-table Review")}</Button>}
      {!readOnly && !side.table && !side.joinReviewId && <Button type="button" disabled={busy} onClick={onJoin}>{say("生成新派生表并送审", "Prepare corrected derived table for Review")}</Button>}
      {!readOnly && side.table && !runId && <Button type="button" disabled={busy} onClick={() => { onRun(); }}>{say("建立本侧复算任务", "Create this side's analysis run")}</Button>}
      {!readOnly && runId && side.runStatus === "cancelled" && side.canReplace && <Button type="button" disabled={busy} onClick={() => { onRun({ replaceCancelledRunId: runId }); }}>{say("为已取消侧建立新尝试", "Create a new attempt for the cancelled side")}</Button>}
      {!readOnly && runId && side.reason === "grant_expired" && side.canReplace && <Button type="button" disabled={busy} onClick={() => { onRun({ replaceExpiredRunId: runId }); }}>{say("取消到期任务并建立新尝试", "Cancel expired run and create a new attempt")}</Button>}
      {runId && <Button type="button" disabled={busy} onClick={() => { onOpenRun(runId); }}>{side.sourceRef ? say("查看更正运行", "Open corrected run") : say("打开本侧任务与授权", "Open this run and its authorization")}</Button>}
    </div>
    <Statistics {...props} />
  </article>;
}

export function ObservationCorrectionAnalysis({ projectId, en, readOnly, busy, pairs, pair, plan, onSelect, onJoin, onRun, onReview, onOpenRun, onRefresh }: {
  projectId: string; en: boolean; readOnly: boolean; busy: boolean; pairs: CorrectionPairDto[]; pair?: CorrectionPairDto; plan?: CorrectionPlanDto;
  onSelect: (key: string) => void; onJoin: (side: 0 | 1) => void; onRun: (side: 0 | 1, replacement?: CorrectionRunReplacement) => void;
  onReview: (id: string) => void; onOpenRun: (id: string) => void; onRefresh: () => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  return <section aria-label={say("关联分析复算", "Recalculate linked analyses")}>
    <h2>{say("关联分析复算", "Recalculate linked analyses")}</h2>
    {!pairs.length ? <p role="status">{say("该来源没有可核验的成对原运行。", "No verifiable pair of original runs uses this source.")}</p> : <label>{say("成对原运行", "Pair of original runs")}
      <select value={pair ? correctionPairKey(pair) : ""} disabled={busy} onChange={event => { onSelect(event.target.value); }}>
        <option value="">{say("选择要复算的运行对", "Choose the pair to recalculate")}</option>
        {pairs.map(entry => <option key={correctionPairKey(entry)} value={correctionPairKey(entry)}>{([0, 1] as const).map(index => {
          const ref = entry.references[index];
          return `${ref.name} v${ref.version}${pairs.length > 1 ? ` · ${entry.beforeRefs[index].runId.slice(-7)}` : ""}`;
        }).join(" / ")}</option>)}
      </select>
    </label>}
    {plan && <div className="correction-grid">
      {([0, 1] as const).map(side => <AnalysisSide key={plan.beforeRefs[side].runId} projectId={projectId} en={en} readOnly={readOnly} busy={busy}
        before={plan.beforeRefs[side]} side={plan.sides[side]} onReview={onReview} onJoin={() => { onJoin(side); }}
        onRun={previous => { onRun(side, previous); }} onOpenRun={onOpenRun} onRefresh={onRefresh} />)}
    </div>}
  </section>;
}
