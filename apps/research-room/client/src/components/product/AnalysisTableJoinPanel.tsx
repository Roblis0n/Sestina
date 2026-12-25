import { useEffect, useRef, useState } from "react";
import type {
  AnalysisTableJoinPreview as JoinPreview,
  AnalysisTableJoinSave,
  AnalysisTableJoinVersion,
} from "@sestina/application-ports";
import {
  decodeAnalysisTableJoinPreview,
  decodeAnalysisTableJoinSave,
} from "../../api/analysis-table-join-dto.js";
import { researchRoomApi } from "../../api/client.js";
import type { KernelReviewDto } from "../../api/kernel-dto.js";
import { prepareAnalysisTableJoinReview } from "./analysis-table-join-review.js";
import type { MaterialListDto } from "../../api/material-dto.js";
import { decodeAnalysisPreparationPreview } from "../../api/workflow-dto.js";
import { Button } from "../primitives/Button.js";
import {
  AnalysisTableJoinPreview,
  analysisTableJoinError,
  tableJoinPageSize,
  type TableJoinPage,
} from "./AnalysisTableJoinPreview.js";

type ColumnMapping = JoinPreview["rule"]["columns"][number];
interface MappingDraft extends ColumnMapping {
  id: number;
}
interface Inspection {
  revisionId: string;
  columns: string[];
  error: string | null;
}

function useCsvColumns(projectId: string, artifactId: string | undefined, revisionId: string | undefined) {
  const [inspection, setInspection] = useState<Inspection>();
  useEffect(() => {
    if (!artifactId || !revisionId) return;
    const controller = new AbortController();
    const signal = controller.signal;
    void researchRoomApi.kernel(
      projectId, "workflow_analysis_preview",
      { input: { artifactId, revisionId, format: "csv" } },
      decodeAnalysisPreparationPreview, signal,
    ).then(({ preview }) => {
      if (signal.aborted) return;
      if (preview.status === "ready" && preview.readStatus === "complete") {
        setInspection({ revisionId, columns: preview.columns.map((column) => column.name), error: null });
      } else {
        setInspection({ revisionId, columns: [], error: preview.reason ?? preview.status });
      }
    }).catch((failure: unknown) => {
      if (!signal.aborted) {
        const error = failure && typeof failure === "object" && "code" in failure ? String(failure.code)
          : failure instanceof Error ? failure.message : "operation_failed";
        setInspection({ revisionId, columns: [], error });
      }
    });
    return () => { controller.abort(); };
  }, [projectId, artifactId, revisionId]);
  return inspection?.revisionId === revisionId ? inspection : undefined;
}

export function AnalysisTableJoinPanel({
  projectId, materials, en, onReview,
}: {
  projectId: string;
  materials: MaterialListDto;
  en: boolean;
  onReview: (review: KernelReviewDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const choices = materials.artifacts
    .filter((artifact) => !artifact.tombstone)
    .flatMap((artifact) => artifact.revisions.flatMap((revision, index) => {
      const material = revision.managedMaterial;
      if (!material?.parser.startsWith("csv-parse/") || !["parsed", "partial"].includes(material.availability)) return [];
      return [{
        artifactId: artifact.id,
        revisionId: revision.id,
        title: artifact.title,
        version: index + 1,
        current: revision.id === artifact.activeRevisionId,
      }];
    }));
  const [observationRevision, setObservationRevision] = useState("");
  const [referenceRevision, setReferenceRevision] = useState("");
  const observation = choices.find((choice) => choice.revisionId === observationRevision);
  const reference = choices.find((choice) => choice.revisionId === referenceRevision);
  const observationInspection = useCsvColumns(projectId, observation?.artifactId, observation?.revisionId);
  const referenceInspection = useCsvColumns(projectId, reference?.artifactId, reference?.revisionId);
  const [observationKey, setObservationKey] = useState("");
  const [referenceKey, setReferenceKey] = useState("");
  const [columns, setColumns] = useState<MappingDraft[]>([{ id: 0, referenceColumn: "", outputColumn: "" }]);
  const nextMapping = useRef(1);
  const [preview, setPreview] = useState<JoinPreview>();
  const [saved, setSaved] = useState<AnalysisTableJoinSave>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const observationHeaders = observationInspection?.columns ?? [];
  const referenceHeaders = referenceInspection?.columns ?? [];
  const outputNames = columns.map((column) => column.outputColumn);
  const conflicts = (name: string) => observationHeaders.includes(name) || outputNames.indexOf(name) !== outputNames.lastIndexOf(name);
  const hasCollision = outputNames.some((name) => name && conflicts(name));
  const tooManyColumns = observationHeaders.length + columns.length > 128;
  const valid = observation && reference && observation.revisionId !== reference.revisionId &&
    observationHeaders.includes(observationKey) && referenceHeaders.includes(referenceKey) &&
    !hasCollision && !tooManyColumns && columns.every((column) => referenceHeaders.includes(column.referenceColumn) && column.outputColumn.trim());
  const asRef = ({ artifactId, revisionId }: AnalysisTableJoinVersion) => ({ artifactId, revisionId });
  const request = () => {
    if (!observation || !reference || !valid) throw Error("invalid_record");
    return {
      observation: asRef(observation), reference: asRef(reference),
      rule: {
        observationKey, referenceKey,
        columns: columns.map(({ referenceColumn, outputColumn }) => ({ referenceColumn, outputColumn })),
      },
    };
  };
  const edit = () => {
    setPreview(undefined);
    setSaved(undefined);
    setError("");
  };
  const act = async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try { await work(); }
    catch (failure) { if (active.current) setError(analysisTableJoinError(failure, en)); }
    finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  };
  const inspect = (page: TableJoinPage = {}) => act(async () => {
    const input = request();
    try {
      const result = await researchRoomApi.kernel(
        projectId, "workflow_table_join_preview",
        { input: { ...input, limit: tableJoinPageSize, ...page } },
        decodeAnalysisTableJoinPreview,
      );
      if (result.output || result.observation.artifactId !== input.observation.artifactId ||
        result.observation.revisionId !== input.observation.revisionId || result.reference.artifactId !== input.reference.artifactId ||
        result.reference.revisionId !== input.reference.revisionId) throw Error("invalid_analysis_table_join_projection");
      if (active.current) setPreview(result);
    } catch (failure) {
      if (active.current) setPreview(undefined);
      throw failure;
    }
  });
  const save = () => act(async () => {
    const confirmationDigest = preview?.status === "ready" ? preview.confirmationDigest : null;
    if (!confirmationDigest) throw Error("table_join_preview_required");
    const result = await researchRoomApi.kernel(
      projectId, "workflow_table_join_save",
      { confirmed: true, input: { ...request(), confirmationDigest } },
      decodeAnalysisTableJoinSave,
    );
    if (active.current) setSaved(result);
  });
  const prepareReview = () => act(async () => {
    if (saved?.status !== "pending") throw Error("missing_candidate");
    const prepared = await prepareAnalysisTableJoinReview(projectId, saved.candidateId, en);
    if (active.current) onReview(prepared);
  });
  const options = (headers: string[]) => <>
    <option value="">{say("选择字段", "Choose a column")}</option>
    {headers.map((name) => <option key={name} value={name}>{name}</option>)}
  </>;
  const sources = (omit: string) => <>
    <option value="">{say("选择已采纳的 CSV 版本", "Choose an adopted CSV revision")}</option>
    {choices.filter((choice) => choice.revisionId !== omit).map((choice) => (
      <option value={choice.revisionId} key={choice.revisionId}>
        {choice.title} · v{choice.version}{choice.current ? say("（当前）", " (current)") : ""} · {choice.revisionId}
      </option>
    ))}
  </>;
  const sourceState = (selection: string, inspection: Inspection | undefined) => selection && (
    inspection?.error ? <p className="inline-error" role="alert">
      {say("无法完整读取所选 CSV。请检查材料或另选版本。", "Could not read the selected CSV in full. Check the material or choose another revision.")} ({inspection.error})
    </p> : !inspection && <p role="status">{say("正在检查完整 CSV…", "Checking the complete CSV…")}</p>
  );
  const view = valid ? preview : undefined;
  return (
    <details className="analysis-table-join-panel" data-testid="analysis-table-join">
      <summary>{say("按键补列", "Add columns by matching keys")}</summary>
      <p>{say("选择两份已采纳的 CSV。每个非空对照键最多对应一行，观测表保留全部记录。", "Choose two adopted CSV revisions. Each nonempty reference key must identify one row. All observations are retained.")}</p>
      {choices.length < 2 && <p role="status">{say("请先在材料中采纳两份 CSV 版本。", "Adopt two CSV revisions in Materials to get started.")}</p>}
      <fieldset disabled={busy}>
        <legend>{say("来源与匹配字段", "Sources and key columns")}</legend>
        <div className="kernel-form-grid">
          <div>
            <label>{say("观测表版本", "Observation table revision")}
              <select data-testid="analysis-table-join-observation" value={observationRevision} onChange={(event) => {
                edit();
                setObservationRevision(event.target.value);
                setObservationKey("");
              }}>{sources(referenceRevision)}</select>
            </label>
            {sourceState(observationRevision, observationInspection)}
            <label>{say("观测表匹配列", "Observation key column")}
              <select data-testid="analysis-table-join-observation-key" disabled={!observationHeaders.length} value={observationKey} onChange={(event) => {
                edit();
                setObservationKey(event.target.value);
              }}>{options(observationHeaders)}</select>
            </label>
          </div>
          <div>
            <label>{say("对照表版本", "Reference table revision")}
              <select data-testid="analysis-table-join-reference" value={referenceRevision} onChange={(event) => {
                edit();
                setReferenceRevision(event.target.value);
                setReferenceKey("");
                setColumns([{ id: nextMapping.current++, referenceColumn: "", outputColumn: "" }]);
              }}>{sources(observationRevision)}</select>
            </label>
            {sourceState(referenceRevision, referenceInspection)}
            <label>{say("对照表匹配列", "Reference key column")}
              <select data-testid="analysis-table-join-reference-key" disabled={!referenceHeaders.length} value={referenceKey} onChange={(event) => {
                edit();
                setReferenceKey(event.target.value);
              }}>{options(referenceHeaders)}</select>
            </label>
          </div>
        </div>
      </fieldset>
      <fieldset disabled={busy || !referenceHeaders.length}>
        <legend>{say("从对照表补入字段", "Columns to copy from the reference table")}</legend>
        {columns.map((column, index) => (
          <div key={column.id} className="kernel-form-grid">
            <label>{say("补入列", "Reference column")}
              <select data-testid={`analysis-table-join-reference-column-${index}`} value={column.referenceColumn} onChange={(event) => {
                edit();
                const name = event.target.value;
                setColumns((items) => items.map((item) => item.id === column.id
                  ? { ...item, referenceColumn: name, outputColumn: !item.outputColumn || item.outputColumn === item.referenceColumn ? name : item.outputColumn }
                  : item));
              }}>{options(referenceHeaders)}</select>
            </label>
            <label>{say("输出列名", "Output column name")}
              <input data-testid={`analysis-table-join-output-column-${index}`} maxLength={128} aria-invalid={Boolean(column.outputColumn && conflicts(column.outputColumn))} value={column.outputColumn} onChange={(event) => {
                edit();
                const name = event.target.value;
                setColumns((items) => items.map((item) => item.id === column.id ? { ...item, outputColumn: name } : item));
              }} />
            </label>
            {columns.length > 1 && <Button variant="quiet" onClick={() => {
              edit();
              setColumns((items) => items.filter((item) => item.id !== column.id));
            }}>{say(`移除第 ${index + 1} 个补入列`, `Remove copied column ${index + 1}`)}</Button>}
          </div>
        ))}
        <div className="kernel-actions">
          <Button variant="quiet" disabled={observationHeaders.length + columns.length >= 128} onClick={() => {
            edit();
            setColumns((items) => [...items, { id: nextMapping.current++, referenceColumn: "", outputColumn: "" }]);
          }}>{say("再加一列", "Add another column")}</Button>
        </div>
      </fieldset>
      {hasCollision && <p className="inline-error" role="alert">{say("输出列名与观测表字段或其他输出列重名，请改名。", "An output column name is already used in the observation table or by another output column. Choose a distinct name.")}</p>}
      {tooManyColumns && <p className="inline-error" role="alert">{say("派生表最多可有 128 列，请减少补入列。", "The derived table can contain up to 128 columns. Remove copied columns to continue.")}</p>}
      <div className="kernel-actions">
        <Button data-testid="analysis-table-join-preview" disabled={busy || !valid} onClick={() => void inspect()}>
          {say("预览按键补列", "Preview table join")}
        </Button>
      </div>
      {busy && <p role="status">{say("正在处理所选版本…", "Working with the selected revisions…")}</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      {view && <AnalysisTableJoinPreview preview={view} en={en} busy={busy} onPage={(next) => void inspect(next)} />}
      {view?.status === "ready" && view.confirmationDigest && !saved && (
        <div className="kernel-actions">
          <Button data-testid="analysis-table-join-save" disabled={busy} onClick={() => void save()}>
            {say("确认并生成材料候选", "Confirm and create material candidate")}
          </Button>
        </div>
      )}
      {saved?.status === "adopted" && (
        <p role="status">{say("这份派生表已经采纳，可直接选作分析输入。", "This derived table is already adopted and can be selected as an analysis input.")}</p>
      )}
      {saved?.status === "pending" && (
        <div className="kernel-actions">
          <span role="status">{say("已生成派生表候选。采纳后可直接选作分析输入。", "The derived table candidate is ready. Adopt it to use it directly as an analysis input.")}</span>
          <Button data-testid="analysis-table-join-review" disabled={busy} onClick={() => void prepareReview()}>
            {say("准备采纳审议", "Prepare adoption review")}
          </Button>
        </div>
      )}
    </details>
  );
}
