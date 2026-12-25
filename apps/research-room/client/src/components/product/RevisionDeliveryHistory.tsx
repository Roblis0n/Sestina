import { useState } from "react";
import type { RevisionDeliveryEntryDto, RevisionDeliveryNavigationDto, RevisionDeliverySelectionDto } from "../../api/revision-delivery-dto.js";
import type { RevisionDeliveryHistoryDto, RevisionManuscriptVersionDto, RevisionWorkspaceItemDto, RevisionWorkspaceReplyDto } from "../../api/revision-delivery-workspace-dto.js";
import { Button } from "../primitives/Button.js";
import { revisionDate, revisionExcerpt, revisionItemKey, revisionNavigationId, revisionReplyBody } from "./RevisionDeliveryOpinions.js";

export function revisionDeliveryEntries(selection: RevisionDeliverySelectionDto): RevisionDeliveryEntryDto[] {
  if ("entries" in selection) return selection.entries;
  const { replies, matrix, reportIds, groupObservations, overallObservations } = selection;
  return [{ replies, matrix, reportIds, ...(groupObservations ? { groupObservations } : {}), ...(overallObservations ? { overallObservations } : {}) }];
}

function HistoryDetails({ value, version, items, en, onNavigate }: { value: RevisionDeliveryHistoryDto; version?: RevisionManuscriptVersionDto | undefined;
  items: RevisionWorkspaceItemDto[]; en: boolean; onNavigate?: (target: RevisionDeliveryNavigationDto) => void }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const selection = value.selection.revisionDelivery;
  return <div className="revision-delivery-stack">
    {"document" in selection && selection.document.description && <p className="revision-delivery-text">{selection.document.description}</p>}
    <p>{say("目标稿件", "Target manuscript")} {version ? `${version.title} · v${version.version}` : <code>{value.selection.revisionId}</code>}</p>
    <ol>{revisionDeliveryEntries(selection).map(entry => {
      const scope = items.filter(item => item.replies.some(reply => reply.revisionId === entry.replies.revisionId));
      const first = scope[0], reply = first?.replies.find(reply => reply.revisionId === entry.replies.revisionId);
      return <li key={entry.replies.revisionId}>
        <span>{revisionExcerpt(first?.summary, first?.original, revisionReplyBody(reply)) || say("正式答复", "Formal reply")}</span>
        {reply && ` · ${revisionDate(reply.adoptedAt, en)}`}
        <details><summary>{say("答复、矩阵与意见范围", "Reply, matrix and opinion scope")}</summary>
          <p>{say("正式答复", "Formal reply")} <code>{entry.replies.revisionId}</code> · {say("对应矩阵", "Linked matrix")} <code>{entry.matrix.revisionId}</code></p>
          <ul>{scope.map(item => <li key={revisionItemKey(item)}>{revisionExcerpt(item.summary, item.original, item.itemId)}
            {onNavigate && <div className="action-row">
              <Button id={revisionNavigationId("history", "reply", item, entry.replies.revisionId)} type="button" variant="quiet" onClick={() => { onNavigate({ roundCandidateId: item.roundCandidateId,
                itemId: item.itemId, replyRevisionId: entry.replies.revisionId, view: "reply" }); }}>{say("打开当时的正式答复", "Open the delivered formal reply")}</Button>
              <Button id={revisionNavigationId("history", "basis", item, entry.replies.revisionId)} type="button" variant="quiet" onClick={() => { onNavigate({ roundCandidateId: item.roundCandidateId,
                itemId: item.itemId, replyRevisionId: entry.replies.revisionId, view: "basis",
                ...(entry.groupObservations?.itemId === item.itemId ? { groupObservations: entry.groupObservations } : {}) }); }}>{say("打开此答复的依据", "Open evidence for this reply")}</Button>
            </div>}
          </li>)}</ul>
        </details>
      </li>;
    })}</ol>
    <p>{say("交付文件", "Archive")} {value.archivePath} · {value.archiveBytes} B · SHA-256 <code>{value.archiveDigest}</code></p>
    <details><summary>{say("文件清单", "Files")} ({value.files.length})</summary><ul>{value.files.map(file => <li key={file.path}>{file.path} · {file.bytes} B · <code>{file.digest}</code></li>)}</ul></details>
    {value.issues.length > 0 && <ul>{value.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
  </div>;
}

function HistoryDifference({ former, current, items, versions, en }: { former: RevisionDeliveryHistoryDto; current: RevisionDeliveryHistoryDto;
  items: RevisionWorkspaceItemDto[]; versions: RevisionManuscriptVersionDto[]; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const entries = (value: RevisionDeliveryHistoryDto) => revisionDeliveryEntries(value.selection.revisionDelivery);
  const scope = (value: RevisionDeliveryHistoryDto) => {
    const selected = new Set(entries(value).map(entry => entry.replies.revisionId));
    return new Map(items.flatMap(item => {
      const replies = item.replies.filter(reply => selected.has(reply.revisionId));
      return replies.length ? [[revisionItemKey(item), { item, replies }] as const] : [];
    }));
  };
  const oldScope = scope(former), newScope = scope(current);
  const changes = [...new Set([...oldScope.keys(), ...newScope.keys()])].flatMap(key => {
    const before = oldScope.get(key), after = newScope.get(key);
    const differs = before && after && (before.replies.length !== after.replies.length || before.replies.some(reply => !after.replies.some(candidate => candidate.revisionId === reply.revisionId)));
    return !before || !after || differs ? [{ key, before, after, item: before?.item ?? after?.item }] : [];
  });
  const known = new Set(items.flatMap(item => item.replies.map(reply => reply.revisionId)));
  const oldUnresolved = entries(former).filter(entry => !known.has(entry.replies.revisionId) && !entries(current).some(current => current.replies.revisionId === entry.replies.revisionId));
  const newUnresolved = entries(current).filter(entry => !known.has(entry.replies.revisionId) && !entries(former).some(former => former.replies.revisionId === entry.replies.revisionId));
  const replyDetails = (replies: RevisionWorkspaceReplyDto[] | undefined) => replies?.length ? <ul>{replies.map(reply => <li key={reply.revisionId}>
    {revisionDate(reply.adoptedAt, en)} · {revisionExcerpt(revisionReplyBody(reply), reply.original)}
  </li>)}</ul> : <p>{say("没有选入", "No reply selected")}</p>;
  const previous = new Map(former.files.map(file => [file.path, file.digest]));
  const latest = new Map(current.files.map(file => [file.path, file.digest]));
  const changed = [...new Set([...previous.keys(), ...latest.keys()])].filter(path => previous.get(path) !== latest.get(path));
  return <section aria-label={say("历史交付差异", "Delivery history comparison")}>
    <div className="revision-delivery-columns">{[former, current].map(value => {
      const version = versions.find(version => version.revisionId === value.selection.revisionId);
      return <section key={value.historyId}><h4>{value === former ? say("对照交付", "Compared delivery") : say("所查看交付", "Viewed delivery")}</h4>
        <p>{version ? `${version.title} · v${version.version}` : <code>{value.selection.revisionId}</code>} · {revisionDate(value.createdAt, en)}</p>
      </section>;
    })}</div>
    <h4>{say("意见与正式答复的变化", "Changes to opinions and formal replies")}</h4>
    {changes.length > 0 ? <ul className="revision-delivery-stack">{changes.map(({ key, before, after, item }) => <li key={key}>
      <strong>{before && after ? say("答复版本变化", "Reply version changed") : after ? say("新增意见", "Opinion added") : say("移除意见", "Opinion removed")}</strong>
      {" · "}{revisionExcerpt(item?.summary, item?.original, item?.itemId)}
      <div className="revision-delivery-columns"><div><p>{say("对照交付", "Compared delivery")}</p>{replyDetails(before?.replies)}</div>
        <div><p>{say("所查看交付", "Viewed delivery")}</p>{replyDetails(after?.replies)}</div></div>
    </li>)}</ul> : oldUnresolved.length + newUnresolved.length === 0 && <p>{say("两份交付选入的意见与正式答复版本相同。", "Both deliveries select the same opinions and formal reply revisions.")}</p>}
    {oldUnresolved.length + newUnresolved.length > 0 && <details><summary>{say("有变化但当前无法读取的答复", "Changed replies that are currently unavailable")}</summary>
      <ul>{oldUnresolved.map(entry => <li key={entry.replies.revisionId}>{say("移除答复", "Reply removed")} · <code>{entry.replies.revisionId}</code></li>)}
        {newUnresolved.map(entry => <li key={entry.replies.revisionId}>{say("新增答复", "Reply added")} · <code>{entry.replies.revisionId}</code></li>)}</ul>
    </details>}
    <h4>{say("变化的文件", "Changed files")}</h4>
    {changed.length ? <ul>{changed.map(path => <li key={path}>{path} · {!previous.has(path) ? say("新增", "Added") : !latest.has(path) ? say("移除", "Removed") : say("内容变化", "Content changed")}</li>)}</ul>
      : <p>{say("两份交付的文件清单与摘要相同。", "Both deliveries have the same files and digests.")}</p>}
  </section>;
}

export function RevisionDeliveryHistory({ history, versions, items, current, pending, initialFollowUpItemId, onSelect, onArchive, onClear, onRestore, onNavigate, onCollation, onManuscriptHistory, busy, readOnly, en }: {
  history: RevisionDeliveryHistoryDto[]; versions: RevisionManuscriptVersionDto[]; items: RevisionWorkspaceItemDto[]; current: string;
  pending?: { history: RevisionDeliveryHistoryDto; token: string }; onSelect: (historyId: string) => void;
  initialFollowUpItemId?: string;
  onArchive: (operation: "preview" | "register" | "verify" | "relocate", historyId?: string) => void;
  onClear: () => void; onRestore: (history: RevisionDeliveryHistoryDto, mode: boolean | "selected_manuscript") => void;
  onCollation?: (historyId: string) => void;
  onManuscriptHistory?: (draftId: string, historyId: string) => void;
  onNavigate?: (target: RevisionDeliveryNavigationDto) => void; busy: boolean; readOnly: boolean; en: boolean;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [comparedId, setComparedId] = useState("");
  const [followUpKey, setFollowUpKey] = useState(() => {
    const item = items.find(item => item.itemId === initialFollowUpItemId);
    return item ? revisionItemKey(item) : "";
  });
  const selected = history.find(value => value.historyId === current);
  const compared = history.find(value => value.historyId === comparedId && value.historyId !== current);
  const historyName = (value: RevisionDeliveryHistoryDto) => {
    const selection = value.selection.revisionDelivery;
    if ("document" in selection && selection.document.name.trim()) return selection.document.name;
    const filename = value.archivePath.split(/[/\\]/u).at(-1);
    return filename?.trim() ? filename : value.historyId;
  };
  const historyVersion = (value: RevisionDeliveryHistoryDto) => versions.find(version => version.revisionId === value.selection.revisionId);
  const historyLabel = (value: RevisionDeliveryHistoryDto) => {
    const version = historyVersion(value);
    return [historyName(value), version && `v${version.version}`, revisionDate(value.createdAt, en)].filter(Boolean).join(" · ");
  };
  const selection = selected?.selection.revisionDelivery;
  const word = selection?.wordReplies;
  const combinedThreads = word && "threads" in word ? word.threads : undefined;
  const wordRevision = word && "replyRevisionId" in word ? word.replyRevisionId : selection && revisionDeliveryEntries(selection)[0]?.replies.revisionId;
  const previousWordFile = Boolean(selected?.files.some(file => ["带批注答复的研究稿件.docx", "所选稿件（含原批注）.docx", "研究稿件（显示修订与讨论）.docx"].includes(file.path)) &&
    selected.files.some(file => file.path === "返修来源与版本索引.json"));
  const readyIds = selected?.wordReadyItemIds;
  const rootItem = (item: RevisionWorkspaceItemDto) => {
    let root = item;
    const seen = new Set<string>();
    while (root.parentItemId) {
      if (seen.has(root.itemId)) return undefined;
      seen.add(root.itemId);
      const parent = items.find(value => value.itemId === root.parentItemId && value.roundCandidateId === root.roundCandidateId)
        ?? items.find(value => value.itemId === root.parentItemId);
      if (!parent) return undefined;
      root = parent;
    }
    return root.word ? root : undefined;
  };
  const hasWord = readyIds ? readyIds.length > 0 : previousWordFile;
  const wordItems = readyIds ? items.filter(item => item.word && item.parentItemId === null && readyIds.includes(item.itemId))
    : hasWord ? [...new Map(items.filter(item => item.word && item.replies.some(reply => combinedThreads
      ? combinedThreads.some(thread => thread.itemId === item.itemId && thread.replyRevisionId === reply.revisionId)
      : reply.revisionId === wordRevision)).flatMap(item => {
    const root = rootItem(item);
    return root ? [[revisionItemKey(root), root] as const] : [];
  })).values()] : [];
  const followUpItem = wordItems.find(item => revisionItemKey(item) === followUpKey) ?? (wordItems.length === 1 ? wordItems[0] : undefined);
  return <section className="revision-delivery-stack" aria-label={say("交付历史", "Delivery history")}>
    <div className="action-row"><Button type="button" disabled={busy || readOnly} onClick={() => { onArchive("preview"); }}>{say("预览导入已有 ZIP", "Preview existing ZIP import")}</Button></div>
    {pending && <section className="revision-delivery-card revision-delivery-card-body" aria-label={say("待确认导入的交付", "Archive import preview")}>
      <h3>{say("待确认导入", "Confirm import")}</h3><HistoryDetails value={pending.history} version={historyVersion(pending.history)} items={items} en={en} />
      <div className="action-row"><Button type="button" disabled={busy || readOnly} onClick={() => { onArchive("register"); }}>{say("确认加入交付历史", "Confirm addition to delivery history")}</Button>
        <Button type="button" variant="quiet" disabled={busy} onClick={onClear}>{say("取消导入", "Cancel import")}</Button></div>
    </section>}
    {history.length > 0 ? <label>{say("选择历史交付", "Choose a previous delivery")}<select value={selected?.historyId ?? ""} disabled={busy} onChange={event => { onSelect(event.currentTarget.value); }}>
      <option value="">{say("请选择一份交付", "Choose a delivery")}</option>
      {history.map(value => <option key={value.historyId} value={value.historyId}>{historyLabel(value)}</option>)}
    </select></label> : <p>{say("此稿件还没有已登记的交付。", "This manuscript has no registered deliveries.")}</p>}
    {selected && <section className="revision-delivery-card revision-delivery-card-body" aria-label={historyName(selected)}>
      <h3>{historyName(selected)}</h3><p>{revisionDate(selected.createdAt, en)} · {selected.source === "import" ? say("导入", "Imported") : say("导出", "Exported")}</p>
      <HistoryDetails value={selected} version={historyVersion(selected)} items={items} en={en} {...(onNavigate ? { onNavigate } : {})} />
      <div className="action-row">
        <Button type="button" variant="quiet" disabled={busy} onClick={() => { onArchive("verify", selected.historyId); }}>{say("核对交付文件", "Verify archive file")}</Button>
        {onManuscriptHistory && <Button type="button" variant="quiet" disabled={busy} onClick={() => { onManuscriptHistory(selected.selection.draftId, selected.historyId); }}>{say("查看此正式稿及改文记录", "Open the adopted manuscript and its revision history")}</Button>}
        <Button type="button" variant="quiet" disabled={busy || readOnly} onClick={() => { onArchive("relocate", selected.historyId); }}>{say("重新定位文件", "Relocate archive")}</Button>
        <Button type="button" disabled={busy || readOnly} onClick={() => { onRestore(selected, false); }}>{say("恢复为新草稿", "Restore as a new draft")}</Button>
        {!combinedThreads && <Button type="button" variant="quiet" disabled={busy || readOnly || !hasWord} onClick={() => { onRestore(selected, true); }}>{say("用历史 Word 和索引续接", "Continue from this Word file and index")}</Button>}
        {previousWordFile && <Button type="button" variant="quiet" disabled={busy || readOnly} onClick={() => { onRestore(selected, "selected_manuscript"); }}>{say("将此 Word 的历史讨论带到目标稿件", "Carry discussion from this Word file into the target manuscript")}</Button>}
        {onCollation && selected.files.some(file => file.path.endsWith(".docx") && !file.path.startsWith("逐条回复")) &&
          <Button type="button" variant="quiet" disabled={busy} onClick={() => { onCollation(selected.historyId); }}>{say("协作者回件与合稿", "Collaborator returns and merge")}</Button>}
      </div>
      {history.length > 1 && <label>{say("与另一份交付比较", "Compare with another delivery")}<select value={compared?.historyId ?? ""} onChange={event => { setComparedId(event.currentTarget.value); }}>
        <option value="">{say("请选择一份交付", "Choose a delivery")}</option>{history.filter(value => value.historyId !== current).map(value => <option key={value.historyId} value={value.historyId}>{historyLabel(value)}</option>)}
      </select></label>}
      {compared && <HistoryDifference former={compared} current={selected} items={items} versions={versions} en={en} />}
      {onNavigate && hasWord && wordItems.length > 0 && <div className="action-row">
        {wordItems.length > 1 && <label>{say("要接回的 Word 事项", "Word item for collaborator return")}<select value={followUpItem ? revisionItemKey(followUpItem) : ""} onChange={event => { setFollowUpKey(event.currentTarget.value); }}>
          <option value="">{say("选择事项", "Choose an item")}</option>{wordItems.map(item => <option key={revisionItemKey(item)} value={revisionItemKey(item)}>{revisionExcerpt(item.summary, item.original, item.itemId)}</option>)}
        </select></label>}
        <Button type="button" id="revision-delivery-history-return" disabled={busy || readOnly || !followUpItem} onClick={() => {
          if (followUpItem) onNavigate({ view: "follow_up", roundCandidateId: followUpItem.roundCandidateId, itemId: followUpItem.itemId, historyId: selected.historyId });
        }}>{say("从本次交付接回协作者回件", "Import collaborator return for this delivery")}</Button>
      </div>}
    </section>}
  </section>;
}
