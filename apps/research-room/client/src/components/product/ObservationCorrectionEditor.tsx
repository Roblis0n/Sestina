import { sameCorrectionVersion, type CorrectionInput, type CorrectionPageDto, type ObservationCorrectionDto } from "../../api/observation-correction-dto.js";
import { Button } from "../primitives/Button.js";

export interface ObservationEdit { record: number; column: string; replacement: string; reason: string }
export const emptyObservationEdit: ObservationEdit = { record: 0, column: "", replacement: "", reason: "" };
export const correctionPageLimit = 20;

export function correctionSelection(page: CorrectionPageDto, edit: ObservationEdit): CorrectionInput | undefined {
  const { artifactId, revisionId } = page.observation;
  const record = page.rows.find(row => row.record === edit.record);
  const original = record?.values[page.columns.indexOf(edit.column)];
  if (original === undefined || original.length > 4096 || original === edit.replacement || !edit.reason.trim() || edit.replacement.length > 4096 || edit.reason.length > 4096) return;
  return { observation: { artifactId, revisionId }, ...edit, original, reason: edit.reason.trim() };
}

export function correctionPreviewMatches(page: CorrectionPageDto, edit: ObservationEdit, preview: ObservationCorrectionDto): boolean {
  const selected = correctionSelection(page, edit);
  const location = page.rows.find(row => row.record === edit.record);
  return Boolean(selected && location && preview.candidateId === null &&
    sameCorrectionVersion(page.observation, preview.observation) && page.observation.digest === preview.observation.digest &&
    page.rowTotal === preview.rowTotal && location.line === preview.line && location.endLine === preview.endLine &&
    preview.record === selected.record && preview.column === selected.column && preview.original === selected.original &&
    preview.replacement === selected.replacement && preview.reason === selected.reason);
}

function lines(line: number, endLine: number, en: boolean) {
  const span = line === endLine ? line : `${line}–${endLine}`;
  return en ? `CSV ${line === endLine ? "line" : "lines"} ${span}` : `CSV 第 ${span} 行`;
}

export function ObservationCorrectionDifference({ correction, en }: { correction: ObservationCorrectionDto; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const cell = (value: string) => value.length ? <code className="correction-cell">{value}</code> : <em>{say("空字段", "Empty cell")}</em>;
  return <div className="correction-inset">
    <p>{correction.observation.name} · v{correction.observation.version} · {say("数据记录", "Record")} {correction.record} · {lines(correction.line, correction.endLine, en)} · {correction.column}</p>
    <dl className="correction-grid">
      <div><dt>{say("原值", "Original value")}</dt><dd>{cell(correction.original)}</dd></div>
      <div><dt>{say("更正值", "Corrected value")}</dt><dd>{cell(correction.replacement)}</dd></div>
      <div><dt>{say("更正理由", "Reason for correction")}</dt><dd>{correction.reason}</dd></div>
    </dl>
    <details><summary>{say("文件摘要与记录数", "File digests and record count")}</summary>
      <dl><dt>{say("原版本摘要", "Original version SHA-256")}</dt><dd><code>{correction.observation.digest}</code></dd>
        <dt>{say("更正文件摘要", "Corrected file SHA-256")}</dt><dd><code>{correction.outputDigest}</code></dd>
        <dt>{say("数据记录数", "Records")}</dt><dd>{correction.rowTotal}</dd></dl>
    </details>
  </div>;
}

export function ObservationCorrectionEditor({ en, readOnly, busy, page, edit, preview, onEdit, onPage, onPreview, onSave }: {
  en: boolean; readOnly: boolean; busy: boolean; page: CorrectionPageDto; edit: ObservationEdit; preview?: ObservationCorrectionDto;
  onEdit: (edit: ObservationEdit) => void; onPage: (offset: number) => void; onPreview: () => void; onSave: () => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const selected = page.rows.find(row => row.record === edit.record);
  const original = selected?.values[page.columns.indexOf(edit.column)];
  const canPreview = Boolean(correctionSelection(page, edit));
  const verified = preview && correctionPreviewMatches(page, edit, preview);
  const fieldText = (value: string | undefined) => value?.length ? value : say("空字段", "Empty cell");
  return <>
    <div className="correction-actions" role="group" aria-label={say("观测记录分页", "Observation record pages")}>
      <Button type="button" variant="quiet" disabled={busy || !page.offset} onClick={() => { onPage(Math.max(0, page.offset - correctionPageLimit)); }}>{say("上一页", "Previous page")}</Button>
      <span role="status">{page.rows.length ? `${page.offset + 1}–${page.offset + page.rows.length} / ${page.rowTotal}` : `0 / ${page.rowTotal}`}</span>
      <Button type="button" variant="quiet" disabled={busy || page.offset + page.rows.length >= page.rowTotal} onClick={() => { onPage(page.offset + correctionPageLimit); }}>{say("下一页", "Next page")}</Button>
    </div>
    <div className="correction-grid">
      <label>{say("数据记录", "Data record")}
        <select value={edit.record || ""} disabled={busy} onChange={e => { onEdit({ ...emptyObservationEdit, record: Number(e.target.value), reason: edit.reason }); }}>
          <option value="">{say("选择记录", "Choose a record")}</option>
          {page.rows.map(row => <option key={row.record} value={row.record}>{row.record} · {lines(row.line, row.endLine, en)}</option>)}
        </select>
      </label>
      <label>{say("要更正的字段", "Field to correct")}
        <select value={edit.column} disabled={busy || !selected} onChange={e => { onEdit({ ...edit, column: e.target.value, replacement: selected?.values[page.columns.indexOf(e.target.value)] ?? "" }); }}>
          <option value="">{say("选择字段", "Choose a field")}</option>
          {page.columns.map((column, index) => <option key={column} value={column}>{column}{selected ? ` · ${fieldText(selected.values[index]?.replaceAll(/[\r\n]/gu, " ").slice(0, 60))}` : ""}</option>)}
        </select>
      </label>
    </div>
    {selected && <details><summary>{say("查看所选记录", "Inspect selected record")} · {lines(selected.line, selected.endLine, en)}</summary>
      <dl className="correction-grid">{page.columns.map((column, index) => <div key={column}><dt>{column}</dt><dd className="correction-cell">{fieldText(selected.values[index])}</dd></div>)}</dl>
    </details>}
    {original !== undefined && <>
      <p>{say("原值", "Original value")} · <code className="correction-cell">{fieldText(original)}</code></p>
      {original.length > 4096 && <p role="status">{say("该字段超过可逐格更正的长度。", "This field exceeds the single-cell correction limit.")}</p>}
      <fieldset className="correction-form" disabled={busy || readOnly}>
        <legend>{say("更正内容", "Correction")}</legend>
        <label>{say("更正值", "Corrected value")}<textarea rows={2} maxLength={4096} value={edit.replacement} onChange={e => { onEdit({ ...edit, replacement: e.target.value }); }} /></label>
        <label>{say("更正理由", "Reason for correction")}<textarea rows={2} maxLength={4096} value={edit.reason} onChange={e => { onEdit({ ...edit, reason: e.target.value }); }} /></label>
        <Button type="button" disabled={!canPreview} onClick={onPreview}>{say("预览精确差异", "Preview exact difference")}</Button>
      </fieldset>
    </>}
    {verified && <div>
      <h3>{say("单字段差异", "Single-cell difference")}</h3>
      <ObservationCorrectionDifference correction={preview} en={en} />
      <Button type="button" disabled={busy || readOnly} onClick={onSave}>{say("保存更正候选", "Save correction candidate")}</Button>
    </div>}
  </>;
}
