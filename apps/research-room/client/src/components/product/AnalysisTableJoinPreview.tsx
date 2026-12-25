import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  AnalysisTableJoinPage,
  AnalysisTableJoinPreview as JoinPreview,
  AnalysisTableJoinRecordSelection,
} from "@sestina/application-ports";
import { researchRoomApi } from "../../api/client.js";
import { ResearchRoomApiError } from "../../api/api-error.js";
import { decodeAnalysisTableJoinPreview } from "../../api/analysis-table-join-dto.js";
import { Button } from "../primitives/Button.js";
import "../../styles/workflows.css";

export const tableJoinPageSize = 10;
type JoinTable = AnalysisTableJoinRecordSelection["table"];
export type TableJoinPage = Omit<AnalysisTableJoinPage, "limit">;

export function analysisTableJoinError(failure: unknown, en: boolean) {
  const code = failure && typeof failure === "object" && "code" in failure
    ? String(failure.code)
    : failure instanceof Error ? failure.message : "operation_failed";
  if (code === "source_parse_incomplete")
    return en ? "The selected CSV could not be read in full. Check the material or choose another revision." : "无法完整读取所选 CSV。请检查材料或另选版本。";
  const unreadable = ["source_missing", "material_unavailable", "source_revoked", "material_blob_missing", "material_blob_changed"];
  if (unreadable.includes(code) || (failure instanceof ResearchRoomApiError && failure.reasons.some(reason => unreadable.includes(reason))))
    return en ? "A linked material revision is unavailable. Check access to the exact revision in Materials." : "关联的材料版本已不可用。请在材料中核对该版本的访问状态。";
  if (code === "source_changed")
    return en ? "The selected sources or preview changed. Check the revisions and preview again." : "所选来源或预览已变化。请核对版本并重新预览。";
  if (code === "table_join_duplicate_reference_key")
    return en ? "The selected reference table has duplicate matching keys." : "所选对照表有重复的匹配键。";
  if (code === "reference_column_missing")
    return en ? "The selected reference table is missing a column copied in the original join." : "所选对照表缺少原先补入的一列。";
  if (code === "reference_key_missing")
    return en ? "The selected reference table is missing the original matching-key column." : "所选对照表缺少原先的匹配键列。";
  if (code === "table_join_reference_not_newer")
    return en ? "Choose a newer adopted version of the same reference material." : "请选择同一对照材料的一个较新、已采纳版本。";
  if (code === "relation_mismatch")
    return en ? "Choose an adopted derived table with the original observation revision and join rule, and a newer version of the same reference table." : "请选择已采纳的派生表，沿用原观测表版本和补列规则，并使用同一对照表的较新版本。";
  if (code === "result_unproven" || code === "output_incomplete")
    return en ? "The saved statistics output is incomplete or could not be verified." : "已保存的统计输出不完整或无法核验。";
  if (code === "table_join_csv_required")
    return en ? "The selected material version could not be read as CSV." : "所选材料版本无法按 CSV 读取。";
  if (code === "corrupt_state")
    return en ? "The saved source could not be verified. Check the material version and its files." : "无法校验已保存的来源。请检查材料版本及文件。";
  return `${en ? "The table operation could not be completed." : "数据表操作未完成。"} (${code})`;
}

function sourceLabel(table: JoinTable, en: boolean) {
  return table === "observation" ? en ? "Observation table" : "观测表" : en ? "Reference table" : "对照表";
}

function SourceRevision({
  name, artifactId, revisionId, newerRevisionId, label, en,
}: JoinPreview["observation"] & { label: string; en: boolean }) {
  const query = new URLSearchParams({ artifact: artifactId, revision: revisionId });
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <a href={`/project/materials?${query}`}>{name} · {revisionId}</a>
        {newerRevisionId && <small>{en ? "A newer revision is available. This table uses the revision shown here." : "已有较新版本。此表使用这里列出的版本。"}</small>}
      </dd>
    </div>
  );
}

export function PageControls({
  en, offset, total, shown, busy, onChange,
}: {
  en: boolean;
  offset: number;
  total: number;
  shown: number;
  busy: boolean;
  onChange: (offset: number) => void;
}) {
  if (total <= tableJoinPageSize) return null;
  return (
    <div className="kernel-actions">
      <Button variant="quiet" disabled={busy || offset === 0} onClick={() => { onChange(Math.max(0, offset - tableJoinPageSize)); }}>
        {en ? "Previous page" : "上一页"}
      </Button>
      <span role="status">
        {en ? `Records ${offset + 1}–${offset + shown} of ${total}` : `显示第 ${offset + 1}–${offset + shown} 条，共 ${total} 条`}
      </span>
      <Button variant="quiet" disabled={busy || offset + shown >= total || shown === 0} onClick={() => { onChange(offset + shown); }}>
        {en ? "Next page" : "下一页"}
      </Button>
    </div>
  );
}

export function AnalysisTableJoinPreview({
  preview, en, busy, onPage,
}: {
  preview: JoinPreview;
  en: boolean;
  busy: boolean;
  onPage: (page: TableJoinPage) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const recordReader = useRef<HTMLElement>(null);
  const shownSource = preview.sourceRecord;
  useEffect(() => {
    if (shownSource) recordReader.current?.focus();
  }, [shownSource]);
  const page = (change: TableJoinPage) => {
    onPage({ offset: preview.offset, conflictOffset: preview.conflictOffset, unusedOffset: preview.unusedOffset, ...change });
  };
  const recordButton = (table: JoinTable, record: number) => (
    <Button
      variant="quiet"
      disabled={busy}
      aria-label={table === "observation" ? say(`查看观测表记录 ${record}`, `Inspect observation record ${record}`) : say(`查看对照表记录 ${record}`, `Inspect reference record ${record}`)}
      onClick={() => { page({ sourceRecord: { table, record } }); }}
    >
      {record}
    </Button>
  );
  const value = (text: string) => text === ""
    ? <span>{say("（空）", "(empty)")}</span>
    : <code className="table-join-cell-value">{text}</code>;
  const statusLabel: Record<JoinPreview["rows"][number]["status"], string> = {
    matched: say("已匹配", "Matched"),
    matched_empty_value: say("已匹配，补入值为空", "Matched, copied values empty"),
    unmatched: say("非空键未匹配", "No match for nonempty key"),
    empty_key: say("观测键为空", "Empty observation key"),
    duplicate_reference_key: say("对照键重复", "Duplicate reference key"),
  };
  const countLabels = [
    ["observationRows", say("观测表总行数", "Observation rows")],
    ["referenceRows", say("对照表总行数", "Reference rows")],
    ["matchedRows", say("匹配的观测行数", "Matched observation rows")],
    ["unmatchedRows", say("非空键未匹配数", "Unmatched nonempty keys")],
    ["emptyKeyRows", say("观测键为空的行数", "Empty observation keys")],
    ["unusedReferenceRows", say("未使用的对照行数", "Unused reference rows")],
  ] as const;
  const references = (kind: "conflicts" | "unused") => {
    const conflicts = kind === "conflicts";
    const rows = conflicts ? preview.conflicts : preview.unusedReferences;
    const offset = conflicts ? preview.conflictOffset : preview.unusedOffset;
    const total = conflicts ? preview.conflictTotal : preview.counts.unusedReferenceRows;
    const label = conflicts ? say("重复对照键的来源记录", "Source records with duplicate reference keys") : say("未使用的对照记录", "Unused reference records");
    if (!total) return null;
    return (
      <details open={conflicts}>
        <summary>{label} ({total})</summary>
        <div className="workflow-table-scroll analysis-table-join-table" role="region" tabIndex={0} aria-label={label}>
          <table data-testid={`analysis-table-join-${kind}`}>
            <thead>
              <tr><th scope="col">{say("对照表记录", "Reference record")}</th><th scope="col">{say("匹配键原值", "Original key")}</th></tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.referenceRecord} data-join-reference-record={row.referenceRecord}>
                  <th scope="row">{recordButton("reference", row.referenceRecord)}</th>
                  <td>{value(row.key)} {row.truncated && say("（仅显示开头）", "(display shortened)")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PageControls en={en} offset={offset} total={total} shown={rows.length} busy={busy} onChange={(next) => { page(conflicts ? { conflictOffset: next } : { unusedOffset: next }); }} />
      </details>
    );
  };
  return (
    <section aria-label={say("按键补列预览与来源", "Table join preview and sources")}>
      <dl className="analysis-table-join-versions">
        {preview.output && <SourceRevision {...preview.output} label={say("派生表版本", "Derived table revision")} en={en} />}
        <SourceRevision {...preview.observation} label={sourceLabel("observation", en)} en={en} />
        <SourceRevision {...preview.reference} label={sourceLabel("reference", en)} en={en} />
      </dl>
      <p>{say("匹配键使用文本原值。观测行保留原序，空键不匹配。", "Matching uses the original text. Observations retain their order, and empty keys never match.")}</p>
      <p>{say("观测表键", "Observation key")} <strong>{preview.rule.observationKey}</strong> · {say("对照表键", "Reference key")} <strong>{preview.rule.referenceKey}</strong></p>
      <ul>
        {preview.rule.columns.map(({ referenceColumn, outputColumn }) => (
          <li key={outputColumn}>{referenceColumn} → {outputColumn}</li>
        ))}
      </ul>
      <p>{say("汇总使用两份表的完整记录。记录号从首条数据记录 1 开始，含换行的字段仍属于同一条记录。", "Counts cover both complete tables. Record numbers start at data record 1. Embedded newlines stay within the same record.")}</p>
      <dl className="workflow-counts" data-testid="analysis-table-join-counts">
        {countLabels.map(([key, label]) => <div key={key}><dt>{label}</dt><dd data-join-count={key}>{preview.counts[key]}</dd></div>)}
      </dl>
      {preview.status === "conflict" && <p className="inline-error" role="alert">{say("对照表有重复的非空键。请检查下面的原始记录，修正后采纳对照表的新版本并重新预览。", "Some nonempty reference keys occur more than once. Inspect the source records below, then adopt and select a corrected reference revision.")}</p>}
      {preview.status === "output_limit_exceeded" && <p className="inline-error" role="alert">{say("派生表超出受管材料的容量上限。可减少补入列后重新预览。", "The derived table exceeds managed material limits. Preview again with fewer copied columns.")}</p>}
      {references("conflicts")}
      {preview.rows.length > 0 && <>
        <div className="workflow-table-scroll analysis-table-join-table" role="region" tabIndex={0} aria-label={say("观测记录与匹配结果", "Observation records and matches")}>
          <table data-testid="analysis-table-join-rows">
            <caption>{say("观测记录与匹配结果", "Observation records and matches")}</caption>
            <thead>
              <tr>
                <th scope="col">{say("观测表记录", "Observation record")}</th>
                <th scope="col">{say("对照表记录", "Reference record")}</th>
                <th scope="col">{say("匹配情况", "Match")}</th>
                <th scope="col">{say("匹配键原值", "Original key")}</th>
                {preview.rule.columns.map((column) => <th scope="col" key={column.outputColumn}>{column.outputColumn}</th>)}
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((row) => (
                <tr key={row.observationRecord} data-join-observation-record={row.observationRecord} data-join-status={row.status}>
                  <th scope="row">{recordButton("observation", row.observationRecord)}</th>
                  <td>{row.referenceRecord === null ? "—" : recordButton("reference", row.referenceRecord)}</td>
                  <td>{statusLabel[row.status]} {row.truncated && say("（部分值仅显示开头）", "(some values shortened)")}</td>
                  <td>{value(row.key)}</td>
                  {preview.rule.columns.map((column, index) => {
                    const copied = row.attachedValues?.[index];
                    return <td key={column.outputColumn}>{copied === undefined ? "—" : value(copied)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PageControls en={en} offset={preview.offset} total={preview.rowTotal} shown={preview.rows.length} busy={busy} onChange={(offset) => { page({ offset }); }} />
      </>}
      {references("unused")}
      {shownSource && (
        <section ref={recordReader} tabIndex={-1} className="analysis-table-join-record" data-testid="analysis-table-join-source-record" aria-label={say("确切来源记录", "Exact source record")}>
          <h4>{sourceLabel(shownSource.table, en)} · {say(`第 ${shownSource.record} 条数据记录`, `Data record ${shownSource.record}`)}</h4>
          <p>{preview[shownSource.table].name} · {preview[shownSource.table].revisionId}</p>
          <dl>
            {shownSource.cells.map((cell) => (
              <div key={cell.column}>
                <dt>{cell.column}</dt>
                <dd>{value(cell.value)} {cell.truncated && say("（仅显示开头）", "(display shortened)")}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </section>
  );
}

export function AnalysisTableJoinSource({
  projectId, artifactId, revisionId, en, inResults = false, renderAfter,
}: {
  projectId: string;
  artifactId: string;
  revisionId: string;
  en: boolean;
  inResults?: boolean;
  renderAfter?: (preview: JoinPreview) => ReactNode;
}) {
  const [preview, setPreview] = useState<JoinPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const read = async (page: TableJoinPage = {}) => {
    setBusy(true);
    setError("");
    try {
      const view = await researchRoomApi.kernel(
        projectId, "workflow_table_join_read",
        { input: { artifactId, revisionId, limit: tableJoinPageSize, ...page } },
        decodeAnalysisTableJoinPreview,
      );
      if (view.output?.artifactId !== artifactId || view.output.revisionId !== revisionId)
        throw Error("invalid_analysis_table_join_projection");
      if (active.current) setPreview(view);
    } catch (failure) {
      if (active.current) {
        setPreview(undefined);
        setError(analysisTableJoinError(failure, en));
      }
    } finally {
      if (active.current) setBusy(false);
    }
  };
  return (
    <section className="analysis-table-join-panel" data-testid={inResults ? "results-table-join" : undefined}>
      {!preview && <Button variant="quiet" disabled={busy} data-testid={inResults ? "results-open-table-join" : "materials-open-table-join"} onClick={() => void read()}>
        {inResults
          ? en ? "Open the derived table used in this run" : "打开本次运行使用的派生表"
          : en ? "Inspect table join sources" : "查看按键补列来源"}
      </Button>}
      {busy && <p role="status">{en ? "Reading the exact saved revisions…" : "正在读取保存时绑定的版本…"}</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      {preview && <AnalysisTableJoinPreview preview={preview} en={en} busy={busy} onPage={(page) => void read(page)} />}
      {preview && renderAfter?.(preview)}
    </section>
  );
}
