import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type {
  AnalysisTableJoinAnalysisChoices,
  AnalysisTableJoinImpactFilter,
  AnalysisTableJoinImpactSelection,
  AnalysisTableJoinImpactSide,
  AnalysisTableJoinPreview,
  AnalysisTableJoinReferenceChoices,
  AnalysisTableJoinReferenceImpact,
  AnalysisTableJoinSave,
  AnalysisTableJoinSource,
  AnalysisTableJoinVersion,
} from "@sestina/application-ports";
import {
  decodeAnalysisTableJoinAnalysisChoices,
  decodeAnalysisTableJoinReferenceChoices,
  decodeAnalysisTableJoinReferenceImpact,
  decodeAnalysisTableJoinSave,
} from "../../api/analysis-table-join-dto.js";
import { researchRoomApi } from "../../api/client.js";
import type { KernelReviewDto } from "../../api/kernel-dto.js";
import type { ResultsSourceRefDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import { analysisTableJoinError, PageControls, tableJoinPageSize } from "./AnalysisTableJoinPreview.js";
import { prepareAnalysisTableJoinReview } from "./analysis-table-join-review.js";

const changeLabels = {
  gained: ["新匹配", "New match"],
  lost: ["失去匹配", "Lost match"],
  changed: ["仍匹配但补入值改变", "Matched with changed values"],
  unchanged: ["未变", "Unchanged"],
} as const;
const changes = ["gained", "lost", "changed", "unchanged"] as const;

function materialLink({ artifactId, revisionId }: AnalysisTableJoinSource) {
  return "/project/materials?" + new URLSearchParams({ artifact: artifactId, revision: revisionId }).toString();
}

function equalVersion(left: AnalysisTableJoinSource, right: AnalysisTableJoinSource) {
  return left.artifactId === right.artifactId && left.revisionId === right.revisionId;
}

type Row = AnalysisTableJoinReferenceImpact["rows"][number];

function ImpactRow({ row, impact, en, busy, onDetail }: {
  row: Row;
  impact: AnalysisTableJoinReferenceImpact;
  en: boolean;
  busy: boolean;
  onDetail: (selection: AnalysisTableJoinImpactSelection) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const label = row.key.value ? row.key.value + (row.key.truncated ? "…" : "") : say("空匹配键", "Empty key");
  const detail = impact.detail?.observationRecord === row.observationRecord ? impact.detail : null;
  const source = (side: AnalysisTableJoinImpactSide, revision: AnalysisTableJoinSource, sideLabel: string) => (
    <div>
      <dt>{sideLabel}</dt>
      <dd>{side.referenceRecord === null ? say("未匹配", "No match") : (
        <a href={materialLink(revision)} title={revision.revisionId}>
          {say("对照表记录", "Reference record")} {side.referenceRecord}
        </a>
      )}</dd>
    </div>
  );
  const cell = (side: "before" | "after", col: number) => {
    const sample = row[side].values?.[col];
    const value = detail?.column === col ? detail[side] : sample?.value;
    if (value == null) return <em>{say("未匹配", "No match")}</em>;
    if (value === "") return <em>{say("已匹配，空值", "Matched, empty value")}</em>;
    return <span className="table-join-cell-value">{value}{detail?.column !== col && sample?.truncated ? "…" : ""}</span>;
  };
  return (
    <details className="table-join-impact-row" data-observation-record={row.observationRecord}>
      <summary className="table-join-cell-value">
        {say("观测记录", "Observation record")} {row.observationRecord} · {label} · {changeLabels[row.change][en ? 1 : 0]}
      </summary>
      <dl className="table-join-impact-pair">
        {source(row.before, impact.oldReference, say("旧来源", "Old source"))}
        {source(row.after, impact.newReference, say("新来源", "New source"))}
      </dl>
      {impact.columns.map((column, index) => (
        <div className="table-join-impact-column" key={column}>
          <strong>{column}</strong>
          <dl className="table-join-impact-pair">
            <div><dt>{say("旧值", "Old value")}</dt><dd>{cell("before", index)}</dd></div>
            <div><dt>{say("新值", "New value")}</dt><dd>{cell("after", index)}</dd></div>
          </dl>
          {detail?.column !== index && (row.before.values?.[index]?.truncated === true || row.after.values?.[index]?.truncated === true) && (
            <Button type="button" variant="quiet" disabled={busy} onClick={() => { onDetail({ observationRecord: row.observationRecord, column: index }); }}>
              {say("查看完整的旧值和新值", "Read full old and new values")}
            </Button>
          )}
        </div>
      ))}
    </details>
  );
}

interface Props {
  projectId: string;
  resultRef: ResultsSourceRefDto;
  baseline: AnalysisTableJoinPreview;
  en: boolean;
  readOnly: boolean;
  onReview: (review: KernelReviewDto) => void;
  reuseButton?: RefObject<HTMLButtonElement | null>;
  onPrepare?: (table: AnalysisTableJoinVersion, signal: AbortSignal) => Promise<boolean>;
}

function OriginalMethodChoices({ projectId, resultRef, baseline, en, onPrepare, onClose }: Props & {
  onPrepare: NonNullable<Props["onPrepare"]>;
  onClose: (restoreFocus: boolean) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [choices, setChoices] = useState<AnalysisTableJoinAnalysisChoices>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const preparation = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const labelId = useId();
  const oldReference = baseline.reference;
  useEffect(() => {
    heading.current?.focus();
    return () => { preparation.current?.abort(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void researchRoomApi.kernel(projectId, "workflow_table_join_analysis_choices",
      { input: { resultRef } }, decodeAnalysisTableJoinAnalysisChoices, controller.signal,
    ).then(view => {
      if (controller.signal.aborted) return;
      if (view.versions.some(version => version.reference.artifactId !== oldReference.artifactId ||
        version.reference.revisionId === oldReference.revisionId)) throw Error("invalid_analysis_table_join_projection");
      setChoices(view);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => { controller.abort(); };
  }, [projectId, resultRef, oldReference.artifactId, oldReference.revisionId]);
  const versions = choices?.versions;
  const table = versions?.find(version => version.revisionId === selected);
  const prepare = async () => {
    if (!table || preparation.current) return;
    const controller = new AbortController();
    preparation.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const opened = await onPrepare({ artifactId: table.artifactId, revisionId: table.revisionId }, controller.signal);
      if (opened && !controller.signal.aborted) onClose(false);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure);
    } finally {
      preparation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <section className="analysis-table-join-record table-join-impact" aria-labelledby={labelId} data-testid="table-join-reuse-choices">
      <h3 id={labelId} ref={heading} tabIndex={-1}>{say("选择新版派生表", "Choose a revised derived table")}</h3>
      {!versions && error === undefined && <p role="status">{say("正在读取已采纳的派生表…", "Reading adopted derived tables…")}</p>}
      {versions?.length === 0 && !choices?.unavailable.length && <p>{say(
        "还没有对应的已采纳派生表。请先预览新版对照表的影响，生成派生表并在 Review 中采纳。",
        "Preview a newer reference version, generate its derived table and adopt it in Review.",
      )}</p>}
      {Boolean(choices?.unavailable.length) && <div role="status">
        <p>{say("以下派生表的来源无法核验。", "Sources could not be verified for these derived tables.")}</p>
        <ul>{choices?.unavailable.map(item => <li key={item.revisionId}>{item.name} · {item.revisionId} · {analysisTableJoinError({ code: item.reason }, en)}</li>)}</ul>
      </div>}
      {Boolean(versions?.length) && <label>
        {say("已采纳的对应派生表", "Corresponding adopted derived table")}
        <select value={selected} disabled={busy} onChange={event => { setSelected(event.target.value); setError(undefined); }}>
          <option value="">{say("选择一份派生表", "Choose a derived table")}</option>
          {versions?.map(version => (
            <option key={version.revisionId} value={version.revisionId}>
              {version.name} · {version.revisionId} · {version.reference.name} {say(`第 ${version.reference.version} 版`, `version ${version.reference.version}`)}
            </option>
          ))}
        </select>
      </label>}
      {error !== undefined && <p className="inline-error" role="alert">{analysisTableJoinError(error, en)}</p>}
      {busy && <p role="status">{say("正在核对原 Run 和所选派生表…", "Checking the original run and selected derived table…")}</p>}
      <div className="kernel-actions">
        {Boolean(versions?.length) && <Button type="button" data-testid="table-join-prepare-new-analysis" disabled={!table || busy} onClick={() => { void prepare(); }}>
          {say("准备新分析", "Prepare new analysis")}
        </Button>}
        <Button type="button" variant="quiet" data-testid="table-join-reuse-cancel" onClick={() => { preparation.current?.abort(); onClose(true); }}>
          {say("取消", "Cancel")}
        </Button>
      </div>
    </section>
  );
}

function ImpactForm({ projectId, resultRef, baseline, en, readOnly, onReview, onPrepare, onClose }: Props & { onClose: () => void }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [versions, setVersions] = useState<AnalysisTableJoinReferenceChoices["versions"]>();
  const [revisionId, setRevisionId] = useState("");
  const [impact, setImpact] = useState<AnalysisTableJoinReferenceImpact>();
  const [saved, setSaved] = useState<AnalysisTableJoinSave>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState<"read" | "write">();
  const active = useRef(false);
  const running = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const labelId = useId();
  const referenceArtifactId = baseline.reference.artifactId;
  const originalRevisionId = baseline.reference.revisionId;
  useEffect(() => {
    active.current = true;
    heading.current?.focus();
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    let current = true;
    void researchRoomApi.kernel(projectId, "workflow_table_join_reference_choices",
      { input: { resultRef } }, decodeAnalysisTableJoinReferenceChoices,
    ).then(view => {
      if (view.versions.some(version => version.artifactId !== referenceArtifactId || version.revisionId === originalRevisionId))
        throw Error("invalid_analysis_table_join_projection");
      if (current) setVersions(view.versions);
    }).catch((failure: unknown) => {
      if (current) setError(failure);
    });
    return () => { current = false; };
  }, [projectId, resultRef, referenceArtifactId, originalRevisionId]);
  const act = async (kind: "read" | "write", work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(kind);
    setError(undefined);
    try {
      await work();
    } catch (failure) {
      if (active.current) {
        setError(failure);
        if (kind === "read") setImpact(undefined);
      }
    } finally {
      running.current = false;
      if (active.current) setBusy(undefined);
    }
  };
  const inspect = (rowFilter: AnalysisTableJoinImpactFilter = "changed", offset = 0, detail?: AnalysisTableJoinImpactSelection) =>
    act("read", async () => {
      const view = await researchRoomApi.kernel(projectId, "workflow_table_join_reference_impact", {
        input: { resultRef, referenceRevisionId: revisionId, rowFilter, offset, limit: tableJoinPageSize, ...(detail ? { detail } : {}) },
      }, decodeAnalysisTableJoinReferenceImpact);
      if (!equalVersion(view.observation, baseline.observation) || !equalVersion(view.oldReference, baseline.reference) ||
          view.newReference.artifactId !== referenceArtifactId || view.newReference.revisionId !== revisionId ||
          view.rowFilter !== rowFilter || view.offset !== offset ||
          (detail ? view.detail?.observationRecord !== detail.observationRecord || view.detail.column !== detail.column : view.detail !== null))
        throw Error("invalid_analysis_table_join_projection");
      if (active.current) setImpact(view);
    });
  const generate = () => act("write", async () => {
    if (readOnly || !impact?.confirmationDigest) return;
    const result = await researchRoomApi.kernel(projectId, "workflow_table_join_reference_save", {
      confirmed: true, input: { resultRef, referenceRevisionId: impact.newReference.revisionId, confirmationDigest: impact.confirmationDigest },
    }, decodeAnalysisTableJoinSave);
    if (active.current) setSaved(result);
  });
  const review = () => act("write", async () => {
    if (readOnly || saved?.status !== "pending") return;
    const prepared = await prepareAnalysisTableJoinReview(projectId, saved.candidateId, en);
    if (active.current) onReview(prepared);
  });
  return (
    <section className="analysis-table-join-record table-join-impact" aria-labelledby={labelId} data-testid="table-join-reference-impact">
      <h3 id={labelId} ref={heading} tabIndex={-1}>{say("新版对照表的影响", "Impact of a newer reference table")}</h3>
      {!versions && error === undefined && <p role="status">{say("正在读取已采纳版本…", "Reading adopted versions…")}</p>}
      {versions?.length === 0 && <p>{say("这份对照表还没有较新、已采纳的版本。", "There is no newer adopted version of this reference table.")}</p>}
      {Boolean(versions?.length) && (
        <div className="kernel-actions">
          <label>{say("较新对照表版本", "Newer reference version")}
            <select value={revisionId} disabled={Boolean(busy)} onChange={event => {
              setRevisionId(event.target.value);
              setImpact(undefined);
              setSaved(undefined);
              setError(undefined);
            }}>
              <option value="">{say("选择一个版本", "Choose a version")}</option>
              {versions?.map(version => (
                <option key={version.revisionId} value={version.revisionId}>
                  {say("第 " + String(version.version) + " 版", "Version " + String(version.version))} · {version.name}{version.current ? say(" · 当前版", " · Current") : ""}
                </option>
              ))}
            </select>
          </label>
          <Button type="button" disabled={!revisionId || Boolean(busy)} onClick={() => { void inspect(); }}>
            {say("预览变化", "Preview changes")}
          </Button>
        </div>
      )}
      {busy && <p role="status">{busy === "read" ? say("正在比较所选版本…", "Comparing the selected versions…") : say("正在保存…", "Saving…")}</p>}
      {error !== undefined && <p className="inline-error" role="alert">{analysisTableJoinError(error, en)}</p>}
      {impact && (
        <>
          <dl className="table-join-impact-pair">
            <div><dt>{say("旧对照表", "Old reference table")}</dt><dd><a href={materialLink(impact.oldReference)}>{impact.oldReference.name} · {impact.oldReference.revisionId}</a></dd></div>
            <div><dt>{say("新对照表", "New reference table")}</dt><dd><a href={materialLink(impact.newReference)}>{impact.newReference.name} · {impact.newReference.revisionId}</a></dd></div>
          </dl>
          <dl className="workflow-counts" aria-label={say("全表变化汇总", "Impact across the whole table")} data-testid="table-join-impact-counts">
            {changes.map(kind => <div key={kind}><dt>{changeLabels[kind][en ? 1 : 0]}</dt><dd data-impact-count={kind}>{impact.counts[kind]}</dd></div>)}
            <div><dt>{say("观测总行数", "Total observation records")}</dt><dd data-impact-count="observationRows">{impact.counts.observationRows}</dd></div>
          </dl>
          <label>{say("显示记录", "Show records")}
            <select value={impact.rowFilter} disabled={Boolean(busy)} onChange={event => {
              const filter = event.target.value;
              if (filter === "changed" || filter === "unchanged" || filter === "all") void inspect(filter);
            }}>
              <option value="changed">{say("有变化", "Changed")}</option>
              <option value="unchanged">{say("未变", "Unchanged")}</option>
              <option value="all">{say("全部", "All")}</option>
            </select>
          </label>
          {impact.rows.length === 0 && <p>{say("此类别没有记录。", "There are no records in this view.")}</p>}
          <div data-testid="table-join-impact-rows">
            {impact.rows.map(row => <ImpactRow key={row.observationRecord} row={row} impact={impact} en={en}
              busy={Boolean(busy)} onDetail={selection => { void inspect(impact.rowFilter, impact.offset, selection); }} />)}
          </div>
          <PageControls en={en} offset={impact.offset} total={impact.rowTotal} shown={impact.rows.length}
            busy={Boolean(busy)} onChange={offset => { void inspect(impact.rowFilter, offset); }} />
          {!impact.confirmationDigest && <p role="alert">{say("新版生成的派生表超出 CSV 材料上限。", "The new derived table exceeds the CSV material limits.")}</p>}
          {saved && <p role="status">{saved.status === "pending"
            ? onPrepare
              ? say("派生表候选已生成。采纳后可回到原结果，选择这份表继续分析。", "The derived table candidate is ready. After adoption, return to the original result to analyze this table.")
              : say("派生表候选已生成。采纳后可在研究任务中选用。", "The derived table candidate is ready. After adoption, select it in Research tasks.")
            : onPrepare
              ? say("这份派生表已采纳。可选择它并沿用原方法准备新分析。", "The derived table is adopted. Select it to prepare a new analysis using the original method.")
              : say("这份派生表已采纳，可在研究任务中选用。", "This derived table is adopted and available in Research tasks.")}</p>}
        </>
      )}
      <div className="kernel-actions">
        {impact?.confirmationDigest && !saved && !readOnly && (
          <Button type="button" variant="primary" disabled={Boolean(busy)} onClick={() => { void generate(); }}>
            {say("按此版本生成", "Generate with this version")}
          </Button>
        )}
        {saved?.status === "pending" && !readOnly && (
          <Button type="button" disabled={Boolean(busy)} onClick={() => { void review(); }}>
            {say("准备采纳审议", "Prepare adoption review")}
          </Button>
        )}
        <Button type="button" variant="quiet" disabled={busy === "write"} onClick={onClose}>
          {saved ? say("关闭", "Close") : say("取消预览", "Cancel preview")}
        </Button>
      </div>
    </section>
  );
}

export function AnalysisTableJoinImpact(props: Props) {
  const [open, setOpen] = useState(false);
  const [reuseOpen, setReuseOpen] = useState(false);
  const launch = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const restoreReuseFocus = useRef(false);
  useEffect(() => {
    if (!open && restoreFocus.current) {
      launch.current?.focus();
      restoreFocus.current = false;
    }
  }, [open]);
  useEffect(() => {
    if (!reuseOpen && restoreReuseFocus.current) {
      props.reuseButton?.current?.focus();
      restoreReuseFocus.current = false;
    }
  }, [props.reuseButton, reuseOpen]);
  return <>
    {open ? <ImpactForm {...props} onClose={() => { restoreFocus.current = true; setOpen(false); }} /> : (
      <Button type="button" ref={launch} onClick={() => { setOpen(true); }}>
        {props.en ? "Preview impact of a newer reference table" : "预览新版对照表的影响"}
      </Button>
    )}
    {!props.readOnly && props.onPrepare && (reuseOpen ? (
      <OriginalMethodChoices {...props} onPrepare={props.onPrepare} onClose={restore => {
        restoreReuseFocus.current = restore;
        setReuseOpen(false);
      }} />
    ) : (
      <Button type="button" data-testid="table-join-reuse-analysis" ref={props.reuseButton} onClick={() => { setReuseOpen(true); }}>
        {props.en ? "Analyze this new table using the original method" : "用原方法分析这份新表"}
      </Button>
    ))}
  </>;
}
