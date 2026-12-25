import { useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeManuscriptEditCompare, type ManuscriptEditCompareDto, type ManuscriptEditWorkspaceDto } from "../../api/manuscript-edit-dto.js";
import type { RevisionDeliveryNavigationDto } from "../../api/revision-delivery-dto.js";
import { Button } from "../primitives/Button.js";
import { ManuscriptRecordedEdit, manuscriptText, manuscriptVersionLabel } from "./ManuscriptEditEvidence.js";
import { OpinionReplyTextComparison } from "./OpinionReplyTextComparison.js";

const changeLabel: Record<string, [string, string]> = {
  added: ["新增内容", "Added"], removed: ["移除内容", "Removed"], moved: ["位置变动", "Moved"], text: ["正文文字", "Text"],
  references: ["正文引用", "Cross-references"], caption: ["题注", "Caption"], sources: ["研究来源", "Sources"], review: ["依据复核", "Evidence review"],
  title: ["稿件题名", "Title"], figure: ["图形", "Figure"], table: ["表格", "Table"], language: ["语言", "Language"],
  terminology: ["术语", "Terminology"], section: ["章节结构", "Section structure"],
};

export function ManuscriptVersionComparison({ workspace, projectId, en, readOnly, onRecover, onOpenDraft, onOpenReply, onOpenDelivery }: {
  workspace: ManuscriptEditWorkspaceDto; projectId: string; en: boolean; readOnly: boolean;
  onRecover: (edit: { blockId: string; text: string; draftId: string }) => void;
  onOpenDraft: (draftId: string) => void;
  onOpenReply: (target: RevisionDeliveryNavigationDto) => void;
  onOpenDelivery: (historyId: string, candidateId?: string) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [before, setBefore] = useState(workspace.reply?.version.draftId !== workspace.baseDraftId && workspace.reply?.version.draftId ? workspace.reply.version.draftId
    : workspace.versions.findLast(v => v.revisionId && v.draftId !== workspace.baseDraftId)?.draftId ?? "");
  const [after, setAfter] = useState(workspace.baseDraftId);
  const [view, setView] = useState<ManuscriptEditCompareDto>();
  const [onlyChanges, setOnlyChanges] = useState(true);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const refs = useRef(new Map<string, HTMLDetailsElement>());
  const changed = view?.blocks.filter(value => value.fields.length > 0) ?? [];
  const visible = onlyChanges ? changed : view?.blocks ?? [];
  const currentEditable = new Set(workspace.blocks.filter(block => block.editable).map(block => block.blockId));
  const label = (key: string) => changeLabel[key]?.[en ? 1 : 0] ?? key;
  const clear = () => { setView(undefined); setActive(-1); setFailed(false); };

  async function compare() {
    if (!before || !after || before === after || busy) return;
    clear(); setBusy(true);
    try {
      const input = { manuscriptId: workspace.manuscriptId, beforeDraftId: before, afterDraftId: after };
      setView(await researchRoomApi.kernel(projectId, "manuscript_edit_compare", { input }, raw => decodeManuscriptEditCompare(raw, before, after)));
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  function jump(index: number) {
    const block = changed[index], details = block && refs.current.get(block.blockId);
    if (!details) return;
    setActive(index);
    details.open = true;
    details.querySelector("summary")?.focus({ preventScroll: true });
    details.scrollIntoView({ block: "center" });
  }
  const options = workspace.versions.map(value => <option key={value.draftId} value={value.draftId}>{manuscriptVersionLabel(value, en)}</option>);
  return <section className="manuscript-edit-stack" aria-label={say("稿件版本比较", "Manuscript version comparison")} aria-busy={busy}>
    <div className="manuscript-edit-columns">
      <label>{say("修改前版本", "Earlier version")}<select value={before} disabled={busy} onChange={event => { setBefore(event.currentTarget.value); clear(); }}><option value="">{say("选择版本", "Choose a version")}</option>{options}</select></label>
      <label>{say("比较的版本", "Version to compare")}<select value={after} disabled={busy} onChange={event => { setAfter(event.currentTarget.value); clear(); }}><option value="">{say("选择版本", "Choose a version")}</option>{options}</select></label>
    </div>
    <div className="action-row">
      <Button type="button" variant="primary" disabled={!before || !after || before === after || busy} onClick={() => void compare()}>{say("比较两版稿件", "Compare manuscript versions")}</Button>
      <Button type="button" variant="quiet" onClick={() => { onOpenDraft(workspace.baseDraftId); }}>{say("回到当前稿件", "Back to current manuscript")}</Button>
    </div>
    {failed && <p role="alert">{say("无法读取所选两版稿件，请重新选择。", "Could not read the selected versions. Choose the two versions again.")}</p>}
    {view && <>
      <div className="manuscript-edit-controls">
        <label className="manuscript-edit-check"><input type="checkbox" checked={onlyChanges} onChange={event => { setOnlyChanges(event.currentTarget.checked); }} />{say("只看变化位置", "Show changed passages only")}</label>
        <Button type="button" variant="quiet" disabled={active <= 0} onClick={() => { jump(active - 1); }}>{say("上一处稿件变化", "Previous manuscript change")}</Button>
        <Button type="button" variant="quiet" disabled={active >= changed.length - 1} onClick={() => { jump(active + 1); }}>{say("下一处稿件变化", "Next manuscript change")}</Button>
        <span aria-live="polite">{active < 0 ? say(`共 ${changed.length} 处`, `${changed.length} changed blocks`) : `${active + 1} / ${changed.length}`}</span>
      </div>
      {view.fields.length > 0 && <p>{view.fields.map(label).join(" · ")}</p>}
      {!visible.length && <p>{say("这两版没有可展示的内容块变化。", "There are no block changes to display for these versions.")}</p>}
      {visible.map((value, index) => {
        const section = value.after?.sectionTitle ?? value.before?.sectionTitle;
        const previous = visible[index - 1];
        const oldText = manuscriptText(value.before?.text ?? "", value.before), newText = manuscriptText(value.after?.text ?? "", value.after);
        const excerpt = newText.length ? newText : oldText;
        const beforeReferences = value.before?.references.map(ref => ref.label), afterReferences = value.after?.references.map(ref => ref.label);
        const current = workspace.blocks.find(block => block.blockId === value.blockId);
        const currentText = current?.text;
        const recoverableRanges = current?.editable && currentText === value.after?.text && !readOnly ? value.changes.filter(part =>
          ![...current.references, ...(value.before?.references ?? [])].some(ref => part.before.includes(ref.token) || part.after.includes(ref.token))) : [];
        const changedLocation = value.before?.sectionTitle !== value.after?.sectionTitle && value.before && value.after;
        const facts = [
          [say("对象", "Object"), value.before?.objectLabel, value.after?.objectLabel],
          [say("题注", "Caption"), value.before?.caption, value.after?.caption],
          [say("替代文本", "Alt text"), value.before?.altText, value.after?.altText],
          [say("说明", "Description"), value.before?.explanation, value.after?.explanation],
          [say("图形版本", "Figure revision"), value.before?.figureRevisionId, value.after?.figureRevisionId],
          [say("结果版本", "Results revision"), value.before?.resultRevisionId, value.after?.resultRevisionId],
          [say("运行来源", "Source runs"), value.before?.runIds?.join(" · "), value.after?.runIds?.join(" · ")],
        ].filter(([, old, next]) => Boolean(old ?? next) && (!onlyChanges || old !== next));
        return <div key={value.blockId} className="manuscript-edit-stack">
          {section !== (previous?.after?.sectionTitle ?? previous?.before?.sectionTitle) && <h3>{section}</h3>}
          <details ref={element => { if (element) refs.current.set(value.blockId, element); else refs.current.delete(value.blockId); }} className="manuscript-edit-card">
            <summary>{oldText !== newText ? say("文字变化", "Text changes") : value.fields.length ? value.fields.map(label).join(" · ") : say("正文", "Passage")}{value.fields.length > 0 && oldText === newText ? "" : ` · ${excerpt.slice(0, 64)}`}</summary>
            {changedLocation && <p>{value.before?.sectionTitle} → {value.after?.sectionTitle}</p>}
            {oldText !== newText ? <OpinionReplyTextComparison oldText={oldText} newText={newText} oldLabel={say("修改前", "Before")} newLabel={say("修改后", "After")} en={en} />
              : <blockquote className="manuscript-edit-text">{oldText}</blockquote>}
            {oldText !== newText && value.fields.some(field => field !== "text") && <p>{value.fields.filter(field => field !== "text").map(label).join(" · ")}</p>}
            {(beforeReferences?.length ?? 0) + (afterReferences?.length ?? 0) > 0 && <p>{say("正文引用", "Cross-references")} · {beforeReferences?.length ? beforeReferences.join("、") : "—"} → {afterReferences?.length ? afterReferences.join("、") : "—"}</p>}
            {(value.before?.reviewReason ?? value.after?.reviewReason) && <dl className="manuscript-edit-facts"><div><dt>{say("原依据复核理由", "Previous review reason")}</dt><dd>{value.before?.reviewReason ?? "—"}</dd></div><div><dt>{say("新依据复核理由", "Later review reason")}</dt><dd>{value.after?.reviewReason ?? "—"}</dd></div></dl>}
            {facts.length > 0 && <dl className="manuscript-edit-facts">{facts.map(([name, old, next]) => <div key={name}><dt>{name}</dt>
              <dd className="manuscript-edit-text">{old === next ? old : <>{old?.length ? old : "—"} → {next?.length ? next : "—"}</>}</dd></div>)}</dl>}
            {!!value.before && currentEditable.has(value.blockId) && !readOnly && value.before.text !== workspace.blocks.find(block => block.blockId === value.blockId)?.text &&
              <Button type="button" variant="quiet" onClick={() => { if (value.before) onRecover({ blockId: value.blockId, text: value.before.text, draftId: view.before.draftId }); }}>{say("取回此处历史文字", "Use this historical wording in a new draft")}</Button>}
            {recoverableRanges.length > 0 && currentText !== undefined && <details><summary>{say("仅取回某处历史文字", "Restore part of the historical wording")}</summary>
              <ol>{recoverableRanges.map(part => <li key={`${part.start}:${part.afterStart}`}>
                <blockquote className="manuscript-edit-text">{manuscriptText(part.after, value.after) || "∅"} → {manuscriptText(part.before, value.before) || "∅"}</blockquote>
                <Button type="button" variant="quiet" onClick={() => { onRecover({ blockId: value.blockId, text: currentText.slice(0, part.afterStart) + part.before + currentText.slice(part.afterEnd),
                  draftId: view.before.draftId }); }}>{say("用此处的原文字建立候选", "Use this original wording in a candidate")}</Button>
              </li>)}</ol>
            </details>}
            {value.history.map((item, historyIndex) => <ManuscriptRecordedEdit key={`${item.version.draftId}:${historyIndex}`} {...{ item, projectId, en, onOpenReply, onOpenDelivery, onOpenDraft }} />)}
          </details>
        </div>;
      })}
    </>}
  </section>;
}
