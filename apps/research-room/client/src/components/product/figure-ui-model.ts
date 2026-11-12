import type { FigureGroupIdentity, FigureGroupSelection, FigureSettings } from "../../api/figure-dto.js";
import type { ResultsSourceDto } from "../../api/results-dto.js";

export function figureGroupIdentityKey(identity: FigureGroupIdentity): string {
  return JSON.stringify(identity);
}
export function figureEmptyMessage(kind: "descriptive-summary-point" | "welch-mean-difference-ci" | "ols-coefficient-ci", en: boolean): string {
  if (kind === "ols-coefficient-ci") return en ? "The coefficient interval is not estimable; inspect its reason in the value table." : "本次系数区间不可估计；请查看数值表中的原因。";
  return kind === "welch-mean-difference-ci"
    ? en ? "The contrast is not estimable; inspect the reason in the value table." : "本次差值不可估计；请查看数值表中的原因。"
    : en ? "No selected group has a valid value to plot; all groups remain in the point table." : "所选组没有可绘制的有效值；各组仍保留在点表中。";
}

export function defaultFigureSettings(source: ResultsSourceDto, en: boolean): FigureSettings {
  if (source.method.id === "ols-hc3") return {
    sourceId: source.sourceId, metric: "coefficient", termId: "intercept", layoutVersion: "ols-publication/1",
    groups: [{ identity: { kind: "overall" }, label: en ? "Intercept" : "截距" }], showSampleStandardDeviation: false, precision: 4,
    title: en ? "Regression coefficient and HC3 95% confidence interval" : "回归系数及 HC3 95% 置信区间",
    caption: "", altText: en ? "One OLS coefficient, its HC3 95% confidence interval and zero reference line." : "单个 OLS 系数、HC3 95% 置信区间与零参考线。", authorExplanation: "",
  };
  if (source.method.id === "welch-two-sample") {
    const { comparisonGroup, referenceGroup } = source.method.comparison;
    return {
      sourceId: source.sourceId, metric: "meanDifference", layoutVersion: "welch-publication/1",
      groups: [{ identity: { kind: "overall" }, label: `${comparisonGroup} − ${referenceGroup}` }],
      showSampleStandardDeviation: false, precision: 2,
      title: en ? "Mean difference and 95% confidence interval" : "均值差及 95% 置信区间",
      caption: "",
      altText: en ? "Comparison minus reference mean difference and its 95% confidence interval." : "比较组减参照组的均值差和 95% 置信区间。",
      authorExplanation: "",
    };
  }
  const groupVariable = source.method.variables.group;
  const groups: FigureGroupSelection[] = groupVariable === null
    ? [{ identity: { kind: "overall" }, label: en ? "Overall" : "总体" }]
    : (source.statistics.groups ?? []).map((group) => group.group === null
      ? { identity: { kind: "missing" }, label: en ? "Missing group" : "分组缺失" }
      : { identity: { kind: "value", value: group.group }, label: group.group });
  return {
    sourceId: source.sourceId,
    metric: "mean",
    groups,
    showSampleStandardDeviation: false,
    precision: 2,
    title: en ? "Descriptive summary" : "描述性汇总",
    caption: "",
    altText: en ? "Descriptive summary point plot." : "描述性汇总点图。",
    authorExplanation: "",
  };
}

/** Keep an explicitly loaded Welch figure's layout when changing its source;
 * only a newly created Welch figure receives the publication default. */
export function figureSettingsForSource(current: FigureSettings | undefined, source: ResultsSourceDto, en: boolean): FigureSettings {
  const defaults = defaultFigureSettings(source, en);
  if (!current) return defaults;
  if (source.method.id === "ols-hc3" || current.metric === "coefficient") return { ...defaults, title: current.title, caption: current.caption, altText: current.altText, authorExplanation: current.authorExplanation, precision: current.precision };
  const { layoutVersion: defaultLayout, ...base } = defaults;
  const layoutVersion = source.method.id === "welch-two-sample" && current.metric === "meanDifference" ? current.layoutVersion : defaultLayout;
  return {
    ...base,
    ...(layoutVersion ? { layoutVersion } : {}),
    metric: source.method.id === "welch-two-sample" || current.metric === "meanDifference" ? defaults.metric : source.method.version === "1.0.0" && current.metric === "median" ? "mean" : current.metric,
    showSampleStandardDeviation: source.method.id !== "welch-two-sample" && current.metric === "mean" && current.showSampleStandardDeviation && source.method.version === "2.0.0",
    precision: current.precision,
    title: current.title,
    caption: current.caption,
    altText: current.altText,
    authorExplanation: current.authorExplanation,
  };
}

export function moveFigureGroup(
  groups: readonly FigureGroupSelection[],
  identityKey: string,
  delta: -1 | 1,
): FigureGroupSelection[] {
  const next = [...groups];
  const from = next.findIndex((group) => figureGroupIdentityKey(group.identity) === identityKey);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= next.length) return next;
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(to, 0, moved);
  return next;
}
