import { useState } from "react";
import type { ManuscriptEditBlockDto, ManuscriptEditPreviewDto, ManuscriptEditReplyDto, ManuscriptWordingReviewDto } from "../../api/manuscript-edit-dto.js";
import { Button } from "../primitives/Button.js";
import { ManuscriptEvidenceDetails, manuscriptText } from "./ManuscriptEditEvidence.js";
import { containingManuscriptSentence, exactTextSelection, replaceManuscriptSelection, type ManuscriptTextSelection } from "./manuscript-edit-selection.js";
import { OpinionReplyTextComparison } from "./OpinionReplyTextComparison.js";

export interface ManuscriptEditorValue { blockId: string; text: string; reason: string; replySentenceIds: string[]; reviews: ManuscriptWordingReviewDto[] }

export function ManuscriptTextEditor({ block, value, reply, en, projectId, preview, readOnly, onChange, locked }: {
  block: ManuscriptEditBlockDto; value: ManuscriptEditorValue; reply: ManuscriptEditReplyDto | null; en: boolean; projectId: string;
  preview?: ManuscriptEditPreviewDto["edits"][number]; readOnly: boolean; onChange: (value: ManuscriptEditorValue) => void; locked?: boolean;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [selection, setSelection] = useState<ManuscriptTextSelection>();
  const [replacement, setReplacement] = useState("");
  const [scope, setScope] = useState<"part" | "all">("all");
  const [openDiff, setOpenDiff] = useState(false);
  const [selectedSentence, setSelectedSentence] = useState<string>();
  const [selectionIssue, setSelectionIssue] = useState(false);
  const before = manuscriptText(block.text, block), after = manuscriptText(value.text, block);
  const hasProtectedReferences = block.references.some(ref => block.text.split(ref.token).length !== value.text.split(ref.token).length);
  const updateText = (text: string) => {
    setSelectedSentence(undefined); setSelectionIssue(false);
    onChange({ ...value, text, reviews: [] });
  };
  const nextPart = selection && replaceManuscriptSelection(value.text, selection, replacement);
  const sentences = preview?.after === value.text ? preview.sentences : [];
  const keyFor = (sentence: ManuscriptTextSelection) => `${sentence.start}:${sentence.end}`;
  const sentence = sentences.find(candidate => keyFor(candidate) === selectedSentence) ?? sentences.find(candidate => candidate.required && !candidate.reviewed) ?? sentences[0];
  const review = sentence && (value.reviews.find(item => keyFor(item) === keyFor(sentence)) ?? { start: sentence.start, end: sentence.end, text: sentence.text, reason: "", evidenceIds: [], confirmed: false });
  const updateReview = (next: ManuscriptWordingReviewDto) => {
    onChange({ ...value, reviews: [...value.reviews.filter(item => keyFor(item) !== keyFor(next)), next] });
  };
  return <section className="manuscript-edit-card manuscript-edit-stack" aria-label={block.sectionTitle}>
    <h3>{block.sectionTitle}</h3>
    {block.originalText !== null && <details open={before !== manuscriptText(block.originalText, block)}>
      <summary>{say("来源版本的原文及复核理由", "Source version wording and review reason")}</summary>
      <blockquote className="manuscript-edit-text">{manuscriptText(block.originalText, block)}</blockquote>
      {block.reviewReason && <p>{block.reviewReason}</p>}
    </details>}
    {block.localText !== undefined && block.localText !== block.text && <details><summary>{say("查看保留的本地草稿在此处的文字", "Inspect the wording in the retained local draft")}</summary>
      <blockquote className="manuscript-edit-text">{manuscriptText(block.localText, block)}</blockquote></details>}
    {before !== after && openDiff ? <OpinionReplyTextComparison oldText={before} newText={after} oldLabel={say("当前正式文字", "Current wording")} newLabel={say("拟修改文字", "Proposed wording")} en={en} />
      : <div className="manuscript-edit-columns"><article><h4>{say("当前稿件文字", "Current manuscript wording")}</h4><blockquote className="manuscript-edit-text">{before}</blockquote></article>
        <article><h4>{say("拟修改文字", "Proposed wording")}</h4><blockquote className="manuscript-edit-text">{after}</blockquote></article></div>}
    {before !== after && <Button variant="quiet" type="button" aria-expanded={openDiff} onClick={() => { setOpenDiff(!openDiff); }}>{openDiff ? say("收起逐处对照", "Hide detailed comparison") : say("展开逐处对照", "Compare changed wording")}</Button>}
    {!locked && <fieldset className="manuscript-edit-stack" disabled={readOnly}>
      <legend>{say("拟修改范围", "Passage to revise")}</legend>
      <div className="manuscript-edit-controls">
        <Button type="button" variant="quiet" aria-pressed={scope === "all"} onClick={() => { setScope("all"); }}>{say("编辑整段", "Edit the paragraph")}</Button>
        <Button type="button" variant="quiet" aria-pressed={scope === "part"} onClick={() => { setScope("part"); }}>{say("圈选局部文字", "Select a passage")}</Button>
      </div>
      {scope === "all" ? <label>{say("拟改写的段落", "Rewritten passage")}
        <textarea rows={5} value={value.text} onChange={event => { updateText(event.currentTarget.value); }} /></label> : <>
          <label>{say("在当前编辑文字中圈选要替换的范围", "Select the exact text to replace in the passage")}
            <textarea readOnly rows={4} value={value.text} onSelect={event => {
              const area = event.currentTarget;
              setSelection(exactTextSelection(value.text, area.selectionStart, area.selectionEnd));
            }} /></label>
          <p>{selection ? manuscriptText(selection.text, block) : say("尚未圈选文字。", "Select some text to replace.")}</p>
          <label>{say("替换为", "Replace it with")}<textarea rows={3} value={replacement} onChange={event => { setReplacement(event.currentTarget.value); }} /></label>
          <Button type="button" disabled={nextPart === undefined} onClick={() => { if (nextPart !== undefined) { updateText(nextPart); setSelection(undefined); setReplacement(""); setScope("all"); } }}>{say("应用这处替换", "Apply this replacement")}</Button>
        </>}
      {!!block.references.length && <p>{say("编辑时保留正文中的图表引用标记。", "Keep the figure and table reference markers within the text.")} {block.references.map(ref => ref.label).join(" · ")}</p>}
      {hasProtectedReferences && <p role="alert">{say("正文引用标记已有变化，请恢复后预览。", "A cross-reference marker has changed. Restore it before previewing.")}</p>}
    </fieldset>}
    <label>{say("本次修改的作者理由", "Author's reason for this edit")}<textarea rows={3} value={value.reason} maxLength={4096} disabled={readOnly} onChange={event => { onChange({ ...value, reason: event.currentTarget.value }); }} /></label>
    {reply && <fieldset className="manuscript-edit-stack" disabled={readOnly}><legend>{say("选用的正式答复原句", "Adopted reply sentences used for this edit")}</legend>
      {reply.sentences.map(item => {
        const evidence = block.evidence.filter(row => item.evidenceIds.includes(row.id)).map(row => row.label);
        return <label key={item.id} className="manuscript-edit-check"><input type="checkbox" checked={value.replySentenceIds.includes(item.id)} onChange={event => {
          onChange({ ...value, replySentenceIds: event.currentTarget.checked ? [...value.replySentenceIds, item.id] : value.replySentenceIds.filter(id => id !== item.id) });
        }} /><span>{item.text}{evidence.length > 0 && <small className="manuscript-edit-basis-label">{say("此句关联的依据", "Evidence linked to this sentence")} · {evidence.join("、")}</small>}</span></label>;
      })}
    </fieldset>}
    {!!block.evidence.length && <section className="manuscript-edit-stack"><h4>{say("可核对的研究依据", "Research evidence to inspect")}</h4>
      {block.evidence.map(evidence => <ManuscriptEvidenceDetails key={evidence.id} {...{ evidence, projectId, en }} />)}
    </section>}
    {block.requiresReview && value.text !== block.text && <section className="manuscript-edit-stack" aria-label={say("拟改措辞依据复核", "Evidence review for proposed wording")}>
      <h4>{say("复核拟改措辞的依据", "Review evidence for the proposed wording")}</h4>
      {sentences.length === 0 ? <p>{say("先预览修订，查看需要作者复核的新句。", "Preview the edits to identify the sentences that need author review.")}</p> : <>
        <label>{say("选择要核对的拟改句子", "Choose a proposed sentence to review")}<select value={sentence ? keyFor(sentence) : ""} onChange={event => { setSelectedSentence(event.currentTarget.value); }}>
          {sentences.map(item => <option key={keyFor(item)} value={keyFor(item)}>{item.required ? item.reviewed || value.reviews.some(review => keyFor(review) === keyFor(item) && review.confirmed) ? say("已复核 · ", "Reviewed · ") : say("待复核 · ", "Review needed · ") : ""}{manuscriptText(item.text, block)}</option>)}
        </select></label>
        <details><summary>{say("在拟改段落中手动圈选", "Manually select wording in the proposed passage")}</summary>
          <label>{say("圈选某一句中的文字以定位该句", "Select text within a sentence to locate it")}<textarea readOnly rows={4} value={value.text} onSelect={event => {
            const area = event.currentTarget, marked = exactTextSelection(value.text, area.selectionStart, area.selectionEnd);
            if (!marked) return;
            const exact = containingManuscriptSentence(sentences, marked);
            setSelectionIssue(!exact);
            if (exact) setSelectedSentence(keyFor(exact));
          }} /></label>
          {selectionIssue && <p role="status">{say("请将圈选范围移到同一句中。", "Keep the selection within one sentence.")}</p>}
        </details>
        {review && <fieldset className="manuscript-edit-stack" disabled={readOnly}>
          <legend>{say("对这段文字的作者判断", "Author's judgment on this wording")}</legend>
          <blockquote className="manuscript-edit-text">{manuscriptText(review.text, block)}</blockquote>
          {block.evidence.map(item => <label key={item.id} className="manuscript-edit-check">
            <input type="checkbox" checked={review.evidenceIds.includes(item.id)} onChange={event => {
              updateReview({ ...review, confirmed: false, evidenceIds: event.currentTarget.checked ? [...review.evidenceIds, item.id] : review.evidenceIds.filter(id => id !== item.id) });
            }} />{item.label} · {item.scope === "direct" ? say("正文依据", "Direct evidence") : say("澄清背景", "Background")}
          </label>)}
          <label>{say("为何这些依据支持这段表述", "Why the selected evidence supports this wording")}<textarea rows={3} maxLength={4096} value={review.reason} onChange={event => { updateReview({ ...review, confirmed: false, reason: event.currentTarget.value }); }} /></label>
          <label className="manuscript-edit-check"><input type="checkbox" checked={review.confirmed} disabled={!review.reason.trim() || !block.evidence.some(item => item.scope === "direct" && review.evidenceIds.includes(item.id))}
            onChange={event => { updateReview({ ...review, confirmed: event.currentTarget.checked }); }} />{say("确认本句的文字范围与上述研究依据", "Confirm this wording and its selected evidence")}</label>
        </fieldset>}
      </>}
    </section>}
  </section>;
}
