import type { ComparisonFigureSettings, ComparisonFigureSideDto, ComparisonFigureSpecDto, FigureGroupIdentity, FigureGroupSelection } from "../../api/figure-dto.js";
import { figureGroupIdentityKey } from "./figure-ui-model.js";

type SideValue = Pick<ComparisonFigureSideDto, "rawValue" | "effectiveN" | "reason">;
interface ComparisonView {
  spec: Pick<ComparisonFigureSettings, "oldSourceId" | "newSourceId" | "groups" | "title" | "caption" | "altText" | "authorExplanation">;
  plotData: { rows: { identity: FigureGroupIdentity; label: string; old: SideValue; new: SideValue }[] };
}

export function comparisonFigureSettings(spec: ComparisonFigureSpecDto): ComparisonFigureSettings {
  const { kind, language, oldSourceId, newSourceId, oldLabel, newLabel, groups, precision, title, caption, altText, authorExplanation } = spec;
  return { kind, language, oldSourceId, newSourceId, oldLabel, newLabel, groups: structuredClone(groups), precision, title, caption, altText, authorExplanation };
}

export function comparisonFigureGroups(spec: ComparisonFigureSpecDto): FigureGroupSelection[] {
  const options = new Map(spec.groups.map(group => [figureGroupIdentityKey(group.identity), group]));
  const add = (group: FigureGroupSelection) => {
    const key = figureGroupIdentityKey(group.identity);
    if (!options.has(key)) options.set(key, group);
  };
  add({ identity: { kind: "overall" }, label: spec.language === "en" ? "Overall" : "总体" });
  for (const source of [spec.sources.old, spec.sources.new]) {
    for (const row of source.projection.statistics.groups ?? []) {
      add(row.group === null
        ? { identity: { kind: "missing" }, label: spec.language === "en" ? "Missing group" : "缺失分组" }
        : { identity: { kind: "value", value: row.group }, label: row.group });
    }
  }
  return [...options.values()];
}

export function compareGroupMeanFigureViews(before: ComparisonView, after: ComparisonView) {
  const textFields = ["title", "caption", "altText", "authorExplanation"] as const;
  const textComparisons = textFields.map(field => ({ field, before: before.spec[field], after: after.spec[field] }));
  const textChanges = textComparisons.filter(change => change.before !== change.after);
  const beforeGroups = new Map(before.spec.groups.map(group => [figureGroupIdentityKey(group.identity), group]));
  const afterGroups = new Map(after.spec.groups.map(group => [figureGroupIdentityKey(group.identity), group]));
  const hiddenGroups = [...beforeGroups].filter(([key]) => !afterGroups.has(key)).map(([, group]) => group);
  const shownGroups = [...afterGroups].filter(([key]) => !beforeGroups.has(key)).map(([, group]) => group);
  const previousOrder = [...beforeGroups.keys()].filter(key => afterGroups.has(key));
  const nextOrder = [...afterGroups.keys()].filter(key => beforeGroups.has(key));
  const orderChanged = previousOrder.some((key, index) => key !== nextOrder[index]);
  const labelChanges = [...beforeGroups].flatMap(([key, group]) => {
    const next = afterGroups.get(key);
    return next && next.label !== group.label ? [{ identity: group.identity, before: group.label, after: next.label }] : [];
  });
  const sourceChanges = (["old", "new"] as const).filter(role => before.spec[`${role}SourceId`] !== after.spec[`${role}SourceId`]);
  const beforeRows = new Map(before.plotData.rows.map(row => [figureGroupIdentityKey(row.identity), row]));
  const afterRows = new Map(after.plotData.rows.map(row => [figureGroupIdentityKey(row.identity), row]));
  const comparisonRows = [
    ...before.plotData.rows.map(row => ({ identity: row.identity, label: row.label, before: row, after: afterRows.get(figureGroupIdentityKey(row.identity)) })),
    ...after.plotData.rows.filter(row => !beforeRows.has(figureGroupIdentityKey(row.identity)))
      .map(row => ({ identity: row.identity, label: row.label, before: undefined, after: row })),
  ];
  const matchingSides = after.plotData.rows.flatMap(row => {
    const previous = beforeRows.get(figureGroupIdentityKey(row.identity));
    if (!previous) return [];
    return (["old", "new"] as const).flatMap(role => {
      const left = previous[role], right = row[role];
      return [{ identity: row.identity, label: row.label, role, before: left, after: right }];
    });
  });
  const valueChanges = matchingSides.filter(change => change.before.rawValue !== change.after.rawValue || change.before.effectiveN !== change.after.effectiveN);
  const reasonChanges = matchingSides.filter(change => change.before.reason !== change.after.reason);
  return { textComparisons, textChanges, comparisonRows, hiddenGroups, shownGroups, orderChanged, labelChanges, sourceChanges, valueChanges, reasonChanges };
}
