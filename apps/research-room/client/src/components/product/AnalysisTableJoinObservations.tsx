import { useEffect, useRef, useState } from "react";
import type { AnalysisTableJoinPreview } from "@sestina/application-ports";
import {
  decodeAnalysisTableJoinObservations,
  decodeAnalysisTableJoinPreview,
  type AnalysisTableJoinComparisonDto,
  type AnalysisTableJoinObservationTargetDto,
  type AnalysisTableJoinObservationPageDto,
} from "../../api/analysis-table-join-dto.js";
import { researchRoomApi } from "../../api/client.js";
import { Button } from "../primitives/Button.js";
import { analysisTableJoinError, PageControls, tableJoinPageSize } from "./AnalysisTableJoinPreview.js";
import { AnalysisUnits } from "./AnalysisUnits.js";

export interface ObservationSelection {
  side: "old" | "next";
  table: "observation" | "reference";
  record: number;
}

export function SourceRecord({ projectId, en, comparison, selection, onClose }: {
  projectId: string;
  en: boolean;
  comparison: AnalysisTableJoinComparisonDto;
  selection: ObservationSelection;
  onClose: () => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [source, setSource] = useState<AnalysisTableJoinPreview>();
  const [error, setError] = useState<unknown>();
  const heading = useRef<HTMLHeadingElement>(null);
  const side = comparison[selection.side];
  useEffect(() => {
    const controller = new AbortController();
    setSource(undefined);
    setError(undefined);
    void researchRoomApi.kernel(projectId, "workflow_table_join_read", {
      input: {
        artifactId: side.output.artifactId,
        revisionId: side.output.revisionId,
        limit: tableJoinPageSize,
        sourceRecord: { table: selection.table, record: selection.record },
      },
    }, decodeAnalysisTableJoinPreview, controller.signal).then(view => {
      if (controller.signal.aborted) return;
      if (view.output?.artifactId !== side.output.artifactId || view.output.revisionId !== side.output.revisionId ||
          view.observation.artifactId !== side.observation.artifactId || view.observation.revisionId !== side.observation.revisionId ||
          view.reference.artifactId !== side.reference.artifactId || view.reference.revisionId !== side.reference.revisionId ||
          view.sourceRecord?.table !== selection.table || view.sourceRecord.record !== selection.record)
        throw Error("invalid_analysis_table_join_projection");
      setSource(view);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => { controller.abort(); };
  }, [projectId, side, selection]);
  useEffect(() => {
    if (source || error !== undefined) heading.current?.focus();
  }, [source, error]);
  const tableName = selection.table === "observation" ? say("观测表", "Observation table") : say("对照表", "Reference table");
  const label = selection.table === "reference"
    ? `${selection.side === "old" ? say("旧版", "Old") : say("新版", "New")} ${tableName}`
    : tableName;
  return <section className="analysis-table-join-record" aria-label={say("确切来源记录", "Exact source record")}
    data-testid="table-join-observation-source-record">
    <h5 ref={heading} tabIndex={-1}>{label} · {say(`第 ${selection.record} 条数据记录`, `Data record ${selection.record}`)}</h5>
    {!source && error === undefined && <p role="status">{say("正在读取来源记录…", "Reading the source record…")}</p>}
    {error !== undefined && <p role="alert" className="inline-error">{analysisTableJoinError(error, en)}</p>}
    {source?.sourceRecord && <>
      <p>{source[selection.table].name} · {source[selection.table].revisionId}</p>
      <dl>{source.sourceRecord.cells.map(cell => <div key={cell.column}>
        <dt>{cell.column}</dt>
        <dd>{cell.value === "" ? say("（空）", "(empty)") : <code className="table-join-cell-value">{cell.value}</code>}
          {cell.truncated && say("（仅显示开头）", "(display shortened)")}</dd>
      </div>)}</dl>
    </>}
    <Button type="button" variant="quiet" onClick={onClose}>{say("关闭来源记录", "Close source record")}</Button>
  </section>;
}

export function AnalysisTableJoinObservations({ projectId, en, comparison, group, onClose, readOnly = true }: {
  projectId: string;
  en: boolean;
  comparison: AnalysisTableJoinComparisonDto;
  group: AnalysisTableJoinObservationTargetDto;
  onClose?: () => void;
  readOnly?: boolean;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<AnalysisTableJoinObservationPageDto>();
  const [error, setError] = useState<unknown>();
  const [selection, setSelection] = useState<ObservationSelection>();
  const heading = useRef<HTMLHeadingElement>(null);
  const sourceLaunch = useRef<HTMLButtonElement | null>(null);
  const overall = group.kind === "overall";
  const title = overall ? say("总体观测", "Overall observations") : say("本组观测", "Group observations");
  const groupLabel = group.kind === "missing" ? say("缺失分组", "Missing group") : group.group;
  const row = comparison.rows.find(item => item.kind === group.kind && item.group === group.group);
  const oldSourceRef = comparison.old.sourceRef;
  const newSourceRef = comparison.next.sourceRef;
  const groupKind = group.kind;
  const groupValue = group.group;
  const beforeEffectiveRows = row?.before.effectiveRows;
  const afterEffectiveRows = row?.after.effectiveRows;
  useEffect(() => {
    heading.current?.focus();
    setOffset(0);
  }, [group.kind, group.group]);
  useEffect(() => {
    const controller = new AbortController();
    setPage(undefined);
    setError(undefined);
    setSelection(undefined);
    void researchRoomApi.kernel(projectId, "workflow_table_join_results_observations", {
      input: {
        resultRef: oldSourceRef,
        newSourceRef,
        group: { kind: groupKind, group: groupValue },
        offset,
        limit: tableJoinPageSize,
      },
    }, decodeAnalysisTableJoinObservations, controller.signal).then(view => {
      if (controller.signal.aborted) return;
      if (beforeEffectiveRows === undefined || afterEffectiveRows === undefined || view.offset !== offset ||
          view.beforeEffectiveRows !== beforeEffectiveRows || view.afterEffectiveRows !== afterEffectiveRows)
        throw Error("invalid_analysis_table_join_projection");
      setPage(view);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => { controller.abort(); };
  }, [projectId, oldSourceRef, newSourceRef, groupKind, groupValue, offset, beforeEffectiveRows, afterEffectiveRows]);
  type ObservationSide = AnalysisTableJoinObservationPageDto["rows"][number]["before"];
  const groupText = (value: string | null) => value ?? say("缺失分组", "Missing group");
  const sideCell = (item: ObservationSide, side: "old" | "next") => {
    const referenceRecord = item.referenceRecord;
    return <td data-observation-side={side}>
      <div>{say("组别", "Group")} {groupText(item.group)}</div>
      <div>{say("分析值", "Analysis value")} {item.value === null ? say("缺失", "Missing") : String(item.value)}</div>
      <div>{item.status === "included" ? (overall ? say("计入总体均值", "Included in the overall mean") : item.counted
        ? say("计入本组均值", "Included in this group's mean")
        : say(`计入「${groupText(item.group)}」的均值`, `Included in the mean for ${groupText(item.group)}`)) :
        item.status === "missing_value" ? say("未计入均值，数值缺失", "Excluded from mean, missing value") :
          say("未计入均值，重复记录被排除", "Excluded from mean, duplicate record")}
        {item.status === "duplicate" && item.duplicateOf !== null &&
          <> · {say("首次保留记录", "First retained record")} {item.duplicateOf}</>}
      </div>
      {referenceRecord === null ? <div>{say("未匹配对照记录", "No matching reference record")}</div> :
        <Button type="button" variant="quiet" data-testid={side === "old" ? "table-join-reference-source-old" : "table-join-reference-source-new"}
          onClick={event => { sourceLaunch.current = event.currentTarget; setSelection({ side, table: "reference", record: referenceRecord }); }}>
          {say("查看对照表记录", "Open reference record")} {referenceRecord}
        </Button>}
    </td>;
  };
  return <section className="analysis-table-join-record" data-testid="table-join-observations"
    aria-label={title}>
    <h4 ref={heading} tabIndex={-1}>{title}{groupLabel !== null && ` · ${groupLabel}`}</h4>
    <p>{overall ? say("逐条显示同一观测记录在两次运行中的分组、数值和总体纳入情况。", "Each row shows the same observation, its group and value, and whether it counted toward the overall mean in each run.") : say("显示旧版或新版属于本组的观测，记录号对应同一观测表版本中的逻辑数据记录。", "Showing observations in this group in either run. Record numbers identify logical data records in the same observation-table revision.")}</p>
    {[comparison.old, comparison.next].map((run, index) => {
      const source = say(`第 ${run.reference.version} 版对照表`, `Reference table v${run.reference.version}`);
      return <AnalysisUnits key={run.sourceRef.output.candidateId + run.runId} projectId={projectId} en={en} sourceRef={run.sourceRef} group={group} readOnly={readOnly}
        onObservation={(record, trigger) => { sourceLaunch.current = trigger; setSelection({ side: index === 0 ? "old" : "next", table: "observation", record }); }}
        label={say(`${source} · 核对统计口径`, `${source} · Inspect analysis units`)} />;
    })}
    {!page && error === undefined && <p role="status">{say("正在读取两次运行的观测…", "Reading observations from both runs…")}</p>}
    {error !== undefined && <p role="alert" className="inline-error">{analysisTableJoinError(error, en)}</p>}
    {page && <>
      <p data-testid="table-join-observation-counts">{overall ? say("输入观测记录", "Input observation records") : say("相关观测", "Related observations")} {page.total} · {say("旧版计入均值", "Old included in mean")} {page.beforeEffectiveRows} · {say("新版计入均值", "New included in mean")} {page.afterEffectiveRows}</p>
      {overall && page.beforeSum !== undefined && page.afterSum !== undefined && <p>
        {say("计入总体的观测值总和", "Sum of included values")} · {say("旧版", "Old")} {page.beforeSum} · {say("新版", "New")} {page.afterSum}
      </p>}
      {overall && page.rows.some(row => row.before.counted && row.after.counted && row.before.group !== row.after.group) &&
        <p>{say("分组变化会影响各组的有效观测数。总体按有效数值计入，未匹配分组的有效观测也计入总体。", "Group changes affect group counts. Valid observations also count toward the overall mean when no group matches.")}</p>}
      {page.rows.length > 0 && <div className="workflow-table-scroll analysis-table-join-table" role="region" tabIndex={0}
        aria-label={say("两次运行的观测", "Observations in both runs")}>
        <table data-testid="table-join-observation-table">
          <thead><tr><th scope="col">{say("观测记录", "Observation record")}</th><th scope="col">{say("匹配键", "Matching key")}</th>
            <th scope="col">{comparison.old.runNumber ? say(`第 ${comparison.old.runNumber} 次运行`, `Run ${comparison.old.runNumber}`) : say("旧版", "Old")}</th>
            <th scope="col">{comparison.next.runNumber ? say(`第 ${comparison.next.runNumber} 次运行`, `Run ${comparison.next.runNumber}`) : say("新版", "New")}</th></tr></thead>
          <tbody>{page.rows.map(item => <tr key={item.observationRecord} data-observation-record={item.observationRecord}>
            <th scope="row"><Button type="button" variant="quiet" data-testid="table-join-observation-source"
              onClick={event => { sourceLaunch.current = event.currentTarget; setSelection({ side: "old", table: "observation", record: item.observationRecord }); }}>
              {say("查看观测记录", "Open observation record")} {item.observationRecord}
            </Button></th>
            <td>{item.key.value === "" ? say("（空）", "(empty)") : item.key.value}{item.key.truncated && "…"}</td>
            {sideCell(item.before, "old")}{sideCell(item.after, "next")}
          </tr>)}</tbody>
        </table>
      </div>}
      <div data-testid="table-join-observation-pages"><PageControls en={en} offset={page.offset} total={page.total} shown={page.rows.length}
        busy={false} onChange={setOffset} /></div>
    </>}
    {selection && <SourceRecord projectId={projectId} en={en} comparison={comparison} selection={selection} onClose={() => {
      setSelection(undefined); sourceLaunch.current?.focus();
    }} />}
    {onClose && <Button type="button" variant="quiet" onClick={onClose}>{overall ? say("关闭总体观测", "Close overall observations") : say("关闭本组观测", "Close group observations")}</Button>}
  </section>;
}
