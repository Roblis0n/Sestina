import { useEffect, useRef, useState } from "react";
import { replySegments, type OpinionFollowUpReplyDto } from "../../api/opinions-dto.js";
import { Button } from "../primitives/Button.js";
import { AuthorFact, OverallStatisticsInspector } from "./OpinionAuthorBasisPanel.js";
import type { RevisionDeliveryNavigationDto } from "../../api/revision-delivery-dto.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";

type Say = (zh: string, english: string) => string;

export function OpinionAdoptedReply({ reply, projectId, busy, run, say, evidence }: {
  evidence?: RevisionDeliveryNavigationDto;
  reply: OpinionFollowUpReplyDto;
  projectId: string;
  busy: boolean;
  run: (work: () => Promise<void> | void) => Promise<void>;
  say: Say;
}) {
  const showEvidence = evidence?.view === "basis" && evidence.replyRevisionId === reply.revisionId;
  const attachment = showEvidence && evidence.groupObservations?.itemId === evidence.itemId &&
    evidence.groupObservations.responseId === reply.responseId ? evidence.groupObservations : undefined;
  const segments = replySegments(reply);
  const [start, setStart] = useState<number | undefined>(() =>
    showEvidence && !attachment ? segments.find(segment => segment.bindings.length)?.start : undefined);
  const launch = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const selected = segments.find(segment => segment.start === start);
  useEffect(() => {
    if (start === undefined) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, [start]);
  const close = () => {
    setStart(undefined);
    launch.current?.focus();
    launch.current?.scrollIntoView({ block: "center" });
  };
  return <article className="adopted-reply">
    <p>{say("采纳时间", "Adopted")} · {reply.adoptedAt ? <time dateTime={reply.adoptedAt}>{new Date(reply.adoptedAt).toLocaleString(say("zh-CN", "en"))}</time> : say("未记录", "Not recorded")}</p>
    <p className="reply-hint">{reply.authorClaimBindings?.length
      ? say("点击带下划线的原句，查看这份答复所用的依据。", "Select an underlined passage to see the evidence used for this reply.")
      : say("此答复未记录本事项的句级依据。", "No sentence-level evidence was recorded for this issue in this reply.")}</p>
    <blockquote>{segments.map(segment => !segment.bindings.length ? segment.text :
      <button key={segment.start} className="reply-claim" type="button" aria-expanded={start === segment.start}
        onClick={event => {
          launch.current = event.currentTarget;
          setStart(start === segment.start ? undefined : segment.start);
        }}>{segment.text}</button>)}</blockquote>
    {selected && <section className="reply-evidence" aria-label={say("正式答复的句级依据", "Sentence evidence from the adopted reply")}>
      <div className="kernel-actions">
        <h4 tabIndex={-1} ref={heading}>{say("这句话的研究依据", "Evidence for this passage")}</h4>
        <Button onClick={close}>{say("返回事项", "Back to issue")}</Button>
      </div>
      {selected.bindings.map(binding => {
        const source = reply.authorAssociations?.find(row => row.id === binding.referenceId);
        const issue = reply.authorBasisIssues?.find(row => row.associationId === binding.referenceId);
        return <div key={binding.id}>
          <blockquote>{binding.text}</blockquote>
          {issue || !source ? <p role="alert">{say("原依据无法核验", "Original evidence could not be verified")} · {opinionAuthorReasonLabel(issue?.reason ?? "source_missing", say("zh", "en") === "en")}</p> :
            <AuthorFact fact={source.fact} projectId={projectId} busy={busy} run={run} say={say} openStatistics />}
          <details><summary>{say("作者关联理由", "Why the author linked this evidence")}</summary>
            <p>{binding.author?.reason}</p>{source && <p>{source.reason}</p>}
          </details>
        </div>;
      })}
      <Button variant="quiet" onClick={close}>{say("返回事项", "Back to issue")}</Button>
    </section>}
    {attachment && <section>
      <h4>{say("本次交付所附的分组观测", "Group observations attached to this delivery")} · {attachment.group.group ?? say("缺失分组", "Missing group")}</h4>
      <OverallStatisticsInspector fact={{ kind: "delivery_group", oldSourceRef: attachment.resultRef,
        newSourceRef: attachment.newSourceRef, group: attachment.group }} projectId={projectId} busy={busy} say={say} openStatistics />
    </section>}
    <details><summary>{say("答复来源", "Reply provenance")}</summary>
      <p>{say("正式答复版本", "Adopted reply revision")} · <code>{reply.revisionId}</code></p>
      <p>{say("正式采纳回执", "Adoption receipt")} · <code>{reply.receiptId}</code></p>
      <p>{reply.artifactId} · {reply.responseId}</p>
    </details>
  </article>;
}
