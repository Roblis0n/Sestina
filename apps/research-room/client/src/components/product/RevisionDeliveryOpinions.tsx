import { useRef, useState } from "react";
import type { RevisionDeliveryEntryDto, RevisionDeliveryNavigationDto } from "../../api/revision-delivery-dto.js";
import type { RevisionWorkspaceItemDto, RevisionWorkspaceReplyDto } from "../../api/revision-delivery-workspace-dto.js";
import { Button } from "../primitives/Button.js";

export function revisionItemKey(item: Pick<RevisionWorkspaceItemDto, "roundCandidateId" | "itemId">) {
  return `${item.roundCandidateId}:${item.itemId}`;
}

export function revisionNavigationId(view: "opinions" | "compose" | "history", action: RevisionDeliveryNavigationDto["view"],
  item: Pick<RevisionWorkspaceItemDto, "roundCandidateId" | "itemId">, replyRevisionId = "") {
  return `revision-delivery-${view}-${action}-${encodeURIComponent(revisionItemKey(item))}-${encodeURIComponent(replyRevisionId)}`;
}

export function exactRevisionEntry(reply: RevisionWorkspaceReplyDto): RevisionDeliveryEntryDto {
  const { artifactId, revisionId, receiptId } = reply;
  return { replies: { artifactId, revisionId, receiptId }, matrix: reply.matrix, reportIds: [] };
}

const statuses: Record<string, [string, string]> = {
  pending: ["待定", "Pending"], adopt: ["采纳", "Adopt"], partial: ["部分采纳", "Partially adopt"], explain: ["说明", "Explain"],
  disagree: ["不采纳", "Disagree"], defer: ["暂缓", "Defer"], clarify: ["澄清", "Clarify"], not_applicable: ["不适用", "Not applicable"],
  verified: ["已校准", "Calibrated"], needs_calibration: ["待校准", "Needs calibration"], unavailable: ["无法读取", "Unavailable"],
  draft: ["草稿", "Draft"], candidate_ready: ["候选就绪", "Candidate ready"], not_started: ["未开始", "Not started"],
  requested: ["已请求", "Requested"], in_progress: ["处理中", "In progress"], blocked: ["受阻", "Blocked"],
  word: ["Word 批注", "Word comment"], docx: ["Word 批注", "Word comment"], word_follow_up: ["Word 追问", "Word follow-up"],
  manual: ["手动录入", "Manual"], pasted: ["粘贴意见", "Pasted opinion"], material: ["项目材料", "Project material"],
};
const label = (value: string, en: boolean) => statuses[value]?.[en ? 1 : 0] ?? value;

export function revisionRoundTitle(value: string | undefined, en: boolean) {
  return en ? value?.replace(/^意见轮次\s+(\d+)$/u, "Opinion round $1") : value;
}

function revisionSourceLabel(value: string, en: boolean) {
  return en ? label(value, en).replace(/Word 追问$/u, "Word follow-up").replace(/Word 批注$/u, "Word comment").replace(/意见材料$/u, "Opinion material") : label(value, en);
}

export function revisionExcerpt(...texts: (string | undefined)[]) {
  const text = texts.find(value => value?.trim())?.trim().replace(/\s+/gu, " ") ?? "";
  const characters = Array.from(text);
  return characters.length > 94 ? `${characters.slice(0, 94).join("")}…` : text;
}

export function revisionDate(value: string, en: boolean) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat(en ? "en" : "zh-CN", { dateStyle: "short", timeStyle: "medium" }).format(date);
}

export function revisionReplyBody(reply: RevisionWorkspaceReplyDto | undefined) {
  return reply?.responses.map(response => response.text).filter(text => text.trim()).join("\n\n") ?? "";
}

type OpinionFilter = "all" | "adopted" | "draft" | "pending" | "closed" | "history";
export interface RevisionOpinionListState { query: string; filter: OpinionFilter; expanded: string[] }
export const initialRevisionOpinionList: RevisionOpinionListState = { query: "", filter: "all", expanded: [] };

function workingResponses(item: RevisionWorkspaceItemDto) {
  return item.draftResponses.filter(draft => !item.replies.some(reply => reply.responses.some(response =>
    response.responseId === draft.responseId && response.text === draft.text)));
}

export function filterRevisionWorkspaceItems(items: RevisionWorkspaceItemDto[], state: RevisionOpinionListState, historicalRevisions: Set<string>) {
  const query = state.query.trim().toLocaleLowerCase();
  return items.filter(item => {
    const filters: Record<OpinionFilter, boolean> = {
      all: true, adopted: item.replies.length > 0, draft: workingResponses(item).length > 0,
      pending: item.followUpStatus === "open" && (item.pendingReviewIds.length > 0 || item.replies.length === 0),
      closed: item.followUpStatus === "closed", history: item.replies.some(reply => historicalRevisions.has(reply.revisionId)),
    };
    return filters[state.filter] && (!query || [item.summary, item.original, item.roundTitle, item.itemId, item.source, item.disposition.reason,
      ...item.replies.flatMap(reply => [revisionReplyBody(reply), reply.revisionId]), ...item.draftResponses.map(response => response.text)]
      .some(text => text.toLocaleLowerCase().includes(query)));
  });
}

export function ReplyVersionComparison({ before, after, en }: { before: RevisionWorkspaceReplyDto; after: RevisionWorkspaceReplyDto; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const beforeBody = revisionReplyBody(before), afterBody = revisionReplyBody(after);
  const first = Array.from(beforeBody), second = Array.from(afterBody);
  let start = 0, end = 0;
  while (start < first.length && start < second.length && first[start] === second[start]) start++;
  while (end < first.length - start && end < second.length - start && first[first.length - end - 1] === second[second.length - end - 1]) end++;
  const text = (characters: string[]) => <div className="revision-delivery-text">{characters.slice(0, start).join("")}
    {start + end < characters.length && <mark>{characters.slice(start, characters.length - end).join("")}</mark>}
    {end > 0 && characters.slice(-end).join("")}</div>;
  return <section aria-label={say("正式答复版本差异", "Formal reply version differences")}>
    <h4>{say("正式答复版本差异", "Formal reply version differences")}</h4>
    <div className="revision-delivery-columns">{([[before, first], [after, second]] as const).map(([reply, characters], index) => {
      return <div key={reply.revisionId}><p>{index === 0 ? say("对照版本", "Compared version") : say("所查看版本", "Viewed version")} · <code>{reply.revisionId}</code></p>
        <p>{say("关联矩阵", "Linked matrix")} · <code>{reply.matrix.revisionId}</code></p>{text(characters)}</div>;
    })}</div>
    {beforeBody === afterBody && <p>{say("两份答复的正文相同。", "The two replies have identical text.")}</p>}
  </section>;
}

function OpinionCard({ item, open, onToggle, entries, en, readOnly, busy, highlightedReplyId, historicalRevisions, onPick, onNavigate }: {
  item: RevisionWorkspaceItemDto; open: boolean; onToggle: (open: boolean) => void; entries: RevisionDeliveryEntryDto[];
  en: boolean; readOnly: boolean; busy: boolean; highlightedReplyId?: string; historicalRevisions: Set<string>;
  onPick: (reply: RevisionWorkspaceReplyDto, replaceRevisionId?: string) => void;
  onNavigate?: (target: RevisionDeliveryNavigationDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [selectedRevision, setSelectedRevision] = useState(highlightedReplyId ?? "");
  const [compareRevision, setCompareRevision] = useState("");
  const drafts = workingResponses(item);
  const replies = [...item.replies].sort((a, b) => b.adoptedAt.localeCompare(a.adoptedAt));
  const reply = replies.find(value => value.revisionId === selectedRevision) ?? replies[0];
  const compared = replies.find(value => value.revisionId === compareRevision && value.revisionId !== reply?.revisionId);
  const chosen = Boolean(reply && entries.some(value => value.replies.revisionId === reply.revisionId));
  const replacements = reply ? replies.filter(value => value.revisionId !== reply.revisionId && entries.some(entry => entry.replies.revisionId === value.revisionId)) : [];
  const [replaceRevision, setReplaceRevision] = useState("");
  const selectReplacement = replacements.find(value => value.revisionId === replaceRevision) ?? (replacements.length === 1 ? replacements[0] : undefined);
  const navigate = (view: RevisionDeliveryNavigationDto["view"], exact?: string) => onNavigate?.({
    roundCandidateId: item.roundCandidateId, itemId: item.itemId, view, ...(exact ? { replyRevisionId: exact } : {}),
  });
  return <details open={open} onToggle={event => { onToggle(event.currentTarget.open); }} className="revision-delivery-card">
    <summary><span>{revisionExcerpt(item.summary, item.original, revisionReplyBody(reply), item.itemId)}</span>{" "}<small>{revisionRoundTitle(item.roundTitle, en)} · {revisionSourceLabel(item.source, en)} · {item.replies.length
      ? say(`${item.replies.length} 份正式答复`, `${item.replies.length} formal replies`) : say("待处理", "Pending")} · {item.followUpStatus === "closed" ? say("已结束跟进", "Follow-up closed") : say("可跟进", "Follow-up open")}</small></summary>
    {open && <div className="revision-delivery-card-body">
      <h4>{say("意见原文", "Original opinion")}</h4><blockquote>{item.original}</blockquote>
      <dl className="revision-delivery-facts">
        <div><dt>{say("作者处置", "Author disposition")}</dt><dd>{label(item.disposition.kind, en)}{item.disposition.reason && ` · ${item.disposition.reason}`}</dd></div>
        <div><dt>{say("Word 来源状态", "Word source status")}</dt><dd>{item.word ? say("已关联 Word 批注", "Linked Word comment") : say("未关联 Word 批注", "No linked Word comment")}</dd></div>
        <div><dt>{say("作者跟进", "Author follow-up")}</dt><dd>{item.followUpStatus === "closed" ? say("已结束", "Closed") : say("待跟进", "Open")}</dd></div>
        <div><dt>{say("工作状态", "Work status")}</dt><dd>{label(item.workStatus, en)}{item.pendingReviewIds.length > 0 && ` · ${say("待审", "Pending reviews")} ${item.pendingReviewIds.length}`}</dd></div>
      </dl>
      {onNavigate && <Button id={revisionNavigationId("opinions", "item", item)} type="button" variant="quiet" onClick={() => navigate("item")}>{say("打开此事项", "Open this item")}</Button>}
      {drafts.length > 0 && <details><summary>{say("在办答复草稿", "Working reply drafts")} ({drafts.length})</summary>
        {drafts.map(response => <section key={response.responseId}><p>{label(response.status, en)}</p><div className="revision-delivery-text">{response.text}</div></section>)}</details>}
      {reply && <section aria-label={say("正式答复版本", "Formal reply version")}>
        <label>{say("正式答复版本", "Formal reply version")}<select value={reply.revisionId} onChange={event => { setSelectedRevision(event.currentTarget.value); }}>
          {replies.map((version, index) => <option key={version.revisionId} value={version.revisionId}>{say(`第 ${replies.length - index} 份`, `Version ${replies.length - index}`)} · {revisionDate(version.adoptedAt, en)} · {revisionExcerpt(revisionReplyBody(version))}{historicalRevisions.has(version.revisionId) ? say(" · 已交付过", " · Previously delivered") : ""}</option>)}
        </select></label>
        <p className="revision-delivery-meta">{say(`整份答复覆盖 ${reply.itemIds.length} 个事项`, `The full reply covers ${reply.itemIds.length} items`)}</p>
        <details><summary>{say("正式版本与对应矩阵", "Formal version and linked matrix")}</summary><p><code>{reply.revisionId}</code> · <code>{reply.matrix.revisionId}</code></p></details>
        {reply.original !== item.original && <details><summary>{say("采纳时的意见原文", "Opinion text at adoption")}</summary><blockquote>{reply.original}</blockquote></details>}
        <p>{say("采纳时的作者处置", "Author disposition at adoption")} · {label(reply.disposition.kind, en)}{reply.disposition.reason && ` · ${reply.disposition.reason}`}</p>
        {reply.responses.map(response => <section key={response.responseId} className="revision-delivery-response">
          <div className="revision-delivery-text">{response.text}</div>
          <details><summary>{say("依据校准", "Evidence calibration")} · {label(response.calibrationStatus, en)}</summary>
            {response.evidence.length ? <ul>{response.evidence.map((evidence, index) => <li key={index}>{evidence}</li>)}</ul> : <p>{say("此答复未列出依据说明。", "This reply has no recorded evidence description.")}</p>}
          </details>
        </section>)}
        {replies.length > 1 && <label>{say("比较同一事项的正式版本", "Compare versions of this reply")}<select value={compared?.revisionId ?? ""} onChange={event => { setCompareRevision(event.currentTarget.value); }}>
          <option value="">{say("选择对照版本", "Choose a version")}</option>{replies.filter(value => value.revisionId !== reply.revisionId).map(value => <option key={value.revisionId} value={value.revisionId}>{revisionDate(value.adoptedAt, en)} · {revisionExcerpt(revisionReplyBody(value))}</option>)}
        </select></label>}
        {compared && <ReplyVersionComparison before={compared} after={reply} en={en} />}
        <div className="action-row">
          <Button type="button" disabled={busy || readOnly || chosen} onClick={() => { onPick(reply); }}>{chosen ? say("已选入此版本", "This version is selected") : say("选入整份正式答复", "Add full formal reply")}</Button>
          {onNavigate && <><Button id={revisionNavigationId("opinions", "reply", item, reply.revisionId)} type="button" variant="quiet" onClick={() => navigate("reply", reply.revisionId)}>{say("查看确切正式答复", "Open exact formal reply")}</Button>
            <Button id={revisionNavigationId("opinions", "basis", item, reply.revisionId)} type="button" variant="quiet" onClick={() => navigate("basis", reply.revisionId)}>{say("展开此版本依据", "Open evidence for this version")}</Button></>}
        </div>
        {!chosen && replacements.length > 0 && <div className="action-row">
          {replacements.length > 1 && <label>{say("要替换的已选版本", "Selected version to replace")}<select value={selectReplacement?.revisionId ?? ""} onChange={event => { setReplaceRevision(event.currentTarget.value); }}>
            <option value="">{say("选择版本", "Choose version")}</option>{replacements.map(value => <option key={value.revisionId} value={value.revisionId}>{revisionDate(value.adoptedAt, en)} · {revisionExcerpt(revisionReplyBody(value))}</option>)}
          </select></label>}
          <Button type="button" variant="quiet" disabled={busy || readOnly || !selectReplacement} onClick={() => { if (selectReplacement) onPick(reply, selectReplacement.revisionId); }}>{say("以此版替换已选版本", "Replace selected version")}</Button>
        </div>}
      </section>}
      {item.unavailable.length > 0 && <details><summary>{say("无法读取的正式版本", "Unavailable formal revisions")} ({item.unavailable.length})</summary><ul>{item.unavailable.map((value, index) => <li key={index}><code>{value.revisionId}</code> · {value.reason}</li>)}</ul></details>}
    </div>}
  </details>;
}

export function RevisionDeliveryOpinions({ items, entries, state, setState, en, readOnly, busy, highlightedReplyId, historicalRevisions, onPick, onNavigate }: {
  items: RevisionWorkspaceItemDto[]; entries: RevisionDeliveryEntryDto[]; state: RevisionOpinionListState; setState: (state: RevisionOpinionListState) => void;
  en: boolean; readOnly: boolean; busy: boolean; highlightedReplyId?: string; historicalRevisions: Set<string>;
  onPick: (reply: RevisionWorkspaceReplyDto, replaceRevisionId?: string) => void; onNavigate?: (target: RevisionDeliveryNavigationDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const stateRef = useRef(state);
  stateRef.current = state;
  const visible = filterRevisionWorkspaceItems(items, state, historicalRevisions);
  return <section className="revision-delivery-stack" aria-label={say("整稿意见", "Manuscript opinions")}>
    <div className="revision-delivery-controls">
      <label>{say("搜索整稿意见", "Search manuscript opinions")}<input type="search" value={state.query} onChange={event => { setState({ ...state, query: event.currentTarget.value }); }} /></label>
      <label>{say("筛选", "Filter")}<select value={state.filter} onChange={event => { setState({ ...state, filter: event.currentTarget.value as OpinionFilter }); }}>
        <option value="all">{say("全部意见", "All opinions")}</option><option value="adopted">{say("已采纳答复", "Adopted replies")}</option>
        <option value="draft">{say("在办草稿", "Working drafts")}</option><option value="pending">{say("待处理", "Pending")}</option>
        <option value="closed">{say("已结束跟进", "Follow-up closed")}</option><option value="history">{say("历史已交付", "Previously delivered")}</option>
      </select></label>
    </div>
    <p role="status" className="revision-delivery-meta">{say(`显示 ${visible.length} / ${items.length} 个事项`, `Showing ${visible.length} of ${items.length} items`)}</p>
    {visible.map(item => {
      const key = revisionItemKey(item);
      return <OpinionCard key={key} item={item} open={state.expanded.includes(key)} onToggle={open => {
        const current = stateRef.current;
        if (open === current.expanded.includes(key)) return;
        const next = { ...current, expanded: open ? [...current.expanded, key] : current.expanded.filter(value => value !== key) };
        stateRef.current = next; setState(next);
      }} entries={entries} en={en} readOnly={readOnly} busy={busy} historicalRevisions={historicalRevisions}
        {...(highlightedReplyId ? { highlightedReplyId } : {})} {...(onNavigate ? { onNavigate } : {})} onPick={onPick} />;
    })}
  </section>;
}
