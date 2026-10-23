import type { FigureGroupIdentity, FigureGroupSelection, FigureSettings } from "../../api/figure-dto.js";
import type { ResultsSourceDto } from "../../api/results-dto.js";

export function figureGroupIdentityKey(identity: FigureGroupIdentity): string {
  return JSON.stringify(identity);
}

export function defaultFigureSettings(source: ResultsSourceDto, en: boolean): FigureSettings {
  const groupVariable = source.method.variables.group;
  const groups: FigureGroupSelection[] = groupVariable === null
    ? [{ identity: { kind: "overall" }, label: en ? "Overall" : "总体" }]
    : source.statistics.groups.map((group) => group.group === null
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
