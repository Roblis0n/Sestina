import { useEffect, useId, useRef, useState } from "react";
import type { AnalysisTableJoinVersion } from "@sestina/application-ports";
import {
  analysisTableJoinRunChoiceKey,
  decodeAnalysisTableJoinComparison,
  decodeAnalysisTableJoinResultChoices,
  type AnalysisTableJoinComparisonDifference,
  type AnalysisTableJoinComparisonDto,
  type AnalysisTableJoinComparisonRowDto,
  type AnalysisTableJoinObservationTargetDto,
  type AnalysisTableJoinRunChoiceDto,
  type AnalysisTableJoinRunChoicesDto,
} from "../../api/analysis-table-join-dto.js";
import { researchRoomApi } from "../../api/client.js";
import type { KernelReviewDto } from "../../api/kernel-dto.js";
import type { ResultsSourceDto, ResultsSourceRefDto, ResultsViewDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import { AnalysisTableJoinDraftUpdate } from "./AnalysisTableJoinDraftUpdate.js";
import { AnalysisTableJoinObservations } from "./AnalysisTableJoinObservations.js";
import { GroupMeanComparisonFigure } from "./GroupMeanComparisonFigure.js";
import { analysisTableJoinError } from "./AnalysisTableJoinPreview.js";

const differenceText: Record<AnalysisTableJoinComparisonDifference, readonly [string, string]> = {
  observation: ["观测表版本不同。", "The observation table revisions differ."],
  rule: ["匹配键或补入列规则不同。", "The matching keys or copied-column rules differ."],
  reference_artifact: ["两次运行使用不同的对照材料。", "The runs use different reference materials."],
  reference_version: ["所选 Run 的对照表版本并非原版本的已采纳后继版本。", "The selected run does not use an adopted successor to the original reference revision."],
  method_id: ["统计方法不同。", "The statistical methods differ."],
  method_version: ["统计方法版本不同。", "The method versions differ."],
  value_column: ["数值列不同。", "The value columns differ."],
  group_column: ["分组列不同。", "The grouping columns differ."],
  subject_column: ["主体列不同。", "The subject columns differ."],
  missing_rule: ["缺失值处理规则不同。", "The missing-value rules differ."],
  duplicates_rule: ["重复记录处理规则不同。", "The duplicate-record rules differ."],
  seed: ["随机种子不同。", "The random seeds differ."],
  missing_markers: ["逐列缺失值标记不同。", "The per-column missing markers differ."],
  numeric_conversion: ["数值转换规则不同。", "The numeric conversion rules differ."],
  value_meaning: ["数值变量含义不同。", "The value variable definitions differ."],
  unit: ["数值单位不同。", "The value units differ."],
  observation_unit: ["观察单位不同。", "The observation units differ."],
  sample_unit: ["样本单位不同。", "The sample units differ."],
  data_dictionary: ["数据字典不同。", "The data dictionaries differ."],
  backend: ["所选 Run 未用本机固定统计算子执行。", "The selected run did not use the local fixed statistics operator."],
  output_incomplete: ["所选 Run 缺少完整、可核验的统计输出。", "The selected run lacks a complete, verifiable statistics output."],
};

function numberText(value: number, signed = false) {
  if (value < 0) return "−" + String(-value);
  return signed && value > 0 ? "+" + String(value) : String(value);
}

function sameRef(actual: ResultsSourceRefDto, expected: ResultsSourceRefDto) {
  return actual.runId === expected.runId && actual.jobAttemptId === expected.jobAttemptId &&
    actual.executionIdentity === expected.executionIdentity && actual.output.candidateId === expected.output.candidateId &&
    actual.output.digest === expected.output.digest && actual.input?.digest === expected.input?.digest &&
    actual.input?.artifactId === expected.input?.artifactId && actual.input?.revisionId === expected.input?.revisionId;
}

export async function readAnalysisTableJoinComparison(projectId: string, resultRef: ResultsSourceRefDto, newSourceRef: ResultsSourceRefDto, signal?: AbortSignal) {
  const view = await researchRoomApi.kernel(projectId, "workflow_table_join_results_compare", {
    input: { resultRef, newSourceRef },
  }, decodeAnalysisTableJoinComparison, signal);
  if (!sameRef(view.old.sourceRef, resultRef) || !sameRef(view.next.sourceRef, newSourceRef))
    throw Error("invalid_analysis_table_join_projection");
  return view;
}

function materialLink({ artifactId, revisionId }: AnalysisTableJoinVersion) {
  return "/project/materials?" + new URLSearchParams({ artifact: artifactId, revision: revisionId }).toString();
}

function RunSources({ info, en }: { info: AnalysisTableJoinRunChoiceDto | AnalysisTableJoinComparisonDto["old"]; en: boolean }) {
  return (
    <dl className="table-join-comparison-sources">
      <div><dt>Run</dt><dd><a href={`/project/tasks?run=${encodeURIComponent(info.runId)}`}>{info.runId}</a></dd></div>
      {info.sourceRef && <div><dt>{en ? "Frozen statistics output" : "冻结统计输出"}</dt><dd>{info.sourceRef.output.name} · {info.sourceRef.output.candidateId} · SHA-256 {info.sourceRef.output.digest}</dd></div>}
      <div><dt>{en ? "Observation table" : "观测表"}</dt><dd><a href={materialLink(info.observation)}>{info.observation.name} · {info.observation.revisionId}</a></dd></div>
      <div><dt>{en ? "Derived table" : "派生表"}</dt><dd><a href={materialLink(info.output)}>{info.output.name} · {info.output.revisionId}</a></dd></div>
      <div><dt>{en ? "Reference table" : "对照表"}</dt><dd><a href={materialLink(info.reference)}>
        {info.reference.name} · {en ? `Version ${info.reference.version}` : `第 ${info.reference.version} 版`} · {info.reference.revisionId}
      </a></dd></div>
    </dl>
  );
}

function ComparisonRow({ row, en, selected, onObservations }: {
  row: AnalysisTableJoinComparisonRowDto;
  en: boolean;
  selected: boolean;
  onObservations: (group: AnalysisTableJoinObservationTargetDto, button: HTMLButtonElement) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const cell = (side: "old" | "new" | "delta", effectiveRows: number, mean: number | null, reason?: string) => (
    <td data-comparison-side={side}>
      <div>{say("有效观测数", "Valid observations")} <span data-comparison-metric="n">{numberText(effectiveRows, side === "delta")}</span></div>
      <div>{say("均值", "Mean")} <span data-comparison-metric="mean">{mean === null ? "—" : numberText(mean, side === "delta")}</span></div>
      {reason && <small>{reason}</small>}
    </td>
  );
  const beforeReason = row.before.reason === "group_absent" ? say("旧版不存在此组", "Group absent in old run") :
    row.before.reason === "no_valid_values" ? say("没有有效数值", "No valid values") : undefined;
  const afterReason = row.after.reason === "group_absent" ? say("新版不存在此组", "Group absent in new run") :
    row.after.reason === "no_valid_values" ? say("没有有效数值", "No valid values") : undefined;
  const deltaReason = row.delta.meanReason === "group_absent" ? say("只有一版有此组", "Group present on one side") :
    row.delta.meanReason === "no_valid_values" ? say("至少一版没有有效数值", "One or both runs have no valid values") :
    row.delta.meanReason === "numerical_range" ? say("均值差超出数值范围", "Mean difference exceeds the numeric range") : undefined;
  const observationGroup: AnalysisTableJoinObservationTargetDto | undefined = row.kind === "missing" || row.kind === "overall"
    ? { kind: row.kind, group: null }
    : row.group !== null ? { kind: "group", group: row.group } : undefined;
  return (
    <tr data-result-group={row.group ?? row.kind} data-result-group-kind={row.kind}>
      <th scope="row">
        {row.kind === "overall" ? say("总体", "Overall") : row.kind === "missing" ? say("缺失分组", "Missing group") : row.group}
        {row.presence === "old_only" && <small>{say("消失组", "Removed group")}</small>}
        {row.presence === "new_only" && <small>{say("新增组", "New group")}</small>}
        {observationGroup && <Button type="button" variant="quiet" data-testid="table-join-observations-open"
          aria-expanded={selected} onClick={event => { onObservations(observationGroup, event.currentTarget); }}>
          {row.kind === "overall" ? say("展开总体有效 n", "Expand overall valid n") : say("查看本组观测", "View group observations")}
        </Button>}
      </th>
      {cell("old", row.before.effectiveRows, row.before.mean, beforeReason)}
      {cell("new", row.after.effectiveRows, row.after.mean, afterReason)}
      {cell("delta", row.delta.effectiveRows, row.delta.mean, deltaReason)}
    </tr>
  );
}

export function AnalysisTableJoinComparisonEvidence({ projectId, en, comparison, compactSources, initialGroup, readOnly }: { projectId: string; en: boolean; comparison: AnalysisTableJoinComparisonDto; compactSources?: boolean; initialGroup?: AnalysisTableJoinObservationTargetDto; readOnly?: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [observationGroup, setObservationGroup] = useState<AnalysisTableJoinObservationTargetDto | undefined>(initialGroup);
  const observationLaunch = useRef<HTMLButtonElement | null>(null);
  const sources = <div className="table-join-impact-pair">
      <div><h4>{say("旧版来源", "Old sources")}</h4><RunSources info={comparison.old} en={en} /></div>
      <div><h4>{say("新版来源", "New sources")}</h4><RunSources info={comparison.next} en={en} /></div>
    </div>;
  const sideTitle = (side: AnalysisTableJoinComparisonDto["old"], fallback: string) => compactSources && side.runNumber
    ? say(`第 ${side.runNumber} 次运行`, `Run ${side.runNumber}`) : fallback;
  return <>
    {compactSources ? <details><summary>{say("查看两次运行的冻结统计输出与原表", "Show frozen statistics outputs and source tables")}</summary>{sources}</details> : sources}
    {comparison.rows.length > 0 && <div className="workflow-table-scroll analysis-table-join-table table-join-result-comparison"
      role="region" tabIndex={0} aria-label={say("总体与分组变化", "Overall and group changes")}>
      <table data-testid="table-join-actual-comparison-table">
        <caption>{say("总体与分组变化", "Overall and group changes")}</caption>
        <thead><tr>
          <th scope="col">{say("组别", "Group")}</th>
          <th scope="col">{sideTitle(comparison.old, say(`旧版（第 ${comparison.old.reference.version} 版）`, `Old (version ${comparison.old.reference.version})`))}</th>
          <th scope="col">{sideTitle(comparison.next, say(`新版（第 ${comparison.next.reference.version} 版）`, `New (version ${comparison.next.reference.version})`))}</th>
          <th scope="col">{say("新版减旧版", "New minus old")}</th>
        </tr></thead>
        <tbody>{comparison.rows.map(row => <ComparisonRow key={JSON.stringify([row.kind, row.group])} row={row} en={en}
          selected={observationGroup?.kind === row.kind && observationGroup.group === row.group}
          onObservations={(group, button) => {
            observationLaunch.current = button;
            setObservationGroup(current => current?.kind === group.kind && current.group === group.group ? undefined : group);
          }} />)}</tbody>
      </table>
    </div>}
    {observationGroup && <AnalysisTableJoinObservations key={JSON.stringify([observationGroup.kind, observationGroup.group])}
      projectId={projectId} en={en} comparison={comparison} group={observationGroup} {...(readOnly === undefined ? {} : { readOnly })}
      onClose={() => { setObservationGroup(undefined); observationLaunch.current?.focus(); }} />}
  </>;
}

export function AnalysisTableJoinActualComparison({ projectId, resultRef, en, readOnly, sources, onDraft, onRefresh, onReview }: {
  projectId: string;
  resultRef: ResultsSourceRefDto;
  en: boolean;
  readOnly: boolean;
  sources: ResultsSourceDto[];
  onDraft: (view: ResultsViewDto) => void;
  onRefresh: () => Promise<unknown>;
  onReview: (review: KernelReviewDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<AnalysisTableJoinRunChoicesDto>();
  const [selectedRun, setSelectedRun] = useState("");
  const [comparison, setComparison] = useState<AnalysisTableJoinComparisonDto>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<unknown>();
  const readRequest = useRef<AbortController | null>(null);
  const launch = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(false);
  const labelId = useId();
  const selected = choices?.candidates.find(choice => analysisTableJoinRunChoiceKey(choice) === selectedRun);
  useEffect(() => {
    if (!open) {
      if (restoreFocus.current) launch.current?.focus();
      restoreFocus.current = false;
      return;
    }
    heading.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError(undefined);
    void researchRoomApi.kernel(projectId, "workflow_table_join_result_choices", { input: { resultRef } },
      decodeAnalysisTableJoinResultChoices, controller.signal,
    ).then(view => {
      if (controller.signal.aborted) return;
      if (view.candidates.some(choice => choice.runId === resultRef.runId))
        throw Error("invalid_analysis_table_join_projection");
      setChoices(view);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => { controller.abort(); };
  }, [open, projectId, resultRef]);
  useEffect(() => () => { readRequest.current?.abort(); }, []);
  const compare = async () => {
    if (!selected?.sourceRef || readRequest.current) return;
    const newSourceRef = selected.sourceRef;
    const controller = new AbortController();
    readRequest.current = controller;
    setReading(true);
    setError(undefined);
    try {
      const view = await readAnalysisTableJoinComparison(projectId, resultRef, newSourceRef, controller.signal);
      if (controller.signal.aborted) return;
      if (view.next.reference.revisionId !== selected.reference.revisionId)
        throw Error("invalid_analysis_table_join_projection");
      setComparison(view);
    } catch (failure) {
      if (!controller.signal.aborted) { setComparison(undefined); setError(failure); }
    } finally {
      if (readRequest.current === controller) {
        readRequest.current = null;
        setReading(false);
      }
    }
  };
  const close = () => {
    readRequest.current?.abort();
    readRequest.current = null;
    setReading(false);
    setChoices(undefined);
    setComparison(undefined);
    setError(undefined);
    restoreFocus.current = true;
    setOpen(false);
  };
  if (!open) return (
    <Button type="button" variant="quiet" ref={launch} data-testid="table-join-compare-actual" onClick={() => { setOpen(true); }}>
      {say("比较两次实际结果", "Compare two actual results")}
    </Button>
  );
  const differences = comparison?.differences ?? selected?.differences ?? [];
  return (
    <section className="analysis-table-join-panel analysis-table-join-record" aria-labelledby={labelId}
      data-testid="table-join-actual-comparison">
      <h3 id={labelId} ref={heading} tabIndex={-1}>{say("比较两次实际结果", "Compare two actual results")}</h3>
      <p>{say("原 Run", "Original run")} {resultRef.runId}</p>
      {!choices && error === undefined && <p role="status">{say("正在读取已完成的新 Run…", "Reading completed runs…")}</p>}
      {choices?.candidates.length === 0 && <p>{say("暂无可对照的已完成 Run。", "There is no completed run to compare.")}</p>}
      {Boolean(choices?.unavailable.length) && <div role="status">
        <p>{say("以下 Run 的来源无法核验。", "Sources could not be verified for these runs.")}</p>
        <ul>{choices?.unavailable.map(item => <li key={item.runId}>{item.runId} · {analysisTableJoinError({ code: item.reason }, en)}</li>)}</ul>
      </div>}
      {Boolean(choices?.candidates.length) && <div className="kernel-actions">
        <label>
          {say("选择已完成的新 Run", "Choose a completed new run")}
          <select value={selectedRun} disabled={reading} onChange={event => {
            setSelectedRun(event.target.value);
            setComparison(undefined);
            setError(undefined);
          }}>
            <option value="">{say("选择一个 Run", "Choose a run")}</option>
            {selectedRun && !selected && <option value={selectedRun} disabled>{say("所选 Run 的输出已不可用", "Selected run output is unavailable")}</option>}
            {choices?.candidates.map(choice => (
              <option value={analysisTableJoinRunChoiceKey(choice)} key={analysisTableJoinRunChoiceKey(choice)}>
                {choice.runId} · {choice.reference.name} {say(`第 ${choice.reference.version} 版`, `version ${choice.reference.version}`)}
                {choice.sourceRef && choices.candidates.some(other => other !== choice && other.runId === choice.runId)
                  ? ` · ${choice.sourceRef.jobAttemptId} · ${choice.sourceRef.output.name}` : ""}
                {choice.status === "incomplete" ? say(" · 输出不完整", " · Incomplete output") :
                  choice.status === "incompatible" ? say(" · 条件不同", " · Different conditions") : ""}
              </option>
            ))}
          </select>
        </label>
        <Button type="button" data-testid="table-join-compare-selected" disabled={!selected?.sourceRef || reading} onClick={() => { void compare(); }}>
          {say("比较所选 Run", "Compare selected run")}
        </Button>
      </div>}
      {reading && <p role="status">{say("正在核验两次已保存的统计输出…", "Verifying both saved statistics outputs…")}</p>}
      {error !== undefined && <p role="alert" className="inline-error">{analysisTableJoinError(error, en)}</p>}
      {comparison ? <AnalysisTableJoinComparisonEvidence projectId={projectId} en={en} comparison={comparison} readOnly={readOnly} /> :
        selected && differences.length > 0 && <RunSources info={selected} en={en} />}
      {differences.length > 0 && <div role="status">
        <p>{say("这两次运行无法按同一口径对照。", "These runs cannot be compared on the same basis.")}</p>
        <ul>{differences.map(code => <li key={code}>{differenceText[code][en ? 1 : 0]}</li>)}</ul>
      </div>}
      {comparison?.rows.length && !readOnly ? <GroupMeanComparisonFigure
        key={JSON.stringify([comparison.old.sourceRef.executionIdentity, comparison.next.sourceRef.executionIdentity,
          comparison.old.sourceRef.output.digest, comparison.next.sourceRef.output.digest])}
        projectId={projectId} comparison={comparison} sources={sources} en={en} onReview={onReview} /> : null}
      {comparison?.differences.length === 0 && !readOnly && <AnalysisTableJoinDraftUpdate
        projectId={projectId} comparison={comparison} en={en} onDraft={onDraft} onRefresh={onRefresh} />}
      <Button type="button" variant="quiet" onClick={close}>{say("关闭比较", "Close comparison")}</Button>
    </section>
  );
}
