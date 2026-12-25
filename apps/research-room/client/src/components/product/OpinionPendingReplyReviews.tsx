import { type OpinionPendingReplyReviewDto, type OpinionWorkspaceDto } from "../../api/opinions-dto.js";
import { Button } from "../primitives/Button.js";
import { OpinionReplyEvidence } from "./OpinionReplyEvidence.js";
import { OpinionReplyTextComparison } from "./OpinionReplyTextComparison.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";

type Run = (work: () => Promise<void> | void) => Promise<void>;

export function OpinionPendingReplyReviews({ workspace, itemId, projectId, en, busy, readOnly, run, onResume, onRefresh, onOpenScope }: {
  workspace: OpinionWorkspaceDto;
  itemId: string;
  projectId: string;
  en: boolean;
  busy: boolean;
  readOnly: boolean;
  run: Run;
  onResume?: (review: OpinionPendingReplyReviewDto, responseId: string, itemId: string) => void;
  onRefresh?: () => Promise<void>;
  onOpenScope?: () => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const pending = (workspace.pendingReplyReviews ?? []).filter(row => row.itemIds.includes(itemId));
  const conflicts = (workspace.pendingReplyReviewConflicts ?? []).filter(row => row.itemIds.includes(itemId));
  const date = (value?: string) => value ? new Date(value).toLocaleString(en ? "en" : "zh-CN") : say("时间未记录", "Time not recorded");
  const scopeSummary = (ids: readonly string[]) => ids.map(id => workspace.round.items.find(item => item.id === id)?.sourceSpan.text ?? id).join("；");
  return <>{conflicts.map(record => <article className="opinion-pending-review" key={record.reviewId}>
    <p role="alert">{say("有一份送审记录的关联无法核对，暂不能继续。", "A submission's relationships cannot be verified, so it cannot be continued yet.")} · {opinionAuthorReasonLabel(record.reason, en)}</p>
    <p>{say("请重新读取；如仍有冲突，可返回意见轮核对范围和依据。", "Reload the issue. If the conflict remains, check its scope and evidence in the opinion round.")}</p>
    <div className="kernel-actions"><Button type="button" disabled={busy || !onRefresh} onClick={() => { if (onRefresh) void run(onRefresh); }}>{say("重新读取事项", "Reload issue")}</Button>
      {onOpenScope && <Button type="button" disabled={busy} onClick={onOpenScope}>{say("返回意见轮核对", "Check the opinion round")}</Button>}</div>
    <details><summary>{say("查看记录编号", "View record identifier")}</summary><p>{record.reviewId}</p></details>
  </article>)}{pending.map(record => {
    const frozen = record.frozenResponses.filter(row => row.itemIds.includes(itemId));
    const resumeId = frozen[0]?.id;
    return <article key={record.reviewId} className="opinion-pending-review">
      <h5>{say("已准备答复，等待确认", "Reply prepared, awaiting confirmation")} · v{record.draftVersion}</h5>
      <p>{record.matchesCurrentDraft ? say("这份 Review 对应当前保存的草稿。", "This Review contains the current saved draft.") : say("送审后草稿已有变化。继续 Review 将查看和决定当时送审的冻结版本。", "The draft changed after submission. Continuing the Review concerns the frozen submitted version.")}</p>
      {record.conflictReasons.length > 0 && <p role="alert">{say("这份 Review 需要重新核对", "This Review needs attention")} · {record.conflictReasons.map(entry => opinionAuthorReasonLabel(entry, en)).join(" · ")}</p>}
      <Button type="button" disabled={busy || readOnly || !record.canContinue || !onResume || !resumeId} onClick={() => { if (resumeId) onResume?.(record, resumeId, itemId); }}>{say("继续上次的 Review", "Continue this Review")}</Button>
      <details><summary>{say("查看本次提交内容", "View submitted content")}</summary>
        <p>{say("本次涉及的意见", "Issues included")} · {scopeSummary(record.itemIds)}</p>
        {frozen.length ? frozen.map(response => {
          const current = workspace.round.responses.find(row => row.id === response.id && row.itemIds.includes(itemId));
          return <section key={response.id}>
            <h5>{say("送审时的答复", "Submitted reply")}</h5><blockquote>{response.text}</blockquote>
            {!current && <p role="status">{say("这条送审答复已不在当前草稿中。", "This submitted reply is absent from the current draft.")}</p>}
            {current && !record.matchesCurrentDraft && <OpinionReplyTextComparison en={en} oldText={response.text} newText={current.text}
              oldLabel={say("送审时的答复", "Submitted reply")} newLabel={say("现在保存的草稿", "Current saved draft")} />}
            {!record.matchesCurrentDraft && <p>{say("下方保留送审时的句级依据关联。", "The sentence evidence links below are those saved at submission.")}</p>}
            <OpinionReplyEvidence response={response} itemId={itemId} associations={record.frozenAuthorAssociations}
              statuses={record.matchesCurrentDraft ? workspace.claimStatuses : undefined} {...{ projectId, en, busy, run }}
              title={say("送审时记录的句级依据", "Sentence evidence recorded at submission")} />
          </section>;
        }) : <p role="alert">{say("无法读取送审时的回复，请重新读取此事项。", "Could not read the submitted reply. Reload this issue.")}</p>}
        <p>{say("本次使用的正式处置矩阵", "Adopted disposition matrix used")} · {record.matrix.draftVersion === undefined ? say("版本未记录", "Version not recorded") : `v${record.matrix.draftVersion}`} · {date(record.matrix.adoptedAt)} · {scopeSummary(record.matrix.itemIds)}</p>
        <details><summary>{say("查看提交记录编号", "View submission identifiers")}</summary><p>{record.reviewId} · {record.candidateId} · {record.draftId} · {record.matrix.revisionId}</p></details>
      </details>
    </article>;
  })}</>;
}
