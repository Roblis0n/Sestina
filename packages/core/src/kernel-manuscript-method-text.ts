import { agentFail, type ResultsSourceProjection } from "@sestina/research";

export function buildExecutedMethodText(source: ResultsSourceProjection): string {
  const method = source.method;
  if (method.id !== "welch-two-sample" && (method.id !== "descriptive-statistics" || method.version !== "2.0.0")) agentFail("result_unproven");
  const preparation = method.preparation;
  const commitment = source.preparationCommitment ?? agentFail("result_unproven");
  return [
    `实际${method.id === "welch-two-sample" ? "Welch 两独立组均值差分析" : "描述统计"}方法：${method.id}/${method.version}。`,
    `变量：${method.variables.value}；含义：${preparation.dictionary.valueMeaning ?? "未知"}；单位：${preparation.dictionary.unit ?? "未知"}。`,
    ...(method.id === "welch-two-sample" ? [`分组变量含义：${source.dataDictionary[method.variables.group] ?? "未提供 / Not provided in this historical Run"}。`] : []),
    `观察单位：${preparation.dictionary.observationUnit ?? "未知"}；样本单位：${preparation.dictionary.sampleUnit ?? "未知"}。主体标识：${method.variables.subject ?? "未指定"}；分组：${method.variables.group ?? "无分组"}。技术行号仅用于定位，不证明样本独立。`,
    `准备规则：数值转换 ${preparation.numericConversion}；缺失标记 ${method.id === "welch-two-sample" ? JSON.stringify(preparation.missingMarkers).replaceAll("[", "\\[").replaceAll("]", "\\]") : JSON.stringify(preparation.missingMarkers)}；缺失值按规则保留记录并排除在数值统计之外；重复处理 ${method.duplicates}。`,
    ...(method.id === "welch-two-sample" ? [
      `方向：${method.comparison.comparisonGroup} − ${method.comparison.referenceGroup}；两独立样本、无权重、双侧检验、零假设差值为0、固定95%置信区间；未先检验方差齐性或切换 pooled t-test。`,
      `研究者适用性判断：${method.independence.rationale}。该说明不构成系统已证明独立性。算法 ${method.algorithm}；Student-t 概率和分位数使用冻结代码中的 jStat 1.9.6 MIT 来源实现。`,
      `统计包括每组有效n、均值、样本标准差、样本流，以及有方向差值、标准误、Welch–Satterthwaite自由度、t、双侧p和95%置信区间；不可估计保持原因。数值核验不证明代表性、分布条件、实际意义或因果效应。`,
    ] : [`统计包括计数、总和、均值、最小值、最大值、中位数，以及样本标准差（分母 n−1）。无法定义的统计量保持未知并保留原因。`]),
    `来源数据：${source.ref.input.artifactId}/${source.ref.input.revisionId}；原始文件摘要 ${source.ref.input.originalDigest}；受管内容摘要 ${source.ref.input.digest}；执行输入快照摘要 ${source.ref.inputSnapshotDigest}；准备规则确认摘要 ${commitment.confirmationDigest}；准备源摘要 ${commitment.sourceDigest}；准备后快照摘要 ${commitment.snapshotDigest}；方法摘要 ${source.ref.methodDigest}。`,
  ].join("\n\n");
}
