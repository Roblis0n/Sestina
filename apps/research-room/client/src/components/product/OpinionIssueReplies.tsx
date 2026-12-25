import { useContext, useEffect, useRef, useState, type ComponentProps } from "react";
import { OpinionDeliveryNavigation } from "./opinion-delivery-navigation.js";
import { opinionReplyKey, type OpinionFollowUpReplyDto, type OpinionWorkspaceDto } from "../../api/opinions-dto.js";
import { Button } from "../primitives/Button.js";
import { OpinionAdoptedReply } from "./OpinionAdoptedReply.js";
import { OpinionReplyComparison } from "./OpinionReplyComparison.js";
import { OpinionReplyPreparation } from "./OpinionReplyPreparation.js";
import { OpinionReplyTextComparison } from "./OpinionReplyTextComparison.js";
import { draftAdoption, resolveDraftResponse, type AutoPrepareReply, type FollowUpReplyTarget } from "./opinion-follow-up-editor.js";

export function OpinionIssueReplies({ replies, allReplies, workspace, itemId, projectId, en, busy, readOnly, run, onContinue, onRefresh,
  preferredRevisionId, preferredResponseId, focusKey, autoPrepare, onPrepare, onReviewBasis, onOpenScope, onStart }: {
  replies: OpinionFollowUpReplyDto[];
  allReplies: OpinionFollowUpReplyDto[];
  workspace: OpinionWorkspaceDto;
  itemId: string;
  projectId: string;
  en: boolean;
  busy: boolean;
  readOnly: boolean;
  run: (work: () => Promise<void> | void) => Promise<void>;
  onContinue?: (target: FollowUpReplyTarget) => void;
  onRefresh?: () => Promise<void>;
  preferredRevisionId?: string;
  preferredResponseId?: string;
  focusKey?: string;
  autoPrepare?: AutoPrepareReply;
  onPrepare: ComponentProps<typeof OpinionReplyPreparation>["onPrepare"];
  onReviewBasis: ComponentProps<typeof OpinionReplyPreparation>["onReviewBasis"];
  onOpenScope?: () => void;
  onStart?: () => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const navigation = useContext(OpinionDeliveryNavigation);
  const manuscript = workspace.round.manuscript.structured;
  const target = navigation?.target;
  const requested = target?.roundCandidateId === workspace.roundCandidateId && target.itemId === itemId
    ? target.replyRevisionId : undefined;
  const [adoptedKey, setAdoptedKey] = useState<string>();
  const [draftChoice, setDraftChoice] = useState<string>();
  const [comparison, setComparison] = useState<"draft" | "formal">();
  const [baselineKey, setBaselineKey] = useState<string>();
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusKey) return;
    const frame = requestAnimationFrame(() => {
      container.current?.focus({ preventScroll: true });
      container.current?.scrollIntoView({ block: "start" });
    });
    return () => { cancelAnimationFrame(frame); };
  }, [focusKey]);
  useEffect(() => {
    if (autoPrepare?.itemId === itemId && autoPrepare.draftId === workspace.draftId) setDraftChoice(autoPrepare.responseId);
  }, [autoPrepare, itemId, workspace.draftId]);
  const ordered = [...replies].sort((a, b) => (b.adoptedAt ?? "").localeCompare(a.adoptedAt ?? ""));
  const wanted = preferredRevisionId ?? (replies.length === allReplies.length ? requested : undefined);
  const preferred = wanted ? ordered.find(row => row.revisionId === wanted) : undefined;
  const reply = adoptedKey === undefined ? (wanted ? preferred : ordered[0]) : ordered.find(row => opinionReplyKey(row) === adoptedKey);
  const alternatives = ordered.filter(row => opinionReplyKey(row) !== (reply && opinionReplyKey(reply)));
  const baseline = baselineKey ? alternatives.find(row => opinionReplyKey(row) === baselineKey) : alternatives[0];
  const drafts = workspace.round.responses.filter(row => row.itemIds.includes(itemId));
  const response = resolveDraftResponse(drafts, itemId, draftChoice ?? preferredResponseId ?? reply?.responseId);
  const draftId = workspace.draftId;
  const adoption = response && draftAdoption(allReplies, draftId, response.id);
  const key = reply && opinionReplyKey(reply);
  const edit = response && draftId && onContinue ? (suggestedAssociationId?: string) => {
    onContinue({ projectId, roundCandidateId: workspace.roundCandidateId, draftId, itemId,
      responseId: response.id, adoptedKey: key, suggestedAssociationId });
  } : undefined;
  const showDiff = comparison === "draft" && reply && response;
  const comparingFormal = comparison === "formal" && !!reply && !!baseline;
  const excerpt = (text: string) => text.length > 52 ? text.slice(0, 52) + "…" : text;
  return <div className="issue-replies" ref={container} tabIndex={-1}>
    {wanted && !preferred && adoptedKey === undefined && <p role="alert">{say("无法读取指定答复版本，请核对来源。", "The requested reply revision is unavailable. Check its source.")}</p>}
    {reply && navigation?.revise && <div className="action-row">
      {!readOnly && <Button type="button" disabled={busy} onClick={() => {
        navigation.revise?.({ ...(manuscript ? { manuscriptId: manuscript.manuscriptId } : {}), itemId, replyRevisionId: reply.revisionId, focus: "edit" },
          { roundCandidateId: workspace.roundCandidateId, itemId, replyRevisionId: reply.revisionId, view: "reply" });
      }}>{say("根据此答复修订正文", "Revise the manuscript from this reply")}</Button>}
      <Button type="button" variant="quiet" disabled={busy} onClick={() => {
        navigation.revise?.({ ...(manuscript ? { manuscriptId: manuscript.manuscriptId } : {}), itemId, replyRevisionId: reply.revisionId, focus: "history" },
          { roundCandidateId: workspace.roundCandidateId, itemId, replyRevisionId: reply.revisionId, view: "reply" });
      }}>{say("查看此答复形成的正文修改", "View manuscript edits linked to this reply")}</Button>
    </div>}
    {reply && manuscript && navigation && <Button type="button" disabled={busy}
      onClick={() => { navigation.prepare({ manuscriptId: manuscript.manuscriptId, draftId: manuscript.draftId,
        itemId, replyRevisionId: reply.revisionId, focus: "compose" },
        { roundCandidateId: workspace.roundCandidateId, itemId, replyRevisionId: reply.revisionId, view: "reply" }); }}>
      {say("准备交付这份答复", "Prepare this reply for delivery")}
    </Button>}
    {(replies.length > 1 || !reply && replies.length > 0) && <label>
      {say("选择正式答复", "Choose an adopted reply")}
      <select value={key ?? ""} disabled={busy} onChange={event => {
        setAdoptedKey(event.target.value); setDraftChoice(undefined); setBaselineKey(undefined);
      }}>
        {!reply && <option value="" disabled>{say("请重新选择正式答复", "Choose an adopted reply again")}</option>}
        {ordered.map((entry, index) => <option key={opinionReplyKey(entry)} value={opinionReplyKey(entry)}>
          {index + 1} · {entry.adoptedAt ? new Date(entry.adoptedAt).toLocaleString(en ? "en" : "zh-CN") : say("时间未记录", "Time not recorded")} · {excerpt(entry.text)}
        </option>)}
      </select>
    </label>}
    {drafts.length > 0 && (drafts.length > 1 || !response || (reply && response.id !== reply.responseId)) && <label>
      {say("选择本事项的答复草稿", "Choose a draft for this issue")}
      <select disabled={busy} value={response?.id ?? ""} onChange={event => { setDraftChoice(event.target.value); }}>
        {!response && <option value="" disabled>{say("请选择要处理的草稿", "Choose the draft to work on")}</option>}
        {drafts.map((row, index) => <option key={row.id} value={row.id}>
          {index + 1} · {excerpt(row.text) || say("空白草稿", "Blank draft")}
        </option>)}
      </select>
    </label>}
    {!replies.length && <p>{say("此事项没有可读取的正式答复。", "No adopted reply is available for this issue.")}</p>}
    {!drafts.length && <p>{say("本轮当前草稿中没有关联此事项的回复。", "The current draft has no response for this issue.")}</p>}
    {!drafts.length && draftId && onStart && !readOnly && workspace.round.items.some(item => item.id === itemId) &&
      <Button type="button" variant="primary" disabled={busy} onClick={onStart}>{say("为此项撰写回复", "Write a reply to this issue")}</Button>}
    {reply && drafts.length > 0 && !drafts.some(draft => draft.id === reply.responseId) &&
      <p role="status">{say("这份正式答复在当前草稿中没有同一条回复。可选择本事项的其他回复作对照。", "This adopted response is absent from the current draft. You can compare another response for this issue.")}</p>}
    {response && <div className="kernel-actions">
      {reply && <Button type="button" aria-expanded={Boolean(showDiff)} disabled={busy}
        onClick={() => {
          if (showDiff) setComparison(undefined);
          else void run(async () => { await onRefresh?.(); setComparison("draft"); });
        }}>{showDiff ? say("只看正式答复", "Show adopted reply only") : say("对照当前草稿", "Compare with current draft")}</Button>}
      <Button type="button" variant="primary" disabled={busy || !edit} onClick={() => { edit?.(); }}>
        {say("继续处理", "Continue editing")}
      </Button>
      <span>{say("草稿", "Draft")} v{workspace.round.version} · {response.status === "needs_calibration"
        ? say("待校准", "Needs calibration") : response.status === "verified" ? say("关联事实已核验", "Linked facts verified") : say("作者草稿", "Author draft")}
        {" · "}{adoption === "adopted" ? say("此版已正式采纳", "This version was adopted") : adoption === "unknown"
          ? say("采纳情况待核对", "Adoption unknown") : say("未查到此版的正式采纳记录", "No adoption record found for this version")}</span>
    </div>}
    {reply && reply.responseId === response?.id && <p>{reply.text === response.text
      ? say("当前草稿文字与所选正式答复一致。", "The current draft text matches the selected adopted reply.")
      : say("当前草稿文字与所选正式答复不同。", "The current draft text differs from the selected adopted reply.")}</p>}
    {reply && alternatives.length > 0 && <div className="kernel-actions">
      <Button type="button" aria-expanded={comparingFormal} disabled={busy} onClick={() => { setComparison(comparingFormal ? undefined : "formal"); }}>
        {comparingFormal ? say("收起正式答复对照", "Hide adopted reply comparison") : say("对照另一份正式答复", "Compare adopted replies")}
      </Button>
    </div>}
    {comparingFormal && <section className="opinion-reply-comparison" aria-label={say("正式答复版本对照", "Compare adopted reply versions")}>
      {alternatives.length > 1 && <label>{say("选择对照的正式答复", "Choose an adopted reply to compare")}
        <select value={opinionReplyKey(baseline)} onChange={event => { setBaselineKey(event.target.value); }}>
          {alternatives.map(entry => <option key={opinionReplyKey(entry)} value={opinionReplyKey(entry)}>{entry.adoptedAt ? new Date(entry.adoptedAt).toLocaleString(en ? "en" : "zh-CN") : say("时间未记录", "Time not recorded")} · {excerpt(entry.text)}</option>)}
        </select>
      </label>}
      <OpinionReplyTextComparison en={en} oldText={baseline.text} newText={reply.text}
        oldLabel={say("对照的正式答复", "Comparison adopted reply")} newLabel={say("当前选中的正式答复", "Selected adopted reply")} />
      <div className="opinion-reply-versions">
        <article><h5>{say("对照答复的依据", "Evidence for the comparison reply")}</h5>
          <OpinionAdoptedReply key={opinionReplyKey(baseline)} reply={baseline} {...{ projectId, busy, run, say }} />
        </article>
        <article><h5>{say("所选答复的依据", "Evidence for the selected reply")}</h5>
          <OpinionAdoptedReply key={opinionReplyKey(reply)} {...{ reply, projectId, busy, run, say }} />
        </article>
      </div>
    </section>}
    {!comparingFormal && (showDiff
      ? <OpinionReplyComparison key={JSON.stringify([key, response.id, draftId])} {...{ reply, response, projectId, workspace, itemId, en, busy, run }}
          onContinue={edit} />
      : reply ? <OpinionAdoptedReply key={key} {...(requested === reply.revisionId && target?.view === "basis" ? { evidence: target } : {})} {...{ reply, projectId, busy, run, say }} />
      : response && <blockquote>{response.text}</blockquote>)}
    {response && <OpinionReplyPreparation key={JSON.stringify([response.id, draftId])} reply={ordered.find(entry => entry.responseId === response.id)} alreadyAdopted={adoption === "adopted"}
      autoOpenKey={autoPrepare?.itemId === itemId && autoPrepare.responseId === response.id && autoPrepare.draftId === draftId ? autoPrepare.request : undefined}
      {...{ workspace, response, itemId, projectId, en, busy, readOnly, run, onRefresh, onPrepare, onReviewBasis, onOpenScope }} />}
  </div>;
}
