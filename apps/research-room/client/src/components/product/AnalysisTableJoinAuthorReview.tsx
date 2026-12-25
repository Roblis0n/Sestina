import { useEffect, useRef, useState } from "react";
import {
  decodeAnalysisTableJoinAuthorReviewPreview,
  decodeAnalysisTableJoinComparison,
  type AnalysisTableJoinAuthorReviewPreviewDto,
  type AnalysisTableJoinAuthorDecisionDto,
  type AnalysisTableJoinComparisonDto,
  type AnalysisTableJoinObservationGroupDto,
} from "../../api/analysis-table-join-dto.js";
import { researchRoomApi } from "../../api/client.js";
import { decodeResults, type ResultsSourceRefDto, type ResultsViewDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import { AnalysisTableJoinObservations } from "./AnalysisTableJoinObservations.js";
import { analysisTableJoinError } from "./AnalysisTableJoinPreview.js";

type DecisionKind = "old_only" | "new" | "comparison";

function sameSource(left: ResultsSourceRefDto, right: ResultsSourceRefDto) {
  return left.runId === right.runId && left.jobAttemptId === right.jobAttemptId &&
    left.executionIdentity === right.executionIdentity && left.output.candidateId === right.output.candidateId &&
    left.output.digest === right.output.digest && left.input?.digest === right.input?.digest &&
    left.input?.artifactId === right.input?.artifactId && left.input?.revisionId === right.input?.revisionId;
}

function sameDecision(left: AnalysisTableJoinAuthorDecisionDto, right: AnalysisTableJoinAuthorDecisionDto) {
  if (left.kind !== right.kind) return false;
  if (left.kind !== "comparison" || right.kind !== "comparison") return true;
  return left.group.kind === right.group.kind && left.group.group === right.group.group;
}

function reviewError(failure: unknown, en: boolean) {
  const code = failure && typeof failure === "object" && "code" in failure ? String(failure.code) :
    failure instanceof Error ? failure.message : "operation_failed";
  if (code === "stale_revision" || code === "revision_baseline_changed")
    return en ? "The manuscript changed. Cancel and reload the current Results before reviewing again." : "稿件已变化，请取消并重新读取当前 Results 后再复核。";
  return analysisTableJoinError(failure, en);
}

function SourceReferences({ refs, en }: { refs: ResultsSourceRefDto[]; en: boolean }) {
  return <ul>{refs.map(ref => <li key={JSON.stringify([ref.runId, ref.output.candidateId])}>
    Run {ref.runId} · {ref.output.name} · {en ? "Output digest" : "输出摘要"} {ref.output.digest}
  </li>)}</ul>;
}

export function AnalysisTableJoinAuthorReview({ projectId, en, view, originalText, target, disabled, onDraft, onOpenChange, onDirtyChange }: {
  projectId: string;
  en: boolean;
  view: ResultsViewDto;
  originalText: string;
  target: { artifactId: string; revisionId: string };
  disabled: boolean;
  onDraft: (draft: ResultsViewDto) => void;
  onOpenChange: (open: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [open, setOpen] = useState(false);
  const [comparison, setComparison] = useState<AnalysisTableJoinComparisonDto>();
  const [oldSourceId, setOldSourceId] = useState("");
  const [newSourceId, setNewSourceId] = useState("");
  const [selectedGroup, setSelectedGroup] = useState("");
  const [observations, setObservations] = useState(false);
  const [decision, setDecision] = useState<DecisionKind | "">("");
  const [text, setText] = useState(originalText);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<AnalysisTableJoinAuthorReviewPreviewDto>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const request = useRef<AbortController | null>(null);
  const saveRequest = useRef<{ previewHash: string; requestId: string } | null>(null);
  const launch = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(false);
  const oldSource = view.sources.find(source => source.sourceId === oldSourceId);
  const newSource = view.sources.find(source => source.sourceId === newSourceId);
  const originalBlock = view.blocks.find(block => block.id === "descriptive-interpretation");
  const originalSources = originalBlock?.sourceIds.flatMap(sourceId => {
    const source = view.sources.find(item => item.sourceId === sourceId);
    return source ? [source.ref] : [];
  }) ?? [];
  const selectedPairMatches = oldSourceId === view.comparison?.oldSource.sourceId &&
    newSourceId === view.comparison.newSource.sourceId;
  const groups: AnalysisTableJoinObservationGroupDto[] = comparison?.rows.flatMap<AnalysisTableJoinObservationGroupDto>(row =>
    row.kind === "missing" ? [{ kind: "missing" as const, group: null }] :
      row.kind === "group" && row.group !== null ? [{ kind: "group" as const, group: row.group }] : [],
  ) ?? [];
  const selected = groups.find(group => JSON.stringify(group) === selectedGroup);

  useEffect(() => () => { request.current?.abort(); }, []);
  useEffect(() => {
    if (open) heading.current?.focus();
    else if (restoreFocus.current) { launch.current?.focus(); restoreFocus.current = false; }
  }, [open]);

  const openReview = () => {
    setOpen(true);
    onOpenChange(true);
    setComparison(undefined);
    setError(undefined);
  };
  const compareSelected = async () => {
    if (!oldSource || !newSource || !selectedPairMatches || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const result = await researchRoomApi.kernel(projectId, "workflow_table_join_results_compare", {
        input: { resultRef: oldSource.ref, newSourceRef: newSource.ref },
      }, decodeAnalysisTableJoinComparison, controller.signal);
      if (controller.signal.aborted) return;
      if (!sameSource(result.old.sourceRef, oldSource.ref) || !sameSource(result.next.sourceRef, newSource.ref) || result.differences.length)
        throw Error("source_changed");
      setComparison(result);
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
    setComparison(undefined);
    setOldSourceId("");
    setNewSourceId("");
    setSelectedGroup("");
    setObservations(false);
    setDecision("");
    setText(originalText);
    setReason("");
    setPreview(undefined);
    setError(undefined);
    onDirtyChange(false);
    onOpenChange(false);
    restoreFocus.current = true;
    setOpen(false);
  };
  const changed = () => { setPreview(undefined); setError(undefined); onDirtyChange(true); };
  const choice = decision === "comparison" ? selected && { kind: "comparison" as const, group: selected }
    : decision === "new" ? { kind: "new" as const } : decision === "old_only" ? { kind: "old_only" as const } : undefined;
  const revisedText = decision === "old_only" ? originalText : text;
  const input = choice && view.draftId ? {
    target, expectedDraftId: view.draftId, originalText, decision: choice, text: revisedText, reason,
    comparisonSourceIds: { old: oldSourceId, next: newSourceId },
  } : undefined;
  const ready = Boolean(comparison && selectedPairMatches && originalSources.length === originalBlock?.sourceIds.length && input && revisedText.trim() && reason.trim() &&
    (decision === "old_only" || revisedText !== originalText));

  const showPreview = async () => {
    if (!input || !ready || !oldSource || !newSource || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const result = await researchRoomApi.kernel(projectId, "workflow_table_join_author_review_preview", { input },
        decodeAnalysisTableJoinAuthorReviewPreview, controller.signal);
      if (controller.signal.aborted) return;
      const after = input.decision.kind === "old_only" ? originalSources : input.decision.kind === "new" ? [newSource.ref] : [oldSource.ref, newSource.ref];
      if (result.originalText !== originalText || result.text !== revisedText || result.reason !== reason ||
          !sameDecision(result.decision, input.decision) || result.beforeSourceRefs.length !== originalSources.length ||
          !result.beforeSourceRefs.every((ref, index) => {
            const expected = originalSources[index];
            return expected !== undefined && sameSource(ref, expected);
          }) || result.afterSourceRefs.length !== after.length ||
          !result.afterSourceRefs.every((ref, index) => {
            const expected = after[index];
            return expected !== undefined && sameSource(ref, expected);
          }))
        throw Error("source_changed");
      setPreview(result);
    } catch (failure) {
      if (!controller.signal.aborted) { setPreview(undefined); setError(failure); }
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };

  const save = async () => {
    if (!input || !preview || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    if (saveRequest.current?.previewHash !== preview.previewHash)
      saveRequest.current = { previewHash: preview.previewHash, requestId: crypto.randomUUID() };
    try {
      const draft = await researchRoomApi.kernel(projectId, "workflow_table_join_author_review_save", {
        input: { ...input, previewHash: preview.previewHash, requestId: saveRequest.current.requestId }, confirmed: true,
      }, decodeResults, controller.signal);
      if (controller.signal.aborted) return;
      onDirtyChange(false);
      onOpenChange(false);
      setOpen(false);
      onDraft(draft);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure);
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };

  if (!open) return <Button type="button" ref={launch} data-testid="table-join-author-review-open" disabled={disabled}
    onClick={openReview}>{say("复核这条说明", "Review this explanation")}</Button>;
  return <section className="analysis-table-join-record" data-testid="table-join-author-review"
    aria-label={say("复核作者说明", "Review author explanation")}>
    <h5 ref={heading} tabIndex={-1}>{say("复核作者说明", "Review author explanation")}</h5>
    <p>{say("已采纳版本", "Adopted revision")} {target.revisionId}</p>
    <p>{say("原句", "Original text")}</p><blockquote>{originalText}</blockquote>
    {view.priorAuthorStatementReview && <section data-testid="table-join-prior-author-review">
      <p>{say("原理由所属的正式 Results 版本", "Adopted Results version of the original reason")} v{view.priorAuthorStatementReview.version.version} · {view.priorAuthorStatementReview.version.revisionId}</p>
      <p>{say("原理由", "Original reason")} · {view.priorAuthorStatementReview.review.reason}</p>
    </section>}
    <p>{say("原句引用的 Run", "Runs cited by the original text")}</p>
    <SourceReferences refs={originalSources} en={en} />
    <p>{say("换表前的表格引用的 Run", "Run cited by the table before the update")}</p>
    {view.comparison?.oldSource && <SourceReferences refs={[view.comparison.oldSource.ref]} en={en} />}
    <p>{say("当前表格引用的 Run", "Run cited by the current table")}</p>
    {view.comparison?.newSource && <SourceReferences refs={[view.comparison.newSource.ref]} en={en} />}
    <fieldset disabled={busy}>
      <legend>{say("选择本次比较的运行", "Choose the runs for this comparison")}</legend>
      <label>{say("旧版运行", "Previous run")}
        <select data-testid="table-join-author-review-old-source" value={oldSourceId} onChange={event => {
          setOldSourceId(event.target.value); setComparison(undefined); setSelectedGroup(""); setObservations(false); changed();
        }}>
          <option value="">{say("请选择", "Select")}</option>
          {view.sources.map(source => <option key={source.sourceId} value={source.sourceId}>Run {source.ref.runId} · {source.ref.output.name}</option>)}
        </select>
      </label>
      <label>{say("新版运行", "New run")}
        <select data-testid="table-join-author-review-new-source" value={newSourceId} onChange={event => {
          setNewSourceId(event.target.value); setComparison(undefined); setSelectedGroup(""); setObservations(false); changed();
        }}>
          <option value="">{say("请选择", "Select")}</option>
          {view.sources.map(source => <option key={source.sourceId} value={source.sourceId}>Run {source.ref.runId} · {source.ref.output.name}</option>)}
        </select>
      </label>
      {oldSourceId && newSourceId && !selectedPairMatches && <p role="status">{say("请选择换表前后的两次运行。", "Choose the runs before and after the table update.")}</p>}
      <Button type="button" data-testid="table-join-author-review-compare" disabled={!selectedPairMatches || !oldSource || !newSource}
        onClick={() => { void compareSelected(); }}>{say("比较所选运行", "Compare selected runs")}</Button>
    </fieldset>
    {busy && <p role="status">{say("正在核对稿件与结果…", "Checking the manuscript and results…")}</p>}
    {error !== undefined && <p role="alert" className="inline-error">{reviewError(error, en)}</p>}
    {comparison && <>
      <label>{say("选择查看的组", "Choose a group to inspect")}
        <select data-testid="table-join-author-review-group" disabled={busy} value={selectedGroup} onChange={event => {
          setSelectedGroup(event.target.value); setObservations(false); changed();
        }}>
          <option value="">{say("选择一个组", "Choose a group")}</option>
          {groups.map(group => <option key={JSON.stringify(group)} value={JSON.stringify(group)}>
            {group.kind === "missing" ? say("缺失分组", "Missing group") : group.group}
          </option>)}
        </select>
      </label>
      {selected && (observations
        ? <AnalysisTableJoinObservations key={selectedGroup} projectId={projectId} en={en} comparison={comparison} group={selected} onClose={() => { setObservations(false); }} />
        : <Button type="button" variant="quiet" data-testid="table-join-author-review-observations" onClick={() => { setObservations(true); }}>{say("查看本组观测", "Inspect group observations")}</Button>)}
      <fieldset disabled={busy}>
        <legend>{say("作者选择", "Author choice")}</legend>
        {([
          ["old_only", say("保留原句的原适用范围", "Keep the original text and its original scope")],
          ["new", say("改写并引用新版", "Rewrite and cite the new run")],
          ["comparison", say("改写并引用两次结果比较", "Rewrite and cite the comparison of both runs")],
        ] as const).map(([kind, label]) => <label key={kind} style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: "0.5rem", alignItems: "start" }}>
          <input type="radio" name="table-join-author-decision" data-testid={`table-join-author-decision-${kind}`}
            style={{ width: "auto", inlineSize: "auto", margin: "0.2em 0 0" }}
            checked={decision === kind} onChange={() => { setDecision(kind); changed(); }} /><span>{label}</span>
        </label>)}
      </fieldset>
      {decision === "comparison" && !selected && <p role="status">{say("引用比较时请选择一个组。", "Choose a group when citing a comparison.")}</p>}
      {(decision === "new" || decision === "comparison") && revisedText === originalText &&
        <p role="status">{say("请亲自改写说明后预览。", "Rewrite the explanation before previewing it.")}</p>}
      <label>{say("修订文字", "Revised text")}
        <textarea data-testid="table-join-author-review-text" value={revisedText} readOnly={decision === "old_only"}
          disabled={busy} rows={4} maxLength={32768} onChange={event => { setText(event.target.value); changed(); }} />
      </label>
      <label>{say("作者选择的依据", "Reason for the author's choice")}
        <textarea data-testid="table-join-author-review-reason" value={reason} disabled={busy} rows={3} maxLength={4096}
          onChange={event => { setReason(event.target.value); changed(); }} />
      </label>
      <p>{say("说明中的科学解释由作者判断。", "Scientific interpretation in the explanation is the author's judgment.")}</p>
      <Button type="button" data-testid="table-join-author-review-preview" disabled={busy || !ready} onClick={() => { void showPreview(); }}>
        {say("预览说明修订", "Preview explanation revision")}
      </Button>
      {preview && <section aria-label={say("说明修订预览", "Explanation revision preview")} data-testid="table-join-author-review-preview-result">
        <h5>{say("说明修订预览", "Explanation revision preview")}</h5>
        <p>{say("原句", "Original text")}</p><blockquote>{preview.originalText}</blockquote>
        <p>{say("修订文字", "Revised text")}</p><blockquote>{preview.text}</blockquote>
        <p>{say("修订前的引用", "References before revision")}</p><SourceReferences refs={preview.beforeSourceRefs} en={en} />
        <p>{say("修订后的引用", "References after revision")}</p><SourceReferences refs={preview.afterSourceRefs} en={en} />
        <p>{say("作者选择", "Author choice")} {preview.decision.kind === "old_only"
          ? say("保留原句的原适用范围", "Original text and its original scope")
          : preview.decision.kind === "new" ? say("引用新版", "Cites the new run")
            : say("引用两次结果比较", "Cites the comparison of both runs")}</p>
        {preview.decision.kind === "comparison" && <p>{say("所选组", "Selected group")} {preview.decision.group.kind === "missing" ? say("缺失分组", "Missing group") : preview.decision.group.group}</p>}
        <p>{say("作者选择的依据", "Reason for the author's choice")} {preview.reason}</p>
        <Button type="button" data-testid="table-join-author-review-save" disabled={busy} onClick={() => { void save(); }}>
          {say("确认并生成修订候选", "Confirm and create revision draft")}
        </Button>
      </section>}
    </>}
    <Button type="button" variant="quiet" data-testid="table-join-author-review-cancel" disabled={busy} onClick={close}>
      {say("取消复核", "Cancel review")}
    </Button>
  </section>;
}
