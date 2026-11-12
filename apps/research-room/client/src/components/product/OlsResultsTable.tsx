import type { ResultsSourceDto } from "../../api/results-dto.js";

export function olsReason(reason: string | null | undefined, en: boolean): string | null {
  if (!reason) return null;
  const messages: Record<string, [string, string]> = {
    insufficient_sample: ["完整案例少于模型参数数", "Fewer complete cases than model parameters"],
    constant_predictor: ["自变量为常量，无法与截距区分", "A constant predictor cannot be distinguished from the intercept"],
    rank_deficient: ["设计矩阵秩亏，系数不能唯一确定", "Rank-deficient design; coefficients are not unique"],
    ill_conditioned: ["设计矩阵严重病态，超过数值容差", "Severely ill-conditioned design exceeds numerical tolerance"],
    non_finite_input: ["输入包含非有限数值", "Input contains a non-finite value"],
    insufficient_residual_degrees_of_freedom: ["无正的残差自由度，无法推断", "No positive residual degrees of freedom for inference"],
    perfect_fit: ["数值上完美拟合，无法估计有效稳健推断", "Numerically perfect fit; robust inference is unavailable"],
    near_unit_leverage: ["杠杆值接近1，HC3推断不可估计", "Leverage approaches one; HC3 inference is unavailable"],
    zero_standard_error: ["标准误为零，无法作有效推断", "Zero standard error; inference is unavailable"],
    constant_outcome: ["因变量为常量，拟合优度无定义", "Constant outcome; goodness of fit is undefined"],
    t_out_of_range: ["t值超出可表示范围", "The t statistic exceeds the representable range"],
    interval_unrepresentable: ["区间超出可表示范围", "The interval exceeds the representable range"],
    numerical_failure: ["数值计算无法满足固定容差", "Numerical calculation does not satisfy the fixed tolerances"],
    representation_unavailable: ["该项超出可安全保存的数值范围；其他有效项保留", "This item exceeds the safely persisted numeric range; other valid items are retained"],
  };
  return messages[reason]?.[en ? 1 : 0] ?? reason;
}
const number = (value: number | null | undefined, reason: string | null | undefined, en: boolean): string =>
  typeof value === "number" && Number.isFinite(value) ? value.toPrecision(8).replace(/(\.\d*?[1-9])0+(?=e|$)/, "$1").replace(/\.0+(?=e|$)/, "") : `${reason === "representation_unavailable" ? en ? "Not representable" : "超出保存范围" : en ? "Not estimable" : "不可估计"}${reason ? ` (${olsReason(reason, en)})` : ""}`;

export function OlsResultsTable({ source, en }: { source: ResultsSourceDto; en: boolean }) {
  if (source.method.id !== "ols-hc3" || !source.statistics.ols) return null;
  const method = source.method, stats = source.statistics.ols;
  const commonSample = source.preparationCommitment?.version === "2.0.0";
  const say = (zh: string, english: string) => en ? english : zh;
  const yUnit = method.preparation.dictionary[method.variables.outcome]?.unit;
  return <section aria-label={say("OLS＋HC3 已核验结果", "Verified OLS + HC3 results")}>
    <h4>{say("回归系数与95%置信区间", "Regression coefficients and 95% confidence intervals")}</h4>
    <p>Y: {method.variables.outcome} · X: {method.variables.predictors.join(" + ")} · {say("固定含截距，无权重", "Intercept included, no weights")}</p>
    <dl className="workflow-counts">
      <div><dt>{say("有效样本 n", "Effective sample n")}</dt><dd>{stats.n}</dd></div>
      <div><dt>{say("残差自由度 n−k", "Residual degrees of freedom n−k")}</dt><dd>{number(stats.degreesOfFreedom, stats.reason, en)}</dd></div>
      <div><dt>R²</dt><dd>{number(stats.rSquared, stats.fitUndefinedReason, en)}</dd></div>
      <div><dt>{say("调整 R²", "Adjusted R²")}</dt><dd>{number(stats.adjustedRSquared, stats.fitUndefinedReason, en)}</dd></div>
    </dl>
    <div className="workflow-table-scroll ols-coefficient-table" role="region" tabIndex={0} aria-label={say("回归系数表，可横向滚动", "Regression coefficient table; horizontally scrollable")}>
      <table><caption>{say("OLS 点估计，HC3稳健标准误；Student-t 近似推断，双侧95%置信区间。", "OLS estimates, HC3 robust standard errors; approximate Student-t inference and two-sided 95% confidence intervals.")}</caption>
        <thead><tr><th>{say("回归项", "Term")}</th><th>{say("单位", "Unit")}</th><th>{say("系数", "Coefficient")}</th><th>HC3 SE</th><th>t</th><th>{say("双侧 p", "Two-sided p")}</th><th>95% CI</th><th>{say("状态／原因", "Status / reason")}</th></tr></thead>
        <tbody>{stats.coefficients.map(c => { const field = c.termId === "intercept" ? null : c.termId.slice("field:".length), xUnit = field ? method.preparation.dictionary[field]?.unit : null;
          const p = c.pTwoSided === null && c.log10PTwoSided !== null ? `10^(${number(c.log10PTwoSided, null, en)})` : number(c.pTwoSided, c.inferenceReason, en);
          return <tr key={c.termId}><th scope="row">{field ?? say("截距", "Intercept")}</th><td>{field ? yUnit && xUnit ? `${yUnit} / ${xUnit}` : say("未知", "Unknown") : yUnit ?? say("未知", "Unknown")}</td><td>{number(c.estimate, c.estimateReason, en)}</td><td>{number(c.standardError, c.inferenceReason, en)}</td><td>{number(c.t, c.inferenceReason, en)}</td><td>{p}</td><td>{`[${number(c.ci95.lower, c.inferenceReason, en)}, ${number(c.ci95.upper, c.inferenceReason, en)}]`}</td><td>{olsReason(c.estimateReason ?? c.inferenceReason, en) ?? say("可估计", "Estimable")}</td></tr>;
        })}</tbody>
      </table>
    </div>
    <p>{commonSample ? say("输入记录／总排除／最终共同样本 n", "Input records / total exclusions / final common-sample n") : say("输入记录／联合排除／有效完整案例", "Input records / joint exclusions / complete cases")}: {String(source.statistics.inputRows)} / {String(source.statistics.excludedRows)} / {stats.n}. {commonSample ? say("总排除包含模型自身的缺失排除及共同规则新增排除；分项保留在受管准备中，不由总数猜算。重复记录保留。", "Total exclusions include the model's own missing exclusions and additional common-sample exclusions. Separate counts remain in managed preparation and are not inferred from totals. Duplicate records are retained.") : say("联合排除每行仅计一次；重复记录保留。", "Each excluded row is counted once; duplicate records are retained.")}</p>
    <p>{say("HC3不能解决相关观测或因果识别。系数描述在完整模型其他自变量条件下的线性关联，不自动形成因果或假设成立判断。", "HC3 does not address correlated observations or causal identification. Coefficients describe conditional linear associations in this complete model, without automatic causal or hypothesis-confirmation claims.")}</p>
    <p><a href="/project/reproduction">{say("对照论文原文与这个模型的真实结果", "Compare the paper with an actual model result")}</a> · {say("在复现合同中明确选择此 Run 和输出；不会按名称自动绑定。", "Explicitly select this Run and output in the reproduction contract; names are not used as identity.")}</p>
  </section>;
}
