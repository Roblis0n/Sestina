import { useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { authorMatrixScopeLabel } from "../../api/author-matrix-dto.js";
import { evidenceFields } from "../../api/literature-dto.js";
import { decodeManuscriptRead, type ManuscriptBlockDto, type ManuscriptCitationDto, type ManuscriptCitationReferenceIdDto, type ManuscriptDocumentDto, type ManuscriptReadDto } from "../../api/manuscript-dto.js";
import { decodeManuscriptAuthorEvidenceChoices, decodeManuscriptAuthorEvidencePreview, decodeManuscriptAuthorMatrixVersions, type ManuscriptAuthorEvidenceChoicesDto, type ManuscriptAuthorEvidencePreviewDto, type ManuscriptAuthorEvidenceSelectionDto, type ManuscriptAuthorMatrixVersionDto } from "../../api/manuscript-author-evidence-dto.js";
import { Button } from "../primitives/Button.js";
import { manuscriptReferenceResolver } from "./manuscript-preview.js";

interface MatrixRef { artifactId: string; revisionId: string }
const matrixKey = (ref: MatrixRef) => `${ref.artifactId}\u001f${ref.revisionId}`;
const citationKey = (citation: ManuscriptCitationDto) => {
  const proof = citation.authorEvidence;
  return proof ? `${matrixKey(proof.matrixRef)}\u001f${proof.rowId}\u001f${proof.excerptKey}` : "";
};
const requestId = () => crypto.randomUUID();
const kindLabels = {
  paraphrase: ["作者转述", "Author paraphrase"], synthesis: ["作者综合解释", "Author synthesis"], hypothesis: ["待检验假设", "Hypothesis"], evidence_gap: ["证据缺口", "Evidence gap"],
} as const;
const fieldLabels = { concept: ["问题或概念", "Concept"], context: ["对象与语境", "Context"], method: ["方法或论证", "Method or argument"], finding: ["发现或主张", "Finding or claim"], limitations: ["限制与反例", "Limitations"] } as const;
const fieldStateLabels = { reported: ["已填写", "Reported"], not_reported: ["未报告", "Not reported"], not_applicable: ["不适用", "Not applicable"], pending: ["待补充", "Pending"] } as const;
const excerptFieldLabels: Record<string, readonly [string, string]> = { ...fieldLabels, note: ["作者笔记", "Author note"], interpretation: ["作者解释", "Author interpretation"], excerpt: ["原文摘录", "Source excerpt"] };

/** An explicit, block-scoped operation. All evidence is returned and verified by the Kernel. */
export function ManuscriptAuthorEvidence({ projectId, document, projectionDocument, citationReferenceIds, block, en, busy, readOnly, dirty, run, onSaved, onNavigate }: {
  projectId: string; document: ManuscriptDocumentDto; block: ManuscriptBlockDto; en: boolean; busy: boolean; readOnly: boolean; dirty: boolean;
  projectionDocument: ManuscriptDocumentDto; citationReferenceIds: ManuscriptCitationReferenceIdDto[];
  run: (work: () => Promise<void>) => Promise<void>;
  onSaved: (projection: ManuscriptReadDto) => Promise<void>;
  onNavigate: (href: string) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const excerptFieldLabel = (field: string) => { const labels = excerptFieldLabels[field]; return labels ? say(labels[0], labels[1]) : field; };
  const [versions, setVersions] = useState<ManuscriptAuthorMatrixVersionDto[]>();
  const [matrix, setMatrix] = useState("");
  const [choices, setChoices] = useState<ManuscriptAuthorEvidenceChoicesDto>();
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [textKind, setTextKind] = useState<"paraphrase" | "synthesis" | "hypothesis" | "evidence_gap">(block.authorEvidence?.textKind ?? (block.basis === "hypothesis" ? "hypothesis" : "synthesis"));
  const [relationReason, setRelationReason] = useState(block.authorEvidence?.relationReason ?? "");
  const [replaceKeys, setReplaceKeys] = useState<string[]>([]);
  const [preview, setPreview] = useState<ManuscriptAuthorEvidencePreviewDto>();
  const [inspected, setInspected] = useState<Record<string, ManuscriptAuthorEvidenceChoicesDto>>({});
  const operation = useRef<{ key: string; id: string } | null>(null);
  const bindings = block.citations.filter((citation): citation is ManuscriptCitationDto & { authorEvidence: NonNullable<ManuscriptCitationDto["authorEvidence"]> } => Boolean(citation.authorEvidence));
  const savedInput = { manuscriptId: document.manuscriptId, draftId: document.draftId };
  const selectedCount = Object.values(selected).reduce((count, keys) => count + keys.length, 0);
  const choiceRef = versions?.find((version) => matrixKey(version) === matrix);
  const selectionInput = (): ManuscriptAuthorEvidenceSelectionDto[] => choices ? choices.rows.flatMap((row) => {
    const excerptKeys = selected[row.rowId] ?? [];
    return excerptKeys.length ? [{ blockId: block.id, matrix: choices.matrix, rowId: row.rowId, excerptKeys, reason: (reasons[row.rowId] ?? "").trim() }] : [];
  }) : [];
  const replacements = () => bindings.flatMap((citation) => {
    const proof = citation.authorEvidence;
    return replaceKeys.includes(citationKey(citation)) ? [{ blockId: block.id, matrix: proof.matrixRef, rowId: proof.rowId, excerptKey: proof.excerptKey }] : [];
  });
  const isReady = () => selectedCount > 0 && relationReason.trim().length > 0 && selectionInput().every((item) => item.reason.length > 0);
  const resetPreview = () => { setPreview(undefined); };
  const loadVersions = () => run(async () => {
    const result = await researchRoomApi.kernel(projectId, "manuscript_author_evidence_choices", { input: savedInput }, decodeManuscriptAuthorMatrixVersions);
    setVersions(result.versions); setMatrix(""); setChoices(undefined); setSelected({}); setReasons({}); setReplaceKeys([]); resetPreview();
  });
  const readChoices = async (ref: MatrixRef) => {
    const result = await researchRoomApi.kernel(projectId, "manuscript_author_evidence_choices", { input: { ...savedInput, matrix: ref } }, decodeManuscriptAuthorEvidenceChoices);
    if (matrixKey(result.matrix) !== matrixKey(ref)) throw Error("author_evidence_matrix_mismatch");
    return result;
  };
  const loadMatrix = () => run(async () => {
    if (!choiceRef?.available) throw Error("author_evidence_matrix_unavailable");
    const result = await readChoices({ artifactId: choiceRef.artifactId, revisionId: choiceRef.revisionId }); setChoices(result); setSelected({}); setReasons({}); resetPreview();
  });
  const inspect = (citation: ManuscriptCitationDto) => run(async () => {
    const evidence = citation.authorEvidence; if (!evidence) return;
    const result = await readChoices(evidence.matrixRef);
    if (!result.rows.some((row) => row.rowId === evidence.rowId && row.rowDigest === evidence.rowDigest && row.excerpts.some((excerpt) => excerpt.excerptKey === evidence.excerptKey))) throw Error("author_evidence_row_unavailable");
    setInspected((current) => ({ ...current, [matrixKey(evidence.matrixRef)]: result }));
  });
  const previewSelection = () => run(async () => {
    if (dirty || !choices || !isReady()) throw Error("author_evidence_selection_incomplete");
    const selections = selectionInput();
    const body = { ...savedInput, selections, textKind, relationReason: relationReason.trim(), ...(replaceKeys.length ? { replaceCitations: replacements() } : {}) };
    const result = await researchRoomApi.kernel(projectId, "manuscript_author_evidence_preview", { input: body }, decodeManuscriptAuthorEvidencePreview);
    if (result.document.manuscriptId !== document.manuscriptId || result.changes.length !== 1 || result.changes[0]?.blockId !== block.id || result.changes[0].oldBlock.text !== block.text || result.changes[0].newBlock.text !== block.text) throw Error("author_evidence_preview_mismatch");
    setPreview(result);
  });
  const saveSelection = () => run(async () => {
    if (dirty || !choices || !preview || !isReady()) throw Error("author_evidence_preview_required");
    const body = { ...savedInput, selections: selectionInput(), textKind, relationReason: relationReason.trim(), ...(replaceKeys.length ? { replaceCitations: replacements() } : {}), previewHash: preview.previewHash };
    const key = JSON.stringify(body);
    if (operation.current?.key !== key) operation.current = { key, id: requestId() };
    const saved = await researchRoomApi.kernel(projectId, "manuscript_author_evidence_save", { input: { ...body, requestId: operation.current.id } }, decodeManuscriptRead);
    if (saved.manuscript.manuscriptId !== document.manuscriptId) throw Error("author_evidence_save_mismatch");
    operation.current = null;
    await onSaved(saved);
  });
  const reference = (citation: ManuscriptCitationDto, from: ManuscriptDocumentDto) => manuscriptReferenceResolver(from, citationReferenceIds, projectionDocument)(citation);
  const citationFacts = (citation: ManuscriptCitationDto, from: ManuscriptDocumentDto) => {
    const proof = citation.authorEvidence, ref = reference(citation, from), binding = ref?.bibliographyBinding;
    return <><blockquote>{citation.quote}</blockquote><p>{say("材料与原文位置", "Material and exact location")}: {citation.sourceRef.artifactId}@{citation.sourceRef.revisionId}#{citation.sourceRef.fragmentId} · UTF-16 [{citation.start}, {citation.end}) · {JSON.stringify(citation.locator)}</p>
      {binding && <p>{say("确切书目", "Exact bibliography")}: {ref.title ?? say("题名缺失", "Title missing")} · {binding.artifactId}@{binding.revisionId} · {binding.entryId} · {say("采纳回执", "adoption receipt")} {binding.adoptionReceiptId}</p>}
      {proof && <><p>{say("作者矩阵／行", "Author matrix / row")}: {proof.matrixRef.artifactId}@{proof.matrixRef.revisionId} · {proof.rowId} · {say("采纳回执", "adoption receipt")} {proof.adoptionReceiptId}</p><p>{say("材料提供范围", "Supplied material scope")}: {authorMatrixScopeLabel(proof.materialPart, en)} · {authorMatrixScopeLabel(proof.providedCoverage, en)} · {authorMatrixScopeLabel(proof.providedScope, en)}{proof.gaps.length ? ` · ${proof.gaps.join("; ")}` : ""}</p><p>{say("矩阵中的材料关系理由", "Matrix material relation reason")}: {proof.relationReason}</p><p>{say("本段采用理由", "Reason for this paragraph")}: {proof.confirmationReason}</p></>}
    </>;
  };

  return <div className="manuscript-author-evidence">
    {block.authorEvidence ? <p role="status"><strong>{say(kindLabels[block.authorEvidence.textKind][0], kindLabels[block.authorEvidence.textKind][1])}</strong> · {block.authorEvidence.supportStatus === "needs_review" ? say("正文已修改，原证据对应待复核。", "The text changed; its evidence correspondence needs review.") : say("作者解释未被独立证实。", "The author interpretation has not been independently established.")} {say("材料之间的关系", "Relationship among materials")}: {block.authorEvidence.relationReason}</p> : !block.citations.length && ["author_claim", "hypothesis"].includes(block.basis) ? <p role="status">{say("作者文字尚未关联证据；其支持状态尚未确立。", "This author text has no linked evidence; support has not been established.")}</p> : null}
    {bindings.length > 0 && <details><summary>{say("查看本段作者证据来源", "Inspect this paragraph’s author evidence")} ({bindings.length})</summary>
      <p>{say("原文、书目对应和作者解释分别保留；准确摘录不证明整段解释成立。", "The excerpt, bibliographic relationship and author interpretation remain distinct. An exact quote does not establish support for the whole paragraph.")}</p>
      <ol>{bindings.map((citation, index) => {
        const proof = citation.authorEvidence, loaded = inspected[matrixKey(proof.matrixRef)], row = loaded?.rows.find((item) => item.rowId === proof.rowId && item.rowDigest === proof.rowDigest);
        return <li key={`${proof.rowId}:${proof.excerptKey}:${index}`}>{citationFacts(citation, document)}
          <Button variant="quiet" disabled={busy} onClick={() => { onNavigate(`/project/materials?artifact=${encodeURIComponent(citation.sourceRef.artifactId)}&revision=${encodeURIComponent(citation.sourceRef.revisionId)}&fragment=${encodeURIComponent(citation.sourceRef.fragmentId)}`); }}>{say("打开确切材料", "Open exact material")}</Button>
          <Button variant="quiet" disabled={busy} onClick={() => void inspect(citation)}>{say("读取所用矩阵行", "Read the cited matrix row")}</Button>
          {row && loaded && <section><h5>{say("矩阵中的作者归纳", "Author’s matrix summary")}</h5>{evidenceFields.map((field) => <p key={field}><strong>{say(fieldLabels[field][0], fieldLabels[field][1])}</strong>: {row.fields[field] || say("未填写", "not filled")} · {say(fieldStateLabels[row.fieldStates[field]][0], fieldStateLabels[row.fieldStates[field]][1])}</p>)}{row.note && <p>{say("作者笔记", "Author note")}: {row.note}</p>}{row.interpretation && <p>{say("作者解释（未证实）", "Author interpretation (unverified)")}: {row.interpretation}</p>}{row.unverified.length > 0 && <p>{say("待核", "Unverified")}: {row.unverified.join("; ")}</p>}<p>{say("行状态", "Row status")}: {authorMatrixScopeLabel(row.state, en)}{loaded.newerRevisionId ? ` · ${say("有较新矩阵版本", "Newer matrix revision available")}: ${loaded.newerRevisionId}` : ""}</p></section>}
        </li>;
      })}</ol>
    </details>}
    {(["author_claim", "hypothesis"].includes(block.basis) && ["prose", "literature", "custom"].includes(block.kind) && (block.editOrigin?.kind === "author" || !block.editOrigin && dirty && !block.citations.length)) && <details className="manuscript-author-selection"><summary>{say("从作者矩阵选择证据／更新关系", "Select or update evidence from an author matrix")}</summary>
      <p>{say("先保存正文。选择确切已采纳矩阵版本、行和需要引用的摘录；矩阵内容不会自动成为正文。书目关系与解释的支持状态需要分别判断。", "Save the paragraph first. Choose an exact adopted matrix revision, rows and the excerpts to cite. Matrix content does not become manuscript text. Bibliographic identity and support for the interpretation are separate judgments.")}</p>
      {dirty && <p role="status">{say("请先保存未保存的稿件编辑，再选择证据。", "Save unsaved manuscript edits before choosing evidence.")}</p>}
      <fieldset disabled={busy || readOnly || dirty}>
        <legend>{say("选择确切矩阵版本", "Choose an exact matrix revision")}</legend>
        <Button variant="quiet" onClick={() => void loadVersions()}>{versions ? say("重新读取矩阵版本", "Reload matrix versions") : say("读取已采纳作者矩阵", "Load adopted author matrices")}</Button>
        {versions && <><label>{say("已采纳作者矩阵版本", "Adopted author matrix revision")}<select aria-label={say("已采纳作者矩阵版本", "Adopted author matrix revision")} value={matrix} onChange={(event) => { setMatrix(event.target.value); setChoices(undefined); setSelected({}); setReasons({}); setReplaceKeys([]); resetPreview(); }}><option value="">{say("选择确切版本", "Choose an exact revision")}</option>{versions.map((version) => <option key={matrixKey(version)} value={matrixKey(version)} disabled={!version.available}>{version.title} · {version.current ? say("当前", "current") : say("历史", "historical")} · {version.revisionId}{version.available ? "" : ` · ${say("不可访问", "unavailable")}`}</option>)}</select></label>
          {!versions.length && <p>{say("没有可用的已采纳作者矩阵。", "There are no adopted author matrices available.")}</p>}
          <Button variant="quiet" disabled={!choiceRef?.available} onClick={() => void loadMatrix()}>{say("读取所选矩阵行", "Load selected matrix rows")}</Button></>}
        {choices && <><p>{say("确切版本与采纳回执", "Exact revision and adoption receipt")}: {choices.matrix.artifactId}@{choices.matrix.revisionId} · {choices.receiptId}{choices.newerRevisionId ? ` · ${say("有较新版本", "newer revision available")}: ${choices.newerRevisionId}` : ""}</p>
          {choices.rows.map((row) => <section className="manuscript-author-row" key={row.rowId}>
            <h5>{say("证据行", "Evidence row")} {row.rowId} · {say("文献条目", "Bibliography entry")} {row.entryId} · {authorMatrixScopeLabel(row.state, en)}</h5>
            {row.state !== "current" && <p role="status">{say("此行的来源或关系需要先在作者矩阵中复核并重新采纳，才能用于新绑定。", "Review and re-adopt this row in the author matrix before using it for a new link.")}</p>}
            <details><summary>{say("查看作者归纳与待核事项", "Inspect author summary and unresolved points")}</summary>{evidenceFields.map((field) => <p key={field}><strong>{say(fieldLabels[field][0], fieldLabels[field][1])}</strong>: {row.fields[field] || say("未填写", "not filled")} · {say(fieldStateLabels[row.fieldStates[field]][0], fieldStateLabels[row.fieldStates[field]][1])}</p>)}{row.note && <p>{say("笔记", "Note")}: {row.note}</p>}{row.interpretation && <p>{say("作者解释（未证实）", "Author interpretation (unverified)")}: {row.interpretation}</p>}{row.unverified.length > 0 && <p>{say("待核", "Unverified")}: {row.unverified.join("; ")}</p>}</details>
            {row.excerpts.map((excerpt) => <div className="manuscript-author-excerpt" key={excerpt.excerptKey}>
              <label><input type="checkbox" disabled={row.state !== "current"} checked={(selected[row.rowId] ?? []).includes(excerpt.excerptKey)} onChange={(event) => { setSelected((current) => ({ ...current, [row.rowId]: event.target.checked ? [...new Set([...(current[row.rowId] ?? []), excerpt.excerptKey])] : (current[row.rowId] ?? []).filter((key) => key !== excerpt.excerptKey) })); resetPreview(); }} />{say("选用此摘录", "Select this excerpt")} · {excerptFieldLabel(excerpt.field)}</label>
              <blockquote>{excerpt.quote}</blockquote><p>{excerpt.sourceName} · {excerpt.sourceRef.artifactId}@{excerpt.sourceRef.revisionId}#{excerpt.sourceRef.fragmentId} · UTF-16 [{excerpt.start}, {excerpt.end}) · {JSON.stringify(excerpt.locator)}</p>
              <p>{say("材料范围", "Material scope")}: {authorMatrixScopeLabel(excerpt.relation.part, en)} · {authorMatrixScopeLabel(excerpt.relation.providedCoverage, en)} · {authorMatrixScopeLabel(excerpt.relation.providedScope, en)}{excerpt.gaps.length ? ` · ${excerpt.gaps.join("; ")}` : ""}</p>
              <p>{say("矩阵所选书目", "Bibliography selected in the matrix")}: {excerpt.bibliography.projection.title ?? say("题名缺失", "Title missing")} · {excerpt.bibliography.binding.artifactId}@{excerpt.bibliography.binding.revisionId} · {excerpt.bibliography.binding.entryId} · {say("采纳回执", "adoption receipt")} {excerpt.bibliography.binding.adoptionReceiptId}</p>
              <p>{say("材料与条目对应理由", "Reason for material-to-entry relationship")}: {excerpt.relation.reason}</p>
            </div>)}
            {(selected[row.rowId]?.length ?? 0) > 0 && <label>{say("说明本段为何采用此行与所列书目关系", "Explain why this paragraph uses this row and its bibliography relationship")}<textarea aria-label={say(`采用证据行 ${row.rowId} 的理由`, `Reason for using evidence row ${row.rowId}`)} rows={2} maxLength={2048} value={reasons[row.rowId] ?? ""} onChange={(event) => { setReasons((current) => ({ ...current, [row.rowId]: event.target.value })); resetPreview(); }} /></label>}
          </section>)}
          {!choices.rows.length && <p>{say("此版本没有已选证据行。", "This revision has no selected evidence rows.")}</p>}
          {bindings.length > 0 && <fieldset><legend>{say("选择要由新摘录替换的旧关系（可留空）", "Choose old links to replace with the new excerpts (optional)")}</legend><p>{say("未勾选的旧关系和其他引用会保留；作者正文不会自动改写。", "Unchecked links and other citations are retained. The author’s text is not rewritten.")}</p>{bindings.map((citation, index) => { const proof = citation.authorEvidence, key = citationKey(citation); return <label key={`${key}:${index}`}><input type="checkbox" checked={replaceKeys.includes(key)} onChange={(event) => { setReplaceKeys((old) => event.target.checked ? [...new Set([...old, key])] : old.filter((item) => item !== key)); resetPreview(); }} />{proof.matrixRef.artifactId}@{proof.matrixRef.revisionId} · {proof.rowId} · “{citation.quote}”</label>; })}</fieldset>}
          <label>{say("本段作者文字类型", "Type of author text")}<select aria-label={say("本段作者文字类型", "Type of author text")} value={textKind} onChange={(event) => { setTextKind(event.target.value as typeof textKind); resetPreview(); }}>{Object.entries(kindLabels).map(([key, labels]) => <option key={key} value={key}>{say(labels[0], labels[1])}</option>)}</select></label>
          <label>{say("说明材料之间的关系及本段判断", "Explain the relationship among the materials and this paragraph’s judgment")}<textarea aria-label={say("材料之间的关系及本段判断", "Relationship among materials and this paragraph’s judgment")} rows={3} maxLength={8192} value={relationReason} onChange={(event) => { setRelationReason(event.target.value); resetPreview(); }} /></label>
          <p>{say("已选原文摘录", "Selected excerpts")}: {selectedCount} · {say("文字及其解释仍由作者负责，证据支持尚未确立。", "The text and its interpretation remain the author’s; evidential support is not established.")}</p>
          <Button disabled={!isReady()} onClick={() => void previewSelection()}>{say("预览本段证据与书目关系", "Preview this paragraph’s evidence and bibliography")}</Button>
        </>}
      </fieldset>
      {preview && <section className="manuscript-author-diff"><h5>{say("保存前检查", "Review before saving")}</h5><p>{say("预览摘要", "Preview digest")}: {preview.previewHash}</p><div className="manuscript-diff-columns">{(["oldBlock", "newBlock"] as const).map((side) => { const value = preview.changes[0]?.[side]; if (!value) return null; return <section key={side}><h6>{side === "oldBlock" ? say("原段及关系", "Previous paragraph and links") : say("所选新关系", "Selected new links")}</h6><p>{value.text}</p>{value.citations.length ? <ol>{value.citations.map((citation, index) => <li key={`${citation.sourceKey}:${citation.start}:${index}`}>{citationFacts(citation, side === "oldBlock" ? document : preview.document)}</li>)}</ol> : <p>{say("没有引用", "No citations")}</p>}</section>; })}</div><p>{say("确认只会保存本段所选关系到新稿件草稿；随后仍需通过 Review 正式采纳。", "Confirmation saves these paragraph links in a new manuscript draft. Formal adoption still requires Review.")}</p><Button disabled={busy || readOnly || dirty} onClick={() => void saveSelection()}>{say("保存本段证据关系", "Save this paragraph’s evidence links")}</Button> <Button variant="quiet" disabled={busy} onClick={resetPreview}>{say("取消预览", "Cancel preview")}</Button></section>}
    </details>}
  </div>;
}
