import { useEffect, useRef, useState } from "react";
import { manuscriptObjectReferencePattern } from "../../api/manuscript-reference-display.js";
import {
  decodeAnalysisTableJoinComparison,
  type AnalysisTableJoinComparisonDto,
  type AnalysisTableJoinObservationGroupDto,
} from "../../api/analysis-table-join-dto.js";
import { researchRoomApi } from "../../api/client.js";
import {
  decodeManuscriptRead,
  decodeManuscriptStatementPreview,
  type ManuscriptAdoptionDto,
  type ManuscriptAuthorStatementDto,
  type ManuscriptReadDto,
  type ManuscriptStatementPreviewDto,
  type ManuscriptStatementReviewDto,
} from "../../api/manuscript-dto.js";
import { Button } from "../primitives/Button.js";
import { Modal } from "../primitives/Modal.js";
import { AnalysisTableJoinObservations } from "./AnalysisTableJoinObservations.js";
import { analysisTableJoinError } from "./AnalysisTableJoinPreview.js";

export function ManuscriptStatementReview({
  projectId, manuscriptId, draftId, text, statement, adoption, numbering, en, busy, canSave, run, onSaved, onNavigate,
}: {
  projectId: string;
  manuscriptId: string;
  draftId: string;
  text: string;
  statement: ManuscriptAuthorStatementDto;
  numbering: ReadonlyMap<string, { kind: string; label: string }>;
  adoption: ManuscriptAdoptionDto | null;
  en: boolean;
  busy: boolean;
  canSave: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  onSaved: (draft: ManuscriptReadDto) => Promise<void>;
  onNavigate: (href: string) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const display = (value: string) => value.replace(manuscriptObjectReferencePattern(), (_token, kind: string, blockId: string) => {
    const target = numbering.get(blockId);
    return target?.kind === kind ? target.label : say("〔图表无法对应〕", "[object unavailable]");
  });
  const original = statement.source;
  const old = statement.outputs.find(output => output.role === "old")?.ref;
  const next = statement.outputs.find(output => output.role === "new")?.ref;
  const [open, setOpen] = useState(false);
  const [comparison, setComparison] = useState<AnalysisTableJoinComparisonDto>();
  const [error, setError] = useState<unknown>();
  const [selection, setSelection] = useState("");
  const [observations, setObservations] = useState(false);
  const [useOutputs, setUseOutputs] = useState(false);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<(ManuscriptStatementPreviewDto & { selectionKey: string })>();
  const request = useRef<{ previewHash: string; requestId: string } | undefined>(undefined);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open || !old || !next) return;
    const controller = new AbortController();
    void researchRoomApi.kernel(projectId, "workflow_table_join_results_compare", {
      input: { resultRef: old, newSourceRef: next },
    }, decodeAnalysisTableJoinComparison, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result.differences.length || JSON.stringify(result.old.sourceRef) !== JSON.stringify(old) ||
          JSON.stringify(result.next.sourceRef) !== JSON.stringify(next)) throw Error("source_changed");
      setComparison(result);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => { controller.abort(); };
  }, [open, projectId, old, next]);

  if (!original || !old || !next || statement.outputs.length !== 2) return null;
  const groups = comparison?.rows.flatMap<AnalysisTableJoinObservationGroupDto>(row =>
    row.kind === "missing" ? [{ kind: "missing", group: null }] :
      row.kind === "group" && row.group !== null ? [{ kind: "group", group: row.group }] : [],
  ) ?? [];
  const group = groups.find(value => JSON.stringify(value) === selection);
  const groupLabel = (value: AnalysisTableJoinObservationGroupDto) =>
    value.kind === "missing" ? say("缺失分组", "Missing group") : value.group;
  const review: ManuscriptStatementReviewDto | undefined = adoption && group && useOutputs && reason.trim() && text.trim() ? {
    scope: "manuscript_wording",
    target: { draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, blockId: statement.blockId },
    text, group, reason, sources: { old, new: next },
  } : undefined;
  const selectionKey = JSON.stringify(review);
  const previewMatches = preview?.selectionKey === selectionKey && Boolean(review);
  const invalidatePreview = () => {
    setPreview(current => current && { ...current, selectionKey: "" });
    setError(undefined);
  };
  const title = say("复核稿件现句", "Review current manuscript wording");
  const close = () => {
    if (busy) return;
    setOpen(false);
    setComparison(undefined);
    setError(undefined);
    setSelection("");
    setObservations(false);
    setUseOutputs(false);
    setReason("");
    setPreview(undefined);
  };
  const showPreview = () => run(async () => {
    if (!canSave || !review) return;
    setPreview(undefined);
    setError(undefined);
    try {
      const result = await researchRoomApi.kernel(projectId, "manuscript_author_statement_preview",
        { input: { manuscriptId, review } }, decodeManuscriptStatementPreview);
      setPreview({ ...result, selectionKey });
    } catch (failure) { setError(failure); }
  });
  const save = () => run(async () => {
    if (!canSave || !review || !preview || !previewMatches) return;
    if (request.current?.previewHash !== preview.previewHash)
      request.current = { previewHash: preview.previewHash, requestId: crypto.randomUUID() };
    setError(undefined);
    let saved: ManuscriptReadDto;
    try {
      saved = await researchRoomApi.kernel(projectId, "manuscript_author_statement_save",
        { input: { manuscriptId, review, ...request.current } }, decodeManuscriptRead);
    } catch (failure) {
      setError(failure);
      return;
    }
    setOpen(false);
    await onSaved(saved);
  });
  const row = group && comparison?.rows.find(item => item.kind === group.kind && item.group === group.group);
  const errorCode = error && typeof error === "object" && "code" in error ? error.code : undefined;
  const message = errorCode === "stale_revision" || errorCode === "review_preview_changed"
    ? say("稿件或依据已变化。请重新读取当前正式稿，再预览复核。", "The manuscript or evidence changed. Reload the current adopted revision and preview the review again.")
    : analysisTableJoinError(error, en);
  return <>
    <Button ref={opener} type="button" variant="quiet" disabled={busy} onClick={() => { setOpen(true); }}>{title}</Button>
    <Modal open={open} title={title} closeLabel={say("关闭复核", "Close review")} onClose={close}
      returnFocusRef={opener} className="manuscript-statement-review">
      <div className="manuscript-diff-columns">
        <section><h3>{say("整稿现句", "Current manuscript wording")}</h3>
          {adoption && <p>{adoption.revisionId}</p>}
          <blockquote>{display(text)}</blockquote>
        </section>
        <section><h3>{statement.resultMaterialRef.version === null ? "Results" : `Results v${statement.resultMaterialRef.version}`} {say("原句", "original wording")}</h3>
          <p>{statement.resultMaterialRef.revisionId}</p>
          <blockquote>{display(original.text)}</blockquote>
          {original.reason && statement.historicalReview?.status !== "unmatched" && <p>{say("对应上述原句的原理由", "Original reason for the wording above")} · {original.reason}</p>}
        </section>
      </div>
      <details>
        <summary>{say("查看两份引用输出", "Inspect the two cited outputs")}</summary>
        <ul>{([old, next] as const).map((ref, index) => <li key={ref.output.digest + ref.runId}>
          <p>{index === 0 ? say("旧版输出", "Previous output") : say("新版输出", "New output")} · Run {ref.runId} · {ref.output.name} · {ref.output.candidateId} · SHA-256 {ref.output.digest}</p>
          <Button type="button" variant="quiet" onClick={() => { onNavigate(`/project/tasks?run=${encodeURIComponent(ref.runId)}`); }}>
            {index === 0 ? say("打开旧版 Run 的 Results", "Open Results for the previous Run") : say("打开新版 Run 的 Results", "Open Results for the new Run")}
          </Button>
        </li>)}</ul>
      </details>
      {error !== undefined && <p role="alert" className="inline-error">{message}</p>}
      {comparison ? <>
        <label>{say("选择组别", "Choose a group")}
          <select aria-label={say("选择组别", "Choose a group")} value={selection} disabled={busy} onChange={event => {
            setSelection(event.target.value);
            setObservations(false);
            invalidatePreview();
          }}>
            <option value="">{say("请选择", "Select")}</option>
            {groups.map(value => <option key={JSON.stringify(value)} value={JSON.stringify(value)}>{groupLabel(value)}</option>)}
          </select>
        </label>
        {row && <p>{say("有效观测数／均值", "Valid observations / mean")} · {say("旧版", "Previous")} {row.before.effectiveRows} / {row.before.mean ?? "—"} · {say("新版", "New")} {row.after.effectiveRows} / {row.after.mean ?? "—"}</p>}
        {group && (observations
          ? <AnalysisTableJoinObservations projectId={projectId} en={en} comparison={comparison} group={group} onClose={() => { setObservations(false); }} />
          : <Button type="button" variant="quiet" onClick={() => { setObservations(true); }}>{say("查看本组观测", "Inspect group observations")}</Button>)}
      </> : error === undefined && <p role="status">{say("正在读取冻结的两份输出…", "Reading both frozen outputs…")}</p>}
      {canSave && comparison && <>
        <label><input type="checkbox" checked={useOutputs} disabled={busy} onChange={event => {
          setUseOutputs(event.target.checked);
          invalidatePreview();
        }} />
          {say("选用这两份输出作为依据", "Use both outputs as evidence")}
        </label>
        <label>{say("针对稿件现句的新理由", "New reason for the manuscript wording")}
          <textarea aria-label={say("针对稿件现句的新理由", "New reason for the manuscript wording")}
            rows={4} maxLength={4096} value={reason} disabled={busy} onChange={event => {
              setReason(event.target.value);
              invalidatePreview();
            }} />
        </label>
        {preview && (previewMatches ? <section aria-label={say("稿件复核预览", "Manuscript wording review preview")}>
          <h3>{say("稿件复核预览", "Manuscript wording review preview")}</h3>
          <blockquote>{display(preview.review.text)}</blockquote>
          <p>{say("作者理由", "Author's reason")} · {preview.review.reason}</p>
          <p>{say("所选组", "Selected group")} · {groupLabel(preview.review.group)}</p>
          <p>{say("所选两次输出", "Selected outputs")} · {preview.review.sources.old.runId} · {preview.review.sources.new.runId}</p>
        </section> : <p role="status">{say("选择或理由已有变化，请重新预览。", "The selection or reason changed. Preview again.")}</p>)}
        <div className="action-row">
          <Button type="button" disabled={busy || !review} onClick={() => void showPreview()}>{say("预览稿件复核", "Preview wording review")}</Button>
          <Button type="button" disabled={busy || !previewMatches} onClick={() => void save()}>{say("保存复核候选", "Save wording review draft")}</Button>
        </div>
      </>}
      <Button type="button" variant="quiet" disabled={busy} onClick={close}>{say("取消复核", "Cancel review")}</Button>
    </Modal>
  </>;
}
