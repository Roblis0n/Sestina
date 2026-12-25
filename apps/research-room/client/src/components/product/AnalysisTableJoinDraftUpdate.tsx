import { useEffect, useRef, useState } from "react";
import {
  decodeAnalysisTableJoinDraftChoices,
  decodeAnalysisTableJoinDraftPreview,
  type AnalysisTableJoinComparisonDto,
  type AnalysisTableJoinComparisonRowDto,
  type AnalysisTableJoinDraftChoiceDto,
  type AnalysisTableJoinDraftPreviewDto,
} from "../../api/analysis-table-join-dto.js";
import { researchRoomApi } from "../../api/client.js";
import { decodeResults, type ResultsViewDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import { analysisTableJoinError } from "./AnalysisTableJoinPreview.js";

function Table({ rows, side, en }: { rows: AnalysisTableJoinComparisonRowDto[]; side: "before" | "after"; en: boolean }) {
  const meanText = (value: number | null) => value === null
    ? (en ? "Not estimable (no valid values)" : "无法计算（没有有效数值）")
    : value.toFixed(2).replace(/\.00$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
  return <div className="workflow-table-scroll" role="region" tabIndex={0} aria-label={side === "before" ? (en ? "Old table" : "旧表") : (en ? "New table" : "新表")}>
    <table data-testid={side === "before" ? "table-join-draft-before" : "table-join-draft-after"}>
      <caption>{side === "before" ? (en ? "Old table" : "旧表") : (en ? "New table" : "新表")}</caption>
      <thead><tr><th scope="col">{en ? "Group" : "组别"}</th><th scope="col">{en ? "Valid observations" : "有效观测数"}</th><th scope="col">{en ? "Mean" : "均值"}</th></tr></thead>
      <tbody>{rows.filter(row => row[side].reason !== "group_absent").map(row => <tr key={JSON.stringify([row.kind, row.group])} data-result-group={row.group ?? row.kind}>
        <th scope="row">{row.kind === "overall" ? (en ? "Overall" : "总体") : row.kind === "missing" ? (en ? "Missing group" : "缺失分组") : row.group}</th>
        <td>{row[side].effectiveRows}</td>
        <td>{meanText(row[side].mean)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function errorText(error: unknown, en: boolean) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : error instanceof Error ? error.message : "operation_failed";
  if (code === "stale_revision" || code === "revision_baseline_changed" || code === "source_changed")
    return en ? "The draft or results changed. Refresh the comparison and preview again." : "稿件或结果已变化。请刷新比较并重新预览。";
  return analysisTableJoinError(error, en);
}

export function AnalysisTableJoinDraftUpdate({ projectId, comparison, en, onDraft, onRefresh }: {
  projectId: string;
  comparison: AnalysisTableJoinComparisonDto;
  en: boolean;
  onDraft: (view: ResultsViewDto) => void;
  onRefresh: () => Promise<unknown>;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<AnalysisTableJoinDraftChoiceDto[]>();
  const [selected, setSelected] = useState("");
  const [preview, setPreview] = useState<AnalysisTableJoinDraftPreviewDto>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const request = useRef<AbortController | null>(null);
  const saveRequest = useRef<{ previewHash: string; requestId: string } | null>(null);
  const launch = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const input = { resultRef: comparison.old.sourceRef, newSourceRef: comparison.next.sourceRef };
  const choiceKey = (choice: AnalysisTableJoinDraftChoiceDto) => JSON.stringify([choice.target.artifactId, choice.target.revisionId]);
  const target = choices?.find(choice => choiceKey(choice) === selected)?.target;
  useEffect(() => () => { request.current?.abort(); }, []);
  useEffect(() => { if (!open && restoreFocus.current) { launch.current?.focus(); restoreFocus.current = false; } }, [open]);

  const loadChoices = async () => {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const value = await researchRoomApi.kernel(projectId, "workflow_table_join_results_draft_choices", { input }, decodeAnalysisTableJoinDraftChoices, controller.signal);
      if (!controller.signal.aborted) setChoices(value.choices);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure);
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };
  const showPreview = async () => {
    if (!target) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const value = await researchRoomApi.kernel(projectId, "workflow_table_join_results_draft_preview", { input: { ...input, target } }, decodeAnalysisTableJoinDraftPreview, controller.signal);
      if (controller.signal.aborted) return;
      if (JSON.stringify(value.rows) !== JSON.stringify(comparison.rows)) throw Error("stale_revision");
      setPreview(value);
    } catch (failure) {
      if (!controller.signal.aborted) { setPreview(undefined); setError(failure); }
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };
  const save = async () => {
    if (!target || !preview) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    if (saveRequest.current?.previewHash !== preview.previewHash)
      saveRequest.current = { previewHash: preview.previewHash, requestId: crypto.randomUUID() };
    try {
      const view = await researchRoomApi.kernel(projectId, "workflow_table_join_results_draft_save", {
        input: { ...input, target, previewHash: preview.previewHash, requestId: saveRequest.current.requestId }, confirmed: true,
      }, decodeResults, controller.signal);
      if (controller.signal.aborted) return;
      onDraft(view);
      setOpen(false);
      await onRefresh();
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure);
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };
  const close = () => {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setChoices(undefined);
    setSelected("");
    setPreview(undefined);
    setError(undefined);
    saveRequest.current = null;
    restoreFocus.current = true;
    setOpen(false);
  };
  if (!open) return <Button ref={launch} type="button" data-testid="table-join-draft-update" onClick={() => { setOpen(true); void loadChoices(); }}>
    {say("更新已有 Results 文稿", "Update an existing Results manuscript")}
  </Button>;

  return <section aria-label={say("更新已有 Results 文稿", "Update an existing Results manuscript")} data-testid="table-join-draft-update-panel">
    <h4>{say("更新已有 Results 文稿", "Update an existing Results manuscript")}</h4>
    {busy && <p role="status">{say("正在核对稿件和结果…", "Checking the manuscript and results…")}</p>}
    {error !== undefined && <p role="alert" className="inline-error">{errorText(error, en)}</p>}
    {choices?.length === 0 && <p>{say("没有引用旧 Run 的已采纳本地描述统计文稿。", "There is no adopted local descriptive manuscript using the old run.")}</p>}
    {Boolean(choices?.length) && <>
      <label>{say("选择已采纳文稿版本", "Choose an adopted manuscript revision")}
        <select data-testid="table-join-draft-choice" value={selected} disabled={busy} onChange={event => { setSelected(event.target.value); setPreview(undefined); setError(undefined); }}>
          <option value="">{say("选择文稿", "Choose a manuscript")}</option>
          {choices?.map(choice => <option key={choiceKey(choice)} value={choiceKey(choice)}>{choice.writingGoal} · v{choice.version} · {choice.target.artifactId} · {choice.target.revisionId}</option>)}
        </select>
      </label>
      <Button type="button" data-testid="table-join-draft-preview" disabled={!target || busy} onClick={() => { void showPreview(); }}>{say("预览整表更新", "Preview complete table update")}</Button>
    </>}
    {preview && <>
      <div className="table-join-impact-pair"><Table rows={preview.rows} side="before" en={en} /><Table rows={preview.rows} side="after" en={en} /></div>
      <p>{say("新增组", "New groups")} {preview.rows.filter(row => row.presence === "new_only").map(row => row.kind === "missing" ? say("缺失分组", "Missing group") : row.group).join("、") || say("无", "None")}</p>
      <p>{say("消失组", "Removed groups")} {preview.rows.filter(row => row.presence === "old_only").map(row => row.kind === "missing" ? say("缺失分组", "Missing group") : row.group).join("、") || say("无", "None")}</p>
      <p>{say("作者文字及其原来源会保留，依赖旧结果的文字需要复核。", "Author text and its original source are retained. Text depending on the old result requires review.")}</p>
      <Button type="button" data-testid="table-join-draft-replace" disabled={busy} onClick={() => { void save(); }}>{say("替换整表并生成修订候选", "Replace the complete table and create a revision draft")}</Button>
    </>}
    <Button type="button" variant="quiet" disabled={busy} onClick={close}>{say("取消更新", "Cancel update")}</Button>
  </section>;
}
