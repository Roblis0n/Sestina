import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../primitives/Button.js";
import { diffReplyText, type ReplyDiffPiece } from "./opinion-reply-comparison.js";

export function OpinionReplyTextComparison({ oldText, newText, oldLabel, newLabel, en }: {
  oldText: string; newText: string; oldLabel: string; newLabel: string; en: boolean;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [activeChange, setActiveChange] = useState(-1);
  const [detailedDiff, setDetailedDiff] = useState(false);
  const anchors = useRef(new Map<number, HTMLElement>());
  const diff = useMemo(() => diffReplyText(oldText, newText), [oldText, newText]);
  const changes = Array.from({ length: diff.changeCount }, (_, index) => {
    const number = index + 1, pieces = diff.pieces.filter(piece => piece.change === number);
    return { number, removed: pieces.some(piece => piece.kind === "removed") };
  });
  useEffect(() => { setActiveChange(-1); }, [oldText, newText]);
  const jump = (index: number) => {
    const element = anchors.current.get(index + 1);
    if (!element) return;
    setActiveChange(index);
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const renderText = (side: "old" | "new") => {
    const groups: { change?: number; pieces: ReplyDiffPiece[] }[] = [];
    for (const piece of diff.pieces) {
      if (side === "old" && piece.kind === "added" || side === "new" && piece.kind === "removed") continue;
      const last = groups.at(-1);
      if (last && last.change === piece.change) last.pieces.push(piece);
      else groups.push({ ...(piece.change === undefined ? {} : { change: piece.change }), pieces: [piece] });
    }
    return groups.map((group, index) => {
      if (group.change === undefined || !group.pieces.some(piece => piece.kind !== "unchanged"))
        return <span key={index}>{group.pieces.map(piece => piece.text).join("")}</span>;
      const number = group.change, change = changes[number - 1], isAnchor = side === "old" && change?.removed === true || side === "new" && change?.removed !== true;
      return <span key={index} className={`opinion-reply-changed opinion-reply-changed-${side}${detailedDiff ? " is-detailed" : ""}`}
        tabIndex={isAnchor ? -1 : undefined} ref={isAnchor ? element => { if (element) anchors.current.set(number, element); else anchors.current.delete(number); } : undefined}>
        {group.pieces.map((piece, partIndex) => piece.kind === "removed" ? <del key={partIndex}>{piece.text}</del> :
          piece.kind === "added" ? <ins key={partIndex}>{piece.text}</ins> : <span key={partIndex}>{piece.text}</span>)}
      </span>;
    });
  };
  return <>
    {diff.simplified && <p role="status">{say("差异较长，变化区间按整段替换显示；两边正文均完整保留。", "The changed section is too long for a detailed diff, so it is shown as a replacement. Both texts are complete.")}</p>}
    {changes.length > 0 && <div role="group" aria-label={say("跳到文字变化", "Jump to text changes")} className="opinion-reply-changes">
      <Button type="button" variant="quiet" disabled={activeChange <= 0} onClick={() => { jump(activeChange - 1); }}>{say("上一处变化", "Previous change")}</Button>
      <span aria-live="polite">{activeChange < 0 ? say(`共 ${changes.length} 处变化`, `${changes.length} changes`)
        : say(`变化 ${activeChange + 1} / ${changes.length}`, `Change ${activeChange + 1} / ${changes.length}`)}</span>
      <Button type="button" variant="quiet" disabled={activeChange >= changes.length - 1} onClick={() => { jump(activeChange + 1); }}>{say("下一处变化", "Next change")}</Button>
      {!diff.simplified && <Button type="button" variant="quiet" aria-pressed={detailedDiff} onClick={() => { setDetailedDiff(!detailedDiff); }}>{detailedDiff ? say("按短语查看", "View by phrase") : say("显示逐字变化", "Show exact changes")}</Button>}
    </div>}
    <p className="opinion-reply-diff-legend">{!changes.length ? say("两份正文文字一致。", "The two texts are identical.") : diff.simplified
      ? say("浅色区块标记整段替换范围。", "Shading marks the full replacement range.")
      : say("浅色区块表示有变化的短语。切换逐字查看，可区分具体删除与新增的字。", "Shaded passages contain changes. Show exact changes to distinguish the removed and added text.")}</p>
    <div className="opinion-reply-versions">
      <article><h5>{oldLabel}</h5><blockquote className="opinion-reply-text">{renderText("old")}</blockquote></article>
      <article><h5>{newLabel}</h5><blockquote className="opinion-reply-text">{renderText("new")}</blockquote></article>
    </div>
  </>;
}
