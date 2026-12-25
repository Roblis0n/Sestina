import { useState } from "react";
import type { RevisionWordThreadSelectionDto } from "../../api/revision-delivery-dto.js";
import type { RevisionDeliveryHistoryDto, RevisionWorkspaceItemDto, RevisionWorkspaceReplyDto } from "../../api/revision-delivery-workspace-dto.js";
import { Button } from "../primitives/Button.js";
import { revisionExcerpt, revisionReplyBody } from "./RevisionDeliveryOpinions.js";

interface ThreadOption { reply: RevisionWorkspaceReplyDto; item: RevisionWorkspaceItemDto }
type Say = (zh: string, en: string) => string;

export function historyHasDiscussion(value: RevisionDeliveryHistoryDto) {
  return value.files.some(file => /^(?:带批注答复的研究稿件|所选稿件（含原批注）|研究稿件（显示修订与讨论）)\.docx$/u.test(file.path)) &&
    value.files.some(file => file.path === "返修来源与版本索引.json");
}

function historyName(value: RevisionDeliveryHistoryDto) {
  const selection = value.selection.revisionDelivery;
  if ("document" in selection && selection.document.name.trim()) return selection.document.name;
  return value.archivePath.split(/[\\/]/u).at(-1) ?? value.historyId;
}

function WordThreadSource({ thread, archives, say, onChange, onArchive }: {
  thread: RevisionWordThreadSelectionDto; archives: RevisionDeliveryHistoryDto[]; say: Say;
  onChange: (value: RevisionWordThreadSelectionDto) => void; onArchive: (thread: RevisionWordThreadSelectionDto, historyId: string) => void;
}) {
  const [historyId, setHistoryId] = useState(thread.historyId ?? "");
  const archived = archives.find(value => value.historyId === thread.historyId);
  return <div className="revision-delivery-stack">
    {thread.sourceCandidateId ? <>
      <p>{say("讨论来源", "Thread source")} · {archived ? historyName(archived) : say("已选冻结的历史 Word", "Saved historical Word")}</p>
      <Button type="button" variant="quiet" onClick={() => {
        setHistoryId(""); onChange({ itemId: thread.itemId, replyRevisionId: thread.replyRevisionId });
      }}>{say("改用意见的冻结 Word 来源", "Use the issue’s frozen Word source")}</Button>
    </> : <p>{say("讨论来源 · 意见的冻结 Word 来源。预览时核实圈选和拟追加的正式答复。", "Thread source · the issue’s frozen Word source. Preview verifies the selection and reply to append.")}</p>}
    {archives.length > 0 && <div className="action-row">
      <label>{say("或选择历史交付中的此线程", "Or select this thread from a previous delivery")}
        <select value={historyId} onChange={event => { setHistoryId(event.currentTarget.value); }}>
          <option value="">{say("选择有 Word 讨论的交付", "Choose a delivery with Word discussion")}</option>
          {archives.map(value => <option key={value.historyId} value={value.historyId}>{historyName(value)}</option>)}
        </select>
      </label>
      <Button type="button" variant="quiet" disabled={!historyId || historyId === thread.historyId}
        onClick={() => { onArchive(thread, historyId); }}>{say("设为本线程来源", "Use as this thread’s source")}</Button>
    </div>}
    {thread.relocations?.[0] && <div>
      <p>{say("已确认的新圈选", "Confirmed new selection")}</p><blockquote>{thread.relocations[0].quote}</blockquote>
      <Button type="button" variant="quiet" onClick={() => { const next = { ...thread }; delete next.relocations; onChange(next); }}>{say("撤销此定位", "Clear this relocation")}</Button>
    </div>}
  </div>;
}

const threadKey = (replyRevisionId: string, itemId: string) => JSON.stringify([replyRevisionId, itemId]);

export function RevisionDeliveryWordThreads({ threads, options, history, author, en, onAuthor, onChange, onArchive }: {
  threads: RevisionWordThreadSelectionDto[]; options: ThreadOption[]; history: RevisionDeliveryHistoryDto[]; author: string; en: boolean;
  onAuthor: (value: string) => void; onChange: (value: RevisionWordThreadSelectionDto[]) => void;
  onArchive: (thread: RevisionWordThreadSelectionDto, historyId: string) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [selected, setSelected] = useState("");
  const archives = history.filter(historyHasDiscussion);
  const available = options.filter(({ item }) => !threads.some(thread => thread.itemId === item.itemId));
  const option = available.find(({ reply, item }) => threadKey(reply.revisionId, item.itemId) === selected);
  return <div className="revision-delivery-stack">
    <label>{say("Word 新答复署名", "Author of new Word replies")}<input value={author} maxLength={128} onChange={event => { onAuthor(event.currentTarget.value); }} /></label>
    <div className="action-row">
      <label>{say("从已选正式答复中选择线程", "Choose a thread from selected formal replies")}
        <select value={option ? selected : ""} onChange={event => { setSelected(event.currentTarget.value); }}>
          <option value="">{say("选择意见和正式答复", "Choose an issue and formal reply")}</option>
          {available.map(({ item, reply }) => {
            const key = threadKey(reply.revisionId, item.itemId);
            return <option key={key} value={key}>{revisionExcerpt(item.summary, item.original, item.itemId)} · {revisionExcerpt(revisionReplyBody(reply), reply.revisionId)}</option>;
          })}
        </select>
      </label>
      <Button type="button" disabled={!option} onClick={() => {
        if (option) { onChange([...threads, { itemId: option.item.itemId, replyRevisionId: option.reply.revisionId }]); setSelected(""); }
      }}>{say("添加此 Word 线程", "Add this Word thread")}</Button>
    </div>
    {!options.length && <p>{say("先从整稿意见添加带有 Word 来源的正式答复。", "First select a formal reply with a Word source in Manuscript opinions.")}</p>}
    {threads.length > 0 && <ol className="revision-delivery-stack revision-delivery-selection">{threads.map(thread => {
      const selected = options.find(({ reply, item }) => reply.revisionId === thread.replyRevisionId && item.itemId === thread.itemId);
      const key = threadKey(thread.replyRevisionId, thread.itemId);
      return <li key={key} className="revision-delivery-card revision-delivery-card-body">
        <h5>{selected ? revisionExcerpt(selected.item.summary, selected.item.original, thread.itemId) : say("所选意见或答复暂不可用", "Selected issue or reply unavailable")}</h5>
        <details><summary>{say("所选正式答复", "Selected formal reply")}</summary><blockquote>{selected ? revisionReplyBody(selected.reply) : thread.replyRevisionId}</blockquote>
          <code>{thread.replyRevisionId}</code></details>
        <WordThreadSource {...{ thread, archives, say, onArchive }} onChange={value => {
          onChange(threads.map(part => part === thread ? value : part));
        }} />
        <Button type="button" variant="quiet" onClick={() => { onChange(threads.filter(value => value !== thread)); }}>{say("移除此线程", "Remove this thread")}</Button>
      </li>;
    })}</ol>}
  </div>;
}
