import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { researchRoomApi } from "../../api/client.js";
import {
  decodeOpinionFollowUpEvidence,
  opinionFollowUpEnded,
  opinionReplyKey,
  type OpinionWorkspaceDto,
} from "../../api/opinions-dto.js";
import { Button } from "../primitives/Button.js";
import { OpinionIssueReplies } from "./OpinionIssueReplies.js";
import { OpinionPendingReplyReviews } from "./OpinionPendingReplyReviews.js";
import type { AutoPrepareReply, FollowUpReplyTarget } from "./opinion-follow-up-editor.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";
import { OpinionWordFollowUpHistory, OpinionWordThreadStateHistory } from "./OpinionWordFollowUp.js";
import type { OpinionReviewOrigin } from "./opinion-review-origin.js";

type Action = "end" | "resume";
type Run = (work: () => Promise<void> | void) => Promise<void>;

export function OpinionFollowUpPanel({ projectId, workspace, focusedItemId, en, busy, readOnly, editsPending, run, onSave, onDirtyChange, onContinue, onRefresh,
  returnToReply, autoPrepare, onPrepare, onReviewBasis, onResume, onOpenScope, supplementary, onStart }: {
  supplementary?: ReactNode;
  projectId: string;
  focusedItemId?: string;
  workspace: OpinionWorkspaceDto;
  en: boolean;
  busy: boolean;
  readOnly: boolean;
  editsPending: boolean;
  run: Run;
  onSave: (input: { candidateId: string; expectedDraftId: string; itemId: string; action: Action; reason?: string; requestId: string }) => Promise<void>;
  onDirtyChange: (pending: boolean) => void;
  onContinue: (target: FollowUpReplyTarget) => void;
  onRefresh: (itemId: string) => Promise<void>;
  returnToReply?: OpinionReviewOrigin;
  autoPrepare?: AutoPrepareReply;
  onPrepare: ComponentProps<typeof OpinionIssueReplies>["onPrepare"];
  onReviewBasis: ComponentProps<typeof OpinionIssueReplies>["onReviewBasis"];
  onResume?: ComponentProps<typeof OpinionPendingReplyReviews>["onResume"];
  onOpenScope?: () => void;
  onStart?: (itemId: string) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [filter, setView] = useState<"pending" | "ended">("pending");
  const [selectedItemId, setSelectedItemId] = useState(focusedItemId);
  const [evidence, setEvidence] = useState<ReturnType<typeof decodeOpinionFollowUpEvidence> & { draftId: string | null }>();
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const [historicalKey, setHistoricalKey] = useState<string>();
  const replySection = useRef<HTMLElement>(null);
  const historyLaunch = useRef<HTMLButtonElement>(null);
  const detail = useRef<HTMLElement>(null);
  const [action, setAction] = useState<Action>();
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const request = useRef<{ key: string; id: string } | undefined>(undefined);
  const { round } = workspace;
  const view = focusedItemId ? opinionFollowUpEnded(round, focusedItemId) ? "ended" : "pending" : filter;
  const pendingItems = round.items.filter((item) => !opinionFollowUpEnded(round, item.id));
  const endedItems = round.items.filter((item) => opinionFollowUpEnded(round, item.id));
  const visibleItems = view === "pending" ? pendingItems : endedItems;
  const selected = visibleItems.find((item) => item.id === selectedItemId);
  const comment = selected && round.comments.find((entry) => entry.id === selected.commentId);
  const originalQuote = comment?.origin?.externalQuote ?? round.targetReviews.find(row => row.itemId === selected?.id)?.previousTarget.quote ?? selected?.target.quote;
  const originalItemId = comment?.followUp?.originalItemId ?? selected?.id;
  const threadStates = round.wordThreadStates?.filter((entry) => entry.itemId === originalItemId) ?? [];
  const history = round.followUpHistory?.filter((entry) => entry.itemId === selected?.id) ?? [];
  const latest = history.at(-1);
  const itemId = selected?.id;
  useEffect(() => {
    if (!focusedItemId) return;
    detail.current?.focus({ preventScroll: true });
    detail.current?.closest(".focused-follow-up")?.scrollIntoView({ block: "start" });
  }, [focusedItemId]);
  useEffect(() => {
    setFailure("");
    if (!itemId) return;
    const controller = new AbortController();
    void researchRoomApi.kernel(projectId, "workflow_opinions_follow_up_replies",
      { input: { candidateId: workspace.roundCandidateId, itemId } },
      raw => decodeOpinionFollowUpEvidence(raw, itemId, projectId), controller.signal)
      .then(result => { if (!controller.signal.aborted) setEvidence({ ...result, draftId: workspace.draftId }); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setFailure(error && typeof error === "object" && "code" in error
          ? String(error.code) : error instanceof Error ? error.message : "operation_failed");
      });
    return () => { controller.abort(); };
  }, [projectId, workspace.roundCandidateId, workspace.draftId, itemId, retry]);
  const replies = evidence?.replies.filter(reply => !historicalKey || opinionReplyKey(reply) === historicalKey);
  const loaded = evidence?.draftId === workspace.draftId && !failure;
  const openItem = (itemId: string) => {
    if (selectedItemId === itemId) return;
    setSelectedItemId(itemId);
    setHistoricalKey(undefined);
    setEvidence(undefined);
    setMessage("");
  };
  const changeView = (next: "pending" | "ended") => {
    setView(next);
    setHistoricalKey(undefined);
    setSelectedItemId(undefined);
    setEvidence(undefined);
    setMessage("");
  };
  const cancel = () => {
    setAction(undefined);
    setReason("");
    onDirtyChange(false);
    request.current = undefined;
  };
  const save = async () => {
    if (!selected || !action || !workspace.draftId) throw Error("opinion_draft_required");
    const trimmed = reason.trim();
    const body = { candidateId: workspace.candidateId, expectedDraftId: workspace.draftId,
      itemId: selected.id, action, ...(trimmed ? { reason: trimmed } : {}) };
    const key = JSON.stringify(body);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    await onSave({ ...body, requestId: request.current.id });
    const wasEnded = action === "end";
    setMessage(wasEnded ? say("已结束跟进，可在“已结束”中找到此事项。", "Follow-up ended. Find this issue under Ended.") : say("已恢复跟进，此事项已回到待跟进。", "Follow-up resumed. This issue is back in To follow up."));
    setView("pending");
    if (wasEnded && !focusedItemId) { setSelectedItemId(undefined); setEvidence(undefined); }
    cancel();
  };

  return <section className="opinion-follow-up" aria-label={say("事项跟进", "Issue follow-up")}>
    {!focusedItemId && <>
    <h4>{say("事项跟进", "Issue follow-up")}</h4>
    <div className="kernel-actions" role="group" aria-label={say("跟进状态", "Follow-up status")}>
      <Button type="button" aria-pressed={view === "pending"} disabled={busy || Boolean(action)} onClick={() => { changeView("pending"); }}>
        {say("待跟进", "To follow up")} · {pendingItems.length}
      </Button>
      <Button type="button" aria-pressed={view === "ended"} disabled={busy || Boolean(action)} onClick={() => { changeView("ended"); }}>
        {say("已结束", "Ended")} · {endedItems.length}
      </Button>
    </div>
    {visibleItems.length === 0 ? <p>{view === "pending" ? say("没有待跟进事项。", "No issues to follow up.") : say("没有已结束事项。", "No ended issues.")}</p> :
      <ul className="opinion-follow-up-list">{visibleItems.map((item) => <li key={item.id}>
        <Button type="button" variant="quiet" aria-pressed={selectedItemId === item.id} disabled={busy || Boolean(action)} onClick={() => { openItem(item.id); }}>
          {say("打开事项", "Open issue")} · {item.sourceSpan.text}
        </Button>
      </li>)}</ul>}
    </>}
    {message && <p role="status">{message}</p>}
    {selected && <article key={selected.id} ref={detail} tabIndex={-1} className="opinion-follow-up-detail" aria-label={say("事项详情", "Issue details")}>
      <h4>{view === "pending" ? say("待跟进", "To follow up") : say("已结束", "Ended")} · {comment?.author ?? say("当前事项", "Current issue")}</h4>
      <blockquote>{selected.sourceSpan.text}</blockquote>
      {onOpenScope && <Button type="button" variant="quiet" disabled={busy || editsPending || Boolean(action)} onClick={onOpenScope}>
        {say("在意见轮中处理与送审", "Edit and submit in the opinion round")}
      </Button>}
      {originalQuote && <p className="issue-quote"><strong>{comment?.origin?.externalQuote
        ? say("当时圈选的稿件原文", "Original manuscript selection")
        : say("稿件定位原文", "Manuscript passage")}</strong> <q>{originalQuote}</q></p>}
      {comment && comment.text !== selected.sourceSpan.text && <details><summary>{say("查看完整意见", "Read the full comment")}</summary><blockquote>{comment.text}</blockquote></details>}
      {latest && <p><strong>{latest.action === "resume" ? say("最近恢复跟进", "Last resumed") : say("最近结束跟进", "Last ended")}</strong> · {latest.reason ?? say("未填写理由", "No reason given")}</p>}
      {supplementary}
      <OpinionPendingReplyReviews {...{ workspace, projectId, en, busy, run }} itemId={selected.id}
        readOnly={readOnly || editsPending || Boolean(action)} onResume={editsPending || action ? undefined : onResume}
        onRefresh={editsPending || action ? undefined : () => onRefresh(selected.id)} onOpenScope={editsPending || action ? undefined : onOpenScope} />
      <section ref={replySection} tabIndex={-1} aria-label={say("此事项的正式答复", "Adopted replies for this issue")}>
        <h4>{historicalKey ? say("决定当时的正式答复", "Adopted reply at the time of the decision") : say("此事项的正式答复", "Adopted replies for this issue")}</h4>
        {historicalKey && <Button variant="quiet" onClick={() => { setHistoricalKey(undefined); historyLaunch.current?.focus(); }}>{say("返回决定历史", "Back to decision history")}</Button>}
        {failure ? <p role="alert">{say("无法读取正式答复", "Could not read adopted replies")} · {opinionAuthorReasonLabel(failure, en)}
          <Button type="button" variant="quiet" disabled={busy} onClick={() => { setRetry(n => n + 1); }}>{say("重新读取", "Retry")}</Button></p> :
          !loaded ? <p role="status">{say("正在读取正式答复…", "Reading adopted replies…")}</p> : null}
        <div hidden={!loaded}>
          {replies && evidence && <OpinionIssueReplies key={JSON.stringify([selected.id, historicalKey])} allReplies={evidence.replies}
            {...{ replies, workspace, itemId: selected.id, projectId, en, busy, run, onPrepare, onReviewBasis }}
            readOnly={readOnly || editsPending || Boolean(action)}
            {...(onStart && !historicalKey ? { onStart: () => { onStart(selected.id); } } : {})}
            onOpenScope={editsPending || action ? undefined : onOpenScope}
            preferredRevisionId={!historicalKey && returnToReply?.roundCandidateId === workspace.roundCandidateId && returnToReply.itemId === selected.id ? returnToReply.revisionId : undefined}
            preferredResponseId={!historicalKey && returnToReply?.roundCandidateId === workspace.roundCandidateId && returnToReply.itemId === selected.id ? returnToReply.responseId : undefined}
            focusKey={!historicalKey && returnToReply?.roundCandidateId === workspace.roundCandidateId && returnToReply.itemId === selected.id ? `${returnToReply.reviewId}:${returnToReply.revisionId ?? "pending"}` : undefined}
            autoPrepare={!historicalKey && autoPrepare?.itemId === selected.id ? autoPrepare : undefined}
            onRefresh={editsPending || action ? undefined : () => onRefresh(selected.id)}
            onContinue={readOnly || editsPending || action ? undefined : onContinue} />}
          {evidence?.unavailableReplies.map(row => <p key={opinionReplyKey(row)} role="status">
            {say("有一份正式答复无法核验", "An adopted reply could not be verified")} · {opinionAuthorReasonLabel(row.reason, en)}
          </p>)}
          {!!evidence?.unavailableReasons.length && <p role="alert">
            {say("部分答复或依据无法核验，请检查原来源。", "Some replies or evidence could not be verified. Check the original source.")}
            {evidence.unavailableReasons.map(reason => opinionAuthorReasonLabel(reason, en)).join(" · ")}
            <Button variant="quiet" disabled={busy} onClick={() => { setRetry(n => n + 1); }}>{say("重新读取", "Retry")}</Button>
          </p>}
        </div>
      </section>
      <details><summary>{say("事项与轮次编号", "Issue and round IDs")}</summary>
        <p>{selected.id} · {round.roundId}</p>
        <p>{workspace.roundCandidateId} · {workspace.draftId}</p>
      </details>
      {threadStates.length > 0 && <>
        <p>{say("所属 Word 线程的回件状态", "Word return status for this thread")} · {threadStates.at(-1)?.externalState.returned === "resolved" ? say("已解决", "Resolved") : say("未解决", "Open")}</p>
        <OpinionWordThreadStateHistory records={threadStates} en={en} />
      </>}
      {comment?.followUp && <OpinionWordFollowUpHistory projectId={projectId} candidateId={workspace.candidateId} itemId={selected.id} en={en} busy={busy} run={run} />}
      {history.length > 0 && <section aria-label={say("作者跟进决定历史", "Author follow-up decision history")}>
        <h5>{say("作者跟进决定历史", "Author follow-up decision history")}</h5>
        <ol>{history.map((decision, index) => <li key={`${decision.decidedAt}:${index}`}>
          <strong>{decision.action === "end" ? say("结束跟进", "Ended follow-up") : say("恢复跟进", "Resumed follow-up")}</strong> · <time dateTime={decision.decidedAt}>{new Date(decision.decidedAt).toLocaleString(en ? "en" : "zh-CN")}</time>
          {decision.reason && <p>{say("作者理由", "Author's reason")} · {decision.reason}</p>}
          {decision.availableReplies === undefined ? <p>{say("此决定未记录当时的答复版本。", "No reply revision was recorded for this decision.")}</p> :
            !decision.availableReplies.length ? <p>{say("当时没有可查看的正式答复。", "No adopted reply was available at the time.")}</p> :
            decision.availableReplies.map(ref => {
              const key = opinionReplyKey(ref);
              const reason = evidence?.unavailableReplies.find(row => opinionReplyKey(row) === key)?.reason;
              return evidence?.replies.some(reply => opinionReplyKey(reply) === key)
                ? <Button key={key} variant="quiet" onClick={event => {
                  historyLaunch.current = event.currentTarget;
                  setHistoricalKey(key);
                  replySection.current?.focus({ preventScroll: true });
                  replySection.current?.scrollIntoView({ block: "start" });
                }}>{say("查看当时的正式答复", "View adopted reply at the time")} · {ref.revisionId}</Button>
                : <p key={key}>{ref.revisionId}{evidence && ` · ${opinionAuthorReasonLabel(reason ?? "source_missing", en)}`}</p>;
            })}
        </li>)}</ol>
      </section>}
      {editsPending && <p role="status">{say("请先保存或完成本轮其他编辑，再决定是否跟进。", "Save or finish other edits in this round before changing follow-up.")}</p>}
      {!action ? <Button type="button" disabled={busy || readOnly || editsPending || !workspace.draftId || !loaded} onClick={() => { setAction(view === "pending" ? "end" : "resume"); }}>
        {view === "pending" ? say("结束跟进", "End follow-up") : say("恢复跟进", "Resume follow-up")}
      </Button> : <section className="opinion-follow-up-confirm" aria-label={say("确认跟进决定", "Confirm follow-up decision")}>
        <h5>{action === "end" ? say("确认结束以下事项的跟进", "Confirm ending follow-up for this issue") : say("确认恢复以下事项的跟进", "Confirm resuming follow-up for this issue")}</h5>
        <p><code>{selected.id}</code></p><blockquote>{selected.sourceSpan.text}</blockquote>
        <label>{say("理由（可留空）", "Reason (optional)")}<textarea rows={2} maxLength={4096} value={reason} onChange={(event) => { setReason(event.target.value); onDirtyChange(Boolean(event.target.value.trim())); }} /></label>
        <div className="kernel-actions">
          <Button type="button" disabled={busy || readOnly || editsPending} onClick={() => void run(save)}>{action === "end" ? say("确认结束跟进", "Confirm end follow-up") : say("确认恢复跟进", "Confirm resume follow-up")}</Button>
          <Button type="button" disabled={busy} onClick={cancel}>{say("取消", "Cancel")}</Button>
        </div>
      </section>}
    </article>}
  </section>;
}
