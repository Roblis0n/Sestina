import {
  agentFail,
  agentId,
  agentInt,
  kernelRecord,
  kernelText,
  kernelHash,
  kernelSha,
  kernelBytesHash,
  parseReproductionContract,
  parseReproductionOrigin,
  compareReproductionTarget,
  compareOlsReproductionTarget,
  resultsOlsModelId,
  parseAnalysisPreparationCommitment,
  olsCommonSampleRule,
  createAnalysisExecutionManifest,
  parseResearchArtifact,
  parseAnalysisMethod,
  approvedAnalysisCode,
  ANALYSIS_LIMITS,
  type ReproductionContract,
  type ReproductionRule,
  type ReproductionOrigin,
  type OlsReproductionComparison,
  type ReproductionNumberComparison,
  type AgentScope,
  type ResultsSourceRef,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelMaterials, withMaterialVerificationScope } from "./kernel-materials.js";
import { KernelRuns } from "./kernel-runs.js";
import { KernelResults, resolveResultsSource } from "./kernel-results.js";

interface ContractRecord {
  format: "sestina-reproduction-contract";
  schemaVersion: "1.0.0";
  projectId: string;
  groupId: string | null;
  parentId: string | null;
  contract: ReproductionContract;
}
export interface ReportRecord {
  format: "sestina-reproduction-report";
  schemaVersion: "1.0.0";
  /** Absent on historical reports, whose original rendering must be preserved. */
  presentationVersion?: "welch-readable/1" | "ols-readable/1" | "ols-readable/2";
  projectId: string;
  contractId: string;
  parentId: string | null;
  runId: string | null;
  timing: "prospective" | "post_hoc";
  sourceRef: ResultsSourceRef | null;
  comparison: ReturnType<KernelReproduction["compare"]>;
  author: ReproductionAuthor;
}

function readableRule(rule: ReproductionRule): string {
  if (rule.kind === "unconfirmed") return "待确认 / Unconfirmed";
  if (rule.kind === "absolute") return `absolute ≤ ${rule.absolute}; ${rule.reason}`;
  if (rule.kind === "relative") return `relative ≤ ${rule.relative}; near zero ≤ ${rule.nearZero}; zero policy: ${rule.zeroPolicy}; ${rule.reason}`;
  if (rule.kind === "combined") return `absolute ≤ ${rule.absolute}; relative ≤ ${rule.relative}; combination: ${rule.combine}; near zero ≤ ${rule.nearZero}; zero policy: ${rule.zeroPolicy}; ${rule.reason}`;
  return `interval ${rule.lowerInclusive ? "[" : "("}${rule.lower}, ${rule.upper}${rule.upperInclusive ? "]" : ")"}; ${rule.reason}`;
}

function readableWelchReport(r: ReportRecord, c: ReproductionContract): string {
  if (c.schemaVersion !== "1.1.0") agentFail("relation_mismatch");
  const text = (v: string | number | null | undefined) => String(v ?? "未提供 / Not provided")
    .replaceAll("\\", "\\\\").replace(/([`*[\]~$<>|])/g, "\\$1")
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_").replace(/\r\n|\r|\n/g, "<br>");
  const table = (rows: readonly (readonly [string, string | number | null | undefined])[]) =>
    `| 项目 / Field | 内容 / Value |\n| --- | --- |\n${rows.map(([key,value]) => `| ${text(key)} | ${text(value)} |`).join("\n")}`;
  const method = c.workflow ? parseAnalysisMethod(c.workflow.config.method) : null;
  if (method && method.id !== "welch-two-sample") agentFail("relation_mismatch");
  const methodText = method ? `${method.id}/${method.version}; ${method.algorithm}; two-sided; confidence 0.95; comparison minus reference` : null;
  const groups = method ? `${method.comparison.comparisonGroup} − ${method.comparison.referenceGroup}` : null;
  const preparation = method ? `numeric conversion: ${method.preparation.numericConversion}; missing: ${method.missing}; duplicates: ${method.duplicates}; markers: ${Object.entries(method.preparation.missingMarkers).map(([field, markers]) => `${field}: ${markers.join(", ")}`).join("; ") || "none"}` : null;
  const dictionary = method ? `value: ${method.variables.value} (${method.preparation.dictionary.valueMeaning}); unit: ${method.preparation.dictionary.unit}; group: ${method.variables.group}; observation: ${method.preparation.dictionary.observationUnit}; sample: ${method.preparation.dictionary.sampleUnit}` : null;
  const inputRef = r.sourceRef?.input;
  const outputRef = r.sourceRef?.output;
  const commitment = c.workflow?.config.preparation as { confirmationDigest?: string; sourceDigest?: string; snapshotDigest?: string } | undefined;
  const overview = table([
    ["合同 / Contract", `${r.contractId}; ${r.comparison.contractDigest}`],
    ["报告设定 / Timing", r.timing], ["运行 / Run", r.runId],
    ["实际执行 / Execution", `${r.comparison.executionStatus}${r.comparison.executionError ? `; ${r.comparison.executionError}` : ""}`],
    ["实际结果 / Results", outputRef ? `${outputRef.name}; ${outputRef.candidateId}; SHA-256 ${outputRef.digest}` : null],
    ["任务与执行身份 / Job and execution", r.sourceRef ? `${r.sourceRef.jobAttemptId}; ${r.sourceRef.executionIdentity}; manifest ${r.sourceRef.manifestDigest}` : null],
    ["实际输入 / Input", inputRef ? `${inputRef.artifactId}@${inputRef.revisionId}; SHA-256 ${inputRef.digest}` : null],
    ["所选输入 / Selected input", c.workflow ? String(c.workflow.config.sourceKey) : null],
    ["方法 / Method", methodText], ["方法分组 / Ordered groups", groups], ["变量与单位 / Variables and units", dictionary],
    ["数据准备 / Preparation", preparation],
    ["准备承诺 / Preparation commitment", commitment ? `confirmation ${commitment.confirmationDigest}; source ${commitment.sourceDigest}; snapshot ${commitment.snapshotDigest}` : null],
    ["独立性说明 / Independence", method?.independence.rationale ?? null],
    ["代码身份 / Code identity", `${"codeDigestKind" in r.comparison ? r.comparison.codeDigestKind : "unknown"}: ${r.comparison.codeDigest ?? "not provided"}`],
    ["对照结果 / Compared", `${r.comparison.counts.compared}/${r.comparison.counts.total}; within tolerance: ${r.comparison.counts.withinTolerance}; not compared: ${r.comparison.counts.notCompared}`],
    ["数据来源声明 / Data origin", `${c.dataOrigin}; ${c.dataOriginNote}`], ["作者声明的条件 / Conditions", c.conditions],
  ]);
  const targets = r.comparison.rows.map((row) => {
    const t = c.targets.find((target) => target.id === row.targetId) ?? agentFail("relation_mismatch"), m = t.mapping;
    const paperSource = t.source ? `${t.source.ref.artifactId}@${t.source.ref.revisionId}#${t.source.ref.fragmentId}; fragment-relative UTF-16 ${t.source.start}–${t.source.end}; SHA-256 ${t.source.ref.digest}` : null;
    const direction = m?.contrast ? `${m.contrast.comparisonGroup} − ${m.contrast.referenceGroup}` : m?.group ?? null;
    const methodClaim = t.reportedMethod ? `${t.reportedMethod.id}; ${t.reportedMethod.tails}; confidence ${t.reportedMethod.confidenceLevel ?? "unknown"}` : null;
    const conversion = m?.conversion ? `scale ${m.conversion.scale}; offset ${m.conversion.offset}; ${m.conversion.reason}` : "无 / None";
    const reason = "comparisonReason" in row ? row.comparisonReason : null;
    const undefinedReason = "undefinedReason" in row ? row.undefinedReason : null;
    return `### ${text(t.id)} · ${text(t.metric)}\n\n${table([
      ["论文报告 / Reported text", t.reportedText], ["报告方式与精度 / Kind and precision", `${t.reportedValueKind ?? "unknown"}; ${t.precision ?? "unknown"}`],
      ["目标值与单位 / Target value and unit", `${t.value ?? "未提供 / Not provided"}; ${t.unit ?? "unknown"}`],
      ["论文方法 / Paper method", methodClaim], ["对应指标 / Mapped metric", m?.metric ?? null], ["方向或组 / Direction or group", direction],
      ["论文位置 / Paper location", t.manualLocator], ["原文来源 / Quotation source", paperSource], ["原文引文 / Quotation", t.source?.quote ?? null],
      ["定义 / Definition", t.definition], ["样本 / Sample", t.sample], ["口径对应依据 / Scope basis", m?.scopeBasis ?? null],
      ["实际原值与单位 / Raw result and unit", `${row.rawActual ?? "未提供 / Not provided"}; ${m?.outputUnit ?? "unknown"}`],
      ["换算值与单位 / Converted result and unit", `${row.actual ?? "未提供 / Not provided"}; ${t.unit ?? "unknown"}`],
      ["绝对差 / Absolute difference", row.absoluteDifference], ["相对差 / Relative difference", row.relativeDifference],
      ["单位换算 / Conversion", conversion], ["比较规则 / Comparison rule", readableRule(t.rule)],
      ["判断 / Judgment", row.judgment], ["未比较原因 / Reason", reason], ["不可估计原因 / Undefined reason", undefinedReason],
      ["缺少资料 / Missing", t.missing.length ? t.missing.join("; ") : "无 / None"],
      ["所需数据 / Required data", t.requiredData.length ? t.requiredData.join("; ") : "无 / None"],
      ["所需代码 / Required code", t.requiredCode.length ? t.requiredCode.join("; ") : "无 / None"],
    ])}`;
  });
  const authors = table([
    ["作者说明 / Author statement", r.author.summary], ["局限 / Limitations", r.author.limitations], ["再运行条件 / Rerun conditions", r.author.rerunConditions],
    ...r.author.explanations.map((entry): [string,string] => [`${entry.targetId} / ${entry.category}`, entry.text]),
  ]);
  return `# ${text(c.title)}\n\n${c.dataOrigin === "synthetic_demo" ? "合成工程技术演示 / Synthetic engineering demonstration. 不是原论文结果复现。" : "数值复现记录 / Numerical reproduction record."}\n\n科学解释未确立；数值符合容差不证明独立性、设计或科学结论。 / Scientific validity, independence and conclusions are not established by numerical agreement.\n\n## 报告与执行来源 / Report and execution provenance\n\n${overview}\n\n## 逐项比较 / Target comparisons\n\n${targets.join("\n\n")}\n\n## 作者说明、解释与局限 / Author statements, hypotheses and limitations\n\n作者说明与差异解释是作者陈述或待检验假设，不是已核验的执行事实。 / Author statements and explanations are not verified execution facts.\n\n${authors}\n`;
}
export interface ReproductionAuthor {
  summary: string;
  explanations: {
    targetId: string;
    category:
      | "reporting"
      | "data"
      | "implementation"
      | "environment"
      | "randomness"
      | "unknown";
    text: string;
  }[];
  limitations: string;
  rerunConditions: string;
}
function olsReportLabel(value:string|null|undefined):string|null {
  if (!value) return null;
  const labels:Record<string,string>={
    prospective:"事前冻结于本次运行之前 / Frozen before this Run",post_hoc:"事后比较 / Post-hoc comparison",completed:"实际执行完成 / Execution completed",draft:"尚未批准或执行 / Awaiting approval and execution",ready:"已批准，尚未执行 / Approved, not executed",not_started:"尚未开始 / Not started",running:"执行中 / Running",cancel_requested:"正在取消 / Cancellation requested",pause_requested:"正在暂停 / Pause requested",paused:"已暂停 / Paused",cancelled:"已取消 / Cancelled",failed:"执行失败 / Execution failed",failed_or_unknown:"执行失败或结果未知 / Failed or result unknown",uncertain:"执行结果未知 / Execution result unknown",execution_unknown:"执行结果未知 / Execution result unknown",not_executed:"未执行 / Not executed",executed_result_unselected:"已执行，尚未选择可核验结果 / Executed; verified result not selected",
    within_tolerance:"符合所选数值规则 / Within the selected numerical rule",outside_tolerance:"超出所选数值规则 / Outside the selected numerical rule",scope_uncertain:"方法或论文样本条件尚未证明 / Method or paper sample conditions remain unproven",mapping_uncertain:"变量或指标对应尚未确认 / Variable or metric mapping unconfirmed",unit_uncertain:"单位对应尚未确认 / Unit correspondence unconfirmed",missing_material:"缺少论文资料 / Paper material missing",missing_result:"缺少可核验数值 / Verified value missing",rule_unconfirmed:"数值规则或报告精度尚未确认 / Numerical rule or reported precision unconfirmed",unsupported:"超出当前支持范围 / Outside the supported scope",partial:"只有部分结果 / Partial result",
    matched:"已核对一致 / Matched",mismatch:"不一致 / Mismatch",unproven:"尚未证明 / Unproven",not_required:"此指标不要求该推断条件 / Not required for this metric",available:"数值可用 / Value available",not_in_model:"未纳入所选模型 / Not included in the selected model",not_estimable:"不可估计 / Not estimable",probability_underflow:"概率下溢，保留非零概率的对数 / Probability underflow; nonzero log probability retained",representation_unavailable:"数值表示不可用 / Numeric representation unavailable",
    conditions_or_paper_sample_unproven:"方法条件或与论文样本的对应尚未证明 / Method conditions or correspondence with the paper sample remain unproven",inference_mismatch:"论文推断方法与本机 HC3 约定不一致 / Paper inference differs from the local HC3 convention",target_material_missing:"缺少本项目标所需的论文资料 / Paper material required by this target is missing",reported_text_not_in_quote:"报告文本不在已绑定原句中 / Reported text is absent from the bound quotation",reported_value_not_in_text:"数值与报告原文不对应 / Numeric target does not match the reported text",reported_interval_endpoint_mismatch:"所选区间端点与原文不对应 / Selected interval endpoint does not match the paper",reported_precision_or_threshold_unconfirmed:"报告精度或阈值规则尚未确认 / Reported precision or threshold rule unconfirmed",verified_result_unavailable:"尚无可核验的执行结果 / Verified execution result unavailable",term_not_in_model:"目标变量项未纳入所选模型 / Target term is not included in the selected model",term_or_metric_unconfirmed:"变量项或指标尚未明确选择 / Term or metric not explicitly selected",model_variables_unconfirmed:"完整模型变量尚未核对一致 / Complete model variables not confirmed",variable_or_target_unit_unconfirmed:"变量或目标单位尚未核对一致 / Variable or target units not confirmed",source_or_model_identity_mismatch:"实际来源或模型身份不一致 / Actual source or model identity differs",exact_binding_unavailable:"确切数值绑定不可用 / Exact numerical binding unavailable",term_metric_mismatch:"变量项与指标类型不对应 / Term and metric types do not correspond",metric_unsupported:"指标超出当前支持范围 / Unsupported metric",non_numeric_target:"此项不是数值目标 / This is not a numerical target",
    insufficient_sample:"样本不足以估计模型 / Insufficient sample",constant_predictor:"自变量没有变化 / Constant predictor",rank_deficient:"模型矩阵秩不足 / Rank-deficient model",ill_conditioned:"模型数值条件过差 / Ill-conditioned model",non_finite_input:"输入含非有限数值 / Non-finite input",numerical_failure:"无法可靠完成数值估计 / Numerical estimation failed",insufficient_residual_degrees_of_freedom:"残差自由度不足 / Insufficient residual degrees of freedom",perfect_fit:"数值上完美拟合，推断不可用 / Numerical perfect fit; inference unavailable",near_unit_leverage:"杠杆值接近1，HC3推断不可用 / Near-unit leverage; HC3 inference unavailable",zero_standard_error:"标准误为零，推断不可用 / Zero standard error; inference unavailable",t_out_of_range:"t值超出可表示范围 / t statistic outside representable range",interval_unrepresentable:"区间端点无法表示 / Interval endpoint unrepresentable",unrepresentable:"数值无法表示 / Value unrepresentable",constant_outcome:"因变量没有变化 / Constant outcome",
    unknown:"未知 / Unknown",exact:"精确值 / Exact value",rounded:"舍入显示 / Rounded display",threshold:"概率阈值 / Probability threshold",synthetic_demo:"合成技术验收材料 / Synthetic technical acceptance material",original_declared:"原始数据（作者声明） / Original data (author declaration)",reconstructed_declared:"重建数据（作者声明） / Reconstructed data (author declaration)",ols:"普通最小二乘 / OLS",included:"包含截距 / Intercept included",excluded:"不含截距 / Intercept excluded",none:"无权重 / No weights",weighted:"使用权重 / Weighted",complete_cases:"完整案例 / Complete cases",hc3:"HC3异方差稳健协方差 / HC3 covariance",classical:"普通协方差／标准误 / Classical covariance or standard errors",clustered:"聚类协方差／标准误 / Clustered covariance or standard errors",other:"其他方法 / Other method","two-sided":"双侧 / Two-sided","one-sided":"单侧 / One-sided","student-t":"Student-t参考分布 / Student-t reference distribution",normal:"正态参考分布 / Normal reference distribution","n-k":"残差自由度n−k / Residual degrees of freedom n−k",predictor:"自变量 / Predictor",control:"控制项 / Control",
  };
  return labels[value] ?? "未能核验或完成；详见结构化执行来源 / Unverified or unfinished; see the structured execution provenance";
}
function readableOlsReport(r:ReportRecord,c:ReproductionContract) {
  if (c.schemaVersion !== "ols-reproduction/1.0.0") return agentFail("relation_mismatch");
  const escape=(value:string|number|null|undefined):string=>String(value ?? "未知 / Unknown").replaceAll("\\","\\\\").replace(/([`*[\]~$<>|])/g,"\\$1").replace(/\r\n|\r|\n/g,"<br>");
  const table=(rows:readonly (readonly [string,string|number|null|undefined])[])=>`| 项目 / Field | 内容 / Value |\n| --- | --- |\n${rows.map(([key,value])=>`| ${escape(key)} | ${escape(value)} |`).join("\n")}`;
  const paper=c.ols.paper, method=c.workflow ? parseAnalysisMethod(c.workflow.config.method) : null;
  const human=r.presentationVersion==="ols-readable/2";
  const label=(value:string|null|undefined):string|null|undefined=>human ? olsReportLabel(value) : value;
  const conditionNames:Record<string,string>={identity:"执行身份 / Execution identity",model:"模型条件 / Model conditions",variables:"变量对应 / Variable mapping",units:"单位 / Units",sample:"论文样本对应 / Paper sample correspondence",inference:"推断条件 / Inference conditions"};
  if (method && method.id!=="ols-hc3") agentFail("relation_mismatch");
  const preparation=r.comparison.preparation as ReturnType<typeof parseAnalysisPreparationCommitment>|null|undefined;
  const common=preparation?.version==="2.0.0" ? preparation.commonSample : null;
  const sourceText=(source:typeof paper.source)=>source ? `${source.ref.artifactId}@${source.ref.revisionId}; fragment ${source.ref.fragmentId}; UTF-16 ${source.start}–${source.end}; SHA-256 ${source.ref.digest}` : null;
  const selection=c.ols.selection;
  const overview=table([
    ["合同 / Contract",`${r.contractId}; SHA-256 ${r.comparison.contractDigest}`],["设定时点 / Timing",label(r.timing)],
    ["论文位置 / Paper location",`${paper.tableLocator ?? "unknown"}; ${paper.modelColumn ?? "unknown"}`],["论文原文版本 / Paper source",sourceText(paper.source)],["论文原句 / Quotation",paper.source?.quote],
    ["所选表版本与列 / Selected table version and column",selection.kind==="result" && selection.table ? `${selection.table.artifactId}@${selection.table.revisionId}; ${selection.table.column}` : "直接选择单模型 / Single model selection"],
    ["真实模型 / Actual model",r.comparison.modelId],["Run",r.runId],["执行状态 / Execution",human ? [label(r.comparison.executionStatus),r.comparison.executionError ? label(r.comparison.executionError) : null].filter(Boolean).join("; ") : `${r.comparison.executionStatus}; ${r.comparison.executionError ?? ""}`],
    ["真实结果 / Actual output",r.sourceRef ? `${r.sourceRef.output.name}; ${r.sourceRef.output.candidateId}; SHA-256 ${r.sourceRef.output.digest}` : null],
    ["执行身份与代码 / Execution and code",r.sourceRef ? `${r.sourceRef.executionIdentity}; manifest ${r.sourceRef.manifestDigest}; ${r.comparison.codeDigestKind}: ${r.comparison.codeDigest}` : `${r.comparison.codeDigestKind}: ${r.comparison.codeDigest}`],
    ["输入版本 / Input version",r.sourceRef ? `${r.sourceRef.input.artifactId}@${r.sourceRef.input.revisionId}; ${r.sourceRef.input.digest}` : c.workflow ? String(c.workflow.config.sourceKey) : null],
    ["样本来源 / Local sample source",common ? `共同样本 / Common sample; side ${common.side}; agreement SHA-256 ${common.agreementDigest}; original choices ${common.agreement.origins?.map(origin=>origin.runId).join("; ") ?? "legacy origins unavailable"}` : "普通完整案例 / Ordinary complete cases"],
    ["准备承诺 / Preparation commitment",preparation ? `v${preparation.version}; confirmation ${preparation.confirmationDigest}; source ${preparation.sourceDigest}; snapshot ${preparation.snapshotDigest}` : null],
    ["论文样本声明 / Paper sample declaration",paper.sample],
    ["论文样本证明 / Paper sample evidence","未证明与本机记录集合相同；本地共同样本不证明论文样本相同。 / Identity with the paper sample is unproven; local common records do not establish paper sample identity."],
    ["比较范围 / Coverage",`${r.comparison.counts.compared}/${r.comparison.counts.total}; within tolerance ${r.comparison.counts.withinTolerance}; not compared ${r.comparison.counts.notCompared}`],
    ["数据来源声明 / Data origin",`${label(c.dataOrigin)}; ${c.dataOriginNote}`],["作者条件声明 / Conditions",c.conditions],
  ]);
  const variables=method ? [method.variables.outcome,...method.variables.predictors].map(field=>`${field}: ${method.preparation.dictionary[field]?.meaning ?? "unknown"}; unit ${method.preparation.dictionary[field]?.unit ?? "unknown"}`).join("; ") : null;
  const model=table([
    ["本机方法 / Local method",method ? `${method.id}/${method.version}; ${method.algorithm}; OLS; intercept; no weights; HC3; two-sided Student-t approximation; residual df n−k; 95% CI` : null],
    ["本机变量 / Local variables",variables],["本机准备 / Local preparation",method ? human ? `完整案例 / complete cases；保留重复记录 / keep all duplicates；严格十进制数值解析 / strict decimal parsing；缺失标记 / missing markers: ${Object.entries(method.preparation.missingMarkers).map(([field,markers])=>`${field}: ${markers.join(", ") || "无 / none"}`).join("; ")}；观察单位 / observation unit: ${method.preparation.observationUnit ?? "未知 / unknown"}；样本单位 / sample unit: ${method.preparation.sampleUnit ?? "未知 / unknown"}` : `missing ${method.missing}; duplicates ${method.duplicates}; numeric conversion ${method.preparation.numericConversion}; markers ${JSON.stringify(method.preparation.missingMarkers)}; observation ${method.preparation.observationUnit ?? "unknown"}; sample ${method.preparation.sampleUnit ?? "unknown"}` : null],
    ["独立性声明 / Independence",method?.independence.rationale],
    ["论文因变量 / Paper outcome",human ? `名称 / name: ${paper.outcome.name ?? "未知 / unknown"}；定义 / definition: ${paper.outcome.definition ?? "未知 / unknown"}；单位 / unit: ${paper.outcome.unit ?? "未知 / unknown"}；对应字段 / mapped field: ${paper.outcome.localField ?? "未知 / unknown"}` : JSON.stringify(paper.outcome)],["论文全部自变量与控制项 / Paper predictors and controls",paper.predictors.map(v=>`${v.name ?? "unknown"}; ${label(v.role)}; definition ${v.definition ?? "unknown"}; unit ${v.unit ?? "unknown"}; mapped field ${v.localField ?? "unknown"}`).join("; ")],
    ["论文模型条件 / Paper model",`${label(paper.estimator)}; intercept ${label(paper.intercept)}; weights ${label(paper.weights)}; missing ${label(paper.missing)}`],
    ["论文推断条件 / Paper inference",`${label(paper.covariance)}; ${label(paper.tails)}; confidence ${paper.confidenceLevel ?? "unknown"}; ${label(paper.referenceDistribution)}; df ${label(paper.degreesOfFreedom)}`],
  ]);
  const targets=r.comparison.rows.map(row=>{
    if (!("conditions" in row)) return agentFail("relation_mismatch");
    const t=c.targets.find(target=>target.id===row.targetId) ?? agentFail("relation_mismatch");
    return `### ${escape(t.id)} · ${escape(t.olsMapping?.termId ?? "模型 / Model")} · ${escape(t.olsMapping?.metric ?? t.metric)}\n\n${table([
      ["论文报告值 / Reported value",`${t.reportedText}; ${label(t.reportedValueKind)}; precision ${t.precision ?? "unknown"}`],["论文目标值与单位 / Target and unit",`${t.value ?? "unknown"}; ${t.unit ?? "unknown"}`],
      ["论文原文位置 / Target source",`${t.manualLocator ?? "unknown"}; ${sourceText(t.source) ?? "unknown"}`],["论文原句 / Quotation",t.source?.quote],
      ["实际值 / Actual value",row.rawActual],["结果状态 / Value status",label(row.valueStatus)],["概率对数 / log10 p",row.log10Probability],
      ["实际模型、term 与指标 / Actual binding",row.binding ? `${row.binding.modelId}; ${row.binding.termId ?? "model"}; ${row.binding.metric}; ${row.binding.id}` : null],
      ["比较规则 / Comparison rule",readableRule(t.rule)],["绝对差 / Absolute difference",row.absoluteDifference],["相对差 / Relative difference",row.relativeDifference],
      ["数值比较结果 / Numerical judgment",label(row.numericJudgment ?? row.judgment)],["方法与样本状态 / Conditions",row.conditions ? human ? Object.entries(row.conditions).map(([key,value])=>`${conditionNames[key] ?? key}: ${label(value)}`).join("; ") : JSON.stringify(row.conditions) : null],["目标判断 / Target judgment",label(row.judgment)],
      ["未完成原因 / Unfinished reason",label(row.comparisonReason)],["表示或估计原因 / Undefined reason",label(row.undefinedReason)],["缺少资料 / Missing material",t.missing.join("; ") || "无 / None"],
    ])}`;
  });
  return `# ${escape(c.title)}\n\n${c.dataOrigin==="synthetic_demo" ? "合成材料，仅供技术验收；不是实际论文复现。 / Synthetic material for technical acceptance only; not a real paper reproduction." : "OLS 数值复现记录 / OLS numerical reproduction record."}\n\n数值接近只表示符合冻结数值规则。方法、变量、单位或论文样本未证明时保留不确定性；不据此确认科学有效性、因果或机制。 / Numerical agreement does not establish methodological equivalence, paper sample identity, scientific validity, causality or mechanisms.\n\n## 模型定位与执行来源 / Model and execution provenance\n\n${overview}\n\n## 完整模型条件 / Complete model conditions\n\n${model}\n\n## 逐项目标比较 / Target comparisons\n\n${targets.join("\n\n")}\n\n## 作者说明与局限 / Author statements and limitations\n\n${table([["作者说明 / Author statement",r.author.summary],["局限 / Limitations",r.author.limitations],["再次运行条件 / Rerun conditions",r.author.rerunConditions],...r.author.explanations.map(entry=>[`${entry.targetId}; ${entry.category}`,entry.text] as [string,string])])}\n`;
}
function sourceExecutionCodeDigest(ref: ResultsSourceRef, observation: unknown) {
  if (observation === null || typeof observation !== "object")
    agentFail("result_unproven");
  const result = kernelRecord(observation, ["outcome", "manifest", "elapsedMs"]),
    manifest = kernelRecord(result.manifest, [
      "schemaVersion",
      "executionIdentity",
      "identity",
      "status",
      "exitCode",
      "artifacts",
      "safeLog",
      "unfinishedSteps",
    ]);
  if (
    manifest.schemaVersion !== "1.0.0" ||
    manifest.executionIdentity !== ref.executionIdentity ||
    kernelHash(manifest) !== ref.manifestDigest
  )
    agentFail("source_changed");
  const identity = kernelRecord(manifest.identity, [
    "schemaVersion",
    "projectId",
    "runId",
    "taskId",
    "agentId",
    "goalRevision",
    "inputs",
    "method",
    "codeDigest",
    "backend",
    "environment",
    "limits",
    "dataDictionary",
    "preparation",
    "inputSnapshotDigest",
    "permissions",
    "expectedArtifacts",
  ]);
  if (typeof identity.codeDigest !== "string") agentFail("result_unproven");
  kernelSha(identity.codeDigest);
  return identity.codeDigest;
}

/** A finished Run can contain an explicitly refused or failed analysis job.
 * Without a selected verified Results source, do not conflate those states. */
function executionWithoutSource(runs: KernelRuns, run: ReturnType<KernelRuns["read"]>) {
  const fallback = { status: run.status === "completed" ? "failed_or_unknown" : run.status, reason: run.lastError };
  try {
    const jobs = runs.repository.records(run.id, "attempt").filter((item) =>
      item.goalRevision === run.goalRevision && item.payload.type === "tool" &&
      (item.payload.input as { name?: string } | null)?.name === "analysis_job");
    if (jobs.length === 0) return fallback;
    if (jobs.length !== 1) return { status: "failed_or_unknown", reason: "execution_record_ambiguous" };
    const job = jobs[0] ?? agentFail("result_unproven");
    if (job.payload.state !== "settled") return { status: run.status === "uncertain" ? "uncertain" : "running", reason: run.lastError };
    if (job.actorKind !== "runtime" || job.projectId !== run.projectId || job.runId !== run.id || job.runEpoch !== run.runEpoch || job.grantRevision !== run.grantRevision) agentFail("result_unproven");
    const input = kernelRecord(job.payload.input, ["name", "arguments"]), args = kernelRecord(input.arguments, ["manifest"]),
      observation = kernelRecord(job.payload.result, ["outcome", "manifest", "elapsedMs"]);
    const decodeManifest = (raw: unknown) => {
      const value = kernelRecord(raw, ["schemaVersion", "executionIdentity", "identity", "status", "exitCode", "artifacts", "safeLog", "unfinishedSteps"]);
      const m = createAnalysisExecutionManifest({
        identity: value.identity as Parameters<typeof createAnalysisExecutionManifest>[0]["identity"],
        status: value.status as Parameters<typeof createAnalysisExecutionManifest>[0]["status"],
        exitCode: value.exitCode as number | null,
        artifacts: value.artifacts as Parameters<typeof createAnalysisExecutionManifest>[0]["artifacts"],
        safeLog: value.safeLog as string[], unfinishedSteps: value.unfinishedSteps as string[],
      });
      if (value.schemaVersion !== "1.0.0" || value.executionIdentity !== m.executionIdentity) agentFail("result_unproven");
      return m;
    };
    const prepared = decodeManifest(args.manifest), observed = decodeManifest(observation.manifest), identity = observed.identity;
    if (run.scope.workflow?.kind !== "analysis") agentFail("result_unproven");
    const workflow = run.scope.workflow, key = String(workflow.config.sourceKey).split(":"), firstInput = identity.inputs.at(0),
      inputMaterial = run.scope.materials.find((item) => item.artifactId === key[0] && item.revisionId === key[1]);
    if (prepared.status !== "prepared" || prepared.executionIdentity !== observed.executionIdentity ||
        kernelHash(prepared.identity) !== kernelHash(identity) || identity.projectId !== run.projectId || identity.runId !== run.id ||
        identity.goalRevision !== job.goalRevision || identity.taskId !== "task" || identity.agentId !== "coordinator" ||
        !inputMaterial || identity.inputs.length !== 1 || firstInput?.materialId !== inputMaterial.artifactId ||
        firstInput.revision !== inputMaterial.revisionId || firstInput.digest !== inputMaterial.contentHash ||
        kernelHash(identity.method) !== kernelHash(workflow.config.method) ||
        kernelHash(identity.dataDictionary) !== kernelHash(workflow.config.dataDictionary) ||
        kernelHash(identity.preparation ?? null) !== kernelHash(workflow.config.preparation ?? null)) agentFail("result_unproven");
    const outcome = kernelRecord(observation.outcome, ["status", "reason", "statistics", "outputText", "outputDigest", "exitCode", "backend", "environment", "artifacts", "isolationEvidence", "executionEvidence", "processedRows", "inputRows", "unprocessedRows", "safeLog"]);
    if (outcome.status !== observed.status || outcome.backend !== identity.backend || outcome.exitCode !== observed.exitCode) agentFail("result_unproven");
    if (outcome.reason !== null) kernelText(outcome.reason, 2048);
    return { status: observed.status === "completed" ? "executed_result_unselected" : observed.status, reason: outcome.reason };
  } catch {
    return { status: "failed_or_unknown", reason: "execution_record_unverifiable" };
  }
}
function parseAuthor(input: unknown): ReproductionAuthor {
  const v = kernelRecord(input, [
    "summary",
    "explanations",
    "limitations",
    "rerunConditions",
  ]);
  for (const key of ["summary", "limitations", "rerunConditions"])
    kernelText(v[key], 16384, true);
  if (!Array.isArray(v.explanations) || v.explanations.length > 128)
    agentFail("invalid_record");
  const explanations = v.explanations.map((raw) => {
    const x = kernelRecord(raw, ["targetId", "category", "text"]);
    agentId(x.targetId);
    kernelText(x.text, 8192, true);
    if (
      ![
        "reporting",
        "data",
        "implementation",
        "environment",
        "randomness",
        "unknown",
      ].includes(String(x.category))
    )
      agentFail("invalid_record");
    return {
      targetId: x.targetId,
      category:
        x.category as ReproductionAuthor["explanations"][number]["category"],
      text: x.text,
    };
  });
  return {
    summary: String(v.summary),
    explanations,
    limitations: String(v.limitations),
    rerunConditions: String(v.rerunConditions),
  };
}
export class KernelReproduction {
  readonly materials: KernelMaterials;
  readonly runs: KernelRuns;
  constructor(
    readonly db: StorageDatabase,
    readonly projectId: string,
  ) {
    this.materials = new KernelMaterials(db, projectId);
    this.runs = new KernelRuns(db, projectId);
  }
  private stored(id: string) {
    agentId(id);
    const row = this.db.get<{ request_id: string }>(
      "SELECT request_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?",
      this.projectId,
      id,
    );
    if (!row?.request_id.startsWith("reproduction:"))
      agentFail("relation_mismatch");
    const candidate = this.materials.candidate(id),
      blob = candidate.material.parsed;
    const value = JSON.parse(
      this.materials.blob(blob.digest, blob.bytes).toString("utf8"),
    ) as Record<string, unknown>;
    if (value.projectId !== this.projectId || value.schemaVersion !== "1.0.0")
      agentFail("relation_mismatch");
    return { candidate, value };
  }
  private contracts() {
    return this.db
      .all<{ candidate_id: string }>(
        "SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'reproduction:contract:%' ORDER BY rowid",
        this.projectId,
      )
      .map((r) => this.contract(r.candidate_id));
  }
  contract(id: string) {
    const { candidate, value } = this.stored(id);
    const v = kernelRecord(value, [
      "format",
      "schemaVersion",
      "projectId",
      "groupId",
      "parentId",
      "contract",
    ]);
    if (v.format !== "sestina-reproduction-contract")
      agentFail("invalid_record");
    if (v.groupId !== null) agentId(v.groupId);
    if (v.parentId !== null) agentId(v.parentId);
    const contract = parseReproductionContract(v.contract);
    return {
      id,
      groupId: v.groupId ?? id,
      parentId: v.parentId,
      createdAt: candidate.createdAt,
      digest: kernelHash(contract),
      contract,
    };
  }
  private validateSources(contract: ReproductionContract, current: boolean) {
    const parents = new Set<string>();
    for (const target of [...contract.targets, ...(contract.schemaVersion === "ols-reproduction/1.0.0" ? [{source:contract.ols.paper.source}] : [])]) {
      if (!target.source) continue;
      const { ref, start, end, quote } = target.source;
      const actual = this.materials.read({
        artifactId: ref.artifactId,
        revisionId: ref.revisionId,
        fragmentId: ref.fragmentId,
      });
      if (
        kernelHash(actual.sourceRef) !== kernelHash(ref) ||
        actual.text.slice(start, end) !== quote ||
        (current && actual.newerRevisionId)
      )
        agentFail("source_changed");
      parents.add(actual.material.candidateId);
    }
    if (contract.schemaVersion === "ols-reproduction/1.0.0") this.verifyOlsSelection(contract);
    if (contract.workflow) {
      const key = String(contract.workflow.config.sourceKey).split(":"),
        actual = this.materials.read({
          artifactId: key[0],
          revisionId: key[1],
        });
      if (
        !actual.fragments.some((f) => f.id === key[2]) ||
        (current && actual.newerRevisionId)
      )
        agentFail("source_changed");
      parents.add(actual.material.candidateId);
    }
    return [...parents];
  }
  private olsTable(ref: {artifactId:string;revisionId:string}) {
    const identity={artifactId:ref.artifactId,revisionId:ref.revisionId};
    const material = this.materials.read(identity).material, provenance = material.results;
    if (!provenance) agentFail("relation_mismatch");
    const results = new KernelResults(this.db,this.projectId,this.runs);
    results.validateMaterial(material);
    const selected = results.readDraft({runId:provenance.runId,candidateId:provenance.candidateId,draftId:provenance.draftCandidateId});
    const table = selected.document.olsComparison ?? agentFail("relation_mismatch");
    return {...identity, columns:table.columns};
  }
  private verifyOlsSelection(contract: ReproductionContract) {
    if (contract.schemaVersion!=="ols-reproduction/1.0.0") return agentFail("relation_mismatch");
    const selection = contract.ols.selection;
    if (selection.kind === "prospective") return;
    const source = resolveResultsSource(this.runs,selection.sourceRef);
    if (source.method.id !== "ols-hc3" || resultsOlsModelId(source) !== selection.modelId ||
        kernelHash(this.runs.read(source.ref.runId).scope.workflow) !== kernelHash(contract.workflow)) agentFail("relation_mismatch");
    if (selection.table) {
      const table = this.olsTable(selection.table), column = table.columns[selection.table.column === "left" ? 0 : 1];
      if (column.modelId !== selection.modelId || kernelHash(column.ref) !== kernelHash(source.ref)) agentFail("relation_mismatch");
    }
  }
  private readiness(contract: ReproductionContract): {
    status: string;
    reasons: string[];
  } {
    const reasons: string[] = [];
    if (!contract.confirmed) reasons.push("contract_confirmation_required");
    if (!contract.workflow) reasons.push("data_or_analysis_missing");
    else if (contract.workflow.config.backend !== "isolated_python")
      reasons.push("isolated_python_required");
    if (contract.schemaVersion === "1.0.0" && contract.workflow && parseAnalysisMethod(contract.workflow.config.method).id === "welch-two-sample") reasons.push("welch_reproduction_unsupported");
    if (contract.schemaVersion !== "ols-reproduction/1.0.0" && contract.workflow && parseAnalysisMethod(contract.workflow.config.method).id === "ols-hc3") reasons.push("ols_reproduction_unsupported");
    if (contract.schemaVersion === "ols-reproduction/1.0.0") {
      if (contract.ols.selection.kind !== "prospective") reasons.push("post_hoc_result_selected");
      const preparation = contract.workflow?.config.preparation;
      if (preparation && contract.workflow) {
        const commitment = parseAnalysisPreparationCommitment(preparation,parseAnalysisMethod(contract.workflow.config.method));
        if (commitment.version === "2.0.0" && !commitment.commonSample.agreement.origins) reasons.push("legacy_common_sample_read_only");
      }
    }
    const execution = contract.workflow?.config.execution as
      { expectedArtifacts?: string[] } | undefined;
    if (
      execution &&
      !execution.expectedArtifacts?.some((name) =>
        ["statistics.json", "result.json"].includes(name),
      )
    )
      reasons.push("descriptive_statistics_output_required");
    if (
      !contract.targets.some(
        (target) =>
          target.kind === "numeric" && target.source && !target.missing.length,
      )
    )
      reasons.push("no_runnable_target");
    try {
      this.validateSources(contract, true);
    } catch {
      reasons.push("source_changed_or_unavailable");
    }
    return { status: reasons.length ? "waiting" : "ready", reasons };
  }
  read(input: unknown) {
    const v = kernelRecord(input, ["contractId"]);
    agentId(v.contractId);
    const record = this.contract(v.contractId),
      versions = this.contracts().filter((r) => r.groupId === record.groupId);
    const runs = this.runs
      .list()
      .filter((r) => r.scope.reproductionOrigin?.contractId === record.id)
      .map((r) => ({
        id: r.id,
        requestId: r.requestId,
        status: r.status,
        lastError: r.lastError,
        grantRevision: r.grantRevision,
      }));
    const reports = this.db
      .all<{ candidate_id: string }>(
        "SELECT candidate_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE 'reproduction:report:%' ORDER BY rowid",
        this.projectId,
      )
      .map((r) => this.report(r.candidate_id))
      .filter((r) => r.value.contractId === record.id)
      .map((r) => ({
        id: r.id,
        parentId: r.value.parentId,
        runId: r.value.runId,
        timing: r.value.timing,
        createdAt: r.createdAt,
      }));
    return {
      ...record,
      latestId: versions.at(-1)?.id ?? record.id,
      versions: versions.map(({ id, createdAt }) => ({ id, createdAt })),
      readiness: this.readiness(record.contract),
      sourceChecks: record.contract.targets.map((target) => {
        if (!target.source) return { targetId: target.id, status: "unbound" };
        try {
          const { ref, start, end, quote } = target.source;
          const source = this.materials.read({
            artifactId: ref.artifactId,
            revisionId: ref.revisionId,
            fragmentId: ref.fragmentId,
          });
          return {
            targetId: target.id,
            status: source.newerRevisionId
              ? "changed"
              : kernelHash(source.sourceRef) === kernelHash(ref) &&
                  source.text.slice(start, end) === quote
                ? "current"
                : "unavailable",
          };
        } catch {
          return { targetId: target.id, status: "unavailable" };
        }
      }),
      runs,
      reports,
    };
  }
  list() {
    return withMaterialVerificationScope(this.db,this.projectId,()=>this.listExact());
  }
  private listExact() {
    const latest = new Map<
      string,
      ReturnType<KernelReproduction["contract"]>
    >();
    for (const record of this.contracts()) latest.set(record.groupId, record);
    const olsTables: ReturnType<KernelReproduction["olsTable"]>[] = [];
    const olsUnavailableTables: {artifactId:string;revisionId:string;reason:string}[] = [];
    const artifacts=this.db.all<{data:string}>("SELECT data FROM research_artifacts WHERE project_id=? ORDER BY created_at,artifact_id",this.projectId).map(row=>{
      const parsed=parseResearchArtifact(JSON.parse(row.data));
      if (!parsed.ok || parsed.value.projectId!==this.projectId) return agentFail("corrupt_state");
      return parsed.value;
    });
    for (const artifact of artifacts) for (const revision of artifact.revisions) {
      const p=revision.managedMaterial?.results;
      if (!p) continue;
      const ref={artifactId:artifact.id,revisionId:revision.id};
      try {
        const results = new KernelResults(this.db,this.projectId,this.runs);
        const doc=results.readDraft({runId:p.runId,candidateId:p.candidateId,draftId:p.draftCandidateId}).document;
        if (doc.olsComparison) olsTables.push(this.olsTable(ref));
      } catch(error) {
        const reason=error && typeof error==="object" && "code" in error && typeof error.code==="string" && /^[a-z][a-z0-9_]{0,63}$/.test(error.code) ? error.code : "source_unavailable";
        olsUnavailableTables.push({...ref,reason});
      }
    }
    return {
      groups: [...latest.values()].map((r) => this.read({ contractId: r.id })),
      olsSources: new KernelResults(this.db,this.projectId,this.runs).sources({}).sources.filter(source=>source.method.id === "ols-hc3").map(source=>({source,modelId:resultsOlsModelId(source),workflow:this.runs.read(source.ref.runId).scope.workflow})),
      olsTables,
      olsUnavailableTables,
    };
  }
  async save(input: unknown) {
    const v = kernelRecord(input, ["requestId", "parentId", "contract"]);
    agentId(v.requestId);
    const contract = parseReproductionContract(v.contract),
      parents = this.validateSources(contract, false);
    let parent: ReturnType<KernelReproduction["contract"]> | null = null;
    if (v.parentId !== null) {
      agentId(v.parentId);
      parent = this.contract(v.parentId);
      parents.push(parent.id);
    }
    const requestId = `reproduction:contract:${v.requestId}`,
      existing = this.materials.byRequest(requestId);
    const value: ContractRecord = {
      format: "sestina-reproduction-contract",
      schemaVersion: "1.0.0",
      projectId: this.projectId,
      groupId: parent?.groupId ?? null,
      parentId: parent?.id ?? null,
      contract,
    };
    if (existing) {
      if (kernelHash(this.stored(existing.id).value) !== kernelHash(value))
        agentFail("idempotency_conflict");
      return this.read({ contractId: existing.id });
    }
    if (
      parent &&
      this.contracts()
        .filter((r) => r.groupId === parent.groupId)
        .at(-1)?.id !== parent.id
    )
      agentFail("stale_revision");
    const candidate = await this.materials.intake({
      requestId,
      name: "reproduction-targets.json",
      mode: "text",
      text: JSON.stringify(value),
      derivedFromCandidateIds: [...new Set(parents)],
    });
    return this.read({ contractId: candidate.id });
  }
  prefill(input: unknown, historical = false) {
    const v = kernelRecord(input, ["contractId", "generation"]);
    agentId(v.contractId);
    agentInt(v.generation, 1_000_000);
    if (v.generation < 1) agentFail("invalid_record");
    const record = this.contract(v.contractId),
      c = record.contract;
    if (!historical && c.schemaVersion === "ols-reproduction/1.0.0" && c.ols.selection.kind !== "prospective") agentFail("post_hoc_execution_forbidden");
    if (!historical) {
      if (
        this.contracts()
          .filter((r) => r.groupId === record.groupId)
          .at(-1)?.id !== record.id
      )
        agentFail("direction_stale");
      if (this.readiness(c).status !== "ready") agentFail("source_missing");
    }
    const workflow = c.workflow ?? agentFail("source_missing"),
      key = String(workflow.config.sourceKey).split(":"),
      actual = this.materials.read({ artifactId: key[0], revisionId: key[1] });
    const requestId = `reproduction-run:${record.id}:${v.generation}`;
    const origin: ReproductionOrigin = {
      schemaVersion: "1.0.0",
      contractId: record.id,
      contractDigest: record.digest,
      requestId,
    };
    return {
      requestId,
      reproductionOrigin: origin,
      goal: `论文结果复现 / Paper result reproduction: ${c.title}`,
      workflow,
      materials: [
        {
          artifactId: String(key[0]),
          revisionId: String(key[1]),
          contentHash: actual.material.parsed.digest,
          permissionVersion: actual.material.privacyVersion,
          fragmentIds: actual.fragments.map((f) => f.id),
          outbound: false,
        },
      ],
      resourceLimits: ANALYSIS_LIMITS,
    };
  }
  compare(input: unknown) {
    return withMaterialVerificationScope(this.db,this.projectId,()=>this.compareExact(input));
  }
  private compareExact(input: unknown) {
    const v = kernelRecord(input, [
      "contractId",
      "runId",
      "timing",
      "sourceRef",
    ]);
    agentId(v.contractId);
    if (!["prospective", "post_hoc"].includes(String(v.timing)))
      agentFail("invalid_record");
    const record = this.contract(v.contractId),
      c = record.contract;
    this.validateSources(c, false);
    if (v.runId !== null) agentId(v.runId);
    const run = v.runId === null ? null : this.runs.read(v.runId);
    if (c.schemaVersion === "ols-reproduction/1.0.0") {
      const selection = c.ols.selection;
      if (selection.kind === "result" && (v.timing !== "post_hoc" || run?.id !== selection.sourceRef.runId || (v.sourceRef !== null && kernelHash(v.sourceRef) !== kernelHash(selection.sourceRef)))) agentFail("relation_mismatch");
    }
    if (run) {
      if (kernelHash(run.scope.workflow) !== kernelHash(c.workflow))
        agentFail("relation_mismatch");
      if (v.timing === "prospective") {
        const o = parseReproductionOrigin(run.scope.reproductionOrigin);
        if (
          o.contractId !== record.id ||
          o.contractDigest !== record.digest ||
          o.requestId !== run.requestId
        )
          agentFail("relation_mismatch");
      }
    }
    const source =
      v.sourceRef === null
        ? null
        : resolveResultsSource(this.runs, v.sourceRef);
    if (source && source.ref.runId !== run?.id) agentFail("relation_mismatch");
    const modern = c.schemaVersion === "1.1.0" || c.schemaVersion === "ols-reproduction/1.0.0";
    const execution = modern && run && !source ? executionWithoutSource(this.runs, run) : null;
    const valueStatus: OlsReproductionComparison["valueStatus"] = !execution || ["draft","ready","not_executed"].includes(execution.status) ? "not_executed"
      : execution.status === "cancelled" ? "cancelled" : ["failed","refused"].includes(execution.status) ? "failed" : execution.status === "running" ? "running" : "execution_unknown";
    const rows: (ReproductionNumberComparison & Partial<OlsReproductionComparison> & {targetId:string;rawActual:number|null})[] = c.targets.map((target) => ({
      targetId: target.id,
      ...(c.schemaVersion === "ols-reproduction/1.0.0" ? compareOlsReproductionTarget(target,c,source) : compareReproductionTarget(target, source)),
      ...(c.schemaVersion === "ols-reproduction/1.0.0" && !source ? {valueStatus,comparisonReason:execution?.reason ?? (valueStatus === "not_executed" ? "not_executed" : valueStatus)} : {}),
    }));
    const manifest =
      source && run
        ? this.runs.repository.record(
            run.id,
            "attempt",
            source.ref.jobAttemptId,
          )?.payload.result
        : null;
    const compared = rows.filter((r) =>
      ["within_tolerance", "outside_tolerance"].includes(c.schemaVersion === "ols-reproduction/1.0.0" ? r.numericJudgment ?? r.judgment : r.judgment),
    );
    const code = c.workflow
      ? approvedAnalysisCode(
          parseAnalysisMethod(c.workflow.config.method),
          c.workflow.config.execution as Parameters<
            typeof approvedAnalysisCode
          >[1],
          c.schemaVersion === "ols-reproduction/1.0.0" ? olsCommonSampleRule(parseAnalysisPreparationCommitment(c.workflow.config.preparation,parseAnalysisMethod(c.workflow.config.method))) : undefined,
        )
      : null;
    const candidateCodeDigest = code === null ? null : kernelBytesHash(code),
      codeDigest = source
        ? sourceExecutionCodeDigest(source.ref, manifest)
        : candidateCodeDigest;
    return {
      contractId: record.id,
      contractDigest: record.digest,
      runId: run?.id ?? null,
      timing: v.timing as "prospective" | "post_hoc",
      executionStatus: source && modern ? source.status : execution?.status ?? run?.status ?? "not_started",
      executionError: execution?.reason ?? run?.lastError ?? null,
      ...(modern ? { runStatus: run?.status ?? "not_started" } : {}),
      sourceRef: source?.ref ?? null,
      coverage: source?.coverage ?? null,
      rows,
      counts: {
        total: rows.length,
        compared: compared.length,
        withinTolerance: compared.filter(
          (r) => (c.schemaVersion === "ols-reproduction/1.0.0" ? r.numericJudgment ?? r.judgment : r.judgment) === "within_tolerance",
        ).length,
        notCompared: rows.length - compared.length,
      },
      scientificValidity: "not_established" as const,
      dataOriginVerification: "user_declaration_only" as const,
      manifest: manifest ?? null,
      codeDigest,
      ...(modern ? { codeDigestKind: source ? "executed" as const : code === null ? "none" as const : "candidate" as const } : {}),
      ...(c.schemaVersion === "ols-reproduction/1.0.0" ? { modelId:source ? resultsOlsModelId(source) : null, preparation:source?.preparationCommitment ?? c.workflow?.config.preparation ?? null, selectedModel:c.ols.selection } : {}),
      compatibility:
        c.patch && code
          ? {
              ...c.patch,
              candidateCode: code,
              executedCode: source && candidateCodeDigest === codeDigest ? code : null,
              originalDigest: kernelBytesHash(c.patch.originalCode),
              codeDigest: candidateCodeDigest,
              diff: `--- original\n+++ candidate\n${c.patch.originalCode
                .split("\n")
                .map((line) => `-${line}`)
                .join("\n")}\n${code
                .split("\n")
                .map((line) => `+${line}`)
                .join("\n")}`,
              semanticEquivalence: "not_established",
            }
          : null,
    };
  }
  sources(input: unknown) {
    const v = kernelRecord(input, ["contractId", "runId", "timing"]);
    agentId(v.contractId);
    agentId(v.runId);
    this.compare({ ...v, sourceRef: null });
    return {
      sources: new KernelResults(this.db, this.projectId, this.runs)
        .sources({})
        .sources.filter((s) => s.ref.runId === v.runId),
    };
  }
  async saveReport(input: unknown) {
    const v = kernelRecord(input, [
      "requestId",
      "parentId",
      "contractId",
      "runId",
      "timing",
      "sourceRef",
      "author",
    ]);
    agentId(v.requestId);
    const comparison = this.compare({
        contractId: v.contractId,
        runId: v.runId,
        timing: v.timing,
        sourceRef: v.sourceRef,
      }),
      author = parseAuthor(v.author);
    const contract = this.contract(comparison.contractId);
    if (
      author.explanations.some(
        (e) => !contract.contract.targets.some((t) => t.id === e.targetId),
      )
    )
      agentFail("relation_mismatch");
    if (v.parentId !== null) {
      agentId(v.parentId);
      const old = this.report(v.parentId);
      if (old.value.contractId !== comparison.contractId)
        agentFail("relation_mismatch");
    }
    const value: ReportRecord = {
      format: "sestina-reproduction-report",
      schemaVersion: "1.0.0",
      ...(contract.contract.schemaVersion === "1.1.0" ? { presentationVersion: "welch-readable/1" as const } : {}),
      ...(contract.contract.schemaVersion === "ols-reproduction/1.0.0" ? { presentationVersion: "ols-readable/2" as const } : {}),
      projectId: this.projectId,
      contractId: comparison.contractId,
      parentId: v.parentId,
      runId: comparison.runId,
      timing: comparison.timing,
      sourceRef: comparison.sourceRef,
      comparison,
      author,
    };
    const requestId = `reproduction:report:${v.requestId}`;
    const existing = this.materials.byRequest(requestId);
    if (existing) {
      const previous = this.report(existing.id).value;
      const requested = { ...value };
      // Retrying a request made before the renderer was versioned retains the
      // exact historical report and cannot silently upgrade its presentation.
      if (previous.presentationVersion === undefined) delete requested.presentationVersion;
      else requested.presentationVersion=previous.presentationVersion;
      if (kernelHash(previous) !== kernelHash(requested)) agentFail("idempotency_conflict");
      return this.reportView({ reportId: existing.id });
    }
    const candidate = await this.materials.intake({
      requestId,
      name: "reproduction-comparison.json",
      mode: "text",
      text: JSON.stringify(value),
      derivedFromCandidateIds: [
        contract.id,
        ...(v.parentId ? [v.parentId] : []),
      ],
    });
    return this.reportView({ reportId: candidate.id });
  }
  private report(id: string) {
    const { candidate, value } = this.stored(id),
      v = kernelRecord(value, [
        "format",
        "schemaVersion",
        "presentationVersion",
        "projectId",
        "contractId",
        "parentId",
        "runId",
        "timing",
        "sourceRef",
        "comparison",
        "author",
      ]);
    if (v.format !== "sestina-reproduction-report") agentFail("invalid_record");
    if (v.presentationVersion !== undefined && v.presentationVersion !== "welch-readable/1" && v.presentationVersion !== "ols-readable/1" && v.presentationVersion !== "ols-readable/2") agentFail("unsupported_schema");
    agentId(v.contractId);
    parseAuthor(v.author);
    return {
      id,
      createdAt: candidate.createdAt,
      value: v as unknown as ReportRecord,
    };
  }
  reportView(input: unknown) {
    return withMaterialVerificationScope(this.db,this.projectId,()=>this.reportViewExact(input));
  }
  private reportViewExact(input: unknown) {
    const v = kernelRecord(input, ["reportId"]);
    agentId(v.reportId);
    const report = this.report(v.reportId),
      contract = this.contract(report.value.contractId);
    if (report.value.presentationVersion === "welch-readable/1" && contract.contract.schemaVersion !== "1.1.0" || (report.value.presentationVersion === "ols-readable/1" || report.value.presentationVersion === "ols-readable/2") && contract.contract.schemaVersion !== "ols-reproduction/1.0.0") agentFail("relation_mismatch");
    // Retain the original comparison snapshot; revalidation is separately visible.
    let verified = true;
    try {
      const current = this.compare({
        contractId: report.value.contractId,
        runId: report.value.runId,
        timing: report.value.timing,
        sourceRef: report.value.sourceRef,
      });
      if (kernelHash(current) !== kernelHash(report.value.comparison))
        verified = false;
    } catch {
      verified = false;
    }
    return {
      ...report,
      contract,
      verified,
      markdown: this.markdown(report.value, contract.contract),
      adoption: this.adoption(v.reportId),
    };
  }
  private markdown(r: ReportRecord, c: ReproductionContract) {
    if (r.presentationVersion === "welch-readable/1") return readableWelchReport(r, c);
    if (r.presentationVersion === "ols-readable/1" || r.presentationVersion === "ols-readable/2") return readableOlsReport(r,c);
    const cell = (v: string | number | null | undefined) =>
      String(v ?? "未知 / Unknown")
        .replaceAll("|", "\\|")
        .replace(/\r?\n/g, "<br>");
    const rows = r.comparison.rows.map((row) => {
      const t =
        c.targets.find((x) => x.id === row.targetId) ??
        agentFail("relation_mismatch");
      if (c.schemaVersion === "1.1.0") {
        const direction = t.mapping?.contrast
          ? `${t.mapping.contrast.comparisonGroup} − ${t.mapping.contrast.referenceGroup}`
          : t.mapping?.group ?? "待确认 / Unconfirmed";
        const reason = "comparisonReason" in row ? row.comparisonReason : null;
        const undefinedReason = "undefinedReason" in row ? row.undefinedReason : null;
        return `| ${[t.id, t.metric, t.reportedText, t.reportedValueKind ?? null, direction, row.rawActual, row.actual, row.absoluteDifference, row.relativeDifference, t.unit, t.sample, JSON.stringify(t.rule), row.judgment, reason, undefinedReason].map(cell).join(" | ")} |`;
      }
      return `| ${[t.metric, t.reportedText, row.rawActual, row.actual, row.absoluteDifference, row.relativeDifference, t.unit, t.sample, t.rule.kind === "unconfirmed" ? "待确认" : t.rule.reason, row.judgment].map(cell).join(" | ")} |`;
    });
    const table = c.schemaVersion === "1.1.0"
      ? "| 项目 ID | 目标 / Target | 报告 / Reported | 报告类型 / Value kind | 方向或组 / Direction or group | 实际原始 / Raw | 换算后 / Converted | 与报告值绝对差 / Absolute vs reported | 与报告值相对差 / Relative vs reported | 目标单位 / Unit | 口径 / Scope | 比较规则 / Rule | 判断 / Judgment | 原因 / Reason | 不可估计原因 / Undefined reason |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"
      : "| 目标 / Target | 报告 / Reported | 实际原始 / Raw | 换算后 / Converted | 绝对差 / Absolute | 相对差 / Relative | 单位 / Unit | 口径 / Scope | 规则依据 / Basis | 判断 / Judgment |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |";
    return `# ${c.title}\n\n${c.dataOrigin === "synthetic_demo" ? "合成工程技术演示 / Synthetic engineering demonstration. 不是原论文结果复现。" : "数值复现记录 / Numerical reproduction record."}\n\n科学解释未确立 / Scientific validity not established. 数据来源是用户声明，系统仅核验确切本地材料和执行。\n\n合同 / Contract: ${r.contractId}\n运行 / Run: ${r.runId ?? "not_started"}\n设定时点 / Timing: ${r.timing}\n执行状态 / Execution: ${r.comparison.executionStatus}\n比较范围 / Compared: ${r.comparison.counts.compared}/${r.comparison.counts.total}; 符合 / Within tolerance: ${r.comparison.counts.withinTolerance}; 未比较 / Not compared: ${r.comparison.counts.notCompared}\n\n${table}\n${rows.join("\n")}\n\n## 作者说明 / Author statements (not verified execution facts)\n\n${r.author.summary}\n\n${r.author.explanations.map((e) => `- ${e.targetId} / ${e.category} (解释候选 / hypothesis): ${e.text}`).join("\n")}\n\n## 局限 / Limitations\n\n${r.author.limitations}\n\n## 再次运行条件 / Rerun conditions\n\n${r.author.rerunConditions}\n\n## 冻结目标与来源 / Frozen targets and sources\n\n\`\`\`json\n${JSON.stringify(c, null, 2)}\n\`\`\`\n\n## 执行与兼容补丁 / Execution and compatibility evidence\n\n\`\`\`json\n${JSON.stringify(r.comparison, null, 2)}\n\`\`\`\n`;
  }
  async prepare(input: unknown) {
    const v = kernelRecord(input, ["reportId"]);
    agentId(v.reportId);
    const report = this.reportView(v);
    if (!report.verified) agentFail("result_unproven");
    return this.materials.intake({
      requestId: `reproduction:adopt:${v.reportId}`,
      name: "论文结果复现说明.md",
      mode: "text",
      text: report.markdown,
      derivedFromCandidateIds: [v.reportId],
    });
  }
  private adoption(reportId: string) {
    const candidate = this.materials.byRequest(
      `reproduction:adopt:${reportId}`,
    );
    if (!candidate) return null;
    // Adoption is a relationship to registered artifact revisions.  Do not
    // validate every unrelated pending candidate merely to find that relation.
    const artifacts = this.db.all<{ data: string }>(
      "SELECT data FROM research_artifacts WHERE project_id=? ORDER BY created_at,artifact_id",
      this.projectId,
    ).map((row) => {
      const parsed = parseResearchArtifact(JSON.parse(row.data));
      if (!parsed.ok || parsed.value.projectId !== this.projectId) agentFail("corrupt_state");
      return parsed.value;
    });
    const artifact = artifacts.find((a) =>
        a.revisions.some(
          (r) => r.managedMaterial?.candidateId === candidate.id,
        ),
      );
    const revision = artifact?.revisions.find(
      (r) => r.managedMaterial?.candidateId === candidate.id,
    );
    if (!artifact || !revision) return null;
    return {
      artifactId: artifact.id,
      revisionId: revision.id,
      candidateId: candidate.id,
      digest: candidate.material.parsed.digest,
    };
  }
  export(input: unknown) {
    const v = kernelRecord(input, ["reportId", "includeReproduction"]);
    agentId(v.reportId);
    if (typeof v.includeReproduction !== "boolean") agentFail("invalid_record");
    const report = this.reportView({ reportId: v.reportId });
    if (!report.verified || !report.adoption) agentFail("authority_required");
    const adopted = this.materials.read({
      artifactId: report.adoption.artifactId,
      revisionId: report.adoption.revisionId,
    });
    if (adopted.text !== report.markdown) agentFail("result_unproven");
    // Export the verified execution manifest (identity + artifact metadata),
    // rather than copying the runtime observation's artifact bodies. The
    // original frozen comparison remains local and retains its exact digest.
    const olsExport=report.contract.contract.schemaVersion==="ols-reproduction/1.0.0";
    const exportedReport=olsExport ? {
      ...report.value,
      comparison:{...report.value.comparison,manifest:report.value.comparison.manifest === null ? null : {
        projectionVersion:"ols-execution-index/1",
        manifest:kernelRecord(report.value.comparison.manifest,["outcome","manifest","elapsedMs"]).manifest,
      }},
    } : report.value;
    const files = [
      { name: "论文结果复现说明.md", text: adopted.text },
      {
        name: "目标与比较清单.json",
        text: JSON.stringify(
          {
            schemaVersion: "1.0.0",
            reportId: report.id,
            adoption: report.adoption,
            contract: report.contract,
            report: exportedReport,
            ...(olsExport ? {exportProjectionVersion:"ols-report-export/1",originalComparisonDigest:kernelHash(report.value.comparison)} : {}),
          },
          null,
          2,
        ),
      },
    ];
    if (v.includeReproduction) {
      if (!report.value.sourceRef || !report.value.runId)
        agentFail("source_missing");
      const ref = resolveResultsSource(this.runs, report.value.sourceRef).ref;
      const candidates = this.runs.repository
        .records(ref.runId, "candidate")
        .filter(
          (c) =>
            c.actorKind === "runtime" &&
            c.payload.status === "indexed" &&
            c.goalRevision === ref.goalRevision &&
            c.grantRevision === ref.grantRevision &&
            c.payload.name === "reproduction.json",
        );
      const found = candidates
        .map((c) => ({ c, text: this.runs.candidateText(ref.runId, c.id) }))
        .filter(({ text }) => {
          try {
            const body = JSON.parse(text) as {
              manifest?: { executionIdentity?: string };
            };
            return body.manifest?.executionIdentity === ref.executionIdentity;
          } catch {
            return false;
          }
        });
      if (found.length !== 1) agentFail("result_unproven");
      files.push({
        name: "reproduction.json",
        text: found[0]?.text ?? agentFail("result_unproven"),
      });
    }
    return {
      reportId: report.id,
      files: files.map((f) => ({
        ...f,
        digest: kernelBytesHash(f.text),
        bytes: Buffer.byteLength(f.text),
      })),
      excluded: [
        "完整论文 / full papers",
        "聊天与凭证 / chats and credentials",
        ...(v.includeReproduction
          ? []
          : [
              "原始输入快照与原复现包 / raw input snapshot and original reproduction package",
            ]),
      ],
      inclusion: v.includeReproduction
        ? "Explicitly selected original reproduction.json includes its exact input, code and outputs."
        : "Report and comparison manifest include selected quotations, the frozen contract and any explicit code or compatibility patch.",
    };
  }
}
export function verifyReproductionOrigin(
  db: StorageDatabase,
  projectId: string,
  requestId: string,
  goal: string,
  scope: AgentScope,
  historical = false,
) {
  if (!scope.reproductionOrigin) return;
  const o = parseReproductionOrigin(scope.reproductionOrigin),
    service = new KernelReproduction(db, projectId);
  const prepared = service.prefill(
    {
      contractId: o.contractId,
      generation: Number(requestId.split(":").at(-1)),
    },
    historical,
  );
  if (
    o.requestId !== requestId ||
    goal !== prepared.goal ||
    kernelHash(o) !== kernelHash(prepared.reproductionOrigin) ||
    kernelHash(scope.workflow) !== kernelHash(prepared.workflow) ||
    kernelHash(scope.materials) !== kernelHash(prepared.materials) ||
    scope.host ||
    scope.managedPi ||
    scope.collaboration ||
    scope.context
  )
    agentFail("relation_mismatch");
}
