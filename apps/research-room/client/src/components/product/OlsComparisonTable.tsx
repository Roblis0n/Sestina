import type { OlsComparisonTableDto, OlsSampleRelationDto, ResultsSourceDto } from "../../api/results-dto.js";
import type { AnalysisOlsMethodDto } from "../../api/workflow-dto.js";
import { olsReason } from "./OlsResultsTable.js";

export const olsComparisonMetric = (metric: string, en: boolean) => ({
  coefficient: ["系数", "Coefficient"], standardError: ["HC3 标准误", "HC3 SE"],
  ci95Lower: ["95% CI 下限", "95% CI lower"], ci95Upper: ["95% CI 上限", "95% CI upper"],
  pTwoSided: ["双侧 p", "Two-sided p"], effectiveRows: ["有效样本 n", "Sample n"],
  tStatistic: ["t 统计量", "t statistic"], degreesOfFreedom: ["残差自由度", "Residual degrees of freedom"],
  rSquared: ["R²", "R²"], adjustedRSquared: ["调整 R²", "Adjusted R²"],
})[metric]?.[en ? 1 : 0] ?? metric;

export function OlsSampleRelation({ relation: r, en }: { relation: OlsSampleRelationDto; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  return <section className="ols-sample-relation" aria-label={say("两模型实际样本关系", "Actual sample relationship")}>
    <h5>{r.status === "same" ? say("已证明使用相同记录", "Same records verified") : r.status === "different" ? say("已证明使用不同记录", "Different records verified") : say("无法证明样本关系", "Sample relationship unproven")}</h5>
    <dl className="workflow-counts">
      {[[say("左模型 n", "Left n"),r.leftN], [say("右模型 n", "Right n"),r.rightN], [say("共同记录", "Common records"),r.commonN], [say("仅左模型", "Left only"),r.leftOnlyN], [say("仅右模型", "Right only"),r.rightOnlyN]].map(([label,value]) => <div key={String(label)}><dt>{label}</dt><dd>{value ?? say("无法证明", "Unproven")}</dd></div>)}
    </dl>
    <p>{r.reason === "verified_source_records" ? say("依据同一确切输入与解析身份下、已核验准备快照中的来源记录位置。样本数相同或主体名称相同不能代替记录对应证明。", "Based on source record positions in verified preparation snapshots under the same exact input and parse identity. Equal counts or subject names cannot establish correspondence.") : r.reason === "input_identity_mismatch" ? say("确切输入版本或解析身份不一致。本轮不支持跨来源共同样本执行。", "Exact input revisions or parse identities differ. Common-sample execution across sources is not supported.") : say("结果可核验，但现有受管记录不足以证明样本对应关系。", "Results are verifiable, but managed records cannot establish sample correspondence.")}</p>
  </section>;
}

export function OlsModelConditions({ method, label, en }: { method: AnalysisOlsMethodDto; label: string; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  return <section className="ols-model-conditions" aria-label={label}>
    <h5>{label}</h5>
    <p>Y: {method.variables.outcome} · X: {method.variables.predictors.join(" + ")}</p>
    <p>{say("含截距，无权重；完整案例，保留重复记录。", "Intercept included, no weights; complete cases, duplicate records retained.")} OLS＋HC3 · Student-t · 95% CI</p>
    <dl>{[method.variables.outcome,...method.variables.predictors].map(field => <div key={field}><dt>{field}</dt><dd>{method.preparation.dictionary[field]?.meaning ?? say("含义未知", "Meaning unknown")} · {method.preparation.dictionary[field]?.unit ?? say("单位未知", "Unit unknown")} · {say("缺失标记", "Missing markers")}: {JSON.stringify(method.preparation.missingMarkers[field])}</dd></div>)}</dl>
    <p>{say("观察单位／样本单位", "Observation / sample unit")}: {method.preparation.observationUnit ?? say("未知", "Unknown")} / {method.preparation.sampleUnit ?? say("未知", "Unknown")}</p>
    <p>{say("研究者的独立观测假设", "Researcher's independence assumption")}: {method.independence.rationale}</p>
  </section>;
}

export function OlsComparisonTable({ comparison, en, onEvidence }: { comparison: OlsComparisonTableDto; en: boolean; onEvidence?: (sourceId: ResultsSourceDto["sourceId"]) => void }) {
  const say = (zh: string, english: string) => en ? english : zh;
  return <section className="ols-comparison-table" aria-label={say("正式双模型并列表", "Formal two-model table")}>
    <OlsSampleRelation relation={comparison.sampleRelation} en={en} />
    <div className="workflow-table-scroll" role="region" tabIndex={0} aria-label={say("双模型结果表，可横向滚动", "Two-model results table; horizontally scrollable")}>
      <table><caption>{say("OLS 系数、HC3 标准误与95%区间；各列绑定独立实际输出。", "OLS coefficients, HC3 standard errors and 95% intervals; each column is bound to an independent actual output.")}</caption>
        <thead><tr><th scope="col">{say("变量／单位", "Term / unit")}</th><th scope="col">{say("指标", "Metric")}</th>{comparison.columns.map((column,index) => <th scope="col" key={column.sourceId}>{say(index === 0 ? "左列" : "右列", index === 0 ? "Left" : "Right")} · {column.label}</th>)}</tr></thead>
        <tbody>{comparison.rows.map(row => <tr key={row.id}><th scope="row">{row.termId === "intercept" ? say("截距", "Intercept") : row.label}<small>{row.unit ?? say("单位未知", "Unit unknown")}</small></th><td>{olsComparisonMetric(row.metric,en)}</td>{row.cells.map(cell => {
          const text = cell.status === "not_in_model" ? say("未纳入该变量", "Not included") : cell.status === "mapping_conflict" ? say("含义或单位对应未证明", "Meaning or unit correspondence unproven") : cell.status === "representation_unavailable" ? say("数值表示不可用", "Numeric representation unavailable") : cell.status === "not_estimable" ? `${say("已纳入但不可估计", "Included; not estimable")} (${olsReason(cell.reason,en) ?? say("原因未知", "Reason unknown")})` : cell.status === "probability_underflow" ? `${cell.display} · ${say("概率下溢，保留对数概率", "Probability underflow; logarithm retained")}` : cell.display;
          return <td key={cell.sourceId} data-cell-status={cell.status}>{onEvidence && cell.bindingId ? <button type="button" className="ols-cell-evidence" onClick={() => { onEvidence(cell.sourceId); }}>{text}</button> : text}</td>;
        })}</tr>)}</tbody>
      </table>
    </div>
    <p>{say("未纳入、不可估计、概率下溢与数值表示不可用分别标识。系数变化及 p 值是否跨阈值，不证明系数差异显著、因果关系、机制或稳健性。", "Not included, not estimable, probability underflow and unavailable numeric representation are distinct states. Coefficient changes and p values crossing a threshold do not establish a significant coefficient difference, causality, a mechanism or robustness.")}</p>
    <details><summary>{say("完整变量设定与确切来源", "Complete model settings and exact sources")}</summary><div className="ols-model-pair">{comparison.columns.map(column => <div key={column.sourceId}><OlsModelConditions method={column.method} label={column.label} en={en} /><p>Run: {column.ref.runId}<br />modelId: {column.modelId}<br />{say("输出摘要", "Output digest")}: {column.ref.output.digest}</p></div>)}</div></details>
  </section>;
}
