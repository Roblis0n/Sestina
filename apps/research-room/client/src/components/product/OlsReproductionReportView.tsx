import type {
  ReproductionReport,
  ReproductionRule,
} from "../../api/reproduction-dto.js";
import { OlsModelConditions, olsComparisonMetric } from "./OlsComparisonTable.js";

function ruleText(rule: ReproductionRule) {
  if (rule.kind === "unconfirmed") return "待确认 / Unconfirmed";
  if (rule.kind === "absolute")
    return `|actual − reported| ≤ ${rule.absolute}; ${rule.reason}`;
  if (rule.kind === "relative")
    return `relative ≤ ${rule.relative}; near zero ${rule.nearZero}; ${rule.zeroPolicy}; ${rule.reason}`;
  if (rule.kind === "combined")
    return `absolute ≤ ${rule.absolute}; relative ≤ ${rule.relative}; ${rule.combine}; near zero ${rule.nearZero}; ${rule.zeroPolicy}; ${rule.reason}`;
  return `${rule.lowerInclusive ? "[" : "("}${rule.lower}, ${rule.upper}${rule.upperInclusive ? "]" : ")"}; ${rule.reason}`;
}

/** Read only from the selected report's frozen contract and comparison, never
 * from the currently edited contract or the latest table column. */
export function OlsReproductionReportView({
  report,
  en,
}: {
  report: ReproductionReport;
  en: boolean;
}) {
  const contract = report.contract.contract,
    ols = contract.ols;
  if (contract.schemaVersion !== "ols-reproduction/1.0.0" || !ols) return null;
  const say = (zh: string, english: string) => (en ? english : zh);
  const table = (rows: [string, string | number | null | undefined][]) => (
    <div
      className="reproduction-table ols-report-fields"
      role="region"
      tabIndex={0}
      aria-label={say("OLS 报告字段", "OLS report fields")}
    >
      <table>
        <thead>
          <tr>
            <th>{say("项目", "Field")}</th>
            <th>{say("内容", "Value")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([key, value], index) => (
            <tr key={index}>
              <th scope="row">{key}</th>
              <td>{value ?? say("未知", "Unknown")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const labels: Record<string, [string, string]> = {
    within_tolerance: ["符合数值规则", "Within numerical rule"],
    outside_tolerance: ["超出数值规则", "Outside numerical rule"],
    scope_uncertain: [
      "方法或样本条件未证明",
      "Method or sample conditions unproven",
    ],
    missing_material: ["缺少资料", "Missing material"],
    mapping_uncertain: ["对应关系待确认", "Mapping unconfirmed"],
    unit_uncertain: ["单位待确认", "Units unconfirmed"],
    rule_unconfirmed: ["规则或精度待确认", "Rule or precision unconfirmed"],
    not_estimable: ["不可估计", "Not estimable"],
    probability_underflow: [
      "概率下溢，保留对数",
      "Probability underflow; log retained",
    ],
    representation_unavailable: [
      "数值表示不可用",
      "Numeric representation unavailable",
    ],
    not_in_model: ["未纳入模型", "Not in model"],
    not_executed: ["未执行", "Not executed"],
    failed: ["执行失败", "Execution failed"],
    cancelled: ["已取消", "Cancelled"],
    execution_unknown: ["执行状态未知", "Execution unknown"],
    running: ["执行中", "Running"],
    matched: ["已核对", "Matched"],
    mismatch: ["不一致", "Mismatch"],
    unproven: ["未证明", "Unproven"],
    not_required: ["此指标不要求", "Not required for this metric"],
  };
  const status = (value: string) => labels[value]?.[en ? 1 : 0] ?? value;
  const reasons:Record<string,[string,string]>={
    conditions_or_paper_sample_unproven:["方法条件或论文样本对应尚未证明","Method conditions or paper sample correspondence remain unproven"],
    inference_mismatch:["论文推断方法与本机HC3约定不一致","Paper inference differs from the local HC3 convention"],
    target_material_missing:["缺少本目标所需的论文资料","Paper material required by this target is missing"],
    reported_text_not_in_quote:["报告文本不在已绑定原句中","Reported text is absent from the bound quotation"],
    reported_value_not_in_text:["数值与报告原文不对应","Numeric target does not match the reported text"],
    reported_interval_endpoint_mismatch:["区间端点与报告原文不对应","Interval endpoint does not match the paper"],
    variable_or_target_unit_unconfirmed:["变量或目标单位尚未核对一致","Variable or target units not confirmed"],
    model_variables_unconfirmed:["完整模型变量尚未核对一致","Complete model variables not confirmed"],
    verified_result_unavailable:["尚无可核验的执行结果","Verified execution result unavailable"],
    term_not_in_model:["目标变量项未纳入所选模型","Target term is not included in the selected model"],
  };
  const reason=(value:string|null|undefined)=>!value ? "" : reasons[value]?.[en?1:0] ?? labels[value]?.[en?1:0] ?? say("尚未完成或核验；详见执行来源与模型条件","Unfinished or unverified; see execution provenance and model conditions");
  const conditionLabels: Record<string, [string, string]> = {
    identity: ["执行身份", "Execution identity"],
    model: ["模型条件", "Model conditions"],
    variables: ["变量对应", "Variable mapping"],
    units: ["单位", "Units"],
    sample: ["论文样本对应", "Paper sample correspondence"],
    inference: ["推断条件", "Inference conditions"],
  };
  const method =
    contract.workflow?.kind === "analysis" &&
    contract.workflow.config.method.id === "ols-hc3"
      ? contract.workflow.config.method
      : null;
  const selection = ols.selection,
    source = report.value.sourceRef;
  const common =
    contract.workflow?.kind === "analysis"
      ? contract.workflow.config.preparation?.commonSample
      : undefined;
  return (
    <article
      aria-label={say(
        "已保存 OLS 可读复现报告",
        "Saved readable OLS reproduction report",
      )}
    >
      <h3>{contract.title}</h3>
      <p>
        {say(
          "数值相符只说明符合冻结规则。方法、变量、单位或论文样本未证明时保留不确定性；不确认科学有效性、因果或机制。",
          "Numerical agreement only satisfies the frozen rule. Unproven method, variable, unit and paper sample conditions remain uncertain; scientific validity, causality and mechanisms are not established.",
        )}
      </p>
      {contract.dataOrigin === "synthetic_demo" && (
        <p>
          {say(
            "合成材料，仅供技术验收，不是实际论文复现。",
            "Synthetic material for technical acceptance; not a real paper reproduction.",
          )}
        </p>
      )}
      {table([
        [
          say("报告／合同", "Report / contract"),
          `${report.id} / ${report.contract.id}`,
        ],
        [
          say("论文位置", "Paper location"),
          `${ols.paper.tableLocator ?? "?"}; ${ols.paper.modelColumn ?? "?"}`,
        ],
        [
          say("模型条件原文版本", "Model-condition source version"),
          ols.paper.source
            ? `${ols.paper.source.ref.artifactId}@${ols.paper.source.ref.revisionId}; ${ols.paper.source.ref.fragmentId}`
            : null,
        ],
        [
          say("模型条件原句", "Model-condition quotation"),
          ols.paper.source?.quote,
        ],
        [
          say("设定时点／执行状态", "Timing / execution"),
          `${report.value.timing}; ${report.value.comparison.executionStatus}`,
        ],
        ["Run", report.value.runId],
        [
          say("模型身份", "Model identity"),
          report.value.comparison.modelId ??
            (selection.kind === "result" ? selection.modelId : null),
        ],
        [
          say("所选表版本和列", "Selected table version and column"),
          selection.kind === "result" && selection.table
            ? `${selection.table.artifactId}@${selection.table.revisionId}; ${selection.table.column}`
            : say("单模型来源", "Single model source"),
        ],
        [
          say("实际输出", "Actual output"),
          source
            ? `${source.output.name}; ${source.output.candidateId}; SHA-256 ${source.output.digest}`
            : null,
        ],
        [
          say(
            "论文样本声明（尚未证明对应）",
            "Paper sample declaration (correspondence unproven)",
          ),
          ols.paper.sample,
        ],
      ])}
      {table([
        [
          say("论文因变量及单位", "Paper outcome and unit"),
          `${ols.paper.outcome.name ?? "unknown"}; ${ols.paper.outcome.definition ?? "unknown"}; ${ols.paper.outcome.unit ?? "unknown"}; ${ols.paper.outcome.localField ?? "unknown"}`,
        ],
        [
          say("论文完整自变量与控制项", "All paper predictors and controls"),
          ols.paper.predictors
            .map(
              (variable) =>
                `${variable.name ?? "unknown"}; ${variable.role}; ${variable.definition ?? "unknown"}; ${variable.unit ?? "unknown"}; ${variable.localField ?? "unknown"}`,
            )
            .join("; ") || say("未知", "Unknown"),
        ],
        [
          say("论文模型条件", "Paper model conditions"),
          `${ols.paper.estimator}; ${ols.paper.intercept}; ${ols.paper.weights}; ${ols.paper.missing}`,
        ],
        [
          say("论文推断条件", "Paper inference conditions"),
          `${ols.paper.covariance}; ${ols.paper.tails}; ${ols.paper.confidenceLevel ?? "unknown"}; ${ols.paper.referenceDistribution}; ${ols.paper.degreesOfFreedom}`,
        ],
      ])}
      {method && (
        <OlsModelConditions
          en={en}
          method={method}
          label={say(
            "冻结的本机完整模型条件",
            "Frozen complete local model conditions",
          )}
        />
      )}
      <p>
        {common
          ? say(
              `共同样本来源，第${common.side + 1}侧；协议 ${common.agreementDigest}。本地共同记录不证明与论文样本相同。`,
              `Common sample, side ${common.side + 1}; agreement ${common.agreementDigest}. Common local records do not establish paper sample identity.`,
            )
          : say(
              "普通完整案例来源；论文样本对应仍未证明。",
              "Ordinary complete-case source; paper sample correspondence remains unproven.",
            )}
      </p>
      {report.value.comparison.rows.map((row) => {
        const target = contract.targets.find(
          (item) => item.id === row.targetId,
        );
        if (!target) return null;
        return (
          <section key={row.targetId}>
            <h4>
              {target.metric} ·{" "}
              {target.olsMapping?.termId ?? say("模型级", "Model level")} ·{" "}
              {target.olsMapping ? olsComparisonMetric(target.olsMapping.metric, en) : say("未映射", "Unmapped")}
            </h4>
            {table([
              [
                say(
                  "论文报告／方式／精度",
                  "Reported value / kind / precision",
                ),
                `${target.reportedText}; ${target.reportedValueKind ?? "unknown"}; ${target.precision ?? "unknown"}`,
              ],
              [
                say("原文定位和原句", "Location and quotation"),
                `${target.manualLocator ?? "unknown"}; ${target.source?.ref.revisionId ?? "unknown"}; ${target.source?.quote ?? "unknown"}`,
              ],
              [
                say("实际值与单位", "Actual value and unit"),
                `${row.valueStatus === "probability_underflow" ? `10^(${row.log10Probability ?? "unknown"})` : (row.actual ?? "unknown")}; ${target.unit ?? "unknown"}`,
              ],
              [
                say("结果状态", "Value status"),
                row.valueStatus ? status(row.valueStatus) : null,
              ],
              [
                say("数值比较结果", "Numerical judgment"),
                status(row.numericJudgment ?? row.judgment),
              ],
              [say("比较规则", "Comparison rule"), ruleText(target.rule)],
              [
                say("绝对差／相对差", "Absolute / relative difference"),
                `${row.absoluteDifference ?? "unknown"}; ${row.relativeDifference ?? "unknown"}`,
              ],
              [
                say(
                  "整体状态和未完成原因",
                  "Overall status and unfinished reason",
                ),
                `${status(row.judgment)}; ${reason(row.comparisonReason)}; ${reason(row.undefinedReason)}`,
              ],
              ...Object.entries(row.conditions ?? {}).map(
                ([key, value]): [string, string] => [
                  conditionLabels[key]?.[en ? 1 : 0] ?? key,
                  typeof value === "string"
                    ? status(value)
                    : say("未知", "Unknown"),
                ],
              ),
              [
                say("缺少资料", "Missing material"),
                target.missing.join("; ") || say("无", "None"),
              ],
            ])}
          </section>
        );
      })}
      <h4>{say("作者说明与局限", "Author statements and limitations")}</h4>
      {table([
        [say("作者说明", "Author statement"), report.value.author.summary],
        [say("局限", "Limitations"), report.value.author.limitations],
        ...report.value.author.explanations.map((entry):[string,string]=>[`${entry.targetId} · ${entry.category}`,entry.text]),
        [
          say("再次运行条件", "Rerun conditions"),
          report.value.author.rerunConditions,
        ],
      ])}
    </article>
  );
}
