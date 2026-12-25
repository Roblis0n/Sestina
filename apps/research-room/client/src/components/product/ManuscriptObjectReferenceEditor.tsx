import { useLayoutEffect, useRef, useState } from "react";
import {
  manuscriptObjectReferenceLabel,
  manuscriptObjectReferencePattern,
  manuscriptObjectReferenceToken,
  type ManuscriptNumberedObject,
  type ManuscriptObjectKind,
} from "../../api/manuscript-reference-display.js";
import { Button } from "../primitives/Button.js";

interface ReferenceRange {
  start: number;
  end: number;
  token: string;
  blockId: string;
  kind: ManuscriptObjectKind;
  missing: boolean;
}

function referenceView(text: string, numbering: ReadonlyMap<string, ManuscriptNumberedObject>, language: string) {
  let display = "", offset = 0;
  const ranges: ReferenceRange[] = [];
  for (const match of text.matchAll(manuscriptObjectReferencePattern())) {
    const kind = match[1] as ManuscriptObjectKind, blockId = match[2] ?? "";
    display += text.slice(offset, match.index);
    const label = manuscriptObjectReferenceLabel(numbering, { kind, blockId }, language);
    const start = display.length;
    display += label;
    ranges.push({ start, end: display.length, token: match[0], kind, blockId, missing: numbering.get(blockId)?.kind !== kind });
    offset = match.index + match[0].length;
  }
  display += text.slice(offset);
  return { display, ranges };
}

function serializeSlice(display: string, ranges: readonly ReferenceRange[], start: number, end: number) {
  let result = "", offset = start;
  for (const range of ranges) {
    if (range.start < start || range.end > end) continue;
    result += display.slice(offset, range.start) + range.token;
    offset = range.end;
  }
  return result + display.slice(offset, end);
}

export function ManuscriptObjectReferenceEditor({ value, onChange, numbering, titles, language, en, disabled, canInsert }: {
  value: string;
  onChange: (text: string) => void;
  numbering: ReadonlyMap<string, ManuscriptNumberedObject>;
  titles: ReadonlyMap<string, string>;
  language: string;
  en: boolean;
  disabled: boolean;
  canInsert: boolean;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const editor = useRef<HTMLTextAreaElement>(null);
  const selection = useRef({ start: 0, end: 0 });
  const inputType = useRef("");
  const pendingCaret = useRef<number | null>(null);
  const [chosen, setChosen] = useState<Record<ManuscriptObjectKind, string>>({ table: "", figure: "" });
  const view = referenceView(value, numbering, language);
  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    editor.current?.focus();
    editor.current?.setSelectionRange(caret, caret);
    selection.current = { start: caret, end: caret };
  }, [value]);
  const rememberSelection = () => {
    if (editor.current) selection.current = { start: editor.current.selectionStart, end: editor.current.selectionEnd };
  };
  const edit = (next: string, type: string) => {
    let { start, end } = selection.current;
    if (start === end && type === "deleteContentBackward") start = Math.max(0, start - 1);
    if (start === end && type === "deleteContentForward") end = Math.min(view.display.length, end + 1);
    start = Math.min(start, view.display.length);
    end = Math.min(end, view.display.length);
    let prefix = 0;
    while (prefix < start && prefix < next.length && view.display[prefix] === next[prefix]) prefix++;
    let suffix = 0;
    while (suffix < view.display.length - end && suffix < next.length - prefix &&
      view.display[view.display.length - suffix - 1] === next[next.length - suffix - 1]) suffix++;
    onChange(serializeSlice(view.display, view.ranges, 0, prefix) + next.slice(prefix, next.length - suffix) +
      serializeSlice(view.display, view.ranges, view.display.length - suffix, view.display.length));
  };
  const insert = (kind: ManuscriptObjectKind) => {
    const blockId = chosen[kind], target = numbering.get(blockId);
    if (target?.kind !== kind) return;
    const start = Math.min(selection.current.start, view.display.length), end = Math.min(selection.current.end, view.display.length);
    const caret = start + target.label.length;
    pendingCaret.current = caret;
    onChange(serializeSlice(view.display, view.ranges, 0, start) + manuscriptObjectReferenceToken({ kind, blockId }) +
      serializeSlice(view.display, view.ranges, end, view.display.length));
  };
  return <div className="manuscript-reference-editor">
    <label>{say("作者可编辑文字", "Editable manuscript text")}
      <textarea ref={editor} aria-label={say("作者可编辑文字", "Editable manuscript text")}
        rows={Math.min(16, Math.max(4, Math.ceil(view.display.length / 85)))} value={view.display} disabled={disabled}
        onSelect={rememberSelection} onKeyDown={(event) => { rememberSelection(); inputType.current = event.key === "Backspace" ? "deleteContentBackward" : event.key === "Delete" ? "deleteContentForward" : ""; }} onClick={rememberSelection}
        onBeforeInput={(event) => { rememberSelection(); inputType.current = event.nativeEvent.inputType || ""; }}
        onChange={(event) => { edit(event.currentTarget.value, (event.nativeEvent as InputEvent).inputType || inputType.current); rememberSelection(); }} />
    </label>
    {canInsert && <div className="action-row">
      {(["table", "figure"] as const).map(kind => {
        const isTable = kind === "table";
        const label = isTable ? say("选择要引用的表", "Choose table to cite") : say("选择要引用的图", "Choose figure to cite");
        const choices = [...numbering.values()].filter(target => target.kind === kind);
        return <div key={kind}>
          <label>{label}<select aria-label={label} value={chosen[kind]} disabled={disabled || !choices.length}
            onFocus={rememberSelection} onChange={event => { setChosen(current => ({ ...current, [kind]: event.target.value })); }}>
            <option value="">{say("请选择", "Choose")}</option>
            {choices.map(target => <option key={target.blockId} value={target.blockId}>{target.label}{titles.get(target.blockId) ? ` · ${titles.get(target.blockId)}` : ""}</option>)}
          </select></label>
          <Button type="button" variant="quiet" disabled={disabled || !numbering.has(chosen[kind])} onClick={() => { insert(kind); }}>
            {isTable ? say("引用表", "Cite table") : say("引用图", "Cite figure")}
          </Button>
        </div>;
      })}
    </div>}
    {view.ranges.some(range => range.missing) && <p role="status">{say("引用的表或图已移除，请选择新的目标。", "A cited table or figure has been removed. Choose a new target.")}</p>}
  </div>;
}
