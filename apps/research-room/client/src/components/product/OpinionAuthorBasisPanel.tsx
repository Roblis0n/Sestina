import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import type { RevisionGroupObservationSelectionDto } from "../../api/revision-delivery-dto.js";
import { decodeAnalysisTableJoinComparison, type AnalysisTableJoinComparisonDto } from "../../api/analysis-table-join-dto.js";
import { decodeMaterialSource } from "../../api/material-dto.js";
import { decodeManuscriptAuthorEvidenceChoices, type ManuscriptAuthorEvidenceRowDto } from "../../api/manuscript-author-evidence-dto.js";
import { evidenceFields } from "../../api/literature-dto.js";
import {
  decodeOpinionAuthorChoices,
  decodeOpinionAuthorClaimPreview,
  decodeOpinionAuthorLinkPreview,
  decodeOpinionWorkspace,
  type OpinionAuthorAssociationDto,
  type OpinionAuthorBasisSuggestionDto,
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
import { SourceRecord, type ObservationSelection } from "./AnalysisTableJoinObservations.js";
import { AnalysisTableJoinComparisonEvidence, readAnalysisTableJoinComparison } from "./AnalysisTableJoinActualComparison.js";
import { analysisTableJoinError } from "./AnalysisTableJoinPreview.js";
import { opinionAuthorReasonLabel } from "./opinion-author-reasons.js";
import { assertOpinionClaimPreviewMatches } from "./opinion-author-claim-preview.js";
import { opinionTargetSelectionFromOffsets } from "./opinion-target-selection.js";
import { analysisUnitsFactLabel, OpinionAnalysisUnits } from "./OpinionAnalysisUnits.js";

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

export function OpinionSuggestedBasis({ projectId, en, workspace, response, suggestion, selection, busy, readOnly, editorDirty, run, onSaved }:
  Omit<SharedProps, "onDirtyChange"> & { response: OpinionResponseDto; suggestion: OpinionAuthorBasisSuggestionDto; selection?: OpinionReplySelection }) {
  const say: Say = (zh, english) => en ? english : zh;
  const requestId = useRequestId();
  const association = workspace.round.authorAssociations?.find(row => row.id === suggestion.associationId && response.itemIds.includes(row.itemId));
  const [reason, setReason] = useState(association?.reason ?? "");
  const [useSelection, setUseSelection] = useState(false);
  const original = response.text.slice(suggestion.start, suggestion.end) === suggestion.text ? suggestion : undefined;
  const selected = response.text.slice(selection?.start, selection?.end) === selection?.text ? selection : undefined;
  const range = useSelection || !original ? selected : original;
  const disabled = busy || readOnly || editorDirty || !workspace.draftId;
  const current = workspace.authorBasisStatuses?.some(status => status.associationId === suggestion.associationId && status.status === "current");
  const body = { candidateId: workspace.candidateId, draftId: workspace.draftId, responseId: response.id, suggestion };
  const fact = association?.fact;
  return <article className="opinion-author-association" style={{ overflowWrap: "anywhere" }}>
    <p>{say("Pi 建议的回复范围", "Pi’s suggested reply range")} · [{suggestion.start}, {suggestion.end})</p>
    <blockquote>{suggestion.text}</blockquote>
    {fact && <p>{fact.kind === "text_change" ? `${fact.before?.text ?? "∅"} → ${fact.afterText?.text ?? "∅"}`
      : fact.kind === "manuscript_statement_review" ? fact.review.text
      : fact.kind === "manuscript_mapping_observation" ? `${fact.basis.mapping.key} → ${fact.basis.mapping.after} · ${fact.basis.observation.record}`
      : fact.kind === "word_follow_up_overall_statistics" ? say("两次运行的总体统计", "Overall statistics from both runs")
      : fact.kind === "supplementary_group_comparison" ? say("后续分组对照", "Subsequent group comparison")
      : fact.kind === "analysis_units" ? analysisUnitsFactLabel(fact, en)
      : fact.kind === "current_excerpt" ? fact.citation.quote
      : `${fact.kind === "citation_added" ? say("新增引用", "Added citation") : say("移除引用", "Removed citation")} · ${fact.reference.title ?? fact.reference.sourceName}`}</p>}
    {!current && <p role="status">{say("此依据需重新核对。", "This evidence needs a fresh check.")}</p>}
    {!original ? <p>{say("回复文字已改变。请在上方回复框选择新的确切范围。", "The reply text has changed. Select its new exact range in the editor above.")}</p>
      : <label><input type="checkbox" checked={useSelection} onChange={event => { setUseSelection(event.target.checked); }} />{say("使用我在回复框中选择的范围", "Use my selected range in the editor")}</label>}
    {range && range !== original && <blockquote>{range.text}</blockquote>}
    <label>{say("确认关联的理由", "Reason for confirming the link")}<textarea rows={2} maxLength={4096} value={reason} onChange={event => { setReason(event.target.value); }} /></label>
    <div className="kernel-actions">
      <Button disabled={disabled || !range || !current || !association || !reason.trim()} onClick={() => void run(async () => {
        if (!range) return;
        const input = { ...body, start: range.start, end: range.end, text: range.text, associationIds: [suggestion.associationId], reason };
        const preview = await researchRoomApi.kernel(projectId, "workflow_opinions_author_claim_preview", { input }, decodeOpinionAuthorClaimPreview);
        const decision = { ...input, previewHash: preview.previewHash };
        onSaved(await researchRoomApi.kernel(projectId, "workflow_opinions_author_claim_save", { input: { ...decision, requestId: requestId(decision) } }, decodeOpinionWorkspace));
      })}>{say("确认此建议关联", "Confirm this suggested link")}</Button>
      <Button variant="quiet" disabled={disabled} onClick={() => void run(async () => {
        onSaved(await researchRoomApi.kernel(projectId, "workflow_opinions_dismiss_reply_suggestion", { input: body }, decodeOpinionWorkspace));
      })}>{say("放弃此建议", "Dismiss this suggestion")}</Button>
    </div>
  </article>;
}

function CitationInspector({ fact, projectId, run, busy, say }: { fact: Extract<OpinionAuthorFactDto, { citation: unknown }>; projectId: string; run: Run; busy: boolean; say: Say }) {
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

function StatementReviewInspector({ fact, projectId, run, busy, say }: {
  fact: Extract<OpinionAuthorFactDto, { kind: "manuscript_statement_review" }>;
  projectId: string;
  run: Run;
  busy: boolean;
  say: Say;
}) {
  const { review } = fact, { old, new: next } = review.sources;
  const [comparison, setComparison] = useState<AnalysisTableJoinComparisonDto>();
  const [failure, setFailure] = useState<unknown>();
  const en = say("zh", "en") === "en";
  return <>
    <p>{say("被复核的稿件原句", "Manuscript wording reviewed")}</p>
    <blockquote>{review.text}</blockquote>
    <p>{say("稿件复核时填写的理由", "Reason recorded in the manuscript review")} · {review.reason}</p>
    <p>{say("所选组", "Selected group")} · {review.group.group ?? say("缺失分组", "Missing group")}</p>
    <details><summary>{say("查看复核使用的冻结来源", "View the frozen sources used in this review")}</summary>
      <ul>{[old, next].map((ref, index) => <li key={ref.runId}>{index === 0 ? say("旧版输出", "Previous output") : say("新版输出", "New output")} · Run {ref.runId} · {ref.output.name} · {ref.output.candidateId} · SHA-256 {ref.output.digest}</li>)}</ul>
    </details>
    {failure !== undefined && <p role="alert">{analysisTableJoinError(failure, en)}</p>}
    {comparison
      ? <section aria-label={say("复核时两次运行的统计与观测", "Statistics and observations from both reviewed runs")}>
        <p>{say("在统计表中找到", "In the table, find")} <strong>{review.group.group ?? say("缺失分组", "Missing group")}</strong>
          {say("，点击「查看本组观测」逐条核对记录。", " and choose “View group observations” to check the individual records.")}</p>
        <AnalysisTableJoinComparisonEvidence projectId={projectId} en={en} comparison={comparison} compactSources />
        <Button type="button" variant="quiet" onClick={() => { setComparison(undefined); }}>{say("收起统计与观测", "Close statistics and observations")}</Button>
      </section>
      : <Button type="button" variant="quiet" disabled={busy} onClick={() => void run(async () => {
        setFailure(undefined);
        try {
          const result = await readAnalysisTableJoinComparison(projectId, old, next);
          if (result.differences.length || !result.rows.some(row => row.kind === review.group.kind && row.group === review.group.group))
            throw Error("source_changed");
          setComparison(result);
        } catch (error) { setFailure(error); }
      })}>{say("查看两次统计及本组观测", "View both statistics and group observations")}</Button>}
  </>;
}

function MappingObservationInspector({ fact, projectId, run, busy, say }: {
  fact: Extract<OpinionAuthorFactDto, { kind: "manuscript_mapping_observation" }>;
  projectId: string; run: Run; busy: boolean; say: Say;
}) {
  const [source, setSource] = useState<{ comparison: AnalysisTableJoinComparisonDto; selection: ObservationSelection }>();
  const { basis } = fact, { mapping, observation, oldSourceRef, newSourceRef } = basis, referenceRecord = mapping.newReference.record;
  const open = (table: "observation" | "reference", record: number) => void run(async () => {
    const comparison = await researchRoomApi.kernel(projectId, "workflow_table_join_results_compare",
      { input: { resultRef: oldSourceRef, newSourceRef } }, decodeAnalysisTableJoinComparison);
    if (comparison.differences.length || JSON.stringify(comparison.old.sourceRef) !== JSON.stringify(oldSourceRef) ||
        JSON.stringify(comparison.next.sourceRef) !== JSON.stringify(newSourceRef)) throw Error("source_changed");
    setSource({ comparison, selection: { side: "next", table, record } });
  });
  return <>
    <div className="kernel-actions">
      <Button type="button" variant="quiet" disabled={busy} onClick={() => { open("observation", observation.record); }}>{say("查看观测原始记录", "Open original observation")}</Button>
      {referenceRecord !== null && <Button type="button" variant="quiet" disabled={busy} onClick={() => { open("reference", referenceRecord); }}>{say("查看新版对照记录", "Open new reference record")}</Button>}
    </div>
    {source && <SourceRecord projectId={projectId} en={say("zh", "en") === "en"} comparison={source.comparison} selection={source.selection} onClose={() => { setSource(undefined); }} />}
  </>;
}

export function AuthorFact({ fact, projectId, run, busy, say, openStatistics }: { fact: OpinionAuthorFactDto; projectId: string; run: Run; busy: boolean; say: Say; openStatistics?: boolean }) {
  if (fact.kind === "analysis_units") return <OpinionAnalysisUnits fact={fact} projectId={projectId} en={say("zh", "en") === "en"} />;
  if (fact.kind === "supplementary_group_comparison") return <div className="opinion-author-fact">
    <p><strong>{say("补充依据", "Supplementary evidence")} · {fact.group.group ?? say("缺失分组", "Missing group")}</strong></p>
    <p>{say("有效观测数", "Valid observations")} {fact.before.effectiveRows} → {fact.after.effectiveRows} · {say("均值", "Mean")} {fact.before.mean ?? "—"} → {fact.after.mean ?? "—"}</p>
    <OverallStatisticsInspector key={JSON.stringify([projectId, fact])} fact={fact} projectId={projectId} busy={busy} say={say} openStatistics={openStatistics} />
  </div>;
  if (fact.kind === "word_follow_up_overall_statistics")
    return <OverallStatisticsInspector key={JSON.stringify([projectId, fact])} fact={fact} projectId={projectId} busy={busy} say={say} openStatistics={openStatistics} />;
  if (fact.kind === "manuscript_mapping_observation") {
    const { basis } = fact, { mapping, observation, newSourceRef } = basis;
    return <div className="opinion-author-fact">
      <p>{say("已采纳 Methods 的映射与实际观测", "Adopted Methods mapping and included observation")} · {fact.sectionId} / {fact.blockId}</p>
      <p>{say("稿件版本", "Manuscript version")} · {fact.version.revisionId} · {fact.version.receiptId}</p>
      <p>{say("映射", "Mapping")} · {mapping.key} · {say(`第 ${mapping.oldReference.version} 版`, `Version ${mapping.oldReference.version}`)} {mapping.before ?? say("无匹配", "No match")} → {say(`第 ${mapping.newReference.version} 版`, `Version ${mapping.newReference.version}`)} {mapping.after ?? say("无匹配", "No match")}</p>
      <p>{say("新版对照记录号", "New reference data record")} · {mapping.newReference.record} · {mapping.newReference.artifactId}@{mapping.newReference.revisionId}</p>
      <p>{say("观测数据记录号", "Observation data record")} · {observation.record}{observation.csvLine !== null ? ` · ${say("含表头 CSV 行号", "CSV line including header")} ${observation.csvLine}` : ""} · {mapping.key} · {observation.value} · {observation.group}</p>
      <p>{say("该记录纳入均值", "This observation was included in the mean")} · Run {newSourceRef.runId} · {newSourceRef.output.name} · {newSourceRef.output.candidateId} · SHA-256 {newSourceRef.output.digest}</p>
      <MappingObservationInspector key={JSON.stringify([projectId, fact])} fact={fact} projectId={projectId} run={run} busy={busy} say={say} />
    </div>;
  }
  if (fact.kind === "manuscript_statement_review") return <div className="opinion-author-fact">
    <p>{say("已采纳的稿件措辞复核", "Adopted manuscript wording review")}</p>
    <StatementReviewInspector key={JSON.stringify([projectId, fact])} fact={fact} projectId={projectId} run={run} busy={busy} say={say} />
    <details><summary>{say("稿件位置与版本详情", "Manuscript location and version details")}</summary>
      <p>{fact.sectionId} / {fact.blockId}</p>
      <p>{say("被复核的正式版本", "Reviewed adopted version")} · {fact.base.draftId} · {fact.base.revisionId} · {fact.base.receiptId}</p>
      <p>{say("承载复核理由的正式版本", "Adopted version carrying the review reason")} · {fact.after.draftId} · {fact.after.revisionId} · {fact.after.receiptId}</p>
    </details>
  </div>;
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

type OverallStatisticsFact = Extract<OpinionAuthorFactDto, { kind: "word_follow_up_overall_statistics" | "supplementary_group_comparison" }>
  | { kind: "delivery_group"; oldSourceRef: RevisionGroupObservationSelectionDto["resultRef"];
      newSourceRef: RevisionGroupObservationSelectionDto["newSourceRef"]; group: RevisionGroupObservationSelectionDto["group"] };

export function OverallStatisticsInspector({ fact, projectId, busy, say, openStatistics = false }: { fact: OverallStatisticsFact; projectId: string; busy: boolean; say: Say; openStatistics?: boolean }) {
  const [comparison, setComparison] = useState<AnalysisTableJoinComparisonDto>();
  const [showComparison, setExpanded] = useState(false);
  const expanded = openStatistics || showComparison;
  const [failure, setFailure] = useState<unknown>();
  const en = say("zh", "en") === "en";
  useEffect(() => {
    if (!expanded) { setComparison(undefined); setFailure(undefined); return; }
    const controller = new AbortController();
    void readAnalysisTableJoinComparison(projectId, fact.oldSourceRef, fact.newSourceRef, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (value.differences.length || !value.rows.some(row => row.kind === "overall")) throw Error("result_unproven");
      if (fact.kind === "delivery_group" && !value.rows.some(row => row.kind === fact.group.kind && row.group === fact.group.group))
        throw Error("result_unproven");
      setComparison(value);
    }).catch((error: unknown) => { if (!controller.signal.aborted) setFailure(error); });
    return () => { controller.abort(); };
  }, [expanded, projectId, fact]);
  return <section className="opinion-author-fact">
    {!openStatistics && <><p>{fact.kind === "supplementary_group_comparison" ? say("后续对照使用的两次运行", "Runs used for this comparison") : say("两次运行的总体统计", "Overall statistics from both runs")}</p>
    <details><summary>{say("运行与统计文件身份", "Run and statistics file identities")}</summary>
      <ul>{[fact.oldSourceRef, fact.newSourceRef].map(ref => <li key={ref.runId}>Run {ref.runId} · {ref.output.name} · SHA-256 {ref.output.digest}</li>)}</ul>
    </details>
    <Button type="button" variant="quiet" disabled={busy} aria-expanded={expanded} onClick={() => { setExpanded(!expanded); }}>
      {expanded ? say("收起统计比较", "Collapse statistics comparison") : say("查看两次运行的统计依据", "View statistics evidence from both runs")}
    </Button></>}
    {expanded && (failure !== undefined ? <p role="alert">{analysisTableJoinError(failure, en)}</p>
      : comparison ? <AnalysisTableJoinComparisonEvidence projectId={projectId} en={en} comparison={comparison} compactSources={openStatistics}
        {...(fact.kind === "delivery_group" ? { initialGroup: fact.group } : {})} />
      : <p role="status">{say("正在读取答复绑定的两份冻结统计输出…", "Reading both frozen statistics outputs…")}</p>)}
  </section>;
}

export function OpinionSupplementaryGroupEvidence({ itemId, projectId, workspace, en, busy, readOnly, editorDirty, run, onSaved, onDirtyChange }: SharedProps & { itemId: string }) {
  const say: Say = (zh, english) => en ? english : zh;
  const requestId = useRequestId();
  const [available, setAvailable] = useState<OpinionAuthorChoicesDto>();
  const [choiceId, setChoiceId] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<OpinionAuthorLinkPreviewDto>();
  const [mode, setMode] = useState<"statement_review" | "supplementary_group_comparison">("supplementary_group_comparison");
  const key = "supplement:" + itemId;
  useEffect(() => { onDirtyChange(key, Boolean(reason.trim())); return () => { onDirtyChange(key, false); }; }, [onDirtyChange, key, reason]);
  const item = workspace.round.items.find(row => row.id === itemId);
  const originalId = workspace.round.comments.find(row => row.id === item?.commentId)?.followUp?.originalItemId;
  const original = workspace.round.items.find(row => row.id === originalId);
  const previous = workspace.round.authorAssociations?.find(row => row.itemId === originalId && row.fact.kind === "manuscript_statement_review");
  if (!original || previous?.fact.kind !== "manuscript_statement_review") return null;
  const wording = previous.fact;
  const saved = workspace.round.authorAssociations?.filter(row => row.itemId === itemId &&
    (row.fact.kind === "manuscript_statement_review" || row.fact.kind === "supplementary_group_comparison")) ?? [];
  const inputFor = (type: typeof mode) => ({ candidateId: workspace.candidateId, draftId: workspace.draftId, itemId, mode: type,
    ...(type === "statement_review" ? { manuscriptId: wording.after.manuscriptId, afterDraftId: wording.after.draftId } : {}) });
  const body = { ...inputFor(mode), itemIds: [itemId], choiceIds: [choiceId], reason: reason.trim() };
  const disabled = busy || readOnly || editorDirty || !workspace.draftId;
  const clear = () => { setAvailable(undefined); setChoiceId(""); setReason(""); setPreview(undefined); };
  const load = (type: typeof mode) => void run(async () => {
    const result = await researchRoomApi.kernel(projectId, "workflow_opinions_author_choices", { input: inputFor(type) }, decodeOpinionAuthorChoices);
    setMode(type); setChoiceId(""); setPreview(undefined);
    setAvailable({ ...result, choices: result.choices.filter(({ fact }) =>
      (type === "statement_review" ? fact.kind === "manuscript_statement_review" : fact.kind === "supplementary_group_comparison") &&
      fact.blockId === wording.blockId && fact.sectionId === wording.sectionId) });
  });
  return <details className="opinion-author-association" open={saved.length === 0 || Boolean(available)}>
    <summary>{say("比较原答复与后续研究结果", "Compare the original evidence with later results")} {saved.length > 0 && say(`· 已关联 ${saved.length} 项`, `· ${saved.length} linked`)}</summary>
    <details><summary>{say("原事项采用的措辞复核", "Wording review used for the original issue")}</summary>
      <AuthorFact fact={wording} {...{ projectId, run, busy, say }} /></details>
    <p>{say("原答复保留当时的依据。可将原复核、或从其后一次运行继续比较的结果关联到这条追问。", "The original reply retains its evidence. Link its review or compare the later run in that review with a subsequent result.")}</p>
    {saved.map(row => <Association key={row.id} association={row} status={workspace.authorBasisStatuses?.find(entry => entry.associationId === row.id)} {...{ projectId, run, busy, say }} />)}
    <div className="kernel-actions">
      <Button type="button" variant="quiet" disabled={busy || !workspace.draftId} onClick={() => { load("statement_review"); }}>{say("引用原措辞复核", "Use original wording review")}</Button>
      <Button type="button" variant="quiet" disabled={busy || !workspace.draftId} onClick={() => { load("supplementary_group_comparison"); }}>{say("选择后续分组结果", "Choose subsequent group results")}</Button>
    </div>
    {available && <>
      {!available.choices.length && <p role="status">{say("没有找到与原依据可直接对照的结果。", "No directly comparable result is available.")}</p>}
      {available.choices.map(({ id, fact }) => <article key={id}>
        <label><input type="radio" name={key} checked={choiceId === id} disabled={disabled} onChange={() => { setChoiceId(id); setPreview(undefined); }} />
        {say("用于这条追问", "Use for this follow-up")}</label>
        <AuthorFact {...{ fact, projectId, run, busy, say }} openStatistics={choiceId === id} />
      </article>)}
      {choiceId && <>
        <label>{say("本次引用的理由和适用范围", "Reason and scope for this link")}<textarea rows={2} maxLength={4096} value={reason} onChange={event => { setReason(event.target.value); setPreview(undefined); }} /></label>
        <Button type="button" disabled={disabled || !body.reason} onClick={() => void run(async () => {
          setPreview(await researchRoomApi.kernel(projectId, "workflow_opinions_author_link_preview", { input: body }, decodeOpinionAuthorLinkPreview));
        })}>{say("预览追问依据", "Preview evidence link")}</Button>
        {preview && <><p>{preview.reason}</p>
          <Button type="button" disabled={disabled} onClick={() => void run(async () => {
            const decision = { ...body, previewHash: preview.previewHash };
            onSaved(await researchRoomApi.kernel(projectId, "workflow_opinions_author_link_save", { input: { ...decision, requestId: requestId(decision) } }, decodeOpinionWorkspace));
            clear();
          })}>{say("确认用于本次追问", "Confirm evidence for this follow-up")}</Button></>}
      </>}
      <Button type="button" variant="quiet" disabled={busy} onClick={clear}>{say("收起并放弃未保存的选择", "Close and discard unsaved selection")}</Button>
    </>}
  </details>;
}

export function OpinionWordOverallEvidence({ itemId, projectId, workspace, en, busy, readOnly, editorDirty, run, onSaved, onDirtyChange }: SharedProps & { itemId: string }) {
  const say: Say = (zh, english) => en ? english : zh;
  const requestId = useRequestId();
  const [read, setRead] = useState<{ draftId: string; choiceId: string; comparison: AnalysisTableJoinComparisonDto }>();
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<OpinionAuthorLinkPreviewDto>();
  const dirtyKey = `word-overall:${itemId}`;
  const pending = Boolean(reason.trim());
  useEffect(() => { onDirtyChange(dirtyKey, pending); return () => { onDirtyChange(dirtyKey, false); }; }, [onDirtyChange, dirtyKey, pending]);
  const current = read?.draftId === workspace.draftId ? read : undefined;
  const input = { candidateId: workspace.candidateId, draftId: workspace.draftId, itemId, mode: "word_follow_up_overall_statistics" as const };
  const disabled = busy || readOnly || editorDirty || !workspace.draftId;
  const association = workspace.round.authorAssociations?.find(entry => entry.itemId === itemId && entry.fact.kind === input.mode);
  const body = { ...input, itemIds: [itemId], choiceIds: current ? [current.choiceId] : [], reason: reason.trim() };
  const clear = () => { setRead(undefined); setPreview(undefined); setReason(""); };
  return <section aria-label={say("追问的总体统计依据", "Overall statistics evidence for this follow-up")}>
    {association ? <Association association={association} status={workspace.authorBasisStatuses?.find(entry => entry.associationId === association.id)} projectId={projectId} run={run} busy={busy} say={say} /> : <>
      <Button type="button" variant="quiet" disabled={busy || !workspace.draftId} aria-expanded={Boolean(current)} onClick={() => {
        if (current) { clear(); return; }
        void run(async () => {
          const result = await researchRoomApi.kernel(projectId, "workflow_opinions_author_choices", { input }, decodeOpinionAuthorChoices);
          const choice = result.choices[0];
          if (result.choices.length !== 1 || choice?.fact.kind !== input.mode || !workspace.draftId) throw Error("invalid_opinions_projection");
          const comparison = await readAnalysisTableJoinComparison(projectId, choice.fact.oldSourceRef, choice.fact.newSourceRef);
          if (!comparison.rows.some(row => row.kind === "overall")) throw Error("invalid_analysis_table_join_projection");
          setRead({ draftId: workspace.draftId, choiceId: choice.id, comparison });
        });
      }}>{current ? say("收起总体分母查证", "Collapse overall denominator evidence") : say("查证总体均值的分母", "Inspect the denominator of the overall mean")}</Button>
      {current && <>
        <AnalysisTableJoinComparisonEvidence projectId={projectId} en={en} comparison={current.comparison} />
        {!readOnly && <>
          <label>{say("关联总体统计的理由", "Reason for linking overall statistics")}<textarea rows={2} maxLength={4096} value={reason} onChange={event => { setReason(event.target.value); setPreview(undefined); }} /></label>
          <Button type="button" disabled={disabled || !body.reason} onClick={() => void run(async () => {
            setPreview(await researchRoomApi.kernel(projectId, "workflow_opinions_author_link_preview", { input: body }, decodeOpinionAuthorLinkPreview));
          })}>{say("预览总体统计依据关联", "Preview the overall statistics link")}</Button>
          {preview && <section aria-label={say("总体统计关联预览", "Overall statistics link preview")}>
            <p>{say("将上方两份冻结统计输出关联到此追问。", "Link the two frozen statistical outputs above to this follow-up.")} {preview.reason}</p>
            <Button type="button" disabled={disabled} onClick={() => void run(async () => {
              const decision = { ...body, previewHash: preview.previewHash };
              onSaved(await researchRoomApi.kernel(projectId, "workflow_opinions_author_link_save", { input: { ...decision, requestId: requestId(decision) } }, decodeOpinionWorkspace));
              clear();
            })}>{say("确认关联两份冻结统计输出", "Confirm the link to both frozen outputs")}</Button>
            <Button type="button" variant="quiet" disabled={busy} onClick={() => { setPreview(undefined); }}>{say("取消关联预览", "Cancel link preview")}</Button>
          </section>}
        </>}
      </>}
    </>}
  </section>;
}

function Association({ association, status, projectId, run, busy, say }: { association: OpinionAuthorAssociationDto; status?: OpinionAuthorBasisStatusDto; projectId: string; run: Run; busy: boolean; say: Say }) {
  return <article className="opinion-author-association">
    <p>{statusLabel(status, say)}</p>
    {status?.status !== "unavailable" && <AuthorFact fact={association.fact} projectId={projectId} run={run} busy={busy} say={say} />}
    <p>{say("作者关联理由", "Author's reason for the relation")}: {association.reason}</p>
    <details><summary>{say("关联意见编号", "Linked issue ID")}</summary>{association.itemId}</details>
  </article>;
}

export function OpinionAuthorChanges(props: SharedProps & { itemId: string; manuscripts: OpinionStructuredManuscriptChoiceDto[]; onRefreshVersions: () => Promise<void> }) {
  const { projectId, workspace, busy, readOnly, editorDirty, run, onSaved, itemId, manuscripts } = props;
  const say: Say = (zh, english) => props.en ? english : zh;
  const [mode, setMode] = useState<"changes" | "current_excerpt" | "statement_review" | "mapping_observation" | "analysis_units">("changes");
  const [baseDraftId, setBaseDraftId] = useState("");
  const [afterDraftId, setAfterDraftId] = useState("");
  const [choices, setChoices] = useState<{ key: string; value: OpinionAuthorChoicesDto }>();
  const [choiceIds, setChoiceIds] = useState<string[]>([]);
  const [itemIds, setItemIds] = useState<string[]>([itemId]);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<{ key: string; value: OpinionAuthorLinkPreviewDto }>();
  const previewEpoch = useRef(0);
  const requestId = useRequestId();
  const dirtyKey = `author-change:${itemId}`;
  const pending = Boolean(reason.trim() || choiceIds.length);
  useEffect(() => { props.onDirtyChange(dirtyKey, pending); return () => { props.onDirtyChange(dirtyKey, false); }; }, [props.onDirtyChange, dirtyKey, pending]);
  const manuscriptId = workspace.round.manuscript.structured?.manuscriptId ?? "";
  const versions = manuscripts.filter((entry) => entry.manuscriptId === manuscriptId);
  const singleItem = mode === "mapping_observation" || mode === "analysis_units";
  const base = { candidateId: workspace.candidateId, draftId: workspace.draftId ?? "", manuscriptId, afterDraftId, mode,
    ...(singleItem ? { itemId } : {}),
    ...(mode === "statement_review" || singleItem ? {} : { baseDraftId: mode === "current_excerpt" ? afterDraftId : baseDraftId }) };
  const choicesKey = JSON.stringify(base), matchingChoices = choices?.key === choicesKey ? choices.value : undefined;
  const scope = useRef(choicesKey);
  scope.current = choicesKey;
  const input = { ...base, itemIds, choiceIds, reason: reason.trim() }, inputKey = JSON.stringify(input), matchingPreview = preview?.key === inputKey ? preview.value : undefined;
  const disabled = busy || readOnly || editorDirty || !workspace.draftId;
  const existing = (workspace.round.authorAssociations ?? []).filter((association) => association.itemId === itemId);
  const associationHistory = (workspace.round.authorAssociationHistory ?? []).filter((association) => association.itemId === itemId);
  const discardPreview = () => { previewEpoch.current += 1; setPreview(undefined); };
  const loadChoices = (preserve: boolean) => run(async () => {
    discardPreview();
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_author_choices", { input: base }, decodeOpinionAuthorChoices);
    if (scope.current !== choicesKey) return;
    setChoices({ key: choicesKey, value });
    setChoiceIds(old => preserve ? old.filter(id => value.choices.some(choice => choice.id === id)) : []);
  });
  const previewLinks = () => run(async () => {
    const epoch = ++previewEpoch.current;
    const value = await researchRoomApi.kernel(projectId, "workflow_opinions_author_link_preview", { input }, decodeOpinionAuthorLinkPreview);
    if (previewEpoch.current === epoch) setPreview({ key: inputKey, value });
  });
  return <section className="opinion-author-links" style={{ overflowWrap: "anywhere" }} aria-label={say("作者修改与证据关系", "Author changes and evidence relations")}>
    <h5>{say("关联已采纳的作者修改或现有证据", "Link an adopted author change or existing evidence")}</h5>
    <p>{say("只关联明确选择的事实；不会再次修改稿件、创建模型任务或自动关闭意见。", "Only explicitly selected facts are linked. This does not edit the manuscript again, create a model task, or close the issue.")}</p>
    {existing.map((association) => <Association key={association.id} association={association} projectId={projectId} run={run} busy={busy} status={workspace.authorBasisStatuses?.find((entry) => entry.associationId === association.id)} say={say} />)}
    {associationHistory.length > 0 && <details><summary>{say("查看此意见的历史关联理由", "View historical relation reasons for this issue")}</summary>{associationHistory.map((association, index) => <p key={`${association.id}:${index}`}>{association.id} · {association.reason}</p>)}</details>}
    {!manuscriptId ? <p>{say("此轮没有结构化稿件，不能关联作者正文版本。", "This round has no structured manuscript to compare.")}</p> : <>
      <Button variant="quiet" disabled={busy} onClick={() => void run(props.onRefreshVersions)}>{say("刷新已采纳稿件版本", "Refresh adopted manuscript versions")}</Button>
      <label>{say("关联方式", "Relation type")}<select value={mode} onChange={(event) => { setMode(event.target.value as typeof mode); discardPreview(); setChoiceIds([]); setItemIds([itemId]); }}><option value="changes">{say("比较两次正式采纳的作者修改", "Compare two adopted manuscript versions")}</option><option value="current_excerpt">{say("选择当前稿件已有的证据作为解释依据", "Use an existing current-manuscript excerpt as an explanation basis")}</option><option value="statement_review">{say("选择已采纳的稿件措辞复核", "Choose an adopted manuscript wording review")}</option><option value="mapping_observation">{say("选择 Methods 映射与观测依据", "Choose Methods mapping and observation evidence")}</option><option value="analysis_units">{say("分析口径与主体贡献", "Analysis units and subject contributions")}</option></select></label>
      {mode === "changes" && <label>{say("已采纳基线", "Adopted baseline")}<select aria-label={say("已采纳基线", "Adopted baseline")} value={baseDraftId} onChange={(event) => { setBaseDraftId(event.target.value); discardPreview(); setChoiceIds([]); }}><option value="">{say("选择基线", "Choose baseline")}</option>{versions.map((version) => <option key={version.draftId} value={version.draftId}>{version.title} · v{version.version} · {version.revisionId} · {version.receiptId}</option>)}</select></label>}
      <label>{mode === "changes" ? say("已采纳后继版本", "Adopted successor") : mode === "current_excerpt" ? say("当前已采纳版本", "Current adopted version") : say("选择已采纳稿件版本", "Choose an adopted manuscript version")}<select value={afterDraftId} onChange={(event) => { setAfterDraftId(event.target.value); discardPreview(); setChoiceIds([]); }}><option value="">{say("选择版本", "Choose version")}</option>{versions.filter((version) => mode !== "current_excerpt" || version.current).map((version) => <option key={version.draftId} value={version.draftId}>{version.title} · v{version.version} · {version.revisionId} · {version.receiptId}</option>)}</select></label>
      <Button disabled={(mode === "analysis_units" ? busy || !workspace.draftId : disabled) || !afterDraftId || mode === "changes" && (!baseDraftId || baseDraftId === afterDraftId)} onClick={() => void loadChoices(false)}>{mode === "analysis_units" ? say("读取该稿关联统计", "Read statistics linked to this manuscript") : mode === "statement_review" ? say("读取此版本的稿件复核", "Read wording reviews in this version") : mode === "mapping_observation" ? say("读取 Methods 映射与观测", "Read Methods mappings and observations") : say("读取确切变化与可选摘录", "Read exact changes and selectable excerpts")}</Button>
      {matchingChoices && <><p>{matchingChoices.choices.length ? say("选择要关联的确切事实。", "Select the exact facts to link.") : mode === "analysis_units" ? say("此稿没有可核验的统计口径依据。", "No verifiable analysis units are linked to this manuscript.") : mode === "statement_review" ? say("此版本没有可关联的稿件措辞复核。", "This version has no selectable manuscript wording review.") : mode === "mapping_observation" ? say("此版本没有可关联的已纳入观测。", "This version has no selectable included observations.") : say("所选版本没有可关联的作者变化或摘录。", "There are no selectable author changes or excerpts for these versions.")}</p>{matchingChoices.choices.map((choice) => <article key={choice.id}><label><input type="checkbox" disabled={busy || readOnly} checked={choiceIds.includes(choice.id)} onChange={(event) => { discardPreview(); setChoiceIds((old) => event.target.checked ? [...old, choice.id] : old.filter((id) => id !== choice.id)); }} />{choice.fact.kind === "analysis_units" ? analysisUnitsFactLabel(choice.fact, props.en) : say("选择此事实", "Select this fact")}</label>{choice.fact.kind === "analysis_units" ?
        <OpinionAnalysisUnits fact={choice.fact} projectId={projectId} en={props.en} compact {...(!readOnly ? { onComputed: () => void loadChoices(true) } : {})} />
        : <AuthorFact fact={choice.fact} projectId={projectId} run={run} busy={busy} say={say} />}</article>)}</>}
      {matchingChoices && matchingChoices.choices.length > 0 && <><fieldset><legend>{say("选择对应意见", "Choose related issues")}</legend>{workspace.round.items.filter((item) => !singleItem || item.id === itemId).map((item) => <label key={item.id}><input type="checkbox" disabled={busy || readOnly} checked={itemIds.includes(item.id)} onChange={(event) => { discardPreview(); setItemIds((old) => event.target.checked ? [...old, item.id] : old.filter((id) => id !== item.id)); }} />{item.summary || item.sourceSpan.text} · {item.id}</label>)}</fieldset><label>{say("作者关联理由（必填）", "Author's reason for this relation (required)")}<textarea rows={2} maxLength={4096} value={reason} onChange={(event) => { setReason(event.target.value); discardPreview(); }} /></label><Button disabled={disabled || !choiceIds.length || !itemIds.length || !reason.trim()} onClick={() => void previewLinks()}>{say("预览选择的意见与事实", "Preview the selected issues and facts")}</Button></>}
      {matchingPreview && <section><h6>{say("确认关联预览", "Confirm relation preview")}</h6>{matchingPreview.associations.map((association) => <Association key={association.id} association={association} projectId={projectId} run={run} busy={busy} say={say} />)}<Button disabled={disabled} onClick={() => void run(async () => { const body = { ...input, previewHash: matchingPreview.previewHash }; const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_author_link_save", { input: { ...body, requestId: requestId(body) } }, decodeOpinionWorkspace); onSaved(updated); setChoices(undefined); setChoiceIds([]); setPreview(undefined); setReason(""); })}>{say("确认并保存这些关联", "Confirm and save these relations")}</Button></section>}
      {pending && <Button variant="quiet" disabled={busy} onClick={() => { setChoiceIds([]); setItemIds([itemId]); setReason(""); discardPreview(); }}>{say("清除未保存的关联选择", "Clear unsaved relation selections")}</Button>}
    </>}
  </section>;
}

export interface OpinionReplySelection { start: number; end: number; text: string }
function claimFactLabel(fact: OpinionAuthorFactDto, say: Say) {
  switch (fact.kind) {
    case "manuscript_statement_review": return say("稿件措辞复核", "Manuscript wording review");
    case "manuscript_mapping_observation": return say("稿件中的映射与观测", "Mapping and observation in the manuscript");
    case "word_follow_up_overall_statistics": return say("两次运行的总体统计", "Overall statistics from both runs");
    case "supplementary_group_comparison": return say("补充分组对照", "Supplementary group comparison");
    case "analysis_units": return analysisUnitsFactLabel(fact, say("zh", "en") === "en");
    case "text_change": return say("稿件正文修改", "Manuscript text change");
    case "current_excerpt": return say("稿件中的作者摘录", "Author excerpt in the manuscript");
    case "citation_added": return say("稿件中新增的引用", "Citation added to the manuscript");
    case "citation_removed": return say("稿件中移除的引用", "Citation removed from the manuscript");
  }
}

export function OpinionAuthorClaim(props: SharedProps & { response: OpinionResponseDto; selection?: OpinionReplySelection; focusedItemId?: string; suggestedAssociationId?: string }) {
  const { projectId, workspace, response, selection, busy, readOnly, editorDirty, run, onSaved, focusedItemId, suggestedAssociationId } = props;
  const say: Say = (zh, english) => props.en ? english : zh;
  const associations = useMemo(() => (workspace.round.authorAssociations ?? []).filter((entry) => response.itemIds.includes(entry.itemId)).sort((a, b) =>
    Number(b.id === suggestedAssociationId) - Number(a.id === suggestedAssociationId) ||
    Number(b.itemId === focusedItemId) - Number(a.itemId === focusedItemId)), [workspace.round.authorAssociations, response.itemIds, focusedItemId, suggestedAssociationId]);
  const [selected, setSelected] = useState<string[]>([]), [reviewBindingIds, setReviewBindingIds] = useState<string[]>([]), [historical, setHistorical] = useState(false), [reason, setReason] = useState("");
  const [preview, setPreview] = useState<{ key: string; value: OpinionAuthorClaimPreviewDto }>();
  const previewEpoch = useRef(0);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const requestId = useRequestId();
  const dirtyKey = `author-claim:${response.id}`;
  const pending = Boolean(selected.length || reviewBindingIds.length || reason.trim());
  useEffect(() => { props.onDirtyChange(dirtyKey, pending); return () => { props.onDirtyChange(dirtyKey, false); }; }, [props.onDirtyChange, dirtyKey, pending]);
  const selectedRange = selection && opinionTargetSelectionFromOffsets(response.text, String(selection.start), String(selection.end));
  const rangeValid = selection && selectedRange && selection.end - selection.start <= 4096 && selectedRange.quote === selection.text;
  const occurrenceStarts: number[] = [];
  if (rangeValid) for (let offset = response.text.indexOf(selection.text); offset !== -1; offset = response.text.indexOf(selection.text, offset + 1)) occurrenceStarts.push(offset);
  const historicalOption = reviewBindingIds.length > 0 || selected.some((id) => {
    const state = workspace.authorBasisStatuses?.find((entry) => entry.associationId === id);
    return state?.status === "historical" || state?.status === "needs_review";
  });
  const input = { candidateId: workspace.candidateId, draftId: workspace.draftId ?? "", responseId: response.id, start: selection?.start ?? 0, end: selection?.end ?? 0, text: selection?.text ?? "", associationIds: selected, reason: reason.trim(), ...(reviewBindingIds.length ? { reviewBindingIds } : {}), ...(historical && historicalOption ? { historical: true } : {}) };
  const key = JSON.stringify(input);
  const previewContext = JSON.stringify({ key, reason, projectId, focusedItemId, responseText: response.text,
    opinionPreviewHash: workspace.previewHash, editorDirty, associations, statuses: workspace.authorBasisStatuses });
  useLayoutEffect(() => {
    previewEpoch.current += 1;
    setPreview(undefined);
    return () => { previewEpoch.current += 1; };
  }, [previewContext]);
  const invalidatePreview = () => { previewEpoch.current += 1; setPreview(undefined); };
  const matchingPreview = preview?.key === key ? preview.value : undefined;
  useEffect(() => {
    if (!focusedItemId || !matchingPreview) return;
    previewHeading.current?.focus({ preventScroll: true });
    previewHeading.current?.scrollIntoView({ block: "center" });
  }, [focusedItemId, matchingPreview]);
  const disabled = busy || readOnly || editorDirty || !workspace.draftId;
  const unavailableSelection = selected.some(id => !associations.some(association => association.id === id) ||
    !workspace.authorBasisStatuses?.some(status => status.associationId === id && status.status !== "unavailable"));
  const historicalRequired = selected.some(id => workspace.authorBasisStatuses?.some(status => status.associationId === id &&
    (status.status === "historical" || status.status === "needs_review")));
  return <section className="opinion-author-claims" style={{ overflowWrap: "anywhere" }} aria-label={say("回复文字的作者依据", "Author basis for response text")}>
    <h5>{say("为回复中选中的文字关联依据", "Link evidence to selected response text")}</h5>
    <p>{focusedItemId ? say("在回复框中选中文字，选择依据并填写理由，再预览确认。", "Select text in the reply, choose evidence and give a reason, then preview and confirm.") : say("在上方回复框中选中确切文字；相同句子的不同位置会分别记录。先保存回复草稿，再预览和确认关联。", "Select an exact range in the response above; repeated sentences are distinguished by position. Save the response draft before previewing and confirming a link.")}</p>
    {rangeValid && focusedItemId ? <><p>{say("所选回复文字", "Selected reply text")}</p><blockquote>{selection.text}</blockquote><details><summary>{say("查看所选位置", "View selection position")}</summary><p>{selection.start}–{selection.end} · {selection.text}</p></details></> :
      <p>{rangeValid ? `${say("所选范围", "Selected range")}: ${selection.start}–${selection.end} · ${selection.text}` : say("尚未选择有效的回复范围。", "No valid response range selected.")}</p>}
    {rangeValid && occurrenceStarts.length > 1 && <p role="status">{say(`这段文字出现了 ${occurrenceStarts.length} 次，当前选择的是第 ${occurrenceStarts.indexOf(selection.start) + 1} 处。`, `This text occurs ${occurrenceStarts.length} times; the selected occurrence is number ${occurrenceStarts.indexOf(selection.start) + 1}.`)}</p>}
    {selection && !rangeValid && <p role="status">{say("回复文字或所选位置已变化，请在回复框中重新选择。", "The reply text or selected location changed. Select the range again in the editor.")}</p>}
    {editorDirty && response.claimBindings.some(binding => binding.kind === "author_basis") && <p role="status">{say("以下关联属于上次保存的回复。当前文字尚未保存，关联位置需要重新核对。", "The links below belong to the last saved reply. The current text is unsaved and their positions need to be checked again.")}</p>}
    {response.claimBindings.filter(binding => binding.kind === "author_basis").map(binding => {
      const state = workspace.claimStatuses?.find(entry => entry.responseId === response.id && entry.bindingId === binding.id);
      const association = associations.find(entry => entry.id === binding.referenceId);
      return <article key={binding.id}>
        {focusedItemId ? <><p>{editorDirty ? say("上次保存时已关联的文字", "Text linked in the last saved reply") : say("已关联依据的文字", "Text with linked evidence")}</p><blockquote>{binding.text}</blockquote><details><summary>{say("查看关联位置", "View linked position")}</summary>{binding.start}–{binding.end}</details></> : <p>{say("已关联回复范围", "Linked response range")}: {binding.start}–{binding.end} · {binding.text}</p>}
        <p>{say("关联状态", "Relation status")}: {state ? stateLabel(state.status, say) : say("未知", "Unknown")} {state?.reasons.map(reason => reasonLabel(reason, say)).join("; ")}</p>
        <p>{say("作者理由", "Author's reason")}: {binding.author?.reason}</p>
        {association && state?.status !== "unavailable" && <details>
          <summary>{say("查看这段文字的依据", "Inspect evidence for this passage")}</summary>
          <AuthorFact fact={association.fact} projectId={projectId} run={run} busy={busy} say={say} />
        </details>}
        <label><input type="checkbox" disabled={busy || readOnly || editorDirty} checked={reviewBindingIds.includes(binding.id)} onChange={event => { invalidatePreview(); setReviewBindingIds(old => event.target.checked ? [...old, binding.id] : old.filter(id => id !== binding.id)); }} />{say("选择此绑定进行复核或替换", "Select this binding to review or replace")}</label>
      </article>;
    })}
    {response.bindingHistory && response.bindingHistory.length > 0 && <details><summary>{say("查看历史绑定", "View historical bindings")}</summary>{response.bindingHistory.map((binding, index) => <article key={`${binding.id}:${index}`}><p>{binding.text} · {binding.author?.reason}</p><details><summary>{say("查看历史位置", "View historical position")}</summary>{binding.start}–{binding.end}</details>{binding.kind === "author_basis" && <label><input type="checkbox" disabled={busy || readOnly || editorDirty} checked={reviewBindingIds.includes(binding.id)} onChange={(event) => { invalidatePreview(); setReviewBindingIds((old) => event.target.checked ? [...new Set([...old, binding.id])] : old.filter((id) => id !== binding.id)); }} />{say("选择此历史绑定进行复核", "Select this historical binding for review")}</label>}</article>)}</details>}
    {suggestedAssociationId && !associations.some(association => association.id === suggestedAssociationId) && <p role="alert">{say("对照中查看的依据已不在此回复的可选依据中，请重新读取并核对来源。", "The evidence viewed in the comparison is no longer available for this reply. Reload and check its source.")}</p>}
    {associations.length ? <fieldset><legend>{say("从已有依据中选择", "Choose existing evidence")}</legend>{associations.map((association) => {
      const status = workspace.authorBasisStatuses?.find(entry => entry.associationId === association.id);
      const unavailable = !status || status.status === "unavailable";
      return <article key={association.id}>
        {association.id === suggestedAssociationId && <p>{say("对照中查看过的依据，请核对后选择。", "Evidence viewed in the comparison. Review it before selecting.")}</p>}
        <label><input type="checkbox" disabled={busy || readOnly || unavailable} checked={selected.includes(association.id)} onChange={(event) => { invalidatePreview(); setSelected((old) => event.target.checked ? [...old, association.id] : old.filter((id) => id !== association.id)); }} />{focusedItemId || association.fact.kind === "analysis_units" ? claimFactLabel(association.fact, say) : say("选择此依据", "Select this basis")}</label>
        {focusedItemId ? <><p>{say("原关联理由", "Original reason for the link")} · {association.reason}</p><p>{statusLabel(status, say)}</p><details><summary>{say("查看原句与研究依据", "View original wording and evidence")}</summary><Association association={association} projectId={projectId} run={run} busy={busy} status={status} say={say} /></details></> : <Association association={association} projectId={projectId} run={run} busy={busy} status={status} say={say} />}
      </article>;
    })}</fieldset> : <p>{say("请先在相关意见中关联已采纳的作者变化或现有摘录。", "First link an adopted author change or existing excerpt to a related issue.")}</p>}
    {unavailableSelection && <p role="alert">{say("所选依据目前无法核验，请重新读取来源或取消该项选择。", "A selected source cannot currently be verified. Reload it or clear that selection.")}</p>}
    {historicalOption && <label><input type="checkbox" disabled={busy || readOnly} checked={historical} onChange={(event) => { invalidatePreview(); setHistorical(event.target.checked); }} />{say("明确使用所选历史依据，只作为曾经发生的事实", "Explicitly use the selected historical basis only as a past fact")}</label>}
    <label>{say("作者对应关系理由（必填）", "Author's reason for this connection (required)")}<textarea disabled={busy || readOnly} rows={2} maxLength={4096} value={reason} onChange={(event) => { invalidatePreview(); setReason(event.target.value); }} /></label>
    {!focusedItemId && <p>{say("更改回复、选区或依据后，请重新预览。", "Preview again after changing the reply, selection or evidence.")}</p>}
    <Button disabled={disabled || !rangeValid || !selected.length || !reason.trim() || unavailableSelection || (historicalRequired && !historical)} onClick={() => void run(async () => {
      const epoch = ++previewEpoch.current;
      setPreview(undefined);
      const value = await researchRoomApi.kernel(projectId, "workflow_opinions_author_claim_preview", { input }, decodeOpinionAuthorClaimPreview);
      if (previewEpoch.current === epoch) {
        assertOpinionClaimPreviewMatches(value, input);
        setPreview({ key, value });
      }
    })}>{say("预览回复范围与所选依据", "Preview response range and selected bases")}</Button>
    {matchingPreview && <section className="claim-preview"><h6 ref={previewHeading} tabIndex={-1}>{say("确认句级依据预览", "Confirm response-range basis preview")}</h6>
      <p>{say("所选回复文字", "Selected reply text")}</p><blockquote>{matchingPreview.text}</blockquote>
      {matchingPreview.associations.map((association) => <article key={association.id}>
        <p>{claimFactLabel(association.fact, say)}</p>
        <p>{say("原关联理由", "Original reason for the link")} · {association.reason}</p>
        <details><summary>{say("查看原句与研究依据", "View original wording and evidence")}</summary><Association association={association} projectId={projectId} run={run} busy={busy} status={matchingPreview.sourceStatus.find((status) => status.associationId === association.id)} say={say} /></details>
      </article>)}
      <p>{say("本次关联理由", "Reason for this link")} · {matchingPreview.reason}</p>
      <p>{say("本次确认只关联所选文字，其他文字仍由作者判断。", "This confirmation links only the selected text. Other wording remains the author's judgment.")}</p>
      <Button variant="primary" disabled={disabled || unavailableSelection || (historicalRequired && !historical)} onClick={() => void run(async () => {
        const body = { ...input, previewHash: matchingPreview.previewHash };
        invalidatePreview();
        const updated = await researchRoomApi.kernel(projectId, "workflow_opinions_author_claim_save",
          { input: { ...body, requestId: requestId(body) } }, decodeOpinionWorkspace);
        onSaved(updated);
        setSelected([]); setReviewBindingIds([]); setHistorical(false); setReason("");
      })}>{say("确认并保存句级关联", "Confirm and save range-level links")}</Button></section>}
    {pending && <Button variant="quiet" disabled={busy} onClick={() => { invalidatePreview(); setSelected([]); setReviewBindingIds([]); setHistorical(false); setReason(""); }}>{say("清除未保存的句级选择", "Clear unsaved range-level selections")}</Button>}
  </section>;
}
