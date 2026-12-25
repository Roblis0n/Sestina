import { useEffect, useRef, useState } from "react";
import { type OpinionFollowUpReplyDto, type OpinionMatrixRefDto, type OpinionResponseDto, type OpinionWorkspaceDto } from "../../api/opinions-dto.js";
import { Button } from "../primitives/Button.js";
import { OpinionReplyComparison } from "./OpinionReplyComparison.js";
import { OpinionReplyEvidence } from "./OpinionReplyEvidence.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";
import { preparationMatrixKey, replyPreparationState, selectPreparationMatrix } from "./opinion-reply-preparation.js";

type Run = (work: () => Promise<void> | void) => Promise<void>;
type MatrixRef = Pick<OpinionMatrixRefDto, "artifactId" | "revisionId" | "receiptId">;

export function OpinionReplyPreparation({ workspace, response, itemId, reply, projectId, en, busy, readOnly, alreadyAdopted, autoOpenKey, run,
  onRefresh, onPrepare, onReviewBasis, onOpenScope }: {
  workspace: OpinionWorkspaceDto;
  response: OpinionResponseDto;
  itemId: string;
  reply?: OpinionFollowUpReplyDto;
  projectId: string;
  en: boolean;
  busy: boolean;
  readOnly: boolean;
  alreadyAdopted: boolean;
  autoOpenKey?: number;
  run: Run;
  onRefresh?: () => Promise<void>;
  onPrepare: (draftId: string, responseId: string, itemId: string, matrix: MatrixRef, reason: string) => Promise<void>;
  onReviewBasis: (response: OpinionResponseDto, reason: string, itemId: string) => Promise<void>;
  onOpenScope?: () => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [preparing, setPreparing] = useState(autoOpenKey !== undefined);
  const [matrixChoice, setMatrixChoice] = useState("");
  const [reason, setReason] = useState("");
  const [basisReason, setBasisReason] = useState("");
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (autoOpenKey === undefined) return;
    setPreparing(true);
    const frame = requestAnimationFrame(() => {
      previewHeading.current?.focus({ preventScroll: true });
      previewHeading.current?.scrollIntoView({ block: "start" });
    });
    return () => { cancelAnimationFrame(frame); };
  }, [autoOpenKey]);
  const pending = (workspace.pendingReplyReviews ?? []).filter(row => row.itemIds.includes(itemId) && row.responseIds.includes(response.id));
  const submission = workspace.replySubmissions?.find(row => row.responseId === response.id);
  const unverifiedConflict = (workspace.pendingReplyReviewConflicts ?? []).some(row => row.itemIds.some(id => response.itemIds.includes(id)));
  const state = replyPreparationState({ itemId, response, submission, pending, alreadyAdopted, unverifiedConflict });
  const matrices = submission?.applicableMatrices ?? [];
  const selectedMatrix = selectPreparationMatrix(matrices, matrixChoice);
  const date = (value?: string) => value ? new Date(value).toLocaleString(en ? "en" : "zh-CN") : say("时间未记录", "Time not recorded");
  const matrixLabel = (matrix: OpinionMatrixRefDto) => `${matrix.draftVersion === undefined ? say("版本未记录", "Version not recorded") : `v${matrix.draftVersion}`} · ${date(matrix.adoptedAt)} · ${scopeSummary(matrix.itemIds)}`;
  const scopeSummary = (ids: readonly string[]) => ids.map(id => workspace.round.items.find(item => item.id === id)?.sourceSpan.text ?? id).join("；");
  const disposition = (kind: string) => ({ pending: say("待决定", "Pending"), adopt: say("采纳", "Accept"), partial: say("部分采纳", "Partially accept"), explain: say("解释", "Explain"), disagree: say("不同意", "Disagree"), not_applicable: say("不适用", "Not applicable"), defer: say("暂缓", "Defer"), clarify: say("需澄清", "Clarify") }[kind] ?? kind);
  const openPreparation = () => { void run(async () => {
    await onRefresh?.();
    setPreparing(true);
    requestAnimationFrame(() => { previewHeading.current?.focus({ preventScroll: true }); previewHeading.current?.scrollIntoView({ block: "start" }); });
  }); };

  return <section className="opinion-reply-preparation" aria-label={say("正式答复送审", "Submit reply for Review")}>
    {state.kind === "already_adopted" && <p role="status">{say("当前草稿已正式采纳。", "This draft has been adopted.")}</p>}
    {!preparing && state.kind !== "already_adopted" && state.kind !== "pending" && <Button type="button" variant="primary" disabled={busy || readOnly || !workspace.draftId || !onRefresh} onClick={openPreparation}>
      {say("准备正式答复", "Prepare formal reply")}
    </Button>}
    {preparing && <div className="opinion-reply-preparation-preview">
      <h4 tabIndex={-1} ref={previewHeading}>{say("核对本次准备送审的答复", "Review the reply to be submitted")}</h4>
      <p>{say("本次使用已保存草稿", "Saved draft for this submission")} v{workspace.round.version} · {say("当前事项仍由作者决定是否结束跟进。", "The author decides separately whether to end follow-up.")}</p>
      <h5>{say("本次涉及的意见和处置", "Issues and dispositions included")}</h5>
      <ol>{state.itemIds.map(id => {
        const item = workspace.round.items.find(row => row.id === id);
        const comment = item && workspace.round.comments.find(row => row.id === item.commentId);
        if (!item) return <li key={id} role="alert">{say("无法读取事项", "Cannot read issue")} · {id}</li>;
        const quote = comment?.origin?.externalQuote ?? workspace.round.targetReviews.find(row => row.itemId === item.id)?.previousTarget.quote ?? item.target.quote;
        return <li key={id}>
          <p><strong>{say("协作者意见", "Collaborator's comment")}</strong> · {item.sourceSpan.text}</p>
          {quote && <p><strong>{say("稿件原文", "Manuscript passage")}</strong> · <q>{quote}</q></p>}
          <p><strong>{say("作者处置", "Author's disposition")}</strong> · {disposition(item.disposition.kind)}</p>
          <p><strong>{say("处置理由", "Reason")}</strong> · {item.disposition.reason || say("未填写", "Not provided")}</p>
        </li>;
      })}</ol>
      <p>{say("本次包括一条回复", "One response is included")} · {response.text}</p>
      {!response.text.trim() && <p role="status">{say("回复正文为空，请先继续处理并保存答复。", "The reply is empty. Continue editing and save it first.")}</p>}
      {reply ? <OpinionReplyComparison {...{ reply, response, workspace, itemId, projectId, en, busy, run }} /> : <>
        <p>{say("此前没有可读取的正式答复。", "No earlier adopted reply is available.")}</p>
        <OpinionReplyEvidence {...{ response, itemId, projectId, en, busy, run }} associations={workspace.round.authorAssociations ?? []}
          statuses={workspace.claimStatuses} title={say("本次答复的句级依据", "Sentence evidence in this reply")} />
      </>}
      <h5>{say("本次正式处置矩阵", "Adopted disposition matrix")}</h5>
      {matrices.length === 1 && selectedMatrix && <p>{say("适用于本次意见的已采纳矩阵", "Adopted matrix applicable to these issues")} · {matrixLabel(selectedMatrix)}</p>}
      {matrices.length > 1 && <label>{say("选择适用的正式矩阵", "Choose an applicable adopted matrix")}
        <select value={matrixChoice} onChange={event => { setMatrixChoice(event.target.value); }}>
          <option value="">{say("请选择矩阵", "Choose a matrix")}</option>
          {matrices.map(matrix => <option key={preparationMatrixKey(matrix)} value={preparationMatrixKey(matrix)}>{matrixLabel(matrix)}</option>)}
        </select>
      </label>}
      {selectedMatrix && <details><summary>{say("查看矩阵版本详情", "View matrix version details")}</summary><p>{selectedMatrix.artifactId} · {selectedMatrix.revisionId} · {selectedMatrix.receiptId}</p></details>}
      {state.kind === "unavailable" && <p role="alert">{say("送审范围暂时无法核对，请重新读取。", "The submission scope cannot be verified. Reload the issue.")}</p>}
      {state.kind === "not_selected" && <p role="status">{say("此回复尚未选入本轮正式答复，请在范围选择中处理。", "This response is not selected for the formal reply. Choose it in the scope selection.")}</p>}
      {state.kind === "scope_conflict" && <p role="status">{say("本次事项还有其他已选回复。为保留完整范围，请使用范围选择处理", "Other selected responses cover these issues. Use the scope selection to preserve the complete scope")} · {state.conflictingResponseIds.map(id => workspace.round.responses.find(row => row.id === id)?.text ?? id).join("；")}</p>}
      {(state.kind === "scope_conflict" || state.kind === "not_selected") && <Button type="button" disabled={busy || !onOpenScope} onClick={onOpenScope}>{say("打开回复范围选择", "Open response scope selection")}</Button>}
      {state.kind === "matrix_missing" && <p role="status">{say("没有适用于本次范围的已采纳矩阵。请先在意见轮中处理矩阵。", "No adopted matrix applies to this scope. Review the matrix in the opinion round first.")}</p>}
      {state.kind === "review_conflict" && <p role="alert">{say("已存在关联冲突的送审记录。请先重新读取并核对记录。", "A related submission has a conflict. Reload and check the records.")}</p>}
      {state.kind === "review_conflict" && <Button type="button" disabled={busy || !onOpenScope} onClick={onOpenScope}>{say("前往意见轮核对范围", "Check scope in the opinion round")}</Button>}
      {state.kind === "pending" && <p role="status">{say("这版答复已有待确认 Review，请使用上方继续入口。", "This draft already has a Review awaiting confirmation. Continue it above.")}</p>}
      {state.kind === "already_adopted" && <p role="status">{say("当前草稿已正式采纳。", "This draft has been adopted.")}</p>}
      {state.kind === "basis_review" && <div>
        <p role="status">{say("本条回复的部分依据需要重新复核", "Some evidence for this reply needs review")} · {submission?.staleReasons.map(entry => opinionAuthorReasonLabel(entry, en)).join(" · ")}</p>
        {submission?.canReviewBasis ? <>
          <label>{say("本条回复依据复核理由", "Reason for reviewing this reply's basis")}<textarea rows={2} value={basisReason} onChange={event => { setBasisReason(event.target.value); }} /></label>
          <Button type="button" disabled={busy || readOnly || !basisReason.trim()} onClick={() => void run(async () => { await onReviewBasis(response, basisReason.trim(), itemId); setBasisReason(""); })}>{say("仅复核此条回复的当前依据", "Review the current basis for this response only")}</Button>
        </> : <p>{say("请在意见轮中先核对发生变化或无法读取的来源。", "First check changed or unavailable sources in the opinion round.")}</p>}
        {!submission?.canReviewBasis && <Button type="button" disabled={busy || !onOpenScope} onClick={onOpenScope}>{say("前往意见轮核对来源", "Check sources in the opinion round")}</Button>}
      </div>}
      <label>{say("送审理由", "Reason for Review")}<textarea rows={2} value={reason} onChange={event => { setReason(event.target.value); }} /></label>
      <div className="kernel-actions">
        <Button type="button" variant="primary" disabled={busy || readOnly || state.kind !== "ready" || !selectedMatrix || !reason.trim() || !response.text.trim() || !workspace.draftId}
          onClick={() => { const draftId = workspace.draftId; if (draftId && selectedMatrix) void run(() => onPrepare(draftId, response.id, itemId, selectedMatrix, reason.trim())); }}>
          {say("确认内容并创建 Review", "Confirm content and create Review")}
        </Button>
        <Button type="button" disabled={busy} onClick={() => { setPreparing(false); }}>{say("返回事项", "Back to issue")}</Button>
        <Button type="button" variant="quiet" disabled={busy || !onRefresh} onClick={() => void run(async () => { await onRefresh?.(); setMatrixChoice(""); })}>{say("重新读取", "Reload")}</Button>
      </div>
    </div>}
  </section>;
}
