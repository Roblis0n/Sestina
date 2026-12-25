import { useState } from "react";
import type { ManuscriptHandoffPreviewDto } from "../../api/manuscript-dto.js";
import type { MultiRevisionDeliverySelectionDto, RevisionDeliveryDocumentDto, RevisionDeliveryEntryDto, RevisionDeliveryNavigationDto, RevisionWordThreadSelectionDto, WordThreadRelocationDto } from "../../api/revision-delivery-dto.js";
import type { RevisionDeliveryHistoryDto } from "../../api/revision-delivery-workspace-dto.js";
import { RevisionDeliveryWordThreads } from "./RevisionDeliveryWordThreads.js";
import type { RevisionDeliveryDraftDto, RevisionManuscriptVersionDto, RevisionWorkspaceItemDto, RevisionWorkspaceReplyDto } from "../../api/revision-delivery-workspace-dto.js";
import { Button } from "../primitives/Button.js";
import { RevisionFigureObservationsSelection } from "./RevisionFigureObservationsSelection.js";
import { RevisionGroupObservationsSelection } from "./RevisionGroupObservationsSelection.js";
import { revisionDate, revisionExcerpt, revisionNavigationId, revisionReplyBody, revisionRoundTitle } from "./RevisionDeliveryOpinions.js";
import { TrackedManuscriptOptions } from "./TrackedManuscriptOptions.js";

export interface RevisionWordSettings {
  mode: "none" | "original" | "append" | "selected_manuscript" | "combined";
  author: string;
  replyRevisionId: string;
  source?: { sourceCandidateId: string; indexCandidateId: string; indexDigest: string; historyId?: string };
  relocations?: WordThreadRelocationDto[];
  threads?: RevisionWordThreadSelectionDto[];
}

interface ComposeSelection { revision: RevisionManuscriptVersionDto | undefined; delivery: MultiRevisionDeliverySelectionDto; word: RevisionWordSettings }

function DocumentOptions({ value, onChange, en }: { value: RevisionDeliveryDocumentDto; onChange: (value: RevisionDeliveryDocumentDto) => void; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const toggles = {
    includeLocation: say("显示稿件位置", "Show manuscript locations"), includeEvidence: say("显示答复依据", "Show reply evidence"),
    includeAttachments: say("显示附件说明", "Show attachment descriptions"), includeHistory: say("在逐条回复中保留此前完整对话", "Include full preceding conversations in the response letter"),
    docx: say("附上逐条回复 Word", "Include response letter Word"),
    pdf: say("附上逐条回复 PDF", "Include response letter PDF"),
  };
  return <fieldset className="revision-delivery-options"><legend>{say("交付与逐条回复设置", "Delivery and response letter settings")}</legend>
    <div className="revision-delivery-columns">
      <label>{say("交付草稿名称", "Delivery draft name")}<input value={value.name} maxLength={128} onChange={event => { onChange({ ...value, name: event.currentTarget.value }); }} /></label>
      <label>{say("逐条回复标题", "Response letter title")}<input value={value.title} maxLength={256} onChange={event => { onChange({ ...value, title: event.currentTarget.value }); }} /></label>
      <label>{say("交付说明", "Delivery description")}<textarea rows={2} value={value.description} maxLength={4000} onChange={event => { onChange({ ...value, description: event.currentTarget.value }); }} /></label>
      <label>{say("逐条回复前言", "Response letter preface")}<textarea rows={2} value={value.preface} maxLength={8000} onChange={event => { onChange({ ...value, preface: event.currentTarget.value }); }} /></label>
    </div>
    <label>{say("逐条回复分组方式", "Response letter grouping")}<select value={value.groupBy} onChange={event => { onChange({ ...value, groupBy: event.currentTarget.value as RevisionDeliveryDocumentDto["groupBy"] }); }}>
      <option value="none">{say("按所选顺序", "Selected order")}</option><option value="round">{say("按意见轮次分组", "Group by opinion round")}</option><option value="source">{say("按意见来源分组", "Group by source")}</option>
    </select></label>
    <div className="revision-delivery-controls">{(Object.keys(toggles) as (keyof typeof toggles)[]).map(key => <label key={key} className="revision-delivery-check">
      <input type="checkbox" checked={Boolean(value[key])} onChange={event => { onChange({ ...value, [key]: event.currentTarget.checked }); }} />{toggles[key]}
    </label>)}</div>
  </fieldset>;
}

function SelectedEntry({ entry, reply, items, projectId, en, reports, index, count, locked, onChange, onRemove, onMove, onNavigate }: {
  entry: RevisionDeliveryEntryDto; reply: RevisionWorkspaceReplyDto | undefined; items: RevisionWorkspaceItemDto[]; projectId: string; en: boolean;
  reports: NonNullable<ManuscriptHandoffPreviewDto["revisionDelivery"]>["reports"]; index: number; count: number; locked: boolean;
  onChange: (entry: RevisionDeliveryEntryDto) => void; onRemove: () => void; onMove: (delta: -1 | 1) => void;
  onNavigate?: (target: RevisionDeliveryNavigationDto) => void;
}) {
  const [selectObservations, setSelectObservations] = useState(false);
  const say = (zh: string, english: string) => en ? english : zh;
  const itemMap = new Map(items.map(item => [item.itemId, item]));
  const fullItemIds = reply?.itemIds ?? [];
  const foundReports = new Set(reports.map(report => report.reportId));
  const claims = reply?.overallObservationClaims ?? [];
  const savedOverall = entry.overallObservations;
  const unitClaims = reply?.unitsObservationClaims ?? [];
  const savedUnits = entry.unitsObservations;
  const first = items[0];
  const body = revisionReplyBody(reply);
  return <li className="revision-delivery-card revision-delivery-card-body" data-reply-revision={entry.replies.revisionId}>
    <h4>{revisionExcerpt(first?.summary, first?.original, body) || say("正式答复", "Formal reply")}</h4>
    <p>{[revisionRoundTitle(first?.roundTitle, en), reply && revisionDate(reply.adoptedAt, en)].filter(Boolean).join(" · ")}</p>
    {body && <p className="revision-delivery-text">{revisionExcerpt(body)}</p>}
    <details><summary>{say("正式答复和关联矩阵的版本", "Formal reply and linked matrix versions")}</summary>
      <p>{say("正式答复", "Formal reply")} <code>{entry.replies.revisionId}</code> · {say("采纳回执", "Adoption receipt")} <code>{entry.replies.receiptId}</code></p>
      <p>{say("对应矩阵", "Linked matrix")} <code>{entry.matrix.revisionId}</code> · {say("采纳回执", "Adoption receipt")} <code>{entry.matrix.receiptId}</code></p>
    </details>
    {reply ? <details><summary>{say("整份正式答复所覆盖的事项", "Full formal reply scope")} ({fullItemIds.length})</summary><ul>{fullItemIds.map(itemId => {
      const item = itemMap.get(itemId);
      return <li key={itemId}>{revisionExcerpt(item?.summary, item?.original, itemId)}
        {item && onNavigate && <Button id={revisionNavigationId("compose", "reply", item, reply.revisionId)} type="button" variant="quiet" onClick={() => { onNavigate({ roundCandidateId: item.roundCandidateId, itemId, replyRevisionId: reply.revisionId, view: "reply" }); }}>{say("查看答复", "Open reply")}</Button>}
      </li>;
    })}</ul></details> : <p role="status">{say("当前目录没有读取到此确切版本，已保留选择。", "This exact revision is unavailable in the current catalog. The selection is retained.")}</p>}
    {!locked && <><div className="action-row">
      <Button type="button" variant="quiet" aria-label={say(`上移第 ${index + 1} 份答复`, `Move reply ${index + 1} up`)} disabled={!index} onClick={() => { onMove(-1); }}>{say("上移", "Move up")}</Button>
      <Button type="button" variant="quiet" aria-label={say(`下移第 ${index + 1} 份答复`, `Move reply ${index + 1} down`)} disabled={index + 1 === count} onClick={() => { onMove(1); }}>{say("下移", "Move down")}</Button>
      <Button type="button" variant="quiet" onClick={onRemove}>{say("从交付草稿移除", "Remove from delivery draft")}</Button>
    </div>
    {reports.length > 0 && <fieldset><legend>{say("附上此答复实际引用的复现报告", "Attach reproduction reports cited by this reply")}</legend>
      {reports.map(report => <label key={report.reportId} className="revision-delivery-check"><input type="checkbox" checked={entry.reportIds.includes(report.reportId)}
        onChange={event => { onChange({ ...entry, reportIds: event.currentTarget.checked ? [...entry.reportIds, report.reportId] : entry.reportIds.filter(id => id !== report.reportId) }); }} />
        {report.contractId} · {report.reportId} · {report.targetIds.join(" / ")}</label>)}
    </fieldset>}
    {entry.reportIds.filter(id => !foundReports.has(id)).map(id => <p key={id}>{say("已选复现报告", "Selected reproduction report")} <code>{id}</code>{" "}
      <Button type="button" variant="quiet" onClick={() => { onChange({ ...entry, reportIds: entry.reportIds.filter(value => value !== id) }); }}>{say("移除", "Remove")}</Button></p>)}
    {reply && (entry.groupObservations ? <p>{say("已选答复分组观测明细", "Reply group observations selected")} · {entry.groupObservations.group.group ?? say("缺失分组", "Missing group")}{" "}
      <Button type="button" variant="quiet" onClick={() => { const rest = { ...entry }; delete rest.groupObservations; setSelectObservations(false); onChange(rest); }}>{say("移除", "Remove")}</Button>
    </p> : <>
      <label className="revision-delivery-check"><input type="checkbox" checked={selectObservations} onChange={event => { setSelectObservations(event.currentTarget.checked); }} />{say("选择正式答复的分组观测明细", "Choose group observations for this reply")}</label>
      {selectObservations && <RevisionGroupObservationsSelection projectId={projectId} reply={reply} en={en} onChange={value => { if (value) onChange({ ...entry, groupObservations: value }); }} />}
    </>)}
    {(claims.length > 0 || savedOverall) && <label>{say("附上总体观测明细与两份 statistics.json", "Attach overall observations and both statistics.json files")}
      <select value={savedOverall?.bindingId ?? ""} onChange={event => {
        const claim = claims.find(value => value.bindingId === event.currentTarget.value);
        const rest = { ...entry };
        delete rest.overallObservations;
        onChange(claim ? { ...rest, overallObservations: { responseId: claim.responseId, bindingId: claim.bindingId } } : rest);
      }}><option value="">{say("不附总体观测明细", "No overall observation attachment")}</option>
        {claims.map(claim => <option key={claim.bindingId} value={claim.bindingId}>{claim.text}</option>)}
        {savedOverall && !claims.some(claim => claim.bindingId === savedOverall.bindingId) && <option value={savedOverall.bindingId}>{say("历史选择", "Historical selection")} · {savedOverall.bindingId}</option>}
      </select>
    </label>}
    {(unitClaims.length > 0 || savedUnits) && <label>{say("附上正式答复所引用的统计口径及复算明细", "Attach analysis units and recalculation details cited in this reply")}
      <select value={savedUnits?.bindingId ?? ""} onChange={event => {
        const claim = unitClaims.find(value => value.bindingId === event.currentTarget.value);
        const rest = { ...entry }; delete rest.unitsObservations;
        onChange(claim ? { ...rest, unitsObservations: { responseId: claim.responseId, bindingId: claim.bindingId } } : rest);
      }}>
        <option value="">{say("不附统计口径明细", "No analysis units attachment")}</option>
        {unitClaims.map(claim => <option key={claim.bindingId} value={claim.bindingId}>
          {claim.referenceVersion && `v${claim.referenceVersion} · `}{claim.groupKind === "overall" ? say("总体", "Overall") :
            claim.groupKind === "missing" ? say("缺失分组", "Missing group") : claim.group} · {say("按记录", "Record-weighted")} {claim.recordMean ?? "—"}
          {claim.subjectMean !== null && say(` · 主体等权 ${claim.subjectMean}`, ` · Equal-subject ${claim.subjectMean}`)} · {revisionExcerpt(claim.text)}
        </option>)}
        {savedUnits && !unitClaims.some(claim => claim.bindingId === savedUnits.bindingId) && <option value={savedUnits.bindingId}>{say("历史选择", "Historical selection")} · {savedUnits.bindingId}</option>}
      </select>
    </label>}</>}
  </li>;
}

export function RevisionDeliveryCompose({ selection, items, drafts, draftId, draftVersion, hasChanges, status, projectId, en, busy, readOnly,
  reports, choices, attachments, versions = [], hasHistoryWord = false, history = [], onDocument, onDelivery, onWord, onDraft, onNew, onAdd, onPreview, onSave, onAttachments, onNavigate, onSelectHistoryWord, onWordThreadSource }: {
  selection: ComposeSelection; items: RevisionWorkspaceItemDto[]; drafts: RevisionDeliveryDraftDto[]; draftId: string; draftVersion?: number;
  hasChanges: boolean; status: string[]; projectId: string; en: boolean; busy: boolean; readOnly: boolean;
  reports: Map<string, NonNullable<ManuscriptHandoffPreviewDto["revisionDelivery"]>["reports"]>;
  choices: ManuscriptHandoffPreviewDto["choices"]; attachments: ManuscriptHandoffPreviewDto["choices"][number]["selection"][];
  versions?: RevisionManuscriptVersionDto[]; hasHistoryWord?: boolean; history?: RevisionDeliveryHistoryDto[];
  onDocument: (value: RevisionDeliveryDocumentDto) => void;
  onDelivery: (value: MultiRevisionDeliverySelectionDto) => void; onWord: (value: RevisionWordSettings) => void;
  onDraft: (value: RevisionDeliveryDraftDto) => void; onNew: () => void; onAdd: () => void; onPreview: () => void; onSave: () => void;
  onAttachments: (value: ManuscriptHandoffPreviewDto["choices"][number]["selection"][]) => void;
  onNavigate?: (target: RevisionDeliveryNavigationDto) => void;
  onSelectHistoryWord?: () => void;
  onWordThreadSource?: (thread: RevisionWordThreadSelectionDto, historyId: string) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const { delivery, word, revision } = selection;
  const fixedTracked = delivery.correction ? delivery.tracked : undefined;
  const byRevision = new Map<string, { reply: RevisionWorkspaceReplyDto; items: RevisionWorkspaceItemDto[] }>();
  for (const item of items) for (const reply of item.replies) {
    const current = byRevision.get(reply.revisionId);
    if (current) current.items.push(item);
    else byRevision.set(reply.revisionId, { reply, items: [item] });
  }
  const availableWord = delivery.entries.filter(entry => byRevision.get(entry.replies.revisionId)?.items.some(item => item.word));
  const threadOptions = availableWord.flatMap(entry => {
    const exact = byRevision.get(entry.replies.revisionId);
    return exact?.items.filter(item => item.word).map(item => ({ item, reply: exact.reply })) ?? [];
  });
  const wordIncomplete = word.mode === "combined" ? !word.author.trim() || !word.threads?.length ||
    word.threads.some(thread => !threadOptions.some(({ item, reply }) => item.itemId === thread.itemId && reply.revisionId === thread.replyRevisionId))
    : word.mode !== "none" && (!word.replyRevisionId || word.mode !== "selected_manuscript" && !word.author.trim() ||
    (word.mode === "append" || word.mode === "selected_manuscript") && !word.source);
  const trackedIncomplete = Boolean(delivery.tracked && (!delivery.tracked.author.trim() || !versions.some(value => value.revisionId === delivery.tracked?.baseRevisionId &&
    revision && value.version < revision.version)));
  const canSave = Boolean(revision && delivery.document.name.trim() && delivery.document.title.trim() && !wordIncomplete &&
    !trackedIncomplete && (delivery.entries.length || word.mode === "none" && !delivery.figureGroupObservations));
  const canPreview = canSave && delivery.entries.length > 0;
  const updateEntry = (index: number, entry: RevisionDeliveryEntryDto) => { onDelivery({ ...delivery, entries: delivery.entries.map((current, pos) => index === pos ? entry : current) }); };
  const moveEntry = (index: number, delta: -1 | 1) => {
    const entries = [...delivery.entries], next = index + delta, entry = entries[index], moved = entries[next];
    if (!entry || !moved) return;
    entries[index] = moved; entries[next] = entry; onDelivery({ ...delivery, entries });
  };
  const ids = new Set(attachments.map(value => JSON.stringify(value)));
  const available = new Set(choices.map(choice => JSON.stringify(choice.selection)));
  return <section className="revision-delivery-stack" aria-label={say("交付草稿", "Delivery draft")}>
    <div className="revision-delivery-controls">
      <Button type="button" variant="quiet" disabled={busy || readOnly} onClick={onNew}>{say("新建交付草稿", "New delivery draft")}</Button>
      {drafts.length > 0 && <label>{say("打开已保存的草稿", "Open saved draft")}<select value={draftId} disabled={busy} onChange={event => {
        const draft = drafts.find(value => value.draftId === event.currentTarget.value); if (draft) onDraft(draft);
      }}><option value="">{say("请选择草稿", "Choose a draft")}</option>{drafts.map(value => {
        const saved = value.selection.revisionDelivery;
        return <option key={value.draftId} value={value.draftId}>{("document" in saved && saved.document.name) || value.draftId} · v{value.version} · {value.updatedAt}</option>;
      })}</select></label>}
    </div>
    {draftId && <p>{say("草稿版本", "Draft version")} {draftVersion}{hasChanges && ` · ${say("有未保存修改", "Unsaved edits")}`}</p>}
    {status.length > 0 && <section role="status"><h3>{say("来源状态变化", "Source status changes")}</h3><ul>{status.map((value, index) => <li key={index}>{value}</li>)}</ul></section>}
    <fieldset className="revision-delivery-options" disabled={busy || readOnly}>
      <legend>{say("交付内容", "Delivery contents")}</legend>
      <DocumentOptions value={delivery.document} onChange={onDocument} en={en} />
      {delivery.correction && <fieldset>
        <legend>{say("观测数据更正", "Observation data correction")}</legend>
        <label className="revision-delivery-check"><input type="checkbox" checked={delivery.correction.numberedReferences ?? false} onChange={event => {
          if (delivery.correction) onDelivery({ ...delivery, correction: { ...delivery.correction, numberedReferences: event.currentTarget.checked } });
        }} />{say("在回复中显示正式表图编号，随所选观测明细说明分组和计入情况", "Show manuscript table and figure numbers. Explain inclusion when observation details are selected.")}</label>
        <p>{say("交付使用已核对的更正前后四次运行。作者更正说明见逐条回复前言。", "This delivery uses the four verified original and corrected runs. The author's correction note is in the response letter preface.")}</p>
        <label className="revision-delivery-check"><input type="checkbox" checked={delivery.correction.includeRecords} onChange={event => {
          if (delivery.correction) onDelivery({ ...delivery, correction: { ...delivery.correction, includeRecords: event.currentTarget.checked } });
        }} />{say("附上原始记录与复算统计明细", "Include source records and recalculated statistics")}</label>
      </fieldset>}
      {delivery.correction ? fixedTracked && <label>{say("Word 修订署名", "Tracked Word author")}
        <input maxLength={128} value={fixedTracked.author} onChange={event => { onDelivery({ ...delivery, tracked: { ...fixedTracked, author: event.currentTarget.value } }); }} />
      </label> : <TrackedManuscriptOptions versions={versions} targetRevisionId={revision?.revisionId} value={delivery.tracked} en={en} includeResponseOptions onChange={value => {
        if (value) onDelivery({ ...delivery, tracked: value });
        else { const next = { ...delivery }; delete next.tracked; onDelivery(next); }
      }} />}
      {!delivery.correction && <div className="action-row"><Button type="button" variant="quiet" onClick={onAdd}>{say("从整稿意见选答复", "Choose replies from manuscript opinions")}</Button></div>}
      <p>{say(`已选 ${delivery.entries.length} 份正式答复`, `${delivery.entries.length} formal replies selected`)}</p>
      <ol className="revision-delivery-stack revision-delivery-selection">{delivery.entries.map((entry, index) => {
        const candidate = byRevision.get(entry.replies.revisionId);
        return <SelectedEntry key={entry.replies.revisionId} entry={entry} reply={candidate?.reply} items={candidate?.items ?? []} projectId={projectId} en={en}
          reports={reports.get(entry.replies.revisionId) ?? []} index={index} count={delivery.entries.length} locked={Boolean(delivery.correction)}
          onChange={value => { updateEntry(index, value); }} onRemove={() => {
            onDelivery({ ...delivery, entries: delivery.entries.filter((_, pos) => index !== pos) });
            if (word.mode === "combined") onWord({ ...word, threads: (word.threads ?? []).filter(thread => thread.replyRevisionId !== entry.replies.revisionId) });
            else if (word.replyRevisionId === entry.replies.revisionId) onWord({ ...word, replyRevisionId: "" });
          }} onMove={delta => { moveEntry(index, delta); }} {...(onNavigate ? { onNavigate } : {})} />;
      })}</ol>
      {!delivery.correction && revision && <details><summary>{say("稿件图形观测附件", "Manuscript figure observation attachment")}</summary>
        {delivery.figureGroupObservations ? <p>{say("已选图形观测明细", "Figure observation attachment selected")} · {delivery.figureGroupObservations.group.group ?? say("缺失分组", "Missing group")}{" "}
          <Button type="button" variant="quiet" onClick={() => { const rest = { ...delivery }; delete rest.figureGroupObservations; onDelivery(rest); }}>{say("移除", "Remove")}</Button></p>
          : <RevisionFigureObservationsSelection key={revision.revisionId} projectId={projectId} manuscript={revision} en={en} attached={false} inDeliveryPreview={false}
            onChange={value => { if (value) onDelivery({ ...delivery, figureGroupObservations: value }); }} />}
      </details>}
      {!delivery.correction && (choices.length > 0 || attachments.length > 0) && <fieldset><legend>{say("稿件附加文件", "Manuscript attachments")}</legend>
        {choices.map(choice => <label key={choice.key} className="revision-delivery-check"><input type="checkbox" checked={ids.has(JSON.stringify(choice.selection))}
          onChange={event => { onAttachments(event.currentTarget.checked ? [...attachments, choice.selection] : attachments.filter(value => JSON.stringify(value) !== JSON.stringify(choice.selection))); }} />{choice.name} · {choice.relation}</label>)}
        {attachments.filter(value => !available.has(JSON.stringify(value))).map(value => <p key={JSON.stringify(value)}>{say("历史已选附件", "Previously selected attachment")} · <code>{"candidateId" in value ? value.candidateId : value.revisionId}</code>{" "}
          <Button type="button" variant="quiet" onClick={() => { onAttachments(attachments.filter(attachment => attachment !== value)); }}>{say("移除", "Remove")}</Button></p>)}
      </fieldset>}
      {!delivery.correction && <fieldset><legend>{say("Word 批注交接", "Word comment handoff")}</legend>
        <label>{say("批注交接模式", "Comment handoff mode")}<select value={word.mode} onChange={event => {
          const mode = event.currentTarget.value as RevisionWordSettings["mode"];
          const next = { ...word, mode, replyRevisionId: word.replyRevisionId || (availableWord.length === 1 ? availableWord[0]?.replies.revisionId ?? "" : "") };
          if (mode !== "selected_manuscript") delete next.relocations;
          onWord(next);
        }}><option value="none">{say("不附带 Word 批注讨论", "Skip Word comment discussion")}</option>
          <option value="original">{say("在 Word 批注或回件中追加所选正式答复", "Append a selected formal reply to the Word comments or return")}</option>
          {word.source && <option value="append">{say("从前次交付的 Word 和索引续接", "Continue from a previous Word file and index")}</option>}
          {(word.source ?? hasHistoryWord) && <option value="selected_manuscript">{say("将历史讨论带到所选正式稿件", "Carry earlier discussion into the selected manuscript")}</option>}
          <option value="combined">{say("将多个独立 Word 线程带到所选正式稿件", "Carry multiple independent Word threads into the selected manuscript")}</option>
        </select></label>
        {word.mode === "combined" && onWordThreadSource && <RevisionDeliveryWordThreads threads={word.threads ?? []} options={threadOptions} {...{ history, en }}
          author={word.author} onAuthor={author => { onWord({ ...word, author }); }} onChange={threads => { onWord({ ...word, threads }); }} onArchive={onWordThreadSource} />}
        {word.mode === "selected_manuscript" && word.source && <p>{say("历史讨论来源已选。预览时可核对原圈选或重新定位。", "Discussion source selected. Preview it to verify or relocate the original selection.")}</p>}
        {(word.mode === "selected_manuscript" || word.mode === "append") && !word.source && onSelectHistoryWord && <Button type="button" variant="quiet" onClick={onSelectHistoryWord}>{say("从交付历史选择原 Word 及索引", "Choose the original Word file and index from delivery history")}</Button>}
        {word.mode !== "none" && word.mode !== "combined" && <div className="revision-delivery-columns">
          <label>{say("这次写入 Word 的答复版本", "Reply revision to write into Word")}<select value={word.replyRevisionId} onChange={event => { onWord({ ...word, replyRevisionId: event.currentTarget.value }); }}>
          <option value="">{say("选择一份正式答复", "Choose one formal reply")}</option>{availableWord.map(entry => {
            const exact = byRevision.get(entry.replies.revisionId), first = exact?.items[0];
            return <option key={entry.replies.revisionId} value={entry.replies.revisionId}>{revisionExcerpt(first?.summary, first?.original, revisionReplyBody(exact?.reply))} · {exact && revisionDate(exact.reply.adoptedAt, en)}</option>;
          })}
            {word.replyRevisionId && !availableWord.some(entry => entry.replies.revisionId === word.replyRevisionId) && <option value={word.replyRevisionId}>{say("历史选择", "Historical selection")} · {word.replyRevisionId}</option>}
          </select></label>
          {word.mode !== "selected_manuscript" && <label>{say("Word 答复署名", "Word reply author")}<input value={word.author} maxLength={128} onChange={event => { onWord({ ...word, author: event.currentTarget.value }); }} /></label>}
        </div>}
        {word.mode === "selected_manuscript" && Boolean(word.relocations?.length) && <details><summary>{say("已确认的新圈选", "Confirmed new selections")}</summary><ul>{word.relocations?.map(value => <li key={value.itemId}>
          <blockquote>{value.quote}</blockquote><Button type="button" variant="quiet" onClick={() => { onWord({ ...word, relocations: word.relocations?.filter(row => row.itemId !== value.itemId) ?? [] }); }}>{say("撤销此定位", "Clear this relocation")}</Button>
        </li>)}</ul></details>}
      </fieldset>}
      <div className="action-row">
        <Button type="button" variant="quiet" disabled={!canSave} onClick={onSave}>{say("保存交付草稿", "Save delivery draft")}</Button>
        <Button type="button" variant="primary" disabled={!canPreview} onClick={onPreview}>{say("预览交付", "Preview delivery")}</Button>
      </div>
    </fieldset>
  </section>;
}
