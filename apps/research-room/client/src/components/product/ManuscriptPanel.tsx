import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { manuscriptObjectNumbering, manuscriptObjectReferencePattern } from "../../api/manuscript-reference-display.js";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { decodeLocalJson, type KernelReviewDto, type LocalJson } from "../../api/kernel-dto.js";
import type { OpinionManuscriptBindingDto } from "../../api/opinions-dto.js";
import { decodeManuscriptBibliographyChoices, decodeManuscriptBibliographyPreview, type ManuscriptBibliographyChoicesDto, type ManuscriptBibliographyPreviewDto, type ManuscriptBibliographyProjectionDto, type ManuscriptBibliographySelectionDto } from "../../api/manuscript-bibliography-dto.js";
import { decodeManuscriptDraftInput, decodeManuscriptHandoffPreview, decodeManuscriptPrepareAdoption, decodeManuscriptRead, decodeManuscriptUpdatePreview, decodeManuscripts, type ManuscriptAdoptionDto, type ManuscriptAuthorStatementDto, type ManuscriptBlockDto, type ManuscriptDocumentDto, type ManuscriptDraftInputDto, type ManuscriptHandoffAttachmentDto, type ManuscriptHandoffPreviewDto, type ManuscriptReadDto, type ManuscriptSectionDto, type ManuscriptSourceChoiceDto, type ManuscriptSelectedSourceKind, type ManuscriptSourceKind, type ManuscriptSummaryDto, type ManuscriptUpdatePreviewDto, type ManuscriptUpdateSourceKind, type ManuscriptFigureUpdateDto } from "../../api/manuscript-dto.js";
import { desktop } from "../../api/desktop.js";
import { Button } from "../primitives/Button.js";
import { ManuscriptMarkdownPreview } from "./ManuscriptMarkdownPreview.js";
import { ManuscriptObjectReferenceEditor } from "./ManuscriptObjectReferenceEditor.js";
import { markdownFor, manuscriptReferenceResolver, withManuscriptDraftHead } from "./manuscript-preview.js";
import { figureAssetPath } from "./manuscript-preview.js";
import { decodeFigureList, decodeFigureReadResult, type FigureAssetsDto, type FigureListDto, type FigureReadResultDto } from "../../api/figure-dto.js";
import { FigureAssetImage } from "./FigureAssetImage.js";
import { decodeManuscriptExportProjection, type ManuscriptExportFormatDto, type ManuscriptExportPreparationDto, type ManuscriptExportProjectionDto } from "../../api/manuscript-export-dto.js";
import { prepareManuscriptExport, releaseManuscriptExport, saveManuscriptExport } from "../../api/manuscript-export-api.js";
import { manuscriptExportErrorMessage } from "../../api/safe-errors.js";
import { ManuscriptExportContentPreview } from "./ManuscriptExportContentPreview.js";
import { ManuscriptPdfPreview } from "./ManuscriptPdfPreview.js";
import { manuscriptExportStatusText, type ManuscriptExportStatus } from "./manuscript-export-status.js";
import { ManuscriptExternalPanel } from "./ManuscriptExternalPanel.js";
import { decodeExternalSnapshot } from "../../api/manuscript-external-dto.js";
import { ManuscriptAuthorEvidence } from "./ManuscriptAuthorEvidence.js";
import { ManuscriptAnalysisUnits, ManuscriptFigureAnalysisUnits } from "./ManuscriptAnalysisUnits.js";
import { ManuscriptStatementReview } from "./ManuscriptStatementReview.js";
import { ManuscriptExecutedMethod } from "./ManuscriptExecutedMethod.js";
import { ManuscriptMappingBasis } from "./ManuscriptMappingBasis.js";
import { RevisionDeliveryPreview } from "./RevisionDeliveryPreview.js";
import { RevisionDeliveryWorkspace } from "./RevisionDeliveryWorkspace.js";
import { ManuscriptRevisionWorkspace, type ManuscriptCollationEdit, type ManuscriptRevisionEntry } from "./ManuscriptRevisionWorkspace.js";
import { RevisionGroupObservationsSelection } from "./RevisionGroupObservationsSelection.js";
import { RevisionFigureObservationsSelection } from "./RevisionFigureObservationsSelection.js";
import { selectionFromChoices, sourceSelectionChoices } from "./manuscript-source-selection.js";
import { decodeOpinionRoundList, type OpinionRoundListRowDto } from "../../api/opinions-dto.js";
import { decodeRevisionDeliveryChoices, type LegacyRevisionDeliverySelectionDto, type RevisionDeliveryChoicesDto, type RevisionDeliveryEntryPointDto, type RevisionDeliveryNavigationDto, type RevisionFigureObservationSelectionDto, type RevisionGroupObservationSelectionDto, type RevisionOverallObservationSelectionDto } from "../../api/revision-delivery-dto.js";

const sectionKinds = [
  ["abstract", "摘要", "Abstract"],
  ["introduction", "引言", "Introduction"],
  ["related_work", "相关研究", "Related work"],
  ["methods", "方法／论证路径", "Methods / argument"],
  ["results", "结果／分析", "Results / analysis"],
  ["discussion", "讨论", "Discussion"],
  ["limitations", "局限", "Limitations"],
  ["references", "参考文献", "References"],
  ["reproduction", "复现说明", "Reproduction notes"],
  ["custom", "自定义章节", "Custom section"],
] as const;
const sayText = (en: boolean, zh: string, english: string) => en ? english : zh;
const uniqueBy = <T,>(values: readonly T[], key: (value: T) => string) => [...new Map(values.map((value) => [key(value), value])).values()];
const stringify = (value: unknown) => value === undefined ? "未知" : JSON.stringify(value, null, 2);
const id = () => crypto.randomUUID();
const isAlive = (alive: { current: boolean }) => alive.current;
interface PendingAdoption { manuscriptId: string; draftId: string; reviewId: string }
import { TrackedManuscriptOptions } from "./TrackedManuscriptOptions.js";
import type { TrackedManuscriptSelectionDto } from "../../api/revision-delivery-dto.js";
type ManuscriptHandoffChoice = ManuscriptAdoptionDto & { draftId: string; title: string; version: number };
interface WordThreadSourceIndex { name: string; value: Record<string, LocalJson>; baseline: ManuscriptHandoffChoice }
interface WordThreadSource { candidateId: string; name: string; digest: string }
type FigureAssetReadState = { kind: "ready"; read: FigureReadResultDto } | { kind: "unavailable"; code: string };
interface ManuscriptFigureRef { artifactId: string; revisionId: string }
const figureRefKey = (ref: ManuscriptFigureRef) => `${ref.artifactId}\u001f${ref.revisionId}`;
function manuscriptFigureRefs(manuscript: ManuscriptDocumentDto | undefined): ManuscriptFigureRef[] {
  return uniqueBy(manuscript?.sections.flatMap((section) => section.blocks.flatMap((block) => block.kind === "figure" && block.figureRef ? [block.figureRef] : [])) ?? [], figureRefKey);
}
function assetsByPath(refs: ManuscriptFigureRef[], reads: Record<string, FigureAssetReadState>): Record<string, FigureAssetsDto | undefined> {
  return Object.fromEntries(refs.map((ref) => {
    const state = reads[figureRefKey(ref)];
    return [figureAssetPath(ref.artifactId, ref.revisionId), state?.kind === "ready" ? state.read.document.assets : undefined];
  }));
}

function blockRefs(blocks: readonly ManuscriptBlockDto[]) {
  const sourceRefs = uniqueBy(blocks.flatMap((block) => block.sourceRefs), (ref) => `${ref.artifactId}\u001f${ref.revisionId}\u001f${ref.fragmentId}`);
  const resultRefs = uniqueBy(blocks.flatMap((block) => block.resultRefs), (ref) => JSON.stringify(ref));
  return { sourceRefs, resultRefs };
}
function oneLineRef(ref: { artifactId: string; revisionId: string; fragmentId?: string }) {
  return `${ref.artifactId} · ${ref.revisionId}${ref.fragmentId ? ` · ${ref.fragmentId}` : ""}`;
}
function rawBibliographyField(fields: Record<string, unknown>, names: readonly string[]) {
  const key = names.find((name) => Object.prototype.hasOwnProperty.call(fields, name));
  if (!key) return undefined;
  const value = fields[key];
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text ? text.slice(0, 512) : undefined;
}
function bibliographyEntryLabel(entry: { citekey: string; title: string | null; doi: string | null; fields: Record<string, unknown> }) {
  const authors = rawBibliographyField(entry.fields, ["author", "AUTHOR", "AU", "A1", "creator"]);
  const date = rawBibliographyField(entry.fields, ["date", "issued", "year", "PY", "Y1"]);
  return [entry.citekey, entry.title ?? "题名缺失 / title missing", authors, date, entry.doi ?? rawBibliographyField(entry.fields, ["DOI", "doi", "DO"])].filter(Boolean).join(" · ");
}
function BibliographyProjectionFacts({ projection, en }: { projection: ManuscriptBibliographyProjectionDto; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const rows: [string, string][] = [
    [say("作者", "Authors"), projection.authors.length ? projection.authors.join("; ") : say("缺失", "missing")],
    [say("年份／日期", "Year / date"), projection.date ?? (projection.year === null ? say("缺失", "missing") : String(projection.year))],
    [say("题名", "Title"), projection.title ?? say("缺失", "missing")],
    [say("刊名／容器", "Journal / container"), projection.containerTitle ?? say("缺失", "missing")],
    [say("出版者", "Publisher"), projection.publisher ?? say("缺失", "missing")],
    [say("卷／期／页", "Volume / issue / pages"), [projection.volume, projection.issue ? `(${projection.issue})` : null, projection.page].filter(Boolean).join(":") || say("缺失", "missing")],
    ["DOI", projection.doi ?? say("缺失", "missing")],
    ["URL", projection.url ?? say("缺失", "missing")],
    ["citekey", projection.citekey],
  ];
  return <><dl className="manuscript-bibliography-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <p>{say("无法可靠投影的原字段", "Fields not reliably projected")}: {projection.unsupportedFields.length ? projection.unsupportedFields.join(", ") : say("无", "none")}</p>
    <details><summary>{say("查看原始书目字段", "Inspect raw bibliography fields")}</summary><pre>{JSON.stringify(projection.rawFields, null, 2)}</pre></details>
  </>;
}
function sourceKindLabel(kind: ManuscriptSourceKind, en: boolean) {
  const labels: Record<ManuscriptSourceKind, [string, string]> = {
    brief: ["研究简报", "Research Brief"],
    design: ["研究设计", "Research design"],
    literature: ["文献综述", "Literature review"],
    results: ["分析结果", "Results"],
    figure: ["图形版本", "Figure revision"],
    reproduction: ["复现说明", "Reproduction notes"],
    revision_evidence: ["修订凭据", "Revision evidence"],
    source: ["原始材料", "Source material"],
  };
  return en ? labels[kind][1] : labels[kind][0];
}
function sourceStateLabel(state: ManuscriptReadDto["sourceStates"][number]["state"], en: boolean) {
  const labels = {
    current: ["当前版本", "Current"],
    newer_available: ["有较新版本", "Newer version available"],
    changed: ["来源已变化", "Source changed"],
    unavailable: ["来源不可用", "Source unavailable"],
  } as const;
  return en ? labels[state][1] : labels[state][0];
}
const isUnsafeSourceUpdate = (changedFields: string[]) => changedFields.some((field) => field.trim().toLowerCase().startsWith("unavailable"));
function localMessage(error: unknown, en = false) {
  const code = error instanceof ResearchRoomApiError && error.reasons.some((reason) => ["material_unavailable", "material_blob_missing", "material_blob_changed"].includes(reason))
    ? "material_unavailable" : error instanceof ResearchRoomApiError ? error.code : error instanceof Error ? error.message : "operation_failed";
  const labels: Record<string, [string, string]> = {
    material_unavailable: ["确切来源已失效或不可访问；无法使用旧草稿恢复访问。", "The exact source is unavailable or invalid; an old draft cannot restore access."],
    source_changed: ["所选证据或书目关系已变化，请先复核来源并重新选择。", "The selected evidence or bibliography relationship changed. Review the source and select again."],
    stale_revision: ["稿件已有新草稿，请重新读取后再次选择。", "The manuscript has a newer draft. Reload it before selecting again."],
    review_preview_changed: ["预览后稿件或来源已变化，请重新预览。", "The manuscript or source changed after the preview. Preview again."],
    author_evidence_matrix_unavailable: ["所选矩阵版本不可访问。", "The selected matrix revision is unavailable."],
    author_evidence_row_unavailable: ["无法核实所用矩阵行；原绑定不会改写。", "The cited matrix row could not be verified. The existing link is unchanged."],
    revision_delivery_matrix_mismatch: ["所选回复实际引用的矩阵与所选矩阵不一致，请重新选择对应版本。", "The reply references a different matrix. Select the corresponding adopted matrix version."],
    revision_delivery_manuscript_mismatch: ["所选稿件版本链或修改位置与这份回复的结构化依据不对应。", "The selected manuscript history or changed locations do not match this reply's structured evidence."],
    revision_delivery_change_mismatch: ["已有结构化修改依据不适用于所选稿件，请核对确切版本。", "The structured change evidence does not apply to the selected manuscript version."],
    revision_delivery_report_mismatch: ["所选复现报告不在这份返修组合的实际引用范围内。", "The selected report is outside this revision delivery's cited scope."],
    word_thread_index_invalid: ["请选择对应的返修来源与版本索引。", "Choose the corresponding revision delivery index."],
    word_thread_baseline_unavailable: ["索引所记的稿件采纳版本不在当前稿件的可读历史中。", "The adopted manuscript version recorded in the index is unavailable in this manuscript's history."],
    word_thread_source_mismatch: ["所选 Word 的冻结稿件版本与返修索引不一致。", "The selected Word file's frozen manuscript version does not match the delivery index."],
    word_thread_transfer_not_ready: ["请先核对所有 Word 线程定位结果。", "Check all Word thread locations first."],
  };
  return labels[code]?.[en ? 1 : 0] ?? code;
}

function FigureUpdateFacts({ value, en, title }: { value: ManuscriptFigureUpdateDto | null | undefined; en: boolean; title: string }) {
  const say = (zh: string, english: string) => en ? english : zh;
  if (!value) return <section className="manuscript-figure-diff"><h5>{title}</h5><p>{say("此版本没有可读的确切图形摘要。", "No readable exact figure summary is available for this revision.")}</p></section>;
  const sources = value.sources ?? [{ role: "source" as const, sourceRef: value.sourceRef, source: value.source }];
  return <section className="manuscript-figure-diff"><h5>{title} · {value.title}</h5>
    <p>{say("确切图形版本", "Exact figure revision")}: {value.figureRef.artifactId}@{value.figureRef.revisionId}</p>
    <p>{say("指标与组别顺序", "Metric and group order")}: {value.metric} · {value.groups.map((group) => `${group.label} (${JSON.stringify(group.identity)})`).join("; ")}</p>
    {sources.map(({ role, sourceRef, source }) => <div key={role}>
      <p>{role === "old" ? say("旧版结果来源", "Previous results source") : role === "new" ? say("新版结果来源", "New results source") : say("结果来源", "Results source")}: {sourceRef.runId} · {sourceRef.jobAttemptId} · {sourceRef.output.candidateId} · {sourceRef.output.digest} · {source.projectionDigest}</p>
      <p>{say("方法／准备", "Method / preparation")}: {JSON.stringify(source.method)} · {say("准备定义", "Preparation definition")}: {JSON.stringify(source.preparation)} · {say("准备承诺", "Preparation commitment")}: {JSON.stringify(source.preparationCommitment)}</p>
    </div>)}
    <p>{say("数据／规格／SVG／PNG摘要", "Data / specification / SVG / PNG digests")}: {value.plotDataDigest} · {value.specDigest} · {value.svgDigest} ({value.svgBytes} B) · {value.pngDigest} ({value.pngWidth}×{value.pngHeight}, {value.pngBytes} B)</p>
    <div className="manuscript-preview-table-wrap" tabIndex={0} role="region" aria-label={say("图形数值摘要", "Figure values summary")}><table><thead><tr><th>{say("组别", "Group")}</th>{value.sources && <th>{say("图中来源侧", "Source side in figure")}</th>}<th>{say("原始值", "Raw value")}</th><th>{say("显示值", "Displayed value")}</th><th>n</th><th>{say("单位", "Unit")}</th><th>{say("定义原因", "Definition reason")}</th></tr></thead><tbody>{value.values.map((point, index) => <tr key={`${point.label}:${index}`}><th scope="row">{point.label}</th>{value.sources && <td>{point.role === "old" ? say("旧侧", "Previous") : say("新侧", "New")}</td>}<td>{point.rawValue === null ? (point.undefinedReason === "group_absent" ? say("未出现", "Not present") : say("未定义", "undefined")) : Object.is(point.rawValue, -0) ? "-0" : point.rawValue.toString()}</td><td>{point.valueDisplay ?? (point.undefinedReason === "group_absent" ? say("未出现", "Not present") : say("未定义", "undefined"))}</td><td>{point.effectiveN}</td><td>{point.unit ?? say("单位未知", "unit unknown")}</td><td>{point.undefinedReason ?? say("有定义", "defined")}</td></tr>)}</tbody></table></div>
    {(value.metric === "meanDifference" || value.metric === "coefficient") && value.values.map((point, index) => <p key={`${point.label}:${index}`}>{say("95% 置信区间", "95% confidence interval")}: [{point.lower === null || point.lower === undefined ? say("不可估计", "not estimable") : point.lower.toString()}, {point.upper === null || point.upper === undefined ? say("不可估计", "not estimable") : point.upper.toString()}] · {say("零为参考", "zero is the reference")}</p>)}
  </section>;
}

function ManuscriptAuthorStatementFacts({ statement, en, pendingEdit = false, numbering }: { statement: ManuscriptAuthorStatementDto; en: boolean; pendingEdit?: boolean; numbering?: ReadonlyMap<string, { kind: string; label: string }> }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const version = (ref: { artifactId: string; revisionId: string; version: number | null }) =>
    `${ref.version === null ? "Results" : `Results v${ref.version}`} · ${ref.artifactId}@${ref.revisionId}`;
  const status = pendingEdit ? "review_required" : statement.judgmentStatus ?? statement.status;
  const statusLabel = status === "current" ? say("当前", "Current") : status === "review_required" ? say("待复核", "Review required") : status === "needs_calibration" ? say("待校准", "Needs calibration") : say("缺失", "Missing");
  const review = pendingEdit || statement.historicalReview ? undefined : statement.review;
  const manuscriptReview = pendingEdit ? undefined : statement.manuscriptReview;
  const history = pendingEdit ? undefined : statement.historicalReview;
  const change = pendingEdit ? undefined : statement.wordingChange;
  const display = (text: string) => text.replace(manuscriptObjectReferencePattern(), (_token, kind: string, blockId: string) => {
    const object = numbering?.get(blockId);
    return object?.kind === kind ? object.label : en ? "[object unavailable]" : "〔图表无法对应〕";
  });
  return <section className="manuscript-author-statement" aria-label={say("作者说明来源", "Author statement provenance")} data-testid="manuscript-author-statement" data-block-id={statement.blockId}>
    <p><strong>{say("作者判断", "Author judgment")}</strong> · {statusLabel}</p>
    <p>{say("说明来源 Results", "Statement source Results")} · {version(statement.resultMaterialRef)}</p>
    {change && <section aria-label={say("本次修改的稿件措辞", "Manuscript wording changed in this revision")}>
      <h4>{say("本次修改的稿件措辞", "Manuscript wording changed in this revision")}</h4>
      <p>{say("原句", "Previous")} · {display(change.before)}</p>
      <p>{say("现句，待作者判断", "Current wording, for author judgment")} · {display(change.after)}</p>
    </section>}
    {history?.status === "matched" && <section aria-label={say("仍有原复核依据的段落", "Passage with historical review") }>
      <h4>{say("仍有原复核依据的段落", "Passage with historical review")}</h4>
      <blockquote>{history.text}</blockquote>
      <p>{say("原复核保存于", "Review saved in")} · {version(statement.resultMaterialRef)}</p>
      <p>{say("原复核针对", "Review targeted")} · {version(history.review.target)}</p>
      {history.review.decision.kind === "comparison" && <p>{say("所选组", "Selected group")} · {history.review.decision.group.kind === "missing" ? say("缺失分组", "Missing group") : en || history.review.decision.group.group.endsWith("组") ? history.review.decision.group.group : `${history.review.decision.group.group}组`}</p>}
      <p>{say("原复核理由", "Historical review reason")} · {history.review.reason}</p>
      <p>{say("此理由对应上面的原段。稿件现句仍由作者判断。", "This reason applies to the passage above. The author decides on the current manuscript wording.")}</p>
    </section>}
    {history?.status === "unmatched" && <p role="status">{history.reason === "output_mismatch"
      ? say("引用输出不一致，无法对应历史复核。", "The output references do not match, so the historical review cannot be linked.")
      : history.reason === "text_changed_or_ambiguous"
        ? say("原段有变化或不唯一，无法对应历史复核。", "The original passage changed or is not unique, so the historical review cannot be linked.")
        : say("无法读取来源，无法对应历史复核。", "The source cannot be read, so the historical review cannot be linked.")}</p>}
    {review && <>
      <p>{say("复核针对 Results", "Results reviewed")} · {version(review.target)}</p>
      {statement.source && <p>{say("复核所对应原句", "Reviewed wording")} · {statement.source.text}</p>}
      <p>{say("作者选择", "Author choice")} · {review.decision.kind === "old_only"
        ? statement.outputs.length > 1 ? say("保留原句的原适用范围", "Keep the original scope") : say("仅旧版", "Previous only")
        : review.decision.kind === "new" ? say("仅新版", "New only") : say("两版比较", "Compare both versions")}</p>
      {review.decision.kind === "comparison" && <p>{say("所选组", "Selected group")} · {review.decision.group.kind === "missing" ? say("缺失分组", "Missing group") : review.decision.group.group}</p>}
      <p>{say("选择理由", "Reason for choice")} · {review.reason}</p>
    </>}
    {manuscriptReview && <>
      <p>{say("作者对稿件措辞的判断", "Author judgment on manuscript wording")} · {manuscriptReview.target.revisionId}</p>
      <p>{say("复核所对应原句", "Reviewed wording")} · {manuscriptReview.text}</p>
      <p>{say("所选组", "Selected group")} · {manuscriptReview.group.kind === "missing" ? say("缺失分组", "Missing group") : manuscriptReview.group.group}</p>
      <p>{say("作者理由", "Author's reason")} · {manuscriptReview.reason}</p>
    </>}
    {statement.outputs.map(({ role, ref }, index) => <p key={`${ref.runId}:${ref.output.digest}:${index}`} data-testid="manuscript-author-statement-output">
      {role === "old" ? say("旧版输出", "Previous output") : role === "new" ? say("新版输出", "New output") : say("实际引用输出", "Referenced output")} · Run {ref.runId} · {ref.output.name} · {ref.output.candidateId} · SHA-256 {ref.output.digest}
    </p>)}
  </section>;
}

export function ManuscriptPanel({
  projectId,
  en,
  readOnly,
  onReview,
  onPendingAdoption,
  onProcessOpinions,
  onOpenOpinionRound,
  onLaunchWriting,
  onNavigate,
  revisionDeliveryEntry,
  onRevisionDeliveryNavigate,
  onRevisionDeliveryReturn,
  manuscriptRevisionEntry,
  onManuscriptRevisionReply,
  onResumeManuscriptReview,
}: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
  onReview: (review: KernelReviewDto) => void;
  onPendingAdoption: (pending: PendingAdoption) => void;
  onProcessOpinions: (manuscript: OpinionManuscriptBindingDto) => void;
  onOpenOpinionRound: (candidateId: string) => void;
  onLaunchWriting: (input: ManuscriptDraftInputDto) => void;
  onNavigate: (href: string) => void;
  revisionDeliveryEntry?: RevisionDeliveryEntryPointDto | undefined;
  onRevisionDeliveryNavigate?: (target: RevisionDeliveryNavigationDto, returnEntry: RevisionDeliveryEntryPointDto) => void;
  onRevisionDeliveryReturn?: ((entry: RevisionDeliveryEntryPointDto) => void) | undefined;
  manuscriptRevisionEntry?: ManuscriptRevisionEntry | undefined;
  onManuscriptRevisionReply?: (target: RevisionDeliveryNavigationDto, entry: ManuscriptRevisionEntry) => void;
  onResumeManuscriptReview?: (manuscriptId: string, draftId: string, reviewId: string, entry: ManuscriptRevisionEntry) => void;
}) {
  const [catalog, setCatalog] = useState<{ manuscripts: ManuscriptSummaryDto[]; sources: ManuscriptSourceChoiceDto[] }>({ manuscripts: [], sources: [] });
  const [catalogStatus, setCatalogStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [selectedSources, setSelectedSources] = useState<Partial<Record<ManuscriptSelectedSourceKind, ManuscriptSourceChoiceDto>>>({});
  const [selectedRevisionEvidence, setSelectedRevisionEvidence] = useState<ManuscriptSourceChoiceDto[]>([]);
  const [newTitle, setNewTitle] = useState("");
  const [newLanguage, setNewLanguage] = useState("und");
  const [selectedId, setSelectedId] = useState("");
  const [deliveryEntry, setDeliveryEntry] = useState(revisionDeliveryEntry);
  const [editEntry, setEditEntry] = useState(manuscriptRevisionEntry);
  const [collationEdit, setCollationEdit] = useState<ManuscriptCollationEdit>();
  const [view, setView] = useState<ManuscriptReadDto>();
  const [document, setDocument] = useState<ManuscriptDocumentDto>();
  const [figureLibrary, setFigureLibrary] = useState<FigureListDto>();
  const [figureToInsert, setFigureToInsert] = useState("");
  const [figureSectionToInsert, setFigureSectionToInsert] = useState("");
  const [figureAssetReads, setFigureAssetReads] = useState<Record<string, FigureAssetReadState>>({});
  const [handoffFigureAssetReads, setHandoffFigureAssetReads] = useState<Record<string, FigureAssetReadState>>({});
  const [handoffFigureRefs, setHandoffFigureRefs] = useState<ManuscriptFigureRef[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ zh: string; en: string }>();
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [locallyEditedBlockIds, setLocallyEditedBlockIds] = useState<string[]>([]);
  const [previewMode, setPreviewMode] = useState<"rendered" | "source">("rendered");
  const [adoptionReason, setAdoptionReason] = useState("");
  const [compareDraft, setCompareDraft] = useState<ManuscriptReadDto>();
  const [updateCheck, setUpdateCheck] = useState<ManuscriptUpdatePreviewDto>();
  const [availableUpdateBlockIds, setAvailableUpdateBlockIds] = useState<string[]>([]);
  const [updateBlockIds, setUpdateBlockIds] = useState<string[]>([]);
  const [updateSources, setUpdateSources] = useState<Partial<Record<ManuscriptUpdateSourceKind, ManuscriptSourceChoiceDto>>>({});
  const [figureCaptionChoices, setFigureCaptionChoices] = useState<Record<string, "keep" | "replace">>({});
  const [figureAltTexts, setFigureAltTexts] = useState<Record<string, string>>({});
  const [updateRevisionEvidence, setUpdateRevisionEvidence] = useState<ManuscriptSourceChoiceDto[]>([]);
  const [reproductionResolution, setReproductionResolution] = useState<"" | "keep" | "replace">("");
  const [resultResolution, setResultResolution] = useState<"" | "keep" | "replace">("");
  const [confirmReproductionRelation, setConfirmReproductionRelation] = useState(false);
  const [bibliographyChoices, setBibliographyChoices] = useState<ManuscriptBibliographyChoicesDto>();
  const [bibliographySelections, setBibliographySelections] = useState<Record<string, ManuscriptBibliographySelectionDto>>({});
  const [bibliographyPreview, setBibliographyPreview] = useState<ManuscriptBibliographyPreviewDto>();
  const [writeBlockIds, setWriteBlockIds] = useState<string[]>([]);
  const [writeContextBlockIds, setWriteContextBlockIds] = useState<string[]>([]);
  const [writeEditKind, setWriteEditKind] = useState<"expression" | "restructure" | "interpretation" | "analysis_suggestion">("expression");
  const [writeInstruction, setWriteInstruction] = useState("");
  const [writeSourceKeys, setWriteSourceKeys] = useState<string[]>([]);
  const [writeResultKeys, setWriteResultKeys] = useState<string[]>([]);
  const [writeScopeConfirmed, setWriteScopeConfirmed] = useState(false);
  const [trackedExport, setTrackedExport] = useState<TrackedManuscriptSelectionDto>();
  const [handoffRevision, setHandoffRevision] = useState("");
  const [history, setHistory] = useState<ManuscriptHandoffChoice[]>([]);
  const [handoffChoices, setHandoffChoices] = useState<ManuscriptHandoffPreviewDto["choices"]>([]);
  const [selectedHandoffChoices, setSelectedHandoffChoices] = useState<string[]>([]);
  const [handoffPreview, setHandoffPreview] = useState<ManuscriptHandoffPreviewDto>();
  const [revisionRounds, setRevisionRounds] = useState<OpinionRoundListRowDto[]>([]);
  const [revisionRound, setRevisionRound] = useState("");
  const [deliveryChoices, setDeliveryChoices] = useState<RevisionDeliveryChoicesDto>();
  const [deliveryReply, setDeliveryReply] = useState("");
  const [deliveryMatrix, setDeliveryMatrix] = useState("");
  const [includeWordReplies, setIncludeWordReplies] = useState(false);
  const [wordReplyMode, setWordReplyMode] = useState<"collaborator_return" | "selected_manuscript">("collaborator_return");
  const [wordThreadIndex, setWordThreadIndex] = useState<WordThreadSourceIndex>();
  const [wordThreadSource, setWordThreadSource] = useState<WordThreadSource>();
  const [includeGroupObservations, setIncludeGroupObservations] = useState(false);
  const [deliveryOverallObservations, setDeliveryOverallObservations] = useState<RevisionOverallObservationSelectionDto>();
  const [deliveryGroupObservations, setDeliveryGroupObservations] = useState<RevisionGroupObservationSelectionDto>();
  const [deliveryFigureObservations, setDeliveryFigureObservations] = useState<RevisionFigureObservationSelectionDto>();
  const [wordReplyAuthor, setWordReplyAuthor] = useState("");
  const [deliveryReportIds, setDeliveryReportIds] = useState<string[]>([]);
  const [deliveryReports, setDeliveryReports] = useState<{reportId: string; contractId: string; targetIds: string[]; purposes: string[]}[]>([]);
  const [exportProjection, setExportProjection] = useState<ManuscriptExportProjectionDto>();
  const [exportPreparation, setExportPreparation] = useState<ManuscriptExportPreparationDto>();
  const [selectedExportFormats, setSelectedExportFormats] = useState<ManuscriptExportFormatDto[]>(["docx", "pdf"]);
  const [exportState, setExportState] = useState<ManuscriptExportStatus>("");
  const [exportRequestId, setExportRequestId] = useState<string>();
  const exportLease = useRef<{ projectId: string; sessionGeneration: number; requestId: string; exportId?: string } | undefined>(undefined);
  const alive = useRef(true);
  const dirtyRef = useRef(false);
  const saveOperation = useRef<{ key: string; requestId: string } | null>(null);
  const createOperation = useRef<{ key: string; requestId: string } | null>(null);
  const adoptionOperation = useRef<{ key: string; requestId: string } | null>(null);
  const updateOperation = useRef<{ key: string; requestId: string } | null>(null);
  const bibliographyOperation = useRef<{ key: string; requestId: string } | null>(null);
  dirtyRef.current = dirty;
  const say = (zh: string, english: string) => sayText(en, zh, english);
  const activeSummary = catalog.manuscripts.find((item) => item.manuscriptId === selectedId);
  const selectedHandoffRevision = history.find(item => item.draftId === handoffRevision);
  const selectedDeliveryReply = deliveryChoices?.replies.find(reply => reply.revisionId === deliveryReply);
  const currentMarkdown = useMemo(() => document ? dirty ? markdownFor(document, view?.citationReferenceIds, view?.manuscript ?? document) : view?.markdown ?? markdownFor(document) : "", [document, dirty, view]);
  const allBlocks = useMemo(() => document?.sections.flatMap((section) => section.blocks.map((block) => ({ ...block, sectionId: section.id, sectionTitle: section.title }))) ?? [], [document]);
  const objectNumbering = useMemo<ReturnType<typeof manuscriptObjectNumbering>>(
    () => document ? manuscriptObjectNumbering(document) : new Map(), [document],
  );
  const objectTitles = useMemo(() => new Map(allBlocks.map(block => [block.id, block.kind === "table" ? block.tableTitle ?? "" : block.kind === "figure" ? block.figureCaption ?? "" : ""])), [allBlocks]);
  const selectedComparisonRows = updateCheck?.sourceChanges.filter(change => change.kind === "figure")
    .flatMap(change => change.blocks.filter(row => updateBlockIds.includes(row.blockId) && Boolean(row.newFigure?.sources))) ?? [];
  const referenceForCitation = useMemo(() => document ? manuscriptReferenceResolver(document, view?.citationReferenceIds, view?.manuscript ?? document) : undefined, [document, view]);
  const bibliographySelectionBytes = new TextEncoder().encode(JSON.stringify(Object.values(bibliographySelections))).byteLength;
  const bibliographySelectionTooLarge = bibliographySelectionBytes > 48_000;
  const figureRefs = useMemo(() => manuscriptFigureRefs(document), [document]);
  const figureRefsKey = JSON.stringify(figureRefs);
  const currentFigureAssets = useMemo(() => assetsByPath(figureRefs, figureAssetReads), [figureRefsKey, figureAssetReads]);
  const handoffFigureAssets = useMemo(() => assetsByPath(handoffFigureRefs, handoffFigureAssetReads), [handoffFigureRefs, handoffFigureAssetReads]);
  const directRefs = useMemo(() => blockRefs(allBlocks.filter((block) => writeBlockIds.includes(block.id) || writeContextBlockIds.includes(block.id))), [allBlocks, writeBlockIds, writeContextBlockIds]);

  const perform = async (work: () => Promise<void>, safeExportError = false) => {
    if (busy) return;
    setBusy(true); setError(undefined); setNotice("");
    try { await work(); }
    catch (failure) { if (alive.current) setError(safeExportError ? { zh: manuscriptExportErrorMessage(failure, false), en: manuscriptExportErrorMessage(failure, true) } : { zh: `操作未完成。已保存的稿件和你的编辑仍保留。 (${localMessage(failure, false)})`, en: `The action did not complete. The saved manuscript and your edits are retained. (${localMessage(failure, true)})` }); }
    finally { if (alive.current) setBusy(false); }
  };
  const releaseExport = () => {
    const lease = exportLease.current;
    exportLease.current = undefined;
    setExportPreparation(undefined); setExportRequestId(undefined);
    if (!lease) return;
    void releaseManuscriptExport({ projectId: lease.projectId, sessionGeneration: lease.sessionGeneration, ...(lease.exportId ? { exportId: lease.exportId } : { requestId: lease.requestId }) }).catch(() => undefined);
  };
  const cancelExportGeneration = () => {
    const requestId = exportRequestId, lease = exportLease.current;
    if (!requestId || lease?.requestId !== requestId) return;
    exportLease.current = undefined;
    setExportRequestId(undefined); setExportPreparation(undefined);
    void releaseManuscriptExport({ projectId: lease.projectId, sessionGeneration: lease.sessionGeneration, requestId }).catch(() => undefined);
    setExportState(say("正在取消本次导出；稿件和现有文件保持不变。", "Cancelling this export. The manuscript and existing files are unchanged."));
  };
  const closeExportPreview = () => {
    if (exportRequestId) cancelExportGeneration(); else releaseExport();
    setExportProjection(undefined); setHandoffPreview(undefined); setExportState("");
  };
  const exportRequestIsActive = (requestId: string) => {
    return exportLease.current?.requestId === requestId;
  };
  useEffect(() => () => {
    const lease = exportLease.current;
    exportLease.current = undefined;
    if (lease) void releaseManuscriptExport({ projectId: lease.projectId, sessionGeneration: lease.sessionGeneration, ...(lease.exportId ? { exportId: lease.exportId } : { requestId: lease.requestId }) }).catch(() => undefined);
  }, [projectId]);
  const receive = (projection: ManuscriptReadDto, keepDirty = false) => {
    releaseExport(); setExportProjection(undefined); setHandoffPreview(undefined); setExportState("");
    setView(projection);
    setDocument(structuredClone(projection.manuscript));
    setBibliographyChoices(undefined); setBibliographySelections({}); setBibliographyPreview(undefined);
    setSelectedId(projection.manuscript.manuscriptId);
    setWriteBlockIds([]); setWriteContextBlockIds([]); setWriteSourceKeys([]); setWriteResultKeys([]); setWriteScopeConfirmed(false); setSelectedRevisionEvidence([]); setUpdateRevisionEvidence([]);
    if (projection.pendingReview && typeof projection.pendingReview === "object" && "reviewId" in projection.pendingReview && "draftId" in projection.pendingReview) {
      const pending = projection.pendingReview;
      onPendingAdoption({ manuscriptId: projection.manuscript.manuscriptId, draftId: pending.draftId, reviewId: pending.reviewId });
    }
    setLocallyEditedBlockIds([]);
    if (!keepDirty) { setDirty(false); dirtyRef.current = false; }
  };
  const read = async (manuscriptId: string, draftId?: string) => researchRoomApi.kernel(projectId, "manuscript_read", { input: { manuscriptId, ...(draftId ? { draftId } : {}) } }, decodeManuscriptRead);
  const readExactFigure = (ref: ManuscriptFigureRef) => researchRoomApi.kernel(projectId, "figures_read", { input: ref }, decodeFigureReadResult);
  const fetchFigureAssets = useCallback(async (refs: ManuscriptFigureRef[]): Promise<Record<string, FigureAssetReadState>> => {
    const loaded: Record<string, FigureAssetReadState> = {};
    await Promise.all(refs.map(async (ref) => {
      let state: FigureAssetReadState;
      try {
        const result = await researchRoomApi.kernel(projectId, "figures_read", { input: ref }, decodeFigureReadResult);
        if (result.adoption?.artifactId !== ref.artifactId || result.adoption.revisionId !== ref.revisionId) throw Error("exact_figure_adoption_mismatch");
        state = { kind: "ready", read: result };
      } catch (failure) {
        state = { kind: "unavailable", code: localMessage(failure) };
      }
      loaded[figureRefKey(ref)] = state;
    }));
    return loaded;
  }, [projectId]);
  useEffect(() => {
    let cancelled = false;
    const refs = JSON.parse(figureRefsKey) as ManuscriptFigureRef[];
    setFigureAssetReads({});
    if (!refs.length) return () => { cancelled = true; };
    void fetchFigureAssets(refs).then((loaded) => { if (!cancelled) setFigureAssetReads(loaded); });
    return () => { cancelled = true; };
  }, [projectId, figureRefsKey, fetchFigureAssets]);
  const loadCatalog = async (openId?: string) => {
    let result: Awaited<ReturnType<typeof decodeManuscripts>>;
    try { result = await researchRoomApi.kernel(projectId, "manuscripts", {}, decodeManuscripts); }
    catch (failure) { if (alive.current) setCatalogStatus("unavailable"); throw failure; }
    if (!alive.current) return;
    setCatalog(result); setCatalogStatus("ready");
    const target = openId ?? selectedId;
    if (target && result.manuscripts.some((item) => item.manuscriptId === target)) {
      const projection = await read(target);
      if (isAlive(alive)) receive(projection);
    } else if (!selectedId && result.manuscripts[0]) {
      const projection = await read(result.manuscripts[0].manuscriptId);
      if (isAlive(alive)) receive(projection);
    }
  };
  const refreshCatalogAfterDraft = async (projection: ManuscriptReadDto) => {
    const { manuscript } = projection;
    setCatalog((current) => withManuscriptDraftHead(current, projection));
    try {
      const refreshed = await researchRoomApi.kernel(projectId, "manuscripts", {}, decodeManuscripts);
      if (!alive.current) return true;
      const exactDraftKnown = refreshed.manuscripts.find((summary) => summary.manuscriptId === manuscript.manuscriptId)?.draftIds.includes(manuscript.draftId) ?? false;
      if (!exactDraftKnown) return false;
      setCatalog(refreshed);
      return true;
    } catch {
      return false;
    }
  };
  useEffect(() => {
    alive.current = true;
    setCatalogStatus("loading");
    void loadCatalog(manuscriptRevisionEntry?.manuscriptId ?? revisionDeliveryEntry?.manuscriptId).catch((failure: unknown) => { if (alive.current) setError({ zh: `无法读取稿件目录。 (${localMessage(failure, false)})`, en: `Could not read the manuscript list. (${localMessage(failure, true)})` }); });
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirtyRef.current) event.preventDefault(); };
    const beforeNavigate = (event: Event) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      const detail = (event as CustomEvent<{ save?: () => Promise<void>; discard?: () => void } | undefined>).detail;
      if (detail) {
        detail.save = async () => { await save(); if (dirtyRef.current) throw Error("unsaved_manuscript"); };
        detail.discard = () => { setDirty(false); dirtyRef.current = false; };
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("sestina-before-navigate", beforeNavigate);
    return () => { alive.current = false; window.removeEventListener("beforeunload", beforeUnload); window.removeEventListener("sestina-before-navigate", beforeNavigate); };
  }, [projectId]);
  useEffect(() => { if (revisionDeliveryEntry) { setEditEntry(undefined); setCollationEdit(undefined); setDeliveryEntry(revisionDeliveryEntry); } }, [revisionDeliveryEntry]);
  useEffect(() => { if (manuscriptRevisionEntry) { setDeliveryEntry(undefined); setCollationEdit(undefined); setEditEntry(manuscriptRevisionEntry); } }, [manuscriptRevisionEntry]);

  const mark = () => {
    releaseExport(); setExportProjection(undefined); setDirty(true); dirtyRef.current = true; setHandoffPreview(undefined); setExportState(""); setWriteScopeConfirmed(false);
    setBibliographyPreview(undefined); setBibliographySelections({});
    setUpdateCheck(undefined); setAvailableUpdateBlockIds([]); setUpdateBlockIds([]); setUpdateSources({}); setUpdateRevisionEvidence([]);
  };
  const selectManuscript = (manuscriptId: string) => perform(async () => {
    if (dirtyRef.current) throw Error("save_or_discard_edits_first");
    const projection = await read(manuscriptId);
    if (alive.current) {
      if (manuscriptId !== selectedId) {
        setHistory([]); setTrackedExport(undefined); setHandoffRevision(""); setRevisionRound(""); setDeliveryChoices(undefined);
        setWordThreadIndex(undefined); setWordThreadSource(undefined); setIncludeWordReplies(false);
        setDeliveryFigureObservations(undefined);
      }
      receive(projection); setUpdateCheck(undefined); setCompareDraft(undefined);
    }
  });
  const create = () => perform(async () => {
    if (!newTitle.trim()) throw Error("manuscript_title_required");
    const body = { title: newTitle.trim(), language: newLanguage.trim() || "und", selected: selectionFromChoices(selectedSources, selectedRevisionEvidence) };
    const key = JSON.stringify(body);
    if (createOperation.current?.key !== key) createOperation.current = { key, requestId: id() };
    const created = await researchRoomApi.kernel(projectId, "manuscript_create", { input: { ...body, requestId: createOperation.current.requestId } }, decodeManuscriptRead);
    createOperation.current = null;
    receive(created); setNewTitle(""); setSelectedSources({}); setSelectedRevisionEvidence([]); await loadCatalog(created.manuscript.manuscriptId);
  });
  const startAnother = () => perform(async () => {
    if (dirtyRef.current) await save();
    releaseExport(); setExportProjection(undefined);
    setDocument(undefined); setView(undefined); setSelectedId(""); setDirty(false); dirtyRef.current = false;
    setCompareDraft(undefined); setUpdateCheck(undefined); setUpdateBlockIds([]); setHandoffPreview(undefined); setHistory([]); setHandoffChoices([]); setSelectedHandoffChoices([]); setExportState("");
    setDeliveryFigureObservations(undefined);
    setNewTitle(""); setSelectedSources({}); setSelectedRevisionEvidence([]);
  });
  const save = async (): Promise<ManuscriptReadDto> => {
    if (!document) throw Error("manuscript_missing");
    const body = { manuscriptId: document.manuscriptId, draftId: document.draftId, document };
    const key = JSON.stringify(body);
    if (saveOperation.current?.key !== key) saveOperation.current = { key, requestId: id() };
    const saved = await researchRoomApi.kernel(projectId, "manuscript_save", { input: { ...body, requestId: saveOperation.current.requestId } }, decodeManuscriptRead);
    saveOperation.current = null;
    receive(saved);
    await loadCatalog(document.manuscriptId);
    return saved;
  };
  const saveNow = () => perform(async () => { await save(); });
  const loadBibliographyChoices = () => perform(async () => {
    if (!document || dirtyRef.current) throw Error("save_or_discard_edits_first");
    const choices = await researchRoomApi.kernel(projectId, "manuscript_bibliography_choices", { input: { manuscriptId: document.manuscriptId, draftId: document.draftId } }, decodeManuscriptBibliographyChoices);
    setBibliographyChoices(choices); setBibliographySelections({}); setBibliographyPreview(undefined);
  });
  const previewBibliography = () => perform(async () => {
    if (!document || dirtyRef.current || !bibliographyChoices) throw Error("bibliography_choices_required");
    const selections = Object.values(bibliographySelections);
    if (bibliographySelectionTooLarge) throw Error("request_too_large");
    if (!selections.length || selections.some((selection) => !selection.reason.trim())) throw Error("bibliography_confirmation_reason_required");
    const preview = await researchRoomApi.kernel(projectId, "manuscript_bibliography_preview", { input: { manuscriptId: document.manuscriptId, draftId: document.draftId, selections } }, decodeManuscriptBibliographyPreview);
    if (preview.manuscript.manuscriptId !== document.manuscriptId || preview.manuscript.draftId !== document.draftId) throw Error("bibliography_preview_mismatch");
    setBibliographyPreview(preview);
  });
  const saveBibliography = () => perform(async () => {
    if (!document || dirtyRef.current || !bibliographyPreview) throw Error("bibliography_preview_required");
    if (bibliographyPreview.manuscript.manuscriptId !== document.manuscriptId || bibliographyPreview.manuscript.draftId !== document.draftId) throw Error("bibliography_preview_mismatch");
    const selections = Object.values(bibliographySelections);
    if (bibliographySelectionTooLarge) throw Error("request_too_large");
    if (!selections.length || selections.some((selection) => !selection.reason.trim())) throw Error("bibliography_confirmation_reason_required");
    const body = { manuscriptId: document.manuscriptId, draftId: document.draftId, previewHash: bibliographyPreview.previewHash, selections };
    const key = JSON.stringify(body);
    if (bibliographyOperation.current?.key !== key) bibliographyOperation.current = { key, requestId: id() };
    const previous = view;
    const saved = await researchRoomApi.kernel(projectId, "manuscript_bibliography_save", { input: { ...body, requestId: bibliographyOperation.current.requestId } }, decodeManuscriptRead);
    bibliographyOperation.current = null;
    receive(saved); setCompareDraft(previous); setBibliographyChoices(undefined); setBibliographyPreview(undefined); setBibliographySelections({});
    const catalogSynced = await refreshCatalogAfterDraft(saved);
    setNotice(catalogSynced ? say("书目对应已保存为稿件草稿。检查变更后，可在下方准备 Review；正式版本尚未改变。", "Bibliography links were saved as a manuscript draft. Inspect the changes and prepare a Review below; the adopted revision has not changed.") : say("书目对应草稿已保存；版本目录刷新失败。重新读取目录后可确认草稿。", "The bibliography draft was saved, but the version list could not be refreshed. Reload the catalog to confirm it."));
  });
  const cancelBibliography = () => { setBibliographySelections({}); setBibliographyPreview(undefined); };
  const continueFromVersion = () => perform(async () => {
    await save();
    setCompareDraft(undefined);
    setNotice(say("已从所选版本创建独立草稿。正式版本将在 Review 采纳后更新。", "Created a separate draft from the selected version. The formal revision changes only after Review adoption."));
  });
  const loadDraft = (draftId: string) => perform(async () => {
    if (!activeSummary) throw Error("manuscript_missing");
    if (dirtyRef.current) throw Error("save_or_discard_edits_first");
    releaseExport(); setExportProjection(undefined);
    const current = draftId !== activeSummary.draftId ? await read(activeSummary.manuscriptId, activeSummary.draftId) : undefined;
    const projection = await read(activeSummary.manuscriptId, draftId);
    receive(projection); setHandoffPreview(undefined); setUpdateCheck(undefined);
    setCompareDraft(current);
    if (draftId !== activeSummary.draftId) setNotice(say("正在查看历史草稿；编辑和正式采纳仅对当前草稿开放。", "Viewing a historical draft. Editing and formal adoption are available for the current draft."));
    else setNotice("");
  });
  const addSection = (kind: string) => {
    if (!document) return;
    const definition = sectionKinds.find((item) => item[0] === kind);
    const label = definition?.[0] ?? "custom";
    const title = kind === "custom" ? say("新章节", "New section") : definition?.[en ? 2 : 1] ?? kind;
    mark();
    setDocument((current) => current ? { ...current, sections: [...current.sections, { id: id(), kind: label, title, blocks: [{ id: id(), kind: "prose", text: "", basis: "author_claim", sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" }] }] } : current);
  };
  const updateSection = (sectionId: string, patch: Partial<ManuscriptSectionDto>) => {
    mark(); setDocument((current) => current ? { ...current, sections: current.sections.map((section) => section.id === sectionId ? { ...section, ...patch } : section) } : current);
  };
  const moveSection = (sectionId: string, delta: -1 | 1) => {
    if (!document) return;
    const from = document.sections.findIndex((section) => section.id === sectionId), to = from + delta;
    if (from < 0 || to < 0 || to >= document.sections.length) return;
    mark();
    setDocument((current) => {
      if (!current) return current;
      const sections = [...current.sections];
      const fromSection = sections[from];
      const toSection = sections[to];
      if (!fromSection || !toSection) return current;
      sections[from] = toSection;
      sections[to] = fromSection;
      return { ...current, sections };
    });
  };
  const removeSection = (sectionId: string) => {
    if (!document) return;
    mark(); setDocument((current) => current ? { ...current, sections: current.sections.filter((section) => section.id !== sectionId) } : current);
  };
  const addBlock = (sectionId: string) => {
    if (!document) return;
    mark(); setDocument((current) => current ? { ...current, sections: current.sections.map((section) => section.id === sectionId ? { ...section, blocks: [...section.blocks, { id: id(), kind: "prose", text: "", basis: "author_claim", sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current" }] } : section) } : current);
  };
  const moveBlock = (sectionId: string, blockId: string, delta: -1 | 1) => {
    if (!document) return;
    const section = document.sections.find((item) => item.id === sectionId);
    const from = section?.blocks.findIndex((item) => item.id === blockId) ?? -1, to = from + delta;
    if (!section || from < 0 || to < 0 || to >= section.blocks.length) return;
    mark();
    setDocument((current) => current ? { ...current, sections: current.sections.map((item) => {
      if (item.id !== sectionId) return item;
      const blocks = [...item.blocks], moved = blocks[from], neighbor = blocks[to];
      if (!moved || !neighbor) return item;
      blocks[from] = neighbor; blocks[to] = moved;
      return { ...item, blocks };
    }) } : current);
  };
  const removeBlock = (sectionId: string, blockId: string) => {
    mark(); setDocument((current) => current ? { ...current, sections: current.sections.map((item) => item.id === sectionId ? { ...item, blocks: item.blocks.filter((block) => block.id !== blockId) } : item) } : current);
  };
  const editFigureBlock = (sectionId: string, blockId: string, patch: Pick<ManuscriptBlockDto, "figureCaption" | "figureAltText" | "figureAuthorExplanation">) => {
    if (!document) return;
    mark(); setDocument((current) => current ? { ...current, sections: current.sections.map((section) => section.id === sectionId ? { ...section, blocks: section.blocks.map((block) => block.id === blockId ? { ...block, ...patch } : block) } : section) } : current);
  };
  const editTableTitle = (sectionId: string, blockId: string, title: string) => {
    if (!document) return;
    mark(); setDocument(current => current ? { ...current, sections: current.sections.map(section => section.id === sectionId ? { ...section, blocks: section.blocks.map(block => block.id === blockId ? { ...block, tableTitle: title } : block) } : section) } : current);
  };
  const loadFigureLibrary = () => perform(async () => {
    const result = await researchRoomApi.kernel(projectId, "figures_list", { input: {} }, decodeFigureList);
    setFigureLibrary(result);
    const firstAvailable = result.adopted.find((figure) => figure.available);
    setFigureToInsert((current) => result.adopted.some((figure) => `${figure.artifactId}\u001f${figure.revisionId}` === current && figure.available) ? current : firstAvailable ? `${firstAvailable.artifactId}\u001f${firstAvailable.revisionId}` : "");
    setFigureSectionToInsert((current) => document?.sections.some((section) => section.id === current) ? current : document?.sections.find((section) => section.kind === "results")?.id ?? document?.sections[0]?.id ?? "");
  });
  const insertFigure = () => perform(async () => {
    if (!document || !figureLibrary || !figureSectionToInsert) throw Error("manuscript_section_required");
    const [artifactId, revisionId] = figureToInsert.split("\u001f");
    if (!artifactId || !revisionId) throw Error("available_adopted_figure_required");
    const version = figureLibrary.adopted.find((item) => item.artifactId === artifactId && item.revisionId === revisionId);
    if (!version?.available) throw Error("available_adopted_figure_required");
    const exact = await readExactFigure({ artifactId, revisionId });
    if (exact.adoption?.artifactId !== artifactId || exact.adoption.revisionId !== revisionId) throw Error("exact_figure_adoption_mismatch");
    const block: ManuscriptBlockDto = {
      id: id(), kind: "figure", text: "", basis: "executed_fact", sourceRefs: [], citations: [], resultRefs: [], resultSources: [], bindings: [], bindingStatus: "unverified", updateStatus: "current",
      figureRef: { artifactId, revisionId }, figureCaption: exact.document.spec.caption, figureAltText: exact.document.spec.altText, figureAuthorExplanation: exact.document.spec.authorExplanation,
    };
    mark();
    setDocument((current) => current ? { ...current, sections: current.sections.map((section) => section.id === figureSectionToInsert ? { ...section, blocks: [...section.blocks, block] } : section) } : current);
    setFigureAssetReads((current) => ({ ...current, [figureRefKey({ artifactId, revisionId })]: { kind: "ready", read: exact } }));
  });
  const editBlock = (sectionId: string, blockId: string, text: string) => {
    if (!document) return;
    mark();
    setLocallyEditedBlockIds((old) => old.includes(blockId) ? old : [...old, blockId]);
    setDocument((current) => current ? { ...current, sections: current.sections.map((section) => section.id !== sectionId ? section : { ...section, blocks: section.blocks.map((block) => block.id !== blockId ? block : { ...block, text }) }) } : current);
  };
  const editTerminology = (index: number, patch: Partial<ManuscriptDocumentDto["terminology"][number]>) => {
    mark();
    setDocument((current) => current ? { ...current, terminology: current.terminology.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) } : current);
  };

  const prepareAdoption = () => perform(async () => {
    if (!document || !view) throw Error("manuscript_missing");
    if (activeSummary?.draftId !== document.draftId) throw Error("historical_draft_read_only");
    if (dirtyRef.current) await save();
    const current = await read(document.manuscriptId);
    const body = { manuscriptId: current.manuscript.manuscriptId, draftId: current.manuscript.draftId, previewHash: current.previewHash, reason: adoptionReason.trim() || say("正式采纳当前研究稿件草稿。", "Formally adopt the current research manuscript draft."), target: current.adoption ? { artifactId: current.adoption.artifactId, revisionId: current.adoption.revisionId } : null };
    const key = JSON.stringify(body);
    if (adoptionOperation.current?.key !== key) adoptionOperation.current = { key, requestId: id() };
    const prepared = await researchRoomApi.kernel(projectId, "manuscript_prepare_adoption", { input: { ...body, requestId: adoptionOperation.current.requestId } }, decodeManuscriptPrepareAdoption);
    adoptionOperation.current = null;
    receive(prepared);
    onPendingAdoption({ manuscriptId: prepared.manuscript.manuscriptId, draftId: prepared.manuscript.draftId, reviewId: prepared.review.id });
    onReview(prepared.review);
  });

  const checkUpdates = (reproductionReportId?: string) => perform(async () => {
    if (!document) throw Error("manuscript_missing");
    const current = dirtyRef.current ? await save() : await read(document.manuscriptId, document.draftId);
    const [projection, refreshedCatalog] = await Promise.all([
      researchRoomApi.kernel(projectId, "manuscript_check_updates", { input: { manuscriptId: current.manuscript.manuscriptId, draftId: current.manuscript.draftId, ...(reproductionReportId ? { reproductionReportId } : {}) } }, decodeManuscriptUpdatePreview),
      researchRoomApi.kernel(projectId, "manuscripts", {}, decodeManuscripts),
    ]);
    setView(current); setCatalog(refreshedCatalog); setUpdateCheck(projection);
    const unsafeBlocks = new Set(projection.sourceChanges.flatMap((change) => change.blocks.filter((row) => isUnsafeSourceUpdate(row.changedFields)).map((row) => row.blockId)));
    setAvailableUpdateBlockIds(projection.affectedBlockIds.filter((blockId) => !unsafeBlocks.has(blockId)));
    setUpdateBlockIds([]); if (!reproductionReportId) setUpdateSources({}); setUpdateRevisionEvidence([]); setCompareDraft(undefined); setHandoffPreview(undefined);
    setReproductionResolution(""); setResultResolution(""); setConfirmReproductionRelation(false); setFigureCaptionChoices({}); setFigureAltTexts({});
  });
  const updateSourcesNow = () => perform(async () => {
    if (!document || !view) throw Error("manuscript_missing");
    if (!updateCheck) throw Error("update_preview_required");
    if (!updateBlockIds.length && !updateRevisionEvidence.length) throw Error("update_blocks_or_revision_evidence_required");
    if (!Object.values(updateSources).some(Boolean) && !updateRevisionEvidence.length) throw Error("new_source_version_required");
    if (updateSources.figure && !updateBlockIds.some((blockId) => allBlocks.some((block) => block.id === blockId && block.kind === "figure"))) throw Error("figure_block_selection_required");
    const previewHash = updateCheck.previewHash;
    const previous = view;
    const sourceChoices = sourceSelectionChoices(updateSources, updateRevisionEvidence).map(choice => choice.kind === "reproduction" ? { ...choice, ...(reproductionResolution ? { conflictResolution: reproductionResolution } : {}), ...(confirmReproductionRelation ? { confirmUncertainRelation: true } : {}) } : choice.kind === "results" && resultResolution ? { ...choice, conflictResolution: resultResolution } : choice);
    const captions = selectedComparisonRows.map(row => ({ blockId: row.blockId, resolution: figureCaptionChoices[row.blockId], altText: figureAltTexts[row.blockId] ?? row.oldBlock.figureAltText ?? "" }));
    if (captions.some(choice => !choice.resolution)) throw Error("figure_caption_choice_required");
    if (captions.some(choice => !choice.altText.trim())) throw Error("figure_alt_text_required");
    const body = { manuscriptId: document.manuscriptId, draftId: document.draftId, previewHash, blockIds: updateBlockIds, sourceChoices,
      ...(captions.length ? { figureCaptionChoices: captions } : {}) };
    const key = JSON.stringify(body);
    if (updateOperation.current?.key !== key) updateOperation.current = { key, requestId: id() };
    const updated = await researchRoomApi.kernel(projectId, "manuscript_update", { input: { ...body, requestId: updateOperation.current.requestId } }, decodeManuscriptRead);
    updateOperation.current = null;
    setCompareDraft(previous);
    receive(updated); setUpdateCheck(undefined); setAvailableUpdateBlockIds([]); setUpdateBlockIds([]); setUpdateSources({}); setUpdateRevisionEvidence([]); setFigureCaptionChoices({}); setFigureAltTexts({});
    const catalogSynced = await refreshCatalogAfterDraft(updated);
    setNotice(catalogSynced ? say("所选直接依赖已更新为当前草稿。请检查保留块与作者文字后另行采纳。", "The selected direct dependencies are now the current draft. Review retained blocks and author text before formal adoption.") : say("新草稿已保存并保留在本稿中，但版本目录刷新失败；重新读取目录后会确认当前版本。", "The new draft was saved and remains open, but the version list could not be refreshed. Reload the list to confirm the current version."));
  });

  const launchWriting = () => perform(async () => {
    if (!document) throw Error("manuscript_missing");
    if (activeSummary?.draftId !== document.draftId) throw Error("historical_draft_read_only");
    const current = dirtyRef.current ? await save() : view;
    if (!current) throw Error("manuscript_missing");
    if (!writeBlockIds.length) throw Error("manuscript_blocks_required");
    if (!writeInstruction.trim()) throw Error("manuscript_instruction_required");
    if (!writeScopeConfirmed) throw Error("manuscript_scope_not_confirmed");
    const currentBlocks = current.manuscript.sections.flatMap((section) => section.blocks);
    const selectedBlocks = currentBlocks.filter((block) => writeBlockIds.includes(block.id) || writeContextBlockIds.includes(block.id));
    const writesAbstract = current.manuscript.sections.some((section) => section.kind === "abstract" && section.blocks.some((block) => writeBlockIds.includes(block.id)));
    const hasCurrentBody = current.manuscript.sections.some((section) => !["abstract", "title", "references"].includes(section.kind) && section.blocks.some((block) => (writeBlockIds.includes(block.id) || writeContextBlockIds.includes(block.id)) && !["missing", "adopted_plan"].includes(block.basis) && block.text.trim().length > 0));
    if (writesAbstract && !hasCurrentBody) throw Error(say("生成摘要前，请明确选择本稿已有正文作为只读上下文；待补章节和未执行计划不足以形成研究发现。", "Before drafting an abstract, explicitly select the current manuscript body as read-only context. Missing sections and unexecuted plans cannot establish findings."));
    const currentRefs = blockRefs(selectedBlocks);
    const input = await researchRoomApi.kernel(projectId, "manuscript_draft_input", { input: { manuscriptId: current.manuscript.manuscriptId, draftId: current.manuscript.draftId, blockIds: writeBlockIds, contextBlockIds: writeContextBlockIds.filter((blockId) => !writeBlockIds.includes(blockId)), editKind: writeEditKind, instruction: writeInstruction.trim(), selectedSources: currentRefs.sourceRefs.filter((ref) => writeSourceKeys.includes(`${ref.artifactId}\u001f${ref.revisionId}\u001f${ref.fragmentId}`)), selectedResults: currentRefs.resultRefs.filter((ref) => writeResultKeys.includes(JSON.stringify(ref))), confirmed: true } }, decodeManuscriptDraftInput);
    onLaunchWriting(input);
  });

  const historyForHandoff = () => perform(async () => {
    if (!activeSummary) throw Error("manuscript_missing");
    if (dirtyRef.current) throw Error("save_or_discard_edits_first");
    releaseExport(); setExportProjection(undefined);
    const unavailableDrafts: string[] = [];
    const versions = await Promise.all(activeSummary.draftIds.map(async (draftId) => {
      try {
        const projection = await read(activeSummary.manuscriptId, draftId);
        return projection.adoption ? { ...projection.adoption, draftId, title: projection.manuscript.title, version: projection.manuscript.version } : undefined;
      } catch { unavailableDrafts.push(draftId); return undefined; }
    }));
    const choices = versions.filter((item): item is ManuscriptHandoffChoice => item !== undefined);
    setHistory(choices); setTrackedExport(undefined);
    setRevisionRounds(await researchRoomApi.kernel(projectId, "workflow_opinions_list", {}, decodeOpinionRoundList));
    setDeliveryChoices(undefined); setRevisionRound(""); setDeliveryReply(""); setDeliveryMatrix(""); setDeliveryReportIds([]);
    setIncludeWordReplies(false); setWordReplyMode("collaborator_return"); setWordThreadIndex(undefined); setWordThreadSource(undefined);
    setWordReplyAuthor(""); setIncludeGroupObservations(false); setDeliveryGroupObservations(undefined);
    setDeliveryOverallObservations(undefined);
    setDeliveryFigureObservations(undefined);
    setHandoffRevision((current) => choices.some((item) => item.draftId === current) ? current : choices[0]?.draftId ?? "");
    setNotice(unavailableDrafts.length ? say(`有 ${unavailableDrafts.length} 个稿件版本无法读取；交接只列出实际读取且已有采纳凭据的版本。`, `${unavailableDrafts.length} manuscript version(s) could not be read. The handoff lists only versions actually read with an adoption receipt.`) : "");
    setHandoffPreview(undefined); setHandoffChoices([]); setSelectedHandoffChoices([]); setExportState("");
  });
  const clearDeliveryPreview = () => { releaseExport(); setHandoffPreview(undefined); setExportProjection(undefined); setExportState(""); };
  const loadDeliveryChoices = () => perform(async () => {
    if (!revisionRound) throw Error("opinion_round_required");
    clearDeliveryPreview();
    const choices = await researchRoomApi.kernel(projectId, "workflow_opinions_delivery_choices", { input: { candidateId: revisionRound } }, decodeRevisionDeliveryChoices);
    setDeliveryChoices(choices); setDeliveryReply(""); setDeliveryMatrix(""); setDeliveryReportIds([]);
    setIncludeWordReplies(false); setWordReplyMode("collaborator_return"); setWordThreadIndex(undefined); setWordThreadSource(undefined);
    setWordReplyAuthor(""); setIncludeGroupObservations(false); setDeliveryGroupObservations(undefined);
    setDeliveryOverallObservations(undefined);
  });
  const readWordThreadIndex = (file: File) => perform(async () => {
    clearDeliveryPreview(); setWordThreadIndex(undefined); setWordThreadSource(undefined);
    if (file.size > 512 * 1024) throw Error("file_too_large");
    const value = decodeLocalJson(JSON.parse(await file.text()));
    if (!value || typeof value !== "object" || Array.isArray(value) || value.format !== "sestina-revision-delivery" ||
        !value.manuscript || typeof value.manuscript !== "object" || Array.isArray(value.manuscript)) throw Error("word_thread_index_invalid");
    const manuscript = value.manuscript;
    const baseline = history.find(entry => manuscript.manuscriptId === activeSummary?.manuscriptId && manuscript.draftId === entry.draftId &&
      manuscript.artifactId === entry.artifactId && manuscript.revisionId === entry.revisionId && manuscript.receiptId === entry.receiptId);
    if (!baseline) throw Error("word_thread_baseline_unavailable");
    setWordThreadIndex({ name: file.name, value, baseline });
  });
  const pickWordThreadSource = () => perform(async () => {
    if (!activeSummary || !wordThreadIndex) throw Error("word_thread_index_invalid");
    const bridge = desktop();
    if (!bridge) throw Error("desktop_export_unavailable");
    clearDeliveryPreview(); setWordThreadSource(undefined);
    const baseline = wordThreadIndex.baseline, session = await researchRoomApi.kernelSession();
    const result = await bridge.methods.importManuscriptExternal({ projectId, sessionGeneration: session.sessionGeneration,
      manuscriptId: activeSummary.manuscriptId, baselineDraftId: baseline.draftId, baselineReceiptId: baseline.receiptId, requestId: id() });
    if (!result.ok) throw Error(result.error?.code ?? "operation_failed");
    const value = result.value as { cancelled?: boolean; candidate?: unknown } | undefined;
    if (value?.cancelled) return;
    const snapshot = decodeExternalSnapshot(value?.candidate), source = snapshot.baseline;
    if (snapshot.format !== "docx" || source.manuscriptId !== activeSummary.manuscriptId || source.draftId !== baseline.draftId ||
        source.artifactId !== baseline.artifactId || source.revisionId !== baseline.revisionId || source.receiptId !== baseline.receiptId ||
        source.revisionDigest !== baseline.revisionDigest) throw Error("word_thread_source_mismatch");
    setWordThreadSource({ candidateId: snapshot.candidateId, name: snapshot.name, digest: snapshot.rawDigest });
  });
  const revisionDeliverySelection = (): LegacyRevisionDeliverySelectionDto | undefined => {
    if (!revisionRound) return undefined;
    const replies = selectedDeliveryReply, matrix = deliveryChoices?.matrices.find(item => item.revisionId === deliveryMatrix);
    if (!replies || !matrix) throw Error("exact_reply_and_matrix_required");
    if (includeGroupObservations && !deliveryGroupObservations) throw Error("group_observation_selection_required");
    if (includeWordReplies && wordReplyMode === "selected_manuscript" && (!wordThreadIndex || !wordThreadSource)) throw Error("word_thread_index_invalid");
    return { replies: { artifactId: replies.artifactId, revisionId: replies.revisionId, receiptId: replies.receiptId }, matrix: { artifactId: matrix.artifactId, revisionId: matrix.revisionId, receiptId: matrix.receiptId }, reportIds: deliveryReportIds,
      ...(includeWordReplies ? { wordReplies: wordReplyMode === "selected_manuscript" && wordThreadIndex && wordThreadSource
        ? { mode: "selected_manuscript" as const, sourceCandidateId: wordThreadSource.candidateId, deliveryIndex: wordThreadIndex.value }
        : { author: wordReplyAuthor } } : {}),
      ...(includeGroupObservations && deliveryGroupObservations ? { groupObservations: deliveryGroupObservations } : {}),
      ...(deliveryOverallObservations ? { overallObservations: deliveryOverallObservations } : {}),
      ...(deliveryFigureObservations ? { figureGroupObservations: deliveryFigureObservations } : {}) };
  };
  const handoffArgs = (attachments: ManuscriptHandoffAttachmentDto[]) => {
    const selected = selectedHandoffRevision;
    if (!activeSummary || !selected) throw Error("adopted_manuscript_revision_required");
    const revisionDelivery = revisionDeliverySelection();
    return { manuscriptId: activeSummary.manuscriptId, draftId: selected.draftId, artifactId: selected.artifactId, revisionId: selected.revisionId, attachments, ...(revisionDelivery ? { revisionDelivery } : trackedExport ? { tracked: trackedExport } : {}) };
  };
  const previewHandoff = () => perform(async () => {
    releaseExport(); setExportProjection(undefined); setHandoffPreview(undefined);
    const attachments = handoffChoices.filter((choice) => selectedHandoffChoices.includes(choice.key)).map((choice) => choice.selection);
    const args = handoffArgs(attachments);
    const exactManuscript = await read(args.manuscriptId, args.draftId);
    const selectedAdoption = history.find((item) => item.draftId === args.draftId);
    if (!selectedAdoption || exactManuscript.adoption?.artifactId !== selectedAdoption.artifactId || exactManuscript.adoption.revisionId !== selectedAdoption.revisionId) throw Error("export_content_changed");
    const exportProjection = selectedExportFormats.length ? await researchRoomApi.kernel(projectId, "manuscript_export_projection", {
      input: { manuscriptId: args.manuscriptId, draftId: args.draftId, artifactId: args.artifactId, revisionId: args.revisionId },
    }, decodeManuscriptExportProjection) : undefined;
    if (exportProjection && (exportProjection.identity.projectId !== projectId || exportProjection.identity.manuscriptId !== args.manuscriptId || exportProjection.identity.draftId !== args.draftId || exportProjection.identity.artifactId !== args.artifactId || exportProjection.identity.revisionId !== args.revisionId || exportProjection.identity.revisionDigest !== selectedAdoption.revisionDigest)) throw Error("export_content_changed");
    const exactRefs = manuscriptFigureRefs(exactManuscript.manuscript);
    const loadedFigureAssets = await fetchFigureAssets(exactRefs);
    const preview = await researchRoomApi.kernel(projectId, "manuscript_handoff_preview", { input: args }, decodeManuscriptHandoffPreview);
    const overall = preview.revisionDelivery?.overallObservations;
    const selectedOverall = "revisionDelivery" in args ? args.revisionDelivery.overallObservations : undefined;
    if (overall?.bindingId !== selectedOverall?.bindingId || overall?.responseId !== selectedOverall?.responseId) throw Error("export_content_changed");
    if (includeWordReplies && wordReplyMode === "selected_manuscript") {
      const transfer = preview.revisionDelivery?.wordThreadTransfer;
      if (!transfer?.source || !wordThreadIndex || !wordThreadSource || transfer.targetRevisionId !== args.revisionId ||
          transfer.source.snapshotCandidateId !== wordThreadSource.candidateId || transfer.source.digest !== wordThreadSource.digest ||
          transfer.source.revisionId !== wordThreadIndex.baseline.revisionId) throw Error("word_thread_source_mismatch");
    }
    setDeliveryReports(preview.revisionDelivery?.reports ?? []);
    setHandoffFigureRefs(exactRefs); setHandoffFigureAssetReads(loadedFigureAssets);
    setExportProjection(exportProjection); setHandoffChoices(preview.choices); setHandoffPreview(preview); setExportState("");
  }, true);
  const exportHandoff = () => perform(async () => {
    if (!handoffPreview || !activeSummary) throw Error("handoff_preview_required");
    const bridge = desktop();
    if (!bridge) throw Error("desktop_save_dialog_unavailable");
    const session = await researchRoomApi.kernelSession();
    const response = await bridge.methods.exportManuscriptHandoff({ projectId, sessionGeneration: session.sessionGeneration, ...handoffArgs(handoffChoices.filter((choice) => selectedHandoffChoices.includes(choice.key)).map((choice) => choice.selection)), previewHash: handoffPreview.previewHash });
    if (!response.ok) throw new ResearchRoomApiError(response.error?.code ?? "operation_failed", "", true, response.error?.reasons ?? []);
    const result = response.value as { cancelled?: boolean; exported?: boolean; verified?: boolean; digest?: string; files?: number; bytes?: number; externalCopy?: boolean } | undefined;
    if (result?.cancelled) { setExportState(say("已取消保存；已采纳稿件未改变。", "Save cancelled. The adopted manuscript is unchanged.")); return; }
    if (!result?.exported || !result.verified || !result.digest) throw Error("handoff_archive_not_verified");
    setExportState(`${say("已保存并重新核对交接包", "Handoff package saved and re-verified")} · ${result.digest} · ${result.files ?? "?"} ${say("个文件", "files")} · ${result.bytes ?? "?"} ${say("字节", "bytes")}`);
  });
  const prepareExport = () => perform(async () => {
    if (!exportProjection || !handoffPreview || !handoffRevision || selectedExportFormats.length === 0) throw Error("export_preview_required");
    const transfer = handoffPreview.revisionDelivery?.wordThreadTransfer;
    if (includeWordReplies && wordReplyMode === "selected_manuscript" && (!transfer?.items.length || transfer.items.some(item => item.status !== "ready")))
      throw Error("word_thread_transfer_not_ready");
    const selected = history.find((item) => item.draftId === handoffRevision);
    const attachments = handoffChoices.filter((choice) => selectedHandoffChoices.includes(choice.key)).map((choice) => choice.selection);
    if (selected?.artifactId !== exportProjection.identity.artifactId || selected.revisionId !== exportProjection.identity.revisionId || exportProjection.projectionHash === "") throw Error("export_content_changed");
    releaseExport();
    const session = await researchRoomApi.kernelSession();
    const requestId = id();
    exportLease.current = { projectId, sessionGeneration: session.sessionGeneration, requestId };
    const revisionDelivery = revisionDeliverySelection();
    const request = {
      projectId,
      sessionGeneration: session.sessionGeneration,
      manuscriptId: exportProjection.identity.manuscriptId,
      draftId: exportProjection.identity.draftId,
      artifactId: exportProjection.identity.artifactId,
      revisionId: exportProjection.identity.revisionId,
      projectionHash: exportProjection.projectionHash,
      handoffHash: handoffPreview.previewHash,
      ...(revisionDelivery ? { revisionDelivery } : trackedExport ? { tracked: trackedExport } : {}),
      requestId,
      attachments,
      formats: selectedExportFormats,
    } as const;
    setExportRequestId(requestId);
    try {
      const prepared = await prepareManuscriptExport(request);
      if (!exportRequestIsActive(requestId) || !alive.current) {
        void releaseManuscriptExport({ projectId, sessionGeneration: session.sessionGeneration, requestId, exportId: prepared.exportId }).catch(() => undefined);
        return;
      }
      exportLease.current = { projectId, sessionGeneration: session.sessionGeneration, requestId, exportId: prepared.exportId };
      setExportPreparation(prepared);
      setExportState({ kind: "prepared" });
    } finally {
      setExportRequestId((current) => current === requestId ? undefined : current);
    }
  }, true);
  const savePreparedExport = (format: "docx" | "pdf" | "zip" | "annotated_docx" | "tracked_docx" | "clean_docx") => perform(async () => {
    const prepared = exportPreparation, lease = exportLease.current;
    if (!prepared || !lease || !prepared.previewHash) throw Error("export_preview_expired");
    const result = await saveManuscriptExport({ projectId: lease.projectId, sessionGeneration: lease.sessionGeneration, exportId: prepared.exportId, previewHash: prepared.previewHash, format });
    if (result.cancelled) {
      setExportState(say("已取消保存；稿件与现有文件未改变。", "Save cancelled. The manuscript and existing files are unchanged."));
      return;
    }
    setExportState(`${say("文件已保存并重新核对", "File saved and re-verified")} · ${result.digest} · ${result.bytes} ${say("字节", "bytes")}${result.files ? ` · ${result.files} ${say("个文件", "files")}` : ""}`);
  }, true);

  const toggleSource = (kind: ManuscriptUpdateSourceKind, choice: ManuscriptSourceChoiceDto, target: "create" | "update") => {
    if (target === "create") {
      if (kind === "source") return;
      setSelectedSources((current) => current[kind]?.id === choice.id ? { ...current, [kind]: undefined } : { ...current, [kind]: choice });
      return;
    }
    setUpdateSources((current) => current[kind]?.id === choice.id ? { ...current, [kind]: undefined } : { ...current, [kind]: choice });
  };
  const toggleUpdateBlock = (blockId: string, checked: boolean) => {
    const next = checked ? [...new Set([...updateBlockIds, blockId])] : updateBlockIds.filter((id) => id !== blockId);
    setUpdateBlockIds(next);
    if (!next.some((selectedId) => allBlocks.some((block) => block.id === selectedId && block.kind === "figure"))) {
      setUpdateSources((current) => ({ ...current, figure: undefined }));
    }
  };
  const sourceGroups = (target: "create" | "update") => <div className="manuscript-source-groups">
    {((target === "create" ? ["brief", "design", "literature", "results", "reproduction"] : ["brief", "design", "literature", "results", "figure", "reproduction", "source"]) as ManuscriptUpdateSourceKind[]).map((kind) => {
      const items = catalog.sources.filter((item) => item.kind === kind && (target !== "update" || kind !== "reproduction" || updateCheck?.sourceChanges.some(change => change.candidates?.some(candidate => candidate.reportId === item.candidateId))));
      const createKind = kind === "source" ? undefined : kind;
      return <fieldset key={kind} aria-label={sayText(en, `${sourceKindLabel(kind, false)}${kind === "source" ? "（仅更新）" : ""}`, `${sourceKindLabel(kind, true)}${kind === "source" ? " (update only)" : ""}`)}>
        <legend>{sourceKindLabel(kind, en)}{kind === "source" ? ` · ${say("仅用于所选直接来源更新", "only for selected direct-source updates")}` : ""}</legend>
        {kind === "figure" && <p>{say("仅在上方明确勾选一个或多个受影响图形块后，所选确切版本才用于替换那些块；未勾选图块保持原版本。", "Select affected figure blocks above first. The exact revision selected here replaces only those checked figure blocks; every unchecked figure stays on its existing revision.")}</p>}
        {items.length ? items.map((choice) => {
          const active = target === "create" ? Boolean(createKind && selectedSources[createKind]?.id === choice.id) : updateSources[kind]?.id === choice.id;
          const selectedVersion = kind === "reproduction" ? `${choice.candidateId ?? "?"} · ${choice.receiptId ?? "?"}` : kind === "source" ? `${choice.artifactId ?? "?"}@${choice.revisionId ?? "?"}` : kind === "design" ? `${choice.candidateId ?? "?"} · ${choice.draftId ?? "?"}` : choice.revisionId ?? choice.draftId ?? choice.id;
          return <label key={choice.id} className="manuscript-source-option">
            <input type="radio" name={`${target}-${kind}`} checked={active} disabled={busy || readOnly || !choice.available || (target === "create" && (!choice.adopted || Boolean(document) || kind === "source" || kind === "figure")) || (target === "update" && kind === "figure" && !updateBlockIds.some((blockId) => allBlocks.some((block) => block.id === blockId && block.kind === "figure")))} onChange={() => { toggleSource(kind, choice, target); }} />
            <span><strong>{choice.title}</strong><small>{choice.adopted ? say("已采纳", "adopted") : say("候选材料", "candidate material")} · {kind === "reproduction" ? say("确切报告身份", "exact report identity") : choice.current ? say("当前版本", "current revision") : say("历史版本", "historical revision")} · {selectedVersion}</small>{choice.figureSources?.map(source => <small key={source.role}>{source.role === "old" ? say("旧版", "Previous") : say("新版", "New")} · Run {source.ref.runId}</small>)}{!choice.available && <small>{say("来源不可用", "Source unavailable")}</small>}</span>
          </label>;
        }) : <p>{say("当前没有该类来源；章节仍可手工编写。", "No source of this type is available; you can still write the section manually.")}</p>}
      </fieldset>;
    })}
    <fieldset aria-label={say("可选 W06 修订凭据", "Optional W06 revision evidence")}>
      <legend>{say("可选 W06 回复／修订凭据（不加入正文）", "Optional W06 reply/revision evidence (not manuscript text)")}</legend>
      {catalog.sources.filter((item) => item.kind === "revision_evidence").length ? catalog.sources.filter((item) => item.kind === "revision_evidence").map((choice) => {
        const values = target === "create" ? selectedRevisionEvidence : updateRevisionEvidence;
        const checked = values.some((item) => item.id === choice.id);
        return <label key={choice.id} className="manuscript-source-option">
          <input type="checkbox" checked={checked} disabled={busy || readOnly || !choice.available || !choice.adopted || !choice.artifactId || !choice.revisionId || (target === "create" && Boolean(document))} onChange={() => {
            const toggle = (current: ManuscriptSourceChoiceDto[]) => current.some((item) => item.id === choice.id) ? current.filter((item) => item.id !== choice.id) : [...current, choice];
            if (target === "create") setSelectedRevisionEvidence(toggle); else setUpdateRevisionEvidence(toggle);
          }} />
          <span><strong>{choice.title}</strong><small>{say("已采纳的修订凭据", "Adopted revision evidence")} · {choice.artifactId}@{choice.revisionId}</small>{!choice.available && <small>{say("来源不可用", "Source unavailable")}</small>}</span>
        </label>;
      }) : <p>{say("当前没有可选的 W06 修订凭据。", "No W06 revision evidence is available.")}</p>}
    </fieldset>
  </div>;

  const openRevision = () => activeSummary ? loadDraft(activeSummary.draftId) : undefined;
  const versionStatus = view?.sourceStates ?? [];
  const isHistorical = Boolean(document && activeSummary && document.draftId !== activeSummary.draftId);
  const displayedStatus = (block: ManuscriptBlockDto) => {
    if (!locallyEditedBlockIds.includes(block.id)) {
      const status = view?.authorStatements.find(statement => statement.blockId === block.id)?.judgmentStatus ?? block.updateStatus;
      if (status === "needs_calibration" || block.bindingStatus === "needs_calibration") return say("待校准", "Needs calibration");
      const update = status === "current" ? say("当前", "Current") : status === "review_required" ? say("需复核", "Review required") : status === "missing" ? say("缺失", "Missing") : status;
      const binding = block.bindingStatus === "verified" ? say("数值绑定已核验", "numeric binding verified") : block.bindingStatus === "unverified" ? say("数值绑定未核验", "numeric binding unverified") : block.bindingStatus;
      return block.bindings.length ? `${update} · ${binding}` : update;
    }
    return block.bindings.length ? say("待校准（未保存）", "Needs calibration (unsaved)") : block.citations.length || block.sourceRefs.length ? say("需复核（未保存）", "Review required (unsaved)") : say("未保存作者编辑", "Unsaved author edit");
  };
  const compareBlocks = compareDraft && document
    ? document.sections.flatMap((section) => section.blocks.flatMap((block) => {
      const prior = compareDraft.manuscript.sections.flatMap((oldSection) => oldSection.blocks).find((oldBlock) => oldBlock.id === block.id);
      return prior && (prior.text !== block.text || prior.updateStatus !== block.updateStatus) ? [{ sectionTitle: section.title, block, prior }] : [];
    }))
    : [];
  const unsavedBlockDiffs = dirty && view && document
    ? document.sections.flatMap((section) => section.blocks.flatMap((block) => {
      const saved = view.manuscript.sections.flatMap((savedSection) => savedSection.blocks).find((savedBlock) => savedBlock.id === block.id);
      return saved && saved.text !== block.text ? [{ sectionTitle: section.title, block, saved }] : [];
    }))
    : [];
  const pendingReview = view?.pendingReview ?? null;

  if (editEntry) return <section className="kernel-panel manuscript-panel" aria-label={say("研究稿件", "Research manuscript")}>
    <ManuscriptRevisionWorkspace key={JSON.stringify(editEntry)} entry={editEntry} {...{ projectId, en, readOnly }} collation={collationEdit}
      onClose={(openedManuscriptId) => {
        setEditEntry(undefined); setCollationEdit(undefined);
        const manuscriptId = openedManuscriptId ?? editEntry.manuscriptId;
        if (manuscriptId && document?.manuscriptId !== manuscriptId) void selectManuscript(manuscriptId);
      }} onOpenDraft={(manuscriptId, draftId) => {
        void perform(async () => {
          const projection = await read(manuscriptId, draftId);
          receive(projection); await refreshCatalogAfterDraft(projection); setEditEntry(undefined); setCollationEdit(undefined);
        });
      }} onCandidate={projection => { receive(projection); void refreshCatalogAfterDraft(projection).catch(() => undefined); }}
      onReview={(manuscriptId, draftId, reviewId) => { onResumeManuscriptReview?.(manuscriptId, draftId, reviewId, { ...editEntry, manuscriptId }); }}
      onReply={(target, entry) => { onManuscriptRevisionReply?.(target, entry); }}
      onDelivery={(manuscriptId, historyId, candidateId) => {
        setEditEntry(undefined); setCollationEdit(undefined);
        setDeliveryEntry({ manuscriptId, ...(historyId ? { historyId, focus: candidateId ? "collation" : "history" } : { focus: "compose" }),
          ...(candidateId ? { collationCandidateId: candidateId } : {}) });
      }} />
  </section>;

  if (deliveryEntry) return <section className="kernel-panel manuscript-panel" aria-label={say("研究稿件", "Research manuscript")}>
    <RevisionDeliveryWorkspace key={JSON.stringify(deliveryEntry)} projectId={projectId} entry={deliveryEntry}
      manuscriptTitle={catalog.manuscripts.find(item => item.manuscriptId === deliveryEntry.manuscriptId)?.title ?? ""}
      en={en} readOnly={readOnly} onClose={() => {
        setDeliveryEntry(undefined);
        if (document?.manuscriptId !== deliveryEntry.manuscriptId) void selectManuscript(deliveryEntry.manuscriptId);
      }} onPrepareCollation={(value) => {
        setDeliveryEntry(undefined); setCollationEdit(value);
        setEditEntry({ manuscriptId: deliveryEntry.manuscriptId, historyId: value.historyId, focus: "edit" });
      }} onManuscriptHistory={(draftId, historyId) => {
        setDeliveryEntry(undefined); setCollationEdit(undefined);
        setEditEntry({ manuscriptId: deliveryEntry.manuscriptId, historyId, revisionDraftId: draftId, focus: "history" });
      }} {...(onRevisionDeliveryNavigate ? { onNavigate: onRevisionDeliveryNavigate } : {})}
      {...(onRevisionDeliveryReturn && revisionDeliveryEntry?.manuscriptId === deliveryEntry.manuscriptId &&
        revisionDeliveryEntry === deliveryEntry ? { onReturn: onRevisionDeliveryReturn } : {})} />
  </section>;

  return <section className="kernel-panel manuscript-panel" aria-label={say("研究稿件", "Research manuscript")} aria-busy={busy}>
    <header>
      <h1 tabIndex={-1}>{say("研究稿件", "Research manuscript")}</h1>
      <p>{say("把已采纳设计、综述、真实 Results 和复现说明组合成一份可编辑稿件。每个内容块保留自己的材料版本、引文位置或真实运行关系。", "Combine adopted designs, reviews, real Results and reproduction notes into an editable manuscript. Each block keeps its own source revision, citation location or actual run relationship.")}</p>
      <p>{say("缺少的材料会显示为待补；模型写作只能为你选定的章节与来源形成候选，正式采纳仍由你在 Review 完成。", "Missing material stays marked for later. Model writing only proposes edits for the sections and sources you choose; you complete formal adoption in Review.")}</p>
    </header>
    {error && <p role="alert">{en ? error.en : error.zh}</p>}{notice && <p role="status">{notice}</p>}
    <div className="manuscript-layout">
      <aside className="manuscript-list" aria-label={say("稿件列表", "Manuscript list")}>
        <h2>{say("稿件", "Manuscripts")}</h2>
        {catalogStatus === "unavailable" ? <p role="status">{say("稿件目录不可用，无法判断已有稿件。", "The manuscript list is unavailable, so existing manuscripts cannot be determined.")}</p> : catalog.manuscripts.length ? <ul>{catalog.manuscripts.map((item) => <li key={item.manuscriptId}>
          <Button variant="quiet" aria-pressed={selectedId === item.manuscriptId} disabled={busy || (dirty && selectedId !== item.manuscriptId)} onClick={() => { void selectManuscript(item.manuscriptId); }}>{item.title}</Button>
          <small>{say("草稿版本", "Draft version")} {item.version} · {item.adoption ? say("已采纳", "adopted") : say("尚未采纳", "not adopted")}</small>
        </li>)}</ul> : catalogStatus === "loading" ? <p role="status">{say("正在读取稿件目录。", "Loading the manuscript list.")}</p> : <p>{say("尚无稿件。可从已采纳来源建立，也可写一份理论／解释性稿件。", "No manuscript yet. Start from adopted sources or create a theory or interpretive manuscript.")}</p>}
        {!document && catalogStatus === "ready" && <fieldset className="manuscript-create">
          <legend>{say("建立稿件", "Create manuscript")}</legend>
          <label>{say("稿件标题", "Manuscript title")}<input value={newTitle} disabled={busy || readOnly} onChange={(event) => { setNewTitle(event.target.value); }} /></label>
          <label>{say("稿件语言（与界面语言分开）", "Manuscript language (separate from interface language)")}<input value={newLanguage} disabled={busy || readOnly} onChange={(event) => { setNewLanguage(event.target.value); }} /></label>
          <p>{say("明确选择要组入稿件的已采纳来源；每类最多选一个精确版本。没有的材料会留作待补。", "Select the adopted sources to assemble. Choose at most one exact revision from each category; missing material stays marked for later.")}</p>
          {sourceGroups("create")}
          <Button disabled={busy || readOnly || !newTitle.trim()} onClick={() => void create()}>{say("建立可编辑稿件", "Create editable manuscript")}</Button>
        </fieldset>}
      </aside>

      {document && view ? <div className="manuscript-editor">
        <div className="task-heading"><div><h2>{document.title}</h2><p>{say("稿件版本", "Draft version")} {document.version} · {document.draftId}{view.adoption ? ` · ${say("已采纳版本", "adopted revision")} ${view.adoption.revisionId}` : ` · ${say("待正式采纳", "awaiting formal adoption")}`}</p></div><div className="action-row">
          <Button variant="quiet" disabled={busy || dirty} onClick={() => void loadCatalog(document.manuscriptId)}>{say("重新读取", "Reload")}</Button>
          <Button variant="quiet" disabled={busy || readOnly} onClick={() => void startAnother()}>{say("新建另一份稿件", "Create another manuscript")}</Button>
          <Button variant="quiet" disabled={busy || readOnly || dirty || isHistorical || !view.adoption} onClick={() => { if (view.adoption) onProcessOpinions({ manuscriptId: document.manuscriptId, draftId: document.draftId, artifactId: view.adoption.artifactId, revisionId: view.adoption.revisionId, receiptId: view.adoption.receiptId }); }}>{say("处理此已采纳稿件的意见", "Process opinions on this adopted manuscript")}</Button>
          <Button variant="quiet" disabled={busy || dirty} onClick={() => { setEditEntry({ manuscriptId: document.manuscriptId, focus: "compare" }); }}>{say("稿件修订与版本比较", "Manuscript revisions and comparison")}</Button>
          <Button variant="quiet" disabled={busy || dirty} onClick={() => { setDeliveryEntry({ manuscriptId: document.manuscriptId, ...(view.adoption ? { draftId: document.draftId } : {}) }); }}>{say("返修交付", "Revision delivery")}</Button>
          <Button disabled={busy || readOnly || isHistorical || !dirty} onClick={() => void saveNow()}>{say("保存稿件草稿", "Save manuscript draft")}</Button>
        </div></div>
        {isHistorical && <p role="status">{say("正在查看所选版本。你可以从它创建独立草稿继续写作，原有版本和其他候选仍会保留。", "Viewing the selected version. You can create a separate draft to continue writing; existing versions and other candidates remain available.")} <Button disabled={busy || readOnly || dirty} onClick={() => void continueFromVersion()}>{say("从此版本继续写作", "Continue writing from this version")}</Button> <Button variant="quiet" disabled={busy || dirty} onClick={() => void openRevision()}>{say("返回当前草稿", "Return to current draft")}</Button></p>}
        <ManuscriptExternalPanel key={`${projectId}:${document.manuscriptId}`} projectId={projectId} manuscriptId={document.manuscriptId} en={en} readOnly={readOnly || busy} editorDirty={dirty}
          onOpen={read => { if (!dirtyRef.current) { receive(read); void refreshCatalogAfterDraft(read); } }} onReview={onReview} onPendingAdoption={onPendingAdoption} onOpenOpinionRound={onOpenOpinionRound} />
        <fieldset disabled={busy || readOnly || isHistorical} className="manuscript-metadata">
          <legend>{say("稿件元数据", "Manuscript metadata")}</legend>
          <label>{say("标题", "Title")}<input value={document.title} onChange={(event) => { mark(); setDocument((current) => current ? { ...current, title: event.target.value } : current); }} /></label>
          <label>{say("稿件语言", "Manuscript language")}<input value={document.language} onChange={(event) => { mark(); setDocument((current) => current ? { ...current, language: event.target.value } : current); }} /></label>
          <fieldset aria-label={say("本稿术语对照", "Manuscript-local terminology")} className="manuscript-terminology">
            <legend>{say("本稿术语对照（只作用于当前稿件）", "Terminology for this manuscript only")}</legend>
            {document.terminology.map((item, index) => <div className="manuscript-terminology-row" key={`${item.term}:${index}`}>
              <label>{say("原术语", "Term")}<input value={item.term} onChange={(event) => { editTerminology(index, { term: event.target.value }); }} /></label>
              <label>{say("本稿用语", "Preferred wording")}<input value={item.preferred} onChange={(event) => { editTerminology(index, { preferred: event.target.value }); }} /></label>
              <label>{say("说明", "Notes")}<input value={item.notes} onChange={(event) => { editTerminology(index, { notes: event.target.value }); }} /></label>
              <Button variant="quiet" onClick={() => { mark(); setDocument((current) => current ? { ...current, terminology: current.terminology.filter((_, itemIndex) => itemIndex !== index) } : current); }}>{say("移除术语", "Remove term")}</Button>
            </div>)}
            <Button variant="quiet" onClick={() => { mark(); setDocument((current) => current ? { ...current, terminology: [...current.terminology, { term: "", preferred: "", notes: "" }] } : current); }}>{say("添加本稿术语", "Add manuscript term")}</Button>
            <p>{say("请填写原术语与本稿用语后再保存；这份对照不会改变项目全局偏好或其他稿件。", "Fill in both the term and preferred wording before saving. This list does not change project-wide preferences or other manuscripts.")}</p>
          </fieldset>
        </fieldset>
        {document.selection.revisionEvidence.length > 0 && <details className="manuscript-revision-evidence"><summary>{say("可选修订凭据（不属于正文）", "Optional revision evidence (outside manuscript text)")} ({document.selection.revisionEvidence.length})</summary><ul>{document.selection.revisionEvidence.map((evidence) => <li key={evidence.artifactId + evidence.revisionId}><span>{evidence.artifactId}@{evidence.revisionId}</span><Button variant="quiet" onClick={() => { onNavigate("/project/materials?artifact=" + encodeURIComponent(evidence.artifactId) + "&revision=" + encodeURIComponent(evidence.revisionId)); }}>{say("打开 W06 修订材料", "Open W06 revision material")}</Button></li>)}</ul></details>}
        <section className="manuscript-figure-insert" aria-label={say("插入已采纳图形", "Insert an adopted figure")}>
          <h2>{say("插入确切已采纳图形", "Insert an exact adopted figure")}</h2>
          <p>{say("稿件只引用已正式采纳的确切图形版本。图像、图注、替代文本与作者解释保留各自身份；图源与图稿版本不会随主题重绘。", "The manuscript references only an exact, formally adopted figure revision. The image, caption, alternative text and author explanation retain separate identities; the stored source and image are not redrawn with the current theme.")}</p>
          <Button variant="quiet" disabled={busy || dirty} onClick={() => void loadFigureLibrary()}>{say("读取已采纳图形版本", "Load adopted figure revisions")}</Button>
          {figureLibrary && <>
            <label>{say("图形版本", "Figure revision")}<select aria-label={say("选择确切已采纳图形版本", "Choose an exact adopted figure revision")} value={figureToInsert} disabled={busy || readOnly || isHistorical} onChange={(event) => { setFigureToInsert(event.target.value); }}><option value="">{say("请选择图形", "Choose a figure")}</option>{figureLibrary.adopted.map((figure) => <option key={figureRefKey(figure)} value={figureRefKey(figure)} disabled={!figure.available}>{figure.title} · {figure.artifactId}@{figure.revisionId} · {figure.status === "current" ? say("来源当前", "source current") : figure.status === "newer_available" ? say("有较新来源", "newer source available") : say("不可用", "unavailable")}</option>)}</select></label>
            <label>{say("插入章节", "Insert into section")}<select aria-label={say("选择图形插入章节", "Choose figure insertion section")} value={figureSectionToInsert} disabled={busy || readOnly || isHistorical || !document.sections.length} onChange={(event) => { setFigureSectionToInsert(event.target.value); }}><option value="">{say("选择章节", "Choose section")}</option>{document.sections.map((section) => <option key={section.id} value={section.id}>{section.title} · {section.kind}</option>)}</select></label>
            {figureLibrary.adopted.length === 0 && <p role="status">{say("尚无已采纳图形。请先在 Results 图形入口生成、核对并通过 Review。", "No figure has been adopted yet. Generate and inspect one in the Results figure workflow, then complete its Review.")}</p>}
            {figureLibrary.adopted.find((item) => figureRefKey(item) === figureToInsert) && <p>{say("确切版本", "Exact revision")}: {figureToInsert.replace("\u001f", "@")}</p>}
            {figureLibrary.adopted.find((item) => figureRefKey(item) === figureToInsert && item.reason) && <p role="status">{figureLibrary.adopted.find((item) => figureRefKey(item) === figureToInsert)?.reason}</p>}
            {!document.sections.length && <p role="status">{say("请先创建章节，再指定图形位置。", "Create a section before choosing where to place the figure.")}</p>}
            <Button disabled={busy || readOnly || isHistorical || !figureToInsert || !figureSectionToInsert || !figureLibrary.adopted.some((item) => figureRefKey(item) === figureToInsert && item.available)} onClick={() => void insertFigure()}>{say("插入该已采纳图形", "Insert this adopted figure")}</Button>
          </>}
        </section>
        {pendingReview && <p role="status">{say("已有采纳 Review 等待处理。", "A manuscript adoption Review is already pending.")} <Button variant="quiet" onClick={() => { onNavigate(`/project/reviews/${encodeURIComponent(pendingReview.reviewId)}`); }}>{say("继续 Review", "Continue Review")}</Button></p>}
        {view.adoption && <p role="status">{say("已通过可信 Review 正式采纳", "Formally adopted through trusted Review")} · {view.adoption.revisionId} · {say("回执", "receipt")} {view.adoption.receiptId}</p>}
        {activeSummary && activeSummary.draftIds.length > 1 && <fieldset className="manuscript-history"><legend>{say("稿件草稿历史", "Manuscript draft history")}</legend><label>{say("读取确切历史稿", "Read an exact manuscript version")}<select aria-label={say("读取确切历史稿", "Read an exact manuscript version")} value={document.draftId} disabled={busy || dirty} onChange={(event) => { if (event.target.value) void loadDraft(event.target.value); }}><option value="">{say("选择稿件版本", "Choose a manuscript version")}</option>{activeSummary.draftIds.map((draftId) => <option key={draftId} value={draftId}>{draftId}{draftId === activeSummary.draftId ? ` · ${say("当前草稿", "current draft")}` : ""}</option>)}</select></label>{dirty && <p>{say("保存或放弃当前编辑后再切换历史版本。", "Save or discard current edits before changing versions.")}</p>}</fieldset>}

        <div className="manuscript-outline-heading"><h2>{say("章节结构", "Sections")}</h2><label>{say("添加章节", "Add section")}<select aria-label={say("添加章节类型", "Add section type")} disabled={busy || readOnly || isHistorical} value="" onChange={(event) => { if (event.target.value) addSection(event.target.value); }}><option value="">{say("选择章节类型", "Choose section type")}</option>{sectionKinds.map(([kind, zh, english]) => <option key={kind} value={kind}>{say(zh, english)}</option>)}</select></label></div>
        {document.sections.length ? document.sections.map((section, index) => <section className="manuscript-section" key={section.id} aria-label={`${say("章节", "Section")}: ${section.title}`}>
          <header><label>{say("章节标题", "Section title")}<input value={section.title} disabled={busy || readOnly || isHistorical} onChange={(event) => { updateSection(section.id, { title: event.target.value }); }} /></label>
            <div className="action-row"><Button variant="quiet" disabled={busy || readOnly || isHistorical || index === 0} aria-label={say("上移章节", "Move section up")} onClick={() => { moveSection(section.id, -1); }}>↑ {say("上移", "Up")}</Button><Button variant="quiet" disabled={busy || readOnly || isHistorical || index === document.sections.length - 1} aria-label={say("下移章节", "Move section down")} onClick={() => { moveSection(section.id, 1); }}>↓ {say("下移", "Down")}</Button><Button variant="quiet" disabled={busy || readOnly || isHistorical} onClick={() => { removeSection(section.id); }}>{say("删除章节", "Remove section")}</Button></div>
          </header>
          {section.blocks.map((block, blockIndex) => <article className="manuscript-block" id={`manuscript-block-${block.id}`} tabIndex={-1} key={block.id}>
            {block.kind === "figure" && block.figureRef ? (() => {
              const refKey = figureRefKey(block.figureRef), path = figureAssetPath(block.figureRef.artifactId, block.figureRef.revisionId), assetState = figureAssetReads[refKey];
              const number = objectNumbering.get(block.id)?.label ?? "";
              return <section className="manuscript-figure-block">
                <h3>{number} · {block.figureCaption ?? say("未填写图注", "Caption not provided")}</h3>
                <FigureAssetImage assets={currentFigureAssets[path]} alt={block.figureAltText ?? ""} unavailableLabel={say(`无法重新读取确切图形资产：${path}`, `Could not revalidate exact figure asset: ${path}`)} />
                {assetState?.kind === "unavailable" && <p role="status">{say("来源版本或资产无法重新核验；稿件保留原引用，不使用缓存图形。", "The source revision or asset could not be revalidated. The manuscript retains its reference and does not use a cached image.")} · {assetState.code}</p>}
                <label>{say("图注（作者文字）", "Figure caption (author text)")}<textarea aria-label={say("图注", "Figure caption")} rows={2} value={block.figureCaption ?? ""} disabled={busy || readOnly || isHistorical} onChange={(event) => { editFigureBlock(section.id, block.id, { figureCaption: event.target.value }); }} /></label>
                <label>{say("替代文本", "Alternative text")}<textarea aria-label={say("图形替代文本", "Figure alternative text")} rows={2} value={block.figureAltText ?? ""} disabled={busy || readOnly || isHistorical} onChange={(event) => { editFigureBlock(section.id, block.id, { figureAltText: event.target.value }); }} /></label>
                <label>{say("作者解释（未评估）", "Author explanation (not assessed)")}<textarea aria-label={say("图形作者解释", "Figure author explanation")} rows={3} value={block.figureAuthorExplanation ?? ""} disabled={busy || readOnly || isHistorical} onChange={(event) => { editFigureBlock(section.id, block.id, { figureAuthorExplanation: event.target.value }); }} /></label>
                <details><summary>{say("精确图形版本与数值来源", "Exact figure revision and numeric source")}</summary>
                  <p className="manuscript-figure-reference">{block.figureRef.artifactId}@{block.figureRef.revisionId}</p>
                  {assetState?.kind === "ready" ? (() => {
                    const exact = assetState.read.document;
                    const sourceRows = exact.spec.kind === "group-mean-comparison"
                      ? [{ role: "old", ...exact.spec.sources.old }, { role: "new", ...exact.spec.sources.new }]
                      : [{ role: "source", ...exact.spec.source }];
                    return <><p>{say("图形草稿", "Figure draft")}: {exact.figureId} · {exact.draftId} · {say("来源状态", "Source status")}: {assetState.read.sourceState.status}{assetState.read.sourceState.reason ? ` · ${assetState.read.sourceState.reason}` : ""}</p>
                      {sourceRows.map(source => <div key={source.role}><p>{source.role === "old" ? say("旧版 Results 身份", "Previous Results identity") : source.role === "new" ? say("新版 Results 身份", "New Results identity") : say("Results 身份", "Results identity")}: {source.ref.runId} · {source.ref.jobAttemptId} · {source.ref.output.candidateId} · {source.ref.output.digest} · {say("投影摘要", "Projection digest")} {source.projectionDigest}</p><Button variant="quiet" onClick={() => { onNavigate(`/project/tasks?run=${encodeURIComponent(source.ref.runId)}`); }}>{source.role === "old" ? say("打开旧版 Results 运行", "Open previous Results run") : source.role === "new" ? say("打开新版 Results 运行", "Open new Results run") : say("打开确切 Results 运行", "Open the exact Results run")}</Button></div>)}
                      <p>{say("指标／组别", "Metric / groups")}: {exact.spec.kind === "group-mean-comparison" ? "mean" : exact.spec.metric} · {exact.spec.groups.map((group) => `${group.label} (${JSON.stringify(group.identity)})`).join("; ")}</p><p>{say("绘图数据摘要／图像摘要", "Plot data / image digest")}: {exact.plotData.plotDataDigest} · SVG {exact.assets.svg.digest} · PNG {exact.assets.png.digest}</p>
                      {exact.spec.kind === "group-mean-comparison" && <ManuscriptFigureAnalysisUnits spec={exact.spec} projectId={projectId} en={en} readOnly={readOnly || isHistorical} />}</>;
                  })() : <p role="status">{say("正在读取或无法读取这个确切历史图形版本。", "Loading or unable to read this exact historical figure revision.")} · {assetState?.kind === "unavailable" ? assetState.code : ""}</p>}
                </details>
              </section>;
            })() : <>
              {block.kind === "table" && <label>{say("表题（作者文字）", "Table title (author text)")}<input aria-label={say("表题", "Table title")} value={block.tableTitle ?? ""} maxLength={4096} disabled={busy || readOnly || isHistorical} onChange={event => { editTableTitle(section.id, block.id, event.target.value); }} /></label>}
              {block.kind === "table" && <p>{objectNumbering.get(block.id)?.label}{block.tableTitle ? ` · ${block.tableTitle}` : ""}</p>}
              {block.kind === "prose" || block.kind === "custom" ? <ManuscriptObjectReferenceEditor value={block.text}
                onChange={text => { editBlock(section.id, block.id, text); }} numbering={objectNumbering} titles={objectTitles}
                language={document.language} en={en} disabled={busy || readOnly || isHistorical}
                canInsert={section.kind === "results" || manuscriptObjectReferencePattern().test(block.text)} /> :
                <label>{say("作者可编辑文字", "Editable manuscript text")}<textarea aria-label={say("作者可编辑文字", "Editable manuscript text")} rows={Math.min(16, Math.max(4, Math.ceil(block.text.length / 85)))} value={block.text} disabled={busy || readOnly || isHistorical} onChange={(event) => { editBlock(section.id, block.id, event.target.value); }} /></label>}
            </>}
            <div className="action-row manuscript-block-actions"><Button variant="quiet" disabled={busy || readOnly || isHistorical || blockIndex === 0} aria-label={say(`上移内容块 ${block.id}`, `Move block ${block.id} up`)} onClick={() => { moveBlock(section.id, block.id, -1); }}>↑ {say("上移", "Move up")}</Button><Button variant="quiet" disabled={busy || readOnly || isHistorical || blockIndex === section.blocks.length - 1} aria-label={say(`下移内容块 ${block.id}`, `Move block ${block.id} down`)} onClick={() => { moveBlock(section.id, block.id, 1); }}>↓ {say("下移", "Move down")}</Button><Button variant="quiet" disabled={busy || readOnly || isHistorical} onClick={() => { removeBlock(section.id, block.id); }}>{say("移除内容块", "Remove block")}</Button></div>
            <p className="manuscript-block-status"><strong>{say("内容身份", "Content status")}: {block.kind === "figure" ? say("已采纳图形引用", "Adopted figure reference") : block.editOrigin?.kind === "model_candidate" ? say("模型候选", "model candidate") : block.basis === "author_claim" ? say("作者判断", "author judgment") : block.editOrigin?.kind === "author" ? say("作者文字", "author text") : say("已保存来源内容", "saved source content")}</strong> · {displayedStatus(block)}{block.editKind ? ` · ${block.editKind}` : ""} · <small>{block.id}</small></p>
            {section.kind === "results" && <ManuscriptExecutedMethod key={`${document.draftId}:${block.id}`} projectId={projectId}
              manuscriptId={document.manuscriptId} block={block} adoption={view.adoption} en={en} busy={busy}
              canSave={!readOnly && !isHistorical && !dirty && Boolean(view.adoption)} run={perform} onSaved={saved => {
                receive(saved); setCompareDraft(view); setUpdateCheck(undefined); setAvailableUpdateBlockIds([]); setUpdateBlockIds([]);
                setCatalog(current => withManuscriptDraftHead(current, saved));
                setNotice(say("方法说明已保存为稿件草稿。请通过 Review 决定是否采纳。", "The methods paragraph is saved as a manuscript draft. Decide whether to adopt it in Review."));
              }} />}
            {section.kind === "methods" && <ManuscriptMappingBasis key={`mapping-basis:${document.draftId}:${block.id}`} projectId={projectId}
              manuscriptId={document.manuscriptId} block={block} adoption={view.adoption} en={en} busy={busy} onNavigate={onNavigate} />}
            {view.authorStatements.filter(statement => statement.blockId === block.id).map(statement => <div key={statement.blockId}>
              <ManuscriptAuthorStatementFacts statement={statement} en={en} numbering={objectNumbering} pendingEdit={view.manuscript.sections.flatMap(savedSection => savedSection.blocks).find(savedBlock => savedBlock.id === block.id)?.text !== block.text} />
              <ManuscriptStatementReview key={document.draftId} projectId={projectId} manuscriptId={document.manuscriptId} draftId={document.draftId} text={block.text} numbering={objectNumbering}
                statement={statement} adoption={view.adoption} en={en} busy={busy} canSave={!readOnly && !isHistorical && !dirty && Boolean(view.adoption)}
                run={perform} onNavigate={onNavigate} onSaved={async saved => {
                  receive(saved); setCompareDraft(view); setUpdateCheck(undefined); setAvailableUpdateBlockIds([]); setUpdateBlockIds([]);
                  const synced = await refreshCatalogAfterDraft(saved);
                  setNotice(synced ? say("稿件复核已保存为候选。请通过 Review 决定是否采纳。", "The wording review is saved as a draft. Decide whether to adopt it in Review.")
                    : say("稿件复核已保存为候选。请重新读取稿件目录。", "The wording review is saved as a draft. Reload the manuscript list."));
                }} />
            </div>)}
            {block.kind !== "figure" && <ManuscriptAuthorEvidence key={`${document.draftId}:${block.id}`} projectId={projectId} document={document} projectionDocument={view.manuscript} citationReferenceIds={view.citationReferenceIds ?? []} block={block} en={en} busy={busy} readOnly={readOnly || isHistorical} dirty={dirty} run={perform} onNavigate={onNavigate} onSaved={async (saved) => {
              const previous = view; receive(saved); setCompareDraft(previous); setUpdateCheck(undefined); setAvailableUpdateBlockIds([]); setUpdateBlockIds([]);
              const synced = await refreshCatalogAfterDraft(saved);
              setNotice(synced ? say("所选作者证据关系已保存为稿件草稿；请检查并通过 Review 决定是否采纳。", "The selected author evidence links were saved as a manuscript draft. Inspect them and decide whether to adopt in Review.") : say("作者证据关系草稿已保存，但版本目录刷新失败；重新读取目录后可确认。", "The author evidence draft was saved, but the version list could not be refreshed. Reload the list to confirm it."));
            }} />}
            {block.bindings.length > 0 && <details open={false}><summary>{say("真实 Results 数值绑定", "Actual Results numeric bindings")} ({block.bindings.length})</summary><pre>{stringify(block.bindings)}</pre></details>}
            <ManuscriptAnalysisUnits block={block} projectId={projectId} en={en} readOnly={readOnly || isHistorical} />
            {block.resultRefs.length > 0 && <details><summary>{say("真实运行与产物关系", "Actual run and output links")} ({block.resultRefs.length})</summary><ul>{block.resultRefs.map((ref, i) => <li key={i}><p>{ref.runId} · {ref.jobAttemptId} · {ref.output.candidateId} · {ref.output.digest}</p><Button variant="quiet" onClick={() => { onNavigate(`/project/tasks?run=${encodeURIComponent(ref.runId)}`); }}>{say("打开真实运行", "Open actual run")}</Button></li>)}</ul>{block.resultSources.length > 0 && <details><summary>{say("真实 Results 投影", "Actual Results projections")}</summary><pre>{stringify(block.resultSources)}</pre></details>}</details>}
            {block.citations.length > 0 && <details><summary>{say("精确引文、版本与定位", "Exact citations, revisions and locations")} ({block.citations.length})</summary><ol>{block.citations.map((citation, i) => <li key={`${citation.sourceKey}:${citation.start}:${i}`}><blockquote>{citation.quote}</blockquote><p>{say("来源内位置", "Source position")}: {oneLineRef({ ...citation.sourceRef, fragmentId: citation.sourceRef.fragmentId })} · {citation.start}–{citation.end} · {stringify(citation.locator)}</p><p>{say("稿件内位置", "Manuscript position")}: {citation.manuscriptLocation.sectionId} / {citation.manuscriptLocation.blockId} · {citation.manuscriptLocation.offset}</p><Button variant="quiet" onClick={() => { onNavigate(`/project/materials?artifact=${encodeURIComponent(citation.sourceRef.artifactId)}&revision=${encodeURIComponent(citation.sourceRef.revisionId)}&fragment=${encodeURIComponent(citation.sourceRef.fragmentId)}`); }}>{say("打开确切引文来源", "Open exact citation source")}</Button></li>)}</ol></details>}
            {block.sourceRefs.length > 0 && <details><summary>{say("直接来源版本", "Direct source revisions")} ({block.sourceRefs.length})</summary><ul>{block.sourceRefs.map((ref, i) => <li key={`${ref.artifactId}:${ref.revisionId}:${ref.fragmentId}:${i}`}><p>{oneLineRef(ref)} · {ref.digest}</p><Button variant="quiet" onClick={() => { onNavigate(`/project/materials?artifact=${encodeURIComponent(ref.artifactId)}&revision=${encodeURIComponent(ref.revisionId)}&fragment=${encodeURIComponent(ref.fragmentId)}`); }}>{say("打开来源材料", "Open source material")}</Button></li>)}</ul></details>}
            <details><summary>{say("依据与作者／模型候选边界", "Basis and author/model proposal boundary")}</summary><pre>{stringify(block.basis)}</pre>{block.planRef && <p>{say("精确计划身份", "Exact plan identity")}: {block.planRef.kind === "brief" ? `Brief ${block.planRef.versionId}` : `Design ${block.planRef.candidateId} · ${block.planRef.draftId}`} · {say("已采纳计划；不表示已执行", "adopted plan; does not indicate execution")}</p>}{block.reproductionReportId && <p>{say("精确复现报告身份", "Exact reproduction report identity")}: {block.reproductionReportId}</p>}{block.editOrigin && <p>{block.editOrigin.kind} · {block.editOrigin.baseDraftId} · {block.editOrigin.baseBlockDigest}</p>}</details>
          </article>)}
          <Button variant="quiet" disabled={busy || readOnly || isHistorical} onClick={() => { addBlock(section.id); }}>{say("在本章添加作者文字块", "Add an author text block")}</Button>
        </section>) : <p role="status">{say("稿件还没有章节。请先添加标题、摘要或其他适用章节。", "The manuscript has no sections yet. Add a title, abstract or another suitable section.")}</p>}

        {document.references.length > 0 && <section className="manuscript-bibliography-section" aria-label={say("稿件书目关联", "Manuscript bibliography links")}>
          <h2>{say("原文来源与书目对应", "Source materials and bibliography links")}</h2>
          <p>{say("每个稿件引用继续保留确切材料版本、片段和原文位置。请选择一条确切已采纳书目记录；这个对应关系只确认材料与书目的关系，不证明全文访问、论文内容或主张正确。", "Each manuscript citation keeps its exact material revision, fragment and quotation location. Select one exact adopted bibliography entry. This confirms the material-to-record link only; it does not establish full-text access, paper contents or support for a claim.")}</p>
          <div className="action-row">
            <Button variant="quiet" disabled={busy || readOnly || isHistorical || dirty} onClick={() => void loadBibliographyChoices()}>{bibliographyChoices ? say("刷新已采纳书目", "Refresh adopted bibliographies") : say("读取已采纳书目", "Load adopted bibliographies")}</Button>
            {bibliographyChoices && <Button disabled={busy || readOnly || isHistorical || dirty || bibliographySelectionTooLarge || !Object.keys(bibliographySelections).length || Object.values(bibliographySelections).some((selection) => !selection.reason.trim())} onClick={() => void previewBibliography()}>{say("预览所选对应", "Preview selected links")}</Button>}
            {(bibliographyPreview ?? Object.keys(bibliographySelections).length > 0) && <Button variant="quiet" disabled={busy} onClick={cancelBibliography}>{say("取消书目对应", "Cancel bibliography changes")}</Button>}
          </div>
          {dirty && <p role="status">{say("先保存或取消稿件中的未保存文字，再编辑书目对应。", "Save or discard unsaved manuscript text before changing bibliography links.")}</p>}
          {bibliographySelectionTooLarge && <p role="status">{say("所选对应说明超过本地请求大小限制。请缩短说明或分批预览。", "The selected correspondence notes exceed the local request limit. Shorten the notes or preview them in smaller batches.")}</p>}
          {bibliographyChoices && document.references.map((reference) => {
            const exactReference = bibliographyChoices.references.find((item) => item.referenceId === reference.id);
            const currentBinding = exactReference?.current;
            const selection = bibliographySelections[reference.id];
            const selectedRecord = selection ? bibliographyChoices.bibliographies.find((item) => item.artifactId === selection.bibliographyArtifactId && item.revisionId === selection.bibliographyRevisionId) : undefined;
            const selectedEntry = selectedRecord?.entries.find((item) => item.entry.id === selection?.entryId);
            const boundRecord = currentBinding ? bibliographyChoices.bibliographies.find((item) => item.artifactId === currentBinding.binding.artifactId && item.revisionId === currentBinding.binding.revisionId) : undefined;
            const boundEntry = boundRecord && currentBinding ? boundRecord.entries.find((item) => item.entry.id === currentBinding.binding.entryId) : undefined;
            const newerBibliography = currentBinding ? bibliographyChoices.bibliographies.find((item) => item.artifactId === currentBinding.binding.artifactId && item.current && item.revisionId !== currentBinding.binding.revisionId) : undefined;
            const citations = document.sections.flatMap((section) => section.blocks.flatMap((block) => block.citations)).filter((citation) => referenceForCitation?.(citation)?.id === reference.id);
            return <details className="manuscript-bibliography-reference" key={reference.id}>
              <summary>{reference.title ?? reference.sourceName} · {currentBinding ? say("已关联", "linked") : say("未关联", "unlinked")} · {citations.length} {say("条原文片段", "quoted passages")}</summary>
              <p>{say("稿件引用身份", "Manuscript reference")}: {reference.id} · {say("原文材料", "Source material")}: {reference.sourceName} · {oneLineRef(reference.sourceRef)} · {reference.sourceRef.digest}</p>
              {reference.accessScope && <p>{say("原文访问范围", "Source access scope")}: {reference.accessScope.providedScope ?? say("未说明", "not specified")} · {reference.accessScope.readState} · {say("已读／提供字符数", "read / supplied characters")}: {reference.accessScope.readCharacters ?? "?"} / {reference.accessScope.suppliedCharacters ?? "?"}{reference.accessScope.gaps.length ? ` · ${reference.accessScope.gaps.join("; ")}` : ""}</p>}
              {reference.missingFields.length > 0 && <p role="status">{say("当前书目字段缺失", "Current missing bibliography fields")}: {reference.missingFields.join(", ")}</p>}
              {currentBinding ? <section>
                <h4>{say("当前绑定（保持原书目版本）", "Current binding (keeps the selected bibliography revision)")}</h4>
                <p>{currentBinding.binding.artifactId}@{currentBinding.binding.revisionId} · {say("条目", "entry")} {currentBinding.binding.entryId} · {say("条目摘要", "entry digest")} {currentBinding.binding.entryDigest} · {say("书目采纳回执", "bibliography adoption receipt")} {currentBinding.binding.adoptionReceiptId}</p>
                <p>{say("确认说明", "Confirmation reason")}: {currentBinding.binding.confirmationReason}</p>
                <BibliographyProjectionFacts projection={currentBinding.projection} en={en} />
                {boundEntry?.conflicts.length ? <div role="status"><strong>{say("当前绑定条目仍有书目冲突", "The currently bound entry still has bibliography conflicts")}</strong><ul>{boundEntry.conflicts.map((conflict, index) => <li key={`${conflict.kind}:${conflict.key}:${index}`}>{conflict.kind} · {conflict.key} · {conflict.entryIds.join(", ")}</li>)}</ul></div> : null}
                <Button variant="quiet" disabled={busy || dirty || readOnly} onClick={() => { onNavigate(`/project/materials?artifact=${encodeURIComponent(currentBinding.binding.artifactId)}&revision=${encodeURIComponent(currentBinding.binding.revisionId)}`); }}>{say("在材料中打开确切书目版本", "Open the exact bibliography revision in Materials")}</Button>
                {newerBibliography && <p role="status"><strong>{say("发现较新的已采纳书目版本", "A newer adopted bibliography revision is available")}: {newerBibliography.title} · {newerBibliography.artifactId}@{newerBibliography.revisionId} · {say("回执", "receipt")} {newerBibliography.receiptId}.</strong> {say("这是书目元数据更新；原文材料版本、访问范围、引文和定位保持不变。请选择该版本中的确切条目并预览，再通过稿件 Review 采纳。", "This updates bibliography metadata only. The source material revision, access scope, quotation and location stay unchanged. Select an exact entry from this revision, preview it and adopt through manuscript Review.")} <Button variant="quiet" disabled={busy || dirty || readOnly} onClick={() => { onNavigate(`/project/materials?artifact=${encodeURIComponent(newerBibliography.artifactId)}&revision=${encodeURIComponent(newerBibliography.revisionId)}`); }}>{say("打开较新书目版本", "Open newer bibliography revision")}</Button></p>}
              </section> : <p role="status">{say("尚未绑定书目条目；原文引用和位置保持有效。", "No bibliography entry is linked yet. The source citation and location remain intact.")}</p>}
              <details>
                <summary>{say("本稿实际引用的原文片段", "Quoted passages used in this manuscript")} ({citations.length})</summary>
                {citations.length ? <ol>{citations.map((citation, index) => <li key={`${citation.sourceKey}:${citation.start}:${index}`}><blockquote>{citation.quote}</blockquote><p>{say("材料位置", "Material location")}: {citation.start}–{citation.end} · {stringify(citation.locator)} · {say("稿件位置", "Manuscript location")}: {citation.manuscriptLocation.sectionId} / {citation.manuscriptLocation.blockId} · {citation.manuscriptLocation.offset}</p></li>)}</ol> : <p>{say("未找到可显示的引文片段。", "No quoted passage is available to display.")}</p>}
              </details>
              {exactReference ? <>
                <label>{say("选择确切的已采纳书目条目", "Choose an exact adopted bibliography entry")}
                  <select aria-label={say(`为 ${reference.sourceName} 选择书目条目`, `Choose bibliography entry for ${reference.sourceName}`)} disabled={busy || readOnly || isHistorical || dirty} value={selection ? `${selection.bibliographyArtifactId}\u001f${selection.bibliographyRevisionId}\u001f${selection.entryId}` : ""} onChange={(event) => {
                    const [bibliographyArtifactId, bibliographyRevisionId, entryId] = event.target.value.split("\u001f");
                    setBibliographyPreview(undefined);
                    if (!bibliographyArtifactId || !bibliographyRevisionId || !entryId) { setBibliographySelections((current) => Object.fromEntries(Object.entries(current).filter(([referenceId]) => referenceId !== reference.id))); return; }
                    setBibliographySelections((current) => ({ ...current, [reference.id]: { referenceId: reference.id, bibliographyArtifactId, bibliographyRevisionId, entryId, reason: "" } }));
                  }}>
                    <option value="">{say("选择记录；不会自动匹配", "Choose a record; no automatic match is made")}</option>
                    {bibliographyChoices.bibliographies.map((bibliography) => <optgroup key={`${bibliography.artifactId}:${bibliography.revisionId}`} label={`${bibliography.title} · ${bibliography.artifactId}@${bibliography.revisionId} · ${say("书目采纳回执", "adoption receipt")} ${bibliography.receiptId}${bibliography.current ? ` · ${say("当前", "current")}` : ` · ${say("历史版本", "historical revision")}`} `}>
                      {bibliography.entries.map(({ entry }) => <option key={`${bibliography.artifactId}:${bibliography.revisionId}:${entry.id}`} value={`${bibliography.artifactId}\u001f${bibliography.revisionId}\u001f${entry.id}`}>{bibliographyEntryLabel(entry)}</option>)}
                    </optgroup>)}
                  </select>
                </label>
                {selectedRecord && selectedEntry && <article className="manuscript-bibliography-entry-preview">
                  <h4>{selectedEntry.entry.title ?? say("题名缺失", "Title missing")}</h4>
                  <p>{say("作者（原始字段）", "Authors (raw field)")}: {rawBibliographyField(selectedEntry.entry.fields, ["author", "AUTHOR", "AU", "A1", "creator"]) ?? say("缺失", "missing")} · {say("日期（原始字段）", "Date (raw field)")}: {rawBibliographyField(selectedEntry.entry.fields, ["date", "issued", "year", "PY", "Y1"]) ?? say("缺失", "missing")} · DOI: {selectedEntry.entry.doi ?? rawBibliographyField(selectedEntry.entry.fields, ["DOI", "doi", "DO"]) ?? say("缺失", "missing")}</p>
                  <p>{say("条目身份", "Entry identity")}: {selectedEntry.entry.id} · {selectedEntry.entry.contentDigest} · {say("citekey", "citekey")}: {selectedEntry.entry.citekey} · {selectedEntry.entry.entryType} · {selectedEntry.entry.format}</p>
                  <details><summary>{say("查看原始条目与字段", "Inspect original entry and fields")}</summary><pre>{stringify({ original: selectedEntry.entry.original, originalContext: selectedEntry.entry.originalContext, fields: selectedEntry.entry.fields })}</pre></details>
                  {selectedEntry.conflicts.length > 0 && <div role="status"><strong>{say("此记录存在书目冲突，选择不会解决冲突", "This record has bibliography conflicts; selecting it does not resolve them")}</strong><ul>{selectedEntry.conflicts.map((conflict, index) => <li key={`${conflict.kind}:${conflict.key}:${index}`}>{conflict.kind} · {conflict.key} · {conflict.entryIds.join(", ")}</li>)}</ul></div>}
                  <Button variant="quiet" disabled={busy || dirty || readOnly} onClick={() => { onNavigate(`/project/materials?artifact=${encodeURIComponent(selectedRecord.artifactId)}&revision=${encodeURIComponent(selectedRecord.revisionId)}`); }}>{say("在材料中打开此书目版本", "Open this bibliography revision in Materials")}</Button>
                </article>}
                {selection && <label>{say("说明为何这是同一文献的原文来源", "Explain why this entry corresponds to the cited source")}<textarea aria-label={say(`书目对应说明 ${reference.sourceName}`, `Bibliography link reason ${reference.sourceName}`)} rows={2} maxLength={2048} disabled={busy || readOnly || isHistorical || dirty} value={selection.reason} onChange={(event) => { setBibliographyPreview(undefined); setBibliographySelections((current) => ({ ...current, [reference.id]: { ...selection, reason: event.target.value } })); }} /></label>}
              </> : <p role="status">{say("当前稿件引用已无法在这份草稿中确认。重新读取稿件后再操作。", "This manuscript reference is not available in the choice list. Reload the manuscript before changing it.")}</p>}
            </details>;
          })}
          {bibliographyChoices && !bibliographyChoices.bibliographies.length && <p role="status">{say("没有可选的已采纳书目版本。候选书目仍须先通过现有材料 Review 流程采纳。", "No adopted bibliography version is available. Bibliography candidates must first be adopted through the existing material Review flow.")} <Button variant="quiet" disabled={busy || dirty || readOnly} onClick={() => { onNavigate("/project/materials"); }}>{say("打开材料管理", "Open Materials")}</Button></p>}
          {bibliographyPreview && <section className="manuscript-bibliography-diff">
            <h3>{say("对应关系变更预览", "Preview bibliography link changes")}</h3>
            <p>{say("预览摘要", "Preview digest")}: {bibliographyPreview.previewHash} · {say("所选引用", "Selected references")}: {bibliographyPreview.diff.length}</p>
            {bibliographyPreview.diff.map((item) => <article key={item.referenceId}>
              <h4>{item.referenceId} · {oneLineRef(item.sourceRef)} · {item.sourceRef.digest}</h4>
              <p>{say("对应依据", "Confirmation reason")}: {item.reason}</p>
              <div className="manuscript-diff-columns">
                <section><h5>{say("旧对应", "Previous link")}</h5>{item.before ? <><p>{item.before.binding.artifactId}@{item.before.binding.revisionId} · {item.before.binding.entryId} · {item.before.binding.adoptionReceiptId}</p><BibliographyProjectionFacts projection={item.before.projection} en={en} /></> : <p>{say("未绑定", "Unlinked")}</p>}</section>
                <section><h5>{say("所选新对应", "Selected link")}</h5><p>{item.after.binding.artifactId}@{item.after.binding.revisionId} · {item.after.binding.entryId} · {item.after.binding.adoptionReceiptId}</p><BibliographyProjectionFacts projection={item.after.projection} en={en} /></section>
              </div>
            </article>)}
            <p>{say("这是书目元数据更新；原文材料版本、访问范围、引文和定位、作者正文、Results、图形与意见关系保持。保存将产生新的稿件草稿，随后在 Review 检查并决定是否采纳。", "This is a bibliography metadata update. The source material revision, access scope, quotations and locations, author text, Results, figures and opinion links stay unchanged. Saving creates a manuscript draft for Review.")}</p>
            <Button disabled={busy || readOnly || isHistorical || dirty || bibliographySelectionTooLarge} onClick={() => void saveBibliography()}>{say("保存所选对应为稿件草稿", "Save selected links as a manuscript draft")}</Button>
          </section>}
        </section>}

        <section className="manuscript-preview-panel">
          <div className="task-heading"><h2>{say("完整稿件预览", "Full manuscript preview")}</h2><div className="action-row"><Button variant="quiet" aria-pressed={previewMode === "rendered"} onClick={() => { setPreviewMode("rendered"); }}>{say("阅读视图", "Reading view")}</Button><Button variant="quiet" aria-pressed={previewMode === "source"} onClick={() => { setPreviewMode("source"); }}>Markdown</Button></div></div>
          {dirty && <p role="status">{say("当前是本地编辑预览；保存后会由 Kernel 重新投影引文与数值。", "This preview reflects local edits. The Kernel will re-project citations and numbers after saving.")}</p>}
          {unsavedBlockDiffs.length > 0 && <details className="manuscript-revision-compare" open><summary>{say("对照未保存作者文字与已保存稿件", "Compare unsaved author text with the saved draft")} ({unsavedBlockDiffs.length})</summary>{unsavedBlockDiffs.map(({ sectionTitle, block, saved }) => <article key={block.id}><h4>{sectionTitle} · {block.id}</h4><div className="manuscript-diff-columns"><section><h5>{say("已保存版本", "Saved version")}</h5><pre>{saved.text}</pre></section><section><h5>{say("当前本地编辑", "Current local edit")}</h5><pre>{block.text}</pre></section></div></article>)}</details>}
          {previewMode === "rendered" ? <ManuscriptMarkdownPreview markdown={currentMarkdown} en={en} figureAssets={currentFigureAssets} /> : <pre className="manuscript-markdown-source">{currentMarkdown}</pre>}
        </section>

        <section className="manuscript-review-section">
          <h2>{say("来源变化与逐块复核", "Source changes and block review")}</h2>
          {versionStatus.length ? <ul className="manuscript-source-status">{versionStatus.map((state, i) => <li key={`${state.key}:${i}`}><strong>{state.key.startsWith("author_matrix:") ? say("作者证据矩阵", "Author evidence matrix") : sourceKindLabel(state.kind, en)} · {sourceStateLabel(state.state, en)}</strong><p>{say("来源身份", "Source identity")}: {state.key}</p><p>{state.key.startsWith("author_matrix:") ? state.state === "changed" ? say("所用证据或书目关系需作者复核；原文和正文保持。", "Selected evidence or bibliography links need author review; excerpts and author text remain unchanged.") : state.state === "newer_available" ? say("有较新采纳版本；请在相应段落中明确选择新行和摘录。", "A newer adopted revision exists; explicitly select new rows and excerpts in the affected paragraph.") : state.state === "unavailable" ? say("确切作者矩阵或其证据不可访问。", "The exact author matrix or its evidence is unavailable.") : say("所选矩阵关系为当前版本。", "The selected matrix relationship is current.") : state.reason}</p><p>{say("稿件所用版本", "Version used by manuscript")}: {state.selectedRevisionId} · {say("当前可用／已采纳版本", "Current available/adopted version")}: {state.currentRevisionId ?? (state.kind === "reproduction" && state.state === "changed" ? say("尚未明确选择替代报告", "replacement report not selected") : say("不可用", "unavailable"))}</p><p>{say("直接依赖块", "Directly dependent blocks")}: {state.blockIds.length ? state.blockIds.join(", ") : say("没有正文块", "no body blocks")}</p></li>)}</ul> : <p>{say("当前稿件没有需要复核的直接依赖变更。", "No direct source changes need review for this manuscript.")}</p>}
          <Button variant="quiet" disabled={busy || readOnly || isHistorical} onClick={() => void checkUpdates()}>{say("检查直接来源变化", "Check direct source changes")}</Button>
          {updateCheck && <div className="manuscript-update-preview">
            <h3>{say("更新前预览：仅选择直接受影响的块", "Update preview: choose only directly affected blocks")}</h3>
            <p>{say("预览摘要", "Preview digest")}: {updateCheck.previewHash} · {say("受影响块", "Affected blocks")}: {updateCheck.affectedBlockIds.length} · {say("摘要需要复核", "Abstract needs review")}: {updateCheck.summaryAffected ? say("是", "yes") : say("否", "no")}</p>
            {updateCheck.sourceChanges.map((change) => <section className="manuscript-source-diff" key={change.sourceKey}>
              <h4>{change.kind} · {change.oldRevisionId} → {change.newRevisionId} · {change.state}</h4><p>{change.reason}</p>
              {change.candidateIssues?.length ? <ul role="status">{change.candidateIssues.map(issue => <li key={issue.reportId}>{issue.reportId} · {issue.status === "not_adopted" ? say("尚未正式采纳，不能用于更新", "Not adopted; unavailable for update") : say("依据无法核验", "Evidence cannot be verified")} · {issue.reason}</li>)}</ul> : null}
              {Boolean(change.unresolvedReportCount) && <p role="status">{say("另有报告无法确认与本稿的关系；此检查不证明全部报告均已覆盖。", "Some report relationships could not be established; this check does not establish complete coverage.")} {change.unresolvedReportCount}</p>}
              {change.candidates?.length ? <details><summary>{say("候选报告与确切目标关系", "Candidate report and exact target relationships")}</summary><ul>{change.candidates.map(candidate => <li key={candidate.reportId}>{candidate.reportId} · {candidate.contractId} · {candidate.groupId} · {candidate.relation}<p>{candidate.reason}</p><p>{candidate.targetIds.join(", ")}</p></li>)}</ul></details> : null}
              {change.reproductionComparison && <section aria-label={say("复现报告三方对照", "Reproduction report three-way comparison")}>
                <p>{change.reproductionComparison.reason}</p>
                <div className="manuscript-diff-columns">{(["old", "new"] as const).map(side => { const report = change.reproductionComparison?.[side]; return report ? <section key={side}><h5>{side === "old" ? say("原报告基线", "Original report baseline") : say("拟选新报告", "Selected replacement report")}</h5><p>{report.reportId} · {report.contractId} · {report.groupId} · {report.receiptId}</p><p>{report.runId} · {report.timing} · {report.executionStatus}</p><details><summary>{say("报告原文与来源", "Report text and source")}</summary><pre>{report.markdown}</pre><pre>{stringify(report.sourceRef)}</pre></details></section> : null; })}</div>
                {change.reproductionComparison.targets.map(target => <details key={target.targetId}><summary>{target.targetId} · {target.relation} · {target.changedFields.join(", ")}</summary><div className="manuscript-diff-columns"><section><h5>{say("旧目标、规则、方向与实际比较", "Previous target, rules, direction and actual comparison")}</h5><pre>{stringify(target.old)}</pre></section><section><h5>{say("新目标、规则、方向与实际比较", "New target, rules, direction and actual comparison")}</h5><pre>{stringify(target.new)}</pre></section></div></details>)}
                {change.blocks.some(row => row.reproductionConflict?.authorEdited) && <label>{say("复现作者文字处理", "Handle author-edited reproduction text")}<select aria-label={say("复现作者文字处理", "Handle author-edited reproduction text")} value={reproductionResolution} onChange={event => { setReproductionResolution(event.target.value as "" | "keep" | "replace"); }}><option value="">{say("请选择冲突处理", "Choose a conflict resolution")}</option><option value="keep">{say("保留作者文字，标为待校准作者解释", "Keep author text as author interpretation needing calibration")}</option><option value="replace">{say("明确替换为新报告原文", "Explicitly replace with the new report text")}</option></select></label>}
                {change.reproductionComparison.relation === "uncertain" && <label><input type="checkbox" checked={confirmReproductionRelation} onChange={event => { setConfirmReproductionRelation(event.target.checked); }} />{say("关系尚不明确；我确认采用这个确切报告并人工复核目标对应", "The relationship is uncertain; I choose this exact report and will review the target mapping")}</label>}
              </section>}
              {change.blocks.map((row) => <details key={row.blockId} open={row.resultConflict?.authorEdited || row.oldFigure ? true : undefined}><summary>{row.blockId} · {row.changedFields.join(", ")}{row.figureChangedFields?.length ? ` · ${say("图形变化", "figure changes")}: ${row.figureChangedFields.join(", ")}` : ""}</summary>
                {row.oldFigure !== undefined && <div className="manuscript-diff-columns"><FigureUpdateFacts value={row.oldFigure} en={en} title={say("旧图形版本（保留）", "Previous figure revision (retained)")} /><FigureUpdateFacts value={row.newFigure} en={en} title={say("新图形投影（待选择）", "New figure projection (pending selection)")} /></div>}
                {row.oldFigure && row.newFigure?.sources && (() => {
                  const oldGroups = row.oldFigure.groups, newGroups = row.newFigure.groups;
                  const contains = (groups: typeof oldGroups, identity: typeof oldGroups[number]["identity"]) => groups.some(group => JSON.stringify(group.identity) === JSON.stringify(identity));
                  const hidden = oldGroups.filter(group => !contains(newGroups, group.identity)), shown = newGroups.filter(group => !contains(oldGroups, group.identity));
                  return <section aria-label={say("图形展示范围变化", "Figure display scope changes")}>
                    <p>{say("隐藏的组", "Hidden groups")}: {hidden.map(group => group.label).join("、") || say("无", "none")}</p>
                    <p>{say("新增显示的组", "Newly shown groups")}: {shown.map(group => group.label).join("、") || say("无", "none")}</p>
                    {oldGroups.some(group => contains(newGroups, group.identity)) && <p>{row.figureChangedFields?.includes("values") ? say("相同组和来源侧的原始均值或有效 n 有变化。", "A raw mean or effective n changed for a matching group and source side.") : say("相同组和来源侧的原始均值与有效 n 没有变化。", "Raw means and effective n are unchanged for matching groups and source sides.")}</p>}
                  </section>;
                })()}
                {row.oldBlock.kind === "figure" && row.newFigure?.sources && <section aria-label={say("稿件图注选择", "Manuscript caption choice")} data-block-id={row.blockId}>
                  <p>{say("稿件当前图注", "Current manuscript caption")}: {row.oldBlock.figureCaption}</p>
                  <p>{say("新图建议图注", "New figure suggested caption")}: {row.newFigure.caption}</p>
                  {updateBlockIds.includes(row.blockId) && <label>{say("稿件图注处理", "Manuscript caption choice")} · {row.blockId}<select aria-label={`${say("稿件图注处理", "Manuscript caption choice")} · ${row.blockId}`} value={figureCaptionChoices[row.blockId] ?? ""} onChange={event => {
                    const resolution = event.target.value;
                    if (resolution === "keep" || resolution === "replace") setFigureCaptionChoices(current => ({ ...current, [row.blockId]: resolution }));
                  }}><option value="" disabled>{say("请选择图注", "Choose a caption")}</option><option value="keep">{say("保留稿件当前图注", "Keep current manuscript caption")}</option><option value="replace">{say("采用新图建议图注", "Use the new figure's suggested caption")}</option></select></label>}
                  <p>{say("稿件当前替代文本", "Current manuscript alternative text")}: {row.oldBlock.figureAltText}</p>
                  <p>{say("新图建议替代文本", "New figure suggested alternative text")}: {row.newFigure.altText}</p>
                  {updateBlockIds.includes(row.blockId) && <label>{say("更新后的稿件替代文本", "Updated manuscript alternative text")} · {row.blockId}<textarea aria-label={`${say("更新后的稿件替代文本", "Updated manuscript alternative text")} · ${row.blockId}`} rows={3} value={figureAltTexts[row.blockId] ?? row.oldBlock.figureAltText ?? ""} onChange={event => { setFigureAltTexts(current => ({ ...current, [row.blockId]: event.target.value })); }} /></label>}
                </section>}
                {row.resultConflict ? <div className="manuscript-diff-columns manuscript-three-way-diff" aria-label={say("Results 文字三方对照", "Three-way Results text comparison")} data-testid="manuscript-result-conflict">
                  <section data-testid="manuscript-result-conflict-original"><h5>{say("旧 Results 原句", "Original sentence in previous Results")}</h5><p>{change.oldRevisionId}</p><pre>{row.resultConflict.originalText}</pre></section>
                  <section data-testid="manuscript-result-conflict-current"><h5>{say("整稿现句", "Current manuscript sentence")}</h5><pre>{row.resultConflict.currentText}</pre>{row.oldAuthorStatement && <ManuscriptAuthorStatementFacts statement={row.oldAuthorStatement} en={en} />}</section>
                  <section data-testid="manuscript-result-conflict-proposed"><h5>{row.newAuthorStatement?.review ? say("新 Results 已复核原句", "Reviewed sentence in new Results") : say("新 Results 原句", "Sentence in new Results")}</h5><p>{change.newRevisionId}</p><pre>{row.resultConflict.proposedText}</pre>{row.newAuthorStatement && <ManuscriptAuthorStatementFacts statement={row.newAuthorStatement} en={en} />}</section>
                </div> : <div className="manuscript-diff-columns"><section><h5>{say("原稿块（保留）", "Previous block (retained)")}</h5>{row.oldBlock.kind === "figure" ? <><p>{row.oldBlock.figureRef?.artifactId}@{row.oldBlock.figureRef?.revisionId}</p>{!row.newFigure?.sources && <p>{say("图注", "Caption")}: {row.oldBlock.figureCaption}</p>}<p>{say("替代文本", "Alternative text")}: {row.oldBlock.figureAltText}</p><p>{say("作者解释（保留作者身份）", "Author explanation (retains author attribution)")}: {row.oldBlock.figureAuthorExplanation}</p></> : <pre>{row.oldBlock.text}</pre>}<p>{row.oldBlock.basis} · {row.oldBlock.updateStatus}</p></section>{isUnsafeSourceUpdate(row.changedFields) ? <p role="status">{say("无法在新版本中唯一定位原引文。稿件保留原引文与旧版本依据；此块只需人工复核，不提供替换内容。", "The original citation cannot be uniquely located in the newer revision. The manuscript keeps its citation and old-version basis; review this block manually. No replacement is offered.")}</p> : <section><h5>{say("新来源投影", "New source projection")}</h5>{row.newBlock.kind === "figure" ? <><p>{row.newBlock.figureRef?.artifactId}@{row.newBlock.figureRef?.revisionId}</p>{!row.newFigure?.sources && <p>{say("图注", "Caption")}: {row.newBlock.figureCaption}</p>}<p>{say("替代文本", "Alternative text")}: {row.newBlock.figureAltText}</p><p>{say("作者解释（保留作者身份）", "Author explanation (retains author attribution)")}: {row.newBlock.figureAuthorExplanation}</p></> : <pre>{row.newBlock.text}</pre>}<p>{row.newBlock.basis} · {row.newBlock.updateStatus}</p></section>}</div>}
              </details>)}
            </section>)}
            {updateCheck.sourceChanges.some(change => change.blocks.some(row => updateBlockIds.includes(row.blockId) && row.resultConflict?.authorEdited)) && (() => {
              const statement = updateCheck.sourceChanges.flatMap(change => change.blocks).find(row => updateBlockIds.includes(row.blockId) && row.oldBlock.sourceBlockId === "descriptive-interpretation" && row.resultConflict?.authorEdited);
              const label = statement ? say("作者说明冲突处理", "Resolve author statement conflict") : say("回归结果作者文字处理", "Handle author-edited regression results");
              return <><label>{label}<select aria-label={label} value={resultResolution} onChange={event => { setResultResolution(event.target.value as "" | "keep" | "replace"); }}><option value="">{say("请选择冲突处理", "Choose a conflict resolution")}</option><option value="keep">{statement ? say("保留整稿现句和原来源，标为待复核", "Keep the manuscript sentence and its original source, marked for review") : say("保留作者文字，明确标为待校准", "Keep author text, explicitly marked for calibration")}</option><option value="replace">{statement?.newAuthorStatement?.review ? say("采用新 Results 已复核的原句", "Use the reviewed sentence from the new Results") : statement ? say("采用新 Results 原句", "Use the sentence from the new Results") : say("明确替换为所选新结果的原文", "Explicitly replace with the selected new result text")}</option></select></label>
                {statement?.resultConflict && resultResolution && <section aria-label={say("所选作者说明预览", "Selected author statement preview")} data-testid="manuscript-result-conflict-decision-preview">
                  <h4>{resultResolution === "keep" ? say("拟保留的整稿现句", "Manuscript sentence to keep") : say("拟采用的新句", "New sentence to use")}</h4>
                  <pre>{resultResolution === "keep" ? statement.resultConflict.currentText : statement.resultConflict.proposedText}</pre>
                  {resultResolution === "keep" && statement.oldAuthorStatement && <ManuscriptAuthorStatementFacts statement={statement.oldAuthorStatement} en={en} pendingEdit />}
                  {resultResolution === "replace" && statement.newAuthorStatement && <ManuscriptAuthorStatementFacts statement={statement.newAuthorStatement} en={en} />}
                </section>}
              </>;
            })()}
            <fieldset disabled={busy || readOnly || isHistorical} aria-label={say("选择局部更新范围", "Select local update scope")}><legend>{say("选择更新块", "Select blocks to update")}</legend>
              {allBlocks.filter((block) => availableUpdateBlockIds.includes(block.id)).map((block) => <label key={block.id}><input type="checkbox" checked={updateBlockIds.includes(block.id)} onChange={(event) => { toggleUpdateBlock(block.id, event.target.checked); }} />{view.authorStatements.some(statement => statement.blockId === block.id) ? say("作者说明", "Author statement") : block.sectionTitle} · {block.id} · {displayedStatus(block)}</label>)}
              {!availableUpdateBlockIds.length && <p>{say("没有受影响块。", "No affected blocks.")}</p>}
            </fieldset>
            {sourceGroups("update")}
            {updateSources.reproduction?.candidateId && <Button disabled={busy || readOnly || isHistorical} onClick={() => void checkUpdates(updateSources.reproduction?.candidateId ?? undefined)}>{say("预览所选复现报告变化", "Preview selected reproduction report changes")}</Button>}
            <p>{say("更新会生成另一个可编辑稿件草稿。未选择的块和来源不会被替换。", "Updating creates another editable draft. Unselected blocks and sources are preserved.")}</p>
            <Button disabled={busy || readOnly || isHistorical || selectedComparisonRows.some(row => !figureCaptionChoices[row.blockId] || !(figureAltTexts[row.blockId] ?? row.oldBlock.figureAltText ?? "").trim()) || updateCheck.sourceChanges.some(change => change.blocks.some(row => updateBlockIds.includes(row.blockId) && row.resultConflict?.authorEdited) && !resultResolution) || (!updateBlockIds.length && !updateRevisionEvidence.length) || (!Object.values(updateSources).some(Boolean) && !updateRevisionEvidence.length) || Boolean(updateSources.reproduction && !updateCheck.sourceChanges.some(change => change.reproductionComparison?.new.reportId === updateSources.reproduction?.candidateId)) || updateCheck.sourceChanges.some(change => change.blocks.some(row => row.reproductionConflict?.authorEdited) && !reproductionResolution || change.reproductionComparison?.relation === "uncertain" && !confirmReproductionRelation)} onClick={() => void updateSourcesNow()}>{say("只更新所选块／凭据", "Update selected blocks/evidence only")}</Button>
            <Button variant="quiet" disabled={busy} onClick={() => { setUpdateCheck(undefined); setUpdateSources({}); setUpdateBlockIds([]); setResultResolution(""); setReproductionResolution(""); setConfirmReproductionRelation(false); setFigureCaptionChoices({}); setFigureAltTexts({}); }}>{say("取消来源更新", "Cancel source update")}</Button>
          </div>}
          <label>{say("采纳理由", "Adoption reason")}<textarea aria-label={say("采纳理由", "Adoption reason")} rows={2} value={adoptionReason} disabled={busy || readOnly || isHistorical} onChange={(event) => { setAdoptionReason(event.target.value); }} /></label>
          <p>{say("正式采纳前会生成可检查的 Review。数字绑定待校准、来源不可用或引用缺失时，稿件会保留相应状态。", "Formal adoption opens an inspectable Review. Numeric bindings needing calibration, unavailable sources and missing citations keep their explicit status.")}</p>
          <Button disabled={busy || readOnly || isHistorical || dirty || Boolean(view.pendingReview)} onClick={() => void prepareAdoption()}>{say("准备正式采纳 Review", "Prepare adoption Review")}</Button>
          {compareBlocks.length > 0 && <details className="manuscript-revision-compare"><summary>{isHistorical ? say("比较当前稿与所选历史稿", "Compare current and selected historical drafts") : say("查看更新前后差异", "Compare before and after update")} ({compareBlocks.length})</summary>{compareBlocks.map(({ sectionTitle, block, prior }) => <article key={block.id}><h4>{sectionTitle} · {block.id}</h4><div className="manuscript-diff-columns"><section><h5>{isHistorical ? say("当前草稿", "Current draft") : say("更新前", "Before")}</h5><pre>{prior.text}</pre></section><section><h5>{isHistorical ? say("所选历史草稿", "Selected historical draft") : say("更新后", "After")}</h5><pre>{block.text}</pre></section></div></article>)}</details>}
        </section>

        <section className="manuscript-writing-section">
          <h2>{say("按选定范围生成写作候选", "Generate a writing proposal for selected content")}</h2>
          <p>{say("仅你选择的写作块、只读正文上下文和再次勾选的直接来源会进入本次任务候选。此处确认后仍不会立即外发；创建 Run 前，你还要在任务面板检查并单独批准外发范围、Grant 和预算。", "Only the writing blocks, read-only body context and direct sources you check again enter this task proposal. Confirming here does not send anything. Before creating a Run, review and separately approve outbound scope, Grant and budget in the task panel.")}</p>
          <fieldset disabled={busy || readOnly || isHistorical}><legend>{say("写作范围", "Writing scope")}</legend>
            {allBlocks.length ? allBlocks.map((block) => <label key={block.id}><input type="checkbox" checked={writeBlockIds.includes(block.id)} onChange={(event) => { setWriteScopeConfirmed(false); setWriteBlockIds((old) => event.target.checked ? [...new Set([...old, block.id])] : old.filter((id) => id !== block.id)); }} />{block.sectionTitle} · {block.id} · {displayedStatus(block)}</label>) : <p>{say("请先保存章节或作者文字块。", "Save a section or author text block first.")}</p>}
          </fieldset>
          <fieldset disabled={busy || readOnly || isHistorical}><legend>{say("明确选择只读正文上下文", "Select read-only current-body context")}</legend>
            <p>{say("上下文不会被改写；仅所选的内容块会进入本次写作输出。未勾选章节不会发送。", "Context blocks are read-only. Only selected writing-scope blocks can be changed; unchecked sections are not sent.")}</p>
            {allBlocks.filter((block) => !writeBlockIds.includes(block.id)).map((block) => <label key={block.id}><input type="checkbox" checked={writeContextBlockIds.includes(block.id)} onChange={(event) => { setWriteScopeConfirmed(false); setWriteContextBlockIds((old) => event.target.checked ? [...new Set([...old, block.id])] : old.filter((id) => id !== block.id)); }} />{block.sectionTitle} · {block.id} · {displayedStatus(block)}</label>)}
            {!allBlocks.some((block) => !writeBlockIds.includes(block.id)) && <p>{say("没有额外的上下文块。", "No additional context blocks.")}</p>}
          </fieldset>
          <label>{say("候选类型", "Proposal type")}<select value={writeEditKind} disabled={busy || readOnly || isHistorical} onChange={(event) => { setWriteScopeConfirmed(false); setWriteEditKind(event.target.value as typeof writeEditKind); }}><option value="expression">{say("只改表达", "Expression only")}</option><option value="restructure">{say("重组论证", "Restructure argument")}</option><option value="interpretation">{say("新增解释候选", "Add interpretation proposal")}</option><option value="analysis_suggestion">{say("分析建议候选", "Analysis suggestion")}</option></select></label>
          <label>{say("本次写作说明", "Writing instruction for this run")}<textarea aria-label={say("本次写作说明", "Writing instruction for this run")} rows={3} value={writeInstruction} disabled={busy || readOnly || isHistorical} onChange={(event) => { setWriteScopeConfirmed(false); setWriteInstruction(event.target.value); }} /></label>
          {writeBlockIds.length > 0 && <details open><summary>{say("明确选择的精确来源与真实 Results", "Explicit source revisions and real Results")}</summary>
            {directRefs.sourceRefs.map((ref) => { const key = `${ref.artifactId}\u001f${ref.revisionId}\u001f${ref.fragmentId}`; return <label key={key}><input type="checkbox" checked={writeSourceKeys.includes(key)} onChange={(event) => { setWriteScopeConfirmed(false); setWriteSourceKeys((old) => event.target.checked ? [...new Set([...old, key])] : old.filter((item) => item !== key)); }} />{oneLineRef(ref)} · {ref.digest}</label>; })}
            {directRefs.resultRefs.map((ref) => { const key = JSON.stringify(ref); return <label key={key}><input type="checkbox" checked={writeResultKeys.includes(key)} onChange={(event) => { setWriteScopeConfirmed(false); setWriteResultKeys((old) => event.target.checked ? [...new Set([...old, key])] : old.filter((item) => item !== key)); }} />{ref.runId} · {ref.jobAttemptId} · {ref.output.candidateId} · {ref.output.digest}</label>; })}
            {!directRefs.sourceRefs.length && !directRefs.resultRefs.length && <p>{say("所选块没有直接材料或数值来源；不会为其伪造引文。", "Selected blocks have no direct material or numeric sources; no citations will be invented.")}</p>}
          </details>}
          <p>{say("创建运行后仍需在研究任务中检查来源范围、外发确认、Grant、预算和受限工具权限。候选保存为独立草稿，不直接采纳。", "After creating the run, inspect source scope, outbound confirmation, Grant, budget and restricted tool permissions in Research tasks. A returned proposal is saved as a separate draft and is not adopted automatically.")}</p>
          <label><input type="checkbox" checked={writeScopeConfirmed} disabled={busy || readOnly || isHistorical || !writeBlockIds.length || !writeInstruction.trim()} onChange={(event) => { setWriteScopeConfirmed(event.target.checked); }} />{say("我确认以上精确块、上下文和来源用于本次候选任务。创建 Run 前仍会单独审阅外发授权。", "I confirm these exact blocks, context and sources for this proposal task. Outbound authorization will be reviewed separately before creating a Run.")}</label>
          <Button disabled={busy || readOnly || isHistorical || !writeScopeConfirmed || !writeBlockIds.length || !writeInstruction.trim()} onClick={() => void launchWriting()}>{say("检查任务范围并继续", "Review task scope and continue")}</Button>
        </section>

        <section className="manuscript-handoff-section">
          <h2>{say("已采纳稿件的本地交接", "Local handoff from an adopted manuscript")}</h2>
          <p>{say("交接从确切已采纳的稿件版本开始。来源索引记录每条引用对应的书目版本、条目、投影字段与采纳依据；书目原始材料、代码和运行候选只有在这里明确选中后才加入。", "The handoff starts from an exact adopted manuscript revision. Its source index records the bibliography revision, entry, projected fields and adoption basis for each citation. Raw bibliography files, code and run candidates are attached only when explicitly selected here.")}</p>
          <div className="action-row"><Button variant="quiet" disabled={busy || dirty} onClick={() => void historyForHandoff()}>{say("读取已采纳版本", "Load adopted revisions")}</Button></div>
          {history.length > 0 && <>
            <label>{say("选择稿件采纳版本", "Choose adopted manuscript revision")}<select aria-label={say("选择稿件采纳版本", "Choose adopted manuscript revision")} value={handoffRevision} disabled={busy} onChange={(event) => { clearDeliveryPreview(); setHandoffRevision(event.target.value); setTrackedExport(undefined); setDeliveryFigureObservations(undefined); setDeliveryReportIds([]); setDeliveryReports([]); setSelectedHandoffChoices([]); }}><option value="">{say("请选择确切版本", "Choose an exact revision")}</option>{history.map((item) => <option key={item.draftId} value={item.draftId}>{item.title} · v{item.version}</option>)}</select></label>
            {!revisionRound && history.length > 1 && <TrackedManuscriptOptions versions={history} targetRevisionId={selectedHandoffRevision?.revisionId}
              value={trackedExport} en={en} onChange={next => {
                clearDeliveryPreview(); setTrackedExport(next);
                if (next && !selectedExportFormats.includes("docx")) setSelectedExportFormats([...selectedExportFormats, "docx"]);
              }} />}
          </>}
          {history.length > 0 && <fieldset disabled={busy} aria-label={say("完整返修交付组合", "Revision delivery selection")}><legend>{say("返修交付：确切回复与矩阵", "Revision delivery: exact reply and matrix")}</legend>
            <p>{say("明确选择已采纳版本。历史版本可以保留，Kernel 将核验实际采纳回执、意见范围及所选稿件中的结构化修改关系。", "Choose exact adopted versions. Historical versions remain selectable; the Kernel verifies receipts, opinion scope and structured changes in the selected manuscript.")}</p>
            <label>{say("返修意见轮", "Opinion round for revision delivery")}<select aria-label={say("返修意见轮", "Opinion round for revision delivery")} value={revisionRound} onChange={event => { clearDeliveryPreview(); setRevisionRound(event.target.value); setTrackedExport(undefined); if (event.target.value) setSelectedExportFormats(["docx", "pdf"]); setDeliveryChoices(undefined); setDeliveryReply(""); setDeliveryMatrix(""); setDeliveryReportIds([]); setDeliveryReports([]); setIncludeGroupObservations(false); setDeliveryGroupObservations(undefined); setDeliveryOverallObservations(undefined); setDeliveryFigureObservations(undefined); }}><option value="">{say("普通稿件交接（不组合回复）", "Manuscript handoff without replies")}</option>{revisionRounds.map(round => <option key={round.candidateId} value={round.candidateId}>{round.title} · {round.candidateId}</option>)}</select></label>
            <Button variant="quiet" disabled={!revisionRound || busy} onClick={() => void loadDeliveryChoices()}>{say("读取正式回复与矩阵", "Load adopted replies and matrices")}</Button>
            {deliveryChoices && <>
              <label>{say("正式逐条回复版本", "Adopted point-by-point reply version")}<select aria-label={say("正式逐条回复版本", "Adopted point-by-point reply version")} value={deliveryReply} onChange={event => { clearDeliveryPreview(); setDeliveryReply(event.target.value); setDeliveryReportIds([]); setDeliveryReports([]); setIncludeGroupObservations(false); setDeliveryGroupObservations(undefined); setDeliveryOverallObservations(undefined); }}><option value="">{say("明确选择回复版本", "Choose an exact reply version")}</option>{deliveryChoices.replies.map(reply => <option key={reply.revisionId} value={reply.revisionId}>{reply.revisionId} · {reply.receiptId} · {reply.active ? say("当前", "current") : say("历史", "historical")} · {reply.itemIds.join(", ")}</option>)}</select></label>
              {selectedDeliveryReply && <p>{say("该回复实际引用的矩阵版本", "Matrix version actually referenced by this reply")}: {selectedDeliveryReply.matrix.revisionId}</p>}
              <label>{say("对应意见矩阵版本", "Corresponding opinion matrix version")}<select aria-label={say("对应意见矩阵版本", "Corresponding opinion matrix version")} value={deliveryMatrix} onChange={event => { clearDeliveryPreview(); setDeliveryMatrix(event.target.value); setDeliveryReportIds([]); setDeliveryReports([]); }}><option value="">{say("明确选择矩阵版本", "Choose an exact matrix version")}</option>{deliveryChoices.matrices.map(matrix => <option key={matrix.revisionId} value={matrix.revisionId}>{matrix.revisionId} · {matrix.receiptId} · {matrix.active ? say("当前", "current") : say("历史", "historical")} · {matrix.itemIds.join(", ")}{matrix.invalidationReasons.length ? ` · ${matrix.invalidationReasons.join("; ")}` : ""}</option>)}</select></label>
              <label><input type="checkbox" checked={includeWordReplies} onChange={event => { clearDeliveryPreview(); setIncludeWordReplies(event.target.checked); }} />{say("附上含批注答复的 Word 副本", "Include a Word copy with comment replies")}</label>
              {includeWordReplies && <>
                <fieldset><legend>{say("选择 Word 正文", "Choose the Word document text")}</legend>
                  <label><input type="radio" name="word-reply-mode" value="collaborator_return" checked={wordReplyMode === "collaborator_return"}
                    onChange={() => { clearDeliveryPreview(); setWordReplyMode("collaborator_return"); }} />{say("按协作者回件正文导出", "Export using the collaborator's returned document")}</label>
                  <label><input type="radio" name="word-reply-mode" value="selected_manuscript" checked={wordReplyMode === "selected_manuscript"}
                    onChange={() => { clearDeliveryPreview(); setWordReplyMode("selected_manuscript"); }} />{say("将已有批注带到所选稿件", "Carry existing comments into the selected manuscript")}</label>
                </fieldset>
                {wordReplyMode === "collaborator_return" ? <>
                  <p>{say("本地返修包将包含完整的带批注文件副本，其中保留原正文、批注及已有答复。", "The local revision package will contain a complete copy of the annotated document, including the original text, comments and existing replies.")}</p>
                  <label>{say("Word 答复署名", "Word reply author")}<input type="text" value={wordReplyAuthor} maxLength={128}
                    onChange={event => { clearDeliveryPreview(); setWordReplyAuthor(event.target.value); }} /></label>
                </> : <>
                  <p>{say("先选择上次返修索引，再选择该索引对应的已发带批注 Word。", "Choose the previous delivery index, then its sent annotated Word file.")}</p>
                  <label>{say("上次返修来源与版本索引", "Previous revision delivery index")}
                    <input type="file" accept=".json,application/json" onChange={event => {
                      const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
                      if (file) void readWordThreadIndex(file);
                    }} />
                  </label>
                  {wordThreadIndex && <p>{wordThreadIndex.name} · {say("来源稿件修订", "Source manuscript revision")} {wordThreadIndex.baseline.revisionId}</p>}
                  <Button type="button" variant="quiet" disabled={busy || !wordThreadIndex} onClick={() => void pickWordThreadSource()}>{say("选择上次已发带批注 Word", "Choose previously sent annotated Word")}</Button>
                  {wordThreadSource && <p>{wordThreadSource.name} · SHA-256 {wordThreadSource.digest}</p>}
                </>}
              </>}
              {selectedDeliveryReply && <>
                {selectedDeliveryReply.overallObservationClaims.map(({ bindingId, responseId, text }) => <div key={bindingId}>
                  <blockquote id={`revision-overall-claim-${bindingId}`}>{text}</blockquote>
                  <label><input type="checkbox" aria-describedby={`revision-overall-claim-${bindingId}`}
                    checked={deliveryOverallObservations?.bindingId === bindingId} onChange={event => {
                      clearDeliveryPreview();
                      setDeliveryOverallObservations(event.target.checked ? { responseId, bindingId } : undefined);
                    }} />{say("附上这句话的总体统计依据", "Attach the overall statistics supporting this sentence")}</label>
                </div>)}
                <label><input type="checkbox" data-testid="revision-observation-include" checked={includeGroupObservations} onChange={event => { clearDeliveryPreview(); setIncludeGroupObservations(event.target.checked); setDeliveryGroupObservations(undefined); }} />{say("附上正式答复的分组观测明细", "Attach group observations for the adopted reply")}</label>
                {includeGroupObservations && <RevisionGroupObservationsSelection key={deliveryReply} projectId={projectId} reply={selectedDeliveryReply} en={en}
                  onChange={value => { clearDeliveryPreview(); setDeliveryGroupObservations(value); }} />}
              </>}
            </>}
            {revisionRound && activeSummary && selectedHandoffRevision && <RevisionFigureObservationsSelection
              key={`${projectId}:${selectedHandoffRevision.revisionId}`} projectId={projectId} en={en}
              manuscript={{ manuscriptId: activeSummary.manuscriptId, draftId: selectedHandoffRevision.draftId,
                artifactId: selectedHandoffRevision.artifactId, revisionId: selectedHandoffRevision.revisionId }}
              attached={Boolean(deliveryFigureObservations)} inDeliveryPreview={Boolean(handoffPreview?.revisionDelivery?.figureGroupObservations)}
              onChange={value => { clearDeliveryPreview(); setDeliveryFigureObservations(value); }} />}
            {deliveryReports.length > 0 && <fieldset><legend>{say("明确纳入所引复现说明与比较清单", "Explicitly include cited reproduction reports and comparison lists")}</legend><p>{say("旧报告可用于前后比较；只纳入这里选中的报告，不附带原始数据或完整分析输入。", "Historical reports can support before/after comparisons. Only checked reports are attached; raw data and full analysis inputs are excluded.")}</p>{deliveryReports.map(report => <label key={report.reportId}><input type="checkbox" aria-label={`${say("纳入复现报告", "Include reproduction report")} ${report.reportId}`} checked={deliveryReportIds.includes(report.reportId)} onChange={event => { clearDeliveryPreview(); setDeliveryReportIds(current => event.target.checked ? [...new Set([...current, report.reportId])] : current.filter(id => id !== report.reportId)); }} />{report.reportId} · {report.contractId} · {report.targetIds.join(", ")} · {report.purposes.join("; ")}</label>)}</fieldset>}
          </fieldset>}
          {history.length > 0 && <fieldset className="manuscript-export-format-options" disabled={busy} aria-label={say("交接中加入文档格式", "Document formats to include in handoff package")}><legend>{say("选择加入交接包的文档", "Choose documents to include in the handoff package")}</legend>
            <label><input type="checkbox" aria-label={say("将 DOCX 加入交接包", "Include DOCX in handoff package")} disabled={Boolean(revisionRound || trackedExport)} checked={selectedExportFormats.includes("docx")} onChange={(event) => { const checked = event.currentTarget.checked; releaseExport(); setSelectedExportFormats((formats): ManuscriptExportFormatDto[] => checked ? Array.from(new Set<ManuscriptExportFormatDto>([...formats, "docx"])) : formats.filter((format) => format !== "docx")); setExportState(""); }} />{say("将 DOCX 加入交接包", "Include DOCX in handoff package")}</label>
            <label><input type="checkbox" aria-label={say("将 PDF 加入交接包", "Include PDF in handoff package")} disabled={Boolean(revisionRound)} checked={selectedExportFormats.includes("pdf")} onChange={(event) => { const checked = event.currentTarget.checked; releaseExport(); setSelectedExportFormats((formats): ManuscriptExportFormatDto[] => checked ? Array.from(new Set<ManuscriptExportFormatDto>([...formats, "pdf"])) : formats.filter((format) => format !== "pdf")); setExportState(""); }} />{say("将 PDF 加入交接包", "Include PDF in handoff package")}</label>
            <p>{say("所选格式会从下方显示的同一冻结稿件投影生成，也可分别保存；取消两项会保留旧的 Markdown／图形交接流程。", "Selected formats are generated from the same frozen manuscript projection shown below and can also be saved separately. Clear both to use the existing Markdown/figure handoff flow.")}</p>
          </fieldset>}
          {handoffChoices.length > 0 && <fieldset disabled={busy}><legend>{say("选择附加文件", "Select optional attachments")}</legend><p>{say("可选择附加本稿实际引用的条目子集，并导出为 BibTeX、RIS 或 CSL JSON。默认不附带整个项目书目库。", "You may attach only the entries cited by this manuscript in BibTeX, RIS or CSL JSON. The full project library is never included by default.")}</p>{handoffChoices.map((choice) => <label key={choice.key}><input type="checkbox" checked={selectedHandoffChoices.includes(choice.key)} onChange={(event) => { releaseExport(); setSelectedHandoffChoices((old) => event.target.checked ? [...new Set([...old, choice.key])] : old.filter((key) => key !== choice.key)); setHandoffPreview(undefined); setExportState(""); }} />{choice.name} · {choice.bytes} bytes · {choice.digest} · {choice.relation}</label>)}</fieldset>}
          {handoffPreview?.bibliographyRecords.length ? <details className="manuscript-handoff-bibliography-records"><summary>{say("交接索引中的书目与原文对应", "Bibliography and source links recorded in the handoff index")} ({handoffPreview.bibliographyRecords.length})</summary><ol>{handoffPreview.bibliographyRecords.map((record) => <li key={record.referenceId}>
            <h4>[{record.citationNumber}] {record.sourceName} · {record.referenceId}</h4>
            <p>{say("原文材料版本", "Source material revision")}: {oneLineRef(record.sourceRef)} · {record.sourceRef.digest} · {say("关联身份", "Link status")}: {record.identityStatus === "researcher_confirmed" ? say("研究者已确认书目对应", "researcher-confirmed bibliography link") : say("未绑定书目", "bibliography not linked")} · {say("原文主张支持状态", "Claim support status")}: {say("未建立", "not established")}</p>
            {record.binding && <p>{say("书目版本／条目／回执", "Bibliography revision / entry / receipt")}: {record.binding.artifactId}@{record.binding.revisionId} · {record.binding.entryId} · {record.binding.adoptionReceiptId}</p>}
            {record.projection && <BibliographyProjectionFacts projection={record.projection} en={en} />}
            {record.missingFields.length > 0 && <p role="status">{say("缺失字段", "Missing fields")}: {record.missingFields.join(", ")}</p>}
          </li>)}</ol></details> : null}
          {history.length > 0 && <div className="action-row manuscript-export-controls">
            <Button disabled={busy || !handoffRevision || Boolean(trackedExport && (!trackedExport.baseRevisionId || !trackedExport.author.trim() || trackedExport.author.trim() !== trackedExport.author)) || Boolean(deliveryChoices && includeWordReplies && (wordReplyMode === "collaborator_return" ? !wordReplyAuthor.trim() : !wordThreadIndex || !wordThreadSource)) || (includeGroupObservations && !deliveryGroupObservations)} onClick={() => void previewHandoff()}>{say("读取导出内容与限制", "Read export content and limits")}</Button>
            {exportProjection && <Button variant="quiet" disabled={busy && !exportRequestId} onClick={() => { closeExportPreview(); }}>{say("关闭导出预览", "Close export preview")}</Button>}
          </div>}
          {exportProjection && <section className="manuscript-export-source-preview" aria-label={say("确切稿件导出内容", "Exact manuscript export content")}>
            <h3>{say("冻结内容与限制", "Frozen content and limitations")}</h3>
            <p>{say("已采纳版本", "Adopted revision")}: {exportProjection.identity.artifactId}@{exportProjection.identity.revisionId} · {say("草稿", "Draft")} {exportProjection.identity.draftId} · {say("版本摘要", "Revision digest")} {exportProjection.identity.revisionDigest}</p>
            <p>{say("导出投影摘要", "Export projection digest")}: <code>{exportProjection.projectionHash}</code></p>
            {exportProjection.warnings.length > 0 && <section><h4>{say("导出限制与待复核事项", "Export limitations and review notes")}</h4><ul>{exportProjection.warnings.map((item, index) => <li key={`${item.code}:${index}`}>{item.message}</li>)}</ul></section>}
            <ManuscriptExportContentPreview projection={exportProjection} en={en} />
          </section>}
          {handoffPreview && <div className="manuscript-handoff-preview" aria-label={say("交接包内容预览", "Handoff package contents preview")}>
            {handoffPreview.revisionDelivery && <RevisionDeliveryPreview delivery={handoffPreview.revisionDelivery} manuscript={{ manuscriptId: handoffPreview.manuscriptId, draftId: handoffPreview.draftId, artifactId: handoffPreview.artifactId, revisionId: handoffPreview.revisionId, receiptId: history.find(item => item.draftId === handoffPreview.draftId)?.receiptId }} en={en} />}
            <h3>{say("冻结交付内容", "Frozen package contents")}</h3>
            <p>{say("稿件草稿", "Manuscript draft")} {handoffPreview.draftId} · {handoffPreview.revisionId} · {say("预览摘要", "Preview digest")} {handoffPreview.previewHash}</p>
            <p>{say("可独立重跑", "Can rerun independently")}: {say("否", "no")}</p>
            {handoffPreview.issues.length > 0 && <section><h4>{say("未完成或需要说明", "Incomplete or needs explanation")}</h4><ul>{handoffPreview.issues.map((item, i) => <li key={i}>{item}</li>)}</ul></section>}
            {handoffPreview.excluded.length > 0 && <section><h4>{say("未包含内容", "Excluded content")}</h4><ul>{handoffPreview.excluded.map((item, i) => <li key={i}>{item}</li>)}</ul></section>}
            {handoffPreview.files.some((file) => file.name.startsWith("figures/")) && <section><h4>{say("稿件引用的图形与追溯文件", "Figures referenced by the manuscript and trace files")}</h4><ul>{handoffPreview.files.filter((file) => file.name.startsWith("figures/")).map((file) => <li key={file.name}><code>{file.name}</code> · {file.encoding} · {"mimeType" in file ? file.mimeType ?? "" : ""} · {file.bytes} bytes · {file.digest}</li>)}</ul></section>}
            <ol>{handoffPreview.files.map((file) => <li key={file.name}><details><summary><code>{file.name}</code> · {file.encoding} · {"mimeType" in file ? file.mimeType ?? "" : ""} · {file.bytes} bytes · {file.digest}</summary>{file.name.endsWith(".md") && file.encoding === "utf8" ? <ManuscriptMarkdownPreview markdown={file.text} en={en} figureAssets={handoffFigureAssets} /> : <p role="status">{file.encoding === "base64" ? say("二进制文件只显示编码、字节数与摘要，不按文本渲染。", "Binary file metadata is shown without rendering its contents as text.") : say("文件内容保留在冻结交接包中；此处显示文件元数据。", "File contents remain in the frozen handoff package; this view shows file metadata.")}</p>}</details></li>)}</ol>
            {selectedExportFormats.length === 0 && <Button disabled={busy} onClick={() => void exportHandoff()}>{say("用桌面保存对话框导出本地交接包", "Save local handoff package with desktop dialog")}</Button>}
          </div>}
          {exportProjection && handoffPreview && selectedExportFormats.length > 0 && <div className="manuscript-export-preparation-panel" data-testid="manuscript-export-preparation">
            {exportRequestId
              ? <Button variant="quiet" onClick={cancelExportGeneration}>{say("取消导出生成", "Cancel export generation")}</Button>
              : <Button disabled={busy || Boolean(handoffPreview.revisionDelivery?.wordReplies && !handoffPreview.revisionDelivery.wordReplies.items.some(item => item.status === "ready")) ||
                  (includeWordReplies && wordReplyMode === "selected_manuscript" && (!handoffPreview.revisionDelivery?.wordThreadTransfer?.items.length || handoffPreview.revisionDelivery.wordThreadTransfer.items.some(item => item.status !== "ready")))}
                  onClick={() => void prepareExport()}>{handoffPreview.revisionDelivery?.wordThreadTransfer
                  ? say("确认圈选和线程并生成", "Confirm selections and threads and prepare") : handoffPreview.revisionDelivery?.wordReplies
                  ? say("确认预览和署名并生成", "Confirm preview and author name and prepare") : say("生成所选格式", "Prepare selected formats")}</Button>}
            {exportPreparation && <section className="manuscript-handoff-preview" aria-label={say("冻结导出预览", "Frozen export preview")}>
              <h3>{say("生成文件清单", "Generated file manifest")}</h3>
              <p>{say("版式版本", "Layout version")}: {exportPreparation.layoutVersion} · {say("生成器版本", "Generator version")}: {exportPreparation.generatorVersion}</p>
              <p>{say("投影摘要", "Projection digest")}: <code>{exportPreparation.projectionHash}</code> · {say("交付摘要", "Preview digest")}: <code>{exportPreparation.previewHash}</code></p>
              {exportPreparation.issues.length > 0 && <section><h4>{say("限制与待复核事项", "Limitations and review notes")}</h4><ul>{exportPreparation.issues.map((item, index) => <li key={index}>{item}</li>)}</ul></section>}
              {exportPreparation.excluded.length > 0 && <section><h4>{say("未纳入文件", "Excluded files")}</h4><ul>{exportPreparation.excluded.map((item, index) => <li key={index}>{item}</li>)}</ul></section>}
              <ul className="manuscript-export-file-list">{exportPreparation.files.map((file) => <li key={file.name}><code>{file.name}</code> · {file.mimeType} · {file.bytes} bytes · {file.digest}</li>)}</ul>
              {selectedExportFormats.includes("pdf") && exportPreparation.pdf && <ManuscriptPdfPreview base64={exportPreparation.pdf.base64} digest={exportPreparation.pdf.digest} en={en} />}
              <div className="action-row manuscript-export-save-actions">
                {exportPreparation.files.some(file => file.name === "研究稿件（显示修订）.docx") && <>
                  <Button disabled={busy} onClick={() => void savePreparedExport("clean_docx")}>{say("保存清洁稿", "Save clean copy")}</Button>
                  <Button disabled={busy} onClick={() => void savePreparedExport("tracked_docx")}>{say("保存 Word 修订稿", "Save Word tracked changes")}</Button>
                </>}
                {selectedExportFormats.includes("docx") && <Button disabled={busy} onClick={() => void savePreparedExport("docx")}>{say("保存 DOCX", "Save DOCX")}</Button>}
                {exportPreparation.files.some(file => file.name === "所选稿件（含原批注）.docx") && <Button disabled={busy} onClick={() => void savePreparedExport("annotated_docx")}>{say("保存所选稿件（含原批注）", "Save selected manuscript with original comments")}</Button>}
                {selectedExportFormats.includes("pdf") && <Button disabled={busy} onClick={() => void savePreparedExport("pdf")}>{say("保存 PDF", "Save PDF")}</Button>}
                <Button disabled={busy} onClick={() => void savePreparedExport("zip")}>{say("保存包含所选格式的交接包", "Save handoff package")}</Button>
              </div>
            </section>}
          </div>}
          {exportState && <p role="status">{manuscriptExportStatusText(exportState, en)}</p>}
        </section>
      </div> : null}
    </div>
  </section>;
}
