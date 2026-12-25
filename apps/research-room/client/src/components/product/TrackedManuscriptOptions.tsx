import type { TrackedManuscriptSelectionDto } from "../../api/revision-delivery-dto.js";

export function TrackedManuscriptOptions({ versions, targetRevisionId, value, onChange, en, includeResponseOptions = false }: {
  versions: { revisionId: string; title: string; version: number }[]; targetRevisionId: string | undefined;
  value: TrackedManuscriptSelectionDto | undefined; onChange: (value: TrackedManuscriptSelectionDto | undefined) => void;
  en: boolean; includeResponseOptions?: boolean;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const target = versions.find(item => item.revisionId === targetRevisionId);
  const candidates = target ? versions.filter(item => item.version < target.version) : versions.filter(item => item.revisionId !== targetRevisionId);
  return <fieldset className="revision-delivery-options"><legend>{say("Word 清洁稿与显示修订稿", "Clean Word manuscript and tracked changes")}</legend>
    <label className="revision-delivery-check"><input type="checkbox" checked={Boolean(value)} disabled={!value && (!targetRevisionId || !candidates.length)}
      onChange={event => { onChange(event.currentTarget.checked ? { baseRevisionId: "", author: "", includeChanges: false, includeEvidence: false } : undefined); }} />
      {say("附上清洁稿和 Word 原生修订稿", "Include a clean copy and native Word tracked changes")}
    </label>
    {value && <div className="revision-delivery-columns">
      <label>{say("对照的修改前正式版", "Earlier adopted version")}<select value={value.baseRevisionId} onChange={event => { onChange({ ...value, baseRevisionId: event.currentTarget.value }); }}>
        <option value="">{say("选择基线正式版", "Choose the earlier adopted version")}</option>
        {candidates.map(item => <option key={item.revisionId} value={item.revisionId}>{item.title} · v{item.version}</option>)}
        {value.baseRevisionId && !candidates.some(item => item.revisionId === value.baseRevisionId) && <option value={value.baseRevisionId} disabled>{say("请重新选择基线", "Choose the earlier version again")}</option>}
      </select></label>
      <label>{say("本次修订在 Word 中的署名", "Author name shown on tracked changes")}<input maxLength={128} value={value.author} onChange={event => { onChange({ ...value, author: event.currentTarget.value }); }} /></label>
      {includeResponseOptions && <>
        <label className="revision-delivery-check"><input type="checkbox" checked={value.includeChanges} onChange={event => {
          const includeChanges = event.currentTarget.checked;
          onChange({ ...value, includeChanges, includeEvidence: includeChanges && value.includeEvidence });
        }} />{say("在逐条回复中附上正式采纳的改文", "Include adopted manuscript changes in the response letter")}</label>
        <label className="revision-delivery-check"><input type="checkbox" checked={value.includeEvidence} disabled={!value.includeChanges} onChange={event => {
          onChange({ ...value, includeEvidence: event.currentTarget.checked });
        }} />{say("同时附上作者选用的研究依据", "Include the evidence selected by the author")}</label>
      </>}
    </div>}
  </fieldset>;
}
