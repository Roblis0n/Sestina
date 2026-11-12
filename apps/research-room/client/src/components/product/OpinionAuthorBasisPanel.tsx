import { useEffect, useMemo, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeMaterialSource } from "../../api/material-dto.js";
import { decodeManuscriptAuthorEvidenceChoices, type ManuscriptAuthorEvidenceRowDto } from "../../api/manuscript-author-evidence-dto.js";
import { evidenceFields } from "../../api/literature-dto.js";
import {
  decodeOpinionAuthorChoices,
  decodeOpinionAuthorClaimPreview,
  decodeOpinionAuthorLinkPreview,
  decodeOpinionWorkspace,
  type OpinionAuthorAssociationDto,
  type OpinionAuthorBasisStatusDto,
  type OpinionAuthorChoicesDto,
  type OpinionAuthorClaimPreviewDto,
  type OpinionAuthorFactDto,
  type OpinionAuthorLinkPreviewDto,
  type OpinionResponseDto,
  type OpinionStructuredManuscriptChoiceDto,
  type OpinionWorkspaceDto,
} from "../../api/opinions-dto.js";
import { Button } from "../primitives/Button.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";

type Say = (zh: string, english: string) => string;
type Run = (work: () => Promise<void> | void) => Promise<void>;
interface SharedProps {
  projectId: string;
  en: boolean;
  workspace: OpinionWorkspaceDto;
  busy: boolean;
  readOnly: boolean;
  editorDirty: boolean;
  run: Run;
  onSaved: (value: OpinionWorkspaceDto) => void;
  onDirtyChange: (key: string, dirty: boolean) => void;
}
const useRequestId = () => {
  const request = useRef<{ key: string; id: string } | null>(null);
  return (body: unknown) => {
    const key = JSON.stringify(body);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    return request.current.id;
  };
};
const reasonLabel = (reason: string, say: Say) => say(opinionAuthorReasonLabel(reason, false), opinionAuthorReasonLabel(reason, true));
const stateLabel = (state: OpinionAuthorBasisStatusDto["status"], say: Say) => state === "current" ? say("当前关系", "Current relation")
  : state === "historical" ? say("历史事实", "Historical fact")
    : state === "needs_review" ? say("关系需复核", "Relation needs review") : say("来源不可访问", "Source unavailable");
const statusLabel = (status: OpinionAuthorBasisStatusDto | undefined, say: Say) => {
  if (!status) return say("尚未取得状态", "Status unavailable");
  return `${stateLabel(status.status, say)}${status.sourceNewer ? ` · ${say("来源有新版本", "A newer source version exists")}` : ""}${status.reasons.length ? ` · ${status.reasons.map((reason) => reasonLabel(reason, say)).join("; ")}` : ""}`;
};

function CitationInspector({ fact, projectId, run, busy, say }: { fact: Exclude<OpinionAuthorFactDto, { kind: "text_change" }>; projectId: string; run: Run; busy: boolean; say: Say }) {
  const [row, setRow] = useState<ManuscriptAuthorEvidenceRowDto>();
  const [source, setSource] = useState("");
  const proof = fact.citation.authorEvidence;
  if (!proof) return null;
  const version = fact.kind === "current_excerpt" ? fact.version : fact.kind === "citation_removed" ? fact.base : fact.after;
  return <section>
    <div className="kernel-actions"><Button variant="quiet" disabled={busy} onClick={() => void run(async () => {
      setRow(undefined); setSource("");
      const value = await researchRoomApi.kernel(projectId, "manuscript_author_evidence_choices", { input: { manuscriptId: version.manuscriptId, draftId: version.draftId, matrix: proof.matrixRef } }, decodeManuscriptAuthorEvidenceChoices);
      const exact = value.rows.find((entry) => entry.rowId === proof.rowId && entry.rowDigest === proof.rowDigest && entry.excerpts.some((excerpt) => excerpt.excerptKey === proof.excerptKey));
      if (!exact) throw Error("author_evidence_row_unavailable");
      setRow(exact);
    })}>{say("读取所用矩阵行", "Read the cited matrix row")}</Button><Button variant="quiet" disabled={busy} onClick={() => void run(async () => {
      setRow(undefined); setSource("");
      const ref = fact.citation.sourceRef;
      const value = await researchRoomApi.kernel(projectId, "material_source", { input: { artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId } }, decodeMaterialSource);
      if (value.sourceRef?.digest !== ref.digest || value.sourceRef.permissionVersion !== ref.permissionVersion || value.text.slice(fact.citation.start, fact.citation.end) !== fact.citation.quote) throw Error("author_evidence_source_changed");
      setSource(value.text);
    })}>{say("读取确切原文片段", "Read the exact source fragment")}</Button></div>
    {row && <section><h6>{say("所用矩阵行的作者归纳", "Author's summary in the cited matrix row")}</h6>{evidenceFields.map((field) => { const labels = { concept: ["问题或概念", "Concept"], context: ["对象与语境", "Context"], method: ["方法或论证", "Method"], finding: ["发现或主张", "Finding or claim"], limitations: ["限制与反例", "Limits"] } as const, label = labels[field]; return <p key={field}>{say(label[0], label[1])}: {row.fields[field]} · {row.fieldStates[field]}</p>; })}{row.note && <p>{say("作者笔记", "Author note")}: {row.note}</p>}{row.interpretation && <p>{say("作者解释（未证实）", "Author interpretation (unverified)")}: {row.interpretation}</p>}{row.unverified.length > 0 && <p>{say("待核", "Unverified")}: {row.unverified.join("; ")}</p>}</section>}
    {source && <details open><summary>{say("已读取的确切原文片段", "Exact source fragment read")}</summary><pre tabIndex={0} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{source}</pre></details>}
  </section>;
}

function AuthorFact({ fact, projectId, run, busy, say }: { fact: OpinionAuthorFactDto; projectId: string; run: Run; busy: boolean; say: Say }) {
  const beforeVersion = fact.kind === "current_excerpt" ? null : fact.base;
  const afterVersion = fact.kind === "current_excerpt" ? fact.version : fact.after;
  return <div className="opinion-author-fact">
    <p>{fact.kind === "text_change" ? say("已采纳的作者正文变化", "Adopted author text change") : fact.kind === "citation_added" ? say("已增加的作者证据引用", "Added author-evidence citation") : fact.kind === "citation_removed" ? say("已移除的作者证据引用", "Removed author-evidence citation") : say("当前稿件中已有的作者证据摘录", "Existing author-evidence excerpt in the current manuscript")}</p>
    <p>{say("稿件位置", "Manuscript location")}: {fact.sectionId} / {fact.blockId}</p>
    {beforeVersion && <p>{say("正式基线", "Adopted baseline")}: {beforeVersion.draftId} · {beforeVersion.revisionId} · {beforeVersion.receiptId}</p>}
    <p>{say(fact.kind === "current_excerpt" ? "当前已采纳版本" : "正式后继版本", fact.kind === "current_excerpt" ? "Current adopted version" : "Adopted successor")}: {afterVersion.draftId} · {afterVersion.revisionId} · {afterVersion.receiptId}</p>
    {fact.kind === "text_change" ? <><p>{say("原文字范围", "Original text range")}: {fact.before ? `${fact.before.start}–${fact.before.end}` : say("无", "None")}</p><blockquote>{fact.before?.text ?? ""}</blockquote><p>{say("新文字范围", "New text range")}: {fact.afterText ? `${fact.afterText.start}–${fact.afterText.end}` : say("无", "None")}</p><blockquote>{fact.afterText?.text ?? ""}</blockquote></> : <>
      <p>{say("引用变化可单独发生；正文可能没有变化。", "A citation can change while the manuscript text stays unchanged.")}</p>
      <blockquote>{fact.citation.quote}</blockquote>
      <p>{say("确切文献身份", "Exact reference identity")}: {fact.reference.id} · {fact.reference.title ?? fact.reference.sourceName}</p>
      <p>{say("原文位置", "Source location")}: {fact.citation.sourceRef.artifactId} · {fact.citation.sourceRef.revisionId} · {fact.citation.sourceRef.fragmentId} · {fact.citation.start}–{fact.citation.end} · {JSON.stringify(fact.citation.locator)}</p>
      {fact.reference.bibliographyBinding && <p>{say("确切书目条目", "Exact bibliography entry")}: {fact.reference.bibliographyBinding.artifactId} · {fact.reference.bibliographyBinding.revisionId} · {fact.reference.bibliographyBinding.entryId} · {fact.reference.bibliographyBinding.adoptionReceiptId}</p>}
      {fact.citation.authorEvidence && <><p>{say("作者矩阵与行", "Author matrix and row")}: {fact.citation.authorEvidence.matrixRef.artifactId} · {fact.citation.authorEvidence.matrixRef.revisionId} · {fact.citation.authorEvidence.adoptionReceiptId} · {fact.citation.authorEvidence.rowId} · {fact.citation.authorEvidence.excerptKey}</p><p>{say("提供范围", "Provided scope")}: {fact.citation.authorEvidence.providedScope} · {fact.citation.authorEvidence.materialPart} · {fact.citation.authorEvidence.providedCoverage}</p><p>{say("作者原关联理由", "Original author relation reason")}: {fact.citation.authorEvidence.relationReason} · {fact.citation.authorEvidence.confirmationReason}</p></>}
      <CitationInspector key={JSON.stringify([projectId, fact])} fact={fact} projectId={projectId} run={run} busy={busy} say={say} />
    </>}
  </div>;
}

function Association({ association, status, projectId, run, busy, say }: { association: OpinionAuthorAssociationDto; status?: OpinionAuthorBasisStatusDto; projectId: string; run: Run; busy: boolean; say: Say }) {
  return <article className="opinion-author-association">
    <p>{say("关联意见", "Linked issue")}: {association.itemId} · {statusLabel(status, say)}</p>
    {status?.status !== "unavailable" && <AuthorFact fact={association.fact} projectId={projectId} run={run} busy={busy} say={say} />}
    <p>{say("作者关联理由", "Author's reason for the relation")}: {association.reason}</p>
  </article>;
}

export function OpinionAuthorChanges(props: SharedProps & { itemId: string; manuscripts: OpinionStructuredManuscriptChoiceDto[]; onRefreshVersions: () => Promise<void> }) {
  const { projectId, workspace, busy, readOnly, editorDirty, run, onSaved, itemId, manuscripts } = props;
  const say: Say = (zh, english) => props.en ? english : zh;
  const [mode, setMode] = useState<"changes" | "current_excerpt">("changes");
  const [baseDraftId, setBaseDraftId] = useState("");
  const [afterDraftId, setAfterDraftId] = useState("");
  const [choices, setChoices] = useState<{ key: string; value: OpinionAuthorChoicesDto }>();
  const [choiceIds, setChoiceIds] = useState<string[]>([]);
  const [itemIds, setItemIds] = useState<string[]>([itemId]);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<{ key: string; value: OpinionAuthorLinkPreviewDto }>();
  const requestId = useRequestId();
  const dirtyKey = `author-change:${itemId}`;
  const pending = Boolean(reason.trim() || choiceIds.length);
  useEffect(() => { props.onDirtyChange(dirtyKey, pending); return () => { props.onDirtyChange(dirtyKey, false); }; }, [props.onDirtyChange, dirtyKey, pending]);
  const manuscriptId = workspace.round.manuscript.structured?.manuscriptId ?? "";
  const versions = manuscripts.filter((entry) => entry.manuscriptId === manuscriptId);
  const base = { candidateId: workspace.candidateId, draftId: workspace.draftId ?? "", manuscriptId, baseDraftId: mode === "current_excerpt" ? afterDraftId : baseDraftId, afterDraftId, mode };
  const choicesKey = JSON.stringify(base), matchingChoices = choices?.key === choicesKey ? choices.value : undefined;
  const input = { ...base, itemIds, choiceIds, reason: reason.trim() }, inputKey = JSON.stringify(input), matchingPreview = preview?.key === inputKey ? preview.value : undefined;
  const disabled = busy || readOnly || editorDirty || !workspace.draftId;
  const existing = (workspace.round.authorAssociations ?? []).filter((association) => association.itemId === itemId);
  const associationHistory = (workspace.round.authorAssociationHistory ?? []).filter((association) => association.itemId === itemId);
  return <section className="opinion-author-links" style={{ overflowWrap: "anywhere" }} aria-label={say("作者修改与证据关系", "Author changes and evidence relations")}>
    <h5>{say("关联已采纳的作者修改或现有证据", "Link an adopted author change or existing evidence")}</h5>
    <p>{say("只关联明确选择的事实；不会再次修改稿件、创建模型任务或自动关闭意见。", "Only explicitly selected facts are linked. This does not edit the manuscript again, create a model task, or close the issue.")}</p>
    {existing.map((association) => <Association key={association.id} association={association} projectId={projectId} run={run} busy={busy} status={workspace.authorBasisStatuses?.find((entry) => entry.associationId === association.id)} say={say} />)}
    {associationHistory.length > 0 && <details><summary>{say("查看此意见的历史关联理由", "View historical relation reasons for this issue")}</summary>{associationHistory.map((association, index) => <p key={`${association.id}:${index}`}>{association.id} · {association.reason}</p>)}</details>}
    {!manuscriptId ? <p>{say("此轮没有结构化稿件，不能关联作者正文版本。", "This round has no structured manuscript to compare.")}</p> : <>
      <Button variant="quiet" disabled={busy} onClick={() => void run(props.onRefreshVersions)}>{say("刷新已采纳稿件版本", "Refresh adopted manuscript versions")}</Button>
      <label>{say("关联方式", "Relation type")}<select value={mode} onChange={(event) => { setMode(event.target.value as typeof mode); setChoiceIds([]); }}><option value="changes">{say("比较两次正式采纳的作者修改", "Compare two adopted manuscript versions")}</option><option value="current_excerpt">{say("选择当前稿件已有的证据作为解释依据", "Use an existing current-manuscript excerpt as an explanation basis")}</option></select></label>
      {mode === "changes" && <label>{say("已采纳基线", "Adopted baseline")}<select aria-label={say("已采纳基线", "Adopted baseline")} value={baseDraftId} onChange={(event) => { setBaseDraftId(event.target.value); setChoiceIds([]); }}><option value="">{say("选择基线", "Choose baseline")}</option>{versions.map((version) => <option key={version.draftId} value={version.draftId}>{version.title} · v{version.version} · {version.revisionId} · {version.receiptId}</option>)}</select></label>}
      <label>{mode === "changes" ? say("已采纳后继版本", "Adopted successor") : say("当前已采纳版本", "Current adopted version")}<select aria-label={mode === "changes" ? say("已采纳后继版本", "Adopted successor") : say("当前已采纳版本", "Current adopted version")} value={afterDraftId} onChange={(event) => { setAfterDraftId(event.target.value); setChoiceIds([]); }}><option value="">{say("选择版本", "Choose version")}</option>{versions.filter((version) => mode === "changes" || version.current).map((version) => <option key={version.draftId} value={version.draftId}>{version.title} · v{version.version} · {version.revisionId} · {version.receiptId}</option>)}</select></label>
      <Button disabled={disabled || !afterDraftId || mode === "changes" && (!baseDraftId || baseDraftId === afterDraftId)} onClick={() => void run(async () => { const value = await researchRoomApi.kernel(projectId, "workflow_opinions_author_choices", { input: base }, decodeOpinionAuthorChoices); setChoices({ key: choicesKey, value }); setChoiceIds([]); setPreview(undefined); })}>{say("读取确切变化与可选摘录", "Read exact changes and selectable excerpts")}</Button>
      {matchingChoices && <><p>{matchingChoices.choices.length ? say("选择要关联的确切事实：", "Select the exact facts to link:") : say("所选版本没有可关联的作者变化或摘录。", "There are no selectable author changes or excerpts for these versions.")}</p>{matchingChoices.choices.map((choice) => <article key={choice.id}><label><input type="checkbox" checked={choiceIds.includes(choice.id)} onChange={(event) => { setChoiceIds((old) => event.target.checked ? [...old, choice.id] : old.filter((id) => id !== choice.id)); }} />{say("选择此事实", "Select this fact")}</label><AuthorFact fact={choice.fact} projectId={projectId} run={run} busy={busy} say={say} /></article>)}</>}
      {matchingChoices && matchingChoices.choices.length > 0 && <><fieldset><legend>{say("选择对应意见", "Choose related issues")}</legend>{workspace.round.items.map((item) => <label key={item.id}><input type="checkbox" checked={itemIds.includes(item.id)} onChange={(event) => { setItemIds((old) => event.target.checked ? [...old, item.id] : old.filter((id) => id !== item.id)); }} />{item.summary || item.sourceSpan.text} · {item.id}</label>)}</fieldset><label>{say("作者关联理由（必填）", "Author's reason for this relation (required)")}<textarea rows={2} maxLength={4096} value={reason} onChange={(event) => { setReason(event.target.value); }} /></label><Button disabled={disabled || !choiceIds.length || !itemIds.length || !reason.trim()} onClick={() => void run(async () => { const value = await researchRoomApi.kernel(projectId, "workflow_opinions_author_link_preview", { input }, decodeOpinionAuthorLinkPreview); setPreview({ key: inputKey, value }); })}>{say("预览选择的意见与事实", "Preview the selected issues and facts")}</Button></>}
      {matchingPreview && <section><h6>{say("确认关联预览", "Confirm relation preview")}</h6>{matchingPreview.associations.map((association) => <Association key={association.id} association={association} projectId={projectId} run={run} busy={busy} say={say} />)}<Button disabled={disabled} onClick={() => void run(async () => { const body = { ...input, previewHash: matchingPreview.previewHash }; const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_author_link_save", { input: { ...body, requestId: requestId(body) } }, decodeOpinionWorkspace); onSaved(updated); setChoices(undefined); setChoiceIds([]); setPreview(undefined); setReason(""); })}>{say("确认并保存这些关联", "Confirm and save these relations")}</Button></section>}
      {pending && <Button variant="quiet" disabled={busy} onClick={() => { setChoiceIds([]); setItemIds([itemId]); setReason(""); setPreview(undefined); }}>{say("清除未保存的关联选择", "Clear unsaved relation selections")}</Button>}
    </>}
  </section>;
}

export interface OpinionReplySelection { start: number; end: number; text: string }
export function OpinionAuthorClaim(props: SharedProps & { response: OpinionResponseDto; selection?: OpinionReplySelection }) {
  const { projectId, workspace, response, selection, busy, readOnly, editorDirty, run, onSaved } = props;
  const say: Say = (zh, english) => props.en ? english : zh;
  const associations = useMemo(() => (workspace.round.authorAssociations ?? []).filter((entry) => response.itemIds.includes(entry.itemId)), [workspace.round.authorAssociations, response.itemIds]);
  const [selected, setSelected] = useState<string[]>([]), [reviewBindingIds, setReviewBindingIds] = useState<string[]>([]), [historical, setHistorical] = useState(false), [reason, setReason] = useState("");
  const [preview, setPreview] = useState<{ key: string; value: OpinionAuthorClaimPreviewDto }>();
  const requestId = useRequestId();
  const dirtyKey = `author-claim:${response.id}`;
  const pending = Boolean(selected.length || reviewBindingIds.length || reason.trim());
  useEffect(() => { props.onDirtyChange(dirtyKey, pending); return () => { props.onDirtyChange(dirtyKey, false); }; }, [props.onDirtyChange, dirtyKey, pending]);
  const rangeValid = selection && selection.end > selection.start && selection.end - selection.start <= 4096 && response.text.slice(selection.start, selection.end) === selection.text;
  const historicalOption = reviewBindingIds.length > 0 || selected.some((id) => {
    const state = workspace.authorBasisStatuses?.find((entry) => entry.associationId === id);
    return state?.status === "historical" || state?.status === "needs_review";
  });
  const input = { candidateId: workspace.candidateId, draftId: workspace.draftId ?? "", responseId: response.id, start: selection?.start ?? 0, end: selection?.end ?? 0, text: selection?.text ?? "", associationIds: selected, reason: reason.trim(), ...(reviewBindingIds.length ? { reviewBindingIds } : {}), ...(historical && historicalOption ? { historical: true } : {}) };
  const key = JSON.stringify(input), matchingPreview = preview?.key === key ? preview.value : undefined, disabled = busy || readOnly || editorDirty || !workspace.draftId;
  return <section className="opinion-author-claims" style={{ overflowWrap: "anywhere" }} aria-label={say("回复文字的作者依据", "Author basis for response text")}>
    <h5>{say("为回复中选中的文字关联依据", "Link evidence to selected response text")}</h5>
    <p>{say("在上方回复框中选中确切文字；相同句子的不同位置会分别记录。先保存回复草稿，再预览和确认关联。", "Select an exact range in the response above; repeated sentences are distinguished by position. Save the response draft before previewing and confirming a link.")}</p>
    <p>{rangeValid ? `${say("所选范围", "Selected range")}: ${selection.start}–${selection.end} · ${selection.text}` : say("尚未选择有效的回复范围；每次最多选择 4096 个 UTF-16 单位。", "No valid response range selected; each selection is limited to 4096 UTF-16 units.")}</p>
    {response.claimBindings.filter((binding) => binding.kind === "author_basis").map((binding) => { const state = workspace.claimStatuses?.find((entry) => entry.responseId === response.id && entry.bindingId === binding.id); return <article key={binding.id}><p>{say("已关联回复范围", "Linked response range")}: {binding.start}–{binding.end} · {binding.text}</p><p>{say("关联状态", "Relation status")}: {state ? stateLabel(state.status, say) : say("未知", "Unknown")} {state?.reasons.map((reason) => reasonLabel(reason, say)).join("; ")}</p><p>{say("作者理由", "Author's reason")}: {binding.author?.reason}</p><label><input type="checkbox" checked={reviewBindingIds.includes(binding.id)} onChange={(event) => { setReviewBindingIds((old) => event.target.checked ? [...old, binding.id] : old.filter((id) => id !== binding.id)); }} />{say("选择此绑定进行复核或替换", "Select this binding to review or replace")}</label></article>; })}
    {response.bindingHistory && response.bindingHistory.length > 0 && <details><summary>{say("查看历史绑定", "View historical bindings")}</summary>{response.bindingHistory.map((binding, index) => <article key={`${binding.id}:${index}`}><p>{binding.start}–{binding.end} · {binding.text} · {binding.author?.reason}</p>{binding.kind === "author_basis" && <label><input type="checkbox" checked={reviewBindingIds.includes(binding.id)} onChange={(event) => { setReviewBindingIds((old) => event.target.checked ? [...new Set([...old, binding.id])] : old.filter((id) => id !== binding.id)); }} />{say("选择此历史绑定进行复核", "Select this historical binding for review")}</label>}</article>)}</details>}
    {associations.length ? <fieldset><legend>{say("选择这条回复相关意见已关联的依据", "Choose bases linked to this response's issues")}</legend>{associations.map((association) => <article key={association.id}><label><input type="checkbox" checked={selected.includes(association.id)} onChange={(event) => { setSelected((old) => event.target.checked ? [...old, association.id] : old.filter((id) => id !== association.id)); }} />{say("选择此依据", "Select this basis")}</label><Association association={association} projectId={projectId} run={run} busy={busy} status={workspace.authorBasisStatuses?.find((entry) => entry.associationId === association.id)} say={say} /></article>)}</fieldset> : <p>{say("请先在相关意见中关联已采纳的作者变化或现有摘录。", "First link an adopted author change or existing excerpt to a related issue.")}</p>}
    {historicalOption && <label><input type="checkbox" checked={historical} onChange={(event) => { setHistorical(event.target.checked); }} />{say("明确使用所选历史依据，只作为曾经发生的事实", "Explicitly use the selected historical basis only as a past fact")}</label>}
    <label>{say("作者对应关系理由（必填）", "Author's reason for this connection (required)")}<textarea rows={2} maxLength={4096} value={reason} onChange={(event) => { setReason(event.target.value); }} /></label>
    <Button disabled={disabled || !rangeValid || !selected.length || !reason.trim()} onClick={() => void run(async () => { const value = await researchRoomApi.kernel(projectId, "workflow_opinions_author_claim_preview", { input }, decodeOpinionAuthorClaimPreview); setPreview({ key, value }); })}>{say("预览回复范围与所选依据", "Preview response range and selected bases")}</Button>
    {matchingPreview && <section><h6>{say("确认句级依据预览", "Confirm response-range basis preview")}</h6><p>{matchingPreview.start}–{matchingPreview.end}: {matchingPreview.text}</p>{matchingPreview.associations.map((association) => <Association key={association.id} association={association} projectId={projectId} run={run} busy={busy} status={matchingPreview.sourceStatus.find((status) => status.associationId === association.id)} say={say} />)}<p>{say("来源与位置按所选事实核对；正式修改记录的是历史发生的事实。作者确认的是这段回复与所选依据的对应关系。科学解释和未绑定文字仍未被系统证实。", "Source and location are checked against the selected facts. Adopted changes establish a historical event. The author confirms the relation between this range and its bases. Scientific interpretation and unbound text remain unverified.")}</p><Button disabled={disabled} onClick={() => void run(async () => { const body = { ...input, previewHash: matchingPreview.previewHash }; const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_author_claim_save", { input: { ...body, requestId: requestId(body) } }, decodeOpinionWorkspace); onSaved(updated); setPreview(undefined); setSelected([]); setReviewBindingIds([]); setHistorical(false); setReason(""); })}>{say("确认并保存句级关联", "Confirm and save range-level links")}</Button></section>}
    {pending && <Button variant="quiet" disabled={busy} onClick={() => { setSelected([]); setReviewBindingIds([]); setHistorical(false); setReason(""); setPreview(undefined); }}>{say("清除未保存的句级选择", "Clear unsaved range-level selections")}</Button>}
  </section>;
}
