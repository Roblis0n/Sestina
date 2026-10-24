import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import { decodeManuscriptPrepareAdoption, decodeManuscriptRead, decodeManuscripts, type ManuscriptReadDto } from "../../api/manuscript-dto.js";
import { decodeExternalCandidates, decodeExternalComparison, decodeExternalSave, decodeExternalSnapshot, type ExternalBlockDto, type ExternalCandidateSummaryDto, type ExternalComparisonDto, type ExternalIssueDto, type ExternalMappingDto, type ExternalResolutionDto, type ExternalSnapshotDto } from "../../api/manuscript-external-dto.js";
import type { KernelReviewDto } from "../../api/kernel-dto.js";
import { Button } from "../primitives/Button.js";
import { externalDetailLabel } from "./manuscript-external-labels.js";

interface Baseline { draftId: string; revisionId: string; receiptId: string; title: string }
const keyOf = (block: { sectionId: string; blockId: string }) => `${block.sectionId}:${block.blockId}`;
export function externalStatusLabel(status: ExternalBlockDto["status"], en: boolean) {
  const labels = { unchanged: ["无变化", "Unchanged"], external_only: ["仅外部修改", "External edit"], local_only: ["仅本地修改，保留当前稿", "Local edit; keep current"], conflict: ["双方修改：需要选择", "Both changed: choose a resolution"], converged: ["双方修改结果相同", "Same result on both sides"] };
  return labels[status][en ? 1 : 0];
}
function Issues({ values, en }: { values: ExternalIssueDto[]; en: boolean }) {
  return values.length ? <ul>{values.map((issue, index) => <li key={`${issue.code}:${index}`}>{externalDetailLabel(issue.code, en, issue.message)}{issue.locator && <small> · {en ? "Location" : "位置"}: {typeof issue.locator === "string" ? issue.locator : JSON.stringify(issue.locator)}</small>}</li>)}</ul> : null;
}
export function ManuscriptExternalPanel({ projectId, manuscriptId, en, readOnly, editorDirty, onOpen, onReview, onPendingAdoption }: {
  projectId: string; manuscriptId: string; en: boolean; readOnly: boolean; editorDirty: boolean;
  onOpen: (read: ManuscriptReadDto) => void; onReview: (review: KernelReviewDto) => void;
  onPendingAdoption: (value: { manuscriptId: string; draftId: string; reviewId: string }) => void;
}) {
  const [opened, setOpened] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [notice, setNotice] = useState<"" | "cancelled" | "no_change" | "saved">("");
  const [baselines, setBaselines] = useState<Baseline[]>([]), [baselineId, setBaselineId] = useState("");
  const [candidates, setCandidates] = useState<ExternalCandidateSummaryDto[]>([]), [snapshot, setSnapshot] = useState<ExternalSnapshotDto>();
  const [comparison, setComparison] = useState<ExternalComparisonDto>(), [saved, setSaved] = useState<ManuscriptReadDto>();
  const [resolutions, setResolutions] = useState<Record<string, ExternalResolutionDto>>({}), [mappings, setMappings] = useState<ExternalMappingDto[]>([]);
  const [mappingTargets, setMappingTargets] = useState<{ sectionId: string; blockId: string; label: string; text: string }[]>([]);
  const [reason, setReason] = useState("");
  const operation = useRef<{ key: string; requestId: string } | undefined>(undefined), alive = useRef(true);
  const say = (zh: string, english: string) => en ? english : zh;
  const isAlive = () => alive.current;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const perform = async (work: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (failure) { if (alive.current) setError(failure instanceof Error ? failure.message : "operation_failed"); }
    finally { if (alive.current) setBusy(false); }
  };
  const list = async () => {
    const result = await researchRoomApi.kernel(projectId, "manuscript_external_list", { input: { manuscriptId } }, decodeExternalCandidates);
    if (alive.current) setCandidates(result.candidates);
  };
  const load = () => perform(async () => {
    const catalog = await researchRoomApi.kernel(projectId, "manuscripts", {}, decodeManuscripts), summary = catalog.manuscripts.find(item => item.manuscriptId === manuscriptId);
    const choices: Baseline[] = [];
    for (const draftId of summary?.draftIds ?? []) {
      const read = await researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId, draftId } }, decodeManuscriptRead);
      if (read.adoption) choices.push({ draftId, ...read.adoption, title: read.manuscript.title });
    }
    if (alive.current) { setOpened(true); setBaselines(choices); }
    await list();
  });
  const compare = async (candidate: ExternalSnapshotDto, selectedMappings: ExternalMappingDto[] = []) => {
    const result = await researchRoomApi.kernel(projectId, "manuscript_external_compare", { input: { candidateId: candidate.candidateId, mappings: selectedMappings } }, decodeExternalComparison);
    if (!alive.current) return;
    setSnapshot(result.snapshot); setComparison(result); setResolutions({}); setSaved(undefined); operation.current = undefined;
    const baseline = await researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId, draftId: candidate.baseline.draftId } }, decodeManuscriptRead);
    if (isAlive()) setMappingTargets(baseline.manuscript.sections.flatMap(section => section.blocks.map(block => ({ sectionId: section.id, blockId: block.id, label: `${section.title} · ${block.id}`, text: block.text }))));
  };
  const pick = () => perform(async () => {
    const selected = baselines.find(item => item.draftId === baselineId), bridge = desktop();
    if (!selected || !bridge) throw Error("adopted_baseline_required");
    const session = await researchRoomApi.kernelSession();
    const result = await bridge.methods.importManuscriptExternal({ projectId, sessionGeneration: session.sessionGeneration, manuscriptId, baselineDraftId: selected.draftId, baselineReceiptId: selected.receiptId, requestId: crypto.randomUUID() });
    if (!result.ok) throw Error(result.error?.code ?? "operation_failed");
    if (!result.value || typeof result.value !== "object") throw Error("invalid_manuscript_external_projection");
    const value = result.value as { cancelled?: unknown; candidate?: unknown };
    if (value.cancelled === true) { setNotice("cancelled"); return; }
    const candidate = decodeExternalSnapshot(value.candidate);
    if (candidate.baseline.manuscriptId !== manuscriptId || candidate.baseline.draftId !== selected.draftId) throw Error("relation_mismatch");
    setMappings([]); await compare(candidate); await list();
  });
  const restore = (candidateId: string) => perform(async () => {
    const candidate = await researchRoomApi.kernel(projectId, "manuscript_external_read", { input: { candidateId } }, decodeExternalSnapshot);
    if (candidate.baseline.manuscriptId !== manuscriptId) throw Error("relation_mismatch");
    setMappings([]); await compare(candidate);
  });
  const selectResolution = (block: ExternalBlockDto, choice: ExternalResolutionDto["choice"]) => {
    setSaved(undefined); setNotice("");
    setResolutions(current => ({ ...current, [keyOf(block)]: { sectionId: block.sectionId, blockId: block.blockId, choice,
      ...(choice === "merge" ? { mergedText: block.currentText, ...(block.currentFigureCaption !== undefined ? { mergedFigureCaption: block.currentFigureCaption } : {}), ...(block.currentFigureAuthorExplanation !== undefined ? { mergedFigureAuthorExplanation: block.currentFigureAuthorExplanation } : {}) } : {}) } }));
  };
  const save = () => perform(async () => {
    if (!comparison) throw Error("review_preview_changed");
    const input = { candidateId: comparison.snapshot.candidateId, expectedHeadDraftId: comparison.head.draftId, previewHash: comparison.previewHash, mappings,
      resolutions: Object.values(resolutions).filter(item => item.choice !== "local") };
    const key = JSON.stringify(input);
    if (operation.current?.key !== key) operation.current = { key, requestId: crypto.randomUUID() };
    const result = await researchRoomApi.kernel(projectId, "manuscript_external_save", { input: { ...input, requestId: operation.current.requestId } }, decodeExternalSave);
    if (alive.current) { setSaved(result.read ?? undefined); setNotice(result.changed ? "saved" : "no_change"); }
    await list();
  });
  const prepare = () => perform(async () => {
    if (!saved || editorDirty) throw Error("save_or_discard_edits_first");
    const prepared = await researchRoomApi.kernel(projectId, "manuscript_prepare_adoption", { input: { manuscriptId, draftId: saved.manuscript.draftId, previewHash: saved.previewHash, requestId: `external-review-${saved.manuscript.draftId}`, reason } }, decodeManuscriptPrepareAdoption);
    setSaved(prepared); onPendingAdoption({ manuscriptId, draftId: prepared.manuscript.draftId, reviewId: prepared.review.id }); onReview(prepared.review);
  });
  const recoverDraft = (draftId: string) => perform(async () => {
    const recovered = await researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId, draftId } }, decodeManuscriptRead);
    if (!alive.current) return;
    setComparison(undefined); setResolutions({}); setMappings([]); operation.current = undefined;
    setSaved(recovered);
  });
  const chosen = Object.values(resolutions).filter(item => item.choice !== "local").length;
  return <section className="manuscript-external-panel" data-testid="manuscript-external-panel" aria-label={say("外部改稿回流", "External manuscript edits")} aria-busy={busy}>
    <h3>{say("导入外部修改", "Import external edits")}</h3>
    <p>{say("先选择文件导出时的本地已采纳版本，再选择 Markdown 或 Sestina DOCX。外部内容只形成候选；选择修改后仍需在 Review 明确采纳。", "Choose the local adopted revision used for export, then select Markdown or a Sestina DOCX. External content remains a candidate; selected edits require explicit adoption in Review.")}</p>
    <Button disabled={busy} onClick={() => void load()}>{say("读取基线与已存候选", "Load baselines and saved candidates")}</Button>
    {error && <p role="alert">{say("操作未完成，原文件和正式稿保留。", "The operation did not complete. The original file and adopted manuscript are retained.")} {externalDetailLabel(error, en)}</p>}
    {notice && <p role="status">{notice === "cancelled" ? say("已取消选择文件。", "File selection cancelled.") : notice === "no_change" ? say("所选内容没有实际变化，未追加稿件版本。", "The selection has no content changes; no manuscript version was appended.") : say("所选修改已保存为独立候选稿，正式稿尚未改变。", "Selected edits are saved as a separate draft. The adopted manuscript has not changed.")}</p>}
    {opened && <>
      <label>{say("导出时的确切本地基线", "Exact local export baseline")}<select aria-label={say("导出时的确切本地基线", "Exact local export baseline")} value={baselineId} disabled={busy || readOnly} onChange={event => { setBaselineId(event.target.value); }}><option value="">{say("请选择已采纳版本", "Select an adopted revision")}</option>{baselines.map(base => <option value={base.draftId} key={base.draftId}>{base.title} · {base.revisionId} · {base.receiptId}</option>)}</select></label>
      <Button disabled={busy || readOnly || !baselineId} onClick={() => void pick()}>{say("选择外部 Markdown／DOCX", "Choose external Markdown / DOCX")}</Button>
      {candidates.length > 0 && <label>{say("恢复已存外部候选", "Resume saved external candidate")}<select aria-label={say("恢复已存外部候选", "Resume saved external candidate")} value={snapshot?.candidateId ?? ""} disabled={busy} onChange={event => { if (event.target.value) void restore(event.target.value); }}><option value="">{say("选择候选快照", "Choose candidate snapshot")}</option>{candidates.map(item => <option value={item.candidateId} key={item.candidateId} disabled={item.available === false}>{item.available === false ? `${say("不可用", "Unavailable")} · ${item.candidateId} · ${externalDetailLabel(item.reason, en)}` : `${item.name} · ${item.createdAt} · ${item.rawDigest}`}</option>)}</select></label>}
    </>}
    {snapshot && <div className="manuscript-external-provenance"><p>{say("冻结文件", "Frozen file")}: {snapshot.name} · {snapshot.format} · {snapshot.rawDigest}</p><p>{say("本地基线回执", "Local baseline receipt")}: {snapshot.baseline.receiptId} · {say("解析版本", "Parser version")}: {snapshot.parserVersion}</p><p>{say("作者身份：外部编辑者／未知。文件属性不授予研究权限。", "Author: external editor / unknown. File properties grant no research authority.")}</p>
      {snapshot.unmapped.length > 0 && <details><summary>{say("手工映射：核对本地基线全文与块身份", "Manual mapping: inspect local baseline text and block identities")}</summary>{mappingTargets.map(target => <details key={target.blockId}><summary>{target.label}</summary><pre tabIndex={0}>{target.text}</pre></details>)}</details>}
      <Button disabled={busy} onClick={() => void perform(() => compare(snapshot, mappings))}>{say("按当前正式稿重新比较", "Compare against current adopted revision")}</Button>
      {(snapshot.savedDraftIds?.length ?? 0) > 0 && <label>{say("恢复已保存的回流草稿", "Resume a saved imported draft")}<select aria-label={say("恢复已保存的回流草稿", "Resume a saved imported draft")} value={saved?.manuscript.draftId ?? ""} disabled={busy} onChange={event => { if (event.target.value) void recoverDraft(event.target.value); }}><option value="">{say("选择候选稿", "Choose a candidate draft")}</option>{snapshot.savedDraftIds?.map(draftId => <option key={draftId} value={draftId}>{draftId}</option>)}</select></label>}
    </div>}
    {comparison && <div data-testid="manuscript-external-comparison">
      <p>{say("当前正式版本", "Current adopted revision")}: {comparison.head.adoption.revisionId} · {comparison.head.adoption.receiptId}</p>
      <p>{say("数字、单位、样本口径、引文位置及解释修改须复核；采纳文字不等于核验科学解释。原分析、Run 与冻结图形不会被改写。", "Changes to numbers, units, sample scope, citation positions and interpretation require review. Accepting wording does not verify its scientific meaning. Original analysis, Runs and frozen figures remain intact.")}</p>
      <Issues values={comparison.warnings} en={en} />
      {comparison.unsupported.length > 0 && <section><h4>{say("未支持／待处理内容", "Unsupported / pending content")}</h4><p>{say("这些内容保留在冻结原文件中，未转换为可采纳正文。不能据此声称完整导入。", "These items remain in the frozen original file and are not converted to adoptable text. This is not a complete import.")}</p><Issues values={comparison.unsupported} en={en} /></section>}
      {comparison.unmapped.length > 0 && <section><h4>{say("未映射内容", "Unmapped content")}</h4><p>{say("缺失定位不代表删除。仅对允许手工映射的候选，明确选择一个现有目标块后重新比较；同一目标不得重复映射。", "Missing anchors do not mean deletion. For candidates eligible for manual mapping, explicitly choose an existing target and compare again. Each target may be mapped only once.")}</p>{comparison.unmapped.map(item => <details key={item.id}><summary>{externalDetailLabel(item.reason, en)} · {item.locator ? JSON.stringify(item.locator) : item.id}</summary><pre tabIndex={0}>{item.text}</pre><label>{say("明确指定目标块", "Explicit target block")}<select aria-label={say("明确指定目标块", "Explicit target block")} disabled={busy || readOnly} value={mappings.find(mapping => mapping.unmappedId === item.id)?.blockId ?? ""} onChange={event => { const target = mappingTargets.find(entry => entry.blockId === event.target.value); setMappings(current => [...current.filter(mapping => mapping.unmappedId !== item.id), ...(target ? [{ unmappedId: item.id, sectionId: target.sectionId, blockId: target.blockId }] : [])]); setComparison(undefined); setSaved(undefined); }}><option value="">{say("保持未映射", "Leave unmapped")}</option>{mappingTargets.map(target => <option key={target.blockId} value={target.blockId}>{target.label}</option>)}</select></label></details>)}</section>}
      {comparison.blocks.map(block => {
        const resolution = resolutions[keyOf(block)], choice = resolution?.choice ?? "local", editable = ["external_only", "conflict"].includes(block.status);
        const field = (property: "mergedText" | "mergedFigureCaption" | "mergedFigureAuthorExplanation", value: string) => { setSaved(undefined); setNotice(""); setResolutions(current => ({ ...current, [keyOf(block)]: { ...(current[keyOf(block)] ?? { sectionId: block.sectionId, blockId: block.blockId, choice: "merge" }), [property]: value } })); };
        return <details key={keyOf(block)} className="manuscript-external-block" data-testid={`external-block-${block.blockId}`} open={editable}>
          <summary>{externalStatusLabel(block.status, en)} · {block.blockId}</summary>
          <div className="manuscript-external-columns">{(["base", "current", "external"] as const).map(side => <section key={side}><h5>{side === "base" ? say("导出基线", "Export baseline") : side === "current" ? say("当前正式稿", "Current adopted manuscript") : say("外部候选", "External candidate")}</h5><pre tabIndex={0}>{block[`${side}Text`]}</pre>{block[`${side}FigureCaption`] !== undefined && <><h6>{say("图注", "Figure caption")}</h6><pre tabIndex={0}>{block[`${side}FigureCaption`]}</pre></>}{block[`${side}FigureAuthorExplanation`] !== undefined && <><h6>{say("作者解释", "Author explanation")}</h6><pre tabIndex={0}>{block[`${side}FigureAuthorExplanation`]}</pre></>}</section>)}</div>
          {block.impacts.length > 0 && <p>{say("来源影响／待校准", "Source impact / calibration required")}: {block.impacts.map(impact => externalDetailLabel(impact, en)).join(" · ")}</p>}
          {editable && <label>{say("修改选择", "Edit choice")} · {block.blockId}<select aria-label={`${block.blockId} ${en ? "Edit choice" : "修改选择"}`} value={choice} disabled={busy || readOnly} onChange={event => { selectResolution(block, event.target.value as ExternalResolutionDto["choice"]); }}><option value="local">{say("保留当前稿（不采纳此项）", "Keep current (do not select)")}</option><option value="external">{say("采用外部修改", "Use external edit")}</option><option value="merge">{say("编辑合并文字", "Edit merged text")}</option></select></label>}
          {choice === "merge" && <><label>{say("完整合并正文", "Complete merged text")}<textarea aria-label={say("完整合并正文", "Complete merged text")} rows={8} disabled={busy || readOnly} value={resolution?.mergedText ?? ""} onChange={event => { field("mergedText", event.target.value); }} /></label>{block.kind === "figure" && <><label>{say("合并图注", "Merged caption")}<textarea aria-label={say("合并图注", "Merged caption")} disabled={busy || readOnly} value={resolution?.mergedFigureCaption ?? ""} onChange={event => { field("mergedFigureCaption", event.target.value); }} /></label><label>{say("合并作者解释", "Merged author explanation")}<textarea aria-label={say("合并作者解释", "Merged author explanation")} disabled={busy || readOnly} value={resolution?.mergedFigureAuthorExplanation ?? ""} onChange={event => { field("mergedFigureAuthorExplanation", event.target.value); }} /></label></>}</>}
        </details>;
      })}
      {!comparison.blocks.some(block => ["external_only", "conflict"].includes(block.status)) && <p role="status">{say("没有可选的正文修改。未映射和未支持项目需单独处理，不会自动删除或覆盖。", "No selectable text changes. Unmapped and unsupported items need separate handling; nothing is automatically deleted or overwritten.")}</p>}
      <p>{say(`已选择 ${chosen} 个块；其余当前内容保留。`, `${chosen} block(s) selected; other current content is retained.`)}</p>
      <Button disabled={busy || readOnly || chosen === 0} onClick={() => void save()}>{say("保存所选修改为候选稿", "Save selected edits as candidate draft")}</Button>
    </div>}
    {saved && <section data-testid="manuscript-external-saved"><h4>{say("回流候选稿已保存", "Imported candidate draft saved")}</h4><p>{saved.manuscript.draftId} · {saved.adoption ? say("已正式采纳", "Adopted") : say("尚未正式采纳", "Not yet adopted")}</p>
      {editorDirty && <p>{say("当前编辑器仍有未保存文字，已保持不变。保存或放弃这些编辑后，再打开候选或进入 Review。", "The editor still has unsaved text, preserved unchanged. Save or discard those edits before opening the candidate or entering Review.")}</p>}
      <Button disabled={busy || editorDirty} onClick={() => { onOpen(saved); }}>{say("打开候选稿查看", "Open candidate draft")}</Button>
      <label>{say("采纳理由", "Adoption reason")}<textarea aria-label={say("采纳理由", "Adoption reason")} value={reason} disabled={busy || readOnly} onChange={event => { setReason(event.target.value); }} /></label>
      <Button disabled={busy || readOnly || editorDirty || !reason.trim() || Boolean(saved.adoption)} onClick={() => void prepare()}>{say("将候选稿送入 Review", "Send candidate draft to Review")}</Button>
    </section>}
  </section>;
}
