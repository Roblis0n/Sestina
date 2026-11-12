import { useEffect, useRef, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import { decodeLocalJson, decodeReview, requireLocalValue, type KernelReviewDto } from "../../api/kernel-dto.js";
import type { MaterialListDto } from "../../api/material-dto.js";
import { decodeLiteratureRegister, decodeRegisterExportReply, type RegisterPreparationDto } from "../../api/literature-register-dto.js";
import { decodeMatrixSelection, evidenceFields, type MatrixSelectionRowDto } from "../../api/literature-dto.js";
import { authorMatrixErrorCode, authorMatrixScopeLabel, authorRowInput, decodeAuthorMaterial, decodeAuthorMatrix, type AuthorCitationDto, type AuthorField, type AuthorFieldState, type AuthorMaterialDto, type AuthorMatrixRowDto, type AuthorMatrixViewDto, type AuthorPreparationRefDto } from "../../api/author-matrix-dto.js";
import { Button } from "../primitives/Button.js";

type Say = (zh: string, en: string) => string;
const fieldLabels: Record<AuthorField, [string, string]> = { concept: ["问题或概念", "Question or concept"], context: ["研究对象与语境", "Object and context"], method: ["方法或论证方式", "Method or argument"], finding: ["作者归纳的发现或主张", "Author summary of findings or claims"], limitations: ["限制与反例", "Limits and counterexamples"] };
const stateLabels: Record<AuthorFieldState, [string, string]> = { reported: ["已填写作者归纳", "Author summary entered"], not_reported: ["材料未报告", "Not reported"], not_applicable: ["不适用", "Not applicable"], pending: ["待补充／复核", "Pending / review needed"] };
const emptyFields = () => ({ concept: "", context: "", method: "", finding: "", limitations: "" });
const preparationRef = (p: RegisterPreparationDto): AuthorPreparationRefDto => {
  const ref = (p.workflow.config as Record<string, unknown>).registerPreparation as AuthorPreparationRefDto | undefined;
  if (ref?.id !== p.id || typeof ref.digest !== "string") throw Error("register_preparation_missing");
  return ref;
};
function EditableAuthorRow({ row, index, busy, say, change, remove }: { row: AuthorMatrixRowDto; index: number; busy: boolean; say: Say; change: (patch: Partial<AuthorMatrixRowDto>) => void; remove: () => void }) {
  return <fieldset disabled={busy} className="author-evidence-row"><legend><label><input type="checkbox" checked={row.selected} onChange={(e) => { change({ selected: e.target.checked }); }} /> {say("采纳证据行", "Adopt evidence row")} {index + 1}</label></legend>
    <p>{say("文献条目", "Literature entry")}: {row.entryId} · {say("行身份", "Row identity")}: {row.id}</p>
    <p>{say("以下为作者归纳。原文位置核验只证明摘录存在，不判定归纳或解释成立。", "The fields below are author summaries. Location verification establishes that a quotation exists; it does not validate a summary or interpretation.")}</p>
    <div className="kernel-form-grid">{evidenceFields.map((field) => <div key={field}><label>{say(...fieldLabels[field])}<textarea aria-label={`${say(...fieldLabels[field])} ${index + 1}`} rows={2} value={row.fields[field]} onChange={(e) => { change({ fields: { ...row.fields, [field]: e.target.value } }); }} /></label><label>{say("字段状态", "Field status")}<select aria-label={`${say(...fieldLabels[field])} ${say("状态", "status")} ${index + 1}`} value={row.fieldStates[field]} onChange={(e) => { change({ fieldStates: { ...row.fieldStates, [field]: e.target.value as AuthorFieldState } }); }}>{Object.entries(stateLabels).map(([key, labels]) => <option key={key} value={key}>{say(...labels)}</option>)}</select></label></div>)}</div>
    <label>{say("作者对本项目的解释（未验证）", "Author interpretation for this project (unverified)")}<textarea aria-label={`${say("作者解释", "Author interpretation")} ${index + 1}`} value={row.interpretation} rows={3} onChange={(e) => { change({ interpretation: e.target.value }); }} /></label>
    <label>{say("作者笔记", "Author notes")}<textarea aria-label={`${say("作者笔记", "Author notes")} ${index + 1}`} value={row.note} rows={2} onChange={(e) => { change({ note: e.target.value }); }} /></label>
    <label>{say("待核与限制（每行一项）", "Unknowns and limits (one per line)")}<textarea aria-label={`${say("待核与限制", "Unknowns and limits")} ${index + 1}`} value={row.unverified.join("\n")} rows={2} onChange={(e) => { change({ unverified: e.target.value.split("\n").filter((s) => s.trim()) }); }} /></label>
    {row.citations.map((c, i) => <article key={`${c.sourceKey}:${c.start}:${c.end}:${i}`} className="author-evidence-citation"><blockquote>{c.quote}</blockquote><p>{say("仅原文位置已核验；对应字段", "Quotation position only; associated field")}: {c.field in fieldLabels ? say(...fieldLabels[c.field as AuthorField]) : c.field === "excerpt" ? say("独立摘录", "Original excerpt") : c.field === "note" ? say("作者笔记", "Author notes") : say("作者解释（待核）", "Author interpretation (unverified)")} · {c.sourceRef.revisionId} · {c.sourceRef.fragmentId} · [{c.start}, {c.end}) UTF-16</p><Button onClick={() => { change({ citations: row.citations.filter((_, j) => j !== i) }); }}>{say("移除此摘录", "Remove this quotation")} {i + 1}</Button></article>)}
    {!row.citations.length && <p>{say("此行尚无原文摘录；作者陈述保持待核。", "This row has no original quotation; author statements remain unverified.")}</p>}
    <Button variant="danger" onClick={remove}>{say("移除此证据行", "Remove this evidence row")} {index + 1}</Button>
  </fieldset>;
}

export function AuthorEvidenceMatrixPanel({ projectId, en, readOnly, materials, onReview }: { projectId: string; en: boolean; readOnly: boolean; materials: MaterialListDto; onReview: (review: KernelReviewDto) => void }) {
  const say: Say = (zh, english) => en ? english : zh;
  const scopeLabel = (value: string) => authorMatrixScopeLabel(value, en);
  const operationError = (code: string) => ["material_unavailable", "material_candidate_forgotten", "corrupt_state", "material_integrity_mismatch"].includes(code)
    ? say("确切来源已损坏、被遗忘或无法核验，依赖它的内容不可访问。", "The exact source is damaged, forgotten or unverifiable; dependent content cannot be accessed.")
    : code === "source_selection_required" ? say("来源依据已变化，请明确重新选择此行的材料关系与原文。", "The source basis changed. Explicitly reselect the material relation and original quotation for this row.")
    : ["literature_dependency_stale", "source_changed"].includes(code) ? say("确切旧来源仍可核验，但已有来源、规则或准备变化；请逐行重新选择来源并复核后，再采纳或准备综述。", "The exact old sources remain verifiable, but sources, rules or preparation changed. Reselect and review affected rows before adoption or synthesis.")
    : ["stale_revision", "stale_object", "literature_preview_changed", "revision_baseline_changed"].includes(code) ? say("已保存草稿或正式头已更新，当前预览不能覆盖它。请保留输入并核对新版本。", "The saved draft or formal head changed. This preview cannot overwrite it; retain your input and inspect the new version.")
    : say("操作未完成，已有草稿与当前输入保持。", "The operation did not complete; the saved draft and current input are retained.");
  const [view, setView] = useState<AuthorMatrixViewDto>(), [rows, setRows] = useState<AuthorMatrixRowDto[]>([]), [dirty, setDirty] = useState(false);
  const [preparations, setPreparations] = useState<RegisterPreparationDto[]>([]), [chosenPrep, setChosenPrep] = useState<RegisterPreparationDto>();
  const [source, setSource] = useState<AuthorMaterialDto>(), [linkId, setLinkId] = useState(""), [entryId, setEntryId] = useState("");
  const [rowTarget, setRowTarget] = useState(""), [quoteField, setQuoteField] = useState<AuthorCitationDto["field"]>("excerpt"), [range, setRange] = useState({ start: 0, end: 0 });
  const [quotationAction, setQuotationAction] = useState<"append" | "replace_source">("append");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState<"" | "quotation_added" | "draft_saved" | "rows_selected" | "cancelled" | "exported">(""), [reason, setReason] = useState("");
  const [savedMatrix, setSavedMatrix] = useState(""), [exportRef, setExportRef] = useState(""), [exportIds, setExportIds] = useState<string[]>([]), [exportRows, setExportRows] = useState<MatrixSelectionRowDto[]>([]);
  const [exports, setExports] = useState<{ readable: { candidateId: string }; structured: { candidateId: string } }>();
  const root = useRef<HTMLDetailsElement>(null), context = useRef<HTMLTextAreaElement>(null), dirtyRef = useRef(false), request = useRef<{ key: string; id: string } | null>(null);
  dirtyRef.current = dirty;
  const versions = materials.artifacts.filter((a) => !a.tombstone).flatMap((a) => a.revisions.flatMap((r) => r.managedMaterial?.authorMatrix ? [{ artifactId: a.id, revisionId: r.id, title: a.title, current: r.id === a.activeRevisionId, matrixId: r.managedMaterial.authorMatrix.matrixId }] : []));
  const fail = (e: unknown) => { setError(authorMatrixErrorCode(e)); };
  const act = async (work: () => Promise<void>) => { setBusy(true); setError(""); setNotice(""); try { await work(); } catch (e) { fail(e); } finally { setBusy(false); } };
  const assign = (v: AuthorMatrixViewDto) => { setView(v); setRows(v.document.rows); setDirty(false); setExports(undefined); setExportRef(""); setExportRows([]); setExportIds([]); };
  const loadPreparations = async () => { const data = await researchRoomApi.kernel(projectId, "workflow_register_read", { input: { offset: 0, limit: 20 } }, decodeLiteratureRegister); setPreparations(data.preparations); return data.preparations; };
  const openPreparation = async (id: string) => {
    if (root.current) { root.current.open = true; root.current.scrollIntoView({ block: "start" }); root.current.querySelector("summary")?.focus({ preventScroll: true }); }
    if (dirtyRef.current) throw Error("author_matrix_unsaved_edits");
    const list = await loadPreparations(), p = list.find((item) => item.id === id);
    if (!p) throw Error("register_preparation_missing");
    const v = await researchRoomApi.kernel(projectId, "workflow_author_matrix_open", { input: { preparation: preparationRef(p) } }, decodeAuthorMatrix);
    assign(v); setChosenPrep(p); setSource(undefined); setLinkId(""); setEntryId(""); setRowTarget("");
    if (root.current) { root.current.open = true; root.current.scrollIntoView({ block: "start" }); }
  };
  useEffect(() => {
    const open = (event: Event) => { const id = (event as CustomEvent<{ preparationId: string }>).detail.preparationId; void act(() => openPreparation(id)); };
    const leave = (event: Event) => { if (dirtyRef.current) { event.preventDefault(); const detail = (event as CustomEvent<{ discard?: () => void } | undefined>).detail; if (detail) detail.discard = () => { dirtyRef.current = false; }; } };
    window.addEventListener("sestina-author-matrix-open", open); window.addEventListener("sestina-before-navigate", leave);
    return () => { window.removeEventListener("sestina-author-matrix-open", open); window.removeEventListener("sestina-before-navigate", leave); };
  }, [projectId]);
  const changeRows = (next: AuthorMatrixRowDto[]) => { setRows(next); setDirty(JSON.stringify(next) !== JSON.stringify(view?.document.rows)); setExports(undefined); };
  const readMaterial = async (id: string, fragmentId?: string) => {
    if (!view || !chosenPrep) return;
    const s = await researchRoomApi.kernel(projectId, "workflow_author_matrix_material", { input: { matrixId: view.document.matrixId, linkId: id, preparation: preparationRef(chosenPrep), ...(fragmentId ? { fragmentId } : {}) } }, decodeAuthorMaterial);
    setSource(s); setRange({ start: 0, end: 0 });
  };
  const relations = chosenPrep?.relations ?? view?.relations ?? [];
  const sourceLinks = [...new Map(relations.map((r) => [r.linkId, r])).values()];
  const entryTitle = (id: string) => chosenPrep?.entrySummaries?.find((e) => e.entryId === id)?.title ?? view?.document.preparations.flatMap((p) => p.entries).find((e) => e.entryId === id)?.projection?.title ?? id;
  const addQuote = () => {
    if (!view || !source?.fragment || !entryId || range.end <= range.start || !chosenPrep) return;
    const selectedRelation = relations.find((r) => r.entryId === entryId && r.artifactId === source.material.artifactId && r.revisionId === source.material.revisionId && r.part === source.link.part && r.providedCoverage === source.link.providedCoverage);
    if (!selectedRelation) throw Error("author_matrix_entry_required");
    const quote = source.fragment.text.slice(range.start, range.end);
    const citation = { linkId: selectedRelation.linkId, sourceKey: `${source.material.artifactId}:${source.material.revisionId}:${source.fragment.id}`, start: range.start, end: range.end, quote, field: quoteField, sourceRef: { ...source.fragment.sourceRef, artifactId: source.material.artifactId, revisionId: source.material.revisionId, fragmentId: source.fragment.id }, locator: source.fragments.find((f) => f.id === source.fragment?.id)?.locator ?? {} } as AuthorCitationDto;
    if (rowTarget) {
      const row = rows.find((r) => r.id === rowTarget);
      if (!row || (quotationAction === "append" && row.entryId !== entryId)) throw Error("author_matrix_entry_mismatch");
      changeRows(rows.map((r) => r.id === rowTarget ? quotationAction === "replace_source"
        ? { ...r, entryId, linkId: selectedRelation.linkId, materialId: selectedRelation.artifactId, sourcePreparation: preparationRef(chosenPrep), citations: [citation] }
        : { ...r, citations: [...r.citations, citation] } : r));
    } else {
      const row: AuthorMatrixRowDto = { id: crypto.randomUUID(), entryId, linkId: selectedRelation.linkId, materialId: selectedRelation.artifactId, sourcePreparation: preparationRef(chosenPrep), selected: true, fields: emptyFields(), fieldStates: { concept: "pending", context: "pending", method: "pending", finding: "pending", limitations: "pending" }, note: "", interpretation: "", citations: [citation], unverified: [] };
      changeRows([...rows, row]); setRowTarget(row.id);
    }
    setNotice("quotation_added");
  };
  const save = () => void act(async () => {
    if (!view || !chosenPrep) return;
    const input = { matrixId: view.document.matrixId, preparation: preparationRef(chosenPrep), expectedDraftId: view.draftId, rows: rows.map(authorRowInput) }, key = JSON.stringify(input);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    const v = await researchRoomApi.kernel(projectId, "workflow_author_matrix_save", { input: { ...input, requestId: request.current.id } }, decodeAuthorMatrix);
    assign(v); request.current = null; setNotice("draft_saved");
  });
  const adopted = view?.adopted ?? [];
  const selectedAdoption = adopted.find((a) => a.revisionId === exportRef);
  return <details className="kernel-workflow-panel author-evidence-matrix" ref={root}><summary>{say("作者证据矩阵（本地整理）", "Author evidence matrix (local editing)")}</summary>
    <p>{say("从已保存的清单准备打开真实材料、选择原文并整理证据；保存、审议采纳和导出均不调用模型。", "Open real materials from a saved register preparation, select original text and organize evidence. Saving, Review adoption and export do not call a model.")}</p>
    {error && <p role="alert">{operationError(error)} ({error})</p>}{notice && <p role="status">{({ quotation_added: say("已加入当前编辑，保存时将重新核对原文与位置。", "Added to the current edit. Source text and exact positions will be rechecked on save."), draft_saved: say("作者草稿已保存，尚未正式采纳。", "Author draft saved; it has not been adopted."), rows_selected: say("已选择此正式版本全部行；可逐行取消。", "All rows of this formal revision selected; deselect individual rows as needed."), cancelled: say("已取消保存，未写入文件。", "Save cancelled; no file was written."), exported: say("矩阵文件已保存。", "Matrix file saved.") })[notice]}</p>}
    <fieldset disabled={busy || dirty}><legend>{say("恢复已保存作者矩阵", "Resume a saved author matrix")}</legend><label>{say("已采纳作者矩阵", "Adopted author matrix")}<select aria-label={say("已采纳作者矩阵", "Adopted author matrix")} value={savedMatrix} onChange={(e) => { setSavedMatrix(e.target.value); }}><option value="">{say("选择确切版本", "Choose an exact revision")}</option>{versions.map((v) => <option key={v.revisionId} value={v.revisionId}>{v.title} · {v.current ? say("当前", "Current") : say("历史", "History")} · {v.revisionId}</option>)}</select></label><Button disabled={!savedMatrix} onClick={() => void act(async () => { const selected = versions.find((v) => v.revisionId === savedMatrix); if (!selected) return; const v = await researchRoomApi.kernel(projectId, "workflow_author_matrix_read", { input: { matrixId: selected.matrixId } }, decodeAuthorMatrix); assign(v); const list = await loadPreparations(); setChosenPrep(list.find((p) => p.id === v.document.preparation.id)); setSource(undefined); })}>{say("恢复此矩阵最新草稿", "Resume latest draft for this matrix")}</Button><Button onClick={() => void act(async () => { await loadPreparations(); })}>{say("读取已保存准备", "Load saved preparations")}</Button></fieldset>
    {!view && preparations.map((p) => <p key={p.id}>{p.question} · {p.extractionGoal} <Button disabled={busy || readOnly} onClick={() => void act(() => openPreparation(p.id))}>{say("作者整理证据", "Organize author evidence")}</Button></p>)}
    {view && <>
      <h4>{view.document.question}</h4><p>{view.document.extractionGoal} · {say("来源：本地作者", "Source: local author")} · {say("草稿版本", "Draft version")} {view.document.version}</p>
      <p>{say("准备文献条目分母", "Preparation literature denominator")}: {view.document.coverage.entryCount} · {say("证据行", "Evidence rows")}: {rows.length} · {say("缺材料／范围缺口", "Missing material / scope gaps")}: {view.document.coverage.missing.length}</p>
      <details open><summary>{say("准备依据、材料关系与缺口", "Preparation basis, material relations and gaps")}</summary>{view.document.preparations.map((p) => <article key={p.reference.id}><p>{say("确切准备", "Exact preparation")}: {p.reference.id} · {p.reference.revision} · {p.reference.digest}</p><p>{say("筛选规则", "Screening rules")}: {p.rules.rules}</p><ul>{p.preparation.entryIds.map((id) => <li key={id}>{entryTitle(id)} · {id}{!p.preparation.relations.some((r) => r.entryId === id) && ` · ${say("缺少关联材料", "No linked material")}`}</li>)}</ul></article>)}<ul>{view.document.coverage.missing.map((m, i) => <li key={`${m.entryId}:${i}`}>{entryTitle(m.entryId)} · {scopeLabel(m.reason)}</li>)}</ul>
        <ul>{view.document.coverage.materials.map((m) => <li key={`${m.artifactId}:${m.revisionId}`}>{m.name} · {m.revisionId} · {say("提供范围", "Supplied scope")}: {scopeLabel(m.providedScope)} · {say("解析状态", "Parsing")}: {scopeLabel(m.availability)} · {say("已解析字符／片段", "Parsed characters / fragments")}: {m.suppliedCharacters}/{m.suppliedFragments} · {say("作者确认片段", "Author-confirmed ranges")}: {m.authorConfirmedRanges.length} · {say("模型读取记录", "Model read records")}: {m.modelReadRanges.length}{m.gaps.length > 0 && <p>{m.gaps.map(scopeLabel).join("; ")}</p>}</li>)}</ul><p>{say("作者确认只覆盖选定摘录，不等于已读全文；提供范围、解析范围与模型实际读取分别记录。", "Author confirmation covers selected quotations and does not mean the full text has been read. Supplied scope, parsing scope and model reads are recorded separately.")}</p>
      </details>
      {view.dependencyStates.map((d, i) => <p key={i} role={d.state === "current" ? undefined : "status"}>{d.rowId ?? d.artifactId ?? ""} · {["stale", "needs_review"].includes(d.state) ? say("仍可核验，已有来源变化，需逐行复核", "Still verifiable; sources changed, review the affected rows") : d.state === "unavailable" ? say("来源损坏、被遗忘或不可核验", "Source damaged, forgotten or unverifiable") : say("来源当前有效", "Source current")}{d.reason && ` · ${d.reason}`}</p>)}
      <fieldset disabled={busy || readOnly}><legend>{say("明确选择本次补充证据的准备", "Explicit preparation for added evidence")}</legend><select aria-label={say("本次证据准备", "Preparation for this edit")} value={chosenPrep?.id ?? ""} onChange={(e) => { const p = preparations.find((p) => p.id === e.target.value); setChosenPrep(p); setSource(undefined); setLinkId(""); setEntryId(""); }}><option value="">{say("选择已保存准备", "Choose a saved preparation")}</option>{preparations.map((p) => <option key={p.id} value={p.id}>{p.question} · {p.id} · {scopeLabel(p.state)}</option>)}</select><p>{say("选择新准备不会迁移旧引文或改写作者结论。需重新选取对应原文后保存。", "Choosing another preparation does not migrate old quotations or rewrite conclusions. Select the corresponding original text explicitly before saving.")}</p></fieldset>
      <fieldset disabled={busy || readOnly || !chosenPrep}><legend>{say("打开材料并选取原文", "Open material and select original text")}</legend>
        <label>{say("准备内材料关系", "Material link within preparation")}<select aria-label={say("准备内材料关系", "Material link within preparation")} value={linkId} onChange={(e) => { setLinkId(e.target.value); setSource(undefined); setEntryId(""); setRange({ start: 0, end: 0 }); }}><option value="">{say("选择材料版本与部分", "Choose a material revision and part")}</option>{sourceLinks.map((r) => <option key={r.linkId} value={r.linkId}>{chosenPrep?.materialSummaries?.find((m) => m.revisionId === r.revisionId)?.name ?? r.artifactId} · {r.revisionId} · {scopeLabel(r.part)} · {scopeLabel(r.providedCoverage)}</option>)}</select></label>
        <Button disabled={!linkId} onClick={() => void act(() => readMaterial(linkId))}>{say("打开真实材料", "Open real material")}</Button>
        {source && <><p>{source.material.name} · {source.material.revisionId} · {scopeLabel(source.material.availability)} · {source.material.gaps.map(scopeLabel).join("; ")}</p>
          <label>{say("本行所属文献条目（明确选择）", "Literature entry for this row (choose explicitly)")}<select aria-label={say("本行所属文献条目", "Literature entry for this row")} value={entryId} onChange={(e) => { setEntryId(e.target.value); setRowTarget(""); }}><option value="">{say("选择现有书目关系", "Choose an existing bibliography relation")}</option>{relations.filter((r) => r.artifactId === source.material.artifactId && r.revisionId === source.material.revisionId && r.part === source.link.part && r.providedCoverage === source.link.providedCoverage).map((r) => <option key={r.linkId} value={r.entryId}>{entryTitle(r.entryId)} · {r.entryId} · {scopeLabel(r.part)} · {scopeLabel(r.providedCoverage)}</option>)}</select></label>
          <label>{say("材料片段与真实位置", "Material fragment and actual location")}<select aria-label={say("材料片段", "Material fragment")} value={source.fragment?.id ?? ""} onChange={(e) => { if (e.target.value) void act(() => readMaterial(linkId, e.target.value)); }}><option value="">{say("选择片段查看上下文", "Choose a fragment to inspect context")}</option>{source.fragments.map((f, i) => <option key={f.id} value={f.id}>{say("片段", "Fragment")} {i + 1} · {JSON.stringify(f.locator)}</option>)}</select></label>
          {source.fragment && <><label>{say("原文上下文（选择确切文字）", "Original context (select exact text)")}<textarea ref={context} className="author-source-context" aria-label={say("原文上下文", "Original context")} readOnly rows={10} value={source.fragment.text} onSelect={(e) => { setRange({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd }); }} /></label><p>{say("所选片段内位置（右端不含）", "Selected fragment position (end exclusive)")}: [{range.start}, {range.end}) UTF-16</p><blockquote>{source.fragment.text.slice(range.start, range.end)}</blockquote>
            <label>{say("摘录对应字段", "Quotation field")}<select aria-label={say("摘录对应字段", "Quotation field")} value={quoteField} onChange={(e) => { setQuoteField(e.target.value as AuthorCitationDto["field"]); }}><option value="excerpt">{say("独立原文摘录", "Original excerpt")}</option>{evidenceFields.map((f) => <option key={f} value={f}>{say(...fieldLabels[f])}</option>)}<option value="note">{say("作者笔记", "Author notes")}</option><option value="interpretation">{say("作者解释的待核依据", "Unverified basis for author interpretation")}</option></select></label>
            <label>{say("摘录操作", "Quotation action")}<select aria-label={say("摘录操作", "Quotation action")} value={quotationAction} onChange={(e) => { setQuotationAction(e.target.value as typeof quotationAction); setRowTarget(""); }}><option value="append">{say("加入摘录，保留已有来源", "Add quotation and retain existing sources")}</option><option value="replace_source">{say("明确重新绑定所选行的来源与摘录", "Explicitly replace the selected row's sources and quotations")}</option></select></label>
            <label>{say("加入位置", "Add quotation to")}<select aria-label={say("摘录加入位置", "Quotation destination")} value={rowTarget} onChange={(e) => { setRowTarget(e.target.value); }}><option value="">{say("新增证据行", "New evidence row")}</option>{rows.filter((r) => quotationAction === "replace_source" || r.entryId === entryId).map((r) => <option key={r.id} value={r.id}>{say("现有行", "Existing row")} {rows.indexOf(r) + 1} · {r.fields.concept || r.id}</option>)}</select></label>
            {quotationAction === "replace_source" && rowTarget && <p role="status">{say("将以明确选定的书目关系和这条新摘录替换所选行的全部旧引文；作者归纳、笔记与其他行保持。保存后仍需正式审议。", "This explicitly selected bibliography relation and new quotation will replace all old quotations of this row. Author summaries, notes and other rows remain. Saving still requires a later Review.")}</p>}
            <Button disabled={!entryId || range.end <= range.start} onClick={() => { try { addQuote(); } catch (e) { fail(e); } }}>{say("加入所选原文摘录", "Add selected original quotation")}</Button>
          </>}
        </>}
      </fieldset>
      {rows.map((row, i) => <EditableAuthorRow key={row.id} row={row} index={i} say={say} busy={busy || readOnly} change={(patch) => { changeRows(rows.map((r) => r.id === row.id ? { ...r, ...patch } : r)); }} remove={() => { changeRows(rows.filter((r) => r.id !== row.id)); if (rowTarget === row.id) setRowTarget(""); }} />)}
      <div className="kernel-actions"><Button disabled={busy || readOnly || !chosenPrep} onClick={save}>{say("保存作者草稿", "Save author draft")}</Button><Button disabled={busy || dirty || !view.draftId} onClick={() => void act(async () => { assign(await researchRoomApi.kernel(projectId, "workflow_author_matrix_read", { input: { matrixId: view.document.matrixId } }, decodeAuthorMatrix)); await loadPreparations(); })}>{say("重新打开已保存草稿", "Reopen saved draft")}</Button></div>
      {dirty && <p role="status">{say("尚有未保存修改；正式审议前须保存。", "Unsaved edits must be saved before Review.")}</p>}
      {view.draftId && !dirty && <><details><summary>{say("已保存完整矩阵预览", "Complete saved matrix preview")}</summary><pre className="kernel-json">{view.markdown}</pre></details><label>{say("作者矩阵采纳理由", "Author matrix adoption reason")}<textarea aria-label={say("作者矩阵采纳理由", "Author matrix adoption reason")} rows={2} value={reason} onChange={(e) => { setReason(e.target.value); }} /></label><p>{adopted.some((a) => a.current) ? say("本次采纳将追加到同一矩阵的版本历史。", "This adoption appends to the same matrix history.") : say("草稿首次采纳将建立正式矩阵。", "The first adoption creates the formal matrix.")}</p><Button disabled={busy || readOnly || !reason.trim() || !rows.some((r) => r.selected)} onClick={() => void act(async () => { const target = adopted.find((a) => a.current); const review = await researchRoomApi.kernel(projectId, "workflow_author_matrix_prepare", { input: { matrixId: view.document.matrixId, draftId: view.draftId, previewHash: view.previewHash, reason, target: target ? { artifactId: target.artifactId, revisionId: target.revisionId } : null } }, decodeReview); onReview(review); })}>{say("作者矩阵送入正式审议", "Send author matrix to Review")}</Button></>}
      {adopted.length > 0 && <fieldset disabled={busy}><legend>{say("已采纳版本、所选行导出及综述接续", "Adopted versions, selected-row export and synthesis")}</legend><label>{say("正式矩阵版本", "Formal matrix revision")}<select aria-label={say("正式矩阵版本", "Formal matrix revision")} value={exportRef} onChange={(e) => { setExportRef(e.target.value); setExportIds([]); setExportRows([]); setExports(undefined); }}><option value="">{say("明确选择正式版本", "Choose a formal revision explicitly")}</option>{adopted.map((a) => <option key={a.revisionId} value={a.revisionId}>{a.current ? say("当前", "Current") : say("历史", "Historical")} · {a.revisionId}</option>)}</select></label>
        {selectedAdoption && <><Button onClick={() => void act(async () => { const data = await researchRoomApi.kernel(projectId, "workflow_literature_matrix", { input: { artifactId: selectedAdoption.artifactId, revisionId: selectedAdoption.revisionId } }, decodeMatrixSelection); setExportRows(data.document.rows); setExportIds(data.document.rows.map((r) => r.id)); setNotice("rows_selected"); })}>{say("选择此正式版本的行", "Select rows of this formal revision")}</Button>
          {exportRows.map((r, i) => <label key={r.id}><input type="checkbox" checked={exportIds.includes(r.id)} onChange={(e) => { setExportIds((old) => e.target.checked ? [...old, r.id] : old.filter((id) => id !== r.id)); setExports(undefined); }} />{say("导出行", "Export row")} {i + 1} · {r.fields.concept || r.id}</label>)}
          <Button disabled={!exportIds.length || readOnly} onClick={() => void act(async () => { setExports(await researchRoomApi.kernel(projectId, "workflow_author_matrix_export", { input: { artifactId: selectedAdoption.artifactId, revisionId: selectedAdoption.revisionId, entryIds: exportIds } }, decodeLocalJson) as typeof exports); })}>{say("准备所选矩阵行导出", "Prepare selected matrix row exports")}</Button>
          {exports && ([ ["readable", "保存矩阵 Markdown", "Save matrix Markdown"], ["structured", "保存矩阵结构化记录", "Save matrix structured record"] ] as const).map(([kind, zh, english]) => <Button key={kind} onClick={() => void act(async () => { const session = await researchRoomApi.kernelSession(); const result = await requireLocalValue(desktop()).methods.exportMaterial({ projectId, sessionGeneration: session.sessionGeneration, candidateId: exports[kind].candidateId, part: "original" }); if (!result.ok) throw new ResearchRoomApiError(result.error?.code ?? "operation_failed", "", true, result.error?.reasons ?? []); const status = decodeRegisterExportReply(result.value); setNotice(status === "cancelled" ? "cancelled" : "exported"); })}>{say(zh, english)}</Button>)}
          <Button onClick={() => { window.dispatchEvent(new CustomEvent("sestina-literature-select", { detail: selectedAdoption })); }}>{say("用此作者矩阵准备综述", "Prepare synthesis from this author matrix")}</Button>
        </>}
      </fieldset>}
    </>}
  </details>;
}
