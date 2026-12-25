import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeManuscriptCollationWorkspace, type CollationChoiceDto, type CollationLocationDto,
  type CollationReturnDto, type ManuscriptCollationWorkspaceDto } from "../../api/manuscript-collation-dto.js";
import { revisionArchive } from "../../api/revision-archive-api.js";
import { decodeManuscriptEditWorkspace, type ManuscriptEditWorkspaceDto } from "../../api/manuscript-edit-dto.js";
import { decodeOpinionWorkspace } from "../../api/opinions-dto.js";
import { Button } from "../primitives/Button.js";
import { ManuscriptEvidenceDetails } from "./ManuscriptEditEvidence.js";
import { CollationWordComments } from "./CollationWordComments.js";
import type { ManuscriptCollationEdit } from "./ManuscriptRevisionWorkspace.js";
import "../../styles/manuscript-edit.css";

const kindText: Record<CollationLocationDto["kind"], [string, string]> = {
  shared: ["共同改动", "Shared change"], independent: ["独立改动", "Independent change"], conflict: ["需要处理的冲突", "Conflict to resolve"],
  local: ["交付后本地改动", "Local edit since delivery"], unchanged: ["回件与发件一致", "Matches the delivered target"],
};
const reasons: Record<NonNullable<CollationLocationDto["reason"]>, [string, string]> = {
  overlap: ["此处改动重叠，请决定最后保留的文字。", "Edits overlap here. Choose the final wording."],
  source_changed: ["本地来源已经变化，请保留本地文字并核对来源。", "The local source changed. Keep the local wording and inspect the source."],
  protected: ["此处包含受保护的结构或引用。", "This passage includes protected structure or references."],
  unmapped: ["该回件文字无法关联到确切稿件位置。", "This return cannot be matched to an exact manuscript location."],
  ambiguous: ["该回件文字有多个可能位置。", "This return has multiple possible manuscript locations."],
};
const changes: Record<CollationReturnDto["changes"][number]["status"], [string, string]> = {
  target: ["文字与本次目标一致", "Text matches the delivered target"], baseline: ["文字与基线一致", "Text matches the earlier manuscript"],
  pending: ["原修订仍在回件中", "Original tracked change is still present"], rewritten: ["在交付改文基础上再改写", "Rewritten from the delivered wording"],
  additional: ["回件另有修改", "Additional edit in the return"], unknown: ["缺少确切对应关系", "Exact match unavailable"],
};
function ReturnDetails({ item, label, selected, en, busy, readOnly, historical, choicesDirty, stale, onSelect, onLabel, onOriginal, onIntake, onOpinion }: {
  item: CollationReturnDto; label: string; selected: boolean; en: boolean; busy: boolean; readOnly: boolean; historical: boolean; choicesDirty: boolean; stale: boolean;
  onSelect: (value: boolean) => void; onLabel: (value: string) => void; onOriginal: () => void;
  onIntake: (paragraphId: string, durableId: string) => void; onOpinion?: (candidateId: string, itemId: string) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  return <article className="manuscript-edit-card manuscript-edit-stack">
    <h4>{label.trim() || item.name}</h4>
    {!historical && <label className="manuscript-edit-check"><input type="checkbox" checked={selected} disabled={busy || readOnly || choicesDirty || stale} onChange={event => { onSelect(event.currentTarget.checked); }} />{say("与其他回件一起比较", "Compare this return")}</label>}
    <label>{say("回件来源名称", "Return label")}<input value={label} maxLength={128} disabled={busy || readOnly || stale} onChange={event => { onLabel(event.currentTarget.value); }} /></label>
    <p>{item.name} · {new Date(item.importedAt).toLocaleString(en ? "en" : "zh-CN")}</p>
    {item.authors.length > 0 && <p>{say("Word 文件署名", "Names recorded in the Word file")} · {item.authors.join("、")}</p>}
    <p>{say("对应发件", "Sent file")} · {item.sentPath}</p>
    <details><summary>{say("查看回件文件身份", "Inspect return file identity")}</summary><p>SHA-256 <code>{item.digest}</code></p></details>
    <Button type="button" variant="quiet" disabled={busy} onClick={onOriginal}>{say("另存原始 Word 回件", "Save a copy of the original Word return")}</Button>
    {!!item.issues.length && <details><summary>{say("需要核对的文件状态", "File status to check")}</summary><ul>{item.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></details>}
    {!!item.changes.length && <details><summary>{say("查看 Word 回件实际变化", "Inspect actual Word changes")} ({item.changes.length})</summary><ol className="manuscript-edit-stack">{item.changes.map(change => <li key={change.changeId}>
      <strong>{changes[change.status][en ? 1 : 0]}</strong>{change.authors.length > 0 && <span> · {change.authors.join("、")}</span>}
      <dl className="manuscript-edit-facts"><div><dt>{say("交付前原文", "Earlier wording")}</dt><dd className="manuscript-edit-text">{change.before || "—"}</dd></div>
        <div><dt>{say("随交付发出的新文字", "Delivered target wording")}</dt><dd className="manuscript-edit-text">{change.after || "—"}</dd></div>
        <div><dt>{say("回件文字", "Returned wording")}</dt><dd className="manuscript-edit-text">{change.returned || "—"}</dd></div></dl>
    </li>)}</ol></details>}
    <CollationWordComments comments={item.comments} returnId={item.returnId} {...{ en, busy, choicesDirty, onIntake }} readOnly={readOnly || historical} {...(onOpinion ? { onOpinion } : {})} />
  </article>;
}

function selectedWording(location: CollationLocationDto, choice: CollationChoiceDto | null) {
  switch (choice?.choice) {
    case "manual": return choice.text;
    case "return": return location.returns.find(ret => ret.returnId === choice.returnId)?.text;
    case "baseline": return location.baselineText;
    case "target": return location.targetText;
    case "local": return location.localText;
    default: return !choice && location.kind === "local" ? location.finalText : null;
  }
}

export function MergeLocation({ location, choice, labels, en, readOnly, snapshot, onChoice }: {
  location: CollationLocationDto; choice: CollationChoiceDto | null; labels: Map<string, string>; en: boolean; readOnly: boolean; snapshot: boolean;
  onChoice: (choice: CollationChoiceDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const { locationId, reason } = location;
  const restricted = reason && reason !== "overlap";
  const proposed = selectedWording(location, choice);
  const retained = !choice && proposed != null;
  const selection = choice?.choice === "return" ? `return:${choice.returnId}` : choice?.choice ?? (retained ? "retained" : "pending");
  function choose(value: string) {
    if (value.startsWith("return:")) onChoice({ locationId, choice: "return", returnId: value.slice(7) });
    else if (value === "manual") onChoice({ locationId, choice: "manual", text: proposed ?? location.localText });
    else if (value === "local" || value === "target" || value === "baseline" || value === "pending") onChoice({ locationId, choice: value });
  }
  return <div className="manuscript-edit-stack">
    {reason && <p>{reason === "overlap" && proposed != null
      ? say("多份改动涉及同一处，下面列出了各版文字和作者的选择。", "Overlapping edits are shown below with the author's selection.")
      : reasons[reason][en ? 1 : 0]}</p>}
    <dl className="manuscript-edit-facts"><div><dt>{say("修改前基线", "Earlier manuscript")}</dt><dd className="manuscript-edit-text">{location.baselineText || "—"}</dd></div>
      <div><dt>{say("交付目标稿", "Delivered target")}</dt><dd className="manuscript-edit-text">{location.targetText || "—"}</dd></div>
      <div><dt>{snapshot ? say("合稿时的本地稿", "Local manuscript at the time of the merge") : say("本地当前稿", "Current local manuscript")}</dt><dd className="manuscript-edit-text">{location.localText === "" ? "—" : location.localText.trim() || say("空白字符", "Whitespace")}</dd></div>
      {location.returns.map(item => <div key={item.returnId}><dt>{labels.get(item.returnId) ?? item.returnId}</dt><dd className="manuscript-edit-text">{
        item.status === "unknown" ? say("无法可靠定位", "Exact location unverified") : item.status === "removed" ? say("已移除此处文字", "Passage removed") : item.text === "" ? "—" : item.text.trim() || say("空白字符", "Whitespace")}</dd></div>)}
    </dl>
    {(location.beforeContext || location.afterContext) && <details><summary>{say("展开段落上下文", "Show passage context")}</summary><blockquote className="manuscript-edit-text">{location.beforeContext}<mark>{location.targetText}</mark>{location.afterContext}</blockquote></details>}
    <label>{say("作者选择", "Author selection")}<select value={selection} disabled={readOnly} onChange={event => { choose(event.currentTarget.value); }}>
      {retained && <option value="retained" disabled>{say("仅本地有改动，默认保留", "Local edit preserved by default")}</option>}
      <option value="pending">{say("暂未决定", "Leave pending")}</option><option value="local">{say("保留本地文字", "Keep the local wording")}</option>
      {!restricted && <><option value="target">{say("采用交付目标稿文字", "Use the delivered wording")}</option>
        <option value="baseline">{say("取回原始文字", "Use the earlier wording")}</option>
        {location.returns.filter(item => item.status !== "unknown").map(item => <option key={item.returnId} value={`return:${item.returnId}`}>{say("采用回件", "Use return")} · {labels.get(item.returnId) ?? item.returnId}</option>)}
        <option value="manual">{say("手动合并改写", "Manually rewrite this passage")}</option></>}
    </select></label>
    {choice?.choice === "manual" ? <label>{say("合并后的文字", "Merged wording")}<textarea rows={4} value={choice.text} disabled={readOnly}
      onChange={event => { onChoice({ locationId, choice: "manual", text: event.currentTarget.value }); }} /></label>
      : proposed !== null && proposed !== undefined && <div><h5>{say("拟保留的文字", "Proposed final wording")}</h5><blockquote className="manuscript-edit-text">{proposed === "" ? say("删除此处文字", "Remove this passage") : proposed.trim() || say("保留空白字符", "Keep whitespace")}</blockquote></div>}
  </div>;
}

type SentKind = "tracked" | "ordinary" | "clean" | "discussion" | "trackedDiscussion";

export function ManuscriptCollation({ projectId, manuscriptId, historyId, sentKinds, candidateId, en, readOnly, onPrepare, onDirtyChange, onOpinion, initialOpinionItemId }: {
  projectId: string; manuscriptId: string; historyId: string; sentKinds: SentKind[]; en: boolean; readOnly: boolean;
  candidateId?: string | undefined;
  onPrepare: (value: ManuscriptCollationEdit) => void;
  onDirtyChange: (dirty: boolean) => void;
  onOpinion?: (candidateId: string, itemId: string) => void;
  initialOpinionItemId?: string;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [data, setData] = useState<ManuscriptCollationWorkspaceDto>();
  const [returnIds, setReturnIds] = useState<string[]>([]);
  const [selections, setSelections] = useState<CollationChoiceDto[]>([]);
  const [labels, setLabels] = useState<Map<string, string>>(new Map());
  const [label, setLabel] = useState("");
  const [sentKind, setSentKind] = useState<SentKind>(sentKinds[0] ?? "ordinary");
  const [section, setSection] = useState("");
  const [source, setSource] = useState("");
  const [hideUnchanged, setHideUnchanged] = useState(true);
  const [filterConflicts, setFilterConflicts] = useState(false);
  const [activeConflict, setActiveConflict] = useState("");
  const [dirty, setDirty] = useState(false);
  const [scopeDirty, setScopeDirty] = useState(false);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState("");
  const [notice, setNotice] = useState("");
  const [evidence, setEvidence] = useState<ManuscriptEditWorkspaceDto>();
  const [evidenceBlock, setEvidenceBlock] = useState("");
  const operating = useRef(false);
  const refs = useRef(new Map<string, HTMLDetailsElement>());
  const focusRestored = useRef(false);
  const root = useRef<HTMLElement>(null);
  const accept = (value: ManuscriptCollationWorkspaceDto) => {
    setData(value); setReturnIds(value.returnIds); setSelections(value.choices); setLabels(new Map(value.returns.map(item => [item.returnId, item.label])));
    setDirty(false); setScopeDirty(false);
    setEvidenceBlock(""); setSource(""); setSection(""); setActiveConflict("");
  };
  const read = (input: Record<string, unknown> = {}, signal?: AbortSignal) => researchRoomApi.kernel(projectId, "manuscript_collation_workspace", {
    input: { manuscriptId, historyId, ...(candidateId ? { candidateId } : {}), ...input },
  }, raw => decodeManuscriptCollationWorkspace(raw, manuscriptId, historyId, candidateId), signal);
  const error = (failure: unknown) => {
    const code = failure && typeof failure === "object" && "code" in failure ? String(failure.code) : failure instanceof Error ? failure.message : "";
    setFailed(say(`未能处理本次回件或合稿${code ? `（${code}）` : ""}。`, `Could not process this return or merge${code ? ` (${code})` : ""}.`));
  };
  useEffect(() => {
    const controller = new AbortController();
    void read({}, controller.signal).then(value => { if (!controller.signal.aborted) accept(value); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) error(failure); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => { controller.abort(); };
  }, [projectId, manuscriptId, historyId, candidateId]);
  useEffect(() => {
    const guard = (event: Event) => { if (dirty) event.preventDefault(); };
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    window.addEventListener("sestina-before-navigate", guard);
    window.addEventListener("beforeunload", beforeUnload);
    onDirtyChange(dirty);
    return () => { window.removeEventListener("sestina-before-navigate", guard); window.removeEventListener("beforeunload", beforeUnload); onDirtyChange(false); };
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!data || busy || !initialOpinionItemId || focusRestored.current) return;
    const control = root.current?.querySelector<HTMLButtonElement>(`[data-opinion-item="${CSS.escape(initialOpinionItemId)}"]`);
    if (!control) return;
    let details = control.closest("details");
    while (details) { details.open = true; details = details.parentElement?.closest("details") ?? null; }
    control.focus();
    focusRestored.current = true;
  }, [data, busy, initialOpinionItemId]);
  async function run(work: () => Promise<void>) {
    if (operating.current) return;
    operating.current = true; setBusy(true); setFailed(""); setNotice("");
    try { await work(); }
    catch (failure) { error(failure); }
    finally { setBusy(false); operating.current = false; }
  }
  const importReturn = () => run(async () => {
    const result = await revisionArchive(projectId, { operation: "return", manuscriptId, historyId, label: label.trim(), sentKind });
    if (result.cancelled) return;
    const value = await read();
    accept(value); setLabel("");
    setNotice(result.duplicate ? say("此回件已经登记。", "This Word return is already recorded.")
      : value.version > 0 ? say("已登记 Word 回件。已保存的合稿选择保持不变。勾选新回件后可重新比较。", "Word return recorded. The saved selections are unchanged. Select the new return to compare it.")
      : say("已登记 Word 回件。", "Word return recorded."));
  });
  // Every change to an author's choice replaces the array. A new comparison
  // computes different location IDs and cannot reuse unsaved choices safely.
  const choicesDirty = data !== undefined && selections !== data.choices;
  const previewScope = () => run(async () => {
    if (!data || data.stale || choicesDirty) return;
    const next = await read({ returnIds, localDraftId: data.localDraftId });
    setData(next); setSelections(next.choices); setDirty(!readOnly); setScopeDirty(false);
    setSection(""); setSource(""); setEvidenceBlock(""); setActiveConflict(""); setFilterConflicts(false);
    if (next.version && !next.choices.length) setNotice(say("回件组合已更改，请逐处核对。保存前可恢复上次的合稿选择。", "The set of returns changed. Review each passage or restore the saved selections before saving."));
  });
  const save = () => run(async () => {
    if (!data || scopeDirty) return;
    const result = await researchRoomApi.kernel(projectId, "manuscript_collation_save", { input: { manuscriptId, historyId, returnIds, localDraftId: data.localDraftId,
      choices: selections, expectedVersion: data.version, labels: [...labels].filter(([returnId, label]) => label.trim() && label !== data.returns.find(item => item.returnId === returnId)?.label).map(([returnId, label]) => ({ returnId, label: label.trim() })) } },
    raw => decodeManuscriptCollationWorkspace(raw, manuscriptId, historyId));
    accept(result); setNotice(say("已保存本次合稿选择。", "Merge selections saved."));
  });
  const intake = (returnId: string, paragraphId: string, durableId: string) => run(async () => {
    const value = await researchRoomApi.kernel(projectId, "manuscript_collation_opinion", {
      input: { manuscriptId, historyId, returnId, paragraphId, durableId },
    }, decodeOpinionWorkspace);
    const opinionItemId = value.round.items.length === 1 ? value.round.items[0]?.id : undefined;
    if (!opinionItemId) throw Error("invalid_opinions_projection");
    setData(current => current && ({
      ...current, returns: current.returns.map(item => item.returnId !== returnId ? item : { ...item,
        comments: item.comments.map(comment => comment.paragraphId === paragraphId && comment.durableId === durableId
          ? { ...comment, opinionCandidateId: value.roundCandidateId, opinionItemId } : comment),
      }),
    }));
  });
  const sections = new Map(data?.locations.map(item => [item.sectionId, item.sectionTitle]));
  const available = data?.locations.filter(item => (!section || item.sectionId === section) && (!source || item.returns.some(ret => ret.returnId === source && ret.changed)) &&
    (!hideUnchanged || item.kind !== "unchanged" || item.finalText === null || item.baselineText !== item.targetText) && (!filterConflicts || item.kind === "conflict")) ?? [];
  const conflicts = available.filter(item => item.kind === "conflict");
  function jumpConflict() {
    const next = conflicts[(conflicts.findIndex(item => item.locationId === activeConflict) + 1) % conflicts.length];
    if (!next) return;
    const element = refs.current.get(next.locationId);
    if (!element) return;
    setActiveConflict(next.locationId); element.open = true;
    element.querySelector("summary")?.focus({ preventScroll: true }); element.scrollIntoView({ block: "center" });
  }
  const labelFor = (item: CollationReturnDto) => labels.get(item.returnId) ?? item.label;
  const sentKindLabel: Record<SentKind, string> = {
    tracked: say("显示修订 Word", "Word with tracked changes"), ordinary: say("研究稿件 Word", "Word manuscript"), clean: say("Word 清洁稿", "Clean Word manuscript"),
    discussion: say("保留讨论 Word", "Word with discussion"), trackedDiscussion: say("显示修订并保留讨论的 Word", "Word with tracked changes and discussion"),
  };
  return <section ref={root} className="manuscript-edit manuscript-edit-stack" aria-label={say("协作者回件与合稿", "Collaborator returns and merge")} aria-busy={busy}>
    <h3>{say("协作者回件与合稿", "Collaborator returns and merge")}</h3>
    {failed && <p role="alert">{failed}</p>}{notice && <p role="status">{notice}</p>}
    {!data && busy && <p role="status">{say("正在读取发件和已保存回件…", "Loading the sent manuscript and saved returns…")}</p>}
    {!data && !busy && <Button type="button" onClick={() => void run(async () => { accept(await read()); })}>{say("重新读取回件", "Reload returns")}</Button>}
    {data && <>
      {data.historical && <p role="status">{say(`正在查看第 ${data.version} 次保存的历史合稿选择。`, `Viewing the historical merge selections saved as version ${data.version}.`)}</p>}
      <details><summary>{say("本次发件的确切版本", "Exact delivered versions")}</summary><p>{say("基线稿件", "Earlier manuscript")} <code>{data.baseRevisionId}</code> · {say("目标稿件", "Target manuscript")} <code>{data.targetRevisionId}</code></p></details>
      {!candidateId && <fieldset className="manuscript-edit-stack" disabled={busy || readOnly}><legend>{say("从这次发件接回协作者的 Word", "Import a collaborator's Word return for this delivery")}</legend>
        <div className="manuscript-edit-columns"><label>{say("新回件来源名称", "New return source label")}<input value={label} maxLength={128} onChange={event => { setLabel(event.currentTarget.value); }} /></label>
          <label>{say("发给此协作者的版本", "File sent to this collaborator")}<select value={sentKind} onChange={event => { setSentKind(event.currentTarget.value as typeof sentKind); }}>
            {sentKinds.map(kind => <option key={kind} value={kind}>{sentKindLabel[kind]}</option>)}
          </select></label></div>
        <Button type="button" disabled={dirty || !label.trim()} onClick={() => void importReturn()}>{say("选择 Word 回件", "Choose a Word return")}</Button>
        {choicesDirty ? <p role="status">{say("有尚未保存的作者选择。请先保存合稿进度或恢复已保存的选择，再更换参与比较的回件。", "Save your merge progress or restore the saved selections before changing which returns to compare.")}</p>
          : dirty && <p>{say("保留当前选择后再登记其他回件。", "Save current merge selections before registering another return.")}</p>}
      </fieldset>}
      {!data.returns.length && <p>{say("这次发件尚无回件。", "No Word returns have been recorded for this delivery.")}</p>}
      <div className="manuscript-edit-stack">{data.returns.filter(item => !candidateId || returnIds.includes(item.returnId)).map(item => <ReturnDetails key={item.returnId} item={item} label={labelFor(item)}
        selected={returnIds.includes(item.returnId)} {...{ en, busy, readOnly }} choicesDirty={dirty} stale={data.stale} historical={Boolean(candidateId)}
        onIntake={(paragraphId, durableId) => void intake(item.returnId, paragraphId, durableId)}
        {...(onOpinion ? { onOpinion } : {})} onSelect={checked => {
          setReturnIds(values => checked ? [...values, item.returnId] : values.filter(value => value !== item.returnId)); setScopeDirty(true); setDirty(!readOnly);
        }} onLabel={label => { setLabels(values => new Map(values).set(item.returnId, label)); setDirty(true); }}
        onOriginal={() => void run(async () => {
          const result = await revisionArchive(projectId, { operation: "saveReturn", manuscriptId, historyId, returnId: item.returnId });
          if (!result.cancelled) setNotice(say("已另存原始回件。", "Original Word return saved."));
        })} />)}</div>
      {scopeDirty && <Button type="button" disabled={busy} onClick={() => void previewScope()}>{say("比较所选回件", "Compare selected returns")}</Button>}
      {data.stale && !candidateId && <div className="action-row"><p role="status">{say("下面的选择对应上次处理时的稿件。", "The selections below belong to the manuscript used at the time of this merge.")}</p>
        <Button type="button" disabled={busy || readOnly || dirty} onClick={() => void run(async () => {
          const next = await read({ returnIds, localDraftId: data.latestDraftId, choices: [] });
          accept(next); setDirty(true);
        })}>{say("以最新本地稿重新比较", "Start a comparison with the latest local manuscript")}</Button></div>}
      {!scopeDirty && !!data.locations.length && <>
        <div className="manuscript-edit-controls">
          <label>{say("章节", "Section")}<select value={section} onChange={event => { setSection(event.currentTarget.value); }}><option value="">{say("全部章节", "All sections")}</option>
            {[...sections].map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>
          <label>{say("回件来源", "Return source")}<select value={source} onChange={event => { setSource(event.currentTarget.value); }}><option value="">{say("全部来源", "All sources")}</option>
            {data.returns.filter(item => returnIds.includes(item.returnId)).map(item => <option value={item.returnId} key={item.returnId}>{labelFor(item)}</option>)}</select></label>
          <label className="manuscript-edit-check"><input type="checkbox" checked={hideUnchanged} onChange={event => { setHideUnchanged(event.currentTarget.checked); }} />{say("折叠未变化内容", "Hide unchanged passages")}</label>
          <label className="manuscript-edit-check"><input type="checkbox" checked={filterConflicts} onChange={event => { setFilterConflicts(event.currentTarget.checked); }} />{say("只看冲突", "Conflicts only")}</label>
          <Button type="button" variant="quiet" disabled={!conflicts.length} onClick={jumpConflict}>{say("下一处冲突", "Next conflict")}</Button>
        </div>
        {!available.length && <p>{say("当前筛选范围没有变化。", "No passages match the current filters.")}</p>}
        <div className="manuscript-edit-stack">{available.map(item => {
          const choice = selections.find(selection => selection.locationId === item.locationId) ?? item.choice;
          const wording = selectedWording(item, choice);
          const excerpt = wording ?? (item.localText || item.targetText || (item.returns.find(value => value.text)?.text ?? item.baselineText));
          const summary = item.kind === "conflict" && wording != null ? say("冲突已裁决", "Conflict resolved by author")
            : kindText[item.kind][en ? 1 : 0] + " · " + (wording == null ? say("待决定", "Pending")
              : choice ? say("已选", "Selection made") : say("默认保留", "Preserved by default"));
          return <details key={item.locationId} className={`manuscript-edit-card${item.kind === "conflict" ? " manuscript-edit-conflict" : ""}`}
            ref={element => { if (element) refs.current.set(item.locationId, element); else refs.current.delete(item.locationId); }}>
            <summary>{item.sectionTitle} · {summary} · {wording === "" ? say("删除此处文字", "Remove this passage")
              : excerpt.trim().slice(0, 55) || say("空白字符变化", "Whitespace change")}</summary>
            <MergeLocation location={item} choice={choice} labels={labels} en={en} snapshot={Boolean(candidateId) || data.stale} readOnly={readOnly || busy || data.stale} onChoice={next => {
              setSelections(items => [...items.filter(item => item.locationId !== next.locationId), next]); setDirty(true);
            }} />
            <Button type="button" variant="quiet" disabled={busy} onClick={() => void run(async () => {
              if (evidence?.baseDraftId !== data.latestDraftId) setEvidence(await researchRoomApi.kernel(projectId, "manuscript_edit_workspace", { input: { manuscriptId } }, raw => decodeManuscriptEditWorkspace(raw, { manuscriptId })));
              setEvidenceBlock(item.blockId);
            })}>{data.stale ? say("查看最新本地稿此处的研究依据", "Inspect evidence in the latest local draft")
              : say("查看本地稿此处的研究依据", "Inspect research evidence in the local manuscript")}</Button>
            {evidenceBlock === item.blockId && evidence && <div className="manuscript-edit-stack">
              {evidence.blocks.find(block => block.blockId === item.blockId)?.evidence.map(row => <ManuscriptEvidenceDetails key={row.id} evidence={row} {...{ projectId, en }} />)}
              {!evidence.blocks.find(block => block.blockId === item.blockId)?.evidence.length && <p>{say("当前稿件此处无可展开的研究依据。", "No research evidence is available to expand for this location.")}</p>}
            </div>}
          </details>;
        })}</div>
      </>}
      {!candidateId && <div className="action-row">
        <Button type="button" disabled={busy || readOnly || scopeDirty || !dirty || data.stale} onClick={() => void save()}>{say("保存合稿进度", "Save merge progress")}</Button>
        {dirty && <Button type="button" variant="quiet" disabled={busy} onClick={() => void run(async () => { accept(await read()); })}>{say("恢复已保存的选择", "Restore saved selections")}</Button>}
        <Button type="button" variant="primary" disabled={busy || readOnly || dirty || !data.complete || data.stale || !data.edits.length} onClick={() => {
          onPrepare({ historyId, version: data.version, localDraftId: data.localDraftId, edits: data.edits });
        }}>{say("将合稿送入措辞复核", "Review the merged wording")}</Button>
      </div>}
      {data.complete && !data.edits.length && <p>{say("本次选择与本地稿件一致。", "These selections match the local manuscript.")}</p>}
    </>}
  </section>;
}
