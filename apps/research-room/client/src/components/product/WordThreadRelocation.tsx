import { useState } from "react";
import type { WordThreadRelocationDto, WordThreadTransferItemDto } from "../../api/revision-delivery-dto.js";
import { Button } from "../primitives/Button.js";
import { exactTextSelection, type ManuscriptTextSelection } from "./manuscript-edit-selection.js";

export function WordThreadRelocation({ item, en, disabled, onConfirm }: {
  item: WordThreadTransferItemDto; en: boolean; disabled: boolean; onConfirm: (value: WordThreadRelocationDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const source = item.relocationPreview;
  const [selected, setSelected] = useState<ManuscriptTextSelection>();
  if (!source) return null;
  return <section className="manuscript-edit manuscript-edit-card manuscript-edit-stack" aria-label={say("为原批注重新圈选", "Relocate the original Word selection")}>
    <h4>{say("为历史讨论选择新位置", "Choose the new position for the previous discussion")}</h4>
    <div className="manuscript-edit-columns"><article><h5>{say("历史稿件原文", "Earlier manuscript wording")}</h5>
      <blockquote className="manuscript-edit-text">{source.priorText}</blockquote></article>
      <label>{say("在目标稿件中划选确切文字", "Select the exact text in the target manuscript")}<textarea readOnly rows={5} value={source.targetText}
        onSelect={event => { const input = event.currentTarget; setSelected(exactTextSelection(source.targetText, input.selectionStart, input.selectionEnd)); }} /></label>
    </div>
    <dl className="manuscript-edit-facts"><div><dt>{say("原 Word 圈选", "Original Word selection")}</dt><dd className="manuscript-edit-text">{source.quote}</dd></div>
      <div><dt>{say("拟迁移到的新圈选", "Proposed new selection")}</dt><dd className="manuscript-edit-text">{selected?.text ?? (item.status === "ready" ? item.quote : "—")}</dd></div></dl>
    <Button type="button" disabled={disabled || !selected?.text.trim()} onClick={() => {
      if (selected?.text.trim()) onConfirm({ itemId: item.itemId, sourceRevisionId: source.sourceRevisionId, targetRevisionId: source.targetRevisionId,
        blockId: source.blockId, start: selected.start, end: selected.end, quote: selected.text, confirmed: true,
        ...(source.sourceDigest ? { sourceDigest: source.sourceDigest } : {}) });
    }}>{say("确认迁移到此处", "Confirm this new selection")}</Button>
  </section>;
}
