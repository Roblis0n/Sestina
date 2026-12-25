import { replySegments, type OpinionAuthorAssociationDto, type OpinionAuthorBasisStateDto, type OpinionAuthorClaimStatusDto, type OpinionClaimBindingDto, type OpinionResponseDto } from "../../api/opinions-dto.js";
import { AuthorFact } from "./OpinionAuthorBasisPanel.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";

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

export function OpinionReplyEvidence({ response, itemId, associations, statuses, projectId, en, busy, run, title }: {
  response: OpinionResponseDto;
  itemId: string;
  associations: readonly OpinionAuthorAssociationDto[];
  statuses?: readonly OpinionAuthorClaimStatusDto[];
  projectId: string;
  en: boolean;
  busy: boolean;
  run: Run;
  title: string;
}) {
  const say: Say = (zh, english) => en ? english : zh;
  const authorBindings = response.claimBindings.filter(binding => binding.kind === "author_basis");
  const currentBindings = authorBindings.filter(binding => associations.some(row => row.id === binding.referenceId && row.itemId === itemId));
  const unknownBindings = authorBindings.filter(binding => !associations.some(row => row.id === binding.referenceId));
  const validRange = (binding: OpinionClaimBindingDto) => binding.start >= 0 && binding.end > binding.start && binding.end <= response.text.length &&
    response.text.slice(binding.start, binding.end) === binding.text;
  const validBindings = currentBindings.filter(validRange);
  const segments = replySegments({ text: response.text, authorClaimBindings: [...validBindings, ...unknownBindings.filter(validRange)] });
  return <section aria-label={title}>
    <h5>{title}</h5>
    {(validBindings.length !== currentBindings.length || unknownBindings.length > 0) && <p role="alert">{say("部分关联的位置或所属事项无法核对，请重新读取并复核。", "Some link positions or issues cannot be checked. Reload and review them.")}</p>}
    {segments.length ? <ol className="opinion-reply-evidence-segments">{segments.map(segment => <li key={segment.start}>
      <blockquote>{segment.text}</blockquote>
      {segment.bindings.filter(binding => validBindings.some(row => row.id === binding.id)).map(binding => {
        const association = associations.find(row => row.id === binding.referenceId && row.itemId === itemId);
        const state = statuses?.find(row => row.responseId === response.id && row.bindingId === binding.id);
        return <div key={binding.id}>
          <p>{say("作者已为这段文字关联依据", "Author linked evidence to this passage")} · {stateLabel(state?.status ?? "unknown", say)}</p>
          {state?.reasons.length ? <p>{state.reasons.map(reason => opinionAuthorReasonLabel(reason, en)).join(" · ")}</p> : null}
          <details><summary>{say("查看关联的原始依据", "View linked source evidence")}</summary>
            {association && state?.status !== "unavailable" ? <AuthorFact fact={association.fact} projectId={projectId} run={run} busy={busy} say={say} openStatistics /> :
              <p role="alert">{say("无法读取或核对该依据。", "This evidence cannot be read or verified.")}</p>}
            <p>{say("作者确认理由", "Author's confirmation reason")} · {binding.author?.reason}</p>
          </details>
        </div>;
      })}
      {segment.bindings.some(binding => unknownBindings.some(row => row.id === binding.id)) && <p role="alert">{say("此段有关联，但无法确认所属事项，请重新读取。", "This passage has a link whose issue cannot be determined. Reload to check.")}</p>}
      {segment.bindings.length === 0 && <p>{say("本事项未记录作者句级依据，仍由作者判断。", "No author sentence evidence is recorded for this issue and passage. It remains the author's judgment.")}</p>}
    </li>)}</ol> : <p>{say("没有正文。", "There is no text.")}</p>}
  </section>;
}
