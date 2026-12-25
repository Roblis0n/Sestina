import { useMemo, useRef, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import type { KernelReviewDto } from "../../api/kernel-dto.js";
import {
  decodeFigureList,
  decodeFigurePreviewResult,
  decodeFigurePrepareResult,
  decodeFigureReadResult,
  decodeFigureSaveResult,
  isComparisonFigureDocument,
  type SingleFigureDocumentDto,
  type FigureGroupSelection,
  type FigureListDto,
  type FigurePreviewResultDto,
  type FigureReadResultDto,
  type FigureSettings,
} from "../../api/figure-dto.js";
import type { ResultsSourceDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import { FigureAssetImage } from "./FigureAssetImage.js";
import { GroupMeanComparisonRevision } from "./GroupMeanComparisonFigure.js";
import { figureSettingsForSource, figureGroupIdentityKey, figureEmptyMessage, moveFigureGroup } from "./figure-ui-model.js";

function exactGroup(figure: SingleFigureDocumentDto, key: string) {
  return figure.plotData.points.find((point) => figureGroupIdentityKey(point.identity) === key);
}

function displayRaw(value: number | null, en: boolean) {
  if (value === null) return en ? "undefined" : "未定义";
  return Object.is(value, -0) ? "-0" : value.toString();
}

function displayReason(reason: string | null, en: boolean) {
  return reason ?? (en ? "Defined" : "有定义");
}

function settingsFrom(document: SingleFigureDocumentDto): FigureSettings {
  const { sourceId, metric, layoutVersion, termId, groups, showSampleStandardDeviation, precision, title, caption, altText, authorExplanation } = document.spec;
  return { sourceId, metric, ...(termId ? { termId } : {}), ...(layoutVersion ? { layoutVersion } : {}), groups: structuredClone(groups), showSampleStandardDeviation, precision, title, caption, altText, authorExplanation };
}

function previewFromDocument(document: SingleFigureDocumentDto): FigurePreviewResultDto {
  return { status: "ready", previewHash: document.previewHash, spec: document.spec, plotData: document.plotData, assets: document.assets, issues: [] };
}

export function ResultsFigurePanel({
  projectId,
  en,
  readOnly,
  sources,
  onReview,
}: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
  sources: ResultsSourceDto[];
  onReview: (review: KernelReviewDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [settings, setSettings] = useState<FigureSettings>();
  const [list, setList] = useState<FigureListDto>();
  const [preview, setPreview] = useState<FigurePreviewResultDto>();
  const [saved, setSaved] = useState<FigureReadResultDto>();
  const [comparisonBase, setComparisonBase] = useState<SingleFigureDocumentDto>();
  const [selectedDraft, setSelectedDraft] = useState("");
  const [selectedAdopted, setSelectedAdopted] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [exported, setExported] = useState("");
  const previewSequence = useRef(0);
  const saveOperation = useRef<{ key: string; requestId: string } | null>(null);
  const adoptedChoiceKey = (item: FigureListDto["adopted"][number]) => `${item.artifactId}\u001f${item.revisionId}`;
  const source = sources.find((item) => item.sourceId === settings?.sourceId);
  const metricSupported = useMemo(() => new Set(source ? (source.method.id === "ols-hc3" ? ["coefficient"] : source.method.id === "welch-two-sample" ? ["meanDifference"] : source.method.version === "1.0.0" ? ["mean"] : ["mean", "median"]) : []), [source]);
  const availableGroups = useMemo<FigureGroupSelection[]>(() => {
    if (!source) return [];
    if (source.method.id === "ols-hc3") return [{ identity: { kind: "overall" }, label: settings?.termId === "intercept" ? en ? "Intercept" : "截距" : settings?.termId?.slice(6) ?? "" }];
    if (source.method.id === "welch-two-sample") return [{ identity: { kind: "overall" }, label: `${source.method.comparison.comparisonGroup} − ${source.method.comparison.referenceGroup}` }];
    if (source.method.variables.group === null) return [{ identity: { kind: "overall" }, label: en ? "Overall" : "总体" }];
    return (source.statistics.groups ?? []).map((item) => item.group === null
      ? { identity: { kind: "missing" }, label: en ? "Missing group" : "分组缺失" }
      : { identity: { kind: "value", value: item.group }, label: item.group });
  }, [source, en, settings?.termId]);

  const perform = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try { await work(); }
    catch (failure) {
      const code = failure instanceof ResearchRoomApiError ? failure.code : failure instanceof Error ? failure.message : "operation_failed";
      setError(`${say("操作未完成，当前设置与稿件保持不变。", "The operation did not complete; the current settings and manuscript remain unchanged.")} (${code})`);
    } finally { setBusy(false); }
  };
  const update = (patch: Partial<FigureSettings>) => {
    setSettings((current) => current ? { ...current, ...patch } : current);
    setPreview(undefined); setExported("");
  };
  const chooseSource = (sourceId: string) => {
    if (saved && isComparisonFigureDocument(saved.document)) { setSaved(undefined); setSelectedDraft(""); setSelectedAdopted(""); }
    const next = sources.find((item) => item.sourceId === sourceId);
    if (!next) { setSettings(undefined); setPreview(undefined); return; }
    setSettings((current) => figureSettingsForSource(current, next, en));
    setPreview(undefined); setExported("");
  };
  const showDocument = (result: FigureReadResultDto) => {
    setSaved(result);
    const document = isComparisonFigureDocument(result.document) ? undefined : result.document;
    setComparisonBase(document);
    setSettings(document ? settingsFrom(document) : undefined);
    setPreview(document ? previewFromDocument(document) : undefined);
    setReason(""); setExported("");
  };
  const loadFigures = () => perform(async () => {
    const result = await researchRoomApi.kernel(projectId, "figures_list", { input: {} }, decodeFigureList);
    setList(result);
    setNotice(say(`已读取 ${result.figures.length} 个草稿与 ${result.adopted.length} 个确切采纳版本。`, `Loaded ${result.figures.length} drafts and ${result.adopted.length} exact adopted versions.`));
  });
  const loadDraft = (figureId: string, draftId: string) => perform(async () => {
    const result = await researchRoomApi.kernel(projectId, "figures_read", { input: { figureId, draftId } }, decodeFigureReadResult);
    showDocument(result); setSelectedDraft(`${figureId}\u001f${draftId}`); setSelectedAdopted("");
  });
  const loadAdopted = (key: string) => perform(async () => {
    const selected = list?.adopted.find((item) => adoptedChoiceKey(item) === key);
    if (!selected) return;
    const result = await researchRoomApi.kernel(projectId, "figures_read", { input: { artifactId: selected.artifactId, revisionId: selected.revisionId } }, decodeFigureReadResult);
    if (result.adoption?.artifactId !== selected.artifactId || result.adoption.revisionId !== selected.revisionId) throw Error("exact_figure_adoption_mismatch");
    showDocument(result); setSelectedDraft(`${result.document.figureId}\u001f${result.document.draftId}`); setSelectedAdopted(key);
  });
  const generate = () => perform(async () => {
    if (!settings || !source) throw Error("verified_result_source_required");
    if (!metricSupported.has(settings.metric)) throw Error("figure_metric_unavailable");
    if (!settings.groups.length) throw Error("figure_group_required");
    const sequence = ++previewSequence.current;
    const result = await researchRoomApi.kernel(projectId, "figures_preview", { input: { sourceId: settings.sourceId, settings } }, decodeFigurePreviewResult);
    if (sequence !== previewSequence.current) return;
    setPreview(result); setExported("");
  });
  const saveFigure = () => perform(async () => {
    if (!settings || preview?.status !== "ready" || !preview.plotData || !preview.assets || !preview.spec) throw Error("ready_figure_preview_required");
    const body = { ...(saved ? { figureId: saved.document.figureId, baseDraftId: saved.document.draftId } : {}), previewHash: preview.previewHash, settings };
    const key = JSON.stringify(body);
    if (saveOperation.current?.key !== key) saveOperation.current = { key, requestId: crypto.randomUUID() };
    const result = await researchRoomApi.kernel(projectId, "figures_save", { input: { ...body, requestId: saveOperation.current.requestId } }, decodeFigureSaveResult);
    if (isComparisonFigureDocument(result.document)) throw Error("invalid_figure_projection");
    saveOperation.current = null;
    setSaved(result); setComparisonBase(result.document); setSelectedDraft(`${result.document.figureId}\u001f${result.document.draftId}`); setSelectedAdopted("");
    setNotice(say(`已保存图形草稿 v${result.document.version}。请核对精确来源、点表和图像后准备 Review。`, `Saved figure draft v${result.document.version}. Inspect the exact source, point table and image before preparing Review.`));
    setPreview(previewFromDocument(result.document));
    if (!list) setList(await researchRoomApi.kernel(projectId, "figures_list", { input: {} }, decodeFigureList));
  });
  const prepare = () => perform(async () => {
    if (!saved || !reason.trim()) throw Error("saved_figure_and_reason_required");
    const result = await researchRoomApi.kernel(projectId, "figures_prepare", { input: { figureId: saved.document.figureId, draftId: saved.document.draftId, previewHash: saved.document.previewHash, reason: reason.trim(), requestId: crypto.randomUUID() } }, decodeFigurePrepareResult);
    setSaved(result); onReview(result.review);
  });
  const exportExact = (artifactId: string, revisionId: string, format: "svg" | "png", digest: string) => perform(async () => {
    const bridge = desktop();
    if (!bridge) throw Error("desktop_save_dialog_unavailable");
    const session = await researchRoomApi.kernelSession();
    const reply = await bridge.methods.exportFigureAsset({ projectId, sessionGeneration: session.sessionGeneration, artifactId, revisionId, format, digest });
    if (!reply.ok) throw new ResearchRoomApiError(reply.error?.code ?? "operation_failed", "", true, reply.error?.reasons ?? []);
    const result = reply.value as { cancelled?: boolean; exported?: boolean; verified?: boolean; digest?: string } | undefined;
    if (result?.cancelled) { setExported(say("已取消导出。", "Export cancelled.")); return; }
    if (!result?.exported || !result.verified || result.digest !== digest) throw Error("figure_export_not_verified");
    setExported(`${say("已保存并核验", "Saved and verified")} · ${format.toUpperCase()} · ${digest}`);
  });

  const pointRows = preview?.plotData?.points ?? [];
  const savedComparison = saved && isComparisonFigureDocument(saved.document) ? saved.document : undefined;
  const oldFigure = comparisonBase;
  const comparisonKeys = oldFigure && preview?.plotData
    ? [...new Set([...oldFigure.plotData.points.map((point) => figureGroupIdentityKey(point.identity)), ...preview.plotData.points.map((point) => figureGroupIdentityKey(point.identity))])]
    : [];
  return <section className="results-figure-panel" aria-label={say("科研结果图形", "Research result figures")}>
    <h2>{say("科研结果图形", "Research result figures")}</h2>
    <p>{say("使用已核验 Results 投影绘制描述性汇总、Welch 均值差或单个回归系数及95%置信区间，不读取原始文件、不重跑分析。点表保留未定义状态及原因。", "Draw a descriptive summary, Welch mean difference or single regression coefficient with its 95% confidence interval from a verified Results projection without rereading raw files or rerunning the analysis. The value table preserves undefined states and reasons.")}</p>
    <div className="action-row">
      <Button variant="quiet" disabled={busy} onClick={() => void loadFigures()}>{say("读取图形草稿与已采纳版本", "Load figure drafts and adopted versions")}</Button>
      {saved?.adoption && <span role="status">{say("确切图形版本已采纳", "Exact figure revision adopted")} · {saved.adoption.artifactId}@{saved.adoption.revisionId}</span>}
    </div>
    {list && <div className="results-figure-library">
      <label>{say("继续编辑已保存图形草稿", "Continue editing a saved figure draft")}<select aria-label={say("继续编辑已保存图形草稿", "Continue editing a saved figure draft")} disabled={busy} value={selectedDraft} onChange={(event) => { if (!event.target.value) { setSelectedDraft(""); setSaved(undefined); setComparisonBase(undefined); setPreview(undefined); return; } const [figureId, draftId] = event.target.value.split("\u001f"); if (figureId && draftId) void loadDraft(figureId, draftId); }}><option value="">{say("新建图形草稿", "New figure draft")}</option>{list.figures.flatMap((figure) => figure.draftIds.map((draftId) => <option key={`${figure.figureId}\u001f${draftId}`} value={`${figure.figureId}\u001f${draftId}`} disabled={!figure.available || draftId.startsWith("unavailable:")}>{figure.title} · {figure.figureId} · {draftId}{!figure.available ? ` · ${figure.reason ?? say("不可用", "unavailable")}` : ""}</option>))}</select></label>
      <label>{say("从确切已采纳图形开始修改／比较", "Edit or compare from an exact adopted figure")}<select aria-label={say("从确切已采纳图形开始修改／比较", "Edit or compare from an exact adopted figure")} disabled={busy} value={selectedAdopted} onChange={(event) => { if (event.target.value) void loadAdopted(event.target.value); else setSelectedAdopted(""); }}><option value="">{say("选择已采纳图形版本", "Choose an adopted figure revision")}</option>{list.adopted.map((item) => <option key={adoptedChoiceKey(item)} value={adoptedChoiceKey(item)} disabled={!item.available}>{item.title} · {item.artifactId}@{item.revisionId} · {item.status === "current" ? say("当前", "current") : item.status === "newer_available" ? say("有较新来源", "newer source available") : say("不可用", "unavailable")}</option>)}</select></label>
    </div>}
    {!sources.length && <p role="status">{say("暂无可用于图形的已核验 Results 来源。", "No verified Results source is available for figures.")}</p>}
    {!savedComparison && <fieldset disabled={busy || readOnly}>
      <legend>{say("图形规格", "Figure specification")}</legend>
      <label>{say("精确 Results 来源", "Exact Results source")}<select aria-label={say("图形 Results 来源", "Figure Results source")} value={settings?.sourceId ?? ""} onChange={(event) => { chooseSource(event.target.value); }}><option value="">{say("选择已核验结果", "Choose a verified result")}</option>{sources.map((item) => <option key={item.sourceId} value={item.sourceId}>{item.ref.sourceKind} · {item.ref.runId} · {item.ref.jobAttemptId} · {item.ref.output.name} · {item.ref.output.digest.slice(0, 12)}</option>)}</select></label>
      {source && settings && <>
        <p>{say("来源摘要", "Source identity")}: {source.ref.runId} · {source.ref.jobAttemptId} · {source.ref.output.candidateId} · {source.ref.output.digest} · {source.ref.output.bytes} bytes</p>
        {source.ref.input && <p>{say("输入摘要", "Input digest")}: {source.ref.input.digest}</p>}
        {source.method.id === "ols-hc3" && <>
          <label>{say("单个回归系数", "Single regression coefficient")}<select aria-label={say("单个回归系数", "Single regression coefficient")} value={settings.termId ?? ""} onChange={event => { const termId = event.target.value, label = termId === "intercept" ? "Intercept / 截距" : termId.slice(6); update({ termId, groups: [{ identity: { kind: "overall" }, label }] }); }}>
            <option value="intercept">{say("截距", "Intercept")}</option>{source.method.variables.predictors.map(field => <option key={field} value={`field:${field}`}>{field}</option>)}
          </select></label>
          <p>{say("一次仅绘制一个系数，使用原变量单位；估计点、HC3 95%置信区间与零参考线分别表示。区间基于残差自由度的 Student-t 近似，不表示因果作用。", "Plot one coefficient at a time in original units. The estimate, HC3 95% confidence interval and zero reference line are distinct. The interval uses approximate Student-t inference with residual degrees of freedom and does not imply causation.")}</p>
        </>}
        <details><summary>{say("查看完整方法与准备依据", "Inspect full method and preparation evidence")}</summary><pre>{JSON.stringify({ method: source.method, preparationCommitment: source.preparationCommitment ?? null, coverage: source.coverage, notes: source.notes }, null, 2)}</pre></details>
        {source.preparationCommitment && <p>{say("准备承诺", "Preparation commitment")}: {source.preparationCommitment.confirmationDigest} · {source.preparationCommitment.sourceDigest} · {source.preparationCommitment.snapshotDigest}</p>}
        <label>{say("指标", "Metric")}<select aria-label={say("图形指标", "Figure metric")} value={settings.metric} onChange={(event) => { const metric = event.target.value as FigureSettings["metric"]; update({ metric, showSampleStandardDeviation: metric === "mean" && settings.showSampleStandardDeviation }); }}>{metricSupported.has("coefficient") ? <option value="coefficient">{say("单个系数及 HC3 95% 区间", "Single coefficient and HC3 95% interval")}</option> : metricSupported.has("meanDifference") ? <option value="meanDifference">{say("均值差及 95% 置信区间", "Mean difference and 95% confidence interval")}</option> : <><option value="mean">{say("均值", "Mean")}</option>{metricSupported.has("median") && <option value="median">{say("中位数", "Median")}</option>}</>}</select></label>
        {settings.metric === "mean" && source.method.version === "2.0.0" && <label><input type="checkbox" checked={settings.showSampleStandardDeviation} onChange={(event) => { update({ showSampleStandardDeviation: event.target.checked }); }} />{say("显示 ±1 样本标准差（描述离散程度；不是标准误、置信区间或显著性）", "Show ±1 sample standard deviation (describes dispersion; not a standard error, confidence interval or significance)")}</label>}
        {settings.metric === "meanDifference" && source.method.id === "welch-two-sample" && <p>{say("固定方向", "Fixed direction")}: {source.method.comparison.comparisonGroup} − {source.method.comparison.referenceGroup} · {say("区间：95% 置信区间；零线为参考", "Interval: 95% confidence interval; the zero line is the reference")}</p>}
        {(settings.metric === "meanDifference" || settings.metric === "coefficient") && <label>{say("图形版式", "Figure layout")}<select aria-label={say("图形版式", "Figure layout")} value={settings.layoutVersion ?? "legacy"} onChange={(event) => { update({ layoutVersion: event.target.value === "welch-publication/1" ? "welch-publication/1" : event.target.value === "ols-publication/1" ? "ols-publication/1" : undefined }); }}><option value={settings.metric === "coefficient" ? "ols-publication/1" : "welch-publication/1"}>{say("稿件可读版（960 px）", "Manuscript-readable layout (960 px)")}</option><option value="legacy">{say("原有版式（1440 px）", "Original layout (1440 px)")}</option></select></label>}
        {settings.metric !== "meanDifference" && settings.metric !== "coefficient" && <fieldset><legend>{say("选择分组与显示顺序", "Select groups and display order")}</legend>
          {availableGroups.map((group) => {
            const key = figureGroupIdentityKey(group.identity), selected = settings.groups.some((item) => figureGroupIdentityKey(item.identity) === key), index = settings.groups.findIndex((item) => figureGroupIdentityKey(item.identity) === key);
            return <div className="results-figure-group" key={key}><label><input type="checkbox" checked={selected} onChange={(event) => { update({ groups: event.target.checked ? [...settings.groups, group] : settings.groups.filter((item) => figureGroupIdentityKey(item.identity) !== key) }); }} />{group.label} <small>{JSON.stringify(group.identity)}</small></label>{selected && <span className="action-row"><Button type="button" variant="quiet" disabled={index <= 0} aria-label={say(`上移分组 ${group.label}`, `Move group ${group.label} up`)} onClick={() => { update({ groups: moveFigureGroup(settings.groups, key, -1) }); }}>↑</Button><Button type="button" variant="quiet" disabled={index >= settings.groups.length - 1} aria-label={say(`下移分组 ${group.label}`, `Move group ${group.label} down`)} onClick={() => { update({ groups: moveFigureGroup(settings.groups, key, 1) }); }}>↓</Button></span>}</div>;
          })}
          {settings.groups.map((group) => <label key={figureGroupIdentityKey(group.identity)}>{say("显示标签", "Display label")} · {JSON.stringify(group.identity)}<input aria-label={say(`图形显示标签 ${group.label}`, `Figure display label ${group.label}`)} value={group.label} onChange={(event) => { update({ groups: settings.groups.map((item) => figureGroupIdentityKey(item.identity) === figureGroupIdentityKey(group.identity) ? { ...item, label: event.target.value } : item) }); }} /></label>)}
          {!availableGroups.length && <p role="status">{say("此来源没有可用分组身份。", "This source has no available group identities.")}</p>}
        </fieldset>}
        <label>{say("显示精度（小数位）", "Display precision (decimal places)")}<input aria-label={say("图形显示精度", "Figure display precision")} type="number" min={0} max={12} step={1} value={settings.precision} onChange={(event) => { const precision = Number(event.target.value); if (Number.isInteger(precision) && precision >= 0 && precision <= 12) update({ precision }); }} /></label>
        <label>{say("标题", "Title")}<input aria-label={say("图形标题", "Figure title")} value={settings.title} onChange={(event) => { update({ title: event.target.value }); }} /></label>
        <label>{say("图注（作者撰写；未由数值核验）", "Caption (author-written; not validated by numeric data)")}<textarea aria-label={say("图形图注", "Figure caption")} rows={2} value={settings.caption} onChange={(event) => { update({ caption: event.target.value }); }} /></label>
        <label>{say("替代文本", "Alternative text")}<textarea aria-label={say("替代文本", "Alternative text")} rows={2} value={settings.altText} onChange={(event) => { update({ altText: event.target.value }); }} /></label>
        <label>{say("作者解释（保留作者身份；未评估）", "Author explanation (retains author attribution; not assessed)")}<textarea aria-label={say("图形作者解释", "Figure author explanation")} rows={3} value={settings.authorExplanation} onChange={(event) => { update({ authorExplanation: event.target.value }); }} /></label>
        <div className="action-row"><Button disabled={!settings.groups.length || !metricSupported.has(settings.metric)} onClick={() => void generate()}>{say("生成／重新核对图形预览", "Generate or refresh figure preview")}</Button>{preview?.status === "ready" && <Button variant="primary" disabled={!preview.assets || !preview.plotData} onClick={() => void saveFigure()}>{say("保存为新的不可变图形草稿版本", "Save as a new immutable figure draft version")}</Button>}</div>
      </>}
      {!source && settings && <p role="status">{say("该图形的来源已不在当前已核验结果列表中。请重新选择确切可用来源；无法重建时不要使用缓存图。", "This figure’s source is absent from the current verified Results list. Choose an exact available source; do not reuse cached output when it cannot be re-established.")}</p>}
    </fieldset>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {savedComparison && saved && <GroupMeanComparisonRevision key={selectedAdopted || selectedDraft || savedComparison.draftId} projectId={projectId} en={en} readOnly={readOnly}
      initialResult={{ ...saved, document: savedComparison }} sources={sources} busy={busy} perform={perform} onSaved={setSaved} onReview={onReview} />}
    {preview && <section className="results-figure-preview" aria-label={say("图形与数值预览", "Figure and values preview")}>
      <h3>{say("预览状态", "Preview status")}: {preview.status === "ready" ? say("可核对", "Ready to inspect") : preview.status === "unsupported" ? say("不支持此输入／超出限制", "Unsupported input or limit exceeded") : say("渲染失败", "Rendering failed")}</h3>
      {preview.spec && <p>{say("预览摘要", "Preview hash")}: {preview.previewHash} · {say("规格来源", "Source")}: {preview.spec.source.ref.runId} · {preview.spec.source.ref.jobAttemptId} · {preview.spec.source.projectionDigest}</p>}
      {preview.issues.length > 0 && <ul role="status">{preview.issues.map((issue) => <li key={`${issue.code}:${issue.pointId ?? ""}`}><strong>{issue.code}</strong> · {issue.message}{issue.pointId ? ` · ${issue.pointId}` : ""}</li>)}</ul>}
      {preview.assets && <FigureAssetImage assets={preview.assets} alt={settings?.altText ?? ""} unavailableLabel={say("图形资产不可用。", "Figure asset unavailable.")} />}
      {preview.assets && <p>{say("冻结渲染版本", "Frozen render version")}: {preview.assets.renderVersion}{preview.assets.fontFamily ? ` · ${say("字体", "Font")}: ${preview.assets.fontFamily}` : ""}</p>}
      {preview.plotData && <>
        <p>{say("方法版本", "Method version")}: {preview.plotData.methodVersion} · {say("线性轴", "Linear axis")}: {displayRaw(preview.plotData.axis.minimum, en)} – {displayRaw(preview.plotData.axis.maximum, en)} · {say("绘图数据摘要", "Plot data digest")}: {preview.plotData.plotDataDigest}</p>
        {preview.plotData.status === "no_valid_values" && <p role="status">{figureEmptyMessage(preview.plotData.kind, en)}</p>}
        <div className="manuscript-preview-table-wrap results-figure-values" tabIndex={0} role="region" aria-label={say("图形绘图数值（可横向浏览）", "Figure plotting values (horizontally scrollable)")}><table><thead><tr><th>{say("组别／身份", "Group / identity")}</th><th>{say("数值绑定 ID", "Numeric binding ID")}</th><th>{say("原始值（完整精度）", "Raw value (full precision)")}</th><th>{say("图中显示", "Displayed in figure")}</th><th>n</th><th>{say("单位", "Unit")}</th><th>{say("样本口径", "Sample basis")}</th><th>{say("标准差", "Standard deviation")}</th><th>{say("状态／原因", "Status / reason")}</th></tr></thead><tbody>{pointRows.map((point) => <tr key={point.id}><th scope="row">{point.label} · {JSON.stringify(point.identity)}</th><td>{point.binding.id}{point.standardDeviationBinding ? ` · SD ${point.standardDeviationBinding.id}` : ""}</td><td>{displayRaw(point.rawValue, en)}</td><td>{point.valueDisplay ?? say("未定义", "undefined")}</td><td>{point.effectiveN}</td><td>{point.unit ?? say("未知", "unknown")}</td><td>{point.sampleDefinition}</td><td>{settings?.showSampleStandardDeviation ? point.sampleStandardDeviation === null ? say("不可定义", "undefined") : `±${point.sampleStandardDeviation.toString()}` : say("未显示", "not shown")}{point.standardDeviationReason ? ` · ${point.standardDeviationReason}` : ""}</td><td>{displayReason(point.undefinedReason, en)}</td></tr>)}</tbody></table></div>
        {(preview.plotData.kind === "welch-mean-difference-ci" || preview.plotData.kind === "ols-coefficient-ci") && <div className="manuscript-preview-table-wrap welch-contrast-values" role="region" tabIndex={0} aria-label={preview.plotData.kind === "ols-coefficient-ci" ? say("系数及置信区间原始数值", "Raw coefficient and confidence interval values") : say("均值差及置信区间原始数值", "Raw mean difference and confidence interval values")}><table><thead><tr><th>{say("方向", "Direction")}</th><th>{preview.plotData.kind === "ols-coefficient-ci" ? say("回归系数", "Coefficient") : say("均值差", "Mean difference")}</th><th>{say("95% CI 下界", "95% CI lower")}</th><th>{say("95% CI 上界", "95% CI upper")}</th><th>{say("单位", "Unit")}</th><th>{say("状态", "Status")}</th></tr></thead><tbody>{pointRows.map((point) => <tr key={point.id}><th scope="row">{point.label}</th><td>{displayRaw(point.rawValue, en)}</td><td>{displayRaw(point.contrastInterval?.lower ?? null, en)}</td><td>{displayRaw(point.contrastInterval?.upper ?? null, en)}</td><td>{point.unit ?? say("未知", "unknown")}</td><td>{displayReason(point.undefinedReason, en)}</td></tr>)}</tbody></table></div>}
        {preview.plotData.kind === "welch-mean-difference-ci" && preview.spec?.source.projection.statistics.welch && (() => { const flow = preview.spec.source.projection.statistics.welch.sampleFlow; return <p>{say("参照组 n", "Reference n")}: {flow.referenceValidRows} · {say("比较组 n", "Comparison n")}: {flow.comparisonValidRows} · {say("所选记录 / 其他组 / 所选组缺失值", "Selected records / other groups / missing selected values")}: {flow.selectedRows} / {flow.unselectedRows} / {flow.missingValueRows} · {flow.unitCheck === "checked" ? say("单位标识已检查", "Unit identifiers checked") : say("未提供单位标识，无法检查重复单位", "No unit identifier supplied; repeated units cannot be checked")}</p>; })()}
        {preview.spec?.authorExplanation && <p><strong>{say("作者解释（未评估）", "Author explanation (not assessed)")}:</strong> {preview.spec.authorExplanation}</p>}
        {preview.spec?.caption && <p><strong>{say("作者图注", "Author caption")}:</strong> {preview.spec.caption}</p>}
      </>}
      {oldFigure && preview.plotData && preview.previewHash !== oldFigure.previewHash && <details open><summary>{say("旧版本与新预览逐组比较", "Compare saved version and new preview by group")}</summary><div className="manuscript-diff-columns"><section><h4>{say("旧版本来源方法与准备", "Previous source method and preparation")}</h4><p>{oldFigure.spec.source.ref.runId} · {oldFigure.spec.source.ref.jobAttemptId} · {oldFigure.spec.source.ref.output.digest} · {oldFigure.spec.source.projectionDigest}</p><pre>{JSON.stringify({ method: oldFigure.spec.source.projection.method, preparationCommitment: oldFigure.spec.source.projection.preparationCommitment ?? null, coverage: oldFigure.plotData.coverage }, null, 2)}</pre></section><section><h4>{say("新预览来源方法与准备", "New preview source method and preparation")}</h4><p>{preview.spec?.source.ref.runId ?? "?"} · {preview.spec?.source.ref.jobAttemptId ?? "?"} · {preview.spec?.source.ref.output.digest ?? "?"} · {preview.spec?.source.projectionDigest ?? "?"}</p><pre>{JSON.stringify({ method: preview.spec?.source.projection.method ?? null, preparationCommitment: preview.spec?.source.projection.preparationCommitment ?? null, coverage: preview.plotData.coverage }, null, 2)}</pre></section></div><div className="manuscript-preview-table-wrap" tabIndex={0} role="region" aria-label={say("旧新图形数值比较", "Old and new figure values comparison")}><table><thead><tr><th>{say("身份", "Identity")}</th><th>{say("旧值 / n / 单位", "Old value / n / unit")}</th><th>{say("新值 / n / 单位", "New value / n / unit")}</th><th>{say("定义状态", "Defined status")}</th></tr></thead><tbody>{comparisonKeys.map((key) => { const oldPoint = exactGroup(oldFigure, key), newPoint = preview.plotData?.points.find((point) => figureGroupIdentityKey(point.identity) === key); return <tr key={key}><th scope="row">{oldPoint?.label ?? newPoint?.label ?? key}</th><td>{oldPoint ? `${displayRaw(oldPoint.rawValue, en)} / n=${oldPoint.effectiveN} / ${oldPoint.unit ?? say("单位未知", "unit unknown")}` : say("组别新增", "new group")}</td><td>{newPoint ? `${displayRaw(newPoint.rawValue, en)} / n=${newPoint.effectiveN} / ${newPoint.unit ?? say("单位未知", "unit unknown")}` : say("组别未选／不存在", "group unselected or absent")}</td><td>{oldPoint ? displayReason(oldPoint.undefinedReason, en) : "—"} → {newPoint ? displayReason(newPoint.undefinedReason, en) : "—"}</td></tr>; })}</tbody></table></div></details>}
    </section>}
    {saved && !savedComparison && preview && <section aria-label={say("已保存图形版本", "Saved figure revision")}><h3>{say("已保存图形", "Saved figure")}: {saved.document.figureId} · {saved.document.draftId} · v{saved.document.version}</h3><p>{say("规格版本", "Specification version")}: {saved.document.schemaVersion} · {saved.document.assets.renderVersion}{saved.document.assets.fontFamily ? ` · ${say("字体", "Font")}: ${saved.document.assets.fontFamily}` : ""} · {say("来源状态", "Source status")}: {saved.sourceState.status}{saved.sourceState.reason ? ` · ${saved.sourceState.reason}` : ""}</p><p>{say("SVG", "SVG")}: {saved.document.assets.svg.bytes} bytes · {saved.document.assets.svg.digest} · PNG {saved.document.assets.png.width}×{saved.document.assets.png.height} · {saved.document.assets.png.bytes} bytes · {saved.document.assets.png.digest}</p>
        {saved.adoption ? <p>{say("确切采纳版本", "Exact adopted revision")}: {saved.adoption.artifactId}@{saved.adoption.revisionId} · {saved.adoption.revisionDigest}</p> : <><label>{say("准备 Review 理由", "Reason for Review")}<textarea aria-label={say("图形采纳 Review 理由", "Figure adoption Review reason")} rows={2} value={reason} onChange={(event) => { setReason(event.target.value); }} /></label><Button disabled={busy || readOnly || !reason.trim()} onClick={() => void prepare()}>{say("准备图形正式采纳 Review", "Prepare figure adoption Review")}</Button></>}
        <div className="action-row"><Button variant="quiet" disabled={!saved.adoption || !desktop() || busy} onClick={() => { if (saved.adoption) void exportExact(saved.adoption.artifactId, saved.adoption.revisionId, "svg", saved.document.assets.svg.digest); }}>{say("导出确切已采纳 SVG", "Export exact adopted SVG")}</Button><Button variant="quiet" disabled={!saved.adoption || !desktop() || busy} onClick={() => { if (saved.adoption) void exportExact(saved.adoption.artifactId, saved.adoption.revisionId, "png", saved.document.assets.png.digest); }}>{say("导出确切已采纳 PNG", "Export exact adopted PNG")}</Button></div>
        {exported && <p role="status">{exported}</p>}
    </section>}
    {savedComparison && saved?.adoption && <div className="action-row"><Button variant="quiet" disabled={!desktop() || busy} onClick={() => { if (saved.adoption) void exportExact(saved.adoption.artifactId, saved.adoption.revisionId, "svg", saved.document.assets.svg.digest); }}>{say("导出确切已采纳 SVG", "Export exact adopted SVG")}</Button><Button variant="quiet" disabled={!desktop() || busy} onClick={() => { if (saved.adoption) void exportExact(saved.adoption.artifactId, saved.adoption.revisionId, "png", saved.document.assets.png.digest); }}>{say("导出确切已采纳 PNG", "Export exact adopted PNG")}</Button>{exported && <p role="status">{exported}</p>}</div>}
  </section>;
}
