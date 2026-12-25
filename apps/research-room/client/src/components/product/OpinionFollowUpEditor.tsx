import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Button } from "../primitives/Button.js";
import { OpinionAuthorClaim, type OpinionReplySelection } from "./OpinionAuthorBasisPanel.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";
import { replyTextSelection } from "./opinion-follow-up-editor.js";

type ClaimProps = ComponentProps<typeof OpinionAuthorClaim>;

export function OpinionFollowUpEditor({ question, error, onReturn, onEdit, onSaveText, onReload, onPrepare, newDraft, ...claim }: ClaimProps & {
  question: string;
  error: string;
  onReturn: () => void;
  onEdit: (text: string) => void;
  onSaveText: () => Promise<void>;
  onReload: () => void;
  onPrepare?: () => void;
  newDraft?: boolean;
}) {
  const { en, workspace, response, editorDirty, busy, readOnly, run } = claim;
  const say = (zh: string, english: string) => en ? english : zh;
  const heading = useRef<HTMLElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const problem = useRef<HTMLParagraphElement>(null);
  const [selection, setSelection] = useState<OpinionReplySelection>();
  const [showSentences, setShowSentences] = useState(false);
  useEffect(() => {
    editor.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, []);
  useEffect(() => {
    if (!error) return;
    setSelection(undefined);
    problem.current?.focus({ preventScroll: true });
    problem.current?.scrollIntoView({ block: "center" });
  }, [error]);
  const sentences = showSentences && !editorDirty
    ? [...new Intl.Segmenter(en ? "en" : "zh", { granularity: "sentence" }).segment(response.text)]
    : [];
  return <section className="follow-up-editor" ref={heading} aria-label={say("处理当前答复草稿", "Edit current reply draft")}>
    <div className="kernel-actions">
      <Button type="button" disabled={busy} onClick={onReturn}>{say("返回原事项", "Back to issue")}</Button>
      <span>{say("当前答复草稿", "Current response draft")} v{workspace.round.version}</span>
      <Button type="button" disabled={busy} variant="quiet" onClick={onReload}>{say("重新读取最新草稿", "Reload latest draft")}</Button>
    </div>
    <h4>{question}</h4>
    {error && <p role="alert" className="error-message" tabIndex={-1} ref={problem}>{error}</p>}
    <label>{say("编辑答复或选中需要依据的文字", "Edit the response or select the passage to support")}
      <textarea ref={editor} rows={4} value={response.text} readOnly={readOnly || busy}
        onSelect={event => { setSelection(replyTextSelection(response.text, event.currentTarget)); }}
        onChange={event => { setSelection(undefined); setShowSentences(false); onEdit(event.currentTarget.value); }} />
    </label>
    {editorDirty
      ? <div className="kernel-actions">
          <Button type="button" variant="primary" disabled={busy || readOnly || newDraft && !response.text.trim()} onClick={() => void run(onSaveText)}>
            {say("保存回复草稿", "Save response draft")}
          </Button>
          <span>{newDraft ? say("填写并保存回复后，即可为选中的句子关联研究依据。", "Write and save this response to link research evidence to selected sentences.")
            : say("文字已修改。保存后请重新选择要关联的文字。", "The text has changed. Save it, then select the passage again.")}</span>
        </div>
      : <Button type="button" variant="quiet" disabled={busy || !response.text} aria-expanded={showSentences}
          onClick={() => { setShowSentences(!showSentences); }}>
          {showSentences ? say("收起分句", "Hide sentences") : say("按句选择", "Select by sentence")}
        </Button>}
    {sentences.length > 0 && <ol className="reply-sentences">{sentences.map(({ segment, index }) => {
      const start = index + segment.length - segment.trimStart().length;
      const text = segment.trim();
      if (!text) return null;
      return <li key={index}>
        <Button type="button" variant="quiet" disabled={busy || readOnly} onClick={() => {
          const field = editor.current;
          if (field?.value !== response.text) return;
          field.focus();
          field.setSelectionRange(start, start + text.length);
          setSelection(replyTextSelection(response.text, field));
          setShowSentences(false);
        }}>{text}</Button>
      </li>;
    })}</ol>}
    {response.staleReasons.length > 0 && <p className="reply-status">
      {say("仍需复核", "Review needed")} · {response.staleReasons.map(reason => opinionAuthorReasonLabel(reason, en)).join(" · ")}
    </p>}
    <OpinionAuthorClaim {...claim} selection={editorDirty ? undefined : selection} />
    {onPrepare && <div className="kernel-actions">
      <Button type="button" variant="primary" disabled={busy || readOnly || editorDirty} onClick={onPrepare}>{say("准备正式答复", "Prepare formal reply")}</Button>
      {editorDirty && <span>{say("先保存修改，再准备正式答复。", "Save the changes before preparing the formal reply.")}</span>}
    </div>}
    <Button type="button" variant="quiet" disabled={busy} onClick={onReturn}>{say("返回原事项", "Back to issue")}</Button>
  </section>;
}
