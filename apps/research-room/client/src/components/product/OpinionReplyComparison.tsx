import { type OpinionAuthorBasisStateDto, type OpinionClaimBindingDto, type OpinionFollowUpReplyDto, type OpinionResponseDto, type OpinionWorkspaceDto } from "../../api/opinions-dto.js";
import { Button } from "../primitives/Button.js";
import { AuthorFact } from "./OpinionAuthorBasisPanel.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";
import { classifyAdoptedBinding, classifyDraftProvenance } from "./opinion-reply-comparison.js";
import { OpinionReplyTextComparison } from "./OpinionReplyTextComparison.js";
import { OpinionReplyEvidence } from "./OpinionReplyEvidence.js";

type Say = (zh: string, english: string) => string;
type Run = (work: () => Promise<void> | void) => Promise<void>;

function stateLabel(state: OpinionAuthorBasisStateDto | "unknown", say: Say) {
  switch (state) {
    case "current": return say("当前关联有效", "The link is current");
    case "historical": return say("按历史事实保留", "Retained as a historical fact");
    case "needs_review": return say("关联需要复核", "Link needs review");
    case "unavailable": return say("来源不可读取", "Source unavailable");
    case "unknown": return say("关联状态未知", "Link status unknown");
  }
}

function bindingLocation(reply: OpinionFollowUpReplyDto, response: OpinionResponseDto, binding: OpinionClaimBindingDto,
  workspace: OpinionWorkspaceDto, say: Say) {
  const location = classifyAdoptedBinding(reply, response, binding, workspace);
  switch (location.location) {
    case "history": return say("原绑定已进入当前草稿的历史。", "The original link is in the current draft's history.");
    case "missing": return say("当前草稿中未找到原绑定，请核对历史。", "The original link was not found in the current draft. Check the history.");
    case "different_response": return say("原绑定属于所选正式答复，当前是另一条回复。", "The original link belongs to the selected adopted reply. This is a different response.");
    case "conflict": return say("绑定记录不一致，请重新读取后复核。", "The link records disagree. Reload and review them.");
    case "current": return `${say("原绑定仍记录在当前草稿中", "The original link is retained in the current draft")} · ${stateLabel(location.status, say)}。`;
  }
}

export function OpinionReplyComparison({ reply, response, workspace, itemId, projectId, en, busy, run, onContinue }: {
  reply: OpinionFollowUpReplyDto;
  response: OpinionResponseDto;
  workspace: OpinionWorkspaceDto;
  itemId: string;
  projectId: string;
  en: boolean;
  busy: boolean;
  run: Run;
  onContinue?: (associationId?: string) => void;
}) {
  const say: Say = (zh, english) => en ? english : zh;
  const provenance = classifyDraftProvenance(reply, workspace.draftId);
  const formalBindings = reply.authorClaimBindings ?? [];
  const historyBindings = (response.bindingHistory ?? []).filter(binding => binding.kind === "author_basis");
  const historicalSources = [...(workspace.round.authorAssociations ?? []), ...(workspace.round.authorAssociationHistory ?? []), ...(reply.authorAssociations ?? [])];
  const relatedHistory = historyBindings.filter(binding => historicalSources.some(row => row.id === binding.referenceId && row.itemId === itemId));
  const unknownHistory = historyBindings.filter(binding => !historicalSources.some(row => row.id === binding.referenceId));
  if (!response.itemIds.includes(itemId)) return <p role="alert">{say("当前回复不属于此事项，无法安全对照。请重新选择回复。", "This response does not belong to the issue. Select a response again.")}</p>;
  return <section className="opinion-reply-comparison" aria-label={say("正式答复与当前草稿对照", "Compare adopted reply and current draft")}>
    <h4>{say("正式答复与当前草稿对照", "Compare adopted reply and current draft")}</h4>
    {provenance === "same" && reply.responseId === response.id && reply.text !== response.text && <p role="alert">{say("同一草稿版本的文字记录不一致，请重新读取后核对。", "Texts for the same draft version disagree. Reload and check.")}</p>}
    {reply.responseId !== response.id && <p role="status">{say("所选正式答复与当前草稿是不同的回复记录，以下只比较文字。", "The selected adopted reply and current draft are different response records. Only their text is compared.")}</p>}
    <OpinionReplyTextComparison oldText={reply.text} newText={response.text} en={en}
      oldLabel={say("已采纳的正式答复", "Adopted reply")} newLabel={say("当前答复草稿", "Current response draft")} />
    <section aria-label={say("正式答复原有的句级依据", "Original sentence evidence in adopted reply")}>
      <h5>{say("正式答复原有的句级依据", "Original sentence evidence in adopted reply")}</h5>
      {formalBindings.length ? formalBindings.map(binding => {
        const association = reply.authorAssociations?.find(row => row.id === binding.referenceId && row.itemId === itemId);
        const issue = reply.authorBasisIssues?.find(row => row.associationId === binding.referenceId);
        return <article key={binding.id} className="opinion-reply-evidence">
          <p>{say("当时关联的文字", "Previously linked text")}</p><blockquote>{binding.text}</blockquote>
          <p>{bindingLocation(reply, response, binding, workspace, say)}</p>
          <details><summary>{say("查看原依据和作者理由", "View original evidence and author reason")}</summary>
            {issue || !association ? <p role="alert">{say("原依据无法核验", "Original evidence could not be verified")} · {opinionAuthorReasonLabel(issue?.reason ?? "source_missing", en)}</p> :
              <><AuthorFact fact={association.fact} projectId={projectId} run={run} busy={busy} say={say} openStatistics />
                <p>{say("作者当时的关联理由", "Author's reason for the original link")} · {binding.author?.reason}</p>
                <p>{say("这项依据关联意见的理由", "Reason this evidence was linked to the issue")} · {association.reason}</p>
                {onContinue && <Button type="button" variant="quiet" disabled={busy} onClick={() => { onContinue(association.id); }}>{say("用此依据继续处理草稿", "Continue the draft using this evidence")}</Button>}
              </>}
          </details>
        </article>;
      }) : <p>{say("这份正式答复没有记录此事项的作者句级依据。", "This adopted reply records no author sentence evidence for this issue.")}</p>}
    </section>
    <OpinionReplyEvidence {...{ response, itemId, projectId, en, busy, run }}
      associations={workspace.round.authorAssociations ?? []} statuses={workspace.claimStatuses}
      title={say("当前草稿的句级依据", "Sentence evidence in current draft")} />
    <section>
      {(relatedHistory.length > 0 || unknownHistory.length > 0) && <details><summary>{say("查看当前草稿的历史绑定", "View historical links in the current draft")}</summary>
        {relatedHistory.map((binding, index) => <article key={`${binding.id}:${index}`}><blockquote>{binding.text}</blockquote><p>{binding.author?.reason}</p></article>)}
        {unknownHistory.length > 0 && <p role="alert">{say("部分历史绑定无法确认所属事项，请重新读取。", "Some historical links cannot be attributed to an issue. Reload to check.")}</p>}
      </details>}
    </section>
    <section aria-label={say("草稿仍需处理的事项", "What needs attention in the draft")}>
      <h5>{say("草稿仍需处理的事项", "What needs attention in the draft")}</h5>
      <p>{response.status === "needs_calibration" ? say("草稿标记为待校准。请由作者判断文字和依据；这一标记本身不阻止送审，仍须检查实际过期原因和矩阵。", "The draft is marked as needing calibration. The author judges the wording and evidence. This label alone does not block Review; actual stale reasons and the matrix still need checking.") :
        response.status === "draft" ? say("当前仍为草稿。请核对正文和依据。", "This remains a draft. Review the text and evidence.") :
          say("校准状态为已核对。科学解释仍由作者判断。", "Calibration is recorded as verified. The scientific interpretation remains the author's judgment.")}</p>
      {response.staleReasons.length > 0 && <ul>{response.staleReasons.map((reason, index) => <li key={`${reason}:${index}`}>{opinionAuthorReasonLabel(reason, en)}</li>)}</ul>}
      <p>{say("句级关联、正式采纳和事项跟进是分别记录的。", "Sentence links, formal adoption and issue follow-up are recorded separately.")}</p>
      {onContinue && <Button type="button" disabled={busy} onClick={() => { onContinue(); }}>{say("继续处理当前草稿", "Continue working on the draft")}</Button>}
    </section>
    <details><summary>{say("版本详情", "Version details")}</summary><p>{say("正式答复修订", "Adopted reply revision")} · {reply.revisionId}</p><p>{say("正式采纳所用草稿", "Draft used for adoption")} · {reply.draftCandidateId ?? say("未知", "Unknown")}</p><p>{say("当前草稿", "Current draft")} · {workspace.draftId ?? say("未知", "Unknown")}</p></details>
  </section>;
}
