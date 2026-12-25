import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalysisTableJoinObservationTargetDto } from "../../api/analysis-table-join-dto.js";
import { decodeAnalysisUnitsView, sameAnalysisRun, type AnalysisUnitsEvidenceDto, type AnalysisUnitsViewDto, type AnalysisUsesDto } from "../../api/analysis-units-dto.js";
import { researchRoomApi } from "../../api/client.js";
import type { ResultsSourceDto, ResultsSourceRefDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import "../../styles/analysis-units.css";

const limit = 20;
interface AnalysisUnitsProps {
  projectId: string; en: boolean; sourceRef: ResultsSourceRefDto; group: AnalysisTableJoinObservationTargetDto;
  readOnly?: boolean; evidence?: AnalysisUnitsEvidenceDto; onComputed?: () => void;
  onObservation?: (record: number, trigger: HTMLButtonElement) => void;
}

const numberText = (value: number | null, en: boolean) => value === null ? "—"
  : new Intl.NumberFormat(en ? "en" : "zh-CN", { maximumSignificantDigits: 15, useGrouping: false }).format(value);

function requestError(error: unknown, en: boolean) {
  const say = (zh: string, english: string) => en ? english : zh;
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : error instanceof Error ? error.message : "";
  const messages: Record<string, string> = {
    invalid_analysis_units_projection: say("核对结果与所选运行、范围或已保存依据不一致。", "The result differs from the selected run, scope, or saved evidence."),
    source_changed: say("当前来源与冻结运行不一致。请重新核对本次运行。", "The source differs from the frozen run. Recheck this run."),
    relation_mismatch: say("冻结运行无法核实所选统计范围。", "The selected scope could not be verified against the frozen run."),
    result_unproven: say("无法根据已保存的输入和准备快照核实原结果。", "The original result could not be verified against its saved input and preparation snapshot."),
    analysis_units_unavailable: say("该运行没有可以核对的分析准备快照。", "A verifiable preparation snapshot is unavailable for this run."),
    analysis_units_confirmation_stale: say("运行条件已变化，请复核更新后的口径。", "The calculation scope changed. Inspect the updated units."),
  };
  return messages[code] ?? say("无法核对所选运行的统计口径。请检查冻结来源后重新读取。", "Could not inspect the analysis units for this run. Check the frozen source and reload.");
}

function Blocked({ view, en }: { view: AnalysisUnitsViewDto; en: boolean }) {
  if (view.blockedReason === null) return null;
  const labels = {
    subject_not_provided: ["尚未给出主体字段，无法确认主体数量。", "A subject field is required to confirm the number of subjects."],
    missing_subject: ["有计入统计的记录缺少主体标识，无法确认完整的主体数或运行等权均值。", "Included records lack subject IDs. The total number of subjects and the equal-subject mean are unavailable."],
    no_valid_values: ["所选范围没有有效数值。", "No valid values are available in the selected scope."],
  };
  return <p role="status">{labels[view.blockedReason][en ? 1 : 0]}</p>;
}

function AnalysisUnitsSummary({ view, en }: { view: AnalysisUnitsViewDto; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const stats = [
    [say("原表输入记录", "Input records"), view.inputRows],
    [say("所选范围记录", "Records in scope"), view.scopeRows],
    [say("有效观测数（记录均值分母）", "Valid observations (record-mean denominator)"), view.effectiveRows],
    [say("不同主体标识数", "Distinct subject IDs"), view.distinctSubjects],
    [say("按记录计算的均值", "Record-weighted mean"), view.recordMean],
    [say("排除的重复记录", "Excluded duplicate records"), view.excludedDuplicates],
    [say("缺少数值", "Missing values"), view.missingValues],
    [say("缺失分组", "Missing group"), view.missingGroups],
    [say("未匹配对照记录", "Unmatched reference records"), view.unmatchedRows],
    [say("有效记录中缺少主体标识", "Valid records with missing subject IDs"), view.missingSubjects],
  ] as const;
  const { variables, preparation, duplicates } = view.method;
  return <>
    <dl className="analysis-units-facts">{stats.map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd>{numberText(value, en)}</dd>
    </div>)}</dl>
    {view.distinctSubjects === null && view.knownSubjects !== null && <p>{say("已核实的不同主体标识数", "Confirmed distinct subject IDs")} · {view.knownSubjects}</p>}
    <p>{say("按有效观测记录等权计算。主体标识计数用于追溯记录贡献。独立样本量需要另行核实。", "Each valid observation has equal weight in the original mean. Subject ID counts describe record contributions. Independence requires its own evidence.")}</p>
    <p>{say("明细保留缺少数值的记录，均值只纳入有效数值。", "Details include records with missing values. The mean includes valid values.")} {duplicates === "keep_all"
      ? say("原运行保留所有重复记录。", "The original run retained all duplicate records.")
      : say("原运行按主体、分组和数值保留第一条重复记录。", "The original run kept the first duplicate by subject, group, and value.")}</p>
    <details><summary>{say("查看方法、字段与确切运行", "Inspect method, fields, and exact run")}</summary>
      <dl className="analysis-units-facts">
        <div><dt>{say("观察单位", "Observation unit")}</dt><dd>{preparation.dictionary.observationUnit ?? "—"}</dd></div>
        <div><dt>{say("样本单位", "Sample unit")}</dt><dd>{preparation.dictionary.sampleUnit ?? "—"}</dd></div>
        <div><dt>{say("数值字段", "Value field")}</dt><dd>{variables.value}</dd></div>
        <div><dt>{say("分组字段", "Group field")}</dt><dd>{variables.group ?? "—"}</dd></div>
        <div><dt>{say("主体字段", "Subject field")}</dt><dd>{view.subjectField ?? "—"} {view.subjectOrigin === "prepared"
          ? say("· 来自分析准备", "· From analysis preparation") : view.subjectOrigin === "author" ? say("· 作者指定", "· Selected by author") : ""}</dd></div>
        <div><dt>{say("原始观测表", "Source observation table")}</dt><dd>{view.observation?.name ?? view.inputName}
          {view.observation?.revisionId ?? view.sourceRef.input?.revisionId ? <> · <code>{view.observation?.revisionId ?? view.sourceRef.input?.revisionId}</code></> : null}</dd></div>
        {view.reference && <div><dt>{say("分组对照表", "Grouping reference")}</dt><dd>{view.reference.name} · v{view.reference.version}</dd></div>}
      </dl>
      <p>{say("原运行", "Original run")} <code>{view.sourceRef.runId}</code> · {view.sourceRef.output.name} <code>{view.sourceRef.output.candidateId}</code></p>
      <p>{say("准备快照", "Preparation snapshot")} <code>{view.preparedDigest}</code></p>
    </details>
  </>;
}

function Pages({ en, offset, shown, total, section, onChange, busy }: { en: boolean; offset: number; shown: number; total: number; section: string; onChange: (value: number) => void; busy: boolean }) {
  if (total <= limit) return null;
  return <div className="kernel-actions" role="group" aria-label={section}>
    <Button type="button" variant="quiet" disabled={busy || !offset} onClick={() => { onChange(Math.max(0, offset - limit)); }}>{en ? "Previous page" : "上一页"}</Button>
    <span role="status">{offset + 1}–{offset + shown} / {total}</span>
    <Button type="button" variant="quiet" disabled={busy || !shown || offset + shown >= total} onClick={() => { onChange(offset + shown); }}>{en ? "Next page" : "下一页"}</Button>
  </div>;
}

function AnalysisUnitsDetails({ view, en, rowsSubject, showSubjectMeans, setRowsSubject, onRowPage, onSubjectPage, onObservation, fetching }: {
  view: AnalysisUnitsViewDto; en: boolean; rowsSubject: string; showSubjectMeans: boolean; fetching: boolean;
  setRowsSubject: (subject: string) => void; onRowPage: (offset: number) => void; onSubjectPage: (offset: number) => void;
  onObservation: AnalysisUnitsProps["onObservation"];
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const recordRef = useRef<HTMLHeadingElement>(null);
  const statusLabel = (entry: AnalysisUnitsViewDto["rows"][number]) => entry.status === "included" ? say("计入", "Included")
    : entry.status === "missing_value" ? say("数值缺失", "Missing value") : say("排除重复", "Duplicate excluded");
  return <>
    {view.subjects.length > 0 && <>
      <div className="workflow-table-scroll analysis-units-table" role="region" tabIndex={0} aria-label={say("各主体的记录贡献", "Record contributions by subject")}>
        <table>
          <caption>{say("各主体的记录贡献", "Record contributions by subject")}</caption>
          <thead><tr><th scope="col">{say("主体", "Subject")}</th><th scope="col">{say("有效记录数", "Valid records")}</th>
            {showSubjectMeans && <th scope="col">{say("主体内均值", "Within-subject mean")}</th>}<th scope="col">{say("查证", "Trace")}</th></tr></thead>
          <tbody>{view.subjects.map(item => <tr key={item.subject}><th scope="row">{item.subject}</th><td>{item.effectiveRows}</td>
            {showSubjectMeans && <td>{numberText(item.mean, en)}</td>}
            <td><Button type="button" variant="quiet" disabled={fetching} onClick={() => { setRowsSubject(item.subject); recordRef.current?.focus(); }}>
              {say(`查看 ${item.subject} 的记录`, `View records for ${item.subject}`)}</Button></td></tr>)}</tbody>
        </table>
      </div>
      <Pages en={en} offset={view.subjectOffset} total={view.knownSubjects ?? 0} shown={view.subjects.length} section={say("主体分页", "Subject pages")} onChange={onSubjectPage} busy={fetching} />
    </>}
    <div className="analysis-units-records">
      <h5 ref={recordRef} tabIndex={-1}>{rowsSubject ? say(`「${rowsSubject}」的有效观测`, `Valid observations for ${rowsSubject}`) : say("来源观测明细", "Source observations")}</h5>
      {rowsSubject && <Button type="button" variant="quiet" disabled={fetching} onClick={() => { setRowsSubject(""); }}>{say("显示范围内全部记录", "Show all records in scope")}</Button>}
      {!fetching && (view.rows.length > 0 ? <div className="workflow-table-scroll analysis-units-table" role="region" tabIndex={0} aria-label={say("来源观测明细", "Source observations")}>
        <table>
          <caption>{view.observation?.name ?? view.inputName}</caption>
          <thead><tr>{[say("原表记录号", "Source record"), say("主体", "Subject"), say("分组", "Group"),
            say("数值", "Value"), say("本次处理", "Treatment"), say("对照表记录号", "Reference record")].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{view.rows.map(entry => <tr key={entry.sourceRecord}><th scope="row">{onObservation
            ? <Button type="button" variant="quiet" onClick={event => { onObservation(entry.sourceRecord, event.currentTarget); }}>
              {say(`查看第 ${entry.sourceRecord} 条原始记录`, `Open source record ${entry.sourceRecord}`)}</Button> : entry.sourceRecord}</th><td>{entry.subject ?? "—"}</td>
            <td>{entry.group ?? "—"}</td><td>{numberText(entry.value, en)}</td><td>{statusLabel(entry)} {entry.duplicateOf !== null
              && say(`· 首次记录 ${entry.duplicateOf}`, `· first record ${entry.duplicateOf}`)}</td><td>{entry.referenceRecord ?? "—"}</td></tr>)}</tbody>
        </table>
      </div> : <p>{say("此范围没有来源记录。", "This scope contains no source records.")}</p>)}
      <Pages en={en} offset={view.offset} total={view.rowTotal} shown={view.rows.length} section={say("观测记录分页", "Observation pages")} onChange={onRowPage} busy={fetching} />
    </div>
  </>;
}

function AnalysisUnitsUses({ uses, en }: { uses: AnalysisUsesDto; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const label = { body: say("正文", "Manuscript text"), table: say("统计表", "Statistical table"), figure: say("图形", "Figure"), reply: say("正式答复", "Formal reply") };
  const current = uses.items.filter(item => item.current), earlier = uses.items.filter(item => !item.current);
  const renderUses = (items: AnalysisUsesDto["items"]) => <ul>{items.map(item => <li key={JSON.stringify([item.kind, item.revisionId, item.blockId, item.responseId])}>
    <p>{label[item.kind]} · {item.title} · {item.kind === "reply" ? say(`关联稿件 v${item.version}`, `Linked manuscript v${item.version}`) : `v${item.version}`}
      {item.sectionTitle && ` · ${item.sectionTitle}`}</p>
    {item.excerpt && <blockquote>{item.excerpt}</blockquote>}
    <details><summary>{say("查看确切引用位置", "Inspect exact citation location")}</summary><code>{item.revisionId} / {item.responseId ?? item.blockId}</code></details>
  </li>)}</ul>;
  return <details>
    <summary>{say("引用此分析的正式内容", "Adopted content citing this analysis")} ({uses.items.length})</summary>
    <p>{say("按确切运行列出已核实的引用。各引用适用的分组和措辞仍可逐条复核。", "Verified citations are listed for the exact run. Check the groups and wording for each citation.")}</p>
    {uses.unavailable > 0 && <p role="status">{say(`${uses.unavailable} 份历史记录暂时无法核实。`, `${uses.unavailable} historical records could not be verified.`)}</p>}
    {current.length > 0 && renderUses(current)}
    {earlier.length > 0 && <details><summary>{say("历史正式版中的引用", "Citations in earlier adopted versions")} ({earlier.length})</summary>{renderUses(earlier)}</details>}
    {uses.items.length === 0 && <p>{say("未找到已核实的引用。", "No verified citations were found.")}</p>}
  </details>;
}

function AnalysisUnitsReader({ projectId, en, sourceRef, group, readOnly, evidence, onComputed, onObservation }: AnalysisUnitsProps) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [view, setView] = useState<AnalysisUnitsViewDto>();
  const [uses, setUses] = useState<AnalysisUsesDto>();
  const [offset, setOffset] = useState(0);
  const [subjectOffset, setSubjectOffset] = useState(0);
  const [rowsSubject, setRowsSubject] = useState("");
  const [subjectField, setSubjectField] = useState(evidence?.subjectField ?? "");
  const [readError, setReadError] = useState<unknown>();
  const [runError, setRunError] = useState<unknown>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [confirmation, setConfirmation] = useState<string>();
  const [running, setRunning] = useState(false);
  const inFlight = useRef(false);
  const confirmationButton = useRef<HTMLButtonElement>(null);
  const verify = useCallback((value: AnalysisUnitsViewDto) => {
    if (!sameAnalysisRun(sourceRef, value.sourceRef) || group.kind !== value.group.kind || group.group !== value.group.group ||
      evidence && (evidence.confirmationDigest !== value.confirmationDigest || evidence.subjectField !== value.subjectField ||
        evidence.effectiveRows !== value.effectiveRows || evidence.distinctSubjects !== value.distinctSubjects || evidence.recordMean !== value.recordMean ||
        evidence.supplement && (evidence.supplement.candidateId !== value.supplement?.candidateId ||
          evidence.supplement.digest !== value.supplement.digest || evidence.supplement.subjectMean !== value.supplement.subjectMean ||
          evidence.supplement.difference !== value.supplement.difference))) throw Error("invalid_analysis_units_projection");
    return value;
  }, [sourceRef, group, evidence]);
  useEffect(() => {
    const controller = new AbortController();
    setReadError(undefined); setLoading(true);
    const pagination = { ...(offset ? { offset } : {}), ...(subjectOffset ? { subjectOffset } : {}), limit, ...(rowsSubject ? { rowsSubject } : {}) };
    const candidateId = evidence?.supplement?.candidateId;
    const request = candidateId
      ? researchRoomApi.kernel(projectId, "read_subject_means", { input: { candidateId, ...pagination } }, decodeAnalysisUnitsView, controller.signal)
      : researchRoomApi.kernel(projectId, "analysis_units", { input: { sourceRef, group,
        ...(subjectField ? { subjectField } : {}), ...pagination } }, decodeAnalysisUnitsView, controller.signal);
    void request.then(value => {
      if (!controller.signal.aborted) {
        if (value.offset !== offset || value.subjectOffset !== subjectOffset || value.limit !== limit) throw Error("invalid_analysis_units_projection");
        setView(verify(value));
        if (value.uses) setUses(value.uses);
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setReadError(error);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); };
  }, [projectId, sourceRef, group, evidence, verify, subjectField, offset, subjectOffset, rowsSubject, refresh]);
  useEffect(() => { if (confirmation) confirmationButton.current?.focus(); }, [confirmation]);
  const current = view && !readError ? view : undefined;
  const supplement = evidence && !evidence.supplement ? null : current?.supplement;
  const selectedSubject = current?.subjectOrigin === "author" ? current.subjectField : undefined;
  const scope = group.kind === "overall" ? say("总体", "Overall") : group.kind === "missing" ? say("缺失分组", "Missing group") : group.group;
  const applySubject = (subject: string) => { if (subject !== rowsSubject || offset !== 0) setLoading(true); setRowsSubject(subject); setOffset(0); };
  async function run() {
    if (!current || readOnly || evidence || loading || current.blockedReason || current.confirmationDigest !== confirmation || inFlight.current) return;
    inFlight.current = true; setRunning(true); setConfirmation(undefined); setRunError(undefined);
    try {
      const result = verify(await researchRoomApi.kernel(projectId, "run_subject_means", { input: {
        sourceRef, group, ...(selectedSubject ? { subjectField: selectedSubject } : {}), confirmationDigest: confirmation, confirmed: true,
      } }, decodeAnalysisUnitsView));
      if (!result.supplement || result.confirmationDigest !== confirmation) throw Error("invalid_analysis_units_projection");
      setView(result); applySubject(""); setSubjectOffset(0); onComputed?.();
    } catch (error) {
      setRunError(error); setRefresh(value => value + 1);
    } finally { inFlight.current = false; setRunning(false); }
  }
  return <div className="analysis-units-content" aria-busy={loading || running}>
    <h4>{say("所选范围", "Selected scope")} · {scope}</h4>
    {loading && <p role="status">{say("正在读取冻结运行和有效观测…", "Reading the frozen run and valid observations…")}</p>}
    {readError !== undefined && <><p role="alert" className="inline-error">{requestError(readError, en)}</p>
      <Button type="button" variant="quiet" onClick={() => { setRefresh(value => value + 1); }}>{say("重新读取", "Reload")}</Button></>}
    {current && <>
      <AnalysisUnitsSummary view={current} en={en} />
      {!evidence && current.subjectChoices.length > 0 && <label>{say("选择可核对的主体字段", "Choose a verifiable subject field")}
        <select value={subjectField} disabled={running} onChange={event => {
          setSubjectField(event.currentTarget.value); applySubject(""); setSubjectOffset(0); setConfirmation(undefined);
        }}>
          <option value="">{say("未指定", "Unspecified")}</option>
          {current.subjectChoices.map(field => <option key={field} value={field}>{field}</option>)}
        </select>
      </label>}
      <Blocked view={current} en={en} />
      {uses && <AnalysisUnitsUses uses={uses} en={en} />}
      {supplement && <section aria-label={say("主体等权补充结果", "Equal-subject supplemental result")}>
        <h5>{say("主体等权补充结果已保存", "Equal-subject supplemental result saved")}</h5>
        <dl className="analysis-units-facts">
          <div><dt>{say("主体等权均值", "Equal-subject mean")}</dt><dd>{numberText(supplement.subjectMean, en)}</dd></div>
          <div><dt>{say("主体等权分母", "Equal-subject denominator")}</dt><dd>{current.distinctSubjects}</dd></div>
          <div><dt>{say("按记录均值", "Record-weighted mean")}</dt><dd>{numberText(current.recordMean, en)}</dd></div>
          <div><dt>{say("按记录均值分母", "Record-weighted denominator")}</dt><dd>{current.effectiveRows}</dd></div>
          <div><dt>{say("差值（主体等权减去按记录）", "Difference (equal-subject minus record-weighted)")}</dt><dd>{numberText(supplement.difference, en)}</dd></div>
        </dl>
        <p>{say("两种结果采用相同的有效观测。补充计算先求每个主体内的均值，再让各主体的均值等权参与计算。", "Both results use the same valid observations. The supplemental calculation averages records within each subject, then gives every subject mean equal weight.")}</p>
        <details><summary>{say("补充结果身份", "Supplemental result identity")}</summary><p><code>{supplement.candidateId}</code> · <code>{supplement.digest}</code></p></details>
      </section>}
      {!supplement && !evidence && !readOnly && current.blockedReason === null && <>
        {confirmation === current.confirmationDigest ? <section className="analysis-units-confirm">
          <h5>{say("确认补充计算的口径", "Confirm supplemental calculation")}</h5>
          <p>{say(`从所选范围（${scope}）的 ${current.effectiveRows} 条有效记录计算，每个「${current.subjectField}」标识先求一个主体内均值，再对 ${current.distinctSubjects} 个主体等权平均。`,
            `Use the ${current.effectiveRows} valid records in ${scope}, average within each ${current.subjectField} ID, then average the ${current.distinctSubjects} subject means with equal weights.`)}</p>
          <p>{say("数值字段", "Value field")} · {current.method.variables.value} · {say("原运行", "Original run")} <code>{current.sourceRef.runId}</code></p>
          <p>{say("结果将独立保存为补充分析，保留原运行的正式结果和按记录权重。", "Save the result as a supplemental analysis alongside the original record-weighted result.")}</p>
          <Button type="button" ref={confirmationButton} disabled={loading || running} onClick={() => void run()}>{say("确认并运行主体等权补充计算", "Confirm and run equal-subject calculation")}</Button>
          <Button type="button" variant="quiet" onClick={() => { setConfirmation(undefined); }}>{say("取消", "Cancel")}</Button>
        </section> : <Button type="button" disabled={loading || running} onClick={() => { setRunError(undefined); setConfirmation(current.confirmationDigest); }}>
          {say("准备主体等权补充计算", "Prepare equal-subject calculation")}</Button>}
      </>}
      {running && <p role="status">{say("正在本地计算并保存…", "Calculating and saving locally…")}</p>}
      {runError !== undefined && !supplement && <p role="alert" className="inline-error">{requestError(runError, en)}</p>}
      <AnalysisUnitsDetails view={current} en={en} rowsSubject={rowsSubject} showSubjectMeans={Boolean(supplement)} setRowsSubject={applySubject}
        fetching={loading || running} onObservation={onObservation} onRowPage={setOffset} onSubjectPage={setSubjectOffset} />
    </>}
  </div>;
}

export function AnalysisUnits({ label, ...props }: AnalysisUnitsProps & { label?: string }) {
  const [open, setOpen] = useState(false);
  const key = JSON.stringify([props.projectId, props.sourceRef, props.group, props.evidence?.confirmationDigest, props.evidence?.supplement?.candidateId]);
  return <details className="analysis-units" onToggle={event => { if (event.currentTarget.open) setOpen(true); }} data-testid="analysis-units">
    <summary>{label ?? (props.en ? "Inspect analysis units" : "核对统计口径")}</summary>
    {open && <AnalysisUnitsReader key={key} {...props} />}
  </details>;
}

export function AnalysisUnitsForResult({ source, projectId, en, readOnly }: {
  source: ResultsSourceDto; projectId: string; en: boolean; readOnly: boolean;
}) {
  const [selected, setSelected] = useState("");
  if (source.status !== "completed" || source.method.id !== "descriptive-statistics" || source.method.version !== "2.0.0") return null;
  const groups = source.method.variables.group === null ? [] : source.statistics.groups ?? [];
  const group = groups.find(value => JSON.stringify(value.group) === selected)?.group;
  return <div className="analysis-units">
    {groups.length > 0 && <label>{en ? "Scope for analysis units" : "统计口径范围"}
      <select value={selected} onChange={event => { setSelected(event.currentTarget.value); }}>
        <option value="">{en ? "Overall" : "总体"}</option>
        {groups.map(value => <option key={JSON.stringify(value.group)} value={JSON.stringify(value.group)}>{value.group ?? (en ? "Missing group" : "缺失分组")}</option>)}
      </select>
    </label>}
    <AnalysisUnits projectId={projectId} en={en} readOnly={readOnly} sourceRef={source.ref}
      group={group === undefined ? { kind: "overall", group: null } : group === null ? { kind: "missing", group: null } : { kind: "group", group }} />
  </div>;
}
