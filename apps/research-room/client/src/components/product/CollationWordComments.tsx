import { useEffect, useRef, useState } from "react";
import type { CollationCommentDto } from "../../api/manuscript-collation-dto.js";
import { Button } from "../primitives/Button.js";

type Say = (zh: string, english: string) => string;
const commentStatus: Record<CollationCommentDto["status"], [string, string]> = {
  new: ["新增讨论", "New discussion"], historical: ["原讨论", "Previous discussion"],
  selection_changed: ["消息未变，圈选文字有变化", "Same message, selection changed"],
  changed: ["消息内容、署名或关联有变化", "Message, byline or association changed"],
  unknown: ["来源待核对", "Source needs checking"],
};

function CommentAnchor({ comment, say }: { comment: CollationCommentDto; say: Say }) {
  const anchor = comment.anchor;
  if (!anchor) return null;
  return <details><summary>{say("核对发件、回件和当前作者稿", "Compare sent, returned and current author text")}</summary>
    <dl className="manuscript-edit-facts">
      <div><dt>{say("发件正文", "Sent manuscript text")}</dt><dd className="manuscript-edit-text">{anchor.sentText || "—"}</dd></div>
      <div><dt>{say("返回稿可见正文", "Visible text in the return")}</dt><dd className="manuscript-edit-text">
        {anchor.visibleText.slice(0, anchor.start)}<mark>{anchor.visibleText.slice(anchor.start, anchor.end)}</mark>{anchor.visibleText.slice(anchor.end)}
      </dd></div>
      <div><dt>{say("当前作者稿", "Current author manuscript")}</dt><dd className="manuscript-edit-text">{comment.currentText ?? say("无法核对位置", "Location unverified")}</dd></div>
    </dl>
    {anchor.hasRevisions && <p>{say("这一段仍有 Word 原生修订。圈选按返回稿当前可见的文字显示。", "This paragraph retains Word tracked changes. The selection uses the visible text in the return.")}</p>}
  </details>;
}

function ReturnComment({ comment, returnId, en, busy, readOnly, choicesDirty, onIntake, onOpinion }: {
  comment: CollationCommentDto; returnId: string; en: boolean; busy: boolean; readOnly: boolean; choicesDirty: boolean;
  onIntake: (paragraphId: string, durableId: string) => void; onOpinion?: (candidateId: string, itemId: string) => void;
}) {
  const say: Say = (zh, english) => en ? english : zh;
  const [confirm, setConfirm] = useState(false);
  const { kind, status, paragraphId, durableId, opinionCandidateId, opinionItemId } = comment;
  const linked = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (opinionCandidateId && confirm) linked.current?.focus(); }, [opinionCandidateId, confirm]);
  const canIntake = kind === "root" && status === "new" && comment.anchor && paragraphId && durableId && !opinionCandidateId;
  return <li className="manuscript-edit-stack">
    <p>{kind === "root" ? say("独立根批注", "Independent root comment") : kind === "reply" ? say("线程回复", "Thread reply") : say("批注", "Comment")} · {commentStatus[status][en ? 1 : 0]} · {comment.author || say("署名为空", "No author name")}</p>
    {comment.priorQuote !== undefined && <p className="manuscript-edit-text">{say("发件圈选", "Sent selection")} · {comment.priorQuote}</p>}
    {comment.selection !== undefined && <p className="manuscript-edit-text">{say("回件圈选", "Returned selection")} · {comment.selection}</p>}
    <blockquote className="manuscript-edit-text">{comment.text}</blockquote>
    <CommentAnchor {...{ comment, say }} />
    {paragraphId && <details><summary>{say("查看消息和根线程身份", "Inspect message and thread root identity")}</summary>
      <p>{say("本条", "Message")} · <code>{paragraphId} / {durableId ?? "—"}</code></p>
      <p>{say("线程根", "Thread root")} · <code>{comment.rootParagraphId ?? "—"} / {comment.rootDurableId ?? "—"}</code></p>
    </details>}
    {kind === "reply" && status === "new" && <p>{say("使用交付历史中的「接回 Word 追问」继续原线程。", "Continue the existing thread using “Import Word follow-up” in delivery history.")}</p>}
    {kind === "root" && status === "new" && !comment.anchor && <p role="status">{say("暂时无法核实回件圈选位置。", "The selection in the returned manuscript could not be verified.")}</p>}
    {opinionCandidateId && <div className="action-row">
      <span role="status" ref={linked} tabIndex={-1}>{say("已接入研究意见", "Research opinion linked")}</span>
      {onOpinion && opinionItemId && <Button id={`collation-opinion-${returnId}-${opinionItemId}`} data-opinion-item={opinionItemId} type="button" variant="quiet" disabled={busy || choicesDirty}
        onClick={() => { onOpinion(opinionCandidateId, opinionItemId); }}>{say("打开已接入的意见", "Open the linked opinion")}</Button>}
    </div>}
    {canIntake && !readOnly && (confirm ? <div className="manuscript-edit-stack">
      <p>{say("将这条独立批注及其冻结来源保存为待跟进意见。正文合稿仍可单独决定。", "Save this independent comment and its frozen source as an open research opinion. Manuscript merge decisions remain separate.")}</p>
      <div className="action-row">
        <Button type="button" variant="primary" disabled={busy}
          onClick={() => { onIntake(paragraphId, durableId); }}>{say("确认接入这一条意见", "Confirm this opinion")}</Button>
        <Button type="button" variant="quiet" disabled={busy} onClick={() => { setConfirm(false); }}>{say("取消", "Cancel")}</Button>
      </div>
    </div> : <Button type="button" disabled={busy} onClick={() => { setConfirm(true); }}>{say("接入研究意见", "Link as research opinion")}</Button>)}
  </li>;
}

export function CollationWordComments({ comments, ...props }: {
  comments: CollationCommentDto[]; returnId: string; en: boolean; busy: boolean; readOnly: boolean; choicesDirty: boolean;
  onIntake: (paragraphId: string, durableId: string) => void; onOpinion?: (candidateId: string, itemId: string) => void;
}) {
  if (comments.length === 0) return null;
  return <details><summary>{props.en ? "Word comments and follow-ups" : "Word 批注和追问"} ({comments.length})</summary>
    <ol className="manuscript-edit-stack">{comments.map((comment, index) =>
      <ReturnComment key={`${comment.paragraphId ?? ""}:${comment.durableId ?? ""}:${index}`} {...{ comment, ...props }} />)}</ol>
  </details>;
}
